/**
 * Saved chart layouts.
 *
 * The one option every public chart site has in its header that this
 * desk did not: a named workspace. The rules worth pinning are the
 * ones that decide whether the list stays usable - what a save does to
 * a name that is taken, what comes back out of storage, and what is
 * deliberately not captured.
 *
 *     node tests/chart-layouts.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const TOOLS = read("apps/web/js/chart-tools.js");
const CSS = read("apps/web/css/chart.css").replace(/\/\*[\s\S]*?\*\//g, "");
const HTML = read("apps/web/index.html");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

const L = require("../apps/web/js/chart-layouts.js");

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};

const chart = () => ({
  type: "heikin", grid: true, crosshair: "dot", magnet: "weak", snapTime: true,
  scale: { auto: false, log: true, percent: false, invert: false },
  indicators: [
    { id: "a1", type: "ichimoku", params: { conv: 9, base: 26 }, visible: true },
    { id: "a2", type: "rsi", params: { period: 14 }, visible: false },
  ],
  offset: 420, zoom: 3.2, candles: new Array(5000),
});
const ctx = () => ({ symbol: "xauusd", timeframe: "H4" });

console.log("\nWhat a layout is");

check("it captures the setup: instrument, interval, candles, indicators, scales",
  (() => {
    const l = L.snapshot(chart(), ctx(), "gold swing");
    return l.name === "gold swing" && l.symbol === "XAUUSD" && l.timeframe === "H4"
      && l.type === "heikin" && l.crosshair === "dot" && l.magnet === "weak"
      && l.scale.log === true && l.scale.auto === false
      && l.indicators.length === 2 && l.indicators[0].params.conv === 9
      && l.indicators[1].visible === false;
  })());

check("it does not capture where the trader was looking",
  (() => {
    const l = L.snapshot(chart(), ctx(), "x");
    return !("offset" in l) && !("zoom" in l) && !("candles" in l);
  })(),
  "a layout that restored the scroll position would snap you back to last week");

check("drawings are not part of it",
  !/drawings/.test(read("apps/web/js/chart-layouts.js").replace(/\/\*[\s\S]*?\*\//g, "")),
  "a trend line anchored to gold, reopened on EURUSD, lands off the screen");

check("an unnamed layout names itself after what it is",
  L.snapshot(chart(), ctx(), "   ").name === "XAUUSD H4",
  "making someone think of a name first is a dialog in the way of a save");

console.log("\nWhat comes back out of storage");

check("a crosshair mode the engine has no branch for becomes the default",
  (() => {
    const l = L.normalise({ crosshair: "<img onerror=x>", magnet: "maximum" });
    return l.crosshair === "cross" && l.magnet === "off";
  })(),
  "localStorage is writable by anything on the page, and these are fed to setters");

check("indicator parameters are numbers or they are dropped",
  (() => {
    const l = L.normalise({ indicators: [{ type: "rsi", params: { period: "14", junk: "alert(1)" } }] });
    return l.indicators[0].params.period === 14 && !("junk" in l.indicators[0].params);
  })());

check("an indicator with no type is not kept",
  L.normalise({ indicators: [{ params: {} }, { type: "sma" }] }).indicators.length === 1);

check("names are cut rather than stored at any length",
  L.normalise({ name: "n".repeat(300) }).name.length === L.NAME_MAX);

check("the list cannot grow without end",
  L.list(Array.from({ length: 60 }, (_, i) => ({ name: "l" + i, saved: i }))).length === L.CAP);

check("the newest layout is first",
  (() => {
    const out = L.list([{ name: "old", saved: 1 }, { name: "new", saved: 9 }]);
    return out[0].name === "new";
  })());

console.log("\nSaving");

check("saving under a name that is taken replaces it",
  (() => {
    let all = L.save([], L.snapshot(chart(), ctx(), "gold"));
    const other = Object.assign(chart(), { type: "bar" });
    all = L.save(all, L.snapshot(other, ctx(), "gold"));
    return all.length === 1 && all[0].type === "bar";
  })(),
  "two layouts called the same thing is a list nobody can use; refusing the save loses the work");

check("...and the match on the name ignores case",
  L.save(L.save([], L.snapshot(chart(), ctx(), "Gold")), L.snapshot(chart(), ctx(), "gold")).length === 1);

check("a different name is a different layout",
  L.save(L.save([], L.snapshot(chart(), ctx(), "gold")), L.snapshot(chart(), ctx(), "silver")).length === 2);

check("each layout gets an id of its own",
  (() => {
    const all = L.save(L.save([], L.snapshot(chart(), ctx(), "a")), L.snapshot(chart(), ctx(), "b"));
    return all[0].id && all[1].id && all[0].id !== all[1].id;
  })());

check("removing takes exactly one",
  (() => {
    const all = L.save(L.save([], L.snapshot(chart(), ctx(), "a")), L.snapshot(chart(), ctx(), "b"));
    const left = L.remove(all, all[0].id);
    return left.length === 1 && left[0].id === all[1].id;
  })());

check("find returns null rather than throwing on an id that is gone",
  L.find([], "nope") === null);

console.log("\nKnowing which one is open");

check("a layout matches the chart it was taken from",
  L.matches(L.snapshot(chart(), ctx(), "a"), chart(), ctx()));

check("it stops matching once something is changed",
  (() => {
    const l = L.snapshot(chart(), ctx(), "a");
    const moved = Object.assign(chart(), { type: "bar" });
    return !L.matches(l, moved, ctx());
  })());

check("re-ordering the indicators is not a change",
  (() => {
    const l = L.snapshot(chart(), ctx(), "a");
    const c = chart();
    c.indicators.reverse();
    return L.matches(l, c, ctx());
  })(),
  "indicator order changes whenever one is removed and re-added");

check("the scroll position is not a change either",
  L.matches(L.snapshot(chart(), ctx(), "a"), Object.assign(chart(), { offset: 0 }), ctx()));

console.log("\nIn the chart page");

check("there is a Layouts button in the header, beside the other menus",
  /data-menu="layout"/.test(TOOLS) && /id="tv-layout-label"/.test(TOOLS));

check("the menu offers a save, a list, and a way to delete a row",
  /id="tv-layout-save"/.test(TOOLS) && /data-layout-load=/.test(TOOLS)
  && /data-layout-del=/.test(TOOLS));

check("all three are wired",
  /if \(e\.target\.closest\("#tv-layout-save"\)\)/.test(TOOLS)
  && /\[data-layout-load\]/.test(TOOLS) && /\[data-layout-del\]/.test(TOOLS));

check("pressing Enter in the name box saves",
  /if \(ev\.key === "Enter"\) \{ ev\.preventDefault\(\); saveLayoutFromMenu\(el\); \}/.test(TOOLS),
  "a one-field form that only submits by mouse is one people walk away from");

check("applying a layout clears the indicators before rebuilding them",
  (() => {
    const at = TOOLS.indexOf("function applyLayout(");
    const body = TOOLS.slice(at, at + 1600);
    return /removeIndicator\(ind\.id\)/.test(body) && /addIndicator\(ind\.type, ind\.params\)/.test(body)
      && body.indexOf("removeIndicator") < body.indexOf("addIndicator");
  })(),
  "a diff would have to decide what 'the same indicator with other parameters' means");

check("the symbol and the interval are handed back to the desk, not set here",
  (() => {
    const at = TOOLS.indexOf("function applyLayout(");
    const body = TOOLS.slice(at, at + 1600);
    return /ui\.ctx\.onTimeframe\(l\.timeframe\)/.test(body) && /ui\.ctx\.onSymbol\(l\.symbol\)/.test(body);
  })(),
  "both of them re-chart, which is the desk's job");

check("a save never throws when storage refuses",
  /catch \(e\) \{ \/\* private mode \*\/ \}/.test(TOOLS),
  "localStorage throws outright in private browsing on some phones");

check("a row is a row with buttons in it, not a button inside a button",
  (() => {
    const at = TOOLS.indexOf("function menuLayouts(");
    const body = TOOLS.slice(at, at + 2400);
    return /<div class="tvl-row/.test(body) && !/<button[^>]*>\s*<button/.test(body);
  })());

check("the delete button says which layout it deletes",
  /aria-label="\$\{esc\(tt\("common\.delete", "Remove"\)\)\} \$\{esc\(l\.name\)\}"/.test(TOOLS),
  "twenty buttons all announced as 'Remove' is a list that cannot be used by ear");

check("the row has somewhere for a long name to stop",
  /\.tvl-open \.tvm-text b,[\s\S]{0,120}text-overflow: ellipsis/.test(CSS)
  && /#tv-layout-label \{[^}]*text-overflow: ellipsis/.test(CSS));

check("the open layout is marked rather than removed from the list",
  /\.tvl-row\.on \{/.test(CSS));

check("the file is on the page before the chart that uses it",
  (() => {
    const a = HTML.indexOf("js/chart-layouts.js");
    const b = HTML.indexOf("js/chart-tools.js");
    return a > 0 && b > a;
  })());

check("chart.css and chart-tools.js are stamped past the last release",
  (() => {
    for (const [file, was] of [["chart.css", 246], ["chart-tools.js", 248]]) {
      const m = new RegExp(file.replace(".", "\\.") + "\\?v=desk(\\d+)").exec(HTML);
      if (!m || Number(m[1]) <= was) return false;
    }
    return true;
  })());

check("every layout string is in all three packs",
  (() => {
    const keys = ["layouts", "layout_save", "layout_name", "layout_saved",
      "layout_none", "layout_n_ind", "layout_hint"];
    const missing = [];
    for (const [code, d] of PACKS) {
      for (const k of keys) if (!d.chart || !d.chart[k]) missing.push(`${code}.chart.${k}`);
    }
    if (missing.length) console.log("       " + missing.join(", "));
    return missing.length === 0;
  })());

check("the count placeholder survives translation",
  PACKS.every(([, d]) => d.chart.layout_n_ind.includes("{n}")));

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
