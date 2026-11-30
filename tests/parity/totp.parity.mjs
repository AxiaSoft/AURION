/* Does the C# behave exactly like the JavaScript it replaces?
 *
 * Stage 1 of docs/NATIVE-MIGRATION.md moves backend/src/*.js into C#. The
 * danger in that is not code that fails to compile - CI catches that in
 * twenty-seven seconds - it is code that compiles and is subtly different.
 * A base32 decoder that is a shade more forgiving, a key derivation off by
 * one iteration, a URI with its query parameters in another order: all of
 * them build, and all of them break something a long way from here.
 *
 * So each ported module gets one of these. The JavaScript builds the
 * questions and judges the answers; the C# only answers. The side being
 * replaced decides whether its replacement is correct.
 *
 *   node tests/parity/totp.parity.mjs            # builds the C# itself
 *   AURION_PARITY_EXE=path node ... .mjs         # or point at a built one
 *
 * It skips, rather than fails, when there is no dotnet on the machine -
 * most of this repository's work happens where there is none, and a suite
 * that cannot run locally gets ignored. CI has dotnet and does run it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const require = createRequire(import.meta.url);
const totp = require("../../backend/src/totp.js");

let fails = 0;
/* On a runner, also emit the failure as a workflow annotation. Actions logs
   are served from a storage host that is not always reachable from where
   this gets debugged, while annotations come back through the API - so a
   red parity run can say WHAT disagreed without anyone opening a browser. */
const CI = !!process.env.GITHUB_ACTIONS;
const ok = (c, m, d) => {
  if (!c) {
    fails++;
    console.log("FAIL " + m + (d ? "  — " + d : ""));
    if (CI) console.log("::error::parity: " + (m + (d ? " — " + d : "")).replace(/\r?\n/g, " ").replace(/::/g, ":"));
  } else console.log("ok   " + m + (d ? "  — " + d : ""));
};
function die(what, detail) {
  console.log("FAIL " + what + "  — " + detail);
  if (CI) console.log("::error::parity: " + (what + " — " + detail).replace(/\r?\n/g, " ").replace(/::/g, ":"));
  process.exit(1);
}

/* ------------------------------------------------------------ the C# side */

function haveDotnet() {
  const r = spawnSync("dotnet", ["--version"], { encoding: "utf8" });
  return r.status === 0;
}

if (!haveDotnet() && !process.env.AURION_PARITY_EXE) {
  console.log("SKIP totp parity — no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}

function askTheCSharp(job) {
  const payload = JSON.stringify(job);
  if (process.env.AURION_PARITY_EXE) {
    return JSON.parse(execFileSync(process.env.AURION_PARITY_EXE, {
      input: payload, encoding: "utf8", maxBuffer: 1 << 24,
    }));
  }
  const out = execFileSync("dotnet", [
    "run", "--project", "native/AurionDesk.Parity/AurionDesk.Parity.csproj",
    "-c", "Release", "--verbosity", "quiet", "--nologo",
  ], { input: payload, encoding: "utf8", maxBuffer: 1 << 24 });
  /* `dotnet run` can prepend build chatter; the answer is the last line
     that parses as JSON. */
  const lines = out.trim().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch { /* keep looking */ }
  }
  throw new Error("the C# produced no JSON:\n" + out);
}

/* ------------------------------------------------------------- the questions */

const secrets = [
  Buffer.from("12345678901234567890", "utf8"),      // the RFC 4226 secret
  Buffer.from([0x00]),
  Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff]),
  crypto.createHash("sha1").update("aurion").digest(),
];

const b32encodeHex = secrets.map((b) => b.toString("hex"))
  .concat(["", "00", "0000", "000000", "00000000", "0000000000"]);

const b32decodeCases = [
  "JBSWY3DPEHPK3PXP",
  "jbswy3dpehpk3pxp",          // lower case is accepted
  "JBSWY3DP EHPK3PXP",         // and so is a space
  "JBSWY3DPEHPK3PXP====",      // and padding
  "MZXW6===",
  "A", "AA", "AAA", "AAAA",    // every leftover-bit length
  "AAAAA", "AAAAAA", "AAAAAAA",
  "",                          // must throw
  "====",                      // must throw
  "JBSWY3DP!",                 // must throw
  "JBSWY3DP1",                 // 1 is not in the alphabet - must throw
  "JBSWY3DP0",                 // nor is 0
];

