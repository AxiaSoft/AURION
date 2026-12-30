"use strict";

const https = require("https");
const { v4: uuid } = require("uuid");
const { load } = require("./config");
const db = require("./db");
const notify = require("./notify");
const mailer = require("./mailer");
const engine = require("./engine");

const PLAN_IDS = ["m1", "m3", "m6", "y1"];

function nowIso() {
  return new Date().toISOString();
}

const PAYMENT_PENDING = "pending";
const PAYMENT_FULFILLING = "fulfilling";
const PAYMENT_PAID = "paid";

/**
 * Move a payment only if it is still in the state the caller observed.
 *
 * A payment-provider callback is public and can be delivered more than once
 * (or opened twice by the payer). Issuing a licence is not idempotent: two
 * concurrent callbacks must never both get past the pending state and mint
 * two valid keys for one authority. The database, rather than a process-local
 * flag, is the arbiter because a restart or a second desk process must obey
 * the same one-winner rule.
 */
function transitionPayment(id, from, to, fields = {}) {
  const now = nowIso();
  const sets = ["status = ?", "updated = ?"];
  const params = [String(to), now];
  if (Object.prototype.hasOwnProperty.call(fields, "ref_id")) {
    sets.push("ref_id = ?");
    params.push(String(fields.ref_id || ""));
  }
  if (Object.prototype.hasOwnProperty.call(fields, "key_prefix")) {
    sets.push("key_prefix = ?");
    params.push(String(fields.key_prefix || ""));
  }
  if (Object.prototype.hasOwnProperty.call(fields, "paid_at")) {
    sets.push("paid_at = ?");
    params.push(String(fields.paid_at || now));
  }
  if (Object.prototype.hasOwnProperty.call(fields, "fail_reason")) {
    sets.push("fail_reason = ?");
    params.push(String(fields.fail_reason || "").slice(0, 200));
  }
  params.push(String(id), String(from));
  const out = db.exec(
    `UPDATE payments SET ${sets.join(", ")} WHERE id = ? AND status = ?`,
    params,
  );
  return Number(out && out.changes) === 1;
}

function claimPayment(id) {
  return transitionPayment(id, PAYMENT_PENDING, PAYMENT_FULFILLING);
}

function billingCfg() {
  const cfg = load();
  return cfg.billing || {};
}

function catalog(lang = "en") {
  const b = billingCfg();
  const plans = b.plans || {};
  return PLAN_IDS.map((id) => {
    const p = plans[id] || {};
    const labels = p.label || {};
    return {
      id,
      days: Number(p.days || (id === "y1" ? 365 : id === "m6" ? 180 : id === "m3" ? 90 : 30)),
      amount: Number(p.amount || 0),
      currency: b.currency || "IRR",
      label: labels[lang] || labels.en || id,
    };
  });
}

function planOf(id) {
  return catalog().find((p) => p.id === id) || null;
}

function configured() {
  const z = billingCfg().zarinpal || {};
  return Boolean(String(z.merchant_id || "").trim());
}

function support() {
  return String(billingCfg().support || "support@axiasoft");
}

function httpsJson(url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = JSON.stringify(body);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname,
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
        timeout: 15000,
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
      },
      (res) => {
        let s = "";
        res.on("data", (c) => { s += c; });
        res.on("end", () => {
          try {
            if (s.length > 1024 * 1024) return reject(new Error("response too large"));
            resolve(JSON.parse(s));
          } catch { reject(new Error(s.slice(0, 200))); }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.write(data);
    req.end();
  });
}

function publicBase() {
  const cfg = load();
  const pub = String((cfg.backend && cfg.backend.public_url) || "").replace(/\/$/, "");
  if (pub) return pub;
  /* The port the desk actually bound, which is not always the
     configured one: it steps onto a free port when another program
     owns 8080 and records the number in data/desk-port.txt. */
  let port = Number((cfg.backend && cfg.backend.port) || 8080);
  try {
    const live = Number(
      require("fs").readFileSync(
        require("path").join(require("./paths").DATA, "desk-port.txt"), "utf8",
      ).trim(),
    );
    if (Number.isInteger(live) && live > 0 && live < 65536) port = live;
  } catch { /* the configured port is the fallback */ }
  return `http://127.0.0.1:${port}`;
}

