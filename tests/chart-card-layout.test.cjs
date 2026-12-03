/**
 * The opened-chart page (EA chart agents).
 *
 * Reported as needing a professional, modern redesign. Read as a
 * layout fault rather than a styling request, because that is what
 * was measurable:
 *
 *   - every card led with a heading, the expert name at 18px, and
 *     then THREE rows of a label-and-value grid - the terminal's
 *     internal chart handle, the last signal, the state - above a
 *     200px preview. Two thirds of the card was a form and the chart
 *     was pushed under it;
 *   - whether the EA is alive, which is the only urgent fact on the
 *     page, was the third row of that table, in words, carrying the
 *     same weight as a chart handle nobody reads on purpose;
 *   - the last signal was printed as the raw bridge token, so a
 *     Persian desk showed a Persian heading over the word "buy" -
 *     the same fault that was found and fixed in the backtest trade
 *     table, surviving here.
 *
 * These checks run the real card renderer.
 *
 *     node tests/chart-card-layout.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const en = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};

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

/* The card is an arrow function inside the view, so it is lifted by
   its own text rather than by grab(). */
const cardSrc = (() => {
  const i = src.indexOf("const chartCard = (");
  const j = src.indexOf("if (agents.length || testers.length)", i);
  if (i < 0 || j < 0) throw new Error("chartCard not found");
  return src.slice(i, src.lastIndexOf("`;", j) + 2);
})();

const stub = `
  const I18N = {
    lang:'en', locale:()=> 'en-US',
    has:(k)=> k === 'charts.st_online' || k === 'charts.st_offline' || k === 'charts.st_idle',
    t:(k,p)=> k + (p ? ':' + JSON.stringify(p) : ''),
  };
  const esc = (x)=> String(x == null ? '' : x).replace(/[<>&]/g, (c)=> ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));
  const icon = (n)=> '<svg data-i="'+n+'"></svg>';
`;
const F = new Function(stub
  + grab("agentState") + "\n"
  + grab("agentStateKind") + "\n"
  + grab("agentStateHtml") + "\n"
  + grab("btSide") + "\n"
  + grab("agentSignalHtml") + "\n"
  + cardSrc + "\n"
  + "return { chartCard, agentStateKind, agentStateHtml, agentSignalHtml };")();

const AGENT = {
  symbol: "EURUSD", timeframe: "M15", chart_id: 132456789,
  ea_name: "AurionBridge", status: "online",
  last_signal: { direction: "buy" },
};
const card = F.chartCard(AGENT, false, true);

/* ============================================== 1. the chart first */
const iHead = card.indexOf("chc-head");
const iBox = card.indexOf("chart-box");
const iFoot = card.indexOf("chc-foot");
check("the card reads identify, look, then detail",
  iHead > -1 && iBox > iHead && iFoot > iBox,
  "a chart card whose chart is below two thirds of a form");

check("the three-row label grid above the chart is gone",
  !/<div class="kv">/.test(card),
  "that grid is what pushed the preview down the card");

check("the preview is still the live canvas, keyed by symbol and timeframe",
  /data-mini="EURUSD"/.test(card) && /data-tf="M15"/.test(card),
  "the grid is never re-rendered; these canvases must survive");

check("the symbol leads, with the timeframe beside it",
  /chc-sym[^>]*>EURUSD/.test(card) && /chc-tf[^>]*>M15/.test(card));

/* ============================================ 2. the card is still a control */
check("the card kept its role, its tab stop and its name",
  /role="button"/.test(card) && /tabindex="0"/.test(card)
  && /charts\.open_sr/.test(card),
  "the whole point of the page is opening one of these");
check("...and the attributes the search reorders on",
  /data-sym="EURUSD"/.test(card) && /data-open-chart/.test(card));
check("nothing inside the card is a second way in",
  !/<button/.test(card),
  "a nested button is a dead control - the shared handler bails on it");

/* ================================================ 3. the live state */
check("the state is a dot and a word, not a table row",
  /chc-dot/.test(card) && /charts\.st_online/.test(card),
  "colour alone is not a message every trader can receive");

