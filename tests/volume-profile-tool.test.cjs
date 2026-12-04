/**
 * The volume profile, in every model of it.
 *
 * Asked for in these words: add a volume profile to the EA chart's
 * tools, and add all the models of it. The five that exist are one
 * drawing routine and a table of spans - they differ only in WHICH
 * bars go into the histogram - so most of what is worth pinning here
 * is the arithmetic and the table, not five near-identical paths.
 *
 * The arithmetic is checked against hand-worked numbers. A profile is
 * a claim about where trade happened, and a histogram that is merely
 * plausible is the one kind of bug a chart cannot show you.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CH = require(path.join(ROOT, "apps/web/js/charts.js"));
const TOOLS_SRC = fs.readFileSync(path.join(ROOT, "apps/web/js/chart-tools.js"), "utf8");
const CHARTS_SRC = fs.readFileSync(path.join(ROOT, "apps/web/js/charts.js"), "utf8");
const LANGS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, "lang", c + ".json"), "utf8"))]);

let pass = 0, fail = 0;
function check(what, ok, why) {
  if (ok) { pass++; console.log("  ok   " + what); return; }
  fail++;
  console.log("  x    " + what + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

const KINDS = ["vpfixed", "vpanchored", "vpvisible", "vpsession", "vpperiodic"];

/* ───────────────────────── the table ──────────────────────────── */
section("Every model of the profile is on the rail");

check("all five models are in the tool table",
  KINDS.every((k) => new RegExp(`id: "${k}"`).test(TOOLS_SRC)),
  KINDS.filter((k) => !new RegExp(`id: "${k}"`).test(TOOLS_SRC)).join(", "));

check("they are one group, not five loose rows",
  /id: "volume", label: "Volume profile"/.test(TOOLS_SRC),
  "the rail remembers the last tool of a group - that is what keeps a "
  + "five-model family one press away");

