/**
 * Every dropdown on the desk is the same control.
 *
 * The desk had two dropdowns that were never meant to be two: the
 * symbol picker (.sympick) and the enhanced <select> (.dd-wrap). They
 * were built at different times, styled in separate blocks, and placed
 * by two separate copies of the same geometry - so they drifted into
 * visibly different controls sitting side by side on the markets
 * toolbar, one with a glass popover and a chevron, the other with a
 * squarer menu and a CSS caret.
 *
 * Three defects came out of that split, and this suite is the cover for
 * all three:
 *
 *  1. Two styles. The look is now declared once, by naming both
 *     components in the same rule. A future edit that gives .dd-* its
 *     own background, radius or caret again is the regression.
 *
 *  2. A menu wider than its trigger. The two placement routines clamped
 *     width up to a 240px and a 168px floor respectively, so a narrow
 *     control opened a menu that was visibly not its own. There is one
 *     routine now, it takes the trigger's width, and it may only ever
 *     reduce it.
 *
 *  3. A label resizing its neighbour. With no EA attached the symbol
 *     button rendered a 55-character sentence; inside .mk-pick, where
 *     both controls had a content-sized flex basis, that took 403px of
 *     a 411px row and left the timeframe button a 30px stub with its
 *     label clipped. The sentence is now a short label plus a tooltip,
 *     and the row no longer depends on the text being short.
 *
 * The height rule is checked too: a menu is a short list that scrolls,
 * not a column that runs off the page.
 *
 *     node tests/dropdown-unity.test.js
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const appJs = read("apps/web/js/app.js");
const appCss = read("apps/web/css/app.css");
const themesCss = read("apps/web/css/themes.css");

let failed = 0;
const ok = (cond, label) => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "  x "} ${label}`);
};

/* A rule block for the first selector list that contains `needle`. */
function ruleFor(css, needle) {
  const i = css.indexOf(needle);
  if (i < 0) return null;
  const open = css.indexOf("{", i);
  if (open < 0) return null;
  return { selector: css.slice(css.lastIndexOf("}", i) + 1, open), body: css.slice(open, css.indexOf("}", open)) };
}

console.log("\n-- one component, one implementation --------------------");

/* The look is shared by naming both in one rule, not by two blocks that
   happen to agree today. */
for (const [a, b, what] of [
  [".sympick-btn", ".dd-btn", "the button shell"],
  [".sympick-pop", ".dd-menu", "the popover surface"],
  [".sympick-row", ".dd-opt", "the option row"],
]) {
  const r = ruleFor(appCss, `${a},${b}{`) || ruleFor(appCss, `${a},${b}`);
  ok(!!r, `${what}: ${a} and ${b} are styled by one rule`);
}

