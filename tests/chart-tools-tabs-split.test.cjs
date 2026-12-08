/**
 * The chart workspace: the rail, the tabs and the split.
 *
 * Four reports, from the trader, in their words:
 *
 *   - the tools section scrolls sideways;
 *   - put icons on the side-panel tabs instead of the words;
 *   - take the border off the tool buttons and just lighten them a
 *     little so they can still be seen;
 *   - "the layout is broken — I want to put several charts up
 *     together and I can't".
 *
 *     node tests/chart-tools-tabs-split.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const RAW = read("apps/web/css/chart.css");
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, "");
const TOOLS = read("apps/web/js/chart-tools.js");
const APP = read("apps/web/js/app.js");
const HTML = read("apps/web/index.html");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
/* Every declaration a selector carries anywhere, joined - a selector
   appears more than once on purpose in this sheet. */
const rule = (sel) => {
  const all = [...CSS.matchAll(new RegExp(
    "(^|[,}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "gm"))];
  return all.length ? all.map((m) => m[2]).join(";") : null;
};

console.log("\nThe border round the tool buttons");

/* The transport's keys no longer share a class with the rail at all:
   the panel-shaped transport and its `.tvr-keys .tvr-btn` rules were
   deleted when the strip was rebuilt (they were also what made the
   exit key an oval), and every key on the strip is a `.tvr-key`. So
   the collision cannot come back by source order - there is no bare
   `.tvr-btn` border rule left to leak. */
check("no bare .tvr-btn rule draws a box any more",
  !/^\.tvr-btn \{[^}]*border: 1px solid var\(--line\)/m.test(CSS)
  && !/\.tvr-keys \.tvr-btn \{/.test(CSS),
  "the box around every tool was the replay transport's chrome, leaking");

/* The palette is a column again - floating it put its buttons over
   the candles and over the positions list, which is what the trader
   reported next. What he asked to lose was the panel look: the
   container's fill and frame, and the border round each tool. Those
   are gone; a tool at rest is bare, and only hover and armed light
   it. */
check("a tool at rest has no border and no plate",
  (() => {
    const r = rule(".tv .tv-rail .tvr-btn");
    return r && !/border: 1px/.test(r) && !/backdrop-filter/.test(r)
      && /background: transparent/.test(r);
  })());

check("...and is lit by a lighter patch instead, on hover and when armed",
  (() => {
    const hover = rule(".tv .tv-rail .tvr-btn:hover");
    const on = rule(".tv .tv-rail .tvr-btn.on");
    return hover && /background: rgb\(var\(--s8\)/.test(hover) && on && /accent-rgb/.test(on);
  })(),
  "asked for exactly: no border, just lighten the button a little so it can be seen");

check("the transport still has chrome of its own, under its own class",
  /\.tvr-strip \.tvr-key \{/.test(CSS)
  && /\.tvr-strip \.tvr-key\.is-main \{/.test(CSS));

console.log("\nThe side panel's tabs");

check("a tab carries an icon",
  /svg\(I\[ico\] \|\| I\.panel, "tvd-tab-i"\)/.test(TOOLS)
  && /\["activity", tt\("chart\.activity", "Activity"\), "tvd-activity", "clock"\]/.test(TOOLS));

check("every tab has one, including the ticket",
  (() => {
    /* The four in the array, plus the ticket, which is pushed on
       afterwards and so is not inside it. */
    const at = TOOLS.indexOf("const tabs = [");
    /* Replay is no longer one of them: it is armed on each chart and
       drawn in that chart's footer. */
    const body = TOOLS.slice(at, at + 3000);
    const rows = [...body.matchAll(/\["(\w+)", tt\([^;]*?\), "tvd-[\w-]+", "(\w+)"\]/g)];
    const ids = rows.map((m) => m[1]);
    /* Watch is no longer one of them either: the watchlist was taken
       out of the panel - the instrument picker in each chart's header
       answers the same question, searchably. */
    return ["activity", "objects", "props", "trade"]
      .every((id) => ids.includes(id))
      && !ids.includes("replay") && !ids.includes("watch");
  })());

check("the word is kept as the name, not thrown away",
  /title="\$\{esc\(label\)\}" aria-label="\$\{esc\(label\)\}"/.test(TOOLS)
  && /<span class="tvd-tab-t">\$\{esc\(label\)\}<\/span>/.test(TOOLS),
  "an icon-only control with no accessible name announces as 'button', five times over");

check("...and it is hidden by clipping rather than by display:none",
  (() => {
    const r = rule(".tvd-tab-t");
    return r && /clip-path: inset\(50%\)/.test(r) && !/display: none/.test(r);
  })(),
  "display:none takes it out of the accessibility tree too, which is the opposite of the point");

check("the strip no longer scrolls sideways",
  (() => {
    const r = rule(".tvd-tabs");
    return r && /display: grid/.test(r) && /grid-auto-columns: 1fr/.test(r)
      && /overflow: visible/.test(r);
  })(),
  "a tab strip you have to scroll to discover is a strip whose last tab nobody finds");

check("the hidden replay tab does not hold a column open",
  /\.tvd-tab\[hidden\] \{ display: none \}/.test(CSS),
  "in a grid of equal columns, a hidden-attribute tab would still take its share");

console.log("\nSeveral charts at once");

check("there are four arrangements and they describe themselves",
  (() => {
    const at = TOOLS.indexOf("const SPLITS = [");
    const body = TOOLS.slice(at, at + 600);
    return /\{ id: "1", cells: 1, cols: 1, rows: 1/.test(body)
      && /\{ id: "2v", cells: 2, cols: 2, rows: 1/.test(body)
      && /\{ id: "2h", cells: 2, cols: 1, rows: 2/.test(body)
      && /\{ id: "4", cells: 4, cols: 2, rows: 2/.test(body);
  })());

check("the picker's little diagram is drawn from the same numbers as the grid",
  (() => {
    const at = TOOLS.indexOf("function splitGlyph(sp)");
    const body = TOOLS.slice(at, at + 800);
    return /sp\.cols/.test(body) && /sp\.rows/.test(body) && /sp\.cells/.test(body);
  })(),
  "a hand-drawn icon per arrangement is an icon that can disagree with the layout");

check("the stage lays out from those numbers too",
  (() => {
    const r = rule(".tv-stage");
    return r && /repeat\(var\(--tv-cols, 1\), minmax\(0, 1fr\)\)/.test(r)
      && /repeat\(var\(--tv-rows, 1\), minmax\(0, 1fr\)\)/.test(r);
  })());

check("the first cell is never rebuilt",
  (() => {
    /* To the end of the function, not a fixed number of characters:
       applySplit has grown a guard and a comment since, and a check
       that a comment can break is a check nobody trusts. */
    const at = TOOLS.indexOf("function applySplit(id)");
    const body = TOOLS.slice(at, TOOLS.indexOf("\n  }", at));
    /* The main chart is a cell too now, so "the companions" is
       written as :not(.tv-cell-main) - and that is also what keeps
       the first cell out of every sweep. */
    return /stage\.querySelectorAll\("\.tv-cell:not\(\.tv-cell-main\)"\)/.test(body)
      && !/tv-chartbox/.test(body);
  })(),
  "it holds the drawings, the tools and the order ticket - tearing it down to move a wall "
  + "would throw all of that away");

check("a cell that falls out of the arrangement is hidden, not destroyed",
  /el\.hidden = i \+ 1 >= sp\.cells;/.test(TOOLS),
  "flipping from four to two and back should not lose the instruments chosen for three and four");

check("the arrangement is remembered",
  /write\(LS_SPLIT, want\.id\)/.test(TOOLS) && /applySplit\(splitRead\(\)\);/.test(TOOLS),
  "a workspace that forgets how many charts were on it is one you set up every morning");

/* Every cell picks its own, the main chart included - one builder
   makes all of their headers, which is what finally made the
   companions look like the chart they sit beside. The instrument
   opens the searchable list rather than a drop-down of everything. */
check("a companion cell picks its own instrument and interval",
  /data-cell-sym=/.test(TOOLS) && /data-cell-tf=/.test(TOOLS)
  /* The desk's own picker, mounted into the header, and the desk's
     own dropdown over a real <select> - not a control this page
     invented for itself. */
  && /data-pick-id="tv-cellsym-/.test(TOOLS)
  && /<select class="ctrl tv-cell-tf"/.test(TOOLS));

check("those pickers are named for anyone not looking at them",
  (() => {
    const at = TOOLS.indexOf("function cellTopHtml(n, o)");
    const body = TOOLS.slice(at, TOOLS.indexOf("\n  }\n", at));
    /* The instrument's label comes with the desk's picker; what this
       header has to name itself is the interval and the two
       buttons. */
    return (body.match(/aria-label=/g) || []).length >= 2;
  })());

check("the frames are built by the workspace and FILLED by the desk",
  /ui\.ctx\.onSplit\(sp, cellStates\(stage\)\)/.test(TOOLS)
  && /onSplit: \(sp, cells\) => \{ paintChartSplit\(sp, cells\)/.test(APP),
  "only the desk knows how to get bars for an instrument and what the tick stream is");

check("a companion gets its own chart, and never touches the main one",
  (() => {
    const at = APP.indexOf("async function loadSplitCell(");
    const body = APP.slice(at, APP.indexOf("\n}\n", at));
    /* With a key, and only with a key does anything a trader draws on
       a pane survive the pane being rebuilt. Still its own chart
       object - the main one is never mentioned in here - but built
       from deskChartOpts, the same option bag the chart opened from
       the EA list is built from: asked for over and over, a pane
       must not be a private, cut-down viewer. */
    return /cv\._splitChart = new CandleChart\(cv, deskChartOpts\(cv, key\)\)/.test(body)
      && /cv\._splitChart\.useKey\(key\)/.test(body)
      && !/S\.chart\b/.test(body);
  })());

check("cached bars are used before anything is downloaded",
  (() => {
    const at = APP.indexOf("async function loadSplitCell(");
    /* The whole function: it grew a block that clears the previous
       instrument's bars and tick, so a fixed 1600-character window
       stopped reaching the fetch. */
    const body = APP.slice(at, APP.indexOf("\n}\n", at));
    return body.indexOf("cachedCandlesFor") < body.indexOf("/api/candles");
  })(),
  "flipping the split on and off should not re-download what is already in memory");

check("a request that lands after the trader moved on is dropped",
  /if \(cv\._splitKey !== key \|\| !cv\.isConnected\) return;/.test(APP),
  "spinning the interval picker otherwise leaves four requests in the air, landing out of order");

check("the companions are fed on the same beat as the main chart",
  /syncChartSplit\(\);/.test(APP) && APP.includes("function syncChartSplit()"),
  "one live chart and three stale ones is worse than one chart");

check("a cell with no bars says so rather than lying",
  /\/\* a cell with no bars says so rather than lying \*\//.test(APP)
  && /paintVeil\(box, symbol, timeframe\)/.test(APP),
  "an empty rectangle while the bars come down reads as a dead pane");

check("the split is offered first in the menu called Layouts",
  (() => {
    const at = TOOLS.indexOf("function menuLayouts()");
    const body = TOOLS.slice(at, TOOLS.indexOf("\n  }", at));
    const split = body.indexOf("chart.split");
    const save = body.indexOf("chart.layout_save");
    /* indexOf answers -1 for something that is not there at all,
       which is smaller than any real position - so a window that had
       quietly stopped reaching the save button passed this loudest
       exactly when it had stopped proving anything. */
    return split >= 0 && save >= 0 && split < save;
  })(),
  "a trader opening 'Layouts' means what every chart site means by it: more than one chart");

check("picking an arrangement is wired",
  /const sp = e\.target\.closest\("\[data-split\]"\);/.test(TOOLS)
  && /applySplit\(sp\.dataset\.split\)/.test(TOOLS));

check("all four are named in all three packs",
  (() => {
    const keys = ["split", "split_1", "split_2v", "split_2h", "split_4", "split_hint"];
    const missing = [];
    for (const [code, d] of PACKS) {
      for (const k of keys) if (!d.chart[k]) missing.push(`${code}.chart.${k}`);
    }
    if (missing.length) console.log("       " + missing.join(", "));
    return missing.length === 0;
  })());

console.log("\nThe form controls that looked foreign");

check("a checkbox in this workspace is drawn by the desk, not by the platform",
  (() => {
    /* Read straight out of the sheet: this declaration is shared by a
       two-selector list, which the single-selector helper above does
       not match. */
    const at = CSS.indexOf('.tv-dock input[type="checkbox"],');
    const body = CSS.slice(at, at + 420);
    return at > 0 && /appearance: none/.test(body) && /inline-size: 15px/.test(body);
  })(),
  "the default control scales with the platform's own font, which is how one ends up "
  + "looking enormous next to 11px chrome");

check("it still shows that it is checked, and still takes focus visibly",
  /\.tv-dock input\[type="checkbox"\]:checked/.test(CSS)
  && /\.tv-dock input\[type="checkbox"\]:focus-visible/.test(CSS));

/* Reversed, on the trader's report: "the square save button in the
   multi-chart menu does not match the others." It was the one 36px
   square among buttons that are all a height and a label, and it
   read as a different kind of control. It wears its word again, and
   the field shares the row with it. */
check("the save button is shaped like every other button in this menu",
  /\.tvl-save \.tv-btn\.primary \{[^}]*inline-size: auto/.test(CSS)
  && !/\.tvl-save \.tv-btn\.primary \{[^}]*inline-size: 36px/.test(CSS)
  && /id="tv-layout-save"[\s\S]{0,200}tvb-label/.test(TOOLS));

console.log("\nHousekeeping");

check("the sheet still has exactly one phone block",
  (RAW.match(/@media \(max-width: 760px\)/g) || []).length === 1,
  "one block per breakpoint is the only way to read what this page does on a phone in one place");

check("the split arrangements are exported from the half of the file that defines them",
  /Object\.assign\(UI, \{ SPLITS, splitRead, applySplit \}\);/.test(TOOLS),
  "the export block in the description layer runs before the controller exists");

check("chart.css, chart-tools.js and app.js are stamped past the last release",
  (() => {
    for (const [file, was] of [["chart.css", 248], ["chart-tools.js", 250], ["app.js", 322]]) {
      const m = new RegExp(file.replace(".", "\\.") + "\\?v=desk(\\d+)").exec(HTML);
      if (!m || Number(m[1]) <= was) { console.log("       " + file + " is at " + (m ? m[1] : "none")); return false; }
    }
    return true;
  })());

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
