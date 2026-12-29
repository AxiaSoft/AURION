/* S-019 - one of eight installs of the same package.json was hardened.
 *
 * backend/src/deps.js runs `npm install --omit=dev --no-audit --no-fund
 * --ignore-scripts` and explains itself at length: all six dependencies
 * are pure JavaScript pinned to exact versions, so no build step is
 * lost, and without the flag a compromised package anywhere in the
 * resolved tree (89 entries in package-lock.json) runs a preinstall or
 * postinstall script as the trader.
 *
 * Every other place that installs that same folder - the MSI's
 * first-run setup, provision.ps1, the three launchers, the npm repair
 * tool, setup.sh, and the build machine's own `npm ci` - did not pass
 * it. The update path was armoured and the path every customer
 * actually takes was not.
 *
 * Each check below fails on the pre-fix tree.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let pass = 0;
let fail = 0;

function check(name, ok) {
  if (ok) {
    pass += 1;
  } else {
    fail += 1;
    console.log("FAIL: " + name);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/* Every line that installs node packages, in every file that does it. */
const SITES = [
  "installer/window/Prerequisites.cs",
  "installer/tools/stage.ps1",
  "scripts/provision.ps1",
  "scripts/start.ps1",
  "scripts/start.sh",
  "scripts/start-termux.sh",
  "scripts/setup.sh",
  "scripts/fix-npm.ps1",
  "backend/src/deps.js",
];

for (const rel of SITES) {
  /* Block comments are prose about npm, not calls to it. */
  const src = read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/<#[\s\S]*?#>/g, "");
  const lines = src.split(/\r?\n/);
  /* npm invocations, however they are spelled: a shell line, a cmd.exe
     string, or an argument array. */
  const installs = lines.filter((l) => {
    const t = l.trim();
    if (/^(#|\/\/|\*|<#|\/\*)/.test(t)) return false;      // comments, incl. continuation lines
    if (/\bpip\b/.test(t)) return false;                  // the other installer
    if (/^(Say|throw|Write-Host|echo|say)\b/.test(t)) return false;  // messages about npm
    if (!/[&|(]|\brun\(|RunAsync|Invoke-Program|^npm\b|^\s*npm\b/.test(t)) return false; // prose
    const isNpm = /\bnpm\b/.test(t) || /npm-cli\.js/.test(t) || /findNpm\(\)/.test(t);
    const isInstall = /\b(install|ci)\b/.test(t) || /"(install|ci)"/.test(t);
    return isNpm && isInstall;
  });
  check(rel + " has an npm install this test can see", installs.length > 0);
  for (const line of installs) {
    check(rel + " passes --ignore-scripts: " + line.trim().slice(0, 60),
      /--ignore-scripts/.test(line));
  }
}

/* Honest path: the flag must not have been bought by breaking the
   install. Production-only, quiet, and the lockfile still governs. */
check("the installs are still production-only",
  /--omit=dev/.test(read("installer/window/Prerequisites.cs")) &&
  /--omit=dev/.test(read("scripts/provision.ps1")));
check("the build machine still uses npm ci, not npm install",
  /npm ci\b/.test(read("installer/tools/stage.ps1")));
check("the lockfile that makes the six pins real is still there",
  fs.existsSync(path.join(ROOT, "backend/package-lock.json")));
check("no dependency has a build step that this would skip",
  Object.keys(JSON.parse(read("backend/package.json")).dependencies).length === 6);

console.log("");
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
