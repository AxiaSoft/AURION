"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");
const http = require("http");

const { ROOT, DATA } = require("./paths");
const { load: loadConfig } = require("./config");
const github = require("./github-update");
const hostctl = require("./host");
const buildId = require("./build-id");
const buildStamp = require("./build-stamp");
const deps = require("./deps");

const UPDATE_SETTINGS_FILE = path.join(DATA, "update-settings.json");
const UPDATE_STATE_FILE = path.join(DATA, "update-state.json");
const MANIFEST_FILE = path.join(DATA, "local-manifest.json");

/*
 * Release builds briefly stored the desk's CSS, HTML and JavaScript as
 * `*.sealed` siblings and routed the running server through those copies.
 * That packaging format was retired: current releases deliberately ship the
 * reviewed files normally. A file-by-file update writes the current names but
 * cannot infer that a generated, *removed* sibling must go too. If it remains,
 * a process still carrying the former sealed route can keep serving that old
 * stylesheet even though the source tree on disk is current.
 *
 * The marker makes this migration exact. We never sweep a generic `*.sealed`
 * from an ordinary installation; only a genuine aurion-sealed-v1 payload owns
 * these generated paths. User data is outside this list by construction.
 */
const LEGACY_SEAL_FORMAT = "aurion-sealed-v1";

function legacySourceSeal(root) {
  const base = path.resolve(root || ROOT);
  const marker = path.join(base, "protection.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(marker, "utf8"));
    return parsed && parsed.format === LEGACY_SEAL_FORMAT ? marker : "";
  } catch {
    return "";
  }
}

/**
 * Retire only the generated artifacts from the former sealed-release layout.
 *
 * This deliberately runs only after the plain build has landed (during an
 * update), or when the current desk has successfully started. The old
 * bootloader can execute a new, ordinary index.js during that transition;
 * clearing its now-obsolete web siblings prevents it from selecting a stale
 * Desk material for the one launch before the scheduled relaunch.
 */
function retireLegacySourceSeal(root) {
  const base = path.resolve(root || ROOT);
  const marker = legacySourceSeal(base);
  if (!marker) return { migrated: false, removed: [] };

  const removed = [];
  const remove = (target) => {
    try {
      if (!fs.existsSync(target)) return true;
      fs.rmSync(target, { recursive: true, force: true });
      if (!fs.existsSync(target)) {
        removed.push(path.relative(base, target).replace(/\\/g, "/"));
        return true;
      }
    } catch { /* retry on the next normal update or launch */ }
    return false;
  };

  /* These paths were created only by installer/tools/seal-payload.mjs. */
  const generated = [
    path.join(base, "backend", "boot.js"),
    path.join(base, "backend", "src", ".sealed"),
    path.join(base, "engine", ".sealed"),
    path.join(base, "engine", "aurion_seal.py"),
  ];
  let complete = true;
  for (const target of generated) complete = remove(target) && complete;

  /* Browser assets were the part that could still win selection in the old
     server even after their ordinary counterparts were written. They are all
     confined to the shipped web tree; do not inspect any user-owned area. */
  const web = path.join(base, "apps", "web");
  const walk = (dir, depth) => {
    if (depth > 16) { complete = false; return; }
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { complete = false; return; }
    for (const entry of entries) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(target, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".sealed")) {
        complete = remove(target) && complete;
      }
    }
  };
  if (fs.existsSync(web)) walk(web, 0);
  else complete = false;

  /* Keep the marker whenever any legacy artifact resisted removal. It gives a
     later repair an unambiguous signal to retry instead of declaring a mixed
     layout normal. Removing it last also makes this migration idempotent. */
  if (complete && remove(marker)) return { migrated: true, removed };
  return { migrated: false, removed };
}

function ensureDirSecure(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
}

function readJsonSecure(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, "utf8");
    if (raw.length > 5 * 1024 * 1024) return fallback;
    return JSON.parse(raw);
  } catch { return fallback; }
}

function writeSecure(file, data) {
  ensureDirSecure(path.dirname(file));
  const tmp = file + ".tmp";
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, json, { encoding: "utf8", mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

/**
 * Which channel this installation updates from.
 *
 * GitHub unless the configuration explicitly says otherwise. The private
 * update server in admin/update-server still works and is still reachable
 * by setting update_server.source to "server" — it is how an operator
 * ships a build that is not public — but it is no longer what a plain
 * installation uses, because it required a second service to be running
 * somewhere for any fix to reach anyone.
 */
function getSourceKind() {
  try {
    const cfg = loadConfig() || {};
    const kind = String((cfg.update_server && cfg.update_server.source) || "").trim().toLowerCase();
    if (kind === "server" || kind === "update_server") return "server";
    if (kind === "github") return "github";
    /* No explicit choice: GitHub, which needs nothing configured. */
    return "github";
  } catch { return "github"; }
}

function liveConfig() {
  let cfg;
  try { cfg = loadConfig() || {}; } catch { cfg = {}; }
  /* The desk no longer holds a token of its own.
     
     One was offered in the update panel, to raise the GitHub ceiling
     from 60 requests an hour to 5000. It is not needed any more: a
     check costs three requests cold and none when nothing has moved,
     and an install costs none at all since it started taking the whole
     tree from the archive endpoint. Four checks a day against a limit
     of sixty an hour is not a budget worth asking a trader to manage a
     secret for.
     
     What is left is the machine's own: AURION_GITHUB_TOKEN in the
     environment, or update_server.github.token in config/aurion.json,
     which is the operator's live config and is never shipped. Neither
     can be set from the dashboard, so no secret is typed into, stored
     by, or returned from the desk. */
  purgeStoredToken();
  return cfg;
}

/**
 * Remove a token an older build let somebody type into the desk.
 *
 * The field is gone, so nothing can clear it any more - and a secret
 * sitting in a file that the product no longer has any way to manage is
 * worse than one that is merely unnecessary. It is deleted the first
 * time this runs, in place, with the same 0600 write as everything else
 * in that file.
 *
 * Only the desk's copy. A token in the environment or in the operator's
 * own config is theirs, is not a thing the dashboard can reach, and is
 * left exactly where they put it.
 */
let tokenPurged = false;
function purgeStoredToken() {
  if (tokenPurged) return false;
  tokenPurged = true;
  try {
    const stored = readJsonSecure(UPDATE_SETTINGS_FILE, {});
    if (!("github_token" in stored)) return false;
    delete stored.github_token;
    writeSecure(UPDATE_SETTINGS_FILE, stored);
    return true;
  } catch {
    return false;
  }
}

function getSourceUrl() {
  // Source-defined URL: config/aurion.json -> update_server.url (authoritative, not editable from dashboard)
  try {
    const cfgPath = path.join(ROOT, "config", "aurion.json");
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, "utf8");
      const cfg = JSON.parse(raw);
      const url = cfg && cfg.update_server && cfg.update_server.url ? String(cfg.update_server.url).trim() : "";
      if (url) return url;
    }
  } catch {}
  try {
    const live = loadConfig();
    if (live && live.update_server && live.update_server.url) {
      return String(live.update_server.url).trim();
    }
  } catch {}
  return "";
}

