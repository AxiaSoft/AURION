/**
 * Money management, rewritten - and the em dash, gone.
 *
 * Two reports, from the trader, in their words:
 *
 *   - "rewrite the money management in the robot settings from
 *      scratch and delete the settings that are ambiguous";
 *   - "remove the — character from every text in the program".
 *
 * The ambiguous setting was the per-trade / per-0.01-lot reading: one
 * field labelled "maximum loss" whose amount depended on a tab beside
 * it, and which failed in the expensive direction because people
 * raise their size long before they revisit their risk settings. It
 * is gone, the cap is per trade, and the four notes that used to
 * stack under the card are one sentence.
 *
 *     node tests/money-rewrite-and-dashes.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};

console.log("\nThe money card asks one question");

const CARD = APP.slice(APP.indexOf('<div class="card" id="set-money">'),
                       APP.indexOf("function moneyLegacyHtml"));

check("the card is still there", CARD.length > 100);

check("the ambiguous reading is deleted, not hidden",
  !/money-scope-tabs/.test(APP) && !/data-scope=/.test(APP),
  "a number whose meaning depends on a tab beside it cannot be acted on");

check("...and so is every helper that existed to explain it",
  !/function moneyScopeNote/.test(APP) && !/function moneyAtLot/.test(APP)
  && !/function moneyReach/.test(APP));

check("the one choice left is a share of the account or a flat amount",
  /data-mmode="auto"/.test(CARD) && /data-mmode="fixed"/.test(CARD));

/* The share is no longer ASKED for at all: the robot decides what each
   setup is worth, so the automatic half of the card is a sentence
   rather than a field. */
check("the share is decided by the robot, not typed",
  !/id="st-money-pct"/.test(CARD) && /moneyAutoNote/.test(CARD));

check("the amount is labelled with what it counts",
  /id="st-money-unit"/.test(CARD) && /money\.per_trade/.test(APP));

check("four stacked notes became one sentence",
  (() => {
    const dead = ["st-money-ref", "st-money-at-lot", "st-money-reach", "st-money-off-note"];
    return /id="st-money-line"/.test(CARD) && dead.every((id) => !APP.includes(id));
  })(),
  "four sentences about one number is how a card stops being read at all");

check("that sentence answers for every state the notes used to cover",
  (() => {
    const fn = APP.slice(APP.indexOf("function moneyLine(money) {"),
                         APP.indexOf("function lotDp("));
    return ["money.auto_held", "money.auto_no_equity", "money.auto_now", "money.auto_prop",
      "money.off", "money.fixed_now", "money.reach", "money.unpriced"]
      .every((k) => fn.includes(k));
  })());

check("a cap of zero quotes no reach",
  /if \(!cap\) return head;/.test(APP),
  "a rule that is off has no distance to state");

check("the save always pins the reading",
  /scope: "trade"/.test(APP.slice(APP.indexOf('API.post("/api/money"'), APP.indexOf('API.post("/api/money"') + 500)));

check("a desk carrying the old reading is told rather than converted",
  /function moneyLegacyHtml/.test(APP) && /money\.legacy_lot/.test(APP),
  "changing what the robot risks without saying so is the worse of the two");

check("the words for every state are in all three packs",
  (() => {
    const KEYS = ["fixed_now", "legacy_lot", "off", "auto_now", "auto_held", "auto_no_equity",
      "mode_auto", "mode_fixed", "per_trade", "cap", "help", "title"];
    const missing = [];
    for (const [code, pack] of PACKS) {
      for (const k of KEYS) if (!String((pack.money || {})[k] || "").trim()) missing.push(code + ":" + k);
    }
    return !missing.length || missing.join(", ");
  })() === true,
  "a state with no sentence shows its own key");

check("...and the strings that only described the deleted reading are gone",
  (() => {
    const DEAD = ["scope_trade", "scope_lot", "scope_trade_note", "scope_lot_note",
      "per_lot", "at_lot", "at_lot_unpriced", "zero_off", "auto_always_on"];
    const left = [];
    for (const [code, pack] of PACKS) {
      for (const k of DEAD) if ((pack.money || {})[k] !== undefined) left.push(code + ":" + k);
    }
    return left.length ? left.join(", ") : true;
  })() === true);

console.log("\nThe em dash is gone from the product's text");

/* Comments and docstrings are the programmers' prose, not the
   product's - what was asked for is the text the trader reads. So
   this walks the strings: every language pack entry, every piece of
   shipped HTML, and the string literals in the browser code. */
const dash = (s) => s.includes("\u2014");

for (const [code, pack] of PACKS) {
  check(`the ${code} pack has none left`,
    (() => {
      const hits = [];
      const walk = (o, at) => {
        for (const [k, v] of Object.entries(o)) {
          if (typeof v === "string") { if (dash(v)) hits.push(at + k); }
          else if (v && typeof v === "object") walk(v, at + k + ".");
        }
      };
      walk(pack, "");
      return hits.length ? hits.slice(0, 6).join(", ") : true;
    })() === true);
}

for (const f of ["apps/web/index.html", "apps/web/guide.html", "apps/web/guide-backtest.html"]) {
  check(`${path.basename(f)} has none left`, !dash(read(f)));
}

check("no string literal in the browser code carries one",
  (() => {
    const files = fs.readdirSync(path.join(ROOT, "apps/web/js")).filter((f) => f.endsWith(".js"));
    const hits = [];
    for (const f of files) {
      const src = read("apps/web/js/" + f);
      /* Strings only: a line of commentary is the author talking to
         the next reader of the file, not the product talking to the
         trader. Comments go first, because an apostrophe inside one
         of them opens a "string" that swallows the rest of the file. */
      const bare = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const m of bare.matchAll(/(["'`])(?:\\.|(?!\1)[\s\S])*?\1/g)) {
        if (dash(m[0])) hits.push(f + ": " + m[0].slice(0, 40));
      }
    }
    return hits.length ? hits.slice(0, 5).join(" | ") : true;
  })() === true);

check("nor any message the engine sends to the desk",
  (() => {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : (e.name.endsWith(".py") ? [path.join(dir, e.name)] : []));
    const hits = [];
    for (const f of walk(path.join(ROOT, "engine/aurion"))) {
      const src = fs.readFileSync(f, "utf8").replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, "");
      for (const m of src.matchAll(/(["'])(?:\\.|(?!\1)[^\n])*?\1/g)) {
        if (dash(m[0])) hits.push(path.basename(f) + ": " + m[0].slice(0, 40));
      }
    }
    return hits.length ? hits.slice(0, 5).join(" | ") : true;
  })() === true);

console.log("\n" + (bad ? bad + " FAILED of " + n : n + " of " + n) + " checks passed");
process.exit(bad ? 1 : 0);
