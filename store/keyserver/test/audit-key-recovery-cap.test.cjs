/* The free-replacement cap on /api/keys/recover. Covers S-025.
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-025; passes once it is fixed.
 *
 * Like the other suites here this drives a real server over HTTP, because
 * the thing under test is what a logged-in customer can obtain from the far
 * side of a socket. Start one on a throwaway DATA_DIR first - the run mints
 * keys:
 *
 *   PORT=8993 ADMIN_TOKEN=test-admin-token DATA_DIR=./data-test \
 *   DEV_OTP_FALLBACK=1 AURION_KEY_PRIVATE_HEX=$(node -p "'11'.repeat(32)") \
 *   node src/index.js > /tmp/ks.log 2>&1
 *
 * KEYSERVER_URL / ADMIN_TOKEN / KEYSERVER_LOG override the defaults. The log
 * is read to collect the dev OTP, which is the only way to finish a
 * registration without a mail or SMS transport configured.
 *
 * The finding: the cap was read from `row.replacements` and that counter was
 * only ever written onto the NEW row. store.findIn is Array.find, so
 * replaying the original key matched the same original row every time and
 * its counter stayed at 0. One paid order produced unlimited activatable
 * licence keys, with every response reporting "replacements_left": 2.
 */
const http = require("http");
const fs = require("fs");

const BASE = process.env.KEYSERVER_URL || "http://127.0.0.1:8993";
const ADMIN = { "x-admin-token": process.env.ADMIN_TOKEN || "test-admin-token" };
const LOG = process.env.KEYSERVER_LOG || "/tmp/ks.log";
const MAX = Number(process.env.MAX_REPLACEMENTS || 3);

let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const d = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request(BASE + p, {
      method,
      headers: { ...(d ? { "content-type": "application/json", "content-length": d.length } : {}), ...headers },
    }, (x) => {
      let b = "";
      x.on("data", (c) => { b += c; });
      x.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({ raw: b, status: x.statusCode }); } });
    });
    r.on("error", reject);
    if (d) r.write(d);
    r.end();
  });
}
const post = (p, b, h) => req("POST", p, b, h);
const get = (p, h) => req("GET", p, null, h);

const FA = "۰۱۲۳۴۵۶۷۸۹";
function solve(question) {
  const m = String(question).replace(/[۰-۹]/g, (c) => FA.indexOf(c)).match(/(\d+)\s*\+\s*(\d+)/);
  return m ? Number(m[1]) + Number(m[2]) : 0;
}
async function captcha() {
  const c = await get("/api/captcha");
  return { captcha_id: c.id, captcha_answer: solve(c.question) };
}
function lastDevOtp() {
  const all = fs.readFileSync(LOG, "utf8").match(/\[dev-otp\][^\n]*-> (\d+)/g) || [];
  if (!all.length) throw new Error(`no dev OTP in ${LOG} - start the server with DEV_OTP_FALLBACK=1`);
  return all[all.length - 1].match(/(\d+)$/)[1];
}

(async () => {
  const identity = `recovery${Date.now()}@gmail.com`;

  const reg = await post("/api/auth/register", { identity, password: "Passw0rd!x", ...(await captcha()) });
  check("a customer can register", reg.ok === true, JSON.stringify(reg).slice(0, 200));
  await new Promise((r) => setTimeout(r, 300));
  const ver = await post("/api/auth/verify", { identity, code: lastDevOtp() });
  check("and verify into a session", ver.ok === true && Boolean(ver.token), JSON.stringify(ver).slice(0, 200));
  const AUTH = { authorization: `Bearer ${ver.token}` };

  const grant = await post("/api/admin/grant", { identity, plan: "m1", note: "recovery cap test" }, ADMIN);
  check("with exactly one paid order and one key", grant.ok === true && Boolean(grant.key),
    JSON.stringify(grant).slice(0, 200));

  /* Replay the ORIGINAL key every time. That is the whole attack: the
     original row is what Array.find keeps returning. */
  /* MAX + 2, not more: /api/keys/recover is rate limited to 6 per hour per
     address, so a longer loop measures the throttle instead of the cap and
     the run before it leaves state behind. Start a fresh server per arm. */
  const minted = [];
  const lefts = [];
  const errors = [];
  for (let i = 0; i < MAX + 2; i++) {
    const r = await post("/api/keys/recover", { key: grant.key, ...(await captcha()) }, AUTH);
    if (r.ok) { minted.push(r.key); lefts.push(r.replacements_left); }
    else errors.push(r.error);
  }

  if (errors.includes("too_many_requests")) {
    console.error("HARNESS ERROR: the hourly throttle fired, so this run measures the\n" +
                  "  rate limiter and not the replacement cap. Restart the server on a\n" +
                  "  clean DATA_DIR before each arm - the limiter is in memory.");
    process.exit(1);
  }

  check(`replaying the original key yields at most ${MAX} fresh keys`,
    minted.length <= MAX,
    `got ${minted.length}; the cap is not enforced against the row Array.find returns`);
  check("the extra attempts are refused as replacement_limit",
    errors.length > 0 && errors.every((e) => e === "replacement_limit"),
    errors.join(",") || "nothing was refused at all");
  check("replacements_left actually counts down",
    new Set(lefts).size === lefts.length && lefts.every((v, i) => i === 0 || v < lefts[i - 1]),
    `reported: ${lefts.join(", ")} - a constant here means the tally is never written back`);
  check("every key handed out is distinct",
    new Set(minted).size === minted.length);

  /* Honest path: recovery has to keep working, and the newest key has to be
     the usable one. A cap that passes by breaking the feature is not a fix. */
  check("recovery still works at all",
    minted.length >= 1, "a cap that refuses the first legitimate recovery is not a fix");
  if (minted.length) {
    const newest = await post("/api/desk/status", { key: minted[minted.length - 1] });
    check("the newest key is live for the desk",
      newest.ok === true && newest.status === "unused", JSON.stringify(newest).slice(0, 160));
    const original = await post("/api/desk/status", { key: grant.key });
    check("the key it replaced is marked replaced, not left usable",
      original.status === "replaced", JSON.stringify(original).slice(0, 160));
  }
  if (minted.length > 1) {
    const superseded = await post("/api/desk/status", { key: minted[0] });
    check("an intermediate key is superseded too, so the lineage never forks",
      superseded.status === "replaced", JSON.stringify(superseded).slice(0, 160));
  }

  console.log(`\n${ok} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error("HARNESS ERROR", e.message); process.exit(1); });
