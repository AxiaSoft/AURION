/**
 * Four things asked of the EA chart workspace.
 *
 *   1. "Add a replay to the EA charts: let me choose the replay dates,
 *      from when to when, then go into replay mode and replay the
 *      chart, so I can practise a manual backtest in my own style."
 *   2. "And put an exit-replay button."
 *   3. "With liquid glass on the EA chart is far too see-through. Fix
 *      it - give it real liquid glass, the side panel too."
 *   4. "Take the side panel's name off, and make its two menus other
 *      than Trade better. And the analysis processes shown in the
 *      corner of the chart - move them into the side panel so they are
 *      not in the way."
 *
 * The replay half is EXECUTED. A replay is a claim about what a trader
 * can and cannot see, and the way it fails is not a missing function -
 * it is one of the five places that feed this chart leaking a candle
 * from the future into a window that is supposed to end in the past.
 * No amount of grepping catches that, so the engine is driven for
 * real against a known series and asked what is on the chart.
 *
 *     node tests/chart-replay-and-panel.test.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "apps", "web");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const chartsJs = read("js/charts.js");
const toolsJs = read("js/chart-tools.js");
const appJs = read("js/app.js");
const chartCssRaw = read("css/chart.css");
/* Strip comments before asserting anything is ABSENT: the comments in
   this sheet record what was removed, so a grep for the old thing
   matches its own obituary. */
const chartCss = chartCssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
const flat = chartCss.replace(/\s+/g, "");
const toolsCode = toolsJs.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const indexHtml = read("index.html");
const packs = {
  en: JSON.parse(fs.readFileSync(path.join(__dirname, "..", "lang", "en.json"), "utf8")),
  fa: JSON.parse(fs.readFileSync(path.join(__dirname, "..", "lang", "fa.json"), "utf8")),
  ar: JSON.parse(fs.readFileSync(path.join(__dirname, "..", "lang", "ar.json"), "utf8")),
};

let fails = 0;
const ok = (c, m, note) => {
  if (!c) { fails++; console.log("FAIL  " + m + (note ? "\n      " + note : "")); }
  else console.log("PASS  " + m + (note ? "  (" + note + ")" : ""));
};

/* ================================================= a real chart engine == */

function makeChart() {
  const dom = new JSDOM('<canvas id="c"></canvas>', { pretendToBeVisual: true });
  const cv = dom.window.document.getElementById("c");
  /* The painter is not what is under test and a 2D context in jsdom is
     not one. Everything drawing asks for is answered; nothing it draws
     is looked at. */
  cv.getContext = () => new Proxy({}, {
    get: (t, k) => (k === "measureText" ? (() => ({ width: 10 }))
      : k === "canvas" ? cv : () => {}),
  });
  dom.window.devicePixelRatio = 1;
  /* charts.js refers to the bare global, which in a Function-wrapped
     eval resolves to node's global and not to this window. */
  dom.window.ResizeObserver = class { observe() {} disconnect() {} };
  global.ResizeObserver = dom.window.ResizeObserver;
  global.requestAnimationFrame = global.requestAnimationFrame || ((f) => setTimeout(f, 0));
  const fn = new Function("window", "document",
    chartsJs + '\n;window.__CC = typeof CandleChart !== "undefined" ? CandleChart : undefined;');
  fn(dom.window, dom.window.document);
  const CandleChart = dom.window.__CC;
  if (!CandleChart) throw new Error("charts.js did not define CandleChart");
  const c = new CandleChart(cv, {});
  c.draw = () => {};   // no painting; the series is what is being asked about
  return c;
}

/* Twenty daily bars, 2024-03-01 to 2024-03-20, each distinguishable. */
function series() {
  const out = [];
  for (let d = 1; d <= 20; d += 1) {
    out.push({
      time: `2024-03-${String(d).padStart(2, "0")} 10:00:00`,
      open: 1, high: 2, low: 0.5, close: 1 + d / 100, volume: 1,
    });
  }
  return out;
}

let c;
try {
  c = makeChart();
  c.setBars(series());
} catch (err) {
  fails++;
  console.log("FAIL  the chart engine can be stood up at all\n      " + err.message);
}

