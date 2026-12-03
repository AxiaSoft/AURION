/**
 * Stopping looks like stopping, and nothing moves backwards.
 *
 * Reported: "in the Windows app I want the shutdown screen shown while
 * it is shutting down, but the loading screen comes, and its progress
 * bar is going in reverse."
 *
 * Both halves were real.
 *
 * The bar. The indeterminate band was positioned with
 * 0.5 - 0.5*cos(2*pi*sweep). That reaches the far end at the halfway
 * point and spends the ENTIRE second half travelling back to where it
 * started - so half the time, on a progress track, progress is visibly
 * being undone. The description was exact.
 *
 * The screen. ShowStoppingScreen set the shutdown face only in its
 * fallback branch. When the desk was painting its own screen the splash
 * kept the face, status and progress it was left with at the end of
 * start-up - "Loading the desk...", bar full - and it sits behind the
 * WebView for the whole session, so anything that revealed it during a
 * stop showed a loading screen. On top of that the host decided the
 * desk was "showing its own" from _view.Visible immediately after
 * posting the message, before the page had run a line of its handler.
 *
 *     node tests/shutdown-screen.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const splash = fs.readFileSync(path.join(ROOT, "installer/window/SplashPanel.cs"), "utf8");
const win = fs.readFileSync(path.join(ROOT, "installer/window/AppWindow.cs"), "utf8");
const app = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");

let pass = 0;
let fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
}

/* ------------------------------------------------------------------
   1. The travel, computed rather than described.

   The easing is lifted out of the source and run, so this measures
   what the bar does instead of trusting a comment about it.
------------------------------------------------------------------- */
const easeLine = /var eased = ([^;]+);/.exec(splash);
check("the indeterminate band still has an easing to measure",
  Boolean(easeLine), "the sweep maths has moved or gone");

if (easeLine) {
  const expr = easeLine[1].replace(/\bt\b/g, "T").replace(/[0-9.]+f/g, (m) => m.slice(0, -1));
  // eslint-disable-next-line no-new-func
  const ease = new Function("T", "const Math_ = Math; return (" + expr + ");");
  let backwards = 0;
  let prev = null;
  for (let i = 0; i <= 200; i++) {
    const v = ease(i / 200);
    if (prev !== null && v < prev - 1e-9) backwards++;
    prev = v;
  }
  check("the band never travels backwards",
    backwards === 0,
    backwards + " of 200 frames moved the bar in reverse - this is the reported fault");

  check("and it still crosses the whole track",
    Math.abs(ease(0)) < 1e-9 && Math.abs(ease(1) - 1) < 1e-9,
    "a band that stops short reads as stuck");

  check("easing in and out, so it glides rather than marches",
    ease(0.05) < 0.05 && ease(0.95) > 0.95,
    "a constant rate is what made the pendulum tempting in the first place");
}

check("the pendulum is gone for good",
  !/0\.5 - 0\.5 \* Math\.Cos/.test(splash),
  "cos over a full turn is a there-and-back, not a sweep");

/* ------------------------------------------------------------------
   2. The face. There must be no state in which stopping shows
      the start-up screen.
------------------------------------------------------------------- */
const fn = win.slice(win.indexOf("private void ShowStoppingScreen"),
                     win.indexOf("private async Task ShutdownAurionAsync"));
check("ShowStoppingScreen is still the one place this is decided",
  fn.length > 100, "the function has moved");

const deskBranch = fn.indexOf("if (deskIsShowingItsOwn)");
/* The three lines moved into ShowShutdownFace once it turned out that
   TWO other paths reveal the same panel while stopping - "End task"
   and the navigation watchdog - and neither of them passes through
   ShowStoppingScreen at all. So the check follows the call, and then
   checks the face itself. */
const face = win.slice(win.indexOf("private void ShowShutdownFace"));
const faceBody = face.slice(0, face.indexOf("\n    }"));
check("the shutdown face is set before either branch",
  fn.indexOf("ShowShutdownFace();") >= 0 &&
  fn.indexOf("ShowShutdownFace();") < deskBranch &&
  /_splash\.ShuttingDown = true;/.test(faceBody),
  "set in the fallback only, the splash kept 'Loading the desk...' behind the WebView");

check("so is the status line and the indeterminate bar",
  /_splash\.Status/.test(faceBody) && /_splash\.Progress = -1f;/.test(faceBody),
  "a full bar left over from start-up is worse than no bar");

check("every path that stops the product sets it",
  (win.match(/ShowShutdownFace\(\);/g) || []).length >= 2
  && win.slice(win.indexOf("if (forced)"), win.indexOf("if (_stopping) { e.Cancel")).includes("ShowShutdownFace();"),
  "'End task' and a session ending reveal the same panel and set nothing");

check("and the progress is never given a figure it cannot know",
  !/_splash\.Progress = [01](\.\d+)?f;/.test(fn) && !/_splash\.Progress = [01](\.\d+)?f;/.test(faceBody),
  "nothing here can know how long the engine takes to release MetaTrader");

/* ------------------------------------------------------------------
   3. The handover. "The desk is showing its own" has to be something
      the desk SAID, not something inferred from a visible control.
------------------------------------------------------------------- */
const tell = win.slice(win.indexOf("private bool TellDeskWeAreStopping"),
                       win.indexOf("private void RaiseWindow"));
check("the host waits for the desk to confirm its screen is up",
  /_deskStoppingShown/.test(tell) && /Application\.DoEvents\(\)/.test(tell),
  "returning _view.Visible counted an unpainted page as covered");

check("...and does not block the UI thread to do it",
  /Thread\.Sleep\(15\)/.test(tell),
  "the acknowledgement arrives on the thread OnFormClosing runs on");

check("...and gives up quickly, because the fallback is a real screen",
  /DeskStoppingAckMs = [1-9]\d{0,2};/.test(win),
  "under a second: the alternative to waiting is an empty window");

check("the desk sends that acknowledgement",
  /tellHost\(\{ type: "shutdown-shown" \}\)/.test(app),
  "nothing answers the host otherwise");

const handler = win.slice(win.indexOf("core.WebMessageReceived"));
const ackAt = handler.indexOf('"shutdown-shown\\""');
const quitAt = handler.indexOf('raw.Contains("\\"shutdown\\"")');
check("and the host reads it before it reads a quit request",
  ackAt > 0 && quitAt > 0 && ackAt < quitAt,
  '"shutdown" is a substring of "shutdown-shown" - the wrong order quits the app');

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
