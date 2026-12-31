/**
 * Updating the build tree must not be a negotiation.
 *
 * Reported for the third time, in the same words:
 *
 *     error: Your local changes to the following files would be
 *     overwritten by merge ... Aborting
 *
 * That is git doing precisely the right thing for a working copy and
 * precisely the wrong thing for D:\AURION-BUILD. Nobody develops in
 * that folder. What git calls "your local changes" there is a file that
 * was pasted in to test a fix, or a line ending that an editor rewrote
 * on save. The cost of refusing is not theoretical: the machine stays
 * behind the branch while its owner believes it is current, and the
 * failures that follow get investigated as bugs in code that was never
 * on the disk. This session spent two rounds on exactly that.
 *
 * The update script used to make the same mistake - it stopped and
 * asked for -Force. So:
 *
 *   1. There is a root command that updates the tree, and it pauses, so
 *      a double-click leaves its output readable.
 *   2. The script takes the branch even when the tree is dirty.
 *   3. It saves what it is about to overwrite FIRST, as a patch, and
 *      the patch goes somewhere the sweep afterwards will not delete.
 *   4. -Keep still exists for the one person who really is editing
 *      there.
 *   5. Differences that are only whitespace are named as such, because
 *      they come back every time until the setting that causes them is
 *      changed.
 *   6. None of this ships to a trader: it is a build-tree tool.
 *
 *     node tests/build-tree-update.test.js
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const UPDATER = read("scripts/update-build-tree.ps1");
const UPDATER_SH = read("scripts/update-build-tree.sh");
const CMD = read("update.cmd");
const STAGE = read("installer/tools/stage.ps1");

let pass = 0;
const fails = [];
function check(name, fn) {
  try {
    const note = fn();
    pass++;
    console.log("PASS  " + name + (note ? "  — " + note : ""));
  } catch (err) {
    fails.push(name + ": " + err.message);
    console.log("FAIL  " + name + "  — " + err.message);
  }
}

/* ------------------------------------------------ 1. one command */

check("there is a root command that updates the tree", () => {
  if (!/update-build-tree\.ps1/.test(CMD)) throw new Error("update.cmd does not call the updater");
  if (!/-ExecutionPolicy Bypass/.test(CMD)) throw new Error("it would be blocked by the execution policy");
  if (!/-Branch/.test(CMD)) throw new Error("it cannot be pointed at a branch other than main");
  if (!/\bmain\b/.test(CMD)) throw new Error("it has no default branch");
  return "update.cmd [branch]";
});

check("the window stays open", () => {
  /* Double-clicked, a cmd window closes the instant the script ends,
     and the list of what arrived is the whole point of running it. */
  if (!/\bpause\b/.test(CMD)) throw new Error("update.cmd exits without pausing");
  return "it pauses";
});

/* ------------------------------------- 2./3. it no longer refuses */

check("a dirty tree does not stop the update", () => {
  if (/run this again with -Force/.test(UPDATER)) {
    throw new Error("it still refuses and asks for -Force");
  }
  if (!/Taking the branch as it is on GitHub/.test(UPDATER)) {
    throw new Error("nothing says it proceeds");
  }
  return "it proceeds";
});

check("what is about to be overwritten is saved first", () => {
  const at = (s) => {
    const i = UPDATER.indexOf(s);
    if (i < 0) throw new Error("not found in the updater: " + s);
    return i;
  };
  const saved = at("local-changes");
  const diff = at("git diff HEAD --binary");
  /* Matched loosely: the reset goes through the Git wrapper now, so
     pinning the exact spelling only tests the spelling. */
  const m = /Invoke-Git -Arguments @\("reset",\s*"--hard",\s*"FETCH_HEAD"\)/.exec(UPDATER);
  if (!m) throw new Error("the updater no longer resets hard to FETCH_HEAD");
  const reset = m.index;
  if (!(diff < reset)) throw new Error("the reset happens before the patch is written");
  if (!(saved < reset)) throw new Error("the save happens after the thing it protects against");
  if (!/git apply/.test(UPDATER)) throw new Error("it never says how to get them back");
  return "patch, then reset";
});

