/**
 * The volume profile: one drawing, drawn by hand, over bars the
 * trader picked.
 *
 * It shipped as the five models a terminal offers - fixed range,
 * anchored, visible range, session, periodic - and came back:
 *
 *   "the way the volume profiles are drawn is wrong and not good, and
 *    when I make the chart bigger I see several volume profiles on
 *    the screen. It should be drawn by hand, it should be resizable,
 *    and no more than one should appear."
 *
 * Three sentences, one mistake. Session and periodic cut the span
 * into one histogram per day or per week, so zooming out did not make
 * the profile bigger, it made MORE of them. Visible-range re-read its
 * span from the viewport, so it moved whenever the chart moved and
 * could not be placed. The tool was something that happened to the
 * chart rather than something drawn on it.
 *
 * What this file pins is therefore mostly absence - no second block,
 * no second profile, no span that redraws itself from the viewport -
 * plus the two things that replaced them: both anchors stay
 * draggable, and the histogram has a width grip.
 *
 * The arithmetic underneath did not change and is still checked
 * against hand-worked numbers: a profile is a claim about where trade
 * happened, and a histogram that is merely plausible is the one kind
 * of bug a chart cannot show you.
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

/** The three with no model behind them. Named here so the test fails
    loudly if one of them is ever quietly put back.

    vpvisible and vpsession are NOT in this list any more: they were
    asked for again and they are back, rebuilt to the rule that broke
    them the first time - one anchor, one histogram, never a comb per
    session repeated across the screen. */
const GONE = ["vpfixed", "vpanchored", "vpperiodic"];
/** The two that came back, and the shape they have to keep. */
const BACK = { vpvisible: "visible", vpsession: "session" };

/* ───────────────────────── the table ──────────────────────────── */
section("One tool, not five");

check("the rail offers a single volume profile",
  /id: "vprofile", label: "Volume profile", icon: "vprofile", key: "u"/.test(TOOLS_SRC));

check("the automatic models are gone from the rail",
  GONE.every((k) => !new RegExp(`id: "${k}"`).test(TOOLS_SRC)),
  GONE.filter((k) => new RegExp(`id: "${k}"`).test(TOOLS_SRC)).join(", ")
  + " is still offered - these are the ones that multiplied");

check("...and gone from the span table too",
  CH.VP_KINDS.join() === "vprofile,vpdelta,vpvisible,vpsession"
  && GONE.every((k) => !CH.isVolumeProfile(k)),
  "a kind in the table is a kind that can be painted");

check("the two models that came back take one anchor and draw one block",
  Object.entries(BACK).every(([k, span]) =>
    CH.VP_SPANS[k] && CH.VP_SPANS[k].anchors === 1 && CH.VP_SPANS[k].span === span
    && CH.SHAPE_POINTS[k] === 1),
  "a model that draws one histogram per session is the fault that removed them");

check("...and the rail offers them",
  Object.keys(BACK).every((k) => new RegExp(`id: "${k}"`).test(TOOLS_SRC)));

check("a rail still remembering a withdrawn model falls back to this one",
  /if \(!want \|\| !g\.tools\.some\(\(t\) => t\.id === want\)\) ui\.lastOfGroup\[g\.id\] = g\.tools\[0\]\.id;/
    .test(TOOLS_SRC),
  "the last tool of a group is remembered in localStorage, so every desk "
  + "that used the session profile would otherwise open with a dead button");

check("it is still its own group with its own icon",
  /id: "volume", label: "Volume profile"/.test(TOOLS_SRC)
  && /vprofile: "M4 4v16/.test(TOOLS_SRC),
  "the rail remembers the last tool of a group; losing the group would "
  + "move the profile somewhere else on the rail for no reason");

check("it is drawn by hand, with two anchors",
  CH.SHAPE_POINTS.vprofile === 2,
  "one anchor means the far end is chosen by the chart - which is "
  + "exactly what 'it should be drawn by hand' rejects");

check("no anchor count is left behind for a kind that cannot be drawn",
  GONE.every((k) => CH.SHAPE_POINTS[k] === undefined));

check("isVolumeProfile answers for the profile and nothing else",
  CH.isVolumeProfile("vprofile") && !CH.isVolumeProfile("rect")
  && !CH.isVolumeProfile("") && !CH.isVolumeProfile(undefined));

check("no span in the table can ask to be repeated",
  Object.values(CH.VP_SPANS).every((v) => !v.periods && !v.toEnd),
  "repeating ONE profile per period across the chart is the reported fault");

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
section("It covers the bars the trader picked, and only once");

