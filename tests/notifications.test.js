/**
 * What is allowed to make a noise, and what is not.
 *
 * The rule the user asked for is specific and easy to break later by
 * accident: a trade opening or closing interrupts - sound in the desk and
 * a Windows notification - and a change of status does neither. These
 * tests pin that down in both directions, because the failure that
 * matters is not a missing chime, it is a desk that pings at every
 * reconnect until the trader turns the sound off and then misses a fill.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "apps/web/js/app.js"), "utf8");
const host = fs.readFileSync(path.join(root, "installer/window/AppWindow.cs"), "utf8");

let passed = 0;
function ok(name, cond, detail) {
  if (!cond) { console.error("FAIL  " + name + (detail ? "  — " + detail : "")); process.exitCode = 1; return; }
  passed++; console.log("PASS  " + name);
}

/* --- a trade is announced ------------------------------------------- */

ok("the bus's trade event is handled",
   /if \(msg\.type === "trade"\)[\s\S]{0,120}announceTrade/.test(app));

const announce = app.slice(app.indexOf("function announceTrade("),
                           app.indexOf("function pushTradeCard("));
ok("announcing a trade plays a sound", /playSound\(/.test(announce));
ok("announcing a trade shows an in-app card", /pushTradeCard\(/.test(announce));
ok("announcing a trade reaches Windows", /notifyHostTrade\(/.test(announce));
ok("a losing exit picks a different sound from a winning one",
   /result === "loss" \? "loss" : "profit"/.test(announce));

/* --- a status change is not ------------------------------------------ */

const toast = app.slice(app.indexOf("function toast(msg)"), app.indexOf("function toast(msg)") + 500);
ok("toast() makes no sound", !/playSound/.test(toast));
ok("toast() never reaches Windows", !/postMessage|notifyHost/.test(toast));

/* --- the trader chooses the sounds ----------------------------------- */

ok("entry, profit and loss each have their own setting",
   /NOTIFY_DEFAULTS = \{[^}]*entry:[^}]*profit:[^}]*loss:/.test(app));
ok("the choice survives a restart", /localStorage\.setItem\("aurion\.notify"/.test(app));
ok("an unknown sound name falls back to the default",
   /SOUND_NAMES\.includes\(out\[key\]\)/.test(app));
ok("silence is one of the choices", /none:\s*null/.test(app));
ok("every sound offered has a label in all three packs", ["en", "fa", "ar"].every((code) => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, "lang", code + ".json"), "utf8"));
  const names = (app.match(/const SOUNDS = \{[\s\S]*?\n\};/) || [""])[0]
    .split("\n").map((l) => (l.match(/^\s{2}(\w+):/) || [])[1]).filter(Boolean);
  return names.length > 1 && names.every((n) => pack.notify && pack.notify["snd_" + n]);
}));
ok("Windows notifications can be switched off", /sw-wintoast/.test(app) && /prefs\.windows/.test(announce));

/* ------------------------------------------------------------------ *
 * A signal is announced the same way a trade is
 *
 * Reported: when the system signalled, nothing appeared - and then the
 * moment a trade was opened by hand, every missed signal arrived at
 * once in a stack.
 *
 * It was not a delivery problem. The cards were being built and put
 * into #notify-stack the whole time, but that container ships hidden
 * and only pushTradeCard ever set hidden = false, so the signals were
 * on the page and invisible until a manual trade switched the light on
 * and revealed the backlog. The signal path was also silent and its
 * cards never expired, which is what turned the reveal into a pile.
 * ------------------------------------------------------------------ */

const announceSignal = app.slice(app.indexOf("function announceSignal("),
                                 app.indexOf("function documentHidden("));
const pushSignal = app.slice(app.indexOf("function pushSignalCard("),
                             app.indexOf("function openSignalChart("));

