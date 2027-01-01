/**
 * The strategy page, and automatic money management — the desk side.
 *
 * Three things were asked for on the strategy page:
 *
 *   1. a broken strategy file must not take the section down (the
 *      engine half is engine/tests/test_strategy_section_survives.py;
 *      what is checked here is that the desk still has the card that
 *      names the file and the exact error);
 *   2. the code editor goes behind a "View code" button - a
 *      permanently-open code box is most of the page on a laptop and
 *      on the common path (drop a .py in, press upload) nobody ever
 *      types in it;
 *   3. the live strategy-status banner is deleted. It repeated three
 *      things the page already showed, and its last-signal pill named
 *      whichever strategy spoke last, so on a multi-strategy desk it
 *      disagreed with the cards underneath it.
 *
 * And one on the settings page: automatic money management, where the
 * loss cap is a percentage of live equity instead of a fixed amount
 * that goes stale.
 *
 *     node tests/strategy-section-and-money.test.js
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let fails = 0;
const check = (name, fn) => {
  try {
    const note = fn();
    console.log("ok   " + name + (note ? "  (" + note + ")" : ""));
  } catch (e) {
    fails++;
    console.log("FAIL " + name + "\n       " + (e && e.message ? e.message : e));
  }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const appJs = read("apps/web/js/app.js");
const appCss = read("apps/web/css/app.css");
const langs = {
  en: JSON.parse(read("lang/en.json")),
  fa: JSON.parse(read("lang/fa.json")),
  ar: JSON.parse(read("lang/ar.json")),
};

/** The body of one top-level function, by brace counting. */
function body(name) {
  const at = appJs.indexOf(`function ${name}(`);
  if (at === -1) throw new Error(`${name} is gone from app.js`);
  let depth = 0;
  const from = appJs.indexOf("{", at);
  for (let i = from; i < appJs.length; i++) {
    if (appJs[i] === "{") depth++;
    else if (appJs[i] === "}" && --depth === 0) return appJs.slice(from, i + 1);
  }
  throw new Error(`cannot find the end of ${name}`);
}

/** The strategies view, sliced by its own bounds rather than a line count. */
function strategiesView() {
  const at = appJs.indexOf("  strategies() {");
  if (at === -1) throw new Error("the strategies view is gone");
  const end = appJs.indexOf("\n  execution() {", at);
  if (end === -1) throw new Error("cannot find the end of the strategies view");
  return appJs.slice(at, end);
}

// ── 1. no broken-file card ───────────────────────────────────────────
/* It was deleted: a strategy the trader had removed went on being
   named there after a restart, and the notice was asked for in full
   - "do not show this error at all". See tests/strategy-faults. */
check("the strategies view shows no broken-file card", () => {
  const view = strategiesView();
  if (/strategyFaultCards|st-broken/.test(view)) throw new Error("the fault card is still rendered");
});

check("and nothing builds one", () => {
  if (/function strategyFaultCards/.test(appJs)) throw new Error("the builder is still in app.js");
});

// ── 2. the editor behind a button ─────────────────────────────────────
check("the uploader has a View code button", () => {
  const fn = body("strategyUploadCard");
  if (!fn.includes('id="st-code-btn"')) throw new Error("no button");
  if (!fn.includes("strategies.view_code")) throw new Error("the button has no translated label");
  if (!/aria-controls="st-code-wrap"/.test(fn)) throw new Error("the button is not wired to the panel");
});

check("the editor ships closed", () => {
  const fn = body("strategyUploadCard");
  if (!/id="st-code-wrap" hidden/.test(fn)) {
    throw new Error("the code box is open by default again");
  }
});

