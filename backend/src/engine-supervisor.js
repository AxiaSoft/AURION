"use strict";

/**
 * Keep the engine running. Nobody should have to close the app for that.
 *
 * Reported from the field, straight after an update: "the engine would
 * not start and I had to close the app and open it again". That is an
 * accurate description of the only recovery that existed. The launcher
 * starts the engine once, at boot, and then nothing anywhere watches it:
 * if it loses the race for its port against the process being replaced,
 * or dies on a bad import, or is killed with the window, the desk comes
 * up perfectly and every request behind it answers "engine_offline"
 * forever. Closing and reopening worked because the launcher runs again
 * - which is a restart of the whole product to fix one process.
 *
 * So the desk watches it. The engine is down for long enough to be
 * really down, the desk starts it, and says so in the log. That is also
 * what makes the update restart trustworthy: the restart script stops
 * both processes and starts them again, and if the engine half of that
 * does not take, this picks it up seconds later instead of leaving a
 * desk talking to nothing.
 *
 * Deliberately conservative, because the failure mode of a supervisor is
 * worse than the failure it fixes:
 *
 *   * It starts the engine only after several consecutive failed health
 *     checks, never on one. A busy engine that misses a poll is not a
 *     dead engine.
 *   * One start at a time, with a cooling-off period between attempts
 *     that grows, and a ceiling on consecutive attempts. An engine that
 *     cannot start - a missing library, an unsupported Python - must not
 *     be respawned in a loop; it must be reported once and left alone.
 *   * The counter resets the moment the engine answers, so a machine
 *     that has been healthy for a day is allowed a fresh set of attempts
 *     the next time something goes wrong.
 *   * The port is the lock, and it is now ASKED rather than assumed.
 *     The old note here said a second engine "would fail and exit", so
 *     losing the race cost "one line in a log". That was wrong, and it
 *     is the bug behind the engine going offline and online and
 *     offline again. uvicorn binds its socket AFTER running
 *     application startup, so a doomed second engine first imported
 *     numpy, pandas and scikit-learn and attached to MetaTrader -
 *     seconds of work on a machine that was, by definition, already
 *     too busy to answer a health check in time. That guaranteed the
 *     next checks were missed too, which spawned another one. The
 *     engine was never dying; the cure was causing the disease.
 *
 *     So: if something is listening on the engine's port, there IS an
 *     engine and this supervisor does nothing at all. Not a failed
 *     attempt, not a step towards giving up - nothing. A busy engine
 *     is not a dead engine, and now there is a way to tell them apart
 *     that does not depend on the engine being free to answer.
 *
 * AURION_NO_ENGINE_SUPERVISOR=1 switches it off, for a developer running
 * the engine by hand in a terminal.
 */

const fs = require("fs");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");

const { ROOT, DATA } = require("./paths");
const engine = require("./engine");
const { load: loadConfig } = require("./config");

const CHECK_MS = 5000;
/* Three misses, not one: the engine is single-threaded in places and a
   backtest can make it slow to answer without being gone. */
const MISSES_BEFORE_START = 3;
const MAX_ATTEMPTS = 5;
/* Grows with each failed attempt: 10s, 20s, 40s, 80s, 160s. A machine
   that is missing a Python library will never start, and hammering it
   only fills the log. */
const BACKOFF_BASE_MS = 10000;

/* How long a desk that has given up waits before it tries once more.
 *
 * Reported as "when I reset or refresh, the engine never comes up
 * again". It never did. Five failed attempts set `attempts` past
 * MAX_ATTEMPTS, and the only thing that ever cleared it was the engine
 * answering a health check - which nothing was left to bring about.
 * That state survived every reload of the page, because the page is
 * not what was broken, and the only cure was closing the whole product
 * and opening it again. Which is precisely the complaint this
 * supervisor was written to remove.
 *
 * The reasons an engine fails to start are not all permanent. A port
 * still held by a process on its way out, a machine that has not
 * finished waking its disk, an engine whose event loop was blocked long
 * enough to miss five health checks - all of those pass. A missing
 * Python library does not, and this is slow enough that it costs one
 * log line every ten minutes rather than a loop.
 *
 * So giving up is now a rest, not a death. */
