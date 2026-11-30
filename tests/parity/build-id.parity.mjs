/* Does native/AurionDesk.Core/BuildId.cs produce the same engine
 * fingerprint as backend/src/build-id.js?
 *
 * This number only ever answers one question - "is the running engine the
 * code on this disk?" - and the only answers are equal and different. A
 * port that walks the tree in another order, or folds the inner digest in
 * as raw bytes instead of hex, produces a fingerprint that is never equal
 * to the Python side's, so every desk would report an update waiting for
 * a restart, forever, and the real signal would be lost in it.
 *
 * The trees below are built on the fly in a temp directory, so the check
 * does not depend on the engine source happening to be present, and they
 * are built to be awkward: nested directories, the skip list, names whose
 * ordering differs between a byte sort and a locale sort, an empty file,
 * a non-.py file next to a .py one, and a tree with nothing in it.
 *
 *   node tests/parity/build-id.parity.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const require = createRequire(import.meta.url);
const buildId = require("../../backend/src/build-id.js");
const { ok, same, die, finish } = makeJudge("build-id");

requireDotnet("build-id");

/* ------------------------------------------------------------- the trees */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-buildid-"));
const trees = [];

function tree(name, files) {
  const dir = path.join(root, name);
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
  fs.mkdirSync(dir, { recursive: true });
  trees.push(dir);
  return dir;
}

tree("plain", {
  "__init__.py": "x = 1\n",
  "core.py": "def go():\n    return 2\n",
  "sub/thing.py": "# nested\n",
});

/* The skip list must actually be skipped: identical to "plain" except for
   files the rules say do not count. If the C# counted them, this tree and
   "plain" would stop having the same fingerprint - which is asserted
   below, in JavaScript's own terms. */
tree("skipped", {
  "__init__.py": "x = 1\n",
  "core.py": "def go():\n    return 2\n",
  "sub/thing.py": "# nested\n",
  "__pycache__/core.cpython-312.pyc": "binary-ish\u0000\u0001",
  "__pycache__/also.py": "should not count\n",
  ".pytest_cache/junk.py": "nor this\n",
  ".mypy_cache/junk.py": "nor this\n",
  "models/weights.py": "nor this\n",
  "notes.txt": "not python\n",
  "core.pyc": "not .py either\n",
  "sub/.mypy_cache/deep.py": "nor deep ones\n",
});

/* Ordering: these names sort one way by byte and another by locale, and
   the hash folds the names in, so a wrong comparator changes the answer. */
tree("ordering", {
  "Zeta.py": "a\n",
  "alpha.py": "b\n",
  "_under.py": "c\n",
  "a_b.py": "d\n",
  "a-b.py": "e\n",
  "a.b.py": "f\n",
  "AB.py": "g\n",
  "ab.py": "h\n",
  "b/a.py": "i\n",
  "a/b.py": "j\n",
});

tree("edges", {
  "empty.py": "",
  "utf8-نام.py": "# a name that is not ascii\n",
  "big.py": "#" .repeat(100000) + "\n",
  "crlf.py": "line\r\nline\r\n",
  "deep/a/b/c/d/e/f.py": "deep\n",
});

tree("empty", {});                       // no .py at all -> "" on both sides
tree("single", { "only.py": "one\n" });

const missing = path.join(root, "does-not-exist");
trees.push(missing);                      // unreadable -> "" on both sides

/* ------------------------------------------------------- what JavaScript says */

const mine = {
  sources: trees.map((d) => buildId.sources
    ? buildId.sources(d)
    : null),
  buildId: trees.map((d) => buildId.diskBuildId(d)),
};

/* sources() is not exported by the JavaScript; when that is so, the file
   list is compared through the fingerprint alone rather than pretended
   about. */
const haveSources = mine.sources.every((x) => Array.isArray(x));

let theirs;
try {
  theirs = askTheCSharp({ sources: haveSources ? trees : [], buildId: trees });
} catch (e) {
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

const label = (i) => path.basename(trees[i]);

if (haveSources) {
  same("the file list, in order", mine.sources, theirs.sources, label);
} else {
  ok(true, "the file list is compared through the fingerprint",
     "sources() is internal to the JavaScript");
}
same("the fingerprint of each tree", mine.buildId, theirs.buildId, label);

/* The trees have to be telling the sides apart in the first place. These
   are facts about the JavaScript, stated by the JavaScript - if they ever
   stop holding, the comparison above has become a comparison of nothing. */
const fp = Object.fromEntries(trees.map((d, i) => [path.basename(d), mine.buildId[i]]));
ok(fp.empty === "" && fp["does-not-exist"] === "",
   "a tree with no python is no answer, not a number", JSON.stringify(fp.empty));
ok(fp.plain === fp.skipped,
   "__pycache__, caches, models and non-.py files do not count",
   `${fp.plain} vs ${fp.skipped}`);
ok(fp.plain && fp.plain.length === 16,
   "the fingerprint is the first 16 hex characters", String(fp.plain));
ok(new Set([fp.plain, fp.ordering, fp.edges, fp.single]).size === 4,
   "different trees fingerprint differently");

fs.rmSync(root, { recursive: true, force: true });
finish();
