/* Licence <-> install binding, against a real key server process.
 *
 * This talks to a running server over HTTP rather than importing routes,
 * because the thing under test is what a desk on the far side of a socket
 * is allowed to do. Start one first:
 *
 *   PORT=8993 ADMIN_TOKEN=test-admin-token DATA_DIR=./data-test \
 *   AURION_KEY_PRIVATE_HEX=$(node -p "'11'.repeat(32)") node src/index.js
 *
 * Point it elsewhere with KEYSERVER_URL / ADMIN_TOKEN. Use a throwaway
 * DATA_DIR: the run mints keys and releases licences.
 */
const http = require("http");
const BASE = process.env.KEYSERVER_URL || "http://127.0.0.1:8993";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "test-admin-token";
let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };

function post(p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(BASE + p, { method: "POST", headers: { "content-type": "application/json", "content-length": data.length, ...headers } },
      (res) => { let b = ""; res.on("data", c => b += c); res.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({ raw: b, status: res.statusCode }); } }); });
    req.on("error", reject); req.write(data); req.end();
  });
}
function get(p, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + p, { method: "GET", headers }, (res) => { let b = ""; res.on("data", c => b += c); res.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({ raw: b }); } }); });
    req.on("error", reject); req.end();
  });
}

(async () => {
  const ADMIN = { "x-admin-token": ADMIN_TOKEN };
  const A = "AUR-AAAA-AAAA", B = "AUR-BBBB-BBBB";

  // mint two keys
  const m1 = await post("/api/admin/mint", { plan: "m1", note: "t1" }, ADMIN);
  const m2 = await post("/api/admin/mint", { plan: "m1", note: "t2" }, ADMIN);
  const K1 = m1.key || (m1.keys && m1.keys[0]);
  const K2 = m2.key || (m2.keys && m2.keys[0]);
  check("two keys minted", Boolean(K1 && K2), JSON.stringify([m1, m2]).slice(0, 300));

  // --- activation binds the install
  let r = await post("/api/desk/activate", { key: K1, machine: "machine-one", install_id: A });
  check("activation succeeds", r.ok === true, r);
  check("and records the install id", r.install_id === A, r);

  // --- the same desk again is fine
  r = await post("/api/desk/activate", { key: K1, machine: "machine-one", install_id: A });
  check("the same install re-activating is fine", r.ok === true, r);

  // --- THE CLAIM: install 2 cannot use install 1's licence
  r = await post("/api/desk/activate", { key: K1, machine: "machine-one", install_id: B });
  check("a DIFFERENT install is refused the same key", r.ok === false && r.error === "install_mismatch", r);

  // --- and it is caught on heartbeat, which is what runs forever
  const crypto = require("crypto");
  const keys = require("../src/keys.js");
  const kh = crypto.createHash("sha256").update(keys.normalizeKey(K1)).digest("hex");
  r = await post("/api/desk/heartbeat", { key_hash: kh, machine: "machine-one", install_id: A });
  check("the bound install heartbeats fine", r.ok === true, r);
  r = await post("/api/desk/heartbeat", { key_hash: kh, machine: "machine-one", install_id: B });
  check("a copied install is caught on heartbeat", r.ok === false && r.error === "install_mismatch", r);
  check("and is told to downgrade", r.action === "downgrade", r);

  // --- BACKWARD COMPATIBILITY: an older desk that sends no install id
  r = await post("/api/desk/heartbeat", { key_hash: kh, machine: "machine-one" });
  check("an older desk sending no install id still works", r.ok === true, r);
  r = await post("/api/desk/activate", { key: K2, machine: "machine-two" });
  check("a key can still be activated with no install id at all", r.ok === true, r);
  const kh2 = crypto.createHash("sha256").update(keys.normalizeKey(K2)).digest("hex");
  r = await post("/api/desk/heartbeat", { key_hash: kh2, machine: "machine-two", install_id: B });
  check("...and the first install to present one adopts the key", r.ok === true, r);
  r = await post("/api/desk/heartbeat", { key_hash: kh2, machine: "machine-two", install_id: A });
  check("...after which a second one is refused", r.error === "install_mismatch", r);

  // --- A legacy key must not be stealable by whoever calls first.
  //
  // Heartbeat needs only the key hash, and adoption used to happen for any
  // caller presenting one. The party most likely to hold a copy of an old
  // licence is the party who copied it, so "first caller wins" would let a
  // thief bind the key to their install and lock out the customer who has
  // the receipt.
  const m3 = await post("/api/admin/mint", { plan: "m1", note: "legacy" }, ADMIN);
  const K3 = m3.key || (m3.keys && m3.keys[0]);
  // activate it the old way: a machine, no install id at all
  await post("/api/desk/activate", { key: K3, machine: "customer-pc" });
  const kh3 = crypto.createHash("sha256").update(keys.normalizeKey(K3)).digest("hex");

  const THIEF = "AUR-DDDD-DDDD";
  // The thief omits the machine field entirely, which skips the machine
  // check upstream. This is the exact shape of the attack.
  r = await post("/api/desk/heartbeat", { key_hash: kh3, install_id: THIEF });
  check("a caller with no machine id does not get refused (old desks)", r.ok === true, r);
  let after = (await get("/api/admin/installs", ADMIN)).installs || [];
  check("THE CLAIM: ...but it does NOT get to claim the key",
        !after.some(i => i.install_id === THIEF), after);

  // a thief that lies about the machine fares no better
  r = await post("/api/desk/heartbeat", { key_hash: kh3, machine: "thief-pc", install_id: THIEF });
  after = (await get("/api/admin/installs", ADMIN)).installs || [];
  check("a wrong machine cannot claim it either",
        !after.some(i => i.install_id === THIEF), after);

  // the real customer, on the machine the key was activated from, binds it
  const REAL = "AUR-EEEE-EEEE";
  r = await post("/api/desk/heartbeat", { key_hash: kh3, machine: "customer-pc", install_id: REAL });
  check("the established machine still binds normally", r.ok === true, r);
  after = (await get("/api/admin/installs", ADMIN)).installs || [];
  check("...and the key is now the customer's", after.some(i => i.install_id === REAL), after);

  // and now the thief is just a second seat
  r = await post("/api/desk/heartbeat", { key_hash: kh3, install_id: THIEF });
  check("after which the thief is refused outright", r.error === "install_mismatch", r);

  // --- the same theft via activate, which refuses but used to bind anyway
  const m4 = await post("/api/admin/mint", { plan: "m1", note: "legacy2" }, ADMIN);
  const K4 = m4.key || (m4.keys && m4.keys[0]);
  await post("/api/desk/activate", { key: K4, machine: "owner-pc" });
  r = await post("/api/desk/activate", { key: K4, machine: "thief-pc", install_id: THIEF });
  check("activating from the wrong machine is refused", r.ok === false, r);
  after = (await get("/api/admin/installs", ADMIN)).installs || [];
  check("...and that refusal does not hand over the binding",
        !after.some(i => i.install_id === THIEF), after);

  // --- admin
  let adm = await get("/api/admin/installs", ADMIN);
  check("the admin panel lists the bound installs",
        [A, B].every(id => (adm.installs || []).some(i => i.install_id === id)), adm);
  check("it shows the key tail, never the key",
        (adm.installs || []).every(i => i.key_tail && i.key_tail.length <= 10 && !i.key), adm);
  check("conflicts are reported", (adm.conflicts || []).some(c => c.seen_install === B || c.seen_install === A), adm.conflicts);

  adm = await get("/api/admin/installs?q=" + A, ADMIN);
  check("search narrows to one install", (adm.installs || []).length === 1 && adm.installs[0].install_id === A, adm);

  check("the endpoint needs an admin token", (await get("/api/admin/installs")).ok !== true);

  // --- release, for a customer whose machine died
  r = await post("/api/admin/install-release", { key: K1 }, ADMIN);
  check("an admin can release a licence", r.ok === true && r.released === A, r);
  r = await post("/api/desk/activate", { key: K1, machine: "machine-three", install_id: B });
  check("after release, a new install can claim it", r.ok === true && r.install_id === B, r);
  r = await post("/api/desk/activate", { key: K1, machine: "machine-three", install_id: A });
  check("and the OLD install is now the one refused", r.error === "install_mismatch", r);

  // --- manual bind
  r = await post("/api/admin/install-bind", { key: K2, install_id: B }, ADMIN);
  check("one install cannot hold two licences", r.ok === false && r.error === "install_already_bound", r);
  r = await post("/api/admin/install-bind", { key: K2, install_id: "nonsense" }, ADMIN);
  check("a malformed install id is refused", r.error === "bad_install_id", r);
  r = await post("/api/admin/install-bind", { key: K2, install_id: "AUR-CCCC-CCCC" }, ADMIN);
  check("an admin can pin a licence by hand", r.ok === true, r);

  // --- the release is audited
  const audit = await get("/api/admin/audit?q=install", ADMIN);
  const acts = (audit.audit || audit.rows || []).map(a => a.action || "");
  check("release and bind are both audited",
        acts.includes("install_release") && acts.includes("install_bind"), acts);

  console.log(`\n${ok}/${ok + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("HARNESS ERROR", e); process.exit(2); });
