"use strict";
/* Audit pass A1 - admin/update-server.
 *
 * Each check asserts the SAFE behaviour, so a failure here is a live
 * finding. Rows S-001..S-004 in docs/security-registry.md all fail at
 * the commit that added this file; that is the evidence for them.
 *
 * Usage: start the server twice, then run this.
 *   PORT=8899 ADMIN_TOKEN=audit-token DATA_DIR=./data-a1  node src/index.js
 *   PORT=8900 ADMIN_TOKEN=audit-token DATA_DIR=./data-a1b TRUST_PROXY=1 node src/index.js
 *   node test/audit-a1.test.cjs
 * Use a FRESH DATA_DIR each run: the rate limiter and the store both
 * carry state, and a reused directory produces a vacuous pass.
 */
const http = require("http");

const BASE = process.env.BASE || "http://127.0.0.1:8899";
const PROXY_BASE = process.env.PROXY_BASE || "http://127.0.0.1:8900";
const ADMIN = { "x-admin-token": process.env.ADMIN_TOKEN || "audit-token" };

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

function req(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { ...headers };
    if (data) { h["content-type"] = "application/json"; h["content-length"] = data.length; }
    const r = http.request(url, { method, headers: h }, (res) => {
      let b = ""; res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}
const j = (r) => { try { return JSON.parse(r.body); } catch { return {}; } };

function uploadFile(id, filename, content) {
  const b = "----aurionaudit";
  const payload = Buffer.from(
    `--${b}\r\nContent-Disposition: form-data; name="files"; filename="${filename}"\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n${content}\r\n--${b}--\r\n`);
  return new Promise((resolve, reject) => {
    const r = http.request(`${BASE}/api/admin/updates/${id}/files`, {
      method: "POST",
      headers: { ...ADMIN, "content-type": `multipart/form-data; boundary=${b}`, "content-length": payload.length },
    }, (res) => { let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => resolve({ status: res.statusCode, body: s })); });
    r.on("error", reject); r.write(payload); r.end();
  });
}

async function publish(version) {
  const u = j(await req("POST", `${BASE}/api/admin/updates`, { version }, ADMIN)).update;
  await uploadFile(u.id, "note.txt", "hello");
  await req("POST", `${BASE}/api/admin/updates/${u.id}/publish`, {}, ADMIN);
  return u;
}

(async () => {
  // ---------- S-004: the public page must name the release the API names.
  await publish("1.0.0");
  await new Promise((r) => setTimeout(r, 1100)); // distinct created_at
  await publish("2.0.0");

  const api = j(await req("GET", `${BASE}/api/updates/latest`)).update;
  check("the API reports the newest release", api && api.version === "2.0.0", api);

  const home = await req("GET", `${BASE}/`);
  const m = /آخرین نسخه<\/dt><dd>([\s\S]*?)<\/dd>/.exec(home.body);
  const shown = m ? m[1].trim() : "(not rendered)";
  check(`S-004 front page agrees with the API (page says "${shown}")`,
        shown === (api && api.version), { shown, api: api && api.version });

  // ---------- S-003: a stored version string must not reach the page as markup.
  // Unpublish everything else first, or S-004 hides the payload behind an
  // older release and this check passes for the wrong reason.
  const xss = await publish("<script>x</script>");
  for (const u of j(await req("GET", `${BASE}/api/admin/updates`, undefined, ADMIN)).updates) {
    if (u.id !== xss.id && u.published) {
      await req("POST", `${BASE}/api/admin/updates/${u.id}/unpublish`, {}, ADMIN);
    }
  }
  const home2 = await req("GET", `${BASE}/`);
  check("S-003 version string is escaped on the public page",
        !home2.body.includes("<script>x</script>"), "raw <script> served to anonymous visitors");
  check("S-003b public page CSP forbids inline script",
        !/script-src[^;]*'unsafe-inline'/.test(String(home2.headers["content-security-policy"] || "")),
        home2.headers["content-security-policy"]);

  // ---------- S-002: the upload allow-list must be enforced.
  const draft = j(await req("POST", `${BASE}/api/admin/updates`, { version: "3.0.0" }, ADMIN)).update;
  const up = await uploadFile(draft.id, "payload.dll", "MZ");
  const files = (j(up).update || {}).files || [];
  check("S-002 an extension outside the allow-list is refused",
        !files.some((f) => String(f.path).endsWith(".dll")), ".dll accepted");

  // ---------- S-001: the rate-limit key must not be attacker-chosen.
  const hit = (xff) => req("GET", `${PROXY_BASE}/api/updates/latest`, undefined, { "x-forwarded-for": xff });
  let rotating = 0, fixed = 0;
  for (let i = 0; i < 100; i++) if ((await hit(`203.0.113.${(i % 250) + 1}, 10.0.0.9`)).status === 429) rotating++;
  for (let i = 0; i < 100; i++) if ((await hit("198.51.100.7, 10.0.0.9")).status === 429) fixed++;
  check(`S-001 rotating x-forwarded-for cannot evade the limit (rotating ${rotating}/100 vs fixed ${fixed}/100)`,
        rotating > 0, { rotating, fixed });

  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