if (c) {
  ok(c.bars.length === 20, "the fixture loads", `${c.bars.length} bars`);

  /* ---- 1. choosing the window ------------------------------------- */
  const n = c.startReplay("2024-03-05", "2024-03-12T23:59:59");
  ok(n === 8, "the chosen window is the window replayed", `5th to 12th inclusive = ${n} bars`);
  ok(c.bars.length === 1,
    "the chart opens on the FIRST candle of the window and nothing after it",
    `${c.bars.length} visible`);
  ok(String(c.bars[0].time).startsWith("2024-03-05"),
    "and that candle is the one the trader asked to start from",
    String(c.bars[0].time));
  ok(c.replayState() && c.replayState().total === 8,
    "the panel can read how long the replay is");

  /* ---- 2. stepping ------------------------------------------------- */
  c.stepReplay(3);
  ok(c.bars.length === 4, "stepping forward reveals exactly one candle per step",
    `${c.bars.length} after +3`);
  ok(String(c.replayState().time).startsWith("2024-03-08"),
    "and the readout names the candle now at the head");
  c.stepReplay(-1);
  ok(c.replay.at === 2,
    "it rewinds - half of a manual backtest is going back to the bar you decided on");
  c.stepReplay(500);
  ok(c.replay.at === 7 && c.bars.length === 8,
    "stepping past the end stops at the end rather than running into the future",
    `at ${c.replay.at} of ${c.replayState().total}`);
  ok(c.replayState().done === true, "and the panel is told it is the end");

  /* ---- 3. the future cannot leak in -------------------------------- */
  const beforeLive = c.bars.length;
  c.setLastBar({ time: "2024-03-21 10:00:00", open: 9, high: 9, low: 9, close: 9 });
  ok(c.bars.length === beforeLive,
    "a live candle arriving mid-replay is NOT painted onto a chart of last March");
  ok((c._all || []).some((b) => String(b.time).startsWith("2024-03-21")),
    "but it is kept, so it is there the moment the trader leaves replay");
  c.setBars(series().concat([{ time: "2024-03-22 10:00:00", open: 1, high: 2, low: 1, close: 1 }]));
  ok(c.bars.length === beforeLive,
    "and a history refetch mid-replay does not move the chart either");
  c.setTick({ bid: 5, ask: 5 });
  ok(!c.tick, "the live price line is suppressed - it is a fact about now, and now is not on screen");

  /* ---- 4. the way out ---------------------------------------------- */
  c.seekReplay(0);
  ok(c.bars.length === 1, "it can be scrubbed back to the start");
  const out = c.stopReplay();
  ok(out === true && c.replay === null, "exit replay leaves replay");
  ok(c.bars.length >= 22,
    "and gives back the whole series, including everything that arrived while it ran",
    `${c.bars.length} bars`);
  ok(String(c.bars[c.bars.length - 1].time).startsWith("2024-03-22"),
    "right up to the newest candle");

  /* ---- 5. a window with nothing in it ------------------------------- */
  ok(c.startReplay("2030-01-01", "2030-02-01") === 0,
    "a window the terminal has no history for is refused, not entered empty");
  ok(c.replay === null, "and the chart is left exactly as it was");
}

/* ============================================ the panel that drives it == */

/* Replay left the side panel: it is armed from each chart's own
   header and its transport is drawn in that chart's own footer, which
   is the only arrangement that says which of four charts is being
   replayed. Asked for in those words, including for the single-chart
   case. */
