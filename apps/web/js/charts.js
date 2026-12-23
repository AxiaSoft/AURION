// Theme-aware canvas palette. Reads the desk CSS variables once per theme
// revision so canvas art (grid, panels, candles, levels, fibs) follows the
// light/dark theme. Safe to call in non-DOM environments (falls back to dark).
let __aurionChartTheme = null;
let __aurionChartThemeRev = -1;
/* ── one spelling for a bar's time ──────────────────────────────────
 *
 * Reported: "the candles are printing broken - lots of long shadows
 * one after another, and every time the price changes it draws a new
 * broken candle."
 *
 * They were new candles. The same bar was arriving under two
 * different strings, and every comparison in the chart is a string
 * comparison: the de-duplication in setBars, the "is this the bar we
 * already have" test in setLastBar, the sort that keeps the series in
 * order, the lookup that places a signal. MetaTrader's expert writes
 * "2026-11-23T10:00:00"; the MetaTrader5 Python package and the
 * engine's own clock write "2026-11-23T10:00:00+00:00"; parts of the
 * archive hold "2026-11-23 10:00:00". One bar, three names, so the
 * forming bar came back as a brand new candle every time it was
 * re-sent - and because " " < "T" < "+" the duplicates did not even
 * land next to each other, which is what made the chart look shuffled
 * rather than merely doubled.
 *
 * The engine now normalises at the source. This is the same rule on
 * this side, because the desk also reads bars from its own cache and
 * from an engine that may be older than it is.
 */
function barTime(value) {
  /* Measured, not guessed: this is the single most-called function on
     the desk. Every forming bar - several a second - and every sort of
     a held series runs it once per bar, and a held M15 series is
     seventeen thousand bars. Over 40 passes of such a series the two
     unconditional regex replaces cost 129 ms; the guards below bring
     the same work, byte for byte identical in its answers, to 51 ms.
     Nothing here changes WHAT it returns - the checks only decide
     whether a replace could possibly match before paying for it. */
  let text = typeof value === "string" ? value : String(value == null ? "" : value);
  /* trim() allocates; almost none of these have surrounding space. */
  if (text.length && (text.charCodeAt(0) <= 32 || text.charCodeAt(text.length - 1) <= 32)) {
    text = text.trim();
  }
  if (!text) return "";
  /* Only the separator between the date and the time: a string this
     cannot read comes out unchanged rather than half-rewritten. */
  if (text.length > 10 && text[10] === " ") text = text.slice(0, 10) + "T" + text.slice(11);
  /* The overwhelmingly common shape, already normalised: nothing to do.
     All four positions are checked, not just the T - "2026-11-23T10:00.5Z"
     is also nineteen characters long with a T at ten, and it still has a
     fraction and a zone to strip. */
  if (text.length === 19 && text.charCodeAt(4) === 45 && text.charCodeAt(10) === 84
    && text.charCodeAt(13) === 58 && text.charCodeAt(16) === 58) return text;
  if (text.indexOf(".", 10) > 0) text = text.replace(/\.\d+/, "");   // fractional seconds
  /* A zone is a trailing Z, or a sign AFTER the date's own hyphens. */
  if (text.charCodeAt(text.length - 1) === 90
    || text.indexOf("+", 11) > 0 || text.lastIndexOf("-") > 10) {
    text = text.replace(/(Z|[+-]\d{2}:?\d{2})$/, "");   // a zone - these are all UTC
  }
  return text;
}

/* Sorting bars by time, without paying for the key twice per comparison.
 *
 * Every one of these sorts used to read
 *     sort((a, b) => barTime(a.time).localeCompare(barTime(b.time)))
 * which calls barTime TWICE PER COMPARISON - about half a million
 * calls for a seventeen-thousand-bar series - and then compares the
 * results with localeCompare, a collation routine, on strings that are
 * fixed-width ASCII timestamps where plain < is both correct and an
 * order of magnitude cheaper. Measured on that series: 18 ms to 5 ms.
 *
 * The key is computed once per bar and the array is rebuilt from the
 * sorted pairs, so the bars themselves are untouched. */
function sortBarsByTime(list) {
  const pairs = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    pairs[i] = [barTime((b && (b.time || b.ts)) || ""), b];
  }
  pairs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  for (let i = 0; i < pairs.length; i++) list[i] = pairs[i][1];
  return list;
}

/* Where a bar with this normalised time sits, searched from the END.
 *
 * The series is held in ascending time order and the bar being looked
 * for is, almost always, the one still forming - the last element. A
 * forward findIndex walked the whole array and normalised every bar on
 * the way, several times a second: 3.1 ms per lookup on a held M15
 * series, against 0.0004 ms backwards. Same answer, 8000x less work.
 * It stays a full scan, so a late correction to an older bar is still
 * found. */
function findBarIndex(list, when) {
  if (!Array.isArray(list) || !when) return -1;
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (b && barTime(b.time || b.ts) === when) return i;
  }
  return -1;
}

/* ── one bar, re-sent ───────────────────────────────────────────────
 *
 * Reported: "when a new candle arrives the new one lands in the right
 * place, but the candles before it come away from it, get taller, ride
 * upwards, and even read at higher prices."
 *
 * A bar is sent to the desk many times: once a second or so while it
 * is forming, again the moment it closes, again inside every history
 * answer, and - until the expert was fixed alongside this - a second
 * time on the desk's own timeframe. Every one of those copies used to
 * REPLACE the bar already on the chart, wholesale, and the copies do
 * not all carry the same picture of the bar:
 *
 *   * a forming bar seen a moment ago has a smaller range than the
 *     finished one, so replacing a closed bar with a re-sent earlier
 *     view SHRINKS it, and replacing the earlier view with the closed
 *     one GROWS it - visible as the body changing height under a
 *     candle that is supposed to be finished;
 *   * a copy that arrives with a different open (a history answer
 *     built from a different first tick) MOVES the body.
 *
 * A bar's own arithmetic does not allow any of that. Once the bar has
 * opened, its open never changes again; its high only ever rises and
 * its low only ever falls; only the close and the volume move freely.
 * So a re-send is merged under those rules rather than swapped in, and
 * a copy that disagrees with what we already saw can no longer drag an
 * earlier candle anywhere.
 */
function mergeBar(prev, next) {
  if (!prev) return next;
  if (!next) return prev;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const pick = (a, b) => (a === null ? b : (b === null ? a : null));
  const po = num(prev.open ?? prev.o), no = num(next.open ?? next.o);
  const ph = num(prev.high ?? prev.h), nh = num(next.high ?? next.h);
  const pl = num(prev.low ?? prev.l), nl = num(next.low ?? next.l);
  const pc = num(prev.close ?? prev.c), nc = num(next.close ?? next.c);
  const pv = num(prev.volume ?? prev.v), nv = num(next.volume ?? next.v);
  const out = { ...prev, ...next };
  /* The open belongs to the first copy that had one. */
  if (po !== null) out.open = po; else if (no !== null) out.open = no;
  if ("o" in out) delete out.o;
  out.high = pick(ph, nh) ?? Math.max(ph, nh);
  out.low = pick(pl, nl) ?? Math.min(pl, nl);
  if ("h" in out) delete out.h;
  if ("l" in out) delete out.l;
  /* The close and the volume are the two things a re-send is for. */
  if (nc !== null) out.close = nc; else if (pc !== null) out.close = pc;
  if ("c" in out) delete out.c;
  if (nv !== null || pv !== null) out.volume = Math.max(nv ?? 0, pv ?? 0);
  if ("v" in out) delete out.v;
  /* The high and the low must still contain the two prices they bound,
     whichever copy supplied them. */
  for (const p of [out.open, out.close]) {
    const n = num(p);
    if (n === null) continue;
    if (out.high === null || n > out.high) out.high = n;
    if (out.low === null || n < out.low) out.low = n;
  }
  /* Closed is a latch: a bar that has finished does not re-open. */
  out.closed = Boolean(prev.closed) || Boolean(next.closed);
  /* The time it is already filed under wins, so a different spelling of
     the same minute cannot re-key the bar. */
  if (prev.time || prev.ts) { out.time = prev.time || prev.ts; }
  return out;
}

