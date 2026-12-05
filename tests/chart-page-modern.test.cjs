/**
 * The chart page, brought up to what a chart page is expected to be.
 *
 * Asked for after looking at a public charting site: the Aurion chart
 * page should be like that one, and better. The three things that
 * site leads with and this workspace did not have were the price in
 * the header, a watchlist beside the chart that switches it, and a
 * market clock. These checks pin those, and pin the ways each of them
 * can be got wrong - a clock that outlives its workspace, a price
 * read off a four-hour candle, a change percentage invented out of a
 * series that does not reach back far enough.
 *
 *     node tests/chart-page-modern.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const TOOLS = read("apps/web/js/chart-tools.js");
const APP = read("apps/web/js/app.js");
const CSS = read("apps/web/css/chart.css");
const HTML = read("apps/web/index.html");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);

/* ───────────────────────── the price ──────────────────────────── */
section("The header states the price");

/* The price now sits in the header of the chart it is the price of.
   That became the only honest place for it once the stage could hold
   four charts: a price beside the back button belongs to none of
   them in particular. Each cell has its own [data-cell-last], and the
   change is per-cell too, so that four panes read alike. */
check("the price is in the header of the chart it belongs to",
  /data-cell-last="\$\{n\}"/.test(TOOLS) && /data-cell-chg="\$\{n\}"/.test(TOOLS),
  "the trader had to read the last price off an axis the crosshair had moved");

