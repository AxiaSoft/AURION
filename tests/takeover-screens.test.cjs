/**
 * The two screens that take the whole desk over.
 *
 * Asked for: redesign and modernise the screen the Aurion update runs
 * on, and the end-of-support lock screen.
 *
 * What was actually wrong with them is one thing said twice. Both
 * were written before the desk had themes - #06070b under #e8ecf4,
 * with #3ee0c4 and #ffba49 for accents - so a light-skinned desk went
 * BLACK to tell its owner an update was installing, and turned back
 * afterwards. Neither had any of the material the rest of the product
 * is made of: no plate, no hairline, no radius token, no blur, no
 * shadow. On the two screens where a trader most needs to believe
 * what they are reading, the product stopped looking like itself.
 *
 * They are now one shell, `.ovr`, with two faces: teal for work in
 * progress, amber for a desk that has stopped. They are two frames of
 * one story and a trader walks straight from the second into the
 * first, so sharing the frame is the honest arrangement as well as
 * the cheaper one.
 *
 * The one thing deliberately kept from the old design: every token is
 * read WITH a literal fallback. These are the screens that have to
 * stay readable when something about the desk has gone wrong.
 *
 *     node tests/takeover-screens.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, "lang", c + ".json"), "utf8"))]);

let pass = 0, fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("  ok   " + name); return; }
  fail++;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

/** Every body of a rule whose selector is exactly `sel`. */
const bare = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
function rule(sel) {
  const out = [];
  const re = new RegExp("(?:^|[}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    + "\\s*\\{([^}]*)\\}", "g");
  let m;
  while ((m = re.exec(bare))) out.push(m[1]);
  return out;
}
const INSTALL = (() => {
  const at = APP.indexOf("async function runUpdateInstall(upd) {");
  return APP.slice(at, APP.indexOf("\n/**", at + 100));
})();
const LOCK = (() => {
  const at = APP.indexOf("function showSupportLock(st) {");
  return APP.slice(at, APP.indexOf("\n}\n", APP.indexOf("sup-lock-flat", at)));
})();

check("both screens were found in the source",
  INSTALL.length > 2000 && LOCK.length > 1500,
  `install ${INSTALL.length}, lock ${LOCK.length} - renamed?`);

/* ─────────────────────── one shell ─────────────────────────────── */
section("Two frames of one story, built from one shell");

check("both screens wear it",
  /host\.className = "ovr upd-install"/.test(INSTALL)
  && /host\.className = "ovr sup-lock"/.test(LOCK));

check("the shell covers the desk and scrolls when it has to",
  rule(".ovr").some((b) => /position:fixed/.test(b) && /inset:0/.test(b) && /overflow:auto/.test(b)),
  "a lock screen on a short phone with three facts and two buttons has "
  + "to reach its own buttons");

check("the install screen still stacks above the lock",
  (() => {
    const z = (sel) => {
      const m = rule(sel).join(";").match(/z-index:(\d+)/);
      return m ? Number(m[1]) : null;
    };
    return z(".upd-install") > z(".ovr") || z(".upd-install") > z(".sup-lock");
  })(),
  "pressing 'update now' on a locked desk must put the progress ON TOP "
  + "of the lock, not behind it");

