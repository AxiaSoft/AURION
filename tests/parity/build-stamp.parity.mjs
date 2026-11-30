/* Do native/AurionDesk.Core/BuildSeq.cs and BuildStamp.cs keep the same
 * books as backend/src/build-seq.js and build-stamp.js?
 *
 * These two are different from the ports before them: they have memory.
 * One answer in isolation proves nothing, because the interesting
 * behaviour is what a SEQUENCE of calls leaves behind - a ledger file on
 * the user's disk that the Node desk wrote and the native desk will have
 * to go on reading. An upgrade that could not read yesterday's ledger
 * would renumber a build the user has already read back to support, and
 * one that wrote a slightly different shape would do the same to the
 * next version.
 *
 * So the question is a transcript. Both sides replay the same ordered
 * list of operations into their own data directory, and afterwards the
 * file each produced is compared byte for byte - not just the answers.
 *
 * The transcript is built to hit the parts that are easy to get wrong:
 * the day rolling over, the same fingerprint read a thousand times, an
 * unknown fingerprint (which must write nothing), a corrupt ledger, a
 * ledger from the future, a stamp whose fingerprint no longer matches
 * the disk, and pad2 with the inputs a hand-edited file can contain.
 *
 *   node tests/parity/build-stamp.parity.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("build-stamp");
requireDotnet("build-stamp");

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const engineDir = path.join(repo, "engine", "aurion");

/* A real directory of .py files, so the fingerprint both sides take is a
   real one. If the engine source is not here, make a small stand-in -
   the point is that the two sides see the same bytes, not which bytes. */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-stamp-"));
let engine = engineDir;
if (!fs.existsSync(engineDir)) {
  engine = path.join(tmp, "engine");
  fs.mkdirSync(engine, { recursive: true });
  fs.writeFileSync(path.join(engine, "stand_in.py"), "x = 1\n");
}

const jsData = path.join(tmp, "js");
const csData = path.join(tmp, "cs");
fs.mkdirSync(jsData, { recursive: true });
fs.mkdirSync(csData, { recursive: true });

/* ------------------------------------------------------------ the script */

const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";
const C = "cccccccccccccccc";

const transcript = [
  { op: "seqReset" }, { op: "stampReset" },

  /* An empty ledger, then the first build of the day, then the same
     build read again - the number must not move. */
  { op: "seqFor", date: "2026-10-05", fingerprint: A },
  { op: "seqFor", date: "2026-10-05", fingerprint: A },
  { op: "seqFor", date: "2026-10-05", fingerprint: A },
  { op: "ledger" },

  /* A second and third distinct build the same day. */
  { op: "seqFor", date: "2026-10-05", fingerprint: B },
  { op: "seqFor", date: "2026-10-05", fingerprint: C },
  { op: "seqFor", date: "2026-10-05", fingerprint: A },   // still 01
  { op: "ledger" },

  /* Midnight: the ledger is replaced, not appended to. */
  { op: "seqFor", date: "2026-10-06", fingerprint: B },
  { op: "ledger" },

  /* An unknown fingerprint must write NOTHING and answer with the count
     so far. Read it twice: a number that grew on a refresh would be the
     bug this rule exists to prevent. */
  { op: "seqFor", date: "2026-10-06", fingerprint: "" },
  { op: "seqFor", date: "2026-10-06", fingerprint: "   " },
  { op: "seqFor", date: "2026-10-06", fingerprint: null },
  { op: "ledger" },

  /* No day at all, and a full ISO timestamp where a day was expected. */
  { op: "seqFor", date: "", fingerprint: A },
  { op: "seqFor", date: null, fingerprint: A },
  { op: "seqFor", date: "2026-10-07T11:22:33.444Z", fingerprint: A },
  { op: "ledger" },

  /* A corrupt, hostile or hand-edited ledger must not throw on either
     side, and must leave the same thing behind. */
  { op: "writeLedger", text: "not json at all" },
  { op: "seqFor", date: "2026-10-08", fingerprint: A },
  { op: "ledger" },
  { op: "writeLedger", text: '{"date":123,"builds":"not an array"}' },
  { op: "seqFor", date: "2026-10-08", fingerprint: A },
  { op: "ledger" },
  { op: "writeLedger", text: '{"date":"2026-10-08","builds":[1,null,true,"' + A + '"]}' },
  { op: "seqFor", date: "2026-10-08", fingerprint: A },
  { op: "ledger" },
  { op: "writeLedger", text: '{"builds":[]}' },
  { op: "seqFor", date: "2026-10-08", fingerprint: A },
  { op: "ledger" },

  /* pad2, with what a hand-edited file can actually contain. */
  ...[0, 1, 2, 9, 10, 99, 100, 1000, -1, -99, 5.5, null, "", "7", " 7 ",
      "07", "abc", "12abc", true, 1e21].map((n) => ({ op: "pad2", n })),

  /* --- the stamp ----------------------------------------------------- */

  { op: "stampReset" },
  { op: "stampRead" },        // nothing recorded yet
  { op: "stampCurrent" },
  { op: "stampRecord", date: "2026-10-05", seq: 3, version: "1.4.2" },
  { op: "stampRead" },
  { op: "stampCurrent" },     // fingerprint matches the disk -> shown
  { op: "stampFile" },

  /* Dates that are not dates, and a date with a time on the end. */
  { op: "stampRecord", date: "2026-10-05T18:42:48.000Z", seq: 4, version: "1.4.3" },
  { op: "stampRead" },
  { op: "stampRecord", date: "not-a-date", seq: 5, version: "x" },
  { op: "stampRecord", date: "", seq: 5, version: "x" },
  { op: "stampRecord", date: null, seq: 5, version: "x" },
  { op: "stampRecord", date: "2026-13-45", seq: 5, version: "x" },  // shape, not validity
  { op: "stampRead" },        // unchanged by all of those
  { op: "stampFile" },

  /* seq and version in the shapes an update offer has actually carried. */
  { op: "stampRecord", date: "2026-10-05", seq: "07", version: "" },
  { op: "stampRead" },
  { op: "stampRecord", date: "2026-10-05", seq: null, version: "1.0.0-beta.1" },
  { op: "stampRead" },
  { op: "stampRecord", date: "2026-10-05", seq: 0, version: "0" },
  { op: "stampRead" },

  /* A record describing software that is no longer here must be ignored
     rather than shown: same shape, wrong fingerprint. */
  { op: "writeStamp", text: JSON.stringify({ date: "2026-10-05", seq: "02", version: "1.0", fingerprint: "deadbeefdeadbeef", at: "2026-10-05T00:00:00.000Z" }) },
  { op: "stampRead" },        // readable
  { op: "stampCurrent" },     // but not current -> null

  /* No fingerprint at all is "I do not know", not a match. */
  { op: "writeStamp", text: JSON.stringify({ date: "2026-10-05", seq: "02", version: "1.0", fingerprint: "", at: "" }) },
  { op: "stampCurrent" },

  { op: "writeStamp", text: "}{ broken" },
  { op: "stampRead" },
  { op: "stampCurrent" },
  { op: "writeStamp", text: "null" },
  { op: "stampRead" },
  { op: "writeStamp", text: '"a string"' },
  { op: "stampRead" },
  { op: "writeStamp", text: "[]" },
  { op: "stampRead" },

  { op: "stampReset" },
  { op: "stampRead" },
  { op: "seqReset" },
  { op: "ledger" },
];

