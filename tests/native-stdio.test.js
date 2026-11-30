"use strict";

/* Never read the payload through Console.In.
 *
 * This rule has a date attached. The parity checks were green in CI for
 * a week; the first time a human ran them from a Windows prompt, three
 * failed, because Console.In there decodes with the console's active
 * code page - 437 or 1256 on a typical machine - and every Persian
 * string arrived as mojibake. The passphrase went with it, so the C#
 * could not open a secret the JavaScript had wrapped: exactly what a
 * user with a Persian passphrase would have suffered.
 *
 * The obvious follow-up was a parity job on windows-latest. That job
 * exists and is worth having, but it was measured and it does NOT catch
 * this: the bug was deliberately put back and the Windows runner stayed
 * green, because a hosted agent has no console attached and .NET then
 * falls back to UTF-8. The behaviour depends on how the user's machine
 * is configured, which is the one thing CI cannot vary.
 *
 * So the rule is enforced where it is deterministic: in the source. A
 * test that only fails on some machines is not a test.
 */

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const nativeDir = path.join(root, "native");

function csFiles(dir) {
  const out = [];
  const walk = (abs) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (e.name === "bin" || e.name === "obj") continue;
        walk(path.join(abs, e.name));
      } else if (e.name.endsWith(".cs")) {
        out.push(path.join(abs, e.name));
      }
    }
  };
  walk(dir);
  return out;
}

let fails = 0;
const ok = (cond, what, detail) => {
  if (!cond) { fails++; console.log("FAIL " + what + (detail ? "  — " + detail : "")); }
  else console.log("ok   " + what + (detail ? "  — " + detail : ""));
};

const files = csFiles(nativeDir);
ok(files.length > 0, "there is native C# to check", files.length + " files");

/* Comments explain the rule and must not trip it. */
const strip = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*$/gm, "");

const banned = [
  [/\bConsole\s*\.\s*In\b/, "Console.In (decodes with the console code page on Windows)"],
  [/\bConsole\s*\.\s*OpenStandardInput\s*\(\s*\)\s*\)/, "a stdin stream with no explicit encoding"],
  [/\bConsole\s*\.\s*Read(Line|ToEnd)?\s*\(/, "Console.Read* (same code page problem)"],
];

for (const file of files) {
  const src = strip(fs.readFileSync(file, "utf8"));
  const rel = path.relative(root, file);
  for (const [re, why] of banned) {
    ok(!re.test(src), `${rel} does not use ${why}`);
  }
}

/* And the positive half: the one place that does read a payload has to
   say which encoding it means. A ban with no replacement gets worked
   around rather than obeyed. */
const runner = path.join(nativeDir, "AurionDesk.Parity", "Program.cs");
if (fs.existsSync(runner)) {
  const src = fs.readFileSync(runner, "utf8");
  ok(/new\s+StreamReader\s*\(\s*Console\.OpenStandardInput\s*\(\s*\)\s*,\s*new\s+UTF8Encoding/.test(src),
     "the parity runner reads stdin as UTF-8, explicitly");
  ok(/new\s+StreamWriter\s*\(\s*Console\.OpenStandardOutput\s*\(\s*\)\s*,\s*new\s+UTF8Encoding/.test(src),
     "and writes stdout as UTF-8, explicitly");
}

console.log(fails ? `\nnative stdio: ${fails} problem(s).` : "\nnative stdio: the payload is never at the mercy of a code page.");
process.exit(fails ? 1 : 0);
