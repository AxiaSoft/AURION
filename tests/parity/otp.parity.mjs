/* One-time codes, and notifications.
 *
 * Two modules in one harness because they are the two halves of the
 * same seam: otp.js keeps its own file and never touches the database,
 * notify.js is nothing but SQL handed to the database gateway, and
 * between them they cover both ways the desk stores something.
 *
 * The parts that cannot be compared directly are pinned rather than
 * avoided. A one-time code is random and a timestamp moves, so both
 * implementations are driven through the SAME clock and the SAME code:
 * Date.now and crypto.randomInt are replaced on the JavaScript side,
 * and the C# exposes the same two seams. Nothing else is faked. The
 * bcrypt hashing is real, at the real cost of 12, because the point of
 * the store is that a stolen otp.json is useless.
 *
 * What is NOT checked here is delivery - the SMTP conversation and the
 * SMS POST are not ported, and that gap is recorded in
 * docs/NATIVE-MIGRATION.md. What IS checked is every decision that
 * precedes delivery: which channel, what the message says, and what
 * gets written to the log, which is where a leaked code would show up.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("otp");
requireDotnet("otp");

const here = path.dirname(fileURLToPath(import.meta.url));
const standIn = path.join(here, "_fake-access-db.cjs");

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);
const idx = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

const T0 = 1767225600000; // a fixed instant; which one does not matter
push({ op: "now", ms: T0 });
push({ op: "deleteStore" });

/* ---- the six-digit test, which is the one a naive port fails ---- */

for (const s of [
  "123456", "12345", "1234567", "", " 123456", "123456 ", "12345a", "abcdef",
  "000000", "999999", "12 456", "+12345", "-12345", "1.2345", "123456\n",
  "\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6",           // Persian numerals
  "\u0661\u0662\u0663\u0664\u0665\u0666",           // Arabic-Indic numerals
  "\uff11\uff12\uff13\uff14\uff15\uff16",           // fullwidth digits
  "\u0966\u0967\u0968\u0969\u096a\u096b",           // Devanagari
  "1234\u06f55",                                      // one Persian digit hidden in the middle
]) {
  push({ op: "sixDigits", s, tag: "six digits? " + JSON.stringify(s) });
}

/* ---- reading a store that is missing, empty, broken or hostile ---- */

for (const [text, tag] of [
  ["", "an empty file"],
  ["null", "a json null"],
  ["[]", "a json array"],
  ["{}", "an object with neither key"],
  ['{"items":null,"attempts":null}', "both keys null"],
  ['{"items":{},"attempts":[]}', "attempts as an array"],
  ['{"items":{"verify:a@b.c":{"hash":"x","exp":1,"purpose":"verify","created":0}}}', "items only"],
  ["{ not json", "not json at all"],
  ['{"items":{},"attempts":{},"extra":"kept?"}', "an unknown key"],
]) {
  push({ op: "writeStore", text });
  push({ op: "readDb", tag: "read " + tag });
}
push({ op: "deleteStore" });
push({ op: "readDb", tag: "read a store that does not exist" });

/* An array for a store is not hypothetical, and what happens next is
   worth pinning: JavaScript hangs the two keys off the array, issues
   the code quite happily, and then JSON.stringify drops them again. */
push({ op: "writeStore", text: "[]" });
push({ op: "codes", list: [424243] });
push({ op: "issue", id: "array@b.c", tag: "issue into an array store" });
push({ op: "readStoreRaw", tag: "the array store after issuing into it" });
push({ op: "verify", id: "array@b.c", code: "424243", tag: "and the code it just issued" });

/* ---- the rate limit ---- */

push({ op: "deleteStore" });
push({ op: "canIssue", id: "a@b.c", tag: "can issue with no history" });
for (let i = 0; i < 6; i++) {
  push({ op: "recordAttempt", id: "a@b.c" });
  push({ op: "canIssue", id: "a@b.c", tag: `can issue after ${i + 1} attempts` });
}
push({ op: "canIssue", id: "other@b.c", tag: "a different identity is unaffected" });
push({ op: "readStoreRaw", tag: "the store after six attempts" });
/* Fifty-nine minutes later it is still blocked; sixty-one minutes
   later the window has rolled. */
