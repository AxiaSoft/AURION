/**
 * Parse every tracked JavaScript file.
 *
 * `node --check` is the cheapest guard the repo has: the desk ships its
 * sources straight to the browser with no bundler and no build step, so a
 * syntax error in any one of them is only discovered when a user opens the
 * page that loads it.
 *
 *     node scripts/check-syntax.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tracked = execFileSync(
  "git",
  ["ls-files", "*.js", "*.cjs", "*.mjs"],
  { encoding: "utf8" }
)
  .split("\n")
  .map((f) => f.trim())
  .filter(Boolean)
  // Vendored dependencies are not ours to police.
  .filter((f) => !f.includes("node_modules/"));

/* A .js file in this repo may be either kind of module.
 *
 * There is no "type" in package.json, so node reads .js as CommonJS -
 * and a dozen of the test files are written with import statements.
 * Node 20 and later notice that and re-parse them as a module; Node 18
 * does not, and reported fifteen perfectly good files as broken on
 * that version of the matrix alone.
 *
 * So a file that fails as a script is given the second reading
 * explicitly, by checking a copy of it with an .mjs extension. Only a
 * file that parses as neither is a syntax error, which is the
 * question this script was always asking.
 */
const scratch = mkdtempSync(join(tmpdir(), "aurion-syntax-"));
let asModule = 0;

function parses(file, asMjs) {
  let target = file;
  if (asMjs) {
    target = join(scratch, "probe.mjs");
    writeFileSync(target, readFileSync(file));
  }

  try {
    execFileSync(process.execPath, ["--check", target], { stdio: "pipe" });
    return null;
  } catch (err) {
    return String(err.stderr || err.message).trim();
  }
}

const broken = [];
for (const file of tracked) {
  const asScript = parses(file, false);
  if (asScript === null) continue;
  if (parses(file, true) === null) { asModule += 1; continue; }
  broken.push(`${file}\n${asScript}`);
}

if (broken.length) {
  console.error(`${broken.length} file(s) do not parse:\n\n${broken.join("\n\n")}`);
  process.exit(1);
}
console.log(`${tracked.length} JavaScript files parse cleanly`
  + (asModule ? ` (${asModule} of them as ES modules).` : "."));
