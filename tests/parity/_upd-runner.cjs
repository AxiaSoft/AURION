/* The JavaScript side of the updater parity run, in its own file so a
   deliberately-nudged copy can stand in for the C# while the harness
   itself is being proved to bite. */
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const REPO = process.env.AURION_PARITY_REPO;
const job = JSON.parse(fs.readFileSync(0, "utf8"));

/* Everything the modules read at load time has to be on disk first:
   config.js resolves its factory file when it is required, and
   paths.js fixes ROOT and DATA. */
for (const step of job.updScript) {
  if (step.op === "writeRootUpd" && step.pre) {
    const full = path.join(process.env.AURION_ROOT, step.path);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(step.b64, "base64"));
  }
}

const upd = require(process.env.AURION_UPD_MOD || path.join(REPO, "backend/src/updater.js"));
const github = require(path.join(REPO, "backend/src/github-update.js"));
const buildStamp = require(path.join(REPO, "backend/src/build-stamp.js"));

let now = 1700000000000;
let windows = false;
const ghReplies = [];
const srvReplies = [];
const sent = [];
const srvSent = [];
let relaunches = 0;
const eaCopies = [];
const timers = [];
let ghCalls = 0;
let cancelAfter = -1;

/* A stand-in for node:https that answers from a script. Every decision
   the modules make about the answer still runs for real. */
function fakeSocket(queue, log) {
  return {
    request(opts, cb) {
      log.push({
        host: String(opts.hostname || ""),
        port: Number(opts.port || 0),
        path: String(opts.path || ""),
        method: String(opts.method || ""),
        timeout: Number(opts.timeout || 0),
        auth: opts.headers && opts.headers.Authorization ? "bearer" : "",
        ifNoneMatch: (opts.headers && opts.headers["If-None-Match"]) || "",
        accept: (opts.headers && opts.headers.Accept) || "",
        agent: (opts.headers && opts.headers["User-Agent"]) || "",
        contentType: (opts.headers && opts.headers["Content-Type"]) || "",
        /* node puts this one in as a number; the header it sends is text */
        contentLength: String((opts.headers && opts.headers["Content-Length"]) || ""),
      });
      const req = new EventEmitter();
      let dead = false;
      let body = "";
      req.write = (chunk) => { body += String(chunk); };
      req.destroy = (err) => {
        if (dead) return;
        dead = true;
        process.nextTick(() => req.emit("error", err || new Error("socket hang up")));
      };
      req.end = () => {
        const at = log.length - 1;
        if (body) log[at].body = body;
        process.nextTick(() => {
          const next = queue.length ? queue.shift() : { fault: "ENOREPLY" };
          /* A cancel pressed while the install is running. It comes
             from outside the module, which is where a user is. */
          ghCalls += 1;
          if (cancelAfter >= 0 && ghCalls >= cancelAfter && queue === ghReplies) {
            cancelAfter = -1;
            try { upd.cancelApply(); } catch { /* nothing running */ }
          }
          if (next.fault !== undefined) {
            const e = new Error(next.fault || "network_error");
            if (next.fault) e.code = next.fault;
            req.emit("error", e);
            return;
          }
          if (next.timeout) { req.emit("timeout"); return; }
          const res = new EventEmitter();
          res.statusCode = Number(next.status);
          res.headers = next.headers || {};
          res.resume = () => {};
          cb(res);
          const buf = Buffer.from(next.b64 || "", "base64");
          const span = Number(next.chunk || 0) > 0 ? Number(next.chunk) : Math.max(1, buf.length);
          process.nextTick(() => {
            for (let i = 0; i < buf.length; i += span) {
              if (dead) return;
              res.emit("data", buf.subarray(i, Math.min(buf.length, i + span)));
            }
            if (dead) return;
            res.emit("end");
          });
        });
      };
      return req;
    },
  };
}

const ghSocket = fakeSocket(ghReplies, sent);
const srvSocket = fakeSocket(srvReplies, srvSent);