check("one function owns the open state", () => {
  const fn = body("setStrategyCodeOpen");
  for (const bit of ["wrap.hidden", "aria-expanded", "strategies.hide_code"]) {
    if (!fn.includes(bit)) throw new Error("setStrategyCodeOpen does not set " + bit);
  }
  // The label, the aria state and the panel cannot disagree as long as
  // exactly one place writes the panel's hidden attribute. Counted on
  // the WRITE, not on mentions of the id: reading it back
  // (strategyCodeIsOpen) is fine and is how the toggle knows which way
  // to go.
  // (Counted on $("st-code-wrap") lookups that are then written to, so
  // an unrelated `wrap` elsewhere in app.js does not count.)
  const lookups = appJs.split('$("st-code-wrap")').length - 1;
  if (lookups !== 2) {
    throw new Error(`${lookups} places reach for the panel, expected 2 (the setter and the reader)`);
  }
});

check("it opens itself when there is something to look at", () => {
  if (!/setStrategyCodeOpen\(true\)/.test(body("takeStrategyFile"))) {
    throw new Error("a dropped file stays hidden behind the button");
  }
  if (!/setStrategyCodeOpen\(true\)/.test(body("restoreStrategyEditor"))) {
    throw new Error("editing an existing strategy does not open the editor");
  }
});

check("the button is bound", () => {
  const fn = body("bindStrategyUpload");
  if (!/st-code-btn/.test(fn)) throw new Error("nothing binds the button");
  if (!/setStrategyCodeOpen\(!strategyCodeIsOpen\(\)\)/.test(fn)) {
    throw new Error("the button does not toggle");
  }
});