/* ---------------------------------------------------------------------------
 * Update authenticity.
 *
 * Everything below exists because the update channel proved what it is,
 * rather than what it claimed. The desk fetched a manifest over https and
 * then believed it: the file list, the paths to write, and the hash each
 * file was checked against all came from the same response as the file
 * itself. Whoever could answer as the update server - a compromised server,
 * a stolen hosting account, anything that could get in front of the
 * connection - chose both the bytes and the hash they were measured by, so
 * the check could never fail. TLS authenticates the *host*; it says nothing
 * about whether the release is one we made.
 *
 * That became sharper than an integrity problem: the manifest can ship
 * backend/package.json, and applying an update runs `npm install`. Content
 * control over the channel was control over code execution on the trader's
 * machine.
 *
 * The fix is a signature the server cannot forge by being the server. The
 * release is signed with an ed25519 private key that lives with whoever cuts
 * releases - never on the update server, never the licence key - and the
 * desk carries only the public half. A server that has been taken over can
 * still refuse to serve, or serve something old; it cannot produce a
 * manifest this key will accept.
 *
 * The hash of each file is then taken from the SIGNED manifest instead of
 * from the download's own headers, which is what makes the signature worth
 * anything: signing a manifest and then trusting a per-response header would
 * leave the same hole one level down.
 *
 * ed25519 via node:crypto - no dependency, and nothing to install on a
 * desk that is already running.
 * ------------------------------------------------------------------------ */

/** The release public key, if the operator has configured one. */
function updatePublicKey() {
  const fromEnv = String(process.env.AURION_UPDATE_PUBKEY || "").trim();
  if (fromEnv) return fromEnv.replace(/\\n/g, "\n");
  try {
    const cfg = liveConfig();
    const k = cfg && cfg.updates && cfg.updates.public_key;
    if (k) return String(k).replace(/\\n/g, "\n");
  } catch { /* a desk with no config still has to boot */ }
  return "";
}

/**
 * Serialise a manifest for signing, deterministically.
 *
 * Two sides have to agree on the exact bytes or every signature fails, so
 * object key order cannot be whatever JSON.stringify happened to produce.
 * Keys are sorted at every level, and `signature` is excluded - it cannot
 * cover itself.
 */
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).filter((k) => k !== "signature").sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

/**
 * Is this manifest signed by the key we trust?
 *
 * Returns a reason rather than a bare false, because "no key configured"
 * and "the signature is wrong" must not be reported to the operator as the
 * same event. The first is a deployment that has not been finished; the
 * second is an attack or a broken release.
 */
/* Is an unsigned update allowed through? (S-007)
 *
 * It used to be, silently and by default: with no public key configured,
 * verifyManifest returned ok:true and the install went ahead. No key ships
 * in config/aurion.json or in the factory copy, so every default install
 * had the signature machinery present and inert. Demonstrated end to end:
 * a server answering the configured URL served a manifest with no
 * `signature` field at all, and applyUpdate wrote its bytes into the
 * install tree. Hashes came from that same manifest, so they confirmed
 * nothing - the one party choosing the content also chose the checksum.
 *
 * Fail closed instead. An operator who genuinely wants unsigned updates
 * says so out loud with AURION_UPDATE_ALLOW_UNSIGNED=1, which keeps the
 * escape hatch without making it the default nobody chose.
 */
const ALLOW_UNSIGNED = String(process.env.AURION_UPDATE_ALLOW_UNSIGNED || "").trim() === "1";

function verifyManifest(manifest) {
  const pub = updatePublicKey();
  if (!pub) {
    if (ALLOW_UNSIGNED) {
      return { ok: true, verified: false, reason: "unsigned_allowed_by_operator" };
    }
    return { ok: false, verified: false, reason: "no_public_key_configured" };
  }
  const sig = manifest && manifest.signature;
  if (!sig) return { ok: false, verified: false, reason: "manifest_not_signed" };
  try {
    const key = crypto.createPublicKey(pub);
    const good = crypto.verify(
      null,                                   // ed25519 takes no separate digest
      Buffer.from(canonicalJson(manifest), "utf8"),
      key,
      Buffer.from(String(sig), "base64"),
    );
    return good
      ? { ok: true, verified: true, reason: "" }
      : { ok: false, verified: false, reason: "bad_signature" };
  } catch (e) {
    /* A malformed key or signature is a refusal, never a pass. */
    return { ok: false, verified: false, reason: "signature_error:" + (e.message || "unknown") };
  }
}

function getSettings() {
  const defaults = {
    update_server_url: "",
    auto_check_enabled: false,
    last_check: null,
    last_check_result: null,
  };
  const stored = readJsonSecure(UPDATE_SETTINGS_FILE, {});
  const merged = { ...defaults, ...stored };
  /* Belt and braces. Nothing writes a token here any more, but a file
     left over from an older build might still carry one, and a secret
     must not travel back out on a settings read on its way to being
     deleted. */
  delete merged.github_token;

  /* On GitHub there is no server URL to show, and showing an empty one
     read as "updates are not configured" when they are. The panel gets
     the repository it will actually ask, in the same field. */
  merged.source_kind = getSourceKind();
  if (merged.source_kind === "github") {
    const src = github.getSource(liveConfig());
    merged.update_server_url = github.describe(src);
    merged.source_url = merged.update_server_url;
    merged.source_defined = true;
    merged.github = {
      owner: src.owner,
      repo: src.repo,
      branch: src.branch,
      branch_locked: true,
      /* Empty unless a config names some other branch. Carried through so
         the panel can say it is being ignored rather than leaving someone
         to wonder why their edit did nothing. */
      ignored_branch: src.ignored_branch || "",
      authenticated: Boolean(src.token),
    };
    return merged;
  }

  const sourceUrl = getSourceUrl();
  // Authoritative source URL overrides any dashboard stored value
  if (sourceUrl) {
    merged.update_server_url = sourceUrl;
    merged.source_url = sourceUrl;
    merged.source_defined = true;
  } else {
    merged.source_defined = false;
    merged.source_url = "";
  }
  return merged;
}

function saveSettings(patch) {
  // Disallow editing update_server_url from dashboard - source defined only
  const safePatch = { ...(patch || {}) };
  if ("update_server_url" in safePatch) delete safePatch.update_server_url;
  if ("source_url" in safePatch) delete safePatch.source_url;
  const current = getSettings();
  const next = { ...current, ...safePatch };
  /* A token cannot arrive here: the route does not accept one and the
     panel has no field. Dropped rather than ignored, so a caller that
     passes one anyway cannot write a secret into this file. */
  delete safePatch.github_token;
  delete next.github_token;
  // Ensure source URL remains authoritative
  const src = getSourceUrl();
  if (src) {
    next.update_server_url = src;
    next.source_url = src;
    next.source_defined = true;
  }
  writeSecure(UPDATE_SETTINGS_FILE, {
    auto_check_enabled: next.auto_check_enabled,
    /* auto_check_interval_hours is deliberately not written back. A
       file from an older build may still carry one; it is dropped on
       the next save rather than migrated, because nothing reads it. */
    last_check: next.last_check,
    last_check_result: next.last_check_result,
    // do not persist url from dashboard, only from source; keep placeholder for compatibility
    _note: "update_server_url is source-defined in config/aurion.json",
  });
  return getSettings();
}

