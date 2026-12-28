/* The same key, for a server that really is behind a reverse proxy.
 *
 * Needs KEYSERVER_TRUSTED_PROXIES set to the loopback address the harness
 * connects from, and a FRESH server per run:
 *
 *   PORT=8996 ADMIN_TOKEN=test-admin-token DATA_DIR=./data-test \
 *   KEYSERVER_TRUSTED_PROXIES=127.0.0.1,::1 \
 *   AURION_KEY_PRIVATE_HEX=$(node -p "'11'.repeat(32)") node src/index.js
 */
const http = require("http");
const BASE = "http://127.0.0.1:8996";
let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };

function post(p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body || {}));
    const req = http.request(BASE + p, { method: "POST", headers: { "content-type": "application/json", "content-length": data.length, ...headers } },
      (res) => { let b = ""; res.on("data", c => b += c); res.on("end", () => resolve({ status: res.statusCode })); });
    req.on("error", reject); req.write(data); req.end();
  });
}
async function burst(n, headers) {
  let limited = 0;
  for (let i = 0; i < n; i += 1) {
    const r = await post("/api/desk/status", { key_hash: "0".repeat(64) }, headers);
    if (r.status === 429) limited += 1;
  }
  return limited;
}

(async () => {
  // The harness connects over loopback, which is the configured proxy, so
  // the header is believed. This is the normal deployment.
  const a = await burst(70, { "x-forwarded-for": "198.51.100.7" });
  check(`one customer behind the proxy is still limited (${a}/70)`, a > 0, a);

  // A DIFFERENT customer must not inherit the first one's exhausted bucket.
  // This is the half that a naive "ignore the header" fix would break: every
  // customer in the world would share the proxy's single address.
  const b = await burst(30, { "x-forwarded-for": "198.51.100.8" });
  check(`a different customer gets their own budget (${b}/30 refused)`, b === 0, b);

  // Exhaust a third customer outright, then try to escape their bucket by
  // prepending junk. The client controls everything left of what our own
  // proxy appended, so this is the attack that remains available to them.
  const c0 = await burst(70, { "x-forwarded-for": "198.51.100.20" });
  check(`a third customer is exhausted first (${c0}/70 refused)`, c0 > 0, c0);
  const c = await burst(10, { "x-forwarded-for": "9.9.9.9, 198.51.100.20" });
  check(`a forged prefix cannot escape that exhausted bucket (${c}/10 refused)`, c === 10, c);

  // And the forged prefix must not be mistaken for the client either: here
  // the real peer is .44, which is untouched, so it must flow freely.
  const d = await burst(30, { "x-forwarded-for": "198.51.100.20, 198.51.100.44" });
  check(`the rightmost untrusted hop is the one used (${d}/30 refused)`, d === 0, d);

  console.log(`\n${ok}/${ok + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("HARNESS ERROR", e); process.exit(2); });
