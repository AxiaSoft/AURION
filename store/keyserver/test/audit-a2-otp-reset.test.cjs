"use strict";
/* Audit pass A2 - keyserver OTP attempt cap. Covers S-012.
 *
 * Asserts the SAFE behaviour against a RUNNING keyserver, so a failure is a
 * live finding. Fails on the commit that recorded S-012; passes once fixed.
 *
 *   cd store/keyserver && npm install
 *   PORT=7711 DEV_OTP_FALLBACK=1 KEYSERVER_TRUSTED_PROXIES=127.0.0.1,::1 \
 *     DATA_DIR=./data-test node src/index.js
 *   node test/audit-a2-otp-reset.test.cjs
 *
 * Use a THROWAWAY DATA_DIR: users and OTP rows persist, and a reused store
 * makes the identity_taken path fire instead of the one under test. The
 * rate-limit buckets live in memory too, so restart between runs.
 *
 * DEV_OTP_FALLBACK=1 hands the harness the real code, which is how it can
 * check that an honest user still gets through after the attacker's run.
 * X-Forwarded-For stands in for a distributed attacker; the server honours
 * it only from a trusted proxy, which is why the env var above is set.
 */
const http = require("http");

const BASE = process.env.BASE || "http://127.0.0.1:7711";
let ok = 0, fail = 0;
const check = (l, c, d) => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, d === undefined ? "" : d)); };

function req(method, p, body, headers = {}) {
  return new Promise((res, rej) => {
    const d = body ? Buffer.from(JSON.stringify(body)) : null;
    const h = { ...headers };
    if (d) { h["content-type"] = "application/json"; h["content-length"] = d.length; }
    const r = http.request(BASE + p, { method, headers: h }, (s) => {
      let b = ""; s.on("data", (c) => (b += c));
      s.on("end", () => res({ status: s.statusCode, body: b }));
    });
    r.on("error", rej); if (d) r.write(d); r.end();
  });
}
const j = (r) => { try { return JSON.parse(r.body); } catch { return {}; } };
const FA = "۰۱۲۳۴۵۶۷۸۹";

async function captcha(ip) {
  const c = j(await req("GET", "/api/captcha", null, { "x-forwarded-for": ip }));
  const q = String(c.question || "").replace(/[۰-۹]/g, (ch) => String(FA.indexOf(ch)));
  const m = q.match(/(\d+)\s*\+\s*(\d+)/);
  if (!m) throw new Error("could not read the captcha question: " + c.question);
  return { captcha_id: c.id, captcha_answer: Number(m[1]) + Number(m[2]) };
}

(async () => {
  const ident = "0912" + String(Math.floor(Math.random() * 9e6) + 1e6).slice(0, 7);
  const reg = j(await req("POST", "/api/auth/register",
    { identity: ident, password: "victim-pass-1", ...(await captcha("9.9.9.9")) }, { "x-forwarded-for": "9.9.9.9" }));
  if (!reg.ok || !reg.dev_code) { console.error("register failed (DEV_OTP_FALLBACK=1?):", JSON.stringify(reg)); process.exit(2); }
  await req("POST", "/api/auth/verify", { identity: ident, code: reg.dev_code }, { "x-forwarded-for": "9.9.9.9" });

  // --- the attack: a fresh reset code, then guesses from many sources
  const f = j(await req("POST", "/api/auth/forgot",
    { identity: ident, ...(await captcha("9.9.9.8")) }, { "x-forwarded-for": "9.9.9.8" }));
  const real = f.dev_code;
  check("a reset code is issued", Boolean(real), f);

  let processed = 0, locked = 0, limited = 0;
  for (let i = 0; i < 200; i++) {
    const r = await req("POST", "/api/auth/reset",
      { identity: ident, code: String(100000 + i), password: "attacker-pass-9" },
      { "x-forwarded-for": "203.0.113." + (i % 250) });
    const b = j(r);
    if (r.status === 429) { limited++; continue; }
    if (b.error === "otp_locked") { locked++; continue; }
    if (b.error === "otp_wrong") processed++;
  }
  check(`S-012 reset codes cannot be guessed without limit (${processed} of 200 guesses were processed)`,
    processed <= 5, { processed, locked, limited });

  const stolen = j(await req("POST", "/api/auth/reset",
    { identity: ident, code: real, password: "attacker-pass-9" }, { "x-forwarded-for": "203.0.113.99" }));
  check("S-012b a burned code cannot still be redeemed after the run", stolen.ok !== true, stolen);

  // --- the honest paths must survive the cap
  const f2 = j(await req("POST", "/api/auth/forgot",
    { identity: ident, ...(await captcha("9.9.9.7")) }, { "x-forwarded-for": "9.9.9.7" }));
  const typo = j(await req("POST", "/api/auth/reset",
    { identity: ident, code: "000000", password: "new-good-pass-2" }, { "x-forwarded-for": "9.9.9.7" }));
  check("S-012c one typo does not lock the user out", typo.error === "otp_wrong", typo);
  const good = j(await req("POST", "/api/auth/reset",
    { identity: ident, code: f2.dev_code, password: "new-good-pass-2" }, { "x-forwarded-for": "9.9.9.7" }));
  check("S-012d the real code still resets the password", good.ok === true, good);

  const login = j(await req("POST", "/api/auth/login",
    { identity: ident, password: "new-good-pass-2", ...(await captcha("9.9.9.7")) }, { "x-forwarded-for": "9.9.9.7" }));
  check("S-012e the user can log in with the new password", login.ok === true, login);

  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