push({ op: "now", ms: T0 + 59 * 60 * 1000 });
push({ op: "canIssue", id: "a@b.c", tag: "still blocked at 59 minutes" });
push({ op: "now", ms: T0 + 61 * 60 * 1000 });
push({ op: "canIssue", id: "a@b.c", tag: "clear at 61 minutes" });
push({ op: "recordAttempt", id: "a@b.c" });
push({ op: "readStoreRaw", tag: "the store once the old attempts aged out" });
push({ op: "now", ms: T0 });

/* ---- issuing ---- */

push({ op: "deleteStore" });
push({ op: "writeConfigOtp", text: JSON.stringify({}, null, 2) });
push({ op: "codes", list: [100000, 123456, 999998, 424242, 100001] });
push({ op: "issue", id: "", tag: "issue to nobody" });
push({ op: "issue", id: "   ", tag: "issue to whitespace" });
push({ op: "issue", id: " a@b.c ", tag: "issue trims the identity" });
push({ op: "readStoreRaw", tag: "the store after one issue" });
push({ op: "checkStored", key: "verify:a@b.c", code: "100000", tag: "the stored hash is the issued code" });
push({ op: "checkStored", key: "verify:a@b.c", code: "123456", tag: "and not a neighbouring code" });
push({ op: "hashShape", key: "verify:a@b.c", tag: "the shape of the stored hash" });
push({ op: "readLog", tag: "the log after one issue" });
push({ op: "issue", id: "09121234567", purpose: "login", tag: "issue to a phone" });
push({ op: "readLog", tag: "the log after a phone issue" });

/* The channel is chosen from the config, so the config is written by
   each side into its own tree and read back through the real seam. */
for (const [cfg, id, tag] of [
  [{ license: { otp: { smtp_host: "mail.example", smtp_user: "u" } } }, "c@d.e", "smtp when host and user are set"],
  [{ license: { otp: { smtp_host: "mail.example" } } }, "c@d.e", "not smtp with no user"],
  [{ license: { otp: { smtp_host: "mail.example", smtp_user: "u" } } }, "0912000", "not smtp without an at sign"],
  [{ license: { otp: { sms_url: "https://sms.example" } } }, "0912000", "sms for a 09 number"],
  [{ license: { otp: { sms_url: "https://sms.example" } } }, "9120000", "not sms without the leading 09"],
  [{ license: { otp: { smtp_host: "m", smtp_user: "u", sms_url: "s" } } }, "09@b.c", "09 and an at sign together"],
  [{ license: { otp: { smtp_host: "", smtp_user: "" } } }, "c@d.e", "empty strings are not a configured host"],
  [{ license: {} }, "c@d.e", "no otp section at all"],
]) {
  push({ op: "now", ms: T0 + 100000 });
  push({ op: "deleteStore" });
  push({ op: "writeConfigOtp", text: JSON.stringify(cfg, null, 2) });
  push({ op: "codes", list: [123456] });
  push({ op: "issue", id, tag: "channel: " + tag });
  push({ op: "now", ms: T0 });
}
push({ op: "writeConfigOtp", text: JSON.stringify({}, null, 2) });

/* What the message says - the part of delivery that is a decision. */
for (const [id, code] of [["a@b.c", "123456"], ["09121234567", "123456"], ["plain", "123456"]]) {
  push({ op: "messageFor", id, code, tag: `the message for ${id}` });
}

/* ---- verifying ---- */

/* The store is seeded with hashes the reference implementation itself
   produced, so the C# is verifying a real bcrypt hash of a code the
   harness knows - rather than being handed an expected answer. */
push({ op: "seedKnown", tag: "seed a known store" });
for (const [id, code, purpose, tag] of [
  ["a@b.c", "123456", "verify", "the right code"],
  ["a@b.c", "123457", "verify", "a wrong code"],
  ["a@b.c", "12345", "verify", "a short code"],
  ["a@b.c", "", "verify", "no code"],
  ["", "123456", "verify", "no identity"],
  ["a@b.c", " 123456 ", "verify", "a padded code"],
  ["a@b.c", "123456", "login", "the right code under the wrong purpose"],
  ["bare@b.c", "123456", "verify", "a code stored under the bare identity"],
  ["bare@b.c", "123456", "reset", "the bare fallback works for any purpose"],
  ["expired@b.c", "123456", "verify", "an expired code"],
  ["a@b.c", "\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6", "verify", "the code in Persian numerals"],
]) {
  push({ op: "seedKnown" });
  push({ op: "verify", id, code, purpose, tag: "verify " + tag });
  push({ op: "readDb", tag: "the store after verifying " + tag });
}

