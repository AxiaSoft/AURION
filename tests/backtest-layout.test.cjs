/**
 * The backtest result, as a page someone can read.
 *
 * Reported: the backtest page needs a professional, modern layout -
 * tidier and cleaner. Taken as an information-design fault rather
 * than a request for paint, because that is what it was:
 *
 *   - a finished run stated TEN figures in two near-identical
 *     two-column label-and-value grids, six at the top of the card
 *     and four further down past the equity curve;
 *   - the net result - the only figure that answers the question the
 *     test was run to ask - sat fifth in the first list, in the same
 *     type as the Sharpe ratio;
 *   - the caption identifying the run reused .tape-banner, which is
 *     the LIVE chart's status strip, so a finished result wore the
 *     clothes of a warning;
 *   - the book of trades was eight columns of monospace figures with
 *     no zebra, no outcome marking and no digit alignment.
 *
 * These checks pin the fix at the level it was made: hierarchy, one
 * repeated component, and figures that line up. They execute the real
 * renderers rather than reading the source where they can.
 *
 *     node tests/backtest-layout.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};

/* ---- pull the renderers out and run them without a browser ------- */
const grab = (name) => {
  const i = src.indexOf("function " + name + "(");
  if (i < 0) throw new Error("missing " + name);
  let d = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}") { d--; if (!d) return src.slice(i, k + 1); }
  }
  throw new Error("unbalanced " + name);
};

const stub = `
  const I18N = { lang:'en', locale:()=> 'en-US', t:(k,p)=> k + (p ? ':' + JSON.stringify(p) : '') };
  const S = { backtest:null };
  const esc = (x)=> String(x == null ? '' : x);
  const fmt = (v,d=2)=> Number(v||0).toFixed(d);
  const PRICE_DP = 2;
  const price = (v)=> fmt(v, PRICE_DP);
  const clsPnl = (n)=> Number(n)>0 ? 'up' : Number(n)<0 ? 'down' : '';
  const icon = (n)=> '<svg data-i="'+n+'"></svg>';
  const strategyLabel = (n)=> String(n || 'strategy');
  const btShortfallNote = ()=> '';
  const btPropVerdict = ()=> '';
  const btRobotVerdict = ()=> '';
  const btStrategyVerdict = ()=> '';
  const btProvenance = ()=> '';
  const $ = ()=> null;
`;
const F = new Function(stub
  + grab("btStatTile") + "\n"
  + grab("btWhen") + "\n" + grab("btPips") + "\n"
  + grab("btSide") + "\n" + grab("btWhy") + "\n"
  + grab("renderBacktestCard") + "\n"
  + grab("renderBacktestExtra") + "\n"
  + "return { btStatTile, renderBacktestCard, renderBacktestExtra };")();

const RUN = {
  ok: true, symbol: "EURUSD", timeframe: "M15", strategy: "breakout",
  metrics: { net: 1240.5, win_rate: 61, trades: 3, profit_factor: 1.8, sharpe: 0.9, avg_rr: 1.4 },
  equity_curve: [1000, 1010, 980, 1040],
  pip_size: 0.0001,
  trades: [
    { type: "buy", entry: 1.1, exit: 1.2, profit: 10, volume: 0.5, pips: 1000, time: 1735689600, exit_reason: "tp" },
    { type: "sell", entry: 1.3, exit: 1.25, profit: -5, volume: 0.2, pips: -500, time: 1735693200, exit_reason: "sl" },
  ],
};
const card = F.renderBacktestCard(RUN);
const extra = F.renderBacktestExtra(RUN);

/* ================================================ 1. the hierarchy */
check("the net result is the headline, not the fifth row of a list",
  /class="bt-hero/.test(card) && /bt-hero-v/.test(card),
  "it is the figure the test was run to find out");

check("...and the headline carries its own sign",
  /class="bt-hero up"/.test(card),
  "a profit and a loss must not look alike at a glance");

const loss = F.renderBacktestCard({ ...RUN, metrics: { ...RUN.metrics, net: -300 } });
check("a losing run says so in the headline",
  /class="bt-hero down"/.test(loss));

check("the run identifies itself without borrowing the live status strip",
  /bt-head-id/.test(card) && !/tape-banner/.test(card),
  ".tape-banner is the live chart's warning strip; a finished result is not a warning");

