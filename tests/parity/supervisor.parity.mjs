/* engine-supervisor.js against EngineSupervisor.cs.
 *
 * The thing being checked is a decision, not a process. This module
 * exists to start an engine, and the only honest way to test "did it
 * decide to start one" is to take the spawn away and watch the
 * decision - a suite that really spawns interpreters leaves processes
 * behind on whatever machine runs it. The JavaScript already had that
 * seam (setStarter) before this port existed; the rest of the world -
 * the clock, the health answer, the port probe, the engine's HTTP
 * replies, the platform, the PowerShell fallback - is driven through
 * additive seams so that both sides see exactly the same world.
 *
 * What that leaves is the whole of the interesting part: how many
 * missed checks before it acts, how long it waits between attempts,
 * when it gives up, when it tries again, and the sentences it writes
 * into the log while doing it. Those sentences are a product
 * decision - they are what support reads - so they are compared
 * verbatim.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* These harnesses spawn `dotnet run` rather than a published exe, so
   on a machine without .NET the spawn fails and the only thing said
   is "the C# side exited null" - which reads like a disagreement and
   is not one. The other parity scripts skip; so does this one. CI has
   .NET and runs it for real. */
if (!process.env.AURION_PARITY_EXE
    && spawnSync("dotnet", ["--version"], { encoding: "utf8" }).status !== 0) {
  console.log("SKIP supervisor parity \u2014 no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}
const REPO = path.resolve(HERE, "..", "..");
const RUNNER = path.join(HERE, "_sup-runner.cjs");
const EXE = process.env.AURION_PARITY_EXE
  || path.join(REPO, "native", "AurionDesk.Parity", "bin", "Release", "net8.0", "AurionDesk.Parity");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-sup-parity-"));
const jsRoot = path.join(TMP, "js");
const csRoot = path.join(TMP, "cs");
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "data", "logs"), { recursive: true });
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
}
if (jsRoot === csRoot) {
  console.error("FAIL the two sides must not share a tree");
  process.exit(1);
}

const CONFIG_TEXT = JSON.stringify({
  backend: { port: 8080 },
  engine: { port: 19000 },
}, null, 2);

const script = [];
const tags = [];
function push(step, tag) {
  script.push(step);
  tags.push(tag || step.op);
}

const T0 = 1000000;

push({ op: "writeConfigSup", text: CONFIG_TEXT });
push({ op: "setEnvSup", name: "AURION_ENGINE_PORT", value: null }, "no port in the environment");
push({ op: "world", now: T0, healthy: false, held: false, windows: false, startOk: true });

/* where the port comes from ------------------------------------------ */
push({ op: "enginePort" }, "the port comes from the config");
push({ op: "setEnvSup", name: "AURION_ENGINE_PORT", value: "19999" }, "setting it in the environment");
push({ op: "enginePort" }, "and the environment wins over the config");
push({ op: "setEnvSup", name: "AURION_ENGINE_PORT", value: "" }, "an empty variable");
push({ op: "enginePort" }, "is not a port, so the config is used again");
push({ op: "setEnvSup", name: "AURION_ENGINE_PORT", value: "nonsense" }, "nonsense in the variable");
push({ op: "enginePort" }, "is a number that is not a number");
push({ op: "setEnvSup", name: "AURION_ENGINE_PORT", value: null }, "and with it unset again");
push({ op: "enginePort" }, "the config is the answer");

/* the quiet case ------------------------------------------------------- */
push({ op: "world", healthy: true });
push({ op: "tick" }, "a tick against a healthy engine");
push({ op: "state" }, "changes nothing except that it has been seen healthy");
push({ op: "drain" }, "and writes no log line at all");

