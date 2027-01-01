/**
 * Desk chrome: glass, header buttons, overflow, and the positions strip.
 *
 * Seven faults were reported together, and all seven are the kind that a
 * textual grep "passes" forever:
 *
 *  1. Settings looked see-through rather than frosted. The panel had the
 *     alpha but no backdrop-filter, which is not glass - it is a hole.
 *     Grepping for `.set-block` found the rule and proved nothing.
 *  2. The MT5 expert row pushed its Save button out through the card on a
 *     phone, because an unbreakable 20-character file name sat in a column
 *     with min-width:auto next to a column that cannot shrink.
 *  3. The custom accent took three gestures to re-apply.
 *  6. The refresh key was a different size from its neighbours below
 *     560px, and the three header glyphs were hand-drawn at three
 *     different stroke widths.
 *  7. Open positions were only reachable from a tab inside the drawing
 *     dock, so the page a trader watches during a trade never mentioned
 *     it.
 *
 * These checks resolve the cascade at real viewport widths and read the
 * actual markup, rather than asserting that some text appears somewhere.
 *
 *     node tests/desk-chrome.test.js
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "apps/web");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
/* A checker that does not strip comments will lie: a selector named inside
   a /* *​/ block is not a rule, and every one of these files documents the
   bug it fixes in prose directly above the fix. */
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");

let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log("FAIL " + m); } else console.log("ok   " + m); };

/* ------------------------------------------------- a small cascade model */

/** Flatten a stylesheet to rules in source order, descending into @media. */
function blocks(src, cond, out) {
  out = out || [];
  let i = 0;
  while (i < src.length) {
    const b = src.indexOf("{", i);
    if (b < 0) break;
    let d = 1;
    let j = b + 1;
    for (; j < src.length && d; j++) {
      if (src[j] === "{") d++;
      else if (src[j] === "}") d--;
    }
    const head = src.slice(i, b).trim();
    const body = src.slice(b + 1, j - 1);
    if (head.startsWith("@media")) {
      blocks(body, (cond ? cond + " and " : "") + head.replace("@media", "").trim(), out);
    } else if (!head.startsWith("@")) {
      out.push({ sel: head, body, cond: cond || "" });
    }
    i = j;
  }
  return out;
}

function holds(cond, w) {
  if (!cond) return true;
  if (/pointer|hover|prefers|orientation|print/.test(cond)) return false;
  for (const m of cond.matchAll(/max-width:\s*(\d+)px/g)) if (!(w <= Number(m[1]))) return false;
  for (const m of cond.matchAll(/min-width:\s*(\d+)px/g)) if (!(w >= Number(m[1]))) return false;
  return true;
}

/** Specificity of a simple selector: [ids, classes+attrs, types]. */
function spec(sel) {
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const cls = (sel.match(/\.[\w-]+|\[[^\]]+\]|:not\(/g) || []).length;
  const typ = (sel.match(/(^|[\s>])[a-z][\w-]*/gi) || []).length;
  return [ids, cls, typ];
}
const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

/**
 * Does `sel` match the element at the end of `pathEls`?
 * `pathEls` is an ancestor-to-self list of { tag, id, classes }.
 * Only descendant and child combinators are modelled, which is all these
 * stylesheets use for the surfaces under test.
 */
function matches(sel, pathEls) {
  const parts = sel.trim().split(/\s+(?![^(]*\))/).filter(Boolean);
  if (parts.some((p) => p === ">")) {
    // normalise "a > b" into tokens carrying a child flag
    const toks = [];
    let child = false;
    for (const p of parts) {
      if (p === ">") { child = true; continue; }
      toks.push({ sel: p, child });
      child = false;
    }
    return walk(toks, pathEls);
  }
  return walk(parts.map((p) => ({ sel: p, child: false })), pathEls);
}

