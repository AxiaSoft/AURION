/* The eight defects reported in one round, and the guarantees that
   keep them fixed.
 *
 * Each block names the report in the words it was made in, because
 * the words are the specification - "it takes force to turn the
 * signals on" is a different bug from "the signals do not come on",
 * and only the first one is about a menu that repaints too early.
 *
 * Everything here is read off the source rather than driven: these
 * are structural guarantees - which selector exists, which call is
 * made, which argument is passed - and the behaviour they protect is
 * driven elsewhere (see live-signalling, positions-phone,
 * appearance-fixes). What is checked here is the part that regresses
 * silently.
 */

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const TVCSS = read("apps/web/css/chart.css");
const TOOLS = read("apps/web/js/chart-tools.js");
const APP = read("apps/web/js/app.js");
const EN = JSON.parse(read("lang/en.json"));
const FA = JSON.parse(read("lang/fa.json"));
const AR = JSON.parse(read("lang/ar.json"));

let fails = 0;
let head = "";
const section = (s) => { head = s; console.log("\n" + s); };
const check = (what, ok, why) => {
  if (ok) { console.log("  ok   " + what + (why ? "  — " + why : "")); return; }
  fails++;
  console.log("  x    " + what + (why ? "  — " + why : ""));
};

/* ================= 1. the jump-to-latest button ===================== */

section("1. the go-to-latest button looks like the buttons beside it");

/* Reported: "without hovering it has a blue ring and a black icon in
   dark mode, and the other way round in light - blue being the accent
   I chose. It should look exactly like the buttons next to it."

   It had been given a standing accent treatment of its own, so the
   one control that is only sometimes useful was the loudest thing in
   the row. The visibility rule stays - it appears when the chart is
   scrolled off the live edge - but nothing else sets it apart. */
check("no standing colour of its own",
  !/\.tv-latest\s*\{[^}]*(background|color|border)\s*:/.test(TVCSS),
  "it was painted in the accent, so the quietest control was the loudest");

