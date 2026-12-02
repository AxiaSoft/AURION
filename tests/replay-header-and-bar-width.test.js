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

// ── 1. the header button ─────────────────────────────────────────────
const go = $("tv-replay");
check("replay is a button in the chart header", !!go && !!go.closest(".tv-top"));
check("it is the red one", !!go && go.classList.contains("tv-replay"));
check("it says it is not running yet", !!go && go.getAttribute("aria-pressed") === "false");
check("it opens a dialog rather than a menu", !!go && go.getAttribute("aria-haspopup") === "dialog");

const chartCss = read("apps/web/css/chart.css");
check("the header button is painted in the bad/red colour",
  /\.tv-btn\.tv-replay\s*\{[^}]*color:\s*var\(--bad\)/.test(chartCss));
check("and fills in while a replay is running",
  /\.tv-btn\.tv-replay\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--bad\)/.test(chartCss));

// ── 2. replay is not a tab until it is ───────────────────────────────
check("replay is not one of the panel's tabs at rest",
  !tabsNow().includes("replay"), tabsNow().join(" "));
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

check("binding a chart does not reveal the replay tab", !tabsNow().includes("replay"));

// ── 3. the modal ─────────────────────────────────────────────────────
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
click($("tv-replay"));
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
click($("tv-replay"));
$("tvr-from").value = "2024-03-03";
$("tvr-to").value = "2024-03-06";
click($("tvr-start"));

check("starting a replay closes the picker", !$("tvr-modal"));
check("the chart is in replay", !!chart.replay);
check("the header button now reads as pressed",
  $("tv-replay").getAttribute("aria-pressed") === "true");
check("the trade ticket has stood down", !tabsNow().includes("trade"), tabsNow().join(" "));
check("replay has taken its place", tabsNow().includes("replay"));
check("and the panel is showing it", selected() === "replay", selected());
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
check("the trade ticket comes back", tabsNow().includes("trade"));
check("replay stands down again", !tabsNow().includes("replay"));
check("and the panel is not left on a hidden tab",
  selected() !== "replay" && tabsNow().includes(selected()), selected());
check("the header button is not pressed any more",
  $("tv-replay").getAttribute("aria-pressed") === "false");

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