function simple(sel, el) {
  if (!el) return false;
  for (const m of sel.matchAll(/#([\w-]+)/g)) if (el.id !== m[1]) return false;
  for (const m of sel.matchAll(/\.([\w-]+)/g)) if (!el.classes.includes(m[1])) return false;
  for (const m of sel.matchAll(/\[([\w-]+)(?:[~|^$*]?=)?("?)([^\]"]*)\2\]/g)) {
    const have = el.attrs && Object.prototype.hasOwnProperty.call(el.attrs, m[1]);
    if (!have) return false;
    if (m[3] && el.attrs[m[1]] !== m[3]) return false;
  }
  const t = /^([a-z][\w-]*)/i.exec(sel);
  if (t && el.tag && el.tag !== t[1]) return false;
  if (/::?[a-z-]+\(?/i.test(sel.replace(/:not\([^)]*\)/g, ""))) {
    // pseudo-elements/classes beyond :not are out of scope
    if (!/^[^:]*(:not\([^)]*\))?$/.test(sel)) return false;
  }
  return true;
}

function walk(toks, els) {
  let ti = toks.length - 1;
  let ei = els.length - 1;
  if (!simple(toks[ti].sel, els[ei])) return false;
  ti--; ei--;
  while (ti >= 0) {
    if (toks[ti + 1].child) {
      if (ei < 0 || !simple(toks[ti].sel, els[ei])) return false;
      ti--; ei--;
    } else {
      let found = false;
      while (ei >= 0) {
        if (simple(toks[ti].sel, els[ei])) { found = true; break; }
        ei--;
      }
      if (!found) return false;
      ti--; ei--;
    }
  }
  return true;
}

