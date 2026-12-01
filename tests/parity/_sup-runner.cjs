/* The JavaScript side of the engine-supervisor parity run, in its own
   file so a deliberately-nudged copy can stand in for the C# while the
   harness itself is being proved to bite. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const REPO = process.env.AURION_PARITY_REPO;
const job = JSON.parse(fs.readFileSync(0, "utf8"));

/* config.js reads its file at load time, so the config is on disk
   before anything is required. */
for (const step of job.supScript) {
  if (step.op === "writeConfigSup") {
    fs.mkdirSync(process.env.AURION_CONFIG_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.AURION_CONFIG_DIR, "aurion.json"), step.text, "utf8");
  }
}

const sup = require(path.join(REPO, "backend/src/engine-supervisor.js"));
const paths = require(path.join(REPO, "backend/src/paths.js"));

let now = 1000000;
let healthy = false;
/* -1 means "the answer is whatever `healthy` says"; a number counts
   down, so an engine can really stop part way through a stop. */
let healthyFor = -1;
let held = false;
let windows = false;
let startOk = true;
let stopStatus = 1;
let stopSaid = "";
let requests = [];
let exe = [];
let logs = [];
let starts = [];
let calls = [];

sup._setSeams({
  now: () => now,
  healthy: () => {
    if (healthyFor < 0) return healthy;
    if (healthyFor === 0) return false;
    healthyFor -= 1;
    return true;
  },
  portHeld: () => held,
  platform: () => (windows ? "win32" : "linux"),
  logSink: (t) => logs.push(t),
  sleep: (ms) => { now += ms; return Promise.resolve(); },
  stopScript: () => ({ status: stopStatus, stdout: stopSaid }),
  realExe: () => (exe.length ? exe.shift() : null),
  request: (method, p, body, timeout) => {
    calls.push({ method, path: p, timeout });
    const next = requests.length ? requests.shift() : null;
    if (next && typeof next === "object" && next.throw) return Promise.reject(new Error(next.throw));
    return Promise.resolve(next);
  },
});
sup.setStarter(() => { starts.push(now); return startOk; });

const NUDGE = process.env.AURION_NUDGE || "";

const rel = (p) => {
  const norm = String(p).split("\\").join("/");
  const root = String(paths.ROOT).split("\\").join("/");
  if (norm.toLowerCase().startsWith(root.toLowerCase())) return "<root>" + norm.slice(root.length);
  /* the same fallback the C# uses: on Windows the long and short
     forms of a path name the same directory */
  const leaf = "/" + root.replace(/\/+$/, "").split("/").pop() + "/";
  const cut = norm.toLowerCase().indexOf(leaf.toLowerCase());
  return cut >= 0 ? "<root>" + norm.slice(cut + leaf.length - 1) : norm;
};

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

(async () => {
  const answers = [];
  for (const step of job.supScript) {
    try {
      let v;
      switch (step.op) {
        case "writeConfigSup": v = "written"; break;
        case "setEnvSup":
          if (step.value === null) delete process.env[step.name];
          else process.env[step.name] = step.value;
          v = "set";
          break;
        case "writeFileSup": {
          const full = path.join(paths.ROOT, step.path);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, step.text, "utf8");
          v = "written";
          break;
        }
        case "world":
          if ("now" in step) now = step.now;
          if ("healthy" in step) { healthy = Boolean(step.healthy); healthyFor = -1; }
          if ("healthyFor" in step) healthyFor = Number(step.healthyFor);
          if ("held" in step) held = Boolean(step.held);
          if ("windows" in step) windows = Boolean(step.windows);
          if ("startOk" in step) startOk = Boolean(step.startOk);
          if ("stopStatus" in step) stopStatus = Number(step.stopStatus);
          if ("stopSaid" in step) stopSaid = step.stopSaid;
          if ("requests" in step) requests = step.requests.slice();
          if ("exe" in step) exe = step.exe.slice();
          v = "world";
          break;
        case "advance": now += step.ms; v = now; break;
        case "tick":
          if (NUDGE === "eagerstart") {
            /* one missed check is enough */
            await sup.tick();
          }
          await sup.tick();
          v = "ticked";
          break;
        case "state": v = sup.state(); break;
        case "resume": v = sup.resume(step.why); break;
        case "startWatch": v = Boolean(sup.start()); break;
        case "stopWatch": sup.stop(); v = "stopped"; break;
        case "enginePort": v = sup.enginePort(); break;
        case "findPython": {
          const py = sup.findPython();
          v = { cmd: rel(py.cmd), args: py.args, from: py.from };
          break;
        }
        case "stopEngine": v = await sup.stopEngine(step.opts); break;
        case "replaceEngine": {
          if (NUDGE === "startanyway") {
            /* start a new engine even when the old one would not stop */
            const r = await sup.replaceEngine(step.opts);
            if (!r.ok && r.error === "engine_would_not_stop") {
              starts.push(now);
              v = Object.assign({}, r, { ok: true, started: true });
              break;
            }
            v = r;
            break;
          }
          v = await sup.replaceEngine(step.opts);
          break;
        }
        case "drain":
          v = { logs, starts, calls };
          logs = [];
          starts = [];
          calls = [];
          break;
        case "deskLog": {
          const f = path.join(paths.DATA, "logs", "desk.log");
          v = fs.existsSync(f)
            ? fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => l.length > 0)
            : [];
          break;
        }
        default: v = "unknown-op";
      }
      answers.push(clone(v));
    } catch (e) {
      answers.push("error:" + (e && e.message ? e.message : String(e)));
    }
  }
  process.stdout.write(JSON.stringify({ supScript: answers }));
})();