function publicPay(row) {
  return {
    id: row.id,
    plan: row.plan,
    amount: row.amount,
    currency: row.currency,
    // The internal claim state is deliberately boring to callers. It means a
    // verified callback is being finalised by one request; another callback
    // must wait rather than attempting a second licence issue.
    status: row.status === PAYMENT_FULFILLING ? "processing" : row.status,
    created: row.created,
    paid_at: row.paid_at || null,
    fail_reason: row.fail_reason || "",
    key_prefix: row.key_prefix || "",
    ref_id: row.ref_id || "",
  };
}

async function checkout(user, planId, req) {
  const plan = planOf(planId);
  if (!plan) return { ok: false, error: "plan" };
  if (!plan.amount) return { ok: false, error: "amount_unset" };
  if (!configured()) return { ok: false, error: "gateway_unconfigured" };
  const z = billingCfg().zarinpal || {};
  const merchant = String(z.merchant_id || "").trim();
  const sandbox = z.sandbox !== false;
  const id = uuid();
  const callback = publicBase() + "/api/billing/callback";
  const host = sandbox ? "sandbox.zarinpal.com" : "api.zarinpal.com";
  const startHost = sandbox ? "sandbox.zarinpal.com" : "www.zarinpal.com";
  let authority = "";
  let url = "";
  try {
    const res = await httpsJson(`https://${host}/pg/v4/payment/request.json`, {
      merchant_id: merchant,
      amount: plan.amount,
      callback_url: callback,
      description: `AURION ${plan.id} ${user.username}`,
      metadata: { email: user.gmail || "", mobile: user.phone || "" },
    });
    const data = res && res.data;
    if (!data || data.code !== 100 || !data.authority) {
      return { ok: false, error: "gateway", detail: data && data.message };
    }
    authority = data.authority;
    url = `https://${startHost}/pg/StartPay/${authority}`;
  } catch (err) {
    return { ok: false, error: "gateway", detail: err.message };
  }
  db.exec(
    `INSERT INTO payments(id, user_id, plan, amount, currency, provider, authority, ref_id, status, created, updated, paid_at, fail_reason, key_prefix, key_hash)
     VALUES (?, ?, ?, ?, ?, 'zarinpal', ?, NULL, 'pending', ?, ?, NULL, NULL, NULL, NULL)`,
    [id, user.id, plan.id, plan.amount, plan.currency, authority, nowIso(), nowIso()]
  );
  return { ok: true, data: { id, url, authority, plan: plan.id, amount: plan.amount, currency: plan.currency } };
}

function findByAuthority(authority) {
  const rows = db.query("SELECT * FROM payments WHERE authority = ? ORDER BY created DESC LIMIT 1", [String(authority || "")]);
  return rows[0] || null;
}

function findById(id) {
  const rows = db.query("SELECT * FROM payments WHERE id = ? LIMIT 1", [id]);
  return rows[0] || null;
}

async function fulfill(row, user) {
  const issued = await engine.proxy("POST", "/v1/license/issue", {
    plan: row.plan,
    identity: user.gmail || user.phone || user.username,
    note: `paid:${row.id}`,
  });
  if (!issued || !issued.ok || !issued.key) {
    return { ok: false, error: "issue_failed", detail: issued && issued.error };
  }
  const key = issued.key;
  const act = await engine.proxy("POST", "/v1/license/activate", {
    key,
    identity: user.gmail || user.phone || user.username,
  });
  if (!act || !act.ok) {
    return { ok: false, error: "activate_failed", detail: act && act.error, key };
  }
  const prefix = String(key).slice(0, 12) + "…";
  // Only the callback that claimed this payment may complete it. A stale or
  // replayed callback must not turn an already-finalised row into a second
  // entitlement after the engine has issued the first key.
  if (!transitionPayment(row.id, PAYMENT_FULFILLING, PAYMENT_PAID, {
    paid_at: nowIso(),
    key_prefix: prefix,
  })) {
    return { ok: false, error: "payment_state_lost" };
  }
  const text = `AURION plan ${row.plan} is active.\nActivation key: ${key}\nKeep this key. It cannot be reused after activation.`;
  await mailer.deliver({
    gmail: user.gmail_verified ? user.gmail : (String(user.username || "").includes("@") ? user.username : ""),
    phone: user.phone_verified ? user.phone : (String(user.username || "").startsWith("09") ? user.username : ""),
    subject: "AURION activation key",
    text,
  });
  notify.push(user.id, {
    kind: "payment_ok",
    title: "Plan activated",
    body: `Plan ${row.plan} is active. The key was sent to your verified Gmail and/or mobile.`,
    payload: { payment: row.id, plan: row.plan },
  });
  return { ok: true, key, prefix, license: act.license || act.data };
}