check("each face sets its own colour rather than restating the shell",
  (() => {
    const inst = rule(".upd-install").join(";");
    const lock = rule(".sup-lock").join(";");
    return /--ovr-tone:var\(--mint/.test(inst) && /--ovr-wash:/.test(inst)
      && /--ovr-tone:var\(--gold/.test(lock) && /--ovr-wash:/.test(lock);
  })(),
  "teal is work in progress and amber is a desk that has stopped - the "
  + "colour IS the message, and it is the only thing that differs");

check("the page behind cannot be scrolled while one is up",
  /html\.ovr-open\{overflow:hidden\}/.test(bare)
  && /document\.documentElement\.classList\.add\("ovr-open"\)/.test(INSTALL),
  "the install screen never did this, so a stray touch scrolled the "
  + "settings page around behind the progress bar");

check("...and the lock keeps its own flag as well",
  /html\.sup-locked\{overflow:hidden\}/.test(bare)
  && /classList\.add\("sup-locked", "ovr-open"\)/.test(LOCK),
  "sup-locked is what the rest of the desk tests for");

check("taking one down does not unlock the page under the other",
  (() => {
    const fn = APP.slice(APP.indexOf("function closeOverlay(el) {"),
                         APP.indexOf("async function runUpdateInstall"));
    return /if \(!document\.querySelector\("\.ovr"\)\)/.test(fn)
      && !/host\.remove\(\)/.test(INSTALL);
  })(),
  "the install screen sits on top of the lock, and closing it leaves the "
  + "lock still needing the scroll held");

/* ───────────────────── themed, not hardcoded ───────────────────── */
section("It looks like the rest of the desk now");

check("the shell is drawn from theme tokens",
  rule(".ovr").some((b) => /--ink/.test(b) && /--s1/.test(b)),
  "THE REPORT: a light-skinned desk went black to announce an update");

check("the card is the desk's own material",
  rule(".ovr-card").some((b) =>
    /--radius-lg/.test(b) && /--line/.test(b) && /backdrop-filter:blur/.test(b)
    && /box-shadow:var\(--shadow/.test(b)),
  "plate, hairline, radius, blur and shadow - the four things every "
  + "other surface on the desk has and these two had none of");

check("every token it reads carries a literal fallback",
  (() => {
    const shell = [".ovr", ".ovr-card", ".ovr-mark", ".ovr-title", ".ovr-stamp",
      ".ovr-facts", ".ovr-facts > div", ".upd-bar", ".upd-bar-fill", ".upd-step-dot"]
      .flatMap(rule).join(";");
    const reads = shell.match(/var\(--[a-z0-9-]+[^)]*\)/g) || [];
    const naked = reads.filter((v) => !/,/.test(v) && !/--ovr-/.test(v));
    return reads.length > 10 && naked.length === 0;
  })(),
  "these are the screens that must stay readable when the desk is not "
  + "well - the old hardcoding was the wrong answer to a real question");

check("no raw hex is left painting a surface",
  (() => {
    const shell = [".ovr", ".ovr-card", ".ovr-facts > div", ".sup-lock-halt", ".sup-lock-ask"]
      .flatMap(rule).join(";");
    // Hex inside var(..., #fallback) is allowed; hex standing alone is not.
    return !/(^|[:,\s])#[0-9a-f]{3,8}\b(?![^(]*\))/i.test(shell);
  })());

check("blur off or performance mode gets a solid plate, same design",
  /html\[data-glass="off"\] \.ovr-card,\s*\nhtml\[data-perf="fast"\] \.ovr-card\{[\s\S]{0,160}backdrop-filter:none/
    .test(CSS),
  "a transparent card over a gradient is the one fallback it must not have");

check("it lays out in the reading direction, not in pixels left and right",
  (() => {
    const all = [".ovr-head", ".ovr-facts > div", ".upd-install-steps",
      ".upd-install-steps li", ".upd-install-steps li + li::before", ".ovr-card"]
      .flatMap(rule).join(";");
    return /inset-inline-start/.test(all) && /padding-inline/.test(all)
      && !/\b(?:margin|padding)-(?:left|right)\s*:/.test(all)
      && !/text-align:\s*left/.test(all);
  })(),
  "the desk is read right to left as often as left to right");

check("it reflows on a phone instead of squeezing the head",
  /@media \(max-width:560px\)\{[\s\S]{0,260}\.ovr-head\{flex-direction:column/.test(bare),
  "a 52px mark beside two lines of Persian leaves the title three words wide");

/* ─────────────────── the install screen itself ─────────────────── */
section("The install screen says where it has got to");

check("the spinner is a ring around the mark, not the mark itself",
  /<span class="upd-install-spin"[\s\S]{0,120}<span class="ovr-mark-glyph"/.test(INSTALL)
  && rule(".upd-install-spin").some((b) => /position:absolute/.test(b)),
  "stop() removes the ring when an install fails, and a spinner that was "
  + "also the icon would take the subject of the screen with it");

check("...and the failure recolours the mark rather than emptying it",
  /\.upd-install\.is-failed \.ovr-mark,\s*\n\.upd-install\.is-bad \.ovr-mark\{/.test(CSS));

check("a spinner that cannot be stopped is not forced on anyone",
  /prefers-reduced-motion:reduce\)\{[^}]*\.upd-install-spin\{animation:none/
    .test(bare.replace(/\s+/g, "")));

check("the four steps are a timeline, not four loose bullets",
  /\.upd-install-steps li \+ li::before\{/.test(bare)
  && rule(".upd-install-steps li + li::before").some((b) => /inset-inline-start/.test(b)),
  "they happen in a fixed order and exactly one is ever current, which a "
  + "connected rail states and a row of dots does not");

check("the rail is drawn between dots, so it cannot hang past the last one",
  rule(".upd-install-steps li + li::before").some((b) => /block-size:\d+px/.test(b)),
  "a single line down the whole list overshoots the final step");

check("only a finished step is ticked",
  /<span class="upd-step-dot">\$\{\s*\n?\s*icon\("check"\)\}/.test(INSTALL)
  && rule(".upd-step-dot svg").some((b) => /opacity:0/.test(b))
  && /\.upd-install-steps li\.done \.upd-step-dot svg\{opacity:1\}/.test(bare),
  "a tick on a step still running is a lie told early");

check("the phase and the figure sit at opposite ends of their line",
  rule(".upd-bar-line").some((b) => /justify-content:space-between/.test(b)),
  "stacked in the centre they read as one broken sentence");

check("the percentage does not jiggle its own line as it rises",
  rule(".upd-bar-count").some((b) => /font-variant-numeric:tabular-nums/.test(b)));

check("the bar still sweeps rather than inventing a number",
  /\.upd-bar\.is-sweeping \.upd-bar-fill\{/.test(bare)
  && /bar\.classList\.toggle\("is-sweeping", !known\)/.test(INSTALL),
  "one archive download has no useful byte count, and a bar that creeps "
  + "on a timer is an animation wearing a measurement's clothes");

check("the step list is still a list, and still announced",
  /<ol class="upd-install-steps">/.test(APP)
  && /role", "status"/.test(INSTALL) && /aria-live", "polite"/.test(INSTALL),
  "a blind user is waiting for the same restart");

/* ───────────────────────── the lock ────────────────────────────── */
section("The lock screen says what stopped - and what did not");

check("the halt is a notice, not a line of grey text",
  rule(".sup-lock-halt").some((b) => /border:1px solid/.test(b) && /--ovr-tone-rgb/.test(b)));

check("it now also says what a locked desk can still do",
  /<p class="sup-lock-still">/.test(LOCK)
  && PACKS.every(([, p]) => p.sup && p.sup.eos_still),
  "the lock is deliberately not total - closing positions and the kill "
  + "switch stay open - and a screen listing only what has stopped reads "
  + "as though they had");

check("...in every language, translated rather than copied",
  PACKS.filter(([c]) => c !== "en")
    .every(([, p]) => p.sup.eos_still !== PACKS[0][1].sup.eos_still));

check("the version on offer is the one picked out, not the one installed",
  /<bdi class="mono is-new">\$\{esc\(\(st && st\.latest_version\)/.test(LOCK)
  && /\.sup-lock-facts dd \.mono\.is-new\{color:var\(--gold/.test(bare.replace(/\s*\n\s*/g, "")),
  "three mono strings in a column, one of which is the answer");

check("the only action that matters is the primary one",
  /class="btn primary block" id="sup-lock-go"/.test(LOCK),
  "it was the same weight as 'close all positions'");

check("the touch targets are still a finger tall",
  /\.sup-lock-actions \.btn\{min-block-size:44px\}/.test(CSS.replace(/\s*\n\s*/g, "")));

check("there is still no way to dismiss it",
  !/Escape/.test(LOCK) && !/sup-lock-close/.test(LOCK) && !/host\.remove\(\)/.test(LOCK),
  "a lock with a close button is a warning, and this one has already "
  + "stopped the trading");

check("a trader who cannot install is still told who can",
  /class="sup-lock-ask"/.test(LOCK) && PACKS.every(([, p]) => p.sup.eos_owner_only));

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
if (fail) { console.log("FAIL"); process.exit(1); }
