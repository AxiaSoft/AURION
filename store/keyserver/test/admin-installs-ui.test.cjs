/* The installs tab, rendered in a real DOM and clicked like an owner.
 *
 * Everything else in this folder talks to the HTTP API. This one loads the
 * actual page, logs in through the form, opens the tab and presses the
 * buttons, because a panel that returns correct JSON and renders nothing
 * is still a broken panel -- and a syntax check cannot tell the two apart.
 *
 * Requires jsdom (a devDependency) and a FRESH server per run:
 *
 *   PORT=8997 ADMIN_TOKEN=test-admin-token DATA_DIR=./data-test \
 *   AURION_KEY_PRIVATE_HEX=$(node -p "'11'.repeat(32)") node src/index.js
 */
const { JSDOM } = require("jsdom");
const http = require("http");
const BASE = "http://127.0.0.1:8997";
let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { ...headers };
    if (data) { h["content-type"] = "application/json"; h["content-length"] = data.length; }
    const r = http.request(BASE + p, { method, headers: h }, (res) => {
      let b = ""; res.on("data", c => b += c);
      res.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({ raw: b }); } });
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}

(async () => {
  const ADMIN = { "x-admin-token": "test-admin-token" };
  const m = await req("POST", "/api/admin/mint", { plan: "m1", note: "ui" }, ADMIN);
  const KEY = m.key || (m.keys && m.keys[0]);
  await req("POST", "/api/desk/activate", { key: KEY, machine: "ui-machine", install_id: "AUR-UIUI-UIUI" });

  /* The page declares its state with `const`, so it is not reachable from
   * outside. That is a point in the page's favour and simply means this
   * has to go through the DOM, which is what a real owner does anyway. */
  /* Log in through the form, exactly as the owner does. Seeding
   * sessionStorage from outside does not survive jsdom's own storage
   * being installed, and doing it properly exercises the login too.
   * The captcha is "a + b = ?" in Persian digits, so it can be solved. */
  const dom = await JSDOM.fromURL(BASE + "/#/owner-axia", {
    runScripts: "dangerously", resources: "usable", pretendToBeVisual: true,
    beforeParse(w) {
      // jsdom ships no fetch, and without one every call in the page
      // returns its "network" branch -- which looks exactly like a broken
      // page. Hand it Node's.
      w.fetch = (url, opts) => globalThis.fetch(new URL(url, BASE), opts);
    },
  });
  const { window } = dom;
  await new Promise(r => window.addEventListener("load", r));
  await sleep(600);
  const doc = window.document;

  const FA = "\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9";
  const toLatin = (t) => t.replace(/[\u06F0-\u06F9]/g, (d) => String(FA.indexOf(d)));
  const qEl = doc.querySelector(".captcha");
  check("the login page asks a captcha", Boolean(qEl), doc.getElementById("app").innerHTML.slice(0, 160));
  const nums = toLatin(qEl ? qEl.textContent : "").match(/\d+/g) || [];
  check("the captcha is a sum we can answer", nums.length >= 2, qEl && qEl.textContent);

  doc.getElementById("adm-token").value = "test-admin-token";
  doc.getElementById("cap-answer").value = String(Number(nums[0]) + Number(nums[1]));
  doc.getElementById("adm-login").click();
  await sleep(800);

  const tabBtn = doc.querySelector('.admin-side [data-atab="installs"]');
  check("logging in lands on the admin panel", Boolean(tabBtn),
        (doc.getElementById("adm-err") || {}).textContent);
  if (!tabBtn) { console.log(`\n${ok}/${ok + fail}`); process.exit(1); }
  check("the installs tab is labelled in Persian", tabBtn.textContent.includes("\u0646\u0635\u0628"), tabBtn.textContent);

  tabBtn.click();
  await sleep(700);

  const body = doc.getElementById("adm-body");
  const html = body ? body.innerHTML : "";
  check("THE CLAIM: the installs tab renders at all", html.length > 200 && !/در حال بارگذاری/.test(html), html.slice(0, 200));
  check("...and it is not an error panel", !/class="err"/.test(html), html.slice(0, 300));
  check("the bound install id is on the page", html.includes("AUR-UIUI-UIUI"), html.slice(0, 400));
  check("the key tail is shown", html.includes(String(KEY).slice(-10)), String(KEY).slice(-10));
  check("the FULL key is never rendered", !html.includes(KEY), "full key leaked");

  const relBtn = body.querySelector("[data-inst-release]");
  const bindBtn = body.querySelector("[data-inst-bind]");
  check("there is a release button", Boolean(relBtn));
  check("there is a pin button", Boolean(bindBtn));

  // Drive the release button the way a human does.
  window.prompt = () => KEY;
  window.alert = (m) => { window.__alert = m; };
  window.__alert = null;
  await relBtn.onclick();
  await sleep(400);
  check("clicking release does not raise an alert", !window.__alert, window.__alert);
  const after = await req("GET", "/api/admin/installs", undefined, ADMIN);
  check("...and the licence really was released on the server",
        !(after.installs || []).some(i => i.install_id === "AUR-UIUI-UIUI"), after.installs);

  // Pin it to a fresh install id.
  const answers = [KEY, "AUR-PINN-PINN"];
  let n = 0;
  window.prompt = () => answers[n++];
  window.__alert = null;
  await body.querySelector("[data-inst-bind]")?.onclick?.() ?? bindBtn.onclick();
  await sleep(400);
  check("pinning raises no alert", !window.__alert, window.__alert);
  const pinned = await req("GET", "/api/admin/installs", undefined, ADMIN);
  check("THE CLAIM: pinning bound the licence to the id given",
        (pinned.installs || []).some(i => i.install_id === "AUR-PINN-PINN"), pinned.installs);

  // A bad id must produce a readable message, not a code.
  const bad = [KEY, "nonsense"];
  let k = 0;
  window.prompt = () => bad[k++];
  window.__alert = null;
  await (body.querySelector("[data-inst-bind]") || bindBtn).onclick();
  await sleep(400);
  check("a malformed id is explained in Persian, not as an error code",
        typeof window.__alert === "string" && /AUR-XXXX-XXXX/.test(window.__alert), window.__alert);

  dom.window.close();
  console.log(`\n${ok}/${ok + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("HARNESS ERROR", e); process.exit(2); });
