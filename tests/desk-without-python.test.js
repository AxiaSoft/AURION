/**
 * The desk comes up even when Python does not.
 *
 * Reported from the field: "I removed a PATH entry that belonged to
 * AURION's Python runtime. The engine runs, but the desk will not come
 * up" - and reinstalling the runtime, then the whole application, did
 * not help.
 *
 * Every part of that is explained by three faults, and each one is
 * pinned here.
 *
 *   1. db.js resolved Python on its own, looking only at `py`,
 *      `python` and `python3` ON THE PATH. It knew nothing about
 *      runtime/python or data/runtime.env - the two places that
 *      survive a PATH edit and the two places a reinstall rewrites.
 *      The engine was unaffected because the launcher starts it with
 *      an absolute path, which is exactly the reported asymmetry.
 *
 *   2. The desk called auth.boot() bare at module scope, above its own
 *      log wrapper and long before it listened. When the database
 *      could not be opened the process died having written nothing -
 *      so the launcher's "read the real error in desk.log" pointed at
 *      an empty file.
 *
 *   3. The launcher treated Python as a prerequisite of the DESK. A
 *      Python problem jumped to :NEEDINSTALL, which starts nothing at
 *      all - removing the one component that could have shown the
 *      trader what was wrong.
 *
 * Run: npm run test:deskpy
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-deskpy-"));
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

// ------------------------------------------------- one resolver, not three --

const python = require("../backend/src/python.js");

console.log("\n=== one resolver answers for the whole desk ===");

say(
  typeof python.resolve === "function" && typeof python.diagnosis === "function",
  "backend/src/python.js exists and exports a resolver",
);

{
  const db = read("backend/src/db.js");
  say(
    /require\("\.\/python"\)/.test(db),
    "db.js asks it instead of probing the PATH itself",
  );
  say(
    !/\{\s*cmd:\s*"py",\s*prefix:\s*\["-3\.12"\]\s*\}/.test(db),
    "the hardcoded PATH candidate list is gone from db.js",
  );
}

{
  const sup = read("backend/src/engine-supervisor.js");
  say(
    /pythonFinder\.resolve\(\)/.test(sup),
    "the engine supervisor asks the same resolver",
  );
}

console.log("\n=== it looks where a PATH edit cannot reach ===");

{
  // A bundled runtime is believed before anything on the PATH.
  const order = read("backend/src/python.js");
  say(/runtime", "python"/.test(order), "runtime/python is one of the places it looks");
  say(/runtime\.env/.test(order), "data/runtime.env is another");
  say(/windowsapps/i.test(order), "and the Microsoft Store alias is refused");
}

{
  // An explicit override wins, and is what a resolved launcher passes down.
  const before = process.env.AURION_PY;
  process.env.AURION_PY = "python3";
  python.reset();
  const r = python.resolve({ refresh: true });
  say(r.cmd === "python3" && r.from === "AURION_PY",
      "AURION_PY from the environment is honoured", `${r.cmd} from ${r.from}`);
  if (before === undefined) delete process.env.AURION_PY; else process.env.AURION_PY = before;
  python.reset();
}

{
  // Nothing found is still an answer, with the reason attached.
  const r = python.resolve({ refresh: true });
  say(typeof r.from === "string" && r.from.length > 0,
      "the resolver always says where its answer came from", r.from);
  say(r.ok === true || python.diagnosis().length > 0,
      "and when it found nothing, it says what it tried");
}

// --------------------------------------- the desk survives a broken database --

console.log("\n=== a desk that cannot read its users still starts ===");

{
  const index = read("backend/src/index.js");
  say(
    /try\s*\{\s*\n\s*auth\.boot\(\);/.test(index),
    "auth.boot() is no longer a bare call at module scope",
  );
  say(
    /bootFault/.test(index) && /backend:\s*bootFault\s*\?\s*"degraded"/.test(index),
    "and the failure is reported on /api/health rather than killing the process",
  );
  say(
    index.indexOf("bootFault") < index.indexOf("server.listen("),
    "the catch is above the point the server starts listening",
  );
}

{
  // The real thing: boot the desk with an interpreter that cannot
  // exist, and check it answers anyway.
  const port = 8731;
  /* The field fault, reproduced: an empty PATH, no bundled runtime and
     no runtime.env, so EVERY way of reaching an interpreter is gone.
     Note that a half-broken machine is not enough to prove anything -
     the resolver would simply fall through to the next candidate,
     which is the whole point of it. */
  const emptyBin = path.join(TMP, "empty-bin");
  fs.mkdirSync(emptyBin, { recursive: true });
  const env = {
    PATH: emptyBin,
    HOME: TMP,
    SystemRoot: process.env.SystemRoot || "",
    AURION_PORT: String(port),
    AURION_DATA_DIR: TMP,
    AURION_NO_SUPERVISOR: "1",
  };
  const probe = `
    const http = require("http");
    const t = setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, 25000);
    const tick = () => {
      const req = http.get({ host: "127.0.0.1", port: ${port}, path: "/api/alive", timeout: 1500 }, (res) => {
        let b = ""; res.on("data", (c) => { b += c; });
        res.on("end", () => { clearTimeout(t); console.log("ALIVE " + b); process.exit(0); });
      });
      req.on("error", () => setTimeout(tick, 400));
      req.on("timeout", () => { req.destroy(); setTimeout(tick, 400); });
    };
    tick();
  `;
  const desk = require("node:child_process").spawn(
    process.execPath, [path.join(ROOT, "backend", "src", "index.js")],
    { env, cwd: path.join(ROOT, "backend"), stdio: ["ignore", "pipe", "pipe"] },
  );
  let deskErr = "";
  desk.stderr.on("data", (c) => { deskErr += String(c); });
  const out = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", timeout: 40000 });
  const answered = /ALIVE/.test(String(out.stdout || ""));
  /* Give the log append a moment to land before reading it. */
  spawnSync(process.execPath, ["-e", "setTimeout(()=>{},700)"], { timeout: 5000 });
  let deskLog = "";
  try { deskLog = fs.readFileSync(path.join(TMP, "logs", "desk.log"), "utf8"); } catch { /* */ }
  try { desk.kill("SIGKILL"); } catch { /* */ }

  say(answered,
      "the desk listens and answers /api/alive with no usable Python",
      answered ? "" : (deskErr.split("\n").slice(-6).join(" | ") || "no output"));
  const complained = /(database could not be opened|WITHOUT its database)/i.test(deskErr + deskLog);
  say(complained,
      "and it says in desk.log why - the empty log was half of the reported fault",
      complained ? "" : JSON.stringify((deskErr + deskLog).slice(0, 200)));
}