/* --------------------------------------------- what the JavaScript does */

process.env.AURION_DATA_DIR = jsData;
const require = createRequire(import.meta.url);
const buildSeq = require("../../backend/src/build-seq.js");
const buildStamp = require("../../backend/src/build-stamp.js");

const slurp = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };

const mine = transcript.map((s) => {
  switch (s.op) {
    case "seqFor": return buildSeq.seqFor(s.date, s.fingerprint);
    case "seqReset": buildSeq.reset(); return "reset";
    case "pad2": return buildSeq.pad2(s.n);
    case "stampRecord": return buildStamp.record({ date: s.date, seq: s.seq, version: s.version }) ?? null;
    case "stampRead": return buildStamp.read() ?? null;
    case "stampCurrent": return buildStamp.current() ?? null;
    case "stampReset": buildStamp.reset(); return "reset";
    case "ledger": return slurp(buildSeq.LEDGER);
    case "stampFile": return slurp(buildStamp.FILE);
    case "writeLedger":
      fs.mkdirSync(path.dirname(buildSeq.LEDGER), { recursive: true });
      fs.writeFileSync(buildSeq.LEDGER, s.text); return "written";
    case "writeStamp":
      fs.mkdirSync(path.dirname(buildStamp.FILE), { recursive: true });
      fs.writeFileSync(buildStamp.FILE, s.text); return "written";
    default: return "unknown-op";
  }
});

let theirs;
try {
  theirs = askTheCSharp({ transcript, dataDir: csData, engineDir: engine });
} catch (e) {
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

/* `at` is a wall clock read in two different processes and can never
   match. It is checked for shape and then removed from both sides -
   stated here rather than quietly skipped. */
const atShapes = [];
const strip = (v) => {
  if (v && typeof v === "object" && "at" in v) {
    atShapes.push(v.at);
    const { at, ...rest } = v;      // eslint-disable-line no-unused-vars
    return rest;
  }
  /* The stamp file is read back as raw text, so the same clock is in
     there too. Blanking it leaves the rest of the bytes - key order,
     spacing, how each value was encoded - compared exactly, which is
     the part that decides whether the two desks can read each other's
     files. */
  if (typeof v === "string" && v.includes('"at":"')) {
    const m = v.match(/"at":"([^"]*)"/);
    if (m) atShapes.push(m[1]);
    return v.replace(/"at":"[^"]*"/, '"at":"<clock>"');
  }
  return v ?? null;
};

const label = (i) => `step ${i} (${transcript[i].op}${transcript[i].date !== undefined ? " " + JSON.stringify(transcript[i].date) : ""}${transcript[i].n !== undefined ? " " + JSON.stringify(transcript[i].n) : ""})`;

same(`the whole transcript, ${transcript.length} steps`,
     mine.map(strip), (theirs.transcript || []).map(strip), label);

/* The timestamps are not compared, so they are checked instead. */
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
ok(atShapes.length > 0 && atShapes.every((a) => a === "" || iso.test(a)),
   "every recorded `at` is an ISO instant on both sides",
   `${atShapes.length} checked`);

/* The transcript has to actually be exercising the ledger. */
const ledgerReads = mine.filter((v, i) => transcript[i].op === "ledger");
ok(ledgerReads.some((v) => v && v.includes(A)) && ledgerReads.some((v) => v === null || !v.includes(C)),
   "the ledger is really being written and really being replaced");
ok(mine.some((v, i) => transcript[i].op === "stampCurrent" && v !== null)
   && mine.some((v, i) => transcript[i].op === "stampCurrent" && v === null),
   "current() is seen both answering and refusing to answer");

fs.rmSync(tmp, { recursive: true, force: true });
finish();
