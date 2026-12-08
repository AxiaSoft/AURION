/* The six things reported this round.
 *
 *   1. the backtest's robot settings, removed entirely
 *   2. the live market list shows which instrument is selected, and
 *      the symbol drawer prints no prices
 *   3. no "strategy not found" notice, and the code page stays shut
 *      once it is shut - plus a code page worth looking at
 *   4. "market closed" belongs in the calendar's top container
 *   5. History exports a PDF, not a spreadsheet
 *   6. the sessions indicator tells the truth, in a box
 */
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const APP = read("apps/web/js/app.js");
const CSS = read("apps/web/css/app.css");
const CAL = read("apps/web/js/calendar.js");
const CHARTS = read("apps/web/js/charts.js");
const TOOLS = read("apps/web/js/chart-tools.js");
const TVCSS = read("apps/web/css/chart.css");
const TRADER = read("engine/aurion/runtime/trader.py");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

global.window = global.window || {};
require(path.join(root, "apps/web/js/chart-series.js"));
const Series = global.window.AurionSeries || global.AurionSeries;

let bad = 0;
const check = (name, cond, why) => {
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);

/* ───────────────── 1. the backtest, as it was ─────────────────── */
section("The backtest has no robot settings of its own");

check("no switch, no page, no stored override",
  !/bt-robot-use|bt-robot-go|btRobotCfg|openBtRobotFocus|LS_BT_ROBOT/.test(APP));
check("the engine takes no per-run override either",
  !/_backtest_robot_cfg|robot_override/.test(TRADER));
check("the replay still runs under the live robot's settings",
  /getattr\(self, "volume_mode", "auto"\)/.test(TRADER) && /int\(self\._total_cap\(\)\)/.test(TRADER),
  "which is what makes a backtest comparable to the real thing");
check("robot-only mode, which is a different thing, is untouched",
  /function btRobot\(\)/.test(APP) && /bt\.robot_only/.test(APP));

/* ─────────────── 2. the market list and the drawer ─────────────── */
section("The live market list says which instrument is on the chart");

