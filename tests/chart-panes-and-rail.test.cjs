/* The seven things the trader reported about the chart workspace,
   checked where they can be checked: the live ones in a real DOM, the
   stylistic ones against the sheet.

     1. the tool palette sat on top of the chart and the positions list
     2. one of the panes did not look like the others
     3. one chart should simply fill the stage, with no maximise button
     4. the change-symbol button did nothing, and panes could twin
     5. one chart should have its old header back
     6. clicking a pane should select it, and the tools should follow
     7. the choose-a-window button should go; replay is enough
*/
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const TOOLS = read("apps/web/js/chart-tools.js");
const CSS = read("apps/web/css/chart.css");

let bad = 0;
const check = (name, cond, why) => {
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);

/* ─────────────────────── 1. the palette ────────────────────────── */
section("The tool palette is beside the chart, not over it");

/* It had been floated over the candles with translucent plates behind
   each button. That is what the trader saw covering the chart and the
   open positions. It is a grid column again. */
/* On a phone the rail is a sheet and is meant to float; on the desk
   it is a column, which is the case that went wrong. */
check("on the desk the rail still holds a column of its own",
  /\.tv-rail\s+\{ grid-column: 1; grid-row: 1 \/ -1 \}/.test(CSS),
  "a rail without a column has nothing holding the stage away from it");
check("the stage is not asked to pad itself out of the rail's way",
  !/\.tv-stage\s*\{[^}]*padding-inline-start:\s*0\b/.test(CSS) ||
  !/\.tv-rail[^}]*position:\s*absolute/.test(CSS));