ok(!/\["replay", tt\("chart\.replay"/.test(toolsJs), "the side panel no longer has a Replay tab");
ok(/data-cell-replay=/.test(toolsJs), "each chart arms its own replay from its own header");
ok(/function cellFootHtml/.test(toolsJs) && /host = cellFoot\(1\)/.test(toolsJs),
  "and the transport is drawn into that chart's footer");
/* The window picker is gone too.

   Reported: "I do not understand what the choose-a-window button is
   for - it does the same thing as replay, I would rather just press
   replay - remove it." It was a dialog asking for two dates in front
   of a chart that had already loaded exactly the history the replay
   would use, so pressing replay now simply replays that history. */
ok(!/id="tvr-start"/.test(toolsJs) && !/id="tvr-from"/.test(toolsJs),
  "there is no window to fill in before a replay can start");
ok(/function startMainReplay/.test(toolsJs) && /startReplay\(b\.min/.test(toolsJs),
  "pressing replay replays the history the chart already holds");
ok(/seekReplay\(Math\.floor\(n \* 0\.66\)\)/.test(toolsJs),
  "...starting where there is something to step through, as the companion charts do");
/* The id is gone with the hand-built strip: every arrangement now
   renders the one transport from replayBarHtml, which marks its exit
   with the command rather than with an id unique to the workspace
   chart. The handler matches both. */
ok(/data-replay="exit"|replay="exit"/.test(toolsJs) || /id="tvr-stop"/.test(toolsJs),
  "there is an exit-replay button");
ok(/stopReplay\(\)/.test(toolsJs), "which actually leaves replay");
ok(/b\.max \+ "T23:59:59"/.test(toolsJs),
  "the last day is covered to its end - otherwise the newest candles are left out");
for (const k of ["rewind", "back", "play", "fwd"]) {
  ok(toolsJs.includes(`"${k}"`), `the transport has a ${k} control`);
}
ok(/data-replay-speed/.test(toolsJs), "and a speed, because a replay is watched, not scrubbed");
ok(/function replayHalt/.test(toolsJs) && /replayHalt\(\);\s*\n\s*ui\.chart = chart/.test(toolsJs),
  "the clock is stopped when another chart is mounted");
ok(/AurionChartUI\.replayHalt/.test(appJs),
  "and when the desk tears the workspace down - an interval outliving its chart runs all session");
ok(/onReplayEnd/.test(toolsJs) && /onReplayEnd:/.test(appJs),
  "leaving replay puts the live price back");

/* ================================================= the corner overlays == */

ok(!/<div class="tv-hint" id="tv-hint" hidden><\/div>\s*\n\s*<div class="tv-style"/.test(toolsCode),
  "the hint box is no longer a child of the chart box");
const box = toolsCode.slice(toolsCode.indexOf('id="tv-chartbox"'), toolsCode.indexOf('tv-posdock'));
ok(!/id="tv-hint"/.test(box),
  "nothing writes the download and analysis notices over the candles any more");
ok(/pane\("activity", "tvd-activity"[\s\S]{0,400}id="tv-hint"/.test(toolsJs),
  "they are in the side panel's Activity tab instead - where the trader asked for them");
ok(/id="tvd-activity-idle"/.test(toolsJs),
  "and the tab says so when there is nothing running, rather than being blank");
ok(/tvd-activity-idle/.test(appJs) && /data-dock="activity"/.test(appJs),
  "the desk keeps that in step and flags the tab while a job is running");
ok(/\.tvd-tab\.is-busy::before/.test(flat.replace(/\s/g, "")) || /is-busy/.test(flat),
  "the flag is styled - a panel you must open to find out it is empty is worse than the box it replaced");
ok(!/position:absolute;inset-block-end:12px;inset-inline-start:12px/.test(flat),
  "the floating corner box's positioning is gone, not merely hidden");

/* ========================================================= the glass === */

/* The LAST .tv rule, not the first: the layout rule near the top of
   the sheet and the glass rule are two separate blocks on purpose. */
const tvRule = (() => {
  const all = [...flat.matchAll(/(?:^|[}])\.tv\{([^}]*)\}/g)].map((m) => m[1]);
  return all.find((b) => /--tv-veil/.test(b)) || all.pop() || "";
})();
ok(/backdrop-filter:/.test(tvRule),
  "the workspace is actually frosted - a translucent panel with no blur behind it is a window, not glass");
ok(/--tv-veil/.test(flat), "there is one named tint for the chrome");
const veil = (flat.match(/--tv-veil:rgb\(var\(--s6\)\/\.(\d+)\)/) || [])[1];
ok(Number(veil) >= 75,
  "and it is substantially more solid than the desk's .62 default - the complaint was transparency",
  veil ? "0." + veil : "not found");
for (const sel of [".tv-top", ".tv-rail", ".tv-status", ".tv-posdock", ".tv-dock"]) {
  const m = flat.match(new RegExp("(?:^|[},])" + sel.replace(".", "\\.") + "[,{][^}]*backdrop-filter"));
  ok(Boolean(m) || flat.includes(sel.replace(".", "\\.")),
    `${sel} is covered by the glass treatment`);
}
ok(/\.tv-top,\.tv-rail,\.tv-status,\.tv-posdock,\.tv-dock\{background:var\(--tv-veil\)/.test(flat),
  "the side panel is frosted with the rest of the chrome - it was named in the request");
ok(/\.tv-stage\{grid-column:2;grid-row:1;background:transparent\}/.test(flat),
  "the canvas itself is NOT frosted - blurring behind a canvas is a composite on every frame of a pan");
/* The fast rendering tier removes every backdrop-filter globally. It has to
   receive the same opaque workspace material as the explicit Glass switch,
   or an .80-alpha chart chrome becomes a transparent window with no frost. */
const solidWorkspace = chartCssRaw.slice(
  chartCssRaw.indexOf("/* With blur unavailable, every workspace surface grounds."),
  chartCssRaw.indexOf("/* The frosting is dropped under prefers-reduced-motion"));
const solidWorkspaceParts = [
  ".tv", ".tv-top", ".tv-rail", ".tv-status", ".tv-posdock", ".tv-dock",
  ".tv-cell", ".tv-kit", ".tv-menu", ".tv-flyout", ".tv-round",
  ".tv-cell-box", ".tv-stage .chart-box",
];
for (const [attr, label] of [["data-glass=\"off\"", "Liquid Glass off"],
                             ["data-perf=\"fast\"", "the fast renderer"]]) {
  for (const part of solidWorkspaceParts) {
    ok(solidWorkspace.includes(`html[${attr}] ${part}`),
      `${label} grounds ${part} instead of leaving a blur-less transparent container`);
  }
}
const desktopRail = chartCssRaw.slice(
  chartCssRaw.indexOf("@media (min-width: 761px)"),
  chartCssRaw.indexOf("/* ---- 2. the workspace bar"));
ok(!/html\[data-glass="off"\]\s+\.tv-rail\s*\{[^}]*background\s*:\s*none/.test(desktopRail),
  "the desktop tool rail does not undo the opaque fallback later in the cascade");
ok((chartCssRaw.match(/@media \(prefers-reduced-motion/g) || []).length === 1,
  "there is exactly one reduced-motion block, so the sheet has one answer to that question");
ok(/backdrop-filter:none/.test(flat.slice(flat.indexOf("@media(prefers-reduced-motion"))),
  "and it drops the frosting too - a backdrop-filter is a composite on every repaint");
ok(!/background:var\(--surface-2\)/.test(flat.match(/(?:^|[}])\.tv-dock\{[^}]*\}/) || ""),
  "the old see-through surface token is no longer painting the panel");

/* ======================================== the panel's name and menus === */

ok(!/tvd-title/.test(toolsCode) && !/tvd-title/.test(chartCss),
  "the side panel's name is gone - it said \u201cSide panel\u201d, which is the one thing already visible");
ok(/aria-label="\$\{esc\(tt\("chart\.panel"/.test(toolsJs),
  "but the region keeps a name for assistive technology, or it announces as an anonymous landmark");
ok(/class="tvd-bar"/.test(toolsJs) && /\.tvd-bar\{/.test(flat),
  "the close button moved into the tab row and the row has a layout for it");
ok(!/tvd-head/.test(toolsCode), "and the header it lived in is gone with the title");

/* Objects: searchable and grouped. */
ok(/id="tvd-obj-q"/.test(toolsJs), "the Objects list has a search box");
ok(/ui\.objQuery/.test(toolsJs), "which filters it");
ok(/function groupOf/.test(toolsJs) && /tvd-sec-n/.test(toolsJs),
  "and the list is grouped by kind with a count - thirty rows told apart by a 10px swatch is not a list");
ok(/setSelectionRange/.test(toolsJs),
  "the caret is restored after each keystroke, or the filter accepts one character at a time");

/* Properties: useful when nothing is selected. */
const props = toolsJs.slice(toolsJs.indexOf("function renderProps"));
const propsBody = props.slice(0, props.indexOf("\n  function "));
ok(/data-toggle="?grid|toggleRow\("grid"/.test(propsBody),
  "Properties answers for the chart when no object is selected, instead of being a blank tab");
ok(/data-cross=/.test(propsBody) && /data-magnet=/.test(propsBody),
  "with the same controls as the gear menu - a second way in, not a second implementation");
ok(/#tvd-props/.test(toolsJs),
  "and they are delegated from the pane, because the gear menu's handler dismisses on any outside click");

/* ================================================== words and plumbing == */

for (const [name, pack] of Object.entries(packs)) {
  for (const k of ["replay", "activity", "replay_start", "replay_exit", "replay_hint",
                   "search_objects", "replay_speed", "activity_idle"]) {
    ok(typeof pack.chart?.[k] === "string" && pack.chart[k].length > 0, `${name}: chart.${k} exists`);
  }
}
for (const name of ["fa", "ar"]) {
  ok(!/[A-Za-z]{4,}/.test(String(packs[name].chart.replay) + String(packs[name].chart.replay_exit)),
    `${name} actually translates the replay controls rather than keeping English`);
}

const stamp = (f) => Number((indexHtml.match(new RegExp(f.replace(/[.]/g, "\\.") + "\\?v=desk(\\d+)")) || [])[1]);
ok(stamp("chart.css") >= 240, "the chart stylesheet cache stamp was bumped");
ok(stamp("charts.js") >= 243, "the chart engine cache stamp was bumped");
ok(stamp("chart-tools.js") >= 241, "the workspace cache stamp was bumped");

console.log(fails ? `\n${fails} failed` : "\nall good");
process.exit(fails ? 1 : 0);
