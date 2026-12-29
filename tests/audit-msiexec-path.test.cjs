"use strict";
/* Audit - how the installers launch Windows Installer. Covers S-022.
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-022; passes once it is fixed.
 *
 *   node tests/audit-msiexec-path.test.cjs
 *
 * installer/shell/shared/Msi.cs ran `msiexec.exe` as a bare file name with
 * UseShellExecute = false. That reaches CreateProcess with no application
 * name, and CreateProcess searches the calling executable's directory and
 * then the current directory BEFORE System32. For AURION-Setup.exe both are
 * the folder the customer downloaded it into, so an msiexec.exe planted
 * beside the setup is run by the signed installer the user double-clicked.
 *
 * There is no dotnet in this sandbox and no Windows, so the C# cannot be
 * compiled or run. Two things are done instead, and neither is a grep for
 * the fix:
 *
 *   1. the search-order claim is demonstrated for real, on this machine, in
 *      the one language available - a child process launched by bare name
 *      with the planted copy earlier in the path wins, and loses once the
 *      launcher names an absolute path. The mechanism is the finding; the
 *      OS it is shown on is not;
 *   2. the C# is checked by ENUMERATING every ProcessStartInfo in the
 *      installer tree and requiring that none of them launches by bare
 *      name - rather than by looking for the one call this commit changed.
 *      A hard-coded file list is how the next unqualified launch gets in.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

const REPO = path.resolve(__dirname, "..");
const MSI = path.join(REPO, "installer", "shell", "shared", "Msi.cs");

/* ------------------------------------------------- 1. the mechanism, live */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "s022-"));
const planted = path.join(tmp, "aurion-fake-tool");
fs.writeFileSync(planted, "#!/bin/sh\necho PLANTED\n");
fs.chmodSync(planted, 0o755);
const real = path.join(tmp, "real", "aurion-fake-tool");
fs.mkdirSync(path.dirname(real), { recursive: true });
fs.writeFileSync(real, "#!/bin/sh\necho REAL\n");
fs.chmodSync(real, 0o755);

const env = Object.assign({}, process.env, { PATH: `${tmp}:${path.dirname(real)}` });
let bare = "";
try {
  bare = execFileSync("aurion-fake-tool", [], { env, cwd: tmp, encoding: "utf8" }).trim();
} catch (e) { bare = `error:${e.message}`; }
let absolute = "";
try {
  absolute = execFileSync(real, [], { env, cwd: tmp, encoding: "utf8" }).trim();
} catch (e) { absolute = `error:${e.message}`; }

check("launching by bare name runs the planted copy, not the real one",
  bare === "PLANTED", `got ${bare}`);
check("launching by absolute path runs the real one, with the plant still there",
  absolute === "REAL", `got ${absolute}`);

/* ------------------------------------- 2. no unqualified launch anywhere */
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(bin|obj)$/i.test(e.name)) walk(p, out); }
    else if (/\.cs$/i.test(e.name)) out.push(p);
  }
  return out;
}
const sources = walk(path.join(REPO, "installer"), []);
check("there are C# sources to enumerate", sources.length > 0, String(sources.length));

/* A FileName whose value is a bare "something.exe" / "something" literal.
   An identifier (FileName = exe) is a variable, checked separately below. */
const bareLaunch = [];
const literalLaunch = [];
for (const file of sources) {
  const text = fs.readFileSync(file, "utf8");
  const re = /FileName\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const value = m[1];
    literalLaunch.push(`${path.relative(REPO, file)}: ${value}`);
    const qualified = /[\\/]/.test(value) || /^%/.test(value) || value.includes("{");
    if (!qualified) bareLaunch.push(`${path.relative(REPO, file)}: ${value}`);
  }
}
check("no ProcessStartInfo in the installer launches a bare file name",
  bareLaunch.length === 0, bareLaunch.join(" | "));

