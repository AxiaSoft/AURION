"use strict";
/* Audit - the pip call on the update path. Covers S-010.
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-010; passes once it is fixed.
 *
 *   cd backend && node test/audit-pip-only-binary.test.cjs
 *
 * engine/requirements.txt is a shippable file (github-update.js
 * INCLUDE_FILES), so the manifest that reaches a desk decides what pip
 * fetches. pip has no --ignore-scripts, and a source distribution's setup.py
 * runs as the trader during install. --only-binary=:all: is the only switch
 * pip offers that closes it.
 *
 * The live half runs the REAL deps.ensure() with AURION_PY pointed at a
 * recorder that writes its argv to a file instead of being python, so what is
 * asserted is the command line the module actually builds - not a flag found
 * by grepping the source, which would pass for a flag in a dead branch.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

const REPO = path.resolve(__dirname, "..", "..");
const DEPS = path.join(REPO, "backend", "src", "deps.js");
const REQ = path.join(REPO, "engine", "requirements.txt");
const PREREQ = path.join(REPO, "installer", "window", "Prerequisites.cs");
const FETCH = path.join(REPO, "installer", "tools", "fetch-vendor.ps1");

/* ---------------------------------------------------------- static half */
const deps = fs.readFileSync(DEPS, "utf8");
const pipCall = deps.slice(deps.indexOf('"-m", "pip", "install"') - 400,
                           deps.indexOf('"-m", "pip", "install"') + 400);

check("the update path's pip call refuses source archives",
  /--only-binary=:all:/.test(pipCall),
  "a shipped requirements.txt can name a package whose setup.py runs as the trader");
check("the npm call beside it still has --ignore-scripts",
  /--ignore-scripts/.test(deps),
  "the two halves of the same threat must not drift apart");
check("the escape hatch is an explicit opt-in, not an automatic fallback",
  /AURION_PIP_ALLOW_SDIST/.test(deps) &&
  !/catch[\s\S]{0,200}only-binary|only-binary[\s\S]{0,300}retry/i.test(deps),
  "retrying without the flag when the wheel install fails is no boundary: " +
  "whoever compromised the package can withdraw the wheel");
check("using the hatch is reported to whoever reads the update result",
  /AURION_PIP_ALLOW_SDIST is set/.test(deps));

/* The requirements file is deliberately NOT exact-pinned, and that trade is
   recorded rather than quietly reversed: the markers encode an x86 NumPy
   baseline split, and mis-pinning it breaks real customer hardware. These
   checks assert the split is still intact, so a later "just pin everything"
   cannot pass this file by breaking those machines. */
const req = fs.readFileSync(REQ, "utf8");
check("the x86 NumPy 1.26.4 baseline split is still in place",
  /numpy==1\.26\.4;.*platform_machine in/.test(req) &&
  /numpy>=2\.1;.*platform_machine not in/.test(req),
  "--only-binary must not have been 'simplified' into exact pins");

/* The product already made this trade everywhere except the update path. */
const prereq = fs.existsSync(PREREQ) ? fs.readFileSync(PREREQ, "utf8") : "";
const pipLines = prereq.split("\n").filter((l) => /-m pip install/.test(l));
check("every pip install in the installer window refuses source archives",
  pipLines.length > 0 && pipLines.every((l) => /--only-binary=:all:/.test(l)),
  pipLines.filter((l) => !/--only-binary=:all:/.test(l)).join(" | ").slice(0, 200));
const fetch = fs.existsSync(FETCH) ? fs.readFileSync(FETCH, "utf8") : "";
check("the bundle is collected as wheels only, so vendor\\wheels holds no sdists",
  /pip download[\s\S]{0,200}--only-binary=:all:/.test(fetch));

/* ----------------------------------------------------------- live half */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "s010-"));
const isWin = process.platform === "win32";
const log = path.join(tmp, "argv.txt");
const recorder = path.join(tmp, isWin ? "py.cmd" : "py.sh");
fs.writeFileSync(recorder, isWin
  ? `@echo off\r\n>>"${log}" echo %*\r\nexit /b 0\r\n`
  : `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexit 0\n`);
fs.chmodSync(recorder, 0o755);

const driver = path.join(tmp, "drive.cjs");
fs.writeFileSync(driver, `
const deps = require(${JSON.stringify(path.join(REPO, "backend", "src", "deps.js"))});
// reqShipped: the update just wrote requirements.txt, which is the exact
// case this finding is about - the manifest decided what pip fetches.
const out = deps.ensure(["engine/requirements.txt"]);
console.log(JSON.stringify(out));
`);

function drive(env) {
  try { fs.unlinkSync(log); } catch (_) {}
  const r = spawnSync(process.execPath, [driver], {
    cwd: REPO, encoding: "utf8", timeout: 120000,
    env: Object.assign({}, process.env, {
      AURION_PY: recorder,
      AURION_DATA_DIR: fs.mkdtempSync(path.join(tmp, "data-")),
    }, env || {}),
  });
  let argv = "";
  try { argv = fs.readFileSync(log, "utf8"); } catch (_) {}
  return { argv, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const normal = drive({});
check("the real deps.ensure() reached pip at all",
  /pip/.test(normal.argv) && /install/.test(normal.argv),
  `recorded: ${normal.argv.slice(0, 200)} ${normal.stderr.slice(0, 200)}`);
if (/pip/.test(normal.argv)) {
  check("the command line deps.ensure() actually builds carries --only-binary=:all:",
    /--only-binary=:all:/.test(normal.argv),
    normal.argv.trim().slice(0, 300));
  check("it still installs from the requirements file (the honest path)",
    /-r\s/.test(normal.argv) && /requirements\.txt/.test(normal.argv),
    normal.argv.trim().slice(0, 300));

  const hatched = drive({ AURION_PIP_ALLOW_SDIST: "1" });
  /* Conjoined with the default arm on purpose. "no flag when the hatch is
     open" is true of a build that has no flag at all, which is the finding -
     the check has to assert the DIFFERENCE, not the absence. */
  check("the documented opt-out really drops the flag",
    /pip/.test(hatched.argv) && !/--only-binary=:all:/.test(hatched.argv) &&
    /--only-binary=:all:/.test(normal.argv),
    hatched.argv.trim().slice(0, 300));
  const bogus = drive({ AURION_PIP_ALLOW_SDIST: "maybe" });
  check("a value that is not an opt-in does not open the hatch",
    /--only-binary=:all:/.test(bogus.argv),
    bogus.argv.trim().slice(0, 300));
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${ok} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
