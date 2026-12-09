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

/* ---- 1-3. the quote strip and the OHLC legend: removed -------------
   Those three sections drove tickLabel, spreadLabel, ohlcLegendHtml
   and paintOhlcLegend, and checked the .mk-q* / .mk-ohlc* rules they
   were drawn with. All of it was the Markets page's furniture, and
   the page was removed on request. The chart workspace draws its own
   legend and its own live price, which are checked with the chart.
   What is left here is that none of it was left behind half-removed:
   a builder with no caller, or a rule for markup nobody renders. */
for (const dead of ["tickLabel", "spreadLabel", "ohlcLegendHtml", "paintOhlcLegend"]) {
  check(dead + " is gone, not left dead in the file",
    !new RegExp("\\b" + dead + "\\b").test(APP));
}
check("the quote strip's rules are gone with it", !/\.mk-q-/.test(CSS));
check("the legend's rules are gone with it", !/\.mk-ohlc/.test(CSS));
for (const key of ["q_bid", "q_ask", "q_spread", "ohlc_change"]) {
  check("chart." + key + " is gone from all three packs",
    PACKS.every(([, p]) => !(p.chart && p.chart[key])));
}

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
for (const key of ["step_what", "step_rules", "step_when"]) {
  check("bt." + key + " in all three packs",
    PACKS.every(([, p]) => p.bt && p.bt[key]),
    PACKS.filter(([, p]) => !(p.bt && p.bt[key])).map(([c]) => c).join(","));
}

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