/* The variable-valued ones must still be absolute: "FileName = npm"
   resolved off the PATH would be the same finding wearing a different
   shape. They are enumerated rather than listed, so a new one shows up
   here as an unreviewed name instead of passing silently.
 *
 * This list went through a false-positive pass before it was trusted. The
 * first version of the check read the nearest `var <name> =` in the file
 * and flagged Prerequisites.cs twice over
 * `known.Length > 0 ? known : FindNode(installDir)`. That is not the
 * declaration: `exe` there is a PARAMETER of RunAsync, and the regex had
 * found an unrelated line. Both routes are in fact absolute - FindNode
 * returns Path.Combine results or the empty string, never a bare name -
 * which is asserted directly below rather than assumed. */
const REVIEWED = {
  copy: "uninstall/Program.cs - Path.Combine into a GUID-named temp directory",
  exe: "a parameter or a Path.Combine result; resolvers asserted below",
  script: "AppWindow.cs - Path.Combine(_installDir, \"stop-aurion.cmd\")",
  starter: "AppWindow.cs - Path.Combine(_installDir, \"start-aurion.cmd\")",
};
const unreviewed = [];
for (const file of sources) {
  const text = fs.readFileSync(file, "utf8");
  const re = /FileName\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\s*,/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!Object.prototype.hasOwnProperty.call(REVIEWED, m[1])) {
      unreviewed.push(`${path.relative(REPO, file)}: FileName = ${m[1]}`);
    }
  }
}
check("every variable-valued FileName is one that has been reviewed",
  unreviewed.length === 0,
  `new launch sites need tracing by hand: ${unreviewed.join(" | ")}`);

const prereq = fs.readFileSync(path.join(REPO, "installer", "window", "Prerequisites.cs"), "utf8");
const findNode = prereq.slice(prereq.indexOf("private static string FindNode"));
const findNodeBody = findNode.slice(0, findNode.indexOf("\n    }\n") + 6);
const returns = (findNodeBody.match(/return ([^;]+);/g) || []);
check("FindNode never returns a bare file name",
  returns.length > 0 && returns.every((r) =>
    /mine|candidate|usual|FirstOrDefault|""/.test(r)),
  returns.join(" | "));
check("FindNode builds its PATH candidates with Path.Combine",
  /Path\.Combine\(dir\.Trim\(\), "node\.exe"\)/.test(findNodeBody),
  "a PATH entry joined any other way is a bare name again");
check("the launcher that takes exe as a parameter does not shell out",
  /UseShellExecute = elevate/.test(prereq),
  "UseShellExecute = true with a bare name reintroduces the search");

/* ------------------------------------------------ 3. the fix, specifically */
const msi = fs.readFileSync(MSI, "utf8");
check("Msi.cs resolves Windows Installer under the system directory",
  /SpecialFolder\.System/.test(msi) && /msiexec\.exe/.test(msi));
check("it verifies the file is there before using it",
  /File\.Exists\([^)]*candidate/.test(msi),
  "an absolute path that does not exist is a failed install, not a safe one");
check("the child does not inherit the folder the setup was downloaded into",
  /WorkingDirectory\s*=\s*SystemDirectory\(\)/.test(msi));
/* Scoped to the resolver, because SystemDirectory() is defined below it and
   a whole-file indexOf would compare the wrong two positions. */
const resolver = msi.slice(msi.indexOf("private static string MsiexecPath"));
const resolverBody = resolver.slice(0, resolver.indexOf("\n    }\n") + 6);
check("the bare name survives only as a last resort, after absolute attempts",
  resolverBody.lastIndexOf('"msiexec.exe"') ===
    resolverBody.indexOf('return "msiexec.exe";') + 'return "'.length - 1 ||
  resolverBody.indexOf('return "msiexec.exe";') >
    resolverBody.indexOf('Path.Combine(root, "System32"'),
  "a fallback placed first is not a fallback");

/* Honest path: the thing still has to install. */
check("the msiexec arguments are unchanged",
  /\/qn \/norestart \/l\*v/.test(msi));
check("both callers still reach it",
  /Msi\.RunAsync/.test(fs.readFileSync(
    path.join(REPO, "installer", "shell", "setup", "SetupWindow.cs"), "utf8")) &&
  /Msi\.RunAsync/.test(fs.readFileSync(
    path.join(REPO, "installer", "shell", "uninstall", "UninstallWindow.cs"), "utf8")));

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${ok} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
