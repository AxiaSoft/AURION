"use strict";

/*
 * Runtime half of the release-source seal.
 *
 * `installer/tools/seal-payload.mjs` encrypts every AURION-owned backend and
 * browser implementation file (JavaScript, HTML and CSS) in a release stage.
 * `backend/boot.js` is the one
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
 * Read a release asset into memory. In a checkout there is no `.sealed`
 * sibling, so the regular source file is returned. In a protected install a
 * sibling is mandatory and decrypt() deliberately fails closed if the generic
 * boot loader was not used to establish the in-process key.
 */
function readSealedOrPlain(file) {
  const sealed = file + ".sealed";
  if (fs.existsSync(sealed)) return decrypt(fs.readFileSync(sealed));
  return fs.readFileSync(file);
}

function contentType(file) {
  switch (path.extname(file).toLowerCase()) {
    case ".js": return "application/javascript; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".html": return "text/html; charset=utf-8";
    default: return "application/octet-stream";
  }
}

/**
 * Serve a browser implementation asset from an encrypted sibling. This covers
 * JavaScript, HTML and CSS — all three are source material and none is left
 * readable in a protected installation. `express.static` still serves normal
 * files from a development checkout where the sibling is absent.
 */
function sendSealedWebAsset(req, res, next, root) {
  let requestPath;
  try { requestPath = decodeURIComponent(req.path || ""); }
  catch { return res.status(400).end(); }
  if (requestPath.includes("\0")) return next();

  const base = path.resolve(root);
  let target = path.resolve(base, "." + requestPath);
  // `under` intentionally rejects the root itself; it is not a file asset.
  // Any other escape from the desk tree is refused before static middleware
  // has an opportunity to interpret it.
  if (target !== base && !under(base, target)) return res.status(403).end();
  const requestedExtension = path.extname(target).toLowerCase();
  if (requestedExtension && ![".js", ".css", ".html"].includes(requestedExtension)) return next();

  // Match express.static({ extensions: ["html"] }) for the two guide pages:
  // a `/guide` navigation remains equivalent to `/guide.html` in a protected
  // release even though the latter now exists only as a sealed sibling. A
  // root or SPA route with no matching page still falls through to index.
  if (!requestedExtension) {
    if (!fs.existsSync(target + ".html.sealed")) return next();
    target += ".html";
  }
  if (!under(base, target) || !fs.existsSync(target + ".sealed")) return next();

  try {
    res.setHeader("Content-Type", contentType(target));
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.send(readSealedOrPlain(target));
  } catch (err) {
    // Do not fall through to ciphertext as though it were a page, stylesheet
    // or script. A damaged protected payload must fail visibly and fail closed.
    res.status(500).type("text/plain").send("AURION release file could not be loaded.");
  }
}

/** Send an explicitly named page, including the encrypted catch-all index. */
function sendSealedWebFile(res, root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  if (!under(base, target)) return false;
  try {
    res.setHeader("Content-Type", contentType(target));
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.send(readSealedOrPlain(target));
    return true;
  } catch {
    return false;
  }
}

// Kept as a narrow alias for older callers and to make the intent of a script
// route self-evident. The web route above handles styles and documents too.
function sendSealedJavaScript(req, res, next, root) {
  return sendSealedWebAsset(req, res, next, root);
}

module.exports = {
  decrypt,
  readSealedOrPlain,
  sendSealedJavaScript,
  sendSealedWebAsset,
  sendSealedWebFile,
};
