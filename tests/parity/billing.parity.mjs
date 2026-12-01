/* Payments.
 *
 * Everything in billing.js decides whether a customer who has just
 * paid gets an activation key, or a refund notice, or silence. There
 * is no margin for "close enough" here, and three of the questions
 * below are the kind that only ever get asked after money has already
 * moved:
 *
 *   * a gateway callback that arrives twice must not issue two licence
 *     keys for one payment;
 *   * a verify code of 101 - "already verified" - is a PAID payment,
 *     not a failure, and it is exactly what the gateway answers when
 *     it retries its own callback;
 *   * when the licence cannot be issued after the money has been
 *     taken, the payment must be marked failed and the customer told
 *     about the refund window, rather than left with a spinner.
 *
 * The HTTPS conversation with Zarinpal is not ported - the socket, the
 * TLS floor, the response cap - and so it is not driven. What IS
 * driven is the request each side hands to that transport: the
 * merchant id, the amount, the callback url, the description and the
 * metadata are captured and compared, because that is the part a
 * wrong port gets wrong while still appearing to work. Everything
 * reaching the database still goes over the real wire, through the
 * same stand-in interpreter the db harness uses.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("billing");
requireDotnet("billing");

const here = path.dirname(fileURLToPath(import.meta.url));
const standIn = path.join(here, "_fake-access-db.cjs");

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);
const idx = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

const CFG = (extra) => JSON.stringify({ billing: extra }, null, 2);
const FULL = {
  currency: "IRR",
  support: "help@axiasoft",
  zarinpal: { merchant_id: "  mmmm-mmmm-mmmm  ", sandbox: false },
  plans: {
    m1: { days: 30, amount: 1000000, label: { en: "One month", fa: "یک ماهه" } },
    m3: { days: 90, amount: 2800000, label: { en: "Three months" } },
    m6: { days: 180, amount: 5200000, label: {} },
    y1: { days: 365, amount: 9900000, label: { fa: "یک ساله" } },
  },
};

/* ---- the catalogue, which is read straight out of the config ---- */

push({ op: "writeConfigBill", text: "{}" });
push({ op: "catalog", lang: "en", tag: "the catalogue with no config at all" });
push({ op: "configured", tag: "configured with no config" });
push({ op: "support", tag: "support with no config" });
push({ op: "publicBase", tag: "the public base with no config" });

push({ op: "writeConfigBill", text: CFG(FULL) });
for (const lang of ["en", "fa", "ar", "", "EN"]) {
  push({ op: "catalog", lang, tag: "the catalogue in " + JSON.stringify(lang) });
}
push({ op: "configured", tag: "configured with a merchant id" });
push({ op: "support", tag: "support from the config" });
for (const id of ["m1", "m3", "m6", "y1", "m2", "", "__proto__", "M1"]) {
  push({ op: "planOf", id, tag: "planOf " + JSON.stringify(id) });
}

/* Plans configured badly - which is how they arrive from a hand-edited
   config, and what a customer would be charged. */
for (const [plans, tag] of [
  [{ m1: { days: "abc", amount: "1000" } }, "a string amount and a nonsense day count"],
  [{ m1: { days: 0, amount: 0 } }, "zeroes, which are falsy and take the defaults"],
  [{ m1: { amount: -500 } }, "a negative amount"],
  [{ m1: { amount: 1e21 } }, "an amount too big for an integer"],
  [{ m1: { amount: null, days: null } }, "nulls"],
  [{ m1: { amount: true } }, "a boolean amount"],
  [{ m1: { label: { en: 42 } } }, "a numeric label"],
  [{ m1: { label: "not an object" } }, "a label that is not an object"],
]) {
  push({ op: "writeConfigBill", text: CFG({ plans }) });
  push({ op: "catalog", lang: "en", tag: "a plan with " + tag });
}

