/**
 * Signing in cannot freeze the desk, and cannot be guessed at.
 *
 * P0-2 from the Phase 1 audit, which was two faults sharing a line:
 *
 *   bcrypt.compareSync(password, user.password_hash)
 *
 * SYNCHRONOUS. Cost 12 is about a quarter of a second of CPU, spent
 * inside the event loop. A handful of concurrent sign-in attempts -
 * from anybody, no account needed - and the single thread that also
 * answers "close this position" is gone. On a trading desk that is
 * not a slow page, it is a position nobody can shut.
 *
 * UNTHROTTLED. /api/auth/login had no limit of any kind, while the
 * endpoints around it (exists, register) were all throttled. The one
 * that hands out tokens was the one left open.
 *
 * What is pinned here:
 *
 *   1. a valid password still signs in, and existing stored hashes
 *      keep working - the hash format did not change, only the call;
 *   2. a wrong password and an unknown account give the same answer
 *      AND take comparable time, so neither words nor clock reveal
 *      whether an account exists;
 *   3. a disabled account cannot sign in;
 *   4. concurrent sign-ins do not block the event loop - measured by
 *      whether a timer scheduled for 0ms still fires promptly while
 *      eight password checks are in flight;
 *   5. the throttle lets ordinary mistakes through, then grows the
 *      wait, caps it, and clears on success;
 *   6. the throttle is per (address, account) and keyed on the real
 *      socket address, so it cannot be shaken off with a header;
 *   7. it is a delay, never a lockout: the account is always
 *      reachable again, so knowing a username is not a way to lock
 *      its owner out;
 *   8. concurrent password checks are capped, and the queue is
 *      bounded rather than allowed to eat memory;
 *   9. index.js actually wires all of this into the login route, so
 *      this file cannot pass against the module while the route
 *      still calls the old path.
 *
 * The database is stubbed: these are assertions about password
 * handling, and the real one spawns Python for every statement.
 *
 *     node --test tests/auth-login-hardening.test.cjs
 */

"use strict";

const assert = require("node:assert");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "backend", "src");

/* A data directory of our own, so the key file is not the real one. */
process.env.AURION_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-login-"));
delete process.env.AURION_JWT_SECRET;

/* ---------------------------------------------------------------- *
 * A database that lives in a variable.
 *
 * Injected into the module cache before auth.js is loaded. auth.js
 * uses a handful of calls; everything else answers emptily.
 * ---------------------------------------------------------------- */
const users = [];
const dbStub = {
  init() {},
  exec() {},
  snapshot: () => ({ users, sessions: [], access_log: [], settings: {} }),
  insertUser(user) { users.push(user); return user; },
  putUserSettings() { return {}; },
  getUserSettings() { return {}; },
};
const dbPath = require.resolve(path.join(SRC, "db.js"));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: dbStub };

const bcrypt = require(path.join(SRC, "..", "node_modules", "bcryptjs"));
const auth = require(path.join(SRC, "auth.js"));
const guard = require(path.join(SRC, "login-guard.js"));

/* auth.createUser writes through db.exec, which the stub ignores, so
   the rows are built here in the shape findByUsername reads. */
async function addUser(username, password, extra = {}) {
  const row = {
    id: `id-${users.length + 1}`,
    username,
    identity_type: "username",
    // Hashed the way the shipped code hashes: same library, same cost.
    password_hash: await bcrypt.hash(password, 12),
    language: "en",
    role: "trader",
    is_owner: 0,
    disabled: 0,
    totp_enabled: 0,
    ...extra,
  };
  users.push(row);
  return row;
}

function req(ip = "10.0.0.1") {
  return { ip, socket: { remoteAddress: ip }, headers: {} };
}

/* ------------------------------------------------------- the password */

test("a valid password signs the account in", async () => {
  await addUser("trader@example.com", "correct horse battery");
  const user = await auth.authenticate("trader@example.com", "correct horse battery");
  assert.ok(user, "the account came back");
  assert.strictEqual(user.username, "trader@example.com");
});

test("a hash stored by the previous synchronous code still verifies", async () => {
  // Written exactly as the old createUser wrote it. The format did
  // not change, and if this ever fails every existing install is
  // locked out by an upgrade.
  const legacy = bcrypt.hashSync("legacy-password-9", 12);
  users.push({
    id: "legacy", username: "old@example.com", password_hash: legacy,
    role: "trader", disabled: 0, is_owner: 0, language: "en", identity_type: "username",
  });
  assert.ok(await auth.authenticate("old@example.com", "legacy-password-9"));
  assert.strictEqual(await auth.authenticate("old@example.com", "wrong"), null);
});

test("a wrong password is refused", async () => {
  await addUser("w@example.com", "the real one");
  assert.strictEqual(await auth.authenticate("w@example.com", "not the real one"), null);
});

test("an unknown account is refused", async () => {
  assert.strictEqual(await auth.authenticate("nobody@example.com", "anything"), null);
});

test("a disabled account cannot sign in with the right password", async () => {
  await addUser("off@example.com", "still correct", { disabled: 1 });
  assert.strictEqual(await auth.authenticate("off@example.com", "still correct"), null);
});