const GIVE_UP_REST_MS = 10 * 60 * 1000;

let timer = null;
let misses = 0;
let attempts = 0;
let lastAttemptAt = 0;
let starting = false;
let everSeenHealthy = false;
/* When the attempt ceiling was reached, or 0 when it has not been. */
let gaveUpAt = 0;
/* True while we have already said "busy, not gone" for this stretch,
   so the explanation appears once rather than every five seconds. */
let busyNoted = false;

/* Additive test seams. Production behaviour is unchanged: every one
   defaults to what this module did before. They exist so the C#
   parity harness can drive both implementations through the same
   health answers, the same clock and the same port probe - and so
   that neither side ever really spawns an interpreter or really waits
   five seconds. */
let _now = () => Date.now();
let _healthy = null;      /* null means ask the engine module */
let _portHeld = null;     /* null means really open a socket */
let _request = null;      /* null means ask the engine module */
let _platform = () => process.platform;
let _stopScript = null;   /* null means really run powershell */
let _sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let _realExe = null;      /* null means really probe the interpreter */
let _logSink = null;

function _setSeams(seams = {}) {
  if (seams.now) _now = seams.now;
  if ("healthy" in seams) _healthy = seams.healthy;
  if ("portHeld" in seams) _portHeld = seams.portHeld;
  if ("request" in seams) _request = seams.request;
  if (seams.platform) _platform = seams.platform;
  if ("stopScript" in seams) _stopScript = seams.stopScript;
  if (seams.sleep) _sleep = seams.sleep;
  if ("realExe" in seams) _realExe = seams.realExe;
  if ("logSink" in seams) _logSink = seams.logSink;
}

function _resetState() {
  misses = 0;
  attempts = 0;
  lastAttemptAt = 0;
  starting = false;
  everSeenHealthy = false;
  gaveUpAt = 0;
  busyNoted = false;
  if (timer) { clearInterval(timer); timer = null; }
}

function logLine(text) {
  if (_logSink) _logSink(text);
  const file = path.join(DATA, "logs", "desk.log");
  try { fs.mkdirSync(path.join(DATA, "logs"), { recursive: true }); } catch { /* */ }
  try { fs.appendFileSync(file, `[${new Date(_now()).toISOString()}] supervisor: ${text}\n`); } catch { /* */ }
}

/**
 * Which Python, in the order the launcher itself trusts them.
 *
 * data/runtime.env is written by setup and holds absolute paths, which
 * is the only reliable answer on Windows: PATH does not contain a
 * per-user Python in a console that started before it was installed,
 * and the Store alias in WindowsApps is not an interpreter at all - it
 * exits silently when started detached, which is exactly how this
 * starts things.
 */
const STORE_ALIAS = /WindowsApps/i;

/**
 * Is this command a real interpreter, or the Store alias wearing one of
 * its many hats?
 *
 * Asking the path is not enough. `py -3.12` is a path to the launcher,
 * not to the interpreter it chooses, and on a machine whose only Python
 * 3.12 came from the Microsoft Store the launcher chooses the Store
 * build: sys.executable points back into WindowsApps, which exits
 * silently when started detached - and detached is exactly how this
 * starts things. So the interpreter is asked what it is. One short
 * synchronous probe, once, at the moment we are about to spawn an
 * engine that would otherwise die without writing a line.
 */
function realExecutable(cmd, args) {
  if (_realExe) return _realExe(cmd, args);
  try {
    const { spawnSync } = require("child_process");
    const out = spawnSync(cmd, [...args, "-c", "import sys;print(sys.executable)"], {
      encoding: "utf8", timeout: 8000, windowsHide: true,
    });
    if (out.status !== 0) return null;
    const exe = String(out.stdout || "").trim().split(/\r?\n/).pop().trim();
    return exe || null;
  } catch { return null; }
}

function usable(cmd, args) {
  const exe = realExecutable(cmd, args);
  return Boolean(exe) && !STORE_ALIAS.test(exe);
}