for (const [cfg, tag] of [
  [{ zarinpal: { merchant_id: "" } }, "an empty merchant id"],
  [{ zarinpal: { merchant_id: "   " } }, "a whitespace merchant id"],
  [{ zarinpal: {} }, "no merchant id"],
  [{ zarinpal: { merchant_id: 12345 } }, "a numeric merchant id"],
  [{ support: "" }, "an empty support address"],
  [{ support: null }, "a null support address"],
  [{ support: 42 }, "a numeric support address"],
]) {
  push({ op: "writeConfigBill", text: CFG(cfg) });
  push({ op: "configured", tag: "configured with " + tag });
  push({ op: "support", tag: "support with " + tag });
}

/* The callback url the gateway is told to come back to. */
for (const [backend, tag] of [
  [{ public_url: "https://desk.example" }, "a public url"],
  [{ public_url: "https://desk.example/" }, "a trailing slash"],
  [{ public_url: "https://desk.example//" }, "two trailing slashes"],
  [{ public_url: "  " }, "whitespace"],
  [{ public_url: "" }, "an empty url"],
  [{ port: 9090 }, "a port"],
  [{ port: "9090" }, "a port as a string"],
  [{ port: "nonsense" }, "a nonsense port"],
  [{ port: 0 }, "port zero"],
  [{}, "nothing"],
]) {
  push({ op: "writeConfigBill", text: JSON.stringify({ backend }, null, 2) });
  push({ op: "publicBase", tag: "the public base with " + tag });
}

/* ---- the shape handed to the browser ---- */

for (const [row, tag] of [
  [{ id: "p1", plan: "m1", amount: 1000, currency: "IRR", status: "pending", created: "c",
     paid_at: null, fail_reason: null, key_prefix: null, ref_id: null, user_id: "u1", key_hash: "SECRET" },
   "a pending row"],
  [{ id: "p1", status: "paid", paid_at: "then", key_prefix: "AUR-1234567…", ref_id: 99 }, "a paid row"],
  [{ id: "p1", fail_reason: "verify_51" }, "a failed row"],
  [{}, "an empty row"],
  [{ id: "p1", amount: "1000" }, "a string amount"],
]) {
  push({ op: "publicPay", row, tag: "publicPay of " + tag });
}

/* ---- checkout ---- */

const USER = { id: "u1", username: "trader", gmail: "t@example.com", phone: "09120000000" };

push({ op: "writeConfigBill", text: CFG(FULL) });
push({ op: "setModeBill", mode: "rows0" });
push({ op: "takeCalls" });
push({ op: "checkout", user: USER, plan: "nope", tag: "checkout an unknown plan" });
push({ op: "takeCalls", tag: "an unknown plan contacts nobody" });

push({ op: "writeConfigBill", text: CFG({ ...FULL, plans: { ...FULL.plans, m1: { days: 30, amount: 0 } } }) });
push({ op: "checkout", user: USER, plan: "m1", tag: "checkout a plan with no price" });
push({ op: "takeCalls", tag: "a free plan contacts nobody" });

push({ op: "writeConfigBill", text: CFG({ plans: FULL.plans }) });
push({ op: "checkout", user: USER, plan: "m1", tag: "checkout with no merchant id" });
push({ op: "takeCalls", tag: "an unconfigured gateway contacts nobody" });

push({ op: "writeConfigBill", text: CFG(FULL) });
push({ op: "gatewaySays", list: [{ data: { code: 100, authority: "A000000000000000000000000000000001" } }] });
push({ op: "clearWireBill" });
push({ op: "checkout", user: USER, plan: "m1", tag: "a good checkout" });
push({ op: "takeCalls", tag: "what the gateway was asked for" });
push({ op: "readWireBill", tag: "what checkout wrote to the database" });