github._setSeams({ https: ghSocket, now: () => now });
upd._setSeams({
  now: () => now,
  platform: () => (windows ? "win32" : "linux"),
  serverSocket: srvSocket,
  copyEaScript: (script) => { eaCopies.push(path.basename(script)); },
  relaunch: () => { relaunches += 1; },
  scheduleTimer: (ms) => { timers.push(ms); },
});

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const rel = (p) => {
  const norm = String(p).split("\\").join("/");
  const root = String(process.env.AURION_ROOT).split("\\").join("/");
  if (norm.toLowerCase().startsWith(root.toLowerCase())) return "<root>" + norm.slice(root.length);
  const leaf = "/" + root.replace(/\/+$/, "").split("/").pop() + "/";
  const cut = norm.toLowerCase().indexOf(leaf.toLowerCase());
  return cut >= 0 ? "<root>" + norm.slice(cut + leaf.length - 1) : norm;
};

/* Paths and times are the two things that cannot be compared between
   two different trees on two different runs, so they are stated in
   terms both sides can agree on. */
function scrub(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    let s = v;
    s = s.split("\\").join("/");
    const root = String(process.env.AURION_ROOT).split("\\").join("/");
    /* the root turns up inside file contents too, not only at the start -
       and in a JSON file its separators are escaped, so it arrives
       doubled once the backslashes have been turned round */
    s = s.split(root.split("/").join("//")).join("<root>");
    s = s.split(root).join("<root>");
    s = s.replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/g, "<iso>");
    s = s.replace(/_[0-9]{13}(?![0-9])/g, "_<ms>");
    s = s.replace(/\.tmp\.[0-9]{13}/g, ".tmp.<ms>");
    return s;
  }
  if (Array.isArray(v)) return v.map(scrub);
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = scrub(v[k]);
    return out;
  }
  return v;
}

const listTree = (dir) => {
  const out = [];
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(path.relative(dir, full).split("\\").join("/"));
    }
  };
  walk(dir);
  out.sort();
  return out;
};