function computeFileHash(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) return null;
    if (stat.size > 50 * 1024 * 1024) return null;
    const buf = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(buf).digest("hex");
  } catch { return null; }
}

function collectLocalManifest() {
  // collect important files for diff check
  const files = [];
  const includeDirs = [
    path.join(ROOT, "backend", "src"),
    path.join(ROOT, "engine", "aurion"),
    path.join(ROOT, "apps", "web", "js"),
    // The MetaTrader experts travel with the update too.
    //
    // They were left out, so an update could change the protocol the desk
    // speaks while the .mq5 on disk stayed at the old version - and the
    // user had no new file to compile even if they wanted to. Shipping
    // them is half the fix; the desk comparing versions is the other half.
    path.join(ROOT, "engine", "ea"),
  ];
  const maxFiles = 500;
  let count = 0;

  function walk(dir, base) {
    if (count >= maxFiles) return;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (count >= maxFiles) break;
        if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "__pycache__") continue;
        const full = path.join(dir, e.name);
        const rel = path.relative(ROOT, full).replace(/\\/g, "/");
        if (e.isDirectory()) {
          walk(full, base);
        } else if (e.isFile()) {
          if (full.endsWith(".log") || full.endsWith(".pyc")) continue;
          const hash = computeFileHash(full);
          if (hash) {
            files.push({ path: rel, hash });
            count++;
          }
        }
      }
    } catch {}
  }

  for (const d of includeDirs) {
    if (fs.existsSync(d)) walk(d, d);
  }

  // also version from config
  try {
    const cfg = loadConfig();
    const version = cfg.version || "1.0.0";
    writeSecure(MANIFEST_FILE, { version, files, generated_at: new Date().toISOString() });
    return { version, files };
  } catch {
    const version = "1.0.0";
    writeSecure(MANIFEST_FILE, { version, files, generated_at: new Date().toISOString() });
    return { version, files };
  }
}

function httpsJson(url, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(url);
      const isHttps = u.protocol === "https:";
      const lib = isHttps ? https : http;
      const payload = body ? JSON.stringify(body) : null;
      const opts = {
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + (u.search || ""),
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "AURION-Updater/1.0",
        },
        timeout: timeoutMs,
      };
      if (isHttps) {
        opts.rejectUnauthorized = true;
        opts.minVersion = "TLSv1.2";
      }
      if (payload) opts.headers["Content-Length"] = Buffer.byteLength(payload);

      const req = lib.request(opts, (res) => {
        let data = "";
        let total = 0;
        res.on("data", chunk => {
          total += chunk.length;
          if (total > 5 * 1024 * 1024) {
            req.destroy(new Error("response_too_large"));
            return;
          }
          data += chunk;
        });
        res.on("end", () => {
          try {
            const json = JSON.parse(data);
            resolve({ status: res.statusCode, json, headers: res.headers });
          } catch (e) {
            reject(new Error("invalid_json"));
          }
        });
      });
      req.on("error", reject);
      req.on("timeout", () => { req.destroy(new Error("timeout")); });
      if (payload) req.write(payload);
      req.end();
    } catch (e) { reject(e); }
  });
}

/**
 * Press "check for updates", ask GitHub.
 *
 * The answer is shaped exactly like the update server's, because the
 * route, the panel, the licence box and the About page all read that
 * shape already and none of them should have to know where the bytes
 * come from. The only addition is `source`, so the panel can say which
 * repository it just asked rather than leaving the user to trust it.
 */
async function checkGithub() {
  try {
    const res = await github.check(liveConfig());
    /* Four different things, kept apart:
         update_available - main carries a shipped file this machine does
                            not. main is the release branch, so this is an
                            offer and the desk announces it. It does NOT
                            start the support clock.
         version_changed  - the builder moved the number in
                            config/aurion.factory.json. The only fact the
                            support clock is allowed to read, which is why
                            an ordinary merge can be delivered without
                            scheduling anybody's desk to stop.
         unpublished      - no tagged release behind it, so there are no
                            release notes to show. A presentation fact.
         latest           - the target, carried whenever there is one. */
    const behind = !!res.behind || !!res.update_available;
    const state = {
      last_check: new Date().toISOString(),
      update_available: !!res.update_available,
      version_changed: !!res.version_changed,
      local_version: res.local_version || "",
      latest: behind ? res.update : null,
      unpublished: behind && !res.published,
      source: res.source,
      channel: res.channel,
    };
    writeSecure(UPDATE_STATE_FILE, state);
    saveSettings({ last_check: state.last_check, last_check_result: state });
    /* Nothing to install means this machine IS the target - which is
       also the only moment a fresh install from the MSI can learn
       which build it is. Without it the installer's copy of the sixth
       build would keep calling itself the first one, because nothing
       local can tell the difference. The stamp is tied to the files on
       disk, so it cannot outlive them. */
    if (!behind && res.update) {
      try {
        /* ...but only when this tree was never stamped by its builder.
         *
         * Reported: "I am installing build 26D1301 for the first time
         * and it counted the version as 26D2001." This line was how.
         * "No shipped file differs" is not "these are the same build":
         * a build cut on the 13th and a head on the 20th whose
         * differences all sit in paths an update does not ship compare
         * as equal, and the machine was then stamped with the date and
         * sequence of main's head - a fact about when it looked, not
         * about what it is running.
         *
         * A build.json written at build time is the better answer and
         * is not overwritten by a check. Only an update that actually
         * installs may move the number, because only then is the
         * remote build the software on this disk. */
        if (!buildStamp.fromBuild()) {
          buildStamp.record({
            date: res.update.build_date || "",
            seq: res.update.build_seq || "",
            version: res.update.version || "",
          });
        }
      } catch { /* a check must not fail over a stamp */ }
    }
    return { ok: true, ...state };
  } catch (e) {
    const err = (e && e.message) || "network_error";
    /* A rate limit is temporary, and the one fact that makes it
       actionable is when it stops being true. Carried out to the panel
       alongside the last answer that did work, so the section still
       shows what this desk is running instead of going blank over a
       failure that will clear by itself. */
    const out = { ok: false, error: err };
    if (err === "github_rate_limited") {
      const rate = github.rateState();
      if (e.resetAt) out.reset_at = e.resetAt;
      if (Number.isFinite(e.retryAfterSeconds)) out.retry_after_seconds = e.retryAfterSeconds;
      out.rate_limit = rate.limit || 0;
      out.rate_authenticated = Boolean(rate.authenticated);
      const prev = getUpdateState();
      if (prev && prev.last_check) out.last_known = prev;
    }
    return out;
  }
}

async function checkForUpdates() {
  if (getSourceKind() === "github") return checkGithub();
  const settings = getSettings();
  if (!settings.update_server_url) {
    return { ok: false, error: "update_server_not_configured" };
  }
  const manifest = collectLocalManifest();
  const url = String(settings.update_server_url).replace(/\/+$/, "") + "/api/updates/check";
  try {
    const result = await httpsJson(url, {
      current_version: manifest.version,
      files: manifest.files,
    }, 20000);
    const data = result.json;
    if (!data || !data.ok) {
      return { ok: false, error: data?.error || "server_error" };
    }

    /* Check the signature before anything is stored, so a rejected
       manifest never becomes the "latest" that a later apply reads back
       out of UPDATE_STATE_FILE. */
    const sigCheck = data.update ? verifyManifest(data.update) : { ok: true, verified: false, reason: "no_update" };
    if (!sigCheck.ok) {
      return { ok: false, error: "update_rejected:" + sigCheck.reason };
    }

    // save state
    const state = {
      last_check: new Date().toISOString(),
      update_available: !!data.update_available,
      latest: data.update || null,
      /* Recorded so the desk can say which it is. An unverified update is
         not the same thing as a verified one and must not look like it. */
      signature_verified: sigCheck.verified,
      signature_note: sigCheck.reason,
    };
    writeSecure(UPDATE_STATE_FILE, state);
    saveSettings({ last_check: state.last_check, last_check_result: state });

    return { ok: true, ...state };
  } catch (e) {
    return { ok: false, error: e.message || "network_error" };
  }
}

