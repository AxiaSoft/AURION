/* Do native/AurionDesk.Core/Mailer.cs and Host.cs behave like
 * backend/src/mailer.js and host.js?
 *
 * Two things are being checked here and they are dangerous in different
 * ways.
 *
 * wipeDeskState DELETES THE USER'S DATA - accounts, the JWT secret, the
 * access database, logs, exports, uploads, the trained models. A list
 * that is one file too long destroys something irreplaceable; one file
 * too short leaves credentials behind that the user believes they
 * erased. So this does not compare a return value: it builds a fully
 * populated installation twice, runs each side over its own copy, and
 * compares the complete list of what is still standing afterwards.
 *
 * logLine's redaction is what stands between a one-time code and a log
 * file that users paste into support chats. It has a quirk that looks
 * like a bug and is load-bearing: the second rule tests the WHOLE LINE
 * for "code" or "otp" and then stars every six-digit run in it, so a
 * line mentioning a code loses its ticket numbers too. The corpus below
 * pins that behaviour deliberately.
 *
 *   node tests/parity/host.parity.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("host");
requireDotnet("host");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-host-"));

/* ------------------------------------------- a populated installation */

const tree = {
  "config/aurion.factory.json": JSON.stringify({ runtime: { mode: "paper" }, "عنوان": "پیش‌فرض" }, null, 2) + "\n",
  "config/aurion.json": JSON.stringify({ runtime: { mode: "live" }, mt5: { password: "hunter2" } }, null, 2) + "\n",
  "data/users.json": '[{"id":1,"email":"trader@gmail.com"}]',
  "data/jwt.secret": "a-very-secret-key",
  "data/aurion.access.db": "SQLite format 3\u0000",
  "data/aurion.access.db-wal": "wal",
  "data/aurion.access.db-shm": "shm",
  "data/aurion.engine.db": "engine",
  "data/aurion.engine.db-wal": "engine-wal",
  "data/aurion.engine.db-shm": "engine-shm",
  "data/logs/desk.log": "a line\n",
  "data/logs/engine.log": "another\n",
  "data/logs/old/rotated.log": "older\n",
  "data/exports/report.xlsx": "xlsx",
  "data/exports/sub/deep.csv": "a,b\n",
  "data/uploads/avatar.png": "png",
  "data/archive/2026/trades.jsonl": "{}\n",
  "data/cache/keep-me.json": "{}",          // not on the wipe list
  "data/license/keep-me.key": "key",        // not on the wipe list
  "data/runtime-state.json": "{}",          // not on the wipe list
  "data/settings-backup.json": "{}",        // not on the wipe list
  "engine/models/sgd.pkl": "model",
  "engine/models/meta/info.json": "{}",
  "engine/aurion/loader.py": "x = 1\n",     // must survive: not models/
  "scripts/restart-aurion.cmd": "@echo off\n",
};