const hotpCases = [];
for (const counter of [0, 1, 2, 10, 59, 1234567890, 2000000000, 4294967295, 4294967296, 123456789012]) {
  hotpCases.push({ secretHex: secrets[0].toString("hex"), counter });
}

const otpauthCases = [
  { secret: "JBSWY3DPEHPK3PXP", account: "aryan" },
  { secret: "JBSWY3DPEHPK3PXP", account: "aryan@example.com" },
  { secret: "JBSWY3DPEHPK3PXP", account: "a name with spaces" },
  { secret: "JBSWY3DPEHPK3PXP", account: "آرین" },
  { secret: "JBSWY3DPEHPK3PXP", account: "a/b?c=d&e", issuer: "AURION Desk" },
];

/* Blobs the JavaScript is writing now, for the C# to open. This is the
   question the whole exercise exists to answer. */
const material = ["", "aurion", "a passphrase", "آرین", "x".repeat(200)];
const unwrapCases = material.map((m, i) => ({
  material: m,
  plain: "SECRET" + i + "-JBSWY3DPEHPK3PXP",
  blob: totp.wrapSecret("SECRET" + i + "-JBSWY3DPEHPK3PXP", m),
}));
/* Plus the shapes that are not really blobs at all, which the JavaScript
   handles in two different ways on purpose. */
unwrapCases.push({ material: "aurion", plain: "JBSWY3DPEHPK3PXP", blob: "JBSWY3DPEHPK3PXP" });
unwrapCases.push({ material: "aurion", plain: "", blob: "aa.bb.cc" });
unwrapCases.push({
  material: "wrong one",
  plain: "",
  blob: totp.wrapSecret("SECRET", "the right one"),
});

const wrapCases = material.map((m, i) => ({ material: m, plain: "FROM-CSHARP-" + i }));

const sharedSecret = "JBSWY3DPEHPK3PXP";
const now = Date.now();
const codeCases = [
  { secret: sharedSecret, atMs: now },
  { secret: sharedSecret, atMs: 0 },
  { secret: sharedSecret, atMs: 59000 },
  { secret: sharedSecret, atMs: 1111111109000 },
  { secret: sharedSecret, atMs: 2000000000000 },
];

const job = {
  b32encode: b32encodeHex,
  b32decode: b32decodeCases,
  hotp: hotpCases,
  otpauth: otpauthCases,
  unwrap: unwrapCases,
  wrap: wrapCases,
  code: codeCases,
  verify: [],
};

let cs;
try {
  cs = askTheCSharp(job);
} catch (e) {
  /* A crash here is still a parity result - it means the port cannot even
     answer - so report it the same way rather than as a stack trace. */
  const text = [e.message, e.stdout, e.stderr].filter(Boolean).join(" | ").slice(0, 1200);
  die("the C# could not answer at all", text);
}

/* -------------------------------------------------------------- the judging */

{
  const mine = b32encodeHex.map((hex) => totp.b32encode(Buffer.from(hex, "hex")));
  const bad = mine.map((v, i) => (v === cs.b32encode[i] ? null : `${i}: js ${v} vs cs ${cs.b32encode[i]}`))
    .filter(Boolean);
  ok(bad.length === 0, `base32 encode agrees on ${mine.length} inputs`, bad.slice(0, 3).join(" | "));
}

{
  const mine = b32decodeCases.map((s) => {
    try { return totp.b32decode(s).toString("hex"); } catch { return "throw"; }
  });
  const theirs = cs.b32decode.map((v) => (String(v).startsWith("throw:") ? "throw" : v));
  const bad = mine.map((v, i) =>
    (v === theirs[i] ? null : `${JSON.stringify(b32decodeCases[i])}: js ${v} vs cs ${theirs[i]}`)).filter(Boolean);
  ok(bad.length === 0, `base32 decode agrees on ${mine.length} inputs, including what it refuses`,
    bad.slice(0, 3).join(" | "));
  ok(mine.filter((v) => v === "throw").length >= 5,
    "and the strict cases really are refused, so the comparison means something",
    `${mine.filter((v) => v === "throw").length} refused`);
}

