"use strict";
require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { v4: uuidv4 } = require("uuid");

const Store = require("./store");

const PORT = Number(process.env.PORT || 8898);
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || "").trim();
const ADMIN_PANEL_HASH = String(process.env.ADMIN_PANEL_HASH || "aurion-update-admin-x9k3").trim();
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
const UPDATE_FILES_DIR = path.join(DATA_DIR, "update_files");

function ensureSecureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
}
ensureSecureDir(DATA_DIR);
ensureSecureDir(UPDATE_FILES_DIR);
ensureSecureDir(path.join(DATA_DIR, "updates"));
ensureSecureDir(path.join(DATA_DIR, "files"));

const store = new Store(DATA_DIR);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

// security headers
/* Security headers.
 *
 * The policy here used to be "default-src 'none'; frame-ancestors
 * 'none'" on EVERY response, HTML included. For a JSON API that is
 * right. For a page it is fatal in a way that looks like bad work
 * rather than a blocked request: default-src 'none' means no style-src
 * and no script-src either, so the browser threw away the panel's own
 * <style> and <script> and drew the markup bare. The panel was reported
 * as "raw HTML with nothing graphical about it" - it was, because the
 * server had forbidden it its own stylesheet.
 *
 * So: keep 'none' for everything that is not a page, and give pages a
 * policy that allows exactly what they contain - their own inline style
 * and script, and fetches back to this origin. Nothing is loaded from
 * anywhere else, which is what the strict policy was protecting.
 */
const PAGE_CSP = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const API_CSP = "default-src 'none'";

/* The public front page contains no script of its own - only a <style>
 * block - so it does not need script-src 'unsafe-inline' the way the admin
 * panel does. Withholding it means a stored string that escapes the HTML
 * escaper still cannot execute: defence in depth behind escapeHtml. (S-003)
 */
const PUBLIC_PAGE_CSP = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'none'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

// Framing is refused, because a page that can be framed can be clicked
// through. ALLOW_FRAMING=1 lifts it for showing the panel inside a
// preview pane while developing; it is off unless asked for.
const ALLOW_FRAMING = String(process.env.ALLOW_FRAMING || "") === "1";

/** Pages call this; everything else keeps the locked-down default. */
function pageHeaders(res, csp) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy",
    (csp || PAGE_CSP) + "; frame-ancestors " + (ALLOW_FRAMING ? "*" : "'none'"));
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!ALLOW_FRAMING) res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy",
    API_CSP + "; frame-ancestors " + (ALLOW_FRAMING ? "*" : "'none'"));
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// The global parser runs before any route-level one, and a body it has
// already parsed is skipped downstream. So the `limit: "5mb"` written on
// /api/updates/check was dead code: the real ceiling for every route on this
// server, admin and public alike, was this 10mb — and the public check route
// is unauthenticated, so anyone could make the process buffer and parse 10MB
// of JSON per request.
//
// 10mb was never needed. The admin JSON routes carry small metadata objects
// and file uploads go through multer, not through here. 256kb covers them
// with room to spare. /api/updates/check is excluded so that its own 5mb
// parser is the one that actually applies to it — the one place a genuinely
// large body (an installed-file manifest) is legitimate.
app.use((req, res, next) => {
  if (req.path === "/api/updates/check") return next();
  return express.json({ limit: "256kb" })(req, res, next);
});

// CORS - only allow dashboard origin (configurable)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "http://127.0.0.1:8080,http://localhost:8080,app://aurion").split(",").map(s=>s.trim()).filter(Boolean);
app.use(require("cors")({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: false,
}));