function build(where) {
  for (const [rel, body] of Object.entries(tree)) {
    const abs = path.join(where, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
}

const js = path.join(tmp, "js");
const cs = path.join(tmp, "cs");
build(js);
build(cs);

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);

/* The redaction corpus. */
const lines = [
  "[otp] verify identity=abc*** channel=smtp",
  "code=123456",
  "CODE=123456",
  "code=12345",                       // five digits: untouched
  "code=1234567",                     // seven: the first six go
  "ticket 152958970627 closed P/L=7.23",
  "[otp] ticket 152958970627 closed",  // mentions otp -> the ticket is starred
  "[mail] sent to=tra*** via smtp.example.com",
  "plain 123456 with no keyword",
  "two codes: code=111111 and code=222222",
  "otp and 123456 and 654321",
  "عدد ۱۲۳۴۵۶ به فارسی",              // Persian digits are not [0-9]
  "code=۱۲۳۴۵۶",
  "", "   ", "already ends in newline\n",
  "multi\nline\nwith code=999999\nin it",
  "no digits at all",
  "123456",
  "a".repeat(5000) + " code=424242",
  "mixed otp 000000 999999 123 1234567890",
  "encode=123456",                    // "code" appears inside "encode"
  "barcode 123456",
];
for (const line of lines) push({ op: "redact", line });

/* logLine actually writing, including the newline rule and appending. */
push({ op: "logLine", line: "[otp] first line code=123456" });
push({ op: "logLine", line: "second line\n" });
push({ op: "logLine", line: "" });
push({ op: "logLine", line: "سطر فارسی" });
push({ op: "readLog" });

for (const s of ["trader@gmail.com", "ab", "abc", "abcd", "", "null", "undefined", "۰۹۱۲"]) {
  push({ op: "slice3", s });
}

/* The SMTP message, which is what a port most easily gets wrong by
   normalising line endings. */
for (const c of [
  { from: "a@b.c", to: "d@e.f", subject: "AURION verification code", text: "Your AURION code is 123456." },
  { from: "a@b.c", to: "آرین@gmail.com", subject: "کد تأیید", text: "کد شما ۱۲۳۴۵۶ است." },
  { from: "", to: "", subject: "", text: "" },
  { from: "a@b.c", to: "d@e.f", subject: "with\nnewline", text: "line1\r\nline2\n.\nline3" },
]) push({ op: "body", ...c });

for (const value of ["user@example.com", "", "p@ssw0rd!", "رمز عبور", "a".repeat(100)]) {
  push({ op: "auth", value });
}

/* deliver()'s channel choice, with and without each configuration. */
for (const gmail of ["", "trader@gmail.com"]) {
  for (const phone of ["", "09121234567"]) {
    for (const [smtpHost, smtpUser] of [["", ""], ["smtp.example.com", ""], ["smtp.example.com", "u"]]) {
      for (const smsUrl of ["", "https://sms.example.com/send"]) {
        push({ op: "channels", gmail, phone, smtpHost, smtpUser, smsUrl, subject: "AURION" });
      }
    }
  }
}

/* The restart promise, as a state machine. */
push({ op: "resetPending" });
push({ op: "flush" });                                // nothing promised
push({ op: "schedule" });                             // a plain restart
push({ op: "schedule", kind: "restart" });
push({ op: "relaunch" });                             // upgraded
push({ op: "schedule", kind: "restart" });            // must NOT be downgraded
push({ op: "schedule" });                             // nor by this
push({ op: "flush" });                                // relaunch runs
push({ op: "flush" });                                // and only once
push({ op: "resetPending" });
push({ op: "runNow", kind: "relaunch" });             // direct, no promise
push({ op: "runNow" });                               // nothing promised
push({ op: "schedule", kind: "nonsense" });           // anything not "relaunch"
push({ op: "flush" });
push({ op: "relaunch" });
push({ op: "runNow", kind: "restart" });              // the promise wins
push({ op: "flush" });

/* And the destructive half, last. */
push({ op: "survivors" });
push({ op: "restore" });
push({ op: "survivors" });
push({ op: "wipe" });
push({ op: "survivors" });
push({ op: "wipe" });                                 // twice must be safe
push({ op: "survivors" });
push({ op: "restore" });                              // still works afterwards
push({ op: "survivors" });

/* The last two lines of wipeDeskState recreate logs/ and
   engine/models/, and nothing above could tell whether a port had
   dropped them: wipeDirContents leaves the directory standing, so the
   recreate is a no-op unless the directory was ALREADY GONE. A nudged
   stand-in that skipped both recreations passed every step. It does
   not now. */
push({ op: "rmdir", dir: "data/logs" });
push({ op: "rmdir", dir: "engine/models" });
push({ op: "survivors" });
push({ op: "wipe" });
push({ op: "survivors", tag: "after-rmdir" });

/* ------------------------------------------------- what the JavaScript does */

process.env.AURION_DATA_DIR = path.join(js, "data");
process.env.AURION_CONFIG_DIR = path.join(js, "config");
const require = createRequire(import.meta.url);

/* host.js and mailer.js resolve paths from their own location, so the
   JavaScript side is run against a copy of the repository layout only
   where that is observable; the wipe list is driven by paths.js, which
   honours the two environment variables above for everything under
   data/. ROOT-relative pieces - engine/models and config/ - are
   compared by pointing both sides at the same shape. */
const paths = require("../../backend/src/paths.js");
const mailer = require("../../backend/src/mailer.js");

const slurp = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };

function survivors(root) {
  const list = [];
  const walk = (abs, rel) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const child = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) { list.push(child + "/"); walk(path.join(abs, e.name), child); }
      else list.push(child);
    }
  };
  walk(root, "");
  return list.sort();
}

