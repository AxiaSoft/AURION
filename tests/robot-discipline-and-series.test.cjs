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

/* ───────────── 1. the day brake ───────────── */
section("A losing day stops the robot, not the trader");

check("the rule lives in a module of its own, with no terminal behind it",
  fs.existsSync(path.join(ROOT, "engine/aurion/runtime/discipline.py"))
  && !/^import (MetaTrader5|numpy|pandas)/m.test(DISC)
  && !/from \.\.mt5/.test(DISC),
  "a rule that decides whether money moves has to be testable without a terminal");

check("the brake is asked before anything else on the entry path",
  (() => {
    const body = pyfn("async def _dispatch_signal");
    const brake = body.indexOf("self._discipline_verdict()");
    const approve = body.indexOf("approval.judge(");
    return brake > 0 && approve > brake;
  })(),
  "a day that is already over should not spend a round of judging");

check("it refuses the entry and never touches an open trade",
  (() => {
    const body = pyfn("async def _dispatch_signal");
    const at = body.indexOf("self._discipline_verdict()");
    const near = body.slice(at, at + 900);
    return /_blocked\(/.test(near) && !/close|flatten/.test(near);
  })(),
  "liquidating the book on a bad morning is a worse rule than the one it replaces");

check("the refusal is announced like every other one",
  /\{"discipline": dict\(day\)\}/.test(TRADER),
  "\"the robot is not trading\" needs an answer on the card, not a silence");

check("the day is measured from CLOSED trades, never from floating P/L",
  /def _closed_rows/.test(TRADER) && /closed_only=True/.test(TRADER)
  && /balance_start=self\._day_balance\(\)/.test(TRADER),
  "a brake driven by floating loss fires on a position that was about to come good");

check("the day's base balance is captured once and then held",
  (() => {
    const body = pyfn("def _day_balance");
    return /self\._day_open = \{"day": today/.test(body) && /balance - spent/.test(body);
  })(),
  "a limit measured against a balance that falls with the day can never be reached");

check("the history is not read on every signal",
  /_DAY_CACHE_S/.test(TRADER) && /_day_seen_at/.test(TRADER),
  "a SQLite query per signal is a brake that costs more than it saves");

check("the stand-down clock starts when the brake does, not when the trade closed",
  /self\._brake_since = time\.monotonic\(\)/.test(TRADER),
  "otherwise a streak found after a restart arrives with its cool-off already served");

check("changing the rules frees the robot at once",
  (() => {
    const at = TRADER.indexOf('if "discipline" in body:');
    return at > 0 && /self\._brake_since = 0\.0/.test(TRADER.slice(at, at + 900));
  })(),
  "a trader who has just raised the limit is asking for the robot back now");

check("the setting is persisted and reloaded with the rest of the runtime",
  /"discipline": dict\(getattr\(self, "discipline", None\)/.test(TRADER)
  && /self\.discipline = discipline\.normalise\(runtime\.get\("discipline"\)\)/.test(TRADER));

/* ───────────── 2. the strategies ───────────── */
section("Each strategy is judged on its own recent record");

check("the form table is built from the same read as the day",
  /self\._form_table = discipline\.form\(rows/.test(TRADER));

check("a strategy on poor form has to clear a HIGHER bar",
  /settings=discipline\.apply_form\(/.test(TRADER),
  "the floor is the one lever that costs nothing when it is wrong");

check("...and trades smaller, multiplied with the quality factor rather than fighting it",
  /factor \*= max\(0\.0, min\(1\.0, float\(\(payload\.get\("form"\) or \{\}\)\.get\("size_factor"/.test(TRADER));

check("a strategy that is bleeding over enough trades is stood down",
  /"strategy_form",/.test(TRADER) && /stood down until its record recovers/.test(TRADER));

check("the form only ever RAISES the conviction floor",
  /The floor is only ever RAISED here/.test(DISC),
  "a robot that relaxes its standards for whatever has been winning buys the top of every run");

check("an unknown strategy is not treated as a suspect one",
  /def form_for/.test(DISC) && /"size_factor": 1\.0/.test(DISC),
  "every newly uploaded strategy would otherwise start life half-sized");

check("the desk can see all of it",
  /function disciplineCardHtml/.test(APP) && /"discipline": panel\("discipline"/.test(TRADER),
  "a robot that has stood down looks exactly like a robot with nothing to trade");

check("...and can change the two numbers that matter",
  /API\.post\("\/api\/auto", \{ discipline: body \}\)/.test(APP)
  && /id="dsc-loss"/.test(APP) && /id="dsc-streak"/.test(APP));

check("the card is bound where the robot panel is bound",
  /bindApprovalPanel\(\);\s*\n\s*bindDisciplinePanel\(\);/.test(APP));

check("it has a shape of its own in the stylesheet",
  /\.dsc-row\{/.test(CSS.replace(/\s*\n\s*/g, "")) && /\.dsc-held\{/.test(CSS.replace(/\s*\n\s*/g, "")));

check("every new string is in all three packs, and translated",
  (() => {
    const keys = ["title", "why", "on", "today", "in_row", "daily_loss", "streak",
      "form", "form_hint", "state_good", "state_watch", "state_paused"];
    const en = PACKS.find(([c]) => c === "en")[1].dsc;
    return PACKS.every(([, p]) => p.dsc && keys.every((k) => typeof p.dsc[k] === "string" && p.dsc[k]))
      && PACKS.filter(([c]) => c !== "en").every(([, p]) => keys.every((k) => p.dsc[k] !== en[k]));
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
    return app && css && Number(app[1]) >= 347 && Number(css[1]) >= 299;
  })());

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