check("a dead EA is told apart from a sleeping one",
  F.agentStateKind("offline") === "off"
  && F.agentStateKind("removed") === "off"
  && F.agentStateKind("paused") === "idle"
  && F.agentStateKind("idle") === "idle"
  && F.agentStateKind("online") === "on",
  "'paused' and 'offline' mean different things to whoever has to act");

check("an unknown state is treated as running, not as dead",
  F.agentStateKind("whatever-the-bridge-said") === "on",
  "marking a live EA dead on an unrecognised word is the dangerous way to be wrong");

check("a state with no word in the pack is shown as it came",
  /charts\.st_/.test(F.agentStateHtml({ status: "online" }))
  && F.agentStateHtml({ status: "wedged" }).includes("wedged"),
  "swallowing it would leave the card silent about the thing that matters most");

/* =================================================== 4. the signal */
check("the signal is translated, not printed as the bridge's token",
  /bt\.side_buy/.test(card) && !/>buy</.test(card),
  "a Persian heading over the English word 'buy' was reported before, in the trade table");

check("...and reuses the trade table's translation rather than copying it",
  /btSide\(/.test(grab("agentSignalHtml")),
  "two copies of the same mapping drift");

check("it carries its direction as well as its name",
  /chc-sig up/.test(card) && /\u2191/.test(card));
check("a sell reads the other way",
  /chc-sig down/.test(F.agentSignalHtml({ last_signal: { direction: "sell" } }))
  && /\u2193/.test(F.agentSignalHtml({ last_signal: { direction: "short" } })),
  "'short' and 'long' are the same two directions under other names");
check("no signal yet is a dash, not an empty chip",
  /is-none/.test(F.agentSignalHtml({})) && F.agentSignalHtml({}).includes("\u2014"));
check("a signal the desk does not recognise is shown as it came",
  F.agentSignalHtml({ last_signal: { action: "scale-out" } }).includes("scale-out"),
  "a bridge may say something new; silence would be worse than a raw word");

/* ================================= 5. the chart handle, demoted not dropped */
check("the terminal's chart handle is still there",
  card.includes("132456789"),
  "it is how a trader tells two EURUSD M15 charts apart in MetaTrader");
check("...but it is no longer a titled row of its own",
  !/charts\.chart<\/span>/.test(card) && /chc-cid/.test(card),
  "it had the same weight as whether the EA was alive");

/* ====================================== 6. the tester card still differs */
const tester = F.chartCard({ ...AGENT, status: "online" }, true, false);
check("a Strategy Tester chart is labelled as one",
  /is-backtest/.test(tester) && /tape\.backtest/.test(tester));
check("...and a tester chart the desk cannot open draws no live canvas",
  !/data-mini/.test(tester),
  "there is no live tape behind it to draw");

/* ============================================= 7. styling that must hold */
const rule = (sel) => {
  const re = new RegExp("^\\s*" + sel + "\\s*\\{([^}]*)\\}", "gm");
  const out = [];
  let m;
  while ((m = re.exec(css))) out.push(m[1]);
  return out;
};
check("the expert name truncates instead of breaking the footer",
  rule("\\.chc-ea").some((b) => /text-overflow:ellipsis/.test(b) && /min-width:0/.test(b)),
  "a long expert name would otherwise push the signal off the card");
check("the card lays itself out as a column",
  rule("\\.chart-card").some((b) => /flex-direction:column/.test(b)));
check("the chart handle sits on the logical side",
  rule("\\.chc-cid").some((b) => /margin-inline-start/.test(b)),
  "margin-left points the wrong way on a Persian or Arabic desk");
check("the live pulse is dropped for anyone who asked for less motion",
  /prefers-reduced-motion:reduce\)\{\s*\.chc-state\.is-on \.chc-dot\{animation:none\}/.test(css),
  "a dot that never stops moving is the kind of thing that was asked to stop");
check("the pulse cannot be dropped by an unsupported colour function",
  !/rgb\(from currentColor/.test(css),
  "relative colour syntax is not reliable in the desk's WebView, and a bad value drops the whole declaration");

/* =============================================== 8. the language pack */
for (const k of ["st_online", "st_offline", "st_idle", "st_paused", "st_removed", "signal", "chart"]) {
  check("en: charts." + k + " exists", Boolean(en.charts && en.charts[k]));
}

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
