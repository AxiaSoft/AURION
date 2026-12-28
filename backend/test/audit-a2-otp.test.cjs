"use strict";
/* Audit pass A2 - backend/src/otp.js. Covers S-009.
 *
 * Asserts the SAFE behaviour, so a failure is a live finding. Fails on the
 * commit that recorded S-009; passes once it is fixed.
 *
 *   node backend/test/audit-a2-otp.test.cjs
 *
 * Uses a throwaway AURION_DATA_DIR - otp.json is real state and a reused
 * directory would carry attempt counts between runs and pass vacuously.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-s009-"));
fs.mkdirSync(path.join(WORK, "data"), { recursive: true });
fs.mkdirSync(path.join(WORK, "config"), { recursive: true });
fs.writeFileSync(path.join(WORK, "config", "aurion.json"), JSON.stringify({ license: { otp: {} } }));
process.env.AURION_DATA_DIR = path.join(WORK, "data");
process.env.AURION_CONFIG_DIR = path.join(WORK, "config");

const otp = require("../src/otp.js");

let ok = 0, fail = 0;
const check = (l, c, d) => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, d === undefined ? "" : d)); };

const IDENT = "victim@gmail.com";
const WRONG = (i) => String(100000 + (i % 800000));

// How much synchronous work can an unauthenticated caller buy with one
// issued code? Every wrong guess used to cost a full bcrypt comparison.
otp.issue(IDENT, "verify");
let bcrypts = 0;
const t0 = Date.now();
for (let i = 0; i < 40; i++) {
  const before = Date.now();
  otp.verify(IDENT, WRONG(i), "verify");
  if (Date.now() - before > 50) bcrypts++;   // a real bcrypt, not an early return
}
const elapsed = Date.now() - t0;

check(`S-009 one issued code cannot fund unlimited bcrypt work (${bcrypts} of 40 guesses reached bcrypt, ${elapsed} ms total)`,
      bcrypts <= 6, { bcrypts, elapsed });

check(`S-009b guessing is capped rather than merely slow (${elapsed} ms for 40 guesses)`,
      elapsed < 3000, { elapsed });

// The cap must not break the feature: a correct code still verifies, and a
// handful of wrong tries before it does not lock out a legitimate user.
const IDENT2 = "real-user@gmail.com";
let issuedCode = "";
const realRandomInt = require("crypto").randomInt;
require("crypto").randomInt = (a, b) => { const v = realRandomInt(a, b); issuedCode = String(v); return v; };
otp.issue(IDENT2, "verify");
require("crypto").randomInt = realRandomInt;

check("S-009c a correct code still verifies", otp.verify(IDENT2, issuedCode, "verify") === true, { issuedCode });

const IDENT3 = "typo-user@gmail.com";
let code3 = "";
require("crypto").randomInt = (a, b) => { const v = realRandomInt(a, b); code3 = String(v); return v; };
otp.issue(IDENT3, "verify");
require("crypto").randomInt = realRandomInt;
otp.verify(IDENT3, "000000", "verify");          // two honest typos
otp.verify(IDENT3, "000001", "verify");
check("S-009d a user who mistypes twice can still use the real code",
      otp.verify(IDENT3, code3, "verify") === true, { code3 });

// And a burned code stays burned.
const IDENT4 = "burned@gmail.com";
let code4 = "";
require("crypto").randomInt = (a, b) => { const v = realRandomInt(a, b); code4 = String(v); return v; };
otp.issue(IDENT4, "verify");
require("crypto").randomInt = realRandomInt;
for (let i = 0; i < 8; i++) otp.verify(IDENT4, WRONG(i), "verify");
check("S-009e the real code is refused after the attempt budget is spent",
      otp.verify(IDENT4, code4, "verify") === false, { code4 });

fs.rmSync(WORK, { recursive: true, force: true });
console.log(`\n${ok}/${ok + fail} passed`);
process.exit(fail ? 1 : 0);