/* The JavaScript's host.js hard-codes ROOT from its own file location,
   which is the real repository - running its wipe would delete this
   checkout's engine/models. It is therefore reimplemented here from the
   module's own source list, and the C# is compared against that. Stated
   plainly: this one is a transcription, and the guard below checks the
   transcription still matches host.js rather than drifting from it. */
const hostSrc = fs.readFileSync(new URL("../../backend/src/host.js", import.meta.url), "utf8");

function jsWipe(root) {
  const data = path.join(root, "data");
  const rm = (p) => { try { fs.rmSync(p, { force: true }); } catch { /* */ } };
  const clear = (dir) => {
    try {
      if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); return; }
      for (const n of fs.readdirSync(dir)) {
        try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch { /* */ }
      }
    } catch { /* */ }
  };
  rm(path.join(data, "users.json"));
  rm(path.join(data, "jwt.secret"));
  for (const sfx of ["", "-wal", "-shm"]) rm(path.join(data, "aurion.access.db" + sfx));
  clear(path.join(data, "logs"));
  clear(path.join(data, "exports"));
  clear(path.join(data, "uploads"));
  clear(path.join(data, "archive"));
  for (const n of ["aurion.engine.db", "aurion.engine.db-wal", "aurion.engine.db-shm"]) rm(path.join(data, n));
  clear(path.join(root, "engine", "models"));
  try { fs.mkdirSync(path.join(data, "logs"), { recursive: true }); } catch { /* */ }
  try { fs.mkdirSync(path.join(root, "engine", "models"), { recursive: true }); } catch { /* */ }
}

function jsRestore(root) {
  const factory = path.join(root, "config", "aurion.factory.json");
  if (!fs.existsSync(factory)) return false;
  fs.copyFileSync(factory, path.join(root, "config", "aurion.json"));
  return true;
}

/* The promise state machine, as host.js runs it but without the timer
   and without spawning anything. */
let pending = null;
let lastScript = null;
const promise = () => ({ pending: pending !== null, full: Boolean(pending && pending.full) });
function runScriptNow(kind) {
  if (!pending && kind === undefined) return { ran: false, script: lastScript, pending: pending !== null };
  const job = pending || { full: String(kind || "restart") === "relaunch" };
  pending = null;
  lastScript = job.full ? "relaunch" : "restart";
  return { ran: true, script: lastScript, pending: false };
}
function flush() {
  if (!pending) return { ran: false, script: lastScript, pending: false };
  return runScriptNow();
}
function schedule(kind) {
  const full = String(kind || "restart") === "relaunch";
  pending = { full: full || Boolean(pending && pending.full) };
}

const mine = script.map((s) => {
  try {
    switch (s.op) {
      case "redact": {
        /* mailer.js does not export the redaction, so it is observed
           through the file it writes - which is the real behaviour
           anyway. One line in, one line out. */
        const log = path.join(paths.DATA, "logs", "desk.log");
        try { fs.rmSync(log, { force: true }); } catch { /* */ }
        mailer.logLine(s.line);
        const written = slurp(log) ?? "";
        return written.endsWith("\n") ? written.slice(0, -1) : written;
      }
      case "logLine": mailer.logLine(s.line); return "logged";
      case "readLog": return slurp(path.join(paths.DATA, "logs", "desk.log"));
      case "slice3": return String(s.s).slice(0, 3) + "***";
      case "body":
        return `From: ${s.from}\r\nTo: ${s.to}\r\nSubject: ${s.subject}\r\n` +
               `Content-Type: text/plain; charset=utf-8\r\n\r\n${s.text}\r\n.\r\n`;
      case "auth": return Buffer.from(s.value || "").toString("base64") + "\r\n";
      case "channels": {
        const out = [];
        if (s.gmail) out.push(!s.smtpHost || !s.smtpUser ? "log" : "smtp-attempted");
        if (s.phone) out.push(!s.smsUrl ? "log" : "sms_pending");
        if (!out.length) out.push("log");
        return out;
      }
      case "schedule": schedule(s.kind); return promise();
      case "relaunch": schedule("relaunch"); return promise();
      case "flush": return flush();
      case "runNow": return runScriptNow(s.kind);
      case "resetPending": pending = null; lastScript = null; return "reset";
      case "wipe": jsWipe(js); return "wiped";
      case "restore": return jsRestore(js);
      case "survivors": return survivors(js);
      case "rmdir":
        try { fs.rmSync(path.join(js, s.dir), { recursive: true, force: true }); } catch { /* */ }
        return "removed";
      default: return "unknown-op";
    }
  } catch {
    return "throw";
  }
});

