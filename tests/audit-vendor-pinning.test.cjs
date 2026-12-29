/* S-018 - the embeddable Python zip was checked for being big.
 *
 * installer/tools/fetch-vendor.ps1 is strict about Node: the zip is
 * matched against nodejs.org's SHASUMS256.txt AND against a hash pinned
 * in the script, and the build STOPS when that pin is empty unless
 * -AllowUnpinnedNode is passed on the command line. The Python .exe
 * beside it must carry a valid Authenticode signature from the Python
 * Software Foundation.
 *
 * The embeddable Python ZIP - which carries no signature, is unpacked on
 * the customer's machine and becomes the interpreter every line of the
 * engine runs inside - was checked for being larger than 5 MB, and
 * nothing else. scripts/provision.ps1 did the same on the customer side
 * and its comment argued the check was sufficient because the file
 * arrives over https and "unpacks into an interpreter that runs" - which
 * a substituted interpreter also does.
 *
 * This asserts the pin exists on both sides, with the escape hatch the
 * Node path already established, and that the honest path is intact.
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

const fetchVendor = fs.readFileSync(path.join(ROOT, "installer/tools/fetch-vendor.ps1"), "utf8");
const provision = fs.readFileSync(path.join(ROOT, "scripts/provision.ps1"), "utf8");

/* ---- the build machine ------------------------------------------- */

check("fetch-vendor pins a hash for the Python zip",
  /\$PythonZipSha256\s*=/.test(fetchVendor));
check("fetch-vendor hashes the Python zip it downloaded",
  /Get-FileHash[^\n]*\$zip[\s\S]{0,400}\$PythonZipSha256/.test(fetchVendor) ||
  /\$pyActual\s*=\s*\(Get-FileHash/.test(fetchVendor));
check("fetch-vendor refuses to bundle an unpinned Python zip",
  /\$PythonZipSha256 is empty/.test(fetchVendor));
check("fetch-vendor offers the same opt-out Node has",
  /AllowUnpinnedPython/.test(fetchVendor) &&
  /\[switch\]\s*\$AllowUnpinnedPython/.test(fetchVendor));
check("fetch-vendor says why get-pip.py is not pinned",
  /unversioned/.test(fetchVendor) && /get-pip/.test(fetchVendor));

/* The pin must be left empty for a human to fill from a trusted source;
 * a value copied from a build machine's own download verifies nothing. */
check("the Python pin is left empty on purpose, like Node's",
  /\$PythonZipSha256\s*=\s*""/.test(fetchVendor));

/* ---- the customer machine ---------------------------------------- */

check("provision pins a hash for the Python zip",
  /\$PythonZipSha256\s*=/.test(provision));
check("provision has a check to apply it",
  /function Assert-PinnedHash/.test(provision));
check("provision applies it to the Python zip",
  /Assert-PinnedHash -Path \$zip -Expected \$PythonZipSha256/.test(provision));
check("provision records in the log when nothing is pinned",
  /was NOT verified against a checksum/.test(provision));
check("provision no longer claims https plus size is the check",
  !/is the size of a Python, and unpacks\s*\n\s*#\s*into an interpreter that runs - which Find-Python/.test(provision));

/* ---- honest path: none of the existing verification was dropped --- */

check("Node is still matched against nodejs.org's checksum file",
  /Assert-PublishedChecksum/.test(provision) && /SHASUMS256\.txt/.test(fetchVendor));
check("Node's own pin and opt-out are untouched",
  /\$NodeZipSha256/.test(fetchVendor) && /AllowUnpinnedNode/.test(fetchVendor));
check("the Python .exe is still signature-checked on both sides",
  /Assert-SignedBy/.test(fetchVendor) && /Assert-SignedBy/.test(provision));
check("the runtimes are still downloaded",
  /Get-Vendor -Url \$PythonZipUrl/.test(fetchVendor) &&
  /Get-File -Url \$PythonZipUrl/.test(provision));
check("the size check is still there as well",
  /too small to be the embeddable Python/.test(fetchVendor));

console.log("");
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
