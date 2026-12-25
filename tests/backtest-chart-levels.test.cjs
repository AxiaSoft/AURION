/**
 * The backtest chart has to say what the trade was run on.
 *
 * Asked for in these words: the backtest chart should show the stop,
 * the target and the entry, where the trade became risk-free, and
 * which rung the profit was taken at.
 *
 * None of it was there. A mark carried a price, a direction and a
 * result; the chart drew a triangle and a dot. So the one picture
 * meant to explain a trade could not answer the question anyone
 * actually has of a losing one - was the stop where I asked for it,
 * and how close did this come to the target - nor the question of a
 * winning one, which is whether the target worked or the ladder did.
 *
 * Two halves, and both have to hold or the feature is decorative:
 * the engine has to RECORD the stop moves it was already making, and
 * the desk has to draw them.
 *
 * Source-level: a canvas cannot be driven from Node, and what was
 * missing here was data and drawing calls, not a value.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const ENGINE = fs.readFileSync(path.join(ROOT, "engine/aurion/backtest/engine.py"), "utf8");
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));
const FA = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/fa.json"), "utf8"));
const AR = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/ar.json"), "utf8"));

let pass = 0, fail = 0;
function check(what, ok, why) {
  if (ok) { pass++; console.log("  ok   " + what); return; }
  fail++;
  console.log("  x    " + what + (why ? "\n       " + why : ""));
}
function section(t) { console.log("\n" + t); }

/** A javascript function body, from its `function` line to the next one. */
function fnBody(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const next = src.indexOf("\nfunction ", at + 1);
  return src.slice(at, next < 0 ? src.length : next);
}

section("The engine remembers the stop moves it makes");

check(
  "a stop move is recorded through one place",
  /def _note_managed\(/.test(ENGINE),
  "three rules move the stop; three copies of the bookkeeping is how they start to differ",
);
check(
  "the move knows which bar it happened on",
  /position\["managed_at"\] = bar\.get\("time"\)/.test(ENGINE),
  "a horizontal line says what the stop became, never when",
);
check(
  "every move is kept, not only the last",
  /position\["managed_steps"\]|managed_steps/.test(ENGINE)
    && /steps\.append\(\{"at": bar\.get\("time"\), "sl": sl, "why": reason\}\)/.test(ENGINE),
  "a ladder that climbed three rungs is three decisions",
);
check(
  "the list cannot grow without bound",
  /if len\(steps\) < 24:/.test(ENGINE),
  "this rides on every trade in the result payload",
);
check(
  "all three stop rules go through it",
  (ENGINE.match(/self\._note_managed\(/g) || []).length >= 3,
  "the ladder, the risk-free percentages and the R rules",
);

section("The desk carries the levels out to the chart");

const marks = fnBody(APP, "btDoneMarks");
check("the mark carries the stop", /\bsl: t\.sl\b/.test(marks));
check(
  "and the stop as it was PLACED",
  /sl0: t\.initial_sl/.test(marks),
  "the difference between the two IS the risk-free move - with only the final stop, "
  + "a managed trade looks as though it was always protected",
);
check("and the target", /\btp: t\.tp\b/.test(marks));
check("and which rule moved the stop", /managed: t\.managed/.test(marks));
check("and when", /managedAt: t\.managed_at/.test(marks));
check("and every rung", /steps: Array\.isArray\(t\.managed_steps\)/.test(marks));

section("The chart draws them");

const draw = fnBody(APP, "drawReplayChart");
check(
  "the target widens the price scale to fit",
  /const shown = S\._btHover;/.test(draw) && /lo = Math\.min\(lo, v\); hi = Math\.max\(hi, v\);/.test(draw),
  "a target is usually outside the range the candles reached - that is what makes it a "
  + "target - and drawn without widening it pins to the top edge, which looks like a near miss",
);
check(
  "only the hovered trade widens it",
  /if \(shown\) \{/.test(draw),
  "the chart must not permanently zoom out around a target nobody asked about",
);
check(
  "entry, stop and target are each drawn",
  /bt\.lv_entry/.test(draw) && /bt\.lv_sl/.test(draw) && /bt\.lv_tp/.test(draw),
);
check(
  "the risk-free line is drawn only when the stop actually moved",
  /Math\.abs\(slNow - sl0\) > 1e-9/.test(draw),
);
check(
  "a level spans its own trade and no further",
  /levelBand = \{ x0:/.test(draw),
  "a full-width line reads as a level the chart believes in, not one trade's stop",
);
check(
  "the moment the stop moved is marked on its own bar",
  /hover\.steps/.test(draw) && /for \(const step of hover\.steps\)/.test(draw),
  "when a trade stopped being able to lose money is the most useful thing on a managed trade",
);
check(
  "the rung that took the profit is written by the exit",
  /btRungName\(hover\.reason\)/.test(draw),
  "the dot already says it closed in profit; it does not say the ladder closed it at rung two",
);
check(
  "levels are drawn under the candles and labelled over them",
  draw.indexOf("const levels = [];") < draw.indexOf("for (let i = 0; i < bars.length; i++)")
    && draw.indexOf("for (const lv of levels)") > draw.indexOf("for (let i = 0; i < bars.length; i++)"),
  "a level must never hide the bar that tested it",
);

section("The labels are words, not codes");

check("a ladder code becomes a rung", /function btManagedName\(/.test(APP)
  && /\^ladder\(\[\\d\.\]\+\)\$/.test(APP));
check(
  "only a laddered close counts as a rung",
  /if \(!raw\.startsWith\("take_profit_"\)\) return "";/.test(APP),
  "anything else closed for a different reason",
);
check(
  "an unknown code is printed rather than swallowed",
  /return said && said !== key \? said : raw;/.test(APP),
  "a missing translation must not blank the label",
);

section("Every language has the words");

for (const [name, pack] of [["en", EN], ["fa", FA], ["ar", AR]]) {
  const bt = pack.bt || {};
  const keys = ["lv_entry", "lv_sl", "lv_tp", "lv_free", "lv_rung"];
  const missing = keys.filter((k) => !bt[k]);
  check(`${name} has all the level labels`, missing.length === 0, missing.join(", "));
  check(`${name}'s rung label keeps its number`, String(bt.lv_rung || "").includes("{n}"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
