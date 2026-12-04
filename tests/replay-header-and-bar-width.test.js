/**
 * Replay moves to the chart header, and a candle stops changing size.
 *
 * Three faults were reported together and they are all one idea:
 * something that should be fixed was being derived from something
 * that moves.
 *
 *   1. Replay was a permanent tab in the side panel. It is a mode,
 *      not a view, so it is entered from a red button in the header
 *      and the window is picked in a modal.
 *   2. While a replay is running the Trade tab becomes Replay. The
 *      order ticket is the one pane that would lie during a replay -
 *      it places live orders at the live price.
 *   3. Bar width was plotW / (number of bars loaded). With a full
 *      history that is the same number as plotW / span and nobody
 *      noticed; with a short one the candles were drawn as wide as
 *      the frame and shrank with every bar that arrived. Replay
 *      starts with ONE bar, so it showed there most clearly, and the
 *      backtest panel - which has its own drawing code with the same
 *      mistake in it - started with its bars far apart and ended
 *      with them fused.
 *
 * The width is checked by running the real chart engine in jsdom and
 * measuring, not by reading the source: the arithmetic is the whole
 * claim, and a regex would pass on code that computes it wrongly.
 */

const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let failed = 0;
function check(name, cond, detail) {
  const good = cond === true;
  if (!good) failed++;
  console.log(`${good ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

// ── a chart workspace, really mounted ────────────────────────────────
const dom = new JSDOM("<div id='app'></div>", { url: "https://x.test/", pretendToBeVisual: true });
const w = dom.window;
global.window = w;
global.document = w.document;
global.navigator = w.navigator;
global.localStorage = w.localStorage;
/* On globalThis, not only on dom.window: the sources are evaluated
   through new Function, so bare globals in them resolve to Node's. */
global.requestAnimationFrame = (f) => setTimeout(f, 0);
global.ResizeObserver = w.ResizeObserver = class {
  observe() {} unobserve() {} disconnect() {}
};
w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, {
  get: (t, k) => (k === "measureText" ? () => ({ width: 10 }) : () => {}),
  set: () => true,
});

for (const f of ["apps/web/js/datetime.js", "apps/web/js/charts.js",
                 "apps/web/js/chart-series.js", "apps/web/js/chart-tools.js"]) {
  new Function(read(f)).call(w);
}
global.AurionWhen = w.AurionWhen;
global.AurionSeries = w.AurionSeries;
const CT = w.AurionChartUI;
const $ = (id) => w.document.getElementById(id);

w.document.getElementById("app").innerHTML =
  CT.html({ symbol: "EURUSD", timeframe: "M15", ticket: "<div id='ticket'>t</div>" });

const tabsNow = () => [...w.document.querySelectorAll("[data-dock]")]
  .filter((b) => !b.hidden).map((b) => b.dataset.dock);
const selected = () => {
  const on = [...w.document.querySelectorAll("[data-dock]")].find((b) => b.classList.contains("on"));
  return on ? on.dataset.dock : "";
};

// ── 1. the button, on the chart it replays ───────────────────────────
/* Replay moved out of the page header and onto each chart: with as
   many as four charts on the stage, one header button could not say
   which of them it meant, and the transport could not say which chart
   it was driving. Each cell arms its own, and the transport is drawn
   in that cell's own footer - asked for in those words, including for
   the single-chart case this file exercises. */
const go = w.document.querySelector('[data-cell-replay="1"]');
check("replay is a button in the chart's own header", !!go && !!go.closest(".tv-cell-top"));
check("it belongs to the main chart", !!go && !!go.closest(".tv-cell-main"));
check("it says it is not running yet", !!go && go.getAttribute("aria-pressed") === "false");
check("there is a footer waiting for its transport",
  !!w.document.querySelector('[data-cell-foot="1"]'));
check("which shows nothing until a replay is armed",
  w.document.querySelector('[data-cell-foot="1"]').hidden);
check("and the old header button is gone rather than hidden", !$("tv-replay"));

const chartCss = read("apps/web/css/chart.css");
check("the armed button is lit like every other switch on this page",
  /\.tv-cell-btn\.on\s*\{[^}]*color:\s*var\(--accent\)/.test(chartCss));
check("the footer is laid out as a strip rather than as the column it was",
  /\.tvr-strip\s*\{[^}]*display:\s*flex/.test(chartCss));

// ── 2. replay is not a tab, and never was one again ──────────────────
check("replay is not one of the panel's tabs", !tabsNow().includes("replay"), tabsNow().join(" "));
check("the trade ticket is", tabsNow().includes("trade"));

// ── mount a chart with some history ──────────────────────────────────
const { CandleChart } = require("../apps/web/js/charts.js");
const cv = $("cv-desk");
cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 500 });
Object.defineProperty(cv, "clientWidth", { value: 900 });
Object.defineProperty(cv, "clientHeight", { value: 500 });
const bars = Array.from({ length: 200 }, (_, i) => ({
  time: `2024-03-${String(1 + Math.floor(i / 24)).padStart(2, "0")} ${String(i % 24).padStart(2, "0")}:00`,
  open: 1, high: 1.1, low: 0.9, close: 1.05,
}));
const chart = new CandleChart(cv, {});
chart.setBars(bars);
CT.bind(chart, {});

check("binding a chart does not reveal a replay tab", !tabsNow().includes("replay"));

// ── 3. the modal ─────────────────────────────────────────────────────
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
click(w.document.querySelector('[data-cell-replay="1"]'));
const modal = $("tvr-modal");
check("pressing it opens a modal", !!modal);
check("the modal is a modal", !!modal && !!modal.querySelector('[role="dialog"][aria-modal="true"]'));
check("with a date at each end", !!$("tvr-from") && !!$("tvr-to"));
check("and a start button", !!$("tvr-start"));
check("the dates default to the loaded history rather than to blank",
  !!$("tvr-from").value && !!$("tvr-to").value, `${$("tvr-from").value} → ${$("tvr-to").value}`);

// Cancelling leaves everything as it was.
click($("tvr-cancel"));
check("cancelling closes it without starting anything", !$("tvr-modal") && !chart.replay);

// ── 4. starting hands the trade tab's place to replay ────────────────
click(w.document.querySelector('[data-cell-replay="1"]'));
$("tvr-from").value = "2024-03-03";
$("tvr-to").value = "2024-03-06";
click($("tvr-start"));

check("starting a replay closes the picker", !$("tvr-modal"));
check("the chart is in replay", !!chart.replay);
check("the chart's button now reads as pressed",
  w.document.querySelector('[data-cell-replay="1"]').getAttribute("aria-pressed") === "true");
/* The ticket stays. It used to be swapped out because replay took
   over the one panel both of them shared; replay has its own footer
   now, so there is nothing to take over and no reason to take the
   trade ticket away from someone who is replaying a setup. */
check("the trade ticket stays where it is", tabsNow().includes("trade"), tabsNow().join(" "));
check("the transport is in the chart's footer",
  !w.document.querySelector('[data-cell-foot="1"]').hidden &&
  !!w.document.querySelector('[data-cell-foot="1"] #tvr-seek'));
check("the transport is there to be used", !!$("tvr-seek") && !!$("tvr-stop"));
for (const k of ["rewind", "back", "play", "fwd"]) {
  check(`the transport has ${k}`, !!w.document.querySelector(`[data-replay="${k}"]`));
}

// ── 5. the candles do not change size as the replay runs ─────────────
const widths = [];
for (const at of [0, 1, 5, 20, 60]) {
  chart.seekReplay(at);
  const L = chart.layout();
  widths.push({ at, bars: L.rows.length, bw: Number(L.bw.toFixed(3)), right: Number(L.xOf(L.rows.length - 1).toFixed(1)) });
}
const bw0 = widths[0].bw;
check("a candle is the same width on the first bar as on the sixtieth",
  widths.every((v) => v.bw === bw0),
  widths.map((v) => `${v.bars}:${v.bw}`).join(" "));
/* The newest bar must not travel either. If the frame filled from the
   left the whole chart would slide sideways under the crosshair on
   every single step, which is its own kind of unreadable. */
check("and the newest candle stays where it is",
  widths.every((v) => v.right === widths[0].right),
  widths.map((v) => v.right).join(" "));
check("the empty part of the frame is real space, not stretched candles",
  chart.layout().lead > 0);

// Entering replay must not re-zoom either.
check("entering replay keeps the zoom the trader was on", chart.span === 120, String(chart.span));

// ── 6. leaving gives the ticket back ─────────────────────────────────
click($("tvr-stop"));
check("leaving ends the replay", !chart.replay);
check("the trade ticket is still there", tabsNow().includes("trade"));
check("the footer empties and folds away",
  w.document.querySelector('[data-cell-foot="1"]').hidden &&
  !w.document.querySelector('[data-cell-foot="1"] #tvr-seek'));
check("and the chart's button reads as idle again",
  w.document.querySelector('[data-cell-replay="1"]').getAttribute("aria-pressed") === "false");
check("the panel is not left on a tab that is not there",
  selected() !== "replay" && tabsNow().includes(selected()), selected());

// ── 7. a short series is drawn at a normal bar width ─────────────────
//
// The same fault away from replay: nine bars used to be a nine-bar
// chart, stretched across the whole plot.
const small = new CandleChart(cv, {});
small.setBars(bars.slice(0, 9));
const Ls = small.layout();
check("nine bars are nine bars, not a nine-bar chart",
  Ls.bw < 40 && Ls.lead > 0, `bw ${Ls.bw.toFixed(1)}, lead ${Ls.lead}`);
check("they are still anchored to the right-hand edge",
  Ls.xOf(Ls.rows.length - 1) > Ls.plotR - Ls.bw * (small.rightPad + 2));

// ── 8. the source of the fix, in both engines ────────────────────────
const chartsJs = read("apps/web/js/charts.js");
check("the chart divides the plot by the span, not by the bar count",
  /const cells = Math\.max\(1, Math\.max\(Math\.round\(this\.span\)/.test(chartsJs));
check("x-to-bar conversions go through the padded origin",
  !/\(x - L\.padL\) \/ \(L\.bw/.test(chartsJs) && chartsJs.includes("L.cellL"));
check("new data no longer re-zooms the chart",
  /this\.span = Math\.max\(8, prevSpan\);/.test(chartsJs));

const appJs = read("apps/web/js/app.js");
check("the backtest window is a window, not a bar count",
  /const span = Math\.max\(1, \(v && v\.span\) \|\| BT_REPLAY_SPAN\);/.test(appJs));
check("the backtest chart sizes its bars from the window too",
  appJs.includes("const cell = iw / cells;") && appJs.includes("Math.min(9, cell * 0.68)"));
check("and it pans by the cell rather than by the bar",
  appJs.includes("g.cells ? (g.w - g.padL - g.padR) / g.cells"));

// ── 9. strings ───────────────────────────────────────────────────────
for (const code of ["fa", "en", "ar"]) {
  const pack = JSON.parse(read(`lang/${code}.json`));
  const ok = typeof pack.chart?.replay_pick === "string" && pack.chart.replay_pick.length > 0
    && typeof pack.common?.cancel === "string";
  check(`the ${code} pack has the picker's labels`, ok);
}

console.log(failed ? `\n${failed} FAILED` : "\nall good");
process.exit(failed ? 1 : 0);
