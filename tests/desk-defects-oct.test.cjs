/**
 * Five reported defects.
 *
 *  1. With the head gap on, dragging the chart back by one candle made
 *     a candle VANISH, and every further bar of drag ate another one
 *     until the gap was used up.
 *
 *  2. Toggling chart signals on a freemium licence sent the trader to
 *     the upgrade page - full screen, with no navigation, no header
 *     and no way back. Nothing but the EA chart workspace may be
 *     fullscreen.
 *
 *  3. The FIRST backtest answered "engine busy" and then ran anyway.
 *     And the prop tick could be turned on under a licence the engine
 *     refuses prop runs for.
 *
 *  5. Logical insets pulled back by physical transforms: the About
 *     page's accent wash and the magnet button's strength bar were
 *     centred in English and off to one side in Persian and Arabic.
 *
 *  7. A position row only went to its chart on the chart dock.
 *
 *     node tests/desk-defects-oct.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CHARTS = fs.readFileSync(path.join(ROOT, "apps/web/js/charts.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const CHCSS = fs.readFileSync(path.join(ROOT, "apps/web/css/chart.css"), "utf8");
const TOOLS = fs.readFileSync(path.join(ROOT, "apps/web/js/chart-tools.js"), "utf8");

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};
const section = (t) => console.log("\n" + t);

/* The window maths, lifted out of charts.js and run for real. Asserting
   on the source would only prove the source says something. */
function makeWindow(bars, span, headGap) {
  const grab = (name) => {
    const i = CHARTS.indexOf("  " + name + "(");
    if (i < 0) throw new Error("missing " + name);
    let d = 0;
    for (let k = CHARTS.indexOf("{", i); k < CHARTS.length; k++) {
      if (CHARTS[k] === "{") d++;
      else if (CHARTS[k] === "}") { d--; if (!d) return CHARTS.slice(i, k + 1); }
    }
    throw new Error("unbalanced " + name);
  };
  /* Object-literal methods, so they are comma-separated. */
  const src = [grab("slice"), grab("headGapWant"), grab("headGapCells"), grab("maxOffset")]
    .join(",\n");
  const CandleChart = { HEAD_GAP: 0.15 };
  const obj = new Function("CandleChart", "all", `
    const o = { span: 0, offset: 0, headGap: false, rightPad: 0,
                rows(){ return all; },
                ${src.replace(/\n/g, "\n                ")} };
    return o;`)(CandleChart, bars);
  obj.span = span;
  obj.headGap = headGap;
  return obj;
}

const BARS = Array.from({ length: 300 }, (_, i) => ({ i }));

section("1. the head gap no longer eats candles");

{
  const c = makeWindow(BARS, 100, true);
  const gap = c.headGapWant();
  check("the gap is real to begin with", gap === 15, "got " + gap);

  const at = (off) => { c.offset = off; const s = c.slice(); return { s, pad: c.rightPad }; };

  const a0 = at(0);
  check("at the live edge the newest bar is on screen, with the gap after it",
    a0.s.rows[a0.s.rows.length - 1].i === 299 && a0.pad === gap,
    JSON.stringify({ last: a0.s.rows.length, pad: a0.pad }));

  const a1 = at(1);
  check("dragging back one bar does NOT lose the newest candle",
    a1.s.rows[a1.s.rows.length - 1].i === 299,
    "this is the reported bug: it used to drop to 298 while the gap shrank under it");
  check("...it moves one cell to the right instead",
    a1.pad === gap - 1,
    "pad " + a1.pad);
  check("...and one more candle of history comes in on the left",
    a1.s.rows.length === a0.s.rows.length + 1,
    a0.s.rows.length + " -> " + a1.s.rows.length);

  let lost = 0;
  for (let k = 1; k <= gap; k++) {
    const a = at(k);
    if (a.s.rows[a.s.rows.length - 1].i !== 299) lost++;
  }
  check("no candle disappears anywhere while the gap is being crossed",
    lost === 0,
    lost + " of " + gap + " steps dropped the head bar");

  const full = at(gap);
  check("crossing the whole gap leaves the newest bar against the axis",
    full.pad === 0 && full.s.rows[full.s.rows.length - 1].i === 299);

  const past = at(gap + 1);
  check("past the gap it is ordinary panning again",
    past.s.rows[past.s.rows.length - 1].i === 298 && past.pad === 0,
    "last " + past.s.rows[past.s.rows.length - 1].i);

  /* Every window keeps the same number of cells, which is what stops
     the candles changing width as you drag. */
  const widths = new Set();
  for (let k = 0; k <= gap + 5; k++) { const a = at(k); widths.add(a.s.rows.length + a.pad); }
  check("the frame always holds the same number of cells, so nothing resizes mid-drag",
    widths.size === 1 && widths.has(100),
    [...widths].join(","));

  check("the oldest bar is still reachable with the gap on",
    (() => {
      c.offset = c.maxOffset();
      return c.slice().start === 0;
    })(),
    "the first bars of the history were unreachable while the gap was on");
}