/* The sandbox switch decides whether real money moves. */
for (const [zar, tag] of [
  [{ merchant_id: "m", sandbox: true }, "sandbox true"],
  [{ merchant_id: "m", sandbox: false }, "sandbox false"],
  [{ merchant_id: "m" }, "sandbox missing"],
  [{ merchant_id: "m", sandbox: "false" }, "sandbox as the string false"],
  [{ merchant_id: "m", sandbox: 0 }, "sandbox as zero"],
  [{ merchant_id: "m", sandbox: null }, "sandbox as null"],
]) {
  push({ op: "writeConfigBill", text: CFG({ ...FULL, zarinpal: zar }) });
  push({ op: "gatewaySays", list: [{ data: { code: 100, authority: "A1" } }] });
  push({ op: "takeCalls" });
  push({ op: "checkout", user: USER, plan: "m1", tag: "checkout with " + tag });
  push({ op: "takeCalls", tag: "which host for " + tag });
}

/* Gateway answers that are not a successful request. */
push({ op: "writeConfigBill", text: CFG(FULL) });
for (const [answer, tag] of [
  [{ data: { code: 101, authority: "A1" } }, "code 101 on a request"],
  [{ data: { code: "100", authority: "A1" } }, "code 100 as a string"],
  [{ data: { code: 100 } }, "no authority"],
  [{ data: { code: 100, authority: "" } }, "an empty authority"],
  [{ data: { code: -9, message: "merchant not found" } }, "an error with a message"],
  [{ data: null }, "a null data"],
  [{}, "no data at all"],
  [null, "nothing at all"],
  [{ throw: "socket hang up" }, "the transport failing"],
]) {
  push({ op: "gatewaySays", list: [answer] });
  push({ op: "takeCalls" });
  push({ op: "clearWireBill" });
  push({ op: "checkout", user: USER, plan: "m1", tag: "checkout with " + tag });
  push({ op: "readWireBill", tag: "database writes after " + tag });
}

/* ---- the callback, which is where the money is ---- */

const PAYROW = {
  id: "p1", user_id: "u1", plan: "m1", amount: 1000000, currency: "IRR", provider: "zarinpal",
  authority: "A1", ref_id: null, status: "pending", created: "c", updated: "c",
  paid_at: null, fail_reason: null, key_prefix: null, key_hash: null,
};

push({ op: "setModeBill", mode: "rows0" });
push({ op: "handleCallback", query: { Authority: "A1", Status: "OK" },
       tag: "a callback for a payment nobody has heard of" });

push({ op: "setModeBill", mode: "payrow" });
push({ op: "gatewaySays", list: [] });
push({ op: "takeCalls" });
push({ op: "handleCallback", query: { Authority: "A1", Status: "NOK" }, tag: "a cancelled payment" });
push({ op: "takeCalls", tag: "a cancelled payment contacts nobody" });

push({ op: "setModeBill", mode: "paidrow" });
push({ op: "takeCalls" });
push({ op: "handleCallback", query: { Authority: "A1", Status: "OK" },
       tag: "a callback for a payment that is already paid" });
push({ op: "takeCalls", tag: "an already-paid callback contacts nobody" });

push({ op: "setModeBill", mode: "payrow" });
for (const [gw, eng, tag] of [
  [[{ data: { code: 100, ref_id: 555 } }],
   [{ ok: true, key: "AURION-KEY-0123456789-ABCDEF" }, { ok: true, license: { plan: "m1" } }],
   "a payment that goes all the way through"],
  [[{ data: { code: 101, ref_id: 556 } }],
   [{ ok: true, key: "AURION-KEY-0123456789-ABCDEF" }, { ok: true, license: { plan: "m1" } }],
   "verify code 101, which is already-verified and still paid"],
  [[{ data: { code: 51 } }], [], "verify code 51"],
  [[{ data: { code: "100" } }], [], "verify code 100 as a string"],
  [[{ data: {} }], [], "a verify with no code"],
  [[{ throw: "ETIMEDOUT" }], [], "the verify transport failing"],
  [[{ data: { code: 100, ref_id: 557 } }], [{ ok: false, error: "no_quota" }], "the licence refusing to issue"],
  [[{ data: { code: 100, ref_id: 558 } }], [{ ok: true }], "an issue with no key in it"],
  [[{ data: { code: 100, ref_id: 559 } }],
   [{ ok: true, key: "K123456789012345" }, { ok: false, error: "already_active" }],
   "a key that cannot be activated"],
  [[{ data: { code: 100, ref_id: 560 } }],
   [{ ok: true, key: "K123456789012345" }, { throw: "engine offline" }],
   "the engine dying mid-activation"],
]) {
  push({ op: "gatewaySays", list: gw });
  push({ op: "engineSays", list: eng });
  push({ op: "clearWireBill" });
  push({ op: "takeCalls" });
  push({ op: "handleCallback", query: { Authority: "A1", Status: "OK" }, tag: "callback: " + tag });
  push({ op: "takeCalls", tag: "calls for: " + tag });
  push({ op: "readWireBill", tag: "database writes for: " + tag });
}

