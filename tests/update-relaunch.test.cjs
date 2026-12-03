/**
 * Two faults reported together, both at the end of an update.
 *
 *   1. "when shutting AURION down, the loading screen still comes up
 *      instead of the AURION shutdown screen."
 *   2. "after updates it only shuts down and the desk never comes
 *      back - I want the app to open itself again afterwards, and
 *      that is not happening."
 *
 * They share a cause and a moment. The desk finishes an update by
 * posting {"type":"shutdown","reason":"update"} and calling
 * /api/host/restart in the same breath, so the desk's port disappears
 * a moment BEFORE the window starts to close:
 *
 *   - WebView2 raises its error page, the navigation watchdog takes
 *     that for a crash, and puts the native splash up - still wearing
 *     the face, the status line and the full bar it was left with at
 *     the end of start-up. That is the loading screen appearing
 *     during a shutdown. The earlier fix set the shutdown face in
 *     ShowStoppingScreen, which this path never calls;
 *
 *   - and the host read the shutdown message but threw the REASON
 *     away, so an update was handled exactly like the power button:
 *     the application closed and nothing started it again. The desk
 *     had been promising otherwise on screen - "AURION is closing and
 *     will open again on the new version" - for as long as the
 *     feature has existed.
 *
 * The relaunch also has to survive the single-instance mutex, which
 * the dying copy still holds.
 *
 *     node tests/update-relaunch.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WIN = fs.readFileSync(path.join(ROOT, "installer/window/AppWindow.cs"), "utf8");
const PROG = fs.readFileSync(path.join(ROOT, "installer/window/Program.cs"), "utf8");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};

/** The body of a C# member, from its signature to the matching brace. */
const member = (src, signature) => {
  const at = src.indexOf(signature);
  if (at < 0) throw new Error("missing " + signature);
  let depth = 0;
  for (let i = src.indexOf("{", at); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (!depth) return src.slice(at, i + 1); }
  }
  throw new Error("unbalanced " + signature);
};

/* =============================================== 1. the loading screen */
const face = member(WIN, "private void ShowShutdownFace()");
check("there is one place that puts the splash into its shutdown face",
  /_splash\.ShuttingDown = true;/.test(face)
  && /_splash\.Progress = -1f;/.test(face),
  "three paths reveal that panel and each was setting it, or not, on its own");

check("...and it never leaves a bar claiming to know how long this takes",
  !/_splash\.Progress = [01](\.\d+)?f;/.test(face));

check("...and it cannot be the step that breaks a shutdown",
  /catch \{[^}]*\}/.test(face),
  "a cosmetic line must not throw out of a teardown");

const closing = member(WIN, "private async void OnFormClosing(");
const forced = closing.slice(closing.indexOf("if (forced)"), closing.indexOf("if (_stopping) { e.Cancel"));
check("'End task' and a session ending set the shutdown face too",
  /ShowShutdownFace\(\);/.test(forced),
  "this path never touched the splash, so it showed the start-up screen while being killed");

const stopping = member(WIN, "private void ShowStoppingScreen(bool deskIsShowingItsOwn)");
check("the ordinary quit still sets it before it chooses a branch",
  stopping.indexOf("ShowShutdownFace();") >= 0
  && stopping.indexOf("ShowShutdownFace();") < stopping.indexOf("if (deskIsShowingItsOwn)"),
  "whichever screen ends up on top, the one behind it must not say 'loading'");

const retry = member(WIN, "private async Task RetryNavigationAsync()");
check("the navigation watchdog stands down when the desk said it was going",
  /_deskSaidStopping \|\| _relaunchAfterStop/.test(retry),
  "an expected disappearance is not a crash, and this is what put the loading splash over the update curtain");

check("...and when it does run, it says what it is really doing",
  /_splash\.Status = "Reconnecting to the desk/.test(retry)
  && /_splash\.ShuttingDown = false;/.test(retry),
  "the panel keeps its last words, and those were 'Loading the desk...'");

check("the watchdog's guard is read before anything is painted",
  retry.indexOf("_deskSaidStopping") < retry.indexOf("_splash.Visible = true;"),
  "returning after raising the splash would still flash it");

/* ====================================== 2. the reason, and the relaunch */
const handler = WIN.slice(WIN.indexOf('raw.Contains("\\"shutdown\\"")'));
const block = handler.slice(0, handler.indexOf("\n            }") + 14);
check("the host reads WHY the desk is shutting down",
  /Field\(raw, "reason"\)/.test(block),
  "it was read off the wire and dropped, so an update looked like the power button");

check("an update is the only reason that relaunches",
  /"update", StringComparison\.OrdinalIgnoreCase/.test(block)
  && /_relaunchAfterStop = true;/.test(block),
  "everything else that closes the window means it");

check("...matched without regard to case",
  /StringComparison\.OrdinalIgnoreCase/.test(block),
  "the reason is a string off a message bus");

