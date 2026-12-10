/**
 * Five reports, in the trader's words:
 *
 *   1. "I switch the sessions indicator on and the chart suddenly
 *      takes a strange height, it is drawn broken and it does not
 *      look real any more. I want a clean, professional, real
 *      rectangle on the chart."
 *   2. "the market selector is not live, in the moment."
 *   3. "buy and sell should have black or white text depending on
 *      their own colour, so the text can be read."
 *   4. "on the update page, in Persian or Arabic the progress bar
 *      starts from the middle and runs — in English it does not."
 *   5. "make the backtest trade by the robot's settings the way it
 *      really trades, and add a section that goes into the robot
 *      settings — like the way it goes to the prop settings page —
 *      but those settings must not be applied to the real robot. And
 *      the back-to-backtest buttons on those two pages should be a
 *      circle that travels with the user, with a suitable icon."
 *
 *     node tests/sessions-market-ink-and-bt-robot.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const CHARTS = read("apps/web/js/charts.js");
const SERIES = read("apps/web/js/chart-series.js");
const RAWCSS = read("apps/web/css/app.css");
const CSS = RAWCSS.replace(/\/\*[\s\S]*?\*\//g, "");
const TRADER = read("engine/aurion/runtime/trader.py");
const HTML = read("apps/web/index.html");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
/* Every declaration a selector carries anywhere, joined. */
const rule = (sel) => {
  const all = [...CSS.matchAll(new RegExp(
    "(^|[,}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "gm"))];
  return all.length ? all.map((m) => m[2]).join(";") : null;
};

console.log("\n1. The sessions indicator no longer flattens the chart");

check("a zone is kept out of the price range",
  (() => {
    const at = CHARTS.indexOf("for (const ind of this.indicators) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("if (mn === mx)", at));
    return /plot\.kind === "zone"/.test(body) && /continue;/.test(body);
  })(),
  "a session band is an array of 1s and 0s; folded into the price scale it "
  + "dragged the axis down to zero, which is the 'strange height' and the "
  + "candles collapsing into a line at the top");

check("...and the reason is written where the next reader will look",
  /A zone is not a price/.test(CHARTS));

/* It is a box, and a box of its own height.
   Reported next: the bands "must be drawn as a box, without taking
   the whole height". A full-height wash tints every price on the
   chart, and where two sessions overlap it tints it twice. */
check("the band is a box with an edge, not a full-height wash",
  (() => {
    const at = CHARTS.indexOf("paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("paintMainIndicators(L) {", at));
    return !/ctx\.fillRect\(x0, top, w, height\)/.test(body)
      && /L\.yOf\(hi\)/.test(body)
      && /ctx\.stroke\(\)/.test(body);
  })(),
  "a translucent wash with no edges is a smudge; the open and the close of a "
  + "session are exact times and the chart has to say so");

/* The lanes are gone. Asked for since: the session must be a box
   on the candles rather than a ribbon above them, so an overlap now
   reads from two boxes that cover different runs of bars at
   different heights, not from two slots in a strip. */
check("the box is bounded by the session's own bars",
  (() => {
    const at = CHARTS.indexOf("paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("paintMainIndicators(L) {", at));
    return !/const laneH =/.test(body)
      && /L\.yOf\(lo\)/.test(body) && /const pad = 3;/.test(body);
  })());

check("one fill per run of bars, not one per bar",
  (() => {
    const at = CHARTS.indexOf("paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("paintMainIndicators(L) {", at));
    return /runs\.push\(\[from, i - 1\]\)/.test(body);
  })(),
  "abutting translucent rectangles seam at every edge, and a nine-hour session "
  + "drawn bar by bar reads as a striped block");

check("the three sessions carry names, and the name is only printed when it fits",
  /label: "NEW YORK"/.test(SERIES) && /w >= 58/.test(CHARTS),
  "clipped text is worse than no text, and the sliver of a session at the edge "
  + "of the window is exactly where it would not fit");

console.log("\n2. The market selector is live");

/* The prices that were printed on every row and on the closed
   button are gone. Reported: "in the symbols drawer there are some
   prices written - remove them." They also made the button lie for a
   moment after a pick: the name changed with the click and the price
   only on the next tick, which is the selector appearing to ignore
   the selection. */
check("no price is printed in the drawer or on the button",
  !/data-sym-px|symbolTickText|paintSymbolTicks/.test(APP) && !/sympick-px/.test(CSS));

/* The watchlist those two checks were about - the rows that had to
   be re-marked after every repaint and on every pick - was the
   Markets page's, and the page was removed on request. The picker
   itself is what every remaining page mounts, and it still has to
   show which instrument is selected. */
check("the picker marks the instrument that is selected",
  /aria-selected="\$\{/.test(APP) || /sympick-row[^"]*is-on/.test(APP),
  "a drawer that does not say what is picked is a drawer you read twice");

check("the watchlist's own marking went with the page",
  !/markWatchRow|patchWatchRow/.test(APP));

console.log("\n3. Black ink or white ink on the order buttons");

check("the ink is measured from the button's own colour",
  /function elementInk\(el\)/.test(APP) && /getComputedStyle\(el\)/.test(APP));

check("a gradient is averaged rather than ignored",
  (() => {
    const at = APP.indexOf("function elementInk(el)");
    const body = APP.slice(at, at + 700);
    return /cssColorStops\(cs\.backgroundImage\)/.test(body) && /stops\.reduce/.test(body);
  })(),
  "a two-stop gradient has no single colour, and the label sits across the "
  + "middle of it");

check("luminance undoes the sRGB curve instead of averaging the channels",
  /Math\.pow\(\(c \+ 0\.055\) \/ 1\.055, 2\.4\)/.test(APP)
  && /0\.2126 \* lin\[0\] \+ 0\.7152 \* lin\[1\] \+ 0\.0722 \* lin\[2\]/.test(APP),
  "a plain average calls a saturated blue light and writes black on it");

check("black and white are compared properly, not switched at 0.5",
  (() => {
    const at = APP.indexOf("function readableInk(rgb)");
    const body = APP.slice(at, at + 400);
    return /onBlack = \(l \+ 0\.05\) \/ 0\.05/.test(body) && /1\.05 \/ \(l \+ 0\.05\)/.test(body);
  })());

check("the arithmetic is right: white on a deep accent, black on a bright one",
  (() => {
    /* The two functions, lifted out and run, rather than trusted. */
    const grab = (name) => {
      const at = APP.indexOf("function " + name);
      let depth = 0, i = APP.indexOf("{", at);
      for (let j = i; j < APP.length; j++) {
        if (APP[j] === "{") depth += 1;
        else if (APP[j] === "}") { depth -= 1; if (!depth) return APP.slice(at, j + 1); }
      }
      return "";
    };
    // eslint-disable-next-line no-new-func
    const f = new Function(grab("colorLuminance") + grab("readableInk") + "return readableInk;")();
    return f([20, 24, 40]) === "#ffffff"       // a near-black accent
      && f([62, 224, 196]) === "#000000"       // the default mint
      && f([75, 59, 216]) === "#ffffff"        // a deep indigo
      && f([128, 128, 128]) === "#000000";     // mid grey: the crossover is near 0.18, not 0.5
  })());

check("the button no longer hard-codes one ink",
  (() => {
    const r = rule(".ct-side");
    return r && /color:var\(--act-ink/.test(r) && !/color:#061014;/.test(r);
  })());

check("sell follows the theme's own down colour",
  /\.ct-side\.sell\{[\s\S]*?var\(--candle-down/.test(CSS),
  "a trader who recoloured the candles reads every other loss in that colour");

check("the ink is repainted with the ticket, not only when the view mounts",
  (() => {
    const at = APP.indexOf("function paintTicketPrices()");
    return APP.slice(at, APP.indexOf("\n}\n", at)).includes("paintActionInk(document)");
  })());

console.log("\n4. The update bar runs the way the page is read");

check("RTL gets its own sweep",
  /html\[dir="rtl"\] \.upd-bar\.is-sweeping \.upd-bar-fill\{animation-name:updSweepRtl\}/.test(CSS));

check("...which starts off the edge and not in the middle",
  (() => {
    const at = CSS.indexOf("@keyframes updSweepRtl");
    const body = CSS.slice(at, at + 160);
    return at > 0 && /0%\{transform:translateX\(110%\)\}/.test(body)
      && /100%\{transform:translateX\(-320%\)\}/.test(body);
  })(),
  "the band is 38% wide and laid out against the right edge in RTL, so the "
  + "LTR keyframe's -110% of its own width put its first frame in the middle, "
  + "travelling the wrong way");

check("the gradient is mirrored too",
  /html\[dir="rtl"\] \.upd-bar-fill\{\s*background:linear-gradient\(270deg/.test(CSS));

check("the original sweep is untouched, because English was never wrong",
  /@keyframes updSweep\{\s*0%\{transform:translateX\(-110%\)\}/.test(CSS));

/* The backtest's own robot settings are gone.

   Reported, in these words: "remove the backtest robot settings
   completely - the backtest should be as it was before." So the
   switch, the focused settings page, the stored override and the
   engine's per-run override are all out; a replay runs under the
   live robot's settings, which is what a backtest is for. */
/* Later: a button WAS asked for here - but one that opens the live
   robot settings page, which is the opposite of a copy. What stays
   forbidden is the backtest having settings of its OWN: the switch,
   the stored override and the per-run body field. See
   tests/backtest-robot-and-stage-lock.test.cjs. */
check("the backtest page offers no robot settings of its own",
  !/bt-robot-use|openBtRobotFocus|btRobotCfg|LS_BT_ROBOT/.test(APP));

check("...and the button it does have opens the live robot page",
  /robotGo\.onclick = \(\) => openRobotFocus\(\);/.test(APP)
  && /S\._setFocus = "robot"/.test(APP),
  "one set of trade settings, reached from two places");

check("...and no focused page to set them on",
  !/S\._setFocus === "btrobot"/.test(APP) && !/set-btrobot/.test(APP));

check("the run carries no override in its body",
  !/body\.robot =/.test(APP));

check("the engine takes none either",
  !/_backtest_robot_cfg|robot_override/.test(TRADER));

check("the replay is still sized by the desk's live settings",
  (() => {
    const at = TRADER.indexOf("async def _run_backtest");
    const body = TRADER.slice(at, at + 9000);
    return /getattr\(self, "volume_mode", "auto"\)/.test(body)
      && /int\(self\._total_cap\(\)\)/.test(body);
  })(),
  "the way it is traded in reality is the only setting a backtest should have");

check("the words went with it",
  PACKS.every(([, p]) => !Object.keys(p.bt || {}).some((k) => k.startsWith("robot_cfg"))));

/* The way back is shared with the prop page, which stays. */
check("the prop page still leaves by the same door",
  /function closeSetFocus\(\)/.test(APP)
  && /function closePropFocus\(\) \{ closeSetFocus\(\); \}/.test(APP));

check("the way back is a round button fixed to the viewport",
  (() => {
    const r = rule(".set-back-fab");
    return r && /position:fixed/.test(r) && /border-radius:999px/.test(r);
  })(),
  "scrolling a long form should never leave the trader hunting for the exit");

check("...and it points the right way in Persian and Arabic",
  /html\[dir="rtl"\] \.set-back-fab svg\{transform:scaleX\(-1\)\}/.test(CSS));

console.log("\nThe words, in all three languages, and the stamps");

check("the language token was re-synced after the keys were added",
  (() => {
    const m = /n\.js\?v=(lang\w+)/.exec(HTML);
    return Boolean(m) && m[1] !== "lang1796d58050";
  })());

check("app.js, app.css, charts.js and chart-series.js are stamped past the last release",
  (() => {
    for (const [file, was] of [["app.js", 323], ["app.css", 290], ["charts.js", 251], ["chart-series.js", 99]]) {
      const m = new RegExp(file.replace(".", "\\.") + "\\?v=desk(\\d+)").exec(HTML);
      if (!m || Number(m[1]) <= was) { console.log("       " + file + " is at " + (m ? m[1] : "none")); return false; }
    }
    return true;
  })());

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
