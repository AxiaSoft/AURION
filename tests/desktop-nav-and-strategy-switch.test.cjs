"use strict";

/*
 * The desktop rail must collapse to usable icons rather than disappear, while
 * the centred Strategies/Indicators switch stays a solid Desk control. These
 * are structural/material contracts; they deliberately do not depend on a
 * browser screenshot.
 *
 *     node tests/desktop-nav-and-strategy-switch.test.cjs
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const app = read("apps/web/js/app.js");
const css = read("apps/web/css/app.css");
const themes = read("apps/web/css/themes.css");
const index = read("apps/web/index.html");

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    const note = fn();
    pass++;
    console.log("PASS  " + name + (note ? "  — " + note : ""));
  } catch (err) {
    fail++;
    console.log("FAIL  " + name + "  — " + err.message);
  }
}

function between(source, start, end) {
  const at = source.indexOf(start);
  if (at < 0) throw new Error("missing " + start);
  const stop = source.indexOf(end, at + start.length);
  if (stop < 0) throw new Error("missing end marker " + end);
  return source.slice(at, stop);
}

let JSDOM = null;
try { ({ JSDOM } = require("jsdom")); } catch { /* optional outside dev install */ }

check("the collapsed controller measures RTL rail geometry physically and refuses a synthetic click hover", () => {
  if (!JSDOM) return "skipped (jsdom is not installed)";
  const dom = new JSDOM(`<!doctype html><html dir="rtl"><body>
    <div id="desk" class="nav-collapsed"><aside class="nav" id="nav"><i class="nav-hover"></i><button class="nav-tab" data-nav-label="بازار">M</button><button class="nav-tab on" data-nav-label="فعال">A</button></aside></div>
    <main id="stage"></main><div id="theme-veil"></div><div id="pay-veil" class="hidden"></div>
  </body></html>`, { pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const nav = document.getElementById("nav");
  const button = nav.querySelector("button");
  const plate = nav.querySelector(".nav-hover");
  const activeButton = nav.querySelector("button.on");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return this.id === "nav-hover-label" ? 120 : 48; } });
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return this.id === "nav-hover-label" ? 28 : 48; } });
  window.matchMedia = () => ({ matches: true });
  window.requestAnimationFrame = (fn) => { fn(); return 1; };
  window.cancelAnimationFrame = () => {};
  const rect = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height });
  nav.getBoundingClientRect = rect(1320, 40, 72, 700);
  button.getBoundingClientRect = rect(1332, 100, 48, 48);
  activeButton.getBoundingClientRect = rect(1332, 160, 48, 48);
  /* Browser RTL scroll origins can be negative. A vertical rail must not
     feed that irrelevant value into its physical x coordinate. */
  Object.defineProperty(nav, "scrollLeft", { configurable: true, value: -32 });
  Object.defineProperty(nav, "scrollTop", { configurable: true, value: 0 });
  const hoverSource = between(app, "function navHoverLabel()", "/* Settings uses");
  const api = new Function("window", "document", "$", "getComputedStyle", "MutationObserver", "AbortController", "requestAnimationFrame", "cancelAnimationFrame", `const AURION_TOOLTIP_DELAY = 1000;\n${hoverSource}\nreturn { bindNavHover, paintNavHoverLabel };`)(
    window, document, (id) => document.getElementById(id), window.getComputedStyle.bind(window), window.MutationObserver,
    window.AbortController, window.requestAnimationFrame, window.cancelAnimationFrame);
  api.bindNavHover(nav);
  button.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true, clientX: 1356, clientY: 124 }));
  if (!plate.classList.contains("is-visible") || plate.style.getPropertyValue("--nav-hover-x") !== "12px") {
    throw new Error("the RTL plate did not use button.left minus rail.left");
  }
  api.paintNavHoverLabel(button);
  const tip = document.getElementById("nav-hover-label");
  if (!tip || tip.dir !== "rtl" || tip.dataset.side !== "left" || Number.parseInt(tip.style.left, 10) >= 1320) {
    throw new Error(`the RTL label did not choose the rail's available physical side (dir=${tip && tip.dir}, side=${tip && tip.dataset.side}, left=${tip && tip.style.left})`);
  }
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: 1356, clientY: 124 }));
  button.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true, clientX: 1356, clientY: 124 }));
  if (plate.classList.contains("is-visible")) {
    throw new Error("the clicked replacement target restarted hover without a real pointer move");
  }
  button.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, clientX: 1360, clientY: 124 }));
  if (!plate.classList.contains("is-visible")) {
    throw new Error("a real later pointer move did not restore hover");
  }
  /* The intentional gap between two rows is still inside the rail. It must
     not unmount the plate before the next button is reached. */
  button.dispatchEvent(new window.MouseEvent("pointerout", { bubbles: true, relatedTarget: nav, clientX: 1360, clientY: 148 }));
  if (!plate.classList.contains("is-visible")) {
    throw new Error("crossing a rail gap made the hover plate blink out");
  }
  nav.dispatchEvent(new window.MouseEvent("pointerleave", { bubbles: false, clientX: 1360, clientY: 124 }));
  activeButton.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true, clientX: 1356, clientY: 184 }));
  if (plate.classList.contains("is-visible")) {
    throw new Error("the active destination received a travelling hover plate");
  }
  dom.window.close();
  return "RTL negative scroll origin, physical label side, click lock, and active-row hover exclusion exercised";
});

