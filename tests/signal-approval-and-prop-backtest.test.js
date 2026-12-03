/**
 * Four complaints, one change set.
 *
 *   1. "The entry is taken too late."
 *   2. "It trades a signal that is still forming - it even names the
 *      signal in the notification - when the direction is not decided
 *      yet."
 *   3. "It must confirm first, and only trade when it is confident. It
 *      should not trade every signal; it should use some judgement."
 *   4. "Put a prop option in the backtest. When it is on, the run obeys
 *      the prop rules configured in the app whether or not prop is
 *      switched on in live settings. From the backtest, a button to the
 *      prop settings, on a page showing ONLY the prop settings - no
 *      guide, no extra material - and a button back to the backtest.
 *      And every prop setting applies instantly: no save button, in
 *      settings and from the backtest alike."
 *
 * What makes these worth a test file rather than a diff is that each
 * one has a quiet way of regressing:
 *
 *   * the approval verdict has to be computed BEFORE the signal is
 *     announced, or the desk names a trade it then refuses - which is
 *     complaint 2 restated as a notification bug;
 *   * the unfinished-candle switch has to default to OFF, because the
 *     default is the behaviour that was complained about;
 *   * the prop replay must be driven by a flag on the REQUEST, not by
 *     the live prop switch, or the toggle silently does nothing for
 *     anyone whose desk is unarmed;
 *   * the focused prop page must not render the guide, or "only the
 *     prop settings" quietly becomes "the prop settings and forty rows
 *     of help";
 *   * no save button may come back anywhere in the prop form.
 *
 * The approval rules are EXECUTED through the real Python module, not
 * grepped - a grep passes for the whole life of the bug.
 *
 *     node tests/signal-approval-and-prop-backtest.test.js
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const src = fs.readFileSync('apps/web/js/app.js', 'utf8');
const sheet = fs.readFileSync('apps/web/css/app.css', 'utf8');
const css = sheet.replace(/\/\*[\s\S]*?\*\//g, '');
const html = fs.readFileSync('apps/web/index.html', 'utf8');
const trader = fs.readFileSync('engine/aurion/runtime/trader.py', 'utf8');
const btengine = fs.readFileSync('engine/aurion/backtest/engine.py', 'utf8');
const conviction = fs.readFileSync('engine/aurion/runtime/conviction.py', 'utf8');
const replay = fs.readFileSync('engine/aurion/prop/replay.py', 'utf8');
const packs = {
  en: JSON.parse(fs.readFileSync('lang/en.json', 'utf8')),
  fa: JSON.parse(fs.readFileSync('lang/fa.json', 'utf8')),
  ar: JSON.parse(fs.readFileSync('lang/ar.json', 'utf8')),
};

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL ' + m); } else console.log('ok   ' + m); };

/* Strip comments before asserting that something is ABSENT: the
   comments in this repo record what was removed, so a grep for the old
   thing matches its own obituary. */
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const grab = (name) => {
  let i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  if (src.slice(Math.max(0, i - 6), i) === 'async ') i -= 6;
  let d = 0;
  const j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (!d) return src.slice(i, k + 1); }
  }
  throw new Error('unterminated ' + name);
};

/* ============================================================ 1. the rules
 * Run the real module. These are the four refusals the complaints ask
 * for, and the one approval that proves the stage is not simply a
 * blanket "no". */