/* the engine goes away -------------------------------------------------- */
push({ op: "world", healthy: false });
push({ op: "tick" }, "one missed check");
push({ op: "state" }, "is one miss and no attempt");
push({ op: "drain" }, "and still nothing in the log");
push({ op: "tick" }, "two missed checks");
push({ op: "state" }, "is still not enough to act");
push({ op: "drain" }, "and still silent");
push({ op: "tick" }, "the third missed check");
push({ op: "state" }, "is when it starts the engine");
push({ op: "drain" }, "saying so, once, with the count and the attempt number");

/* the backoff ------------------------------------------------------------ */
push({ op: "tick" }, "a tick immediately afterwards");
push({ op: "state" }, "does not try again");
push({ op: "drain" }, "and says nothing");
/* The wait is computed from the number of attempts ALREADY made, so
   after the first attempt it is 10s x 2^1 = twenty seconds, not ten.
   Measured, not assumed. */
push({ op: "advance", ms: 19999 }, "just under twenty seconds later");
push({ op: "tick" }, "it still does not try");
push({ op: "state" }, "the first wait is twenty seconds");
push({ op: "advance", ms: 2 }, "and just over");
push({ op: "tick" }, "it tries again");
push({ op: "state" }, "which is the second attempt");
push({ op: "drain" }, "with its own line");
push({ op: "advance", ms: 40001 }, "the next wait is forty seconds");
push({ op: "tick" }, "third attempt");
push({ op: "advance", ms: 80001 }, "then eighty");
push({ op: "tick" }, "fourth attempt");
push({ op: "advance", ms: 160001 }, "then a hundred and sixty");
push({ op: "tick" }, "fifth attempt");
push({ op: "state" }, "five attempts, and not yet given up");
push({ op: "drain" }, "four more lines, one per attempt");

/* giving up, and not for ever ---------------------------------------------- */
push({ op: "advance", ms: 320001 }, "after the fifth wait");
push({ op: "tick" }, "the attempt ceiling is reached");
push({ op: "state" }, "and it says so plainly");
push({ op: "drain" }, "once, naming the log to read and how long it will rest");
push({ op: "tick" }, "and the next tick");
push({ op: "drain" }, "says nothing at all");
push({ op: "advance", ms: 60000 }, "a minute into the rest");
push({ op: "tick" }, "still resting");
push({ op: "state" }, "and still saying when it will try again");
push({ op: "drain" }, "silently");
push({ op: "advance", ms: 9 * 60 * 1000 + 1 }, "ten minutes after giving up");
push({ op: "tick" }, "the rest is over");
push({ op: "state" }, "and the counters are clear");
push({ op: "drain" }, "with two lines: the rest ending and the retry being requested");
push({ op: "tick" }, "the next tick is a first miss again");
push({ op: "state" }, "so the whole sequence can begin afresh");

/* the engine comes back ------------------------------------------------------ */
push({ op: "tick" }, "a second miss after the rest");
push({ op: "tick" }, "and a third, which starts an engine again");
push({ op: "drain" }, "draining that attempt");
push({ op: "world", healthy: true });
push({ op: "tick" }, "and when it answers");
push({ op: "state" }, "everything resets");
push({ op: "drain" }, "with a line saying it is answering again");
push({ op: "state" }, "and the time of the last attempt is still on the books");
push({ op: "tick" }, "a second healthy tick");
push({ op: "drain" }, "says nothing, because nothing was wrong");

/* busy is not gone ------------------------------------------------------------- */
/* A healthy tick clears misses and attempts but NOT lastAttemptAt, so
   the backoff from the previous collapse is still running. Measured
   the hard way; the clock is moved past it deliberately rather than
   the harness pretending it is not there. */
push({ op: "advance", ms: 600000 }, "well past the old backoff");
push({ op: "world", healthy: false, held: true });
push({ op: "tick" }, "busy: first miss");
push({ op: "tick" }, "busy: second miss");
push({ op: "tick" }, "busy: the third miss, with the port still held");
push({ op: "state" }, "does NOT count as an attempt");
push({ op: "drain" }, "and explains itself once");
push({ op: "tick" }, "a fourth missed check while still holding the port");
push({ op: "state" }, "still no attempt");
push({ op: "drain" }, "and says nothing the second time");
push({ op: "world", held: false }, "and when the port is finally free");
push({ op: "tick" }, "it starts the engine");
push({ op: "state" }, "on the first attempt, not the sixth");
push({ op: "drain" }, "with the usual line");

