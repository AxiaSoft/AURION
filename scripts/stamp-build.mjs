/**
 * Write the build's own number into the build.
 *
 * A build number describes the copy that has just been assembled. Its day is
 * therefore the build machine's local calendar day, not the date a commit was
 * authored, merged, tagged, or later uploaded. In particular, rebuilding a
 * December 2026 commit on 1 January 2027 must produce a 27… stamp.
 *
 * The daily tail is kept in a small ledger on the build machine. It uses the
 * exact same local-day key as the printed date, so it resets at that machine's
 * midnight rather than at UTC midnight. The ledger maps a source revision to
 * a stable number for that day: staging the same revision twice does not
 * consume another number, while two revisions assembled that day receive 01,
 * 02, and so on.
 *
 * The desk prefers this file over every runtime fallback. GitHub commit and
 * release timestamps are intentionally not used here: they say when source
 * control changed, not when this deliverable was built.
 *
 *   node scripts/stamp-build.mjs                 # writes build.json
 *   node scripts/stamp-build.mjs --print         # shows it, writes nothing
 *   node scripts/stamp-build.mjs --out <path>
 */

import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { localDay } = require("../backend/src/build-clock.js");
const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(THIS_FILE), "..");
const DEFAULT_SEQUENCE_FILE = process.env.AURION_BUILD_SEQUENCE_FILE
  || path.join(ROOT, ".aurion-build-seq.json");

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function pad2(n) {
  return String(Math.max(1, Math.min(99, Number(n) || 1))).padStart(2, "0");
}

function readSequence(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw && raw.date || ""))
      ? String(raw.date) : "";
    const builds = Array.isArray(raw && raw.builds)
      ? raw.builds.map(String).filter(Boolean).slice(0, 99) : [];
    return { date, builds };
  } catch {
    return { date: "", builds: [] };
  }
}

function writeSequence(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state) + "\n", "utf8");
    fs.renameSync(tmp, file);
    return true;
  } catch {
    /* The stamp itself is still useful when the builder cannot retain a
       ledger (for example in a read-only one-shot CI checkout). */
    return false;
  }
}

/**
 * The stable, one-based sequence for a source revision assembled on `day`.
 *
 * `persist: false` is used by --print: inspecting the prospective stamp must
 * not make a later real build look like it was already assembled.
 */
export function sequenceFor(day, buildKey, options = {}) {
  const key = String(buildKey || "").trim();
  const file = options.sequenceFile || DEFAULT_SEQUENCE_FILE;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || "")) || !key) return "01";
  const saved = readSequence(file);
  const builds = saved.date === day ? saved.builds : [];
  let at = builds.indexOf(key);
  if (at < 0) {
    at = builds.length;
    if (options.persist !== false && builds.length < 99) {
      builds.push(key);
      writeSequence(file, { date: day, builds });
    }
  }
  return pad2(at + 1);
}

/** Build metadata from an explicit source identity and a real build clock. */
export function stampFor({ commit = "", version = "", now = new Date(), sequenceFile, persist = true } = {}) {
  const date = localDay(now);
  const identity = `${String(commit || "").trim()}\u0000${String(version || "")}`;
  return {
    date,
    seq: sequenceFor(date, identity, { sequenceFile, persist }),
    commit: String(commit || "").trim(),
    version: String(version || ""),
    /* This remains an unambiguous instant for diagnostics. It is not the
       calendar date used in the human-facing build number. */
    at: new Date(now).toISOString(),
  };
}

export function stampForHead(now = new Date(), options = {}) {
  const commit = git(["rev-parse", "HEAD"]);
  let version = "";
  try {
    const factory = JSON.parse(
      fs.readFileSync(path.join(ROOT, "config", "aurion.factory.json"), "utf8"),
    );
    version = String(factory.version || "");
  } catch { /* a build without a version number is still a build */ }
  return stampFor({ commit, version, now, ...options });
}

function runCli() {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : path.join(ROOT, "build.json");
  const printing = args.includes("--print");
  const stamp = stampForHead(new Date(), { persist: !printing });

  if (printing) {
    console.log(JSON.stringify(stamp, null, 2));
  } else {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(stamp, null, 2) + "\n", "utf8");
    const month = "JFMAMJJASOND"[Number(stamp.date.slice(5, 7)) - 1];
    console.log(
      `build.json written: AURION-${stamp.date.slice(2, 4)}${month}${stamp.date.slice(8, 10)}${stamp.seq}`
      + `  (${stamp.commit.slice(0, 12)})`,
    );
  }
}

/* Importing this module is how the date-boundary regression test exercises
   a 2027 build from an old revision. Only the command itself writes a file. */
if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) runCli();
