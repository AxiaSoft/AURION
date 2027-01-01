"use strict";

/**
 * Which build is this, as a fact about the BUILD rather than about
 * this machine.
 *
 * Reported from the field, and the reason this file exists:
 *
 *   "the build number is wrong. Before an update it says
 *    AURION-26N2601, the update screen says the same number, and
 *    after the update it becomes AURION-26N2606 - the sixth build.
 *    But when I install the very same sixth build from the MSI it
 *    says AURION-26N2601 again."
 *
 * All three readings came from build-seq.js, which counts the distinct
 * engine fingerprints THIS INSTALLATION has seen today. That is a
 * property of the machine's history, not of the software: a desk that
 * has watched five updates land says 06, and a desk that was installed
 * from the MSI an hour ago says 01, while both are running the same
 * bytes. Two identical installations are then unable to agree on what
 * they are, which is the one thing a build identifier has to do - it
 * exists so a trader can read it back to support.
 *
 * The builder now writes its local build-clock date and sequence into
 * build.json. GitHub commit and release timestamps are not substituted for
 * that fact: they can be weeks or years older than the executable being
 * assembled. An update assembled on this machine is stamped from this
 * machine's local clock after its files have been applied; a fresh,
 * previously-unstamped tree is stamped the first time it is identified.
 *
 * The recording is tied to the engine-source fingerprint that was on
 * disk when it was made. A stamp whose fingerprint no longer matches
 * describes software that is no longer here and is therefore ignored
 * rather than shown - a wrong number is worse than a modest one.
 */

const fs = require("fs");
const path = require("path");
const { DATA, ROOT } = require("./paths");
const buildId = require("./build-id");
const buildSeq = require("./build-seq");
const { localDay } = require("./build-clock");

const FILE = path.join(DATA, "build-stamp.json");
/* Written by whoever built this tree - the MSI workflow or
   scripts/update-build-tree.ps1 - at the moment that tree is assembled.
   See scripts/stamp-build.mjs. */
const BUILD_FILE = process.env.AURION_BUILD_FILE || path.join(ROOT, "build.json");

/** Two digits, always: a stamp with a variable tail is not a format. */
function pad2(n) {
  return String(Math.max(1, Math.min(99, Number(n) || 1))).padStart(2, "0");
}

/** A date is only a date in the one shape the whole system uses. */
function isDay(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
}

/** What was last recorded, or null. Never throws. */
function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    const date = String(raw.date || "");
    if (!isDay(date)) return null;
    return {
      date,
      seq: pad2(raw.seq),
      version: String(raw.version || ""),
      identity: String(raw.identity || raw.id || raw.commit || "").trim(),
      commit: String(raw.commit || ""),
      fingerprint: String(raw.fingerprint || ""),
      at: String(raw.at || ""),
    };
  } catch {
    return null;
  }
}

/**
 * Remember which build is on this disk.
 *
 * `date` and `seq` come from a builder stamp or from stampNow(), and the
 * fingerprint is taken here from the files as they are now, so the record can
 * never be attributed to a build that replaced it.
 *
 * Writing nothing is a correct outcome: without a day there is nothing
 * to say, and a stamp is never worth failing an install over.
 */
function record(info) {
  const date = String((info && info.date) || "").slice(0, 10);
  if (!isDay(date)) return null;
  let fingerprint = "";
  try {
    /* The files may have been rewritten a moment ago by the very
       install that is recording this. */
    buildId.invalidate();
    fingerprint = buildId.diskBuildId();
  } catch { fingerprint = ""; }
  const out = {
    date,
    seq: pad2((info && info.seq) || 1),
    version: String((info && info.version) || ""),
    /* An engine fingerprint cannot distinguish two Desk-only updates. The
       updater supplies its immutable target id, which is also what lets the
       daily sequence count each delivered Desk build. */
    identity: String((info && (info.identity || info.id || info.commit)) || "").trim(),
    commit: String((info && info.commit) || "").trim(),
    fingerprint,
    at: new Date().toISOString(),
  };
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(out), "utf8");
  } catch {
    /* An unwritable data directory is somebody else's emergency. The
       desk falls back to what it can work out locally. */
  }
  return out;
}

/**
 * Persist the identity beside the files it describes. An in-app update is a
 * real local assembly just as an MSI is, so leaving its old build.json in
 * place made the desk keep displaying the installer stamp forever. The write
 * is best effort: data/ still carries the same answer when a protected
 * installation root cannot be rewritten.
 */