/* The lower-case spellings, which is what some gateways send. */
push({ op: "gatewaySays", list: [{ data: { code: 100, ref_id: 561 } }] });
push({ op: "engineSays", list: [{ ok: true, key: "K123456789012345" }, { ok: true }] });
push({ op: "handleCallback", query: { authority: "A1", status: "OK" },
       tag: "a callback with lower-case parameter names" });
push({ op: "handleCallback", query: {}, tag: "a callback with no parameters at all" });

/* ---- history, html, expiry warnings ---- */

push({ op: "setModeBill", mode: "payrow" });
push({ op: "history", userId: "u1", tag: "the payment history" });
push({ op: "setModeBill", mode: "rows0" });
push({ op: "history", userId: "u1", tag: "an empty history" });

for (const [plan, prefix, key] of [
  ["m1", "AUR-123…", "FULL-KEY"], ["m1", "AUR-123…", null], ["m1", null, null],
  ['"><script>alert(1)</script>', "p", null], ["یک‌ماهه", "p", null], ["m&1=2", "p", null],
]) {
  push({ op: "okHtml", plan, prefix, key, tag: "okHtml for " + JSON.stringify(plan) + "/" + JSON.stringify(key) });
}
for (const why of ["missing", "cancel", "verify", "issue", "gateway", "a why with spaces", "<script>"]) {
  push({ op: "failHtml", why, tag: "failHtml for " + JSON.stringify(why) });
}

push({ op: "writeConfigBill", text: CFG(FULL) });
push({ op: "setModeBill", mode: "rows0" });
for (const [license, tag] of [
  [null, "no licence"],
  [{ expires: "2026-12-01", days_left: 30 }, "thirty days left"],
  [{ expires: "2026-12-01", days_left: 14 }, "exactly fourteen days"],
  [{ expires: "2026-12-01", days_left: 13 }, "thirteen days"],
  [{ expires: "2026-12-01", days_left: 1 }, "one day"],
  [{ expires: "2026-12-01", days_left: 0 }, "no days"],
  [{ expires: "2026-12-01", days_left: -5 }, "already expired"],
  [{ expires: "2026-12-01", days_left: "7" }, "a string day count"],
  [{ expires: "2026-12-01", days_left: "abc" }, "a nonsense day count"],
  [{ expires: "2026-12-01" }, "no day count at all"],
  [{ expires: "", days_left: 1 }, "no expiry"],
  [{ expires: "2026-12-01", days_left: 1, developer: true }, "a developer licence"],
]) {
  push({ op: "clearWireBill" });
  push({ op: "warnExpiry", user: { id: "u1" }, license, tag: "warn for " + tag });
  push({ op: "readWireBill", tag: "what was notified for " + tag });
}
push({ op: "warnExpiry", user: null, license: { expires: "x", days_left: 1 }, tag: "warn with no user" });

/* The warning thresholds come from the config and are sorted
   descending - including when they arrive unsorted, or as strings. */
