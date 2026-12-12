/**
 * The round the trader asked for in four sentences.
 *
 *   1. "Take the trades that make money, not the ones that lose -
 *      losses happen, but not a whole losing day."
 *   2. "Use the strategies we give it properly and take the best
 *      trades out of them."
 *   3. "Do not trade on signals that have not formed and have not
 *      been approved."
 *   4. "When the EA drops the desk re-downloads a chart it already
 *      had, the charts get mixed up on a restart, downloads should be
 *      faster, and a hundred live charts must not slow anything down."
 *
 *     node tests/robot-discipline-and-series.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const CSS = read("apps/web/css/app.css");
const HTML = read("apps/web/index.html");
const TRADER = read("engine/aurion/runtime/trader.py");
const BTE = read("engine/aurion/backtest/engine.py");
const BTROBOT = read("engine/aurion/backtest/robot.py");
const DISC = read("engine/aurion/runtime/discipline.py");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);
const Series = require("../apps/web/js/series-cache.js");

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);
/** A JS function body, to the next top-level function. */
const fn = (sig) => {
  const at = APP.indexOf(sig);
  if (at < 0) return "";
  const next = APP.indexOf("\nfunction ", at + sig.length);
  return APP.slice(at, next < 0 ? at + 8000 : next);
};
/** A Python method body, to the next def at the same indent. */
const pyfn = (sig) => {
  const at = TRADER.indexOf(sig);
  if (at < 0) return "";
  const next = TRADER.indexOf("\n    def ", at + sig.length);
  const nextAsync = TRADER.indexOf("\n    async def ", at + sig.length);
  const end = Math.min(...[next, nextAsync].filter((x) => x > 0).concat([at + 9000]));
  return TRADER.slice(at, end);
};

/* ───────────── 1 & 2. the record, as evidence ───────────── */
section("The robot's own record is read back into its prediction");

check("the rule lives in a module of its own, with no terminal behind it",
  fs.existsSync(path.join(ROOT, "engine/aurion/runtime/discipline.py"))
  && !/^import (MetaTrader5|numpy|pandas)/m.test(DISC)
  && !/from \.\.mt5/.test(DISC),
  "arithmetic that steers money has to be testable without a terminal");

