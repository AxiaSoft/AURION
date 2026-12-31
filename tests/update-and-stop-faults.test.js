/**
 * The faults found while auditing the run, install, update and repair
 * paths - pinned so they cannot come back.
 *
 * Each section names what was wrong, because a check whose reason is
 * lost gets deleted the next time it is inconvenient.
 *
 *   npm run test:updatefaults
 */

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-uf-"));
process.env.AURION_DATA_DIR = TMP;
process.on("exit", () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let pass = 0;
const failures = [];
function say(cond, name, detail) {
  if (cond) { pass++; console.log("PASS  " + name + (detail ? "  - " + detail : "")); }
  else { failures.push(name); console.log("FAIL  " + name + (detail ? "  - " + detail : "")); }
}

/* ───────────── 1. stopping must reach the ports actually in use ───── */

console.log("\n=== stopping AURION must find the engine wherever it is ===");

{
  /* The engine and the desk move to a free port when another program
     owns theirs. A stop that posts to 18765 regardless lands on
     nothing, finds no AURION process on the ports it knows, reports
     success - and leaves an engine attached to MetaTrader, trading,
     after the trader has closed AURION. */
  const stopCmd = read("stop-aurion.cmd");
  say(/engine-port\.txt/.test(stopCmd),
      "stop-aurion.cmd asks where the engine is before telling it to stop");
  say(!/http:\/\/127\.0\.0\.1:18765\/v1\/persist/.test(stopCmd),
      "and no longer posts to a fixed 18765");

  const stopPs = read("scripts/stop-engine.ps1");
  say(/engine-port\.txt/.test(stopPs) && /desk-port\.txt/.test(stopPs),
      "stop-engine.ps1 adds the live ports to the ones it frees");
  const fn = stopPs.slice(stopPs.indexOf("function Get-AurionPorts"), stopPs.indexOf("# ---------------------------------------------------------------- stop"));
  say(/\$Which -eq "all"/.test(fn) && fn.indexOf("desk-port.txt") > 0,
      "and still leaves the desk alone when only the engine is being replaced");

  for (const f of ["scripts/relaunch-aurion.cmd", "scripts/restart-aurion.cmd",
                   "scripts/relaunch-aurion.sh", "scripts/restart-aurion.sh"]) {
    const src = read(f);
    say(!/18765\/v1\/(persist|shutdown)/.test(src),
        `${f} asks the engine where it is instead of assuming`);
  }
}

/* ───────────── 2. a foreign port is news, not a failure ──────────── */

console.log("\n=== errorlevel 2 means 'not our problem', not 'it broke' ===");

{
  /* stop-engine.ps1 returns 2 when a port belongs to other software.
     In cmd, "if errorlevel 1" is true for 2 as well - so a machine
     with Adobe Connect on 8080 was told to restart Windows on every
     single stop, and the update relaunch took its degraded path for
     no reason. */
  for (const f of ["stop-aurion.cmd", "scripts/relaunch-aurion.cmd", "scripts/restart-aurion.cmd"]) {
    const src = read(f);
    /* The test that matters is the one on the stop-engine call, not
       whatever other errorlevel the file happens to use first. */
    const call = src.indexOf("stop-engine.ps1");
    const after = src.slice(call, call + 900);
    const two = after.indexOf("errorlevel 2");
    const one = after.indexOf("errorlevel 1 goto") >= 0
      ? after.indexOf("errorlevel 1 goto")
      : after.indexOf("errorlevel 1");
    say(two >= 0 && two < one,
        `${f} tests errorlevel 2 before errorlevel 1`,
        two < 0 ? "no test for 2 at all" : "");
  }
}

/* ───────────── 3. an update must install what it needs ───────────── */

console.log("\n=== a build that needs a package gets the package ===");

{
  const gh = read("backend/src/github-update.js");
  say(/"backend\/package\.json"/.test(gh),
      "the desk's manifest ships, so an update can declare a dependency at all");
  say(/"backend\/package-lock\.json"/.test(gh),
      "and the lock file with it");

  const upd = read("backend/src/updater.js");
  say(/deps\.ensure\(applied\)/.test(upd),
      "applyUpdate installs what the new manifests ask for");
  const at = upd.indexOf("deps.ensure(applied)");
  say(at > 0 && at < upd.indexOf("hostctl.scheduleRelaunch"),
      "before the relaunch, not after - the point is that the new code can run");
  say(/dependencies: depsResult/.test(upd),
      "and the answer says whether it worked, because a failure is the user's business");

  const deps = require("../backend/src/deps.js");
  say(typeof deps.ensure === "function", "backend/src/deps.js exists and is the one rule for both");

  /* Nothing is installed on a hunch: an update that touched a
     stylesheet must not spend four minutes on pip. */
  /* A ledger that already knows these manifests: the state of a
     machine that has run once. An update touching a stylesheet must
     then do nothing at all. */
  const crypto = require("node:crypto");
  const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, f))).digest("hex").slice(0, 32);
  fs.writeFileSync(path.join(TMP, "deps-state.json"), JSON.stringify({
    requirements: sha("engine/requirements.txt"),
    backend_package: sha("backend/package.json"),
  }), "utf8");
  const out = deps.ensure(["apps/web/css/desk.css"]);
  say(out.ran === false, "an update that changed no manifest installs nothing", JSON.stringify(out.summary));

  const src = read("backend/src/deps.js");
  say(/timeout/.test(src) && /PIP_TIMEOUT_MS/.test(src),
      "every install is bounded, so a hung npm cannot hold an update open");
  say(/runtime\.env/.test(src),
      "npm is found the way node was recorded, not assumed onto the PATH");
}