function findPython() {
  const tried = [];
  const envFile = path.join(DATA, "runtime.env");
  try {
    const raw = fs.readFileSync(envFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*PYTHON\s*=\s*(.+?)\s*$/i.exec(line);
      if (m && m[1] && !STORE_ALIAS.test(m[1]) && fs.existsSync(m[1])) return { cmd: m[1], args: [], from: "runtime.env" };
      if (m) tried.push(m[1]);
    }
  } catch { /* no file is normal */ }

  const bundled = _platform() === "win32"
    ? path.join(ROOT, "runtime", "python", "python.exe")
    : path.join(ROOT, "runtime", "python", "bin", "python3");
  if (fs.existsSync(bundled)) return { cmd: bundled, args: [], from: "bundled runtime" };

  if (_platform() === "win32") {
    /* The launcher, newest supported version first - and each one is
       asked where it really lives before it is believed. Refusing the
       alias only when runtime.env named it was half a guard: the same
       alias walked in through `py -3.12`, and then setup recorded it,
       which is how an installation ended up with the one interpreter
       every script here was written to refuse. */
    for (const v of ["-3.12", "-3.11", "-3.10"]) {
      if (usable("py", [v])) return { cmd: "py", args: [v], from: "py launcher" };
    }
    if (usable("python", [])) return { cmd: "python", args: [], from: "PATH" };
    /* Nothing passed. Say so by returning the launcher anyway: the
       attempt fails, and a failed attempt with a log line beside it is
       more use than a supervisor that silently stops trying. */
    return { cmd: "py", args: ["-3.12"], from: "py launcher (unverified)" };
  }
  return { cmd: "python3", args: [], from: "PATH" };
}

function enginePort() {
  try {
    const cfg = loadConfig();
    return Number(process.env.AURION_ENGINE_PORT || (cfg.engine && cfg.engine.port) || 18765);
  } catch { return 18765; }
}

/* The one seam.
 *
 * Everything else here can be exercised honestly - health is a function
 * on another module and can be faked - but "did it decide to start the
 * engine" cannot be checked by actually starting one: a test suite that
 * spawns interpreters is a test suite that leaves processes behind on
 * whatever machine runs it. The decision is what matters and it is what
 * gets tested; the spawn is swapped out underneath. Production never
 * touches this, and the default is the real thing. */
let starter = null;
function setStarter(fn) { starter = typeof fn === "function" ? fn : null; }

/** Start one engine, detached, logging where the launcher logs. */
/**
 * Is anything listening on the engine's port?
 *
 * Asked by connecting, not by reading a pid file or trusting a handle
 * we spawned: the engine can be started by the launcher, by a repair
 * install, by a previous desk, or by the trader from a console, and
 * only the socket knows the truth about all of them.
 *
 * A refusal (ECONNREFUSED) is the one answer that means "free". Every
 * other outcome - connected, timed out, refused permission - is
 * treated as held, because the question this guards is "may I start a
 * second engine", and the safe answer to any doubt is no.
 */
function portHeld(timeoutMs = 1500) {
  if (_portHeld) return Promise.resolve(_portHeld());
  const port = enginePort();
  return new Promise((resolve) => {
    let done = false;
    const finish = (held) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch { /* */ }
      resolve(held);
    };
    const sock = net.connect({ port, host: "127.0.0.1" });
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(true));
    sock.once("error", (err) => finish(!(err && err.code === "ECONNREFUSED")));
  });
}

function startEngine() {
  if (starter) return starter();
  const log = path.join(DATA, "logs", "engine.log");
  try { fs.mkdirSync(path.join(DATA, "logs"), { recursive: true }); } catch { /* */ }
  const py = findPython();
  const port = String(enginePort());
  const mainPy = path.join("engine", "main.py");
  const args = [...py.args, mainPy, "--host", "127.0.0.1", "--port", port];

  try {
    let child;
    if (_platform() === "win32") {
      /* Through hidden.vbs, like the launcher: a detached console window
         popping up on a trader's screen every time the engine is
         recovered would be its own bug report. */
      const hidden = path.join(ROOT, "scripts", "hidden.vbs");
      child = spawn("cscript.exe", ["//nologo", hidden, ROOT, log, py.cmd, ...args], {
        detached: true, stdio: "ignore", windowsHide: true, cwd: ROOT,
      });
    } else {
      const out = fs.openSync(log, "a");
      child = spawn(py.cmd, args, { detached: true, stdio: ["ignore", out, out], cwd: ROOT });
    }
    child.unref();
    logLine(`started the engine with ${py.cmd} (${py.from}) on port ${port}`);
    return true;
  } catch (err) {
    logLine(`could not start the engine with ${py.cmd}: ${err.message}`);
    return false;
  }
}

