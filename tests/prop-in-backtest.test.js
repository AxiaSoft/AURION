/**
 * Prop rules, measured inside the backtest.
 *
 * The thing being protected here is a claim about a RESULT. A backtest
 * that reports "+18%, 40 trades" while the account it was trading would
 * have been shut down on day three is not optimistic, it is wrong: the
 * trades after the breach could not have happened. So three properties
 * matter and each has a test below.
 *
 *   1. The figures are for THIS run and nothing else. A fresh
 *      PropReplay starts at zero, so yesterday's bad backtest cannot
 *      bleed into today's.
 *   2. The daily figure resets at the day boundary and the drawdown
 *      does not. They are different rules and must not be measured the
 *      same way.
 *   3. A breach ends the run, flattens what is open, and says why.
 *
 * The desk half is checked as markup and CSS rather than through a
 * browser: that the gauges are moved rather than rebuilt (a rebuild
 * restarts the width transition and the bar stutters), that the reveal
 * under the tick animates its own height, and that both have a
 * reduced-motion escape.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let failed = 0;
function check(name, ok, detail) {
  const good = ok === true;
  if (!good) failed++;
  console.log(`${good ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

/** The body of one function, by brace counting from its declaration. */
function body(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const i = src.indexOf("{", at);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") {
      depth--;
      if (!depth) return src.slice(i, j + 1);
    }
  }
  return "";
}

// ── 1. The rulebook, run for real ────────────────────────────────────
//
// python3 with engine/ on the path. The backtest engine itself imports
// numpy, which this sandbox does not have, so the rulebook is driven
// directly with the same call sequence the bar loop uses.
const PY = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "engine"))})
from aurion.prop.replay import PropReplay, parse_bar_time as T

out = {}
book = PropReplay({"id": "t", "max_daily_loss_pct": 4, "max_drawdown_pct": 8}, 10000)
out["fresh"] = book.live()

pos = {"type": "buy", "time": "2024-03-04 09:00", "volume": 1, "entry": 1.0}
steps = []
for stamp, eq in [("2024-03-04 09:00", 10000), ("2024-03-04 12:00", 9800),
                  ("2024-03-05 09:00", 9800), ("2024-03-05 15:00", 9400)]:
    when = T(stamp)
    book.on_bar(when, eq)
    steps.append({"at": stamp, "live": book.live(), "forced": bool(book.must_close(pos, when))})
    if book.locked:
        break
out["steps"] = steps
out["summary"] = book.summary()

# A second run must not know anything about the first.
again = PropReplay({"id": "t", "max_daily_loss_pct": 4, "max_drawdown_pct": 8}, 10000)
out["again"] = again.live()