/* Once used, a code is gone. */
push({ op: "seedKnown" });
push({ op: "verify", id: "a@b.c", code: "123456", purpose: "verify", tag: "first use" });
push({ op: "verify", id: "a@b.c", code: "123456", purpose: "verify", tag: "second use of the same code" });

/* ---- pruning ---- */

push({ op: "seedMany", count: 101, tag: "seed a hundred and one codes" });
push({ op: "codes", list: [123456] });
push({ op: "now", ms: T0 + 500000 });
push({ op: "issue", id: "pruner@b.c", tag: "issue into a full store" });
push({ op: "readDb", tag: "the store after pruning" });
push({ op: "now", ms: T0 });

/* ------------------------------------------- notifications, all of it SQL */

push({ op: "notifyAt", iso: "2026-10-05T12:00:00.000Z", id: "11111111-2222-4333-8444-555555555555" });
push({ op: "setMode", mode: "rows0" });
push({ op: "push", userId: "u1", kind: "risk", title: "t", body: "b", payload: { a: 1 },
       tag: "push a notification" });
push({ op: "push", userId: "u1", kind: null, title: null, body: null, payload: null,
       tag: "push with nothing filled in" });
push({ op: "push", userId: "u1", kind: "risk", title: "x".repeat(300), body: "y".repeat(1000),
       payload: { fa: "آرین" }, tag: "push with a long title and body" });
push({ op: "push", userId: "u1", kind: "risk", title: "تست", body: "بدنه", payload: { n: 1.5 },
       tag: "push in Persian" });
push({ op: "push", userId: null, kind: "risk", title: "t", body: "b", payload: null,
       tag: "push with no user" });
push({ op: "setMode", mode: "rows1" });
push({ op: "push", userId: "u1", kind: "risk", title: "t", body: "b", payload: { a: 1 },
       tag: "push when one already exists" });
push({ op: "list", userId: "u1", all: false, tag: "list the undismissed" });
push({ op: "list", userId: "u1", all: true, tag: "list everything" });
push({ op: "setMode", mode: "rows0" });
push({ op: "clearWire" });
push({ op: "dismiss", userId: "u1", id: "n1", tag: "dismiss one" });
push({ op: "readWire", tag: "what dismissing put on the wire" });
push({ op: "setMode", mode: "ok" });

for (const [row, tag] of [
  [{ id: "n1", kind: "risk", title: "t", body: "b", created: "x", dismissed: 0, payload: '{"a":1}' }, "a normal row"],
  [{ id: "n1", dismissed: "1", payload: "" }, "dismissed as a string, empty payload"],
  [{ id: "n1", dismissed: "0", payload: "not json" }, "unparseable payload"],
  [{ id: "n1", dismissed: "", payload: null }, "an empty dismissed column"],
  [{ id: "n1", dismissed: "yes", payload: "[1,2]" }, "a non-numeric dismissed column"],
  [{ id: "n1", dismissed: 2, payload: '"a string payload"' }, "dismissed = 2"],
  [{ id: "n1", dismissed: null, payload: "null" }, "a null payload literal"],
  [{}, "an empty row"],
]) {
  push({ op: "publicRow", row, tag: "publicRow of " + tag });
}

/* ------------------------------------------------------------- both sides */

const jsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-otp-js-"));
const csRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-otp-cs-"));
if (jsRoot === csRoot) die("both sides would share one tree", jsRoot);
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
  fs.mkdirSync(path.join(r, "data", "logs"), { recursive: true });
  fs.writeFileSync(path.join(r, "config", "aurion.json"), "{}");
}

process.env.AURION_CONFIG_DIR = path.join(jsRoot, "config");
process.env.AURION_DATA_DIR = path.join(jsRoot, "data");
process.env.AURION_PY = process.execPath;
process.env.AURION_FAKE_DB_MODE = "ok";
process.env.AURION_WIRE_LOG = path.join(jsRoot, "data", "wire.log");
delete process.env.AURION_DATABASE_URL;
delete process.env.DATABASE_URL;

