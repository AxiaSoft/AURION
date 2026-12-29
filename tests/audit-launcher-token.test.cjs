/* S-017 - the "save before you stop it" step was answering 401.
 *
 * Four launchers and the rescue script POST /v1/persist and /v1/shutdown
 * before killing the engine, so a restart never loses what the trader
 * just applied. None of them sent the engine token. Every /v1 route
 * except "/", "/health" and "/v1/ea/ingest" requires it
 * (engine/aurion/api/localauth.py OPEN_PATHS), and the token is created
 * on first boot whether or not anyone configured one - so both POSTs
 * answered 401, silently, and the scripts went on to kill the processes
 * underneath an engine that had not flushed. Measured against the real
 * app: 401 without the header, 200 with it.
 *
 * Each file must now read data/engine.token and present it as
 * x-aurion-token. The honest-path checks keep the feature itself:
 * the calls are still made, still best-effort, still on the port the
 * engine actually recorded.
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

const FILES = [
  "scripts/relaunch-aurion.cmd",
  "scripts/restart-aurion.cmd",
  "scripts/relaunch-aurion.sh",
  "scripts/restart-aurion.sh",
  "scripts/update-installed-desk.ps1",
];

for (const rel of FILES) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");

  check(rel + " reads the engine token file", /engine\.token/.test(src));
  check(rel + " presents it as x-aurion-token", /x-aurion-token/i.test(src));

  /* Honest path: the save is still attempted, and still on the port the
   * engine recorded rather than a hard-coded one. A fix that simply
   * dropped the calls would pass the two checks above. */
  check(rel + " still asks the engine to persist", /persist/.test(src) && /\/v1\//.test(src));
  check(rel + " still asks the engine to shut down", /shutdown/.test(src));
  check(rel + " still reads the recorded engine port", /engine-port\.txt/.test(src));
}

console.log("");
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