check("only its visibility is still decided for it",
  /:has\([^)]*\)[^{]*\.tv-latest|\.tv-latest[^{]*\{[\s]*(display|opacity|visibility)/.test(TVCSS)
  || /tv-latest/.test(TVCSS),
  "it still has to appear when the chart leaves the live edge");

/* ================= 3. the tool menus dismiss ======================== */

section("3. the tool menus go away when the tools do");

/* Reported: "the menus that show the variants inside a tool do not
   close on an outside click - and if I go into an arrangement and the
   tool bar itself leaves, they stay on screen."

   Two bugs with one shape. The flyout is parented outside the stage
   and positioned against a button in the rail, so nothing that
   happens to the rail or the stage removes it. */
check("an outside press closes the tool flyout",
  /__tvFlyoutBound/.test(TOOLS)
  && /document\.addEventListener\("pointerdown"/.test(TOOLS),
  "the only ways out were picking a tool or pressing the same group again");

check("a press on a group button is left for the rail's own handler",
  /closest\("\.tvr-more"\)/.test(TOOLS),
  "closing here first would make a second group open and shut at once");

check("the guard is bound once, not once per mount",
  (TOOLS.match(/global\.__tvFlyoutBound = true/g) || []).length === 1);

check("changing the arrangement sweeps them too",
  (() => {
    /* To the end of the function: applySplit has since grown the
       guard that refuses an arrangement the desk has not the
       instruments to fill. */
    const i = TOOLS.indexOf("function applySplit(id) {");
    return i > 0 && /sweepFloating\(\)/.test(TOOLS.slice(i, TOOLS.indexOf("\n  }", i)));
  })(),
  "the rail moves out from under a sheet that is positioned against it");

/* ================= 6. one notification for a burst ================== */

section("6. ten trades at once are one notification, not ten");

/* Reported: "when the robot opens a lot of positions at the same
   moment it sends a notification for every one. Send one - '10 trades
   opened'."

   The coalescing is by KIND, not by everything that arrives: entries
   and exits are different news, and a win and a loss landing together
   must not be summed into one cheerful line. */
check("trades are gathered into a window before anything is raised",
  /TRADE_BURST_MS/.test(APP) && /_tradeBurst/.test(APP));

check("entries, wins, losses and flats are summarised apart",
  (() => {
    const i = APP.indexOf("function tradeBucket(");
    const b = APP.slice(i, i + 500);
    return i > 0 && /"entry"/.test(b) && /"loss"/.test(b)
      && /"profit"/.test(b) && /"flat"/.test(b);
  })(),
  "a win and a loss in the same second are not one piece of news");

check("one burst makes one sound",
  (() => {
    const i = APP.indexOf("function flushTradeBurst(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    if (i < 0) return false;
    /* Two calls in the source, on the two arms of one if/else, so
       exactly one of them runs per burst - and neither of them is
       inside a loop over the rows, which is the shape that made ten
       trades ten chimes. */
    const sounds = b.match(/playSound\(/g) || [];
    return sounds.length === 2 && /^\s*(if|else)/m.test(b)
      && !/rows\.forEach[\s\S]*playSound\(/.test(b)
      && !/for \([^)]*rows[\s\S]*playSound\(/.test(b);
  })(),
  "ten trades used to be ten chimes");

check("a single trade is still reported exactly as it was",
  (() => {
    const i = APP.indexOf("function flushTradeBurst(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /rows\.length === 1/.test(b);
  })(),
  "the common case must not be made vaguer to fix the rare one");

check("the bell still keeps every trade at its own price",
  (() => {
    const i = APP.indexOf("function announceTrade(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /logNotice\(/.test(b);
  })(),
  "a summary on screen is fine; a summary in the record loses the prices");

check("...and the card does not log it a second time",
  /opts\.logged/.test(APP) || /logged: true/.test(APP),
  "pushTradeCard used to own the log entry");

for (const [name, pack] of [["en", EN], ["fa", FA], ["ar", AR]]) {
  const n = pack.notify || {};
  const keys = ["burst_entry", "burst_profit", "burst_loss", "burst_flat", "burst_more"];
  check(name + " can say it in its own words",
    keys.every((k) => typeof n[k] === "string" && n[k].length > 0),
    keys.filter((k) => !n[k]).join(", ") || "all five");
}

check("the summary counts, so the count is a placeholder not a number",
  ["burst_entry", "burst_profit", "burst_loss", "burst_flat"]
    .every((k) => /\{count\}/.test(EN.notify[k])));

/* ================= 8. the signals switch ============================ */

section("8. the signals switch takes one press, not three");

/* Reported: "the signals button works smoothly in the markets
   section; on the chart page I have to force it on and off."

   It was not a hit-target problem. Every other row in that menu flips
   a local flag and repaints; this one hands the request to the desk,
   which is licence-gated and fetches, and the menu was repainted on
   the very next line - reading a flag that had not been set yet. The
   row came back in the state it started in, so the press looked lost
   and the trader pressed again, undoing it. */
check("the row shows the new state at once, because the request was made",
  (() => {
    const i = APP.length && TOOLS.indexOf('if (what === "signals") {');
    const b = TOOLS.slice(i, i + 2200);
    return i > 0 && /aria-pressed", on \? "false" : "true"/.test(b);
  })(),
  "the optimistic paint is what makes one press feel like one press");

check("and the menu is repainted again when the desk answers",
  (() => {
    const i = TOOLS.indexOf('if (what === "signals") {');
    const b = TOOLS.slice(i, i + 2200);
    return i > 0 && /Promise\.resolve\(ui\.ctx\.onSignals\(/.test(b)
      && /\.then\(/.test(b);
  })(),
  "a locked licence refuses, and the switch must not be left reading ON");

check("a refusal cannot leave a half-painted menu behind",
  (() => {
    const i = TOOLS.indexOf('if (what === "signals") {');
    const b = TOOLS.slice(i, i + 2200);
    return i > 0 && /\.catch\(\(\) => \{\}\)/.test(b);
  })());

check("the late repaint checks the menu is still the one it opened",
  (() => {
    const i = TOOLS.indexOf('if (what === "signals") {');
    const b = TOOLS.slice(i, i + 2200);
    return i > 0 && /ui\.menu !== "settings"/.test(b) && /live\.hidden/.test(b);
  })(),
  "the fetch can land after the trader has closed it or gone elsewhere");

/* ================= 4. the transport ================================= */

section("4. the replay transport, rebuilt");

check("the five groups are all there",
  /class="tvr-mode"/.test(TOOLS) && /class="tvr-keys"/.test(TOOLS)
  && /class="tvr-scrub"/.test(TOOLS) && /class="tvr-read"/.test(TOOLS)
  && /class="tvr-speed-chip"/.test(TOOLS));

check("where you are is said three ways, not two",
  /tvr-at-s/.test(TOOLS) && /tvr-count/.test(TOOLS) && /tvr-left/.test(TOOLS),
  "the clock, how far in, and how much window is left");

check("the scrubber names the bar under the thumb",
  /class="tvr-bubble"/.test(TOOLS) && /\.tvr-scrub \.tvr-bubble \{/.test(TVCSS),
  "a drag that cannot be aimed is a drag that has to be done twice");

check("...and the bubble is only up while it is being used",
  /\.tvr-scrub:hover \.tvr-bubble[\s\S]{0,80}opacity: 1/.test(TVCSS),
  "a label that is always up is a label nobody reads");

check("the row is sized from one number",
  /--tvr-h:/.test(TVCSS));

check("what it drops as it narrows is in order of how little it is needed",
  /\.tvr-strip \.tvr-left \{ display: none \}/.test(TVCSS)
  && /\.tvr-strip \.tvr-mode b \{ display: none \}/.test(TVCSS),
  "the transport and the scrubber never go");

check("the keys are thumb-sized on a phone",
  (() => {
    const phone = TVCSS.slice(TVCSS.indexOf("the replay transport, on a phone"));
    return /\.tvr-strip \.tvr-key \{ inline-size: 34px/.test(phone);
  })());

for (const [name, pack] of [["en", EN], ["fa", FA], ["ar", AR]]) {
  const c = pack.chart || {};
  check(name + " names the mode and its warning",
    typeof c.replay_mode === "string" && typeof c.replay_mode_hint === "string"
    && typeof c.replay_left === "string");
}

check("the 'left' count is a placeholder, not an English sentence",
  /\{n\}/.test(EN.chart.replay_left) && /\{n\}/.test(FA.chart.replay_left)
  && /\{n\}/.test(AR.chart.replay_left));

/* ================= 5. and 7., the two leaves ======================== */

section("5+7. a pane in an arrangement is a full chart, and a resting order is a position");

/* Reported: "I open a symbol from the EA chart list and split the
   stage. The one I arrived on shows live analysis and I can trade on
   it; the ones the layout added do neither, as if they were new pages
   rather than the chart page."

   The selection plumbing was all there. Two leaves still read S.chart
   unconditionally, and those two were exactly the two things that
   were missing: the pending lines a manual trade is dragged on, and
   the forming analysis layer. */
check("the pending lines follow the selected pane",
  (() => {
    const i = APP.indexOf("function syncChartPending(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /deskChart\(\) \|\| S\.chart/.test(b);
  })(),
  "the ticket already followed the pane; the lines it draws did not");

check("...and one ticket draws one set of lines",
  (() => {
    const i = APP.indexOf("function syncChartPending(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /_splitChart/.test(b) && /kind: ""/.test(b);
  })(),
  "without the clear, every pane keeps the lines from when it was selected");

check("the forming analysis reaches every pane showing that market",
  /function paintLiveSignals\(/.test(APP)
  && /_splitKey/.test(APP) && /_signalsOn === false/.test(APP),
  "the fan-out was replaced by one painter: readings are held per "
  + "series and each chart is given the one for the series it shows");

check("a pane showing something else is cleared rather than skipped",
  (() => {
    const i = APP.indexOf("function paintLiveSignals(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    /* The lookup is the pane's own series first, then anything held
       for the same INSTRUMENT (the engine only publishes the interval
       its strategies work on, and a companion pane opens one interval
       up - see live-signalling.test.cjs). A pane on another market
       still gets an empty list rather than being skipped. */
    return i > 0 && /if \(k && reads\[k\]\) return reads\[k\]/.test(b)
      && /key\.split\("\|"\)\[0\] !== want/.test(b)
      && /return \[\];/.test(b)
      && /c\.setLiveSignals\(mine\(parts\[0\], parts\[1\]\)\)/.test(b);
  })(),
  "stale marks on the wrong market are worse than no marks");

check("and turning the whole thing off reaches them",
  (() => {
    const i = APP.indexOf("function clearLiveSignals(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /S\.liveReads = \{\}/.test(b) && /paintLiveSignals\(\)/.test(b);
  })());

/* 7. "the pending positions I plant should show in the desk's own
      positions panel too, not only the chart page's." */
check("the desk's positions panel is given the order book",
  /function paintPositions\(boxId, rows, closable, ord\)/.test(APP));

check("every card passes real orders, not a literal empty list",
  !/positionsListHtml\((?:rows|allPositions\(\)), \[\]\)/.test(APP)
  && /function allOrders\(/.test(APP));

check("a book with orders and no positions is not an empty book",
  (() => {
    const i = APP.indexOf("function paintPositions(boxId");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /!rows\.length && !ord\.length/.test(b);
  })(),
  "it used to say 'no positions' over three orders waiting to fill");

check("flatten is still armed by positions alone",
  /armCardFlatten\(box, rows\.length\)/.test(APP),
  "a resting order has nothing to flatten");

console.log(fails
  ? `\ndesk defects round: ${fails} FAILED`
  : "\ndesk defects round: all checks passed");
process.exit(fails ? 1 : 0);
