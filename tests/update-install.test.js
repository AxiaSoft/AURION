/**
 * Installing an update, in front of the person waiting for it.
 *
 * Three faults were reported from a real desk, and they are one fault
 * wearing three coats.
 *
 * Pressing install disabled a button and went quiet for as long as the
 * download took, then offered a "restart" button the user had to find.
 * Pressing that navigated away on a three-and-a-half second timer and
 * hoped the engine had come back. When it had not, the service worker
 * answered the reload out of its cache - including the previous
 * index.html, whose language token still matched the cached pack, so the
 * pack was never refreshed and every string the update had just shipped
 * rendered as its own key. That is literally what the user saw on screen:
 *
 *     upd.rate_limited upd.rate_retry upd.rate_token_hint
 *
 * three keys in a row where a sentence about rate limiting should have
 * been. The keys were present in all three packs the whole time. (The
 * third has since been removed with the token field it advertised; the
 * guard below pins that it went from the packs and the code together.)
 *
 * So the guards here are about sequence, not about appearance: the page
 * must not reload until the engine has answered, the pack cache must not
 * be dropped until the same is true, and an install with nothing to do
 * must say so rather than fail.
 *
 *     node tests/update-install.test.js
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const I18NSRC = read("apps/web/js/i18n.js");
const CSS = read("apps/web/css/app.css");

const results = [];
const check = (name, ok, note) => {
  results.push({ name, ok: Boolean(ok) });
  console.log((ok ? "ok   " : "  x  ") + name + (note ? "  \u2014 " + note : ""));
};

/** Pull one function out of app.js by brace matching, so it can be run. */
function liftFn(src, name) {
  const at = src.indexOf("function " + name + "(");
  if (at < 0) throw new Error("no such function: " + name);
  const start = src.startsWith("async ", at - 6) ? at - 6 : at;
  let depth = 0, i = src.indexOf("{", at);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unbalanced: " + name);
}

console.log("=== the install screen ===");

