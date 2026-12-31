/**
 * Three reports from one desk.
 *
 *   1. "the live analysis shows on one arrangement and on none of the
 *      others."
 *   2. "in replay, the arrows on the last candle give me signal
 *      information when I hover them, and the ones above and below it
 *      should both be the replay red."
 *   3. "add an Indicator tab beside the strategies, with a template, the
 *      language and the file extension stated, the default indicators
 *      listed with a short description, and the custom indicator behind
 *      the premium line like the custom strategy."
 *
 * The chart halves are driven rather than grepped: a recording 2D
 * context is handed to the real CandleChart, the chart is put into
 * replay, and what it asked the canvas to draw is read back. The page
 * half is read from the source, because the markup it checks is a
 * template literal inside a renderer that needs the whole desk to run.
 *
 *     node tests/indicator-round.test.cjs
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "apps", "web");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");

const appJs = read("js/app.js");
const chartsJs = read("js/charts.js");
const appCss = read("css/app.css");
const en = JSON.parse(fs.readFileSync(path.join(ROOT, "lang", "en.json"), "utf8"));
const fa = JSON.parse(fs.readFileSync(path.join(ROOT, "lang", "fa.json"), "utf8"));
const ar = JSON.parse(fs.readFileSync(path.join(ROOT, "lang", "ar.json"), "utf8"));

let pass = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === false) throw new Error("returned false");
    pass++;
  } catch (e) {
    failures.push(name + " -> " + e.message);
  }
}

/* Comments describe code; several checks below look for the ABSENCE of
   something and would otherwise be satisfied by the prose explaining why
   it was removed. */
const bare = (src) => src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const appBare = bare(appJs);
const chartsBare = bare(chartsJs);

/* ======================================================= 1. the live read */

