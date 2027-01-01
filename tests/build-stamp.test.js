/**
 * The build number names the BUILD, not the machine.
 *
 * Reported in these words:
 *
 *   "before an update the build is AURION-26N2601, and the update
 *    screen shows that same number. After the update it becomes
 *    AURION-26N2606 - the sixth update. But when I install the very
 *    same sixth build from the MSI it says AURION-26N2601 again."
 *
 * One cause behind all three: the last two digits were counted locally
 * (build-seq.js counts distinct engine fingerprints this installation
 * has seen today), so the number described how much history a machine
 * had watched rather than which software it was running.
 *
 * What is pinned here:
 *
 *   1. The number travels with the build - counted once, at the
 *      source, off the repository's own history.
 *   2. An update carries the number of the build being OFFERED.
 *   3. Installing records it, so the stamp changes when the software
 *      does.
 *   4. A check that finds nothing to install records it too - that is
 *      the only way a fresh MSI install learns which build it is.
 *   5. A stamp that no longer matches the files on disk is not shown.
 *   6. The local count survives only as the last resort.
 *
 *     node tests/build-stamp.test.js
 */

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-stamp-"));
process.env.AURION_DATA_DIR = TMP;
/* The builder's own stamp is the answer of last resort now (see
   scripts/stamp-build.mjs), and this repository has one whenever
   somebody has run a build here. Point the module at a file that does
   not exist, so these checks exercise the recorded stamp alone; the
   build-file behaviour gets its own section below. */
const BUILD_FILE = path.join(TMP, "build.json");
process.env.AURION_BUILD_FILE = BUILD_FILE;

const stamp = require(path.join(ROOT, "backend", "src", "build-stamp.js"));
const buildId = require(path.join(ROOT, "backend", "src", "build-id.js"));

let pass = 0;
const fails = [];
function check(name, fn) {
  try {
    const note = fn();
    pass++;
    console.log("PASS  " + name + (note ? " — " + note : ""));
  } catch (e) {
    fails.push(name);
    console.log("FAIL  " + name + "\n      " + e.message);
  }
}

/** Run the ESM builder under a chosen local time zone without needing a
 * historical commit in this checkout. `stampFor` receives an old revision
 * identity explicitly, exactly modelling a later rebuild of that revision. */
function stampFromBuildClock({ now, tz, commit, sequenceFile }) {
  const script = pathToFileURL(path.join(ROOT, "scripts", "stamp-build.mjs")).href;
  const code = [
    `import { stampFor } from ${JSON.stringify(script)};`,
    `console.log(JSON.stringify(stampFor(${JSON.stringify({ now, commit, sequenceFile })})));`,
  ].join("\n");
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "--eval", code], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, TZ: tz },
  }));
}

/* ── 1. the record itself ──────────────────────────────────────────── */

check("what the build says about itself is what comes back", () => {
  stamp.reset();
  stamp.record({ date: "2026-11-26", seq: "6", version: "1.0.3" });
  const got = stamp.current();
  if (!got) throw new Error("nothing was recorded");
  if (got.date !== "2026-11-26") throw new Error("date is " + got.date);
  if (got.seq !== "06") throw new Error("seq is " + got.seq + ", not two digits of the build's own number");
  if (got.version !== "1.0.3") throw new Error("the version was lost");
  return got.date + " / " + got.seq;
});

check("the number is the build's, not a count of what this machine has seen", () => {
  stamp.reset();
  /* The same desk, told twice that it is on build 06. A counter would
     now say 02; a fact says 06 both times. */
  stamp.record({ date: "2026-11-26", seq: "06", version: "1.0.3" });
  stamp.record({ date: "2026-11-26", seq: "06", version: "1.0.3" });
  const got = stamp.current();
  if (!got || got.seq !== "06") throw new Error("got " + (got && got.seq));
  return "still 06";
});

check("a stamp is tied to the files it was taken from", () => {
  stamp.reset();
  stamp.record({ date: "2026-11-26", seq: "06" });
  const saved = JSON.parse(fs.readFileSync(stamp.FILE, "utf8"));
  if (!saved.fingerprint) throw new Error("the stamp names no build at all");
  if (saved.fingerprint !== buildId.diskBuildId()) {
    throw new Error("the stamp does not describe the engine source on disk");
  }
  /* Pretend an update replaced the files underneath it. With no build
     file either, there is nothing honest left to say. */
  fs.writeFileSync(stamp.FILE, JSON.stringify({ ...saved, fingerprint: "0000000000000000" }), "utf8");
  if (stamp.current() !== null) {
    throw new Error("a stamp from software that is no longer here is still being shown");
  }
  return "a stale stamp says nothing";
});