check(
  "there is an install screen, not just a disabled button",
  /function runUpdateInstall\(/.test(APP),
  "runUpdateInstall"
);

const run = APP.slice(APP.indexOf("async function runUpdateInstall("));
const runBody = run.slice(0, run.indexOf("\n/**", 10));

check(
  "pressing install opens it",
  /await runUpdateInstall\(upd\)/.test(APP),
  "the apply button hands over to the screen"
);

check(
  "the old hand-rolled restart button is gone from the install flow",
  !/upd-restart['"]\)[\s\S]{0,120}restartSystem\(\)/.test(APP),
  "nothing left for the user to find and press"
);

check(
  "the browser's own confirm box is not used for the install",
  !/if\(!confirm\(I18N\.t\('upd\.confirm'\)/.test(APP),
  "askConfirm, like every other destructive action on the desk"
);

check(
  "it says which steps it is working through",
  /upd\.inst_download/.test(runBody) && /upd\.inst_write/.test(runBody)
    && /upd\.inst_restart/.test(runBody) && /upd\.inst_wait/.test(runBody),
  "fetching, replacing, restarting, waiting"
);

/* The restart used to happen here, unasked. It now lives behind a
   button in finishUpdateRestart, and the ordering guards that protect
   the raw-keys fix moved with it - see "the restart is the user's to
   make" below, which reads that function. What matters HERE is that
   this half no longer touches the machine. */
check(
  "the install itself does not restart anything",
  !/API\.post\("\/api\/host\/restart"/.test(runBody),
  "it stops at installed, and asks"
);

check(
  "and it does not reload the page on its own either",
  !/location\.replace/.test(runBody),
  "the page the user is looking at matches the engine behind it"
);

console.log("\n=== waiting for the engine, actually run ===");
{
  /* The function is lifted and driven, because its whole value is in a
     sequence that cannot be read off the source: it has to refuse to
     answer "back" until it has seen the server go away. */
  const src = liftFn(APP, "waitForEngine");
  const mk = (answers) => {
    const log = [];
    const ctx = {
      console,
      /* Time is removed: the real one waits two and a half seconds
         before the first poll and over a second between each. */
      setTimeout: (fn) => { fn(); return 0; },
      Date: { now: () => log.length * 1200 },
      fetch: async () => {
        const a = answers[Math.min(log.length, answers.length - 1)];
        log.push(a);
        if (a === "down") throw new Error("ECONNREFUSED");
        return { ok: true };
      },
      window: {},
    };
    vm.createContext(ctx);
    vm.runInContext(src + "\nwindow.w = waitForEngine;", ctx);
    return { ctx, log };
  };

  const down = mk(["down", "down", "down", "up"]);
  down.ctx.window.w(120000).then((ok) => {
    check("it answers 'back' once the server has gone and returned", ok === true,
      "the new process, not the old one finishing its reply");
  });

  const never = mk(["down"]);
  never.ctx.window.w(20000).then((ok) => {
    check("a server that never comes back times out instead of hanging", ok === false,
      "and the screen offers a reload");
  });

  const always = mk(["up"]);
  always.ctx.window.w(120000).then((ok) => {
    check("a server that never drops is accepted after a grace period", ok === true,
      "a restart quicker than the poll gap must not deadlock the desk");
  });
}

check(
  "health is asked without the cache in the way",
  /cache: "no-store"/.test(APP.slice(APP.indexOf("async function waitForEngine"))),
  "a service worker must not answer 'fine' from before the restart"
);

check(
  "it polls the one endpoint that needs no session",
  /\/api\/health\?t=/.test(APP),
  "the engine comes back before any login does"
);

console.log("\n=== already on the latest version ===");

check(
  "an install with nothing to do says so on the screen",
  /ar\.already_current/.test(runBody) && /upd\.already_current/.test(runBody),
  "no error, no restart"
);

check(
  "and it does not restart the machine to do nothing",
  /ar\.already_current[\s\S]{0,400}return false;/.test(runBody),
  "the already-current branch returns before anything is touched"
);

check(
  "pressing check when current already said so",
  /upd\.uptodate/.test(APP),
  "the regression this must not undo"
);

console.log("\n=== a failed install reads as a sentence ===");

check(
  "the failure goes through the same wording as the check box",
  /updateErrorText\(\{ ok: false, \.\.\.\(ar \|\| \{\}\) \}\)/.test(runBody),
  "so a rate limit reads as a rate limit, not as a code"
);

check(
  "and says how far it got",
  /upd\.install_partial/.test(runBody) && /ar\.applied_count/.test(runBody),
  "a part-finished install is a state the user needs to know about"
);

check(
  "updateErrorText still translates each part rather than naming keys",
  /text \+= " " \+ I18N\.t\("upd\.rate_retry"\)/.test(APP)
    && /I18N\.t\("upd\.rate_limited"\)/.test(APP),
  "the reported symptom was never the call site"
);

console.log("\n=== the pack cache ===");

check(
  "i18n can be told to forget its cached packs",
  /clearCache\(\) \{/.test(I18NSRC),
  "I18N.clearCache"
);

check(
  "it forgets every language, not only the active one",
  /\["en", "fa", "ar"\]/.test(I18NSRC.slice(I18NSRC.indexOf("clearCache()"), I18NSRC.indexOf("clearCache()") + 400)),
  "switching language after an update must not restore a stale pack"
);

check(
  "clearing the cache cannot throw and take the reload with it",
  /catch \(e\) \{ \/\* private mode/.test(I18NSRC.slice(I18NSRC.indexOf("clearCache()"), I18NSRC.indexOf("clearCache()") + 500)),
  "private mode has no localStorage"
);

check(
  "the token the pack cache is keyed on still changes with the packs",
  read("apps/web/index.html").includes('i18n.js?v=lang'),
  "scripts/sync-lang-token.mjs"
);

console.log("\n=== every string it shows exists in every language ===");
{
  const packs = {};
  for (const code of ["en", "fa", "ar"]) packs[code] = JSON.parse(read(`lang/${code}.json`));
  const get = (pack, key) => key.split(".").reduce((n, p) => (n && typeof n === "object" ? n[p] : undefined), pack);

  const used = [...new Set(
    [...runBody.matchAll(/I18N\.t\("([a-z0-9_]+\.[a-z0-9_]+)"/g)].map((m) => m[1])
  )];
  check("the screen uses translated strings at all", used.length >= 8, used.length + " keys");

  let missing = [];
  for (const key of used) {
    for (const code of ["en", "fa", "ar"]) {
      if (typeof get(packs[code], key) !== "string") missing.push(code + ":" + key);
    }
  }
  check("and every one of them resolves in en, fa and ar", missing.length === 0,
    missing.length ? missing.join(", ") : "no key can render as itself");

  /* The exact shape of the reported bug: a placeholder that differs
     between packs leaves "{n}" sitting in the sentence. */
  let mismatched = [];
  for (const key of [...used, "upd.rate_retry", "upd.inst_changed", "upd.install_partial"]) {
    const sets = ["en", "fa", "ar"].map((c) => {
      const v = get(packs[c], key);
      return typeof v === "string" ? [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",") : null;
    });
    if (sets[0] !== null && new Set(sets).size > 1) mismatched.push(key);
  }
  check("the placeholders match across the three packs", mismatched.length === 0,
    mismatched.length ? mismatched.join(", ") : "{n}, {total}, {time}");

  /* The keys from the report, pinned by name. The third of them,
     upd.rate_token_hint, has since been removed along with the token
     field it advertised - so what is pinned about that one is that it
     is gone from the packs AND from the code, together. */
  for (const key of ["upd.rate_limited", "upd.rate_retry"]) {
    const ok = ["en", "fa", "ar"].every((c) => typeof get(packs[c], key) === "string");
    check("the reported key " + key + " is present in all three packs", ok);
  }
  check(
    "the token hint is gone from every pack, not just from the code",
    ["en", "fa", "ar"].every((c) => get(packs[c], "upd.rate_token_hint") === undefined)
      && !/rate_token_hint/.test(read("apps/web/js/app.js")),
    "a string nothing renders is a string nobody maintains"
  );
  check(
    "and the update panel offers no token field to point at",
    !/upd-token/.test(read("apps/web/js/app.js"))
      && ["en", "fa", "ar"].every((c) => get(packs[c], "upd.token") === undefined),
    "the desk holds no secret of its own"
  );
}

console.log("\n=== how it looks ===");
{
  const bare = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (sel) => {
    const out = [];
    const re = new RegExp("(?:^|[}])\\s*" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "g");
    let m;
    while ((m = re.exec(bare))) out.push(m[1]);
    return out;
  };

  /* The shell moved. This screen and the end-of-support lock are now
     one takeover - `.ovr` - with two faces, because they are two
     frames of the same story and a trader walks straight from the
     second into the first. The cover comes from the shell; what is
     still asserted on `.upd-install` is the part peculiar to it. */
  check("the screen covers the desk",
    rule(".ovr").some((b) => /position:fixed/.test(b) && /inset:0/.test(b))
    && /host\.className = "ovr upd-install"/.test(APP));
  check(
    "and sits above the 'update finished' screen it hands over to",
    rule(".upd-install").some((b) => /z-index:1000[1-9]/.test(b)),
    "10001 against 10000"
  );
  check(
    "every colour it is painted in has a literal fallback behind the token",
    (() => {
      /* The old rule here was "no theme tokens at all", on the ground
         that the stylesheet underneath is being replaced while this
         screen is up. The ground was half right. Replacing a file on
         disk does not touch the CSSOM already parsed, so a running
         install is in no danger - but these two screens ARE the ones
         that must stay readable when something about the desk has
         gone wrong, and that is worth keeping.
         
         Hardcoding was the wrong way to keep it: it meant a
         light-skinned desk went black to announce an update, and
         neither screen had any of the material the rest of the
         product is made of. var(--token, literal) keeps both - the
         theme when it is there, a legible dark frame when it is not.
         
         So: every custom property read by the shell must carry a
         fallback. */
      const shell = [".ovr", ".ovr-card", ".ovr-mark", ".ovr-facts > div", ".upd-bar", ".upd-step-dot"]
        .flatMap(rule).join(";");
      if (!shell) return false;
      const reads = shell.match(/var\(--[a-z0-9-]+[^)]*\)/g) || [];
      const bare = reads.filter((v) => !/,/.test(v)
        // The screen sets these two itself, a few lines above.
        && !/--ovr-tone|--ovr-wash|--ovr-tone-rgb/.test(v));
      return reads.length > 6 && bare.length === 0;
    })(),
    "these are the screens that must survive a desk that is not well"
  );
  check(
    "it is drawn in the desk's material, not in a palette of its own",
    rule(".ovr-card").some((b) => /backdrop-filter:blur/.test(b) && /--radius-lg/.test(b))
    && rule(".ovr").some((b) => /--ink/.test(b)),
    "it used to be #06070b under #e8ecf4, so a light desk went black "
    + "for the length of an update"
  );
  check(
    "...and goes solid where the desk has no blur to give it",
    /html\[data-glass="off"\] \.ovr-card,\s*\nhtml\[data-perf="fast"\] \.ovr-card\{/.test(CSS),
    "a transparent card over a gradient is the one fallback it must not have"
  );
  check(
    "a spinner that cannot be stopped is not forced on anyone",
    /prefers-reduced-motion:reduce\)\{[^}]*\.upd-install-spin\{animation:none/.test(bare.replace(/\s+/g, "")),
    "reduced motion"
  );
  check(
    "the steps read in the reading direction, whichever it is",
    rule(".upd-install-steps").some((b) => /text-align:start/.test(b)),
    "not text-align:left"
  );
  check(
    "the step list is a list",
    /<ol class="upd-install-steps">/.test(APP),
    "and the screen reports itself to a screen reader"
  );
  check(
    "the screen announces itself",
    /role", "status"/.test(runBody) && /aria-live", "polite"/.test(runBody),
    "a blind user is waiting for the same restart"
  );
}

console.log("\n=== the progress bar reports facts ===");
{
  const BK = read("backend/src/updater.js");
  const IDX = read("backend/src/index.js");

  check(
    "the engine publishes how far the apply has got",
    /function getApplyProgress\(\)/.test(BK) && /setProgress\(\{ done: applied\.length/.test(BK),
    "counted in the apply loop itself"
  );
  check(
    "and the desk can ask for it",
    /\/system\/update\/progress/.test(IDX) && /API\.get\("\/api\/system\/update\/progress"\)/.test(APP),
    "polled while the apply is in flight"
  );
  /* Scoped to this route's own body. A window of N characters ran on
     into the apply route below, which has a role check of its own, so
     the guard passed with the check deleted. */
  const progStart = IDX.indexOf('guarded.get("/system/update/progress"');
  const progBody = progStart < 0 ? "" : IDX.slice(progStart, IDX.indexOf("\n});", progStart));
  check(
    "progress is owner-only, like the install it describes",
    progBody.length > 0 && /role !== "owner"/.test(progBody) && /role !== "admin"/.test(progBody)
  );
  check(
    "the total is the real file count, not a guess",
    /total: files\.length/.test(BK),
    "the same list the loop walks"
  );
  check(
    "the bar is driven by that count",
    /\(done \/ total\) \* 100/.test(runBody),
    "files written over files to write"
  );
  check(
    "a length it cannot know sweeps instead of inventing a number",
    /is-sweeping/.test(runBody) && /pct !== null/.test(runBody),
    "one archive download has no useful byte count"
  );
  check(
    "progress is not persisted across a restart",
    /* Line-based, not a paren-matching regex: the first version used
       writeSecure\([^)]*applyProgress, which cannot cross the inner
       parens of a path.join(...) argument and so missed exactly the
       write it was meant to catch. */
    !BK.split("\n").some((l) => /writeSecure|writeFileSync/.test(l) && /applyProgress/.test(l))
      && /let applyProgress/.test(BK),
    "a stale figure would be worse than none"
  );
  check(
    "polling stops when the apply returns",
    /stopPolling\(\);/.test(runBody) && (runBody.match(/stopPolling\(\)/g) || []).length >= 2,
    "no timer left running behind the screen"
  );
  check(
    "the bar announces itself to a screen reader",
    /role="progressbar"/.test(runBody) && /aria-valuenow/.test(runBody),
    "with a real value, removed while sweeping"
  );
}

console.log("\n=== the restart is the user's to make ===");
{
  check(
    "the install stops once the files are on disk",
    /upd\.inst_installed/.test(runBody) && /is-installed/.test(runBody),
    "installed, not yet running"
  );
  check(
    "it does not restart the machine by itself any more",
    !/API\.post\("\/api\/host\/restart"/.test(runBody),
    "taking the engine down is the user's call on a trading desk"
  );
  check(
    "a notification says so as well as the screen",
    /toast\(I18N\.t\("upd\.inst_toast_done"\)\)/.test(runBody),
    "the install is long enough to look away from"
  );
  check(
    "there is a restart button and a way to defer",
    /upd-inst-restart/.test(runBody) && /upd-inst-later/.test(runBody)
  );

  const fin = APP.slice(APP.indexOf("async function finishUpdateRestart("));
  const finBody = fin.slice(0, fin.indexOf("\n/**", 10));
  check(
    "pressing restart is what calls the restart",
    /finishUpdateRestart\(host, upd\)/.test(runBody) && /API\.post\("\/api\/host\/restart"/.test(finBody)
  );
  /* The reload is reloadFresh() now, not a bare location.replace: it
     drops the Cache Storage and unregisters the service worker first,
     because a cache-busting query string does not touch either and
     they are where the previous version was still being served from.
     The ordering this check exists for is unchanged. */
  check(
    "and the wait for the engine still happens before the reload",
    finBody.indexOf("waitForEngine(") > 0
      && finBody.lastIndexOf("reloadFresh(") > finBody.indexOf("waitForEngine("),
    "the fix for the raw keys must survive this change"
  );
  check(
    "the packs are still dropped only after the engine answers",
    finBody.indexOf("I18N.clearCache()") > finBody.indexOf("waitForEngine(")
      && finBody.indexOf("I18N.clearCache()") < finBody.lastIndexOf("reloadFresh(")
  );
  check(
    "deferring does not reload the page",
    /* host.remove() became closeOverlay(host): the takeover now also
       locks the page behind it against scrolling, and the flag has to
       come off at every one of the four ways out. What is tested is
       unchanged - it closes, it does not reload. */
    /upd-inst-later[\s\S]{0,400}closeOverlay\(host\)/.test(runBody)
      && !/upd-inst-later[\s\S]{0,400}(?:location\.replace|reloadFresh)/.test(runBody),
    "a new desk against an old engine is the one pairing nobody tested"
  );
}

console.log("\n=== no browser dialogs anywhere ===");
{
  check(
    "the update confirmation is the desk's own modal",
    /const go = await askConfirm\(/.test(APP) && /await runUpdateInstall\(upd\)/.test(APP)
  );
  check(
    "and not one window.confirm is left in the app",
    !/window\.confirm\(/.test(APP) && !/[^.\w]confirm\(/.test(APP.replace(/askConfirm\(/g, "")),
    "they ignore the theme, cannot read right-to-left, and can be suppressed by the browser"
  );
  check(
    "deleting a strategy asks through the same dialog",
    /async function deleteCustomStrategy[\s\S]{0,500}askConfirm\(/.test(APP)
  );
}

const failed = results.filter((r) => !r.ok);
setTimeout(() => {
  const f2 = results.filter((r) => !r.ok);
  console.log(`\nupdate-install: ${results.length - f2.length} of ${results.length}`);
  if (f2.length) process.exit(1);
}, 50);
void failed;