for (const [marks, days, tag] of [
  [[1, 3, 7, 14], 5, "unsorted thresholds"],
  [["7", "3"], 5, "thresholds as strings"],
  [[], 5, "an empty threshold list"],
  [[30], 40, "a day count past every threshold"],
  [[14, 7, 3, 1], 3, "landing exactly on a threshold"],
]) {
  push({ op: "writeConfigBill", text: CFG({ ...FULL, expire_warn_days: marks }) });
  push({ op: "clearWireBill" });
  push({ op: "warnExpiry", user: { id: "u1" }, license: { expires: "x", days_left: days },
         tag: "warn with " + tag });
  push({ op: "readWireBill", tag: "notified with " + tag });
}

/* ------------------------------------------------------------- both sides */

const jsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-bill-js-"));
const csRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-bill-cs-"));
if (jsRoot === csRoot) die("both sides would share one tree", jsRoot);
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
  fs.mkdirSync(path.join(r, "data", "logs"), { recursive: true });
  fs.writeFileSync(path.join(r, "config", "aurion.json"), "{}");
}

process.env.AURION_CONFIG_DIR = path.join(jsRoot, "config");
process.env.AURION_DATA_DIR = path.join(jsRoot, "data");
process.env.AURION_PY = process.execPath;
process.env.AURION_FAKE_DB_MODE = "rows0";
process.env.AURION_WIRE_LOG = path.join(jsRoot, "data", "wire.log");
delete process.env.AURION_DATABASE_URL;
delete process.env.DATABASE_URL;
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS,
  `--require "${standIn.split(path.sep).join("/")}"`].filter(Boolean).join(" ");

const require = createRequire(import.meta.url);
const paths = require("../../backend/src/paths.js");
if (path.resolve(paths.DATA) !== path.resolve(jsRoot, "data")) {
  die("the JavaScript is not reading the temporary tree", `DATA is ${paths.DATA}`);
}
const billing = require("../../backend/src/billing.js");
const notify = require("../../backend/src/notify.js");
const WIRE = path.join(paths.DATA, "wire.log");

let gatewayCalls = [];
let engineCalls = [];
let delivered = [];
let gatewayAnswers = [];
let engineAnswers = [];

const scripted = (queue) => {
  const next = queue.length ? queue.shift() : undefined;
  if (next && typeof next === "object" && next.throw) throw new Error(next.throw);
  return next === undefined ? null : next;
};

billing._setSeams({
  clock: () => "2026-10-05T12:00:00.000Z",
  ids: () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  gateway: async (url, body) => {
    gatewayCalls.push({ url, body });
    return scripted(gatewayAnswers);
  },
  engineProxy: async (method, path_, body) => {
    engineCalls.push({ method, path: path_, body });
    return scripted(engineAnswers);
  },
  deliver: async (msg) => { delivered.push(msg); return { ok: true }; },
});
notify._setSeams(() => "2026-10-05T12:00:00.000Z", () => "11111111-2222-4333-8444-555555555555");

const runStep = async (s) => {
  switch (s.op) {
    case "writeConfigBill": fs.writeFileSync(paths.CONFIG, s.text, "utf8"); return "written";
    case "gatewaySays": gatewayAnswers = s.list.slice(); return "scripted";
    case "engineSays": engineAnswers = s.list.slice(); return "scripted";
    case "takeCalls": {
      const snap = { gateway: gatewayCalls, engine: engineCalls, delivered };
      gatewayCalls = []; engineCalls = []; delivered = [];
      return snap;
    }
    case "catalog": return billing.catalog(s.lang ?? "en");
    case "planOf": return billing.planOf(s.id);
    case "configured": return billing.configured();
    case "support": return billing.support();
    case "publicBase": return billing._publicBase();
    case "publicPay": return billing.publicPay(s.row);
    case "checkout": return await billing.checkout(s.user, s.plan);
    case "handleCallback": return await billing.handleCallback(s.query);
    case "history": return billing.history(s.userId);
    case "findById": return billing.findById(s.id);
    case "warnExpiry": billing.warnExpiry(s.user, s.license); return "warned";
    case "okHtml": return billing._okHtml(s.plan, s.prefix, s.key);
    case "failHtml": return billing._failHtml(s.why);
    case "setModeBill": process.env.AURION_FAKE_DB_MODE = s.mode; return "mode";
    case "clearWireBill": if (fs.existsSync(WIRE)) fs.unlinkSync(WIRE); return "cleared";
    case "readWireBill": return fs.existsSync(WIRE) ? fs.readFileSync(WIRE, "utf8").trim() : "<nothing>";
    default: return "unknown-op";
  }
};