/* a human asking ----------------------------------------------------------------- */
push({ op: "resume", why: "a reload" }, "resuming from a state that had not given up");
push({ op: "drain" }, "says nothing, because nothing had been given up on");
push({ op: "state" }, "but the counters are clear");
push({ op: "world", healthy: false, held: false });
for (let i = 0; i < 3; i++) push({ op: "tick" }, `rebuilding the failure: tick ${i + 1}`);
for (const ms of [20001, 40001, 80001, 160001, 320001]) {
  push({ op: "advance", ms }, `waiting ${ms}ms`);
  push({ op: "tick" }, `attempt after ${ms}ms`);
}
push({ op: "state" }, "given up again");
push({ op: "drain" }, "draining the lines that got us here");
push({ op: "resume", why: "a reload" }, "and now a person reloads the page");
push({ op: "drain" }, "which says who asked");
push({ op: "state" }, "and clears everything");
push({ op: "resume", why: null }, "resuming with no reason given");
push({ op: "resume" }, "and with none at all");

/* which Python -------------------------------------------------------------------- */
push({ op: "world", windows: false });
push({ op: "findPython" }, "on linux, with nothing on disk, it is python3 from PATH");
push({ op: "writeFileSup", path: "data/runtime.env", text: "PYTHON=/does/not/exist\n" },
  "a runtime.env naming a path that is not there");
push({ op: "findPython" }, "is ignored");
push({ op: "writeFileSup", path: "data/runtime.env", text: `PYTHON=${"${ROOT}"}/data/pretend-python\n` },
  "a runtime.env naming a file that IS there");
push({ op: "writeFileSup", path: "data/pretend-python", text: "#!/bin/sh\n" }, "and the file itself");
push({ op: "findPython" }, "is believed, and says where it came from");
push({ op: "writeFileSup", path: "data/runtime.env", text: "PYTHON=C:/WindowsApps/python.exe\n" },
  "a runtime.env naming the Store alias");
push({ op: "findPython" }, "is refused even though it exists as a string");
push({ op: "writeFileSup", path: "data/runtime.env", text: "   python   =   /does/not/exist   \n" },
  "the key is matched loosely and case-insensitively");
push({ op: "findPython" }, "and still checked for existence");
push({ op: "writeFileSup", path: "data/runtime.env", text: "# a comment\nNODE=/usr/bin/node\n" },
  "a runtime.env with no PYTHON line");
push({ op: "findPython" }, "falls through");

push({ op: "world", windows: true, exe: ["C:/Python312/python.exe"] });
push({ op: "findPython" }, "on windows, py -3.12 is tried first and believed when it is real");
push({ op: "world", exe: ["C:/Program Files/WindowsApps/python.exe", "C:/Python311/python.exe"] });
push({ op: "findPython" }, "the Store alias is refused and the next version is taken");
push({ op: "world", exe: [null, null, null, null] });
push({ op: "findPython" }, "and when nothing can be verified it returns the launcher anyway, marked unverified");
push({ op: "world", windows: false });

/* stopping ----------------------------------------------------------------------------- */
push({ op: "world", healthy: false });
push({ op: "stopEngine" }, "stopping an engine that is not there");
push({ op: "drain" }, "touches nothing");

push({ op: "world", healthy: true, requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 5000 } },
  "stopping a healthy engine that never actually goes");
push({ op: "drain" }, "asked it to persist and then to shut down, in that order");

push({ op: "world", healthy: true, requests: [{ throw: "socket hang up" }, { throw: "socket hang up" }] });
push({ op: "stopEngine", opts: { budgetMs: 2000 } },
  "a persist and a shutdown that both fail are both reported");
