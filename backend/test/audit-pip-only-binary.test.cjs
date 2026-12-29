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

/* EVERY pip call site, found by searching for the operation rather than by
 * checking the files this fix happened to touch. The first version of this
 * test looked only at Prerequisites.cs and deps.js, and it passed while
 * start.ps1, fix-numpy.ps1 and provision.ps1 still installed the whole
 * requirements file from a network index with no flag - start.ps1 even used
 * --only-binary on the numpy line immediately above. A hard-coded file list
 * is how the next one gets in.
 */
function sweep(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|\.git|bin|obj|dist|build|vendor)$/i.test(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sweep(p, out);
    else if (/\.(ps1|cs|js|cjs|mjs|sh|cmd|bat)$/i.test(e.name)) out.push(p);
  }
  return out;
}

/* Installing the engine's requirements from an index is the operation that
   matters. A pip call that upgrades pip itself, downloads rather than
   installs, or uninstalls, is not it. */
const REQUIREMENTS_INSTALL =
  /(?:-m["',\s]+pip["',\s]+install|pip\s+install)(?![^\n]*\b(?:download|uninstall|--upgrade["',\s]+pip))[^\n]*requirements/i;

/* False-positive pass, done before any of this was believed. The pattern
   above matched four lines that are not calls at all: an Invoke-Python
   -What label, an Assert-Ok failure message, an echo in start-aurion.cmd
   and a string inside a test. Every one of them is the operation written
   out for a human to read. The operation as ARGV always carries an
   interpreter or an argument array; prose carries a reporting verb. */
const PROSE = /-What\s|\b(?:Assert-Ok|echo\s|Write-Host|Say\s|console\.log|assert|throw|Bad\s|Log\s)/i;

const offenders = [];
const sites = [];
for (const file of sweep(REPO, [])) {
  const rel = path.relative(REPO, file);
  /* Test files are skipped, and not as a convenience: a regex literal that
     asserts something ABOUT a pip call is not a pip call, and leaving them
     in made this check fail on its own sibling assertions in
     tests/installer-prereqs.test.js. Skipping them is only safe because
     nothing under these paths installs anything on a user's machine. */
  if (/(^|[\\/])tests?[\\/]/.test(rel) || /^docs[\\/]/.test(rel)) continue;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split("\n")) {
    if (!REQUIREMENTS_INSTALL.test(line)) continue;
    if (/^\s*(#|\/\/|\*)/.test(line)) continue;   // a comment is not a call
    if (PROSE.test(line)) continue;                 // nor is a message about one
    sites.push(`${rel}: ${line.trim().slice(0, 90)}`);
    if (!/--only-binary=:all:/.test(line)) offenders.push(`${rel}: ${line.trim().slice(0, 90)}`);
  }
}

check("the sweep actually found the known call sites",
  sites.length >= 3, `only found: ${sites.join(" | ").slice(0, 300)}`);

/* POSIX developer paths are a deliberate exception, and the reason is
   recorded rather than left as an oversight: Termux on Android, musl and
   32-bit ARM genuinely have no wheels for this stack, so the flag would
   turn "slow install" into "cannot install" on the machines those scripts
   exist for. They are not the shipped Windows installer path. */
const EXEMPT = /^scripts[\\/](start-termux\.sh|start\.sh|setup\.sh)$/;
const unexcused = offenders.filter((o) => !EXEMPT.test(o.split(":")[0]));
check("every non-exempt pip requirements install refuses source archives",
  unexcused.length === 0, unexcused.join(" | ").slice(0, 400));

const prereq = fs.existsSync(PREREQ) ? fs.readFileSync(PREREQ, "utf8") : "";
const pipLines = prereq.split("\n").filter((l) => /-m pip install/.test(l));
check("every pip install in the installer window refuses source archives",
  pipLines.length > 0 && pipLines.every((l) => /--only-binary=:all:/.test(l)),
  pipLines.filter((l) => !/--only-binary=:all:/.test(l)).join(" | ").slice(0, 200));

/* start.ps1 is called out by name because its asymmetry was the tell: the
   numpy line had the flag and the requirements line did not. */
const startPs1 = fs.readFileSync(path.join(REPO, "scripts", "start.ps1"), "utf8");
/* Counting flagged lines against unflagged ones was the first shape of this
   check and it was wrong: `pip install --upgrade pip` legitimately has no
   flag, so the arithmetic failed on a correct file. The property is per
   line - every pip line that installs something OTHER than pip itself
   carries it. */
const startPip = startPs1.split("\n")
  .filter((l) => /pip install/.test(l) && !/^\s*#/.test(l))
  .filter((l) => !/--upgrade\s+pip\s*$/.test(l.trim()) && !/pip\s+cache\s+purge/.test(l))
  .filter((l) => !PROSE.test(l));
check("every package-installing pip line in start.ps1 refuses source archives",
  startPip.length > 0 && startPip.every((l) => /--only-binary=:all:/.test(l)),
  startPip.filter((l) => !/--only-binary=:all:/.test(l)).join(" | ").slice(0, 300));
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
