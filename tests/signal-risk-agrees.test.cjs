/* The percentage the robot decides for itself must read the same on
 * the desk as in the engine.
 *
 * Same arrangement as auto-risk-cap-agrees: one table of cases in
 * tests/fixtures/signal-risk.json, run from both languages. The Python
 * half is engine/tests/test_signal_risk_agrees.py.
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const FIX = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures/signal-risk.json"), "utf8"));

let ok_ = 0, bad = 0;
function ok(cond, what) {
  if (cond) { ok_ += 1; console.log("ok   " + what); }
  else { bad += 1; console.log("  x  " + what); }
}

function liftFn(name) {
  const at = APP.indexOf("function " + name + "(");
  if (at < 0) throw new Error("no function " + name + " in app.js");
  let depth = 0;
  for (let j = APP.indexOf("{", at); j < APP.length; j += 1) {
    if (APP[j] === "{") depth += 1;
    else if (APP[j] === "}") { depth -= 1; if (!depth) return APP.slice(at, j + 1); }
  }
  throw new Error("unterminated " + name);
}

function liftConst(name) {
  const m = new RegExp("\\nconst " + name + " = [^;]+;").exec(APP);
  if (!m) throw new Error("no const " + name + " in app.js");
  return m[0];
}

const box = { Number, Math, console };
vm.createContext(box);
vm.runInContext(
  ["SIGNAL_RISK_FLOOR_PCT", "SIGNAL_RISK_CEIL_PCT", "CONVICTION_WEAK", "CONVICTION_STRONG"]
    .map(liftConst).join("\n")
  + "\n" + [liftFn("autoRiskPct"), liftFn("signalRiskPct")].join("\n")
  + "\nthis.signalRiskPct = signalRiskPct;", box);

/* The desk receives one conviction, already blended by the engine, so
   the averaging half of the rule is reproduced here the way the money
   snapshot does it. */
function conviction(confidence, quality) {
  const reads = [confidence, quality]
    .filter((x) => x !== null && x !== undefined)
    .map((x) => Math.max(0, Math.min(1, Number(x))))
    .filter((x) => x > 0);
  if (!reads.length) return 0.5;
  return reads.reduce((a, b) => a + b, 0) / reads.length;
}

const D = FIX.defaults;
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

console.log("\n— what the robot decides to risk ---------------------------");

for (const c of FIX.cases) {
  const got = box.signalRiskPct(conviction(c.confidence, c.quality), {
    risk_pct_min: D.risk_pct_min,
    risk_pct_max: D.risk_pct_max,
    risk_pct_cap: c.prop,
    risk_pct_floor: D.floor,
    risk_pct_ceil: D.ceil,
  });
  ok(near(got, c.pct), `${c.why} -> ${c.pct}%` + (near(got, c.pct) ? "" : ` (got ${got})`));
}

console.log(`\n${ok_ + bad} checks, ${ok_} passed, ${bad} failed`);
if (bad) process.exit(1);
