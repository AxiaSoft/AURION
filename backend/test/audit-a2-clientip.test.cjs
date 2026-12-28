"use strict";
/* Audit pass A2 - backend/src/auth.js clientIp(). Covers S-005.
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-005; passes once it is fixed.
 *
 *   cd backend && node test/audit-a2-clientip.test.cjs
 *
 * This drives the real exported auth.clientIp over a real HTTP socket.
 * The throttle around it is reproduced from index.js rateLimited() rather
 * than imported, because index.js boots the whole desk (python-backed db,
 * engine supervisor) to be required. The subject under test is clientIp;
 * the wrapper is three lines and is only here to make the effect countable.
 */
process.env.AURION_TRUST_PROXY = "1"; // must be set before auth.js is required

const http = require("http");
const assert = require("assert");
const auth = require("../src/auth.js");

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

// index.js rateLimited(), verbatim in behaviour.
const rateHits = new Map();
function rateLimited(req, bucket, limit, windowMs) {
  const ip = auth.clientIp(req) || "local";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const keep = (rateHits.get(key) || []).filter((t) => now - t < windowMs);
  keep.push(now);
  rateHits.set(key, keep);
  return keep.length > limit;
}

const LIMIT = 5;
const server = http.createServer((req, res) => {
  if (req.url === "/whoami") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ ip: auth.clientIp(req) }));
  }
  if (rateLimited(req, "login", LIMIT, 60_000)) {
    res.statusCode = 429;
    return res.end(JSON.stringify({ ok: false, error: "rate" }));
  }
  res.statusCode = 200;
  res.end(JSON.stringify({ ok: true }));
});

function get(path, headers) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: server.address().port, path, headers }, (res) => {
      let b = ""; res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    r.on("error", reject); r.end();
  });
}

server.listen(0, "127.0.0.1", async () => {
  try {
    // S-005: the login throttle must not be escapable by rewriting a header.
    let refused = 0;
    for (let i = 0; i < 40; i++) {
      const r = await get("/login", { "x-forwarded-for": `203.0.113.${(i % 250) + 1}` });
      if (r.status === 429) refused++;
    }
    check(`S-005 rotating x-forwarded-for cannot evade the login throttle (${refused}/40 refused, limit ${LIMIT})`,
          refused > 0, { refused });

    // A fixed header must still be throttled - proves the limiter works at all,
    // so the check above is measuring the key and not a dead limiter.
    let fixedRefused = 0;
    for (let i = 0; i < 40; i++) {
      const r = await get("/login", { "x-forwarded-for": "198.51.100.7" });
      if (r.status === 429) fixedRefused++;
    }
    check(`control: a fixed x-forwarded-for is throttled (${fixedRefused}/40 refused)`,
          fixedRefused > 0, { fixedRefused });

    // S-005b: the address written to access_log / sessions must be the peer,
    // not a string the caller chose. A forged audit trail is its own problem.
    const who = await get("/whoami", { "x-forwarded-for": "9.9.9.9" });
    const seen = JSON.parse(who.body).ip;
    check(`S-005b a caller cannot dictate the address recorded for it (saw "${seen}")`,
          seen !== "9.9.9.9", { seen });

    // x-real-ip carries a single value with no chain, so no hop can be
    // attributed to it; it must not override the peer either.
    const who2 = await get("/whoami", { "x-real-ip": "8.8.8.8" });
    const seen2 = JSON.parse(who2.body).ip;
    check(`S-005c x-real-ip does not override the peer (saw "${seen2}")`,
          seen2 !== "8.8.8.8", { seen2 });

    // A fix that simply ignored the header would pass everything above and
    // be useless behind a real proxy, so prove the honoured path too: with
    // the peer named in AURION_TRUSTED_PROXIES, the chain is read from the
    // right, past our own hops, to the first address we did not append.
    const child = await new Promise((resolve) => {
      const { execFile } = require("child_process");
      const script = `
        const http = require("http");
        const auth = require("${require.resolve("../src/auth.js").replace(/\\\\/g, "/")}");
        const s = http.createServer((req, res) => res.end(auth.clientIp(req)));
        s.listen(0, "127.0.0.1", () => {
          const r = http.request({ host:"127.0.0.1", port:s.address().port, path:"/",
            headers:{ "x-forwarded-for":"198.51.100.42, 10.0.0.5, 127.0.0.1" } }, (res) => {
            let b=""; res.on("data",c=>b+=c); res.on("end",()=>{ console.log(b); s.close(); });
          });
          r.end();
        });`;
      execFile(process.execPath, ["-e", script], {
        env: { ...process.env, AURION_TRUST_PROXY: "", AURION_TRUSTED_PROXIES: "127.0.0.1,10.0.0.5" },
      }, (err, stdout) => resolve(String(stdout).trim()));
    });
    check(`S-005d behind a declared proxy the real client is recovered (saw "${child}")`,
          child === "198.51.100.42", { child });

    console.log(`\n${ok}/${ok + fail} passed`);
    server.close();
    process.exit(fail ? 1 : 0);
  } catch (e) { console.error("HARNESS ERROR", e); server.close(); process.exit(2); }
});