check("nonsense is refused rather than rounded into a number", () => {
  stamp.reset();
  if (stamp.record({ date: "", seq: "06" }) !== null) throw new Error("a stamp with no day was written");
  if (stamp.record({ date: "last tuesday" }) !== null) throw new Error("a stamp with no date was written");
  if (stamp.current() !== null) throw new Error("something was recorded after all");
  stamp.reset();
  return "no day, no stamp";
});

/* ── 1b. the number the BUILDER wrote ──────────────────────────────── */

/* Reported: "I am installing build 26D1301 for the first time and it
   counted the version as 26D2001." Nothing in a build carried its own
   number, so the desk deduced one - from the head of main at the
   moment it first reached GitHub, or from its own config's mtime.
   Both describe the machine rather than the software. */

check("a build stamped at build time is believed", () => {
  stamp.reset();
  fs.writeFileSync(BUILD_FILE, JSON.stringify({
    date: "2026-12-13", seq: "01", commit: "abc123", version: "1.0.0",
  }), "utf8");
  const now = stamp.current();
  if (!now) throw new Error("the build's own stamp was ignored");
  if (now.date !== "2026-12-13" || now.seq !== "01") {
    throw new Error("read as " + now.date + "/" + now.seq);
  }
  return "26D1301 stays 26D1301";
});

check("an installed update outranks the build file", () => {
  stamp.record({ date: "2026-12-20", seq: "03" });
  const now = stamp.current();
  if (!now || now.date !== "2026-12-20" || now.seq !== "03") {
    throw new Error("the number did not move when the software did");
  }
  if (now.from !== "update") throw new Error("the source of the number is not stated");
  return "an update may move it; a check may not";
});

check("a stale record falls back to the build file, not to a guess", () => {
  const saved = JSON.parse(fs.readFileSync(stamp.FILE, "utf8"));
  fs.writeFileSync(stamp.FILE, JSON.stringify({ ...saved, fingerprint: "0000000000000000" }), "utf8");
  const now = stamp.current();
  if (!now || now.date !== "2026-12-13") {
    throw new Error("a build that is still on disk stopped being able to name itself");
  }
  stamp.reset();
  fs.unlinkSync(BUILD_FILE);
  return "the builder's answer survives a stale record";
});

check("a newer builder stamp beats a retained record from an older build", () => {
  stamp.reset();
  stamp.record({ date: "2026-12-31", seq: "04", version: "1.0.0" });
  const saved = JSON.parse(fs.readFileSync(stamp.FILE, "utf8"));
  fs.writeFileSync(stamp.FILE, JSON.stringify({ ...saved, at: "2026-12-31T23:00:00.000Z" }), "utf8");
  fs.writeFileSync(BUILD_FILE, JSON.stringify({
    date: "2027-01-01", seq: "01", version: "1.0.1", at: "2027-01-01T00:15:00.000Z",
  }), "utf8");
  const now = stamp.current();
  if (!now || now.date !== "2027-01-01" || now.from !== "build") {
    throw new Error("a retained record hid the new build: " + JSON.stringify(now));
  }
  stamp.reset();
  fs.unlinkSync(BUILD_FILE);
  return "new MSI/source stamp is not hidden by old data";
});

check("Desk-only updates receive their own daily sequence and rewrite build.json", () => {
  stamp.reset();
  try { fs.unlinkSync(BUILD_FILE); } catch {}
  const when = new Date("2031-04-05T12:00:00Z");
  const first = stamp.stampNow({ version: "1.0.1", identity: "desk-update-a" }, when);
  const second = stamp.stampNow({ version: "1.0.1", identity: "desk-update-b" }, when);
  if (!first || first.date !== "2031-04-05" || first.seq !== "01") {
    throw new Error("first Desk update became " + JSON.stringify(first));
  }
  if (!second || second.date !== "2031-04-05" || second.seq !== "02") {
    throw new Error("second Desk update became " + JSON.stringify(second));
  }
  const file = JSON.parse(fs.readFileSync(BUILD_FILE, "utf8"));
  if (file.date !== second.date || file.seq !== second.seq || file.id !== "desk-update-b") {
    throw new Error("build.json was not rewritten for the installed Desk update: " + JSON.stringify(file));
  }
  const current = stamp.current();
  if (!current || current.date !== second.date || current.seq !== "02") {
    throw new Error("the current build stayed on an earlier stamp: " + JSON.stringify(current));
  }
  stamp.reset();
  try { fs.unlinkSync(BUILD_FILE); } catch {}
  return "01 then 02 on 2031-04-05";
});

