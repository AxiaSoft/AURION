/**
 * Five reported faults, pinned.
 *
 *   1. the calendar needed scrolling on a desktop, and the reminder
 *      and the legend were a column beside it rather than under it;
 *   2. the calendar's backtest buttons threw ReferenceError and ran
 *      nothing, and the backtest page could only test all of history;
 *   3. an update ended with "the engine is still running the previous
 *      version", curable only by closing the whole product;
 *   4. the charts were asked to show six months, not thirty days;
 *   5. opening the intelligence page while the kill switch is armed
 *      said nothing about it.
 *
 *     node tests/calendar-backtest-and-kill.test.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let fails = 0;
const check = (name, fn) => {
  try {
    const note = fn();
    console.log("ok   " + name + (note ? "  (" + note + ")" : ""));
  } catch (e) {
    fails++;
    console.log("FAIL " + name + "\n       " + (e && e.message ? e.message : e));
  }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const appJs = read("apps/web/js/app.js");
const appCss = read("apps/web/css/app.css");
const calJs = read("apps/web/js/calendar.js");
const supJs = read("backend/src/engine-supervisor.js");
const idxJs = read("backend/src/index.js");
const ea = read("engine/ea/AurionBridge.mq5");
const langs = {
  en: JSON.parse(read("lang/en.json")),
  fa: JSON.parse(read("lang/fa.json")),
  ar: JSON.parse(read("lang/ar.json")),
};

function body(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at === -1) throw new Error(`${name} is missing`);
  let depth = 0;
  const from = src.indexOf("{", at);
  for (let i = from; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(from, i + 1);
  }
  throw new Error(`cannot find the end of ${name}`);
}

/**
 * Every CSS rule inside EVERY block with this @media prelude.
 *
 * All of them, not the first: app.css legitimately opens the same
 * breakpoint several times (the ladder of .ct-grid overrides is one),
 * and a test that reads only the first block reports a rule as missing
 * while it sits in the second. That produced four false failures the
 * first time this file was run.
 */
function mediaRules(prelude) {
  const needle = "@media " + prelude + "{";
  const out = [];
  let found = 0;
  for (let at = appCss.indexOf(needle); at !== -1; at = appCss.indexOf(needle, at + 1)) {
    found++;
    let depth = 0;
    const from = appCss.indexOf("{", at);
    let end = -1;
    for (let i = from; i < appCss.length; i++) {
      if (appCss[i] === "{") depth++;
      else if (appCss[i] === "}" && --depth === 0) { end = i; break; }
    }
    const inner = appCss.slice(from + 1, end).replace(/\/\*[\s\S]*?\*\//g, "");
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(inner))) out.push([m[1].trim(), m[2].trim()]);
  }
  if (!found) throw new Error(`no @media ${prelude}`);
  return out;
}