check("the group has its own icon rather than borrowing one",
  /vprofile: "M4 4v16/.test(TOOLS_SRC));

check("every model declares how many anchors it takes",
  KINDS.every((k) => Number.isFinite(CH.SHAPE_POINTS[k])),
  "without this the pointer code cannot tell a drag tool from a click tool");

check("fixed range is the only two-anchor model",
  CH.SHAPE_POINTS.vpfixed === 2
  && KINDS.filter((k) => k !== "vpfixed").every((k) => CH.SHAPE_POINTS[k] === 1),
  "anchored starts somewhere and runs to the end; the other three take "
  + "their span from the viewport");

check("the span table and the tool table name the same five",
  CH.VP_KINDS.slice().sort().join() === KINDS.slice().sort().join());

check("only the two repeating models declare a period",
  CH.VP_SPANS.vpsession.periods === "day"
  && CH.VP_SPANS.vpperiodic.periods === "auto"
  && !CH.VP_SPANS.vpfixed.periods && !CH.VP_SPANS.vpanchored.periods
  && !CH.VP_SPANS.vpvisible.periods);

check("isVolumeProfile answers for the family and nothing else",
  KINDS.every(CH.isVolumeProfile) && !CH.isVolumeProfile("rect")
  && !CH.isVolumeProfile("") && !CH.isVolumeProfile(undefined));

/* ───────────────────── the histogram itself ───────────────────── */
section("The histogram says where trade actually happened");

const bar = (o, h, l, c, v, t) => ({ o, h, l, c, v, t: t || "2026-01-05T00:00:00" });

check("nothing to profile is answered with nothing, not with zeros",
  CH.volumeProfile([], 10) === null && CH.volumeProfile(null, 10) === null,
  "an empty session is a real answer and must not draw a flat bar");

check("a bar's volume is spread over the prices it traded through",
  (() => {
    // One bar, 1.00 to 3.00, four rows: each row gets a quarter.
    const p = CH.volumeProfile([bar(1, 3, 1, 3, 100)], 4);
    return p && p.total.length === 4 && p.total.every((v) => Math.abs(v - 25) < 1e-9);
  })(),
  "dropping the whole volume into the close's row grows spikes that no "
  + "amount of trading produced");

check("the point of control is the busiest price, not the last one",
  (() => {
    // Two bars: a wide quiet one and a narrow busy one near the low.
    const p = CH.volumeProfile([bar(1, 3, 1, 3, 4), bar(1.1, 1.2, 1.1, 1.2, 400)], 10);
    return p && p.pocPrice < 1.5;
  })());

check("buying and selling are counted apart",
  (() => {
    const p = CH.volumeProfile([bar(1, 2, 1, 2, 10), bar(2, 2, 1, 1, 30)], 2);
    if (!p) return false;
    const up = p.up.reduce((a, b) => a + b, 0);
    const down = p.down.reduce((a, b) => a + b, 0);
    return Math.abs(up - 10) < 1e-9 && Math.abs(down - 30) < 1e-9;
  })(),
  "a level that was bought into reads differently from one that was sold into");

check("a bar with no volume still counts as activity",
  (() => {
    // FX bars carry tick volume, and some carry none at all. A profile
    // of zeros is worse than a profile counted in bars.
    const p = CH.volumeProfile([bar(1, 2, 1, 2, 0)], 4);
    return p && p.sum > 0;
  })());

check("the total is conserved - no volume invented, none lost",
  (() => {
    const rows = [bar(1, 2, 1, 1.5, 10), bar(1.5, 3, 1.2, 2.9, 37), bar(2, 2.4, 1.9, 2, 3)];
    const p = CH.volumeProfile(rows, 17);
    return p && Math.abs(p.sum - 50) < 1e-6;
  })());

check("a flat bar - one price all session - does not divide by zero",
  (() => {
    const p = CH.volumeProfile([bar(2, 2, 2, 2, 9)], 8);
    return p && Number.isFinite(p.pocPrice) && p.sum === 9;
  })());

check("the row count is clamped, so a typo cannot ask for a million rows",
  (() => {
    const rows = [bar(1, 2, 1, 2, 10)];
    return CH.volumeProfile(rows, 1e9).n <= 400 && CH.volumeProfile(rows, 0).n >= 4;
  })());

/* ───────────────────────── value area ─────────────────────────── */
section("The value area is the band the volume is actually in");

check("a wider share can only widen the band",
  (() => {
    const p = CH.volumeProfile(
      [bar(1, 3, 1, 2, 10), bar(1.9, 2.1, 1.9, 2.1, 300), bar(1, 1.1, 1, 1.05, 20)], 20);
    const a = CH.valueArea(p, 0.6), b = CH.valueArea(p, 0.9);
    return b.high >= a.high && b.low <= a.low;
  })());

check("the band always contains the point of control",
  (() => {
    const p = CH.volumeProfile(
      [bar(1, 3, 1, 2, 10), bar(1.9, 2.1, 1.9, 2.1, 300)], 20);
    const va = CH.valueArea(p, 0.7);
    return p.pocPrice >= va.low && p.pocPrice <= va.high;
  })());

check("it grows towards the busier neighbour, not symmetrically",
  (() => {
    // Volume piled above the point of control: the band must reach up
    // further than it reaches down.
    const rows = [bar(1, 3, 1, 2, 1)];
    for (let i = 0; i < 20; i++) rows.push(bar(2.4, 2.6, 2.4, 2.6, 50));
    const p = CH.volumeProfile(rows, 20);
    const va = CH.valueArea(p, 0.7);
    return (va.high - p.pocPrice) >= (p.pocPrice - va.low);
  })());

check("an impossible share is clamped rather than looping for ever",
  (() => {
    const p = CH.volumeProfile([bar(1, 2, 1, 2, 10)], 10);
    const a = CH.valueArea(p, 5), b = CH.valueArea(p, -1), c = CH.valueArea(p, NaN);
    return [a, b, c].every((v) => Number.isFinite(v.low) && Number.isFinite(v.high));
  })());

check("no profile at all is answered without throwing",
  (() => {
    const v = CH.valueArea(null, 0.7);
    return v && v.low === 0 && v.high === 0;
  })());

/* ──────────────────────── which bars ──────────────────────────── */
section("Each model counts the bars it says it counts");

const rows = [];
for (let d = 1; d <= 3; d++) {
  for (let h = 0; h < 4; h++) {
    rows.push(bar(1, 2, 1, 2, 1, `2026-01-0${d}T0${h}:00:00`));
  }
}
const L = { rows, start: 100, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
const blocks = (kind, d) =>
  CH.CandleChart.prototype.vpBlocks.call({}, L, Object.assign({ kind }, d || {}));

check("visible range takes the whole window, however it was clicked",
  (() => {
    const b = blocks("vpvisible", { a: { gi: 100000 } });
    return b.length === 1 && b[0].i0 === 0 && b[0].i1 === rows.length - 1;
  })(),
  "its anchor is a handle to grab, not a bound");

check("anchored runs from its anchor to the last bar",
  (() => {
    const b = blocks("vpanchored", { a: { gi: 104 } });
    return b.length === 1 && b[0].i0 === 4 && b[0].i1 === rows.length - 1;
  })());

check("fixed range takes exactly the bars between its two anchors",
  (() => {
    const b = blocks("vpfixed", { a: { gi: 103 }, b: { gi: 106 } });
    return b.length === 1 && b[0].i0 === 3 && b[0].i1 === 6;
  })());

check("...in either order, because anchors can be dragged past each other",
  (() => {
    const b = blocks("vpfixed", { a: { gi: 106 }, b: { gi: 103 } });
    return b.length === 1 && b[0].i0 === 3 && b[0].i1 === 6;
  })());

check("a span that falls off the window is clipped, not drawn off-screen",
  (() => {
    const b = blocks("vpfixed", { a: { gi: 50 }, b: { gi: 10000 } });
    return b.length === 1 && b[0].i0 === 0 && b[0].i1 === rows.length - 1;
  })());

check("a span entirely before the window draws nothing",
  blocks("vpfixed", { a: { gi: 10 }, b: { gi: 20 } }).length === 0);

check("the session model cuts one profile per calendar day",
  (() => {
    const b = blocks("vpsession", { a: { gi: 100 } });
    return b.length === 3 && b[0].i0 === 0 && b[0].i1 === 3 && b[2].i1 === 11;
  })(),
  "a session is a day however many bars the broker's day holds - counting "
  + "bars would redefine it on every timeframe change");

check("the periodic model groups intraday bars by week",
  (() => {
    /* 2 and 3 January 2026 are a Friday and a Saturday; 5 January is
       the Monday after. Two weeks, and the cut has to fall on the
       Monday - which is why the week key is the Monday's date and not
       something arithmetic on the day number. */
    const wk = [];
    for (const day of ["2026-01-02", "2026-01-03", "2026-01-05", "2026-01-06"]) {
      for (let h = 0; h < 3; h++) wk.push(bar(1, 2, 1, 2, 1, `${day}T0${h}:00:00`));
    }
    const wl = { rows: wk, start: 0, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
    const b = CH.CandleChart.prototype.vpBlocks.call({}, wl, { kind: "vpperiodic", a: { gi: 0 } });
    return b.length === 2 && b[0].i1 === 5 && b[1].i0 === 6;
  })());

check("...and the same bars by day under the session model",
  (() => {
    const b = blocks("vpsession", { a: { gi: 100 } });
    return b.length === 3;
  })(),
  "the two repeating models must not quietly be the same model");

check("...and daily bars by month instead",
  (() => {
    const daily = [];
    for (const t of ["2026-01-28", "2026-01-29", "2026-01-30",
                     "2026-02-02", "2026-02-03"]) {
      daily.push(bar(1, 2, 1, 2, 1, t + "T00:00:00"));
    }
    const dl = { rows: daily, start: 0, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
    const b = CH.CandleChart.prototype.vpBlocks.call({}, dl, { kind: "vpperiodic", a: { gi: 0 } });
    return b.length === 2;
  })(),
  "a weekly profile on D1 is five bars wide and says nothing");

check("a weekend join does not turn an intraday profile into a monthly one",
  (() => {
    /* The bar size is taken from the SMALLEST gap. Sampled from one
       pair, a Friday-to-Monday join reads as a two-day timeframe. */
    const wk = [];
    for (const day of ["2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07"]) {
      for (let h = 0; h < 3; h++) wk.push(bar(1, 2, 1, 2, 1, `${day}T0${h}:00:00`));
    }
    const wl = { rows: wk, start: 0, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
    return CH.CandleChart.prototype.vpBlocks.call({}, wl, { kind: "vpperiodic", a: { gi: 0 } })
      .length === 2;
  })());

check("the period is measured off the bars, not read from a label",
  /Measured off the bars rather than read from a timeframe/.test(CHARTS_SRC),
  "the chart is handed its rows and not always its timeframe string");

/* ──────────────────────── the drawing ─────────────────────────── */
section("It behaves like the other drawings");

check("it is painted before the line routines, and returns",
  (() => {
    const at = CHARTS_SRC.indexOf("if (isVolumeProfile(kind)) {");
    const line = CHARTS_SRC.indexOf('if (kind === "hline" || kind === "hray"');
    return at > 0 && at < line;
  })(),
  "an empty block is normal and must not fall through to a line routine");

check("it can be selected by its anchors or its span",
  /if \(isVolumeProfile\(kind\)\) \{[\s\S]{0,900}return \{ shape: d, index: i, handle: null \}/
    .test(CHARTS_SRC.slice(CHARTS_SRC.indexOf("shapeAt(L, x, y)"))),
  "without a hit test it could be drawn and never removed");

check("the inspector shows profile settings and hides line style",
  (() => {
    const at = TOOLS_SRC.indexOf("function fieldsFor(kind)");
    const body = TOOLS_SRC.slice(at, at + 1200);
    return /if \(\/\^vp\/\.test\(kind\)\) return \["color", "width", "opacity", "profile"\]/.test(body);
  })(),
  "a dashed-or-dotted choice means nothing to a histogram");

for (const prop of ["vpRows", "vpValueArea", "vpWidth", "vpSplit", "vpPoc", "vpVa", "vpLabels"]) {
  check("the panel can set " + prop,
    new RegExp(`data-prop-(num|bool)="${prop}"`).test(TOOLS_SRC));
}

check("left / right is a choice of two, not a toggle that can show neither",
  /data-prop-off="vpRight"/.test(TOOLS_SRC) && /data-prop-on="vpRight"/.test(TOOLS_SRC)
  && /setOn\.dataset\.propOn/.test(TOOLS_SRC) && /setOff\.dataset\.propOff/.test(TOOLS_SRC));

check("the estimate is admitted to the trader, not buried in a comment",
  /chart\.vp_note/.test(TOOLS_SRC)
  && LANGS.every(([, p]) => String(p.chart.vp_note || "").length > 20),
  "without ticks the spread is an approximation and saying so is the honest part");

/* ─────────────────────── the languages ────────────────────────── */
section("It is not an island of English on a Persian desk");

check("the group is named in every pack",
  LANGS.every(([, p]) => p.chart && p.chart.grp && p.chart.grp.volume),
  LANGS.filter(([, p]) => !(p.chart.grp || {}).volume).map(([c]) => c).join(", "));

check("every model is named in every pack",
  LANGS.every(([, p]) => KINDS.every((k) => p.chart.tool && p.chart.tool[k])),
  LANGS.filter(([, p]) => !KINDS.every((k) => (p.chart.tool || {})[k])).map(([c]) => c).join(", "));

check("every panel label is in every pack",
  LANGS.every(([, p]) => ["vp_rows", "vp_va", "vp_width", "vp_side", "vp_split",
    "vp_poc", "vp_vaband", "vp_labels"].every((k) => p.chart[k])));

check("the packs are not just the English copied across",
  LANGS.filter(([c]) => c !== "en")
    .every(([, p]) => p.chart.grp.volume !== "Volume profile"));

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
if (fail) { console.log("FAIL"); process.exit(1); }
