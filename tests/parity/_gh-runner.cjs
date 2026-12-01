/* The JavaScript side of the github-update parity run, in its own file
   so a deliberately-nudged copy can stand in for the C# while the
   harness itself is being proved to bite. */
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const REPO = process.env.AURION_PARITY_REPO;
const job = JSON.parse(fs.readFileSync(0, "utf8"));
const NUDGE = process.env.AURION_NUDGE || "";

/* Files the module will read must exist before it is required: paths.js
   fixes ROOT and DATA at load time. */
for (const step of job.ghScript) {
  if (step.op === "writeRootGh" && step.pre) {
    const full = path.join(process.env.AURION_ROOT, step.path);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(step.b64, "base64"));
  }
}

const gh = require(path.join(REPO, "backend/src/github-update.js"));

let now = 1700000000000;
let replies = [];
let sent = [];
let bytes = [];

/* A stand-in for node:https that answers from a script. Everything the
   module does with the answer - the status rules, the redirect rules,
   the rate accounting, the size ceiling - still runs for real. */
const fakeHttps = {
  request(opts, cb) {
    sent.push({
      host: String(opts.hostname || ""),
      path: String(opts.path || ""),
      timeout: Number(opts.timeout || 0),
      auth: opts.headers && opts.headers.Authorization ? "bearer" : "",
      ifNoneMatch: (opts.headers && opts.headers["If-None-Match"]) || "",
      accept: (opts.headers && opts.headers.Accept) || "",
      agent: (opts.headers && opts.headers["User-Agent"]) || "",
      apiVersion: (opts.headers && opts.headers["X-GitHub-Api-Version"]) || "",
    });
    const req = new EventEmitter();
    let dead = false;
    req.destroy = (err) => {
      if (dead) return;
      dead = true;
      process.nextTick(() => req.emit("error", err || new Error("socket hang up")));
    };
    req.end = () => {
      process.nextTick(() => {
        const next = replies.length ? replies.shift() : { fault: "ENOREPLY" };
        if (next.fault !== undefined) {
          const e = new Error("transport");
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

gh._setSeams({ https: fakeHttps, now: () => now });

const onBytes = (n) => { bytes.push(n); };

const sha1 = (buf) => crypto.createHash("sha1").update(buf).digest("hex");

const zipShape = (map) => {
  const out = [];
  for (const [name, buf] of map) out.push({ name, len: buf.length, sha1: sha1(buf) });
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
};

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const errOf = (e) => {
  const m = e && e.message ? e.message : String(e);
  const row = { error: m };
  if (e && e.resetAt !== undefined) row.resetAt = e.resetAt;
  if (e && e.retryAfterSeconds !== undefined) row.retryAfterSeconds = e.retryAfterSeconds;
  return row;
};

(async () => {
  const answers = [];
  for (const step of job.ghScript) {
    try {
      let v;
      switch (step.op) {
        case "writeRootGh": {
          const full = path.join(process.env.AURION_ROOT, step.path);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, Buffer.from(step.b64, "base64"));
          v = "written";
          break;
        }
        case "setEnvGh":
          if (step.value === null) delete process.env[step.name];
          else process.env[step.name] = step.value;
          v = "set";
          break;
        case "clockGh": now = step.ms; v = now; break;
        case "netGh": replies = (step.replies || []).map((r) => Object.assign({}, r)); v = "armed"; break;
        case "dropCacheGh":
          /* a restarted backend: the on-disk cache is all it has */
          gh._setSeams({ https: fakeHttps, now: () => now });
          v = "dropped";
          break;
        case "isShippableGh": v = gh.isShippable(step.path); break;
        case "isProtectedGh": v = gh.isProtected(step.path); break;
        case "getSourceGh": v = gh.getSource(step.cfg); break;
        case "describeGh": v = gh.describe(gh.getSource(step.cfg)); break;
        case "blobShaGh": v = gh.blobSha(Buffer.from(step.b64, "base64")); break;
        case "localBlobShaGh": v = gh.localBlobSha(step.path); break;
        case "localVersionGh": v = gh.localFactoryVersion(); break;
        case "rateStateGh": v = gh.rateState(); break;
        case "rateExhaustedGh": v = gh.rateExhausted(); break;
        case "rateErrorGh": v = errOf(gh.rateLimitError()); break;
        case "firstParentChainGh": v = gh.firstParentChain(step.list); break;
        case "landingForGh": v = gh.landingFor(step.list, step.chain, step.sha); break;
        case "requestGh":
          try { v = await gh.request(gh.getSource(step.cfg), step.path, step.timeout || 20000); }
          catch (e) { v = errOf(e); }
          break;
        case "downloadGh":
          try {
            const buf = await gh.download(gh.getSource(step.cfg), step.url, 120000, 0, onBytes);
            v = { len: buf.length, sha1: sha1(buf) };
          } catch (e) { v = errOf(e); }
          break;
        case "readZipGh":
          try { v = zipShape(gh.readZip(Buffer.from(step.b64, "base64"))); }
          catch (e) { v = errOf(e); }
          break;
        case "fetchSnapshotGh":
          try { v = zipShape(await gh.fetchSnapshot(step.cfg, step.ref)); }
          catch (e) { v = errOf(e); }
          break;
        case "fetchFileGh":
          try {
            const got = await gh.fetchFile(step.cfg, step.file);
            v = { filePath: got.filePath, hash: got.hash, len: got.buffer.length, sha1: sha1(got.buffer) };
          } catch (e) { v = errOf(e); }
          break;
        case "remoteVersionGh":
          try { v = await gh.remoteVersion(step.cfg, step.entry); }
          catch (e) { v = errOf(e); }
          break;
        case "dailySeqGh":
          try { v = await gh.dailySeq(gh.getSource(step.cfg), step.when, step.sha); }
          catch (e) { v = errOf(e); }
          break;
        case "resolveTargetGh":
          try { v = await gh.resolveTarget(gh.getSource(step.cfg)); }
          catch (e) { v = errOf(e); }
          break;
        case "checkGh":
          try {
            const r = await gh.check(step.cfg, step.opts || {});
            if (NUDGE === "clockonanycommit") r.version_changed = r.update_available;
            if (NUDGE === "shipeverything" && r.update) {
              r.update.file_count += 1;
            }
            v = r;
          } catch (e) { v = errOf(e); }
          break;
        case "drainGh":
          v = { sent, bytes, left: replies.length };
          sent = [];
          bytes = [];
          break;
        case "cacheGh": {
          const f = path.join(process.env.AURION_DATA_DIR, "github-cache.json");
          if (!fs.existsSync(f)) { v = null; break; }
          const parsed = JSON.parse(fs.readFileSync(f, "utf8"));
          const paths = parsed.paths || {};
          v = {
            keys: Object.keys(paths).sort(),
            rate: parsed.rate || {},
            etags: Object.keys(paths).sort().map((k) => String(paths[k].etag || "")),
            at: Object.keys(paths).sort().map((k) => Number(paths[k].at || 0)),
            bodyLens: Object.keys(paths).sort().map((k) => String(paths[k].body || "").length),
          };
          break;
        }
        default: v = "unknown-op";
      }
      answers.push(clone(v));
    } catch (e) {
      answers.push("error:" + (e && e.message ? e.message : String(e)));
    }
  }
  process.stdout.write(JSON.stringify({ ghScript: answers }));
})();