/**
 * Stop the engine, and know that it stopped.
 *
 * Lifted out of replaceEngine so that the two callers who need an engine
 * that is really gone - replacing it, and shutting the whole product
 * down when Windows asks AURION to close - cannot drift apart. "Asked it
 * to stop" is not "it stopped"; that assumption is what made every
 * earlier restart path unreliable.
 *
 * Three stages, each only reached because the one before it did not
 * work: persist and ask politely (the only stage allowed to be slow,
 * because it is the one that saves the trader's settings), wait for the
 * port to go quiet, then on Windows hand it to stop-engine.ps1, which
 * knows how to identify an AURION process and refuses to touch anything
 * else.
 */
async function stopEngine(opts) {
  const budgetMs = Number((opts && opts.budgetMs) || 30000);
  const deadline = _now() + budgetMs;
  const port = enginePort();
  const steps = [];
  const persist = !opts || opts.persist !== false;

  const alive = async () => {
    try { return await (_healthy ? _healthy() : engine.healthy()); } catch { return false; }
  };

  if (!(await alive())) {
    steps.push("engine was not answering");
    return { ok: true, stopped: false, gone: true, forced: false, steps };
  }

  /* 1. Save, then ask it to go. A kill would skip the saving. */
  if (persist) {
    try {
      await (_request ? _request("POST", "/v1/persist", {}, 8000) : engine.request("POST", "/v1/persist", {}, 8000));
      steps.push("settings persisted");
    } catch (err) {
      steps.push("persist failed: " + (err && err.message ? err.message : "unknown"));
    }
  }
  try {
    await (_request ? _request("POST", "/v1/shutdown", {}, 5000) : engine.request("POST", "/v1/shutdown", {}, 5000));
    steps.push("shutdown requested");
  } catch (err) {
    /* The connection dying mid-reply IS the shutdown working. */
    steps.push("shutdown request ended with " + (err && err.message ? err.message : "no reply"));
  }

  /* 2. Wait for it to actually be gone. */
  let gone = false;
  while (_now() < deadline) {
    if (!(await alive())) { gone = true; break; }
    await _sleep(500);
  }

  /* 3. Still there: make it go, carefully, and only on Windows where
        the script that knows how to do it safely lives. */
  let forced = false;
  if (!gone && _platform() === "win32") {
    forced = true;
    steps.push("asking stop-engine.ps1 to free port " + port);
    try {
      const script = path.join(ROOT, "scripts", "stop-engine.ps1");
      const run = _stopScript ? _stopScript() : require("child_process").spawnSync("powershell", [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
        "-Root", ROOT,
        /* ONLY the engine's ports. The desk's own port is deliberately
           not in this list: freeing it would kill the server answering
           the request that asked for this. */
        "-Ports", String(port) + "," + String(port + 1),
        "-TimeoutSec", "15",
      ], { timeout: Math.max(5000, deadline - _now()), windowsHide: true, encoding: "utf8" });
      const said = String((run && (run.stdout || "")) || "").trim();
      if (said) steps.push(said.split(/\r?\n/).slice(-4).join(" "));
      gone = run && run.status === 0;
    } catch (err) {
      steps.push("stop-engine.ps1 could not be run: " + (err && err.message ? err.message : "unknown"));
    }
    if (!gone && !(await alive())) gone = true;
  }

  if (gone) {
    /* The supervisor's counters describe an engine that no longer
       exists - and it must not start a new one behind our back. */
    misses = 0;
    attempts = 0;
    lastAttemptAt = 0;
    gaveUpAt = 0;
  }
  return { ok: Boolean(gone), stopped: Boolean(gone), gone: Boolean(gone), forced, steps };
}

