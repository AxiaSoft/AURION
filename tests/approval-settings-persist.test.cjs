/**
 * "The signal approval settings are not applied - after a refresh
 *  they go back to their own settings."
 *
 * They were applied. The engine took them, clamped them, saved them
 * to disk and traded by them. The card could not find them again.
 *
 * The approval block is built in _sync_book_meta and travels in the
 * snapshot as `strategy.conviction`. The card read `snap.conviction`,
 * at the top level, where nothing puts it - so every render from the
 * server fell through to the defaults hard-coded into the card's own
 * `??` fallbacks: 55%, 1 bar, 0.50 ATR, which is exactly "its own
 * settings".
 *
 * It passed inspection because the save handler wrote the reply to
 * that same wrong key, so the card agreed with itself right up until
 * the page was reloaded and the snapshot had the last word.
 *
 * The lesson this file pins is not "use the right key" but: a reader
 * and a writer that only ever talk to each other prove nothing. The
 * path the card reads has to be the path the engine ships.
 *
 *     node tests/approval-settings-persist.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const trader = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/trader.py"), "utf8");

let pass = 0, fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "\n        " + why : "")); }
}

/* ------------------------------------------------------------------
   1. Where the engine actually puts it.

   Read out of trader.py rather than assumed, because this is the
   half of the contract the browser cannot see.
------------------------------------------------------------------- */
const metaAt = trader.indexOf("self.strategy_meta = {");
const metaEnd = trader.indexOf("\n    def ", metaAt);
const META = trader.slice(metaAt, metaEnd > 0 ? metaEnd : metaAt + 4000);
const snapAt = trader.indexOf("    def snapshot(self)");
const SNAP = trader.slice(snapAt, trader.indexOf("\n    def ", snapAt + 10));

check("the engine ships the approval settings inside `strategy`",
  metaAt > 0 && /"conviction": \{\*\*dict\(getattr\(self, "conviction"/.test(META),
  "if this moves, the card below must move with it");

check("...and the verdict with them",
  /"last_approval": dict\(getattr\(self, "last_approval"/.test(META));

check("the snapshot carries that block and nothing beside it",
  /"strategy": self\.strategy_meta/.test(SNAP) && !/"conviction"/.test(SNAP),
  "a second copy at the top level would make both readings 'work' and "
  + "let them drift apart later");

/* ------------------------------------------------------------------
   2. The card reads the path that exists.
------------------------------------------------------------------- */
check("the card no longer reads the top level only",
  !/const c = \(S\.snap && S\.snap\.conviction\) \|\| \{\};/.test(app)
  && !/const last = \(S\.snap && S\.snap\.last_approval\) \|\| null;/.test(app),
  "that is the bug verbatim");

check("it reads through a named accessor instead of a path in two places",
  /function convictionOf\(snap\)/.test(app) && /function lastApprovalOf\(snap\)/.test(app)
  && /const c = convictionOf\(S\.snap\);/.test(app)
  && /const last = lastApprovalOf\(S\.snap\);/.test(app),
  "the card, the sentence under the picker and the verdict line all "
  + "need the same answer");

/* The accessors, run. Lifted out of the file and executed against the
   shape the engine really sends, because a regex cannot tell a
   working lookup from a plausible-looking one - and a plausible-
   looking lookup is precisely what shipped. */
function lift(name) {
  const at = app.indexOf("function " + name + "(snap) {");
  const end = app.indexOf("\n}", at);
  return eval("(" + app.slice(at, end + 2) + ")"); // eslint-disable-line no-eval
}
const convictionOf = lift("convictionOf");
const lastApprovalOf = lift("lastApprovalOf");

/* A snapshot shaped the way _sync_book_meta builds one. */
const SAVED = { enabled: true, min_score: 0.7, confirm_bars: 2, max_chase_atr: 0.25,
                allow_forming: false, preset: "careful" };
const fromEngine = { strategy: { name: "robot", auto_trade: true,
                                 conviction: SAVED,
                                 last_approval: { code: "approved" } } };

check("a saved setting survives the trip the trader makes",
  (() => {
    const c = convictionOf(fromEngine);
    /* Precisely the four reads the card performs. Before the fix
       every one of them was undefined and every one fell through. */
    return Number(c.min_score ?? 0.55) === 0.7
      && Number(c.confirm_bars ?? 1) === 2
      && Number(c.max_chase_atr ?? 0.5) === 0.25
      && String(c.preset || "custom") === "careful";
  })(),
  "this is the reported fault, reproduced: a desk set to 'careful' "
  + "re-opened as 55% / 1 bar / 0.50 ATR");

check("the approval switch survives too",
  convictionOf({ strategy: { conviction: { ...SAVED, enabled: false } } }).enabled === false,
  "`enabled !== false` means a lost block reads as ON - approval "
  + "deliberately switched off would come back on at every reload");

check("the verdict line can find the verdict",
  lastApprovalOf(fromEngine).code === "approved",
  "the only visible evidence that approval runs at all");

check("an empty or part-built snapshot is survivable, not a crash",
  JSON.stringify(convictionOf(undefined)) === "{}"
  && JSON.stringify(convictionOf({})) === "{}"
  && JSON.stringify(convictionOf({ strategy: {} })) === "{}"
  && lastApprovalOf({}) === null,
  "the settings page can be opened in the first second of a session");

check("a top-level block would still be honoured",
  convictionOf({ conviction: SAVED }).preset === "careful"
  && convictionOf({ strategy: { conviction: { preset: "quick" } }, conviction: SAVED }).preset === "quick",
  "newest location first, so moving it in the engine is not a "
  + "breaking change - and so this fix does not become the next one");

/* ------------------------------------------------------------------
   3. The writer writes where the reader reads.

   The original fault was not the wrong key, it was that the save
   handler and the card shared the wrong key privately.
------------------------------------------------------------------- */
const pushAt = app.indexOf("  const push = async () => {");
const PUSH = app.slice(pushAt, app.indexOf("  const queue = () => {", pushAt));

check("the save handler stores the reply where the snapshot keeps it",
  /S\.snap\.strategy\.conviction = r\.conviction \|\| body;/.test(PUSH)
  && !/S\.snap\.conviction = /.test(PUSH),
  "otherwise the very next poll paints the old values back over the "
  + "new ones, seconds after the slider was moved");

check("...and takes the whole refreshed strategy block when offered",
  /if \(r\.strategy\) S\.snap\.strategy = r\.strategy;/.test(PUSH)
  && /"strategy": self\.strategy_meta/.test(trader.slice(trader.indexOf("return {\"ok\": True, \"strategy\": self.strategy_meta, \"auto_trade\""), trader.indexOf("return {\"ok\": True, \"strategy\": self.strategy_meta, \"auto_trade\"") + 200)),
  "set_auto re-syncs the book and replies with it - the authority on "
  + "the clamped values is the engine, not the slider");

check("the engine is still the one that persists them",
  /if "conviction" in body:/.test(trader)
  && /self\.conviction = approval\.normalise\(merged\)/.test(trader)
  && /"conviction": \{\*\*dict\(getattr\(self, "conviction", None\)\s*\n\s*or approval\.normalise\(None\)\)/.test(trader),
  "the card showing the right number is worthless if the robot is "
  + "trading a different one");

console.log("\napproval-settings-persist: " + pass + " of " + (pass + fail));
if (fail) process.exit(1);
