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

console.log(`\ndesk-without-python: ${failures.length} FAILED of ${pass + failures.length}`);
if (failures.length) { failures.forEach((f) => console.log("  x " + f)); process.exit(1); }