const require = createRequire(import.meta.url);
const paths = require("../../backend/src/paths.js");
if (path.resolve(paths.DATA) !== path.resolve(jsRoot, "data")) {
  die("the JavaScript is not reading the temporary tree", `DATA is ${paths.DATA}`);
}
/* Resolved from the backend, which is where the dependency actually
   lives: the hashes in the field were made by that exact copy. */
const backendRequire = createRequire(new URL("../../backend/package.json", import.meta.url));
const bcrypt = backendRequire("bcryptjs");
const mailer = require("../../backend/src/mailer.js");
const nodeCrypto = require("node:crypto");

/* Delivery is not ported, so it is not driven: smtpSend opens a socket
   and smsSend makes an HTTP request, and neither has a counterpart to
   compare against. Everything that DECIDES to deliver is still real. */
mailer.smtpSend = async () => ({ ok: true, skipped: "not ported" });
mailer.smsSend = async () => ({ ok: true, skipped: "not ported" });

/* The same clock and the same codes on both sides. */
let fakeNow = T0;
Date.now = () => fakeNow;
let codeQueue = [];
nodeCrypto.randomInt = (lo, hi) => {
  if (lo !== 100000 || hi !== 999999) die("otp.js stopped asking for a six-digit code", `${lo}..${hi}`);
  return codeQueue.length ? codeQueue.shift() : 100000;
};

const otp = require("../../backend/src/otp.js");
const notify = require("../../backend/src/notify.js");

/* notify.js builds its own id and timestamp; both sides are driven
   through the same two values rather than compared on a clock. */
let fixedIso = "2026-10-05T12:00:00.000Z";
let fixedId = "11111111-2222-4333-8444-555555555555";
notify._setSeams(() => fixedIso, () => fixedId);
const STORE = path.join(paths.DATA, "otp.json");
const WIRE = path.join(paths.DATA, "wire.log");
const LOG = path.join(paths.DATA, "logs", "desk.log");

/* Seeded with hashes bcryptjs produced here, at cost 4 so that a
   hundred of them do not take a minute. The hash is the reference
   implementation's own output, not an expected value written down. */
const H = (code) => bcrypt.hashSync(code, 4);
const knownStore = () => JSON.stringify({
  items: {
    "verify:a@b.c": { hash: H("123456"), exp: T0 + 60000, purpose: "verify", created: T0 },
    "bare@b.c": { hash: H("123456"), exp: T0 + 60000, purpose: "verify", created: T0 },
    "verify:expired@b.c": { hash: H("123456"), exp: T0 - 1, purpose: "verify", created: T0 - 100000 },
  },
  attempts: {},
}, null, 2);
const manyStore = (count) => {
  const items = {};
  const one = H("123456");
  for (let i = 0; i < count; i++) {
    items[`verify:u${i}@b.c`] = { hash: one, exp: T0 + 10 * 60 * 1000, purpose: "verify", created: T0 + i };
  }
  return JSON.stringify({ items, attempts: {} }, null, 2);
};

/* Both sides are handed the identical seed text, so neither is
   hashing anything the other did not see. */
for (const s of script) {
  if (s.op === "seedKnown") { s.op = "writeStore"; s.text = knownStore(); }
  if (s.op === "seedMany") { s.op = "writeStore"; s.text = manyStore(s.count); }
}

const runStep = (s) => {
  switch (s.op) {
    case "now": fakeNow = s.ms; return "now";
    case "codes": codeQueue = s.list.slice(); return "codes";
    case "writeStore":
      fs.mkdirSync(paths.DATA, { recursive: true });
      fs.writeFileSync(STORE, s.text, "utf8");
      return "written";
    case "deleteStore": if (fs.existsSync(STORE)) fs.unlinkSync(STORE); return "deleted";
    case "readStoreRaw": return fs.existsSync(STORE) ? fs.readFileSync(STORE, "utf8") : "<no file>";
    case "readDb": return otp._readDb();
    case "checkStored": {
      const row = otp._readDb().items[s.key];
      return row ? bcrypt.compareSync(s.code, row.hash) : "no such row";
    }
    case "hashShape": {
      const row = otp._readDb().items[s.key];
      return row ? row.hash.slice(0, 7) + ":" + row.hash.length : "no such row";
    }
    case "canIssue": return otp._canIssue(s.id);
    case "recordAttempt": otp._recordAttempt(s.id); return "recorded";
    case "issue": return otp.issue(s.id, s.purpose ?? "verify");
    case "verify": return otp.verify(s.id, s.code, s.purpose ?? "verify");
    case "sixDigits": return otp._sixDigits(s.s);
    case "messageFor": return otp._messageFor(s.id, s.code);
    case "readLog": return fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8") : "<no log>";
    case "notifyAt": fixedIso = s.iso; fixedId = s.id; return "set";
    case "list": return notify.list(s.userId, s.all ?? false);
    case "push": return notify.push(s.userId, { kind: s.kind, title: s.title, body: s.body, payload: s.payload });
    case "dismiss": return notify.dismiss(s.userId, s.id);
    case "publicRow": return notify.publicRow(s.row);
    case "setMode": process.env.AURION_FAKE_DB_MODE = s.mode; return "mode";
    case "clearWire": if (fs.existsSync(WIRE)) fs.unlinkSync(WIRE); return "cleared";
    case "readWire": return fs.existsSync(WIRE) ? fs.readFileSync(WIRE, "utf8").trim() : "<nothing>";
    case "setEnvOtp":
      if (s.value === null) delete process.env[s.name]; else process.env[s.name] = s.value;
      return "env";
    case "writeConfigOtp": fs.writeFileSync(paths.CONFIG, s.text, "utf8"); return "written";
    default: return "unknown-op";
  }
};

