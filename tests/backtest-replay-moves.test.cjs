/**
 * The replay has to be visible while it runs, and a named period must
 * cost only the period.
 *
 * Reported: "I run a backtest and it stops moving; when I cancel it,
 * some results come out." Nothing was stuck. Two separate things made
 * a healthy run look dead:
 *
 *   1. The replay reported itself every `total // 50` bars. Two per
 *      cent of the WORK, not of the time, and the robot asks the model
 *      for a read on every bar - minutes of silence on a real window,
 *      with the desk showing a progress bar on zero and no frame.
 *
 *   2. Before the first bar was ever replayed, a named period was
 *      widened to the promised six months and then tested against the
 *      cache by COUNT. bars_for_days counts a day as 24 hours, a forex
 *      week is five days in seven, so a complete cache was always
 *      "short" and every run went back to the terminal for history it
 *      already had.
 *
 * Source-level on the engine side: the replay cannot be driven from
 * Node, and what was wrong was the unit, not a value.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ENGINE = fs.readFileSync(path.join(ROOT, "engine/aurion/backtest/engine.py"), "utf8");
const TRADER = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/trader.py"), "utf8");

let pass = 0, fail = 0;
function check(what, ok, why) {
  if (ok) { pass++; console.log("  ok   " + what); return; }
  fail++;
  console.log("  x    " + what + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

/** A python body from its `def` to the next one at the same indent. */
function body(src, needle, indent) {
  const at = src.indexOf(needle);
  if (at < 0) return "";
  const re = new RegExp("\\n" + " ".repeat(indent) + "(?:async )?def ");
  const m = re.exec(src.slice(at + 10));
  return m ? src.slice(at, at + 10 + m.index) : src.slice(at);
}

const LOOP = (() => {
  const at = ENGINE.indexOf("for i in range(warmup, len(bars)):");
  const m = /\n    (?:async )?def /.exec(ENGINE.slice(at));
  return m ? ENGINE.slice(at, at + m.index) : ENGINE.slice(at);
})();
const BT = body(TRADER, "    async def backtest(self, body", 4);

section("A running replay reports on a clock, not on a bar count");

check("the two-per-cent rule is gone",
  !LOOP.includes("(i - warmup) % step == 0"),
  "two per cent of a slow run is minutes of silence");

check("...and a wall clock decides instead",
  /now_s - last_report >= _REPLAY_EVERY_S/.test(LOOP));

check("the cadence is a fraction of a second",
  (() => {
    const v = Number(ENGINE.split("\n_REPLAY_EVERY_S = ")[1].split("\n")[0]);
    return Number.isFinite(v) && v >= 0.1 && v <= 1.0;
  })(),
  "a screen being fed needs a human cadence");

check("the last bar always reports",
  LOOP.includes("or (i == len(bars) - 1)"),
  "a run ending between two ticks must not leave the desk short of 100%");

check("the trader's own throttle is SHORTER than the replay's cadence",
  (() => {
    const r = body(TRADER, "        def report(done: int, total: int", 8);
    const g = /now - last_sent < ([\d.]+)/.exec(r);
    const c = Number(ENGINE.split("\n_REPLAY_EVERY_S = ")[1].split("\n")[0]);
    return g && Number(g[1]) < c;
  })(),
  "two equal clocks drift and silently drop every other frame");

check("cancelling is still checked on every bar",
  LOOP.indexOf("if should_stop():") < LOOP.indexOf("_REPLAY_EVERY_S"),
  "under the clock, the cancel button would feel broken again");

for (const field of ['"replay_bars"', '"marks"', '"equity_curve"', '"at"']) {
  check("each frame still carries " + field, LOOP.includes(field),
    "the desk draws the replay out of these");
}

section("A named period costs the period, and nothing either side of it");

check("the promised window is the no-period branch only",
  BT.includes('want = at_least_window(timeframe, body.get("bars"))')
  && BT.indexOf("reach = bars_to_cover") < BT.indexOf("want = at_least_window"),
  "applied over a named period it turned a one-week run into a six-month download");

check("a named period sizes its ask from the period plus the run-up",
  BT.includes("want = min(MAX_BARS, reach + RANGE_WARMUP_BARS)"),
  "the replay prepends RANGE_WARMUP_BARS, so they have to be fetchable too");

check("whether to fetch is decided on DATES when a period was named",
  /if asked_from:\s*\n\s*must_fetch = too_recent or not held/.test(BT),
  "a 24h-day count against a 5/7 market calls every complete cache short");

check("...and on a count only when there is no date to decide on",
  BT.includes("must_fetch = len(held) < want"));

check("the replayed window is still clipped to the chosen days",
  BT.includes('window = _slice_bars(bars, body.get("from"), body.get("to"))'),
  "no older bars than asked for, and no newer ones");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
if (fail) { console.log("FAIL"); process.exit(1); }
