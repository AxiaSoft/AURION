/**
 * The chart workspace, rebuilt.
 *
 * Asked for: replace the chart page design — modern, professional,
 * responsive. What is pinned here is the decision behind each rule,
 * not the pixel it currently resolves to. A test that asserts "12px"
 * is a test that has to be edited every time a designer breathes; a
 * test that asserts "the panes are separated by depth and not by
 * borders, and the borders come back in forced colours" survives the
 * next revision and still catches the regression that matters.
 *
 *     node tests/chart-redesign.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const RAW = fs.readFileSync(path.join(ROOT, "apps/web/css/chart.css"), "utf8");
/* Comments out, always: several rules below are explained in prose that
   quotes the very declaration being replaced, and a check reading the raw
   text would find the thing it was told to refuse inside the paragraph
   saying why it was refused. */
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, "");
/* The rebuild is the last layer in the sheet, and the cascade means it is
   the one that decides. Checks about the NEW design read this slice; checks
   about the sheet as a whole read all of it. */
/* The marker is in a banner comment, so it has to be found in the raw
   text and the comments stripped afterwards - looked for in CSS it is
   never there, and every check below would pass vacuously. */
const AT = RAW.indexOf("THE CHART WORKSPACE, REBUILT");
const NEW = AT >= 0 ? RAW.slice(AT).replace(/\/\*[\s\S]*?\*\//g, "") : "";

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
/* Every declaration this selector carries anywhere in the slice, joined.
   A selector appears more than once on purpose - a card is defined where
   it is a card and flattened again at the width where it is not - so
   reading only the last occurrence answers a question about the narrow
   screen when the question was about the wide one. Checks that care which
   block a rule is in slice the block out by hand instead. */
const rule = (sel, src) => {
  const all = [...src.matchAll(new RegExp(
    "(^|[,}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "gm"))];
  return all.length ? all.map((m) => m[2]).join(";") : null;
};

console.log("\nThe rebuild is there and it is last");

check("the rebuild layer exists",
  AT >= 0 && NEW.length > 2000);

check("it is the final layer, so it is the one the cascade listens to",
  AT >= 0 && RAW.indexOf("THE CHART WORKSPACE, REBUILT", AT + 1) === -1
  && NEW.length < RAW.length / 2,
  "appended rather than spliced through a sheet whose behaviour is already correct");

console.log("\nOne rhythm, not fourteen magic numbers");

check("every control size comes from a small set of tokens on .tv",
  (() => {
    const r = rule(".tv", NEW);
    return r && /--tvx-ctl:/.test(r) && /--tvx-gap:/.test(r)
      && /--tvx-r:/.test(r) && /--tvx-r-lg:/.test(r);
  })());

check("buttons and icon buttons are the same height by construction",
  (() => {
    const btn = rule(".tv-btn, .tv-icon", NEW);
    const ico = rule(".tv-icon", NEW);
    return btn && /height: var\(--tvx-ctl\)/.test(btn)
      && ico && /width: var\(--tvx-ctl\)/.test(ico);
  })(),
  "a square icon button beside a 30px text button is the oldest toolbar bug there is");

check("the design scales with the viewport instead of jumping at a breakpoint",
  (() => {
    const r = rule(".tv", NEW);
    return r && (r.match(/clamp\(/g) || []).length >= 2;
  })(),
  "a 13-inch laptop and a 32-inch monitor should get the same design at different densities");

console.log("\nDepth replaces borders");

check("the rail, the panel and the positions dock are lifted cards",
  [".tv-rail", ".tv-dock", ".tv-posdock"].every((sel) => {
    const r = rule(sel, NEW);
    return r && /border-radius: var\(--tvx-r-lg\)/.test(r) && /box-shadow: var\(--tvx-lift\)/.test(r);
  }),
  "the chart was a hole in the middle of a form; it is the surface the panes float on now");

check("the chart itself is inset and rounded where there is room for it",
  (() => {
    const r = rule(".tv-stage .chart-box", NEW);
    return r && /border-radius: var\(--tvx-r-lg\)/.test(r) && /overflow: hidden/.test(r);
  })());

check("...and square again where there is not",
  (() => {
    const at = NEW.indexOf("@media (max-width: 900px)");
    const body = NEW.slice(at, at + 260);
    return at > 0 && /\.tv-stage \{ padding: 0 \}/.test(body)
      && /border-radius: 0/.test(body);
  })(),
  "a radius against the window edge clips candles for nothing");

check("the lifted cards only exist at widths where they are cards",
  (() => {
    /* Below 1000px the panel is an overlay and below 900 the rail is a
       sheet across the top. Margins and a radius on an element that is
       pinned to the edge of the screen leave a strip of chart showing
       through the gap. */
    const railAt = NEW.indexOf("@media (min-width: 901px)");
    const dockAt = NEW.indexOf("@media (min-width: 1001px)");
    return railAt > 0 && dockAt > 0
      && NEW.indexOf(".tv-rail {", railAt) > railAt
      && NEW.indexOf(".tv-dock {", dockAt) > dockAt;
  })());

check("the header is NOT a floating card",
  (() => {
    const r = rule(".tv-top", NEW);
    return r && !/border-radius/.test(r) && !/box-shadow: var\(--tvx-lift\)/.test(r)
      && /border-bottom/.test(r);
  })(),
  "it is the lid of the workspace; lifting it leaves a gap at the top with nothing behind it");

check("the dividers are gone, because the trays group things now",
  /\.tv-top \.tv-div \{ display: none \}/.test(NEW),
  "a line inside a tray is a group marker contradicting a group marker");

console.log("\nThe header reads as decisions, not as buttons");

check("the instrument is the loudest thing in the bar",
  (() => {
    const sym = rule(".tv-sym b", NEW);
    const last = rule(".tv-quote-last", NEW);
    return sym && last && /font-weight: 700/.test(sym) && /clamp\(/.test(sym) && /clamp\(/.test(last);
  })(),
  "it is the one fact that tells you what you are looking at");

check("the interval tray is a groove with a lifted pill in it",
  (() => {
    const seg = rule(".tv-seg", NEW);
    const on = rule(".tvt-seg.on", NEW);
    return seg && /inset 0 1px 2px/.test(seg)
      && on && !/background: var\(--accent\)/.test(on) && /box-shadow/.test(on);
  })(),
  "a 1px tinted outline for the selected chip does not survive a bright room");

check("an open menu's button is marked as open",
  (() => {
    const r = rule('.tv-btn[aria-expanded="true"]', NEW);
    return r && /accent/.test(r);
  })(),
  "otherwise the only sign a menu belongs to a button is that it is near it");

console.log("\nResponsive: what folds, not what shrinks");

check("every breakpoint in the rebuild is on the documented scale",
  (() => {
    const SCALE = [1200, 1100, 1000, 900, 760, 560, 380];
    const stray = [];
    for (const m of NEW.matchAll(/(max-width|min-width):\s*(\d+)px/g)) {
      const px = Number(m[2]);
      const ok = m[1] === "max-width" ? SCALE.includes(px) : SCALE.includes(px - 1);
      if (!ok) stray.push(m[0]);
    }
    if (stray.length) console.log("       " + stray.join(", "));
    return stray.length === 0;
  })());

check("the labels that go first are the ones whose icons speak for themselves",
  (() => {
    const at = NEW.indexOf("@media (max-width: 1200px)");
    const body = NEW.slice(at, at + 220);
    return at > 0 && /#tv-layout-label/.test(body) && /#tv-tf-more/.test(body);
  })());

check("the quick intervals thin out before the bar has to scroll",
  /\.tv-seg \.tvt-seg:nth-child\(n \+ 4\) \{ display: none \}/.test(NEW),
  "the More menu beside them offers every interval anyway");

check("on a phone the instrument and the price fit without scrolling for them",
  (() => {
    const at = NEW.indexOf("@media (max-width: 560px)");
    const body = NEW.slice(at, at + 300);
    return at > 0 && /\.tv-seg \{ display: none \}/.test(body);
  })());

check("the rebuild never hides a control that has no other way in",
  (() => {
    /* Everything the rebuild hides at a narrow width must be reachable
       somewhere else: the intervals from the More menu, the layout and
       More labels are labels on buttons that stay, and undo/redo are a
       drawing convenience with the rail still present. A control with no
       second route must not appear in this list. */
    const hidden = [...NEW.matchAll(/^\s*([#.][\w\-#., +():>\[\]="]*)\s*\{[^}]*display: none/gm)]
      .map((m) => m[1].trim());
    const banned = ["#tv-back", "#tv-dock-toggle", "#tv-pos-toggle", "#tv-replay",
      '.tv-btn[data-menu="indicators"]', '.tv-btn[data-menu="settings"]', ".tv-sym"];
    const sinned = hidden.filter((h) => banned.includes(h));
    if (sinned.length) console.log("       " + sinned.join(", "));
    return sinned.length === 0;
  })());

console.log("\nIt degrades honestly");

check("forced colours get their borders back",
  (() => {
    const at = NEW.indexOf("@media (forced-colors: active)");
    const body = NEW.slice(at, at + 320);
    return at > 0 && /border: 1px solid CanvasText/.test(body)
      && /\.tv-rail/.test(body) && /\.tv-dock/.test(body) && /\.tv-menu/.test(body);
  })(),
  "panes separated by shadow alone merge into one field when the browser throws the shadow away");

check("reduced motion is still answered in exactly one place in the sheet",
  (RAW.match(/@media \(prefers-reduced-motion: reduce\)/g) || []).length === 1,
  "one place that answers 'what does this workspace do when motion is turned down'");

check("...and the new glass is dropped there with the rest of it",
  (() => {
    const at = CSS.indexOf("@media (prefers-reduced-motion: reduce)");
    const body = CSS.slice(at, at + 700);
    return /\.tv-round/.test(body) && /backdrop-filter: none/.test(body);
  })(),
  "a backdrop-filter recomposites everything behind it on every frame a chart repaints");

check("nothing in the rebuild is written in a bare hex colour",
  (() => {
    const hex = [...NEW.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0])
      .filter((h) => h !== "#06131a"); /* the documented on-accent fallback */
    if (hex.length) console.log("       " + hex.join(", "));
    return hex.length === 0;
  })(),
  "a hex is a colour that ignores the theme the trader chose");

check("right-to-left is handled where a margin is one-sided",
  (() => {
    const sided = [...NEW.matchAll(/html\[dir="rtl"\][^{]*\{/g)].length;
    return sided >= 2;
  })(),
  "this desk ships in Persian and Arabic; a card inset on one side only is inset on the wrong side there");

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