// constant-time compare for admin token
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ---------------------------------------------------------------------------
// Rate limiting.
//
// This server had none of any kind. Every public route was unlimited: the
// update feed could be scraped flat out, `/api/updates/file/...` streams
// release binaries to anyone who asks, and `/api/updates/check` accepts a
// JSON body on every call. The admin routes were protected by a token but
// not by a limit, so the token itself could be guessed at line speed.
//
// Deliberately dependency-free. Adding `express-rate-limit` means editing
// this service's manifest and lockfile, and the whole point of F-274 was
// that installs pull dependencies; a counter in a Map is maybe forty lines
// and carries no supply chain. The trade-off is that the counters are
// per-process and in memory: they reset on restart and do not add up across
// instances behind a load balancer. That is the right shape for abuse
// control, and it is NOT a substitute for authentication anywhere.
//
/* Who is the caller, for rate-limiting purposes? (S-001)
 *
 * The previous version took the LEFTMOST x-forwarded-for entry whenever
 * TRUST_PROXY=1. That entry is written by whoever sent the request, so a
 * caller could put a different address in it each time and get a brand new
 * rate-limit bucket per request. Measured before this fix: 100 requests
 * with a rotating header, none refused; 100 with a fixed header, 40 refused.
 * The comment above it named F-260 as the bug to avoid and then reproduced
 * it exactly.
 *
 * The forwarded chain reads [client, proxy1, proxy2...]: entries on the
 * right were appended by hops we run, entries on the left are hearsay. So
 * only honour the header when the socket peer really is one of our proxies,
 * and then walk from the right to the first hop we do NOT run. That is the
 * furthest address we have any reason to believe.
 *
 * Configure UPDATE_TRUSTED_PROXIES with the addresses your proxies connect
 * from. TRUST_PROXY=1 is still accepted and means "a proxy on loopback",
 * which is what existing deployments using it actually have.
 */
function normalizeIp(raw) {
  const v = String(raw || "").trim();
  // Node reports IPv4 peers on a dual-stack socket as ::ffff:1.2.3.4, which
  // would otherwise never match the same client's entry in the list.
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  return (m ? m[1] : v).toLowerCase();
}

const TRUST_PROXY = String(process.env.TRUST_PROXY || "").trim() === "1";

const TRUSTED_PROXIES = new Set(
  String(process.env.UPDATE_TRUSTED_PROXIES || (TRUST_PROXY ? "127.0.0.1,::1" : ""))
    .split(",")
    .map(normalizeIp)
    .filter(Boolean),
);

function clientIp(req) {
  const peer = normalizeIp(req.socket && req.socket.remoteAddress);
  // Whatever the request claims, this is who is actually talking to us.
  if (!TRUSTED_PROXIES.has(peer)) return peer;

  const chain = String((req.headers && req.headers["x-forwarded-for"]) || "")
    .split(",")
    .map(normalizeIp)
    .filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    if (!TRUSTED_PROXIES.has(chain[i])) return chain[i];
  }
  // Every hop named is one of ours, so the proxy itself is the client.
  // x-real-ip is deliberately not consulted: it carries a single value with
  // no chain, so there is no way to tell which hop wrote it.
  return peer;
}

const rateHits = new Map();

// Unbounded growth here would be a denial of service in its own right: one
// caller per forged address would add a Map entry for ever. Sweep whenever
// the Map gets large, dropping only windows that are already expired.
function sweepRate(now) {
  if (rateHits.size < 10000) return;
  for (const [key, hits] of rateHits) {
    const live = hits.filter((t) => now - t < 3600000);
    if (live.length) rateHits.set(key, live);
    else rateHits.delete(key);
  }
}

/**
 * Allow `limit` requests per `windowMs` per caller per route.
 * Answers 429 and returns false when the caller is over.
 */
function rateLimit(limit, windowMs) {
  return function (req, res, next) {
    const now = Date.now();
    sweepRate(now);
    const key = clientIp(req) + ":" + req.path;
    const hits = (rateHits.get(key) || []).filter((t) => now - t < windowMs);
    hits.push(now);
    rateHits.set(key, hits);
    if (hits.length > limit) {
      res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ ok: false, error: "too_many_requests" });
    }
    return next();
  };
}

const adminThrottle = rateLimit(20, 60_000);

function requireAdmin(req, res, next) {
  // A bearer token with no attempt limit can be brute-forced at line speed.
  // Throttle before the comparison so a wrong token costs the caller time.
  return adminThrottle(req, res, () => requireAdminChecked(req, res, next));
}

function requireAdminChecked(req, res, next) {
  if (!ADMIN_TOKEN) {
    if (process.env.NODE_ENV === "production") {
      return res.status(500).json({ ok: false, error: "admin_not_configured" });
    }
  }
  const token = String(req.headers["x-admin-token"] || req.headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
  if (!ADMIN_TOKEN || !token || !safeEqual(token, ADMIN_TOKEN)) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }
  next();
}