async function downloadUpdateFile(updateId, fileId, serverUrl, expectedHash, expectedPath) {
  const url = String(serverUrl).replace(/\/+$/, "") + `/api/updates/file/${encodeURIComponent(updateId)}/${encodeURIComponent(fileId)}`;
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(url);
      const isHttps = u.protocol === "https:";
      const lib = isHttps ? https : http;
      const opts = {
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname,
        method: "GET",
        headers: { "User-Agent": "AURION-Updater/1.0", "Accept": "application/octet-stream" },
        timeout: 30000,
      };
      if (isHttps) {
        opts.rejectUnauthorized = true;
        opts.minVersion = "TLSv1.2";
      }
      const req = lib.request(opts, (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`http_${res.statusCode}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on("data", chunk => {
          total += chunk.length;
          if (total > 50 * 1024 * 1024) {
            req.destroy(new Error("file_too_large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          /* Where this file is installed comes from the SIGNED manifest,
             not from the response. (S-008)

             It used to be `res.headers["x-file-path"]`. The hash had
             already been moved to the manifest one bug earlier, but the
             destination was left behind, so a server could serve the
             genuine bytes of a signed entry and still choose where they
             landed. Demonstrated: a manifest correctly signed by the
             release key declared "README-note.md", the response header
             said "scripts/start.ps1", and the launcher was overwritten.
             Signing the manifest means nothing if the server still picks
             the path. */
          const filePath = expectedPath;
          const hash = crypto.createHash("sha256").update(buf).digest("hex");

          /* The hash to measure against comes from the manifest, which is
             signed, and NOT from this response.
             
             It used to be `res.headers["x-file-hash"]` - set by whoever
             served the bytes, which made the comparison a formality: the
             same party chose the content and the number it was checked
             against. Worse, the test was `if (fileHash && ...)`, so simply
             omitting the header skipped verification altogether.

             expectedHash is passed in by the caller from the manifest entry.
             When it is absent the download is refused rather than accepted:
             an update whose own manifest does not say what a file should
             hash to is not one to write over a running install. */
          if (!expectedHash) {
            reject(new Error("no_expected_hash_in_manifest"));
            return;
          }
          /* Same reasoning as the hash: an entry whose manifest does not
             say where it goes is not one to write over a running install. */
          if (!filePath) {
            reject(new Error("no_file_path_in_manifest"));
            return;
          }
          if (hash !== String(expectedHash).toLowerCase()) {
            reject(new Error("hash_mismatch"));
            return;
          }
          resolve({ buffer: buf, filePath, hash });
        });
      });
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.end();
    } catch (e) { reject(e); }
  });
}

/**
 * Where the running install has got to.
 *
 * An install is one POST that can take the better part of a minute, and
 * a screen that cannot say anything about it has to either lie with an
 * animation or show nothing. Neither is necessary: the apply loop knows
 * exactly how many files there are and exactly how many it has written,
 * so it publishes that and the desk polls it.
 *
 * Deliberately a plain object and not persisted. It describes a thing
 * happening in this process right now; after a restart there is nothing
 * to report, and a stale figure read off a file would be worse than no
 * figure at all.
 */
let applyProgress = { active: false, phase: "idle", done: 0, total: 0, file: "", bytes: 0, change_bytes: 0, started: 0 };

function setProgress(patch) {
  applyProgress = { ...applyProgress, ...patch };
}

/* ── stopping an install that is already running ───────────────────
 *
 * Asked for about the repair: "put a cancel button on the repair
 * install so the operation can be stopped."
 *
 * A repair writes EVERY shipped file, not the handful an update
 * differs by - hundreds of them, over a connection that may be slow -
 * and until now the only way out was to kill the desk part way
 * through, which leaves exactly the half-written installation the
 * repair was supposed to cure.
 *
 * So the cancel is cooperative and it UNDOES. The write loop checks
 * this flag between files, and the files already written are put back
 * from the backup the same loop has been taking all along. Stopping
 * therefore returns the machine to the state it was in before the
 * button was pressed, rather than to some point in the middle - which
 * is the only kind of cancel worth offering on something that rewrites
 * an application.
 *
 * It is a flag rather than an AbortController because the thing being
 * interrupted is a loop over files, not one request: aborting the
 * transfer in flight would stop the download and leave the loop to
 * carry on with the next file.
 */
let cancelRequested = false;

/** Ask the running install to stop at the next file boundary. */
function cancelApply() {
  if (!applyProgress.active) return { ok: false, error: "nothing_running" };
  cancelRequested = true;
  setProgress({ phase: "cancelling" });
  return { ok: true, cancelling: true, done: applyProgress.done, total: applyProgress.total };
}

/** True once, then cleared: the loop asks this between files. */
function takeCancel() {
  if (!cancelRequested) return false;
  cancelRequested = false;
  return true;
}

/**
 * Put back every file this run had already overwritten.
 *
 * The apply copies each existing file into the backup directory
 * before replacing it, so the backup is a complete record of what
 * this run changed - which makes undoing it a copy in the other
 * direction. A file that was CREATED by this run has no backup, and
 * is deleted rather than left behind.
 */
function restoreFromBackup(backupDir, applied) {
  const restored = [];
  for (const rel of applied || []) {
    const target = path.join(ROOT, rel);
    const backup = path.join(backupDir, rel);
    try {
      if (fs.existsSync(backup)) {
        ensureDirSecure(path.dirname(target));
        fs.copyFileSync(backup, target);
        restored.push(rel);
      } else {
        fs.rmSync(target, { force: true });
        restored.push(rel);
      }
    } catch { /* best effort: a file we cannot put back is reported by count */ }
  }
  return restored;
}

/** What the desk polls while it waits for the apply to come back. */
function getApplyProgress() {
  return { ...applyProgress };
}

/**
 * A file out of the downloaded archive, or null to go and ask for it.
 *
 * The archive is a transport, not an authority: the bytes are hashed the
 * way git hashes a blob and compared with the SHA the tree listed. A file
 * that is missing from it, or whose content does not match, falls through
 * to the per-file request rather than being written on trust.
 */
function takeFromSnapshot(snapshot, f) {
  const rel = String(f.filePath || "").replace(/\\/g, "/");
  const want = String(f.hash || f.id || "").toLowerCase();
  const buffer = snapshot.get(rel);
  if (!buffer || !/^[0-9a-f]{40}$/.test(want)) return null;
  if (github.blobSha(buffer) !== want) return null;
  return { buffer, filePath: rel, hash: want };
}

/**
 * Lay the whole build down again: the repair install.
 *
 * The ordinary update is a difference: the check compares blob hashes
 * and writes only what differs. That is right nearly always and useless
 * in the case that actually brings people to support - an installation
 * whose files hash correctly and whose behaviour is still wrong. A
 * restored backup, a half-finished copy, a file an antivirus took and
 * gave back, bytecode newer than the source it claims to be: to a hash
 * comparison all of those look like nothing to do, and the update screen
 * answers "already up to date" to someone staring at a broken desk.
 *
 * Repair takes the same shipped file list from the same branch and
 * writes every one of them, matching or not, then clears the bytecode
 * and restarts - all of it through the identical apply path, so the
 * protected-file filter, the backups and the per-file hash check are the
 * ones that are already tested rather than a second copy of them.
 *
 * Owner-only, and never automatic: it is a bigger hammer than an update
 * and it must be someone's decision.
 */
async function repairInstall(opts = {}) {
  if (getSourceKind() !== "github") return { ok: false, error: "repair_needs_github" };
  let target;
  try {
    target = await github.check(liveConfig(), { all: true });
  } catch (e) {
    return { ok: false, error: (e && e.message) || "network_error" };
  }
  if (!target || !target.ok || !target.update || !Array.isArray(target.update.files) || !target.update.files.length) {
    return { ok: false, error: "repair_no_files" };
  }

  /* The apply reads its file list from the state file, which is also
     what the desk reads to answer "is an update available". Writing the
     complete list there makes every shipped file look like a pending
     update for as long as the repair runs - true while it is running,
     a lie the moment it stops. So the previous answer is kept and put
     back on every path out of here. */
  const previous = readJsonSecure(UPDATE_STATE_FILE, {});
  writeSecure(UPDATE_STATE_FILE, {
    last_check: new Date().toISOString(),
    update_available: true,
    latest: target.update,
    repair: true,
  });

  let result;
  try {
    result = await applyUpdate(String(target.update.id), "", opts);
  } catch (e) {
    result = { ok: false, error: (e && e.message) || "repair_failed" };
  }

  if (!result || !result.ok) {
    try { writeSecure(UPDATE_STATE_FILE, previous); } catch { /* */ }
    return { ok: false, error: (result && result.error) || "repair_failed", applied: (result && result.applied) || [] };
  }
  /* A successful apply has already rewritten the state file to say this
     machine is current, which after a repair is exactly true. */
  return { ...result, repaired: true, file_count: target.update.files.length };
}

/**
 * Throw away the engine's compiled bytecode.
 *
 * Python writes a .pyc beside every module it imports and reuses it when
 * the source's size and timestamp match what the .pyc recorded. An update
 * writes the new source with whatever timestamp the copy gives it, and a
 * .pyc from a build months older can still be judged current -- at which
 * point the fix is on disk, the desk says it is installed, and the engine
 * goes on executing September.
 *
 * That is not theory: it is what a customer hit. The error they reported
 * after updating came from a module whose source no longer contained the
 * line that produced it.
 *
 * So the bytecode goes, every time. It is derived - deleting it costs one
 * slower import and nothing else - and it is the only copy of the old code
 * an update leaves behind. The archive walker skips __pycache__ when it
 * downloads, which is correct and is also why nothing had ever cleaned it.
 *
 * Best effort by design: a file that will not delete (locked by the very
 * process we are about to restart, on Windows) must not fail the install.
 */
function purgeBytecode(root) {
  const base = root || path.join(ROOT, "engine");
  const removed = [];
  const walk = (dir, depth) => {
    if (depth > 12) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "__pycache__") {
          try { fs.rmSync(abs, { recursive: true, force: true }); removed.push(abs); } catch { /* locked */ }
          continue;
        }
        /* Virtualenvs and model stores are not ours to rake through. */
        if (e.name === "node_modules" || e.name === ".git" || e.name === "venv" || e.name === ".venv") continue;
        walk(abs, depth + 1);
      } else if (e.isFile() && (e.name.endsWith(".pyc") || e.name.endsWith(".pyo"))) {
        try { fs.rmSync(abs, { force: true }); removed.push(abs); } catch { /* locked */ }
      }
    }
  };
  try { walk(base, 0); } catch { /* */ }
  return removed;
}

/**
 * Everything the PREVIOUS version left cached, deleted.
 *
 * Asked for in these words: "after every update, every cache of the
 * old version must be completely cleared - every cache there is."
 *
 * purgeBytecode above only ever covered Python. It is the one that
 * bit hardest, but it was never the only copy of the old build on the
 * machine, and the others fail in the same way: the files on disk are
 * new, something is still serving the old ones, and the desk says
 * "installed" over software that has not changed.
 *
 * What is cleared, and why each one is a real hiding place:
 *
 *   engine/**\/__pycache__, *.pyc   the compiled modules - see
 *                                   purgeBytecode.
 *   data/cache, data/tmp            scratch the engine and desk keep
 *                                   between runs, keyed by nothing
 *                                   that changes when the build does.
 *   data/update_tmp                 part-downloaded archives from an
 *                                   earlier attempt.
 *   the WebView2 profile cache      the desk's own HTML, CSS and JS,
 *                                   held by the shell's browser
 *                                   engine. This is the one that
 *                                   survives everything else: the
 *                                   files are rewritten, the process
 *                                   restarts, and the window renders
 *                                   last week's app.js out of
 *                                   %LOCALAPPDATA%\AxiaSoft\AURION\
 *                                   Window\EBWebView.
 *
 * What is NOT cleared, deliberately: data/update_backups (the way
 * back from a bad install), the licence, the archive database, the
 * logs and the user's config. A cache is something that can be
 * rebuilt from the installation; none of those can.
 *
 * Best effort throughout. A file locked by the process that is about
 * to be relaunched must not fail an install that has already written
 * every byte to disk - and the relaunch script sweeps the same
 * directories once the application is actually gone, which is the
 * only moment the browser cache can be deleted on Windows.
 */
function webviewProfileDir() {
  if (process.platform !== "win32") return "";
  const local = process.env.LOCALAPPDATA || "";
  if (!local) return "";
  // Mirrors AppWindow.ShowDeskAsync, which hands this exact path to
  // CoreWebView2Environment.CreateAsync.
  return path.join(local, "AxiaSoft", "AURION", "Window");
}

function purgeCaches(root) {
  const base = root || ROOT;
  const removed = purgeBytecode(path.join(base, "engine"));
  const rm = (dir) => {
    if (!dir) return;
    try {
      if (!fs.existsSync(dir)) return;
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch { /* locked, or gone between the test and the delete */ }
  };
  for (const rel of ["cache", "tmp", "update_tmp"]) rm(path.join(base, "data", rel));
  /* The shell's browser cache. Only the cache subtrees, never the
     whole profile: the profile also holds the window's own state,
     and wiping that would log the trader out of nothing useful and
     lose their placement. */
  const profile = webviewProfileDir();
  if (profile) {
    for (const rel of [
      ["EBWebView", "Default", "Cache"],
      ["EBWebView", "Default", "Code Cache"],
      ["EBWebView", "Default", "Service Worker"],
      ["EBWebView", "Default", "GPUCache"],
      ["EBWebView", "ShaderCache"],
      ["EBWebView", "GrShaderCache"],
    ]) rm(path.join(profile, ...rel));
  }
  return removed;
}

async function applyUpdate(updateId, serverUrl, opts = {}) {
  const kind = getSourceKind();
  /* No publication test here, and there never was one that worked:
     what is installed is the target the last check agreed on, matched
     by id below. main is the release branch, so that target is shipped
     work whether or not a tag was cut over it. The route above is
     owner-only, which is where "who may install" is decided. */
  const settings = getSettings();
  /* GitHub needs no URL: the repository is the address. */
  const url = kind === "github"
    ? ""
    : String(serverUrl || settings.update_server_url).replace(/\/+$/, "");
  if (kind !== "github" && !url) return { ok: false, error: "no_server" };

  let state = readJsonSecure(UPDATE_STATE_FILE, {});
  const latest = state.latest;
  if (!latest || latest.id !== updateId) {
    // re-check
    const check = await checkForUpdates();
    if (!check.ok || !check.latest || check.latest.id !== updateId) {
      return { ok: false, error: "update_not_found" };
    }
    /* Re-read it. The file list below came from `state`, and before this
       a re-check refreshed the file on disk while the stale object stayed
       in hand - so the one path that had to fetch a fresh manifest was
       the one path that then applied the old one. */
    state = readJsonSecure(UPDATE_STATE_FILE, {});
  }

  // Never let a remote manifest overwrite user state:
  //   data/**            -> users.json, jwt.secret, DBs, logs AND the license
  //                         (data/license) — the license must survive updates
  //   config/aurion.json -> the user's live config (mt5 credentials, license
  //                         otp, settings); the factory copy is authoritative
  //   config/news_calendar* -> runtime calendar fetched from the news feed
  const files = (state.latest?.files || []).filter(f => {
    const p = String(f?.filePath || "").replace(/\\/g, "/");
    if (!p) return false;
    if (p === "data" || p.startsWith("data/")) return false;
    if (p === "config/aurion.json") return false;
    if (p.startsWith("config/news_calendar")) return false;
    /* On the GitHub channel, hold the write to the same set the check
       was allowed to read. The state file is the only thing standing
       between a file list and a write loop, and a list that named
       installer/ or tests/ would otherwise be honoured. */
    if (kind === "github" && !github.isShippable(p)) return false;
    return true;
  });
  /* Nothing to do is not a failure. The check leaves out every file whose
     content already matches the remote one, so an empty list means this
     desk is already running the build it was asked to install, and the
     panel should say exactly that instead of reporting an error. */
  if (!files.length) {
    setProgress({ active: false, phase: "done", done: 0, total: 0, file: "" });
    return { ok: true, already_current: true, applied: [], version: state.latest?.version || "" };
  }

  const backupDir = path.join(DATA, "update_backups", updateId + "_" + Date.now());
  ensureDirSecure(backupDir);

  /* One download for the whole tree, instead of one request per file.
     The blobs API costs a request each, against sixty an hour without a
     token, so an install of any real size used to run out of budget part
     way through and stop with "github_rate_limited" - reported from the
     field. The archive comes from codeload, which does not draw on that
     budget at all, so this costs nothing and one round trip. Every file
     taken out of it is still hashed against the SHA the tree listed.

     If it cannot be had, the per-file path below still works; it is just
     the expensive way round. */
  setProgress({
    active: true, phase: "download", done: 0, total: files.length, file: "",
    bytes: 0,
    /* What the update writes, which the check counted exactly. Not the
       size of the transfer: the archive's length is not declared in
       advance by the host that serves it. */
    change_bytes: Number(state.latest?.download_bytes) || 0,
    started: Date.now(),
  });

  let snapshot = null;
  if (kind === "github" && state.latest?.ref) {
    try {
      /* Reported as it arrives, so the screen can show a real number
         during the one phase whose length nothing can predict. */
      snapshot = await github.fetchSnapshot(liveConfig(), state.latest.ref, (n) => setProgress({ bytes: n }));
    } catch (e) {
      snapshot = null;
    }
  }

  setProgress({ phase: "apply" });
  /* A cancel pressed against a previous run must not kill this one. */
  cancelRequested = false;
  const applied = [];
  try {
    for (const f of files) {
      /* Between files, never mid-file: a half-written file is the one
         state this must not be able to produce. */
      if (takeCancel()) {
        const restored = restoreFromBackup(backupDir, applied);
        setProgress({ active: false, phase: "cancelled", file: "" });
        return {
          ok: false,
          error: "cancelled",
          cancelled: true,
          applied_count: applied.length,
          restored: restored.length,
          /* Nothing was left changed, so there is nothing to finish
             and nothing to warn about. The desk shows a plain
             "stopped", not a part-install. */
          reverted: restored.length === applied.length,
        };
      }
      const fromArchive = snapshot ? takeFromSnapshot(snapshot, f) : null;
      const dl = fromArchive
        ? fromArchive
        : kind === "github"
          ? await github.fetchFile(liveConfig(), f)
          : await downloadUpdateFile(updateId, f.id, url, f.hash, f.filePath);
      const targetPath = path.join(ROOT, dl.filePath);
      const safeRoot = path.resolve(ROOT);
      const safeTarget = path.resolve(targetPath);
      /* A prefix test is not a containment test. `startsWith` accepts
         any SIBLING whose name begins with the root's - an update for
         "../AURION-evil/x" resolves outside the tree and still passes,
         because the string does start with the root's string. The path
         relative to the root is the question actually being asked: it
         is empty for the root itself, starts with ".." for anything
         above it, and is absolute when the two live on different
         Windows volumes. The file path here is handed over by the
         update server, so this is the boundary that keeps a server
         that has been lied to from writing anywhere on the disk. */
      const rel = path.relative(safeRoot, safeTarget);
      if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
        throw new Error("path_traversal_blocked: " + dl.filePath);
      }
      // backup old file if exists
      if (fs.existsSync(safeTarget)) {
        const backupPath = path.join(backupDir, dl.filePath);
        ensureDirSecure(path.dirname(backupPath));
        fs.copyFileSync(safeTarget, backupPath);
      }
      ensureDirSecure(path.dirname(safeTarget));
      // atomic write
      const tmp = safeTarget + ".tmp." + Date.now();
      fs.writeFileSync(tmp, dl.buffer, { mode: 0o600 });
      try { fs.chmodSync(tmp, 0o600); } catch {}
      fs.renameSync(tmp, safeTarget);
      try { fs.chmodSync(safeTarget, 0o600); } catch {}
      applied.push(dl.filePath);
      setProgress({ done: applied.length, file: dl.filePath });
    }

    // update version in config if needed
    try {
      const cfgPath = path.join(ROOT, "config", "aurion.json");
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        cfg.version = state.latest.version || cfg.version;
        const tmp = cfgPath + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tmp, cfgPath);
      }
    } catch {}

    // Did this update touch MetaTrader? Nothing here can recompile an
    // expert inside a terminal, so the one useful thing to do is say it
    // plainly and keep saying it until the chart reports the new version.
    const eaFiles = applied.filter((p) => String(p).replace(/\\/g, "/").startsWith("engine/ea/"));
    if (eaFiles.length) copyExpertsToTerminals();

    writeSecure(path.join(DATA, "last-update.json"), {
      update_id: updateId,
      version: state.latest.version,
      applied_at: new Date().toISOString(),
      files: applied,
      backup_dir: backupDir,
      ea_files: eaFiles,
      ea_changed: eaFiles.length > 0,
    });

    /* This installation is now the version it was being offered, so the
       stored answer to "is an update available" is stale and saying yes.
       Left alone it would keep the end-of-support lock closed over an
       update that has just been installed, until the next check happened
       to run. Cleared here, at the moment it stopped being true. */
    writeSecure(UPDATE_STATE_FILE, {
      last_check: new Date().toISOString(),
      update_available: false,
      latest: null,
      installed_version: state.latest.version || "",
      installed_at: new Date().toISOString(),
    });

    /* Before anything restarts, and whether or not this update touched
       Python: stale bytecode is what let an updated installation keep
       running the old modules - and it was never the only copy of the
       old build on the machine. Every cache goes, asked for in those
       words. See purgeCaches. */
    /* A source-sealed release used a second, generated copy of every web
       asset. The plain files above are now authoritative; retire only those
       marker-owned remnants before this process schedules the clean relaunch. */
    const legacySeal = retireLegacySourceSeal();
    const purged = purgeCaches();

    /* A build can need packages the machine does not have yet.
     *
     * engine/requirements.txt has always shipped and nothing ever ran
     * pip; backend/package.json did not ship at all, so a desk
     * dependency could not even be declared. Both are handled here, at
     * the only moment the manifests and the code that needs them are
     * both on disk and nothing is running them yet.
     *
     * Never fatal: the files are written, and a relaunch that says
     * which package is missing beats a half-applied tree. */
    let depsResult = { ran: false, ok: true, summary: "" };
    try {
      setProgress({ phase: "dependencies", file: "" });
      depsResult = deps.ensure(applied);
    } catch (err) {
      depsResult = { ran: true, ok: false, summary: String((err && err.message) || err) };
    }
    /* The files on disk have just changed, so any cached fingerprint of
       them describes the installation that existed a second ago. */
    try { buildId.invalidate(); } catch { /* */ }

    /* And this installation is now a different build, so it is now a
       different build NUMBER - taken from the release that was just
       written rather than counted from how many updates this machine
       happens to have watched. That local count was the reported
       fault: the same build read 06 here and 01 on a machine freshly
       installed from the MSI. See backend/src/build-stamp.js. */
    try {
      buildStamp.record({
        date: state.latest.build_date || "",
        seq: state.latest.build_seq || "",
        version: state.latest.version || "",
      });
    } catch { /* a stamp is never worth failing an install over */ }

    /* And now actually finish the job.

       This used to end here, with the files written and the process
       that reads them still running the previous build. The desk said
       "installed", the user closed the window - which does not stop
       anything, the engine is a service behind it - and the next thing
       they saw was the bug they had just updated to fix. An update that
       does not take effect is not an update.

       Restarting is therefore the default and the end of the apply, not
       a suggestion printed afterwards. A caller that genuinely wants the
       files without the restart has to say so, and it is told plainly
       in the answer which of the two actually happened.

       And it is a RELAUNCH, not a restart - the product closes
       completely and opens again. Asked for in those words, and it is
       also the only thing that works here. A restart stops the engine
       and leaves the desk process standing, but Node keeps the modules
       it required for the life of that process, the shell keeps its
       loaded assemblies and the service worker keeps a cached
       index.html. An update rewrites all of those on disk, so after a
       restart the files would be new and the program running them
       would still be the old one - which is the whole failure this
       apply exists to avoid. See hostctl.scheduleRelaunch. */
    const restart = opts.restart !== false;
    let restartScheduled = false;
    if (restart) {
      try { hostctl.scheduleRelaunch(); restartScheduled = true; } catch { restartScheduled = false; }
    }

    setProgress({ active: false, phase: restartScheduled ? "restart" : "done", done: applied.length, file: "" });
    return {
      ok: true,
      applied,
      backup_dir: backupDir,
      version: state.latest.version,
      ea_changed: eaFiles.length > 0,
      ea_files: eaFiles,
      bytecode_removed: purged.length,
      /* Generated legacy assets are not source changes, but stating their
         removal makes an update that repaired this exact layout auditable. */
      legacy_seal_removed: legacySeal.removed.length,
      /* What the new build needed, and whether it got it. Reported
         always: an install that could not install a package is still
         an install, and the trader has to be told which one. */
      dependencies: depsResult,
      /* The desk shows one of two different endings on the strength of
         this, so it is always present and never inferred. */
      restarting: restartScheduled,
    };
  } catch (e) {
    /* Say how far it got. An install that stops part way has left the
       machine in a mixed state, and "github_rate_limited" on its own
       tells the user neither that anything was written nor when they
       may try again. The remaining count and the reset time come
       straight from the headers of the response that refused. */
    setProgress({ active: false, phase: "failed", file: "" });
    const rate = github.rateState ? github.rateState() : null;
    const out = { ok: false, error: e.message, applied, applied_count: applied.length, remaining: files.length - applied.length };
    if (e.message === "github_rate_limited") {
      const reset = e.resetAt || (rate && rate.reset > 0 ? new Date(rate.reset * 1000).toISOString() : "");
      if (reset) out.reset_at = reset;
      if (e.retryAfterSeconds != null) out.retry_after_seconds = e.retryAfterSeconds;
      if (rate) out.rate_authenticated = Boolean(rate.authenticated);
    }
    return out;
  }
}

/**
 * Push the freshly updated experts next to MetaTrader, right away.
 *
 * "Everything updates together" is only half true for MetaTrader: the file
 * can be put where the terminal will find it, but compiling it and
 * re-attaching it to the chart is a human action inside MetaEditor. Doing
 * the half that is possible, at the moment of the update rather than at the
 * next start, is what makes the desk's warning actionable: the new file is
 * already there, so the user only has to press F7.
 *
 * Best effort by design - a failure here must never fail an update, and on
 * anything but Windows there is no terminal to copy into.
 */
function copyExpertsToTerminals() {
  if (process.platform !== "win32") return false;
  try {
    const script = path.join(ROOT, "scripts", "copy-ea.ps1");
    if (!fs.existsSync(script)) return false;
    const { spawnSync } = require("child_process");
    spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
      timeout: 20000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function getUpdateState() {
  const state = readJsonSecure(UPDATE_STATE_FILE, { last_check: null, update_available: false, latest: null });
  /* An update from main is an update.
     
     This used to delete the claim on the way out - any state whose
     target was not a tagged release had update_available forced to
     false - because "an update" and "a new version" were one field and
     the support clock read it. They are two fields now: the clock reads
     version_changed, which only the builder can move, so an offer no
     longer carries the power to lock a desk and no longer has to be
     suppressed to keep it safe.
     What survives from that rule is the flag it set. A target with no
     release behind it has no release notes, and the panel says so
     rather than drawing an empty space where they would be. */
  if (state && state.latest && state.latest.published !== true && state.update_available) {
    state.unpublished = true;
  }
  /* A state file written before version_changed existed cannot make
     that statement, and silence is not a new version: the clock stays
     off until the next check writes a file that can answer. */
  if (state && state.latest && typeof state.latest.version_changed !== "boolean") {
    state.latest.version_changed = false;
  }
  // Carry the last applied update with it, so the desk can tell the user
  // "the experts changed in this update" without a second request.
  const last = readJsonSecure(path.join(DATA, "last-update.json"), null);
  if (last) {
    state.last_applied = {
      version: last.version || "",
      applied_at: last.applied_at || "",
      ea_changed: !!last.ea_changed,
      ea_files: last.ea_files || [],
    };
  }
  return state;
}

/* ---- the automatic check, and when it actually happens -------------
 *
 * There used to be a second setting here: "check every N hours",
 * default six. It has been removed, and the reason is the one the
 * owner gave - an interval is not a decision anybody has the
 * information to make. Nobody knows when a release will be cut, so no
 * number entered in that box can be right, and every number in it is
 * a delay between a fix existing and a desk being told about it. The
 * five-day support window runs from PUBLICATION, not from discovery,
 * so a desk that checked twice a day could spend a sixth of its grace
 * period simply not knowing.
 *
 * So the cadence is fixed and frequent, and it is not configurable:
 *
 *   AUTO_CHECK_FIRST_MS   shortly after the process comes up, which is
 *                         what catches a release published while this
 *                         machine was switched off. Not instant: the
 *                         engine is still starting and the trader is
 *                         waiting for the desk, not for this.
 *   AUTO_CHECK_WINDOW_MS  every half hour after that.
 *
 * The cost is nothing like the old setting implied. A check is three
 * requests when something has moved and none when nothing has - the
 * HEAD of the branch is compared first - against a ceiling of sixty an
 * hour. Forty-eight checks a day sit far inside it.
 *
 * The window is measured from the LAST CHECK, which is on disk and
 * survives restarts, so a desk restarted six times in an hour still
 * checks about twice. That part of the old design was right and is
 * kept.
 */

/** How soon after startup the first check runs. */
const AUTO_CHECK_FIRST_MS = 20 * 1000;
/** And the gap between checks after that. Fixed, deliberately. */
const AUTO_CHECK_WINDOW_MS = 30 * 60 * 1000;

/**
 * How long until the next check, given when the last one happened.
 *
 * Exported for the tests, and pure: no clock, no disk, no network, no
 * randomness. A scheduler that can only be observed by waiting six
 * hours is a scheduler nobody checks.
 */
function nextCheckDelayMs(lastCheckMs, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const last = Number.isFinite(lastCheckMs) && lastCheckMs > 0 ? lastCheckMs : 0;
  /* Never checked, or the window already elapsed while the desk was
     off. Go soon - but not in the first seconds of a boot, where a
     network call competes with the thing the trader is waiting for. */
  if (!last) return AUTO_CHECK_FIRST_MS;
  const due = last + AUTO_CHECK_WINDOW_MS;
  return Math.max(AUTO_CHECK_FIRST_MS, due - now);
}

/* Something the updater must not decide for itself: whether this is a
 * safe moment to replace the files and restart.
 *
 * The server registers a predicate (see index.js). The updater asks it
 * and believes the answer. It is wired this way round so that nothing
 * about open positions or engine health has to be reachable from here.
 */
let autoInstallGuard = null;
function setAutoInstallGuard(fn) {
  autoInstallGuard = typeof fn === "function" ? fn : null;
}

/**
 * Install what the last check found, if the owner asked for that.
 *
 * The switch used to mean "check automatically", and turning it off
 * stopped the checking - which left the desk silent about a release it
 * could easily have seen, while a five-day clock it could not see ran
 * against it. Checking is therefore unconditional now, and the switch
 * means the part that was always the real decision: whether the update
 * is FETCHED AND APPLIED without being asked.
 *
 * Off is not "do nothing". Off is "tell me" - the state file is
 * written either way and the desk raises its notice from that.
 */
async function maybeAutoInstall(res) {
  const settings = getSettings();
  if (!settings.auto_check_enabled) return { ok: false, skipped: "notify_only" };
  if (!res || !res.ok || !res.update_available) return { ok: false, skipped: "nothing_to_do" };
  const latest = res.latest || (readJsonSecure(UPDATE_STATE_FILE, {}) || {}).latest;
  if (!latest || !latest.id) return { ok: false, skipped: "no_target" };

  /* Applying restarts the desk. This file's own rule, stated at the
     top of index.js, is that a desk which is still up beats a clean
     exit while positions are open - so an automatic install waits for
     a quiet moment rather than taking one. There is another check
     along in half an hour; nothing is lost by declining this one. */
  if (autoInstallGuard) {
    let verdict = null;
    try { verdict = await autoInstallGuard(); } catch { verdict = null; }
    if (!verdict || !verdict.ok) {
      return { ok: false, skipped: (verdict && verdict.why) || "guard_refused" };
    }
  }
  try {
    const out = await applyUpdate(String(latest.id), "", { auto: true });
    return out || { ok: false, error: "apply_failed" };
  } catch (e) {
    return { ok: false, error: (e && e.message) || "apply_failed" };
  }
}

let autoCheckTimer = null;
function startAutoChecker() {
  stopAutoChecker();
  const settings = getSettings();
  /* Deliberately NOT gated on auto_check_enabled any more. Detection is
     unconditional; the setting decides only what happens afterwards. */
  if (getSourceKind() !== "github" && !settings.update_server_url) return;

  const last = Date.parse(String(settings.last_check || "")); // NaN when never
  const delay = nextCheckDelayMs(last, Date.now());

  autoCheckTimer = setTimeout(async () => {
    autoCheckTimer = null;
    let res = null;
    try { res = await checkForUpdates(); } catch { /* offline is not a failure */ }
    try { await maybeAutoInstall(res); } catch { /* an install that fails must not stop the next check */ }
    /* Re-read the settings rather than closing over them: the switch
       may have been changed while this check was pending. */
    try { startAutoChecker(); } catch { /* never let the scheduler stop the desk */ }
  }, delay);
  /* A pending check must not be the reason a process refuses to exit. */
  if (autoCheckTimer && typeof autoCheckTimer.unref === "function") autoCheckTimer.unref();
}

function stopAutoChecker() {
  if (autoCheckTimer) { clearTimeout(autoCheckTimer); autoCheckTimer = null; }
}

/* On the way up, every time.
 *
 * The purge above runs whenever the updater reads its config, which
 * covers opening the panel or checking for an update - but a desk whose
 * owner does neither again would keep carrying the token it can no
 * longer manage. Doing it at boot makes the removal certain, and the
 * flag inside means it costs one file read per process. */
try { purgeStoredToken(); } catch { /* never block startup over this */ }

module.exports = {
  copyExpertsToTerminals,
  purgeStoredToken,
  getSourceKind,
  getSettings,
  saveSettings,
  checkForUpdates,
  applyUpdate,
  repairInstall,
  cancelApply,
  purgeBytecode,
  purgeCaches,
  retireLegacySourceSeal,
  webviewProfileDir,
  getUpdateState,
  getApplyProgress,
  collectLocalManifest,
  startAutoChecker,
  stopAutoChecker,
  /* Exported for the tests: the placement rule is the whole feature. */
  nextCheckDelayMs,
  setAutoInstallGuard,
  maybeAutoInstall,
  AUTO_CHECK_FIRST_MS,
  AUTO_CHECK_WINDOW_MS,
};
