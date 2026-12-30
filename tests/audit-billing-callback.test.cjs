"use strict";

/*
 * A payment provider can open the return URL more than once. Before S-027,
 * every `Status=OK` callback would read `pending`, independently verify it,
 * and independently call /v1/license/issue. This is intentionally a small
 * harness with a stateful database double: two overlapping callbacks must
 * produce exactly one issue request, while the other sees `processing`.
 *
 * It also exercises access_db.py's affected-row result. A compare-and-set is
 * only a lock if a zero-row UPDATE is distinguishable from a winning one.
 *
 *   node tests/audit-billing-callback.test.cjs
 */

const assert = require("assert");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const ROOT = path.resolve(__dirname, "..");
const BILLING = path.resolve(process.env.AURION_BILLING_PATH || path.join(ROOT, "backend", "src", "billing.js"));
const ACCESS_DB = path.join(ROOT, "backend", "src", "access_db.py");
const INDEX = fs.readFileSync(path.join(ROOT, "backend", "src", "index.js"), "utf8");

let pass = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log("PASS  " + name);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.log("FAIL  " + name + " — " + err.message);
  }
}

function pythonCommand() {
  const candidates = process.platform === "win32"
    ? [["py", ["-3"]], ["python", []], ["python3", []]]
    : [["python3", []], ["python", []]];
  for (const [cmd, prefix] of candidates) {
    const probe = spawnSync(cmd, [...prefix, "-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0 && String(probe.stdout).trim() === "3") return { cmd, prefix };
  }
  throw new Error("a Python 3 interpreter is required for access_db regression coverage");
}

function accessExec(py, dbPath, sql, params) {
  const run = spawnSync(py.cmd, [...py.prefix, ACCESS_DB, dbPath, "exec"], {
    encoding: "utf8",
    input: JSON.stringify({ sql, params }),
  });
  if (run.error || run.status !== 0) throw new Error(String(run.stderr || run.error || "access_db failed").trim());
  return JSON.parse(run.stdout);
}

function loadBilling() {
  const saved = Module._load;
  const https = require("https");
  const savedRequest = https.request;
  let issueCalls = 0;
  let row = {
    id: "payment-1",
    user_id: "user-1",
    plan: "m1",
    amount: 1000,
    currency: "IRR",
    provider: "zarinpal",
    authority: "A-123",
    ref_id: "",
    status: "pending",
    created: "2026-10-05T00:00:00.000Z",
    updated: "2026-10-05T00:00:00.000Z",
    paid_at: null,
    fail_reason: "",
    key_prefix: "",
    key_hash: "",
  };

  const fakeDb = {
    query(sql) {
      if (/FROM payments WHERE authority/.test(sql)) return [row];
      if (/FROM payments WHERE id/.test(sql)) return [row];
      if (/FROM users WHERE id/.test(sql)) {
        return [{ id: "user-1", username: "buyer@example.test", gmail: "buyer@example.test", gmail_verified: 1 }];
      }
      throw new Error("unexpected query: " + sql);
    },
    exec(sql, params) {
      if (/^UPDATE payments SET status = \?, updated = \?/.test(sql)) {
        const wanted = params[params.length - 1];
        if (row.status !== wanted) return { ok: true, changes: 0 };
        row.status = params[0];
        row.updated = params[1];
        let index = 2;
        if (/ref_id = \?/.test(sql)) row.ref_id = params[index++];
        if (/key_prefix = \?/.test(sql)) row.key_prefix = params[index++];
        if (/paid_at = \?/.test(sql)) row.paid_at = params[index++];
        if (/fail_reason = \?/.test(sql)) row.fail_reason = params[index++];
        return { ok: true, changes: 1 };
      }
      if (/^UPDATE payments SET ref_id/.test(sql)) {
        if (row.status !== params[3]) return { ok: true, changes: 0 };
        row.ref_id = params[0];
        row.updated = params[1];
        return { ok: true, changes: 1 };
      }
      // The legacy writes are accepted too so the control fails on the
      // one-entitlement assertion below (two issue calls), not because the
      // double happens to use an older non-CAS SQL shape.
      if (/^UPDATE payments SET status = \?, paid_at = \?, updated = \?, key_prefix = \?/.test(sql)) {
        row.status = params[0];
        row.paid_at = params[1];
        row.updated = params[2];
        row.key_prefix = params[3];
        return { ok: true, changes: 1 };
      }
      if (/^UPDATE payments SET status = \?, fail_reason = \?, updated = \?/.test(sql)) {
        row.status = params[0];
        row.fail_reason = params[1];
        row.updated = params[2];
        return { ok: true, changes: 1 };
      }
      throw new Error("unexpected exec: " + sql);
    },
  };

  Module._load = function mockedLoad(request, parent, isMain) {
    if (parent && path.resolve(parent.filename) === BILLING) {
      if (request === "uuid") return { v4: () => "payment-created-by-test" };
      if (request === "./config") return { load: () => ({ billing: { zarinpal: { merchant_id: "merchant", sandbox: true } } }) };
      if (request === "./db") return fakeDb;
      if (request === "./notify") return { push: () => ({ ok: true }) };
      if (request === "./mailer") return { deliver: async () => ({ ok: true, channels: ["mail"] }) };
      if (request === "./engine") {
        return {
          proxy: async (_method, endpoint) => {
            if (endpoint === "/v1/license/issue") {
              issueCalls += 1;
              return { ok: true, key: "AURION-SECRET-ACTIVATION-KEY" };
            }
            if (endpoint === "/v1/license/activate") return { ok: true, license: { plan: "m1" } };
            throw new Error("unexpected engine endpoint " + endpoint);
          },
        };
      }
    }
    return saved.call(this, request, parent, isMain);
  };

  https.request = (_options, callback) => {
    const req = new EventEmitter();
    req.write = () => true;
    req.destroy = (err) => { if (err) req.emit("error", err); };
    req.end = () => {
      // Defer verification so the second callback overlaps the claimed state.
      setImmediate(() => {
        const response = new EventEmitter();
        callback(response);
        response.emit("data", Buffer.from(JSON.stringify({ data: { code: 100, ref_id: "R-77" } })));
        response.emit("end");
      });
    };
    return req;
  };

  delete require.cache[BILLING];
  const billing = require(BILLING);
  return {
    billing,
    state: () => row,
    issueCalls: () => issueCalls,
    restore() {
      delete require.cache[BILLING];
      Module._load = saved;
      https.request = savedRequest;
    },
  };
}

(async () => {
  await check("conditional payment UPDATE reports a zero-row loss", () => {
    const py = pythonCommand();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-payment-cas-"));
    const dbPath = path.join(temp, "access.db");
    try {
      const init = spawnSync(py.cmd, [...py.prefix, ACCESS_DB, dbPath, "init"], { encoding: "utf8" });
      assert.strictEqual(init.status, 0, init.stderr);
      const lost = accessExec(py, dbPath,
        "UPDATE payments SET status = ? WHERE id = ? AND status = ?",
        ["fulfilling", "missing", "pending"]);
      assert.strictEqual(lost.changes, 0, "a no-match CAS must not claim a winner");
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  await check("overlapping successful callbacks issue one licence", async () => {
    const fixture = loadBilling();
    try {
      const first = fixture.billing.handleCallback({ Authority: "A-123", Status: "OK" });
      // handleCallback claims synchronously until its first network await.
      const second = fixture.billing.handleCallback({ Authority: "A-123", Status: "OK" });
      const [winner, duplicate] = await Promise.all([first, second]);
      assert.strictEqual(fixture.issueCalls(), 1, "duplicate callback minted another key");
      assert.strictEqual(fixture.state().status, "paid");
      assert.strictEqual(winner.ok, true);
      assert.strictEqual(duplicate.processing, true, "duplicate was not held at processing");
      assert.ok(/AURION-SECRET-ACTIVATION-KEY/.test(winner.html), "successful payer lost the activation key");
      assert.ok(!/AURION-SECRET-ACTIVATION-KEY/.test(duplicate.html), "replayed callback recovered the activation key");
    } finally {
      fixture.restore();
    }
  });

  await check("the unauthenticated provider return route is deliberately outside the API session gate", () => {
    const callback = INDEX.indexOf('app.get("/api/billing/callback"');
    const guarded = INDEX.indexOf('app.use("/api", guarded)');
    assert.ok(callback >= 0 && callback < guarded, "callback is missing or still behind auth.middleware");
    assert.ok(/Cache-Control", "no-store/.test(INDEX.slice(callback, guarded)), "callback response may be cached");
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
})();