// ------------------------------------------- the launcher starts it anyway --

console.log("\n=== the launcher no longer gates the desk on Python ===");

{
  const cmd = read("start-aurion.cmd");
  say(
    /if not defined PYCMD set "PYPROBLEM=1"/.test(cmd),
    "a missing interpreter is recorded, not treated as the end of the run",
  );
  say(
    !/if defined LIBSPROBLEM goto :NEEDINSTALL/.test(cmd),
    "missing engine libraries no longer jump straight to :NEEDINSTALL",
  );
  say(
    /:DESKONLY/.test(cmd) && /starting the desk without the engine/.test(cmd),
    "there is a path that starts the desk on its own",
  );
  say(
    /if not defined PYCMD goto :NOENGINE/.test(cmd),
    "and it skips the engine rather than spawning a blank command",
  );
  // The Node checks must still stop the run: without Node there is no desk.
  say(
    /if not defined NODECMD goto :NEEDINSTALL/.test(cmd),
    "Node is still a hard prerequisite, because the desk is Node",
  );
  const deskOnlyAt = cmd.indexOf(":DESKONLY");
  const launchAt = cmd.indexOf(":LAUNCH");
  say(deskOnlyAt > 0 && launchAt > 0 && cmd.indexOf("goto :LAUNCH", deskOnlyAt) > deskOnlyAt
        && cmd.indexOf("goto :LAUNCH", deskOnlyAt) < cmd.indexOf("\n:NEEDINSTALL"),
      "the desk-only path really does reach the launch");
}

// --------------------------------------- a port someone else already has --

console.log("\n=== another program on 8080 is not a reason to refuse ===");