push({ op: "drain" }, "and both calls were still made");

push({ op: "world", healthy: true, requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 2000, persist: false } },
  "persist false skips the persist");
push({ op: "drain" }, "so only the shutdown was asked for");

push({ op: "world", healthy: true, requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 2000, persist: 0 } },
  "but a zero does not, because the test is !== false");
push({ op: "drain" }, "and the persist was asked for after all");

push({ op: "world", healthy: true, windows: true, stopStatus: 0, stopSaid: "a\nb\nc\nd\ne\nf",
      requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 1000 } },
  "on windows the script is asked, and it works");
push({ op: "world", healthy: true, windows: true, stopStatus: 1, stopSaid: "", requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 1000 } },
  "and when the script fails too, the engine is not gone");
push({ op: "world", windows: false });

/* replacing -------------------------------------------------------------------------------- */
push({ op: "world", healthy: false, startOk: true });
push({ op: "replaceEngine" }, "replacing an engine that was not there just starts one");
push({ op: "drain" }, "and really did start it");

push({ op: "world", healthy: false, startOk: false });
push({ op: "replaceEngine" }, "and reports it when the start fails");
push({ op: "drain" }, "draining the failed start");
push({ op: "world", startOk: true });

push({ op: "world", healthy: true, windows: false, requests: [{}, {}] });
push({ op: "replaceEngine", opts: { budgetMs: 1000 } },
  "a healthy engine that will not stop is NOT replaced");
push({ op: "drain" }, "and no second engine was started");

/* the counters after a replacement ------------------------------------------------------------- */
push({ op: "world", healthy: false, held: false });
push({ op: "tick" }, "counters: miss one");
push({ op: "tick" }, "counters: miss two");
push({ op: "tick" }, "counters: miss three, which starts one");
push({ op: "state" }, "so there is something to clear");
push({ op: "stopEngine" }, "stopping an engine that is already gone");
push({ op: "state" }, "leaves the counters exactly as they were");
/* healthyFor: the engine answers twice - the first check and the one
   at the top of the wait loop - and is gone after that. */
push({ op: "world", healthyFor: 1, requests: [{}, {}] });
push({ op: "stopEngine", opts: { budgetMs: 5000 } }, "but stopping one that really stops");
push({ op: "state" }, "clears them, because they describe an engine that no longer exists");
push({ op: "drain" }, "quietly");

/* the switch ------------------------------------------------------------------------------------- */
push({ op: "state" }, "before watching, it is not watching");
push({ op: "startWatch" }, "starting the watch");
push({ op: "state" }, "says it is watching");
push({ op: "stopWatch" }, "and stopping it");
push({ op: "state" }, "says it is not");
push({ op: "setEnvSup", name: "AURION_NO_ENGINE_SUPERVISOR", value: "1" }, "with the switch off");
push({ op: "startWatch" }, "starting does nothing");
push({ op: "state" }, "and it is not watching");
push({ op: "drain" }, "but it says why");
push({ op: "setEnvSup", name: "AURION_NO_ENGINE_SUPERVISOR", value: null }, "and with the switch back on");
push({ op: "setEnvSup", name: "AURION_NO_ENGINE_SUPERVISOR", value: "0" }, "a zero is not a one");
push({ op: "startWatch" }, "so it watches");
push({ op: "stopWatch" }, "and stops again");
push({ op: "setEnvSup", name: "AURION_NO_ENGINE_SUPERVISOR", value: null });

/* the log on disk ------------------------------------------------------------------------------------ */
push({ op: "deskLog" }, "and all of it was written to the desk log, with a timestamp and a prefix");

/* ---- running both sides ---------------------------------------------- */

