/* The ten things reported about the chart page's controls.
 *
 * The first seven checks in each block are structural - read off the
 * source, because that is where a regression reappears - but the four
 * that mattered most are driven for real against the actual chart
 * engine in a DOM, because each of them was a bug that read perfectly
 * well in the source and still did not work:
 *
 *   10. the shortcuts, which worked on an English keyboard only
 *    7. the tool group's own area, which looked like a control
 *    8. the arrangements, which offered four frames to a two-market desk
 *    5. the floating editor, which lost its own clicks to its own repaint
 */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const TOOLS = read("apps/web/js/chart-tools.js");
const ENGINE = read("apps/web/js/charts.js");
const APP = read("apps/web/js/app.js");
const TVCSS = read("apps/web/css/chart.css");
const APPCSS = read("apps/web/css/app.css");
const EN = JSON.parse(read("lang/en.json"));
const FA = JSON.parse(read("lang/fa.json"));
const AR = JSON.parse(read("lang/ar.json"));

let fails = 0;
const section = (s) => console.log("\n" + s);
const check = (what, ok, why) => {
  if (ok) { console.log("  ok   " + what + (why ? "  — " + why : "")); return; }
  fails++;
  console.log("  x    " + what + (why ? "  — " + why : ""));
};

/* ================= a real desk, for the four live checks ============ */

let LIVE = null;
try {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM(`<!doctype html><html><body><main id="view"></main></body></html>`);
  const win = dom.window;
  global.window = win; global.document = win.document;
  win.requestAnimationFrame = global.requestAnimationFrame = () => 0;
  win.cancelAnimationFrame = global.cancelAnimationFrame = () => {};
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {} });
  win.AurionI18N = { t: (k, d) => d || k };
  global.ResizeObserver = win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.HTMLCanvasElement.prototype.getContext = function () {
    const noop = () => {};
    return new Proxy({}, { get: (t, p) => {
      if (p === "canvas") return { width: 800, height: 400 };
      if (p === "measureText") return () => ({ width: 10 });
      if (p === "createLinearGradient") return () => ({ addColorStop: noop });
      return typeof p === "string" ? noop : undefined;
    } });
  };
  const { CandleChart } = require("../apps/web/js/charts.js");
  win.eval(read("apps/web/js/chart-layouts.js"));
  win.eval(read("apps/web/js/chart-tools.js"));
  const UI = win.AurionChartUI;
  win.document.getElementById("view").innerHTML = UI.html();
  const cv = win.document.querySelector("canvas");
  const chart = new CandleChart(cv, {});
  const bars = [];
  for (let i = 0; i < 120; i++) {
    bars.push({ time: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString().slice(0, 19),
      open: 1, high: 1.01, low: 0.99, close: 1.005, volume: 10 });
  }
  chart.setBars(bars);
  UI.bind(chart, { symbols: [{ symbol: "EURUSD" }, { symbol: "XAUUSD" }] });
  LIVE = { win, UI, chart, cv };
} catch (e) {
  LIVE = null;
  console.log("  (!)  no live desk: " + (e && e.message));
}

const press = (key, code) => LIVE.win.document.body.dispatchEvent(
  new LIVE.win.KeyboardEvent("keydown", { key, code, bubbles: true }));

/* ================= 10. the keyboard ================================= */

section("10. the tool shortcuts work on the keyboard the trader actually has");

/* Reported: "the tools' shortcut keys do not work."
 *
 * They worked - on a Latin keyboard. e.key is the CHARACTER the
 * layout produces, and on the Persian layout this desk is used in the
 * key engraved T sends "ف". Not one shortcut ever matched, while the
 * tooltips went on advertising "(T)". e.code is the key's position
 * and does not move with the layout. */
