/**
 * The sign-in key is read once, not once per request.
 *
 * Found in the Phase 1 audit (P1-5). auth.secret() did real
 * filesystem work - mkdirSync, chmodSync, existsSync, readFileSync -
 * and verify() calls it, and the auth middleware calls verify() on
 * every authenticated request. Four synchronous syscalls per request
 * on the event loop, for a value that cannot change while the process
 * is alive. The desk polls itself several times a second, so this was
 * latency added to every reply on the same thread that has to answer
 * "close this position".
 *
 * What is pinned here:
 *
 *   1. an existing key file is used as it stands, and a new one is
 *      created when there is none - unchanged behaviour;
 *   2. a created key file is written 0600 and survives a restart,
 *      because a key that changes logs everybody out;
 *   3. the environment still wins, and when it does nothing is
 *      written to disk at all;
 *   4. an empty key file is an error with the path in it, not an
 *      empty string handed to jsonwebtoken;
 *   5. a key that cannot be created fails at boot() rather than at
 *      the first trader's login, and there is NO fallback value;
 *   6. repeated authenticated work touches the filesystem once, and
 *      the value stays the same for the life of the process.
 *
 * Each case runs in its own child process, because the thing under
 * test is per-process caching: proving it from inside the same
 * process would mean adding a reset hook that only tests use.
 *
 *     node tests/auth-secret-cache.test.cjs
 */

"use strict";

const assert = require("node:assert");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const AUTH = path.join(ROOT, "backend", "src", "auth.js");

function tmpData(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `aurion-secret-${label}-`));
}

/**
 * Run a snippet in a fresh node process with its own data directory.
 *
 * The snippet gets `auth` and `DATA` in scope and prints whatever it
 * puts in `out`. Failures come back as text rather than a thrown
 * child-process error so the assertions can read them.
 */
function inChild(dataDir, body) {
  const script = `
    "use strict";
    process.env.AURION_DATA_DIR = ${JSON.stringify(dataDir)};
    const DATA = ${JSON.stringify(dataDir)};
    const auth = require(${JSON.stringify(AUTH)});
    let out = {};
    try {
      ${body}
    } catch (err) {
      out.threw = String((err && err.message) || err);
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const raw = execFileSync(process.execPath, ["-e", script], {
    encoding: "utf8",
    env: { ...process.env, AURION_DATA_DIR: dataDir, AURION_JWT_SECRET: "" },
  });
  return JSON.parse(raw);
}

test("an existing key file is used exactly as it stands", () => {
  const dir = tmpData("existing");
  const file = path.join(dir, "jwt.secret");
  fs.writeFileSync(file, "  deadbeefdeadbeefdeadbeef  \n", "utf8");
  const out = inChild(dir, "out.value = auth.secret();");
  assert.strictEqual(out.threw, undefined);
  // Trimmed, which is how it has always been read.
  assert.strictEqual(out.value, "deadbeefdeadbeefdeadbeef");
  assert.strictEqual(fs.readFileSync(file, "utf8"), "  deadbeefdeadbeefdeadbeef  \n");
});

test("a missing key file is created, and the same value comes back next boot", () => {
  const dir = tmpData("create");
  const first = inChild(dir, "out.value = auth.secret();");
  assert.strictEqual(first.threw, undefined);
  assert.ok(first.value && first.value.length >= 64, "a real key, not an empty string");

  const file = path.join(dir, "jwt.secret");
  assert.ok(fs.existsSync(file), "the key was persisted");

  // The whole point of persisting it: a restart must not log everybody out.
  const second = inChild(dir, "out.value = auth.secret();");
  assert.strictEqual(second.value, first.value);
});

test("a created key file is not world readable", { skip: process.platform === "win32" }, () => {
  const dir = tmpData("mode");
  inChild(dir, "out.value = auth.secret();");
  const mode = fs.statSync(path.join(dir, "jwt.secret")).mode & 0o777;
  assert.strictEqual(mode, 0o600, `expected 0600, got ${mode.toString(8)}`);
});

test("the environment wins and nothing is written to disk", () => {
  const dir = tmpData("env");
  const script = `
    const auth = require(${JSON.stringify(AUTH)});
    process.stdout.write(JSON.stringify({ value: auth.secret() }));
  `;
  const raw = execFileSync(process.execPath, ["-e", script], {
    encoding: "utf8",
    env: { ...process.env, AURION_DATA_DIR: dir, AURION_JWT_SECRET: "injected-by-the-deployment" },
  });
  assert.strictEqual(JSON.parse(raw).value, "injected-by-the-deployment");
  assert.ok(!fs.existsSync(path.join(dir, "jwt.secret")), "no key file beside an injected key");
});

test("an empty key file is reported with its path, not returned as nothing", () => {
  const dir = tmpData("empty");
  fs.writeFileSync(path.join(dir, "jwt.secret"), "   \n", "utf8");
  const out = inChild(dir, "out.value = auth.secret();");
  assert.ok(out.threw, "an empty key must not be handed to jsonwebtoken");
  assert.match(out.threw, /empty/i);
  assert.match(out.threw, /jwt\.secret/);
});

test("a key that cannot be created stops the boot, and invents nothing", { skip: process.platform === "win32" || process.getuid() === 0 }, () => {
  // The data directory itself cannot be created, because its parent
  // refuses it. Making the data directory merely read-only would not
  // test anything: readSecret() chmods it back to 0700, which is
  // deliberate - that is how a directory left with wrong permissions
  // by an installer repairs itself.
  const parent = tmpData("ro");
  fs.chmodSync(parent, 0o500);
  const dir = path.join(parent, "cannot-be-made");
  try {
    const out = inChild(dir, "auth.initSecret(); out.value = auth.secret();");
    assert.ok(out.threw, "an unusable data directory has to be an error");
    assert.strictEqual(out.value, undefined, "there must be no fallback key");
  } finally {
    fs.chmodSync(parent, 0o700);
  }
});

test("repeated authenticated work reads the key file once", () => {
  const dir = tmpData("once");
  fs.writeFileSync(path.join(dir, "jwt.secret"), "a".repeat(96), "utf8");
  // fs.readFileSync is counted for the whole process, so the count is
  // of reads of THIS file only.
  const out = inChild(dir, `
    const fs = require("fs");
    const real = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function (p, ...rest) {
      if (String(p).endsWith("jwt.secret")) reads += 1;
      return real.call(this, p, ...rest);
    };
    const seen = new Set();
    for (let i = 0; i < 50; i += 1) seen.add(auth.secret());
    out.reads = reads;
    out.distinct = seen.size;
  `);
  assert.strictEqual(out.threw, undefined);
  assert.strictEqual(out.reads, 1, "the key file is read once for the life of the process");
  assert.strictEqual(out.distinct, 1, "and the value never changes under it");
});

test("the key is the same before and after boot initialises it", () => {
  const dir = tmpData("consistent");
  const out = inChild(dir, `
    const first = auth.initSecret();
    const again = auth.initSecret();
    out.same = first === again && first === auth.secret();
    out.len = first.length;
  `);
  assert.strictEqual(out.threw, undefined);
  assert.strictEqual(out.same, true);
  assert.ok(out.len >= 64);
});