// Extensions an update may contain. This list is enforced in fileFilter
// below; anything else is refused at upload time.
const UPLOAD_ALLOWED_EXTENSIONS = [
  ".js", ".json", ".py", ".html", ".css", ".ico",
  ".vbs", ".cmd", ".ps1", ".md", ".txt", ".exe", ".msi", ".zip",
];

// multer secure
const upload = multer({
  dest: path.join(DATA_DIR, "tmp"),
  limits: { fileSize: 50 * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => {
    /* Enforce the allow-list. (S-002)
     *
     * This used to compute `allowed`, ignore the result, and call
     * cb(null, true) under a comment promising a later check. There was no
     * later check anywhere in this file, so the list was decorative and any
     * extension was accepted and published to customer machines.
     */
    const ext = path.extname(file.originalname).toLowerCase();
    if (!UPLOAD_ALLOWED_EXTENSIONS.includes(ext)) {
      const err = new Error("extension_not_allowed");
      err.code = "EXTENSION_NOT_ALLOWED";
      err.rejectedName = file.originalname;
      return cb(err);
    }
    return cb(null, true);
  }
});
ensureSecureDir(path.join(DATA_DIR, "tmp"));

/* Which published release is the current one? (S-004)
 *
 * This existed three times: twice as a sort taking [0], and once on the
 * public front page as `live[live.length - 1]` over the store's own
 * newest-first order - which named the OLDEST release as the latest. The
 * page and the API disagreed about the same question.
 *
 * One function now answers it, so they cannot drift apart again.
 * Newest first; [0] is the current release, [] means nothing is published.
 */
function publishedNewestFirst(all) {
  return (all || [])
    .filter((u) => u && u.published === true)
    .sort((a, b) => {
      const ta = a.published_at || a.updated_at || "";
      const tb = b.published_at || b.updated_at || "";
      if (ta !== tb) return String(tb).localeCompare(String(ta));
      // Same timestamp: fall back to version, descending, so the order is
      // at least deterministic rather than whatever readdir happened to give.
      return String(b.version || "0.0.0").localeCompare(String(a.version || "0.0.0"));
    });
}

/* Escape text destined for HTML. (S-003)
 *
 * The front page is public and unauthenticated, and it printed the release
 * version straight into the markup. The version is attacker-influenced in
 * the sense that it is stored verbatim (only its length is checked), so
 * publishing a release named <script>...</script> served that script to
 * every anonymous visitor.
 */
function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Helper: sanitize file path to prevent traversal
function sanitizeFilePath(p) {
  // Character filter FIRST. It used to run last, which meant it could put
  // back the very thing the stripper had just removed: ".." is not present
  // in "a/. ./b", so the strip pass left it alone, and then deleting the
  // space produced "a/../b". A NUL byte did the same. Dropping the illegal
  // characters before looking for "<dot><dot>" is the only order in which
  // the search sees the string the caller will actually get.
  let clean = String(p).replace(/\\/g, "/").replace(/[^a-zA-Z0-9_\-./]/g, "");
  // And strip to a fixed point, because one pass is not enough either:
  // "....//" collapses to ".." under a single non-recursive replace.
  let previous;
  do {
    previous = clean;
    clean = clean.replace(/\.\./g, "");
  } while (clean !== previous);
  clean = clean.replace(/^\/+/, "");
  if (clean.length > 500) clean = clean.slice(0, 500);
  return clean;
}

function computeHash(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

// PUBLIC API - dashboard checks this
// GET /api/updates/latest - returns latest PUBLISHED update only
app.get("/api/updates/latest", rateLimit(60, 60_000), async (req, res) => {
  try {
    const all = await store.list("updates", 1000);
    const published = publishedNewestFirst(all);
    if (!published.length) {
      return res.json({ ok: true, update: null });
    }
    const latest = published[0];
    // return safe info without internal notes
    res.json({
      ok: true,
      update: signManifest({
        id: latest.id,
        version: latest.version,
        changelog: latest.changelog || "",
        published_at: latest.published_at,
        files: latest.files || [], // each { path, hash, size, url }
        mandatory: !!latest.mandatory,
      })
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: "internal" });
  }
});

// ---------------------------------------------------------------------------
// Release signing.
//
// This server signs nothing today, so a desk has no way to tell a release we
// cut from anything else that can answer at this address. TLS proves the
// host; it says nothing about the payload's origin. And because a manifest
// can ship backend/package.json - and applying an update runs npm install -
// control of this response is control of code execution on a trader's
// machine.
//
// The signature is over the SAME object the desk verifies, serialised the
// same deterministic way (keys sorted at every level, `signature` excluded,
// since it cannot cover itself).
//
// The private key is read from the environment and never written to disk by
// this process. It must NOT be the licence key, and ideally it does not live
// on this server at all - signing belongs with whoever cuts the release. A
// server that is taken over can then refuse to serve, or serve something
// old, but cannot mint a manifest the desks will accept.
//
// Unset = unsigned, exactly as before, and the desk treats that as
// "unverified" rather than "trusted". Nothing breaks by adding this; the
// protection only begins when a key exists on this side AND a public key is
// configured on the desks.
//   Generate:  openssl genpkey -algorithm ed25519 -out release.key
//              openssl pkey -in release.key -pubout -out release.pub
const SIGNING_KEY = String(process.env.UPDATE_SIGNING_KEY || "").replace(/\\n/g, "\n").trim();

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).filter((k) => k !== "signature").sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

/** Returns the manifest with a `signature` added, or unchanged if no key. */
function signManifest(manifest) {
  if (!SIGNING_KEY || !manifest) return manifest;
  try {
    const sig = crypto.sign(null, Buffer.from(canonicalJson(manifest), "utf8"),
                            crypto.createPrivateKey(SIGNING_KEY));
    return { ...manifest, signature: sig.toString("base64") };
  } catch (e) {
    // Never serve a manifest carrying a signature we failed to make.
    console.error("UPDATE SIGNING FAILED - serving unsigned:", e.message);
    return manifest;
  }
}

// GET /api/updates/check - dashboard sends its file manifest to check diff
app.post("/api/updates/check", rateLimit(30, 60_000), express.json({ limit: "5mb" }), async (req, res) => {
  try {
    const { current_version, files } = req.body || {};
    // files = [{ path, hash }]
    const all = await store.list("updates", 1000);
    const published = publishedNewestFirst(all);
    if (!published.length) {
      return res.json({ ok: true, update_available: false });
    }
    const latest = published[0];
    const remoteVersion = String(latest.version || "0.0.0");
    const localVersion = String(current_version || "0.0.0");
    // simple version compare - if same, check file hashes
    let needUpdate = remoteVersion !== localVersion;
    let changedFiles = [];
    if (Array.isArray(files) && Array.isArray(latest.files)) {
      const localMap = new Map();
      for (const f of files) {
        if (f && f.path && f.hash) localMap.set(sanitizeFilePath(f.path), String(f.hash).toLowerCase());
      }
      for (const rf of latest.files) {
        const rp = sanitizeFilePath(rf.path);
        const rh = String(rf.hash || "").toLowerCase();
        const lh = localMap.get(rp);
        if (!lh || lh !== rh) {
          changedFiles.push(rf);
        }
      }
      if (changedFiles.length > 0) needUpdate = true;
    } else {
      changedFiles = latest.files || [];
    }

    res.json({
      ok: true,
      update_available: needUpdate,
      update: needUpdate ? signManifest({
        id: latest.id,
        version: latest.version,
        changelog: latest.changelog || "",
        published_at: latest.published_at,
        files: changedFiles.length ? changedFiles : (latest.files || []),
        all_files: latest.files || [],
        mandatory: !!latest.mandatory,
      }) : null,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: "internal" });
  }
});

// GET /api/updates/file/:updateId/:fileId - download file (only if update published)
app.get("/api/updates/file/:updateId/:fileId", rateLimit(120, 60_000), async (req, res) => {
  try {
    const updateId = String(req.params.updateId || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const fileId = String(req.params.fileId || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const upd = await store.get("updates", updateId);
    if (!upd || upd.published !== true) return res.status(404).json({ ok:false, error:"not_found" });
    const fileMeta = (upd.files || []).find(f => f.id === fileId);
    if (!fileMeta) return res.status(404).json({ ok:false, error:"file_not_found" });
    const filePath = path.join(UPDATE_FILES_DIR, updateId, fileId + ".bin");
    if (!fs.existsSync(filePath)) return res.status(404).json({ ok:false, error:"file_missing" });
    // verify hash
    const data = fs.readFileSync(filePath);
    const hash = computeHash(data);
    if (hash !== fileMeta.hash) return res.status(500).json({ ok:false, error:"hash_mismatch" });
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${path.basename(fileMeta.path)}"`);
    res.setHeader("X-File-Path", fileMeta.path);
    res.setHeader("X-File-Hash", fileMeta.hash);
    res.send(data);
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

// ADMIN API - hidden
app.get("/api/admin/updates", requireAdmin, async (req, res) => {
  try {
    const list = await store.list("updates", 1000);
    res.json({ ok:true, updates: list });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

app.post("/api/admin/updates", requireAdmin, async (req, res) => {
  try {
    const { version, changelog, mandatory } = req.body || {};
    if (!version || typeof version !== "string" || version.length > 50) return res.status(400).json({ ok:false, error:"need_version" });
    const id = uuidv4();
    const now = new Date().toISOString();
    const upd = {
      id,
      version: String(version).trim().slice(0,50),
      changelog: String(changelog || "").slice(0, 10000),
      mandatory: !!mandatory,
      files: [],
      published: false,
      created_at: now,
      updated_at: now,
      published_at: null,
    };
    await store.set("updates", id, upd);
    await store.set("audit", uuidv4(), { action:"create_update", update_id:id, version:upd.version, at:now });
    res.json({ ok:true, update: upd });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

app.put("/api/admin/updates/:id", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    if (existing.published) return res.status(400).json({ ok:false, error:"already_published_cannot_edit" });
    const { version, changelog, mandatory } = req.body || {};
    if (version) existing.version = String(version).trim().slice(0,50);
    if (changelog !== undefined) existing.changelog = String(changelog).slice(0,10000);
    if (mandatory !== undefined) existing.mandatory = !!mandatory;
    existing.updated_at = new Date().toISOString();
    await store.set("updates", id, existing);
    res.json({ ok:true, update: existing });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

app.delete("/api/admin/updates/:id", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    // if published, unpublish first
    if (existing.published) return res.status(400).json({ ok:false, error:"published_cannot_delete_unpublish_first" });
    // delete files
    const dir = path.join(UPDATE_FILES_DIR, id);
    try { fs.rmSync(dir, { recursive:true, force:true }); } catch {}
    await store.delete("updates", id);
    res.json({ ok:true });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

// upload file to draft update
// Turn multer's rejections into the JSON this API speaks. Without this the
// allow-list refusal from fileFilter reaches Express's default handler and
// comes back as a 500 HTML page, which reads like a server fault rather
// than a refused upload.
function receiveFiles(req, res, next) {
  upload.array("files", 20)(req, res, (err) => {
    if (!err) return next();
    if (err.code === "EXTENSION_NOT_ALLOWED") {
      return res.status(400).json({
        ok: false,
        error: "extension_not_allowed",
        file: String(err.rejectedName || ""),
        allowed: UPLOAD_ALLOWED_EXTENSIONS,
      });
    }
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ ok: false, error: "file_too_large" });
    if (err.code === "LIMIT_FILE_COUNT") return res.status(400).json({ ok: false, error: "too_many_files" });
    return res.status(400).json({ ok: false, error: "upload_failed" });
  });
}

app.post("/api/admin/updates/:id/files", requireAdmin, receiveFiles, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    if (existing.published) return res.status(400).json({ ok:false, error:"already_published" });

    const targetPaths = req.body.targetPaths ? JSON.parse(req.body.targetPaths) : [];
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ ok:false, error:"no_files" });

    ensureSecureDir(path.join(UPDATE_FILES_DIR, id));

    for (let i=0;i<files.length;i++) {
      const f = files[i];
      const original = f.originalname;
      let targetPath = Array.isArray(targetPaths) && targetPaths[i] ? String(targetPaths[i]) : original;
      targetPath = sanitizeFilePath(targetPath);
      if (!targetPath) continue;

      const buffer = fs.readFileSync(f.path);
      const hash = computeHash(buffer);
      const fileId = uuidv4();
      const dest = path.join(UPDATE_FILES_DIR, id, fileId + ".bin");
      fs.writeFileSync(dest, buffer, { mode: 0o600 });
      try { fs.chmodSync(dest, 0o600); } catch {}

      // remove tmp
      try { fs.unlinkSync(f.path); } catch {}

      existing.files = existing.files || [];
      // replace if same path exists
      existing.files = existing.files.filter(x => x.path !== targetPath);
      existing.files.push({
        id: fileId,
        path: targetPath,
        original_name: original,
        hash,
        size: buffer.length,
        uploaded_at: new Date().toISOString(),
      });
    }

    existing.updated_at = new Date().toISOString();
    await store.set("updates", id, existing);
    res.json({ ok:true, update: existing });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok:false, error:"internal" });
  }
});

app.delete("/api/admin/updates/:id/files/:fileId", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const fileId = String(req.params.fileId || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    if (existing.published) return res.status(400).json({ ok:false, error:"already_published" });
    existing.files = (existing.files || []).filter(f => f.id !== fileId);
    existing.updated_at = new Date().toISOString();
    await store.set("updates", id, existing);
    try { fs.unlinkSync(path.join(UPDATE_FILES_DIR, id, fileId + ".bin")); } catch {}
    res.json({ ok:true, update: existing });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

// publish - makes update visible to dashboard
app.post("/api/admin/updates/:id/publish", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    if (!existing.files || !existing.files.length) return res.status(400).json({ ok:false, error:"no_files" });
    existing.published = true;
    existing.published_at = new Date().toISOString();
    existing.updated_at = existing.published_at;
    await store.set("updates", id, existing);
    await store.set("audit", uuidv4(), { action:"publish", update_id:id, version:existing.version, at:existing.published_at });
    res.json({ ok:true, update: existing });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

// unpublish - cancels update, dashboard will not be notified (it will just see no update or previous)
app.post("/api/admin/updates/:id/unpublish", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || "").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0,128);
    const existing = await store.get("updates", id);
    if (!existing) return res.status(404).json({ ok:false, error:"not_found" });
    existing.published = false;
    existing.published_at = null;
    existing.updated_at = new Date().toISOString();
    await store.set("updates", id, existing);
    await store.set("audit", uuidv4(), { action:"unpublish", update_id:id, version:existing.version, at:existing.updated_at });
    // No notification to dashboard - it will just on next check see previous published or none
    res.json({ ok:true, update: existing });
  } catch (e) {
    res.status(500).json({ ok:false, error:"internal" });
  }
});

// health
app.get("/api/health", (req,res) => res.json({ ok:true, service:"aurion-update-server", time: new Date().toISOString() }));

/* The panel itself.
 *
 * It used to be a template literal several hundred lines long inside
 * this file, with every piece of its own JavaScript escaped so the
 * literal would survive. It looked like an unstyled HTML document
 * because it effectively was one: emoji headings, alert() for every
 * message, and none of AURION's interface anywhere near it.
 *
 * It is now a file, styled like the rest of the product, and this
 * route only decides who may see it.
 */
const PANEL_FILE = path.join(__dirname, "..", "public", "panel.html");

app.get(`/admin/${ADMIN_PANEL_HASH}`, (req, res) => {
  pageHeaders(res);
  res.sendFile(PANEL_FILE, (err) => {
    if (err && !res.headersSent) res.status(500).send("panel.html is missing from the install");
  });
});

/* The front page.
 *
 * Opening http://127.0.0.1:8898 answered "Cannot GET /" - Express's
 * default 404, which reads like the server is broken when in fact it
 * is running perfectly and the panel simply lives at another path.
 *
 * This says so. It does NOT link to the panel: the hash in that URL is
 * the only thing standing between the open internet and the publish
 * button, and a public page that prints it would hand it over.
 */
app.get("/", async (req, res) => {
  let published = 0;
  let latest = "-";
  try {
    const all = await store.list("updates", 1000);
    const live = publishedNewestFirst(all);
    published = live.length;
    // [0], not [length - 1]: the helper returns newest first, and this is
    // the same list the API answers /api/updates/latest from.
    if (live.length) latest = live[0].version;
  } catch {
    /* an empty store is not an error */
  }

  pageHeaders(res, PUBLIC_PAGE_CSP);
  res.send(`<!DOCTYPE html>
<html lang="fa" dir="rtl"><head>
<meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>AURION — سرور آپدیت</title>
<style>
 :root{--bg:#06070b;--lift:#0d101a;--ink:#e8edf7;--muted:#8b93a7;
       --line:rgb(255 255 255 / .08);--cyan:#3ee0c4;--violet:#7c6cff}
 *{box-sizing:border-box}
 body{margin:0;min-height:100vh;color:var(--ink);
   font:14px/1.8 Vazirmatn,Tahoma,"Segoe UI",system-ui,sans-serif;
   background:
     radial-gradient(900px 500px at 88% -5%,rgb(124 108 255 / .18),transparent 60%),
     radial-gradient(700px 420px at 5% 20%,rgb(62 224 196 / .13),transparent 60%),
     linear-gradient(180deg,var(--lift),var(--bg));
   display:grid;place-items:center;padding:24px}
 .card{max-width:620px;width:100%;background:rgb(255 255 255 / .03);
   border:1px solid var(--line);border-radius:18px;padding:26px}
 h1{font-size:20px;font-weight:500;margin:0 0 2px;letter-spacing:.06em}
 .sub{color:var(--muted);font-size:12px;margin:0 0 18px}
 .live{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--cyan)}
 .live i{width:8px;height:8px;border-radius:99px;background:var(--cyan);display:inline-block}
 dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:18px 0 0;font-size:13px}
 dt{color:var(--muted)} dd{margin:0;direction:ltr;text-align:right}
 .box{margin-top:20px;border:1px solid var(--line);border-radius:14px;padding:14px;font-size:13px}
 code{background:rgb(0 0 0 / .35);border:1px solid var(--line);border-radius:8px;
   padding:2px 8px;direction:ltr;display:inline-block;color:var(--cyan)}
</style></head><body>
<div class="card">
  <h1>AURION — سرور آپدیت</h1>
  <p class="sub">AxiaSoft update service</p>
  <span class="live"><i></i> در حال اجرا</span>
  <dl>
    <dt>پورت</dt><dd>${PORT}</dd>
    <dt>انتشارهای منتشرشده</dt><dd>${published}</dd>
    <dt>آخرین نسخه</dt><dd>${escapeHtml(latest)}</dd>
    <dt>توکن ادمین</dt><dd>${ADMIN_TOKEN ? "تنظیم شده" : "تنظیم نشده"}</dd>
  </dl>
  <div class="box">
    <b>پنل اینجا نیست.</b> آدرس پنل شامل <code>ADMIN_PANEL_HASH</code> است و
    عمداً در این صفحه چاپ نمی‌شود:<br />
    <code>/admin/&lt;ADMIN_PANEL_HASH&gt;</code><br />
    مقدارش در <code>admin/update-server/.env</code> است و هنگام اجرای
    <code>start-update-server.cmd</code> روی صفحه چاپ می‌شود.
  </div>
  <div class="box">
    ساده‌تر: پنل یکپارچهٔ AURION همین کار را به‌علاوهٔ تلگرام و ساخت لایسنس انجام می‌دهد و
    توکن را خودش می‌خواند — <code>admin\start-panel.cmd</code> →
    <code>http://127.0.0.1:8900</code>
  </div>
</div></body></html>`);
});

// 404 for other admin paths - keep hidden
// Any other /admin path: no hint that a panel exists, but not the bare
// word "Not found" either - that is what made a mistyped hash look like
// a dead server.
app.use("/admin", (req, res) => res.status(404)
  .type("text/plain; charset=utf-8")
  .send("AURION update server is running. This is not the panel address."));

app.listen(PORT, () => {
  console.log(`AURION Update Server listening on ${PORT}`);
  console.log(`Admin panel: http://127.0.0.1:${PORT}/admin/${ADMIN_PANEL_HASH}`);
  if (!ADMIN_TOKEN) {
    // Said here, because the alternative is a panel that loads, answers
    // 401 to every button, and explains neither.
    console.log("");
    console.log("  WARNING: ADMIN_TOKEN is not set, so every admin action returns 401.");
    console.log("           Put one in update-server/.env and restart.");
    console.log("           start-update-server.cmd writes one for you.");
    console.log("");
  }
  console.log(`Public API: /api/updates/latest , /api/updates/check`);
});