function writeBuild(info) {
  const date = String((info && info.date) || "").slice(0, 10);
  if (!isDay(date)) return null;
  const out = {
    date,
    seq: pad2(info && info.seq),
    version: String((info && info.version) || ""),
    commit: String((info && info.commit) || ""),
    id: String((info && info.identity) || ""),
    at: String((info && info.at) || new Date().toISOString()),
  };
  try {
    fs.mkdirSync(path.dirname(BUILD_FILE), { recursive: true });
    const tmp = BUILD_FILE + ".tmp." + process.pid + "." + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, BUILD_FILE);
    return out;
  } catch {
    return null;
  }
}

/**
 * Stamp files that were just assembled on this machine.
 *
 * This is the honest fallback for a GitHub source update, which contains
 * source files but no installer-produced build.json. The day and the daily
 * sequence are derived from the same local clock key. It deliberately never
 * accepts a commit or release timestamp: either can describe an old source
 * revision while this copy is being made now.
 */
function stampNow(info = {}, now = new Date()) {
  const date = localDay(now);
  if (!isDay(date)) return null;
  let fingerprint = "";
  try {
    buildId.invalidate();
    fingerprint = buildId.diskBuildId();
  } catch { fingerprint = ""; }
  /* A source/engine fingerprint is the fallback for a local tree. A delivered
     Desk update supplies a target identity, so two UI-only updates on one day
     become 01 then 02 instead of both pretending to be the same engine build. */
  const identity = String(info.identity || info.id || info.commit || "").trim();
  let seq = "01";
  try { seq = buildSeq.seqFor(date, identity || fingerprint); } catch { /* 01 */ }
  const stamped = record({ ...info, identity, date, seq });
  if (stamped) writeBuild(stamped);
  return stamped;
}

/**
 * What the BUILDER wrote into this build, if anything.
 *
 * This is the only answer that is a fact about the software rather
 * than a deduction about the machine, and it is why the reported
 * "installing 26D1301, counted as 26D2001" could happen at all: there
 * was no such file, so a fresh install had nothing to read and the
 * desk fell back to describing its own history.
 */
function fromBuild() {
  try {
    const raw = JSON.parse(fs.readFileSync(BUILD_FILE, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    const date = String(raw.date || "").slice(0, 10);
    if (!isDay(date)) return null;
    return {
      date,
      seq: pad2(raw.seq),
      version: String(raw.version || ""),
      commit: String(raw.commit || ""),
      identity: String(raw.id || raw.identity || raw.commit || "").trim(),
      at: String(raw.at || ""),
      from: "build",
    };
  } catch {
    return null;
  }
}

/** True only when both ISO instants are valid and the build is newer. */
function builtAfter(build, record) {
  const builtAt = Date.parse(String(build && build.at || ""));
  const recordAt = Date.parse(String(record && record.at || ""));
  return Number.isFinite(builtAt) && Number.isFinite(recordAt) && builtAt > recordAt;
}

/**
 * The recorded stamp, but only if it still describes what is on disk.
 *
 * Returns null when there is no record, when the record predates the
 * files that are here now, or when the fingerprint cannot be read at
 * all - "I do not know" must never be dressed up as a number.
 */
function current() {
  const built = fromBuild();
  const saved = read();
  if (saved && saved.fingerprint) {
    let disk = "";
    try { disk = buildId.diskBuildId(); } catch { disk = ""; }
    if (disk && disk === saved.fingerprint) {
      /* An in-app update rewrites build.json with the same immutable target
         identity as its data record. Prefer that exact build even if a stale
         installer clock was accidentally ahead of the machine clock; otherwise
         a Desk update could remain stuck on an old AURION-27J0101 stamp.

         A full MSI/source rebuild may instead replace build.json while
         retaining data/ and an engine fingerprint (a Desk-only change does
         not alter that fingerprint). Its newer assembly instant still wins. */
      if (built && built.identity && saved.identity && built.identity === saved.identity) return built;
      if (built && builtAfter(built, saved)) return built;
      return { ...saved, from: "update" };
    }
  }
  /* Otherwise what the builder stamped into the tree. An installation
     from the MSI has never updated, so this is its whole identity. */
  return built;
}

/** Forget it - for tests, and for a repair that resets local state. */
function reset() {
  try { fs.unlinkSync(FILE); } catch { /* nothing to forget */ }
}

module.exports = { record, writeBuild, stampNow, read, current, fromBuild, reset, pad2, FILE, BUILD_FILE };