{
  /* Reported from the field: Adobe Connect holds 8080 from login. Every
     start printed "AURION could not free these ports" and advised
     restarting Windows - advice that could never work, because Connect
     takes the port again on the next boot. The desk does not need that
     number; it needs A port. */
  const squatPort = 8080;
  let squatter = null;
  try {
    squatter = require("node:http").createServer((q, r) => r.end("not aurion"));
    squatter.listen(squatPort, "127.0.0.1");
  } catch { /* */ }

  const dataDir = path.join(TMP, "moved");
  const env = { ...process.env, AURION_DATA_DIR: dataDir, AURION_NO_SUPERVISOR: "1" };
  delete env.AURION_PORT;
  /* Into a file, not a pipe: this test blocks on spawnSync while it
     waits, so nothing would ever drain a pipe and the log would read
     as empty. */
  fs.mkdirSync(dataDir, { recursive: true });
  const logFile = path.join(TMP, "moved-desk.log");
  const fd = fs.openSync(logFile, "w");
  const desk = require("node:child_process").spawn(
    process.execPath, [path.join(ROOT, "backend", "src", "index.js")],
    { env, cwd: path.join(ROOT, "backend"), stdio: ["ignore", fd, fd] },
  );
  spawnSync(process.execPath, ["-e", "setTimeout(()=>{},6000)"], { timeout: 20000 });
  let log = "";
  try { log = fs.readFileSync(logFile, "utf8"); } catch { /* */ }

  const moved = /moving the desk to/.test(log);
  const crashed = /uncaughtException[\s\S]*EADDRINUSE/.test(log);
  say(moved && !crashed,
      "the desk steps up to the next free port instead of dying",
      moved ? (log.match(/moving the desk to \d+/) || [""])[0] : log.slice(0, 200));

  let published = "";
  try { published = fs.readFileSync(path.join(dataDir, "desk-port.txt"), "utf8").trim(); } catch { /* */ }
  say(published !== "" && published !== String(squatPort),
      "and writes the port it took into data/desk-port.txt, so the window can follow",
      published);

  try { desk.kill("SIGKILL"); } catch { /* */ }
  try { if (squatter) squatter.close(); } catch { /* */ }
}

{
  /* ws attaches its own "error" listener to the HTTP server and
     re-emits on itself. Unhandled, that throw aborted the listener
     chain before the handler that moves the desk could run - which is
     why the clash surfaced as an uncaught EADDRINUSE. */
  const index = read("backend/src/index.js");
  say(/wss\.on\("error"/.test(index),
      "the websocket server's error is handled, or the port move never runs");
}

{
  const cmd = read("start-aurion.cmd");
  say(/if errorlevel 2 \(call :PORTMOVED\)/.test(cmd),
      "the launcher tells a foreign port apart from one of ours that will not die");
  say(/desk-port\.txt/.test(cmd) && !/Waiting for the desk on http:\/\/127\.0\.0\.1:8080/.test(cmd),
      "and it waits on the port the desk actually took, not on 8080");
  const stop = read("scripts/stop-engine.ps1");
  say(/exit 2/.test(stop) && /\$foreignOnly/.test(stop),
      "stop-engine reports a foreign holder as news, not as a failure");
  const win = read("installer/window/AppWindow.cs");
  say(/desk-port\.txt/.test(win) && /private int DeskPort\(\)/.test(win),
      "the installer window reads the port rather than assuming 8080");
}

console.log("\n=== the engine's port is not sacred either ===");

{
  /* The desk moving was half the job: a foreign program on 18765 used
     to make the engine exit saying "an engine is already listening",
     which the supervisor believed - so the desk waited forever for an
     engine that was never going to exist. */
  const eng = read("backend/src/engine.js");
  say(/engine-port\.txt/.test(eng) && /publishedEnginePort/.test(eng),
      "the desk reads the port the engine published, not the one it hoped for");

  const sup = read("backend/src/engine-supervisor.js");
  say(/wantedEnginePort\(\)/.test(sup),
      "a NEW engine is started on the configured port, not pinned to where the last one landed");

  const py = read("engine/main.py");
  say(/_is_aurion_engine/.test(py) && py.indexOf("_is_aurion_engine(port)") < py.indexOf("for candidate in range(port + 1"),
      "and an engine already serving still wins, so two never run side by side");

  const cmd = read("start-aurion.cmd");
  say(/engine-port\.txt/.test(cmd) && /del \/q "data\\engine-port\.txt"/.test(cmd),
      "the launcher clears the stale number and then waits on the real one");

  const stop = read("scripts/stop-engine.ps1");
  say(/\$waitable/.test(stop),
      "and nobody waits 20 seconds for a port that belongs to someone else");
}

console.log(`\ndesk-without-python: ${failures.length} FAILED of ${pass + failures.length}`);
if (failures.length) { failures.forEach((f) => console.log("  x " + f)); process.exit(1); }
