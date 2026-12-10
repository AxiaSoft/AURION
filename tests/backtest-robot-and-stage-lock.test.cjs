/**
 * Two reports about the backtest.
 *
 *   1. There was no way to reach the robot's trade settings from the
 *      backtest. The run is executed under them - the lot sizing, the
 *      slots, the stops, the filters - and the only way to change
 *      them was to leave the page, find the settings section and come
 *      back. A button is wanted there, opening the WHOLE robot
 *      settings page, and the run must not care whether the robot is
 *      switched on: the same rule the prop switch already follows.
 *
 *   2. A prop stage passed during a backtest did not stay passed. The
 *      ladder was recomputed from the run's current gain on every
 *      snapshot, so a rung turned green and then amber again when the
 *      open trade gave the profit back. Once passed it must lock, the
 *      ladder must move to the next stage, and when the last one is
 *      passed the run must STOP and celebrate exactly as a live pass
 *      does.
 *
 *     node tests/backtest-robot-and-stage-lock.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const CSS = read("apps/web/css/app.css");
const HTML = read("apps/web/index.html");
const TRADER = read("engine/aurion/runtime/trader.py");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);
const STAGES = require("../apps/web/js/prop-stages.js");

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);
/** A function body, to the next top-level function. */
const fn = (sig) => {
  const at = APP.indexOf(sig);
  if (at < 0) return "";
  const next = APP.indexOf("\nfunction ", at + sig.length);
  return APP.slice(at, next < 0 ? at + 6000 : next);
};

/* ───────────────── 1. the way to the trade settings ───────────────── */
section("The backtest can reach the robot's own settings");

check("there is a button for it in the backtest form",
  /id="bt-robot-go"/.test(APP) && /id="bt-robot-set"/.test(APP),
  "the run is executed under these settings and there was no way to them from here");

check("...and it is wired to open the page",
  /const robotGo = \$\("bt-robot-go"\);[\s\S]{0,120}robotGo\.onclick = \(\) => openRobotFocus\(\);/.test(APP));

