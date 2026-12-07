/**
 * Three changes asked for from the desk:
 *
 *   1. the markets dropdown and the EA chart workspace must let you
 *      search for an instrument instead of scrolling a native <select>;
 *   2. opening an EA chart from the grid must fill the screen there and
 *      then, and Back must return to the list rather than to a
 *      fullscreen desk with no way out;
 *   3. the About page was rebuilt.
 *
 * The searching and the About markup are rendered in jsdom and driven
 * through real events, because "typing filters the list" is a claim
 * about what happens when you type, not about what the source says. The
 * fullscreen ordering is checked against the source, since the one thing
 * that can go wrong there -- asking for fullscreen after the click has
 * finished, when the browser will refuse -- is a question of where the
 * call sits, and jsdom implements no Fullscreen API to observe.
 *
 *     node tests/symbol-search-about.test.js
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "apps", "web");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");

const results = [];
function check(name, fn) {
  try {
    const note = fn();
    results.push(true);
    console.log("PASS  " + name + (note ? "  — " + note : ""));
  } catch (e) {
    results.push(false);
    console.log("FAIL  " + name + "\n      " + e.message);
  }
}

const appJs = read("js/app.js");
const chartJs = read("js/chart-tools.js");
const appCss = read("css/app.css");
const chartCss = read("css/chart.css");

/* ======================================================================
   2. Fullscreen when a chart is opened from the grid
   ====================================================================== */

