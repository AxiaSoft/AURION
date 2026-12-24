/**
 * Both reports carry all eight status charts, and the History report
 * stops disagreeing with the page above it.
 *
 * Two requests in one slot, grouped because they are one document.
 *
 * THE CHARTS. Asked for: every one of the eight charts the desk draws
 * should be in both PDFs. They were in neither. A report carrying the
 * equity curve and nothing else leaves its reader to take on trust the
 * two things a curve cannot show - where the losses came from and how
 * they were distributed - which is exactly what a prop firm or an
 * accountant opens the document to check.
 *
 * THE HISTORY REPORT. Three faults in one loop, each of which made the
 * PDF print different numbers from the screen it was exported from:
 * every ledger row counted as a trade, so a deposit was a win of its
 * own size; a result was gross profit, not profit plus swap plus
 * commission, so the net could never be reconciled against the
 * balance; and the drawdown's peak started at the first point of the
 * curve rather than at zero, so a ledger opening with a loss excluded
 * that loss from its own worst drawdown. Plus a table whose "which
 * market" column was headed Pips, and a blank price-chart page
 * explaining the absence of a chart the document never promised.
 *
 * Source-level: a canvas, an Image decode and a PDF container cannot
 * be driven from Node, and what was wrong here was missing drawing
 * and the wrong arithmetic, not a value.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const PDF = fs.readFileSync(path.join(ROOT, "apps/web/js/bt-pdf.js"), "utf8");
const PNL = fs.readFileSync(path.join(ROOT, "apps/web/js/pnl-charts.js"), "utf8");
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));
const FA = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/fa.json"), "utf8"));
const AR = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/ar.json"), "utf8"));

let pass = 0, fail = 0;
function check(what, ok, why) {
  if (ok) { pass++; console.log("  ok   " + what); return; }
  fail++;
  console.log("  x    " + what + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

function fnBody(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const next = src.indexOf("\nfunction ", at + 1);
  return src.slice(at, next < 0 ? src.length : next);
}

section("There are eight charts and the report draws all of them");

const modes = (PNL.match(/\{ id: "/g) || []).length;
check("the desk still draws eight", modes === 8, `found ${modes}`);
check(
  "the report renders them from PNL, not from a second implementation",
  /PNL\.render\(mode, data, w, h\)/.test(APP) && /for \(const mode of PNL\.MODES\)/.test(APP),
  "two sets of eight charts in one product is two sets that drift",
);
check(
  "each is rasterised before the writer runs",
  /async function pnlPdfPanels\(/.test(APP)
    && /const panels = await pnlPdfPanels\(/.test(APP),
  "an SVG decodes asynchronously and the page painters do not",
);
check(
  "the backtest report gets them",
  /const panels = await pnlPdfPanels\(pnlRowsFromBacktest\(bt\)\)/.test(APP),
);
check(
  "the history report gets them",
  /const panels = await pnlPdfPanels\(histPdfRows\(\)\)/.test(APP),
);
check(
  "a replay's trades are mapped into the ledger shape rather than PNL learning a second one",
  /function pnlRowsFromBacktest\(/.test(APP) && /kind: "close"/.test(APP),
);
check(
  "they are rendered once and shared by all three language sections",
  (APP.match(/await pnlPdfPanels\(/g) || []).length === 2,
  "these are pictures of numbers; redrawing them per language triples the file",
);

section("The SVG survives being torn out of the page");

check(
  "the chart palette is inlined into the picture",
  /function pnlPdfStyle\(/.test(APP) && /<style>\$\{pnlPdfStyle\(\)\}<\/style>/.test(APP),
  "an SVG rendered through an Image cannot see the page's stylesheet - "
  + "every class would come out unstyled",
);
check(
  "and the svg namespace with it",
  /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(APP),
  "without it the Image refuses to decode at all",
);
check(
  "colours are read from the live theme, not hard-coded",
  /getPropertyValue\(name\)/.test(fnBody(APP, "pnlPdfStyle")),
);
check(
  "drawn at better than screen resolution",
  /const scale = 2;/.test(fnBody(APP, "pnlPdfShot")),
  "a chart that is crisp on a monitor is mush on paper",
);
check(
  "a chart that will not rasterise does not take the report down",
  /img\.onerror = \(\) => give\(null\);/.test(APP),
);

section("The pages are laid out and numbered");

check("four to a sheet", /function panelsPage\(/.test(PDF) && /panels\.slice\(i, i \+ 4\)/.test(PDF));
check(
  "the footer knows about them before the first page is drawn",
  /const sheets = Math\.ceil\(panels\.length \/ 4\);/.test(PDF)
    && /const total = 1 \+ 2 \+ sheets \+ Math\.ceil/.test(PDF),
  "a footer that numbers pages without a total is what makes a printed "
  + "report impossible to check for missing sheets",
);
check(
  "laid out from the reading edge so Persian and Arabic mirror",
  /const x = rtl \? \(PW - 36 - cw - col/.test(PDF),
);
check(
  "a picture is fitted, never stretched",
  /const scale = Math\.min\(iw \/ panel\.cv\.width, ih \/ panel\.cv\.height\);/.test(PDF),
  "a distribution drawn to the wrong aspect is a different distribution",
);
check(
  "a missing panel says so in its own card",
  /if \(!panel\.cv\) \{/.test(PDF),
  "a missing chart the reader can see is recoverable; one they cannot is not",
);

section("The History report agrees with the History page");

const hist = fnBody(APP, "histPdfData");
check(
  "only closed deals are counted",
  /PNL\.isClose\(r\)/.test(hist) && /PNL\.series\(all\)/.test(hist),
  "a deposit was being counted as a win of its own size, in the net, "
  + "the win rate and the profit factor",
);
check(
  "a result is profit plus swap plus commission",
  /Number\(x\.swap\) \|\| 0\) \+ \(Number\(x\.commission\) \|\| 0\)/.test(hist),
  "MT5's Profit column is gross and will not reconcile against the balance",
);
check(
  "the drawdown is taken from the shared series, which peaks from zero",
  /const dd = st \? Math\.abs\(st\.maxDrawdown\) : 0;/.test(hist)
    && !/let peak = curve\.length \? curve\[0\] : 0, dd = 0;/.test(hist),
  "a ledger that opened with a loss excluded that loss from its own worst drawdown",
);
check(
  "the figures and the eight charts come from one function",
  /const book = \(typeof PNL !== "undefined"\) \? PNL\.series\(all\) : null;/.test(hist),
  "the document and the page can no longer disagree about what a trade was",
);
check(
  "the ledger names its own columns",
  /heads: \[t\("bt\.t_when"\)/.test(hist) && /t\("history\.symbol"\)/.test(hist),
  "the one column a reader scans for which market was headed Pips",
);
check(
  "and the writer lets it",
  /Array\.isArray\(d\.heads\) && d\.heads\.length === 8 \? d\.heads/.test(PDF),
);
check(
  "no empty price-chart page on a ledger",
  /noPrice: true,/.test(hist) && /if \(!d\.noPrice\) \{/.test(PDF),
  "a page explaining the absence of a chart the document never promised",
);
check(
  "and the equity curve takes the whole sheet instead",
  /const eh = d\.noPrice \? 420 : 290;/.test(PDF),
);

section("Every language has the words");

for (const [name, pack] of [["en", EN], ["fa", FA], ["ar", AR]]) {
  const h = pack.history || {};
  const missing = ["symbol", "strategy", "pdf_panels"].filter((k) => !h[k]);
  check(`${name} names the columns and the chart section`, missing.length === 0, missing.join(", "));
  const pnl = pack.pnl || {};
  const chartKeys = ["m_equity", "m_trades", "m_daily", "m_drawdown",
                     "m_donut", "m_hist", "m_symbol", "m_strategy"];
  const gone = chartKeys.filter((k) => !pnl[k]);
  check(`${name} names all eight charts`, gone.length === 0, gone.join(", "));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