async function failPayment(row, reason, user, expectedStatus = PAYMENT_PENDING) {
  // A cancellation/replay must never overwrite a completed payment, and a
  // losing callback must never cancel the request which is already issuing
  // the one permitted key. The conditional transition is also what makes a
  // provider retry harmless after a process restart.
  const changed = transitionPayment(row.id, expectedStatus, "failed", {
    fail_reason: reason || "failed",
  });
  if (changed && user) {
    notify.push(user.id, {
      kind: "payment_fail",
      title: "Payment failed",
      body: `No activation key was issued. If money left your account, wait up to 72 hours for a refund. Then write ${support()}.`,
      payload: { payment: row.id },
    });
  }
  return { ok: false, error: "payment_failed", refund_hours: 72, support: support() };
}

function processingResult(row) {
  return {
    ok: true,
    processing: true,
    html: processingHtml(),
    payment: publicPay(row),
  };
}

function terminalResult(row) {
  if (row && row.status === PAYMENT_PAID) {
    return { ok: true, already: true, html: okHtml(row.plan, row.key_prefix), payment: publicPay(row) };
  }
  if (row && row.status === PAYMENT_FULFILLING) return processingResult(row);
  return null;
}

async function handleCallback(query) {
  const authority = String(query.Authority || query.authority || "").trim();
  const status = String(query.Status || query.status || "").trim().toUpperCase();
  let row = findByAuthority(authority);
  if (!row) return { ok: false, error: "missing", html: failHtml("missing") };
  const users = db.query("SELECT * FROM users WHERE id = ?", [row.user_id]);
  const user = users[0] || { id: row.user_id, username: "" };

  // A gateway may retry a callback, or the user can refresh its return page.
  // Always honour the database state first: an old `Status=NOK` must not
  // cancel a payment that a concurrent verified callback already completed.
  const terminal = terminalResult(row);
  if (terminal) return terminal;
  if (status !== "OK") {
    await failPayment(row, "gateway_cancel", user);
    row = findById(row.id) || row;
    return terminalResult(row) || {
      ok: false,
      error: "payment_failed",
      html: failHtml("cancel"),
      payment: publicPay(row),
    };
  }

  const z = billingCfg().zarinpal || {};
  const merchant = String(z.merchant_id || "").trim();
  if (!merchant) {
    return { ok: false, error: "gateway_unconfigured", html: failHtml("configuration"), payment: publicPay(row) };
  }

  // Claim BEFORE doing remote work. The conditional UPDATE is an atomic
  // compare-and-set in SQLite/PostgreSQL, so only one callback can reach
  // `fulfill` and therefore only one licence can be minted for this payment.
  // A loser reads the row again and returns the real final/processing state.
  if (!claimPayment(row.id)) {
    row = findById(row.id) || row;
    return terminalResult(row) || {
      ok: false,
      error: "payment_not_pending",
      html: failHtml("payment_state"),
      payment: publicPay(row),
    };
  }
  row = findById(row.id) || row;

  const sandbox = z.sandbox !== false;
  const host = sandbox ? "sandbox.zarinpal.com" : "api.zarinpal.com";
  try {
    const res = await httpsJson(`https://${host}/pg/v4/payment/verify.json`, {
      merchant_id: merchant,
      amount: Number(row.amount),
      authority,
    });
    const data = res && res.data;
    const code = data && data.code;
    if (code !== 100 && code !== 101) {
      await failPayment(row, "verify_" + String(code || "fail"), user, PAYMENT_FULFILLING);
      row = findById(row.id) || row;
      return {
        ok: false,
        error: "payment_failed",
        html: failHtml("verify"),
        payment: publicPay(row),
      };
    }
    const refId = String(data.ref_id || "");
    if (refId) {
      db.exec(
        "UPDATE payments SET ref_id = ?, updated = ? WHERE id = ? AND status = ?",
        [refId, nowIso(), row.id, PAYMENT_FULFILLING],
      );
    }
    const done = await fulfill(findById(row.id) || row, user);
    row = findById(row.id) || row;
    if (!done.ok) {
      // `license/issue` can have completed immediately before a network
      // error. Do not mark a verified/claimed payment failed and invite a
      // retry that could mint another key; retain it for reconciliation.
      if (row.status === PAYMENT_PAID) return terminalResult(row);
      return {
        ok: false,
        processing: true,
        error: done.error || "issuance_pending",
        html: processingHtml(),
        payment: publicPay(row),
      };
    }
    // The payer sees the key only on the successful first return. It is not
    // added to the callback URL, persisted in the payment row, or returned
    // for later/replayed callbacks; verified delivery remains a second copy.
    return { ok: true, html: okHtml(row.plan, done.prefix, done.key), payment: publicPay(row) };
  } catch (err) {
    console.error("[billing] verify failed", err && err.message);
    // A transport failure is not proof that a gateway verification failed;
    // keep the claim for reconciliation rather than changing a paid attempt
    // to `failed` or running a second issue flow on a retry. Delivery/notify
    // work can also throw after the paid transition, in which case report the
    // durable result rather than telling a paid customer it is still pending.
    row = findById(row.id) || row;
    const terminalAfterError = terminalResult(row);
    if (terminalAfterError) return terminalAfterError;
    return {
      ok: false,
      processing: true,
      error: "gateway_pending",
      html: processingHtml(),
      payment: publicPay(row),
    };
  }
}

