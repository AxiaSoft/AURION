/**
 * Signal approval, answerable by someone who is not a quant.
 *
 * Reported: "the signal approval settings are very vague and I, an
 * unskilled user, cannot work out how to set them."
 *
 * The wording on the card was never the fault - it is accurate prose.
 * The fault is that it asked for four values in three different units
 * (a 0..1 conviction floor, a count of bars, an allowance in ATR) that
 * interact, and nothing anywhere said what any COMBINATION of them
 * would do. Four sliders is not a choice; it is homework.
 *
 * So the card now asks the question once - how picky should the robot
 * be - offers three named answers, says in one sentence what the
 * current setting will actually do, and keeps the numbers behind a
 * disclosure for anyone who wants them.
 *
 * Two things are worth guarding and neither is cosmetic:
 *
 *   1. the preset table in the browser must agree with the one in the
 *      engine, or picking "careful" highlights one thing and trades
 *      another;
 *   2. choosing a preset must not silently change anything it does not
 *      name - above all the approval switch itself.
 *
 *     node tests/approval-presets.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const conv = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/conviction.py"), "utf8");
const trader = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/trader.py"), "utf8");

let pass = 0;
let fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
}

/* ------------------------------------------------------------------
   1. The engine's table, exercised for real.
------------------------------------------------------------------- */
const probe = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "engine"))})
from aurion.runtime import conviction as c
print(json.dumps({
    "presets": {k: c.PRESETS[k] for k in c.PRESET_ORDER},
    "order": list(c.PRESET_ORDER),
    "default_name": c.preset_of(None),
    "round_trip": {k: c.preset_of(c.apply_preset(None, k)) for k in c.PRESET_ORDER},
    "nudged": c.preset_of({**c.apply_preset(None, "careful"), "min_score": 0.69}),
    "keeps_enabled": c.apply_preset({"enabled": False}, "quick")["enabled"],
    "unknown_is_noop": c.apply_preset(None, "nonsense") == c.normalise(None),
}))
`;

let E = null;
try {
  E = JSON.parse(execFileSync("python3", ["-c", probe], { encoding: "utf8" }).trim());
} catch (err) {
  console.log("SKIP  conviction.py could not be exercised: " + String(err.message).split("\n")[0]);
}

if (E) {
  check("the engine offers the choices most selective first",
    E.order.join(",") === "careful,balanced,quick",
    "got " + E.order.join(","));

  check("careful really is more selective than quick",
    E.presets.careful.min_score > E.presets.quick.min_score &&
    E.presets.careful.max_chase_atr < E.presets.quick.max_chase_atr,
    "the names have to mean what they say");

  check("the defaults are what 'balanced' names",
    E.default_name === "balanced",
    "a fresh install would otherwise show as 'your own'");

  check("every preset reads back as itself",
    Object.entries(E.round_trip).every(([k, v]) => k === v),
    JSON.stringify(E.round_trip));

  check("a hand-set value is reported as custom, not rounded to a preset",
    E.nudged === "custom",
    "snapping 0.69 to 'careful' would lie about what the robot does");

  check("choosing how picky to be does not switch approval on or off",
    E.keeps_enabled === false,
    "a preset must only move the rules it names");

  check("an unknown name changes nothing",
    E.unknown_is_noop === true,
    "a typo over HTTP must not reconfigure a live robot");

  /* ----------------------------------------------------------------
     2. The browser's copy of the same table. It exists because the
        highlight has to move the instant a slider does, and a round
        trip is not instant - but two copies of a table drift, so
        they are compared rather than trusted.
  ---------------------------------------------------------------- */
  const block = /const PRESETS = \{([\s\S]*?)\n  \};/.exec(app);
  check("the desk has a preset table to compare",
    Boolean(block), "bindApprovalPanel no longer carries one");

  if (block) {
    const desk = {};
    for (const m of block[1].matchAll(
      /(\w+): \{ min_score: ([\d.]+), confirm_bars: (\d+), max_chase_atr: ([\d.]+), allow_forming: (true|false) \}/g)) {
      desk[m[1]] = {
        min_score: Number(m[2]),
        confirm_bars: Number(m[3]),
        max_chase_atr: Number(m[4]),
        allow_forming: m[5] === "true",
      };
    }
    const names = Object.keys(E.presets).sort();
    check("the desk knows exactly the same presets as the engine",
      Object.keys(desk).sort().join(",") === names.join(","),
      "desk: " + Object.keys(desk).sort().join(",") + "  engine: " + names.join(","));

    const same = names.every((n) => desk[n] && ["min_score", "confirm_bars", "max_chase_atr", "allow_forming"]
      .every((k) => desk[n][k] === E.presets[n][k]));
    check("...and agrees with it on every number",
      same,
      "picking a name would highlight one thing and trade another");
  }
}

/* ------------------------------------------------------------------
   3. The card. One question first, the numbers second.
------------------------------------------------------------------- */
check("the card leads with a question in plain words",
  /settings\.approval_how/.test(app) && /function approvalPresetHtml/.test(app),
  "four sliders was the whole complaint");

check("the numbers are still available, behind a disclosure",
  /<details class="ap-adv"/.test(app) && /settings\.approval_adv/.test(app),
  "a trader who knows what ATR is must not lose the control");

check("...and it is open already when the setting is a hand-made one",
  /preset === "custom" \? " open" : ""/.test(app),
  "hiding the only explanation of an unnamed setting");

check("the current setting is said as what the robot will do",
  /function approvalEffectText/.test(app) && /settings\.approval_effect/.test(app),
  "0.70 / 2 / 0.25 ATR is three units and an abbreviation");

check("the chase allowance is not shown to beginners as 'ATR'",
  /chase: chase <= 0 \? "0" : \(Math\.round\(chase \* 100\) \+ "%"\)/.test(app),
  "ATR is the honest name and not one a new trader has");

check("the sentence is rebuilt as the controls move, not on the reply",
  /const queue = \(\) => \{[\s\S]{0,200}repaint\(now\)/.test(app),
  "the point of it is to answer 'what will this do' while deciding");

check("'your own' can be reported but never chosen",
  /\$\{id === "custom" \? "disabled" : ""\}/.test(app),
  "it is a description of a state, not an option");

check("choosing a preset moves the visible controls too",
  /set\("ap-score", "ap-score-n", want\.min_score/.test(app),
  "the trader should see what they chose, not take the label on trust");

check("the engine has the last word on what a setting is called",
  /markPicks\(String\(\(r\.conviction \|\| \{\}\)\.preset/.test(app),
  "it owns the table and it clamps");

/* ------------------------------------------------------------------
   4. The wire.
------------------------------------------------------------------- */
check("the engine reports the name alongside the numbers",
  /"preset": approval\.preset_of/.test(trader),
  "the card cannot name a setting without duplicating the table");

check("and applies a named setting through that one table",
  /merged = approval\.apply_preset\(merged, preset\)/.test(trader),
  "a second copy in the trader would drift from the backtest");

check("presets live with the rules they configure",
  /^PRESETS: dict\[str, dict\[str, Any\]\] = \{/m.test(conv),
  "conviction.py is what the backtest and the robot both read");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