const py = `
import json, sys
sys.path.insert(0, "engine")
from aurion.runtime import conviction as c
out = {}
out["forming"] = c.judge(forming=True, score=0.9)["code"]
out["unconfirmed"] = c.judge(settings={"confirm_bars": 3}, score=0.9, agreed_bars=2)["code"]
out["low"] = c.judge(score=0.40)["code"]
out["chased"] = c.judge(score=0.9, signal_price=100.0, market_price=101.0, atr=1.0)["code"]
out["near"] = c.judge(score=0.9, signal_price=100.0, market_price=100.1, atr=1.0)["code"]
out["off"] = c.judge(settings={"enabled": False}, forming=True, score=0.0)["code"]
d = c.normalise({})
out["default_forming"] = d["allow_forming"]
out["default_enabled"] = d["enabled"]
out["clamped_floor"] = c.normalise({"min_score": 9})["min_score"]
out["unknown_score"] = c.judge(score=None)["code"]
print(json.dumps(out))
`;
let V = {};
try {
  V = JSON.parse(execFileSync('python3', ['-c', py], { encoding: 'utf8' }));
} catch (err) {
  fails++;
  console.log('FAIL the approval module runs at all: ' + (err.stderr || err.message));
}

ok(V.forming === 'forming_bar',
  'a signal read off an unfinished candle is refused (complaint 2)');
ok(V.unconfirmed === 'not_confirmed',
  'a setup that has not held for the asked-for number of closed bars is refused (complaint 3)');
ok(V.low === 'low_conviction',
  'a weak setup is refused rather than traded - the robot does not take every signal (complaint 3)');
ok(V.chased === 'chased',
  'an entry a full ATR past the level the setup named is refused (complaint 1)');
ok(V.near === 'approved',
  'and a setup that is confirmed, confident and still near its level is APPROVED - the stage is not a blanket no');
ok(V.off === 'forming_bar',
  'the unfinished-candle refusal survives the stage being switched off: direction that is not yet decided is not a preference');
ok(V.default_forming === false,
  'entries on an unfinished candle are OFF by default - the default is the behaviour that was complained about');
ok(V.default_enabled === true,
  'approval is ON by default');
ok(V.clamped_floor <= 0.95,
  'an out-of-range conviction floor is clamped rather than locking the robot out of every trade');
ok(V.unknown_score === 'approved',
  'an unscored signal is not failed by the floor - unknown must never read as zero');

/* ====================================================== 2. order of events
 * The complaint is as much about the NOTIFICATION as the trade: "it
 * sends a notification naming the signal and takes the trade". So the
 * verdict has to exist before the announcement, and the announcement
 * has to carry it. */
const dispatch = trader.slice(trader.indexOf('def _dispatch_signal'));
const body = dispatch.slice(0, dispatch.indexOf('\n    def ', 10));
const iJudge = body.indexOf('approval.judge(');
const iPublish = body.indexOf('"signal"');
ok(iJudge > 0 && iPublish > 0 && iJudge < iPublish,
  'the signal is judged BEFORE it is announced, so the desk never names a trade it is about to refuse');
ok(/armed/.test(body) && /payload\["approval"\]|\bapproval\b/.test(body),
  'the announcement carries the verdict, so a refused signal shows as unarmed with a reason');