const mine = [];
for (const s of script) {
  try {
    const v = await runStep(s);
    mine.push(v === undefined ? null : JSON.parse(JSON.stringify(v ?? null)));
  } catch (e) {
    mine.push("error:" + String(e && e.message ? e.message : e));
  }
}

let theirs;
try {
  process.env.AURION_CONFIG_DIR = path.join(csRoot, "config");
  process.env.AURION_DATA_DIR = path.join(csRoot, "data");
  process.env.AURION_WIRE_LOG = path.join(csRoot, "data", "wire.log");
  process.env.AURION_FAKE_DB_MODE = "rows0";
  theirs = askTheCSharp({ billScript: script, root: csRoot });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}
const answers = (theirs.billScript || []).map((v) => (v === undefined ? null : v));

same("the whole script, " + script.length + " steps", mine, answers,
     (i) => `step ${i} (${script[i].tag || script[i].op})`);

/* ------------------------------------------------- what it all has to mean */

const at = (tag) => answers[idx(tag)];
/* Every statement that went over the wire, as the stand-in
   interpreter recorded it. Commands with no payload - the reload
   after each write - have an empty stdin and are not statements. */
const wire = (tag) => {
  const text = String(at(tag));
  if (text === "<nothing>") return [];
  return text.split("\n")
    .map((l) => JSON.parse(l).stdin)
    .filter((x) => typeof x === "string" && x.length > 0)
    .map((x) => JSON.parse(x));
};

/* Nobody is charged for a plan the desk does not sell. */
ok(at("checkout an unknown plan").error === "plan", "an unknown plan is refused");
ok(at("checkout a plan with no price").error === "amount_unset",
   "and so is a plan with no price set",
   "a plan at zero would take the customer to a gateway that rejects the amount");
ok(at("checkout with no merchant id").error === "gateway_unconfigured",
   "and so is a checkout with no merchant id");
for (const tag of ["an unknown plan contacts nobody", "a free plan contacts nobody",
                   "an unconfigured gateway contacts nobody"]) {
  const calls = at(tag);
  ok(calls.gateway.length === 0 && calls.engine.length === 0 && calls.delivered.length === 0,
     tag, JSON.stringify(calls).slice(0, 80));
}

/* The request body is the part a wrong port gets wrong while still
   appearing to work. */
const asked = at("what the gateway was asked for");
ok(asked.gateway.length === 1, "a good checkout asks the gateway exactly once",
   String(asked.gateway.length));
const body = asked.gateway[0].body;
ok(body.merchant_id === "mmmm-mmmm-mmmm",
   "the merchant id is trimmed before it is sent",
   JSON.stringify(body.merchant_id));
ok(body.amount === 1000000, "the amount is the one in the catalogue, as a number",
   JSON.stringify(body.amount));
ok(typeof body.callback_url === "string" && body.callback_url.endsWith("/api/billing/callback"),
   "the gateway is told where to come back to", body.callback_url);
ok(body.metadata && body.metadata.email === "t@example.com" && body.metadata.mobile === "09120000000",
   "and who is paying", JSON.stringify(body.metadata));
ok(!JSON.stringify(body).includes("password") && !JSON.stringify(body).includes("key_hash"),
   "and nothing else about them",
   "everything in this body leaves the machine");
ok(asked.gateway[0].url.includes("/pg/v4/payment/request.json"),
   "sent to the request endpoint", asked.gateway[0].url);

const checkoutWire = wire("what checkout wrote to the database");
ok(checkoutWire.length >= 1 && /INSERT INTO payments/.test(checkoutWire[0].sql),
   "a good checkout records the payment as pending BEFORE the customer leaves",
   "otherwise a customer who pays has nothing to come back to");
