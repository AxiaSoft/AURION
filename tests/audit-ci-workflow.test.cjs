/* S-020 - the CI pipeline took the repository's default token.
 *
 * installer/ci/build-msi.yml declares `permissions: contents: read`.
 * .github/ci-workflow.yml - the pipeline that runs on every push and
 * every pull request - declared nothing, so its jobs got whatever the
 * repository default is (read AND write, for a repository created
 * before GitHub changed the default). Those jobs run the repository's
 * own test code and whatever npm resolves, with GITHUB_TOKEN in the
 * environment, and all three npm installs ran dependency lifecycle
 * scripts.
 *
 * Both workflow files are parked outside .github/workflows on purpose
 * (the pushing credential has no `workflows` permission - see the
 * READMEs beside them), so this test checks them where they live.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let pass = 0;
let fail = 0;

function check(name, ok) {
  if (ok) {
    pass += 1;
  } else {
    fail += 1;
    console.log("FAIL: " + name);
  }
}

const WORKFLOWS = [".github/ci-workflow.yml", "installer/ci/build-msi.yml"];

for (const rel of WORKFLOWS) {
  const file = path.join(ROOT, rel);
  check(rel + " exists", fs.existsSync(file));
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");

  /* Top-level permissions: at column 0, not a job-level one. */
  const top = /^permissions:\s*$/m.test(src) && /^\s{2}contents:\s*read\s*$/m.test(src);
  check(rel + " declares a least-privilege token", top);

  /* Nothing in either pipeline should need write. */
  check(rel + " does not ask for write on contents",
    !/^\s*contents:\s*write/m.test(src));

  /* Every npm install in CI, with scripts off. */
  const installs = src.split(/\r?\n/).filter((l) => {
    const t = l.trim();
    return !t.startsWith("#") && /\bnpm\b/.test(t) && /\b(install|ci)\b/.test(t);
  });
  for (const line of installs) {
    check(rel + " npm install has --ignore-scripts: " + line.trim().slice(0, 50),
      /--ignore-scripts/.test(line));
  }

  /* Honest path: a workflow that no longer runs anything would pass
     every check above. */
  check(rel + " still checks out the repository", /actions\/checkout/.test(src));
  check(rel + " still runs something", /\brun:\s/.test(src));
}

/* The CI pipeline must still cover what its README promises. */
const ci = fs.readFileSync(path.join(ROOT, ".github/ci-workflow.yml"), "utf8");
for (const job of ["desk:", "engine:", "keyserver:", "translations:"]) {
  check("ci-workflow still has the " + job.slice(0, -1) + " job", ci.includes("  " + job));
}
check("ci-workflow still installs the desk's dependencies", /npm install/.test(ci));
check("ci-workflow still runs the test suites", /npm test/.test(ci) && /pytest/.test(ci));

console.log("");
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