function okHtml(plan, prefix, key) {
  // A key is shown only in the successful return document. Replays use the
  // stored prefix and never recover the credential from the payment record.
  const shown = key || prefix || "";
  return `<!doctype html><meta charset="utf-8"><title>AURION paid</title>
<body style="font-family:system-ui;background:#06070b;color:#e8edf7;display:grid;place-items:center;min-height:100vh">
<script>location.replace("/?paid=ok&plan=${encodeURIComponent(plan)}&v="+Date.now());</script>
<p>Payment successful. Plan ${plan}. ${shown}</p></body>`;
}

function processingHtml() {
  return `<!doctype html><meta charset="utf-8"><title>AURION payment</title>
<body style="font-family:system-ui;background:#06070b;color:#e8edf7;display:grid;place-items:center;min-height:100vh">
<script>location.replace("/?paid=processing&v="+Date.now());</script>
<p>Payment is being confirmed. You may return to AURION shortly.</p></body>`;
}

function failHtml(why) {
  return `<!doctype html><meta charset="utf-8"><title>AURION payment</title>
<body style="font-family:system-ui;background:#06070b;color:#e8edf7;display:grid;place-items:center;min-height:100vh">
<script>location.replace("/?paid=fail&why=${encodeURIComponent(why)}&v="+Date.now());</script>
<p>Payment failed. No activation key was sent.</p></body>`;
}

function history(userId) {
  return db.query("SELECT * FROM payments WHERE user_id = ? ORDER BY created DESC LIMIT 40", [userId]).map(publicPay);
}

function warnExpiry(user, license) {
  if (!user || !license || !license.expires || license.developer) return;
  const days = Number(license.days_left);
  if (!Number.isFinite(days)) return;
  const marks = (billingCfg().expire_warn_days || [14, 7, 3, 1]).map(Number).sort((a, b) => b - a);
  const hit = marks.find((d) => days <= d);
  if (hit == null) return;
  notify.push(user.id, {
    kind: "plan_expiring",
    title: "Plan ending soon",
    body: `Your Axiasoft plan has ${days} day(s) left. Renew whenever you want.`,
    payload: { days: hit },
  });
}

module.exports = {
  catalog,
  planOf,
  configured,
  support,
  checkout,
  handleCallback,
  history,
  findById,
  publicPay,
  warnExpiry,
};