(async () => {
  const answers = [];
  for (const step of job.updScript) {
    try {
      let v;
      switch (step.op) {
        case "writeRootUpd": {
          const full = path.join(process.env.AURION_ROOT, step.path);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, Buffer.from(step.b64, "base64"));
          v = "written";
          break;
        }
        case "rmRootUpd":
          fs.rmSync(path.join(process.env.AURION_ROOT, step.path), { recursive: true, force: true });
          v = "removed";
          break;
        case "setEnvUpd":
          if (step.value === null) delete process.env[step.name];
          else process.env[step.name] = step.value;
          v = "set";
          break;
        case "clockUpd": now = step.ms; v = now; break;
        case "platformUpd": windows = Boolean(step.windows); v = windows; break;
        case "netUpd":
          ghReplies.length = 0;
          for (const r of step.replies || []) ghReplies.push(Object.assign({}, r));
          ghCalls = 0;
          cancelAfter = Number.isFinite(step.cancelAfter) ? step.cancelAfter : -1;
          v = "armed";
          break;
        case "srvUpd":
          srvReplies.length = 0;
          for (const r of step.replies || []) srvReplies.push(Object.assign({}, r));
          v = "armed";
          break;
        case "dropGhCache":
          github._setSeams({ https: ghSocket, now: () => now });
          v = "dropped";
          break;
        case "resetUpd":
          upd._setSeams({
            now: () => now,
            platform: () => (windows ? "win32" : "linux"),
            serverSocket: srvSocket,
            copyEaScript: (script) => { eaCopies.push(path.basename(script)); },
            relaunch: () => { relaunches += 1; },
            scheduleTimer: (ms) => { timers.push(ms); },
          });
          v = "reset";
          break;
        case "sourceKind": v = upd.getSourceKind(); break;
        case "sourceUrl": v = upd.getSourceUrl(); break;
        case "settings": v = upd.getSettings(); break;
        case "saveSettings": v = upd.saveSettings(step.patch); break;
        case "purgeToken": v = upd.purgeStoredToken(); break;
        case "manifest": {
          const m = upd.collectLocalManifest();
          v = { version: m.version, files: m.files.map((f) => f.path).sort(), count: m.files.length };
          break;
        }
        case "manifestCount": v = upd.collectLocalManifest().files.length; break;
        case "fileHash": v = upd.computeFileHash(path.join(process.env.AURION_ROOT, step.path)); break;
        case "checkUpd": v = await upd.checkForUpdates(); break;
        case "stateUpd": v = upd.getUpdateState(); break;
        case "progressUpd": v = upd.getApplyProgress(); break;
        case "cancelUpd": v = upd.cancelApply(); break;
        case "applyUpd": v = await upd.applyUpdate(step.id, step.serverUrl || "", step.opts || {}); break;
        case "repairUpd": v = await upd.repairInstall(step.opts || {}); break;
        case "purgeBytecodeUpd":
          v = upd.purgeBytecode(step.root ? path.join(process.env.AURION_ROOT, step.root) : undefined)
            .map(rel).sort();
          break;
        case "purgeCachesUpd":
          v = upd.purgeCaches(step.root ? path.join(process.env.AURION_ROOT, step.root) : undefined)
            .map(rel).sort();
          break;
        case "webviewProfile": v = upd.webviewProfileDir() ? "<profile>" : ""; break;
        case "nextDelay": v = upd.nextCheckDelayMs(step.last, step.now); break;
        case "guardUpd":
          if (step.verdict === undefined || step.verdict === "none") upd.setAutoInstallGuard(null);
          else if (step.verdict === "throws") upd.setAutoInstallGuard(() => { throw new Error("guard blew up"); });
          else upd.setAutoInstallGuard(() => step.verdict);
          v = "guard";
          break;
        case "maybeAuto": v = await upd.maybeAutoInstall(step.res); break;
        case "startAuto": upd.startAutoChecker(); v = upd.autoCheckerArmed(); break;
        case "stopAuto": upd.stopAutoChecker(); v = upd.autoCheckerArmed(); break;
        case "takeFromSnapshotUpd": {
          const snap = new Map();
          for (const e of step.entries || []) snap.set(e.name, Buffer.from(e.b64, "base64"));
          const got = upd.takeFromSnapshot(snap, step.file);
          v = got ? { filePath: got.filePath, hash: got.hash, len: got.buffer.length } : null;
          break;
        }
        case "restoreUpd":
          v = upd.restoreFromBackup(path.join(process.env.AURION_ROOT, step.backupDir), step.applied).sort();
          break;
        case "readFileUpd": {
          const full = path.join(process.env.AURION_ROOT, step.path);
          v = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
          break;
        }
        case "sha256Upd": {
          const full = path.join(process.env.AURION_ROOT, step.path);
          v = fs.existsSync(full)
            ? crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex")
            : null;
          break;
        }
        case "lsUpd": v = listTree(path.join(process.env.AURION_ROOT, step.path)); break;
        case "stampUpd": v = buildStamp.read(); break;
        case "drainUpd":
          /* spliced rather than reassigned: the fake sockets hold a
             reference to these arrays */
          v = { sent: sent.slice(), srvSent: srvSent.slice(), relaunches, eaCopies: eaCopies.slice(), timers: timers.slice() };
          sent.length = 0;
          srvSent.length = 0;
          relaunches = 0;
          eaCopies.length = 0;
          timers.length = 0;
          break;
        default: v = "unknown-op";
      }
      answers.push(scrub(clone(v)));
    } catch (e) {
      answers.push("error:" + (e && e.message ? e.message : String(e)));
    }
  }
  process.stdout.write(JSON.stringify({ updScript: answers }));
})();
