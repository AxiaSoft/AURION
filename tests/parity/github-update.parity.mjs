/* github-update.js against GithubUpdate.cs.
 *
 * This module is how a trading machine decides what to install. It
 * reads GitHub, decides which files differ, decides whether a new
 * VERSION is being offered - which is the thing that can eventually
 * lock the desk - and checks the bytes it downloads against the hash
 * git itself would give them. Every one of those is a decision, and
 * none of them are a socket.
 *
 * So the socket is the seam, and nothing else is. The JavaScript's
 * https module and its clock are replaced, additively, by
 * github-update.js's own _setSeams; the C# has the matching pair. Both
 * sides then run the real cache, the real conditional request, the
 * real rate accounting, the real redirect rules, the real zip reader
 * and the real hashing against the same scripted answers.
 *
 * What travels is compared too: a desk that sends its token to
 * codeload, or forgets If-None-Match and spends its hourly budget,
 * fails here.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* These harnesses spawn `dotnet run` rather than a published exe, so
   on a machine without .NET the spawn fails and the only thing said
   is "the C# side exited null" - which reads like a disagreement and
   is not one. The other parity scripts skip; so does this one. CI has
   .NET and runs it for real. */
if (!process.env.AURION_PARITY_EXE
    && spawnSync("dotnet", ["--version"], { encoding: "utf8" }).status !== 0) {
  console.log("SKIP github update parity \u2014 no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}
const REPO = path.resolve(HERE, "..", "..");
const RUNNER = path.join(HERE, "_gh-runner.cjs");
const EXE = process.env.AURION_PARITY_EXE
  || path.join(REPO, "native", "AurionDesk.Parity", "bin", "Release", "net8.0", "AurionDesk.Parity");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-gh-parity-"));
const jsRoot = path.join(TMP, "js");
const csRoot = path.join(TMP, "cs");
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "data"), { recursive: true });
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
}
if (jsRoot === csRoot) {
  console.error("FAIL the two sides must not share a tree");
  process.exit(1);
}

/* ---- fixtures ---------------------------------------------------------
 *
 * Inputs, not expectations: the blob SHAs below are what a real tree
 * listing would carry, so they are computed the way git computes them
 * and handed to BOTH sides as part of the question. */

const B = (s) => Buffer.from(s, "utf8");
const b64 = (buf) => Buffer.from(buf).toString("base64");
const jsonB64 = (v) => b64(B(JSON.stringify(v)));
const gitSha = (buf) =>
  crypto.createHash("sha1").update("blob " + buf.length + "\0", "utf8").update(buf).digest("hex");

const LOCAL_FACTORY = B(JSON.stringify({ version: "2.4.0", name: "AURION" }, null, 2));
const LOCAL_APP = B("console.log('local');\n");
const LOCAL_CSS = B("body { color: #fff }\n");
const REMOTE_FACTORY = B(JSON.stringify({ version: "2.5.1", name: "AURION" }, null, 2));
const REMOTE_APP = B("console.log('remote');\n");

/* a zip, built by hand so both the stored and the deflated path are
   exercised, and so a deliberately broken one can be offered */
function makeZip(entries, opts = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = B(e.name);
    const store = Boolean(e.store);
    const body = store ? e.bytes : zlib.deflateRawSync(e.bytes);
    const method = store ? 0 : (e.method === undefined ? 8 : e.method);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(opts.badLocal ? 0x04034b51 : 0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crypto.createHash("md5").update(e.bytes).digest().readUInt32LE(0), 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(e.bytes.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(e.bytes.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(lh, name, body);
    central.push(cd, name);
    offset += lh.length + name.length + body.length;
  }
  const body = Buffer.concat(locals);
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, dir, end]);
}

const SNAPSHOT = makeZip([
  { name: "AxiaSoft-AURION-abc1234/", bytes: Buffer.alloc(0), store: true },
  { name: "AxiaSoft-AURION-abc1234/backend/src/app.js", bytes: REMOTE_APP },
  { name: "AxiaSoft-AURION-abc1234/apps/web/style.css", bytes: LOCAL_CSS, store: true },
  { name: "AxiaSoft-AURION-abc1234/config/aurion.factory.json", bytes: REMOTE_FACTORY },
  { name: "loose-file-at-the-top.txt", bytes: B("no folder, so no path") },
]);

const CFG = { update_server: { github: { owner: "AxiaSoft", repo: "AURION" } } };
const CFG_FORK = { update_server: { github: { owner: "someone", repo: "AURION-fork" } } };
const CFG_BRANCH = { update_server: { github: { owner: "AxiaSoft", repo: "AURION", branch: "experiment" } } };
const CFG_TOKEN = { update_server: { github: { owner: "AxiaSoft", repo: "AURION", token: "  ghp_secret  " } } };

const H = (extra = {}) => Object.assign({
  "x-ratelimit-limit": "60",
  "x-ratelimit-remaining": "59",
  "x-ratelimit-reset": "1700003600",
}, extra);

const okReply = (value, headers = {}) => ({ status: 200, headers: H(headers), b64: jsonB64(value) });

const script = [];
const tags = [];
function push(step, tag) {
  script.push(step);
  tags.push(tag || step.op);
}

const T0 = 1700000000000;
/* past the reset time the scripted answers carry, so a section that
   follows a refusal starts with a budget again */
const T1 = 1700003601000;
push({ op: "clockGh", ms: T0 });
push({ op: "setEnvGh", name: "AURION_GITHUB_TOKEN", value: null }, "no token in the environment");

/* ---- the files on this machine ------------------------------------------ */
push({ op: "writeRootGh", pre: true, path: "config/aurion.factory.json", b64: b64(LOCAL_FACTORY) });
push({ op: "writeRootGh", pre: true, path: "backend/src/app.js", b64: b64(LOCAL_APP) });
push({ op: "writeRootGh", pre: true, path: "apps/web/style.css", b64: b64(LOCAL_CSS) });
push({ op: "writeRootGh", pre: true, path: "data/users.json", b64: b64(B("{}")) });

/* ---- what may ship ------------------------------------------------------- */
const SHIPPABLE = [
  "backend/src/index.js", "backend/src/deep/er/file.js", "backend/src",
  "engine/aurion/x.py", "engine/ea/AURION.mq5", "apps/web/index.html",
  "lang/fa.json", "scripts/restart-aurion.cmd",
  "config/aurion.factory.json", "start-aurion.cmd", "stop-aurion.cmd",
  "start-desk.cmd", "start-engine.cmd", "engine/main.py", "engine/requirements.txt",
  "data", "data/users.json", "data/logs/desk.log", "config/aurion.json",
  "config/news_calendar.json", "config/news_calendar-2026.json",
  "backend/src/node_modules/x/index.js", "engine/aurion/__pycache__/x.pyc",
  "backend/src/.env", "backend/.hidden/x.js", "backend/src/x.log",
  "backend/src/x.pyc", "backend/src/x.pyo", "backend/src/x.test.js",
  "backend/src/x.test.mjs", "backend/src/x.testing.js", "backend/srcx/y.js",
  "installer/window/App.xaml", "tests/parity/x.mjs", "README.md", "",
  "backend\\src\\windows.js", "config/aurion.factory.jsonx",
  "lang", "scripts/sub/dir/tool.mjs", "engine/main.pyc",
];
for (const p of SHIPPABLE) {
  push({ op: "isProtectedGh", path: p }, "protected? " + p);
  push({ op: "isShippableGh", path: p }, "shippable? " + p);
}
push({ op: "isShippableGh", path: null }, "shippable? a missing path");