test("an unknown account costs the same time as a wrong password", async () => {
  await addUser("timing@example.com", "a real password here");

  const clock = async (fn) => {
    const t0 = process.hrtime.bigint();
    await fn();
    return Number(process.hrtime.bigint() - t0) / 1e6;
  };
  // Three of each, interleaved, and compared on the median: a single
  // pair would be scheduler noise.
  const known = [];
  const unknown = [];
  for (let i = 0; i < 3; i += 1) {
    known.push(await clock(() => auth.authenticate("timing@example.com", "wrong guess")));
    unknown.push(await clock(() => auth.authenticate("ghost@example.com", "wrong guess")));
  }
  const mid = (a) => a.sort((x, y) => x - y)[1];
  const k = mid(known);
  const u = mid(unknown);
  // Before the fix the unknown account returned in microseconds while
  // the real one spent a quarter of a second - a usable oracle. The
  // bound is loose on purpose; what must not come back is the two
  // orders of magnitude.
  assert.ok(u > k / 4, `unknown ${u.toFixed(1)}ms must not be far faster than known ${k.toFixed(1)}ms`);
});

test("concurrent sign-in attempts do not block the event loop", async () => {
  const user = await addUser("busy@example.com", "another real password");

  /* The measurement is a timer that asks to fire immediately. How
     long it actually waits is how long the loop was unavailable to
     everything else the desk has to do - a price tick, a snapshot,
     the request that closes a position.
     
     Measured against the previous implementation rather than against
     a number picked here: the absolute figure depends on the machine,
     the ratio does not. */
  const lagWhile = async (batch) => {
    let lag = 0;
    const started = process.hrtime.bigint();
    const timer = new Promise((resolve) => {
      setTimeout(() => {
        lag = Number(process.hrtime.bigint() - started) / 1e6;
        resolve();
      }, 0);
    });
    await Promise.all([timer, ...batch()]);
    return lag;
  };

  const asyncLag = await lagWhile(() =>
    Array.from({ length: 8 }, () => auth.authenticate("busy@example.com", "wrong guess")));

  // Exactly what the code used to do, run here for comparison only.
  const syncLag = await lagWhile(() => [Promise.resolve().then(() => {
    for (let i = 0; i < 8; i += 1) bcrypt.compareSync("wrong guess", user.password_hash);
  })]);

  assert.ok(
    asyncLag < syncLag / 2,
    `the loop waited ${asyncLag.toFixed(0)}ms with the async path and ${syncLag.toFixed(0)}ms `
    + "with the synchronous one - the fix has to be a clear improvement",
  );
});

/* -------------------------------------------------------- the throttle */

test("ordinary mistakes are not punished", () => {
  guard.reset();
  const r = req("10.0.0.5");
  for (let i = 0; i < guard.FREE_ATTEMPTS; i += 1) {
    assert.strictEqual(guard.check(r, "a@example.com").allowed, true, `attempt ${i + 1}`);
    guard.fail(r, "a@example.com");
  }
  // The free attempts are used up; the next one waits.
  assert.strictEqual(guard.check(r, "a@example.com").allowed, false);
});

test("the wait grows with each failure and then stops growing", () => {
  guard.reset();
  const r = req("10.0.0.6");
  const waits = [];
  for (let i = 0; i < 20; i += 1) {
    guard.fail(r, "b@example.com");
    waits.push(guard.check(r, "b@example.com").retryAfterMs);
  }
  const after = waits.slice(guard.FREE_ATTEMPTS);
  for (let i = 1; i < after.length; i += 1) {
    assert.ok(after[i] >= after[i - 1] - 50, "the wait never shrinks while failures continue");
  }
  assert.ok(Math.max(...waits) <= guard.MAX_DELAY_MS + 50, "and it is capped");
  assert.ok(Math.max(...waits) >= guard.BASE_DELAY_MS, "but it is real");
});

test("a correct password clears the record completely", () => {
  guard.reset();
  const r = req("10.0.0.7");
  for (let i = 0; i < 12; i += 1) guard.fail(r, "c@example.com");
  assert.strictEqual(guard.check(r, "c@example.com").allowed, false);
  guard.succeed(r, "c@example.com");
  assert.strictEqual(guard.check(r, "c@example.com").allowed, true);
  assert.strictEqual(guard.stats().tracked, 0);
});

test("one account's attempts do not throttle another, and one address does not throttle another", () => {
  guard.reset();
  const attacker = req("10.0.0.8");
  for (let i = 0; i < 12; i += 1) guard.fail(attacker, "victim@example.com");

  // Same account, different address: the owner can still sign in.
  // This is the anti-lockout property - knowing a username must not
  // be a way to shut its owner out.
  assert.strictEqual(guard.check(req("192.168.1.50"), "victim@example.com").allowed, true);
  // Same address, different account.
  assert.strictEqual(guard.check(attacker, "someone-else@example.com").allowed, true);
});

