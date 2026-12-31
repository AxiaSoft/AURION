/**
 * Telling a trader their desk is about to stop.
 *
 * Three reports, one subject:
 *
 *   1. "The update modal does not come up every time the desk is
 *      opened and closed." It asked the owner-only state endpoint and
 *      gave up whenever that did not answer - which is every launch
 *      for anybody who is not the owner, and every launch on a desk
 *      that cannot reach the server - even though the snapshot it had
 *      already received said, in plain words, that this build stops
 *      working on Thursday.
 *
 *   2. The countdown belonged on the command centre too, in the shape
 *      of the red weekend banner, and had to disappear once updated.
 *
 *   3. Those banners were nearly transparent: a 10%-alpha wash with
 *      coloured text, read over whatever was behind them.
 *
 * Source-level where the thing under test is a decision the desk
 * makes before any DOM exists.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const SKINS = fs.readFileSync(path.join(ROOT, "apps/web/css/skins.css"), "utf8");
const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, "lang", c + ".json"), "utf8"))]);

let pass = 0, fail = 0;
function check(what, ok, why) {
  if (ok) { pass++; console.log("  ok   " + what); return; }
  fail++;
  console.log("  x    " + what + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

/** A JS function body, sliced to the next top-level `function`. */
function fnBody(src, name) {
  const at = src.indexOf(name);
  if (at < 0) return "";
  const next = src.indexOf("\nfunction ", at + name.length);
  const nextAsync = src.indexOf("\nasync function ", at + name.length);
  const ends = [next, nextAsync].filter((n) => n > 0);
  return ends.length ? src.slice(at, Math.min(...ends)) : src.slice(at);
}

const NOTICE = fnBody(APP, "async function maybeShowUpdateNotice()");

/* ───────────────── the modal reaches people ────────────────── */
section("The notice is shown to everyone who needs it, every launch");

/* Slicing guard. Half the checks below are negative - "this early
   return is gone" - and a slice that came back empty would pass every
   one of them while testing nothing at all. */
check("the function bodies under test were actually found",
  NOTICE.length > 1500
  && fnBody(APP, "function supportBanner()").length > 300
  && fnBody(APP, "function paintSupportBanner()").length > 200
  && fnBody(APP, "function updateNagPipsHtml(st)").length > 200,
  `maybeShowUpdateNotice ${NOTICE.length} chars - renamed or moved?`);

