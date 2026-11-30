/* A password containing half an emoji used to kill the desk.
 *
 * bcryptjs's UTF-16 to UTF-8 encoder does not terminate on an unpaired
 * surrogate; it allocates until the process aborts. Unauthenticated,
 * one POST, no account needed. This is the regression test, and it is
 * here rather than only in the parity harness because the parity
 * harness does not run without .NET and this hole is in the JavaScript
 * that ships today.
 *
 * It asserts the guard, not bcrypt: calling bcrypt on the raw input is
 * the thing that crashes, so a test that did it would take the test
 * runner down with it.
 */
"use strict";
const assert = require("assert");
const auth = require("../backend/src/auth.js");

const SURROGATE = /[\uD800-\uDFFF]/;

const lethal = ["\ud83d", "\udd10", "a\ud83db", "\ud83d\ud83d", "pass\udd10word",
                "\udfff", "\ud800".repeat(10)];
for (const bad of lethal) {
  const safe = auth.bcryptSafe(bad);
  assert.ok(!SURROGATE.test(safe),
    `a lone surrogate survived the guard: ${JSON.stringify(bad)} -> ${JSON.stringify(safe)}`);
  assert.strictEqual(safe.length, bad.length,
    "the guard replaces, it does not delete - lengths must match");
}

/* Valid input must be untouched, or the guard would silently change
   every emoji password in the field into a different one. */
for (const good of ["🔐🔑", "آرین", "password", "", "\uFFFD", "e\u0301", "中文", "a".repeat(200)]) {
  assert.strictEqual(auth.bcryptSafe(good), good,
    `the guard altered a valid password: ${JSON.stringify(good)}`);
}

/* And the pair must not be broken apart by a greedy regex. */
assert.strictEqual(auth.bcryptSafe("\ud83d\udd10\ud83d"), "🔐\uFFFD",
  "a valid pair followed by a lone high surrogate: keep the pair, replace the stray");
assert.strictEqual(auth.bcryptSafe("\udd10\ud83d\udd10"), "\uFFFD🔐",
  "a lone low surrogate followed by a valid pair");

console.log("lone-surrogate: the login path cannot be made to abort the process.");