test("the key is the socket address, not a header the caller writes", () => {
  guard.reset();
  const spoofed = {
    ip: "10.0.0.9",
    socket: { remoteAddress: "10.0.0.9" },
    headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "5.6.7.8" },
  };
  for (let i = 0; i < 12; i += 1) guard.fail(spoofed, "d@example.com");
  assert.strictEqual(guard.check(spoofed, "d@example.com").allowed, false);
  // Rewriting the headers must change nothing.
  spoofed.headers["x-forwarded-for"] = "9.9.9.9";
  spoofed.headers["x-real-ip"] = "8.8.8.8";
  assert.strictEqual(guard.check(spoofed, "d@example.com").allowed, false);
});

test("the delay is never permanent", () => {
  guard.reset();
  const r = req("10.0.0.10");
  for (let i = 0; i < 50; i += 1) guard.fail(r, "e@example.com");
  const wait = guard.check(r, "e@example.com").retryAfterMs;
  assert.ok(wait > 0 && wait <= guard.MAX_DELAY_MS + 50,
    `fifty failures must still end in a finite wait, got ${wait}ms`);
});

/* ------------------------------------------------------ the cost ceiling */

test("only a few password checks run at once", async () => {
  guard.reset();
  let live = 0;
  let peak = 0;
  const work = () => new Promise((resolve) => {
    live += 1;
    peak = Math.max(peak, live);
    setTimeout(() => { live -= 1; resolve(true); }, 20);
  });
  await Promise.all(Array.from({ length: 20 }, () => guard.withCostLimit(work)));
  assert.strictEqual(peak, guard.MAX_CONCURRENT_CHECKS);
  assert.strictEqual(guard.stats().running, 0);
  assert.strictEqual(guard.stats().queued, 0);
});

test("a full queue is refused rather than grown without limit", async () => {
  guard.reset();
  const slow = () => new Promise((resolve) => setTimeout(resolve, 50));
  const total = guard.MAX_CONCURRENT_CHECKS + guard.MAX_QUEUED_CHECKS;
  const accepted = Array.from({ length: total }, () => guard.withCostLimit(slow));
  // One more than the machine is willing to hold.
  await assert.rejects(() => guard.withCostLimit(slow), (err) => err.code === "AUTH_BUSY");
  await Promise.all(accepted);
});

test("a failing check still frees its slot", async () => {
  guard.reset();
  await assert.rejects(() => guard.withCostLimit(() => Promise.reject(new Error("nope"))));
  assert.strictEqual(guard.stats().running, 0);
  const out = await guard.withCostLimit(() => Promise.resolve("fine"));
  assert.strictEqual(out, "fine");
});

/* --------------------------------------------------------- the wiring */

test("the login route in index.js actually uses all of it", () => {
  const src = fs.readFileSync(path.join(SRC, "index.js"), "utf8");
  const route = src.slice(src.indexOf('app.post("/api/auth/login"'));
  const body = route.slice(0, route.indexOf('app.post("/api/auth/login/totp"'));

  assert.match(src, /require\("\.\/login-guard"\)/, "the guard is imported");
  assert.match(body, /async \(req, res\)/, "the handler is async");
  assert.match(body, /loginGuard\.check\(/, "the throttle is consulted");
  assert.match(body, /status\(429\)/, "and refuses with 429");
  assert.match(body, /loginGuard\.withCostLimit\(/, "the password check is capped");
  assert.match(body, /auth\.authenticate\(/, "through the real authenticate");
  assert.match(body, /user = await loginGuard\.withCostLimit/, "and awaited");
  assert.match(body, /loginGuard\.fail\(/, "failures are recorded");
  assert.match(body, /loginGuard\.succeed\(/, "and cleared on success");
  assert.ok(!/auth\.authenticate\([^)]*\)[^;]*;\s*\n\s*if \(!user\)/.test(body),
    "no synchronous authenticate left behind");
});

test("nothing in the desk still hashes passwords synchronously", () => {
  const src = fs.readFileSync(path.join(SRC, "auth.js"), "utf8");
  // One deliberate exception: the constant compared against when no
  // account exists, built once at module load.
  const sync = src.split("\n").filter((l) => /bcrypt\.(hashSync|compareSync)/.test(l));
  assert.strictEqual(sync.length, 1, `unexpected synchronous bcrypt: ${sync.join(" | ")}`);
  assert.match(sync[0], /ABSENT_HASH/);
});

test("every caller of the now-async password functions awaits it", () => {
  const src = fs.readFileSync(path.join(SRC, "index.js"), "utf8");
  for (const call of ["auth.createUser(", "auth.setPassword(", "auth.authenticate("]) {
    let from = 0;
    for (;;) {
      const at = src.indexOf(call, from);
      if (at < 0) break;
      const before = src.slice(Math.max(0, at - 40), at);
      // Either awaited directly, or handed to the cost limiter as a
      // thunk - which is itself awaited, and is checked above.
      const fine = /await\s+(\w+\s*=\s*)?$/.test(before) || /\(\s*\)\s*=>\s*$/.test(before);
      assert.ok(fine, `${call} is neither awaited nor capped near: ${src.slice(at - 60, at + 40)}`);
      from = at + call.length;
    }
  }
});