/* ---- where to look --------------------------------------------------------- */
push({ op: "getSourceGh", cfg: null }, "no config at all");
push({ op: "getSourceGh", cfg: {} }, "an empty config");
push({ op: "getSourceGh", cfg: CFG_FORK }, "a fork");
push({ op: "getSourceGh", cfg: CFG_BRANCH }, "a config asking for another branch");
push({ op: "describeGh", cfg: CFG_BRANCH }, "which is described as main regardless");
push({ op: "getSourceGh", cfg: CFG_TOKEN }, "a token in the config, with spaces around it");
push({ op: "setEnvGh", name: "AURION_GITHUB_TOKEN", value: " env_token " });
push({ op: "getSourceGh", cfg: CFG_TOKEN }, "and the environment beats the config");
push({ op: "setEnvGh", name: "AURION_GITHUB_TOKEN", value: null });
push({ op: "describeGh", cfg: CFG_FORK }, "a fork describes itself");

/* ---- hashing like git -------------------------------------------------------- */
push({ op: "blobShaGh", b64: b64(Buffer.alloc(0)) }, "the empty blob");
push({ op: "blobShaGh", b64: b64(B("hello\n")) }, "a one-line blob");
push({ op: "blobShaGh", b64: b64(B("\u0622\u0631\u06cc\u0646 \u0645\u0639\u0627\u0645\u0644\u0647")) }, "a blob of Persian text");
push({ op: "blobShaGh", b64: b64(Buffer.from([0, 1, 2, 255, 254, 0])) }, "a blob with nulls in it");
push({ op: "blobShaGh", b64: b64(LOCAL_APP) }, "the blob sha of the app's bytes");
push({ op: "localBlobShaGh", path: "backend/src/app.js" }, "the hash of a file on this machine");
push({ op: "localBlobShaGh", path: "backend/src/nothing-here.js" }, "and of a file that is not there");
push({ op: "localBlobShaGh", path: "backend/src" }, "and of a directory");