check("the selection is marked after the list is built, not only while",
  /function markWatchRow\(/.test(APP),
  "the list is rebuilt only when the set of instruments changes, so a tick "
  + "drawn at build time never moved again");
check("...on every repaint of the list",
  /for \(const sym of symbols\) patchWatchRow\(sym\);\s*\n\s*markWatchRow\(box\);/.test(APP));
check("...and the moment a row is pressed, before the candles are fetched",
  /S\.symbol = sym;\s*\n\s*markWatchRow\(wl\);/.test(APP));
check("...and when the picker is used",
  /onPick\(name\);\s*\n\s*if \(typeof markWatchRow === "function"\) markWatchRow\(\);/.test(APP));

check("the symbol drawer prints no prices",
  !/sympick-px|symbolTickText|paintSymbolTicks/.test(APP) && !/sympick-px/.test(CSS),
  "a bid on the closed button went stale the instant a new symbol was picked");

/* ─────────────────── 3. strategies and the editor ───────────────── */
section("No lost-strategy notice, and a code page that stays shut");

check("the broken-strategy card is gone", !/strategyFaultCards|st-broken/.test(APP));
check("deleting a strategy clears its fault in the engine",
  /self\._clear_strategy_fault\(name\)/.test(TRADER.slice(TRADER.indexOf("async def delete_strategy"))));
check("a fault whose file is gone is never published",
  /"faults": sorted\([\s\S]{0,400}\.exists\(\)/.test(TRADER));

check("closing the code page is remembered",
  /S\._stCodeShut = !want;/.test(APP),
  "re-entering the strategy view put the editor straight back on screen");
check("...and the auto-open honours it",
  /if \(name && !S\._stCodeShut\) setStrategyCodeOpen\(true\);/.test(APP));
check("...while pressing Edit asks for it again",
  /S\._stCodeShut = false;\s*\n\s*setStrategyEditMode\(r\.name/.test(APP));

section("...and the code page is an editor");

check("it numbers its lines", /function paintStrategyGutter\(/.test(APP) && /id="st-gutter"/.test(APP));
check("the gutter scrolls with the text",
  /gut\.scrollTop = src\.scrollTop/.test(APP));
check("it says where the caret is",
  /function paintStrategyCaret\(/.test(APP) && /strategies\.ln_col/.test(APP));
check("Tab indents instead of leaving the field",
  /function strategyEditorKeys\(/.test(APP) && /e\.key === "Tab"/.test(APP),
  "a textarea that tabs away cannot be used to write Python at all");
check("Enter keeps the indent, and deepens it after a colon",
  /\/:\\s\*\$\/\.test\(line\)/.test(APP));
check("Ctrl+S saves", /e\.key === "s" \|\| e\.key === "S"/.test(APP));
check("there are a few options and not a plugin list",
  ["st-ide-wrap", "st-ide-bigger", "st-ide-smaller", "st-ide-tab"]
    .every((id) => APP.includes(`id="${id}"`)));
check("wrapping puts the gutter away rather than letting it lie",
  /if \(gut\) gut\.hidden = ST_IDE\.wrap;/.test(APP),
  "one number per line is a lie the moment a line takes two");
check("it has a status bar, the way an editor ends",
  /st-page-bar/.test(APP) && /\.st-page-bar\{/.test(CSS));
check("the page makes room for it",
  /\.st-page\{[\s\S]{0,200}grid-template-rows:auto minmax\(0,1fr\) auto/.test(CSS));
for (const key of ["wrap", "indent", "ln_col", "save_hint", "code_chars"]) {
  check(`strategies.${key} is in all three packs`,
    PACKS.every(([, p]) => typeof (p.strategies || {})[key] === "string"));
}

/* ──────────────────────── 4. the calendar ──────────────────────── */
section("Market closed is said in the top container");

check("the chips are inside the header, beside the calendar switch",
  (() => {
    const head = CAL.slice(CAL.indexOf('<header class="cal-top card">'), CAL.indexOf("</header>"));
    return head.includes("this._statusHtml()") && head.includes('id="cal-sys"');
  })());
check("...and no longer on a strip of their own below it",
  !/<\/header>\s*\n\s*\n?\s*\$\{this\._statusHtml\(\)\}/.test(CAL));
check("the closed tag is still the one the session state produces",
  /cal-chip is-closed/.test(CAL) && /calendar\.closed/.test(CAL));

/* ───────────────────────── 5. the history ──────────────────────── */
section("History exports a PDF");

check("the spreadsheet route is not called any more",
  !/api\/export\/excel/.test(APP));
check("the button exports a PDF", /historyExportPdf\(/.test(APP));
check("...through the backtest's own writer, not a second one",
  /AurionBtPdf\.export\(\{\}, \{ data: \(t, code\) => histPdfData/.test(APP),
  "two PDF writers is two sets of layout bugs");
check("the report sums the ledger, not the formatted table",
  /S\._histRaw = raw;/.test(APP) && /function histPdfRows\(/.test(APP),
  "the view model blanks profit on entry rows and rounds the rest");
check("it carries the ledger's own headings, not a run's",
  /docTitle: t\("history\.pdf_title"\)/.test(APP) && /facts: \[/.test(APP));
check("the writer accepts them",
  /d\.docTitle \|\| t\("bt\.pdf_title"\)/.test(read("apps/web/js/bt-pdf.js"))
  && /\.\.\.\(d\.facts \|\|/.test(read("apps/web/js/bt-pdf.js")));
check("the button says PDF in all three languages",
  PACKS.every(([, p]) => /PDF/i.test(String(p.history.export))));

/* ──────────────────────── 6. the sessions ──────────────────────── */
section("The sessions indicator tells the truth, in a box");

const def = Series.INDICATOR_BY_ID.sessions;
const bars = (day, hours) => hours.map((h) => ({
  t: new Date(Date.UTC(2026, day[0], day[1], h)).toISOString(), o: 1, h: 1, l: 1, c: 1, v: 1,
}));

check("London is 08-17 UTC in winter",
  (() => {
    const out = def.calc(bars([0, 7], [7, 8, 16, 17]), def.params);
    return out.london.join("") === "0110";
  })(),
  "a fixed UTC window is an hour out for seven months of the year");
check("...and 07-16 UTC in summer, because the clocks went forward",
  (() => {
    const out = def.calc(bars([6, 7], [6, 7, 15, 16]), def.params);
    return out.london.join("") === "0110";
  })());
check("New York follows its own clock too",
  (() => {
    const w = def.calc(bars([0, 7], [13, 22]), def.params).newyork;
    const s = def.calc(bars([6, 7], [12, 21]), def.params).newyork;
    return w.join("") === "10" && s.join("") === "10";
  })());
check("Tokyo does not, because Japan keeps no summer time",
  (() => {
    const w = def.calc(bars([0, 7], [0, 9]), def.params).asia;
    const s = def.calc(bars([6, 7], [0, 9]), def.params).asia;
    return w.join("") === "10" && s.join("") === "10";
  })());
check("nothing is drawn over a closed weekend",
  (() => {
    const sat = def.calc([{ t: "2026-01-10T12:00:00Z" }], def.params);
    const sun = def.calc([{ t: "2026-01-11T12:00:00Z" }], def.params);
    return [sat, sun].every((o) => !o.asia[0] && !o.london[0] && !o.newyork[0]);
  })(),
  "three coloured blocks across two days nobody traded is the plainest form of the lie");
check("Sunday evening in New York is open again, and Tokyo is first in",
  Series.marketOpen(Date.parse("2026-01-11T23:00:00Z"))
  && def.calc([{ t: "2026-01-12T01:00:00Z" }], def.params).asia[0] === 1,
  "the week opens at 17:00 New York on a Sunday, not at midnight UTC on the Monday");
check("the overlap is still an overlap",
  (() => {
    const o = def.calc([{ t: "2026-01-07T14:00:00Z" }], def.params);
    return o.london[0] === 1 && o.newyork[0] === 1;
  })());
check("a bar with no clock is in no session",
  (() => {
    const o = def.calc([{ o: 1, h: 1, l: 1, c: 1 }], def.params);
    return !o.asia[0] && !o.london[0] && !o.newyork[0];
  })());

check("the bands are boxes, not full-height curtains",
  (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return !/fillRect\(x0, top, w, height\)/.test(body)
      && /roundRect/.test(body);
  })(),
  "a wash over every price on the chart, three deep where sessions overlap");
/* The lanes are gone: asked for again this round, the session is now
   drawn as a box around the candles it covers rather than as a strip
   of ribbon above them, so there is no lane to allot and the overlap
   reads from the boxes' own edges. */
check("the box is drawn around the bars it covers, not in a strip above them",
  (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return !/const laneH =/.test(body) && /L\.yOf|yOf\(/.test(body);
  })());
check("a run of bars is still one box, not one per bar",
  (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return /runs\.push\(\[from, i - 1\]\)/.test(body);
  })());
/* The box now sits on the candles, so the name goes on its top edge
   rather than inside it - and only when the run is wide enough to
   carry it and there is room above the high to print it. */
check("the label sits on its box, and only when it fits",
  (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return /w >= 58 && yTop - 3 > L\.plotT/.test(body);
  })());

/* 7. the buy and sell buttons wear the candle colours, flat. */
const rule = (sel) => {
  const at = CSS.indexOf(sel + "{");
  return at < 0 ? "" : CSS.slice(at, CSS.indexOf("}", at));
};
check("buy is the candle's up colour",
  /background:var\(--candle-up/.test(rule(".ct-side.buy")));
check("sell is the candle's down colour",
  /background:var\(--candle-down/.test(rule(".ct-side.sell")));
check("the ticket's buttons hold no gradient",
  !/gradient/.test(rule(".ct-side.buy") + rule(".ct-side.sell")),
  "a button that is two colours at once has no colour to match the chart");
check("the execution page's pair match them",
  /background:var\(--candle-up/.test(rule("#ex-buy"))
  && /background:var\(--candle-down/.test(rule("#ex-sell")));
check("and hold no gradient either",
  !/gradient/.test(rule("#ex-buy") + rule("#ex-sell")));
check("the generic button keeps its own look",
  /gradient/.test(rule(".btn")),
  "the override leaked onto every button on the desk");

/* 8. the chart stage: one viewer, one transport, no numbers. */
check("every replayed chart gets the speed control",
  /attr: \(cmd\) => `data-cell-rep="\$\{n\}" data-cell-cmd="\$\{cmd\}"`/.test(APP)
  && /data-speed=/.test(TOOLS)
  && /cmd === "speed"/.test(APP),
  "one chart on the stage had the replay options and the other did not");
check("a speed chosen mid-run re-arms the clock at the new rate",
  /if \(cv\._rep\.timer\) \{[\s\S]{0,160}cellReplay\(n, "play"\);/.test(APP));
/* data-speed, not data-cell-speed: the shared builder writes the
   value and the caller writes only the routing. */
check("the speed press carries its value through the delegate",
  /cellReplay\(Number\(b\.dataset\.cellRep\), b\.dataset\.cellCmd, b\.dataset\.speed\)/.test(APP));
check("no chart header prints numbers any more",
  !/data-cell-last/.test(TOOLS) && !/data-cell-chg/.test(TOOLS)
  && !/paintQuote/.test(TOOLS.replace(/paintQuote is gone[\s\S]{0,120}/, "")),
  "a price and a percentage beside an interval picker in a 4-chart header");
check("and the desk no longer computes one for it",
  !/function paintChartQuote/.test(APP)
  && !/\n\s*AurionChartUI\.quote\(/.test(APP));
check("the instrument picker is shaped like the interval picker",
  /\.tv-cell-sym,\n\.tv-cell-tf \{/.test(TVCSS),
  "a transparent title next to a plated select");
check("the interval picker is as wide as its word",
  /inline-size: fit-content/.test(TVCSS) && !/inline-size: 62px/.test(TVCSS));
check("a companion chart is drawn on the same surface as the desk chart",
  (() => {
    const box = TVCSS.slice(TVCSS.indexOf(".tv-cell-box {"), TVCSS.indexOf(".tv-cell-box canvas"));
    const main = TVCSS.slice(TVCSS.indexOf(".tv-stage .chart-box {"), TVCSS.indexOf(".tv-stage .chart-box canvas"));
    return /background: rgba\(0, 0, 0, \.18\)/.test(box) && /background: rgba\(0, 0, 0, \.18\)/.test(main);
  })(),
  "the arrangement's charts came up paler than the one on the desk");
check("and it is given the desk chart's own settings",
  /function matchDeskChart\(chart\)/.test(APP)
  && /chart\.setType\(main\.type\)/.test(APP)
  && /chart\.setGrid\(main\.grid\)/.test(APP)
  && /chart\.setLogScale\(sc\.log\)/.test(APP),
  "Heikin-Ashi on a log scale in one frame, default candles in the next");

/* 9. the selected chart, full screen, and the panel. */
check("the Properties pane reads the chart that was selected",
  /const sel = targetChart\(\) \|\| ui\.chart;/.test(TOOLS)
  && /const d = sel && sel\.selected;/.test(TOOLS),
  "a setting changed on the picked chart landed on cell one");
check("and its switches write to that chart too",
  (() => {
    const at = TOOLS.indexOf('const pane = e.target.closest && e.target.closest("#tvd-props");');
    const body = TOOLS.slice(at, at + 1400);
    return /const pc = targetChart\(\) \|\| c;/.test(body)
      && /pc\.setGrid\(!on\)/.test(body) && /pc\.setLogScale\(!on\)/.test(body)
      && !/\bc\.setGrid\(/.test(body);
  })());
/* refresh() now, not renderProps(): the Properties pane was the only
   part of the panel that noticed the selection moving, so the objects
   list and the undo buttons went on describing cell one. */
check("picking a chart repaints the panel for it",
  /refresh\(\); \} catch \(e\) \{ \/\* the panel may not be built yet/.test(TOOLS));
check("a companion keeps the settings it is given by hand",
  (() => {
    const at = APP.indexOf("function syncChartSplit()");
    return !/matchDeskChart/.test(APP.slice(at, at + 900))
      && /if \(!cv\._splitChart\) \{[\s\S]{0,1400}matchDeskChart\(cv\._splitChart\);/.test(APP);
  })(),
  "re-matching on every tick undid the trader's own choice a second later");

check("a full-screen chart sends its header to the page bar",
  /function placeHeaders\(cells\)/.test(TOOLS)
  && /const up = count <= 1 \? 1 : max;/.test(TOOLS)
  && /placeHeaders\(\);/.test(TOOLS));
check("...except the way out of it, which stays on the chart",
  /btn\.classList\.add\("tv-cell-maxfloat"\)/.test(TOOLS)
  && /\.tv-cell-maxfloat \{/.test(TVCSS));
check("the one-chart layout offers no full-screen button at all",
  /if \(btn\) btn\.hidden = count <= 1;/.test(TOOLS)
  && /\[data-cell-max\]\[hidden\] \{ display: none \}/.test(TVCSS),
  "the stage-scoped rule missed it once the header moved into the bar");
check("the move is animated, and stops being animated when motion is turned down",
  /@keyframes tvHeadFly/.test(TVCSS)
  && /\.tv-cell-top\.is-flying \{ animation: tvHeadFly/.test(TVCSS)
  && /\.tv-cell-top\.is-flying \{ animation: none !important \}/.test(TVCSS)
  && /function flyHeader\(head\)/.test(TOOLS));

check("the two pickers are one size",
  /\.tv-cell-sym, \.tv-cell-tf \{ block-size: 28px; font-size: 11\.5px/.test(TVCSS)
  && /appearance: none; -webkit-appearance: none;/.test(TVCSS),
  "a native select is drawn with its own padding, so the same CSS was not the same size");

check("glass off means opaque on the chart page, not blur-less and see-through",
  (() => {
    const at = TVCSS.indexOf('html[data-glass="off"] .tv-cell,');
    const body = TVCSS.slice(at, at + 700);
    return at > 0 && /\.tv-menu,/.test(body) && /\.tv-cell-foot,/.test(body)
      && /background: rgb\(var\(--s6\)\);/.test(body)
      && /html\[data-glass="off"\] \.tv-cell-box/.test(TVCSS);
  })(),
  "the switch only ever removed the blur; the alpha stayed");

check("the side panel has no watchlist",
  !/tvd-watch/.test(TOOLS) && !/function paintWatch\(/.test(TOOLS));

/* 10. changing a companion chart's instrument actually changes it. */
check("the desk reads a cell's instrument off the button, not off .value",
  /function cellSymbolOf\(el\)/.test(APP)
  && /el\.dataset && el\.dataset\.value/.test(APP)
  && !/querySelector\("\[data-cell-sym\]"\)\?\.value/.test(APP),
  "the picker is a button with a searchable menu; .value on it is undefined");
check("both the split painter and the per-snapshot sync use that reader",
  (APP.match(/cellSymbolOf\(/g) || []).length >= 4);
check("a cell defaulted to the desk's instrument shows it as well as stores it",
  /function setCellSymbolLabel\(el, symbol\)/.test(APP)
  && /el\.dataset\.value = symbol;/.test(APP));

/* ───────────────── 11. the twelve reported this round ──────────── */
section("The twelfth round");

const PDF = read("apps/web/js/bt-pdf.js");

check("the session indicator is a box on the candles, not a ribbon over them",
  !/const lane = 16/.test(CHARTS)
  && (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return /roundRect/.test(body) && !/const laneH =/.test(body);
  })(),
  "it was a 16px strip in the top lane, which says nothing about where the session was");

check("the brush stays armed after a stroke",
  /const STICKY_TOOLS = \[/.test(TOOLS)
  && /STICKY_TOOLS\.indexOf/.test(TOOLS));

check("the tool rail is hidden in every multi-chart arrangement",
  /classList\.toggle\("no-tools", !tools\)/.test(TOOLS)
  && /const tools = count <= 1 \|\| Boolean\(max\);/.test(TOOLS)
  && /\.tv\.no-tools \.tv-rail/.test(TVCSS),
  "the rail draws on one chart, so beside four panes it acts on a quarter of the screen");

check("there is one transport, built once and used by every arrangement",
  /function replayBarHtml\(o\)/.test(TOOLS)
  && /replayBarHtml,/.test(TOOLS)
  && /AurionChartUI\.replayBarHtml\(/.test(APP)
  && !/function chartIcon\(path\)/.test(APP));
check("its progress bar can be dragged and shows a trail",
  /class="tvr-track"/.test(TOOLS)
  && /input[^>]*class="tvr-seek"[^>]*type="range"|type="range"[^>]*class="tvr-seek"/.test(TOOLS)
  && /\.tvr-scrub \.tvr-track > i \{/.test(TVCSS));
check("and it can be sent to a date, through the desk's picker and not the browser's",
  /AurionWhen/.test(TOOLS) && /dateField\(/.test(TOOLS)
  && /cmd === "date"/.test(APP)
  && PACKS.every(([, p]) => p.chart && p.chart.replay_date));

check("the chart-tool menus move into the header when there is one chart to use them on",
  /function placeKit\(solo, tools\)/.test(TOOLS)
  /* And in every arrangement, not only with one chart: the settings
     act on the selected pane, and with the panel button gone there
     was no way to reach them at all with four charts up - which is
     how the signals switch came to do nothing. */
  && /placeKit\(true, true\)/.test(TOOLS)
  && /\.tv-kit-inline\.is-on \{ display: flex \}/.test(TVCSS)
  && /flyHeader/.test(TOOLS),
  "inside a full-screened cell the popover had nowhere to open");

check("the pickers are drawn in the markets page's picker language",
  /\.tv-cell-top \.sympick-btn/.test(TVCSS) && /\.tv-cell-top \.ctrl\.dd-btn/.test(TVCSS));

check("the position close button does not print a word over its icon",
  /const iconOnly = Boolean\(b\.querySelector\("svg"\)\)/.test(APP)
  && /if \(!iconOnly\) b\.textContent = I18N\.t\("exec\.closing"\)/.test(APP));

check("the properties pane's magnet is the same magnet as the rail's",
  !/pc\.magnet/.test(TOOLS) && /\(ui\.chart \|\| c\)\.magnet/.test(TOOLS));

check("save layout is one of the desk's own buttons",
  /tvl-savebtn/.test(TOOLS) && /class="btn primary tiny tvl-savebtn"/.test(TOOLS));

check("personalisation shows the colour in force, not one the light cut is holding back",
  /lightLocked/.test(APP)
  && /\(chosen && !held\) \? chosen : themeColourNow\(key\)/.test(APP));

check("a run with prop phases switched on reports them in its PDF",
  /stages,/.test(APP) && /propStagesState\(\)/.test(APP)
  && /d\.stages && d\.stages\.rows/.test(PDF));

/* ───────────────── 12. the eight reported after that ──────────── */
section("The thirteenth round");

check("the instrument and the interval ARE the desk's own controls",
  !/function pickerHtml\(o\)/.test(TOOLS)
  && !/function pickSymbolsHtml\(/.test(TOOLS)
  && !/function menuSymbols\(/.test(TOOLS)
  && /function mountCellPickers/.test(TOOLS)
  && /symbolPickerHtml\(o\.id/.test(APP),
  "a drawer built for this page alone is a drawer that drifts from the desk");
check("the interval is the desk's dropdown over a real select",
  /<select class="ctrl tv-cell-tf"/.test(TOOLS)
  && /enhanceSelects\(root\)/.test(APP)
  && /\.tv-cell-tf\.dd-native/.test(TVCSS),
  "the desk's own select system paints the list; the native one never shows");
check("and the desk reads it the way it reads the instrument",
  /cellSymbolOf\(sel\?\.querySelector\("\[data-cell-tf\]"\)\)/.test(APP)
  && !/\[data-cell-tf\]"\)\?\.value/.test(APP));

check("the rail acts on the chart the trader selected",
  /function armChart\(c\)/.test(TOOLS)
  && /const c = armChart\(targetChart\(\) \|\| ui\.chart\);/.test(TOOLS)
  && /const chart = armChart\(targetChart\(\) \|\| ui\.chart\);/.test(TOOLS),
  "the tools, the magnet and the bulk locks all read ui.chart, so they only ever reached cell one");
check("only one pane is left armed",
  /function stageCharts\(\)/.test(TOOLS) && /other\.setTool\("cursor"\)/.test(TOOLS));

check("the replay transport was rebuilt rather than patched",
  /class="tvr-key/.test(TOOLS)
  && /tvr-speed-chip/.test(TOOLS)
  && /--tvr-at:/.test(TOOLS)
  && /\.tvr-scrub \.tvr-track > i \{[\s\S]{0,120}inline-size: var\(--tvr-at\)/.test(TVCSS));
check("dragging the bar no longer stops the run",
  (() => {
    const at = TOOLS.indexOf('const seek = e.target.closest("#tvr-seek");');
    return at > 0 && !/replayHalt\(\)/.test(TOOLS.slice(at, at + 700));
  })());
check("play at the end of the window starts it again",
  /if \(st && st\.done\) c\.seekReplay\(0\)/.test(TOOLS)
  && /if \(cv\._rep\.at >= all\.length - 1\) cv\._rep\.at = 1;/.test(APP));
check("a running companion transport is written to, not rebuilt under the pointer",
  /strip\.dataset\.playing === String\(Boolean\(st\.timer\)\)/.test(APP));

check("a cell changing instrument drops the old instrument's price",
  /cv\._splitChart\.setTick\(null\)/.test(APP)
  && /was && was !== key/.test(APP),
  "the last tick stayed in the frame, so the axis quoted a market the frame no longer showed");

check("the chart-tool menus are animated, and go with the panel that owns them",
  /transform: translateY\(-10px\) scale\(\.96\)/.test(TVCSS)
  && /if \(!on && ui\.menu\) closeMenu\(\);/.test(TOOLS)
  && /function keepPlace\(el\)/.test(TOOLS));

check("the eraser stays armed, and so does every drawing tool by default",
  /STICKY_TOOLS = \[[^\]]*"eraser"/.test(TOOLS)
  && /read\(LS_TOOLLOCK, "1"\)/.test(TOOLS));

check("a volume profile keeps the line it was drawn with",
  /d\.vpLine !== false/.test(CHARTS)
  && /data-prop-bool="vpLine"/.test(TOOLS)
  && PACKS.every(([, p]) => p.chart && p.chart.vp_line),
  "the histogram floated beside the bars with nothing tying it to them");

section("13. The fourteenth round: the chart page, strictly");

check("the chart page has no drawer of its own left",
  !/function pickerHtml|function pickSymbolsHtml|function pickTimeframesHtml/.test(TOOLS)
  && !/tv-menu\.tv-pick/.test(TVCSS),
  "a second drawer system built for this page alone was the reported bug");

check("each header mounts the desk's instrument picker and the desk's dropdown",
  /data-pick-id="tv-cellsym-\$\{n\}"/.test(TOOLS)
  && /<select class="ctrl tv-cell-tf"/.test(TOOLS)
  && /function mountCellPickers/.test(TOOLS)
  && /symbolPickerHtml\(o\.id/.test(APP)
  && /bindInstrumentPicker\(o\.id/.test(APP)
  && /enhanceSelects\(root\)/.test(APP));

check("a drawing on any pane reaches the side panel",
  /function renderObjects\(\) \{[\s\S]{0,400}?targetChart\(\) \|\| ui\.chart/.test(TOOLS),
  "the objects list only ever read the chart the trader came in on");

check("the floating editor follows the selected chart, and floats over it",
  /function paintStyleBar\(\)[\s\S]{0,900}?box\.appendChild\(bar\)/.test(TOOLS)
  && (() => {
    /* Both halves of it read the selected pane: the one that applies
       a swatch or a thickness, and the one behind the custom-colour
       input - which used to read the bound chart, so the picker and
       the swatches beside it wrote to different charts. */
    const act = TOOLS.indexOf("const styleAct = (e) => {");
    const inp = TOOLS.indexOf("styleBar.oninput");
    if (act < 0 || inp < 0) return false;
    const follows = (at) => /const c = targetChart\(\) \|\| ui\.chart;/
      .test(TOOLS.slice(at, at + 420));
    return follows(act) && follows(inp);
  })());

check("a companion chart is adopted the moment it is built",
  /function adoptChart\(c\)/.test(TOOLS)
  && /AurionChartUI\.adoptChart\(cv\._splitChart\)/.test(APP)
  && /c\.opts\.onChange = \(\) => \{/.test(TOOLS),
  "a pane that reports nothing is a pane the panel and the editor cannot see");

check("the signal switch is answered for the pane that asked",
  /ui\.ctx\.onSignals\(!on, cell\)/.test(TOOLS)
  && /async function setCellSignals\(n, on\)/.test(APP)
  && /onSignals: async \(on, cell\) =>/.test(APP));

check("a pane loading its bars says so, exactly like the chart from the list",
  /paintVeil\(box, symbol, timeframe\)/.test(APP)
  && /if \(box\) clearVeil\(box\)/.test(APP));

check("the arrangement follows how many charts there are",
  /function stageShape\(sp\)/.test(TOOLS)
  && /Math\.min\(sp\.cells, have\)/.test(TOOLS)
  && /cols: 3/.test(TOOLS),
  "a four-up with three charts is a row of three, not a hole in a grid");

check("the drawing tools are offered on one chart only",
  /const tools = count <= 1 \|\| Boolean\(max\);/.test(TOOLS)
  && /classList\.toggle\("no-tools", !tools\)/.test(TOOLS));

check("...but the chart settings are in the header in every arrangement",
  /placeKit\(true, true\)/.test(TOOLS),
  "they act on the selected pane, and they were unreachable with four charts up");

check("the volume profile's line is drawn to the pixel",
  /const snap = \(pt\) => \(\{ \.\.\.pt, x: Math\.round\(pt\.x\) \+ half/.test(CHARTS)
  && /const a2 = snap\(a\), b2 = snap\(b\);/.test(CHARTS),
  "it was stroked with the drawing's dash, at 0.9 alpha, on fractional pixels");

section("14. The fifteenth round: the chart page again");

check("the chart settings sit in the header whatever the arrangement",
  /placeKit\(true, true\)/.test(TOOLS)
  && /const tools = count <= 1 \|\| Boolean\(max\);/.test(TOOLS),
  "with the panel button hidden there was no way to reach them at all");

check("every pane answers the signals switch, and remembers its answer",
  /function applyCellSignals\(cv\)/.test(APP)
  && /cv\._signalsOn = Boolean\(on\)/.test(APP)
  && /cv\._signalsOn === undefined \? Boolean\(S\.signalsEnabled\)/.test(APP)
  && /applyCellSignals\(cv\)/.test(APP));

check("no header is left behind in the top bar",
  /\[\.\.\.slot\.children\]\.forEach\(\(head\) => \{/.test(TOOLS)
  && /home\.insertBefore\(head, home\.firstChild\)/.test(TOOLS),
  "a maximised pane's header stayed in the bar, so one chart showed two of everything");

check("the replay button is red",
  /\.tv-cell-btn\[data-cell-replay\] \{ color: var\(--bad\) \}/.test(TVCSS));

check("the delta profile is one of the family",
  /vpdelta: \{ anchors: 2, reads: "delta" \}/.test(CHARTS)
  && /id: "vpdelta"/.test(TOOLS)
  && PACKS.every(([, p]) => p.chart.tool.vpdelta),
  "buys minus sells at each price, with the hand-drawn span");

check("the histogram is measured from the line that was drawn",
  /if \(spec\.anchors === 2\) \{/.test(CHARTS)
  && /blockL = Math\.min\(xs\[0\], xs\[1\]\)/.test(CHARTS),
  "bar edges put the comb up to a candle away from its own line");

check("the automatic profile models are gone again",
  !/vpvisible|vpsession/.test(TOOLS)
  && /vpvisible: "vprofile", vpsession: "vprofile"/.test(CHARTS)
  && PACKS.every(([, p]) => !p.chart.tool.vpvisible && !p.chart.tool.vpsession),
  "asked for, then asked to be taken out again - a saved one still has to migrate");

check("the delta profile shows both sides of one line",
  /ctx\.fillRect\(axisX, y, upW, h\);/.test(CHARTS)
  && /ctx\.fillRect\(axisX - dnW, y, dnW, h\);/.test(CHARTS));

check("one drawer open at a time, pickers included",
  /function closeAllPickers\(except\)/.test(APP)
  && /closeAllPickers\(\);/.test(APP)
  && /root\._close = \(\) =>/.test(APP)
  && /closeDrawers: \(\) => closeAllDropdowns\(\)/.test(APP)
  && /ui\.ctx\.closeDrawers\(\)/.test(TOOLS));

check("a pane comes back on the instrument and interval it was left on",
  /const LS_CELLS = "aurion\.chart\.cells"/.test(TOOLS)
  && /function cellsSave\(\)/.test(TOOLS)
  && /kept\.timeframe \|\| nextTimeframe\(/.test(TOOLS),
  "the cells were rebuilt on the desk's interval, so they read M15 on every return");

section("15. The sixteenth round: the pane in focus, and the prop card");

check("a drawer opens inside the fullscreen element, not under it",
  /function portalHost\(\)/.test(APP)
  && /const fs = document\.fullscreenElement;/.test(APP)
  && /portalHost\(\)\.appendChild\(pop\);/.test(APP)
  && /portalHost\(\)\.appendChild\(menu\);/.test(APP)
  && !/body > \.dd-menu/.test(APP.replace(/\/\*[\s\S]*?\*\//g, "")),
  "the chart page goes fullscreen, and a browser paints nothing outside that subtree");

check("selecting a pane repaints the whole panel, not just Properties",
  /try \{ refresh\(\); \} catch \(e\)/.test(TOOLS)
  && /function cellSymbolAt\(n\)/.test(TOOLS)
  && /ui\.ctx\.onSelectCell\(want, cellSymbolAt\(want\), cellTimeframeAt\(want\)\)/.test(TOOLS),
  "the objects list is the reason: picking a pane with drawings must list them");

check("undo and redo belong to the selected pane",
  /const uc = targetChart\(\) \|\| ui\.chart;/.test(TOOLS)
  && /if \(u\) u\.disabled = !\(uc && uc\.canUndo\(\)\);/.test(TOOLS)
  && /const c = targetChart\(\) \|\| ui\.chart;\n    const meta = e\.ctrlKey/.test(TOOLS));

check("the header and the tools panel act on the selected pane",
  /const onTopClick = \(e\) => \{\n[\s\S]{0,600}?const chart = armChart\(targetChart\(\) \|\| ui\.chart\);/.test(TOOLS),
  "undo, redo, the gap before the price column and the bulk locks all went to cell one");

check("a pane's drawings are written down like any other chart's",
  /cv\._splitChart = new CandleChart\(cv, deskChartOpts\(cv, key\)\);/.test(APP)
  && /useKey\(key\) \{/.test(CHARTS)
  && /cv\._splitChart\.useKey\(key\);/.test(APP),
  "a companion had no storage key, so nothing drawn on it survived a rebuild");

check("a saved layout is the pane in focus",
  /const entry = lib\.snapshot\(c, ui\.ctx \|\| \{\}, name\);/.test(TOOLS));

check("the ticket, the levels and the activity follow the pane",
  /function deskPane\(\)/.test(APP)
  && /function deskSymbol\(\)/.test(APP)
  && /function onDeskPaneSelected\(n, symbol, timeframe\)/.test(APP)
  && /onSelectCell: \(n, sym, tf\) => onDeskPaneSelected\(n, sym, tf\)/.test(APP)
  && /const sym = deskSymbol\(\);/.test(APP)
  && /const f = deskPane\(\);/.test(APP),
  "manual trading and the activity list only ever described the chart entered from the EA list");

check("the challenge ladder is printed only for a prop run",
  /const propRun = Boolean\(pr && pr\.applied\);/.test(APP)
  && /const propOn = \(\(S\.snap && S\.snap\.prop\) \|\| \{\}\)\.enabled !== false;/.test(APP)
  && /if \(lib && propRun && propOn && st\.enabled/.test(APP),
  "an ordinary backtest came out with a page of progress against rules it never ran under");

section("16. The seventeenth round: every pane steers, and the transport");

const DT = read("apps/web/js/datetime.js");
const THEMES = read("apps/web/css/themes.css");

check("zoom, auto scale, fit and the live edge are on every pane",
  /function cellNavHtml\(n\)/.test(TOOLS)
  && /\$\{cellNavHtml\(1\)\}/.test(TOOLS)
  && /data-cell-cv="\$\{n\}"><\/canvas>\$\{cellNavHtml\(n\)\}/.test(TOOLS)
  && /const b = e\.target\.closest\("\[data-nav\]"\);/.test(TOOLS)
  && /function chartOfCell\(n\)/.test(TOOLS),
  "they were written inline into the main chart's box, so three panes of four had none");

check("the live-edge button is answered pane by pane",
  /document\.querySelectorAll\("\[data-nav=\\"latest\\"\]"\)\.forEach/.test(TOOLS));

check("replay joins the other switches when there is one chart",
  /rep\.classList\.add\("tv-cell-btn-kit"\);/.test(TOOLS)
  && /kit\.insertBefore\(rep, kit\.firstChild\);/.test(TOOLS)
  && /\.tv-cell-btn\.tv-cell-btn-kit \{/.test(TVCSS),
  "the header's own spacer left it stranded in the middle of the page bar");

/* The strip names the red once, as --tvr-red, and everything that has
   to agree with it reads that: play, the fill, the thumb, the mode
   badge. It still resolves to --bad - replay is the one mode in which
   the chart is not the live market, and it is coloured like the
   button that armed it - but there is one place to change it now
   rather than seven. */
check("the strip takes its red from one token, and that token is the replay red",
  /--tvr-red: var\(--bad\)/.test(TVCSS)
  && /--tvr-red-rgb: var\(--bad-rgb/.test(TVCSS)
  && /--on-bad:#ffffff/.test(CSS));

check("play and the progress bar are the red of replay",
  /\.tvr-strip \.tvr-key\.is-main \{[\s\S]{0,120}background: var\(--tvr-red\)/.test(TVCSS)
  && /\.tvr-scrub \.tvr-track > i \{[\s\S]{0,120}background: var\(--tvr-red\)/.test(TVCSS));

/* The hazard is stated while it is running, not only before it starts.
   The old strip said "you are in replay" by tinting the play button -
   which is the one control you cannot read while it plays, because by
   then it is a pause button. */
check("a standing badge says the chart is not the live market",
  /\.tvr-mode \{/.test(TVCSS)
  && /\.tvr-strip\.is-playing \.tvr-mode \.tvr-dot \{ animation: tvrPulse/.test(TVCSS)
  && /class="tvr-mode"/.test(TOOLS)
  && /chart\.replay_mode_hint/.test(TOOLS),
  "the only cue was a colour on a button that changes meaning");

check("the transport reads the way its icons point, in every language",
  /\.tvr-strip \.tvr-keys \{[\s\S]{0,160}direction: ltr/.test(TVCSS)
  && /\.tvr-scrub \{[\s\S]{0,200}direction: ltr/.test(TVCSS),
  "in a right-to-left page the row mirrored and previous was drawn where next belongs");

check("previous and next keep one order everywhere on the desk",
  /html\[dir="rtl"\] \.chart-slider,\n?[\s\S]{0,120}\.dt-head \{ flex-direction: row-reverse \}/.test(CSS)
  && !/\[dir="rtl"\] \.cal-arrow svg\{transform:scaleX\(-1\)\}/.test(CSS)
  && !/\[dir="rtl"\] \.dt-nav\{ transform:scaleX\(-1\) \}/.test(THEMES)
  && /data-dt-step="-1"/.test(DT),
  "the month arrows in the date window were the case the trader could name");

check("the footer no longer carries a second copy of the transport's styling",
  !/\.tv-cell-foot \.tvr-track \{ display: none \}/.test(TVCSS)
  && !/\.tv-cell-foot \.tvr-at \{/.test(TVCSS),
  "written later than the rules it was replaced by, it hid the progress bar in a pane's footer");

/* ───────────────── 17. the eighteenth round ────────────────────── */
section("Every pane is a chart, and the header says whose");

check("the three calls the desk makes are on the exported object",
  /dockKey,[\s\S]{0,2200}mountCellPickers, adoptChart, targetChart, chartOfCell,/.test(TOOLS),
  "ui.x = x is this file's private object - app.js holds window.AurionChartUI, "
  + "and every one of its calls is guarded, so an unexported helper failed in silence");

check("and none of them is left only on the private object",
  !/\n\s*ui\.adoptChart = adoptChart;/.test(TOOLS)
  || /mountCellPickers, adoptChart, targetChart, chartOfCell,/.test(TOOLS));

check("the drawer goes only when there is genuinely nothing to choose",
  /function pickerUseful\(\)/.test(TOOLS)
  && /return have > 1;/.test(TOOLS)
  && /if \(!useful\) \{[\s\S]{0,260}is-plain/.test(TOOLS),
  "once a pick swaps, four charts in four frames is exactly when the drawer is needed");

check("but the name is still written",
  /is-plain[\s\S]{0,200}sympick-cur[\s\S]{0,60}host\.dataset\.value/.test(TOOLS)
  && /\.tv-cell-sym\.is-plain \{[\s\S]{0,160}background: none/.test(TVCSS));

check("and an empty list is the desk not having answered yet, not an answer",
  /if \(!have\) return true;/.test(TOOLS),
  "an empty list is the desk not having answered yet, not an answer");

check("the interval sits next to the instrument, and the gap is after both",
  /data-pick-id="tv-cellsym-\$\{n\}"><\/span>\s*<select class="ctrl tv-cell-tf"/.test(TOOLS)
  && /<span class="tv-spacer"><\/span>[\s\S]{0,400}?data-cell-replay/.test(TOOLS),
  "moving the spacer above the interval pushed it into the middle of the header");

check("the layouts window names the markets it is talking about",
  /const onStage = \[\.\.\.document\.querySelectorAll\(".tv-cell:not\(\[hidden\]\) \[data-cell-sym\]"\)\]/.test(TOOLS)
  && /class="tvl-chip"/.test(TOOLS)
  && /\.tvl-head \{/.test(TVCSS) && /\.tvl-chip \{/.test(TVCSS));

/* ───────────────── 18. the nineteenth round ────────────────────── */
section("The scrubber's circle, and four edges that line up");

check("the trail is inset by half a thumb, so the fill and the circle travel together",
  /\.tvr-scrub \.tvr-track \{[\s\S]{0,120}inset-inline: 6px/.test(TVCSS),
  "edge-to-edge fill against a thumb that starts half a thumb in met only at 0 and 100");

check("and the circle is measured with its own border",
  /::-webkit-slider-thumb \{[\s\S]{0,140}box-sizing: border-box/.test(TVCSS)
  && /::-moz-range-thumb \{\s*box-sizing: border-box/.test(TVCSS),
  "a 12px margin under a 16px circle put it below a 4px bar");

check("one token sets every gutter on the chart page",
  /\.tv \{ --tv-gap: 0px \}/.test(TVCSS)
  && /\.tv \{ --tv-gap: clamp\(6px, \.7vw, 12px\) \}/.test(TVCSS)
  && /\.tv-stage \{ padding: var\(--tv-gap\) \}/.test(TVCSS));

check("and the rail, the positions panel and the side panel all take it",
  /\.tv-rail \{[\s\S]{0,260}margin: var\(--tv-gap\) 0 var\(--tv-gap\) var\(--tv-gap\);/.test(TVCSS)
  && /\.tv-posdock \{\s*margin: 0 var\(--tv-gap\) var\(--tv-gap\);/.test(TVCSS)
  && /\.tv-dock \{\s*margin: var\(--tv-gap\) var\(--tv-gap\) var\(--tv-gap\) 0;/.test(TVCSS),
  "three different insets is three different lines where there should be one");

check("right to left gets the mirrored gutters too",
  /html\[dir="rtl"\] \.tv-rail \{\s*margin-inline: var\(--tv-gap\) 0;/.test(TVCSS)
  && /html\[dir="rtl"\] \.tv-dock \{ margin: var\(--tv-gap\) 0 var\(--tv-gap\) var\(--tv-gap\) \}/.test(TVCSS));

check("the positions panel has a height the trader sets",
  /id="tv-posgrip"[\s\S]{0,200}role="separator"/.test(TOOLS)
  && /function bindPosGrip\(\)/.test(TOOLS)
  && /function posHeightSet\(px, save\)/.test(TOOLS)
  && /bindPosGrip\(\);/.test(TOOLS));

check("it is remembered, clamped, and reachable from the keyboard",
  /aurion\.chart\.posdock\.h/.test(TOOLS)
  && /const POS_MIN = 120;/.test(TOOLS)
  && /window\.innerHeight \* 0\.7/.test(TOOLS)
  && /e\.key === "ArrowUp"[\s\S]{0,120}posHeightSet\(now \+ step\)/.test(TOOLS));

check("it writes the same custom property the default came from",
  /tv\.style\.setProperty\("--tv-posdock", h \+ "px"\)/.test(TOOLS),
  "a second number for the dock's height is a second number to keep in step");

check("and the panel makes room for the grip",
  /\.tv-posdock \{[\s\S]{0,260}grid-template-rows: auto auto 1fr/.test(TVCSS)
  && /\.tv-posgrip \{/.test(TVCSS) && /body\.tv-rowdrag \{/.test(TVCSS));

for (const [code, pack] of PACKS) {
  check(`chart.pos_height is in the ${code} pack`,
    typeof pack.chart?.pos_height === "string" && pack.chart.pos_height.length > 0);
}

/* ───────────────── 19. the twentieth round ─────────────────────── */
section("A pane is the same chart, and the drawer actually moves it");

check("picking a market another frame has swaps the two",
  /if \(other && was\) setPickerLabel\(other, was\);/.test(TOOLS)
  && /const swapped1 = other && Number\(other\.dataset\.cellSym\) === 1;/.test(TOOLS),
  "the old answer was to refuse the pick, which is why nothing changed");

check("whether a frame counts is decided by the arrangement, not by the DOM",
  /function cellsShown\(\)[\s\S]{0,200}SPLIT_BY_ID\[splitRead\(\)\]/.test(TOOLS)
  && /function cellOnStage\(n\)[\s\S]{0,120}<= cellsShown\(\)/.test(TOOLS),
  "hidden attribute, a data-split rule and a parked header are three ways to be off stage");

check("a pane is built with the chart-from-the-list's own options",
  /function deskChartOpts\(cv, key, extra\)/.test(APP)
  && /S\.chart = new CandleChart\(cv, deskChartOpts\(cv, key, \{/.test(APP)
  && /cv\._splitChart = new CandleChart\(cv, deskChartOpts\(cv, key\)\);/.test(APP),
  "{ key } and nothing else is what made the other panes pictures");

check("so a pane analyses, edits levels, loads history and asks for text in place",
  /function deskChartOpts[\s\S]{0,700}analyze: true,[\s\S]{0,400}onLevelMove: onChartLevelMove,[\s\S]{0,200}onScroll: maybeLoadMoreHistory,[\s\S]{0,200}onText: deskTextPrompt\(cv\)/.test(APP)
  && /function deskTextPrompt\(cv\)/.test(APP));

check("every pane is given the book for its own market",
  /document\.querySelectorAll\("\[data-cell-cv\]"\)\.forEach\(\(cv\) => \{[\s\S]{0,600}setLevels\(allPos\.filter/.test(APP)
  && /setOrders\(allOrd\.filter/.test(APP),
  "a stop about to be hit was drawn on one chart out of four");

check("and it wears the desk's studies and scales",
  /function matchDeskChart[\s\S]{0,1400}main\.indicators\.forEach/.test(APP)
  && /setAutoScale\(sc\.auto\)/.test(APP) && /setMagnet\(main\.magnet\)/.test(APP));

/* ───────────────── 20. the twenty-first round ──────────────────── */
section("The drawer is wired to the header the trader can see");

check("the picker is bound to an element, not to an id",
  /const root = \(opts && opts\.root\) \|\| \$\(id\);/.test(APP)
  && /root: host\.querySelector\("\.sympick"\)/.test(APP)
  && /root: host,/.test(TOOLS),
  "two elements can answer to one id for as long as a rebuild takes, and getElementById picks the first");

check("and its parts are found inside that element",
  /const pick = \(suffix, cls\) => root\.querySelector/.test(APP)
  && /const btn = pick\("btn", "\.sympick-btn"\);/.test(APP));

check("an arrangement never shows one market twice",
  /function dedupeCells\(cells\)/.test(TOOLS)
  && /dedupeCells\(sp\.cells\);/.test(TOOLS),
  "frames that are put away keep their market, so coming back up can bring a duplicate");

check("and cell one is never the frame that is moved",
  /function dedupeCells[\s\S]{0,900}for \(let i = 1; i <= n; i\+\+\)[\s\S]{0,200}if \(sym && !seen\.has\(sym\)\)/.test(TOOLS),
  "the first claim on a market stands, and cell one claims first");

/* ───────────────── 21. the twenty-second round ─────────────────── */
section("The pick that was being swept away before it happened");

check("pressing inside the instrument picker does not shut every drawer",
  /const inPicker = e\.target\.closest\("\.sympick"\) \|\| e\.target\.closest\("\.sympick-pop"\);/.test(APP)
  && /if \(!inPicker && !e\.target\.closest\("\.dd-wrap"\)/.test(APP),
  "the popover is .sympick-pop on <body> - it matched neither guard, so pointerdown on a row "
  + "closed it, and a browser that loses the element between press and release never fires its click");

check("and a row is taken on release, not only on click",
  /list\.onpointerdown = \(e\) => \{/.test(APP)
  && /list\.onpointerup = \(e\) => \{/.test(APP)
  && /if \(Date\.now\(\) - took < 400\) return;/.test(APP),
  "a click only exists if the element survives the gesture, and this one lives on <body>");

console.log(`\n${bad ? bad + " failed" : "all good"}`);
process.exit(bad ? 1 : 0);
