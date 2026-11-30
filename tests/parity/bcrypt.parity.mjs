/* Is the C# bcrypt the same bcrypt?
 *
 * This one is different from the other parity checks, and the difference
 * matters. Everywhere else the question is "does the port make the same
 * decision". Here the question is "does the port produce the same bytes",
 * because there are AURION installations in the field whose users.json and
 * otp.json already hold bcryptjs hashes. A port that is merely a correct
 * bcrypt - and bcryptjs is not quite a correct bcrypt - locks every one of
 * those users out at upgrade, silently, with no error anyone can read.
 *
 * So it is checked in BOTH directions, which is the only check worth
 * anything for a KDF:
 *
 *   * every hash the C# produces is verified by bcryptjs;
 *   * every hash bcryptjs produces is verified by the C#;
 *   * and the hash strings themselves are compared character for
 *     character, because "it verifies" would still pass if both sides
 *     were wrong in the same place, and because the stored string is
 *     what actually has to match.
 *
 * The nasty cases are deliberate, and one of them corrected a belief I
 * held while writing the port. _streamtoword cycles the key with a
 * modulo, which looks at first like bcryptjs not truncating at 72 bytes -
 * but the schedule only ever draws 18 words, which is exactly 72 bytes,
 * so the modulo only matters for keys SHORTER than that. Measured:
 *
 *     "a" x 71  ->  ...MCu.k1vM/ywQwiONaEn3oEMlZoCVBd6
 *     "a" x 72  ->  ...BzzIgyKkz7xMWYSzkIjUSnxEQFQ0WNe
 *     "a" x 73  ->  ...BzzIgyKkz7xMWYSzkIjUSnxEQFQ0WNe   (the same)
 *     "a" x 200 ->  ...BzzIgyKkz7xMWYSzkIjUSnxEQFQ0WNe   (the same)
 *
 * So everything past byte 72 is ignored, and a 200-character passphrase
 * is no stronger than its first 72 bytes. That is a real and unwelcome
 * property of bcrypt, it is inherited rather than introduced, and the
 * assertion below pins it in the direction that is TRUE rather than the
 * direction I assumed - because an assertion written from an assumption
 * is worth less than no assertion at all. 71 must differ from 72; 72, 73
 * and 200 must agree.
 *
 * Costs are mostly 4. That is not laziness about strength - the cost the
 * desk actually uses is 12, and two vectors run at 12 to prove the cost is
 * carried through - it is that doubling the cost doubles the time, and a
 * check that takes four minutes is a check somebody turns off.
 */
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

/* Resolved from the backend, which is where the dependency actually
   lives - the reference implementation has to be the exact copy the
   desk runs, not whatever a hoisted install happens to provide. */
const require = createRequire(new URL("../../backend/package.json", import.meta.url));
let bcrypt;
try {
  bcrypt = require("bcryptjs");
} catch {
  console.log("FAIL bcrypt parity — bcryptjs is not installed.");
  console.log("     Run `npm install` in backend/. This check cannot be run without the");
  console.log("     library it exists to compare against, and skipping it would be worse");
  console.log("     than failing: the whole point is the hashes already in the field.");
  process.exit(1);
}

const { ok, same, die, finish } = makeJudge("bcrypt");

/* Progress markers. This harness once died inside V8 - "Fatal
   JavaScript invalid size error" - with no verdict and no annotation,
   and the job's logs cannot be downloaded. A marker before each phase
   is the difference between "something failed" and a line number. */
const mark = (what) => console.log("... " + what);
requireDotnet("bcrypt");

/* ------------------------------------------------------------- the inputs */

const passwords = [
  "",                                  // empty: legal, and a real edge
  "a",
  "password",
  "correct horse battery staple",
  "908173",                            // the magic number
  "123456",
  " leading and trailing  ",
  "\ttab\tseparated\t",
  "line\nbreak",
  "quote\"and'apostrophe",
  "back\\slash",
  "%s%d%n",                            // format strings, in case anything printf's
  "../../etc/passwd",
  "<script>alert(1)</script>",
  "آرین",                              // Persian
  "رمز عبور فارسی با فاصله",
  "۱۲۳۴۵۶",                            // Persian digits - not ASCII digits
  "Ünïcödé",
  "中文密码",
  "🔐🔑",                              // outside the BMP: surrogate pairs
  "e\u0301",                           // combining accent
  "é",                                 // the same letter, precomposed - must NOT match the above
  "\u0000",                            // a lone NUL
  "before\u0000after",                 // an embedded NUL: bcrypt's classic truncation trap
  "\uFEFFbom",
  "a".repeat(71),
  "a".repeat(72),
  "a".repeat(73),                      // past where a strict implementation stops
  "a".repeat(200),
  "آ".repeat(40),                      // 80 UTF-8 bytes from 40 characters
];