check("the panel control persists a collapsed icon rail independently of the mobile drawer", () => {
  if (!/const NAV_COLLAPSED_KEY = "aurion\.nav\.collapsed"/.test(app)) {
    throw new Error("there is no persisted desktop rail preference");
  }
  if (!/function setDesktopNavCollapsed\(collapsed, remember\)/.test(app)) {
    throw new Error("the desktop rail has no dedicated collapse path");
  }
  if (!/desk\.classList\.toggle\("nav-collapsed", on\)/.test(app)) {
    throw new Error("the desktop collapse class is never applied");
  }
  if (!/localStorage\.setItem\(NAV_COLLAPSED_KEY, on \? "1" : "0"\)/.test(app)) {
    throw new Error("the chosen rail width is not remembered");
  }
  if (!/menu-panel-open/.test(index) || !/menu-panel-close/.test(index) || /<span><\/span><span><\/span><span><\/span>/.test(index)) {
    throw new Error("the panel control is still a three-line hamburger");
  }
  const toggle = between(app, "function paintNavToggle() {", "function setDesktopNavCollapsed");
  if (!/btn\.classList\.toggle\("is-expanded", expanded\)/.test(toggle) ||
      !/btn\.setAttribute\("aria-label", label\)/.test(toggle) ||
      !/btn\.removeAttribute\("title"\)/.test(toggle) || /setAttribute\("title"/.test(toggle)) {
    throw new Error("the panel icon has no native tooltip-free accessible open/collapse name");
  }
  if (!/if \(isCompactNav\(\)\) \{[\s\S]{0,220}?setMenu\(!desk\.classList\.contains\("menu-open"\)\)/.test(app) ||
      !/else \{[\s\S]{0,180}?setDesktopNavCollapsed\(!desk\.classList\.contains\("nav-collapsed"\)\)/.test(app)) {
    throw new Error("the panel control does not choose the proper mobile or desktop action");
  }
  return "drawer on compact; open/close panel icon on desktop";
});

check("a collapsed desktop rail keeps destination icons available while labels glide away", () => {
  const rail = between(css, "@media (min-width:1201px){", ".ind-spec .ind-kv");
  if (!/#desk\.nav-collapsed\{--nav:72px\}/.test(rail)) {
    throw new Error("the collapsed desktop rail does not reserve its icon width");
  }
  if (!/#desk\.nav-collapsed \.nav button\{[\s\S]*?inline-size:48px[\s\S]*?min-height:48px/.test(rail)) {
    throw new Error("collapsed destinations are not real icon-sized buttons");
  }
  if (!/#desk\.nav-collapsed \.nav button\.nav-tab > span,[\s\S]*?max-inline-size:0[\s\S]*?opacity:0/.test(rail)) {
    throw new Error("labels still vanish with display:none instead of transitioning out");
  }
  if (!/\.nav button\.nav-tab > span,[\s\S]*?transition:max-inline-size/.test(rail)) {
    throw new Error("the label has no width/opacity transition");
  }
  if (/\.nav\{display:none/.test(rail)) {
    throw new Error("the desktop rail itself is hidden instead of remaining selectable");
  }
  if (!/data-nav-label="\$\{esc\(label\)\}"/.test(app) ||
      !/function paintNavHoverLabel\(button\)/.test(app) ||
      !/:where\(\.aurion-tooltip,\.nav-hover-label\)\{[\s\S]*?position:fixed/.test(css)) {
    throw new Error("icon-only destinations have no unclipped shared tooltip label");
  }
  const tooltip = between(css, ":where(.aurion-tooltip,.nav-hover-label){", ".aurion-tooltip::after");
  if (!/const rail = button && button\.closest\("\.nav"\)/.test(app) ||
      !/getComputedStyle\(button\)\.direction === "rtl"/.test(app) ||
      !/const roomLeft = railRect\.left - edge;/.test(app) ||
      !/const roomRight = window\.innerWidth - railRect\.right - edge;/.test(app) ||
      /--nav-tooltip-arrow-x|--aurion-tip-arrow/.test(app) || /\.nav-hover-label::after\{/.test(css) ||
      !/border:0/.test(tooltip)) {
    throw new Error("the collapsed label does not use the header's borderless physical tooltip treatment in RTL and LTR");
  }
  if (!/transition:none/.test(tooltip) || !/box-shadow:none/.test(tooltip) || !/border-radius:0/.test(tooltip) || /translateY/.test(tooltip) ||
      !/text-align:start/.test(tooltip) || !/unicode-bidi:plaintext/.test(tooltip) ||
      !/\.aurion-tooltip::after\{content:none;display:none\}/.test(css)) {
    throw new Error("the shared tooltip still has visual chrome, a directional offset, or can fade after pointer exit");
  }
  if (!/#desk\.nav-collapsed \.nav button\{[\s\S]*?display:grid[\s\S]*?place-items:center/.test(rail) ||
      !/#desk\.nav-collapsed \.nav button > svg,[\s\S]*?grid-area:1 \/ 1[\s\S]*?justify-self:center/.test(rail)) {
    throw new Error("collapsed rail icons do not share an explicitly centred grid cell");
  }
  if (!/\.menu-panel-ico\{[\s\S]*?grid-area:1 \/ 1;align-self:center;justify-self:center[\s\S]*?transform-box:view-box[\s\S]*?transform-origin:center/.test(css) ||
      !/html\[dir="rtl"\] \.menu-panel-ico\{transform:scaleX\(-1\) scale\(\.9\)\}/.test(css) ||
      !/html\[dir="rtl"\] \.menu-btn\.is-expanded \.menu-panel-close\{transform:scaleX\(-1\) scale\(1\)\}/.test(css)) {
    throw new Error("the desktop panel icon is not centred or does not mirror its directional cue in RTL");
  }
  const navRender = between(app, "function renderNav() {", "function markNav()");
  if (/title=/.test(navRender)) {
    throw new Error("a rail control still opens an uncontrolled native tooltip");
  }
  if (/nav-acc|navAccountHtml|nav-acc-btn/.test(`${app}\n${css}`)) {
    throw new Error("the account/upgrade pill was hidden instead of removed from the menu");
  }
  const navScroll = between(css, ".nav-scroll{", "}\n.nav-head");
  if (!/::-webkit-scrollbar\{width:3px;height:3px\}/.test(css) ||
      !/::-webkit-scrollbar:hover\{width:8px;height:8px\}/.test(css) ||
      !/--scroll-thumb:rgb\(var\(--accent-rgb\) \/ \.42\)/.test(css) ||
      !/::-webkit-scrollbar-button\{display:none!important[\s\S]*?width:0!important[\s\S]*?height:0!important/.test(css) ||
      !/#desk\.nav-collapsed \.nav-scroll\{[\s\S]*?overflow:clip[\s\S]*?overscroll-behavior:none/.test(rail) ||
      !/@media \(max-height:700px\)\{[\s\S]*?min-height:44px/.test(rail) ||
      !/@media \(max-height:620px\)\{[\s\S]*?min-height:40px/.test(rail) ||
      /scrollbar-width:none|::-webkit-scrollbar\{display:none/.test(navScroll) ||
      /scrollbar-gutter:stable/.test(navScroll)) {
    throw new Error("the collapsed rail can still scroll, or the accent scrollbar lacks its pointer-only full-size target");
  }
  return "72px rail, 48px destination targets, no account pill, and a non-scrolling collapsed icon launcher";
});

check("Settings destinations align labels to the logical reading edge", () => {
  const settingsButton = between(css, ".set-jump button[data-jump]{", "/* A border-only plate");
  const settingsText = between(css, ".set-jump .sj-txt{", ".set-jump .sj-txt b{");
  if (!/display:flex;align-items:center;justify-content:flex-start[\s\S]*?width:100%;text-align:start/.test(settingsButton) ||
      !/display:flex;flex:1 1 auto;flex-direction:column;align-items:flex-start[\s\S]*?text-align:start/.test(settingsText)) {
    throw new Error("a readable Settings label is still centred instead of following LTR/RTL start alignment");
  }
  return "Settings rows read from left/right start without changing the centred primary navigation";
});

check("one transparent core-glass rail plate follows the pointer without blinking in row gaps", () => {
  const rail = between(css, "@media (min-width:1201px){", ".ind-spec .ind-kv");
  if (!/function bindNavHover\(nav\)/.test(app) || !/const NAV_HOVER_BUTTON =/.test(app) ||
      !/nav\.addEventListener\("pointerover", \(event\) =>/.test(app) ||
      !/const button = navHoverButton\(nav, event\.target\);/.test(app) ||
      !/placePlate\(button, moving\);[\s\S]*?scheduleLabel\(button\);/.test(app)) {
    throw new Error("there is no delegated pointer-following rail hover controller");
  }
  if (!/const AURION_TOOLTIP_DELAY = 1000;/.test(app) ||
      !/const NAV_HOVER_LABEL_DELAY = AURION_TOOLTIP_DELAY;/.test(app) ||
      !/labelTimer = setTimeout\(\(\) => \{[\s\S]*?paintNavHoverLabel\(button\);[\s\S]*?\}, NAV_HOVER_LABEL_DELAY\);/.test(app)) {
    throw new Error("the collapsed-rail label is not delayed by one shared second");
  }
  if (!/const cancelLabel = \(\) => \{[\s\S]*?clearTimeout\(labelTimer\)[\s\S]*?hideNavHoverLabel\(\);/.test(app) ||
      !/button\.matches\(":hover"\)/.test(app) ||
      /watchLabel|labelWatch/.test(between(app, "function bindNavHover(nav)", "/* Settings uses")) ||
      !/nav\.addEventListener\("click", \(event\) => \{[\s\S]*?nav\._navHoverClickLock = \{ x: event\.clientX, y: event\.clientY \};[\s\S]*?clear\(\);/.test(app) ||
      !/dismissNavHover\(nav\)/.test(between(app, "function setDesktopNavCollapsed", "function syncNavMode"))) {
    throw new Error("a queued or visible label is not cleared on exit, overlay, selection, or rail collapse");
  }
  if (!/nav\.addEventListener\("pointerleave", \(\) => \{[\s\S]*?clear\(\);/.test(app) || !/plate\.classList\.add\("is-visible"\)/.test(app)) {
    throw new Error("the shared plate is not cleared when the pointer leaves the rail");
  }
  if (!/const leave = \(from, related\) => \{[\s\S]*?if \(next && next !== from\) \{[\s\S]*?activate\(next\);[\s\S]*?if \(next === from\) return;[\s\S]*?cancelLabel\(\);/.test(app) ||
      !/stage\.addEventListener\("scroll", clear/.test(app) ||
      !/document\.addEventListener\("scroll", clear, \{ capture: true/.test(app) ||
      !/window\.addEventListener\("resize", clear/.test(app) ||
      !/window\.addEventListener\("blur", clear/.test(app) ||
      !/nav\._navHoverAbort\.abort\(\)/.test(app)) {
    throw new Error("an old hover can survive a pointer exit, page scroll, focus loss, resize, or rail rerender");
  }
  if (!/\.nav > \.nav-hover[\s\S]*?background:var\(--surface-hover,rgb\(var\(--wash\) \/ \.07\)\)[\s\S]*?backdrop-filter:blur\(var\(--blur-md,12px\)\) saturate\(var\(--sat,130%\)\)[\s\S]*?transition:none/.test(rail) ||
      !/\.nav > \.nav-hover\.is-motion-ready\{[\s\S]*?transition:transform \.18s/.test(rail)) {
    throw new Error("the transparent core-glass plate does not distinguish first placement from later pointer travel");
  }
  const plateAt = rail.indexOf(".nav > .nav-hover{");
  const plateBody = plateAt < 0 ? "" : rail.slice(plateAt, rail.indexOf("}", plateAt));
  if (/accent-rgb/.test(plateBody)) {
    throw new Error("the hover plate still copies the selected accent colour");
  }
  if (!/--nav-hover-y", `\$\{buttonRect\.top - railRect\.top\}px`/.test(app) ||
      /buttonRect\.left - railRect\.left \+ nav\.scrollLeft/.test(app) ||
      /buttonRect\.top - railRect\.top \+ nav\.scrollTop/.test(app) ||
      !/button\.nav-tab, button\.nav-quit/.test(app) ||
      !/nav\.querySelector\("\.nav-scroll"\)\?\.addEventListener\("scroll", clear/.test(app)) {
    throw new Error("the fixed rail plate does not use physical RTL-safe coordinates from its inner scrollport");
  }
  if (!/#desk\.nav-collapsed \.nav button\.nav-tab:not\(\.on\):hover[\s\S]*?background:transparent[\s\S]*?border-color:transparent[\s\S]*?box-shadow:none/.test(rail) ||
      !/html\[data-skin\] \.nav\.nav-hovering button\.nav-tab:not\(\.on\):hover[\s\S]*?background:transparent[\s\S]*?border-color:transparent[\s\S]*?box-shadow:none[\s\S]*?transform:none/.test(themes)) {
    throw new Error("a per-button hover still flashes behind the travelling plate in a skin or direction");
  }
  if (/navTabSettle|\.nav button\.on::after/.test(themes) ||
      !/nav\._navHoverClickLock = \{ x: event\.clientX, y: event\.clientY \}/.test(app) ||
      !/if \(Math\.abs\(event\.clientX - lock\.x\) < 2/.test(app)) {
    throw new Error("a selected rail entry can still restart hover from its corner after click");
  }
  const desktopButton = between(rail, "  .nav button{", "  .nav button.nav-tab > span");
  if (/transform/.test(desktopButton) ||
      /\.nav button:hover\{[^}]*transform/.test(css) ||
      /html\[data-skin\] \.nav button:active\{[^}]*transform/.test(themes) ||
      /html\[dir="rtl"\]\[data-skin\] \.nav button:active/.test(themes)) {
    throw new Error("selecting a rail item can still translate or scale from a button corner");
  }
  if (/nav-hover[^\n]*animation:[^;]*infinite/.test(rail)) {
    throw new Error("the pointer plate is running a permanent animation");
  }
  if (!/button\.classList\.contains\("on"\)\) \{ clear\(\); return; \}/.test(app) ||
      !/#desk \.nav button\.on\{[\s\S]*?transform:none/.test(rail) ||
      /\.nav button\.on:hover|button\[data-jump\]\.on:hover/.test(`${rail}\n${css}\n${themes}`) ||
      /html\[data-theme="dark"\] :is\(\.nav > \.nav-hover,\.set-jump > \.set-hover\)/.test(css)) {
    throw new Error("an active row can still move, hover, or gain a dark end-cap material");
  }
  return "one plate travels up/down while selected rows remain centred and static";
});

check("the compact drawer reuses that one hover panel for mouse and touch", () => {
  const hover = between(app, "function bindNavHover(nav)", "/* Settings uses");
  const plates = (css.match(/\.nav > \.nav-hover\{/g) || []).length;
  if (!/const canPreview = \(\) => canHover\(\) \|\| previewMode\(\) === "compact"/.test(hover) ||
      !/nav\.addEventListener\("pointerdown", \(event\) => \{[\s\S]*?event\.pointerType === "mouse"[\s\S]*?activate\(button\)/.test(hover) ||
      !/if \(compact\) return desk\.classList\.contains\("menu-open"\) \? "compact" : ""/.test(hover) ||
      plates !== 1 ||
      !/@media \(max-width:1200px\)\{[\s\S]*?\.nav\.nav-hovering button\.nav-tab:not\(\.on\):hover[\s\S]*?background:transparent/.test(css)) {
    throw new Error("the compact menu does not use the shared plate from a real pointer or finger");
  }
  return "one lifecycle-safe plate for collapsed desktop and the open compact drawer";
});

check("navigation and ordinary Desk controls share one physical ripple", () => {
  if (!/function usesProductRipple\(button\) \{[\s\S]*?return Boolean\(button\) && button\.id !== "btn-menu";/.test(app) ||
      /button\.closest\("\.nav"\)/.test(between(app, "function usesProductRipple(button)", "function paintMenuRipple")) ||
      !/if \(!usesProductRipple\(button\)\) return;/.test(app) ||
      !/if \(!usesProductRipple\(button\) \|\| \(button === lastPointerTarget/.test(app)) {
    throw new Error("a navigation destination is still excluded from the pointer-origin circle, or the panel toggle is included");
  }
  if (!JSDOM) return "skipped (jsdom is not installed)";
  const dom = new JSDOM(`<!doctype html><aside class="nav"><button id="nav-go">Go</button></aside><button id="btn-menu">Panel</button><button id="go"><span>Go</span></button>`, { pretendToBeVisual: true });
  const navButton = dom.window.document.getElementById("nav-go");
  const panelButton = dom.window.document.getElementById("btn-menu");
  const eligible = new Function(`${between(app, "function usesProductRipple(button)", "function paintMenuRipple")}\nreturn usesProductRipple;`)();
  if (!eligible(navButton) || eligible(panelButton)) {
    throw new Error("the live eligibility rule does not include menu destinations while excluding the panel toggle");
  }
  const button = dom.window.document.getElementById("go");
  button.getBoundingClientRect = () => ({ left: 100, top: 50, width: 60, height: 30, right: 160, bottom: 80 });
  const source = between(app, "function paintMenuRipple(button, clientX, clientY)", "function initMenuRipples()");
  const paint = new Function("document", `${source}\nreturn paintMenuRipple;`)(dom.window.document);
  paint(button, 110, 70);
  let ripple = button.querySelector(".menu-ripple");
  if (!ripple || ripple.style.getPropertyValue("--menu-ripple-x") !== "10px" ||
      ripple.style.getPropertyValue("--menu-ripple-y") !== "20px" ||
      ripple.style.getPropertyValue("--menu-ripple-size") !== "108px" ||
      ripple.getAttribute("aria-hidden") !== "true") {
    throw new Error("the ripple is not measured from the actual pointer point");
  }
  paint(button, 130, 55);
  ripple = button.querySelector(".menu-ripple");
  if (button.querySelectorAll(".menu-ripple").length !== 1 ||
      ripple.style.getPropertyValue("--menu-ripple-x") !== "30px" ||
      !button.classList.contains("ripple-host") ||
      !/\.menu-ripple\{[\s\S]*?border-radius:50%[\s\S]*?animation:menuRipple/.test(css) ||
      !/\.ripple-host:active\{transform:none!important;filter:none!important\}/.test(css)) {
    throw new Error("the product can retain a pressed flash or stack ripples");
  }
  dom.window.close();
  return "ordinary actions and navigation destinations keep one pointer-origin circle; only the panel toggle is excluded";
});

check("Strategy cards, indicator rows and their switch use the shared Liquid Glass core", () => {
  const glass = 'html[data-glass="on"]:not([data-perf="fast"])';
  if (!themes.includes(`${glass} .st-tab-panel :is(.card,.ind-row)`) ||
      !themes.includes(`${glass} .st-seg`) ||
      !/\.st-tab-panel :is\(\.card,\.ind-row\),[\s\S]*?background:var\(--card-bg\)[\s\S]*?backdrop-filter:blur\(var\(--blur-lg\)\) saturate\(var\(--sat\)\)/.test(themes) ||
      /\.st-tab-panel :is\(\.card,\.ind-row\),[\s\S]{0,360}?background:linear-gradient\(145deg/.test(themes) ||
      !themes.includes(':is(.set-rail .set-jump,.set-jump.is-sheet)::before') ||
      !/:is\(\.set-rail \.set-jump,\.set-jump\.is-sheet\)::before,[\s\S]*?:focus-within::before\{[\s\S]*?backdrop-filter:blur\(var\(--blur-lg\)\)/.test(themes) ||
      !/:is\(\.set-rail \.set-jump,\.set-jump\.is-sheet\)::before\{[\s\S]*?position:absolute/.test(css) ||
      !/\.set-rail \.set-jump \.sj-list\{[\s\S]*?overflow-y:auto/.test(css)) {
    throw new Error("a Strategy card, indicator row or switch can still bypass the root Liquid Glass material");
  }
  return "the root card material and blur cover cards, indicator rows, the switch and Settings";
});

check("the settings rail and mobile sheet share the same neutral hover plate", () => {
  if (!/function bindSettingsHover\(jump\)/.test(app) ||
      !/<div class="set-hover" aria-hidden="true"><\/div>/.test(app) ||
      !/bindSettingsHover\(nav\)/.test(app)) {
    throw new Error("the settings menu has no pointer-following hover controller");
  }
  if (!/\.set-jump > \.set-hover\{[\s\S]*?background:transparent[\s\S]*?box-shadow:none[\s\S]*?backdrop-filter:none[\s\S]*?-webkit-backdrop-filter:none/.test(css) ||
      !/\.set-jump\.set-hovering button\[data-jump\]:not\(\.on\):hover[\s\S]*?background:transparent/.test(css) ||
      !/\.set-jump\.is-sheet/.test(css)) {
    throw new Error("desktop and mobile settings rows do not share a transparent core-glass hover surface");
  }
  const settingsHoverController = between(app, "function bindSettingsHover(jump)", "function renderNav()");
  const settingsPlate = between(css, ".set-jump > .set-hover{", ".set-jump > .set-hover.is-visible");
  const themedSettingsContainer = between(themes, "/* The settings rail, and the bottom bar", "html[data-skin] .nav button,");
  const glassSettingsContainer = between(themes, "/* The Settings rail owns one stable Glass material.", "/* Menu clicks are expressed");
  if (!/\.set-jump:hover,[\s\S]*?\.set-jump:focus-within[\s\S]*?--settings-rail-bg:linear-gradient[\s\S]*?background:var\(--settings-rail-bg\)/.test(themedSettingsContainer) ||
      !/:is\(\.set-rail \.set-jump,\.set-jump\.is-sheet\):hover,[\s\S]*?:focus-within\{[\s\S]*?background:transparent[\s\S]*?border-color:var\(--line\)/.test(glassSettingsContainer) ||
      !/:hover::before,[\s\S]*?:focus-within::before\{[\s\S]*?background:linear-gradient/.test(glassSettingsContainer) ||
      !/list\.addEventListener\("scroll", clear/.test(app) || !/jump\.addEventListener\("click", clear/.test(app) ||
      !/button\.classList\.contains\("on"\)\) \{ clear\(\); return; \}/.test(settingsHoverController) ||
      !/jump\.addEventListener\("pointerleave", clear/.test(settingsHoverController) ||
      /scheduleClear|clearTimer|button\.addEventListener\("pointerleave"/.test(settingsHoverController) ||
      /surface-hover|rgb\(var\(--s1\) \/ \.94\)/.test(settingsPlate) ||
      /opacity/.test(settingsPlate.match(/transition:[^;]+/)?.[0] || "") ||
      !/\.set-jump button\[data-jump\]\.on\{[\s\S]*?transform:none/.test(css)) {
    throw new Error("the settings plate can blink, brighten the stable panel material, or move the selected row");
  }
  return "one border-only plate stays mounted across row gaps while the Settings container keeps its original material";
});

check("the Strategies and Indicators switch uses a coloured plate that travels left and right", () => {
  const strip = between(css, ".st-tabs-wrap", ".ind-spec .ind-kv");
  if (!/background:linear-gradient\(145deg,rgb\(var\(--s5\)\),rgb\(var\(--s3\)\)\)/.test(strip)) {
    throw new Error("the switch no longer uses the Desk surface ramp");
  }
  if (!/\.st-seg-indicator\{[\s\S]*?background:linear-gradient\(135deg,rgb\(var\(--accent-rgb\) \/ \.30\),rgb\(var\(--s8\)\)/.test(strip)) {
    throw new Error("the active side has no opaque coloured plate");
  }
  if (!/\.st-seg\.is-indicators \.st-seg-indicator\{transform:translate3d\(100%/.test(strip) ||
      !/\.st-seg\.to-indicators .st-seg-indicator\{animation:stSegToIndicators/.test(strip) ||
      !/\.st-seg\.to-strategies .st-seg-indicator\{[\s\S]*?animation:stSegToStrategies/.test(strip)) {
    throw new Error("the selection plate does not move to both sides");
  }
  if (!/stSegToIndicatorsRtl/.test(strip) || !/stSegToStrategiesRtl/.test(strip)) {
    throw new Error("the travelling plate has no RTL direction");
  }
  if (/\.st-seg button\.on::after/.test(strip) || /\.st-seg button\.on\{[\s\S]{0,160}?border-color/.test(strip)) {
    throw new Error("the selected state is still communicated by an underline or border");
  }
  if (/stTabAmbient|stTabGlow|animation:[^;}]*infinite/.test(strip)) {
    throw new Error("the switch still contains a permanent ambient animation");
  }
  if (!/\.st-seg button:active\{transform:none;box-shadow:none\}/.test(strip) ||
      /\.st-seg button:active\{[^}]*?(?:scale|inset)/.test(strip)) {
    throw new Error("the switch still has a pressed inset/scale state instead of using the common ripple");
  }
  if (!/S\._stTabFrom = before/.test(app) || !/const motion = before && before !== now/.test(app)) {
    throw new Error("the repaint does not retain a one-shot tab travel direction");
  }
  return "solid coloured plate and one-shot left/right travel";
});

check("desktop navigation pins its head and version while only destinations own scrolling", () => {
  const navRender = between(app, "function renderNav() {", "function markNav()");
  if (!/<div class="nav-head"[\s\S]*?<div class="nav-scroll" id="nav-scroll">[\s\S]*?<div class="nav-foot" id="nav-foot">/.test(navRender) ||
      !/\.nav\{[\s\S]*?overflow:hidden[\s\S]*?min-block-size:0/.test(css) ||
      !/\.nav-scroll\{[\s\S]*?flex:1 1 auto[\s\S]*?overflow-x:hidden;overflow-y:auto/.test(css) ||
      !/\.nav-head::after\{[\s\S]*?linear-gradient\(90deg,transparent/.test(css) ||
      !/const list = nav\.querySelector\("\.nav-scroll"\);[\s\S]*?list\.scrollTop = 0/.test(app) ||
      !/nav\.querySelector\("\.nav-scroll"\)\?\.addEventListener\("scroll", clear/.test(app)) {
    throw new Error("the fixed rail chrome and the destination-only scrollport are not structurally separated");
  }
  return "logo/head and version footer are fixed, with a symmetric separator and one scroll owner";
});

check("ordinary product controls and navigation use one physical pointer-origin ripple", () => {
  if (!/const PRODUCT_RIPPLE_TARGET = "button:not\(:disabled\), a\.btn, \[role='button'\]:not\(\[aria-disabled='true'\]\)"/.test(app) ||
      !/function usesProductRipple\(button\) \{[\s\S]*?return Boolean\(button\) && button\.id !== "btn-menu";/.test(app) ||
      /button\.closest\("\.nav"\)/.test(between(app, "function usesProductRipple(button)", "function paintMenuRipple")) ||
      !/if \(!usesProductRipple\(button\)\) return;/.test(app) ||
      !/if \(!usesProductRipple\(button\) \|\| \(button === lastPointerTarget/.test(app) ||
      !/clientX - rect\.left/.test(app) ||
      !/button\.classList\.add\("ripple-host"\)/.test(app) ||
      !/\.ripple-host\{[\s\S]*?overflow:hidden[\s\S]*?-webkit-tap-highlight-color:transparent/.test(css) ||
      !/\.menu-ripple\{[\s\S]*?left:calc\(var\(--menu-ripple-x/.test(css) ||
      /inset-inline-start:calc\(var\(--menu-ripple-x/.test(css) ||
      !/\.switch\.ripple-host > i\{position:absolute;z-index:1\}/.test(css) ||
      !/\.ripple-host:active\{transform:none!important;filter:none!important\}/.test(css) ||
      /\.btn:active\{[^}]*?(?:scale|translate|background|filter)/.test(`${css}\n${themes}`) ||
      /\.st-seg button:active\{[^}]*?(?:scale|inset)/.test(css)) {
    throw new Error("a product or navigation control can bypass the common ripple, or the panel toggle can receive it");
  }
  return "ordinary buttons, navigation, button-like links and role buttons share a direction-neutral animated circle; only the panel toggle does not";
});

check("the panel glyph and every rail mode share one transparent core-glass hover material", () => {
  const navHover = between(css, ".nav > .nav-hover{", ".nav-hover-label{");
  const settingsHover = between(css, ".set-jump > .set-hover{", ".set-jump > .set-hover.is-visible");
  const skinNavHover = between(themes, "The desktop rail has exactly one hover surface:", "/* Preserve the global");
  if (!/\.menu-btn\{[\s\S]*?line-height:0[\s\S]*?place-items:center/.test(css) ||
      !/\.menu-panel-ico\{[\s\S]*?grid-area:1 \/ 1;align-self:center;justify-self:center[\s\S]*?transform-origin:center/.test(css) ||
      !/return desk\.classList\.contains\("nav-collapsed"\) \? "collapsed" : "expanded"/.test(app) ||
      !/\|\| nav\.matches\(":hover"\)/.test(between(app, "function bindNavHover(nav)", "/* Settings uses")) ||
      /@media \(max-width:1200px\),\(hover:none\)\{\.nav-hover-label/.test(css) ||
      !/background:var\(--surface-hover,rgb\(var\(--wash\) \/ \.07\)\)/.test(navHover) ||
      /rgb\(var\(--s1\) \/ \.94\)|0 7px 16px rgb\(0 0 0 \/ \.16\)/.test(navHover) ||
      !/backdrop-filter:blur\(var\(--blur-md,12px\)\) saturate\(var\(--sat,130%\)\)/.test(navHover) ||
      !/background:transparent[\s\S]*?box-shadow:none[\s\S]*?backdrop-filter:none[\s\S]*?-webkit-backdrop-filter:none/.test(settingsHover) ||
      /surface-hover|rgb\(var\(--s1\) \/ \.94\)|0 7px 16px rgb\(0 0 0 \/ \.16\)/.test(settingsHover) ||
      !/@media \(min-width:1201px\)\{[\s\S]*?\.nav\.nav-hovering button\.nav-tab:not\(\.on\):hover/.test(skinNavHover) ||
      /hover:hover/.test(skinNavHover) ||
      /html\[data-theme="dark"\] :is\(\.nav > \.nav-hover/.test(css)) {
    throw new Error("the glyph is not centred or an expanded/dark rail still has a second hover/end-cap material");
  }
  return "centred panel glyph, blurred menu plate, and a border-only Settings plate with stable container material";
});

check("rail and Settings content boxes fill their tracks without clipping feedback", () => {
  const navScroll = between(css, ".nav-scroll{", "}\n.nav-head");
  const desk = between(css, ".set-desk.set-rail{", "}\n/* The rail owns");
  const settingsShell = between(css, ".set-rail .set-jump{", "}\n/* The desktop rail surface");
  const desktopMaterial = between(css, "/* The desktop rail surface", "}\n:is(.set-rail .set-jump,.set-jump.is-sheet)::before");
  const desktopList = between(css, ".set-rail .set-jump .sj-list{", "}\n}");
  const sharedList = between(css, ".set-jump .sj-list{", "\n.set-jump .sj-top{");
  const main = between(css, ".set-main{", "}\n/* Settings panels");
  const card = between(css, ".card{", "}\n.card:hover");
  const settingsText = between(css, ".set-jump .sj-txt b{", "/* 11.5px");
  if (!/inline-size:100%;min-inline-size:0;max-inline-size:100%;align-self:stretch;min-block-size:0/.test(navScroll) ||
      !/overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;[\s\S]*?scrollbar-gutter:auto/.test(navScroll) ||
      !/::-webkit-scrollbar\{width:3px;height:3px\}/.test(css) ||
      !/::-webkit-scrollbar:hover\{width:8px;height:8px\}/.test(css) ||
      !/--scroll-thumb:rgb\(var\(--accent-rgb\) \/ \.42\)/.test(css) ||
      !/--scroll-thumb-hover:rgb\(var\(--accent-rgb\) \/ \.82\)/.test(themes) ||
      !/--settings-rail-inset:12px;[\s\S]*?--settings-rail-block-inset:24px/.test(desk) ||
      !/inset-block-start:var\(--settings-rail-inset\)/.test(settingsShell) ||
      !/block-size:calc\(100dvh - var\(--desk-top\) - var\(--settings-rail-block-inset\)\)/.test(settingsShell) ||
      !/overflow:visible/.test(settingsShell) ||
      !/\.set-jump:hover,[\s\S]*?\.set-jump:focus-within\{[\s\S]*?background:var\(--settings-rail-bg\)[\s\S]*?border-color:var\(--line\)/.test(desktopMaterial) ||
      !/inline-size:100%;min-inline-size:0;max-inline-size:100%;align-self:stretch;min-block-size:0/.test(desktopList) ||
      !/overflow-y:auto/.test(desktopList) || /scrollbar-gutter:stable/.test(desktopList) ||
      !/inline-size:100%;min-inline-size:0;max-inline-size:100%/.test(sharedList) ||
      !/inline-size:100%;min-inline-size:0;max-inline-size:100%;align-self:stretch/.test(main) ||
      !/position:relative;overflow:visible/.test(card) ||
      !/\.card::before,\.card::after\{border-radius:inherit\}/.test(css) ||
      !/white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere/.test(settingsText) ||
      !/\.set-jump\.is-sheet\{[\s\S]*?overflow:hidden/.test(css) ||
      !/\.sj-list\{[\s\S]*?overflow-y:auto/.test(css)) {
    throw new Error("a panel can again clip a label, feedback effect, or its own full available track");
  }
  return "desktop rails share 12px top/bottom rhythm, ordinary panels leave feedback visible, and only the intentional sheet/list owns clipping and scroll";
});

check("the changed Desk assets have fresh cache addresses", () => {
  for (const token of ["css/app.css?v=desk323", "css/skins.css?v=desk239", "css/themes.css?v=desk219", "css/chart.css?v=desk270", "js/calendar.js?v=desk244", "js/app.js?v=desk375"]) {
    if (!index.includes(token)) throw new Error("missing " + token);
  }
  return "six changed assets";
});

console.log(`\ndesktop-nav-and-strategy-switch: ${fail ? fail + " of " + (pass + fail) + " checks FAILED" : pass + " checks passed"}`);
process.exitCode = fail ? 1 : 0;