process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS,
  `--require "${standIn.split(path.sep).join("/")}"`].filter(Boolean).join(" ");

/* Every bcrypt hash carries a random salt, so two correct
   implementations can never produce the same bytes. The hashes are
   blanked out of the transcript and checked separately, by asking
   each side to verify its OWN stored hash against a code the harness
   chose. */
const BCRYPT = /\$2[aby]\$[0-9]{2}\$[.\/A-Za-z0-9]{53}/g;
const scrub = (v) => {
  if (v === null || v === undefined) return null;
  const text = JSON.stringify(v);
  if (text === undefined) return String(v);
  return JSON.parse(text.replace(BCRYPT, "<bcrypt>"));
};

const mine = script.map((s) => {
  try {
    const v = runStep(s);
    return scrub(v);
  } catch (e) {
    return "error:" + String(e && e.message ? e.message : e);
  }
});

let theirs;
try {
  process.env.AURION_CONFIG_DIR = path.join(csRoot, "config");
  process.env.AURION_DATA_DIR = path.join(csRoot, "data");
  process.env.AURION_FAKE_DB_MODE = "ok";
  process.env.AURION_WIRE_LOG = path.join(csRoot, "data", "wire.log");
  theirs = askTheCSharp({ otpScript: script, root: csRoot });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}
const answers = (theirs.otpScript || []).map(scrub);

same("the whole script, " + script.length + " steps", mine, answers,
     (i) => `step ${i} (${script[i].tag || script[i].op})`);

/* ------------------------------------------------- what it all has to mean */

const at = (tag) => answers[idx(tag)];

/* The one a naive port fails. */
const sixTag = (s) => "six digits? " + JSON.stringify(s);
ok(at(sixTag("123456")) === true, "six ASCII digits are a code");
ok(at(sixTag("\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6")) === false,
   "six PERSIAN digits are not",
   "in .NET \\d matches them, so a naive port tells a user their correct code is wrong");
ok(at(sixTag("\u0661\u0662\u0663\u0664\u0665\u0666")) === false,
   "and neither are Arabic-Indic digits");
ok(at(sixTag("1234\u06f55")) === false,
   "nor one Persian digit hidden among five ASCII ones");

/* Nothing in the log is the code. */
const log = String(at("the log after one issue")) + String(at("the log after a phone issue"));
ok(log.includes("[otp]"), "the issue is logged at all", JSON.stringify(log.slice(0, 80)));
for (const code of ["123456", "999998", "100000"]) {
  ok(!log.includes(code), `the log never contains the code ${code}`,
     "a user will paste this file into a support chat");
}
ok(!log.includes("09121234567") && !log.includes("a@b.c"),
   "and it does not contain the whole identity either",
   "three characters is enough to tell two tickets apart");

/* The store. */
const store = String(at("the store after one issue"));
ok(!store.includes("123456"), "the stored code is a hash, not the code",
   "a stolen otp.json must be useless");
ok(at("the stored hash is the issued code") === true,
   "the stored hash really is a hash of the code that was issued",
   "each side verified its own hash, which is the only way to check it past a random salt");