check("the power button does not relaunch",
  (() => {
    const i = block.indexOf("_relaunchAfterStop = true;");
    const g = block.lastIndexOf("if (string.Equals(Field(raw, \"reason\")", i);
    return g > 0 && g < i;
  })(),
  "it is inside the reason test, not beside it");

check("the host also notes that the desk going quiet is now expected",
  /_deskSaidStopping = true;/.test(block),
  "otherwise the watchdog fights the shutdown it was just told about");

const relaunch = member(WIN, "private void RelaunchAurion()");
check("the relaunch starts the application again",
  /Process\.Start\(/.test(relaunch) && /Environment\.ProcessPath/.test(relaunch));
check("...and falls back to the installed executable if it cannot name itself",
  /AURION\.exe/.test(relaunch));
check("...and does nothing at all if there is no executable to start",
  /if \(!File\.Exists\(exe\)\)/.test(relaunch),
  "Process.Start on a path that is not there throws out of a teardown");
check("...detached, so it does not die with the process that started it",
  /UseShellExecute = true/.test(relaunch));
check("...and a failure to relaunch can never wedge the window",
  /catch \(Exception ex\)/.test(relaunch) && /Note\("relaunch failed/.test(relaunch),
  "the update is installed either way; the trader can open AURION themselves");

check("the relaunch happens only after everything is down",
  (() => {
    const i = closing.indexOf("await ShutdownAurionAsync(hard: false)");
    const j = closing.indexOf("if (_relaunchAfterStop) RelaunchAurion();");
    return i > 0 && j > i;
  })(),
  "a second AURION racing the first meets port 8080 held by the instance it replaces");

check("...and before Close(), so a failure can still be logged",
  (() => {
    const j = closing.indexOf("if (_relaunchAfterStop) RelaunchAurion();");
    return j > 0 && closing.indexOf("Close();", j) > j;
  })());

check("a restart does not describe itself as a shutdown",
  /_relaunchAfterStop\s*\?\s*"AURION is restarting/.test(face),
  "the trader asked for an update, not for the desk to go away");

/* ================================== 3. getting past the instance mutex */
check("the relaunched copy is told that is what it is",
  /Arguments = "--relaunch"/.test(relaunch));

check("Program knows the flag",
  /--relaunch/.test(PROG) && /\/relaunch/.test(PROG));

/* The script is the OTHER way the product comes back, and it hit the
   same wall: it killed the window, waited four seconds and started
   AURION.exe, which on a desk that took longer than four seconds to
   stop found the mutex held and raised a window that was already
   leaving. Both routes now carry the flag, and the mutex still
   guarantees exactly one window however many of them fire. */
const CMD = fs.readFileSync(path.join(ROOT, "scripts/relaunch-aurion.cmd"), "utf8");
check("the relaunch script starts AURION with the same flag",
  /start "" "%~dp0\.\.\\AURION\.exe" --relaunch/.test(CMD),
  "it waited four seconds and then raised a window that was already closing");
check("two relaunch routes cannot produce two windows",
  /RaiseExistingWindow\(\);/.test(PROG),
  "the single-instance mutex is what makes the redundancy safe");

const wait = member(PROG, "private static bool WaitForTheOtherInstance(Mutex single)");
check("a relaunch waits for the mutex instead of standing down",
  /single\.WaitOne\(RelaunchWaitMs\)/.test(wait),
  "the copy that asked for this still holds it, so the new one would raise a dying window and exit");

check("an abandoned mutex counts as having got it",
  /catch \(AbandonedMutexException\)\s*\{\s*return true;/.test(wait),
  "the previous owner never releases it explicitly - .NET hands it over by throwing, and that IS the normal case here");

check("the wait is bounded",
  /RelaunchWaitMs = \d+;/.test(PROG),
  "a process that never shows a window and never exits is worse than a second one");

check("...and generously, because a trading desk takes seconds to stop",
  Number((/RelaunchWaitMs = (\d+);/.exec(PROG) || [])[1]) >= 15000);

check("only a relaunch waits; a second double-click still raises the window",
  /if \(!isFirst && relaunching && !setupOnly\)/.test(PROG)
  && /if \(!isFirst && !setupOnly\)\s*\{\s*RaiseExistingWindow\(\);/.test(PROG),
  "one desk, one window - that rule is not being changed here");

check("--setup never waits for anything",
  /relaunching && !setupOnly/.test(PROG),
  "the prerequisite check is meant to answer in ten seconds");

/* ============================= 4. the promise the desk was already making */
check("the desk still posts the reason the host now reads",
  /tellHost\(\{ type: "shutdown", reason: "update" \}\)/.test(APP),
  "the two halves have to agree on the word");

check("the desk told the trader AURION would come back",
  /will open again/i.test(EN.upd.inst_closing_sub),
  "that promise is the thing that was not being kept");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
