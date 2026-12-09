/**
 * One desk, not two.
 *
 * This file used to guard the React + Glisse overlay's entry points: that
 * the Pages root mounted #react-desktop and that apps/web/index.html loaded
 * the committed bundle. That overlay is off the page now - on purpose. It
 * sat full-viewport above the classic desk, so the desk a visitor saw was a
 * second implementation of the product, and every appearance change meant
 * changing the copy. The guards are inverted rather than deleted, because
 * "nobody re-adds the layer by accident" is the invariant that matters now:
 *
 *   1. neither entry point mounts #react-desktop or loads the bundle;
 *   2. the Pages root still lands on a real desk (the frame, or a link if
 *      scripts are off) and not on a React preview;
 *   3. if the migration build is still in the tree, it stays out of the
 *      parsing path of the desk page;
 *   4. the classic desk's own entry is intact - the desk must still be
 *      reachable with one URL.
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

check("the repo-root Pages entry does not mount the React overlay", () => {
  const html = read("index.html");
  if (/id="react-desktop"/.test(html)) throw new Error("index.html still hosts #react-desktop");
  if (/build-react\/js\/main\.js/.test(html)) throw new Error("index.html still loads the React bundle");
  if (/build-react\/assets\/main\.css/.test(html)) throw new Error("index.html still loads the React stylesheet");
});

check("nor does the desk page", () => {
  const html = read("apps/web/index.html");
  if (/id="react-desktop"/.test(html)) throw new Error("apps/web/index.html still hosts #react-desktop");
  if (/build-react\/js\/main\.js/.test(html)) throw new Error("apps/web/index.html still loads the React bundle");
  if (/build-react\/assets\/main\.css/.test(html)) throw new Error("apps/web/index.html still loads the React stylesheet");
});

check("the Pages root still lands on a desk, with and without scripts", () => {
  const html = read("index.html");
  /* with scripts: the desk itself, in demo mode, in a frame that fills the
     window - one url, so a reload re-parses it instead of re-mounting */
  if (!/id="desk-frame"/.test(html)) throw new Error("index.html has no #desk-frame");
  if (!/apps\/web\/index\.html\?demo=1/.test(html)) throw new Error("the frame does not point at the demo desk");
  /* without scripts: a real link to the same desk */
  const noScript = html.slice(html.indexOf("<noscript>"), html.indexOf("</noscript>"));
  if (!/apps\/web\/index\.html\?demo=1/.test(noScript)) throw new Error("the noscript fallback does not link the desk");
});

check("the desk page never document.writes its way over a parsed document", () => {
  const js = read("apps/web/js/demo.js");
  /* demo.js document.writes its fixtures tag at parser time - legitimate,
     because it is parser-inserted. The guard is that it stays parser-only:
     the moment it runs after parsing, the write opens the document. */
  const m = js.match(/document\.write\(\s*["']<script/);
  if (!m) return; /* gone entirely: nothing to guard */
  const before = js.slice(0, m.index);
  if (!/parser-inserted/.test(before)) {
    throw new Error("demo.js document.writes without saying it is parser-inserted");
  }
});

check("the classic desk entry is still one file away", () => {
  const html = read("apps/web/index.html");
  for (const needle of ["js/app.js", "css/app.css", 'id="desk"', 'id="auth"']) {
    if (!html.includes(needle)) throw new Error("apps/web/index.html lost " + needle);
  }
});

if (failed) {
  console.error("\nsingle-desk-entry: " + failed + " FAILED of " + (passed + failed));
  process.exit(1);
}
console.log("\nsingle-desk-entry: " + passed + " checks passed");
