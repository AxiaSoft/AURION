/**
 * The full-screen chart page, and the backtest form.
 *
 * Reported after the first pass at the redesigns: "I meant the
 * full-screen chart page itself, not the list of EA charts" and "the
 * backtest page should be redesigned completely".
 *
 * What was actually wrong with the chart page was not its styling:
 *
 *   - the quote was one run of gold monospace reading
 *     "EURUSD  1.0850 / 1.0852". The symbol was printed again two
 *     centimetres from the picker that already names it, both sides
 *     of the market carried identical weight, and the SPREAD - what
 *     the trade costs, and the first thing to look at on a widening -
 *     was left to be subtracted by eye from two numbers that differ
 *     in their last digit;
 *
 *   - and the chart carried no legend. The page could state the
 *     market price to four decimals and nothing whatever about the
 *     candle it was drawing: no open, no high, no low, no close, no
 *     change on the bar before. Every terminal a trader has used puts
 *     that line in the corner of the chart.
 *
 * The backtest form was one undifferentiated column of controls with
 * nothing marking where one decision ended and the next began.
 *
 *     node tests/chart-page-redesign.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${c}.json`), "utf8"))]);

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};

const grab = (name) => {
  const i = APP.indexOf("function " + name + "(");
  if (i < 0) throw new Error("missing " + name);
  let d = 0;
  for (let k = APP.indexOf("{", i); k < APP.length; k++) {
    if (APP[k] === "{") d++;
    else if (APP[k] === "}") { d--; if (!d) return APP.slice(i, k + 1); }
  }
  throw new Error("unbalanced " + name);
};
const view = (name, next) => APP.slice(APP.indexOf(name + "() {"), APP.indexOf(next + "() {"));
const rule = (sel) => {
  const re = new RegExp("^\\s*" + sel + "\\s*\\{([^}]*)\\}", "gm");
  const out = [];
  let m;
  while ((m = re.exec(CSS))) out.push(m[1]);
  return out;
};

/* ---- run the three pure helpers without a browser ---------------- */
const stub = `
  const I18N = { lang:'en', locale:()=> 'en-US', t:(k)=> k };
  const esc = (x)=> String(x == null ? '' : x);
  const clsPnl = (n)=> Number(n)>0 ? 'up' : Number(n)<0 ? 'down' : '';
  const priceDp = (sym, sample)=> 5;
  const price = (v)=> Number(v).toFixed(5);
  let __el = null;
  const $ = ()=> __el;
  const S = {};
  const setS = (next)=> { Object.keys(S).forEach((k)=> delete S[k]); Object.assign(S, next); };
  const setEl = (e)=> { __el = e; };
`;
const F = new Function(stub
  + grab("tickLabel") + "\n" + grab("spreadLabel") + "\n"
  + grab("ohlcLegendHtml") + "\n" + grab("paintOhlcLegend") + "\n"
  + "return { tickLabel, spreadLabel, ohlcLegendHtml, paintOhlcLegend, setS, setEl, S };")();

const TICK = { snap: { ticks: { EURUSD: { bid: 1.08500, ask: 1.08520 } } }, symbol: "EURUSD" };
const BARS = [
  { time: "2026-01-01T10:00:00", open: 1.0800, high: 1.0820, low: 1.0795, close: 1.0810 },
  { time: "2026-01-01T10:15:00", open: 1.0810, high: 1.0860, low: 1.0805, close: 1.0850 },
];

/* ============================================== 1. the quote block */
F.setS(TICK);
check("the quote no longer repeats the symbol the picker already names",
  !/EURUSD/.test(F.tickLabel()) && /1\.08500 \/ 1\.08520/.test(F.tickLabel()),
  "the same word twice in one toolbar, costing the quote its room");

check("the spread is stated rather than implied",
  /function spreadLabel/.test(APP) && F.spreadLabel() === "20p",
  "got " + JSON.stringify(F.spreadLabel()));

check("...in points, so two instruments can be compared",
  /Math\.pow\(10, dp\)/.test(grab("spreadLabel")),
  "in the price's own decimals every pair reads 0.0002 and gold reads 0.35");

F.setS({ snap: { ticks: {} }, symbol: "EURUSD" });
check("no tick yet says nothing rather than a made-up zero",
  F.tickLabel() === "" && F.spreadLabel() === "");
F.setS({ snap: { ticks: { EURUSD: { bid: 0, ask: 1.1 } } }, symbol: "EURUSD" });
check("a half-arrived tick is not reported as a spread",
  F.spreadLabel() === "",
  "bid 0 would print the whole price as the cost of trading");

check("the toolbar carries both halves, each labelled",
  (() => {
    const v = view("markets", "intelligence");
    return /id="tick-lbl"/.test(v) && /id="tick-spread"/.test(v)
      && /chart\.q_spread/.test(v);
  })());

check("the spread repaints on the tick, beside the price",
  /const sp = \$\("tick-spread"\)/.test(grab("paintLivePrice")),
  "a stale spread beside a live price is worse than no spread");

/* ============================================= 2. the chart legend */
F.setS({ ...TICK, candles: BARS });
const legend = F.ohlcLegendHtml();
check("the chart states the candle it is drawing",
  /<i>O<\/i>/.test(legend) && /<i>H<\/i>/.test(legend)
  && /<i>L<\/i>/.test(legend) && /<i>C<\/i>/.test(legend),
  "the page knew the market price to four decimals and nothing about the bar");