/* ---- the hourly budget --------------------------------------------------------- */
push({ op: "rateStateGh" }, "before anything has been asked, the budget is unknown");
push({ op: "rateExhaustedGh" }, "and nothing is refused locally");
push({
  op: "netGh",
  replies: [{ status: 200, headers: H({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700003600" }), b64: jsonB64({ ok: 1 }) }],
});
push({ op: "requestGh", cfg: CFG, path: "/rate/one" }, "a request that spends the last of the budget");
push({ op: "rateStateGh" }, "leaves the budget at zero with a reset time");
push({ op: "rateExhaustedGh" }, "so the next one is refused without a round trip");
push({ op: "rateErrorGh" }, "and the refusal says when it stops being true");
push({ op: "netGh", replies: [okReply({ ok: 2 })] });
push({ op: "drainGh" }, "drained before the refused request");
push({ op: "requestGh", cfg: CFG, path: "/rate/two" }, "the refused request never reached the network");
push({ op: "drainGh" }, "nothing was sent");
push({ op: "clockGh", ms: 1700003600 * 1000 + 1 }, "once the hour has rolled over");
push({ op: "rateExhaustedGh" }, "the stored zero is stale, so it asks again");
push({ op: "requestGh", cfg: CFG, path: "/rate/three" }, "and the request goes out");
push({ op: "rateStateGh" }, "with the budget restored by the answer");
push({ op: "clockGh", ms: T0 });
push({ op: "drainGh" }, "drained before the conditional requests");

/* ---- conditional requests ---------------------------------------------------- */
push({
  op: "netGh",
  replies: [
    okReply({ hello: "world", n: 1 }, { etag: "W/\"aaa\"" }),
    { status: 304, headers: H({ etag: "W/\"aaa\"" }), b64: "" },
  ],
});
push({ op: "requestGh", cfg: CFG, path: "/conditional" }, "the first request fetches a body");
push({ op: "drainGh" }, "and sends no If-None-Match, because it had nothing to send");
push({ op: "cacheGh" }, "the etag and the body are on disk");
push({ op: "requestGh", cfg: CFG, path: "/conditional" }, "the second request gets the same answer");
push({ op: "drainGh" }, "having sent the etag back");
push({ op: "dropCacheGh" }, "a restarted backend");
push({
  op: "netGh",
  replies: [{ status: 304, headers: H({ etag: "W/\"aaa\"" }), b64: "" }],
});
push({ op: "requestGh", cfg: CFG, path: "/conditional" }, "still answers from the disk cache");
push({ op: "drainGh" }, "and still sends the etag");
push({
  op: "netGh",
  replies: [okReply({ different: true }, { etag: "W/\"bbb\"" })],
});
push({ op: "requestGh", cfg: CFG_TOKEN, path: "/conditional" }, "a request made with a token");
push({ op: "drainGh" }, "sends the token and NOT the anonymous etag");
push({ op: "cacheGh" }, "and is cached under its own key");

/* ---- what goes wrong --------------------------------------------------------- */
const FAULTS = [
  ["a 404", { status: 404, headers: H(), b64: jsonB64({ message: "Not Found" }) }],
  ["a 500", { status: 500, headers: H(), b64: jsonB64({ message: "boom" }) }],
  ["a 403 with budget left", { status: 403, headers: H({ "x-ratelimit-remaining": "41" }), b64: jsonB64({ message: "Bad credentials" }) }],
  ["a 403 with the budget spent", { status: 403, headers: H({ "x-ratelimit-remaining": "0" }), b64: jsonB64({ message: "Forbidden" }) }],
  ["a 403 that says rate limit in words", { status: 403, headers: H({ "x-ratelimit-remaining": "7" }), b64: jsonB64({ message: "API rate limit exceeded" }) }],
  ["a 429", { status: 429, headers: H({ "x-ratelimit-remaining": "0" }), b64: jsonB64({ message: "slow down" }) }],
  ["a 200 that is not JSON", { status: 200, headers: H(), b64: b64(B("<html>nope</html>")) }],
  ["a 201", { status: 201, headers: H(), b64: jsonB64({ created: true }) }],
  ["a refused connection", { fault: "ECONNREFUSED" }],
  ["a DNS failure", { fault: "ENOTFOUND" }],
  ["an untrusted certificate", { fault: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }],
  ["a fault with no code at all", { fault: "" }],
  ["a request that times out", { timeout: true }],
];
let faultN = 0;
for (const [what, reply] of FAULTS) {
  faultN += 1;
  push({ op: "clockGh", ms: T1 + faultN * 1000 });
  push({ op: "dropCacheGh" });
  push({ op: "netGh", replies: [reply] });
  push({ op: "requestGh", cfg: CFG, path: "/fault/" + faultN }, "what " + what + " reads as");
}
push({ op: "dropCacheGh" });
push({ op: "clockGh", ms: T1 });
push({ op: "drainGh" }, "drained after the faults");

/* ---- counting landings ---------------------------------------------------------- */
const C = (sha, ...parents) => ({ sha, parents: parents.map((p) => ({ sha: p })) });
/* newest first, as GitHub lists them: a merge, its branch work, and a
   commit pushed straight to main */
const MERGE_PAGE = [C("m2", "m1", "w2"), C("w2", "w1"), C("w1", "m1"), C("m1", "m0"), C("m0")];
const FLAT_PAGE = [C("c3", "c2"), C("c2", "c1"), C("c1")];
push({ op: "firstParentChainGh", list: MERGE_PAGE }, "the first-parent chain through a merge");
push({ op: "firstParentChainGh", list: FLAT_PAGE }, "and through a flat history");
push({ op: "firstParentChainGh", list: [] }, "an empty page has no chain");
push({ op: "firstParentChainGh", list: null }, "and neither has a missing one");
push({ op: "firstParentChainGh", list: [C("a", "b"), C("b", "a")] }, "a loop is walked once");
push({ op: "firstParentChainGh", list: [{ parents: [] }, C("z")] }, "a row with no sha is not a commit");
push({ op: "landingForGh", list: MERGE_PAGE, chain: ["m2", "m1", "m0"], sha: "w2" },
  "the landing of a branch commit is the merge that brought it in");
push({ op: "landingForGh", list: MERGE_PAGE, chain: ["m2", "m1", "m0"], sha: "m1" },
  "a commit already on the chain is its own landing");
push({ op: "landingForGh", list: MERGE_PAGE, chain: ["m2", "m1", "m0"], sha: "nothing" },
  "and an unknown commit has no landing");
push({ op: "landingForGh", list: MERGE_PAGE, chain: ["m2", "m1", "m0"], sha: "" },
  "nor has an empty one");

const dayReply = (page) => okReply(page);
push({ op: "netGh", replies: [dayReply(MERGE_PAGE)] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "w2" },
  "the build number of a branch commit merged today");
push({ op: "drainGh" }, "asked for that day's commits on main, and only that day's");
push({ op: "netGh", replies: [dayReply(MERGE_PAGE)] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "" },
  "with no commit named, it is the whole count");
push({ op: "netGh", replies: [dayReply(FLAT_PAGE)] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "c1" },
  "the first commit of a flat day is the first build");
push({ op: "netGh", replies: [dayReply(FLAT_PAGE)] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "elsewhere" },
  "a commit from another day counts as the newest build of this one");
push({ op: "netGh", replies: [dayReply([])] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "x" },
  "a day with no commits has no build number");
push({ op: "dailySeqGh", cfg: CFG, when: "not a date", sha: "x" },
  "and neither has a date that is not a date");
push({ op: "dailySeqGh", cfg: CFG, when: null, sha: "x" }, "nor a missing one");
push({ op: "netGh", replies: [{ status: 500, headers: H(), b64: jsonB64({}) }] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "x" },
  "a failure is not a build number");
push({ op: "netGh", replies: [dayReply(Array.from({ length: 120 }, (_, i) => C("k" + i, "k" + (i + 1))))] });
push({ op: "dailySeqGh", cfg: CFG, when: "2026-03-04T10:00:00Z", sha: "" },
  "and a very busy day is clamped");
push({ op: "drainGh" }, "drained before the next section");

/* ---- which release ------------------------------------------------------------- */
const RELEASE = {
  tag_name: "v2.5.1",
  name: "AURION 2.5.1",
  body: "Fixes the thing.\nAnd the other thing.",
  published_at: "2026-03-04T09:00:00Z",
  created_at: "2026-03-01T09:00:00Z",
  html_url: "https://github.com/AxiaSoft/AURION/releases/tag/v2.5.1",
};
const HEAD_COMMIT = {
  sha: "abc1234def5678901234567890abcdef12345678",
  commit: { committer: { date: "2026-03-05T11:30:00Z" }, author: { date: "2026-03-05T10:00:00Z" } },
  html_url: "https://github.com/AxiaSoft/AURION/commit/abc1234",
};

push({
  op: "netGh",
  replies: [okReply(RELEASE), okReply({ ahead_by: 0, behind_by: 3 }), dayReply(FLAT_PAGE)],
});
push({ op: "resolveTargetGh", cfg: CFG }, "a published release that main contains");
push({ op: "drainGh" }, "asked for the release, then compared it with main");
push({
  op: "netGh",
  replies: [okReply(RELEASE), okReply({ ahead_by: 2 }), okReply(HEAD_COMMIT), dayReply(FLAT_PAGE)],
});
push({ op: "resolveTargetGh", cfg: CFG }, "a release cut somewhere other than main is not the target");
push({
  op: "netGh",
  replies: [{ status: 404, headers: H(), b64: jsonB64({ message: "Not Found" }) }, okReply(HEAD_COMMIT), dayReply(FLAT_PAGE)],
});
push({ op: "resolveTargetGh", cfg: CFG }, "a repository with no releases falls back to the branch head");
push({
  op: "netGh",
  replies: [{ status: 500, headers: H(), b64: jsonB64({}) }],
});
push({ op: "resolveTargetGh", cfg: CFG }, "but a server fault is not a fallback");
push({
  op: "netGh",
  replies: [{ status: 404, headers: H(), b64: jsonB64({}) }, okReply({ sha: "" }), dayReply([])],
});
push({ op: "resolveTargetGh", cfg: CFG }, "and a branch with no commit is an error");
push({ op: "drainGh" }, "drained after resolving");

/* ---- what differs ---------------------------------------------------------------- */
const treeEntry = (p, bytes, extra = {}) => Object.assign({
  path: p, type: "blob", sha: gitSha(bytes), size: bytes.length, mode: "100644",
}, extra);

const TREE = {
  truncated: false,
  tree: [
    treeEntry("config/aurion.factory.json", REMOTE_FACTORY),
    treeEntry("backend/src/app.js", REMOTE_APP),
    treeEntry("apps/web/style.css", LOCAL_CSS),
    treeEntry("apps/web/new-page.html", B("<h1>new</h1>")),
    treeEntry("data/users.json", B("{\"stolen\":true}")),
    treeEntry("config/aurion.json", B("{\"secret\":true}")),
    treeEntry("tests/parity/thing.mjs", B("not shipped")),
    treeEntry("backend/src/thing.test.js", B("not shipped either")),
    { path: "backend/src", type: "tree", sha: "0".repeat(40) },
  ],
};
const blobReply = (bytes) => okReply({ content: Buffer.from(bytes).toString("base64"), encoding: "base64" });

push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(TREE),
    blobReply(REMOTE_FACTORY),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "a check against a branch head");
push({ op: "drainGh" }, "which cost five requests and no more");

push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(TREE),
    blobReply(REMOTE_FACTORY),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: { all: true } }, "the repair install lists every shipped file");

/* the same version on both sides */
push({ op: "writeRootGh", path: "config/aurion.factory.json", b64: b64(REMOTE_FACTORY) },
  "installing the release's own factory config");
push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(TREE),
    blobReply(REMOTE_FACTORY),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "with the version numbers matching");