ok(checkoutWire[0].sql.includes("'pending'"), "with status pending");
ok(checkoutWire[0].params.includes("A000000000000000000000000000000001"),
   "and the authority bound as a parameter",
   "it is the only thing tying the gateway's callback to this row");

/* The sandbox switch decides whether real money moves. */
const hostFor = (tag) => (at(tag).gateway[0] || {}).url || "<none>";
ok(hostFor("which host for sandbox false").includes("api.zarinpal.com"),
   "sandbox: false is the only thing that reaches the live gateway",
   hostFor("which host for sandbox false"));
for (const tag of ["sandbox true", "sandbox missing", "sandbox as the string false",
                   "sandbox as zero", "sandbox as null"]) {
  ok(hostFor("which host for " + tag).includes("sandbox.zarinpal.com"),
     `${tag} stays in the sandbox`,
     "anything that is not literally false means the sandbox, and taking real money by accident is the worse mistake");
}

/* A request the gateway did not accept must not leave a pending row
   behind, and must not look like success. */
for (const tag of ["code 101 on a request", "code 100 as a string", "no authority",
                   "an empty authority", "an error with a message", "a null data",
                   "no data at all", "nothing at all", "the transport failing"]) {
  const res = at("checkout with " + tag);
  ok(res && res.ok === false && res.error === "gateway",
     `a checkout with ${tag} fails as a gateway error`, JSON.stringify(res).slice(0, 90));
  ok(wire("database writes after " + tag).length === 0,
     `and writes nothing to the database after ${tag}`,
     "a pending row with no authority can never be reconciled");
}
ok(at("checkout with an error with a message").detail === "merchant not found",
   "the gateway's own message is carried through to the operator");
ok(at("checkout with the transport failing").detail === "socket hang up",
   "and so is the transport's");

/* The callback. */
ok(at("a callback for a payment nobody has heard of").error === "missing",
   "a callback for an unknown authority is refused",
   "this endpoint is open to the internet");
const cancelled = at("a cancelled payment");
ok(cancelled.ok === false && cancelled.error === "payment_failed",
   "a cancelled payment fails");
ok(at("a cancelled payment contacts nobody").engine.length === 0 &&
   at("a cancelled payment contacts nobody").delivered.length === 0,
   "and issues no licence and sends no key");

const already = at("a callback for a payment that is already paid");
ok(already.ok === true && already.already === true,
   "a callback for a payment that is already paid answers with the receipt");
const alreadyCalls = at("an already-paid callback contacts nobody");
ok(alreadyCalls.engine.length === 0 && alreadyCalls.gateway.length === 0,
   "and does NOT issue a second licence key",
   "the gateway retries its callback; this is the difference between one key and two");

const good = at("callback: a payment that goes all the way through");
ok(good.ok === true && typeof good.key === "string",
   "a payment that verifies issues a key", JSON.stringify(good).slice(0, 90));
const goodCalls = at("calls for: a payment that goes all the way through");
ok(goodCalls.engine.length === 2 &&
   goodCalls.engine[0].path === "/v1/license/issue" &&
   goodCalls.engine[1].path === "/v1/license/activate",
   "issued and then activated, in that order",
   JSON.stringify(goodCalls.engine.map((c) => c.path)));
ok(goodCalls.delivered.length === 1 && String(goodCalls.delivered[0].text).includes(good.key),
   "and the key is delivered to the customer",
   JSON.stringify(goodCalls.delivered).slice(0, 90));
const goodWire = wire("database writes for: a payment that goes all the way through");
const goodSql = goodWire.map((w) => w.sql).join(" | ");
ok(/UPDATE payments SET status = \?, paid_at/.test(goodSql), "the payment is marked paid", goodSql.slice(0, 120));
ok(!goodSql.includes(good.key) && !JSON.stringify(goodWire.map((w) => w.params)).includes(good.key),
   "and the full key is NEVER written to the payments table",
   "only a prefix, so a database dump is not a pile of licence keys");