/**
 * Replace a running engine with one that reads the files on disk now.
 *
 * The missing recovery, and the one the field keeps asking for. An
 * update writes new files; the engine that imported the old ones is
 * still running and still perfectly healthy, so the supervisor above -
 * which only ever starts an engine that is DOWN - correctly leaves it
 * alone. The desk then says "the engine is still running the previous
 * version" and the only cure on offer was a full restart of the
 * product, or closing the window and opening it again. For one
 * process.
 *
 * This stops that process and starts a new one, leaving the desk's own
 * server untouched. The desk stays up, the page is not reloaded, and
 * nobody has to close anything.
 *
 * Three stages, each only used because the one before it did not work:
 *
 *   1. ask the engine to shut itself down. It persists its settings on
 *      the way out, which a kill does not, so this is the only stage
 *      that is allowed to be slow;
 *   2. wait for the port to go quiet. "Asked it to stop" is not "it
 *      stopped" - that assumption is what made every previous restart
 *      path unreliable;
 *   3. on Windows, fall back to stop-engine.ps1, which knows how to
 *      identify an AURION process, refuses to touch anything else, and
 *      reports who is holding the port when it cannot.
 *
 * Only then is a new engine started. Starting one on top of a survivor
 * is the exact failure this is here to end: the new process loses the
 * race for the port, exits, and the old one keeps answering - which
 * looks like success to everything that only checks health.
 */
async function replaceEngine(opts) {
  const budgetMs = Number((opts && opts.budgetMs) || 30000);
  const steps = [];

  const alive = async () => {
    try { return await (_healthy ? _healthy() : engine.healthy()); } catch { return false; }
  };

  if (!(await alive())) {
    // Nothing to replace. Start one, so "replace" always ends with an
    // engine running rather than reporting that there was none.
    steps.push("engine was not answering");
    const started = startEngine();
    return { ok: started, steps, started, stopped: false, forced: false };
  }

  const halt = await stopEngine({ budgetMs });
  steps.push(...halt.steps);

  if (!halt.gone) {
    logLine("could not stop the running engine; not starting a second one");
    return {
      ok: false,
      error: "engine_would_not_stop",
      steps,
      started: false,
      stopped: false,
      forced: halt.forced,
    };
  }

  const started = startEngine();
  logLine(started ? "engine replaced in place" : "the old engine stopped but a new one could not be started");
  /* The supervisor's counters describe an engine that no longer exists. */
  misses = 0;
  attempts = 0;
  lastAttemptAt = 0;
  gaveUpAt = 0;
  return { ok: Boolean(started), steps, started, stopped: true, forced: halt.forced };
}

