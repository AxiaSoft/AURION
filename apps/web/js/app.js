const S = {
  firstRun: false,
  user: null,
  snap: null,
  // Every launch and every refresh lands on the command center — the desk
  // never restores the settings tab as the opening view.
  view: "command",
  setTab: localStorage.getItem("aurion.setTab") || "set-robot",
  candles: [],
  symbol: "",
  timeframe: "M15",
  aiSlide: 0,
  olSlide: 0,
  gateSlide: 0,
  logs: [],
  robotLogs: [],
  chart: null,
  live: null,
  chartSignals: [],
  showSignals: localStorage.getItem("aurion.showSignals") !== "0",
  signalsEnabled: localStorage.getItem("aurion.signalsEnabled") === "1",
  signalsLoading: false,
};
if (S.view === "risk" || S.view === "execution" || S.view === "profile") S.view = "command";

const NAV = [
  ["command", "nav.command", icon("grid")],
  ["markets", "nav.markets", icon("pulse")],
  ["intelligence", "nav.intelligence", icon("spark")],
  ["calendar", "nav.calendar", icon("cal")],
  ["strategies", "nav.strategies", icon("code")],
  ["charts", "nav.charts", icon("layers")],
  ["terminal", "nav.terminal", icon("term")],
  ["backtest", "nav.backtest", icon("flask")],
  ["history", "nav.history", icon("book")],
  ["upgrade", "nav.upgrade", icon("key")],
  ["settings", "nav.settings", icon("gear")],
  ["about", "nav.about", icon("info")],
];

function icon(name) {
  const p = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    pulse: '<polyline points="3,14 8,14 10,6 14,18 16,10 21,10"/>',
    spark: '<path d="M12 3l1.6 5.2L19 10l-5.4 1.8L12 17l-1.6-5.2L5 10l5.4-1.8z"/>',
    code: '<polyline points="8,8 4,12 8,16"/><polyline points="16,8 20,12 16,16"/><line x1="13" y1="6" x2="11" y2="18"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    bolt: '<polygon points="13,2 4,14 11,14 11,22 20,10 13,10"/>',
    layers: '<polygon points="12,3 21,8 12,13 3,8"/><polyline points="3,13 12,18 21,13"/><polyline points="3,17 12,22 21,17"/>',
    term: '<polyline points="5,8 10,12 5,16"/><line x1="12" y1="17" x2="19" y2="17"/>',
    book: '<path d="M4 5h7a3 3 0 013 3v12H7a3 3 0 00-3 3z"/><path d="M20 5h-7a3 3 0 00-3 3v12h7a3 3 0 013 3z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M10.9 12.1 21 2"/><path d="m15 8 3 3"/><path d="m18 5 3 3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
    info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v5a6 6 0 00-3 5.2V19a1 1 0 001 1h8a1 1 0 001-1v-5.8A6 6 0 0014 8V3"/>',
    user: '<circle cx="12" cy="8" r="3.2"/><path d="M5 19c1.4-3.2 3.8-5 7-5s5.6 1.8 7 5"/>',
    bell: '<path d="M18 16V11a6 6 0 10-12 0v5l-1.6 2.2a.6.6 0 00.5.95h14.2a.6.6 0 00.5-.95z"/><path d="M10 21.5a2.2 2.2 0 004 0"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/><circle cx="8.5" cy="14.5" r="1.2"/><circle cx="15.5" cy="14.5" r="1.2"/><circle cx="12" cy="17.5" r="1.2"/>',
    /* Added when the emoji were taken out of the interface. Same grammar as
       the rest: 24x24, stroked in currentColor, no fills, so they inherit
       whatever colour and size the control around them already uses. */
    bellOff: '<path d="M18 16V11a6 6 0 00-8.3-5.5"/><path d="M6.3 7.7A6 6 0 006 11v5l-1.6 2.2a.6.6 0 00.5.95h12.3"/><path d="M10 21.5a2.2 2.2 0 004 0"/><line x1="3" y1="3" x2="21" y2="21"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.6 6a9.8 9.8 0 011.4-.1c6 0 9.5 6.1 9.5 6.1a17 17 0 01-2.8 3.5"/><path d="M6.3 7.8A16.7 16.7 0 002.5 12S6 18.1 12 18.1a9.4 9.4 0 004-.85"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/><line x1="3" y1="3" x2="21" y2="21"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 11-2.6-6.1"/><polyline points="20.5,3.5 20.5,8 16,8"/>',
    chart: '<line x1="4" y1="20" x2="20" y2="20"/><rect x="6" y="12" width="3.2" height="6" rx="1"/><rect x="11.4" y="8" width="3.2" height="10" rx="1"/><rect x="16.8" y="4.5" width="3.2" height="13.5" rx="1"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><line x1="15.8" y1="15.8" x2="20.5" y2="20.5"/>',
    clipboard: '<rect x="5" y="4.5" width="14" height="17" rx="2"/><path d="M9 4.5a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 4.5v1H9z"/><line x1="9" y1="11" x2="15" y2="11"/><line x1="9" y1="15" x2="13.5" y2="15"/>',
    wrench: '<path d="M14.8 6.2a4.6 4.6 0 00-6 6L4 17l3 3 4.8-4.8a4.6 4.6 0 006-6l-2.6 2.6-2.4-.6-.6-2.4z"/>',
    building: '<path d="M4 21V6a2 2 0 012-2h7a2 2 0 012 2v15"/><path d="M15 10h3a2 2 0 012 2v9"/><line x1="2.5" y1="21" x2="21.5" y2="21"/><path d="M8 8h3M8 12h3M8 16h3"/>',
    check: '<polyline points="4.5,12.5 9.5,17.5 19.5,6.5"/>',
    hourglass: '<path d="M7 3h10"/><path d="M7 21h10"/><path d="M7 3v3.2c0 1 .4 1.9 1.1 2.6L12 12l-3.9 3.2A3.6 3.6 0 007 17.8V21"/><path d="M17 3v3.2c0 1-.4 1.9-1.1 2.6L12 12l3.9 3.2c.7.7 1.1 1.6 1.1 2.6V21"/>',
    close: '<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>',
    /* The standard power glyph - the broken ring with the upright
       stroke through the gap. Same grammar as the rest: 24x24,
       stroked in currentColor, no fill. */
    power: '<path d="M7.1 6.6a7.5 7.5 0 109.8 0"/><line x1="12" y1="3" x2="12" y2="11.5"/>',
    chevron: '<polyline points="6,9.5 12,15.5 18,9.5"/>',
    /* Points left in an LTR layout and is flipped by the RTL rules in
       app.css along with the rest of the directional glyphs. */
    back: '<line x1="20" y1="12" x2="5" y2="12"/><polyline points="11,6 5,12 11,18"/>',
    heart: '<path d="M12 20s-7.5-4.4-7.5-9.4A4.1 4.1 0 0112 8.2a4.1 4.1 0 017.5 2.4c0 5-7.5 9.4-7.5 9.4z"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.8a4 4 0 018 0v2.7"/>',
    headset: '<path d="M4.5 14v-2a7.5 7.5 0 0115 0v2"/><rect x="2.8" y="13.5" width="4" height="6" rx="1.6"/><rect x="17.2" y="13.5" width="4" height="6" rx="1.6"/><path d="M19.2 19.5a3.4 3.4 0 01-3.4 2.3H13"/>',
    megaphone: '<path d="M4 10v4a1.6 1.6 0 001.6 1.6H7l3.6 3.2a.8.8 0 001.4-.6V5.8a.8.8 0 00-1.4-.6L7 8.4H5.6A1.6 1.6 0 004 10z"/><path d="M16.5 9a4 4 0 010 6"/><path d="M19 6.5a7.5 7.5 0 010 11"/>',
    phone: '<path d="M7.6 3.5h-3A1.6 1.6 0 003 5.2 16.4 16.4 0 0018.8 21a1.6 1.6 0 001.7-1.6v-3a1.1 1.1 0 00-.95-1.1l-3-.45a1.1 1.1 0 00-1 .4l-1.2 1.4a12.6 12.6 0 01-5.1-5.1l1.4-1.2a1.1 1.1 0 00.4-1l-.45-3a1.1 1.1 0 00-1.1-.95z"/>',
    mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><polyline points="3.6,6.8 12,13 20.4,6.8"/>',
    send: '<path d="M21 3.5L10.8 13.7"/><path d="M21 3.5l-6.6 17.3-3.6-7.1-7.1-3.6z"/>',
    star: '<polygon points="12,3.6 14.4,9 20.2,9.6 15.8,13.5 17.1,19.2 12,16.2 6.9,19.2 8.2,13.5 3.8,9.6 9.6,9"/>',
    minus: '<line x1="5.5" y1="12" x2="18.5" y2="12"/>',
    /* Nobody is allowed to trade. A dash said "not applicable", which is
       not what that state means - it means the desk is shut out of the
       market - so it is a face now, and a face reads before any word on
       the card does. No outline around it: asked for explicitly, "not a
       circle, just the eyes and a sad mouth", and the frame the card
       already draws behind it is the only ring this needs. */
    sad: '<line x1="9" y1="9" x2="9" y2="11.2"/><line x1="15" y1="9" x2="15" y2="11.2"/><path d="M7.8 17c1-2.1 2.4-3.1 4.2-3.1s3.2 1 4.2 3.1"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><line x1="12" y1="2.4" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="21.6"/><line x1="2.4" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="21.6" y2="12"/><line x1="5.2" y1="5.2" x2="7" y2="7"/><line x1="17" y1="17" x2="18.8" y2="18.8"/><line x1="18.8" y1="5.2" x2="17" y2="7"/><line x1="7" y1="17" x2="5.2" y2="18.8"/>',
    moon: '<path d="M20.2 14.3A8.4 8.4 0 0 1 9.7 3.8a8.4 8.4 0 1 0 10.5 10.5z"/>',
    themeAuto: '<circle cx="12" cy="12" r="8.4"/><path d="M12 3.6a8.4 8.4 0 0 1 0 16.8z" fill="currentColor" stroke="none"/>',
    volume: '<path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z"/><path d="M16 9.2a4 4 0 0 1 0 5.6"/><path d="M18.4 6.6a7.5 7.5 0 0 1 0 10.8"/>',
    volumeOff: '<path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z"/><line x1="16.5" y1="9.5" x2="21" y2="14.5"/><line x1="21" y1="9.5" x2="16.5" y2="14.5"/>',
    play: '<path d="M8 5.6 18 12 8 18.4z"/>',
    plus: '<line x1="12" y1="5.5" x2="12" y2="18.5"/><line x1="5.5" y1="12" x2="18.5" y2="12"/>',
    target: '<circle cx="12" cy="12" r="7.2"/><line x1="12" y1="1.8" x2="12" y2="5.2"/><line x1="12" y1="18.8" x2="12" y2="22.2"/><line x1="1.8" y1="12" x2="5.2" y2="12"/><line x1="18.8" y1="12" x2="22.2" y2="12"/><circle cx="12" cy="12" r="1.6"/>',
    download: '<path d="M12 3.5v11"/><polyline points="7.5,10 12,14.5 16.5,10"/><path d="M4.5 17.5v1.5a2 2 0 002 2h11a2 2 0 002-2v-1.5"/>',
    box: '<polygon points="12,3 20.5,7.5 12,12 3.5,7.5"/><polyline points="3.5,7.5 3.5,16.5 12,21 20.5,16.5 20.5,7.5"/><line x1="12" y1="12" x2="12" y2="21"/>',
  };
  /* width/height are geometry attributes, not CSS, so every rule in the
     stylesheet still beats them no matter how it is written or where it
     sits in the cascade -- .btn > svg keeps its 16px, .nav button svg
     its 20px. What they give is a floor.

     Without one an icon dropped somewhere the stylesheet does not name
     has no intrinsic size, and the browser falls back to the default
     300x150 replaced-element box. That is not a subtle mis-layout: it
     is a tick the size of a card, which is what "Update: [check] up to
     date" on the About page had become. Sizing to 1em means a stray
     icon matches the text it sits in instead. */
  /* aria-hidden on every one of them, always.

     An icon in this interface is either sitting beside its own label,
     in which case a screen reader announcing it says the name twice,
     or it is alone inside a control, in which case the NAME BELONGS
     TO THE CONTROL and not to the glyph - a button whose only content
     is an <svg> needs an aria-label on the button, and the moment it
     has one the svg underneath is decoration. There is no third case
     here, so there is no reason for any caller to decide. focusable
     is pinned to false because IE-era SVG is still focusable in some
     engines and a tab stop on a decorative glyph is a tab stop that
     announces nothing. */
  return `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${p[name] || ""}</svg>`;
}

function $(id) { return document.getElementById(id); }
function leaveDesk(msg) {
  if (S._leaving) return;
  S._leaving = true;
  try {
    if (S.live) {
      try { S.live.close(); } catch { /* */ }
      S.live = null;
    }
    if (S._poll) { clearInterval(S._poll); S._poll = null; }
    stopEngineWatch();
    S._engineUp = undefined;
    S._engineSince = 0;
    S._engineSeenAt = 0;
    if (S._termPoll) { clearInterval(S._termPoll); S._termPoll = null; }
    if (S._syncTimer) { clearTimeout(S._syncTimer); S._syncTimer = null; }
    if (S._prefTimer) { clearTimeout(S._prefTimer); S._prefTimer = null; }
    if (S._paintTimer) { clearTimeout(S._paintTimer); S._paintTimer = null; }
    S._refreshing = false;
    S._refreshAgain = false;
    S._refreshWait = null;
    S._hardRefreshing = false;
    S.mountedView = null; S.mountedKey = null;
    API.setToken("");
    S.user = null;
    S.snap = null;
    S.notes = [];
    const desk = $("desk");
    const auth = $("auth");
    if (desk) {
      desk.classList.add("hidden");
      desk.classList.remove("menu-open");
    }
    if (auth) auth.classList.remove("hidden");
    setMenu(false);
    setShell("auth");
    document.body.classList.remove("menu-open", "modal-open");
    const scrim = $("nav-scrim");
    if (scrim) scrim.hidden = true;
    const stack = $("notify-stack");
    if (stack) { stack.hidden = true; stack.innerHTML = ""; }
    const veil = $("pay-veil");
    if (veil) { veil.classList.add("hidden"); veil.innerHTML = ""; }
    const reload = $("desk-reload");
    if (reload) reload.classList.add("hidden");
    const modal = $("desk-modal");
    if (modal) { modal.hidden = true; modal.classList.remove("open"); modal.innerHTML = ""; }
    paintGate();
    const err = $("gate-err");
    if (err) err.textContent = msg || "";
  } finally {
    setTimeout(() => { S._leaving = false; }, 80);
  }
}
async function logout() {
  try { await API.post("/api/auth/logout", {}); } catch { /* */ }
  leaveDesk(I18N.t("auth.signed_out"));
}
window.AURION_onAuthLost = () => {
  if (S._leaving) return;
  if ($("desk") && !$("desk").classList.contains("hidden")) {
    leaveDesk(I18N.t("auth.session_boot"));
  }
};
/**
 * Where a floating layer has to live right now.
 *
 * While an element is fullscreen the browser paints that element's subtree
 * and nothing else, so a modal parented to <body> is simply not on screen -
 * which is how deleting a drawing from a fullscreen chart turned into
 * "nothing happens until you leave fullscreen". Anything that floats asks
 * for its host instead of assuming <body>.
 */
function overlayHost() {
  const fs = document.fullscreenElement;
  if (fs && fs !== document.documentElement && fs !== document.body) return fs;
  return document.body;
}

/**
 * Dismiss one notification, on a mouse or a finger, by swipe or by button.
 *
 * Pointer events rather than touch events, so this is one implementation
 * for both: a mouse drag across a toast dismisses it exactly as a thumb
 * does, which is what "whether mobile or computer" asks for.
 *
 * Four things here are not obvious and each one was a way to get stuck:
 *
 *   - the threshold is a fraction of the card's own width, not a fixed
 *     88px. A notification is 380px on a desk and can be a third of that
 *     on a narrow phone, where 88px is most of the card.
 *   - a fast flick counts even if it is short. Requiring the full distance
 *     makes a deliberate, slow drag the only way to dismiss, which is the
 *     opposite of what a flick is for.
 *   - pointercancel is handled. The browser takes the pointer away when it
 *     decides the gesture is a scroll, and without this the card stays
 *     where the finger left it: half off-screen, half transparent, for
 *     ever.
 *   - a drag that starts on a button is not a swipe. The close button and
 *     the "open chart" button live inside the card, and capturing their
 *     pointer would mean they could never be clicked.
 */
function bindDismiss(el, onGone) {
  if (!el || el._dismissBound) return;
  el._dismissBound = true;

  const finish = () => {
    if (el._gone) return;
    el._gone = true;
    // A card thrown away by hand must not be waited on any more, or its
    // own five-second timer fires into a detached element.
    if (el._life) el._life.stop();
    if (typeof onGone === "function") onGone(el);
    else el.remove();
    /* The container ships hidden and has to go back to hidden when it
       empties, or it sits on the corner of the screen as an invisible
       box that still eats pointer events over whatever is under it. */
    const stack = $("notify-stack");
    if (stack && stack.children.length === 0) stack.hidden = true;
  };

  /* Slide the card out the way it was thrown before removing it, so the
     list closing up reads as a consequence of the gesture. */
  const fling = (dir) => {
    el.classList.add("n-out");
    el.style.transform = `translateX(${dir * Math.max(240, el.offsetWidth)}px)`;
    el.style.opacity = "0";
    const done = () => finish();
    el.addEventListener("transitionend", done, { once: true });
    // A card in a hidden tab gets no transitionend, so it would never leave.
    setTimeout(done, 320);
  };

  const reset = () => {
    el.classList.remove("swiping");
    el.style.transform = "";
    el.style.opacity = "";
  };

  let id = null, x0 = 0, t0 = 0, dx = 0;

  el.addEventListener("pointerdown", (e) => {
    if (el._gone) return;
    if (e.button !== undefined && e.button !== 0) return;
    // Let the controls inside the card have their own clicks.
    if (e.target.closest("button, a, input, select, textarea")) return;
    id = e.pointerId; x0 = e.clientX; t0 = Date.now(); dx = 0;
    el.classList.add("swiping");
    try { el.setPointerCapture(id); } catch { /* synthetic pointer */ }
  });

  el.addEventListener("pointermove", (e) => {
    if (id === null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    el.style.transform = `translateX(${dx}px)`;
    el.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / (el.offsetWidth || 320)));
  });

  const release = (e) => {
    if (id === null || (e && e.pointerId !== id)) return;
    try { el.releasePointerCapture(id); } catch { /* already gone */ }
    id = null;
    const width = el.offsetWidth || 320;
    const far = Math.abs(dx) > Math.max(56, width * 0.3);
    const fast = Math.abs(dx) > 28 && Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.45;
    if (far || fast) fling(dx < 0 ? -1 : 1);
    else reset();
    dx = 0;
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", () => { id = null; dx = 0; reset(); });

  const x = el.querySelector("[data-nx]");
  if (x) x.onclick = (e) => { e.stopPropagation(); finish(); };
  el._dismiss = finish;
}

/**
 * Every notification leaves by itself after five seconds -- unless it is
 * being read.
 *
 * Asked for plainly: notifications should go on their own, but one the
 * trader is hovering, holding the mouse down on, or keeping a finger on
 * must stay, and start its five seconds again when it is let go.
 *
 * The three lifetimes before this were 3.2s for a status message, 12s for
 * a trade and 20s for a signal, and none of them paused for anything. A
 * signal card with an entry price on it could not be read on a phone
 * without racing it, and a long one could not be read at all.
 *
 * Details that are not decoration:
 *
 *   - hover, press and focus are tracked separately. A finger that lands
 *     fires pointerdown and pointerenter both, and a mouse that leaves
 *     while the button is down fires pointerleave without pointerup; one
 *     flag would be cleared by whichever event arrived last and the card
 *     would vanish under the hand.
 *   - focus counts as held. Tabbing to the close button and then being
 *     interrupted should not lose the card out from under the keyboard.
 *   - the clock restarts from the beginning on release rather than
 *     resuming whatever was left, which is what "when it is let go, five
 *     seconds later" asks for and is also the only version that is
 *     predictable to a reader.
 *   - a pointer the browser takes away mid-gesture (a scroll begins, the
 *     app is switched) still releases, through pointercancel and
 *     touchcancel. Without those the card is held for ever by a finger
 *     that is no longer there.
 */
const NOTIFY_LIFE_MS = 5000;

function autoDismiss(el, ms, onExpire) {
  if (!el || el._life) return el;
  const life = Number(ms) > 0 ? Number(ms) : NOTIFY_LIFE_MS;
  const held = { hover: false, press: false, focus: false };
  let timer = null;

  const stop = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const leave = () => {
    timer = null;
    if (el._gone) return;
    /* Running out of time is not the same as being dismissed, and a card
       whose source needs to know the difference passes its own action. */
    if (typeof onExpire === "function") { onExpire(el); }
    else if (typeof el._dismiss === "function") { el._dismiss(); return; }
    else el.remove();
    const stack = $("notify-stack");
    if (stack && stack.children.length === 0) stack.hidden = true;
  };
  const arm = () => {
    stop();
    if (el._gone) return;
    const busy = held.hover || held.press || held.focus;
    el.classList.toggle("n-held", busy);
    if (!busy) timer = setTimeout(leave, life);
  };
  const set = (key, value) => { held[key] = value; arm(); };
  const up = () => set("press", false);

  el.addEventListener("pointerenter", () => set("hover", true));
  el.addEventListener("pointerleave", () => { held.press = false; set("hover", false); });
  el.addEventListener("pointerdown", () => set("press", true));
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  /* Touch as well as pointer: a WebView that does not implement pointer
     events at all still has to honour a finger held on the card. */
  el.addEventListener("touchstart", () => set("press", true), { passive: true });
  el.addEventListener("touchend", up);
  el.addEventListener("touchcancel", up);
  el.addEventListener("focusin", () => set("focus", true));
  el.addEventListener("focusout", () => set("focus", false));

  el._life = { arm, stop, held, ms: life };
  arm();
  return el;
}

/* Ordinary notifications arrive in bursts - saving a form can raise three
   in a row - and three chimes on top of each other is a noise, not a
   notification. One sound per window, the rest are seen and not heard. */
let _lastNoticeSound = 0;
function noticeSound() {
  const now = Date.now();
  if (now - _lastNoticeSound < 900) return;
  _lastNoticeSound = now;
  const p = notifyPrefs();
  playSound(p.notice, p.volume, "notice");
}

/**
 * What the engine refused, in the reader's own language.
 *
 * The engine answers a refusal with an English sentence - "no bars in
 * that period", "kill switch armed" - and the desk printed it exactly
 * as it arrived, which on a Persian desk is a line of English in the
 * middle of a Persian card. That is most of what "English is still
 * showing in the backtest" was about.
 *
 * The sentence is not removed from the engine: it is what goes into
 * the journal, into an exported result and into a bug report, and it
 * has to stay the same whoever is reading the screen. What travels
 * beside it now is a stable `code`, and the parts of the sentence
 * that are facts rather than words travel as `args` - a symbol, a
 * timeframe, the two dates the terminal actually holds.
 *
 * Unknown codes and bare strings fall through to whatever the engine
 * said. A refusal nobody has translated yet is still a refusal the
 * trader needs to see, and swallowing it for a tidy "Request failed"
 * would be worse than the English.
 */
function errText(r, fallbackKey) {
  const o = r && typeof r === "object" ? r : {};
  const raw = String(o.error || o.detail || o.message || (typeof r === "string" ? r : "") || "").trim();
  const code = String(o.code || "").trim();
  /* The code first, then the message itself read as a code: several
     engine paths have always answered with a bare token ("engine_offline",
     "premium_required") and those are worth translating too. */
  for (const key of [code, raw]) {
    if (key && /^[a-z0-9_]+$/.test(key) && I18N.has("engerr." + key)) {
      return I18N.t("engerr." + key, o.args || {});
    }
  }
  if (raw) return raw;
  return I18N.t(fallbackKey || "errors.generic");
}

/**
 * The ordinary notification: a short message in the corner.
 *
 * It now has a close button and can be swiped away, because it used to do
 * neither - it sat there for 3.2 seconds whatever you did, and on a phone
 * it covered the controls underneath for all of them. It also makes a
 * sound, which it did not before.
 *
 * `opts.silent` exists for the places where a sound would be absurd: the
 * sound settings panel itself, which raises a toast to confirm the sound
 * you just picked.
 */
function toast(msg, opts) {
  const wrap = $("toasts");
  if (!wrap) return;
  opts = opts || {};
  const host = overlayHost();
  if (wrap.parentElement !== host) host.appendChild(wrap);
  while (wrap.children.length >= 2) wrap.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<span class="toast-msg"></span>` +
    `<button type="button" class="n-x" data-nx="toast"
             aria-label="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>`;
  // textContent, not innerHTML: a toast often carries a server message.
  el.querySelector(".toast-msg").textContent = msg;
  wrap.appendChild(el);
  bindDismiss(el);
  autoDismiss(el);
  if (!opts.silent) noticeSound();
  return el;
}

/* ===================================================================
 * The bell, and the panel behind it.
 *
 * Asked for in these words: "add an icon to the header with a bell
 * so the notifications can be seen there, in case the user could not
 * see them; the panel should come over the menu panel, be a bit
 * bigger so it reads properly, have a cross to close it, and work
 * responsively on mobile."
 *
 * The cards on screen expire after five seconds - deliberately, they
 * carry prices that go stale - which until now meant a trader who was
 * looking at a chart simply never learned a signal had fired. Every
 * announcement is therefore also written here, and the bell is where
 * it is read back.
 * =================================================================== */

/** How many announcements are kept. Enough for a session, not a log. */
const NOTIF_LOG_MAX = 60;

/**
 * Remember one announcement.
 *
 * Called by every path that puts a card on screen, so the panel is a
 * record of what the desk said rather than a second thing that has to
 * be kept in step by hand.
 */
function logNotice(note) {
  if (!note || !note.title) return null;
  const list = S.notifLog || (S.notifLog = []);
  const entry = {
    id: String(note.id || `n-${Date.now()}-${list.length}`),
    kind: String(note.kind || "info"),
    title: String(note.title || ""),
    body: String(note.body || ""),
    extra: String(note.extra || ""),
    symbol: String(note.symbol || ""),
    timeframe: String(note.timeframe || ""),
    sig: note.sig && typeof note.sig === "object" ? note.sig : null,
    at: Number(note.at) || Date.now(),
  };
  /* The same announcement arriving twice - a poll re-reading a note it
     has already shown - is one line, not two. */
  if (list.some((n) => n.id === entry.id)) return null;
  list.unshift(entry);
  if (list.length > NOTIF_LOG_MAX) list.length = NOTIF_LOG_MAX;
  paintBell();
  /* Not while rows are leaving: a re-render mid-sweep would put the
     rows back on screen with their animation reset. The arrival is on
     the list either way and appears when the sweep finishes. */
  if (S._notifOpen && !S._notifSweeping) renderNotifPanel();
  return entry;
}

/** The dot on the bell: something has arrived and not been read. */
function paintBell() {
  const dot = $("bell-dot");
  if (!dot) return;
  const unread = (S.notifLog || []).some((n) => !n.read);
  dot.hidden = !unread;
}

function notifTime(ms) {
  try {
    return new Date(Number(ms) || Date.now())
      .toLocaleTimeString(I18N.lang === "fa" ? "fa-IR" : I18N.lang === "ar" ? "ar" : "en-GB",
        { hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

function renderNotifPanel() {
  const host = $("notif-panel");
  if (!host) return;
  const where = overlayHost();
  if (host.parentElement !== where) where.appendChild(host);
  const scrim = $("notif-scrim");
  if (scrim && scrim.parentElement !== where) where.appendChild(scrim);
  const list = S.notifLog || [];
  host.innerHTML =
    `<header class="notif-head">
       <h3 id="notif-title">${esc(I18N.t("notify.bell"))}</h3>
       <div class="notif-head-acts">
         ${list.length
           ? `<button type="button" class="btn tiny ghost notif-clear" id="notif-clear"
                      title="${esc(I18N.t("notify.clear"))}">${esc(I18N.t("notify.clear"))}</button>`
           : ""}
         <button type="button" class="icon-btn notif-x" id="notif-close"
                 aria-label="${esc(I18N.t("common.close"))}"
                 title="${esc(I18N.t("common.close"))}">${icon("close")}</button>
       </div>
     </header>
     <div class="notif-list" id="notif-list">${
       list.length
         ? list.map((n) => `<article class="notif-row is-${esc(n.kind)}" data-nrid="${esc(n.id)}">
             <span class="notif-when mono">${esc(notifTime(n.at))}</span>
             <span class="notif-body">
               <b>${esc(n.title)}</b>
               ${n.body ? `<span class="sub">${esc(n.body)}</span>` : ""}
               ${n.extra ? `<span class="sub dim">${esc(n.extra)}</span>` : ""}
               ${n.symbol && n.kind === "signal"
                 ? `<button type="button" class="btn tiny notif-go"
                            data-nsym="${esc(n.symbol)}" data-ntf="${esc(n.timeframe)}"
                            data-nrid="${esc(n.id)}">${esc(I18N.t("signal.open_ea_chart"))}</button>`
                 : ""}
             </span>
             <button type="button" class="icon-btn notif-drop" data-nrid="${esc(n.id)}"
                     aria-label="${esc(I18N.t("notify.dismiss"))}"
                     title="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>
           </article>`).join("")
         : `<p class="sub notif-empty">${esc(I18N.t("notify.empty"))}</p>`
     }</div>`;
}

/* ---- clearing, and being seen to clear ------------------------------
 *
 * Asked for: "put a clear option in the notifications section too, and
 * let the notifications be cleared with an animation."
 *
 * The animation is not decoration here. The panel is a list of things
 * that already happened, and a list that empties instantly leaves a
 * trader unsure whether they cleared it or whether it was always empty -
 * especially on the clear-all, which destroys a whole session's record
 * in one click. Watching the rows leave is the receipt. */

/** How long one row takes to go. */
const NOTIF_SWEEP_MS = 220;
/** Stagger between rows on a clear-all, so it reads as a sweep. */
const NOTIF_SWEEP_STEP_MS = 40;
/** Past this many rows the stagger stops growing - see clearNotifLog. */
const NOTIF_SWEEP_ROWS = 12;

/** Somebody who asked the operating system for less movement gets none. */
function reducedMotion() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  catch { return false; }
}

/** Drop one notification, after letting it leave. */
function dropNotice(id) {
  const list = S.notifLog || [];
  const at = list.findIndex((n) => String(n.id) === String(id));
  if (at < 0) return;
  const finish = () => {
    const i = (S.notifLog || []).findIndex((n) => String(n.id) === String(id));
    if (i >= 0) S.notifLog.splice(i, 1);
    S._notifSweeping = false;
    paintBell();
    if (S._notifOpen) renderNotifPanel();
  };
  const row = notifRow(id);
  if (!row || reducedMotion()) { finish(); return; }
  /* The height is frozen before the class goes on, because a row
     collapsing from `auto` does not animate - the browser has no start
     value to animate from. */
  row.style.blockSize = `${row.offsetHeight}px`;
  S._notifSweeping = true;
  requestAnimationFrame(() => row.classList.add("is-going"));
  setTimeout(finish, NOTIF_SWEEP_MS + 40);
}

/** Clear the lot, one row after another. */
function clearNotifLog() {
  const list = S.notifLog || [];
  if (!list.length) return;
  const host = $("notif-list");
  const rows = host ? Array.from(host.querySelectorAll(".notif-row")) : [];
  const finish = () => {
    S.notifLog = [];
    S._notifSweeping = false;
    paintBell();
    if (S._notifOpen) renderNotifPanel();
    toast(I18N.t("notify.cleared"), { silent: true });
  };
  if (!rows.length || reducedMotion()) { finish(); return; }
  S._notifSweeping = true;
  rows.forEach((row, i) => {
    row.style.blockSize = `${row.offsetHeight}px`;
    /* The stagger is capped: with sixty rows an un-capped one would take
       nearly three seconds, and a clear that takes three seconds is a
       broken button, not a flourish. */
    const step = Math.min(i, NOTIF_SWEEP_ROWS) * NOTIF_SWEEP_STEP_MS;
    row.style.setProperty("--sweep-delay", `${step}ms`);
  });
  requestAnimationFrame(() => rows.forEach((row) => row.classList.add("is-going")));
  const last = Math.min(rows.length - 1, NOTIF_SWEEP_ROWS) * NOTIF_SWEEP_STEP_MS;
  setTimeout(finish, NOTIF_SWEEP_MS + last + 40);
}

/** The row for one id, found by reading the attribute rather than
    building a selector from it - note ids come from the engine, and
    CSS.escape is not available in every runtime the desk runs in. */
function notifRow(id) {
  const host = $("notif-list");
  if (!host) return null;
  const wanted = String(id);
  return Array.from(host.querySelectorAll(".notif-row"))
    .find((el) => el.getAttribute("data-nrid") === wanted) || null;
}

/**
 * Open or close the panel.
 *
 * Opening it marks everything read, because that is what reading it
 * is. The dot comes back with the next announcement.
 */
function toggleNotifPanel(force) {
  const host = $("notif-panel");
  const scrim = $("notif-scrim");
  const btn = $("btn-bell");
  if (!host) return;
  const open = force === undefined ? !S._notifOpen : Boolean(force);
  S._notifOpen = open;
  if (open) {
    renderNotifPanel();
    for (const n of S.notifLog || []) n.read = true;
    paintBell();
  }
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");

  /* A pending close is cancelled by a re-open, otherwise its timer
     fires later and hides a panel the trader has just asked for. */
  if (S._notifHideT) { clearTimeout(S._notifHideT); S._notifHideT = null; }

  if (open) {
    host.classList.remove("is-closing");
    if (scrim) scrim.classList.remove("is-closing");
    host.hidden = false;
    if (scrim) scrim.hidden = false;
    host.classList.add("open");
    return;
  }

  /* Closing is not instant any more: the panel plays its way out -
     scaled back towards the bell on a desktop, slid down off the
     bottom edge on a phone - and only then goes to hidden, because
     display:none cannot be animated out of.

     Hidden on BOTH animationend and a timer. The event is the
     accurate one, but it never arrives when the animation was
     suppressed (reduced motion, a background tab, a browser that
     disagrees), and a notification panel stuck open over the desk
     is a far worse failure than one that closes a frame early. */
  host.classList.remove("open");
  host.classList.add("is-closing");
  if (scrim) scrim.classList.add("is-closing");

  const finish = () => {
    if (S._notifOpen) return;           // re-opened while we waited
    if (S._notifHideT) { clearTimeout(S._notifHideT); S._notifHideT = null; }
    host.classList.remove("is-closing");
    host.hidden = true;
    if (scrim) { scrim.classList.remove("is-closing"); scrim.hidden = true; }
  };
  host.addEventListener("animationend", finish, { once: true });
  S._notifHideT = setTimeout(finish, 260);
}

function bindNotifPanel() {
  if (S._notifBound) return;
  S._notifBound = true;
  const btn = $("btn-bell");
  if (btn) {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleNotifPanel();
    };
  }
  const scrim = $("notif-scrim");
  if (scrim) scrim.onclick = () => toggleNotifPanel(false);
  const host = $("notif-panel");
  if (host) {
    host.addEventListener("click", (e) => {
      if (e.target.closest("#notif-close")) {
        e.preventDefault();
        toggleNotifPanel(false);
        return;
      }
      if (e.target.closest("#notif-clear")) {
        e.preventDefault();
        clearNotifLog();
        return;
      }
      const drop = e.target.closest(".notif-drop");
      if (drop) {
        e.preventDefault();
        dropNotice(drop.dataset.nrid);
        return;
      }
      const go = e.target.closest(".notif-go");
      if (!go) return;
      e.preventDefault();
      const entry = (S.notifLog || []).find((n) => n.id === go.dataset.nrid);
      toggleNotifPanel(false);
      openSignalChart(go.dataset.nsym, go.dataset.ntf, entry && entry.sig);
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && S._notifOpen) toggleNotifPanel(false);
  });
  paintBell();
}

function modalOpen() {
  const host = $("desk-modal");
  return Boolean(host && !host.hidden);
}
function askConfirm(opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    closeAllDropdowns();
    let host = $("desk-modal");
    if (!host) {
      host = document.createElement("div");
      host.id = "desk-modal";
      host.className = "modal";
      host.hidden = true;
    }
    const where = overlayHost();
    if (host.parentElement !== where) where.appendChild(host);
    const danger = Boolean(opts.danger);
    host.innerHTML = `<div class="modal-card${danger ? " is-danger" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <h3 id="modal-title">${esc(opts.title || I18N.t("common.ok"))}</h3>
      <p class="modal-body">${esc(opts.body || "")}</p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="modal-no">${esc(opts.cancel || I18N.t("common.cancel"))}</button>
        <button type="button" class="btn${danger ? " danger" : ""}" id="modal-yes">${esc(opts.ok || I18N.t("common.ok"))}</button>
      </div>
    </div>`;
    host.hidden = false;
    host.classList.add("open");
    document.body.classList.add("modal-open");
    const finish = (val) => {
      if (host._done) return;
      host._done = true;
      host.hidden = true;
      host.classList.remove("open");
      document.body.classList.remove("modal-open");
      host.innerHTML = "";
      document.removeEventListener("keydown", onKey, true);
      resolve(Boolean(val));
    };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };
    document.addEventListener("keydown", onKey, true);
    host.onclick = (e) => { if (e.target === host) finish(false); };
    const no = $("modal-no");
    const yes = $("modal-yes");
    if (no) no.onclick = () => finish(false);
    if (yes) yes.onclick = () => finish(true);
    host._done = false;
    setTimeout(() => yes && yes.focus(), 20);
  });
}
/**
 * Ask for one exact price.
 *
 * The chart can only ever offer the price under the finger, and on a
 * phone that is a dozen points wide. Dragging a stop is the quick
 * gesture and stays exactly as it was; this is the one that lands on
 * the number the trader actually meant. Same modal shell as
 * askConfirm, so it dismisses, traps Escape and stacks identically.
 *
 * Resolves to a positive number, or null if it was dismissed - null
 * meaning "leave the level alone", which is not the same as 0.
 */
function askPrice(opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    closeAllDropdowns();
    let host = $("desk-modal");
    if (!host) {
      host = document.createElement("div");
      host.id = "desk-modal";
      host.className = "modal";
      host.hidden = true;
    }
    const where = overlayHost();
    if (host.parentElement !== where) where.appendChild(host);
    const start = Number(opts.value || 0);
    host.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <h3 id="modal-title">${esc(opts.title || "")}</h3>
      ${opts.body ? `<p class="modal-body">${esc(opts.body)}</p>` : ""}
      <input id="modal-price" class="ctrl" type="number" inputmode="decimal"
             step="${esc(String(opts.step || priceStep(opts.symbol, start)))}"
             aria-label="${esc(opts.title || "")}"
             value="${esc(priceField(start, opts.symbol))}" />
      <p class="sub" id="modal-price-msg"></p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="modal-no">${esc(I18N.t("common.cancel"))}</button>
        <button type="button" class="btn" id="modal-yes">${esc(I18N.t("common.ok"))}</button>
      </div>
    </div>`;
    host.hidden = false;
    host.classList.add("open");
    document.body.classList.add("modal-open");
    const finish = (val) => {
      if (host._done) return;
      host._done = true;
      host.hidden = true;
      host.classList.remove("open");
      document.body.classList.remove("modal-open");
      host.innerHTML = "";
      document.removeEventListener("keydown", onKey, true);
      resolve(val);
    };
    const field = () => $("modal-price");
    const accept = () => {
      const raw = field() ? field().value : "";
      const n = Number(raw);
      /* An empty box clears the level - that is a real answer, and the
         only way back out of a stop without dragging it off the chart. */
      if (String(raw).trim() === "") return finish(0);
      if (!Number.isFinite(n) || n <= 0) {
        const m = $("modal-price-msg");
        if (m) m.textContent = I18N.t("exec.bad_price");
        return;
      }
      finish(n);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); accept(); }
    };
    document.addEventListener("keydown", onKey, true);
    host.onclick = (e) => { if (e.target === host) finish(null); };
    const no = $("modal-no"); if (no) no.onclick = () => finish(null);
    const yes = $("modal-yes"); if (yes) yes.onclick = accept;
    host._done = false;
    setTimeout(() => { const el = field(); if (el) { el.focus(); el.select(); } }, 20);
  });
}

/**
 * The trader tapped a stop or a target on the chart.
 *
 * Writes straight into the ticket the chart is already bound to, so the
 * typed price and the dragged one end up in exactly the same place and
 * there is no second source of truth to keep in step.
 */
async function onChartLevelEdit(kind, current) {
  const which = kind === "sl" ? "exec.sl" : "exec.tp";
  /* The instrument the ticket is on, so the dialog offers the same
     decimals and the same arrow-key step as the field it writes into.
     Without it a four-decimal pair was typed into a two-decimal box
     and the last two digits were dropped on the way back. */
  const sym = (S.chartFocus && S.chartFocus.symbol) || S.symbol;
  const got = await askPrice({
    title: I18N.t(which),
    body: I18N.t("exec.exact_price"),
    value: current,
    symbol: sym,
  });
  if (got === null) return;
  const el = $(kind === "sl" ? "ct-sl" : "ct-tp");
  if (el) {
    el.value = priceField(got, sym);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  rememberTicket();
  syncChartPending();
}

/**
 * Which build of the desk is actually running.
 *
 * Every asset is cache-busted with a ?v= token, so when a change does not
 * appear there are three candidates - the browser kept the old file, a
 * service worker served it, or the desk being looked at is an installed
 * copy that git never touched - and no way to tell them apart by looking.
 * Printing the token the running app.js was loaded with settles it in one
 * glance: if this does not match the token in index.html, the page is old.
 */
/**
 * How many decimals a price is written with on this desk.
 *
 * It was a flat two on every instrument. That came from a real
 * complaint - the manual ticket was showing the broker's five, and
 * 1.08451 next to 1.08415 is the same shape at a glance - and two was
 * chosen over per-instrument digits at the time.
 *
 * Two turned out to be right for half the book and wrong for the
 * other half, which is what was reported next: an instrument whose
 * prices move in a narrow band needs more decimals, because a whole
 * session of EURUSD can live inside one hundredth and every price on
 * the desk then prints the same 1.08 - the stop, the target, the
 * entry, the axis, all identical and all useless. Gold at 2338 and an
 * index at 39210 have the opposite problem and keep two.
 *
 * So the count is per instrument now, between PRICE_DP_MIN and
 * PRICE_DP_MAX - two and four. Four and not five: the fifth digit is
 * the one that made the numbers unreadable in the first place, and
 * four is the pip and its tenth, which is as fine as a price is read.
 *
 * Where it comes from, best source first:
 *
 *   1. the broker's own digit count for that symbol, out of the
 *      snapshot's specs, clamped into that range - EURUSD's 5 becomes
 *      4, USDJPY's 3 stays 3, gold's 2 stays 2, an index's 1 is
 *      lifted to 2;
 *   2. failing that, the size of the price itself, on the ladder in
 *      CandleChart.dpForPrice - so an instrument the desk has never
 *      heard of, or one quoted before the first snapshot lands, is
 *      still written sensibly.
 *
 * The ladder lives in charts.js and is read from there rather than
 * restated, because a desk where the chart and the ticket disagree
 * about a price is worse than either of them being wrong alone.
 */
const PRICE_DP = 2;
const PRICE_DP_MIN = 2;
const PRICE_DP_MAX = 4;

/** The ladder, from the chart engine, with a local copy if it is absent. */
function dpForPrice(p) {
  if (typeof CandleChart !== "undefined" && typeof CandleChart.dpForPrice === "function") {
    return CandleChart.dpForPrice(p);
  }
  const n = Math.abs(Number(p));
  if (!Number.isFinite(n) || n <= 0) return PRICE_DP;
  if (n >= 100) return 2;
  if (n >= 10) return 3;
  return 4;
}

const clampDp = (d) => Math.min(PRICE_DP_MAX, Math.max(PRICE_DP_MIN, Math.round(Number(d))));

/**
 * How many decimals this instrument's price really HAS.
 *
 * Not the same question as priceDp, and the difference is the fault
 * this exists for. priceDp answers "how should a price be written so a
 * column of them can be read", and the answer is capped at four
 * because the fifth digit of a five-digit quote is noise to the eye.
 * That cap is right for reading and catastrophic for a number that is
 * about to become an order.
 *
 * Reported: "on the symbols with smaller prices - the ones trading at
 * a dollar and something - AURION rounds the numbers, and the trade
 * opens and closes straight away. Entry 1.0900, stop 1.0936, and the
 * robot keeps making it entry 1.0900, stop 1.0900."
 *
 * Two separate roundings did that, and both came through the display
 * ladder:
 *
 *   * the four-decimal ceiling silently dropped the broker's fifth
 *     digit from every value written back into a ticket field;
 *   * and when neither the broker's specification nor a sample price
 *     was available - the ticket is drawn before the first snapshot
 *     arrives - priceDp falls back to a flat TWO. That two reached the
 *     `step` attribute of the entry, stop and target fields, where
 *     0.01 is a grid: one press of an arrow key or of the on-screen
 *     plus/minus snapped 1.0936 to 1.09, which is the entry price. A
 *     stop equal to the entry is a trade that closes the moment it
 *     opens.
 *
 * So anything that MOVES MONEY asks this instead: the broker's own
 * digit count, floored at two and with no ceiling at all, and the
 * display ladder only as a last resort. A price on its way to the
 * engine is never rounded for the convenience of the eye.
 */
function tradeDp(symbol, sample) {
  const spec = typeof specFor === "function" ? specFor(symbol) : null;
  const d = spec && Number(spec.digits);
  if (Number.isFinite(d) && d > 0) return Math.min(10, Math.max(PRICE_DP_MIN, Math.round(d)));
  return dpForPrice(sample);
}

/** True when the broker has actually told us this symbol's precision. */
function knowsDigits(symbol) {
  const spec = typeof specFor === "function" ? specFor(symbol) : null;
  const d = spec && Number(spec.digits);
  return Number.isFinite(d) && d > 0;
}

/**
 * The decimal count for one symbol.
 *
 * `sample` is any price of that instrument, used only when the broker
 * has told us nothing about it. Passing neither gives the old flat
 * two, which is what every caller that has no symbol to hand wants.
 */
function priceDp(symbol, sample) {
  const spec = typeof specFor === "function" ? specFor(symbol) : null;
  const d = spec && Number(spec.digits);
  if (Number.isFinite(d) && d > 0) return clampDp(d);
  return dpForPrice(sample);
}

/**
 * A price, written the desk's way.
 *
 * The symbol is optional and every caller that can name one should:
 * without it the price can only be judged by its own size, which is
 * right nearly always and guesses on the boundary.
 *
 * Fixed decimals, not "up to". A column of prices where one row reads
 * 1.09 and the next 1.0865 cannot be scanned - the digits do not line
 * up and the shorter one looks like a different instrument. So the
 * minimum and the maximum are the same number.
 */
function price(n, symbol) {
  const d = priceDp(symbol, n);
  return fmt(n, d, d);
}

/* The same precision as a step for a <number> field, derived rather
   than written out twice: "0.01" for 2, "0.0001" for 4. A field that
   steps finer than it displays snaps the arrow keys to digits it then
   hides, and the trader watches the value refuse to change. */
const stepFor = (d) => (1 / Math.pow(10, d)).toFixed(d);
const PRICE_STEP = stepFor(PRICE_DP);

/**
 * The step for one symbol's price fields.
 *
 * "any" is a real answer and the important one. Until the broker has
 * named this symbol's precision and a price has been seen, we do not
 * know what one tick is - and a `step` is a GRID, not a hint: the
 * browser snaps the arrow keys and the on-screen plus/minus onto it.
 * Guessing 0.01 there is what turned a 1.0936 stop into 1.0900 on the
 * first nudge. An unknown grid must be no grid.
 *
 * Note it is tradeDp, not priceDp: this field's value is sent, so it
 * steps by the broker's real tick even when the desk DISPLAYS fewer
 * digits elsewhere.
 */
function priceStep(symbol, sample) {
  const seen = Number(sample);
  if (!knowsDigits(symbol) && !(Number.isFinite(seen) && seen > 0)) return "any";
  return stepFor(tradeDp(symbol, sample));
}

/**
 * A price on its way INTO an input, as a plain machine-readable number.
 *
 * Not price(): that one is for reading and goes through toLocaleString,
 * which in Persian returns Eastern Arabic digits and in several locales
 * a thousands separator - and <input type="number"> rejects both,
 * silently, leaving the field empty. Same decimals, no grouping, no
 * localisation.
 */
function priceField(v, symbol) {
  const n = Number(v);
  if (!(n > 0)) return "";
  /* tradeDp, not priceDp. What goes into this box comes back out as an
     order, so it is written at the broker's own precision - the
     display ceiling of four was silently dropping the fifth digit of
     every five-digit quote on its way through here, and the same
     count is what the field's step is built from, so the two cannot
     disagree. */
  return n.toFixed(tradeDp(symbol, n));
}

/**
 * `min` pins the number of decimals instead of only capping it, which
 * is what a column of prices needs. Left out everywhere else, so a
 * count of 3 is still "3" and not "3.00".
 */
function fmt(n, d = 2, min) {
  if (n === null || n === undefined || n === "" || Number.isNaN(Number(n))) return "—";
  const opts = { maximumFractionDigits: d };
  if (Number.isFinite(min)) opts.minimumFractionDigits = Math.min(min, d);
  try {
    return Number(n).toLocaleString(I18N.locale(), opts);
  } catch {
    return Number(n).toLocaleString("en-GB", opts);
  }
}
function markLangPills() {
  document.querySelectorAll("[data-lang]").forEach((b) => {
    b.classList.toggle("on", b.getAttribute("data-lang") === I18N.lang);
  });
}
const THEME_ICON_SUN = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const THEME_ICON_MOON = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';
let __themeMorphT = null;

/* Everything a theme, appearance or language change still has in flight
 * after `apply()` has returned.
 *
 * Returning from apply() only means the new values are in the DOM. The
 * browser has not necessarily recalculated style, and two of the things
 * a theme carries are not style at all but files it has to go and fetch:
 * the typeface and the wallpaper. Both arrive late, and both arrived
 * after the cover had lifted.
 */
const MORPH_SAMPLE = "AURION 0123 آوریون نمودار";
const MORPH_WEIGHTS = ["400", "500", "600"];
const MORPH_ASSET_TIMEOUT = 6000;

/* The faces the desk is about to render in.
 *
 * Every @font-face here is font-display:swap, which behind a veil is
 * exactly the wrong behaviour: the browser paints fallback text at once
 * and swaps the real face in whenever it turns up - reliably after the
 * cover has gone. And document.fonts.ready alone does not help, because
 * a face is only requested once something needs it; asked immediately
 * after the swap, the set is still "loaded" and the promise is already
 * resolved. So the faces are asked for by name, in the weights the desk
 * uses, with sample text spanning both the Latin and the Arabic
 * unicode-range subsets - otherwise only the subset covering the
 * default probe string is fetched. */
function morphFontsReady() {
  let fonts = null;
  try { fonts = document.fonts; } catch {}
  if (!fonts || typeof fonts.load !== "function") return Promise.resolve();
  let fam = "";
  try {
    fam = getComputedStyle(document.body || document.documentElement).fontFamily || "";
  } catch {}
  const jobs = [];
  if (fam) {
    for (const w of MORPH_WEIGHTS) {
      try { jobs.push(fonts.load(w + " 1em " + fam, MORPH_SAMPLE)); } catch {}
    }
  }
  return Promise.all(jobs)
    .catch(() => {})
    .then(() => { try { return fonts.ready; } catch { return null; } })
    .catch(() => {});
}

/* The wallpaper the new theme paints behind the desk.
 *
 * A theme can carry one of twenty photographs, each with a dark and a
 * light cut, so a theme swap AND a light/dark flip can both change it.
 * Nothing waited for it: the veil came off over the old picture and the
 * new one faded in underneath the desk a moment later. */
function morphWallReady() {
  let raw = "";
  try {
    raw = getComputedStyle(document.documentElement).getPropertyValue("--theme-bg") || "";
  } catch {}
  let src = "";
  try {
    src = (typeof AurionTheme !== "undefined" && AurionTheme.cssUrl)
      ? AurionTheme.cssUrl(raw) : "";
  } catch {}
  if (!src) return Promise.resolve();
  return new Promise((done) => {
    let img = null;
    try { img = new Image(); } catch { done(); return; }
    /* A picture that will not load must not hold the desk hostage
       behind a cover it can never lift. */
    const t = setTimeout(done, MORPH_ASSET_TIMEOUT);
    const end = () => { clearTimeout(t); done(); };
    img.onload = () => {
      /* decode() is the difference between "the bytes are here" and
         "painting it will not stall" - which is the question being
         asked. */
      if (typeof img.decode === "function") img.decode().then(end, end);
      else end();
    };
    img.onerror = end;
    img.src = src;
  });
}

/* Two frames. A requestAnimationFrame callback runs BEFORE the paint it
   belongs to, so one frame proves nothing; the second only runs once the
   first has been painted. */
function morphFrames() {
  return new Promise((done) => {
    if (typeof requestAnimationFrame !== "function") { setTimeout(done, 32); return; }
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  });
}

function morphSettled() {
  /* Flush style and layout first. Until the browser has recalculated it
     does not know which font it needs or which picture it is about to
     paint, so asking either of them before this line is asking a
     question about the theme that has just been replaced. */
  try { void document.documentElement.offsetWidth; } catch {}
  return Promise.all([morphFontsReady(), morphWallReady()])
    .catch(() => {})
    .then(morphFrames)
    /* One more flush-and-frame after the assets land: fonts reflow text
       and the wallpaper repaints the backdrop, and both of those are
       work the browser has only just been told about. */
    .then(morphFrames)
    .catch(() => {});
}
/* Cover the desk while a theme, appearance or language change is applied.
 *
 * `apply` may be synchronous (a theme swap) or return a promise (a language
 * change has to fetch and re-render). The veil stays up until that work is
 * finished, so the trader never sees a half-translated desk, and the card
 * on top of it says which of the three is happening.
 *
 * Returns a promise that settles when the veil has lifted. */
function morphTheme(apply, opts) {
  const o = opts || {};
  const root = document.documentElement;
  let veil = null;
  try { veil = document.getElementById("theme-veil"); } catch {}
  let reduce = false;
  try { reduce = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch {}

  const label = () => {
    const title = document.getElementById("theme-veil-title");
    const sub = document.getElementById("theme-veil-sub");
    if (title) title.textContent = o.title || I18N.t("ui.switch_theme");
    if (sub) sub.textContent = o.sub || I18N.t("ui.switch_wait");
  };

  if (!veil || !root) return Promise.resolve(apply());

  if (__themeMorphT) { clearTimeout(__themeMorphT); __themeMorphT = null; }
  label();

  const painted = () => morphSettled();

  /* While the work runs the desk is not usable, so it must not be
     clickable either - the veil was pointer-events:none, which made it a
     picture of a loading screen rather than one. aria-busy and the live
     region are the same statement for anyone not looking at it. */
  const busy = (on) => {
    veil.classList.toggle("is-busy", on);
    try {
      root.setAttribute("aria-busy", on ? "true" : "false");
      if (on) veil.removeAttribute("aria-hidden");
      else veil.setAttribute("aria-hidden", "true");
    } catch {}
  };

  /* Reduced motion keeps the cover and the message - they are information,
     not decoration - and simply drops the fades. */
  if (reduce) {
    veil.style.transition = "none";
    veil.style.opacity = "1";
    busy(true);
    return Promise.resolve()
      .then(apply)
      .catch((e) => { try { console.error(e); } catch {} })
      .then(painted)
      .then(() => {
        label();
        veil.style.opacity = "0";
        busy(false);
      });
  }

  let before = "#06070b";
  try { before = getComputedStyle(root).getPropertyValue("--bg").trim() || before; } catch {}

  return new Promise((resolve) => {
    // Phase 1 — a soft cover over the desk as it stands.
    veil.style.transition = "none";
    veil.style.opacity = "0";
    void veil.offsetWidth;
    veil.style.transition = "opacity .18s ease-out";
    veil.style.opacity = "1";
    busy(true);

    /* Phase 2 — do the work, all of it, while the desk is covered.
     *
     * This used to add a `.theming` class that put a 500ms transition on
     * every themed property, deliberately timed to run UNDER the fade so
     * the swap "read as a morph rather than a cut". That is precisely
     * backwards. What it produced was a cover that lifted off a desk
     * which then changed colour in front of you - the loading state
     * ended and the work started, so the veil was decorating the change
     * rather than hiding it. The dissolve is gone: behind an opaque
     * cover there is nothing for a cross-fade to be seen by, and the
     * only thing it can still be seen by is the one moment it must not
     * be. The desk changes instantly, settles completely, and is then
     * revealed finished. */
    __themeMorphT = setTimeout(() => {
      Promise.resolve()
        .then(apply)
        .catch((e) => { try { console.error(e); } catch {} })
        .then(painted)
        .then(() => {
          // The labels may have just changed language; restate them before
          // the card is seen on the way out.
          label();
          veil.style.transition = "opacity .55s cubic-bezier(.33,0,.2,1)";
          veil.style.opacity = "0";
          busy(false);
          __themeMorphT = setTimeout(() => {
            veil.style.transition = "";
            veil.style.backgroundColor = "";
            veil.style.opacity = "";
            __themeMorphT = null;
            resolve();
          }, 580);
        });
    }, 210);
  });
}

function setTheme(mode) {
  const m = mode === "light" ? "light" : mode === "dark" ? "dark" : "auto";
  if (m === themeMode() && resolveTheme(m) === currentTheme()) { paintThemeBtn(); markThemePills(); return; }
  morphTheme(() => setThemeNow(m), { title: I18N.t("ui.switch_mode") });
}
function setGlass(on) {
  return morphTheme(() => setGlassNow(on), { title: I18N.t("ui.switch_mode") });
}
function currentTheme() {
  return (document.documentElement && document.documentElement.dataset.theme) === "light" ? "light" : "dark";
}
function themeMode() {
  try {
    const m = localStorage.getItem("aurion.theme");
    return (m === "light" || m === "dark" || m === "auto") ? m : "auto";
  } catch { return "auto"; }
}
function systemTheme() {
  try {
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  } catch {}
  return "dark";
}
function resolveTheme(mode) {
  const m = mode === "light" ? "light" : mode === "dark" ? "dark" : "auto";
  return m === "auto" ? systemTheme() : m;
}
function bindSystemTheme() {
  if (S._sysThemeBound) return;
  S._sysThemeBound = true;
  let mq = null;
  try { mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null; } catch { mq = null; }
  if (!mq) return;
  const onChange = () => { if (themeMode() === "auto") setTheme("auto"); };
  try {
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    else if (typeof mq.addListener === "function") mq.addListener(onChange);
  } catch {}
}
function paintThemeBtn() {
  const b = $("btn-theme");
  if (!b) return;
  const cur = currentTheme();
  const next = cur === "light" ? "dark" : "light";
  b.innerHTML = next === "light" ? THEME_ICON_SUN : THEME_ICON_MOON;
  try { b.title = I18N.t(next === "light" ? "settings.theme_light" : "settings.theme_dark"); } catch {}
}
function markThemePills() {
  const cur = themeMode();
  document.querySelectorAll("[data-themebtn]").forEach((b) => {
    b.classList.toggle("on", b.getAttribute("data-themebtn") === cur);
  });
}
/**
 * Canvas art does not inherit CSS.
 *
 * charts.js reads the desk's colour variables once and caches the result
 * against window.__aurionThemeRev, because re-reading getComputedStyle
 * on every frame is expensive. Anything that changes those variables
 * therefore has to say so, or the canvas keeps painting yesterday's
 * palette while the HTML around it has already changed.
 *
 * This was bumped only by the light/dark toggle, so picking new candle
 * colours in the theme editor recoloured every P/L figure on the desk
 * and left the actual candles untouched.
 */
function refreshChartPalette() {
  try { window.__aurionThemeRev = (window.__aurionThemeRev | 0) + 1; } catch {}
  if (S.chart && S.candles && S.candles.length && typeof S.chart.setBars === "function") {
    try { S.chart.setBars(S.candles); } catch {}
  }
  // The watchlist sparklines are canvas too, and they read the same pair.
  try { paintMiniCharts(); } catch {}
}

function setThemeNow(mode) {
  const m = mode === "light" ? "light" : mode === "dark" ? "dark" : "auto";
  const next = resolveTheme(m);
  if (document.documentElement) document.documentElement.dataset.theme = next;
  try { localStorage.setItem("aurion.theme", m); } catch {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "light" ? "#e9edf4" : "#06070b");
  paintThemeBtn();
  markThemePills();
  refreshChartPalette();
  /* The theme builder offers a different set of controls in each cut - the
     light desk is locked to the typeface, the accent and the pictures - so
     the card has to be redrawn when the cut changes underneath it.
     Otherwise switching to light leaves a page full of colour swatches
     that no longer do anything. */
  try {
    if (S.view === "settings") show("settings", { animate: false, closeMenu: false, nav: false });
  } catch {}
}
/* ===========================================================================
   Appearance — skin, accent, wallpaper, rendering tier.

   Every one of these is presentation only: AurionSkin owns the storage and the
   attributes on <html>, and nothing here touches desk state. Rendered as part
   of the Personal settings tab.
   =========================================================================== */
/* ---------------------------------------------------------------------------
   The themes gallery.

   A theme is a material, not a colour, and a material cannot be described in
   a dropdown. Every theme is therefore shown as a miniature of itself - rail,
   panel, button, chip - drawn in its own palette and its own morphism,
   whatever theme happens to be active while you are looking at the page. The
   miniatures are pure CSS (css/themes.css, [data-art]) so they cost nothing
   and cannot drift from the real thing by way of a second colour table here.

   AurionTheme owns the state, the storage and the attributes on <html>. This
   function only draws, and the morph the light/dark switch already uses is
   reused for the swap so a theme change reads the same way. */
const THEME_TICK =
  '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';

const THEME_LOCK =
  '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="9.5" rx="2.2"/><path d="M8 10.5V7a4 4 0 118 0v3.5"/></svg>';

/* One question, asked in three places: the gallery, the accent row and the
   upgrade screen all have to agree about what this desk is allowed to wear. */
function themesUnlocked() {
  return licFeat("themes");
}

function themeLocked(id) {
  return typeof AurionTheme !== "undefined" && AurionTheme.locked(id);
}

function themeCardHtml(theme, current, custom) {
  const on = theme.id === current;
  const locked = themeLocked(theme.id);
  const name = I18N.t("themes." + theme.id + "_name");
  const desc = I18N.t("themes." + theme.id + "_desc");
  // The custom card is the only one that shows what the user built rather
  // than what shipped: its accent and corner radius come from their knobs.
  let style = "";
  if (theme.id === "custom" && typeof AurionSkin !== "undefined") {
    const acc = AurionSkin.ACCENTS[custom.accent] || AurionSkin.ACCENTS.aurora;
    const rad = Math.max(2, Math.round(custom.radius * 0.45));
    style = ` style="--p-accent:${acc[0]};--p-accent2:${acc[2]};--p-radius:${rad}px"`;
  }
  // A locked card is shown, not hidden: the point of a premium theme is that
  // it can be seen. It stays in the radiogroup and stays reachable from the
  // keyboard - it just answers with the upgrade screen instead of a swap.
  return `<button type="button" class="theme-card${on ? " on" : ""}${locked ? " is-locked" : ""}" data-theme-pick="${theme.id}"
      role="radio" aria-checked="${on ? "true" : "false"}" tabindex="${on ? "0" : "-1"}"
      ${locked ? `data-locked="1" aria-describedby="set-theme-lock" title="${esc(I18N.t("themes.locked_hint"))}"` : ""}>
      <span class="tc-art" data-art="${theme.id}"${style} aria-hidden="true">
        <span class="tc-rail"><i></i><i></i><i></i></span>
        <span class="tc-body">
          <span class="tc-panel"><i></i><i></i></span>
          <span class="tc-row"><span class="tc-btn"></span><span class="tc-pill"></span><span class="tc-dot"></span></span>
        </span>
      </span>
      <span class="tc-meta">
        <span class="tc-name">${esc(name)}</span>
        <span class="tc-desc">${esc(desc)}</span>
      </span>
      <span class="tc-check">${THEME_TICK}</span>
      ${locked ? `<span class="tc-lock" aria-hidden="true">${THEME_LOCK}</span>
      <span class="sr-only">${esc(I18N.t("themes.locked_hint"))}</span>` : ""}
    </button>`;
}

/* One slider, with its value shown as it moves. Every knob is the same shape,
   so the panel is a table and not seven hand-written blocks. */
function themeKnobHtml(key, label, value, suffix) {
  const lim = AurionTheme.LIMITS[key];
  const shown = key === "motion" && Number(value) === 0
    ? I18N.t("themes.motion_off") : value + (suffix || "");
  return `<label class="knob">
      <span class="knob-head"><span>${esc(label)}</span><b id="knob-v-${key}">${esc(shown)}</b></span>
      <input type="range" data-knob="${key}" min="${lim[0]}" max="${lim[1]}" step="${lim[2]}"
             value="${value}" aria-label="${esc(label)}" />
    </label>`;
}

function themesGalleryHtml() {
  if (typeof AurionTheme === "undefined") return "";
  const current = AurionTheme.effective();
  const custom = AurionTheme.getCustom();
  const cards = AurionTheme.THEMES.map((t) => themeCardHtml(t, current, custom)).join("");
  const unlocked = themesUnlocked();

  return `
      <div class="card" style="margin-top:14px">
        <p class="sub" style="margin:0 0 10px">${I18N.t("themes.hint")}</p>
        ${unlocked ? "" : `<div class="theme-locked-note" id="set-theme-lock">
          <span class="tl-ico" aria-hidden="true">${THEME_LOCK}</span>
          <span class="tl-text"><b>${I18N.t("themes.locked_title")}</b>
            <span class="sub">${I18N.t("themes.locked_note")}</span></span>
          <button type="button" class="btn tiny" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</button>
        </div>`}
        <div class="theme-grid" id="set-theme-grid" role="radiogroup" aria-label="${esc(I18N.t("themes.title"))}">${cards}</div>
        <p class="sub" style="margin:12px 0 0">${I18N.t("themes.recommended")}</p>
      </div>

      ${themeBuilderHtml()}`;
}

/* The builder used to be the "custom" theme's private panel: it was hidden
   unless that one card was selected, and its sliders wrote to a slot only
   that theme read. So a trader who liked Relief but wanted less shadow
   had nowhere to go, and picking a background meant abandoning the theme
   they had chosen. The panel is now simply "the theme you are using": it is
   always shown, it edits whichever theme is active, and the edits are kept
   per theme so nothing is lost by switching away and back. */
function themeBuilderHtml() {
  const current = AurionTheme.effective();
  const k = AurionTheme.knobs();
  const unlocked = themesUnlocked();
  const picture = AurionTheme.getBgImage();
  const colours = AurionTheme.colours(current);
  const fx = AurionTheme.fx(current);

  /* The backdrop gallery is gone along with the backdrops it offered.
     What is behind the desk is now one of three honest things: the flat
     themed colour, one of the twenty photographs, or the trader's own
     picture - and the last two each have their own section below. */

  /* The twenty photographs AURION ships, offered to every theme.
     Each tile is the picture itself at thumbnail size, in the cut that
     matches the mode in force - so what you see on the tile is what lands
     on the desk. */
  /* The trader's own picture counts as the selected wallpaper whenever
     it is the backdrop in force. Without this the uploaded picture is
     on screen and no tile is marked, so the gallery says "nothing
     chosen" about the very thing being looked at - and clicking the
     tile a second time after a reload did nothing, because as far as
     the row was concerned it had never been chosen. */
  const picked = AurionTheme.knobs().bg === "photo" && AurionTheme.getBgImage()
    ? "photo" : AurionTheme.wall(current);
  const wallNow = picked;
  const lightNow = document.documentElement.dataset.theme === "light";
  /* The cut is part of the picture's NAME - "Aurora Dark" - rather than a
     badge stamped across the artwork. A label printed over the thumbnail
     covers the very thing the tile exists to show, and the gallery is a
     list of pictures to pick from, so each one should simply say what it
     is. */
  const wallTile = (value, label, style, extra) =>
    `<button type="button" class="bg-tile wall-tile${value === wallNow ? " on" : ""}"
             data-wallpick="${esc(value)}" role="radio" aria-checked="${value === wallNow}"
             tabindex="${value === wallNow ? 0 : -1}" title="${esc(label)}">
       <span class="bgt-art wall-art${extra || ""}"${style}></span>
       <span class="bgt-name">${esc(label)}</span>
     </button>`;

  /* The "theme's own" tile must show the picture the THEME ships with, not
     whatever is on the page: once a choice has been made it overrides
     --theme-bg globally, so a tile painted from that variable would show the
     chosen picture and offer to switch you to it. */
  /* Through assetUrl, like the desk's own backdrop.
     wallUrl() answers a path relative to the DOCUMENT, and the backend
     serves index.html for every unmatched path - so on any URL with a
     segment in it the tile asked for a picture and was handed HTML. It
     decoded nothing and painted nothing, which is exactly the report:
     every shipped tile blank, and only the trader's own picture - a
     data URL, with no path to get wrong - showing up at all. */
  const tileUrl = (name, light) => {
    const rel = AurionTheme.wallUrl(name, light);
    if (!rel) return "";
    return AurionTheme.assetUrl ? AurionTheme.assetUrl(rel) : rel;
  };
  const ownWall = AurionTheme.themeWall(current);
  const ownStyle = ownWall
    ? ` style="background-image:url(&quot;${esc(tileUrl(ownWall, lightNow))}&quot;)"`
    : "";

  /* Every scene, in both cuts.
     It used to show ten tiles and silently pick the cut that matched the
     desk's mode, which meant the night version of a picture simply could
     not be asked for on a light desk. Both are offered now, each labelled,
     and the first tile of each pair still follows the mode for anyone who
     wants that. */
  const darkLabel = I18N.t("themes.wall_cut_dark");
  const lightLabel = I18N.t("themes.wall_cut_light");
  /* The first tile hands the theme back its own picture. Themes like AURION
     and Custom ship none, and the tile was then simply empty - which reads
     as a picture that failed to load rather than as a theme that has none.
     It says which it is. */
  /* The trader's own picture, as a tile among the rest.
     Reported: after uploading a wallpaper the "no image" tile still
     showed an empty square. It was not meant to show the picture - the
     upload lives in a separate section further down - but that is not
     how the row reads: a gallery of every background on offer, with the
     one you just added missing from it. So it is here, selectable like
     any other, and selected whenever it is the backdrop in force, which
     is what makes it survive a reload. */
  const mine = AurionTheme.getBgImage();
  const mineTile = mine
    ? wallTile("photo", I18N.t("themes.wall_mine"),
        ` style="background-image:url(&quot;${esc(mine).replace(/"/g, "&quot;")}&quot;)"`)
    : "";
  const wallTiles = [
    wallTile("",
      ownWall ? I18N.t("themes.wall_theme") : I18N.t("themes.wall_theme_none"),
      ownStyle, ownWall ? "" : " is-none"),
    mineTile,
    wallTile("none", I18N.t("themes.wall_none"), "", " is-none"),
  ].filter(Boolean).concat(AurionTheme.WALLPAPERS.flatMap((w) => {
    const name = I18N.t("themes.wall_" + w);
    return [
      wallTile(`${w}@night`, `${name} ${darkLabel}`,
        ` style="background-image:url(&quot;${esc(tileUrl(w + "@night", false))}&quot;)"`),
      wallTile(`${w}@day`, `${name} ${lightLabel}`,
        ` style="background-image:url(&quot;${esc(tileUrl(w + "@day", true))}&quot;)"`),
    ];
  })).join("");

  const fxOptions = Object.keys(AurionTheme.FX)
    .map((f) => `<option value="${f}"${f === fx ? " selected" : ""}>${esc(I18N.t("themes.fx_" + f))}</option>`)
    .join("");

  const fontOptions = Object.keys(AurionTheme.FONTS)
    .map((f) => `<option value="${f}"${f === (colours.font || "theme") ? " selected" : ""}>${
      esc(I18N.t("themes.f_" + f))}</option>`)
    .join("");

  /* A colour row shows the colour in force, which is not the same as the
     colour chosen: with nothing chosen the swatch has to show what the theme
     is already using, or the trader is editing blind. */
  const colourRow = (key, label, hint) => {
    const chosen = colours[key] || "";
    const shown = chosen || themeColourNow(key);
    /* A button, not <input type="color">. The native control opens an
       operating-system window over the desk, which hides the surface being
       recoloured - and its input event fires faster than the page can
       repaint. Both are fixed by owning the picker. */
    return `<div class="col-row" data-colrow="${key}">
        <span class="col-text"><b>${esc(label)}</b><small>${esc(hint)}</small></span>
        <button type="button" class="col-swatch" data-colour="${key}"
                style="background:${esc(shown)}"
                aria-label="${esc(label)}" aria-haspopup="dialog"></button>
        <button type="button" class="btn tiny ghost col-clear" data-colclear="${key}"${
          chosen ? "" : " hidden"}>${esc(I18N.t("themes.c_clear"))}</button>
      </div>`;
  };

  return `
      <div class="card tc-custom" id="set-theme-custom" style="margin-top:14px"${unlocked ? "" : " hidden"}>
        <h3 style="margin:0 0 4px">${I18N.t("themes.builder_title")}</h3>
        <p class="sub" style="margin:0 0 2px">${I18N.t("themes.builder_hint")}</p>
        <p class="sub" id="knob-editing" style="margin:0">${
          esc(I18N.t("themes.editing", { name: themeName(current) }))}${
          AurionTheme.edited(current) ? ` \u00B7 <b>${esc(I18N.t("themes.edited_tag"))}</b>` : ""}</p>

        ${lightNow ? `<p class="sub lite-lock" id="theme-lite-lock">${
          esc(I18N.t("themes.light_locked"))}</p>` : ""}

        <div class="knob-grid"${lightNow ? " hidden" : ""}>
          ${themeKnobHtml("surface", I18N.t("themes.surface"), k.surface, "%")}
          ${themeKnobHtml("border", I18N.t("themes.border"), k.border, "%")}
          ${themeKnobHtml("blur", I18N.t("themes.blur"), k.blur, "px")}
          ${themeKnobHtml("radius", I18N.t("themes.radius"), k.radius, "px")}
          ${themeKnobHtml("shadow", I18N.t("themes.shadow"), k.shadow, "%")}
          ${themeKnobHtml("motion", I18N.t("themes.motion"), k.motion, "%")}
        </div>

        <div class="tb-sec">
          <!-- On a light desk this section is the typeface and nothing
               else. The colours and the candle pair are not disabled
               controls that can be hovered and wondered about, they are
               simply not offered; the one line above says why once, for
               the whole card. -->
          <div${lightNow ? " hidden" : ""}>
          <h4>${esc(I18N.t("themes.colours_title"))}</h4>
          <p class="sub">${esc(I18N.t("themes.colours_hint"))}</p>
          <div class="col-rows">
            <!-- No page-background row, by request. It was the one
                 colour that could put the desk beyond rescue: panel and
                 ink are drawn over a known backdrop and a bad pair trips
                 the contrast warning, but the page colour IS the
                 backdrop, and the control for undoing it sits on a card
                 that has just become invisible. The backdrop mode, the
                 wallpaper and the theme are what set it now. -->
            ${colourRow("panel", I18N.t("themes.c_panel"), I18N.t("themes.c_panel_hint"))}
            ${colourRow("ink", I18N.t("themes.c_ink"), I18N.t("themes.c_ink_hint"))}
          </div>

          <h4 class="cndl-h">${esc(I18N.t("themes.candles_title"))}</h4>
          <p class="sub">${esc(I18N.t("themes.candles_hint"))}</p>
          <!-- The preview is drawn in CSS from the same two variables the
               chart canvas reads, which is what makes it live: the picker's
               drag writes the variable straight onto <html> and these bars
               restyle on the same frame. A canvas would have had to be told
               to repaint, and there is no chart on the settings page to
               repaint anyway.

               The SHAPES are the trader's own last bars - see
               candlePreviewHtml. -->
          ${candlePreviewHtml()}
          <div class="col-rows">
            ${colourRow("candle_up", I18N.t("themes.c_candle_up"), I18N.t("themes.c_candle_up_hint"))}
            ${colourRow("candle_down", I18N.t("themes.c_candle_down"), I18N.t("themes.c_candle_down_hint"))}
          </div>
          <p class="sub warn" id="col-warn" hidden>${esc(I18N.t("themes.contrast_warn"))}</p>
          </div>
          ${lightNow ? `<h4>${esc(I18N.t("themes.font_title"))}</h4>` : ""}
          <label class="field" style="margin-top:14px">
            <span>${esc(I18N.t("themes.font_title"))}</span>
            <select class="ctrl" id="knob-font">${fontOptions}</select>
          </label>
        </div>

        <div class="tb-sec"${lightNow ? " hidden" : ""}>
          <h4>${esc(I18N.t("themes.gallery_title"))}</h4>
          <p class="sub">${esc(I18N.t("themes.gallery_hint"))}</p>
          <label class="field" style="margin-top:12px">
            <span>${esc(I18N.t("themes.fx_title"))}</span>
            <select class="ctrl" id="knob-fx">${fxOptions}</select>
          </label>
        </div>

        <div class="tb-sec">
          <h4>${esc(I18N.t("themes.wall_title"))}</h4>
          <p class="sub">${esc(I18N.t("themes.wall_hint"))}</p>
          <div class="bg-tiles wall-tiles" id="knob-walls" role="radiogroup"
               aria-label="${esc(I18N.t("themes.wall_pick"))}">${wallTiles}</div>
          <div class="wall-warn" id="wall-warn" role="status" hidden></div>
        </div>

        <div class="tb-sec bgpic" id="set-bgpic">
          <h4>${esc(I18N.t("themes.bg_image"))}</h4>
          <p class="sub">${esc(I18N.t("themes.bg_hint"))}</p>
          <div class="bgpic-row">
            <div class="bgpic-thumb"${picture ? ` style="background-image:url(&quot;${esc(picture)}&quot;)"` : ""}
                 id="bgpic-thumb" aria-hidden="true"></div>
            <div class="bgpic-acts">
              <input type="file" id="bgpic-file" accept="image/*" hidden
                     aria-label="${esc(I18N.t("themes.bg_picture"))}" />
              <button type="button" class="btn tiny" id="bgpic-pick">${esc(I18N.t("themes.bg_image_pick"))}</button>
              <button type="button" class="btn ghost tiny" id="bgpic-clear"${picture ? "" : " hidden"}>${
                esc(I18N.t("themes.bg_image_clear"))}</button>
            </div>
          </div>
          <div id="bgpic-frame"${picture && k.bg === "photo" ? "" : " hidden"}>
            <p class="sub bgpic-framehint">${esc(I18N.t("themes.bg_crop_hint"))}</p>
            <!-- Drag the picture inside this box to choose what the desk
                 shows. The box has the shape of the desk, so what is framed
                 here is what lands behind the panels. -->
            <div class="bgpic-stage" id="bgpic-stage" tabindex="0"
                 role="application" aria-label="${esc(I18N.t("themes.bg_crop"))}">
              <div class="bgpic-img" id="bgpic-img"></div>
            </div>
            <div class="bgpic-fit" role="radiogroup" aria-label="${esc(I18N.t("themes.bg_fit"))}">
              <button type="button" class="btn tiny" data-bgfit="cover">${esc(I18N.t("themes.bg_fit_cover"))}</button>
              <button type="button" class="btn tiny" data-bgfit="contain">${esc(I18N.t("themes.bg_fit_contain"))}</button>
              <span class="grow"></span>
              <button type="button" class="btn tiny ghost" id="bgpic-recentre">${esc(I18N.t("themes.bg_recentre"))}</button>
            </div>
            <label class="knob">
              <span class="knob-head"><span>${esc(I18N.t("themes.bg_zoom"))}</span><b id="bgpic-zoom-v">${
                AurionTheme.getBgCrop().zoom}%</b></span>
              <input type="range" id="bgpic-zoom" min="100" max="300" step="5"
                     value="${AurionTheme.getBgCrop().zoom}" aria-label="${esc(I18N.t("themes.bg_zoom"))}" />
            </label>
            <label class="knob" id="bgpic-dim-wrap">
              <span class="knob-head"><span>${esc(I18N.t("themes.bg_dim"))}</span><b id="bgpic-dim-v">${
                AurionTheme.getBgDim()}%</b></span>
              <input type="range" id="bgpic-dim" min="0" max="90" step="5" value="${AurionTheme.getBgDim()}"
                     aria-label="${esc(I18N.t("themes.bg_dim"))}" />
            </label>
          </div>
          <p class="sub" style="margin:8px 0 0">${esc(I18N.t("themes.bg_image_hint"))}</p>
        </div>

        <button type="button" class="btn ghost tiny" id="knob-reset" style="margin-top:16px">${
          esc(I18N.t("themes.reset_this", { name: themeName(current) }))}</button>
      </div>`;
}

/* What the page is actually painting for one of the three editable colours,
   so an untouched swatch opens on the real colour rather than on black. */
/* The CSS variable each colour row is editing. The candle pair are read
   back the same way as the rest, so a row with nothing chosen still shows
   the colour the active theme is really drawing with. */
const COLOUR_VARS = {
  page: "--bg",
  ink: "--ink",
  panel: "--s5",
  candle_up: "--candle-up",
  candle_down: "--candle-down",
};

function themeColourNow(key) {
  const prop = COLOUR_VARS[key] || "--s5";
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(prop).trim();
    if (!raw) return key === "ink" ? "#e8edf7" : "#0b0d14";
    // --s5 is a bare "r g b" triplet, the others are already hex.
    if (/^\d/.test(raw)) {
      const n = raw.split(/[\s,]+/).map(Number);
      return "#" + n.slice(0, 3).map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, "0")).join("");
    }
    return raw.startsWith("#") ? raw : (key === "ink" ? "#e8edf7" : "#0b0d14");
  } catch {
    return key === "ink" ? "#e8edf7" : "#0b0d14";
  }
}

/* A theme's display name, with the id as the last resort so a theme added to
   the table before its strings are translated still reads as something. */
function themeName(id) {
  const key = "themes." + id + "_name";
  /* I18N.has(), not a comparison with the key: t() answers a missing key
     with English or with the key's last words now, never with the key,
     so "themes.aurora_name" would have become "Aurora name" here. */
  return I18N.has(key) ? I18N.t(key) : id;
}

/* Marking in place rather than re-rendering: rebuilding the settings tab on
   every click loses the pressed state and the scroll position, which is the
   exact bug the accent row was fixed for. */
function markThemeCards() {
  if (typeof AurionTheme === "undefined") return;
  const current = AurionTheme.effective();
  document.querySelectorAll("[data-theme-pick]").forEach((b) => {
    const on = b.dataset.themePick === current;
    const locked = themeLocked(b.dataset.themePick);
    b.classList.toggle("on", on);
    b.classList.toggle("is-locked", locked);
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  const panel = $("set-theme-custom");
  if (panel) {
    panel.hidden = !themesUnlocked();
    /* The builder follows the selection, because it edits whatever is
       active: switching theme has to reload the sliders or they would be
       showing - and writing - the previous theme's numbers. */
    renderSettingsKnobs();
  }
  paintCustomPreview();
}

/* ------------------------------------------------- the candle preview ----

   Back to solid bars, by request: "put the preview candles back to the
   version where they were chunky."

   There have been three of these. Chunky bars drawn in CSS; then slim
   ones, eight pixels wide, which looked more like a chart and less
   like a preview; then a canvas, which drew hairlines that were
   thinner still. What the card is actually for is judging two COLOURS
   against each other, and colour needs area: a two-pixel wick and a
   slim body give the eye almost nothing to compare, which is why the
   chunky version was the one that worked. Each bar fills its whole
   share of the strip again.

   The arithmetic that was fixed along the way is kept. The shapes are
   clamped into the box, a bar that closed where it opened is given a
   visible body WITHOUT being pushed through the floor, and the wick
   is positioned from the bar's own high and low rather than derived
   from the body - so a rejection still looks like a rejection.

   The bodies are drawn from the same two variables the chart canvas
   reads, which is what makes the preview live: the picker writes the
   variable straight onto <html> while the finger is still moving and
   these restyle on the same frame, with nothing to repaint.

   The SHAPES are the trader's own last bars, at the symbol and
   timeframe they are looking at, because "will I be able to read my
   chart in these two colours" depends on the instrument: a pair that
   separates cleanly on EURUSD's small, even M15 bodies can collapse
   on gold's long wicks. With no chart loaded there is a worked
   example instead, and the caption says which of the two is on
   screen. */

/* The fallback: a worked example, used only when there are no bars.
 *
 * It is not eight random shapes. The numbers below were computed from
 * a real OHLC path, and that matters for three reasons the previous
 * set got wrong:
 *
 *   * every wick stays inside the strip. One of the old rows ran to
 *     108%, so the first candle's lower shadow was sliced off against
 *     the frame - which reads as a drawing fault, not as a market.
 *   * each bar opens where the one before it closed, so the strip
 *     looks like a sequence rather than eight unrelated bars.
 *   * the highest high touches the top and the lowest low the bottom,
 *     which is what a real window of bars always does.
 *
 * The path, open/high/low/close:
 *   10.00 10.45  9.70 10.35      10.35 10.95 10.25 10.85
 *   10.85 11.05 10.45 10.55      10.55 11.25 10.45 11.15
 *   11.15 11.35 10.60 10.70      10.70 11.45 10.60 11.35
 *   11.35 11.55 10.90 11.00      11.00 11.80 10.95 11.70
 *
 * Five rising and three falling, each with a shadow at both ends, so
 * the pair of colours being chosen is judged on both directions and
 * on the thin parts as well as the thick ones.
 *
 * Each row is [direction, bodyTop, bodyHeight, wickTop, wickHeight],
 * all four as percentages of the strip - exactly what
 * candlePreviewShapes() produces from real bars. */
const CANDLE_SAMPLE = [
  ["up", 69.0, 16.7, 64.3, 35.7], ["up", 45.2, 23.8, 40.5, 33.3],
  ["down", 45.2, 14.3, 35.7, 28.6], ["up", 31.0, 28.6, 26.2, 38.1],
  ["down", 31.0, 21.4, 21.4, 35.7], ["up", 21.4, 31.0, 16.7, 40.5],
  ["down", 21.4, 16.7, 11.9, 31.0], ["up", 4.8, 33.3, 0.0, 40.5],
];

const CANDLE_PREVIEW_BARS = 14;

/**
 * The last few real bars as percentages of the strip.
 *
 * Returns [] rather than something approximate when there is nothing
 * to draw: a preview built from one bar, or from bars that are all the
 * same price, is a picture of nothing and the sample is a better
 * answer than a flat line.
 */
function candlePreviewShapes() {
  const rows = (S.candles || []).slice(-CANDLE_PREVIEW_BARS);
  if (rows.length < 4) return [];
  /* Engine bars arrive as {o,h,l,c}; the candles API speaks
     {open,high,low,close}. Both reach S.candles depending on which
     path filled it, so both are read. */
  const num = (bar, a, b) => {
    const v = bar[a] !== undefined ? bar[a] : bar[b];
    return typeof v === "number" ? v : Number(v);
  };
  const bars = rows.map((b) => ({
    o: num(b, "o", "open"), h: num(b, "h", "high"),
    l: num(b, "l", "low"), c: num(b, "c", "close"),
  })).filter((b) => [b.o, b.h, b.l, b.c].every((v) => isFinite(v)));
  if (bars.length < 4) return [];

  const hi = Math.max(...bars.map((b) => b.h));
  const lo = Math.min(...bars.map((b) => b.l));
  const range = hi - lo;
  if (!(range > 0)) return [];

  const clamp = (v) => (v < 0 ? 0 : v > 100 ? 100 : v);
  const pct = (price) => clamp(((hi - price) / range) * 100);
  return bars.map((b) => {
    const top = Math.max(b.o, b.c);
    const bottom = Math.min(b.o, b.c);
    /* A doji is a real candle and has to stay visible: a body of zero
       height renders as nothing at all, and a strip with gaps in it
       reads as a drawing bug rather than as a market that closed where
       it opened.
       The minimum is taken out of the TOP of the body rather than
       added to its bottom, or a bar that closed on the low of the
       window is given height it does not have and is drawn through
       the floor of the strip. Several of those in a row - which is
       what a trend looks like - is what "the candle preview is
       corrupted" was: bodies leaving the box and being sliced off. */
    let bodyTop = pct(top);
    let bodyH = pct(bottom) - bodyTop;
    if (bodyH < 2) {
      bodyH = 2;
      bodyTop = Math.min(bodyTop, 100 - bodyH);
    }
    /* The wick spans high to low, and therefore always contains the
       body: deriving its height from the body made a long-wicked bar
       shorter than its own shadow. */
    const wickTop = Math.min(pct(b.h), bodyTop);
    const wickBottom = Math.max(pct(b.l), bodyTop + bodyH);
    return [
      b.c >= b.o ? "up" : "down",
      bodyTop, bodyH,
      wickTop, Math.min(100 - wickTop, wickBottom - wickTop),
    ];
  });
}

function candlePreviewHtml() {
  const real = candlePreviewShapes();
  const shapes = real.length ? real : CANDLE_SAMPLE;
  const f = S.chartFocus || {};
  /* Named, because an unlabelled strip of bars invites the reading
     "this is what your chart looks like" whichever it is. */
  const caption = real.length
    ? I18N.t("themes.candles_live")
      .replace("{symbol}", f.symbol || S.symbol || "")
      .replace("{tf}", f.timeframe || S.timeframe || "")
      .replace("{n}", String(real.length))
    : I18N.t("themes.candles_sample");
  const bars = shapes.map(([dir, t, h, wt, wh]) =>
    `<i class="cndl is-${dir}" style="--t:${t.toFixed(2)}%;--h:${h.toFixed(2)}%;`
    + `--wt:${wt.toFixed(2)}%;--wh:${wh.toFixed(2)}%"></i>`).join("");
  return `<div class="cndl-prev" id="cndl-prev" aria-hidden="true" data-real="${real.length ? "1" : "0"}">${bars}</div>
    <p class="sub cndl-cap" id="cndl-cap">${esc(caption)}</p>`;
}

/** Redraw the strip in place when new bars arrive. */
function paintCandlePreview() {
  const strip = $("cndl-prev");
  if (!strip) return;
  const real = candlePreviewShapes();
  /* Keyed on the bars themselves: the settings page polls, and
     rebuilding this every second would restart the colour picker's
     hover and fight the drag that is choosing the colour. The colours
     need no repaint at all - they are CSS variables, and the bars are
     drawn from them. */
  const key = real.length
    ? real.map((r) => r.join(",")).join("|")
    : "sample";
  if (S._cndlKey === key) return;
  S._cndlKey = key;
  const cap = $("cndl-cap");
  strip.outerHTML = candlePreviewHtml();
  if (cap) cap.remove();
}

/* The custom miniature follows its own knobs live, so the card in the grid is
   always a picture of the theme the user currently has. */
function paintCustomPreview() {
  if (typeof AurionTheme === "undefined" || typeof AurionSkin === "undefined") return;
  const art = document.querySelector('.tc-art[data-art="custom"]');
  if (!art) return;
  const custom = AurionTheme.getCustom();
  /* "custom" is not a key in ACCENTS - it is a stored hex - so reading the
     table alone made the preview fall back to aurora and show the wrong
     colour for the one accent the trader chose by hand. */
  const acc = AurionSkin.getAccent() === "custom"
    ? AurionSkin.accentTriplet("custom")
    : (AurionSkin.ACCENTS[custom.accent] || AurionSkin.ACCENTS.aurora);
  art.style.setProperty("--p-accent", acc[0]);
  art.style.setProperty("--p-accent2", acc[2]);
  art.style.setProperty("--p-radius", Math.max(2, Math.round(custom.radius * 0.45)) + "px");
}

function pickTheme(id, opts) {
  if (typeof AurionTheme === "undefined") return;
  if (themeLocked(id)) {
    // Silent when the keyboard merely passed over the card; an upsell that
    // fires on an arrow key is an ambush, not an offer.
    if (opts && opts.quiet) return;
    toast(I18N.t("themes.locked_toast"));
    show("upgrade");
    return;
  }
  if (AurionTheme.effective() === id) return;
  // The same veil the light/dark switch uses. A theme swap changes far more
  // than a theme switch does, so it needs the cover more, not less.
  morphTheme(() => {
    AurionTheme.set(id);
    markThemeCards();
    markAppearancePills();
    repaintChartsForTheme();
  });
}

function bindThemesGallery() {
  if (typeof AurionTheme === "undefined") return;

  const grid = $("set-theme-grid");
  if (grid) {
    grid.onclick = (e) => {
      const b = e.target.closest("[data-theme-pick]");
      if (!b) return;
      pickTheme(b.dataset.themePick);
    };
    // A radiogroup that cannot be driven from the keyboard is a list of
    // buttons wearing a costume. Arrows move and choose; Home and End jump.
    grid.onkeydown = (e) => {
      const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"];
      if (keys.indexOf(e.key) === -1) return;
      const cards = Array.prototype.slice.call(grid.querySelectorAll("[data-theme-pick]"));
      if (!cards.length) return;
      const rtl = document.documentElement.dir === "rtl";
      const at = Math.max(0, cards.indexOf(document.activeElement.closest("[data-theme-pick]")));
      let next = at;
      if (e.key === "Home") next = 0;
      else if (e.key === "End") next = cards.length - 1;
      else {
        const fwd = e.key === "ArrowDown" || (rtl ? e.key === "ArrowLeft" : e.key === "ArrowRight");
        next = (at + (fwd ? 1 : -1) + cards.length) % cards.length;
      }
      e.preventDefault();
      cards[next].focus();
      pickTheme(cards[next].dataset.themePick, { quiet: true });
    };
  }

  const panel = $("set-theme-custom");
  if (panel) {
    // Sliders write straight through: there is no save button anywhere in
    // settings, and a theme you have to confirm is a theme you cannot feel.
    panel.oninput = (e) => {
      const slider = e.target.closest("[data-knob]");
      if (!slider) return;
      const key = slider.dataset.knob;
      const value = Number(slider.value);
      /* A knob DOES promote the desk onto Custom - that is the designed
         behaviour for the material numbers. What was missing is the
         gallery hearing about it: the card for the old theme stayed
         marked until something else happened to re-render the page, so
         the desk said "Midnight" while plainly not being Midnight any
         more. Compared rather than called unconditionally, because the
         promotion happens on the first frame of a drag and only then. */
      const was = AurionTheme.effective();
      AurionTheme.edit({ [key]: value });
      const out = $("knob-v-" + key);
      if (out) {
        const suffix = key === "blur" || key === "radius" ? "px" : "%";
        out.textContent = key === "motion" && value === 0
          ? I18N.t("themes.motion_off") : value + suffix;
      }
      if (key === "radius") paintCustomPreview();
      if (AurionTheme.effective() !== was) markThemeCards();
      markThemeEdited();
    };
    const walls = $("knob-walls");
    if (walls) walls.onclick = (e) => {
      const b = e.target.closest("[data-wallpick]");
      if (!b) return;
      /* keep:true - the backdrop is a preference ABOUT this theme, not a
         new theme. Without it the desk was promoted onto Custom the
         moment a picture was chosen, and the material themes lost the
         thing that makes them themes: Velvet stopped being velvet and
         Relief stopped being relief, because every rule that draws them
         is written against their own data-skin. */
      if (b.dataset.wallpick === "photo") {
        /* The trader's own picture is not a wallpaper id - it is the
           "photo" backdrop. Both halves are set in one call: the
           backdrop that draws it, and wall:none so a shipped
           photograph is not left layered underneath it. */
        AurionTheme.edit({ bg: "photo", wall: "none" }, { keep: true });
      } else {
        /* Leaving the picture means leaving the picture backdrop too,
           or the chosen wallpaper is set and nothing on screen changes
           - which reads as a tile that does not work. */
        const patch = { wall: b.dataset.wallpick };
        if (AurionTheme.knobs().bg === "photo") patch.bg = "flat";
        AurionTheme.edit(patch, { keep: true });
      }
      /* In the moment, all of it: the tiles, the warning line, the
         gallery card and the charts. The desk itself is already
         repainted by the time edit() returns - what used to lag was
         everything on this page that describes it. */
      renderSettingsKnobs();
      verifyWallpaper();
      markThemeCards();
      markThemeEdited();
      repaintChartsForTheme();
    };

    /* Both of these take effect the instant they are chosen, and both
       can promote the desk onto Custom, so the gallery is re-marked with
       them. */
    const fx = $("knob-fx");
    if (fx) fx.onchange = () => {
      AurionTheme.edit({ fx: fx.value });
      markThemeCards();
      markThemeEdited();
    };

    const font = $("knob-font");
    if (font) font.onchange = () => {
      AurionTheme.edit({ font: font.value });
      markThemeCards();
      markThemeEdited();
    };

    /* Colours repaint live while the picker is open, which is the only way
       to judge a colour: a swatch in a dialog tells you nothing about how
       the same colour reads behind a table of numbers.

       What changed is the COST of that live repaint. The old handler ran
       the full path on every pointer move - republish the whole theme
       stylesheet, re-derive every token, then redraw every chart on the
       page. A drag fires that far faster than the screen refreshes, so the
       work queued up behind the finger and the picker felt stuck.

       Now a drag does the cheap half only: the changed variable is written
       straight onto <html>, which the browser resolves without any
       stylesheet being rebuilt. The expensive half - persisting the choice
       and redrawing the charts - waits for the drag to settle. */
    panel.addEventListener("click", (e) => {
      const sw = e.target.closest("[data-colour]");
      if (!sw) return;
      const key = sw.dataset.colour;
      const colours = AurionTheme.colours(AurionTheme.effective());
      const before = colours[key] || themeColourNow(key);

      AurionPicker.open({
        value: before,
        anchor: sw,
        title: I18N.t("themes.c_" + key),
        swatches: Object.keys(AurionSkin.ACCENTS).map((id) => AurionSkin.ACCENTS[id].hex)
          .filter(Boolean).slice(0, 12),
        onInput(hex) {
          /* Preview only - nothing is stored and no sheet is rebuilt. */
          previewColour(key, hex);
          sw.style.background = hex;
          /* Nothing to repaint: previewColour writes the variable the
             bars are drawn from, so they follow the finger by
             themselves. That is the whole reason this strip is CSS. */
        },
        onCommit(hex) {
          AurionTheme.edit({ [key]: hex });
          sw.style.background = hex;
          const row = sw.closest("[data-colrow]");
          const clear = row && row.querySelector("[data-colclear]");
          if (clear) clear.hidden = false;
          warnOnContrast();
          markThemeCards();
          markThemeEdited();
          repaintChartsForTheme();
        },
        onClose() {
          /* Whatever is stored is the truth; drop any preview on top. */
          clearColourPreview();
          AurionTheme.apply();
          repaintChartsForTheme();
        },
      });
    });

    panel.addEventListener("click", (e) => {
      const b = e.target.closest("[data-colclear]");
      if (!b) return;
      AurionTheme.edit({ [b.dataset.colclear]: "" });
      renderSettingsKnobs();
      repaintChartsForTheme();
    });
    const reset = $("knob-reset");
    if (reset) reset.onclick = () => {
      const name = themeName(AurionTheme.effective());
      AurionTheme.reset();
      renderSettingsKnobs();
      toast(I18N.t("themes.reset_this_done", { name }));
    };
  }

  bindBackgroundPicture();
  bindCropStage();
}


/* ---------------------------------------------------------------------------
   Live colour preview.

   The point of previewing inside the app is to judge a colour against real
   content, so it has to be instant. Writing the derived variables as an
   INLINE style on <html> is what makes it instant: inline declarations beat
   every stylesheet without anything being rebuilt or re-parsed, so a drag
   costs one style recalculation instead of a full theme republish.

   Nothing here is stored. Whatever the trader settles on is written properly
   on commit, and clearColourPreview() takes the scaffolding back down.
   --------------------------------------------------------------------------- */
let previewVars = [];

function previewColour(key, hex) {
  /* Built on what is actually published, not on the edits alone. Every
     theme now ships a candle pair, so a preview that started from the
     edit list would have dropped the other half of the pair out of the
     declaration block for the duration of the drag. */
  const base = typeof AurionTheme.published === "function"
    ? AurionTheme.published(AurionTheme.effective())
    : AurionTheme.colours(AurionTheme.effective());
  const live = Object.assign({}, base, { [key]: hex });
  const css = AurionTheme.colourCss(live);
  clearColourPreview();
  const root = document.documentElement;
  css.split(";").forEach((decl) => {
    const i = decl.indexOf(":");
    if (i < 1) return;
    const name = decl.slice(0, i).trim();
    if (!name.startsWith("--")) return;
    root.style.setProperty(name, decl.slice(i + 1).trim());
    previewVars.push(name);
  });
}

function clearColourPreview() {
  const root = document.documentElement;
  previewVars.forEach((n) => root.style.removeProperty(n));
  previewVars = [];
}

/* ---------------------------------------------------------------------------
   Framing the trader's own picture.

   Dragging the picture is the whole interaction: the stage has the desk's
   own proportions, so what sits inside the frame is what ends up behind the
   panels. Zoom is a slider because a pinch gesture cannot be assumed on a
   desk machine, and the keyboard arrows do the same job for anyone not
   using a pointer.
   --------------------------------------------------------------------------- */
function syncCropStage() {
  const img = document.getElementById("bgpic-img");
  if (!img) return;
  const pic = AurionTheme.getBgImage();
  const c = AurionTheme.getBgCrop();
  img.style.backgroundImage = pic ? `url("${pic}")` : "none";
  img.style.backgroundSize = c.fit;
  img.style.backgroundPosition = `${c.x}% ${c.y}%`;
  img.style.transform = `scale(${c.zoom / 100})`;
  img.style.transformOrigin = `${c.x}% ${c.y}%`;
  const zoom = document.getElementById("bgpic-zoom");
  const zoomV = document.getElementById("bgpic-zoom-v");
  if (zoom) zoom.value = String(c.zoom);
  if (zoomV) zoomV.textContent = c.zoom + "%";
  document.querySelectorAll("[data-bgfit]").forEach((b) => {
    b.classList.toggle("on", b.dataset.bgfit === c.fit);
  });
}

function bindCropStage() {
  const stage = document.getElementById("bgpic-stage");
  if (!stage || stage.dataset.bound) return;
  stage.dataset.bound = "1";

  /* Dragging moves the focus point the OPPOSITE way to the pointer, because
     the trader is dragging the picture, not the window onto it - pulling the
     photo left has to reveal what is on its right. */
  let from = null;
  stage.addEventListener("pointerdown", (e) => {
    const c = AurionTheme.getBgCrop();
    from = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* older engines */ }
    stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", (e) => {
    if (!from) return;
    const r = stage.getBoundingClientRect();
    const nx = from.cx - ((e.clientX - from.x) / Math.max(1, r.width)) * 100;
    const ny = from.cy - ((e.clientY - from.y) / Math.max(1, r.height)) * 100;
    AurionTheme.setBgCrop({ x: nx, y: ny }, { silent: true });
    syncCropStage();
  });
  const end = () => {
    if (!from) return;
    from = null;
    stage.classList.remove("dragging");
    AurionTheme.setBgCrop({});     /* one real apply when the drag settles */
    markThemeEdited();
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  stage.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 2;
    const c = AurionTheme.getBgCrop();
    const map = {
      ArrowLeft: { x: c.x - step }, ArrowRight: { x: c.x + step },
      ArrowUp: { y: c.y - step }, ArrowDown: { y: c.y + step },
    };
    if (!map[e.key]) return;
    e.preventDefault();
    AurionTheme.setBgCrop(map[e.key]);
    syncCropStage();
    markThemeEdited();
  });

  const zoom = document.getElementById("bgpic-zoom");
  if (zoom) {
    zoom.addEventListener("input", () => {
      AurionTheme.setBgCrop({ zoom: Number(zoom.value) }, { silent: true });
      syncCropStage();
    });
    zoom.addEventListener("change", () => { AurionTheme.setBgCrop({}); markThemeEdited(); });
  }
  document.querySelectorAll("[data-bgfit]").forEach((b) => {
    b.addEventListener("click", () => {
      AurionTheme.setBgCrop({ fit: b.dataset.bgfit });
      syncCropStage();
      markThemeEdited();
    });
  });
  const re = document.getElementById("bgpic-recentre");
  if (re) re.addEventListener("click", () => {
    AurionTheme.resetBgCrop();
    syncCropStage();
    markThemeEdited();
  });
}

/* The trader's own background picture.

   It never leaves the machine: the file is read in the page, scaled down and
   kept in this browser's storage. Scaling is not cosmetic - a modern phone
   photo is several megabytes, and storage rejects that outright, so an
   unscaled picture would simply fail to stick. 1920px on the long edge is
   more than a desk background ever shows. */
const BG_MAX_EDGE = 1920;

function bindBackgroundPicture() {
  const file = $("bgpic-file");
  const pick = $("bgpic-pick");
  const clear = $("bgpic-clear");
  const dim = $("bgpic-dim");
  if (pick && file) pick.onclick = () => file.click();

  if (file) file.onchange = () => {
    const f = file.files && file.files[0];
    file.value = "";
    if (!f) return;
    shrinkImage(f, BG_MAX_EDGE).then((dataUrl) => {
      AurionTheme.setBgImage(dataUrl);
      // Choosing a picture means wanting to see it; selecting the backdrop
      // by hand afterwards would be a step with only one sensible answer.
      // wall:none goes with it, or whichever shipped photograph was
      // already chosen stays layered over the one just uploaded.
      AurionTheme.edit({ bg: "photo", wall: "none" }, { keep: true });
      renderSettingsKnobs();
      markThemeCards();
      toast(I18N.t("themes.bg_image_set"));
    }).catch(() => toast(I18N.t("themes.bg_image_bad")));
  };

  if (clear) clear.onclick = () => {
    AurionTheme.setBgImage("");
    if (AurionTheme.knobs().bg === "photo") AurionTheme.edit({ bg: "flat" }, { keep: true });
    renderSettingsKnobs();
    markThemeCards();
  };

  if (dim) dim.oninput = () => {
    AurionTheme.setBgDim(Number(dim.value));
    const out = $("bgpic-dim-v");
    if (out) out.textContent = dim.value + "%";
  };
}

/** Read a picture file, scale its long edge down to max, return a data URL. */
function shrinkImage(fileObj, max) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("unreadable"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("not an image"));
      img.onload = () => {
        try {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const cv = document.createElement("canvas");
          cv.width = w; cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          // JPEG, not PNG: a photograph as PNG is several times larger and
          // storage is the binding limit here, not fidelity.
          resolve(cv.toDataURL("image/jpeg", 0.82));
        } catch (err) { reject(err); }
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(fileObj);
  });
}

/* Warn, do not forbid.

   A trader is allowed to make a choice we would not, but silently shipping
   an unreadable desk is a different thing: this says so and leaves the
   colour alone. The threshold is on perceived brightness rather than on a
   full contrast ratio, because the warning is about "can you read this at a
   glance", and the two colours being compared are a large text colour and
   the surface right behind it. */
function warnOnContrast() {
  const warn = $("col-warn");
  if (!warn || typeof AurionTheme === "undefined") return;
  const c = AurionTheme.colours(AurionTheme.effective());
  const hex = (v) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(v || ""));
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const luma = (x) => (0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2]) / 255;
  const ink = hex(c.ink) || hex(themeColourNow("ink"));
  const panel = hex(c.panel) || hex(themeColourNow("panel"));
  warn.hidden = !(ink && panel && Math.abs(luma(ink) - luma(panel)) < 0.28);
}

/** Keep the "edited" tag beside the builder heading honest. */
function markThemeEdited() {
  const line = $("knob-editing");
  if (!line || typeof AurionTheme === "undefined") return;
  const current = AurionTheme.effective();
  line.innerHTML = esc(I18N.t("themes.editing", { name: themeName(current) }))
    + (AurionTheme.edited(current) ? ` \u00B7 <b>${esc(I18N.t("themes.edited_tag"))}</b>` : "");
}

/* After a reset the sliders are stale. Only their values are rewritten - the
   panel itself stays, so focus and scroll stay with it. */
/* Mark the selected wallpaper, and keep every tile showing the cut that
   matches the mode in force - a light desk must not advertise the night
   version of a picture it is about to load in daylight. */
/* Does the wallpaper the desk is currently asking for actually load?

   Every value in this chain can be correct while nothing appears on screen -
   the URL resolves, the variable is published, the rule wins the cascade,
   and the browser still gets a 404 or an HTML error page where it expected
   a JPEG. That failure is invisible by design: an unloadable
   background-image just paints nothing.

   So it is checked, and said out loud with the path that was tried. A
   trader who sees "this picture could not be loaded" can report something
   useful; a trader looking at an unchanged desk cannot. */
function verifyWallpaper() {
  const box = document.getElementById("wall-warn");
  if (!box || !window.AurionTheme) return;
  const current = AurionTheme.effective();
  const choice = AurionTheme.wall(current);
  const hide = () => { box.hidden = true; box.innerHTML = ""; };

  /* "" hands the theme its own picture and "none" asks for bare colour;
     neither is a URL this check can meaningfully test. */
  if (!choice || choice === "none") return hide();

  const light = document.documentElement.dataset.theme === "light";
  const rel = AurionTheme.wallUrl(choice, light);
  if (!rel) return hide();
  const url = AurionTheme.assetUrl ? AurionTheme.assetUrl(rel) : rel;

  const probe = new Image();
  probe.onload = hide;
  probe.onerror = () => {
    box.hidden = false;
    box.innerHTML =
      `<span>${esc(I18N.t("themes.wall_missing"))}</span>` +
      `<code>${esc(url)}</code>`;
  };
  probe.src = url;
}

function markWallTiles() {
  const walls = $("knob-walls");
  if (!walls || !window.AurionTheme) return;
  const current = AurionTheme.effective();
  /* The same rule the tiles were built with: the trader's own picture is
     the "photo" backdrop rather than a wallpaper id, and when it is in
     force it is the selected tile. Marking from wall() alone would
     unmark it on every re-render and the gallery would claim nothing
     was chosen while the picture was plainly on screen. */
  const chosen = AurionTheme.knobs().bg === "photo" && AurionTheme.getBgImage()
    ? "photo" : AurionTheme.wall(current);
  const light = document.documentElement.dataset.theme === "light";
  walls.querySelectorAll("[data-wallpick]").forEach((b) => {
    const value = b.dataset.wallpick;
    const on = value === chosen;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
    // "" is the theme's own picture, which is named after the theme itself.
    if (value === "photo") return;   // painted from the data URL, not from a file on disk
    const name = value === "" ? AurionTheme.themeWall(current) : value;
    /* assetUrl again - see tileUrl() in themeBuilderHtml. A tile that
       is re-marked must not lose the picture the tile that was built
       had. */
    const rel = AurionTheme.wallUrl(name, light);
    const url = rel && AurionTheme.assetUrl ? AurionTheme.assetUrl(rel) : rel;
    const art = b.querySelector(".wall-art");
    if (art && url) art.style.backgroundImage = `url("${url}")`;
    else if (art && value === "") art.style.backgroundImage = "";
  });
}

function renderSettingsKnobs() {
  if (typeof AurionTheme === "undefined") return;
  const k = AurionTheme.knobs();
  document.querySelectorAll("[data-knob]").forEach((slider) => {
    const key = slider.dataset.knob;
    if (k[key] === undefined) return;
    slider.value = k[key];
    const out = $("knob-v-" + key);
    if (out) {
      const suffix = key === "blur" || key === "radius" ? "px" : "%";
      out.textContent = key === "motion" && Number(k[key]) === 0
        ? I18N.t("themes.motion_off") : k[key] + suffix;
    }
  });

  markWallTiles();
  verifyWallpaper();

  const picture = AurionTheme.getBgImage();

  /* The trader's picture now has its own framing panel instead of a tile. */
  const frame = $("bgpic-frame");
  if (frame) {
    const onPhoto = Boolean(picture) && k.bg === "photo";
    frame.hidden = !onPhoto;
    if (onPhoto) syncCropStage();
  }
  const clearBtn = $("bgpic-clear");
  if (clearBtn) clearBtn.hidden = !picture;

  const colours = AurionTheme.colours(AurionTheme.effective());
  document.querySelectorAll("[data-colour]").forEach((sw) => {
    const key = sw.dataset.colour;
    sw.style.background = colours[key] || themeColourNow(key);
    const row = sw.closest("[data-colrow]");
    const clear = row && row.querySelector("[data-colclear]");
    if (clear) clear.hidden = !colours[key];
  });
  const font = $("knob-font");
  if (font) font.value = colours.font || "theme";
  const fx = $("knob-fx");
  if (fx) fx.value = AurionTheme.fx(AurionTheme.effective());
  warnOnContrast();

  const thumb = $("bgpic-thumb");
  if (thumb) thumb.style.backgroundImage = picture ? `url("${picture}")` : "";
  const clear = $("bgpic-clear");
  if (clear) clear.hidden = !picture;
  const dim = $("bgpic-dim");
  if (dim) dim.value = AurionTheme.getBgDim();
  const dimOut = $("bgpic-dim-v");
  if (dimOut) dimOut.textContent = AurionTheme.getBgDim() + "%";

  const reset = $("knob-reset");
  if (reset) reset.textContent = I18N.t("themes.reset_this", { name: themeName(AurionTheme.effective()) });
  markThemeEdited();
  paintCustomPreview();
}

function appearanceCardsHtml() {
  if (typeof AurionSkin === "undefined") return "";
  const perf = AurionSkin.getPerfMode();
  const accent = AurionSkin.getAccent();
  // Freemium wears the accent its theme was designed with. The row still shows
  // every colour - a locked door you cannot see is just a wall.
  const accentOpen = themesUnlocked();
  /* The trader's own accent sits at the end of the shipped ones. It is a
     flat colour: the gradient that briefly lived here has been removed by
     request. */
  const customAcc = AurionSkin.customAccent();
  const customSwatch = `
    <button type="button" class="accent-dot accent-custom${accent === "custom" ? " on" : ""}"
            data-accent-custom="1" aria-haspopup="dialog"
            aria-label="${esc(I18N.t("themes.accent_custom"))}"
            title="${esc(I18N.t("themes.accent_custom"))}"
            style="background:${esc(customAcc || "#3ee0c4")}"></button>`;

  const swatches = Object.keys(AurionSkin.ACCENTS).map((id) => {
    const c = AurionSkin.ACCENTS[id];
    return `<button type="button" class="accent-dot ${id === accent ? "on" : ""}" data-accent="${id}"
              title="${id}" aria-label="${id}" aria-pressed="${id === accent}"
              ${accentOpen ? "" : 'data-locked="1"'}
              style="background:linear-gradient(135deg, ${c[0]}, ${c[2]})"></button>`;
  }).join("") + (accentOpen ? customSwatch : "");

  return `
      <h3 class="set-h">${I18N.t("themes.title")}</h3>
      ${themesGalleryHtml()}

      <div class="card" style="margin-top:14px">
        <p class="sub" style="margin:0 0 6px">${I18N.t("settings.accent")}
          ${accentOpen ? "" : `<span class="pill no">${I18N.t("themes.premium_tag")}</span>`}</p>
        <div class="accent-row${accentOpen ? "" : " is-locked"}" id="set-accents">${swatches}</div>
        <p class="sub" style="margin:8px 0 0">${accentOpen ? I18N.t("settings.accent_hint")
          : `${I18N.t("settings.accent_locked")} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a>`}</p>
      </div>

      <div class="card" style="margin-top:14px">
        <p class="sub" style="margin:0 0 6px">${I18N.t("settings.perf")}</p>
        <div class="lang-pills" id="set-perf">
          <button type="button" data-perfbtn="auto" class="${perf === "auto" ? "on" : ""}">${I18N.t("settings.perf_auto")}</button>
          <button type="button" data-perfbtn="rich" class="${perf === "rich" ? "on" : ""}">${I18N.t("settings.perf_rich")}</button>
          <button type="button" data-perfbtn="fast" class="${perf === "fast" ? "on" : ""}">${I18N.t("settings.perf_fast")}</button>
        </div>
        <p class="sub" style="margin:8px 0 0">${I18N.t("settings.perf_hint")}
          <b id="set-perf-now">${perfNowLabel()}</b></p>
      </div>`;
}

function perfNowLabel() {
  if (typeof AurionSkin === "undefined") return "";
  return AurionSkin.effectivePerf() === "fast"
    ? I18N.t("settings.perf_now_fast") : I18N.t("settings.perf_now_rich");
}

function markAppearancePills() {
  if (typeof AurionSkin === "undefined") return;
  const perf = AurionSkin.getPerfMode(), accent = AurionSkin.getAccent();
  document.querySelectorAll("[data-accent]").forEach((b) => {
    const on = b.dataset.accent === accent;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  /* The trader's own swatch is marked by data-accent-custom, not
     data-accent, so the loop above never touched it: picking a shipped
     accent left the custom dot still showing as selected until the whole
     settings page happened to be re-rendered, and two accents appeared
     to be in force at once. */
  document.querySelectorAll("[data-accent-custom]").forEach((b) => {
    const on = accent === "custom";
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    const hex = AurionSkin.customAccent();
    if (hex) b.style.background = hex;
  });
  document.querySelectorAll("[data-perfbtn]").forEach((b) => b.classList.toggle("on", b.dataset.perfbtn === perf));
  const now = $("set-perf-now");
  if (now) now.textContent = perfNowLabel();
}

/* Put the trader's own colour in force and make every control that shows
   the accent agree with it. One place, because this now runs from three
   callers - the click that selects custom, every frame of the drag, and
   the commit - and they were drifting apart. */
function applyCustomAccent(hex, dot) {
  if (typeof AurionSkin === "undefined") return;
  const applied = AurionSkin.setCustomAccent(hex);
  if (!applied) return;
  if (dot) dot.style.background = applied;
  /* The accent belongs to the theme being edited, exactly as a shipped
     one does, or it is lost the next time that theme is applied. */
  if (typeof AurionTheme !== "undefined") {
    AurionTheme.edit({ accent: "custom" }, { silent: true });
  }
  markAppearancePills();
  paintCustomPreview();
}

function bindAppearance() {
  if (typeof AurionSkin === "undefined") return;

  const accents = $("set-accents");
  if (accents) accents.onclick = (e) => {
    const custom = e.target.closest("[data-accent-custom]");
    if (custom) {
      /* Pressing this dot selects the trader's own accent. It used to do
         nothing but open the picker, so coming back from a shipped accent
         took a click to open it, a drag to move off the colour that was
         already stored, and a drag back - three gestures to re-apply a
         colour the desk had remembered all along. Selecting it is now the
         click; the picker that follows is for changing it. */
      const startHex = AurionSkin.customAccent() || "#3ee0c4";
      applyCustomAccent(startHex, custom);
      AurionPicker.open({
        value: startHex,
        anchor: custom,
        title: I18N.t("themes.accent_custom"),
        swatches: Object.keys(AurionSkin.ACCENTS).map((id) => AurionSkin.ACCENTS[id][0]).slice(0, 12),
        onInput(hex) {
          /* The accent is a handful of variables, so the honest apply is
             cheap enough to run on every frame - and the dot has to move
             with the drag, not wait for it to end. */
          applyCustomAccent(hex, custom);
        },
        onCommit(hex) {
          applyCustomAccent(hex, custom);
          renderSettingsKnobs();
          repaintChartsForTheme();
        },
      });
      return;
    }

    const b = e.target.closest("[data-accent]");
    if (!b) return;
    if (b.dataset.locked) { toast(I18N.t("themes.locked_toast")); show("upgrade"); return; }
    /* No veil. By request, and this is the second time it has been
       asked for: an accent is a handful of CSS variables, not a theme
       swap, and covering the desk for the best part of a second to
       change them makes the quickest choice on the page feel like the
       slowest. The cover also hid the very thing being judged. Every
       accent - shipped here, and the trader's own in the branch above -
       now lands on the frame it is clicked on.
       The order below is what makes that true: the variables first, so
       the page restyles immediately, then the controls that describe
       the choice, then the canvases, which repaint only when asked. */
    /* A shipped accent and a custom one cannot both be in force. */
    AurionSkin.setCustomAccent("");
    AurionSkin.setAccent(b.dataset.accent);
    // Picking an accent is part of building the theme, whichever theme
    // it is, so it is remembered with the rest of that theme's knobs
    // rather than being reset the next time the theme is applied.
    // keep:true: an accent must not turn Velvet into Custom either.
    if (typeof AurionTheme !== "undefined") {
      AurionTheme.edit({ accent: b.dataset.accent }, { silent: true, keep: true });
    }
    markAppearancePills();
    paintCustomPreview();
    // The chart reads its colours once when it paints, so it has to be asked.
    repaintChartsForTheme();
  };

  bindThemesGallery();

  const perf = $("set-perf");
  if (perf) perf.onclick = (e) => {
    const b = e.target.closest("[data-perfbtn]"); if (!b) return;
    /* Performance mode turns the desk's blur and shadows on or off, which
       is as big a visual change as a theme swap, so it gets the same
       cover. */
    morphTheme(() => {
      AurionSkin.setPerfMode(b.dataset.perfbtn);
      // Re-marking in place, not re-rendering: a full settings re-render
      // was rebuilding the tab and losing the pressed state until you
      // navigated away.
      markAppearancePills();
    }, { title: I18N.t("ui.switch_mode") });
  };
}

/* The chart canvases read their colours once, so an accent or skin change has
   to ask them to redraw - the same thing a theme switch already does. */
/* Kept as the name the theme editor calls, but it now goes through
   refreshChartPalette.

   This used to redraw the chart without telling charts.js its colours
   had moved, so every repaint re-read the SAME cached palette: the bars
   were rebuilt faithfully in the old colours and picking a new candle
   colour appeared to do nothing at all. */
function repaintChartsForTheme() {
  refreshChartPalette();
}

/* Closes the pinned calendar day card, wherever we are. Safe to call when the
   calendar has never been opened. */
/* ===========================================================================
   Signal notifications
   ===========================================================================
   A signal is the one event a trader must not miss, and until now it only
   changed a number on a panel they might not be looking at. It now announces
   itself three ways, in order of how much attention it can command:

     1. in the desk, as a card that says what to do and can open the chart;
     2. on the Windows desktop, but only when the window cannot be seen -
        a toast for something already on screen is just noise;
     3. by raising the window when that toast is clicked.

   The host (installer/window) provides the second and third; if the desk is
   open in a plain browser instead, the first still works.
   =========================================================================== */

function signalLots(sig) {
  const v = Number(sig.volume || sig.lots || sig.lot || 0);
  return v > 0 ? v : null;
}

function signalPrice(sig, key) {
  const v = Number(sig[key] || 0);
  return v > 0 ? v : null;
}

/** The one-line summary used by the card, the toast and the log. */
function signalHeadline(sig) {
  const side = String(sig.action || sig.side || "").toLowerCase();
  const verb = side === "sell" ? I18N.t("signal.sell") : I18N.t("signal.buy");
  return `${verb} ${sig.symbol || ""}`.trim();
}

function signalDetail(sig) {
  const bits = [];
  const lots = signalLots(sig);
  // The entry comes first. It is the only number that is useless a minute
  // later, so burying it behind the lot size was the wrong order.
  const entry = signalPrice(sig, "entry") || signalPrice(sig, "price");
  const sl = signalPrice(sig, "sl");
  const tp = signalPrice(sig, "tp");
  if (entry) bits.push(`${I18N.t("signal.entry")} ${price(entry, sig.symbol)}`);
  if (sl) bits.push(`${I18N.t("signal.sl")} ${price(sl, sig.symbol)}`);
  if (tp) bits.push(`${I18N.t("signal.tp")} ${price(tp, sig.symbol)}`);
  if (lots) bits.push(`${I18N.t("signal.lots")} ${fmt(lots, 2)}`);
  if (sig.confidence) bits.push(`${I18N.t("signal.confidence")} ${Math.round(Number(sig.confidence) * 100)}%`);
  return bits.join(" · ");
}

/** "from king" — which strategy is responsible for this mark. */
function signalSource(sig) {
  const name = String(sig.strategy || (sig.extra && sig.extra.strategy) || "");
  return name ? `${I18N.t("signal.from_strategy")} ${strategyLabel(name)}` : "";
}

function announceSignal(sig) {
  if (!sig || typeof sig !== "object") return;
  const action = String(sig.action || sig.side || "").toLowerCase();
  if (!["buy", "sell", "market"].includes(action)) return;

  // The same signal can arrive twice - the bus republishes on reconnect - and
  // a duplicate toast for a trade you already saw is worse than none.
  // `armed` is part of the identity: "seen but not sent" and "sent" are
  // two different pieces of news about the same setup, and collapsing
  // them would silence whichever arrived second.
  const key = [sig.ts, sig.symbol, action, sig.volume, sig.sl, sig.tp, sig.armed].join("|");
  if (S._lastSignalKey === key) return;
  S._lastSignalKey = key;

  const prefs = notifyPrefs();
  /* A signal is an entry the desk is telling you about, so it is
     announced exactly like one: the same chime, the same card, the same
     Windows toast, under the same switches.

     Reported: nothing appeared when the system signalled, and then the
     moment a trade was opened by hand every missed signal arrived at
     once in a stack. That is this path having been written as a
     quieter cousin of the trade path - no sound, no un-hiding of the
     stack, no expiry. The cards were being built and prepended into a
     container that ships hidden and that only pushTradeCard ever
     un-hid, so they were on the page and invisible until a manual
     trade switched the light on and revealed the whole backlog. */
  playSound(prefs.entry, prefs.volume, "entry");
  pushSignalCard(sig);
  if (prefs.windows) notifyHost(sig);
}

/* The prop verdict on one order, announced both ways.
 *
 * Asked for: tell me when the prop rules stop a trade, and tell me when
 * they let one through. Only the refusal used to leave a trace, and it
 * left it in the robot log - a page nobody has open while they are
 * watching a chart - so "prop is eating my trades" and "prop is quietly
 * doing its job" looked identical from the desk.
 *
 * A pass is information, not an alarm: card only, no chime, so the
 * sounds that mean a real fill keep meaning it. A refusal takes the
 * ordinary notice sound, because a trade that did not happen is the
 * expensive one to miss. */
function announcePropCheck(d) {
  if (!d || typeof d !== "object") return;
  const key = [d.ts, d.symbol, d.side, d.volume, d.ok, d.why].join("|");
  if (S._lastPropCheckKey === key) return;
  S._lastPropCheckKey = key;
  const stack = $("notify-stack");
  if (!stack) return;
  stack.hidden = false;
  const ok = Boolean(d.ok);
  const prefs = notifyPrefs();
  if (!ok) playSound(prefs.notice, prefs.volume, "notice");
  const id = "prop-" + (d.ts || Date.now());
  const card = document.createElement("article");
  card.className = "notify-card prop-card " + (ok ? "is-pass" : "is-block");
  card.setAttribute("data-nid", id);
  const line = [String(d.side || "").toUpperCase(), d.symbol || "", d.volume ? String(d.volume) : ""]
    .filter(Boolean).join(" ");
  card.innerHTML =
    `<button type="button" class="n-x" data-nx="${esc(id)}" aria-label="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>` +
    `<h4>${esc(I18N.t(ok ? "notify.prop_pass" : "notify.prop_stop"))}</h4>` +
    `<p class="sub">${esc(line)}</p>` +
    (ok ? "" : `<p class="sub n-only">${esc(String(d.why || ""))}</p>`);
  stack.prepend(card);
  logNotice({
    id, kind: ok ? "pass" : "block",
    title: I18N.t(ok ? "notify.prop_pass" : "notify.prop_stop"),
    body: line, extra: ok ? "" : String(d.why || ""), symbol: d.symbol || "",
  });
  bindDismiss(card);
  while (stack.children.length > 4) stack.lastElementChild.remove();
  autoDismiss(card);
}

function documentHidden() {
  try {
    // The host tells us when its window is minimised; the Page Visibility API
    // does not fire for a minimised WebView2, only for a hidden tab.
    if (window.__aurionWindowHidden) return true;
    return document.visibilityState === "hidden";
  } catch (e) {
    return false;
  }
}

/** Hand the signal to the desktop host, which owns the Windows toast. */
function notifyHost(sig) {
  try {
    const bridge = window.chrome && window.chrome.webview;
    if (!bridge || typeof bridge.postMessage !== "function") return;
    bridge.postMessage(JSON.stringify({
      type: "signal",
      title: signalHeadline(sig),
      body: signalDetail(sig),
      symbol: sig.symbol || "",
      timeframe: sig.timeframe || S.timeframe || "",
      // Echoed back on click so the desk can pin the exact mark, not just
      // the symbol - the Windows toast is a round trip through the host.
      time: sig.time || sig.ts || "",
      side: String(sig.action || sig.side || "").toLowerCase(),
    }));
  } catch (e) {
    /* no host: the in-desk card is the whole notification */
  }
}

/* ---------------------------------------------------------------- sounds
 *
 * Entries and exits are the two moments a trader wants to hear about
 * while they are looking at something else. Everything else - a status
 * change, a reconnect, a saved setting - is silent and stays inside the
 * desk, because a robot that chimes at every heartbeat gets muted, and a
 * muted robot is one that cannot tell you it has just opened a trade.
 *
 * The tones are synthesized rather than shipped as audio files: no megabytes
 * in the installer, nothing to go missing, and a sound that works the same
 * whether the desk is served from the engine, from a folder or offline.
 */
const SOUNDS = {
  none:   null,
  chime:  { steps: [[880, 0.00, 0.12], [1320, 0.10, 0.18]], wave: "sine" },
  ding:   { steps: [[1568, 0.00, 0.22]], wave: "sine" },
  rise:   { steps: [[523, 0.00, 0.10], [659, 0.08, 0.10], [784, 0.16, 0.20]], wave: "triangle" },
  fall:   { steps: [[659, 0.00, 0.12], [523, 0.10, 0.12], [392, 0.20, 0.26]], wave: "triangle" },
  alert:  { steps: [[440, 0.00, 0.10], [440, 0.16, 0.10]], wave: "square" },
  soft:   { steps: [[330, 0.00, 0.26]], wave: "sine" },
};
const SOUND_NAMES = Object.keys(SOUNDS);

/* `notice` is the ordinary-notification slot: the toasts the desk raises for
   a saved setting, a reconnect, a refused action. It used to be silent by
   design, on the reasoning that a robot which chimes at every heartbeat
   gets muted. The user asked for it to be audible, so it is - but quietly
   (a single soft tone), rate-limited below so a burst of toasts cannot
   machine-gun, and settable to Silent like every other slot. */
const NOTIFY_DEFAULTS = { entry: "chime", profit: "rise", loss: "fall", notice: "soft", volume: 0.6, windows: true };

/* Every slot the trader can assign a sound to, and the built-in tone each
   one falls back to if a custom file is chosen and later goes missing. */
const SOUND_SLOTS = ["entry", "profit", "loss", "notice"];


function notifyPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem("aurion.notify") || "{}");
    const saved = raw && typeof raw === "object" ? raw : {};
    const out = { ...NOTIFY_DEFAULTS, ...saved };
    for (const key of SOUND_SLOTS) {
      /* "file" was a per-slot choice back when a build could ship one
         opaque recording per event. The sounds are now named -- bell,
         ding, rise, fall, alert, soft -- and each name is itself a file
         in the source tree, so there is nothing left for a separate
         "file" option to mean. Anything saved under the old scheme
         falls back to the slot's default rather than going dead. */
      if (!SOUND_NAMES.includes(out[key])) out[key] = NOTIFY_DEFAULTS[key];
    }
    out.volume = Math.min(1, Math.max(0, Number(out.volume) || 0));
    out.windows = out.windows !== false;
    return out;
  } catch (e) {
    return { ...NOTIFY_DEFAULTS };
  }
}

function saveNotifyPrefs(patch) {
  const next = { ...notifyPrefs(), ...(patch || {}) };
  localStorage.setItem("aurion.notify", JSON.stringify(next));
  return next;
}

/* ------------------------------------------------- sound files in the build
 *
 * The built-in tones are synthesized, which is why they cost nothing and
 * cannot go missing. A product sound is a file, and it is shipped with the
 * build rather than uploaded from the desk: the person choosing the sounds
 * is the one assembling the installer, the choice should be the same on
 * every machine the product is installed on, and a per-machine upload
 * would mean every customer hears something different.
 *
 * The files are named after the SOUND, not after the event. That is the
 * whole point: there are six sounds the desk knows about, every slot
 * picks one of them by name, and each name is one file in the source
 * tree. Drop Ogg Vorbis files into apps/web/assets/sounds/:
 *
 *     chime.ogg     bell            (fa: زنگ)
 *     ding.ogg      ding            (fa: دینگ)
 *     rise.ogg      bullish / up    (fa: صعودی)
 *     fall.ogg      bearish / down  (fa: نزولی)
 *     alert.ogg     warning         (fa: هشدار)
 *     soft.ogg      gentle          (fa: ملایم)
 *
 * Nothing else is needed - no manifest to edit and no rebuild. A sound
 * whose file is present plays that file wherever it is selected; a sound
 * whose file is absent falls back to its synthesized tone, so the desk
 * is never silent just because a file has not been added yet. Files are
 * fetched once at boot and decoded on first use, so a burst of
 * notifications does not re-read them.
 */
const SOUND_DIR = "assets/sounds/";
/** sound name -> { url, bytes, buffer } for whatever is in the source. */
const SOUND_FILES = new Map();

/** The shared AudioContext, created on demand. */
function audioCtx() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  // One context for the life of the page. Browsers cap how many a page may
  // create, and a desk that runs for a week would hit it.
  if (!S._audio) S._audio = new Ctx();
  // Autoplay policy parks the context until the user has interacted;
  // resuming is a no-op once it is already running.
  if (S._audio.state === "suspended") S._audio.resume().catch(() => {});
  return S._audio;
}

function soundFileUrl(name) {
  const rel = SOUND_DIR + name + ".ogg";
  try {
    if (typeof AurionTheme !== "undefined" && AurionTheme.assetUrl) return AurionTheme.assetUrl(rel);
  } catch { /* fall through to the relative form */ }
  return rel;
}

/** The six sounds that can be backed by a file. "none" is silence. */
const SOUND_FILE_NAMES = SOUND_NAMES.filter((n) => n !== "none");

/**
 * Find out which sounds this source tree actually carries.
 *
 * A missing file is the normal case, not an error: that sound simply
 * keeps its synthesized tone. Only the bytes are fetched here - the
 * decode happens on first play - so six absent files cost six 404s at
 * boot and nothing else.
 */
async function loadSoundFiles() {
  await Promise.all(SOUND_FILE_NAMES.map(async (name) => {
    const url = soundFileUrl(name);
    try {
      const res = await fetch(url, { cache: "force-cache" });
      if (!res || !res.ok) return;
      const bytes = await res.arrayBuffer();
      // A dev server that answers 404s with index.html would otherwise
      // register an HTML page as a sound.
      if (!bytes || bytes.byteLength < 64) return;
      SOUND_FILES.set(name, { url, bytes, buffer: null });
    } catch { /* no file for this sound in this tree */ }
  }));
}

async function soundFileBuffer(name) {
  const rec = SOUND_FILES.get(name);
  if (!rec) return null;
  if (rec.buffer) return rec.buffer;
  const ctx = audioCtx();
  if (!ctx) return null;
  try {
    // decodeAudioData detaches what it is given, so it gets a copy and the
    // original bytes stay available for the next decode.
    rec.buffer = await ctx.decodeAudioData(rec.bytes.slice(0));
    return rec.buffer;
  } catch {
    /* Present but not playable - a file that is not really Ogg Vorbis,
       or a truncated copy. Drop it rather than retry on every
       notification, and let the sound fall back to its tone. */
    SOUND_FILES.delete(name);
    return null;
  }
}

function playSoundFile(name, level) {
  soundFileBuffer(name).then((buf) => {
    const ctx = audioCtx();
    if (!buf || !ctx) return;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    gain.gain.value = Math.max(0.0001, level);
    src.connect(gain).connect(ctx.destination);
    src.start();
  }).catch(() => { /* a sound is not worth an exception */ });
}

/** Play one named tone. Never throws: a sound is not worth an exception. */
function playSound(name, volume, slot) {
  const level = volume === undefined ? notifyPrefs().volume : Number(volume) || 0;
  if (level <= 0) return;
  // A sound backed by a real file in the source plays that file. The
  // synthesized tone of the same name is the fallback for a tree where
  // the file has not been added.
  if (name !== "none" && SOUND_FILES.has(name)) { playSoundFile(name, level); return; }
  const spec = SOUNDS[name];
  if (!spec) return;
  try {
    const ctx = audioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const [freq, at, len] of spec.steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = spec.wave || "sine";
      osc.frequency.value = freq;
      // Shaped rather than switched: an instant start and stop on a pure
      // tone is a click, and a click is what makes a notification sound
      // cheap.
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * 0.28), now + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + at + len + 0.02);
    }
  } catch (e) {
    /* no audio device, or a context the browser will not give us */
  }
}

/* ------------------------------------------------------------- trade news */

function tradeHeadline(t) {
  const side = String(t.side || "").toUpperCase();
  const sym = t.symbol || "";
  if (t.kind === "entry") return `${I18N.t("notify.entry")} · ${side} ${sym}`;
  const key = t.result === "profit" ? "notify.exit_profit" : t.result === "loss" ? "notify.exit_loss" : "notify.exit_flat";
  return `${I18N.t(key)} · ${sym}`;
}

function tradeDetail(t) {
  const bits = [];
  if (t.volume) bits.push(`${fmt(t.volume, 2)} ${I18N.t("notify.lots")}`);
  if (t.kind === "entry" && t.price) bits.push(`@ ${price(t.price, t.symbol)}`);
  if (t.kind === "exit") bits.push(`${t.profit > 0 ? "+" : ""}${fmt(t.profit, 2)} ${esc(t.currency || "")}`.trim());
  if (t.strategy) bits.push(String(t.strategy));
  return bits.join(" · ");
}

/**
 * A trade opened or closed: say so out loud, on screen, and in Windows.
 *
 * Status changes deliberately do not come through here. They use toast(),
 * which is silent and never leaves the window - the user asked for the
 * difference and it is the right one: a notification that interrupts
 * should mean money has moved.
 */
function announceTrade(t) {
  if (!t || !t.kind) return;
  const prefs = notifyPrefs();
  const which = t.kind === "entry" ? "entry" : t.result === "loss" ? "loss" : "profit";
  if (t.kind === "exit" && t.result === "flat") {
    // A scratch is still an exit worth seeing, but it is not news.
    playSound(prefs.entry === "none" ? "none" : "soft", prefs.volume);
  } else {
    playSound(prefs[which], prefs.volume, which);
  }
  pushTradeCard(t);
  if (prefs.windows) notifyHostTrade(t);
}

function pushTradeCard(t) {
  const stack = $("notify-stack");
  if (!stack) return;
  stack.hidden = false;
  const id = "trade-" + (t.ticket || Date.now());
  const tone = t.kind === "entry" ? "is-entry" : t.result === "loss" ? "is-loss" : "is-profit";
  const card = document.createElement("article");
  card.className = "notify-card trade-card " + tone;
  card.setAttribute("data-nid", id);
  card.innerHTML =
    `<button type="button" class="n-x" data-nx="${esc(id)}" aria-label="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>` +
    `<h4>${esc(tradeHeadline(t))}</h4>` +
    `<p class="sub">${esc(tradeDetail(t))}</p>`;
  stack.prepend(card);
  /* ...and into the bell, so a trader who was looking at a chart for
     the five seconds this card was up can still read it. */
  logNotice({
    id, kind: t.kind === "entry" ? "entry" : (t.result === "loss" ? "loss" : "profit"),
    title: tradeHeadline(t), body: tradeDetail(t), symbol: t.symbol || "",
  });
  /* Local card: dismissing it is a removal, not a request. Routing it
     through the server dismissal is what used to clear the whole stack. */
  bindDismiss(card);
  while (stack.children.length > 4) stack.lastElementChild.remove();
  autoDismiss(card);
}

/** The Windows toast, via the desktop host. Entries and exits only. */
function notifyHostTrade(t) {
  try {
    const bridge = window.chrome && window.chrome.webview;
    if (!bridge || typeof bridge.postMessage !== "function") return;
    bridge.postMessage(JSON.stringify({
      type: "trade",
      title: tradeHeadline(t),
      body: tradeDetail(t),
      symbol: t.symbol || "",
      timeframe: S.timeframe || "",
      level: t.kind === "exit" && t.result === "loss" ? "warning" : "info",
    }));
  } catch (e) {
    /* running in a plain browser: the on-screen card is the notification */
  }
}

function pushSignalCard(sig) {
  const stack = $("notify-stack");
  if (!stack) return;
  // The stack ships hidden and is hidden again whenever it empties, so
  // anything that puts a card in it has to turn it back on. Leaving
  // this out is what made signals invisible until something else -
  // a manual trade - happened to reveal the pile.
  stack.hidden = false;
  const side = String(sig.action || sig.side || "").toLowerCase();
  const id = "sig-" + (sig.ts || Date.now());
  const card = document.createElement("article");
  card.className = "notify-card signal-card " + (side === "sell" ? "is-sell" : "is-buy");
  card.setAttribute("data-nid", id);
  card.innerHTML =
    `<button type="button" class="n-x" data-nx="${esc(id)}" aria-label="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>` +
    `<h4>${esc(signalHeadline(sig))}</h4>` +
    `<p class="sub">${esc(signalDetail(sig) || I18N.t("signal.no_levels"))}</p>` +
    (signalSource(sig) ? `<p class="sub dim">${esc(signalSource(sig))}</p>` : "") +
    /* A setup the robot saw but will not send - disarmed, kill switch
       down, outside hours. It is announced exactly like any other
       signal, because missing it is the expensive outcome, but it must
       say so: somebody waiting for a fill that is never coming is worse
       off than somebody who was never told. */
    (sig.armed === false
      ? `<p class="sub n-only">${esc(I18N.t("signal.not_sent"))}${sig.why ? " — " + esc(String(sig.why)) : ""}</p>`
      : "") +
    `<button type="button" class="btn tiny" data-sig-open="${esc(sig.symbol || "")}"
             data-sig-tf="${esc(sig.timeframe || "")}">${esc(I18N.t("signal.open_ea_chart"))}</button>`;
  stack.prepend(card);
  logNotice({
    id, kind: "signal",
    title: signalHeadline(sig),
    body: signalDetail(sig) || I18N.t("signal.no_levels"),
    extra: signalSource(sig) || "",
    symbol: sig.symbol || "", timeframe: sig.timeframe || "", sig,
  });
  bindDismiss(card);

  // Signals stack up during a busy session; keep the newest few.
  while (stack.children.length > 4) stack.lastElementChild.remove();

  card.querySelector("[data-sig-open]").onclick = () => {
    openSignalChart(sig.symbol, sig.timeframe, sig);
    card.remove();
    if (stack.children.length === 0) stack.hidden = true;
  };

  /* Signal cards expire like everything else now: five seconds, paused
     for as long as the card is being hovered, pressed or held. They
     carry an entry price, which is the one number that is useless a
     minute later, and a card that never leaves turns the stack into a
     log nobody reads. */
  autoDismiss(card);
}

/**
 * Take the trader to the EA chart the signal is about.
 *
 * It used to open the Markets view, which is the symbol browser: the right
 * instrument, but a different chart from the one the EA is attached to, and
 * without the tools or the signal overlay. Clicking a notification should
 * land on the chart where the trade would be managed, with the signal that
 * sent you there already highlighted.
 */
function openSignalChart(symbol, timeframe, sig) {
  if (!symbol) { show("charts", { animate: true, closeMenu: true }); return; }
  // Remembered so bindChartDesk can pin the card once the signals for this
  // symbol have actually loaded - they are fetched asynchronously and are
  // not here yet at this point.
  S.pendingSignal = sig && typeof sig === "object" ? { ...sig, symbol } : null;
  // Landing on a chart with the overlay switched off would answer nothing,
  // so following a signal turns the signals back on.
  if (S.pendingSignal) {
    S.signalsEnabled = true;
    S.showSignals = true;
    localStorage.setItem("aurion.signalsEnabled", "1");
  }
  /* Full screen, like every other door into a chart.
   *
   * Reported: "when a buy or sell notification arrives and I press
   * 'go to the chart', that chart screen is not complete - it should
   * come up full screen, the way it does when I open a chart from the
   * chart list." It was the only caller not passing the flag, so the
   * same chart looked like a smaller, half-finished feature depending
   * on which door was used. */
  openChartDesk(symbol, timeframe || S.timeframe, { fullscreen: true });
  if (S.pendingSignal) fetchChartSignals(symbol, timeframe || S.timeframe);
}

/**
 * Put the card for a just-arrived signal on screen without the trader
 * having to find the arrow and hover it.
 *
 * Matched on time first and index second, because the replayed history and
 * the live bus number their bars differently; the time is the only identity
 * both agree on.
 */
function pinPendingSignal() {
  const want = S.pendingSignal;
  if (!want || !S.chart || typeof S.chart.pinSignal !== "function") return;
  const list = S.chartSignals || [];
  if (!list.length) return;
  const side = String(want.action || want.side || "").toLowerCase();
  const match =
    list.find((s) => want.time && s.time === want.time && s.type === side) ||
    list.filter((s) => s.type === side).slice(-1)[0] ||
    list[list.length - 1];
  if (match) S.chart.pinSignal(match);
  S.pendingSignal = null;
}

/* The host posts back when its toast is clicked, and tells us whether the
   window can currently be seen. */
function bindHostBridge() {
  try {
    const bridge = window.chrome && window.chrome.webview;
    if (!bridge || typeof bridge.addEventListener !== "function") return;
    bridge.addEventListener("message", (e) => {
      let msg = e.data;
      if (typeof msg === "string") {
        try { msg = JSON.parse(msg); } catch (err) { return; }
      }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "visibility") window.__aurionWindowHidden = Boolean(msg.hidden);
      if (msg.type === "open-signal") openSignalChart(msg.symbol, msg.timeframe, msg.time || msg.side ? msg : null);
      /* The window is closing AURION - the X, Alt+F4, the tray, or
         Windows itself ending the session. Say so here, on the desk,
         rather than leaving the trader looking at a live-looking
         screen that has in fact stopped being true. */
      if (msg.type === "shutdown") showShutdownScreen(msg.reason || "window");
      /* The X was pressed, and the window has handed the question
         over rather than putting a Windows box up in front of a
         Persian desk. Asked for in those words. It is the SAME
         question the power button asks - one wording, one modal, one
         answer - so it runs the same function. */
      if (msg.type === "ask-shutdown") quitAurion({ asked: "window" });
    });
  } catch (e) {
    /* running in a browser, not the desk window */
  }
}

/* ------------------------------------------------------------------ *
 * Quitting, and being told that you are quitting.
 *
 * Reported twice over. First: closing the window took the window away
 * and left the desk and the engine running, so "I quit AURION" and
 * "AURION is not running" were different statements. That half is
 * fixed in the host and in POST /api/shutdown. What was still missing
 * is this half - the desk said nothing at all while it happened. The
 * screen stayed exactly as it was, live-looking, for as long as the
 * stop took, over an engine that was already going down.
 *
 * So there is one screen for it, and everything that can stop AURION
 * raises it: the window's X, Alt+F4, the tray, Windows ending the
 * session, and the power button in the menu.
 *
 * It is deliberately not a modal. A modal can be dismissed, and this
 * is not a question - by the time it is up the answer has been given
 * and the engine is already being stopped. Nothing underneath it is
 * true any more, so nothing underneath it is reachable.
 * ------------------------------------------------------------------ */

/** True from the moment a shutdown starts. Nothing may undo it. */
function shuttingDown() { return Boolean(S._shuttingDown); }

function showShutdownScreen(reason) {
  S._shuttingDown = true;
  let veil = $("shutdown-veil");
  if (!veil) {
    veil = document.createElement("div");
    veil.id = "shutdown-veil";
    veil.className = "shutdown-veil";
    veil.setAttribute("role", "status");
    veil.setAttribute("aria-live", "polite");
    veil.innerHTML = `
      <div class="sd-card">
        <img class="sd-mark" src="icons/mark.png?v=desk46" alt="AURION" />
        <b class="sd-title" id="sd-title"></b>
        <small class="sd-sub" id="sd-sub"></small>
        <div class="sd-bar"><i></i></div>
      </div>`;
    (document.body || document.documentElement).appendChild(veil);
  }
  const title = $("sd-title");
  const sub = $("sd-sub");
  if (title) title.textContent = I18N.t("quit.stopping");
  if (sub) sub.textContent = I18N.t("quit.stopping_sub");
  veil.classList.remove("done");
  veil.hidden = false;
  /* The feed is part of what is stopping. Left running it reconnects
     against a dying desk and paints the engine light red behind the
     curtain, which is noise about a process that is meant to go. */
  try { if (S.live && typeof S.live.close === "function") S.live.close(); } catch { /* */ }
  /* Same for the pollers. They would spend the shutdown asking a desk
     that is closing its own server, and every one of those failures
     is a red light behind the curtain about a process that is meant
     to be going away. */
  try { if (S._poll) { clearInterval(S._poll); S._poll = null; } } catch { /* */ }
  try { if (S._engineWatch) { clearInterval(S._engineWatch); S._engineWatch = null; } } catch { /* */ }
  return veil;
}

/** The last thing this page says: it is over, and nothing is running. */
function showStoppedScreen() {
  const veil = showShutdownScreen("done");
  veil.classList.add("done");
  const title = $("sd-title");
  const sub = $("sd-sub");
  if (title) title.textContent = I18N.t("quit.stopped");
  if (sub) sub.textContent = I18N.t("quit.stopped_sub");
}

/**
 * Shut AURION down from inside AURION.
 *
 * The power button in the menu is the X on the window, reached from
 * the other side, and it must mean exactly the same thing: the desk
 * stops, the engine stops, the window closes. Anything less would be
 * a second, weaker kind of quit, and a trader would have no way of
 * knowing which one they had used.
 *
 * Asked first, because it is not undoable and the button lives in a
 * menu full of harmless ones. Then said, then done - in that order,
 * so the screen is up before the thing that paints it goes away.
 */
async function quitAurion(opts) {
  if (shuttingDown()) return;
  /* Tell the host the modal is up.
     Only when the host is the one asking: it cancelled its own close
     and is waiting a moment to find out whether this page is alive
     enough to ask at all. Without the acknowledgement it falls back
     to the Win32 box, which is the thing being replaced - and with
     it, a crashed page still closes, because the acknowledgement
     never arrives. */
  if (opts && opts.asked === "window") tellHost({ type: "ask-shutdown-shown" });
  const yes = await askConfirm({
    title: I18N.t("quit.title"),
    body: I18N.t("quit.body"),
    ok: I18N.t("quit.confirm"),
    danger: true,
  });
  /* "No" needs no reply. The host cancelled the close before it asked
     us, so silence leaves the window exactly where the trader wants
     it: open. */
  if (!yes) return;
  showShutdownScreen("desk");

  /* Inside the window, the host owns this: it has to stop AURION AND
     close itself, and a window left open over a stopped desk is the
     complaint in reverse. Posting the message gives it the same path
     as the X, minus the question we have just asked. */
  const host = tellHost({ type: "shutdown", reason: (opts && opts.asked) || "desk" });

  /* In a browser - or in a window whose host did not answer - the desk
     is asked directly. Doing this as well as the message would be
     harmless (the endpoint joins a shutdown already running rather
     than starting a second), but it is only reached when nothing else
     has, so that the host keeps ownership where it exists. */
  if (!host) {
    try { await API.post("/api/shutdown", { reason: "desk", hard: false }); }
    catch { /* a desk that cannot be asked may already be going */ }
  }
  await waitUntilStopped();
}

/**
 * Say something to the window hosting this page.
 *
 * Returns whether there was a host to say it to, which is the only
 * way the desk can tell the difference between running inside AURION
 * and running in a browser tab - and the two want different endings
 * to a shutdown.
 */
function tellHost(msg) {
  try {
    const bridge = window.chrome && window.chrome.webview;
    if (!bridge || typeof bridge.postMessage !== "function") return false;
    bridge.postMessage(JSON.stringify(msg));
    return true;
  } catch (e) {
    return false;
  }
}

/** Watch the desk until it stops answering, then say so. */
async function waitUntilStopped(budgetMs) {
  const deadline = Date.now() + (Number(budgetMs) || 40000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    let answering = false;
    try {
      const res = await fetch("/api/alive", { cache: "no-store" });
      answering = res.ok;
    } catch { answering = false; }
    if (!answering) { showStoppedScreen(); return true; }
  }
  /* It would not go. Said plainly rather than spinning for ever - the
     trader needs to know the product is still up, because they are
     about to be told the port is taken next time they start it. */
  const title = $("sd-title");
  const sub = $("sd-sub");
  if (title) title.textContent = I18N.t("quit.stuck");
  if (sub) sub.textContent = I18N.t("quit.stuck_sub");
  return false;
}


/* The calendar's hover peek is gone - a day is clicked now, and the click
   fills the day panel, which lives inside the view and leaves with it.

   This is kept, and still called on every view change, because the peek
   was parented to <body>: a desk left open across the update has one
   stranded on the page with no handler left to remove it. Calendar.unpin
   does the removal; this is the sweep for the case where calendar.js
   never loaded. */
function dismissCalendarCard() {
  document.getElementById("cal-tip")?.remove();
  try { if (window.Calendar && typeof Calendar.unpin === "function") Calendar.unpin(); } catch {}
}

/**
 * True when the renderer has already decided there will be no blur.
 *
 * The fast tier - picked by the trader or detected on a machine that
 * cannot afford thirty blurred layers - strips every backdrop-filter.
 * The liquid-glass switch cannot put them back, so offering it as a live
 * control means flipping it does nothing and the desk looks broken.
 */
function glassForced() {
  try {
    return window.AurionSkin && AurionSkin.effectivePerf() === "fast";
  } catch { return false; }
}

function glassOn() {
  // A forced-off renderer is reported as off, so the switch and the
  // surfaces agree with what is actually on screen.
  if (glassForced()) return false;
  if (document.documentElement && document.documentElement.dataset.glass) {
    return document.documentElement.dataset.glass !== "off";
  }
  try { return localStorage.getItem("aurion.glass") !== "off"; } catch { return true; }
}
function paintGlassSwitch() {
  const sw = $("sw-glass");
  if (!sw) return;
  const on = glassOn();
  const forced = glassForced();
  sw.classList.toggle("on", on);
  sw.setAttribute("aria-pressed", on ? "true" : "false");
  sw.disabled = forced;
  sw.setAttribute("aria-disabled", forced ? "true" : "false");
}
/* ------------------------------------------------------- the intro clip --
 *
 * The desk opens with a short film. It is the right first impression
 * once; it is not the right thing on the twentieth start of a working
 * day, and a trader who opens the desk to look at a position does not
 * want to sit through it or hunt for Skip. So it is a setting, kept
 * with the other things about how the desk looks.
 *
 * Off is a real off: the clip is never fetched, so the start is also
 * quicker. The loading curtain itself stays either way - it is what
 * hides a half-built desk, and removing it to honour this switch would
 * trade a film for a flash of unpainted page.
 *
 * Defaults to on, and an unreadable localStorage reads as on, because
 * the one thing worse than a film you did not ask for is a product
 * whose first impression silently disappears.
 */
const LS_INTRO = "aurion.intro";
function introOn() {
  try { return localStorage.getItem(LS_INTRO) !== "off"; } catch { return true; }
}
function paintIntroSwitch() {
  const sw = $("sw-intro");
  if (!sw) return;
  const on = introOn();
  sw.classList.toggle("on", on);
  sw.setAttribute("aria-pressed", on ? "true" : "false");
}
function setIntroNow(on) {
  try { localStorage.setItem(LS_INTRO, on ? "on" : "off"); } catch { /* private mode */ }
  paintIntroSwitch();
  /* Said out loud, because the result of this switch is invisible until
     the next start and a control that appears to do nothing gets
     pressed again. */
  try { toast(I18N.t(on ? "settings.intro_video_on" : "settings.intro_video_off")); } catch (e) { /* no toast host yet */ }
}

function setGlassNow(on) {
  const next = on ? "on" : "off";
  if (document.documentElement) document.documentElement.dataset.glass = next;
  try { localStorage.setItem("aurion.glass", next); } catch {}
  paintGlassSwitch();
}
function clsPnl(n) { return Number(n) > 0 ? "up" : Number(n) < 0 ? "down" : ""; }
/* A P/L figure reads its own direction.
   fmt() already prints the minus on a loss, but a gain came out bare and
   only green said which way it had gone - and colour is never allowed to
   be the only indicator. The plus is the missing half of that pair. */
function fmtSigned(n) { return (Number(n) > 0 ? "+" : "") + fmt(n); }
function mt5Live() {
  /* Everything the desk knows about the terminal arrived through the
     engine. With the engine gone, "MT5: live" is a claim about a
     snapshot, not about a broker - and two green lights over a dead
     desk is worse than one red one.

     But only once the engine is really gone. Reported alongside the
     flickering light: "it counts MetaTrader as down with it, and the
     EA is attached". A momentary gap in the engine's answers says
     nothing whatsoever about the terminal - the expert is still on
     the chart, still sending - so pulling the MT5 light down with it
     turned one wrong red light into two. The engine has to have been
     down for ENGINE_DOWN_GRACE_MS before this follows it. */
  if (S._engineUp === false
      && Date.now() - (S._engineSince || 0) >= ENGINE_DOWN_GRACE_MS) return false;
  const mt = S.snap && S.snap.mt5;
  if (mt && mt.connected) return true;
  if (eaLive()) return true;
  return false;
}
function eaLive() {
  return liveAgents().length > 0;
}
function emptyCard(title, body) {
  return `<div class="empty"><div class="orb"></div><h4>${title}</h4><p>${body}</p></div>`;
}

function isCompactNav() {
  return window.matchMedia("(max-width: 1200px)").matches;
}

function setShell(mode) {
  const auth = mode === "auth";
  document.documentElement.classList.toggle("mode-auth", auth);
  document.documentElement.classList.toggle("mode-desk", !auth);
  document.body.classList.toggle("mode-auth", auth);
  document.body.classList.toggle("mode-desk", !auth);
  if (auth) setMenu(false);
}

function setMenu(open) {
  const desk = $("desk");
  const btn = $("btn-menu");
  const scrim = $("nav-scrim");
  const nav = $("nav");
  if (!desk) return;
  const on = Boolean(open) && isCompactNav();
  desk.classList.toggle("menu-open", on);
  document.body.classList.toggle("menu-open", on);
  if (btn) {
    btn.setAttribute("aria-expanded", on ? "true" : "false");
    btn.setAttribute("aria-label", I18N.t("common.menu"));
  }
  if (scrim) scrim.hidden = !on;
  if (nav) {
    nav.setAttribute("aria-hidden", isCompactNav() && !on ? "true" : "false");
    // Open at the top. On a phone the rail keeps its scroll position while it
    // is off-screen, so the next tap on the menu would reveal it half-way down
    // a list the user never scrolled.
    if (on) nav.scrollTop = 0;
  }
}

function closeAllDropdowns() {
  document.querySelectorAll(".dd-wrap.open").forEach((w) => w.classList.remove("open"));
  document.querySelectorAll(".dd-btn[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
  document.querySelectorAll("body > .dd-menu").forEach((m) => { m.hidden = true; });
}

/**
 * Shut one menu, leaving the others alone.
 *
 * closeAllDropdowns is right for "the user clicked elsewhere" and wrong
 * for "this particular trigger has scrolled away", which is the only
 * reason a menu is dismissed during a scroll.
 */
function closeDropdown(menu) {
  if (!menu) return;
  menu.hidden = true;
  const btn = menu._btn;
  if (!btn) return;
  btn.setAttribute("aria-expanded", "false");
  const wrap = btn.closest(".dd-wrap");
  if (wrap) wrap.classList.remove("open");
}

/**
 * Keep an open menu with its trigger while the page scrolls.
 *
 * A dropdown menu is positioned against the viewport, because it is
 * portalled to <body> to escape every ancestor that would clip it. That
 * makes it stay still while the pane behind it moves, so the page used
 * to close every menu on any scroll instead.
 *
 * Which was the wrong half of the problem to solve. The settings page is
 * roughly 3800px of content inside an 844px #stage, and a menu is up to
 * 300px tall, so opening one in the lower half of the screen puts part
 * of it below the fold. Scrolling to see the rest is the obvious thing
 * to do and it dismissed the menu - so the list could only be read a
 * little at a time, reopening it after every nudge.
 *
 * Moving it with its trigger is what the viewport-anchored geometry was
 * always able to do; nothing was asking it to. The one case that still
 * has to close is the trigger itself scrolling out of sight, because a
 * menu whose control is gone belongs to nothing.
 */
function repositionOpenDropdowns() {
  const vh = window.innerHeight;
  document.querySelectorAll("body > .dd-menu:not([hidden])").forEach((menu) => {
    const btn = menu._btn;
    if (!btn || !btn.isConnected) { closeDropdown(menu); return; }
    const r = btn.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= vh) { closeDropdown(menu); return; }
    placeDropdownMenu(btn, menu);
  });
}

/* One placement routine for every popover menu.

   The symbol picker and the enhanced <select> menus used to carry two
   copies of this geometry, which is how they drifted apart: one clamped
   its width to a 240px floor, the other to 168px, so a narrow trigger
   grew a menu wider than itself. A menu is a continuation of the control
   that opened it, so its width is the trigger's width - nothing else -
   and it stays short, scrolling whatever does not fit.

   Only logical properties are written. The stylesheet pins
   inset-inline-start, and adding a physical `left` over-constrains the
   box: in RTL the physical value loses and the menu welds itself to the
   window edge. */
const POP_GAP = 6;     // breathing room between trigger and menu
const POP_EDGE = 8;    // keep-out margin at the viewport edge
const POP_MIN_H = 140; // below this there is no point opening downwards
const POP_MAX_H = 300; // a menu is a short list with a scrollbar, not a page

function placePopover(btn, pop, opts) {
  const o = opts || {};
  const minW = o.minW || 96;
  const maxH = o.maxH || POP_MAX_H;
  const r = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // The trigger's own width, only ever reined in by the viewport or by
  // the floor that keeps a tiny control's menu readable.
  const w = Math.max(minW, Math.min(r.width, vw - POP_EDGE * 2));
  pop.style.inlineSize = w + "px";

  const below = vh - r.bottom - POP_GAP - POP_EDGE;
  const above = r.top - POP_GAP - POP_EDGE;
  const up = below < POP_MIN_H && above > below;
  if (up) {
    pop.style.insetBlockStart = "auto";
    pop.style.insetBlockEnd = (vh - r.top + POP_GAP) + "px";
    pop.style.maxBlockSize = Math.max(POP_MIN_H, Math.min(maxH, above)) + "px";
  } else {
    pop.style.insetBlockEnd = "auto";
    pop.style.insetBlockStart = (r.bottom + POP_GAP) + "px";
    pop.style.maxBlockSize = Math.max(POP_MIN_H, Math.min(maxH, below)) + "px";
  }
  pop.classList.toggle("is-up", up);

  // Align the menu's leading edge with the trigger's, in writing-mode
  // terms, then pull it back inside the viewport.
  const rtl = document.documentElement.dir === "rtl";
  const startPx = rtl ? vw - r.right : r.left;
  const maxStart = vw - w - POP_EDGE;
  pop.style.insetInlineStart = Math.max(POP_EDGE, Math.min(startPx, maxStart)) + "px";
}

/* One model on every screen.

   For a while a phone got something else here: below 760px a menu
   stopped following its trigger and became a sheet pinned to the
   bottom of the viewport. It was answering a real complaint - a menu
   opened low on a long settings page slid away under the finger that
   was scrolling to read it - but it answered it by making the desk
   hold two different controls, and the one everybody measures against
   is the symbol picker, which is a popover on a phone as much as on a
   desktop. Asked for plainly: "the dropdowns open as a mobile sheet;
   I want them to open like the symbol one."

   So there is no sheet. Every menu on the desk, symbol list included,
   is placePopover's: the width of the control that opened it, as tall
   as the space actually below or above it, flipped upwards when the
   room is up there, and following its trigger while the page moves.
   The scroll complaint is still answered - by repositionOpenDropdowns
   moving the menu with the trigger rather than by anchoring it
   somewhere else. */
function placeDropdownMenu(btn, menu) {
  placePopover(btn, menu);
}

/**
 * Keep every dropdown the desk's own, wherever it is rendered.
 *
 * Reported in these words: "in some of the places that have a drawer,
 * when I click near the app's own drawer a second one opens that looks
 * like the browser's default. Fix it for every drawer there is."
 *
 * That second drawer is a native <select> popup - the operating
 * system's list, in the system font, laid out left-to-right over a
 * Persian desk, which is exactly what enhanceSelects exists to
 * replace. It was being replaced in two places only: the stage, and
 * the calendar card. Everything parented to <body> instead of to the
 * stage - the settings sheet, the ticket sheet, the chart dock, the
 * modals, every drawer - kept its raw <select>, because a control is
 * enhanced by whoever remembers to ask.
 *
 * Nobody has to remember now. The document is watched, and a <select>
 * that appears anywhere is given the desk's dropdown before it can be
 * clicked. Cheap: the records are scanned for an added element that
 * is or contains a <select> and nothing else wakes the pass, which is
 * then coalesced into one frame.
 */
function watchForSelects() {
  if (S._selectWatch || typeof MutationObserver !== "function") return;
  const hasSelect = (node) => {
    if (!node || node.nodeType !== 1) return false;
    if (node.tagName === "SELECT") return true;
    return typeof node.querySelector === "function" && Boolean(node.querySelector("select"));
  };
  let queued = false;
  const sweep = () => {
    queued = false;
    try { enhanceSelects(document); } catch { /* a raw select beats a broken page */ }
  };
  const obs = new MutationObserver((records) => {
    if (queued) return;
    for (const rec of records) {
      /* A sheet closing takes its selects with it; the menus they
         portalled to <body> are left behind and have to be swept. */
      for (const node of [...(rec.addedNodes || []), ...(rec.removedNodes || [])]) {
        if (!hasSelect(node)) continue;
        queued = true;
        /* One pass per frame: a sheet opening adds dozens of nodes. */
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(sweep);
        else setTimeout(sweep, 0);
        return;
      }
    }
  });
  obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
  S._selectWatch = obs;
  sweep();
}

/** The <label for="..."> of a control, without needing CSS.escape.
 *
 * `CSS` is not defined in every environment the desk runs in - the
 * headless harness is one - and a missing global here threw before
 * the first dropdown was built, taking every control on the page with
 * it. Matched by reading the attribute instead, which also costs
 * nothing to get right for an id with a dot in it. */
function labelFor(id) {
  const want = String(id || "");
  if (!want) return null;
  for (const el of document.querySelectorAll("label[for]")) {
    if (el.getAttribute("for") === want) return el;
  }
  return null;
}

function enhanceSelects(root) {
  document.querySelectorAll("body > .dd-menu").forEach((m) => {
    if (!m._sel || !m._sel.isConnected) m.remove();
  });
  (root || document).querySelectorAll("select").forEach((sel) => {
    if (sel.closest(".dd-wrap")) return;
    const wrap = document.createElement("div");
    wrap.className = "dd-wrap";
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add("dd-native");
    sel.tabIndex = -1;
    /* It is a value holder now, not a control: it keeps the selection
       and fires change, and the button in front of it is what a person
       uses. Hidden from assistive technology too, or a screen reader
       announces the same dropdown twice. */
    sel.setAttribute("aria-hidden", "true");
    /* And it must never be ACTIVATED, which is not the same as never
       being clicked.
     *
     * The reported fault, still there after the control was hidden
     * and made unclickable: "a second drawer still opens when I click
     * AROUND a drawer; clicking the drawer itself opens AURION's
     * one". Nearly every dropdown on the desk sits inside
     * <label class="field"><span>caption</span><select></label>, and
     * clicking a label activates the control it labels - the caption,
     * the padding, the whole row. That is a label doing its job, and
     * it goes straight past pointer-events, opacity and a 1px box: it
     * is not a click on the select at all, it is the browser
     * forwarding activation to it, and the operating system's list
     * opens.
     *
     * So the activation itself is refused here, and the label is
     * re-pointed at the button below, which means clicking the
     * caption now opens the desk's own dropdown - which is what a
     * person clicking a field's caption meant. */
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    sel.addEventListener("mousedown", swallow);
    sel.addEventListener("click", swallow);
    sel.addEventListener("keydown", swallow);
    sel.addEventListener("focus", () => {
      /* A label can also move focus here, and a focused <select>
         opens on a keystroke. Hand it to the button instead. */
      try { btn.focus(); } catch { /* nothing to hand it to */ }
    });
    const btn = document.createElement("button");
    btn.type = "button";
    // .ctrl is what makes this the same shell as the symbol picker
    btn.className = "ctrl dd-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.hidden = true;
    menu.setAttribute("role", "listbox");
    menu._sel = sel;
    /* The menu is portalled to <body>, so it has no DOM relationship to
       the control it belongs to. Keeping the trigger means it can be
       re-placed when the page moves under it. */
    menu._btn = btn;
    wrap.appendChild(btn);
    document.body.appendChild(menu);

    /* A label around a dropdown opens NOTHING.
     *
     * Said plainly, twice: "the drawers still open when I click
     * around them - make it open only when I click the control
     * itself."
     *
     * Two different things were doing that, and the second one was
     * mine. The original fault was the system list: clicking a label
     * ACTIVATES the control it labels, and a hidden <select> being
     * activated opens the operating system's popup, whatever
     * pointer-events or opacity say. The cure was to point the label
     * at the desk's own button instead - which stopped the system
     * list, and left the caption, its padding and the whole width of
     * the row opening the desk's dropdown. For a field whose caption
     * is a line of text above a narrow control, that is a dropdown
     * opening when a person clicks what looks like empty space.
     *
     * So the label is neutralised rather than redirected. It stays a
     * label - it still names the control for assistive technology
     * through aria-labelledby - but clicking it does nothing at all.
     * The dropdown opens when the dropdown is clicked. */
    const owner = sel.closest("label")
      || (sel.id ? labelFor(sel.id) : null);
    if (owner) {
      /* An explicit `for` pointing at nothing beats the implicit
         association with the select inside it, so the browser has
         no control to activate from here. */
      if (!owner.id) owner.id = `dd-lbl-${Math.random().toString(36).slice(2, 9)}`;
      owner.setAttribute("for", `${owner.id}-names-only`);
      btn.setAttribute("aria-labelledby", owner.id);
      /* ...and the default action is refused outright, for the
         engines that keep forwarding a click from a label to the
         control nested inside it regardless. Capture, so it is
         settled before anything else sees the click. */
      owner.addEventListener("click", (e) => {
        if (e.target.closest(".dd-btn") || e.target.closest(".dd-menu")) return;
        e.preventDefault();
      }, true);
    }

    const paint = () => {
      const opts = [...sel.options];
      const cur = opts[sel.selectedIndex];
      const label = cur ? cur.text : "—";
      btn.innerHTML = `<span class="dd-label">${esc(label)}</span>${icon("chevron")}`;
      menu.innerHTML = opts.map((o, i) =>
        `<button type="button" class="dd-opt${o.selected ? " on" : ""}" role="option"` +
        ` aria-selected="${o.selected ? "true" : "false"}" data-i="${i}"` +
        `${o.disabled ? " disabled" : ""}>${esc(o.text)}</button>`
      ).join("") || `<button type="button" class="dd-opt" disabled>—</button>`;
    };
    const close = () => {
      wrap.classList.remove("open");
      menu.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    };
    const open = () => {
      closeAllDropdowns();
      paint();
      wrap.classList.add("open");
      menu.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      placeDropdownMenu(btn, menu);
      const on = menu.querySelector(".dd-opt.on") || menu.querySelector(".dd-opt");
      if (on) on.focus();
    };
    paint();
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (wrap.classList.contains("open")) close();
      else open();
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    menu.addEventListener("click", (e) => {
      const opt = e.target.closest(".dd-opt");
      if (!opt || opt.disabled) return;
      const i = +opt.dataset.i;
      if (!Number.isFinite(i)) return;
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      paint();
      close();
      btn.focus();
    });
    menu.addEventListener("keydown", (e) => {
      const items = [...menu.querySelectorAll(".dd-opt:not([disabled])")];
      const idx = items.indexOf(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); close(); btn.focus(); }
      if (e.key === "ArrowDown") { e.preventDefault(); (items[idx + 1] || items[0])?.focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); (items[idx - 1] || items[items.length - 1])?.focus(); }
      if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
      if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
    });
    const mo = new MutationObserver(paint);
    mo.observe(sel, { childList: true, subtree: true, attributes: true });
  });
}

function bindChrome() {
  if (S._chromeBound) return;
  S._chromeBound = true;
  const btn = $("btn-menu");
  const scrim = $("nav-scrim");
  if (btn) {
    btn.onclick = () => {
      const open = !$("desk").classList.contains("menu-open");
      setMenu(open);
    };
  }
  if (scrim) scrim.onclick = () => setMenu(false);
  const themeBtn = $("btn-theme");
  if (themeBtn) themeBtn.onclick = () => setTheme(currentTheme() === "light" ? "dark" : "light");
  paintThemeBtn();
  bindSystemTheme();
  const hdrBtn = $("btn-hdr-drawer");
  if (hdrBtn) {
    // The tooltip is declared on the element (data-i18n-title) and written
    // by I18N.apply(), so it follows the language instead of freezing at
    // whatever was loaded when this ran.
    hdrBtn.onclick = () => toggleHdrDrawer();
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (modalOpen()) return;
      closeAllDropdowns();
      setMenu(false);
      if (S.chartFocus && S.view === "charts") closeChartDesk();
    }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".dd-wrap") && !e.target.closest(".dd-menu")) closeAllDropdowns();
    if (!e.target.closest("#hdr-drawer") && !e.target.closest("#btn-hdr-drawer")) toggleHdrDrawer(false);
  });
  window.addEventListener("resize", () => {
    closeAllDropdowns();
    if (!isCompactNav()) setMenu(false);
  });
  /* Capture, because the scroller is #stage or a pane inside it, not the
     document - a bubbling listener on window never sees it. */
  document.addEventListener("scroll", (e) => {
    if (e.target && e.target.closest && e.target.closest(".dd-menu")) return;
    repositionOpenDropdowns();
  }, true);
}

/**
 * The build stamp, written AURION-YY<M>DD<NN> -- "AURION-26N2301" for
 * the first build of the 23rd of November 2026.
 *
 *   <M>   the English month: its initial where that is unique, and the
 *         initial plus one lower-case letter where it is not
 *         (Ap, My, Ju, Jy, Au);
 *   <NN>  the release number within that day, two digits. A date alone
 *         cannot separate two builds of the same afternoon, which is
 *         precisely when somebody is reading a stamp back to support.
 *         Supplied by the backend, which counts distinct engine-source
 *         fingerprints seen that day; 01 when nothing better is known.
 *
 * It was DSK-DDMMYY. Two things changed and both were asked for: the
 * prefix now names the product rather than the desk process, and the
 * date is shortest-first -- year, month as one letter, day -- which is
 * five characters instead of six and can be read back over a phone
 * without "is that the third of November or the eleventh of March".
 *
 * The wire format stays ISO (YYYY-MM-DD): it is unambiguous, it sorts,
 * and the backend derives it from a file mtime. Only the display is
 * reshaped, here, so nothing that parses build_date has to change and
 * there is one place to look when the format is questioned.
 *
 * Deliberately not localised. A build stamp is an identifier a user
 * reads back to support, so it has to be the same characters in every
 * language -- Persian digits in a support ticket help nobody.
 */
/**
 * How an offered build is named: "v1.0.0 AURION-26N03" - the version
 * the release carries, then the build stamp as AURION-YY<M>DD.
 *
 * It used to read "main@a19a26b", which names a commit. That answers
 * "which commit is this" - a question nobody installing an update is
 * asking - and it cannot be read back over the phone to support, which
 * is what a build identifier is for.
 *
 * The number comes from the release's own factory config, so it is the
 * version being offered rather than the one already installed, and the
 * stamp is buildTag's own AURION-YY<M>DD, still not localised. Either
 * half may be missing without the other becoming nonsense.
 */
function updateStamp(upd) {
  const v = String((upd && upd.version) || "").trim();
  const d = String((upd && upd.build_date) || (upd && upd.published_at) || "").trim();
  const parts = [];
  if (v) parts.push(/^v/i.test(v) ? v : "v" + v);
  if (d) parts.push(buildTag(d, upd && upd.build_seq));
  return parts.join(" ") || "-";
}

/**
 * How big this update is, stated as two different things because they
 * are two different things.
 *
 *   changes  - the exact number of bytes that will be written, summed
 *              from the sizes the file listing already carried.
 *   download - the transfer. The build arrives as one compressed
 *              archive and the host that serves it declares no length
 *              in advance (measured: no Content-Length, and a Range
 *              request is answered with the whole file), so there is no
 *              honest figure to print here. The install screen shows
 *              the real one as it arrives instead.
 */
function updateSizeHtml(upd) {
  if (!upd) return "";
  const n = Number(upd.file_count || (upd.files || []).length) || 0;
  const bytes = Number(upd.download_bytes) || 0;
  if (!n && !bytes) return "";
  return '<div class="kv upd-size"><span>' + esc(I18N.t("upd.size_changes")) + "</span><b>"
    + esc(I18N.t("upd.size_value", { n: fmtNum(n, 0), size: fmtBytes(bytes) })) + "</b></div>";
}

/**
 * Release notes, when there are any.
 *
 * A tagged release carries notes written for whoever installs it. A
 * build taken from the head of main carries a commit subject, which is
 * usually "Merge pull request #N from ..." - so the backend sends none
 * for that channel, and an empty paragraph is not drawn in its place.
 */
function changelogHtml(upd) {
  const text = String((upd && upd.changelog) || "").trim();
  return text ? '<p class="sub">' + esc(text) + "</p>" : "";
}

/**
 * "Where did this update come from, and why is the version the same?"
 *
 * main is the release branch, so a merged fix is shipped work and is
 * offered the moment it lands - with no tag behind it and therefore no
 * release notes, and usually with the version number unchanged, because
 * only the builder writes that number. Both of those look like faults
 * if nobody says otherwise: an update card with an empty middle, and a
 * "new version" whose number matches the one already installed.
 *
 * One sentence, shown only when there is no release behind the offer.
 * Takes the whole answer rather than the target, because `unpublished`
 * is a property of the check and not of the build it found.
 */
function fromMainHtml(res) {
  if (!res || !res.unpublished) return "";
  return '<p class="sub upd-from-main">' + esc(I18N.t("upd.from_main")) + "</p>";
}

function buildTag(iso, seq) {
  /* The month, as one letter where that is unambiguous and two where
     it is not.
     Twelve English month names share seven initials: J for January,
     June and July, M for March and May, A for April and August. A
     single letter would make three different builds in a year print
     the same stamp, which is the one thing an identifier may not do.
     So the five months that own their initial keep it, and the seven
     that collide carry a second, lower-case letter chosen to tell them
     apart -- Ju for June against Jy for July, Ap for April against Au
     for August. Given exactly, not derived, because "the second letter
     of the name" produces Ju for both June and July.
     Kept inside the function on purpose: this is lifted out of the
     file and run on its own by two test harnesses, and a constant
     declared beside it would not come with it. */
  const MONTHS = ["J", "F", "M", "Ap", "My", "Ju", "Jy", "Au", "S", "O", "N", "D"];
  const raw = String(iso || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) {
    /* Never invent a date. If the engine sent something unexpected,
       show it as it came rather than stamping today over it. */
    return raw ? "AURION-" + raw : "AURION-\u2014";
  }
  const [, y, mo, d] = m;
  const letter = MONTHS[Number(mo) - 1];
  /* A month outside 01-12 is not a date this can shorten; the ISO text
     goes through untouched rather than becoming "AURION-26undefined". */
  if (!letter) return "AURION-" + raw;
  /* Two digits, always. A tail that is sometimes one character and
     sometimes two is not a format, and 01 is the honest reading for an
     installation that knows of one build that day. */
  const n = Math.max(1, Math.min(99, Math.trunc(Number(seq)) || 1));
  const nn = String(n).padStart(2, "0");
  return `AURION-${y.slice(2)}${letter}${d}${nn}`;
}

function copyrightLocale() {
  return I18N.lang === "fa" ? "fa-IR-u-ca-persian"
    : I18N.lang === "ar" ? "ar-SA-u-ca-islamic-umalqura"
    : "en-GB-u-ca-gregory";
}

/* The current year, in the calendar the interface is using.
 *
 * Only the current year: no "from - to" span. It was a range, which
 * meant carrying a first-release instant around and formatting two
 * years with Intl.formatRange to get the separator and the Hijri era
 * right. A single year needs none of that, and it still cannot be a
 * literal - "2026" is a year in the Gregorian calendar only, and the
 * same moment is 1405 on the Persian desk and 1448 on the Arabic one.
 * Formatting the instant is what makes it roll over on its own, in
 * every calendar, with no date left in the source to go stale. */
function copyrightYear() {
  try {
    return new Intl.DateTimeFormat(copyrightLocale(), { year: "numeric" }).format(new Date());
  } catch {
    return String(new Date().getFullYear());
  }
}

function navAccountHtml() {
  const L = ((S.snap && S.snap.license) || S._gateLic || {});
  const premium = Boolean(L.premium);
  const label = premium ? planLabel(L) : I18N.t("lic.freemium");
  return `<span class="nav-acc ${premium ? "prem" : "free"}" id="nav-acc" title="${esc(I18N.t("nav.upgrade"))}">${esc(label)}</span>`;
}

/* The themes are premium, and the theme layer boots in <head> from a cached
   verdict because the licence only arrives with the first snapshot. This is
   where the engine's answer reaches it - on every sync and on every licence
   push, so activating a key restores the user's theme without a reload and a
   lapsed one drops the desk back to glass the same way. */
function syncThemeLicense() {
  if (typeof AurionTheme === "undefined") return;
  const L = ((S.snap && S.snap.license) || S._gateLic || {});
  // Unknown licence (no snapshot yet) is not an answer - leave the cache be.
  if (L.premium === undefined || L.premium === null) return;
  const changed = AurionTheme.setPaid(Boolean(L.premium));
  if (!changed) return;
  markThemeCards();
  markAppearancePills();
  repaintChartsForTheme();
  if (S.view === "settings") show("settings", { animate: false, closeMenu: false, nav: false });
}

function paintNavAcc() {
  syncThemeLicense();
  const chip = $("nav-acc");
  if (!chip) return;
  const L = ((S.snap && S.snap.license) || S._gateLic || {});
  chip.textContent = L.premium ? planLabel(L) : I18N.t("lic.freemium");
  chip.classList.toggle("prem", Boolean(L.premium));
  chip.classList.toggle("free", !L.premium);
  const year = $("nav-year");
  if (year) year.textContent = copyrightYear();
}

function renderNav() {
  const nav = $("nav");
  const tag = String(I18N.t("brand.tagline")).replace(/"/g, "&quot;");
  const ver = S.version || S.snap?.version || S._gateLic?.version || "1.0.0";
  nav.innerHTML = `<div class="nav-head"><div class="nav-logo"><img class="mark" src="icons/mark.png?v=desk46" alt="AURION" /></div><div class="nav-brand"><b>AURION</b><span class="nav-tag">${tag}</span></div></div>` +
    NAV.map(([id, key, svg]) => {
      const label = I18N.t(key);
      return `<button type="button" data-view="${id}" class="nav-tab ${S.view === id ? "on" : ""}" title="${label.replace(/"/g, "&quot;")}">${svg}<span>${label}</span></button>`;
    }).join("") +
    `<div class="spacer"></div>
    <div class="nav-foot" id="nav-foot">
      <button type="button" class="nav-quit" id="nav-quit" title="${esc(I18N.t("quit.title"))}">${icon("power")}<span>${esc(I18N.t("quit.menu"))}</span></button>
      <button type="button" class="nav-acc-btn" id="nav-acc-btn">${navAccountHtml()}</button>
      <div class="nav-brandline nav-brandline-stacked">
        <span class="nav-copy">© <span id="nav-year">${copyrightYear()}</span> Axiasoft</span>
        <span id="nav-version" class="nav-ver">v${esc(ver)}</span>
      </div>
    </div>`;
  const accBtn = nav.querySelector("#nav-acc-btn");
  if (accBtn) accBtn.onclick = () => show("upgrade");
  /* Not a view, so not in NAV: every entry there is somewhere to go,
     and this is the way out. It sits in the foot, away from the ten
     buttons a trader presses all day. */
  const quitBtn = nav.querySelector("#nav-quit");
  if (quitBtn) quitBtn.onclick = () => { setMenu(false); quitAurion(); };
  nav.querySelectorAll("button[data-view]").forEach((b) => {
    b.onclick = () => {
      setMenu(false);
      if (S.mountedView === b.dataset.view && S.view === b.dataset.view) return;
      show(b.dataset.view);
    };
  });
  if (isCompactNav()) nav.setAttribute("aria-hidden", $("desk").classList.contains("menu-open") ? "false" : "true");
  else nav.setAttribute("aria-hidden", "false");
}

function markNav() {
  const nav = $("nav");
  if (!nav) return;
  nav.querySelectorAll("button[data-view]").forEach((b) => {
    b.classList.toggle("on", b.dataset.view === S.view);
  });
}

function defaultSymbol() {
  const items = liveSymbols();
  if (S.symbol && items.some((x) => x.symbol === S.symbol)) return S.symbol;
  if (items[0]) return items[0].symbol;
  return "";
}
function adoptEaNow() {
  const agents = liveAgents();
  if (!agents.length) return false;
  const hit = agents.find((a) => a.symbol === S.symbol);
  if (!hit) {
    /* Through focusSeries, not by assignment: this is the moment the
       desk moves onto the expert's symbol, and the bars it is holding
       belong to the symbol it is moving AWAY from. Assigning S.symbol
       on its own left those bars on the chart and made them the
       series the new symbol's live bars were merged into. */
    focusSeries(agents[0].symbol, agents[0].timeframe || S.timeframe || "M15");
  } else if (!S.timeframe && hit.timeframe) {
    focusSeries(S.symbol, hit.timeframe);
  }
  return true;
}
function primeEaChart() {
  if (!adoptEaNow() || !S.symbol) return;
  const key = S.symbol + ":" + (S.timeframe || "");
  if (S._primedEa === key && S.candles.length) return;
  S._primedEa = key;
  /* Nothing is being charted yet: this is the background fill that
     used to drag six months of bars in behind the startup video. */
  pickMarket(S.symbol, S.timeframe || "M15", { prime: true });
}
function robotRows() {
  if (S.robotLogs && S.robotLogs.length) return S.robotLogs;
  const snap = (S.snap && S.snap.robot) || [];
  if (snap.length) return snap;
  return (S.logs || []).filter((l) => l.channel === "robot");
}
function renderRobotLogs(filter = "") {
  const q = String(filter || "").toLowerCase();
  const rows = robotRows().filter((l) => JSON.stringify(l).toLowerCase().includes(q)).slice(-400);
  if (!rows.length) return `<div class="l-info">${I18N.t("terminal.robot_empty")}</div>`;
  return rows.map((l) => {
    const msg = l.message || (l.lang_key && I18N.t(l.lang_key)) || "";
    return `<div class="l-${l.level || "info"}"><span class="ts">${l.ts || ""}</span>${esc(msg)}</div>`;
  }).join("");
}
function robotPanelBox() {
  return `<div class="card robot-card">
    <div class="auto-banner" style="margin:0 0 8px">
      <div>
        <h3 style="margin:0 0 4px">${I18N.t("terminal.robot")}</h3>
        <p class="sub">${I18N.t("terminal.robot_hint")}</p>
      </div>
      <button type="button" class="btn tiny ghost" id="robot-open">${I18N.t("nav.terminal")}</button>
    </div>
    <div class="term robot-term" id="robot-term">${renderRobotLogs()}</div>
  </div>`;
}
function allAgents() {
  const raw = S.snap && S.snap.agents;
  let list = [];
  if (Array.isArray(raw) && raw.length) list = raw.filter(Boolean);
  else if (raw && Array.isArray(raw.items) && raw.items.length) list = raw.items.filter(Boolean);
  else if (raw && Array.isArray(raw.data) && raw.data.length) list = raw.data.filter(Boolean);
  else if (raw && Array.isArray(raw.agents) && raw.agents.length) list = raw.agents.filter(Boolean);
  return list.filter((a) => {
    if (!a || !a.symbol) return false;
    const st = String(a.status || "online").toLowerCase();
    return st !== "offline" && st !== "removed";
  });
}
/**
 * An EA's state, in the reader's language.
 *
 * The engine reports it as a bare English word - "online", "idle",
 * "paused" - and the card printed that word verbatim, so a Persian
 * desk showed a row of Persian labels with "online" at the end of it.
 * A word the desk has no translation for is still shown rather than
 * hidden: an unrecognised state is information, and swallowing it
 * would be worse than leaving it in English.
 */
function agentState(status) {
  const raw = String(status || "online").toLowerCase().trim();
  const key = "charts.st_" + raw;
  return I18N.has(key) ? I18N.t(key) : (status || "online");
}

function isTesterAgent(a) {
  return Boolean(a && (a.tester || String(a.mode || "").toLowerCase() === "tester" || String(a.mode || "").toLowerCase() === "backtest"));
}
function liveAgents() {
  // Agents whose tape the desk is showing right now. With a live chart
  // attached that is always the live charts; with only a Strategy Tester
  // chart attached, the tester charts drive the desk (backtest watch mode).
  const mode = String((S.snap && S.snap.tape) || "");
  let out = [];
  if (mode === "tester") {
    out = allAgents().filter(isTesterAgent);
    if (!out.length) out = allAgents();
  } else {
    out = allAgents().filter((a) => !isTesterAgent(a));
  }
  const seen = new Set();
  const dedup = [];
  for (const a of out) {
    const key = String(a.symbol);
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(a);
  }
  if (dedup.length) {
    S._agentCache = dedup;
    S._agentCacheAt = Date.now();
  } else {
    S._agentCache = [];
    S._agentCacheAt = 0;
  }
  return dedup;
}
function testerAgents() {
  // Attached tester charts that are NOT driving the desk (a live chart is on top).
  const driving = new Set(liveAgents().map((a) => String(a.chart_id || a.symbol)));
  const out = [];
  const seen = new Set();
  for (const a of allAgents()) {
    if (!isTesterAgent(a)) continue;
    const key = String(a.chart_id || a.symbol);
    if (driving.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

function eaIngestLine() {
  const mt = (S.snap && S.snap.mt5) || {};
  const parts = [];
  if (mt.ea_last_hello) parts.push("hello " + mt.ea_last_hello);
  if (mt.ea_last_ingest) parts.push("ingest " + mt.ea_last_ingest);
  if (mt.ea_file_inbox) parts.push("file " + mt.ea_file_inbox);
  if (mt.ea_ingest_count) parts.push("n=" + mt.ea_ingest_count);
  if (mt.last_error) parts.push(String(mt.last_error));
  return parts.join(" · ");
}
function liveSymbols() {
  const out = [];
  const seen = new Set();
  for (const a of liveAgents()) {
    if (!a.symbol || seen.has(a.symbol)) continue;
    seen.add(a.symbol);
    out.push({
      symbol: a.symbol,
      timeframe: a.timeframe || "",
      label: a.timeframe ? `${a.symbol} · ${a.timeframe}` : a.symbol,
    });
  }
  return out;
}
function liveGate() {
  const g = { ...(S.snap?.gate || {}) };
  if (S.snap && S.snap.kill_switch !== undefined) g.kill = Boolean(S.snap.kill_switch);
  if (S.snap && S.snap.strategy && S.snap.strategy.auto_trade !== undefined) g.auto_trade = Boolean(S.snap.strategy.auto_trade);
  if (S.snap && S.snap.prop) {
    g.prop = S.snap.prop.enabled !== false;
    g.prop_locked = Boolean(S.snap.prop.locked);
  }
  if (mt5Live() || eaLive()) {
    g.mt5 = true;
    g.reasons = (g.reasons || []).filter((r) => r !== "mt5_down");
    if (!g.who || g.who === "nobody") g.who = g.ready ? "robot" : "manual";
  }
  if (!mt5Live() && !eaLive()) {
    g.mt5 = false;
    g.who = "nobody";
    if (!(g.reasons || []).includes("mt5_down")) g.reasons = ["mt5_down", ...(g.reasons || [])];
  }
  return g;
}
function pruneDeadSymbols() {
  const items = liveSymbols();
  const live = new Set(items.map((x) => x.symbol));
  const ticks = (S.snap && S.snap.ticks) || {};
  let changed = false;
  for (const k of Object.keys(ticks)) {
    if (!live.has(k)) {
      delete ticks[k];
      changed = true;
    }
  }
  if (S.symbol && live.size && !live.has(S.symbol)) {
    S.symbol = items[0].symbol;
    S.timeframe = items[0].timeframe || S.timeframe || "M15";
    S.candles = [];
    S.candlesKey = "";
    changed = true;
  }
  if (!live.size) {
    if (S.symbol || (S.candles && S.candles.length)) changed = true;
    S.symbol = "";
    S.candles = [];
    S.candlesKey = "";
    /* No expert is attached anywhere, so nothing held is being kept
       current by anything. Held bars that no live feed is updating
       are a trap: they would draw instantly and silently out of date
       the moment an expert came back. */
    forgetSeries();
  }
  if (S.chartFocus && (!live.size || !live.has(S.chartFocus.symbol))) {
    /* The chart being looked at is gone - its expert was detached, or
       the terminal closed. The view falls back to the chart list, and
       the list must not inherit the chart's fullscreen.
       Reported as "I disconnect a chart and the list fills the screen
       with no panel": fullscreen hides the navigation, the header and
       the view head because the chart is the only thing worth looking
       at, so a list left inside it has no way out but a reload.
       noteEaLink() covers the LAST expert going away; this covers one
       of several, which leaves the desk connected and the focus
       dangling - the commoner case, and the one that was missed. */
    S.chartFocus = null;
    leaveChartFullscreen();
    changed = true;
  }
  return changed;
}
/* ------------------------------------------------------------------
   Searchable instrument picker.

   The markets toolbar used a <select>, which on a desk with a dozen
   EAs attached means scrolling a native dropdown to find the one pair
   you want. This is a combobox: type to filter, arrows to move, Enter
   to choose, Escape to dismiss.

   The list is still the attached charts -- those are the only symbols
   the terminal sends bars for -- so this changes how you find a symbol,
   not which symbols exist.
   ------------------------------------------------------------------ */

/** Filter the attached charts by symbol or label. */
/** Normalise a query the way both searches compare against: EURUSD = eur/usd. */
function symbolQuery(query) {
  return String(query || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * How well an instrument answers a query. Lower is better, -1 is no match.
 *
 * Shared by the picker and the EA chart grid so the two never disagree
 * about what "EUR" ought to find, or in what order.
 */
function symbolScore(symbol, label, q) {
  if (!q) return 0;
  const name = String(symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  if (String(label || "").toUpperCase().includes(q)) return 3;
  return -1;
}

function searchSymbols(query) {
  const all = liveSymbols();
  const q = symbolQuery(query);
  if (!q) return all;
  const score = (it) => symbolScore(it.symbol, it.label, q);
  return all
    .map((it) => ({ it, s: score(it) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.it.symbol.localeCompare(b.it.symbol))
    .map((x) => x.it);
}

function symbolPickerHtml(id, selected) {
  const items = liveSymbols();
  const cur = selected || S.symbol || "";
  if (!items.length) {
    /* A short label, because this one sits in a flex row next to the
       timeframe picker. The full sentence is 55 characters; rendered
       inside the button it set the flex basis of the whole control and
       squeezed its neighbour down to a clipped 30px stub. The
       explanation is still here, as the tooltip and in the empty card
       below the chart - it is just no longer load-bearing for the
       layout. */
    return `<div class="sympick is-empty" id="${id}">
      <button type="button" class="ctrl sympick-btn" id="${id}-btn" disabled
              title="${esc(I18N.t("exec.no_ea_symbol"))}">
        <span class="sympick-cur">${esc(I18N.t("exec.no_ea_symbol_short"))}</span>
      </button></div>`;
  }
  return `<div class="sympick" id="${id}">
    <button type="button" class="ctrl sympick-btn" id="${id}-btn"
            aria-haspopup="listbox" aria-expanded="false">
      <span class="sympick-cur">${esc(cur || I18N.t("markets.symbol"))}</span>
      ${icon("chevron")}
    </button>
    <div class="sympick-pop" id="${id}-pop" hidden>
      <div class="sympick-search">
        <span class="dsk-search sm">${icon("search")}
        <input type="search" id="${id}-q" class="dsk-search-i" autocomplete="off" spellcheck="false"
               placeholder="${esc(I18N.t("markets.search_sym"))}"
               aria-label="${esc(I18N.t("markets.search_sym"))}">
        </span>
      </div>
      <ul class="sympick-list" id="${id}-list" role="listbox"></ul>
    </div>
  </div>`;
}

function symbolRowsHtml(rows, cur) {
  if (!rows.length) return `<li class="sympick-none">${esc(I18N.t("markets.no_sym_match"))}</li>`;
  return rows.map((r) => `<li role="option" class="sympick-row${r.symbol === cur ? " on" : ""}"
      data-sym="${esc(r.symbol)}" aria-selected="${r.symbol === cur}">
    <span class="sympick-n">${esc(r.symbol)}</span>
    <span class="sympick-d">${esc(r.timeframe || "")}</span>
  </li>`).join("");
}

/**
 * Wire a picker. `onPick(symbol)` fires on selection.
 *
 * Named "instrument" deliberately: bindSymbolPicker is already taken by
 * the prop-risk panel further down this file, and because both are plain
 * function declarations the later one silently wins. Do not reuse it.
 */
function bindInstrumentPicker(id, opts) {
  /* `opts` may be the pick handler on its own -- the markets toolbar has
     always called it that way -- or {current, onPick} when the picker is
     a form field that owns its value instead of steering S.symbol. */
  const onPick = typeof opts === "function" ? opts : (opts && opts.onPick);
  const current = (opts && opts.current) || (() => S.symbol);

  /* First, before anything is looked up by id. While the list is open
     its popover lives on <body> (see `open` below), so a re-render
     that replaces this picker leaves the old popover orphaned there -
     carrying the same ids as the new one. Sweeping it up afterwards is
     too late: getElementById would already have handed us the corpse. */
  for (const stale of document.querySelectorAll(`body > [data-portal="${id}"]`)) stale.remove();

  const root = $(id);
  if (!root || root.classList.contains("is-empty")) return;
  const btn = $(`${id}-btn`);
  const pop = $(`${id}-pop`);
  const input = $(`${id}-q`);
  const list = $(`${id}-list`);
  if (!btn || !pop || !input || !list) return;

  let rows = [];
  let active = -1;

  const mark = () => {
    [...list.children].forEach((el, i) => el.classList.toggle("active", i === active));
    const el = list.children[active];
    if (el && typeof el.scrollIntoView === "function") {
      try { el.scrollIntoView({ block: "nearest" }); } catch (e) { /* older engines */ }
    }
  };
  const renderRows = () => {
    const cur = String(current() || "").toUpperCase();
    rows = searchSymbols(input.value);
    list.innerHTML = symbolRowsHtml(rows, cur);
    active = rows.findIndex((r) => r.symbol === cur);
    mark();
  };
  /* ---- where the popover is allowed to live ------------------------
     The list used to be position:absolute inside .sympick, which works
     until the picker is put in a card - and on the backtest page it is.
     .card sets overflow:hidden, so the dropdown was sliced off at the
     card's bottom edge: a couple of rows visible, nothing scrollable,
     and no way to reach the rest. .card also sets backdrop-filter,
     which makes it a containing block for fixed-position descendants
     too, so switching to position:fixed in place would have been cut
     off by exactly the same box.

     The only thing that escapes a clipping ancestor is not being
     inside it. On open the popover is moved to <body> and positioned
     from the button's rectangle; on close it goes home. That also
     makes the placement answerable rather than hopeful: it is clamped
     into the viewport, it flips above the control when there is more
     room up there, and its height is whatever space actually exists -
     so the list always has somewhere to scroll instead of running off
     the bottom of the screen. */
  /* The geometry itself is placePopover's, shared with every other
     dropdown on the desk, so the symbol list and a timeframe list open
     the same way: at the width of the control that was clicked, short,
     and scrolling the rest. The only local concession is a floor wide
     enough for the search field this popover carries and the others
     do not. */
  const place = () => {
    if (!document.body.contains(btn)) { close(); return; }
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!vw || !vh) return;
    placePopover(btn, pop, { minW: 180 });
  };

  const onMove = () => { if (!pop.hidden) place(); };

  const open = () => {
    pop.setAttribute("data-portal", id);
    document.body.appendChild(pop);
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    input.value = "";
    renderRows();
    place();
    /* Capture: a scroll inside any pane has to move the popover with
       its button, and those events do not bubble to window. */
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    input.focus();
  };
  const close = () => {
    window.removeEventListener("scroll", onMove, true);
    window.removeEventListener("resize", onMove);
    pop.hidden = true;
    pop.classList.remove("is-up");
    pop.removeAttribute("style");
    pop.removeAttribute("data-portal");
    if (root.isConnected) root.appendChild(pop);
    else pop.remove();
    btn.setAttribute("aria-expanded", "false");
  };
  const choose = (name) => {
    if (!name) return;
    close();
    const label = btn.querySelector(".sympick-cur");
    if (label) label.textContent = name;
    if (typeof onPick === "function") onPick(name);
  };

  btn.onclick = (e) => { e.stopPropagation(); if (pop.hidden) open(); else close(); };
  input.oninput = renderRows;
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      mark();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rows[active]) choose(rows[active].symbol);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      btn.focus();
    }
  };
  list.onclick = (e) => {
    const row = e.target.closest("[data-sym]");
    if (row) choose(row.getAttribute("data-sym"));
  };
  /* The popover is not a descendant of root while it is open, so a
     click on one of its own rows has to be excluded explicitly or the
     list closes before it can be chosen. */
  root._away = (e) => { if (!root.contains(e.target) && !pop.contains(e.target)) close(); };
  document.addEventListener("click", root._away);
}

/* ------------------------------------------------------------------
   The same searchable picker, as a form field.

   The order ticket and the backtest still chose their instrument from a
   native <select>: fine with three charts attached, unusable with
   thirty, and inconsistent with the markets toolbar which has had a
   search box for a while.

   Both places read the value as `$("ex-sym").value` and listen for
   `change` on it, in half a dozen spots. Rather than rewrite every
   reader -- and risk missing one, which would fail silently as an order
   placed on the wrong instrument -- the field keeps a hidden <input>
   under the same id. `.value` and `change` go on working exactly as
   they did; only the thing the trader touches has changed.
   ------------------------------------------------------------------ */
/**
 * Filter and reorder the EA chart grid in place.
 *
 * In place, because every card owns a live canvas: re-rendering the view
 * on each keystroke would destroy and repaint them all. Instead the cards
 * stay where they are in the DOM and CSS `order` moves them, so the best
 * match sits at the top of the grid under the search box and the trader
 * taps it to open the full chart.
 */
function applyChartSearch(query) {
  const q = symbolQuery(query);
  const cards = [...document.querySelectorAll(".ch-grid .chart-card")];
  if (!cards.length) return 0;
  let shown = 0;
  for (const card of cards) {
    const sym = card.getAttribute("data-sym") || "";
    const score = symbolScore(sym, card.getAttribute("data-tf") || "", q);
    const hit = score >= 0;
    card.hidden = !hit;
    /* Ranked, then alphabetical, so the order is stable while typing
       rather than reshuffling on every character. */
    card.style.order = hit ? String(score) : "";
    card.classList.toggle("is-hit", Boolean(q) && hit && score <= 1);
    if (hit) shown += 1;
  }
  const none = $("ch-none");
  if (none) none.hidden = shown > 0;
  const count = $("ch-q-n");
  if (count) count.textContent = q ? `${shown}/${cards.length}` : "";
  const clear = $("ch-q-clear");
  if (clear) clear.hidden = !q;
  return shown;
}

function bindChartSearch() {
  const input = $("ch-q");
  if (!input) return;
  /* Survives the re-render a snapshot causes, so a search is not wiped
     out from under the trader every time the engine reports in. */
  const run = () => { S.chartQuery = input.value; applyChartSearch(input.value); };
  input.oninput = run;
  input.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      input.value = "";
      run();
    } else if (e.key === "Enter") {
      /* Enter opens the top match: searching for a chart and then
         having to aim at it with a finger is the long way round. */
      e.preventDefault();
      const first = [...document.querySelectorAll(".ch-grid .chart-card[data-open-chart]")]
        .filter((c) => !c.hidden)
        .sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0))[0];
      if (first) first.click();
    }
  };
  const clear = $("ch-q-clear");
  if (clear) clear.onclick = () => { input.value = ""; run(); input.focus(); };
  run();
}

function symbolFieldHtml(id, selected) {
  const items = liveSymbols();
  const cur = items.some((it) => it.symbol === selected) ? selected : (items[0] || {}).symbol || "";
  const pick = `${id}-pick`;
  if (!items.length) {
    return `<div class="sympick is-empty" id="${pick}">
      <input type="hidden" id="${id}" value="">
      <button type="button" class="ctrl sympick-btn" id="${pick}-btn" disabled
              title="${esc(I18N.t("exec.no_ea_symbol"))}">
        <span class="sympick-cur">${esc(I18N.t("exec.no_ea_symbol_short"))}</span>
      </button></div>`;
  }
  return `<div class="sympick" id="${pick}">
    <input type="hidden" id="${id}" value="${esc(cur)}">
    <button type="button" class="ctrl sympick-btn" id="${pick}-btn"
            aria-haspopup="listbox" aria-expanded="false">
      <span class="sympick-cur">${esc(cur || I18N.t("markets.symbol"))}</span>
      ${icon("chevron")}
    </button>
    <div class="sympick-pop" id="${pick}-pop" hidden>
      <div class="sympick-search">
        <span class="dsk-search sm">${icon("search")}
        <input type="search" id="${pick}-q" class="dsk-search-i" autocomplete="off" spellcheck="false"
               placeholder="${esc(I18N.t("markets.search_sym"))}"
               aria-label="${esc(I18N.t("markets.search_sym"))}">
        </span>
      </div>
      <ul class="sympick-list" id="${pick}-list" role="listbox"></ul>
    </div>
  </div>`;
}

/** Wire a symbol field. `onPick(symbol)` runs after the value is set. */
function bindSymbolField(id, onPick) {
  const hidden = $(id);
  if (!hidden) return;
  bindInstrumentPicker(`${id}-pick`, {
    current: () => hidden.value,
    onPick: (name) => {
      hidden.value = name;
      /* A real event, so the handlers already listening for `change` on
         the old <select> keep firing. Without this the ticket would
         forget the instrument between renders. */
      try { hidden.dispatchEvent(new Event("change", { bubbles: true })); }
      catch (_) { /* very old engines */ }
      if (typeof onPick === "function") onPick(name);
    },
  });
}

/**
 * Keep a field in step with the attached charts without rebuilding it.
 *
 * If the instrument it is showing has gone
 * away the field falls back to one that exists, so an order can never be
 * sent on a symbol the terminal stopped reporting.
 */
function fillSymbolField(id, selected) {
  const hidden = $(id);
  const root = $(`${id}-pick`);
  if (!hidden || !root) return;
  const items = liveSymbols();
  const btn = root.querySelector(".sympick-cur");
  if (!items.length) {
    hidden.value = "";
    root.classList.add("is-empty");
    if (btn) btn.textContent = I18N.t("exec.no_ea_symbol_short");
    const b = $(`${id}-pick-btn`);
    if (b) { b.disabled = true; b.title = I18N.t("exec.no_ea_symbol"); }
    return;
  }
  root.classList.remove("is-empty");
  const b = $(`${id}-pick-btn`); if (b) b.disabled = false;
  const want = items.some((it) => it.symbol === hidden.value) ? hidden.value
    : (items.some((it) => it.symbol === selected) ? selected : items[0].symbol);
  if (hidden.value !== want) hidden.value = want;
  if (btn && btn.textContent !== want) btn.textContent = want;
}

function setManualTradeEnabled(on) {
  const buy = $("ex-buy");
  const sell = $("ex-sell");
  if (buy) buy.disabled = !on;
  if (sell) sell.disabled = !on;
  const hint = $("ex-ea-hint");
  if (hint) hint.textContent = on ? I18N.t("exec.pick_symbol") : I18N.t("exec.no_ea_symbol");
}
function viewMode() {
  const eaKey = liveAgents().map((a) => (a.chart_id || "") + ":" + a.symbol + ":" + (a.timeframe || "")).sort().join(",") || "none";
  if (S.view === "command") return "command:" + (eaLive() ? "ea" : "wait") + ":" + eaKey;
  if (S.view === "markets" || S.view === "execution") return S.view + ":" + eaKey;
  if (S.view === "intelligence") return "intelligence:" + eaKey;
  if (S.view === "charts") {
    if (S.chartFocus) return "charts-focus:" + S.chartFocus.symbol + ":" + S.chartFocus.timeframe;
    if (!eaLive()) return "charts-wait";
    return "charts-live:" + eaKey;
  }
  return S.view;
}

function gateSlides() {
  // Per-symbol "who trades" cards from the engine (one slide per live chart).
  // Falls back to the single global gate when the engine is old or offline.
  const raw = (S.snap && S.snap.gates) || [];
  if (Array.isArray(raw) && raw.length) {
    return raw.map((slide) => {
      const g = { ...(slide || {}) };
      if (mt5Live() || eaLive()) {
        g.mt5 = true;
        g.reasons = (g.reasons || []).filter((r) => r !== "mt5_down");
        if (!g.who || g.who === "nobody") g.who = g.ready ? "robot" : "manual";
      }
      if (!mt5Live() && !eaLive()) {
        g.mt5 = false;
        g.who = "nobody";
        if (!(g.reasons || []).includes("mt5_down")) g.reasons = ["mt5_down", ...(g.reasons || [])];
      }
      return g;
    });
  }
  const live = liveGate();
  const sym = S.symbol || "";
  const n = (S.snap?.positions || []).filter((x) => !sym || x.symbol === sym).length;
  return [{ ...live, symbol: sym, timeframe: sym ? (S.timeframe || "") : "", positions: n }];
}
/**
 * "Who is trading", one chart at a time.
 *
 * Rebuilt. It used to be a banner heading with a run-on sentence under
 * it -- "agent: robot - style: normal - open: 2" -- a row of six chips,
 * and a bulleted list of reasons. Three different shapes for three
 * facts of the same importance, and the one thing a trader opens this
 * card to read, the NAME of whoever is allowed to trade, was a bold
 * word in the middle of a line of grey text.
 *
 * Now: who, stated once and large, with a face that carries the state
 * in colour and an armed/idle badge beside it; the two numbers that
 * qualify it as a pair of small stats; the six gates as a grid of
 * filled chips, each with a tick or a cross so the answer survives
 * being read in a hurry or by somebody who cannot separate the two
 * colours; and the reasons as rows rather than bullets.
 *
 * The chips keep the solid state colour: it was asked for twice, in
 * those words, and a 16% wash was rejected both times.
 */
function gateSlideInnerHtml(slide) {
  const g = slide || {};
  const reasons = g.reasons || [];
  const who = g.who || "nobody";
  const whoLabel = I18N.t("gate.who_" + who);
  /* The face is the fastest read on the card: a robot that is allowed
     to act, a hand that is not, or a dead terminal. */
  const faceIcon = who === "robot" ? "bolt" : who === "manual" ? "user" : "sad";
  const items = [
    ["mt5", g.mt5, "gate.mt5"],
    ["auto", g.auto_trade, "gate.auto"],
    ["st", (g.strategies || []).length, "gate.strategies"],
    ["kill", !g.kill, "gate.kill_ok"],
    ["prop", !(g.prop && g.prop_locked), g.prop ? "gate.prop_ok" : "gate.prop_off"],
    ["ai", !reasons.includes("ai_low"), g.ai_gate ? "gate.ai_on" : "gate.ai_off"],
  ];
  const why = reasons.length
    ? reasons.map((r) => `<li>${I18N.t("gate.r_" + r)}</li>`).join("")
    : `<li class="is-ready">${I18N.t("gate.ready")}</li>`;
  const title = g.symbol ? (g.timeframe ? g.symbol + " \u00B7 " + g.timeframe : g.symbol) : "";
  return `<div class="gx">
      <header class="gx-top">
        <span class="gx-face is-${esc(who)}" aria-hidden="true">${icon(faceIcon)}</span>
        <div class="gx-id">
          <p class="gx-k">${I18N.t("gate.title")}</p>
          <h3 class="gx-who">${esc(whoLabel)}</h3>
        </div>
        <div class="gx-tags">
          ${title ? `<span class="slide-sym mono">${esc(title)}</span>` : ""}
          <span class="gx-state${g.ready ? " is-on" : ""}"><i class="dot ${g.ready ? "live" : "down"}"></i>${
            g.ready ? I18N.t("gate.armed") : I18N.t("gate.idle")}</span>
        </div>
      </header>
      <!-- The two facts that qualify the name above: how it is trading,
           and how much is already open under it. They were the tail of
           a sentence; as a pair of stats they can be read without
           reading the words around them. -->
      <div class="gx-meta">
        <div class="gx-stat">
          <span>${I18N.t("style.title")}</span>
          <b>${I18N.t("style." + (g.style || "normal"))}</b>
        </div>
        <div class="gx-stat">
          <span>${I18N.t("command.positions")}</span>
          <b class="mono">${fmt(g.positions || 0, 0)}</b>
        </div>
      </div>
      <div class="gate-pills gx-checks">${items.map(([id, ok, key]) => {
        /* The strategies chip names what is deciding. With an empty book
           and solo trading on, that is the robot itself - and printing
           the engine's internal name "robot" there would read as a
           strategy nobody can find in the list. */
        const names = id === "st" && g.strategies?.length
          ? (g.solo_robot ? I18N.t("gate.solo_robot") : g.strategies.join(", "))
          : "";
        /* A tick or a cross as well as the colour: the two states have
           to be told apart by shape, not by green against red alone. */
        return `<span class="pill ${ok ? "ok" : "no"}">${icon(ok ? "check" : "close")}<span>${
          I18N.t(key)}${names ? " \u00B7 " + esc(names) : ""}</span></span>`;
      }).join("")}</div>
      <ul class="gate-why">${why}</ul>
    </div>`;
}
function gateKey() {
  const slides = gateSlides();
  return JSON.stringify({
    i: S.gateSlide | 0,
    lang: I18N.lang,
    slides: slides.map((g) => ([
      g.symbol || "", g.timeframe || "", g.who || "nobody", Boolean(g.ready), Boolean(g.mt5),
      Boolean(g.auto_trade), (g.strategies || []).join(","), Boolean(g.solo_robot),
      Boolean(g.kill), Boolean(g.prop),
      Boolean(g.prop_locked), Boolean(g.ai_gate), (g.reasons || []).join(","), g.style || "normal",
      g.positions || 0,
    ]).join("|")),
  });
}
function gateHtml() {
  const slides = gateSlides();
  if ((S.gateSlide | 0) >= slides.length) S.gateSlide = Math.max(0, slides.length - 1);
  const idx = S.gateSlide | 0;
  const inner = gateSlideInnerHtml(slides[idx] || slides[0] || {});
  if (slides.length < 2) {
    return `<div class="card gate-card" id="trade-gate" data-gk="${esc(gateKey())}">
      <div class="chart-stage" id="gate-slide-stage">${inner}</div>
    </div>`;
  }
  return `<div class="card gate-card" id="trade-gate" data-gk="${esc(gateKey())}">
    <div class="chart-slider gate-slider">
      <button type="button" class="btn tiny ghost chart-nav" id="gate-prev" title="${I18N.t("gate.prev_sym")}" aria-label="${I18N.t("gate.prev_sym")}">‹</button>
      <div class="chart-stage" id="gate-slide-stage">${inner}</div>
      <button type="button" class="btn tiny ghost chart-nav" id="gate-next" title="${I18N.t("gate.next_sym")}" aria-label="${I18N.t("gate.next_sym")}">›</button>
    </div>
    <div class="chart-dots" id="gate-dots">${slides.map((s, i) => `<button type="button" class="chart-dot ${i === idx ? "on" : ""}" data-i="${i}" title="${esc(s.timeframe ? s.symbol + " · " + s.timeframe : (s.symbol || ""))}" aria-label="${esc(s.symbol || "")}"></button>`).join("")}</div>
  </div>`;
}
function patchGate() {
  const cur = $("trade-gate");
  if (!cur) return;
  const key = gateKey();
  if (S._gatePainted === key) return;
  S._gatePainted = key;
  const multi = gateSlides().length > 1;
  if (multi !== Boolean($("gate-prev"))) {
    const wrap = document.createElement("div");
    wrap.innerHTML = gateHtml();
    const next = wrap.firstElementChild;
    if (next) {
      cur.replaceWith(next);
      bindGateSlider();
    }
    return;
  }
  paintGateSlider();
}
function paintGateSlider(animDir) {
  const stage = $("gate-slide-stage");
  if (!stage) return;
  const slides = gateSlides();
  if ((S.gateSlide | 0) >= slides.length) S.gateSlide = Math.max(0, slides.length - 1);
  stage.innerHTML = gateSlideInnerHtml(slides[S.gateSlide | 0] || slides[0] || {});
  if (animDir) {
    stage.classList.remove("sw-next", "sw-prev");
    void stage.offsetWidth;
    stage.classList.add(animDir > 0 ? "sw-next" : "sw-prev");
    setTimeout(() => stage.classList.remove("sw-next", "sw-prev"), 380);
  }
  document.querySelectorAll("#gate-dots .chart-dot").forEach((el) => el.classList.toggle("on", Number(el.dataset.i) === (S.gateSlide | 0)));
}
function stepGateSlider(delta, jumpTo) {
  const slides = gateSlides();
  if (slides.length < 2) return;
  const prev = S.gateSlide | 0;
  const n = slides.length;
  const want = typeof jumpTo === "number" ? jumpTo : prev + delta;
  S.gateSlide = ((want % n) + n) % n;
  const anim = typeof jumpTo === "number" ? (S.gateSlide > prev ? 1 : -1) : Math.sign(delta);
  S._gatePainted = gateKey();
  paintGateSlider(anim);
}
function bindGateSlider() {
  const prev = $("gate-prev");
  const next = $("gate-next");
  if (prev) prev.onclick = () => stepGateSlider(-1);
  if (next) next.onclick = () => stepGateSlider(1);
  $("gate-dots")?.querySelectorAll(".chart-dot").forEach((el) => { el.onclick = () => stepGateSlider(0, Number(el.dataset.i)); });
  const stage = $("gate-slide-stage");
  if (stage && !stage._swipeBound) {
    stage._swipeBound = true;
    let x0 = 0, y0 = 0, dx = 0, touching = false;
    stage.addEventListener("touchstart", (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      touching = true;
      dx = 0;
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (!touching || !e.touches[0]) return;
      dx = e.touches[0].clientX - x0;
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (!touching) return;
      touching = false;
      const dy = (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : y0) - y0;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) return;
      if (Math.abs(dx) < 42) return;
      const rtl = document.documentElement.dir === "rtl";
      const dir = dx < 0 ? 1 : -1;
      stepGateSlider(rtl ? -dir : dir);
    }, { passive: true });
  }
}

function openChartDesk(symbol, timeframe, opts) {
  if (!symbol) return;
  S.chartFocus = { symbol, timeframe: timeframe || S.timeframe || "M15" };
  S.symbol = symbol;
  S.timeframe = S.chartFocus.timeframe;
  /* Read once when the workspace mounts, then cleared. Opening a chart
     from the grid should fill the screen; switching symbol from inside
     the workspace, or landing here any other way, must not change what
     the user already set. */
  S.chartFocusFull = Boolean(opts && opts.fullscreen);
  show("charts", { animate: true, closeMenu: true });
}
function closeChartDesk() {
  S.chartFocus = null;
  /* Back must always land on the ordinary chart list, never on a
     fullscreen desk with no navigation. The workspace's own back button
     drops fullscreen before calling this, but it is not the only route
     in -- closing from anywhere else has to be just as safe, and so is
     the EA dropping while the desk is fullscreen, which is why the
     three ways out of fullscreen live in one function. */
  leaveChartFullscreen();
  show("charts", { animate: true, closeMenu: false });
}

/* The prop rules on a page of their own, and the way back.
 *
 * A mode on the settings view rather than a new view, so that the
 * form, its bindings and its live-apply path are the one copy that
 * Settings already uses. What is remembered is where the trader came
 * FROM, because "back to backtest" has to be true - the same button
 * reached from Settings would be a lie, and so it is not rendered
 * there: the mode is only ever entered from here.
 */
function openPropFocus() {
  S._setFocus = "prop";
  S._setFocusFrom = S.view || "backtest";
  show("settings");
}

function closePropFocus() {
  const back = S._setFocusFrom || "backtest";
  S._setFocus = "";
  S._setFocusFrom = "";
  show(back);
}

function show(view, opts) {
  opts = opts || {};
  /* Leaving settings by any other route - the rail, the header, a
     keyboard shortcut - drops the focus, or the next visit to
     Settings would open with seven of its eight sections missing. */
  if (view !== "settings") { S._setFocus = ""; S._setFocusFrom = ""; }
  const stage = $("stage");
  if (!stage) return;
  const prev = S.mountedView;
  const changing = prev !== view;
  if (view === "profile" || view === "execution") view = "command";
  if (view === "settings" && changing && prev && prev !== "settings") S.setTab = "set-robot";
  // The calendar's day card is parented to <body> so no transformed ancestor
  // can break its fixed positioning - which also means leaving the calendar
  // does not take it with you. Dismiss it on every view change.
  if (changing) dismissCalendarCard();
  /* The strategy editor page holds the real #st-code-wrap element,
     borrowed out of the uploader card. Rendering a view rebuilds that
     card, so the borrowed element has to go home first or the document
     ends up with two of it - the stale one on screen and a fresh empty
     one in the card the upload button reads from. */
  if ($("st-page")) unmountStrategyEditorPage();
  S.view = view;
  localStorage.setItem("aurion.view", view);
  /* Top of the page for a new page - and the chart workspace is a new
     page even though it is the same view.

     This used to be guarded on the view NAME alone, and opening an EA
     chart does not change it: openChartDesk() sets S.chartFocus and calls
     show("charts") from the charts view, so `changing` was false and the
     stage kept whatever scroll offset the card list had. On a desktop the
     cards fit above the fold and nothing showed. On a phone they are one
     per row, so reaching any chart but the first means scrolling - and the
     workspace then mounted into a stage still scrolled several hundred
     pixels down. The .tv is about one viewport tall, so what you saw was
     its lower half: chart on half the screen, nothing on the other half,
     and the entire top bar - back, symbol, timeframe, indicators,
     settings - above the top edge with no sign it was there. Opening the
     side panel moved focus into it, the browser scrolled that into view,
     the offset snapped back to zero and the page "fixed itself".
     That is the whole bug. It was never the canvas.
   
     So the test is what is MOUNTED, not what the view is called: the view
     plus whatever else decides which page it renders. Re-renders - a tick
     arriving, a setting saved, reloadSettings restoring its own offset -
     produce the same key and are left alone. */
  const mountKey = view + (view === "charts" && S.chartFocus
    ? "\u0000" + S.chartFocus.symbol + "\u0000" + S.chartFocus.timeframe
    : "");
  const remounting = S.mountedKey !== mountKey;
  if (changing || remounting) {
    try { stage.scrollTop = 0; } catch { /* */ }
  }
  if (API.token) {
    clearTimeout(S._prefTimer);
    S._prefTimer = setTimeout(() => {
      API.post("/api/profile/settings", { last_view: S.view, symbol: S.symbol || "", timeframe: S.timeframe || "M15" }).then((r) => {
        if (r && r.ok) S.prefs = { ...(S.prefs || {}), ...(r.data || {}) };
      }).catch(() => {});
    }, 900);
  }
  if (opts.closeMenu !== false && (changing || opts.forceMenu === true)) setMenu(false);

  const paint = () => {
    S._paintTimer = null;
    const title = $("page-title");
    if (title) title.textContent = I18N.t(NAV.find((n) => n[0] === view)?.[1] || "nav.command");
    if (opts.nav !== false) {
      if (changing || !$("nav")?.querySelector("button[data-view]")) renderNav();
      else markNav();
    }
    /* A replay clock outlives nothing. The workspace is torn down on
       every view paint, and an interval still stepping a chart that
       is no longer on screen is a timer running for the rest of the
       session. */
    if (typeof AurionChartUI !== "undefined" && AurionChartUI.replayHalt) {
      try { AurionChartUI.replayHalt(); } catch (e) { /* non-fatal */ }
    }
    S.chart = null;
    /* Only the menus whose control has gone.
     *
     * This used to remove every portalled menu on the document,
     * which was safe while the only enhanced selects were the
     * stage's - they were about to be rebuilt anyway. It is not safe
     * now that the sheets and drawers parented to <body> have real
     * dropdowns too: their controls survive a view paint, and
     * enhanceSelects will not rebuild a menu for a select it has
     * already wrapped. The result would be a dropdown that opens
     * nothing. */
    document.querySelectorAll("body > .dd-menu").forEach((m) => {
      if (!m._sel || !m._sel.isConnected) m.remove();
    });
    /* Same reason as the calendar card above: the settings sheet, its
       scrim and its floating bar are parented to <body> so the stage's
       entrance transform cannot become their containing block. Which
       means the stage being rebuilt on the next line does not remove
       them - and it is unconditional rather than guarded on a view
       change, because Settings re-renders itself in place when the
       light cut or the breakpoint changes, and a leftover copy would
       give the document two #set-jump. */
    sweepSetSheet();
    stage.innerHTML = views[view] ? views[view]() : "";
    I18N.apply(stage);
    bindView(view);
    /* The whole document, not the stage. A view's own selects are only
       some of the selects it puts on screen - the rest are in sheets
       and drawers parented to <body>, where a stage-only pass never
       reached them and the operating system's list opened instead.
       See watchForSelects. */
    enhanceSelects(document);
    S.mountedView = view;
    S.mountedKey = mountKey;
    S.viewMode = viewMode();
    if (view === "command" || view === "execution") S._gatePainted = gateKey();
    stage.classList.remove("is-leaving");
    if (changing && opts.animate !== false) {
      stage.classList.add("is-entering");
      if (S._enterTimer) clearTimeout(S._enterTimer);
      S._enterTimer = setTimeout(() => stage.classList.remove("is-entering"), 480);
    }
  };

  if (S._paintTimer) {
    clearTimeout(S._paintTimer);
    S._paintTimer = null;
  }

  const animateOut = changing && opts.animate !== false && stage.innerHTML.trim();
  if (!animateOut) {
    paint();
    return;
  }
  stage.classList.add("is-leaving");
  S._paintTimer = window.setTimeout(paint, 120);
}

/**
 * Move the bar under a command-centre risk figure.
 *
 * Kept beside patchMetric rather than inside it because only two
 * figures on the page have a limit to be a fraction of, and giving
 * every metric an optional bar argument would mean eight call sites
 * passing undefined.
 */
function patchRiskBar(key, value, limit) {
  const b = document.querySelector(`[data-metric="${key}"]`);
  const row = b && b.closest(".ccx-risk-row");
  if (!row) return;
  const fill = row.querySelector(".ccx-risk-bar > i");
  const lim = Math.abs(Number(limit) || 0);
  const amt = Math.abs(Number(value) || 0);
  const pct = lim > 0 ? Math.min(100, (amt / lim) * 100) : 0;
  if (fill) fill.style.setProperty("--w", pct + "%");
  row.classList.toggle("is-near", lim > 0 && pct >= 75 && pct < 100);
  row.classList.toggle("is-over", lim > 0 && pct >= 100);
}

function patchMetric(key, value, suffix, signed) {
  const el = document.querySelector(`[data-metric="${key}"]`);
  if (!el) return;
  /* A currency is a separate word; a percent sign is not. Joining both
     with a space meant every figure carrying "%" was rendered as
     "0.56%" at first paint and rewritten as "0.56 %" by the first live
     tick - a silent shift on the daily P/L and the drawdown long
     before the masthead gained one. */
  const sep = suffix === "%" ? "" : " ";
  /* A value that is already text stays text. The leverage is handed in
     as "1:100", and fmt() put that through Number(), got NaN and wrote
     an em dash - so the figure rendered correctly and was then erased
     by the first live tick. Anything numeric still goes through fmt. */
  const shown = typeof value === "string" && value !== "" && Number.isNaN(Number(value))
    ? value
    : (signed ? fmtSigned(value) : fmt(value));
  const next = `${shown}${suffix ? sep + suffix : ""}`;
  if (el.textContent !== next) el.textContent = next;
  el.classList.toggle("up", Boolean(signed && Number(value) > 0));
  el.classList.toggle("down", Boolean(signed && Number(value) < 0));
}

/**
 * Wire the close buttons under `root`.
 *
 * Closing is real money and cannot be undone, so it asks first -- the
 * control now sits on a chip beside a chart, where a mis-tap on a phone
 * is easy. The button also disables itself while the request is in
 * flight: the old handler would happily fire a second close for the
 * same ticket if the first was slow, and the second arrives after the
 * position is gone.
 */
/**
 * Close every open position, after asking.
 *
 * There were two copies of this, on the header's emergency button and
 * on the Execution page's, and the chart's positions dock would have
 * made a third. They had already drifted - one reported failure with
 * a fallback message and the other showed `undefined` when the engine
 * sent no error string. One confirmation, one endpoint, one way of
 * reporting what happened.
 *
 * `reason` is passed through to the engine so the audit trail says
 * which control was pressed.
 */
async function flattenAll(reason) {
  const ok = await askConfirm({
    title: I18N.t("exec.close_all"),
    body: I18N.t("exec.confirm_flat"),
    ok: I18N.t("exec.close_all"),
    cancel: I18N.t("common.cancel"),
    danger: true,
  });
  if (!ok) return false;
  try {
    const r = await API.post("/api/flatten", { reason });
    toast(r && r.ok ? I18N.t("exec.close_all") : (errText(r)));
    await refresh(false);
    return !!(r && r.ok);
  } catch (err) {
    toast((err && err.message) || I18N.t("errors.generic"));
    return false;
  }
}

function bindCloseButtons(root) {
  (root || document).querySelectorAll("[data-close]").forEach((b) => {
    if (b.dataset.bound === "1") return;
    b.dataset.bound = "1";
    b.onclick = async () => {
      if (b.disabled) return;
      /* No question asked.
       *
       * Closing one position used to open a confirmation dialog. A
       * trader pressing Close has already decided - they are watching a
       * number move against them - and the dialog put a round trip
       * through a modal, a render and a second deliberate press between
       * the decision and the order. That is the slowest part of the
       * whole path by a wide margin, and it is the part that is pure
       * ceremony: the position is closed at market either way, and the
       * result is reported.
       *
       * Closing EVERYTHING still asks. One mis-tap there is every
       * position on the account, which is not the same decision.
       */
      b.disabled = true;
      /* Say something immediately. The order still has to reach the
         terminal and come back; without this the button simply goes
         dead and the trader presses it again. */
      const was = b.textContent;
      b.textContent = I18N.t("exec.closing");
      b.classList.add("is-busy");
      try {
        const r = await API.post("/api/order", { action: "close", ticket: +b.dataset.close });
        if (r && r.ok === false) toast(r.message || errText(r));
        await refresh(false);
      } catch (err) {
        toast((err && err.message) || I18N.t("errors.generic"));
      } finally {
        /* The button is usually gone by now, repainted away with the
           position. Re-enabling matters for the case where it is not:
           a refused close must leave a control the trader can press
           again. */
        b.disabled = false;
        b.classList.remove("is-busy");
        if (b.textContent === I18N.t("exec.closing")) b.textContent = was;
      }
    };
  });
}

function eaStale() {
  const ea = (S.snap && S.snap.experts) || {};
  return Array.isArray(ea.stale) ? ea.stale : [];
}

function eaStaleLabel() {
  const ea = (S.snap && S.snap.experts) || {};
  return I18N.t("ea.stale_pill", { n: eaStale().length, v: String(ea.version || "") });
}

function patchLive() {
  const v = S.view;
  paintNavAcc();
  if (v === "command" || v === "execution") patchGate();
  if (v === "command") {
    const wiz = $("cmd-wizard");
    if (wiz) wiz.hidden = eaLive();
    const eaPill = $("wiz-ea");
    if (eaPill) eaPill.textContent = I18N.t("status.ea_attached", { n: liveAgents().length });
    const hint = $("cmd-wizard")?.querySelector(".hero-copy .sub");
    if (hint && !eaLive()) hint.textContent = I18N.t("status.ea_waiting");
    const ingest = $("wiz-ingest");
    if (ingest && !eaLive()) ingest.textContent = eaIngestLine() || I18N.t("status.ea_file_hint");
    const mt = $("wiz-mt5");
    if (mt) {
      mt.className = "pill pill-mt5";
      mt.innerHTML = `<i class="dot dot-mt5 ${mt5Live() ? "live" : "down"}"></i>${I18N.t(mt5Live() ? "status.mt5_live" : "status.mt5_down")}`;
    }
    const cmdMt = $("cmd-mt5");
    if (cmdMt) cmdMt.innerHTML = `<i class="dot dot-mt5 ${mt5Live() ? "live" : "down"}"></i><span>${I18N.t(mt5Live() ? "status.mt5_live" : "status.mt5_down")}</span>`;
    const cmdEa = $("cmd-ea");
    if (cmdEa) cmdEa.textContent = I18N.t("status.ea_attached", { n: liveAgents().length });
    // An expert older than the one this build ships is worth saying on the
    // front page, not only on a settings tab nobody opens twice a year.
    const eaVer = $("wiz-eaver");
    if (eaVer) {
      const stale = eaStale();
      eaVer.hidden = stale.length === 0;
      if (stale.length) eaVer.textContent = eaStaleLabel();
    }
    const strip = $("conn-strip");
    if (strip) {
      const eng = strip.querySelector(".pill-engine");
      if (eng) eng.innerHTML = `<i class="dot dot-engine ${S.snap ? "live" : "down"}"></i><span>${I18N.t(S.snap ? "status.engine_live" : "status.engine_down")}</span>`;
    }
  }
  if (v === "command" && mt5Live()) {
    const acc = S.snap?.mt5?.account || {};
    const prop = S.snap?.prop || {};
    patchMetric("command.balance", acc.balance, acc.currency);
    /* The currency is a sibling of the figure now, not part of its text,
       so it is no longer passed as a suffix - doing so would print it
       twice. */
    patchMetric("command.equity", acc.equity);
    patchMetric("command.profit", acc.profit, "", true);
    const balLive = Number(acc.balance) || 0;
    if (balLive > 0) {
      patchMetric("command.profit_pct", ((Number(acc.profit) || 0) / balLive) * 100, "%", true);
    }
    patchMetric("command.daily_pl", prop.daily_pl_pct, "%", true);
    patchMetric("command.drawdown", prop.drawdown_pct, "%");
    /* The two risk figures carry a bar against their prop limit, and a
       bar that only moves on a full re-render is worse than no bar: it
       reads as live and is not. patchMetric writes text only, so the
       fill and the warning state are moved here. */
    const prof = prop.profile || {};
    patchRiskBar("command.daily_pl", prop.daily_pl_pct, prof.max_daily_loss_pct);
    patchRiskBar("command.drawdown", prop.drawdown_pct, prof.max_drawdown_pct);
    patchMetric("command.margin", acc.margin, acc.currency);
    patchMetric("command.free_margin", acc.margin_free, acc.currency);
    patchMetric("command.leverage", acc.leverage ? "1:" + acc.leverage : "—", "");
    const pos = S.snap?.positions || [];
    paintPositions("live-pos", pos, true);
    applyChartLevels();
  }
  if (v === "markets") {
    /* A combobox, not a <select>: the list is rebuilt when it opens, so
       the refresh only keeps the closed label in step. */
    const curLbl = document.querySelector("#sym .sympick-cur");
    if (curLbl && S.symbol && curLbl.textContent !== S.symbol) curLbl.textContent = S.symbol;
    const lbl = $("tick-lbl");
    if (lbl) lbl.textContent = tickLabel();
    /* One template for the first paint and the refresh. They used to be
       two copies of the same markup and had already begun to disagree.
       The list is only rebuilt when the symbols in it change; the
       prices inside it are patched - see paintWatchlist. */
    paintWatchlist();
    const empty = document.querySelector(".chart-box .empty");
    if (empty && eaLive() && S.candles.length) empty.remove();
    /* Same patcher the Command Centre uses, so the table updates in place
       instead of being rebuilt under the trader's cursor. */
    paintPositions("mk-pos", allPositions(), true);
  }
  if (v === "intelligence") {
    // The card that is literally named "live analysis" has to move too.
    patchAnalysisCard();
    // v54: per-chart intelligence — slider controls which chart's regime+features we show
    const ai = currentAiSlideState() || S.snap?.ai || {};
    paintChartSlider("ai", aiSlideInnerHtml);
    // regime may be string (legacy) or object (v54)
    const regimeEl = $("ai-regime");
    if (regimeEl) {
      const rg = ai.regime_obj || ai.regime;
      regimeEl.textContent = regLabel(typeof rg === "string" ? {name: rg} : rg);
    }
    const pattern = $("ai-pattern");
    if (pattern) {
      const pat = ai.pattern_obj || ai.pattern;
      pattern.textContent = typeof pat === "string" ? pat : (pat?.name || "—");
    }
    const samples = $("ai-samples");
    if (samples) samples.textContent = String(ai.samples || 0);
    const why = $("ai-why");
    if (why) {
      why.textContent = aiWhyText(ai);
    }
    // live features based on selected chart (ai_by_symbol)
    const featBox = $("ai-feat");
    if (featBox) {
      const feats = ai.features || {};
      const keys = Object.keys(feats);
      if (keys.length) {
        featBox.innerHTML = keys.slice(0,18).map((k)=>`<span>${esc(k)}</span><b class="mono">${fmt(feats[k],5)}</b>`).join("");
      } else {
        featBox.innerHTML = emptyMini(I18N.t("status.ai_idle"));
      }
    }
    const feed = $("ai-feed");
    if (feed) {
      const rows = (ai.activity || S.snap?.ai?.activity || []).slice(-16).reverse();
      feed.innerHTML = rows.length
        ? rows.map((row) => `<div class="row-line"><span class="ts">${esc(row.ts || "")}</span><span>${esc(row.text || "")}</span></div>`).join("")
        : emptyMini(I18N.t("status.ai_idle"));
    }
  }
  if (v === "execution") {
    fillSymbolField("ex-sym", defaultSymbol());
    setManualTradeEnabled(liveSymbols().length > 0);
    paintSwitch($("ex-auto"), Boolean(S.snap?.strategy?.auto_trade));
    const pos = S.snap?.positions || [];
    const orders = S.snap?.orders || [];
    paintPositions("live-exec-pos", pos, true);
    const ob = $("live-exec-ord");
    if (ob) ob.innerHTML = orders.length ? table(orders, ["ticket","symbol","type","volume","price"]) : emptyMini(I18N.t("status.no_orders"));
  }
  if (v === "terminal" && (S.termTab || "live") === "live") {
    const term = $("term");
    if (term && document.activeElement !== $("log-q")) {
      term.innerHTML = renderLogs($("log-q")?.value || "");
    }
  }
  if (v === "settings") {
    const msg = $("s-msg");
    const mt = S.snap?.mt5 || {};
    if (msg && !typing()) {
      msg.textContent = mt.last_error || (mt.connected ? I18N.t("status.mt5_live") : I18N.t("status.mt5_down"));
    }
    /* The connection card is live. It is the one card on this page
       whose facts change without anybody clicking - a terminal is
       closed, an expert is detached, a login is swapped - and a card
       that states them only at render time is a card that lies for as
       long as the page stays open. Rebuilt only when something in it
       actually moved, or every poll would blow away a half-typed
       field next to it. */
    /* The candle strip is the trader's own last bars, and bars keep
       arriving while the settings page is open. */
    paintCandlePreview();
    const linkCard = document.querySelector(".broker-link");
    if (linkCard) {
      const lk = mt.link || {};
      const key = [lk.route, lk.can_trade, lk.reason, lk.login, lk.server,
        lk.company, lk.leverage, lk.native_package, I18N.lang].join("|");
      if (S._linkKey !== key) {
        S._linkKey = key;
        linkCard.outerHTML = brokerLinkHtml();
      }
    }
    const pstat = S.snap?.prop || {};
    const pprof = pstat.profile || {};
    const st = $("risk-state");
    if (st) {
      const off = pstat.enabled === false;
      st.textContent = off ? I18N.t("risk.prop_off") : (pstat.locked ? I18N.t("status.safe_mode") : I18N.t("status.prop_ok"));
      st.className = "pr-state " + (off ? "is-off" : pstat.locked ? "is-locked" : "is-ok");
    }
    const lockWhy = $("risk-lock");
    if (lockWhy) lockWhy.textContent = pstat.lock_reason || "";
    /* The meters move by themselves, so the bar has to be patched with
       the figure above it. Patching only the number -- which is what
       happened before these became meters -- leaves a bar frozen at
       whatever it was when the page was rendered, which is worse than
       no bar: it reads as a live measurement and is not one. */
    paintPropMeter("risk-dpl", pstat.daily_pl_pct, pprof.max_daily_loss_pct);
    paintPropMeter("risk-dd", pstat.drawdown_pct, pprof.max_drawdown_pct);
    const autoOn = Boolean(S.snap?.strategy?.auto_trade);
    paintSwitch($("st-auto"), autoOn);
    const autoSub = $("st-auto-sub");
    if (autoSub) autoSub.textContent = I18N.t(autoOn ? "exec.auto_on" : "exec.auto_off");
    // How many robot trades are actually open is the one number on that card
    // that moves by itself, so it is patched rather than left at render time.
    const slotsNow = $("st-slots-now");
    if (slotsNow) {
      const stx = S.snap?.strategy || {};
      const cap = stx.cap_effective ?? stx.max_open_trades ?? 2;
      const openNow = stx.open_trades ?? 0;
      slotsNow.textContent = I18N.t("slots.state", { n: openNow, cap, free: Math.max(0, cap - openNow) });
      const dots = slotsNow.parentElement?.querySelector(".slot-dots");
      if (dots) {
        const want = Math.min(12, Math.max(cap, openNow));
        if (dots.children.length !== want) {
          dots.innerHTML = Array.from({ length: want }, () => "<i></i>").join("");
        }
        Array.prototype.forEach.call(dots.children, (el, i) => el.classList.toggle("on", i < openNow));
      }
    }
    const hero = $("st-auto")?.closest(".robot-hero");
    if (hero) hero.classList.toggle("is-on", autoOn);
    const propOn = pstat.enabled !== false;
    paintSwitch($("prop-enable"), propOn);
    const psub = $("prop-enable-sub");
    if (psub) psub.textContent = I18N.t(propOn ? "risk.prop_on" : "risk.prop_off");
    const rfLive = S.snap?.strategy?.risk_free || {};
    paintSwitch($("st-rf"), rfLive.enabled);
    const rfSteps = $("st-rf-steps");
    if (rfSteps && document.activeElement !== rfSteps) {
      rfSteps.value = rfLive.steps ?? 3;
      const n = $("st-rf-steps-n");
      if (n) n.textContent = String(rfSteps.value);
      const ladder = $("st-rf-ladder");
      if (ladder) ladder.innerHTML = rfLadderHtml(rfLive);
    }

    const dgLive = S.snap?.strategy?.danger_guard || {};
    paintSwitch($("st-danger"), dgLive.enabled);
    const dgSwLive = $("st-danger");
    if (dgSwLive) dgSwLive.disabled = propOn;
    const dgSensLive = $("st-danger-sens");
    if (dgSensLive) dgSensLive.disabled = propOn;
    const dgSub = $("st-danger-sub");
    if (dgSub) dgSub.textContent = I18N.t(propOn ? "strategies.danger_prop_note" : "strategies.danger_help");
    const lk = $("pr-lock");
    const uk = $("pr-unlock");
    if (lk) lk.disabled = !propOn;
    if (uk) uk.disabled = !propOn;
  }
  if (v === "charts" || v === "markets") { applyChartLevels(); paintTicketPrices(); }
  if ((v === "execution" || (v === "terminal" && S.termTab === "robot")) && $("robot-term")) {
    const box = $("robot-term");
    if (box && document.activeElement !== $("log-q")) box.innerHTML = renderRobotLogs($("log-q")?.value || "");
  }
  if (v === "terminal" && S.termTab === "robot") {
    const term = $("term");
    if (term && document.activeElement !== $("log-q")) term.innerHTML = renderRobotLogs($("log-q")?.value || "");
  }
  if (v === "strategies" || v === "settings" || v === "command" || v === "execution") {
    patchStrategyLive();
  }
}

/* A strategy card says "enabled" twice: with the switch at the top and with
   the state pill under it. They had drifted apart - the live patcher rewrote
   the pill's words and left its colour alone, so a strategy that had just
   been turned off still read "Disabled" in the green of an enabled one until
   something rebuilt the tab. Both markers are painted here, from one value,
   so they cannot disagree again. */
function paintStrategyEnabled(name, enabled) {
  const on = Boolean(enabled);
  const pill = document.querySelector('[data-st-on="' + name + '"]');
  if (pill) {
    pill.textContent = I18N.t(on ? "strategies.enable" : "strategies.disable");
    pill.classList.toggle("on", on);
  }
  const sw = document.querySelector('button.switch[data-st="' + name + '"]');
  if (sw) {
    sw.classList.toggle("on", on);
    // The pressed state is how a screen reader hears this switch at all.
    sw.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const card = document.querySelector('[data-st-card="' + name + '"]');
  if (card) card.classList.toggle("is-off", !on);
}

function patchStrategyLive() {
  const st = S.snap?.strategy || {};
  // A strategy was added/removed (upload, delete, first toggle): the static
  // patcher cannot create or drop cards, so rebuild the current view once.
  const grid = $("st-live-grid");
  if (grid) {
    const have = grid.querySelectorAll("[data-st-card]").length;
    const want = (st.items || []).length;
    if (want && have !== want) {
      show(S.view, { animate: false, closeMenu: false, nav: false });
      return;
    }
  }
  strategyItems().forEach((it) => {
    const act = $("[data-st-act=\"" + it.name + "\"]") || document.querySelector('[data-st-act="' + it.name + '"]');
    const ev = document.querySelector('[data-st-eval="' + it.name + '"]');
    const on = document.querySelector('[data-st-on="' + it.name + '"]');
    const sw = document.querySelector('button.switch[data-st="' + it.name + '"]');
    const wr = document.querySelector('[data-st-wr="' + it.name + '"]');
    const net = document.querySelector('[data-st-net="' + it.name + '"]');
    const n = document.querySelector('[data-st-n="' + it.name + '"]');
    const wl = document.querySelector('[data-st-wl="' + it.name + '"]');
    const pf = document.querySelector('[data-st-pf="' + it.name + '"]');
    const avg = document.querySelector('[data-st-avg="' + it.name + '"]');
    const state = stState(it);
    const dot = document.querySelector('[data-st-dot="' + it.name + '"]');
    if (act) {
      act.textContent = state.act || "idle";
      act.className = "mono " + stActClass(state.act);
    }
    if (dot) dot.classList.toggle("is-live", !!state.live);
    if (ev && state.why) {
      ev.textContent = state.why;
      // Hovering the line gives the running tally, so a desk that has been
      // quiet all session can be read at a glance: one rule doing all the
      // refusing is a setting to change, a spread of rules is just a slow market.
      const tally = refusalTally(it);
      if (tally) ev.setAttribute("title", tally); else ev.removeAttribute("title");
    }
    if (on || sw) paintStrategyEnabled(it.name, it.enabled);
    if (wr) wr.textContent = fmt(it.win_rate || 0, 1) + "%";
    if (net) {
      net.textContent = fmt(it.net || 0);
      net.className = "mono " + clsPnl(it.net);
    }
    if (n) n.textContent = String(it.trades || 0);
    /* The per-symbol strip has to be patched too. The second stats row
       was once left out of this loop and sat at whatever it was when
       the tab was built; this is the same trap. */
    // The second stats row was never patched at all, so the record, the
    // profit factor and the average sat at whatever they were when the tab
    // was last built.
    if (wl) wl.innerHTML = String(it.wins || 0) + '<i class="sep">/</i>' + String(it.losses || 0);
    if (pf) pf.textContent = it.profit_factor === null || it.profit_factor === undefined
      ? "—" : fmt(it.profit_factor, 2);
    if (avg) {
      avg.textContent = fmt(it.avg || 0);
      avg.className = "mono " + clsPnl(it.avg);
    }
  });
  const sig = S.snap?.last_signal;
  /* No #st-live-sig any more - the strategies banner was removed, and
     the per-strategy cards carry their own state. */
  const liveSig = $("live-signal");
  if (liveSig && sig) {
    const b = liveSig.querySelector("b");
    if (b) b.textContent = `${sig.action || "—"} ${sig.symbol || ""}`;
  }
}

function syncLive() {
  if ($("desk")?.classList.contains("hidden")) return;
  headerState();
  if (typing()) return;
  const mode = viewMode();
  if (S.mountedView === S.view && S.viewMode && S.viewMode !== mode && ["command", "charts", "markets", "execution"].includes(S.view)) {
    show(S.view, { animate: false, closeMenu: false, nav: false });
    return;
  }
  patchLive();
}

function scheduleSync() {
  if (S._syncTimer) return;
  S._syncTimer = setTimeout(() => {
    S._syncTimer = null;
    syncLive();
  }, 200);
}

function tapeMode() {
  const snap = S.snap || {};
  if (snap.tape) return String(snap.tape);
  if ((snap.backtest || {}).running) return "backtest";
  if (testerAgents().length && !liveAgents().length) return "tester";
  if (eaLive()) return "live";
  return "idle";
}
/* The expert went away while the chart was filling the screen.
 *
 * Reported: "I disconnect the EA while I am in the chart; the chart goes
 * and the desk is still fullscreen." Fullscreen is a chart mode - it
 * hides the navigation, the header and the view head precisely because
 * the chart is the only thing worth looking at. The moment there is no
 * chart to look at, that bargain is off and the trader is left on a
 * blank page with no way out but a reload.
 *
 * So the link is watched the way the kill switch is: one reactor, called
 * with the state after the change, comparing against the last value it
 * saw. Only the falling edge does anything, and only when the desk is
 * actually in fullscreen - a trader who never opened one must not have
 * their view rearranged because an expert dropped.
 */
function noteEaLink() {
  const live = eaLive();
  const was = S._eaLinkState;
  S._eaLinkState = live;
  if (was === undefined || was === live || live) return;
  leaveChartFullscreen();
}

/** Drop every form of fullscreen the chart can be in. Safe to call twice. */
function leaveChartFullscreen() {
  let was = false;
  try {
    was = Boolean(document.body && document.body.classList.contains("chart-full"));
  } catch (e) { /* non-fatal */ }
  try {
    if (typeof AurionChartUI !== "undefined" && AurionChartUI.isFullscreen()) {
      was = true;
      AurionChartUI.setFullscreen(false);
    }
  } catch (e) { /* non-fatal */ }
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      was = true;
      document.exitFullscreen().catch(() => {});
    }
  } catch (e) { /* non-fatal */ }
  try { document.body.classList.remove("chart-full"); } catch (e) { /* non-fatal */ }
  S.chartFocusFull = false;
  return was;
}

/* ------------------------------------------------------ the engine light
 *
 * Asked for: the engine's state in the header has to be true NOW.
 *
 * It was not, and the reason was one line in refresh():
 *
 *     } else S.snap = S.snap || null;
 *
 * A failed poll keeps the last good snapshot - which is right for the
 * tables, because a stale number with a stale look is better than a
 * screen that empties itself every time a request times out. But the
 * header chip was reading Boolean(S.snap), "have we ever had a
 * snapshot", and calling it "Engine: live". An engine that died at
 * 10:02 stayed green until somebody reloaded the page. The one light
 * whose entire job is to say whether the engine is there was the one
 * thing on the screen that could not say it.
 *
 * Three sources now feed it, fastest first:
 *
 *   1. the live socket. The desk's /ws is a proxy of the engine's own
 *      stream, so the backend knows the instant the upstream drops and
 *      sends {type:"engine", state:"offline"}. Any other message on
 *      that socket came THROUGH the engine, so it is proof of life.
 *   2. /api/health - unauthenticated, no engine round trip, and it
 *      already answers engine: online|offline plus what the supervisor
 *      is doing about it. Polled every two seconds while the engine is
 *      down or has been quiet, and not at all while messages are
 *      arriving.
 *   3. the twelve-second snapshot poll, which is now allowed to report
 *      a failure instead of throwing it away.
 *
 * The flip repaints the header immediately rather than waiting for the
 * next render pass, because "in the moment" is the whole request.
 */
const ENGINE_PROBE_MS = 2000;
const ENGINE_SILENCE_MS = 8000;

/* How many times in a row the engine has to fail to answer before the
 * light goes red.
 *
 * Reported: "the engine keeps going off and on in the desk". It did,
 * and this was the desk's half of it. The light flipped on a SINGLE
 * missed answer - one slow /api/health, one proxy socket that
 * reconnected - while the thing whose job it is to act on a dead
 * engine, the supervisor, requires three misses before it will even
 * consider restarting it. The light was stricter than the watchdog,
 * so it reported deaths the watchdog did not believe in.
 *
 * Going UP is still instant: one message from the engine, or one good
 * health answer, and the light is green in that moment. Only the bad
 * news waits for a second opinion, which is the asymmetry a trader
 * actually wants - and two probes is under half a second, so a real
 * death is still reported at once.
 */
const ENGINE_DOWN_MISSES = 2;

/* How long an engine has to be gone before the MT5 light follows it
 * down. See mt5Live(). */
const ENGINE_DOWN_GRACE_MS = 6000;

function engineUp() { return S._engineUp === true; }

/** One place where the light changes, so every source agrees. */
function noteEngine(up, why) {
  const now = Date.now();
  const next = Boolean(up);
  if (next) {
    S._engineSeenAt = now;
    S._engineMiss = 0;
  } else {
    S._engineMiss = (S._engineMiss || 0) + 1;
    /* Not yet. One miss is a slow answer; the next probe decides.
       A probe is scheduled immediately rather than waiting out the
       two second cadence, so the confirmation costs a moment. */
    if (S._engineMiss < ENGINE_DOWN_MISSES && S._engineUp !== false) {
      if (!S._engineRecheck) {
        S._engineRecheck = setTimeout(() => {
          S._engineRecheck = null;
          probeEngine();
        }, 400);
      }
      return;
    }
  }
  if (S._engineUp === next) return;
  S._engineUp = next;
  S._engineSince = now;
  S._engineWhy = why || "";
  /* The MT5 light follows this one only after a grace period, so the
     moment the grace runs out has to repaint by itself - otherwise it
     changes on whatever event happens to arrive next, which on a dead
     engine is nothing at all. */
  if (S._engineGrace) { clearTimeout(S._engineGrace); S._engineGrace = null; }
  if (!next) {
    S._engineGrace = setTimeout(() => {
      S._engineGrace = null;
      try { headerState(); } catch (e) { /* non-fatal */ }
    }, ENGINE_DOWN_GRACE_MS + 100);
  }
  try { headerState(); } catch (e) { /* a light must not break the desk */ }
}

/* Deliberately not API.get: that sends the token, and API.req lets a
   network error throw - which is exactly the case being measured. */
async function probeEngine() {
  let up = false;
  let sup = null;
  try {
    const res = await fetch("/api/health", { credentials: "same-origin", cache: "no-store" });
    if (res.ok) {
      const j = await res.json();
      /* "busy" counts as up.
         An engine that answered seconds ago and is quiet right now -
         saving candles, running a backtest, waiting on a MetaTrader
         call that is taking its time - has not gone anywhere, and
         painting it dead is what made the light flash on and off
         while the terminal was reconnecting. A genuinely dead engine
         refuses the connection instantly and keeps refusing it, and
         after the grace the desk is told "offline" outright. */
      const state = String((j && j.engine) || "");
      up = state === "online" || state === "busy";
      S._engineBusy = state === "busy";
      sup = (j && j.supervisor) || null;
    }
  } catch (e) { up = false; }
  S._engineSup = sup;
  noteEngine(up, "health");
  return up;
}

function startEngineWatch() {
  if (S._engineWatch) return;
  S._engineWatch = setInterval(() => {
    /* A hidden tab is not a trading desk. The first probe after it
       comes back is what matters, and the visibility handler does it. */
    if (document.hidden) return;
    const quiet = (Date.now() - (S._engineSeenAt || 0)) > ENGINE_SILENCE_MS;
    if (S._engineUp !== true || quiet) probeEngine();
  }, ENGINE_PROBE_MS);
  try {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) probeEngine();
    });
  } catch (e) { /* non-fatal */ }
}

function stopEngineWatch() {
  if (S._engineWatch) { clearInterval(S._engineWatch); S._engineWatch = null; }
}

function headerState() {
  noteEaLink();
  const eng = $("st-engine");
  const mtEl = $("st-mt5");
  if (!eng || !mtEl) return;
  const engLive = engineUp();
  const mtLive = mt5Live();
  const acc = S.snap?.mt5?.account || {};
  const killed = Boolean(S.snap?.kill_switch);
  const eq = mtLive ? fmt(acc.equity) : "";
  const tape = tapeMode();
  const key = (engLive ? "1" : "0") + (mtLive ? "1" : "0") + eq + (killed ? "1" : "0") + I18N.lang + (acc.currency || "") + tape + String((S.backtest || {}).running || "") + String(Boolean(S.snap?.strategy?.auto_trade)) + String(acc.balance || "") + String(acc.profit || "");
  if (S._hdrKey === key) return;
  S._hdrKey = key;
  eng.dataset.state = engLive ? "live" : "down";
  eng.textContent = I18N.t(engLive ? "status.engine_live" : "status.engine_down");
  /* Since when, on hover. No new string: the label it already carries,
     and a clock in the trader's own locale. The question after "is it
     down" is always "since when", and the log is three clicks away. */
  try {
    const since = S._engineSince ? new Date(S._engineSince).toLocaleTimeString(I18N.lang) : "";
    eng.title = since ? `${eng.textContent} · ${since}` : eng.textContent;
  } catch (e) { /* a tooltip is not worth an exception */ }
  mtEl.dataset.state = mtLive ? "live" : "down";
  mtEl.textContent = I18N.t(mtLive ? "status.mt5_live" : "status.mt5_down");
  const tapeEl = $("st-tape");
  if (tapeEl) {
    const runningBt = Boolean((S.backtest || S.snap?.backtest || {}).running);
    const mode = runningBt ? "backtest" : tape;
    tapeEl.dataset.state = mode;
    tapeEl.textContent = I18N.t(mode === "tester" || mode === "backtest" ? "tape.backtest" : (mode === "live" ? "tape.live" : "tape.idle"));
  }
  // AI chip removed from header per user request — no st-ai here
  const eqEl = $("st-eq");
  if (eqEl) {
    eqEl.textContent = mtLive ? `${fmt(acc.equity)} ${acc.currency || ""}`.trim() : "";
    eqEl.hidden = !mtLive;
  }
  const kill = $("btn-kill");
  if (kill) {
    kill.textContent = I18N.t(killed ? "exec.unkill" : "exec.kill");
    kill.classList.toggle("kills", killed);
  }
  const langBtn = $("btn-lang");
  if (langBtn) langBtn.textContent = I18N.lang.toUpperCase();
  paintHdrDrawer();
}

// Mobile pull-down drawer: statuses + equity that the narrow header hides.
// AI chip removed per user request — only engine/mt5/tape/auto/kill remain.
function hdrDrawerHtml() {
  const snap = S.snap || {};
  const acc = snap.mt5?.account || {};
  const mtLive = mt5Live();
  const engLive = engineUp();
  const tape = tapeMode();
  const runningBt = Boolean((S.backtest || snap.backtest || {}).running);
  const tapeModeNow = runningBt ? "backtest" : tape;
  const killed = Boolean(snap.kill_switch);
  const auto = Boolean(snap.strategy?.auto_trade);
  const chip = (state, label) => `<span class="st-chip" data-state="${state}">${esc(label)}</span>`;
  const chips = [
    chip(engLive ? "live" : "down", I18N.t(engLive ? "status.engine_live" : "status.engine_down")),
    chip(mtLive ? "live" : "down", I18N.t(mtLive ? "status.mt5_live" : "status.mt5_down")),
    chip(tapeModeNow, I18N.t(tapeModeNow === "tester" || tapeModeNow === "backtest" ? "tape.backtest" : (tapeModeNow === "live" ? "tape.live" : "tape.idle"))),
    chip(auto ? "live" : "down", I18N.t(auto ? "exec.auto_on" : "exec.auto_off")),
    chip(killed ? "down" : "live", I18N.t(killed ? "exec.unkill" : "exec.kill")),
  ];
  const kpi = (label, value) => `<div class="hdr-kpi"><span>${esc(label)}</span><b class="mono">${esc(value)}</b></div>`;
  const cur = acc.currency || "";
  const kpis = mtLive
    ? kpi(I18N.t("command.equity"), `${fmt(acc.equity)} ${cur}`.trim())
      + kpi(I18N.t("command.balance"), `${fmt(acc.balance)} ${cur}`.trim())
      + kpi(I18N.t("command.profit"), `${fmt(acc.profit)} ${cur}`.trim())
    : `<p class="sub" style="margin:0">${I18N.t("errors.no_mt5")}</p>`;
  return `<div class="hdr-chips">${chips.join("")}</div><div class="hdr-kpis">${kpis}</div>`;
}
function paintHdrDrawer() {
  const dr = $("hdr-drawer");
  if (dr && !dr.hidden) dr.innerHTML = hdrDrawerHtml();
}
function toggleHdrDrawer(force) {
  const dr = $("hdr-drawer");
  const btn = $("btn-hdr-drawer");
  if (!dr || !btn) return;
  const open = typeof force === "boolean" ? force : dr.hidden;
  dr.hidden = !open;
  btn.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    dr.innerHTML = hdrDrawerHtml();
    // A drawer that reopens where it was last scrolled looks broken on a phone:
    // you tap the menu and land in the middle of a list you have never seen.
    dr.scrollTop = 0;
  }
}

function accTypeLabel(kind) {
  /* Lower-cased: the engine sends "Demo" and the pack keys it as "demo",
     so the label fell through to the raw word for every account type
     whose case did not happen to match. */
  const key = "account." + String(kind || "").toLowerCase();
  return I18N.has(key) ? I18N.t(key) : kind;
}

function stAbout(name) {
  const about = {
    ema_rsi: "strategies.ema_rsi_about",
    price_action: "strategies.price_action_about",
    atr_breakout: "strategies.atr_breakout_about",
    smart_money: "strategies.smart_money_about",
  };
  return I18N.t(about[name] || "strategies.active");
}

function strategyStatsOf(name) {
  const key = String(name || "");
  const ledger = (S.snap && S.snap.strategy && S.snap.strategy.stats) || {};
  if (key && ledger[key]) return ledger[key];
  const it = strategyItems().find((x) => x.name === key);
  if (it) return { win_rate: it.win_rate, net: it.net, trades: it.trades };
  return { win_rate: 0, net: 0, trades: 0 };
}
function strategyLabel(name) {
  const key = String(name || "").trim();
  if (!key || key === "desk" || key === "manual") return I18N.t("strategies.none");
  // The backtest-only robot mode is not a strategy and its internal id
  // would read as one in every place a run is titled.
  if (key === "robot") return I18N.t("bt.robot_only");
  if (key.startsWith("@")) return key.slice(1);
  return key;
}
function operatorName() {
  const u = S.user || {};
  return String(u.display_name || u.username || "AURION").trim() || "AURION";
}
function preferredStrategy() {
  if (S.ticket && S.ticket.strategy) return S.ticket.strategy;
  const picked = String($("ct-st")?.value || "").trim();
  if (picked) return picked;
  const on = strategyItems().filter((it) => it.enabled);
  if (on.length) return on[0].name;
  return "";
}
/**
 * The manual ticket, on the chart and in the EA chart's Trade panel.
 *
 * The old layout was a row of three identical number fields followed by
 * six ghost buttons of equal weight - set SL, set TP, clear SL, clear TP,
 * buy, sell - all the same size and colour. The two that send money
 * looked exactly like the four that do not, the pair of clear buttons
 * took as much room as the order itself, and on a phone the whole lot
 * wrapped into a block of near-identical pills.
 *
 * It is laid out by job now. Volume has steppers, because the lot is
 * nudged far more often than it is typed. Stop and target own a row each
 * with their two verbs - take it from the chart, clear it - as small
 * icon buttons rather than full-width text. Buy and sell are one pair at
 * the bottom, sized for a thumb, each showing the side of the spread it
 * would actually cross, so the price you are hitting is on the button you
 * press rather than somewhere else on the screen.
 *
 * Every id the existing wiring binds to is kept, so this is a change of
 * layout and not of behaviour.
 */
function chartTicketHtml() {
  const t = S.ticket || S.manual || {};
  const who = operatorName();
  const sym = (S.chartFocus && S.chartFocus.symbol) || S.symbol;
  /* The lot field steps the way this broker's book does, not the way
     0.01 books do. Re-applied on every repaint too, because the
     specification can arrive after the ticket has been drawn. */
  const ctLots = lotBounds(sym);
  const tick = (S.snap && S.snap.ticks && S.snap.ticks[sym]) || {};
  /* This instrument's step, not the desk's, and the BROKER'S tick
     rather than the number of digits the desk chooses to print -
     these three fields become an order. Re-applied on every repaint
     by paintTicketSteps below, exactly like the lot bounds above,
     because the specification and the first quote both arrive after
     the ticket has been drawn and a grid guessed in the meantime is
     the one that snapped a 1.0936 stop onto the entry price. */
  const pStep = priceStep(sym, tick.bid);
  return `<div class="chart-ticket" id="chart-ticket">
      <div class="ct-head">
        <h3>${I18N.t("exec.manual")}</h3>
        <p class="sub">${I18N.t("exec.chart_hint")} · ${esc(who)}</p>
      </div>

      <div class="ct-row ct-vol">
        <span class="ct-lab">${I18N.t("exec.volume")}</span>
        <div class="ct-step">
          <button type="button" class="ct-pm" data-vol="-1" aria-label="-">${icon("minus")}</button>
          <input id="ct-vol" type="number" step="${ctLots.step}" min="${ctLots.min}"${ctLots.max > 0 ? ` max="${ctLots.max}"` : ""} inputmode="decimal"
                 aria-label="${esc(I18N.t("exec.volume"))}"
                 value="${esc(String(ticketLot()))}" />
          <button type="button" class="ct-pm" data-vol="1" aria-label="+">${icon("plus")}</button>
        </div>
      </div>

      <div class="ct-row ct-type">
        <span class="ct-lab">${I18N.t("exec.order_type")}</span>
        <select id="ct-type" aria-label="${esc(I18N.t("exec.order_type"))}">
          <option value="market"${t.type === "limit" || t.type === "stop" ? "" : " selected"}>${I18N.t("exec.market")}</option>
          <option value="limit"${t.type === "limit" ? " selected" : ""}>${I18N.t("exec.limit")}</option>
          <option value="stop"${t.type === "stop" ? " selected" : ""}>${I18N.t("exec.stop")}</option>
        </select>
      </div>

      <div class="ct-row ct-lv ct-entry" id="ct-entry-row" hidden>
        <span class="ct-lab">${I18N.t("exec.entry")}</span>
        <!-- As many decimals as this instrument's prices need - four on
             a narrow FX pair, two on gold. The step has to agree with
             that: a field that steps by 0.00001 while showing two
             decimals snaps the arrow keys to digits it will not then
             display. See priceDp. -->
        <input id="ct-price" type="number" step="${pStep}" inputmode="decimal"
               aria-label="${esc(I18N.t("exec.entry"))}"
               value="${esc(priceField(t.price, sym))}" placeholder="${esc(I18N.t("exec.chart_click"))}" />
        <button type="button" class="ct-ic" id="ct-pick-price"
                title="${esc(I18N.t("exec.set_entry"))}" aria-label="${esc(I18N.t("exec.set_entry"))}">${icon("target")}</button>
        <button type="button" class="ct-ic" id="ct-clear-price"
                title="${esc(I18N.t("exec.clear_entry"))}" aria-label="${esc(I18N.t("exec.clear_entry"))}">${icon("close")}</button>
      </div>

      <div class="ct-levels">
        <div class="ct-row ct-lv">
          <span class="ct-lab sl">${I18N.t("exec.sl")}</span>
          <input id="ct-sl" type="number" step="${pStep}" inputmode="decimal"
                 aria-label="${esc(I18N.t("exec.sl"))}"
                 value="${esc(priceField(t.sl, sym))}" placeholder="${esc(I18N.t("exec.chart_click"))}" />
          <button type="button" class="ct-ic" id="ct-pick-sl"
                  title="${esc(I18N.t("exec.set_sl"))}" aria-label="${esc(I18N.t("exec.set_sl"))}">${icon("target")}</button>
          <button type="button" class="ct-ic" id="ct-clear-sl"
                  title="${esc(I18N.t("exec.clear_sl"))}" aria-label="${esc(I18N.t("exec.clear_sl"))}">${icon("close")}</button>
        </div>
        <div class="ct-row ct-lv">
          <span class="ct-lab tp">${I18N.t("exec.tp")}</span>
          <input id="ct-tp" type="number" step="${pStep}" inputmode="decimal"
                 aria-label="${esc(I18N.t("exec.tp"))}"
                 value="${esc(priceField(t.tp, sym))}" placeholder="${esc(I18N.t("exec.chart_click"))}" />
          <button type="button" class="ct-ic" id="ct-pick-tp"
                  title="${esc(I18N.t("exec.set_tp"))}" aria-label="${esc(I18N.t("exec.set_tp"))}">${icon("target")}</button>
          <button type="button" class="ct-ic" id="ct-clear-tp"
                  title="${esc(I18N.t("exec.clear_tp"))}" aria-label="${esc(I18N.t("exec.clear_tp"))}">${icon("close")}</button>
        </div>
      </div>

      <!-- What those two levels are actually worth. A stop written in
           price says nothing about the size of the loss; this says it
           in points and in money, at the lot in the field above, and
           updates as any of the three change. -->
      <p class="ct-risk" id="ct-risk" aria-live="polite" hidden></p>

      <div class="ct-sides">
        <button class="ct-side sell" type="button" id="ct-sell">
          <span>${I18N.t("exec.sell")}</span>
          <b class="mono" id="ct-bid">${price(tick.bid, sym)}</b>
        </button>
        <button class="ct-side buy" type="button" id="ct-buy">
          <span>${I18N.t("exec.buy")}</span>
          <b class="mono" id="ct-ask">${price(tick.ask, sym)}</b>
        </button>
      </div>
      <p class="sub" id="ct-msg"></p>
    </div>`;
}

/**
 * Keep the two prices on the buy and sell buttons live.
 *
 * They are on the buttons so the trader can see what they are about to
 * cross without looking away, which only holds if they keep up with the
 * feed rather than freezing at whatever the price was when the panel was
 * built.
 */
function paintTicketPrices() {
  const sym = (S.chartFocus && S.chartFocus.symbol) || S.symbol;
  const tick = (S.snap && S.snap.ticks && S.snap.ticks[sym]) || null;
  const bid = $("ct-bid"), ask = $("ct-ask");
  if (bid) bid.textContent = tick ? price(tick.bid, sym) : "—";
  if (ask) ask.textContent = tick ? price(tick.ask, sym) : "—";
  /* A market order's risk is measured from the live quote, so it moves
     with the quote. Here rather than on a timer of its own: this is
     already the function the tick wakes up. */
  paintTicketSteps(sym, tick);
  paintTicketRisk();
}

/**
 * Put the right grid under the three price fields.
 *
 * The ticket is drawn before the broker's specification and before the
 * first quote, so the step it was born with can be a guess. The lot
 * field has always been corrected on every repaint for exactly that
 * reason; the price fields were not, and kept whatever they were given
 * for the rest of the session - 0.01 on a five-digit pair, which is a
 * grid one arrow key wide enough to put a stop on top of its entry.
 *
 * The VALUE is never touched here. Only the step: re-rounding what the
 * trader typed, in a repaint they did not ask for, would be the same
 * bug wearing a different hat.
 */
function paintTicketSteps(symbol, tick) {
  const sample = tick && Number(tick.bid) > 0 ? Number(tick.bid) : 0;
  const step = priceStep(symbol, sample);
  for (const id of ["ct-price", "ct-sl", "ct-tp"]) {
    const el = $(id);
    if (el && el.getAttribute("step") !== step) el.setAttribute("step", step);
  }
}

/**
 * The lot size, from the one place that owns it.
 *
 * There used to be two: Settings persisted `manual_volume` on the
 * engine, while the manual ticket and the EA chart each started from a
 * hard-coded 0.10 and remembered their own value in the page. Changing
 * the lot in Settings left the ticket on its old number, so "my lot is
 * 0.01" and "the ticket says 0.10" were both true at once.
 */
function deskLot() {
  const st = (S.snap && S.snap.strategy) || {};
  const v = Number(st.manual_volume);
  return v > 0 ? v : 0.10;
}

/**
 * Lot the ticket should show.
 *
 * What the user last typed into the ticket, unless the setting has been
 * changed since - in which case the setting wins.
 *
 * Reported: changing the lot in Settings from 1 to 2 left the market
 * ticket and the EA chart still offering 1. S.ticket.vol is remembered
 * for the length of the session and had no expiry, so the first number
 * ever typed into a ticket outranked every later change to the setting,
 * permanently and silently. A trader who sets 2 in Settings and sends
 * what the ticket shows sends 1, and nothing on screen said so.
 *
 * The remembered value is kept - retyping a one-off size on a single
 * ticket must not be lost on the next repaint - but it is tagged with
 * the setting that was in force when it was typed. When the setting
 * moves, the tag no longer matches and the new setting takes over.
 */
function ticketLot() {
  const t = S.ticket || {};
  const setting = deskLot();
  const typed = Number(t.vol);
  if (!(typed > 0)) return setting;
  // Typed before the setting changed: the setting is the newer intent.
  if (Number(t.volFrom) !== setting) return setting;
  return typed;
}

/**
 * Push a lot change back to the engine so every panel agrees.
 *
 * Called from the ticket and the EA chart, which previously could only
 * change their own copy. Quiet and debounced: this fires on every edit
 * of a number field.
 */
let _lotSaveTimer = null;
function persistLot(value) {
  const v = Number(value);
  if (!(v > 0)) return;
  if (Math.abs(v - deskLot()) < 1e-9) return;
  clearTimeout(_lotSaveTimer);
  _lotSaveTimer = setTimeout(async () => {
    const r = await API.post("/api/auto", { manual_volume: v });
    if (r && r.ok) {
      // Keep the local snapshot honest straight away, so a re-render
      // before the next poll does not flash the old number back.
      if (S.snap && S.snap.strategy) S.snap.strategy.manual_volume = v;
      paintLotEverywhere(v);
    }
  }, 350);
}

/** Mirror one lot value into every lot input on the page. */
function paintLotEverywhere(v) {
  ["ct-vol", "st-vol"].forEach((id) => {
    const el = $(id);
    if (el && document.activeElement !== el && Number(el.value) !== Number(v)) {
      el.value = String(v);
    }
  });
}

/**
 * The protection ladder, written as targets rather than as a number.
 *
 * This panel used to show "0.20" - a percentage of the entry price -
 * which says nothing about when the stop actually moves. The rungs are
 * evenly spaced on the way to the trade's own target, so they can be
 * named: reaching TP1 locks the entry, TP2 locks TP1, and so on. Same
 * arithmetic as runtime/stops.py, just said out loud.
 */
function rfLadderHtml(rf) {
  const rungs = (rf && rf.rungs) || [];
  if (!rungs.length) return "";
  return rungs.map((r) => {
    const to = r.moves_to === "entry"
      ? I18N.t("strategies.rf_to_entry")
      : String(r.moves_to || "").toUpperCase();
    return `<div class="rf-rung">
      <b class="rf-rung-tag">${esc(String(r.label || "").toUpperCase())}</b>
      <span class="rf-rung-arrow" aria-hidden="true">&rarr;</span>
      <span class="rf-rung-to">${esc(to)}</span>
      <span class="sub rf-rung-at">${I18N.t("strategies.rf_rung_at", { pct: Math.round((r.fraction || 0) * 100) })}</span>
    </div>`;
  }).join("");
}

function rememberTicket() {
  S.ticket = {
    strategy: "@" + operatorName(),
    vol: String($("ct-vol")?.value || deskLot()),
    // Which setting this lot was typed against, so a later change to the
    // setting can be told apart from the value the trader chose here.
    volFrom: deskLot(),
    sl: String($("ct-sl")?.value || ""),
    tp: String($("ct-tp")?.value || ""),
    type: String($("ct-type")?.value || "market"),
    price: String($("ct-price")?.value || ""),
  };
  S.manual = { ...(S.manual || {}), vol: S.ticket.vol, sl: S.ticket.sl, tp: S.ticket.tp };
}
/**
 * The broker's contract numbers for a symbol, or null.
 *
 * Null is a real answer and every caller has to respect it. The engine
 * states the rule in runtime/risk.py and it holds just as hard here: a
 * guessed tick value is a wrong number stated with confidence, and a
 * trader who is shown "this stop costs $4" when it costs $400 is worse
 * off than one who is shown nothing. So the desk prices a ticket only
 * from what MetaTrader actually said, and says so plainly when it
 * cannot.
 */
/**
 * The identity of a symbol: which instrument this spelling names.
 *
 * The same rule as the engine's _series_key, and it has to be - the
 * engine decides whose candles and whose contract specification are
 * whose, and the desk decides which specification to price a ticket
 * with. Two answers to that question means the number shown before
 * the order and the number enforced after it are about different
 * instruments.
 *
 * It is written here as well as there, rather than asked for, because
 * this is consulted while a stop is being dragged - a round trip per
 * mouse move is not something to ship. What stops the two copies
 * drifting is tests/fixtures/symbol-identity.json: one table of
 * cases, and both implementations are tested against it.
 *
 * The rule: fold away a broker's account-type suffix when it is its
 * own separator-delimited token of up to four letters, and fold away
 * nothing else.
 *
 * What this replaced cut the name at the first non-alphanumeric
 * character, so CL.F25 and CL.G25 - two different dated futures -
 * both came out as "CL" and shared one contract specification. The
 * tick value of the wrong contract prices every stop on the right
 * one.
 */
function symbolSeriesKey(symbol) {
  const s = String(symbol || "").trim().toUpperCase();
  if (!s) return "";
  const m = /[._\-\s][A-Z]{1,4}$/.exec(s);
  const base = (m && m.index >= 3) ? s.slice(0, m.index) : s;
  return base.replace(/[^A-Z0-9]/g, "");
}

/** Are these two spellings the same instrument? */
function sameSeriesSymbol(a, b) {
  const ka = symbolSeriesKey(a);
  return Boolean(ka) && ka === symbolSeriesKey(b);
}

function specFor(symbol) {
  const specs = ((S.snap && S.snap.strategy && S.snap.strategy.money) || {}).specs || {};
  const want = String(symbol || "").trim();
  if (!want) return null;
  if (specs[want]) return specs[want];
  /* "EURUSD" against a book that calls it "EURUSD.m". The engine's
     bridge folds the same suffixes on the way in. */
  if (!symbolSeriesKey(want)) return null;
  for (const key of Object.keys(specs)) {
    if (sameSeriesSymbol(key, want)) return specs[key];
  }
  return null;
}

/**
 * The price a market order of this side actually opens at.
 *
 * A buy crosses the spread and fills at the ask, a sell at the bid.
 * Mirrors the engine's risk.market_entry, pinned by
 * tests/fixtures/ticket-entry.json.
 *
 * 0 when the side is unknown or the quote is unusable - deliberately
 * not the mid. The mid is not a price anybody trades at, and using it
 * here understated the cost of every market stop by half the spread:
 * 15% on gold, 12% on BTC, always in the direction that looks safer.
 */
function marketEntry(side, bid, ask) {
  const s = String(side || "").trim().toLowerCase();
  const b = Number(bid) || 0;
  const a = Number(ask) || 0;
  if (s === "buy") return a > 0 ? a : 0;
  if (s === "sell") return b > 0 ? b : 0;
  return 0;
}

/**
 * Which side this half-written ticket is for.
 *
 * Buy and sell are only chosen when the button is pressed, but the risk
 * line has to be drawn while the stop is still being typed. The stop
 * says which it is: a stop below the market protects a long, a stop
 * above it protects a short, and a target says the same thing the other
 * way round.
 *
 * "" when it cannot be read - nothing set, no quote, or a stop and a
 * target that disagree. A ticket whose two halves point opposite ways
 * is broken, and guessing a side for it would put a confident number
 * under a trade that cannot be sent.
 */
function impliedSide(sl, tp, reference) {
  const ref = Number(reference) || 0;
  const s = Number(sl) || 0;
  const t = Number(tp) || 0;
  if (!(ref > 0)) return "";
  const fromSl = s > 0 ? (s < ref ? "buy" : s > ref ? "sell" : "") : "";
  const fromTp = t > 0 ? (t > ref ? "buy" : t < ref ? "sell" : "") : "";
  if (fromSl && fromTp) return fromSl === fromTp ? fromSl : "";
  return fromSl || fromTp;
}

/**
 * The price this ticket would open at: the resting price for a limit or
 * a stop, the side's own side of the spread for a market order.
 *
 * The same fork the engine takes - an explicit price wins, otherwise
 * the quote decides - so the distance the desk measures is the distance
 * the engine will measure.
 */
function ticketEntry(side, kind, restingPrice, bid, ask) {
  if (kind === "limit" || kind === "stop") return Number(restingPrice) || 0;
  return marketEntry(side, bid, ask);
}

/**
 * What this ticket costs to HOLD, as opposed to what it might lose.
 *
 * Every other number on the ticket is about risk: how far the stop is,
 * what it costs if it is hit. None of them answers "can this account
 * open the position at all", and that is a different question with a
 * different answer. A 2-lot gold ticket risking $40 on its stop still
 * needs around $2000 of margin, and on a $500 account the broker
 * simply refuses it.
 *
 * Per lot, per side, exactly as the terminal itself calculated it
 * (OrderCalcMargin) - never derived here from leverage, which is wrong
 * on every instrument the broker prices differently.
 *
 * null when the broker did not say. Not zero: zero would read as free.
 */
function marginNeeded(symbol, side, volume) {
  const spec = specFor(symbol);
  const v = Math.max(0, Number(volume) || 0);
  if (!spec || !(v > 0)) return null;
  const s = String(side || "").trim().toLowerCase();
  let perLot = Number(s === "buy" ? spec.margin_per_lot_buy : spec.margin_per_lot_sell) || 0;
  if (!(perLot > 0)) {
    // Either side missing falls back to the other before giving up,
    // the same order the engine's margin_for uses.
    perLot = Number(s === "buy" ? spec.margin_per_lot_sell : spec.margin_per_lot_buy) || 0;
  }
  if (!(perLot > 0)) return null;
  return perLot * v;
}

/** Margin the account has spare, or null when the engine has not said. */
function freeMargin() {
  const acc = (S.snap && S.snap.account) || {};
  const v = Number(acc.margin_free);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * What a price distance is worth: how many points, and how much money
 * at this lot.
 *
 *   money = distance / tick_size * tick_value * volume
 *
 * One identity, the same one the engine uses, so the number the desk
 * shows before the order and the number the engine enforces after it
 * cannot drift apart.
 */
function priceMoney(symbol, distance, volume) {
  const spec = specFor(symbol);
  const d = Math.abs(Number(distance) || 0);
  const v = Math.max(0, Number(volume) || 0);
  if (!spec) return null;
  const tick = Number(spec.tick_size || 0);
  const value = Number(spec.tick_value || 0);
  if (!(tick > 0) || !(value > 0) || !(d > 0) || !(v > 0)) return null;
  const points = d / tick;
  return {
    points,
    money: points * value * v,
    currency: String(spec.currency || ""),
    digits: Number(spec.digits || 5),
  };
}

/** "250 points · $25.00", in the desk's own language and digits. */
function riskPhrase(r, sign) {
  if (!r) return "";
  /* Round before deciding how many decimals to show, not after. A
     100-point stop divides out as 99.99999999999999, which read as
     "under a hundred" and printed "100.0" next to a plain "700". */
  const pts = Number(r.points.toFixed(1));
  const dp = Math.abs(pts) >= 100 ? 0 : 1;
  const money = fmtMoney(r.money, r.currency);
  return I18N.t("exec.risk_line", { points: fmtNum(pts, dp), money: (sign || "") + money });
}

function fmtNum(n, dp) {
  const v = Number(n) || 0;
  return v.toLocaleString(I18N.locale ? I18N.locale() : undefined, {
    minimumFractionDigits: dp, maximumFractionDigits: dp,
  });
}

function fmtMoney(n, currency) {
  const v = Number(n) || 0;
  const unit = String(currency || "").trim() || I18N.t("money.unit");
  return fmtNum(v, 2) + " " + unit;
}

/**
 * What the stop and the target on this ticket are worth.
 *
 * The distance is measured from where the trade would actually open -
 * the resting price for a limit or a stop, the live quote for a market
 * order - because that is what the loss is measured from. Measuring a
 * stop from the current price on a limit order that rests 80 points
 * away would overstate the risk by exactly that much.
 */
function paintTicketRisk() {
  const host = $("ct-risk");
  if (!host) return;
  const symbol = (S.chartFocus && S.chartFocus.symbol) || S.symbol || "";
  /* The broker's lot ladder, re-applied here because this runs on every
     repaint and the specification often arrives after the field was
     drawn. Cheap, idempotent, and it keeps the +/- buttons honest -
     they read step/min/max straight off the input. */
  applyLotBounds(symbol);
  const volume = Number($("ct-vol")?.value || 0);
  const type = String($("ct-type")?.value || "market");
  const kind = type === "limit" || type === "stop" ? type : "";
  const tick = (S.snap && S.snap.ticks && S.snap.ticks[symbol]) || {};
  const sl = Number($("ct-sl")?.value || 0);
  const tp = Number($("ct-tp")?.value || 0);

  if (!sl && !tp) { host.hidden = true; host.textContent = ""; return; }
  host.hidden = false;

  /* Measure from where the trade would actually open, which for a
     market order is this side's side of the spread - not the mid.
     The side is read off the ticket: the stop and the target say
     which way it is pointing. The reference for that reading is the
     resting price on a pending order and the mid on a market one,
     because "is this stop above or below the market" is a question
     about the market, not about which half of the spread fills. */
  const mid = Number(tick.bid || 0) && Number(tick.ask || 0)
    ? (Number(tick.bid) + Number(tick.ask)) / 2
    : Number(tick.bid || tick.ask || 0);
  const resting = kind ? Number($("ct-price")?.value || 0) : 0;
  const side = impliedSide(sl, tp, kind ? resting : mid);
  const from = ticketEntry(side, kind, resting, tick.bid, tick.ask);

  if (!specFor(symbol)) {
    /* Named, not blank: "we cannot price this" is information, and a
       row that silently disappears looks like a bug in the desk. */
    host.innerHTML = `<span class="ct-risk-none">${esc(I18N.t("exec.risk_unpriced"))}</span>`;
    return;
  }
  /* A stop and a target on the same side of the market point in
     opposite directions. There is no side to price it from, and a
     confident number under a ticket that cannot be sent is worse than
     saying so. Told apart from "no price yet", which is a different
     thing to fix. */
  if (!side && (mid > 0 || resting > 0)) {
    host.innerHTML = `<span class="ct-risk-none">${esc(I18N.t("exec.risk_no_side"))}</span>`;
    return;
  }
  if (!(from > 0) || !(volume > 0)) {
    host.innerHTML = `<span class="ct-risk-none">${esc(I18N.t("exec.risk_need_price"))}</span>`;
    return;
  }

  const parts = [];
  const slR = priceMoney(symbol, from - sl, volume);
  const tpR = priceMoney(symbol, tp - from, volume);
  if (sl && slR) {
    parts.push(`<span class="ct-risk-sl"><b>${esc(I18N.t("exec.sl"))}</b> ${esc(riskPhrase(slR, "−"))}</span>`);
  }
  if (tp && tpR) {
    parts.push(`<span class="ct-risk-tp"><b>${esc(I18N.t("exec.tp"))}</b> ${esc(riskPhrase(tpR, "+"))}</span>`);
  }
  /* Reward against risk, only when both sides are set - it is the one
     number that says whether the ticket is worth taking, and it costs
     nothing to show once the other two are known. */
  if (slR && tpR && slR.money > 0) {
    parts.push(`<span class="ct-risk-rr"><b>${esc(I18N.t("signal.rr"))}</b> ${esc(fmtNum(tpR.money / slR.money, 2))}</span>`);
  }
  /* A stop closer to the price than the broker accepts is not a tight
     stop - it is the whole order refused, with no stop and no position.
     The engine already declines to CREATE one inside that floor; this
     is the trader's own stop, typed by hand, and the desk is the only
     place that can say so before the order is sent rather than after
     the broker has rejected it. The money is still shown: it is true,
     and the warning is about whether the ticket is sendable at all. */
  /* What it costs to hold, next to what it costs to be wrong. These
     are different questions and the ticket only ever answered one of
     them: a size can pass every risk rule here and still come back
     "no money" from the broker, because nothing on this desk had ever
     compared the ticket against the free margin it was already
     displaying two panels away. */
  const need = marginNeeded(symbol, side, volume);
  const free = freeMargin();
  if (need !== null) {
    const cur = String((specFor(symbol) || {}).currency || "");
    parts.push(`<span class="ct-risk-margin"><b>${esc(I18N.t("exec.margin_need", {
      need: fmtMoney(need, cur), free: free === null ? "—" : fmtMoney(free, cur),
    }))}</b></span>`);
    if (free !== null && need > free) {
      parts.push(`<span class="ct-risk-warn">${esc(I18N.t("exec.margin_short", {
        need: fmtMoney(need, cur), free: fmtMoney(free, cur),
      }))}</span>`);
    }
  }

  const floor = Number((specFor(symbol) || {}).min_stop_distance) || 0;
  if (sl && slR && floor > 0 && Math.abs(from - sl) < floor) {
    const tickSize = Number((specFor(symbol) || {}).tick_size) || 0;
    parts.push(`<span class="ct-risk-warn">${esc(I18N.t("exec.risk_stop_too_close", {
      points: fmtNum(Math.round(slR.points), 0),
      min: fmtNum(tickSize > 0 ? Math.round(floor / tickSize) : 0, 0),
    }))}</span>`);
  }
  host.innerHTML = parts.join("");
}

function syncChartPending() {
  if (!S.chart || typeof S.chart.setPending !== "function") return;
  const sl = Number($("ct-sl")?.value || S.ticket?.sl || 0);
  const tp = Number($("ct-tp")?.value || S.ticket?.tp || 0);
  /* The resting price goes with them. A limit or a stop only means
     anything at a price, and the trader is choosing that price by
     looking at the chart - so the chart has to show it while it is
     being chosen, not once the broker has confirmed it. Only for a
     pending type: a market order has no resting price, and drawing
     the leftover contents of a hidden field would be a line at a
     price nothing is waiting at. */
  const type = String($("ct-type")?.value || S.ticket?.type || "market");
  const kind = type === "limit" || type === "stop" ? type : "";
  const entry = kind ? Number($("ct-price")?.value || S.ticket?.price || 0) : 0;
  S.chart.setPending({ sl, tp, entry, kind });
}
function onChartPrice(p) {
  if (!Number.isFinite(Number(p))) return;
  if (!S._pickLevel) return;
  const px = Number(p);
  /* Rounded to this instrument's decimals, not the desk's default: a
     level picked off a EURUSD chart and written back as 1.08 is a
     different level from the one that was clicked. */
  const sym = (S.chartFocus && S.chartFocus.symbol) || S.symbol;
  if (S._pickLevel === "sl" && $("ct-sl")) $("ct-sl").value = priceField(px, sym);
  else if (S._pickLevel === "tp" && $("ct-tp")) $("ct-tp").value = priceField(px, sym);
  else if (S._pickLevel === "price" && $("ct-price")) $("ct-price").value = priceField(px, sym);
  S._pickLevel = null;
  document.querySelectorAll("#ct-pick-sl,#ct-pick-tp,#ct-pick-price").forEach((b) => b.classList.remove("on"));
  rememberTicket();
  syncChartPending();
  paintTicketRisk();
}
function onChartPending(p) {
  if (!p) return;
  const sym = (S.chartFocus && S.chartFocus.symbol) || S.symbol;
  if (p.kind === "sl" && $("ct-sl")) $("ct-sl").value = priceField(p.sl, sym);
  if (p.kind === "tp" && $("ct-tp")) $("ct-tp").value = priceField(p.tp, sym);
  rememberTicket();
  paintTicketRisk();
}
async function sendDeskOrder(opts) {
  opts = opts || {};
  if (S._orderBusy) return { ok: false, error: "busy" };
  const symbol = String(opts.symbol || S.symbol || defaultSymbol() || "").trim();
  const allowed = liveSymbols().map((x) => x.symbol);
  const volume = Number(opts.volume || 0);
  const sl = Number(opts.sl || 0);
  const tp = Number(opts.tp || 0);
  const strategy = "@" + operatorName();
  const msg = opts.msgEl;
  if (!mt5Live()) {
    const err = I18N.t("errors.no_mt5");
    if (msg) msg.textContent = err;
    toast(err);
    return { ok: false, error: err };
  }
  if (!symbol || (allowed.length && !allowed.includes(symbol))) {
    const err = I18N.t(allowed.length ? "exec.need_symbol" : "exec.no_ea_symbol");
    if (msg) msg.textContent = err;
    toast(err);
    return { ok: false, error: err };
  }
  if (!(volume > 0)) {
    const err = I18N.t("exec.need_volume");
    if (msg) msg.textContent = err;
    toast(err);
    return { ok: false, error: err };
  }
  /* A resting order is the same ticket with somewhere to rest. Without
     a price there is nothing to rest at, and MT5 would reject it after
     the round trip - so it is refused here, where the trader is still
     looking at the field. */
  const orderType = String(opts.orderType || "");
  const price = Number(opts.price || 0);
  if (orderType && !(price > 0)) {
    const err = I18N.t("exec.need_price");
    if (msg) msg.textContent = err;
    toast(err);
    return { ok: false, error: err };
  }
  const body = orderType
    ? { action: "pending", order_type: orderType, side: opts.side, source: "desk", symbol, volume, strategy, price }
    : { action: opts.side, side: opts.side, source: "desk", symbol, volume, strategy };
  if (strategy) body.comment = "AURION " + strategy;
  if (sl) body.sl = sl;
  if (tp) body.tp = tp;
  S._orderBusy = true;
  if (msg) msg.textContent = I18N.t("exec.sending");
  try {
    const r = await API.post("/api/order", body);
    const detail = r.error || r.detail || r.message || "";
    const text = r.ok
      ? (I18N.t("logs.order_sent") + (detail ? " — " + detail : ""))
      : (detail || I18N.t("logs.order_fail"));
    if (msg) msg.textContent = text;
    toast(text);
    pushRobotLocal(r.ok ? "info" : "error", text);
    /* Draw the resting order now, not after the round trip.
       
       refresh() below re-reads the book and repaints, which is the
       authoritative answer - but it is a request away, and until it
       lands the chart shows nothing where the order was just placed.
       The trader pressed "sell limit" and the chart did not change,
       so the order looks lost. This paints it from what was just
       accepted; the refresh then replaces it with the broker's own
       copy, or removes it if the broker did not keep it. */
    if (r.ok && orderType && price > 0) showRestingOrder({ symbol, orderType, price, sl, tp });
    await refresh(false);
    return r;
  } catch (err) {
    const text = err && err.message ? err.message : I18N.t("errors.generic");
    if (msg) msg.textContent = text;
    toast(text);
    return { ok: false, error: text };
  } finally {
    S._orderBusy = false;
  }
}
/**
 * Put a just-placed resting order on the chart straight away.
 *
 * Optimistic, and deliberately so: it is only called after the broker
 * has accepted the order, and the refresh that follows a moment later
 * is what decides whether it stays. The alternative - waiting - means
 * the chart contradicts the confirmation the trader is reading.
 *
 * The preview line is cleared at the same time, because the order it
 * was previewing now exists and paintOrders draws it properly, with
 * its side and its WAITING tag. Two lines at one price would read as
 * two orders.
 */
function showRestingOrder(o) {
  const focus = (S.chartFocus && S.chartFocus.symbol) || S.symbol || "";
  if (focus && o.symbol && focus !== o.symbol) return;
  if (!S.chart || typeof S.chart.setOrders !== "function") return;
  const now = [...(S.chart.orders || [])];
  now.push({
    symbol: o.symbol,
    type: o.orderType,
    price: Number(o.price || 0),
    sl: Number(o.sl || 0),
    tp: Number(o.tp || 0),
    pending: true,
  });
  S.chart.setOrders(now);
  if (typeof S.chart.setPending === "function") S.chart.setPending({ sl: 0, tp: 0, entry: 0 });
}

/**
 * Move a lot field by one of its own steps, and tell the page about it.
 *
 * One implementation for the chart ticket and for Settings, because they
 * must not disagree about what a step is or about the floor. Two details
 * are the reason this is a function rather than two handlers:
 *
 *   - 0.1 + 0.01 is 0.11000000000000001 in binary floating point, and a
 *     lot field showing that is a bug report. The value is snapped to the
 *     step's own grid and then trimmed.
 *   - it never goes below the field's min (or one step, if there is no
 *     min), because a lot of zero is not an order and a negative lot is
 *     nothing at all.
 *
 * `change` is fired as well as `input`: the ticket listens for the first
 * and Settings commits on the second, and a stepper press is a committed
 * decision in both places.
 */
function stepLotField(el, dir) {
  if (!el) return;
  const step = Number(el.step) || 0.01;
  const floor = Number(el.min) > 0 ? Number(el.min) : step;
  const ceil = Number(el.max) > 0 ? Number(el.max) : Infinity;
  const from = Number(el.value);
  const base = Number.isFinite(from) && from > 0 ? from : floor;
  let next = Math.round((base + (Number(dir) || 0) * step) / step) * step;
  next = Math.min(ceil, Math.max(floor, next));
  el.value = String(Number(next.toFixed(6)));
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Wire every +/- pair inside `host` to the field it names. */
function bindLotSteppers(host) {
  if (!host) return;
  host.querySelectorAll("[data-lot-step]").forEach((b) => {
    b.onclick = () => stepLotField($(b.getAttribute("data-lot-for")), b.getAttribute("data-lot-step"));
  });
}

function bindChartTicket() {
  const host = $("chart-ticket");
  if (!host) return;
  paintTicketPrices();
  /* Steppers move the lot by one step of the input, so the control and the
     keyboard agree on what "one more" means. */
  host.querySelectorAll("[data-vol]").forEach((b) => {
    b.onclick = () => stepLotField($("ct-vol"), b.getAttribute("data-vol"));
  });
  ["ct-vol", "ct-sl", "ct-tp"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const touched = () => {
      rememberTicket();
      syncChartPending();
      paintTicketRisk();
      // A lot typed here is the lot everywhere, not just on this ticket.
      if (id === "ct-vol") persistLot(el.value);
    };
    el.addEventListener("change", touched);
    el.addEventListener("input", touched);
  });
  const arm = (kind) => {
    S._pickLevel = kind;
    if (S.chart) S.chart.pickPrice = true;
    const sl = $("ct-pick-sl");
    const tp = $("ct-pick-tp");
    const pr = $("ct-pick-price");
    if (sl) sl.classList.toggle("on", kind === "sl");
    if (tp) tp.classList.toggle("on", kind === "tp");
    if (pr) pr.classList.toggle("on", kind === "price");
    toast(I18N.t(kind === "sl" ? "exec.pick_sl" : kind === "tp" ? "exec.pick_tp" : "exec.pick_entry"));
  };
  const psl = $("ct-pick-sl"); if (psl) psl.onclick = () => arm("sl");
  const ptp = $("ct-pick-tp"); if (ptp) ptp.onclick = () => arm("tp");
  const ppr = $("ct-pick-price"); if (ppr) ppr.onclick = () => arm("price");

  /* A limit or a stop needs a price to rest at; a market order must not
     offer one, or the trader is invited to fill in a field that will be
     ignored. The row follows the selector, and the buy/sell buttons say
     what the order is called once a side is chosen. */
  const typeSel = $("ct-type");
  const pendingType = () => {
    const v = String(typeSel?.value || "market");
    return v === "limit" || v === "stop" ? v : "";
  };
  const paintType = () => {
    const kind = pendingType();
    const row = $("ct-entry-row");
    if (row) row.hidden = !kind;
    const buy = $("ct-buy")?.querySelector("span");
    const sell = $("ct-sell")?.querySelector("span");
    if (buy) buy.textContent = kind ? I18N.t("exec.buy_" + kind) : I18N.t("exec.buy");
    if (sell) sell.textContent = kind ? I18N.t("exec.sell_" + kind) : I18N.t("exec.sell");
    rememberTicket();
    /* Going back to a market order has to take the resting line off
       the chart, or it stays there describing an order nobody is
       about to place. */
    syncChartPending();
    /* ...and the risk is measured from a different price once it is
       a market order, so it is recomputed rather than left stale. */
    paintTicketRisk();
  };
  if (typeSel) typeSel.addEventListener("change", paintType);
  /* Typing a resting price redraws it. This listened to "input" and
     called rememberTicket alone, so the number was stored and never
     shown. */
  ["ct-price"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const touched = () => { rememberTicket(); syncChartPending(); paintTicketRisk(); };
    el.addEventListener("input", touched);
    el.addEventListener("change", touched);
  });
  const cpr = $("ct-clear-price");
  if (cpr) cpr.onclick = () => { if ($("ct-price")) $("ct-price").value = ""; rememberTicket(); };
  paintType();
  paintTicketRisk();
  const wipe = (kind) => {
    if (kind === "sl" && $("ct-sl")) $("ct-sl").value = "";
    if (kind === "tp" && $("ct-tp")) $("ct-tp").value = "";
    rememberTicket();
    syncChartPending();
    paintTicketRisk();
  };
  const csl = $("ct-clear-sl"); if (csl) csl.onclick = () => wipe("sl");
  const ctp = $("ct-clear-tp"); if (ctp) ctp.onclick = () => wipe("tp");
  const fire = (side) => {
    rememberTicket();
    const kind = pendingType();
    return sendDeskOrder({
      side,
      symbol: (S.chartFocus && S.chartFocus.symbol) || S.symbol,
      volume: Number($("ct-vol")?.value || 0),
      sl: Number($("ct-sl")?.value || 0),
      tp: Number($("ct-tp")?.value || 0),
      /* buy+limit -> buy_limit, sell+stop -> sell_stop: the four names
         the bridge already maps onto MT5's pending order types. */
      orderType: kind ? side + "_" + kind : "",
      price: kind ? Number($("ct-price")?.value || 0) : 0,
      msgEl: $("ct-msg"),
    });
  };
  const buy = $("ct-buy"); if (buy) buy.onclick = () => fire("buy");
  const sell = $("ct-sell"); if (sell) sell.onclick = () => fire("sell");
  syncChartPending();
}
function stState(it) {
  // What the card should say *now*.
  //
  // The card used to show last_action, which only moves when a candle
  // closes and an order is attempted — so a working robot looked asleep
  // for fourteen minutes out of every fifteen, and "hold" was shown both
  // for "the strategy sees nothing" and for "the desk refused it".
  // The engine's watch pass fills live_action every couple of seconds;
  // a real decision (an order, or a refusal) outranks it for a minute,
  // because that is the thing the trader needs to read.
  const liveAt = Date.parse(it.live_ts || "") || 0;
  const lastAt = Date.parse(it.last_ts || "") || 0;
  const fresh = lastAt && Date.now() - lastAt < 60000 && lastAt + 1000 >= liveAt;
  if (fresh && it.last_action) {
    return { act: it.last_action, why: it.last_reason || "", live: false };
  }
  if (it.live_action) {
    return { act: it.live_action, why: it.live_reason || "", live: true };
  }
  return { act: it.last_action || "idle", why: it.last_reason || "", live: false };
}

/**
 * One chip per symbol a strategy is watching.
 *
 * Built from the same stState rule as the headline rather than a second
 * one: "a real decision outranks the watch pass for a minute" is a
 * judgement about how a trader reads the card, and having it written
 * twice is how the two end up disagreeing about the same strategy.
 *
 * Empty until the engine has seen more than one symbol - a single-chart
 * desk does not need a label saying which chart it is.
 */
/* The per-symbol chips are gone - no stSymbolRows, no .st-syms row.
   They put a tag like "GBPUSD hold" under every strategy card, one per
   symbol the strategy watched. They were added for a reason that still
   holds: the headline above them is whatever symbol spoke last, so on a
   basket it names no instrument. They were removed by request anyway -
   a card carrying six chips that mostly say "hold" is six lines of noise
   around the one line that matters, and the strategy page is read to see
   what a strategy is doing, not to audit every symbol at once.
   The per-symbol detail is still in the snapshot and still on the
   positions and market views; nothing was taken off the wire. */

function stActClass(act) {
  return act === "buy" ? "up" : act === "sell" ? "down" : act === "blocked" ? "warn" : "";
}

// Was the robot-only mode the last thing picked in the backtest form?
// Kept on S so a re-render (a new snapshot arrives roughly every
// second) does not quietly put the dropdown back on a strategy the
// trader did not choose.
function btRobot() {
  return S._btRobot === true;
}

/* Prop mode for the backtest, remembered across re-renders.
 *
 * Kept in S rather than read from the checkbox because the backtest
 * form is re-rendered from scratch on every snapshot, and remembered
 * in localStorage because "replay under prop rules" is a habit, not a
 * per-run decision - a trader preparing for a challenge wants every
 * run that way and should not have to re-tick it after each restart.
 *
 * Expressly NOT derived from the live prop switch: the point of the
 * toggle is that a run can be judged by the funded-account rules
 * while the live desk is unarmed, and the reverse. */
/* The two limits the run will be judged against, from the desk's own
 * prop profile. Read live, not remembered: a trader who steps into
 * the prop settings, tightens the daily loss and comes back must see
 * the number they just set, or the panel is lying about the run it is
 * describing.
 */
function btPropLimitsHtml() {
  const pr = (S.snap && S.snap.prop && S.snap.prop.profile) || {};
  const daily = Number(pr.max_daily_loss_pct) || 0;
  const dd = Number(pr.max_drawdown_pct) || 0;
  if (!daily && !dd) return "";
  const cell = (label, v) => (v > 0
    ? `<span>${esc(label)}</span><b class="mono">${fmt(v, 2)}%</b>` : "");
  return `<div class="kv bt-prop-caps">
    ${cell(I18N.t("bt.prop_daily"), daily)}
    ${cell(I18N.t("bt.prop_dd"), dd)}
  </div>`;
}

function btProp() {
  if (S._btProp == null) {
    try { S._btProp = localStorage.getItem("aurion.btProp") === "1"; } catch { S._btProp = false; }
  }
  return S._btProp === true;
}

function setBtProp(on) {
  S._btProp = Boolean(on);
  try { localStorage.setItem("aurion.btProp", S._btProp ? "1" : "0"); } catch { /* */ }
}

function strategyItems() {
  const st = S.snap?.strategy || {};
  const items = st.items && st.items.length ? st.items : [
    {name:"ema_rsi", enabled:false, last_action:"idle"},
    {name:"price_action", enabled:false, last_action:"idle"},
    {name:"atr_breakout", enabled:false, last_action:"idle"},
  ];
  return items;
}

function strategyFaultCards() {
  /* A strategy file that will not import is simply absent from the book,
     so the desk showed nothing: no card, no row, no error. The trader
     uploaded something, it was accepted, and then it was not there -
     which reads as a lost upload rather than a fault in the code. The
     engine now reports what failed and why; this is where it is said. */
  const rows = S.snap?.strategy?.faults;
  if (!Array.isArray(rows) || !rows.length) return "";
  return `<div class="card st-broken" id="st-broken">
      <h3>${I18N.t("strategies.broken_title")}</h3>
      <p class="sub">${I18N.t("strategies.broken_hint")}</p>
      ${rows.map((r) => `<div class="st-broken-row">
        <b class="mono">${esc(r.file || r.name || "")}</b>
        <span class="mono st-broken-why">${esc(r.error || "")}</span>
      </div>`).join("")}
    </div>`;
}

function strategyUploadCard() {
  if (!licFeat("strategy_upload")) return lockedUpgradeCard("strategy_upload");
  return `<div class="card st-upload" id="st-upload">
      <div class="st-up-hero">
        <div>
          <h3>${I18N.t("strategies.upload")}</h3>
          <p class="sub">${I18N.t("strategies.file_hint")}</p>
        </div>
        <a class="btn tiny ghost" id="st-tpl" href="#">${I18N.t("strategies.template")}</a>
      </div>
      <label class="st-drop" id="st-drop" for="st-file-pick" tabindex="0" role="button"
             aria-label="${I18N.t("strategies.drop")}">
        <input type="file" id="st-file-pick" accept=".py,.txt" hidden />
        <span class="st-drop-ico" aria-hidden="true"></span>
        <b>${I18N.t("strategies.drop")}</b>
        <small>${I18N.t("strategies.browse")}</small>
        <small class="st-drop-name mono" id="st-drop-name"></small>
      </label>
      <input class="ctrl" id="st-file" placeholder="my_strategy.py"
             aria-label="${esc(I18N.t("strategies.file_name"))}" />
      <!-- The editor is behind a button now, and it is a full-height
           editor when it is open.
           A permanently-open code box is most of the page on a laptop,
           and on the overwhelmingly common path - drop a .py in, press
           upload - nobody ever types in it. It was also too short to
           read a real strategy in, so the one trader who did want to
           look at the code got a four-line porthole onto four hundred
           lines. Collapsed by default, opened by the button, opened
           automatically whenever there is something to look at: a file
           was dropped, the template was fetched, or an existing
           strategy is being edited. -->
      <div class="st-code">
        <button type="button" class="btn tiny ghost" id="st-code-btn"
                aria-expanded="false" aria-controls="st-code-wrap">${I18N.t("strategies.view_code")}</button>
        <span class="sub st-code-note" id="st-code-note"></span>
      </div>
      <!-- The editor is not in this card when it is open.
           Asked for directly: the code box is to be a separate, large,
           responsive PAGE rather than a box wedged between a file
           picker and an upload button. So #st-code-wrap lives here
           while it is closed and is MOVED - the same element, with the
           same textarea and the same id - into a full-screen editor
           surface when it is opened. Moving it rather than building a
           second textarea is what keeps every existing reader of
           $("st-src") correct: the upload button, the template fetch,
           the drop handler and "edit this strategy" all go on talking
           to the one element they always did. -->
      <div id="st-code-home"></div>
      <div id="st-code-wrap" hidden>
        <textarea id="st-src" class="ctrl st-src" placeholder="# Python strategy"
                  spellcheck="false" wrap="off"
                  aria-label="${esc(I18N.t("strategies.source"))}"></textarea>
      </div>
      <div class="row" style="margin-top:10px;align-items:center;gap:8px">
        <button class="btn" id="st-up" type="button">${I18N.t("strategies.upload")}</button>
        <a class="btn tiny ghost" id="st-cancel" href="#" hidden>${I18N.t("strategies.cancel")}</a>
      </div>
      <p class="sub" id="st-up-msg"></p>
    </div>`;
}
function strategyLiveCards() {
  return strategyItems().map((it) => {
    const state = stState(it);
    const act = state.act || "idle";
    const cls = stActClass(act);
    const custom = (it.kind || "builtin") !== "builtin";
    return `<div class="card st-card${it.enabled ? "" : " is-off"}" data-st-card="${esc(it.name)}">
      <div class="st-top">
        <div>
          <h3 style="margin:0">${esc(it.name)}</h3>
          <p class="sub">${custom ? I18N.t("strategies.custom_about") : stAbout(it.name)}</p>
        </div>
        ${switchHtml({ on: it.enabled, label: it.name, attrs: `data-st="${esc(it.name)}"` })}
      </div>
      <div class="st-live">
        <span class="pill ${it.enabled?"on":""}" data-st-on="${esc(it.name)}">${it.enabled ? I18N.t("strategies.enable") : I18N.t("strategies.disable")}</span>
        <b class="mono ${cls}" data-st-act="${esc(it.name)}">${esc(act)}</b>
        <i class="st-dot${state.live ? " is-live" : ""}" data-st-dot="${esc(it.name)}"
           title="${I18N.t("strategies.live_hint")}"></i>
        <span class="pill ghost">${I18N.t(custom ? "strategies.custom" : "strategies.builtin_tag")}</span>
      </div>
      <div class="st-stats">
        <div><span>${I18N.t("strategies.winrate")}</span><b class="mono" data-st-wr="${esc(it.name)}">${fmt(it.win_rate || 0, 1)}%</b></div>
        <div><span>${I18N.t("strategies.net")}</span><b class="mono ${clsPnl(it.net)}" data-st-net="${esc(it.name)}">${fmt(it.net || 0)}</b></div>
        <div><span>${I18N.t("strategies.trades")}</span><b class="mono" data-st-n="${esc(it.name)}">${it.trades || 0}</b></div>
      </div>
      <div class="st-stats st-stats-2">
        <div><span>${I18N.t("strategies.record")}</span>
          <b class="mono" data-st-wl="${esc(it.name)}">${it.wins || 0}<i class="sep">/</i>${it.losses || 0}</b></div>
        <div><span>${I18N.t("strategies.pf")}</span>
          <b class="mono" data-st-pf="${esc(it.name)}">${it.profit_factor === null || it.profit_factor === undefined ? "—" : fmt(it.profit_factor, 2)}</b></div>
        <div><span>${I18N.t("strategies.avg")}</span>
          <b class="mono ${clsPnl(it.avg)}" data-st-avg="${esc(it.name)}">${fmt(it.avg || 0)}</b></div>
      </div>
      <p class="sub" data-st-eval="${esc(it.name)}" title="${esc(refusalTally(it))}">${esc(state.why) || I18N.t("strategies.waiting")}</p>
      ${custom ? `<div class="row st-mng">
        <button type="button" class="btn tiny ghost" data-st-edit="${esc(it.name)}">${I18N.t("strategies.edit")}</button>
        <button type="button" class="btn tiny ghost st-del" data-st-del="${esc(it.name)}">${I18N.t("strategies.delete")}</button>
      </div>` : ""}
    </div>`;
  }).join("");
}

/* What is actually known about a strategy, said out loud on its card.
   The strategy page listed the built-ins side by side and said nothing
   about how any of them had performed, which reads as an endorsement of
   all of them. One of the three loses money in every backtest we have
   run and that is knowable before the trader finds out with their own
   account, so the card says it, with the numbers and with what was
   measured. See BaseStrategy.evidence. */
/* The backtest badge is gone from the strategy cards.
 *
 * It was a coloured strip across every card reading "Backtested —
 * positive", "Backtested — loses money" or "Not backtested", with the
 * trade count, win rate, profit factor and expectancy beside it. Asked
 * for directly: take the backtest-status tag off the cards.
 *
 * It is not being hidden, it is being removed - the function that drew
 * it, the markup, and the three tone classes with it. Half a feature
 * left behind as dead code is how a card grows a badge again by
 * accident.
 *
 * What is NOT lost. The measurement itself is the strategy's own
 * property (BaseStrategy.evidence) and is still computed, still carried
 * in /api/strategies, and still guarded by
 * engine/tests/test_strategy_rules_are_measured.py - so nothing may
 * ship a default that was never measured. The card simply no longer
 * prints it. The backtest page is where a trader asks that question,
 * and it answers it with the run in front of them rather than with a
 * number from a synthetic market they did not choose.
 *
 * The strings stay in the language packs (strategies.ev_*): the
 * question "what is known about this strategy" has not gone away, and
 * reusing a key is cheaper than inventing it twice.
 */

function refusalTally(it) {
  const rows = Array.isArray(it && it.refusals) ? it.refusals : [];
  if (!rows.length) return "";
  return rows.map(r => `${r.reason} × ${r.count}`).join("\n");
}

function strategyEditorEls() {
  return { file: $("st-file"), src: $("st-src"), up: $("st-up"), cancel: $("st-cancel"), msg: $("st-up-msg") };
}

function setStrategyEditMode(name, source, file) {
  S._stEdit = name || null;
  S._stEditSrc = name ? (typeof source === "string" ? source : $("st-src")?.value || "") : "";
  S._stEditFile = name ? (file || name + ".py") : "";
  restoreStrategyEditor(true);
}

/* Open or close the code editor, and say which it is.
 *
 * One function, called from the button, from the file drop, from the
 * template fetch and from "edit this strategy", so the button label,
 * the aria state and the panel can never disagree about whether the
 * editor is open - which is what happens when four callers each flip
 * the hidden attribute themselves. */
function setStrategyCodeOpen(open) {
  const wrap = $("st-code-wrap");
  const btn = $("st-code-btn");
  if (!wrap || !btn) return;
  const want = Boolean(open);
  wrap.hidden = !want;
  btn.setAttribute("aria-expanded", want ? "true" : "false");
  btn.textContent = I18N.t(want ? "strategies.hide_code" : "strategies.view_code");
  if (want) {
    mountStrategyEditorPage(wrap);
    $("st-src")?.focus();
  } else {
    unmountStrategyEditorPage();
  }
}

/* ------------------------------------------------------------------
   The strategy editor as a page of its own.

   A four-hundred-line Python file was being read and written in a box
   sitting between a file picker and an upload button, inside a card,
   inside a scrolling column. However tall that box is made, it is
   still a window onto a page that is itself scrolling, and on a phone
   it was unusable.

   This is the same element given the whole screen: a fixed surface
   with its own small header - what is being edited, how many lines,
   save and close - and the textarea filling everything below it.
   Nothing about the data moves: #st-src is relocated, not recreated.

   It is not a route. A route would need navigation, a back button and
   a place in the view list for something that is only ever reached
   from one card, and leaving the desk underneath it is what lets the
   upload message and the strategy list be there the moment it closes.
   ------------------------------------------------------------------ */
function strategyEditorPageHtml() {
  const t = (k) => I18N.t(k);
  return `<div class="st-page-top">
      <div class="st-page-id">
        <b>${esc(t("strategies.source"))}</b>
        <span class="sub mono" id="st-page-file"></span>
      </div>
      <div class="st-page-tools">
        <span class="sub st-page-note" id="st-page-note"></span>
        <button type="button" class="btn tiny" id="st-page-save">${esc(t("strategies.upload"))}</button>
        <button type="button" class="btn tiny ghost" id="st-page-close">${esc(t("strategies.hide_code"))}</button>
      </div>
    </div>
    <div class="st-page-body" id="st-page-body"></div>`;
}

function mountStrategyEditorPage(wrap) {
  if (!wrap) return;
  let page = $("st-page");
  if (!page) {
    page = document.createElement("div");
    page.id = "st-page";
    page.className = "st-page";
    page.setAttribute("role", "dialog");
    page.setAttribute("aria-modal", "true");
    page.setAttribute("aria-label", I18N.t("strategies.source"));
    page.innerHTML = strategyEditorPageHtml();
    document.body.appendChild(page);
    document.body.classList.add("st-page-open");
    $("st-page-close").onclick = () => setStrategyCodeOpen(false);
    /* Save is the uploader's own button pressed from here, so there is
       one upload path and one set of error messages, not two. */
    $("st-page-save").onclick = () => { $("st-up")?.click(); };
    page.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); setStrategyCodeOpen(false); }
    });
  }
  const body = $("st-page-body");
  if (body && wrap.parentElement !== body) body.appendChild(wrap);
  paintStrategyEditorPage();
}

/* Give the borrowed editor back and take the page down.
 *
 * The element is found through the page rather than by id on purpose:
 * this is also called while a view is being re-rendered, and at that
 * moment the card may already hold a second, empty #st-code-wrap -
 * asking the document for "the" one would then move the wrong element
 * and leave the trader's code on a node about to be discarded. */
function unmountStrategyEditorPage() {
  const page = $("st-page");
  const home = $("st-code-home");
  const borrowed = $("st-page-body")?.firstElementChild || null;
  if (borrowed && home) home.appendChild(borrowed);
  if (page) page.remove();
  document.body.classList.remove("st-page-open");
}

/** The header's two facts: which file, and how long it is. */
function paintStrategyEditorPage() {
  const file = $("st-page-file");
  if (file) {
    const name = String($("st-file")?.value || "").trim();
    file.textContent = name || (S._stEdit ? String(S._stEdit) : "");
  }
  const note = $("st-page-note");
  if (note) {
    const src = $("st-src")?.value || "";
    note.textContent = src.trim()
      ? I18N.t("strategies.code_lines", { n: String(src.split("\n").length) })
      : "";
  }
  const save = $("st-page-save");
  if (save) save.textContent = I18N.t(S._stEdit ? "strategies.save_changes" : "strategies.upload");
}

function strategyCodeIsOpen() {
  const wrap = $("st-code-wrap");
  return Boolean(wrap && !wrap.hidden);
}

/** Lines of code waiting in the editor, for the note beside the button. */
function paintStrategyCodeNote() {
  const note = $("st-code-note");
  if (!note) return;
  const src = $("st-src")?.value || "";
  note.textContent = src.trim()
    ? I18N.t("strategies.code_lines", { n: String(src.split("\n").length) })
    : "";
  // The same two facts are in the editor page's header when it is up.
  paintStrategyEditorPage();
}

function restoreStrategyEditor(refill) {
  const els = strategyEditorEls();
  if (!els.up) return;
  const name = S._stEdit;
  els.up.textContent = I18N.t(name ? "strategies.save_changes" : "strategies.upload");
  if (els.cancel) els.cancel.hidden = !name;
  if (els.file) {
    els.file.value = name ? (S._stEditFile || name + ".py") : "";
    els.file.disabled = Boolean(name);
  }
  if (els.src) {
    if (name && (refill || !els.src.value)) els.src.value = S._stEditSrc || "";
    if (!name) els.src.value = "";
  }
  if (els.msg) els.msg.textContent = name ? `${I18N.t("strategies.editing")}: ${name}` : "";
  // Editing a strategy is the one case where the code IS the task, so
  // the editor opens itself; leaving the uploader closes it again.
  if (name) setStrategyCodeOpen(true);
  else if (strategyCodeIsOpen() && !(els.src && els.src.value.trim())) setStrategyCodeOpen(false);
  paintStrategyCodeNote();
}

async function startStrategyEdit(name) {
  const r = await API.get("/api/strategies/source?name=" + encodeURIComponent(name));
  if (!r.ok) { toast(errText(r)); return; }
  if (S.view !== "strategies") await show("strategies", { animate: false, closeMenu: false });
  setStrategyEditMode(r.name, r.source, r.file);
  $("st-src")?.focus();
  $("st-upload")?.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function deleteCustomStrategy(name) {
  /* The desk's own dialog, not the browser's. This was the last
     window.confirm left in the app: it ignores the theme, cannot be
     read right-to-left, names the origin rather than the product, and
     on some browsers offers to suppress every future dialog - which
     would silently disable a confirmation that guards a deletion. */
  const ok = await askConfirm({
    title: I18N.t("strategies.delete"),
    body: I18N.t("strategies.confirm_delete").replace("%s", name),
    ok: I18N.t("strategies.delete"),
    cancel: I18N.t("common.cancel"),
    danger: true,
  });
  if (!ok) return;
  const r = await API.post("/api/strategies/delete", { name });
  toast(r.ok ? I18N.t("strategies.deleted") : (errText(r)));
  if (!r.ok) return;
  if (r.strategy) { S.snap = S.snap || {}; S.snap.strategy = r.strategy; }
  if (S._stEdit === name) S._stEdit = null;
  await refresh(false);
  show(S.view, { animate: false, closeMenu: false, nav: false });
}

async function strategyUploadOrSave() {
  const els = strategyEditorEls();
  const editing = S._stEdit;
  const msg = els.msg;
  const r = editing
    ? await API.post("/api/strategies/update", { name: editing, source: els.src?.value || "" })
    : await API.post("/api/strategies/upload", {
        filename: els.file?.value || "custom.py",
        source: els.src?.value || "",
        activate: true,
      });
  const text = r.ok
    ? I18N.t(editing ? "strategies.updated" : "strategies.loaded")
    : (r.error === "premium_required" ? I18N.t("lic.err_locked") : (r.error || I18N.t("strategies.invalid")));
  if (msg) msg.textContent = text;
  if (!licGateToast(r)) toast(text);
  if (r.ok && r.strategy) { S.snap = S.snap || {}; S.snap.strategy = r.strategy; }
  if (r.ok && editing) setStrategyEditMode(null);
  /* The answer - "loaded", "updated", or the engine's complaint - is
     written on the card underneath, so a successful save hands the
     screen back rather than leaving the trader looking at an editor
     that appears to have done nothing. A refusal keeps the editor
     open, because the code still needs fixing. */
  if (r.ok) setStrategyCodeOpen(false);
  await refresh(false);
  if (S.view === "strategies" || S.view === "settings") show(S.view, { animate: false, closeMenu: false, nav: false });
}

function roleLabel(role) {
  const key = "users." + String(role || "").toLowerCase();
  return I18N.has(key) ? I18N.t(key) : role;
}
function usersCardHtml() {
  const rows = S.users || [];
  const logs = S.access || [];
  const body = rows.length
    ? `<div class="table-wrap"><table><thead><tr>
        <th>${I18N.t("auth.user")}</th><th>${I18N.t("users.role")}</th><th></th>
      </tr></thead><tbody>${rows.map((u) => `<tr>
        <td>${esc(u.username)}${u.is_owner ? " · " + I18N.t("users.owner") : ""}</td>
        <td>${esc(roleLabel(u.role))}${u.disabled ? " · off" : ""}</td>
        <td>${u.is_owner || u.id === (S.user && S.user.id) ? "" : `<button type="button" class="btn tiny ghost" data-user-toggle="${esc(u.id)}" data-off="${u.disabled ? "0" : "1"}">${I18N.t(u.disabled ? "users.enable" : "users.disable")}</button>`}</td>
      </tr>`).join("")}</tbody></table></div>`
    : `<p class="sub">${I18N.t("users.empty")}</p>`;
  const logHtml = logs.length
    ? `<div class="term" style="height:180px">${logs.map((l) => `<div class="l-info"><span class="ts">${esc(l.ts || "")}</span>${esc(l.action || "")} ${esc(l.username || "")} ${esc(l.detail || "")}</div>`).join("")}</div>`
    : "";
  return `<div class="card">
      <p class="sub">${I18N.t("users.hint")}</p>
      ${body}
      <h3 style="margin-top:16px">${I18N.t("users.add")}</h3>
      <div class="grid g-2">
        <label class="field"><span>${I18N.t("auth.user")}</span><input id="u-name" autocomplete="off" /></label>
        <label class="field"><span>${I18N.t("auth.pass")}</span><input id="u-pass" type="password" autocomplete="new-password" /></label>
        <label class="field"><span>${I18N.t("users.role")}</span>
          <select class="ctrl" id="u-role">
            <option value="trader">${I18N.t("users.trader")}</option>
            <option value="admin">${I18N.t("users.admin")}</option>
            <option value="viewer">${I18N.t("users.viewer")}</option>
          </select>
        </label>
      </div>
      <button class="btn block" id="u-add" type="button">${I18N.t("users.add")}</button>
      <p class="sub" id="u-msg"></p>
      <h3 style="margin-top:16px">${I18N.t("users.access")}</h3>
      ${logHtml}
    </div>`;
}
/**
 * Licence, as a state and then an action.
 *
 * This card existed but was never placed on any page -- it was written,
 * its buttons were bound, and nothing ever rendered it, so the only way
 * to enter a key was the upgrade page. It now lives in Settings ->
 * System, where someone looking for "where do I activate this" will
 * actually look.
 *
 * Rebuilt around the question being asked. The old version opened with
 * a reseller logo and a three-row key/value table, and the state -- am
 * I licensed, for how much longer -- had to be read out of it. The
 * state is the headline now, with the remaining days drawn as a bar
 * when there is a term to run down, and the key field below it is only
 * what you came to do. On a trial or an expired licence the card says
 * so in its own right rather than leaving it to be inferred from a
 * date.
 */
function licenseCardHtml() {
  const L = (S.snap && S.snap.license) || {};
  const paid = Boolean(L.paid || L.developer);
  const trial = L.trial !== false && !paid;
  const days = L.days_left;
  const total = Number((L.plans && L.plans[L.plan] && L.plans[L.plan].days) || 0);
  // Only a licence with a known term can show progress; a perpetual or
  // developer one has nothing to run down and gets no bar.
  const pct = paid && total && days != null
    ? Math.max(0, Math.min(100, Math.round((days / total) * 100)))
    : null;
  const expiring = days != null && days <= 7;
  const state = paid ? (expiring ? "is-warn" : "is-ok") : (trial ? "is-trial" : "is-bad");
  const stateLabel = paid
    ? (expiring ? I18N.t("license.st_expiring") : I18N.t("license.st_active"))
    : (trial ? I18N.t("license.st_trial") : I18N.t("license.st_none"));
  const remain = L.bot_remaining;

  return `<div class="card lic-card ${state}" id="lic-card">
      <div class="lic-head">
        <div class="lic-lead">
          <p class="kicker">${I18N.t("license.title")}</p>
          <p class="lic-state"><i class="lic-dot"></i>${esc(stateLabel)}</p>
          <p class="sub">${esc(L.plan_label || L.plan || I18N.t("license.trial"))}</p>
        </div>
        <div class="lic-facts">
          <div><span>${I18N.t("license.expires")}</span><b class="mono">${esc(L.expires || "—")}</b></div>
          <div><span>${I18N.t("license.remaining")}</span><b class="mono">${remain == null ? "—" : esc(String(remain))}</b></div>
        </div>
      </div>

      ${pct != null ? `<div class="lic-bar" role="img"
           aria-label="${esc(I18N.t("upgrade.days"))} ${esc(String(days))}">
        <i style="--w:${pct}%"></i>
      </div>
      <p class="sub lic-bar-foot">${I18N.t("upgrade.days")}: <b class="mono">${fmt(days, 0)}</b></p>` : ""}

      <div class="lic-act">
        <label class="field">
          <span>${I18N.t("license.key")}</span>
          <input id="lic-key" dir="ltr" spellcheck="false" autocomplete="off"
                 placeholder="AXIA-M1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
        </label>
        <button class="btn" id="lic-go" type="button">${I18N.t("license.activate")}</button>
      </div>
      <p class="sub" id="lic-msg">${paid ? I18N.t("license.ok") : I18N.t("license.need")}</p>

      <div class="lic-foot">
        <button class="btn tiny ghost" id="lic-upd" type="button">${I18N.t("license.check_updates")}</button>
        <span class="sub mono" id="build-tag">${esc(buildTag(S.buildDate, S.buildSeq))}</span>
      </div>
      <p class="sub" id="lic-upd-msg"></p>
    </div>`;
}

/**
 * The interface language, as three readable choices rather than pills.
 *
 * It used to be a row of three small pills on a page of its own in the
 * settings rail, which is a whole section for one decision taken once.
 * It moves into System beside the other machine-level settings, and
 * each language is now a card carrying its own name in its own script
 * plus the English name, so it can be found by someone who cannot yet
 * read the language the desk is currently in. Sized for both: three
 * across on a desktop, stacking to full width on a phone.
 */
function languageCardHtml() {
  const LANGS = [
    { id: "en", native: "English", name: "English", dir: "ltr" },
    { id: "fa", native: "\u0641\u0627\u0631\u0633\u06cc", name: "Persian", dir: "rtl" },
    { id: "ar", native: "\u0627\u0644\u0639\u0631\u0628\u064a\u0629", name: "Arabic", dir: "rtl" },
  ];
  const cur = I18N.lang;
  return `<div class="card">
      <h3>${I18N.t("settings.language")}</h3>
      <p class="sub">${I18N.t("settings.language_hint")}</p>
      <div class="lang-grid" id="set-langs" role="radiogroup"
           aria-label="${esc(I18N.t("settings.language"))}">
        ${LANGS.map((l) => `<button type="button" role="radio" data-lang="${l.id}"
            aria-checked="${l.id === cur ? "true" : "false"}"
            class="lang-opt${l.id === cur ? " on" : ""}">
          <span class="lang-native" dir="${l.dir}">${esc(l.native)}</span>
          <span class="lang-name">${esc(l.name)}</span>
          <i class="lang-tick">${icon("check")}</i>
        </button>`).join("")}
      </div>
    </div>`;
}

/**
 * How many trades at once, explained as the two different things it is.
 *
 * The two fields were labelled "open at least" and "open at most", which
 * reads as one range and is not what either of them does. The first is how
 * many tickets ONE signal opens at minimum - a burst, on a single setup.
 * The second is a ceiling on everything the robot holds at once, across
 * every symbol. A trader could be forgiven for setting 1 and 2 and
 * expecting "between one and two trades a day".
 *
 * The prop profile also lowers the ceiling when it is armed, and the desk
 * was showing the trader's own number rather than the rule actually being
 * enforced.
 */
/**
 * How many trades the robot opens.
 *
 * Two fields side by side read as one range - "between 1 and 4 trades" -
 * and neither of them means that. Naming them better was not enough, so
 * they are now two numbered steps that cannot be read as a pair, and the
 * second half of the card is a worked example computed with the engine's
 * own arithmetic: for the numbers currently in the boxes, how many trades
 * a weak, a decent and an excellent signal would actually open.
 */
function slotsHtml(st) {
  const min = st.min_open_trades ?? 1;
  const max = st.max_open_trades ?? 2;
  const cap = st.cap_effective ?? max;
  const open = st.open_trades ?? 0;
  const free = Math.max(0, cap - open);
  const perSymbol = st.cap_symbol ?? cap;
  const byProp = Boolean(st.cap_by_prop);

  return `<div class="slot-step">
      <span class="slot-num">1</span>
      <div class="slot-body">
        <label class="field">
          <span>${I18N.t("slots.min_label")}</span>
          <input id="st-min-trades" type="number" step="1" min="1" max="20" value="${min}" />
        </label>
        <p class="sub">${I18N.t("slots.min_hint")}</p>
      </div>
    </div>

    <div class="slot-step">
      <span class="slot-num">2</span>
      <div class="slot-body">
        <label class="field">
          <span>${I18N.t("slots.max_label")}</span>
          <input id="st-max-trades" type="number" step="1" min="1" max="20" value="${max}" />
        </label>
        <p class="sub">${I18N.t("slots.max_hint")}</p>
        <div class="slot-state">
          <div class="slot-dots" aria-hidden="true">
            ${Array.from({ length: Math.min(12, Math.max(cap, open)) }, (_, i) =>
              `<i class="${i < open ? "on" : ""}"></i>`).join("")}
          </div>
          <span id="st-slots-now">${I18N.t("slots.state", { n: open, cap, free })}</span>
        </div>
        ${byProp ? `<p class="sub lock-note">${I18N.t("slots.cap_prop", { cap })}</p>` : ""}
        ${perSymbol < cap ? `<p class="sub">${I18N.t("slots.cap_symbol", { n: perSymbol })}</p>` : ""}
      </div>
    </div>

    <div class="slot-demo" id="st-slots-demo">${slotsDemoHtml(min, cap)}</div>`;
}

/**
 * What those two numbers mean, in trades.
 *
 * The same arithmetic the engine uses in _entries_for_signal(), run on the
 * numbers in the boxes right now: a signal's quality score is mapped from
 * the minimum up to the ceiling, so the trader can see the whole behaviour
 * of the setting at a glance instead of inferring it from a sentence.
 */
function slotsTickets(min, cap, quality) {
  const low = Math.max(1, min);
  const high = Math.max(low, cap);
  if (high <= low) return low;
  const strength = Math.max(0, Math.min(1, (quality - 0.5) / 0.4));
  return low + Math.round((high - low) * strength);
}

function slotsDemoHtml(min, cap) {
  const rows = [
    [0.55, "slots.demo_weak"],
    [0.70, "slots.demo_fair"],
    [0.90, "slots.demo_best"],
  ];
  return `<b>${I18N.t("slots.demo_title")}</b>
    <div class="slot-demo-rows">
      ${rows.map(([q, key]) => {
        const n = slotsTickets(min, cap, q);
        return `<span>${I18N.t(key, { pct: Math.round(q * 100) })}</span>
          <b class="mono">${I18N.t("slots.demo_n", { n })}</b>`;
      }).join("")}
    </div>
    <p class="sub">${I18N.t("slots.demo_note", { cap })}</p>`;
}

/**
 * The setup-quality control, explained where it is used.
 *
 * It used to be a slider, a percentage and one sentence naming six things
 * the user had no way to weigh - which told them nothing about what moving
 * it would do. Three things are said instead: what the number decides, what
 * the number is made of, and what the last signal actually scored.
 */
/**
 * The last time a signal was produced and did NOT become an order.
 *
 * This is the answer to "why is the robot not trading". It used to exist
 * only as one line in the journal, under six different kinds, so the
 * honest answer took scrolling and a guess. The engine now keeps the last
 * refusal; this shows it where the setting that caused it lives.
 */
function blockHtml(st) {
  const b = st.last_block || {};
  if (!b.why) return "";
  const what = [b.side, b.symbol].filter(Boolean).join(" ").toUpperCase();
  return `<div class="q-block">
      <div class="q-last-head">
        <span>${I18N.t("slots.block_title")}</span>
        <b class="mono">${esc(b.code || "")}</b>
      </div>
      <p class="sub">${esc([b.strategy, what].filter(Boolean).join(" · "))}</p>
      <p>${esc(b.why)}</p>
    </div>`;
}

function qualityHtml(st) {
  const v = st.min_signal_quality ?? 0.55;
  const pct = Math.round(v * 100);
  const last = st.last_quality || {};
  const hasLast = Number.isFinite(Number(last.score));

  /* The weights are the engine's, not a description of them: see
     signal_quality() in engine/aurion/runtime/trader.py. */
  const parts = [
    ["slots.q_ai", "×1.2"],
    ["slots.q_htf", "×1.0"],
    ["slots.q_strategy", "×1.0"],
    ["slots.q_regime", "×0.5"],
    ["slots.q_chop", "×0.5"],
  ];

  return `<div class="field">
      <span class="conf-head">${I18N.t("slots.quality")}
        <b class="mono conf-pct" id="st-quality-pct">${pct}%</b></span>
      <input id="st-quality" type="range" step="0.01" min="0.20" max="0.90" value="${v}"
             aria-label="${esc(I18N.t("slots.quality"))}" aria-describedby="st-quality-note" />
      <div class="scale-legend"><span>${I18N.t("slots.q_loose")}</span><span>${I18N.t("slots.q_tight")}</span></div>
    </div>
    <p class="sub" id="st-quality-note">${I18N.t("slots.q_now_" + (pct >= 70 ? "tight" : pct >= 45 ? "mid" : "loose"))}</p>

    <div class="q-does">
      <b>${I18N.t("slots.q_does")}</b>
      <ol>
        <li>${I18N.t("slots.q_does_1", { pct })}</li>
        <li>${I18N.t("slots.q_does_2")}</li>
        <li>${I18N.t("slots.q_does_3")}</li>
      </ol>
    </div>

    ${blockHtml(st)}
    ${hasLast ? `<div class="q-last ${last.passed ? "ok" : "no"}">
      <div class="q-last-head">
        <span>${I18N.t("slots.q_last")}</span>
        <b class="mono">${Math.round(Number(last.score) * 100)}%</b>
        <!-- "below your mark", not "skipped": a score under the slider
             no longer refuses the trade, it only sizes it down. A pill
             saying "skipped" beside a trade that was actually taken is
             a worse lie than no pill at all. -->
        <span class="pill ${last.passed ? "ok" : "warn"}">${I18N.t(last.passed ? "slots.q_taken" : "slots.q_skipped")}</span>
      </div>
      <p class="sub">${esc([last.side, last.symbol].filter(Boolean).join(" ").toUpperCase())}
        ${(last.reasons || []).length ? "· " + esc(last.reasons.join(" · ")) : ""}</p>
    </div>` : `<p class="sub q-last-none">${I18N.t("slots.q_none")}</p>`}

    <details class="q-how">
      <summary>${I18N.t("slots.q_how")}</summary>
      <p class="sub">${I18N.t("slots.q_how_hint")}</p>
      <div class="q-table">
        ${parts.map(([key, w]) => `<span>${I18N.t(key)}</span><b class="mono">${w}</b>`).join("")}
      </div>
    </details>`;
}

/* One switch on its own row: a heading, a line of explanation and the
   control, always in that order and always the same height. The robot page
   used to build this shape four different ways with inline styles. */
/**
 * A toggle switch.
 *
 * Every switch on the desk goes through here because the audit found
 * sixteen of them that were a <button> containing a single empty <i>:
 * no text, no label, nothing. To a screen reader - and to voice
 * control, which needs a name to be ABLE to say "click auto trade" -
 * those controls did not exist. They all sat beside a visible
 * heading, which a sighted user reads as the label and an assistive
 * one never gets, because nothing connected the two.
 *
 * aria-pressed rather than role="switch": the desk already updates
 * aria-pressed from a dozen places and a button with aria-pressed is
 * announced as a toggle. Splitting the vocabulary would have meant
 * two state attributes to keep in step, which is how one of them
 * ends up stale.
 */
function switchHtml(o) {
  const on = Boolean(o.on);
  return `<button type="button" class="switch${on ? " on" : ""}${o.cls ? " " + o.cls : ""}"${
    o.id ? ` id="${o.id}"` : ""}${o.attrs ? " " + o.attrs : ""}${
    o.disabled ? ' disabled aria-disabled="true"' : ""} aria-pressed="${on}" aria-label="${
    esc(o.label || "")}"><i></i></button>`;
}

function switchRow(o) {
  return `<div class="set-switch">
      <div class="set-switch-txt">
        <h3>${o.title}</h3>
        ${o.sub ? `<p class="sub"${o.subId ? ` id="${o.subId}"` : ""}>${o.sub}</p>` : ""}
      </div>
      ${switchHtml({ id: o.id, on: o.on, disabled: o.disabled, label: o.title })}
    </div>`;
}

/**
 * The robot page.
 *
 * It was eight cards of wildly different heights in a two-column grid, and
 * a CSS grid makes every row as tall as its tallest card - which is where
 * the empty space came from. The master switch now spans the page on its
 * own, and the rest flow in columns that break wherever they like, so a
 * short card no longer reserves the height of a tall one beside it.
 */
/* The approval stage, as a trader sets it.
 *
 * Three complaints, one card. "The entry is late" is the chase limit.
 * "It trades a signal that is still forming, and even names it in the
 * notification, when the direction is not decided yet" is the
 * unfinished-candle switch, off by default. "It should confirm first,
 * and only trade when it is confident - it should not trade every
 * signal, it should use some judgement" is the bars-that-must-agree
 * and the conviction floor.
 *
 * They are settings rather than fixed engine behaviour because
 * "judgement" is not a number anyone else can choose: a scalper who
 * waits two closed bars has missed the move, and a swing trader who
 * waits none is trading noise. What the desk can do is state the
 * question clearly and then obey the answer.
 */
function approvalCardHtml() {
  const c = (S.snap && S.snap.conviction) || {};
  const on = c.enabled !== false;
  const last = (S.snap && S.snap.last_approval) || null;
  const floor = Number(c.min_score ?? 0.55);
  const bars = Number(c.confirm_bars ?? 1);
  const chase = Number(c.max_chase_atr ?? 0.5);
  return `<div class="card" id="set-approval">
    <h3 class="card-h">${icon("shield")} ${I18N.t("settings.sec_approval")}</h3>
    <p class="sub">${I18N.t("settings.why_approval")}</p>
    <hr class="set-rule" />
    ${switchRow({ id: "ap-on", title: I18N.t("settings.approval_on"),
      sub: I18N.t("settings.approval_on_hint"), on })}
    <div class="ap-fields${on ? "" : " is-off"}" id="ap-fields">
      <div class="field conf-field">
        <span class="conf-head">${I18N.t("settings.approval_score")}<b class="mono conf-pct" id="ap-score-n">${Math.round(floor * 100)}%</b></span>
        <input id="ap-score" type="range" step="0.01" min="0" max="0.95" value="${floor}"
               aria-label="${esc(I18N.t("settings.approval_score"))}" />
      </div>
      <p class="sub">${I18N.t("settings.approval_score_hint")}</p>
      <div class="field conf-field">
        <span class="conf-head">${I18N.t("settings.approval_bars")}<b class="mono conf-pct" id="ap-bars-n">${bars}</b></span>
        <input id="ap-bars" type="range" step="1" min="1" max="5" value="${bars}"
               aria-label="${esc(I18N.t("settings.approval_bars"))}" />
      </div>
      <p class="sub">${I18N.t("settings.approval_bars_hint")}</p>
      <div class="field conf-field">
        <span class="conf-head">${I18N.t("settings.approval_chase")}<b class="mono conf-pct" id="ap-chase-n">${chase.toFixed(2)} ATR</b></span>
        <input id="ap-chase" type="range" step="0.05" min="0" max="3" value="${chase}"
               aria-label="${esc(I18N.t("settings.approval_chase"))}" />
      </div>
      <p class="sub">${I18N.t("settings.approval_chase_hint")}</p>
      ${switchRow({ id: "ap-forming", title: I18N.t("settings.approval_forming"),
        sub: I18N.t("settings.approval_forming_hint"), on: c.allow_forming === true })}
      ${last && last.code && last.code !== "approved"
        ? `<p class="sub ap-last">${esc(String(last.why || ""))}</p>` : ""}
    </div>
  </div>`;
}

function robotPanelHtml() {
  const st = S.snap?.strategy || {};
  /* The desk's default lot, stepped on the active instrument's own
     ladder - that is the book this size will be sent to. */
  const stLots = lotBounds((S.chartFocus && S.chartFocus.symbol) || S.symbol);
  const style = st.trade_style || S.snap?.trade_style || "normal";
  const L = (S.snap && S.snap.license) || S.license || {};
  const locTag = I18N.lang === "fa" ? "fa-IR-u-ca-persian" : I18N.lang === "ar" ? "ar-SA-u-ca-islamic-umalqura" : "en-GB-u-ca-gregory";
  let freeAuto = "";
  if (!L.premium) {
    if (L.bot_ok === false && L.bot_lock_until) {
      let t = L.bot_lock_until;
      try { t = new Date(L.bot_lock_until).toLocaleTimeString(locTag, { hour: "2-digit", minute: "2-digit" }); } catch (_) {}
      freeAuto = `<p class="sub lock-note">${I18N.t("lock.auto_wait", { t })} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a></p>`;
    } else {
      freeAuto = `<p class="sub lock-note">${I18N.t("lock.auto_left", {
        left: L.bot_remaining == null ? "—" : L.bot_remaining,
        limit: L.bot_limit == null ? "—" : L.bot_limit,
        h: L.bot_window_hours || 5,
      })} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a></p>`;
    }
  }
  const newsPrem = licFeat("news");
  const propOn = (S.snap?.prop || {}).enabled !== false;
  const dg = st.danger_guard || {};
  const rf = st.risk_free || {};
  const money = st.money || {};
  const auto = Boolean(st.auto_trade);

  return `<div class="card robot-hero${auto ? " is-on" : ""}">
      ${switchRow({
        id: "st-auto",
        title: I18N.t("strategies.auto"),
        sub: st.auto_trade ? I18N.t("exec.auto_on") : I18N.t("exec.auto_off"),
        subId: "st-auto-sub",
        on: auto,
      })}
      ${freeAuto}
    </div>

    <div class="robot-cols">
      <div class="card">
        <h3 class="card-h">${I18N.t("style.title")}</h3>
        <div class="tabs" id="style-tabs">
          <button type="button" data-style="normal" class="${style !== "scalping" ? "on" : ""}">${I18N.t("style.normal")}</button>
          <button type="button" data-style="scalping" class="${style === "scalping" ? "on" : ""}"${licFeat("scalping") ? "" : " disabled"}>${I18N.t("style.scalping")}</button>
        </div>
        <p class="sub">${style === "scalping" ? I18N.t("style.scalping_hint") : I18N.t("style.normal_hint")}</p>
        ${licFeat("scalping") ? "" : `<p class="sub lock-note">${I18N.t("lock.scalping")} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a></p>`}
      </div>

      <div class="card" id="set-slots">
        <h3 class="card-h">${I18N.t("slots.title")}</h3>
        <p class="sub">${I18N.t("slots.help")}</p>
        ${slotsHtml(st)}
        <hr class="set-rule" />
        <ul class="set-list">
          <li>${I18N.t("slots.filter_htf")}</li>
          <li>${I18N.t("slots.filter_spread")}</li>
          <li>${I18N.t("slots.filter_chop")}</li>
        </ul>
        <hr class="set-rule" />
        ${qualityHtml(st)}
      </div>

      <div class="card">
        ${switchRow({
          id: "st-news",
          title: I18N.t("strategies.news_trade"),
          sub: st.news_trade_locked ? I18N.t("strategies.news_locked") : I18N.t("strategies.news_help"),
          subId: "st-news-sub",
          on: st.news_trade && newsPrem,
          disabled: st.news_trade_locked || !newsPrem,
        })}
        ${newsPrem ? "" : `<p class="sub lock-note">${I18N.t("lock.news")} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a></p>`}
      </div>

      <div class="card" id="set-autoentry">
        ${switchRow({
          id: "st-autoentry",
          title: I18N.t("autoentry.title"),
          sub: I18N.t("autoentry.help"),
          subId: "st-autoentry-sub",
          on: Boolean(st.auto_entry),
        })}
        <ul class="set-list">
          <li>${I18N.t("autoentry.point_pending")}</li>
          <li>${I18N.t("autoentry.point_levels")}</li>
          <li>${I18N.t("autoentry.point_expiry", { m: st.auto_entry_expiry ?? 120 })}</li>
        </ul>
        <p class="sub">${I18N.t("autoentry.tradeoff")}</p>
        ${st.auto_entry && st.pending_orders ? `<p class="sub">${I18N.t("autoentry.waiting", { n: st.pending_orders })}</p>` : ""}
      </div>

      <div class="card">
        <h3 class="card-h">${I18N.t("strategies.lot_title")}
          ${!licFeat("volume_mode") ? `<span class="pill no">${I18N.t("themes.premium_tag")}</span>` : ""}</h3>
        <p class="sub">${I18N.t("strategies.lot_help")}</p>
        ${!licFeat("volume_mode") ? `<p class="sub lock-note">${I18N.t("lock.volume_mode")} <a href="#" data-go-upgrade>${I18N.t("lic.upgrade_cta")}</a></p>` : ""}
        <div class="tabs" id="vol-tabs">
          <button type="button" data-vm="auto" class="${st.volume_mode !== "manual" ? "on" : ""}">${I18N.t("strategies.lot_auto")}</button>
          <button type="button" data-vm="manual" class="${st.volume_mode === "manual" ? "on" : ""}"${!licFeat("volume_mode") ? " disabled" : ""}>${I18N.t("strategies.lot_manual")}</button>
        </div>
        <!-- The lot is set with buttons as well as the keyboard. Typing
             0.01 into a number field on a phone means opening a numeric
             keypad, clearing what is there and getting a decimal point
             right; the same two buttons the chart ticket already has do
             it in one tap, and the step is the field's own step so both
             agree on what "one more" means. -->
        <div class="field" id="vol-field"${st.volume_mode === "manual" ? "" : " hidden"}>
          <span id="st-vol-label">${I18N.t("strategies.lot_value")}</span>
          <div class="ct-step lot-step">
            <button type="button" class="ct-pm" data-lot-step="-1" data-lot-for="st-vol"
                    aria-label="${esc(I18N.t("exec.lot_down"))}">${icon("minus")}</button>
            <input id="st-vol" type="number" step="${stLots.step}" min="${stLots.min}" max="${stLots.max > 0 ? stLots.max : 1000}" inputmode="decimal"
                   aria-labelledby="st-vol-label" value="${st.manual_volume ?? 0.10}" />
            <button type="button" class="ct-pm" data-lot-step="1" data-lot-for="st-vol"
                    aria-label="${esc(I18N.t("exec.lot_up"))}">${icon("plus")}</button>
          </div>
        </div>
        <p class="sub" id="vol-sub">${I18N.t(st.volume_mode === "manual" ? "strategies.lot_manual_sub" : "strategies.lot_auto_sub")}</p>
      </div>

      <div class="card">
        <!-- No card heading above the switch. The heading and the
             switch's own label were the same sentence - "Require AI
             agreement" printed twice, four lines apart, in two type
             sizes - which reads as a rendering fault rather than as a
             title. The switch is the heading: it names the setting and
             shows its state in one row, which is what every other
             switch card on this page already does. -->
        <p class="sub">${I18N.t("strategies.ai_gate_help")}</p>
        <hr class="set-rule" />
        ${switchRow({ id: "st-ai", title: I18N.t("strategies.ai_gate_switch"), on: st.require_ai_agree !== false })}
        <div class="field conf-field"><span class="conf-head">${I18N.t("strategies.min_conf")}<b class="mono conf-pct" id="st-conf-pct">${Math.round((st.min_ai_confidence ?? 0.35) * 100)}%</b></span>
          <input id="st-conf" type="range" step="0.01" min="0.05" max="0.95" value="${st.min_ai_confidence ?? 0.35}"
                 aria-label="${esc(I18N.t("strategies.min_conf"))}" />
        </div>
        <p class="sub" id="ai-conf-why">${I18N.t("strategies.min_conf_help")}</p>
        ${aiCeilingWarning(st)}
      </div>

      ${approvalCardHtml()}

      <div class="card">
        ${switchRow({
          id: "st-rf",
          title: I18N.t("strategies.rf_title"),
          sub: I18N.t("strategies.rf_help"),
          subId: "st-rf-sub",
          on: rf.enabled,
        })}
        <div class="field conf-field">
          <span class="conf-head">${I18N.t("strategies.rf_steps")}<b class="mono conf-pct" id="st-rf-steps-n">${rf.steps ?? 3}</b></span>
          <input id="st-rf-steps" type="range" step="1" min="1" max="5" value="${rf.steps ?? 3}"
                 aria-label="${esc(I18N.t("strategies.rf_steps"))}" />
        </div>
        <div id="st-rf-ladder" class="rf-ladder">${rfLadderHtml(rf)}</div>
        <p class="sub">${I18N.t("strategies.rf_ladder_help")}</p>
      </div>

      <div class="card" id="set-money">
        <h3 class="card-h">${I18N.t("money.title")}</h3>
        <p class="sub">${I18N.t("money.help")}</p>
        <hr class="set-rule" />
        <!-- Automatic money management.
             A fixed amount of money, typed once, is the one risk
             setting guaranteed to be wrong later: the account that was
             1 000 is 1 600, or it is 700, and the number the trader
             chose when they set the desk up no longer means what they
             meant by it. Automatic mode states the rule the way a
             trader actually holds it in their head - "I risk one
             percent" - and recomputes the cap from live equity for
             every ticket. The fixed field stays, because somebody
             trading a fixed stake wants a fixed stake. -->
        <div class="tabs" id="money-mode-tabs">
          <button type="button" data-mmode="fixed" class="${moneyMode(money) === "fixed" ? "on" : ""}">${I18N.t("money.mode_fixed")}</button>
          <button type="button" data-mmode="auto" class="${moneyMode(money) === "auto" ? "on" : ""}">${I18N.t("money.mode_auto")}</button>
        </div>
        <div id="money-auto" ${moneyMode(money) === "auto" ? "" : "hidden"}>
          <label class="field num-field">
            <span>${I18N.t("money.risk_pct")}</span>
            <span class="num-wrap">
              <input id="st-money-pct" type="number" step="0.05" min="0.05" max="10"
                     value="${Number(money.risk_pct ?? 1)}" />
              <b class="num-unit">${I18N.t("money.pct_of_equity")}</b>
            </span>
          </label>
          <p class="sub" id="st-money-auto-note">${esc(moneyAutoNote(money))}</p>
        </div>
        <div id="money-fixed" ${moneyMode(money) === "auto" ? "hidden" : ""}>
        <label class="field num-field">
          <span>${I18N.t("money.cap")}</span>
          <span class="num-wrap">
            <input id="st-money-cap" type="number" step="0.5" min="0" value="${Number(money.max_loss_per_lot ?? 10)}" />
            <b class="num-unit" id="st-money-unit">${esc(moneyUnit(money))}</b>
          </span>
        </label>
        <!-- What the number counts. Reported from the desk: a manual
             trade was given a 100 stop while the setting said 10. Both
             were "right" - the cap was being read per 0.01 lot and the
             ticket was 0.10 - and that is exactly the defect. A field
             called "maximum loss" that multiplies by the lot behind
             the trader's back cannot be acted on, and it always fails
             in the expensive direction. So the reading is now said out
             loud and chosen here, and per trade is the default. -->
        <div class="tabs" id="money-scope-tabs">
          <button type="button" data-scope="trade" class="${moneyScope(money) === "trade" ? "on" : ""}">${I18N.t("money.scope_trade")}</button>
          <button type="button" data-scope="lot" class="${moneyScope(money) === "lot" ? "on" : ""}">${I18N.t("money.scope_lot", { lot: fmtLot(moneyRefLot(money)) })}</button>
        </div>
        <p class="sub" id="st-money-ref">${esc(moneyScopeNote(money))}</p>
        </div>
        <p class="sub" id="st-money-reach">${esc(moneyReach(money))}</p>
        <p class="sub" id="st-money-at-lot">${esc(moneyAtLot(money))}</p>
        <button class="btn tiny" id="st-money-save" type="button">${I18N.t("money.save")}</button>
        <p class="sub" id="st-money-off-note">${I18N.t(moneyMode(money) === "auto" ? "money.auto_always_on" : "money.zero_off")}</p>
      </div>

      <div class="card">
        ${switchRow({
          id: "st-danger",
          title: I18N.t("strategies.danger_title"),
          sub: propOn ? I18N.t("strategies.danger_prop_note") : I18N.t("strategies.danger_help"),
          subId: "st-danger-sub",
          on: dg.enabled,
          disabled: propOn,
        })}
        <div class="field conf-field"><span class="conf-head">${I18N.t("strategies.danger_sens")}<b class="mono conf-pct" id="st-danger-pct">${dg.sensitivity ?? 50}%</b></span>
          <input id="st-danger-sens" type="range" step="1" min="1" max="100" value="${dg.sensitivity ?? 50}" ${propOn ? "disabled" : ""}
                 aria-label="${esc(I18N.t("strategies.danger_sens"))}" />
        </div>
        <p class="sub">${I18N.t("strategies.danger_sens_help")}</p>
      </div>
    </div>
`;
}

/**
 * The AI cannot always reach the number the slider is set to.
 *
 * Its confidence is pulled back towards "no information" in proportion
 * to the edge the model has measured out of sample, so it has a
 * ceiling - about 53% before any edge has been measured. A minimum set
 * above that is not a strict filter; it is an off switch, and the log
 * line it produces ("AI confidence 0.31 is under the 0.55 you asked
 * for") reads like the market's fault rather than the slider's. So the
 * desk says it where the slider is, before the trader waits a week for
 * an entry that arithmetic has already refused.
 */
function aiCeilingWarning(st) {
  st = st || {};
  if (st.require_ai_agree === false) return "";
  const ceiling = Number((S.snap?.ai || {}).ceiling || 0);
  const want = Number(st.min_ai_confidence ?? 0.35);
  if (!(ceiling > 0) || ceiling >= want) return "";
  return `<p class="sub warn" id="ai-conf-ceiling">${I18N.t("strategies.min_conf_unreachable", {
    want: Math.round(want * 100),
    can: Math.round(ceiling * 100),
  })}</p>`;
}

/**
 * "At this cap, the widest stop on the live symbol is N points."
 *
 * A cap in money is the right unit to think in and the wrong one to
 * read a chart in, so the desk says both. Where the broker has not
 * reported a tick value the line says that instead of a number: a
 * made-up distance would be worse than an empty one.
 */
/** The lot the cap is quoted against. The engine owns the number. */
function moneyRefLot(money) {
  const v = Number((money || {}).reference_lot || 0);
  return v > 0 ? v : 0.01;
}

/**
 * Round a currency amount half-up, explicitly.
 *
 * Math.round is already half-up, but it is half-up on a binary float:
 * what is arithmetically 1.125 can arrive as 1.1249999999999998 and
 * round down. The engine's round_money carries the same nudge, because
 * the two have to answer the same thing on the same inputs.
 */
function roundMoney(value, dp = 2) {
  const x = Number(value) || 0;
  if (!x) return 0;
  const factor = 10 ** dp;
  const scaled = x * factor;
  const nudge = scaled >= 0 ? 1e-9 : -1e-9;
  return (scaled >= 0
    ? Math.floor(scaled + 0.5 + nudge)
    : Math.ceil(scaled - 0.5 + nudge)) / factor;
}

/**
 * The share of the account one trade may lose, after every ceiling.
 *
 * Mirrors the engine's risk.auto_risk_pct. The bounds are not constants
 * here - they are published by the engine in the money snapshot
 * (risk_pct_min / risk_pct_max / risk_pct_cap), so a change to the rule
 * does not need a matching edit in the browser.
 */
function autoRiskPct(typedPct, bounds) {
  const b = bounds || {};
  const lo = Number(b.risk_pct_min);
  const hi = Number(b.risk_pct_max);
  const min = Number.isFinite(lo) ? lo : 0.05;
  const max = Number.isFinite(hi) ? hi : 10;
  let pct = Number(typedPct);
  if (!Number.isFinite(pct)) pct = min;
  pct = Math.max(min, Math.min(max, pct));
  const ceiling = Number(b.risk_pct_cap) || 0;
  return ceiling > 0 ? Math.min(pct, ceiling) : pct;
}

/**
 * The automatic cap: what the engine WILL do with the percentage being
 * typed, not what it did with the one last saved.
 *
 * One rule in two languages, pinned by tests/fixtures/auto-risk-cap.json
 * against the engine's risk.auto_risk_cap.
 *
 * The previous version of this reused `risk_pct_effective` - the engine's
 * resolved answer for the SAVED percentage - as if it were a ceiling on
 * what was being typed. It is an answer, not a ceiling, so the preview
 * was frozen: on a 10,000 account with 1% saved, typing 3% still drew a
 * 100 cap while the engine would go on to apply 300. It understated the
 * cap in every case where the two numbers differed - which is every case
 * where a preview is worth drawing at all.
 */
function autoRiskCap(equity, typedPct, bounds) {
  const pct = autoRiskPct(typedPct, bounds);
  const eq = Number(equity) || 0;
  if (!(eq > 0)) return { pct, cap: 0 };
  return { pct, cap: Math.max(0, roundMoney(eq * pct / 100)) };
}

/**
 * Does the cap count one trade or one reference lot?
 *
 * Unknown reads as "trade". A desk that cannot tell which rule the
 * engine is applying must not draw the one that understates risk.
 */
function moneyMode(money) {
  return String((money || {}).mode || "").toLowerCase() === "auto" ? "auto" : "fixed";
}

/* What automatic mode is doing right now, in one sentence.
 *
 * Three different states, and they must not be collapsed: the normal
 * case (a percentage of a known equity), the prop case (the profile
 * asked for less and won), and the case where the account has not
 * reported equity yet - where the engine is holding the last cap it
 * computed rather than dropping the rule. The last one is the one a
 * trader has to be told about, because a cap that is not being
 * recomputed looks exactly like one that is. */
function moneyAutoNote(money) {
  money = money || {};
  const asked = Number(money.risk_pct || 0);
  const live = Number(money.risk_pct_effective || asked);
  const cap = Number(money.max_loss_per_lot || 0);
  if (money.auto_held) return I18N.t("money.auto_held", { m: fmtMoney(cap, money.currency) });
  const equity = Number(money.equity || 0);
  if (!(equity > 0)) return I18N.t("money.auto_no_equity");
  const base = I18N.t("money.auto_now", {
    p: fmtNum(live, 2),
    e: fmtMoney(equity, money.currency),
    m: fmtMoney(cap, money.currency),
  });
  return live + 1e-9 < asked
    ? base + " " + I18N.t("money.auto_prop", { p: fmtNum(asked, 2) })
    : base;
}

function moneyScope(money) {
  return String((money || {}).scope || "").toLowerCase() === "lot" ? "lot" : "trade";
}

function moneyUnit(money) {
  money = money || {};
  const cur = money.currency || I18N.t("money.unit");
  return moneyScope(money) === "lot"
    ? cur + " " + I18N.t("money.per_lot", { lot: fmtLot(moneyRefLot(money)) })
    : cur + " " + I18N.t("money.per_trade");
}

function moneyScopeNote(money) {
  return moneyScope(money) === "lot"
    ? I18N.t("money.scope_lot_note", { lot: fmtLot(moneyRefLot(money)) })
    : I18N.t("money.scope_trade_note");
}

/**
 * How many decimals the broker's own volume step is written with.
 *
 * 0.01 -> 2, 0.001 -> 3, 1.0 -> 0, 0.25 -> 2. Mirrors the engine's
 * _step_dp, and it has to: a lot shown to fewer decimals than the
 * broker trades in is a lie about the size being sent. On a 0.001 book
 * a 0.005 lot written to two decimals reads as "0.01", twice the size.
 */
function lotDp(step) {
  const s = Number(step) || 0.01;
  for (let dp = 0; dp <= 8; dp += 1) {
    const scaled = s * 10 ** dp;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9) return dp;
  }
  return 8;
}

/**
 * The broker's own lot ladder for a symbol: step, floor and ceiling.
 *
 * The engine already publishes volume_step / volume_min / volume_max in
 * the symbol specification - the desk simply was not reading them, and
 * hardcoded step="0.01" min="0.01" into the lot fields instead. On a
 * book that steps in whole lots the desk offered 0.01, which the broker
 * refuses; on one that steps in 0.001 it could not offer 0.005 at all.
 *
 * 0.01 remains the fallback, because it is the step on nearly every
 * retail forex book and because a desk with no specification yet has to
 * put something in the field.
 */
function lotBounds(symbol) {
  const spec = typeof specFor === "function" ? specFor(symbol) : null;
  const step = Number(spec && spec.volume_step) > 0 ? Number(spec.volume_step) : 0.01;
  const min = Number(spec && spec.volume_min) > 0 ? Number(spec.volume_min) : step;
  const max = Number(spec && spec.volume_max) > 0 ? Number(spec.volume_max) : 0;
  return { step, min, max, dp: lotDp(step) };
}

/**
 * Put the broker's ladder onto the lot fields that are on screen.
 *
 * The specification can arrive after the field has been drawn, so this
 * is run again whenever the ticket repaints rather than only at render
 * time. The +/- buttons read step/min/max straight off the input, so
 * fixing the attributes fixes the steppers with them.
 */
function applyLotBounds(symbol) {
  const b = lotBounds(symbol);
  ["ct-vol", "st-vol"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.step = String(b.step);
    el.min = String(b.min);
    if (b.max > 0) el.max = String(b.max);
  });
  return b;
}

/**
 * A lot size written the way a trader writes it: 0.01, 0.10, 1.00.
 *
 * The step is optional and every caller that knows the instrument
 * should pass it - without one the lot is written to two decimals,
 * which is right on almost every book and wrong on the ones that trade
 * finer than that.
 */
function fmtLot(v, step) {
  return fmtNum(Number(v) || 0, step === undefined ? 2 : lotDp(step));
}

/**
 * The cap, restated at the lot actually in use.
 *
 * This is the half of the rule that is easy to get wrong from the
 * input alone. The cap buys a stop *distance*, and that distance does
 * not change with the lot - what changes is what it costs. So a desk
 * on 0.10 lots with a 10 cap is risking 100, at the same number of
 * points, and nothing on the card said so.
 */
/**
 * The money state as it stands right now: what the engine last said,
 * with whatever is currently typed in the cap field on top.
 *
 * One function because there are three callers - the first render, the
 * cap field and the lot field - and when they each built this object
 * themselves they disagreed. The lot field's copy was missing
 * `currency` and `priced`, so typing a lot silently downgraded the
 * line to the short unpriced wording and swapped the broker's "USD"
 * for the generic fallback.
 */
function liveMoney(saved) {
  const picked = document.querySelector("#money-scope-tabs button.on");
  const mode = document.querySelector("#money-mode-tabs button.on");
  const base = {
    ...((S.snap && S.snap.strategy && S.snap.strategy.money) || {}),
    ...(saved || {}),
  };
  if (mode && mode.dataset.mmode === "auto") {
    // Preview the automatic cap from the field being typed in, through
    // the shared rule, so the sentence under the box answers "what
    // would this do" before anything is saved.
    const pct = Number($("st-money-pct")?.value || 0);
    const equity = Number(base.equity || 0);
    const { pct: live, cap } = autoRiskCap(equity, pct, base);
    return {
      ...base,
      mode: "auto",
      scope: "trade",
      risk_pct: pct,
      risk_pct_effective: live,
      // With no equity reported the rule has nothing to size against,
      // and the engine holds the last cap it computed rather than
      // dropping to zero. The preview says the same thing.
      max_loss_per_lot: equity > 0 ? cap : Number(base.max_loss_per_lot || 0),
    };
  }
  return {
    ...base,
    mode: "fixed",
    max_loss_per_lot: Number($("st-money-cap")?.value || 0),
    // The scope the trader is looking at, not the one last saved: the
    // preview exists to answer "what would this do", and the two differ
    // for exactly as long as it takes to press Save.
    ...(picked ? { scope: picked.dataset.scope } : {}),
  };
}

function moneyAtLot(money) {
  money = money || {};
  const cap = Number(money.max_loss_per_lot || 0);
  if (!(cap > 0)) return "";
  const ref = moneyRefLot(money);
  const lot = Number($("st-vol")?.value || deskLot() || 0);
  if (!(lot > 0)) return "";
  // Per trade the answer is the cap, flat. Showing cap x lot/ref here
  // while the engine caps per trade is how a preview becomes a lie.
  const at = moneyScope(money) === "lot" ? cap * (lot / ref) : cap;
  /* Written to the broker's own lot precision: on a book that trades
     in 0.001 lots, a 0.005 size printed to two decimals reads as
     "0.01" - twice the size actually being sent. */
  const common = {
    lot: fmtLot(lot, lotBounds(money.symbol).step),
    money: fmtMoney(at, money.currency),
  };
  if (!money.priced || money.max_stop_points == null) {
    return I18N.t("money.at_lot_unpriced", common);
  }
  return I18N.t("money.at_lot", {
    ...common,
    points: money.max_stop_points,
    s: money.symbol || "",
  });
}

function moneyReach(money) {
  money = money || {};
  if (!Number(money.max_loss_per_lot)) return I18N.t("money.off");
  if (!money.priced) return I18N.t("money.unpriced");
  return I18N.t("money.reach", {
    s: money.symbol || "",
    p: money.max_stop_points == null ? "—" : money.max_stop_points,
    d: money.max_stop_distance == null ? "—" : money.max_stop_distance,
  });
}

/**
 * The desk clock.
 *
 * In System rather than in prop risk, because which hours a prop firm
 * allows is their rule and what time it is where you sit is not. Asking
 * the same question once per profile is how the answers start
 * disagreeing with each other.
 *
 * "Broker time" is the default and is not a question at all: MetaTrader
 * stamps every tick with its server's clock, so the offset is worked
 * out rather than asked for. It is the right default because prop
 * trading hours are quoted in broker time by the firms themselves.
 */
/**
 * The MetaTrader side of the install: which experts AURION ships, which
 * version each attached chart is actually running, and how to install them.
 *
 * AURION can update itself. The two .mq5 files inside MetaTrader cannot:
 * only the person at the terminal can recompile and re-attach them. So an
 * update used to leave the desk talking a newer protocol to an older
 * expert, silently, with everything still showing "connected". The card
 * puts both numbers side by side and says plainly when they differ.
 */
/**
 * "1.24" against "1.23", the engine's rule, written again here.
 *
 * The engine decides this in aurion/mt5/experts.py and sends the verdict
 * down with the snapshot. The snapshot arrives every ten seconds; the
 * agents list arrives the instant a chart appears or goes away. Taking
 * the expert off a MetaTrader chart and putting it back should show on
 * this card while the trader is still looking at it - reported as "it
 * does not update at the moment I remove it, I have to refresh" - so
 * the desk has to be able to reach the same verdict on its own.
 *
 * Kept deliberately identical to experts.compare, including the two
 * rules that are easy to get wrong: an unreadable number sorts before
 * everything, and "no version reported" is "unknown", never "old".
 */
function eaVersionState(running, shipped) {
  const parse = (v) => {
    const out = [];
    for (const chunk of String(v || "").trim().replace(/^v/i, "").split(".")) {
      const digits = chunk.replace(/\D/g, "");
      if (!digits) break;
      out.push(parseInt(digits, 10));
    }
    return out.length ? out : [0];
  };
  if (!String(shipped || "").trim()) return "unknown";
  if (!String(running || "").trim()) return "unknown";
  const a = parse(running);
  const b = parse(shipped);
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i] === undefined ? 0 : a[i];
    const y = b[i] === undefined ? 0 : b[i];
    if (x !== y) return x < y ? "old" : "newer";
  }
  return "ok";
}

/** The chart rows for the expert card, from the agents the desk holds now. */
function eaChartsNow() {
  const shipped = String(((S.snap && S.snap.experts) || {}).version || "");
  return (allAgents() || [])
    .filter((a) => a && String(a.status || "online").toLowerCase() !== "offline")
    .map((a) => {
      /* The version the engine remembers for this chart, not only the
         one this particular message happened to carry. */
      const running = String(a.version || "");
      return {
        chart_id: String(a.chart_id || ""),
        symbol: String(a.symbol || ""),
        timeframe: String(a.timeframe || ""),
        ea_name: String(a.ea_name || "AurionBridge"),
        version: running,
        state: eaVersionState(running, shipped),
        tester: isTesterAgent(a),
      };
    });
}

/**
 * Repaint the expert card in place, now, from the live agents list.
 *
 * Attaching or removing AurionBridge in MetaTrader reaches the desk in
 * under a second - the expert says hello, or says bye on the way out,
 * and the engine pushes a new agents list. Everything on this card was
 * nevertheless read from the ten-second snapshot, so the one screen a
 * trader stares at while plugging the expert in was the last to know.
 */
function patchExpertsCard() {
  const host = document.getElementById("ea-card");
  if (!host) return;
  S.snap = S.snap || {};
  const ea = { ...(S.snap.experts || {}) };
  ea.charts = eaChartsNow();
  ea.stale = ea.charts.filter((c) => c.state === "old");
  S.snap.experts = ea;
  const slot = document.createElement("div");
  slot.innerHTML = expertsCardHtml();
  const fresh = slot.firstElementChild;
  if (!fresh) return;
  host.replaceWith(fresh);
  bindExpertsCard();
}

function expertsCardHtml() {
  const ea = (S.snap && S.snap.experts) || {};
  const ships = Array.isArray(ea.shipped) ? ea.shipped : [];
  const charts = Array.isArray(ea.charts) ? ea.charts : [];
  const stale = Array.isArray(ea.stale) ? ea.stale : [];
  const shipped = String(ea.version || "—");

  const warn = stale.length ? `<div class="ea-warn" id="ea-warn">
      <b>${I18N.t("ea.outdated_title")}</b>
      <p>${I18N.t("ea.outdated_body", { shipped: esc(shipped) })}</p>
      <ul>${stale.map((c) => `<li><span class="mono">${esc(c.symbol || "—")} ${esc(c.timeframe || "")}</span>
        — ${I18N.t("ea.running", { v: esc(c.version || "?") })}</li>`).join("")}</ul>
    </div>` : "";

  const rows = ships.map((x) => {
    const file = String(x.file || "");
    const bad = !x.available;
    return `<div class="ea-row${bad ? " is-missing" : ""}">
      <div class="ea-row-main">
        <b class="mono ea-row-file">${esc(file)}</b>
        <span class="pill ${x.required ? "" : "ghost"}">${I18N.t(x.required ? "ea.required" : "ea.optional")}</span>
        <p class="sub">${I18N.t("ea." + String(x.id || "bridge") + "_about")}</p>
      </div>
      <div class="ea-row-end">
        <b class="mono">v${esc(x.version || "—")}</b>
        <button type="button" class="btn tiny ghost" data-ea-save="${esc(String(x.id || ""))}"
          ${bad ? "disabled" : ""}>${I18N.t("ea.save_file")}</button>
      </div>
    </div>`;
  }).join("");

  const chartRows = charts.length
    ? charts.map((c) => {
        const cls = c.state === "ok" ? "ok" : c.state === "newer" ? "" : "no";
        const word = I18N.t("ea.state_" + (c.state === "ok" ? "ok" : c.state === "newer" ? "newer" : c.state === "unknown" ? "unknown" : "old"));
        return `<div class="ea-chart">
          <span class="mono">${esc(c.symbol || "—")} ${esc(c.timeframe || "")}</span>
          <span class="sub">${esc(c.ea_name || "AurionBridge")}${c.tester ? " · " + I18N.t("ea.tester") : ""}</span>
          <b class="mono">v${esc(c.version || "?")}</b>
          <span class="pill ${cls}">${word}</span>
        </div>`;
      }).join("")
    : `<p class="sub">${I18N.t("ea.no_charts")}</p>`;

  // If the installer already copied the files next to MetaTrader, say so:
  // it turns "go and find the folder" into "press F7".
  const inst = (ea.installed && ea.installed.folders && ea.installed.folders.length) ? ea.installed : null;
  const copied = inst ? `<p class="sub ea-copied">${I18N.t("ea.copied", {
    n: inst.folders.length,
    v: esc(String(inst.version || "")),
    at: esc(String(inst.at || "").replace("T", " ").slice(0, 16)),
  })}</p>` : "";

  const steps = [1, 2, 3, 4, 5, 6].map((n) => `<li>${I18N.t("ea.step" + n, {
    folder: esc(String(ea.folder || "MQL5/Experts/Aurion")),
    port: esc(String(ea.http_port_hint || 18765)),
    v: esc(shipped),
  })}</li>`).join("");

  return `<div class="card" id="ea-card">
      <h3>${I18N.t("ea.title")}</h3>
      <p class="sub">${I18N.t("ea.help", { v: esc(shipped) })}</p>
      ${warn}
      <div class="ea-list">${rows || `<p class="sub">${I18N.t("ea.none_shipped")}</p>`}</div>
      ${copied}
      <h4 class="ea-sub">${I18N.t("ea.attached")}</h4>
      <div class="ea-charts">${chartRows}</div>
      <details class="ea-guide">
        <summary>${I18N.t("ea.guide_title")}</summary>
        <ol>${steps}</ol>
        <p class="sub">${I18N.t("ea.guide_note")}</p>
      </details>
      <p class="sub ea-upd-note" id="ea-upd-note" hidden></p>
    </div>`;
}

function timezoneCardHtml() {
  const sys = S.snap?.strategy?.system || {};
  const current = String(sys.timezone || "UTC");
  const choices = Array.isArray(sys.choices) && sys.choices.length
    ? sys.choices
    : [{ group: "", id: "UTC", city: "UTC", offset: "+00:00" }];

  // The engine sends objects now: a city, the offset in force today and
  // the region to group under. A raw "Asia/Tehran" is a database key;
  // "Tehran (+03:30)" is where somebody lives.
  const label = (z) => {
    if (z.id === "broker") {
      return z.offset ? `${I18N.t("sys.tz_broker")} ${z.offset}` : I18N.t("sys.tz_broker");
    }
    if (z.id === "local") return I18N.t("sys.tz_local");
    return z.offset ? `${z.city} (${z.offset})` : z.city;
  };

  const groups = [];
  for (const z of choices) {
    const key = z.group || "";
    let bucket = groups.find((g) => g.key === key);
    if (!bucket) { bucket = { key, items: [] }; groups.push(bucket); }
    bucket.items.push(z);
  }

  const options = groups.map((g) => {
    const opts = g.items.map((z) =>
      `<option value="${esc(z.id)}"${z.id === current ? " selected" : ""}>${esc(label(z))}</option>`
    ).join("");
    return g.key ? `<optgroup label="${esc(g.key)}">${opts}</optgroup>` : opts;
  }).join("");

  const known = sys.broker_offset_minutes;
  const detail = current === "broker" && known === null
    ? I18N.t("sys.tz_broker_waiting")
    : I18N.t("sys.tz_now", { z: esc(sys.label || current) });

  return `<div class="card">
      <h3>${I18N.t("sys.tz_title")}</h3>
      <p class="sub">${I18N.t("sys.tz_help")}</p>
      <div class="field" style="margin-top:10px">
        <span>${I18N.t("sys.tz_title")}</span>
        <select id="sys-tz" class="ctrl" aria-label="${esc(I18N.t("host.timezone"))}"
                aria-describedby="sys-tz-now">${options}</select>
      </div>
      <p class="sub" id="sys-tz-now">${detail}</p>
    </div>`;
}

function profileLabel(id) {
  const key = "risk.preset_" + id;
  return I18N.has(key) ? I18N.t(key) : id;
}
function profileAbout(pr) {
  const about = (pr && pr.about) || {};
  return about[I18N.lang] || about.en || "";
}
function propLocked(pr) {
  return Boolean(pr && (pr.locked === true || (pr.id && pr.id !== "custom")));
}

/**
 * How much of the prop account's rope is left.
 *
 * Rebuilt. This was a switch, a one-word verdict, two bare percentages
 * and a single unlabelled bar. The bar tracked drawdown against its
 * limit, but nothing said so -- and the daily loss, which is the rule
 * that actually stops most accounts, had no bar at all. A figure like
 * "-1.4%" means nothing without the limit it is counting towards.
 *
 * Both rules get a meter against their own limit, so the question a
 * prop trader opens this page to answer -- how close am I -- is the
 * thing the page answers.
 */
function propMeter(labelKey, used, limit, idUsed) {
  const lim = Math.abs(Number(limit) || 0);
  const amt = Math.abs(Number(used) || 0);
  /* With no limit configured there is nothing to be a fraction of, so
     the figure is shown on its own rather than against an invented
     denominator. */
  const pct = lim > 0 ? Math.min(100, (amt / lim) * 100) : 0;
  const near = lim > 0 && pct >= 75;
  const over = lim > 0 && pct >= 100;
  return `<div class="pr-meter${over ? " is-over" : near ? " is-near" : ""}">
      <div class="pr-meter-head">
        <span>${I18N.t(labelKey)}</span>
        <b class="mono" id="${idUsed}">${fmt(used)}%</b>
      </div>
      <div class="pr-meter-bar" role="img"
           aria-label="${esc(I18N.t(labelKey))} ${fmt(amt)}% / ${fmt(lim)}%">
        <i style="--w:${pct}%"></i>
      </div>
      <p class="pr-meter-foot sub">${lim > 0
        ? I18N.t("risk.of_limit", { n: fmt(lim) + "%" })
        : I18N.t("risk.no_limit")}</p>
    </div>`;
}

/** Move one meter: the figure, its colour, and the bar under it. */
function paintPropMeter(id, used, limit) {
  const el = $(id);
  if (!el) return;
  el.textContent = fmt(used) + "%";
  el.className = "mono " + clsPnl(used);
  const box = el.closest(".pr-meter");
  if (!box) return;
  const lim = Math.abs(Number(limit) || 0);
  const amt = Math.abs(Number(used) || 0);
  const pct = lim > 0 ? Math.min(100, (amt / lim) * 100) : 0;
  const fill = box.querySelector(".pr-meter-bar > i");
  if (fill) fill.style.setProperty("--w", pct + "%");
  box.classList.toggle("is-near", lim > 0 && pct >= 75 && pct < 100);
  box.classList.toggle("is-over", lim > 0 && pct >= 100);
}

/**
 * The broker connection, said in full.
 *
 * The desk used to answer "is MetaTrader connected" with one green dot,
 * which is true of two completely different arrangements and useful for
 * neither. A trader looking at a dead chart could not tell whether the
 * terminal was logged out or the expert had never been attached, and a
 * trader whose signals quietly never became orders had nowhere to find
 * out that the password they saved was the investor one.
 *
 * So: which route, which account, on which server, and - the question
 * the green dot was standing in for - whether an order sent down this
 * link would actually be accepted.
 */
function brokerLinkHtml() {
  const link = (S.snap && S.snap.mt5 && S.snap.mt5.link) || {};
  const route = link.route || "none";
  const routeLabel = I18N.t(
    route === "direct" ? "settings.link_direct"
      : route === "expert" ? "settings.link_expert"
        : "settings.link_none");
  const canTrade = Boolean(link.can_trade);
  /* The reason is named by the engine, not guessed here: only the
     engine can tell an investor password from a terminal with
     AutoTrading switched off, and a desk that guesses sends the trader
     to change the wrong thing. */
  const why = canTrade
    ? I18N.t("settings.link_can_trade")
    : I18N.t("settings.link_" + (link.reason === "read_only" ? "read_only"
      : link.reason === "tester_only" ? "tester_only" : "offline"));

  const row = (label, value) => (value
    ? `<div class="kv"><span>${esc(label)}</span><b class="mono">${esc(value)}</b></div>`
    : "");
  const facts = [
    row(I18N.t("settings.link_account"), link.login ? String(link.login) : ""),
    row(I18N.t("settings.link_server"), link.server || ""),
    row(I18N.t("settings.link_company"), link.company || ""),
    row(I18N.t("settings.link_leverage"), link.leverage ? "1:" + link.leverage : ""),
  ].join("");

  /* Said only where it is true. On Windows the package is there and the
     note is noise; on anything else the direct-login fields below are a
     dead end, and saying nothing leaves the trader filling them in. */
  const noPackage = link.native_package === false
    ? `<p class="sub">${esc(I18N.t("settings.link_no_package"))}</p>` : "";

  return `<div class="card broker-link" data-route="${esc(route)}">
    <h3>${esc(I18N.t("settings.link_title"))}</h3>
    <div class="kv"><span>${esc(I18N.t("settings.link_route"))}</span>
      <b><span class="st-chip" data-state="${route === "none" ? "down" : "live"}">${esc(routeLabel)}</span></b></div>
    ${facts}
    <div class="kv"><span>${esc(I18N.t("settings.link_trading"))}</span>
      <b><span class="st-chip" id="link-trade" data-state="${canTrade ? "live" : "down"}">${esc(I18N.t(canTrade ? "exec.auto_on" : "status.mt5_down"))}</span></b></div>
    <p class="sub" id="link-why">${esc(why)}</p>
    ${noPackage}
  </div>`;
}

function propStatusHtml() {
  const p = S.snap?.prop || {};
  const pr = p.profile || {};
  const on = p.enabled !== false;
  return `<section class="card pr-status">
      <div class="auto-banner pr-switch">
        <div>
          <h3>${I18N.t("risk.prop_switch")}</h3>
          <p class="sub" id="prop-enable-sub">${on ? I18N.t("risk.prop_on") : I18N.t("risk.prop_off")}</p>
        </div>
        ${switchHtml({ id: "prop-enable", on, label: I18N.t("risk.prop_switch"), attrs: "data-prop-enable" })}
      </div>

      <p class="pr-state ${!on ? "is-off" : p.locked ? "is-locked" : "is-ok"}" id="risk-state">${
        !on ? I18N.t("risk.prop_off") : (p.locked ? I18N.t("status.safe_mode") : I18N.t("status.prop_ok"))
      }</p>
      <p class="sub" id="risk-lock">${p.lock_reason || ""}</p>

      <div class="pr-meters">
        ${propMeter("command.daily_pl", p.daily_pl_pct, pr.max_daily_loss_pct, "risk-dpl")}
        ${propMeter("command.drawdown", p.drawdown_pct, pr.max_drawdown_pct, "risk-dd")}
      </div>

      <div class="pr-acts">
        <button class="btn tiny danger" id="pr-lock" type="button"${on ? "" : " disabled"}>${I18N.t("risk.lock")}</button>
        <button class="btn tiny" id="pr-unlock" type="button"${on ? "" : " disabled"}>${I18N.t("risk.unlock")}</button>
      </div>
    </section>`;
}


/**
 * One numeric prop-rule field.
 *
 * Every number on this page needed a unit spelled out: "2" in a box labelled
 * "daily loss" could be two percent, two hundred dollars or two pips, and the
 * difference between those is an account. The unit is rendered inside the
 * field as a suffix rather than in the label, so it stays attached to the
 * value even when the label wraps.
 */
function propNum(id, labelKey, unitKey, value, opts) {
  opts = opts || {};
  const step = opts.step ? ` step="${opts.step}"` : "";
  const min = opts.min !== undefined ? ` min="${opts.min}"` : "";
  const max = opts.max !== undefined ? ` max="${opts.max}"` : "";
  const note = opts.zeroOff ? `<em class="unit-note">${I18N.t("risk.u_zero_off")}</em>` : "";
  // A long unit needs more room than a short one; the field declares which it
  // is instead of every field reserving space for the longest possible suffix.
  const wide = I18N.t(unitKey).length > 12 ? " wide-unit" : "";
  return `<label class="field num-field${wide}">
      <span>${I18N.t(labelKey)}${note}</span>
      <span class="num-wrap">
        <input id="${id}" type="number"${step}${min}${max} value="${value}" />
        <b class="num-unit">${I18N.t(unitKey)}</b>
      </span>
    </label>`;
}

/**
 * A prop trading hour, written in your clock and shown in the broker's.
 *
 * These used to be plain text boxes labelled "time", and the time they
 * meant was UTC with nothing saying so. A trader in Tehran typing 07:00
 * was setting 10:30 their own morning, which is how the conservative
 * profile came to look as though prop mode simply refused to trade.
 *
 * So the field is in the desk's chosen zone - the one in System
 * settings - and the line underneath says what that is for the broker,
 * because that is the clock the firm's rulebook is written in. The
 * conversion is arithmetic on an offset the engine publishes; doing it
 * with a second timezone implementation in the browser is how the two
 * end up disagreeing about the week the clocks change.
 */
function propTime(id, labelKey, value, placeholder) {
  const sys = S.snap?.strategy?.system || {};
  const zone = String(sys.label || sys.timezone || "UTC");

  // The desk's own picker, not the browser's.
  //
  // A free-text box let "7pm" and "07.00" through and gave a window
  // that never opened, with nothing saying why. A native time input
  // fixed that
  // and introduced two problems of its own: it is drawn by the browser
  // in the OS locale, so a Persian desk got an English widget, and in a
  // WebView2 host it is a different control again from the one in Edge.
  // AurionWhen draws hours and minutes in the product's own type, in
  // the desk's language, and can only produce a real time - the value
  // underneath is still "HH:MM" in an input of this id, so everything
  // that reads or saves this field is unchanged.
  return `<label class="field num-field">
      <span>${I18N.t(labelKey)} <b class="tz-tag">${esc(zone)}</b></span>
      <span class="num-wrap">
        ${AurionWhen.timeField({
          id, value: normalTime(value, placeholder), step: 5,
          label: I18N.t(labelKey),
        })}
      </span>
      <small class="sub prop-at-broker" data-for="${id}">${esc(brokerEcho(value))}</small>
    </label>`;
}

/** "7:5" and "07.00" both mean 07:00; the picker wants it spelled out. */
function normalTime(value, fallback) {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(String(value ?? ""));
  if (!m) return fallback || "00:00";
  const hh = Math.min(23, +m[1]);
  const mm = Math.min(59, +m[2]);
  return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
}

/** "07:00 here = 06:30 broker", or an empty string when it cannot be said. */
function brokerEcho(text) {
  const sys = S.snap?.strategy?.system || {};
  const mine = sys.offset_minutes;
  const broker = sys.broker_offset_minutes;

  if (mine === null || mine === undefined) return "";
  if (broker === null || broker === undefined) {
    // Honest rather than converted against a zero it has not earned.
    return I18N.t("risk.hours_broker_unknown");
  }

  const m = /^\s*(\d{1,2})\s*:\s*(\d{2})\s*$/.exec(String(text || ""));
  if (!m) return "";
  const hh = +m[1], mm = +m[2];
  if (hh > 23 || mm > 59) return "";

  // Same instant, read on the broker's clock.
  let at = hh * 60 + mm - mine + broker;
  at = ((at % 1440) + 1440) % 1440;
  const out = String(Math.floor(at / 60)).padStart(2, "0") + ":" + String(at % 60).padStart(2, "0");
  return I18N.t("risk.hours_broker", { t: out });
}

function propText(id, labelKey, unitKey, value, placeholder) {
  const wide = I18N.t(unitKey).length > 12 ? " wide-unit" : "";
  return `<label class="field num-field${wide}">
      <span>${I18N.t(labelKey)}</span>
      <span class="num-wrap">
        <input id="${id}" value="${esc(value)}"${placeholder ? ` placeholder="${placeholder}"` : ""} />
        <b class="num-unit">${I18N.t(unitKey)}</b>
      </span>
    </label>`;
}

/**
 * The prop rule-book.
 *
 * Rebuilt for both sizes. The rules were a flat wall of number boxes
 * in a fixed two-column grid: ten of them under "limits", nine under
 * "time", then the filters. Two columns is too few for a desktop --
 * short numeric fields left half the row empty -- and too many for a
 * phone, where the pair squeezed to about eight characters each.
 *
 * The grid auto-fits now, so the same markup is four across on a wide
 * screen and one on a phone, and each section is a card of its own so
 * the eye has somewhere to stop between twenty-odd settings.
 */
function propFormHtml() {
  const p = S.snap?.prop || {};
  const pr = p.profile || {};
  const locked = propLocked(pr);
  const dis = locked ? " disabled" : "";
  const ids = ["conservative", "ftmo_challenge", "fundingpips", "the5ers", "custom"];
  return `<section class="card pr-preset-card">
      <label class="field"><span>${I18N.t("risk.preset")}</span>
        <select class="ctrl" id="pr-preset">
          ${ids.map((id) => `<option value="${id}" ${pr.id === id ? "selected" : ""}>${esc(profileLabel(id))}</option>`).join("")}
        </select>
      </label>
      <input type="hidden" id="pr-id" value="${esc(pr.id || "custom")}" />
      <p class="sub" id="pr-about">${esc(profileAbout(pr))}</p>
      ${locked ? `<p class="sub prop-lock-note">${I18N.t("risk.preset_locked")}</p>` : ""}
    </section>

    <fieldset class="prop-fields${locked ? " is-locked" : ""}"${locked ? " disabled" : ""}>
      <section class="card pr-sec">
        <h4 class="set-h">${I18N.t("risk.sec_limits")}</h4>
        <div class="pr-grid">
          ${propNum("pr-dday", "risk.daily_loss", "risk.u_pct_balance", pr.max_daily_loss_pct || 2, { step: "0.1", min: 0 })}
          ${propNum("pr-mdd", "risk.max_dd", "risk.u_pct_balance", pr.max_drawdown_pct || 5, { step: "0.1", min: 0 })}
          ${propNum("pr-dtp", "risk.daily_profit", "risk.u_pct_balance", pr.max_daily_profit_pct || 0, { step: "0.1", min: 0, zeroOff: true })}
          ${propNum("pr-pt", "risk.profit_target", "risk.u_pct_balance", pr.profit_target_pct || 0, { step: "0.1", min: 0, zeroOff: true })}
          ${propNum("pr-lot", "risk.max_lot", "risk.u_lots", pr.max_lot || 0.5, { step: "0.01", min: 0 })}
          ${propNum("pr-lotsym", "risk.max_lot_symbol", "risk.u_lots", pr.max_lot_per_symbol || 0, { step: "0.01", min: 0, zeroOff: true })}
          ${propNum("pr-n", "risk.max_trades", "risk.u_trades", pr.max_open_trades || 2, { min: 0 })}
          ${propNum("pr-ps", "risk.per_symbol", "risk.u_positions", pr.max_positions_per_symbol || 1, { min: 0 })}
          ${propNum("pr-dayn", "risk.max_day_trades", "risk.u_per_day", pr.max_trades_per_day || 0, { min: 0, zeroOff: true })}
          ${propNum("pr-risk", "risk.risk_pct", "risk.u_pct_equity", pr.max_risk_per_trade_pct || 0.5, { step: "0.1", min: 0 })}
        </div>
      </section>

      <section class="card pr-sec">
        <h4 class="set-h">${I18N.t("risk.sec_time")}</h4>
        <div class="pr-grid">
          ${propNum("pr-holdmin", "risk.min_hold", "risk.u_minutes", pr.min_hold_minutes || 0, { step: "0.1", min: 0, zeroOff: true })}
          ${propNum("pr-maxhold", "risk.max_hold", "risk.u_hours", pr.max_hold_hours || 0, { step: "0.1", min: 0, zeroOff: true })}
          ${propNum("pr-gap", "risk.gap", "risk.u_minutes", pr.min_minutes_between_trades || 0, { min: 0, zeroOff: true })}
          ${propNum("pr-cl", "risk.consec", "risk.u_trades", pr.max_consecutive_losses || 0, { min: 0, zeroOff: true })}
          ${propTime("pr-hs", "risk.hours_start", (pr.trading_hours && pr.trading_hours.start) || "00:15", "00:15")}
          ${propTime("pr-he", "risk.hours_end", (pr.trading_hours && pr.trading_hours.end) || "23:45", "23:45")}
          ${propNum("pr-fri", "risk.friday", "risk.u_utc_hour", pr.friday_close_utc_hour || 21, { min: 0, max: 23 })}
          ${propNum("pr-nb", "risk.news_before", "risk.u_minutes", pr.news_blackout_before || 15, { min: 0 })}
          ${propNum("pr-na", "risk.news_after", "risk.u_minutes", pr.news_blackout_after || 15, { min: 0 })}
        </div>
      </section>

      <section class="card pr-sec">
        <h4 class="set-h">${I18N.t("risk.sec_filters")}</h4>
        <div class="field sym-field">
          <span>${I18N.t("risk.symbols")}</span>
          <div class="sym-pick" id="pr-syms-pick">
            <button type="button" class="sym-btn" id="pr-syms-btn" aria-haspopup="true" aria-expanded="false">
              <span class="sym-chips" id="pr-syms-label">${esc(I18N.t("risk.symbols_pick"))}</span>
              <span class="sym-caret" aria-hidden="true">
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
              </span>
            </button>
            <input type="hidden" id="pr-syms" value="${esc(pr.allowed_symbols || "")}" />
            <div class="sym-panel" id="pr-syms-panel" hidden>
              <!-- The search shell sits directly in the panel. It used to be
                   wrapped in a .sym-head div whose only rule lived in
                   skins.css, so the gap under the search box existed when a
                   skin was on and vanished when it was off. The panel spaces
                   its own children now, the way every other card does. -->
              <span class="dsk-search sm">${icon("search")}
                <input id="pr-syms-q" type="search" class="dsk-search-i"
                       aria-label="${esc(I18N.t("risk.symbols_search"))}"
                       placeholder="${esc(I18N.t("risk.symbols_search"))}" />
              </span>
              <div class="sym-acts">
                <button type="button" class="btn tiny ghost" id="pr-syms-all">${esc(I18N.t("risk.symbols_all"))}</button>
                <button type="button" class="btn tiny ghost" id="pr-syms-none">${esc(I18N.t("risk.symbols_none"))}</button>
              </div>
              <div class="sym-list" id="pr-syms-list" role="listbox" aria-multiselectable="true"></div>
              <div class="sym-foot" id="pr-syms-foot"></div>
            </div>
          </div>
          <p class="sub">${I18N.t("risk.symbols_none_sel")}</p>
        </div>

        <label class="field"><span>${I18N.t("risk.violation")}</span>
          <select class="ctrl" id="pr-vio">
            <option value="lock" ${pr.on_violation === "lock" ? "selected" : ""}>lock</option>
            <option value="flatten_and_lock" ${pr.on_violation !== "lock" ? "selected" : ""}>flatten_and_lock</option>
          </select>
        </label>

        <!-- Switches, not a row of loose checkboxes. Each one is a rule
             with a consequence, and a bare checkbox beside a label gave
             no clue which of them were on at a glance. -->
        <div class="pr-checks">
          <label class="pr-check"><input type="checkbox" id="pr-news" ${pr.news_filter ? "checked" : ""}/><span>${I18N.t("risk.news")}</span></label>
          <label class="pr-check"><input type="checkbox" id="pr-we" ${pr.allow_weekend ? "checked" : ""}/><span>${I18N.t("risk.weekend")}</span></label>
          <label class="pr-check"><input type="checkbox" id="pr-hold" ${pr.allow_hold_over_weekend ? "checked" : ""}/><span>${I18N.t("risk.hold_weekend")}</span></label>
          <label class="pr-check"><input type="checkbox" id="pr-hedge" ${pr.hedging_allowed !== false ? "checked" : ""}${dis}/><span>${I18N.t("risk.hedge")}</span></label>
          <!-- The count limits are a switch of their own now.
               Reported: arming a prop profile cut the number of trades
               the robot took. Five of the rules above count tickets
               rather than money - open trades, per symbol, per day, the
               gap, the losing streak - and no funded-account rulebook
               contains any of them. They are house style, so they are
               opt-in, and the firm-shaped presets ship with them off.
               The boxes stay visible and keep their numbers; this says
               whether those numbers are being enforced. -->
          <label class="pr-check"><input type="checkbox" id="pr-throttle" ${pr.throttle_entries ? "checked" : ""}${dis}/><span>${I18N.t("risk.throttle")}</span></label>
        </div>
        <p class="sub pr-throttle-note">${I18N.t(pr.throttle_entries ? "risk.throttle_on" : "risk.throttle_off")}</p>
      </section>
    </fieldset>
    ${locked ? "" : `<p class="sub pr-live-note" id="pr-live-note">${I18N.t("risk.live_note")}</p>`}`;
}


/**
 * The prop guide, rendered under the prop form.
 *
 * Help that lives in another document is help nobody reads at the moment
 * they need it, which is while looking at the box. Each entry is tied to
 * a control by id, and tests/prop-guide.test.js refuses a control without
 * one — so a new setting cannot ship undocumented.
 */
function propGuideHtml() {
  const G = (typeof PROP_GUIDE !== "undefined") ? PROP_GUIDE : null;
  if (!G) return "";
  const lang = I18N.lang || "en";
  const sections = G.SECTIONS.map((sec, i) => `
      <details class="pg-sec" data-pg-sec="${esc(sec.id)}"${i === 0 ? " open" : ""}>
        <summary>${esc(G.pick(sec.title, lang))}</summary>
        <p class="sub pg-lede">${G.pick(sec.lede, lang)}</p>
        ${sec.rows.map((row) => `
          <div class="pg-row" data-pg-row="${esc(row.id)}"
               data-pg-find="${esc((G.pick(row.label, lang) + " " + G.pick(row, lang)).toLowerCase())}">
            <b class="pg-k">${esc(G.pick(row.label, lang))}</b>
            <p class="pg-v">${G.pick(row, lang)}</p>
          </div>`).join("")}
      </details>`).join("");
  return `<div class="card prop-guide" id="prop-guide">
      <h3>${I18N.t("risk.guide_title")}</h3>
      <p class="sub">${I18N.t("risk.guide_lede")}</p>
      <div class="field"><label for="prop-guide-q">${I18N.t("risk.guide_search")}</label>
        <span class="dsk-search">${icon("search")}
          <input id="prop-guide-q" type="search" class="dsk-search-i" placeholder="${esc(I18N.t("risk.guide_search_ph"))}" />
        </span>
      </div>
      <p class="sub" id="prop-guide-empty" hidden>${I18N.t("risk.guide_empty")}</p>
      ${sections}
    </div>`;
}

/** Filter the guide as the box is typed in; empty query restores it. */
function bindPropGuide() {
  const q = document.getElementById("prop-guide-q");
  if (!q || q.dataset.bound) return;
  q.dataset.bound = "1";
  const empty = document.getElementById("prop-guide-empty");
  q.addEventListener("input", () => {
    const want = q.value.trim().toLowerCase();
    let hits = 0;
    document.querySelectorAll("#prop-guide .pg-sec").forEach((sec) => {
      let shown = 0;
      sec.querySelectorAll(".pg-row").forEach((row) => {
        const ok = !want || (row.dataset.pgFind || "").includes(want);
        row.hidden = !ok;
        if (ok) shown++;
      });
      sec.hidden = shown === 0;
      if (want && shown) sec.open = true;
      hits += shown;
    });
    if (empty) empty.hidden = hits !== 0;
  });
}

/* The robot's own account of itself: this symbol, this strategy, why it is
   not trading, when it will, and the lines it prints when it does. All of
   it existed already - in the gate's reason codes, the strategy's refusal,
   the AI read and the journal - but scattered across four screens, which
   left the trader to join them up. A robot doing nothing and a robot that
   is broken look identical until something says which one this is. */
/* Which sound marks which event. Three separate choices rather than one
   on/off switch, because "the robot just opened a trade" and "that trade
   closed down" are not the same news and a trader learns the difference
   by ear long before they look at the screen. Status changes are not
   listed here: they are silent by design. */
function notifySoundCardHtml() {
  const p = notifyPrefs();
  const muted = !(p.volume > 0);

  /* One row per event, not a column of identical dropdowns.
     The old panel was three <label><select> pairs stacked in a card, and the
     only way to tell which row was which was to read the text beside it. A
     row now carries the mark it is about - the same arrow the trade cards
     use for a buy, the same green and red as a closed trade - so the setting
     looks like the thing it controls. */
  const row = (key, tone, mark, label, hint) => {
    const value = p[key] || "none";
    const off = value === "none";
    return `<div class="snd-row${off ? " is-off" : ""}" data-sndrow="${key}">
      <span class="snd-mark t-${tone}" aria-hidden="true">${mark}</span>
      <span class="snd-text">
        <b>${esc(label)}</b>
        ${hint ? `<small>${esc(hint)}</small>` : ""}
      </span>
      <select class="ctrl snd-pick" data-snd="${key}" aria-label="${esc(label)}">${
        SOUND_NAMES.map((n) =>
          `<option value="${n}"${value === n ? " selected" : ""}>${esc(I18N.t("notify.snd_" + n))}</option>`
        ).join("")}</select>
      <button type="button" class="icon-btn snd-play" data-sndtest="${key}"
              title="${esc(I18N.t("notify.preview"))}"
              aria-label="${esc(I18N.t("notify.preview"))}"${off || muted ? " disabled" : ""}>${icon("play")}</button>
    </div>`;
  };

  return `<div class="snd-wrap" id="notify-card">
    <p class="sub snd-lead">${esc(I18N.t("notify.lead"))}</p>

    <div class="card snd-card">
      <div class="snd-head">
        <h3>${esc(I18N.t("notify.master_title"))}</h3>
        <span class="snd-vol-read" id="snd-vol-read">${muted ? esc(I18N.t("notify.muted")) : Math.round(p.volume * 100) + "%"}</span>
      </div>
      <p class="sub">${esc(I18N.t("notify.master_hint"))}</p>
      <div class="snd-vol">
        <button type="button" class="icon-btn snd-mute" id="snd-mute"
                aria-label="${esc(I18N.t("notify.muted"))}" aria-pressed="${muted}">${muted ? icon("volumeOff") : icon("volume")}</button>
        <input id="snd-vol" type="range" min="0" max="100" step="5" value="${Math.round(p.volume * 100)}"
               aria-label="${esc(I18N.t("notify.master_title"))}" />
      </div>
    </div>

    <div class="card snd-card">
      <div class="snd-head"><h3>${esc(I18N.t("notify.events_title"))}</h3></div>
      <p class="sub">${esc(I18N.t("notify.events_hint"))}</p>
      <div class="snd-rows">
        ${row("entry", "entry", icon("chart"), I18N.t("notify.entry"), I18N.t("notify.entry_hint"))}
        ${row("profit", "up", icon("check"), I18N.t("notify.exit_profit"), "")}
        ${row("loss", "down", icon("close"), I18N.t("notify.exit_loss"), "")}
        ${row("notice", "notice", icon("info"), I18N.t("notify.notice"), I18N.t("notify.notice_hint"))}
      </div>
      <p class="sub snd-note">${esc(I18N.t("notify.custom_note"))}</p>
    </div>

    <div class="card snd-card">
      <div class="snd-head"><h3>${esc(I18N.t("notify.delivery_title"))}</h3></div>
      <div class="snd-deliver">
        <div class="snd-text">
          <b>${esc(I18N.t("notify.windows"))}</b>
          <small>${esc(I18N.t("notify.windows_hint"))}</small>
        </div>
        ${switchHtml({ id: "sw-wintoast", on: p.windows, label: I18N.t("notify.windows") })}
      </div>
    </div>
  </div>`;
}

function bindNotifySounds(root) {
  const scope = root || document;

  /* The panel has three states that have to agree with each other: the
     master volume, whether a row is set to Silent, and whether its preview
     button can do anything. Keeping that in one place means a row cannot
     end up offering a preview that plays nothing. */
  const refresh = () => {
    const p = notifyPrefs();
    const muted = !(p.volume > 0);

    const read = scope.querySelector("#snd-vol-read");
    if (read) read.textContent = muted ? I18N.t("notify.muted") : Math.round(p.volume * 100) + "%";

    const mute = scope.querySelector("#snd-mute");
    if (mute) {
      mute.setAttribute("aria-pressed", String(muted));
      mute.innerHTML = muted ? icon("volumeOff") : icon("volume");
    }

    scope.querySelectorAll("[data-sndrow]").forEach((rowEl) => {
      const key = rowEl.dataset.sndrow;
      const off = (p[key] || "none") === "none";
      rowEl.classList.toggle("is-off", off);
      const play = rowEl.querySelector("[data-sndtest]");
      if (play) play.disabled = off || muted;
    });
  };

  scope.querySelectorAll("[data-snd]").forEach((sel) => {
    sel.onchange = () => {
      const slot = sel.dataset.snd;
      saveNotifyPrefs({ [slot]: sel.value });
      refresh();
      // Heard immediately: picking a sound from a list of names means
      // nothing until it makes a noise.
      playSound(sel.value, undefined, slot);
    };
  });

  scope.querySelectorAll("[data-sndtest]").forEach((btn) => {
    const slot = btn.dataset.sndtest;
    btn.onclick = () => playSound(notifyPrefs()[slot], undefined, slot);
  });

  const vol = scope.querySelector("#snd-vol");
  if (vol) {
    vol.oninput = () => { saveNotifyPrefs({ volume: Number(vol.value) / 100 }); refresh(); };
    vol.onchange = () => playSound(notifyPrefs().entry);
  }

  /* Mute remembers the level it muted from, so unmuting returns to where the
     trader had it rather than to an arbitrary default. */
  const mute = scope.querySelector("#snd-mute");
  if (mute) {
    mute.onclick = () => {
      const p = notifyPrefs();
      const now = p.volume > 0;
      const next = now ? 0 : (Number(mute.dataset.last) || 0.6);
      if (now) mute.dataset.last = String(p.volume);
      saveNotifyPrefs({ volume: next });
      if (vol) vol.value = String(Math.round(next * 100));
      refresh();
    };
  }

  const win = scope.querySelector("#sw-wintoast");
  if (win) {
    win.onclick = () => {
      const next = !notifyPrefs().windows;
      saveNotifyPrefs({ windows: next });
      win.classList.toggle("on", next);
      win.setAttribute("aria-pressed", String(next));
    };
  }

  refresh();
}

/**
 * Why the robot is or is not about to trade.
 *
 * Rebuilt. This was a single card carrying a verdict, two columns of
 * prose, a confidence figure written "45% / 60%" and a forty-line
 * console, all inline-styled. The verdict is the headline and it was
 * the same size as everything around it; the confidence -- the number
 * that decides whether anything happens -- was two figures in a pill
 * with no sense of how far apart they were.
 *
 * Now the verdict leads, the confidence is a bar against its threshold
 * so the gap is visible rather than arithmetic, and the reasons sit
 * directly under the verdict they explain.
 */
/**
 * The analysis for the chart the direction slider is currently on.
 *
 * The engine sends one analysis per watched symbol under by_symbol,
 * alongside the active symbol's own. The Intelligence page puts the
 * slider above this card, so pressing the arrow has to move both --
 * otherwise the page shows one symbol's direction over another
 * symbol's reasoning, which is worse than showing nothing.
 *
 * Falls back to the active-symbol analysis whenever the map is absent
 * (an older engine) or does not carry the slide's symbol.
 */
function currentAnalysis() {
  const a = S.snap?.analysis;
  if (!a) return null;
  const by = a.by_symbol;
  if (!by || typeof by !== "object") return a;
  const slides = aiSlides();
  const idx = (S.aiSlide | 0) >= slides.length ? 0 : (S.aiSlide | 0);
  const sym = String((slides[idx] && slides[idx].symbol) || "");
  return (sym && by[sym]) || a;
}

/* ── the kill switch, stated on the page it invalidates ──────────────
 *
 * Asked for: opening the intelligence page while the kill switch is
 * armed should say so in the middle of the screen, with a way to turn
 * it off from there.
 *
 * The page is REPLACED rather than dimmed behind a scrim. Two reasons,
 * one of them geometry: an overlay centred over a page that is two
 * thousand pixels tall centres itself a thousand pixels down, which is
 * off screen - "in the middle" is only true if there is nothing
 * underneath it. The other is honesty. Every number on this page is a
 * reason to trade, and while the kill switch is armed none of them can
 * become one. Showing the analysis greyed out invites reading it as if
 * it still counted.
 *
 * "Show it anyway" is there so nobody is trapped: a trader who has
 * deliberately armed the switch and wants to watch the robot think is
 * entitled to. The intent is remembered only while the switch stays
 * armed - re-arming it brings the notice back, because that is a new
 * decision.
 */
function aiKillBlocked() {
  if (!S.snap || !S.snap.kill_switch) {
    S._aiKillSeen = false;
    return false;
  }
  return !S._aiKillSeen;
}

/* The notice has to appear the moment the switch is armed, not the next
 * time the page happens to be rebuilt.
 *
 * Reported exactly that way: the switch was pressed while the AI
 * section was open, nothing changed, and the notice only showed up
 * after navigating somewhere else and back. The reason is that nothing
 * on this desk rebuilds a mounted view when a FLAG changes - the header
 * button posts and calls refresh(false), the socket's status frame
 * updates S.snap and calls scheduleSync(), and both of those repaint
 * values inside the page they are already looking at. The kill switch
 * does not change a value on the intelligence page; it changes which
 * page there is.
 *
 * So every path that can move the switch funnels through here, and
 * here is the only place that knows the page has to be rebuilt. Called
 * with the state after the change, from the snapshot poll, the live
 * socket and the header button alike - it compares against the last
 * value it saw, so calling it with no change costs nothing and calling
 * it from three places cannot rebuild the page three times.
 */
function noteKillSwitch(next) {
  const now = Boolean(next);
  const was = S._killState;
  S._killState = now;
  if (was === undefined || was === now) return;
  /* Arming it again is a new decision, so a previous "show it anyway"
     does not carry over. aiKillBlocked() clears the flag whenever the
     switch is off; this covers the other edge. */
  if (now) S._aiKillSeen = false;
  if (S.view === "intelligence") {
    show("intelligence", { animate: false, closeMenu: false, nav: false });
  }
}

function aiKillBlockHtml() {
  return `<section class="ai-blocked" id="ai-kill-block">
    <div class="card ai-kill-card" role="alert" aria-live="assertive">
      <span class="ai-kill-mark">${icon("shield")}</span>
      <h3>${esc(I18N.t("ai.kill_title"))}</h3>
      <p class="ai-kill-body">${esc(I18N.t("ai.kill_body"))}</p>
      <div class="ai-kill-acts">
        <button type="button" class="btn" id="ai-kill-off">${esc(I18N.t("ai.kill_off"))}</button>
        <button type="button" class="btn ghost" id="ai-kill-anyway">${esc(I18N.t("ai.kill_anyway"))}</button>
      </div>
    </div>
  </section>`;
}

function bindAiKillBlock() {
  const off = $("ai-kill-off");
  if (off) off.onclick = async () => {
    off.disabled = true;
    try {
      const r = await API.post("/api/kill", { armed: false });
      if (r && r.ok === false) {
        toast(errText(r));
        off.disabled = false;
        return;
      }
      // The snapshot carries the new state; the page redraws itself
      // from it, so there is no second source of truth to keep.
      await refresh(false);
      show("intelligence", { animate: false });
    } catch (e) {
      off.disabled = false;
      toast(I18N.t("errors.generic"));
    }
  };
  const anyway = $("ai-kill-anyway");
  if (anyway) anyway.onclick = () => {
    S._aiKillSeen = true;
    show("intelligence", { animate: false });
  };
}

function analysisCardHtml() {
  const a = currentAnalysis();
  if (!a) {
    return `<section class="card ai-verdict is-wait" id="an-card">
      <h3>${I18N.t("ai.an.title")}</h3>
      <p class="sub">${I18N.t("ai.an.waiting")}</p>
    </section>`;
  }
  const blockers = a.blockers || [];
  const ready = Boolean(a.ready && a.setup);
  const conf = Math.round((a.ai?.confidence || 0) * 100);
  const need = Math.round((a.ai?.min_confidence || 0) * 100);
  const gate = Boolean(a.ai?.gate);
  /* Why nothing is trading, in the reader's language.
   *
   * The engine sends each blocker as a code AND as an English pair of
   * sentences (GATE_PLAIN), and the card printed the English. On a
   * Persian desk the one card whose entire job is to explain was the
   * most English thing on the screen.
   *
   * The code is translated where there is a translation; where there
   * is not - "no_setup" carries the STRATEGY's own refusal text, which
   * nobody but its author can translate - the engine's words are shown
   * exactly as they came, because a wrong explanation is worse than a
   * foreign one. */
  const line = (b) => {
    const code = String((b && b.code) || "");
    const known = code && I18N.has("blocker." + code);
    /* no_setup's text is the strategy's OWN words when it has any, and
       those outrank the generic sentence - but the engine falls back
       to a sentence of its own when the strategy said nothing, and
       that one is ours to translate. */
    const own = String((b && b.text) || "").trim();
    const generic = !own || own.toLowerCase() === "no setup on this bar";
    const text = known && (code !== "no_setup" || generic)
      ? I18N.t("blocker." + code)
      : (own || code || "");
    const fix = known && I18N.has("blocker." + code + "_fix")
      ? I18N.t("blocker." + code + "_fix")
      : (b.fix || "");
    return `<li><b>${esc(text)}</b>${fix ? `<span class="sub"> — ${esc(fix)}</span>` : ""}</li>`;
  };
  const lines = (a.console || []).slice(-40).reverse();

  /* The threshold is drawn on the bar rather than printed beside it:
     "62% / 60%" and "58% / 60%" read almost the same and mean opposite
     things. Only shown when the gate is actually in use. */
  const meter = gate ? `<div class="ai-conf">
      <div class="ai-conf-head">
        <span>${I18N.t("ai.an.ai_conf")}</span>
        <b class="mono ${conf >= need ? "up" : "down"}">${conf}%</b>
      </div>
      <div class="ai-conf-bar" role="img"
           aria-label="${esc(I18N.t("ai.an.ai_conf"))} ${conf}% / ${need}%">
        <i class="ai-conf-fill ${conf >= need ? "is-ok" : ""}" style="--w:${Math.max(0, Math.min(100, conf))}%"></i>
        <i class="ai-conf-need" style="--at:${Math.max(0, Math.min(100, need))}%"></i>
      </div>
      <p class="ai-conf-foot sub">${I18N.t("ai.an.needs")} <b class="mono">${need}%</b></p>
    </div>` : `<p class="sub ai-conf-off">${I18N.t("ai.an.ai_gate_off")}</p>`;

  return `<section class="card ai-verdict ${ready ? "is-ready" : "is-blocked"}" id="an-card">
    <div class="ai-v-head">
      <div class="ai-v-lead">
        <p class="kicker">${I18N.t("ai.an.title")}</p>
        <p class="ai-v-state">${ready ? I18N.t("ai.an.verdict_ready") : I18N.t("ai.an.verdict_blocked")}</p>
        <p class="sub">${I18N.t("ai.an.sub")}</p>
      </div>
      ${meter}
    </div>

    <div class="ai-v-tags">
      <span class="pill ghost">${I18N.t("ai.an.watching")}: <b class="mono">${esc(a.symbol || "—")} ${esc(a.timeframe || "")}</b></span>
      <span class="pill ${a.strategy_enabled ? "ok" : "ghost"}">${I18N.t("ai.an.with_strategy")}: <b>${esc(a.strategy || "—")}</b></span>
    </div>

    <div class="ai-v-cols">
      <div>
        <h4 class="ai-h">${I18N.t("ai.an.why")}</h4>
        ${blockers.length
          ? `<ul class="an-why">${blockers.map(line).join("")}</ul>`
          : `<p class="sub">${I18N.t("ai.an.no_blockers")}</p>`}
        ${(a.refusals || []).length
          ? `<p class="sub ai-refuse">${I18N.t("ai.an.refusals")}: ${a.refusals.map((r) => `${esc(r.reason)} ×${r.count}`).join(" · ")}</p>`
          : ""}
      </div>
      <div>
        <h4 class="ai-h">${I18N.t("ai.an.when")}</h4>
        <p class="sub">${esc(a.when || "")}</p>
        ${(a.resting || []).length
          ? `<ul class="an-why">${a.resting.map((r) => `<li><b>${esc(String(r.type || "").replace(/_/g, " ").toUpperCase())} ${fmt(r.volume, 2)} @ ${price(r.price, r.symbol || a.symbol)}</b>
               <span class="sub"> — SL ${r.sl ? price(r.sl, r.symbol || a.symbol) : "—"} / TP ${r.tp ? price(r.tp, r.symbol || a.symbol) : "—"}</span></li>`).join("")}</ul>`
          : ""}
        ${a.next_eval?.text ? `<p class="sub"><b>${I18N.t("ai.an.next_eval")}:</b> <span class="mono" id="an-next">${esc(a.next_eval.text)}</span></p>` : ""}
      </div>
    </div>

    <details class="ai-console" open>
      <summary><h4 class="ai-h">${I18N.t("ai.an.console")}</h4></summary>
      <div class="ai-feed term" id="an-console">${lines.length
        ? lines.map((r) => `<div class="row-line ${esc(r.level || "info")}"><span class="ts">${esc(String(r.ts || "").slice(11, 19))}</span><span class="mono an-code">${esc(r.code || "")}</span><span>${esc(r.message || "")}</span></div>`).join("")
        : emptyMini(I18N.t("ai.an.console_empty"))}</div>
    </details>
  </section>`;
}

/**
 * Keep the live analysis card actually live.
 *
 * The card was built once, when the page was mounted, and never touched
 * again. patchLive refreshed the regime, the features and the activity
 * feed beside it, but never the verdict, the confidence meter, the
 * blockers, the resting orders or the console -- so the one card on the
 * page called "live analysis" was the only thing on it that was frozen,
 * and the only way to move it was to reload the page by hand.
 *
 * It is rebuilt rather than patched field by field, because the card
 * changes shape and not only values: blockers come and go, resting
 * orders appear, and the meter is absent entirely when the gate is off.
 * Three things make rebuilding safe at this rate. It is skipped when
 * the markup has not changed, which is the common case between ticks,
 * so there is no flicker and no selection lost while nothing is
 * happening. The console's scroll position is carried across, so a
 * trader reading back through it is not yanked to the top. And the
 * console's open or closed state is kept, because that is the reader's
 * choice and not the server's.
 */
/**
 * Update the live analysis in place.
 *
 * This used to build the whole card and swap it in with replaceWith.
 * Every time any one number moved, the entire card was thrown away and
 * a new one put in its place -- the verdict, the meter, the blockers,
 * the console, all of it. That is why the page looked like it was
 * reloading itself: nothing was actually reloading, but every node on
 * the card was a different node from one second to the next, so the
 * browser repainted the lot, selections died and anything mid-scroll
 * jumped.
 *
 * Now the new markup is built off-screen and reconciled against what
 * is already there, so only the handful of nodes whose content really
 * changed are touched. A confidence figure ticking from 61% to 62%
 * rewrites one number and leaves the rest of the card alone.
 */
function patchAnalysisCard() {
  const card = $("an-card");
  if (!card) return;

  const next = analysisCardHtml();
  if (S._anHtml !== next) {
    S._anHtml = next;
    const host = document.createElement("div");
    host.innerHTML = next;
    const fresh = host.firstElementChild;
    if (!fresh) return;
    morphElement(card, fresh);
    bindCloseButtons($("an-card") || card);
  }
}

/* Attributes that belong to the person reading the page, not to the
   render: re-applying them would fight whatever they just did. */
const MORPH_KEEP = new Set(["open", "value", "checked", "selected"]);

/**
 * Make `from` look like `to`, reusing every node that can be reused.
 *
 * Small on purpose. It walks the two trees in step and only writes
 * where they differ, which is what keeps the DOM -- and therefore
 * scroll position, focus, text selection and any open <details> --
 * alive across an update.
 */
function morphElement(from, to) {
  if (!from || !to) return;
  if (from.nodeName !== to.nodeName) {
    from.replaceWith(to);
    return;
  }

  // Attributes, in both directions.
  const seen = new Set();
  for (const at of Array.from(to.attributes || [])) {
    seen.add(at.name);
    // Never re-apply these. A <details> the reader has closed reports no
    // "open" attribute, while the freshly built markup always carries
    // one, so copying it across reopened the console on every update --
    // the update fighting the reader, which is the whole complaint.
    // Their initial value comes from the first render and is then left
    // to whatever the reader does with it.
    if (MORPH_KEEP.has(at.name)) continue;
    if (from.getAttribute(at.name) !== at.value) from.setAttribute(at.name, at.value);
  }
  for (const at of Array.from(from.attributes || [])) {
    if (!seen.has(at.name) && !MORPH_KEEP.has(at.name)) from.removeAttribute(at.name);
  }

  const fromKids = Array.from(from.childNodes);
  const toKids = Array.from(to.childNodes);
  const n = Math.max(fromKids.length, toKids.length);
  for (let i = 0; i < n; i++) {
    const a = fromKids[i];
    const b = toKids[i];
    if (!b) { if (a) a.remove(); continue; }
    if (!a) { from.appendChild(b.cloneNode(true)); continue; }
    if (a.nodeType === 3 && b.nodeType === 3) {
      if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    } else if (a.nodeType === 1 && b.nodeType === 1) {
      morphElement(a, b);
    } else if (a.nodeType !== b.nodeType || a.nodeValue !== b.nodeValue) {
      a.replaceWith(b.cloneNode(true));
    }
  }
}


const views = {
  command() {
    /* Rebuilt for both sizes.

       Six figures sat in one rigid six-column strip, every one the same
       size: equity next to margin, profit next to balance. They are not
       the same kind of fact -- equity and the day's profit are what a
       trader opens the desk to see, and the leverage is reference you
       look up once a month -- but the layout insisted they were, and on
       a phone it became three rows of identical boxes to scroll past.

       They are one account card now, with the money that moves given
       the room, the reference figures beneath it, and the account's
       identity folded in rather than repeated in a card of its own
       further down the page. */
    const acc = S.snap?.mt5?.account || {};
    const prop = S.snap?.prop || {};
    const pos = S.snap?.positions || [];
    const agents = liveAgents();
    const cur = acc.currency || "";
    /* Floating P/L as a share of the balance it is working. "+139.61" on
       its own does not say whether that is a good day or a rounding
       error; against the balance it does. With no balance there is no
       denominator, so it shows a dash rather than inventing one. */
    const balNow = Number(acc.balance) || 0;
    const plPct = balNow > 0 ? ((Number(acc.profit) || 0) / balNow) * 100 : null;
    const wizard = `<div class="hero" id="cmd-wizard"${agents.length ? " hidden" : ""}>
        <div class="hero-copy">
          <p class="kicker">${I18N.t("command.ready")}</p>
          <h3>${I18N.t("command.hero")}</h3>
          <p>${I18N.t("command.connect_hint")}</p>
          ${!agents.length ? `<p class="sub">${I18N.t("status.ea_waiting")}</p>` : ""}
          ${!agents.length ? `<p class="sub" id="wiz-ingest">${esc(eaIngestLine() || I18N.t("status.ea_file_hint"))}</p>` : ""}
          <div class="hero-chips">
            <span class="pill"><i class="dot ${S.snap ? "live" : "down"}"></i>${I18N.t(S.snap ? "status.engine_live" : "status.engine_down")}</span>
            <span class="pill" id="wiz-mt5"><i class="dot ${mt5Live() ? "live" : "down"}"></i>${I18N.t(mt5Live() ? "status.mt5_live" : "status.mt5_down")}</span>
            <span class="pill" id="wiz-ea">${I18N.t("status.ea_attached", { n: agents.length })}</span>
            <span class="pill warn" id="wiz-eaver"${eaStale().length ? "" : " hidden"}>${eaStaleLabel()}</span>
          </div>
        </div>
        <div class="card glass-rise">
          <h3>${I18N.t("wizard.title")}</h3>
          <div class="wizard">
            <div class="step"><b>1</b><div>${I18N.t("wizard.step1")}</div></div>
            <div class="step"><b>2</b><div>${I18N.t("wizard.step2")}</div></div>
            <div class="step"><b>3</b><div>${I18N.t("wizard.step3")}</div></div>
            <div class="step"><b>4</b><div>${I18N.t("wizard.step4")}</div></div>
          </div>
          <button class="btn block" id="go-settings" type="button">${I18N.t("wizard.verify")}</button>
        </div>
      </div>`;

    /* A reference figure. Quieter than equity on purpose: balance and
       leverage are looked up, not watched, and giving them the same
       weight as the money that is moving is why the old six-up strip
       read as a wall. */
    const ref = (key, value, suffix) => `<div class="ccx-ref-row">
        <span>${I18N.t(key)}</span>
        <b class="mono" data-metric="${key}">${fmt(value)}${suffix ? " " + suffix : ""}</b>
      </div>`;

    /* A risk figure, against the limit it is a fraction of.

       On the old page the day's P/L and the drawdown were two more
       tiles in a row of six, indistinguishable from the margin. They
       are the two numbers on this screen that can end an account, and
       a percentage with nothing beside it does not say how much room
       is left. Each one is shown against its prop limit, with a bar,
       and turns as it approaches. With no limit set there is no
       fraction to draw, so it shows the figure alone rather than
       inventing a denominator. */
    const risk = (key, value, limit, signed) => {
      const lim = Math.abs(Number(limit) || 0);
      const amt = Math.abs(Number(value) || 0);
      const pct = lim > 0 ? Math.min(100, (amt / lim) * 100) : 0;
      const state = lim > 0 && pct >= 100 ? " is-over" : lim > 0 && pct >= 75 ? " is-near" : "";
      return `<div class="ccx-risk-row${state}">
          <div class="ccx-risk-head">
            <span>${I18N.t(key)}</span>
            <b class="mono ${signed ? clsPnl(value) : ""}" data-metric="${key}">${signed ? fmtSigned(value) : fmt(value)}%</b>
          </div>
          <div class="ccx-risk-bar" role="img"
               aria-label="${esc(I18N.t(key))} ${fmt(amt)}% / ${fmt(lim)}%">
            <i style="--w:${pct}%"></i>
          </div>
          <p class="ccx-risk-foot sub">${lim > 0
            ? I18N.t("risk.of_limit", { n: fmt(lim) + "%" })
            : I18N.t("risk.no_limit")}</p>
        </div>`;
    };

    const prof = prop.profile || {};
    /* Prop off, no risk panel. The two figures are measured against a
       prop profile's limits; with the guard disabled the engine stops
       computing them, so drawing two bars at 0% would be reporting a
       measurement nobody took. */
    const propOn = prop.enabled !== false;

    return `<div class="cmd ccx">
      ${tapeBanner()}
      ${marketBanner()}
      ${gateHtml()}
      ${wizard}

      <!-- 1. The masthead.

           Who you are trading as, how much you have, and whether the
           thing is actually connected - in one band, because those
           three are read together and were previously spread over an
           account card and a separate card that contained nothing but
           a row of badges. Folding the chart strip in here also means
           the page no longer opens with a card's worth of chrome
           wrapped around six pills. -->
      <header class="card ccx-head">
        <div class="ccx-id">
          <p class="ccx-id-type" id="cmd-acc-type">${accTypeLabel(acc.account_label || acc.account_type || "unknown")}</p>
          <p class="ccx-id-sub sub">${esc([acc.company, acc.server, acc.margin_mode,
            acc.leverage ? "1:" + acc.leverage : ""].filter(Boolean).join(" \u00B7 "))}</p>
        </div>
        <div class="ccx-equity">
          <span class="ccx-fig-k">${I18N.t("command.equity")}</span>
          <b class="ccx-fig-v">
            <span class="mono ccx-fig-n" data-metric="command.equity">${fmt(acc.equity)}</span>
            ${cur ? `<span class="ccx-fig-c">${esc(cur)}</span>` : ""}
          </b>
        </div>
        <div class="ccx-pl">
          <span class="ccx-fig-k">${I18N.t("command.profit")}</span>
          <b class="ccx-fig-v">
            <span class="mono ccx-fig-n ${clsPnl(acc.profit)}" data-metric="command.profit">${fmtSigned(acc.profit)}</span>
            ${cur ? `<span class="ccx-fig-c">${esc(cur)}</span>` : ""}
            <!-- The share of the balance rides beside the amount rather
                 than on a line of its own: they are one reading, and a
                 third line under the figure pushed the three zones of
                 the band out of step with each other. -->
            <span class="ccx-fig-pct mono ${clsPnl(acc.profit)}" data-metric="command.profit_pct">${plPct === null ? "\u2014" : fmtSigned(plPct) + "%"}</span>
          </b>
        </div>
      </header>

      <!-- 2. Risk beside reference.

           Two different jobs, so two panels rather than one strip of
           six identical boxes. The left-hand pair can end an account
           and is watched; the right-hand four are looked up. On a
           desktop they sit side by side, which is the width the old
           single-column stack was throwing away. -->
      <div class="ccx-pair${propOn ? "" : " is-solo"}">
        ${propOn ? `<section class="card ccx-risk">
          <h3>${I18N.t("risk.sec_limits")}</h3>
          <div class="ccx-panel">
            ${risk("command.daily_pl", prop.daily_pl_pct, prof.max_daily_loss_pct, true)}
            ${risk("command.drawdown", prop.drawdown_pct, prof.max_drawdown_pct)}
          </div>
        </section>` : ""}
        <section class="card ccx-ref">
          <h3>${I18N.t("command.title_account")}</h3>
          <div class="ccx-panel"><div class="ccx-ref-rows">
            ${ref("command.balance", acc.balance, cur)}
            ${ref("command.margin", acc.margin, cur)}
            ${ref("command.free_margin", acc.margin_free, cur)}
            <div class="ccx-ref-row">
              <span>${I18N.t("command.leverage")}</span>
              <b class="mono" data-metric="command.leverage">${acc.leverage ? "1:" + acc.leverage : "\u2014"}</b>
            </div>
          </div></div>
        </section>
      </div>

      <!-- Positions get the full width of the command centre.
           They used to share a two-column row with the account card and an
           AI summary, which left the close button squeezed against the edge
           of a horizontally scrolling table - the one control on this screen
           that is pressed in a hurry.

           The AI summary is gone rather than moved: it printed a single
           bias with no symbol next to it, so on a desk with four charts
           open it was not merely unhelpful, it was ambiguous in a direction
           a trader could act on. The per-chart version in the Intelligence
           view says which symbol it means, and that is where it belongs. -->
      <div class="card pos-card">
        ${posCardHead(I18N.t("command.positions"))}
        <div id="live-pos">${pos.length ? `<div class="pos-pane">${positionsListHtml(pos, [])}</div>` : emptyMini(I18N.t("status.no_positions"))}</div>
      </div>

      <div class="card" id="live-st-wrap">
        <h3>${I18N.t("strategies.live")}</h3>
        <div class="grid g-2" id="live-st">${strategyLiveCards()}</div>
      </div>
    </div>`;
  },

  markets() {
    const ticks = S.snap?.ticks || {};
    const items = liveSymbols();
    const symbols = items.map((x) => x.symbol);
    const live = mt5Live();
    return `<div class="grid g-chart mk">
      <div class="card mk-chart">
        <!-- One toolbar instead of two stacked rows. The instrument controls
             and the signal switches used to sit on separate lines, which on
             a phone meant four rows of chrome above a chart that had barely
             any height left. -->
        <div class="mk-bar">
          <div class="mk-pick">
            ${symbolPickerHtml("sym", S.symbol)}
            <select class="ctrl" id="tf" aria-label="${esc(I18N.t("chart.timeframe"))}">${["M1","M5","M15","M30","H1","H4","D1"].map((t)=>`<option ${t===S.timeframe?"selected":""}>${t}</option>`).join("")}</select>
          </div>
          <span class="legend mono mk-tick" id="tick-lbl">${tickLabel()}</span>
          <div class="mk-sig">
            <button type="button" class="btn tiny ${S.signalsEnabled?"on":"ghost"}" id="sig-toggle-m">${S.signalsEnabled?icon("bell")+" "+esc(I18N.t("signal.toggle_on")):icon("bellOff")+" "+esc(I18N.t("signal.toggle_off"))}</button>
            <button type="button" class="btn tiny ghost" id="sig-show-m" aria-pressed="${Boolean(S.showSignals)}"
                    aria-label="${esc(I18N.t(S.showSignals ? "chart.signals_hide" : "chart.signals_show"))}"
                    title="${esc(I18N.t(S.showSignals ? "chart.signals_hide" : "chart.signals_show"))}"${
              S.signalsEnabled ? "" : " hidden"}>${S.showSignals?icon("eye"):icon("eyeOff")}</button>
            ${!licFeat("chart_signals")?`<span class="pill no" style="font-size:10px">PREMIUM</span>`:""}
          </div>
        </div>
        <!-- No positions strip here. This page already carries the whole
             book in .mk-pos below, and a strip above the chart filtered
             to the symbol on screen meant the same trade was printed
             twice on one page, in two different shapes, with the upper
             copy disagreeing with the lower one the moment you switched
             instrument. One book, one place. -->
        <div class="chart-box"><canvas id="cv"></canvas>${!eaLive() || !S.candles.length ? emptyCard(I18N.t("markets.empty"), symbols.length ? I18N.t("markets.loading_tf") : I18N.t("exec.no_ea_symbol")) : ""}</div>
        ${eaLive() ? chartTicketHtml() : ""}
        <!-- Chart signals list removed per user request — signals only on chart canvas itself -->
      </div>
      <div class="card mk-watch">
        <h3>${I18N.t("markets.title")}</h3>
        <div id="live-ticks">${symbols.length ? watchlistHtml() : emptyMini(I18N.t("exec.no_ea_symbol"))}</div>
      </div>

      <!-- The whole book, not just this instrument.

           The strip above the chart is filtered to the symbol on screen,
           which is the right thing there and the wrong thing on its own:
           switching to EURUSD made three open gold trades disappear from
           the page. This is the Command Centre's table, in the view a
           trader actually watches the market from, so the exposure is
           visible without leaving for another page. -->
      <div class="card pos-card mk-pos">
        ${posCardHead(I18N.t("command.positions"))}
        <div id="mk-pos">${allPositions().length
          ? `<div class="pos-pane">${positionsListHtml(allPositions(), [])}</div>`
          : emptyMini(I18N.t("status.no_positions"))}</div>
      </div>
    </div>`;
  },
  intelligence() {
    /* The kill switch comes first, by request.
       See aiKillBlocked() for why the rest of the page is not drawn
       behind it rather than dimmed. */
    if (aiKillBlocked()) return `<div class="cmd ai-page">${aiKillBlockHtml()}</div>`;
    /* Rebuilt for both sizes.

       The page was the analysis card followed by a flat 2x2 of equal
       cards: the chart slider, regime+pattern, the activity feed and
       the feature dump. Everything had the same weight, so the reading
       order was whatever the grid happened to do -- and on a phone that
       meant scrolling past eighteen raw feature numbers to reach what
       the robot actually thinks.

       Now the verdict leads, what it concluded comes next as tiles,
       and the raw material -- features, activity -- sits underneath
       where it belongs: useful when you go looking, not in the way. */
    const cur = currentAiSlideState() || S.snap?.ai || {};
    const feed = (cur.activity || S.snap?.ai?.activity || []).slice(-16).reverse();
    const rg = cur.regime_obj || cur.regime;
    const pat = cur.pattern_obj || cur.pattern;
    const feats = cur.features || {};
    const rgObj = typeof rg === "string" ? { name: rg } : (rg || {});
    const patName = typeof pat === "string" ? pat : (pat?.name || "—");
    const patWhy = (pat && typeof pat === "object" ? pat.reason : "") || "";
    const samples = Number(cur.samples || 0);
    const need = Number(cur.need || 0);

    /* The direction slider leads and the live analysis sits directly
       under it: the slider is what picks the symbol, so the thing it
       controls has to come after it rather than above it. */
    return `<div class="cmd ai-page">
      <section class="card">
        ${chartSliderHtml("ai", aiSlideInnerHtml)}
      </section>

      ${analysisCardHtml()}

      <div class="ai-read">
        <section class="card ai-read-card">
          <h4 class="ai-h">${I18N.t("ai.regime")}</h4>
          <p class="ai-read-v" id="ai-regime">${regLabel(rgObj)}</p>
          <p class="sub">${esc(rgObj.reason || "")}</p>
        </section>
        <section class="card ai-read-card">
          <h4 class="ai-h">${I18N.t("ai.pattern")}</h4>
          <p class="ai-read-v" id="ai-pattern">${esc(patName)}</p>
          <p class="sub">${esc(patWhy || I18N.t("status.ai_idle"))}</p>
        </section>
        <section class="card ai-read-card">
          <h4 class="ai-h">${I18N.t("ai.samples")}</h4>
          <p class="ai-read-v mono"><b id="ai-samples">${samples}</b>${need ? `<em class="ai-need"> / ${need}</em>` : ""}</p>
          <p class="sub">${I18N.t("ai.auto_learn")}</p>
          <button class="btn tiny ghost" id="btn-train" type="button">${icon("refresh")} ${I18N.t("ai.retrain")}</button>
        </section>
      </div>

      <p class="sub ai-hint">${I18N.t("chart.regime_hint")}</p>

      <div class="grid g-2">
        <section class="card">
          <h3>${icon("pulse")} ${I18N.t("ai.activity")}</h3>
          <div class="ai-feed term" id="ai-feed">${feed.length
            ? feed.map((row) => `<div class="row-line"><span class="ts">${esc(row.ts || "")}</span><span>${esc(row.text || "")}</span></div>`).join("")
            : emptyMini(I18N.t("status.ai_idle"))}</div>
        </section>

        <!-- The feature dump. Folded away by default: it is eighteen
             raw numbers that matter when a result is being questioned
             and are noise the rest of the time, and on a phone they
             pushed everything else off the screen. -->
        <section class="card">
          <details class="ai-feats">
            <summary>
              <h3>${icon("wrench")} ${I18N.t("ai.features")}
                <span class="slide-sym mono" id="ai-feat-sym">${esc(cur.symbol || "")}</span>
              </h3>
            </summary>
            <div class="kv ai-feat-kv" id="ai-feat">${Object.keys(feats).length
              ? Object.entries(feats).slice(0, 18).map(([k, v]) => `<span>${esc(k)}</span><b class="mono">${fmt(v, 5)}</b>`).join("")
              : emptyMini(I18N.t("status.ai_idle"))}</div>
          </details>
          <p class="sub ai-why" id="ai-why">${esc(aiWhyText(cur))}</p>
        </section>
      </div>
    </div>`;
  },
  calendar() {
    // The renderer assigns innerHTML synchronously, so an async view would
    // print "[object Promise]".  Ship the shell and let bindView fill it.
    return `<div class="cmd" id="cal-root"><div class="empty">${esc(I18N.t("telegram.loading"))}</div></div>`;
  },
  strategies() {
    /* The "live strategy status" banner is gone, by request.
     *
     * It was a card across the top repeating three things the page
     * already shows: whether auto-trade is armed (the switch is on
     * the execution page and in the header), the trade style (a
     * setting), and the last signal as a pill - which every strategy
     * card below states for itself, per strategy, with the reason.
     * A summary that agrees with the detail underneath it is a line
     * the eye has to check and discard; when it disagrees, because
     * the pill showed whichever strategy spoke last, it is worse
     * than nothing. Removed outright rather than hidden: a banner
     * left behind as dead markup is how a page grows one back.
     *
     * Wrapped in .cmd like every other view, so the blocks space
     * themselves instead of leaning on sibling margins. */
    return `<div class="cmd">
      <div class="grid g-2" id="st-live-grid">${strategyLiveCards()}</div>
      ${strategyFaultCards()}
      ${strategyUploadCard()}
    </div>`;
  },
  execution() {
    /* Rebuilt. Two real bugs came out of this page, not just layout.

       ONE: the heading over the pending-orders table was
       I18N.t("status.no_orders") - the string "No pending orders".
       So the moment you actually had orders, the page printed "No
       pending orders" and then listed them underneath. It now has a
       heading of its own.

       TWO: "Flatten all" - close every live position at market, no
       undo - sat in the MIDDLE of the left card, directly above the
       manual buy/sell form. A destructive irreversible control was
       one slip away from the controls you use all day. It is now
       last on the page, alone, in its own marked-off zone.

       The left card was also doing four unrelated jobs at once (the
       robot's arming switch, a signal readout, the emergency button
       and a whole order ticket) and the "MetaTrader is not
       connected" line - which means nothing here can trade at all -
       was a grey footnote at the bottom. It leads now. */
    const pos = S.snap?.positions || [];
    const orders = S.snap?.orders || [];
    const st = S.snap?.strategy || {};
    const armed = Boolean(st.auto_trade);
    const sig = S.snap?.last_signal;
    const syms = liveSymbols().length;
    const head = (title, why) => `<header class="pfx-head"><h3>${esc(title)}</h3>${
      why ? `<p class="sub">${esc(why)}</p>` : ""}</header>`;
    return `<div class="cmd exx">${gateHtml()}
      ${mt5Live() ? "" : `<p class="exx-off">${I18N.t("errors.no_mt5")}</p>`}
      <div class="exx-cols">
        <section class="card">
          <div class="auto-banner">
            <div>
              ${head(I18N.t("exec.auto"), armed ? I18N.t("exec.auto_on") : I18N.t("exec.auto_off"))}
              <p class="sub">${I18N.t("exec.auto_hint")}</p>
            </div>
            ${switchHtml({ id: "ex-auto", on: armed, label: I18N.t("exec.auto") })}
          </div>
          <div class="kv" id="live-signal">
            <span>${I18N.t("exec.last_signal")}</span><b>${sig ? `${sig.action || "\u2014"} ${sig.symbol || ""}` : "\u2014"}</b>
            <span>${I18N.t("strategies.active")}</span><b>${st.name || I18N.t("strategies.none")}</b>
          </div>
        </section>

        <section class="card">
          ${head(I18N.t("exec.manual"), I18N.t("exec.manual_why"))}
          <p class="sub">${I18N.t("exec.manual_hint")}</p>
          <div class="grid g-2">
            <div class="field"><span>${I18N.t("markets.symbol")}</span>${symbolFieldHtml("ex-sym", defaultSymbol())}</div>
            <label class="field"><span>${I18N.t("exec.volume")}</span><input id="ex-vol" type="number" step="0.01" min="0.01" value="0.10" /></label>
            <label class="field"><span>${I18N.t("exec.sl")}</span><input id="ex-sl" type="number" step="0.0001" value="" placeholder="0" /></label>
            <label class="field"><span>${I18N.t("exec.tp")}</span><input id="ex-tp" type="number" step="0.0001" value="" placeholder="0" /></label>
          </div>
          <p class="sub" id="ex-ea-hint">${syms ? I18N.t("exec.pick_symbol") : I18N.t("exec.no_ea_symbol")}</p>
          <div class="row exx-send">
            <button class="btn" id="ex-buy" type="button"${syms ? "" : " disabled"}>${I18N.t("exec.buy")}</button>
            <button class="btn danger" id="ex-sell" type="button"${syms ? "" : " disabled"}>${I18N.t("exec.sell")}</button>
          </div>
          <p class="sub" id="ex-msg"></p>
        </section>

        <section class="card">
          ${posCardHead(I18N.t("command.positions"))}
          <div id="live-exec-pos">${pos.length ? `<div class="pos-pane">${positionsListHtml(pos, [])}</div>` : emptyMini(I18N.t("status.no_positions"))}</div>
        </section>

        <section class="card">
          <!-- This heading used to be the words "No pending orders",
               printed directly above a table of pending orders. -->
          ${head(I18N.t("exec.orders"))}
          <div id="live-exec-ord">${orders.length ? table(orders, ["ticket","symbol","type","volume","price"]) : emptyMini(I18N.t("status.no_orders"))}</div>
        </section>
      </div>
      ${robotPanelBox()}
      <!-- Last on the page, alone, and fenced. Nothing you reach for
           by habit is anywhere near it. -->
      <section class="card exx-danger">
        ${head(I18N.t("exec.danger"), I18N.t("exec.danger_why"))}
        <button class="btn danger" id="ex-flat" type="button">${I18N.t("exec.emergency")}</button>
      </section>
    </div>`;
  },
  charts() {
    if (S.chartFocus) {
      const f = S.chartFocus;
      // The workspace - top bar, drawing rail, chart, dock - is built by
      // js/chart-tools.js from its own tool table. The desk only tells it
      // what is being charted and hands it the order ticket to carry.
      if (typeof AurionChartUI === "undefined") {
        return `<div class="card">${emptyCard(I18N.t("errors.generic"), "chart-tools.js")}</div>`;
      }
      return AurionChartUI.html({
        symbol: f.symbol,
        timeframe: f.timeframe,
        ticket: chartTicketHtml(),
      });
    }
    const agents = liveAgents();
    const testers = testerAgents();
    /* The card used to be a bare <div> whose only way in was
       el.onclick. Opening a chart - the entire point of this page -
       could not be done from a keyboard at all, and a screen reader
       was told nothing was there. The hint underneath literally read
       "Click the card to open the full chart", which is what a
       missing button sounds like when you write it as prose.

       The fix was a second control: a real <button> carrying the same
       data-open-chart, next to a card that kept its own click. That
       was wrong twice over. It never worked - the shared handler bails
       whenever the click starts inside a button, a guard written for
       the card and then applied to the button as well, so pressing the
       button did precisely nothing. And even working it would have
       been two targets for one action, the second one a full-width bar
       under every card repeating the card's own job.

       One target. The card itself is the control: a real role, a real
       tab stop, a real name, and Enter and Space handled alongside the
       click. Nothing inside it is a second way in. */
    const chartCard = (a, tester, clickable) => `<div class="card chart-card"${clickable ? ` data-open-chart role="button" tabindex="0"
      aria-label="${esc(I18N.t("charts.open_sr", { sym: a.symbol || "", tf: a.timeframe || "" }))}"` : ""} data-sym="${a.symbol||""}" data-tf="${a.timeframe||""}">
      <h3>${a.symbol || "\u2014"} \u00b7 ${a.timeframe || ""} <span class="pill is-sm ${tester ? "is-backtest" : ""}">${I18N.t(tester ? "tape.backtest" : "tape.live")}</span></h3>
      <p class="metric is-sm">${a.ea_name || "AurionBridge"}</p>
      <div class="kv">
        <span>${I18N.t("charts.chart")}</span><b class="mono">${a.chart_id || "—"}</b>
        <span>${I18N.t("charts.signal")}</span><b>${a.last_signal?.direction || a.last_signal?.action || "—"}</b>
        <span>${I18N.t("charts.state")}</span><b>${esc(agentState(a.status))}</b>
      </div>
      ${tester && !clickable ? `<p class="sub">${I18N.t("tape.showing_backtest")}</p>` : `
      <div class="chart-box chart-mini"><canvas data-mini="${a.symbol||""}" data-tf="${a.timeframe||""}"></canvas></div>
`}
    </div>`;
    if (agents.length || testers.length) {
      /* A search over the attached charts. With thirty EAs on the
         terminal, finding the one pair you want meant scrolling a wall
         of identical cards. Typing here brings the matches to the top
         of the grid -- they are reordered rather than merely filtered,
         so the best match is the first thing under the box and one tap
         opens it. The cards themselves are never re-rendered: each
         holds a live canvas, and rebuilding the grid on a keystroke
         would tear those down and repaint them from nothing. */
      const total = agents.length + testers.length;
      const search = total > 1 ? `<div class="ch-find">
        <div class="ch-find-box dsk-search">
          ${icon("search")}
          <input type="search" id="ch-q" class="dsk-search-i" autocomplete="off" spellcheck="false"
                 placeholder="${esc(I18N.t("charts.search"))}"
                 aria-label="${esc(I18N.t("charts.search"))}"
                 aria-controls="ch-grid" value="${esc(S.chartQuery || "")}">
          <button type="button" class="dsk-search-x" id="ch-q-clear" hidden
                  aria-label="${esc(I18N.t("common.close"))}">${icon("close")}</button>
        </div>
        <span class="ch-find-n sub" id="ch-q-n" aria-live="polite"></span>
      </div>` : "";
      return `${search}
      ${testers.length ? `<h3 class="chx-h">${I18N.t("tape.backtest")}</h3><div class="grid g-2 ch-grid">${testers.map((a) => chartCard(a, true, false)).join("")}</div>` : ""}
      ${agents.length ? `${testers.length ? `<h3 class="chx-h">${I18N.t("charts.live_now")}</h3>` : ""}<div class="grid g-2 ch-grid" id="ch-grid">${agents.map((a) => chartCard(a, isTesterAgent(a), true)).join("")}</div>` : ""}
      <p class="ch-none sub" id="ch-none" hidden>${esc(I18N.t("markets.no_sym_match"))}</p>`;
    }
    return `<div class="card">${emptyCard(I18N.t("status.no_eas"), I18N.t("wizard.step3") + " — " + I18N.t("charts.empty_hint"))}</div>`;
  },
  terminal() {
    return `<div class="card">
      <div class="tabs" id="term-tabs">
        <button type="button" data-term="live" class="on">${I18N.t("terminal.live")}</button>
        <button type="button" data-term="robot">${I18N.t("terminal.robot")}</button>
        <button type="button" data-term="engine">${I18N.t("terminal.engine")}</button>
        <button type="button" data-term="desk">${I18N.t("terminal.desk")}</button>
      </div>
      <p class="sub" id="term-hint">${I18N.t("terminal.hint")}</p>
      <div class="row" style="margin:10px 0;flex-wrap:wrap;gap:8px" id="term-live-tools">
        <span class="dsk-search" style="flex:1;min-width:180px">${icon("search")}
          <input id="log-q" class="dsk-search-i" type="search" data-i18n-ph="terminal.placeholder"
                 aria-label="${esc(I18N.t("terminal.placeholder"))}"
                 placeholder="${esc(I18N.t("terminal.placeholder"))}" />
        </span>
        <button class="btn tiny ghost" id="log-clr" type="button">${I18N.t("terminal.clear")}</button>
        <button class="btn tiny" id="term-restart" type="button" title="${esc(I18N.t("terminal.restart_title"))}">${icon("refresh")} ${esc(I18N.t("terminal.restart"))}</button>
      </div>
      <div class="term" id="term">${renderLogs()}</div>
    </div>`;
  },
  backtest() {
    const bt = S.backtest || S.snap?.backtest || {};
    const items = liveSymbols();
    const stItems = strategyItems();
    const running = Boolean(bt.running);
    return `<div class="cmd">
      ${tapeBanner()}
      <div class="card" id="bt-card">
        <h3>${icon("flask")} ${I18N.t("history.backtest")}</h3>
        <p class="sub">${I18N.t("history.backtest_hint")}</p>
        <div class="ct-grid ct-grid-3">
          <div class="field"><span>${I18N.t("markets.symbol")}</span>${symbolFieldHtml("bt-sym", S.symbol)}</div>
          <label class="field"><span>${I18N.t("markets.timeframe")}</span>
            <select class="ctrl" id="bt-tf">${["M1","M5","M15","M30","H1","H4","D1"].map((t)=>`<option ${t===(S.timeframe||"M15")?"selected":""}>${t}</option>`).join("")}</select>
          </label>
          <label class="field"><span>${I18N.t("strategies.active")}</span>
            <select class="ctrl" id="bt-st">
              ${stItems.map((it)=>`<option value="${esc(it.name)}" data-kind="${esc(it.kind || "builtin")}">${esc(it.name)}</option>`).join("")}
              <!-- The robot on its own. It is not a strategy and is not in
                   the book, so it cannot come from strategyItems(); it is a
                   replay-only mode the engine resolves from data-kind. -->
              <option value="robot" data-kind="robot"${btRobot() ? " selected" : ""}>${esc(I18N.t("bt.robot_only"))}</option>
            </select>
          </label>
        </div>
        <p class="sub bt-robot-hint${btRobot() ? "" : " hidden"}" id="bt-robot-hint">${esc(I18N.t("bt.robot_hint"))}</p>
        <!-- Prop mode. Its own row under the form because it changes
             what the whole run MEANS - not "which strategy" but "by
             whose rules" - and because the way to the rules it will
             apply belongs beside the switch that turns them on. -->
        <div class="bt-prop" id="bt-prop-row">
          <label class="chk">
            <input type="checkbox" id="bt-prop"${btProp() ? " checked" : ""}>
            <span>${esc(I18N.t("bt.prop"))}</span>
          </label>
          <button class="btn tiny ghost" id="bt-prop-go" type="button">${icon("shield")} ${esc(I18N.t("bt.prop_settings"))}</button>
          <!-- Revealed by the tick, and it slides rather than
               appearing. Asked for in those words: the showing and
               hiding should be animated.

               It is not decoration. This panel changes what a run
               MEANS, and a block of rules that blinks into existence
               under the switch is read as a glitch - the motion is
               what says "this appeared because you did that". The
               height is animated with grid-template-rows 0fr->1fr so
               the content keeps its natural height and nothing has to
               be measured in JavaScript; see .bt-prop-reveal.

               What it reveals is the two limits this run will be
               judged against, read from the desk's own profile. A
               switch labelled "prop rules" that shows nothing tells
               the trader to go and look them up. -->
          <div class="bt-prop-reveal${btProp() ? " is-on" : ""}" id="bt-prop-reveal" aria-hidden="${!btProp()}">
            <div class="bt-prop-reveal-in">
              <p class="sub bt-prop-hint" id="bt-prop-hint">${esc(I18N.t("bt.prop_hint"))}</p>
              ${btPropLimitsHtml()}
            </div>
          </div>
        </div>
        ${backtestPeriodHtml()}
        <div class="row" style="margin-top:10px">
          <button class="btn" id="h-bt" type="button"${running || !items.length ? " disabled" : ""}>${running ? I18N.t("history.backtest_running") : I18N.t("history.backtest_run")}</button>
          <!-- A long replay asks the AI for a read on every bar, so it can
               run for minutes. Before this button the only way out was to
               close the desk. It exists only while a run is going. -->
          <button class="btn ghost" id="bt-stop" type="button"${running ? "" : " hidden"}>${icon("close")} ${I18N.t("bt.cancel")}</button>
        </div>
        <div id="bt-load" class="bt-load${running ? "" : " hidden"}"><i></i><span>${I18N.t("history.backtest_wait")}</span></div>
      </div>
      <!-- One container for everything a run produces. The summary used to
           sit in the form card above and the curve down here, so a finished
           result was split across two cards with the form wedged between
           them. Running state, summary and detail now share this card. -->
      <div class="card" id="bt-extra-card">
        <h3>${icon("chart")} ${I18N.t("bt.results")}</h3>
        <p class="sub">${I18N.t("bt.results_hint")}</p>
        <div id="bt-live">${renderBacktestLive(bt)}</div>
        <div id="bt-result">${renderBacktestCard(bt)}</div>
        <div id="bt-extra">${renderBacktestExtra(bt)}</div>
      </div>
    </div>`;
  },
  history() {
    const mode = pnlMode();
    return `<div class="cmd">
      ${tapeBanner()}
      <section class="card pnl-card">
        <h3>${icon("pulse")} ${I18N.t("pnl.title")}</h3>
        <p class="sub">${I18N.t("pnl.hint")}</p>
        <div id="h-pnl-stats"></div>
        <div class="pc-seg" id="h-pnl-mode" role="tablist" aria-label="${esc(I18N.t("pnl.modes"))}">
          ${pnlModes().map((m) => `<button type="button" role="tab" data-mode="${m.id}"
            aria-selected="${m.id === mode}" class="${m.id === mode ? "on" : ""}">${esc(I18N.t(m.key))}</button>`).join("")}
        </div>
        <div class="pc-host" id="h-pnl"></div>
      </section>
      <div class="card">
        <div class="row" style="margin-bottom:12px;flex-wrap:wrap">
          <button class="btn tiny" id="h-exp" type="button">${I18N.t("history.export")}</button>
          <button class="btn tiny ghost" id="h-rst" type="button">${I18N.t("history.reset")}</button>
        </div>
        <h3>${I18N.t("history.live_ledger")}</h3>
        <div id="h-body">${emptyMini(I18N.t("status.no_history"))}</div>
      </div>
    </div>`;
  },
  upgrade() {
    const L = (S.snap && S.snap.license) || {};
    const premium = Boolean(L.premium);
    const days = L.days_left;
    const total = Number((L.plans && L.plans[L.plan] && L.plans[L.plan].days) || 0);
    const pct = premium && total ? Math.max(0, Math.min(100, Math.round((days || 0) / total * 100))) : 0;
    const feats = [
      ["prop", "upgrade.f_prop"],
      ["scalping", "upgrade.f_scalp"],
      ["strategy_upload", "upgrade.f_upload"],
      ["telegram", "upgrade.f_telegram"],
      ["news", "upgrade.f_news"],
      ["chart_signals", "upgrade.f_chart_signals"],
      ["volume_mode", "upgrade.f_volume"],
      ["themes", "upgrade.f_themes"],
    ];
    return `<div class="cmd">
      <div class="card up-hero ${premium ? "is-premium" : "is-free"}">
        <div>
          <p class="kicker">${I18N.t("upgrade.now")}</p>
          <h3 class="up-type">${premium ? esc(heroPlanLabel(L)) : I18N.t("lic.freemium")}</h3>
          <p class="sub">${premium ? I18N.t("upgrade.prem_note") : I18N.t("upgrade.free_note")}</p>
        </div>
        <span class="up-badge">${premium ? "PRO" : "FREE"}</span>
      </div>
      ${premium ? `<div class="card">
        <div class="kv">
          <span>${I18N.t("lic.plan")}</span><b>${esc(planLabel(L))}</b>
          <span>${I18N.t("lic.activated")}</span><b>${esc(licDate(L.activated))}</b>
          <span>${I18N.t("lic.expires")}</span><b>${esc(licDate(L.expires))}</b>
          <span>${I18N.t("upgrade.days")}</span><b class="mono">${days == null ? "—" : fmt(days, 0)}</b>
        </div>
        ${total ? `<div class="bar" style="margin-top:12px"><i style="--w:${pct}%"></i></div>` : ""}
      </div>` : ""}
      <div class="grid g-2">
        <div class="card">
          <h3>${I18N.t("upgrade.features")}</h3>
          <div class="kv up-feats">
            ${feats.map(([f, key]) => {
              const open = licFeat(f);
              return `<span>${I18N.t(key)}</span><b class="${open ? "up" : "down"}">${open ? I18N.t("upgrade.unlocked") : I18N.t("upgrade.locked")}</b>`;
            }).join("")}
          </div>
        </div>
        <div class="card">
          <h3>${I18N.t("upgrade.buy")}</h3>
          <p class="sub">${I18N.t("upgrade.store_hint")}</p>
          <button class="btn block" id="up-store" type="button"${L.store_url ? "" : " disabled"}>${I18N.t("keygate.buy")}</button>
          ${L.store_url ? "" : `<p class="err">${I18N.t("upgrade.store_unset")}</p>`}
          <h3 style="margin-top:18px">${I18N.t("upgrade.have_key")}</h3>
          <p class="sub">${I18N.t("upgrade.enter_hint")}</p>
          <label class="field"><span>${I18N.t("keygate.key")}</span>
            <input id="up-key" dir="ltr" spellcheck="false" autocomplete="off" placeholder="AXIA-M1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
          </label>
          <button class="btn block" id="up-go" type="button">${I18N.t("keygate.activate")}</button>
          <p class="err" id="up-err"></p>
          <p class="ok" id="up-result"></p>
        </div>
      </div>
    </div>`;
  },
  settings() {
    /* Rewritten.

       Ten sections behind a rail of ten identical names. The rail told
       you what each section was CALLED and nothing about whether it
       needed you, so the question people actually bring to a settings
       page - which of these is not set up? - could only be answered by
       opening all ten. Each rail item now carries its own state, read
       from the same snapshot the rest of the desk reads: the broker
       either is connected or is not, the robot either is armed or is
       not, and you can see that without clicking.

       Each section also says what it is for. A heading that repeats
       the rail label is a heading that tells you nothing twice.

       The shell is the same two-pane rail - it works, and showSetTab
       and five test suites are wired to it - but its stylesheet is
       not: .set-jump had been declared from scratch in three separate
       places, each one a complete component, with the rail block at
       the end overriding all of them. That is now one block. */
    const mt = S.snap?.mt5 || {};
    const tab = S.setTab || "set-robot";

    /* Focused mode: the prop rules, and nothing else at all.
     *
     * Asked for by name. The route is "I am in the backtest, I want
     * the prop rules the run is about to use, I want to set them, and
     * I want to be back where I was" - and the ordinary settings page
     * answers none of that well. It arrives with a rail of eight
     * sections to scan past, and under the prop form sits the prop
     * guide, which is forty rows of explanation that are exactly what
     * someone who came here deliberately does not need.
     *
     * So in this mode the rail, the sheet and the guide are all gone,
     * the page is the prop form, and the one piece of navigation is
     * the way back. It is a MODE rather than a separate view because
     * the form, its bindings and its live-apply path have to be the
     * same ones - a second copy of the prop form is two places to fix
     * every prop bug. */
    if (S._setFocus === "prop") {
      return `<div class="set-desk stx is-focus">
        <div class="set-main">
          <section class="set-block" id="set-prop">
            <header class="stx-head set-focus-head">
              <button class="btn tiny ghost set-back" id="set-focus-back" type="button">
                ${icon("back")} ${esc(I18N.t("risk.back_to_bt"))}
              </button>
              <h2 class="set-title">${I18N.t("risk.focus_title")}</h2>
              <p class="stx-why sub">${I18N.t("risk.focus_hint")}</p>
            </header>
            ${licFeat("prop")
              ? `${propStatusHtml()}${propFormHtml()}`
              : lockedUpgradeCard("prop")}
          </section>
        </div>
      </div>`;
    }

    /* The rail is names and nothing else.

       It used to carry a state word beside four of the ten entries -
       "on", "off", "linked", "not linked". The idea was that a
       settings page should answer "which of these needs attention",
       but four tags among ten names is not an answer, it is a second
       column of text to read before you can find the one you came
       for. Each section states its own condition at the top, in the
       place where you can act on it; the rail just gets you there. */
    const tabBtn = (id, label, ic, desc) => `<button type="button" data-jump="${id}" class="${tab === id ? "on" : ""}">
        <span class="sj-ic">${icon(ic)}</span>
        <span class="sj-txt"><b>${label}</b>${desc ? `<small>${desc}</small>` : ""}</span>
      </button>`;
    const grp = (label) => `<div class="sj-grp">${label}</div>`;

    /* The closed sheet names the section you are in, so the icon and the
       title have to be reachable outside tabBtn's template. One table,
       read by both. */
    const SECTIONS = {
      "set-robot": ["bolt", I18N.t("settings.sec_robot")],
      "set-prop": ["shield", I18N.t("risk.title")],
      "set-mt5": ["term", "MetaTrader 5"],
      "set-personal": ["user", I18N.t("settings.personal")],
      "set-notify": ["bell", I18N.t("notify.title")],
      "set-telegram": ["spark", I18N.t("telegram.title")],
      "set-update": ["pulse", I18N.t("upd.title")],
      "set-system": ["gear", I18N.t("host.system")],
    };
    const tabIcon = (id) => (SECTIONS[id] || SECTIONS["set-robot"])[0];
    const tabTitle = (id) => (SECTIONS[id] || SECTIONS["set-robot"])[1];

    /* Title plus the one line that says what the section decides.
       Settings sections are not self-explanatory from their names and
       this is the only place that can say so. */
    const head = (title, why) => `<header class="stx-head">
        <h2 class="set-title">${title}</h2>
        ${why ? `<p class="stx-why sub">${why}</p>` : ""}
      </header>`;

    const block = (id, title, why, body) => `<section class="set-block" id="${id}"${
      tab === id ? "" : " hidden"}>${head(title, why)}${body}</section>`;

    /* On a phone the rail used to become a horizontal strip of eight
       chips that scrolled sideways, with the group headings and the
       one-line descriptions both switched off. Three of the eight were
       visible, there was nothing to say the other five existed, and the
       text that explains what each section decides - the whole reason
       the rail is worth its width - was the first thing dropped.

       It is a bottom sheet instead: closed, it costs one button that
       names the section you are in; opened, it is the full rail,
       headings and descriptions included, within thumb reach. */
    return `<div class="set-desk set-rail stx">
      <div class="sj-scrim" id="set-sheet-scrim" hidden></div>
      <nav class="set-jump" id="set-jump" aria-label="settings">
        <!-- Sheet furniture: inert on desktop, where the nav is a plain
             rail and none of it is shown. -->
        <!-- Everything above the list is one piece: the grab bar, the
             title and the search. It is grouped because it is the
             sheet's handle - the only part of the sheet a downward
             drag dismisses from. Below it, a drag belongs to the
             list. -->
        <div class="sj-top" id="set-sheet-top">
        <div class="sj-grab" id="set-sheet-grab" role="presentation"
             aria-label="${esc(I18N.t("settings.sheet_drag"))}"><span></span></div>
        <div class="sj-sheet-head">
          <b>${esc(I18N.t("settings.sheet_title"))}</b>
          <button type="button" class="sj-close" id="set-sheet-close"
                  aria-label="${esc(I18N.t("settings.sheet_close"))}">${icon("close")}</button>
        </div>
        <!-- There is no search box here. It filtered the rail as you
             typed, which was a fair answer to nine sections across three
             groups - but the right answer to "too many entries to scan"
             is fewer, better-named entries, not a box that hides the
             ones you did not name. It also cost the rail its one
             constant: the list moved under the pointer while reading it.
             Removal was asked for by name. -->
        </div>
        <!-- The entries are a region of their own so that, as a sheet,
             the handle, the title and the search can hold still while
             only the list scrolls. It was two stacked position:sticky
             boxes with hand-counted top offsets, which drifted the
             moment either one changed height. On the desktop rail the
             wrapper is display:contents and changes nothing. -->
        <div class="sj-list">
        ${grp(I18N.t("rail.trading"))}
        ${tabBtn("set-robot", tabTitle("set-robot"), tabIcon("set-robot"), I18N.t("rail.robot_hint"))}
        ${tabBtn("set-prop", tabTitle("set-prop"), tabIcon("set-prop"), I18N.t("rail.prop_hint"))}
        ${tabBtn("set-mt5", tabTitle("set-mt5"), tabIcon("set-mt5"), I18N.t("rail.mt5_hint"))}
        ${grp(I18N.t("rail.personalize"))}
        ${tabBtn("set-personal", tabTitle("set-personal"), tabIcon("set-personal"), I18N.t("rail.personal_hint"))}
        ${tabBtn("set-notify", tabTitle("set-notify"), tabIcon("set-notify"), I18N.t("rail.notify_hint"))}
        ${tabBtn("set-telegram", tabTitle("set-telegram"), tabIcon("set-telegram"), I18N.t("rail.telegram_hint"))}
        ${grp(I18N.t("rail.system"))}
        ${tabBtn("set-update", tabTitle("set-update"), tabIcon("set-update"), I18N.t("rail.update_hint"))}
        ${tabBtn("set-system", tabTitle("set-system"), tabIcon("set-system"), I18N.t("rail.system_hint"))}
        </div>
      </nav>
      <!-- The opener is last in the DOM because it is last on the
           screen: a floating bar on the bottom edge, not a row at the
           top of the page. It sat above the sections, which put the
           control furthest from the thumb and spent a line of the
           page's height on it; and because the bar is fixed, the
           sections now reserve room for it rather than sliding under
           it. -->
      <div class="sj-bar" id="set-sheet-bar">
        <button type="button" class="sj-open" id="set-sheet-open"
                aria-controls="set-jump" aria-expanded="false"
                aria-label="${esc(I18N.t("settings.sheet_open"))}">
          <span class="sj-ic">${icon(tabIcon(tab))}</span>
          <b class="sj-now" id="set-sheet-now">${esc(tabTitle(tab))}</b>
          <span class="sj-open-ch" aria-hidden="true">${icon("chevron")}</span>
        </button>
      </div>
      <div class="set-main">

      ${block("set-robot", I18N.t("settings.sec_robot"), I18N.t("settings.why_robot"),
        robotPanelHtml())}

      <!-- The Strategies section used to live here, and it was a
           second copy of the Strategies page in the nav: the same live
           cards from strategyLiveCards(), the same uploader, the same
           element ids. Two places to change a strategy is one place
           too many, and duplicate ids across two views is a bug
           waiting for both to render at once. The nav page is the one
           that stayed. -->

      ${block("set-prop", I18N.t("risk.title"), I18N.t("settings.why_prop"),
        licFeat("prop") ? `${propStatusHtml()}${propFormHtml()}${propGuideHtml()}` : lockedUpgradeCard("prop"))}

      ${block("set-mt5", "MetaTrader 5", I18N.t("settings.why_mt5"), `
        ${brokerLinkHtml()}
        <div class="card">
          <!-- Rendered with their text, not with an empty <span data-i18n>
               filled in afterwards by I18N.apply(). These four were the
               only fields on the desk built that way, and between render
               and apply they were four unlabelled boxes - which is also
               what they stayed as if apply() never reached them. -->
          <label class="field"><span>${esc(I18N.t("settings.mt5_path"))}</span>
            <input id="s-path" autocomplete="off" spellcheck="false" /></label>
          <label class="field"><span>${esc(I18N.t("settings.mt5_login"))}</span>
            <input id="s-login" type="number" inputmode="numeric" autocomplete="off" /></label>
          <label class="field"><span>${esc(I18N.t("settings.mt5_server"))}</span>
            <input id="s-server" autocomplete="off" spellcheck="false" /></label>
          <label class="field"><span>${esc(I18N.t("settings.mt5_password"))}</span>
            <input id="s-pass" type="password" autocomplete="current-password" /></label>
          <p class="sub">${esc(I18N.t("settings.mt5_password_hint"))}</p>
          <p class="sub">${esc(I18N.t("settings.password_note"))}</p>
          <div class="row stx-acts">
            <button class="btn" id="s-save" type="button">${I18N.t("settings.save")}</button>
            <button class="btn" id="s-con" type="button">${I18N.t("settings.connect")}</button>
            <button class="btn ghost" id="s-dis" type="button">${I18N.t("settings.disconnect")}</button>
          </div>
          <p class="sub" id="s-msg">${mt.last_error || (mt.connected ? I18N.t("status.mt5_live") : I18N.t("status.mt5_down"))}</p>
        </div>`)}

      ${block("set-personal", I18N.t("settings.personal"), I18N.t("settings.why_personal"), `
        <div class="card">
          <p class="sub stx-note">${I18N.t("settings.theme")}</p>
          <div class="lang-pills" id="set-themes">
            <button type="button" data-themebtn="auto">${icon("themeAuto")} ${I18N.t("settings.theme_auto")}</button>
            <button type="button" data-themebtn="dark">${icon("moon")} ${I18N.t("settings.theme_dark")}</button>
            <button type="button" data-themebtn="light">${icon("sun")} ${I18N.t("settings.theme_light")}</button>
          </div>
          <div class="stx-toggle">
            <div class="stx-toggle-txt">
              <b>${I18N.t("settings.liquid_glass")}</b>
              <p class="sub">${I18N.t("settings.liquid_glass_hint")}</p>
              <p class="sub glass-forced-note">${I18N.t("settings.liquid_glass_forced")}</p>
            </div>
            ${switchHtml({ id: "sw-glass", on: glassOn(), disabled: glassForced(),
              label: I18N.t("settings.liquid_glass") })}
          </div>
          <!-- The opening film. Right the first time, wrong on the
               twentieth start of a working day - so it is a choice,
               kept with the rest of how the desk looks. -->
          <div class="stx-toggle">
            <div class="stx-toggle-txt">
              <b>${I18N.t("settings.intro_video")}</b>
              <p class="sub">${I18N.t("settings.intro_video_hint")}</p>
            </div>
            ${switchHtml({ id: "sw-intro", on: introOn(), label: I18N.t("settings.intro_video") })}
          </div>
        </div>
        ${appearanceCardsHtml()}`)}

      ${block("set-notify", I18N.t("notify.title"), I18N.t("settings.why_notify"),
        notifySoundCardHtml())}

      ${block("set-telegram", I18N.t("telegram.title"), I18N.t("settings.why_telegram"),
        licFeat("telegram") ? telegramPanelHtml() : lockedUpgradeCard("telegram"))}

      ${block("set-update", I18N.t("upd.title"), I18N.t("settings.why_update"), `
        <div class="card">
          <h3>${I18N.t("upd.settings")}</h3>
          <div class="stx-toggle">
            <div class="stx-toggle-txt">
              <b>${I18N.t("upd.auto")}</b>
              <span class="sub">${esc(I18N.t("upd.auto_hint"))}</span>
            </div>
            ${switchHtml({ id: "upd-auto", label: I18N.t("upd.auto") })}
          </div>
          <!-- The "check every N hours" box is gone. Nobody knows when
               a release will be cut, so no number entered there could
               be right, and every number in it was a delay between a
               fix existing and this desk hearing about it - out of a
               support window that starts counting at publication. The
               cadence is fixed at half an hour now, and said plainly
               rather than asked for. -->
          <!-- No save button. A switch that needs confirming is a
               switch you can leave half-set: the reported behaviour was
               flipping it, walking away, and the desk still doing what
               it did before. It writes when it is pressed, and says so.
               The checking itself is unconditional, which is the other
               half of the same fix - see upd.auto_how. -->
          <p class="sub">${esc(I18N.t("upd.auto_how"))}</p>
          <p class="sub" id="upd-save-msg" aria-live="polite"></p>
        </div>
        <div class="card">
          <h3>${I18N.t("upd.status")}</h3>
          <!-- The card above the switch promises to say which build this
               machine is on. It never did: the status read
               "Last check: 2026-11-03T18:04:11.221Z - Up to date", which
               is a timestamp nobody reads, a dash that looks like a typo,
               and no version anywhere. Two labelled facts and one chip
               instead. -->
          <div class="upd-facts">
            <div class="kv"><span>${I18N.t("upd.current_build")}</span><b class="mono" id="upd-current">\u2014</b></div>
            <!-- The version alone does not identify a build. Most
                 updates now come from main without moving the version
                 number, so two machines both reading "v1.0.0" can be
                 weeks apart. The build stamp is the part that differs,
                 and it is what support asks for. -->
            <div class="kv"><span>${I18N.t("upd.build_no")}</span><b class="mono" id="upd-current-build">\u2014</b></div>
            <div class="kv"><span>${I18N.t("upd.last_check")}</span><b id="upd-last-check">${esc(I18N.t("upd.never_checked"))}</b></div>
          </div>
          <p class="upd-state"><span class="upd-chip" id="upd-chip">${esc(I18N.t("upd.checking"))}</span></p>
          <!-- Said here, where the switch above is, rather than only on
               the screen that locks the desk: the first time anyone
               reads this policy should not be the day it bites. -->
          <p class="sub upd-policy" id="upd-policy">${icon("hourglass")} ${esc(I18N.t("sup.policy", { n: fmtNum(supportGraceDays(), 0) }))}</p>
          <div id="upd-status"></div>
          <div class="row stx-acts">
            <button class="btn" id="upd-check" type="button">${icon("search")} ${I18N.t("upd.check")}</button>
            <!-- For the machine whose files hash correctly and whose
                 behaviour is wrong: to the ordinary check that desk is
                 "up to date", which is true and no help at all. This
                 writes every shipped file again and restarts. -->
            <button class="btn ghost" id="upd-repair" type="button">${icon("refresh")} ${I18N.t("upd.repair_btn")}</button>
          </div>
          <!-- Filled in only when the engine answers with a build that
               is not the one on disk: the update landed and the process
               was never restarted into it. Invisible otherwise. -->
          <p class="sub err" id="upd-stale" hidden></p>
          <!-- Offered beside the explanation rather than only on the
               install screen: this panel is where somebody lands days
               later, still running the engine the update replaced. It
               swaps that one process; it does not restart the desk. -->
          <div class="row" id="upd-swap-row" hidden>
            <button class="btn" id="upd-swap" type="button">${icon("refresh")} ${esc(I18N.t("upd.engine_replace_btn"))}</button>
          </div>
          <!-- The two fingerprints, side by side. Support spent a week
               on "the error is still there" because nothing anywhere
               said which code was running; one glance answers it now. -->
          <p class="sub mono" id="upd-build" hidden></p>
          <p class="sub" id="upd-repair-hint">${esc(I18N.t("upd.repair_hint"))}</p>
          <div id="upd-result" class="stx-result"></div>
        </div>`)}

      ${block("set-system", I18N.t("host.system"), I18N.t("settings.why_system"), `
        ${licenseCardHtml()}
        ${languageCardHtml()}
        ${expertsCardHtml()}
        ${timezoneCardHtml()}
        <div class="card">
          <h3>${I18N.t("guide.open")}</h3>
          <div class="sys-guides">
            <a class="btn ghost" href="guide.html?v=desk45" target="_blank" rel="noopener">${icon("book")} ${I18N.t("guide.open")}</a>
            <a class="btn ghost" href="guide-backtest.html?v=desk45" target="_blank" rel="noopener">${icon("flask")} ${I18N.t("guide.backtest")}</a>
          </div>
        </div>
        ${/* Restart and Factory reset used to sit here, and were
              removed on request.

              Neither was a setting. Restart was a button that took
              the desk down and brought it back, offered beside
              things like the language and the timezone, where the
              only reason to press it was that something had already
              gone wrong - and the product now restarts itself when
              it genuinely needs to, after an update. Factory reset
              wiped the licence, the users, the database and every
              log behind a text box, one slip away from the ordinary
              settings a trader edits every day.

              Support can still do both: scripts/restart-aurion.cmd
              and the /api/host/* routes are unchanged and are what
              a recovery actually runs. What has gone is a trading
              desk offering to erase itself as a menu item. */ ""}`)}
      </div></div>`;
  },
  about() {
    /* One container.

       It was a centred banner followed by a grid of three cards:
       specs, maker, changelog. Three bordered boxes to hold eleven
       short facts and a paragraph, which is a lot of furniture for
       very little content - and on a phone they stacked into three
       separate scroll-lengths of mostly empty card. The page is one
       panel now, read top to bottom.

       Two things are gone outright. The changelog was a card that
       spent most of its life saying "loading", filled by the update
       check with whatever the server happened to return; what the
       page is actually for is telling you which build you have, and
       the update line above already says whether that build is
       current. And "copy version" copied a string the page prints in
       full two lines further down, in a selectable form, so it was a
       button to do by hand what the hand could already do.

       The desk's live state went in an earlier pass, for the same
       reason: it was the Command centre's job answered on a page
       nobody watches. */
    const ver = S.version || S.snap?.version || S._gateLic?.version || "1.0.0";
    const L = (S.snap && S.snap.license) || {};
    const buildDate = S.buildDate || new Date().toISOString().slice(0, 10);

    /* A fact, stated as a label above its value rather than as a row
       with the two pushed to opposite edges. A justified row cannot
       be centred, and on a phone it strands a short label against a
       long value with a gap of nothing in between. */
    const fact = (k, v, mono) => `<div class="abx-fact">
        <span>${esc(k)}</span>
        <b${mono ? ' class="mono"' : ""}>${esc(v)}</b>
      </div>`;

    return `<div class="cmd about abx">
      <section class="card abx-panel">
        <span class="abx-hero-wash" aria-hidden="true"></span>

        <!-- 1. What this is, and exactly which build of it. -->
        <header class="abx-hero">
          <img class="abx-mark" src="icons/mark.png?v=desk46" alt="AURION" />
          <h2 class="abx-name">AURION <small>${esc(I18N.t("about.product_sub"))}</small></h2>
          <p class="abx-blurb">${I18N.t("about.blurb")}</p>
          <div class="abx-tags">
            <span class="abx-tag mono">v${esc(ver)}</span>
            <span class="abx-tag mono">${esc(buildTag(buildDate, S.buildSeq))}</span>
            <span class="abx-tag${L.premium ? " is-pro" : ""}">${esc(L.premium ? planLabel(L) : "Freemium")}</span>
          </div>
          <div class="abx-acts">
            <button class="btn" id="about-check-update" type="button">${
              icon("refresh")} ${I18N.t("about.check")}</button>
          </div>
          <p class="abx-upd sub">${I18N.t("about.update")}: <b id="about-update-status">${
            I18N.t("about.checking")}</b></p>
        </header>

        <!-- 2. The reference detail, in the same panel. -->
        <div class="abx-facts">
          ${fact(I18N.t("about.product"), "AURION Live Desk")}
          ${fact(I18N.t("about.version"), "v" + ver, true)}
          ${fact(I18N.t("about.build"), buildTag(buildDate, S.buildSeq), true)}
          ${fact(I18N.t("about.license"), L.premium ? planLabel(L) : "Freemium")}
          ${fact(I18N.t("about.language"), I18N.lang.toUpperCase(), true)}
          ${fact(I18N.t("about.support"), "support@axiasoft")}
        </div>

        <!-- 3. Who made it. -->
        <footer class="abx-maker">
          <img src="assets/axiasoft-logo.png?v=desk49" alt="Axiasoft" />
          <b>Axiasoft</b>
          <span class="sub">${I18N.t("about.developer_of")} &middot; ${copyrightYear()}</span>
        </footer>
      </section>
    </div>`;
  },
  profile() {
    /* Rebuilt.

       Four cards, and the last one was doing four unrelated jobs under
       four <h3>s: what plan is active, which plans exist, the pay
       button, and the payment history. Four sections inside one card
       is four sections pretending to be one, and it put "Pay and
       activate" in the middle of a stack rather than at the end of the
       thing it pays for.

       The first card had the same fault in miniature - it was an
       identity banner AND an edit form AND a language switcher AND a
       save button. Who you are and what you would like changed are
       not the same question; the banner states, the form edits.

       Ten inline margins set the vertical rhythm by hand, every one a
       different number. They are gone: spacing is the card's job. */
    const u = S.user || {};
    const L = (S.snap && S.snap.license) || {};
    const paid = Boolean(L.paid || L.developer);
    const initials = String(u.display_name || u.username || "A").replace(/[^A-Za-z0-9\u0600-\u06FF]/g, "").slice(0, 2).toUpperCase() || "A";
    const since = u.created ? String(u.created).slice(0, 10) : "\u2014";
    const last = u.last_login ? String(u.last_login).replace("T", " ").slice(0, 16) : "\u2014";
    const popular = "m6";
    const toman = (rial) => rial ? fmt(rial / 10, 0) : "\u2014";
    const plans = (S.plans || []).map((p) => {
      const on = S._plan === p.id ? " on" : "";
      const pop = p.id === popular ? " popular" : "";
      const per = p.amount && p.days ? fmt((p.amount / 10) / (p.days / 30), 0) : "\u2014";
      return `<button type="button" class="plan-card${on}${pop}" data-plan="${p.id}" aria-pressed="${Boolean(on)}">
        ${p.id === popular ? `<span class="plan-tag">${I18N.t("profile.popular")}</span>` : ""}
        <h4>${esc(p.label)}</h4>
        <div class="plan-price"><b>${toman(p.amount)}</b><small>${I18N.lang === "en" ? "Toman" : I18N.t("profile.per_month")}</small></div>
        <p class="plan-per">${per} \u00b7 ${I18N.t("profile.per_month")}</p>
        <ul>
          <li>${I18N.t("profile.feature_live")}</li>
          <li>${I18N.t("profile.feature_days", { n: p.days })}</li>
          <li>${I18N.t("profile.feature_renew")}</li>
        </ul>
      </button>`;
    }).join("");
    const pays = (S.pays || []).map((p) => `<div class="pay-row"><span>${esc(p.plan)} \u00b7 ${esc(p.status)}</span><b class="mono">${p.amount ? fmt(p.amount / 10, 0) : "\u2014"}</b></div>`).join("");
    const tz = u.timezone || "Asia/Tehran";
    const zones = ["Asia/Tehran", "UTC", "Europe/Berlin", "Europe/London", "Asia/Dubai", "America/New_York"];

    /* A contact line states whether it is there and whether it is
       proven, in words. "Verified" in a different colour is not an
       answer to "is this verified?" for anyone who cannot see the
       colour. */
    const contact = (label, value, none) => `<div class="pfx-row">
        <span>${esc(label)}</span>
        <b>${value ? esc(value) : `<em class="pfx-none">${esc(none)}</em>`}</b>
        ${value ? `<span class="badge-ok">${esc(I18N.t("profile.verified"))}</span>` : ""}
      </div>`;

    const head = (title, why) => `<header class="pfx-head">
        <h3>${esc(title)}</h3>
        ${why ? `<p class="sub">${esc(why)}</p>` : ""}
      </header>`;

    return `<div class="cmd pfx">
      <!-- 1. Who this is. It states; it does not edit. -->
      <header class="card pfx-id">
        <div class="pfx-ava" aria-hidden="true">${esc(initials)}</div>
        <div class="pfx-who">
          <h2 class="pfx-name">${esc(u.display_name || u.username || I18N.t("profile.title"))}</h2>
          <p class="sub">@${esc(u.username || "")}</p>
          <div class="pfx-chips">
            <span class="chip on">${esc(u.role || "trader")}</span>
            <span class="chip">${I18N.t("profile.member")} ${esc(since)}</span>
            <span class="chip">${I18N.t("profile.last_seen")} ${esc(last)}</span>
            <button type="button" class="chip" id="pf-copy">${icon("clipboard")} @${esc(u.username || "")} \u00b7 ${I18N.t("profile.copy")}</button>
          </div>
        </div>
      </header>

      <!-- 2. The two things you come here to change, side by side on a
              desktop. Preferences are harmless and security is not, so
              they do not share a Save button. -->
      <div class="pfx-cols">
        <section class="card">
          ${head(I18N.t("profile.prefs"), I18N.t("profile.why_prefs"))}
          <label class="field"><span>${I18N.t("profile.name")}</span>
            <input id="pf-name" value="${esc(u.display_name || "")}" placeholder="${esc(I18N.t("profile.name_ph"))}" /></label>
          <label class="field"><span>${I18N.t("profile.tz")}</span>
            <select class="ctrl" id="pf-tz">${zones.map((z) => `<option value="${z}" ${z === tz ? "selected" : ""}>${z}</option>`).join("")}</select>
          </label>
          <div class="field">
            <span id="pf-lang-lab">${I18N.t("profile.lang")}</span>
            <div class="lang-pills" id="pf-langs" role="group" aria-labelledby="pf-lang-lab">
              <button type="button" data-lang="en">EN</button>
              <button type="button" data-lang="fa">\u0641\u0627\u0631\u0633\u06cc</button>
              <button type="button" data-lang="ar">\u0627\u0644\u0639\u0631\u0628\u064a\u0629</button>
            </div>
          </div>
          <button class="btn block" id="pf-save" type="button">${I18N.t("profile.save_profile")}</button>

          <hr class="pfx-rule" />
          ${head(I18N.t("profile.identity"))}
          ${contact(I18N.t("profile.gmail"), u.gmail, I18N.t("profile.no_mail"))}
          ${contact(I18N.t("profile.phone"), u.phone, I18N.t("profile.no_phone"))}
        </section>

        <section class="card">
          ${head(I18N.t("profile.security"), I18N.t("profile.why_security"))}
          <label class="field"><span>${I18N.t("profile.current")}</span>
            <input id="pf-cur" type="password" autocomplete="current-password" /></label>
          <label class="field"><span>${I18N.t("profile.next")}</span>
            <input id="pf-next" type="password" autocomplete="new-password" /></label>
          <label class="field"><span>${I18N.t("auth.pass2")}</span>
            <input id="pf-next2" type="password" autocomplete="new-password" /></label>
          <button class="btn block" id="pf-pass" type="button">${I18N.t("profile.password")}</button>

          <hr class="pfx-rule" />
          ${head(I18N.t("profile.totp"))}
          <p class="sub pfx-state ${u.totp_enabled ? "is-on" : "is-off"}">${
            I18N.t(u.totp_enabled ? "profile.totp_on" : "profile.totp_off")}</p>
          ${u.totp_enabled
            ? `<div class="row pfx-acts">
                 <input class="ctrl pf-code" id="pf-td" placeholder="000000" inputmode="numeric"
                        autocomplete="one-time-code" aria-label="${esc(I18N.t("profile.totp_disable"))}" />
                 <button class="btn tiny danger" id="pf-toff" type="button">${I18N.t("profile.totp_disable")}</button>
               </div>`
            : `<button class="btn tiny" id="pf-ton" type="button">${I18N.t("profile.totp_start")}</button>
               <p class="secret-box hidden" id="pf-tsec"></p>
               <div class="row pfx-acts hidden" id="pf-trow">
                 <input class="ctrl pf-code" id="pf-tc" placeholder="000000" inputmode="numeric"
                        autocomplete="one-time-code" aria-label="${esc(I18N.t("profile.totp_confirm"))}" />
                 <button class="btn tiny" id="pf-tok" type="button">${I18N.t("profile.totp_confirm")}</button>
               </div>`}
        </section>
      </div>

      <!-- 3. The plan, as three things rather than one card with four
              headings in it: what is running, what you could move to,
              and what you have already paid. -->
      <section class="card pfx-plan${paid ? "" : " lic-banner"}">
        ${head(I18N.t("profile.current_plan"), I18N.t("profile.why_plan"))}
        <p class="metric">${esc(L.plan_label || L.plan || I18N.t("profile.trial"))}</p>
        <p class="sub">${paid && L.days_left != null ? I18N.t("profile.remaining", { n: L.days_left }) : I18N.t("profile.trial")}</p>
        ${L.expires ? `<p class="sub">${esc(L.expires)}</p>` : ""}
      </section>

      <section class="card">
        ${head(I18N.t(paid ? "profile.renew" : "profile.choose"))}
        <div class="plan-grid" id="plan-grid">${plans || `<p class="sub">${I18N.t("profile.gateway_off")}</p>`}</div>
        <!-- The pay button sits at the end of the thing it pays for,
             not in the middle of a stack with the receipts below it. -->
        <button class="btn block" id="pf-pay" type="button">${I18N.t("profile.pay")}</button>
        <p class="sub" id="pf-pay-msg"></p>
      </section>

      <section class="card">
        ${head(I18N.t("profile.history"))}
        <div id="pf-pays">${pays || `<p class="sub">${I18N.t("profile.pay_none")}</p>`}</div>
      </section>
    </div>`;
  },
};

function metric(key, value, suffix, signed) {
  return `<div class="card"><h3>${I18N.t(key)}</h3><p class="metric mono ${signed?clsPnl(value):""}" data-metric="${key}">${fmt(value)}${suffix ? " " + suffix : ""}</p></div>`;
}
function emptyMini(text) { return `<div class="empty" style="min-height:120px"><p>${text}</p></div>`; }

/**
 * The watchlist beside the chart.
 *
 * It used to be a three-column table of symbol, bid and ask, rendered from
 * two copies of the same template - one for the first paint and one for
 * the tick refresh - which had already drifted apart. It gave no sense of
 * which symbol the chart was showing, cost a round trip to the dropdown to
 * change it, and said nothing a trader actually watches for.
 *
 * Each symbol is now a row you can press to put it on the chart, the
 * current one is marked, and the spread is shown because that is the
 * number that decides whether a setup is worth taking. The arrow is the
 * direction of the last change in the bid, held in `tickMemo` between
 * refreshes - it is measured, not decorative, and a symbol that has not
 * moved since the previous tick gets no arrow at all.
 */
const tickMemo = new Map();

function watchRowsHtml() {
  const ticks = (S.snap && S.snap.ticks) || {};
  const items = liveSymbols().filter((x) => ticks[x.symbol]);
  if (!items.length) return "";
  return items.map((it) => {
    const t = ticks[it.symbol] || {};
    const bid = Number(t.bid), ask = Number(t.ask);
    const prev = tickMemo.get(it.symbol);
    let dir = "";
    if (Number.isFinite(bid) && Number.isFinite(prev)) {
      if (bid > prev) dir = "up";
      else if (bid < prev) dir = "down";
    }
    if (Number.isFinite(bid)) tickMemo.set(it.symbol, bid);
    const spread = (Number.isFinite(bid) && Number.isFinite(ask)) ? ask - bid : null;
    const on = it.symbol === S.symbol;
    return `<button type="button" class="wl-row${on ? " is-on" : ""}" data-wl="${esc(it.symbol)}"
        aria-current="${on ? "true" : "false"}">
      <span class="wl-id">
        <b>${esc(it.symbol)}</b>
        ${it.timeframe ? `<i class="wl-tf">${esc(it.timeframe)}</i>` : ""}
      </span>
      <span class="wl-quote">
        <b class="mono wl-bid ${dir}">${price(bid, it.symbol)}</b>
        <b class="mono wl-ask">${price(ask, it.symbol)}</b>
      </span>
      <!-- The spread keeps the broker's precision while prices get two
           decimals. It is a distance, not a level: rounded to two it
           reads 0.00 on every FX pair, which is not "two decimals", it
           is no information at all. -->
      <span class="mono wl-sp">${spread === null ? "—" : fmt(spread, 5)}</span>
    </button>`;
  }).join("");
}

function watchlistHtml() {
  const rows = watchRowsHtml();
  if (!rows) return emptyMini(I18N.t("status.waiting_ticks"));
  return `<div class="wl">
    <div class="wl-head">
      <span>${I18N.t("markets.symbol")}</span>
      <span class="wl-quote"><i>${I18N.t("markets.bid")}</i><i>${I18N.t("markets.ask")}</i></span>
      <span>${I18N.t("markets.spread")}</span>
    </div>
    <div class="wl-list">${rows}</div>
  </div>`;
}
function shownDir(ai) {
  ai = ai || {};
  if (ai.ready) return ai.direction || "neutral";
  if (ai.display_direction && ai.display_direction !== "neutral") return ai.display_direction;
  if (ai.hint && ai.hint !== "neutral") return ai.hint;
  return ai.direction || "neutral";
}
function dirLabel(d) {
  if (d === "bull") return I18N.t("ai.bull");
  if (d === "bear") return I18N.t("ai.bear");
  return I18N.t("ai.neutral");
}

/* The Intelligence read, in the reader's language.
 *
 * The engine composes three sentences in English and ships them as
 * finished prose: the confidence explainer, the outlook line and the
 * idle/learning reason. On a Persian desk they were the only English
 * left on the screen. They are rebuilt here from the NUMBERS the
 * engine sends alongside the prose, so a translated desk reads
 * Persian and an untranslated field still falls back to the engine's
 * own words rather than to nothing. */
function aiPct(v) {
  return Math.round(Number(v || 0) * 100) + "%";
}
function aiWhyText(st) {
  const why = (st && st.confidence_why) || null;
  if (why && (why.model != null || why.agreement != null)) {
    return I18N.t("ai.why_text", {
      model: aiPct(why.model),
      agree: aiPct(why.agreement),
      dir: dirLabel(shownDir(st)),
    });
  }
  return (why && why.text) || (st && st.reason) || I18N.t("ai.conf_help");
}
function aiReasonText(st) {
  /* "idle" and "waiting" are whole English sentences; everything else
     the engine puts in `reason` is key=value telemetry (model=bull
     p=0.62), which is the same in every language and is left alone. */
  const status = String((st && st.status) || "");
  if (status === "idle") return I18N.t("ai.idle_reason");
  if (status === "waiting") {
    return I18N.t("ai.learning_reason", {
      have: Number((st && st.samples) || 0),
      need: Number((st && st.need) || 0),
    });
  }
  return (st && st.reason) || I18N.t("status.ai_idle");
}
function aiOutlookText(st) {
  const votes = (st && (st.outlook_votes || (st.outlook && st.outlook.votes))) || null;
  if (!votes) return (st && st.outlook_text) || "";
  const pattern = (st.pattern_obj && st.pattern_obj.name) || (typeof st.pattern === "string" ? st.pattern : "");
  return I18N.t("ai.outlook_text", {
    dir: dirLabel(shownDir(st)),
    tf: String(st.timeframe || ""),
    conf: aiPct(st.outlook_strength),
    bull: Number(votes.bull || 0),
    bear: Number(votes.bear || 0),
    pattern: pattern || I18N.t("ai.no_pattern"),
    regime: regLabel(st.regime_obj || st.regime) === "—" ? I18N.t("ai.unknown_regime") : regLabel(st.regime_obj || st.regime),
  });
}

// --- Per-chart AI direction slider (manual left/right, never auto-advances) --
// With several EA charts attached the AI judges every chart independently; the
// engine ships one state per symbol (ai_by_symbol) so here we build one slide
// per live chart. v54: each slide now contains direction + regime_obj + features
// merged, and intelligence view features follow the selected chart.
function aiPerSymbol() {
  const out = {};
  const list = S.snap && S.snap.ai_by_symbol;
  (Array.isArray(list) ? list : []).forEach((st) => { if (st && st.symbol) out[String(st.symbol)] = st; });
  return out;
}
function aiSlides() {
  const agents = liveAgents();
  const global = (S.snap && S.snap.ai) || {};
  if (!agents.length) return [{ symbol: String(global.symbol || ""), timeframe: String(global.timeframe || ""), state: global }];
  const per = aiPerSymbol();
  return agents.map((a) => {
    const st = per[a.symbol] || (String(global.symbol || "") === a.symbol ? global : null);
    // Normalize enriched fields: by_symbol entries now carry regime_obj/pattern_obj/features
    // but older entries or global fallback may still use string regime.
    return {
      symbol: a.symbol,
      timeframe: a.timeframe || "",
      state: st,
    };
  });
}
function currentAiSlideState() {
  const slides = aiSlides();
  const idx = (S.aiSlide | 0) >= slides.length ? 0 : (S.aiSlide | 0);
  return (slides[idx] && slides[idx].state) || (S.snap && S.snap.ai) || {};
}
/* The "live outlook" slider that used to sit at the top of the Command
   centre is gone, and so are currentOlSlideState() and
   outlookSlideInnerHtml() with it. The slider's own machinery
   (chartSliderHtml / bindChartSlider / paintChartSlider) stays - the
   Intelligence view still uses it for the "ai" kind. */
function sliderIndexKey(kind) { return kind === "ol" ? "olSlide" : "aiSlide"; }
// Generic per-chart slider (ai = direction hero, ol = command outlook).
// Manual only: prev/next buttons and dot jumps — deliberately NO timer.
function chartSliderHtml(kind, renderInner) {
  const slides = aiSlides();
  const prop = sliderIndexKey(kind);
  if ((S[prop] | 0) >= slides.length) S[prop] = Math.max(0, slides.length - 1);
  const idx = S[prop] | 0;
  const first = slides[0] || { symbol: "", timeframe: "", state: (S.snap && S.snap.ai) || {} };
  if (slides.length < 2) {
    return `<div class="chart-stage" id="${kind}-slide-stage">${renderInner(first)}</div>`;
  }
  return `<div class="chart-slider">
    <button type="button" class="btn tiny ghost chart-nav" id="${kind}-prev" title="${I18N.t("ai.prev_chart")}" aria-label="${I18N.t("ai.prev_chart")}">‹</button>
    <div class="chart-stage" id="${kind}-slide-stage">${renderInner(slides[idx] || first)}</div>
    <button type="button" class="btn tiny ghost chart-nav" id="${kind}-next" title="${I18N.t("ai.next_chart")}" aria-label="${I18N.t("ai.next_chart")}">›</button>
  </div>
  <div class="chart-dots" id="${kind}-dots">${slides.map((s, i) => `<button type="button" class="chart-dot ${i === idx ? "on" : ""}" data-i="${i}" title="${esc(s.timeframe ? s.symbol + " · " + s.timeframe : s.symbol)}" aria-label="${esc(s.symbol)}"></button>`).join("")}</div>`;
}
function paintChartSlider(kind, renderInner, animDir) {
  const stage = $(kind + "-slide-stage");
  if (!stage) return;
  const prop = sliderIndexKey(kind);
  const slides = aiSlides();
  if ((S[prop] | 0) >= slides.length) S[prop] = Math.max(0, slides.length - 1);
  stage.innerHTML = renderInner(slides[S[prop] | 0] || { symbol: "", timeframe: "", state: (S.snap && S.snap.ai) || {} });
  if (animDir) {
    stage.classList.remove("sw-next", "sw-prev");
    void stage.offsetWidth; // restart the transition animation
    stage.classList.add(animDir > 0 ? "sw-next" : "sw-prev");
    setTimeout(() => stage.classList.remove("sw-next", "sw-prev"), 380);
  }
  document.querySelectorAll("#" + kind + "-dots .chart-dot").forEach((el) => el.classList.toggle("on", Number(el.dataset.i) === (S[prop] | 0)));
}
function stepChartSlider(kind, delta, jumpTo, renderInner) {
  const slides = aiSlides();
  if (slides.length < 2) return;
  const prop = sliderIndexKey(kind);
  const prev = S[prop] | 0;
  const n = slides.length;
  const want = typeof jumpTo === "number" ? jumpTo : prev + delta;
  S[prop] = ((want % n) + n) % n;
  const anim = typeof jumpTo === "number" ? (S[prop] > prev ? 1 : -1) : Math.sign(delta);
  paintChartSlider(kind, renderInner, anim);
  // v54: when intelligence slider changes, immediately refresh per-chart features/regime display
  if (kind === "ai" && S.view === "intelligence") {
    try {
      const ai = currentAiSlideState() || {};
      const featBox = $("ai-feat");
      if (featBox) {
        const feats = ai.features || {};
        if (Object.keys(feats).length) {
          featBox.innerHTML = Object.entries(feats).slice(0,18).map(([k,v])=>`<span>${esc(k)}</span><b class="mono">${fmt(v,5)}</b>`).join("");
        }
      }
      const rgEl = $("ai-regime");
      if (rgEl) rgEl.textContent = regLabel(ai.regime_obj || ai.regime);
      const patEl = $("ai-pattern");
      if (patEl) {
        const pat = ai.pattern_obj || ai.pattern;
        patEl.textContent = typeof pat === "string" ? pat : (pat?.name || "—");
      }
      const symEl = $("ai-feat-sym");
      if (symEl) symEl.textContent = ai.symbol || "";
      const why = $("ai-why");
      if (why) why.textContent = aiWhyText(ai);
      const samp = $("ai-samples");
      if (samp) samp.textContent = String(ai.samples || 0);
    } catch {}
    /* The live analysis sits directly under this slider and describes
       whichever chart it is on, so it moves with the arrows. Kept out
       of the try above: a failure painting one of those small fields
       must not be what stops the main card following the arrow. */
    try { patchAnalysisCard(); } catch {}
  }
}
function bindChartSlider(kind, renderInner) {
  const prev = $(kind + "-prev");
  const next = $(kind + "-next");
  if (prev) prev.onclick = () => stepChartSlider(kind, -1, undefined, renderInner);
  if (next) next.onclick = () => stepChartSlider(kind, 1, undefined, renderInner);
  $(kind + "-dots")?.querySelectorAll(".chart-dot").forEach((el) => { el.onclick = () => stepChartSlider(kind, 0, Number(el.dataset.i), renderInner); });
  // Touch swipe support — RTL aware: swipe left = next in LTR, prev in RTL
  const stage = $(kind + "-slide-stage");
  if (stage && !stage._swipeBound) {
    stage._swipeBound = true;
    let x0 = 0, y0 = 0, dx = 0, touching = false;
    stage.addEventListener("touchstart", (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      touching = true;
      dx = 0;
    }, {passive: true});
    stage.addEventListener("touchmove", (e) => {
      if (!touching || !e.touches[0]) return;
      dx = e.touches[0].clientX - x0;
    }, {passive: true});
    stage.addEventListener("touchend", (e) => {
      if (!touching) return;
      touching = false;
      const dy = (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : y0) - y0;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) return; // vertical scroll
      if (Math.abs(dx) < 42) return;
      const rtl = document.documentElement.dir === "rtl";
      const dir = dx < 0 ? 1 : -1;
      const step = rtl ? -dir : dir;
      stepChartSlider(kind, step, undefined, renderInner);
    }, {passive: true});
  }
}
function aiSlideInnerHtml(slide) {
  const st = slide.state || null;
  const has = Boolean(st && (st.symbol || st.reason || st.ready));
  const d = has ? shownDir(st) : "neutral";
  const p = Math.round(((has ? st.confidence : 0) || 0) * 100);
  const ready = Boolean(has && st.ready);
  const title = slide.symbol ? (slide.timeframe ? slide.symbol + " · " + slide.timeframe : slide.symbol) : I18N.t("ai.title");
  const reason = !has ? I18N.t("ai.no_chart_data") : aiReasonText(st);
  // v54 merged: direction + regime per chart separate
  const regime = st && (st.regime_obj || st.regime);
  const pattern = st && (st.pattern_obj || st.pattern);
  const regimeLabel = regime ? regLabel(typeof regime === "string" ? {name: regime} : regime) : "—";
  const patternLabel = pattern ? (typeof pattern === "string" ? pattern : (pattern.name || "—")) : "—";
  const outlookStrength = st ? (st.outlook_strength != null ? Math.round(st.outlook_strength*100) : p) : 0;
  const outlookTxt = st ? aiOutlookText(st) : "";
  return `<div class="ai-hero">
    <div>
      <h3>${I18N.t("ai.direction")}<span class="slide-sym mono">${esc(title)}</span></h3>
      <p class="metric ${d === "bull" ? "up" : d === "bear" ? "down" : ""}" id="ai-dir">${dirLabel(d)}${ready ? "" : `<span class="badge-hint" id="ai-badge">${I18N.t("ai.untrained")}</span>`}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0">
        <span class="pill ${d === "bull" ? "ok" : d === "bear" ? "no" : "ghost"}" id="ai-dir-pill">${dirLabel(d)} · ${p}%</span>
        <span class="pill ghost" id="ai-regime-pill">${I18N.t("ai.regime")}: ${esc(regimeLabel)}</span>
        <span class="pill ghost" id="ai-pattern-pill">${I18N.t("ai.pattern")}: ${esc(patternLabel)}</span>
        ${outlookStrength ? `<span class="pill ghost">${I18N.t("ai.outlook")} ${outlookStrength}%</span>` : ""}
      </div>
      <p class="sub" id="ai-reason">${esc(reason)}</p>
      ${outlookTxt ? `<p class="sub" style="opacity:.8">${esc(outlookTxt)}</p>` : ""}
    </div>
    <div class="gauge" id="ai-gauge" style="--p:${p}"><b class="mono">${p}%</b></div>
  </div>`;
}
function regLabel(r) {
  if (!r) return "—";
  const n = typeof r === "string" ? r : (r.name || "");
  if (n === "trend_up") return I18N.t("ai.trend_up");
  if (n === "trend_down") return I18N.t("ai.trend_down");
  if (n === "range") return I18N.t("ai.range");
  if (n === "unknown" || !n) return "—";
  return n;
}
/* Market-session banner. Answers "why did nothing trade?" before the user has
 * to ask: on Saturday/Sunday the desk says the market is shut, not that the
 * robot is broken. */
function marketBanner() {
  const m = S.snap && S.snap.market;
  if (!m) return "";
  // A news freeze outranks everything else: "no trade right now" has a
  // different cause when a high-impact release is inside the blackout window.
  const news = m.news || {};
  if (news.active) {
    const what = String(news.event || "").replace(/^news blackout\s*/i, "");
    return `<div class="tape-banner is-news">${esc(I18N.t("status.news_blackout", { event: what || I18N.t("calendar.untitled") }))}</div>`;
  }
  if (m.trading_allowed) return "";
  // Past 17:00 New York on Friday the market simply is closed — there is no
  // separate "friday close" state to announce any more.
  return `<div class="tape-banner is-closed">${esc(
    I18N.t("status.market_weekend", { day: I18N.t(`calendar.weekday_${m.weekday_key}`) }),
  )}</div>`;
}

function tapeBanner() {
  const mode = tapeMode();
  const bt = S.backtest || S.snap?.backtest || {};
  if (bt.running) {
    return `<div class="tape-banner is-backtest" id="tape-banner">${I18N.t("tape.running")}</div>`;
  }
  // Backtest has its own tab now.  The banner belongs there - showing it on
  // the history tab was leftover from when backtest lived inside history.
  if (mode === "tester" || (bt.mode === "backtest" && bt.ok && S.view === "backtest")) {
    return `<div class="tape-banner is-backtest" id="tape-banner">${I18N.t("tape.showing_backtest")}</div>`;
  }
  if (mode === "live") return ""; // chart names live inside the outlook slider now — no banner needed
  return `<div class="tape-banner is-idle" id="tape-banner">${I18N.t("tape.waiting")}</div>`;
}
/* aiBlock() lived here. It rendered a single AI bias with no symbol
   attached, which on a multi-chart desk is a direction without a subject.
   The Intelligence view renders the same data per chart, labelled, so this
   one was deleted rather than relocated. */
function posProfitPct(r) {
  if (r && r.profit_pct !== undefined && r.profit_pct !== null && r.profit_pct !== "") return Number(r.profit_pct);
  const o = Number(r && r.price_open), c = Number(r && r.price_current);
  if (!(o > 0) || !(c > 0)) return null;
  const raw = (c - o) / o * 100;
  return String(r.type || "").toLowerCase() === "sell" ? -raw : raw;
}
/**
 * One cell's text, for both the initial render and the live patch.
 *
 * It lived twice - once in table() and once in paintPositions() - and the
 * two copies formatted a different set of columns, so a price rendered with
 * five decimals on load and with however many the engine sent on the first
 * tick after it. Shared now, because a number that changes shape when it
 * updates is read as a number that changed.
 */
const CELL_PRICE = ["price", "price_open", "price_current", "price_close", "sl", "tp"];
const CELL_MONEY = ["profit", "net", "swap", "commission", "fees"];
/* Columns holding an instant rather than a quantity.

   These fell through to String(v), so the history ledger printed
   "2026-10-31T15:45:00Z" in two of its first three columns - the raw
   transport format, complete with the T and the Z, in the table a trader
   is meant to read against their MT5 statement. btWhen() already renders
   these properly for the backtest's own trade table; the history table
   simply never called it. */
const CELL_TIME = ["ts", "ts_open", "time", "time_open", "time_close"];

function cellText(k, v, symbol) {
  if (k === "profit_pct") {
    return (v === null || v === undefined || Number.isNaN(Number(v))) ? "—" : fmt(v, 2) + "%";
  }
  if (k === "strategy") return strategyLabel(v);
  if (v === "" || v === null || v === undefined) return "—";
  if (CELL_TIME.includes(k)) return btWhen(v);
  if (k === "volume") return fmt(v, 2);
  if (CELL_PRICE.includes(k)) return price(v, symbol);
  if (CELL_MONEY.includes(k)) return fmt(v, 2);
  return String(v);
}
/** Columns where a minus sign means something and should be coloured. */
function cellSigned(k) {
  return k === "profit" || k === "profit_pct" || k === "net" ||
         k === "swap" || k === "commission";
}
function table(rows, keys, closable) {
  /* scope="col" on every header. Without it a screen reader reading a
     positions row cell by cell announces the value and not which
     column it came from, which on a table of eight numeric columns
     is the whole of the information. */
  const label = (k) => (I18N.t("table." + k) !== "table." + k ? I18N.t("table." + k) : k);
  const head = keys.map((k) => `<th scope="col">${label(k)}</th>`).join("");
  const body = rows.map((r) => `<tr data-ticket="${r.ticket || ""}">${keys.map((k) => {
    const v = k === "profit_pct" ? posProfitPct(r) : r[k];
    // Every money column is signed, not just profit. A swap of -4.10 shown
    // in the same colour as a profit of 4.10 is a column the eye skips.
    const c = cellSigned(k) ? clsPnl(v) : "";
    const text = cellText(k, v, r.symbol);
    /* The column name travels with the cell.
       Below 760 the table stacks and the header row goes away, and a
       bare column of numbers with no names is not a smaller table, it
       is an unreadable one. The label is drawn from this attribute by
       CSS rather than injected as an element, because paintPositions
       updates cells with textContent on every tick - which would wipe
       a real label out of the DOM and leave the first paint looking
       correct and every one after it wrong. */
    return `<td class="mono ${c}" data-k="${k}" data-label="${esc(label(k))}">${text}</td>`;
  }).join("")}${closable ? `<td class="c-act"><button class="btn tiny ghost" type="button" data-close="${r.ticket}">${I18N.t("exec.close")}</button></td>` : ""}</tr>`).join("");
  // A colgroup, so the CSS can fix the column widths. Without declared
  // widths a fixed-layout table divides itself evenly, and with no fixed
  // layout at all the columns re-measure on every price tick and the row
  // shifts under the pointer.
  const cols = keys.map((k) => `<col class="c-${esc(k)}">`).join("") + (closable ? `<col class="c-close">` : "");
  return `<div class="table-wrap"><table><colgroup>${cols}</colgroup><thead><tr>${head}${closable ? `<th scope="col"><span class="sr-only">${esc(I18N.t("exec.close"))}</span></th>` : ""}</tr></thead><tbody>${body}</tbody></table></div>`;
}
/* Arm the card's "Flatten all" once there is a book to flatten, and
   wire it the first time.

   Found from the list rather than by id because all three cards would
   otherwise need three ids for one control, and the next card copied
   from them would quietly get a dead button. It is bound once - the
   list repaints on every tick, and rebinding on each would stack
   handlers until one press asked the question ten times.

   Disabled rather than hidden: the card does not reshuffle the moment
   the last trade closes, and the control still says where the account
   stands. It is also re-disabled while the request is in flight, so a
   second press cannot send a second flatten against a book the first
   one is already closing. */
function armCardFlatten(box, n) {
  const btn = box.closest(".card")?.querySelector("[data-flatten]");
  if (!btn) return;
  btn.disabled = n === 0;
  if (btn.dataset.bound === "1") return;
  btn.dataset.bound = "1";
  btn.onclick = async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await flattenAll("positions-card"); } finally { btn.disabled = !box.querySelector(".tvp-row:not(.tvp-head)"); }
  };
}

function paintPositions(boxId, rows, closable) {
  /* The three "open positions" cards - the Command Centre's, the
     Markets page's and the Execution one's - draw the EA chart's own
     position rows now, from the same positionsListHtml() the chart
     desk and the chart cards use.

     They were wide tables: ten columns on the Command Centre's,
     nine on the Markets one, each with its own column list, and the
     same trade read differently in all three. On a phone the table
     became a stack of labelled lines, which worked, but it was a
     second answer to a question the chart desk had already answered
     once. One row shape, learned once, wherever a position is shown.

     Nothing here opens or closes. The chart desk's dock is a drawer
     because it is taking room from a chart; a card has nothing to
     give back, so the list is simply always there. */
  const box = $(boxId);
  if (!box) return;
  armCardFlatten(box, rows.length);
  if (!rows.length) {
    box.dataset.sig = "";
    box.innerHTML = emptyMini(I18N.t("status.no_positions"));
    return;
  }
  const sig = rows.map((r) => String(r.ticket || "") + ":" + String(r.strategy || "")).join(",");
  if (box.dataset.sig === sig && box.querySelector(".tvp-list")) {
    /* Same trades, moved prices. Rewriting the figures in place keeps
       the close buttons, their handlers and the pane's scroll offset,
       which a full re-render on every tick would all discard. */
    rows.forEach((r) => {
      const row = box.querySelector(`.tvp-row[data-ticket="${r.ticket}"]`);
      if (!row) return;
      const put = (sel, text, signed) => {
        const el = row.querySelector(sel);
        if (!el) return;
        if (el.textContent !== text) el.textContent = text;
        if (signed) {
          const v = Number(r.profit);
          el.classList.toggle("up", v > 0);
          el.classList.toggle("down", v < 0);
        }
      };
      const pl = Number(r.profit);
      put(".tvp-pl", Number.isFinite(pl) ? (pl > 0 ? "+" : "") + fmt(pl, 2) : "—", true);
      put(".tvp-sl", r.sl ? price(r.sl, r.symbol) : "—");
      put(".tvp-tp", r.tp ? price(r.tp, r.symbol) : "—");
      put(".tvp-vol", fmt(r.volume, 2));
    });
    return;
  }
  box.dataset.sig = sig;
  box.innerHTML = `<div class="pos-pane">${positionsListHtml(rows, [])}</div>`;
  if (closable) bindCloseButtons(box);
}
/* ------------------------------------------------- prices, as they move
 *
 * Reported: "the live price of each symbol has to be correct and in
 * the moment, the same as MetaTrader - it is shown much slower."
 *
 * The ticks were already arriving on the socket. What they did not do
 * was reach the screen: the watchlist was only ever redrawn by the
 * refresh pass, which runs when an `account` or `positions` message
 * happens to come in or when the twelve second poll lands. A price
 * that arrived five times a second was therefore shown once a second
 * at best, in steps, and behind the terminal.
 *
 * Two things change here. A tick repaints its own row the moment it
 * lands, and the repaint is a text update on the row that is already
 * there rather than a rebuild of the whole list - which is also why
 * it can be done on every tick without the list flickering, losing
 * the hover, or costing a layout of everything on the page.
 */
function watchRowEl(symbol) {
  if (!symbol) return null;
  try {
    return document.querySelector(`.wl-row[data-wl="${CSS.escape(String(symbol))}"]`);
  } catch (e) {
    return null;
  }
}

/** One symbol's prices, written into the row it already has. */
function patchWatchRow(symbol) {
  const row = watchRowEl(symbol);
  if (!row) return false;
  const t = (S.snap && S.snap.ticks && S.snap.ticks[symbol]) || null;
  if (!t) return false;
  const bid = Number(t.bid);
  const ask = Number(t.ask);
  const bidEl = row.querySelector(".wl-bid");
  const askEl = row.querySelector(".wl-ask");
  const spEl = row.querySelector(".wl-sp");
  if (bidEl) {
    const prev = tickMemo.get(symbol);
    bidEl.classList.remove("up", "down");
    if (Number.isFinite(bid) && Number.isFinite(prev) && bid !== prev) {
      bidEl.classList.add(bid > prev ? "up" : "down");
    }
    const text = price(bid, symbol);
    if (bidEl.textContent !== text) bidEl.textContent = text;
  }
  if (Number.isFinite(bid)) tickMemo.set(symbol, bid);
  if (askEl) {
    const text = price(ask, symbol);
    if (askEl.textContent !== text) askEl.textContent = text;
  }
  if (spEl) {
    const spread = (Number.isFinite(bid) && Number.isFinite(ask)) ? ask - bid : null;
    /* .wl-sp keeps the broker's precision: it is a distance, not a
       level, and rounded to the desk's two decimals it reads 0.00 on
       every FX pair. Same rule as the template it patches. */
    const text = spread === null ? "\u2014" : fmt(spread, 5); // wl-sp
    if (spEl.textContent !== text) spEl.textContent = text;
  }
  return true;
}

/**
 * The watchlist: rebuilt only when the SYMBOLS change.
 *
 * It used to be `box.innerHTML = watchlistHtml()` on every refresh,
 * which on a desk with an expert attached is once a second: the whole
 * list thrown away and parsed again to change two numbers in it.
 */
function paintWatchlist() {
  const box = $("live-ticks");
  if (!box) return;
  const ticks = (S.snap && S.snap.ticks) || {};
  const symbols = liveSymbols().map((x) => x.symbol).filter((sym) => ticks[sym]);
  const key = symbols.join(",") + "|" + I18N.lang;
  if (key !== S._wlKey || !box.querySelector(".wl-list")) {
    S._wlKey = key;
    box.innerHTML = symbols.length ? watchlistHtml() : emptyMini(I18N.t("status.waiting_ticks"));
    return;
  }
  for (const sym of symbols) patchWatchRow(sym);
}

/** Everything on screen that shows this symbol's price, now. */
function paintLivePrice(symbol) {
  if (!symbol) return;
  patchWatchRow(symbol);
  if (symbol === S.symbol) {
    const lbl = $("tick-lbl");
    if (lbl) {
      const text = tickLabel();
      if (lbl.textContent !== text) lbl.textContent = text;
    }
  }
}

function tickLabel() {
  const t = S.snap?.ticks?.[S.symbol];
  if (!t) return "";
  return `${S.symbol}  ${price(t.bid, S.symbol)} / ${price(t.ask, S.symbol)}`;
}
async function fillHostTerm() {
  const box = $("term");
  if (!box) return;
  const tab = S.termTab || "live";
  if (tab === "live") {
    box.innerHTML = renderLogs($("log-q")?.value || "");
    return;
  }
  if (tab === "robot") {
    box.innerHTML = renderRobotLogs($("log-q")?.value || "");
    box.scrollTop = box.scrollHeight;
    return;
  }
  try {
    const r = await API.get("/api/host-logs");
    let text = (r && r.data && r.data[tab]) || "";
    if (tab === "engine" && !String(text).trim()) {
      const ring = await API.get("/api/logs?limit=400");
      const rows = ring.data || [];
      text = rows.map((l) => `${l.ts || ""} [${l.level || "info"}] ${l.message || ""}`).join("\n");
    }
    if (!String(text).trim()) {
      box.innerHTML = `<div class="l-info">${I18N.t("terminal.empty_host")}</div>`;
      return;
    }
    box.textContent = text;
    box.scrollTop = box.scrollHeight;
  } catch {
    box.innerHTML = `<div class="l-error">${I18N.t("errors.generic")}</div>`;
  }
}

function renderLogs(filter = "") {
  const q = filter.toLowerCase();
  return (S.logs || []).filter((l) => JSON.stringify(l).toLowerCase().includes(q)).slice(-400).map((l) => {
    const msg = l.message || (l.lang_key && I18N.t(l.lang_key)) || "";
    return `<div class="l-${l.level||"info"}"><span class="ts">${l.ts || ""}</span>${esc(msg)}</div>`;
  }).join("");
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;" }[c])); }

function pushRobotLocal(level, message) {
  const item = { ts: new Date().toISOString(), level, message, channel: "robot" };
  S.robotLogs = (S.robotLogs || []).concat(item).slice(-600);
  const box = $("robot-term") || (S.view === "terminal" && S.termTab === "robot" ? $("term") : null);
  if (box) {
    box.innerHTML = renderRobotLogs($("log-q")?.value || "");
    box.scrollTop = box.scrollHeight;
  }
}
async function restartSystem() {
  const ok = await askConfirm({
    title: I18N.t("host.restart"),
    body: I18N.t("host.restart_confirm"),
    ok: I18N.t("host.restart"),
    cancel: I18N.t("common.cancel"),
  });
  if (!ok) return;
  toast(I18N.t("host.restarting"));
  try {
    const r = await API.post("/api/host/restart", {});
    if (!r.ok) return toast(errText(r));
  } catch (err) {
    toast((err && err.message) || I18N.t("errors.generic"));
    return;
  }
  setTimeout(() => { location.href = "/?v=" + Date.now(); }, 3500);
}
async function factoryReset() {
  const typed = String($("factory-confirm")?.value || "").trim().toUpperCase();
  if (typed !== "FACTORY") {
    toast(I18N.t("host.factory_type"));
    return;
  }
  const ok = await askConfirm({
    title: I18N.t("host.factory"),
    body: I18N.t("host.factory_confirm"),
    ok: I18N.t("host.factory_go"),
    cancel: I18N.t("common.cancel"),
    danger: true,
  });
  if (!ok) return;
  toast(I18N.t("host.factory_going"));
  try {
    const r = await API.post("/api/host/factory-reset", { confirm: "FACTORY" });
    if (!r.ok) return toast(errText(r));
  } catch (err) {
    toast((err && err.message) || I18N.t("errors.generic"));
    return;
  }
  API.setToken("");
  setTimeout(() => { location.href = "/?factory=1&v=" + Date.now(); }, 4000);
}

/**
 * The Telegram page, as a customer sees it.
 *
 * Everything that belongs to whoever *operates* the bot has been taken out:
 * the on/off switch, the running state, the note about where the token comes
 * from, and the bot's message language. None of that is this user's to
 * decide - one desk cannot turn the service on for everybody, and a customer
 * should not be told how the credential is provisioned. It lives in the
 * separate admin panel, which already has its own tooling under admin/.
 *
 * What is left is the whole of the customer's side of it: the code they send
 * to the bot to attach their own Telegram account, the accounts currently
 * attached, and what those accounts are sent.
 */
function telegramPanelHtml() {
  const tg = (S.snap && S.snap.telegram) || {};
  const chats = Array.isArray(tg.chats) ? tg.chats : [];
  const openOn = tg.notify_open !== false;
  const closeOn = tg.notify_close !== false;
  const code = S._tgCode || "";
  const botName = tg.username ? "@" + tg.username : "";

  const chatHtml = chats.length
    ? `<ul class="tg-chats">${chats.map((c) => {
        const label = [c.name, c.username ? "@" + c.username : ""].filter(Boolean).join(" · ") || ("#" + c.id);
        return `<li><span class="tg-who"><b>${esc(label)}</b><small class="mono">${esc(c.id)}</small></span>
          <button type="button" class="btn tiny ghost" data-tg-unlink="${esc(c.id)}">${I18N.t("telegram.unlink")}</button></li>`;
      }).join("")}</ul>`
    : `<p class="sub">${I18N.t("telegram.no_chat")}</p>`;

  return `<div class="card tg-pair-card">
      <h3 class="card-h">${I18N.t("telegram.pair")}</h3>
      <p class="sub">${I18N.t("telegram.pair_hint")}${botName ? ` <b class="mono">${esc(botName)}</b>` : ""}</p>
      <div class="tg-code" data-empty="${code ? "0" : "1"}">
        <b class="mono" id="tg-code">${esc(code || "······")}</b>
        <button type="button" class="btn tiny ghost" id="tg-copy"${code ? "" : " disabled"}>${I18N.t("common.copy")}</button>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="tg-pair" type="button">${I18N.t("telegram.pair_go")}</button>
        <button class="btn ghost" id="tg-test" type="button"${chats.length ? "" : " disabled"}>${I18N.t("telegram.test")}</button>
      </div>
      <p class="sub" id="tg-msg"></p>
      ${tg.running === false ? `<p class="sub lock-note">${I18N.t("telegram.offline_note")}</p>` : ""}
    </div>

    <div class="card" style="margin-top:14px">
      <h3 class="card-h">${I18N.t("telegram.chats")}</h3>
      <p class="sub">${I18N.t("telegram.chats_hint")}</p>
      ${chatHtml}
    </div>

    <div class="card" style="margin-top:14px">
      <h3 class="card-h">${I18N.t("telegram.notify_title")}</h3>
      ${switchRow({ id: "tg-open", title: I18N.t("telegram.notify_open"), on: openOn })}
      <hr class="set-rule" />
      ${switchRow({ id: "tg-close", title: I18N.t("telegram.notify_close"), on: closeOn })}
      <button class="btn block" id="tg-save" type="button" style="margin-top:12px">${I18N.t("telegram.save")}</button>
    </div>`;
}

function bindTelegramPanel() {
  const op = $("tg-open");
  if (op) op.onclick = () => paintSwitch(op, !op.classList.contains("on"));
  const cl = $("tg-close");
  if (cl) cl.onclick = () => paintSwitch(cl, !cl.classList.contains("on"));
  const save = $("tg-save");
  if (save) save.onclick = async () => {
    /* Only this user's own preferences are sent. No token, because it is
       provisioned in the source; no enabled flag, because the service is
       not one desk's to switch off for everyone; and the language follows
       the desk rather than being a second place to choose it. */
    const r = await API.post("/api/telegram", {
      language: I18N.lang || "fa",
      notify_open: Boolean($("tg-open")?.classList.contains("on")),
      notify_close: Boolean($("tg-close")?.classList.contains("on")),
    });
    const msg = $("tg-msg");
    const text = r.ok ? I18N.t("telegram.saved") : (errText(r));
    if (msg) msg.textContent = text;
    toast(text);
    if (r.ok) {
      S.snap = S.snap || {};
      S.snap.telegram = r.telegram || (r.data && r.data.telegram) || r.data || S.snap.telegram;
      await reloadSettings();
    }
  };
  const pair = $("tg-pair");
  if (pair) pair.onclick = async () => {
    const r = await API.post("/api/telegram/pair", {});
    if (!r.ok) return toast(errText(r));
    S._tgCode = r.code || (r.data && r.data.code) || "";
    const box = $("tg-code");
    if (box) box.textContent = S._tgCode || "······";
    const wrap = box && box.closest(".tg-code");
    if (wrap) wrap.dataset.empty = S._tgCode ? "0" : "1";
    const copy = $("tg-copy");
    if (copy) copy.disabled = !S._tgCode;
    toast(I18N.t("telegram.code") + " " + S._tgCode);
  };
  const copyBtn = $("tg-copy");
  if (copyBtn) copyBtn.onclick = async () => {
    if (!S._tgCode) return;
    try { await navigator.clipboard.writeText(S._tgCode); } catch { /* no clipboard */ }
    copyBtn.textContent = I18N.t("common.copied");
    setTimeout(() => { copyBtn.textContent = I18N.t("common.copy"); }, 1600);
  };
  const test = $("tg-test");
  if (test) test.onclick = async () => {
    const r = await API.post("/api/telegram/test", {});
    if (!r.ok) {
      const err = r.error === "no_chat" ? I18N.t("telegram.need_chat") : (r.error === "disabled" ? I18N.t("telegram.stopped") : (errText(r)));
      toast(err);
      return;
    }
    toast(I18N.t("telegram.test_ok"));
  };
  document.querySelectorAll("[data-tg-unlink]").forEach((b) => {
    b.onclick = async () => {
      const r = await API.post("/api/telegram/unlink", { chat_id: b.getAttribute("data-tg-unlink") });
      if (!r.ok) return toast(errText(r));
      await reloadSettings();
    };
  });
}

/**
 * The expert card's two jobs: hand over the file, and carry the warning
 * from the last update forward.
 *
 * Saving the .mq5 from here matters more than it looks. The alternative
 * instruction is "find the AURION folder on disk, then find engine/ea" -
 * which is where people give up, keep the old expert attached, and then
 * report that the desk is behaving strangely.
 */
async function bindExpertsCard() {
  document.querySelectorAll("[data-ea-save]").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.getAttribute("data-ea-save") || "bridge";
      const r = await API.get("/api/experts/source?id=" + encodeURIComponent(id));
      if (!r.ok || !r.data || !r.data.source) return toast(I18N.t("ea.save_failed"));
      const blob = new Blob([r.data.source], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = r.data.file || "AurionBridge.mq5";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(I18N.t("ea.saved", { file: r.data.file || "" }));
    };
  });

  // Did the last update change the experts? If it did, say so here as
  // well as in the update panel - this is the card the user will be on
  // when they go to do something about it.
  const note = document.getElementById("ea-upd-note");
  if (!note) return;
  /* Asked once per session. This card is now repainted every time a
     chart appears or goes away (patchExpertsCard), and the answer to
     "did the last update change the experts" does not change while the
     app is running. */
  if (S._eaUpdNote !== undefined) {
    if (S._eaUpdNote) { note.hidden = false; note.textContent = S._eaUpdNote; }
    return;
  }
  try {
    const st = await API.get("/api/system/update/state");
    const last = st && st.data && st.data.last_applied;
    S._eaUpdNote = "";
    if (last && last.ea_changed) {
      note.hidden = false;
      note.textContent = I18N.t("ea.changed_by_update", {
        v: String(last.version || ""),
        n: String((last.ea_files || []).length || 2),
      });
      S._eaUpdNote = note.textContent;
    }
  } catch {}
}

/**
 * A size, in the largest unit that leaves a number a person can hold.
 *
 * Bytes for the very small, then KB/MB/GB with one decimal - "1.2 MB",
 * not "1264238 bytes". Zero and anything unreadable answer with a dash
 * rather than with "0 B", which would read as a claim.
 */
function fmtBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "\u2014";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let x = v;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
  return fmtNum(x, i === 0 ? 0 : (x < 10 ? 1 : 0)) + " " + units[i];
}

/**
 * When something last happened, in the reader's own calendar and clock.
 *
 * The panel used to print the ISO string the engine stores -
 * "2026-11-03T18:04:11.221Z" - which is the right thing to keep and the
 * wrong thing to show, and in Persian it also dragged a Latin run through
 * a right-to-left line.
 */
function updWhen(iso) {
  const raw = String(iso || "").trim();
  if (!raw) return I18N.t("upd.never_checked");
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  try {
    return d.toLocaleString(I18N.locale(), { dateStyle: "medium", timeStyle: "short" });
  } catch (e) {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

/**
 * The offer itself: what is available, and the button that installs it.
 *
 * There were two renderings of this and only one of them could act.
 * Pressing "Check for updates" produced a card with a download button;
 * finding the very same update already on record - which is what the
 * automatic check leaves behind, and what every visit to this panel
 * reads - produced a paragraph describing it and nothing to press. So
 * the desk that found an update by itself, which is the whole point of
 * checking automatically, was the one that made you check again by
 * hand before it would let you install.
 *
 * One card now, used by both paths, so the install is offered whenever
 * an update is known about at all.
 */
function updateOfferHtml(upd, res) {
  if (!upd) return "";
  return '<div class="card upd-offer" style="background:rgb(var(--s9))">'
    + '<h3>' + icon("spark") + ' ' + I18N.t('upd.available')
    + ': <span class="mono">' + esc(updateStamp(upd)) + '</span></h3>'
    + updateSizeHtml(upd)
    + changelogHtml(upd)
    + fromMainHtml(res || null)
    + '<button class="btn" id="upd-apply-btn" type="button">'
    + icon("download") + ' ' + I18N.t('upd.download_apply') + '</button>'
    + '<p class="sub" style="margin-top:8px;color:var(--gold)">'
    + I18N.t('upd.replace_note') + '</p>'
    + '</div>';
}

/** Wire whichever copy of that card is currently on screen. */
function bindUpdateApply(upd) {
  const applyBtn = document.getElementById('upd-apply-btn');
  if (!applyBtn || !upd) return;
  applyBtn.onclick = async () => {
    const go = await askConfirm({
      /* The stamp, not the bare version. Most updates now come from
         main with the version number unchanged, so "install 1.0.0?"
         on a desk already running 1.0.0 reads as a dialog that has
         lost track of itself. updateStamp adds the build date, which
         is the part that actually differs. */
      title: I18N.t('upd.download_apply'),
      body: I18N.t('upd.confirm').replace('%s', updateStamp(upd)),
      ok: I18N.t('upd.download_apply'),
      cancel: I18N.t('common.cancel'),
    });
    if (!go) return;
    applyBtn.disabled = true;
    /* Everything the install has to say - progress, the restart, the
       wait for the engine - it says on its own screen, and it is the
       thing that reloads the page when it is finished. */
    await runUpdateInstall(upd);
    applyBtn.disabled = false;
  };
}

/**
 * The three facts at the top of the update card, written in one place.
 *
 * They were assembled inline at three call sites, each concatenating its
 * own sentence, which is how one of them came to read "- -" and none of
 * them came to mention the installed version at all.
 */
function paintUpdateFacts(o) {
  const cur = document.getElementById("upd-current");
  const last = document.getElementById("upd-last-check");
  const chip = document.getElementById("upd-chip");
  if (cur) {
    const v = String((o && o.version) || S.version || "").trim();
    cur.textContent = v ? (/^v/i.test(v) ? v : "v" + v) : "\u2014";
  }
  /* Always this machine's own build, never the offered one: the row is
     labelled "installed", and putting the update's stamp in it would
     answer the opposite question. */
  const curBuild = document.getElementById("upd-current-build");
  if (curBuild) curBuild.textContent = S.buildDate ? buildTag(S.buildDate, S.buildSeq) : "\u2014";
  if (last && o && "lastCheck" in o) last.textContent = updWhen(o.lastCheck);
  if (!chip) return;
  const state = (o && o.state) || "unknown";
  chip.classList.remove("is-ok", "is-new", "is-bad");
  if (state === "available") {
    chip.classList.add("is-new");
    chip.textContent = I18N.t("upd.available");
  } else if (state === "unpublished") {
    /* A difference exists and was not offered as an update. Whatever
       else that is, it is not "up to date" - which is what this said,
       in green, while the files on this machine were not the files on
       the branch. Saying the comforting thing when the true thing is
       unclear is how a desk ends up trusted for the wrong reason. So:
       no "new version" colour and no call to action, because nothing
       was offered, but the chip names the state it is actually in and
       the line below gives the count. */
    chip.textContent = I18N.t("upd.differs");
  } else if (state === "uptodate") {
    chip.classList.add("is-ok");
    chip.textContent = I18N.t("upd.uptodate");
  } else if (state === "error") {
    chip.classList.add("is-bad");
    chip.textContent = I18N.t("upd.error");
  } else {
    chip.textContent = I18N.t("upd.checking");
  }
}

async function bindUpdatePanel(){
  const urlDisplay = document.getElementById('upd-url-display');
  const autoEl = document.getElementById('upd-auto');
  const saveMsg = document.getElementById('upd-save-msg');
  const statusEl = document.getElementById('upd-status');
  const resultEl = document.getElementById('upd-result');
  // urlDisplay optional after removal
  try {
    const r = await API.get('/api/system/update/settings');
    if(r.ok && r.data){
      if(urlDisplay) urlDisplay.textContent = r.data.update_server_url || r.data.source_url || '—';

      if(autoEl) paintSwitch(autoEl, !!r.data.auto_check_enabled);
    }
    /* Asked for directly rather than waited for: the snapshot poll
       carries the support status, but somebody who opens this panel in
       the first seconds of a session would see the rule where the
       deadline belongs until the first poll landed. */
    try {
      const sup = await API.get('/api/system/support');
      if (sup.ok && sup.data) S.support = sup.data;
    } catch { /* the rule is the fallback, and it is still true */ }
    paintSupportPolicyLine();

    const st = await API.get('/api/system/update/state');
    if(st.ok && st.data){
      paintUpdateFacts({
        version: st.data.current_version,
        lastCheck: st.data.last_check,
        state: !st.data.last_check ? 'unknown'
          : st.data.update_available ? 'available'
          : st.data.unpublished ? 'unpublished'
          : 'uptodate',
      });
      if(statusEl){
        /* Only when there is something to say. "No update found" used to
           sit here permanently, and after a check the same fact was on
           screen three times over - chip, this line, and the result
           below it. The chip is the one that is always current. */
        if (st.data.update_available && st.data.latest) {
          /* The same card the manual check puts up, install button and
             all. This is the automatic check's result being read back,
             and it is as installable as one you asked for. */
          statusEl.innerHTML = updateOfferHtml(st.data.latest, st.data);
          bindUpdateApply(st.data.latest);
        } else if (st.data.unpublished && st.data.latest) {
          /* Said in full, because the alternative is what was reported:
             a desk announcing an update on a product whose owner had
             released nothing. These are the facts and no instruction. */
          const n = Number(st.data.latest.file_count || (st.data.latest.files||[]).length) || 0;
          statusEl.innerHTML = '<p class="sub upd-unpub">'+icon('info')+' '+esc(I18N.t('upd.no_release'))+'</p>'
            + '<p class="sub upd-unpub-detail">'+esc(I18N.t('upd.behind_branch', {
                n: fmtNum(n, 0), size: fmtBytes(st.data.latest.download_bytes),
              }))+'</p>'
            ;
          /* Reached only when the server offers nothing while still
             reporting a difference. That no longer happens for main -
             every merge on it is an offer - so this is the honest
             fallback for a state file written by an older build, or by
             a future rule that suppresses an offer for its own reason.
             It says what differs and stops there: the install path
             belongs to the branch above, which is the one with a
             target the server agreed to hand over. */
        } else {
          statusEl.innerHTML = '';
        }
      }
    }
  } catch {}

  /* The switch writes itself.
   *
   * It used to only paint, and a separate Save button underneath did
   * the writing - so flipping it and walking away changed nothing,
   * which is exactly what was reported. Painted first so the control
   * answers the finger immediately, then written; if the write fails
   * the paint is put back, because a switch showing a state the server
   * never accepted is worse than one that refused visibly.
   */
  if (autoEl) autoEl.onclick = async () => {
    if (autoEl.dataset.busy === "1") return;
    const want = !autoEl.classList.contains('on');
    const before = !want;
    autoEl.dataset.busy = "1";
    paintSwitch(autoEl, want);
    if (saveMsg) saveMsg.textContent = I18N.t('common.save');
    const r = await API.post('/api/system/update/settings', { auto_check_enabled: want });
    autoEl.dataset.busy = "";
    if (!r || !r.ok) {
      paintSwitch(autoEl, before);
      const txt = (r && r.error) || I18N.t('upd.error');
      if (saveMsg) saveMsg.innerHTML = '<span class="err">' + esc(txt) + '</span>';
      toast(txt);
      return;
    }
    if (saveMsg) saveMsg.innerHTML = icon("check") + ' ' + esc(I18N.t('upd.saved'));
    toast(I18N.t('upd.saved'));
  };

  const checkBtn = document.getElementById('upd-check');
  if(checkBtn) checkBtn.onclick = async () => {
    paintUpdateFacts({ state: 'checking' });
    if(resultEl) resultEl.innerHTML = '<p class="sub">' + esc(I18N.t('upd.checking')) + '</p>';
    /* The same check as the licence box and About - this is the one
       place that can also install what it finds. */
    const res = await checkForUpdate();
    if(!res.ok){
      paintUpdateFacts({ state: 'error' });
      if(resultEl) resultEl.innerHTML = '<p class="err">' + esc(updateErrorText(res)) + '</p>';
      return;
    }
    if(!res.available){
      paintUpdateFacts({ version: res.version, lastCheck: res.lastCheck || new Date().toISOString(), state: 'uptodate' });
      /* Not "Up to date" again: the chip two lines above already says
         that, and a button that answers by repeating what was on screen
         before it was pressed reads as a button that did nothing. */
      if(resultEl) resultEl.innerHTML = '<p class="ok">'+icon("check")+' '+esc(I18N.t('upd.check_none'))+'</p>';
      return;
    }
    paintUpdateFacts({ lastCheck: res.lastCheck || new Date().toISOString(), state: 'available' });
    if(statusEl) statusEl.innerHTML = '';
    const upd = res.latest;
    if(resultEl){
      resultEl.innerHTML = updateOfferHtml(upd, res);
      bindUpdateApply(upd);
    }
  };

  /* The panel's own copy of the question the install screen asks after
     a restart, for the desk that was updated days ago and never came
     back up as the new build. Silent unless both sides answered and
     disagreed. */
  try {
    const verdict = await verifyEngineBuild();
    const staleEl = document.getElementById('upd-stale');
    if (staleEl) {
      /* Also shown when the engine is current but belongs to another
         installation: the fingerprints differ for a reason no restart
         can fix, and silence there is what made it unexplainable. */
      const show = verdict.stale || verdict.differentTree;
      staleEl.hidden = !show;
      staleEl.textContent = show ? engineStaleAdvice(verdict).join(' ') : '';
    }
    /* Only where it can work. A second installation's engine is not
       this desk's to stop, and offering a button that cannot help is
       how the original support loop started. */
    const swapRow = document.getElementById('upd-swap-row');
    if (swapRow) swapRow.hidden = !(verdict.stale && !verdict.differentTree);
    const swapBtn = document.getElementById('upd-swap');
    if (swapBtn) swapBtn.onclick = async () => {
      swapBtn.disabled = true;
      const label = swapBtn.textContent;
      swapBtn.textContent = I18N.t('upd.engine_replacing');
      const ok = await replaceEngineInPlace();
      const after = ok ? await verifyEngineBuild() : null;
      if (after && !after.stale && !after.differentTree) {
        toast(I18N.t('upd.engine_replace_ok'));
        try { I18N.clearCache(); } catch (e) { /* */ }
        location.replace('/?v=' + Date.now());
        return;
      }
      swapBtn.disabled = false;
      swapBtn.textContent = label;
      toast(I18N.t('upd.engine_replace_failed'));
    };
    const buildEl = document.getElementById('upd-build');
    if (buildEl) {
      /* Only when both halves are real. One fingerprint on its own
         invites the reader to compare it with nothing. */
      const show = Boolean(verdict.running && verdict.disk);
      buildEl.hidden = !show;
      buildEl.textContent = show
        ? (I18N.t('upd.engine_build', { running: verdict.running, disk: verdict.disk })
           + (verdict.differentTree
              ? '\n' + I18N.t('upd.engine_dirs', { engine: verdict.engineDir, disk: verdict.diskDir })
              : ''))
        : '';
    }
  } catch (e) { /* never block the panel over this */ }

  const repairBtn = document.getElementById('upd-repair');
  if (repairBtn) repairBtn.onclick = async () => {
    repairBtn.disabled = true;
    try { await runRepairInstall(); } finally { repairBtn.disabled = false; }
  };

  /* The "local files" view is gone. It listed up to a hundred paths
     from the install directory with a truncated hash beside each, which
     is a developer's integrity check wearing a settings page's clothes:
     nothing a trader can read tells them whether those hashes are
     right, and nothing on the screen acted on them. The update check
     above already answers the question this was next to - is there a
     newer build - and the API endpoint is untouched for anyone who
     wants it from a terminal. */
}

/* The settings rail used to be filtered by a search box above it.
   Both are gone together - the box and the filter. It matched on each
   entry's name and on its description, hid the group headings that
   emptied out, and cleared on Escape without letting the sheet close.
   None of that was broken; it was removed because the rail is better
   short than searchable, and a list that rearranges itself while you
   read it is harder to learn than a list that never moves.
   tests/settings-sheet.test.js keeps the record. */


/* The settings rail as a bottom sheet, below the rail's breakpoint.
 *
 * It has to be genuinely controllable - opened and closed by dragging as
 * well as by tapping - because a sheet that only a button can close is a
 * panel wearing a sheet's clothes, and the grab handle at the top of one
 * is a promise that it can be thrown away with a flick.
 *
 * The same <nav> is the desktop rail, so none of this may leave anything
 * behind when the window widens: every piece of state is a class or an
 * attribute that `closeSetSheet` removes.
 */
const SET_SHEET_MQ = "(max-width: 1000px)";

/* The sheet, the scrim and the floating bar are all position:fixed, and
 * all three were rendered inside the stage - which is wrong here for the
 * same reason the calendar's day card is parented to <body>.
 *
 * `.stage.is-entering` animates `rise`, a transform, for 480ms on every
 * view change. A transformed ancestor becomes the containing block for
 * its fixed descendants, so for the first half-second after opening
 * Settings the sheet and the bar were positioned against the stage
 * rather than the viewport - and the stage is overflow:auto, so they
 * were clipped by it too. They jumped into place once the animation
 * ended. On top of that they were z-index 60/61, under the mobile
 * header at 90: the sheet slid behind it and the scrim left it lit and
 * clickable.
 *
 * So they are moved to <body> on mount. Nothing has to move them back:
 * the stage is rebuilt wholesale on every view change, so the sweep
 * below runs there and the template supplies fresh copies next time. */
/* Where the sheet is re-parented to.
 *
 * #desk, not <body>. Escaping the stage's transform is only half the
 * requirement: #app is `position:relative; z-index:1`, which makes it a
 * stacking context, so a sheet parented to <body> is compared against
 * #app's z-index of 1 rather than against the drawer's 210. Any
 * positive z-index then paints the sheet over the entire application,
 * and the bottom bar sat on top of the side menu. #desk is inside that
 * stacking context, is the drawer's own parent, and carries no
 * transform or filter of its own - so fixed positioning still resolves
 * against the viewport while z-index finally means what it says. */
function sheetHost() {
  return document.getElementById("desk") || document.body;
}
function sweepSetSheet() {
  document.querySelectorAll("[data-sheet-portal]").forEach((n) => {
    if (n.parentElement === document.body || n.parentElement === document.getElementById("desk")) n.remove();
  });

}
function portalSetSheet() {
  if (!setSheetOn()) return;
  const host = sheetHost();
  for (const id of ["set-sheet-scrim", "set-jump", "set-sheet-bar"]) {
    const el = document.getElementById(id);
    if (!el || el.parentElement === host) continue;
    el.dataset.sheetPortal = "1";
    host.appendChild(el);
  }
  /* The sheet rules are written against .set-jump.is-sheet rather than
     .set-rail .set-jump, because once it is parented to <body> there is
     no .set-rail above it for a descendant selector to find. Same
     specificity, declared later, and it says what it means: these are
     the sheet's rules, not the rail's. */
  const nav = document.getElementById("set-jump");
  if (nav) nav.classList.add("is-sheet");
  /* Toasts stack on the bottom edge too, which is now the bar's. */

}
function setSheetOn() {
  try { return Boolean(window.matchMedia && window.matchMedia(SET_SHEET_MQ).matches); } catch { return false; }
}
let __setSheetReturn = null;
/* The scrim is display:none while it is irrelevant, and that is the one
   thing it must not be while it is fading out. Hiding it in the same
   frame as the class comes off deletes the fade entirely - measured: the
   scrim went from opaque to gone in 4ms. So the teardown waits for the
   transition, and the wait is cancellable because reopening during it is
   an ordinary thing to do. */
const SET_SHEET_OUT_MS = 250;
let __setSheetHide = 0;

function closeSetSheet(focusBack) {
  const nav = $("set-jump");
  const btn = $("set-sheet-open");
  const scrim = $("set-sheet-scrim");
  /* The open state is a class on <html>, not on the settings desk: the
     sheet is portaled out of the desk, so a class there can no longer
     reach it. */
  document.documentElement.classList.remove("set-sheet-open");
  if (nav) {
    nav.classList.remove("is-dragging");
    nav.style.transform = "";
    nav.style.transition = "";
  }
  if (scrim) {
    scrim.style.opacity = "";
    clearTimeout(__setSheetHide);
    /* Reduced motion has no transition to wait for. */
    let still = 0;
    try { still = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : SET_SHEET_OUT_MS; } catch { still = SET_SHEET_OUT_MS; }
    if (!still) scrim.hidden = true;
    else __setSheetHide = setTimeout(() => {
      if (!setSheetIsOpen()) scrim.hidden = true;
    }, still + 30);
  }
  if (btn) btn.setAttribute("aria-expanded", "false");
  const back = focusBack === false ? null : (__setSheetReturn || btn);
  __setSheetReturn = null;
  try { if (back && back.isConnected) back.focus(); } catch {}
}
/**
 * Make a bottom sheet draggable.
 *
 * Written for the settings sheet and then asked for on the chart's tool
 * sheet as well, so it is one function rather than two that drift. A
 * sheet that only closes by its own button is a sheet a thumb argues
 * with.
 *
 * Dragging down past a quarter of the sheet's height, or flicking
 * downwards at any distance, closes it; anything less springs back.
 * Upwards is not an error, so it is answered with resistance rather
 * than ignored outright - a sheet that does not move at all under the
 * finger reads as broken.
 *
 * Pointer events, so one path covers touch, pen and mouse.
 */
function attachSheetDrag(o) {
  const handle = o && o.handle;
  const sheet = o && o.sheet;
  if (!handle || !sheet || typeof handle.setPointerCapture !== "function") return;
  if (handle.dataset.sheetDrag === "1") return;
  handle.dataset.sheetDrag = "1";
  const scrim = o.scrim || null;
  const isOpen = typeof o.isOpen === "function" ? o.isOpen : () => true;
  const close = typeof o.close === "function" ? o.close : () => {};

  let y0 = 0, t0 = 0, dy = 0, dragging = false;
  let lastY = 0, lastT = 0, vel = 0;   /* px/ms, signed: + is downwards */

  const move = (e) => {
    if (!dragging) return;
    const raw = e.clientY - y0;
    dy = raw >= 0 ? raw : -Math.min(SHEET_PULL_UP_MAX, Math.sqrt(-raw) * 2.2);
    const now = e.timeStamp || Date.now();
    const dt = now - lastT;
    if (dt > 0) { vel = (e.clientY - lastY) / dt; lastY = e.clientY; lastT = now; }
    sheet.style.transform = "translateY(" + dy.toFixed(1) + "px)";
    if (scrim) scrim.style.opacity = String(Math.max(0, 1 - Math.max(0, dy) / 260));
  };

  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    try { handle.releasePointerCapture(e.pointerId); } catch {}
    sheet.classList.remove("is-dragging");

    const h = sheet.offsetHeight || 1;
    const ms = Date.now() - t0;
    const flick = (ms < 260 && dy > 40) || vel > 0.5;
    const closing = flick || dy > h * 0.25;

    /* Hand the rest of the travel back to CSS at a speed that continues
       the gesture instead of restarting it. A fast flick finishes in
       little over a frame or two; letting go halfway settles over the
       remaining distance. Without this the sheet always took the full
       250ms however hard it was thrown, which is the moment a gesture
       stops feeling attached to the finger. */
    const left = closing ? Math.max(0, h - dy) : Math.max(0, dy);
    const speed = Math.max(Math.abs(vel), 0.8);        /* px/ms floor */
    const dur = Math.round(Math.min(360, Math.max(120, left / speed)));
    sheet.style.transition = "transform " + dur + "ms cubic-bezier(.22,.61,.36,1)";
    sheet.style.transform = "";
    if (scrim) scrim.style.opacity = "";
    setTimeout(() => { if (!dragging) sheet.style.transition = ""; }, dur + 40);

    if (closing) close();
  };

  const begin = (el) => (e) => {
    if (!isOpen()) return;
    /* A handle can contain controls - the settings sheet's head holds
       the search box and its clear button. Capturing the pointer there
       swallows the tap that should place the caret, so the gesture
       stands aside for anything interactive. */
    if (e.target && e.target.closest
        && e.target.closest("input,textarea,select,button,a,[contenteditable]")) return;
    dragging = true; y0 = e.clientY; t0 = Date.now(); dy = 0;
    lastY = e.clientY; lastT = e.timeStamp || Date.now(); vel = 0;
    sheet.style.transition = "";
    sheet.classList.add("is-dragging");
    try { el.setPointerCapture(e.pointerId); } catch {}
  };

  handle.addEventListener("pointerdown", begin(handle));
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);

  /* The sheet itself can be pulled down too, but only once its own
     scrolling has run out.
     
     A sheet that is only dismissible by its 22px handle asks the thumb
     to aim. Letting the whole surface do it is what a phone user
     expects - but not while there is still content to scroll, or the
     gesture steals the scroll and the list becomes unreadable. So: the
     drag only starts when the body is already at its top, and the
     first movement decides. Upward from there is a scroll and is handed
     straight back. */
  const body = o.body || null;
  if (body && typeof body.addEventListener === "function") {
    /* Touch events, not pointer events, and the move listener is not
       passive.

       The pointer version of this worked in a test harness and did
       nothing on a real phone: the body scrolls, so the browser claims
       the gesture for scrolling and fires pointercancel instead of
       delivering the moves. The only way to keep a downward drag is to
       call preventDefault on the touchmove that decides it - which a
       passive listener is not allowed to do. */
    let armed = false, armY = 0, armId = null;

    body.addEventListener("touchstart", (e) => {
      if (!isOpen() || e.touches.length !== 1) { armed = false; return; }
      armed = body.scrollTop <= 0;
      armY = e.touches[0].clientY;
      armId = e.touches[0].identifier;
    }, { passive: true });

    body.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      if (!t) return;
      const ev = { clientY: t.clientY, pointerId: armId, timeStamp: e.timeStamp };
      if (dragging) { e.preventDefault(); move(ev); return; }
      if (!armed) return;
      const d = t.clientY - armY;
      /* Upwards is a scroll, and reversing afterwards does not take
         that back. */
      if (d < SHEET_DRAG_ARM) { if (d < -2) armed = false; return; }
      /* The list moved under the finger, so this finger is scrolling. */
      if (body.scrollTop > 0) { armed = false; return; }
      armed = false;
      e.preventDefault();
      begin(body)({ clientY: armY, pointerId: armId, timeStamp: e.timeStamp });
      move(ev);
    }, { passive: false });

    const release = (e) => {
      armed = false;
      if (!dragging) return;
      const t = (e.changedTouches && e.changedTouches[0]) || null;
      end({ clientY: t ? t.clientY : 0, pointerId: armId, timeStamp: e.timeStamp });
    };
    body.addEventListener("touchend", release);
    body.addEventListener("touchcancel", release);
  }
}

/* How far down the finger has to travel before a pull on the sheet's
   own surface counts as a dismissal rather than a stalled scroll. */
/* How far a sheet may be pulled UP past its open position.

   The rubber band was -sqrt(-raw) * 2.2 with nothing above it, so it
   never stopped giving: drag 240px up and the sheet rose 34px, drag
   further and it rose further. A rubber band that has no end does not
   read as resistance, it reads as a sheet that can be dragged
   anywhere and then snaps back for no reason. A dozen pixels is
   enough to say "this edge is the top". */
const SHEET_PULL_UP_MAX = 12;
const SHEET_DRAG_ARM = 12;

/* How close to the bottom edge a swipe has to start, and how far up it
   has to go, to count as "open the sheet". 28px is about a thumb's
   width of screen; less and it is unhittable, more and it starts
   stealing taps from whatever sits along the bottom of the page. */
const SHEET_EDGE_BAND = 28;
const SHEET_EDGE_PULL = 40;

/**
 * Open a bottom sheet by swiping up from the bottom edge of its stage.
 *
 * The counterpart to dragging it shut: if the sheet can be thrown away
 * with the thumb it should be summonable the same way, without
 * travelling to a button in a corner.
 *
 * Pointer events are listened for on the stage rather than the page so
 * two sheets on two different screens cannot both answer one swipe.
 */
function attachSheetEdgeOpen(o) {
  const stage = o && o.stage;
  if (!stage) return;
  /* The stage may be the document. The settings sheet needs that: the
     bottom strip of a phone screen is covered by chrome that is not a
     descendant of the settings desk, so a listener on the desk was
     never reached by the swipe at all - the desk was correctly bound
     and still did nothing. Views are told apart by `when` instead. */
  const ds = stage.dataset || (stage.documentElement && stage.documentElement.dataset);
  const key = o.key || "sheetEdge";
  if (ds) { if (ds[key] === "1") return; ds[key] = "1"; }
  const isOpen = typeof o.isOpen === "function" ? o.isOpen : () => false;
  const open = typeof o.open === "function" ? o.open : () => {};
  /* Only where the sheet exists. Above the breakpoint the same strip of
     screen belongs to something else - on the chart it is the bottom of
     the plot, where a vertical drag pans the price scale - and a
     gesture that quietly changes meaning with the window width is worse
     than one that is simply absent. */
  const when = typeof o.when === "function" ? o.when : () => true;

  /* Touch events, not pointer events, and all of them passive.

     The pointer version armed correctly and then never heard another
     word: the settings page scrolls, so the browser took the gesture
     and answered with pointercancel. Touch events keep being delivered
     while a page scrolls, which is exactly what is needed here - the
     swipe is allowed to scroll the page a little on its way up, and
     the sheet opens anyway. Nothing is ever prevented, so no scroll is
     made worse by listening. */
  let armed = false, y0 = 0, x0 = 0;

  stage.addEventListener("touchstart", (e) => {
    if (isOpen() || !when() || e.touches.length !== 1) { armed = false; return; }
    const t = e.touches[0];
    const r = typeof stage.getBoundingClientRect === "function"
      ? stage.getBoundingClientRect()
      : { bottom: window.innerHeight };
    /* The *visible* bottom, not the element's. The chart is the size of
       the viewport so the two agree, but the settings desk is a long
       scrolling page whose bottom edge is thousands of pixels below the
       screen - measured against that, the band was somewhere nobody
       could ever touch. */
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const bottom = Math.min(r.bottom == null ? vh : r.bottom, vh);
    armed = t.clientY <= bottom && (bottom - t.clientY) <= SHEET_EDGE_BAND;
    y0 = t.clientY; x0 = t.clientX;
  }, { passive: true });

  stage.addEventListener("touchmove", (e) => {
    if (!armed) return;
    const t = e.touches[0];
    if (!t) return;
    const up = y0 - t.clientY;
    /* A mostly-sideways drag is somebody else's gesture - panning the
       chart, most likely - and must not be read as a summons. */
    if (Math.abs(t.clientX - x0) > up) { armed = false; return; }
    if (up < SHEET_EDGE_PULL) return;
    armed = false;
    open();
  }, { passive: true });

  const off = () => { armed = false; };
  stage.addEventListener("touchend", off, { passive: true });
  stage.addEventListener("touchcancel", off, { passive: true });
}

function openSetSheet() {
  const nav = $("set-jump");
  const btn = $("set-sheet-open");
  const scrim = $("set-sheet-scrim");
  if (!nav) return;
  __setSheetReturn = btn || null;
  clearTimeout(__setSheetHide);
  if (scrim) {
    scrim.hidden = false;
    /* A transition needs a frame at the starting value to run from.
       Unhiding and adding the class in one frame gave the scrim no
       opacity:0 to leave, so it snapped to full black - measured at
       opacity 1 nine milliseconds in. Reading offsetWidth forces the
       style to be committed first. */
    void scrim.offsetWidth;
  }
  document.documentElement.classList.add("set-sheet-open");
  if (btn) btn.setAttribute("aria-expanded", "true");
  /* Focus goes to the section you are on, not to the top of the list:
     the sheet opens to let you move away from here, so "here" is the
     right place to start arrowing from. */
  try {
    const cur = nav.querySelector("button[data-jump].on") || nav.querySelector("button[data-jump]");
    if (cur) cur.focus({ preventScroll: true });
  } catch {}
}
function setSheetIsOpen() {
  return document.documentElement.classList.contains("set-sheet-open");
}
function toggleSetSheet() {
  if (setSheetIsOpen()) closeSetSheet();
  else openSetSheet();
}

function bindSetSheet() {
  const desk = document.querySelector(".set-desk.set-rail");
  const nav = $("set-jump");
  if (!desk || !nav || nav.dataset.sheetBound === "1") return;
  nav.dataset.sheetBound = "1";
  portalSetSheet();

  const btn = $("set-sheet-open");
  const scrim = $("set-sheet-scrim");
  const grab = $("set-sheet-grab");
  if (btn) btn.onclick = toggleSetSheet;
  if (scrim) scrim.onclick = () => closeSetSheet();
  const x = $("set-sheet-close");
  if (x) x.onclick = () => closeSetSheet();

  /* Esc closes, from anywhere inside the sheet. Registered on the nav
     rather than globally so the search box's own Escape - which clears
     the filter - still wins while it has focus and still has something
     to clear. */
  nav.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !setSheetIsOpen()) return;
    /* The search box stops the event when it had a filter to clear. */
    if (e.defaultPrevented) return;
    e.preventDefault();
    closeSetSheet();
  });

  /* One implementation, used by both sheets. See attachSheetDrag.

     The handle is the whole head - grab bar, title, search - and not
     just the 22px bar, so there is a real target to pull rather than
     something to aim at.

     `body` is deliberately not passed. Dismissing from the sheet's own
     surface is the usual phone idiom and it was wrong here: this
     surface is a list of nine sections, a downward drag on it is
     someone reading the rest of the list, and the sheet closing
     instead is the fault this fixes. The arming rule (only when the
     list is already at its top) was not enough, because the top is
     exactly where the list starts. Below the head a drag now only ever
     scrolls. */
  attachSheetDrag({ handle: $("set-sheet-top") || grab, sheet: nav, scrim,
    isOpen: setSheetIsOpen, close: () => closeSetSheet() });
  attachSheetEdgeOpen({
    stage: document, key: "setSheetEdge",
    isOpen: setSheetIsOpen, open: openSetSheet,
    when: () => {
      /* Only on the settings page, and only where the nav is a sheet.
         Listening on the document is what makes the gesture reachable;
         this is what stops it answering on every other view. */
      try { return S.view === "settings" && window.matchMedia(SET_SHEET_MQ).matches; }
      catch { return false; }
    },
  });

  /* Widening the window past the breakpoint must not leave the desk
     holding a scrim and an aria-expanded that no longer mean anything. */
  try {
    const mq = window.matchMedia(SET_SHEET_MQ);
    /* Crossing the breakpoint changes where the nav has to live, which
       is a re-render rather than something to unpick by hand - and it
       is the same call setThemeNow already makes when the light cut
       changes which controls the page offers. */
    const sync = () => {
      closeSetSheet(false);
      try { if (S.view === "settings") show("settings", { animate: false, closeMenu: false, nav: false }); } catch {}
    };
    if (mq.addEventListener) mq.addEventListener("change", sync);
    else if (mq.addListener) mq.addListener(sync);
  } catch {}
}

function showSetTab(id) {
  const allow = ["set-robot", "set-prop", "set-mt5", "set-personal",
                 "set-notify", "set-telegram", "set-update", "set-system"];
  // Language used to be a section of its own and is now part of System.
  // A desk that was last left on it -- the choice is remembered across
  // restarts -- would otherwise open on a tab that no longer exists.
  if (id === "set-lang" || (!id && S.setTab === "set-lang")) id = "set-system";
  if (S.setTab === "set-lang") S.setTab = "set-system";
  const next = allow.includes(id) ? id : (allow.includes(S.setTab) ? S.setTab : "set-robot");
  const moved = next !== S.setTab;
  S.setTab = next;
  try { localStorage.setItem("aurion.setTab", next); } catch { /* */ }
  document.querySelectorAll("#set-jump [data-jump]").forEach((b) => {
    b.classList.toggle("on", b.getAttribute("data-jump") === S.setTab);
  });
  document.querySelectorAll(".set-block").forEach((el) => {
    el.hidden = el.id !== S.setTab;
  });
  /* The closed sheet's job is to say where you are, so it is restated
     here rather than at the call sites - every one of them changes the
     answer. */
  const now = $("set-sheet-now");
  const on = document.querySelector("#set-jump [data-jump].on .sj-txt b");
  if (now && on) now.textContent = on.textContent;
  const ic = document.querySelector("#set-sheet-open .sj-ic");
  const onIc = document.querySelector("#set-jump [data-jump].on .sj-ic");
  if (ic && onIc) ic.innerHTML = onIc.innerHTML;

  /* Arriving at a section means arriving at the top of it.
   *
   * The sections are swapped by toggling `hidden`, which does nothing
   * to where the page is scrolled to. Read halfway down a long section
   * - the robot page, or system - then pick another one, and the new
   * section opens already scrolled into its own middle, with its
   * heading above the fold. There is nothing to tell you that you are
   * not at the beginning of it.
   *
   * Only when the section actually changes. showSetTab is also called
   * on every re-render of the view - saving a setting, a licence
   * arriving, the light cut flipping - and reloadSettings deliberately
   * restores the scroll offset across those so that saving something
   * does not throw you back to the top of the page you are working
   * on. Guarding on a real change leaves that alone. */
  if (moved) {
    const stage = $("stage");
    if (stage) { try { stage.scrollTop = 0; } catch { /* */ } }
  }
}
function bindView(view) {
  if (view === "command") {
    const b = $("go-settings"); if (b) b.onclick = () => show("settings");
    bindGateSlider();
    bindStrategyToggles();
    bindCloseButtons($("stage"));
    applyChartLevels();
  }
  if (view === "charts") {
    if (S.chartFocus) {
      bindChartDesk();
    } else {
      paintMiniCharts();
      bindChartSearch();
      /* Each card carries a strip of its open trades, and those can be
         closed from here. Bound before the card handler below so the
         buttons exist by the time anything can be pressed. */
      bindCloseButtons($("stage"));
      $("stage")?.querySelectorAll("[data-open-chart]").forEach((el) => {
        const open = (ev) => {
          /* The whole card opens the chart, but it contains real
             controls -- closing a position must not also throw the
             trader into a fullscreen chart on the way. */
          if (ev && ev.target && ev.target.closest("button, a, input, select, textarea")) return;
          /* Fullscreen inside the app, not the browser's.
             This used to call requestFullscreen() on the document, which
             on a phone hands the chart the entire screen: the status bar,
             the address bar and the system gesture bar all go, and the
             only way back is a gesture the desk does not draw. Asked for
             directly -- fill the app, not the phone. body.chart-full
             hides the navigation and the header and gives the chart the
             whole stage, which is the fullscreen that was wanted, and the
             back button out of it stays on screen the whole time.
             Anything already in browser fullscreen is left alone; leaving
             it is handled where fullscreen is turned off. */
          openChartDesk(el.dataset.sym, el.dataset.tf, { fullscreen: true });
        };
        el.onclick = open;
        /* The card is role="button", so it has to answer to a button's
           keys. Space scrolls the page by default and Enter does
           nothing at all on a div, which is the whole reason a plain
           click handler on a container is not a control. */
        el.onkeydown = (ev) => {
          if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
          if (ev.target && ev.target !== el && ev.target.closest("button, a, input, select, textarea")) return;
          ev.preventDefault();
          open(ev);
        };
      });
    }
  }
  if (view === "markets") {
    /* Open trades on this chart can be closed from the strip above it,
       which is the whole point of showing them there. */
    bindCloseButtons($("stage"));
    /* Delegated, because the watchlist is replaced wholesale on every tick
       refresh; a handler bound to the rows themselves would be thrown away
       with them a second later. */
    const wl = $("live-ticks");
    if (wl) wl.onclick = (ev) => {
      const row = ev.target.closest("[data-wl]");
      if (!row) return;
      const sym = row.getAttribute("data-wl");
      if (!sym || sym === S.symbol) return;
      const cur = document.querySelector("#sym .sympick-cur");
      if (cur) cur.textContent = sym;
      pickMarket(sym, S.timeframe);
    };
    const cv = $("cv");
    if (cv) {
      S.chart = new CandleChart(cv, { onPrice: onChartPrice, onPending: onChartPending, onLevelEdit: onChartLevelEdit });
      // Straight from what the desk already holds, so coming back to
      // this page shows the chart at once instead of an empty box
      // while the bars are fetched again.
      const heldM = cachedCandlesFor(S.symbol, S.timeframe);
      if (eaLive() && seriesReady(S.symbol, S.timeframe, heldM)) S.chart.setBars(heldM);
      const t = S.snap?.ticks?.[S.symbol]; if (t) S.chart.setTick(t);
      applyChartLevels(true);
      bindChartTicket();
      if (S.chart && S.chartSignals.length) S.chart.setSignals(S.chartSignals, S.showSignals);
      const sigToggleM = $("sig-toggle-m");
      if (sigToggleM) sigToggleM.onclick = async () => {
        if (!licFeat("chart_signals")) { toast(I18N.t("lic.err_locked")); show("upgrade"); return; }
        S.signalsEnabled = !S.signalsEnabled;
        localStorage.setItem("aurion.signalsEnabled", S.signalsEnabled ? "1" : "0");
        sigToggleM.innerHTML = S.signalsEnabled
          /* Written in the reader's language. This button and its twin
             in the markets header were the last two hard-coded English
             sentences on the desk: a Persian trader was shown
             "Signals ON" in a panel of Persian. */
          ? icon("bell") + " " + esc(I18N.t("signal.toggle_on"))
          : icon("bellOff") + " " + esc(I18N.t("signal.toggle_off"));
        sigToggleM.classList.toggle("on", S.signalsEnabled);
        sigToggleM.classList.toggle("ghost", !S.signalsEnabled);
        /* The template hides this button with the `hidden` attribute,
           so it has to be un-hidden the same way. It used to clear
           style.display instead, which does nothing at all while
           [hidden]{display:none} is still matching - the eye only
           turned up later, when some unrelated snapshot re-rendered
           the toolbar and the template re-evaluated the attribute.
           That is the "appears late" bug: the state had changed
           immediately, the button just had no way to show it. */
        const showBtn = $("sig-show-m");
        if (showBtn) showBtn.hidden = !S.signalsEnabled;
        if (S.signalsEnabled) await fetchChartSignals(S.symbol, S.timeframe);
        else { S.chartSignals = []; if (S.chart) S.chart.setSignals([], S.showSignals); }
      };
      const sigShowM = $("sig-show-m");
      if (sigShowM) sigShowM.onclick = () => {
        S.showSignals = !S.showSignals;
        localStorage.setItem("aurion.showSignals", S.showSignals ? "1" : "0");
        sigShowM.innerHTML = S.showSignals ? icon("eye") : icon("eyeOff");
        /* The icon is the only thing that changed, and an icon is not a
           name. Without these the button announces "show signals" for
           as long as the page is open, whichever state it is in. */
        const lbl = I18N.t(S.showSignals ? "chart.signals_hide" : "chart.signals_show");
        sigShowM.setAttribute("aria-pressed", String(S.showSignals));
        sigShowM.setAttribute("aria-label", lbl);
        sigShowM.setAttribute("title", lbl);
        if (S.chart) S.chart.setSignals(S.chartSignals, S.showSignals);
      };
    }
    if (eaLive() && defaultSymbol() && !S.candles.length) primeEaChart();
    bindInstrumentPicker("sym", (name) => pickMarket(name, S.timeframe));
    const tf = $("tf");
    if (tf) tf.onchange = () => pickMarket(S.symbol || defaultSymbol(), tf.value);
  }
  if (view === "calendar") {
    Calendar.mount($("cal-root"));
  }
  // Nothing else on this page is rendered while the kill-switch notice
  // is up, so the branch below would be binding elements that do not
  // exist. Written as a sibling branch rather than an early return:
  // bindView has shared work after the per-view blocks.
  if (view === "intelligence" && aiKillBlocked()) {
    bindAiKillBlock();
  } else if (view === "intelligence") {
    // The card was just drawn from the current snapshot, so the cache
    // starts in step with what is on screen.
    S._anHtml = null;
    // Per-chart AI slider — manual only, no timer anywhere.
    bindChartSlider("ai", aiSlideInnerHtml);
    const b = $("btn-train");
    if (b) b.onclick = async () => {
      if (!S.symbol || !liveSymbols().some((x) => x.symbol === S.symbol)) {
        toast(I18N.t("exec.no_ea_symbol"));
        return;
      }
      const r = await API.post("/api/ai/train", { symbol: S.symbol, timeframe: S.timeframe });
      toast(r.ok ? I18N.t("logs.retrain") : (errText(r)));
      await refresh();
    };
  }
  if (view === "strategies") {
    bindStrategyToggles();
    bindStrategyUpload();
  }
  if (view === "execution") {
    bindGateSlider();
    const rememberManual = () => {
      S.manual = {
        symbol: String($("ex-sym")?.value || S.manual?.symbol || ""),
        vol: String($("ex-vol")?.value ?? S.manual?.vol ?? "0.10"),
        sl: String($("ex-sl")?.value ?? S.manual?.sl ?? ""),
        tp: String($("ex-tp")?.value ?? S.manual?.tp ?? ""),
      };
    };
    ["ex-vol", "ex-sl", "ex-tp", "ex-sym"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("change", rememberManual);
    });
    if (S.manual) {
      if ($("ex-vol") && S.manual.vol !== undefined) $("ex-vol").value = S.manual.vol;
      if ($("ex-sl") && S.manual.sl !== undefined) $("ex-sl").value = S.manual.sl;
      if ($("ex-tp") && S.manual.tp !== undefined) $("ex-tp").value = S.manual.tp;
    }
    const send = async (side) => {
      if (S._orderBusy) return;
      const buyBtn = $("ex-buy");
      const sellBtn = $("ex-sell");
      const msg = $("ex-msg");
      const symbol = String($("ex-sym")?.value || defaultSymbol() || "").trim();
      const allowed = liveSymbols().map((x) => x.symbol);
      const volume = Number($("ex-vol")?.value || 0);
      const sl = Number($("ex-sl")?.value || 0);
      const tp = Number($("ex-tp")?.value || 0);
      rememberManual();
      if (!mt5Live()) {
        const err = I18N.t("errors.no_mt5");
        if (msg) msg.textContent = err;
        toast(err);
        return;
      }
      if (!symbol || (allowed.length && !allowed.includes(symbol))) {
        const err = I18N.t(allowed.length ? "exec.need_symbol" : "exec.no_ea_symbol");
        if (msg) msg.textContent = err;
        toast(err);
        return;
      }
      if (!(volume > 0)) {
        const err = I18N.t("exec.need_volume");
        if (msg) msg.textContent = err;
        toast(err);
        return;
      }
      const strategy = preferredStrategy();
      const body = { action: side, side, source: "desk", symbol, volume, strategy };
      if (strategy) body.comment = "AURION " + strategy;
      if (sl) body.sl = sl;
      if (tp) body.tp = tp;
      S._orderBusy = true;
      if (buyBtn) buyBtn.disabled = true;
      if (sellBtn) sellBtn.disabled = true;
      if (msg) msg.textContent = I18N.t("exec.sending");
      try {
        const r = await API.post("/api/order", body);
        const detail = r.error || r.detail || r.message || "";
        const text = r.ok
          ? (I18N.t("logs.order_sent") + (detail ? " — " + detail : ""))
          : (detail || I18N.t("logs.order_fail"));
        if (msg) msg.textContent = text;
        toast(text);
        pushRobotLocal(r.ok ? "info" : "error", text);
      } catch (err) {
        const text = err && err.message ? err.message : I18N.t("errors.generic");
        if (msg) msg.textContent = text;
        toast(text);
      } finally {
        S._orderBusy = false;
        if (buyBtn) buyBtn.disabled = false;
        if (sellBtn) sellBtn.disabled = false;
      }
      await refresh(false);
      if (S.manual) {
        if ($("ex-vol")) $("ex-vol").value = S.manual.vol;
        if ($("ex-sl")) $("ex-sl").value = S.manual.sl;
        if ($("ex-tp")) $("ex-tp").value = S.manual.tp;
      }
    };
    bindSymbolField("ex-sym");
    const exSym = $("ex-sym");
    /* addEventListener, not onchange: bindSymbolField already dispatches
       change and rememberManual is listening for it too. Assigning
       onchange here would have been fine with a <select>, but the two
       listeners now matter and one must not overwrite the other. */
    if (exSym) exSym.addEventListener("change", () => { if (exSym.value) S.symbol = exSym.value; });
    const buy = $("ex-buy"); if (buy) buy.onclick = () => send("buy");
    const sell = $("ex-sell"); if (sell) sell.onclick = () => send("sell");
    const ro = $("robot-open");
    if (ro) ro.onclick = () => { S.termTab = "robot"; show("terminal"); };
    const auto = $("ex-auto");
    if (auto) auto.onclick = async () => {
      if (auto.dataset.busy) return;
      auto.dataset.busy = "1";
      const on = !auto.classList.contains("on");
      paintSwitch(auto, on);
      try {
        const r = await API.post("/api/auto", { enabled: on });
        toast(r.ok ? I18N.t(on ? "exec.auto_on" : "exec.auto_off") : (errText(r)));
        if (!r.ok) {
          paintSwitch(auto, !on);
          return;
        }
        S.snap = S.snap || {};
        if (r.strategy) S.snap.strategy = r.strategy;
        else S.snap.strategy = { ...(S.snap.strategy || {}), auto_trade: on };
        S.snap.auto_trade = r.auto_trade !== undefined ? r.auto_trade : on;
        await refresh(false);
        show("execution", { animate: false, closeMenu: false });
      } finally {
        delete auto.dataset.busy;
      }
    };
    const flat = $("ex-flat");
    if (flat) flat.onclick = () => flattenAll("emergency");
    bindCloseButtons($("stage"));
  }
  if (view === "terminal") {
    S.termTab = S.termTab || "live";
    const q = $("log-q");
    if (q) q.oninput = () => {
      if (S.termTab === "live") $("term").innerHTML = renderLogs(q.value);
      if (S.termTab === "robot") $("term").innerHTML = renderRobotLogs(q.value);
    };
    const clr = $("log-clr");
    if (clr) clr.onclick = () => { if (S.termTab === "robot") S.robotLogs = []; else S.logs = []; $("term").innerHTML = ""; };
    const tr = $("term-restart");
    if (tr) tr.onclick = async () => {
      const ok = await askConfirm({
        title: I18N.t("terminal.restart"),
        body: I18N.t("terminal.restart_confirm"),
        ok: I18N.t("terminal.restart"),
        cancel: I18N.t("common.cancel"),
        danger: false,
      });
      if (!ok) return;
      tr.disabled = true;
      tr.innerHTML = icon("hourglass") + " Restarting...";
      try {
        const r = await API.post("/api/terminals/restart", {});
        toast(r.ok ? I18N.t("terminal.restart_ok") : errText(r));
      } catch (e) {
        toast(I18N.t("errors.generic"));
      } finally {
        tr.disabled = false;
        tr.innerHTML = icon("refresh") + " " + esc(I18N.t("terminal.restart"));
      }
    };
    const tabs = $("term-tabs");
    if (tabs) {
      tabs.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("on", b.dataset.term === S.termTab);
        b.onclick = () => {
          S.termTab = b.dataset.term;
          tabs.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
          const tools = $("term-live-tools");
          if (tools) tools.style.display = (S.termTab === "live" || S.termTab === "robot") ? "" : "none";
          fillHostTerm();
        };
      });
    }
    const tools = $("term-live-tools");
    if (tools) tools.style.display = (S.termTab === "live" || S.termTab === "robot") ? "" : "none";
    fillHostTerm();
    if (S._termPoll) clearInterval(S._termPoll);
    S._termPoll = setInterval(() => { if (S.view === "terminal") fillHostTerm(); }, 2500);
  }
  if (view === "backtest") {
    bindSymbolField("bt-sym");
    /* Put the whole result back, not just the summary.
     *
     * The page's own template renders the numbers and the curve's
     * canvas, but the chart of the tested window is painted by
     * paintBacktestLive - so leaving the page and coming back left
     * the result with its candles missing, and nothing on the page
     * ever redrew them. Reported together with the EA charts: "a
     * chart must stay where it is until I come back to that page".
     *
     * This costs nothing and fetches nothing: the run, its frozen
     * replay frame and its curve are all already in S. No reveal -
     * the trader navigated here deliberately, so scrolling the page
     * for them would be the desk moving under their hands. */
    const btNow = S.backtest || S.snap?.backtest || {};
    paintBacktestResults(btNow);
    bindBacktestPeriod();
    // Remember the robot-only choice and say what it means while it is
    // selected. The form re-renders on every snapshot, so the selection
    // has to live somewhere other than the DOM.
    const stPick = $("bt-st");
    if (stPick) stPick.onchange = () => {
      S._btRobot = String(stPick.value || "") === "robot";
      const hint = $("bt-robot-hint");
      if (hint) hint.classList.toggle("hidden", !S._btRobot);
    };
    const propChk = $("bt-prop");
    if (propChk) propChk.onchange = () => {
      setBtProp(propChk.checked);
      const rev = $("bt-prop-reveal");
      if (rev) {
        /* Re-read on the way IN rather than only at render time: the
           usual route to this switch is via the prop settings, and
           the numbers underneath it have to be the ones just set. */
        if (propChk.checked) {
          const inner = rev.querySelector(".bt-prop-caps");
          const next = btPropLimitsHtml();
          if (inner && next) inner.outerHTML = next;
        }
        rev.classList.toggle("is-on", propChk.checked);
        rev.setAttribute("aria-hidden", String(!propChk.checked));
      }
    };
    const propGo = $("bt-prop-go");
    if (propGo) propGo.onclick = () => openPropFocus();
    const stopBt = $("bt-stop");
    if (stopBt) stopBt.onclick = () => cancelBacktest();
    const goBt = $("h-bt");
    if (goBt) goBt.onclick = () => {
      const stSel = $("bt-st");
      // An uploaded strategy is not a builtin, and saying it is was the
      // whole of "unknown builtin strategy 'my_strategy'" on a file that
      // had uploaded, loaded and armed perfectly. The engine already
      // reports each strategy's kind; carry it instead of assuming.
      const stOpt = stSel ? stSel.options[stSel.selectedIndex] : null;
      const span = btSpan();
      const r = btRange(span);
      // Refused here rather than sent: the engine would answer "no bars
      // in that period", which reads like a data problem for what is
      // really a typo in a date field.
      if (span === "custom" && (!r.from || !r.to)) {
        toast(I18N.t("bt.period_pick"));
        return false;
      }
      if (r.from && r.to && r.from > r.to) {
        toast(I18N.t("bt.period_backwards"));
        return false;
      }
      return startBacktest({
        symbol: String($("bt-sym")?.value || S.symbol || "").trim(),
        timeframe: String($("bt-tf")?.value || S.timeframe || "M15"),
        name: String(stSel?.value || "ema_rsi"),
        kind: String((stOpt && stOpt.dataset && stOpt.dataset.kind) || "builtin"),
        from: r.from,
        to: r.to,
        prop: btProp(),
      });
    };
  }
  if (view === "history") {
    loadHistory();
    $("h-exp").onclick = async () => {
      const btn = $("h-exp");
      if (btn) btn.disabled = true;
      try {
        const r = await API.post("/api/export/excel", { lang: I18N.lang });
        const name = r.ok ? r.data?.filename : "";
        if (!name) {
          toast(errText(r));
          return;
        }
        // Fetch the workbook as a blob: the /api/exports route is behind
        // auth.middleware, which only accepts an Authorization header.
        const d = await API.download("/api/exports/" + encodeURIComponent(name), name);
        if (!d.ok) {
          toast(d.error === "auth_required"
            ? I18N.t("errors.session_expired")
            : errText(d));
        } else {
          toast(I18N.t("history.export_done", { name }));
        }
      } catch (err) {
        toast((err && err.message) || I18N.t("errors.generic"));
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    $("h-rst").onclick = async () => {
      const ok = await askConfirm({
        title: I18N.t("history.reset"),
        body: I18N.t("history.reset_confirm"),
        ok: I18N.t("history.reset"),
        cancel: I18N.t("common.cancel"),
        danger: true,
      });
      if (!ok) return;
      const r = await API.post("/api/history/reset", { days: 0 });
      const err = !r.ok
        ? errText(r)
        : "";
      toast(r.ok ? I18N.t("logs.archived") : String(err));
      loadHistory();
    };
  }
  if (view === "settings") {
    /* Orphan sweep first, before anything calls getElementById: the
       sheet furniture is parented to <body>, and a stale copy left
       there would be found ahead of the one just rendered - jsdom and
       browsers both resolve a duplicate id by tree order, and the
       portaled corpse comes first. show() sweeps before it rebuilds
       the stage, so this is belt and braces for anyone who re-renders
       the view directly. */
    sweepSetSheet();
    /* The focused prop page has no rail, no sheet and none of the
       other sections, so binding them would be binding nothing. Only
       the prop form and the way back exist here. */
    if (S._setFocus === "prop") {
      bindPropForm();
      bindPropEnable();
      const back = $("set-focus-back");
      if (back) back.onclick = () => closePropFocus();
      // Without a licence this page is the upgrade card, and the
      // card's links are wired at the tail of this function that the
      // early return skips.
      bindUpgradeLinks($("stage"));
      return;
    }
    bindRobotPanel();
    bindNotifySounds($("stage"));
    bindTelegramPanel();
    bindSymbolPicker();
    bindUpdatePanel();
    bindExpertsCard();
    bindStrategyToggles();
    bindPropForm();
    bindPropEnable();
    fillMt5Form();
    bindUsersPanel();
    const lk = $("pr-lock");
    if (lk) lk.onclick = async () => {
      if (lk.disabled || S.snap?.prop?.enabled === false) return;
      await API.post("/api/prop/lock", { reason: "manual" });
      await reloadSettings();
    };
    const uk = $("pr-unlock");
    if (uk) uk.onclick = async () => {
      if (uk.disabled || S.snap?.prop?.enabled === false) return;
      await API.post("/api/prop/unlock", {});
      await reloadSettings();
    };
    /* No bindings for sys-restart / sys-factory: both cards were
       removed from the system settings on request. restartSystem()
       and factoryReset() are kept - the update flow and the recovery
       paths still call them - but nothing in the settings page
       reaches them any more. */
    const licGo = $("lic-go");
    if (licGo) licGo.onclick = async () => {
      const key = String($("lic-key")?.value || "").trim();
      const r = await API.post("/api/license/activate", { key });
      const msg = $("lic-msg");
      if (r.ok) {
        toast(I18N.t("license.ok"));
        if (msg) msg.textContent = I18N.t("license.ok");
        await reloadSettings();
      } else {
        const err = r.error || "invalid_key";
        const text = I18N.t("license." + err);
        toast(text === "license." + err ? err : text);
        if (msg) msg.textContent = text === "license." + err ? err : text;
      }
    };
    const licUpd = $("lic-upd");
    if (licUpd) licUpd.onclick = async () => {
      const box = $("lic-upd-msg");
      if (box) box.textContent = I18N.t("upd.checking");
      const res = await checkForUpdate();
      if (!box) return;
      /* The licence box can report an update but not install one, so
         when there is one it hands over to the section that can,
         rather than growing a second copy of that flow. */
      box.innerHTML = updateSummaryHtml(res) + (res.available
        ? ` <button class="btn tiny ghost" id="lic-upd-go" type="button">${
            esc(I18N.t("upd.open_panel"))}</button>`
        : "");
      const go = $("lic-upd-go");
      if (go) go.onclick = () => showSetTab("set-update");
    };
    const jump = $("set-jump");
    if (jump) jump.onclick = (e) => {
      const b = e.target.closest("[data-jump]"); if (!b) return;
      showSetTab(b.dataset.jump);
      /* Picking a section is the sheet's whole purpose, so it is also
         the commonest way to dismiss it. Leaving it up over the section
         it just opened would hide the answer behind the question. */
      closeSetSheet();
    };
    showSetTab(S.setTab || "set-robot");
    bindSetSheet();
    const sav = $("s-save");
    if (sav) sav.onclick = () => saveAccountSettings(false);
    const con = $("s-con");
    if (con) con.onclick = async () => {
      await saveAccountSettings(true);
      const r = await API.post("/api/mt5/connect", {
        terminal_path: $("s-path").value, login: +$("s-login").value || 0,
        server: $("s-server").value, password: $("s-pass").value,
      });
      const text = r.ok
        ? (r.engine === "offline" ? I18N.t("settings.saved_offline") : I18N.t("status.mt5_live"))
        : (r.error || I18N.t("errors.no_mt5"));
      if ($("s-msg")) $("s-msg").textContent = text;
      toast(text);
      await refresh(false);
    };
    const ownLock = $("own-lock");
    if (ownLock) ownLock.onclick = async () => {
      const r = await API.post("/api/owner/lock", { gmail: $("own-gmail")?.value || "" });
      const msg = $("own-msg");
      if (!r.ok) {
        const text = authErrorText(r.error);
        if (msg) msg.textContent = text;
        return toast(text);
      }
      S.owner = r.data || S.owner;
      if (msg) msg.textContent = I18N.t("owner.locked");
      toast(I18N.t("owner.locked"));
    };
    const dbSave = $("db-save");
    if (dbSave) dbSave.onclick = async () => {
      const r = await API.post("/api/database", { url: $("db-url")?.value || "" });
      const msg = $("db-msg");
      if (!r.ok) {
        const text = authErrorText(r.error);
        if (msg) msg.textContent = text;
        return toast(text);
      }
      S.database = r.data || S.database;
      if (msg) msg.textContent = I18N.t("db.saved");
      toast(I18N.t("db.saved"));
    };
    const dis = $("s-dis");
    if (dis) dis.onclick = async () => { await API.post("/api/mt5/disconnect", {}); await refresh(false); };
    markLangPills();
    const langs = $("set-langs");
    if (langs) langs.onclick = async (e) => {
      const b = e.target.closest("[data-lang]"); if (!b) return;
      await setLang(b.dataset.lang);
    };
    markThemePills();
    const themes = $("set-themes");
    if (themes) themes.onclick = (e) => {
      const b = e.target.closest("[data-themebtn]"); if (!b) return;
      setTheme(b.dataset.themebtn);
    };
    paintGlassSwitch();
    const glass = $("sw-glass");
    if (glass) glass.onclick = () => { if (!glassForced()) setGlass(!glassOn()); };
    paintIntroSwitch();
    const intro = $("sw-intro");
    if (intro) intro.onclick = () => setIntroNow(!introOn());
    bindAppearance();
    markAppearancePills();
    markThemeCards();
    bindStrategyUpload();
    const tpl = $("st-tpl");
    if (tpl) tpl.onclick = async (e) => {
      e.preventDefault();
      const r = await API.get("/api/strategies/template");
      if (r.ok) {
        $("st-src").value = r.data;
        const blob = new Blob([r.data], { type: "text/x-python" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = "aurion_strategy_template.py"; a.click();
      }
    };
    const up = $("st-up");
    if (up) up.onclick = () => strategyUploadOrSave();
  }
  if (view === "about") {
    const chk = $("about-check-update");
    if (chk) chk.onclick = async () => {
      const el = $("about-update-status");
      if (el) el.textContent = I18N.t("upd.checking");
      const res = await checkForUpdate();
      if (el) el.innerHTML = updateSummaryHtml(res);
    };
    // auto check - async IIFE
    (async () => {
      try {
        const r = await API.get('/api/system/update/state');
        const el = $("about-update-status");
        if(el && r.ok && r.data){
          el.innerHTML = r.data.update_available
            ? esc(I18N.t('upd.available')+': '+(r.data.latest?.version||''))
            : icon("check") + ' ' + esc(I18N.t('upd.uptodate')+' - v'+(S.version||'1.0.0'));
        }
      } catch {}
    })();
  }
  if (view === "upgrade") {
    const store = $("up-store");
    if (store) store.onclick = () => {
      const u = (S.snap && S.snap.license && S.snap.license.store_url) || "";
      if (u) window.open(u, "_blank", "noopener");
      else toast(I18N.t("upgrade.store_unset"));
    };
    const go = $("up-go");
    if (go) go.onclick = () => upgradeActivate();
    const keyIn = $("up-key");
    if (keyIn) keyIn.addEventListener("keydown", (e) => { if (e.key === "Enter") upgradeActivate(); });
  }
  bindUpgradeLinks($("stage"));
  if (view === "profile") bindProfile();
}

async function upgradeActivate() {
  const key = String($("up-key")?.value || "").trim();
  const err = $("up-err");
  const res = $("up-result");
  if (!key) { if (err) err.textContent = I18N.t("lic.need_key"); return; }
  const r = await API.post("/api/license/activate", { key });
  if (!r.ok) {
    if (err) err.textContent = licErrText(r.error, r);
    if (res) res.textContent = "";
    return;
  }
  const lic = r.license || {};
  if (err) err.textContent = "";
  if (res) {
    res.textContent = I18N.t("lic.activated") + " · " + planLabel(lic) +
      (lic.days_left != null ? " — " + I18N.t("upgrade.days") + ": " + fmt(lic.days_left, 0) : "");
  }
  toast(I18N.t("lic.activated"));
  await refresh(false);
  show("upgrade", { animate: false, closeMenu: false, nav: false });
}

function licGateToast(r) {
  if (r && r.error === "premium_required") {
    toast(I18N.t("lic.err_locked"));
    show("upgrade");
    return true;
  }
  return false;
}

function bindStrategyToggles() {
  document.querySelectorAll("button.switch[data-st]").forEach((b) => {
    b.onclick = async () => {
      const name = b.dataset.st;
      const on = !b.classList.contains("on");
      // Painted before the request goes out: the engine round trip is the
      // one moment a switch must not feel slow. If it is refused, the two
      // markers go back together.
      paintStrategyEnabled(name, on);
      const r = await API.post("/api/strategies/toggle", { name, enabled: on });
      if (!r.ok) paintStrategyEnabled(name, !on);
      toast(r.ok ? I18N.t(on ? "strategies.enable" : "strategies.disable") : (errText(r)));
      if (r.ok && r.strategy) {
        S.snap = S.snap || {};
        S.snap.strategy = r.strategy;
      }
      await refresh(false);
      patchStrategyLive();
    };
  });
  document.querySelectorAll("[data-st-edit]").forEach((b) => {
    b.onclick = () => startStrategyEdit(b.dataset.stEdit);
  });
  document.querySelectorAll("[data-st-del]").forEach((b) => {
    b.onclick = () => deleteCustomStrategy(b.dataset.stDel);
  });
}

// ---------------------------------------------------------------------------
// Strategy file intake: drag & drop or click-to-browse.
//
// The drag listeners live on `document` and are installed once at boot.  Every
// view re-render replaces the drop-zone element, which used to take its
// listeners with it - that is why dropping a file stopped working after the
// first refresh.  Document-level handling also makes the whole Strategies tab
// a drop target and stops the browser from navigating to the dropped file.
// ---------------------------------------------------------------------------
const STRATEGY_FILE_RE = /\.(py|txt)$/i;

function strategyDropActive() {
  return S.view === "strategies" && Boolean($("st-drop")) && licFeat("strategy_upload");
}

function dragHasFiles(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.types) return Array.prototype.indexOf.call(dt.types, "Files") !== -1;
  return Boolean(dt.files && dt.files.length);
}

async function takeStrategyFile(file) {
  if (!file) return;
  if (!STRATEGY_FILE_RE.test(file.name || "")) {
    toast(I18N.t("strategies.bad_type"));
    return;
  }
  const drop = $("st-drop");
  if (drop) drop.classList.add("has-file");
  if ($("st-file")) $("st-file").value = file.name || "custom.py";
  let text = "";
  try {
    text = await file.text();
  } catch {
    try { text = await new Response(file).text(); } catch { text = ""; }
  }
  if (!text) {
    toast(I18N.t("strategies.bad_read"));
    return;
  }
  if ($("st-src")) $("st-src").value = text;
  // There is now something to look at, so offer it rather than hiding
  // the file the trader just chose behind a button.
  setStrategyCodeOpen(true);
  paintStrategyCodeNote();
  const hint = $("st-drop-name");
  if (hint) hint.textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB`;
  toast(I18N.t("strategies.file_ready", { name: file.name }));
}

function bindStrategyDropTarget() {
  if (document._stDropBound) return;
  document._stDropBound = true;
  let depth = 0;
  const mark = (on) => { const z = $("st-drop"); if (z) z.classList.toggle("over", on); };
  document.addEventListener("dragenter", (e) => {
    if (!strategyDropActive() || !dragHasFiles(e)) return;
    e.preventDefault();
    depth++;
    mark(true);
  });
  document.addEventListener("dragover", (e) => {
    if (!strategyDropActive() || !dragHasFiles(e)) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = "copy"; } catch { /* older engines */ }
  });
  document.addEventListener("dragleave", () => {
    if (!strategyDropActive()) return;
    depth = Math.max(0, depth - 1);
    if (!depth) mark(false);
  });
  document.addEventListener("drop", (e) => {
    if (!strategyDropActive()) return;
    e.preventDefault();
    depth = 0;
    mark(false);
    takeStrategyFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
  });
}

function bindStrategyUpload() {
  bindStrategyDropTarget();
  const pick = $("st-file-pick");
  if (pick && !pick._bound) {
    pick._bound = true;
    pick.addEventListener("change", () => takeStrategyFile(pick.files && pick.files[0]));
  }
  const tpl = $("st-tpl");
  if (tpl && !tpl._bound) {
    tpl._bound = true;
    tpl.onclick = async (e) => {
      e.preventDefault();
      const r = await API.get("/api/strategies/template");
      if (r.ok) {
        if ($("st-src")) $("st-src").value = r.data;
        setStrategyCodeOpen(true);
        paintStrategyCodeNote();
        const blob = new Blob([r.data], { type: "text/x-python" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = "aurion_strategy_template.py"; a.click();
      }
    };
  }
  const code = $("st-code-btn");
  if (code && !code._bound) {
    code._bound = true;
    code.onclick = () => setStrategyCodeOpen(!strategyCodeIsOpen());
  }
  const src = $("st-src");
  if (src && !src._bound) {
    src._bound = true;
    src.addEventListener("input", paintStrategyCodeNote);
  }
  const up = $("st-up");
  if (up && !up._bound) {
    up._bound = true;
    up.onclick = () => strategyUploadOrSave();
  }
  const cancel = $("st-cancel");
  if (cancel && !cancel._bound) {
    cancel._bound = true;
    cancel.onclick = (e) => { e.preventDefault(); setStrategyEditMode(null); };
  }
  // A view re-render wipes the form — put the editing session back on screen.
  restoreStrategyEditor(true);
}
async function fillMt5Form() {
  const prefs = S.prefs || {};
  try {
    const r = await API.get("/api/config");
    const mt = (r && r.data && r.data.mt5) || {};
    const acc = (S.snap && S.snap.mt5 && S.snap.mt5.account) || {};
    if ($("s-path")) $("s-path").value = prefs.mt5_path || mt.terminal_path || "";
    if ($("s-login")) $("s-login").value = prefs.mt5_login || mt.login || acc.login || "";
    if ($("s-server")) $("s-server").value = prefs.mt5_server || mt.server || acc.server || "";
  } catch {
    if ($("s-path")) $("s-path").value = prefs.mt5_path || "";
    if ($("s-login")) $("s-login").value = prefs.mt5_login || "";
    if ($("s-server")) $("s-server").value = prefs.mt5_server || "";
  }
}
async function saveAccountSettings(quiet) {
  const body = {
    mt5_path: $("s-path")?.value || "",
    mt5_login: $("s-login")?.value || "",
    mt5_server: $("s-server")?.value || "",
    last_view: S.view,
    language: I18N.lang,
    symbol: S.symbol || "",
    timeframe: S.timeframe || "M15",
  };
  const r = await API.post("/api/profile/settings", body);
  if (r.ok) S.prefs = r.data || body;
  try {
    await API.post("/api/config", {
      mt5: {
        terminal_path: body.mt5_path,
        login: Number(body.mt5_login) || 0,
        server: body.mt5_server,
      },
    });
  } catch { /* engine overlay is best-effort */ }
  if (!quiet) {
    const text = r.ok ? I18N.t("settings.saved_account") : (errText(r));
    if ($("s-msg")) $("s-msg").textContent = text;
    toast(text);
  }
  return r;
}
async function loadAccountSettings() {
  try {
    const r = await API.get("/api/profile/settings");
    if (r && r.ok && r.data) {
      S.prefs = r.data;
      if (r.data.symbol) S.symbol = r.data.symbol;
      if (r.data.timeframe) S.timeframe = r.data.timeframe;
    }
  } catch { S.prefs = S.prefs || {}; }
  // Startup / refresh always opens the command center, not the settings tab.
  S.view = "command";
}

async function reloadSettings() {
  const stage = $("stage");
  const y = stage ? stage.scrollTop : 0;
  await refresh(false);
  if (S.view === "settings") {
    show("settings", { animate: false, closeMenu: false });
    requestAnimationFrame(() => {
      const again = $("stage");
      if (again) again.scrollTop = y;
    });
  }
}
function paintSwitch(el, on) {
  if (!el) return;
  el.classList.toggle("on", Boolean(on));
  el.setAttribute("aria-pressed", on ? "true" : "false");
}

/* The approval controls, applied as they are moved.
 *
 * Same reasoning as the prop form: these are limits on a robot that
 * is trading now, and a number sitting unsaved in a box while the
 * robot keeps taking the trades it was told to is the failure mode,
 * not the safeguard. Debounced for the sliders, which fire
 * continuously while being dragged. */
function bindApprovalPanel() {
  const sw = $("ap-on");
  const fields = $("ap-fields");
  if (!sw && !fields) return;
  let timer = 0;

  const read = () => ({
    enabled: sw ? sw.classList.contains("on") : true,
    min_score: Number($("ap-score")?.value ?? 0.55),
    confirm_bars: Number($("ap-bars")?.value ?? 1),
    max_chase_atr: Number($("ap-chase")?.value ?? 0.5),
    allow_forming: Boolean($("ap-forming")?.classList.contains("on")),
  });

  const push = async () => {
    timer = 0;
    const body = read();
    const r = await API.post("/api/auto", { conviction: body });
    if (!r || r.ok === false) { toast(errText(r)); return; }
    S.snap = S.snap || {};
    S.snap.conviction = r.conviction || body;
  };
  const queue = () => { clearTimeout(timer); timer = setTimeout(push, 350); };

  if (sw) sw.onclick = () => {
    const on = !sw.classList.contains("on");
    paintSwitch(sw, on);
    if (fields) fields.classList.toggle("is-off", !on);
    queue();
  };
  const fm = $("ap-forming");
  if (fm) fm.onclick = () => { paintSwitch(fm, !fm.classList.contains("on")); queue(); };

  const live = (id, out, fmtv) => {
    const el = $(id);
    const lbl = $(out);
    if (!el) return;
    el.oninput = () => {
      if (lbl) lbl.textContent = fmtv(Number(el.value));
      queue();
    };
  };
  live("ap-score", "ap-score-n", (v) => `${Math.round(v * 100)}%`);
  live("ap-bars", "ap-bars-n", (v) => String(v));
  live("ap-chase", "ap-chase-n", (v) => `${v.toFixed(2)} ATR`);
}

function bindRobotPanel() {
  bindApprovalPanel();
  const auto = $("st-auto");
  if (auto) auto.onclick = async () => {
    if (auto.dataset.busy) return;
    auto.dataset.busy = "1";
    const on = !auto.classList.contains("on");
    paintSwitch(auto, on);
    const sub = auto.closest(".auto-banner")?.querySelector(".sub");
    if (sub) sub.textContent = I18N.t(on ? "exec.auto_on" : "exec.auto_off");
    try {
      const r = await API.post("/api/auto", { enabled: on });
      if (!r.ok) {
        paintSwitch(auto, !on);
        if (sub) sub.textContent = I18N.t(!on ? "exec.auto_on" : "exec.auto_off");
        toast(errText(r));
        return;
      }
      S.snap = S.snap || {};
      if (r.strategy) S.snap.strategy = r.strategy;
      else S.snap.strategy = { ...(S.snap.strategy || {}), auto_trade: on };
      S.snap.auto_trade = r.auto_trade !== undefined ? r.auto_trade : on;
      toast(I18N.t(on ? "exec.auto_on" : "exec.auto_off"));
      await reloadSettings();
    } finally {
      delete auto.dataset.busy;
    }
  };
  const ai = $("st-ai");
  if (ai) ai.onclick = () => ai.classList.toggle("on");
  const saveAi = async (quiet) => {
    const r = await API.post("/api/auto", {
      require_ai_agree: $("st-ai")?.classList.contains("on"),
      min_ai_confidence: +($("st-conf")?.value || 0.35),
    });
    if (!quiet) toast(r.ok ? I18N.t("common.save") : r.error);
    await refresh(false);
    return r;
  };
  // No save button: flipping the switch is the decision, so it persists
  // immediately - the same contract as every other switch on this page.
  const aiSwitch = $("st-ai");
  if (aiSwitch) aiSwitch.onclick = () => {
    aiSwitch.classList.toggle("on");
    aiSwitch.setAttribute("aria-pressed", aiSwitch.classList.contains("on") ? "true" : "false");
    saveAi(true);
  };
  // "Open between 1 and N trades": the ceiling the robot never crosses and
  // how many tickets a strong setup is allowed to take at once.
  const saveSlots = async (quiet) => {
    const lo = Math.max(1, Math.min(20, +($("st-min-trades")?.value || 1)));
    let hi = Math.max(1, Math.min(20, +($("st-max-trades")?.value || 2)));
    if (hi < lo) hi = lo;
    if ($("st-max-trades")) $("st-max-trades").value = hi;
    const r = await API.post("/api/auto", {
      min_open_trades: lo,
      max_open_trades: hi,
      /* smart_filters is deliberately not sent any more.
         The switch that set it was removed from the settings by request.
         The engine keeps whatever value it already had - leaving the
         control out of the payload means this panel stops overwriting it
         with the state of a switch that no longer exists, which is what
         an absent element's ?.classList would have done: undefined, every
         save, silently turning the filters off for everybody. */
      min_signal_quality: +($("st-quality")?.value || 0.55),
    });
    if (!quiet) toast(r.ok ? I18N.t("common.save") : (errText(r)));
    await refresh(false);
    return r;
  };
  // The worked example follows the fields as they are typed in, so the two
  // numbers stop being abstract before anything is saved.
  const slotExample = () => {
    const el = $("st-slots-demo");
    if (!el) return;
    const lo = Math.max(1, Math.min(20, +($("st-min-trades")?.value || 1)));
    const hi = Math.max(lo, Math.min(20, +($("st-max-trades")?.value || 2)));
    el.innerHTML = slotsDemoHtml(lo, hi);
  };
  ["st-min-trades", "st-max-trades"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", slotExample);
    el.addEventListener("change", () => saveSlots(true));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") saveSlots(true); });
  });
  const quality = $("st-quality");
  if (quality) {
    const qpct = $("st-quality-pct");
    const qnote = $("st-quality-note");
    const paint = () => {
      const pct = Math.round(+quality.value * 100);
      if (qpct) qpct.textContent = pct + "%";
      // The sentence under the slider changes with it, so the number means
      // something while it is being dragged rather than after it is saved.
      if (qnote) qnote.textContent = I18N.t("slots.q_now_" + (pct >= 70 ? "tight" : pct >= 45 ? "mid" : "loose"));
      const first = document.querySelector(".q-does ol li");
      if (first) first.textContent = I18N.t("slots.q_does_1", { pct });
    };
    quality.addEventListener("input", paint);
    quality.addEventListener("change", () => saveSlots(true));
  }
  const conf = $("st-conf");
  if (conf) {
    const pct = $("st-conf-pct");
    conf.addEventListener("input", () => { if (pct) pct.textContent = Math.round(+conf.value * 100) + "%"; });
    conf.addEventListener("change", () => saveAi(true));
    conf.addEventListener("keydown", (e) => { if (e.key === "Enter") saveAi(true); });
  }
  // Lot sizing mode: auto (per-strategy preset) vs manual (fixed user lot).
  const saveVol = async (mode, quiet) => {
    const body = { volume_mode: mode };
    if (mode === "manual") body.manual_volume = +($("st-vol")?.value || 0.10);
    const r = await API.post("/api/auto", body);
    if (!quiet) toast(r.ok ? I18N.t("common.save") : (errText(r)));
    await refresh(false);
    if (S.view === "settings") show("settings", { animate: false, closeMenu: false });
    return r;
  };
  const volTabs = $("vol-tabs");
  if (volTabs) volTabs.onclick = (e) => {
    const b = e.target.closest("[data-vm]"); if (!b) return;
    saveVol(b.dataset.vm === "manual" ? "manual" : "auto", false);
  };
  // The +/- pair beside the lot field. The press itself fires input and
  // change on the field, so the money line below it and the save path
  // underneath both run exactly as they do for a typed number.
  bindLotSteppers($("vol-field"));
  const stVol = $("st-vol");
  if (stVol) {
    const commit = async () => {
      await saveVol("manual", true);
      // Same number on the ticket and the EA chart, immediately.
      paintLotEverywhere(Number(stVol.value) || deskLot());
    };
    /* The money line is about this lot, so it follows every keystroke
       here, not just a committed save. Same state object as the cap
       field uses - see liveMoney. */
    stVol.addEventListener("input", () => {
      const at = $("st-money-at-lot");
      if (at) at.textContent = moneyAtLot(liveMoney());
    });
    /* Saving is deferred a moment, because a stepper is pressed in
       runs: five taps from 0.10 to 0.15 would otherwise be five saves
       and five re-renders of this page, with the button moving out from
       under the finger each time. Typing and tabbing away still saves at
       once -- the delay is shorter than the gap between two taps. */
    const commitSoon = () => {
      if (S._lotSaveTimer) clearTimeout(S._lotSaveTimer);
      S._lotSaveTimer = setTimeout(() => { S._lotSaveTimer = null; commit(); }, 600);
    };
    stVol.addEventListener("change", commitSoon);
    stVol.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (S._lotSaveTimer) { clearTimeout(S._lotSaveTimer); S._lotSaveTimer = null; }
      commit();
    });
  }
  const news = $("st-news");
  if (news) news.onclick = async () => {
    if (news.disabled || news.dataset.busy) return;
    news.dataset.busy = "1";
    const on = !news.classList.contains("on");
    paintSwitch(news, on);
    try {
      const r = await API.post("/api/auto", { news_trade: on });
      if (!r.ok) {
        paintSwitch(news, !on);
        if (licGateToast(r)) return;
        toast(errText(r));
        return;
      }
      toast(I18N.t(on ? "strategies.news_on" : "strategies.news_off"));
      await reloadSettings();
    } finally {
      delete news.dataset.busy;
    }
  };
  // Auto entry point: rest the robot's order at a price with the stop and
  // target attached, instead of taking the market the second a candle shuts.
  const autoEntry = $("st-autoentry");
  if (autoEntry) autoEntry.onclick = async () => {
    if (autoEntry.disabled || autoEntry.dataset.busy) return;
    autoEntry.dataset.busy = "1";
    const on = !autoEntry.classList.contains("on");
    paintSwitch(autoEntry, on);
    try {
      const r = await API.post("/api/auto", { auto_entry: { enabled: on } });
      if (!r.ok) {
        paintSwitch(autoEntry, !on);
        if (licGateToast(r)) return;
        toast(errText(r));
        return;
      }
      toast(I18N.t(on ? "autoentry.on" : "autoentry.off"));
      await reloadSettings();
    } finally {
      delete autoEntry.dataset.busy;
    }
  };
  // The broker line follows the field as it is typed, or it is a
  // conversion of whatever was there when the page was drawn.
  for (const id of ["pr-hs", "pr-he"]) {
    const field = $(id);
    if (!field) continue;
    const echo = document.querySelector(`.prop-at-broker[data-for="${id}"]`);
    if (!echo) continue;
    field.addEventListener("input", () => { echo.textContent = brokerEcho(field.value); });
  }

  /* The "at this lot it is X" line answers a question the trader is
     asking while typing, so it is recomputed from the fields rather
     than from the last saved state - waiting for a round trip to say
     what 0.10 lots would cost makes the number useless for deciding
     what to type. */
  const repaintMoney = (saved) => {
    const live = liveMoney(saved);
    const at = $("st-money-at-lot");
    if (at) at.textContent = moneyAtLot(live);
    const unit = $("st-money-unit");
    if (unit) unit.textContent = moneyUnit(live);
    const note = $("st-money-ref");
    if (note) note.textContent = moneyScopeNote(live);
    // Automatic mode: which half of the card is showing, and the
    // sentence that says what the percentage currently works out to.
    const auto = moneyMode(live) === "auto";
    if ($("money-auto")) $("money-auto").hidden = !auto;
    if ($("money-fixed")) $("money-fixed").hidden = auto;
    if ($("st-money-auto-note")) $("st-money-auto-note").textContent = moneyAutoNote(live);
    if ($("st-money-reach")) $("st-money-reach").textContent = moneyReach(live);
    if ($("st-money-off-note")) {
      $("st-money-off-note").textContent = I18N.t(auto ? "money.auto_always_on" : "money.zero_off");
    }
  };
  const modeTabs = $("money-mode-tabs");
  if (modeTabs) modeTabs.onclick = (e) => {
    const b = e.target.closest("button[data-mmode]");
    if (!b) return;
    [...modeTabs.querySelectorAll("button")].forEach((x) => x.classList.toggle("on", x === b));
    repaintMoney();
  };
  const moneyPct = $("st-money-pct");
  if (moneyPct) {
    moneyPct.addEventListener("input", () => repaintMoney());
    moneyPct.addEventListener("change", () => repaintMoney());
  }
  /* Changing the scope does not save it - Save does. It repaints,
     because the number beside the field means something different
     under each reading and showing the old meaning next to the new
     choice is how somebody saves the wrong one. */
  const scopeTabs = $("money-scope-tabs");
  if (scopeTabs) scopeTabs.onclick = (e) => {
    const b = e.target.closest("button[data-scope]");
    if (!b) return;
    [...scopeTabs.querySelectorAll("button")].forEach((x) => x.classList.toggle("on", x === b));
    repaintMoney();
  };
  const moneyCap = $("st-money-cap");
  if (moneyCap) {
    moneyCap.addEventListener("input", () => repaintMoney());
    moneyCap.addEventListener("change", () => repaintMoney());
  }
  const moneySave = $("st-money-save");
  if (moneySave) moneySave.onclick = async () => {
    const field = $("st-money-cap");
    const picked = document.querySelector("#money-scope-tabs button.on");
    const mode = document.querySelector("#money-mode-tabs button.on");
    const auto = Boolean(mode && mode.dataset.mmode === "auto");
    const r = await API.post("/api/money", {
      max_loss_per_lot: +(field?.value || 0),
      scope: picked ? picked.dataset.scope : "trade",
      mode: auto ? "auto" : "fixed",
      ...(auto ? { risk_pct: +($("st-money-pct")?.value || 0) } : {}),
    });
    if (!r.ok) { toast(errText(r)); return; }
    const reach = $("st-money-reach");
    if (reach) reach.textContent = moneyReach(r.money || {});
    repaintMoney(r.money || {});
    toast(I18N.t(auto
      ? "money.saved_auto"
      : (Number(r.money?.max_loss_per_lot) ? "money.saved" : "money.saved_off")));
    await reloadSettings();
  };

  bindPropGuide();

  const tzSel = $("sys-tz");
  if (tzSel) tzSel.onchange = async () => {
    const r = await API.post("/api/timezone", { timezone: tzSel.value });
    if (!r.ok) { toast(errText(r)); return; }
    const label = r.system?.label || tzSel.value;
    toast(I18N.t("sys.tz_set", { z: label }));
    await reloadSettings();
  };

  const rfSw = $("st-rf");
  if (rfSw) rfSw.onclick = async () => {
    if (rfSw.disabled || rfSw.dataset.busy) return;
    rfSw.dataset.busy = "1";
    const on = !rfSw.classList.contains("on");
    paintSwitch(rfSw, on);
    try {
      const r = await API.post("/api/risk_free", { enabled: on, ladder: on });
      if (!r.ok) {
        paintSwitch(rfSw, !on);
        toast(errText(r));
        return;
      }
      toast(I18N.t(on ? "strategies.rf_on" : "strategies.rf_off"));
      await reloadSettings();
    } finally {
      delete rfSw.dataset.busy;
    }
  };
  const rfSteps = $("st-rf-steps");
  if (rfSteps) {
    const n = $("st-rf-steps-n");
    rfSteps.addEventListener("input", () => {
      if (n) n.textContent = String(rfSteps.value);
      // Redraw the named rungs as the slider moves, so the trader is
      // choosing between "TP1, TP2, TP3" and not between 3 and 4.
      const ladder = $("st-rf-ladder");
      const steps = Math.max(1, Math.min(5, +rfSteps.value || 3));
      if (ladder) {
        ladder.innerHTML = rfLadderHtml({
          steps,
          rungs: Array.from({ length: steps }, (_, i) => ({
            step: i + 1,
            label: `TP${i + 1}`,
            moves_to: i === 0 ? "entry" : `TP${i}`,
            fraction: (i + 1) / steps,
          })),
        });
      }
    });
    rfSteps.addEventListener("change", async () => {
      const r = await API.post("/api/risk_free", { steps: +rfSteps.value });
      if (!r.ok) toast(errText(r));
      await refresh(false);
    });
  }

  const dgSw = $("st-danger");
  if (dgSw) dgSw.onclick = async () => {
    if (dgSw.disabled || dgSw.dataset.busy) return;
    dgSw.dataset.busy = "1";
    const on = !dgSw.classList.contains("on");
    paintSwitch(dgSw, on);
    try {
      const r = await API.post("/api/danger", { enabled: on });
      if (!r.ok) {
        paintSwitch(dgSw, !on);
        toast(errText(r));
        return;
      }
      toast(I18N.t(on ? "strategies.danger_on" : "strategies.danger_off"));
      await reloadSettings();
    } finally {
      delete dgSw.dataset.busy;
    }
  };
  const dgSens = $("st-danger-sens");
  if (dgSens) {
    const pct = $("st-danger-pct");
    dgSens.addEventListener("input", () => { if (pct) pct.textContent = dgSens.value + "%"; });
    dgSens.addEventListener("change", async () => {
      const r = await API.post("/api/danger", { sensitivity: +dgSens.value });
      if (!r.ok) toast(errText(r));
      await refresh(false);
    });
  }
  const tabs = $("style-tabs");
  if (tabs) tabs.onclick = async (e) => {
    const b = e.target.closest("[data-style]"); if (!b) return;
    if (b.disabled) { toast(I18N.t("lic.err_locked")); show("upgrade"); return; }
    const r = await API.post("/api/auto", { trade_style: b.dataset.style });
    if (licGateToast(r)) return;
    toast(r.ok ? I18N.t("style." + b.dataset.style) : (errText(r)));
    await refresh(false);
    if (S.view === "settings") show("settings", { animate: false, closeMenu: false });
  };
}

async function loadUsers() {
  if (!S.user || !S.user.is_owner) return;
  try {
    const [u, a] = await Promise.all([API.get("/api/users"), API.get("/api/access?limit=80")]);
    S.users = (u && u.ok && u.data) || [];
    S.access = (a && a.ok && a.data) || [];
  } catch {
    S.users = S.users || [];
    S.access = S.access || [];
  }
}
function bindUsersPanel() {
  if (!S.user || !S.user.is_owner) return;
  if (!Array.isArray(S.users)) {
    loadUsers().then(() => {
      if (S.view === "settings") show("settings", { animate: false, closeMenu: false });
    });
  }
  const add = $("u-add");
  if (add) add.onclick = async () => {
    const username = String($("u-name")?.value || "").trim();
    const password = String($("u-pass")?.value || "");
    const role = String($("u-role")?.value || "trader");
    const msg = $("u-msg");
    const r = await API.post("/api/users", { username, password, role, language: I18N.lang });
    if (!r.ok) {
      const map = { identity: "auth.identity", weak_password: "auth.weak_password", need_fields: "auth.need_fields", forbidden: "errors.forbidden" };
      const text = I18N.t(map[r.error] || "errors.generic");
      if (msg) msg.textContent = text;
      toast(text);
      return;
    }
    if (msg) msg.textContent = I18N.t("users.created");
    toast(I18N.t("users.created"));
    await loadUsers();
    if (S.view === "settings") show("settings", { animate: false, closeMenu: false });
  };
  document.querySelectorAll("[data-user-toggle]").forEach((b) => {
    b.onclick = async () => {
      const id = b.getAttribute("data-user-toggle");
      const off = b.getAttribute("data-off") === "1";
      const r = await API.post(`/api/users/${encodeURIComponent(id)}/${off ? "disable" : "enable"}`, {});
      if (!r.ok) return toast(I18N.t(r.error === "self" ? "errors.self" : "errors.forbidden"));
      await loadUsers();
      if (S.view === "settings") show("settings", { animate: false, closeMenu: false });
    };
  });
}
function bindPropEnable() {
  const seen = new Set();
  const switches = [...document.querySelectorAll("[data-prop-enable], #prop-enable")].filter((el) => {
    if (seen.has(el)) return false;
    seen.add(el);
    return true;
  });
  switches.forEach((sw) => {
    sw.onclick = async () => {
      if (sw.dataset.busy) return;
      switches.forEach((el) => { el.dataset.busy = "1"; });
      const on = !sw.classList.contains("on");
      switches.forEach((el) => paintSwitch(el, on));
      const sub = $("prop-enable-sub");
      if (sub) sub.textContent = I18N.t(on ? "risk.prop_on" : "risk.prop_off");
      const lk = $("pr-lock");
      const uk = $("pr-unlock");
      if (lk) lk.disabled = !on;
      if (uk) uk.disabled = !on;
      try {
        const r = await API.post("/api/prop/enable", { enabled: on });
        if (!r.ok) {
          switches.forEach((el) => paintSwitch(el, !on));
          if (sub) sub.textContent = I18N.t(!on ? "risk.prop_on" : "risk.prop_off");
          if (lk) lk.disabled = on;
          if (uk) uk.disabled = on;
          if (!licGateToast(r)) toast(errText(r));
          return;
        }
        S.snap = S.snap || {};
        S.snap.prop = { ...(S.snap.prop || {}), enabled: on, ...(r.prop || r.data || {}) };
        toast(I18N.t(on ? "risk.prop_on" : "risk.prop_off"));
        await reloadSettings();
      } finally {
        switches.forEach((el) => { delete el.dataset.busy; });
      }
    };
  });
}

function customPropPayload() {
  return {
    id: "custom",
    max_daily_loss_pct: +$("pr-dday").value, max_drawdown_pct: +$("pr-mdd").value,
    max_daily_profit_pct: +($("pr-dtp")?.value || 0),
    max_lot: +$("pr-lot").value, max_open_trades: +$("pr-n").value,
    max_positions_per_symbol: +($("pr-ps")?.value || 1),
    max_risk_per_trade_pct: +($("pr-risk")?.value || 0),
    max_consecutive_losses: +($("pr-cl")?.value || 0),
    min_minutes_between_trades: +($("pr-gap")?.value || 0),
    friday_close_utc_hour: +($("pr-fri")?.value || 21),
    trading_hours: { start: $("pr-hs")?.value || "00:15", end: $("pr-he")?.value || "23:45", weekdays: [0, 1, 2, 3, 4] },
    allowed_symbols: $("pr-syms")?.value || "",
    on_violation: $("pr-vio")?.value || "flatten_and_lock",
    news_filter: Boolean($("pr-news")?.checked),
    allow_weekend: Boolean($("pr-we")?.checked),
    allow_hold_over_weekend: Boolean($("pr-hold")?.checked),
    min_hold_minutes: +($("pr-holdmin")?.value || 0),
    max_hold_hours: +($("pr-maxhold")?.value || 0),
    max_trades_per_day: +($("pr-dayn")?.value || 0),
    max_lot_per_symbol: +($("pr-lotsym")?.value || 0),
    profit_target_pct: +($("pr-pt")?.value || 0),
    news_blackout_before: +($("pr-nb")?.value || 15),
    news_blackout_after: +($("pr-na")?.value || 15),
    hedging_allowed: Boolean($("pr-hedge")?.checked),
    throttle_entries: Boolean($("pr-throttle")?.checked),
  };
}

/* ---------------------------------------------------------------------------
 * Allowed symbols — a selection list, never a free-text field.
 *
 * The engine's prop profile stores ``allowed_symbols`` as a comma-separated
 * string, so the picker writes back to the same hidden input the save path
 * already reads; only the way the user picks symbols changes.
 * ------------------------------------------------------------------------- */
const SYM_PICK = { all: [], source: "", selected: new Set(), open: false };

async function loadSymbolChoices() {
  if (SYM_PICK.all.length) return SYM_PICK.all;
  try {
    const r = await API.get("/api/symbols");
    const d = (r && r.data) || {};
    SYM_PICK.all = Array.isArray(d.symbols) ? d.symbols.map((x) => String(x).toUpperCase()) : [];
    SYM_PICK.source = d.source || "";
  } catch (_) {
    SYM_PICK.all = [];
  }
  return SYM_PICK.all;
}

function symPaintList(filter) {
  const list = $("pr-syms-list");
  if (!list) return;
  const q = String(filter || "").trim().toUpperCase();
  const rows = SYM_PICK.all.filter((s) => !q || s.includes(q));
  list.innerHTML = rows.length
    ? rows
        .map(
          (sym) =>
            `<label class="sym-row${SYM_PICK.selected.has(sym) ? " on" : ""}" data-sym="${esc(sym)}">` +
            `<input type="checkbox" value="${esc(sym)}"${SYM_PICK.selected.has(sym) ? " checked" : ""} />` +
            `<span>${esc(sym)}</span></label>`,
        )
        .join("")
    : `<div class="sym-empty">${esc(I18N.t("risk.symbols_empty"))}</div>`;
  symPaintFoot();
}

function symPaintFoot() {
  const foot = $("pr-syms-foot");
  const label = $("pr-syms-label");
  const n = SYM_PICK.selected.size;
  if (foot) foot.textContent = I18N.t("risk.symbols_count", { n });
  if (label) {
    // The chosen symbols are shown as chips on the control itself. A count
    // alone ("6 selected") forces the trader to open the panel to find out
    // which six, which is the question they actually have.
    if (!n) {
      label.innerHTML = `<em class="sym-none">${esc(I18N.t("risk.symbols_all_allowed"))}</em>`;
    } else {
      const picks = Array.from(SYM_PICK.selected).sort();
      const shown = picks.slice(0, 6);
      label.innerHTML = shown.map((sym) =>
        `<span class="sym-chip">${esc(sym)}<i data-unpick="${esc(sym)}" title="${esc(I18N.t("risk.symbols_clear"))}">&times;</i></span>`
      ).join("") + (picks.length > shown.length
        ? `<span class="sym-chip more">+${picks.length - shown.length}</span>` : "");
    }
  }
  const hidden = $("pr-syms");
  if (hidden) hidden.value = Array.from(SYM_PICK.selected).sort().join(",");
}

async function bindSymbolPicker() {
  const wrap = $("pr-syms-pick");
  if (!wrap || wrap._bound) return;
  wrap._bound = true;
  const label = $("pr-syms-label");
  if (label) label.onclick = (e) => {
    const x = e.target.closest("[data-unpick]");
    if (!x) return;
    // Do not let the click reach the button, or the panel opens as it closes.
    e.preventDefault();
    e.stopPropagation();
    SYM_PICK.selected.delete(x.getAttribute("data-unpick"));
    symPaintList($("pr-syms-q") ? $("pr-syms-q").value : "");
  };

  const btn = $("pr-syms-btn");
  const panel = $("pr-syms-panel");
  const list = $("pr-syms-list");
  const q = $("pr-syms-q");

  const seed = String($("pr-syms")?.value || "")
    .split(/[,;]/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  SYM_PICK.selected = new Set(seed);
  await loadSymbolChoices();
  // Keep symbols the profile already had even if the broker list lacks them.
  seed.forEach((x) => { if (!SYM_PICK.all.includes(x)) SYM_PICK.all.push(x); });
  SYM_PICK.all.sort();
  symPaintList("");
  symPaintFoot();

  const setOpen = (v) => {
    SYM_PICK.open = v;
    if (panel) panel.hidden = !v;
    if (btn) btn.setAttribute("aria-expanded", v ? "true" : "false");
    if (v && q) setTimeout(() => q.focus(), 0);
  };

  btn?.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!SYM_PICK.open); });
  document.addEventListener("click", (e) => {
    if (SYM_PICK.open && !wrap.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && SYM_PICK.open) setOpen(false); });
  q?.addEventListener("input", () => symPaintList(q.value));
  q?.addEventListener("click", (e) => e.stopPropagation());
  panel?.addEventListener("click", (e) => e.stopPropagation());
  $("pr-syms-all")?.addEventListener("click", () => {
    SYM_PICK.selected = new Set(SYM_PICK.all);
    symPaintList(q?.value || "");
  });
  $("pr-syms-none")?.addEventListener("click", () => {
    SYM_PICK.selected = new Set();
    symPaintList(q?.value || "");
  });
  list?.addEventListener("change", (e) => {
    const box = e.target.closest('input[type="checkbox"]');
    if (!box) return;
    const sym = String(box.value || "").toUpperCase();
    if (box.checked) SYM_PICK.selected.add(sym);
    else SYM_PICK.selected.delete(sym);
    const row = box.closest(".sym-row");
    if (row) row.classList.toggle("on", box.checked);
    symPaintFoot();
  });
}

function bindPropForm() {
  const preset = $("pr-preset");
  if (preset) {
    preset.onchange = async () => {
      const id = preset.value || "custom";
      if ($("pr-id")) $("pr-id").value = id;
      const r = await API.post("/api/prop", { profile: { id } });
      if (licGateToast(r)) return;
      toast(r.ok ? I18N.t("risk.preset_applied") : (errText(r)));
      if (r.ok) {
        if (r.data) {
          S.snap = S.snap || {};
          S.snap.prop = { ...(S.snap.prop || {}), profile: r.data, ...(r.prop || {}) };
        }
        await reloadSettings();
      }
    };
  }
  bindPropLive();
}

/* Every prop control applies itself, the moment it is moved.
 *
 * Asked for: "whatever I change in prop has to apply immediately -
 * no save-profile button, in Settings and from the backtest alike".
 * The button was not a safety net, which is the usual argument for
 * keeping one. These are not destructive edits; they are limits on a
 * robot, and the dangerous state was the one the button created - a
 * form full of numbers that LOOK like the rules in force while the
 * robot is still trading the old ones. A trader who tightened the
 * daily loss, walked away and did not press Save had tightened
 * nothing.
 *
 * Only the custom profile is editable - the built-ins ship disabled -
 * so nothing here can rewrite a factory preset.
 *
 * Debounced, because an editable number field fires on every
 * keystroke and "0.5" is four of them, two of which ("0" and "0.")
 * are rules nobody meant to set. 450 ms is long enough to finish
 * typing a number and short enough that nobody reaches for a button.
 */
function bindPropLive() {
  const host = document.querySelector(".prop-fields");
  if (!host || host.dataset.liveBound) return;
  host.dataset.liveBound = "1";
  const note = $("pr-live-note");
  let timer = 0;
  let pending = false;

  const push = async () => {
    timer = 0;
    pending = false;
    const r = await API.post("/api/prop", { profile: customPropPayload() });
    if (licGateToast(r)) return;
    if (!r.ok) {
      /* A refusal must be loud. A silent failure here is the exact
         fault the save button was being blamed for, with the button
         removed. */
      toast(errText(r));
      return;
    }
    S.snap = S.snap || {};
    S.snap.prop = { ...(S.snap.prop || {}), profile: r.data || customPropPayload(), ...(r.prop || {}) };
    if (note) {
      note.textContent = I18N.t("risk.live_saved");
      note.classList.add("is-live");
      clearTimeout(note._t);
      note._t = setTimeout(() => {
        note.textContent = I18N.t("risk.live_note");
        note.classList.remove("is-live");
      }, 1400);
    }
    /* Deliberately NOT reloadSettings(). Re-rendering the form under
       the pointer would take the focus out of the box being typed in,
       which is how a live-applying form becomes unusable. The engine
       has the value; the input already shows it. */
  };

  const queue = () => {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(push, 450);
  };

  /* `input` for the boxes as they are typed, `change` for the
     checkboxes, the selects and the time fields - which do not fire
     `input` in every engine the desk has to survive. */
  host.addEventListener("input", queue);
  host.addEventListener("change", queue);
  /* Leaving the page with an edit still in the debounce window would
     throw it away, which is the one way this could lose a change. */
  host.addEventListener("focusout", () => { if (pending) { clearTimeout(timer); push(); } });
  window.addEventListener("beforeunload", () => { if (pending) { clearTimeout(timer); push(); } });
}

/* ------------------------------------------------- backtest, while running
 *
 * A replay can run for minutes. Until now the only sign of life was a
 * spinner and a percentage, which tells the trader the engine has not
 * hung but nothing about what it is finding. The engine publishes a live
 * snapshot on every progress tick (backtest/engine.py passes equity, the
 * thinned curve, the trade count and the bar it has reached), so the run
 * is drawn as it happens: the symbol's own chart, the equity curve
 * forming, and the counters moving.
 */
/**
 * The panel a finished run leaves behind.
 *
 * It used to leave nothing. paintBacktestLive blanked this box the
 * moment `running` went false, so the chart of the tested window -
 * the thing the trader had been watching for several minutes - was
 * wiped at the exact instant the result arrived, and the card jumped
 * to a table of numbers with no picture of where they came from.
 * Reported as "the symbol chart disappears when the backtest
 * finishes", and that is precisely what happened: deliberate code,
 * wrong decision.
 *
 * The same frame is kept, frozen at the last replayed bar. The
 * progress bar and the live counters go, because they would be
 * stating a finished run's figures as though they were still moving;
 * the window, the strategy and the last bar stay, because they are
 * what the result is about.
 */
function renderBacktestDone(bt) {
  const symbol = String(bt.symbol || "");
  const tf = String(bt.timeframe || S.timeframe || "M15");
  const data = (bt.data && typeof bt.data === "object") ? bt.data : {};
  const at = data.last_bar ? esc(String(data.last_bar)) : "";
  return `<div class="bt-live is-done">
    <div class="tape-banner is-backtest" style="margin:0 0 10px">
      ${I18N.t("bt.done_window")} · ${esc(symbol)} ${esc(tf)} · ${esc(strategyLabel(bt.strategy))}
    </div>
    <div class="bt-live-chart">
      <canvas id="bt-replay"></canvas>
      <span class="bt-replay-at mono" id="bt-replay-at">${at}</span>
      <p class="bt-replay-note" id="bt-replay-note" hidden></p>
    </div>
    <p class="sub">${I18N.t("bt.done_chart_hint")} ${I18N.t("bt.replay_hover_hint")}</p>
  </div>`;
}

/* ── which period a backtest covers ──────────────────────────────────
 *
 * The calendar could already test a day, a week or a month, and the
 * backtest page could test nothing but "everything the engine holds" -
 * which at six months of M1 is a quarter of a million bars and minutes
 * of waiting for an answer about one week. The asymmetry made no
 * sense: the page whose whole job is backtesting was the slow way to
 * do it.
 *
 * The same spans are offered here, plus two dates for anything the
 * presets do not cover. Bounds are inclusive at both ends and are
 * plain Gregorian YYYY-MM-DD whatever calendar is on screen, because
 * that is what the engine matches bar timestamps against.
 */
const BT_SPANS = ["all", "today", "week", "month", "prev_month", "q", "custom"];

function btSpan() {
  const want = String(S._btSpan || "all");
  return BT_SPANS.includes(want) ? want : "all";
}

/** YYYY-MM-DD for a Date, in local time - not toISOString(), which is UTC
    and hands back yesterday for anybody east of Greenwich after midnight. */
function btDayKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * The inclusive from/to pair for a span, or empty strings for "all".
 *
 * Every end bound is trimmed to today. Asking for the rest of this
 * month is asking for bars that do not exist yet, and the engine
 * answers "no bars in that period" - a true answer to a question that
 * should not have been askable.
 */
function btRange(span) {
  const now = new Date();
  const today = btDayKey(now);
  const clamp = (k) => (k > today ? today : k);
  const at = (y, m, d) => btDayKey(new Date(y, m, d));
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  switch (span) {
    case "today":
      return { from: today, to: today };
    case "week":
      /* The last seven days, ending today.
       *
       * This used to run from the Monday of the calendar week, which
       * is a different thing and on a Monday is not a week at all:
       * reported as "this week behaves exactly like today", because
       * on the day this was read it WAS today - one day, from Monday
       * to Monday. A calendar week is also a strange window to
       * backtest, since for most of the week it tests less than a
       * week and says nothing about how much. Seven days is seven
       * days whichever day you ask on.
       *
       * The calendar page still tests a named week, Monday to Sunday,
       * because there the trader picked that week off a grid of them.
       * Here there is nothing to point at but "this week". */
      return { from: at(y, m, d - 6), to: clamp(at(y, m, d)) };
    case "month":
      return { from: at(y, m, 1), to: clamp(at(y, m + 1, 0)) };
    case "prev_month":
      return { from: at(y, m - 1, 1), to: clamp(at(y, m, 0)) };
    case "q":
      return { from: at(y, m - 3, d), to: today };
    case "custom":
      return { from: String(S._btFrom || ""), to: String(S._btTo || "") };
    default:
      return { from: "", to: "" };
  }
}

function backtestPeriodHtml() {
  const span = btSpan();
  const r = btRange(span);
  const chip = (id) =>
    `<button type="button" data-btspan="${id}" class="${id === span ? "on" : ""}"
       aria-pressed="${id === span}">${esc(I18N.t("bt.span_" + id))}</button>`;
  return `<div class="bt-period" id="bt-period">
    <span class="field-lab">${esc(I18N.t("bt.period"))}</span>
    <div class="pc-seg bt-span" id="bt-span" role="group" aria-label="${esc(I18N.t("bt.period"))}">
      ${BT_SPANS.map(chip).join("")}
    </div>
    <!-- The desk's own pickers, not the browser's. Besides being drawn
         in the product's own type and language, they are the only ones
         that really enforce the bounds: a native date field's max
         attribute stops its spinner and nothing else, which is how a run came to
         be sent a range that ends after today or before it starts.
         Here the days outside the allowed span are disabled, and
         btDateBounds() narrows each field against the other. -->
    <div class="ct-grid ct-grid-2 bt-dates" id="bt-dates"${span === "custom" ? "" : " hidden"}>
      <label class="field"><span>${esc(I18N.t("bt.from"))}</span>
        ${AurionWhen.dateField({
          id: "bt-from", value: String(S._btFrom || ""),
          max: btDateBounds().fromMax, label: I18N.t("bt.from"),
        })}
      </label>
      <label class="field"><span>${esc(I18N.t("bt.to"))}</span>
        ${AurionWhen.dateField({
          id: "bt-to", value: String(S._btTo || ""),
          min: btDateBounds().toMin, max: btDateBounds().toMax, label: I18N.t("bt.to"),
        })}
      </label>
    </div>
    <p class="sub bt-period-note" id="bt-period-note">${esc(btPeriodNote(span, r))}</p>
  </div>`;
}

/** The sentence under the chips: exactly which bars this run will read. */
function btPeriodNote(span, r) {
  if (span === "all") return I18N.t("bt.period_all");
  if (span === "custom" && (!r.from || !r.to)) return I18N.t("bt.period_pick");
  if (r.from && r.to && r.from > r.to) return I18N.t("bt.period_backwards");
  return I18N.t("bt.period_from_to", { from: r.from, to: r.to });
}

/**
 * What the two custom-range fields are allowed to hold.
 *
 * Reported: a run could be given a start after its end, or dates in the
 * future, and the only thing that said so was the engine answering "no
 * bars in that period" - which reads as a data fault for what is really
 * a typo. Two rules, and both of them are now facts about the fields
 * rather than warnings after the fact:
 *
 *   * neither end may be later than today. There are no bars from
 *     tomorrow, and a replay of the future is not a thing to allow and
 *     then explain.
 *   * the end may not be before the start. Expressed as bounds on each
 *     field rather than a comparison afterwards, so the impossible day
 *     cannot be chosen in the first place.
 */
function btDateBounds() {
  const today = btDayKey(new Date());
  const from = String(S._btFrom || "");
  const to = String(S._btTo || "");
  return {
    // A start can be any past day, but never after the end that is
    // already chosen.
    fromMax: to && to < today ? to : today,
    toMin: from || "",
    toMax: today,
  };
}

function paintBacktestPeriod() {
  const span = btSpan();
  const r = btRange(span);
  const seg = $("bt-span");
  if (seg) {
    seg.querySelectorAll("button[data-btspan]").forEach((b) => {
      const on = b.dataset.btspan === span;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  const dates = $("bt-dates");
  if (dates) dates.hidden = span !== "custom";
  // The two fields bound each other, so every change renarrows the
  // other one rather than leaving it open and catching it later.
  if (typeof AurionWhen !== "undefined") {
    const b = btDateBounds();
    AurionWhen.setBounds("bt-from", "", b.fromMax);
    AurionWhen.setBounds("bt-to", b.toMin, b.toMax);
  }
  const note = $("bt-period-note");
  if (note) note.textContent = btPeriodNote(span, r);
}

function bindBacktestPeriod() {
  const seg = $("bt-span");
  if (seg) seg.onclick = (e) => {
    const b = e.target.closest("button[data-btspan]");
    if (!b) return;
    S._btSpan = b.dataset.btspan;
    paintBacktestPeriod();
  };
  if (typeof AurionWhen !== "undefined") AurionWhen.bind(document);
  const from = $("bt-from");
  const to = $("bt-to");
  if (from) from.onchange = () => {
    S._btFrom = String(from.value || "");
    /* Moving the start past the end drags the end with it rather than
       leaving a range that cannot be run. */
    if (S._btTo && S._btFrom && S._btTo < S._btFrom) {
      S._btTo = S._btFrom;
      AurionWhen.setValue("bt-to", S._btTo);
    }
    paintBacktestPeriod();
  };
  if (to) to.onchange = () => { S._btTo = String(to.value || ""); paintBacktestPeriod(); };
}

/* ------------------------------------------------------------------ *
 * The prop account's two gauges, while the run goes.
 *
 * Asked for: with prop on, the drawdown and the daily loss have to be
 * computed for that backtest, reset for every new one, and shown in
 * the run - appearing and disappearing with the prop tick, animated.
 *
 * They are two bars rather than two numbers because the question is
 * never "what is the drawdown", it is "how close is the drawdown to
 * the line" - 3.8% is comfortable against a 10% cap and nearly fatal
 * against 4%. The bar carries the number as well, so the exact figure
 * is still readable; what the bar adds is the proportion, which is
 * the part that is read at a glance while something else is being
 * watched.
 *
 * The worst reading sits beside the live one. A run that touched 4.9%
 * of a 5% daily cap and recovered ends with a flattering equity curve
 * and was an hour from being over, and the live figure alone cannot
 * say that.
 *
 * Reset is not handled here and does not need to be: the engine
 * builds a fresh PropReplay for every run, so there is no previous
 * account for a figure to survive from.
 * ------------------------------------------------------------------ */
function btPropGauges(pr) {
  if (!pr || !pr.applied) return "";
  const gauge = (key, label) => {
    const now = Number(pr[key + "_pct"]);
    const cap = Number(pr[key + "_limit"]);
    const worst = Number(pr["worst_" + key + "_pct"]);
    if (!Number.isFinite(now)) return "";
    /* Against the cap where there is one. A profile that does not cap
       this figure still reports it - the measurement is a fact about
       the account - but there is no proportion to fill, so the track
       stays empty rather than being filled against an invented
       ceiling. */
    const of = cap > 0 ? Math.max(0, Math.min(100, (now / cap) * 100)) : 0;
    const ofWorst = cap > 0 ? Math.max(0, Math.min(100, (worst / cap) * 100)) : 0;
    /* Three states, and the middle one is the point of the control:
       "close" is the reading a trader needs before it becomes "over". */
    const state = cap > 0 && now >= cap ? "is-over"
      : cap > 0 && of >= 70 ? "is-near" : "";
    return `<div class="bt-gauge ${state}">
      <div class="bt-gauge-top">
        <span>${esc(label)}</span>
        <b class="mono"><span class="bt-gauge-now">${fmt(now, 2)}%</span>${cap > 0 ? ` <span class="sub">/ ${fmt(cap, 2)}%</span>` : ""}</b>
      </div>
      <div class="bt-gauge-track">
        <i style="width:${of.toFixed(1)}%"></i>
        ${cap > 0 && worst > now ? `<u style="inset-inline-start:${ofWorst.toFixed(1)}%"></u>` : ""}
      </div>
      <p class="sub">${esc(I18N.t("bt.prop_worst", { n: fmt(worst, 2) }))}</p>
    </div>`;
  };
  return `<div class="bt-prop-live" id="bt-prop-live">
    <h4>${icon("shield")} ${esc(I18N.t("bt.prop_result"))}${pr.profile ? ` · ${esc(String(pr.profile))}` : ""}</h4>
    <div class="bt-gauges">
      ${gauge("daily_loss", I18N.t("bt.prop_daily"))}
      ${gauge("drawdown", I18N.t("bt.prop_dd"))}
    </div>
    ${pr.locked ? `<p class="bt-prop-dead">${esc(String(pr.lock_reason || ""))}</p>` : ""}
  </div>`;
}

function renderBacktestLive(bt) {
  bt = bt || S.backtest || {};
  if (!bt.running) return "";
  const live = (bt.live && typeof bt.live === "object") ? bt.live : {};
  const pct = Math.max(0, Math.min(99, Math.round(Number(bt.progress) || 0)));
  const symbol = String(bt.symbol || "");
  const tf = String(bt.timeframe || S.timeframe || "M15");
  const curve = Array.isArray(live.equity_curve)
    ? live.equity_curve.map(Number).filter((x) => Number.isFinite(x))
    : [];

  // Only state the engine actually reported. A run that has not yet sent
  // its first snapshot shows a dash, never a stand-in number.
  const eq = Number.isFinite(Number(live.equity)) ? fmt(Number(live.equity)) : "—";
  const done = Number.isFinite(Number(live.trades_so_far)) ? fmt(Number(live.trades_so_far), 0) : "—";
  const at = live.at ? esc(String(live.at)) : "—";
  const side = live.open_side ? esc(String(live.open_side)).toUpperCase() : "—";

  return `<div class="bt-live">
    <div class="tape-banner is-backtest" style="margin:0 0 10px">
      ${I18N.t("bt.live_running")} · ${esc(symbol)} ${esc(tf)} · ${esc(strategyLabel(bt.strategy))}
    </div>
    <div class="bt-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
      <i style="width:${pct}%"></i><b class="mono">${pct}%</b>
    </div>
    <div class="kv bt-kv">
      <span>${I18N.t("bt.live_equity")}</span><b class="mono">${eq}</b>
      <span>${I18N.t("bt.live_trades")}</span><b class="mono">${done}</b>
      <span>${I18N.t("bt.live_bar")}</span><b class="mono">${at}</b>
      <span>${I18N.t("bt.live_position")}</span><b class="mono">${side}</b>
    </div>
    ${btPropGauges(live.prop)}
    <div class="bt-live-chart">
      <canvas id="bt-replay"></canvas>
      <span class="bt-replay-at mono" id="bt-replay-at">${at}</span>
      <p class="bt-replay-note" id="bt-replay-note" hidden></p>
    </div>
    <p class="sub">${I18N.t("bt.live_chart_hint")}</p>
    ${curve.length > 1 ? `<div class="bt-curve"><canvas id="bt-curve"></canvas></div>
    <p class="sub">${I18N.t("bt.live_curve_hint")}</p>` : ""}
  </div>`;
}

/* Keep the live panel current without rebuilding it.
 *
 * Snapshots arrive about twice a second. Re-writing innerHTML on each one
 * would throw away the chart canvas and re-request the symbol's candles
 * at that same rate, so the markup is built once per run and only the
 * values that moved are written afterwards. The candle chart refreshes on
 * its own slower schedule - it is showing the live market, which does not
 * change meaningfully between ticks of a replay.
 */
function paintBacktestLive(box, bt, running) {
  if (!running) {
    /* A finished run keeps its chart. See renderBacktestDone: this
       used to blank the box, which threw away the picture of the
       tested window at the moment the numbers about it arrived.

       Only for a run that produced something. A failed run, or no run
       at all, has no window to show and still clears. */
    const done = Boolean(bt && bt.ok && bt.symbol && !bt.running);
    if (!done) {
      if (box.innerHTML !== "") box.innerHTML = "";
      box.removeAttribute("data-run");
      S._btReplay = null;
      return;
    }
    const key = `done|${bt.symbol || ""}|${bt.timeframe || ""}|${bt.finished || ""}`;
    if (box.getAttribute("data-run") !== key) {
      box.innerHTML = renderBacktestDone(bt);
      box.setAttribute("data-run", key);
    }
    /* The engine stops sending replay bars when the run ends, so the
       frozen frame is drawn from whichever source still has it.

       First choice is the last window the replay itself sent, held in
       S._btReplay - it is the tested bars by definition, and it is
       already here. Read before paintReplay, which overwrites it.

       After a reload there is no such frame, and the fallback is the
       desk's own candles wound forward to the run's final bar. That
       path needs a fetch, so the chart arrives a moment later rather
       than not at all. */
    const frozen = S._btReplay;
    const last = (bt.data && bt.data.last_bar) ? String(bt.data.last_bar) : "";
    const snap = { at: last, marks: btDoneMarks(bt) };
    if (frozen && Array.isArray(frozen.bars) && frozen.bars.length > 1) {
      snap.replay_bars = frozen.bars;
      /* The result carries 200 trades at most and a long run has more,
         so an older frame's own marks are kept when the trade list
         cannot account for the window. */
      if (!snap.marks.length && Array.isArray(frozen.marks)) snap.marks = frozen.marks;
    }
    paintReplay(box, bt, snap);
    return;
  }
  const key = `${bt.symbol || ""}|${bt.timeframe || ""}|${bt.strategy || ""}`;
  const snap = (bt.live && typeof bt.live === "object") ? bt.live : {};
  const lc = Array.isArray(snap.equity_curve)
    ? snap.equity_curve.map(Number).filter((x) => Number.isFinite(x))
    : [];

  // Rebuild only when the run changes, or when the curve's canvas first
  // becomes needed (the first snapshot arrives after the panel is up).
  const fresh = box.getAttribute("data-run") !== key;
  const needsCurve = lc.length > 1 && !box.querySelector("#bt-curve");
  /* The gauges arrive with the first snapshot, which lands after the
     panel is already up. Without this they would be missing for the
     whole of a prop run that started before the engine answered. */
  const needsProp = Boolean(snap.prop && snap.prop.applied) && !box.querySelector("#bt-prop-live");
  if (fresh || needsCurve || needsProp) {
    box.innerHTML = renderBacktestLive(bt);
    box.setAttribute("data-run", key);
  } else {
    const pct = Math.max(0, Math.min(99, Math.round(Number(bt.progress) || 0)));
    const bar = box.querySelector(".bt-prog i");
    const num = box.querySelector(".bt-prog b");
    const prog = box.querySelector(".bt-prog");
    if (bar) bar.style.width = pct + "%";
    if (num) num.textContent = pct + "%";
    if (prog) prog.setAttribute("aria-valuenow", String(pct));
    const cells = box.querySelectorAll(".bt-kv b");
    if (cells.length >= 4) {
      cells[0].textContent = Number.isFinite(Number(snap.equity)) ? fmt(Number(snap.equity)) : "—";
      cells[1].textContent = Number.isFinite(Number(snap.trades_so_far)) ? fmt(Number(snap.trades_so_far), 0) : "—";
      cells[2].textContent = snap.at ? String(snap.at) : "—";
      cells[3].textContent = snap.open_side ? String(snap.open_side).toUpperCase() : "—";
    }
    paintPropGauges(box, snap.prop);
  }

  if (lc.length > 1) requestAnimationFrame(() => drawEquityCurve(lc));

  /* The bars the replay is walking, not the ones the market is making.
     This panel used to draw the symbol's live candles beside a replay
     of a window that had already finished: two unrelated things in one
     card, the bigger of them labelled as the test. */
  const stamp = box.querySelector("#bt-replay-at");
  if (stamp) stamp.textContent = snap.at ? String(snap.at) : "";
  paintReplay(box, bt, snap);
}

/* Move the gauges, do not rebuild them.
 *
 * Snapshots land about twice a second. Rewriting the block each time
 * would restart the bar's width transition on every one of them, so
 * the thing that is supposed to glide would stutter - and the whole
 * value of a bar over a number is that it moves smoothly enough to be
 * read out of the corner of an eye. Only the width, the figure and
 * the state class are written; the CSS transition does the rest.
 */
function paintPropGauges(box, pr) {
  const host = box.querySelector("#bt-prop-live");
  if (!host) return;
  if (!pr || !pr.applied) return;
  const keys = ["daily_loss", "drawdown"];
  host.querySelectorAll(".bt-gauge").forEach((el, i) => {
    const key = keys[i];
    if (!key) return;
    const now = Number(pr[key + "_pct"]);
    const cap = Number(pr[key + "_limit"]);
    const worst = Number(pr["worst_" + key + "_pct"]);
    if (!Number.isFinite(now)) return;
    const of = cap > 0 ? Math.max(0, Math.min(100, (now / cap) * 100)) : 0;
    const fill = el.querySelector(".bt-gauge-track > i");
    if (fill) fill.style.width = of.toFixed(1) + "%";
    const mark = el.querySelector(".bt-gauge-track > u");
    if (mark && cap > 0) {
      mark.style.insetInlineStart =
        Math.max(0, Math.min(100, (worst / cap) * 100)).toFixed(1) + "%";
      mark.hidden = !(worst > now);
    }
    /* Written as text into the two spans the renderer already laid
       down, rather than as markup: nothing about the shape of this
       line changes between snapshots, only the digits, and rewriting
       the element would throw away the node the browser is currently
       animating. */
    const num = el.querySelector(".bt-gauge-top b > span.bt-gauge-now");
    if (num) num.textContent = `${fmt(now, 2)}%`;
    const note = el.querySelector("p.sub");
    if (note) note.textContent = I18N.t("bt.prop_worst", { n: fmt(worst, 2) });
    el.classList.toggle("is-over", cap > 0 && now >= cap);
    el.classList.toggle("is-near", cap > 0 && now < cap && of >= 70);
  });
  /* The breach line is added rather than re-rendered, so the gauges
     under it keep the frame they are mid-transition on. */
  if (pr.locked && !host.querySelector(".bt-prop-dead")) {
    const p = document.createElement("p");
    p.className = "bt-prop-dead";
    p.textContent = String(pr.lock_reason || "");
    host.appendChild(p);
  }
}

/* ------------------------------------------------------------------ *
 * The replay chart's data.
 *
 * The engine sends the bars it is replaying, and when they arrive they
 * are what gets drawn - they are the tested window by definition. But
 * the desk must not be left with an empty frame when they do not
 * arrive: an engine from an older build sends no replay bars at all,
 * and the first snapshot of a run can land before any have been cut.
 * Showing nothing in that case is exactly the blank panel this is
 * meant to fix.
 *
 * So the desk keeps its own copy of the symbol's candles - the same
 * ones the engine is replaying, since a run tests the EA's most recent
 * history - and winds them forward to whichever bar the run says it
 * has reached. Same picture, drawn from whichever source answered.
 * ------------------------------------------------------------------ */

const BT_REPLAY_SPAN = 160;

/** Engine bars are {t,o,h,l,c}; the candles API speaks {time,open,...}. */
function btNormBar(b) {
  if (!b || typeof b !== "object") return null;
  const t = b.t != null ? b.t : b.time;
  const o = Number(b.o != null ? b.o : b.open);
  const h = Number(b.h != null ? b.h : b.high);
  const l = Number(b.l != null ? b.l : b.low);
  const c = Number(b.c != null ? b.c : b.close);
  if (![o, h, l, c].every(Number.isFinite) || !(o > 0) || !(c > 0)) return null;
  return { t: t == null ? "" : String(t), o, h, l, c };
}

/** Fetch the run's candles once, then repaint with what came back. */
function ensureBacktestBars(bt) {
  const key = `${bt.symbol || ""}|${bt.timeframe || ""}`;
  if (!bt.symbol) return;
  const have = S._btBars;
  if (have && have.key === key && (have.bars || have.pending)) return;
  S._btBars = { key, pending: true, bars: null };
  API.get(`/api/candles?symbol=${encodeURIComponent(bt.symbol)}`
        + `&timeframe=${encodeURIComponent(bt.timeframe || S.timeframe || "M15")}`
        + `&count=${barsForDays(bt.timeframe || S.timeframe || "M15", HISTORY_DAYS)}`)
    .then((r) => {
      const bars = (r && r.data ? r.data : []).map(btNormBar).filter(Boolean);
      S._btBars = { key, pending: false, bars };
      // Draw the snapshot that could not be drawn when it arrived. The
      // run is taken from the closure rather than read back out of S,
      // so this still repaints when the caller drives the panel
      // directly instead of through the usual snapshot plumbing.
      const box = $("bt-live");
      if (!box) return;
      const now = (S.backtest && S.backtest.running) ? S.backtest : bt;
      if (!now) return;
      /* A finished run is repainted too. This used to return here
         unless something was still running, which is the window where
         it matters most: after a reload the desk has no replay frame
         at all and these candles are the only way back to the tested
         window. */
      if (now.running) {
        paintReplay(box, now, (now.live && typeof now.live === "object") ? now.live : {});
      } else if (now.ok && now.symbol) {
        paintReplay(box, now, {
          at: (now.data && now.data.last_bar) ? String(now.data.last_bar) : "",
          marks: btDoneMarks(now),
        });
      }
    })
    .catch(() => { S._btBars = { key, pending: false, bars: null }; });
}

/**
 * Entries and exits of a finished run, in the shape the replay chart
 * draws.
 *
 * The engine builds these per snapshot while a run is going and stops
 * when it ends, so the frozen frame would otherwise be bare candles.
 * Only the tail is worth sending: drawReplayChart keeps whatever falls
 * inside the window it is drawing, and a long run carries hundreds.
 */
function btDoneMarks(bt) {
  /* Every trade, not the last sixty.
   *
   * The tail was chosen when this chart showed a fixed window of 160
   * bars at the end of the run - anything older could not be drawn
   * anyway. The chart scrolls now, so the whole tested window is
   * reachable, and a book of trades that stops sixty from the end is
   * a chart that is simply missing its own history. The cap that
   * remains is a sanity limit, not an editorial one. */
  const trades = Array.isArray(bt && bt.trades) ? bt.trades.slice(-4000) : [];
  const out = [];
  trades.forEach((t, i) => {
    if (!t || typeof t !== "object") return;
    /* The id is what ties an entry to its own exit, which is what the
       outlined rectangle is drawn between. Without it a hovered mark
       knows its own price and nothing about the trade it belongs to. */
    const pair = {
      id: i,
      side: t.type,
      volume: t.volume,
      entry: t.entry,
      exit: t.exit,
      inT: t.time ? String(t.time) : "",
      outT: t.exit_time ? String(t.exit_time) : "",
      profit: Number(t.profit) || 0,
      pips: t.pips,
      reason: t.exit_reason,
    };
    if (t.time) out.push({ ...pair, t: pair.inT, kind: "in", price: t.entry, open: !t.exit_time });
    if (t.exit_time) out.push({ ...pair, t: pair.outT, kind: "out", price: t.exit });
  });
  return out;
}

/** The window of bars to draw, and where it came from. */
function btReplayWindow(bt, snap) {
  const sent = Array.isArray(snap.replay_bars)
    ? snap.replay_bars.map(btNormBar).filter(Boolean) : [];
  if (sent.length > 1) return { bars: sent, source: "engine" };

  const cache = S._btBars;
  const key = `${bt.symbol || ""}|${bt.timeframe || ""}`;
  if (!cache || cache.key !== key || !Array.isArray(cache.bars) || cache.bars.length < 2) {
    return { bars: [], source: cache && cache.pending ? "loading" : "none" };
  }
  const bars = cache.bars;
  const at = snap.at ? String(snap.at) : "";
  let end = -1;
  if (at) {
    for (let i = bars.length - 1; i >= 0; i--) {
      if (bars[i].t === at) { end = i; break; }
    }
  }
  // Without a bar to stand on this would just be the live market again,
  // which is the thing the panel is not allowed to show.
  if (end < 1) return { bars: [], source: "unmatched" };
  return { bars: bars.slice(Math.max(0, end - BT_REPLAY_SPAN + 1), end + 1), source: "desk" };
}

/**
 * The bars a finished run can be scrolled through.
 *
 * While a replay is moving, the chart shows the window it has reached
 * and follows it - that is the live view and it is unchanged. Once the
 * run is over the picture is static, and a static picture of 160 bars
 * out of a six-month test answers almost nothing: asked for, in these
 * words, was being able to turn through that chart to its beginning
 * and its end.
 *
 * So a finished run is handed the whole tested window - the desk's own
 * candles clipped to the first and last bar the engine reported - and
 * the chart draws a movable slice of it. The frozen frame is the
 * fallback, exactly as before, for a run whose candles are not here.
 */
function btPannableBars(bt, fallback) {
  const cache = S._btBars;
  const key = `${(bt && bt.symbol) || ""}|${(bt && bt.timeframe) || ""}`;
  if (!cache || cache.key !== key || !Array.isArray(cache.bars) || cache.bars.length < 2) return fallback;
  const d = (bt && bt.data) || {};
  const first = d.first_bar ? String(d.first_bar) : "";
  const last = d.last_bar ? String(d.last_bar) : "";
  let a = 0, b = cache.bars.length - 1;
  if (first) {
    const i = cache.bars.findIndex((x) => x.t === first);
    if (i >= 0) a = i;
  }
  if (last) {
    const i = cache.bars.findIndex((x) => x.t === last);
    if (i >= 0) b = i;
  }
  if (b <= a) return fallback;
  const span = cache.bars.slice(a, b + 1);
  return span.length > (fallback || []).length ? span : fallback;
}

function paintReplay(box, bt, snap) {
  const note = box.querySelector("#bt-replay-note");
  btWatchReplaySize(box);

  /* The backtest chart waits on the download too.
   *
   * Named in the instruction alongside the EA chart and the markets
   * page. It is not an exception just because the engine can send
   * its own replay bars: a run started while MetaTrader is still
   * building the timeframe is a run over a window that is still
   * growing, and the frame drawn from it would be redrawn over a
   * different span a moment later. The same veil, the same numbers,
   * the same wording as everywhere else. */
  const btBox = box.querySelector(".bt-live-chart");
  if (btBox && bt && bt.symbol
      && historyRunning(bt.symbol, bt.timeframe || S.timeframe || "M15")) {
    paintVeil(btBox, bt.symbol, bt.timeframe || S.timeframe || "M15");
    if (note) { note.hidden = true; note.textContent = ""; }
    S._btReplay = null;
    return;
  }
  if (btBox) clearVeil(btBox);

  const win = btReplayWindow(bt, snap);
  const source = win.source;
  const bars = (bt && !bt.running) ? btPannableBars(bt, win.bars) : win.bars;
  if (source !== "engine") ensureBacktestBars(bt);
  /* A different run is a different chart: the scroll position from the
     last one would open the new one somewhere arbitrary. */
  btResetReplayView(`${(bt && bt.symbol) || ""}|${(bt && bt.timeframe) || ""}|${(bt && bt.finished) || ""}|${bars.length}`);

  if (bars.length > 1) {
    if (note) { note.hidden = true; note.textContent = ""; }
    // Kept so the chart can be redrawn when the panel is resized or
    // revealed, without waiting for the next snapshot.
    // Both held in the closure, NOT read back out of S when the frame
    // runs. A requestAnimationFrame callback fires on the next paint,
    // and a run that finishes in between sets S._btReplay to null --
    // so reading S._btReplay.marks there threw
    // "Cannot read properties of null" at the end of every backtest.
    const marks = Array.isArray(snap.marks) ? snap.marks : [];
    S._btReplay = { bars, marks };
    requestAnimationFrame(() => drawReplayChart(bars, marks));
    return;
  }
  S._btReplay = null;
  const cv = $("bt-replay");
  if (cv && cv.getContext) {
    const g = cv.getContext("2d");
    if (g) g.clearRect(0, 0, cv.width, cv.height);
  }
  if (note) {
    note.hidden = false;
    note.textContent = I18N.t(source === "unmatched" ? "bt.replay_outside" : "bt.replay_wait");
  }
}

/**
 * Repaint when the panel changes size.
 *
 * The other way this chart ends up blank: a canvas measured while its
 * card was still hidden has no width to be drawn into, and nothing
 * redraws it once the card is revealed. Watching the box covers both
 * being shown and the window being resized.
 */
function btWatchReplaySize(box) {
  const frame = box.querySelector(".bt-live-chart");
  if (!frame || !frame.dataset || frame.dataset.sized === "1") return;
  frame.dataset.sized = "1";
  if (typeof ResizeObserver !== "function") return;
  const ro = new ResizeObserver(() => {
    if (!S._btReplay || !document.getElementById("bt-replay")) return;
    requestAnimationFrame(() => {
      if (S._btReplay) drawReplayChart(S._btReplay.bars, S._btReplay.marks);
    });
  });
  ro.observe(frame);
}

/* ── moving through the replayed window ─────────────────────────────
 *
 * Asked for: "let me turn through that chart to the end and to the
 * beginning", and "when I hover an entry or an exit - or tap it on a
 * phone - draw a box around the part where that trade was running".
 *
 * Both are the same small amount of state: which slice of the tested
 * window is on screen, and which trade the finger or the pointer is
 * on. Held here rather than on the canvas, because the canvas is
 * rebuilt whenever the panel is and the scroll position should not be
 * lost with it.
 */
const BT_REPLAY_MIN_SPAN = 20;

/** The visible slice: `span` bars ending `offset` bars from the newest. */
function btReplayView(total) {
  const v = S._btView || null;
  /* The span is NOT clamped to how many bars there are.
   *
   * It used to be, and that made the frame a function of the data:
   * a run that had produced nine bars was a nine-bar chart, so those
   * nine were spread right across the panel - wide apart, each one
   * capped at 9px and marooned in its own column - and as the run
   * produced more they closed up and shrank until they were fused.
   * Reported exactly that way. The window is a window: 160 bars wide
   * whatever is in it, with empty space for the part not filled yet.
   */
  const span = Math.max(1, (v && v.span) || BT_REPLAY_SPAN);
  const offset = Math.max(0, Math.min((v && v.offset) || 0, Math.max(0, total - span)));
  return { offset, span };
}

/** Forget where we were when the chart becomes a different chart. */
function btResetReplayView(key) {
  if (S._btViewKey === key) return;
  S._btViewKey = key;
  S._btView = null;
  S._btHover = null;
}

/**
 * Move the window by whole bars, clamped at both ends.
 *
 * Positive is forward in time, towards the last bar of the run;
 * negative walks back towards the first. `offset` counts bars from the
 * newest, so it moves the other way - which is exactly the sort of
 * sign that is wrong once and then wrong everywhere, hence one place
 * to get it right. Returns true when the window actually moved.
 */
function btPanReplay(bars) {
  const g = S._btGeom;
  if (!g || !g.total) return false;
  const view = btReplayView(g.total);
  const next = Math.max(0, Math.min(g.total - view.span, Math.round(view.offset - bars)));
  if (next === view.offset) return false;
  S._btView = { span: view.span, offset: next };
  return true;
}

/** Zoom about the right-hand edge, which is where the run ended. */
function btZoomReplay(factor) {
  const g = S._btGeom;
  if (!g || !g.total) return false;
  const view = btReplayView(g.total);
  /* Zooming out past the end of the run is allowed, to about twice
     what there is: the empty part of the frame is legitimate space,
     and refusing it is what forced a short run to be drawn at a
     different bar width from a long one. */
  const span = Math.max(BT_REPLAY_MIN_SPAN,
    Math.min(Math.max(60, g.total * 2), Math.round(view.span * factor)));
  if (span === view.span) return false;
  S._btView = { span, offset: Math.max(0, Math.min(g.total - span, view.offset)) };
  return true;
}

/**
 * The trade under a point, in canvas pixels.
 *
 * Entries and exits are small marks, and a fingertip is not. The reach
 * is generous on purpose - a touch that lands near a triangle means
 * that triangle - and the nearest one wins when two are close.
 */
function btMarkAt(px, py, reach) {
  const g = S._btGeom;
  if (!g || !Array.isArray(g.marks) || !g.marks.length) return null;
  const max = Number(reach) || 18;
  let best = null, bestD = Infinity;
  for (const m of g.marks) {
    /* Only marks that know their own trade. While a replay is still
       running the engine sends bare entry and exit points with no
       pairing, and answering those would open a panel of blanks and
       outline nothing. */
    if (m.id == null) continue;
    const dx = px - m.x, dy = py - m.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < bestD && d <= max) { bestD = d; best = m; }
  }
  return best;
}

/**
 * The bars a backtest is replaying, with its trades marked on them.
 *
 * Drawn here rather than through the chart workspace because this is a
 * different job: a few hundred bars that are replaced wholesale twice a
 * second, with no interaction, no indicators and no drawing tools. The
 * workspace would rebuild its whole state on every update.
 */
function drawReplayChart(all, marks) {
  const cv = $("bt-replay");
  if (!cv || !Array.isArray(all) || all.length < 2) return;
  btBindReplay(cv);
  /* Only the slice the trader has scrolled to. The whole tested window
     is kept, so turning back to the first bar costs nothing and asks
     nothing of the engine. */
  const view = btReplayView(all.length);
  const start = Math.max(0, all.length - view.offset - view.span);
  const bars = all.slice(start, Math.max(start + 2, all.length - view.offset));
  const box = cv.parentElement;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(240, (box ? box.clientWidth : 0) || 240);
  const h = Math.max(160, (box ? box.clientHeight : 0) || 200);
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cv.style.width = w + "px";
  cv.style.height = h + "px";
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  /* Prices and timestamps, which are left-to-right runs whatever the
     desk's language is. Canvas text defaults to the element's own
     direction, so on a Persian desk this chart's own labels were bidi
     reordered - the same fault the main chart had. */
  g.direction = "ltr";

  // Same colour resolution as the equity curve: a custom property can
  // come back as the literal text "var(--something)".
  const css = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => {
    let v = (css.getPropertyValue(name) || "").trim();
    for (let i = 0; i < 4 && /^var\(\s*--/.test(v); i++) {
      const ref = v.slice(v.indexOf("--")).split(/[,)]/)[0].trim();
      v = (css.getPropertyValue(ref) || "").trim();
    }
    return v && !/^var\(/.test(v) ? v : fallback;
  };
  // The trader's own candle colours, so the replay is not a different
  // green from every other chart on the desk.
  const up = pick("--candle-up", pick("--ok", "#26d07c"));
  const down = pick("--candle-down", pick("--bad", "#f4475b"));
  const line = pick("--line", "rgba(255,255,255,.08)");
  const ink = pick("--muted", "rgba(255,255,255,.55)");

  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  let lo = Infinity, hi = -Infinity;
  for (const b of bars) {
    const l = num(b.l), hgh = num(b.h);
    if (l > 0) lo = Math.min(lo, l);
    if (hgh > 0) hi = Math.max(hi, hgh);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1e-9) return;
  const pad = (hi - lo) * 0.08;
  lo -= pad; hi += pad;

  const padL = 6, padR = 48, padT = 8, padB = 8;
  const iw = Math.max(1, w - padL - padR);
  /* Bar width comes from the WINDOW, not from the bar count, so it
     does not change as the run produces more of them. The shortfall
     is empty space at the left, which keeps the newest bar pinned to
     the right-hand edge where the run's last price is labelled -
     a replay then grows leftwards into the frame instead of every
     existing bar sliding on every tick. */
  const cells = Math.max(1, Math.max(view.span, bars.length));
  const lead = Math.max(0, cells - bars.length);
  const cell = iw / cells;
  const x = (i) => padL + (lead + i + 0.5) * cell;
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  const bw = Math.max(1, Math.min(9, cell * 0.68));

  // The last price, labelled on the right, because that is the number
  // the replay is standing on.
  const lastC = num(bars[bars.length - 1].c);
  g.strokeStyle = line;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(padL, Math.round(y(lastC)) + 0.5);
  g.lineTo(w - padR, Math.round(y(lastC)) + 0.5);
  g.stroke();

  // Where the run entered and left.
  const at = new Map();
  bars.forEach((b, i) => { if (b && b.t) at.set(String(b.t), i); });
  /* Positions over the WHOLE window, so a trade whose entry has been
     scrolled off the left still knows where its rectangle begins. */
  const atAll = new Map();
  all.forEach((b, i) => { if (b && b.t) atAll.set(String(b.t), i); });
  const placed = [];

  /* The trade the pointer - or the finger - is on, outlined from its
     entry to its close.
     *
     * Asked for in these words: hovering an entry or an exit should
     * put a box around the stretch where that trade was running. The
     * band is the duration; the rectangle inside it is the distance
     * between the two prices, which is the trade's result drawn to
     * scale. Both are drawn UNDER the candles, so highlighting a
     * trade never hides the bars it is about. */
  const hover = S._btHover;
  /* Where that highlight ended up, so the panel describing the trade
     can be kept off it - see btPlaceTip. */
  let hoverBox = null;
  if (hover && (hover.inT || hover.outT)) {
    const ai = atAll.has(hover.inT) ? atAll.get(hover.inT) : -1;
    const bi = atAll.has(hover.outT) ? atAll.get(hover.outT) : all.length - 1;
    if (ai >= 0) {
      const lo_ = Math.min(ai, bi) - start;
      const hi_ = Math.max(ai, bi) - start;
      const x0 = x(Math.max(-1, Math.min(bars.length, lo_)));
      const x1 = x(Math.max(-1, Math.min(bars.length, hi_)));
      const win = Number(hover.profit) >= 0;
      const tint = win ? up : down;
      g.save();
      g.globalAlpha = 0.10;
      g.fillStyle = tint;
      g.fillRect(Math.min(x0, x1), padT, Math.max(2, Math.abs(x1 - x0)), h - padT - padB);
      g.restore();
      hoverBox = {
        x0: Math.min(x0, x1), x1: Math.max(x0, x1),
        // The band alone is the whole height of the chart; a price
        // rectangle narrows that to the trade's own range below.
        y0: padT, y1: h - padB, boxed: false,
      };
      const pin = num(hover.entry), pout = num(hover.exit);
      if (pin && pout) {
        const yTop = Math.min(y(pin), y(pout));
        const yBot = Math.max(y(pin), y(pout));
        hoverBox.boxed = true;
        hoverBox.yTop = yTop;
        hoverBox.yBot = Math.max(yTop + 2, yBot);
        g.save();
        g.globalAlpha = 0.18;
        g.fillStyle = tint;
        g.fillRect(Math.min(x0, x1), yTop, Math.max(2, Math.abs(x1 - x0)), Math.max(2, yBot - yTop));
        g.restore();
        g.strokeStyle = tint;
        g.lineWidth = 1.5;
        g.setLineDash([5, 4]);
        g.strokeRect(Math.min(x0, x1) + 0.5, yTop + 0.5, Math.max(2, Math.abs(x1 - x0)) - 1, Math.max(2, yBot - yTop) - 1);
        g.setLineDash([]);
      }
    }
  }

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const o = num(b.o), c = num(b.c), hg = num(b.h), l = num(b.l);
    if (!o || !c) continue;
    const rising = c >= o;
    g.strokeStyle = g.fillStyle = rising ? up : down;
    const cx = Math.round(x(i)) + 0.5;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx, y(hg));
    g.lineTo(cx, y(l));
    g.stroke();
    const top = y(Math.max(o, c));
    const bot = y(Math.min(o, c));
    g.fillRect(cx - bw / 2, top, bw, Math.max(1, bot - top));
  }

  for (const m of (marks || [])) {
    const i = at.get(String(m && m.t));
    if (i === undefined) continue;
    const price = num(m.price);
    if (!price) continue;
    const cx = x(i), cy = y(price);
    const isIn = m.kind === "in";
    const buy = String(m.side || "").toLowerCase() === "buy";
    const lit = hover && m.id != null && hover.id === m.id;
    /* Remembered in canvas coordinates: this is what a pointer or a
       fingertip is tested against, and recomputing the geometry in the
       hit test would be the same arithmetic written twice. */
    placed.push({ ...m, x: cx, y: cy });
    g.fillStyle = isIn ? (buy ? up : down) : ink;
    g.beginPath();
    if (isIn) {
      // A triangle pointing the way the trade was taken.
      const d = buy ? -1 : 1;
      g.moveTo(cx, cy + d * 7);
      g.lineTo(cx - 5, cy + d * 13);
      g.lineTo(cx + 5, cy + d * 13);
      g.closePath();
      g.fill();
      if (m.open || lit) { g.strokeStyle = lit ? ink : g.fillStyle; g.lineWidth = 1.5; g.stroke(); }
    } else {
      g.fillStyle = num(m.profit) >= 0 ? up : down;
      g.beginPath();
      g.arc(cx, cy, lit ? 5 : 3.2, 0, Math.PI * 2);
      g.fill();
    }
    if (lit) {
      g.strokeStyle = ink;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, 9, 0, Math.PI * 2);
      g.stroke();
    }
  }

  // The price axis: three labels, enough to read the scale.
  const axisDp = dpForPrice((hi + lo) / 2);
  g.fillStyle = ink;
  g.font = "10px ui-monospace, monospace";
  g.textAlign = "start";
  g.textBaseline = "middle";
  for (const v of [hi - pad, (hi + lo) / 2, lo + pad]) {
    /* toFixed, not fmt(): fmt localises, so this axis printed Persian
       digits beside a main chart whose axis prints Latin ones - two
       charts of the same prices, numbered two different ways, one
       above the other.
       
       The count is taken from the prices being drawn rather than the
       desk's default, and once for the whole axis rather than per
       label, so a replay of a narrow FX pair does not print the same
       number three times down the side. */
    g.fillText(Number(v).toFixed(axisDp), w - padR + 6, y(v));
  }

  /* A line showing how much of the run is on screen, and where. Three
     hundred bars of a six-month test look exactly like the whole test
     without it, and a trader who has scrolled into the middle has no
     way back out that they can see. */
  if (all.length > bars.length) {
    const frac = bars.length / all.length;
    const bx = padL + ((all.length - view.offset - bars.length) / all.length) * iw;
    g.fillStyle = line;
    g.fillRect(padL, h - 3, iw, 2);
    g.fillStyle = ink;
    g.fillRect(Math.max(padL, bx), h - 3, Math.max(14, iw * frac), 2);
  }

  /* Everything the pointer needs, in the coordinates it arrives in. */
  S._btGeom = {
    total: all.length, start, count: bars.length, cells,
    padL, padR, padT, padB, w, h, lo, hi, bw,
    marks: placed,
    box: hoverBox,
  };
  btPaintReplayTip(cv);
}

/* ── the two things the pointer can ask these charts ────────────────
 *
 * A backtest is read, not operated: the answers wanted from it are
 * "what was my equity there" and "which trade was that". Both were
 * drawn and neither could be asked, so the curve was a shape and the
 * triangles were decoration.
 *
 * Pointer events, not mouse events, so a finger is the same gesture
 * as a mouse - that is the whole of what "or on mobile, a touch" needs
 * to mean. Nothing here opens a menu, selects, or changes the run.
 */

/** The little panel both charts speak through. */
function btTip(host) {
  if (!host) return null;
  let el = host.querySelector(".bt-tip");
  if (!el) {
    el = document.createElement("div");
    el.className = "bt-tip";
    el.hidden = true;
    host.appendChild(el);
  }
  return el;
}

/**
 * Put it beside the point without letting it fall out of the frame -
 * and, on the replay chart, without letting it sit on the thing it is
 * describing.
 *
 * Reported: "when I hover the chart, the window with the details lands
 * inside the square that is the trade's range and I cannot see the
 * range". It did. The panel was placed from the marker alone, and the
 * marker is a corner of that rectangle, so the one picture the hover
 * exists to draw - where the trade ran, and between which two prices -
 * was underneath the text describing it.
 *
 * `avoid` is that highlight in the same coordinates. The panel is put
 * clear of it: beside the band if either side has room, otherwise
 * above or below the price rectangle. Only when the highlight leaves
 * nowhere to stand does it fall back to the old placement, because a
 * panel pushed off the chart is worse than one overlapping it.
 */
function btPlaceTip(el, host, px, py, avoid) {
  if (!el || !host) return;
  const w = host.clientWidth || 0;
  const h = host.clientHeight || 0;
  el.hidden = false;
  const tw = el.offsetWidth || 150;
  const th = el.offsetHeight || 54;
  const gap = 12;
  const edge = 6;
  const fitsH = (l) => l >= edge && l + tw <= w - edge;
  const fitsV = (t) => t >= edge && t + th <= h - edge;
  // Near the pointer, but never outside the frame.
  const nearV = () => Math.max(edge, Math.min(h - edge - th, py - th / 2));

  let left = null;
  let top = null;

  if (avoid && Number.isFinite(avoid.x0) && Number.isFinite(avoid.x1)) {
    // Beside the band: the whole highlight stays visible.
    const right = avoid.x1 + gap;
    const leftOf = avoid.x0 - tw - gap;
    /* Whichever side has more room first, so a trade near the left
       edge is described on its right and vice versa, rather than the
       panel always trying the same side and giving up. */
    const sides = (w - avoid.x1) >= avoid.x0 ? [right, leftOf] : [leftOf, right];
    for (const cand of sides) {
      if (fitsH(cand)) { left = cand; top = nearV(); break; }
    }
    if (left === null) {
      /* The band is too wide to stand beside. Clear the rectangle
         instead - that is the part carrying the prices, and the band
         behind it is only a tint. */
      const yTop = Number.isFinite(avoid.yTop) ? avoid.yTop : avoid.y0;
      const yBot = Number.isFinite(avoid.yBot) ? avoid.yBot : avoid.y1;
      const over = yTop - th - gap;
      const under = yBot + gap;
      const room = [over, under].filter(fitsV);
      if (room.length) {
        // The side with more clearance, so the panel is not jammed
        // against the frame when both technically fit.
        top = room.length === 1 ? room[0]
          : (yTop - edge >= (h - edge) - yBot ? over : under);
        left = Math.max(edge, Math.min(w - edge - tw, px - tw / 2));
      }
    }
  }

  if (left === null || top === null) {
    left = px + 14;
    if (left + tw > w - edge) left = px - tw - 14;
    if (left < edge) left = edge;
    top = py - th - gap;
    if (top < edge) top = py + 16;
    if (top + th > h - edge) top = Math.max(edge, h - th - edge);
  }
  el.style.left = Math.round(left) + "px";
  el.style.top = Math.round(top) + "px";
}

/** What the hovered trade says about itself. */
function btPaintReplayTip(cv) {
  const host = cv && cv.parentElement;
  if (!host) return;
  const m = S._btHover;
  const el = btTip(host);
  if (!el) return;
  if (!m) { el.hidden = true; el.innerHTML = ""; return; }
  const sym = (S.backtest && S.backtest.symbol) || "";
  const run = S.backtest || {};
  const open = !m.outT;
  const rows = [
    `<b class="bt-tip-h"><span class="pill tiny ${String(m.side || "").toLowerCase() === "buy" ? "up" : "down"}">${esc(btSide(m.side))}</span>
      <span class="mono">${fmt(m.volume, 2)}</span></b>`,
    `<span>${I18N.t("bt.t_entry")}</span><b class="mono">${price(m.entry, sym)}</b>`,
    `<span>${I18N.t("bt.t_exit")}</span><b class="mono">${open ? I18N.t("bt.tip_open") : price(m.exit, sym)}</b>`,
  ];
  if (!open) {
    rows.push(`<span>${I18N.t("bt.t_pips")}</span><b class="mono">${btPips(m, run)}</b>`);
    rows.push(`<span>${I18N.t("bt.t_pnl")}</span><b class="mono ${clsPnl(m.profit)}">${fmt(m.profit)}</b>`);
    rows.push(`<span>${I18N.t("bt.t_why")}</span><b>${esc(btWhy(m.reason))}</b>`);
  }
  rows.push(`<span>${I18N.t("bt.tip_when")}</span><b class="mono">${esc(btWhen(m.inT))}${open ? "" : " → " + esc(btWhen(m.outT))}</b>`);
  el.innerHTML = `<div class="bt-tip-grid">${rows.join("")}</div>`;
  btPlaceTip(el, host, m.x, m.y, (S._btGeom || {}).box);
}

/**
 * Hover, touch and scroll on the replay chart.
 *
 * Bound once per canvas - the panel rebuilds its markup between runs,
 * and binding on every draw would stack a new set of listeners twice
 * a second for the length of a replay.
 */
function btBindReplay(cv) {
  if (!cv || !cv.dataset || cv.dataset.btBound === "1") return;
  cv.dataset.btBound = "1";
  let drag = null;

  const redraw = () => {
    const r = S._btReplay;
    if (r && Array.isArray(r.bars)) drawReplayChart(r.bars, r.marks);
  };
  const point = (e) => {
    const r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const look = (p) => {
    const found = btMarkAt(p.x, p.y, 20);
    const was = S._btHover ? S._btHover.id : null;
    const now = found ? found.id : null;
    S._btHover = found || null;
    if (was !== now) redraw(); else btPaintReplayTip(cv);
  };

  cv.addEventListener("pointerdown", (e) => {
    const p = point(e);
    /* A press is a question until it becomes a drag. Deciding on the
       way up would make every tap a one-pixel pan and no answer. */
    drag = { x: e.clientX, from: e.clientX, moved: false, id: e.pointerId };
    look(p);
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* older engines */ }
  });

  cv.addEventListener("pointermove", (e) => {
    if (drag) {
      const g = S._btGeom;
      /* Per CELL, not per bar: the two differ whenever the window is
         not full, and dragging by the wrong one makes a short run
         scroll at the wrong speed under the finger. */
      const per = g && g.cells ? (g.w - g.padL - g.padR) / g.cells : 6;
      const dx = e.clientX - drag.x;
      if (Math.abs(e.clientX - drag.from) > 4) drag.moved = true;
      const bars = dx / Math.max(1, per);
      if (Math.abs(bars) >= 1) {
        // Drag right, go back in time: the bars follow the finger.
        if (btPanReplay(-bars)) { drag.x = e.clientX; redraw(); }
      }
      return;
    }
    look(point(e));
  });

  const release = (e) => {
    if (drag) {
      try { cv.releasePointerCapture(e.pointerId); } catch (_) { /* */ }
      const moved = drag.moved;
      drag = null;
      // A tap that did not travel keeps whatever it landed on.
      if (!moved) look(point(e));
    }
  };
  cv.addEventListener("pointerup", release);
  cv.addEventListener("pointercancel", release);
  cv.addEventListener("pointerleave", (e) => {
    if (drag) return;
    /* A mouse leaving means "no longer asking". A finger lifting does
       not - it has nowhere to rest - so a touch keeps its answer on
       screen until the next tap. */
    if (e.pointerType === "mouse" && S._btHover) { S._btHover = null; redraw(); }
  });

  cv.addEventListener("wheel", (e) => {
    if (!S._btGeom || S._btGeom.total <= S._btGeom.count) return;
    e.preventDefault();
    const zoom = e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX);
    const moved = zoom && !e.shiftKey
      ? btZoomReplay(e.deltaY > 0 ? 1.2 : 1 / 1.2)
      : btPanReplay((e.deltaX || e.deltaY) > 0 ? 6 : -6);
    if (moved) redraw();
  }, { passive: false });

  cv.addEventListener("dblclick", () => {
    S._btView = null;
    S._btHover = null;
    redraw();
  });
}

/**
 * The period that was asked for, when it is not the period that ran.
 *
 * Reported in these words: "when I backtest three months, it should
 * download as many candles as it needs - it should not just use last
 * month's candles". It no longer stops early (see the engine's
 * _pull_history_in_steps), but a broker that genuinely will not serve
 * the whole period is still possible, and a result over one month
 * that is presented as a result over three is worse than a short
 * result. The run stands; the gap is stated.
 */
function btShortfallNote(bt) {
  const info = bt || {};
  const days = Number(info.short_days || 0);
  if (!info.period_short || !(days > 0)) return "";
  return `<p class="sub bt-short">${icon("info")} ${esc(I18N.t("bt.period_short", {
    asked: String(info.asked_from || ""),
    have: String(info.from || ""),
    days: String(days),
  }))}</p>`;
}

function renderBacktestCard(bt) {
  bt = bt || S.backtest || {};
  if (bt.running) return "";
  // The empty state belongs to one element now that both halves of the
  // result share a card: renderBacktestExtra owns it. Saying it twice in
  // the same box read like a fault.
  if (!bt || (!bt.ok && !bt.error && bt.mode !== "backtest")) return "";
  if (!bt.ok) return `<p class="err">${esc(errText(bt))}</p>`;
  const m = bt.metrics || {};
  // A run that was stopped covers less of the window than the form
  // above it says. Saying so here is the difference between a short
  // result and a wrong one.
  const stopped = bt.cancelled
    ? `<p class="sub bt-cancelled">${icon("close")} ${esc(I18N.t("bt.cancelled_note"))}</p>`
    : "";
  return stopped + btShortfallNote(bt) + `<div class="tape-banner is-backtest" style="margin:12px 0 10px">${I18N.t("tape.showing_backtest")} · ${esc(bt.symbol || "")} ${esc(bt.timeframe || "")} · ${esc(strategyLabel(bt.strategy))}</div>
    <div class="kv">
      <span>${I18N.t("history.winrate")}</span><b>${fmt(m.win_rate)}%</b>
      <span>${I18N.t("history.pf")}</span><b>${fmt(m.profit_factor,2)}</b>
      <span>${I18N.t("history.sharpe")}</span><b>${fmt(m.sharpe,2)}</b>
      <span>${I18N.t("history.rr")}</span><b>${fmt(m.avg_rr,2)}</b>
      <span>${I18N.t("history.net")}</span><b class="${clsPnl(m.net)}">${fmt(m.net)}</b>
      <span>${I18N.t("history.trades")}</span><b>${fmt(m.trades || (bt.trades || []).length, 0)}</b>
    </div>
    ${btPropVerdict(bt)}
    ${btProvenance(bt)}`;
}

/* The prop account's verdict on the run.
 *
 * Shown only when the run was a prop run, and placed above the
 * provenance because it answers the question the trader actually
 * came with. A profit factor of 2.4 and a dead account is a common
 * pairing and the most dangerous thing a backtest can hide: the
 * strategy made money and the challenge was still lost on day four,
 * because the equity curve went through a 6% day on its way up.
 *
 * The refusal counts are given for the same reason. A strategy whose
 * entries were turned away four hundred times by the session window
 * did not really produce this curve; it produced a different one,
 * and knowing WHICH rule did the turning away is the difference
 * between changing the session and abandoning the strategy. */
function propRefusalLabel(code) {
  const key = "risk.refuse_" + String(code || "");
  return I18N.has(key) ? I18N.t(key) : String(code || "");
}

function btPropVerdict(bt) {
  const pr = bt && bt.prop;
  if (!pr || !pr.applied) return "";
  const passed = Boolean(pr.passed);
  const dead = Boolean(pr.locked);
  const cls = passed ? "ok" : (dead ? "bad" : "warn");
  const verdict = passed ? I18N.t("bt.prop_passed")
    : (dead ? I18N.t("bt.prop_failed") : I18N.t("bt.prop_survived"));
  /* The run was CUT SHORT by the breach, and that has to be said
     rather than left for the trader to infer from a short window.
     Everything the result reports - the trade count, the win rate,
     the net - covers the period up to this bar and no further,
     because the account did not exist after it. A result that read
     "18 trades" without saying it stopped on day four would be a
     different claim about a different account. */
  const stop = bt.prop_stopped;
  const refusals = pr.refusals && typeof pr.refusals === "object" ? pr.refusals : {};
  const rows = Object.keys(refusals)
    .sort((a, b) => (refusals[b] || 0) - (refusals[a] || 0))
    .map((k) => `<span>${esc(propRefusalLabel(k))}</span><b>${fmt(refusals[k], 0)}</b>`)
    .join("");
  return `<div class="bt-prop-verdict is-${cls}">
    <h4>${icon("shield")} ${esc(I18N.t("bt.prop_result"))}</h4>
    <p class="bt-prop-say"><b>${esc(verdict)}</b>${pr.profile ? ` · ${esc(String(pr.profile))}` : ""}</p>
    ${stop ? `<p class="bt-prop-stop">${icon("close")} ${esc(I18N.t("bt.prop_halted", {
      why: String(stop.why || ""), at: String(stop.at || ""),
    }))}</p>` : ""}
    ${btPropGauges(pr)}
    ${dead && pr.lock_reason ? `<p class="sub">${esc(String(pr.lock_reason))}${pr.locked_at ? ` · ${esc(String(pr.locked_at))}` : ""}</p>` : ""}
    ${passed && pr.target_hit_at ? `<p class="sub">${esc(I18N.t("bt.prop_target_at"))} ${esc(String(pr.target_hit_at))}</p>` : ""}
    ${rows ? `<p class="sub" style="margin-top:8px">${esc(I18N.t("bt.prop_refused"))} · ${fmt(pr.refused_total || 0, 0)}</p><div class="kv bt-prop-ref">${rows}</div>` : ""}
    ${(pr.notes || []).length ? `<ul class="sub bt-prop-notes">${pr.notes.map((n) => `<li>${esc(String(n))}</li>`).join("")}</ul>` : ""}
  </div>`;
}

/**
 * Where the numbers above came from.
 *
 * The engine refuses to replay anything but real MT5 bars, but a refusal
 * in the source code is not something a trader can see. Printing the
 * first and last bar of the window that was actually replayed turns
 * "these are real" from a claim into something checkable against their
 * own terminal.
 */
function btProvenance(bt) {
  const d = (bt && bt.data) || {};
  if (!d.first_bar && !d.last_bar && !bt.bars) return "";
  const span = d.first_bar && d.last_bar
    ? `${esc(String(d.first_bar))} → ${esc(String(d.last_bar))}`
    : "—";
  return `<p class="sub bt-prov" style="margin-top:10px">
    ${I18N.t("bt.prov_source")} · <b class="mono">${esc(String(d.source || "mt5").toUpperCase())}</b>
    · ${I18N.t("bt.prov_window")} <b class="mono">${span}</b>
    · ${I18N.t("bt.prov_bars")} <b class="mono">${fmt(d.tested_bars || bt.bars || 0, 0)}</b>${d.warmup_bars ? ` (+${fmt(d.warmup_bars, 0)} ${I18N.t("bt.prov_warmup")})` : ""}
    ${btLotProvenance(bt)}
  </p>`;
}

/**
 * The robot settings the replay was run under.
 *
 * A result is only readable against the settings that produced it. The
 * replay follows the desk's own lot mode and open-trade cap -- manual
 * pins every entry to the fixed lot, auto leaves the strategy its own
 * size -- and without saying so, a trader set to 1.0 lots had no way to
 * tell whether the figures in front of them were theirs or a default's.
 */
function btLotProvenance(bt) {
  const mode = String((bt && bt.volume_mode) || "").toLowerCase();
  if (mode !== "auto" && mode !== "manual") return "";
  const manual = Number(bt.manual_volume);
  const lot = mode === "manual" && Number.isFinite(manual) && manual > 0
    ? `${I18N.t("bt.prov_lot_manual")} <b class="mono">${fmt(manual, 2)}</b>`
    : `${I18N.t("bt.prov_lot_auto")}`;
  const cap = Number(bt.max_open);
  const capTxt = Number.isFinite(cap) && cap > 0
    ? ` · ${I18N.t("bt.prov_max_open")} <b class="mono">${fmt(cap, 0)}</b>`
    : "";
  return `· ${lot}${capTxt}`;
}
/* ---------------------------------------------------------- backtest results
 *
 * The "Backtest results" card was an empty div. The engine has been
 * returning an equity curve and the trade list all along (backtest/engine.py
 * sends `equity_curve` and `trades`) and the desk threw both away, so a
 * finished run was six numbers in a box with no way to see HOW it got
 * there - a run that made its money in one lucky bar looked identical to a
 * steady one.
 *
 * Everything drawn here is measured output from the replay. Nothing is
 * modelled, smoothed or filled in. */
function renderBacktestExtra(bt) {
  bt = bt || S.backtest || {};
  if (bt.running) return "";
  if (!bt.ok) return `<p class="sub">${I18N.t("bt.empty")}</p>`;

  const curve = Array.isArray(bt.equity_curve) ? bt.equity_curve.map(Number).filter((x) => Number.isFinite(x)) : [];
  const trades = Array.isArray(bt.trades) ? bt.trades : [];
  /* The instrument the run was on, so its entries and exits are
     written with its own number of decimals rather than the desk's
     default - a EURUSD backtest listing 1.08 against 1.08 for every
     trade is a table of identical rows. */
  const btSymbol = bt.symbol || (bt.request && bt.request.symbol) || "";
  const m = bt.metrics || {};

  let head = "";
  if (curve.length > 1) {
    const start = curve[0];
    const final = curve[curve.length - 1];
    let peak = curve[0];
    let dd = 0;
    for (const v of curve) { if (v > peak) peak = v; const d = peak - v; if (d > dd) dd = d; }
    head = `<div class="kv bt-kv">
      <span>${I18N.t("bt.start")}</span><b class="mono">${fmt(start)}</b>
      <span>${I18N.t("bt.final")}</span><b class="mono ${clsPnl(final - start)}">${fmt(final)}</b>
      <span>${I18N.t("bt.peak")}</span><b class="mono">${fmt(peak)}</b>
      <span>${I18N.t("bt.dd")}</span><b class="mono ${dd > 0 ? "down" : ""}">${fmt(dd)}</b>
    </div>
    <div class="bt-curve"><canvas id="bt-curve"></canvas></div>
    <p class="sub">${I18N.t("bt.curve_hint")} ${I18N.t("bt.curve_hover_hint")}</p>`;
  }

  /* Bounds the replay refused, when there were any. The engine omits
     the key entirely on a clean run, so this costs a normal result
     nothing - and when it is there it is the explanation for a book of
     trades that all closed at once, or at prices nowhere near the
     market. Silence here is what made "some losses are marked tp"
     unanswerable. */
  let refused = "";
  const refusals = bt.refused_bounds || {};
  const refusedN = Object.keys(refusals).reduce((a, k) => a + (Number(refusals[k]) || 0), 0);
  if (refusedN > 0) {
    refused = `<div class="note warn bt-refused">
      <b>${I18N.t("bt.refused_title")}</b>
      <p class="sub">${esc(I18N.t("bt.refused_body", { n: refusedN }))}</p>
    </div>`;
  }

  let table = `<p class="sub">${I18N.t("bt.no_trades")}</p>`;
  if (trades.length) {
    const total = Number(m.trades || trades.length);
    const rows = trades.slice().reverse().map((t) => {
      const side = String(t.type || "").toLowerCase();
      return `<tr>
        <td class="mono">${esc(btWhen(t.time))}</td>
        <td><span class="pill tiny ${side === "buy" ? "up" : "down"}">${esc(btSide(side))}</span></td>
        <td class="mono">${fmt(t.volume, 2)}</td>
        <td class="mono">${price(t.entry, btSymbol)}</td>
        <td class="mono">${price(t.exit, btSymbol)}</td>
        <td class="mono ${clsPnl(t.pips)}">${btPips(t, bt)}</td>
        <td class="mono ${clsPnl(t.profit)}">${fmt(t.profit)}</td>
        <td class="sub">${esc(btWhy(t.exit_reason))}</td>
      </tr>`;
    }).join("");
    table = `<h4 class="bt-sub">${I18N.t("bt.trades_title")}</h4>
      <p class="sub">${esc(I18N.t("bt.showing", { n: trades.length, total }))}</p>
      <div class="table-wrap bt-trades">
        <table>
          <thead><tr>
            <th>${I18N.t("bt.t_when")}</th><th>${I18N.t("bt.t_side")}</th>
            <th>${I18N.t("bt.t_lots")}</th>
            <th>${I18N.t("bt.t_entry")}</th><th>${I18N.t("bt.t_exit")}</th>
            <th>${I18N.t("bt.t_pips")}</th>
            <th>${I18N.t("bt.t_pnl")}</th><th>${I18N.t("bt.t_why")}</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }
  return head + refused + table;
}

/* The engine speaks one language: its own.
 *
 * "buy", "sell", "tp", "sl", "eod" are how the replay records a trade,
 * and they were printed into the table exactly as they arrived. On a
 * Persian desk that is a table of Persian headings over English words
 * - reported as English still showing in the backtest - and BUY in
 * capitals is not even English, it is a protocol token.
 *
 * Translated at the point of display, never in the engine: the result
 * is also what gets exported and compared between runs, and a result
 * whose contents change with the language of whoever ran it cannot be
 * diffed against anything.
 *
 * An unknown reason - a strategy may close a position with a sentence
 * of its own - is shown as it came rather than swallowed. */
function btSide(side) {
  const key = String(side || "").toLowerCase();
  if (key === "buy" || key === "sell") return I18N.t("bt.side_" + key);
  return key ? key.toUpperCase() : "—";
}

function btWhy(reason) {
  const raw = String(reason == null ? "" : reason).trim();
  if (!raw) return "—";
  const key = raw.toLowerCase();
  /* A fixed list, not a lookup-and-hope: I18N.t() humanises an unknown
     key rather than failing, so asking it for "bt.why_<sentence>"
     would turn a strategy's own words into a mangled title. */
  const known = { tp: 1, sl: 1, eod: 1, strategy: 1, signal: 1, cancelled: 1 };
  return known[key] ? I18N.t("bt.why_" + key) : raw;
}

/** Bar times arrive as ISO strings or epoch seconds depending on the feed. */
/**
 * A trade's distance in pips, or a dash.
 *
 * The result used to show money only, and money is distance multiplied
 * by lot size - so a 5-pip scalp at 2 lots and a 100-pip swing at 0.1
 * read almost the same. Pips separate the two, which is the number a
 * trader judges a strategy by.
 *
 * A dash, never a zero, when the broker never told us its tick size:
 * the engine omits the figure rather than computing one from a guessed
 * pip, and a displayed 0.0 would be indistinguishable from a trade that
 * really went nowhere.
 */
function btPips(trade, run) {
  const known = Number((run && run.pip_size) || 0) > 0;
  const value = Number(trade && trade.pips);
  if (!known || !Number.isFinite(value)) return "—";
  return (value > 0 ? "+" : "") + value.toFixed(1);
}

function btWhen(v) {
  if (v == null || v === "") return "—";
  let d = null;
  if (typeof v === "number") d = new Date(v > 1e11 ? v : v * 1000);
  else d = new Date(String(v));
  if (!d || isNaN(d.getTime())) return String(v);
  try {
    return d.toLocaleString(I18N.locale(), { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

/* Draw the equity curve on its canvas.
 *
 * Deliberately plain: one line, a zero-profit baseline, filled above and
 * below in profit/loss colour. Reading "did it climb or grind down" must
 * not require interpreting a legend. */
function drawEquityCurve(curve) {
  const cv = $("bt-curve");
  if (!cv || !Array.isArray(curve) || curve.length < 2) return;
  btBindCurve(cv);
  /* A different run is a different curve: the point being asked about
     is not the same point, and a stale index would answer a question
     about the previous backtest. */
  if (!S._btCurve || S._btCurve.curve.length !== curve.length) S._btCurveAt = null;
  const box = cv.parentElement;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(240, (box ? box.clientWidth : 0) || 240);
  const h = Math.max(140, (box ? box.clientHeight : 0) || 180);
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cv.style.width = w + "px";
  cv.style.height = h + "px";
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  /* Custom properties are not guaranteed to come back resolved: an
     unregistered property whose value is `var(--candle-up)` can be handed
     back as that literal text. --ok and --bad are both aliases, so follow
     the chain a few links before giving up. */
  const css = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => {
    let v = (css.getPropertyValue(name) || "").trim();
    for (let i = 0; i < 4 && /^var\(\s*--/.test(v); i++) {
      const ref = v.slice(v.indexOf("--")).split(/[,)]/)[0].trim();
      v = (css.getPropertyValue(ref) || "").trim();
    }
    return v && !/^var\(/.test(v) ? v : fallback;
  };
  // --ok / --bad are the desk's profit and loss colours; they follow the
  // active theme, so the curve is never the wrong green in a light skin.
  const up = pick("--ok", "#2fd48a");
  const down = pick("--bad", "#ff5f6d");
  const grid = pick("--line", "rgba(255,255,255,.08)");

  const base = curve[0];
  let lo = Math.min(...curve, base);
  let hi = Math.max(...curve, base);
  if (hi - lo < 1e-9) { hi = base + 1; lo = base - 1; }
  const pad = (hi - lo) * 0.08;
  lo -= pad; hi += pad;
  const padL = 8, padR = 8, padT = 10, padB = 10;
  const x = (i) => padL + (i / (curve.length - 1)) * (w - padL - padR);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);

  // The starting-equity line: above it the run is in profit, below it is not.
  g.strokeStyle = grid;
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(padL, y(base));
  g.lineTo(w - padR, y(base));
  g.stroke();
  g.setLineDash([]);

  /* THE COLOUR SAYS WHICH SIDE OF THE LINE, AND NOTHING ELSE.
   *
   * Asked for in those words: the curve's colour must not follow the
   * profit or loss figure - it changes only where the curve is above
   * or below the starting line. Green above, red below, switching at
   * the crossing itself.
   *
   * It was previously one colour for the whole run, taken from where
   * the run ended. That makes the picture argue with itself: a run
   * that finished ahead was drawn green all the way through the month
   * it spent underwater, so a stretch of real loss was painted in the
   * colour of profit.
   *
   * The direction of the curve - the rises and the falls - is a
   * different question and is answered by the NUMBERS, which is what
   * a trader reads a drawdown off. See btPaintCurveTip.
   *
   * Clipping rather than cutting the line into pieces: the crossing
   * lands exactly on the baseline with no interpolation arithmetic to
   * get subtly wrong, and a curve that crosses forty times costs two
   * strokes. */
  const zeroY = y(base);
  const soften = (colour) => (/^#[0-9a-f]{6}$/i.test(colour) ? colour + "3a" : "");

  // The area between the curve and the starting line, as one path.
  const areaPath = () => {
    g.beginPath();
    g.moveTo(x(0), y(curve[0]));
    for (let i = 1; i < curve.length; i++) g.lineTo(x(i), y(curve[i]));
    g.lineTo(x(curve.length - 1), zeroY);
    g.lineTo(x(0), zeroY);
    g.closePath();
  };
  const linePath = () => {
    g.beginPath();
    g.moveTo(x(0), y(curve[0]));
    for (let i = 1; i < curve.length; i++) g.lineTo(x(i), y(curve[i]));
  };

  /* `side` is -1 for the half above the line (profit) and +1 below. */
  const paintSide = (colour, top, bottom) => {
    if (bottom - top < 0.5) return;        // nothing of this side on screen
    const soft = soften(colour);
    const fill = g.createLinearGradient(0, top, 0, bottom);
    // A var() can resolve to anything; only a plain hex can take an
    // alpha suffix. Anything else falls back to a flat global alpha.
    fill.addColorStop(0, soft || colour);
    fill.addColorStop(1, "transparent");
    g.save();
    g.beginPath();
    g.rect(0, top, w, bottom - top);
    g.clip();
    areaPath();
    if (!soft) g.globalAlpha = 0.22;
    g.fillStyle = fill;
    g.fill();
    g.restore();

    g.save();
    g.beginPath();
    g.rect(0, top, w, bottom - top);
    g.clip();
    linePath();
    g.strokeStyle = colour;
    g.lineWidth = 2;
    g.lineJoin = "round";
    g.stroke();
    g.restore();
  };
  /* Only the sides the curve actually visits. A run that never went
     below its starting equity has no red half, and setting up a clip
     and a gradient for an empty band is work that draws nothing. */
  const anyAbove = curve.some((v) => v > base);
  const anyBelow = curve.some((v) => v < base);
  // Above the line is drawn from the top of the plot DOWN to the line,
  // so its gradient fades towards the baseline rather than away from
  // it; below the line is the mirror of that.
  if (anyAbove || !anyBelow) paintSide(up, padT, Math.min(zeroY, h - padB));
  if (anyBelow) paintSide(down, Math.max(zeroY, padT), h - padB);

  // Where it finished - the same rule, read at the last point.
  const endColour = curve[curve.length - 1] >= base ? up : down;
  g.beginPath();
  g.arc(x(curve.length - 1), y(curve[curve.length - 1]), 3.5, 0, Math.PI * 2);
  g.fillStyle = endColour;
  g.fill();

  /* The point being asked about: a rule down the chart and a dot on
     the line, so the figure in the panel is visibly the figure at
     that place rather than a number floating over a picture. */
  S._btCurve = { curve, w, h, padL, padR, padT, padB, lo, hi, base };
  const at = S._btCurveAt;
  if (Number.isFinite(at) && at >= 0 && at < curve.length) {
    const cx = x(at), cy = y(curve[at]);
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(Math.round(cx) + 0.5, padT);
    g.lineTo(Math.round(cx) + 0.5, h - padB);
    g.stroke();
    g.setLineDash([]);
    const here = curve[at] >= base ? up : down;
    g.beginPath();
    g.arc(cx, cy, 4.5, 0, Math.PI * 2);
    g.fillStyle = here;
    g.fill();
    g.beginPath();
    g.arc(cx, cy, 7, 0, Math.PI * 2);
    g.strokeStyle = here;
    g.lineWidth = 1.5;
    g.stroke();
  }
  btPaintCurveTip(cv);
}

/** Which point of the curve a given canvas x is asking about. */
function btCurveIndexAt(px) {
  const c = S._btCurve;
  if (!c || !Array.isArray(c.curve) || c.curve.length < 2) return -1;
  const iw = Math.max(1, c.w - c.padL - c.padR);
  const f = (px - c.padL) / iw;
  return Math.max(0, Math.min(c.curve.length - 1, Math.round(f * (c.curve.length - 1))));
}

/**
 * What the curve is worth at this point, and what it has just done.
 *
 * Reported: "even when the curve is above the line - in profit -
 * there are falls, and those falls have to count as losses; I see it
 * reporting a profit. The same must hold below the line."
 *
 * It was right that it reported a profit: the only figure here was
 * the distance from the starting equity, which on a curve that has
 * climbed to 1200 and then slid to 1100 is +100, a profit. It is
 * also, and at the same time, a hundred lost from the peak - and
 * that second fact is the one being pointed at when somebody puts
 * their finger on a falling stretch of the line. Both are true; only
 * one was on screen.
 *
 * So three figures, each answering its own question, each coloured by
 * ITS OWN direction rather than by the overall verdict:
 *
 *   move      what this step did - down is a loss, above the line or
 *             below it, and up is a gain even deep underwater.
 *   from peak how far this point has fallen from the best the run
 *             ever reached. Zero at a new high. Never positive.
 *   vs start  the old figure: where this point stands against the
 *             equity the run began with. This is the one the colour
 *             of the LINE follows, because the line's colour answers
 *             "which side of the starting line am I on".
 */
function btPaintCurveTip(cv) {
  const host = cv && cv.parentElement;
  const c = S._btCurve;
  if (!host || !c) return;
  const el = btTip(host);
  if (!el) return;
  const at = S._btCurveAt;
  if (!Number.isFinite(at) || at < 0 || at >= c.curve.length) {
    el.hidden = true; el.innerHTML = ""; return;
  }
  const v = c.curve[at];
  const pnl = v - c.base;
  const pct = c.base ? (pnl / Math.abs(c.base)) * 100 : 0;
  /* The step into this point. At the very first point there is no
     step - it is where the run started - and a fabricated 0 would
     read as "flat here" rather than "nothing happened yet". */
  const move = at > 0 ? v - c.curve[at - 1] : null;
  /* The best the run had reached by this point. Measured up to HERE,
     not over the whole run: a peak that has not happened yet cannot
     be something this point has fallen from. */
  let peak = c.curve[0];
  for (let i = 1; i <= at; i++) if (c.curve[i] > peak) peak = c.curve[i];
  const fromPeak = v - peak;
  const signed = (n, d) => (n > 0 ? "+" : "") + fmt(n, d);
  el.innerHTML = `<div class="bt-tip-grid">
    <span>${I18N.t("bt.tip_equity")}</span><b class="mono">${fmt(v)}</b>
    <span>${I18N.t("bt.tip_move")}</span><b class="mono ${move === null ? "" : clsPnl(move)}">${move === null ? "—" : signed(move)}</b>
    <span>${I18N.t("bt.tip_frompeak")}</span><b class="mono ${fromPeak < 0 ? "down" : ""}">${fromPeak < 0 ? fmt(fromPeak) : "—"}</b>
    <span>${I18N.t("bt.tip_pnl")}</span><b class="mono ${clsPnl(pnl)}">${signed(pnl)} (${signed(pct, 2)}%)</b>
    <span>${I18N.t("bt.tip_point")}</span><b class="mono">${fmt(at + 1, 0)} / ${fmt(c.curve.length, 0)}</b>
  </div>`;
  const iw = Math.max(1, c.w - c.padL - c.padR);
  const px = c.padL + (at / (c.curve.length - 1)) * iw;
  const py = c.padT + (1 - (v - c.lo) / (c.hi - c.lo)) * (c.h - c.padT - c.padB);
  btPlaceTip(el, host, px, py);
}

/** Hover and touch on the equity curve, bound once per canvas. */
function btBindCurve(cv) {
  if (!cv || !cv.dataset || cv.dataset.btBound === "1") return;
  cv.dataset.btBound = "1";
  const redraw = () => {
    const c = S._btCurve;
    if (c && Array.isArray(c.curve)) drawEquityCurve(c.curve);
  };
  const read = (e) => {
    const r = cv.getBoundingClientRect();
    const at = btCurveIndexAt(e.clientX - r.left);
    if (at === S._btCurveAt) { btPaintCurveTip(cv); return; }
    S._btCurveAt = at;
    redraw();
  };
  /* A finger dragged along the curve scrubs it; the page can still be
     scrolled vertically from here, which is why touch-action is pan-y
     rather than none. */
  cv.addEventListener("pointerdown", (e) => {
    read(e);
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* */ }
  });
  cv.addEventListener("pointermove", read);
  cv.addEventListener("pointerup", (e) => {
    try { cv.releasePointerCapture(e.pointerId); } catch (_) { /* */ }
  });
  cv.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    S._btCurveAt = null;
    redraw();
  });
}

/**
 * Put a finished run on screen: the summary in its own card, the curve and
 * the trade list in the results card, and - when the run has just finished -
 * bring the results into view. A replay can take minutes; the trader will
 * have scrolled away or be reading something else, and a result that lands
 * silently off-screen is a result they do not know they have.
 */
function paintBacktestResults(bt, opts) {
  bt = bt || S.backtest || {};
  const running = Boolean(bt.running);

  // The live panel and the finished result occupy the same card and are
  // never both meaningful, so each render clears the other. Without this
  // the running view stayed on screen underneath the result.
  const liveBox = $("bt-live");
  if (liveBox) paintBacktestLive(liveBox, bt, running);

  const box = $("bt-result");
  if (box) box.innerHTML = renderBacktestCard(bt);
  const extra = $("bt-extra");
  if (extra) {
    extra.innerHTML = renderBacktestExtra(bt);
    if (!running && bt.ok && Array.isArray(bt.equity_curve) && bt.equity_curve.length > 1) {
      requestAnimationFrame(() => drawEquityCurve(bt.equity_curve.map(Number).filter((x) => Number.isFinite(x))));
    }
  }
  if (opts && opts.reveal) {
    const target = $("bt-extra-card") || extra;
    if (target && target.scrollIntoView) {
      let smooth = true;
      try { smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* */ }
      try { target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" }); } catch (e) { target.scrollIntoView(); }
    }
    // A flash on the card so the eye lands on what just changed.
    const card = $("bt-extra-card");
    if (card) {
      card.classList.remove("is-fresh");
      void card.offsetWidth;
      card.classList.add("is-fresh");
    }
  }
}

/**
 * Run a backtest. One path, used by the backtest page and the calendar.
 *
 * `from` and `to` are optional YYYY-MM-DD bounds, inclusive both ends.
 * They are what makes a calendar month, week or day testable: without
 * them the engine replays every bar it holds, which at six months of
 * M1 is a quarter of a million bars and many minutes of waiting for an
 * answer about one week.
 *
 * This used to live inside the backtest view's bindView branch, so the
 * only way to start a run was to be looking at that page with its three
 * form fields filled in. The calendar needs the same run with none of
 * those fields on screen.
 */
async function startBacktest(opts) {
  const o = opts || {};
  if (S._btBusy) return false;
  const symbol = String(o.symbol || S.symbol || "").trim();
  const timeframe = String(o.timeframe || S.timeframe || "M15");
  const name = String(o.name || "ema_rsi");
  const kind = String(o.kind || "builtin");
  const from = String(o.from || "");
  const to = String(o.to || "");
  const prop = Boolean(o.prop);
  if (!symbol || !liveSymbols().some((x) => x.symbol === symbol)) {
    toast(I18N.t("exec.no_ea_symbol"));
    return false;
  }
  S._btBusy = true;
  S._btCancelling = false;
  setBacktestBusy(true, 0);
  // A run launched from the calendar lands on the backtest page a
  // moment later. Carrying its dates into the period picker means the
  // page says which period is being replayed, instead of showing "all
  // history" beside a result that covers one week.
  if (from && to) {
    S._btSpan = "custom";
    S._btFrom = from;
    S._btTo = to;
  }
  S.backtest = { running: true, mode: "backtest", symbol, timeframe, strategy: name, progress: 0, from, to, prop };
  // Put the live panel up and scroll to it immediately. The run is
  // watched in the same place the result will appear, so the trader
  // never has to hunt for either. A run started from the calendar also
  // moves the desk to that page, or it would appear to do nothing.
  //
  // show(), not go(): there has never been a function called go() on
  // this desk. The call threw ReferenceError on every run started from
  // anywhere other than the backtest page itself - which is exactly
  // what the calendar does - and because it sits above the POST, the
  // request was never sent either. "The button errors and no backtest
  // happens" was one missing navigation helper, not two faults.
  if (S.view !== "backtest") show("backtest");
  paintBacktestResults(S.backtest, { reveal: true });
  headerState();
  try {
    // The engine accepts the run and answers at once; the result
    // arrives over the socket. Waiting on this request was the whole
    // bug: a replay longer than the proxy's 25 second patience came
    // back as "engine offline" after finishing perfectly.
    const body = { symbol, timeframe, strategy: { kind, name } };
    // The engine reads the desk's own prop profile when this is set,
    // whatever the live prop switch says. See trader.backtest_run.
    if (prop) body.prop = true;
    if (from) body.from = from;
    if (to) body.to = to;
    const r = await postBacktestWhenHistoryIsReady(body);
    if (r && r.cancelled_wait) {
      S.backtest = { ok: false, running: false, mode: "backtest", error: "" };
      if (S.snap) S.snap.backtest = S.backtest;
      paintBacktestResults(S.backtest);
      S._btBusy = false;
      setBacktestBusy(false);
      headerState();
      return false;
    }
    if (!r || r.ok === false) {
      S.backtest = { ok: false, running: false, mode: "backtest", error: (r && r.error) || "generic" };
      if (S.snap) S.snap.backtest = S.backtest;
      paintBacktestResults(S.backtest);
      toast(errText(r));
      S._btBusy = false;
      setBacktestBusy(false);
      headerState();
      return false;
    }
    S.backtest = { ...r, running: true, mode: "backtest", from, to };
    if (S.snap) S.snap.backtest = S.backtest;
    headerState();
    watchBacktest();
    return true;
  } catch (err) {
    S.backtest = { ok: false, running: false, mode: "backtest", error: err && err.message };
    toast(I18N.t("errors.generic"));
    S._btBusy = false;
    setBacktestBusy(false);
    headerState();
    return false;
  }
}

/* How long the desk keeps waiting for a period to finish downloading. */
const BT_HISTORY_WAIT_MS = 300000;
const BT_HISTORY_POLL_MS = 5000;

/**
 * Post the run, and keep posting it while the history is on its way.
 *
 * Three months of candles do not arrive inside one request - the
 * engine's reply has to beat the proxy's 25 second patience, so it
 * answers "the period is still downloading" and finishes the download
 * behind that answer. Making the trader press the button again every
 * few seconds until it happens to succeed is not a design; this is the
 * same thing, done by the desk, with the wait visible and a way out.
 *
 * Only the download refusals are retried. Anything else - no expert on
 * the symbol, an invalid strategy, a broker with no history at all -
 * is an answer, and repeating the question would not change it.
 */
async function postBacktestWhenHistoryIsReady(body) {
  const until = Date.now() + BT_HISTORY_WAIT_MS;
  let waiting = false;
  for (;;) {
    const r = await API.post("/api/backtest", body);
    const code = String((r && r.code) || "");
    const filling = Boolean(r) && r.ok === false
      && (r.downloading === true || r.filling === true
          || code === "history_downloading" || code.endsWith("_filling"));
    if (!filling) {
      S._btWaitingHistory = false;
      if (waiting) setBacktestBusy(true, 0);
      return r;
    }
    if (S._btCancelling || Date.now() >= until) {
      S._btWaitingHistory = false;
      return S._btCancelling ? { cancelled_wait: true } : r;
    }
    waiting = true;
    // The Stop button has nothing to cancel in the engine yet - no run
    // has been accepted - so it stops the waiting instead. See
    // cancelBacktest.
    S._btWaitingHistory = true;
    // Say what is happening, in the line the run already uses, so the
    // trader is not watching a spinner that means nothing.
    btSayWaiting(r);
    await new Promise((done) => setTimeout(done, BT_HISTORY_POLL_MS));
  }
}

/** Put the downloading message where the run's own progress line goes. */
function btSayWaiting(r) {
  const load = $("bt-load");
  const say = load ? load.querySelector("span") : null;
  if (load) load.classList.remove("hidden");
  if (say) say.textContent = errText(r, "history.backtest_wait");
}

// Published for calendar.js, which starts a run for a picked period.
// A top-level `function` is already a window property in a classic
// script, but saying so is what makes it a contract rather than an
// accident of the script type.
if (typeof window !== "undefined") window.startBacktest = startBacktest;

function setBacktestBusy(on, progress, cancelling) {
  const btn = $("h-bt");
  const load = $("bt-load");
  if (btn) {
    btn.disabled = Boolean(on) || !liveSymbols().length;
    btn.textContent = I18N.t(on ? "history.backtest_running" : "history.backtest_run");
  }
  // The stop button only exists while there is something to stop, and
  // once pressed it says so rather than looking unpressed: the replay
  // finishes the bar it is on before it notices, and a button that
  // appears to have done nothing gets pressed again.
  const stop = $("bt-stop");
  if (stop) {
    const asked = Boolean(cancelling) || Boolean(S._btCancelling);
    stop.hidden = !on;
    stop.disabled = Boolean(on) && asked;
    stop.textContent = asked ? I18N.t("bt.cancelling") : I18N.t("bt.cancel");
    if (!on) S._btCancelling = false;
  }
  if (load) load.classList.toggle("hidden", !on);
  const say = load ? load.querySelector("span") : null;
  if (say) {
    const pct = Number(progress);
    const waiting = (Boolean(cancelling) || Boolean(S._btCancelling)) && on
      ? I18N.t("bt.cancel_wait")
      : I18N.t("history.backtest_wait");
    // A number that moves is the difference between "working" and "hung".
    say.textContent = on && pct > 0
      ? `${waiting} · ${Math.min(99, Math.round(pct))}%`
      : waiting;
  }
}

/**
 * Call the running replay off.
 *
 * The engine raises a flag the bar loop reads, so the run stops at the
 * next bar and comes back through its ordinary finish path: a real
 * result over a shorter window, labelled as cancelled. Nothing here
 * tears the panel down - the run reports its own ending, exactly as a
 * completed one does.
 */
async function cancelBacktest() {
  const bt = S.backtest || S.snap?.backtest || {};
  if (!S._btBusy && !bt.running) return false;
  if (S._btCancelling) return false;
  S._btCancelling = true;
  setBacktestBusy(true, bt.progress, true);
  // Still waiting for the period to come down: there is no run in the
  // engine to call off, and asking it to cancel one would be answered
  // "nothing is running" - which used to clear the cancelling flag and
  // leave the desk waiting on a trader who had asked it to stop.
  if (S._btWaitingHistory) {
    S._btWaitingHistory = false;
    toast(I18N.t("bt.cancel_sent"));
    return true;
  }
  try {
    const r = await API.post("/api/backtest/cancel", {});
    if (!r || r.ok === false) {
      S._btCancelling = false;
      setBacktestBusy(Boolean(bt.running || S._btBusy), bt.progress);
      toast(errText(r));
      return false;
    }
    toast(I18N.t("bt.cancel_sent"));
    return true;
  } catch {
    S._btCancelling = false;
    setBacktestBusy(true, bt.progress);
    toast(I18N.t("errors.generic"));
    return false;
  }
}

if (typeof window !== "undefined") window.cancelBacktest = cancelBacktest;

/**
 * Follow a running backtest even if the socket drops.
 *
 * The result arrives over the socket, which is the fast path and the one
 * that carries progress. This is the slow one: it asks the engine for the
 * run's state every few seconds, so a reconnect in the middle of a replay
 * cannot leave the page spinning forever.
 */
function watchBacktest() {
  if (S._btPoll) clearInterval(S._btPoll);
  let misses = 0;
  S._btPoll = setInterval(async () => {
    if (!S._btBusy) { clearInterval(S._btPoll); S._btPoll = null; return; }
    let r = null;
    try {
      r = await API.get("/api/backtest");
    } catch {
      r = null;
    }
    const d = r && r.data ? r.data : null;
    if (!d) {
      misses += 1;
      if (misses >= 10) {        // ~50s with no answer at all
        clearInterval(S._btPoll); S._btPoll = null;
        S._btBusy = false;
        setBacktestBusy(false);
      }
      return;
    }
    misses = 0;
    S.backtest = d;
    if (S.snap) S.snap.backtest = d;
    if (d.running) {
      setBacktestBusy(true, d.progress, Boolean(d.cancelling));
      // Keep the live panel moving on the fallback path too, so a dropped
      // socket costs refresh rate and not the live view itself.
      if (S.view === "backtest") paintBacktestResults(d);
      return;
    }
    clearInterval(S._btPoll); S._btPoll = null;
    S._btBusy = false;
    S._btCancelling = false;
    setBacktestBusy(false);
    paintBacktestResults(d, { reveal: true });
    if (d.ok) toast(I18N.t(d.cancelled ? "bt.cancelled_toast" : "history.backtest_done"));
    headerState();
  }, 5000);
}
/**
 * Finished trades only.
 *
 * Entry rows used to be listed too, so a trade appeared the moment it
 * opened. What appeared was a row with no close time, no close price,
 * no profit, no swap, no commission and no net - nine of the
 * seventeen columns empty - sorted in among the finished trades as
 * though it were one of them. It cannot be read, it cannot be checked
 * against the broker's statement, and it looks like a bug.
 *
 * The engine answers with closed rows now; this is the second gate,
 * for a desk talking to an engine that has not been updated yet, and
 * for the legacy rows that carry no kind at all.
 */
function historyRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => {
    const kind = String(row.kind || row.entry || "").toLowerCase();
    if (kind === "in" || kind === "entry") return false;
    if (kind === "out" || kind === "inout" || kind === "close") return true;
    /* No kind: rows written by older builds. The engine's rule for
       those is "it moved money" (store._is_close_row), and this is the
       same rule, widened to swap and commission so it can never be
       STRICTER than the engine's - the engine filters first, so a row
       that reaches here has already been judged finished once, and a
       second, tighter opinion would delete it from the table while
       leaving it in the ledger. The backend export runs the identical
       rule (excel.isFinishedTrade): two definitions of a finished
       trade would mean the table and the spreadsheet disagreeing about
       which rows exist. */
    return [row.profit, row.net, row.swap, row.commission]
      .some((v) => v !== null && v !== undefined && v !== "" && Number(v) !== 0);
  });
}

/**
 * Present a history row the way MetaTrader's own statement does.
 *
 * The columns are deliberately the terminal's columns, in the terminal's
 * order: open time, position, symbol, type, volume, open price, S/L, T/P,
 * close time, close price, commission, swap, profit. A trader checking the
 * desk against MT5 should be reading two copies of the same table, not
 * translating between two layouts and two conventions.
 *
 * Swap and commission are their own columns rather than one "fees", because
 * that is how the terminal reports them and because a single lumped figure
 * cannot be checked against anything. Net is the one column MT5 does not
 * have, and it is the one that explains the balance: MT5's Profit is gross,
 * and the account moves by profit + swap + commission.
 */
function historyRowView(row) {
  const num = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);
  const profit = num(row.profit);
  const swap = num(row.swap);
  const comm = num(row.commission);
  const net = row.net !== undefined && row.net !== null ? num(row.net) : profit + swap + comm;
  const isClose = String(row.kind || row.entry || "").toLowerCase().match(/close|out/);
  return {
    ...row,
    // Both ends of the position, as the terminal lists them.
    ts_open: row.time_open || row.ts_open || "",
    price_close: isClose ? row.price : "",
    price_open: row.price_open || "",
    profit: isClose ? profit : "",
    swap: isClose && swap ? Number(swap.toFixed(2)) : "",
    commission: isClose && comm ? Number(comm.toFixed(2)) : "",
    net: isClose ? Number(net.toFixed(2)) : "",
    // A close recorded from the last floating price rather than from an MT5
    // deal is marked, instead of being presented as fact.
    source: row.source === "estimate" ? "≈" : "",
  };
}

/* Which of the eight charts the history page is showing. Kept across
   reloads because a trader who works from the drawdown view wants the
   drawdown view, not the equity curve, every time they open the page. */
function pnlModes() {
  /* Read through the global rather than caching it at load time: app.js is
     evaluated by several harnesses that do not load every script the page
     does, and a missing analytics module should cost the history page its
     chart, not take the whole desk down with a ReferenceError. */
  const mod = typeof PNL !== "undefined" ? PNL : null;
  return mod ? mod.modes() : [];
}
function pnlMode() {
  const ids = new Set(pnlModes().map((m) => m.id));
  try {
    const saved = localStorage.getItem("aurion.history.pnl.mode");
    if (saved && ids.has(saved)) return saved;
  } catch (_) { /* private mode */ }
  return "equity";
}

/**
 * Draw the chart at the size the card actually gives it.
 *
 * Measured rather than scaled: an SVG stretched by a viewBox stretches its
 * labels with it, so the same markup reads as 6px type on a phone and 20px
 * on a desktop. Reading clientWidth and drawing at that size keeps the axis
 * legible on both. The fallback matters for jsdom, where every element
 * measures zero.
 */
function paintPnl() {
  const host = $("h-pnl");
  if (!host || !S._pnl || typeof PNL === "undefined") return;
  const w = Math.max(260, host.clientWidth || 640);
  const h = w < 420 ? 200 : w < 700 ? 230 : 260;
  host.innerHTML = PNL.render(pnlMode(), S._pnl, w, h);
  const stats = $("h-pnl-stats");
  if (stats) stats.innerHTML = PNL.summary(S._pnl.stats);
}

function bindPnl() {
  const seg = $("h-pnl-mode");
  if (!seg || seg.dataset.bound === "1") return;
  seg.dataset.bound = "1";
  seg.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-mode]");
    if (!btn) return;
    try { localStorage.setItem("aurion.history.pnl.mode", btn.dataset.mode); } catch (_) { /* private mode */ }
    for (const b of seg.querySelectorAll("button[data-mode]")) {
      const on = b === btn;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    }
    paintPnl();
  });

  /* The card is wider on a rotated phone and narrower when the sidebar
     opens, and a chart drawn at pixel sizes has to be told. */
  if (!S._pnlResize && typeof ResizeObserver === "function") {
    const host = $("h-pnl");
    if (host) {
      S._pnlResize = new ResizeObserver(() => {
        clearTimeout(S._pnlResizeT);
        S._pnlResizeT = setTimeout(() => { if (S.view === "history") paintPnl(); }, 120);
      });
      S._pnlResize.observe(host);
    }
  }
}

async function loadHistory() {
  const box = $("h-body");
  if (!box) return;
  /* The ledger we already have goes up first.
   *
   * The curve and the table were drawn only after /api/history came
   * back, so every visit to this page started with an empty card for
   * as long as the request took - and on a desk with four hundred
   * deals that is long enough to look broken. The series is held in
   * S._pnl and the rows in S._histRows, both from the last visit, so
   * the page can show the right picture immediately and let the
   * request replace it. */
  if (S._histRows && S._histRows.length) {
    box.innerHTML = S._histRows;
  }
  if (S._pnl && typeof PNL !== "undefined") {
    paintPnl();
    bindPnl();
  }
  const r = await API.get("/api/history?limit=400");
  const raw = historyRows(r.data || []);
  /* The charts read the ledger the engine sent, not the view model: the
     table formatting blanks profit on entry rows and rounds the rest for
     display, neither of which should reach a sum. */
  if (typeof PNL !== "undefined") {
    S._pnl = PNL.series(raw);
    paintPnl();
    bindPnl();
  }
  const rows = raw.map(historyRowView);
  if (!rows.length) {
    S._histRows = "";
    box.innerHTML = emptyMini(I18N.t("status.no_history"));
    return;
  }
  S._histRows = table(rows, ["ts_open","ts","ticket","symbol","side","volume",
                             "price_open","price_close","sl","tp",
                             "commission","swap","profit","net","source","strategy","comment"]);
  box.innerHTML = S._histRows;
}

async function hardRefresh() {
  if (S._hardRefreshing) return;
  S._hardRefreshing = true;
  const btn = $("btn-refresh");
  if (btn) btn.disabled = true;
  let veil = $("desk-reload");
  if (!veil) {
    veil = document.createElement("div");
    veil.id = "desk-reload";
    veil.className = "desk-reload";
    document.body.appendChild(veil);
  }
  veil.innerHTML = "<span>" + I18N.t("common.refresh") + "…</span>";
  veil.classList.remove("hidden");
  try {
    S.mountedView = null; S.mountedKey = null;
    await refresh(false);
    if (S.view === "markets" && S.symbol) await pickMarket(S.symbol, S.timeframe);
    if (S.view === "charts") {
      const a = await API.get("/api/agents");
      if (a && a.ok && S.snap) {
        S.snap.agents = a.data || [];
        S._agentCache = S.snap.agents;
      }
    }
    if (S.view === "history") await loadHistory();
    show(S.view, { animate: true, closeMenu: false });
  } finally {
    S._hardRefreshing = false;
    if (btn) btn.disabled = false;
    veil.classList.add("hidden");
  }
}
/* ===========================================================================
   Open positions
   ===========================================================================
   There used to be a per-symbol strip between each chart card's toolbar
   and its canvas, listing what was open on that instrument.

   It is gone. A card on the Charts page is a thumbnail of a chart - it
   answers "what is attached and is it alive", and the eye goes down the
   grid comparing them. A list of trades inside each one made every card
   a different height, so the grid stopped being a grid; and because the
   list could not be allowed to grow, it became a 168px box that scrolled
   inside a card that was itself in a scrolling page. Two scrollers one
   inside the other, on a touch screen, over the thing you were trying to
   read.

   Nothing was lost. The whole book is on the Command Centre, on the
   Markets page and on the Execution page, in one shape, with Flatten all
   on each; the per-symbol view of it is the chart desk's own dock, which
   is beside the chart that trade is actually on.
*/
/** Every open position, whatever instrument it is on. */
function allPositions() {
  return (S.snap?.positions || []).filter(Boolean);
}

/* One header for the three "open positions" cards, so the flatten
   control cannot end up on two of them and not the third.

   Closing a book one row at a time is the thing a trader is least
   able to do calmly: the rows are the ones moving, and the one you
   want is the one that just scrolled. This is the same action, the
   same confirmation and the same /api/flatten endpoint as the
   header's emergency button and the chart dock's - one way to go
   flat, so there is no question of which control does what.

   It renders disabled and is armed by paintPositions(), which is the
   one place that already knows whether anything is open. A
   destructive button that is live over an empty book can only do
   nothing or do something surprising. */
function posCardHead(title) {
  return `<header class="pos-head">
    <h3>${esc(title)}</h3>
    <button type="button" class="pos-flat" data-flatten disabled
            title="${esc(I18N.t("exec.close_all"))}">${esc(I18N.t("exec.close_all"))}</button>
  </header>`;
}

/* One list builder, used by the positions dock on the EA chart and by
   the strip on each chart card.

   There used to be two renderers: the dock's aligned rows, and a
   horizontal ribbon of chips on the cards. The same trade was drawn
   two different ways, the chips had no columns so nothing lined up
   with anything, and the ribbon scrolled sideways - which hides
   positions behind a gesture nobody thinks to try. One builder means
   the trader learns the shape once, and the two can never drift the
   way the old pair did. */
/**
 * `focus` - the symbol whose chart this list is sitting on, or "".
 *
 * The list itself is the whole book either way. What focus changes is
 * only which rows are marked as being drawn on the chart in front of
 * you: a EURUSD position has no line on a gold chart, because 1.10 is
 * not a price that exists on that scale, and a row that looks
 * identical to the one with a line would be a quiet lie about what is
 * on screen. Every other caller passes nothing and gets what it always
 * got.
 */
function positionsListHtml(pos, ord, focus) {
  pos = pos || [];
  ord = ord || [];
  const here = String(focus || "").trim();
  const away = (r) => (here && String((r && r.symbol) || "") !== here ? " is-away" : "");

  /* One cell builder for both lists, so the two can never drift apart
     the way the old pair of templates did. The row is a grid whose
     columns are declared once on the list, which is what lets the
     figures line up down the column - the old row sized every cell to
     its own content, so nothing was comparable to the row above it. */
  const cell = (cls, inner, label) =>
    `<span class="tvp-c ${cls}"${label ? ` data-l="${esc(label)}"` : ""}>${inner}</span>`;

  const money = (v) => {
    const x = Number(v);
    if (!Number.isFinite(x)) return "—";
    return (x > 0 ? "+" : "") + fmt(x, 2);
  };

  const row = (r) => {
    const dir = String(r.type || "").toLowerCase().includes("sell") ? "sell" : "buy";
    const pl = Number(r.profit);
    const what = `${r.symbol || ""} ${String(r.type || dir).toUpperCase()} ${fmt(r.volume, 2)}`.trim();
    /* data-ticket so a repaint can find this row and rewrite the two
       figures that move, instead of throwing the list away on every
       tick - which would take the close buttons' handlers, any open
       confirmation and the scroll position with it.

       The strategy is the one column the wider tables carried that
       these cells have no room for. It is on the row as a title
       rather than dropped: knowing which robot opened a trade is the
       difference between reading your book and watching numbers. */
    const by = typeof strategyLabel === "function" ? strategyLabel(r.strategy) : (r.strategy || "");
    /* data-sym so a tap on the row can take the chart to the trade.
       On a list that now spans every symbol, "see it" and "close it"
       are different things and both have to be reachable. */
    return `<div class="tvp-row is-${dir}${away(r)}" data-ticket="${esc(String(r.ticket || ""))}"
         data-sym="${esc(String(r.symbol || ""))}"${by ? ` title="${esc(by)}"` : ""}>
      ${cell("tvp-sym", esc(String(r.symbol || "")), I18N.t("table.symbol"))}
      ${cell("tvp-dir", `<b>${esc(String(r.type || dir).toUpperCase())}</b>`, I18N.t("table.type"))}
      ${cell("tvp-vol mono", fmt(r.volume, 2), I18N.t("table.volume"))}
      ${cell("tvp-at mono", price(r.price_open, r.symbol), I18N.t("table.price_open"))}
      ${cell("tvp-sl mono", r.sl ? price(r.sl, r.symbol) : "—", I18N.t("table.sl"))}
      ${cell("tvp-tp mono", r.tp ? price(r.tp, r.symbol) : "—", I18N.t("table.tp"))}
      ${cell("tvp-pl mono " + clsPnl(pl), money(pl), I18N.t("table.profit"))}
      <span class="tvp-c tvp-act"><button type="button" class="tv-pos-x" data-close="${esc(String(r.ticket))}"
              data-close-what="${esc(what)}"
              title="${esc(I18N.t("exec.close"))} ${esc(what)}"
              aria-label="${esc(I18N.t("exec.close"))} ${esc(what)}">${icon("close")}</button></span>
    </div>`;
  };

  /* A planted entry that has not filled yet is not a position, and
     showing it as one would overstate the exposure. It is marked as
     waiting and carries a cancel, not a close. */
  const restRow = (r) => `<div class="tvp-row is-resting${away(r)}" data-sym="${esc(String(r.symbol || ""))}">
      ${cell("tvp-sym", esc(String(r.symbol || "")), I18N.t("table.symbol"))}
      ${cell("tvp-dir", `<b>${esc(String(r.type || "").replace(/_/g, " ").toUpperCase())}</b>`, I18N.t("table.type"))}
      ${cell("tvp-vol mono", fmt(r.volume, 2), I18N.t("table.volume"))}
      ${cell("tvp-at mono", price(r.price, r.symbol), I18N.t("table.price_open"))}
      ${cell("tvp-sl mono", r.sl ? price(r.sl, r.symbol) : "—", I18N.t("table.sl"))}
      ${cell("tvp-tp mono", r.tp ? price(r.tp, r.symbol) : "—", I18N.t("table.tp"))}
      ${cell("tvp-pl tvp-wait", esc(I18N.t("chart.order_waiting")), I18N.t("table.profit"))}
      <span class="tvp-c tvp-act"><button type="button" class="tv-pos-x" data-cancel="${esc(String(r.ticket))}"
              title="${esc(I18N.t("chart.order_cancel"))}"
              aria-label="${esc(I18N.t("chart.order_cancel"))}">${icon("close")}</button></span>
    </div>`;

  /* Column names, once at the top, instead of the per-cell prefixes the
     old row carried on every line. The header is hidden where the list
     folds into stacked cards, which is where the per-cell labels come
     back via data-l. */
  const head = `<div class="tvp-row tvp-head" aria-hidden="true">
      <span class="tvp-c tvp-sym">${esc(I18N.t("table.symbol"))}</span>
      <span class="tvp-c tvp-dir">${esc(I18N.t("table.type"))}</span>
      <span class="tvp-c tvp-vol">${esc(I18N.t("table.volume"))}</span>
      <span class="tvp-c tvp-at">${esc(I18N.t("table.price_open"))}</span>
      <span class="tvp-c tvp-sl">${esc(I18N.t("table.sl"))}</span>
      <span class="tvp-c tvp-tp">${esc(I18N.t("table.tp"))}</span>
      <span class="tvp-c tvp-pl">${esc(I18N.t("table.profit"))}</span>
      <span class="tvp-c tvp-act"></span>
    </div>`;

  /* The symbol on the chart first, the rest after it, each group in
     the order the broker sent them. Sorting by symbol name instead
     would reshuffle the book every time the chart changed, and a list
     that rearranges itself while you read it is harder to use than one
     that never moves. */
  const mine = here ? (r) => String((r && r.symbol) || "") === here : () => true;
  const order = (rows) => (here ? [...rows.filter(mine), ...rows.filter((r) => !mine(r))] : rows);

  return `<div class="tvp-list">${head}${order(ord).map(restRow).join("")}${order(pos).map(row).join("")}</div>`;
}

/**
 * Tell a chart how many decimals this instrument's prices want.
 *
 * The chart can work it out from the prices it is drawing and does
 * when nothing tells it otherwise, but the desk has the broker's own
 * digit count out of the snapshot and that is the better answer - it
 * knows USDJPY is quoted to three where the price alone only says
 * "over a hundred, so two".
 *
 * Passed through on every levels pass rather than only on a symbol
 * change: the specs arrive with the snapshot, which can be several
 * seconds after the chart was first drawn.
 */
function syncChartPrecision(chart, symbol) {
  if (!chart || typeof chart.setPriceDp !== "function") return;
  const spec = specFor(symbol);
  const d = spec && Number(spec.digits);
  /* null, not a number, when the broker has said nothing: that puts
     the chart back on reading its own prices instead of leaving it on
     whatever the last instrument needed. */
  chart.setPriceDp(Number.isFinite(d) && d > 0 ? d : null);
}

function applyChartLevels(force) {
  if (!force) {
    if (S._lvlTimer) return;
    S._lvlTimer = setTimeout(() => { S._lvlTimer = null; applyChartLevels(true); }, 140);
    return;
  }
  const symbol = (S.chartFocus && S.chartFocus.symbol) || S.symbol || "";

  /* The whole book, and the part of it that belongs on this chart.
     They are two different questions and were answered as one.

     A LINE is only meaningful on the chart it was priced against: a
     EURUSD stop at 1.09500 drawn on gold would sit somewhere around
     the 2400 axis or nowhere at all. So setLevels and setOrders still
     get this symbol and nothing else.

     The PANEL is the opposite case. It was filtered the same way, so
     switching the chart to gold made a EURUSD position disappear from
     the desk entirely - open, costing money, with no row and no close
     button anywhere on the page the trader was looking at. Asked for
     directly: positions must be shown generally, so they can be
     controlled. The dock now lists the whole account, this chart's
     symbol first, and the rows for other symbols say so.

     The flatten button under that list already closed the whole
     account rather than this symbol; it now stands over a list that
     actually shows what it would close. */
  syncChartPrecision(S.chart, symbol);
  const onChart = (rows) => (rows || []).filter((r) => r && (!symbol || r.symbol === symbol));
  const allPos = (S.snap?.positions || []).filter(Boolean);
  // Resting orders: the entry points the robot has planted and that have
  // not filled yet. The chart only ever drew open positions, so a robot
  // that had made its decision and was waiting at a price looked exactly
  // like a robot doing nothing.
  const allOrd = (S.snap?.orders || []).filter(Boolean);
  const pos = onChart(allPos);
  const ord = onChart(allOrd);
  if (S.chart && typeof S.chart.setLevels === "function") S.chart.setLevels(pos);
  if (S.chart && typeof S.chart.setOrders === "function") S.chart.setOrders(ord);
  syncChartPending();
  /* The on-chart positions panel, unconditionally.

     This call used to be the last line of a run of floating position
     chips: it was reached only if #chart-levels existed, only if its
     signature had changed, and only if something was open. The chips
     lived in a "Trade" tab in the side panel that the desk only built
     when it had been opened on a ticket, which left two holes: on
     every other route into the desk the panel that is actually on the
     chart was never repainted from here at all, and closing the last
     trade returned at the "nothing open" line before the panel was
     ever told the book had emptied.

     The chips are gone. The panel is the thing that draws open trades
     on this desk, so it is called whenever the levels move, which is
     what the rest of this function exists to notice. */
  paintChartPositions(allPos, allOrd, symbol);
}

/* Collapsed state of the on-chart panel, remembered across views. */

/**
 * The open trades, drawn on the EA chart itself.
 *
 * What was there before was a row of chips inside the dock's Trade
 * pane. The dock is shut by default on a phone, so a trader with money
 * in the market could look straight at the chart and see nothing but
 * the lines -- and the chips never showed the one number that is
 * actually moving, the running profit.
 *
 * This panel sits in the corner of the chart, always visible, and
 * collapses to a single summary pill so it can be got out of the way
 * without being lost. It is anchored opposite the zoom controls so it
 * covers neither them nor the newest candles.
 */
function paintChartPositions(pos, ord, focus) {
  /* One list now, not two.

     The side panel used to carry a copy of this; it has been removed,
     because at phone width that panel is a 300px overlay on a 390px
     screen and reading the book in it meant hiding the chart the book
     belongs to. The dock across the bottom resizes the chart instead
     of covering it, so it is the only place positions are drawn. */
  const bottom = $("tv-posdock-body");
  if (!bottom) return;
  pos = pos || [];
  ord = ord || [];

  const n = pos.length + ord.length;

  /* Two counters: the chip on the toolbar button, which is the only
     sign there is anything open while the dock is shut, and the count
     in the dock's own header.

     The chip is capped. It is a 17px circle on the corner of a 30px
     button and the exact number is in the dock a tap away; what the
     corner has to answer is "is there anything open", and "12"
     rendered in that space answered it less clearly than "9+". */
  const chip = $("tv-pos-toggle-n");
  if (chip) {
    chip.textContent = n ? (n > 9 ? "9+" : String(n)) : "";
    chip.hidden = n === 0;
  }
  const dockN = $("tv-posdock-n");
  if (dockN) dockN.textContent = n ? String(n) : "";

  /* Flatten, from the panel that shows what would be flattened.

     Bound here rather than in the desk's own bind() because this is
     the one place that already knows whether anything is open, and a
     destructive button that is live while the book is empty is a
     button that can only do nothing or something surprising. Only
     positions arm it: a resting order has not filled, so flattening
     is not what cancels it. */
  const flat = $("tv-posdock-flat");
  if (flat) {
    flat.disabled = pos.length === 0;
    if (flat.dataset.bound !== "1") {
      flat.dataset.bound = "1";
      flat.onclick = async () => {
        if (flat.disabled) return;
        flat.disabled = true;
        try { await flattenAll("chart"); } finally { flat.disabled = pos.length === 0; }
      };
    }
  }

  /* And the button says the count out loud, because a screen reader
     announcing "Open positions 9+" is no use to anyone.

     The name is taken from the button's own title rather than looked
     up again here. The markup builds that title with a fallback for a
     key that may not be in the pack; I18N.t() has no fallback and
     hands back the key itself, so rebuilding the label from scratch
     made a screen reader read out "chart.positions_dock (3)". It is
     cached on first use because the title is the base label and the
     aria-label is the one that gets the count appended. */
  const toggle = $("tv-pos-toggle");
  if (toggle) {
    if (!toggle.dataset.name) toggle.dataset.name = toggle.title || toggle.getAttribute("aria-label") || "";
    const base = toggle.dataset.name;
    toggle.setAttribute("aria-label", n ? `${base} (${n})` : base);
  }

  /* The floating total. Resting orders have no profit yet and are left
     out of it rather than counted as zero. */
  const sumEl = $("tv-posdock-sum");
  if (sumEl) {
    const live = pos.map((r) => Number(r.profit)).filter(Number.isFinite);
    if (live.length) {
      const t = live.reduce((x, y) => x + y, 0);
      sumEl.textContent = (t > 0 ? "+" : "") + fmt(t, 2);
      sumEl.className = "tv-posdock-sum mono " + clsPnl(t);
    } else {
      sumEl.textContent = "";
      sumEl.className = "tv-posdock-sum mono";
    }
  }

  if (!n) {
    bottom.innerHTML = `<p class="tvd-empty">${esc(I18N.t("status.no_positions"))}</p>`;
    bottom.dataset.sig = "";
    return;
  }

  /* The focused symbol is part of the signature. Without it, switching
     the chart from gold to EURUSD left the list untouched - same
     tickets, same numbers - so the ordering and the "not on this
     chart" markers would still be describing the chart before last. */
  const sig = String(focus || "") + "@"
    + pos.map((r) => `${r.ticket}:${r.sl}:${r.tp}:${r.profit}:${r.volume}`).join("|")
    + "#" + ord.map((r) => `${r.ticket}:${r.price}:${r.sl}:${r.tp}`).join("|");

  const html = positionsListHtml(pos, ord, focus);

  if (bottom.dataset.sig !== sig) {
    bottom.dataset.sig = sig;
    bottom.innerHTML = html;
    bindCloseButtons(bottom);
    bindCancelButtons(bottom);
    bindRowJump(bottom);
  }
}

/**
 * Tap a row for another symbol and the chart goes there.
 *
 * The dock lists the whole account now, so for the first time it can
 * show a trade that has no line on the chart under it. "Close it" was
 * already reachable - the button on the row - but "look at it" was
 * not, and on a list spanning several symbols those are different
 * things: a stop is dragged on the chart, not in a table.
 *
 * Only rows marked as being elsewhere are clickable. A row for the
 * symbol already on screen would navigate to where you are, which
 * reads as a dead tap, and the close button inside it must keep its
 * own click.
 */
function bindRowJump(root) {
  (root || document).querySelectorAll(".tvp-row.is-away[data-sym]").forEach((row) => {
    if (row.dataset.jump === "1") return;
    row.dataset.jump = "1";
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    const sym = row.dataset.sym || "";
    const go = (e) => {
      /* The close and cancel buttons live inside this row. Without
         this, closing a trade would also navigate the chart away
         from the one place showing the confirmation. */
      if (e && e.target && e.target.closest("button")) return;
      if (!sym) return;
      openChartDesk(sym, (S.chartFocus && S.chartFocus.timeframe) || S.timeframe || "M15");
    };
    row.onclick = go;
    row.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(e); }
    };
  });
}

/** Cancel a resting order the robot planted but that has not filled. */
function bindCancelButtons(root) {
  (root || document).querySelectorAll("[data-cancel]").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const r = await API.post("/api/order", { action: "cancel", ticket: +btn.dataset.cancel });
      if (!r || !r.ok) { btn.disabled = false; toast(errText(r)); return; }
      toast(I18N.t("chart.order_cancelled"));
      await refresh(false);
    };
  });
}
/**
 * A stop or a target was dragged to a new price on the chart.
 *
 * The chart reports the intent and stops there; sending the order is the
 * desk's job, so this takes the same route as every other change to a
 * live position - it asks first, it names the old price and the new one,
 * and it refuses outright the two moves that would be an immediate loss
 * rather than a plan.
 *
 * The chart has already snapped the line back. It stays back until the
 * broker confirms, because drawing it at the new price before the fill
 * would be showing a state that does not exist yet.
 */
async function onChartLevelMove(d) {
  if (!d || !d.ticket) return;
  const isSl = d.kind === "sl";
  const price = Number(d.price);
  const pos = (S.snap?.positions || []).find((p) => Number(p.ticket) === Number(d.ticket));
  if (!pos) { toast(I18N.t("chart.lvl_gone")); return; }

  /* A buy's stop below the price and its target above; a sell's the
     other way. Dragged to the wrong side the broker rejects it anyway,
     and a rejection three seconds later is a worse answer than one now. */
  const buy = String(pos.type || "").toLowerCase().includes("buy");
  const ref = Number(pos.price_current || pos.price_open || 0);
  if (ref > 0) {
    const wrong = isSl ? (buy ? price >= ref : price <= ref)
                       : (buy ? price <= ref : price >= ref);
    if (wrong) { toast(I18N.t(isSl ? "chart.lvl_sl_side" : "chart.lvl_tp_side")); return; }
  }

  /* The confirmation says the same number the chart and the dock say.
     It used to print the broker's raw five, so a drag the trader had
     watched land on 1.0865 asked them to confirm 1.08650 - and on an
     instrument where the desk shows two decimals, a price with three
     digits it has never displayed. */
  const digits = priceDp(pos.symbol || d.symbol, price);
  const shown = price.toFixed(digits);
  const ok = await askConfirm({
    title: I18N.t(isSl ? "chart.lvl_move_sl" : "chart.lvl_move_tp"),
    body: I18N.t("chart.lvl_confirm", {
      symbol: pos.symbol || d.symbol || "",
      from: d.from ? Number(d.from).toFixed(digits) : "—",
      to: shown,
    }),
    ok: I18N.t("common.apply"),
    cancel: I18N.t("common.cancel"),
  });
  if (!ok) return;

  const body = {
    action: "modify",
    ticket: Number(d.ticket),
    symbol: pos.symbol || d.symbol || "",
    sl: isSl ? Number(shown) : Number(pos.sl || 0),
    tp: isSl ? Number(pos.tp || 0) : Number(shown),
  };
  const r = await API.post("/api/order", body);
  if (!r || !r.ok) { toast(errText(r)); return; }
  toast(I18N.t("chart.lvl_moved"));
  await refresh(false);
}

/* ── more than one symbol at a time ────────────────────────────────
 *
 * Asked for plainly: "it has to be able to show several symbols
 * without anything being disrupted."
 *
 * The desk held exactly ONE series - S.candles, with S.candlesKey
 * naming which - so every symbol switch threw the previous symbol's
 * bars away. Going back to it meant another round trip, another wait
 * behind the loading veil, and another chance for the expert and the
 * engine to disagree about what had been asked for. Watching two
 * markets was a sequence of downloads, not two markets.
 *
 * S.series is the fix and it is deliberately a layer UNDERNEATH the
 * old state rather than a replacement for it: S.candles and
 * S.candlesKey keep meaning exactly what they meant - the series on
 * screen - so nothing that reads them has to change or can break.
 * All that is new is that the bars survive being switched away from.
 *
 * Bounded, because a trader flicking through a watchlist would
 * otherwise accumulate every series they ever looked at: the least
 * recently touched is dropped, and the one on screen is never
 * dropped whatever its age.
 */
const SERIES_CACHE_MAX = 8;

function seriesKey(symbol, timeframe) {
  const s = String(symbol || "").trim();
  const t = String(timeframe || "").trim();
  return s && t ? s + "|" + t : "";
}

/** Keep these bars for this series, and mark it as just used. */
function rememberSeries(symbol, timeframe, bars) {
  const key = seriesKey(symbol, timeframe);
  if (!key || !Array.isArray(bars)) return;
  S.series = S.series || {};
  S.series[key] = { bars, at: Date.now() };
  const keys = Object.keys(S.series);
  if (keys.length <= SERIES_CACHE_MAX) return;
  // Oldest first, but never the one being drawn right now.
  keys
    .filter((k) => k !== S.candlesKey && k !== key)
    .sort((a, b) => (S.series[a].at || 0) - (S.series[b].at || 0))
    .slice(0, keys.length - SERIES_CACHE_MAX)
    .forEach((k) => { delete S.series[k]; });
}

/** Forget every cached series. For a reconnect, where all of it is suspect. */
function forgetSeries() { S.series = {}; }

/**
 * Point the desk at a series, and never show another one's bars.
 *
 * Reported as "one small candle is at the right price and all the
 * others sit a thousand higher". The desk holds one series of bars
 * and a separate note of which symbol it is looking at, and for the
 * moments between those two changing they disagree. Attaching the
 * expert is one of those moments: adoptEaNow() moves the desk onto
 * the expert's symbol, and the previous symbol's candles were still
 * in S.candles - drawn, and treated as the place to put the new
 * symbol's incoming bars.
 *
 * Bars that belong to something else are not "stale data to be
 * refreshed shortly", they are wrong, and a chart of the wrong
 * instrument is worse than no chart: the whole point of a price
 * chart is that the prices on it are this market's. So they go, and
 * what the trader sees in the gap is the loading state - which is
 * also what was asked for: never show a chart until its own candles
 * are there.
 *
 * Returns the bars now held, which is either this series' own or none.
 */
function barsSaySeries(bars, symbol) {
  /* Do these bars agree they are this symbol's?

     The desk used to stamp whatever arrived with the name it had
     ASKED for. That is the hole the wrong-price candles came
     through: the engine answered a request for one symbol with
     another symbol's rows, the desk labelled them with the
     requested name, and from then on every guard downstream was
     comparing a label the data had never earned.

     A bar carries the symbol it was cut from, so the claim can be
     checked instead of assumed. Only the ends are read - a slab
     that drifted mid-stream is the case worth catching, and
     walking 259 200 rows on every merge is not free.

     Bars with no symbol field at all pass: older engines and the
     backtester send bare OHLC, and refusing those would empty
     every chart rather than fix one. */
  const list = Array.isArray(bars) ? bars : [];
  if (!list.length || !symbol) return true;
  const mine = String(symbol).toUpperCase();
  for (const b of [list[0], list[list.length - 1]]) {
    const sym = String((b && b.symbol) || "").toUpperCase();
    if (sym && sym !== mine) return false;
  }
  return true;
}

function focusSeries(symbol, timeframe) {
  S.symbol = symbol;
  S.timeframe = timeframe;
  const want = seriesKey(symbol, timeframe);
  const warm = cachedCandlesFor(symbol, timeframe);
  if (warm) {
    S.candles = warm;
    S.candlesKey = want;
  } else if (S.candlesKey !== want) {
    S.candles = [];
    S.candlesKey = "";
  }
  if (S.chart) S.chart.setBars(S.candles || []);
  paintChartVeils();
  return S.candles;
}

/**
 * Bars we already hold for exactly this series, or none.
 *
 * The key check is not pedantry: handing a chart of EURUSD M15 the
 * bars of XAUUSD H1 would be worse than showing nothing. What has
 * changed is only where the answer may come from - the series on
 * screen, or any other series still in the cache.
 */
function cachedCandlesFor(symbol, timeframe) {
  const want = seriesKey(symbol, timeframe);
  if (!want) return null;
  if (S.candlesKey === want && Array.isArray(S.candles) && S.candles.length) {
    return S.candles;
  }
  const held = (S.series || {})[want];
  if (held && Array.isArray(held.bars) && held.bars.length) {
    held.at = Date.now();
    return held.bars;
  }
  return null;
}

function bindChartDesk() {
  const cv = $("cv-desk");
  if (!cv || !S.chartFocus) return;
  const key = S.chartFocus.symbol + "." + S.chartFocus.timeframe;

  S.chart = new CandleChart(cv, {
    analyze: true,
    key,
    onPrice: onChartPrice,
    onPending: onChartPending,
    onLevelEdit: onChartLevelEdit,
    onLevelMove: onChartLevelMove,
    /* pan() reports every scroll, which is the moment to find out
       whether the trader has reached the end of what we hold. */
    onScroll: maybeLoadMoreHistory,
    // Text is asked for in place, over the chart, rather than with a
    // browser prompt that steals the window.
    onText: (seed, done) => {
      let pop = $("chart-text-pop");
      if (!pop) {
        pop = document.createElement("div");
        pop.id = "chart-text-pop";
        pop.className = "chart-text-pop";
        cv.parentElement.appendChild(pop);
      }
      pop.innerHTML = `<input class="ctrl" id="chart-text-in" value="${esc(seed || "")}" /><button class="btn tiny" type="button" id="chart-text-ok">OK</button>`;
      pop.hidden = false;
      const inp = $("chart-text-in");
      const go = () => { const v = String(inp?.value || "").trim(); pop.hidden = true; done(v); };
      $("chart-text-ok").onclick = go;
      if (inp) { inp.focus(); inp.onkeydown = (ev) => { if (ev.key === "Enter") go(); }; }
    },
  });
  S.chart.setTool("cursor");
  S.chart.setSignals(S.chartSignals || [], S.showSignals);
  // Arriving here from a notification: if the marks for this symbol are
  // already loaded, pin straight away rather than waiting for the next poll.
  if (S.pendingSignal && S.pendingSignal.symbol === S.chartFocus.symbol) pinPendingSignal();
  // A day pressed in the calendar: the bars for it may still be on
  // their way, so this runs again when they land (see setMarket).
  if (S.pendingMoment) goPendingMoment();
  applyChartLevels(true);
  bindChartTicket();

  if (typeof AurionChartUI !== "undefined") {
    AurionChartUI.bind(S.chart, {
      symbol: S.chartFocus.symbol,
      timeframe: S.chartFocus.timeframe,
      // The attached charts, so the workspace can offer a searchable list
      // instead of making the user go back to the grid to switch.
      symbols: liveSymbols(),
      onSymbol: (sym) => openChartDesk(sym, S.chartFocus ? S.chartFocus.timeframe : S.timeframe),
      toast,
      // Destructive actions go through the desk's own dialog rather than
      // the browser's, which the installer window styles differently.
      confirm: (question, go) => {
        askConfirm({ title: I18N.t("chart.delete_all"), body: question, danger: true })
          .then((yes) => { if (yes) go(); });
      },
      onBack: () => closeChartDesk(),
      // Strategy signals are premium and they come from the engine, so the
      // switch in the chart's settings menu is answered here rather than in
      // the interface layer.
      onSignals: async (on) => {
        if (on && !licFeat("chart_signals")) {
          toast(I18N.t("lic.err_locked"));
          show("upgrade");
          return;
        }
        S.signalsEnabled = on;
        S.showSignals = on;
        try {
          localStorage.setItem("aurion.signalsEnabled", on ? "1" : "0");
          localStorage.setItem("aurion.showSignals", on ? "1" : "0");
        } catch { /* ignore */ }
        if (!on) {
          S.chartSignals = [];
          if (S.chart) S.chart.setSignals([], false);
          // The forming layer lives under the same switch. Leaving it
          // drawn after the trader turned signals off would be the
          // switch not working.
          clearLiveSignals();
          return;
        }
        await fetchChartSignals(S.chartFocus?.symbol, S.chartFocus?.timeframe);
      },
      onTimeframe: (tf) => switchChartTimeframe(tf),
      /* Leaving replay puts the chart back on now, and the live bid
         with it - the engine suppresses the tick while a replay is
         running (see setTick) rather than remembering the last one,
         so the price line has to be re-fed from the desk's snapshot
         or the chart sits there without one until the next tick. */
      onReplayEnd: () => {
        const t = S.snap?.ticks?.[S.chartFocus?.symbol];
        if (S.chart && t) S.chart.setTick(t);
        paintHistoryEdge();
      },
    });

    /* Opened from the grid: fill the screen immediately. Consumed here so
       that a later re-mount -- switching timeframe rebuilds this whole
       workspace -- does not drag the user back into fullscreen after they
       have left it. */
    if (S.chartFocusFull) {
      S.chartFocusFull = false;
      try { AurionChartUI.setFullscreen(true); } catch (e) { /* non-fatal */ }
    }
  }

  /* Paint what we already hold, before asking for anything.
   *
   * Reported as "the charts jump when I move between pages - they
   * take ages to load and should stay where they were". They were
   * not slow to draw; they were empty until a POST /api/market and a
   * GET /api/candles for thirty days of bars had both come back,
   * every single time the page was opened - even when the desk was
   * holding those exact bars from a minute ago. So the workspace
   * appeared, then a blank rectangle, then the chart.
   *
   * The cached series goes in synchronously and the refresh below
   * runs anyway: the trader sees the chart they left, and it quietly
   * catches up. Nothing is shown that is not real - these are the
   * same bars the engine sent, only earlier. */
  const held = cachedCandlesFor(S.chartFocus.symbol, S.chartFocus.timeframe);
  /* Held bars are only worth painting if they are the whole series.
     The veil hides the canvas either way, but putting a partial
     series into the chart is what made it JUMP when the rest landed -
     the window the trader was looking at slides as bars are
     prepended. Nothing goes in until the download is finished. */
  if (held && seriesReady(S.chartFocus.symbol, S.chartFocus.timeframe, held)) {
    S.chart.setBars(held);
    // A remembered window wins over the default span: see saveView()
    // in charts.js. Without this test the restore would be undone
    // one line later, every time.
    if (typeof S.chart.showSpan === "function" && !S.pendingMoment && !S.chart.hasStoredView()) {
      S.chart.showSpan(barsForDays(S.chartFocus.timeframe, chartDays(S.chartFocus.timeframe)));
    }
    // A date asked for from the calendar can be honoured now rather
    // than after the refetch: these are bars, and that is all the
    // jump was ever waiting for.
    if (S.pendingMoment) goPendingMoment();
  }

  /* Nothing held for this series yet - which is every timeframe
     change, since the desk caches one series at a time. Say so over
     the canvas rather than leaving an empty rectangle. */
  paintChartVeils();

  (async () => {
    try {
      await pickMarket(S.chartFocus.symbol, S.chartFocus.timeframe);
      if (S.chart && seriesReady(S.chartFocus.symbol, S.chartFocus.timeframe, S.candles)) {
        S.chart.setBars(S.candles);
        /* Open on the period the trader last picked, not on the
           120-bar default: holding six months and showing a day and a
           half of it is the bug this pairs with.
           Skipped when a date was asked for from the calendar, because
           showSpan parks the window back at the live edge and that is
           the opposite of what was just requested.
           Skipped too when the chart was painted from the cache above:
           the window is already the one the trader left, and moving it
           back to the live edge here is the jump this is meant to
           stop. */
        if (typeof S.chart.showSpan === "function" && !S.pendingMoment && !held) {
          S.chart.showSpan(barsForDays(S.chartFocus.timeframe, chartDays(S.chartFocus.timeframe)));
        }
        // Now that there are bars to land on - see goPendingMoment.
        if (S.pendingMoment) goPendingMoment();
      }
      const t = S.snap?.ticks?.[S.chartFocus.symbol];
      if (S.chart && t) S.chart.setTick(t);
      applyChartLevels();
      // Bars are in, or the fetch came back empty and the veil now
      // says which of those it was.
      paintChartVeils();
      if (S.signalsEnabled && licFeat("chart_signals")) {
        await fetchChartSignals(S.chartFocus.symbol, S.chartFocus.timeframe);
      }
    } catch { /* empty workspace */ }
  })();
}

/* Changing the interval keeps the workspace: same drawings, same indicators,
   same tool - only the bars underneath are replaced. */
async function switchChartTimeframe(tf) {
  if (!S.chartFocus || S.chartFocus.timeframe === tf) return;
  S.chartFocus = { ...S.chartFocus, timeframe: tf };
  S.timeframe = tf;
  await show("charts", { animate: false, closeMenu: false, nav: false });
}

/* Minutes in one bar of each timeframe. */
const TF_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440, W1: 10080, MN1: 43200 };

/* How many bars the desk asks for.

   It used to ask for 800 whatever the timeframe, which on M15 is about
   eight days - the chart ran out of history a week back and there was
   nothing behind it. The ask is now derived from the timeframe so the
   first screen always reaches at least the promised window back.

   The ceiling used to be 3000 bars, which quietly undid the derivation
   on exactly the timeframes that needed it: a month of M1 is 43 200 bars
   and of M5 is 8640, so both clamped back to 3000 - two days of M1.
   The ceiling now matches the engine's own (aurion/util/history.py), so
   the window survives on every timeframe. The chart only ever draws the
   visible slice, so the cost of holding it is memory, not frame rate.

   HISTORY_DAYS is six months. On M1 that is 259 200 bars, which is the
   heaviest thing the desk holds; it is the reason the backtest can be
   aimed at one month, week or day from the calendar rather than always
   replaying the lot.

   Weekends are not subtracted. Over-asking costs one number in a query
   string; under-asking is the bug being fixed. */
/* Pause between one slab of signal analysis and asking for the next.
   Long enough that the engine is not the only thing the box is doing
   and the desk stays responsive between slabs, short enough that the
   chart visibly fills in rather than appearing to have stopped. */
const SIGNAL_FILL_DELAY_MS = 1200;

const HISTORY_DAYS = 180;
const HISTORY_MAX = 300000;
function barsForDays(timeframe, days) {
  const mins = TF_MINUTES[String(timeframe || "M15").toUpperCase()] || 15;
  const want = Math.ceil(((days || HISTORY_DAYS) * 24 * 60) / mins);
  return Math.max(400, Math.min(HISTORY_MAX, want));
}

/* ── how much of that window is fetched, and when ───────────────────
 *
 * HISTORY_DAYS is what the product PROMISES, not what it must download
 * before the desk is usable. Pulling all of it at boot is what made the
 * desk sit on the startup video: six months of M15 is 17 280 bars per
 * series and of M1 is 259 200, the engine asks MetaTrader for every one
 * of them, and the desk then parses the JSON - before anything is on
 * screen and whether or not a chart is even open.
 *
 * Reported as "the desk takes a long time to load since the candles
 * went to six months", with the fix named in the same sentence: fetch
 * less up front and fetch the rest when the trader asks for it.
 *
 * Three sizes, by what is actually being looked at:
 *
 *   priming    no chart on screen at all - the desk only needs enough
 *              bars to know the series exists and to draw a thumbnail.
 *   first look what a chart opens with. A month is a few hundred bars
 *              on the slower timeframes and still well under a tenth
 *              of the full window on M1.
 *   on demand  dragging. Reaching the oldest bar held fetches an older
 *              window, and keeps doing it as the trader keeps going
 *              back, until the broker has no more to give.
 *
 * The 1D/1W/1M/6M strip that used to be the "on demand" half is gone,
 * removed on request: "I only want to move by dragging on the screen".
 * It had become the only way to load more history, which is why
 * dragging now carries that job on its own - see loadMoreHistory.
 */
const CHART_PRIME_BARS = 600;

/* ── one page of history ────────────────────────────────────────────
 *
 * A page is measured in BARS, not in days, and that is the correction
 * at the heart of this. "Load a week at a time" is the right
 * instinct and a week is not one size: a week of M1 is 10 080 bars, a
 * week of D1 is five. Days are what a trader sees; bars are what the
 * engine, the wire and the browser actually pay for.
 *
 *     M1    7 days    10 080 bars
 *     M5   30 days     8 640 bars
 *     M15  90 days     8 640 bars
 *     M30 180 days     8 640 bars
 *     H1  180 days     4 320 bars
 *     H4  180 days     1 080 bars
 *     D1  180 days       400 bars
 *
 * Against the six-month M1 pull this replaces - 259 200 bars, 48 MB
 * of JSON, 3.26 seconds of engine - one page is 1.9 MB and about a
 * tenth of a second.
 *
 * This single number is now BOTH how much a chart opens with and how
 * much one drag backwards fetches, because they are the same
 * question asked twice and keeping two answers is how CHART_OPEN_DAYS
 * (thirty days, every timeframe) came to mean 43 200 bars on M1 and
 * 2 880 on M15.
 *
 * Mirrors engine/aurion/util/history.py: PAGE_BARS, page_days,
 * page_window. Both sides must agree or the desk asks for pages the
 * engine does not cut on the same boundaries.
 */
const PAGE_BARS = 10000;
const PAGE_DAY_STEPS = [1, 2, 3, 5, 7, 14, 30, 45, 60, 90, HISTORY_DAYS];

/* Days of this timeframe that fit the bar budget, rounded to a span a
   human recognises. NEAREST, not up: rounding up walks off the end of
   the ladder - M15 wants 104 days and the next step is 180 - and a
   chart would open on the whole window again. Ties go to the shorter
   page, because being wrong upward costs a slow chart and downward
   costs one more round trip. */
function pageDays(timeframe) {
  const mins = TF_MINUTES[String(timeframe || "M15").toUpperCase()] || 15;
  const want = PAGE_BARS / ((24 * 60) / mins);
  let best = PAGE_DAY_STEPS[0];
  for (const step of PAGE_DAY_STEPS) {
    if (Math.abs(step - want) < Math.abs(best - want)) best = step;
  }
  return Math.min(best, HISTORY_DAYS);
}

/* One page in bars, carrying the 400-bar floor that barsForDays
   applies - so D1, where a page is the whole window, still arrives
   with enough bars for an indicator to say anything. */
function pageWindow(timeframe) {
  return barsForDays(timeframe, pageDays(timeframe));
}

/* How much a chart opens with. Still a function because a dozen call
   sites ask "how much does a chart open with", but it now takes the
   timeframe, because thirty days was never one answer - it was seven
   different loads wearing one number. */
function chartDays(timeframe) {
  return pageDays(timeframe);
}

/**
 * More history, because the trader scrolled off the end of what we have.
 *
 * Asks for a wider window of the same series rather than a page before a
 * cursor: the engine serves the most recent N bars, so N simply grows.
 * One request at a time, and it stops asking once the answer stops
 * getting bigger - otherwise reaching the start of the broker's history
 * means asking forever.
 */
/* How long a short answer is taken as final.
 *
 * "The answer stopped growing" used to mean "the broker has no more",
 * permanently, for that series and timeframe. It is not that reliable:
 * the engine asks the expert for the window, the expert streams it a
 * few hundred bars at a time, and a request that arrives mid-stream is
 * answered with what has landed so far. Taken as the end of history
 * that single short reply stopped the desk ever asking again - which
 * is the reported "the past months are still not shown" even after the
 * engine was fixed to go and get them.
 *
 * So a short answer is now believed for half a minute. Long enough
 * that dragging at the start of a series is not a request per frame,
 * short enough that the bars which arrived in the meantime are picked
 * up the next time the trader goes looking for them. */
const HIST_RETRY_MS = 30000;

/* How big one slab of older history is.
 *
 * Dragging used to re-ask for a BIGGER NEWEST window: two months to
 * see the second month, six to see the sixth. Everything already on
 * the screen came down the wire again every time, and on M1 the last
 * of those requests is a quarter of a million bars to reveal one more
 * screenful. That is the "too much loading" this replaces.
 *
 * Now each drag fetches one slab that ENDS where the chart currently
 * begins - and the engine reads it out of AURION's own database, so
 * no download happens at all for bars that have been seen once. A
 * A slab is one PAGE - the same number of bars a chart opens with,
 * because "how much history arrives at once" has one answer whether
 * it arrives on open or on a drag. It used to be its own formula
 * (twenty days, floored at 1000, capped at 8000) which meant a chart
 * opened on one amount of history and then grew by a different one,
 * and neither was related to what either costs.
 */
function historyStep(timeframe) {
  return pageWindow(timeframe);
}

/** The oldest bar held, as the engine spells times. */
function oldestHeldTime() {
  const first = (S.candles || [])[0];
  const t = first && String(first.time || "");
  return t || "";
}

/**
 * Everything held plus everything arriving, as one series.
 *
 * Pages that have been loaded are never thrown away - asked for in
 * those words: "when I come forward again the older candles must not
 * be deleted, only hidden". Hiding is what the view already does; it
 * draws a span ending at the newest bar, so bars outside it are off
 * screen and nothing more. Deleting is what the desk used to do to
 * them, and from an unexpected direction: a `candles` broadcast
 * REPLACED the series whenever the arriving set was no shorter than
 * the one held. A trader who had paged back through three months of
 * M1 and then sat still held 30 000 bars starting in January; the
 * next unasked broadcast of the current week is 10 080 bars starting
 * on Monday, which is shorter, so that was safe - but prime a second
 * chart, or let the expert finish a deeper stream, and an arriving
 * set that is merely LONGER wiped out pages that reached further
 * back. The work of a dozen drags, gone, with no way to tell it had
 * happened except that the chart would not go back any more.
 *
 * Union, therefore, rather than a contest. Overlapping bar times
 * take the arriving value, because that is the fresher reading of
 * the same bar; everything either side is kept. Times are normalised
 * through barTime for the usual reason - the expert and the
 * MetaTrader5 package spell the same instant two ways, and an
 * un-normalised union would hold both and draw the bar twice.
 */
function mergeSeries(held, incoming) {
  const have = Array.isArray(held) ? held : [];
  const rows = Array.isArray(incoming) ? incoming : [];
  if (!have.length) return rows;
  if (!rows.length) return have;
  const by = new Map();
  for (const b of have) {
    const t = barTime(b && b.time);
    if (t) by.set(t, b);
  }
  for (const b of rows) {
    const t = barTime(b && b.time);
    if (t) by.set(t, b);
  }
  return Array.from(by.keys()).sort().map((t) => by.get(t));
}

/** Older bars in front of what is held, without duplicating the joint. */
function mergeOlder(older, have) {
  const rows = Array.isArray(older) ? older : [];
  const kept = Array.isArray(have) ? have : [];
  if (!rows.length) return kept;
  /* Normalised, for the same reason as everywhere else: an older
     slab fetched through a different path must not re-add bars the
     chart already holds under another spelling of the same time. */
  const seen = new Set(kept.map((b) => barTime(b && b.time)));
  const add = rows.filter((b) => b && !seen.has(barTime(b.time)));
  if (!add.length) return kept;
  return add.concat(kept);
}

async function loadMoreHistory(opts) {
  if (S._histBusy) return;
  const f = S.chartFocus;
  if (!f || !S.chart) return;
  const asked = Math.round(Number(opts && opts.bars) || 0);
  const have = (S.candles || []).length;
  const key = f.symbol + "." + f.timeframe;
  if (have >= HISTORY_MAX) return;
  /* An explicit ask is honoured whatever the last reply said. */
  if (!asked && S._histDone && S._histDone.key === key
      && Date.now() - S._histDone.at < HIST_RETRY_MS) return;
  /* The ordinary case: one slab older than the oldest bar on screen. */
  const before = (opts && opts.before) || oldestHeldTime();
  if (before && have) {
    return loadOlderSlab(f, before, asked || historyStep(f.timeframe), key);
  }
  if (asked && have >= asked) return;
  S._histBusy = true;
  paintHistoryEdge();
  try {
    /* Reaching the edge asks for the WHOLE promised window, not twice
       what we happen to hold.
     *
     * Doubling was meant to be gentle, and it is why the six months
     * could not be reached: a chart opens on thirty days, and every
     * further month costs another drag to the very oldest bar, another
     * round trip, and - when the reply arrives the same size because
     * MetaTrader is still downloading - a thirty-second wait before
     * the desk will even ask again. Four or five of those in a row is
     * not a gesture anybody completes, so in practice the chart
     * stopped at a month and the promise was only true on paper.
     *
     * The staged fetch exists to keep start-up quick, and this is not
     * start-up: nothing is drawn here that was not already on screen,
     * and the trader has just said what they want by dragging off the
     * end of it. One ask, the whole window, and the chart reaches back
     * six months on the first drag. */
    const want = asked
      ? Math.min(HISTORY_MAX, asked)
      : Math.min(HISTORY_MAX, Math.max(have + 1, barsForDays(f.timeframe, HISTORY_DAYS)));
    const c = await API.get(`/api/candles?symbol=${encodeURIComponent(f.symbol)}`
      + `&timeframe=${encodeURIComponent(f.timeframe)}&count=${want}`);
    noteHistoryDepth(f.symbol, f.timeframe, c && c.depth);
    const bars = (c && c.data) || [];
    if (bars.length > have && !barsSaySeries(bars, f.symbol)) {
      /* The answer is not this series'. Dropped rather than drawn:
         a chart of the wrong instrument is worse than no chart. */
      console.warn("AURION: dropped history that belongs to", (bars[0] || {}).symbol,
        "while asking for", f.symbol);
      return 0;
    }
    if (bars.length > have) {
      S.candles = bars;
      /* The key travels with the bars. It is the only record of what
         S.candles actually holds, and the live-bar merge now refuses
         to touch a series it cannot identify - so bars assigned
         without it would stop receiving their own updates. */
      S.candlesKey = seriesKey(f.symbol, f.timeframe);
      S._histDone = null;
      /* setBars keeps the span and the offset, so the view does not jump
         when older bars appear behind it. */
      S.chart.setBars(bars);
      /* The reply landing is the moment to say what is now on screen.
         The engine says the same thing over the socket when the expert
         finishes streaming, but a request answered out of the cache
         never reaches the expert at all and would otherwise end in
         silence. */
      noteHistoryProgress({
        symbol: f.symbol, timeframe: f.timeframe,
        have: bars.length, want: want, done: true, depth: c && c.depth,
      });
    } else {
      S._histDone = { key, at: Date.now() };
    }
  } catch { /* leave what we have */ } finally {
    S._histBusy = false;
    /* The reply is what turns "we have no more" into "there IS no
       more", so the edge note is decided here rather than on the
       gesture that triggered the fetch. */
    paintHistoryEdge();
  }
}

/**
 * One slab of older bars, prepended.
 *
 * The engine answers this out of the candles table, which is where
 * every downloaded bar now lives, so going back through months of
 * history asks nothing of MetaTrader and costs one indexed read. An
 * empty answer means there is genuinely nothing older on disk or in
 * the terminal - believed for half a minute, like every other short
 * reply, because the expert may still be streaming.
 */
async function loadOlderSlab(f, before, count, key) {
  S._histBusy = true;
  paintHistoryEdge();
  try {
    const c = await API.get(`/api/candles?symbol=${encodeURIComponent(f.symbol)}`
      + `&timeframe=${encodeURIComponent(f.timeframe)}`
      + `&count=${Math.max(1, Math.round(count))}`
      + `&before=${encodeURIComponent(before)}`);
    noteHistoryDepth(f.symbol, f.timeframe, c && c.depth);
    const older = (c && c.data) || [];
    if (!older.length) {
      S._histDone = { key, at: Date.now() };
      return 0;
    }
    if (!barsSaySeries(older, f.symbol)) {
      /* Older bars from another instrument would merge in BEHIND
         the view, so nothing on screen moves until the trader drags
         back - and then the whole history is somebody else's. */
      console.warn("AURION: dropped older history that belongs to", (older[0] || {}).symbol,
        "while asking for", f.symbol);
      S._histDone = { key, at: Date.now() };
      return 0;
    }
    const merged = mergeOlder(older, S.candles || []);
    const gained = merged.length - (S.candles || []).length;
    if (gained <= 0) {
      S._histDone = { key, at: Date.now() };
      return 0;
    }
    S.candles = merged;
    S.candlesKey = seriesKey(f.symbol, f.timeframe);
    S._histDone = null;
    /* setBars keeps the span and the offset, which are measured from
       the newest bar - so bars appearing BEHIND the view leave the
       view exactly where the trader left it. */
    S.chart.setBars(merged);
    noteHistoryProgress({
      symbol: f.symbol, timeframe: f.timeframe,
      have: merged.length, want: merged.length, done: true, depth: c && c.depth,
    });
    return gained;
  } catch (e) {
    return 0;
  } finally {
    S._histBusy = false;
    paintHistoryEdge();
  }
}

/* What the TERMINAL holds, as the expert last reported it.
 *
 * A chart that stops three weeks back has three possible causes and
 * they need three different answers: the broker has no more, MetaTrader
 * was never told to keep more ("Max bars in chart"), or the bars are
 * still downloading. From a short chart alone they look identical, and
 * a trader who cannot tell them apart assumes the product is broken.
 * The expert now says which, so the desk can too. */
function noteHistoryDepth(symbol, timeframe, depth) {
  if (!symbol || !timeframe || !depth || typeof depth !== "object") return;
  if (!Number(depth.available) && !depth.oldest) return;
  S.histDepth = S.histDepth || {};
  S.histDepth[String(symbol) + "." + String(timeframe)] = depth;
}
function historyDepthOf(symbol, timeframe) {
  return (S.histDepth || {})[String(symbol || "") + "." + String(timeframe || "")] || null;
}

/* The line shown when the trader drags past the oldest candle there is.
 *
 * Only ever shown at the edge, and only when the terminal itself is the
 * limit: while bars are still arriving the desk says nothing, because
 * "this is all there is" is the one thing it would be wrong about. */
function historyEdgeNote() {
  const f = S.chartFocus;
  if (!f) return "";
  const d = historyDepthOf(f.symbol, f.timeframe);
  if (!d) return "";
  const have = (S.candles || []).length;
  const held = Number(d.available) || 0;
  if (!held || have < held - 2) return "";   // still filling in
  const when = histDate(d.oldest);
  const base = I18N.t("charts.hist_edge", { n: fmt(held, 0), tf: f.timeframe, when: when || "—" });
  /* Blame the setting only where the setting can be the cause. These
     five numbers are exactly what MetaTrader's "Max bars in chart"
     offers; any other count came from the broker's archive, and
     sending a trader to change a setting that is not the problem is
     worse than saying nothing. */
  const capped = [5000, 10000, 20000, 50000, 100000].includes(held);
  return capped ? base + " " + I18N.t("charts.hist_edge_fix") : base;
}
/* A day, with its year, in the reader's own calendar. The year matters
   here and nowhere else on a chart: "back to 12 March" is useless when
   the question is whether the terminal holds six months or six years. */
function histDate(iso) {
  if (!iso) return "";
  const d = new Date(String(iso));
  if (isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString(I18N.locale(), { year: "numeric", month: "short", day: "2-digit" });
  } catch (e) {
    return String(iso).slice(0, 10);
  }
}
/* ── how the download is going, and what ended up on screen ─────────
 *
 * Asked for directly: show the state of the candles coming down from
 * MetaTrader, and when they have arrived say which period is being
 * displayed.
 *
 * Both halves answer the same question from opposite ends. Six months
 * of M15 is 17 280 candles and of M1 is 259 200; they arrive in chunks
 * over tens of seconds, and until they are all here a chart that is
 * still filling looks exactly like a chart that has given up. A number
 * that keeps moving is the difference. And once it stops, the thing
 * the trader actually wants to know is what they are now looking at -
 * which is a date range, not a bar count, because "6 ماه" was the ask.
 *
 * The engine reports progress from the expert's own chunks (the
 * hist_progress event); nothing here is a guess or a timer.
 */
const HIST_SHOWN_MS = 9000;   // how long the "now showing" line stays up

/* ── a chart with no candles yet shows that, not an empty box ───────
 *
 * Asked for twice in the same message: until the candles for a symbol
 * have finished downloading, do not show that symbol's chart - put a
 * loading state in it with the state of the download; and when the
 * timeframe is changed, show the same thing until the new timeframe
 * is actually drawn.
 *
 * Both are the same gap. The desk holds exactly one series at a time
 * (see cachedCandlesFor), so switching to M5 on a chart that was on
 * H1 leaves it with nothing to draw, and what the trader saw was an
 * empty rectangle - indistinguishable from a chart of a market with
 * no data, or from a desk that had stopped. The download can take
 * tens of seconds: six months of M5 is fifty thousand candles and
 * MetaTrader only starts building a timeframe when something asks
 * for it.
 *
 * The veil is only ever shown over a box that has nothing real in it.
 * A chart that is holding the trader's own bars is never covered,
 * even while a refresh is in flight, because hiding real candles
 * behind a spinner is the bug this is cousin to.
 */
function veilOf(box) {
  if (!box) return null;
  let el = box.querySelector(":scope > .chart-veil");
  if (!el) {
    el = document.createElement("div");
    el.className = "chart-veil";
    el.setAttribute("aria-live", "polite");
    box.appendChild(el);
  }
  return el;
}

/** What to say over a chart of `symbol`/`timeframe` that has no bars. */
function veilState(symbol, timeframe) {
  const p = historyProgressOf(symbol, timeframe);
  const fresh = p && (Date.now() - p.at) < 60000;
  if (fresh && p.want > 0 && p.have > 0 && !p.done) {
    return {
      text: I18N.t("charts.veil_getting", {
        have: fmt(p.have, 0), want: fmt(p.want, 0), tf: timeframe,
      }),
      pct: Math.max(2, Math.min(100, Math.round((p.have / p.want) * 100))),
    };
  }
  /* The download has reported itself finished and there is still
     nothing to draw. That is not a loading state and must not keep
     spinning - an endless spinner is how "the chart never loads" gets
     reported when the truth is "this market has no bars here". */
  if (fresh && p.done && !p.have) {
    return { text: I18N.t("charts.veil_none", { tf: timeframe }), pct: -1, done: true };
  }
  return { text: I18N.t("charts.veil_loading", { tf: timeframe }), pct: -1 };
}

function paintVeil(box, symbol, timeframe) {
  const el = veilOf(box);
  if (!el) return;
  const st = veilState(symbol, timeframe);
  el.innerHTML = `${st.done ? "" : '<span class="chart-veil-spin" aria-hidden="true"></span>'}
    <span class="chart-veil-txt">${esc(st.text)}</span>
    ${st.pct >= 0 ? `<span class="chart-veil-bar"><i style="width:${st.pct}%"></i></span>` : ""}`;
  el.hidden = false;
  box.classList.add("is-waiting");
}

function clearVeil(box) {
  if (!box) return;
  const el = box.querySelector(":scope > .chart-veil");
  if (el) el.remove();
  box.classList.remove("is-waiting");
}

/* Nothing opens until the download has finished.
 *
 * Asked for in these words: until the chart download operation is
 * finalised, the chart must not open by any means - not the EA chart
 * or the cards in its list, not the markets page, and not the
 * backtest.
 *
 * This replaces a month-is-enough rule (VEIL_ENOUGH_DAYS = 30) that
 * came from an earlier request: let the trader in at the first month
 * and leave the rest arriving behind the candles. That turned out to
 * be the wrong trade. A chart that is still filling MOVES - bars keep
 * being prepended, the window the trader scrolled to slides, the
 * indicators recompute over a different span, and the analysis on a
 * partial series is an analysis of a different series. A trader
 * reading a month of M5 while five more months land underneath is
 * reading something that will not be true in thirty seconds, and
 * cannot tell that from the finished article. Being made to wait is
 * the lesser harm.
 *
 * "Finished" is the expert's own word for it - the hist_progress
 * event's done flag - never a bar count and never a timer.
 */

/* How long a download report is taken as describing the present.
   Past this, the series is treated as settled rather than running:
   nothing is arriving, so no more bars are coming. */
const HIST_FRESH_MS = 60000;

/** Does the desk hold bars it could draw for this series right now? */
function haveBarsFor(symbol, timeframe) {
  return Boolean(cachedCandlesFor(symbol, timeframe));
}

/**
 * Is MetaTrader still sending this series?
 *
 * The three ways to be finished all matter. Only the first is the
 * happy one, and without the other two a chart could sit behind the
 * loading state for ever - which is the failure this gate could
 * cause if it were written carelessly, and it is worse than the one
 * it fixes:
 *
 *   * the download says it is done;
 *   * nothing has reported in a minute, so nothing is arriving;
 *   * everything the terminal says it holds has been sent.
 */
function historyRunning(symbol, timeframe) {
  const p = historyProgressOf(symbol, timeframe);
  if (!p || (Date.now() - p.at) >= HIST_FRESH_MS) return false;
  if (p.done) return false;
  const available = Number((historyDepthOf(symbol, timeframe) || {}).available || 0);
  if (available > 0 && Number(p.have || 0) >= available) return false;
  return true;
}

/**
 * May this series be drawn at all?
 *
 * Bars in hand AND the download finished. Both halves are load
 * bearing: bars alone is the partial chart this gate exists to keep
 * off the screen, and "finished" alone would uncover an empty box.
 */
function seriesReady(symbol, timeframe, bars) {
  const held = Array.isArray(bars) ? bars.length : 0;
  if (!held) return false;
  return !historyRunning(symbol, timeframe);
}

/* The old name, kept because it reads well at the call sites: the
   question each of them is asking is still "is there enough here to
   show". What counts as enough is what changed. */
function enoughBarsFor(symbol, timeframe, bars) {
  return seriesReady(symbol, timeframe, bars);
}

/**
 * Put the veil up or take it down, everywhere a chart is mounted.
 *
 * Cheap enough to call from anywhere that changes what is held: it
 * touches at most one chart box and the cards on the experts page.
 */
function paintChartVeils() {
  const f = S.chartFocus;
  const deskBox = $("tv-chartbox");
  if (deskBox && f) {
    if (enoughBarsFor(f.symbol, f.timeframe, cachedCandlesFor(f.symbol, f.timeframe))) {
      clearVeil(deskBox);
    } else {
      paintVeil(deskBox, f.symbol, f.timeframe);
    }
  } else if (deskBox) {
    clearVeil(deskBox);
  }

  /* The markets chart, which had no loading state of its own.
   *
   * Asked for explicitly: everywhere a chart is shown - the expert
   * list, the markets page, and the chart itself - it must show the
   * download before it shows a chart. This page had only a static
   * "no data" card, which says the wrong thing during a download and
   * nothing at all about how far along it is; and because it is the
   * page a symbol is switched FROM, it is where a chart of the
   * previous symbol would otherwise sit while the new one loads. */
  const mktCv = $("cv");
  const mktBox = mktCv && mktCv.parentElement;
  if (mktBox) {
    /* Same gate as the chart desk, and for the same reason. This used
       to lift at the first bar, so the markets page was the one place
       a half-downloaded series was still drawn. */
    const held = cachedCandlesFor(S.symbol, S.timeframe);
    if (seriesReady(S.symbol, S.timeframe, held)) clearVeil(mktBox);
    else paintVeil(mktBox, S.symbol, S.timeframe);
  }
  for (const cv of document.querySelectorAll("canvas[data-mini]")) {
    const box = cv.parentElement;
    if (!box) continue;
    const symbol = cv.getAttribute("data-mini") || "";
    const tf = cv.getAttribute("data-tf") || S.timeframe || "M15";
    /* A card is a thumbnail of the last few hours - MINI_BARS of them
       - but it is still a chart of that symbol, and the instruction
         covers the expert list by name. So a card waits on the same
         thing the full chart waits on: the download being finished.
         What it does NOT wait on is holding a month, which is why the
         readiness test takes the bars it is asked about rather than
         going to the cache for the full series. */
    const held = (S._mini || {})[symbol + "|" + tf];
    if (seriesReady(symbol, tf, held)) clearVeil(box);
    else paintVeil(box, symbol, tf);
  }
}

function noteHistoryProgress(d) {
  if (!d || !d.symbol || !d.timeframe) return;
  noteHistoryDepth(d.symbol, d.timeframe, d.depth);
  S.histProgress = S.histProgress || {};
  S.histProgress[String(d.symbol) + "." + String(d.timeframe)] = {
    have: Math.max(0, Number(d.have) || 0),
    want: Math.max(0, Number(d.want) || 0),
    done: Boolean(d.done),
    at: Date.now(),
  };
  paintHistoryEdge();
}
function historyProgressOf(symbol, timeframe) {
  return (S.histProgress || {})[String(symbol || "") + "." + String(timeframe || "")] || null;
}

/* The period on screen, from the bars themselves.
 *
 * Deliberately not from the depth the expert reports: that says what
 * the TERMINAL holds, and the two differ for as long as a download is
 * running. This sentence is about what is drawn. */
function historyShownNote() {
  const f = S.chartFocus;
  if (!f) return "";
  const bars = S.candles || [];
  if (bars.length < 2) return "";
  const from = histDate(bars[0] && bars[0].time);
  const to = histDate(bars[bars.length - 1] && bars[bars.length - 1].time);
  if (!from || !to) return "";
  return I18N.t("charts.hist_shown", {
    from, to, n: fmt(bars.length, 0), tf: f.timeframe,
  });
}

function paintHistoryEdge() {
  /* Before the early return below: the cards on the experts page have
     no hint line of their own, and their veils read the same download
     numbers this is called for. */
  paintChartVeils();
  const el = $("tv-hint");
  if (!el) return;
  const f = S.chartFocus;
  const atEdge = S.chart && (S.chart.maxOffset() - S.chart.offset) <= CHART_HISTORY_LEAD;
  const p = f ? historyProgressOf(f.symbol, f.timeframe) : null;
  const fresh = p && (Date.now() - p.at) < 60000;
  const running = Boolean(S._histBusy || (fresh && !p.done));
  let note = "";
  let pct = -1;
  if (running) {
    /* Six months of M15 is seventeen thousand bars and on M1 a quarter
       of a million, and the trader asked for them by dragging off the
       end of the chart. Saying so is the difference between a fetch and
       a chart that has stopped responding. */
    if (p && p.want > 0 && p.have > 0) {
      pct = Math.max(2, Math.min(100, Math.round((p.have / p.want) * 100)));
      note = I18N.t("charts.hist_getting", {
        have: fmt(p.have, 0), want: fmt(p.want, 0), tf: f ? f.timeframe : "",
      });
    } else {
      note = I18N.t("charts.hist_loading");
    }
  } else if (fresh && p.done && (Date.now() - p.at) < HIST_SHOWN_MS) {
    note = historyShownNote();
    /* The line is time-limited, so something has to come back and take
       it down; nothing else repaints a chart that is simply sitting
       there. */
    clearTimeout(S._histShownTimer);
    S._histShownTimer = setTimeout(paintHistoryEdge, HIST_SHOWN_MS - (Date.now() - p.at) + 50);
  } else if (atEdge) {
    note = historyEdgeNote();
  }
  /* The second line: what the strategies have been asked about.
     History and analysis are two different jobs over the same
     candles, they run at the same time, and collapsing them into one
     line meant whichever spoke last hid the other. */
  const scan = signalCoverageNote();
  const scanPct = signalCoveragePct();
  const row = (text, bar) => `<span class="tv-hint-row">`
    + `<span class="tv-hint-txt">${esc(text)}</span>`
    + (bar >= 0 ? `<span class="tv-hint-bar"><i style="width:${bar}%"></i></span>` : "")
    + `</span>`;
  el.innerHTML = (note ? row(note, pct) : "") + (scan ? row(scan, scanPct) : "");
  el.hidden = !note && !scan;
  /* The hint now lives in the side panel's Activity tab rather than
     over the candles, so the tab has to say there is something to
     look at - a panel that has to be opened to discover it is empty
     is worse than the floating box it replaced.

     A dot, not a count: "two jobs running" is not a number anybody
     acts on, and the tab is 12px of text in a 290px column. */
  const idle = $("tvd-activity-idle");
  if (idle) idle.hidden = Boolean(note || scan);
  const tab = document.querySelector('[data-dock="activity"]');
  if (tab) tab.classList.toggle("is-busy", Boolean(note || scan));
}

/* ── from a day in the calendar to the candle it happened on ───────
 *
 * Asked for in these words: from the calendar, press "see the chart"
 * for the selected date and land on the EA chart of the chosen
 * instrument, at that date.
 *
 * Three things have to be true for that to work, and only the first
 * was already there:
 *
 *   the chart        openChartDesk already takes the trader to the EA
 *                    workspace for a symbol.
 *   the history      a chart opens on thirty days. A release in March
 *                    is not in the bars that are loaded, so the window
 *                    is widened to reach the day asked for BEFORE the
 *                    view is moved - otherwise the jump lands on the
 *                    oldest bar held, which is the wrong one and looks
 *                    like the feature did nothing.
 *   the mark         a chart scrolled to a date with nothing on it is
 *                    just a chart. The moment is marked, so the candle
 *                    being talked about is the one being pointed at.
 */
function calendarChartSymbol() {
  const live = liveSymbols();
  if (S.chartFocus && S.chartFocus.symbol) return S.chartFocus.symbol;
  if (S.symbol && live.some((a) => a.symbol === S.symbol)) return S.symbol;
  return live.length ? live[0].symbol : "";
}

function openCalendarMoment(dayKey, at, want) {
  /* `want` is the instrument the trader picked in the calendar, when
     the desk has more than one attached. Asked for directly: on a
     desk with several symbols, which chart a date opens is a choice,
     not something to be guessed from whichever expert connected
     first. Checked against what is actually attached - a stale panel
     can name a symbol whose expert has since gone. */
  const asked = String(want || "").trim();
  const attached = (liveSymbols() || []).some((a) => a.symbol === asked);
  const symbol = asked && attached ? asked : calendarChartSymbol();
  const when = Number(at);
  if (!symbol || !Number.isFinite(when) || when <= 0) {
    toast(I18N.t("calendar.see_chart_none"));
    return;
  }
  /* Nothing has traded in the future, so there is no candle to land on.
     The panel already withholds the button on a day that has not come,
     but a panel rendered just before midnight - or left open while the
     clock ran - can still be holding an instant that has since become
     the wrong side of now. */
  const now = Date.now();
  if (when > now + 60000) {
    toast(I18N.t("calendar.chart_not_yet"));
    return;
  }
  const timeframe = (S.chartFocus && S.chartFocus.timeframe) || S.timeframe || "M15";
  // Read once the chart is mounted and its bars are in - see goPendingMoment.
  S.pendingMoment = { symbol, timeframe, at: Math.min(when, now), day: String(dayKey || "") };
  if (typeof Calendar !== "undefined" && typeof Calendar.unpin === "function") Calendar.unpin();
  /* Full screen, like every other way into a chart.
     Opening one from the chart grid fills the screen; arriving from the
     calendar did not, because the flag was simply not passed - so the
     same chart looked like a different, smaller feature depending on
     which door was used. */
  openChartDesk(symbol, timeframe, { fullscreen: true });
}

async function goPendingMoment() {
  const want = S.pendingMoment;
  if (!want || !S.chart || !S.chartFocus) return;
  if (want.symbol !== S.chartFocus.symbol) return;
  if (typeof S.chart.goToTime !== "function") { S.pendingMoment = null; return; }
  /* The chart can exist before it has been handed any bars - mounting
     the workspace builds the canvas and only then fetches the candles -
     and jumping inside an empty chart would report "your terminal does
     not hold that date" about a chart that holds nothing at all. Left
     armed on purpose, for the call that follows setBars. */
  if (!(S.chart.bars || []).length) return;
  const reaches = () => {
    const first = (S.candles || [])[0];
    const t = first && Date.parse(String(first.time || "").replace(" ", "T"));
    return Number.isFinite(t) && t <= want.at;
  };
  /* Walk back to the day, one slab at a time.
   *
   * Reported: pressing a date in the calendar left the chart on the
   * newest candles. The old route asked for ONE enormous newest
   * window sized to the distance - six months of M1 is a quarter of a
   * million bars - and when the engine answered with the live window
   * instead, nothing reached the date and the chart simply stayed
   * where it was. Slabs are bounded, come out of AURION's own
   * database, and stop the moment the date is covered or the history
   * genuinely runs out.
   *
   * The date itself is Gregorian throughout. The calendar can be
   * displayed in the Jalali or Hijri systems - that is a rendering of
   * the same instant - and the key that travels here is built from
   * getFullYear/getMonth/getDate, so what the chart is asked for is
   * the civil day the market actually traded.
   */
  const MAX_SLABS = 8;
  for (let i = 0; i < MAX_SLABS && !reaches(); i += 1) {
    const gained = await loadOlderSlab(
      S.chartFocus, oldestHeldTime(),
      Math.max(historyStep(want.timeframe), 2000),
      want.symbol + "." + want.timeframe,
    );
    if (!gained) break;
  }
  // Cleared whether or not the broker could reach back that far: a
  // second attempt would ask for the same bars and be refused the same
  // way, and the note below says which it was.
  S.pendingMoment = null;
  const landed = S.chart.goToTime(want.at, { mark: true });
  if (!landed) toast(I18N.t("calendar.see_chart_short"));
}

/* Near the oldest bar we hold, go and get more. The threshold is in bars
   rather than pixels so it does not change meaning with the zoom. */
function maybeLoadMoreHistory() {
  if (!S.chart || !S.chartFocus) return;
  const left = S.chart.maxOffset() - S.chart.offset;
  if (left <= CHART_HISTORY_LEAD) loadMoreHistory();
  paintHistoryEdge();
}
const CHART_HISTORY_LEAD = 30;

/* The bars behind the small chart on each EA card, per symbol and
   timeframe. Held on the desk so the grid can be drawn the instant it
   is opened; see paintMiniCharts. */
const MINI_BARS = 240;

/** Put bars into one card's canvas, reusing its chart if it has one. */
function paintMiniChart(cv, symbol, bars) {
  if (!cv || !Array.isArray(bars) || !bars.length) return;
  let chart = cv._miniChart;
  if (!chart) {
    chart = new CandleChart(cv);
    cv._miniChart = chart;
  }
  syncChartPrecision(chart, symbol);
  chart.setBars(bars);
  const t = S.snap?.ticks?.[symbol];
  if (t) chart.setTick(t);
}

/**
 * The small charts on the EA cards.
 *
 * Reported as "the charts vanish when I move away from the list and
 * come back". They did, and then they came back one at a time: this
 * fetched 240 bars per card with `await` INSIDE the loop, so ten
 * attached experts meant ten round trips end to end, every single
 * time the page was mounted, with every canvas blank until its own
 * turn came. Nothing was cached, so a page the trader had just been
 * looking at was rebuilt from nothing.
 *
 * Now: whatever the desk already holds goes in synchronously, and the
 * refresh runs for all the cards at once rather than one after
 * another. The bars are real bars from the engine either way - the
 * cache only decides how recently they arrived.
 */
async function paintMiniCharts() {
  const nodes = [...document.querySelectorAll("canvas[data-mini]")];
  if (!nodes.length) return;
  S._mini = S._mini || {};
  const want = [];
  for (const cv of nodes) {
    const symbol = cv.getAttribute("data-mini");
    const tf = cv.getAttribute("data-tf") || S.timeframe || "M15";
    if (!symbol) continue;
    const key = symbol + "|" + tf;
    const held = S._mini[key];
    if (seriesReady(symbol, tf, held)) paintMiniChart(cv, symbol, held);
    want.push({ cv, symbol, tf, key });
  }
  /* Until a card has candles it shows that it is waiting for them,
     with the download's own numbers - never an empty box, and never
     the previous symbol's chart. */
  paintChartVeils();
  await Promise.all(want.map(async ({ cv, symbol, tf, key }) => {
    try {
      const c = await API.get(`/api/candles?symbol=${encodeURIComponent(symbol)}`
        + `&timeframe=${encodeURIComponent(tf)}&count=${MINI_BARS}`);
      const bars = (c && c.data) || [];
      if (!bars.length) return;
      S._mini[key] = bars;
      // The trader may have left the page while this was in the air.
      if (cv.isConnected === false) return;
      /* Bars arriving is not the download finishing. Drawing here
         unconditionally - and clearing the veil with it - was how a
         card got a quarter of a chart while the rest was still on its
         way. paintChartVeils puts the card through the same gate as
         everything else, and the next hist_progress event repaints. */
      if (!seriesReady(symbol, tf, bars)) { paintChartVeils(); return; }
      paintMiniChart(cv, symbol, bars);
      clearVeil(cv.parentElement);
    } catch { /* keep whatever is in the box */ }
  }));
}

/**
 * Remember how much of the chart has actually been analysed.
 *
 * The marks are the armed strategies replayed bar by bar, which costs
 * real time - about 11ms a bar for smart_money - so six months of them
 * cannot be produced inside one request. The engine works through the
 * history in slabs and reports how far it has got.
 *
 * The desk has to show that, because an unmarked stretch of chart and
 * an unanalysed stretch of chart look identical, and reading the second
 * as the first means concluding the robot saw no setups all spring.
 */
function noteSignalCoverage(res) {
  S.signalCoverage = {
    from: Number(res.covered_from || 0),
    to: Number(res.covered_to || 0),
    bars: Number(res.bars || res.total_bars || 0),
    complete: res.complete !== false,
    /* The candles themselves, by name. An index is not checkable
       against anything the trader can see; a date is. */
    fromTime: String(res.covered_from_time || ""),
    toTime: String(res.covered_to_time || ""),
    /* The slab the engine will work through next, which is the slab
       it is working through while the next request is in the air -
       this is what "show exactly which candles it is analysing"
       needs, and the desk cannot derive it. */
    nextFrom: Number.isFinite(Number(res.next_from)) ? Number(res.next_from) : null,
    nextTo: Number.isFinite(Number(res.next_to)) ? Number(res.next_to) : null,
    nextFromTime: String(res.next_from_time || ""),
    nextToTime: String(res.next_to_time || ""),
    busy: false,
  };
}

/* Analysed how much, of what, and what is being worked on now.
 *
 * The chart draws the regions; this is the sentence under it. Both
 * were asked for together: "show the state of the chart analysis and
 * the signalling, and show it precisely".
 */
function signalCoverageNote() {
  const cov = S.signalCoverage;
  if (!cov || !S.signalsEnabled || !S.showSignals) return "";
  const total = Math.max(0, Math.round(cov.bars || 0));
  const done = Math.max(0, Math.round((cov.to || 0) - (cov.from || 0)));
  if (!total) return "";
  if (cov.complete) {
    /* `done`, not `total`. The marked region is the last day of the
       chart, not the whole series, so reporting the series length
       next to the window's own dates was a sentence that contradicted
       itself - "all 17 280 candles" beside a range covering 96 of
       them. */
    return I18N.t("charts.scan_done", {
      n: fmt(done, 0),
      from: histDate(cov.fromTime), to: histDate(cov.toTime),
    });
  }
  if (cov.busy && Number.isFinite(cov.nextFrom) && Number.isFinite(cov.nextTo)
      && cov.nextTo > cov.nextFrom) {
    return I18N.t("charts.scan_doing", {
      n: fmt(Math.round(cov.nextTo - cov.nextFrom), 0),
      from: histDate(cov.nextFromTime) || "—",
      to: histDate(cov.nextToTime) || "—",
      done: fmt(done, 0), total: fmt(total, 0),
    });
  }
  return I18N.t("charts.scan_progress", {
    done: fmt(done, 0), total: fmt(total, 0),
    from: histDate(cov.fromTime), to: histDate(cov.toTime),
  });
}

/** How far through the history the analysis has reached, 0-100. */
function signalCoveragePct() {
  const cov = S.signalCoverage;
  if (!cov || cov.complete) return -1;
  const total = Math.max(0, Math.round(cov.bars || 0));
  if (!total) return -1;
  const done = Math.max(0, Math.round((cov.to || 0) - (cov.from || 0)));
  return Math.max(2, Math.min(100, Math.round((done / total) * 100)));
}

/** Tell the chart, and the line under it, that a pass is in flight. */
function markSignalsBusy(busy) {
  if (S.signalCoverage) S.signalCoverage.busy = Boolean(busy);
  if (S.chart && typeof S.chart.setSignalCoverage === "function") {
    S.chart.setSignalCoverage(S.signalCoverage);
  }
  paintHistoryEdge();
}

/**
 * Does the analysis reach the newest candle on the chart?
 *
 * Reported: "it should be signalling all the way to the head of the
 * chart, and it is not." The backward fill was working - what was
 * missing is the other direction. The engine says `complete` when it
 * has covered everything it was given, and from that moment the desk
 * stopped asking. But the chart keeps GROWING: a bar closes every
 * minute, is appended by the live stream, and nothing ever looked at
 * it. An hour later the newest sixty candles carried no marks, and an
 * unanalysed candle looks exactly like a candle with no setup on it.
 *
 * So "complete" is not a property of the analysis, it is a property
 * of the analysis AGAINST A PARTICULAR RIGHT-HAND EDGE, and the edge
 * moves. This is that comparison.
 */
function signalsReachHead() {
  const cov = S.signalCoverage;
  if (!cov) return false;
  const bars = S.candles || [];
  if (!bars.length) return true;              // nothing to be behind
  const last = bars[bars.length - 1] || {};
  const newest = barTime(last.time || last.ts);
  if (!newest) return true;                   // cannot tell; do not spin
  const covered = barTime(cov.toTime);
  if (!covered) return false;                 // covered nothing nameable
  if (covered >= newest) return true;
  /* One pass per new bar, not one every 1.2s for ever. The desk can
     legitimately hold a bar the engine's own window does not reach -
     it asks for a bounded count - and without this the shortfall
     would never close and the timer would reschedule itself all day. */
  return S._signalHead === newest;
}

/**
 * Ask again while there is anything left to analyse.
 *
 * Two different gaps bring us back here. Behind: the engine works
 * backwards a slab per call, so the chart fills in over a few seconds
 * instead of stopping wherever the first request ran out of time.
 * Ahead: every bar that closes is a new bar nobody has analysed, and
 * that one matters most - the mark on the newest candle is the only
 * one still worth acting on.
 *
 * Catching up at the edge is cheap. The engine remembers what it has
 * already analysed and re-reads only the new bars plus one of overlap,
 * so a call made because a single M15 bar closed is two bars of work,
 * not six months of it.
 *
 * Never stacks two timers, and never fires while a pass is already in
 * the air.
 */
function scheduleSignalFill(symbol, timeframe) {
  if (S._signalFill) { clearTimeout(S._signalFill); S._signalFill = null; }
  const cov = S.signalCoverage;
  if (!cov) return;
  if (cov.complete && signalsReachHead()) return;
  if (!S.signalsEnabled || !S.showSignals) return;
  S._signalFill = setTimeout(() => {
    S._signalFill = null;
    // Only if the trader is still on the same chart. Carrying on
    // analysing a symbol nobody is looking at is work the machine
    // could be spending on the one they switched to.
    if (S.symbol !== symbol || S.timeframe !== timeframe) return;
    // A pass is already running; it will schedule the next one itself
    // when it lands. Firing now would queue a second replay behind it.
    if (S.signalsLoading) { scheduleSignalFill(symbol, timeframe); return; }
    fetchChartSignals(symbol, timeframe);
  }, SIGNAL_FILL_DELAY_MS);
}

/**
 * What the engine can see on the candle that has not closed yet.
 *
 * The confirmed marks are a replay over FINISHED bars, so until now
 * the chart said nothing at all between one close and the next — on
 * M15 that is fourteen minutes of a setup existing and not being
 * shown, which is the whole of "it should signal as the chart moves".
 *
 * These are provisional and the desk treats them that way:
 *
 *   * they are kept only for the chart in front of the trader, never
 *     for a held-but-unwatched series — a forming setup is a statement
 *     about right now, and a stale one is worse than none;
 *   * they are refused when the trader has signals switched off, or
 *     when the licence does not include them, on the same terms as the
 *     confirmed marks;
 *   * an empty list is applied exactly like a full one. That is how a
 *     setup that evaporated leaves the chart.
 *
 * Nothing here decides anything. The forming read never becomes an
 * order and never touches S.chartSignals; it is a second, clearly
 * marked layer, and the engine still trades on closed bars only.
 */
function applyLiveSignals(d) {
  d = d || {};
  if (!S.chart || typeof S.chart.setLiveSignals !== "function") return;
  if (!S.signalsEnabled || !S.showSignals || !licFeat("chart_signals")) {
    S.liveSignals = [];
    S.chart.setLiveSignals([]);
    return;
  }
  /* The wrong chart's reading is not a quieter version of this
     chart's, it is a different instrument. Dropped, and the marks
     already up are left alone — the engine will speak for this
     symbol on its next pass. */
  const sym = String(d.symbol || "");
  const tf = String(d.timeframe || "");
  if (sym && S.symbol && sym !== S.symbol) return;
  if (tf && S.timeframe && tf !== S.timeframe) return;
  const rows = Array.isArray(d.signals) ? d.signals : [];
  S.liveSignals = rows;
  S.chart.setLiveSignals(rows);
}

/** Forget the forming marks. Called wherever the chart stops being the
 *  chart they were found on. */
function clearLiveSignals() {
  S.liveSignals = [];
  if (S.chart && typeof S.chart.setLiveSignals === "function") S.chart.setLiveSignals([]);
}

async function fetchChartSignals(symbol, timeframe) {
  symbol = symbol || S.symbol || (S.chartFocus && S.chartFocus.symbol) || "";
  timeframe = timeframe || S.timeframe || "M15";
  if (!symbol) return;
  if (!S.signalsEnabled) {
    S.chartSignals = [];
    if (S.chart && typeof S.chart.setSignals === "function") S.chart.setSignals([], S.showSignals);
    clearLiveSignals();
    return;
  }
  if (!licFeat("chart_signals")) {
    S.chartSignals = [];
    clearLiveSignals();
    return;
  }
  S.signalsLoading = true;
  // The chart outlines the slab being worked through only while a
  // pass is actually running; this is what turns it on.
  markSignalsBusy(true);
  try {
    /* As many bars as the chart is holding, not a flat 800 and not the
       whole six months either.
       800 was the original bug - the older half of the chart read as
       "no setups" when it simply had not been analysed. Asking for
       HISTORY_DAYS was the overcorrection: it made the engine replay
       every strategy over 17 280 bars of M15 (259 200 of M1) the
       instant a chart opened, whatever window the trader was actually
       looking at. The marks have to cover the bars that can be
       scrolled to, and that is exactly how many we hold. */
    const held = (S.candles || []).length;
    const count = Math.max(400, Math.min(pageWindow(timeframe), held || pageWindow(timeframe)));
    /* Which right-hand edge this pass is being run against - see
       signalsReachHead. */
    const headBar = held ? (S.candles[held - 1] || {}) : {};
    S._signalHead = barTime(headBar.time || headBar.ts);
    const r = await API.get(`/api/chart/signals?symbol=${encodeURIComponent(symbol)}`
      + `&timeframe=${encodeURIComponent(timeframe)}`
      + `&count=${count}&strict=true`);
    if (r && r.ok && r.signals) {
      S.chartSignals = r.signals;
      noteSignalCoverage(r);
    } else if (r && r.data && r.data.signals) {
      S.chartSignals = r.data.signals;
      noteSignalCoverage(r.data);
    } else if (r && r.ok === false && r.error === "premium_required") {
      S.chartSignals = [];
      // keep enabled flag but show upgrade toast once
      if (!S._signalsToast) {
        toast(I18N.t("lic.err_locked"));
        S._signalsToast = true;
        setTimeout(() => S._signalsToast = false, 5000);
      }
    } else {
      S.chartSignals = [];
    }
    if (S.chart && typeof S.chart.setSignals === "function") {
      S.chart.setSignals(S.chartSignals, S.showSignals);
      if (typeof S.chart.setSignalCoverage === "function") {
        S.chart.setSignalCoverage(S.signalCoverage);
      }
    }
    // A notification that was clicked before the marks existed is honoured
    // here, now that they do.
    if (S.pendingSignal && S.pendingSignal.symbol === symbol) pinPendingSignal();
    scheduleSignalFill(symbol, timeframe);
    // per user request: no bottom list — signals only on canvas (CandleChart overlay)

  } catch (e) {
    S.chartSignals = [];
  } finally {
    S.signalsLoading = false;
    markSignalsBusy(false);
  }
}

async function pickMarket(symbol, timeframe, opts) {
  if (!symbol) return;
  const prime = Boolean(opts && opts.prime);
  if (!liveSymbols().some((x) => x.symbol === symbol)) {
    S.candles = [];
    S.candlesKey = "";
    return;
  }
  /* Forming marks belong to the chart they were found on, and they
     are the one layer with no proof of identity drawn on it: a dashed
     BUY left over from the symbol just switched away from would read
     as a setup on this one. Cleared before anything else moves. */
  if (symbol !== S.symbol || timeframe !== S.timeframe) clearLiveSignals();
  /* Held already? Then this symbol is on screen before the request
     goes out - switching back to a market you were just watching is
     instant, which is what "several symbols without anything being
     disrupted" means, and the download below refreshes it underneath
     rather than gating it. Not held? Then the chart is emptied and
     the loading state comes up, because it must not keep drawing the
     symbol just switched away from while the download runs. */
  focusSeries(symbol, timeframe);
  if (S.view === "markets") {
    const box = document.querySelector(".chart-box");
    if (box && !box.querySelector(".empty")) {
      box.insertAdjacentHTML("beforeend", emptyCard(I18N.t("markets.empty"), I18N.t("markets.loading_tf")));
    } else {
      const empty = box && box.querySelector(".empty p");
      if (empty) empty.textContent = I18N.t("markets.loading_tf");
    }
  }
  /* Tell the engine how much is actually being drawn.
     Without a count it fell back to the whole six-month promise -
     51 840 bars on M5 against a page budget of 10 000 - and did it on
     every symbol and timeframe change, which is what kept knocking
     the engine offline. */
  const marketCount = prime ? CHART_PRIME_BARS : barsForDays(timeframe, chartDays(timeframe));
  const r = await API.post("/api/market", { symbol, timeframe, count: marketCount });
  if (r && r.ok && typeof r.bars === "number") {
    /* Not the whole promise. What this chart is set to show - or, when
       no chart is on screen, barely anything, because this call also
       runs the moment the socket says hello and that is the load the
       trader was waiting through before the desk appeared. */
    const count = marketCount;
    const c = await API.get(`/api/candles?symbol=${encodeURIComponent(symbol)}`
      + `&timeframe=${encodeURIComponent(timeframe)}&count=${count}`);
    noteHistoryDepth(symbol, timeframe, c && c.depth);
    S.candles = c.data || [];
    /* WHICH series these bars are. Without it the desk could only
       guess that what it holds belongs to the chart being opened,
       and a guess is not good enough to paint from - see
       cachedCandlesFor(). */
    S.candlesKey = symbol + "|" + timeframe;
    rememberSeries(symbol, timeframe, S.candles);
    /* A different series: whatever we learned about the end of the last
       one does not apply. */
    S._histDone = null;
  } else if (Array.isArray(r?.data)) {
    S.candles = r.data;
    S.candlesKey = symbol + "|" + timeframe;
    rememberSeries(symbol, timeframe, S.candles);
  }
  if (S.view === "markets") {
    const lbl = $("tick-lbl");
    if (lbl) lbl.textContent = tickLabel();
    if (S.chart && seriesReady(symbol, timeframe, S.candles)) S.chart.setBars(S.candles);
    if (S.chart && S.signalsEnabled) fetchChartSignals(symbol, timeframe);
    /* The markets canvas is gated too, so the box has to be told the
       download moved on - otherwise the veil would only lift on the
       next hist_progress event. */
    paintChartVeils();
    const empty = document.querySelector(".chart-box .empty");
    if (empty && S.candles.length) empty.remove();
    else if (!S.candles.length && $("cv") && !$("cv").parentElement.querySelector(".empty")) {
      $("cv").parentElement.insertAdjacentHTML("beforeend", emptyCard(I18N.t("markets.empty"), I18N.t("status.waiting_ticks")));
    }
  }
  if (S.view === "charts" && S.chartFocus && S.chartFocus.symbol === symbol) {
    paintChartVeils();
    if (S.chart && S.signalsEnabled) fetchChartSignals(symbol, timeframe);
    /* The bars have just landed. Arriving here from the calendar, this
       is the first moment the jump can actually be made - the chart was
       mounted before the candles existed. */
    if (S.pendingMoment) goPendingMoment();
  }
}

function typing() {
  const el = document.activeElement;
  return el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

async function refresh(rebuild = false) {
  if (S._refreshing) {
    S._refreshAgain = true;
    if (rebuild) S._refreshRebuild = true;
    return S._refreshWait || Promise.resolve();
  }
  S._refreshing = true;
  let settle;
  S._refreshWait = new Promise((resolve) => { settle = resolve; });
  try {
    do {
      S._refreshAgain = false;
      const wantRebuild = rebuild || S._refreshRebuild;
      S._refreshRebuild = false;
      rebuild = false;
      /* A network failure here used to throw straight out of refresh():
         API.req does not wrap its fetch, so with the desk unreachable
         the poll died mid-flight, the header never heard about it, and
         the engine chip kept whatever it was last told. */
      let r = null;
      try {
        r = await API.get("/api/snapshot");
      } catch (err) {
        r = { ok: false, error: (err && err.message) || "network" };
      }
      if (r && r.error !== "auth_required") noteEngine(Boolean(r.ok), "snapshot");
      /* The support countdown rides on the poll the desk already makes,
         so the warning bar stays current without a request of its own. */
      if (r && r.support) applySupportState(r.support);
      if (r && r.ok) {
        // Track the engine's reading so this poll and the socket push
        // below do not rebuild the same card twice for the same content.
        const anSig = JSON.stringify(r.data?.analysis || null);
        if (anSig !== S._anSig) S._anSig = anSig;
        S.snap = r.data;
        noteKillSwitch(S.snap.kill_switch);
        if (Array.isArray(S.snap.robot) && S.snap.robot.length) {
          S.robotLogs = S.snap.robot.slice();
        }
        S.snap.agents = Array.isArray(S.snap.agents) ? S.snap.agents : [];
        S._agentCache = S.snap.agents.slice();
        S._agentCacheAt = S.snap.agents.length ? Date.now() : 0;
        if (!S.snap.agents.length) S.snap.ticks = {};
        pruneDeadSymbols();
        if (!S.symbol) {
          S.symbol = defaultSymbol();
          const ag = liveAgents().find((a) => a.symbol === S.symbol);
          S.timeframe = (ag && ag.timeframe) || S.snap.active_timeframe || S.timeframe;
        }
      } else S.snap = S.snap || null;
      headerState();
      if (wantRebuild && !S.mountedView) show(S.view, { animate: false });
      else syncLive();
    } while (S._refreshAgain);
  } finally {
    S._refreshing = false;
    S._refreshWait = null;
    if (settle) settle();
  }
}

function onLive(msg) {
  if (!msg) return;
  /* The backend says this outright when the engine's stream drops or
     will not open - the earliest anything in the browser can know. */
  if (msg.type === "engine") {
    noteEngine(((msg.data || {}).state || "") === "online", "stream");
    return;
  }
  /* "ready" is the DESK answering; everything else on this socket was
     relayed from the engine and is therefore proof that it is alive. */
  if (msg.type !== "ready" && msg.type !== "error") noteEngine(true, "stream");
  if (msg.type === "hello" && msg.data) {
    S.snap = { ...(S.snap || {}), ...msg.data };
    if (Array.isArray(S.snap.agents) && S.snap.agents.length) {
      S._agentCache = S.snap.agents;
      S._agentCacheAt = Date.now();
    }
    if (Array.isArray(S.snap.robot) && S.snap.robot.length) S.robotLogs = S.snap.robot.slice();
    pruneDeadSymbols();
    scheduleSync();
    if (liveAgents().length) primeEaChart();
  }
  if (msg.type === "tick") {
    const t = msg.data || msg;
    if (t.symbol) {
      S.snap = S.snap || {};
      S.snap.ticks = S.snap.ticks || {};
      S.snap.ticks[t.symbol] = t;
      if (S.chart && (t.symbol === S.symbol || (S.chartFocus && t.symbol === S.chartFocus.symbol))) {
        S.chart.setTick(t);
      }
      /* Straight to the screen. This used to wait for the next full
         refresh pass, so a price that arrived several times a second
         was displayed about once a second and lagged the terminal
         visibly. It is a text write on a row that already exists. */
      paintLivePrice(t.symbol);
    }
  }
  if (msg.type === "candle") {
    const c = msg.data || msg;
    /* The timeframe has to MATCH, not merely "not disagree".
     *
     * This read `!S.timeframe || c.timeframe === S.timeframe`, so any
     * live bar was accepted whenever the desk had not settled on a
     * timeframe yet - and one chart in MetaTrader feeds two of them
     * (its own, and the one the desk is looking at). An H1 bar merged
     * into an M15 series lands on an M15 slot, carries an hour's range
     * into it and sits at an hour-old price: a candle behind the head
     * of the chart that is suddenly taller, higher and detached from
     * its neighbours. Which is the fault as it was reported. A series
     * is one symbol on one timeframe or it is nothing. */
    const sameTf = Boolean(S.timeframe) && String(c.timeframe || "") === String(S.timeframe);
    /* Matched against the identity of the BARS, not against the
       symbol the desk is pointed at.
     *
     * Reported: "the price is 3000, I attach the EA, and one small
     * candle is at the right price while all the others sit a
     * thousand higher." Every one of those others belonged to a
     * different symbol.
     *
     * S.symbol is where the desk is LOOKING; S.candlesKey is what
     * S.candles actually contains, and they are not the same thing
     * for the moments between a symbol changing and its history
     * arriving. adoptEaNow() is exactly that moment - attaching the
     * expert to a chart the desk was not already on moves S.symbol to
     * the expert's symbol and leaves the previous symbol's bars in
     * place - so the first live bar of the new symbol passed this
     * test and was appended to the old symbol's history. One correct
     * candle, in a series belonging to something else.
     *
     * Comparing the key cannot make that mistake: a bar is merged
     * into a series only when it IS that series. */
    const liveKey = seriesKey(c.symbol, c.timeframe);
    if (liveKey && liveKey === S.candlesKey && sameTf) {
      /* Matched on the NORMALISED time. Reported as "every time the
         price changes it draws a new broken candle": the forming bar
         comes back several times a second, and when it came back
         under a different spelling of the same minute - the expert
         writes 2026-11-23T10:00:00, the MetaTrader5 package writes
         2026-11-23T10:00:00+00:00 - this test failed and the bar was
         appended instead of updated. One tick, one new candle. */
      const when = barTime(c.time);
      const i = S.candles.findIndex((b) => b && barTime(b.time) === when);
      /* Merged rather than replaced - see mergeBar in charts.js. The
         same bar reaches the desk many times and the copies do not all
         tell the same story; the open never moves again, the high only
         rises, the low only falls. */
      if (i >= 0) S.candles[i] = mergeBar(S.candles[i], c);
      else {
        S.candles.push(c);
        S.candles.sort((a, b) => barTime(a.time).localeCompare(barTime(b.time)));
        /* A bar this chart has never seen: the previous one has just
           CLOSED. That is the moment the analysis falls behind the
           chart, and it was the moment nothing happened - the desk
           stopped asking for marks once the engine said "complete",
           so the candles that arrived afterwards were never analysed
           and read as candles with no setup on them. Reported as "it
           should be signalling all the way to the head of the chart".
           Debounced by scheduleSignalFill, which clears its own
           timer, so a burst of bars costs one pass. */
        scheduleSignalFill(S.symbol, S.timeframe);
      }
      if (S.chart) {
        /* The merged bar, not the message: the chart and the desk's own
           series must hold the same candle, down to the wick. */
        const bar = i >= 0 ? S.candles[i] : c;
        if (typeof S.chart.setLastBar === "function") S.chart.setLastBar(bar);
        else S.chart.setBars(S.candles);
      }
      rememberSeries(S.symbol, S.timeframe, S.candles);
    } else if (c.symbol && c.timeframe) {
      /* A live bar for a series the trader is NOT looking at, but is
         holding. Keeping it current is the whole point of holding it:
         without this, switching back to the other symbol would draw a
         chart that stopped at the moment it was switched away from,
         and the trader would watch it jump when the refresh landed.
         Same merge rule as above, and the same proof of identity -
         only a series we already hold is touched, so this can never
         invent one or cross two. */
      const other = (S.series || {})[seriesKey(c.symbol, c.timeframe)];
      if (other && Array.isArray(other.bars)) {
        const when = barTime(c.time);
        const j = other.bars.findIndex((b) => b && barTime(b.time) === when);
        if (j >= 0) other.bars[j] = mergeBar(other.bars[j], c);
        else {
          other.bars.push(c);
          other.bars.sort((a, b) => barTime(a.time).localeCompare(barTime(b.time)));
        }
      }
    }
  }
  if (msg.type === "live_signal") {
    applyLiveSignals(msg.data || msg);
  }
  if (msg.type === "hist_progress") {
    noteHistoryProgress(msg.data || msg);
  }
  if (msg.type === "candles") {
    const d = msg.data || msg;
    noteHistoryDepth(d.symbol, d.timeframe, d.depth);
    /* A broadcast for ANOTHER series is not for this chart.
     *
     * A broadcast that names a timeframe the desk is not showing used
     * to be let through whenever the desk's own timeframe was briefly
     * unset, and it replaces the series wholesale - so a priming pull
     * on some other timeframe could hand the chart a set of bars from
     * it. Mixed series is the fault behind "the earlier candles come
     * away from the new one and read higher". */
    const tfKnown = Boolean(S.timeframe);
    const tfSaid = Boolean(d.timeframe);
    const wrongTf = tfKnown && tfSaid && String(d.timeframe) !== String(S.timeframe);
    if (!wrongTf && (d.symbol === S.symbol || !S.symbol) && (d.timeframe === S.timeframe || !tfSaid || !tfKnown)) {
      /* A broadcast never SHORTENS the chart.
         These arrive unasked - one per history answer the engine
         serves anyone, including the small priming pull it does for
         a chart nobody is looking at - and they replace the series
         wholesale. A trader who had just dragged six months into view
         would watch it snap back to a few hundred bars. Deeper wins;
         equal or shallower is ignored, and the live `candle` stream
         keeps the right-hand edge current either way. */
      const incoming = d.bars || [];
      const same = d.symbol === S.symbol && d.timeframe === S.timeframe;
      const held = (S.candles || []).length;
      const deeper = !same || !held || incoming.length >= held
        || String((incoming[0] || {}).time || "") < String((S.candles[0] || {}).time || "");
      /* Nothing arriving may shorten the history on screen. "Deeper
         wins" was the old rule and it is not enough: deeper by COUNT
         can still start later, so a long broadcast of recent bars
         replaced - deleted - the pages a trader had dragged into
         view. See mergeSeries. */
      const joined = same ? mergeSeries(S.candles, incoming) : incoming;
      if (deeper && !barsSaySeries(incoming, d.symbol || S.symbol)) {
        /* Same check on the socket path: the broadcast names a
           series, and bars that disown that name are not it. */
        console.warn("AURION: ignored a broadcast whose bars are not", d.symbol || S.symbol);
      } else if (deeper) {
        if (d.symbol) S.symbol = d.symbol;
        if (d.timeframe) S.timeframe = d.timeframe;
        S.candles = joined;
        /* WHICH series these are. Without this the desk held bars it
           could not prove belonged to the chart in front of it, so
           cachedCandlesFor() said no - and the loading veil stayed up
           over a chart that was already drawing them. */
        /* Through seriesKey, so a half-named broadcast produces NO
           identity rather than a plausible-looking one. Built by
           hand, a message with no symbol yielded the string "|M15",
           which is not a series but compares equal to the next
           message that also has no symbol - and the live-bar merge
           now trusts this value to decide what a bar may be joined
           to. Unknown must stay unknown. */
        S.candlesKey = seriesKey(S.symbol, S.timeframe);
        rememberSeries(S.symbol, S.timeframe, S.candles);
        if (S.chart) S.chart.setBars(S.candles);
        paintChartVeils();
        /* A half-finished download now sends its bars too, so the
           chart can be read while the rest arrives (d.partial). Two
           consequences: the download line must stay up - it is fed
           by hist_progress and paintHistoryEdge, not by this - and
           the marks have to be asked for again against the longer
           series, or the trader reads a month of candles with the
           signals of the first few hundred bars on it. */
        paintHistoryEdge();
        if (same) scheduleSignalFill(S.symbol, S.timeframe);
      }
    }
  }
  if (msg.type === "account") {
    S.snap = S.snap || {};
    S.snap.mt5 = S.snap.mt5 || {};
    const incoming = msg.data && msg.data.login !== undefined ? msg.data : (msg.data || msg);
    const prev = S.snap.mt5.account || {};
    S.snap.mt5.account = { ...prev, ...incoming };
    if (!S.snap.mt5.account.leverage && prev.leverage) S.snap.mt5.account.leverage = prev.leverage;
    scheduleSync();
  }
  if (msg.type === "positions" && S.snap) {
    const raw = (msg.data && msg.data.items) || msg.items || msg.data || [];
    S.snap.positions = Array.isArray(raw) ? raw : [];
    scheduleSync();
  }
  if (msg.type === "ai" && S.snap) {
    const state = msg.data && msg.data.direction !== undefined ? msg.data : (msg.data || msg);
    S.snap.ai = state;

    /* Keep the per-chart list in step with the live read.
     *
     * The Intelligence panel does not read S.snap.ai when a chart is
     * attached - it reads S.snap.ai_by_symbol, which only a full snapshot
     * fetch ever filled in. So every live inference landed in a field the
     * panel was not looking at, and the analysis sat there unchanged until
     * something forced a reload. That is the "I have to refresh the app to
     * see it" fault: the data was arriving the whole time. */
    const sym = state && state.symbol ? String(state.symbol) : "";
    if (sym) {
      const list = Array.isArray(S.snap.ai_by_symbol) ? S.snap.ai_by_symbol.slice() : [];
      const at = list.findIndex((x) => x && String(x.symbol) === sym);
      if (at >= 0) list[at] = state; else list.push(state);
      S.snap.ai_by_symbol = list.slice(-12);
    }
    scheduleSync();
  }
  /* The live analysis, pushed the moment the engine's reading changes.
   *
   * It used to arrive only inside the ten-second snapshot poll, so the
   * panel called "live analysis" was up to ten seconds behind and moved
   * in visible steps. This applies it straight away and repaints the one
   * card, in place, rather than going through scheduleSync and redrawing
   * the view around it. */
  if (msg.type === "analysis") {
    const data = msg.data || null;
    if (data && typeof data === "object") {
      S.snap = S.snap || {};
      S.snap.analysis = data;
      /* Keep _anSig in step, or the next snapshot poll would see
       * "different from last time" and rebuild the card a second time
       * for content that is already on screen. */
      try { S._anSig = JSON.stringify(data); } catch { S._anSig = String(Date.now()); }
      if (S.view === "intelligence") patchAnalysisCard();
    }
    return;
  }
  if (msg.type === "agents") {
    S.snap = S.snap || {};
    const raw = msg.data || msg;
    const items = Array.isArray(raw) ? raw : (raw.items || raw.data || raw.agents || []);
    S.snap.agents = Array.isArray(items) ? items : [];
    S._agentCache = S.snap.agents.slice();
    S._agentCacheAt = S.snap.agents.length ? Date.now() : 0;
    if (!S.snap.agents.length) S.snap.ticks = {};
    pruneDeadSymbols();
    S.snap.mt5 = S.snap.mt5 || {};
    S.snap.mt5.ea_charts = liveAgents().length;
    if (S.snap.mt5.ea_charts) S.snap.mt5.connected = true;
    scheduleSync();
    primeEaChart();
    /* Settings is the page somebody is on WHILE they attach the expert
       in MetaTrader. It used to wait for the next snapshot to notice. */
    patchExpertsCard();
  }
  if (msg.type === "ticks") {
    const raw = msg.data || msg;
    const map = (raw && typeof raw === "object" && !Array.isArray(raw) && raw.items && typeof raw.items === "object" && !Array.isArray(raw.items))
      ? raw.items
      : raw;
    S.snap = S.snap || {};
    if (map && typeof map === "object" && !Array.isArray(map)) S.snap.ticks = map;
    pruneDeadSymbols();
    scheduleSync();
  }
  if (msg.type === "robot") {
    const item = msg.data || msg;
    S.robotLogs = (S.robotLogs || []).concat(item).slice(-600);
    if (S.view === "execution" && $("robot-term")) {
      $("robot-term").innerHTML = renderRobotLogs();
      $("robot-term").scrollTop = $("robot-term").scrollHeight;
    }
    if (S.view === "terminal" && S.termTab === "robot" && $("term")) {
      $("term").innerHTML = renderRobotLogs($("log-q")?.value || "");
      $("term").scrollTop = $("term").scrollHeight;
    }
  }
  if (msg.type === "order_result") {
    const r = msg.data || msg;
    const text = r.ok
      ? (I18N.t("logs.order_sent") + (r.detail ? " — " + r.detail : ""))
      : (r.error || r.detail || I18N.t("logs.order_fail"));
    pushRobotLocal(r.ok ? "info" : "error", text);
    if ($("ex-msg")) $("ex-msg").textContent = text;
  }
  if (msg.type === "log") {
    S.logs.push(msg.data || msg);
    if (S.logs.length > 800) S.logs = S.logs.slice(-600);
    if (S.view === "terminal" && (S.termTab || "live") === "live" && $("term")) $("term").innerHTML = renderLogs($("log-q")?.value || "");
  }
  if (msg.type === "status" && S.snap) {
    const d = msg.data || msg;
    S.snap.mt5 = { ...(S.snap.mt5 || {}), ...d };
    if (d.tape) S.snap.tape = d.tape;
    if ("kill_switch" in d) S.snap.kill_switch = d.kill_switch;
    if ("safe_mode" in d) S.snap.safe_mode = d.safe_mode;
    scheduleSync();
    /* scheduleSync() repaints values; the kill switch decides which page
       exists, which is a rebuild. */
    if ("kill_switch" in d) noteKillSwitch(d.kill_switch);
  }
  if (msg.type === "prop_check") {
    announcePropCheck(msg.data || msg);
  }
  if (msg.type === "signal") {
    S.snap = S.snap || {};
    const sig = msg.data || msg;
    S.snap.last_signal = sig;
    announceSignal(sig);
    scheduleSync();
  }
  if (msg.type === "trade") {
    announceTrade(msg.data || msg);
  }
  if (msg.type === "history") {
    if (S.view === "history") loadHistory();
  }
  if (msg.type === "backtest") {
    const d = msg.data && typeof msg.data === "object" ? msg.data : msg;
    S.backtest = d;
    S.snap = S.snap || {};
    S.snap.backtest = d;
    // The backtest has its own tab. This said "history", which is where it
    // used to live, so the finished result never reached the screen it was
    // run from - the page just sat on its spinner.
    if (S.view === "backtest" || S.view === "history") {
      setBacktestBusy(Boolean(d.running), d.progress, Boolean(d.cancelling));
      // This is the fast path, and it used to refresh only #bt-result:
      // the curve and trade table below it kept the previous run's
      // numbers, and nothing scrolled, so a result the trader had
      // scrolled away from landed off-screen. Paint the whole card and
      // reveal it on completion, exactly as the polling fallback does.
      paintBacktestResults(d, { reveal: !d.running });
      if (!d.running) {
        S._btBusy = false;
        S._btCancelling = false;
        toast(I18N.t(d.cancelled ? "bt.cancelled_toast" : (d.ok ? "history.backtest_done" : "errors.generic")));
      }
    }
    headerState();
  }
  if (msg.type === "deals") {
    /* broker deal dumps are ignored — AURION ledger is source of truth */
  }
  if (msg.type === "strategy") {
    S.snap = S.snap || {};
    S.snap.strategy = msg.data && msg.data.items ? msg.data : { ...(S.snap.strategy || {}), ...(msg.data || {}) };
    scheduleSync();
  }
  if (msg.type === "prop" && S.snap) {
    S.snap.prop = { ...(S.snap.prop || {}), ...(msg.data || msg) };
    scheduleSync();
  }
  if (msg.type === "license") {
    S.snap = S.snap || {};
    S.snap.license = msg.data && msg.data.plan ? msg.data : { ...(S.snap.license || {}), ...(msg.data || {}) };
    S._gateLic = S.snap.license;
    paintNavAcc();
    if (S.view === "upgrade") show("upgrade", { animate: false, closeMenu: false, nav: false });
    scheduleSync();
  }
}

async function setLang(lang) {
  if (lang === I18N.lang) return;
  return morphTheme(async () => {
    await I18N.load(lang);
    repaintForLanguage();

    /* Telling the engine is housekeeping, not something the trader waits
       for. It used to be awaited before a single label was redrawn, which
       put a network round trip in front of every language change and is
       most of why switching felt slow. */
    if (API.token) {
      API.post("/api/auth/language", { language: lang })
        .then((r) => { if (r && r.ok && r.data && r.data.token) API.setToken(r.data.token); })
        .catch(() => { /* the desk is already in the new language */ });
    }
  }, { title: I18N.t("ui.switch_lang") });
}

/** Redraw everything that holds text, in whatever language is now in force. */
function repaintForLanguage() {
  I18N.apply();
  markLangPills();
  paintThemeBtn();
  const langBtn = $("btn-lang");
  if (langBtn) langBtn.textContent = I18N.lang.toUpperCase();
  const desk = $("desk");
  if (desk && !desk.classList.contains("hidden")) {
    headerState();
    S.mountedView = null; S.mountedKey = null;
    show(S.view, { animate: false });
  } else {
    paintGate();
  }
}


async function loadPlans() {
  try {
    const r = await API.get("/api/billing/plans");
    S.plans = (r && r.ok && r.data && r.data.plans) || [];
    S.billing = r && r.data;
  } catch { S.plans = S.plans || []; }
}
async function loadNotifies() {
  try {
    const r = await API.get("/api/notify");
    S.notes = (r && r.ok && r.data) || [];
  } catch { S.notes = []; }
  paintNotifies();
}
/**
 * Paint the notifications that came from the engine.
 *
 * It repaints only its own cards. It used to rebuild the whole stack from
 * S.notes, which quietly destroyed every trade and signal card sitting
 * there - those are raised locally and are not in S.notes, so a routine
 * poll with nothing new in it would clear the screen of the trade alert
 * that had just arrived. Server cards are marked, and nothing else in the
 * stack is touched.
 */
function paintNotifies() {
  const stack = $("notify-stack");
  const notes = (S.notes || []).filter((n) => !n.dismissed);
  /* The dot belongs to the bell's own record now - see paintBell. It
     used to be driven from the engine's undismissed notes alone, which
     said nothing about the signals and fills that never go to the
     engine at all. */
  if (!stack) return;

  stack.querySelectorAll('[data-note="server"]').forEach((el) => el.remove());
  /* A card that has already timed out on screen must not be put back by
     the next poll, which runs every few seconds and would otherwise make
     the five-second rule look broken. The note itself is NOT dismissed on
     the engine -- it only stops being shown -- so nothing is destroyed by
     a trader who happened to be looking elsewhere. */
  const seen = S._noteSeen || (S._noteSeen = new Set());
  for (const n of notes.slice(0, 4)) {
    if (seen.has(String(n.id))) continue;
    const card = document.createElement("article");
    card.className = "notify-card";
    card.setAttribute("data-note", "server");
    card.setAttribute("data-nid", String(n.id));
    card.innerHTML =
      `<button type="button" class="n-x" data-nx="${esc(n.id)}"
               aria-label="${esc(I18N.t("notify.dismiss"))}">${icon("close")}</button>` +
      `<h4>${esc(n.title || "")}</h4><p>${esc(n.body || "")}</p>`;
    stack.appendChild(card);
    logNotice({ id: String(n.id), kind: "note", title: n.title || "", body: n.body || "" });
    bindDismiss(card, () => dismissNote(n.id));
    /* Timing out is not the same as being dismissed: the card goes and
       is not shown again, but the note stays on the engine. Closing or
       swiping it still dismisses it for real -- the difference between
       "I read that" and "I was not looking". */
    autoDismiss(card, NOTIFY_LIFE_MS, () => {
      seen.add(String(n.id));
      card.remove();
    });
  }
  // Hidden only when there is genuinely nothing left, server or local.
  stack.hidden = stack.children.length === 0;
}
async function dismissNote(id) {
  if (!id) return;
  /* Drop it locally first and never let the request decide. The card has
     already slid off the screen by the time this runs; if the engine is
     unreachable, putting it back would be the wrong answer to "I dismissed
     that". It will not return unless the engine still has it on the next
     poll, which is the correct behaviour for a note that was never
     actually dismissed. */
  S.notes = (S.notes || []).filter((n) => n.id !== id);
  /* Matched by reading the attribute rather than by building a selector
     from it: note ids come from the engine, and CSS.escape is not
     available in every runtime the desk has to survive (older WebViews
     among them). A scan over at most four cards costs nothing. */
  const wanted = String(id);
  document.querySelectorAll('[data-note="server"]').forEach((el) => {
    if (el.getAttribute("data-nid") === wanted) el.remove();
  });
  const stack = $("notify-stack");
  if (stack) stack.hidden = stack.children.length === 0;
  /* The dot is the bell's, and the bell knows about more than the
     engine's notes. See paintBell. */
  paintBell();
  try { await API.post("/api/notify/" + encodeURIComponent(id) + "/dismiss", {}); } catch { /* offline */ }
}
function showPayResult(ok, extra) {
  const veil = $("pay-veil");
  if (!veil) return;
  veil.classList.remove("hidden");
  veil.innerHTML = `<div class="card pay-card">
    <h2>${I18N.t(ok ? "profile.success" : "profile.fail")}</h2>
    <p>${I18N.t(ok ? "profile.success_body" : "profile.fail_body")}</p>
    ${extra ? `<p class="keybox">${esc(extra)}</p>` : ""}
    <p class="sub">${I18N.t("profile.support")}: support@axiasoft</p>
    <button class="btn block" id="pay-close" type="button">${I18N.t("common.ok")}</button>
  </div>`;
  $("pay-close").onclick = () => veil.classList.add("hidden");
}
function bindProfile() {
  if (!Array.isArray(S.plans)) loadPlans().then(() => { if (S.view === "profile") show("profile", { animate: false, closeMenu: false }); });
  if (!Array.isArray(S.pays)) {
    API.get("/api/billing/history").then((r) => {
      S.pays = (r && r.ok && r.data) || [];
      if (S.view === "profile") show("profile", { animate: false, closeMenu: false });
    }).catch(() => { S.pays = []; });
  }
  markLangPills();
  const langs = $("pf-langs");
  if (langs) langs.onclick = async (e) => {
    const b = e.target.closest("[data-lang]");
    if (b) await setLang(b.dataset.lang);
  };
  const copy = $("pf-copy");
  if (copy) copy.onclick = async () => {
    const name = S.user && S.user.username ? S.user.username : "";
    try { await navigator.clipboard.writeText(name); } catch { /* */ }
    toast(I18N.t("profile.copied"));
  };
  const save = $("pf-save");
  if (save) save.onclick = async () => {
    const r = await API.post("/api/profile", { display_name: $("pf-name")?.value || "", timezone: $("pf-tz")?.value || "" });
    if (r.ok) { S.user = r.data; toast(I18N.t("common.save")); }
    else toast(I18N.t("errors.generic"));
  };
  const pw = $("pf-pass");
  if (pw) pw.onclick = async () => {
    const next = String($("pf-next")?.value || "");
    const next2 = String($("pf-next2")?.value || "");
    if (next !== next2) return toast(I18N.t("auth.pass_mismatch"));
    const r = await API.post("/api/profile/password", { current: $("pf-cur")?.value, next });
    toast(r.ok ? I18N.t("profile.pw_ok") : I18N.t(r.error === "weak_password" ? "auth.weak_password" : "auth.invalid"));
    if (r.ok) { if ($("pf-cur")) $("pf-cur").value = ""; if ($("pf-next")) $("pf-next").value = ""; if ($("pf-next2")) $("pf-next2").value = ""; }
  };
  const ton = $("pf-ton");
  if (ton) ton.onclick = async () => {
    const r = await API.post("/api/profile/totp/start", {});
    if (!r.ok) return toast(I18N.t("errors.generic"));
    const box = $("pf-tsec");
    if (box) {
      box.textContent = r.secret || "";
      box.classList.remove("hidden");
    }
    $("pf-trow")?.classList.remove("hidden");
  };
  const tok = $("pf-tok");
  if (tok) tok.onclick = async () => {
    const r = await API.post("/api/profile/totp/confirm", { code: $("pf-tc")?.value });
    if (!r.ok) return toast(I18N.t("auth.otp"));
    S.user = r.user || r.data;
    toast(I18N.t("profile.totp_on"));
    show("profile", { animate: false, closeMenu: false });
  };
  const toff = $("pf-toff");
  if (toff) toff.onclick = async () => {
    const r = await API.post("/api/profile/totp/disable", { code: $("pf-td")?.value });
    if (!r.ok) return toast(I18N.t("auth.otp"));
    S.user = r.user || r.data;
    show("profile", { animate: false, closeMenu: false });
  };
  document.querySelectorAll("[data-plan]").forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll("[data-plan]").forEach((x) => x.classList.toggle("on", x === b));
      S._plan = b.getAttribute("data-plan");
    };
  });
  const pay = $("pf-pay");
  if (pay) pay.onclick = async () => {
    const msg = $("pf-pay-msg");
    const r = await API.post("/api/billing/checkout", { plan: S._plan || "" });
    if (!r.ok) {
      const map = { verify_first: "profile.verify_first", gateway_unconfigured: "profile.gateway_off", plan: "profile.choose", amount_unset: "profile.gateway_off" };
      const text = I18N.t(map[r.error] || "errors.generic");
      if (msg) msg.textContent = text;
      toast(text);
      return;
    }
    if (r.data && r.data.url) location.href = r.data.url;
  };
}

// ---------------------------------------------------------------------------
// Product-key gate. The license key IS the login: premium keys walk straight
// in, everyone else can continue in free mode. All enforcement is server-side;
// this screen is just the front door.
// ---------------------------------------------------------------------------
function licFeat(name) {
  const f = ((S.snap && S.snap.license) || S.license || {}).features || {};
  return f[name] !== false;
}
function planLabel(L) {
  L = L || {};
  const m = Number(L.months || 0);
  if (L.premium && m > 0) return I18N.t("lic.plan_months", { n: m });
  if (L.premium) return I18N.t("lic.premium");
  return I18N.t("lic.freemium");
}
function heroPlanLabel(L) {
  // Hero line above the upgrade card: avoid a duplicated "Premium · Premium"
  // when the plan itself has no month detail to add.
  const pl = planLabel(L);
  const prem = I18N.t("lic.premium");
  return pl && pl !== prem ? `${prem} · ${pl}` : prem;
}
function licDate(iso) {
  if (!iso) return "—";
  try {
    const tag = I18N.lang === "fa" ? "fa-IR-u-ca-persian" : I18N.lang === "ar" ? "ar-SA-u-ca-islamic-umalqura" : "en-GB-u-ca-gregory";
    return new Intl.DateTimeFormat(tag, { dateStyle: "medium" }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}
function licErrText(code, r) {
  const map = {
    invalid_key: "lic.err_invalid",
    key_used: "lic.err_used",
    unknown_key: "lic.err_unknown",
    machine_mismatch: "lic.err_machine",
    key_revoked: "lic.err_revoked",
    key_replaced: "lic.err_replaced",
    internet_required: "lic.err_net",
    activation_failed: "lic.err_generic",
    engine_offline: "lic.err_engine",
    too_many_requests: "lic.err_rate",
    key_required: "lic.err_required",
  };
  let text = I18N.t(map[code] || "errors.generic");
  if (r && r.recover && code !== "internet_required") text += " · " + I18N.t("lic.recover_hint");
  return text;
}

/**
 * Ask the engine (through the desk) what licence this machine holds.
 *
 * Returns the licence on success. On failure it records *why* on S._gateErr
 * so the gate can say something more useful than "waiting" forever — the
 * engine takes a few seconds to import numpy and sklearn, but it can also be
 * simply not running, and those two look identical from here.
 */
async function fetchLicense() {
  try {
    const r = await API.get("/api/license");
    if (r && r.ok && r.data) { S._gateErr = ""; return r.data; }
    S._gateErr = (r && (r.detail || r.error)) || "engine_offline";
  } catch (e) {
    S._gateErr = (e && e.message) || "network";
  }
  return null;
}

function paintGate() {
  const card = $("gate-card");
  if (!card) return;
  I18N.apply(card);
  markLangPills();

  /* A machine without a key still needs to be told the update worked -
     otherwise the key screen after an update looks like the update broke
     something. */
  const upd = S._updated;
  let note = card.querySelector(".gate-updated");
  if (upd && upd.updated) {
    if (!note) {
      note = document.createElement("p");
      note.className = "ok gate-updated";
      card.insertBefore(note, card.firstChild.nextSibling);
    }
    note.textContent = I18N.t("upd.updated_gate", { v: S.version || "" });
  } else if (note) {
    note.remove();
  }
  const Lic = S._gateLic;
  const line = $("gate-state");
  // The engine needs a few seconds to boot. Past that, waiting silently is a
  // dead end: say it is offline, show what the desk actually got back, and
  // offer a retry instead of an ellipsis that never resolves.
  const stalled = !Lic && (S._gateTries || 0) >= 4;
  if (line) {
    if (Lic && Lic.premium) line.textContent = I18N.t("keygate.state_prem");
    else if (Lic) line.textContent = I18N.t("keygate.state_free");
    else line.textContent = I18N.t(stalled ? "keygate.engine_down" : "keygate.engine_wait");
  }
  const detail = $("gate-detail");
  if (detail) {
    detail.hidden = !stalled;
    detail.textContent = stalled ? `${I18N.t("keygate.engine_hint")} · ${S._gateErr || "engine_offline"}` : "";
  }
  const retry = $("gate-retry");
  if (retry) retry.hidden = !stalled;
  const buy = $("gate-buy");
  const store = (Lic && Lic.store_url) || "";
  if (buy) {
    buy.classList.toggle("hidden", !store);
    if (store) buy.onclick = () => window.open(store, "_blank", "noopener");
  }
}

function showGate(lic) {
  S._gateLic = lic || S._gateLic || null;
  const auth = $("auth");
  if (auth) auth.classList.remove("hidden");
  $( "desk" )?.classList.add("hidden");
  setShell("auth");
  paintGate();
  bindGate();
  // While the gate is up, keep re-checking (engine boot, key activated
  // elsewhere). Poll every second to begin with -- the common case is an
  // engine that is simply still importing numpy, and five seconds of dead
  // screen for that is needless -- then back off once it is clearly not
  // coming, so a dead engine is not hammered forever.
  if (S._gateTimer) clearInterval(S._gateTimer);
  S._gateTries = S._gateLic ? 0 : (S._gateTries || 0);
  const poll = async () => {
    const auth = $("auth");
    if (!auth || auth.classList.contains("hidden")) { clearInterval(S._gateTimer); S._gateTimer = null; return; }
    const next = await fetchLicense();
    if (next) {
      S._gateLic = next;
      S._gateTries = 0;
    } else {
      S._gateTries = (S._gateTries || 0) + 1;
      // 1s while it might still be booting, 5s once it plainly is not.
      if (S._gateTries === 4) {
        clearInterval(S._gateTimer);
        S._gateTimer = setInterval(poll, 5000);
      }
    }
    paintGate();
  };
  S._gateTimer = setInterval(poll, 1000);
}

function bindGate() {
  if (S._gateBound) return;
  S._gateBound = true;
  const langs = $("auth-langs");
  if (langs) langs.onclick = (e) => {
    const b = e.target.closest("[data-lang]");
    if (b) setLang(b.dataset.lang);
  };
  const go = $("gate-go");
  if (go) go.onclick = () => gateActivate();
  const key = $("gate-key");
  if (key) key.addEventListener("keydown", (e) => { if (e.key === "Enter") gateActivate(); });
  const free = $("gate-free");
  if (free) free.onclick = () => licenseSessionEnter("freemium");
  const retry = $("gate-retry");
  if (retry) retry.onclick = async () => {
    retry.disabled = true;
    S._gateTries = 0;
    paintGate();
    /* "Try again" has to reach the thing that is actually broken.
       This screen appears for a licence that could not be READ, and
       by far the commonest reason is an engine that is not running -
       so the request that matters is the one that lets the desk start
       it again. /api/meta is where that lives, and it is deliberately
       the same call a page load makes, because they are the same
       request: a person saying "go on, then". */
    try { await API.get("/api/meta"); } catch { /* the licence read below reports it */ }
    const lic = await fetchLicense();
    if (lic) S._gateLic = lic; else S._gateTries = 4;
    retry.disabled = false;
    paintGate();
  };
}

async function gateActivate() {
  const err = $("gate-err");
  const btn = $("gate-go");
  const key = String($("gate-key")?.value || "").trim();
  if (!key) { if (err) err.textContent = I18N.t("lic.need_key"); return; }
  if (btn) btn.disabled = true;
  if (err) err.textContent = "";
  try {
    const r = await API.post("/api/license/activate", { key });
    if (!r.ok) {
      if (err) err.textContent = licErrText(r.error, r);
      return;
    }
    const lic = r.license || r.data || {};
    toast(I18N.t("lic.activated") + " · " + planLabel(lic));
    await licenseSessionEnter("auto", lic);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function licenseSessionEnter(mode, lic) {
  const err = $("gate-err");
  const r = await API.post("/api/auth/license-session", { mode });
  if (!r.ok) {
    const text = r.error === "engine_offline" ? I18N.t("lic.err_engine") : licErrText(r.error, r);
    if (err && !$("auth").classList.contains("hidden")) err.textContent = text;
    else toast(text);
    return;
  }
  API.setToken(r.data.token);
  S.user = r.data.user;
  S.license = r.license || lic || null;
  if (S._gateTimer) { clearInterval(S._gateTimer); S._gateTimer = null; }
  await enterDesk();
}

function lockedUpgradeCard(feat) {
  return `<div class="card st-upload locked-feature">
    <div class="lock-ico">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 118 0v3"/>
      </svg>
    </div>
    <h3>${I18N.t("lock." + feat + "_title")}</h3>
    <p class="sub">${I18N.t("lock." + feat)}</p>
    <button class="btn block" data-go-upgrade type="button">${I18N.t("lic.upgrade_cta")}</button>
  </div>`;
}

function bindUpgradeLinks(root) {
  (root || document).querySelectorAll("[data-go-upgrade]").forEach((b) => {
    b.onclick = () => show("upgrade");
  });
}

function authErrorText(code) {
  const map = {
    invalid: "auth.invalid",
    identity: "auth.identity",
    weak_password: "auth.weak_password",
    otp: "auth.otp",
    owner_gmail: "errors.owner_gmail",
    already_initialized: "errors.generic",
    already_registered: "auth.already",
    pass_mismatch: "auth.pass_mismatch",
    mx: "auth.mx",
    phone_prefix: "auth.phone_prefix",
    rate: "auth.rate",
    first_run: "auth.first_run_need",
    need_fields: "auth.need_fields",
    username: "auth.username",
    need_channel: "auth.need_channel",
    already_registered: "auth.already",
  };
  return I18N.t(map[code] || "errors.generic");
}
async function enterDesk() {
  S._leaving = false;
  if (S._gateTimer) { clearInterval(S._gateTimer); S._gateTimer = null; }
  $("auth").classList.add("hidden");
  $("desk").classList.remove("hidden");
  setShell("desk");
  await loadAccountSettings();
  bindChrome();
  bindHostBridge();
  setMenu(false);
  $("btn-lang").onclick = async () => {
    const order = ["en", "fa", "ar"];
    await setLang(order[(order.indexOf(I18N.lang) + 1) % 3]);
  };
  $("btn-kill").onclick = async () => {
    const armed = !S.snap?.kill_switch;
    const r = await API.post("/api/kill", { armed });
    if (r && r.ok === false) { toast(errText(r)); return; }
    /* Straight away, from the state we just asked for, rather than
       waiting for the snapshot poll to come back and tell us what we
       already know: on the intelligence page this is the difference
       between the notice appearing on the press and appearing a
       second later. refresh() below still runs and still agrees. */
    if (S.snap) S.snap.kill_switch = armed;
    noteKillSwitch(armed);
    await refresh(false);
  };
  const flatHdr = $("btn-flat");
  if (flatHdr) flatHdr.onclick = () => flattenAll("header");
  const rf = $("btn-refresh");
  if (rf) rf.onclick = () => hardRefresh();
  const rs = $("btn-restart");
  if (rs) rs.onclick = () => restartSystem();
  const lo = $("btn-logout");
  if (lo) lo.onclick = () => logout();
  loadPlans();
  const q = new URLSearchParams(location.search);
  if (q.get("paid") === "ok") showPayResult(true);
  if (q.get("paid") === "fail") showPayResult(false);
  S.live = new LiveSocket(onLive);
  S.live.connect();
  startEngineWatch();
  probeEngine();
  const logs = await API.get("/api/logs?limit=200");
  S.logs = logs.data || [];
  await refresh(true);
  if (!S._poll) {
    S._poll = setInterval(() => { if (!typing()) refresh(false); }, 12000);
  }
  /* The news reminder watches the economic calendar whether or not the
     calendar page is open - a reminder you have to be looking at is not
     a reminder. It only ever raises a notification, and the switch on
     that page stops it completely. */
  try { if (typeof Calendar !== "undefined") Calendar.startReminder(); } catch (e) { /* never break the desk over a toast */ }
  /* The economic week, before anybody opens the calendar.
     It comes off this machine's disk when it is fresh, so the usual
     cost is nothing; when it is not, the request is made here rather
     than in front of a trader staring at an empty grid. */
  try { if (typeof Calendar !== "undefined" && Calendar.warm) Calendar.warm(); } catch (e) { /* offline is not a failure */ }
  /* The update notice, once per launch. After the desk is painted and
     the first poll has been and gone, so it lands on a working screen
     rather than over a loading one - and never in a way that can stop
     the desk from opening. */
  try { maybeShowUpdateNotice(); } catch (e) { /* never block the desk over a notice */ }
}

function welcomeIsMobile() {
  return window.matchMedia("(max-width: 820px)").matches;
}
function welcomeSrcList() {
  const mobile = welcomeIsMobile();
  const primary = mobile
    ? ["assets/welcome/mobile.mp4", "assets/welcome/mobile.webm", "assets/welcome/intro-mobile.mp4"]
    : ["assets/welcome/desktop.mp4", "assets/welcome/desktop.webm", "assets/welcome/intro-desktop.mp4"];
  return primary.concat(["assets/welcome/intro.mp4", "assets/welcome/intro.webm", "assets/welcome/welcome.mp4"]);
}
async function playWelcome() {
  const wrap = $("welcome");
  if (!wrap) return;
  const vid = $("welcome-vid");
  const skip = $("welcome-skip");
  const soundBtn = $("welcome-sound");
  /* Turned off in personalisation. The curtain stays - it is what
     covers the desk being built - but it stays plain, nothing is
     fetched, and the two controls that only make sense over a film
     are taken away rather than left to be pressed. */
  if (!introOn()) {
    wrap.classList.add("no-clip");
    if (vid) { vid.hidden = true; try { vid.removeAttribute("src"); } catch (e) { /* */ } }
    if (skip) skip.hidden = true;
    if (soundBtn) soundBtn.hidden = true;
    return;
  }
  let settled = false;
  let safety = 0;
  return new Promise((resolve) => {
    /* The clip is over - but the curtain STAYS UP.

       This used to fade the overlay out and hide it here, and that was
       the flash the trader reported. boot() only starts building the
       next screen after this promise settles, and the first thing it
       does is await a network call, so the fade revealed the bare
       shell: no nav, no cards, the page's own background, for as long
       as the engine took to answer. Then the desk appeared on top of
       it. A loading screen that ends before the thing it is covering
       exists is not a loading screen.

       dismissWelcome() lifts it, and boot calls that only once the gate
       or the desk is actually painted. */
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(safety);
      try { clearInterval(stall); } catch (e) { /* not armed yet */ }
      /* Paused, not torn down. Clearing src makes the element blank
         and the overlay drops to a flat colour - a second, smaller
         flash in the middle of the one being fixed. The last frame
         stays on screen and the element is released in
         dismissWelcome, after the fade has covered it. */
      try { if (vid) vid.pause(); } catch (e) { /* already gone */ }
      resolve();
    };
    if (skip) {
      skip.textContent = I18N.t("welcome.skip");
      skip.onclick = done;
    }
    const unmute = () => {
      if (!vid) return;
      vid.muted = false;
      vid.volume = 1;
      const p = vid.play();
      if (p && p.catch) p.catch(() => {});
      wrap.classList.remove("is-muted");
      if (soundBtn) soundBtn.hidden = true;
    };
    if (soundBtn) {
      soundBtn.setAttribute("aria-label", I18N.t("welcome.sound"));
      soundBtn.onclick = (e) => { e.stopPropagation(); unmute(); };
    }
    wrap.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#welcome-skip")) return;
      unmute();
    });
    if (!vid) { resolve(); return; }
    const sources = welcomeSrcList();
    let i = 0;
    /* A ceiling, and a stall watchdog underneath it.

       The ceiling used to be two minutes. That is not a safety net, it is
       a hostage situation: boot() awaits this promise before it reads the
       licence, so anything that stops the clip from ENDING - a codec the
       machine does not have, a half-written file, a frame pipeline that
       never starts in a kiosk shell - left the desk behind a black
       rectangle for 120 seconds with a Skip button as the only way out.
       Measured on the static build, which is where it bites hardest: the
       desk simply never arrived.

       So: 15s absolute, and separately a watchdog that gives up if
       currentTime has not advanced for 4s while the clip is supposedly
       playing. The watchdog is the one that matters - a stall is not a
       slow clip, and waiting out the whole duration for it is just the
       old bug with a smaller number. */
    const WELCOME_CEILING_MS = 15000;
    const WELCOME_STALL_MS = 4000;
    let lastTime = -1;
    let stall = 0;
    const watchStall = () => {
      clearInterval(stall);
      stall = setInterval(() => {
        if (settled) { clearInterval(stall); return; }
        const t = vid && isFinite(vid.currentTime) ? vid.currentTime : 0;
        if (t > lastTime + 0.05) { lastTime = t; return; }
        clearInterval(stall);
        done();
      }, WELCOME_STALL_MS);
    };
    const armSafety = () => {
      const natural = (vid.duration && isFinite(vid.duration) ? vid.duration : 12) * 1000 + 900;
      clearTimeout(safety);
      safety = setTimeout(done, Math.min(natural, WELCOME_CEILING_MS));
      watchStall();
    };
    const tryPlay = () => {
      if (settled) return;
      /* No clip on disk is not a reason to show the trader an
         unpainted desk. The curtain stays, plain, and lifts with
         everything else. */
      if (i >= sources.length) { resolve(); return; }
      const src = sources[i++];
      vid.onerror = () => tryPlay();
      vid.onended = done;
      vid.onloadedmetadata = () => armSafety();
      vid.playsInline = true;
      vid.setAttribute("playsinline", "");
      vid.setAttribute("webkit-playsinline", "");
      vid.preload = "auto";
      vid.controls = false;
      vid.volume = 1;
      vid.muted = false;
      vid.src = src;
      vid.load();
      const go = vid.play();
      if (go && go.then) {
        go.then(() => {
          wrap.classList.remove("is-muted");
          if (soundBtn) soundBtn.hidden = true;
          armSafety();
        }).catch(() => {
          vid.muted = true;
          const again = vid.play();
          if (again && again.then) {
            again.then(() => {
              wrap.classList.add("is-muted");
              if (soundBtn) soundBtn.hidden = false;
              armSafety();
            }).catch(() => tryPlay());
          } else tryPlay();
        });
      }
    };
    tryPlay();
    safety = setTimeout(done, WELCOME_CEILING_MS);
  });
}

/**
 * Lift the loading curtain, once there is something behind it.
 *
 * Deliberately separate from playWelcome. The clip finishing and the
 * desk being ready are two different events, and the overlay has to
 * wait for the later of them or the trader sees the gap between.
 *
 * The two frames are not superstition. Setting .hidden on the screen
 * that was just rendered is not enough: the browser has been handed
 * new markup but has not painted it yet, so lifting the curtain in the
 * same task can still show one frame of nothing. One frame to let the
 * layout happen, one to let it paint, then the fade.
 */
/* How long the curtain may wait for a desk that is not arriving. Long
   enough for a slow engine to answer, short enough that a broken boot
   is a visible broken desk rather than a frozen splash. */
const WELCOME_HOLD_MS = 8000;
let welcomeLifted = false;
async function dismissWelcome() {
  if (welcomeLifted) return;
  welcomeLifted = true;
  const wrap = $("welcome");
  if (!wrap || wrap.hidden) return;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  wrap.classList.add("out");
  await new Promise((r) => setTimeout(r, 700));
  wrap.hidden = true;
  wrap.classList.remove("out");
  // Now the element can go: it is off screen, and a decoded video left
  // in the page costs memory for the rest of the session.
  const vid = $("welcome-vid");
  try { if (vid) { vid.pause(); vid.removeAttribute("src"); vid.load(); } } catch (e) { /* */ }
}

/* ---------------------------------------------------------------- update --
   Did AURION just update, and what should the trader see because of it?

   Three separate things were wrong here.

   The key screen appeared after every update even for a premium machine.
   That was not a licence fault: fetchLicense() gives up after a single
   failed call, and immediately after an update the engine is still
   restarting, so the one call fails, boot reads "no licence" and falls
   through to the gate. The gate's own poll then succeeds a second later and
   prints "premium active" underneath the key box - which is exactly the
   contradiction that was reported, and why "continue free" let the trader
   straight in with premium working.

   Second, nothing ever said the update had worked.

   Third, a first install must not claim to be an update. We only know an
   update happened if we have seen a DIFFERENT version on this machine
   before; with nothing recorded, this is a fresh install and stays silent. */
const LS_SEEN_VERSION = "aurion.seenVersion";

function updateCheck(version) {
  if (!version) return { updated: false, from: "" };
  let seen = "";
  try { seen = localStorage.getItem(LS_SEEN_VERSION) || ""; } catch (e) { /* */ }
  try { localStorage.setItem(LS_SEEN_VERSION, version); } catch (e) { /* */ }
  // No record at all = first run on this machine, not an update.
  return { updated: Boolean(seen) && seen !== version, from: seen };
}

/* The desk's only update check.
 *
 * There were two, against two different servers. The licence box's
 * "check for updates" asked the engine for a GitHub releases lookup,
 * which reads `license.github_repo` from the config. On a customer's
 * machine that key is not set, so the engine answered
 * {configured:false} and the desk printed "You are on the latest
 * published build" beside it: a reassurance about a check that never
 * happened. Even configured, it compares a public release tag, which
 * is not the channel the product actually updates from - that is
 * `update_server_url`, reached through /api/system/update/check, and
 * the only one that can produce a changelog, a file manifest, a
 * backup and an install.
 *
 * So there is one check now, it is the real one, and all three callers
 * - the licence box, the Update section and the About page - come
 * through here. They differ only in how much of the answer they show.
 */
async function checkForUpdate() {
  try {
    const r = await API.post("/api/system/update/check", {});
    if (!r || !r.ok) {
      return {
        ok: false,
        error: (r && r.error) || "",
        reset_at: (r && r.reset_at) || "",
        retry_after_seconds: r && r.retry_after_seconds,
        rate_limit: r && r.rate_limit,
        /* The last answer that did work, so a temporary failure does
           not blank out what this desk is running. */
        lastKnown: (r && r.last_known) || null,
      };
    }
    const latest = r.latest || null;
    return {
      ok: true,
      available: Boolean(r.update_available),
      version: (latest && latest.version) || "",
      lastCheck: r.last_check || "",
      /* No tagged release behind the offer, so no release notes and
         usually no change of version number. Carried out so the card
         can say so instead of leaving two blanks to be read as bugs. */
      unpublished: Boolean(r.unpublished),
      latest,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e || "") };
  }
}

/* The one-line form of that answer, for the two places that report an
 * update without being able to install one. */
/**
 * What a failed check should actually say.
 *
 * "github_rate_limited" is a true statement and useless advice. The
 * limit is 60 requests an hour counted per IP address, so the trader
 * may not even have spent it themselves, and the only facts that help
 * are that it is temporary, when it clears, and that a token removes
 * the ceiling entirely.
 */
function updateErrorText(res) {
  if (!res || res.ok) return "";
  if (res.error !== "github_rate_limited") return res.error || I18N.t("upd.error");
  let text = I18N.t("upd.rate_limited");
  if (res.reset_at) {
    const when = new Date(res.reset_at);
    if (!Number.isNaN(when.getTime())) {
      text += " " + I18N.t("upd.rate_retry").replace("{time}",
        when.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }));
    }
  }
  /* There used to be a third sentence here, suggesting a GitHub token.
     The panel no longer takes one and the updater no longer needs one,
     so advice to go and set one would send the reader looking for a
     field that is not there. When it clears is the whole of the
     actionable truth now. */
  return text;
}

/**
 * What a user can usefully DO about an update that failed.
 *
 * Asked for directly: "when an update hits an internet problem or any
 * other problem, put a try-again option, or get it updated anyway, or
 * cancel the update - choose the right option for the error."
 *
 * The right option is not the same for every error, which is the
 * whole point. The screen used to print a code and stop, so a dropped
 * Wi-Fi connection and a server that was never configured ended the
 * same way: a dead end with nothing to press. Pressing retry against
 * a misconfiguration is just as useless as having no retry against a
 * blip, so each error is sorted into one of three kinds.
 *
 *   retry     something that may well work on a second attempt - the
 *             connection dropped, the server was briefly unwell, the
 *             archive did not come down. Offer it, and offer cancel.
 *   wait      GitHub's rate limit. Retrying immediately cannot work
 *             and the reply says when it clears, so the button is
 *             offered with that time attached rather than inviting a
 *             pointless press.
 *   blocked   nothing the user presses here can change the outcome:
 *             no update server configured, the release does not
 *             exist, repair needs a source it does not have. Only a
 *             way out is offered - a retry button would be a lie.
 *
 * A PART-APPLIED install overrides all of it. Some files are new and
 * some are old, which is a worse state than either end, so finishing
 * is always offered however the failure is otherwise classified -
 * including when it is blocked, because the files already written
 * came from somewhere and the half-state has to be resolvable.
 */
const UPDATE_RETRY_ERRORS = new Set([
  "network_error",
  "server_error",
  "fetch_failed",
  "timeout",
  "download_failed",
  "repair_failed",
]);

const UPDATE_BLOCKED_ERRORS = new Set([
  "update_server_not_configured",
  "no_server",
  "update_not_found",
  "repair_needs_github",
  "repair_no_files",
]);

function updateFailureKind(res) {
  const code = String((res && res.error) || "").trim();
  if (code === "github_rate_limited") return "wait";
  if (UPDATE_BLOCKED_ERRORS.has(code)) return "blocked";
  if (UPDATE_RETRY_ERRORS.has(code)) return "retry";
  /* The default is retry, deliberately.
     The codes above are the ones the updater names on purpose;
     everything else arrives as whatever an exception happened to say,
     and those are overwhelmingly transient - a socket closed, a file
     busy, a disk that was briefly unavailable. Treating an unknown
     failure as permanent leaves the user with no way forward over a
     message nobody wrote, which is the complaint being fixed. An
     unnecessary retry button costs one wasted press; a missing one
     costs the update. */
  return "retry";
}

function updateSummaryHtml(res) {
  if (!res.ok) {
    return `<span class="err">${esc(I18N.t("upd.error"))} \u2014 ${esc(updateErrorText(res))}</span>`;
  }
  if (!res.available) {
    return `<span class="ok">${icon("check")} ${esc(I18N.t("upd.uptodate"))}${
      res.version ? " \u2014 " + esc(res.version) : ""}</span>`;
  }
  return `<span>${icon("spark")} ${esc(I18N.t("upd.available"))}${
    res.version ? ": " + esc(res.version) : ""}</span>`;
}

/** Ask for the licence more than once; the engine may still be starting. */
async function fetchLicenseSettled(tries, waitMs) {
  const n = tries || 6;
  const wait = waitMs || 700;
  for (let i = 0; i < n; i++) {
    const lic = await fetchLicense();
    if (lic) return lic;
    S._gateTries = (S._gateTries || 0) + 1;
    if (i < n - 1) await new Promise((r) => setTimeout(r, wait));
  }
  return null;
}

/**
 * Install an update behind a screen that says what is happening.
 *
 * Before this, pressing install disabled a button, left the desk looking
 * idle for however long the download took, and then offered a "restart"
 * button that the user had to find and press - after which the page
 * navigated away on a three and a half second timer and hoped the engine
 * had come back. Two faults came out of that hope. A desk that reloaded
 * early got the service worker's cached index.html, whose language token
 * still matched the cached pack, so every string the update had just
 * added rendered as its own key. And an install that failed part way
 * reported a bare error code next to a button that was still waiting.
 *
 * So: one screen, four steps, no button to find. It installs, restarts,
 * then WAITS for the engine to answer before reloading - which is both
 * the honest thing to show and the fix for the stale pack, because the
 * reload now happens against a server that can serve the new one.
 *
 * Returns true when the page is on its way out, so the caller stops.
 */
async function runUpdateInstall(upd) {
  const steps = [
    ["download", I18N.t("upd.inst_download")],
    ["write", I18N.t("upd.inst_write")],
    ["restart", I18N.t("upd.inst_restart")],
    ["wait", I18N.t("upd.inst_wait")],
  ];
  const host = document.createElement("div");
  host.className = "upd-install";
  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  const count = Number((upd && upd.files && upd.files.length) || 0);
  host.innerHTML = `
    <div class="upd-install-card">
      <div class="upd-install-spin" aria-hidden="true"></div>
      <h2 class="upd-install-title">${esc(I18N.t("upd.inst_title"))}</h2>
      <p class="upd-install-ver">
        <bdi class="mono">${esc(updateStamp(upd))}</bdi>${
        /* The stamp is latin and the sentence beside it may be Persian or
           Arabic. Run together they reorder into nonsense, so the stamp is
           isolated and only the stamp is monospaced - a proportional
           sentence set in mono spaces its Persian letters wrongly. */
        count ? ' <span class="upd-install-count">\u2014 '
          + esc(I18N.t("upd.inst_changed", { n: fmtNum(count, 0) })) + "</span>" : ""}</p>
      <div class="upd-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100">
        <div class="upd-bar-fill"></div>
      </div>
      <p class="upd-bar-line">
        <span class="upd-bar-phase">${esc(I18N.t("upd.inst_phase_download"))}</span>
        <span class="upd-bar-count mono"></span>
      </p>
      <ol class="upd-install-steps">${
        steps.map(([id, label]) => `<li data-step="${id}"><span class="upd-step-dot"></span>${esc(label)}</li>`).join("")
      }</ol>
      <p class="sub upd-install-note">${esc(I18N.t("upd.inst_note"))}</p>
      <div class="upd-install-msg" hidden></div>
    </div>`;
  document.body.appendChild(host);

  const stepEl = (id) => host.querySelector(`[data-step="${id}"]`);
  const mark = (id, state) => {
    const el = stepEl(id);
    if (!el) return;
    el.classList.remove("doing", "done", "failed");
    if (state) el.classList.add(state);
  };
  const say = (html, bad) => {
    const box = host.querySelector(".upd-install-msg");
    if (!box) return;
    box.hidden = false;
    box.className = "upd-install-msg" + (bad ? " err" : "");
    box.innerHTML = html;
  };
  const stop = () => {
    host.classList.add("is-failed");
    host.querySelector(".upd-install-spin")?.remove();
    stopPolling();
  };

  const bar = host.querySelector(".upd-bar");
  const fill = host.querySelector(".upd-bar-fill");
  const phaseEl = host.querySelector(".upd-bar-phase");
  const countEl = host.querySelector(".upd-bar-count");

  /**
   * Move the bar.
   *
   * `pct` of null means "working, but the length is not knowable" -
   * fetching a single archive gives no byte count worth showing - and
   * the bar says so by sweeping rather than by inventing a number that
   * creeps forward on a timer. Every other state is a real ratio of
   * files written to files to write.
   */
  const setBar = (pct, phase, count) => {
    if (!bar) return;
    const known = pct !== null && pct !== undefined;
    bar.classList.toggle("is-sweeping", !known);
    if (known) {
      const v = Math.max(0, Math.min(100, Math.round(pct)));
      if (fill) fill.style.inlineSize = v + "%";
      bar.setAttribute("aria-valuenow", String(v));
      if (countEl) countEl.textContent = I18N.t("upd.inst_pct", { pct: fmtNum(v, 0) });
    } else {
      if (fill) fill.style.inlineSize = "";
      bar.removeAttribute("aria-valuenow");
      if (countEl) countEl.textContent = count || "";
    }
    if (phase && phaseEl) phaseEl.textContent = phase;
    if (known && count && countEl) countEl.textContent = count;
  };

  /* The apply is one request that does not stream, so the figures come
     from asking the server what it is up to while it works. */
  let pollTimer = 0;
  const stopPolling = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; } };
  const startPolling = () => {
    pollTimer = setInterval(async () => {
      let p;
      try {
        const r = await API.get("/api/system/update/progress");
        p = r && r.ok ? r.data : null;
      } catch (e) { p = null; }
      if (!p || !p.active) return;
      if (p.phase === "download") {
        /* The one number that is true during this phase: how much has
           come down so far. Nothing can say how much is left, so
           nothing pretends to - the bar sweeps and the count rises. */
        const got = Number(p.bytes) || 0;
        setBar(null, I18N.t("upd.inst_phase_download"), got ? fmtBytes(got) : "");
        return;
      }
      if (p.phase === "apply") {
        const total = Number(p.total) || 0;
        const done = Number(p.done) || 0;
        setBar(total ? (done / total) * 100 : null, I18N.t("upd.inst_phase_apply"),
          total ? I18N.t("upd.inst_of", { n: fmtNum(done, 0), total: fmtNum(total, 0) }) : "");
        if (done > 0) mark("download", "done");
      }
    }, 450);
  };

  /* Nothing here is cancellable once files start being replaced, so the
     screen does not pretend otherwise by offering a close button. */
  mark("download", "doing");
  setBar(null, I18N.t("upd.inst_phase_download"), "");
  startPolling();
  let ar;
  try {
    ar = await API.post("/api/system/update/apply", { update_id: upd.id });
  } catch (err) {
    ar = { ok: false, error: String((err && err.message) || err || "") };
  }

  stopPolling();

  if (!ar || !ar.ok) {
    mark("download", "failed");
    /* Freeze the bar where the work actually stopped. Filling it to
       100% on a failure says the opposite of what happened, and this
       is precisely the case where the user needs to know how far it
       got - a part-applied install is a real state of the machine. */
    const stoppedAt = Number(ar && ar.applied_count) || 0;
    const outOf = stoppedAt + (Number(ar && ar.remaining) || 0);
    setBar(outOf ? (stoppedAt / outOf) * 100 : 0, I18N.t("upd.install_failed"),
      outOf ? I18N.t("upd.inst_of", { n: fmtNum(stoppedAt, 0), total: fmtNum(outOf, 0) }) : "");
    host.classList.add("is-bad");
    stop();
    /* The same sentence the check box would give, so a rate limit reads
       as a rate limit here too rather than as "install_failed:
       github_rate_limited". */
    const why = updateErrorText({ ok: false, ...(ar || {}) }) || (ar && ar.error) || "";
    const partial = ar && ar.applied_count
      ? `<p class="sub">${esc(I18N.t("upd.install_partial", {
          /* Localised like every other figure on the desk: a Persian
             sentence that reads "۱۵:۱۲" and "12" in the same breath
             looks like two different programs talking. */
          n: fmtNum(ar.applied_count, 0),
          total: fmtNum(ar.applied_count + (ar.remaining || 0), 0),
        }))}</p>`
      : "";
    /* ...and what to do about it. See updateFailureKind: the actions
       follow the error, so a dropped connection offers another go and
       a server that was never configured does not pretend one would
       help. */
    const kind = updateFailureKind(ar);
    const stuckPartway = Boolean(ar && ar.applied_count);
    const canRetry = kind !== "blocked" || stuckPartway;
    const retryLabel = kind === "wait"
      ? I18N.t("upd.err_retry_later")
      : (stuckPartway ? I18N.t("upd.err_finish") : I18N.t("upd.err_retry"));
    const buttons = `
      <div class="upd-install-acts">
        ${canRetry ? `<button type="button" class="btn primary" data-upd-retry>${esc(retryLabel)}</button>` : ""}
        <button type="button" class="btn" data-upd-cancel>${
          esc(I18N.t(stuckPartway ? "upd.err_cancel_partial" : "upd.err_cancel"))}</button>
      </div>`;
    say(`<p class="err">${esc(I18N.t("upd.install_failed"))} \u2014 ${esc(why)}</p>${partial}${buttons}`, true);

    return await new Promise((resolve) => {
      const done = (value) => { host.remove(); resolve(value); };
      host.querySelector("[data-upd-cancel]")?.addEventListener("click", async () => {
        /* A cancel that leaves files half-replaced is not a cancel,
           and saying nothing about it would let a trader walk away
           from a desk running two versions at once. The install is
           still abandoned if they insist - it is their machine - but
           not silently.

           Through askConfirm, never window.confirm: a browser dialog
           ignores the theme, cannot be read right to left, and can
           be suppressed outright by the host. */
        if (stuckPartway) {
          const sure = await askConfirm({
            title: I18N.t("upd.install_failed"),
            body: I18N.t("upd.err_cancel_partial_confirm"),
            ok: I18N.t("upd.err_cancel_partial"),
            cancel: I18N.t("upd.err_finish"),
            danger: true,
          });
          if (!sure) return;
        }
        done(false);
      });
      host.querySelector("[data-upd-retry]")?.addEventListener("click", async () => {
        host.remove();
        /* Straight back into the same install. The apply skips every
           file that already matches, so a retry after a part-applied
           failure picks up where it stopped rather than starting the
           download again. */
        resolve(await runUpdateInstall(upd));
      });
    });
  }

  /* The check leaves out every file that already matches, so an install
     with nothing to do means this desk is current. Say so and leave the
     machine alone - no backup, no restart. */
  if (ar.already_current) {
    mark("download", "done");
    setBar(100, I18N.t("upd.already_current"), "");
    stop();
    say(`<p class="ok">${icon("check")} ${esc(I18N.t("upd.already_current"))}</p>`);
    setTimeout(() => host.remove(), 2600);
    return false;
  }

  mark("download", "done");
  mark("write", "done");
  setBar(100, I18N.t("upd.inst_phase_apply"), "");

  /* The files are on disk - and on their own that changes nothing.

     This used to stop here, with a tidy "installed, restart when you
     like" and two buttons. The reasoning was that a trading desk should
     not take itself down unasked. What it produced, reported from the
     field, was worse than an unwanted restart: the engine is a service
     behind this page, closing the window does not stop it, and Python
     holds the modules it imported for the life of the process. So the
     files were new, the screen said installed, and the desk went on
     running the old code - answering with a bug that had been fixed two
     releases earlier. An update that does not take effect is not an
     update, and "later" in practice meant "never".

     The install now finishes the job: the apply schedules the restart
     and this screen follows it through to the engine coming back and
     then checks that what came back is actually the new build. */
  if (ar.restarting) {
    host.querySelector(".upd-install-spin")?.remove();
    try { toast(I18N.t("upd.inst_toast_done")); } catch (e) { /* */ }
    return await finishUpdateRestart(host, upd, { scheduled: true });
  }

  /* Only when the restart was explicitly declined by the caller. The
     files are down and the process is still the old one, which is a
     real state of the machine and is named as such. */
  host.classList.add("is-installed");
  host.querySelector(".upd-install-spin")?.remove();
  mark("restart", null);
  mark("wait", null);
  const titleEl = host.querySelector(".upd-install-title");
  if (titleEl) titleEl.textContent = I18N.t("upd.inst_installed");

  try { toast(I18N.t("upd.inst_toast_done")); } catch (e) { /* */ }

  const eaLine = ar.ea_changed
    ? `<p class="sub">${esc(I18N.t("ea.changed_by_update", {
        v: String(ar.version || upd.version || ""),
        n: fmtNum((ar.ea_files || []).length || 2, 0),
      }))}</p>`
    : "";
  say(eaLine
    + `<p>${esc(I18N.t("upd.inst_restart_needed"))}</p>`
    + `<div class="upd-install-actions">`
    + `<button class="btn" type="button" id="upd-inst-restart">${icon("refresh")} ${esc(I18N.t("upd.inst_restart_now"))}</button>`
    + `<button class="btn ghost" type="button" id="upd-inst-later">${esc(I18N.t("upd.inst_restart_later"))}</button>`
    + `</div>`
    + `<p class="sub upd-install-later-note">${esc(I18N.t("upd.inst_later_note"))}</p>`);

  const laterBtn = host.querySelector("#upd-inst-later");
  if (laterBtn) laterBtn.onclick = () => {
    /* Deliberately no reload. The new files are on disk but this page
       and the engine behind it are both still the old version, and
       they agree with each other; reloading now would pair a new desk
       with an old engine, which is the one combination nobody has
       tested. Leave it exactly as it is until the restart. */
    host.remove();
  };

  const restartBtn = host.querySelector("#upd-inst-restart");
  if (restartBtn) restartBtn.onclick = () => finishUpdateRestart(host, upd);

  return true;
}

/**
 * Close AURION at the end of an update, so it can open again new.
 *
 * Asked for in these words: "after any update I wanted the whole
 * program to close - the window and everything - shut down, and come
 * back up on the new version". It did not. The relaunch script asked
 * the window to close with a plain taskkill, which is a WM_CLOSE and
 * therefore the same thing as pressing the X - a QUESTION. The shell
 * cancelled it and put the quit confirmation up, so the window stayed
 * open with a modal on it while the desk underneath was stopped, and
 * the page went blank. The only way out was F5.
 *
 * The page is the one part of this that knows an update has just
 * finished and that nobody needs to be asked anything. Posting the
 * shutdown message gives the shell the same path as the X with the
 * question already answered: it saves the window placement, tells the
 * desk, stops the engine and closes. The relaunch script, already
 * running, finds a quiet machine and starts the product from nothing.
 *
 * Returns true when the window has been asked to go - in which case
 * this page has nothing left to do. False in a browser tab, where
 * there is no window and the caller's own ending still applies.
 */
function closeForUpdateRelaunch(host, mark) {
  if (!tellHost({ type: "shutdown", reason: "update" })) return false;
  if (typeof mark === "function") mark("wait", "doing");
  const phaseEl = host ? host.querySelector(".upd-bar-phase") : null;
  if (phaseEl) phaseEl.textContent = I18N.t("upd.inst_closing");
  const msg = host ? host.querySelector(".upd-install-msg") : null;
  if (msg) msg.innerHTML = `<p class="sub">${esc(I18N.t("upd.inst_closing_sub"))}</p>`;
  /* The same curtain the power button uses, for the same reason: the
     feed and the pollers are stopped so they do not spend the
     shutdown painting a red engine light behind it. */
  const veil = showShutdownScreen("update");
  const title = $("sd-title");
  const sub = $("sd-sub");
  if (title) title.textContent = I18N.t("upd.inst_closing");
  if (sub) sub.textContent = I18N.t("upd.inst_closing_sub");
  if (veil) veil.hidden = false;
  return true;
}

/**
 * The second half, once the user says go: restart, wait, come back.
 *
 * Split out from the install so that pressing "Later" and pressing
 * "Restart now" an hour afterwards run exactly the same code, and so
 * the part that must not be skipped - waiting for the engine before
 * reloading, then dropping the stale language packs - has one home
 * rather than two.
 */
async function finishUpdateRestart(host, upd, opts) {
  const bar = host.querySelector(".upd-bar");
  const phaseEl = host.querySelector(".upd-bar-phase");
  const countEl = host.querySelector(".upd-bar-count");
  const msg = host.querySelector(".upd-install-msg");
  const mark = (id, state) => {
    const el = host.querySelector(`[data-step="${id}"]`);
    if (!el) return;
    el.classList.remove("doing", "done", "failed");
    if (state) el.classList.add(state);
  };

  host.classList.remove("is-installed");
  const titleEl = host.querySelector(".upd-install-title");
  /* Two different sentences on purpose: a restart the install is doing
     by itself has to say what it is finishing, because the person did
     not ask for it and is owed the reason. */
  if (titleEl) titleEl.textContent = I18N.t(opts && opts.scheduled ? "upd.inst_restarting" : "upd.inst_restart");
  if (bar) { bar.classList.add("is-sweeping"); bar.removeAttribute("aria-valuenow"); }
  if (countEl) countEl.textContent = "";
  if (phaseEl) phaseEl.textContent = I18N.t("upd.inst_restart");
  if (msg) msg.innerHTML = `<p class="sub">${esc(I18N.t("upd.inst_wait"))}</p>`;
  mark("restart", "doing");

  /* The install already scheduled it, in the same call that wrote the
     files - asking a second time would restart a desk that is in the
     middle of restarting. Only the "Restart now" button, pressed later
     against an install that deferred, has to ask. */
  if (!(opts && opts.scheduled)) {
    try {
      /* `full`, always. This is the end of an update, and an update
         that leaves the desk process, the shell's loaded assemblies
         and the service worker in place has changed the files and not
         the program. The route defaults to the weaker restart for
         everything else that calls it. */
      await API.post("/api/host/restart", { full: true });
    } catch (err) { /* it may well die mid-reply; that IS the restart */ }
  }
  mark("restart", "done");

  /* Inside the AURION window, this is where the page bows out.
     See closeForUpdateRelaunch - the product closes and opens itself
     again, which is what was asked for, and there is no page left to
     wait, verify or reload. In a browser tab there is no window to
     close, so the old ending below still runs. */
  if (closeForUpdateRelaunch(host, mark)) return true;

  mark("wait", "doing");
  if (phaseEl) phaseEl.textContent = I18N.t("upd.inst_wait");
  const back = await waitForEngine(150000);
  if (!back) {
    mark("wait", "failed");
    host.classList.add("is-failed", "is-bad");
    if (bar) bar.classList.remove("is-sweeping");
    if (msg) {
      msg.innerHTML = `<p class="sub">${esc(I18N.t("upd.inst_failed_wait"))}</p>`
        + `<button class="btn" type="button" id="upd-inst-reload">${esc(I18N.t("upd.reload_now"))}</button>`;
      const rb = msg.querySelector("#upd-inst-reload");
      if (rb) rb.onclick = () => reloadFresh(0);
    }
    return false;
  }

  /* Came back - but as which build?

     This is the check that was missing, and its absence is the whole
     reason a customer spent days on a fixed bug. Files on disk and a
     live engine were taken as proof the update had taken effect; they
     are not. The engine reports a fingerprint of the source it actually
     imported and the desk compares it with those files as they are now.
     Only a real disagreement - both sides answered, and differently -
     is reported, because an older engine that cannot answer must not be
     accused of anything. */
  let verdict = await verifyEngineBuild();
  /* Stale, same tree: the update worked and one process did not get
     the message. That is a thing the desk can fix by itself, and it
     used to be the moment it gave up and told the trader to restart
     the whole product - or, as reported, to close the window and open
     it again, which is the same restart with more steps.
     Tried once, automatically, before anything is called an error.
     A different tree is NOT retried: no amount of stopping this
     installation's engine will change a number that belongs to another
     installation. */
  if (verdict.stale && !verdict.differentTree) {
    if (phaseEl) phaseEl.textContent = I18N.t("upd.engine_replacing");
    const swapped = await replaceEngineInPlace();
    if (swapped) verdict = await verifyEngineBuild();
  }
  if (verdict.stale || verdict.differentTree) {
    mark("wait", "failed");
    host.classList.add("is-failed", "is-bad");
    if (bar) bar.classList.remove("is-sweeping");
    if (phaseEl) phaseEl.textContent = I18N.t("upd.engine_stale_title");
    if (msg) {
      /* Restart and Repair are deliberately NOT offered when the cause
         is a second installation: both would run, both would succeed,
         and the number would not move - which is precisely the loop the
         customer was stuck in. Offer them only where they can work. */
      const actionable = !verdict.differentTree;
      msg.innerHTML = `<p class="err">${icon("info")} ${esc(I18N.t("upd.engine_stale_title"))}</p>`
        + engineStaleAdvice(verdict).map((line) => `<p class="sub">${esc(line)}</p>`).join("")
        + `<p class="sub mono">${esc(I18N.t("upd.engine_build", { running: verdict.running, disk: verdict.disk }))}</p>`
        + (verdict.differentTree && verdict.engineDir
            ? `<p class="sub mono">${esc(I18N.t("upd.engine_dirs", { engine: verdict.engineDir, disk: verdict.diskDir }))}</p>`
            : "")
        + (actionable
            ? `<div class="upd-install-actions">`
              /* First, because it is the smallest thing that can work
                 and the only one that does not take the desk down
                 with it. The automatic attempt above has already run,
                 so this one exists for the case where the engine was
                 busy then and is not now. */
              + `<button class="btn" type="button" id="upd-inst-swap">${icon("refresh")} ${esc(I18N.t("upd.engine_replace_btn"))}</button>`
              + `<button class="btn ghost" type="button" id="upd-inst-retry-restart">${esc(I18N.t("upd.inst_restart_now"))}</button>`
              + `<button class="btn ghost" type="button" id="upd-inst-repair">${esc(I18N.t("upd.repair_btn"))}</button>`
              + `</div>`
            : "");
      const swap = msg.querySelector("#upd-inst-swap");
      if (swap) swap.onclick = async () => {
        swap.disabled = true;
        const ok = await replaceEngineInPlace();
        const after = ok ? await verifyEngineBuild() : null;
        if (after && !after.stale && !after.differentTree) {
          try { I18N.clearCache(); } catch (e) { /* */ }
          reloadFresh(0);
          return;
        }
        swap.disabled = false;
        toast(I18N.t("upd.engine_replace_failed"));
      };
      const again = msg.querySelector("#upd-inst-retry-restart");
      if (again) again.onclick = () => {
        host.classList.remove("is-failed", "is-bad");
        finishUpdateRestart(host, upd);
      };
      const rep = msg.querySelector("#upd-inst-repair");
      if (rep) rep.onclick = () => runRepairInstall();
    }
    return false;
  }

  mark("wait", "done");
  if (bar) { bar.classList.remove("is-sweeping"); bar.setAttribute("aria-valuenow", "100"); }
  const fill = host.querySelector(".upd-bar-fill");
  if (fill) fill.style.inlineSize = "100%";
  if (phaseEl) phaseEl.textContent = I18N.t("upd.inst_done");
  /* Safe only here: the engine has answered, so the reload is certain to
     be able to fetch the pack the update just shipped. */
  try { I18N.clearCache(); } catch (e) { /* */ }
  if (msg) msg.innerHTML = `<p class="ok">${icon("check")} ${esc(I18N.t("upd.inst_done"))}</p>`;
  reloadFresh(700);
  return true;
}

/**
 * Poll until the engine answers, or give up.
 *
 * A restart is not instant and is not uniform: the process has to go
 * down, come up, and open its port again. Reloading on a fixed timer
 * races that, and losing the race is what produced a desk full of raw
 * translation keys. So the page waits to be told, not to be timed.
 *
 * Health is deliberately unauthenticated, and the cache is bypassed so
 * that a service worker cannot answer "fine" on the strength of a
 * response it stored before the restart.
 */
async function waitForEngine(budgetMs) {
  const started = Date.now();
  const deadline = started + (budgetMs || 120000);
  /* Give it a moment to actually go down, otherwise the first poll is
     answered by the very process that is about to stop. */
  await new Promise((r) => setTimeout(r, 2500));
  let wentDown = false;
  while (Date.now() < deadline) {
    let alive = false;
    try {
      const res = await fetch("/api/health?t=" + Date.now(), { cache: "no-store" });
      alive = res.ok;
    } catch (e) { alive = false; }
    if (!alive) {
      wentDown = true;
    } else if (wentDown) {
      return true;              // down, then up: this is the new process
    } else if (Date.now() - started > 15000) {
      /* Never observed to drop. Either the restart is not wired up on
         this host or it was quicker than the gap between two polls -
         and in both cases a server that has been answering for fifteen
         seconds is a server the reload can rely on. */
      return true;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

/**
 * Is the engine running the code that is on this disk?
 *
 * The question nobody was asking, and the reason an installation could
 * be updated and broken at the same time. The engine fingerprints the
 * Python source it imported; the backend fingerprints those same files
 * as they are now. Equal means the restart took. Different means the
 * files moved and the process did not.
 *
 * Deliberately conservative: anything it cannot establish - health did
 * not answer, the engine is too old to report a build, the fingerprint
 * could not be taken - comes back as "not stale". A false alarm here
 * would tell a working desk it is broken, which is worse than silence.
 */
/**
 * What to tell someone whose engine is not the files on their disk.
 *
 * The old text was one sentence for every cause: "Restart again, and if
 * it keeps happening use Repair install." A customer followed it
 * exactly, twice, and nothing changed - because Repair install schedules
 * the same restart that had already failed, and the thing in the way was
 * a surviving engine process holding the port. The only cure was a
 * reboot, and no message anywhere said so.
 *
 * So the advice now depends on which of the two states this is:
 *
 *   different tree   two installations, and this desk is updating the
 *                    one you are not running. Restarting is pointless;
 *                    say which folder each side is using.
 *   stale process    an engine from before the update is still bound to
 *                    the port, so the new one cannot start. Say that,
 *                    name the process, and give the cure that works.
 */
function engineStaleAdvice(verdict) {
  const lines = [];
  if (verdict.differentTree && verdict.engineDir && verdict.diskDir) {
    lines.push(I18N.t("upd.engine_stale_tree", { engine: verdict.engineDir, disk: verdict.diskDir }));
    return lines;
  }
  lines.push(I18N.t("upd.engine_stale_body"));
  if (verdict.pid) {
    lines.push(I18N.t("upd.engine_stale_pid", {
      pid: String(verdict.pid),
      since: verdict.startedAt || "?",
    }));
  }
  lines.push(I18N.t("upd.engine_stale_cure"));
  return lines;
}

/**
 * Swap the engine process without restarting the desk.
 *
 * The proportionate cure for "the engine is still running the previous
 * version": one process is replaced, the page stays up, and nothing
 * has to be closed and reopened. The backend does the careful part -
 * persist, ask it to stop, watch the port go quiet, only then start a
 * new one - because starting an engine on top of a survivor is the
 * failure this exists to end.
 *
 * Returns true only when a new engine is answering. Everything else,
 * including "could not stop the old one", is false: the caller must
 * then say so rather than reporting a recovery that did not happen.
 */
async function replaceEngineInPlace() {
  let r;
  try {
    r = await API.post("/api/system/engine/replace", {});
  } catch (err) {
    return false;
  }
  if (!r || !r.ok) return false;
  // Started is not running. The engine imports numpy and friends before
  // it answers anything, so wait for it the same way the restart does.
  return await waitForEngineHealth(90000);
}

/** Poll the engine's own health - not the desk's - until it answers. */
async function waitForEngineHealth(budgetMs) {
  const deadline = Date.now() + (budgetMs || 60000);
  while (Date.now() < deadline) {
    try {
      const res = await fetch("/api/health?t=" + Date.now(), { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && data.build && data.build.online === true) return true;
      }
    } catch (e) { /* the desk's own server is fine; keep asking */ }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

async function verifyEngineBuild() {
  try {
    const res = await fetch("/api/health?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return { stale: false, known: false };
    const data = await res.json();
    const build = (data && data.build) || {};
    return {
      stale: build.restart_required === true,
      known: build.restart_required === true || build.restart_required === false,
      running: String(build.running || ""),
      disk: String(build.disk || ""),
      /* A mismatch has two causes that need opposite actions, and the
         desk used to give one answer for both. different_tree means the
         engine belongs to a second installation on this machine, and no
         restart of THIS one can ever change the number. */
      differentTree: build.different_tree === true,
      engineDir: String(build.engine_dir || ""),
      diskDir: String(build.disk_dir || ""),
      pid: Number(build.pid || 0) || 0,
      startedAt: String(build.started_at || ""),
    };
  } catch (e) {
    return { stale: false, known: false };
  }
}

/**
 * Throw away the browser's copy of the previous version, then reload.
 *
 * Asked for with the update itself: every cache of the old build has
 * to go. The engine's bytecode and the shell's browser cache are
 * cleared on disk (updater.purgeCaches, and the relaunch script for
 * the ones Windows keeps locked), but the PAGE holds two of its own
 * that nothing on disk can reach:
 *
 *   the Cache Storage entries the service worker filled, which it
 *   serves whenever a request fails - so a desk that reloads while
 *   the new engine is still coming up is served last week's app.js
 *   and keeps it;
 *
 *   the service worker registration itself, which outlives the page
 *   and would re-install the same cache a moment later.
 *
 * A cache-busting query string was the whole of the old answer, and
 * it does not touch either of them.
 *
 * Best effort and never blocking: a reload that does not happen is a
 * desk that looks hung, which is worse than a stale stylesheet.
 */
async function dropBrowserCaches() {
  const jobs = [];
  try {
    if (typeof caches !== "undefined" && caches && caches.keys) {
      jobs.push(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
    }
  } catch (e) { /* no Cache Storage here */ }
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(navigator.serviceWorker.getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister()))));
    }
  } catch (e) { /* no worker here */ }
  try { localStorage.removeItem("aurion.view"); } catch (e) { /* */ }
  try { await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* */ }
}

/** Reload onto the new build, with nothing of the old one left in the page. */
function reloadFresh(delayMs) {
  setTimeout(() => {
    dropBrowserCaches().then(
      () => location.replace("/?v=" + Date.now()),
      () => location.replace("/?v=" + Date.now()),
    );
  }, Math.max(0, Number(delayMs) || 0));
}

/**
 * Write every shipped file again, then restart: the repair install.
 *
 * For the desk whose files look right and behave wrong, where the
 * ordinary update truthfully answers "already up to date" and leaves
 * the person exactly where they were. It is slower and bigger than an
 * update and it is confirmed before it runs.
 */
async function runRepairInstall() {
  const yes = await askConfirm({
    title: I18N.t("upd.repair_btn"),
    body: I18N.t("upd.repair_confirm"),
    ok: I18N.t("upd.repair_btn"),
    cancel: I18N.t("common.cancel"),
  });
  if (!yes) return false;

  const host = document.createElement("div");
  host.className = "upd-install";
  /* A way out, asked for by name: a repair rewrites every shipped
     file rather than the few an update differs by, so it is long, and
     until now the only way to stop one was to kill the desk - which
     leaves the half-written installation the repair was meant to
     cure. The button stops it at the next file and puts back
     everything already written; see updater.cancelApply. */
  host.innerHTML = `
    <div class="auth-card upd-card upd-install-card" role="dialog" aria-modal="true">
      <h2 class="upd-install-title">${esc(I18N.t("upd.repair_running"))}</h2>
      <p class="sub upd-install-msg">${esc(I18N.t("upd.repair_wait"))}</p>
      <div class="upd-install-actions">
        <button class="btn ghost" type="button" id="upd-repair-cancel">${esc(I18N.t("upd.repair_cancel"))}</button>
      </div>
    </div>`;
  document.body.appendChild(host);
  const msg = host.querySelector(".upd-install-msg");
  const cancelBtn = host.querySelector("#upd-repair-cancel");
  if (cancelBtn) cancelBtn.onclick = async () => {
    cancelBtn.disabled = true;
    if (msg) msg.textContent = I18N.t("upd.repair_cancelling");
    try { await API.post("/api/system/update/cancel", {}); } catch (e) { /* the repair answers */ }
  };

  let r;
  try {
    r = await API.post("/api/system/update/repair", {});
  } catch (err) {
    r = { ok: false, error: String((err && err.message) || err || "") };
  }

  /* Stopped on request. Not a failure, and nothing is left half
     done, so it says so plainly rather than in the red the failure
     path uses. */
  if (r && r.cancelled) {
    if (cancelBtn) cancelBtn.remove();
    if (msg) msg.innerHTML = `<span class="sub">${esc(I18N.t("upd.repair_cancelled"))}</span>`;
    setTimeout(() => host.remove(), 4000);
    return false;
  }

  if (cancelBtn) cancelBtn.remove();
  if (!r || !r.ok) {
    host.classList.add("is-bad");
    if (msg) {
      msg.innerHTML = `<span class="err">${esc(I18N.t("upd.repair_failed"))} \u2014 ${esc(updateErrorText({ ok: false, ...(r || {}) }) || (r && r.error) || "")}</span>`;
    }
    setTimeout(() => host.remove(), 6000);
    return false;
  }

  /* The repair restarts for the same reason the update does: files that
     nothing re-imports have not been repaired. */
  const titleEl = host.querySelector(".upd-install-title");
  if (titleEl) titleEl.textContent = I18N.t("upd.inst_restart");
  if (msg) msg.textContent = I18N.t("upd.inst_wait");
  const back = await waitForEngine(180000);
  if (!back) {
    if (msg) msg.innerHTML = `<span class="sub">${esc(I18N.t("upd.inst_failed_wait"))}</span>`;
    return false;
  }
  try { I18N.clearCache(); } catch (e) { /* */ }
  if (msg) msg.innerHTML = `<span class="ok">${icon("check")} ${esc(I18N.t("upd.repair_done"))}</span>`;
  reloadFresh(900);
  return true;
}

/**
 * How long THIS build is supported, said on the screen that appears
 * when an update has just been installed.
 *
 * Reported: a desk takes an update and is told nothing about the clock
 * it is now under - the five day rule was only ever mentioned in the
 * settings panel and on the screen that locks the desk, which is the
 * worst possible place to read a deadline for the first time. So the
 * "you are updated" screen carries it.
 *
 * Two cases, and they are different facts:
 *   - a deadline is already running (this machine installed something,
 *     and something newer than it is already published): the moment and
 *     the time left, exactly as the countdown bar states them.
 *   - nothing newer exists, which is the usual case right after an
 *     update: there is no date to invent, so it says what starts the
 *     clock and how long it will then be.
 */
function supportWelcomeHtml() {
  const st = supportLive(null);
  if (st && st.update_available && st.deadline && !st.expired) {
    return `<p class="upd-w-sup is-counting">${icon("hourglass")} <b>${esc(supportLeftText(st))}</b> `
      + `<span>${esc(I18N.t("sup.until", { date: supportMoment(st.deadline) }))}</span></p>`;
  }
  return `<p class="upd-w-sup">${icon("hourglass")} `
    + `${esc(I18N.t("sup.after_update", { n: fmtNum(supportGraceDays(), 0) }))}</p>`;
}

/** "The update worked" - shown to a premium machine, which has no gate. */
async function showUpdateWelcome(version, from) {
  /* Asked for before the card is built, because this screen appears
     during boot - before the first snapshot poll, which is where the
     support status normally arrives from. Without it the one screen
     that is certain to be read after an update would be the one screen
     that could not state the clock. */
  try {
    const sup = await API.get("/api/system/support");
    if (sup && sup.ok && sup.data) S.support = sup.data;
  } catch { /* the rule is the fallback, and it is still true */ }
  return new Promise((resolve) => {
    const host = document.createElement("div");
    host.className = "upd-welcome";
    host.innerHTML = `
      <div class="auth-card upd-card" role="dialog" aria-modal="true" aria-labelledby="upd-w-title">
        <div class="upd-mark" aria-hidden="true">${icon("spark")}</div>
        <h2 id="upd-w-title">${esc(I18N.t("upd.updated_title"))}</h2>
        <p class="lede">${esc(I18N.t("upd.updated_body", { v: version }))}</p>
        ${from ? `<p class="sub mono">${esc(I18N.t("upd.updated_from", { old: from }))}</p>` : ""}
        ${supportWelcomeHtml()}
        <button class="btn block" type="button" id="upd-w-go">${esc(I18N.t("upd.updated_cta"))}</button>
      </div>`;
    document.body.appendChild(host);
    requestAnimationFrame(() => host.classList.add("is-in"));
    const go = () => {
      host.classList.remove("is-in");
      setTimeout(() => { host.remove(); resolve(); }, 220);
    };
    host.querySelector("#upd-w-go").onclick = go;
    host.querySelector("#upd-w-go").focus();
    // Enter works too; this screen has exactly one thing to do.
    host.onkeydown = (e) => { if (e.key === "Enter" || e.key === "Escape") go(); };
  });
}

/* ===================== End of support =============================
 *
 * A published update is supported for five days, and then the build it
 * replaced stops working. The backend owns the decision - it refuses the
 * requests, halts the robot and answers 403 support_expired with the
 * facts attached. Everything below is how that reads on screen.
 *
 * Two states, and they are deliberately different in kind:
 *
 *   grace   - a bar in the corner with the days remaining. It is
 *             dismissible, because nothing is broken yet and a trader
 *             working a position should not be nagged mid-trade. It
 *             comes back on the next load, and it stops being
 *             dismissible in the last day.
 *   expired - a screen over everything, with one thing to do on it.
 *             Not dismissible, no escape key, no close button: the desk
 *             behind it would answer 403 to almost anything anyway, so
 *             letting it be closed would only show a broken desk.
 *
 * The locked screen still offers "close all positions". A maintenance
 * policy must not be able to trap somebody inside a trade.
 */

/* The grace period, as the server last stated it. Five is the policy
   and the fallback; it is read from the status rather than hardcoded so
   the screen and the server can never disagree about the number. */
function supportGraceDays() {
  const n = Number(S.support && S.support.grace_days);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

/** Human date for a deadline, in the reader's own calendar. */
function supportDate(iso) {
  const d = new Date(String(iso || ""));
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString(I18N.locale(), { year: "numeric", month: "short", day: "numeric" });
  } catch { return d.toISOString().slice(0, 10); }
}

/** Date and time, because "Tuesday" is not a deadline - 14:05 is. */
function supportMoment(iso) {
  const d = new Date(String(iso || ""));
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString(I18N.locale(), {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
  } catch { return d.toISOString().slice(0, 16).replace("T", " "); }
}

/**
 * "4 days left", "9 hours left", "12 minutes left".
 *
 * The minutes were missing, and the last hour is exactly when a number
 * that only counts in hours stops being information: "0 hours" sat on
 * screen for sixty minutes and then the desk locked.
 */
function supportLeftText(st) {
  if (!st) return "";
  const ms = Number(st.ms_left);
  const hours = Number(st.hours_left);
  if (Number.isFinite(ms) && ms <= 60 * 60 * 1000) {
    const mins = Math.max(0, Math.ceil(ms / 60000));
    return I18N.t("sup.warn_minutes", { n: fmtNum(mins, 0) });
  }
  if (Number.isFinite(hours) && hours <= 24) {
    return I18N.t("sup.warn_hours", { n: fmtNum(Math.max(0, hours), 0) });
  }
  return I18N.t("sup.warn_days", { n: fmtNum(Math.max(0, Number(st.days_left) || 0), 0) });
}

/**
 * The same status, recomputed against this machine's clock.
 *
 * The server states the deadline once and the poll repeats whatever it
 * last said; between two polls - and for as long as a poll keeps
 * failing - days_left is a number that was true some time ago. The
 * deadline itself is an absolute instant, so the time remaining can be
 * worked out here, every minute, without asking anybody.
 */
function supportLive(st) {
  const base = st || S.support;
  if (!base || !base.deadline) return base || null;
  const dl = Date.parse(String(base.deadline));
  if (!Number.isFinite(dl)) return base;
  const ms = dl - Date.now();
  return {
    ...base,
    ms_left: ms,
    days_left: Math.max(0, Math.ceil(ms / 86400000)),
    hours_left: Math.max(0, Math.ceil(ms / 3600000)),
    expired: ms <= 0,
    supported: ms > 0,
  };
}

/**
 * Keep the countdown counting.
 *
 * Once a minute, which is the resolution the last hour needs and
 * cheaper than anything else on this desk. It is also what makes the
 * lock land ON the deadline rather than on whichever poll happens
 * next: when the clock runs out the screen changes by itself.
 */
function startSupportTicker() {
  if (S._supTick) return;
  S._supTick = setInterval(() => {
    const live = supportLive(null);
    if (!live || !live.deadline) { stopSupportTicker(); return; }
    if (live.expired) {
      stopSupportTicker();
      S.support = live;
      showSupportLock(live);
      return;
    }
    paintSupportBar(live);
    paintSupportPolicyLine();
  }, 60000);
}

function stopSupportTicker() {
  if (S._supTick) { clearInterval(S._supTick); S._supTick = null; }
}

/**
 * One place where every answer carrying a support status arrives.
 *
 * Called from the snapshot poll (which carries it for free) and from the
 * 403 the gate sends when the desk is already locked.
 */
function applySupportState(st) {
  if (!st || typeof st !== "object") return;
  S.support = st;
  /* Trust this machine's clock over the age of the answer: a status
     fetched eleven minutes ago says eleven minutes too much. */
  const live = supportLive(st) || st;
  if (live.expired) { stopSupportTicker(); showSupportLock(live); return; }
  /* The automatic check runs on the server every half hour, so an
     update can appear while the desk is open and the trader is looking
     at something else. The poll is where that news arrives, and the
     once-per-launch guard inside means this cannot nag: if the notice
     was already shown on the way in, nothing happens here. */
  if (live.update_available) {
    try { maybeShowUpdateNotice(); } catch (e) { /* never break the poll */ }
  }
  paintSupportBar(live);
  paintSupportPolicyLine();
  if (live.deadline) startSupportTicker(); else stopSupportTicker();
}

/* ---- the update notice, once per launch ---------------------------
 *
 * Asked for directly: when an update is published and this desk
 * notices it, say so in front of the trader - once each time the app
 * comes up - explain that the current build stops being supported
 * five days later, and say WHEN.
 *
 * Why a modal and not the bar. The warning bar already existed, and it
 * is dismissable, easy to read past, and absent entirely until the
 * poll that carries the support status lands. None of that is wrong
 * for a bar, and all of it is wrong for a deadline that ends with the
 * desk refusing to trade. The bar stays, for the rest of the session;
 * this is the one that cannot be walked past.
 *
 * Once per launch, exactly. Not once per day - a desk left running for
 * a week would never mention it again - and not once ever, which is
 * how a notice becomes wallpaper. sessionStorage is the right store:
 * it is per tab and dies with the window, so closing the app and
 * opening it is a new launch, and an ordinary page reload is not.
 */

/** Has this launch already shown the notice? */
/* Keyed by the build it is about, not by a bare flag.
 *
 * It was once per launch full stop, which answered "do not nag" but
 * also meant that an update appearing an hour into a session - which
 * is the normal case now that the desk checks every half hour - was
 * announced only by a bar at the bottom of the screen. The ask was
 * the opposite: say it WHENEVER one is found.
 *
 * So the record is which build has been announced. A new build is a
 * new thing to say and raises the notice again; the same build does
 * not, however many times the poll re-reads it. Still sessionStorage,
 * so closing the app and opening it says it once more.
 */
function updateNagKey(latest) {
  const v = String((latest && latest.version) || "").trim();
  const d = String((latest && (latest.build_date || latest.published_at)) || "").trim();
  const id = String((latest && latest.id) || "").trim();
  return [v, d, id].filter(Boolean).join("|") || "unknown";
}
function updateNagShown(key) {
  try { return sessionStorage.getItem("aurion.updNag") === key; } catch { return S._updNag === key; }
}
function markUpdateNagShown(key) {
  S._updNag = key;
  try { sessionStorage.setItem("aurion.updNag", key); } catch { /* private mode */ }
}

/**
 * The deadline sentence, which is the part the owner actually asked
 * for: not "support ends five days after publication" but the date.
 *
 * Three states, because all three happen:
 *   counting   a deadline is known - the moment, and the time left.
 *   policy     an update is offered with no publication date, so no
 *              deadline can be computed. The rule is stated instead;
 *              inventing a date would be worse than not having one.
 */
function updateNagDeadlineHtml(st) {
  if (st && st.deadline) {
    return '<p class="upd-nag-dl"><b>' + esc(supportLeftText(st)) + '</b>'
      + '<span>' + esc(I18N.t("sup.until", { date: supportMoment(st.deadline) })) + '</span></p>';
  }
  return '<p class="upd-nag-dl"><span>'
    + esc(I18N.t("sup.policy", { n: fmtNum(supportGraceDays(), 0) })) + '</span></p>';
}

/**
 * Show the notice, if there is something to show and it has not been
 * shown yet this launch.
 *
 * Deliberately quiet about everything that could go wrong: a desk that
 * cannot reach its update server, a non-owner who could not install
 * anyway, a locked desk that is already being told something far more
 * urgent. None of those is a case for a dialog.
 */
async function maybeShowUpdateNotice() {
  /* The lock screen is its own, louder, version of this conversation.
     Two modals about the same deadline is one too many. */
  if (document.getElementById("sup-lock")) return false;
  /* Nothing to install from here without the right to install it, and
     unlike the lock screen an unknown role is a reason to stay quiet:
     this dialog is advice, not a way out of anything, so the one that
     appears before the profile has loaded is better not shown. The
     update state endpoint is owner-only anyway and would 403. */
  if (!(S.user && (S.user.is_owner || S.user.role === "owner" || S.user.role === "admin"))) return false;

  let latest = null;
  let state = null;
  try {
    const st = await API.get("/api/system/update/state");
    if (!st || !st.ok || !st.data || !st.data.update_available || !st.data.latest) return false;
    latest = st.data.latest;
    state = st.data;
  } catch { return false; }

  /* Read AFTER the state is known, because the question is "has this
     build been announced", not "has anything been announced". */
  const key = updateNagKey(latest);
  if (updateNagShown(key)) return false;

  const sup = supportLive(null);
  markUpdateNagShown(key);

  let host = document.getElementById("upd-nag");
  if (!host) {
    host = document.createElement("div");
    host.id = "upd-nag";
    host.className = "modal upd-nag";
    document.body.appendChild(host);
  }
  host.innerHTML = `
    <div class="modal-card upd-nag-card" role="alertdialog" aria-modal="true" aria-labelledby="upd-nag-title">
      <div class="upd-nag-mark" aria-hidden="true">${icon("spark")}</div>
      <!-- The headline leads with the consequence when there is one.
           "A new version is available" is news about the product; "this
           build stops working on Thursday" is news about the reader's
           own desk, and that is the sentence that was asked for. With
           no publication date there is no deadline to lead with, so it
           falls back to the plain announcement rather than inventing
           urgency. -->
      <h3 id="upd-nag-title">${esc(sup && sup.deadline
        ? I18N.t("upd.nag_title_deadline", { n: fmtNum(supportGraceDays(), 0) })
        : I18N.t("upd.nag_title"))}</h3>
      <p class="modal-body">${esc(I18N.t("upd.nag_body"))}</p>
      <dl class="upd-nag-facts">
        <div><dt>${esc(I18N.t("upd.nag_installed"))}</dt>
             <dd><bdi class="mono">${esc(buildTag(S.buildDate, S.buildSeq))}</bdi></dd></div>
        <div><dt>${esc(I18N.t("upd.nag_offered"))}</dt>
             <dd><bdi class="mono">${esc(updateStamp(latest))}</bdi></dd></div>
      </dl>
      ${updateNagDeadlineHtml(sup)}
      <p class="upd-nag-warn">${icon("hourglass")} ${esc(I18N.t("upd.nag_warn", { n: fmtNum(supportGraceDays(), 0) }))}</p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="upd-nag-later">${esc(I18N.t("upd.nag_later"))}</button>
        <!-- Opens the update page rather than installing from here.
             Asked for in those words, and it is the better of the two
             anyway: that page shows the size, the changelog and what
             the install will replace, and it has carried its own
             install button in every state since the offer card was
             shared. A modal is the wrong place to begin something that
             rewrites the installation and restarts it. -->
        <button type="button" class="btn" id="upd-nag-go">${icon("download")} ${esc(I18N.t("upd.nag_open"))}</button>
      </div>
    </div>`;
  host.hidden = false;
  host.classList.add("open");
  document.body.classList.add("modal-open");

  const close = () => {
    host.hidden = true;
    host.classList.remove("open");
    document.body.classList.remove("modal-open");
    host.innerHTML = "";
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    close();
  };
  document.addEventListener("keydown", onKey, true);
  host.onclick = (e) => { if (e.target === host) close(); };

  const later = document.getElementById("upd-nag-later");
  if (later) later.onclick = close;
  const go = document.getElementById("upd-nag-go");
  if (go) go.onclick = () => {
    /* Straight to the update section, which is where the offer, its
       size, its notes and its install button already are. */
    close();
    show("settings");
    setTimeout(() => showSetTab("set-update"), 60);
  };
  void state;
  return true;
}

function paintSupportBar(st) {
  const existing = document.getElementById("sup-bar");
  if (!st || !st.update_available || !st.deadline) {
    if (existing) existing.remove();
    return;
  }
  /* Dismissed for this session - but only while there is more than a
     day left. On the last day the warning has stopped being advice. */
  const urgent = Number.isFinite(Number(st.hours_left)) && Number(st.hours_left) <= 24;
  if (S._supBarOff && !urgent) { if (existing) existing.remove(); return; }

  const html = `
    <div class="sup-bar-ic" aria-hidden="true">${icon("hourglass")}</div>
    <div class="sup-bar-txt">
      <b>${esc(supportLeftText(st))}</b>
      <span class="sub">${esc(I18N.t("sup.warn_body", { date: supportMoment(st.deadline) }))}</span>
    </div>
    <button type="button" class="btn tiny" id="sup-bar-go">${esc(I18N.t("sup.warn_action"))}</button>
    ${urgent ? "" : `<button type="button" class="sup-bar-x" id="sup-bar-x" aria-label="${esc(I18N.t("sup.warn_dismiss"))}">${icon("close")}</button>`}`;

  const bar = existing || document.createElement("div");
  if (!existing) {
    bar.id = "sup-bar";
    bar.className = "sup-bar";
    bar.setAttribute("role", "status");
    document.body.appendChild(bar);
  }
  bar.classList.toggle("is-urgent", urgent);
  bar.innerHTML = html;
  const go = bar.querySelector("#sup-bar-go");
  if (go) go.onclick = () => { show("settings"); setTimeout(() => showSetTab("set-update"), 60); };
  const x = bar.querySelector("#sup-bar-x");
  if (x) x.onclick = () => { S._supBarOff = true; bar.remove(); };
}

/**
 * The update panel's policy line, once there is a date to put in it.
 *
 * The panel stated the rule - "five days after a newer version is
 * published" - and stopped there, so the one thing a trader needed
 * from it, WHEN, was never on screen. While a countdown is running
 * the rule is replaced by the deadline itself: the moment, and the
 * time left, in the place the rule used to sit.
 */
function paintSupportPolicyLine() {
  const el = document.getElementById("upd-policy");
  if (!el) return;
  const st = supportLive(null);
  if (!st || !st.update_available || !st.deadline) {
    el.classList.remove("is-counting");
    el.innerHTML = icon("hourglass") + " " + esc(I18N.t("sup.policy", { n: fmtNum(supportGraceDays(), 0) }));
    return;
  }
  el.classList.add("is-counting");
  el.innerHTML = icon("hourglass")
    + " <b>" + esc(supportLeftText(st)) + "</b> "
    + "<span>" + esc(I18N.t("sup.until", { date: supportMoment(st.deadline) })) + "</span>";
}

/**
 * The desk is out of support. One screen, one way forward.
 *
 * Installing is owner-only on the server, so a trader is told who to ask
 * rather than given a button that will answer 403.
 */
function showSupportLock(st) {
  if (document.getElementById("sup-lock")) return;
  const barEl = document.getElementById("sup-bar");
  if (barEl) barEl.remove();

  /* Install is owner-only on the server, and a trader should be told
     who to ask rather than handed a button that answers 403. But this
     screen can appear before the profile has loaded - the 403 that
     raises it may be the very first request of the session - and an
     unknown role must not read as "not the owner" and strand the one
     person who can fix it. Unknown shows the button; a refusal from
     the server replaces it with the note. */
  const knownRole = Boolean(S.user && S.user.role);
  const isOwner = !knownRole || Boolean(S.user.is_owner || S.user.role === "owner");
  const host = document.createElement("div");
  host.id = "sup-lock";
  host.className = "sup-lock";
  host.setAttribute("role", "alertdialog");
  host.setAttribute("aria-modal", "true");
  host.setAttribute("aria-labelledby", "sup-lock-title");
  host.innerHTML = `
    <div class="sup-lock-card">
      <div class="sup-lock-mark" aria-hidden="true">${icon("lock")}</div>
      <h2 id="sup-lock-title">${esc(I18N.t("sup.eos_title"))}</h2>
      <p class="lede">${esc(I18N.t("sup.eos_body", { n: fmtNum(supportGraceDays(), 0) }))}</p>
      <dl class="sup-lock-facts">
        <div><dt>${esc(I18N.t("sup.eos_installed"))}</dt><dd><bdi class="mono">${esc(S.version || "")}</bdi></dd></div>
        <div><dt>${esc(I18N.t("sup.eos_latest"))}</dt><dd><bdi class="mono">${esc((st && st.latest_version) || I18N.t("sup.eos_latest_head"))}</bdi></dd></div>
        <div><dt>${esc(I18N.t("sup.eos_deadline"))}</dt><dd><bdi>${esc(supportDate(st && st.deadline))}</bdi></dd></div>
      </dl>
      <p class="sup-lock-halt">${icon("shield")} ${esc(I18N.t("sup.eos_halted"))}</p>
      <div class="sup-lock-actions">
        ${isOwner
          ? `<button type="button" class="btn block" id="sup-lock-go">${icon("download")} ${esc(I18N.t("sup.eos_action"))}</button>`
          : `<p class="sup-lock-ask">${esc(I18N.t("sup.eos_owner_only"))}</p>`}
        <button type="button" class="btn block ghost" id="sup-lock-flat">${esc(I18N.t("sup.eos_flatten"))}</button>
      </div>
      <p class="sup-lock-msg" hidden></p>
    </div>`;
  document.body.appendChild(host);
  document.documentElement.classList.add("sup-locked");

  const msgEl = host.querySelector(".sup-lock-msg");
  const say = (text, bad) => {
    if (!msgEl) return;
    msgEl.hidden = false;
    msgEl.className = "sup-lock-msg" + (bad ? " err" : "");
    msgEl.textContent = text;
  };

  const goBtn = host.querySelector("#sup-lock-go");
  if (goBtn) goBtn.onclick = async () => {
    goBtn.disabled = true;
    say(I18N.t("sup.eos_checking"), false);
    const res = await checkForUpdate();
    if (!res.ok) {
      /* The server has just said this user may not do it. Stop offering
         the button and say who can. */
      if (res.error === "owner_only" || res.error === "forbidden") {
        goBtn.remove();
        say(I18N.t("sup.eos_owner_only"), true);
        return;
      }
      say(updateErrorText(res), true);
      goBtn.disabled = false;
      return;
    }
    if (!res.available) {
      /* Already current after all - the lock was standing on a stale
         answer. Reload rather than quietly unlock a half-built desk. */
      say(I18N.t("sup.eos_already"), false);
      reloadFresh(1200);
      return;
    }
    host.classList.add("is-installing");
    await runUpdateInstall(res.latest);
    host.classList.remove("is-installing");
    goBtn.disabled = false;
  };

  const flatBtn = host.querySelector("#sup-lock-flat");
  if (flatBtn) flatBtn.onclick = async () => {
    /* The desk's one flatten path, confirmation and all. A second copy
       here would be a third place for this to drift - and this is the
       copy that would be read least often and tested least. */
    flatBtn.disabled = true;
    const done = await flattenAll("support_expired");
    if (done) say(I18N.t("sup.eos_flatten_done"), false);
    flatBtn.disabled = false;
  };
}

async function boot() {
  bindChrome();

  /* The bell in the header, and the panel it opens. */
  bindNotifPanel();

  /* Every <select> on the desk becomes the desk's own dropdown, in
     every sheet and drawer and not only on the stage. See
     watchForSelects: the alternative was the operating system's list
     opening over a Persian page. */
  watchForSelects();

  /* The desk's own date and time pickers. One delegated listener on the
     document, so every field drawn by AurionWhen works on every view
     and a re-render cannot leave a dead handler behind. */
  if (typeof AurionWhen !== "undefined") AurionWhen.bind(document);

  /* The gate answers 403 to nearly everything once support has ended,
     and the body of that 403 carries the reason. Listening for it means
     the lock screen appears on whatever request happened to be in
     flight, rather than waiting for a poll that will also be refused. */
  window.addEventListener("aurion:support-expired", (e) => {
    try { applySupportState((e && e.detail) || { expired: true, grace_days: 5 }); }
    catch (err) { /* never break the desk over the lock screen */ }
  });

  /* Find out which notification sounds this build ships. Deliberately not
     awaited: a slow fetch must not hold up the desk, and until it resolves
     the slots fall back to their built-in tones. */
  loadSoundFiles().catch(() => { /* built-in tones are the fallback */ });

  // A canvas does not reflow. Redraw the equity curve when the box it lives
  // in changes size, or a phone rotation leaves it stretched.
  let btResizeT = null;
  window.addEventListener("resize", () => {
    if (!$("bt-curve")) return;
    if (btResizeT) clearTimeout(btResizeT);
    btResizeT = setTimeout(() => {
      const bt = S.backtest || S.snap?.backtest || {};
      if (bt.ok && Array.isArray(bt.equity_curve)) {
        drawEquityCurve(bt.equity_curve.map(Number).filter((x) => Number.isFinite(x)));
      }
    }, 150);
  });


  /* A cached language pack paints instantly and the fresh one lands a moment
     later. On the rare occasion the words actually changed - a new build
     with new strings - redraw rather than leave the trader on yesterday's
     labels until they navigate. */
  /* AurionTheme fires this whenever it rewrites the colour variables -
     a different theme, an edited colour, a reset. Nothing was listening,
     so the canvases never learned their palette had moved. */
  window.addEventListener("aurion:theme", () => {
    try { refreshChartPalette(); } catch (e) { /* never break the desk over paint */ }
  });

  window.addEventListener("aurion:i18n", () => {
    try { repaintForLanguage(); } catch (e) { /* not worth breaking the desk */ }
  });

  bindStrategyDropTarget();
  await I18N.load(I18N.lang);
  I18N.apply();
  markLangPills();
  if (S.view === "profile" || S.view === "execution") S.view = "command";
  try {
    const meta = await API.get('/api/meta');
    if(meta && meta.ok && meta.data){
      S.version = meta.data.version || '1.0.0';
      S.buildDate = meta.data.build_date || new Date().toISOString().slice(0,10);
      /* The release number within that day. Absent on an older backend,
         and buildTag reads a missing one as the first build of the day
         rather than printing a gap. */
      S.buildSeq = meta.data.build_seq || "";
    }
  } catch {}
  const upd = updateCheck(S.version);
  S._updated = upd;

  // Product-key gate: premium machines skip the key screen entirely and land
  // on the desk; freemium/expired machines always meet the gate first.
  //
  // The licence lookup runs alongside the welcome clip rather than before
  // it, so the retries that stop a still-starting engine from being read as
  // "no licence" cost no extra waiting.
  const welcome = playWelcome();
  const lic = await fetchLicenseSettled();
  S._gateLic = lic;
  await welcome;

  /* A curtain that is waiting for the desk must never be able to wait
     forever. Everything below can fail - the licence session, the
     settings fetch inside enterDesk, a render - and a failure that
     leaves the overlay up hides the desk completely, which is far
     worse than the flash being fixed. Two backstops: an absolute
     timer, and a finally. */
  const curtainTimer = setTimeout(() => { dismissWelcome(); }, WELCOME_HOLD_MS);
  try {
    if (lic && lic.premium) {
      if (upd.updated) {
        /* The update screen is something to read and dismiss, so the
           curtain has to come up BEFORE it - behind the overlay it
           would be an invisible dialog waiting for a click nobody can
           give. */
        await dismissWelcome();
        await showUpdateWelcome(S.version, upd.from);
        await licenseSessionEnter("auto", lic);
        return;
      }
      /* Paint the desk first, lift the curtain second. The other order
         is the reported flash. */
      await licenseSessionEnter("auto", lic);
      return;
    }
    showGate(lic);
  } finally {
    clearTimeout(curtainTimer);
    await dismissWelcome();
  }
}

boot();
// Say which build this is before anything else can go wrong, so "the
// change is not there" can be answered without guessing.
try { console.info("AURION desk build", buildTag(S.buildDate, S.buildSeq)); } catch (e) { /* no DOM yet */ }
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