{
  const c = makeWindow(BARS, 100, false);
  check("with the gap off nothing changed at all",
    c.maxOffset() === 200 && (c.offset = 1, c.slice().rows.slice(-1)[0].i === 298));
}

section("2. only the EA chart workspace may be fullscreen");

check("every page mounts through one guard that drops it",
  /const toWorkspace = view === "charts" && Boolean\(S\.chartFocus\);\s*\n\s*if \(!toWorkspace\) \{/.test(APP)
  && /if \(!toWorkspace\) \{[\s\S]{0,200}leaveChartFullscreen\(\);/.test(APP),
  "the upgrade page arrived with the navigation and the header still hidden");

check("...and the guard runs before the page is painted",
  (() => {
    const i = APP.indexOf("function show(view, opts)");
    const g = APP.indexOf("if (!toWorkspace) {", i);
    const p = APP.indexOf("stage.innerHTML = views[view]", i);
    return g > i && g < p;
  })());

check("the workspace keeps the fullscreen it was opened with",
  (() => {
    const i = APP.indexOf("const toWorkspace =");
    return /view === "charts" && Boolean\(S\.chartFocus\)/.test(APP.slice(i, i + 120));
  })(),
  "changing symbol inside the workspace must not drop out of fullscreen");

/* The one-line gate this was written against was the Markets
   toolbar's signals button; the toolbar went with the page. The
   switches that are left - the chart workspace's and a pane's own -
   gate the same way, and that is what has to keep going through
   show(). */
check("the gate that caused the report goes through show()",
  (() => {
    const gates = [...APP.matchAll(/!licFeat\("chart_signals"\)\)\s*\{([\s\S]{0,220}?)\}/g)]
      .map((m) => m[1])
      .filter((b) => /lic\.err_locked/.test(b));
    return gates.length >= 2 && gates.every((b) => /show\("upgrade"\)/.test(b));
  })());

check("leaveChartFullscreen still clears all three forms of it",
  (() => {
    const i = APP.indexOf("function leaveChartFullscreen()");
    const b = APP.slice(i, i + 1200);
    return /AurionChartUI\.setFullscreen\(false\)/.test(b)
      && /document\.exitFullscreen/.test(b)
      && /classList\.remove\("chart-full"\)/.test(b);
  })());

section("2b. the chart's floating menu does not outlive the chart");

check("leaving the workspace sweeps what the chart parented to <body>",
  (() => {
    /* To the end of the block, not a fixed number of characters:
       a comment added inside it must not fail this check. */
    const i = APP.indexOf("if (!toWorkspace) {");
    const b = APP.slice(i, APP.indexOf("\n  }", i));
    return i > 0 && /AurionChartUI\.sweepFloating\(\)/.test(b)
      && /leaveChartFullscreen\(\)/.test(b);
  })(),
  "the settings popover sat on top of the upgrade page, over a chart that was no longer there");

check("...and the sweep takes the settings menu and the clock",
  (() => {
    /* To the end of the function, not a fixed number of characters -
       a comment added inside it must not fail this check. */
    const i = TOOLS.indexOf("function sweepFloating()");
    const b = TOOLS.slice(i, TOOLS.indexOf("\n  }", i));
    /* The replay dialog used to be swept here too; it has been
       deleted, so there is nothing left of it to sweep.

       The tool-group flyout and the tools panel DO go here now.
       Both are anchored to a button in the rail by absolute
       coordinates and neither lives inside the stage, so changing
       the arrangement moved the rail out from under them and left a
       sheet of tool names floating over the charts. */
    return i > 0 && /closeMenu\(\);/.test(b) && /stopClock\(\);/.test(b)
      && /closeFlyout\(\);/.test(b) && /showKit\(false\)/.test(b)
      && !/tvr-modal/.test(TOOLS);
  })(),
  "the menu is appended to the document, so a stage rebuild does not remove it");

check("the sweep is published, or the desk cannot call it",
  /bind, refresh, pickTool, setFullscreen, showDock, closeMenu, sweepFloating,/.test(TOOLS));

check("it is swept at the door, not at each gate",
  (() => {
    /* One sweep in show(), not one per premium switch - the next
       switch added to that menu would otherwise have the same bug. */
    return (APP.match(/sweepFloating\(\)/g) || []).length === 1;
  })(),
  (APP.match(/sweepFloating\(\)/g) || []).length + " callers");

check("the gate that was reported still goes through that door",
  (() => {
    /* The switch carries the pane that asked now - each chart has
       its own - so the gate is read from the handler's new head. */
    const i = APP.indexOf("onSignals: async (on, cell) =>");
    const b = APP.slice(i, i + 900);
    return /licFeat\("chart_signals"\)/.test(b) && /show\("upgrade"\)/.test(b);
  })());

section("3a. the first backtest no longer reports a failure it did not have");

check("an answer the proxy gave up on is resolved by asking, not by guessing",
  /function btAdoptRunAfterTimeout/.test(APP)
  && /engine_busy/.test(APP.slice(APP.indexOf("function btAdoptRunAfterTimeout"), APP.indexOf("function btAdoptRunAfterTimeout") + 1400)));

check("...and it is tried before the answer is treated as a refusal",
  (() => {
    const i = APP.indexOf("async function postBacktestWhenHistoryIsReady");
    const b = APP.slice(i, i + 2600);
    return b.indexOf("btAdoptRunAfterTimeout") < b.indexOf('const code = String((r && r.code)');
  })());

check("a refusal the engine actually composed is still a refusal",
  (() => {
    const i = APP.indexOf("async function btAdoptRunAfterTimeout");
    const b = APP.slice(i, i + 1600);
    return /if \(!lost\) return null;/.test(b)
      && !/no_ea_symbol|premium_required|no_history/.test(b);
  })(),
  "no_ea_symbol and premium_required are answers, and answers are not second-guessed");

check("the run adopted has to be the run that was asked for",
  /function runIsStale/.test(APP)
  && /if \(want && String\(run\.symbol \|\| ""\) !== want\) return true;/.test(APP),
  "an older replay would be adopted and its result shown under this one's title");

check("it looks more than once, because the handover takes a moment",
  /const BT_ADOPT_TRIES = \d+;/.test(APP) && /const BT_ADOPT_POLL_MS = \d+;/.test(APP));

check("nothing re-POSTs the run, which is what produced the second error",
  (() => {
    const i = APP.indexOf("async function btAdoptRunAfterTimeout");
    return !/API\.post\("\/api\/backtest"/.test(APP.slice(i, i + 1600));
  })());

section("3b. prop cannot be switched on under a freemium licence");

check("the stored preference cannot outrank the licence",
  (() => {
    const i = APP.indexOf("function btProp()");
    const b = APP.slice(i, i + 900);
    return b.indexOf('if (!licFeat("prop")) return false;') < b.indexOf("localStorage");
  })(),
  "a tick left on from a premium trial would survive into freemium");

check("the control is rendered disabled, and says why",
  /id="bt-prop"\$\{btProp\(\) \? " checked" : ""\}\$\{btPropAllowed\(\) \? "" : " disabled"\}/.test(APP)
  && /bt-prop-lock/.test(APP));

check("pressing it offers the upgrade instead of doing nothing",
  (() => {
    const i = APP.indexOf('const propRow = $("bt-prop-row");');
    const b = APP.slice(i, i + 500);
    return /toast\(I18N\.t\("lic\.err_locked"\)\)/.test(b) && /show\("upgrade"\)/.test(b);
  })(),
  "a disabled input fires no change event, so the row has to catch the click");

check("and the change handler refuses too, for any other route in",
  /if \(!btPropAllowed\(\)\) \{ propChk\.checked = false; return; \}/.test(APP));

section("5. centred things are centred in both reading directions");

check("the About page's accent wash no longer mixes a logical inset with a physical shift",
  (() => {
    const i = CSS.indexOf(".abx-hero-wash{");
    /* Comments stripped first: the fix is documented in place and the
       documentation quotes the broken pair it replaces. A scan that
       reads its own explanation as the fault is the oldest trap in
       this test suite. */
    const b = CSS.slice(i, i + 1400).replace(/\/\*[\s\S]*?\*\//g, "");
    return /inset-inline:0; margin-inline:auto;/.test(b)
      && !/translate:-50%/.test(b) && !/inset-inline-start:50%/.test(b);
  })(),
  "in Persian the wash was pushed off the panel, which clips it - reported as 'the blue light is missing'");

check("the magnet's strength bar likewise",
  (() => {
    const i = CHCSS.indexOf('#tv-magnet[data-level="weak"]::after,');
    const b = CHCSS.slice(i, i + 1400).replace(/\/\*[\s\S]*?\*\//g, "");
    return /inset-inline: 0;/.test(b) && /margin-inline: auto;/.test(b)
      && !/translateX\(-50%\)/.test(b);
  })(),
  "it was dead centre in English and off to one side everywhere else");

check("no rule anywhere still pairs inset-inline-start:50% with translateX(-50%)",
  (() => {
    const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "");
    const bad = [strip(CSS), strip(CHCSS)].filter((t) =>
      /inset-inline-start:\s*50%[^}]*translateX\(-50%\)/.test(t));
    return bad.length === 0;
  })(),
  "this is the third time this exact pairing has been reported; see .cndl::before");

section("7. a position row goes to its chart from anywhere");

check("every row is bound, not only the ones for another symbol",
  /querySelectorAll\("\.tvp-row\[data-sym\]"\)/.test(APP)
  && !/querySelectorAll\("\.tvp-row\.is-away\[data-sym\]"\)/.test(APP),
  "the Command Centre and the execution page pass no focus, so no row there ever carried .is-away");

check("a delegate covers the lists whose renderer never calls the binder",
  /function installPositionRowJump/.test(APP) && /installPositionRowJump\(\);/.test(APP));

check("...installed once, at boot",
  (() => {
    const i = APP.indexOf("async function boot()");
    return /installPositionRowJump\(\);/.test(APP.slice(i, i + 600))
      && /if \(S\._posJumpBound\) return;/.test(APP);
  })());

check("the two routes cannot both fire for one row",
  (() => {
    const i = APP.indexOf("function installPositionRowJump");
    return /if \(row\.dataset\.jump === "1"\) return;/.test(APP.slice(i, i + 900));
  })());

check("the close and cancel buttons inside a row keep their own click",
  (() => {
    const i = APP.indexOf("function installPositionRowJump");
    return /closest\("button"\)/.test(APP.slice(i, i + 900))
      && /closest\("button"\)/.test(APP.slice(APP.indexOf("function bindRowJump"), APP.indexOf("function installPositionRowJump")));
  })());

check("a row for the chart already on screen is left plain, not a button that does nothing",
  (() => {
    const i = APP.indexOf("function bindRowJump");
    const b = APP.slice(i, APP.indexOf("function installPositionRowJump"));
    /* Before the role and the tab stop are set, or the row announces
       itself as something to activate and then refuses. */
    return b.indexOf('String(row.dataset.sym || "")) return;') < b.indexOf('setAttribute("role", "button")');
  })());

check("...and the delegate refuses it too, for a row some other renderer marked",
  (APP.match(/if \(S\.chartFocus && String\(S\.chartFocus\.symbol \|\| ""\) === sym\) return;/g) || []).length === 2);

check("the entry point is marked on every list, not implied on one",
  (() => {
    const i = APP.indexOf("const entryMarkHtml = (r, onChart)");
    const b = APP.slice(i, i + 1200);
    return i > 0 && /class="tvp-pin/.test(b)
      && (APP.match(/entryMarkHtml\(r, here\)/g) || []).length === 2;
  })(),
  "it was stated by the ABSENCE of .is-away, on one list out of four");

check("...filled when the entry is on the chart in front of you, hollow when it is elsewhere",
  (() => {
    const i = APP.indexOf("const entryMarkHtml = (r, onChart)");
    const b = APP.slice(i, i + 1200);
    return /const mine = Boolean\(onChart\) && sym === String\(onChart\);/.test(b)
      && /table\.entry_elsewhere/.test(b);
  })(),
  "2400 is not a price that exists on a EURUSD scale, so the gold entry is not on that chart");

check("a position with no entry price gets no mark",
  /if \(!Number\.isFinite\(at\) \|\| !\(at > 0\)\) return "";/.test(APP),
  "a planted marker over a blank is a claim about something that is not there");

check("the mark is named for a screen reader, not only hovered",
  (() => {
    const i = APP.indexOf("const entryMarkHtml = (r, onChart)");
    const b = APP.slice(i, i + 1200);
    return /aria-label="\$\{esc\(tip\)\}"/.test(b) && /role="img"/.test(b);
  })());

check("it takes the row's own direction, so a buy and a sell are not two identical dots",
  /\.tvp-row\.is-buy \.tvp-pin\{ color:var\(--candle-up\) \}/.test(CHCSS)
  && /\.tvp-row\.is-sell \.tvp-pin\{ color:var\(--candle-down\) \}/.test(CHCSS));

check("pressing a position opens its chart FULL SCREEN, like every other route in",
  (() => {
    const a = APP.indexOf("function bindRowJump");
    const b = APP.indexOf("function installPositionRowJump");
    const direct = APP.slice(a, b);
    const delegate = APP.slice(b, b + 1800);
    const full = /openChartDesk\(sym, \(S\.chartFocus && S\.chartFocus\.timeframe\) \|\| S\.timeframe \|\| "M15",\s*\n\s*\{ fullscreen: true \}\);/;
    return full.test(direct) && full.test(delegate);
  })(),
  "it was the only way into the workspace that arrived with the nav, header and view head still on screen");

check("...and the EA chart is still the ONLY thing that may fill the screen",
  (() => {
    /* Every openChartDesk call that asks for fullscreen, counted - so
       a fullscreen flag cannot be added to some other destination
       without this number moving. */
    const asks = (APP.match(/openChartDesk\([^;]*\{ fullscreen: true \}\)/g) || []).length;
    return asks === 5 && /if \(!toWorkspace\) \{/.test(APP);
  })(),
  (APP.match(/openChartDesk\([^;]*\{ fullscreen: true \}\)/g) || []).length + " callers ask for it");

check("switching symbol from inside the workspace still does not re-enter fullscreen",
  /onSymbol: \(sym\) => openChartDesk\(sym, S\.chartFocus \? S\.chartFocus\.timeframe : S\.timeframe\),/.test(APP),
  "a re-mount must not drag the trader back into a fullscreen they left");

check("a pressable row says so, on every page",
  /\.tvp-row\[role="button"\]:not\(\.tvp-head\)\{cursor:pointer\}/.test(CHCSS)
  && !/\.tvp-row\.is-away\[role="button"\]\{cursor:pointer\}/.test(CHCSS));

const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${c}.json`), "utf8"))]);
for (const key of ["entry_marked", "entry_elsewhere"]) {
  check("table." + key + " in all three packs",
    PACKS.every(([, p]) => p.table && p.table[key]),
    PACKS.filter(([, p]) => !(p.table && p.table[key])).map(([c]) => c).join(","));
}

/* ====================================================================
   The command centre, the nav panel and the settings rail.
   ==================================================================== */
section("The account, in one container");

check("every account figure lives in ONE card",
  (() => {
    const i = APP.indexOf('<section class="card ccx-acct">');
    const j = APP.indexOf("</section>", i);
    if (i < 0 || j < 0) return false;
    const box = APP.slice(i, j);
    return ['class="ccx-head"', "command.equity", "command.profit",
            "command.balance", "command.margin", "command.free_margin",
            "command.leverage"].every((k) => box.includes(k));
  })(),
  "the equity and the balance it is derived from were in two different cards");

check("the account card is no longer a card inside a card",
  /\.ccx-acct > \.ccx-head\{[^}]*padding:0[^}]*border:0/.test(CSS)
  && !/<header class="card ccx-head">/.test(APP));

check("a hairline divides the two halves of the account card",
  /<hr class="ccx-rule" \/>/.test(APP) && /\.ccx-rule\{/.test(CSS));

check("the containers of the command centre are separated by a rule",
  (APP.match(/<hr class="ccx-sep" \/>/g) || []).length >= 3
  && /\.ccx > \.ccx-sep\{/.test(CSS),
  (APP.match(/<hr class="ccx-sep" \/>/g) || []).length + " separators");

check("the separators run the right way in an RTL desk",
  /\.ccx-rule\{[\s\S]{0,220}var\(--ccx-dir/.test(CSS)
  && /\.ccx > \.ccx-sep\{[\s\S]{0,220}var\(--ccx-dir/.test(CSS),
  "--ccx-dir is the one place that decides which way a horizontal gradient runs");

section("The navigation panel wears the mark and nothing else");

check("the AURION wordmark and the tagline are gone from the panel head",
  !/<div class="nav-brand">/.test(APP) && !/class="nav-tag"/.test(APP));

check("...and so are the rules that styled them",
  !/^\.nav-brand\{/m.test(CSS) && !/\.nav-brand b\{/.test(CSS),
  "half a removal leaves CSS styling an element nobody renders");

check("the mark is centred, alone, in the head",
  /nav-innerHTMLplaceholder/.test("") ||
  (/<div class="nav-head"><div class="nav-logo"><img class="mark"/.test(APP)
   && /\.nav-head\{[^}]*justify-content:center/.test(CSS)));

check("the tagline survives as the mark's tooltip rather than as a line of text",
  /<img class="mark"[^>]*title="\$\{tag\}"/.test(APP));

check("the mark is lit from behind",
  (() => {
    const i = CSS.indexOf(".nav-logo::before{");
    const b = CSS.slice(i, CSS.indexOf("\n}", i));
    /* Behind the artwork, round, soft - not a box around it. */
    return i > 0 && /z-index:-1/.test(b) && /border-radius:50%/.test(b)
      && /radial-gradient/.test(b) && /filter:blur/.test(b)
      /* Centred the way an RTL desk survives: inset-inline, never a
         physical side. */
      && /inset-inline:/.test(b) && !/\b(left|right)\s*:/.test(b);
  })());

check("the glow holds still for anyone who asked for less movement",
  /@media \(prefers-reduced-motion:reduce\)\{\s*\n\s*\.nav-logo::before\{ animation:none/.test(CSS));

check("the plan chip is centred on a PHONE too",
  (() => {
    /* The phone block sets justify-content:flex-start on `.nav
       button`, which outranks a lone `.nav-acc-btn` - the chip stayed
       left while the quit button, matched at two classes, did not. */
    const narrow = /\.nav button\{[^}]*justify-content:flex-start/.test(CSS);
    return narrow && /\.nav button\.nav-acc-btn\{display:flex;justify-content:center/.test(CSS);
  })());

check("the quit button and the plan chip are centred with it",
  /\.nav button\.nav-quit\{justify-content:center/.test(CSS)
  && /\.nav button\.nav-acc-btn\{display:flex;justify-content:center/.test(CSS));

section("The settings rail, on a desktop");

check("a jumper entry hovers exactly like a nav entry",
  (() => {
    /* The same wash, the same slide, mirrored the same way. Asked
       for in those words, so it is compared against the nav's own
       rule rather than against a remembered value. */
    const nav = /\.nav button:hover\{background:rgb\(var\(--wash\) \/ \.05\);color:var\(--ink\);transform:translateX\(2px\)\}/.test(CSS);
    const jump = /\.set-jump button\[data-jump\]:hover\{\s*\n\s*background:rgb\(var\(--wash\) \/ \.05\);\s*\n\s*color:var\(--ink\);\s*\n\s*transform:translateX\(2px\);\s*\n\s*\}/.test(CSS);
    const rtlNav = /html\[dir="rtl"\] \.nav button:hover\{transform:translateX\(-2px\)\}/.test(CSS);
    const rtlJump = /html\[dir="rtl"\] \.set-jump button\[data-jump\]:hover\{transform:translateX\(-2px\)\}/.test(CSS);
    return nav && jump && rtlNav && rtlJump;
  })());

check("the two are one selector in every skin, not two that must agree",
  (() => {
    const sk = fs.readFileSync(path.join(ROOT, "apps/web/css/skins.css"), "utf8");
    const th = fs.readFileSync(path.join(ROOT, "apps/web/css/themes.css"), "utf8");
    /* A skin sheet loads after app.css and restates the nav's hover.
       Listing the jumper beside it is what stops the pair drifting -
       the whole reason the hover looked different in the first
       place. */
    return /\.nav button:hover,\s*\n\.set-jump button\[data-jump\]:hover\{/.test(sk)
      && /html\[data-skin\] \.nav button:hover,\s*\n\s*html\[data-skin\] \.set-jump button\[data-jump\]:hover\{/.test(th)
      /* ...and no leftover rule that re-splits them by width. */
      && !/@media \(min-width:1001px\)\{\s*\n\s*\.set-jump button\[data-jump\]:hover\{ background:transparent/.test(sk);
  })());

check("the slide stops for anyone who asked for less movement",
  /@media \(prefers-reduced-motion:reduce\)\{\s*\n\s*\.set-jump button\[data-jump\]:hover\{transform:none\}/.test(CSS)
  && /transform \.18s var\(--ease\);/.test(CSS),
  "the transition has to name transform or the nudge is a jump");

check("the row you are already on does not move under the pointer",
  /\.set-jump button\[data-jump\]\.on:hover\{transform:none\}/.test(CSS),
  "skins.css makes the same point about .nav button.on");

check("the PANEL still does not react to the pointer at all",
  (() => {
    /* The separate, earlier fault. Making the rows respond must not
       bring the container back with them. */
    const sk = fs.readFileSync(path.join(ROOT, "apps/web/css/skins.css"), "utf8");
    return /\.set-jump,\s*\n\.set-jump:hover,\s*\n\.set-jump:focus-within,/.test(sk);
  })());

check("the settings rail does not depend on a backdrop it cannot get",
  (() => {
    /* The panel read as black until the pointer crossed it. The
       cascade is identical at rest and on hover - resolved
       declaration by declaration across every skin, theme, glass and
       perf setting - so it was never a hover rule: it is a sticky,
       scrollable, backdrop-filtered layer the desk's WebView paints
       empty until something invalidates it. */
    const i = CSS.indexOf(".set-rail .set-jump{");
    const b = CSS.slice(i, CSS.indexOf("\n}", i));
    return i > 0 && /backdrop-filter:none/.test(b)
      && !/backdrop-filter:blur/.test(b);
  })(),
  "a translucent surface that needs the backdrop to be right cannot be relied on here");

check("...and an opaque layer is painted under whatever the skin puts on top",
  (() => {
    const i = CSS.indexOf(".set-rail .set-jump::before{");
    const b = CSS.slice(i, CSS.indexOf("\n}", i));
    return i > 0 && /z-index:-1/.test(b) && /background:rgb\(var\(--s2\)\)/.test(b)
      && /border-radius:inherit/.test(b)
      /* RTL: never a physical side. */
      && /inset-inline:/.test(b) && !/\b(left|right)\s*:/.test(b)
      && /isolation:isolate/.test(CSS.slice(CSS.indexOf(".set-rail .set-jump{"), i));
  })());

check("the rail's desktop geometry is geometry, not paint",
  (() => {
    const i = CSS.indexOf("  /* ---- and the panel itself ----");
    const b = CSS.slice(i, CSS.indexOf("\n  }", i));
    /* A skin owns this panel's background and radius; two sheets
       cannot both own a surface. */
    return i > 0 && !/background:/.test(b) && !/border-radius:/.test(b)
      && /padding:/.test(b) && /gap:/.test(b);
  })());

check("the desktop breakpoint is one the scale already uses",
  /@media \(min-width:1001px\)/.test(CSS));

section("Coming back to the chart comes back full screen");

check("leaving the workspace remembers that the chart was full",
  /const wasFull = leaveChartFullscreen\(\);/.test(APP)
  && /if \(wasFull && S\.chartFocus\) S\.chartFocusFull = true;/.test(APP),
  "a trip to the licence page returned the trader to a panelled chart");

check("...and leaveChartFullscreen actually reports it",
  (() => {
    const i = APP.indexOf("function leaveChartFullscreen()");
    return /return was;/.test(APP.slice(i, APP.indexOf("\n}", i)));
  })());

section("The stray R: the freemium trade limit says what it means");

check("an unknown gate code is never humanised into a label",
  /function gateReasonText\(/.test(APP) && /I18N\.has\(/.test(APP)
  && !/I18N\.t\("gate\.r_" \+ r\)/.test(APP),
  "I18N.t turns a missing gate.r_freemium_trade_limit into \"R freemium trade limit\"");

check("the freemium limit reports the reset time or what is left",
  /function freemiumLimitText\(/.test(APP)
  && /lock\.auto_wait/.test(APP) && /lock\.auto_left/.test(APP));

check("both figures it needs are actually published by the engine",
  (() => {
    const g = fs.readFileSync(path.join(ROOT, "engine/aurion/license/guard.py"), "utf8");
    const pub = g.slice(g.indexOf("def public("), g.indexOf("def public(") + 2400);
    return ["bot_limit", "bot_remaining", "bot_lock_until", "bot_window_hours"]
      .every((k) => pub.includes('"' + k + '"'));
  })(),
  "when one side reads a field, check the other side posts it");

for (const key of ["r_unknown"]) {
  check("gate." + key + " in all three packs",
    PACKS.every(([, p]) => p.gate && p.gate[key]),
    PACKS.filter(([, p]) => !(p.gate && p.gate[key])).map(([c]) => c).join(","));
}

/* ====================================================================
   An active licence closes every key field there is.
   ==================================================================== */
section("A key cannot be entered over a licence that is already running");

const HTML = fs.readFileSync(path.join(ROOT, "apps/web/index.html"), "utf8");

check("there is ONE answer to 'is a licence running'",
  (() => {
    const b = APP.slice(APP.indexOf("function licenceIsLive("),
                        APP.indexOf("\n}", APP.indexOf("function licenceIsLive(")));
    /* premium is the engine's own word and already accounts for the
       term, so an expired licence reopens the field. */
    return /if \(lic\.premium === false\) return false;/.test(b)
      && /lic\.premium \|\| lic\.paid \|\| lic\.developer/.test(b);
  })(),
  "three copies of this question is three chances for one screen to stay open");

check("...and ONE thing that closes a field with it",
  /function paintLicenceLock\(keyId, goId, noteId, lic\) \{/.test(APP));

for (const [where, key, go, note] of [
  ["the System card", "lic-key", "lic-go", "lic-lock-note"],
  ["the upgrade page", "up-key", "up-go", "up-lock-note"],
]) {
  check(where + " renders the field shut, not merely shuts it afterwards",
    (() => {
      const flag = key === "lic-key" ? "live" : "premium";
      const re = new RegExp(`id="${key}"[^>]*\\$\\{${flag} \\? "disabled " : ""\\}`);
      const btn = new RegExp(`id="${go}" type="button"\\$\\{${flag} \\? " disabled" : ""\\}`);
      return re.test(APP) && btn.test(APP) && APP.includes(`id="${note}"`);
    })(),
    "a field that is live for one frame is a field a fast hand can use");
}

check("the start-up gate closes its field too",
  /paintLicenceLock\("gate-key", "gate-go", "gate-lock-note", Lic\)/.test(APP)
  && /id="gate-lock-note"/.test(HTML),
  "the gate is where someone lands after activating in another window");

check("...and the gate is judged on ITS licence, not on a desk snapshot",
  /paintLicenceLock\([^)]*, Lic\)/.test(APP)
  && /const live = licenceIsLive\(lic\);/.test(APP),
  "the desk is not up yet when that screen is showing");

check("a licence arriving through the snapshot closes the fields without a re-render",
  (() => {
    const b = APP.slice(APP.indexOf("function patchLive() {"),
                        APP.indexOf("function patchLive() {") + 1200);
    return /paintLicenceLock\("lic-key", "lic-go", "lic-lock-note"\)/.test(b)
      && /paintLicenceLock\("up-key", "up-go", "up-lock-note"\)/.test(b);
  })(),
  "a key activated in another window must not leave a live Activate button here");

check("the field is emptied when it is closed",
  /if \(live && key\.value\) key\.value = "";/.test(APP));

for (const [name, fn] of [
  ["the System card", 'if (licGo) licGo.onclick = async () => {'],
  ["the upgrade page", "async function upgradeActivate() {"],
  ["the gate", "async function gateActivate() {"],
]) {
  check(name + "'s handler refuses as well as looking refused",
    (() => {
      const at = APP.indexOf(fn);
      return at > 0 && /if \(licenceIsLive\(/.test(APP.slice(at, at + 420));
    })(),
    "a disabled attribute can be removed; a guard cannot");
}

check("the locked note is drawn as good news, not as an error",
  /\.lic-locked\{[\s\S]{0,160}color:var\(--accent-readable, var\(--accent\)\)/.test(CSS)
  && /\.lic-locked\[hidden\]\{display:none\}/.test(CSS),
  "an active licence is the outcome you wanted - in red it reads as a refusal");

check("license.already_active in all three packs",
  PACKS.every(([, p]) => p.license && p.license.already_active),
  PACKS.filter(([, p]) => !(p.license && p.license.already_active)).map(([c]) => c).join(","));

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
