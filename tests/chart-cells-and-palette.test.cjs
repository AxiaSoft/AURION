/**
 * The floating tool palette, and a chart per frame.
 *
 * Three reports, from the trader, in their words:
 *
 *   - "take the tools menu out of the container, it should not scroll
 *      sideways, and change the way that menu is shown - make it more
 *      modern, do not put it in a container";
 *   - the save-layout button is a square while the others are not,
 *     saving shows a big tick and no layout, and a saved layout can
 *     neither be renamed nor removed;
 *   - "the charts next to the main chart do not look like it; put the
 *     instrument and the interval on every chart including the main
 *     one; give each chart a replay button and show replay in each
 *     chart's footer instead of in Trade, even with one chart; empty
 *     the page header into the chart headers, keeping only the side
 *     panel and positions switches, and put the rest in a panel; let
 *     any chart fill the stage and come back".
 *
 *     node tests/chart-cells-and-palette.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const RAW = read("apps/web/css/chart.css");
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, "");
const TOOLS = read("apps/web/js/chart-tools.js");
const APP = read("apps/web/js/app.js");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
/* Every declaration a selector carries anywhere, joined: this sheet
   writes a selector more than once on purpose. */
const rule = (sel) => {
  const all = [...CSS.matchAll(new RegExp(
    "(^|[,}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "gm"))];
  return all.length ? all.map((m) => m[2]).join(";") : null;
};
/* The body of one function, from its name to the line that closes it
   at two spaces of indent. */
const fn = (src, name) => {
  const re = new RegExp("function " + name + "\\([\\s\\S]*?\\n  \\}", "m");
  const m = re.exec(src);
  return m ? m[0] : null;
};

console.log("\nThe tools, out of their box");

check("the palette draws no container of its own",
  (() => {
    const r = rule(".tv .tv-rail") || "";
    return /background:\s*none/.test(r) && /border:\s*0/.test(r) && /backdrop-filter:\s*none/.test(r);
  })(),
  "a panel, a border and a frost behind the tools is exactly the container that was asked to go");

/* It keeps its column. Floating it was tried and reported straight
   back: "now its buttons are in the way of the chart and of the
   positions panel." The container look is what had to go, not the
   column - the tools are bare, the strip is not. */
check("it keeps a column of its own rather than lying over the chart",
  !/position:\s*absolute/.test(rule(".tv .tv-rail") || "") &&
  /grid-template-columns:[^;]*var\(--tv-rail\)/.test(rule(".tv-body") || ""),
  "a floating palette put opaque buttons over the candles and over the positions list");

check("...so nothing has to be padded out of its way",
  !/padding-inline-start:\s*56px/.test(rule(".tv-stage") || ""));

check("it cannot scroll sideways, in any state",
  (() => {
    const r = rule(".tv .tv-rail") || "";
    return /overflow-x:\s*clip/.test(r) && /flex-direction:\s*column/.test(r);
  })(),
  "a single column with its horizontal overflow clipped has nowhere sideways to go");

check("...it scrolls down instead, which is the direction a column is read in",
  /overflow-y:\s*auto/.test(rule(".tv .tv-rail") || ""));

check("a tool is bare until it is hovered or armed",
  (() => {
    const r = rule(".tv .tv-rail .tvr-btn") || "";
    return !/backdrop-filter/.test(r) && /background:\s*transparent/.test(r)
      && /border-radius/.test(r);
  })());

check("the phone's bottom sheet is left alone",
  (() => {
    /* The sheet owns the bare .tv-rail selector; the palette is
       written at .tv .tv-rail inside a min-width block, so the two
       cannot style each other. */
    const at = CSS.indexOf("@media (min-width: 761px)");
    if (at < 0) return false;
    const block = CSS.slice(at, CSS.indexOf("\n}", CSS.indexOf(".tvr-more", at)));
    return !/(^|[,{};])\s*\.tv-rail\s*\{/.test(block);
  })(),
  "a second bare rule for the same element is a second definition of the same control");

console.log("\nThe header, emptied into a panel");

check("the bar keeps only the way out and the three switches",
  (() => {
    const top = fn(TOOLS, "topHtml") || "";
    const ids = [...top.matchAll(/<button[^>]*id="(tv-[a-z-]+)"/g)].map((m) => m[1]);
    const bar = ids.slice(0, ids.indexOf("tv-kit-pop") === -1 ? ids.length : ids.indexOf("tv-kit-pop"))
      .filter((id) => top.indexOf(`id="${id}"`) < top.indexOf('id="tv-kit-pop"'));
    return bar.sort().join(",") === ["tv-back", "tv-dock-toggle", "tv-kit", "tv-pos-toggle"].sort().join(",");
  })(),
  "anything else in the bar is something the trader asked to move onto the charts");

check("everything else is a panel behind one button",
  /id="tv-kit-pop"/.test(TOOLS) && /aria-controls="tv-kit-pop"/.test(TOOLS));

check("the panel's buttons run the bar's own handler",
  /kitPop\.onclick = onTopClick/.test(TOOLS),
  "otherwise a control would behave differently for having been moved");

check("the panel closes on a click outside it",
  /kitPop\.hidden\) return;[\s\S]{0,600}showKit\(false\)/.test(TOOLS));

check("...but not on a click in a menu it opened",
  /closest\("\.tv-menu"\)\) return/.test(TOOLS),
  "the menus are parented to the body, so closing the panel under one would leave it anchored to nothing");

console.log("\nEvery chart in the same frame");

check("one builder makes every chart's header, the main one included",
  (() => {
    const html = fn(TOOLS, "html") || "";
    return /cellTopHtml\(1, o\)/.test(html) && /cellEl/.test(TOOLS) &&
      /cellTopHtml\(n, /.test(TOOLS);
  })(),
  "two builders is how the companions came to look unlike the chart they sit beside");

check("the main chart is a cell like the others",
  /class="tv-cell tv-cell-main" data-cell="1"/.test(TOOLS));

check("...and keeps its own canvas, so the drawings and the ticket survive",
  /tv-cell-main[\s\S]{0,400}id="tv-chartbox"/.test(TOOLS));

check("a companion is numbered from two, and every sweep says so",
  /cellEl\(i \+ 2\)/.test(TOOLS) &&
  (TOOLS.match(/\.tv-cell:not\(\.tv-cell-main\)/g) || []).length >= 2,
  "a query for '.tv-cell' now catches the main chart too");

check("each chart carries its own instrument and interval",
  (() => {
    const top = fn(TOOLS, "cellTopHtml") || "";
    return /data-cell-sym="\$\{n\}"/.test(top) && /data-cell-tf="\$\{n\}"/.test(top);
  })());

/* The desk's drawer, not a drawer built for this page. Reported in
   those words: the chart page does not use the drawer system the
   desk already has. The header carries a mount and the desk fills it
   with the markets picker. */
check("the instrument is the desk's own searchable picker",
  /function mountCellPickers/.test(TOOLS)
  && /ctx\.mountPicker\(host, \{/.test(TOOLS)
  && !/function pickSymbolsHtml/.test(TOOLS));
/* And the interval is the desk's standard dropdown, which it gets by
   being a real <select> the desk upgrades. */
check("the interval is the desk's standard dropdown",
  /<select class="ctrl tv-cell-tf"/.test(TOOLS)
  && /ctx\.enhance\(sel\.parentNode \|\| sel\)/.test(TOOLS)
  && !/function openCellTimeframes/.test(TOOLS));

check("changing the main chart's instrument re-charts the desk",
  /if \(first && first !== ui\.ctx\.symbol && ui\.ctx\.onSymbol\) \{ ui\.ctx\.onSymbol\(first\); return; \}/.test(TOOLS),
  "and 'first' is cell one's new market whether it was picked there or swapped into it");

check("changing a companion's only refills that frame",
  /pickCellSymbol[\s\S]{0,1400}ui\.ctx\.onSplit\(SPLIT_BY_ID/.test(TOOLS));

check("a companion opens on the current instrument one step coarser",
  /function nextTimeframe/.test(TOOLS) &&
  /kept\.timeframe \|\| nextTimeframe\(/.test(TOOLS),
  "four identical charts is a split that tells the trader nothing");

/* ...unless the trader has already set that pane, in which case what
   they set is what comes back. Reported: the arrangement's panes had
   switched themselves to fifteen minutes after leaving the page. */
check("a pane that has been set before comes back as it was",
  /const LS_CELLS = "aurion\.chart\.cells"/.test(TOOLS)
  && /function cellsSave/.test(TOOLS)
  && /const kept = cellsRead\(\)\[String\(n\)\] \|\| \{\}/.test(TOOLS));

console.log("\nReplay, on the chart it belongs to");

check("the side panel's Replay tab is gone",
  !/\["replay", tt\("chart\.replay"/.test(TOOLS));

check("each chart arms its own from its own header",
  /data-cell-replay="\$\{n\}"/.test(TOOLS) && /function toggleCellReplay/.test(TOOLS));

check("the transport is drawn in that chart's footer",
  /function cellFootHtml/.test(TOOLS) && /host = cellFoot\(1\)/.test(TOOLS));

check("...including when there is only one chart",
  (() => {
    const html = fn(TOOLS, "html") || "";
    return /cellFootHtml\(1\)/.test(html);
  })(),
  "the single-chart case was called out by name");

check("the footer is hidden until a replay is armed",
  /data-cell-foot="\$\{n\}" hidden/.test(TOOLS));

check("a companion's replay is stepped by the half that owns its bars",
  /function cellReplay/.test(APP) && /onCellReplay/.test(APP) && /onCellReplay/.test(TOOLS),
  "the workspace does not know where a companion's candles came from and must not guess");

check("a replaying companion is not overwritten by the live series",
  /if \(cv\._rep\) return;/.test(APP),
  "feeding it live bars would take the trader back to now in the middle of a replay");

check("the footer's transport is laid out as a strip, not as the column it was",
  (() => {
    const r = rule(".tvr-strip") || "";
    return /display:\s*flex/.test(r) && /align-items:\s*center/.test(r);
  })());

console.log("\nOne chart, filling the stage");

check("every chart has the switch",
  /data-cell-max="\$\{n\}"/.test(TOOLS));

check("pressing it again is the way back",
  /stage\.dataset\.max === String\(n\) \? 0 : n/.test(TOOLS));

check("...and the icon says which of the two it will do",
  /I\.shrink : I\.expand/.test(TOOLS) && /shrink:/.test(TOOLS) && /expand:/.test(TOOLS));

check("the others are hidden rather than unsplit",
  /\.tv-stage\[data-max\] > \.tv-cell:not\(\.is-max\)\s*\{\s*display:\s*none/.test(CSS),
  "so what comes back is exactly the arrangement that was there before");

check("the canvases are told their size changed",
  /function maximiseCell[\s\S]{0,1600}ui\.chart\.resize\(\)/.test(TOOLS));

console.log("\nThe layouts menu");

check("the tick in a layout row is sized",
  (() => {
    const r = rule(".tvl-tick") || "";
    return /inline-size:\s*15px/.test(r) && /tvl-tick/.test(TOOLS);
  })(),
  "an unsized inline SVG takes the width of its box - that is the 'huge tick' that hid the layout");

check("...and it is no longer borrowing the menu class that never sized it",
  !/svg\(I\.tick, "tvm-tick"\)[\s\S]{0,200}data-layout-del/.test(TOOLS));

check("the save button is shaped like every other button here",
  (() => {
    const r = rule(".tvl-save .tv-btn.primary") || "";
    return /inline-size:\s*auto/.test(r) && /padding:\s*0 12px/.test(r) && !/inline-size:\s*36px/.test(r);
  })());

check("...and says what it does",
  /id="tv-layout-save"[\s\S]{0,300}tvb-label/.test(TOOLS));

check("a saved layout can be renamed",
  /data-layout-rename/.test(TOOLS) && /lib\.rename\(layoutsRead\(\)/.test(TOOLS));

check("...in the row, not in the browser's own dialog",
  /class="tvl-name tvl-rename"/.test(TOOLS) && !/prompt\(/.test(TOOLS));

check("...with Enter to keep it and Escape to leave it",
  /ev\.key === "Enter"[\s\S]{0,200}ev\.key === "Escape"/.test(TOOLS));

check("a saved layout can be written over",
  /data-layout-update/.test(TOOLS) && /next\.id = cur\.id/.test(TOOLS));

check("and removed",
  /data-layout-del/.test(TOOLS) && /lib\.remove\(layoutsRead\(\)/.test(TOOLS));

console.log("\nThe words");

const KEYS = ["chart_tools", "cell_max", "cell_min", "layout_rename", "layout_update"];
for (const [code, pack] of PACKS) {
  check(`${code} has every new chart string`,
    KEYS.every((k) => pack.chart && typeof pack.chart[k] === "string" && pack.chart[k].trim()),
    KEYS.filter((k) => !(pack.chart || {})[k]).join(", "));
}
check("the Persian and Arabic strings are not the English ones left in place",
  (() => {
    const [, en] = PACKS[0], [, fa] = PACKS[1], [, ar] = PACKS[2];
    return KEYS.every((k) => fa.chart[k] !== en.chart[k] && ar.chart[k] !== en.chart[k]);
  })());

console.log("\n" + (bad ? bad + " FAILED of " + n : n + " of " + n) + " checks passed");
process.exit(bad ? 1 : 0);