ok(/_blocked\(/.test(body),
  'a refused signal goes through _blocked, so it is journalled with a code the desk can translate');
ok(/marked\["forming"\] = True/.test(trader) || /"forming": True/.test(trader),
  'tick-time signals are marked as forming before dispatch - a tick is by definition mid-candle');

/* ========================================================= 3. the settings
 * "Judgement" is not a number anyone else can pick, so each of these is
 * the trader's to set, persisted, and echoed back. */
ok(/if "conviction" in body:/.test(trader),
  'the approval stage is settable');
ok(/runtime\.get\("conviction"\)|"conviction"/.test(trader) && /approval\.normalise/.test(trader),
  'and is normalised on the way in, so a hand-written API body cannot install a nonsense rule');
/* The echo-back used to be exactly `dict(self.conviction)`. It now also
 * carries the preset NAME, because the card asks "how picky should the
 * robot be" before it shows any numbers and must not work out the answer
 * itself. Checked by intent - every normalised value is echoed, plus the
 * name - rather than by the old literal spelling. */
ok(/"conviction": \{\*\*dict\(self\.conviction\)/.test(trader),
  'the normalised value is echoed back, so the desk shows what is really in force');
ok(/"conviction": \{\*\*dict\(self\.conviction\),\s*\n\s*"preset": approval\.preset_of\(self\.conviction\)\}/.test(trader),
  'and is echoed with the name of the preset it matches, so the card never has to guess');
for (const id of ['ap-on', 'ap-score', 'ap-bars', 'ap-chase', 'ap-forming']) {
  ok(src.includes(`"${id}"`), `the approval card has a control for ${id}`);
}
const bindAp = grab('bindApprovalPanel');
ok(/API\.post\("\/api\/auto", \{ conviction/.test(bindAp),
  'the approval controls post themselves');
ok(/setTimeout/.test(bindAp),
  'and are debounced, so dragging a slider is one request and not two hundred');

/* ============================================= 4. prop mode in the backtest */
ok(/id="bt-prop"/.test(src), 'the backtest form has a prop toggle');
ok(/id="bt-prop-go"/.test(src), 'and a button to the prop settings beside it');
const start = grab('startBacktest');
ok(/body\.prop = true/.test(start),
  'the toggle travels on the request');
ok(/prop: btProp\(\)/.test(src),
  'the run button reads the toggle');

/* `backtest` is the request handler; `_run_backtest` is the worker it
   hands off to. The flag is read in the handler. */
const runFn = trader.slice(trader.indexOf('async def backtest(self'));
const runBody = runFn.slice(0, runFn.indexOf('\n    async def ', 10));
ok(/body\.get\("prop"\)/.test(runBody),
  'the engine reads the flag off the REQUEST');
ok(!/self\.prop\.enabled/.test(runBody.replace(/#.*$/gm, '')),
  'and does not gate it on the live prop switch - that independence is the point of the toggle');
ok(/self\.prop\.profile/.test(runBody),
  'the rules applied are the profile configured in the app');
ok(/prop_profile,/.test(trader),
  'and the profile is threaded through to the replay');

ok(/def run\([\s\S]{0,400}?prop: dict\[str, Any\] \| None = None/.test(btengine)
   || /prop: dict\[str, Any\] \| None = None/.test(btengine),
  'Backtester.run accepts a prop profile');
ok(/PropReplay\(/.test(btengine), 'and builds a replay-time rulebook from it');
for (const call of ['book.on_bar(', 'book.allow_entry(', 'book.cap_volume(', 'book.must_close(', 'book.note_close(']) {
  ok(btengine.includes(call), `the bar loop actually consults ${call.replace('book.', '').replace('(', '')}`);
}
ok(/"prop": book\.summary\(\)/.test(btengine),
  'and the account verdict comes back with the result');
/* Docstrings and comments in this file discuss the live engine's use
   of the clock, so strip them before asserting the code is free of it. */
const replayCode = replay
  .replace(/"""[\s\S]*?"""/g, '')
  .replace(/^\s*#.*$/gm, '');
ok(!/datetime\.now|time\.time/.test(replayCode),
  'the replay rulebook never reads the wall clock - a 2019 backtest is not judged against today');
ok(/def parse_bar_time/.test(replay),
  'it works off the bar stamp instead');

/* The verdict has to be visible, or the whole feature is a flag nobody
   can see the effect of. */
const verdict = grab('btPropVerdict');
ok(/prop_passed|prop_failed/.test(verdict),
  'the result says whether the account would have passed or died');
ok(/refusals/.test(verdict),
  'and how many entries the rules turned away - a curve produced under refusals is not the strategy\u2019s own curve');

/* ======================================== 5. the prop page, on its own */
ok(/_setFocus === "prop"/.test(src), 'there is a focused prop mode');
const focus = src.slice(src.indexOf('if (S._setFocus === "prop") {'));
const focusView = focus.slice(0, focus.indexOf('</div>`;') + 8);
ok(!/propGuideHtml\(\)/.test(focusView),
  'the focused page does NOT render the prop guide - "only the prop settings, no extra material"');
ok(!/set-jump|set-sheet/.test(focusView),
  'and not the settings rail or its sheet either');
ok(/propFormHtml\(\)/.test(focusView),
  'it does render the prop form - and the same one Settings uses, so there is one copy to fix');
ok(/id="set-focus-back"/.test(focusView),
  'with a way back');
ok(/function closePropFocus/.test(src) && /S\._setFocusFrom/.test(src),
  'which returns to where the trader came from, so "back to backtest" is true');
ok(/if \(view !== "settings"\) \{ S\._setFocus = ""/.test(src),
  'and leaving settings by any other route drops the mode, so Settings is never left with seven sections missing');

/* ============================================ 6. nothing left to save */
ok(!/id="pr-save"/.test(code),
  'the prop form has no save button anywhere');
ok(!/\$\("pr-save"\)/.test(code),
  'and nothing still reaches for one');
const live = grab('bindPropLive');
ok(/addEventListener\("input"/.test(live) && /addEventListener\("change"/.test(live),
  'every prop control applies itself - typed boxes and ticked boxes alike');
ok(/setTimeout\(push, \d+\)/.test(live),
  'debounced, so typing "0.5" does not briefly set the rule to 0');
ok(/focusout/.test(live) && /beforeunload/.test(live),
  'and an edit still inside the debounce window is flushed on the way out, so nothing is lost');
ok(!/reloadSettings\(\)/.test(live.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')),
  'the form is NOT re-rendered on apply - that would take the focus out of the box being typed in');
ok(/bindPropLive\(\)/.test(grab('bindPropForm')),
  'and it is wired from the one place the prop form is bound, so the backtest route gets it too');

/* ================================================= 7. words and plumbing */
for (const [name, pack] of Object.entries(packs)) {
  for (const k of ['prop', 'prop_hint', 'prop_settings', 'prop_result', 'prop_passed', 'prop_failed']) {
    ok(typeof pack.bt?.[k] === 'string' && pack.bt[k].length > 0, `${name}: bt.${k} exists`);
  }
  for (const k of ['back_to_bt', 'focus_title', 'live_note', 'live_saved', 'refuse_hours', 'refuse_locked']) {
    ok(typeof pack.risk?.[k] === 'string' && pack.risk[k].length > 0, `${name}: risk.${k} exists`);
  }
  for (const k of ['approval_on', 'approval_score', 'approval_bars', 'approval_chase', 'approval_forming']) {
    ok(typeof pack.settings?.[k] === 'string' && pack.settings[k].length > 0, `${name}: settings.${k} exists`);
  }
}
for (const name of ['fa', 'ar']) {
  ok(!/[A-Za-z]{4,}/.test(String(packs[name].bt.prop) + String(packs[name].risk.back_to_bt)),
    `${name} actually translates the new buttons rather than keeping English`);
}

ok(/\.bt-prop\{/.test(css.replace(/\s+/g, '')), 'the prop row is styled');
ok(/\.bt-prop-verdict\{/.test(css.replace(/\s+/g, '')), 'so is the verdict block');
ok(/\.pr-live-note\{/.test(css.replace(/\s+/g, '')), 'and the line that replaced the save button');
ok(/\.ap-fields\.is-off\{/.test(css.replace(/\s+/g, '')), 'the approval numbers go flat when the stage is off');
ok(/\.set-desk\.is-focus\{/.test(css.replace(/\s+/g, '')), 'the focused prop page has a layout of its own');

const stamp = (f) => (html.match(new RegExp(f.replace('.', '\\.') + '\\?v=desk(\\d+)')) || [])[1];
ok(Number(stamp('app.css')) >= 270, 'the stylesheet cache stamp was bumped');
ok(Number(stamp('app.js')) >= 294, 'the script cache stamp was bumped');

ok(/def normalise/.test(conviction) && !/open\(|requests\./.test(conviction),
  'the approval module stays pure - no I/O, so it is testable without a terminal');

console.log(fails ? `\n${fails} failed` : '\nall good');
process.exit(fails ? 1 : 0);