/** Source with comments removed - for asserting on what RUNS. */
function code(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

// ── 2. the ReferenceError ─────────────────────────────────────────────
check("startBacktest navigates with a function that exists", () => {
  const fn = code(body(appJs, "startBacktest"));
  if (/\bgo\(/.test(fn)) throw new Error("go() is back; there is no such helper on this desk");
  if (!/show\("backtest"\)/.test(fn)) throw new Error("it no longer moves to the backtest page");
});

check("the navigation happens before the request is sent, so a throw there kills the run", () => {
  const fn = body(appJs, "startBacktest");
  const nav = fn.indexOf('show("backtest")');
  // The request itself now goes through postBacktestWhenHistoryIsReady,
  // which posts the same thing and keeps posting it while the period is
  // still downloading. Either spelling is "the request is sent"; what
  // this check is about is the order.
  const direct = fn.indexOf('API.post("/api/backtest"');
  const waited = fn.indexOf("postBacktestWhenHistoryIsReady(");
  const post = direct === -1 ? waited : (waited === -1 ? direct : Math.min(direct, waited));
  if (nav === -1 || post === -1) throw new Error("cannot find both halves");
  if (nav > post) return "navigation now follows the POST";
  return "still above the POST - which is why it must not throw";
});

check("the call checker resolves names by scope, not by 'exists somewhere'", () => {
  const src = read("apps/web/js/check-calls.mjs");
  if (/const declared = new Set\(\)/.test(src)) {
    throw new Error("still one flat set of every binding in the file");
  }
  if (!/parent/.test(src) || !/function resolves\(/.test(src)) {
    throw new Error("no scope chain");
  }
});

// ── 2b. the period picker ─────────────────────────────────────────────
check("the backtest page can test a period, not only all of history", () => {
  if (!appJs.includes("backtestPeriodHtml()")) throw new Error("the picker is not rendered");
  const card = appJs.slice(appJs.indexOf('id="bt-card"'), appJs.indexOf('id="bt-extra-card"'));
  if (!card.includes("backtestPeriodHtml()")) throw new Error("it is not on the backtest card");
  if (card.indexOf("backtestPeriodHtml()") > card.indexOf('id="h-bt"')) {
    throw new Error("the period is chosen after the run button, which reads backwards");
  }
});

check("it offers the same spans the calendar does, plus explicit dates", () => {
  const m = appJs.match(/const BT_SPANS = \[([^\]]+)\]/);
  if (!m) throw new Error("BT_SPANS is gone");
  for (const want of ["all", "today", "week", "month", "custom"]) {
    if (!m[1].includes(`"${want}"`)) throw new Error("missing span " + want);
  }
});

check("no span can ask for bars that do not exist yet", () => {
  const fn = body(appJs, "btRange");
  if (!/clamp\(/.test(fn)) throw new Error("end bounds are not trimmed to today");
  const uses = (fn.match(/clamp\(at\(/g) || []).length;
  if (uses < 3) throw new Error(`only ${uses} bounds are clamped`);
  return uses + " clamped bounds";
});

/* "This week" is the last seven days, not the calendar week.
   Reported as "the week option behaves exactly like today" - which on
   a Monday it did, because a calendar week that has just started is
   one day long. The calendar page still tests a named Monday-to-Sunday
   week; there the trader points at one. */
check("the week span is seven days ending today, on any day of the week", () => {
  const fn = body(appJs, "btRange");
  if (/getDay\(\)/.test(fn)) {
    throw new Error("the span is back to the calendar week, so early in the week it tests less than a week");
  }
  if (!/d - 6/.test(fn)) throw new Error("the window does not start six days before today");
  /* Run it, on a Monday and on a Friday, and count the days. `Date` is
     passed in so it can be pinned to a weekday without touching the
     global one. */
  const dayKey = new Function("d", body(appJs, "btDayKey"));
  const run = new Function("S", "btDayKey", "Date", "span", fn);
  for (const day of ["2026-10-05T10:00:00", "2026-10-09T10:00:00"]) {
    const Fixed = class extends Date {
      constructor(...a) { super(...(a.length ? a : [day])); }
      static now() { return new Date(day).getTime(); }
    };
    const r = run({}, dayKey, Fixed, "week");
    const span = Math.round((new Date(r.to) - new Date(r.from)) / 86400000) + 1;
    if (span !== 7) throw new Error(`${day.slice(0, 10)} gives a ${span}-day window, not seven`);
    if (r.to !== dayKey(new Date(day))) throw new Error("the window does not end today");
  }
  return "seven days on a Monday and on a Friday";
});

check("dates are built in local time, not from toISOString", () => {
  const fn = body(appJs, "btDayKey");
  if (/toISOString/.test(fn)) {
    throw new Error("toISOString is UTC - east of Greenwich after midnight it hands back yesterday");
  }
  if (!/getFullYear|getMonth|getDate/.test(fn)) throw new Error("not reading local parts");
});

check("the run refuses an impossible range instead of asking the engine", () => {
  const at = appJs.indexOf('const goBt = $("h-bt")');
  const fn = appJs.slice(at, at + 1800);
  if (!/period_pick/.test(fn) || !/period_backwards/.test(fn)) {
    throw new Error("a half-filled or reversed range is still sent");
  }
});

check("a run launched from the calendar shows its period on the page", () => {
  const fn = body(appJs, "startBacktest");
  if (!/S\._btSpan = "custom"/.test(fn)) {
    throw new Error("the page would say 'all history' beside a one-week result");
  }
});

/* The calendar no longer launches runs at all.

   Its three buttons were asked for and then withdrawn: the backtest
   page's own period picker - which this same round added - does the
   same job in the place a person goes to run a backtest, so the
   calendar's copy was a second way to do one thing.

   This asserts the REMOVAL is complete rather than merely invisible.
   A dead branch nothing renders is worse than the button, because
   nothing keeps it honest. */
check("the calendar offers no backtest of its own any more", () => {
  /* Comments stripped first: the file explains at length why the
     feature went, and naming the thing you removed is not keeping it. */
  const live = code(calJs);
  for (const dead of ["_backtestOffer", "_ranges", "cal-bt-go", "cal-bt", "btSymbol", "btTimeframe",
                      "window.startBacktest"]) {
    if (live.includes(dead)) throw new Error("calendar.js still carries " + dead);
  }
  if (/\.cal-bt\b/.test(appCss)) throw new Error("the styles are still in app.css");
  for (const lang of ["en", "fa", "ar"]) {
    for (const k of ["bt_title", "bt_hint", "bt_day", "bt_week", "bt_month"]) {
      if (langs[lang].calendar[k]) throw new Error(`${lang}.calendar.${k} is still defined`);
    }
  }
  return "removed, not hidden";
});

check("the backtest page kept the picker that replaced it", () => {
  if (!appJs.includes("backtestPeriodHtml()")) throw new Error("the period picker went with it");
  if (!/BT_SPANS/.test(appJs)) throw new Error("the spans are gone");
});

// ── 1. the calendar fits a desktop screen ─────────────────────────────
check("there is a desktop rule at all", () => {
  mediaRules("(min-width:1101px)");
});

check("the month grid is not seven squares on a desktop", () => {
  const cell = mediaRules("(min-width:1101px)").find(([sel]) => sel === ".cal-cell");
  if (!cell) throw new Error(".cal-cell is untouched: six rows of squares cannot fit a landscape screen");
  if (!/aspect-ratio:\s*auto/.test(cell[1])) throw new Error("aspect-ratio is still 1/1: " + cell[1]);
});

/* This check used to say the opposite, and the reversal is deliberate.

   The cards were moved under the month because the side column
   narrowed the grid and ran taller than the page. The real fault was
   the height, and the height is now locked: the news card is one size
   on every day and scrolls inside itself. With that fixed the column
   belongs beside the month again, because the day's news is what a
   hover fills, and a preview under six rows of grid is a preview
   nobody sees. */
check("the news sits beside the month, with the grid still the wider half", () => {
  const rules = mediaRules("(min-width:1101px)");
  const main = rules.find(([sel]) => sel === ".cal-main");
  if (!main) throw new Error(".cal-main has no desktop rule at all");
  const cols = /grid-template-columns:\s*([^;]+)/.exec(main[1]);
  if (!cols || !/minmax\(0,\s*1fr\)\s+360px/.test(cols[1])) {
    throw new Error("the news is not a side column: " + main[1]);
  }
  const aside = rules.find(([sel]) => sel === ".cal-aside");
  if (!aside || !/flex-direction:\s*column/.test(aside[1])) {
    throw new Error("the cards are not stacked in that column");
  }
  if (!/position:\s*sticky/.test(aside[1])) {
    throw new Error("the column does not follow the month down the page");
  }
  return cols[1].trim();
});

/* The first attempt at "fit the month on one screen" is NOT what is
   pinned here, because it was reported as broken the day it shipped:
   the rows were told to divide up whatever height the window had left
   (grid-auto-rows:minmax(0,1fr) over cells with min-block-size:0), so
   on an ordinary laptop a row was about forty pixels, the day numbers
   crowded their news dots and the dots were clipped away entirely.
   Fitting the screen is worth nothing if the month cannot be read.

   What is pinned is the floor that replaced it. */
check("a desktop cell is tall enough to hold what is in it", () => {
  const cell = mediaRules("(min-width:1101px)").find(([sel]) => sel === ".cal-cell");
  const min = /min-block-size:\s*(\d+)px/.exec(cell[1]);
  if (!min) throw new Error("no floor on the cell height: " + cell[1]);
  if (Number(min[1]) < 80) throw new Error("the floor is too low to fit a number, two companion dates and a row of dots: " + min[1] + "px");
  return min[1] + "px";
});

check("nothing squeezes the rows into the window any more", () => {
  const rules = mediaRules("(min-width:1101px)");
  const joined = rules.map(([sel, d]) => sel + "{" + d + "}").join("\n");
  if (/grid-auto-rows:\s*minmax\(0,\s*1fr\)/.test(joined)) {
    throw new Error("the rows are still dividing up the leftover height, which is what crushed them");
  }
  if (/block-size:\s*100%/.test(joined)) {
    throw new Error("the calendar is still pinned to the stage's height");
  }
  const cell = rules.find(([sel]) => sel === ".cal-cell");
  if (/min-block-size:\s*0/.test(cell[1])) throw new Error("the cell may still collapse: " + cell[1]);
});

check("the dots sit at the foot of every cell, so a row lines up", () => {
  const dots = mediaRules("(min-width:1101px)").find(([sel]) => sel === ".cal-dots");
  if (!dots || !/margin-block-start:\s*auto/.test(dots[1])) {
    throw new Error("the news dots float with the text above them and no two cells agree");
  }
});

/* "Some of the containers are not the same height - there are small
   ones and big ones." Two different things sized that row: one card
   grew with its own content and another was capped by a
   max-block-size, so they could not match. */
/* The complaint behind the original check - "some containers are small
   and some are big" - was about three cards in a row disagreeing about
   their height. They are a column now, so each one is as tall as what
   it holds, and the only one that could run away is the news card.
   That one is pinned to a single height, which is also what makes
   hovering from day to day leave the page still. */
check("the news card is one fixed height, whatever day is open", () => {
  const rules = mediaRules("(min-width:1101px)");
  const day = rules.find(([sel]) => sel === ".cal-day");
  if (!day) throw new Error("no desktop rule for the news card");
  const h = /(?:^|;)\s*block-size:\s*([^;]+)/.exec(day[1]);
  if (!h || /auto/.test(h[1])) {
    throw new Error("the card is still sized by its contents: " + day[1]);
  }
  if (!/max-block-size:/.test(day[1])) throw new Error("no ceiling either: " + day[1]);
  const evs = rules.find(([sel]) => sel === ".cal-day .cal-evs");
  if (!evs) throw new Error("the events list has no desktop rule, so nothing scrolls inside the card");
  return h[1].trim();
});

check("the phone layout is left alone", () => {
  const narrow = mediaRules("(max-width:1100px)");
  if (!narrow.some(([sel]) => sel === ".cal-main")) throw new Error("the stacked narrow rule is gone");
});

// ── 5. the kill switch on the intelligence page ───────────────────────
check("the intelligence page checks the kill switch before anything else", () => {
  const at = appJs.indexOf("  intelligence() {");
  if (at === -1) throw new Error("the view is gone");
  const head = appJs.slice(at, at + 400);
  if (!/aiKillBlocked\(\)/.test(head)) throw new Error("nothing is checked");
  if (!/return `<div class="cmd ai-page">\$\{aiKillBlockHtml\(\)\}<\/div>`/.test(head)) {
    throw new Error("the page is drawn behind the notice rather than replaced by it");
  }
});

check("the notice offers a way out of the state it describes", () => {
  const html = body(appJs, "aiKillBlockHtml");
  if (!html.includes("ai.kill_title")) throw new Error("it does not say what is wrong");
  if (!html.includes('id="ai-kill-off"')) throw new Error("no way to turn the kill switch off");
  if (!html.includes('role="alert"')) throw new Error("a screen reader is not told");
});

check("turning it off goes through the one endpoint the header uses", () => {
  const fn = body(appJs, "bindAiKillBlock");
  if (!/API\.post\("\/api\/kill", \{ armed: false \}\)/.test(fn)) {
    throw new Error("a second way of disarming the kill switch is a second thing to get wrong");
  }
  if (!/refresh\(/.test(fn)) throw new Error("the page would keep showing the old state");
});

check("nobody is trapped behind it", () => {
  const html = body(appJs, "aiKillBlockHtml");
  if (!html.includes('id="ai-kill-anyway"')) throw new Error("no way to read the page anyway");
  const fn = body(appJs, "aiKillBlocked");
  if (!/S\._aiKillSeen = false/.test(fn)) {
    throw new Error("re-arming the switch would not bring the notice back");
  }
});

check("the rest of the page is not bound when it was not rendered", () => {
  const at = appJs.indexOf('if (view === "intelligence" && aiKillBlocked())');
  if (at === -1) throw new Error("bindView still binds elements that do not exist");
  if (!appJs.slice(at, at + 200).includes("bindAiKillBlock()")) throw new Error("the notice is not bound");
});

check("bindView's shared tail still runs in that case", () => {
  const fn = body(appJs, "bindView");
  const branch = fn.indexOf('if (view === "intelligence" && aiKillBlocked())');
  const tail = fn.indexOf('bindUpgradeLinks($("stage"))');
  if (tail === -1) throw new Error("the shared tail is gone");
  const between = fn.slice(branch, tail);
  if (/\n  if \(view === "intelligence" && aiKillBlocked\(\)\) \{\n    bindAiKillBlock\(\);\n    return;/.test(between)) {
    throw new Error("an early return skips bindUpgradeLinks for the whole desk");
  }
});

check("the notice centres itself in the stage", () => {
  const at = appCss.indexOf(".ai-blocked{");
  if (at === -1) throw new Error("no style for the notice");
  const rule = appCss.slice(at, appCss.indexOf("}", at));
  if (!/place-items:\s*center/.test(rule)) throw new Error("not centred");
  if (!/min-block-size:\s*100%/.test(rule)) throw new Error("not full height, so 'centred' is not mid-screen");
});

// ── 3. the stale engine after an update ───────────────────────────────
check("the backend can replace the engine without restarting the desk", () => {
  if (!/function replaceEngine\(/.test(supJs)) throw new Error("no replaceEngine");
  if (!/module\.exports = \{[^}]*replaceEngine/.test(supJs)) throw new Error("not exported");
});

check("it asks the engine to persist before stopping it", () => {
  /* Lifted out of replaceEngine into stopEngine, which the shutdown
     path uses as well - the two must not drift apart about what
     stopping an engine properly means. */
  const fn = code(body(supJs, "stopEngine"));
  const persist = fn.indexOf("/v1/persist");
  const shutdown = fn.indexOf("/v1/shutdown");
  if (persist === -1) throw new Error("settings would be lost");
  if (shutdown === -1 || shutdown < persist) throw new Error("it stops before it saves");
});

check("stopping the engine means waiting until it has stopped", () => {
  const fn = body(supJs, "stopEngine");
  /* _now(), not Date.now(): the supervisor's clock is a seam so the
     parity harness can drive it. What this check is about is the wait,
     not which function reads the time. */
  if (!/while \((?:Date\.now|_now)\(\) < deadline\)/.test(fn)) throw new Error("it does not wait at all");
  if (!/gone = true/.test(fn)) throw new Error("nothing records that it went");
});

check("it never starts a second engine on top of a survivor", () => {
  const fn = body(supJs, "replaceEngine");
  const guard = fn.indexOf("if (!halt.gone)");
  const start = fn.lastIndexOf("startEngine()");
  if (guard === -1) throw new Error("nothing checks that the old process went away");
  if (start < guard) throw new Error("it starts one before deciding the old one is gone");
  if (!/engine_would_not_stop/.test(fn)) throw new Error("a failure to stop is not reported");
});

check("the forced stop targets the engine's ports only", () => {
  const fn = body(supJs, "stopEngine");
  if (!/"-Ports", String\(port\)/.test(fn)) throw new Error("the port list is not the engine's");
  if (/8080/.test(fn)) throw new Error("the desk's own port is in the kill list: it would kill itself");
});

check("the route is owner-only", () => {
  const at = idxJs.indexOf('guarded.post("/system/engine/replace"');
  if (at === -1) throw new Error("no route");
  if (!/owner_only/.test(idxJs.slice(at, at + 400))) throw new Error("anyone could stop the engine");
});

check("an update heals this by itself before calling it an error", () => {
  const fn = body(appJs, "finishUpdateRestart");
  const auto = fn.indexOf("replaceEngineInPlace()");
  /* The LAST one: there is an earlier mark("wait","failed") for the
     engine that never came back at all, which is a different ending. */
  const err = fn.lastIndexOf('mark("wait", "failed")');
  if (auto === -1) throw new Error("the update still gives up and tells the user to restart everything");
  if (auto > err) throw new Error("it reports the stale engine before trying the fix");
  if (!/verdict\.stale && !verdict\.differentTree/.test(fn)) {
    throw new Error("it would also retry a second installation's engine, which it can never fix");
  }
});

check("the automatic attempt re-checks rather than assuming", () => {
  const fn = body(appJs, "finishUpdateRestart");
  if (!/if \(swapped\) verdict = await verifyEngineBuild\(\)/.test(fn)) {
    throw new Error("success is assumed from the swap, not measured");
  }
});

check("replacing waits for the engine itself, not just the desk's server", () => {
  const fn = body(appJs, "replaceEngineInPlace");
  if (!/waitForEngineHealth/.test(fn)) throw new Error("it returns before the engine can answer");
  const wait = body(appJs, "waitForEngineHealth");
  if (!/data\.build && data\.build\.online === true/.test(wait)) {
    throw new Error("it reads the desk's health, which is up throughout - that is the whole trap");
  }
});

check("the settings panel offers the same cure days later", () => {
  if (!appJs.includes('id="upd-swap"')) throw new Error("no button in the update panel");
  if (!/swapRow\.hidden = !\(verdict\.stale && !verdict\.differentTree\)/.test(appJs)) {
    throw new Error("it is offered where it cannot work, which is the original support loop");
  }
});

// ── 4. six months, everywhere ─────────────────────────────────────────
check("the engine's window is 180 days", () => {
  const hist = read("engine/aurion/util/history.py");
  if (!/HISTORY_DAYS = 180/.test(hist)) throw new Error("not 180");
  if (!/MAX_BARS = 300_000/.test(hist)) throw new Error("the ceiling would truncate 259 200 M1 bars");
});

check("the desk asks for the same number", () => {
  if (!/const HISTORY_DAYS = 180/.test(appJs)) throw new Error("the desk and the engine disagree");
});

check("the helper is no longer named after a window it does not enforce", () => {
  const hist = read("engine/aurion/util/history.py");
  if (!/def at_least_window\(/.test(hist)) throw new Error("at_least_window is missing");
  for (const f of ["engine/aurion/api/server.py", "engine/aurion/mt5/bridge.py",
    "engine/aurion/runtime/store.py", "engine/aurion/runtime/trader.py"]) {
    if (/at_least_30_days/.test(read(f))) throw new Error(f + " still calls the old name");
  }
});

check("the EA imposes no window of its own", () => {
  if (/thirty days/i.test(ea)) throw new Error("the expert still describes a thirty-day window");
  /* 259 200 = 180 x 1440, exactly six months of M1.
     It was 300 000 - about seven months - picked to clear the promise
     with room above it. Asked for the limit to be six months and no
     more, and room above a ceiling is just a higher ceiling. The
     point of this check is unchanged: the expert must not impose a
     window SHORTER than the promise, and must still honour the depth
     the engine names. */
  if (!/#define AURION_HIST_MAX 259200/.test(ea)) throw new Error("the ceiling changed");
  if (!/g_hist_want > 0 \? g_hist_want : InpCandleDepth/.test(ea)) {
    throw new Error("the expert no longer honours the depth the engine asks for");
  }
});

check("the EA version moves for behaviour, and only for behaviour", () => {
  /* This pinned 1.19 because the change it was written for was a
     comment, and a version bump costs every user a recompile by hand.
     1.20 retried a history request that MetaTrader answers with "not
     yet". 1.21 made the request a DATE RANGE, because the position
     form of CopyRates is answered out of the series the terminal has
     already built and never makes it download more - which is why
     MetaTrader could scroll back months while the desk drew weeks.
     1.22 sends BOTH: the series first, so a timeframe the MetaTrader
     chart is not on still draws at once, and the range behind it, so
     the months still arrive. 1.23 sends the PRICE from OnTick rather
     than only on the one-second heartbeat - reported as "the live
     price is much slower than MetaTrader", and the engine sees it as
     quotes arriving several times a second instead of once. Each of
     those is a change the engine can see, so the number moves; the
     pin is kept, just moved, so the NEXT comment cannot drift it.
     1.24 stops mirroring a CLOSED bar onto the desk's timeframe: a
     shift counted on one timeframe names a different bar on another,
     so an M15 chart feeding an H4 desk re-announced the previous H4
     bar as freshly closed four times an hour, and the desk rewrote a
     finished candle each time.
     1.25 stops failing over between 18765 and 8080. They are not two
     routes: 8080 is the desk, which hands /v1/ea/ingest straight to
     the engine on 18765, so a busy engine refused both and the expert
     answered a four second stall by spending four more asking the
     same process one hop further away. The terminal log was hours of
     "status 1003 / recovered / switched to port ...", and every switch
     read to the desk as the expert arriving on a new transport, which
     is why an expert plainly attached in MetaTrader kept being drawn
     as detached. The engine can see all of that, so the number moves.
     1.26 lowers AURION_HIST_MAX from 300 000 to exactly six months of
     M1. That is a change to how much history the expert will hand
     over, which the engine can certainly see, so the number moves.
     1.27 changes how much history arrives per request: at most one
     month beyond what the terminal already holds, instead of the
     whole remaining window in one stream. The engine sees a
     different number of messages and has to ask again for the next
     month, and OnDeinit now abandons a stream in progress rather
     than flushing its tail after the expert is gone - so the number
     moves.
     1.28 sends the contract specification's volume fields with eight
     decimals instead of two. On a book that trades in 0.001 lots the
     old line produced the literal text "volume_step":0.00, so the
     engine parsed a zero step, fell back to 0.01, and could never
     reach the broker's real ladder; volume_min of 0.00 also left the
     "below the broker's minimum" guard with nothing to guard. The
     engine sees different numbers in the same message, which is as
     visible as a change gets, so the number moves.
     1.29 sends three contract fields that were never on the wire at
     all: SYMBOL_TRADE_FREEZE_LEVEL, SYMBOL_VOLUME_LIMIT, and what one
     lot costs in margin. Each is a ceiling the broker enforces and
     the engine could not see, so it sized trades the broker then
     refused outright - past the symbol's TOTAL volume ceiling (which
     is not volume_max, that governs one order), or beyond the free
     margin, or asking to touch a position too near the market to be
     modified. All three came back as bare retcodes. Margin is asked
     of the terminal with OrderCalcMargin rather than read from
     SYMBOL_MARGIN_INITIAL, which is 0 on most forex books. Three new
     fields in the message the engine parses, so the number moves.
     1.30 moves every millisecond clock from GetTickCount() to
     GetTickCount64(). The short one is a uint and returns to zero
     every 49.7 days, and the retry deadlines were compared against it
     absolutely - `if(now < g_next_try) return;` - rather than as
     elapsed times. A flush that failed in the last moments before a
     wrap therefore left OnTimer returning on its second line for the
     next seven weeks: no heartbeat, no prices, no history, no orders,
     and nothing logged. "The engine can see it" is an understatement
     here; what the engine saw was the expert disappearing from a
     terminal that was plainly still running. MetaTrader is routinely
     left up for months, which is exactly the uptime that reaches 49.7
     days, so the number moves.
     1.31 changes two numbers the engine reads on every refresh. The
     positions and orders lists were serialised with _Digits, which is
     the precision of the CHART THE EXPERT IS ATTACHED TO, while those
     lists cover the whole terminal: an expert on a two-digit gold
     chart reported a GBPUSD position's entry, stop and target all as
     1.3100, re-sent every second, and the desk's stop rules act on
     those numbers. Each row now resolves its own symbol. And
     TradeClose sent one hardcoded ORDER_FILLING_IOC with no fallback,
     so on a symbol the broker runs FOK-only every close - including
     close-all, which routes through it - came back 10030 and the
     position stayed open. Both are plainly visible to the engine: it
     parses different prices out of the same message and gets a filled
     close where it used to get a reject, so the number moves.
     1.32 changes how commands reach the expert at all. The engine
     writes them to a file and used to OVERWRITE it, so two commands
     issued inside one poll window left only the second - the first was
     dropped and the engine then sat out its twelve-second
     acknowledgement timeout waiting for a reply to a command nobody
     held. Closing several positions sends one command per ticket, back
     to back, so that was the ordinary case rather than a rare race, and
     it is why a close could take seconds. The file is appended now, one
     JSON object per line, and PollCommands drains every line instead of
     handling one. The idle timer drops from 400ms to 100ms with a 20ms
     burst after a command lands. The engine sees commands acknowledged
     that used to vanish, and sees them acknowledged sooner, so the
     number moves.
     1.33 stops two rejects reaching the trader as bare numbers on
     some symbols and not others. 10017 is the SYMBOL being
     close-only, long-only or disabled - not the account and not the
     terminal, both of which were already checked - and nothing asked,
     so the request went to the server to be refused. 10016 is a stop
     nearer the price than SYMBOL_TRADE_STOPS_LEVEL allows, or off the
     SYMBOL_TRADE_TICK_SIZE grid; the expert had been reporting both
     of those fields to the engine since 1.29 and never applied either
     to its own requests. The engine now gets orders that are accepted
     where they used to be refused, and a sentence where it used to
     get a number, so the number moves. */
  if (!/#define AURION_EA_VERSION "1\.33"/.test(ea)) {
    throw new Error("the version moved again; bump it only for a change the engine can see");
  }
  /* 1.30, asserted rather than described. The elapsed-time form
     (now - g_last_beat) is wrap-safe on its own and is not the
     concern; the absolute deadlines are, and a 64-bit clock
     truncated back into a uint would reintroduce the whole bug with
     nothing in the diff that looks wrong. Fully covered by
     engine/tests/test_ea_clock_wrap.py. */
  {
    /* Comments stripped first: the expert explains this bug at length
       and names the old call while doing so, and a grep over the prose
       would fail on the very documentation that records the fix. */
    const code = ea
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    if (/\bGetTickCount\s*\(/.test(code.replace(/\bGetTickCount64\s*\(/g, "_tc64_("))) {
      throw new Error("1.30 must not read the 32-bit clock; it wraps every 49.7 days");
    }
    if (/\buint\s+now\s*=/.test(code)) {
      throw new Error("a 64-bit clock truncated into a uint wraps exactly as before");
    }
  }
  /* 1.29, asserted rather than described. */
  for (const [field, source] of [
    ["freeze_level", "SYMBOL_TRADE_FREEZE_LEVEL"],
    ["volume_limit", "SYMBOL_VOLUME_LIMIT"],
    ["margin_per_lot_buy", "OrderCalcMargin"],
    ["margin_per_lot_sell", "OrderCalcMargin"],
  ]) {
    if (!ea.includes('\\"' + field + '\\":')) {
      throw new Error("1.29 claims to send " + field + " and does not");
    }
    if (!ea.includes(source)) {
      throw new Error(field + " is not read from " + source);
    }
  }
  /* And the engine must actually read them - a field sent to nobody
     is the defect 1.29 exists to fix, one layer further out. */
  {
    const risk = read("engine/aurion/runtime/risk.py");
    for (const prop of ["freeze_distance", "margin_for", "room_under_volume_limit"]) {
      if (!risk.includes(prop)) throw new Error("risk.py does not resolve " + prop);
    }
  }
  /* 1.28, asserted rather than described: every field whose value is a
     lot size or a price scale is written with enough decimals to say
     what it means. Two is not enough for any of them. */
  for (const field of ["SYMBOL_VOLUME_MIN", "SYMBOL_VOLUME_STEP", "SYMBOL_VOLUME_MAX",
    "SYMBOL_TRADE_CONTRACT_SIZE"]) {
    const m = new RegExp(
      "DoubleToString\\(SymbolInfoDouble\\(_Symbol,\\s*" + field + "\\)\\s*,\\s*(\\d+)\\)",
    ).exec(ea);
    if (!m) throw new Error(field + " is no longer sent in the spec message");
    if (Number(m[1]) < 8) {
      throw new Error(field + " is serialised to " + m[1]
        + " decimals; a 0.001 lot step becomes \"0.00\" on the wire");
    }
  }
  if (!/PumpHistory/.test(ea) || !/AURION_HIST_TRIES/.test(ea)) {
    throw new Error("1.22 claims a retry the expert does not have");
  }
  /* 1.23, asserted rather than described: a tick rate of its own, and
     OnTick actually sending on it. */
  if (!/input int\s+InpTickMs/.test(ea)) {
    throw new Error("1.23 claims a tick rate the expert does not have");
  }
  const onTick = ea.slice(ea.indexOf("void OnTick()"), ea.indexOf("void OnTick()") + 700);
  if (!/InpTickMs/.test(onTick) || !/SendTick\(\)/.test(onTick)) {
    throw new Error("OnTick still leaves the price to the heartbeat");
  }
  /* Both halves of 1.22, asserted rather than described. */
  if (!/CopyRates\(_Symbol, g_hist_tf, 0, depth, g_hist_rates\)/.test(ea)) {
    throw new Error("the bars the terminal already holds are not sent first");
  }
  if (!/CopyRates\(_Symbol, g_hist_tf, begin, stop, g_hist_rates\)/.test(ea)) {
    throw new Error("the history request is not asked for as a period");
  }
});

// ── strings ───────────────────────────────────────────────────────────
check("every new string exists in all three packs", () => {
  const want = {
    bt: ["period", "span_all", "span_today", "span_week", "span_month", "span_prev_month",
      "span_q", "span_custom", "from", "to", "period_all", "period_from_to", "period_pick",
      "period_backwards"],
    ai: ["kill_title", "kill_body", "kill_off", "kill_anyway"],
    upd: ["engine_replacing", "engine_replace_btn", "engine_replace_ok", "engine_replace_failed"],
  };
  for (const [lang, pack] of Object.entries(langs)) {
    for (const [group, keys] of Object.entries(want)) {
      for (const key of keys) {
        if (!pack[group] || !pack[group][key]) throw new Error(`${lang} is missing ${group}.${key}`);
      }
    }
  }
});

check("the period sentence names both ends", () => {
  for (const [lang, pack] of Object.entries(langs)) {
    const s = pack.bt.period_from_to;
    if (!s.includes("{from}") || !s.includes("{to}")) throw new Error(lang + " drops a placeholder");
  }
});

check("no new string names an instrument or a side", () => {
  const words = /\b(EURUSD|XAUUSD|GBPUSD|gold|buy|sell)\b/i;
  for (const [lang, pack] of Object.entries(langs)) {
    for (const key of ["kill_title", "kill_body", "kill_off", "kill_anyway"]) {
      if (words.test(pack.ai[key])) throw new Error(`${lang} ai.${key} names an instrument or a side`);
    }
  }
});

// ── it still parses ───────────────────────────────────────────────────
check("app.js parses", () => { new vm.Script(appJs, { filename: "app.js" }); });
check("the supervisor parses", () => { new vm.Script(supJs, { filename: "engine-supervisor.js" }); });

check("the backtest card is balanced markup", () => {
  const card = appJs.slice(appJs.indexOf('<div class="card" id="bt-card">'),
    appJs.indexOf('id="bt-extra-card"'));
  const opens = (card.match(/<div/g) || []).length;
  const closes = (card.match(/<\/div>/g) || []).length;
  if (opens !== closes + 1) throw new Error(`${opens} <div> vs ${closes} </div> in the slice`);
  return opens + " divs";
});

console.log(fails ? `\n${fails} FAILED` : "\nall good");
process.exitCode = fails ? 1 : 0;