ok(at("and not a neighbouring code") === false, "and not of any other code");
ok(at("the shape of the stored hash") === "$2a$12$:60",
   "hashed with bcryptjs at cost 12, sixty characters",
   String(at("the shape of the stored hash")));
ok(store.includes("\n  "), "and the store is written with the same two-space indent",
   "the two desks have to be able to read each other's file");

/* The rate limit. */
ok(at("can issue with no history") === true, "a fresh identity may have a code");
ok(at("can issue after 4 attempts") === true, "and a fifth");
ok(at("can issue after 5 attempts") === false, "but not a sixth within the hour",
   "five an hour is what stands between a leaked address and an unbounded SMS bill");
ok(at("a different identity is unaffected") === true,
   "the limit is per identity, not global",
   "otherwise one abused address locks every other user out");
ok(at("still blocked at 59 minutes") === false, "still blocked at 59 minutes");
ok(at("clear at 61 minutes") === true, "and clear once the hour has rolled");
ok(!String(at("the store once the old attempts aged out")).includes(String(T0)),
   "aged-out attempts are deleted rather than kept forever",
   "the file is rewritten on every issue, so it cannot be allowed to grow");

/* Issuing. */
const nobody = at("issue to nobody");
ok(nobody && nobody.ok === false && nobody.error === "identity", "an empty identity is refused");
ok(JSON.stringify(at("issue to whitespace")) === JSON.stringify(nobody),
   "and so is whitespace, which trims to nothing");
const issued = at("issue trims the identity");
ok(issued && issued.ok === true, "a real identity gets a code");
ok(issued && !("code" in issued) && !JSON.stringify(issued).includes("123456"),
   "and the code is NOT in the answer",
   "the caller is an HTTP handler; anything returned reaches the browser");

/* Channels. */
ok(at("channel: smtp when host and user are set").channel === "smtp", "smtp when host and user are set");
ok(at("channel: not smtp with no user").channel === "log", "host alone is not enough");
ok(at("channel: not smtp without an at sign").channel === "log", "and nor is an identity with no at sign");
ok(at("channel: sms for a 09 number").channel === "sms", "sms for an 09 number with a url");
ok(at("channel: not sms without the leading 09").channel === "log", "but not without the leading 09");
ok(at("channel: 09 and an at sign together").channel === "sms",
   "when an identity looks like both, sms wins - it is tested second",
   "an odd rule, preserved because changing it would reroute live deliveries");
ok(at("channel: empty strings are not a configured host").channel === "log",
   "empty config strings are not a configured host");
ok(at("channel: no otp section at all").channel === "log", "and a missing otp section falls to the log");

/* Verifying. */
ok(at("verify the right code") === true, "the right code verifies");
ok(at("verify a wrong code") === false, "a wrong one does not");
ok(at("verify a padded code") === true, "a padded code is trimmed first",
   "users paste codes out of emails with spaces attached");
ok(at("verify the right code under the wrong purpose") === false,
   "a code issued to verify cannot be used to log in",
   "purposes are separated so a reset code is not a login");
ok(at("verify a code stored under the bare identity") === true,
   "a code stored by an older desk under the bare identity still works",
   "a user mid-login during an update must not be stranded");
ok(at("verify an expired code") === false, "an expired code does not verify");
ok(at("verify the code in Persian numerals") === false,
   "and the Persian-numeral spelling of the right code does not verify either");
ok(at("first use") === true && at("second use of the same code") === false,
   "a code works exactly once",
   "replay is the whole reason it is one-time");
ok(at("issue into an array store").ok === true,
   "a store that is a json array still issues a code");
ok(at("the array store after issuing into it") === "[]",
   "and then loses it, because stringifying an array drops the keys",
   "faithful to the desk, and recorded rather than quietly upgraded");
ok(at("and the code it just issued") === false,
   "so the user is sent a code that can never verify",
   "a corrupt store fails closed, which is the right direction but worth knowing about");

const afterExpired = at("the store after verifying an expired code");
ok(afterExpired && afterExpired.items && !("verify:expired@b.c" in afterExpired.items),
   "an expired code is deleted when it is tried");

/* Pruning. */
const pruned = at("the store after pruning");
ok(pruned && pruned.items && Object.keys(pruned.items).length === 100,
   "a full store is pruned back to a hundred",
   pruned && pruned.items ? String(Object.keys(pruned.items).length) : "?");