check("it shows nothing rather than a zero until there is a price",
  /class="tv-cell-chg mono" data-cell-chg="\$\{n\}"><\/span>/.test(TOOLS) &&
  /\.tv-cell-chg:empty\s*\{\s*display:\s*none/.test(CSS),
  "a seeded zero in a price field is read as a price");

check("no tick and no bars means the price is cleared, not dashed",
  /if \(lastEl\) lastEl\.textContent = "";[\s\S]{0,200}chg\.textContent = ""/.test(TOOLS));

check("the price comes from the tick before the candle",
  (() => {
    const at = APP.indexOf("function paintChartQuote(");
    const body = APP.slice(at, at + 1400);
    return /const bid = Number\(t\.bid\)/.test(body)
      && body.indexOf("Number.isFinite(bid) ? bid") < body.indexOf("rows[rows.length - 1].c");
  })(),
  "on H4 the last candle is a price from this afternoon");

check("the change is measured against the day's open, or not at all",
  (() => {
    const at = APP.indexOf("function paintChartQuote(");
    const body = APP.slice(at, at + 1600);
    return /let pct = NaN;/.test(body) && /startsWith\(today\)/.test(body);
  })(),
  "an invented denominator is worse than no percentage");

check("the percentage carries its sign in the text, not only in a colour",
  /const sign = pct > 0 \? "\+" : "";/.test(TOOLS)
  && /\.tv-quote-chg\.up/.test(CSS) && /\.tv-quote-chg\.down/.test(CSS));

/* ──────────────────────── the watchlist ───────────────────────── */
section("A watchlist beside the chart, and it switches the chart");

check("the panel has a watchlist tab, and it is the first one",
  (() => {
    const at = TOOLS.indexOf("const tabs = [");
    const body = TOOLS.slice(at, at + 600);
    return /\["watch", tt\("chart.watchlist"/.test(body)
      && body.indexOf('"watch"') < body.indexOf('"activity"');
  })(),
  "it is the only pane that answers 'what else is moving'");

check("the pane exists and is filled by the desk, not by the panel",
  /\$\{pane\("watch", "tvd-watch", "tvd-watch-pane", `<div class="tvw" id="tv-watch"><\/div>`\)\}/.test(TOOLS)
  && /watchlist: paintWatch/.test(TOOLS)
  && /AurionChartUI\.watchlist\(watchRowsHtml\(\)\)/.test(APP),
  "two renderers of one list drift apart - the desk owns the ticks");

check("pressing a row puts that symbol on the chart",
  (() => {
    const at = TOOLS.indexOf("function paintWatch(");
    const body = TOOLS.slice(at, at + 1200);
    return /ui\.ctx\.onSymbol\(sym\)/.test(body)
      && /sym === \(ui\.ctx && ui\.ctx\.symbol\)/.test(body);
  })(),
  "and the symbol already on screen is not offered as a destination");

check("an empty list says why it is empty",
  /chart\.watch_empty/.test(TOOLS),
  "a blank pane reads as a broken pane");

check("the row already on the chart is marked and not pressable",
  /\.tvw \.wl-row\.is-on \{[^}]*cursor: default/.test(CSS));

/* ────────────────────────── the clock ─────────────────────────── */
section("A market clock, in UTC, that does not outlive its chart");

check("the clock is in the status bar",
  /id="tv-clock"/.test(TOOLS) && /chart\.clock_utc/.test(TOOLS));

check("it is UTC in every locale, built from the UTC parts",
  (() => {
    const at = TOOLS.indexOf("function startClock(");
    const body = TOOLS.slice(at, at + 900).replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    return /getUTCHours\(\)/.test(body) && /getUTCSeconds\(\)/.test(body)
      && !/toLocaleTimeString/.test(body);
  })(),
  "the desk runs in three locales and two calendars");

check("starting one stops the one before it",
  (() => {
    const at = TOOLS.indexOf("function startClock(");
    const body = TOOLS.slice(at, at + 200);
    return /stopClock\(\);/.test(body);
  })(),
  "a per-mount interval ticks for the rest of the session");

check("it is stopped when the workspace is swept away",
  (() => {
    const at = TOOLS.indexOf("function sweepFloating(");
    return /stopClock\(\);/.test(TOOLS.slice(at, at + 500));
  })());

check("a clock whose element has gone stops itself",
  /if \(!el\) \{ stopClock\(\); return; \}/.test(TOOLS));

/* ──────────────────────── the header look ─────────────────────── */
section("The header reads as groups, not as a run of buttons");

check("the bar has room to breathe",
  /\.tv-top \{[^}]*min-block-size: 46px/.test(CSS));

check("the current timeframe is not a solid block of accent",
  (() => {
    /* The LAST declaration wins in a cascade, so that is the one this
       check has to read.

       What is pinned is the decision, not the colour that happened to
       implement it: the selected chip must not be a flat fill of the
       accent. At full accent it was the loudest thing in the header -
       louder than the instrument and louder than the price - for a
       fact that changes three times a minute. A tint and a lifted
       neutral pill in a sunken groove are both acceptable answers;
       `background: var(--accent)` is not. */
    const all = [...CSS.matchAll(/\.tvt-seg\.on \{([^}]*)\}/g)];
    const last = all[all.length - 1];
    return last && !/background:\s*var\(--accent\)/.test(last[1]);
  })(),
  "at full accent it was louder than the instrument and the price");

check("nothing new is written in a bare hex",
  (() => {
    const at = CSS.indexOf("The chart page, brought up to what a chart page is expected to be");
    const block = CSS.slice(at);
    // Fallbacks inside var() are allowed - they are what makes a
    // half-defined theme survive - but a bare colour is not.
    const bare = [...block.matchAll(/#[0-9a-f]{3,8}\b/gi)]
      .filter((m) => !/,\s*$/.test(block.slice(Math.max(0, m.index - 3), m.index)));
    return bare.length === 0;
  })(),
  "every colour has to come from the theme");

check("the phone keeps the price and drops the chip",
  (() => {
    const at = CSS.indexOf("@media (max-width: 760px) {");
    const body = CSS.slice(at, at + 1200);
    return /\.tv-quote-chg \{ display: none \}/.test(body)
      && /\.tv-quote-last \{ font-size: 14px \}/.test(body);
  })());

check("and the sheet still has exactly one 760px block",
  (CSS.match(/@media \(max-width: 760px\)/g) || []).length === 1,
  "a second one is invisible to the layout test that slices the first");

/* ─────────────────────────── language ─────────────────────────── */
section("None of it is an island of English");

for (const key of ["watchlist", "watch_empty", "clock_utc"]) {
  check("chart." + key + " is in every pack", PACKS.every(([, d]) => d.chart && d.chart[key]));
}
check("the packs are not just the English copied across",
  (() => {
    const en = PACKS.find(([c]) => c === "en")[1].chart;
    const fa = PACKS.find(([c]) => c === "fa")[1].chart;
    return ["watchlist", "watch_empty"].every((k) => fa[k] && fa[k] !== en[k]);
  })());

/* ──────────────────────── cache stamps ────────────────────────── */
section("The browser is told the files changed");

/* The exact number moves with every release, so what is pinned is
   that each file carries a stamp at all and that it is not the one
   the chart page shipped with before this work. A literal that has to
   be edited on every change is a test that teaches people to edit
   tests. */
for (const [file, was] of [["chart.css", 244], ["chart-tools.js", 246], ["app.js", 319]]) {
  check(file + " is stamped past its last release",
    (() => {
      const m = new RegExp(file.replace(".", "\\.") + "\\?v=desk(\\d+)").exec(HTML);
      return Boolean(m) && Number(m[1]) > was;
    })(),
    "an unstamped change is a change the trader does not get");
}

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