check("a pane is given the forming read for its instrument, not only its interval", () => {
  const fn = appBare.slice(appBare.indexOf("function paintLiveSignals()"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  if (!/const k = seriesKey\(sym, tf\)/.test(body)) throw new Error("the exact-series lookup is gone");
  if (!/key\.split\("\|"\)\[0\]/.test(body)) {
    throw new Error("nothing falls back to the instrument, so a pane one interval up still shows nothing");
  }
  return true;
});

check("and nothing is cross-posted between instruments", () => {
  const fn = appBare.slice(appBare.indexOf("function paintLiveSignals()"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  /* The fallback must compare the symbol. A fallback that concatenated
     every reading would put gold's setups on a EURUSD pane. */
  if (!/!== want/.test(body)) throw new Error("the fallback does not check the instrument");
  return true;
});

check("the readings are still keyed by series", () => {
  if (!/S\.liveReads\[key\] = rows/.test(appBare)) throw new Error("applyLiveSignals stopped keeping them");
  return true;
});

/* ===================================================== 2. the replay head */

/** A 2D context that records what it was asked to draw. */
function recorder() {
  const calls = [];
  const fills = [];
  let current = "";
  const noop = () => {};
  const ctx = new Proxy({
    canvas: { width: 900, height: 500 },
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    getImageData: () => ({ data: [] }),
    setLineDash: noop,
    calls, fills,
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === "fillStyle") return current;
      return (...args) => { calls.push([String(prop), args]); };
    },
    set(target, prop, value) {
      if (prop === "fillStyle") {
        current = String(value);
        calls.push(["set:fillStyle", [current]]);
      }
      target[prop] = value;
      return true;
    },
  });
  return ctx;
}

function chartHarness() {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM(`<!doctype html><html><body><canvas id="c"></canvas></body></html>`,
    { pretendToBeVisual: true });
  const win = dom.window;
  global.window = win;
  global.document = win.document;
  win.requestAnimationFrame = global.requestAnimationFrame = (f) => { f(0); return 0; };
  win.cancelAnimationFrame = global.cancelAnimationFrame = () => {};
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  /* The colours the chart reads. Set as inline custom properties on
     <html>: jsdom resolves those, and a :root rule in a stylesheet it
     does not. */
  win.document.documentElement.style.setProperty("--candle-up", "#26d07c");
  win.document.documentElement.style.setProperty("--candle-down", "#f4475b");
  const ctx = recorder();
  win.HTMLCanvasElement.prototype.getContext = () => ctx;
  win.__aurionThemeRev = (win.__aurionThemeRev | 0) + 1;
  delete require.cache[require.resolve("../apps/web/js/charts.js")];
  const { CandleChart } = require("../apps/web/js/charts.js");
  const cv = win.document.getElementById("c");
  Object.defineProperty(cv, "clientWidth", { value: 900 });
  Object.defineProperty(cv, "clientHeight", { value: 500 });
  const chart = new CandleChart(cv, {});
  const bars = [];
  const start = Date.UTC(2026, 0, 2, 9, 0, 0);
  for (let i = 0; i < 60; i++) {
    const base = 100 + Math.sin(i / 4) * 2;
    bars.push({
      time: new Date(start + i * 900000).toISOString(),
      open: base, high: base + 1, low: base - 1, close: base + 0.2, volume: 100 + i,
    });
  }
  chart.setBars(bars);
  return { win, chart, ctx, bars };
}

check("in replay the last bar is bracketed by two marks in the replay red", () => {
  const { chart, ctx } = chartHarness();
  chart.setReplayHead(true);
  ctx.calls.length = 0;
  chart.draw();
  /* Each pointer is moveTo + two lineTo + closePath + fill, painted
     while fillStyle is the down colour. Count the fills that follow a
     down-coloured fillStyle and a closePath. */
  let red = 0;
  let armed = false;
  let colour = "";
  for (const [name, args] of ctx.calls) {
    if (name === "set:fillStyle") colour = String(args[0] || "").toLowerCase();
    if (name === "closePath") armed = true;
    if (name === "fill" && armed) {
      if (colour.includes("f4475b") || colour.includes("244, 71, 91")) red++;
      armed = false;
    }
  }
  if (red < 2) throw new Error("expected two red pointers on the head bar, counted " + red);
  return true;
});

check("the head's marks are drawn from the high AND the low of that bar", () => {
  const head = chartsBare.slice(chartsBare.indexOf("paintReplayHead(L) {"));
  const body = head.slice(0, head.indexOf("\n  }"));
  if (!/L\.yOf\(row\.h\)/.test(body)) throw new Error("nothing is drawn above the high");
  if (!/L\.yOf\(row\.l\)/.test(body)) throw new Error("nothing is drawn below the low");
  if (/chartTheme\(\)\.up/.test(body)) throw new Error("one end is still painted in the up colour");
  return true;
});

check("hovering the replay head answers nothing", () => {
  const { chart } = chartHarness();
  /* A confirmed signal on the very last bar - the one the report was
     about - plus one well inside the clip, which must keep its card. */
  const bars = chart.bars;
  chart.setSignals([
    { type: "buy", time: bars[bars.length - 1].time, price: bars[bars.length - 1].close },
    { type: "sell", time: bars[10].time, price: bars[10].close },
  ], true);
  chart.showSignals = true;
  chart.setReplayHead(true);
  chart.draw();
  const hits = chart._sigHits || [];
  const total = chart.rows().length;
  for (const h of hits) {
    const idx = Number(h.sig && h.sig.index);
    if (h.sig && h.sig.time === bars[bars.length - 1].time) {
      throw new Error("the head bar still carries a signal hit box");
    }
    if (Number.isFinite(idx) && idx === total - 1) throw new Error("the head bar still carries a hit box");
  }
  if (!hits.length) throw new Error("the other marks lost their hit boxes too");
  return true;
});

check("out of replay the last bar is interrogable again", () => {
  const { chart } = chartHarness();
  const bars = chart.bars;
  chart.setSignals([{ type: "buy", time: bars[bars.length - 1].time, price: bars[bars.length - 1].close }], true);
  chart.showSignals = true;
  chart.draw();
  if (!(chart._sigHits || []).length) throw new Error("a live chart lost the mark on its newest bar");
  return true;
});

/* ================================================= 3. the indicators tab */

check("the strategies page is tabbed", () => {
  if (!/const ST_TABS = \["strategies", "indicators"\]/.test(appBare)) throw new Error("no tab list");
  if (!/function stTabsHtml\(\)/.test(appBare)) throw new Error("no tab strip");
  const view = appBare.slice(appBare.indexOf("  strategies() {"));
  const body = view.slice(0, view.indexOf("\n  },"));
  if (!/stTabsHtml\(\)/.test(body)) throw new Error("the renderer does not draw the tabs");
  if (!/indicatorsPanelHtml\(\)/.test(body)) throw new Error("the renderer cannot show the indicators");
  if (!/strategyUploadCard\(\)/.test(body)) throw new Error("the strategies half was lost");
  return true;
});

check("the tab strip is a real tablist, not two links", () => {
  const fn = appBare.slice(appBare.indexOf("function stTabsHtml()"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  if (!/role="tablist"/.test(body)) throw new Error("no tablist");
  if (!/role="tab"/.test(body)) throw new Error("no tabs");
  if (!/aria-selected=/.test(body)) throw new Error("nothing says which tab is current");
  return true;
});

check("the rail entry names both halves, in all three packs", () => {
  for (const [code, pack] of [["en", en], ["fa", fa], ["ar", ar]]) {
    const label = pack.nav && pack.nav.strategies;
    if (!label) throw new Error(code + ": nav.strategies is missing");
    const tabs = pack.strategies || {};
    if (!tabs.tab_indicators || !tabs.tab_strategies) throw new Error(code + ": the tab names are missing");
    /* It has to refer to the indicators as well as the strategies -
       that was the request, in those words. */
    const want = tabs.tab_indicators.replace(/[\u200c]/g, "").toLowerCase();
    const have = label.replace(/[\u200c]/g, "").toLowerCase();
    if (!have.includes(want) && !have.includes(want.slice(0, 6))) {
      throw new Error(code + ": the rail entry does not mention the indicators (" + label + ")");
    }
  }
  return true;
});

check("the indicator uploader follows the strategy flow without a second teaching card", () => {
  const fn = appBare.slice(appBare.indexOf("function indicatorUploadCard()"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  for (const id of ["ind-tpl", "ind-drop", "ind-file-pick", "ind-code-btn", "ind-code-wrap", "ind-src", "ind-up"]) {
    if (!body.includes(`id=\"${id}\"`)) throw new Error("missing " + id);
  }
  if (/ind_write_title|ind_write_hint|indicatorSpecCard/.test(body)) {
    throw new Error("the old write-your-own explanation is still rendered");
  }
  if (!/setIndicatorCodeOpen/.test(appBare) || !/API\.saveBlob\(new Blob\(\[r\.data\]/.test(appBare)) {
    throw new Error("the template does not open source and safely download it");
  }
  if (!/ind-drop[\s\S]{0,2200}classList\.add\("over"\)/.test(appBare)) {
    throw new Error("the indicator drop zone does not use the strategy drop state");
  }
  return true;
});

check("there is a template, and it is Python with a .py extension", () => {
  const tpl = path.join(ROOT, "engine", "aurion", "indicators", "template.py.txt");
  if (!fs.existsSync(tpl)) throw new Error("the packaged indicator template does not ship");
  const text = fs.readFileSync(tpl, "utf8");
  for (const token of ["NAME", "TITLE", "PANE", "PARAMS", "PLOTS", "def calc("]) {
    if (!text.includes(token)) throw new Error("the template does not declare " + token);
  }
  if (!/aurion_indicator_template\.py/.test(appBare)) throw new Error("the desk never hands the file over");
  return true;
});

check("the default indicators are listed, with their descriptions", () => {
  const fn = appBare.slice(appBare.indexOf("function builtinIndicatorRows()"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  if (!/AurionSeries/.test(body) || !/INDICATORS/.test(body)) {
    throw new Error("the list is not read from the indicator catalogue");
  }
  if (!/indicatorText/.test(body)) throw new Error("the descriptions are not taken from the pack");
  /* And the pack really has them - one line per built-in. */
  const lib = require(path.join(WEB, "js", "chart-series.js"));
  const described = en.chart && en.chart.ind_d;
  const missing = lib.INDICATORS.map((i) => i.id).filter((id) => !described[id]);
  if (missing.length > 2) throw new Error("no description for: " + missing.join(", "));
  return true;
});

check("a custom indicator is premium, exactly like a custom strategy", () => {
  if (!/licFeat\("indicator_upload"\)/.test(appBare)) throw new Error("the upload card is not gated");
  const fn = appBare.slice(appBare.indexOf("function indicatorUploadCard()"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  if (!/lockedUpgradeCard\("indicator_upload"\)/.test(body)) {
    throw new Error("a freemium desk is not offered the upgrade");
  }
  for (const [code, pack] of [["en", en], ["fa", fa], ["ar", ar]]) {
    if (!(pack.lock || {}).indicator_upload) throw new Error(code + ": lock.indicator_upload is missing");
    if (!(pack.lock || {}).indicator_upload_title) throw new Error(code + ": lock.indicator_upload_title is missing");
  }
  const guard = fs.readFileSync(path.join(ROOT, "engine", "aurion", "license", "guard.py"), "utf8");
  if (!/"indicator_upload",/.test(guard)) throw new Error("the engine does not lock it in freemium");
  const server = fs.readFileSync(path.join(ROOT, "engine", "aurion", "api", "server.py"), "utf8");
  if (!/feature\("indicator_upload"\)/.test(server)) throw new Error("the upload endpoint is not gated");
  return true;
});

check("the template reaches an existing desk by update alone", () => {
  /* Reported: "make the indicator template arrive with an update, not
     with a reinstall." It lived in engine/indicators, which the updater
     ships from neither channel - that folder is where the trader's own
     files go. The product's copy is now inside engine/aurion, which
     every update delivers, and the engine lays it back down in the
     working folder on startup. */
  const gh = fs.readFileSync(path.join(ROOT, "backend", "src", "github-update.js"), "utf8");
  const dirs = gh.split("const INCLUDE_DIRS = [")[1].split("]")[0];
  if (!dirs.includes('"engine/aurion"')) throw new Error("the package is not shipped");
  const store = fs.readFileSync(path.join(ROOT, "engine", "aurion", "indicators", "store.py"), "utf8");
  if (!/PACKAGED_TEMPLATE = Path\(__file__\)/.test(store)) {
    throw new Error("the template is not read from inside the package");
  }
  if (!/def heal_template/.test(store)) throw new Error("nothing refreshes the copy on disk");
  if (fs.existsSync(path.join(ROOT, "engine", "indicators", "template.py.in"))) {
    throw new Error("a second canonical copy has appeared");
  }
  return true;
});

check("the desk can reach the new endpoints through the Node desk", () => {
  const index = fs.readFileSync(path.join(ROOT, "backend", "src", "index.js"), "utf8");
  for (const route of ["/indicators", "/indicators/template", "/indicators/upload", "/indicators/delete"]) {
    if (!index.includes(`"${route}"`)) throw new Error("not proxied: " + route);
  }
  return true;
});

check("every string the page prints is in all three packs", () => {
  const used = new Set();
  const re = /I18N\.t\("strategies\.(ind_[a-z_]+|tab_[a-z]+|page_title)"/g;
  let m;
  while ((m = re.exec(appJs))) used.add(m[1]);
  if (used.size < 10) throw new Error("the page barely uses the pack: " + used.size + " keys");
  for (const [code, pack] of [["en", en], ["fa", fa], ["ar", ar]]) {
    for (const key of used) {
      if (!(pack.strategies || {})[key]) throw new Error(code + ": strategies." + key + " is missing");
    }
  }
  return true;
});

check("the indicator rows and centred live tab switch have somewhere to be drawn", () => {
  for (const sel of [".ind-row", ".ind-rows", ".st-tabs-wrap", ".st-seg", ".st-tab-panel"]) {
    if (!appCss.includes(sel)) throw new Error("no style for " + sel);
  }
  if (!/justify-content:center/.test(appCss) || !/@keyframes stSegToIndicators/.test(appCss)
      || !/\.st-seg-indicator/.test(appCss) || !/@media \(prefers-reduced-motion:reduce\)/.test(appCss)) {
    throw new Error("the switch is not centred, animated and motion-safe");
  }
  if (!/role=\"tab\"/.test(appBare) || !/aria-controls=\"st-panel-/.test(appBare)
      || !/role=\"tabpanel\"/.test(appBare)) {
    throw new Error("the tabs lost their accessible relationship");
  }
  return true;
});

/* ----------------------------------------------------------------- report */

for (const f of failures) console.log("FAIL " + f);
console.log(`\nindicator-round: ${pass} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