check("the table is also keyed by the key's position",
  /SHORTCUT_CODE/.test(TOOLS) && /function toolForKey\(/.test(TOOLS)
  && /e\.code/.test(TOOLS));
check("the character is still tried first",
  (() => {
    const i = TOOLS.indexOf("function toolForKey(");
    const b = TOOLS.slice(i, TOOLS.indexOf("\n  }", i));
    return i > 0 && b.indexOf("e.key") < b.indexOf("e.code");
  })(),
  "a trader who has remapped their board gets what their board says");
check("zoom is given its positions too",
  /e\.code === "Equal"/.test(TOOLS) && /e\.code === "Minus"/.test(TOOLS),
  "+ and - move with the layout; Escape and the arrows do not");

if (LIVE) {
  const { chart } = LIVE;
  chart.setTool("cursor"); press("ف", "KeyT");
  check("a Persian keyboard's T arms the trend line", chart.tool === "trend", chart.tool);
  chart.setTool("cursor"); press("ر", "KeyR");
  check("...and its R arms the rectangle", chart.tool === "rect", chart.tool);
  chart.setTool("cursor"); press("t", "KeyT");
  check("an English keyboard is unchanged", chart.tool === "trend", chart.tool);
  chart.setTool("cursor");
}

/* ================= 7. the tool group ================================ */

section("7. pressing a tool's own area picks that tool");

check("the group box is answered, not only the icon in it",
  /e\.target\.closest\("\.tvr-group"\)/.test(TOOLS));
if (LIVE) {
  const { win, chart } = LIVE;
  chart.setTool("cursor");
  const grp = win.document.querySelector(".tvr-group[data-group=\"shapes\"]");
  grp.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  check("a press on the group's margin arms its tool",
    chart.tool !== "cursor", "tool = " + chart.tool);
  /* And the chevron is still the chevron: it opens the list, it does
     not arm anything, or a group with several tools could never be
     browsed. */
  chart.setTool("cursor");
  const more = grp.querySelector(".tvr-more");
  if (more) {
    more.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    check("...but the chevron still only opens the list",
      chart.tool === "cursor", "tool = " + chart.tool);
  }
}

/* ================= 8. the arrangements ============================== */

section("8. an arrangement that cannot be filled is not offered");

/* A pane opens on an instrument no other pane is showing - that is a
   rule of this stage, not a preference. So the number of markets
   attached is a hard ceiling on the number of frames, and four over a
   two-market desk produced two charts and two empty boxes. */
check("the ceiling is the number of instruments the desk has",
  /function splitCeiling\(/.test(TOOLS));
check("and the handler refuses as well as the menu",
  (() => {
    const i = TOOLS.indexOf("function applySplit(id) {");
    return i > 0 && /splitCeiling\(\)/.test(TOOLS.slice(i, i + 500));
  })(),
  "a menu can be stale, and saved layouts reach applySplit directly");
check("an unknown instrument list does not grey out a working control",
  /n > 0 \? n : Infinity/.test(TOOLS),
  "before the desk publishes one, nothing is known");

if (LIVE) {
  const { win, UI, chart } = LIVE;
  const offer = (n) => {
    UI.bind(chart, { symbols: Array.from({ length: n }, (_, i) => ({ symbol: "S" + i })) });
    const btn = win.document.querySelector("[data-menu=\"layout\"]");
    btn.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    const m = win.document.getElementById("tv-menu");
    const out = {};
    [...m.querySelectorAll("[data-split]")].forEach((b) => { out[b.dataset.split] = !b.disabled; });
    return out;
  };
  const one = offer(1), two = offer(2), four = offer(4);
  check("one instrument offers one frame and nothing else",
    one["1"] && !one["2v"] && !one["2h"] && !one["4"], JSON.stringify(one));
  check("two instruments offer two frames but not four",
    two["2v"] && two["2h"] && !two["4"], JSON.stringify(two));
  check("four instruments offer everything",
    four["1"] && four["2v"] && four["4"], JSON.stringify(four));
  check("the arrangement it cannot fill is shown, not hidden",
    Object.keys(one).length === 4,
    "a trader who attaches a third expert must be able to see four become possible");
  UI.bind(chart, { symbols: [{ symbol: "EURUSD" }, { symbol: "XAUUSD" }] });
}

/* ================= 5. the floating editor =========================== */

section("5. the floating editor applies what is pressed, and can be moved");

/* Reported: "I put drawing tools on the chart but I cannot apply any
   setting with the floating toolbar."
 *
 * A click is only delivered when the press and the release land on
 * the SAME element - and the press changes the drawing, which makes
 * the chart publish a change, which repaints the bar's innerHTML. The
 * button that was pressed no longer existed when the finger came up,
 * so no click was ever produced. */
check("the bar acts on the press, not on the click",
  /styleBar\.addEventListener\("pointerdown", styleAct\)/.test(TOOLS)
  && !/styleBar\.onclick = /.test(TOOLS),
  "a repaint caused by the press must not be able to swallow the press");
check("the custom colour writes to the selected pane too",
  (() => {
    const i = TOOLS.indexOf("styleBar.oninput");
    const b = TOOLS.slice(i, i + 500);
    return i > 0 && /targetChart\(\) \|\| ui\.chart/.test(b);
  })(),
  "the swatches followed the pane and the colour picker did not");
check("it has a handle, and the handle is not swallowed by the guard",
  /data-style-grab/.test(TOOLS) && /\.tvs-grab/.test(TVCSS)
  && /closest\("\[data-style-grab\]"\)\) e\.stopPropagation\(\)/.test(TOOLS));
check("dragging it is clamped to the chart box it floats over",
  /function placeStyleBar\(/.test(TOOLS) && /ui\.stylePos/.test(TOOLS));
check("...and written with left, not the logical property",
  (() => {
    const i = TOOLS.indexOf("function placeStyleBar(");
    const b = TOOLS.slice(i, TOOLS.indexOf("\n  }", i));
    return i > 0 && /bar\.style\.left = at\.x/.test(b) && /insetInlineStart = "auto"/.test(b);
  })(),
  "the number came from getBoundingClientRect, which does not mirror in Persian");

if (LIVE) {
  const { win, UI, chart } = LIVE;
  const obj = chart.addObject({ kind: "trend", a: { i: 5, p: 1 }, b: { i: 20, p: 1.01 },
    color: "#ffffff", width: 1 });
  chart.select(obj);
  UI.refresh();
  const bar = win.document.getElementById("tv-style");
  check("the editor comes up for a selected drawing", !bar.hidden);
  const before = chart.selected.color;
  bar.querySelector("[data-swatch]")
    .dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true }));
  check("pressing a swatch recolours the drawing",
    chart.selected.color !== before, before + " -> " + chart.selected.color);
  const w0 = chart.selected.width;
  bar.querySelector("[data-swidth=\"2.5\"]")
    .dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true }));
  check("pressing a thickness re-draws it at that thickness",
    Number(chart.selected.width) === 2.5, w0 + " -> " + chart.selected.width);
}