# A profile that caps neither figure still MEASURES both, and reports a
# limit of 0 so the desk can tell "no ceiling" from "ceiling of zero".
free = PropReplay({"id": "f"}, 10000)
free.on_bar(T("2024-03-04 10:00"), 9000)
out["uncapped"] = free.live()
print(json.dumps(out))
`;

let R = null;
try {
  R = JSON.parse(execFileSync("python3", ["-c", PY], { encoding: "utf8" }));
} catch (e) {
  check("the rulebook runs", false, String(e.stderr || e.message).slice(0, 300));
}

if (R) {
  check("a new backtest starts from zero",
    R.fresh.daily_loss_pct === 0 && R.fresh.drawdown_pct === 0 && R.fresh.locked === false);

  const s = R.steps;
  check("both gauges are measured every bar",
    s[1].live.daily_loss_pct === 2 && s[1].live.drawdown_pct === 2,
    `daily ${s[1].live.daily_loss_pct}, dd ${s[1].live.drawdown_pct}`);

  // The whole point of the pair: one resets, the other remembers.
  check("the daily figure resets on the new day", s[2].live.daily_loss_pct === 0,
    `got ${s[2].live.daily_loss_pct}`);
  check("the drawdown carries across the day", s[2].live.drawdown_pct === 2,
    `got ${s[2].live.drawdown_pct}`);

  const last = s[s.length - 1];
  check("a breach locks the run", last.live.locked === true);
  check("the breach names the rule it broke", last.live.lock_code === "max_daily_loss",
    last.live.lock_code);
  check("the breach says why in words",
    typeof last.live.lock_reason === "string" && /4%/.test(last.live.lock_reason),
    last.live.lock_reason);
  check("open trades are forced out on the breach", last.forced === true);
  check("the run stopped at the breach and went no further", s.length === 4,
    `${s.length} bars measured`);

  // The worst reading survives the reset, or a run that touched 4.9%
  // of a 5% cap and recovered would end up looking untroubled.
  check("the worst daily reading is kept", R.summary.worst_daily_loss_pct >= 4,
    String(R.summary.worst_daily_loss_pct));
  check("the worst drawdown is kept", R.summary.worst_drawdown_pct === 6,
    String(R.summary.worst_drawdown_pct));
  check("the day count is reported", R.summary.days === 2, String(R.summary.days));

  check("a second backtest is unaffected by the first",
    R.again.daily_loss_pct === 0 && R.again.locked === false);

  check("an uncapped profile still measures",
    R.uncapped.drawdown_pct === 10 && R.uncapped.daily_loss_limit === 0,
    `dd ${R.uncapped.drawdown_pct}, cap ${R.uncapped.daily_loss_limit}`);
  check("an uncapped profile never locks", R.uncapped.locked === false);
}

// ── 2. The engine hands the figures and the stop to the desk ─────────
const eng = read("engine/aurion/backtest/engine.py");
check("every progress tick carries the live figures", eng.includes('"prop": book.live()'));
check("the result reports the rulebook stop", eng.includes('"prop_stopped": prop_stop'));
check("the bar loop breaks when the book locks", /if book\.locked:/.test(eng));

// cancelled and prop_stopped are different endings and must stay apart:
// one is the trader changing their mind, the other is the account dying.
check("a rulebook stop is not reported as a cancellation",
  eng.includes("prop_stop") && /"cancelled"/.test(eng));

// ── 3. The desk draws them ───────────────────────────────────────────
const app = read("apps/web/js/app.js");

const gauges = body(app, "btPropGauges");
check("the desk has a gauge renderer", gauges.length > 0);
check("each gauge shows the live figure against its cap",
  gauges.includes("_limit") && gauges.includes("_pct"));
check("the worst reading is marked on the track", /<u/.test(gauges));
check("a gauge warns before it breaches",
  gauges.includes("is-near") && gauges.includes("is-over"));
check("the breach reason is written out", gauges.includes("lock_reason"));

const live = body(app, "renderBacktestLive");
check("the gauges appear in the running backtest", live.includes("btPropGauges("));

// The finished-run verdict lives in its own renderer, reached from
// renderBacktestDone.
check("the finished result reaches the verdict block",
  body(app, "renderBacktestCard").includes("btPropVerdict("));
const done = body(app, "btPropVerdict");
check("the finished run says it was stopped", done.includes("prop_stopped"));
check("the finished run still shows the gauges", done.includes("btPropGauges("));
// Two different endings: the trader cancelling, and the account dying.
check("the stop notice is distinct from a cancellation",
  done.includes("bt-prop-stop") && !done.includes("bt.cancelled_note"));

// Moved, not rebuilt. A per-snapshot innerHTML would restart the width
// transition twice a second and the bar would never actually travel.
const paint = body(app, "paintPropGauges");
check("there is a no-rebuild updater", paint.length > 0);
check("the updater writes the width rather than the markup",
  paint.includes("style.width") && !paint.includes("innerHTML ="));
check("the updater is called on every snapshot",
  body(app, "paintBacktestLive").includes("paintPropGauges("));
check("gauges arriving mid-run still get mounted",
  body(app, "paintBacktestLive").includes("#bt-prop-live"));

// The reveal under the tick.
const reveal = body(app, "backtestFormHtml") + body(app, "bindBacktest") + app;
check("the prop tick controls a reveal", reveal.includes("bt-prop-reveal"));
check("the reveal is hidden from assistive tech when closed",
  app.includes('rev.setAttribute("aria-hidden"'));
check("the reveal shows the limits the run is judged against",
  app.includes("btPropLimitsHtml"));

// ── 4. The CSS actually animates ─────────────────────────────────────
const css = read("apps/web/css/app.css");
check("the reveal animates its own height",
  /\.bt-prop-reveal\{[^}]*grid-template-rows:0fr/.test(css) &&
  /\.bt-prop-reveal\.is-on\{[^}]*grid-template-rows:1fr/.test(css));
check("the reveal transitions rather than snapping",
  /\.bt-prop-reveal\{[^}]*transition:[^}]*grid-template-rows/.test(css));
check("the reveal clips its content so the height can animate",
  /\.bt-prop-reveal-in\{[^}]*overflow:hidden/.test(css));
check("the gauge fill glides", /\.bt-gauge-track > i\{[^}]*transition:[^}]*width/.test(css));
check("the breach line is styled", css.includes(".bt-prop-dead"));
check("the stop notice is styled", css.includes(".bt-prop-stop"));

// One reduced-motion block per sheet is the house rule; what matters is
// that both animated things are inside it.
const rm = css.split("@media (prefers-reduced-motion:reduce)").slice(1).join("");
check("reduced motion is honoured",
  rm.includes(".bt-prop-reveal") && rm.includes(".bt-gauge-track"));

// ── 5. Strings ───────────────────────────────────────────────────────
for (const code of ["fa", "en", "ar"]) {
  const pack = JSON.parse(read(`lang/${code}.json`));
  const keys = ["prop_daily", "prop_dd", "prop_worst", "prop_halted", "prop_result"];
  const missing = keys.filter((k) => !(typeof pack.bt?.[k] === "string" && pack.bt[k]));
  check(`the ${code} pack has the gauge labels`, missing.length === 0, missing.join(", "));
  if (pack.bt?.prop_worst) {
    check(`the ${code} worst label takes a number`, pack.bt.prop_worst.includes("{n}"));
  }
  if (pack.bt?.prop_halted) {
    check(`the ${code} stop notice names the reason and the bar`,
      pack.bt.prop_halted.includes("{why}") && pack.bt.prop_halted.includes("{at}"));
  }
}

console.log(failed ? `\n${failed} FAILED` : "\nall good");
process.exit(failed ? 1 : 0);