/* Salts, built from the alphabet rather than randomly, so a failure is
   reproducible. bcrypt's base64 is its own: "./A-Za-z0-9". */
const alphabet = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const saltBody = (seed) => {
  let s = "";
  for (let i = 0; i < 22; i++) s += alphabet[(seed * 7 + i * 13 + (i % 5) * 31) % 64];
  return s;
};

const salts = [];
for (let cost = 4; cost <= 6; cost++) {
  for (let seed = 0; seed < 3; seed++) {
    salts.push(`$2a$${String(cost).padStart(2, "0")}$${saltBody(seed)}`);
  }
}
/* Both revisions. $2a$ and $2b$ hash identically in bcryptjs but must be
   echoed back in the prefix they arrived with; $2$ is the ancient one that
   does not append the NUL, which changes the digest, not just the label. */
salts.push("$2b$04$" + saltBody(9));
salts.push("$2y$04$" + saltBody(9));
salts.push("$2$04$" + saltBody(9));
/* All zeros and all highest - the ends of the salt space. */
salts.push("$2a$04$" + ".".repeat(22));
salts.push("$2a$04$" + "9".repeat(22));

/* Steps are found by explicit tag, never by counting occurrences of an
   op. Counting has produced a silently-vacuous assertion in this suite
   before: at() returned -1, both sides compared undefined to undefined,
   and the check passed while testing nothing. */