push({ op: "writeRootGh", path: "config/aurion.factory.json", b64: b64(LOCAL_FACTORY) },
  "putting the old version back");

/* an unreadable version on the far side */
push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(TREE),
    okReply({ content: Buffer.from("not json").toString("base64"), encoding: "base64" }),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "a version that cannot be read is silence");

/* and an unreadable version on THIS side */
push({ op: "writeRootGh", path: "config/aurion.factory.json", b64: b64(B("{ not json at all")) },
  "a local factory config that cannot be read");
push({ op: "localVersionGh" }, "which names no version");
push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(TREE),
    blobReply(REMOTE_FACTORY),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "an unreadable local version is silence too");
push({ op: "writeRootGh", path: "config/aurion.factory.json", b64: b64(LOCAL_FACTORY) },
  "putting the readable one back again");

/* a release, where the tag names the version */
push({
  op: "netGh",
  replies: [okReply(RELEASE), okReply({ ahead_by: 0 }), dayReply(FLAT_PAGE), okReply(TREE)],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "a published release names its own version");

/* more files than the ceiling allows */
const BIG_TREE = {
  truncated: true,
  tree: Array.from({ length: 640 }, (_, i) => treeEntry("backend/src/f" + i + ".js", B("file " + i))),
};
push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply(BIG_TREE),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "a tree bigger than the ceiling is cut and says so");
push({
  op: "netGh",
  replies: [
    { status: 404, headers: H(), b64: jsonB64({}) },
    okReply(HEAD_COMMIT),
    dayReply(FLAT_PAGE),
    okReply({ truncated: false, tree: "not an array" }),
  ],
});
push({ op: "checkGh", cfg: CFG, opts: {} }, "a tree that is not a tree is an error");
push({ op: "drainGh" }, "drained after the checks");

/* ---- one file's bytes --------------------------------------------------------- */
push({ op: "netGh", replies: [blobReply(REMOTE_APP)] });
push({ op: "fetchFileGh", cfg: CFG, file: { hash: gitSha(REMOTE_APP), filePath: "backend/src/app.js" } },
  "a blob whose bytes hash to the sha that was asked for");
push({ op: "drainGh" }, "asked the blobs endpoint, with a minute to answer");
push({ op: "netGh", replies: [blobReply(REMOTE_APP)] });
push({ op: "fetchFileGh", cfg: CFG, file: { hash: gitSha(LOCAL_APP), filePath: "backend/src/app.js" } },
  "bytes that are not the bytes that were asked for");
push({ op: "netGh", replies: [okReply({ content: "aGk=", encoding: "utf-8" })] });
push({ op: "fetchFileGh", cfg: CFG, file: { hash: gitSha(REMOTE_APP), filePath: "x" } },
  "a blob the API will not serve as base64");
push({ op: "netGh", replies: [okReply({ encoding: "base64" })] });
push({ op: "fetchFileGh", cfg: CFG, file: { hash: gitSha(REMOTE_APP), filePath: "x" } },
  "a blob with no content at all");
push({ op: "fetchFileGh", cfg: CFG, file: { hash: "nonsense", filePath: "x" } },
  "a blob id that is not a sha is refused before any request");
push({ op: "fetchFileGh", cfg: CFG, file: {} }, "and so is a file with no id");
push({ op: "netGh", replies: [blobReply(REMOTE_APP)] });
push({ op: "fetchFileGh", cfg: CFG, file: { id: gitSha(REMOTE_APP), filePath: "backend/src/app.js" } },
  "id stands in for hash");
push({ op: "netGh", replies: [blobReply(REMOTE_APP)] });
push({ op: "fetchFileGh", cfg: CFG, file: { hash: gitSha(REMOTE_APP).toUpperCase(), filePath: "x" } },
  "a sha in capitals is the same sha");
push({
  op: "netGh",
  replies: [okReply({
    content: Buffer.from(REMOTE_FACTORY).toString("base64").replace(/(.{20})/g, "$1\n"),
    encoding: "base64",
  })],
});
push({ op: "remoteVersionGh", cfg: CFG, entry: { sha: gitSha(REMOTE_FACTORY) } },
  "the version the release calls itself, read through wrapped base64");
push({ op: "remoteVersionGh", cfg: CFG, entry: null }, "with no entry there is no version");
push({ op: "netGh", replies: [blobReply(B("{\"version\":\"../etc/passwd\"}"))] });
push({ op: "remoteVersionGh", cfg: CFG, entry: { sha: gitSha(B("{\"version\":\"../etc/passwd\"}")) } },
  "a version that is not shaped like a version is no version");
push({ op: "localVersionGh" }, "the version this machine calls itself");
push({ op: "drainGh" }, "drained after the blobs");

/* ---- the archive ----------------------------------------------------------------- */
const CODELOAD = "https://codeload.github.com/AxiaSoft/AURION/legacy.zip/refs/heads/main";
push({
  op: "netGh",
  replies: [
    { status: 302, headers: H({ location: CODELOAD }), b64: "" },
    { status: 200, headers: {}, b64: b64(SNAPSHOT), chunk: 64 },
  ],
});
push({ op: "fetchSnapshotGh", cfg: CFG_TOKEN, ref: "main" }, "the whole tree in one download");
push({ op: "drainGh" }, "two hops, and the token stopped at the first");
push({
  op: "netGh",
  replies: [{ status: 302, headers: H({ location: "https://evil.example.com/archive.zip" }), b64: "" }],
});
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main" }, "a redirect off github is refused");
push({
  op: "netGh",
  replies: [{ status: 302, headers: H({ location: "http://codeload.github.com/x.zip" }), b64: "" }],
});
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main" }, "and so is one that drops to plain http");
push({
  op: "netGh",
  replies: Array.from({ length: 8 }, () => ({ status: 302, headers: H({ location: CODELOAD }), b64: "" })),
});
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main" }, "a redirect loop stops after six hops");
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main; rm -rf /" }, "a ref that is not a ref is refused");
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "" }, "and so is an empty one");
push({ op: "netGh", replies: [{ status: 200, headers: {}, b64: b64(B("not a zip at all")) }] });
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main" }, "an answer that is not a zip");
push({
  op: "netGh",
  replies: [{ status: 200, headers: {}, b64: b64(makeZip([{ name: "no-folder.txt", bytes: B("x") }])) }],
});
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "main" }, "a zip with nothing inside a folder");
push({ op: "netGh", replies: [{ status: 404, headers: H(), b64: b64(B("nope")) }] });
push({ op: "fetchSnapshotGh", cfg: CFG, ref: "v9.9.9" }, "an archive that is not there");
push({
  op: "netGh",
  replies: [{ status: 200, headers: {}, b64: b64(SNAPSHOT), chunk: 128 }],
});
push({ op: "downloadGh", cfg: CFG, url: "https://codeload.github.com/x/y/legacy.zip/main" },
  "a download straight from codeload");