check("an open editor is a real editor, not a porthole", () => {
  const at = appCss.indexOf(".st-src{");
  if (at === -1) throw new Error("the editor has no style");
  const rule = appCss.slice(at, appCss.indexOf("}", at));
  if (/min-height:\s*1?[0-9]{1,2}px/.test(rule)) {
    throw new Error("the editor is back to a fixed few lines: " + rule);
  }
  if (!/min-height:\s*min\(/.test(rule)) throw new Error("no viewport-relative height");
  if (!/mono/.test(rule)) throw new Error("code is not in a monospaced face");
});

// ── 3. the live banner is gone ────────────────────────────────────────
check("the live status banner has been removed, not hidden", () => {
  const view = strategiesView();
  if (view.includes("st-live-sig")) throw new Error("the last-signal pill is still there");
  if (view.includes("auto-banner")) throw new Error("the banner markup is still there");
  if (appJs.includes('$("st-live-sig")')) throw new Error("the patcher still paints a pill that cannot exist");
});

check("the strategy cards themselves are untouched", () => {
  const view = strategiesView();
  if (!view.includes("strategyLiveCards()")) throw new Error("the cards went with the banner");
  if (!view.includes('id="st-live-grid"')) throw new Error("the grid the patcher keys off is gone");
});

// ── 4. automatic money management ─────────────────────────────────────
check("the money card offers both modes", () => {
  if (!appJs.includes('id="money-mode-tabs"')) throw new Error("no mode switch");
  for (const key of ["money.mode_fixed", "money.mode_auto"]) {
    if (!appJs.includes(key)) throw new Error("missing label " + key);
  }
});

check("automatic mode asks for nothing at all", () => {
  /* Reported: "make the automatic mode really automatic - the robot
     should work the stop out from its own signal, not from a
     percentage of equity I type in." A field here would mean it is
     still the trader deciding. */
  if (appJs.includes('id="st-money-pct"')) throw new Error("the percentage field is back");
  if (!appJs.includes('id="st-money-auto-note"')) {
    throw new Error("the card does not say what the robot decided");
  }
  const fn = body("signalRiskPct");
  if (!/autoRiskPct\(/.test(fn)) {
    throw new Error("the decided percentage skips the engine's bounds and the prop ceiling");
  }
});

check("saving sends the mode, and happens without a button", () => {
  if (/id="st-money-save"/.test(appJs)) throw new Error("the save button is back");
  const at = appJs.indexOf("const saveMoney = async");
  if (at === -1) throw new Error("the save handler is gone");
  const fn = appJs.slice(at, at + 1400);
  if (!/mode:\s*auto \? "auto" : "fixed"/.test(fn)) throw new Error("the mode is not sent");
  if (/risk_pct:/.test(fn)) throw new Error("the desk still sends a percentage it no longer asks for");
});

/* This check used to look for the literal `equity * live` inside
   liveMoney, and it passed happily for as long as that arithmetic was
   WRONG: `live` was taken from risk_pct_effective, the engine's answer
   for the SAVED percentage, so the preview never moved off the saved
   value however much the field changed. Spelling is not agreement.

   The arithmetic now lives in one place, autoRiskCap, which is run
   against the engine's own implementation over a shared table of cases
   in tests/fixtures/auto-risk-cap.json (tests/auto-risk-cap-agrees.test.cjs).
   What is left to check here is that liveMoney actually delegates to it
   rather than growing a second copy again. */
check("the preview goes through the one shared rule, not a copy of it", () => {
  const fn = body("liveMoney");
  if (!/signalRiskPct\(/.test(fn)) {
    throw new Error("the preview does not use the shared signal-risk rule");
  }
  if (/Math\.round\(equity/.test(fn)) {
    throw new Error("the preview has its own rounding again");
  }
  if (!/scope: "trade"/.test(fn)) {
    throw new Error("the preview lets the automatic cap be read per lot");
  }
});

check("the one sentence under the fields covers every state", () => {
  /* The four stacked notes under this card were merged into one line
     when the trader asked for the money card to be rewritten. That
     line still has to answer for each state the old ones covered -
     held, waiting for equity, the normal case, the prop ceiling, a
     cap of zero and the fixed amount. */
  const fn = body("moneyLine");
  for (const key of ["money.auto_held", "money.auto_no_equity", "money.auto_now",
                     "money.auto_prop", "money.off", "money.fixed_now", "money.reach"]) {
    if (!fn.includes(key)) throw new Error("missing " + key);
  }
});

check("the words say the automatic rule is never silently off", () => {
  const en = langs.en.money;
  if (!/not off|still on|still active/i.test(en.auto_held)) {
    throw new Error("auto_held does not say the rule is still being applied");
  }
  if (!/never silently off|fixed amount/i.test(en.auto_no_equity)) {
    throw new Error("auto_no_equity does not say what happens while equity is unknown");
  }
});

check("every new string exists in all three packs", () => {
  const want = {
    money: ["mode_fixed", "mode_auto", "auto_signal", "auto_read", "auto_unread", "auto_now",
      "auto_prop", "auto_held", "auto_no_equity", "fixed_now", "legacy_lot", "saved_auto"],
    strategies: ["view_code", "hide_code", "code_lines"],
  };
  for (const [lang, pack] of Object.entries(langs)) {
    for (const [group, keys] of Object.entries(want)) {
      for (const key of keys) {
        if (!pack[group] || !pack[group][key]) throw new Error(`${lang} is missing ${group}.${key}`);
      }
    }
  }
});

// ── the view still parses and balances ────────────────────────────────
check("the strategies view is balanced markup", () => {
  const view = strategiesView();
  const opens = (view.match(/<div/g) || []).length;
  const closes = (view.match(/<\/div>/g) || []).length;
  if (opens !== closes) throw new Error(`${opens} <div> vs ${closes} </div>`);
});

check("the money card is balanced markup", () => {
  const at = appJs.indexOf('<div class="card" id="set-money">');
  if (at === -1) throw new Error("the money card is gone");
  const end = appJs.indexOf("function moneyLegacyHtml", at);
  const card = appJs.slice(at, appJs.indexOf("</div>", end) + 6);
  const opens = (card.match(/<div/g) || []).length;
  const closes = (card.match(/<\/div>/g) || []).length;
  if (opens !== closes) throw new Error(`${opens} <div> vs ${closes} </div>`);
  return opens + " divs";
});

check("app.js still parses", () => {
  new vm.Script(appJs, { filename: "app.js" });
});

console.log(fails ? `\n${fails} FAILED` : "\nall good");
process.exitCode = fails ? 1 : 0;
