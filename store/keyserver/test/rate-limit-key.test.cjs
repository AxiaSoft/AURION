/* The rate-limit key must not be something the caller can choose.
 *
 * Needs a server with NO proxies configured (the default):
 *
 *   PORT=8995 ADMIN_TOKEN=test-admin-token DATA_DIR=./data-test \
 *   AURION_KEY_PRIVATE_HEX=$(node -p "'11'.repeat(32)") node src/index.js
 *
 * Start a FRESH one for each run: the limiter is in-memory and a previous
 * run's buckets will skew the counts.
 */
const http = require("http");
const BASE = process.env.KEYSERVER_URL || "http://127.0.0.1:8995";
let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };

function post(p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body || {}));
    const req = http.request(BASE + p, { method: "POST", headers: { "content-type": "application/json", "content-length": data.length, ...headers } },
      (res) => { let b = ""; res.on("data", c => b += c); res.on("end", () => resolve({ status: res.statusCode, body: b })); });
    req.on("error", reject); req.write(data); req.end();
  });
}

// /api/desk/status is limited to 60 per minute per caller.
const N = 90;
async function burst(headerFor) {
  let limited = 0;
  for (let i = 0; i < N; i += 1) {
    const h = headerFor(i);
    const r = await post("/api/desk/status", { key_hash: "0".repeat(64) }, h);
    if (r.status === 429) limited += 1;
  }
  return limited;
}

(async () => {
  // Baseline: one fixed caller, no header games. The limiter must bite.
  const honest = await burst(() => ({}));
  check(`an honest caller gets rate limited (${honest}/${N} refused)`, honest > 0, honest);

  // The attack: same socket, a fresh x-forwarded-for every request.
  const spoofed = await burst(i => ({ "x-forwarded-for": `203.0.113.${i % 254 + 1}` }));
  check(`THE CLAIM: rotating x-forwarded-for does not buy a fresh bucket (${spoofed}/${N} refused)`,
        spoofed > 0, spoofed);
  // Compared against an honest burst fired in the same exhausted window --
  // comparing it to the *first* burst would only measure that the first one
  // had already spent the budget.
  const honestAgain = await burst(() => ({}));
  check("a spoofing caller is limited exactly as hard as an honest one",
        Math.abs(spoofed - honestAgain) <= N * 0.05, { honestAgain, spoofed });

  // x-real-ip is the same trick with a different name.
  const real = await burst(i => ({ "x-real-ip": `198.51.100.${i % 254 + 1}` }));
  check(`x-real-ip is no better (${real}/${N} refused)`, real > 0, real);

  // A header that is merely present must not change the answer either.
  const fixed = await burst(() => ({ "x-forwarded-for": "203.0.113.9" }));
  check(`a constant forged header is still the same bucket (${fixed}/${N} refused)`, fixed > 0, fixed);

  console.log(`\n${ok}/${ok + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("HARNESS ERROR", e); process.exit(2); });