push({ op: "drainGh" }, "reporting its progress as the bytes arrive");
push({ op: "downloadGh", cfg: CFG, url: "not even a url" }, "a url that is not a url");
push({ op: "downloadGh", cfg: CFG, url: "https://github.com.evil.test/x.zip" },
  "a host that merely ends in something like github.com");

/* ---- the zip reader ------------------------------------------------------------- */
push({ op: "readZipGh", b64: b64(SNAPSHOT) }, "the archive, entry by entry");
push({ op: "readZipGh", b64: b64(makeZip([{ name: "a.txt", bytes: B("stored"), store: true }])) },
  "a stored entry");
push({ op: "readZipGh", b64: b64(makeZip([{ name: "big.bin", bytes: Buffer.alloc(70000, 7) }])) },
  "an entry that compresses enormously");
push({ op: "readZipGh", b64: b64(makeZip([{ name: "x.txt", bytes: B("x"), method: 12 }])) },
  "a compression method nobody uses");
push({ op: "readZipGh", b64: b64(makeZip([{ name: "x.txt", bytes: B("x") }], { badLocal: true })) },
  "a central directory pointing at nothing");
push({ op: "readZipGh", b64: b64(B("")) }, "an empty buffer");
push({ op: "readZipGh", b64: b64(makeZip([])) }, "a zip with no entries at all");
push({ op: "readZipGh", b64: b64(Buffer.concat([makeZip([{ name: "a", bytes: B("a") }]).subarray(0, 40)])) },
  "a truncated zip");

/* ---- the cache keeps itself small ---------------------------------------------- */
push({ op: "dropCacheGh" });
for (let i = 0; i < 70; i++) {
  push({ op: "clockGh", ms: T1 + i * 1000 });
  push({ op: "netGh", replies: [okReply({ n: i, filler: "x".repeat(200) }, { etag: "W/\"e" + i + "\"" })] });
  push({ op: "requestGh", cfg: CFG, path: "/fill/" + i }, "filling the cache " + i);
}
push({ op: "cacheGh" }, "the cache keeps the newest entries and no more");
push({ op: "drainGh" }, "drained at the end");

/* ---- running both sides ----------------------------------------------- */

function envFor(root) {
  return {
    ...process.env,
    AURION_ROOT: root,
    AURION_DATA_DIR: path.join(root, "data"),
    AURION_CONFIG_DIR: path.join(root, "config"),
    AURION_PARITY_REPO: REPO,
    AURION_GITHUB_TOKEN: "",
    NODE_PATH: path.join(REPO, "backend", "node_modules"),
  };
}