check("a patch backup is written outside PowerShell's native-output pipeline", () => {
  /* Windows PowerShell turns Git's ordinary CRLF warning into an ErrorRecord
     when `git diff | Out-File` runs under Stop. Git must write the patch file
     itself, while stderr is kept separate, so a successful backup cannot be
     mistaken for a failure. */
  if (!/&\s+git\s+diff\s+HEAD\s+--binary\s+"--output=\$patch"\s+2>\s*\$patchErr/.test(UPDATER)) {
    throw new Error("Git no longer writes the backup patch directly");
  }
  if (/git\s+diff\s+HEAD\s+--binary[^\n]*\|\s*Out-File/.test(UPDATER)) {
    throw new Error("the backup diff still crosses PowerShell's output pipeline");
  }
  const save = UPDATER.slice(UPDATER.indexOf('$patch = Join-Path'), UPDATER.indexOf('if ($sameButWhitespace'));
  if (!/Stopping before reset/.test(save) || !/exit 5/.test(save)) {
    throw new Error("a failed patch backup can still fall through to reset --hard");
  }
  return "Git writes it; backup failure stops before reset";
});

check("the saved patch is not swept away by the clean that follows", () => {
  /* git clean -fd runs a few lines later. The keep list decides
     whether the file written thirty lines above still exists
     afterwards - and a backup that the same script deletes is worse
     than no backup, because it was announced. */
  const keep = UPDATER.slice(UPDATER.indexOf("$keep = @("), UPDATER.indexOf("git clean -nd"));
  if (!/"data\//.test(keep)) throw new Error("data/ is not protected from the sweep");
  if (!/data\\local-changes/.test(UPDATER)) throw new Error("the patch is written somewhere else");
  return "data/ is kept";
});

/* ------------------------------------------------- 4./5. the edges */

check("-Keep still stops for someone who really is editing here", () => {
  if (!/\[switch\] \$Keep/.test(UPDATER)) throw new Error("there is no way to say 'do not touch my work'");
  const block = UPDATER.slice(UPDATER.indexOf("if ($Keep)"), UPDATER.indexOf("if ($Keep)") + 400);
  if (!/exit 2/.test(block)) throw new Error("-Keep does not actually stop");
  return "-Keep";
});

check("-Force is still accepted, because every note and habit uses it", () => {
  if (!/\[switch\] \$Force/.test(UPDATER)) {
    throw new Error("an instruction given in three earlier sessions now errors out");
  }
  return "harmless no-op";
});

check("a difference that is only whitespace is named as one", () => {
  if (!/--ignore-all-space/.test(UPDATER)) {
    throw new Error("it cannot tell a real edit from a line-ending rewrite");
  }
  if (!/core\.autocrlf/.test(UPDATER)) {
    throw new Error("it diagnoses the cause but does not give the one-line cure");
  }
  return "named, with the setting that stops it";
});

check("the sweep does not delete this tree's own Python", () => {
  /* The sweep took runtime\python with it, and the next build stopped
   * on "No usable Python was found on this build machine" - on a
   * machine that had been building for weeks. runtime/ is the FIRST
   * candidate find-build-python.ps1 tries, and on a build box with no
   * system interpreter it is the only one.
   *
   * It survived this long only because the script used to die at the
   * fetch and never reached the clean. Fixing that bug exposed this
   * one, which is the usual way a sweep's keep list gets audited. */
  const finder = read("installer/tools/find-build-python.ps1");
  if (!/runtime\\+python\\+python\.exe/.test(finder)) {
    throw new Error("the finder no longer looks in runtime\\python (check this test)");
  }
  for (const [name, src] of [["ps1", UPDATER], ["sh", UPDATER_SH]]) {
    const keep = src.slice(src.indexOf("keep"), src.indexOf("clean -nd"));
    if (!/runtime\//.test(keep)) {
      throw new Error(name + ": runtime/ is not protected from git clean -fd");
    }
  }
  /* And belt-and-braces: untracked is what made it sweepable at all.
     Ignored paths are invisible to `git clean -fd` without -x. */
  const ignore = read(".gitignore");
  if (!/^runtime\/$/m.test(ignore)) {
    throw new Error("runtime/ is untracked rather than ignored, so a bare clean still eats it");
  }
  return "kept by both updaters, and ignored by git";
});

/* ------------------------------------- 6. git's chatter is not a crash */

check("git's progress output cannot kill the script", () => {
  /* Reported from D:\AURION-BUILD: the fetch worked, printed
   *
   *     From https://github.com/AxiaSoft/AURION
   *        bf2056d..da74cb6  arena/... -> origin/arena/...
   *
   * and then the script died with a NativeCommandError pointing at the
   * very line that printed it, "exit 1".
   *
   * git writes progress and "From <url>" to stderr - they are not
   * failures. But `native 2>&1 | ...` makes PowerShell wrap each stderr
   * line in an ErrorRecord, and with $ErrorActionPreference = "Stop" at
   * the top of the file the first one terminates everything. So the
   * script reliably failed on success, and the louder git was, the
   * sooner it died.
   *
   * Only the exit code may decide that git failed. */
  if (!/\$ErrorActionPreference\s*=\s*"Stop"/.test(UPDATER)) {
    throw new Error("the Stop preference went away; this test is now checking nothing");
  }
  const bare = UPDATER.split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .filter((l) => /^\s*(&\s*)?git\b/.test(l) || /\|\s*ForEach-Object/.test(l))
    .filter((l) => /2>&1/.test(l));
  /* The one legal place is inside the wrapper, which relaxes the
     preference around the call. */
  const outside = bare.filter((l) => !/&\s*git\s+@Arguments/.test(l));
  if (outside.length) {
    throw new Error("git's stderr is piped under Stop, which fails on success: " + outside[0].trim());
  }
  const wrapper = /function Invoke-Git\b[\s\S]*?\n}/.exec(UPDATER);
  if (!wrapper) throw new Error("no Invoke-Git wrapper; every call site is exposed again");
  /* And it must NOT be called Git. PowerShell prefers a function to a
     program of the same name, so `function Git` ate every plain
     `git rev-parse --short HEAD` in this file and the updater died on
     its first statement with "a positional parameter cannot be found
     that accepts argument '--short'". */
  if (/^\s*function\s+Git\s*\{/mi.test(UPDATER)) {
    throw new Error("the wrapper is named Git again, which shadows git itself");
  }
  if (!/\$ErrorActionPreference\s*=\s*"Continue"/.test(wrapper[0])) {
    throw new Error("the wrapper does not relax the Stop preference, so it crashes like the old code");
  }
  if (!/ErrorRecord/.test(wrapper[0])) {
    throw new Error("stderr lines are not unwrapped, so they print as error objects");
  }
  if (!/return \$LASTEXITCODE/.test(wrapper[0])) {
    throw new Error("the wrapper swallows the exit code, so a real failure now passes silently");
  }
  return "stderr is text; only the exit code fails the run";
});

check("every wrapper call site uses the wrapper's real name", () => {
  /* Renaming the function is only half a rename. One call site was
     left as `Git (@("clean","-fd") + $keep) -Quiet`, and the sweep
     died on it: "Cannot convert value System.Object[] to type
     SwitchParameter". A bare Git here means something other than what
     the author wrote, whichever way it resolves. */
  const bare = UPDATER.split("\n")
    .map((l, i) => [i + 1, l])
    .filter(([, l]) => !/^\s*#/.test(l))
    .filter(([, l]) => /(^|[=|(\s])Git\s*[(@]/.test(l.replace(/Invoke-Git/g, "")));
  if (bare.length) {
    throw new Error("a call site still says Git, line " + bare[0][0] + ": " + bare[0][1].trim());
  }
  return "all four go through Invoke-Git";
});

check("the wrapper cannot be handed its arguments by position", () => {
  /* Fetch, reset and branch configuration use fixed argument lists. Their
     array parameter is pinned and named at every call site. */
  if (!/Position = 0\)\]\s*\[string\[\]\]\s*\$Arguments/.test(UPDATER)) {
    throw new Error("the wrapper's argument array has no pinned position");
  }
  const calls = [...UPDATER.matchAll(/(?<!function )Invoke-Git\s+(\S+)/g)].map((m) => m[1])
    .filter((c) => c !== "{");
  const unnamed = calls.filter((c) => c !== "-Arguments");
  if (unnamed.length) throw new Error("a caller passes arguments positionally: " + unnamed[0]);
  return `${calls.length} fixed-list call sites, all named`;
});

check("the variable-length clean argument list bypasses PowerShell's switch binder", () => {
  /* Reported from a real Windows PowerShell 5.1 build tree after reset had
     already succeeded: `Invoke-Git -Arguments $removeArgs -Quiet` tried to
     convert the array to SwitchParameter. The sweep must pass the array
     straight to git and explicitly check git's exit code instead. */
  if (/Invoke-Git\s+-Arguments\s+\$removeArgs\s+-Quiet/.test(UPDATER)) {
    throw new Error("the clean array is still passed to the wrapper's switch");
  }
  if (!/&\s+git\s+@removeArgs\s+2>\$null\s*\|\s*Out-Null/.test(UPDATER)) {
    throw new Error("the clean array no longer reaches git directly");
  }
  if (!/\$LASTEXITCODE\s+-ne\s+0\)\s*\{\s*throw\s+"git clean failed/.test(UPDATER)) {
    throw new Error("a failed clean is no longer reported");
  }
  return "no SwitchParameter binding on the clean array";
});

check("housekeeping cannot fail an update that worked", () => {
  /* Twice a fault in the sweep ended the run with exit 1 on a tree
     that had already fetched and reset correctly. */
  const sweep = UPDATER.slice(UPDATER.indexOf('Head "Sweeping"'), UPDATER.indexOf("if ($Deep)"));
  if (!/\ntry \{/.test(sweep) || !/\n} catch \{/.test(sweep)) {
    throw new Error("the sweep is not contained; a fault in it still fails the whole update");
  }
  return "the sweep warns, it does not exit";
});

check("a build tree's own data is not mistaken for local edits", () => {
  /* data\runtime.env, data\logs\, update_backups\ - untracked, written
     by the build tree about itself, and never at risk from a reset.
     Counting them reported "13 local change(s)" on a clean machine,
     saved an empty patch, and then blamed line endings, because the
     tracked diff behind those entries was empty. */
  if (!/git status --porcelain --untracked-files=no/.test(UPDATER)) {
    throw new Error("the dirty check counts untracked files again");
  }
  if (!/\$sameButWhitespace -and \$dirty\.Count -gt 0/.test(UPDATER)) {
    throw new Error("the line-endings advice can fire with no tracked change behind it");
  }
  return "tracked edits only";
});

check("a failed fetch is still caught", () => {
  /* The fix must not turn "ignore stderr" into "ignore everything". */
  if (!/\$code\s*=\s*Invoke-Git -Arguments @\("fetch"[\s\S]{0,120}?if \(\$code -ne 0\)/.test(UPDATER)) {
    throw new Error("the fetch's exit code is no longer checked");
  }
  if (!/\$code\s*=\s*Invoke-Git -Arguments @\("reset"[\s\S]{0,120}?if \(\$code -ne 0\)/.test(UPDATER)) {
    throw new Error("the reset's exit code is no longer checked");
  }
  return "fetch and reset are both still gated on their exit code";
});

/* --------------------------------------------------- 7. not shipped */

check("none of this reaches a trader's machine", () => {
  /* stage.ps1 copies root files by name. update.cmd is a tool for the
     one machine that has a git checkout; shipping it would put a
     `git reset --hard` button in an installed product. */
  const roots = /foreach \(\$f in @\(([\s\S]*?)\)\) \{/.exec(STAGE);
  if (!roots) throw new Error("stage.ps1 no longer copies root files by name (check this test)");
  if (/update\.cmd/.test(roots[1])) throw new Error("update.cmd is staged into the package");
  return "build-tree only";
});

console.log("\nbuild-tree-update: " + pass + " of " + (pass + fails.length) + " checks passed");
if (fails.length) {
  console.error("\nFAILED:\n  " + fails.join("\n  "));
  process.exit(1);
}
