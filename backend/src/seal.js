"use strict";

/*
 * Runtime half of the release-source seal.
 *
 * `installer/tools/seal-payload.mjs` encrypts every AURION-owned backend and
 * browser JavaScript file in a release stage. `backend/boot.js` is the one
 * small, generic loader left in clear text; it installs the CommonJS loader
 * and leaves this per-build key here for modules that need to serve sealed
 * browser files. This module is itself sealed in a release.
 *
 * This makes source unavailable as files at rest. It is deliberately NOT sold
 * as DRM: a local program must decrypt code before it can run it, so someone
 * with control of the machine can still inspect a running process. Sensitive
 * operations belong on a server; this is release packaging hardening, not a
 * security boundary for secrets.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MAGIC = Buffer.from("AURION-SEAL-1\0", "utf8");

function key() {
  const candidate = global.__AURION_RELEASE_SEAL_KEY;
  return Buffer.isBuffer(candidate) && candidate.length === 32 ? candidate : null;
}

function decrypt(blob) {
  const secret = key();
  if (!secret) throw new Error("release_seal_unavailable");
  if (!Buffer.isBuffer(blob) || blob.length < MAGIC.length + 12 + 16
      || !blob.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("release_seal_invalid_payload");
  }
  const nonceAt = MAGIC.length;
  const nonce = blob.subarray(nonceAt, nonceAt + 12);
  const tag = blob.subarray(blob.length - 16);
  const ciphertext = blob.subarray(nonceAt + 12, blob.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", secret, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function under(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative && relative !== ".." && !relative.startsWith(".." + path.sep)
    && !path.isAbsolute(relative);
}

/**
 * Serve a browser script from its encrypted sibling. In a development tree
 * `boot.js` never set the release key, so this simply calls `next()` and the
 * regular express.static middleware serves the normal file.
 */
function sendSealedJavaScript(req, res, next, root) {
  if (!key()) return next();
  let requestPath;
  try { requestPath = decodeURIComponent(req.path || ""); }
  catch { return res.status(400).end(); }
  if (!requestPath.endsWith(".js") || requestPath.includes("\0")) return next();

  const base = path.resolve(root);
  const target = path.resolve(base, "." + requestPath);
  if (!under(base, target)) return res.status(403).end();
  const sealed = target + ".sealed";
  if (!fs.existsSync(sealed)) return next();

  try {
    const source = decrypt(fs.readFileSync(sealed));
    res.type("application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.send(source);
  } catch (err) {
    // Do not fall through to a ciphertext file as though it were JavaScript.
    // A sealed release with a damaged blob must fail visibly and fail closed.
    res.status(500).type("text/plain").send("AURION release file could not be loaded.");
  }
}

module.exports = { decrypt, sendSealedJavaScript };