/* ───────────── 4. the EA port must not kill the engine ───────────── */

console.log("\n=== a busy EA port costs a socket, not the engine ===");

{
  const bridge = read("engine/aurion/mt5/bridge.py");
  const at = bridge.indexOf("asyncio.start_server(self._handle_ea");
  say(at > 0, "the EA listener is still there");
  const around = bridge.slice(at - 400, at + 600);
  say(/except OSError as exc:/.test(around),
      "a port it cannot have is caught instead of ending application startup");
  say(/ea_socket_error/.test(bridge),
      "and the reason is kept, so the desk can say why the socket is quiet");
  say(/self\._server is not None/.test(bridge),
      "stopping and reporting both cope with there being no socket");

  for (const lang of ["en", "fa", "ar"]) {
    const pack = JSON.parse(read(`lang/${lang}.json`));
    say(Boolean(pack.logs && pack.logs.ea_socket_busy),
        `the warning is written in ${lang}`);
  }
}

/* ───────────── 5. the build number belongs to the build ──────────── */

console.log("\n=== the stamp names the build, not the day it was looked at ===");

{
  /* "I am installing build 26D1301 for the first time and it counted
     the version as 26D2001." */
  const stampSrc = read("scripts/stamp-build.mjs");
  say(/sequenceFor\(date/.test(stampSrc),
      "the sequence is keyed by the same local build day as the date");
  say(/localDay/.test(stampSrc) && !/%cI/.test(stampSrc),
      "the date is the real local build day, not an old commit's day");

  const bs = read("backend/src/build-stamp.js");
  say(/function fromBuild\(\)/.test(bs),
      "the desk reads what the builder wrote");
  const current = bs.slice(bs.indexOf("function current()"));
  say(/if \(built && builtAfter\(built, saved\)\) return built;/.test(current)
      && /return \{ \.\.\.saved, from: "update" \};/.test(current),
      "an installed update wins unless a newer MSI/source build has replaced it");

  const upd = read("backend/src/updater.js");
  const clean = upd.slice(upd.indexOf("if (!behind && res.update)"), upd.indexOf("return { ok: true, ...state };"));
  say(/!buildStamp\.current\(\)/.test(clean) && /buildStamp\.stampNow\(/.test(clean)
      && !/res\.update\.build_date|res\.update\.build_seq/.test(clean),
      "and a clean check only stamps an unstamped local tree, never the head of main");

  const stage = read("installer/tools/stage.ps1");
  say(/stamp-build\.mjs/.test(stage), "the MSI payload carries the stamp");
  const tree = read("scripts/update-build-tree.ps1");
  say(/stamp-build\.mjs/.test(tree), "and so does a source build tree");
}

/* ───────────── 6. nobody assumes 8080 any more ───────────────────── */

console.log("\n=== the port is read, everywhere it is used ===");

{
  const startPs = read("scripts/start.ps1");
  say(!/\$env:AURION_PORT = "8080"/.test(startPs),
      "start.ps1 no longer pins the desk to a port on the user's behalf");
  const startSh = read("scripts/start.sh");
  say(!/export AURION_PORT="\$\{AURION_PORT:-8080\}"/.test(startSh),
      "start.sh does not either");

  const doctor = read("scripts/engine-doctor.ps1");
  say(/Get-LivePort/.test(doctor) && /desk-port\.txt/.test(doctor),
      "the doctor checks the ports in use, so a healthy install is not called broken");

  const launcher = read("start-aurion.cmd");
  say(/del \/q "data\\desk-port\.txt"/.test(launcher),
      "a number left by a killed desk is cleared before a start");

  const index = read("backend/src/index.js");
  const standDown = index.slice(index.indexOf("an AURION desk is already running on") - 600,
                                index.indexOf("an AURION desk is already running on"));
  say(/PORT_FILE/.test(standDown),
      "and the desk that stands down republishes where the live one is");

  const billing = read("backend/src/billing.js");
  say(/desk-port\.txt/.test(billing), "even the licence link points at the port in use");
}

console.log(`\nupdate-and-stop-faults: ${failures.length} FAILED of ${pass + failures.length}`);
if (failures.length) { failures.forEach((f) => console.log("  x " + f)); process.exit(1); }