check("it no longer gives up when the owner-only endpoint says nothing",
  /if \(!latest\) \{[\s\S]{0,400}if \(!sup \|\| !\(sup\.update_available \|\| \(offer && offer\.available\)\)\) return false;/.test(NOTICE),
  "the snapshot already carries the support status for every role, "
  + "every poll, at no cost - giving up on the richer source meant a "
  + "desk that KNEW it was five days from locking said nothing");

check("...and the richer source is still preferred when it answers",
  NOTICE.indexOf("/api/system/update/state") < NOTICE.indexOf("if (!latest) {")
  && /st\.data\.latest/.test(NOTICE),
  "it names the version on offer, which the support status does not");

check("the owner-only request is not even attempted by a plain trader",
  /if \(canInstall\) \{\s*\n\s*try \{\s*\n\s*const st = await API\.get\("\/api\/system\/update\/state"\)/.test(NOTICE),
  "a guaranteed 403 on every poll is noise in the log and nothing else");

check("a trader who cannot install is still told",
  !/return false;[\s\S]{0,80}S\.user\.role === "admin"/.test(NOTICE)
  && /canInstall \? "" : `<p class="upd-nag-ask">/.test(NOTICE),
  "installing is owner-only; being warned is not");

check("...and is told who to ask instead of being given a 403 button",
  /\$\{canInstall\s*\n?\s*\? `<button[^`]*id="upd-nag-go"/.test(NOTICE)
  && PACKS.every(([, p]) => p.upd && p.upd.nag_ask_owner),
  "a button that answers 403 teaches the trader the desk is broken");

check("it is announced once per build per launch, not once ever",
  /sessionStorage\.getItem\("aurion\.updNag"\)/.test(APP)
  && /function updateNagKey\(latest\)/.test(APP),
  "sessionStorage dies with the window, so closing and opening the app "
  + "says it again; the build key is what raises it for a NEW build mid-session");

check("two copies of the dialog cannot stack",
  /if \(document\.getElementById\("upd-nag"\)\) return false;/.test(NOTICE));

check("the lock screen still outranks it",
  NOTICE.indexOf('getElementById("sup-lock")') < NOTICE.indexOf('getElementById("upd-nag")'),
  "two modals about the same deadline is one too many");

section("The dialog itself says more than it did");

check("the installed and offered builds remain readable in day mode",
  /\.upd-nag-facts\{[\s\S]{0,260}color:var\(--ink\)/.test(CSS)
  && /\.upd-nag-facts > div\{[\s\S]{0,260}background:rgb\(var\(--s3\) \/ \.92\)/.test(CSS)
  && /\.upd-nag-facts dd\{[\s\S]{0,140}font-weight:600[\s\S]{0,100}color:var\(--ink\)/.test(CSS)
  && /html\[data-theme="light"\] \.upd-nag-facts > div\{background:rgb\(var\(--s9\)\)\}/.test(CSS)
  && !/\.upd-nag-facts > div\{[\s\S]{0,220}background:#0a0c12/.test(CSS),
  "the version facts were hard-coded on a near-black strip even when the modal was light");

check("the grace period is drawn as well as described",
  /function updateNagPipsHtml\(st\)/.test(APP) && /\$\{updateNagPipsHtml\(sup\)\}/.test(APP),
  "a row of five pips with two spent is seen; a sentence is read");

check("the pips are labelled for anyone who cannot see them",
  /role="img"[\s\S]{0,80}aria-label="\$\{esc\(I18N\.t\("sup\.warn_days"/.test(APP));

check("no pips without a deadline to divide",
  /if \(!st \|\| !st\.deadline\) return "";/.test(fnBody(APP, "function updateNagPipsHtml(st)")),
  "five full pips beside 'no date known' is a picture of a guarantee "
  + "nobody gave");

check("the countdown inside the dialog keeps counting",
  /const tick = setInterval\(\(\) => \{[\s\S]{0,400}updateNagDeadlineHtml\(live\)/.test(NOTICE),
  "it is modal and may sit open for a while - a frozen countdown is the "
  + "one thing in it that would be wrong");

check("...and stops when the dialog closes",
  /if \(S\._updNagTick\) \{ clearInterval\(S\._updNagTick\); S\._updNagTick = null; \}/.test(APP),
  "nothing should tick over an empty screen");

/* ───────── found while the app is already open ──────────────── */
section("An update found with the app open is announced then, not next launch");

const SUPWIN = fs.readFileSync(path.join(ROOT, "backend/src/support-window.js"), "utf8");
const SW = require(path.join(ROOT, "backend/src/support-window.js"));
const APPLY = fnBody(APP, "function applySupportState(st)");

check("the snapshot tells every desk that something is on offer",
  (() => {
    const st = SW.evaluate({
      update_available: true,
      latest: { version: "1.4.0", id: "abc", build_date: "2026-10-01", version_changed: false },
    }, Date.parse("2026-10-05T00:00:00Z"));
    return st.offer && st.offer.available === true && st.offer.version === "1.4.0"
      && st.offer.id === "abc";
  })(),
  "this is the only channel a non-owner has: the detailed update route "
  + "is owner-only, and the desk heard nothing on any other");

check("...without that becoming a threat to lock them out",
  (() => {
    const st = SW.evaluate({
      update_available: true,
      latest: { version: "1.4.0", id: "abc", build_date: "2026-10-01", version_changed: false },
    }, Date.parse("2026-10-05T00:00:00Z"));
    return st.offer.available === true && st.update_available === false
      && st.deadline === "" && st.supported === true && st.reason === "no_new_version";
  })(),
  "main is the release branch and every merge ships - if an offer could "
  + "start the clock, every one-line fix would schedule every desk in the "
  + "field to stop five days later");

check("a new VERSION still carries both the offer and the clock",
  (() => {
    const st = SW.evaluate({
      update_available: true,
      latest: { version: "2.0.0", id: "z", published_at: "2026-10-04T00:00:00Z", version_changed: true },
    }, Date.parse("2026-10-05T00:00:00Z"));
    return st.offer.available === true && st.update_available === true
      && st.deadline === "2026-10-09T00:00:00.000Z" && st.days_left === 4;
  })());

check("nothing on offer says so in both places at once",
  (() => {
    const st = SW.evaluate({ update_available: false, latest: null });
    return st.offer.available === false && st.update_available === false
      && st.offer.version === "" && st.supported === true;
  })(),
  "an absent field and a false one read the same to a regex and very "
  + "differently to a reader");

check("the two are named apart in the file, not only in the shape",
  /offer: \{ available: false, version: "", build_date: "", published_at: "", id: "" \}/.test(SUPWIN)
  && /deliberately separate from[\s\S]{0,40}update_available/.test(SUPWIN),
  "the next reader has to be stopped from treating 'there is an update' "
  + "as 'your desk will stop'");

check("the poll raises the notice on the offer, not only on the clock",
  /const offered = Boolean\(live\.update_available \|\| \(live\.offer && live\.offer\.available\)\);/.test(APPLY)
  && /if \(offered\) \{/.test(APPLY),
  "THE REPORT: the app was open, the update was found, and the modal "
  + "waited for a restart to say so");

check("...and the dialog can name a build the clock knows nothing about",
  /version: \(offer && offer\.version\) \|\| sup\.latest_version \|\| "",/.test(NOTICE)
  && /build_date: \(offer && offer\.build_date\) \|\| "",/.test(NOTICE),
  "the policy's own fields are only filled in while a countdown runs, so "
  + "on an ordinary update the 'offered' row would have been blank");

check("a mid-session build is a different notice, not a repeat of the last",
  /function updateNagKey\(latest\)/.test(APP)
  && /return \[v, d, id\]\.filter\(Boolean\)\.join\("\|"\) \|\| "unknown";/.test(APP),
  "the guard is per build, so arriving news raises the dialog again while "
  + "the same news cannot");

check("the countdown is started by the same answer that raised the notice",
  /if \(live\.deadline\) startSupportTicker\(\); else stopSupportTicker\(\);/.test(APPLY),
  "'and the countdown should start too' - from the poll that brought the "
  + "news, not from the next launch");

check("the banner puts itself on a command centre that is already drawn",
  (() => {
    const fn = fnBody(APP, "function paintSupportBanner()");
    return /const host = document\.querySelector\("\.cmd\.ccx"\);/.test(fn)
      && /if \(tape && tape\.parentElement === host\) tape\.after\(el\);/.test(fn)
      && !/if \(!el\) return; {20}\/\/ the page will draw it/.test(fn);
  })(),
  "it used to wait for the next render, and the command centre is only "
  + "rebuilt when something it shows changes - so a trader sitting on it "
  + "could watch the whole five days pass with no banner");

check("...and only there, never loose in the document",
  (() => {
    const fn = fnBody(APP, "function paintSupportBanner()");
    return /if \(!host\) return;/.test(fn);
  })(),
  "on another view there is no command centre to put it in, and the next "
  + "visit renders it properly");

check("the button works on the copy it inserted, not only on repaints",
  (() => {
    const fn = fnBody(APP, "function paintSupportBanner()");
    return (fn.match(/onclick = openUpdateSection;/g) || []).length === 2;
  })(),
  "a freshly built node has no handlers at all");

/* ─────────────── the command-centre banner ─────────────────── */
section("A countdown on the command centre, in the weekend banner's shape");

const BANNER = fnBody(APP, "function supportBanner()");

check("the command centre renders it",
  /\$\{tapeBanner\(\)\}\s*\n\s*\$\{supportBanner\(\)\}\s*\n\s*\$\{marketBanner\(\)\}/.test(APP),
  "beside the weekend banner, because both answer 'what is about to "
  + "happen to my desk' rather than 'what is the product doing'");

check("it is the same kind of thing as the weekend banner",
  /class="tape-banner is-support/.test(BANNER),
  "a new shape for the same job would read as a different kind of news");

check("it goes away by itself once there is nothing to count",
  /if \(!st \|\| !st\.update_available \|\| !st\.deadline\) return "";/.test(BANNER),
  "update_available goes false the moment this installation is the "
  + "latest one - that IS 'and when it has updated, it goes'");

check("it stands down for the lock screen",
  /if \(st\.expired\) return "";/.test(BANNER));

check("amber while the clock runs, red in the last day",
  /const urgent = Number\.isFinite\(Number\(st\.hours_left\)\) && Number\(st\.hours_left\) <= 24;/.test(BANNER)
  && /\.tape-banner\.is-support\.is-urgent\{border-color:rgba\(255,107,138/.test(CSS),
  "red from the start leaves nothing to escalate to, and the weekend "
  + "banner is red because the market is ALREADY shut");

check("it counts in place, every minute, without rebuilding the page",
  /function paintSupportBanner\(\)/.test(APP)
  && /paintSupportBar\(live\);\s*\n\s*paintSupportBanner\(\);/.test(APP),
  "the page is rebuilt on a snapshot; the countdown moves on a clock");

check("its button survives that repaint",
  /const go = el\.querySelector\("\[data-sup-go\]"\);\s*\n\s*if \(go\) go\.onclick = openUpdateSection;/
    .test(fnBody(APP, "function paintSupportBanner()")),
  "the markup it was bound to has just been replaced");

check("one function decides where 'Update' goes, for all three surfaces",
  (APP.match(/openUpdateSection\b/g) || []).length >= 4
  && /function openUpdateSection\(\)/.test(APP),
  "the bar, the banner and the dialog pointed at the same page by "
  + "three copies of the same two lines");

check("the five days are the server's number, not a constant here",
  /function supportGraceDays\(\)/.test(APP) && /S\.support && S\.support\.grace_days/.test(APP),
  "the screen and the server must not be able to disagree about it");

/* ──────────────────── frosted and legible ──────────────────── */
section("These notices are no longer see-through");

check("the banners and the bar joined the frosted tier",
  /\.tape-banner,\s*\n\.sup-bar\{[\s\S]{0,320}backdrop-filter:blur/.test(SKINS),
  "they were the one family of surfaces left out of it");

check("the tint sits on an opaque plate rather than on the chart",
  /\.tape-banner,\s*\n\.sup-bar\{[\s\S]{0,320}rgb\(var\(--s6\) \/ \.92\)/.test(SKINS),
  "a 10%-alpha wash over a candle chart is not a background");

check("...and the state colours are layered, not flattened away",
  /\.tape-banner\.is-closed,\s*\n\.tape-banner\.is-support\.is-urgent\{[\s\S]{0,200}rgb\(var\(--s6\) \/ \.94\)/.test(SKINS),
  "a red banner has to stay red - red on a plate, not red on a chart");

check("with liquid glass off they go solid, same design",
  /data-glass="off"\] :is\(\.tape-banner, \.sup-bar\)[\s\S]{0,260}rgb\(var\(--s6\)\)/.test(SKINS),
  "'uniform' meant the same banner without the blur, not a different one");

check("the fast-rendering tier is covered by the same rules",
  /data-perf="fast"\] :is\(\.tape-banner, \.sup-bar\)/.test(SKINS),
  "a desk that turned blur off for speed has the same problem");

check("light theme has its own plate",
  /html\[data-theme="light"\] :is\(\.tape-banner, \.sup-bar\)/.test(SKINS));

check("the sentence is drawn in ordinary ink, not in the state colour",
  /\.tape-banner\.is-closed,\s*\n\.tape-banner\.is-news,\s*\n\.tape-banner\.is-support\{ color:var\(--ink\) \}/.test(SKINS),
  "one coloured body font at body weight is a thin read even on a plate");

check("...and the state colour still marks the banner",
  /\.tape-banner\.is-closed \.tape-banner-ic\{ color:var\(--rose\) \}/.test(SKINS)
  && /\.tape-banner\.is-support\.is-urgent b\{ color:var\(--rose\) \}/.test(SKINS),
  "legible must not mean colourless - the icon and the figure carry it");

check("those colour rules are stated at a specificity that can win",
  (() => {
    // app.css sets `.tape-banner.is-closed{color:var(--rose)}` with two
    // classes; a one-class rule in a later sheet cannot beat it.
    const at = SKINS.indexOf(".tape-banner.is-closed,\n.tape-banner.is-news,");
    return at > 0 && /Stated at the same specificity/.test(SKINS);
  })(),
  "a later sheet does not help against a more specific selector");

check("no blur was added to anything sticky or scrollable",
  !/\.set-jump|\.set-rail/.test(
    SKINS.slice(SKINS.indexOf(".tape-banner,\n.sup-bar{"),
                SKINS.indexOf(".tape-banner,\n.sup-bar{") + 1400)),
  "that is the compositing fault the settings jumper had");

/* ───────────────────────── languages ───────────────────────── */
section("Said in the trader's own language");

check("the ask-the-owner line is in every pack",
  PACKS.every(([, p]) => p.upd && p.upd.nag_ask_owner));

check("the banner reuses the strings the bar already has",
  /I18N\.t\("sup\.warn_body"/.test(BANNER) && /I18N\.t\("sup\.warn_action"/.test(BANNER)
  && PACKS.every(([, p]) => p.sup && p.sup.warn_body && p.sup.warn_action),
  "two wordings for one deadline is two chances to disagree about it");

check("the packs are translated, not copied",
  PACKS.filter(([c]) => c !== "en")
    .every(([, p]) => p.upd.nag_ask_owner !== PACKS[0][1].upd.nag_ask_owner));

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
if (fail) { console.log("FAIL"); process.exit(1); }