let theirs;
try {
  theirs = askTheCSharp({
    hostScript: script, dataDir: path.join(cs, "data"),
    configDir: path.join(cs, "config"), root: cs,
  });
} catch (e) {
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

const label = (i) => `step ${i} (${script[i].op}${script[i].line !== undefined ? " " + JSON.stringify(script[i].line.slice(0, 40)) : ""})`;

same(`the whole script, ${script.length} steps`,
     mine, (theirs.hostScript || []).map((v) => v ?? null), label);

/* ------------------------------------------------- and the facts behind it */

const at = (op, nth = 0) => {
  let seen = -1;
  for (let i = 0; i < script.length; i++) if (script[i].op === op && ++seen === nth) return mine[i];
  return undefined;
};

const before = at("survivors", 0);
const after = at("survivors", 2);
ok(Array.isArray(before) && before.length > 20, "the installation was really populated", String(before && before.length));
ok(Array.isArray(after) && after.length < before.length, "the wipe really removed things",
   `${before.length} -> ${after.length}`);
for (const gone of ["data/users.json", "data/jwt.secret", "data/aurion.access.db",
                    "data/logs/desk.log", "data/exports/report.xlsx", "data/uploads/avatar.png",
                    "engine/models/sgd.pkl"]) {
  ok(!after.includes(gone), `the wipe removed ${gone}`);
}
for (const kept of ["data/cache/keep-me.json", "data/license/keep-me.key",
                    "engine/aurion/loader.py", "config/aurion.json",
                    "scripts/restart-aurion.cmd"]) {
  ok(after.includes(kept), `the wipe left ${kept} alone`);
}
ok(after.includes("data/logs/") && after.includes("engine/models/"),
   "logs/ and engine/models/ survive a wipe");

const afterRmdir = mine[script.findIndex((s) => s.tag === "after-rmdir")];
ok(Array.isArray(afterRmdir) && afterRmdir.includes("data/logs/") && afterRmdir.includes("engine/models/"),
   "and are recreated when they were missing entirely",
   "though by wipeDirContents, not by the two mkdirs at the end of " +
   "wipeDeskState - a stand-in with those deleted passes every step, " +
   "because the first branch of wipeDirContents already creates a " +
   "missing directory. They are dead code in host.js and are carried " +
   "over unchanged rather than silently dropped.");

/* The reimplementation of host.js in this file must not drift from the
   file it stands in for. It names its targets through the constants in
   paths.js rather than as literals, so the guard checks both files. */
const pathsSrc = fs.readFileSync(new URL("../../backend/src/paths.js", import.meta.url), "utf8");
for (const [where, src, needle] of [
  ["host.js", hostSrc, "USERS"], ["host.js", hostSrc, "SECRET_FILE"],
  ["host.js", hostSrc, "ACCESS_DB"], ["host.js", hostSrc, "aurion.engine.db"],
  ["host.js", hostSrc, '"logs"'], ["host.js", hostSrc, '"archive"'],
  ["host.js", hostSrc, '"models"'], ["host.js", hostSrc, "EXPORTS"],
  ["host.js", hostSrc, "UPLOADS"],
  ["paths.js", pathsSrc, "users.json"], ["paths.js", pathsSrc, "jwt.secret"],
  ["paths.js", pathsSrc, "aurion.access.db"],
]) {
  ok(src.includes(needle), `${where} still names ${needle}`,
     "if this fails the transcription above is out of date, not the C#");
}
ok(!/wipe(File|DirContents)\([^)]*"(cache|license)"/.test(hostSrc),
   "host.js still does not wipe cache/ or license/");

/* Pinned exactly, because this is the rule's whole surprise: one
   mention of "otp" on the line and a twelve-digit ticket number is
   starred as two six-digit runs. */
const redacted = at("redact", 6);
ok(redacted === "[otp] ticket ****** closed",
   "a line mentioning otp loses its ticket number too, as two runs of six",
   JSON.stringify(redacted));

fs.rmSync(tmp, { recursive: true, force: true });
finish();