check("it opens the real robot settings page, not a second copy of it",
  (() => {
    const body = fn("function openRobotFocus()");
    return /S\._setFocus = "robot"/.test(body) && /show\("settings"\)/.test(body)
      && /if \(S\._setFocus === "robot"\) \{[\s\S]{0,900}\$\{robotPanelHtml\(\)\}/.test(APP);
  })(),
  "a trade setting that exists in two forms is a trade setting that disagrees with itself");

check("the focused page carries the way back, both of them",
  (() => {
    const at = APP.indexOf('if (S._setFocus === "robot") {');
    const body = APP.slice(at, at + 1400);
    return /focusBackFabHtml\(\)/.test(body) && /id="set-focus-back"/.test(body);
  })(),
  "a page with no exit is a page the trader has to restart out of");

check("...and its controls are bound by the binder the settings section already uses",
  (() => {
    const at = APP.lastIndexOf('if (S._setFocus === "robot") {');
    const body = APP.slice(at, at + 600);
    return /bindRobotPanel\(\);/.test(body) && /closeSetFocus\(\)/.test(body);
  })(),
  "a second binder is a second set of handlers to keep in step");

check("the trader is told the run ignores the robot's on/off switch",
  (() => {
    const en = PACKS.find(([c]) => c === "en")[1];
    return /whether the robot is switched on/i.test(en.bt.robot_set_hint)
      && /whether the robot is switched on/i.test(en.settings.robot_focus_hint);
  })(),
  "the first control on that page is the switch, and it does not apply to a replay");

check("the engine really does not consult it when a backtest is launched",
  (() => {
    const at = TRADER.indexOf("async def backtest(self, body");
    const end = TRADER.indexOf("\n    async def ", at + 10);
    const body = TRADER.slice(at, end < 0 ? at + 40000 : end);
    return at > 0 && !/self\.auto_trade/.test(body);
  })(),
  "a trader must not have to arm the live desk in order to run a test");

check("the new strings are in all three packs, and translated",
  (() => {
    const get = (p, k) => k.split(".").reduce((o, s) => (o || {})[s], p);
    const keys = ["bt.robot_set", "bt.robot_set_hint", "bt.robot_settings",
      "settings.robot_focus_title", "settings.robot_focus_hint"];
    const en = PACKS.find(([c]) => c === "en")[1];
    return PACKS.every(([, p]) => keys.every((k) => typeof get(p, k) === "string" && get(p, k).length))
      && PACKS.filter(([c]) => c !== "en")
        .every(([, p]) => keys.every((k) => get(p, k) !== get(en, k)));
  })());

check("the row has a shape of its own in the stylesheet",
  /\.bt-robot-set\{/.test(CSS.replace(/\s*\n\s*/g, "")) || /\.bt-robot-set\s*\{/.test(CSS));

/* ───────────────── 2. a passed stage stays passed ───────────────── */
section("A stage passed in a backtest is locked");

check("the walk is one function, given the mark it must not fall below",
  typeof STAGES.replay === "function");

check("a rung passed on an earlier snapshot is still passed on a worse one",
  (() => {
    const stages = [{ name: "a", target: 8 }, { name: "b", target: 5 }];
    const first = STAGES.replay(9, stages, null);
    const later = STAGES.replay(1, stages, first);
    return first.stages[0].state === "passed" && later.stages[0].state === "passed"
      && later.best === 9;
  })(),
  "a green rung turning amber again is the whole of the report");

check("the mark is only ever raised",
  (() => {
    const stages = [{ name: "a", target: 8 }];
    const a = STAGES.replay(3, stages, null);
    const b = STAGES.replay(2, stages, a);
    const c = STAGES.replay(6, stages, b);
    return a.best === 3 && b.best === 3 && c.best === 6;
  })());

check("a snapshot with no gain in it lowers nothing",
  (() => {
    const stages = [{ name: "a", target: 8 }];
    const a = STAGES.replay(9, stages, null);
    const b = STAGES.replay(NaN, stages, a);
    return b.best === 9 && b.stages[0].state === "passed" && b.known === false;
  })());

check("the ladder moves on: the next stage takes what the last one left",
  (() => {
    const stages = [{ name: "a", target: 8 }, { name: "b", target: 5 }];
    const r = STAGES.replay(11, stages, null);
    return r.stages[0].state === "passed" && r.stages[1].state === "running"
      && Math.abs(r.stages[1].got - 3) < 1e-9 && r.passed === 1;
  })());

check("every rung behind it is reported as complete, and only then",
  (() => {
    const stages = [{ name: "a", target: 8 }, { name: "b", target: 5 }];
    return STAGES.replay(12, stages, null).complete === false
      && STAGES.replay(13, stages, null).complete === true;
  })());

check("a breach fails the running rung and leaves the banked ones alone",
  (() => {
    const stages = [{ name: "a", target: 8 }, { name: "b", target: 5 }];
    const r = STAGES.replay(9, stages, { dead: true });
    return r.stages[0].state === "passed" && r.stages[1].state === "failed";
  })());

check("no ladder is never complete",
  STAGES.replay(50, [], null).complete === false,
  "a trader with no stages entered has not passed a challenge");

/* ───────────────── 3. the desk side of the lock ───────────────── */
section("The desk keeps one mark per run");

check("the mark is kept against the run that made it",
  (() => {
    const body = fn("function btRunKey()");
    return /bt\.started/.test(body) && /bt\.symbol/.test(body) && /bt\.timeframe/.test(body);
  })(),
  "the next backtest must start at the bottom of the ladder");

check("a new run resets it rather than inheriting yesterday's result",
  /if \(!mark \|\| mark\.key !== key\) mark = S\._btLadder = \{ key, best: null, dead: false, told: false \};/
    .test(fn("function btLadderMark(gain, dead)")));

check("both the renderer and the repaint go through the one mark",
  /btLadderMark\(gain, dead\)/.test(fn("function propLadderHtml(gain, dead)"))
  && /btLadderMark\(gain, dead\)/.test(fn("function paintPropLadder(host, gain, dead)")),
  "two marks for one run is two ladders that disagree");

check("the repaint hands its reading back so the run can be judged on it",
  /return read;/.test(fn("function paintPropLadder(host, gain, dead)"))
  && /const ladder = paintPropLadder\(host, Number\(pr\.total_move_pct\), Boolean\(pr\.locked\)\);/
    .test(fn("function paintPropGauges(box, pr)")));

/* ───────────────── 4. the last rung ───────────────── */
section("Passing the last stage stops the run and celebrates");

check("the watcher is called on every snapshot of the prop panel",
  /btLadderWatch\(ladder\);/.test(fn("function paintPropGauges(box, pr)")));

check("...and does nothing until the ladder is complete",
  /if \(!read \|\| !read\.complete\) return false;/.test(fn("function btLadderWatch(read)")));

check("the run is stopped rather than replayed past the finish line",
  /if \(bt\.running\) cancelBacktest\(\);/.test(fn("function btLadderCelebrate(read)")),
  "every bar after the challenge is won is answering a question nobody asked");

check("the celebration is the live one, not a second copy of it",
  /showPropStageModal\("funded", \{/.test(fn("function btLadderCelebrate(read)")),
  "\"the same confetti as a live pass\" is the requirement");

check("...and that modal really does throw confetti on a good verdict",
  (() => {
    const body = fn("function showPropStageModal(kind, read)");
    return /const good = kind !== "failed";/.test(body) && /pst-confetti/.test(body);
  })());

check("it fires once per run, not once per snapshot",
  (() => {
    const body = fn("function btLadderCelebrate(read)");
    return /if \(mark\.told\) return false;/.test(body) && /mark\.told = true;/.test(body);
  })(),
  "a cancel takes a moment, and the snapshots keep coming while it does");

/* ───────────────── wiring ───────────────── */
section("The desk loads what it was given");

check("the two edited files carry a fresh cache stamp",
  (() => {
    const app = /js\/app\.js\?v=desk(\d+)/.exec(HTML);
    const css = /css\/app\.css\?v=desk(\d+)/.exec(HTML);
    const lib = /js\/prop-stages\.js\?v=desk(\d+)/.exec(HTML);
    return app && css && lib
      && Number(app[1]) >= 346 && Number(css[1]) >= 298 && Number(lib[1]) >= 2;
  })());

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