mark("building the script");
const script = [];
const note = [];
const push = (step, tag) => { script.push(step); note.push(tag); };
const at = (tag) => {
  const i = note.indexOf(tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

/* 1. The same password and salt on both sides must give the same string. */
let n = 0;
for (const password of passwords) {
  for (const salt of salts.slice(0, 6)) {
    push({ op: "hash", password, salt, good: true }, `hash #${n++}`);
  }
}

/* The ones individual assertions below need to find again, each on the
   same salt so the only thing that varies is the password. */
const probeSalt = salts[0];
const probes = {
  "71 bytes": "a".repeat(71),
  "72 bytes": "a".repeat(72),
  "73 bytes": "a".repeat(73),
  "200 bytes": "a".repeat(200),
  "plain": "password",
  "embedded NUL": "before\u0000after",
  "combining": "e\u0301",
  "precomposed": "\u00e9",
};
for (const [tag, password] of Object.entries(probes)) {
  push({ op: "hash", password, salt: probeSalt, good: true }, `probe ${tag}`);
}
/* Every salt shape, against a couple of passwords. */
for (const salt of salts) {
  for (const password of ["password", "آرین"]) {
    push({ op: "hash", password, salt, good: true }, `salt ${salt} / ${password}`);
  }
}
/* The real cost, twice, because a cost that is read but not applied would
   pass every cost-4 vector above. */
push({ op: "hash", password: "908173", salt: "$2a$12$" + saltBody(1), good: true }, "cost 12");
push({ op: "hash", password: "آرین", salt: "$2a$12$" + saltBody(2), good: true }, "cost 12 persian");

/* 2. Malformed salts. Both sides must refuse the same ones - a port that
      accepted a salt the original rejected would write a hash nothing
      else can read. */
const badSalts = [
  "", "$", "$2", "$2a", "$2a$", "$2a$04", "$2a$04$", "$1a$04$" + saltBody(0),
  "$3a$04$" + saltBody(0), "$2x$04$" + saltBody(0), "$2a$xx$" + saltBody(0),
  "$2a$03$" + saltBody(0),          // below the minimum cost
  "$2a$32$" + saltBody(0),          // above the maximum
  "$2a$04$short", "$2a$04$" + "A".repeat(50),
  "$2a$4$" + saltBody(0),           // unpadded cost
  "not a salt at all",
];
for (const salt of badSalts) push({ op: "hash", password: "password", salt }, `bad salt ${JSON.stringify(salt)}`);

/* 3. Verification, both ways round. The JavaScript hashes are computed
      here and handed to the C# to check; the C# hashes come back and are
      checked here. */
mark("hashing the reference vectors in bcryptjs");
const jsHashes = [];
for (const password of passwords) {
  const salt = salts[passwords.indexOf(password) % 6];
  const hash = bcrypt.hashSync(password, salt);
  jsHashes.push({ password, hash });
  push({ op: "verify", password, hash }, `C# verifies a bcryptjs hash of ${JSON.stringify(password).slice(0, 20)}`);
  /* And must reject a near miss. */
  push({ op: "verify", password: password + "x", hash }, "wrong password");
  push({ op: "verify", password: password.slice(0, -1), hash }, "truncated password");
}

/* 4. Corrupt and hostile hashes. A broken record in users.json is a failed
      login, not a crash in the login path - and definitely not a pass. */
const badHashes = [
  null, "", "x", "$2a$04$", "$2a$04$tooshort",
  jsHashes[1].hash.slice(0, 59),                       // a character short
  jsHashes[1].hash + "x",                              // a character long
  jsHashes[1].hash.slice(0, 29) + "A".repeat(31),      // right shape, wrong digest
  "$2a$99$" + saltBody(0) + "A".repeat(31),            // impossible cost
  "$2a$04$" + "!".repeat(22) + "A".repeat(31),         // characters outside the alphabet
];
for (const hash of badHashes) push({ op: "verify", password: "password", hash }, `bad hash ${JSON.stringify(hash)}`);
for (const hash of badHashes) push({ op: "rounds", hash }, `rounds of ${JSON.stringify(hash)}`);
for (const { hash } of jsHashes.slice(0, 5)) push({ op: "rounds", hash }, "rounds of a good hash");

/* 5. Fresh salts. Random, so judged by shape and by never repeating. */
for (let i = 0; i < 12; i++) push({ op: "gensalt", rounds: 4 + (i % 10) }, "gensalt");

/* ------------------------------------------------------------- both sides */

mark("computing the JavaScript answers");
const mine = script.map((s) => {
  try {
    switch (s.op) {
      case "hash": return bcrypt.hashSync(s.password, s.salt);
      case "verify":
        if (s.password == null || s.hash == null) return false;
        /* bcryptjs throws on a malformed hash where the C# returns false.
           Both refuse the login; the harness compares the decision, which
           is what the caller acts on. */
        try { return bcrypt.compareSync(s.password, s.hash); } catch { return false; }
      case "rounds":
        if (!s.hash) return -1;
        try { return bcrypt.getRounds(s.hash); } catch { return -1; }
      case "gensalt": return "random";
      default: return "unknown-op";
    }
  } catch {
    return "throw";
  }
});

mark("asking the C#");
let theirs;
try {
  theirs = askTheCSharp({ bcryptScript: script });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}

mark("comparing");
const answers = theirs.bcryptScript || [];

/* gensalt is random on both sides and cannot be compared by value. */
const blank = (v, i) => (script[i].op === "gensalt" ? "random" : v);
same("the whole script, " + script.length + " steps",
     mine.map(blank), answers.map(blank), (i) => `step ${i} (${note[i]})`);

/* ------------------------------- the checks that compare bytes, not words */

/* Every hash the C# produced, verified by the library it is replacing.
   This is the one that matters: it is the upgrade path. */
mark("cross-verifying");
let crossChecked = 0;
let crossFailed = 0;
for (let i = 0; i < script.length; i++) {
  if (script[i].op !== "hash" || !script[i].good) continue;
  const produced = answers[i];
  /* bcryptjs's own compareSync requires exactly 60 characters, so it
     cannot verify the hashes IT PRODUCES for the ancient $2$ revision,
     which are 59. Those are still compared character for character by
     the script above; they just cannot be cross-checked by the library.
     Excluding them here is a limitation of the reference, not a gap in
     the port. */
  if (typeof produced !== "string" || produced.length !== 60) continue;
  crossChecked++;
  if (!bcrypt.compareSync(script[i].password, produced)) {
    crossFailed++;
    ok(false, "bcryptjs could not verify a hash the C# produced",
       `${JSON.stringify(script[i].password).slice(0, 30)} -> ${produced}`);
  }
}
ok(crossFailed === 0,
   "bcryptjs verifies every hash the C# produced",
   `${crossChecked} hashes, including the empty password, embedded NULs and 200 bytes`);

/* And the other direction, which the script already asked for. */
let backFailed = 0;
for (let i = 0; i < script.length; i++) {
  if (script[i].op !== "verify") continue;
  if (!note[i].startsWith("C# verifies a bcryptjs hash")) continue;
  if (answers[i] !== true) { backFailed++; ok(false, "the C# rejected a valid bcryptjs hash", note[i]); }
}
ok(backFailed === 0,
   "the C# verifies every hash bcryptjs produced",
   `${jsHashes.length} hashes written by the library already in the field`);

/* A wrong password must never pass. Stated separately from the comparison
   above, because "both sides agreed" would be satisfied by both sides
   saying true. */
let falseAccepts = 0;
for (let i = 0; i < script.length; i++) {
  if (note[i] !== "wrong password" && note[i] !== "truncated password") continue;
  /* The question is one-sided on purpose: a false ACCEPT by the port is
     the dangerous direction. Where both sides accept, they are right to -
     truncating the one-character password "a" gives "", and the empty
     password is a password. */
  if (answers[i] === true && mine[i] !== true) falseAccepts++;
}
ok(falseAccepts === 0, "no wrong password is ever accepted",
   "every near miss - one character added, one removed - is refused by both sides");

/* The 72-byte line, pinned in both directions. Byte 72 must still count -
   a port that stopped at 71, or at 56, would weaken every long password
   in the field - and byte 73 must not, because bcryptjs ignores it and a
   port that did read it would fail to verify hashes already on disk. */
const [h71, h72, h73, h200] = ["71 bytes", "72 bytes", "73 bytes", "200 bytes"]
  .map((t) => answers[at("probe " + t)]);
ok(typeof h71 === "string" && h71 !== h72,
   "byte 72 of a password still counts", "71 bytes and 72 bytes hash differently");
ok(h72 === h73 && h73 === h200,
   "and nothing past byte 72 does - bcrypt's own limit, inherited not introduced",
   "72, 73 and 200 bytes give one hash, so a long passphrase is worth its first 72 bytes");

/* The embedded NUL: "before\0after" must not hash as "before". */
ok(answers[at("probe embedded NUL")] !== answers[at("probe plain")] &&
   typeof answers[at("probe embedded NUL")] === "string",
   "an embedded NUL does not truncate the password", "the classic bcrypt trap");

/* Combining vs precomposed: two ways of writing e-acute are different
   passwords, and normalising them would be a security change. */
ok(answers[at("probe combining")] !== answers[at("probe precomposed")] &&
   typeof answers[at("probe combining")] === "string",
   "no Unicode normalisation happens on the way in",
   "e + combining acute and precomposed e-acute stay different passwords");

/* $2$ omits the trailing NUL, which changes the digest and not only the
   label - so it must not equal the $2a$ hash of the same password. */
const twoPlain = answers[at(`salt $2$04$${saltBody(9)} / password`)];
const twoA = answers[at(`salt $2b$04$${saltBody(9)} / password`)];
ok(typeof twoPlain === "string" && twoPlain.startsWith("$2$"),
   "the $2$ revision is echoed back as $2$", String(twoPlain).slice(0, 10));
ok(twoPlain !== twoA, "the $2$ revision really is a different digest, not a different label",
   "it is the revision that does not append the NUL");

/* Fresh salts: the right shape, the asked-for cost, and never the same twice. */
const freshIdx = script.map((s, i) => (s.op === "gensalt" ? i : -1)).filter((i) => i >= 0);
const fresh = freshIdx.map((i) => answers[i]);
const shaped = fresh.every((s, k) =>
  typeof s === "string" && s.length === 29 &&
  s.startsWith("$2a$" + String(script[freshIdx[k]].rounds).padStart(2, "0") + "$") &&
  [...s.slice(7)].every((ch) => alphabet.includes(ch)));
ok(shaped, "a fresh salt has bcrypt's shape and the cost that was asked for",
   `${fresh.length} salts, 29 characters, alphabet "./A-Za-z0-9"`);
ok(new Set(fresh.map((s) => s.slice(7))).size === fresh.length,
   "fresh salts are not repeated",
   "a salt generator that returns a constant would pass every other check here");
/* And bcryptjs must be able to hash with a salt the C# generated. */
let usable = 0;
for (const s of fresh) {
  try { if (bcrypt.hashSync("password", s).startsWith(s)) usable++; } catch { /* counted by the miss */ }
}
ok(usable === fresh.length, "bcryptjs can hash with a salt the C# generated",
   `${usable}/${fresh.length}`);

finish();