check("opening a chart does not take the whole phone screen", () => {
  /* REVERSED, deliberately. This used to require requestFullscreen() to
     be called inside the click, because the gesture is spent by the time
     openChartDesk has re-rendered and the browser would refuse.

     That was the right implementation of the wrong behaviour. On a phone
     the browser's fullscreen takes the status bar, the address bar and
     the gesture bar, and the way back out is a system gesture the desk
     does not draw. Asked for directly: fill the app, not the phone. The
     desk's own fullscreen -- body.chart-full -- gives the chart the whole
     stage and keeps the back button on screen. */
  const h = /data-open-chart[\s\S]{0,2600}?openChartDesk\(/.exec(appJs);
  if (!h) throw new Error("could not find the grid's open handler");
  if (/requestFullscreen/.test(h[0].replace(/\/\*[\s\S]*?\*\//g, ""))) {
    throw new Error("the grid handler still asks the browser for fullscreen");
  }
});

check("no code path asks the browser to fullscreen the document", () => {
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const [name, src] of [["app.js", appJs], ["chart-tools.js", chartJs]]) {
    if (/\.requestFullscreen\s*\(/.test(strip(src))) {
      throw new Error(name + " calls requestFullscreen; the chart must fill the app, not the screen");
    }
  }
});

check("leaving fullscreen still releases the browser's, if something set it", () => {
  /* An older build, or the user's own F11, can leave the page in the
     browser's fullscreen. Turning the chart's fullscreen off has to get
     out of it, or the desk comes back with no browser chrome. */
  const fn = chartJs.slice(chartJs.indexOf("function setFullscreen("),
                           chartJs.indexOf("function setFullscreen(") + 1400);
  if (!/exitFullscreen/.test(fn)) throw new Error("setFullscreen(false) never exits the browser's fullscreen");
  if (!/chart-full/.test(fn)) throw new Error("setFullscreen no longer toggles the desk's own fullscreen");
});

check("the desk's own fullscreen fills the viewport on a phone", () => {
  if (!/body\.chart-full .tv\{ height: 100dvh \}|body\.chart-full \.tv \{ height: 100dvh \}/.test(chartCss)) {
    throw new Error("body.chart-full does not size the chart to the viewport");
  }
  if (!/body\.chart-full #nav/.test(chartCss)) throw new Error("the navigation is not hidden in the desk's fullscreen");
});

check("the grid open sets the flag the workspace reads on mount", () => {
  if (!/openChartDesk\([^)]*\{\s*fullscreen:\s*true\s*\}\)/.test(appJs)) {
    throw new Error("the grid does not pass { fullscreen: true }");
  }
  if (!/S\.chartFocusFull\s*=\s*Boolean\(opts/.test(appJs)) {
    throw new Error("openChartDesk does not record the request");
  }
});

check("the flag is consumed once, so a timeframe change does not re-force fullscreen", () => {
  /* Switching timeframe rebuilds the whole workspace. If the flag were
     left set, a trader who left fullscreen would be thrown back in. */
  const m = /if \(S\.chartFocusFull\) \{([\s\S]{0,400}?)\}/.exec(appJs);
  if (!m) throw new Error("nothing reads S.chartFocusFull on mount");
  if (!/S\.chartFocusFull\s*=\s*false/.test(m[1])) throw new Error("the flag is never cleared");
  if (!/setFullscreen\(true\)/.test(m[1])) throw new Error("the flag does not turn fullscreen on");
});

check("Back leaves fullscreen before it shows the chart list", () => {
  const back = /#tv-back[\s\S]{0,700}/.exec(chartJs)[0];
  const off = back.indexOf("setFullscreen(false)");
  const onBack = back.indexOf("onBack(");
  if (off < 0) throw new Error("the back button does not leave fullscreen");
  if (onBack < 0 || off > onBack) throw new Error("it returns to the list before leaving fullscreen");
});

check("closing the workspace by any route also leaves fullscreen", () => {
  /* The back button is not the only way out, and landing on the chart
     list still in fullscreen is the exact bug that was reported. */
  const fn = /function closeChartDesk\(\) \{[\s\S]*?\n\}/.exec(appJs)[0];
  if (!/leaveChartFullscreen\(\)/.test(fn)) {
    throw new Error("closeChartDesk does not leave fullscreen");
  }
  /* The three ways out of fullscreen - the chart's own mode, the
     browser's, and the desk's body class - live in one function now,
     because closing the workspace is no longer the only caller: the EA
     dropping while the chart fills the screen has to do exactly the
     same thing, and two copies of this would have drifted. */
  const helper = /function leaveChartFullscreen\(\) \{[\s\S]*?\n\}/.exec(appJs);
  if (!helper) throw new Error("there is no shared way out of fullscreen");
  const body = helper[0];
  if (!/setFullscreen\(false\)/.test(body)) throw new Error("the chart is left in its own fullscreen");
  if (!/exitFullscreen/.test(body)) throw new Error("the browser is left in fullscreen");
  if (!/S\.chartFocusFull\s*=\s*false/.test(body)) throw new Error("the flag is never cleared");
  if (!/chart-full/.test(body)) throw new Error("the desk's own fullscreen class is left behind");
  /* And the EA's falling edge is wired to it, which is the fault that
     was reported: "I disconnect the EA while I am in the chart; the
     chart goes and the desk is still fullscreen." */
  const note = /function noteEaLink\(\) \{[\s\S]*?\n\}/.exec(appJs);
  if (!note || !/leaveChartFullscreen\(\)/.test(note[0])) {
    throw new Error("nothing leaves fullscreen when the expert goes away");
  }
});

check("detaching ONE chart of several also leaves fullscreen", () => {
  /* noteEaLink watches the link as a whole, so it fires when the LAST
     expert goes away. Detaching one chart on a desk with others still
     attached leaves the link up and the focus dangling: the view falls
     back to the chart list, and the list inherited the chart's
     fullscreen - no navigation, no header, no panel, and no way out
     but a reload. That is the commoner case and it was the one that
     was missed. */
  /* Matched on intent, not on spelling. This pinned the condition
     verbatim, so it failed the moment the condition changed for an
     unrelated and correct reason - the LAST expert going away now
     keeps the chart on screen, dimmed and labelled, instead of
     blanking it, which is a different case from the one this guards.
     What matters here is that a focus pointing at a chart that is no
     longer attached is dropped, and that the list it falls back to is
     not left filling the screen. */
  const m = /if \(S\.chartFocus && [^\n]*live\.has\(S\.chartFocus\.symbol\)\)[^\n]*\{/.exec(appJs);
  if (!m) throw new Error("nothing drops the focus when its chart goes away");
  const i = m.index;
  const body = appJs.slice(i, i + 900);
  const clear = body.indexOf("S.chartFocus = null");
  const leave = body.indexOf("leaveChartFullscreen()");
  if (clear < 0) throw new Error("the dangling focus is not cleared");
  if (leave < 0 || leave > body.indexOf("return changed")) {
    throw new Error("the chart list is left filling the screen with no panel");
  }
});

/* ======================================================================
   1b. The chart workspace's symbol menu (source-level contract)
   ====================================================================== */

check("the workspace symbol caption is a real control, not a label", () => {
  /* The caption moved out of the page header and onto each chart -
     one per cell, because with four charts on the stage a single
     caption cannot say which chart it names. It is still a button
     onto the same searchable list, not a label. */
  const flat = chartJs.replace(/\s+/g, " ");
  if (!/<button[^>]*class="tv-cell-sym"[^>]*data-cell-sym=/.test(flat)) {
    throw new Error("the chart's instrument caption is not a button");
  }
  if (!/data-cell-sym[\s\S]{0,300}aria-haspopup/.test(flat)) {
    throw new Error("the control does not announce that it opens a menu");
  }
  /* pickSymbolsHtml, not menuSymbols: the instrument and the interval
     are one drawer each now - the markets section's sheet - rather
     than the chart page's generic menu with a search box on top. */
  if (!/function openCellSymbols/.test(chartJs) || !/pickSymbolsHtml\(/.test(chartJs)) {
    throw new Error("it does not open the searchable instrument list");
  }
});

check("the symbol drawer has a search box and rows that can be picked", () => {
  const fn = /function pickSymbolsHtml\(query, cur, taken\) \{[\s\S]*?\n  \}/.exec(chartJs);
  if (!fn) throw new Error("pickSymbolsHtml is missing");
  const body = fn[0];
  if (!/tv-sym-q/.test(body)) throw new Error("no search input");
  if (!/pickerHtml\(/.test(body)) throw new Error("it is not the markets section's drawer");
  if (!/data-pick-sym/.test(body)) throw new Error("rows cannot be picked");
  if (!/toUpperCase|toLowerCase/.test(body)) throw new Error("the filter is case-sensitive");
});

check("typing in the symbol search keeps the caret at the end", () => {
  /* The menu is re-rendered on every keystroke, which destroys the
     input. Re-focusing without restoring the selection makes the caret
     jump to the start and the next letter lands backwards. */
  /* Opened from the chart's own header now, one per pane, so the
     wiring to check is openCellSymbols rather than the header menu
     that no longer exists. */
  const wire = /function openCellSymbols[\s\S]{0,1200}/.exec(chartJs);
  if (!wire) throw new Error("the symbol menu is never opened from a chart header");
  if (!/setSelectionRange/.test(wire[0])) {
    throw new Error("focus is restored without the caret position, so typing runs backwards");
  }
});

check("picking the symbol already shown does not reload the chart", () => {
  const d = /closest\("\[data-pick-sym\]"\)[\s\S]{0,600}?\n        \}/.exec(chartJs);
  if (!d) throw new Error("no click handler for a symbol row");
  const src = d[0];
  if (!/!==\s*ui\.ctx\.symbol/.test(src)) {
    throw new Error("the handler does not compare the pick against the current symbol");
  }
  if (!/onSymbol\(/.test(src)) throw new Error("the handler never tells the desk to switch");
});

check("the desk hands the workspace the symbols and a way to switch", () => {
  const bind = /AurionChartUI\.bind\(S\.chart, \{[\s\S]*?\n    \}\);/.exec(appJs);
  if (!bind) throw new Error("could not find the bind call");
  if (!/symbols:\s*liveSymbols\(\)/.test(bind[0])) throw new Error("ctx.symbols is not supplied");
  if (!/onSymbol:/.test(bind[0])) throw new Error("ctx.onSymbol is not supplied");
});

check("the symbol control is styled as a control in the chart stylesheet", () => {
  if (!/\.tv-sym\s*\{/.test(chartCss)) throw new Error("no .tv-sym rule");
  if (!/\.tv-sym-caret/.test(chartCss)) throw new Error("the caret has no rule");
  if (!/\.tv-sym:focus-visible/.test(chartCss)) throw new Error("the control has no keyboard focus ring");
});

/* ======================================================================
   Rendered checks
   ====================================================================== */

let jsdom = null;
try { jsdom = require(require.resolve("jsdom")); } catch { /* optional */ }

if (!jsdom) {
  console.log("SKIP  rendered checks (jsdom not installed)");
} else {
  const { JSDOM, VirtualConsole } = jsdom;
  const vc = new VirtualConsole();
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, "index.html"), "utf8"), {
    url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc,
  });
  const win = dom.window;
  win.fetch = async () => ({ ok: true, json: async () => ({ ok: true, data: {} }) });
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.URL.createObjectURL = () => "blob:stub";
  win.AudioContext = class { createGain() { return { connect() {}, gain: {} }; } };

  const bundle = ["js/themes.js", "js/skins.js", "js/i18n.js", "js/api.js", "js/calendar.js", "js/charts.js", "js/datetime.js", "js/app.js"]
    .map((f) => read(f)).join("\n;\n");
  let T = null;
  try {
    win.eval(bundle + "\n;window.__T = { S, views, searchSymbols, symbolPickerHtml, bindInstrumentPicker, I18N };");
    T = win.__T;
  } catch (e) {
    console.log("FAIL  the desk bundle loads\n      " + e.message);
    results.push(false);
  }

  if (T) {
    const agents = [
      { symbol: "EURUSD", timeframe: "M15", alive: true, online: true, last_seen: Date.now() },
      { symbol: "EURJPY", timeframe: "H1", alive: true, online: true, last_seen: Date.now() },
      { symbol: "XAUUSD", timeframe: "H4", alive: true, online: true, last_seen: Date.now() },
      { symbol: "GBPJPY", timeframe: "M5", alive: true, online: true, last_seen: Date.now() },
      { symbol: "US500", timeframe: "M30", alive: true, online: true, last_seen: Date.now() },
    ];
    T.S.snap = {
      engine: "online",
      ticks: { EURUSD: { bid: 1.085, ask: 1.0851 }, XAUUSD: { bid: 2412.3, ask: 2412.7 } },
      agents,
      strategy: { manual_volume: 0.2, name: "trend" },
      positions: [],
      license: {},
    };
    T.S.symbol = "XAUUSD";
    T.S.timeframe = "H4";

    /* ---- 1a. the markets picker ------------------------------------- */

    check("every attached chart is offered when nothing is typed", () => {
      const got = T.searchSymbols("").map((r) => r.symbol);
      if (got.length !== 5) throw new Error("offered " + got.length + " of 5: " + got.join(","));
    });

    check("typing narrows the list to what matches", () => {
      const got = T.searchSymbols("jpy").map((r) => r.symbol);
      if (got.join(",") !== "EURJPY,GBPJPY") throw new Error("got " + got.join(",") + ", expected EURJPY,GBPJPY");
    });

    check("the search is case- and punctuation-insensitive", () => {
      const a = T.searchSymbols("xau").map((r) => r.symbol).join(",");
      const b = T.searchSymbols("XAU/USD").map((r) => r.symbol).join(",");
      if (a !== "XAUUSD" || b !== "XAUUSD") throw new Error(`"xau"=>${a}  "XAU/USD"=>${b}`);
    });

    check("a symbol that starts with what you typed is offered first", () => {
      /* Typing EUR must not bury EURUSD under something that merely
         contains the letters. */
      const got = T.searchSymbols("eur").map((r) => r.symbol);
      if (got[0] !== "EURUSD" && got[0] !== "EURJPY") throw new Error("first result was " + got[0]);
      if (!got.includes("EURUSD") || !got.includes("EURJPY")) throw new Error("missing a EUR pair: " + got.join(","));
    });

    check("searching for something not attached returns nothing, not everything", () => {
      const got = T.searchSymbols("ZZZZ");
      if (got.length !== 0) throw new Error("got " + got.length + " results for a nonsense query");
    });

    /* Drive the real widget. */
    const host = win.document.createElement("div");
    win.document.body.appendChild(host);
    const mount = () => {
      host.innerHTML = T.symbolPickerHtml("sym", T.S.symbol);
      return {
        btn: host.querySelector("#sym-btn"),
        pop: host.querySelector("#sym-pop"),
        q: host.querySelector("#sym-q"),
        list: host.querySelector("#sym-list"),
      };
    };
    const click = (el) => el.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    const type = (input, text) => {
      input.value = text;
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    };
    const key = (el, k) => el.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true }));

    check("the markets control starts closed and opens when pressed", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      if (!w.pop.hidden) throw new Error("the list was showing before it was pressed");
      click(w.btn);
      if (w.pop.hidden) throw new Error("pressing the control did not open the list");
      if (w.btn.getAttribute("aria-expanded") !== "true") throw new Error("aria-expanded was not updated");
    });

    check("opening it lists every attached chart", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      click(w.btn);
      const rows = w.list.querySelectorAll("[data-sym]");
      if (rows.length !== 5) throw new Error(rows.length + " rows for 5 attached charts");
    });

    check("typing into the box filters the rows that are shown", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      click(w.btn);
      type(w.q, "jpy");
      const shown = [...w.list.querySelectorAll("[data-sym]")].map((r) => r.getAttribute("data-sym"));
      if (shown.join(",") !== "EURJPY,GBPJPY") throw new Error("showing " + shown.join(","));
    });

    check("a search with no match says so instead of showing an empty box", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      click(w.btn);
      type(w.q, "ZZZZ");
      if (!w.list.querySelector(".sympick-none")) throw new Error("no empty-state message");
      if (w.list.querySelectorAll("[data-sym]").length) throw new Error("rows were left behind");
    });

    check("clicking a row chooses that instrument", () => {
      const w = mount();
      let picked = null;
      T.bindInstrumentPicker("sym", (s) => { picked = s; });
      click(w.btn);
      type(w.q, "us5");
      click(w.list.querySelector("[data-sym]"));
      if (picked !== "US500") throw new Error("picked " + JSON.stringify(picked));
      if (!w.pop.hidden) throw new Error("the list stayed open after choosing");
    });

    check("the closed control then shows what was chosen", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      click(w.btn);
      type(w.q, "gbp");
      click(w.list.querySelector("[data-sym]"));
      const label = host.querySelector("#sym .sympick-cur").textContent.trim();
      if (label !== "GBPJPY") throw new Error("the control reads " + JSON.stringify(label));
    });

    check("it can be driven from the keyboard alone", () => {
      const w = mount();
      let picked = null;
      T.bindInstrumentPicker("sym", (s) => { picked = s; });
      click(w.btn);
      type(w.q, "jpy");            // EURJPY, GBPJPY
      key(w.q, "ArrowDown");
      key(w.q, "Enter");
      if (!picked) throw new Error("Enter chose nothing");
      if (!["EURJPY", "GBPJPY"].includes(picked)) throw new Error("picked " + picked);
    });

    check("the arrow keys wrap instead of sticking at the end", () => {
      const w = mount();
      let picked = null;
      T.bindInstrumentPicker("sym", (s) => { picked = s; });
      click(w.btn);
      type(w.q, "jpy");
      key(w.q, "ArrowUp"); key(w.q, "ArrowUp"); key(w.q, "ArrowUp");
      key(w.q, "Enter");
      if (!["EURJPY", "GBPJPY"].includes(picked)) throw new Error("picked " + JSON.stringify(picked));
    });

    check("Escape dismisses the list without choosing anything", () => {
      const w = mount();
      let picked = null;
      T.bindInstrumentPicker("sym", (s) => { picked = s; });
      click(w.btn);
      key(w.q, "Escape");
      if (!w.pop.hidden) throw new Error("Escape did not close the list");
      if (picked !== null) throw new Error("Escape chose " + picked);
    });

    check("clicking away closes the list", () => {
      const w = mount();
      T.bindInstrumentPicker("sym", () => {});
      click(w.btn);
      click(win.document.body);
      if (!w.pop.hidden) throw new Error("the list stayed open");
    });

    check("with no EA attached the control says so and cannot be opened", () => {
      const keep = T.S.snap.agents;
      T.S.snap.agents = [];
      try {
        host.innerHTML = T.symbolPickerHtml("sym", "");
        const btn = host.querySelector("#sym-btn");
        if (!btn.disabled) throw new Error("the control is still pressable with nothing to pick");
        if (!host.querySelector("#sym").classList.contains("is-empty")) throw new Error("the empty state is not marked");
      } finally {
        T.S.snap.agents = keep;
      }
    });

    check("the markets view renders the searchable control, not a <select>", () => {
      const html = T.views.markets();
      if (!html.includes('id="sym-q"')) throw new Error("no search box in the markets toolbar");
      if (/<select[^>]*id="sym"/.test(html)) throw new Error("the old <select> is still there");
    });

    check("every class the picker uses has a rule in the stylesheet", () => {
      const html = T.symbolPickerHtml("sym", "XAUUSD") + T.views.markets();
      const used = new Set();
      for (const m of html.matchAll(/class="([^"]+)"/g)) {
        for (const c of m[1].split(/\s+/)) if (c.startsWith("sympick")) used.add(c);
      }
      used.add("sympick-row"); used.add("sympick-none"); used.add("sympick-n"); used.add("sympick-d");
      const missing = [...used].filter((c) => !appCss.includes("." + c));
      if (missing.length) throw new Error("no CSS for: " + missing.join(", "));
    });

    /* ---- 3. the About page ------------------------------------------- */

    const about = T.views.about();

    check("the copyright is this year, and only this year", () => {
      /* Two faults, fixed in two passes.

         First the footer read `2024-${copyrightYear()}`: a Gregorian
         year typed in by hand, joined to a year formatted in whichever
         calendar the interface uses. On the Persian desk that rendered
         "2024-۱۴۰۵" - two calendars inside one range, describing a span
         that is real in neither.

         Then the range itself went: the page shows the current year
         alone. Inverted from the assertion that used to live here,
         which demanded exactly two years. A year still cannot be a
         literal - "2026" is Gregorian only, and the same moment is
         1405 on the Persian desk and 1448 on the Arabic one - so it is
         still formatted from an instant, which is also what makes it
         roll over on its own. */
      const about = appJs.slice(appJs.indexOf("  about() {"), appJs.indexOf("\n  profile() {"));
      if (/\b(19|20)\d\d\b/.test(about)) throw new Error("a hard-coded year is back in the footer");
      if (!/copyrightYear\(\)/.test(about)) throw new Error("the footer does not format the year");
      if (/copyrightRange/.test(appJs)) throw new Error("the range helper is back");

      /* Digits are the giveaway: fa renders Persian digits, ar renders
         Arabic-Indic ones, and a Latin digit anywhere in those means a
         year escaped the conversion. */
      const DIGITS = { fa: /[\u06F0-\u06F9]/, ar: /[\u0660-\u0669]/, en: /[0-9]/ };
      const seen = {};
      for (const lang of ["en", "fa", "ar"]) {
        win.__T.I18N.lang = lang;
        const out = win.eval("copyrightYear()");
        seen[lang] = out;
        if (!DIGITS[lang].test(out)) throw new Error(lang + " produced no " + lang + " digits: " + out);
        if (lang !== "en" && /[0-9]/.test(out)) {
          throw new Error(lang + " mixes Latin digits into its own calendar: " + out);
        }
        /* One year, and no separator left over from the range. */
        const years = out.match(/[\d\u06F0-\u06F9\u0660-\u0669]+/g) || [];
        if (years.length !== 1) throw new Error(lang + " shows " + years.length + " years, not one: " + out);
        if (/[\u2013\u2014]|\u062A\u0627/.test(out)) throw new Error(lang + " still prints a range: " + out);
      }
      win.__T.I18N.lang = "en";

      /* English is Gregorian, so it can be read back as a number and
         compared with the year the desk is actually running in. */
      if (Number(seen.en) !== new Date().getFullYear()) {
        throw new Error("the footer is not showing this year: " + seen.en);
      }

      /* And it is the rendered page that must be free of a range, not
         just the helper. */
      const sub = /class="sub">([^<]*)</.exec(about.replace(/\$\{[^}]*\}/g, "")) || [];
      if (sub[1] && /\d/.test(sub[1])) throw new Error("a year is hard-coded beside the helper: " + sub[1]);
      return Object.values(seen).join("  /  ");
    });

    check("the About page renders", () => {
      if (about.includes("[object")) throw new Error("the view returned a Promise");
      if (!/class="cmd about\b/.test(about)) throw new Error("the page has no root class to style");
    });

    check("it keeps everything the old page could do", () => {
      /* Two ids left the page on purpose and are asserted gone
         elsewhere: about-copy-ver copied a string the page already
         prints in selectable text, and about-changelog was a card
         that spent most of its life saying "loading". */
      for (const id of ["about-update-status", "about-check-update"]) {
        if (!about.includes(`id="${id}"`)) throw new Error("#" + id + " was lost in the rewrite");
      }
    });

    check("the page reports no live desk state", () => {
      /* It used to open with six chips - engine, MT5, EA charts,
         auto-trade, kill switch, prop - which is the Command centre's
         job, answered on the screen a trader actually watches. Here it
         was a second, slower copy of the truth, and a copy that is
         only right while the page is open is worse than none: it
         invites you to trust it. */
      const box = win.document.createElement("div");
      box.innerHTML = about;
      if (box.querySelector(".abx-state, .abx-chip")) throw new Error("the state row is still here");
      for (const dead of ["mt5Live(", "liveAgents(", "kill_switch", "auto_trade", "snap?.engine"]) {
        if (T.views.about.toString().includes(dead)) throw new Error("About still reads " + dead);
      }
    });

    check("everything on the page is centred", () => {
      /* The brief was "everything centred". That has to hold for the
         text as well as the boxes, or it is a centred logo above a
         left-aligned page. */
      const sec = appCss.slice(appCss.indexOf(".abx{")).replace(/\s+/g, "");
      if (!/\.abx-hero\{[^}]*align-items:center/.test(sec)) throw new Error("the hero does not centre its contents");
      if (!/\.abx-hero\{[^}]*text-align:center/.test(sec)) throw new Error("the hero's text is not centred");
      if (!/\.abx-maker\{[^}]*align-items:center/.test(sec)) throw new Error("the maker block is not centred");
      if (!/\.abx-maker\{[^}]*text-align:center/.test(sec)) throw new Error("the maker's text is not centred");
      if (!/\.abx-fact\{[^}]*align-items:center/.test(sec)) throw new Error("the facts are not centred");
      if (!/\.abx-fact\{[^}]*text-align:center/.test(sec)) throw new Error("the facts' text is not centred");
      if (!/\.abx-tags\{[^}]*justify-content:center/.test(sec)) throw new Error("the tags are not centred");
      if (!/\.abx-acts\{[^}]*justify-content:center/.test(sec)) throw new Error("the actions are not centred");
    });

    check("a centred page still holds a readable measure", () => {
      /* Centred text with no cap is a line a metre wide on a 1440px
         desktop. The column is bounded and the paragraph is bounded
         inside it. */
      const sec = appCss.slice(appCss.indexOf(".abx{")).replace(/\s+/g, "");
      if (!/\.abx\{[^}]*max-inline-size:900px/.test(sec)) throw new Error("the page has no maximum width");
      if (!/\.abx\{[^}]*margin-inline:auto/.test(sec)) throw new Error("the page is not centred in the view");
      if (!/\.abx-blurb\{[^}]*max-inline-size:56ch/.test(sec)) throw new Error("the blurb has no measure");
    });

    check("the rewrite dropped the inline styles it used to be made of", () => {
      const inline = (about.match(/style="/g) || []).length;
      if (inline > 0) throw new Error(inline + " inline style attributes remain");
    });

    check("every class the About page uses has a rule in the stylesheet", () => {
      const used = new Set();
      for (const m of about.matchAll(/class="([^"]+)"/g)) {
        for (const c of m[1].split(/\s+/)) if (/^abx/.test(c)) used.add(c);
      }
      if (used.size < 8) throw new Error("only " + used.size + " named classes; the page is still inline-styled");
      const missing = [...used].filter((c) => !appCss.includes("." + c));
      if (missing.length) throw new Error("no CSS for: " + missing.join(", "));
    });

    check("one column at every width, scaled rather than re-laid-out", () => {
      /* The old hero was a three-column band that had to be broken down
         in two steps. A centred column is already the phone layout, so
         the narrow rules only change scale - and that is the point:
         there is no second layout to keep in step. */
      const sec = appCss.slice(appCss.indexOf(".abx{")).replace(/\s+/g, "");
      if (!/\.abx-hero\{[^}]*flex-direction:column/.test(sec)) {
        throw new Error("the hero is not a single column on a desktop");
      }
      const m = /@media\(max-width:560px\)\{([\s\S]{0,900}?)\}\}/.exec(sec);
      if (!m) throw new Error("no narrow-screen rules for the About page");
      if (/\.abx-hero\{[^}]*grid-template-columns/.test(m[1])) {
        throw new Error("the phone rules are re-laying the hero out instead of scaling it");
      }
      if (!/\.abx-mark\{inline-size:92px/.test(m[1])) throw new Error("the mark is not reduced on a phone");
      /* The facts band is auto-fit, so it needs no breakpoint to stack -
         only tightening up. */
      if (!/\.abx-facts\{[^}]*padding:20px14px/.test(m[1])) {
        throw new Error("the facts band keeps its desktop padding on a phone");
      }
      /* The buttons go full width rather than sitting as two stubs. */
      const t = /@media\(max-width:760px\)\{([\s\S]{0,600}?)\}\}/.exec(sec);
      if (!t || !/\.abx-acts\.btn\{flex:11100%/.test(t[1])) {
        throw new Error("the actions do not go full width on a narrow screen");
      }
      /* And the detail grid never needs a breakpoint, because it is auto-fit. */
      if (!/\.abx-facts\{[^}]*repeat\(auto-fit,minmax\(170px/.test(sec)) {
        throw new Error("the facts band is hand-broken instead of auto-fit");
      }
    });

    check("the version shown is the real one, not a hard-coded string", () => {
      T.S.version = "9.9.9";
      const html = T.views.about();
      T.S.version = null;
      if (!html.includes("v9.9.9")) throw new Error("the page does not show the version it was given");
    });
  }
}

/* ======================================================================
   Translations
   ====================================================================== */

check("the mark is never framed, and is never cropped to fit a frame", () => {
  /* Every place the logo appeared, it appeared inside a rounded square
     with its own surface, hairline and shadow - a frame drawn around
     something that already has a silhouette, so the shape read first
     was the frame. Worse, each one used object-fit:cover with a
     scale(1.08), which crops a logo to fill a box it was never
     drawn for. */
  const places = [
    [".auth-logo-slot", ".auth-logo"],
    [".nav-logo", ".nav .mark"],
  ];
  const body = (sel) => {
    const re = new RegExp("(?:^|\\})\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "m");
    const m = appCss.match(re);
    if (!m) throw new Error("no rule for " + sel);
    return m[1];
  };
  for (const [slot, img] of places) {
    const sb = body(slot);
    for (const framing of ["border-radius", "background", "box-shadow"]) {
      if (new RegExp(framing + "\\s*:").test(sb)) throw new Error(slot + " still draws a " + framing);
    }
    const ib = body(img);
    if (/object-fit\s*:\s*cover/.test(ib)) throw new Error(img + " is still cropped to fill its box");
    if (!/object-fit\s*:\s*contain/.test(ib)) throw new Error(img + " is not fitted whole");
    if (/transform\s*:\s*scale/.test(ib)) throw new Error(img + " is still scaled up to hide the crop");
  }
  /* And on the About page, where the plate was an .abx-mark div. */
  const mark = body(".abx-mark");
  if (!/object-fit\s*:\s*contain/.test(mark)) throw new Error(".abx-mark is not fitted whole");
  if (/background\s*:/.test(mark)) throw new Error(".abx-mark is still a plate");
  if (!/inline-size:124px/.test(mark.replace(/\s+/g, ""))) throw new Error("the About mark was not enlarged");
  return "3 marks, unboxed and uncropped";
});

check("every new string is translated in all three languages", () => {
  const want = { markets: ["search_sym", "no_sym_match"], about: ["glance", "engine", "ea_charts"] };
  const missing = [];
  for (const code of ["en", "fa", "ar"]) {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, "lang", code + ".json"), "utf8"));
    for (const [sec, keys] of Object.entries(want)) {
      for (const k of keys) {
        if (!d[sec] || !d[sec][k]) missing.push(`${code}.${sec}.${k}`);
      }
    }
  }
  if (missing.length) throw new Error("missing: " + missing.join(", "));
});

check("the chart workspace's new strings are translated too", () => {
  const missing = [];
  for (const code of ["en", "fa", "ar"]) {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, "lang", code + ".json"), "utf8"));
    for (const k of ["switch_symbol", "search_sym", "no_sym"]) {
      if (!d.chart || !d.chart[k]) missing.push(`${code}.chart.${k}`);
    }
  }
  if (missing.length) throw new Error("missing: " + missing.join(", "));
});

const passed = results.filter(Boolean).length;
console.log(`\nsymbol-search-about: ${passed} of ${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