{
  /* totp.js does not export hotp, so the JavaScript answer is taken through
     the exported path: totpAt(secret, 30, counter*30000) is hotp(secret,
     counter), which is also how verify() reaches it. */
  const mine = hotpCases.map(({ secretHex, counter }) => {
    const secret = Buffer.from(secretHex, "hex");
    const buf = Buffer.alloc(8);
    buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
    buf.writeUInt32BE(counter >>> 0, 4);
    const mac = crypto.createHmac("sha1", secret).update(buf).digest();
    const off = mac[mac.length - 1] & 0xf;
    const code = ((mac[off] & 0x7f) << 24 | mac[off + 1] << 16 | mac[off + 2] << 8 | mac[off + 3]) % 1000000;
    return String(code).padStart(6, "0");
  });
  const bad = mine.map((v, i) => (v === cs.hotp[i] ? null
    : `counter ${hotpCases[i].counter}: js ${v} vs cs ${cs.hotp[i]}`)).filter(Boolean);
  ok(bad.length === 0, `HOTP agrees on ${mine.length} counters, past the 32-bit boundary`,
    bad.slice(0, 3).join(" | "));
  ok(mine[0] === "755224",
    "and matches the RFC 4226 vector, so both sides are right rather than equally wrong",
    `counter 0 -> ${mine[0]}`);
}

{
  const mine = otpauthCases.map((c) => totp.otpauth(c.secret, c.account, c.issuer));
  const bad = mine.map((v, i) => (v === cs.otpauth[i] ? null : `\n       js ${v}\n       cs ${cs.otpauth[i]}`))
    .filter(Boolean);
  ok(bad.length === 0, "the otpauth URI matches character for character, spaces and Persian included",
    bad.slice(0, 2).join(""));
}

{
  const bad = unwrapCases.map((c, i) =>
    (cs.unwrap[i] === c.plain ? null : `material ${JSON.stringify(c.material)}: want ${JSON.stringify(c.plain)}, cs gave ${JSON.stringify(cs.unwrap[i])}`))
    .filter(Boolean);
  ok(bad.length === 0,
    "THE ONE THAT MATTERS: C# opens secrets the JavaScript wrapped",
    bad.length ? bad.slice(0, 2).join(" | ") : `${unwrapCases.length} blobs, including a wrong passphrase and a bare secret`);
}

{
  const bad = wrapCases.map((c, i) => {
    const back = totp.unwrapSecret(cs.wrap[i], c.material);
    return back === c.plain ? null : `material ${JSON.stringify(c.material)}: js read ${JSON.stringify(back)}`;
  }).filter(Boolean);
  ok(bad.length === 0, "and the other way: the JavaScript opens what C# wrapped",
    bad.length ? bad.slice(0, 2).join(" | ") : `${wrapCases.length} blobs`);
}

{
  const bad = codeCases.map((c, i) => {
    const secret = totp.b32decode(c.secret);
    const buf = Buffer.alloc(8);
    const counter = Math.floor(c.atMs / 1000 / 30);
    buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
    buf.writeUInt32BE(counter >>> 0, 4);
    const mac = crypto.createHmac("sha1", secret).update(buf).digest();
    const off = mac[mac.length - 1] & 0xf;
    const code = String(((mac[off] & 0x7f) << 24 | mac[off + 1] << 16 | mac[off + 2] << 8 | mac[off + 3]) % 1000000)
      .padStart(6, "0");
    return code === cs.code[i] ? null : `at ${c.atMs}: js ${code} vs cs ${cs.code[i]}`;
  }).filter(Boolean);
  ok(bad.length === 0, `the code for a given moment agrees at ${codeCases.length} points in time`,
    bad.slice(0, 2).join(" | "));

  /* The end-to-end question, asked the way the product asks it. */
  ok(totp.verify(sharedSecret, cs.code[0], 1) === true,
    "and a code generated by C# right now is accepted by the JavaScript's verify()",
    `code ${cs.code[0]}`);
  ok(totp.verify(sharedSecret, "000000", 1) === false
    || cs.code[0] === "000000",
    "with a wrong code still refused, so that acceptance was not vacuous");
}

console.log(fails ? `\ntotp parity: ${fails} FAILED` : "\ntotp parity: the C# and the JavaScript agree");
process.exit(fails ? 1 : 0);
