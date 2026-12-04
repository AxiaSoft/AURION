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

check("the band is drawn as a rectangle, with both of its edges",
  (() => {
    const at = CHARTS.indexOf("paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("paintMainIndicators(L) {", at));
    return /ctx\.fillRect\(x0, top, w, height\)/.test(body)
      && /ctx\.stroke\(\)/.test(body)
      && /ctx\.moveTo\(x0, top\)/.test(body);
  })(),
  "a translucent wash with no edges is a smudge; the open and the close of a "
  + "session are exact times and the chart has to say so");

check("one fill per run of bars, not one per bar",
  (() => {
    const at = CHARTS.indexOf("paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("paintMainIndicators(L) {", at));
    return /runs\.push\(\[from, i - 1\]\)/.test(body);
  })(),
  "abutting translucent rectangles seam at every edge, and a nine-hour session "
  + "drawn bar by bar reads as a striped block");

check("each session is capped in its own row so an overlap stays legible",
  /const capY = top \+ 1 \+ slot \* 4;/.test(CHARTS));

check("the three sessions carry names, and the name is only printed when it fits",
  /label: "NEW YORK"/.test(SERIES) && /w >= 58/.test(CHARTS),
  "clipped text is worse than no text, and the sliver of a session at the edge "
  + "of the window is exactly where it would not fit");

console.log("\n2. The market selector is live");

check("every row carries its own bid",
  /data-sym-px="\$\{esc\(r\.symbol\)\}"/.test(APP));

check("and so does the closed button, for both selectors",
  (APP.match(/data-sym-px="\$\{esc\(cur\)\}"/g) || []).length === 2,
  "the markets toolbar and the form field are two separate templates");

check("a tick patches the prices rather than re-rendering the list",
  (() => {
    const at = APP.indexOf("function paintSymbolTicks()");
    const body = APP.slice(at, at + 1200);
    return /querySelectorAll\("\[data-sym-px\]"\)/.test(body)
      && /el\.textContent = text;/.test(body)
      && !/innerHTML/.test(body);
  })(),
  "rebuilding the list would close the popover and throw away whatever had "
  + "been typed into its search");

check("the whole document is swept, not the stage",
  /document\.querySelectorAll\("\[data-sym-px\]"\)/.test(APP),
  "an open popover is portaled onto <body>, away from the view that owns it");

check("a rise and a fall are told apart, not just shown as a new number",
  /el\.classList\.toggle\("is-up", now > prev\)/.test(APP)
  && /\.sympick-px\.is-up\{color:var\(--candle-up/.test(CSS));

check("the price column does not reflow on every tick",
  (() => {
    const r = rule(".sympick-px");
    return r && /tabular-nums/.test(r);
  })());

check("the painter runs on the live-price path",
  (() => {
    const at = APP.indexOf("function paintLivePrice(symbol) {");
    return APP.slice(at, at + 700).includes("paintSymbolTicks()");
  })());

check("...guarded, because the live-price harness lifts that function out alone",
  /if \(typeof paintSymbolTicks === "function"\) paintSymbolTicks\(\);/.test(APP));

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

console.log("\n5. The backtest runs on robot settings of its own");

check("the live settings are the default, because that is 'the way it really trades'",
  /function liveRobotCfg\(\)/.test(APP) && /st\.volume_mode/.test(APP) && /st\.min_ai_confidence/.test(APP));

check("the override is stored in the browser and nowhere else",
  /const LS_BT_ROBOT = "aurion\.bt\.robot";/.test(APP));

check("the page that edits it never calls the API",
  (() => {
    const at = APP.indexOf("function bindBtRobotFocus()");
    const body = APP.slice(at, APP.indexOf("\n}\n", at));
    return !/API\.(post|put|patch)/.test(body) && /setBtRobotCfg/.test(body);
  })(),
  "that absence is the guarantee: there is no call on this page that could "
  + "reconfigure the robot which is trading");

check("the backtest page offers the way in, beside the prop one",
  /id="bt-robot-go"/.test(APP) && /openBtRobotFocus\(\)/.test(APP));

check("...and a switch that says which settings the next run will use",
  /id="bt-robot-use"/.test(APP) && /bt\.robot_cfg_live/.test(APP) && /bt\.robot_cfg_own/.test(APP));

check("the settings page is a focused mode, like the prop page",
  /S\._setFocus === "btrobot"/.test(APP) && /id="set-btrobot"/.test(APP));

check("both focused pages leave by the same door",
  (() => {
    const at = APP.indexOf("function closeSetFocus()");
    return at > 0 && /function closePropFocus\(\) \{ closeSetFocus\(\); \}/.test(APP);
  })());

check("the way back is a round button fixed to the viewport",
  (() => {
    const r = rule(".set-back-fab");
    return r && /position:fixed/.test(r) && /border-radius:999px/.test(r);
  })(),
  "scrolling a long form should never leave the trader hunting for the exit");

check("...it carries an icon and a name for a screen reader",
  (() => {
    const at = APP.indexOf("function focusBackFabHtml()");
    const body = APP.slice(at, at + 500);
    return /icon\("back"\)/.test(body) && /aria-label=/.test(body);
  })());

check("...and it points the right way in Persian and Arabic",
  /html\[dir="rtl"\] \.set-back-fab svg\{transform:scaleX\(-1\)\}/.test(CSS));

check("it is on both pages, not only the new one",
  (APP.match(/\$\{focusBackFabHtml\(\)\}/g) || []).length === 2);

check("the run carries the override in its body",
  /if \(btRobotOn\(\)\) body\.robot = \{ \.\.\.btRobotCfg\(\) \};/.test(APP));

console.log("\n   ...and the engine applies it to the run and not to itself");

check("the engine clamps what arrives rather than trusting it",
  /def _backtest_robot_cfg\(raw: Any\)/.test(TRADER) && /return out or None/.test(TRADER));

check("an empty dict is not an override",
  /"override with nothing" is not an override/.test(TRADER));

check("the replay is sized by the override when there is one, by the desk otherwise",
  (() => {
    const at = TRADER.indexOf("async def _run_backtest");
    const body = TRADER.slice(at, at + 9000);
    return /\(robot_cfg or \{\}\)\.get\("volume_mode"\) or getattr\(self, "volume_mode", "auto"\)/.test(body)
      && /\(robot_cfg or \{\}\)\.get\("max_open_trades"\) or self\._total_cap\(\)/.test(body);
  })());

check("the confidence floor follows it too",
  /if robot_cfg and robot_cfg\.get\("min_confidence"\) is not None:/.test(TRADER));

check("nothing on that path writes the robot's own settings",
  (() => {
    const at = TRADER.indexOf("robot_cfg = _backtest_robot_cfg(body.get(\"robot\"))");
    const body = TRADER.slice(at, at + 9000);
    return at > 0
      && !/self\.volume_mode =/.test(body)
      && !/self\.manual_volume =/.test(body)
      && !/self\.max_open_trades =/.test(body);
  })(),
  "the live robot must be unchanged by any backtest, which is the condition "
  + "the whole feature was asked for under");

check("the accepted run says it was produced under an override",
  /"robot_override": bool\(robot_cfg\)/.test(TRADER),
  "a result from settings nobody is trading must never read as one that was");

console.log("\nThe words, in all three languages, and the stamps");

for (const key of ["robot_cfg", "robot_cfg_hint", "robot_cfg_safe", "robot_cfg_use",
  "robot_cfg_live", "robot_cfg_own", "robot_cfg_reset", "robot_cfg_reset_done"]) {
  check(`bt.${key} is in en, fa and ar`,
    PACKS.every(([, p]) => typeof (p.bt || {})[key] === "string" && p.bt[key].trim()));
}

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
