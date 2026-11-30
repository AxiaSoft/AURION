/* Does native/AurionDesk.Core/Identity.cs decide exactly who the
 * JavaScript decides?
 *
 * backend/src/identity.js is the gate every account came through. A port
 * that is a shade stricter locks existing users out; a shade looser lets
 * in identities nothing downstream was written for. Neither shows up as a
 * failed build, and neither shows up in a test suite that asks about six
 * well-formed addresses.
 *
 * So this asks about several hundred strings, and most of them are nasty
 * on purpose: the lengths either side of every boundary in the regexes,
 * the reserved names in the wrong case, trailing newlines (JavaScript's $
 * does not match before one and .NET's does - a difference that is
 * invisible until somebody registers "admin\n"), the Iranian operator
 * prefixes that exist and the ones that do not, and the four spellings of
 * the same mobile number.
 *
 *   node tests/parity/identity.parity.mjs
 */
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const require = createRequire(import.meta.url);
const identity = require("../../backend/src/identity.js");
const { ok, same, die, finish } = makeJudge("identity");

requireDotnet("identity");

/* ------------------------------------------------------------- the corpus */

const corpus = [];
const add = (...xs) => { for (const x of xs) corpus.push(x); };

/* Phones: every spelling of one real number, then the boundaries. */
add("09121234567", "+989121234567", "00989121234567", "989121234567",
    "0912 123 4567", "0912-123-4567", " 09121234567 ", "0912--123--4567",
    "09121234567\n", "\t09121234567", "٠٩١٢١٢٣٤٥٦٧");           // Persian digits

/* The operator-prefix table, one inside and one outside each range. */
for (const p of ["0900", "0901", "0905", "0906", "0910", "0919", "0920",
                 "0923", "0924", "0930", "0939", "0940", "0990", "0999"]) {
  add(p + "1234567");
}
/* Lengths either side of correct. */
add("0912123456", "091212345678", "0912", "", "   ", "9121234567",
    "+98912123456", "+9891212345678", "0098912123456", "98912123456");

/* Gmail: the local-part length boundaries are 6 and 30 characters. */
for (const n of [4, 5, 6, 7, 29, 30, 31, 32]) {
  add("a".repeat(n) + "@gmail.com");
}
add("trader@gmail.com", "TRADER@GMAIL.COM", "Trader@GoogleMail.com",
    "trader@googlemail.com", "trader.name@gmail.com", "trader+tag@gmail.com",
    "trader_name@gmail.com", "trader%name@gmail.com", "trader-name@gmail.com",
    "trader..name@gmail.com", ".trader@gmail.com", "trader@.gmail.com",
    "trader.@gmail.com", "trader@gmail.com.", "trader@gmail.co",
    "trader@yahoo.com", "trader@gmail.com\n", "trader@gmail.com ",
    "tra der@gmail.com", "trader@@gmail.com", "@gmail.com", "trader@",
    "trader@gmail.com@gmail.com", "علی@gmail.com", "trader@GMAIL.com");

/* Usernames, including the reserved list in every case the UI can produce. */
for (const r of ["admin", "owner", "aurion", "root", "system", "support",
                 "operator", "null", "undefined", "login", "register",
                 "profile", "settings"]) {
  add(r, r.toUpperCase(), " " + r + " ", r + "1", "x" + r, r + "\n");
}
for (const n of [1, 2, 3, 4, 23, 24, 25]) add("a" + "b".repeat(n - 1));
add("trader_01", "Trader_01", "_trader", "1trader", "trader-01", "trader 01",
    "tráder", "trader!", "a_b_c", "__", "a__________________________b");

/* Things that are not strings as far as the caller is concerned. */
add("null", "undefined", "0", "false", "[object Object]");

const maskCases = [];
for (const kind of ["gmail", "phone"]) {
  for (const value of ["trader@gmail.com", "a@gmail.com", "ab@gmail.com",
                       "@gmail.com", "", "09121234567", "0912", "091234",
                       "0912345", "علی@gmail.com", "no-at-sign"]) {
    maskCases.push({ kind, value });
  }
}

/* ------------------------------------------------------- what JavaScript says */

const asked = {
  identity: corpus,
  username: corpus,
  login: corpus,
  identityError: corpus,
  mask: maskCases,
};

const mine = {
  identity: corpus.map((s) => identity.normalizeIdentity(s) ?? null),
  username: corpus.map((s) => identity.normalizeUsername(s) ?? null),
  login: corpus.map((s) => identity.normalizeLogin(s) ?? null),
  identityError: corpus.map((s) => identity.identityError(s) ?? null),
  mask: maskCases.map((c) => (c.kind === "phone"
    ? identity.maskPhone(c.value) : identity.maskGmail(c.value))),
};

let theirs;
try {
  theirs = askTheCSharp(asked);
} catch (e) {
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

const label = (i) => JSON.stringify(corpus[i]);
same("normalizeIdentity over " + corpus.length + " strings", mine.identity, theirs.identity, label);
same("normalizeUsername over " + corpus.length + " strings", mine.username, theirs.username, label);
same("normalizeLogin over " + corpus.length + " strings", mine.login, theirs.login, label);
same("identityError over " + corpus.length + " strings", mine.identityError, theirs.identityError, label);
same("maskGmail / maskPhone", mine.mask, theirs.mask, (i) => JSON.stringify(maskCases[i]));

/* The corpus is only worth what it contains: if it stopped covering both
   outcomes, the comparison above would pass on an empty opinion. */
const accepted = mine.login.filter(Boolean).length;
ok(accepted > 30 && accepted < corpus.length - 30,
   "the corpus still has both kinds in it",
   `${accepted} accepted, ${corpus.length - accepted} refused`);

finish();
