"use strict";
/*
 * The protected MSI stage is built on Windows, but its core promises are
 * portable: source files become ciphertext, Node can still execute the
 * encrypted backend, and a sealed installation refuses the legacy raw-source
 * updater. The Python smoke test supplies a tiny fake cryptography package:
 * it proves loader discovery under isolated Python without pretending to test
 * Fernet (the release build carries that in runtime-python.zip).
 */
const assert = require("node:assert");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const seal = path.join(ROOT, "installer", "tools", "seal-payload.mjs");
const stage = fs.readFileSync(path.join(ROOT, "installer", "tools", "stage.ps1"), "utf8");
const build = fs.readFileSync(path.join(ROOT, "installer", "tools", "build-msi.ps1"), "utf8");
const updater = fs.readFileSync(path.join(ROOT, "backend", "src", "updater.js"), "utf8");
const launcher = fs.readFileSync(path.join(ROOT, "start-aurion.cmd"), "utf8");
const deskLauncher = fs.readFileSync(path.join(ROOT, "start-desk.cmd"), "utf8");
const repairLauncher = fs.readFileSync(path.join(ROOT, "scripts", "start.ps1"), "utf8");

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (err) { results.push({ name, ok: false, err: String(err.message || err) }); console.log(`FAIL  ${name}  — ${err.message || err}`); }
}
function put(root, relative, body) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

check("release staging requires the source-protection transform and a complete runtime", () => {
  assert.match(stage, /\[switch\] \$ProtectSources/);
  assert.match(stage, /seal-payload\.mjs/);
  assert.match(stage, /rawVendorStrategies/);
  assert.match(stage, /rawWebMarkup/);
  assert.match(stage, /raw browser HTML or CSS remains in the stage/);
  assert.match(stage, /index\.html\.sealed/);
  assert.match(stage, /engine\\aurion_seal\.py/);
  assert.match(stage, /runtime-python\.zip/);
  assert.match(build, /\$protectSources/);
  assert.match(build, /UnprotectedDevelopmentBuild/);
});

check("the legacy source updater rejects a sealed release", () => {
  assert.match(updater, /protected_build_requires_msi/);
  assert.match(updater, /function sealedRelease\(\)/);
  assert.match(updater, /RELEASE_PROTECTION_FILE/);
});