function envFor(root) {
  return {
    ...process.env,
    AURION_ROOT: root,
    AURION_DATA_DIR: path.join(root, "data"),
    AURION_CONFIG_DIR: path.join(root, "config"),
    AURION_PARITY_REPO: REPO,
    AURION_ENGINE_PORT: "",
    AURION_NO_ENGINE_SUPERVISOR: "",
    NODE_PATH: path.join(REPO, "backend", "node_modules"),
  };
}

/* ${ROOT} is expanded on each side, against its OWN tree: the two are
   deliberately different directories and the answer must not depend
   on which. */
function materialise(steps, root) {
  return steps.map((s) =>
    s.op === "writeFileSup" ? { ...s, text: s.text.split("${ROOT}").join(root) } : s);
}

function runJs() {
  const out = execFileSync(process.execPath, [RUNNER], {
    cwd: jsRoot,
    env: envFor(jsRoot),
    input: JSON.stringify({ root: jsRoot, supScript: materialise(script, jsRoot) }),
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out.toString("utf8"));
}

function runCs() {
  const res = spawnSync(EXE, [], {
    cwd: csRoot,
    env: envFor(csRoot),
    input: JSON.stringify({ root: csRoot, supScript: materialise(script, csRoot) }),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error("FAIL the C# side exited " + res.status);
    console.error(String(res.stderr || "").slice(-2000));
    process.exit(1);
  }
  return JSON.parse(res.stdout.toString("utf8"));
}

const js = runJs().supScript;
if (process.env.AURION_DUMP) {
  for (let i = 0; i < tags.length; i++) console.error(i + " " + tags[i] + " => " + JSON.stringify(js[i]).slice(0, 260));
}
const cs = runCs().supScript;

/* ---- judging ----------------------------------------------------------- */

const QUIET = Boolean(process.env.CI);
let failures = 0;
let passes = 0;
const failLines = [];
const fail = (what, why) => {
  failures++;
  const line = "FAIL " + what + (why ? "  \u2014 " + why : "");
  failLines.push(line);
  console.log(line);
};
const ok = (cond, what, why) => {
  if (!cond) { fail(what, why); return; }
  passes++;
  if (!QUIET) console.log("ok   " + what + (why ? "  \u2014 " + why : ""));
};
function die(message) {
  console.log("FAIL " + message);
  console.log("");
  console.log("supervisor parity: " + (failures + 1) + " failure(s).");
  process.exit(1);
}
function idx(tag) {
  const i = tags.indexOf(tag);
  if (i < 0) die("the harness asked for a step that is not in the script: " + tag);
  return i;
}
const at = (tag) => js[idx(tag)];

let firstBad = -1;
for (let i = 0; i < script.length; i++) {
  if (JSON.stringify(js[i]) !== JSON.stringify(cs[i])) { firstBad = i; break; }
}
if (firstBad >= 0) {
  const cut = (v) => JSON.stringify(v === undefined ? null : v).slice(0, 700);
  fail(`the whole script, ${script.length} steps`,
    `at step ${firstBad + 1} (${tags[firstBad]}): JS ${cut(js[firstBad])} vs C# ${cut(cs[firstBad])}`);
} else {
  ok(true, `the whole script, ${script.length} steps`, "every answer identical");
}
if (js.length !== cs.length) fail("both sides answered every step", `JS ${js.length} vs C# ${cs.length}`);

try {
  /* the port */
  ok(at("the port comes from the config") === 19000, "the port comes from the config");
  ok(at("and the environment wins over the config") === 19999,
    "and an explicit environment variable wins");
  ok(at("is not a port, so the config is used again") === 19000,
    "an empty variable is not an answer");
  ok(at("is a number that is not a number") === null,
    "and nonsense in it is NaN, which JSON writes as null",
    "not zero, and not the default - the port really does become NaN and the log line says so");

  /* the quiet case */
  ok(at("changes nothing except that it has been seen healthy").ever_seen_healthy === true,
    "a healthy tick records that the engine has been seen");
  ok(at("and writes no log line at all").logs.length === 0,
    "and writes nothing, because a working engine is not news");

  /* three strikes */
  ok(at("is one miss and no attempt").misses === 1 && at("is one miss and no attempt").attempts === 0,
    "one missed check is a miss and nothing else");
  ok(at("and still nothing in the log").logs.length === 0 && at("and still silent").logs.length === 0,
    "and two missed checks are still silent",
    "a busy engine that misses a poll is not a dead engine");
  ok(at("is when it starts the engine").attempts === 1,
    "the third missed check is the one that acts",
    "three, not one - that threshold is the whole design");
  const firstStart = at("saying so, once, with the count and the attempt number");
  ok(firstStart.starts.length === 1, "and exactly one engine was started");
  ok(firstStart.logs.length === 1 && /3 checks in a row/.test(firstStart.logs[0])
     && /attempt 1 of 5/.test(firstStart.logs[0]),
    "with one line naming the count and the attempt", firstStart.logs[0]);

  /* the backoff */
  ok(at("does not try again").attempts === 1 && at("and says nothing").starts.length === 0,
    "a tick straight afterwards does not start a second engine");
  ok(at("the first wait is twenty seconds").attempts === 1,
    "and nor does one a millisecond before the wait is up");
  ok(at("which is the second attempt").attempts === 2,
    "twenty seconds is the first wait",
    "measured: the wait is 10s x 2^attempts, and one attempt has already been made");
  ok(at("five attempts, and not yet given up").attempts === 5
     && at("five attempts, and not yet given up").gave_up === false,
    "and it doubles each time: twenty, forty, eighty, a hundred and sixty");
  ok(at("four more lines, one per attempt").starts.length === 3,
    "the remaining attempts each started exactly one engine",
    "the second attempt was drained a moment ago, so three are left here");

  /* giving up */
  const gaveUp = at("and it says so plainly");
  ok(gaveUp.gave_up === true, "the sixth time, it gives up");
  ok(gaveUp.resting_until !== "", "and says when it will try again", gaveUp.resting_until);
  const gaveUpLog = at("once, naming the log to read and how long it will rest");
  ok(gaveUpLog.logs.length === 1 && /engine\.log/.test(gaveUpLog.logs[0])
     && /10 minutes/.test(gaveUpLog.logs[0]),
    "naming the log to read and the length of the rest", gaveUpLog.logs[0]);
  ok(gaveUpLog.starts.length === 0, "and it did not start anything that time");
  ok(at("says nothing at all").logs.length === 0,
    "and it says it once, not every five seconds",
    "a log line every five seconds for ten minutes is not a diagnosis, it is noise");
  ok(at("and still saying when it will try again").gave_up === true,
    "a minute later it is still resting");
  const restOver = at("with two lines: the rest ending and the retry being requested");
  ok(restOver.logs.length === 2, "ten minutes later it says the rest is over and asks itself to try again",
    JSON.stringify(restOver.logs));
  ok(at("and the counters are clear").gave_up === false
     && at("and the counters are clear").attempts === 0,
    "and the counters are clear",
    "giving up for ever was the bug: the only cure used to be closing the product");

  /* recovery */
  ok(at("everything resets").misses === 0 && at("everything resets").attempts === 0,
    "an engine that answers resets everything");
  const back = at("with a line saying it is answering again");
  ok(back.logs.length === 1 && /answering again/.test(back.logs[0]),
    "and says so once", back.logs[0]);
  ok(at("says nothing, because nothing was wrong").logs.length === 0,
    "a second healthy tick says nothing");
  ok(at("and the time of the last attempt is still on the books").last_attempt_at !== "",
    "a recovery clears the counters but NOT the time of the last attempt",
    "so the backoff from the last collapse is still running when the next one begins - found by this harness, kept because both sides must agree");

  /* busy is not gone */
  ok(at("does NOT count as an attempt").attempts === 0,
    "an engine that holds the port is busy, not gone",
    "incrementing attempts here is what used to walk the supervisor towards giving up");
  const busy = at("and explains itself once");
  ok(busy.starts.length === 0, "so nothing is started");
  ok(busy.logs.length === 1 && /busy, not gone/.test(busy.logs[0]),
    "and it says why", busy.logs[0]);
  ok(at("and says nothing the second time").logs.length === 0,
    "once per stretch, not once per check");
  ok(at("on the first attempt, not the sixth").attempts === 1,
    "and when the port frees up it starts from attempt one",
    "the busy spell cost it nothing");

  /* resume */
  ok(at("says nothing, because nothing had been given up on").logs.length === 0,
    "resuming when nothing was wrong is silent");
  ok(at("but the counters are clear").misses === 0, "but still clears the counters");
  ok(at("given up again").gave_up === true, "a second collapse gives up again");
  const asked = at("which says who asked");
  ok(asked.logs.length === 1 && /a reload/.test(asked.logs[0]),
    "and a person reloading the page is a reason to try again, by name", asked.logs[0]);
  ok(at("and clears everything").gave_up === false, "which clears everything");
  ok(at("resuming with no reason given").gave_up === false
     && at("and with none at all").gave_up === false,
    "resuming twice more is harmless");

  /* which Python */
  ok(at("on linux, with nothing on disk, it is python3 from PATH").cmd === "python3",
    "on linux it is python3 from PATH");
  ok(at("is ignored").cmd === "python3",
    "a runtime.env naming a path that does not exist is ignored",
    "it is a record of an install, not a promise");
  ok(at("is believed, and says where it came from").from === "runtime.env",
    "and one naming a file that does exist is believed");
  ok(at("is refused even though it exists as a string").from !== "runtime.env",
    "the Store alias is refused even when runtime.env names it",
    "it is not an interpreter: started detached it exits silently");
  ok(at("and still checked for existence").cmd === "python3",
    "the key is matched case-insensitively and loosely, and still checked");
  ok(at("falls through").cmd === "python3", "a runtime.env with no PYTHON line falls through");
  ok(at("on windows, py -3.12 is tried first and believed when it is real").cmd === "py"
     && at("on windows, py -3.12 is tried first and believed when it is real").args[0] === "-3.12",
    "on windows the launcher is asked for 3.12 first");
  ok(at("the Store alias is refused and the next version is taken").args[0] === "-3.11",
    "and an alias answer moves on to the next version",
    "asking the PATH is not enough: py -3.12 can itself choose the Store build");
  ok(/unverified/.test(at("and when nothing can be verified it returns the launcher anyway, marked unverified").from),
    "and when nothing verifies it returns the launcher anyway, marked unverified",
    "a failed attempt with a log line beside it beats silently giving up");

  /* stopping */
  const notThere = at("stopping an engine that is not there");
  ok(notThere.ok === true && notThere.gone === true && notThere.stopped === false,
    "stopping an engine that is not there succeeds without stopping anything");
  ok(at("touches nothing").calls.length === 0, "and asks it nothing");

  const stubborn = at("stopping a healthy engine that never actually goes");
  ok(stubborn.gone === false && stubborn.ok === false,
    "an engine that never stops answering is not gone");
  const stubbornCalls = at("asked it to persist and then to shut down, in that order");
  ok(stubbornCalls.calls.length === 2
     && stubbornCalls.calls[0].path === "/v1/persist"
     && stubbornCalls.calls[1].path === "/v1/shutdown",
    "it persists BEFORE it asks it to shut down",
    "a kill would skip the saving, which is the trader's settings");
  ok(stubbornCalls.calls[0].timeout === 8000 && stubbornCalls.calls[1].timeout === 5000,
    "and the save is allowed longer than the shutdown",
    "the save is the only stage that is allowed to be slow");

  const failed = at("a persist and a shutdown that both fail are both reported");
  ok(failed.steps.some((s) => /persist failed/.test(s)),
    "a failed persist is reported rather than thrown");
  ok(failed.steps.some((s) => /shutdown request ended with/.test(s)),
    "and a shutdown that dies mid-reply is reported as that, not as failure",
    "the connection dying IS the shutdown working");

  ok(!at("persist false skips the persist").steps.some((s) => /persisted/.test(s)),
    "persist:false skips the save");
  ok(at("so only the shutdown was asked for").calls.length === 1,
    "and really does not ask for it");
  ok(at("and the persist was asked for after all").calls.length === 2,
    "but a zero is not false, so a zero still saves",
    "the test is !== false, and that is load-bearing");

  const scripted = at("on windows the script is asked, and it works");
  ok(scripted.forced === true && scripted.gone === true,
    "on windows the script can free the port");
  ok(scripted.steps.some((s) => /stop-engine\.ps1 to free port/.test(s)),
    "and says which port it asked about");
  ok(scripted.steps.some((s) => s.split(" ").length === 4),
    "keeping only the last four lines of what the script said",
    "the whole transcript in a step list helps nobody");
  ok(at("and when the script fails too, the engine is not gone").gone === false,
    "and when the script fails too, the engine is not gone");

  /* replacing */
  const freshStart = at("replacing an engine that was not there just starts one");
  ok(freshStart.ok === true && freshStart.started === true && freshStart.stopped === false,
    "replacing an engine that was not there starts one",
    "so that replace always ends with an engine running");
  ok(at("and really did start it").starts.length === 1, "and really did");
  ok(at("and reports it when the start fails").ok === false,
    "and reports it honestly when the start fails");

  const wouldNotStop = at("a healthy engine that will not stop is NOT replaced");
  ok(wouldNotStop.ok === false && wouldNotStop.error === "engine_would_not_stop",
    "an engine that will not stop is not replaced");
  ok(at("and no second engine was started").starts.length === 0,
    "and above all no second engine is started",
    "the newcomer loses the race for the port, exits, and the old one keeps answering - which looks like success");

  /* counters */
  ok(at("so there is something to clear").attempts === 1, "there was an attempt on the books");
  ok(at("leaves the counters exactly as they were").attempts === 1,
    "stopping an engine that was ALREADY gone leaves the counters alone",
    "measured: that path returns before the reset, so a supervisor mid-recovery keeps its place");
  ok(at("clears them, because they describe an engine that no longer exists").attempts === 0,
    "but a stop that really stopped something clears them",
    "otherwise the supervisor would start one behind the caller's back");

  /* the switch */
  ok(at("before watching, it is not watching").watching === false, "it is not watching to begin with");
  ok(at("says it is watching").watching === true, "starting makes it watch");
  ok(at("says it is not").watching === false, "and stopping makes it stop");
  ok(at("and it is not watching").watching === false,
    "the environment switch really switches it off");
  ok(at("but it says why").logs.some((l) => /AURION_NO_ENGINE_SUPERVISOR/.test(l)),
    "and it leaves a line saying so",
    "a developer running the engine by hand still deserves to know why nothing is watching");

  /* the log on disk */
  const disk = at("and all of it was written to the desk log, with a timestamp and a prefix");
  ok(disk.length > 10, `every line reached data/logs/desk.log`, `${disk.length} lines`);
  ok(disk.every((l) => /^\[[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z\] supervisor: /.test(l)),
    "each one stamped and prefixed, byte for byte the same on both sides");
} catch (e) {
  fail("the assertions ran to the end", "threw at " + (e && e.message ? e.message : String(e)));
}

console.log("");
if (failures) {
  console.log("FAILURES:");
  for (const line of failLines.slice(0, 12)) console.log(line.slice(0, 900));
  console.log(`supervisor parity: ${failures} failure(s).`);
  process.exit(1);
}
console.log(`supervisor parity: the C# matches the JavaScript - ${script.length} steps, ${passes} assertions.`);