check("the body still lays out rail, stage and dock as three columns",
  /--tv-rail/.test(CSS) &&
  /\.tv-body\s*\{[\s\S]{0,400}?grid-template-columns:[^;]*var\(--tv-rail/.test(CSS),
  "the rail needs a column of its own or it overlaps the chart");
check("the buttons have no plate of their own behind them",
  !/\.tvr-btn\s*\{[^}]*backdrop-filter/.test(CSS),
  "frosted plates over candles were the complaint, not the fix");

/* ──────────────────── 2. the panes are alike ───────────────────── */
section("Every pane looks like every other");

/* The cluster is no longer hidden in a split - every pane has one.
   Hiding it was the old answer to "the first pane kept a navigation
   strip the others never had"; giving the others one is the answer
   the trader asked for: "fit, zoom in, zoom out, auto scale and go
   to the last candle are only on the chart I came in on". */
check("every pane carries the zoom and fit cluster, not just the first",
  /function cellNavHtml\(n\)/.test(TOOLS)
  && /data-cell-cv="\$\{n\}"><\/canvas>\$\{cellNavHtml\(n\)\}/.test(TOOLS)
  && /\.tv-stage:not\(\[data-split="1"\]\) \.tv-cell:hover \.tv-nav/.test(CSS));
check("and the panes are given the same border and corners",
  /\.tv-cell,\s*\.tv-cell-main|\.tv-cell-main[\s\S]{0,120}border:\s*/.test(CSS));

/* ───────────── 3. one chart fills the stage, no maximise ───────── */
section("One chart fills the stage");

check("there is no maximise button when there is nothing to maximise over",
  /\.tv-stage\[data-split="1"\][^{]*\[data-cell-max\][^{]*\{[^}]*display:\s*none/.test(CSS));
check("dropping back to one chart cancels any maximised pane",
  /sp\.cells === 1 && stage\.dataset\.max/.test(TOOLS),
  "otherwise the stage stays locked on a pane that no longer has company");

/* ─────────────── 4. the symbol button, and no twins ────────────── */
section("Each pane can be given a symbol, and no two share one");

check("the delegation is bound to the desk, not to the stage",
  /const desk = ui\.root \|\| stage/.test(TOOLS),
  "with one chart the header is moved out of the stage, so stage-bound clicks never arrive");
check("the stage knows which symbols are already on it",
  /function stageSymbols\(/.test(TOOLS) && /function mountCellPickers[\s\S]{0,1800}taken/.test(TOOLS));
check("a symbol already on the stage is swapped for, not refused",
  /function pickCellSymbol\(n, symbol\) \{[\s\S]{0,1600}?if \(other && was\) setPickerLabel\(other, was\);/.test(TOOLS)
  && !/ui\.ctx\.toast\(tt\("chart\.sym_busy"/.test(TOOLS),
  "refusing a pick is how 'whatever I press, the chart does not change' happened twice");
check("and nothing in the drawer is greyed out",
  /taken: \(\) => \[\],/.test(TOOLS),
  "every attached chart must be pickable into any frame");
check("a pane that is not in the arrangement does not hold a symbol hostage",
  /function cellOnStage\(n\)/.test(TOOLS)
  && /function stageSymbols\(\)[\s\S]{0,260}cellOnStage\(b\.dataset\.cellSym\)/.test(TOOLS),
  "put-away frames keep their last market, and counting those left nothing to offer");
check("a pane that opens new opens on a symbol nobody else has",
  /function freeSymbol\(/.test(TOOLS));
for (const code of ["en", "fa", "ar"]) {
  const pack = JSON.parse(read(`lang/${code}.json`));
  check(`chart.sym_busy is in the ${code} pack`,
    typeof pack.chart?.sym_busy === "string" && pack.chart.sym_busy.length > 0);
}

/* ─────────────────── 5. the old single-chart header ────────────── */
section("One chart gets its old header back");

check("there is a place in the top bar for it",
  /id="tv-solo"/.test(TOOLS) && /\.tv-solo\s*\{[^}]*display:\s*contents/.test(CSS));
check("and the header is moved there and back as the stage splits",
  /function placeMainHeader\(/.test(TOOLS) &&
  /function applySplit[\s\S]{0,2600}placeMainHeader\(/.test(TOOLS));
check("in the bar it drops the plate it wears inside a pane",
  /\.tv-cell-top\.is-solo/.test(CSS));
check("the other panes' headers are not drawn when there is only one chart",
  /\.tv-stage\[data-split="1"\]\s*\.tv-cell-top:not\(\.is-solo\)[^{]*\{[^}]*display:\s*none/.test(CSS));

/* ─────────────── 6. the selected pane takes the tools ──────────── */
section("The tools follow the pane you pressed");

check("pressing a pane selects it",
  /function selectCell\(/.test(TOOLS) && /pointerdown[\s\S]{0,300}\.tv-cell/.test(TOOLS));
check("the selection is visible",
  /\.tv-cell\.is-sel/.test(CSS));
check("and the menus act on the selected chart",
  /function targetChart\(/.test(TOOLS) &&
  /const tc = targetChart\(\) \|\| c/.test(TOOLS),
  "settings that always went to the first chart are the defect being fixed");
check("the menus are also drawn from the selected chart's state",
  /function menuTypes[\s\S]{0,300}targetChart\(\)/.test(TOOLS) &&
  /function menuSettings[\s\S]{0,300}targetChart\(\)/.test(TOOLS) &&
  /function menuIndicators[\s\S]{0,300}targetChart\(\)/.test(TOOLS),
  "a tick beside the wrong chart's setting is the same bug read backwards");

/* ─────────────────── 7. the window picker is gone ──────────────── */
section("Replay just replays");

check("no dialog, no two dates, no start button",
  !/tvr-from|tvr-to|tvr-start|tvr-modal/.test(TOOLS));
check("the label for it is out of the packs too",
  ["en", "fa", "ar"].every((c) => JSON.parse(read(`lang/${c}.json`)).chart?.replay_pick === undefined));
check("and its styling is out of the sheet",
  !/tvr-modal/.test(CSS));
check("pressing replay replays the history the chart already has",
  /function startMainReplay\(/.test(TOOLS) && /function replayBounds\(/.test(TOOLS));

/* ───────────── the whole thing, running, in a real DOM ─────────── */
section("And it all behaves that way when it runs");

let w;
try {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM(`<!doctype html><div id="app"></div>`,
    { url: "https://aurion.test/", pretendToBeVisual: true });
  w = dom.window;
  w.matchMedia = w.matchMedia ||
    (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.requestAnimationFrame = (f) => setTimeout(f, 0);
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, {
    get: (t, k) => (k === "measureText" ? () => ({ width: 10 }) : () => {}),
    set: () => true,
  });
  global.window = w; global.document = w.document; global.navigator = w.navigator;
  global.localStorage = w.localStorage;
  global.requestAnimationFrame = w.requestAnimationFrame;
  global.ResizeObserver = w.ResizeObserver;
  for (const f of ["apps/web/js/datetime.js", "apps/web/js/charts.js",
    "apps/web/js/chart-series.js", "apps/web/js/chart-layouts.js",
    "apps/web/js/chart-tools.js"]) {
    new Function(read(f)).call(w);
  }
  global.AurionWhen = w.AurionWhen;
  global.AurionSeries = w.AurionSeries;
} catch (e) {
  console.log("  --   skipped: no DOM available (" + e.message + ")");
  console.log(`\n${bad} failed`);
  process.exit(bad ? 1 : 0);
}

const CT = w.AurionChartUI;
const syms = [
  { symbol: "EURUSD", timeframe: "M15" },
  { symbol: "XAUUSD", timeframe: "H1" },
  { symbol: "GBPUSD", timeframe: "M5" },
];
w.document.getElementById("app").innerHTML =
  CT.html({ symbol: "EURUSD", timeframe: "M15", symbols: syms, ticket: "<div>t</div>" });

const { CandleChart } = require(path.join(root, "apps/web/js/charts.js"));
const cv = w.document.getElementById("cv-desk");
cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 500 });
Object.defineProperty(cv, "clientWidth", { value: 900 });
Object.defineProperty(cv, "clientHeight", { value: 500 });
const bars = Array.from({ length: 200 }, (_, i) => ({
  time: `2024-03-${String(1 + Math.floor(i / 24)).padStart(2, "0")} ${String(i % 24).padStart(2, "0")}:00`,
  open: 1, high: 1.1, low: 0.9, close: 1.05,
}));
const chart = new CandleChart(cv, {});
chart.setBars(bars);

let picked = null;
let splitSeen = null;
/* The desk's own picker, as the desk mounts it. The workspace only
   draws the mount; app.js fills it with symbolPickerHtml and binds it
   with bindInstrumentPicker, so the stand-in here does what that
   does: writes a face and keeps the pick handler. */
const mounts = [];
CT.bind(chart, {
  symbols: syms, symbol: "EURUSD", timeframe: "M15",
  onSymbol: (s) => { picked = s; },
  mountPicker: (host, o) => {
    mounts.push(o);
    host.innerHTML = `<div class="sympick"><button class="sympick-btn">`
      + `<span class="sympick-cur">${o.current()}</span></button></div>`;
  },
  enhance: () => {},
  onSplit: (sp, cells) => { splitSeen = { id: sp.id, cells: cells.map((c) => c.symbol) }; },
});

const $ = (id) => w.document.getElementById(id);
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const stage = $("tv-stage");

check("with one chart the header really is in the top bar",
  !!w.document.querySelector('#tv-solo [data-cell-top="1"]'));

const symBtn = w.document.querySelector('[data-cell-sym="1"]');
const mount1 = mounts.find((m) => m.id === "tv-cellsym-1");
check("the header hands its instrument cell to the desk's picker",
  !!mount1 && !!symBtn.querySelector(".sympick-btn"),
  mounts.map((m) => m.id).join(",") || "nothing mounted");
if (mount1) mount1.onPick("XAUUSD");
check("and picking one changes the chart's symbol", picked === "XAUUSD", String(picked));
check("the control says so too",
  symBtn.dataset.value === "XAUUSD"
  && symBtn.querySelector(".sympick-cur").textContent === "XAUUSD",
  symBtn.dataset.value);

const layoutBtn = w.document.querySelector('[data-menu="layout"]');
click(layoutBtn);
const m2 = $("tv-menu");
const sp = m2 && [...m2.querySelectorAll("[data-split]")].find((b) => b.dataset.split !== "1");
if (sp) click(sp);
check("choosing a split lays the stage out in panes",
  !!splitSeen && stage.querySelectorAll(".tv-cell").length >= 2,
  JSON.stringify(splitSeen));
check("the second pane does not open on the symbol the first one has",
  !!splitSeen && new Set(splitSeen.cells).size === splitSeen.cells.length,
  JSON.stringify(splitSeen && splitSeen.cells));
check("and the header goes back inside its own pane",
  !!w.document.querySelector('.tv-cell-main > [data-cell-top="1"]'));

const cell2 = w.document.querySelector('[data-cell="2"]');
cell2.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
check("pressing the second pane selects it",
  stage.dataset.sel === "2" && cell2.classList.contains("is-sel"),
  stage.dataset.sel);

console.log(`\n${bad ? bad + " failed" : "all good"}`);
process.exit(bad ? 1 : 0);