check("a clean check may not overwrite a builder stamp", () => {
  const u = read("backend", "src", "updater.js");
  const at = u.indexOf("if (!behind && res.update)");
  if (at < 0) throw new Error("the local fallback on a clean check is gone entirely");
  const block = u.slice(at, at + 1200);
  if (!/!buildStamp\.current\(\)/.test(block) || !/buildStamp\.stampNow\(/.test(block)) {
    throw new Error("a clean check no longer preserves an existing builder stamp");
  }
  if (/res\.update\.build_date|res\.update\.build_seq/.test(block)) {
    throw new Error("a fresh MSI can still be stamped with the head of main");
  }
  return "only an unstamped local tree gets a fallback";
});

check("a 2027 build of an old commit uses the build clock, not the commit date", () => {
  const sequenceFile = path.join(TMP, "builder-sequence.json");
  /* 00:15 in a +01 build zone is still 23:15 UTC on the preceding day.
     This is both the year-boundary regression and the local-midnight one:
     toISOString().slice(0, 10) would print 2026-12-31 here. */
  const got = stampFromBuildClock({
    now: "2027-01-01T00:15:00+01:00",
    tz: "Europe/Paris",
    commit: "revision-created-in-2026",
    sequenceFile,
  });
  if (got.date !== "2027-01-01") throw new Error("dated " + got.date + ", not the local 2027 build day");
  if (got.seq !== "01") throw new Error("first 2027 build is " + got.seq);
  if (got.commit !== "revision-created-in-2026") throw new Error("the old source identity was lost");
  return "2027-01-01 / 01";
});

check("the builder's daily sequence uses that same local day key", () => {
  const sequenceFile = path.join(TMP, "builder-sequence.json");
  const first = stampFromBuildClock({
    now: "2027-01-01T10:00:00+01:00", tz: "Europe/Paris",
    commit: "second-revision-built-in-2027", sequenceFile,
  });
  const nextDay = stampFromBuildClock({
    now: "2027-01-02T00:05:00+01:00", tz: "Europe/Paris",
    commit: "third-revision-built-in-2027", sequenceFile,
  });
  if (first.date !== "2027-01-01" || first.seq !== "02") {
    throw new Error("same-day build became " + first.date + "/" + first.seq);
  }
  if (nextDay.date !== "2027-01-02" || nextDay.seq !== "01") {
    throw new Error("midnight did not reset the local sequence: " + nextDay.date + "/" + nextDay.seq);
  }
  return "01/02 on 1 January, then 01 on 2 January";
});

check("the MSI still carries the builder's clock stamp", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts", "stamp-build.mjs"), "utf8");
  if (/%cI|toISOString\(\)\.slice\(0, 10\)/.test(src)) {
    throw new Error("a commit or UTC calendar day still controls the build stamp");
  }
  if (!/localDay/.test(src) || !/sequenceFor\(date/.test(src)) {
    throw new Error("the build date and sequence do not share the local day key");
  }
  const stage = fs.readFileSync(path.join(ROOT, "installer", "tools", "stage.ps1"), "utf8");
  if (!/stamp-build\.mjs/.test(stage)) throw new Error("the MSI payload carries no stamp");
  return "written once, at local build time";
});

/* ── 2. where the number comes from ────────────────────────────────── */

const GH = read("backend", "src", "github-update.js");
const UPDATER = read("backend", "src", "updater.js");
const INDEX = read("backend", "src", "index.js");
const APP = read("apps", "web", "js", "app.js");

check("GitHub history never masquerades as a local build clock", () => {
  if (/async function dailySeq\(/.test(GH) || /build_date: String\(when\)/.test(GH)) {
    throw new Error("commit/release time is still being converted into a build date");
  }
  if (!/build_date: ""/.test(GH) || !/build_seq: ""/.test(GH)) {
    throw new Error("an update offer is still inventing a build number from GitHub metadata");
  }
  return "release timestamps remain release metadata";
});

check("the desk formats a supplied stamp but does not invent an update stamp", () => {
  if (!/build_date: target\.build_date \|\| ""/.test(GH)) {
    throw new Error("the optional update display field was removed from the wire contract");
  }
  if (!/buildTag\(d, upd && upd\.build_seq\)/.test(APP)) {
    throw new Error("the desk no longer formats a real supplied build stamp");
  }
  if (!/const d = String\(\(upd && upd\.build_date\) \|\| ""\)\.trim\(\);/.test(APP)) {
    throw new Error("a GitHub publication timestamp can still be printed as an offered build");
  }
  return "empty metadata means no misleading update build number";
});

/* ── 3. when it is recorded ────────────────────────────────────────── */

check("installing an update stamps the files at their local assembly time", () => {
  if (!/const buildStamp = require\("\.\/build-stamp"\)/.test(UPDATER)) {
    throw new Error("the updater cannot record a stamp");
  }
  const apply = UPDATER.slice(UPDATER.indexOf("async function applyUpdate("));
  if (!/buildStamp\.stampNow\(\{[\s\S]*?version: state\.latest\.version \|\| ""[\s\S]*?identity: state\.latest\.id \|\| updateId \|\| ""/.test(apply)) {
    throw new Error("an install does not stamp the completed local Desk build with its target identity");
  }
  if (/state\.latest\.build_date|state\.latest\.build_seq/.test(apply)) {
    throw new Error("an old release/commit date can still overwrite the installed build");
  }
  return "no remote timestamp survives installation";
});

check("a clean check only stamps a previously unstamped local tree", () => {
  const fn = UPDATER.slice(UPDATER.indexOf("async function checkGithub("), UPDATER.indexOf("async function checkForUpdates("));
  if (!/if \(!behind && res\.update\)/.test(fn)) {
    throw new Error("being already up to date no longer identifies an unstamped tree");
  }
  if (!/!buildStamp\.current\(\)/.test(fn) || !/buildStamp\.stampNow\(/.test(fn)) {
    throw new Error("a clean check does not use the local-clock fallback");
  }
  if (/res\.update\.build_date|res\.update\.build_seq/.test(fn)) {
    throw new Error("a clean check can still copy a remote timestamp");
  }
  return "build.json and existing stamps remain untouched";
});

/* ── 4. what the desk is told ──────────────────────────────────────── */

check("/api/meta prefers the build stamp and falls back to the local clock", () => {
  const meta = INDEX.slice(INDEX.indexOf("let buildDate = \"\";"));
  const head = meta.slice(0, 1600);
  if (!/buildStamp\.current\(\)/.test(head)) throw new Error("the stamp is never consulted");
  const stampAt = head.indexOf("buildStamp.current()");
  const localAt = head.indexOf("buildStamp.stampNow(");
  if (localAt < 0) throw new Error("an unstamped tree has no local-clock fallback");
  if (stampAt > localAt) throw new Error("the fallback runs before the builder's own stamp");
  if (/mtime\.toISOString\(\)|config", "aurion\.json/.test(head)) {
    throw new Error("a settings mtime can still decide the build date");
  }
  if (!/localDay\(\)/.test(head) || !/buildSeq_\.seqFor\(buildDate, buildId\.diskBuildId\(\)\)/.test(head)) {
    throw new Error("the final fallback does not share one local day key");
  }
  return "build stamp, then one local calendar day";
});

/* ── 7. local update assembly ─────────────────────────────────────── */

check("a local update stamp keeps its day and sequence together", () => {
  stamp.reset();
  const got = stamp.stampNow({ version: "1.0.7" }, new Date("2027-01-02T11:00:00Z"));
  if (!got || got.date !== "2027-01-02") {
    throw new Error("the local assembly date is " + (got && got.date));
  }
  if (!/^\d{2}$/.test(got.seq)) throw new Error("the sequence is " + got.seq);
  if (got.version !== "1.0.7") throw new Error("the version was lost");
  return got.date + " / " + got.seq;
});

console.log("");
if (fails.length) {
  console.log(`build-stamp: ${fails.length} of ${pass + fails.length} checks FAILED`);
  process.exit(1);
}
console.log(`build-stamp: ${pass} checks passed`);
