/**
 * Loading a backtest's candles must not be dominated by waiting.
 *
 *     node tests/backtest-history-speed.test.cjs
 *
 * Reported: "I want to run a backtest and it loads the candles very,
 * very slowly - even over three months it is terrifyingly slow."
 *
 * It was not the arithmetic. Three months of M5 is about 26 000 bars,
 * and every piece of per-bar work on that path measures in tens of
 * milliseconds. The time was going into waits that nothing needed:
 *
 *  1. A COMPLETE series looked incomplete. util/history.py sizes an
 *     ask in calendar days divided by the bar length and documents
 *     that this is deliberately about 7/5 of the bars a 24/5
 *     instrument can hold. `_short_of` then measured what we have
 *     against that raw ask at 0.67 - so a finished download had to
 *     reach 94% of a number it can only ever reach 71% of. Every
 *     series read as short, and short is what sends the engine to the
 *     expert to sit out `_history_timeout`: up to 25 seconds, three
 *     tries a round, eighteen rounds.
 *
 *  2. Nobody asked the terminal whether there WAS more. It reports its
 *     own depth; being level with it settles the question.
 *
 *  3. Work repeated per round instead of per change: the series merge,
 *     the wire conversion, and a whole-series dict build done before
 *     the decision about whether it was the right series at all.
 *
 * The engine's own measurements live in
 * engine/tests/test_backtest_history_is_not_slow.py. This file is the
 * part that runs in `npm test`: it asserts that the mechanisms are
 * still there, since each one is a thing that was once written and
 * then quietly undone by a later change.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

const BRIDGE = read("engine", "aurion", "mt5", "bridge.py");
const NATIVE = read("engine", "aurion", "mt5", "native.py");
const TRADER = read("engine", "aurion", "runtime", "trader.py");
const HISTORY = read("engine", "aurion", "util", "history.py");

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name + (why ? "  — " + why : "")); }
  else { fail++; console.log("FAIL  " + name + (why ? "  — " + why : "")); }
};
const section = (t) => console.log("\n" + t);

/* A python def's body: from its signature to the next one at the same
   indentation. Never a fixed character count - that shape has cost
   this repository a dozen stale assertions. */
function body(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const indent = " ".repeat(src.slice(0, at).split("\n").pop().length);
  const next = src.indexOf("\n" + indent + "def ", at + signature.length);
  const nextAsync = src.indexOf("\n" + indent + "async def ", at + signature.length);
  const ends = [next, nextAsync].filter((i) => i > 0);
  return src.slice(at, ends.length ? Math.min(...ends) : src.length);
}

section("1. a finished download no longer reads as unfinished");

check("the ask is still the generous, calendar-sized one",
  /deliberately generous/.test(HISTORY) && /7\/5/.test(HISTORY),
  "the correction below only makes sense against an inflated ask");

check("_short_of measures against what the market can fill",
  /_TRADING_WEEK = 5\.0 \/ 7\.0/.test(BRIDGE)
  && /len\(rows\) < want \* cls\._HIST_ENOUGH \* cls\._TRADING_WEEK/.test(BRIDGE),
  "0.67 of a 7/5-inflated ask is 94% of a number only 71% is reachable");

check("...and it still refuses a genuinely short cache",
  (() => {
    /* The arithmetic, here, so the threshold cannot drift silently. */
    const enough = 0.67, week = 5 / 7;
    const short = (held, asked) => held < asked * enough * week;
    return short(3000, 17280) && !short(2800, 3000) && short(1200, 3000)
      && !short(3000, 3000) && !short(Math.round(26000 * 5 / 7), 26000);
  })(),
  "a complete 26 000-bar M5 window must pass, 3000 bars of it must not");

section("2. the terminal is asked whether there is anything to wait for");