function chartTheme() {
  const rev = (typeof window !== "undefined" && window.__aurionThemeRev) || 0;
  if (__aurionChartTheme && __aurionChartThemeRev === rev) return __aurionChartTheme;
  let css = null;
  try {
    css = (typeof window !== "undefined" && window.getComputedStyle && typeof document !== "undefined" && document.documentElement)
      ? window.getComputedStyle(document.documentElement) : null;
  } catch (e) { css = null; }
  const pick = (name, fb) => {
    try {
      const v = css && css.getPropertyValue(name);
      const t = v && String(v).trim();
      return t || fb;
    } catch (e) { return fb; }
  };
  const tri = (hex, fb) => {
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(hex || "").trim());
    if (!m) return fb;
    let h = m[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(",");
  };
  // Candles read --candle-up / --candle-down, never the accent: the direction
  // of a bar has to mean the same thing in every theme the user can choose.
  const up = pick("--candle-up", "#26d07c");
  const down = pick("--candle-down", "#f4475b");
  /* A stop and a target are a loss and a profit, not a down bar and an
     up bar. --candle-up / --candle-down are built from each theme's own
     accent and are deliberately two shades of ONE hue, so a stop drawn
     with them came out the same colour as its target - on the glass
     theme both were teal. --ok and --bad are the semantic pair and stay
     green and red in every theme, which is the whole reason they were
     split from the candle colours in the first place. */
  const ok = pick("--ok", "#26d07c");
  const bad = pick("--bad", "#f4475b");
  const gold = pick("--gold", "#e8c07a");
  const violet = pick("--violet", "#7c6cff");
  /* The colour of "not decided yet".
     A setup on the bar that is still open may still vanish, and it was
     being drawn in the same green or red as a signal the robot has
     actually committed to - outline instead of fill being the only
     difference, which is invisible at arm's length and on a phone. It
     read as "it has fired". This is the one hue on the chart that means
     neither up nor down, so a provisional mark can never be mistaken
     for a decision. --warn, not --gold: gold already marks an open
     position. */
  const warn = pick("--warn", "#f0b429");
  /* The desk's own accent, for the one place that needs a THIRD
     neutral colour - three session bands - and must not borrow a
     price colour to get it. */
  const accent = pick("--accent", "#3ee0c4");
  const light = (typeof document !== "undefined" && document.documentElement && document.documentElement.dataset.theme) === "light";
  const T = {
    grid: pick("--chart-grid", "rgba(255,255,255,0.045)"),
    line: pick("--chart-line", "rgba(255,255,255,.14)"),
    panelLine: pick("--chart-panel-line", "rgba(255,255,255,.06)"),
    text: pick("--chart-text", "#e8edf7"),
    muted: pick("--chart-muted", "#8b93a7"),
    panel: pick("--chart-panel", "rgba(10,12,18,.9)"),
    up, down, gold, violet, accent, ok, bad, warn,
    warnT: tri(warn, "240,180,41"),
    upT: tri(up, "38,208,124"),
    downT: tri(down, "244,71,91"),
    okT: tri(ok, "38,208,124"),
    badT: tri(bad, "244,71,91"),
    goldT: tri(gold, "232,192,122"),
    violetT: tri(violet, "124,108,255"),
    /* Which cut of the theme this is. Most of the table has already
       branched on it by the time it is built, but a painter that has
       to pick a plate rather than a line colour needs the answer
       itself - see paintVolumeProfile. */
    light,
    fib: light ? "#3c4a63" : "#c9d0de",
    tag: light ? "#f0e4bd" : "#1a1408",
    /* How the body of a candle is made, not what colour it is.

       Relief and Velvet are defined by the way a surface is formed -- one
       presses shapes into the page with light, the other inflates them --
       and every panel on the desk followed suit except the one thing a
       trader actually looks at. The candles stayed flat rectangles, so on
       those two themes the chart was the one rectangle on screen that had
       not been themed at all.

       Named by the theme layer rather than sniffed from data-skin here,
       for the same reason the colours are: css/themes.css owns what a
       material looks like, and this file owns drawing it. A theme that
       says nothing gets "flat", which is the rectangle that was always
       drawn. */
    material: String(pick("--candle-style", "flat")).replace(/["']/g, "").trim(),
  };
  __aurionChartTheme = T;
  __aurionChartThemeRev = rev;
  return T;
}


/* ===========================================================================
   The chart engine
   ===========================================================================
   A 2D-canvas terminal chart. There is no charting library underneath it -
   every candle, axis, indicator and drawing on the screen is painted here -
   which is why this file owns so much: the alternative is a dependency that
   cannot be themed with the desk's tokens or bundled into the installer.

   The parts, in the order they are declared:

     state        what is being shown, how, and what the user has drawn
     scales       price and time, including log, percent and manual scaling
     layout       one object per frame with every coordinate helper on it
     paint        series, indicators, drawings, axes, crosshair, legend
     hit-testing  what is under the pointer, and what can be grabbed
     interaction  pointer, wheel, touch; drawing versus navigating

   Two invariants worth keeping:

     1. `layout()` is the only place that knows how a price becomes a y, and
        a bar index becomes an x. Everything else asks it.
     2. A drawing is stored in *data* space - bar index and price - never in
        pixels, so it stays where the trader put it through every zoom, pan,
        timeframe change and window resize.
   =========================================================================== */

/** Points required before a drawing is finished. -1 means freehand. */
const SHAPE_POINTS = {
  hline: 1, hray: 1, vline: 1, crossline: 1, priceline: 1, dateline: 1,
  text: 1, note: 1, label: 1, pricelabel: 1, flag: 1, emoji: 1,
  trend: 2, ray: 2, extended: 2, arrow: 2, infoline: 2, callout: 2,
  rect: 2, circle: 2, ellipse: 2, measure: 2, pricerange: 2, daterange: 2,
  long: 2, short: 2, fib: 2, fibtime: 2, fibcircle: 2, fibarc: 2, fibspiral: 2,
  gannfan: 2, gannbox: 2, gannsquare: 2, regression: 2,
  /* The volume profile. Two anchors, placed by hand, saying WHICH
     bars are counted; nothing about price, because a profile is read
     off the bars themselves and dragging one up or down would be a
     lie about the histogram underneath. See VP_SPANS. */
  vprofile: 2,
  parallel: 3, channel: 3, flatchannel: 3, pitchfork: 3, schiff: 3, modschiff: 3,
  triangle: 3, rotrect: 3, arc: 3, curve: 3, fibext: 3, fibchannel: 3, fibwedge: 3,
  disjoint: 4, doublecurve: 4, abcd: 4, elliott3: 4,
  xabcd: 5, gartley: 5, butterfly: 5, bat: 5, crab: 5, cypher: 5,
  elliott5: 6, headshoulders: 7, threedrives: 7,
  brush: -1, highlighter: -1, freearrow: -1, polyline: -1, polygon: -1, path: -1,
};

/** Point labels drawn on the pattern tools. */
const SHAPE_LABELS = {
  abcd: ["A", "B", "C", "D"],
  xabcd: ["X", "A", "B", "C", "D"],
  gartley: ["X", "A", "B", "C", "D"],
  butterfly: ["X", "A", "B", "C", "D"],
  bat: ["X", "A", "B", "C", "D"],
  crab: ["X", "A", "B", "C", "D"],
  cypher: ["X", "A", "B", "C", "D"],
  elliott5: ["0", "1", "2", "3", "4", "5"],
  elliott3: ["0", "A", "B", "C"],
  headshoulders: ["", "LS", "", "H", "", "RS", ""],
  threedrives: ["1", "A", "2", "B", "3", "C", "4"],
};

/** The harmonic ratios each named pattern is defined by, for the readout. */
const HARMONIC_RULES = {
  gartley: { AB: [0.618, 0.618], BC: [0.382, 0.886], CD: [1.13, 1.618], XD: [0.786, 0.786] },
  butterfly: { AB: [0.786, 0.786], BC: [0.382, 0.886], CD: [1.618, 2.24], XD: [1.27, 1.618] },
  bat: { AB: [0.382, 0.5], BC: [0.382, 0.886], CD: [1.618, 2.618], XD: [0.886, 0.886] },
  crab: { AB: [0.382, 0.618], BC: [0.382, 0.886], CD: [2.24, 3.618], XD: [1.618, 1.618] },
  cypher: { AB: [0.382, 0.618], BC: [1.13, 1.414], CD: [0.786, 0.786], XD: [0.786, 0.786] },
};

/** Shapes whose second anchor is only a width, not a price. */
const TIME_ONLY = { daterange: true, fibtime: true, vline: true, dateline: true };

/**
 * The volume profile: one drawing, placed by hand, over the bars the
 * trader chose.
 *
 * It began as five - fixed range, anchored, visible range, session,
 * periodic - because that is the set a terminal offers. Reported back:
 *
 *   "the way the volume profiles are drawn is wrong and not good, and
 *    when I make the chart bigger I see several volume profiles on the
 *    screen. It should be drawn by hand, it should be resizable, and
 *    no more than one should appear."
 *
 * All three complaints are one mistake. Session and periodic cut their
 * span into one histogram per day or per week, so zooming out did not
 * make the profile bigger - it made MORE of them, a thicket of combs
 * nobody asked for. Visible-range redrew itself from the viewport, so
 * it moved when the chart moved and could not be positioned at all.
 * Between them they made the tool something that happens TO the chart
 * rather than something a trader draws on it.
 *
 * So: one model, two anchors, drawn by dragging across the bars to
 * profile. Both anchors stay draggable afterwards, which is how the
 * span is resized, and the histogram's own width has a handle of its
 * own. The automatic models are gone rather than hidden - a drawing
 * that repositions itself is not a drawing.
 *
 * VP_SPANS survives as a one-entry table because the painting code
 * reads the span from it, and because the next model anybody adds
 * should have to declare itself here rather than grow a branch.
 */
/* Anchored in TIME only. The price extent is whatever the bars it
   covers reach - which is the whole point of it, and why vpBlocks
   reads `gi` from the anchors and never `p`. */
const VP_SPANS = {
  /* The hand-drawn one: two anchors across the bars to be counted.
     The only one there is. A delta profile was added beside it and
     then asked for again in the other direction - "take the delta
     profile out" - so the family is one drawing again; a chart that
     still holds a vpdelta is hydrated into it (see VP_LEGACY). */
  vprofile: { anchors: 2 },
};

/* The five it replaced. Old charts still hold these on disk and they
   must not become five unreadable drawings; hydrate() turns each one
   into the hand-drawn profile it was trying to be. */
/* Every automatic model, past and present, becomes the hand-drawn
   profile on the way in. Visible-range and session were tried a
   second time and asked to be taken out again; a chart that still
   holds one must not open with a drawing nothing can paint. */
const VP_LEGACY = {
  vpfixed: "vprofile", vpanchored: "vprofile", vpperiodic: "vprofile",
  vpvisible: "vprofile", vpsession: "vprofile",
  /* Retired on request, after it had been drawn on real charts: a
     saved delta profile opens as the plain profile over the same two
     anchors rather than as a drawing nothing can paint. */
  vpdelta: "vprofile",
};

const VP_KINDS = Object.keys(VP_SPANS);

/** Is this drawing one of the volume profiles? */
/* The annotations: the drawings whose content is words rather than
   geometry. Each one is asked for separately - see askText. */
const ANNOTATIONS = {
  text: 1, note: 1, callout: 1, label: 1, pricelabel: 1, flag: 1, emoji: 1,
};

function isVolumeProfile(kind) {
  return Object.prototype.hasOwnProperty.call(VP_SPANS, String(kind || ""));
}

/**
 * A volume histogram by price, over the bars handed in.
 *
 * Each bar's volume is spread evenly across the buckets its high-low
 * range touches, rather than dropped whole into the bucket its close
 * happens to sit in. The close-only version is cheaper and is wrong in
 * the way that matters: a wide bar puts all of its trade at one price
 * and the profile grows spikes that no amount of trading produced.
 * Even spreading is the standard approximation and the only one
 * available from candles - the true distribution needs ticks, which
 * the desk does not keep.
 *
 * Up and down are split on the bar's own direction, so a level can be
 * read as bought into or sold into and not merely as busy.
 *
 * Returns null when there is nothing to profile; every caller has to
 * cope with that anyway, because an empty day is a real answer.
 */
/**
 * The histogram: how much traded at each price, over a set of bars.
 *
 * `opts` is what grew when the tool was taken past a single fixed
 * range:
 *
 *   lo, hi        clip the profile to a price band the trader drew,
 *                 instead of letting the bars decide it. A bar that
 *                 only partly reaches into the band contributes only
 *                 the part that does.
 *   ticks         row height in price, instead of a row count. This
 *                 is TradingView's "ticks per row": the number of
 *                 rows then follows from the span, which is what you
 *                 want when the rows have to mean the same thing on
 *                 two charts of different height.
 *
 * Volume is spread across the rows a bar's high-low covers in
 * PROPORTION to the overlap, not shared equally between the rows it
 * touches. The equal share was wrong at both ends of every bar - a
 * bar reaching one tenth of the way into a row credited that row with
 * a whole share - and the error lands exactly where the profile is
 * read, at the edges of a node.
 */
function volumeProfile(rows, bins, opts) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const o = opts || {};
  let lo = Infinity, hi = -Infinity, any = 0;
  const bandLo = Number(o.lo), bandHi = Number(o.hi);
  const banded = Number.isFinite(bandLo) && Number.isFinite(bandHi) && bandHi > bandLo;
  if (banded) { lo = bandLo; hi = bandHi; any = 1; } else {
    for (const r of rows) {
      if (!r) continue;
      const h = Number(r.h), l = Number(r.l);
      if (!Number.isFinite(h) || !Number.isFinite(l)) continue;
      if (l < lo) lo = l;
      if (h > hi) hi = h;
      any += 1;
    }
  }
  if (!any || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi <= lo) { hi = lo + Math.abs(lo || 1) * 1e-6; }
  /* Row height, or row count - one implies the other. Clamped the
     same way either way, because the ceiling is about what can be
     drawn and read, not about how it was asked for. */
  let n;
  const ticks = Number(o.ticks);
  if (Number.isFinite(ticks) && ticks > 0) {
    n = Math.max(4, Math.min(400, Math.round((hi - lo) / ticks)));
  } else {
    n = Math.max(4, Math.min(400, Math.round(Number(bins) || 24)));
  }
  const step = (hi - lo) / n;
  const up = new Array(n).fill(0);
  const down = new Array(n).fill(0);
  for (const r of rows) {
    if (!r) continue;
    let h = Number(r.h), l = Number(r.l);
    if (!Number.isFinite(h) || !Number.isFinite(l)) continue;
    if (h < l) { const t = h; h = l; l = t; }
    // Outside the band entirely: it is not part of what was asked for.
    if (h < lo || l > hi) continue;
    const top = Math.min(h, hi);
    const bot = Math.max(l, lo);
    // Tick volume where there is no real volume: it is what the
    // terminal gives for FX, and a profile of zeros is worse than a
    // profile of activity counted in ticks.
    const vol = Math.abs(Number(r.v) || 0) || 1;
    /* A bar clipped by the band contributes only the clipped part of
       itself. Without this a single bar spanning the whole chart
       would dump its entire volume into a band it merely passed
       through. */
    const full = h - l;
    const inBand = full > 0 ? (top - bot) / full : 1;
    const give = vol * Math.max(0, Math.min(1, inBand));
    // close >= open is up volume - the convention every profile
    // tool states, so a level compared across two platforms means
    // the same thing.
    const rising = Number(r.c) >= Number(r.o);
    const span = top - bot;
    // A bar that traded at one price all session has no height to
    // spread across. It is still a real bar, so it goes whole into
    // the one row it touches rather than vanishing in a division.
    if (span <= 0) {
      let i = Math.floor((bot - lo) / step);
      i = Math.max(0, Math.min(n - 1, i));
      if (Number(r.c) >= Number(r.o)) up[i] += give; else down[i] += give;
      continue;
    }
    let i0 = Math.floor((bot - lo) / step);
    let i1 = Math.floor((top - lo) / step);
    i0 = Math.max(0, Math.min(n - 1, i0));
    i1 = Math.max(0, Math.min(n - 1, i1));
    for (let i = i0; i <= i1; i++) {
      const rowLo = lo + i * step;
      const rowHi = rowLo + step;
      const cover = Math.min(top, rowHi) - Math.max(bot, rowLo);
      const share = give * Math.max(0, cover) / span;
      if (!share) continue;
      if (rising) up[i] += share; else down[i] += share;
    }
  }
  const total = up.map((v, i) => v + down[i]);
  const delta = up.map((v, i) => v - down[i]);
  let poc = 0, max = 0, sum = 0, maxAbsDelta = 0;
  total.forEach((v, i) => {
    sum += v;
    if (v > max) { max = v; poc = i; }
    const d = Math.abs(delta[i]);
    if (d > maxAbsDelta) maxAbsDelta = d;
  });
  // The value area: the band around the point of control holding the
  // chosen share of the volume. Grown a bucket at a time towards
  // whichever neighbour is busier, which is how it is defined - not a
  // fixed number of buckets either side.
  let loI = poc, hiI = poc, held = total[poc];
  const need = sum * 0.7;
  while (held < need && (loI > 0 || hiI < n - 1)) {
    const below = loI > 0 ? total[loI - 1] : -1;
    const above = hiI < n - 1 ? total[hiI + 1] : -1;
    if (above >= below) { hiI += 1; held += total[hiI]; } else { loI -= 1; held += total[loI]; }
  }
  return {
    lo, hi, step, n, up, down, total, delta, max, maxAbsDelta, sum, poc,
    pocPrice: lo + (poc + 0.5) * step,
    vaLow: lo + loI * step,
    vaHigh: lo + (hiI + 1) * step,
  };
}

/**
 * Where the point of control and the value area WERE, bar by bar.
 *
 * TradingView calls these the developing POC and the developing value
 * area, and they answer a question a finished profile cannot: not
 * "where was value", but "which way was it moving while this was
 * being built". A POC that climbs all session is a different market
 * from one that flips either side of the same price.
 *
 * Computed by re-profiling the range from its start up to each bar.
 * That is quadratic in the obvious implementation, so the work is
 * capped: at most `steps` samples across the range, interpolated
 * between. A stepped line of sixty samples over four hundred bars is
 * visually identical to one of four hundred and costs a seventh of it.
 */
function developingProfile(rows, bins, opts) {
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const o = opts || {};
  const share = Number(o.share) || 0.7;
  const want = Math.max(2, Math.min(120, Number(o.steps) || 60));
  const stride = Math.max(1, Math.ceil(rows.length / want));
  const out = [];
  for (let i = 0; i < rows.length; i += stride) {
    const upto = rows.slice(0, i + 1);
    const prof = volumeProfile(upto, bins, o);
    if (!prof) continue;
    const va = valueArea(prof, share);
    out.push({ i, poc: prof.pocPrice, low: va.low, high: va.high });
  }
  /* The last bar always gets its own sample: the developing line has
     to finish ON the finished profile's levels, or the two disagree
     at the one place a reader checks them against each other. */
  const last = rows.length - 1;
  if (!out.length || out[out.length - 1].i !== last) {
    const prof = volumeProfile(rows, bins, o);
    if (prof) {
      const va = valueArea(prof, share);
      out.push({ i: last, poc: prof.pocPrice, low: va.low, high: va.high });
    }
  }
  return out;
}

/**
 * The same thing for a value area that is not seventy per cent.
 *
 * Kept apart from volumeProfile so the histogram - the expensive part
 * - is computed once and the band can be re-cut when the trader moves
 * the slider.
 */
function valueArea(prof, share) {
  if (!prof || !prof.sum) return { low: 0, high: 0 };
  const pct = Math.max(0.1, Math.min(0.99, Number(share) || 0.7));
  const t = prof.total;
  let loI = prof.poc, hiI = prof.poc, held = t[prof.poc];
  const need = prof.sum * pct;
  /* Grow from the point of control toward whichever neighbour is
     busier, and STOP BEFORE the row that would carry the band past
     the target. That last part is the part worth spelling out: a
     "70% value area" holds slightly under 70%, never over, because
     the rows are indivisible and overshooting would quietly widen
     every band by up to one row. Ties go to the row nearer the POC,
     and a tie on that goes upward - the same order every platform
     settles on, so our VAH/VAL match a chart read elsewhere. */
  while (loI > 0 || hiI < prof.n - 1) {
    const below = loI > 0 ? t[loI - 1] : -1;
    const above = hiI < prof.n - 1 ? t[hiI + 1] : -1;
    let takeAbove;
    if (above > below) takeAbove = true;
    else if (below > above) takeAbove = false;
    else takeAbove = (hiI + 1 - prof.poc) <= (prof.poc - (loI - 1));
    if (below < 0) takeAbove = true;
    if (above < 0) takeAbove = false;
    const add = takeAbove ? above : below;
    if (add < 0) break;
    if (held + add > need && held >= need * 0.0) {
      if (held > 0) break;
    }
    if (takeAbove) { hiI += 1; held += t[hiI]; } else { loI -= 1; held += t[loI]; }
    if (held >= need) break;
  }
  return { low: prof.lo + loI * prof.step, high: prof.lo + (hiI + 1) * prof.step };
}

const DASHES = { solid: [], dashed: [6, 4], dotted: [1.5, 3] };

let __shapeSeq = 0;
function shapeId() {
  __shapeSeq += 1;
  return "d" + Date.now().toString(36) + "-" + __shapeSeq.toString(36);
}

class CandleChart {
  /* How much of the remembered price window the data must still fill
     before the scale is allowed to stay put. Below this the chart is
     mostly empty space and a re-fit is the right answer. */
  static FIT_FILL = 0.55;

  /* Empty space held between the NEWEST candle and the price column,
     as a fraction of the visible window.

     Two things about it, both of them the point:

     It is a fraction, not a number of bars, so it means the same thing
     at every zoom - a slider counted in bars had to be re-set every
     time the trader zoomed, which is why it is gone.

     And it belongs to the newest bar, not to the viewport. The old
     margin was simply subtracted from every window: scroll two hundred
     bars into history and thirty cells of blank still sat on the right
     where real candles should have been, so part of the chart the
     trader had deliberately scrolled to was replaced by the gap that
     was meant to live at the live edge. The gap shrinks bar for bar as
     the chart is pulled back and is gone once the newest candle is
     off-screen. */
  static HEAD_GAP = 0.15;

  /* How many decimals a price is printed with when nothing better is
     known. See fmtPrice and dpForPrice. */
  static PRICE_DP = 2;

  /* The floor and the ceiling on that number.
     
     Never fewer than two, because a whole-number price on a desk that
     deals in cents reads as a rounded one. Never more than four:
     asked for directly, and the fifth digit of a five-digit FX quote
     is the one that makes 1.08451 and 1.08415 the same shape at a
     glance. Four is the pip and its tenth, which is as fine as a
     human reads a price. */
  static PRICE_DP_MIN = 2;
  static PRICE_DP_MAX = 4;

  /**
   * How many decimals a price of this size wants.
   *
   * The desk ran on a flat two for every instrument. That was right
   * for gold at 2338 and for an index at 39210, and wrong for EURUSD:
   * a whole day of that pair can live inside one hundredth, so every
   * axis label, every stop and every entry printed the same 1.08 and
   * the chart may as well not have had a price scale.
   *
   * Reported as exactly that - the narrow instruments want four
   * decimals, the wide ones two. It is the price that decides, not a
   * list of symbol names, so an instrument nobody here has heard of
   * is handled on the day it is added:
   *
   *     2338.40   >= 100   two       gold, indices, crypto
   *       27.420  >= 10    three     silver
   *        1.0865  < 10    four      FX
   *
   * The broker's own digit count is better than this where the desk
   * has it - that is what AurionPrice.dpFor uses it for - and this is
   * the answer for everywhere it does not, including a chart drawn
   * before the first snapshot has landed.
   */
  static dpForPrice(p) {
    const n = Math.abs(Number(p));
    if (!Number.isFinite(n) || n <= 0) return CandleChart.PRICE_DP;
    if (n >= 100) return 2;
    if (n >= 10) return 3;
    return 4;
  }

  /** Hold it inside the floor and the ceiling. */
  static clampDp(d) {
    const n = Math.round(Number(d));
    if (!Number.isFinite(n)) return CandleChart.PRICE_DP;
    return Math.min(CandleChart.PRICE_DP_MAX, Math.max(CandleChart.PRICE_DP_MIN, n));
  }

  /* How near the pointer has to be to grab a stop or a target. A finger
     covers far more than a mouse and cannot see what it is covering. */
  static LEVEL_GRAB = 5;
  static LEVEL_GRAB_TOUCH = 12;

  /* 1, 2, 5 x a power of ten - the step sizes a reader expects to see on
     an axis. The price window is snapped to the same ladder the axis
     labels use, so the remembered frame always lands on round numbers. */
  static niceStep(raw) {
    if (!(raw > 0) || !Number.isFinite(raw)) return 1;
    const e = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
  }

  constructor(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.opts = opts || {};
    this.bars = [];

    /* ---- replay --------------------------------------------------------
     *
     * Manual backtesting: the trader picks a window of history, the
     * chart is cut back to its first bar, and they step it forward one
     * candle at a time and trade their own way through it. Asked for in
     * those words - "pick from when to when, go into replay mode, and
     * practise a manual backtest in my own style".
     *
     * The clip lives HERE rather than in the desk, and that is the
     * whole design decision. The desk feeds this chart from five
     * places - the warm cache, the history fetch, the backfill merge,
     * the socket's live candle and the forming-bar tick - and a clip
     * applied at each of them is five places for a bar from the future
     * to leak in. One of those leaks is all it takes: a replay whose
     * next candle is already visible is not a replay.
     *
     * So the engine keeps the whole series privately and publishes a
     * prefix of it. `bars` is still "what is on the chart", every
     * painter, hit-test and indicator reads it unchanged, and they
     * cannot see the future because for them it does not exist.
     */
    this.replay = null;      // {from, to, at} once a replay is running
    this._all = null;        // the full series while it is clipped

    /* ---- what is shown ------------------------------------------------ */
    this.type = "candles";
    this.grid = true;
    this.crosshair = "cross";      // cross | dot | none
    this.tool = "cursor";
    this.magnet = "off";           // off | weak | strong
    this.snapTime = true;
    this.indicators = [];
    this.drawings = [];
    this.selected = null;

    /* ---- the view ------------------------------------------------------ */
    this.offset = 0;               // bars scrolled back from the newest
    this.timeMark = 0;             // an instant to point at, 0 for none
    this.span = 120;               // bars across the plot
    this.rightPad = 0;             // empty bars kept to the right of the last
    /* Breathing room between the newest candle and the price column.
       Off by default; the chart header turns it on. */
    this.headGap = false;
    this.scale = { auto: true, log: false, percent: false, invert: false, lock: false, mn: null, mx: null };

    /* ---- transient ----------------------------------------------------- */
    this.hover = null;
    this.drag = null;
    this.draft = null;
    this.tick = null;
    /* Set by the desk from the broker's digit count; null means work
       it out from the prices being drawn. See fmtPrice. */
    this._priceDp = null;
    this.levels = [];
    /* Resting orders the robot has planted but that have not filled. A
       position is a trade; one of these is a decision waiting for price,
       and until it was drawn there was no way to see the robot had made
       one. */
    this.orders = [];
    this.pending = { sl: 0, tp: 0 };
    this.dragLevel = null;
    this.signals = [];
    /* What the armed strategies see on the candle that has not closed
       yet. Held apart from `signals` on purpose: those are findings on
       finished bars and they do not change, these are a reading of a
       bar that is still moving and they may be gone in a second. */
    this.liveSignals = [];
    this.signalCoverage = null;
    this._sigHits = [];
    this._sigHover = null;
    this._pinned = null;
    this.showSignals = true;
    this._moved = false;
    this._space = false;

    /* ---- history ------------------------------------------------------- */
    this.past = [];
    this.future = [];

    this.key = this.opts.key || "";
    this.analyze = Boolean(this.opts.analyze);
    if (this.key) {
      this.drawings = CandleChart.keepOneProfile(
        CandleChart.load(this.key).map((d) => this.hydrate(d)));
      this.restoreState();
    }

    /* A resize is answered on the next frame, never inside the callback.
       draw() resizes the canvas backing store, and a canvas that changes
       size while the observer is still delivering is exactly what makes the
       browser report "ResizeObserver loop completed with undelivered
       notifications" - a benign warning, but one the desk's boot trap was
       catching and turning into a fatal-looking error box. */
    this.ro = new ResizeObserver(() => this.scheduleDraw());
    this.ro.observe(canvas.parentElement || canvas);
    /* ---- input ---------------------------------------------------------
       Pointer events only. This canvas used to listen for pointerdown AND
       touchstart, and a touchscreen fires both for the same finger: a
       two-finger pinch ran the zoom from the touch handler while a pan
       drag, started by the first finger's pointerdown, was still live
       underneath it. The chart zoomed and slid at once and neither
       gesture felt like it was being obeyed.

       One stream, one source of truth. Pointer events already report
       touch, pen and mouse, and `touch-action:none` on the canvas means
       the browser hands us every gesture instead of scrolling the page.
       Multi-finger work is done by tracking the live pointers in a map,
       which is also the only way to know a second finger has arrived. */
    canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerup", (e) => this.onUp(e));
    // A cancelled pointer is not an "up": the browser took the gesture
    // away (a system edge-swipe, a call arriving, the finger sliding off
    // a captured surface). Without this the drag it started would never
    // end, and the chart would follow the pointer around for ever after.
    canvas.addEventListener("pointercancel", (e) => this.onCancel(e));
    canvas.addEventListener("lostpointercapture", (e) => this.onCancel(e));
    canvas.addEventListener("pointerleave", (e) => {
      if (this.pointers && this.pointers.size) return; // mid-gesture, not a real leave
      /* A finger "leaves" the canvas every time it lifts, which would
         wipe the card in the same frame the tap just opened it. Touch
         dismisses by tapping somewhere else instead. */
      if (this.isTouch(e) || this._sigTapped) { this.hover = null; this.draw(); return; }
      this.hover = null; this._sigHover = null; this.draw();
    });
    canvas.addEventListener("contextmenu", (e) => this.onContext(e));
    canvas.addEventListener("dblclick", (e) => this.onDouble(e));
  }

  /* ======================================================== persistence == */

  static load(key) {
    try { return JSON.parse(localStorage.getItem("aurion.draw." + key) || "[]") || []; }
    catch { return []; }
  }

  /**
   * At most one volume profile in a list of drawings, the newest kept.
   *
   * A chart saved under the old tool can hold several - one per
   * session model, or simply several from before the rule existed -
   * and restoring it would put the reported thicket straight back on
   * screen. Everything else is passed through untouched and in order.
   */
  static keepOneProfile(list) {
    const arr = Array.isArray(list) ? list : [];
    const seen = new Set();
    const out = [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const d = arr[i];
      if (d && isVolumeProfile(d.kind)) {
        /* One of each kind kept - the newest - rather than one
           profile in all: see addObject. */
        if (seen.has(d.kind)) continue;
        seen.add(d.kind);
      }
      out.unshift(d);
    }
    return out;
  }

  /** Older drawings predate ids and style fields; fill them in on the way in. */
  hydrate(d) {
    /* The five automatic volume profiles became one hand-drawn one.
       A chart saved before that holds kinds nothing can paint any
       more, and silently dropping a trader's drawings is worse than
       the fault that prompted the change - so each becomes the
       profile it was approximating, with its second anchor filled in
       at paint time from the newest bar when it never had one. */
    if (d && VP_LEGACY[d.kind]) d = { ...d, kind: VP_LEGACY[d.kind] };
    return Object.assign({
      id: shapeId(),
      width: 1.4,
      style: "solid",
      opacity: 1,
      fill: true,
      visible: true,
      locked: false,
      name: "",
    }, d);
  }

  persist() {
    if (!this.key) return;
    try {
      localStorage.setItem("aurion.draw." + this.key, JSON.stringify(this.drawings.slice(-400)));
    } catch { /* private mode must never break the chart */ }
  }

  /* ── where the chart was left ──────────────────────────────────────
   *
   * Reported as: "when I move between pages the charts jump - they
   * take a long time to load and they should stay where they were".
   * Half of that is the desk painting from what it already holds
   * (see bindChartDesk); this is the other half. A remount used to
   * rebuild the chart at the default zoom parked at the live edge, so
   * a trader who had scrolled back to last Tuesday and zoomed in came
   * back to a different picture of the same instrument.
   *
   * Kept apart from saveState() because it changes on every pan and
   * every wheel click, and the workspace blob does not: writing the
   * indicator list to localStorage on each frame of a drag is how a
   * chart starts to stutter. Hence a trailing throttle, and its own
   * key.
   *
   * The zoom and the place are remembered on different terms. How far
   * in you are zoomed is a preference and keeps indefinitely. WHERE
   * you are is a place in time, and `offset` counts bars back from
   * the newest bar - so a day later the same number points somewhere
   * else entirely. A stale position is therefore dropped and the
   * chart opens at the live edge, which is what someone returning
   * after a night away expects to see.
   */
  saveView() {
    if (!this.key) return;
    clearTimeout(this._viewT);
    this._viewT = setTimeout(() => {
      try {
        localStorage.setItem("aurion.chartview." + this.key, JSON.stringify({
          span: Math.round(this.span),
          offset: Math.round(this.offset),
          at: Date.now(),
        }));
      } catch { /* private mode must never break the chart */ }
    }, 400);
  }

  /** How long a scroll position stays meaningful: six hours. */
  static get VIEW_TTL() { return 6 * 60 * 60 * 1000; }

  loadView() {
    if (!this.key) return null;
    let v = null;
    try { v = JSON.parse(localStorage.getItem("aurion.chartview." + this.key) || "null"); } catch { v = null; }
    if (!v || typeof v !== "object") return null;
    const span = Math.round(Number(v.span) || 0);
    if (!(span >= 8)) return null;
    const fresh = Number(v.at) > 0 && (Date.now() - Number(v.at)) < CandleChart.VIEW_TTL;
    return { span, offset: fresh ? Math.max(0, Math.round(Number(v.offset) || 0)) : 0 };
  }

  /** Whether the first fill of this chart has a remembered window to
      open on. The desk asks before imposing a default span. */
  hasStoredView() { return Boolean(this._wantView); }

  /** The workspace: chart type, indicators, scale. Kept apart from drawings
      so clearing the chart does not throw the trader's indicators away. */
  saveState() {
    if (!this.key) return;
    try {
      localStorage.setItem("aurion.chart." + this.key, JSON.stringify({
        type: this.type,
        indicators: this.indicators.map((i) => ({ id: i.id, type: i.type, params: i.params, visible: i.visible, color: i.color })),
        scale: { log: this.scale.log, percent: this.scale.percent, invert: this.scale.invert, auto: this.scale.auto },
        grid: this.grid,
        crosshair: this.crosshair,
        magnet: this.magnet,
        headGap: this.headGap,
      }));
    } catch { /* not fatal */ }
  }

  restoreState() {
    // Applied on the first setBars, because a window is measured in
    // bars and there are none yet.
    this._wantView = this.loadView();
    let st = null;
    try { st = JSON.parse(localStorage.getItem("aurion.chart." + this.key) || "null"); } catch { st = null; }
    if (!st || typeof st !== "object") return;
    if (st.type) this.type = st.type;
    if (typeof st.grid === "boolean") this.grid = st.grid;
    if (st.crosshair) this.crosshair = st.crosshair;
    if (st.magnet) this.magnet = st.magnet;
    if (typeof st.headGap === "boolean") this.headGap = st.headGap;
    if (st.scale) Object.assign(this.scale, st.scale, { mn: null, mx: null });
    if (Array.isArray(st.indicators)) {
      this.indicators = st.indicators
        .filter((i) => i && this.indicatorDef(i.type))
        .map((i) => ({
          id: i.id || shapeId(),
          type: i.type,
          params: Object.assign({}, this.indicatorDef(i.type).params, i.params || {}),
          visible: i.visible !== false,
          color: i.color || "",
        }));
    }
  }

  /* ============================================================ history == */

  /**
   * Undo is a snapshot stack rather than a list of inverse operations.
   *
   * A drawing is small and there are never many of them, so the honest,
   * unbreakable version costs a few kilobytes: every mutation pushes the
   * state that preceded it. Inverse operations would be cheaper and would
   * eventually get one of the fifty shape kinds wrong.
   */
  snapshot() {
    try {
      this.past.push(JSON.stringify(this.drawings));
      if (this.past.length > 80) this.past.shift();
      this.future.length = 0;
    } catch { /* a snapshot that cannot be taken must not block the edit */ }
  }

  restore(json) {
    try {
      const next = JSON.parse(json);
      this.drawings = Array.isArray(next)
        ? CandleChart.keepOneProfile(next.map((d) => this.hydrate(d)))
        : [];
      const keep = this.selected && this.drawings.find((d) => d.id === this.selected.id);
      this.selected = keep || null;
      this.persist();
      this.draw();
      this.changed();
    } catch { /* corrupt history entry: leave the chart as it is */ }
  }

  undo() {
    if (!this.past.length) return false;
    this.future.push(JSON.stringify(this.drawings));
    this.restore(this.past.pop());
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    this.past.push(JSON.stringify(this.drawings));
    this.restore(this.future.pop());
    return true;
  }

  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }

  /** Tell the interface that the object list or selection moved. */
  /** Reported on every scroll, separately from changed(), because the
      answer to "is there more history behind this?" costs a request and
      must not be asked on every style tweak. */
  scrolled() {
    this.saveView();
    if (typeof this.opts.onScroll === "function") {
      try { this.opts.onScroll(this); } catch { /* the chart is still fine */ }
    }
  }

  changed() {
    // Zoom, pan, fit, showSpan and the date jump all end here, which
    // makes it the one place the window can be remembered from.
    this.saveView();
    if (typeof this.opts.onChange === "function") {
      try { this.opts.onChange(this); } catch { /* the chart is still fine */ }
    }
  }

  /* ========================================================= the objects == */

  addObject(obj) {
    this.snapshot();
    const d = this.hydrate(obj);
    /* One volume profile at a time, by rule.
     *
     * Asked for in exactly those words - "no more than one should
     * appear" - and it is the right rule for this drawing rather than
     * a restriction: a profile is a measurement of one chosen range,
     * two of them overlap into an unreadable mess of combs, and the
     * way to compare ranges is to move the one you have. Drawing a
     * new one replaces the old one, which is also what the trader
     * means when they draw a second.
     *
     * Enforced here rather than in the tool, so it holds for a
     * profile arriving from a restored chart or a pasted drawing too. */
    /* One of EACH kind, rather than one in total: a visible-range
       profile and the hand-drawn range being compared is the normal
       way to read them, and they do not overlap. Two of the same
       kind still do, and still replace each other. */
    if (isVolumeProfile(d.kind)) {
      this.drawings = this.drawings.filter((o) => o.kind !== d.kind);
    }
    this.drawings.push(d);
    this.persist();
    this.draw();
    this.changed();
    return d;
  }

  getObject(id) { return this.drawings.find((d) => d.id === id) || null; }

  updateObject(id, patch, opts) {
    const d = this.getObject(id);
    if (!d) return null;
    if (!(opts && opts.quiet)) this.snapshot();
    Object.assign(d, patch || {});
    this.persist();
    this.draw();
    if (!(opts && opts.quiet)) this.changed();
    return d;
  }

  /**
   * Remove a drawing.
   *
   * Takes the id or the object itself. Matching on the object matters: not
   * every shape carries an id (ones built in-memory and never persisted do
   * not), and `d.id === undefined` would happily match the first such shape
   * in the list rather than the one actually being deleted.
   */
  removeObject(id) {
    const at = (id && typeof id === "object")
      ? this.drawings.indexOf(id)
      : (id === undefined || id === null ? -1 : this.drawings.findIndex((d) => d.id === id));
    if (at < 0) return false;
    this.snapshot();
    const [gone] = this.drawings.splice(at, 1);
    if (this.selected === gone) this.selected = null;
    this.persist();
    this.draw();
    this.changed();
    return true;
  }

  eachObject(fn) {
    this.snapshot();
    this.drawings.forEach(fn);
    this.persist();
    this.draw();
    this.changed();
  }

  /**
   * Point this chart at another saved sheet of drawings.
   *
   * A companion pane is one long-lived chart that is re-pointed at a
   * new instrument whenever its header changes, so its storage key
   * has to move with it. Reported: a drawing made on the chart the
   * desk was entered from is still there afterwards, and one made on
   * any other pane is gone - panes were built with no key at all, so
   * nothing they drew was ever written down.
   *
   * The undo history goes with the old sheet. Undoing a line drawn on
   * a market this chart is no longer showing would put that line on
   * top of a different instrument.
   */
  useKey(key) {
    const k = String(key || "");
    if (k === this.key) return;
    this.key = k;
    this.selected = null;
    this.past = [];
    this.future = [];
    this.drawings = k
      ? CandleChart.keepOneProfile(CandleChart.load(k).map((d) => this.hydrate(d)))
      : [];
    this.draw();
    this.changed();
  }

  clearDrawings() {
    if (!this.drawings.length) return;
    this.snapshot();
    this.drawings = [];
    this.selected = null;
    this.persist();
    this.draw();
    this.changed();
  }

  select(shape) {
    this.selected = shape || null;
    this.draw();
    this.changed();
  }

  selectById(id) {
    this.select(this.getObject(id));
  }

  deleteSelected() {
    if (!this.selected) return false;
    // By reference, not by id - the selection is the shape, and it may not
    // have an id yet.
    return this.removeObject(this.selected);
  }

  /* ========================================================== indicators == */

  indicatorDef(type) {
    const lib = (typeof window !== "undefined" && window.AurionSeries) || null;
    return (lib && lib.INDICATOR_BY_ID[type]) || null;
  }

  addIndicator(type, params) {
    const def = this.indicatorDef(type);
    if (!def) return null;
    const ind = {
      id: shapeId(),
      type,
      params: Object.assign({}, def.params, params || {}),
      visible: true,
      color: "",
    };
    this.indicators.push(ind);
    this.saveState();
    this.draw();
    this.changed();
    return ind;
  }

  updateIndicator(id, patch) {
    const ind = this.indicators.find((i) => i.id === id);
    if (!ind) return null;
    if (patch && patch.params) {
      ind.params = Object.assign({}, ind.params, patch.params);
      delete patch.params;
    }
    Object.assign(ind, patch || {});
    this.saveState();
    this.draw();
    this.changed();
    return ind;
  }

  removeIndicator(id) {
    const at = this.indicators.findIndex((i) => i.id === id);
    if (at < 0) return false;
    this.indicators.splice(at, 1);
    this.saveState();
    this.draw();
    this.changed();
    return true;
  }

  /* =============================================================== state == */

  setTool(tool) {
    this.tool = tool || "cursor";
    this.draft = null;
    this.canvas.style.cursor = this.cursorFor();
    this.draw();
  }

  /**
   * Is the pointer on a stop or a target?
   *
   * Only ever on the cursor tool: while a drawing tool is armed the
   * trader is placing a shape, and grabbing a broker level instead
   * would be a very expensive surprise.
   */
  levelAt(x, y) {
    if (this.tool !== "cursor") return null;
    const L = this._L;
    if (!L || x < L.plotL || x > L.plotR) return null;
    const reach = this._pointerType === "touch"
      ? CandleChart.LEVEL_GRAB_TOUCH : CandleChart.LEVEL_GRAB;
    let best = null;
    for (const z of this._lvlZones || []) {
      const d = Math.abs(y - z.y);
      if (d <= reach && (!best || d < best.d)) best = { z, d };
    }
    return best ? best.z : null;
  }

  beginLevelDrag(zone, price) {
    this._lvlDrag = { ticket: zone.ticket, kind: zone.kind, symbol: zone.symbol,
      from: zone.price, price, type: zone.type, open: zone.open };
    this.canvas.style.cursor = "ns-resize";
    this.draw();
  }

  moveLevelDrag(price) {
    if (!this._lvlDrag) return;
    this._lvlDrag.price = price;
    this.draw();
  }

  /**
   * Let go.
   *
   * The chart does not send the order itself - it reports the intent and
   * the desk decides, because changing a live stop is real money and the
   * confirmation, the wording and the failure handling belong with every
   * other order path rather than in the renderer. The line snaps back to
   * where it was until the broker says otherwise; showing it at the new
   * price before the fill would be inventing a state.
   */
  endLevelDrag(commit) {
    const d = this._lvlDrag;
    this._lvlDrag = null;
    this.canvas.style.cursor = this.cursorFor();
    this.draw();
    if (!d || !commit) return;
    if (!(d.price > 0) || d.price === d.from) return;
    if (typeof this.opts.onLevelMove === "function") {
      try { this.opts.onLevelMove({ ...d }); } catch { /* the chart is still fine */ }
    }
  }

  cursorFor() {
    if (this.tool === "cursor") return "default";
    if (this.tool === "pan") return "grab";
    if (this.tool === "eraser") return "cell";
    return "crosshair";
  }

  setCrosshair(mode) { this.crosshair = mode || "cross"; this.saveState(); this.draw(); }
  setGrid(on) { this.grid = Boolean(on); this.saveState(); this.draw(); }
  setMagnet(mode) {
    // The old interface had a magnet switch; a switch cannot say how strong.
    if (mode === true) mode = "weak";
    if (mode === false) mode = "off";
    this.magnet = mode || "off";
    this.saveState();
  }
  setSnapTime(on) { this.snapTime = Boolean(on); }

  setType(type) {
    const lib = (typeof window !== "undefined" && window.AurionSeries) || null;
    if (lib && !lib.SERIES_TYPES.some((t) => t.id === type)) return this.type;
    this.type = type;
    this._series = null;
    this._timeIdx = null;
    this.saveState();
    this.draw();
    return type;
  }


  setLevels(positions) {
    this.levels = Array.isArray(positions) ? positions.filter(Boolean) : [];
    this.draw();
  }

  /** The robot's planted entry points: resting orders, not open trades. */
  setOrders(orders) {
    this.orders = Array.isArray(orders) ? orders.filter(Boolean) : [];
    this.draw();
  }

  /**
   * The ticket being written, before it is sent.
   *
   * `entry` is the resting price of a limit or a stop. It is drawn as
   * soon as there is a number in the field, not after the order comes
   * back from the broker: the whole point of a resting order is where
   * it rests, and typing a price with nothing appearing on the chart
   * gives the trader no way to see that it is where they meant.
   */
  setPending(p) {
    p = p || {};
    this.pending = {
      sl: Number(p.sl || 0) || 0,
      tp: Number(p.tp || 0) || 0,
      entry: Number(p.entry || 0) || 0,
      kind: String(p.kind || ""),
      side: String(p.side || ""),
    };
    this.draw();
  }

  setSignals(signals, show) {
    this.signals = Array.isArray(signals) ? signals : [];
    this._sigHover = null;
    if (typeof show === "boolean") this.showSignals = show;
    this.draw();
  }

  /**
   * The setups the engine can see on the bar that is still forming.
   *
   * Reported as "it should signal as the chart moves, not only on
   * finished candles". The confirmed marks are a replay over closed
   * bars, so on M15 a setup born at 10:00:30 stayed invisible until
   * 10:15 - a quarter of an hour of the one thing the trader is
   * sitting there for.
   *
   * These are drawn hollow and dashed, and they are drawn ONLY on the
   * newest bar: see paintLiveSignals. That rule is what makes them
   * self-clearing. The moment a new candle opens, yesterday's
   * provisional arrow stops being painted without anyone having to
   * send a message saying so - and if the engine goes quiet, the
   * chart cannot be left showing a setup that expired ten bars ago.
   */
  setLiveSignals(signals) {
    this.liveSignals = Array.isArray(signals) ? signals : [];
    this.draw();
  }

  /**
   * Where a bar of this time sits in THIS chart's history.
   *
   * Reported: "signals are not shown on the newer candles - I have
   * never seen one on the last candles". The marks were there; they
   * were being drawn in the wrong place, which on a chart means on
   * candles from another week.
   *
   * The engine analyses the window it was asked for and numbers the
   * marks from the start of THAT array. The desk numbers its bars
   * from the start of ITS OWN array, which is a different array the
   * moment the trader drags older history in, or the engine's cache
   * reaches back further than the window the desk asked for. Taking
   * the engine's index as a position on this chart therefore slid
   * every mark left by the difference - off the recent candles
   * entirely, which is exactly what was being seen.
   *
   * A bar's time is the same fact on both sides, so that is what is
   * matched on. The index survives only as a fallback for a mark too
   * old to carry one.
   */
  barIndexOfTime(time) {
    const key = barTime(time);
    if (!key) return -1;
    if (!this._timeIdx || this._timeIdxLen !== this.bars.length) {
      const map = new Map();
      for (let i = 0; i < this.bars.length; i += 1) {
        const t = barTime(this.bars[i].time || this.bars[i].ts);
        if (t) map.set(t, i);
      }
      this._timeIdx = map;
      this._timeIdxLen = this.bars.length;
    }
    const at = this._timeIdx.get(key);
    return at === undefined ? -1 : at;
  }

  /**
   * The bar a moment falls INSIDE, not the bar that starts on it.
   *
   * barIndexOfTime is an exact match, which is right for anything
   * that was stamped with a bar's own opening time. A signal need
   * not be: an entry found at 10:37 on a 15-minute chart belongs to
   * the candle that opened at 10:30, and asking for 10:37 exactly
   * matches nothing at all. Those marks were therefore dropped -
   * silently, by a `continue` - and the ones that survived were the
   * ones already stamped on a boundary. That is both halves of what
   * was reported: marks that sit at the wrong place along a candle,
   * and today's candles showing none at all, today's being exactly
   * the ones timed by the clock rather than by the replay.
   *
   * So: the last bar that opened at or before this moment. Bars are
   * held in time order, so this is a binary search rather than a
   * scan - it runs for every mark on every repaint.
   *
   * A moment before the first bar belongs to no candle on this
   * chart and is refused; one after the last bar belongs to the bar
   * in progress, which is the live edge and is where a forming mark
   * should sit.
   */
  barIndexCovering(time) {
    const key = barTime(time);
    if (!key) return -1;
    const exact = this.barIndexOfTime(key);
    if (exact >= 0) return exact;
    const bars = this.bars || [];
    if (!bars.length) return -1;
    const timeAt = (i) => barTime(bars[i].time || bars[i].ts);
    if (key < timeAt(0)) return -1;
    let lo = 0, hi = bars.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timeAt(mid) <= key) { found = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return found;
  }

  /**
   * How much of the history the engine has marked so far.
   *
   * The marks are strategies replayed bar by bar, which takes real
   * time over six months of history, so the engine works backwards
   * through the chart in slabs. Without this the trader cannot tell
   * "no setups here" from "not looked at yet", and the first reading
   * is the dangerous one: it says the robot sat out a whole season.
   */
  setSignalCoverage(cov) {
    this.signalCoverage = cov && Number.isFinite(Number(cov.from)) ? cov : null;
    this.draw();
  }

  /**
   * Which candles have been analysed, which have not, and which are
   * being worked on right now.
   *
   * Reported: "that analysis square is half the screen with 'still
   * analysing' written in it, and then the signals are shown OUTSIDE
   * the square - show exactly which candles it is running on."
   *
   * The square was the UNANALYSED stretch and the label said
   * "analysing", so it read as a claim about itself: this part is
   * being worked on. It was the opposite - that part had not been
   * looked at yet, and the marks outside it were the finished work.
   * One mislabelled rectangle, and the picture said the reverse of
   * what was true.
   *
   * Now there are two regions and they say what they are. The pale
   * wash is the stretch nobody has analysed yet, labelled as such.
   * The slab the engine is working through is outlined in its own
   * colour with its own label, so "which candles is it on" has an
   * answer that can be pointed at. And the boundary between analysed
   * and not is drawn whether or not any setups have been found -
   * before, a chart with no marks yet showed no boundary at all, so
   * the emptiest chart, which is the one most likely to be misread,
   * was the one that explained itself least.
   */
  paintSignalCoverage(L) {
    const cov = this.signalCoverage;
    if (!cov || cov.complete || !this.showSignals) return;
    const ctx = this.ctx;
    const T = chartTheme();
    const lastIdx = Math.max(0, L.rows.length - 1);
    /* Boundaries by TIME where the engine named one. Its indices
       count from the start of the window it analysed, so using them
       directly drew the "not analysed yet" edge on the wrong
       candles - the same fault as the marks themselves. */
    const at = (time, fallback) => {
      const found = this.barIndexOfTime(time);
      return found >= 0 ? found : Number(fallback);
    };
    // An index in the whole history, as an x on this view.
    const xAt = (i) => {
      const rel = Math.max(0, Math.min(lastIdx, i - L.start));
      return Math.min(L.plotR, Math.max(L.plotL, L.xOf(rel)));
    };

    const label = (text, x, align) => {
      ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
      const w = ctx.measureText(text).width;
      if (w + 16 > Math.abs(L.plotR - L.plotL)) return;
      ctx.globalAlpha = 0.8;
      ctx.textAlign = align;
      ctx.textBaseline = "top";
      ctx.fillText(text, x, L.plotT + 6);
      ctx.globalAlpha = 1;
    };

    ctx.save();

    /* The stretch nobody has looked at yet. A wash, not a curtain:
       the candles underneath are real history and must stay
       readable - the only thing being said is that no strategy has
       been asked about them. */
    const from = at(cov.fromTime, cov.from);
    const edge = from - L.start;
    if (edge > 0) {
      const x = xAt(from);
      if (x > L.plotL + 1) {
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = T.muted;
        ctx.fillRect(L.plotL, L.plotT, x - L.plotL, L.plotB - L.plotT);
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = T.muted;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, L.plotT);
        ctx.lineTo(x + 0.5, L.plotB);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = T.muted;
        if (x - L.plotL > 60) {
          label(this.i18n("chart.signals_unanalysed", "Not analysed yet"), x - 8, "right");
        }
      }
    }

    /* The slab being worked through on this pass. Only while the desk
       says a request is actually in the air - an outline that stays
       up between passes claims work is happening when nothing is. */
    const nf = at(cov.nextFromTime, cov.nextFrom);
    /* next_to is exclusive and next_to_time names the LAST bar in the
       slab, so the bound is one past the bar that time resolves to. */
    const ntAt = this.barIndexOfTime(cov.nextToTime);
    const nt = ntAt >= 0 ? ntAt + 1 : Number(cov.nextTo);
    if (cov.busy && Number.isFinite(nf) && Number.isFinite(nt) && nt > nf
        && nt > L.start && nf < L.start + L.rows.length) {
      const x0 = xAt(nf);
      const x1 = xAt(nt);
      if (x1 - x0 >= 2) {
        ctx.globalAlpha = 0.13;
        ctx.fillStyle = T.violet || T.muted;
        ctx.fillRect(x0, L.plotT, x1 - x0, L.plotB - L.plotT);
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = T.violet || T.muted;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 3]);
        ctx.beginPath();
        ctx.rect(x0 + 0.5, L.plotT + 0.5, Math.max(2, x1 - x0 - 1), L.plotB - L.plotT - 1);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.fillStyle = T.violet || T.muted;
        const n = Math.max(0, Math.round(nt - nf));
        label(this.i18n("chart.signals_doing_now", "Analysing these {n} candles")
          .replace("{n}", String(n)), (x0 + x1) / 2, "center");
      }
    }

    ctx.restore();
  }

  /* ======================================================= replay ======
   *
   * Four calls, and between them they are the whole feature: start,
   * step, jump, stop.
   */

  /**
   * Enter replay over a window of the history already loaded.
   *
   * `from` and `to` are bar stamps - whatever spelling the series
   * uses; they go through barTime like everything else. The chart
   * opens on the FIRST bar of the window and nothing after it exists
   * until the trader steps forward.
   *
   * Returns the number of bars in the window, or 0 when the window
   * holds none - which is a real answer and not a failure: a trader
   * who picks a fortnight the terminal has no history for should be
   * told that, not dropped into an empty replay.
   */
  startReplay(from, to) {
    const all = this._all || this.bars || [];
    const f = barTime(from), t = barTime(to);
    const inside = all.filter((b) => {
      const x = barTime(b.time || b.ts);
      if (!x) return false;
      if (f && x < f) return false;
      if (t && x > t) return false;
      return true;
    });
    if (!inside.length) return 0;
    this._all = all;
    this.replay = { from: f, to: t, at: 0, total: inside.length, window: inside };
    /* The live price line belongs to now, and now is not where the
       trader is standing. Leaving it on draws today's bid across a
       chart of last March. */
    this.tick = null;
    this._applyReplay();
    /* The zoom the trader was already on is kept.
       It used to be re-derived from this.bars.length, which during a
       replay is ONE - the first candle of the window - so the frame
       collapsed to its 30-bar floor and the opening candle was drawn
       enormous. Bar width now comes from the span rather than from the
       count (see layout), so the honest thing is to leave the span
       alone: the trader entered replay looking at a chart at a zoom
       they chose, and the candles should be that size when the replay
       starts and that size when it finishes. */
    this.offset = 0;
    this.span = Math.max(8, Math.min(240, Math.round(this.span) || 120));
    this.clampOffset();
    this.draw();
    return inside.length;
  }

  /**
   * Move the replay by `n` candles. Negative rewinds.
   *
   * Rewinding is not a luxury here. The whole point of a manual
   * backtest is to make a decision and find out what it was worth,
   * and the second half of that is being able to go back and look at
   * the bar you made it on.
   */
  stepReplay(n) {
    if (!this.replay) return 0;
    const total = this.replay.total || 0;
    const next = Math.max(0, Math.min(total - 1, (this.replay.at || 0) + Number(n || 0)));
    if (next === this.replay.at) return this.replay.at;
    this.replay.at = next;
    this._applyReplay();
    /* Follow the head. Stepping forward off the right-hand edge of
       the frame and having the new candle appear outside the view is
       the one thing that would make this unusable. */
    this.offset = 0;
    this.clampOffset();
    this.draw();
    return this.replay.at;
  }

  /** Jump to an absolute position in the window. */
  seekReplay(i) {
    if (!this.replay) return 0;
    return this.stepReplay(Number(i || 0) - (this.replay.at || 0));
  }

  /**
   * Leave replay and give the chart its whole series back.
   *
   * Everything that arrived while the replay was running is already
   * in `_all` - the live feed was never interrupted, only hidden - so
   * this is a restore and not a refetch.
   */
  stopReplay() {
    if (!this.replay) return false;
    const all = this._all || this.bars;
    this.replay = null;
    this._all = null;
    this.setBars(all);
    return true;
  }

  /** Where the replay has got to: for the panel that drives it. */
  replayState() {
    if (!this.replay) return null;
    const r = this.replay;
    const bar = r.window[r.at] || null;
    return {
      at: r.at, total: r.total,
      from: r.from, to: r.to,
      time: bar ? (bar.time || bar.ts || "") : "",
      done: r.at >= r.total - 1,
    };
  }

  /** Publish the prefix of the window the replay has reached. */
  _applyReplay() {
    const r = this.replay;
    if (!r) return;
    this.bars = r.window.slice(0, (r.at || 0) + 1);
    this._series = null;
    this._timeIdx = null;
    this._rev = (this._rev || 0) + 1;
  }

  setLastBar(b) {
    if (!b) return;
    /* A live candle while a replay is running. It is kept - the feed
       does not stop because the trader is practising, and it must be
       there when they leave replay - but it is kept OUT of sight, in
       the full series only. Letting it through would paint today's
       candle onto the end of a chart of last March. */
    if (this.replay) {
      const all = this._all || [];
      const t = barTime(b.time || b.ts);
      if (!t) return;
      let at = all.length - 1;
      while (at >= 0 && barTime(all[at].time || all[at].ts) > t) at -= 1;
      if (at >= 0 && barTime(all[at].time || all[at].ts) === t) all[at] = mergeBar(all[at], b);
      else all.splice(at + 1, 0, b);
      this._all = all;
      return;
    }
    if (!this.bars.length) { this.setBars([b]); return; }
    const t = barTime(b.time || b.ts);
    if (!t) return;
    const last = this.bars[this.bars.length - 1];
    const lastT = barTime(last.time || last.ts);
    if (t === lastT) {
      /* Merged, not swapped: see mergeBar. A re-send of the bar the
         chart is already showing may be an older, smaller view of it. */
      this.bars[this.bars.length - 1] = mergeBar(last, b);
    } else if (t > lastT) {
      this.bars.push(b);
    } else {
      /* An older bar, arriving late. Appending it blindly left the
         series out of order, and an out-of-order series is drawn as a
         chart that jumps backwards and forwards - long wicks between
         bars that do not belong next to each other. Replace it where
         it belongs, or put it there. */
      let at = this.bars.length - 1;
      while (at >= 0 && barTime(this.bars[at].time || this.bars[at].ts) > t) at -= 1;
      if (at >= 0 && barTime(this.bars[at].time || this.bars[at].ts) === t) {
        this.bars[at] = mergeBar(this.bars[at], b);
      } else {
        this.bars.splice(at + 1, 0, b);
      }
    }
    this._series = null;
    this._timeIdx = null;
    this._rev = (this._rev || 0) + 1;
    /* Same reason as setTick: the forming bar comes back many times a
       second and only the last version of it in any frame is seen. */
    this.scheduleDraw();
  }

  setBars(bars) {
    /* During a replay the desk still feeds this chart - a history
       backfill lands, the cache is re-read, a symbol's series is
       refreshed. All of it goes into the full series; what is on
       screen stays exactly where the trader left it. */
    if (this.replay) {
      const raw = Array.isArray(bars) ? bars.filter((b) => b && (b.close || b.c)) : [];
      const map = new Map();
      for (const b of (this._all || [])) {
        const t = barTime(b.time || b.ts);
        if (t) map.set(t, b);
      }
      for (const b of raw) {
        const t = barTime(b.time || b.ts);
        if (t) map.set(t, b);
      }
      this._all = sortBarsByTime([...map.values()]);
      return;
    }
    const had = this.bars.length > 0;
    const prevSpan = this.span;
    const prevOff = this.offset;
    const raw = Array.isArray(bars) ? bars.filter((b) => b && (b.close || b.c)) : [];
    /* Keyed on the NORMALISED time, so the same bar under two
       spellings is one bar - see barTime. The bar keeps the time it
       arrived with for everything else; only the key and the sort are
       normalised, which is all that was ever disagreeing. */
    const map = new Map();
    for (const b of raw) {
      const t = barTime(b.time || b.ts);
      if (!t) continue;
      map.set(t, b);
    }
    this.bars = sortBarsByTime([...map.values()]);
    this._series = null;
    this._timeIdx = null;
    this._rev = (this._rev || 0) + 1;
    if (!had && this._wantView) {
      /* Coming back to a chart that was already open once. The window
         it was left on is restored rather than reset - see saveView. */
      const want = this._wantView;
      this._wantView = null;
      const total = this.rows().length || this.bars.length || 0;
      this.span = Math.max(8, Math.min(Math.max(20, total || want.span), want.span));
      this.offset = want.offset;
      this.clampOffset();
    } else if (!had) {
      this.offset = 0;
      this.span = Math.min(this.analyze ? 160 : 120, Math.max(30, this.bars.length || 30));
    } else {
      /* The zoom survives new data. It used to be clamped down to the
         number of bars currently loaded, so a series that arrived in
         growing instalments - a backtest replay feeding its panel a
         longer array every tick - re-zoomed on every one of them: the
         bars started spread apart and closed up as the array grew.
         A shortfall is empty space in the frame now, not a tighter
         frame, so there is nothing left to clamp for. */
      this.span = Math.max(8, prevSpan);
      this.offset = prevOff;
      this.clampOffset();
    }
    this.draw();
  }

  setTick(tick) {
    // Not during a replay: see startReplay. The live bid is a fact
    // about now, and the chart is not showing now.
    if (this.replay) return;
    this.tick = tick;
    /* Coalesced to one paint per animation frame.
     *
     * This painted synchronously, and a tick arrives several times a
     * second per symbol while a full repaint - candles, overlays,
     * marks, HUD - is the most expensive thing the desk does. Two
     * ticks inside one frame meant two full paints of which the
     * first was never seen by anybody: work done purely to be
     * overwritten. scheduleDraw already existed for exactly this and
     * was simply not used on the hottest path in the file.
     *
     * Nothing is dropped: whatever the latest tick says is what the
     * next frame draws. */
    this.scheduleDraw();
  }

  /* ================================================================ data == */

  norm(b) {
    /* `+b.open || +b.o` read a legitimate price of zero as absent
       and fell through to the short spelling, which is usually
       undefined - so the bar came back with NaN, and one NaN in the
       price range makes Math.min return NaN and the whole chart
       blank. Zero is a real number here; "not given" is what the
       fallback is for. */
    const num = (...vals) => {
      for (const v of vals) {
        if (v === undefined || v === null || v === "") continue;
        const n = Number(v);
        if (Number.isFinite(n)) return n;
      }
      return NaN;
    };
    return {
      t: b.time || b.ts || "",
      o: num(b.open, b.o),
      h: num(b.high, b.h),
      l: num(b.low, b.l),
      c: num(b.close, b.c),
      v: num(b.volume, b.v, 0) || 0,
    };
  }

  /** The raw normalised bars, before the chart type has its say. */
  all() { return this.bars.map((b) => this.norm(b)); }

  /**
   * The rows the chart actually plots: the bars after the series transform,
   * memoised because Renko over a thousand bars is not free and the chart
   * repaints on every pointer move.
   */
  rows() {
    /* Keyed on a revision counter, not on the LENGTH of the series.
       Every update that leaves the count alone - the forming bar coming
       back with a new close, a closed bar being re-sent, a late bar
       replacing one already held - used to look identical to the cache,
       so a transforming chart type (Heikin-Ashi, Renko, line break)
       could go on drawing rows computed from bars that had since
       changed. That is bars that no longer agree with the one at the
       head of the chart, which is exactly how it was reported. */
    if (this._series && this._seriesType === this.type && this._seriesRev === (this._rev || 0)) {
      return this._series;
    }
    const lib = (typeof window !== "undefined" && window.AurionSeries) || null;
    const def = lib && lib.SERIES_TYPES.find((t) => t.id === this.type);
    const base = this.all();
    this._series = def && def.transform ? def.transform(base) : base;
    if (!this._series.length) this._series = base;
    this._seriesType = this.type;
    this._seriesLen = this.bars.length;
    this._seriesRev = this._rev || 0;
    return this._series;
  }

  /**
   * The visible window.
   *
   * A negative offset means the chart has been pulled past the newest bar -
   * the empty margin on the right that every terminal lets you scroll into,
   * so the last candle does not have to live jammed against the price axis.
   * That margin is expressed as `rightPad`, which the layout counts as extra
   * cells, and it is the only reason offset is allowed below zero.
   */
  slice() {
    const all = this.rows();
    this.rightPad = Math.max(this.headGapCells(), -this.offset);
    /* How many of the newest bars are genuinely off the right-hand
       edge of the frame.
     *
     * This used to be the offset itself, and that is the bug that was
     * reported: with the head gap on, dragging back by one candle made
     * a candle VANISH instead of sliding it across the gap, and every
     * further bar of drag ate another one until the gap was used up.
     *
     * Both ends were moving at once. The gap shrinks by a cell per bar
     * of scrollback - that is what anchors it to the newest bar - so
     * the newest bar is still inside the frame, one cell further right
     * than it was. Dropping it from the window as well took it off a
     * screen it had not left.
     *
     * Nothing is hidden until the scrollback has crossed the whole gap.
     * After that this is the offset again, less the part of it that the
     * gap already absorbed, and panning is ordinary panning. */
    const hidden = Math.max(0, Math.max(0, this.offset) - this.headGapWant());
    const end = all.length - hidden;
    const start = Math.max(0, end - this.span + this.rightPad);
    return { rows: all.slice(start, end), start, end };
  }

  /**
   * The gap at its full width, in cells, ignoring where the chart is
   * scrolled to. The distance the newest bar can travel to the right
   * before it starts leaving the frame.
   */
  headGapWant() {
    if (!this.headGap) return 0;
    return Math.max(1, Math.round(this.span * CandleChart.HEAD_GAP));
  }

  /**
   * Empty cells the head gap is asking for RIGHT NOW.
   *
   * The gap is anchored to the newest bar rather than to the right-hand
   * edge of the window, which is the whole difference between this and
   * the fixed margin it replaces. Scrolling back by one bar reveals one
   * more real candle into the gap, so by the time the newest candle has
   * left the screen the gap has gone with it and the window is candles
   * all the way across. Pull back one bar, get one bar: nothing jumps.
   */
  headGapCells() {
    return Math.max(0, this.headGapWant() - Math.max(0, this.offset));
  }

  /**
   * As many decimals as this instrument's prices need, two to four.
   *
   * It was a flat two on every instrument. That was asked for once and
   * then reported as wrong for exactly the case it is wrong for: on a
   * sub-10 FX pair a whole session can fit inside one hundredth, so
   * every axis label read the same 1.08 and the scale said nothing.
   * Now the narrow instruments get up to four and the wide ones keep
   * two.
   *
   * The count is per CHART, not per label. Deciding it from each
   * number separately would print 99.995 above 100.00 on the same
   * axis, where the extra digit looks like extra precision rather
   * than a different rule. So it is taken once from the instrument:
   * the desk's setPriceDp if it has told us the broker's digits,
   * otherwise the size of the prices being drawn.
   */
  fmtPrice(p) {
    const n = Number(p);
    if (!Number.isFinite(n)) return "—";
    return n.toFixed(this.priceDp());
  }

  /** The decimal count in force on this chart. */
  priceDp() {
    if (Number.isFinite(this._priceDp)) return this._priceDp;
    /* The last close, not the number being printed: every label on an
       axis has to be the same shape as every other. */
    const bars = this.bars || [];
    const ref = (this.tick && Number(this.tick.bid))
      || (bars.length ? Number(bars[bars.length - 1].c) : 0);
    return CandleChart.dpForPrice(ref);
  }

  /**
   * The desk knows the broker's digit count; tell the chart.
   *
   * Passed null or nothing when the symbol is unknown, which puts the
   * chart back on reading the price itself rather than leaving it on
   * the previous instrument's count - switching from gold to EURUSD
   * must not carry gold's two decimals across.
   */
  setPriceDp(dp) {
    const next = (dp === null || dp === undefined || dp === "")
      ? null : CandleChart.clampDp(dp);
    if (next === this._priceDp) return;
    this._priceDp = next;
    this.draw();
  }

  /* ============================================================== layout == */

  size() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const axisW = w < 420 ? 62 : (this.analyze ? 92 : 78);
    return { w, h, padL: 10, padR: axisW, padT: 14, padB: 26, gapR: 10 };
  }

  /**
   * Everything the painters need, computed once per frame.
   *
   * The price axis is the interesting part. Auto scale fits the visible bars;
   * once the trader drags the axis it is pinned until they ask for auto back.
   * Log and percent are alternative mappings of the same range rather than
   * separate code paths, so every drawing follows the axis it was placed on.
   */
  layout() {
    const { w, h, padL, padR, padT, padB, gapR } = this.size();
    const { rows, start } = this.slice();
    if (!rows.length) return null;

    /* ---- sub-panes ---------------------------------------------------- */
    const subs = this.indicators.filter((i) => {
      const def = this.indicatorDef(i.type);
      return i.visible !== false && def && def.pane === "sub";
    });
    const usable = h - padT - padB;
    let paneShare = 0;
    subs.forEach((i) => { paneShare += (this.indicatorDef(i.type).height || 0.18); });
    paneShare = Math.min(0.62, paneShare);
    const panesH = subs.length ? Math.round(usable * paneShare) : 0;
    const gap = 6;
    const mainB = padT + usable - panesH - (subs.length ? gap : 0);

    /* ---- price range --------------------------------------------------- */
    /* Taken over the bars that can actually be priced, and not over
       any bar that disagrees with the rest of the chart by orders of
       magnitude.

       Straight Math.min over every low had no guard of either kind,
       and both cost the trader the chart. One unparseable bar made
       the range NaN and drew nothing. One bar at another
       instrument's price - 1.07 among candles at 3000 - stretched
       the range from 1 to 3002, so every real candle was crushed
       into a sliver along the top edge and the intruder hung alone
       at the bottom. That is the reported picture exactly.

       The intruder is dealt with upstream now, in the engine and on
       the way in. This is the last line: the chart will not let one
       impossible bar decide what the other thousand look like. The
       band is deliberately enormous - a factor of twenty around the
       median close - because real markets do move violently and
       nothing legitimate comes close to it, while a foreign
       instrument is out by hundreds or thousands of times. */
    const priced = rows.filter((r) => Number.isFinite(r.l) && Number.isFinite(r.h));
    let scaleRows = priced;
    if (priced.length > 4) {
      const closes = priced
        .map((r) => (Number.isFinite(r.c) ? r.c : (r.l + r.h) / 2))
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
      const mid = closes.length ? closes[Math.floor(closes.length / 2)] : 0;
      if (mid > 0) {
        const kept = priced.filter((r) => {
          const lo = Math.min(r.l, r.h), hi = Math.max(r.l, r.h);
          if (!(hi > 0)) return false;
          return hi <= mid * 20 && lo >= mid / 20;
        });
        /* Only if what is left is still the chart. If most bars fail
           this, the median is the odd one out and the bars are fine. */
        if (kept.length >= Math.max(3, Math.floor(priced.length * 0.6))) scaleRows = kept;
      }
    }
    if (!scaleRows.length) scaleRows = priced.length ? priced : rows;
    let mn = Math.min(...scaleRows.map((r) => r.l));
    let mx = Math.max(...scaleRows.map((r) => r.h));
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) {
      /* Nothing on this view can be priced at all. A flat unit range
         keeps the axes, the grid and the crosshair working instead
         of propagating NaN into every coordinate on the canvas. */
      mn = 0; mx = 1;
    }
    for (const lv of this.levels || []) {
      for (const k of ["sl", "tp", "price_open", "price_current"]) {
        const n = Number(lv[k]);
        if (n > 0) { mn = Math.min(mn, n); mx = Math.max(mx, n); }
      }
    }
    // A resting entry sits away from the market by design, so it is the
    // one level most likely to fall outside the visible range. Drawn but
    // off-screen is the same as not drawn.
    for (const od of this.orders || []) {
      for (const k of ["price", "sl", "tp"]) {
        const n = Number(od[k]);
        if (n > 0) { mn = Math.min(mn, n); mx = Math.max(mx, n); }
      }
    }
    for (const ind of this.indicators) {
      const def = this.indicatorDef(ind.type);
      if (!def || def.pane !== "main" || ind.visible === false) continue;
      const out = this.indicatorValues(ind, rows, start);
      for (const plot of def.plots) {
        /* A zone is not a price.
           Reported: switching the sessions indicator on gave the chart
           "a strange height" and the candles stopped looking real. The
           cause is here. A zone plot is an on/off flag per bar - 1 and
           0 - and those two numbers were being folded into the price
           range like any other series, so a chart of gold at 2000 was
           scaled from 0 to 2000 and every candle collapsed into a line
           at the top. A band that says WHEN has no opinion about
           price and must never move the axis. */
        if (plot.kind === "zone") continue;
        for (const v of (out[plot.key] || [])) {
          if (v === null || !Number.isFinite(v)) continue;
          mn = Math.min(mn, v); mx = Math.max(mx, v);
        }
      }
    }
    if (mn === mx) { mn -= 1; mx += 1; }
    const auto = this.scale.auto || this.scale.mn === null;
    if (!auto) { mn = this.scale.mn; mx = this.scale.mx; }
    else {
      const pad = (mx - mn) * 0.06 || 0.5;
      mn -= pad; mx += pad;

      /* The price scale holds still unless it has to move.

         It used to be re-fitted on every single draw, which is correct
         arithmetic and the wrong behaviour: with a live feed the scale
         changed whenever a tick set a new extreme or a new bar pushed
         the old one out of the window, so every price mapped to a
         slightly different row each time. Candles drifting is hard to
         see. A horizontal reference line drifting is not - the stop and
         the target never settled. Measured on a 120-bar window: 5.7px
         when a tick made a new high, another 2.8px when the next candle
         arrived, several times a minute.

         So the fitted window is remembered and reused while the data
         still sits inside it and still fills enough of it to be worth
         looking at. When price genuinely leaves, or the range collapses
         to less than this much of the window - a different instrument,
         a zoom, a quiet session after a violent one - it re-fits once,
         in one visible step, which is a scale change the viewer can
         follow rather than a permanent tremor. */
      const keep = this._fit;
      const span = mx - mn;
      if (keep && mn >= keep.mn && mx <= keep.mx
          && span / ((keep.mx - keep.mn) || 1) >= CandleChart.FIT_FILL) {
        mn = keep.mn; mx = keep.mx;
      } else {
        /* Snap outwards to a round step when re-fitting. A frame fitted
           exactly to the data is discarded by the next tick that
           overshoots it by a fraction of a pip, which is no better than
           not remembering one at all - the first attempt at this did
           exactly that and still drifted 2.8px on a new candle. Rounding
           out to the ladder the axis already uses gives the window slack
           to absorb ordinary movement, and makes the one re-fit that
           does happen land on numbers worth reading. */
        const step = CandleChart.niceStep(span / 6) || span / 6 || 1;
        mn = Math.floor(mn / step) * step;
        mx = Math.ceil(mx / step) * step;
        this._fit = { mn, mx };
      }
    }

    const log = this.scale.log && mn > 0;
    const invert = this.scale.invert;
    const f = log ? Math.log : (x) => x;
    const fi = log ? Math.exp : (x) => x;
    const fmn = f(mn), fmx = f(mx);
    const fspan = (fmx - fmn) || 1;
    const plotH = mainB - padT;

    const plotW = Math.max(20, w - padL - padR - gapR);

    /* A candle's width comes from the ZOOM, not from how many candles
     * happen to exist.
     *
     * It used to be plotW / (rows + rightPad): whatever was loaded was
     * stretched to fill the plot. With a full history that is the same
     * number and nobody noticed. With a short one it is a different
     * chart every frame, and replay is the case that makes it obvious -
     * it starts with one candle, so that candle was drawn a plot wide,
     * and every step forward divided the width again. Reported exactly
     * that way: the candles start huge and shrink as more arrive. The
     * backtest panel has the same engine under it and did the same
     * thing, which is why its bars began far apart and ended fused.
     *
     * Bar width is a property of the zoom level, and a zoom level the
     * trader did not change must not change under them. So the plot is
     * always divided into `span` cells - the number of bars the window
     * is set to show - and a shortfall becomes empty space instead of
     * wider candles.
     *
     * The shortfall goes on the LEFT. The newest bar stays where the
     * newest bar always is, hard against the right-hand margin, so a
     * replay grows leftwards into the empty part of the frame rather
     * than sliding the bar under the crosshair sideways on every step.
     */
    const used = rows.length + this.rightPad;
    const cells = Math.max(1, Math.max(Math.round(this.span) || 0, used));
    const bw = plotW / cells;
    /* Empty cells before the first real bar, and the x they push it to.
       Everything that converts between an x and a bar index goes
       through cellL rather than padL - the two are the same number
       only while the window is full. */
    const lead = Math.max(0, cells - used);
    const cellL = padL + lead * bw;

    const yOf = (p) => {
      const v = (f(Math.max(log ? 1e-9 : -Infinity, p)) - fmn) / fspan;
      const k = invert ? v : 1 - v;
      return padT + k * plotH;
    };
    const pOf = (y) => {
      const k = (y - padT) / (plotH || 1);
      const v = invert ? k : 1 - k;
      return fi(fmn + v * fspan);
    };

    /* ---- pane geometry -------------------------------------------------- */
    const panes = [];
    if (subs.length) {
      const each = panesH / subs.length;
      subs.forEach((ind, n) => {
        const top = mainB + gap + n * each;
        const bot = top + each - 4;
        panes.push({ ind, def: this.indicatorDef(ind.type), top, bot });
      });
    }

    return {
      w, h, padL, padR, padT, padB, gapR, rows, start, bw, mn, mx,
      span: mx - mn, log, cells, lead, cellL,
      plotL: padL,
      plotR: padL + plotW,
      plotT: padT,
      plotB: mainB,
      axisB: h - padB,
      panes,
      xOf: (i) => cellL + i * bw + bw / 2,
      yOf,
      pOf,
      iOf: (x) => Math.floor((x - cellL) / bw),
    };
  }

  /* ---- indicator values, memoised per frame ----------------------------
   *
   * Computed over the WHOLE series and then cut to the visible window -
   * never computed over the window itself.
   *
   * This used to be handed `L.rows`, the slice on screen, which meant every
   * indicator started its warm-up at the left edge of the viewport instead
   * of at the start of history. An EMA(50) needs fifty closes before it has
   * a value, so the leftmost fifty bars of a 120-bar window had nothing
   * drawn: the line began 41% of the way across the chart and the trader saw
   * a half-drawn indicator. Scrolling back did not help, because the window
   * moved with the viewport and the warm-up moved with it - the line stayed
   * stubbornly half-drawn wherever you looked, which is exactly how it was
   * reported.
   *
   * The data to do this properly was always loaded; only the range passed to
   * calc() was wrong. Measured on 600 bars with a 120-bar window, the blank
   * counts were EMA(50) 49, MACD 25, BB/SMA/Donchian 19, RSI/ATR 13. All of
   * them are now zero wherever history reaches back far enough, and where it
   * genuinely does not - the first bars ever recorded - the gap is real and
   * is still shown as a gap rather than invented.
   */
  indicatorValues(ind, rows, start) {
    const def = this.indicatorDef(ind.type);
    if (!def) return {};
    const full = this.rows();
    const stamp = ind.id + "|" + full.length + "|" + (full[0] && full[0].t) + "|" +
      (full[full.length - 1] && full[full.length - 1].c) + "|" + JSON.stringify(ind.params);
    this._indCache = this._indCache || new Map();
    const hit = this._indCache.get(ind.id);
    let out;
    if (hit && hit.stamp === stamp) out = hit.out;
    else {
      out = {};
      try { out = def.calc(full, ind.params) || {}; } catch { out = {}; }
      this._indCache.set(ind.id, { stamp, out });
    }

    /* Cut to the window the caller is painting. Callers that do not say
       which window they mean get the whole thing, which is what the
       indicator list and the settings dialog want. */
    if (start === undefined || start === null) return out;
    const from = Math.max(0, Math.round(start));
    const len = Array.isArray(rows) ? rows.length : full.length - from;
    const cut = {};
    for (const key of Object.keys(out)) {
      cut[key] = Array.isArray(out[key]) ? out[key].slice(from, from + len) : out[key];
    }
    return cut;
  }
  /* =============================================================== paint == */

  /** Coalesce every redraw request in a frame into one paint. */
  scheduleDraw() {
    if (this._raf) return;
    const raf = (typeof requestAnimationFrame === "function")
      ? requestAnimationFrame
      : (fn) => setTimeout(fn, 16);
    this._raf = raf(() => { this._raf = 0; this.draw(); });
  }

  draw() {
    // Re-entrancy guard. Painting can resize the canvas, which can notify an
    // observer, which can ask to paint again; without this the two chase
    // each other for a frame.
    if (this._painting) return;
    this._painting = true;
    try { this.paint(); } finally { this._painting = false; }
  }

  paint() {
    const ctx = this.ctx;
    const box = this.size();
    ctx.clearRect(0, 0, box.w, box.h);
    const L = this.layout();
    if (!L) return;
    this._L = L;
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    /* Every string this chart draws is a left-to-right run - a price,
       a timestamp, a symbol, an indicator's short name - and canvas
       text defaults to the element's own direction, which on a Persian
       or Arabic desk is rtl. So the axis read "15 11-08" for 11-08
       19:15, and the change read "0.52+" for +0.52: the segments were
       bidi-reordered one by one, which is correct behaviour applied to
       text that is not in the page's language.

       Set here, once, rather than around each fillText. The canvas is
       never mirrored either - see pan() - so there is no case in which
       this wants to be anything else. The older engines that do not
       implement ctx.direction ignore the assignment, which leaves them
       exactly where they were. */
    ctx.direction = "ltr";

    this.paintGrid(L);

    ctx.save();
    ctx.beginPath();
    ctx.rect(L.plotL, L.plotT, L.plotR - L.plotL, L.plotB - L.plotT);
    ctx.clip();
    /* Session shading goes down BEFORE the candles. Painted with the
       other main-pane indicators it would be a translucent sheet
       lying over the price it is meant to be the background of -
       and over the drawings, and over the position lines. */
    this.paintZoneIndicators(L);
    this.paintSeries(L);
    this.paintMainIndicators(L);
    this.drawings.forEach((d) => { if (d.visible !== false) this.paintShape(L, d, false); });
    if (this.draft) this.paintShape(L, this.draft, true);
    this.paintLevels(L);
    this.paintOrders(L);
    this.paintPending(L);
    this.paintSignalCoverage(L);
    this.paintTimeMark(L);
    this.paintSignals(L);
    /* After the confirmed marks, so a forming setup on the newest bar
       is never hidden under one, and inside the same clip so it
       cannot spill past the axes. */
    /* The replay playhead is not a signal and is not governed by the
       signals switch: it is how a trader finds the candle the
       transport has reached. Drawn here, before the forming marks,
       which a replaying chart does not draw at all. */
    if (this.isReplaying()) this.paintReplayHead(L);
    else this.paintLiveSignals(L);
    this.paintLastPrice(L);
    ctx.restore();

    this.paintPanes(L);
    this.paintAxes(L);
    this.paintCrosshair(L);
    this.paintSignalCard(L);
    this.paintLegend(L);
    this.paintStretch(L);
  }

  paintGrid(L) {
    if (!this.grid) return;
    const ctx = this.ctx;
    const T = chartTheme();
    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    /* The same ticks the axis prints, so every horizontal rule has a number
       against it. They used to be independent - five evenly spaced lines
       and five evenly spaced labels - which agreed only by coincidence. */
    for (const t of this.priceTicks(L)) {
      ctx.beginPath(); ctx.moveTo(L.plotL, t.y); ctx.lineTo(L.plotR, t.y); ctx.stroke();
    }
    // Vertical rules on a round number of bars rather than every bar: a grid
    // you cannot see through is not a grid.
    const step = Math.max(1, Math.round(L.rows.length / 8));
    for (let i = 0; i < L.rows.length; i += step) {
      const x = L.xOf(i);
      ctx.beginPath(); ctx.moveTo(x, L.plotT); ctx.lineTo(x, L.plotB); ctx.stroke();
    }
  }

  /**
   * The price series itself, in whichever geometry the chart type asks for.
   *
   * Candle bodies are drawn at a minimum of one pixel so a doji is still a
   * mark rather than nothing, and the body is skipped entirely below two
   * pixels of bar width - past that it is a solid block of colour and the
   * wick carries the information.
   */
  paintSeries(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    const lib = (typeof window !== "undefined" && window.AurionSeries) || null;
    const def = lib && lib.SERIES_TYPES.find((t) => t.id === this.type);
    const geometry = (def && def.geometry) || "candle";
    const rows = L.rows;

    if (geometry === "line" || geometry === "area") {
      const base = this.type === "baseline"
        ? rows.reduce((a, r) => a + r.c, 0) / rows.length
        : null;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      rows.forEach((r, i) => {
        const x = L.xOf(i), y = L.yOf(r.c);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (this.type === "baseline") {
        // Two passes so the part above the baseline is green and the part
        // below is red, clipped rather than redrawn.
        const yb = L.yOf(base);
        [[L.plotT, yb, T.up, T.upT], [yb, L.plotB, T.down, T.downT]].forEach(([top, bot, col, tri]) => {
          ctx.save();
          ctx.beginPath(); ctx.rect(L.plotL, top, L.plotR - L.plotL, Math.max(0, bot - top)); ctx.clip();
          const g = ctx.createLinearGradient(0, top, 0, bot);
          g.addColorStop(0, "rgba(" + tri + ",.22)");
          g.addColorStop(1, "rgba(" + tri + ",0)");
          ctx.beginPath();
          rows.forEach((r, i) => {
            const x = L.xOf(i), y = L.yOf(r.c);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.lineTo(L.xOf(rows.length - 1), yb);
          ctx.lineTo(L.xOf(0), yb);
          ctx.closePath();
          ctx.fillStyle = g; ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 1.6;
          ctx.beginPath();
          rows.forEach((r, i) => {
            const x = L.xOf(i), y = L.yOf(r.c);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.restore();
        });
        ctx.strokeStyle = T.line;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(L.plotL, yb); ctx.lineTo(L.plotR, yb); ctx.stroke();
        ctx.setLineDash([]);
        return;
      }
      if (geometry === "area") {
        const g = ctx.createLinearGradient(0, L.plotT, 0, L.plotB);
        g.addColorStop(0, "rgba(" + T.upT + ",.26)");
        g.addColorStop(1, "rgba(" + T.upT + ",0)");
        ctx.lineTo(L.xOf(rows.length - 1), L.plotB);
        ctx.lineTo(L.xOf(0), L.plotB);
        ctx.closePath();
        ctx.fillStyle = g;
        ctx.fill();
        ctx.beginPath();
        rows.forEach((r, i) => {
          const x = L.xOf(i), y = L.yOf(r.c);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
      }
      ctx.strokeStyle = T.up;
      ctx.stroke();
      return;
    }

    const bodyW = Math.max(1, L.bw * 0.66);
    const thin = L.bw < 2.4;
    rows.forEach((r, i) => {
      const x = L.xOf(i);
      const up = r.c >= r.o;
      const col = up ? T.up : T.down;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = Math.min(1.6, Math.max(1, L.bw * 0.12));

      if (geometry === "bar") {
        ctx.beginPath();
        ctx.moveTo(x, L.yOf(r.h)); ctx.lineTo(x, L.yOf(r.l));
        ctx.moveTo(x - bodyW / 2, L.yOf(r.o)); ctx.lineTo(x, L.yOf(r.o));
        ctx.moveTo(x, L.yOf(r.c)); ctx.lineTo(x + bodyW / 2, L.yOf(r.c));
        ctx.stroke();
        return;
      }

      ctx.beginPath();
      ctx.moveTo(x, L.yOf(r.h));
      ctx.lineTo(x, L.yOf(r.l));
      ctx.stroke();
      if (thin) return;
      const top = L.yOf(Math.max(r.o, r.c));
      const bot = L.yOf(Math.min(r.o, r.c));
      const h = Math.max(1, bot - top);
      if (this.type === "hollow" && up) {
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x - bodyW / 2, top, bodyW, h);
      } else {
        this.candleBody(ctx, T, x - bodyW / 2, top, bodyW, h, col);
      }
    });
  }

  /**
   * One candle body, in whatever material the theme is made of.
   *
   * Flat is the rectangle that has always been drawn and stays the default
   * for ten of the twelve themes. The other two earn their names here:
   *
   *   velvet  soft and inflated - rounded corners and a light wash down
   *           the top third, so the body reads as a cushion rather than a
   *           block. The radius is capped against both the width and the
   *           height, because a two-pixel candle rounded by three pixels
   *           is a dot and the trader loses the open/close edges.
   *
   *   relief  pressed out of the page - the fill, then a lighter top edge
   *           and a darker bottom edge. One pixel each, drawn inside the
   *           body so the candle keeps its exact bounds: the top of a body
   *           IS the open or the close, and an emboss that grew the shape
   *           by a pixel would be lying about the price.
   *
   * Both degrade to the flat rectangle when the body is too small to carry
   * the detail, which is most of the chart when it is zoomed out.
   */
  candleBody(ctx, T, bx, by, bw, bh, col) {
    const material = T.material;

    if (material === "velvet" && bw >= 3 && bh >= 3) {
      const r = Math.min(bw * 0.34, bh * 0.34, 3.5);
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, r);
      else ctx.rect(bx, by, bw, bh);
      ctx.fill();
      // The inflated highlight. Clipped to the body so it follows the
      // rounded corners instead of squaring them off again.
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(bx, by, bw, Math.max(1, bh * 0.34));
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.fillStyle = col;
      return;
    }

    if (material === "relief" && bw >= 3 && bh >= 3) {
      ctx.globalAlpha = 0.94;
      ctx.fillRect(bx, by, bw, bh);
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(bx, by, bw, 1);
      ctx.globalAlpha = 0.34;
      ctx.fillStyle = "#000000";
      ctx.fillRect(bx, by + bh - 1, bw, 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = col;
      return;
    }

    ctx.globalAlpha = 0.94;
    ctx.fillRect(bx, by, bw, bh);
    ctx.globalAlpha = 1;
  }

  /** Resolve an indicator plot colour name to a real one. */
  plotColor(name, ind) {
    const T = chartTheme();
    if (ind && ind.color) return ind.color;
    switch (name) {
      case "gold": return T.gold;
      case "violet": return T.violet;
      case "up": return T.up;
      case "down": return T.down;
      case "muted": return T.muted;
      case "accent": return T.violet;
      /* A second accent, so three session bands are three colours.
         T.up is a price colour and a band drawn in it would say
         "this session is bullish", which it does not. */
      case "accent2": return T.accent || T.violet;
      default: return T.gold;
    }
  }

  /**
   * Vertical bands behind the chart, for indicators that mark a span
   * of time rather than a level - trading sessions being the one
   * that exists.
   *
   * Runs of consecutive bars are filled as a single rectangle rather
   * than bar by bar: at the alpha these use, abutting translucent
   * rectangles leave a visible seam at every edge where the
   * compositor rounds, so a nine-hour session drawn per-bar reads as
   * a striped block.
   */
  paintZoneIndicators(L) {
    const ctx = this.ctx;
    for (const ind of this.indicators) {
      const def = this.indicatorDef(ind.type);
      if (!def || def.pane !== "main" || ind.visible === false) continue;
      const zones = def.plots.filter((p) => p.kind === "zone");
      if (!zones.length) continue;
      const out = this.indicatorValues(ind, L.rows, L.start);
      /* A ribbon, not a curtain.
         Reported: the bands "must be drawn as a box, without taking
         the whole height". Full-height washes behind the candles put
         a tint over every price on the chart and three of them put a
         tint over a tint; what the trader needs from a session is
         WHEN it ran, which is a horizontal fact and needs no height
         at all. So each session gets a short lane of its own along
         the top of the plot, and the lanes stack rather than
         overlap - London and New York sharing four hours is then two
         boxes side by side in the same column, which is the honest
         picture and a readable one. */
      /* On the candles, as a box.
         Reported: the session indicator must be drawn over the
         candles, as a rectangle. It was a thin ribbon parked along
         the top of the plot, which said WHEN a session ran but sat
         nowhere near the prices it ran over - a trader reading the
         London box had to look at the top of the pane and then back
         down at the bars to see what happened inside it. A session
         box is the drawing every desk means by this: the high and
         the low the session actually made, over the bars it covers.
         Where there is no price in the run - an indicator that lit
         no bars - nothing is drawn rather than a flat line at
         zero. */
      ctx.save();
      for (const plot of zones) {
        const on = out[plot.key];
        if (!Array.isArray(on)) continue;
        const col = this.plotColor(plot.color, ind);
        const runs = [];
        let from = -1;
        for (let i = 0; i <= on.length; i++) {
          const lit = i < on.length && Boolean(on[i]);
          if (lit && from < 0) from = i;
          if (!lit && from >= 0) { runs.push([from, i - 1]); from = -1; }
        }
        for (const [a, b] of runs) {
          let hi = -Infinity;
          let lo = Infinity;
          for (let i = a; i <= b; i++) {
            const r = L.rows[i];
            if (!r) continue;
            const h = Number(r.h);
            const l = Number(r.l);
            if (Number.isFinite(h) && h > hi) hi = h;
            if (Number.isFinite(l) && l < lo) lo = l;
          }
          if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
          const x0 = Math.round(L.xOf(a) - L.bw / 2) + 0.5;
          const x1 = Math.round(L.xOf(b) + L.bw / 2) + 0.5;
          const w = Math.max(1, x1 - x0);
          /* A little air above the high and below the low, so the
             wicks are inside the box rather than on its edge. */
          const pad = 3;
          const yTop = Math.round(L.yOf(hi)) - pad + 0.5;
          const yBot = Math.round(L.yOf(lo)) + pad + 0.5;
          const boxH = Math.max(4, yBot - yTop);
          const r = Math.min(4, boxH / 2, w / 2);
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(x0, yTop, w, boxH, r);
          else ctx.rect(x0, yTop, w, boxH);
          /* Faint enough that the candles inside it are read first -
             the box is the context, not the content. */
          ctx.globalAlpha = 0.10;
          ctx.fillStyle = col;
          ctx.fill();
          ctx.globalAlpha = 0.6;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.stroke();
          /* The name on the top edge of its own box, outside the
             candles rather than over them, and only where it fits. */
          const text = String(plot.label || plot.key || "").toUpperCase();
          if (text && w >= 58 && yTop - 3 > L.plotT) {
            ctx.globalAlpha = 0.95;
            ctx.font = "600 9px IBM Plex Mono, Vazirmatn, monospace";
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            ctx.fillStyle = col;
            ctx.fillText(text, x0 + w / 2, yTop - 2);
          }
        }
      }
      ctx.restore();
    }
  }

  paintMainIndicators(L) {
    for (const ind of this.indicators) {
      const def = this.indicatorDef(ind.type);
      if (!def || def.pane !== "main" || ind.visible === false) continue;
      const out = this.indicatorValues(ind, L.rows, L.start);
      if (def.band && out[def.band[0]] && out[def.band[1]]) {
        this.paintBand(L, out[def.band[0]], out[def.band[1]], this.plotColor(def.plots[0].color, ind));
      }
      def.plots.forEach((plot) => {
        /* Already painted, behind the candles. */
        if (plot.kind === "zone") return;
        /* Dots, not a line. Parabolic SAR is a sequence of stops, one
           per bar, and joining them draws a line through the flip -
           a diagonal across the chart where the indicator actually
           jumped from under price to over it. */
        if (plot.kind === "dots") {
          this.paintSeriesDots(L, out[plot.key], this.plotColor(plot.color, ind));
          return;
        }
        /* A line that changes colour with the side it is on. Supertrend
           is a stop: drawn in one colour it says where, and says
           nothing about which way, which is half of what it is for. */
        if (plot.color === "directional" && out.dir) {
          this.paintDirectionalLine(L, out[plot.key], out.dir, L.yOf);
          return;
        }
        this.paintSeriesLine(L, out[plot.key], this.plotColor(plot.color, ind), plot.dash, L.yOf);
      });
    }
  }

  /** One small dot per bar, for indicators that are a series of levels. */
  paintSeriesDots(L, values, color) {
    if (!values) return;
    const ctx = this.ctx;
    const r = Math.max(1, Math.min(2.6, L.bw * 0.14));
    ctx.save();
    ctx.fillStyle = color;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v === null || !Number.isFinite(v)) continue;
      ctx.beginPath();
      ctx.arc(L.xOf(i), L.yOf(v), r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * A line drawn in the colour of the trend it is reporting.
   *
   * Broken at every flip rather than drawn as one path: a continuous
   * stroke from the last long stop to the first short one is a
   * near-vertical segment across the candles that no part of the
   * indicator ever took.
   */
  paintDirectionalLine(L, values, dir, yOf) {
    if (!values || !dir) return;
    const ctx = this.ctx;
    const T = chartTheme();
    ctx.save();
    ctx.lineWidth = 1.6;
    ctx.setLineDash([]);
    let open = false, side = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      const d = dir[i];
      if (v === null || !Number.isFinite(v) || !d) {
        if (open) { ctx.stroke(); open = false; }
        continue;
      }
      if (!open || d !== side) {
        if (open) ctx.stroke();
        ctx.beginPath();
        ctx.strokeStyle = d > 0 ? T.up : T.down;
        ctx.moveTo(L.xOf(i), yOf(v));
        open = true; side = d;
        continue;
      }
      ctx.lineTo(L.xOf(i), yOf(v));
    }
    if (open) ctx.stroke();
    ctx.restore();
  }

  paintBand(L, upper, lower, color) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = color;
    ctx.beginPath();
    let started = false;
    upper.forEach((v, i) => {
      if (v === null) return;
      const x = L.xOf(i), y = L.yOf(v);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    for (let i = lower.length - 1; i >= 0; i--) {
      if (lower[i] === null) continue;
      ctx.lineTo(L.xOf(i), L.yOf(lower[i]));
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  paintSeriesLine(L, values, color, dash, yOf) {
    if (!values) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    if (dash) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    let pen = false;
    values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) { pen = false; return; }
      const x = L.xOf(i), y = yOf(v);
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }

  /**
   * The indicator strips under the chart.
   *
   * Each gets its own price range - an RSI and a volume histogram share no
   * units - and its own right-hand scale so the numbers can be read without
   * hovering.
   */
  paintPanes(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    for (const pane of L.panes) {
      const { ind, def, top, bot } = pane;
      const out = this.indicatorValues(ind, L.rows, L.start);
      let mn = Infinity, mx = -Infinity;
      if (def.range) { mn = def.range[0]; mx = def.range[1]; }
      else {
        def.plots.forEach((plot) => {
          (out[plot.key] || []).forEach((v) => {
            if (v === null || !Number.isFinite(v)) return;
            mn = Math.min(mn, v); mx = Math.max(mx, v);
          });
        });
        if (def.zero) mn = Math.min(mn, 0);
        if (!Number.isFinite(mn) || !Number.isFinite(mx)) { mn = 0; mx = 1; }
        if (mn === mx) { mn -= 1; mx += 1; }
        const pad = (mx - mn) * 0.1;
        mn -= pad; mx += pad;
      }
      const span = (mx - mn) || 1;
      const yOf = (v) => bot - ((v - mn) / span) * (bot - top);
      pane.yOf = yOf; pane.mn = mn; pane.mx = mx;

      ctx.save();
      ctx.strokeStyle = T.panelLine;
      ctx.beginPath(); ctx.moveTo(L.plotL, top - 3); ctx.lineTo(L.plotR, top - 3); ctx.stroke();

      (def.guides || []).forEach((g) => {
        if (g < mn || g > mx) return;
        ctx.strokeStyle = T.grid;
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(L.plotL, yOf(g)); ctx.lineTo(L.plotR, yOf(g)); ctx.stroke();
        ctx.setLineDash([]);
      });

      ctx.beginPath();
      ctx.rect(L.plotL, top - 3, L.plotR - L.plotL, bot - top + 3);
      ctx.clip();

      def.plots.forEach((plot) => {
        const values = out[plot.key];
        if (!values) return;
        if (plot.kind === "dots") {
          this.paintSeriesDots({ ...L, yOf }, values, this.plotColor(plot.color, ind));
          return;
        }
        if (plot.kind === "histogram") {
          const w = Math.max(1, L.bw * 0.6);
          values.forEach((v, i) => {
            if (v === null || !Number.isFinite(v)) return;
            const x = L.xOf(i);
            const zero = yOf(Math.max(mn, Math.min(mx, 0)));
            const y = yOf(v);
            if (plot.color === "direction") {
              const r = L.rows[i];
              ctx.fillStyle = r && r.c >= r.o ? "rgba(" + T.upT + ",.5)" : "rgba(" + T.downT + ",.5)";
            } else if (plot.color === "signed") {
              ctx.fillStyle = v >= 0 ? "rgba(" + T.upT + ",.55)" : "rgba(" + T.downT + ",.55)";
            } else ctx.fillStyle = this.plotColor(plot.color, ind);
            ctx.fillRect(x - w / 2, Math.min(y, zero), w, Math.max(1, Math.abs(zero - y)));
          });
        } else {
          this.paintSeriesLine(L, values, this.plotColor(plot.color, ind), plot.dash, yOf);
        }
      });
      ctx.restore();

      // The pane's own name and last value, top-left, like every terminal.
      const last = def.plots.map((p) => {
        const arr = out[p.key] || [];
        for (let i = arr.length - 1; i >= 0; i--) {
          if (arr[i] !== null && Number.isFinite(arr[i])) return arr[i];
        }
        return null;
      }).find((v) => v !== null);
      ctx.fillStyle = T.muted;
      ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
      const title = def.short + (ind.params.period ? " " + ind.params.period : "");
      ctx.fillText(title + (last === null || last === undefined ? "" : "  " + this.fmtPrice(last)), L.plotL + 6, top + 10);

      ctx.textAlign = "right";
      ctx.fillStyle = T.muted;
      ctx.fillText(this.fmtPrice(mx), L.w - 8, top + 8);
      ctx.fillText(this.fmtPrice(mn), L.w - 8, bot - 2);
      ctx.textAlign = "left";
      ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    }
  }

  /** The dotted line and tag for the live mid price. */
  paintLastPrice(L) {
    if (!this.tick || !(this.tick.bid || this.tick.ask)) return;
    const mid = ((+this.tick.bid || 0) + (+this.tick.ask || 0)) / 2;
    if (!mid) return;
    const ctx = this.ctx;
    const y = L.yOf(mid);
    ctx.strokeStyle = "rgba(" + chartTheme().goldT + ",.7)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
    ctx.setLineDash([]);
  }

  /**
   * The prices to print up the right-hand axis.
   *
   * The axis used to print exactly five numbers, at nought, a quarter, a
   * half, three quarters and all of the plot height. That had two costs.
   * The values were whatever happened to fall at those fractions, so the
   * axis read 1.10374, 1.10521, 1.10668 - arithmetically spaced numbers
   * nobody can scan - and on a tall chart five of them left most of the
   * axis blank, so reading a level off the chart meant hovering for the
   * crosshair instead of just looking.
   *
   * Now the step is chosen from the 1-2-5 series, so the labels land on
   * round numbers, and as many are printed as will fit without touching.
   * Ticks are generated in price space and then positioned through the
   * axis's own mapping, which means a logarithmic or inverted axis gets
   * correct, if unevenly spaced, lines for free; anything that still
   * crowds after mapping is dropped rather than overprinted.
   *
   * In percent mode the same reasoning is applied to the percentages,
   * because round prices are not round percentages.
   */
  priceTicks(L) {
    const plotH = Math.max(1, L.plotB - L.plotT);
    const minGap = 26;                       // px between label centres
    const maxN = Math.max(2, Math.min(40, Math.floor(plotH / minGap)));
    const nice = CandleChart.niceStep;

    const first = L.rows[0];
    const pct = this.scale.percent && first && first.c;
    const base = pct ? first.c : 0;

    /* Work in whatever units the axis is labelled in, so the round numbers
       are the ones the trader actually reads. */
    const toUnit = (p) => (pct ? ((p - base) / base) * 100 : p);
    const toPrice = (u) => (pct ? base * (1 + u / 100) : u);

    let lo = toUnit(L.mn), hi = toUnit(L.mx);
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    const range = hi - lo;
    if (!(range > 0) || !Number.isFinite(range)) return [];

    const step = nice(range / maxN);
    const out = [];
    const start = Math.ceil(lo / step) * step;
    for (let v = start, guard = 0; v <= hi + step * 1e-6 && guard < 200; v += step, guard++) {
      /* Floating point: 0.1 + 0.2 must not label itself 0.30000000000000004. */
      const u = Math.abs(v) < step * 1e-9 ? 0 : Number(v.toFixed(10));
      const price = toPrice(u);
      const y = L.yOf(price);
      if (!Number.isFinite(y) || y < L.plotT - 0.5 || y > L.plotB + 0.5) continue;
      /* `value` is the number the axis landed on, before it is
         rounded for display. The two are no longer the same thing:
         prices print to two decimals, so several neighbouring labels
         on a sub-1.00 pair read alike even though the ladder
         underneath them is still evenly spaced on the 1-2-5 series.
         Anything checking that the axis is well formed has to read
         this rather than the text. */
      out.push({ y, value: pct ? u : price, text: pct ? u.toFixed(2) + "%" : this.fmtPrice(price) });
    }

    /* A log or inverted axis can bunch the mapped positions even though the
       values were evenly spaced, so thin anything that ended up too close. */
    out.sort((a, b) => a.y - b.y);
    const kept = [];
    for (const t of out) {
      if (!kept.length || t.y - kept[kept.length - 1].y >= minGap - 6) kept.push(t);
    }
    return kept;
  }

  /** Price axis on the right, time axis along the bottom. */
  paintAxes(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    ctx.fillStyle = T.panel;
    ctx.fillRect(L.w - L.padR, 0, L.padR, L.h);
    ctx.strokeStyle = T.panelLine;
    ctx.beginPath(); ctx.moveTo(L.w - L.padR, 0); ctx.lineTo(L.w - L.padR, L.h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, L.axisB); ctx.lineTo(L.w, L.axisB); ctx.stroke();

    ctx.fillStyle = T.muted;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const t of this.priceTicks(L)) {
      ctx.fillText(t.text, L.w - 8, Math.min(L.plotB - 2, Math.max(L.plotT + 2, t.y)));
    }

    if (this.tick && (this.tick.bid || this.tick.ask)) {
      const mid = ((+this.tick.bid || 0) + (+this.tick.ask || 0)) / 2;
      if (mid) {
        const y = Math.min(L.plotB - 2, Math.max(L.plotT + 2, L.yOf(mid)));
        ctx.fillStyle = T.tag;
        ctx.fillRect(L.w - L.padR + 3, y - 9, L.padR - 6, 18);
        ctx.fillStyle = T.gold;
        ctx.fillText(this.fmtPrice(mid), L.w - 8, y);
      }
    }
    this.paintLevelLabels(L);

    // Time axis: as many stamps as fit, never overlapping.
    ctx.textAlign = "center";
    ctx.fillStyle = T.muted;
    ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
    const room = Math.max(1, Math.floor((L.plotR - L.plotL) / 86));
    const step = Math.max(1, Math.ceil(L.rows.length / room));
    for (let i = 0; i < L.rows.length; i += step) {
      const r = L.rows[i];
      if (!r || !r.t) continue;
      const label = String(r.t).slice(5, 16).replace("T", " ");
      ctx.fillText(label, L.xOf(i), L.axisB + 14);
    }
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }

  /**
   * The crosshair, with a price tag on the axis and a time tag under it.
   *
   * It is drawn last and outside the plot clip so the tags sit on the axes
   * rather than being cut off by them.
   */
  paintCrosshair(L) {
    if (!this.hover || this.crosshair === "none") return;
    const ctx = this.ctx;
    const T = chartTheme();
    const i = this.hover.i;
    const x = L.xOf(i);
    const y = this.hover.y;
    if (this.crosshair === "dot") {
      ctx.fillStyle = T.text;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      return;
    }
    ctx.save();
    ctx.strokeStyle = T.line;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x, L.plotT); ctx.lineTo(x, L.axisB); ctx.stroke();
    if (y >= L.plotT && y <= L.plotB) {
      ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
      ctx.setLineDash([]);
      const p = L.pOf(y);
      const text = this.fmtPrice(p);
      const tw = ctx.measureText(text).width + 12;
      ctx.fillStyle = T.text;
      ctx.fillRect(L.w - L.padR + 3, y - 9, Math.min(L.padR - 6, tw), 18);
      ctx.fillStyle = T.panel;
      ctx.textBaseline = "middle";
      ctx.fillText(text, L.w - L.padR + 8, y);
      ctx.textBaseline = "alphabetic";
    }
    ctx.setLineDash([]);
    const row = L.rows[i];
    if (row && row.t) {
      const label = String(row.t).slice(5, 16).replace("T", " ");
      const tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = T.text;
      ctx.fillRect(x - tw / 2, L.axisB + 2, tw, 16);
      ctx.fillStyle = T.panel;
      ctx.textAlign = "center";
      ctx.fillText(label, x, L.axisB + 14);
      ctx.textAlign = "left";
    }
    ctx.restore();
  }

  /**
   * The OHLC readout.
   *
   * It used to be a filled panel sitting on top of the candles in the corner
   * where the price action usually is. It is now a single line of text along
   * the top, the way a terminal does it, so it never covers anything.
   */
  paintLegend(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    const r = (this.hover && L.rows[this.hover.i]) || L.rows[L.rows.length - 1];
    if (!r) return;
    const up = r.c >= r.o;
    const parts = [
      ["O", this.fmtPrice(r.o)], ["H", this.fmtPrice(r.h)],
      ["L", this.fmtPrice(r.l)], ["C", this.fmtPrice(r.c)],
    ];
    let x = L.plotL + 4;
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    ctx.textBaseline = "top";
    parts.forEach(([k, v]) => {
      ctx.fillStyle = T.muted;
      ctx.fillText(k, x, 2);
      x += ctx.measureText(k).width + 3;
      ctx.fillStyle = up ? T.up : T.down;
      ctx.fillText(v, x, 2);
      x += ctx.measureText(v).width + 10;
    });
    const dp = r.c - r.o;
    const pct = r.o ? (dp / r.o) * 100 : 0;
    ctx.fillStyle = up ? T.up : T.down;
    ctx.fillText((dp >= 0 ? "+" : "") + this.fmtPrice(dp) + "  (" + pct.toFixed(2) + "%)", x, 2);

    // Main-pane indicator names, so what is on the chart is always named.
    let ix = L.plotL + 4;
    let iy = 16;
    for (const ind of this.indicators) {
      const def = this.indicatorDef(ind.type);
      if (!def || def.pane !== "main") continue;
      const label = def.short + (ind.params.period ? " " + ind.params.period : "");
      ctx.fillStyle = ind.visible === false ? T.muted : this.plotColor(def.plots[0].color, ind);
      ctx.globalAlpha = ind.visible === false ? 0.5 : 1;
      ctx.fillText(label, ix, iy);
      ctx.globalAlpha = 1;
      ix += ctx.measureText(label).width + 10;
    }
    ctx.textBaseline = "alphabetic";
  }
  /**
   * An open position: three lines, and nothing else over the price.
   *
   * The stop and the target used to be 1.6px rules with a tinted band
   * filling the whole width from each of them back to the entry. On a
   * trade with any room in it that is most of the chart covered in red
   * and green wash, with the candles - the thing being looked at -
   * underneath it. The levels are three prices; three lines say so.
   *
   * The entry stays dashed and the stop and target stay solid, so the
   * three are told apart by more than colour, and their prices are
   * written on the price axis by paintLevelLabels rather than on top of
   * the candles.
   */
  paintLevels(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    /* Where each stop and target ended up on screen, so a pointer can be
       tested against them. Rebuilt every paint because the scale moves. */
    this._lvlZones = [];
    const drag = this._lvlDrag;
    ctx.save();
    for (const pos of this.levels || []) {
      const open = Number(pos.price_open || 0);
      if (open) {
        const y = L.yOf(open);
        ctx.strokeStyle = "rgba(" + T.goldT + ",.55)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const [kind, price0, tint] of [["sl", Number(pos.sl || 0), T.badT],
                                          ["tp", Number(pos.tp || 0), T.okT]]) {
        const held = drag && drag.ticket === pos.ticket && drag.kind === kind;
        const price = held ? drag.price : price0;
        if (!price) continue;
        const y = L.yOf(price);
        ctx.strokeStyle = "rgba(" + tint + "," + (held ? 1 : 0.9) + ")";
        ctx.lineWidth = held ? 2 : 1.2;
        if (held) ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
        ctx.setLineDash([]);
        /* While it is being moved the number has to travel with it, or
           the trader is dragging a line to a price they cannot read. */
        if (held) this.tag(L.plotR, y, this.fmtPrice(price), "rgb(" + tint + ")", "end");
        this._lvlZones.push({
          ticket: pos.ticket, symbol: pos.symbol, kind, y,
          price: price0, type: String(pos.type || "").toLowerCase(),
          sl: Number(pos.sl || 0), tp: Number(pos.tp || 0),
          open: Number(pos.price_open || 0),
        });
      }
    }
    ctx.restore();
    ctx.lineWidth = 1.4;
  }
  /**
   * The robot's planted entry points.
   *
   * Deliberately drawn unlike an open position: the entry is a dashed
   * line with an arrow at the price and the word WAITING on the tag, and
   * the stop and target are faint. An open trade is solid and filled.
   * The difference has to be readable at a glance, because "the robot
   * has decided and is waiting for price" and "the robot is in" are
   * different states of mind for whoever is watching the chart.
   */
  paintOrders(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    for (const od of this.orders || []) {
      const price = Number(od.price || 0);
      if (!price) continue;
      const side = String(od.type || od.side || "").toLowerCase();
      const isBuy = side.includes("buy");
      const col = isBuy ? T.up : T.down;
      const y = L.yOf(price);

      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
      ctx.setLineDash([]);

      // The stop and the target travel with the order, so the whole
      // ticket is visible before it is live, not after.
      for (const [p, c] of [[Number(od.sl || 0), T.down], [Number(od.tp || 0), T.up]]) {
        if (!p) continue;
        const yy = L.yOf(p);
        ctx.strokeStyle = c;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 5]);
        ctx.beginPath(); ctx.moveTo(L.plotL, yy); ctx.lineTo(L.plotR, yy); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;

      const kind = String(od.type || "").replace(/_/g, " ").toUpperCase() || (isBuy ? "BUY" : "SELL");
      const text = `${kind} ${this.fmtPrice(price)} · ${this.i18n("chart.order_waiting", "WAITING")}`;
      ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
      const tw = ctx.measureText(text).width + 26;
      const bx = L.plotR - tw - 8;
      ctx.fillStyle = T.panel;
      ctx.fillRect(bx, y - 10, tw, 20);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, y - 9.5, tw - 1, 19);
      // A small arrow pointing the way the order would take the market.
      ctx.fillStyle = col;
      ctx.beginPath();
      if (isBuy) { ctx.moveTo(bx + 8, y + 4); ctx.lineTo(bx + 13, y - 4); ctx.lineTo(bx + 18, y + 4); }
      else { ctx.moveTo(bx + 8, y - 4); ctx.lineTo(bx + 13, y + 4); ctx.lineTo(bx + 18, y - 4); }
      ctx.closePath(); ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, bx + 22, y);
      ctx.restore();
    }
    ctx.lineWidth = 1.4;
  }

  paintPending(L) {
    const ctx = this.ctx;
    const sl = Number(this.pending && this.pending.sl || 0);
    const tp = Number(this.pending && this.pending.tp || 0);
    const draw = (p, col, label) => {
      if (!p) return;
      const y = L.yOf(p);
      ctx.strokeStyle = col;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = chartTheme().panel;
      const text = label + " " + this.fmtPrice(p);
      ctx.fillRect(L.plotL + 6, y - 9, Math.min(150, ctx.measureText(text).width + 14), 18);
      ctx.fillStyle = col;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, L.plotL + 12, y);
    };
    draw(sl, chartTheme().down, "SL");
    draw(tp, chartTheme().up, "TP");

    /* The resting price, drawn the moment it is typed.
       
       Deliberately not in the buy or sell colour: no side has been
       chosen yet - the same price becomes a buy limit or a sell limit
       depending on which button is pressed - and colouring it green
       would be the chart asserting a direction the trader has not.
       Once the order is actually placed, paintOrders takes over and
       it gains its side, its arrow and the word WAITING. */
    const entry = Number(this.pending && this.pending.entry || 0);
    if (entry) {
      const T = chartTheme();
      const y = L.yOf(entry);
      const side = String(this.pending.side || "").toLowerCase();
      const col = side === "buy" ? T.up : side === "sell" ? T.down : (T.muted || T.ink);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([9, 4]);
      ctx.beginPath(); ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      const kind = String(this.pending.kind || "").toUpperCase();
      const name = (side ? side.toUpperCase() + " " : "") + (kind || "ENTRY");
      const text = name + " " + this.fmtPrice(entry);
      ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
      const w = Math.min(190, ctx.measureText(text).width + 14);
      ctx.fillStyle = T.panel;
      ctx.fillRect(L.plotL + 6, y - 9, w, 18);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.strokeRect(L.plotL + 6.5, y - 8.5, w - 1, 17);
      ctx.fillStyle = col;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, L.plotL + 12, y);
      ctx.restore();
    }
    ctx.lineWidth = 1.4;
  }
  /* The moment the chart was sent to, drawn as a line rather than a
     highlight: a filled band would change the colour of the candle
     being asked about, which is the one thing that must stay readable. */
  paintTimeMark(L) {
    const want = Number(this.timeMark || 0);
    if (!want) return;
    const rows = L.rows;
    let idx = -1;
    for (let i = 0; i < rows.length; i += 1) {
      const t = Date.parse(String(rows[i].t || "").replace(" ", "T"));
      if (!Number.isFinite(t)) continue;
      if (t <= want) idx = i; else break;
    }
    if (idx < 0) return;
    const ctx = this.ctx;
    const T = chartTheme();
    const x = L.xOf(idx);
    ctx.save();
    ctx.strokeStyle = T.gold;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(x, L.plotT);
    ctx.lineTo(x, L.plotB);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = T.gold;
    ctx.beginPath();
    ctx.moveTo(x, L.plotT + 1);
    ctx.lineTo(x - 5, L.plotT + 9);
    ctx.lineTo(x + 5, L.plotT + 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  paintSignals(L) {
    // Rebuilt every paint rather than cached: the markers move with every
    // pan, zoom and new bar, and a stale hit box is worse than none - it
    // puts the card on a signal the pointer is nowhere near.
    this._sigHits = [];
    if (!this.showSignals || !this.signals || !this.signals.length) return;
    const ctx = this.ctx;
    const rows = L.rows;
    // Build map time->index for fast lookup, but also use index if available
    const timeMap = new Map();
    for (let i = 0; i < rows.length; i++) {
      timeMap.set(barTime(rows[i].t), i);
    }
    /* The bar the replay transport has stopped on belongs to the
       playhead and to nothing else. A confirmed mark drawn there is
       covered by the pointer, reads as part of it, and answers a hover
       with a signal card the trader was not asking for - which is
       exactly what was reported. It is not lost: step the replay on and
       the bar stops being the head, and the mark is drawn like any
       other. */
    const headIdx = this.isReplaying() ? rows.length - 1 : -1;
    for (const sig of this.signals) {
      /* The bar's own time decides where this goes. The engine's
         index is numbered from the start of the window IT analysed,
         which is not this chart's array - see barIndexOfTime. */
      let idx = -1;
      const when = barTime(sig.time);
      if (when && timeMap.has(when)) {
        idx = timeMap.get(when);
      } else if (sig.time) {
        /* Covering, not exact: a mark timed part-way through a
           candle belongs to that candle. See barIndexCovering. */
        const global = this.barIndexCovering(sig.time);
        if (global < 0) continue;     // that bar is not on this chart at all
        idx = global - L.start;       // on the chart, scrolled out of view
      } else if (Number.isFinite(sig.index)) {
        idx = Number(sig.index) - L.start;
      }
      if (idx < 0 || idx >= rows.length) continue;
      if (idx === headIdx) continue;
      const row = rows[idx];
      if (!row) continue;
      const x = L.xOf(idx);
      const price = Number(sig.price || row.c);
      const y = L.yOf(price);
      const isBuy = sig.type === "buy" || sig.side === "buy";
      const col = isBuy ? chartTheme().up : chartTheme().down;
      const bg = isBuy ? "rgba(" + chartTheme().upT + ",0.18)" : "rgba(" + chartTheme().downT + ",0.18)";
      // Triangle marker
      ctx.save();
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      if (isBuy) {
        // up triangle below candle
        const yy = L.yOf(row.l) + 14;
        ctx.moveTo(x, yy - 8);
        ctx.lineTo(x - 6, yy + 2);
        ctx.lineTo(x + 6, yy + 2);
        ctx.closePath();
        ctx.fill();
        // label BUY
        ctx.fillStyle = bg;
        ctx.fillRect(x - 18, yy + 6, 36, 14);
        ctx.fillStyle = col;
        ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
        ctx.textAlign = "center";
        ctx.fillText("BUY", x, yy + 16);
      } else {
        const yy = L.yOf(row.h) - 14;
        ctx.moveTo(x, yy + 8);
        ctx.lineTo(x - 6, yy - 2);
        ctx.lineTo(x + 6, yy - 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = bg;
        ctx.fillRect(x - 20, yy - 20, 40, 14);
        ctx.fillStyle = col;
        ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
        ctx.textAlign = "center";
        ctx.fillText("SELL", x, yy - 10);
      }
      // confidence dot
      const conf = Number(sig.confidence || 0);
      if (conf >= 0.7) {
        ctx.beginPath();
        ctx.arc(x, isBuy ? L.yOf(row.l) + 26 : L.yOf(row.h) - 26, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = chartTheme().gold;
        ctx.fill();
      }
      ctx.restore();

      // The marker's clickable / hoverable area. Deliberately larger than
      // the triangle: a 12px arrow is not a pointer target, and a trader
      // chasing one with the mouse while price moves is a trader not
      // reading the chart.
      const anchorY = isBuy ? L.yOf(row.l) + 14 : L.yOf(row.h) - 14;
      const box = {
        x: x - 22, y: isBuy ? anchorY - 10 : anchorY - 24,
        w: 44, h: 36, cx: x, cy: anchorY, sig,
      };
      this._sigHits.push(box);
      if (this._isPinned(sig)) {
        this._sigHover = box;
        // A ring around the pinned mark, so it still reads as "this one"
        // after the card is dismissed by the first mouse move.
        ctx.save();
        ctx.strokeStyle = chartTheme().gold;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, anchorY, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /**
   * The replay playhead: two red triangles bracketing the newest
   * candle of the clip, above the high and below the low.
   *
   * Deliberately the whole of it. No label, because a word next to an
   * arrow on a chart is read as a side; no up/down colouring, for the
   * same reason - both ends are the replay red; no hit box, because
   * there is nothing to interrogate. It points at the bar the
   * transport has reached, and that is the only thing it says.
   */
  /** Is this chart showing a clip rather than the live series?
   *
   *  Two kinds of replay reach this class. The workspace chart holds
   *  its own window (this.replay, see startReplay); a pane in an
   *  arrangement is driven from outside, by being handed a longer
   *  prefix of its bars on every step, and says so with this flag. */
  isReplaying() { return Boolean(this.replay || this._replayHead); }

  /** Told by a transport that drives the chart from outside. */
  setReplayHead(on) {
    this._replayHead = Boolean(on);
    this.draw();
  }

  paintReplayHead(L) {
    const rows = L.rows;
    if (!rows || !rows.length) return;
    const i = rows.length - 1;
    const row = rows[i];
    if (!row) return;
    const x = L.xOf(i);
    const ctx = this.ctx;
    /* Both ends of the bar, in the one colour.
     *
     * Reported: on the replay head the arrow above the candle was the
     * playhead's red and the one below it was a green BUY mark, and
     * hovering either of them produced a signal card. Two different
     * things were being drawn on top of each other - the pointer, and
     * whatever confirmed mark happened to land on the last bar of the
     * clip - and the trader read the pair as one control.
     *
     * So the head owns that bar: paintSignals leaves it alone while a
     * replay is running (see the headIdx guard there), and the pointer
     * brackets the candle in the replay red at both ends. No label, no
     * up/down colouring and no hit box: it points at the bar the
     * transport has reached and says nothing else about it. */
    const red = chartTheme().down;
    ctx.save();
    ctx.fillStyle = red;
    // Above the high, pointing down at the candle.
    const yTop = L.yOf(row.h) - 10;
    ctx.beginPath();
    ctx.moveTo(x, yTop + 8);
    ctx.lineTo(x - 6, yTop - 2);
    ctx.lineTo(x + 6, yTop - 2);
    ctx.closePath();
    ctx.fill();
    // Below the low, pointing up at it.
    const yBot = L.yOf(row.l) + 10;
    ctx.beginPath();
    ctx.moveTo(x, yBot - 8);
    ctx.lineTo(x - 6, yBot + 2);
    ctx.lineTo(x + 6, yBot + 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /**
   * The provisional marks, on the candle that is still being written.
   *
   * Everything here says "not yet": the triangle is an outline rather
   * than a solid, the lines are dashed, and the entry price is carried
   * across the plot as a dotted guide so the trader can watch price
   * approach it while the bar is alive. A filled arrow identical to
   * the confirmed ones would be a lie - this setup can disappear
   * before the candle closes, and several of them will.
   *
   * Two rules keep it honest:
   *
   *   1. Only ever on the LAST bar. A forming mark is a statement
   *      about the present, so the moment a new candle opens it stops
   *      being drawn, whatever the engine last said.
   *   2. Only while the confirmed marks are being shown. One switch
   *      governs "signals on the chart"; a trader who turned them off
   *      did not ask for a quieter version of them.
   */
  paintLiveSignals(L) {
    if (!this.showSignals) return;
    /* ---- not during a replay ----------------------------------------
     *
     * Reported: in replay the last candle is marked with the buy and
     * sell arrows, and that is wrong. It is: those arrows say "a
     * strategy sees a setup on the bar being written NOW", and in a
     * replay the bar being written is a bar from last Tuesday. The
     * engine's forming read is about the live market, so on a
     * replaying chart it is about a different candle entirely.
     *
     * What the last candle of a replay needs is simply to be found,
     * so it gets a plain red triangle over it - a pointer, not a
     * claim, and with no word beside it to be read as a side. */
    if (this.isReplaying()) return;
    const live = this.liveSignals || [];
    if (!live.length) return;
    const rows = L.rows;
    if (!rows.length) return;
    const bars = this.bars || [];
    if (!bars.length) return;

    /* The newest bar on the chart, and it must also be the newest bar
       in view - scroll back through history and the forming mark is
       not on screen at all, which is correct: it belongs to a candle
       that is off to the right. */
    const headTime = barTime(bars[bars.length - 1].time || bars[bars.length - 1].ts);
    const lastIdx = rows.length - 1;
    const lastRow = rows[lastIdx];
    if (!headTime || !lastRow || barTime(lastRow.t) !== headTime) return;

    const ctx = this.ctx;
    const T = chartTheme();
    const x = L.xOf(lastIdx);
    let rank = 0;
    for (const sig of live) {
      /* Rule 1: it must belong to the bar still forming. Compared
         by which bar the mark FALLS IN rather than by an exact
         string, because a forming mark is timed when the strategy
         saw the setup - part-way through the candle - and an exact
         test dropped every one of them. */
      if (barTime(sig.time) !== headTime
          && this.barIndexCovering(sig.time) !== bars.length - 1) continue;
      const isBuy = sig.side === "buy" || sig.type === "buy";
      /* Yellow, and yellow whichever way the setup points.
         Asked for in these words: "a signal that is still forming
         should change to yellow". The direction is already in the
         triangle; the colour's whole job here is to say that nothing
         has been decided. Using up/down made a provisional reading
         look exactly like a placed trade. */
      const col = T.warn;
      /* Stacked, so two strategies agreeing on the same bar are two
         readable marks rather than one drawn twice. */
      const step = rank * 22;
      const anchorY = isBuy ? L.yOf(lastRow.l) + 14 + step : L.yOf(lastRow.h) - 14 - step;
      rank += 1;

      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 1.3;

      /* Nothing is drawn behind the mark. There used to be a dashed
         entry line carried from the left edge of the plot to the bar,
         and that line is the shape of an order that has been PLACED -
         it is how paintPending and paintOrders draw a real one. A
         provisional reading that paints itself like a resting order is
         making a claim it has no right to make, and it is what "behind
         it I sometimes saw that it had fired the signal" was. The
         triangle and the word are the whole mark now. */

      // Hollow triangle, dashed. Same geometry as the confirmed mark
      // so the eye reads it as the same kind of thing, same outline so
      // it never reads as the same claim.
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      if (isBuy) {
        ctx.moveTo(x, anchorY - 8);
        ctx.lineTo(x - 6, anchorY + 2);
        ctx.lineTo(x + 6, anchorY + 2);
      } else {
        ctx.moveTo(x, anchorY + 8);
        ctx.lineTo(x - 6, anchorY - 2);
        ctx.lineTo(x + 6, anchorY - 2);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // A word, because an outline on its own is not self-explaining.
      // Translated where the desk has a dictionary; the fallback is
      // short enough to survive being English on a Persian chart.
      const label = this.i18n("signal.forming", "FORMING");
      ctx.font = "9px IBM Plex Mono, Vazirmatn, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      /* The word alone, with no box around it. A bordered chip is what
         a confirmed mark wears, and wearing it twice was half the
         reason the two read the same. */
      const boxY = isBuy ? anchorY + 6 : anchorY - 20;
      ctx.fillText(label, x, boxY + 10);
      ctx.restore();

      /* Hoverable like any other mark. The card is where the strategy
         name, the stop and the target are, and a provisional setup the
         trader cannot interrogate is one they can only obey or
         ignore. `forming` rides along so the card can say so. */
      this._sigHits.push({
        x: x - 24, y: isBuy ? anchorY - 10 : anchorY - 24,
        w: 48, h: 36, cx: x, cy: anchorY,
        sig: { ...sig, forming: true },
      });
    }
  }

  /**
   * Show a signal's card without the trader hovering it, and scroll the
   * window until the mark is actually on screen.
   *
   * This is what a clicked notification calls: landing on the chart with
   * the signal somewhere off the left edge, uncarded, would answer none of
   * the questions that made the trader click.
   */
  pinSignal(sig) {
    if (!sig) return;
    this._pinned = sig;
    const total = this.rows().length;
    const idx = Number(sig.index);
    if (Number.isFinite(idx) && total) {
      const { start, end } = this.slice();
      if (idx < start + 2 || idx >= end - 2) {
        // Park it a third of the way in from the right, so the bars that
        // followed the signal - whether it worked - are visible too.
        const target = Math.round(idx + this.span / 3);
        this.offset = Math.max(0, total - target);
        this.clampOffset();
      }
    }
    this.draw();
  }

  /** Does this hit box belong to the signal that was pinned? */
  _isPinned(sig) {
    const want = this._pinned;
    if (!want) return false;
    if (want === sig) return true;
    if (want.time && sig.time) return want.time === sig.time && want.type === sig.type;
    return Number.isFinite(want.index) && want.index === sig.index && want.type === sig.type;
  }

  /** The signal under the pointer, or null. Newest wins when they overlap. */
  signalAt(x, y) {
    const hits = this._sigHits || [];
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
    }
    return null;
  }

  /**
   * The card that appears when the pointer rests on a signal.
   *
   * Everything a trader needs in order to act on the mark is here: which
   * strategy produced it, where it wanted in, where the stop and target
   * went, and what it risked to make that. Without this the arrow says
   * "buy" and nothing else, which is an instruction rather than a case.
   *
   * Drawn last, outside the plot clip, so it is never cut off by an axis.
   */
  paintSignalCard(L) {
    const hit = this._sigHover;
    if (!hit) return;
    const sig = hit.sig;
    const ctx = this.ctx;
    const T = chartTheme();
    const isBuy = sig.type === "buy" || sig.side === "buy";
    const accent = isBuy ? T.up : T.down;

    const num = (v) => (Number(v) ? this.fmtPrice(Number(v)) : "—");
    const rows = [
      [this.i18n("signal.entry", "Entry"), num(sig.entry || sig.price)],
      [this.i18n("signal.sl", "SL"), num(sig.sl)],
      [this.i18n("signal.tp", "TP"), num(sig.tp)],
    ];
    if (Number(sig.rr)) rows.push([this.i18n("signal.rr", "R:R"), Number(sig.rr).toFixed(2)]);
    if (Number(sig.confidence)) {
      rows.push([this.i18n("signal.confidence", "Confidence"), Math.round(Number(sig.confidence) * 100) + "%"]);
    }

    /* A forming setup says so in its own title. The rows underneath
       are identical to a confirmed mark's, which is exactly why the
       distinction has to be made in words as well as in dashes: the
       numbers look just as firm, and they are not. */
    const title = (isBuy ? "BUY" : "SELL") + "  " + String(sig.strategy || "").toUpperCase()
      + (sig.forming ? "  · " + this.i18n("signal.forming", "FORMING") : "");
    ctx.save();
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";

    // Wrap the reason to the card width instead of letting it run off the
    // edge. The reason is the whole point of the card for King, which says
    // which five confluences agreed.
    const maxW = 250;
    const note = sig.forming
      ? this.i18n("signal.forming_note", "On the open candle — it can still disappear.")
      : "";
    const reason = (note ? note + " " : "") + String(sig.reason || "");
    const lines = [];
    if (reason) {
      let line = "";
      for (const word of reason.split(/\s+/)) {
        const probe = line ? line + " " + word : word;
        if (ctx.measureText(probe).width > maxW - 20 && line) { lines.push(line); line = word; }
        else line = probe;
        if (lines.length >= 4) break;
      }
      if (line && lines.length < 4) lines.push(line);
    }

    const padX = 10, padY = 9, lh = 15;
    const w = maxW;
    const h = padY * 2 + 18 + rows.length * lh + (lines.length ? lines.length * 13 + 6 : 0);

    // Keep the card on the canvas whichever edge the signal is near.
    let cx = hit.cx + 16;
    let cy = hit.cy - h / 2;
    if (cx + w > L.plotR) cx = hit.cx - 16 - w;
    if (cx < L.plotL) cx = L.plotL + 4;
    cy = Math.max(L.plotT + 4, Math.min(cy, L.plotB - h - 4));

    ctx.fillStyle = T.panel;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(cx, cy, w, h, 7); ctx.fill(); ctx.stroke(); }
    else { ctx.fillRect(cx, cy, w, h); ctx.strokeRect(cx, cy, w, h); }

    let y = cy + padY + 9;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    ctx.font = "bold 11px IBM Plex Mono, Vazirmatn, monospace";
    ctx.fillText(title, cx + padX, y);
    y += 18;

    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    for (const [label, value] of rows) {
      ctx.fillStyle = T.muted;
      ctx.fillText(label, cx + padX, y);
      ctx.fillStyle = label === this.i18n("signal.sl", "SL") ? T.down
        : label === this.i18n("signal.tp", "TP") ? T.up : T.text;
      ctx.textAlign = "right";
      ctx.fillText(value, cx + w - padX, y);
      ctx.textAlign = "left";
      y += lh;
    }
    if (lines.length) {
      y += 4;
      ctx.fillStyle = T.muted;
      ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
      for (const line of lines) { ctx.fillText(line, cx + padX, y); y += 13; }
    }
    ctx.restore();
  }

  /** Translate if the desk's dictionary is around; fall back to English. */
  i18n(key, fallback) {
    try {
      /* The lexical binding, not window.I18N.

         i18n.js declares `const I18N = {...}` at the top level of a
         classic script. That is a global LEXICAL binding and never a
         property of window, so `window.I18N` was undefined on every
         desk and every label routed through here - the signal card's
         rows, the pending-order tag, the level tags on the price axis -
         silently rendered its English fallback whatever language the
         trader had chosen. Measured in the browser: typeof window.I18N
         "undefined", typeof I18N "object".

         window is still tried second, so a host that does export it
         there keeps working. */
      const src = (typeof I18N !== "undefined" && I18N && I18N.t) ? I18N
        : (typeof window !== "undefined" && window.I18N && window.I18N.t) ? window.I18N
        : null;
      if (!src) return fallback;
      if (src.has && !src.has(key)) return fallback;
      const t = src.t(key);
      return !t || t === key ? fallback : t;
    } catch (e) { return fallback; }
  }
  /**
   * The price of each level, on the price axis where prices live.
   *
   * These were opaque chips sitting inside the plot against the left
   * edge, which put three solid blocks over the oldest candles on
   * screen for the whole life of a trade. The axis already exists to
   * answer "what price is that line", and a tag there covers nothing.
   *
   * Drawn from paintAxes, outside the plot clip, so the gutter is
   * reachable. The role is only named when its name fits beside the
   * number; the tag sits on its line either way, and the line's own
   * dash and colour already say which of the three it is.
   */
  paintLevelLabels(L) {
    const ctx = this.ctx;
    const T = chartTheme();
    const gutter = L.padR - 6;
    if (gutter < 24) return;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "10px IBM Plex Mono, Vazirmatn, monospace";
    for (const pos of this.levels || []) {
      const items = [
        [Number(pos.sl || 0), T.bad, this.i18n("signal.sl", "SL")],
        [Number(pos.tp || 0), T.ok, this.i18n("signal.tp", "TP")],
        [Number(pos.price_open || 0), T.gold, String(pos.type || "POS").toUpperCase()],
      ];
      for (const [p, col, label] of items) {
        if (!p) continue;
        const y = Math.min(L.plotB - 2, Math.max(L.plotT + 2, L.yOf(p)));
        const price = this.fmtPrice(p);
        const full = label + " " + price;
        const text = ctx.measureText(full).width + 10 <= gutter ? full : price;
        ctx.fillStyle = col;
        ctx.fillRect(L.w - L.padR + 3, y - 8, gutter, 16);
        /* The tag is a solid block of the level's own colour, so the ink
           on it is picked against that colour and not against the
           panel - a theme whose target green is pale and whose text is
           white would otherwise print white on near-white. */
        ctx.fillStyle = this.inkOn(col);
        ctx.fillText(text, L.w - L.padR + 7, y);
      }
    }
    ctx.restore();
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
  }

  /** Black or white, whichever can be read on top of `col`. */
  inkOn(col) {
    const m = String(col).trim();
    let r = 0, g = 0, b = 0;
    const hex = m.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
      r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    } else {
      const parts = m.match(/-?\d+(\.\d+)?/g);
      if (!parts || parts.length < 3) return "#000";
      [r, g, b] = parts.slice(0, 3).map(Number);
    }
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "rgba(0,0,0,.82)" : "rgba(255,255,255,.95)";
  }

  /* ============================================================= shapes == */

  /** The anchors of a drawing, in the order they were placed. */
  anchorKeys(d) {
    // A position is placed with two clicks - entry, then stop - but it has
    // three things a trader needs to move: the target is an anchor too, so
    // it can be dragged and typed rather than only derived from a multiple.
    if (d.kind === "long" || d.kind === "short") return d.c ? ["a", "b", "c"] : ["a", "b"];
    const n = SHAPE_POINTS[d.kind];
    if (n === -1) return [];
    return ["a", "b", "c", "d", "e", "f", "g"].slice(0, Math.max(1, n || 2));
  }

  anchorPoints(d) {
    if (SHAPE_POINTS[d.kind] === -1) return Array.isArray(d.pts) ? d.pts : [];
    return this.anchorKeys(d).map((k) => d[k]).filter(Boolean);
  }

  /** Apply an object's own styling to the context. Returns its colour. */
  styleFor(L, d, ghost) {
    const ctx = this.ctx;
    const T = chartTheme();
    const color = d.color || T.gold;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Number(d.width) || 1.4;
    ctx.globalAlpha = ghost ? 0.65 : (d.opacity === undefined ? 1 : Number(d.opacity));
    ctx.setLineDash(DASHES[d.style] || []);
    return color;
  }

  /** Semi-transparent version of a colour, for fills. */
  wash(color, alpha) {
    const T = chartTheme();
    const hex = /^#([0-9a-f]{6})$/i.exec(String(color || ""));
    if (hex) {
      const n = parseInt(hex[1], 16);
      return "rgba(" + [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(",") + "," + alpha + ")";
    }
    return "rgba(" + T.goldT + "," + alpha + ")";
  }

  /** A small text tag with the chart's panel colour behind it. */
  tag(x, y, text, color, align) {
    const ctx = this.ctx;
    const T = chartTheme();
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    const w = ctx.measureText(text).width + 12;
    const left = align === "end" ? x - w : x;
    ctx.fillStyle = T.panel;
    ctx.fillRect(left, y - 9, w, 18);
    ctx.fillStyle = color || T.text;
    ctx.textBaseline = "middle";
    ctx.fillText(text, left + 6, y);
    ctx.textBaseline = "alphabetic";
    ctx.restore();
  }

  strokePath(points, opts) {
    const ctx = this.ctx;
    if (!points.length) return;
    ctx.beginPath();
    points.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    if (opts && opts.close) ctx.closePath();
    if (opts && opts.fill) {
      const save = ctx.fillStyle;
      ctx.fillStyle = opts.fill;
      ctx.fill();
      ctx.fillStyle = save;
    }
    ctx.stroke();
  }

  arrowHead(a, b, size) {
    const ctx = this.ctx;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const s = size || 10;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang - 0.4), b.y - s * Math.sin(ang - 0.4));
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang + 0.4), b.y - s * Math.sin(ang + 0.4));
    ctx.stroke();
  }

  /** Extend a segment to the plot edge in one or both directions. */
  extend(L, a, b, left, right) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const far = (L.plotR - L.plotL) + (L.plotB - L.plotT);
    const ux = (dx / len) * far, uy = (dy / len) * far;
    return {
      a: left ? { x: a.x - ux, y: a.y - uy } : a,
      b: right ? { x: b.x + ux, y: b.y + uy } : b,
    };
  }

  /**
   * Which visible rows the profile covers.
   *
   * One block, always - `[{i0, i1}]` in L.rows indices, clipped to
   * what is on screen - or an empty list when the span has nothing
   * visible in it.
   *
   * It used to return one block PER DAY or per week for the session
   * and periodic models, and that is the reported fault: zoom out far
   * enough and the chart filled with histograms. A profile is a
   * measurement of a range the trader chose; cutting their range up
   * and drawing the pieces is answering a question nobody asked.
   *
   * Still a list, and still called blocks, because the caller paints
   * whatever comes back and an empty span is a normal outcome - the
   * anchors can be dragged off screen - that must not be confused
   * with a block of zero bars.
   */
  vpBlocks(L, d) {
    const spec = VP_SPANS[d.kind];
    if (!spec) return [];
    const last = L.rows.length - 1;
    if (last < 0) return [];
    const ga = Number(d.a && d.a.gi);
    const gb = Number(d.b && d.b.gi);
    if (!Number.isFinite(ga)) return [];
    // A profile saved by one of the automatic models may carry only
    // one anchor. Treat the missing end as the newest bar, which is
    // where "anchored" and "visible" were both reading to; the trader
    // can then drag it, which they never could before.
    /* Extend right: keep taking bars past the second anchor, including
       every new one as it prints. TradingView's own option, and the
       one a trader reaches for when the range they drew is still
       running - without it the profile of "this morning" stops being
       the profile of this morning at the next candle. */
    const end2 = d.vpExtend ? L.start + last
      : (Number.isFinite(gb) ? gb : L.start + last);
    let i0 = Math.min(ga, end2) - L.start;
    let i1 = Math.max(ga, end2) - L.start;
    if (i1 < 0 || i0 > last) return [];
    i0 = Math.max(0, i0);
    i1 = Math.min(last, i1);
    if (i1 < i0) return [];
    return [{ i0, i1 }];
  }

  /**
   * The price band a profile covers: its height.
   *
   * Two modes, and the default is the one every profile tool has:
   * the band is whatever the bars in the range reached, so the
   * histogram describes all of them. `vpFit === false` means the
   * trader has set the height by hand - dragged a corner, or simply
   * moved the drawing - and from then on the band is theirs and the
   * bars are clipped into it.
   *
   * Clipping rather than rescaling is the honest half: a bar that
   * pokes out of the band contributes only the part inside it (see
   * volumeProfile), so narrowing the height answers "what traded in
   * THIS band" instead of redrawing the same profile smaller.
   */
  vpBand(L, d, block) {
    if (d && d.vpFit === false) {
      const pa = Number(d.a && d.a.p), pb = Number(d.b && d.b.p);
      if (Number.isFinite(pa) && Number.isFinite(pb) && pa !== pb) {
        return { lo: Math.min(pa, pb), hi: Math.max(pa, pb), manual: true };
      }
    }
    let lo = Infinity, hi = -Infinity;
    for (let i = block.i0; i <= block.i1; i++) {
      const r = L.rows[i];
      if (!r) continue;
      const h = Number(r.h), l = Number(r.l);
      if (Number.isFinite(h) && h > hi) hi = h;
      if (Number.isFinite(l) && l < lo) lo = l;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
    return { lo, hi, manual: false };
  }

  /**
   * One block of a volume profile, drawn as a horizontal histogram.
   *
   * The bars grow from the block's own edge - the span the trader
   * drew - so the histogram sits over the bars it describes and
   * travels with them.
   */
  paintVolumeProfile(L, d, block, color) {
    const ctx = this.ctx;
    const T = chartTheme();
    const rows = L.rows.slice(block.i0, block.i1 + 1);
    const band = this.vpBand(L, d, block);
    if (!band) return;
    /* Row height, two ways of asking for it. "Number of rows" is the
       readable one and the default; "ticks per row" is the one that
       makes a level reproducible, because the rows mean the same
       thing whatever the span happens to be. */
    const byTicks = d.vpLayout === "ticks";
    const prof = volumeProfile(rows, d.vpRows || 24, {
      lo: band.lo, hi: band.hi,
      ticks: byTicks ? Number(d.vpTicks) || 0 : 0,
    });
    if (!prof || !prof.max) return;
    const share = (Number(d.vpValueArea) || 70) / 100;
    const va = valueArea(prof, share);

    /* The span the histogram covers IS the line the trader drew.
     *
     * Reported: "the volume profile does not line up with the line it
     * was drawn with - make it line up, exactly." It did not: the
     * block was measured from the OUTER EDGES of the first and last
     * bars it touches, while the line runs between the two anchors
     * themselves. On a wide bar that is half a candle of daylight at
     * each end, which on a short span is most of the drawing - the
     * comb sat beside its own line rather than over it.
     *
     * For a profile with two anchors the ends are now taken from the
     * anchors, which is where the line's own endpoints are computed
     * from, so the two cannot disagree. A profile that is still
     * following new bars keeps the bar edge at the running end,
     * because that end has no anchor to sit on; and the one-anchor
     * models (visible range, session) keep the bar edges, which is
     * what their span means. */
    let blockL = L.xOf(block.i0) - L.bw / 2;
    let blockR = L.xOf(block.i1) + L.bw / 2;
    const spec = VP_SPANS[d.kind] || {};
    if (spec.anchors === 2) {
      const pa = this.xyOf(L, d.a);
      const pb = d.vpExtend ? null : this.xyOf(L, d.b);
      const xs = [pa && pa.x, pb && pb.x].filter(Number.isFinite);
      if (xs.length === 2) {
        blockL = Math.min(xs[0], xs[1]);
        blockR = Math.max(xs[0], xs[1]);
      } else if (xs.length === 1) {
        /* One end anchored, the other running: the anchored end is
           exact and the other stays with the newest bar. */
        if (xs[0] <= blockR) blockL = Math.min(xs[0], blockR);
        else blockR = Math.max(xs[0], blockL);
      }
    }
    const right = Boolean(d.vpRight);
    const pct = Math.max(5, Math.min(100, Number(d.vpWidth) || 40)) / 100;
    /* The histogram is a share of the span the trader drew, and it
       grows from that span's own edge. Floored at 24px so a profile
       over a handful of candles is legible rather than a sliver. */
    const room = Math.max(24, blockR - blockL);
    const full = room * pct;
    const baseX = right ? blockR : blockL;
    const dir = right ? -1 : 1;
    /* What each row shows. Up/Down is the default and the one most
       profiles are read in; Total is one bar.
       Delta is gone - the drawing and the reading both. It was asked
       for, built, and then asked for again the other way: "remove
       the delta profile". What is left is the profile itself. */
    const mode = d.vpVolume === "total" || d.vpSplit === false ? "total" : "updown";
    const scale = prof.max || 1;
    const yTop = (price) => L.yOf(price);
    const boxTop = yTop(prof.hi);
    const boxBot = yTop(prof.lo);

    ctx.save();
    ctx.setLineDash([]);
    /* ---- the plate behind the histogram -----------------------------
     *
     * Asked for: "put a dark background behind the volume profiles so
     * the bars show up better."
     *
     * There was a plate, and it was two things wrong. It was opt-in
     * (d.vpBox), so by default the comb was drawn straight over the
     * candles and every row had a different backdrop - a row crossing
     * a bright candle body read as a different colour from the row
     * above it crossing a wick. And when it was turned on it was a
     * ten-percent wash of the profile's OWN colour, which lightens
     * the area it is supposed to be separating.
     *
     * So: on unless the trader turns it off, and a dark panel rather
     * than a tint of the histogram. Dark in both cuts of the theme -
     * on a light desk a near-black plate at low alpha still reads as
     * "this region belongs to the drawing" and still gives a
     * coloured bar something constant to sit on, which is the whole
     * job. A hairline edge so the plate has a boundary instead of
     * fading into the candles, and the whole thing is drawn before
     * the value area and the rows, so it is underneath them. */
    if (d.vpBox !== false) {
      const op = d.opacity === undefined ? 1 : Number(d.opacity);
      const px = Math.min(baseX, baseX + dir * full);
      const py = Math.min(boxTop, boxBot);
      const pw = full;
      const ph = Math.abs(boxBot - boxTop);
      ctx.save();
      ctx.globalAlpha = (T.light ? 0.5 : 0.62) * op;
      ctx.fillStyle = T.light ? "#1b1f28" : "#070a10";
      ctx.fillRect(px, py, pw, ph);
      ctx.globalAlpha = 0.5 * op;
      ctx.strokeStyle = T.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(px) + 0.5, Math.round(py) + 0.5,
        Math.round(pw) - 1, Math.round(ph) - 1);
      ctx.restore();
    }
    for (let i = 0; i < prof.n; i++) {
      const v = prof.total[i];
      if (!v) continue;
      const y0 = yTop(prof.lo + (i + 1) * prof.step);
      const y1 = yTop(prof.lo + i * prof.step);
      const h = Math.max(1, Math.abs(y1 - y0) - 1);
      const y = Math.min(y0, y1);
      const w = (Math.abs(v) / scale) * full;
      const inVa = (prof.lo + (i + 0.5) * prof.step) >= va.low
        && (prof.lo + (i + 0.5) * prof.step) <= va.high;
      // Inside the value area the bar is solid; outside it is washed
      // out. That is the whole reading of a profile at a glance - the
      // band where business was done, against the tails where it was
      // not - and a uniform colour throws it away.
      ctx.globalAlpha = (d.opacity === undefined ? 1 : Number(d.opacity)) * (inVa ? 0.85 : 0.38);
      if (mode === "updown") {
        const upW = w * (prof.up[i] / (prof.total[i] || 1));
        ctx.fillStyle = T.up;
        ctx.fillRect(dir > 0 ? baseX : baseX - upW, y, upW, h);
        ctx.fillStyle = T.down;
        const dw = w - upW;
        ctx.fillRect(dir > 0 ? baseX + upW : baseX - w, y, dw, h);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(dir > 0 ? baseX : baseX - w, y, w, h);
      }
    }
    ctx.globalAlpha = d.opacity === undefined ? 1 : Number(d.opacity);

    /* The three lines every profile is read for. Drawn across the
       block, not across the chart: a POC extended to the right edge
       would be read as a level that holds now, which is a claim this
       drawing is not making. */
    const lineL = blockL;
    const lineR = blockR;
    const line = (price, col, dash, label) => {
      if (!Number.isFinite(price)) return;
      const y = L.yOf(price);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.setLineDash(dash);
      ctx.lineWidth = Number(d.width) || 1.4;
      ctx.beginPath(); ctx.moveTo(lineL, y); ctx.lineTo(lineR, y); ctx.stroke();
      ctx.restore();
      if (label && d.vpLabels !== false) {
        this.tag(right ? lineL + 4 : lineR - 4, y, label, col, right ? "start" : "end");
      }
    };

    /* Where those levels WERE, bar by bar, before they settled.
       Drawn under the finished levels so the finished ones stay the
       loudest thing on the drawing - the developing line is context,
       not the answer. */
    if (d.vpDevPoc || d.vpDevVa) {
      const dev = developingProfile(rows, d.vpRows || 24, {
        lo: band.lo, hi: band.hi, share,
        ticks: byTicks ? Number(d.vpTicks) || 0 : 0,
      });
      const stair = (pick, col) => {
        if (dev.length < 2) return;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.55 * (d.opacity === undefined ? 1 : Number(d.opacity));
        ctx.lineWidth = 1.2;
        ctx.setLineDash([]);
        ctx.beginPath();
        let started = false;
        for (const pt of dev) {
          const price = pick(pt);
          if (!Number.isFinite(price)) continue;
          const x = L.xOf(block.i0 + pt.i);
          const y = L.yOf(price);
          if (!started) { ctx.moveTo(x, y); started = true; continue; }
          // A step, not a slope: the level did not drift between two
          // samples, it held and then jumped.
          ctx.lineTo(x, ctx.__vpLastY === undefined ? y : ctx.__vpLastY);
          ctx.lineTo(x, y);
          ctx.__vpLastY = y;
        }
        ctx.stroke();
        ctx.restore();
        delete ctx.__vpLastY;
      };
      if (d.vpDevVa) {
        stair((pt) => pt.high, color);
        stair((pt) => pt.low, color);
      }
      if (d.vpDevPoc) stair((pt) => pt.poc, T.gold);
    }

    if (d.vpPoc !== false) line(prof.pocPrice, T.gold, [], "POC " + this.fmtPrice(prof.pocPrice));
    if (d.vpVa !== false) {
      line(va.high, color, [5, 4], "VAH " + this.fmtPrice(va.high));
      line(va.low, color, [5, 4], "VAL " + this.fmtPrice(va.low));
    }

    /* The box this profile occupies, and the grips that resize it.
     *
     * Only while the drawing is selected. A profile has no outline of
     * its own - it is a comb of bars over candles - so without this
     * there is nothing to say which bars and which prices were
     * picked, and nothing to take hold of but the two corners. */
    this._vpGrips = this._vpGrips || {};
    this._vpBox = this._vpBox || {};
    this._vpBox[d.id] = {
      lo: prof.lo, hi: prof.hi,
      x0: Math.min(blockL, blockR), x1: Math.max(blockL, blockR),
      yTop: Math.min(boxTop, boxBot), yBot: Math.max(boxTop, boxBot),
    };
    delete this._vpGrips[d.id];
    if (this.selected && this.selected.id === d.id && !d.locked) {
      const bx = this._vpBox[d.id];
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(bx.x0, bx.yTop, bx.x1 - bx.x0, bx.yBot - bx.yTop);
      ctx.restore();

      const midX = (bx.x0 + bx.x1) / 2;
      const grips = {
        // The histogram's own width, as a share of the span.
        vpw: { x: baseX + dir * full, y: (bx.yTop + bx.yBot) / 2, kind: "v" },
        // The top and bottom of the band. Dragging either sets the
        // height by hand and stops it following the bars.
        vpt: { x: midX, y: bx.yTop, kind: "h" },
        vpb: { x: midX, y: bx.yBot, kind: "h" },
      };
      ctx.save();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.fillStyle = T.panel;
      ctx.lineWidth = 1.5;
      for (const g of Object.values(grips)) {
        ctx.beginPath();
        if (g.kind === "v") ctx.rect(g.x - 3, g.y - 9, 6, 18);
        else ctx.rect(g.x - 9, g.y - 3, 18, 6);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      // Kept in pixels for the hit test, which works in pixels. It is
      // recomputed on every paint, so it can never describe a stale
      // position the way a cached price would.
      this._vpGrips[d.id] = grips;
    }
    ctx.restore();
  }

  paintShape(L, d, ghost) {
    const ctx = this.ctx;
    const T = chartTheme();
    ctx.save();
    const color = this.styleFor(L, d, ghost);
    const kind = d.kind;
    const P = this.anchorPoints(d).map((pt) => this.xyOf(L, pt)).filter(Boolean);
    const a = P[0], b = P[1], c = P[2];

    /* ---- volume profiles ----------------------------------------------
       First, because they are the only drawing that reads the series
       rather than only its own anchors, and because an empty block is
       a normal outcome that must not fall through to a line routine. */
    if (isVolumeProfile(kind)) {
      const blocks = this.vpBlocks(L, d);
      blocks.forEach((bl) => this.paintVolumeProfile(L, d, bl, color));
      /* The line the trader drew, kept.
       *
       * Asked for: "I want the volume profile drawn more precisely -
       * first a line I draw across the candles, and then its profile,
       * and the line stays." It is the right way round: the histogram
       * is an answer about a stretch of the chart, and until the
       * stretch is visible on the chart the answer is floating beside
       * the bars with nothing tying it to them. The segment runs
       * between the two anchors at the prices they were placed at, so
       * dragging either end both moves the line and re-cuts the
       * profile, and the two ends carry a dot each so they can be
       * found and grabbed. */
      if (a && b && d.vpLine !== false) {
        /* Precisely, which it was not.
         *
         * Reported: "the line drawn with the volume profile has to be
         * more exact." Three things were making it approximate:
         * setLineDash([]) ran AFTER the stroke, so the segment was
         * painted with whatever dash pattern the drawing's style
         * carried - a dashed line cannot mark a level to the pixel;
         * the alpha was knocked back to 0.9, which softens a
         * one-pixel line into a two-pixel smear; and the endpoints
         * came through at fractional device coordinates, so a
         * horizontal cut landed half on one row of pixels and half on
         * the next. Dash off and alpha full before the stroke, the
         * ends snapped to the pixel grid for the width being used,
         * and the two grab dots drawn on the same snapped points so
         * the handle sits exactly where the line ends. */
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineCap = "butt";
        ctx.lineJoin = "miter";
        ctx.globalAlpha = 1;
        const w = Math.max(1, Number(d.width) || 1.4);
        ctx.lineWidth = w;
        /* An odd-width stroke straddles its path, so it is crisp on a
           half pixel and blurred on a whole one; an even one is the
           other way round. */
        const half = Math.round(w) % 2 === 1 ? 0.5 : 0;
        const snap = (pt) => ({ ...pt, x: Math.round(pt.x) + half, y: Math.round(pt.y) + half });
        const a2 = snap(a), b2 = snap(b);
        this.strokePath([a2, b2]);
        ctx.fillStyle = color;
        [a2, b2].forEach((pt) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      }
      // No blocks means the anchor is off screen or the window holds
      // no bars. Nothing is drawn, and the anchor handle the caller
      // paints is what keeps the drawing findable.
      ctx.restore();
      return;
    }

    /* ---- horizontals and verticals ------------------------------------ */
    if (kind === "hline" || kind === "hray" || kind === "priceline") {
      if (a) {
        const y = L.yOf(d.a.p);
        ctx.beginPath();
        ctx.moveTo(kind === "hray" ? a.x : L.plotL, y);
        ctx.lineTo(L.plotR, y);
        ctx.stroke();
        // Every price line now says what price it is. A horizontal line
        // with no number is a line the trader has to read off the axis by
        // eye, which is exactly the measurement they drew it to avoid.
        if (d.showPrice !== false) this.tag(L.plotR, y, this.fmtPrice(d.a.p), color, "end");
      }
    } else if (kind === "vline" || kind === "dateline") {
      if (a) {
        ctx.beginPath(); ctx.moveTo(a.x, L.plotT); ctx.lineTo(a.x, L.plotB); ctx.stroke();
        if (kind === "dateline" && d.a.t) this.tag(a.x, L.plotT + 10, String(d.a.t).slice(5, 16), color);
      }
    } else if (kind === "crossline") {
      if (a) {
        const y = L.yOf(d.a.p);
        ctx.beginPath();
        ctx.moveTo(L.plotL, y); ctx.lineTo(L.plotR, y);
        ctx.moveTo(a.x, L.plotT); ctx.lineTo(a.x, L.plotB);
        ctx.stroke();
        if (d.showPrice !== false) this.tag(L.plotR, y, this.fmtPrice(d.a.p), color, "end");
      }

    /* ---- straight lines ------------------------------------------------ */
    } else if (kind === "trend" || kind === "ray" || kind === "extended" ||
               kind === "arrow" || kind === "infoline" || kind === "measure") {
      if (a && b) {
        const seg = this.extend(L, a, b,
          kind === "extended" || d.extendL, kind === "ray" || kind === "extended" || d.extendR);
        this.strokePath([seg.a, seg.b]);
        if (kind === "arrow") this.arrowHead(a, b, 11);
        // A sloped line has a different price at every x, so the number
        // that means something is the one where it leaves the chart - the
        // level it is pointing at, which is why it was drawn.
        if (kind !== "measure" && kind !== "infoline" && d.showPrice !== false) {
          const far = seg.b.x >= seg.a.x ? seg.b : seg.a;
          const ex = Math.max(L.plotL + 8, Math.min(L.plotR, far.x));
          const t = (ex - seg.a.x) / ((seg.b.x - seg.a.x) || 1);
          const ey = Math.max(L.plotT + 9, Math.min(L.plotB - 9, seg.a.y + t * (seg.b.y - seg.a.y)));
          this.tag(ex, ey, this.fmtPrice(L.pOf(ey)), color, "end");
        }
        if (kind === "measure" || kind === "infoline") {
          const dp = d.b.p - d.a.p;
          const bars = Math.abs((d.b.gi || 0) - (d.a.gi || 0));
          const pct = d.a.p ? (dp / d.a.p) * 100 : 0;
          this.tag((a.x + b.x) / 2, (a.y + b.y) / 2 - 14,
            this.fmtPrice(dp) + "  " + pct.toFixed(2) + "%  " + bars + "b",
            dp >= 0 ? T.up : T.down);
        }
      }

    /* ---- channels ------------------------------------------------------ */
    } else if (kind === "parallel" || kind === "channel" || kind === "flatchannel" || kind === "disjoint") {
      if (a && b) {
        this.strokePath([a, b]);
        const third = kind === "disjoint" ? P[2] : c;
        if (third) {
          const dx = kind === "flatchannel" ? 0 : b.x - a.x;
          const dy = kind === "flatchannel" ? 0 : b.y - a.y;
          const c2 = kind === "disjoint" && P[3]
            ? P[3]
            : { x: third.x + (kind === "flatchannel" ? (b.x - a.x) : dx), y: third.y + dy };
          this.strokePath([third, c2]);
          if (d.fill !== false) {
            ctx.save();
            ctx.fillStyle = this.wash(color, 0.08);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
            ctx.lineTo(c2.x, c2.y); ctx.lineTo(third.x, third.y);
            ctx.closePath(); ctx.fill();
            ctx.restore();
          }
          if (kind === "channel") {
            ctx.save();
            ctx.globalAlpha = 0.5;
            this.strokePath([{ x: (a.x + third.x) / 2, y: (a.y + third.y) / 2 },
              { x: (b.x + c2.x) / 2, y: (b.y + c2.y) / 2 }]);
            ctx.restore();
          }
        }
      }
    } else if (kind === "regression") {
      if (a && b) {
        // A real least-squares fit over the bars between the two anchors,
        // with one and two standard deviations either side.
        const i0 = Math.max(0, Math.min(d.a.gi, d.b.gi) - L.start);
        const i1 = Math.min(L.rows.length - 1, Math.max(d.a.gi, d.b.gi) - L.start);
        const fitRows = L.rows.slice(i0, i1 + 1);
        const lib = (typeof window !== "undefined" && window.AurionSeries) || null;
        const reg = lib && fitRows.length > 1 ? lib.regression(fitRows) : null;
        if (reg) {
          const y0 = L.yOf(reg.intercept);
          const y1 = L.yOf(reg.intercept + reg.slope * (fitRows.length - 1));
          const x0 = L.xOf(i0), x1 = L.xOf(i1);
          this.strokePath([{ x: x0, y: y0 }, { x: x1, y: y1 }]);
          [1, 2].forEach((k) => {
            ctx.save();
            ctx.globalAlpha = (ctx.globalAlpha || 1) * (k === 1 ? 0.75 : 0.45);
            ctx.setLineDash([4, 4]);
            [1, -1].forEach((sgn) => {
              this.strokePath([
                { x: x0, y: L.yOf(reg.intercept + sgn * k * reg.sigma) },
                { x: x1, y: L.yOf(reg.intercept + reg.slope * (fitRows.length - 1) + sgn * k * reg.sigma) },
              ]);
            });
            ctx.restore();
          });
          this.tag(x1, y1 - 12, (reg.slope >= 0 ? "+" : "") + this.fmtPrice(reg.slope) + "/bar", color, "end");
        }
      }
    } else if (kind === "pitchfork" || kind === "schiff" || kind === "modschiff") {
      if (a && b && c) {
        // Schiff moves the handle's origin to the midpoint of A-B; the
        // modified version puts it halfway along the handle instead.
        let origin = a;
        if (kind === "schiff") origin = { x: a.x, y: (a.y + b.y) / 2 };
        if (kind === "modschiff") origin = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const mid = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
        const dx = mid.x - origin.x, dy = mid.y - origin.y;
        const len = Math.hypot(dx, dy) || 1;
        const far = ((L.plotR - L.plotL) + (L.plotB - L.plotT)) / len;
        const proj = (p) => ({ x: p.x + dx * far, y: p.y + dy * far });
        this.strokePath([origin, mid]);
        [[origin, mid], [b, proj(b)], [c, proj(c)]].forEach(([s, e], i) => {
          ctx.save();
          if (i) ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.85;
          this.strokePath([s, i ? e : proj(origin)]);
          ctx.restore();
        });
        if (d.fill !== false) {
          ctx.save();
          ctx.fillStyle = this.wash(color, 0.06);
          ctx.beginPath();
          ctx.moveTo(b.x, b.y); ctx.lineTo(proj(b).x, proj(b).y);
          ctx.lineTo(proj(c).x, proj(c).y); ctx.lineTo(c.x, c.y);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      }

    /* ---- fibonacci ----------------------------------------------------- */
    } else if (kind === "fib" || kind === "fibext" || kind === "fibchannel") {
      const levels = this.fibLevels(d);
      if (a && b) {
        const base = kind === "fibext" && c ? c : a;
        const from = kind === "fibext" && c ? d.c.p : d.a.p;
        const to = kind === "fibext" && c ? d.c.p + (d.b.p - d.a.p) : d.b.p;
        const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
        const tail = Math.min(L.plotR, x1 + (x1 - x0) * 0.38);
        if (kind === "fibchannel" && c) {
          // Levels run parallel to the A-B line instead of flat.
          const dyc = c.y - a.y;
          levels.forEach((lv) => {
            const off = dyc * lv.value;
            ctx.save();
            ctx.strokeStyle = lv.color || color;
            ctx.globalAlpha = (ctx.globalAlpha || 1) * (lv.strong ? 1 : 0.75);
            this.strokePath([{ x: a.x, y: a.y + off }, { x: b.x, y: b.y + off }]);
            ctx.restore();
            ctx.fillStyle = T.fib;
            ctx.fillText(lv.label, b.x + 4, b.y + off - 3);
          });
        } else {
          for (let i = 0; i < levels.length - 1 && d.fill !== false; i++) {
            const yA = L.yOf(from + (to - from) * levels[i].value);
            const yB = L.yOf(from + (to - from) * levels[i + 1].value);
            ctx.save();
            ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.5;
            ctx.fillStyle = this.wash(levels[i].color || color, i % 2 ? 0.05 : 0.09);
            ctx.fillRect(x0, Math.min(yA, yB), tail - x0, Math.abs(yB - yA));
            ctx.restore();
          }
          levels.forEach((lv) => {
            const p = from + (to - from) * lv.value;
            const y = L.yOf(p);
            ctx.save();
            ctx.strokeStyle = lv.color || color;
            ctx.lineWidth = lv.strong ? 1.7 : 1;
            this.strokePath([{ x: x0, y }, { x: tail, y }]);
            ctx.restore();
            ctx.fillStyle = T.fib;
            ctx.fillText(lv.label + "  " + this.fmtPrice(p), x0 + 6, y - 3);
          });
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.55;
          this.strokePath(kind === "fibext" && c ? [a, b, c] : [a, b]);
          ctx.restore();
        }
      }
    } else if (kind === "fibtime") {
      if (a && b) {
        const span = (b.x - a.x) || 1;
        this.fibLevels(d).forEach((lv) => {
          const x = a.x + span * lv.value;
          ctx.save();
          ctx.strokeStyle = lv.color || color;
          ctx.lineWidth = lv.strong ? 1.6 : 1;
          this.strokePath([{ x, y: L.plotT }, { x, y: L.plotB }]);
          ctx.restore();
          ctx.fillStyle = T.fib;
          ctx.fillText(lv.label, x + 4, L.plotT + 12);
        });
      }
    } else if (kind === "fibcircle" || kind === "fibarc" || kind === "fibspiral") {
      if (a && b) {
        const r = Math.hypot(b.x - a.x, b.y - a.y);
        if (kind === "fibspiral") {
          // A golden spiral out of quarter arcs, growing by phi each turn.
          const phi = 1.618033988749;
          ctx.beginPath();
          let rad = r / Math.pow(phi, 4);
          let cx = a.x, cy = a.y, ang = 0;
          for (let i = 0; i < 8; i++) {
            ctx.arc(cx, cy, rad, ang, ang + Math.PI / 2);
            const nx = cx + Math.cos(ang + Math.PI / 2) * rad;
            const ny = cy + Math.sin(ang + Math.PI / 2) * rad;
            const nr = rad * phi;
            cx = nx - Math.cos(ang + Math.PI / 2) * nr;
            cy = ny - Math.sin(ang + Math.PI / 2) * nr;
            rad = nr;
            ang += Math.PI / 2;
          }
          ctx.stroke();
        } else {
          this.fibLevels(d).forEach((lv) => {
            if (!lv.value) return;
            ctx.save();
            ctx.strokeStyle = lv.color || color;
            ctx.lineWidth = lv.strong ? 1.6 : 1;
            ctx.beginPath();
            if (kind === "fibarc") ctx.arc(a.x, a.y, r * lv.value, Math.PI, Math.PI * 2);
            else ctx.arc(a.x, a.y, r * lv.value, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
            ctx.fillStyle = T.fib;
            ctx.fillText(lv.label, a.x + r * lv.value + 3, a.y - 3);
          });
        }
      }
    } else if (kind === "fibwedge") {
      if (a && b && c) {
        this.fibLevels(d).forEach((lv) => {
          ctx.save();
          ctx.strokeStyle = lv.color || color;
          this.strokePath([a, { x: b.x + (c.x - b.x) * lv.value, y: b.y + (c.y - b.y) * lv.value }]);
          ctx.restore();
        });
      }

    /* ---- gann ---------------------------------------------------------- */
    } else if (kind === "gannfan") {
      if (a && b) {
        const ratios = [[1, 1], [1, 2], [2, 1], [1, 3], [3, 1], [1, 4], [4, 1], [1, 8], [8, 1]];
        const dx = b.x - a.x, dy = b.y - a.y;
        ratios.forEach(([rx, ry], i) => {
          ctx.save();
          ctx.globalAlpha = (ctx.globalAlpha || 1) * (rx === ry ? 1 : 0.6);
          ctx.lineWidth = rx === ry ? 1.7 : 1;
          const k = 6;
          this.strokePath([a, { x: a.x + dx * (rx / ry) * k, y: a.y + dy * k }]);
          ctx.restore();
          if (rx === ry) this.tag(a.x + dx, a.y + dy, "1×1", color);
        });
      }
    } else if (kind === "gannbox" || kind === "gannsquare") {
      if (a && b) {
        const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
        const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        const parts = kind === "gannsquare" ? [0.25, 0.5, 0.75] : [0.25, 0.382, 0.5, 0.618, 0.75];
        ctx.save();
        ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.55;
        parts.forEach((p) => {
          this.strokePath([{ x: x0 + (x1 - x0) * p, y: y0 }, { x: x0 + (x1 - x0) * p, y: y1 }]);
          this.strokePath([{ x: x0, y: y0 + (y1 - y0) * p }, { x: x1, y: y0 + (y1 - y0) * p }]);
        });
        if (kind === "gannsquare") {
          this.strokePath([{ x: x0, y: y1 }, { x: x1, y: y0 }]);
          this.strokePath([{ x: x0, y: y0 }, { x: x1, y: y1 }]);
        }
        ctx.restore();
      }

    /* ---- geometry ------------------------------------------------------ */
    } else if (kind === "rect" || kind === "daterange" || kind === "pricerange") {
      if (a && b) {
        let x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        let w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
        if (kind === "daterange") { y = L.plotT; h = L.plotB - L.plotT; }
        if (kind === "pricerange") { x = L.plotL; w = L.plotR - L.plotL; }
        if (d.fill !== false) {
          ctx.save();
          ctx.fillStyle = this.wash(color, 0.12);
          ctx.fillRect(x, y, w, h);
          ctx.restore();
        }
        ctx.strokeRect(x, y, w, h);
        if (kind === "pricerange" || kind === "daterange") {
          const dp = d.b.p - d.a.p;
          const pct = d.a.p ? (dp / d.a.p) * 100 : 0;
          const bars = Math.abs((d.b.gi || 0) - (d.a.gi || 0));
          const text = kind === "pricerange"
            ? this.fmtPrice(Math.abs(dp)) + "  " + Math.abs(pct).toFixed(2) + "%"
            : bars + " bars";
          this.tag(x + 8, y + h / 2, text, dp >= 0 ? T.up : T.down);
        }
      }
    } else if (kind === "rotrect") {
      if (a && b) {
        const c3 = c || b;
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const off = c ? ((c3.x - b.x) * nx + (c3.y - b.y) * ny) : 0;
        this.strokePath([
          a, b, { x: b.x + nx * off, y: b.y + ny * off }, { x: a.x + nx * off, y: a.y + ny * off },
        ], { close: true, fill: d.fill !== false ? this.wash(color, 0.1) : null });
      }
    } else if (kind === "circle") {
      if (a && b) {
        const r = Math.max(3, Math.hypot(b.x - a.x, b.y - a.y));
        ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
        if (d.fill !== false) { ctx.save(); ctx.fillStyle = this.wash(color, 0.1); ctx.fill(); ctx.restore(); }
        ctx.stroke();
      }
    } else if (kind === "ellipse") {
      if (a && b) {
        ctx.beginPath();
        ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2,
          Math.max(2, Math.abs(b.x - a.x) / 2), Math.max(2, Math.abs(b.y - a.y) / 2), 0, 0, Math.PI * 2);
        if (d.fill !== false) { ctx.save(); ctx.fillStyle = this.wash(color, 0.1); ctx.fill(); ctx.restore(); }
        ctx.stroke();
      }
    } else if (kind === "triangle") {
      if (a && b) {
        this.strokePath(c ? [a, b, c] : [a, b],
          { close: Boolean(c), fill: c && d.fill !== false ? this.wash(color, 0.1) : null });
      }
    } else if (kind === "arc" || kind === "curve" || kind === "doublecurve") {
      if (a && b) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        if (c) ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
        else ctx.lineTo(b.x, b.y);
        ctx.stroke();
        if (kind === "doublecurve" && P[3]) {
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.quadraticCurveTo(P[3].x, P[3].y, P[3].x, P[3].y);
          ctx.stroke();
        }
      }
    } else if (kind === "polyline" || kind === "polygon" || kind === "path") {
      const pts = (d.pts || []).map((p) => this.xyOf(L, p)).filter(Boolean);
      if (pts.length > 1) {
        this.strokePath(pts, {
          close: kind === "polygon",
          fill: kind === "polygon" && d.fill !== false ? this.wash(color, 0.1) : null,
        });
        if (kind === "path") this.arrowHead(pts[pts.length - 2], pts[pts.length - 1], 10);
      }

    /* ---- positions and risk ------------------------------------------- */
    } else if (kind === "long" || kind === "short") {
      if (a && b) this.paintPosition(L, d, a, b, kind === "long");

    /* ---- patterns ------------------------------------------------------ */
    } else if (SHAPE_LABELS[kind]) {
      this.paintPattern(L, d, P, color);

    /* ---- annotation ---------------------------------------------------- */
    } else if (kind === "text" || kind === "emoji" || kind === "note" ||
               kind === "label" || kind === "pricelabel" || kind === "flag") {
      if (a) this.paintAnnotation(L, d, a, color);
    } else if (kind === "callout") {
      if (a && b) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        this.strokePath([a, b]);
        ctx.restore();
        this.paintAnnotation(L, d, b, color);
      }

    /* ---- freehand ------------------------------------------------------ */
    } else if (kind === "brush" || kind === "highlighter" || kind === "freearrow") {
      const pts = (d.pts || []).map((p) => this.xyOf(L, p)).filter(Boolean);
      if (pts.length > 1) {
        ctx.save();
        if (kind === "highlighter") {
          ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.3;
          ctx.lineWidth = Math.max(8, (Number(d.width) || 1.4) * 8);
          ctx.lineCap = "round";
        }
        ctx.lineJoin = "round";
        // Quadratic smoothing through the midpoints: a freehand line drawn
        // with a mouse is a staircase without it.
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        ctx.stroke();
        ctx.restore();
        if (kind === "freearrow") this.arrowHead(pts[pts.length - 2], pts[pts.length - 1], 12);
      }
    }

    /* ---- the handles --------------------------------------------------- */
    if (!ghost && this.selected === d) {
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      const pts = SHAPE_POINTS[kind] === -1 ? [] : P;
      pts.forEach((pt) => {
        ctx.fillStyle = d.locked ? T.muted : T.text;
        ctx.strokeStyle = T.panel;
        ctx.lineWidth = 1.5;
        // Draw the handle the size it can actually be grabbed at, so the
        // target the trader aims for is the target shapeAt() tests.
        const r = this.coarse ? 9 : 4.5;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      });
    }
    ctx.restore();
  }

  /** The level table for a fib tool: its own, or the default for its kind. */
  fibLevels(d) {
    const T = chartTheme();
    if (Array.isArray(d.levels) && d.levels.length) {
      return d.levels.filter((l) => l && l.visible !== false).map((l) => ({
        value: Number(l.value),
        label: l.label || (Number(l.value) * 100).toFixed(1) + "%",
        strong: Boolean(l.strong),
        color: l.color || "",
      }));
    }
    const sets = {
      fib: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1],
      fibext: [0, 0.618, 1, 1.272, 1.618, 2, 2.618],
      fibchannel: [0, 0.382, 0.5, 0.618, 1, 1.618],
      fibtime: [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618],
      fibcircle: [0.236, 0.382, 0.5, 0.618, 1],
      fibarc: [0.382, 0.5, 0.618, 1],
      fibwedge: [0.236, 0.382, 0.5, 0.618, 1],
    };
    const strong = { 0.5: 1, 0.618: 1, 1.618: 1 };
    return (sets[d.kind] || sets.fib).map((v) => ({
      value: v,
      label: (v * 100).toFixed(1).replace(/\.0$/, "") + "%",
      strong: Boolean(strong[v]),
      color: strong[v] ? T.up : "",
    }));
  }

  /**
   * A long or short position.
   *
   * Entry and stop come from the two anchors; the target is projected at the
   * object's own reward multiple. The zones are drawn to scale, so a trade
   * with a bad ratio looks bad before the numbers are read. The numbers
   * describe the drawing, not a forecast - nothing here is an outcome.
   */
  paintPosition(L, d, a, b, long) {
    const ctx = this.ctx;
    const T = chartTheme();
    const entry = d.a.p;
    const stop = d.b.p;
    const risk = Math.abs(entry - stop);
    const rr = Number(d.rr || 2);
    const target = d.c && Number.isFinite(d.c.p)
      ? Number(d.c.p)
      : (long ? entry + risk * rr : entry - risk * rr);
    const pts = [a, b].concat(d.c ? [this.xyOf(L, d.c)].filter(Boolean) : []);
    const x = Math.min(...pts.map((p) => p.x));
    const w = Math.max(56, Math.max(...pts.map((p) => p.x)) - x);
    const yEntry = L.yOf(entry), yStop = L.yOf(stop), yTarget = L.yOf(target);

    ctx.save();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(" + T.downT + ",.14)";
    ctx.fillRect(x, Math.min(yEntry, yStop), w, Math.abs(yStop - yEntry));
    ctx.fillStyle = "rgba(" + T.upT + ",.14)";
    ctx.fillRect(x, Math.min(yEntry, yTarget), w, Math.abs(yTarget - yEntry));

    ctx.setLineDash([4, 3]);
    [[yStop, T.down], [yTarget, T.up]].forEach(([yy, col]) => {
      ctx.strokeStyle = col;
      ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = T.text;
    ctx.beginPath(); ctx.moveTo(x, yEntry); ctx.lineTo(x + w, yEntry); ctx.stroke();

    const reward = Math.abs(target - entry);
    const pctR = entry ? (risk / entry) * 100 : 0;
    const pctW = entry ? (reward / entry) * 100 : 0;
    const lines = [
      (long ? "LONG" : "SHORT") + "   " + (risk ? (reward / risk).toFixed(2) : "—") + " R",
      "entry  " + this.fmtPrice(entry),
      "stop   " + this.fmtPrice(stop) + "   −" + this.fmtPrice(risk) + "  " + pctR.toFixed(2) + "%",
      "target " + this.fmtPrice(target) + "   +" + this.fmtPrice(reward) + "  " + pctW.toFixed(2) + "%",
    ];
    ctx.font = "11px IBM Plex Mono, Vazirmatn, monospace";
    const bw = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 16;
    const bh = lines.length * 14 + 10;
    let by = Math.min(yTarget, yStop) - bh - 4;
    if (by < L.plotT) by = Math.max(yTarget, yStop) + 6;
    ctx.fillStyle = T.panel;
    ctx.fillRect(x, by, bw, bh);
    lines.forEach((t, i) => {
      ctx.fillStyle = i === 0 ? (long ? T.up : T.down) : T.muted;
      ctx.fillText(t, x + 8, by + 16 + i * 14);
    });
    ctx.restore();
  }

  /**
   * The pattern family: a labelled polyline with the leg ratios written on it.
   *
   * Every harmonic is the same drawing with different rules, so they are one
   * renderer. For the named ones the actual retracement of each leg is
   * measured and shown against the textbook range - the tool marks what the
   * trader drew, it does not claim the pattern is valid.
   */
  paintPattern(L, d, P, color) {
    const ctx = this.ctx;
    const T = chartTheme();
    const labels = SHAPE_LABELS[d.kind] || [];
    if (P.length < 2) return;
    this.strokePath(P, {
      close: false,
      fill: d.fill !== false && P.length > 3 ? this.wash(color, 0.06) : null,
    });
    if (d.fill !== false && P.length >= 4) {
      // Shade the triangles the eye is meant to compare.
      ctx.save();
      ctx.globalAlpha = (ctx.globalAlpha || 1) * 0.5;
      ctx.fillStyle = this.wash(color, 0.08);
      for (let i = 0; i + 2 < P.length; i += 2) {
        ctx.beginPath();
        ctx.moveTo(P[i].x, P[i].y);
        ctx.lineTo(P[i + 1].x, P[i + 1].y);
        ctx.lineTo(P[i + 2].x, P[i + 2].y);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.font = "11px Outfit, Vazirmatn, sans-serif";
    P.forEach((pt, i) => {
      const text = (d.labels && d.labels[i]) || labels[i] || "";
      if (!text) return;
      const above = i === 0 || !P[i - 1] || pt.y <= P[i - 1].y;
      this.tag(pt.x - 9, pt.y + (above ? -14 : 16), text, color);
    });

    const rules = HARMONIC_RULES[d.kind];
    if (rules && P.length === 5) {
      const pts = this.anchorPoints(d);
      const leg = (i, j) => Math.abs(pts[j].p - pts[i].p);
      const ratios = [
        ["AB", leg(1, 2) / (leg(0, 1) || 1), rules.AB],
        ["BC", leg(2, 3) / (leg(1, 2) || 1), rules.BC],
        ["CD", leg(3, 4) / (leg(2, 3) || 1), rules.CD],
        ["XD", leg(0, 4) / (leg(0, 1) || 1), rules.XD],
      ];
      let y = Math.min(...P.map((p) => p.y)) - 8;
      const x = Math.max(...P.map((p) => p.x)) + 8;
      ratios.forEach(([name, got, want], i) => {
        const ok = got >= want[0] * 0.9 && got <= want[1] * 1.1;
        this.tag(x, y + i * 18, name + " " + got.toFixed(3), ok ? T.up : T.muted);
      });
    }
    ctx.restore();
  }

  /** Text, notes, labels, flags - everything that is words on the chart. */
  paintAnnotation(L, d, at, color) {
    const ctx = this.ctx;
    const T = chartTheme();
    const kind = d.kind;
    const text = kind === "pricelabel" ? this.fmtPrice(d.a.p) : (d.text || "");
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha = d.opacity === undefined ? 1 : Number(d.opacity);
    const size = Number(d.fontSize) || (kind === "emoji" ? 18 : 13);
    const weight = d.bold ? "600 " : "";
    ctx.font = weight + size + "px " + (kind === "emoji" ? "sans-serif" : "Outfit, Vazirmatn, sans-serif");
    ctx.textBaseline = "middle";
    ctx.textAlign = d.align === "center" ? "center" : (d.align === "end" ? "right" : "left");

    /* The marker tool used to stamp the pushpin emoji. An emoji is not ours
       to draw: every platform paints it differently, it ignores the chart's
       colour, and it does not scale with the rest of the annotations. When
       no text is given, the marker is now a drawn pin in the object's own
       colour, exactly like the flag above it. Anything the trader types in
       themselves is still their own content and is drawn as typed. */
    if (kind === "emoji" && !text) {
      const h = size * 1.5;
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.lineWidth = 1.5; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(at.x, at.y); ctx.lineTo(at.x, at.y - h * 0.42);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(at.x, at.y - h * 0.68, h * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    if (kind === "flag") {
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(at.x, at.y - 22); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(at.x, at.y - 22); ctx.lineTo(at.x + 16, at.y - 18); ctx.lineTo(at.x, at.y - 13);
      ctx.closePath(); ctx.fill();
      if (text) { ctx.fillStyle = T.text; ctx.fillText(text, at.x + 20, at.y - 18); }
      ctx.restore();
      return;
    }

    const w = ctx.measureText(text).width;
    if (kind === "note" || kind === "label" || kind === "pricelabel" || kind === "callout") {
      const padX = 8, padY = 5;
      const bx = at.x - (ctx.textAlign === "center" ? w / 2 : 0) - padX;
      const by = at.y - size / 2 - padY;
      ctx.fillStyle = d.background || this.wash(color, kind === "note" ? 0.16 : 0.9);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const r = 5, bw = w + padX * 2, bh = size + padY * 2;
      ctx.moveTo(bx + r, by);
      ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
      ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
      ctx.arcTo(bx, by + bh, bx, by, r);
      ctx.arcTo(bx, by, bx + bw, by, r);
      ctx.closePath();
      ctx.fill();
      if (kind === "note") ctx.stroke();
      ctx.fillStyle = kind === "note" ? T.text : (d.textColor || T.tag);
    } else {
      ctx.fillStyle = d.textColor || color;
    }
    ctx.fillText(text, at.x, at.y);
    ctx.restore();
  }

  /* ========================================================== hit-testing == */

  hit(e) {
    const L = this._L || this.layout();
    if (!L) return null;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const raw = L.iOf(x);
    const i = Math.max(0, Math.min(L.rows.length - 1, raw));
    /* Out in the empty margin there is no bar, so there is no bar time
       either. Reporting the last candle's time there would make every
       time-snapping tool slide its anchor back onto that candle - the
       drawing would be placed in the margin and painted somewhere else.
       An empty time sends the point down the continuous-gx path, which
       is what the margin exists for. */
    const row = raw >= 0 && raw < L.rows.length ? L.rows[raw] : null;
    // gx is where the pointer really is, in bar units and unclamped: it can
    // sit between two bars, before the first or out in the empty margin past
    // the last. Everything that is drawn uses it; only the legend and the
    // crosshair use the snapped index.
    return {
      L, x, y, i, gi: L.start + i,
      gx: (x - L.cellL) / (L.bw || 1) - 0.5 + L.start,
      t: row ? row.t : "",
      p: L.pOf(y),
      onPriceAxis: x > L.plotR,
      onTimeAxis: y > L.axisB - 6,
      valid: x >= L.plotL && x <= L.plotR && y >= L.plotT && y <= L.plotB,
    };
  }

  /**
   * Magnet.
   *
   * Weak pulls to the nearest of the bar's four prices only when the pointer
   * is already close to one; strong always takes the nearest. Time snapping
   * is separate and on by default, because a drawing that sits between two
   * bars is never what anybody meant.
   */
  snapHit(hit) {
    if (!hit || !hit.L) return hit;
    if (this.magnet === "off") return hit;
    const row = hit.L.rows[hit.i];
    if (!row) return hit;
    let best = hit.p, bd = this.magnet === "strong" ? Infinity : 14;
    for (const p of [row.o, row.h, row.l, row.c]) {
      const d = Math.abs(hit.L.yOf(p) - hit.y);
      if (d < bd) { bd = d; best = p; }
    }
    hit.p = best;
    return hit;
  }

  /** Tools that must never be pinned to a bar. */
  static get FREEHAND() { return { brush: 1, highlighter: 1, freearrow: 1, polyline: 1, path: 1, polygon: 1 }; }

  /**
   * A point in data space.
   *
   * `gx` is the honest position and is always kept. `t` is only recorded
   * when the anchor is meant to belong to a particular bar - and never for
   * the freehand tools, which is what used to flatten a brush stroke onto
   * the candles: every sample was being rewritten to the nearest bar's
   * timestamp, so a curve drawn between two candles, or out in the margin
   * past the last one, collapsed onto them.
   */
  point(hit, opts) {
    const free = (opts && opts.free) || CandleChart.FREEHAND[this.tool];
    return {
      t: this.snapTime && !free ? hit.t : "",
      p: hit.p,
      gi: hit.gi,
      gx: hit.gx,
    };
  }

  xyOf(L, pt) {
    if (!pt) return null;

    /* A point placed with a continuous coordinate keeps it. This is what
       lets a drawing live between two bars, above the highest high or out
       in the empty margin to the right of the newest candle - anywhere the
       trader put it, rather than on the nearest available bar. */
    if (Number.isFinite(pt.gx) && !pt.t) {
      const x = L.cellL + (pt.gx - L.start + 0.5) * L.bw;
      const far = (L.plotR - L.plotL) * 3;
      if (x < L.plotL - far || x > L.plotR + far) {
        if (pt.p == null) return null;
        return { x: x < L.plotL ? L.plotL - 4 : L.plotR + 4, y: L.yOf(pt.p), off: true, i: -1 };
      }
      return { x, y: L.yOf(pt.p), i: Math.round(pt.gx - L.start) };
    }

    let i = -1;
    if (pt.t) i = L.rows.findIndex((r) => r.t === pt.t);
    if (i < 0 && Number.isFinite(pt.gx)) {
      const x = L.cellL + (pt.gx - L.start + 0.5) * L.bw;
      return { x, y: L.yOf(pt.p), i: Math.round(pt.gx - L.start) };
    }
    if (i < 0 && Number.isFinite(pt.gi)) i = pt.gi - L.start;
    if (i < 0 || i >= L.cells) {
      // Off-screen anchors still position a line: clamp to the edge so a
      // trend line drawn last week does not vanish when it scrolls away.
      if (pt.p == null) return null;
      const x = i < 0 ? L.plotL - 4 : L.plotR + 4;
      return { x, y: L.yOf(pt.p), off: true, i };
    }
    return { x: L.xOf(i), y: L.yOf(pt.p), i };
  }

  shapeAt(L, x, y) {
    const near = this.grabRadius;
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      if (d.visible === false) continue;
      const pts = this.anchorPoints(d).map((p) => this.xyOf(L, p)).filter(Boolean);
      const keys = this.anchorKeys(d);
      for (let k = 0; k < pts.length; k++) {
        if (Math.hypot(pts[k].x - x, pts[k].y - y) <= near + 3) {
          return { shape: d, index: i, handle: d.locked ? null : keys[k] };
        }
      }
      const kind = d.kind;
      if (kind === "hline" || kind === "hray" || kind === "priceline") {
        if (pts[0] && Math.abs(y - pts[0].y) <= near) return { shape: d, index: i, handle: null };
        continue;
      }
      if (kind === "vline" || kind === "dateline") {
        if (pts[0] && Math.abs(x - pts[0].x) <= near) return { shape: d, index: i, handle: null };
        continue;
      }
      if (isVolumeProfile(kind)) {
        /* The grips first, because they sit inside the span and would
           otherwise be swallowed by it.
         *
         * They are small and they are the ONLY places that resize.
         * Everywhere else inside the span is a move - which is the
         * whole complaint being answered here: the profile used to
         * resize itself whenever it was dragged, because the drag
         * landed on an anchor and an anchor is a corner. Body drag
         * moves, grip drag resizes, and nothing is both. */
        const grips = (this._vpGrips || {})[d.id];
        if (grips && !d.locked) {
          for (const key of ["vpw", "vpt", "vpb"]) {
            const g = grips[key];
            if (!g) continue;
            const hx = g.kind === "v" ? near + 4 : 12;
            const hy = g.kind === "v" ? 12 : near + 4;
            if (Math.abs(x - g.x) <= hx && Math.abs(y - g.y) <= hy) {
              return { shape: d, index: i, handle: key };
            }
          }
        }
        /* Otherwise grabbed by its anchors or anywhere in the time
           span it covers, at any price. The histogram's own bars are
           not a hit target: they are one pixel tall at twenty-four
           rows, which is not something anyone can click. */
        const x0 = pts[0] ? pts[0].x : null;
        if (x0 === null) continue;
        const x1 = pts[1] ? pts[1].x : x0;
        if (x >= Math.min(x0, x1) - near && x <= Math.max(x0, x1) + near) {
          return { shape: d, index: i, handle: null };
        }
        continue;
      }
      if (kind === "rect" || kind === "circle" || kind === "ellipse" ||
          kind === "long" || kind === "short" || kind === "gannbox" || kind === "gannsquare" ||
          kind === "daterange" || kind === "pricerange") {
        if (pts.length > 1) {
          const x0 = Math.min(pts[0].x, pts[1].x) - near, x1 = Math.max(pts[0].x, pts[1].x) + near;
          const y0 = Math.min(pts[0].y, pts[1].y) - near, y1 = Math.max(pts[0].y, pts[1].y) + near;
          const inX = kind === "pricerange" ? true : x >= x0 && x <= x1;
          const inY = kind === "daterange" ? true : y >= y0 && y <= y1;
          if (inX && inY) return { shape: d, index: i, handle: null };
        }
        continue;
      }
      const free = Array.isArray(d.pts) ? d.pts.map((p) => this.xyOf(L, p)).filter(Boolean) : [];
      const chain = free.length ? free : pts;
      for (let k = 0; k + 1 < chain.length; k++) {
        if (this.nearSegment(x, y, chain[k], chain[k + 1]) <= near) {
          return { shape: d, index: i, handle: null };
        }
      }
      if (chain.length === 1 && Math.hypot(chain[0].x - x, chain[0].y - y) <= near + 8) {
        return { shape: d, index: i, handle: null };
      }
    }
    return null;
  }

  nearSegment(px, py, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    if (!len) return Math.hypot(px - a.x, py - a.y);
    let t = ((px - a.x) * dx + (py - a.y) * dy) / len;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
  }

  pendingHit(L, y) {
    const sl = Number(this.pending && this.pending.sl || 0);
    const tp = Number(this.pending && this.pending.tp || 0);
    let best = null, bd = 10;
    for (const [k, p] of [["sl", sl], ["tp", tp]]) {
      if (!p) continue;
      const d = Math.abs(L.yOf(p) - y);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  moveSelected(from, to, handle) {
    const d = this.selected;
    if (!d || d.locked || !from || !to) return;
    const dGi = (to.gi || 0) - (from.gi || 0);
    const dP = (to.p || 0) - (from.p || 0);
    const dGx = (to.gx === undefined || from.gx === undefined) ? dGi : (to.gx - from.gx);
    const shift = (pt) => {
      if (!pt) return pt;
      pt.gi = (pt.gi || 0) + dGi;
      if (Number.isFinite(pt.gx)) pt.gx += dGx;
      pt.p = (pt.p || 0) + dP;
      pt.t = "";
      return pt;
    };
    // Dragging a position by its entry moves the trade; dragging the stop
    // or the target moves only that leg, which is how the ratio is set.
    /* The volume profile's width grip. Not an anchor: it changes a
       property, in the same units the property is kept in - a share
       of the drawn span - so dragging it and typing the number into
       the panel are the same edit, and zooming does not move it. */
    /* The price band's two edges. Dragging either one hands the
       height to the trader: vpFit goes false and the band stops
       following the bars, because a band that snapped back to the
       extremes on the next candle would undo the drag it was just
       given. Moving the drawing afterwards carries the band with it
       untouched - the anchors shift by the same dP - so a move never
       resizes. */
    if ((handle === "vpt" || handle === "vpb") && isVolumeProfile(d.kind)) {
      const box = ((this._vpBox || {})[d.id]) || {};
      const other = handle === "vpt" ? box.lo : box.hi;
      const p = Number(to.p);
      if (!Number.isFinite(p) || !Number.isFinite(other)) return;
      if (Math.abs(p - other) < 1e-9) return;
      d.vpFit = false;
      d.a = d.a || {}; d.b = d.b || {};
      d.a.p = Math.max(p, other);
      d.b.p = Math.min(p, other);
      this.draw();
      return;
    }
    if (handle === "vpw" && isVolumeProfile(d.kind)) {
      const ag = Number(d.a && (d.a.gx ?? d.a.gi));
      const bg = Number(d.b && (d.b.gx ?? d.b.gi));
      if (!Number.isFinite(ag) || !Number.isFinite(bg)) return;
      const span = Math.max(1, Math.abs(bg - ag));
      const base = d.vpRight ? Math.max(ag, bg) : Math.min(ag, bg);
      const want = Math.abs(Number(to.gx ?? to.gi) - base) / span * 100;
      d.vpWidth = Math.max(5, Math.min(100, Math.round(want)));
      this.draw();
      return;
    }
    if (handle === "a" && (d.kind === "long" || d.kind === "short")) {
      this.anchorKeys(d).forEach((k) => shift(d[k]));
    } else if (handle && d[handle]) shift(d[handle]);
    else {
      this.anchorKeys(d).forEach((k) => shift(d[k]));
      if (Array.isArray(d.pts)) d.pts.forEach(shift);
    }
    this.draw();
  }

  /* ========================================================== navigation == */

  /**
   * The travel limits: the chart stops at its own two ends.
   *
   * Both bounds used to allow scrolling into nothing. maxOffset let the
   * window run on until only a fifth of it still held bars, so dragging
   * left eventually left a handful of stretched candles adrift; minOffset
   * allowed the window to be pulled 45% of a screen past the newest bar,
   * into an empty right-hand margin. The margin is a convention borrowed
   * from desktop terminals, but it was reported as a bug here - you push
   * the chart and end up staring at blank space - so the chart now simply
   * stops when the data does, by hand and by wheel alike.
   *
   * Scrolled fully back, the oldest bar sits at the left edge; scrolled
   * fully forward, the newest sits at the right. The window always stays
   * full of bars. When there is less history than fits on screen there is
   * nowhere to go at all, and both bounds collapse to zero.
   */
  /* The gap has to be crossed before the window starts moving, so with
     the gap on the oldest bar is that many bars further away. Leaving
     this at rows - span left the first few candles of the history
     permanently unreachable whenever the gap was switched on. */
  maxOffset() {
    return Math.max(0, this.rows().length - this.span + this.headGapWant());
  }

  /** The newest bar is the right-hand edge; there is nothing beyond it. */
  minOffset() { return 0; }

  /**
   * Put a moment in time on screen.
   *
   * What the calendar presses: a trader reading a release wants the
   * candle it landed on, and "scroll back four months" is not an
   * instruction anybody follows. The nearest bar at or before the
   * instant is centred - at or BEFORE, because a release at 13:30 is
   * inside the 13:30 candle, not the next one - and optionally marked,
   * since a chart that has silently jumped somewhere is indistinguishable
   * from one that has not moved.
   *
   * Returns false when the bars do not reach back that far, so the
   * caller can say so instead of leaving the trader looking at the
   * oldest candle the broker gave us and believing it is March.
   */
  goToTime(at, opts) {
    const want = Number(at);
    const rows = this.rows();
    if (!Number.isFinite(want) || !rows.length) return false;
    const stamp = (r) => {
      const t = Date.parse(String(r.t || "").replace(" ", "T"));
      return Number.isFinite(t) ? t : NaN;
    };
    let idx = -1;
    for (let i = 0; i < rows.length; i += 1) {
      const t = stamp(rows[i]);
      if (!Number.isFinite(t)) continue;
      if (t <= want) idx = i; else break;
    }
    const reached = idx >= 0;
    if (!reached) idx = 0;
    // Centred rather than parked at an edge: the question is always
    // "what happened around then", so both sides have to be visible.
    this.offset = Math.max(0, Math.min(this.maxOffset(),
      rows.length - Math.round(idx + this.span / 2)));
    this.clampOffset();
    this.timeMark = (opts && opts.mark) ? want : 0;
    this.forgetScaleFit();
    this.draw();
    this.changed();
    return reached;
  }

  /** Take the marker away; any new series invalidates it. */
  clearTimeMark() { this.timeMark = 0; this.draw(); }

  /**
   * Zoom.
   *
   * Around the pointer, not the middle: zooming into a chart and finding the
   * candle you were looking at has moved is the single most common way a web
   * chart feels amateur. `at` is a bar index in the visible slice.
   */
  zoom(dir, at) {
    this.forgetScaleFit();
    const total = this.rows().length;
    if (!total) return;
    const before = this.span;
    const factor = dir > 0 ? 0.82 : 1 / 0.82;
    /* Zooming out past the end of the data is allowed, up to a frame
       about twice the size of what there is: the empty part of the
       window is legitimate space to draw in, and refusing it is what
       made a short series impossible to see at a normal bar width. */
    this.span = Math.max(8, Math.min(Math.max(60, (total + this.rightPad) * 2), Math.round(before * factor)));
    if (at !== undefined && at !== null && before) {
      // Keep the bar under the cursor in place by moving the window's end.
      const share = Math.max(0, Math.min(1, at / before));
      const delta = Math.round((this.span - before) * (1 - share));
      this.offset = this.offset + delta;
    }
    this.clampOffset();
    this.draw();
  }

  /**
   * Scroll the window by a number of bars.
   *
   * Positive goes back in time. The sign convention for *dragging* is the
   * one thing this file cannot get wrong: the chart is a sheet of paper
   * under the hand, so whatever the pointer does, the candles do. Drag
   * right and the candles go right, which means older bars come into view
   * and the offset grows. It used to be the opposite, and it was also
   * negated again for right-to-left layouts - which made the gesture
   * backwards in English and correct by accident in Persian. The canvas is
   * never mirrored, so direction does not depend on the language at all.
   */
  pan(bars) {
    this.forgetScaleFit();
    this.offset += bars;
    this.clampOffset();
    this.draw();
    /* Scrolling changes whether the live edge is on screen, and the
       control that offers to take you back has to know. */
    this.changed();
    this.scrolled();
  }

  clampOffset() {
    this.offset = Math.max(this.minOffset(), Math.min(this.maxOffset(), this.offset));
  }

  /**
   * Begin a pan, recording enough to move the chart on both axes.
   *
   * A finger had only ever been able to push the chart sideways. The price
   * axis was reachable by dragging with the right button held, or by
   * dragging the axis itself - neither of which a touchscreen can do - so
   * on a phone the chart could not be moved up or down at all, and a
   * candle that sat above or below the window was simply unreachable.
   *
   * The same drag now carries the price range it started from, so the
   * gesture can move time and price together. Which of those actually
   * happens is decided in onMove: a finger gets both axes, a left mouse
   * drag keeps to time alone, because on a desktop the right button
   * already does the two-axis drag and quietly changing what the left one
   * does would move the chart under people who were not asking for it.
   */
  panDrag(e, raw) {
    this.forgetScaleFit();
    const L = (raw && raw.L) || this._L || this.layout();
    const kind = (e && e.pointerType) || this._pointerType || "mouse";
    return {
      mode: "pan",
      /* The pointer that started THIS drag, not what the device is capable
         of. A touchscreen laptop reports a coarse pointer even while a
         mouse is being used, and that must not change what the mouse does. */
      twoAxis: kind === "touch" || kind === "pen",
      x: e.clientX,
      y: e.clientY,
      off: this.offset,
      mn: L ? L.mn : null,
      mx: L ? L.mx : null,
      plotH: L ? (L.plotB - L.plotT) : 1,
      bw: L ? L.bw : 1,
    };
  }

  /**
   * Stretch or compress the price axis around one price.
   *
   * Around a chosen price rather than the middle of the window, so the
   * candle under the cursor stays under the cursor while the rest of the
   * chart grows or shrinks away from it. Done in log space when the axis is
   * logarithmic, or the anchor drifts on one of the two scales.
   */
  scaleAround(start, k) {
    this.scale.auto = false;
    const log = this.scale.log && start.mn > 0 && start.at > 0;
    const f = log ? Math.log : (x) => x;
    const fi = log ? Math.exp : (x) => x;
    const a = f(start.at);
    const lo = f(start.mn);
    const hi = f(start.mx);
    const mn = fi(a - (a - lo) * k);
    const mx = fi(a + (hi - a) * k);
    if (!Number.isFinite(mn) || !Number.isFinite(mx) || mx - mn <= 0) return;
    this.scale.mn = mn;
    this.scale.mx = mx;
  }

  /**
   * The readout that appears while the scale is being stretched.
   *
   * Without it the gesture is invisible until the candles have already
   * moved, and a control the user cannot see engaging is a control they
   * will assume is not there. It fades on its own.
   */
  flashStretch(x, y, ratio) {
    this._stretch = { x, y, ratio, until: Date.now() + 900 };
    // Guarded: the engine is also run head-less by the tests, where there
    // is no timer. The readout is decoration and must never be the reason
    // a frame throws.
    if (typeof setTimeout !== "function") return;
    if (this._stretchTimer) clearTimeout(this._stretchTimer);
    this._stretchTimer = setTimeout(() => {
      this._stretch = null;
      this._stretchTimer = 0;
      this.draw();
    }, 950);
  }

  paintStretch(L) {
    const st = this._stretch;
    if (!st) return;
    const live = this.drag && this.drag.mode === "stretch";
    if (!live && Date.now() > st.until) return;
    const T = chartTheme();
    const ctx = this.ctx;
    const pct = Math.round((st.ratio || 1) * 100);
    const text = "\u2195 " + pct + "%";
    ctx.save();
    ctx.font = "12px IBM Plex Mono, Vazirmatn, monospace";
    const w = ctx.measureText(text).width + 20;
    const x = Math.max(L.plotL + 4, Math.min(L.plotR - w - 4, st.x + 14));
    const y = Math.max(L.plotT + 14, Math.min(L.plotB - 14, st.y));
    ctx.fillStyle = T.panel;
    ctx.strokeStyle = "rgb(" + T.goldT + " / .55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const r = 9;
    ctx.moveTo(x + r, y - 13);
    ctx.arcTo(x + w, y - 13, x + w, y + 13, r);
    ctx.arcTo(x + w, y + 13, x, y + 13, r);
    ctx.arcTo(x, y + 13, x, y - 13, r);
    ctx.arcTo(x, y - 13, x + w, y - 13, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = T.gold;
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 10, y);
    ctx.restore();
  }

  /** Stretch or compress the price axis around its middle. */
  scaleBy(k) {
    const L = this._L || this.layout();
    if (!L) return;
    const mid = (L.mn + L.mx) / 2;
    const half = ((L.mx - L.mn) / 2) * k;
    this.scale.auto = false;
    this.scale.mn = mid - half;
    this.scale.mx = mid + half;
    this.draw();
  }

  /**
   * Move the price window by a number of pixels.
   *
   * Used by the right-button drag. The arithmetic is done in whatever space
   * the axis is in - linear or logarithmic - so the chart follows the cursor
   * exactly on both, and inverted axes drag the right way round.
   */
  panPrice(start, dy) {
    this.forgetScaleFit();
    const h = start.plotH || 1;
    const dir = this.scale.invert ? -1 : 1;
    this.scale.auto = false;
    if (this.scale.log && start.mn > 0) {
      const a = Math.log(start.mn), b = Math.log(start.mx);
      const k = ((b - a) / h) * dy * dir;
      this.scale.mn = Math.exp(a + k);
      this.scale.mx = Math.exp(b + k);
    } else {
      const k = ((start.mx - start.mn) / h) * dy * dir;
      this.scale.mn = start.mn + k;
      this.scale.mx = start.mx + k;
    }
  }

  shiftScale(dp) {
    const L = this._L || this.layout();
    if (!L) return;
    this.scale.auto = false;
    this.scale.mn = (this.scale.mn === null ? L.mn : this.scale.mn) + dp;
    this.scale.mx = (this.scale.mx === null ? L.mx : this.scale.mx) + dp;
    this.draw();
  }

  setAutoScale(on) {
    this.forgetScaleFit();
    this.scale.auto = on !== false;
    if (this.scale.auto) { this.scale.mn = null; this.scale.mx = null; }
    this.saveState();
    this.draw();
  }

  setLogScale(on) { this.scale.log = Boolean(on); this.forgetScaleFit(); this.saveState(); this.draw(); }
  setPercentScale(on) { this.scale.percent = Boolean(on); this.forgetScaleFit(); this.saveState(); this.draw(); }
  setInvertScale(on) { this.scale.invert = Boolean(on); this.forgetScaleFit(); this.saveState(); this.draw(); }

  /* Deliberate gestures beat the sticky scale: a zoom, a pan or a scale
     switch is the viewer asking for a different frame, so the
     remembered one is dropped and the next draw re-fits. */
  forgetScaleFit() { this._fit = null; }

  /**
   * How far the newest candle sits from the price column, in bars.
   *
   * A chart with the live candle jammed against the axis is hard to read
   * precisely because the next move has no room to appear in. The amount
   * is a preference rather than a constant: a scalper wants a sliver, a
   * swing trader wants half a screen.
   */
  setHeadGap(on) {
    this.headGap = !!on;
    this.forgetScaleFit();
    this.clampOffset();
    this.saveState();
    this.draw();
    this.changed();
    return this.headGap;
  }

  headGapOn() { return !!this.headGap; }

  /** Is the newest candle in view? */
  atLatest() { return this.offset <= 0; }

  /**
   * Back to the live edge.
   *
   * Scrolling into history is one gesture; getting back was several, and
   * on a phone it was a long drag with no landmark to stop at.
   */
  scrollToLatest() {
    this.offset = 0;
    this.forgetScaleFit();
    this.clampOffset();
    this.draw();
    this.changed();
  }

  fit() {
    this.forgetScaleFit();
    this.offset = 0;
    this.rightPad = this.headGapCells();
    this.span = Math.min(160, Math.max(30, this.rows().length || 40));
    this.setAutoScale(true);
    this.draw();
  }

  /**
   * Show the last `bars` bars, whatever the zoom was.
   *
   * fit() exists already, but it is deliberately capped at 160 bars -
   * "a sensible default view" - and a range button is the opposite
   * request: show me this period even if it is 17 280 bars of M15.
   * Hence a second entry point rather than an argument on the first,
   * which would have made every existing caller's behaviour depend on
   * a parameter it does not pass.
   *
   * More bars than exist is not an error: the window is simply the
   * whole series, which is what "six months" means on an instrument
   * the broker only has two months of.
   */
  showSpan(bars) {
    const total = this.rows().length;
    if (!total) return;
    const want = Math.max(8, Math.round(Number(bars) || 0));
    this.forgetScaleFit();
    this.offset = 0;
    this.rightPad = this.headGapCells();
    this.span = Math.min(total, want);
    this.setAutoScale(true);
    this.draw();
    this.changed();
  }

  resetView() { this.fit(); }

  /* ========================================================= interaction == */

  /**
   * The wheel.
   *
   *   wheel            zoom around the pointer
   *   shift + wheel    pan sideways
   *   ctrl/cmd wheel   zoom, for the trackpads that send pinch that way
   *
   * Over the price axis the wheel scales the price instead, which is what
   * every terminal does and what makes a chart feel unlocked.
   */
  onWheel(e) {
    e.preventDefault();
    const hit = this.hit(e);
    const dir = e.deltaY > 0 ? -1 : 1;
    if (hit && hit.onPriceAxis) { this.scaleBy(dir > 0 ? 0.9 : 1.1); return; }
    /* ctrl means "vertical" everywhere on this chart: with the right button
       it stretches by dragging, with the wheel it stretches by scrolling.
       Both are anchored on the price under the pointer. */
    if ((e.ctrlKey || e.metaKey) && hit) {
      const L = hit.L;
      this.scaleAround({ mn: L.mn, mx: L.mx, at: hit.p }, dir > 0 ? 0.88 : 1 / 0.88);
      this.flashStretch(hit.x, hit.y, (L.mx - L.mn) / Math.max(1e-12, this.scale.mx - this.scale.mn));
      this.draw();
      return;
    }
    if (e.shiftKey && !e.ctrlKey) {
      // Wheel down goes forward in time, the way scrolling down a document
      // goes forward through it.
      this.pan(Math.round((e.deltaY > 0 ? -1 : 1) * Math.max(1, this.span * 0.08)));
      return;
    }
    this.zoom(dir, hit ? hit.i : null);
  }

  onDouble(e) {
    const hit = this.hit(e);
    if (hit && hit.onPriceAxis) { this.setAutoScale(true); return; }
    if (this.tool === "cursor" && hit) {
      const found = this.shapeAt(hit.L, hit.x, hit.y);
      if (found) {
        this.select(found.shape);
        if (typeof this.opts.onEdit === "function") this.opts.onEdit(found.shape);
        return;
      }
    }
    this.fit();
  }

  /**
   * The browser's own menu is always refused on the canvas.
   *
   * The right button is a navigation control here, and which of mousedown or
   * mouseup fires this event depends on the platform - so deciding anything
   * in it would behave differently on Windows and on Linux. The decision is
   * made in onUp instead, where it is known whether the pointer moved.
   */
  onContext(e) {
    e.preventDefault();
  }

  /** How many points this tool still needs before the shape is finished. */
  needs(kind) {
    const n = SHAPE_POINTS[kind];
    return n === undefined ? 2 : n;
  }

  placed(d) {
    if (Array.isArray(d.pts)) return d.pts.length;
    return this.anchorKeys(d).filter((k) => d[k]).length;
  }

  /**
   * Ask for the words an annotation carries, then place it.
   *
   * The caller's prompt is told WHICH annotation is being placed, and
   * may answer with more than a string.
   *
   * Reported: "give each of the Annotations tools its own dialog."
   * Every one of the seven - text, note, callout, label, price label,
   * flag, marker - put up the same one-line field, so placing a
   * marker asked for a sentence and placing a note gave you a box too
   * small to write one in. The kind goes to the prompt now, and the
   * prompt may hand back either a plain string (the old contract, and
   * what window.prompt falls back to) or an object of properties to
   * merge into the drawing - a body for a note, a glyph for a marker,
   * a colour for a flag.
   */
  askText(kind, pt, after) {
    const finish = (res) => {
      const got = res && typeof res === "object" ? res : { text: res };
      /* The dialog was dismissed. Nothing is placed - but the caller
         still had to answer, or the tool stays armed over a chart
         with no drawing on it and no way to tell that the press was
         received. */
      if (got.__cancelled) return;
      const txt = String(got.text == null ? "" : got.text);
      /* A marker with no words is a pin, not a mistake, so it is
         allowed through the same way an empty note is - and so is
         anything that came back carrying properties of its own,
         because then the words are not the whole drawing. */
      const bare = Object.keys(got).filter((k) => k !== "text").length === 0;
      if (!txt && bare && kind !== "note" && kind !== "emoji") return;
      const obj = this.addObject(Object.assign({
        kind, a: pt, text: txt,
        color: chartTheme().gold,
      }, got, { kind, a: pt, text: txt }));
      if (typeof after === "function") after(obj);
    };
    if (typeof this.opts.onText === "function") {
      this.opts.onText("", finish, kind);
      return;
    }
    finish(window.prompt("", "") || "");
  }

  onDown(e) {
    this._pointerType = (e && e.pointerType) || "mouse";
    if (!this.pointers) this.pointers = new Map();
    if (e && e.pointerId != null) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, id: e.pointerId });
    }
    // Second finger: stop whatever one finger was doing and frame the
    // chart instead. Third and beyond are ignored rather than guessed at.
    if (this.pointers.size === 2) { this.beginPinch(); return; }
    if (this.pointers.size > 2) return;

    this._moved = false;
    this._downAt = e ? { x: e.clientX, y: e.clientY } : null;
    this.armLongPress(e);
    const raw = this.hit(e);
    /* A finger that lands on a signal is asking to read it. Remember
       which one, so the lift can answer in one tap: a touch pointer
       never produces the pointermove that the hover card is built on,
       so before this a tap did literally nothing, and the card only
       ever appeared because a real finger wobbles. */
    this._downSig = null;
    if (raw && raw.valid && this.isTouch(e)) {
      const h = this.signalAt(raw.x, raw.y);
      if (h) this._downSig = h;
    }
    if (!raw) return;
    /* A stop or a target under the pointer wins the press, ahead of the
       tools and ahead of selection. It is tested here rather than after
       them because a level sits ON the chart, and whatever the cursor
       tool would otherwise do - deselect, begin a marquee - would
       swallow the grab and the line would simply never move. */
    const grab = raw.valid ? this.levelAt(raw.x, raw.y) : null;
    if (grab) {
      this.clearLongPress();
      this.beginLevelDrag(grab, raw.p);
      if (e && e.preventDefault) e.preventDefault();
      return;
    }
    const hit = this.snapHit(raw);

    /* ---- the right button: take the chart anywhere --------------------
       Before the axes and before any tool, because this is the gesture that
       has to work from inside whatever the trader is doing. Press and drag
       moves time and price together, so the chart goes wherever the hand
       goes - including past the newest bar, into the empty margin. */
    if (e.button === 2) {
      this._rightDrag = false;
      // Hold ctrl (or cmd) and the same button stretches the candles
      // instead of moving them - the price axis, adjusted from wherever the
      // pointer already is rather than by travelling to the edge of the
      // screen to grab the scale.
      const stretch = e.ctrlKey || e.metaKey;
      this.drag = {
        mode: stretch ? "stretch" : "free",
        x: e.clientX, y: e.clientY,
        off: this.offset,
        mn: raw.L.mn, mx: raw.L.mx,
        at: raw.p,
        plotH: raw.L.plotB - raw.L.plotT,
        bw: raw.L.bw,
      };
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* not fatal */ }
      this.canvas.style.cursor = stretch ? "ns-resize" : "grabbing";
      return;
    }

    /* ---- the axes are controls too ------------------------------------ */
    if (raw.onPriceAxis) {
      this.drag = { mode: "scale", y: e.clientY, mn: (this._L || {}).mn, mx: (this._L || {}).mx };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "ns-resize";
      return;
    }
    if (raw.onTimeAxis) {
      this.drag = { mode: "timescale", x: e.clientX, span: this.span };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "ew-resize";
      return;
    }

    /* ---- middle button or held space always pans ---------------------- */
    if (e.button === 1 || this._space || this.tool === "pan") {
      this.drag = this.panDrag(e, raw);
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "grabbing";
      return;
    }
    if (e.button !== 0) return;

    /* ---- a drawing in progress ---------------------------------------- */
    if (this.draft) {
      const need = this.needs(this.draft.kind);
      if (need === -1) return;
      const keys = this.anchorKeys(this.draft);
      const at = this.draft.fixed != null ? this.draft.fixed : this.placed(this.draft);
      if (at < need) {
        this.draft[keys[at]] = this.point(hit);
        this.draft.fixed = at + 1;
        if (at + 1 >= need) this.commitDraft();
        else this.draw();
        return;
      }
    }

    /* ---- the cursor: select, drag, or set a level --------------------- */
    if (this.tool === "cursor" || this.tool === "eraser") {
      const kind = this.pendingHit(hit.L, hit.y);
      if (kind && this.tool === "cursor") {
        this.dragLevel = kind;
        this.canvas.setPointerCapture(e.pointerId);
        this.canvas.style.cursor = "ns-resize";
        return;
      }
      const found = this.shapeAt(hit.L, hit.x, hit.y);
      if (this.tool === "eraser") {
        if (found) {
          this.removeObject(found.shape);
          /* The eraser reports "done" like every other tool, so the same
             rule covers it: one deletion and the pointer is a pointer
             again, unless the trader pinned the tool on the rail. It is
             the tool where staying armed is worst - the next click on a
             line while still in erase mode deletes that line too, and
             the only sign of which mode is on is the rail. A click that
             misses deletes nothing, so the mode stays for a retry. */
          if (typeof this.opts.onToolDone === "function") this.opts.onToolDone();
        }
        return;
      }
      if (found) {
        this.select(found.shape);
        if (!found.shape.locked) {
          this.snapshot();
          this.drag = { mode: "shape", from: this.point(hit), handle: found.handle };
          this.canvas.setPointerCapture(e.pointerId);
          this.canvas.style.cursor = "move";
        }
        return;
      }
      if (this.selected) this.select(null);
      if (this.pickPrice) { this._priceClick = hit.p; return; }
      this.drag = this.panDrag(e, raw);
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "grabbing";
      return;
    }

    /* ---- an existing shape, while a tool is armed ----------------------
       Keeping the tool armed is only usable if the drawings already on the
       chart stay reachable. A click that lands on one selects and moves it
       instead of starting a new drawing; hold Alt to draw across a shape
       on purpose. Without this, "the tool stays on" would mean "nothing
       can ever be adjusted again". */
    if (!e.altKey && this.tool !== "pan") {
      const over = this.shapeAt(hit.L, hit.x, hit.y);
      if (over) {
        this.select(over.shape);
        if (!over.shape.locked) {
          this.snapshot();
          this.drag = { mode: "shape", from: this.point(hit), handle: over.handle };
          this.canvas.setPointerCapture(e.pointerId);
          this.canvas.style.cursor = "move";
        }
        return;
      }
      if (this.selected) this.select(null);
    }

    /* ---- starting a new drawing --------------------------------------- */
    const pt = this.point(hit);
    const need = this.needs(this.tool);
    /* All seven Annotations tools come through here. Callout and
       price label used to fall past it into the geometry below and be
       placed with no words at all, which is why they were the two
       that "did nothing" - they were drawn, empty, and an empty
       callout is an invisible one. */
    if (ANNOTATIONS[this.tool]) {
      this.askText(this.tool, pt, () => { if (this.opts.onToolDone) this.opts.onToolDone(); });
      return;
    }
    if (need === 1) {
      const obj = this.addObject({ kind: this.tool, a: pt, color: this.colorFor(this.tool) });
      this.select(obj);
      if (this.opts.onToolDone) this.opts.onToolDone();
      return;
    }
    if (need === -1) {
      this.draft = { kind: this.tool, pts: [pt], a: pt, b: pt, color: this.colorFor(this.tool), width: this.tool === "highlighter" ? 2 : 1.4 };
      return;
    }
    // `fixed` is how many anchors the trader has actually committed, which
    // is not the same as how many are filled in. Both a and b are set from
    // the first point so the shape has something to paint while it is
    // being dragged out - but counting filled anchors made a brand-new
    // draft look finished, and the click-click branch above could never
    // run. See the note on commitDraft().
    this.draft = { kind: this.tool, a: pt, b: pt, fixed: 1, color: this.colorFor(this.tool) };
  }

  colorFor(tool) {
    const T = chartTheme();
    if (tool === "long") return T.up;
    if (tool === "short") return T.down;
    if (tool.indexOf("fib") === 0) return T.violet;
    return T.gold;
  }

  /**
   * Turn the draft into a real object.
   *
   * Two ways in, and both have to work: drag one point to the other, or
   * click once for each end. The second was dead code for a long time -
   * a fresh two-point draft fills both `a` and `b` with the first point
   * so there is something to paint, and the old count of "placed"
   * anchors could not tell that apart from a finished shape. It mattered
   * most on a phone, where dragging a precise line is hard and tapping
   * twice is the natural way to do it.
   */
  commitDraft() {
    if (!this.draft) return;
    const d = this.draft;
    delete d.fixed;
    this.draft = null;
    if ((d.kind === "long" || d.kind === "short") && d.a && d.b && !d.c) {
      // The target starts at twice the risk, which is a starting point and
      // not a recommendation; from then on it is a handle like any other.
      const risk = Math.abs(d.a.p - d.b.p);
      const rr = Number(d.rr || 2);
      d.c = {
        t: "", p: d.kind === "long" ? d.a.p + risk * rr : d.a.p - risk * rr,
        gi: d.b.gi, gx: d.b.gx,
      };
    }
    const obj = this.addObject(d);
    this.select(obj);
    if (typeof this.opts.onToolDone === "function") this.opts.onToolDone();
  }

  onMove(e) {
    if (e && e.pointerId != null && this.pointers && this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, id: e.pointerId });
    }
    if (this.pinch) { if (e && e.preventDefault) e.preventDefault(); this.movePinch(); return; }
    if (this.pointers && this.pointers.size > 1) return;

    /* A level being dragged owns every move until the pointer lifts. */
    if (this._lvlDrag) {
      const lh = this.hit(e);
      if (lh) this.moveLevelDrag(lh.p);
      if (e && e.preventDefault) e.preventDefault();
      return;
    }

    /* Hovering one says so. A line that can be dragged and gives no sign
       of it is a feature nobody finds. Only the cursor is touched, and
       only to set or clear this one shape, so it cannot fight whatever
       else is steering the pointer. */
    if (!this.drag && (!this.pointers || !this.pointers.size)) {
      const hv = this.hit(e);
      const over = hv && hv.valid ? this.levelAt(hv.x, hv.y) : null;
      if (over) this.canvas.style.cursor = "ns-resize";
      else if (this.canvas.style.cursor === "ns-resize") this.canvas.style.cursor = this.cursorFor();
    }

    // A finger never holds perfectly still, so treating any movement at
    // all as a drag meant a tap on a touchscreen was never a tap: the
    // click-to-select and click-to-set-price paths, both guarded by
    // `!this._moved`, could not be reached with a finger. Allow a little
    // wander before calling it a drag, and more of it for a finger.
    if (!this._moved && this._downAt) {
      const slop = this.tapSlop;
      if (Math.hypot(e.clientX - this._downAt.x, e.clientY - this._downAt.y) > slop) {
        this._moved = true;
        this.clearLongPress();   // it became a drag, so it is not a press
        /* Re-anchor the drag where it became one. Without this the chart
           lurches by the whole slop distance on the first real move, and
           with a bar only a few pixels wide even an unnoticed wobble
           inside the slop used to round to a whole bar - which is the
           jump you feel when tapping something on a phone.

           A finger only. A mouse has no wobble to forgive, and moving
           its anchor would make the pointer and the chart disagree by
           the slop distance for the rest of the drag. */
        if (this.isTouch(e) && this.drag && this.drag.mode === "pan") {
          /* Anchor on the slop boundary, not under the finger. Moving
             it all the way here would throw away everything this event
             travelled, so a single large move - a flick, or one coarse
             event from a slow device - would pan by nothing at all.
             Taking the point where the gesture crossed the threshold
             keeps it continuous: the pan starts at exactly zero and
             grows from there, with the slop deducted once. */
          const dxT = e.clientX - this._downAt.x;
          const dyT = e.clientY - this._downAt.y;
          const dist = Math.hypot(dxT, dyT) || 1;
          this.drag.x = this._downAt.x + (dxT / dist) * slop;
          this.drag.y = this._downAt.y + (dyT / dist) * slop;
          this.drag.off = this.offset;
          const L0 = this._L || this.layout();
          if (L0) { this.drag.mn = L0.mn; this.drag.mx = L0.mx; }
        }
      }
    } else if (!this._downAt) this._moved = true;

    const raw = this.hit(e);
    if (!raw) return;
    const hit = this.snapHit(raw);
    this.hover = raw.valid ? { i: raw.i, y: raw.y } : null;

    // Signal cards. Only repaint when the hovered signal actually changes,
    // or every mouse move across the chart would force a full redraw.
    const overSignal = raw.valid && !this.drag && !this.dragLevel ? this.signalAt(raw.x, raw.y) : null;
    const wasOver = this._sigHover;
    if (this._pinned && overSignal && !this._isPinned(overSignal.sig)) this._pinned = null;
    if ((overSignal && overSignal.sig) !== (wasOver && wasOver.sig)) {
      this._sigHover = overSignal;
      this.draw();
      return;
    }

    if (this.dragLevel) {
      const p = raw.L.pOf(raw.y);
      this.pending = Object.assign({}, this.pending, { [this.dragLevel]: p });
      if (typeof this.opts.onPending === "function") this.opts.onPending(Object.assign({}, this.pending, { kind: this.dragLevel }));
      this.draw();
      return;
    }

    if (this.drag) {
      if (this.drag.mode === "pan") {
        /* Still inside the tap slop: this may yet be a tap, and a tap
           must not move the chart by even one bar. Touch only - a mouse
           drag is deliberate from the first pixel and has always
           tracked the pointer one to one. */
        if (!this._moved && this.isTouch(e)) return;
        const L = this._L || this.layout();
        if (L) {
          const dx = e.clientX - this.drag.x;
          const was = this.offset;
          this.offset = this.drag.off + Math.round(dx / L.bw);
          this.clampOffset();
          /* Dragging is the usual way into deep history, and it does not
             go through pan(). Report it, or the chart runs out of bars
             for everyone except the few who scroll with the keyboard. */
          if (this.offset !== was) this.scrolled();
        }
        /* A finger moves the chart wherever it goes, price included. See
           panDrag for why the left mouse button deliberately does not. */
        if (this.drag.twoAxis && this.drag.mn !== null && this.drag.mn !== undefined) {
          this.panPrice(this.drag, e.clientY - this.drag.y);
        }
      } else if (this.drag.mode === "free") {
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this._rightDrag = true;
        const wasFree = this.offset;
        this.offset = this.drag.off + Math.round(dx / (this.drag.bw || 1));
        this.clampOffset();
        if (this.offset !== wasFree) this.scrolled();
        this.panPrice(this.drag, dy);
      } else if (this.drag.mode === "stretch") {
        const dy = e.clientY - this.drag.y;
        if (Math.abs(dy) > 2) this._rightDrag = true;
        // Down compresses, up stretches - the same direction as dragging
        // the price axis itself, so the two gestures cannot disagree.
        const k = Math.max(0.12, Math.min(9, 1 + dy / 200));
        this.scaleAround(this.drag, k);
        this.flashStretch(raw.x, raw.y, 1 / k);
      } else if (this.drag.mode === "scale") {
        const dy = e.clientY - this.drag.y;
        const k = Math.max(0.2, 1 + dy / 220);
        const mid = (this.drag.mn + this.drag.mx) / 2;
        const half = ((this.drag.mx - this.drag.mn) / 2) * k;
        this.scale.auto = false;
        this.scale.mn = mid - half;
        this.scale.mx = mid + half;
      } else if (this.drag.mode === "timescale") {
        const dx = e.clientX - this.drag.x;
        this.span = Math.max(8, Math.min(Math.max(20, this.rows().length), Math.round(this.drag.span * (1 - dx / 300))));
        this.clampOffset();
      } else if (this.drag.mode === "shape") {
        const to = this.point(hit);
        this.moveSelected(this.drag.from, to, this.drag.handle);
        this.drag.from = to;
        return;
      }
      this.draw();
      return;
    }

    if (this.draft) {
      const pt = this.point(hit);
      if (Array.isArray(this.draft.pts) && this.needs(this.draft.kind) === -1) {
        this.draft.pts = this.draft.pts.concat([pt]).slice(-600);
        this.draft.b = pt;
      } else {
        const keys = this.anchorKeys(this.draft);
        const at = this.draft.fixed != null
          ? this.draft.fixed
          : Math.max(1, this.placed(this.draft));
        this.draft[keys[Math.min(at, keys.length - 1)]] = pt;
      }
    }
    this.draw();
  }

  onUp(e) {
    if (e && e.pointerId != null && this.pointers) this.pointers.delete(e.pointerId);
    this.clearLongPress();
    if (this._lvlDrag) {
      if (e && e.pointerId != null && this.pointers) this.pointers.delete(e.pointerId);
      this.endLevelDrag(true);
      return;
    }
    if (this._longFired) {
      // The menu is already open from the press. Letting this up run on
      // would immediately select or deselect underneath it.
      this._longFired = false;
      this.drag = null;
      this.canvas.style.cursor = this.cursorFor();
      return;
    }
    if (this.pinch) {
      // One finger lifted out of a pinch. Do not fall through into the
      // click handling below - the gesture was a zoom, not a tap, and
      // finishing it as a tap would select or deselect under the hand.
      if (!this.pointers || this.pointers.size < 2) this.pinch = null;
      if (this.pointers && this.pointers.size) return;
      this.drag = null;
      this.canvas.style.cursor = this.cursorFor();
      this.draw();
      return;
    }
    if (this.pointers && this.pointers.size) return;

    // Double tap. The browser's own dblclick is not dependable from a
    // finger once the canvas has taken the gesture with touch-action:
    // none, and everything it does here - open a drawing's settings,
    // refit the chart, restore the price axis - is worth having on a
    // phone. Recognise it ourselves: two taps, close together in time
    // and in space.
    /* One tap reads a signal.
     *
     * The card is a hover construct, and a finger never hovers: the only
     * pointermove a tap produces is the wobble of the hand holding the
     * phone, so the card appeared at random and the same wobble panned
     * the chart under it. A tap that landed on a signal at pointerdown
     * and has not turned into a drag shows that signal's card here, on
     * the first tap, and nothing moves.
     *
     * Tapping it again, or anywhere else, puts it away - so there is a
     * way out that does not require finding a close button on a canvas.
     * It deliberately does not feed the double-tap tracker below: two
     * taps on a signal are "open it, close it", not "refit the chart".
     */
    if (this.isTouch(e) && !this._moved && !this._longFired) {
      const tapped = this._downSig;
      const showing = this._sigHover;
      this._downSig = null;
      if (tapped) {
        const same = showing && showing.sig === tapped.sig;
        this._sigHover = same ? null : tapped;
        this._pinned = same ? null : tapped.sig;
        this._sigTapped = !same;
        this._lastTap = null;
        this.drag = null;
        this.canvas.style.cursor = this.cursorFor();
        this.draw();
        return;
      }
      if (showing || this._pinned) {
        this._sigHover = null;
        this._pinned = null;
        this._sigTapped = false;
        this.drag = null;
        this.canvas.style.cursor = this.cursorFor();
        this.draw();
        return;
      }
    }

    if (e && (e.pointerType === "touch" || e.pointerType === "pen") && !this._moved) {
      const now = Date.now();
      const last = this._lastTap;
      if (last && now - last.at < 320 &&
          Math.hypot(e.clientX - last.x, e.clientY - last.y) < 28) {
        this._lastTap = null;
        this.drag = null;
        this.canvas.style.cursor = this.cursorFor();
        this.onDouble(e);
        return;
      }
      this._lastTap = { at: now, x: e.clientX, y: e.clientY };
    }

    if (this.drag && (this.drag.mode === "free" || this.drag.mode === "stretch")) {
      if (this.drag.mode === "stretch" && this._stretch) this._stretch.until = Date.now() + 700;
      this.drag = null;
      this.canvas.style.cursor = this.cursorFor();
      // A right *click* that never moved is not navigation; offer it to the
      // interface as a context menu instead. A right *drag* is swallowed.
      if (!this._rightDrag && typeof this.opts.onMenu === "function" && e) {
        const hit = this.hit(e);
        this.opts.onMenu({
          x: e.clientX, y: e.clientY,
          shape: hit ? (this.shapeAt(hit.L, hit.x, hit.y) || {}).shape || null : null,
          price: hit ? hit.p : null,
        });
      }
      this.draw();
      return;
    }
    if (this.dragLevel) {
      const kind = this.dragLevel;
      this.dragLevel = null;
      this.canvas.style.cursor = this.cursorFor();
      /* A tap on the line, not a drag along it. Dragging is the fast
         way to put a stop roughly where the eye wants it; it cannot
         place it on an exact price, because one pixel is a whole
         handful of points and a finger covers twelve. Touching the line
         says which level is meant and hands it to a keyboard. */
      if (!this._moved && typeof this.opts.onLevelEdit === "function") {
        this.opts.onLevelEdit(kind, Number((this.pending && this.pending[kind]) || 0));
      }
      this.draw();
      return;
    }
    if (this.drag && this.drag.mode === "shape") {
      this.drag = null;
      this.canvas.style.cursor = this.cursorFor();
      this.persist();
      this.changed();
      return;
    }
    if (this.pickPrice && this._priceClick != null && typeof this.opts.onPrice === "function") {
      this.opts.onPrice(this._priceClick);
      this._priceClick = null;
      this.pickPrice = false;
      this.drag = null;
      this.draw();
      return;
    }
    if (!this._moved && this.tool === "cursor" && !this.selected && typeof this.opts.onPrice === "function") {
      const hit = this.hit(e || { clientX: 0, clientY: 0 });
      if (hit && hit.valid) this.opts.onPrice(hit.p);
    }
    if (this.draft) {
      const need = this.needs(this.draft.kind);
      if (need === -1) {
        if ((this.draft.pts || []).length > 1) this.commitDraft();
        else this.draft = null;
      } else if (this._moved && this.placed(this.draft) >= 2 && need === 2) {
        this.commitDraft();
      }
    }
    this.drag = null;
    this.canvas.style.cursor = this.cursorFor();
    this.draw();
  }

  /** Escape: drop the draft first, then the selection. */
  cancel() {
    if (this.draft) { this.draft = null; this.draw(); return true; }
    if (this.selected) { this.select(null); return true; }
    return false;
  }

  /* ===================================================== touch gestures == */

  /**
   * Is this a finger?
   *
   * The last pointer to touch the canvas is the honest answer once the
   * trader has interacted. Before that there is nothing to go on, so the
   * device's own capability stands in - otherwise the first tap on a
   * phone is tested against mouse tolerances, and the handles are drawn
   * at mouse size until something has already been grabbed.
   *
   * A hybrid laptop reports coarse too, and that is the right default:
   * generous targets cost a mouse user nothing.
   */
  /**
   * Is THIS event a finger?
   *
   * `coarse` answers for the device and deliberately keeps its last
   * answer, which is right for sizing handles but wrong for deciding
   * what a gesture meant: on a touchscreen laptop it stays true while a
   * mouse is being used. Anything that changes behaviour rather than
   * size asks this instead, and only falls back to the device when the
   * event itself has nothing to say.
   */
  isTouch(e) {
    if (e && e.pointerType) return e.pointerType === "touch" || e.pointerType === "pen";
    return this.coarse;
  }

  get coarse() {
    if (this._pointerType) return this._pointerType === "touch" || this._pointerType === "pen";
    if (this._coarseDevice == null) {
      try {
        const mm = (this.win || (typeof window !== "undefined" ? window : null));
        this._coarseDevice = !!(mm && mm.matchMedia && mm.matchMedia("(pointer: coarse)").matches);
      } catch { this._coarseDevice = false; }
    }
    return this._coarseDevice;
  }

  /**
   * How close counts as "on it", in CSS pixels.
   *
   * 8px is a mouse tolerance: a cursor is a single pixel and the user can
   * see exactly where it is. A fingertip covers roughly 9mm of glass -
   * about 40px - and the finger hides the very thing it is reaching for.
   * Grabbing a trendline on a phone was close to impossible at 8px, which
   * is why the drawing tools felt broken on mobile and fine on a desktop.
   *
   * The handles are drawn larger to match when a finger is in use, so the
   * target the trader sees is the target the code actually tests.
   */
  get grabRadius() { return this.coarse ? 22 : 8; }

  /** How far a pointer may wander before it stops counting as a tap. */
  get tapSlop() { return this.coarse ? 10 : 3; }

  /** The two live pointers, oldest first, or null. */
  _pinchPair() {
    if (!this.pointers || this.pointers.size < 2) return null;
    const it = this.pointers.values();
    return [it.next().value, it.next().value];
  }

  /**
   * Begin a pinch, abandoning whatever one finger had started.
   *
   * The second finger landing is a change of intent: the trader is no
   * longer drawing a trendline, they are framing the chart. Anything the
   * first finger began has to be rolled back, or a pinch leaves a stray
   * two-pixel line behind every time.
   */
  beginPinch() {
    const pair = this._pinchPair();
    if (!pair) return;
    const [a, b] = pair;
    if (this.drag && this.drag.mode === "shape") this.undo(true);
    this.drag = null;
    this.dragLevel = null;
    if (this.draft && this.needs(this.draft.kind) !== -1) this.draft = null;
    else if (this.draft) this.draft = null;
    const L = this._L || this.layout();
    this.pinch = {
      d: Math.hypot(a.x - b.x, a.y - b.y),
      mid: (a.x + b.x) / 2,
      span: this.span,
      off: this.offset,
      // Zoom about the point between the fingers rather than the middle
      // of the screen, so the bars under the hand stay under the hand.
      anchor: L ? ((a.x + b.x) / 2 - L.cellL) / (L.bw || 1) + L.start : null,
    };
    this.canvas.style.cursor = this.cursorFor();
  }

  /** Update zoom and position from the two live fingers. */
  movePinch() {
    const pair = this._pinchPair();
    if (!pair || !this.pinch) return;
    const [a, b] = pair;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = (a.x + b.x) / 2;
    const k = this.pinch.d / (d || 1);
    const most = Math.max(20, this.rows().length);
    this.span = Math.max(8, Math.min(most, Math.round(this.pinch.span * k)));
    const L = this.layout();
    if (L) {
      // Hold the anchor bar under the midpoint of the fingers, then apply
      // however far that midpoint has travelled. Pinch and two-finger pan
      // are one gesture, which is how every map and every chart the
      // trader already uses behaves.
      if (this.pinch.anchor != null) {
        const want = (mid - L.cellL) / (L.bw || 1) + L.start;
        this.offset += Math.round(want - this.pinch.anchor);
      } else {
        this.offset = this.pinch.off + Math.round((mid - this.pinch.mid) / (L.bw || 1));
      }
      this.clampOffset();
    }
    // One paint per frame, not one per finger per event. A pinch reports
    // a move for each finger and a phone can deliver them faster than it
    // can paint, so painting synchronously here lets the work pile up
    // behind the gesture and the chart lags the hand.
    this.scheduleDraw();
  }

  /**
   * Long press: the finger's right-click.
   *
   * The context menu - object settings, delete, the price actions - was
   * reachable only by right-dragging, which a touchscreen cannot do. On
   * a phone the menu simply did not exist, so a drawing could be made
   * and then never configured or removed except through the object list.
   *
   * Press and hold opens the same menu, at the same place, with the same
   * shape resolved underneath it.
   */
  armLongPress(e) {
    this.clearLongPress();
    if (!e || (e.pointerType !== "touch" && e.pointerType !== "pen")) return;
    if (e.button && e.button !== 0) return;
    const x = e.clientX, y = e.clientY;
    const after = (typeof setTimeout === "function") ? setTimeout : null;
    if (!after) return;   // no timer in this host; press-and-hold simply does nothing
    this._longTimer = after(() => {
      this._longTimer = null;
      // Only if the finger is still down and alone: a second finger means
      // a pinch, and a lifted finger means it was a tap after all.
      if (!this.pointers || this.pointers.size !== 1) return;
      if (this._moved) return;
      this._longFired = true;
      this.drag = null;
      this.dragLevel = null;
      if (this.draft && this.placed(this.draft) <= 1) this.draft = null;
      const hit = this.hit({ clientX: x, clientY: y });
      const found = hit ? this.shapeAt(hit.L, hit.x, hit.y) : null;
      if (found && found.shape) this.select(found.shape);
      if (typeof this.opts.onMenu === "function") {
        this.opts.onMenu({
          x, y,
          shape: found ? found.shape : null,
          price: hit ? hit.p : null,
          touch: true,
        });
      }
      this.draw();
    }, 480);
  }

  clearLongPress() {
    if (this._longTimer && typeof clearTimeout === "function") clearTimeout(this._longTimer);
    this._longTimer = null;
  }

  /** A pointer went away for any reason: drop it and tidy up. */
  onCancel(e) {
    this.clearLongPress();
    this._longFired = false;
    if (e && this.pointers) this.pointers.delete(e.pointerId);
    if (this.pointers && this.pointers.size < 2) this.pinch = null;
    if (this.pointers && this.pointers.size === 0) {
      this.drag = null;
      this.dragLevel = null;
      this._priceClick = null;
      this.canvas.style.cursor = this.cursorFor();
      this.draw();
    }
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    SHAPE_POINTS, SHAPE_LABELS, CandleChart, barTime, mergeBar, ANNOTATIONS,
    sortBarsByTime, findBarIndex,
    // The volume profile's arithmetic, exported so it can be checked
    // against hand-worked histograms without a canvas.
    VP_SPANS, VP_KINDS, isVolumeProfile, volumeProfile, valueArea, developingProfile,
  };
}