check("every Windows desk entrypoint starts the protected Node boot loader, not encrypted src/index.js", () => {
  assert.match(launcher, /set "DESKENTRY=src\\index\.js"/);
  assert.match(launcher, /if exist "protection\.json" set "DESKENTRY=boot\.js"/);
  assert.match(launcher, /%NODECMD% %DESKENTRY%/);
  assert.match(launcher, /import fastapi,numpy,sklearn,cryptography/);
  assert.match(deskLauncher, /if exist "%~dp0protection\.json" set "DESKENTRY=boot\.js"/);
  assert.match(deskLauncher, /%AURION_NODECMD% %DESKENTRY%/);
  assert.match(repairLauncher, /\$deskEntry = if \(Test-Path -LiteralPath \(Join-Path \$Root "protection\.json"\)\) \{ "boot\.js" \}/);
  assert.match(repairLauncher, /"node" \$deskEntry/);
});

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-seal-test-"));
try {
  put(fixture, "backend/src/index.js", [
    "const fs = require('fs');",
    "const path = require('path');",
    "const answer = require('./answer');",
    "const seal = require('./seal');",
    "fs.writeFileSync(path.join(__dirname, '../ran.txt'), answer);",
    "fs.writeFileSync(path.join(__dirname, '../web-ran.txt'), seal.decrypt(fs.readFileSync(path.join(__dirname, '../../apps/web/js/app.js.sealed'))));",
    "fs.writeFileSync(path.join(__dirname, '../page-ran.txt'), seal.readSealedOrPlain(path.join(__dirname, '../../apps/web/index.html')));",
    "fs.writeFileSync(path.join(__dirname, '../css-ran.txt'), seal.readSealedOrPlain(path.join(__dirname, '../../apps/web/css/app.css')));",
  ].join("\n"));
  put(fixture, "backend/src/answer.js", "module.exports = 'encrypted backend executed';\n");
  put(fixture, "backend/src/seal.js", fs.readFileSync(path.join(ROOT, "backend", "src", "seal.js")));
  put(fixture, "backend/package.json", JSON.stringify({ main: "src/index.js", scripts: { start: "node src/index.js", dev: "node --watch src/index.js" } }));
  put(fixture, "apps/web/js/app.js", "window.thisMustNotBePlaintext = true;\n");
  put(fixture, "apps/web/sw.js", "self.addEventListener('install', () => {});\n");
  put(fixture, "apps/web/index.html", "<!doctype html><title>private desk markup</title>\n");
  put(fixture, "apps/web/guide.html", "<!doctype html><title>private guide markup</title>\n");
  put(fixture, "apps/web/css/app.css", ".private-desk-style { color: teal; }\n");
  put(fixture, "engine/main.py", "from aurion.value import VALUE\nprint(VALUE)\n");
  put(fixture, "engine/aurion/__init__.py", "");
  put(fixture, "engine/aurion/value.py", "VALUE = 'encrypted python module'\n");
  put(fixture, "engine/strategies/template.py", "# vendor template must not ship as raw Python\n");

  execFileSync(process.execPath, [seal, fixture], { stdio: "pipe" });

  // The generated loader imports cryptography before it can decrypt the
  // actual engine. A fake only returns a harmless tiny main program, keeping
  // this test independent of the host's Python site-packages while exercising
  // main.py's isolated-runtime sys.path repair and its real import statement.
  put(fixture, "engine/cryptography/__init__.py", "");
  put(fixture, "engine/cryptography/fernet.py", [
    "class Fernet:",
    "    def __init__(self, key): pass",
    "    def decrypt(self, token): return b\"print('sealed loader imported')\\n\"",
    "",
  ].join("\n"));

  check("the generic Python seal loader is staged and importable from an isolated interpreter", () => {
    const entrypoint = path.join(fixture, "engine", "main.py");
    const loader = path.join(fixture, "engine", "aurion_seal.py");
    const source = fs.readFileSync(entrypoint, "utf8");
    assert.match(source, /from aurion_seal import run_main/);
    assert.match(source, /sys\.path\.insert\(0, str\(_engine\)\)/);
    assert(fs.existsSync(loader));

    const options = process.platform === "win32"
      ? [["py", ["-3.12"]], ["python", []]]
      : [["python3", []], ["python", []]];
    let selected = null;
    for (const [command, prefix] of options) {
      const probe = spawnSync(command, [...prefix, "-c", "import sys"], { encoding: "utf8" });
      if (!probe.error && probe.status === 0) { selected = [command, prefix]; break; }
    }
    // These source-protection checks are also run in lightweight Node-only
    // environments. The structural checks above still protect those runs;
    // build/Windows environments additionally execute the isolated smoke.
    if (!selected) return "structural check (no host Python available)";

    const [command, prefix] = selected;
    const smoke = spawnSync(command, [...prefix, "-I", entrypoint], {
      cwd: fixture, encoding: "utf8",
    });
    assert.strictEqual(smoke.status, 0, `${smoke.stderr || smoke.stdout || "isolated Python failed"}`);
    assert.match(smoke.stdout, /sealed loader imported/);
    return "isolated Python imported aurion_seal";
  });

  check("the generated Node boot loader runs encrypted modules and decrypts browser implementation in memory", () => {
    execFileSync(process.execPath, [path.join(fixture, "backend", "boot.js")]);
    assert.strictEqual(fs.readFileSync(path.join(fixture, "backend", "ran.txt"), "utf8"), "encrypted backend executed");
    assert.match(fs.readFileSync(path.join(fixture, "backend", "web-ran.txt"), "utf8"), /thisMustNotBePlaintext/);
    assert.match(fs.readFileSync(path.join(fixture, "backend", "page-ran.txt"), "utf8"), /private desk markup/);
    assert.match(fs.readFileSync(path.join(fixture, "backend", "css-ran.txt"), "utf8"), /private-desk-style/);
  });
  check("the staged backend has no raw application JavaScript", () => {
    const blob = fs.readFileSync(path.join(fixture, "backend", "src", "index.js"));
    assert(!blob.includes(Buffer.from("encrypted backend executed")));
    assert(blob.subarray(0, 14).equals(Buffer.from("AURION-SEAL-1\0")));
  });
  check("browser HTML, CSS and JavaScript plus Python leave only encrypted payloads and generic bootstraps", () => {
    assert(!fs.existsSync(path.join(fixture, "apps", "web", "js", "app.js")));
    assert(fs.existsSync(path.join(fixture, "apps", "web", "js", "app.js.sealed")));
    assert(!fs.existsSync(path.join(fixture, "apps", "web", "index.html")));
    assert(!fs.existsSync(path.join(fixture, "apps", "web", "guide.html")));
    assert(!fs.existsSync(path.join(fixture, "apps", "web", "css", "app.css")));
    for (const file of [
      path.join(fixture, "apps", "web", "index.html.sealed"),
      path.join(fixture, "apps", "web", "guide.html.sealed"),
      path.join(fixture, "apps", "web", "css", "app.css.sealed"),
    ]) {
      const blob = fs.readFileSync(file);
      assert(blob.subarray(0, 14).equals(Buffer.from("AURION-SEAL-1\0")));
      assert(!blob.includes(Buffer.from("private")));
    }
    assert(!fs.existsSync(path.join(fixture, "engine", "aurion", "value.py")));
    assert(fs.existsSync(path.join(fixture, "engine", ".sealed", "aurion", "value.py.fernet")));
    assert(!fs.existsSync(path.join(fixture, "engine", "strategies", "template.py")));
    assert(fs.existsSync(path.join(fixture, "engine", ".sealed", "resources", "strategies", "template.py.fernet")));
    assert.match(fs.readFileSync(path.join(fixture, "protection.json"), "utf8"), /aurion-sealed-v1/);
  });
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
