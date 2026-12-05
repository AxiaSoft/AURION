/**
 * The broken-strategy card is gone, and so is what kept it alive.
 *
 *     node tests/strategy-faults.test.js
 *
 * It used to name any .py in the strategies folder that would not
 * import. Reported: a strategy that had been deleted was still being
 * named there after the desk was closed and reopened - "an error
 * comes up on the strategy page saying this strategy was not found;
 * do not show this error at all."
 *
 * So the card is deleted, its strings are out of the packs, and the
 * engine no longer reports a fault for a file nobody has: deleting a
 * strategy clears its fault, and the snapshot only carries faults
 * whose file is still on disk.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const TRADER = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/trader.py"), "utf8");
const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${c}.json`), "utf8"))]);

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try {
    const note = fn();
    pass++;
    console.log("ok   " + name + (note ? "  \u2014 " + note : ""));
  } catch (e) {
    failures.push(name);
    console.log("  x  " + name + "  \u2014 " + e.message);
  }
};
const must = (c, m) => { if (!c) throw new Error(m); };

check("the desk has no broken-strategy card at all", () => {
  must(!/function strategyFaultCards/.test(APP), "the builder is still there");
  must(!/strategyFaultCards\(\)/.test(APP), "something still calls it");
  must(!/st-broken/.test(APP), "the markup is still there");
  return "no card, no call, no markup";
});

check("its styles went with it", () => {
  must(!/\.st-broken/.test(CSS), "dead rules left in the sheet");
  return "sheet clean";
});

check("and its words are out of all three packs", () => {
  for (const [code, p] of PACKS) {
    must(!(p.strategies || {}).broken_title, `${code}: broken_title is still there`);
    must(!(p.strategies || {}).broken_hint, `${code}: broken_hint is still there`);
  }
  return "en + fa + ar";
});

check("deleting a strategy clears any fault recorded against it", () => {
  const at = TRADER.indexOf("async def delete_strategy");
  must(at > 0, "delete_strategy is missing");
  const body = TRADER.slice(at, at + 2000);
  must(/self\._clear_strategy_fault\(name\)/.test(body),
    "a deleted strategy goes on being reported as broken");
  return "cleared on delete";
});

check("a fault for a file that is gone is not published", () => {
  const at = TRADER.indexOf('"faults": sorted(');
  must(at > 0, "the snapshot no longer carries faults at all");
  const body = TRADER.slice(at, at + 600);
  must(/\.exists\(\)/.test(body),
    "faults outlive the files they were recorded for");
  return "filtered by what is on disk";
});

/* The engine keeps recording them - the log is the right place for a
   file that will not import, and the desk is not. */
check("the engine still notes them for its log", () => {
  must(/def _note_strategy_fault/.test(TRADER), "the engine stopped noticing");
  return "still logged";
});

console.log("");
if (failures.length) {
  console.log(`${failures.length} of ${pass + failures.length} checks failed`);
  process.exit(1);
}
console.log(`${pass} checks passed`);