check("...with the change on the bar before it",
  /mk-ohlc-d/.test(legend) && /\+0\.00400/.test(legend) && /\(\+0\.37%\)/.test(legend),
  legend);

check("the change is measured close to close, not against this bar's open",
  /const base = Number\.isFinite\(prev\) \? prev : o;/.test(grab("ohlcLegendHtml")),
  "the open is already on the line, and change has meant close-to-close for as long as there have been charts");

F.setS({ ...TICK, candles: [BARS[1]] });
check("...and a single bar falls back to its own open rather than showing nothing",
  /\(\+/.test(F.ohlcLegendHtml()),
  "the figure is still true, it is just measured from the only thing there is");

F.setS({ ...TICK, candles: [{ time: "x", open: 1.09, high: 1.09, low: 1.08, close: 1.085 }] });
check("a down bar reads down",
  /mk-ohlc-in down/.test(F.ohlcLegendHtml()));

F.setS({ ...TICK, candles: [] });
check("no candles draws no legend at all",
  F.ohlcLegendHtml() === "",
  "an empty frame of labels over an empty chart");
F.setS({ ...TICK, candles: [{ time: "x", open: null, close: "" }] });
check("a malformed bar is skipped, not rendered as NaN",
  F.ohlcLegendHtml() === "");

check("the legend reads the same series the canvas draws",
  /S\.candles/.test(grab("ohlcLegendHtml")),
  "two sources would let the legend disagree with the chart under it");

check("it is repainted whenever that series changes",
  (() => {
    const handler = APP.slice(APP.indexOf('if (msg.type === "candle")'),
      APP.indexOf('if (msg.type === "live_signal")'));
    return /paintOhlcLegend\(\);/.test(handler);
  })(),
  "otherwise it keeps the close of a candle that has moved on");

check("...and when a whole new series lands",
  (() => {
    const i = APP.indexOf('const spl = $("tick-spread");\n    if (spl) spl.textContent = spreadLabel();\n    /* A whole new series');
    return i > 0 && /paintOhlcLegend\(\);/.test(APP.slice(i, i + 400));
  })());

check("the repaint does no work when nothing changed",
  /if \(el\.innerHTML !== html\)/.test(grab("paintOhlcLegend")),
  "this runs on every tick");

/* =================================================== 3. the styling */
check("the legend sits over the canvas and costs the chart no height",
  rule("\\.mk-ohlc").some((b) => /position:absolute/.test(b) && /pointer-events:none/.test(b)),
  "flattening the toolbar to one row was done to give the chart that height");

check("...on the logical side",
  rule("\\.mk-ohlc").some((b) => /inset-inline-start/.test(b)),
  "left would put it under the price axis on a Persian desk");

check("...and is not in the way of a drag",
  rule("\\.mk-ohlc").some((b) => /pointer-events:none/.test(b)));

check("on a phone the legend keeps only what cannot be read off the chart",
  /\.mk-ohlc-c:not\(\.mk-ohlc-d\)\{display:none\}/.test(CSS),
  "four prices would cover the candles they describe");

check("quote figures line up under each other",
  rule("\\.mk-q-v").some((b) => /tabular-nums/.test(b)));

check("the spread is never dressed as good news",
  rule("\\.mk-q-sp \\.mk-q-v").some((b) => /var\(--muted\)/.test(b)),
  "it is a cost, whichever way it moves");

/* ================================================ 4. backtest form */
const bt = view("backtest", "history");
check("the backtest form is divided into the questions it asks",
  (bt.match(/<section class="bt-step">/g) || []).length === 3
  && (bt.match(/bt-step-h/g) || []).length === 3,
  "one undifferentiated column of controls");

check("...and they are numbered, because they are answered in order",
  /<i>1<\/i>/.test(bt) && /<i>2<\/i>/.test(bt) && /<i>3<\/i>/.test(bt));

check("the run button is an action bar, not a button on an inline margin",
  /<div class="bt-run">/.test(bt) && !/<div class="row" style="margin-top:10px">/.test(bt));

check("every control the page is bound to is still there",
  ["bt-prop-row", "bt-tf", "bt-st", "bt-prop", "bt-prop-go", "bt-prop-reveal",
    "h-bt", "bt-stop", "bt-load", "bt-robot-hint"]
    .every((id) => bt.includes(`id="${id}"`)),
  "a redesign that drops an id silently unbinds a handler");

check("the step heading is a heading, not a styled paragraph",
  /<h4 class="bt-step-h">/.test(bt),
  "a screen reader has to be able to skip between them");

/* =============================================== 5. the three packs */
for (const key of ["q_bid", "q_ask", "q_spread"]) {
  check("chart." + key + " in all three packs",
    PACKS.every(([, p]) => p.chart && p.chart[key]),
    PACKS.filter(([, p]) => !(p.chart && p.chart[key])).map(([c]) => c).join(","));
}
for (const key of ["step_what", "step_rules", "step_when"]) {
  check("bt." + key + " in all three packs",
    PACKS.every(([, p]) => p.bt && p.bt[key]),
    PACKS.filter(([, p]) => !(p.bt && p.bt[key])).map(([c]) => c).join(","));
}

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