function runJs() {
  const out = execFileSync(process.execPath, [RUNNER], {
    cwd: jsRoot,
    env: envFor(jsRoot),
    input: JSON.stringify({ root: jsRoot, ghScript: script }),
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(out.toString("utf8"));
}

function runCs() {
  const res = spawnSync(EXE, [], {
    cwd: csRoot,
    env: envFor(csRoot),
    input: JSON.stringify({ root: csRoot, ghScript: script }),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error("FAIL the C# side exited " + res.status);
    console.error(String(res.stderr || "").slice(-2000));
    process.exit(1);
  }
  return JSON.parse(res.stdout.toString("utf8"));
}

const js = runJs().ghScript;
if (process.env.AURION_DUMP) {
  for (let i = 0; i < tags.length; i++) {
    console.error(i + " " + tags[i] + " => " + JSON.stringify(js[i]).slice(0, 300));
  }
}
const cs = runCs().ghScript;

/* ---- judging ------------------------------------------------------------ */

const QUIET = Boolean(process.env.CI);
let failures = 0;
let passes = 0;
const failLines = [];
const fail = (what, why) => {
  failures++;
  const line = "FAIL " + what + (why ? "  \u2014 " + why : "");
  failLines.push(line);
  console.log(line);
};
const ok = (cond, what, why) => {
  if (!cond) { fail(what, why); return; }
  passes++;
  if (!QUIET) console.log("ok   " + what + (why ? "  \u2014 " + why : ""));
};
function die(message) {
  console.log("FAIL " + message);
  console.log("");
  console.log("github-update parity: " + (failures + 1) + " failure(s).");
  process.exit(1);
}
function idx(tag) {
  const i = tags.indexOf(tag);
  if (i < 0) die("the harness asked for a step that is not in the script: " + tag);
  return i;
}
const at = (tag) => js[idx(tag)];

let firstBad = -1;
for (let i = 0; i < script.length; i++) {
  if (JSON.stringify(js[i]) !== JSON.stringify(cs[i])) { firstBad = i; break; }
}
if (firstBad >= 0) {
  const cut = (v) => JSON.stringify(v === undefined ? null : v).slice(0, 700);
  fail(`the whole script, ${script.length} steps`,
    `at step ${firstBad + 1} (${tags[firstBad]}): JS ${cut(js[firstBad])} vs C# ${cut(cs[firstBad])}`);
} else {
  ok(true, `the whole script, ${script.length} steps`, "every answer identical");
}
if (js.length !== cs.length) fail("both sides answered every step", `JS ${js.length} vs C# ${cs.length}`);

try {
  /* what may ship */
  ok(at("shippable? backend/src/index.js") === true && at("shippable? engine/main.py") === true,
    "the product's own files ship");
  ok(at("shippable? data/users.json") === false && at("protected? data/users.json") === true,
    "the machine's own state is protected",
    "a file copy over data/ takes the users, the secret and the licence with it");
  ok(at("shippable? config/aurion.json") === false
     && at("shippable? config/news_calendar.json") === false
     && at("shippable? config/news_calendar-2026.json") === false,
    "and so is the live configuration and the fetched calendar");
  ok(at("shippable? config/aurion.factory.json") === true,
    "but the factory defaults beside them do ship",
    "otherwise a release could add a setting whose shipped default never arrived");
  ok(at("shippable? start-aurion.cmd") === true && at("shippable? stop-aurion.cmd") === true,
    "the launchers at the root of the tree ship",
    "they were in no shipped directory at all, so a fault in them was unfixable by update");
  ok(at("shippable? backend/src/x.test.js") === false && at("shippable? backend/src/x.testing.js") === true,
    "tests do not ship, and a file that merely starts with .test does");
  ok(at("shippable? backend/srcx/y.js") === false,
    "a directory whose name starts with a shipped one is not that directory");
  ok(at("shippable? backend/src/.env") === false && at("shippable? backend/.hidden/x.js") === false,
    "dotfiles and dot-directories never ship");
  ok(at("shippable? backend/src/node_modules/x/index.js") === false
     && at("shippable? engine/aurion/__pycache__/x.pyc") === false,
    "and nor do installed dependencies or compiled python");
  ok(at("shippable? installer/window/App.xaml") === false && at("shippable? README.md") === false
     && at("shippable? tests/parity/x.mjs") === false,
    "the installer, the tests and the documentation are not part of a release");
  ok(at("protected? ") === true && at("shippable? ") === false,
    "an empty path is protected rather than shipped",
    "the safe answer to a path that is not a path");
  ok(at("shippable? a missing path") === false, "and so is a missing one");
  ok(at("shippable? backend\\src\\windows.js") === true,
    "a windows separator names the same file");

  /* where to look */
  const dflt = at("no config at all");
  ok(dflt.owner === "AxiaSoft" && dflt.repo === "AURION" && dflt.branch === "main",
    "with no configuration it reads the product's own repository");
  ok(at("a fork").owner === "someone" && at("a fork").repo === "AURION-fork",
    "an operator can point it at a fork");
  const asked = at("a config asking for another branch");
  ok(asked.branch === "main" && asked.ignored_branch === "experiment",
    "but a branch in the configuration is reported and NOT obeyed",
    "silently ignoring a setting someone wrote is how a machine does the opposite of what it says");
  ok(at("which is described as main regardless").endsWith("@main"),
    "and what it describes itself as says main");
  ok(at("a token in the config, with spaces around it").token === "ghp_secret",
    "a token is trimmed");
  ok(at("and the environment beats the config").token === "env_token",
    "and the environment wins over the file");

  /* hashing */
  ok(/^[0-9a-f]{40}$/.test(at("the empty blob")), "a blob sha is forty hex characters");
  ok(at("the empty blob") !== at("a one-line blob"), "and different bytes hash differently");
  ok(at("the hash of a file on this machine") === at("the blob sha of the app's bytes"),
    "a file on disk hashes exactly as its bytes do",
    "so the comparison with the tree listing is exact, file by file");
  ok(at("and of a file that is not there") === null, "a file that is not there has no hash");
  ok(at("and of a directory") === null, "and neither has a directory",
    "statSync succeeds on one, which is why isFile() is tested");

  /* the budget */
  const cold = at("before anything has been asked, the budget is unknown");
  ok(cold.remaining === null && cold.limit === 0,
    "an unasked budget is unknown, not zero",
    "null and 0 are different answers and only one of them refuses requests");
  ok(at("and nothing is refused locally") === false, "so nothing is refused yet");
  ok(at("leaves the budget at zero with a reset time").remaining === 0,
    "a response states what is left");
  ok(at("so the next one is refused without a round trip") === true,
    "and once it is zero the next request is refused locally");
  const refused = at("the refused request never reached the network");
  ok(refused.error === "github_rate_limited" && typeof refused.resetAt === "string"
     && refused.retryAfterSeconds > 0,
    "the refusal says when it stops being true", JSON.stringify(refused));
  ok(at("nothing was sent").sent.length === 0,
    "and really does not spend the round trip",
    "sending a request that is certain to be refused tells the trader nothing");
  ok(at("the stored zero is stale, so it asks again") === false,
    "once the hour has rolled over the stored zero is stale");
  ok(at("with the budget restored by the answer").remaining === 59,
    "and the new answer restores the budget");

  /* conditional requests */
  const first = at("and sends no If-None-Match, because it had nothing to send");
  ok(first.sent.length === 1 && first.sent[0].ifNoneMatch === "",
    "the first request has no etag to send");
  ok(first.sent[0].accept === "application/vnd.github+json"
     && first.sent[0].apiVersion === "2022-11-28"
     && first.sent[0].agent === "AURION-Updater/2.0",
    "and carries the API version and the agent GitHub asks for");
  const stored = at("the etag and the body are on disk");
  ok(stored.keys.length === 1 && stored.etags[0] === "W/\"aaa\"" && stored.bodyLens[0] > 0,
    "the body and its etag are kept on disk, not only in memory",
    "a restarted backend would otherwise pay full price for every path again");
  ok(JSON.stringify(at("the second request gets the same answer"))
     === JSON.stringify(at("the first request fetches a body")),
    "a 304 answers with the body that was already held",
    "which is why a six-hourly check costs no budget at all");
  ok(at("having sent the etag back").sent[0].ifNoneMatch === "W/\"aaa\"",
    "and it got that 304 by sending the etag");
  ok(at("and still sends the etag").sent[0].ifNoneMatch === "W/\"aaa\"",
    "a restarted backend still has the etag");
  const tokenSent = at("sends the token and NOT the anonymous etag");
  ok(tokenSent.sent[0].auth === "bearer" && tokenSent.sent[0].ifNoneMatch === "",
    "a request made with a token is not served the anonymous cache entry",
    "the key folds the token's identity in, so neither can be served the other's body");
  ok(at("and is cached under its own key").keys.length === 2,
    "and is kept under its own key");

  /* faults */
  ok(at("what a 404 reads as").error === "github_not_found", "a 404 says not found");
  ok(at("what a 500 reads as").error === "github_http_500",
    "a 500 keeps its number", "so support can tell a fault from a refusal");
  ok(at("what a 403 with budget left reads as").error === "github_http_403",
    "a 403 with budget left is a 403, not a rate limit",
    "a bad token leaves budget on the clock");
  ok(at("what a 403 with the budget spent reads as").error === "github_rate_limited",
    "a 403 with the budget spent is a rate limit");
  ok(at("what a 403 that says rate limit in words reads as").error === "github_rate_limited",
    "and so is one that says so in words, whatever the header claims");
  ok(at("what a 429 reads as").error === "github_rate_limited", "and so is a 429");
  ok(at("what a 200 that is not JSON reads as").error === "invalid_json", "a 200 that is not JSON says so");
  ok(at("what a 201 reads as").created === true, "and anything in the 200s is an answer");
  ok(at("what a refused connection reads as").error === "network_error:ECONNREFUSED",
    "a network fault keeps its cause",
    "no route, an untrusted proxy and a DNS failure are three different fixes");
  ok(at("what a DNS failure reads as").error === "network_error:ENOTFOUND"
     && at("what an untrusted certificate reads as").error
        === "network_error:UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "each cause reaches the panel");
  ok(at("what a fault with no code at all reads as").error === "network_error",
    "and a fault with no code is a bare network error");
  ok(at("what a request that times out reads as").error === "network_error",
    "a timeout reads as a network error, NOT as a timeout",
    "reproduced, not repaired: the timeout handler destroys the request, and the error handler renames it");

  /* counting landings */
  const chain = at("the first-parent chain through a merge");
  ok(chain.length === 3 && chain[0] === "m2" && !chain.includes("w2"),
    "the first-parent walk counts the merge and not the work it brought in",
    "the build number was going up two at a time because both were counted");
  ok(at("and through a flat history").length === 3, "a flat history counts every commit");
  ok(at("an empty page has no chain").length === 0 && at("and neither has a missing one").length === 0,
    "an empty page has no chain");
  ok(at("a loop is walked once").length === 2, "and a loop is walked once, not for ever");
  ok(at("the landing of a branch commit is the merge that brought it in") === "m2",
    "a tag on the work maps to the merge that published it",
    "a release tag usually points at the work, not at the landing");
  ok(at("a commit already on the chain is its own landing") === "m1",
    "a commit pushed straight to the branch is its own landing");
  ok(at("and an unknown commit has no landing") === "" && at("nor has an empty one") === "",
    "and an unknown commit has none");
  ok(/^[0-9]{2}$/.test(at("the build number of a branch commit merged today")),
    "a build number is two digits", at("the build number of a branch commit merged today"));
  const dayAsk = at("asked for that day's commits on main, and only that day's");
  ok(dayAsk.sent.length === 1 && /since=2026-03-04T00%3A00%3A00Z|since=2026-03-04T00:00:00Z/.test(dayAsk.sent[0].path),
    "counted from that calendar day on main", dayAsk.sent[0].path);
  ok(/sha=main/.test(dayAsk.sent[0].path), "and from main, never from anything else");
  ok(at("the first commit of a flat day is the first build") === "01",
    "the first commit of the day is build 01");
  ok(at("a commit from another day counts as the newest build of this one") === "03",
    "a tag resolving outside the day's window counts as the newest build of that day",
    "an annotated tag or a release cut earlier would otherwise have no number at all");
  ok(at("a day with no commits has no build number") === ""
     && at("and neither has a date that is not a date") === ""
     && at("nor a missing one") === ""
     && at("a failure is not a build number") === "",
    "and anything it cannot establish is no statement at all",
    "a guess that looks like a fact is the fault being fixed");
  ok(at("and a very busy day is clamped") === "99", "a day with more than ninety-nine builds is clamped");

  /* which release */
  const rel = at("a published release that main contains");
  ok(rel.channel === "release" && rel.published === true && rel.version === "2.5.1" && rel.ref === "v2.5.1",
    "a published release on main is the target, and the tag names the version");
  ok(rel.changelog.length > 0, "and its notes are passed through to whoever installs it");
  const relAsk = at("asked for the release, then compared it with main");
  ok(relAsk.sent.length === 3 && /releases\/latest/.test(relAsk.sent[0].path)
     && /compare\/main\.\.\.v2\.5\.1/.test(relAsk.sent[1].path),
    "having checked that main actually contains it", relAsk.sent.map((s) => s.path).join(" "));
  const off = at("a release cut somewhere other than main is not the target");
  ok(off.channel === "branch" && off.published === false,
    "a release cut off main is not what a customer installs",
    "releases/latest answers for the whole repository and says nothing about the branch");
  const branch = at("a repository with no releases falls back to the branch head");
  ok(branch.channel === "branch" && branch.ref === "abc1234def5678901234567890abcdef12345678"
     && branch.id === "abc1234def56",
    "a repository with no releases falls back to the head of main",
    "stopping there would report no updates for ever while the branch moved");
  ok(branch.changelog === "" && branch.version === "",
    "a branch build has no notes and no version of its own",
    "'Merge pull request #4 from ...' tells the person deciding precisely nothing");
  ok(branch.published_at === "2026-03-05T11:30:00Z",
    "and it is dated by the committer, not the author",
    "a rebase moves one and not the other");
  ok(at("but a server fault is not a fallback").error === "github_http_500",
    "only a 404 falls back - a server fault is reported");
  ok(at("and a branch with no commit is an error").error === "no_commit",
    "and a branch with no commit is an error");

  /* what differs */
  const chk = at("a check against a branch head");
  ok(chk.ok === true && chk.update_available === true,
    "a branch with a differing file is an update",
    "main is the release branch, so a merged fix is shipped work");
  const names = chk.update.files.map((f) => f.filePath).sort();
  ok(!names.includes("data/users.json") && !names.includes("config/aurion.json")
     && !names.includes("tests/parity/thing.mjs") && !names.includes("backend/src/thing.test.js"),
    "and it offers nothing that is not part of the release", names.join(" "));
  ok(!names.includes("apps/web/style.css"),
    "a file whose bytes already match is not offered",
    "the comparison is the blob sha, so a re-tag with no change correctly finds nothing to do");
  ok(names.includes("apps/web/new-page.html") && names.includes("backend/src/app.js"),
    "a new file and a changed one both are");
  const added = chk.update.files.find((f) => f.filePath === "apps/web/new-page.html");
  const changed = chk.update.files.find((f) => f.filePath === "backend/src/app.js");
  ok(added.status === "added" && changed.status === "changed",
    "and each says which it is");
  ok(chk.update.download_bytes === chk.update.files.reduce((n, f) => n + f.size, 0),
    "the size offered is the bytes that will be written",
    "not the size of the transfer, which codeload does not declare");
  ok(chk.version_changed === true && chk.local_version === "2.4.0" && chk.update.version === "2.5.1",
    "and the version was read from the release's own factory config",
    "the local file answers 'what do I have', which is the same number every time");
  const checkAsk = at("which cost five requests and no more");
  ok(checkAsk.sent.length === 5,
    "a check costs five requests: the release, the commit, the day, the tree and the version",
    checkAsk.sent.map((s) => s.path).join(" "));
  ok(at("the repair install lists every shipped file").update.file_count > chk.update.file_count,
    "the repair install lists every shipped file, matching or not",
    "a desk whose hashes look right and behaves wrong has something the hash cannot see");
  ok(at("the repair install lists every shipped file").update.files.some((f) => f.status === "same"),
    "including the ones that already match");
  const same = at("with the version numbers matching");
  ok(same.version_changed === false && same.update_available === true,
    "a differing file with the SAME version is delivered and starts no clock",
    "five days after a new VERSION the desk locks; a merged fix must not do that");
  ok(at("a version that cannot be read is silence").version_changed === false,
    "an unreadable version on either side is silence, never a difference",
    "silence must not start a clock");
  ok(at("which names no version") === "", "an unreadable local factory config names no version");
  const quiet = at("an unreadable local version is silence too");
  ok(quiet.update.version === "2.5.1" && quiet.version_changed === false,
    "a readable version on the far side and silence here is NOT a version change",
    "both ends must be readable before a clock may start");
  ok(at("a published release names its own version").update.version === "2.5.1",
    "a release names its own version without fetching anything");
  const big = at("a tree bigger than the ceiling is cut and says so");
  ok(big.update.file_count === 600 && big.truncated === true,
    "a tree past the ceiling is cut, and the answer says so", String(big.update.file_count));
  ok(at("a tree that is not a tree is an error").error === "bad_tree",
    "and a tree that is not a tree is an error");

  /* one file's bytes */
  const blob = at("a blob whose bytes hash to the sha that was asked for");
  ok(blob.len > 0 && /^[0-9a-f]{40}$/.test(blob.hash) && blob.filePath === "backend/src/app.js",
    "a blob comes back with its path and its hash");
  ok(/git\/blobs\//.test(at("asked the blobs endpoint, with a minute to answer").sent[0].path),
    "fetched from the blobs endpoint",
    "one host instead of two, and it carries the sha back");
  ok(at("bytes that are not the bytes that were asked for").error === "hash_mismatch",
    "bytes that do not hash to the sha they were asked for are not written",
    "the archive and the API are transports, never a source of truth");
  ok(at("a blob the API will not serve as base64").error === "bad_blob"
     && at("a blob with no content at all").error === "bad_blob",
    "and a blob the API will not serve properly is refused");
  ok(at("a blob id that is not a sha is refused before any request").error === "bad_blob_id"
     && at("and so is a file with no id").error === "bad_blob_id",
    "an id that is not a sha never reaches the network");
  ok(at("id stands in for hash").hash === blob.hash, "id stands in for hash");
  ok(at("a sha in capitals is the same sha").hash === blob.hash,
    "and a sha in capitals is the same sha, lowercased");
  ok(at("the version the release calls itself, read through wrapped base64") === "2.5.1",
    "base64 wrapped at sixty columns is still base64",
    "a strict decoder would refuse every real answer the blobs API gives");
  ok(at("with no entry there is no version") === "", "with no entry there is no version");
  ok(at("a version that is not shaped like a version is no version") === "",
    "and a version that is not shaped like one is refused",
    "a wrong version on an install prompt is worse than none");
  ok(at("the version this machine calls itself") === "2.4.0",
    "the local version comes from the builder's file");

  /* the archive */
  const snap = at("the whole tree in one download");
  ok(Array.isArray(snap) && snap.length === 3,
    "the archive unwraps to the repository's own paths", JSON.stringify(snap.map((e) => e.name)));
  ok(snap.some((e) => e.name === "backend/src/app.js") && !snap.some((e) => /AxiaSoft-AURION/.test(e.name)),
    "with GitHub's wrapper folder taken off");
  ok(!snap.some((e) => e.name.endsWith("/")), "and directory entries dropped");
  const hops = at("two hops, and the token stopped at the first");
  ok(hops.sent.length === 2 && hops.sent[0].host === "api.github.com"
     && hops.sent[1].host === "codeload.github.com",
    "the archive endpoint redirects to codeload", hops.sent.map((s) => s.host).join(" "));
  ok(hops.sent[0].auth === "bearer" && hops.sent[1].auth === "",
    "and the token stops at the first hop",
    "sending credentials on a redirect is how they leak");
  ok(hops.bytes.length === 0,
    "a snapshot fetched with nobody watching reports no progress",
    "the callback is the caller's, not the module's");
  ok(at("a redirect off github is refused").error === "bad_redirect"
     && at("and so is one that drops to plain http").error === "bad_redirect"
     && at("a host that merely ends in something like github.com").error === "bad_redirect",
    "a Location header is attacker-shaped input and is checked",
    "github.com.evil.test is not github.com");
  ok(at("a redirect loop stops after six hops").error === "too_many_redirects",
    "a redirect loop ends");
  ok(at("a ref that is not a ref is refused").error === "bad_ref"
     && at("and so is an empty one").error === "bad_ref",
    "and a ref that is not a ref never becomes a URL");
  ok(at("an answer that is not a zip").error === "bad_archive"
     && at("a zip with nothing inside a folder").error === "bad_archive",
    "an archive that cannot be read is refused rather than guessed at");
  ok(at("an archive that is not there").error === "github_not_found",
    "and a missing archive says so");
  const direct = at("a download straight from codeload");
  ok(direct.len === SNAPSHOT.length && direct.sha1 === crypto.createHash("sha1").update(SNAPSHOT).digest("hex"),
    "a chunked download reassembles into exactly the bytes that were sent",
    `${direct.len} bytes`);
  const progress = at("reporting its progress as the bytes arrive");
  ok(progress.bytes.length > 1 && progress.bytes[progress.bytes.length - 1] === direct.len,
    "progress is reported as the bytes arrive, and the last figure is the whole of it",
    "codeload sends the archive chunked with no Content-Length, so arrival is all there is to report");
  ok(progress.bytes.every((n, i) => i === 0 || n > progress.bytes[i - 1]),
    "and it only ever grows");
  ok(at("a url that is not a url").error === "Invalid URL",
    "a url that is not a url comes back in the URL parser's own words",
    "reproduced, not repaired: the URL is built before anything is checked, so what escapes is not one of this module's errors");

  /* the zip reader */
  const zip = at("the archive, entry by entry");
  ok(zip.length === 4 && zip.every((e) => /^[0-9a-f]{40}$/.test(e.sha1)),
    "every entry is read back, deflated and stored alike", String(zip.length));
  ok(at("a stored entry").length === 1 && at("a stored entry")[0].len === 6,
    "a stored entry is read as it lies");
  ok(at("an entry that compresses enormously")[0].len === 70000,
    "and a deflated one is inflated in full");
  ok(at("a compression method nobody uses").error === "bad_archive",
    "only the two methods GitHub emits are accepted",
    "anything else is refused rather than guessed at");
  ok(at("a central directory pointing at nothing").error === "bad_archive",
    "a central directory that points at nothing is refused");
  ok(at("an empty buffer").error === "bad_archive" && at("a truncated zip").error === "bad_archive",
    "and so is an empty or truncated one");
  ok(Array.isArray(at("a zip with no entries at all")) && at("a zip with no entries at all").length === 0,
    "a zip with no entries is empty, not broken");

  /* the cache stays small */
  const filled = at("the cache keeps the newest entries and no more");
  ok(filled.keys.length === 64,
    "the cache keeps sixty-four entries and no more", String(filled.keys.length));
  ok(filled.at.every((n) => n > 0) && Math.min(...filled.at) > T1,
    "and the ones it keeps are the newest",
    "a long-lived desk must not accumulate the tree of every release it was ever offered");
} catch (e) {
  fail("the assertions ran to the end", "threw at " + (e && e.message ? e.message : String(e)));
}

console.log("");
if (failures) {
  console.log("FAILURES:");
  for (const line of failLines.slice(0, 12)) console.log(line.slice(0, 900));
  console.log(`github-update parity: ${failures} failure(s).`);
  process.exit(1);
}
console.log(`github-update parity: the C# matches the JavaScript - ${script.length} steps, ${passes} assertions.`);
