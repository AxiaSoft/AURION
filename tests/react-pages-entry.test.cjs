/**
 * Additive guards for the React + Glisse migration entry points.
 *
 * The classic suite keeps its contracts on apps/web/index.html and the
 * Vanilla modules. This file adds the invariants that the migration
 * introduces - it weakens nothing:
 *
 *   1. the repo-root Pages entry mounts the React desktop into
 *      #react-desktop and loads the committed bundle;
 *   2. the committed bundle exists, mounts React, and carries no
 *      non-ASCII bytes (the no-emoji contract extends to built assets);
 *   3. apps/web/index.html injects the same committed artifacts with
 *      stable (hash-free) names, and adds no duplicate injections;
 *   4. the bundle is wired to the classic desk's persistence contract
 *      (aurion.* localStorage keys) so both builds agree on state.
 *   5. the bundle carries the classic desk's live /api read + write
 *      contract (snapshot poll, close order, flatten) so the Command
 *      Center is a real desk, not a picture of one.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log("PASS  " + name); }
  catch (err) { failed++; console.error("FAIL  " + name + "\n      " + String(err.message || err)); }
};

check("the repo-root Pages entry mounts #react-desktop", () => {
  const html = read("index.html");
  if (!/id="react-desktop"/.test(html)) throw new Error("index.html has no #react-desktop host");
  if (!/build-react\/js\/main\.js/.test(html)) throw new Error("index.html does not load the committed bundle");
  if (!/build-react\/assets\/main\.css/.test(html)) throw new Error("index.html does not load the committed stylesheet");
});

check("the committed bundle exists and mounts React", () => {
  const js = read("apps/web/build-react/js/main.js");
  if (!js.includes("__aurionReactRoot")) throw new Error("bundle does not set window.__aurionReactRoot");
  if (!js.includes("react-desktop")) throw new Error("bundle does not target #react-desktop");
  if (js.length < 100000) throw new Error("bundle is suspiciously small (" + js.length + " bytes)");
});

check("the committed bundle is pure ASCII", () => {
  const js = read("apps/web/build-react/js/main.js");
  for (const ch of js) {
    const n = ch.codePointAt(0);
    if (n > 127) throw new Error("non-ASCII byte U+" + n.toString(16) + " in the bundle");
  }
});

check("apps/web/index.html injects the same artifacts exactly once", () => {
  const html = read("apps/web/index.html");
  const jsRefs = (html.match(/build-react\/js\/main\.js/g) || []).length;
  const cssRefs = (html.match(/build-react\/assets\/main\.css/g) || []).length;
  if (jsRefs !== 1) throw new Error("expected exactly 1 bundle reference, got " + jsRefs);
  if (cssRefs !== 1) throw new Error("expected exactly 1 stylesheet reference, got " + cssRefs);
  if (!/id="react-desktop"/.test(html)) throw new Error("apps/web/index.html does not host #react-desktop");
});

check("the bundle shares the classic desk's aurion.* persistence keys", () => {
  const js = read("apps/web/build-react/js/main.js");
  for (const key of ["aurion.view", "aurion.theme", "aurion.glass", "aurion.perf", "aurion.lang"]) {
    if (!js.includes(key)) throw new Error("bundle does not reference " + key);
  }
});

check("the bundle carries the classic /api Command Center contract", () => {
  const js = read("apps/web/build-react/js/main.js");
  for (const needle of ["/api/snapshot", "/api/health", "/api/meta", "/api/order", "/api/flatten", "/api/profile/settings", "/api/strategies/toggle"]) {
    if (!js.includes(needle)) throw new Error("bundle does not reference " + needle);
  }
});

if (failed) {
  console.error("\nreact-pages-entry: " + failed + " FAILED of " + (passed + failed));
  process.exit(1);
}
console.log("\nreact-pages-entry: " + passed + " checks passed");