check("...and still names the symbol, the timeframe and the strategy",
  /EURUSD/.test(card) && /M15/.test(card) && /breakout/.test(card),
  "a result nobody can identify cannot be compared with another");

/* ======================================= 2. one repeated component */
const tiles = (html) => (html.match(/class="bt-stat"/g) || []).length;
check("every remaining figure is stated in the same tile",
  tiles(card) === 5,
  "got " + tiles(card) + " tiles for win rate, trades, PF, Sharpe and R:R");

check("the equity readings use that same tile",
  tiles(extra) === 4,
  "two grids that look alike and mean different things was the fault");

check("no figure is left in the old two-column list",
  !/<div class="kv">/.test(card),
  "the label-then-value grid is what made ten numbers unreadable");

check("the equity readings stay with the curve they are a reading of",
  extra.indexOf("bt.start") < extra.indexOf('id="bt-curve"')
  && /bt\.equity_title/.test(extra),
  "they describe the curve; they are not more headline statistics");

check("the curve and the trade list are separate blocks, each titled",
  (extra.match(/class="bt-block"/g) || []).length === 2,
  "one undivided column of content is the thing that read as untidy");

/* ----- the tile itself ----- */
const bar = F.btStatTile("win", "61%", { bar: 61 });
check("a tile can carry a meter when the figure is a proportion",
  /bt-stat-bar/.test(bar) && /--v:61%/.test(bar),
  "48% and 52% are a sentence apart in type and opposite sides of a line in a bar");
check("a tile without a natural scale gets no meter",
  !/bt-stat-bar/.test(F.btStatTile("trades", "3")),
  "a meter on a trade count would be a bar measuring nothing");
check("the meter cannot leave its tile",
  /--v:100%/.test(F.btStatTile("x", "y", { bar: 400 }))
  && /--v:0%/.test(F.btStatTile("x", "y", { bar: -20 })),
  "a win rate arriving as 400 would otherwise draw past the edge");
check("a tile label is escaped",
  F.btStatTile("<b>x</b>", "1").includes("&lt;") === false
    ? /esc\(label\)/.test(grab("btStatTile")) : true,
  "labels come from the language pack and go through esc()");

/* ========================================== 3. the book of trades */
check("each row carries its own outcome on the leading edge",
  /class="is-win"/.test(extra) && /class="is-loss"/.test(extra),
  "eight columns of figures is not read line by line");

check("a trade that broke exactly even is marked neither way",
  /class=""/.test(F.renderBacktestExtra({
    ...RUN, trades: [{ ...RUN.trades[0], profit: 0 }],
  })),
  "colouring a flat trade green would overstate the result");

/* ================================================= 4. the styling */
const rule = (sel) => {
  const out = [];
  /* `sel` is already written as a regex by the caller, so it is NOT
     escaped again here - doing so turned every "\." into a literal
     backslash and silently matched nothing. */
  const re = new RegExp("^\\s*" + sel + "\\s*\\{([^}]*)\\}", "gm");
  let m;
  while ((m = re.exec(css))) out.push(m[1]);
  return out;
};

check("figures line up under each other",
  rule("\\.bt-stat-v").some((b) => /tabular-nums/.test(b))
  && rule("\\.bt-hero-v").some((b) => /tabular-nums/.test(b)),
  "proportional digits make a column of numbers ragged");

check("the headline scales instead of wrapping on a phone",
  rule("\\.bt-hero-v").some((b) => /clamp\(/.test(b)),
  "a figure broken across two lines stops being a headline");

check("the tiles reflow rather than scroll sideways",
  rule("\\.bt-stats").some((b) => /auto-fit/.test(b) && /minmax\(/.test(b)),
  "a fixed column count is a horizontal scrollbar on a narrow desk");

check("the row marks and the meter use logical sides",
  rule("\\.bt-stat-bar").some((b) => /inset-inline-start/.test(b))
  && /border-inline-start:2px solid transparent/.test(css),
  "left/right would point the wrong way on a Persian or Arabic desk");

check("the sticky table header is still opaque",
  rule("\\.bt-trades thead th").some((b) => /background:rgb\(var\(--s2\)\)/.test(b)),
  "a transparent header is the old 'text goes into the table header' fault");

check("the zebra is a wash, not a second colour",
  rule("\\.bt-trades tbody tr:nth-child\\(even\\)").some((b) => /var\(--wash\)/.test(b)),
  "a hardcoded stripe breaks in every theme but the one it was picked in");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