check("there is a question to ask",
  /def _terminal_may_have_more\(/.test(BRIDGE));

check("it is answered from the terminal's own report, not from the ask",
  (() => {
    const b = body(BRIDGE, "def _terminal_may_have_more(");
    return /self\.hist_depth\(/.test(b) && /depth\.get\("available"\)/.test(b)
      && /depth\.get\("oldest"\)/.test(b);
  })());

check("silence is never read as a no",
  (() => {
    const b = body(BRIDGE, "def _terminal_may_have_more(");
    return /if not depth or not depth\.get\("at"\):\s*\n\s*return True/.test(b);
  })(),
  "an old expert reports no depth, and that must not stop a download");

check("pull_candles stops asking when there is provably nothing to get",
  /_terminal_may_have_more/.test(body(BRIDGE, "async def pull_candles(")));

check("an answer that stopped growing ends the retry loop",
  /elif attempt \+ 1 < max\(1, int\(tries or 1\)\):/
    .test(body(BRIDGE, "async def pull_candles(")),
  "a caller that asked for three tries always paid for three");

check("the backtest's step loop stops when the archive does",
  /_terminal_may_have_more/.test(body(TRADER, "async def _pull_history_in_steps(")),
  "four barren rounds three seconds apart, for bars nobody has");

check("...and native.candles keeps the rule it already had",
  /the terminal has stopped adding to it/.test(NATIVE));

section("3. work done per change, not per round");

check("the series merge splices the shapes it can prove",
  (() => {
    const b = body(BRIDGE, "def _merge_series(");
    return /return held\[:lo\] \+ list\(fresh\)/.test(b)
      /* The general dictionary-and-sort path is still there for the
         shapes a splice cannot prove. */
      && /by_time: dict\[str, Any\] = \{\}/.test(b) && /sorted\(/.test(b);
  })());

check("the splice only fires when the fresh answer covers the end",
  /if f_first and f_last and h_last and f_last >= h_last:/.test(BRIDGE),
  "a fresh window that stops short would drop the bars after it");

check("an unchanged series is converted to wire format once",
  (() => {
    const b = body(BRIDGE, "async def _wire_bars(");
    return /self\._wire_cache/.test(b) && /hit\[0\] == mark/.test(b);
  })());

check("...and the cached list is copied on the way out",
  /return list\(hit\[1\]\)/.test(BRIDGE),
  "the bus and the archive both get this list; sharing one is a bug waiting");

check("pull_candles names the series so the cache can work",
  /await self\._wire_bars\(rows, key=\(symbol, tf\)\)/.test(BRIDGE));

check("one definition of what makes a series the same series",
  (() => {
    const mark = /def _series_mark\(/.test(BRIDGE);
    const arch = body(BRIDGE, "async def archive_candles(");
    return mark && /mark = self\._series_mark\(rows\)/.test(arch);
  })(),
  "the archive and the wire cache dedupe on the same identity");

check("the backtest does not build the series before it knows it wants it",
  (() => {
    const b = body(TRADER, "async def backtest(self, body");
    return /held = self\.bridge\.candles_of\(symbol, timeframe\)/.test(b)
      && !/bars = \[c\.to_dict\(\) for c in self\.bridge\.candles_of\(/.test(b);
  })(),
  "a quarter of a million dicts built to read a length and one stamp");

section("4. the bar stamp is an index, so it must not be re-spelled");

check("the fast stamp exists and is cached by day",
  /def _utc_stamp\(t: int\) -> str:/.test(NATIVE) && /_STAMP_DAYS/.test(NATIVE));

check("it produces datetime's own spelling",
  /return f"\{date\}T\{hh:02d\}:\{mm:02d\}:\{ss:02d\}\+00:00"/.test(NATIVE),
  "this text is sorted on, archived and matched against - a variant splits a series");

check("the day cache cannot grow without bound",
  /if len\(_STAMP_DAYS\) > 4096:\s*\n\s*_STAMP_DAYS\.clear\(\)/.test(NATIVE));

check("the per-bar column checks were hoisted out of the loop",
  (() => {
    const b = body(NATIVE, "def candles(self, symbol: str, timeframe: str, count: int)");
    return /has_spread = "spread" in names/.test(b)
      && !/if "spread" in row\.dtype\.names/.test(b);
  })());

section("5. nothing about WHAT is replayed has moved");

check("the promise is still six months",
  /HISTORY_DAYS = 180/.test(HISTORY));

check("the per-request fetch budget still clears the desk's proxy",
  /BACKTEST_FETCH_BUDGET_S = 17\.0/.test(TRADER),
  "a reply after 25 s is read as an offline engine");

check("a window the request could not finish is still finished behind it",
  /_fill_history_later|_keep_filling_history/.test(TRADER));

check("the period check that stops a short run being passed off as a full one",
  /_period_shortfall/.test(TRADER));

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