/* The caret is the same chevron icon, not a rotated CSS square. */
ok(!/\.dd-caret\s*\{/.test(appCss), "the bespoke .dd-caret square is gone from the stylesheet");
ok(!appJs.includes('class="dd-caret"'), "the dropdown no longer builds a .dd-caret");
ok(/btn\.innerHTML = `<span class="dd-label">\$\{esc\(label\)\}<\/span>\$\{icon\("chevron"\)\}`/.test(appJs),
  "the dropdown button renders the shared chevron icon");

/* .ctrl is what carries the field shell both controls stand on. */
ok(/btn\.className = "ctrl dd-btn"/.test(appJs), "the dropdown button wears .ctrl, like the symbol button");

/* Every skin that dresses the floating menu has to dress both of them,
   or the two are identical in the default theme only. */
const skinFloating = themesCss.split("\n").filter((l) => /\.dd-menu\b/.test(l)).length;
const skinSym = themesCss.split("\n").filter((l) => /\.sympick-pop\b/.test(l)).length;
ok(skinSym >= skinFloating,
  `each themed .dd-menu rule also names .sympick-pop (${skinSym} >= ${skinFloating})`);

console.log("\n-- one placement routine --------------------------------");

ok(/function placePopover\(btn, pop, opts\)/.test(appJs), "placePopover exists");
/* placeDropdownMenu grew a phone branch, so it is no longer a bare
   forward to placePopover. What still matters - and what this check was
   always really for - is that the desktop path has not grown a second
   copy of the geometry: one routine, reached from here. */
{
  const fn = appJs.slice(appJs.indexOf("function placeDropdownMenu(btn, menu)"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  ok(/placePopover\(btn, menu\);/.test(body),
    "the <select> menu is still placed by placePopover on a pointer device");
  ok(!/getBoundingClientRect|innerHeight|insetInlineStart\s*=/.test(body),
    "and placeDropdownMenu measures nothing itself - no second copy of the geometry");
}
ok(/placePopover\(btn, pop, \{ minW: \d+ \}\)/.test(appJs),
  "the symbol popover is placed by placePopover");

/* The second copy of the geometry is what allowed them to disagree. */
ok(!/MIN_W|MAX_W/.test(appJs), "no second width clamp survives in app.js");
ok(appJs.match(/getBoundingClientRect\(\)/g) !== null, "sanity: the source still measures rectangles");

console.log("\n-- a menu is as wide as the control that opened it -------");

const pop = appJs.slice(appJs.indexOf("function placePopover"), appJs.indexOf("function placeDropdownMenu"));
/* Math.max(minW, Math.min(r.width, viewport)) - the trigger's width may
   be reduced to fit the screen and raised only by the readability
   floor, never inflated to a design number. */
ok(/Math\.max\(minW, Math\.min\(r\.width, vw - POP_EDGE \* 2\)\)/.test(pop),
  "width is the trigger's width, clamped to the viewport");
const floor = (pop.match(/o\.minW \|\| (\d+)/) || [])[1];
ok(floor && Number(floor) <= 112, `the readability floor is small (${floor}px), so it rarely binds`);
ok(/pop\.style\.inlineSize = w \+ "px"/.test(pop), "the width is written, not left to the stylesheet");

/* Logical properties only. A physical `left` joins the stylesheet's
   inset-inline-start rather than replacing it, and in RTL `left` is the
   one dropped - which welds the menu to the window edge. */
ok(!/pop\.style\.left\b|pop\.style\.right\b/.test(pop), "no physical left/right is written");
ok(/insetInlineStart/.test(pop), "the inline offset is logical");

console.log("\n-- short, and scrolling ---------------------------------");

const maxH = (appJs.match(/const POP_MAX_H = (\d+)/) || [])[1];
ok(maxH && Number(maxH) <= 320, `a menu is capped at ${maxH}px, not left to grow down the page`);
ok(/pop\.style\.maxBlockSize = Math\.max\(POP_MIN_H, Math\.min\(maxH,/.test(pop),
  "the cap is applied to the measured space");

const menuRule = ruleFor(appCss, ".dd-menu{padding");
ok(menuRule && /overflow:auto/.test(menuRule.body), "the generic menu scrolls its overflow");
ok(menuRule && /overscroll-behavior:contain/.test(menuRule.body),
  "scrolling the menu does not scroll the desk behind it");
const listRule = ruleFor(appCss, ".sympick-list{");
ok(listRule && /overflow:auto/.test(listRule.body), "the symbol list scrolls its overflow");

/* The stylesheet fallback must agree with the script's cap, or a menu
   painted before placement flashes at a different size. */
const popRule = ruleFor(appCss, ".sympick-pop,.dd-menu{");
const cssMax = popRule && (popRule.body.match(/max-block-size:min\(60vh, (\d+)px\)/) || [])[1];
ok(cssMax && Number(cssMax) === Number(maxH),
  `the stylesheet fallback height matches POP_MAX_H (${cssMax} === ${maxH})`);

console.log("\n-- a label may not resize its neighbour ------------------");

/* The empty state is a label, not a sentence. */
ok(/sympick-cur">\$\{esc\(I18N\.t\("exec\.no_ea_symbol_short"\)\)\}/.test(appJs),
  "the empty symbol button shows the short label");
ok(!/sympick-cur">\$\{esc\(I18N\.t\("exec\.no_ea_symbol"\)\)\}/.test(appJs),
  "the full sentence is no longer rendered inside a dropdown button");
ok(/title="\$\{esc\(I18N\.t\("exec\.no_ea_symbol"\)\)\}"/.test(appJs),
  "the explanation survives as the button's tooltip");

for (const lang of ["en", "fa", "ar"]) {
  const pack = JSON.parse(read(`lang/${lang}.json`));
  const short = pack.exec && pack.exec.no_ea_symbol_short;
  ok(typeof short === "string" && short.length > 0, `${lang}: exec.no_ea_symbol_short exists`);
  ok(short && short.length <= 18, `${lang}: the short label is short (${short && short.length} chars)`);
}

/* Even with a short label, no control may take its width from its
   text: the next long string would reopen the same bug.

   The row this was pinned to - the Markets toolbar's .mk-pick - went
   with the Markets section. The invariant is read off the picker
   itself now, which is what every row that still exists mounts. */
ok(!/\.mk-pick/.test(appCss), "the Markets toolbar's rules went with the page");
const symBase = ruleFor(appCss, ".sympick{");
ok(symBase && /flex:1 1 auto/.test(symBase.body),
  "the symbol picker takes its row's slack, not its own content width");
ok(symBase && /min-width:0/.test(symBase.body),
  "and a long label is clipped rather than allowed to size the control");

console.log("\n-- glass survives the opening ---------------------------");

/* An opacity animation on a backdrop-filter element - or any ancestor -
   makes it a backdrop root, so the blur samples nothing and the menu
   opens as a flat grey card. The same defect was fixed in the view
   transitions; it must not be reintroduced here. */
const dd = themesCss.slice(themesCss.indexOf("@keyframes ddIn"));
const frames = dd.slice(0, dd.indexOf("}", dd.indexOf("{", 15)) + 1);
ok(!/opacity/.test(frames), "ddIn animates transform only, never opacity");
ok(/html\[data-skin\] \.sympick-pop\{ animation:ddIn/.test(themesCss)
  || /html\[data-skin\] \.dd-menu,\s*\nhtml\[data-skin\] \.sympick-pop\{ animation:ddIn/.test(themesCss),
  "both popovers share the one entrance");

/* ---- a menu survives the page scrolling under it ----------------------
 *
 * The settings page is ~5800px of content inside an 844px #stage, and a
 * menu is up to 300px tall, so opening one low on the screen puts part of
 * it below the fold. Any scroll used to close every open menu, so the
 * rest of the list could only be reached a little at a time: scroll,
 * menu shuts, reopen, scroll again.
 *
 * The menu is positioned against the viewport because it is portalled to
 * <body>, so it can simply be re-placed as the page moves. Measured at
 * 390px on set-prop: 0 of 6 scrolls survived before, 6 of 6 after.
 */
{
  ok(/menu\._btn = btn;/.test(appJs),
    "the portalled menu records its trigger, since the DOM no longer relates them");

  const handler = /document\.addEventListener\("scroll",[\s\S]{0,420}?\}, true\);/.exec(appJs);
  ok(handler && /repositionOpenDropdowns\(\)/.test(handler[0]),
    "a scroll re-places the open menu");
  ok(handler && !/closeAllDropdowns\(\)/.test(handler[0]),
    "and no longer closes it");
  ok(handler && /closest\("\.dd-menu"\)\) return;/.test(handler[0]),
    "scrolling inside the menu itself is still left alone");
  ok(handler && /, true\);$/.test(handler[0].trim()),
    "still in capture - the scroller is #stage, which a window listener never sees");

  const fn = appJs.slice(appJs.indexOf("function repositionOpenDropdowns("));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  ok(/placeDropdownMenu\(btn, menu\)/.test(body),
    "it reuses the one placement routine rather than a second copy of the geometry");
  ok(/r\.bottom <= 0 \|\| r\.top >= vh/.test(body) && /closeDropdown\(menu\)/.test(body),
    "a trigger scrolled out of sight does close its menu - it belongs to nothing");
  ok(/!btn \|\| !btn\.isConnected/.test(body),
    "and so does a trigger that has been re-rendered away");
  /* By the portal marker, not by "body >": a menu opened while the
     chart workspace is in element-level fullscreen is parented to
     that element, because a browser paints nothing outside the
     fullscreen subtree. Anchoring the sweep to <body> made those
     menus invisible AND unreachable by the re-placement. */
  ok(/\.dd-menu\[data-portal\]:not\(\[hidden\]\)/.test(body),
    "only open menus are touched");

  const cd = appJs.slice(appJs.indexOf("function closeDropdown("));
  const cdBody = cd.slice(0, cd.indexOf("\n}\n"));
  ok(/aria-expanded", "false"/.test(cdBody) && /classList\.remove\("open"\)/.test(cdBody),
    "closing one menu resets its trigger's state too, not just the hidden flag");
}


/* ---- one control, at every width ------------------------------------
   For a while a phone got a different dropdown: below 760px the menu
   became a sheet pinned to the bottom of the viewport. Reported, and
   plainly: "the dropdowns open as a mobile sheet; I want them to open
   like the symbol one." The symbol picker was always a popover, so the
   sheet was the desk holding two controls again - the exact thing the
   rest of this suite exists to prevent. */
ok(!/dd-sheet/.test(appJs), "no menu turns itself into a sheet any more");
ok(!/menuWantsSheet|sheetDropdown/.test(appJs), "and the routines that did it are gone, not merely unused");
ok(!/dd-sheet/.test(appCss), "the sheet geometry is out of the stylesheet too");

{
  const fn = appJs.slice(appJs.indexOf("function placeDropdownMenu("));
  const body = fn.slice(0, fn.indexOf("\n}"));
  ok(/placePopover\(btn, menu\)/.test(body),
    "a dropdown menu is placed by the same routine as the symbol popover");
  ok(!/matchMedia|max-width/.test(body),
    "and it asks nothing about the screen - there is one behaviour to reason about");
}

{
  /* The complaint the sheet was answering is still answered, by the
     menu following its trigger rather than by anchoring elsewhere. */
  const fn = appJs.slice(appJs.indexOf("function repositionOpenDropdowns("));
  const body = fn.slice(0, fn.indexOf("\n}"));
  ok(/placeDropdownMenu\(btn, menu\)/.test(body),
    "a scroll moves an open menu with its trigger at every width");
}

{
  /* A popover on a phone is still read with a thumb. */
  const at = appCss.indexOf("@media (max-width: 760px) {\n  .dd-menu .dd-opt");
  ok(at > 0, "menu rows get a touch target on a phone");
  const blk = appCss.slice(at, appCss.indexOf("\n}", at));
  ok(/\.dd-menu \.dd-opt\{min-block-size:48px\}/.test(blk)
    && /\.sympick-row\{min-block-size:48px\}/.test(blk),
    "...and both dropdowns get the same one, stated together");
}

console.log("\n-- no native list anywhere ------------------------------");

/* Reported: "in some of the places that have a drawer, when I click
   near the app's own drawer a second one opens that looks like the
   browser's default. Fix it for every drawer there is."

   That second drawer is the operating system's <select> popup. The
   enhancement was applied to the stage and the calendar card only, so
   every select rendered into a body-parented sheet, drawer or modal
   stayed raw. */
{
  ok(/function watchForSelects\(/.test(appJs),
    "something watches the document for selects that appear later");
  const fn = appJs.slice(appJs.indexOf("function watchForSelects("));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  ok(/new MutationObserver\(/.test(body),
    "...by observing it, rather than by each caller remembering");
  ok(/subtree: true/.test(body),
    "...including the sheets and drawers parented to <body>");
  ok(/enhanceSelects\(document\)/.test(body),
    "...and the sweep covers the whole document");
  ok(/requestAnimationFrame|setTimeout/.test(body),
    "...coalesced into one pass rather than one per added node");
  ok(/watchForSelects\(\);/.test(appJs.slice(appJs.indexOf("async function boot()"))),
    "the watch is started at boot");
}

{
  /* The stage-only sweep was half the fault. */
  ok(!/enhanceSelects\(stage\)/.test(appJs),
    "the view paint no longer enhances the stage alone");
}

{
  /* A dropdown whose portalled menu was swept away opens nothing. */
  const at = appJs.indexOf('document.querySelectorAll("body > .dd-menu").forEach((m) => m.remove())');
  ok(at < 0,
    "a view paint no longer removes the menus of controls that are still on screen");
}

{
  /* The native control stays as a value holder, reachable by nobody. */
  const fn = appJs.slice(appJs.indexOf("function enhanceSelects("));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  ok(/sel\.setAttribute\("aria-hidden", "true"\)/.test(body),
    "the hidden native select is hidden from assistive technology too");
  ok(/sel\.tabIndex = -1/.test(body),
    "...and cannot be reached with a keyboard");
  ok(/pointer-events:none !important/.test(appCss.slice(appCss.indexOf(".dd-native{"))),
    "...and cannot be clicked, which is what opened the system list");
}

console.log("\n-- a label must not open the system list ----------------");

/* Reported again, after hiding the native control was not enough:
   "a second drawer still opens when I click AROUND a drawer; clicking
   the drawer itself opens AURION's own one."

   Nearly every dropdown on this desk sits inside
   <label class="field"><span>caption</span><select></label>, and
   clicking a label ACTIVATES the control it labels - which goes
   straight past pointer-events, opacity and a 1px box, because it is
   not a click on the select at all. */
{
  const fn = appJs.slice(appJs.indexOf("function enhanceSelects("));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  ok(/sel\.addEventListener\("click", swallow\)/.test(body)
    && /sel\.addEventListener\("mousedown", swallow\)/.test(body),
    "the native control refuses to be activated");
  ok(/e\.preventDefault\(\); e\.stopPropagation\(\);/.test(body),
    "...by cancelling the activation rather than hoping it is unreachable");
  ok(/sel\.addEventListener\("keydown", swallow\)/.test(body),
    "...including from the keyboard");
  /* Reported a THIRD time: "it still opens when I click around it."
     Pointing the label at the desk's button did stop the system list,
     but it made the caption, its padding and the whole width of the row
     open the dropdown - which is exactly the "around it" the trader
     meant. So the label is now neutralised rather than redirected: it
     labels nothing, it lends its text to the button through
     aria-labelledby, and a click anywhere on it that is not on the
     button or the menu is cancelled outright. */
  ok(/htmlFor = `\$\{owner\.id\}-names-only`|-names-only/.test(body),
    "the label is pointed at nothing, so it activates nothing");
  ok(!/owner\.htmlFor = btn\.id/.test(body),
    "...and specifically not at the desk's button, which made the whole row a trigger");
  ok(/aria-labelledby/.test(body),
    "...while the button still borrows the caption for its accessible name");
  ok(/sel\.closest\("label"\)/.test(body),
    "...and a label wrapping its control is found too, not only label[for]");
  ok(!/btn\.click\(\)/.test(body),
    "a click on the caption is not forwarded to the dropdown");
  ok(/addEventListener\("click",[\s\S]{0,200}?true\s*\)/.test(body),
    "...it is cancelled in the capture phase, before anything can act on it");
}

console.log("\n-- the calendar says which chart ------------------------");

/* "In the calendar, let me choose the symbol whose chart I want to
   see for that date, when several symbols are attached." */
{
  const calJs = read("apps/web/js/calendar.js");
  ok(/cal-chart-pick/.test(calJs), "the day panel offers an instrument picker");
  ok(/live\.length > 1/.test(calJs),
    "...only when there is a choice to make - one symbol is not a decision");
  ok(/openCalendarMoment\(btn\.dataset\.day, Number\(btn\.dataset\.at\), symbol\)/.test(calJs),
    "...and the chosen instrument is what is opened");
  ok(/chartSymbol/.test(calJs), "the choice is remembered across days");
  const open = appJs.slice(appJs.indexOf("function openCalendarMoment("));
  ok(/function openCalendarMoment\(dayKey, at, want\)/.test(open),
    "the jump takes a symbol rather than guessing one");
  ok(/liveSymbols\(\) \|\| \[\]\)\.some/.test(open.slice(0, 900)),
    "...checked against what is actually attached");
  for (const pack of ["lang/en.json", "lang/fa.json", "lang/ar.json"]) {
    ok(Boolean(JSON.parse(read(pack)).calendar.chart_symbol),
      `${pack} names the picker`);
  }
}

console.log("\n-- a dropdown is as big as its dropdown -----------------");

/* Reported as several separate complaints that turned out to be one
   line of CSS: "under the drawers it is mostly empty, the buttons are
   far away from them - in the calendar news card the drawer is in the
   right place but there is a lot of empty space under it and the
   see-the-chart button is far from it, and it made the news area
   smaller too. Also in the backtest section the drawers are a long way
   from the time-range part. There are several places with a drawer
   that cause big gaps and a lot of scrolling."

   `.dd-wrap` carried `flex:1 1 148px`. 148px is a WIDTH, and it was
   written for a horizontal toolbar - but a flex-basis is measured along
   the CONTAINER'S main axis, and most of the desk's dropdowns sit in
   column containers (`.field` above all). There the same declaration
   meant 148px TALL around a ~36px button: about 110 dead pixels under
   every drawer, in eleven places. */
{
  const wrap = appCss.slice(appCss.indexOf(".dd-wrap{"), appCss.indexOf(".dd-wrap{") + 400);
  ok(!/flex:\s*\d+\s+\d+\s+\d+px/.test(wrap),
    "the wrapper no longer states a flex-basis in pixels",
    "a pixel basis is a height in a column container and a width in a row - it cannot be both");
  ok(/flex:1 1 auto/.test(wrap),
    "...it is sized by the control it wraps, in whichever direction that is");
  ok(/\.dd-wrap > \.dd-btn\{[^}]*block-size:100%/.test(appCss),
    "...and a stretched wrapper cannot leave a hole under its button");

  /* The containers that made this visible, named so nobody re-reads the
     old rule as harmless. */
  for (const sel of [".field{", ".cal-chart-row{", ".snd-text{"]) {
    const at = appCss.indexOf(sel);
    ok(at >= 0 && /flex-direction:column/.test(appCss.slice(at, at + 200)),
      `${sel.slice(0, -1)} really is a column, which is why the basis was a height`);
  }

  /* The symbol picker next door already did it the right way - it is the
     proof the idiom was available, not invented for this fix. */
  ok(/\.sympick\{[^}]*flex:1 1 auto/.test(appCss),
    "the sibling picker sizes itself the same way");

  /* A control that genuinely wants a width asks for one where it
     lives, rather than a global floor that overflows the next narrow
     row. The example used to be the Markets toolbar's timeframe seat;
     the page is gone, so the rule is that no global floor came back. */
  const ddBase = ruleFor(appCss, ".dd-wrap{");
  ok(ddBase && !/min-(?:inline-size|width):\s*(?!0\b)\S/.test(ddBase.body),
    "no global width floor on the dropdown wrapper");
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