async function tick() {
  if (starting) return;
  let alive = false;
  try { alive = await (_healthy ? _healthy() : engine.healthy()); } catch { alive = false; }

  if (alive) {
    if (misses >= MISSES_BEFORE_START || attempts > 0) {
      logLine("the engine is answering again");
    }
    misses = 0;
    attempts = 0;
    gaveUpAt = 0;
    busyNoted = false;
    everSeenHealthy = true;
    return;
  }

  misses += 1;
  if (misses < MISSES_BEFORE_START) return;

  if (attempts >= MAX_ATTEMPTS) {
    /* Said once, not every five seconds. Something is wrong that
       restarting cannot fix, and the engine log is where it is. */
    if (attempts === MAX_ATTEMPTS) {
      attempts += 1;
      gaveUpAt = _now();
      logLine(`the engine did not come up after ${MAX_ATTEMPTS} attempts - see data/logs/engine.log. Resting for ${Math.round(GIVE_UP_REST_MS / 60000)} minutes, then trying again.`);
    }
    /* ...and then tried again. A desk that has given up for ever is a
       desk that can only be fixed by closing the product, and that is
       the bug, not the remedy. */
    if (gaveUpAt && _now() - gaveUpAt >= GIVE_UP_REST_MS) {
      logLine("trying the engine again after a rest");
      resume("rest over");
    }
    return;
  }

  const wait = BACKOFF_BASE_MS * Math.pow(2, attempts);
  if (lastAttemptAt && _now() - lastAttemptAt < wait) return;

  starting = true;
  try {
    /* Asked again immediately before spawning: everything above took
       seconds, and the engine may have come back inside them. */
    let nowAlive = false;
    try { nowAlive = await (_healthy ? _healthy() : engine.healthy()); } catch { nowAlive = false; }
    if (nowAlive) { misses = 0; attempts = 0; gaveUpAt = 0; return; }

    /* Silent, but listening.
     *
     * The engine is there - it holds the port - it is just too busy to
     * have answered inside the health timeout. Starting another one
     * cannot help and actively hurts: the spare boots, competes for
     * the same CPU, is refused the port and dies, and the engine it
     * was supposed to rescue misses the next check because of it.
     *
     * So nothing happens here. In particular `attempts` is NOT
     * incremented: an engine that is up must never be able to walk
     * this supervisor towards giving up. Said once per stretch, so a
     * long busy spell leaves one line rather than one every five
     * seconds. */
    let held = false;
    try { held = await portHeld(); } catch { held = false; }
    if (held) {
      if (!busyNoted) {
        busyNoted = true;
        logLine(`the engine is not answering but still holds port ${enginePort()} - it is busy, not gone; not starting a second one`);
      }
      return;
    }
    busyNoted = false;

    attempts += 1;
    lastAttemptAt = _now();
    logLine(`the engine has not answered ${misses} checks in a row - starting it (attempt ${attempts} of ${MAX_ATTEMPTS})`);
    startEngine();
  } finally {
    starting = false;
  }
}

/**
 * Let the engine be tried again, now.
 *
 * Two callers, and they are the same request in two voices:
 *
 *   * the rest period above expiring, which is the desk deciding that
 *     a failure ten minutes old is worth re-testing;
 *   * a person. Opening or reloading the desk is what somebody does
 *     when it is not working, and until now that gesture was answered
 *     with nothing at all - the supervisor had stopped trying and the
 *     page had no way to say "try again". Reloading now means what the
 *     trader clearly intends it to mean.
 *
 * It only clears the counters. The next tick does the work, a second
 * or so later, and it checks health first - so asking twice cannot
 * start two engines, and asking while one is healthy costs nothing.
 */
function resume(why) {
  const was = { misses, attempts, gave_up: attempts > MAX_ATTEMPTS };
  misses = 0;
  attempts = 0;
  lastAttemptAt = 0;
  gaveUpAt = 0;
  if (was.gave_up) logLine(`starting the engine again at the request of ${String(why || "the desk")}`);
  return was;
}

function start() {
  if (timer) return timer;
  if (process.env.AURION_NO_ENGINE_SUPERVISOR === "1") {
    logLine("disabled by AURION_NO_ENGINE_SUPERVISOR");
    return null;
  }
  timer = setInterval(() => { tick().catch(() => { /* never throw out of a timer */ }); }, CHECK_MS);
  /* Does not hold the process open: the desk's own server does that, and
     a supervisor that kept node alive by itself would turn a stopped
     desk into a process nobody can see. */
  if (timer.unref) timer.unref();
  return timer;
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

/** For the health endpoint and the tests: what the supervisor has seen. */
function state() {
  return {
    watching: Boolean(timer),
    misses,
    attempts,
    ever_seen_healthy: everSeenHealthy,
    last_attempt_at: lastAttemptAt ? new Date(lastAttemptAt).toISOString() : "",
    /* Said plainly, because this is the sentence support needs: the
       engine is down and the desk is not trying to start it right now.
       Not "never again" any more - resting, and the next line says
       until when. */
    gave_up: attempts > MAX_ATTEMPTS,
    resting_until: gaveUpAt ? new Date(gaveUpAt + GIVE_UP_REST_MS).toISOString() : "",
  };
}

module.exports = { _setSeams, _resetState, _logLine: logLine, _portHeld: portHeld, _startEngineReal: startEngine, start, stop, resume, state, startEngine, stopEngine, replaceEngine, setStarter, findPython, tick, enginePort, CHECK_MS, MISSES_BEFORE_START, MAX_ATTEMPTS, GIVE_UP_REST_MS };