ok("a signal plays the same sound an entry does", /playSound\(\s*prefs\.entry/.test(announceSignal));
ok("a signal shows an in-app card", /pushSignalCard\(/.test(announceSignal));
ok("a signal reaches Windows under the same switch as a trade",
   /if \(prefs\.windows\) notifyHost\(/.test(announceSignal),
   "it was gated on the window being hidden, so a visible desk got nothing but an invisible card");

ok("putting a signal card up un-hides the stack",
   /stack\.hidden = false/.test(pushSignal),
   "this is the whole fault: cards prepended into a hidden container");

/* REWRITTEN, not deleted. This used to look for the card's own
   setTimeout(..., 20000). Every notification is now on one five-second
   clock that pauses while the card is hovered, pressed or held under a
   finger -- asked for directly -- so the thing to hold the code to is
   that the signal card is on that clock, not that it owns a timer. */
ok("a signal card does not stay for ever",
   /autoDismiss\(card\)/.test(pushSignal),
   "a card carrying an entry price is useless a minute later");

/* The other half of hidden = false: something has to put it back, or
   an empty but visible stack sits over the corner of the desk eating
   pointer events. Every removal path goes through one of these. */
const dismiss = app.slice(app.indexOf("function bindDismiss("),
                          app.indexOf("function bindDismiss(") + 900);
ok("dismissing the last card hides the stack again",
   /stack\.children\.length === 0\) stack\.hidden = true/.test(dismiss));

const pushTrade = app.slice(app.indexOf("function pushTradeCard("),
                            app.indexOf("function notifyHostTrade("));
/* Same reversal: the expiry lives in autoDismiss now, and hiding an
   emptied stack is its job. Checked where it is rather than where it
   used to be -- an empty but visible stack still eats pointer events
   over the corner of the desk. */
ok("a trade card is on the shared clock", /autoDismiss\(card\)/.test(pushTrade));
const life = app.slice(app.indexOf("function autoDismiss("),
                       app.indexOf("function autoDismiss(") + 2000);
ok("an expiry that empties the stack hides it again",
   /stack\.children\.length === 0\) stack\.hidden = true/.test(life));

ok("a signal is still de-duplicated before any of that happens",
   /_lastSignalKey/.test(announceSignal),
   "the bus republishes on reconnect and a chime per replay is worse than silence");

/* --- the host side ---------------------------------------------------- */

ok("the desktop host accepts a trade message, not only a signal",
   /isTrade\s*=\s*raw\.Contains\("\\"trade\\""\)/.test(host));
ok("a losing exit is raised with a warning icon",
   /Field\(raw, "level"\) == "warning" \? ToolTipIcon\.Warning/.test(host));


/* --- the bell, and the panel behind it -------------------------------
 *
 * Asked for after the cards themselves were working: "add an icon to
 * the header with a bell so the notifications can be seen there, in
 * case the user could not see them; the panel should come over the
 * menu panel, be a bit bigger so it reads properly, have a cross to
 * close it, and work responsively on mobile."
 *
 * The cards expire after five seconds on purpose - they carry prices
 * that go stale - so until now a trader who was looking at a chart
 * simply never learned that a signal had fired. These checks pin the
 * record, not the decoration.
 */

const html = fs.readFileSync(path.join(root, "apps/web/index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "apps/web/css/app.css"), "utf8");

ok("the header carries a bell", /id="btn-bell"/.test(html));
ok("...inside the header's own action row",
   html.slice(html.indexOf("top-actions"), html.indexOf("top-actions") + 2000).includes("btn-bell"));
ok("...with the unread dot it has always tried to paint",
   /id="bell-dot"/.test(html),
   "app.js referenced #bell-dot for a long time with no such element in the page");
ok("the bell opens a panel that exists", /id="notif-panel"/.test(html));
ok("...and the panel has a scrim to click away on", /id="notif-scrim"/.test(html));

ok("every announcement is written to the bell's record",
   /function logNotice\(/.test(app));
for (const [who, where] of [
  ["a trade", "function pushTradeCard("],
  ["a signal", "function pushSignalCard("],
  ["a prop decision", "function announcePropCheck("],
]) {
  const body = app.slice(app.indexOf(where), app.indexOf(where) + 2600);
  ok(`${who} card is recorded as well as shown`, /logNotice\(/.test(body),
     "a card nobody saw in five seconds would be lost for good");
}
const paint = app.slice(app.indexOf("function paintNotifies("), app.indexOf("function paintNotifies(") + 2200);
ok("an engine note is recorded too", /logNotice\(/.test(paint));

ok("the record is capped so a long session cannot grow for ever",
   /NOTIF_LOG_MAX/.test(app));
ok("the same announcement twice is one line",
   /list\.some\(\(n\) => n\.id === entry\.id\)/.test(app));
ok("opening the panel marks what is in it as read",
   /for \(const n of S\.notifLog \|\| \[\]\) n\.read = true/.test(app));
ok("the dot means something unread, not something undismissed",
   /function paintBell\(/.test(app) && /\.some\(\(n\) => !n\.read\)/.test(app));
ok("the panel has a cross", /id="notif-close"/.test(app));
ok("...and Escape closes it too",
   /e\.key === "Escape" && S\._notifOpen/.test(app));
ok("a recorded signal can still be opened on a chart",
   /notif-go/.test(app) && /openSignalChart\(/.test(app.slice(app.indexOf("function bindNotifPanel("))));
ok("the bell is wired up at boot", /bindNotifPanel\(\);/.test(app));

/* The z-index is the requirement, not a detail: the bell lives in the
   header, and on a narrow screen the navigation drawer sits at 210 over
   a scrim at 200. A panel below that range would open BEHIND the menu
   it was opened in front of. */
const panelCss = css.slice(css.indexOf(".notif-panel{"), css.indexOf(".notif-panel{") + 900);
const zPanel = Number((panelCss.match(/z-index:(\d+)/) || [])[1]);
const navCss = css.slice(css.indexOf(".nav-scrim"), css.indexOf(".nav-scrim") + 600);
const zNav = Math.max(...(navCss.match(/z-index:(\d+)/g) || ["z-index:210"])
  .map((m) => Number(m.split(":")[1])));
ok("the panel opens above the menu panel", zPanel > zNav,
   `panel ${zPanel} vs menu ${zNav}`);
ok("...and its scrim is above the menu as well",
   Number((css.slice(css.indexOf(".notif-scrim{"), css.indexOf(".notif-scrim{") + 400)
     .match(/z-index:(\d+)/) || [])[1]) > zNav);
ok("the panel is bigger than a notification card",
   /inline-size:min\(440px/.test(panelCss),
   "a card is 380px; the panel is where the text is actually read");
ok("the panel is capped to the viewport rather than overflowing it",
   /calc\(100vw - 28px\)/.test(panelCss) && /max-block-size:min\(70vh/.test(panelCss));
const mobile = css.slice(css.indexOf(".notif-panel{"));
ok("on a phone it becomes a bottom sheet, not a floating card",
   /@media \(max-width: 760px\)\{[\s\S]{0,600}?\.notif-panel\{[\s\S]{0,300}?inset-block-end:0/.test(mobile));
ok("...clear of the home indicator", /padding-block-end:var\(--safe-b/.test(mobile));
ok("...with a thumb-sized button on it", /\.notif-go\{min-block-size:40px\}/.test(mobile));

/* Four kinds of card, one clock. Asked for explicitly: news, signal,
   trade and profit/loss exit notifications must live five seconds like
   everything else. */
ok("there is one notification lifetime, not four",
   /const NOTIFY_LIFE_MS = 5000;/.test(app));
const lives = (app.match(/\n\s*autoDismiss\(/g) || []).length;
ok("every path that raises a card puts it on that clock", lives >= 5,
   `found ${lives} autoDismiss calls`);
ok("...and a card nobody asked to keep uses the shared default",
   /const life = Number\(ms\) > 0 \? Number\(ms\) : NOTIFY_LIFE_MS;/.test(app));

/* --- clearing, and being seen to clear -------------------------------
 *
 * "Put a clear option in the notifications section too, and let the
 * notifications be cleared with an animation."
 *
 * The animation is a requirement rather than a flourish: the panel is a
 * record of things that already happened, so a list that empties
 * instantly leaves the trader unable to tell a clear from an empty
 * panel - above all on the clear-all, which destroys a session's record
 * in one click.
 */

ok("the panel offers a clear-all", /id="notif-clear"/.test(app));
ok("...only when there is something to clear",
   /list\.length[\s\S]{0,120}notif-clear/.test(app),
   "a clear button over an empty list is a button that does nothing");
ok("every row can also be dropped on its own", /notif-drop/.test(app));
ok("clearing is wired to the button",
   /closest\("#notif-clear"\)[\s\S]{0,120}clearNotifLog\(\)/.test(app));
ok("...and dropping one row to its own cross",
   /closest\("\.notif-drop"\)[\s\S]{0,160}dropNotice\(/.test(app));
ok("clearing really empties the record, not just the screen",
   /S\.notifLog = \[\]/.test(app));
ok("...and the bell's dot goes with it",
   /S\.notifLog = \[\][\s\S]{0,160}paintBell\(\)/.test(app));
ok("...and the trader is told it happened",
   /notify\.cleared/.test(app));

ok("a row is animated out before it is removed",
   /is-going/.test(app) && /\.notif-row\.is-going\{/.test(css));
ok("...its height is frozen first, or it cannot animate at all",
   /row\.style\.blockSize = `\$\{row\.offsetHeight\}px`/.test(app),
   "a row collapsing from auto has no start value to animate from");
ok("...and the row is only spliced out when the animation has finished",
   /setTimeout\(finish, NOTIF_SWEEP_MS/.test(app));
ok("a clear-all staggers the rows rather than blinking them away",
   /--sweep-delay/.test(app) && /--sweep-delay/.test(css));
ok("...with the stagger capped, so sixty rows is not a three-second wait",
   /Math\.min\(i, NOTIF_SWEEP_ROWS\)/.test(app));
ok("an arrival mid-sweep does not re-render the rows back into place",
   /S\._notifOpen && !S\._notifSweeping/.test(app));
ok("somebody who asked for less movement gets none",
   /prefers-reduced-motion: reduce/.test(css.slice(css.indexOf(".notif-row.is-going{"))) &&
   /function reducedMotion\(/.test(app));
ok("the row is found by reading its attribute, not by building a selector",
   /getAttribute\("data-nrid"\)/.test(app),
   "CSS.escape is not available in every runtime the desk has to survive");
ok("the leaving row travels towards the reading margin in both directions",
   /html\[dir="rtl"\] \.notif-row\.is-going/.test(css));
ok("a row's own cross is reachable without a hover",
   /@media \(hover: none\)\{ \.notif-row \.notif-drop/.test(css));

/* --- the panel opens and closes, it does not blink ------------------- */

/* Asked for: "animate how the notification panel opens and closes,
   on the desktop and on mobile". It was hidden=true/false and
   nothing else, so it appeared and vanished between frames - and on
   a phone, where the same markup is a sheet anchored to the bottom
   edge, a sheet that appears without sliding is the one interaction
   people read as a glitch rather than as a drawer. */
const cssRule = (sel) => {
  const at = css.indexOf("\n" + sel + "{");
  return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
};

ok("the panel has an opening animation",
   /animation:notifIn/.test(cssRule(".notif-panel")));
ok("it grows out of the bell rather than out of its own middle",
   /transform-origin:100% 0/.test(cssRule(".notif-panel")),
   "a centred scale reads as a card that was always there");
ok("and out of the other corner when the desk is right to left",
   /html\[dir="rtl"\] \.notif-panel\{transform-origin:0 0\}/.test(css));
ok("the scrim fades with it instead of snapping on",
   /\.notif-scrim\{animation:notifScrimIn/.test(css)
   && /\.notif-scrim\.is-closing\{animation:notifScrimOut/.test(css));

ok("closing has its own state, because display:none cannot be animated out of",
   /\.notif-panel\.is-closing\{[\s\S]{0,120}animation:notifOut/.test(css));
ok("on a phone it slides from the edge it is anchored to",
   /animation:notifSheetIn/.test(css) && /@keyframes notifSheetIn\{[\s\S]{0,120}translateY\(100%\)/.test(css),
   "scaling a bottom sheet from a corner is the wrong gesture entirely");
ok("the phone sheet leaves the same way it arrived",
   /@keyframes notifSheetOut\{[\s\S]{0,120}translateY\(100%\)/.test(css));
ok("somebody who asked for less movement gets the panel instantly",
   /@media \(prefers-reduced-motion:reduce\)\{\s*\.notif-panel,\.notif-panel\.is-closing/.test(css));

const toggle = app.slice(app.indexOf("function toggleNotifPanel("),
                         app.indexOf("function bindNotifPanel("));
ok("the close waits for the animation before hiding",
   /classList\.add\("is-closing"\)/.test(toggle) && /animationend/.test(toggle));
ok("...but never only for it",
   /setTimeout\(finish,/.test(toggle),
   "a suppressed or never-fired animation must not leave the panel stuck open over the desk");
ok("re-opening cancels a close that is still playing out",
   /if \(S\._notifHideT\) \{ clearTimeout\(S\._notifHideT\)/.test(toggle)
   && /if \(S\._notifOpen\) return;/.test(toggle));
ok("opening is immediate - only the leaving is deferred",
   /host\.hidden = false;[\s\S]{0,160}return;/.test(toggle));

for (const lang of ["en", "fa", "ar"]) {
  const pack = JSON.parse(fs.readFileSync(path.join(root, "lang", `${lang}.json`), "utf8"));
  ok(`lang/${lang}.json names the clear button`,
     Boolean(pack.notify.clear) && Boolean(pack.notify.cleared));
}

console.log(`\n${passed} checks passed`);
