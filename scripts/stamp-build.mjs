/**
 * Write the build's own number into the build.
 *
 * Reported: "I am installing build 26D1301 for the first time and it
 * counted the version as 26D2001."
 *
 * Both halves of that stamp were deductions about the MACHINE rather
 * than facts about the software, because nothing in a build carried
 * its number:
 *
 *   * on the first update check that found nothing to install, the
 *     desk recorded the date and sequence of the HEAD OF MAIN - so a
 *     13 December build first reaching GitHub on the 20th called
 *     itself 26D2001;
 *   * with no record at all, the date came from the mtime of
 *     config/aurion.json (when the installer wrote it) and the
 *     sequence from how many distinct builds THIS machine had seen
 *     today, which for a fresh install is always 01.
 *
 * So the number is written here, once, by whoever builds, from the
 * commit actually being built. The desk prefers it over every
 * deduction, an update overwrites it with the number of the build it
 * just installed, and two machines running the same bytes agree -
 * which is the single thing a build identifier has to do.
 *
 *   node scripts/stamp-build.mjs                 # writes build.json
 *   node scripts/stamp-build.mjs --print         # shows it, writes nothing
 *   node scripts/stamp-build.mjs --out <path>
 *
 * The sequence is "which landing of that day is this", counted on the
 * first-parent chain exactly as the updater counts it from GitHub
 * (see dailySeq in backend/src/github-update.js): one step per merge
 * into the branch, never one per commit, because a branch of three
 * commits is still one build.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function pad2(n) {
  return String(Math.max(1, Math.min(99, Number(n) || 1))).padStart(2, "0");
}

export function stampForHead() {
  const commit = git(["rev-parse", "HEAD"]);
  /* Committer date, in UTC, because that is the day the build exists
     on - an author date can be days older on a rebased branch. */
  const iso = git(["show", "-s", "--format=%cI", commit]);
  const date = new Date(iso).toISOString().slice(0, 10);

  /* Landings of that day, newest first, on the first-parent chain. */
  let seq = "01";
  try {
    const chain = git([
      "rev-list", "--first-parent",
      `--since=${date}T00:00:00Z`, `--until=${date}T23:59:59Z`,
      commit,
    ]).split("\n").filter(Boolean);
    /* The build is the newest landing at this commit, so its position
       is the whole length of the chain behind it (inclusive). */
    seq = pad2(chain.length || 1);
  } catch { /* a shallow clone has no history to count; 01 is honest */ }

  let version = "";
  try {
    const factory = JSON.parse(
      fs.readFileSync(path.join(ROOT, "config", "aurion.factory.json"), "utf8"),
    );
    version = String(factory.version || "");
  } catch { /* a build without a version number is still a build */ }

  return { date, seq, commit, version, at: new Date().toISOString() };
}

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args[outAt + 1] : path.join(ROOT, "build.json");
const stamp = stampForHead();

if (args.includes("--print")) {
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