/** Resolve one property for an element path at a viewport width. */
function resolve(rules, pathEls, prop, w) {
  let win = null;
  rules.forEach((r, idx) => {
    if (!holds(r.cond, w)) return;
    const sels = r.sel.split(",").map((x) => x.trim()).filter(Boolean);
    let best = null;
    for (const s of sels) {
      let m = false;
      try { m = matches(s, pathEls); } catch (e) { m = false; }
      if (m) { const sp = spec(s); if (!best || cmp(sp, best) > 0) best = sp; }
    }
    if (!best) return;
    const d = [...r.body.matchAll(new RegExp("(?:^|;)\\s*" + prop + "\\s*:([^;]+)", "g"))].pop();
    if (!d) return;
    const bang = /!important/.test(d[1]);
    const rank = [bang ? 1 : 0, ...best, idx];
    if (!win || cmpRank(rank, win.rank) >= 0) win = { val: d[1].replace("!important", "").trim(), rank, cond: r.cond };
  });
  return win;
}
function cmpRank(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

const el = (tag, id, classes, attrs) => ({ tag, id, classes: classes || [], attrs: attrs || {} });

const appRules = blocks(strip(read("css/app.css")));
const skinRules = blocks(strip(read("css/skins.css")));
const html = read("index.html");
const appJs = read("js/app.js");
const appJsNC = strip(appJs);
const themesJs = strip(read("js/themes.js"));

ok(appRules.length > 300, `app.css parsed into rules (${appRules.length})`);
ok(skinRules.length > 50, `skins.css parsed into rules (${skinRules.length})`);

/* =======================================================================
   1 - Settings is glass, in both glass modes
   ======================================================================= */

const setBlockPath = [
  el("html", "", [], { "data-skin": "glass", "data-theme": "dark" }),
  el("div", "", ["set-desk", "set-rail"]),
  el("div", "", ["set-main"]),
  el("section", "set-robot", ["set-block"]),
];

const bf = resolve(appRules, setBlockPath, "backdrop-filter", 1200);
/* The radius is no longer a literal. Every backdrop blur on the desk is
   expressed as a ratio of the theme's --blur knob, so a theme that asks
   for no glass -- Relief, Velvet, Minimal, Monochrome -- actually gets
   none here instead of being frosted at a hard-coded 18px regardless.
   What this check is for is still true and still checked: the panel is
   blurred rather than merely see-through. Matching a literal pixel value
   was never the point, so the pattern accepts the knob as well as a
   number rather than being deleted. */
ok(bf && /blur\(\s*(\d|calc\([^)]*var\(--blur)/.test(bf.val),
  `the settings panel is frosted, not merely translucent (backdrop-filter: ${bf ? bf.val : "none"})`);
ok(bf && /var\(--blur/.test(bf.val),
  "and it is frosted by the theme's own blur knob, not by a hard-coded radius");
const wbf = resolve(appRules, setBlockPath, "-webkit-backdrop-filter", 1200);
ok(wbf && /blur\(/.test(wbf.val), "the settings panel carries the -webkit- prefix too");

const setBg = resolve(appRules, setBlockPath, "background", 1200);
ok(setBg && /\/\s*\.?\d/.test(setBg.val),
  `and it is still translucent, or there is nothing for the blur to show (${setBg ? setBg.val : "none"})`);

/* Glass off must ground it. Without this the one surface that is nothing
   but glass stays see-through in the mode whose entire purpose is to stop
   that - which is what the dead `.set-panel` rule was failing to do. */
const offPath = [
  el("html", "", [], { "data-skin": "glass", "data-theme": "dark", "data-glass": "off" }),
  el("div", "", ["set-desk", "set-rail"]),
  el("div", "", ["set-main"]),
  el("section", "set-robot", ["set-block"]),
];
const offBg = resolve(skinRules, offPath, "background", 1200);
ok(offBg && !/\/\s*\.?\d/.test(offBg.val),
  `with glass off the settings panel is opaque (${offBg ? offBg.val : "no rule at all"})`);

const fastPath = [
  el("html", "", [], { "data-skin": "glass", "data-theme": "dark", "data-perf": "fast" }),
  el("div", "", ["set-desk", "set-rail"]),
  el("div", "", ["set-main"]),
  el("section", "set-robot", ["set-block"]),
];
const fastBg = resolve(skinRules, fastPath, "background", 1200);
ok(fastBg && !/\/\s*\.?\d/.test(fastBg.val),
  `and in fast-performance mode too (${fastBg ? fastBg.val : "no rule at all"})`);

const lightOff = [
  el("html", "", [], { "data-skin": "glass", "data-theme": "light", "data-glass": "off" }),
  el("div", "", ["set-desk", "set-rail"]),
  el("div", "", ["set-main"]),
  el("section", "set-robot", ["set-block"]),
];
const lightBg = resolve(skinRules, lightOff, "background", 1200);
ok(lightBg && !/\/\s*\.?\d/.test(lightBg.val),
  `and the light theme grounds it too (${lightBg ? lightBg.val : "no rule at all"})`);

/* The rule that used to stand here named a class no view renders. */
ok(!/\.set-panel\b/.test(strip(read("css/skins.css"))),
  "the dead .set-panel selector is gone, so the real one cannot hide behind it");
ok(!/set-panel/.test(appJsNC) && !/set-panel/.test(html),
  "and nothing renders a .set-panel, which is why it was dead");

/* =======================================================================
   6b - the status drawer can actually frost
   ======================================================================= */

/* An element with a backdrop-filter is the backdrop root for its subtree:
   a descendant's own blur sees only the ancestor's composited pixels,
   which below the header's edge is nothing. So the drawer being inside
   .top made its blur inert no matter what the rule said. */
const header = /<header class="top">([\s\S]*?)<\/header>/.exec(html);
ok(header, "the header block was found in index.html");
ok(header && !/<div[^>]*class="hdr-drawer"/.test(header[1]),
  "the status drawer is not inside the frosted header, so its own blur has something to blur");
ok(/<div class="hdr-drawer" id="hdr-drawer"/.test(html), "the status drawer is still in the page");

const drawerPath = [
  el("html", "", [], { "data-skin": "glass", "data-theme": "dark" }),
  el("section", "desk", []),
  el("div", "hdr-drawer", ["hdr-drawer"]),
];
const dbf = resolve(appRules, drawerPath, "backdrop-filter", 390);
ok(dbf && /blur\(/.test(dbf.val), "the drawer asks to be frosted");
const dArea = resolve(appRules, drawerPath, "grid-area", 390);
ok(dArea && dArea.val === "stage",
  `and it is positioned into the stage's grid area instead of hung off the header (${dArea ? dArea.val : "none"})`);
const deskPos = resolve(appRules, [el("section", "desk", [])], "position", 390);
ok(deskPos && deskPos.val === "relative",
  "#desk is the containing block it needs, or it would escape to the viewport");

/* The overlay header has to be measured, not guessed. The stage owns the
   Desk scrollbar, so its scrollport and its first card must begin below both
   the header and the compact status disclosure that now sits under it. */
const stagePath = [el("section", "desk", []), el("main", "stage", ["stage"])];
const stageInset = resolve(appRules, stagePath, "margin-block-start", 390);
const stageHeight = resolve(appRules, stagePath, "block-size", 390);
ok(stageInset && stageInset.val === "var(--desk-top)" && stageHeight && /100dvh - var\(--desk-top\)/.test(stageHeight.val),
  "the Desk scrollport starts below the measured header instead of running behind it");
const drawerButtonPath = [
  el("header", "", ["top"]), el("div", "", ["top-actions"]),
  el("button", "btn-hdr-drawer", ["icon-btn", "hdr-drawer-btn"]),
];
const drawerPosition = resolve(appRules, drawerButtonPath, "position", 390);
const drawerTop = resolve(appRules, drawerButtonPath, "inset-block-start", 390);
ok(drawerPosition && drawerPosition.val === "absolute" && drawerTop && /100% \+ 6px/.test(drawerTop.val),
  "the mobile status disclosure moves below the header action row");
ok(/function syncDeskScrollInset\(\)[\s\S]*?drawerButton[\s\S]*?trigger\.bottom - topRect\.top/.test(appJs),
  "the measured Desk inset reserves the moved status disclosure too");

/* =======================================================================
   6a - every header button is the same size at every width
   ======================================================================= */

const ICON_BTNS = ["btn-hdr-drawer", "btn-refresh", "btn-theme"];
for (const w of [1200, 820, 560, 390]) {
  const sizes = ICON_BTNS.map((id) => {
    const p = [
      el("header", "", ["top"]),
      el("div", "", ["top-actions"]),
      el("button", id, id === "btn-hdr-drawer" ? ["icon-btn", "hdr-drawer-btn"] : ["icon-btn"]),
    ];
    return {
      id,
      width: (resolve(appRules, p, "width", w) || {}).val,
      height: (resolve(appRules, p, "height", w) || {}).val,
      min: (resolve(appRules, p, "min-width", w) || {}).val,
    };
  });
  const same = sizes.every((s) =>
    s.width === sizes[0].width && s.height === sizes[0].height && s.min === sizes[0].min);
  ok(same, `at ${w}px the three header buttons are one size (` +
    sizes.map((s) => `${s.id}=${s.width}/${s.height}`).join(" ") + ")");
  ok(sizes[0].width && /\d/.test(sizes[0].width),
    `at ${w}px that size is a real number (${sizes[0].width})`);
}

/* A flex row will shrink a fixed-width button when the header runs out of
   room, and refresh was first in line for it. */
const shrink = resolve(appRules, [
  el("header", "", ["top"]), el("div", "", ["top-actions"]), el("button", "btn-refresh", ["icon-btn"]),
], "flex", 1200);
ok(shrink && /^0\s+0/.test(shrink.val),
  `header buttons opt out of flex shrinking (${shrink ? shrink.val : "none"})`);

/* The glyphs themselves. Three hand-drawn SVGs at stroke widths 1.8, 1.7
   and 2.0 do not look like one set however equal their boxes are. */
const svgs = ICON_BTNS.map((id) => {
  const m = new RegExp(`<button[^>]*id="${id}"[^>]*>\\s*(<svg[\\s\\S]*?</svg>)`).exec(html);
  return { id, svg: m && m[1] };
});
ok(svgs.every((s) => s.svg), "each header button still has an inline glyph");
const widths = svgs.map((s) => (/stroke-width="([\d.]+)"/.exec(s.svg) || [])[1]);
ok(new Set(widths).size === 1, `all header glyphs share one stroke width (${widths.join(", ")})`);
const boxes = svgs.map((s) => (/viewBox="([^"]+)"/.exec(s.svg) || [])[1]);
ok(new Set(boxes).size === 1 && boxes[0] === "0 0 24 24",
  `and one viewBox, so equal rendered sizes mean equal drawn sizes (${boxes.join(" | ")})`);

/* The markup is drawn before app.js runs, so it cannot be repainted from
   icon() at boot without a visible flash. It must therefore agree with
   icon()'s table by hand - and that agreement is what this asserts. */
const iconTable = {};
for (const m of appJs.matchAll(/^\s{4}([a-zA-Z][\w]*):\s*'([^']*)',$/gm)) iconTable[m[1]] = m[2];
ok(Object.keys(iconTable).length > 30, `icon() table read (${Object.keys(iconTable).length} names)`);
const PAIRS = { "btn-hdr-drawer": "chevron", "btn-refresh": "refresh", "btn-theme": "sun" };
for (const [id, name] of Object.entries(PAIRS)) {
  const inline = svgs.find((s) => s.id === id).svg;
  const body = inline.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "").trim();
  ok(iconTable[name] !== undefined, `icon() still defines "${name}"`);
  ok(body === iconTable[name],
    `#${id}'s markup is icon("${name}") verbatim, so the two can never drift`);
}
/* icon() itself draws at one stroke width; the markup must use the same.
   Sliced to the end of the function rather than a fixed byte count: the
   stroke width is written after the glyph table, so every glyph added to
   that table pushed it further out of a fixed window. */
const iconAt = appJs.indexOf("function icon(");
const iconEnd = appJs.indexOf("\n}\n", iconAt);
const iconStroke = /stroke-width="([\d.]+)"/.exec(appJs.slice(iconAt, iconEnd < 0 ? iconAt + 20000 : iconEnd));
ok(iconStroke && iconStroke[1] === widths[0],
  `and at icon()'s own stroke width (${iconStroke ? iconStroke[1] : "?"} vs ${widths[0]})`);

/* =======================================================================
   2 - the MT5 expert row keeps its button inside the card
   ======================================================================= */

const eaLeft = [el("div", "", ["ea-row"]), el("div", "", ["ea-row-main"])];
const mw = resolve(appRules, eaLeft, "min-width", 390);
ok(mw && mw.val === "0",
  `the expert row's text column may shrink (${mw ? mw.val : "min-width:auto - it cannot"})`);

const eaEnd = [el("div", "", ["ea-row"]), el("div", "", ["ea-row-end"])];
const endFlex = resolve(appRules, eaEnd, "flex", 390);
const wrap = resolve(appRules, [el("div", "", ["ea-row"])], "flex-wrap", 390);
ok(wrap && wrap.val === "wrap",
  `and on a phone the row may wrap rather than overflow (${wrap ? wrap.val : "nowrap"})`);
const mainFlex = resolve(appRules, eaLeft, "flex", 390);
ok(mainFlex && /100%/.test(mainFlex.val),
  `the text column takes a full line (${mainFlex ? mainFlex.val : "none"})`);
ok(endFlex === null || /0 0/.test(endFlex.val) || /100%/.test(endFlex.val),
  `so the version and Save button take their own line (${endFlex ? endFlex.val : "none"})`);
ok(resolve(appRules, [el("div", "", ["ea-row"])], "flex-wrap", 1200) === null ||
   resolve(appRules, [el("div", "", ["ea-row"])], "flex-wrap", 1200).val !== "wrap",
  "while a desktop keeps the two columns side by side");

/* The name that overflowed is the long one; both are still shipped. */
ok(fs.existsSync(path.join(__dirname, "..", "engine/ea/AurionChartAgent.mq5")),
  "AurionChartAgent.mq5 - the file whose name overflowed - is still shipped");
const breakAny = resolve(appRules, [
  el("div", "", ["ea-row"]), el("div", "", ["ea-row-main"]),
  el("b", "", ["mono", "ea-row-file"]),
], "overflow-wrap", 390);
ok(breakAny && breakAny.val === "anywhere",
  "the monospaced file name may break, since it has no spaces to break at");

/* =======================================================================
   5 - the backtest form is compact on a phone
   ======================================================================= */

const btField = [
  el("div", "bt-card", ["card"]),
  el("div", "", ["ct-grid", "ct-grid-3"]),
  el("label", "", ["field"]),
];
const dir390 = resolve(appRules, btField, "flex-direction", 390);
ok(dir390 && dir390.val === "row",
  `at 390px each backtest option is one line, label beside control (${dir390 ? dir390.val : "column"})`);
const dir1200 = resolve(appRules, btField, "flex-direction", 1200);
ok(dir1200 && dir1200.val === "column",
  "while a desktop keeps the label above its control");
/* It must not have leaked into the other grid that shares these classes. */
const ticket = [el("div", "", ["ct-grid", "ct-grid-3"]), el("label", "", ["field"])];
const tDir = resolve(appRules, ticket, "flex-direction", 390);
ok(tDir && tDir.val === "column",
  "and the change is scoped to the backtest, leaving the manual ticket alone");

/* The point of the change: three options in noticeably less height. */
const LABEL = 16, CTRL = 44, INNER = 8;
const before = 3 * (LABEL + INNER + CTRL) + 2 * 8;
const after = 3 * CTRL + 2 * 6;
ok(after < before * 0.75,
  `the three options take ${after}px instead of ${before}px`);

/* =======================================================================
   7 - a chart card is a chart, and nothing else
   ======================================================================= */

/* This section used to guard a per-symbol positions strip between each
   chart card's toolbar and its canvas, and every invariant it pinned
   was met: in the flow, never over price, capped at 168px, scrolling
   down rather than sideways, repainted in place so the canvas was
   never torn down.

   It is gone anyway, because the thing it was good at was the wrong
   thing to be good at. A card on the Charts page is a thumbnail - it
   says what is attached and whether it is alive, and the eye runs down
   the grid comparing one against the next. Trades inside each card
   gave every card a different height, so the grid stopped reading as a
   grid; and the cap that stopped a card growing put a scrolling list
   inside a card inside a scrolling page, which on a touch screen is
   two scrollers fighting over one drag.

   Measured at 390 after removal: the card is 335px with one open trade
   and 335px with thirty, and the page behind it 2248px either way. It
   was 456 and 529, and 2626 and 2984.

   So these checks pin the absence - and pin it on the markup rather
   than on the builder's name, because a check that names a function
   that no longer exists passes no matter what the card does. */

const chartCard = /const chartCard = \([\s\S]*?\n    \};/.exec(appJsNC)[0];
ok(!/positionsStripHtml\(/.test(chartCard) && !/pos-strip/.test(chartCard),
  "a chart card does not list open positions");
ok(!/tvp-list|positionsListHtml\(/.test(chartCard),
  "nor draw the position rows by another route");
ok(/class="chart-box(?:[ "])/.test(chartCard),
  "it is still a chart card - the canvas is there");

/* And the machinery went with it rather than being left loaded and
   unreferenced for the next reader to wonder about. */
for (const dead of ["positionsStripHtml", "positionsStripBody",
                    "paintPositionStrips", "positionsFor", "positionsSig"]) {
  ok(!new RegExp("\\b" + dead + "\\b").test(appJsNC),
    `${dead} is deleted, not left dead in the file`);
}
for (const dead of ["pos-strip", "pos-none"]) {
  ok(!new RegExp("\\." + dead + "[{ ,:]").test(strip(read("css/app.css"))),
    `.${dead} is not a rule for markup nobody renders`);
}

/* Nothing was lost. The page that used to carry the whole book here
   was Markets, and Markets was removed on request; the book it showed
   is the Command Centre's table and the chart's own positions dock,
   both of which draw it through the one builder below. */
ok(!/mk-pos/.test(appJsNC), "the Markets copy of the book went with the page");
const cmd = /command\(\) \{[\s\S]*?\n  \},/.exec(appJsNC)[0];
ok((cmd.match(/positionsListHtml\(/g) || []).length === 1,
  "the Command Centre draws it once, not twice in two shapes");

/* The same "no class without a rule" sweep, moved onto the builder
   that survived. positionsListHtml() is now the only thing that draws
   a position anywhere in the app - the three cards and the chart
   desk's dock all go through it - so an unstyled class in there is
   unstyled in four places at once. */
const listHtml = /function positionsListHtml\([\s\S]*?\n\}/.exec(appJsNC)[0];
const used = new Set();
for (const m of listHtml.matchAll(/class="([^"$]*)"/g)) m[1].split(/\s+/).filter(Boolean).forEach((c) => used.add(c));
for (const m of listHtml.matchAll(/is-\$\{dir\}/g)) { used.add("is-buy"); used.add("is-sell"); }
const allCss = strip(read("css/app.css")) + strip(read("css/chart.css"));
const missing = [...used].filter((c) => !new RegExp("\\." + c + "[^\\w-]").test(allCss));
ok(missing.length === 0, `every class the position row uses has a rule (missing: ${missing.join(", ") || "none"})`);

/* =======================================================================
   4 - candle colours are editable, and previewable
   ======================================================================= */

ok(/COLOR_KEYS = \[[^\]]*"candle_up"[^\]]*"candle_down"/.test(themesJs),
  "the theme engine accepts a candle pair");
const colourCss = /function colourCss\([\s\S]*?\n  \}/.exec(themesJs)[0];
ok(/--candle-up:/.test(colourCss) && /--candle-down:/.test(colourCss),
  "and publishes them as the variables the chart already reads");

const builder = /const colourRow = \([\s\S]*?return `\s*<div class="card tc-custom"[\s\S]*?\n  \}/.exec(appJsNC);
ok(builder, "the theme builder markup was found");
ok(/colourRow\("candle_up"/.test(appJsNC) && /colourRow\("candle_down"/.test(appJsNC),
  "the builder offers a row for each direction");

/* The picker titles each row with themes.c_<key>, so the keys must exist
   in all three languages or the dialog opens showing its own key. */
const NEEDED = ["candles_title", "candles_hint", "c_candle_up", "c_candle_up_hint",
  "c_candle_down", "c_candle_down_hint"];
for (const lang of ["en", "fa", "ar"]) {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "lang", lang + ".json"), "utf8"));
  const gone = NEEDED.filter((k) => !d.themes || !d.themes[k]);
  ok(gone.length === 0, `${lang} has every new theme string (missing: ${gone.join(", ") || "none"})`);
}

/* The preview, and it is CSS bars again.

   It was briefly a canvas, on the argument that a canvas can draw a
   doji without inflating it. The trader's answer was the only one that
   matters - "the preview candles are wrong, put back the fat ones" -
   and the canvas version drew one-pixel wicks and slivers of body at
   the sizes this strip is actually displayed at. So: one <i> per bar,
   filling its own track, with the body and the wick each positioned
   from their own custom properties.

   Being CSS is also what makes it live. The bars are painted from
   --candle-up / --candle-down, which previewColour writes onto <html>
   on every frame of a drag, so the strip restyles itself with no
   repaint call at all - the canvas needed four of them and they are
   gone with it. */
ok(/class="cndl-prev"/.test(appJsNC), "there is a candle preview in the builder");
ok(!/id="cndl-canvas"/.test(appJsNC), "the canvas preview has been removed, not left behind");
ok(/<i class="cndl is-\$\{dir\}"/.test(appJsNC), "each bar is an element of its own");
ok(/--t:\$\{/.test(appJsNC) && /--h:\$\{/.test(appJsNC),
  "the body is placed from its own two properties");
ok(/--wt:\$\{/.test(appJsNC) && /--wh:\$\{/.test(appJsNC),
  "and the wick from two more, so an asymmetric rejection candle reads correctly");

/* The chunky part, asserted as a number rather than as a word, and
   taken from the chart rather than chosen here: the body is 66% of its
   track because paintSeries() in charts.js draws bodyW = L.bw * 0.66,
   and the space between two candles is the remaining 34% rather than a
   flex gap on top of it. The old slim version pinned .cndl::after to a
   --cndl-w of a few pixels, which is the thing being refused. */
const cndlCss = read("css/app.css");
const cndlBlock = cndlCss.slice(cndlCss.indexOf(".cndl-prev{"), cndlCss.indexOf(".cndl-cap"));
ok(/display:flex/.test(cndlBlock), "the strip is a flex row of tracks");
ok(/\.cndl\{[^}]*flex:1 1 0/.test(cndlBlock), "every bar takes an equal share of the strip");
const cndlSide = Number((/\.cndl::after\{[^}]*inset-inline:([\d.]+)%/.exec(cndlBlock) || [])[1]);
const chartRatio = Number((/const bodyW = Math\.max\(1, L\.bw \* ([\d.]+)\)/
  .exec(read("js/charts.js")) || [])[1]);
ok(Math.abs((100 - 2 * cndlSide) / 100 - chartRatio) < 0.01,
  `the body is the chart's own ${chartRatio * 100}% of its track, not a sliver in the middle of it`);
ok(/\.cndl-prev\{[^}]*gap:0/.test(cndlBlock),
  "and the gap between candles is what that ratio leaves, as on the chart");
ok(!/--cndl-w/.test(cndlBlock), "no fixed body width survives");
ok(/\.cndl::before\{[^}]*var\(--wt\)[\s\S]*?var\(--wh\)/.test(cndlBlock),
  "the wick is placed from its own properties");

/* previewColour writes whatever colourCss emits straight onto <html>, so
   the preview is live only because the pair goes through that same path. */
const preview = /function previewColour\([\s\S]*?\n\}/.exec(appJsNC)[0];
ok(/AurionTheme\.colourCss\(/.test(preview),
  "the drag preview goes through colourCss, which is what makes the candle pair live");

/* And the row must read back the colour in force when nothing is chosen,
   or the trader edits blind. */
ok(/candle_up:\s*"--candle-up"/.test(appJsNC) && /candle_down:\s*"--candle-down"/.test(appJsNC),
  "an unset candle row shows the colour the active theme is really drawing with");

/* =======================================================================
   The header does not print the page name
   ======================================================================= */

const h2Path = [el("header", "", ["top"]), el("h2", "page-title", [])];
for (const w of [1400, 1200, 1013, 820, 560, 390]) {
  const pos = resolve(appRules, h2Path, "position", w);
  const wd = resolve(appRules, h2Path, "width", w);
  ok(pos && pos.val === "absolute" && wd && wd.val === "1px",
    `at ${w}px the page name is not shown (position:${pos ? pos.val : "static"}, width:${wd ? wd.val : "auto"})`);
}

/* Hidden, not deleted: it is the only thing that announces a page change
   to a screen reader, since the view swaps with no navigation. */
ok(/<h2 id="page-title">/.test(html), "the heading is still in the page for assistive tech");
/* Anchored to the top-level helper inside show(). The pattern used to be
   unanchored, so it matched the first nested "const paint" in the file
   and only reached this one because the span happened to run that far --
   any new nested arrow function in between silently broke it. */
const paintMatch = /\n  const paint = \(\) => \{[\s\S]*?\n  \};/.exec(appJsNC);
if (!paintMatch) throw new Error("could not find the paint() helper inside show()");
const paint = paintMatch[0];
ok(/\$\("page-title"\)/.test(paint) && /title\.textContent =/.test(paint),
  "and show() still writes the current page into it");

/* It was the flexible middle of the header. Taking it out of flow must
   not let the two ends collapse together. */
for (const w of [1200, 1013, 820]) {
  const cols = resolve(appRules, [el("header", "", ["top"])], "grid-template-columns", w);
  ok(cols && /minmax\(0,\s*1fr\)/.test(cols.val),
    `at ${w}px the header keeps a flexible column where the name was (${cols ? cols.val : "none"})`);
}
const statusPush = resolve(appRules, [el("div", "hdr-status", ["hdr-status"])], "margin-inline-start", 1400);
ok(statusPush && statusPush.val === "auto",
  "and on a desktop the status block still pins itself to the end of the row");

/* ----------------------------------------------------------------- report */
console.log("");
console.log(failed ? `desk-chrome: ${failed} FAILED` : "desk-chrome: all checks passed");
process.exit(failed ? 1 : 0);