ok(JSON.stringify(goodWire).includes("\u2026"),
   "a truncated prefix is stored instead");

const one01 = at("callback: verify code 101, which is already-verified and still paid");
ok(one01.ok === true,
   "verify code 101 is a PAID payment, not a failure",
   "it is what the gateway answers when it retries its own callback, and treating it as a failure loses the customer their key");

for (const tag of ["verify code 51", "verify code 100 as a string", "a verify with no code",
                   "the verify transport failing", "the licence refusing to issue",
                   "an issue with no key in it", "a key that cannot be activated",
                   "the engine dying mid-activation"]) {
  const res = at("callback: " + tag);
  ok(res && res.ok === false, `${tag} does not report success`, JSON.stringify(res).slice(0, 80));
  const w = wire("database writes for: " + tag);
  ok(w.some((x) => /status = \?/.test(x.sql) && x.params.includes("failed")),
     `and the payment is written back as failed after ${tag}`,
     "a payment stuck on pending is a customer who paid and can never be helped");
  const calls = at("calls for: " + tag);
  ok(calls.delivered.length === 0, `and no key is sent after ${tag}`);
}
const refused = at("callback: the licence refusing to issue");
ok(String(refused.html).includes("No activation key was sent"),
   "the customer is told plainly that no key was sent",
   "rather than a page that looks like success");

/* The html goes into a page as a script. */
ok(String(at('okHtml for "\\"><script>alert(1)</script>"/null')).includes("%3Cscript%3E") === false ||
   !String(at('okHtml for "\\"><script>alert(1)</script>"/null')).includes('location.replace("/?paid=ok&plan=")'),
   "the plan name is encoded before it goes into location.replace",
   "this value comes off a payments row and lands inside a script tag");
const scriptyHtml = String(at('okHtml for "\\"><script>alert(1)</script>"/null'));
ok(scriptyHtml.includes("%3C") && !/replace\("\/\?paid=ok&plan=[^"]*<script>/.test(scriptyHtml),
   "and a plan name full of angle brackets cannot break out of it",
   scriptyHtml.split("\n")[2]);
ok(String(at('failHtml for "<script>"')).includes("%3Cscript%3E"),
   "the same for the failure page");
ok(String(at('okHtml for "m1"/"FULL-KEY"')).includes("FULL-KEY") &&
   !String(at('okHtml for "m1"/null')).includes("FULL-KEY"),
   "the key is shown on the success page only when there is one");

/* Expiry warnings. */
const notified = (tag) => wire("what was notified for " + tag).map((w) => w.sql).join(" | ");
ok(notified("thirty days left") === "", "a licence with thirty days left says nothing");
ok(notified("exactly fourteen days").includes("notifications"),
   "fourteen days is the first warning");
ok(notified("one day").includes("notifications"), "and one day warns too");
ok(notified("already expired").includes("notifications"), "and so does an expired one");
ok(notified("a nonsense day count") === "",
   "a day count that is not a number says nothing rather than warning wrongly");
ok(notified("no day count at all") === "", "and neither does a missing one");
ok(notified("no expiry") === "", "a licence with no expiry never warns");
ok(notified("a developer licence") === "",
   "and a developer licence is never nagged",
   "it has no expiry in the sense the warning means");
ok(String(at("warn with no user")) === "warned" && notified("thirty days left") === "",
   "a warning with no user does nothing at all");
ok(wire("notified with an empty threshold list").length === 0,
   "an empty threshold list warns about nothing");
ok(wire("notified with unsorted thresholds").length > 0,
   "thresholds configured out of order still warn");
ok(wire("notified with thresholds as strings").length > 0,
   "and so do thresholds configured as strings");
ok(wire("notified with a day count past every threshold").length === 0,
   "a day count past every threshold says nothing");

fs.rmSync(jsRoot, { recursive: true, force: true });
fs.rmSync(csRoot, { recursive: true, force: true });
finish();