check("there is no day brake and no cool-off anywhere on the entry path",
  !/_discipline_verdict/.test(TRADER)
  && !/_brake_since/.test(TRADER)
  && !/def verdict\(/.test(DISC)
  && !/cool_off_minutes/.test(DISC),
  "taken out at the trader's word: the losing day was an example of a bad "
  + "outcome, not a rule they wanted obeyed");

check("...and no strategy can be stood down either",
  !/"strategy_form",/.test(TRADER) && !/"paused"/.test(DISC),
  "what was asked for is a stronger read, not more ways to refuse");

check("the record is worked out BEFORE the read, because the read is made of it",
  (() => {
    const body = pyfn("async def _dispatch_signal");
    const form = body.indexOf("self._strategy_form(tag)");
    const read = body.indexOf("self.signal_quality(");
    return form > 0 && read > form;
  })());

check("a strategy's profit factor is one of the votes in the score",
  (() => {
    const body = pyfn("def signal_quality");
    return /form_edge = form_row\.get\("edge"\)/.test(body) && /vote\(0\.8, float\(form_edge\)/.test(body);
  })());

check("so is the instrument's own recent record",
  (() => {
    const body = pyfn("def signal_quality");
    return /self\._symbol_edge\(symbol\)/.test(body);
  })()
  && /def _symbol_edge/.test(TRADER),
  "the spread, the session and the instrument's behaviour are shared by every "
  + "strategy trading it, and none of them can see that alone");

check("break-even is neither for nor against",
  /0\.5 \+ 0\.5 \* span/.test(DISC));

check("too thin a record casts NO vote, rather than a guessed one",
  /if not enough or pf is None:\s*\n\s*return None/.test(DISC),
  "a guess dressed as a number would dilute every other read");

check("a small sample being loud is capped",
  /math\.log\(value, 4\.0\)/.test(DISC) && /max\(-1\.0, min\(1\.0/.test(DISC),
  "a profit factor of six over twenty trades is one good run");

check("poor form still means a smaller position and a higher bar",
  /settings=discipline\.apply_form\(/.test(TRADER)
  && /factor \*= max\(0\.0, min\(1\.0, float\(\(payload\.get\("form"\) or \{\}\)\.get\("size_factor"/.test(TRADER));

check("the form only ever RAISES the conviction floor",
  /The floor is only ever RAISED here/.test(DISC),
  "a robot that relaxes its standards for whatever has been winning buys the top of every run");

check("an unknown strategy is not treated as a suspect one",
  /def form_for/.test(DISC) && /"size_factor": 1\.0/.test(DISC));

check("the desk reports the record and offers nothing to set",
  /function disciplineCardHtml/.test(APP)
  && !/id="dsc-loss"/.test(APP) && !/id="dsc-streak"/.test(APP)
  && !/id="dsc-on"/.test(APP) && !/function bindDisciplinePanel/.test(APP),
  "a card with a brake's switch on it implies a brake that is no longer there");

check("...and no longer claims the robot can be held",
  !/dsc-held/.test(APP) && !/dsc\.st_held/.test(APP));

check("the card still shows today and each strategy's form",
  /id="dsc-net"/.test(APP) && /id="dsc-rows"/.test(APP) && /function formRowHtml/.test(APP));

check("every string it uses is in all three packs, and translated",
  (() => {
    const keys = ["title", "why", "today", "trades", "wins", "form", "form_hint",
      "form_empty", "pf", "state_good", "state_watch", "st_trading"];
    const en = PACKS.find(([c]) => c === "en")[1].dsc;
    return PACKS.every(([, p]) => p.dsc && keys.every((k) => typeof p.dsc[k] === "string" && p.dsc[k]))
      && PACKS.filter(([c]) => c !== "en").every(([, p]) => keys.every((k) => p.dsc[k] !== en[k]));
  })());

check("and the strings the brake used are gone from every pack",
  PACKS.every(([, p]) => !p.dsc.daily_loss && !p.dsc.streak && !p.dsc.state_paused));

/* ───────── the backtest decides with the same settings ───────── */
section("A backtest answers for the robot the trader has configured");

check("the replay is handed the robot's settings, not just the lot rule",
  /self\._backtest_robot_settings\(\)/.test(TRADER)
  && /def _backtest_robot_settings/.test(TRADER),
  "reported: \"I changed the settings and the equity curve showed the same thing\"");

check("...and those settings are the live ones, read as the run starts",
  (() => {
    const body = pyfn("def _backtest_robot_settings");
    return /min_signal_quality/.test(body) && /"conviction"/.test(body)
      && /smart_filters/.test(body) && /"discipline"/.test(body);
  })());

check("the replay decides with the SAME modules the live engine decides with",
  /from \.\.runtime import conviction as approval/.test(BTROBOT)
  && /from \.\.runtime import discipline, reentry/.test(BTROBOT),
  "a second implementation would drift, and drifting away from the robot it "
  + "claims to test is the one thing a backtest must not do");

check("the quality floor, the approval stage and the re-entry brakes all apply",
  /self\.min_quality and score < self\.min_quality/.test(BTROBOT)
  && /approval\.judge\(/.test(BTROBOT)
  && /reentry\.setup_fingerprint/.test(BTROBOT));

check("the entry path in the replay asks them before sizing anything",
  (() => {
    const at = BTE.indexOf("rules.allow(");
    const size = BTE.indexOf("size = self._entry_volume(");
    return at > 0 && size > at;
  })());

check("a strategy bleeding inside the run goes in smaller there too",
  /size = round\(max\(0\.01, size \* float\(form_factor\)\), 2\)/.test(BTE));

check("the stand-down after a loss is measured in bars, which a replay can do exactly",
  /rules\.note_close\(/.test(BTE) && /def note_close/.test(BTROBOT));

check("a signal with no confidence is not judged on an invented one",
  /score = None if raw in \(None, ""\)/.test(BTROBOT),
  "inventing a zero would silently refuse every strategy that publishes no confidence");

check("the result says which settings it used and what they refused",
  /"robot": rules\.summary\(\)/.test(BTE) && /def summary/.test(BTROBOT));

check("an older engine's result draws no panel rather than a panel of zeroes",
  /if \(!rb\) return "";/.test(fn("function btRobotVerdict(bt)")));

check("the desk shows it under the result",
  /\$\{btRobotVerdict\(bt\)\}/.test(APP) && /function btRobotVerdict/.test(APP));

check("every refusal the engine can name has a sentence in all three packs",
  (() => {
    const codes = ["low_quality", "low_conviction", "not_confirmed", "cooldown",
      "same_setup", "chased", "forming_bar", "not_approved"];
    const en = PACKS.find(([c]) => c === "en")[1].btr;
    return PACKS.every(([, p]) => p.btr && codes.every((c) => typeof p.btr["r_" + c] === "string"))
      && PACKS.filter(([c]) => c !== "en").every(([, p]) =>
        codes.every((c) => p.btr["r_" + c] !== en["r_" + c]));
  })());

/* ───────────── 3. formed, and approved ───────────── */
section("Nothing unformed and nothing unapproved reaches the broker");

check("execute() checks it again, in the one function every order passes through",
  (() => {
    const body = pyfn("async def execute");
    return /if bool\(request\.get\("forming"\)\) and not allow_forming/.test(body)
      && /verdict\.get\("ok"\) is False/.test(body);
  })(),
  "the dispatcher is a long path with several ways in, and a new one must not be able "
  + "to reach the broker with half a candle behind it");

check("a trade the trader asked for is untouched by it",
  (() => {
    const body = pyfn("async def execute");
    return /not in \{"desk", "manual", "api"\}/.test(body);
  })(),
  "a human pressing buy is acting on a price, not on an unfinished bar");

check("the forming rule still cannot be switched off by the approval toggle",
  (() => {
    const conv = read("engine/aurion/runtime/conviction.py");
    const at = conv.indexOf("if forming and not cfg[\"allow_forming\"]");
    const off = conv.indexOf("if not cfg[\"enabled\"]");
    return at > 0 && off > at;
  })(),
  "turning approval off returns the robot to trading closes, not to trading half-candles");

/* ───────────── 4. the charts ───────────── */
section("The desk downloads what it does not have, and nothing else");

check("the decision is a function, in a file with no DOM in it",
  typeof Series.plan === "function" && !/document\.|fetch\(/.test(read("apps/web/js/series-cache.js")));

check("a series the desk already holds and is current is not downloaded again",
  (() => {
    const now = Date.UTC(2026, 9, 5, 10, 14, 0);
    const bars = [];
    for (let i = 20; i >= 0; i -= 1) {
      bars.push({ time: new Date(now - i * 900000).toISOString(), symbol: "EURUSD", c: 1 });
    }
    return Series.plan(bars, { symbol: "EURUSD", timeframe: "M15", want: 20, nowMs: now }).mode === "none";
  })(),
  "this is the EA-drop report: it had the chart and asked for it again");

check("a series a few bars behind asks for the tail, not the month",
  (() => {
    const now = Date.UTC(2026, 9, 5, 12, 0, 0);
    const bars = [];
    for (let i = 60; i >= 3; i -= 1) {
      bars.push({ time: new Date(now - i * 900000).toISOString(), symbol: "EURUSD" });
    }
    const job = Series.plan(bars, { symbol: "EURUSD", timeframe: "M15", want: 50, nowMs: now });
    return job.mode === "topup" && job.count < 15;
  })());

check("...and the tail covers more than the gap, so the last held bar is corrected",
  (() => {
    const now = Date.UTC(2026, 9, 5, 12, 0, 0);
    const bars = [];
    for (let i = 60; i >= 4; i -= 1) bars.push({ time: new Date(now - i * 900000).toISOString() });
    const job = Series.plan(bars, { timeframe: "M15", want: 50, nowMs: now });
    return job.count > job.age;
  })(),
  "the bar most likely to have changed since it was stored is the one that was forming");

check("a gap too wide to patch is a full download, not a hole in the chart",
  (() => {
    const now = Date.UTC(2026, 9, 5, 12, 0, 0);
    const bars = [];
    for (let i = 2000; i >= 1000; i -= 1) bars.push({ time: new Date(now - i * 900000).toISOString() });
    return Series.plan(bars, { timeframe: "M15", want: 900, nowMs: now }).mode === "full";
  })());

check("bars belonging to another symbol are never topped up onto",
  (() => {
    const now = Date.UTC(2026, 9, 5, 10, 0, 0);
    const bars = [{ time: new Date(now - 900000).toISOString(), symbol: "XAUUSD" },
      { time: new Date(now).toISOString(), symbol: "XAUUSD" }];
    return Series.plan(bars, { symbol: "EURUSD", timeframe: "M15", want: 2, nowMs: now }).mode === "full";
  })(),
  "this is the \"charts get mixed up\" report, and a patch would make it invisible");

check("nothing held means the whole history",
  Series.plan([], { timeframe: "M15", want: 500, nowMs: Date.now() }).mode === "full");

check("a head that cannot be dated is treated as unknown, not as fresh",
  Series.plan([{ time: "not a date" }], { timeframe: "M15", want: 1, nowMs: Date.now() }).mode === "full");

check("a naive timestamp is read as UTC, as every writer in this system means it",
  Series.barMs({ time: "2026-10-05T10:00:00" }) === Date.UTC(2026, 9, 5, 10, 0, 0),
  "read as local time it would put the head of the chart hours out and invent a gap");

check("merging a tail duplicates nothing and keeps the order",
  (() => {
    const held = [{ time: "2026-10-05T10:00:00Z", c: 1 }, { time: "2026-10-05T10:15:00Z", c: 2 }];
    const tail = [{ time: "2026-10-05T10:15:00Z", c: 9 }, { time: "2026-10-05T10:30:00Z", c: 3 }];
    const out = Series.mergeTail(held, tail);
    return out.length === 3 && out[1].c === 9 && out[2].c === 3;
  })(),
  "the fresh copy of an overlapping bar is the finished one");

check("merging an empty tail changes nothing and does not share the array",
  (() => {
    const held = [{ time: "2026-10-05T10:00:00Z" }];
    const out = Series.mergeTail(held, []);
    return out.length === 1 && out !== held;
  })());

check("a hundred charts fit, and the ones on screen are never evicted",
  (() => {
    const store = {};
    for (let i = 0; i < 100; i += 1) store["SYM" + i + "|M15"] = { bars: new Array(2000), at: i };
    const drop = Series.evict(store, { maxSeries: 120, maxBars: 400000, keep: ["SYM0|M15"] });
    return drop.length === 0;
  })());

check("...and past both budgets the least recently used goes first",
  (() => {
    const store = {};
    for (let i = 0; i < 130; i += 1) store["SYM" + i + "|M15"] = { bars: new Array(100), at: i };
    const drop = Series.evict(store, { maxSeries: 120, maxBars: 400000, keep: ["SYM0|M15"] });
    return drop.length === 10 && !drop.includes("SYM0|M15") && drop.includes("SYM1|M15");
  })());

check("a bar budget evicts even when the count is fine",
  (() => {
    const store = { a: { bars: new Array(300000), at: 1 }, b: { bars: new Array(300000), at: 2 } };
    return Series.evict(store, { maxSeries: 120, maxBars: 400000, keep: [] }).includes("a");
  })(),
  "ten series of fifty thousand bars is the other way to run out of memory");

/* ───────────── the desk uses it ───────────── */
section("The desk is wired to all of that");

check("pickMarket asks the planner before it downloads anything",
  (() => {
    const body = fn("async function pickMarket(symbol, timeframe, opts)");
    return /lib\.plan\(held, \{ symbol, timeframe, want: marketCount, nowMs: Date\.now\(\) \}\)/.test(body)
      && body.indexOf("AurionSeries") < body.indexOf('API.post("/api/market"');
  })());

check("a current series costs no request at all",
  /if \(job\.mode === "none"\) \{/.test(fn("async function pickMarket(symbol, timeframe, opts)")));

check("a top-up that does not agree it is this symbol's falls back to the full download",
  (() => {
    const body = fn("async function pickMarket(symbol, timeframe, opts)");
    return /barsSaySeries\(rows, symbol\)/.test(body);
  })());

check("the cache holds a hundred series, bounded by bars as well as by count",
  /const SERIES_CACHE_MAX = 120;/.test(APP) && /const SERIES_CACHE_BARS = 400000;/.test(APP));

check("eviction keeps the chart on screen and every open arrangement cell",
  (() => {
    const body = fn("function rememberSeries(symbol, timeframe, bars)");
    return /openCellSeriesKeys\(\)/.test(body) && /lib\.evict\(S\.series/.test(body);
  })(),
  "evicting a chart that is on screen is how it comes to re-download its own history");

check("series-cache.js is on the page, before app.js",
  (() => {
    const a = HTML.indexOf("js/series-cache.js");
    const b = HTML.indexOf("js/app.js");
    return a > 0 && b > a;
  })());

check("the files touched here carry a fresh cache stamp",
  (() => {
    const app = /js\/app\.js\?v=desk(\d+)/.exec(HTML);
    const css = /css\/app\.css\?v=desk(\d+)/.exec(HTML);
    return app && css && Number(app[1]) >= 351 && Number(css[1]) >= 300;
  })());

/* ───────── the crash a prop backtest threw ───────── */
section("The prop ladder repaint no longer takes the desk down");

check("the stage's name is read off the row being drawn",
  (() => {
    const body = fn("function paintPropLadder(host, gain, dead)");
    return /\$\{r\.name \|\| I18N\.t\("prop\.stage_n"/.test(body) && !/\bsg\./.test(body);
  })(),
  "it said `sg`, which does not exist in that function - the name belongs to the "
  + "editor's loop further up the file and was copied in with the line");

check("...and the repaint still returns what its callers read",
  /return read;\n\}/.test(fn("function paintPropLadder(host, gain, dead)")),
  "paintPropGauges decides from it whether a stage has just been passed");

check("every surviving `sg` belongs to a loop that declares it",
  (() => {
    const lines = APP.split("\n");
    const hits = lines
      .map((line, i) => [line, i])
      .filter(([line]) => /(^|[^.\w$])sg\s*\./.test(line));
    /* Walk back a few lines for the `(sg)` or `sg =>` that binds it. */
    return hits.every(([, i]) =>
      lines.slice(Math.max(0, i - 12), i + 1).some((l) => /\(\s*sg\s*[,)]|\bsg\s*=>/.test(l)));
  })(),
  "a stray `sg` copied out of the stage editor crashed every prop repaint");

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
