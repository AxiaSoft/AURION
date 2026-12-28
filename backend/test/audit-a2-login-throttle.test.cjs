"use strict";
/* Audit pass A2 - login and second-factor throttling. Covers S-011.
 *
 * Asserts the SAFE behaviour against a RUNNING desk, so a failure is a live
 * finding. Fails on the commit that recorded S-011; passes once fixed.
 *
 *   1. start a desk against a throwaway AURION_DATA_DIR
 *   2. seed a user (see README note below) or pass AUDIT_USER/AUDIT_PASS
 *   3. BASE=http://127.0.0.1:8080 node backend/test/audit-a2-login-throttle.test.cjs
 *
 * The desk keeps rate-limit buckets in memory, so restart it before each
 * run - a reused process carries counts from the previous one and the
 * result means nothing.
 */
const http = require("http");
const crypto = require("crypto");

const BASE = process.env.BASE || "http://127.0.0.1:8080";
const USER = process.env.AUDIT_USER || "auditor@gmail.com";
const PASS = process.env.AUDIT_PASS || "correct-horse-9";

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

// TOTP, matching backend/src/totp.js
function b32decode(str) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, val = 0; const out = [];
  for (const ch of String(str).toUpperCase().replace(/=+$/, "")) {
    const i = A.indexOf(ch); if (i < 0) continue;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpNow(secretB32) {
  const secret = b32decode(secretB32);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac("sha1", secret).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | ((h[o + 1] & 0xff) << 16) | ((h[o + 2] & 0xff) << 8) | (h[o + 3] & 0xff);
  return String(n % 1000000).padStart(6, "0");
}

(async () => {
  const first = j(await req("POST", "/api/auth/login", { username: USER, password: PASS }));
  if (!first.ok) { console.error("cannot log in as the seeded user:", JSON.stringify(first)); process.exit(2); }

  let secret = "";
  if (!(first.data && first.data.need_totp)) {
    const tok = { authorization: "Bearer " + first.data.token };
    const start = j(await req("POST", "/api/profile/totp/start", {}, tok));
    secret = (start.data && (start.data.secret || start.data.b32)) || start.secret || "";
    if (!secret) { console.error("totp/start gave no secret:", JSON.stringify(start).slice(0, 200)); process.exit(2); }
    const conf = j(await req("POST", "/api/profile/totp/confirm", { code: totpNow(secret) }, tok));
    if (!conf.ok) { console.error("totp/confirm failed:", JSON.stringify(conf).slice(0, 200)); process.exit(2); }
    if (process.env.AUDIT_SECRET_OUT) console.log("TOTP_SECRET=" + secret);
  } else {
    secret = process.env.AUDIT_TOTP_SECRET || "";
    if (!secret) { console.error("user already has TOTP; pass AUDIT_TOTP_SECRET"); process.exit(2); }
  }

  // --- second factor first, while the login bucket is still fresh.
  const login = j(await req("POST", "/api/auth/login", { username: USER, password: PASS }));
  const ticket = login.data && login.data.ticket;
  check("a TOTP ticket is issued after the password step", Boolean(ticket), login);

  let refused = 0, accepted = 0;
  for (let i = 0; i < 60; i++) {
    const r = await req("POST", "/api/auth/login/totp", { ticket, code: String(100000 + i) });
    if (r.status === 429) refused++;
    if (r.status === 200) accepted++;
  }
  check(`S-011 guessing the second factor is refused (${refused}/60 got 429)`, refused > 0, { refused, accepted });
  check("S-011b no wrong code was ever accepted", accepted === 0, { accepted });

  const after = await req("POST", "/api/auth/login/totp", { ticket, code: totpNow(secret) });
  check("S-011c the ticket does not survive a run of wrong codes", after.status !== 200, { status: after.status });

  // --- password login
  let pwRefused = 0;
  for (let i = 0; i < 60; i++) {
    const r = await req("POST", "/api/auth/login", { username: USER, password: "wrong" + i });
    if (r.status === 429) pwRefused++;
  }
  check(`S-011d password guessing is refused (${pwRefused}/60 got 429)`, pwRefused > 0, { pwRefused });

  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