const rows = [];
for (let d = 1; d <= 3; d++) {
  for (let h = 0; h < 4; h++) {
    rows.push(bar(1, 2, 1, 2, 1, `2026-01-0${d}T0${h}:00:00`));
  }
}
const L = { rows, start: 100, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
const blocks = (d) =>
  CH.CandleChart.prototype.vpBlocks.call({}, L, Object.assign({ kind: "vprofile" }, d || {}));

check("it takes exactly the bars between its two anchors",
  (() => {
    const b = blocks({ a: { gi: 103 }, b: { gi: 106 } });
    return b.length === 1 && b[0].i0 === 3 && b[0].i1 === 6;
  })());

check("...in either order, because anchors can be dragged past each other",
  (() => {
    const b = blocks({ a: { gi: 106 }, b: { gi: 103 } });
    return b.length === 1 && b[0].i0 === 3 && b[0].i1 === 6;
  })());

check("a span that runs off the window is clipped, not drawn off-screen",
  (() => {
    const b = blocks({ a: { gi: 50 }, b: { gi: 10000 } });
    return b.length === 1 && b[0].i0 === 0 && b[0].i1 === rows.length - 1;
  })());

check("a span entirely before the window draws nothing",
  blocks({ a: { gi: 10 }, b: { gi: 20 } }).length === 0,
  "and nothing is a normal answer - the anchors can be dragged off screen");

check("THE REPORT: three days of bars are one profile, not three",
  (() => {
    const b = blocks({ a: { gi: 100 }, b: { gi: 111 } });
    return b.length === 1 && b[0].i0 === 0 && b[0].i1 === 11;
  })(),
  "the session model returned one block per calendar day here, which is "
  + "what filled the screen when the chart was zoomed out");

check("...and three WEEKS of bars are also one profile",
  (() => {
    const wk = [];
    for (const day of ["2026-01-02", "2026-01-05", "2026-01-12", "2026-01-19"]) {
      for (let h = 0; h < 3; h++) wk.push(bar(1, 2, 1, 2, 1, `${day}T0${h}:00:00`));
    }
    const wl = { rows: wk, start: 0, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
    return CH.CandleChart.prototype.vpBlocks
      .call({}, wl, { kind: "vprofile", a: { gi: 0 }, b: { gi: 11 } }).length === 1;
  })(),
  "the periodic model cut on the week, so a long span grew more combs the "
  + "further out you zoomed");

check("the span never comes from the viewport",
  (() => {
    /* Same drawing, two different windows. A profile that re-read the
       screen would return different bars; a drawn one returns the
       bars it was drawn over. */
    const wide = { rows, start: 100, bw: 6, plotL: 0, plotR: 600, xOf: (i) => i * 6 };
    const narrow = { rows: rows.slice(0, 8), start: 100, bw: 20, plotL: 0, plotR: 600, xOf: (i) => i * 20 };
    const d = { kind: "vprofile", a: { gi: 102 }, b: { gi: 105 } };
    const x = CH.CandleChart.prototype.vpBlocks.call({}, wide, d);
    const y = CH.CandleChart.prototype.vpBlocks.call({}, narrow, d);
    return x[0].i0 === 2 && x[0].i1 === 5 && y[0].i0 === 2 && y[0].i1 === 5;
  })(),
  "this is 'it should be drawn by hand' stated as arithmetic");

check("an old one-anchor profile still draws, to the newest bar",
  (() => {
    const b = blocks({ a: { gi: 104 } });
    return b.length === 1 && b[0].i0 === 4 && b[0].i1 === rows.length - 1;
  })(),
  "charts saved under the anchored and visible models have no second "
  + "anchor; dropping their drawings would be worse than the fault");

/* ─────────────────── one at a time, and movable ───────────────── */
section("No more than one, and resizable once it is there");

check("adding a profile removes the one already on the chart",
  (() => {
    const at = CHARTS_SRC.indexOf("addObject(obj) {");
    const body = CHARTS_SRC.slice(at, CHARTS_SRC.indexOf("getObject(id)", at));
    return /this\.drawings = this\.drawings\.filter\(\(o\) => o\.kind !== d\.kind\);/
      .test(body);
  })(),
  "two of the SAME comb are unreadable, and drawing a second one is "
  + "what a trader does when they mean 'put it here instead'");

check("...and nothing else is disturbed when it does",
  (() => {
    const keep = CH.CandleChart.keepOneProfile([
      { kind: "trend", id: 1 }, { kind: "vprofile", id: 2 },
      { kind: "rect", id: 3 }, { kind: "vprofile", id: 4 }, { kind: "hline", id: 5 },
    ]);
    return keep.map((d) => d.id).join() === "1,3,4,5";
  })(),
  "order preserved, the newest profile kept - restoring a chart must not "
  + "silently reorder a trader's drawings");

check("a chart saved with five of them opens with one of each kind",
  (() => {
    const saved = [...GONE, ...Object.keys(BACK)]
      .map((kind, i) => ({ kind, id: i, a: { gi: i } }));
    const hy = saved.map((d) => CH.CandleChart.prototype.hydrate.call({}, d));
    const keep = CH.CandleChart.keepOneProfile(hy);
    /* The three with no model collapse into one hand-drawn profile;
       the two real ones keep their own. */
    return keep.length === 3
      && keep.filter((d) => d.kind === "vprofile").length === 1;
  })(),
  "this is the reported screen, reproduced from disk: the thicket has to "
  + "clear on load, not only on the next drawing");

check("the legacy kinds are migrated rather than dropped",
  (() => {
    const out = CH.CandleChart.prototype.hydrate.call({},
      { kind: "vpanchored", a: { gi: 7 }, vpRows: 40 });
    return out.kind === "vprofile" && out.vpRows === 40 && out.a.gi === 7;
  })(),
  "their settings were chosen by the trader and still mean the same thing");

check("hydrate does not mutate the object it was handed",
  (() => {
    const src = { kind: "vpfixed", a: { gi: 1 } };
    CH.CandleChart.prototype.hydrate.call({}, src);
    return src.kind === "vpfixed";
  })(),
  "it runs over the undo stack as well as over disk");

check("both anchors stay draggable, which is how the span is resized",
  (() => {
    const keys = CH.CandleChart.prototype.anchorKeys.call({}, { kind: "vprofile" });
    return keys.join() === "a,b";
  })());

check("the histogram has grips of its own",
  /return \{ shape: d, index: i, handle: key \};/.test(CHARTS_SRC)
  && /this\._vpGrips\[d\.id\] = grips;/.test(CHARTS_SRC),
  "'it should be resizable' needs something to take hold of");

check("the height is resizable too, top and bottom",
  /vpt: \{ x: midX, y: bx\.yTop/.test(CHARTS_SRC)
  && /vpb: \{ x: midX, y: bx\.yBot/.test(CHARTS_SRC)
  && /handle === "vpt" \|\| handle === "vpb"/.test(CHARTS_SRC),
  "the height was the one dimension no grip reached");

check("only the grips resize - the body of the drawing moves",
  (() => {
    const at = CHARTS_SRC.indexOf("if (isVolumeProfile(kind)) {", CHARTS_SRC.indexOf("shapeAt(L, x, y)"));
    const body = CHARTS_SRC.slice(at, at + 1600);
    // Past the three named grips, every hit inside the span is a
    // move. That is the complaint: dragging it used to resize it.
    return /for \(const key of \["vpw", "vpt", "vpb"\]\)/.test(body)
      && /return \{ shape: d, index: i, handle: null \}/.test(body);
  })(),
  "moving it must not resize it");

check("dragging an edge hands the height to the trader for good",
  /d\.vpFit = false;/.test(CHARTS_SRC)
  && /d\.vpFit === false/.test(CHARTS_SRC),
  "a band that snapped back to the bars would undo the drag");

check("the grip is only there when the drawing is selected and unlocked",
  /if \(this\.selected && this\.selected\.id === d\.id && !d\.locked\) \{/.test(CHARTS_SRC),
  "a grip on every unselected drawing is clutter on a canvas");

check("the grip is tested before the span that contains it",
  (() => {
    const at = CHARTS_SRC.indexOf("if (isVolumeProfile(kind)) {", CHARTS_SRC.indexOf("shapeAt(L, x, y)"));
    const body = CHARTS_SRC.slice(at, at + 1600);
    return body.indexOf('"vpw"') < body.indexOf("handle: null");
  })(),
  "it sits inside the span and would otherwise never be reachable");

check("dragging the grip sets the same number the panel sets",
  (() => {
    const chart = { draw() {}, selected: null };
    const d = { kind: "vprofile", a: { gi: 100, gx: 100, p: 1 }, b: { gi: 110, gx: 110, p: 1 } };
    chart.selected = d;
    CH.CandleChart.prototype.moveSelected.call(chart,
      { gi: 100, gx: 100, p: 1 }, { gi: 105, gx: 105, p: 1 }, "vpw");
    // Half way across a ten-bar span, growing from the left: 50%.
    return d.vpWidth === 50;
  })(),
  "a width in pixels would mean the histogram changed size on every zoom");

check("...clamped, and it never moves the anchors while doing it",
  (() => {
    const chart = { draw() {}, selected: null };
    const d = { kind: "vprofile", a: { gi: 100, gx: 100, p: 1 }, b: { gi: 110, gx: 110, p: 1 } };
    chart.selected = d;
    const grip = (gx) => CH.CandleChart.prototype.moveSelected.call(chart,
      { gi: 100, gx: 100, p: 1 }, { gi: gx, gx, p: 9 }, "vpw");
    grip(400); const hi = d.vpWidth;
    grip(100); const lo = d.vpWidth;
    return hi === 100 && lo === 5 && d.a.gi === 100 && d.b.gi === 110 && d.a.p === 1;
  })(),
  "the grip changes a property; it is not an anchor");

check("a locked profile has no grip to grab",
  /if \(grips && !d\.locked\) \{/.test(CHARTS_SRC));

check("the histogram is measured against the span, not against the chart",
  /const room = Math\.max\(24, blockR - blockL\);/.test(CHARTS_SRC)
  && /const baseX = right \? blockR : blockL;/.test(CHARTS_SRC)
  && !/solo \? \(L\.plotR - L\.plotL\)/.test(CHARTS_SRC),
  "pinned to the chart edge it sat nowhere near the bars it described, "
  + "and panning slid the two apart - half of 'the way it is drawn is "
  + "wrong and not good'");

check("the POC and value-area lines stay inside the span too",
  /const lineL = blockL;\s*\n\s*const lineR = blockR;/.test(CHARTS_SRC),
  "a POC drawn to the chart edge reads as a level that holds now, which "
  + "is a claim this drawing is not making");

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
  /if \(isVolumeProfile\(kind\)\) \{[\s\S]{0,1600}return \{ shape: d, index: i, handle: null \}/
    .test(CHARTS_SRC.slice(CHARTS_SRC.indexOf("shapeAt(L, x, y)"))),
  "without a hit test it could be drawn and never removed");

check("the inspector shows profile settings and hides line style",
  (() => {
    const at = TOOLS_SRC.indexOf("function fieldsFor(kind)");
    const body = TOOLS_SRC.slice(at, at + 1200);
    return /if \(\/\^vp\/\.test\(kind\)\) return \["color", "width", "opacity", "profile"\]/.test(body);
  })(),
  "a dashed-or-dotted choice means nothing to a histogram");

for (const prop of ["vpRows", "vpValueArea", "vpWidth", "vpPoc", "vpVa", "vpLabels",
  "vpTicks", "vpExtend", "vpFit", "vpDevPoc", "vpDevVa", "vpBox"]) {
  check("the panel can set " + prop,
    new RegExp(`data-prop-(num|bool)="${prop}"`).test(TOOLS_SRC));
}

/* ──────────────────── the other profile types ──────────────────── */
section("More than one kind of profile, as asked");

check("total, up/down and delta are three named modes, not a tickbox",
  /data-prop-set="\$\{prop\}" data-prop-value="\$\{esc\(value\)\}"/.test(TOOLS_SRC)
  && /"total", tt\("chart.vp_v_total"/.test(TOOLS_SRC)
  && /"updown", tt\("chart.vp_v_updown"/.test(TOOLS_SRC)
  && /"delta", tt\("chart.vp_v_delta"/.test(TOOLS_SRC),
  "a split-or-not tickbox cannot say 'delta'");

check("rows can be asked for by count or by price per row",
  /"rows", tt\("chart.vp_l_rows"/.test(TOOLS_SRC)
  && /"ticks", tt\("chart.vp_l_ticks"/.test(TOOLS_SRC));

check("a price per row is turned into a row count, clamped the same way",
  (() => {
    const p = CH.volumeProfile([bar(1, 3, 1, 3, 100)], 0, { ticks: 0.25 });
    const tiny = CH.volumeProfile([bar(1, 3, 1, 3, 100)], 0, { ticks: 1e-9 });
    return p.n === 8 && tiny.n <= 400;
  })());

check("a band clips the bars rather than rescaling them",
  (() => {
    // One bar from 0 to 2, volume 100, read through a band that
    // covers its top half: half the volume, not all of it squeezed in.
    const p = CH.volumeProfile([bar(0, 2, 0, 2, 100)], 8, { lo: 1, hi: 2 });
    return Math.abs(p.sum - 50) < 1e-6;
  })());

check("delta is buying minus selling, row by row",
  (() => {
    const p = CH.volumeProfile([bar(1, 2, 1, 2, 10), bar(2, 1, 1, 2, 4)], 4);
    return Array.isArray(p.delta) && p.delta.length === p.n
      && p.delta.every((v, i) => Math.abs(v - (p.up[i] - p.down[i])) < 1e-9)
      && p.maxAbsDelta >= 0;
  })());

check("the developing levels are replayed, and finish where the profile does",
  (() => {
    const rows = [];
    for (let i = 0; i < 40; i++) rows.push(bar(1 + i * 0.01, 1.2 + i * 0.01, 0.9 + i * 0.01, 1.1 + i * 0.01, 5 + i));
    const dev = CH.developingProfile(rows, 20, { share: 0.7 });
    const prof = CH.volumeProfile(rows, 20);
    const va = CH.valueArea(prof, 0.7);
    const last = dev[dev.length - 1];
    return dev.length > 2 && last.i === rows.length - 1
      && last.poc === prof.pocPrice && last.low === va.low && last.high === va.high;
  })());

check("a developing line never costs more than a fixed number of passes",
  (() => {
    const rows = [];
    for (let i = 0; i < 5000; i++) rows.push(bar(1, 2, 1, 2, 1));
    return CH.developingProfile(rows, 20, {}).length <= 121;
  })());

check("the value area stops before it overshoots its share",
  (() => {
    const p = CH.volumeProfile(
      [bar(1, 3, 1, 2, 10), bar(1.9, 2.1, 1.9, 2.05, 400), bar(1, 1.1, 1, 1.05, 30)], 20);
    const va = CH.valueArea(p, 0.7);
    let held = 0;
    for (let i = 0; i < p.n; i++) {
      const mid = p.lo + (i + 0.5) * p.step;
      if (mid >= va.low && mid <= va.high) held += p.total[i];
    }
    // It may hold slightly under the target - never meaningfully over.
    return held <= p.sum * 0.7 + p.total[p.poc] * 1e-9 || held === p.sum;
  })());

check("a profile can be told to keep following the newest bar",
  /d\.vpExtend \? L\.start \+ last/.test(CHARTS_SRC),
  "a range that is still running stops being that range at the next candle");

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

check("the tool is named in every pack",
  LANGS.every(([, p]) => p.chart.tool && p.chart.tool.vprofile),
  LANGS.filter(([, p]) => !(p.chart.tool || {}).vprofile).map(([c]) => c).join(", "));

check("the withdrawn models are not left in the packs",
  LANGS.every(([, p]) => GONE.every((k) => !(p.chart.tool || {})[k])),
  "a name with nothing behind it is the next translator's puzzle");

check("and the two that came back are named in every pack",
  LANGS.every(([, p]) => Object.keys(BACK).every((k) => (p.chart.tool || {})[k])));

check("every panel label is in every pack",
  LANGS.every(([, p]) => ["vp_rows", "vp_va", "vp_width", "vp_side", "vp_split",
    "vp_poc", "vp_vaband", "vp_labels"].every((k) => p.chart[k])));

check("the packs are not just the English copied across",
  LANGS.filter(([c]) => c !== "en")
    .every(([, p]) => p.chart.grp.volume !== "Volume profile"));

/* ──────────────────── the delta profile ───────────────────────── */
section("Buys minus sells, as its own drawing");

check("it is in the family, with the hand-drawn span",
  CH.VP_SPANS.vpdelta && CH.VP_SPANS.vpdelta.anchors === 2
  && CH.VP_SPANS.vpdelta.reads === "delta"
  && CH.SHAPE_POINTS.vpdelta === 2
  && CH.isVolumeProfile("vpdelta"));

check("it reads in delta without being told to",
  /const mode = d\.vpVolume \|\| spec\.reads \|\|/.test(CHARTS_SRC),
  "a drawing whose whole point is the delta must not open on up/down");

check("the rail offers it and every pack names it",
  /id: "vpdelta"/.test(TOOLS_SRC)
  && LANGS.every(([, p]) => (p.chart.tool || {}).vpdelta));

/* ─────────── the histogram sits on the line it was drawn with ─── */
section("The profile lines up with the line");

check("a two-anchor profile measures its span from the anchors, not the bar edges",
  /if \(spec\.anchors === 2\) \{[\s\S]{0,420}blockL = Math\.min\(xs\[0\], xs\[1\]\)/.test(CHARTS_SRC),
  "the block was measured from the outer edges of the end bars, so the comb "
  + "sat up to a candle away from its own line at each end");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
if (fail) { console.log("FAIL"); process.exit(1); }