ok(pruned && pruned.items && "verify:pruner@b.c" in pruned.items,
   "and the code just issued is one of the survivors",
   "pruning the newest would log the user out of the login they are in the middle of");
ok(pruned && pruned.items && !("verify:u0@b.c" in pruned.items) && "verify:u100@b.c" in pruned.items,
   "the oldest go first, by created");

/* Notifications: what actually goes over the wire. */
const seenOf = (tag) => {
  const a = at(tag);
  const seen = Array.isArray(a) ? (a.find((r) => r && r.seen) || {}).seen : (a && a.seen);
  if (!seen) die("the stand-in interpreter did not report what it was given",
                 tag + ": " + JSON.stringify(a).slice(0, 120));
  return seen;
};
const listSeen = seenOf("list the undismissed");
const listSql = JSON.parse(listSeen.stdin).sql;
ok(listSql.includes("dismissed = 0"),
   "listing skips dismissed notifications by default", listSql);
ok(listSql.includes("ORDER BY created DESC") && listSql.includes("LIMIT 80"),
   "newest first, and never more than eighty", listSql);
ok(!JSON.parse(seenOf("list everything").stdin).sql.includes("dismissed = 0"),
   "and asking for everything drops that condition");
ok(JSON.parse(listSeen.stdin).params.length === 1,
   "the user id is bound, not interpolated",
   "it is the only thing standing between one trader and another's notifications");

const pushed = at("push a notification");
ok(pushed && pushed.id === "11111111-2222-4333-8444-555555555555",
   "a pushed notification gets its id here, not from the database",
   "the caller needs it before the insert returns");
const longOne = at("push with a long title and body");
ok(longOne && longOne.title.length === 160 && longOne.body.length === 800,
   "a long title is cut at 160 and a body at 800",
   longOne ? `${longOne.title.length}/${longOne.body.length}` : "?");
const empty = at("push with nothing filled in");
ok(empty && empty.kind === "info", "a notification with no kind becomes info");
ok(empty && empty.payload === "", "and no payload is stored as an empty string, not null");
const dup = at("push when one already exists");
ok(dup && !("title" in dup),
   "a duplicate returns the existing row instead of inserting a second one",
   "a supervisor re-reporting the same condition would otherwise bury everything else");

/* dismiss() returns {ok:true} and nothing else, so what it sent is
   read back out of the wire log each side's interpreter wrote. */
const dismissWire = String(at("what dismissing put on the wire"));
ok(dismissWire !== "<nothing>", "dismissing reached the database at all", dismissWire.slice(0, 60));
/* Two lines: the update, and the reload exec() does after every
   write. The update is the first. */
const dismissSent = JSON.parse(JSON.parse(dismissWire.split("\n")[0]).stdin);
const dismissSql = dismissSent.sql;
const dismissParams = dismissSent.params;
ok(dismissWire.split("\n").length === 2,
   "and the cache is reloaded straight after the write",
   "otherwise the desk shows the notification as still unread until something else happens");
ok(dismissParams.length === 3 && dismissParams[1] === "n1" && dismissParams[2] === "u1",
   "with the time, the id and the user bound as parameters",
   JSON.stringify(dismissParams));
ok(dismissSql.includes("AND user_id = ?"),
   "dismissing is scoped to the owner",
   "without it one user could dismiss another's notifications by guessing an id");
ok(dismissSql.includes("AND dismissed = 0"),
   "and it does not overwrite the time something was already dismissed at");

/* publicRow. */
const pr = (tag) => at("publicRow of " + tag);
ok(pr("a normal row").dismissed === false && pr("dismissed as a string, empty payload").dismissed === true,
   "dismissed is a boolean whether the column came back as a number or a string");
ok(pr("unparseable payload").payload === null,
   "an unparseable payload becomes null rather than throwing",
   "one corrupt row must not empty the whole notification list");
ok(pr("an empty dismissed column").dismissed === false, 'an empty column is not dismissed');
ok(pr("a non-numeric dismissed column").dismissed === false, "and neither is the word yes");
ok(pr("dismissed = 2").dismissed === true, "anything non-zero is dismissed");
ok(!("user_id" in pr("a normal row")),
   "and the row handed to the browser does not carry the user id");

fs.rmSync(jsRoot, { recursive: true, force: true });
fs.rmSync(csRoot, { recursive: true, force: true });
finish();