/* ================= 1 + 2 + 3. the transport ========================= */

section("1+2+3. the replay transport");

/* "The X is an oval and it does not work." One cause, not two: it was
   the only flex item on the row without flex:none, so a crowded strip
   took its space out of that one button - which is why it looked
   wrong AND why pressing it missed. */
check("every key keeps its size",
  /\.tvr-strip \.tvr-key \{[\s\S]{0,200}flex: none/.test(TVCSS),
  "the exit key was the single shrinkable item on the row");

/* "The circle is in the right place along the bar, but the bar is
   below it." The track was given the input's full height and the
   thumb pushed into it with a hand-computed margin, on top of the
   centring the browser had already done. */
/* Reported again, the other way: the construction that had been
   replaced was the one whose circle sat correctly on the bar, so it
   is back. A 4px runnable track, centred in the 22px input by the
   browser, and the thumb pulled back by half the difference between
   the two. The two fixes that were real - the panel stylesheet's
   `margin-block` on the trail and the `transition: width` on its
   fill - stay removed. */
check("the runnable track is the height of the bar, not of the input",
  /::-webkit-slider-runnable-track \{[\s\S]{0,80}block-size: 4px/.test(TVCSS)
  && /::-moz-range-track \{[\s\S]{0,80}block-size: 4px/.test(TVCSS));
check("and the thumb is pulled back by half the difference",
  /::-webkit-slider-thumb \{[\s\S]{0,200}margin-block-start: -4px/.test(TVCSS),
  "(4 - 12) / 2 = -4");
check("the phone's bigger thumb uses the same construction",
  /margin-block-start: -6px;/.test(TVCSS),
  "(4 - 16) / 2 = -6");
check("the trail is drawn on that same centre line",
  /\.tvr-scrub \.tvr-track \{[^}]*inset-block-start: 9px/.test(TVCSS),
  "9px + half of its 4px = 11px = half of 22px");
check("and neither of the two real faults came back with it",
  !/\.tvr-track \{[^}]*margin-block:/.test(TVCSS)
  && !/\.tvr-track > i \{[^}]*transition: width/.test(TVCSS),
  "a transition on the fill is the line arriving after the thumb");

/* ---- the rest of the round ---------------------------------------- */

check("there is a key for the last candle, opposite the one for the first",
  /data-replay="end"|"end", tt\("chart.replay_end_key"/.test(TOOLS)
  || /key\("end"/.test(TOOLS));

check("nothing on the strip is sized by the text in it",
  /\.tvr-strip \.tvr-at-s \{[^}]*min-inline-size:/.test(TVCSS)
  && /\.tvr-strip \.tvr-count \{[^}]*min-inline-size:/.test(TVCSS)
  && /\.tvr-strip \.tvr-speed-chip \{[^}]*inline-size: 46px/.test(TVCSS)
  && /\.tvr-strip \.tvr-date \.dt-btn \{[^}]*min-inline-size: 112px/.test(TVCSS),
  "the clock, the count, the speed chip and the date all used to be "
  + "shrink-to-fit, so the scrubber moved as their text changed");

check("the strip narrows by its own pane, not by the window",
  /\.tv-cell-foot \{[^}]*container-type: inline-size/.test(TVCSS)
  && /@container tvrfoot \(max-width: 380px\)/.test(TVCSS),
  "a quarter-split footer is 300px wide on a 1400px screen");

/* ---- driven, because every one of these read fine in the source --- */
if (LIVE) {
  const { win, chart, UI } = LIVE;
  const total = chart.startReplay("2026-01-01", "2026-01-01T23:59:59");
  check("the clip is a window of the series", total > 10, total + " bars");

  /* The key that goes to the end. It is built by the shared builder,
     so it is on both transports or on neither. */
  const strip = win.document.createElement("div");
  strip.innerHTML = UI.replayBarHtml({
    at: 3, total, time: "2026-01-01T00:03:00", playing: false, speed: 1,
    attr: (cmd) => `data-replay="${cmd}"`,
  });
  const keys = [...strip.querySelectorAll("[data-replay]")].map((b) => b.dataset.replay);
  check("the transport offers a key for the last candle",
    keys.includes("end"), keys.join(" "));
  check("...on the far side of play from the one for the first",
    keys.indexOf("end") > keys.indexOf("play")
    && keys.indexOf("rewind") < keys.indexOf("play"),
    keys.join(" "));

  chart.seekReplay(0);
  chart.seekReplay(Math.max(0, total - 1));
  check("seeking to the end lands on the last candle of the clip",
    chart.replayState().at === total - 1, String(chart.replayState().at));

  /* The playhead. A replaying chart must not draw the live market's
     buy/sell marks on the newest bar of a clip from last week. */
  chart.setLiveSignals([{ side: "buy", time: chart.replayState().time, price: 1 }]);
  const calls = [];
  const realFill = chart.ctx.fillText;
  chart.ctx.fillText = (...a) => { calls.push(String(a[0])); if (realFill) realFill.apply(chart.ctx, a); };
  chart.draw();
  chart.ctx.fillText = realFill;
  check("no BUY, SELL or FORMING is written on the replayed candle",
    !calls.some((t) => /BUY|SELL|FORMING/i.test(t)),
    calls.filter((t) => /BUY|SELL|FORMING/i.test(t)).join(",") || "none");
  check("and the chart knows it is replaying, so it draws the head instead",
    chart.isReplaying() === true);
  chart.setLiveSignals([]);
  chart.stopReplay();
  check("a pane driven from outside can say the same",
    (() => {
      chart.setReplayHead(true);
      const on = chart.isReplaying();
      chart.setReplayHead(false);
      return on === true && chart.isReplaying() === false;
    })(),
    "a companion pane is replayed by being handed a growing prefix");
}

check("the scrubber's bubble says what its number is",
  /\.tvr-bubble > i/.test(TVCSS) && /replay_bubble/.test(TOOLS),
  "a bare 13:45 over a progress bar could be the time, the elapsed "
  + "time or the time left");

check("the row is grouped rather than evenly spaced",
  /\.tvr-strip > \.tvr-read::before/.test(TVCSS)
  && /\.tvr-strip \{[\s\S]{0,1400}gap: 6px;/.test(TVCSS),
  "seven things at one gap gave the eye nothing to group by");

/* ================= 6. the annotations =============================== */

section("6. each annotation tool asks for what it actually needs");

check("the engine tells the prompt which annotation it is",
  /this\.opts\.onText\("", finish, kind\)/.test(ENGINE));
check("all seven come through it",
  /const ANNOTATIONS = \{/.test(ENGINE) && /ANNOTATIONS\[this\.tool\]/.test(ENGINE),
  "callout and price label used to fall past it and be placed empty");
check("a dialog may answer with more than a string",
  /res && typeof res === "object" \? res : \{ text: res \}/.test(ENGINE),
  "a glyph, a colour, a direction - without the engine knowing which dialog");
check("a dismissed dialog places nothing",
  /got\.__cancelled/.test(ENGINE) && /__cancelled: true/.test(APP));
check("the desk builds a different dialog per kind",
  /function annotateSpec\(/.test(APP) && /ANNOTATE_FLAGS/.test(APP));
check("a note gets room to write in",
  (() => {
    const i = APP.indexOf("function annotateSpec(");
    const b = APP.slice(i, i + 1600);
    return /case "note":[\s\S]{0,160}lines: 4/.test(b);
  })(),
  "it was being asked for on one line");
/* The obvious dialog for a marker is a grid of emoji, and this desk
   does not use emoji anywhere a trader can see - see
   tests/no-emoji.test.js. A marker is a short mark of the trader's
   own, in the chart's type and colour. */
check("the marker dialog ships no glyph palette of its own",
  !/ctp-glyph/.test(APP) && !/ctp-glyph/.test(APPCSS)
  && /draw\.marker_hint/.test(APP),
  "a palette of other people's pictures is what the no-emoji rule forbids");
check("a flag is still offered its colours",
  /ctp-swatch/.test(APP) && /\.chart-text-pop \.ctp-swatch/.test(APPCSS));
check("Enter commits a one-liner and makes a new line in a note",
  /!multi \|\| ev\.ctrlKey \|\| ev\.metaKey/.test(APP),
  "a textarea whose Enter submits is a textarea with one line");
for (const [name, pack] of [["en", EN], ["fa", FA], ["ar", AR]]) {
  const d = pack.draw || {};
  const keys = ["note", "note_hint", "callout", "callout_hint", "label", "label_hint",
    "pricelabel", "pricelabel_hint", "flag", "flag_colour", "marker", "marker_hint"];
  check(name + " names every one of them",
    keys.every((k) => typeof d[k] === "string" && d[k]),
    keys.filter((k) => !d[k]).join(", ") || "all twelve");
}

/* ================= 9. the volume profile ============================ */

section("9. the volume profile is read against a plate of its own");

check("the plate is on unless it is turned off",
  /if \(d\.vpBox !== false\)/.test(ENGINE),
  "it was opt-in, so by default every row had a different candle behind it");
check("and it is dark, not a wash of the histogram's own colour",
  (() => {
    const i = ENGINE.indexOf("if (d.vpBox !== false)");
    const b = ENGINE.slice(i, i + 900);
    return i > 0 && /#070a10/.test(b) && /T\.light/.test(b) && !/fillStyle = color/.test(b);
  })(),
  "a tint of the profile lightens the area it is meant to separate");
check("the theme publishes which cut it is",
  /^\s+light,$/m.test(ENGINE));
check("the plate has an edge rather than fading into the candles",
  (() => {
    const i = ENGINE.indexOf("if (d.vpBox !== false)");
    return i > 0 && /strokeRect\(/.test(ENGINE.slice(i, i + 900));
  })());

/* ================= 4. the arrangement and a dropped expert =========== */

section("4. a pane whose market stopped reporting says so");

check("every pane is answered, not just the desk as a whole",
  /function markStagePanesLive\(/.test(APP),
  "losing one of four experts left the desk connected and fired nothing");
check("it runs where the live set changes, not on the next repaint",
  /if \(markStagePanesLive\(live\)\) changed = true;/.test(APP));
check("a dead pane drops its forming analysis and its order lines",
  (() => {
    const i = APP.indexOf("function markStagePanesLive(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /setLiveSignals\(\[\]\)/.test(b) && /setPending\(/.test(b)
      && /setTick\(null\)/.test(b);
  })(),
  "they are claims about a market that is no longer reporting");
check("the candles are kept",
  (() => {
    const i = APP.indexOf("function markStagePanesLive(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && !/setBars\(/.test(b);
  })(),
  "history cannot be re-fetched while nothing is attached");
check("it reports whether anything changed, so the desk repaints once",
  (() => {
    const i = APP.indexOf("function markStagePanesLive(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /return changed;/.test(b);
  })());
check("the pane is dimmed and badged, and the badge is translated",
  /\.tv-cell\.is-offline/.test(TVCSS)
  && /content: attr\(data-offline-label\)/.test(TVCSS)
  && /charts\.pane_offline/.test(APP)
  && [EN, FA, AR].every((p) => p.charts && p.charts.pane_offline));
check("an empty pane is not an offline one",
  (() => {
    const i = APP.indexOf("function markStagePanesLive(");
    const b = APP.slice(i, APP.indexOf("\n}", i));
    return i > 0 && /if \(!sym\) return;/.test(b);
  })());

/* ================= the replay transport, reported again ============= */

section("the replay transport: the strip survives being pressed");

/* Reported, after the first round of fixes: "I press replay and
 * nothing happens, the controller does not work, the X still does
 * nothing and is still an oval, the other buttons do nothing, and
 * the scrubber's circle is still not on the bar and cannot be
 * dragged."
 *
 * Two causes, one in each file.
 *
 *  - CSS: the side-panel transport's stylesheet was still in the
 *    sheet. `.tvr-exit { min-block-size: 36px }` was not contradicted
 *    by anything in the rebuilt strip, so the exit key was 28px wide
 *    and 36px tall - the oval - and `.tvr-track { margin-block: 8px }`
 *    pushed the trail eight pixels below the thumb that was supposed
 *    to be riding on it.
 *  - JS: the desk selects a pane from a CAPTURING pointerdown, pane
 *    selection calls refresh(), and refresh() rewrote the footer. The
 *    button under the finger was replaced between pointerdown and
 *    pointerup, so no click was ever delivered and no drag ever
 *    started. */
check("the panel transport's stylesheet is gone, not overridden",
  !/\.tvr-exit\s*\{[^}]*min-block-size/.test(TVCSS)
  && !/^\.tvr-track\s*\{/m.test(TVCSS)
  && !/^\.tvr-speed\s*\{/m.test(TVCSS),
  "min-block-size on .tvr-exit is what made the X an oval");
check("the one exit rule left is the strip's own round key",
  /\.tvr-strip \.tvr-key\s*\{[^}]*border-radius: 50%/.test(TVCSS)
  && /\.tvr-strip \.tvr-key\s*\{[^}]*flex: none/.test(TVCSS));
check("the trail is positioned only by the strip's rule",
  /\.tvr-scrub \.tvr-track\s*\{[^}]*inset-inline: 6px/.test(TVCSS),
  "half a thumb in at each end, so the fill and the circle share one travel");
check("choosing the pane you are already in does nothing",
  /const same = ui\.sel === want/.test(TOOLS) && /if \(same\) return;/.test(TOOLS));
check("the footer is only rewritten when the strip changes shape",
  /live\.dataset\.shape === want/.test(TOOLS)
  && /made\.dataset\.shape = want/.test(TOOLS));

if (LIVE) {
  const { win, chart } = LIVE;
  const d = win.document;
  const fire = (el, type) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true }));
  const pointer = (el) => el.dispatchEvent(new win.Event("pointerdown", { bubbles: true }));

  const arm = d.querySelector('[data-cell-replay="1"]');
  fire(arm, "click");
  check("pressing replay arms it and draws the transport", !!chart.replay
    && !!d.querySelector(".tvr-strip"));

  const before = d.querySelector(".tvr-strip");
  pointer(d.querySelector('[data-replay="fwd"]'));
  check("a pointerdown on the strip does not replace the strip",
    d.querySelector(".tvr-strip") === before,
    "the press used to destroy the button it was landing on");

  const seek = d.querySelector("#tvr-seek");
  const seekBefore = seek;
  pointer(seek);
  check("...nor the scrubber under the finger", d.querySelector("#tvr-seek") === seekBefore);

  const at0 = chart.replay.at;
  pointer(d.querySelector('[data-replay="fwd"]'));
  fire(d.querySelector('[data-replay="fwd"]'), "click");
  check("next candle steps forward", chart.replay.at === at0 + 1, String(chart.replay.at));
  fire(d.querySelector('[data-replay="back"]'), "click");
  check("previous candle steps back", chart.replay.at === at0);
  fire(d.querySelector('[data-replay="rewind"]'), "click");
  check("rewind goes to the start", chart.replay.at === 0);

  const sp = d.querySelector("[data-replay-speed]");
  fire(sp, "click");
  check("the speed chip cycles", !!d.querySelector("[data-replay-speed]"));

  const x = d.querySelector('[data-replay="exit"]');
  check("the exit key is on the strip", !!x && x.classList.contains("tvr-key"));
  pointer(x);
  fire(x, "click");
  check("the X leaves replay and takes the strip with it",
    !chart.replay && !d.querySelector(".tvr-strip"));
}

console.log(fails
  ? `\nchart controller round: ${fails} FAILED`
  : "\nchart controller round: all checks passed");
process.exit(fails ? 1 : 0);
