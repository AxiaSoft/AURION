/* updater.js against Updater.cs.
 *
 * This is the module that actually replaces the product on a trading
 * machine: it writes the settings, keeps the state the desk reads,
 * downloads the build, backs up every file it overwrites, cancels by
 * putting them all back, purges the caches the old build hides in,
 * stamps the new one and relaunches.
 *
 * The seams are the clock, the platform, the two sockets of the OLD
 * private update server, the PowerShell that copies the experts into
 * MetaTrader, and the timer the automatic check arms. Nothing else.
 * In particular the GitHub channel is NOT mocked: both sides run the
 * real github-update.js / GithubUpdate.cs against that module's own
 * transport seam, so the apply loop here is driven by real archives,
 * real blob hashes and real rate-limit errors.
 *
 * What is compared is the decisions, the files on disk afterwards, and
 * what travelled. A port that forgot the backup, or wrote a file the
 * check was not allowed to read, or left "an update is available" set
 * after installing it, fails here.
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
  console.log("SKIP updater parity \u2014 no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}
const REPO = path.resolve(HERE, "..", "..");
const RUNNER = path.join(HERE, "_upd-runner.cjs");
const EXE = process.env.AURION_PARITY_EXE
  || path.join(REPO, "native", "AurionDesk.Parity", "bin", "Release", "net8.0", "AurionDesk.Parity");

/* realpath, because on Windows os.tmpdir() hands back the 8.3 short
   form and the modules resolve the long one - two names for the same
   directory that no string comparison can reconcile. */
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "aurion-upd-parity-")));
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

/* ---- fixtures ---------------------------------------------------- */

const B = (s) => Buffer.from(s, "utf8");
const b64 = (buf) => Buffer.from(buf).toString("base64");
const jsonB64 = (v) => b64(B(JSON.stringify(v)));
const gitSha = (buf) =>
  crypto.createHash("sha1").update("blob " + buf.length + "\0", "utf8").update(buf).digest("hex");

const FACTORY = B(JSON.stringify({ version: "2.4.0", name: "AURION" }, null, 2));
const CONFIG = B(JSON.stringify({ version: "2.4.0", backend: { port: 8080 } }, null, 2));
const CONFIG_SERVER = B(JSON.stringify({
  version: "2.4.0",
  update_server: { source: "server", url: "https://updates.example.test/" },
}, null, 2));

const LOCAL_APP = B("console.log('local');\n");
const REMOTE_APP = B("console.log('remote');\n");
const REMOTE_EA = B("// AURION expert, new version\n");
const REMOTE_PAGE = B("<h1>new page</h1>\n");
const REMOTE_FACTORY = B(JSON.stringify({ version: "2.5.1", name: "AURION" }, null, 2));

function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = B(e.name);
    const body = zlib.deflateRawSync(e.bytes);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(e.bytes.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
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

const SHIPPED = [
  ["backend/src/app.js", REMOTE_APP],
  ["apps/web/new-page.html", REMOTE_PAGE],
  ["engine/ea/AURION.mq5", REMOTE_EA],
  ["config/aurion.factory.json", REMOTE_FACTORY],
];

const SNAPSHOT = makeZip([
  ...SHIPPED.map(([p, bytes]) => ({ name: "AxiaSoft-AURION-abc1234/" + p, bytes })),
]);

const HEAD_COMMIT = {
  sha: "abc1234def5678901234567890abcdef12345678",
  commit: { committer: { date: "2026-03-05T11:30:00Z" } },
  html_url: "https://github.com/AxiaSoft/AURION/commit/abc1234",
};
const COMMIT_PAGE = [
  { sha: "abc1234def5678901234567890abcdef12345678", parents: [{ sha: "p1" }] },
  { sha: "p1", parents: [] },
];
const TREE = {
  truncated: false,
  tree: [
    ...SHIPPED.map(([p, bytes]) => ({ path: p, type: "blob", sha: gitSha(bytes), size: bytes.length })),
    /* things a release carries that an update must never write */
    { path: "data/users.json", type: "blob", sha: gitSha(B("{}")), size: 2 },
    { path: "config/aurion.json", type: "blob", sha: gitSha(B("{}")), size: 2 },
  ],
};

const H = (extra = {}) => Object.assign({
  "x-ratelimit-limit": "60",
  "x-ratelimit-remaining": "59",
  "x-ratelimit-reset": "1700003600",
}, extra);
const okReply = (value, headers = {}) => ({ status: 200, headers: H(headers), b64: jsonB64(value) });
const notFound = { status: 404, headers: H(), b64: jsonB64({ message: "Not Found" }) };
const blobReply = (bytes) => okReply({ content: Buffer.from(bytes).toString("base64"), encoding: "base64" });

/* a whole check: no release, the branch head, the day, the tree, the
   release's factory config */
const CHECK_REPLIES = [notFound, okReply(HEAD_COMMIT), okReply(COMMIT_PAGE), okReply(TREE), blobReply(REMOTE_FACTORY)];
const ARCHIVE_REPLIES = [{ status: 200, headers: {}, b64: b64(SNAPSHOT), chunk: 256 }];

/* a repair asks for every shipped file, not only the changed ones */
const REPAIR_REPLIES = [notFound, okReply(HEAD_COMMIT), okReply(COMMIT_PAGE), okReply(TREE),
  blobReply(REMOTE_FACTORY), ...SHIPPED.map(([, bytes]) => blobReply(bytes))];

const script = [];
const tags = [];
function push(step, tag) {
  script.push(step);
  tags.push(tag || step.op);
}

const T0 = 1700000000000;

/* ---- the installation this runs against ------------------------------ */
push({ op: "writeRootUpd", pre: true, path: "config/aurion.factory.json", b64: b64(FACTORY) });
push({ op: "writeRootUpd", pre: true, path: "config/aurion.json", b64: b64(CONFIG) });
push({ op: "writeRootUpd", pre: true, path: "backend/src/app.js", b64: b64(LOCAL_APP) });
push({ op: "writeRootUpd", pre: true, path: "engine/ea/AURION.mq5", b64: b64(B("// old expert\n")) });
push({ op: "writeRootUpd", pre: true, path: "engine/aurion/core.py", b64: b64(B("x = 1\n")) });
push({ op: "writeRootUpd", pre: true, path: "apps/web/js/app.js", b64: b64(B("app();\n")) });
push({ op: "clockUpd", ms: T0 });
push({ op: "platformUpd", windows: false });

/* ---- which channel, and what the panel is told ----------------------- */
push({ op: "sourceKind" }, "with nothing configured the channel is github");
push({ op: "sourceUrl" }, "and there is no server url to show");
push({ op: "settings" }, "the settings name the repository in the url field");
push({ op: "saveSettings", patch: { auto_check_enabled: true } }, "turning automatic installs on");
push({ op: "readFileUpd", path: "data/update-settings.json" }, "writes exactly four keys and a note");
push({ op: "saveSettings", patch: { update_server_url: "https://attacker.test", source_url: "x" } },
  "a url from the dashboard is refused");
push({ op: "saveSettings", patch: { github_token: "ghp_typed_in" } },
  "and so is a token");
push({ op: "readFileUpd", path: "data/update-settings.json" }, "neither reached the file");
push({ op: "saveSettings", patch: { auto_check_enabled: false } }, "turning them off again");

/* a token left behind by an older build */
push({ op: "writeRootUpd", path: "data/update-settings.json",
  b64: b64(B(JSON.stringify({ auto_check_enabled: true, github_token: "ghp_from_an_old_build" }, null, 2))) },
  "a settings file from an older build");
push({ op: "resetUpd" }, "and a process that has not purged yet");
push({ op: "settings" }, "the token never comes back out of a settings read");
push({ op: "readFileUpd", path: "data/update-settings.json" }, "and it is gone from the file");
push({ op: "purgeToken" }, "a second purge in the same process does nothing");

/* the server channel, for an operator who still runs one */
push({ op: "writeRootUpd", path: "config/aurion.json", b64: b64(CONFIG_SERVER) },
  "a config that names a private update server");
push({ op: "sourceKind" }, "selects the server channel");
push({ op: "sourceUrl" }, "and the url is read from the config, not the dashboard");
push({ op: "settings" }, "which the panel is shown");
push({
  op: "srvUpd",
  replies: [{ status: 200, headers: {}, b64: jsonB64({ ok: true, update_available: true, update: { id: "srv-1", version: "9.9.9", files: [{ id: "f1", filePath: "backend/src/app.js" }] } }) }],
});
push({ op: "checkUpd" }, "a check against the private server");
push({ op: "drainUpd" }, "posts the manifest to /api/updates/check");
push({
  op: "srvUpd",
  replies: [{ status: 200, headers: {}, b64: jsonB64({ ok: false, error: "no_build_for_you" }) }],
});
push({ op: "checkUpd" }, "a server that says no gives its own reason");
push({ op: "srvUpd", replies: [{ status: 200, headers: {}, b64: b64(B("<html>")) }] });
push({ op: "checkUpd" }, "a server answering html is not a server answering json");
push({ op: "srvUpd", replies: [{ fault: "ECONNREFUSED" }] });
push({ op: "checkUpd" }, "a server that is not there");
push({ op: "srvUpd", replies: [{ timeout: true }] });
push({ op: "checkUpd" }, "and one that never answers");
push({ op: "drainUpd" }, "drained after the server channel");
push({ op: "writeRootUpd", path: "config/aurion.json", b64: b64(CONFIG) }, "back to github");

/* ---- the local manifest ------------------------------------------------ */
push({ op: "manifest" }, "the manifest covers the four shipped directories");
push({ op: "readFileUpd", path: "data/local-manifest.json" }, "and is written to disk with its version");
push({ op: "writeRootUpd", path: "backend/src/notes.log", b64: b64(B("noise\n")) });
push({ op: "writeRootUpd", path: "backend/src/x.pyc", b64: b64(B("\0\0")) });
push({ op: "writeRootUpd", path: "backend/src/.secret", b64: b64(B("hidden\n")) });
push({ op: "writeRootUpd", path: "backend/src/node_modules/dep/index.js", b64: b64(B("dep\n")) });
push({ op: "manifest" }, "logs, bytecode, dotfiles and dependencies are left out");
push({ op: "fileHash", path: "backend/src/app.js" }, "a file hashes to its sha256");
push({ op: "fileHash", path: "backend/src" }, "a directory does not");
push({ op: "fileHash", path: "backend/src/nothing.js" }, "and neither does a file that is not there");

/* ---- checking ----------------------------------------------------------- */
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "checkUpd" }, "a check that finds an update");
push({ op: "stateUpd" }, "and writes it where the desk reads it");
push({ op: "readFileUpd", path: "data/update-state.json" }, "as a file, for the next process");
push({ op: "settings" }, "the settings carry the last check and its answer");
push({ op: "drainUpd" }, "drained after the check");

push({ op: "netUpd", replies: [{ status: 403, headers: H({ "x-ratelimit-remaining": "0" }), b64: jsonB64({ message: "rate limited" }) }] });
push({ op: "checkUpd" }, "a check that runs into the rate limit");
push({ op: "dropGhCache" }, "a restarted backend");
push({ op: "clockUpd", ms: 1700003601000 }, "and the hour rolls over");

/* ---- installing --------------------------------------------------------- */
push({ op: "netUpd", replies: [...CHECK_REPLIES, ...ARCHIVE_REPLIES] });
push({ op: "checkUpd" }, "the check before the install");
push({ op: "progressUpd" }, "nothing is running yet");
push({ op: "applyUpd", id: "abc1234def56", opts: {} }, "the install");
push({ op: "progressUpd" }, "which ends saying it is restarting");
push({ op: "drainUpd" }, "it relaunched the product exactly once");
push({ op: "sha256Upd", path: "backend/src/app.js" }, "the changed file really changed");
push({ op: "readFileUpd", path: "apps/web/new-page.html" }, "the new file really arrived");
push({ op: "readFileUpd", path: "data/users.json" }, "and the machine's own state was not touched");
push({ op: "readFileUpd", path: "config/aurion.json" }, "the live config keeps its settings and gains the version");
push({ op: "stateUpd" }, "the state no longer claims an update is waiting");
push({ op: "readFileUpd", path: "data/last-update.json" }, "and what was installed is recorded");
push({ op: "stampUpd" }, "the build stamp came from the release, not from a local count");
push({ op: "lsUpd", path: "data/update_backups" }, "every overwritten file was backed up first");

/* a second install of the same thing has nothing to do */
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "checkUpd" }, "a check straight afterwards");
push({ op: "applyUpd", id: "abc1234def56", opts: {} }, "installing what is already installed");

/* A state file that names the machine's own state. It cannot come from a
   check - github-update refuses to list those paths - but the state file
   is a plain file on disk, and it is the only thing standing between a
   file list and a write loop. */
push({ op: "writeRootUpd", path: "data/users.json", b64: b64(B("{\"owner\":\"real\"}")) });
push({ op: "writeRootUpd", path: "data/update-state.json", b64: b64(B(JSON.stringify({
  last_check: "2026-03-05T12:00:00.000Z",
  update_available: true,
  source: "github",
  latest: {
    id: "forged1",
    version: "9.9.9",
    ref: "abc1234def5678901234567890abcdef12345678",
    published: true,
    files: [
      { id: "a", filePath: "data/users.json", hash: gitSha(B("owned")) },
      { id: "b", filePath: "config/aurion.json", hash: gitSha(B("owned")) },
      { id: "c", filePath: "config/news_calendar.json", hash: gitSha(B("owned")) },
      { id: "d", filePath: "installer/window/App.xaml", hash: gitSha(B("owned")) },
    ],
  },
}, null, 2))) }, "a state file naming the files an update may never write");
push({ op: "netUpd", replies: [] });
push({ op: "drainUpd" }, "drained before the forged list");
push({ op: "applyUpd", id: "forged1", opts: {} }, "installing a forged file list");
push({ op: "readFileUpd", path: "data/users.json" }, "the users file is untouched");
push({ op: "drainUpd" }, "and not one request left the machine");

/* ---- the experts, and the Windows-only half of the job ------------------- */
push({ op: "platformUpd", windows: true }, "on windows");
push({ op: "writeRootUpd", path: "scripts/copy-ea.ps1", b64: b64(B("# copies the experts\n")) });
push({ op: "writeRootUpd", path: "backend/src/app.js", b64: b64(LOCAL_APP) }, "an installation a version behind");
push({ op: "writeRootUpd", path: "engine/ea/AURION.mq5", b64: b64(B("// old expert\n")) });
push({ op: "writeRootUpd", path: "config/aurion.factory.json", b64: b64(FACTORY) });
push({ op: "netUpd", replies: [...CHECK_REPLIES, ...ARCHIVE_REPLIES] });
push({ op: "checkUpd" }, "the check before the windows install");
push({ op: "applyUpd", id: "abc1234def56", opts: { restart: false } },
  "an install that was asked not to restart");
push({ op: "drainUpd" }, "copies the experts next to MetaTrader and does NOT relaunch");
push({ op: "progressUpd" }, "and says it is done rather than restarting");
push({ op: "webviewProfile" }, "the shell's browser profile is a windows-only path");
push({ op: "platformUpd", windows: false }, "and back to linux");
push({ op: "webviewProfile" }, "where there is no such profile");

/* ---- cancelling ---------------------------------------------------------- */
push({ op: "writeRootUpd", path: "backend/src/app.js", b64: b64(LOCAL_APP) }, "behind again");
push({ op: "writeRootUpd", path: "engine/ea/AURION.mq5", b64: b64(B("// old expert\n")) });
push({ op: "rmRootUpd", path: "apps/web/new-page.html" });
push({ op: "writeRootUpd", path: "config/aurion.factory.json", b64: b64(FACTORY) });
push({ op: "cancelUpd" }, "cancelling when nothing is running");
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "checkUpd" }, "the check before the cancelled install");
/* no archive reply, so every file is fetched one at a time - and the
   cancel lands after the second of them */
push({
  op: "netUpd",
  replies: [
    { fault: "ECONNREFUSED" },
    blobReply(REMOTE_APP),
    blobReply(REMOTE_PAGE),
    blobReply(REMOTE_EA),
    blobReply(REMOTE_FACTORY),
  ],
  cancelAfter: 3,
});
push({ op: "applyUpd", id: "abc1234def56", opts: {} }, "an install stopped part way");
push({ op: "progressUpd" }, "says it was cancelled");
push({ op: "sha256Upd", path: "backend/src/app.js" }, "and the file it had already written was put back");
push({ op: "readFileUpd", path: "apps/web/new-page.html" }, "while the file it had created was removed");
push({ op: "drainUpd" }, "and nothing was relaunched");

/* ---- an install that fails part way --------------------------------------- */
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "checkUpd" }, "the check before the failing install");
push({
  op: "netUpd",
  replies: [
    { fault: "ECONNREFUSED" },
    blobReply(REMOTE_APP),
    { status: 403, headers: H({ "x-ratelimit-remaining": "0" }), b64: jsonB64({ message: "rate limited" }) },
  ],
});
push({ op: "applyUpd", id: "abc1234def56", opts: {} }, "an install that runs out of budget part way");
push({ op: "progressUpd" }, "says how far it got");
push({ op: "dropGhCache" });
push({ op: "clockUpd", ms: 1700007300000 });

/* ---- the repair install ----------------------------------------------------- */
push({ op: "writeRootUpd", path: "backend/src/app.js", b64: b64(REMOTE_APP) },
  "an installation whose files all match");
push({ op: "writeRootUpd", path: "engine/ea/AURION.mq5", b64: b64(REMOTE_EA) });
push({ op: "writeRootUpd", path: "apps/web/new-page.html", b64: b64(REMOTE_PAGE) });
push({ op: "writeRootUpd", path: "config/aurion.factory.json", b64: b64(REMOTE_FACTORY) });
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "checkUpd" }, "a check that finds nothing to do");
push({ op: "netUpd", replies: [...CHECK_REPLIES, ...ARCHIVE_REPLIES, ...SHIPPED.map(([, bytes]) => blobReply(bytes))] });
push({ op: "repairUpd", opts: { restart: false } }, "the repair install writes every shipped file anyway");
push({ op: "stateUpd" }, "and leaves the state saying this machine is current");
push({ op: "netUpd", replies: [{ fault: "ENOTFOUND" }] });
push({ op: "repairUpd", opts: { restart: false } }, "a repair that cannot reach github");
push({ op: "stateUpd" }, "puts the previous answer back");
push({ op: "writeRootUpd", path: "config/aurion.json", b64: b64(CONFIG_SERVER) });
push({ op: "repairUpd", opts: {} }, "and a repair on the server channel is refused outright");
push({ op: "writeRootUpd", path: "config/aurion.json", b64: b64(CONFIG) });
push({ op: "drainUpd" }, "drained after the repairs");

/* ---- the caches the old build hides in --------------------------------------- */
push({ op: "writeRootUpd", path: "engine/aurion/__pycache__/core.cpython-312.pyc", b64: b64(B("\0bytecode")) });
push({ op: "writeRootUpd", path: "engine/aurion/stray.pyc", b64: b64(B("\0")) });
push({ op: "writeRootUpd", path: "engine/aurion/stray.pyo", b64: b64(B("\0")) });
push({ op: "writeRootUpd", path: "engine/venv/lib/x/__pycache__/keep.pyc", b64: b64(B("\0")) });
push({ op: "writeRootUpd", path: "engine/.git/objects/keep.pyc", b64: b64(B("\0")) });
push({ op: "writeRootUpd", path: "engine/aurion/core.py", b64: b64(B("x = 2\n")) });
push({ op: "purgeBytecodeUpd" }, "the bytecode goes");
push({ op: "lsUpd", path: "engine" }, "the source and the virtualenv stay");
push({ op: "writeRootUpd", path: "data/cache/thing.bin", b64: b64(B("x")) });
push({ op: "writeRootUpd", path: "data/tmp/thing.bin", b64: b64(B("x")) });
push({ op: "writeRootUpd", path: "data/update_tmp/half.zip", b64: b64(B("x")) });
push({ op: "writeRootUpd", path: "data/license/key.txt", b64: b64(B("licence")) });
push({ op: "writeRootUpd", path: "engine/aurion/__pycache__/again.pyc", b64: b64(B("\0")) });
push({ op: "purgeCachesUpd" }, "and so does every other cache");
push({ op: "readFileUpd", path: "data/license/key.txt" }, "the licence is not a cache");
push({ op: "lsUpd", path: "data/update_backups" }, "and neither is the way back from a bad install");

/* ---- what the desk reads ------------------------------------------------------ */
push({ op: "writeRootUpd", path: "data/update-state.json", b64: b64(B(JSON.stringify({
  last_check: "2026-03-05T12:00:00.000Z",
  update_available: true,
  latest: { id: "x1", version: "2.6.0", files: [] },
}, null, 2))) }, "a state file from a build that had no version_changed");
push({ op: "stateUpd" }, "cannot make that statement, so it says false");
push({ op: "writeRootUpd", path: "data/update-state.json", b64: b64(B(JSON.stringify({
  last_check: "2026-03-05T12:00:00.000Z",
  update_available: true,
  latest: { id: "x1", version: "2.6.0", published: true, version_changed: true, files: [] },
}, null, 2))) }, "a published target");
push({ op: "stateUpd" }, "is not marked unpublished");

/* ---- the cadence ---------------------------------------------------------------- */
push({ op: "nextDelay", last: 0, now: T0 }, "a machine that has never checked");
push({ op: "nextDelay", last: T0 - 1000, now: T0 }, "one that checked a second ago");
push({ op: "nextDelay", last: T0 - 29 * 60 * 1000, now: T0 }, "one that checked twenty-nine minutes ago");
push({ op: "nextDelay", last: T0 - 31 * 60 * 1000, now: T0 }, "one that checked half an hour ago");
push({ op: "nextDelay", last: T0 - 40 * 24 * 3600 * 1000, now: T0 }, "and one that was switched off for a month");
push({ op: "nextDelay", last: T0 + 60 * 60 * 1000, now: T0 }, "a last check in the future");
push({ op: "nextDelay", last: null, now: T0 }, "an unparseable last check");
push({ op: "startAuto" }, "the checker arms itself");
push({ op: "drainUpd" }, "with a delay taken from the last check on disk");
push({ op: "stopAuto" }, "and can be stopped");

/* ---- the automatic install ------------------------------------------------------- */
push({ op: "saveSettings", patch: { auto_check_enabled: false } }, "with automatic installs off");
push({ op: "maybeAuto", res: { ok: true, update_available: true, latest: { id: "x1" } } },
  "an available update is announced and not installed");
push({ op: "saveSettings", patch: { auto_check_enabled: true } }, "with them on");
push({ op: "maybeAuto", res: { ok: true, update_available: false } }, "nothing to do is nothing to do");
push({ op: "maybeAuto", res: { ok: false, error: "network_error" } }, "and a failed check installs nothing");
push({ op: "maybeAuto", res: { ok: true, update_available: true, latest: {} } }, "a target with no id is no target");
push({ op: "guardUpd", verdict: { ok: false, why: "positions_open" } }, "a guard that says now is not the time");
push({ op: "maybeAuto", res: { ok: true, update_available: true, latest: { id: "x1" } } },
  "declines, and says why");
push({ op: "guardUpd", verdict: "throws" }, "a guard that throws");
push({ op: "maybeAuto", res: { ok: true, update_available: true, latest: { id: "x1" } } },
  "is a refusal, not a crash");
push({ op: "guardUpd", verdict: { ok: true } }, "a guard that agrees");
push({ op: "netUpd", replies: CHECK_REPLIES });
push({ op: "maybeAuto", res: { ok: true, update_available: true, latest: { id: "not-the-target" } } },
  "but the target has to be the one the check found");
push({ op: "guardUpd", verdict: "none" });
push({ op: "drainUpd" }, "drained at the end of the automatic section");

/* ---- the pieces, on their own ------------------------------------------------------ */
push({
  op: "takeFromSnapshotUpd",
  entries: [{ name: "backend/src/app.js", b64: b64(REMOTE_APP) }],
  file: { filePath: "backend/src/app.js", hash: gitSha(REMOTE_APP) },
}, "a file taken out of the archive");
push({
  op: "takeFromSnapshotUpd",
  entries: [{ name: "backend/src/app.js", b64: b64(REMOTE_APP) }],
  file: { filePath: "backend/src/app.js", hash: gitSha(LOCAL_APP) },
}, "one whose bytes are not the bytes the tree listed");
push({
  op: "takeFromSnapshotUpd",
  entries: [{ name: "backend/src/app.js", b64: b64(REMOTE_APP) }],
  file: { filePath: "backend/src/missing.js", hash: gitSha(REMOTE_APP) },
}, "one that is not in the archive at all");
push({
  op: "takeFromSnapshotUpd",
  entries: [{ name: "backend/src/app.js", b64: b64(REMOTE_APP) }],
  file: { filePath: "backend/src/app.js", hash: "not-a-sha" },
}, "and one asked for by something that is not a sha");
push({ op: "writeRootUpd", path: "data/undo/backend/src/app.js", b64: b64(LOCAL_APP) });
push({ op: "writeRootUpd", path: "backend/src/app.js", b64: b64(REMOTE_APP) });
push({ op: "writeRootUpd", path: "backend/src/invented.js", b64: b64(B("invented\n")) });
push({ op: "restoreUpd", backupDir: "data/undo", applied: ["backend/src/app.js", "backend/src/invented.js"] },
  "a restore puts back what was overwritten and deletes what was created");
push({ op: "sha256Upd", path: "backend/src/app.js" }, "the overwritten one is the old one again");
push({ op: "readFileUpd", path: "backend/src/invented.js" }, "and the created one is gone");

/* ---- running both sides -------------------------------------------------- */

function envFor(root) {
  return {
    ...process.env,
    AURION_ROOT: root,
    AURION_DATA_DIR: path.join(root, "data"),
    AURION_CONFIG_DIR: path.join(root, "config"),
    AURION_PARITY_REPO: REPO,
    AURION_GITHUB_TOKEN: "",
    LOCALAPPDATA: path.join(root, "localappdata"),
    NODE_PATH: path.join(REPO, "backend", "node_modules"),
  };
}

function runJs() {
  const out = execFileSync(process.execPath, [RUNNER], {
    cwd: jsRoot,
    env: envFor(jsRoot),
    input: JSON.stringify({ root: jsRoot, updScript: script }),
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(out.toString("utf8"));
}

function runCs() {
  const res = spawnSync(EXE, [], {
    cwd: csRoot,
    env: envFor(csRoot),
    input: JSON.stringify({ root: csRoot, updScript: script }),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error("FAIL the C# side exited " + res.status);
    console.error(String(res.stderr || "").slice(-2000));
    process.exit(1);
  }
  return JSON.parse(res.stdout.toString("utf8"));
}

const js = runJs().updScript;
if (process.env.AURION_DUMP) {
  for (let i = 0; i < tags.length; i++) {
    console.error(i + " " + tags[i] + " => " + JSON.stringify(js[i]).slice(0, 320));
  }
}
const cs = runCs().updScript;

/* ---- judging ---------------------------------------------------------- */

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
  console.log("updater parity: " + (failures + 1) + " failure(s).");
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
  /* the channel */
  ok(at("with nothing configured the channel is github") === "github",
    "an installation with nothing configured updates from GitHub",
    "the old private update server needed a second service alive for any fix to reach anyone");
  const s0 = at("the settings name the repository in the url field");
  ok(s0.source_kind === "github" && /^github\.com\//.test(s0.update_server_url) && s0.source_defined === true,
    "and the panel is shown the repository it will actually ask",
    "an empty url field read as 'updates are not configured' when they are");
  ok(s0.github.branch_locked === true && s0.github.branch === "main",
    "with the branch stated as locked");
  ok(s0.github_token === undefined, "a settings read never carries a token");

  const written = JSON.parse(at("writes exactly four keys and a note"));
  ok(Object.keys(written).length === 4 && written.auto_check_enabled === true
     && "last_check" in written && "last_check_result" in written && "_note" in written,
    "a save writes the switch, the last check and nothing else",
    Object.keys(written).join(","));
  ok(written.auto_check_interval_hours === undefined,
    "the old 'check every N hours' is dropped rather than migrated",
    "an interval is not a decision anybody has the information to make");
  const refused = at("a url from the dashboard is refused");
  ok(!/attacker/.test(JSON.stringify(refused)),
    "a url typed into the dashboard cannot move where updates come from",
    "the source is defined in config/aurion.json and nowhere else");
  ok(!/ghp_typed_in/.test(at("neither reached the file")),
    "and a token passed to the route is dropped rather than stored");

  ok(!/ghp_from_an_old_build/.test(JSON.stringify(at("the token never comes back out of a settings read"))),
    "a token left by an older build is not handed back out");
  ok(!/ghp_from_an_old_build/.test(at("and it is gone from the file")),
    "it is deleted from the file the first time the updater runs",
    "a secret in a file the product can no longer manage is worse than one that is merely unnecessary");
  ok(at("a second purge in the same process does nothing") === false,
    "and the purge costs one file read per process");

  /* the server channel */
  ok(at("selects the server channel") === "server",
    "an operator can still point an installation at a private update server");
  ok(at("and the url is read from the config, not the dashboard") === "https://updates.example.test/",
    "whose url is authoritative");
  const srvCheck = at("a check against the private server");
  ok(srvCheck.ok === true && srvCheck.update_available === true && srvCheck.latest.id === "srv-1",
    "and a check against it works");
  const srvSent = at("posts the manifest to /api/updates/check").srvSent;
  ok(srvSent.length === 1 && srvSent[0].method === "POST"
     && srvSent[0].path === "/api/updates/check"
     && srvSent[0].contentType === "application/json",
    "by posting the local manifest as json", JSON.stringify(srvSent[0] && srvSent[0].path));
  ok(Number(srvSent[0].contentLength) > 0 && JSON.parse(srvSent[0].body).current_version === "2.4.0",
    "with a content length and the version it currently runs");
  ok(at("a server that says no gives its own reason").error === "no_build_for_you",
    "a server that refuses gives its own reason");
  ok(at("a server answering html is not a server answering json").error === "invalid_json",
    "html is not json");
  ok(at("a server that is not there").error === "ECONNREFUSED",
    "a server that is not there keeps its cause", at("a server that is not there").error);
  ok(at("and one that never answers").error === "timeout",
    "and one that never answers says timeout",
    "unlike the github transport, this one hands the cause straight to the caller");

  /* the manifest */
  const man = at("the manifest covers the four shipped directories");
  ok(man.files.includes("backend/src/app.js") && man.files.includes("engine/ea/AURION.mq5")
     && man.files.includes("apps/web/js/app.js") && man.files.includes("engine/aurion/core.py"),
    "the manifest covers the backend, the engine, the web app and the experts",
    "the experts were left out, so an update could change the protocol while the .mq5 stayed behind");
  ok(man.version === "2.4.0", "and states the version this machine runs");
  const man2 = at("logs, bytecode, dotfiles and dependencies are left out");
  ok(!man2.files.some((f) => /\.log$|\.pyc$|\.secret$|node_modules/.test(f)),
    "logs, bytecode, dotfiles and dependencies are not part of an installation",
    man2.files.filter((f) => /log|pyc|secret|node_modules/.test(f)).join(","));
  ok(at("a file hashes to its sha256").length === 64, "a file hashes to a sha256");
  ok(at("a directory does not") === null && at("and neither does a file that is not there") === null,
    "a directory and a missing file have no hash");

  /* checking */
  const chk = at("a check that finds an update");
  ok(chk.ok === true && chk.update_available === true && chk.version_changed === true
     && chk.local_version === "2.4.0",
    "a check reports the offer and the version change separately",
    "the support clock reads only the second, so a merged fix cannot schedule a desk to stop");
  ok(chk.unpublished === true && chk.channel === "branch",
    "a branch build is marked as having no release notes");
  const stored = JSON.parse(at("as a file, for the next process"));
  ok(stored.latest && Array.isArray(stored.latest.files) && stored.latest.files.length > 0,
    "and the target is written to disk with its file list");
  ok(at("the settings carry the last check and its answer").last_check === chk.last_check,
    "the settings carry the time of the last check");
  const limited = at("a check that runs into the rate limit");
  ok(limited.ok === false && limited.error === "github_rate_limited" && typeof limited.reset_at === "string",
    "a rate limit says when it stops being true", JSON.stringify(limited.reset_at));
  ok(limited.last_known && limited.last_known.last_check,
    "and carries the last answer that did work",
    "so the panel still shows what this desk is running instead of going blank");

  /* installing */
  const applied = at("the install");
  ok(applied.ok === true && applied.restarting === true,
    "an install ends by relaunching the product",
    "an update that does not take effect is not an update");
  ok(at("it relaunched the product exactly once").relaunches === 1,
    "exactly once");
  const names = applied.applied.slice().sort();
  ok(!names.includes("data/users.json") && !names.includes("config/aurion.json"),
    "and it never writes the machine's own state", names.join(" "));
  ok(at("and the machine's own state was not touched") === null,
    "data/ is left alone even when the release carries it",
    "a file copy over data/ takes the users, the jwt secret and the licence with it");
  ok(names.includes("backend/src/app.js") && names.includes("apps/web/new-page.html"),
    "a changed file and a new one are both written");
  ok(at("the new file really arrived") === REMOTE_PAGE.toString("utf8"),
    "with the bytes the release carried");
  const liveCfg = JSON.parse(at("the live config keeps its settings and gains the version"));
  ok(liveCfg.backend.port === 8080 && liveCfg.version === applied.version,
    "the live config keeps the operator's settings and takes the new version number");
  const after = at("the state no longer claims an update is waiting");
  ok(after.update_available === false && after.latest === null && after.installed_version === applied.version,
    "and the stored answer stops saying an update is waiting",
    "left alone it would hold the end-of-support lock closed over an update that had just been installed");
  const record = JSON.parse(at("and what was installed is recorded"));
  ok(record.update_id === "abc1234def56" && record.files.length === applied.applied.length,
    "what was installed is recorded, file by file");
  const stamp = at("the build stamp came from the release, not from a local count");
  ok(stamp && stamp.date === "2026-03-05",
    "the build stamp is taken from the release that was written", JSON.stringify(stamp));
  const backups = at("every overwritten file was backed up first");
  ok(backups.some((f) => /backend\/src\/app\.js$/.test(f)),
    "every file that was overwritten was copied away first", backups.join(" "));
  ok(!backups.some((f) => /new-page\.html$/.test(f)),
    "and a file that did not exist has no backup, because there was nothing to keep");
  const again = at("installing what is already installed");
  ok(again.ok === false && again.error === "update_not_found",
    "the update that was just installed can no longer be installed again",
    "the state stopped offering it, and the re-check agrees there is nothing to do");

  const forged = at("installing a forged file list");
  ok(forged.ok === true && forged.already_current === true,
    "a file list naming data/, the live config or the installer is emptied before anything is written",
    JSON.stringify(forged));
  ok(at("the users file is untouched") === "{\"owner\":\"real\"}",
    "so the users, the jwt secret and the licence stay where they are");
  ok(at("and not one request left the machine").sent.length === 0,
    "and nothing was even downloaded",
    "the filter runs before the fetch, so a forged list costs nothing to refuse");

  /* windows */
  const winDrain = at("copies the experts next to MetaTrader and does NOT relaunch");
  ok(winDrain.eaCopies.length === 1 && winDrain.eaCopies[0] === "copy-ea.ps1",
    "an update that touches the experts pushes them next to MetaTrader",
    "compiling them is a human action, so doing the half that is possible is what makes the warning actionable");
  ok(winDrain.relaunches === 0,
    "a caller that asks for no restart gets no restart");
  ok(at("and says it is done rather than restarting").phase === "done",
    "and is told which of the two happened",
    "the desk shows one of two different endings on the strength of it");
  ok(at("the shell's browser profile is a windows-only path") === "<profile>"
     && at("where there is no such profile") === "",
    "the WebView2 profile exists only on Windows");

  /* cancelling */
  ok(at("cancelling when nothing is running").error === "nothing_running",
    "cancelling nothing says so");
  const cancelled = at("an install stopped part way");
  ok(cancelled.ok === false && cancelled.cancelled === true && cancelled.applied_count > 0,
    "a cancel stops an install that had already written something",
    JSON.stringify({ applied: cancelled.applied_count, restored: cancelled.restored }));
  ok(cancelled.reverted === true && cancelled.restored === cancelled.applied_count,
    "and puts every one of those files back",
    "stopping returns the machine to the state it was in before the button was pressed");
  ok(at("and the file it had already written was put back")
     === crypto.createHash("sha256").update(LOCAL_APP).digest("hex"),
    "the overwritten file really is the old one again");
  ok(at("while the file it had created was removed") === null,
    "and a file this run created is deleted rather than left behind");
  ok(at("and nothing was relaunched").relaunches === 0,
    "a cancelled install does not restart the product");
  ok(at("says it was cancelled").phase === "cancelled" && at("says it was cancelled").active === false,
    "and the progress says so");

  /* failing */
  const failed = at("an install that runs out of budget part way");
  ok(failed.ok === false && failed.error === "github_rate_limited"
     && failed.applied_count === 1 && failed.remaining > 0,
    "an install that stops part way says how far it got",
    "the machine is in a mixed state and the user is entitled to know");
  ok(typeof failed.reset_at === "string" && failed.reset_at.length > 0,
    "and when they may try again", failed.reset_at);
  ok(at("says how far it got").phase === "failed", "the progress says it failed");

  /* repair */
  const nothing = at("a check that finds nothing to do");
  ok(nothing.ok === true && nothing.update_available === false,
    "a machine whose files all match is told there is nothing to do");
  const repaired = at("the repair install writes every shipped file anyway");
  ok(repaired.ok === true && repaired.repaired === true && repaired.applied.length === 4,
    "the repair install writes every shipped file, matching or not",
    "a desk whose hashes look right and behaves wrong has something the hash cannot see");
  ok(at("and leaves the state saying this machine is current").update_available === false,
    "and leaves the state saying this machine is current");
  const badRepair = at("a repair that cannot reach github");
  ok(badRepair.ok === false && /ENOTFOUND|network_error/.test(badRepair.error),
    "a repair that cannot reach GitHub fails cleanly", badRepair.error);
  ok(at("puts the previous answer back").update_available === false,
    "and puts the previous answer back",
    "writing the complete file list there makes every shipped file look like a pending update");
  ok(at("and a repair on the server channel is refused outright").error === "repair_needs_github",
    "a repair is a GitHub-only operation");

  /* caches */
  const bytecode = at("the bytecode goes");
  ok(bytecode.some((p) => /__pycache__/.test(p)) && bytecode.some((p) => /stray\.pyc$/.test(p))
     && bytecode.some((p) => /stray\.pyo$/.test(p)),
    "every compiled module goes, every time",
    "a .pyc from a build months older can still be judged current, and the engine goes on executing September");
  const kept = at("the source and the virtualenv stay");
  ok(kept.includes("aurion/core.py") && kept.some((p) => /venv\//.test(p)),
    "while the source and the virtualenv are left alone",
    "virtualenvs and model stores are not ours to rake through");
  const caches = at("and so does every other cache");
  ok(caches.some((p) => /data\/cache$/.test(p)) && caches.some((p) => /data\/tmp$/.test(p))
     && caches.some((p) => /update_tmp$/.test(p)),
    "the scratch directories and the half-downloaded archives go too",
    "asked for in these words: every cache of the old version must be completely cleared");
  ok(at("the licence is not a cache") === "licence",
    "the licence is not a cache and is not deleted");
  ok(Array.isArray(at("and neither is the way back from a bad install")),
    "and neither are the backups");

  /* what the desk reads */
  const old = at("cannot make that statement, so it says false");
  ok(old.latest.version_changed === false && old.unpublished === true,
    "a state file older than version_changed cannot make that statement",
    "silence is not a new version: the clock stays off until a check writes a file that can answer");
  ok(at("is not marked unpublished").unpublished === undefined,
    "and a published target is not marked as having no notes");

  /* the cadence */
  ok(at("a machine that has never checked") === 20000,
    "a machine that has never checked goes twenty seconds after startup",
    "not instantly: the engine is still starting and the trader is waiting for the desk, not for this");
  ok(at("one that checked a second ago") === 30 * 60 * 1000 - 1000,
    "the window is half an hour from the last check");
  ok(at("one that checked twenty-nine minutes ago") === 60 * 1000,
    "measured from the last check, which is on disk and survives a restart",
    "a desk restarted six times in an hour still checks about twice");
  ok(at("one that checked half an hour ago") === 20000
     && at("and one that was switched off for a month") === 20000,
    "an elapsed window still waits the twenty seconds");
  ok(at("a last check in the future") === 90 * 60 * 1000,
    "a last check in the future is believed rather than clamped",
    String(at("a last check in the future")));
  ok(at("an unparseable last check") === 20000,
    "and an unparseable one counts as never");
  ok(at("the checker arms itself") === true, "the checker arms itself");
  ok(at("with a delay taken from the last check on disk").timers.length === 1,
    "with exactly one timer");
  ok(at("and can be stopped") === false, "and can be stopped");

  /* the automatic install */
  ok(at("an available update is announced and not installed").skipped === "notify_only",
    "with the switch off an update is announced and not installed",
    "off is not 'do nothing', off is 'tell me'");
  ok(at("nothing to do is nothing to do").skipped === "nothing_to_do"
     && at("and a failed check installs nothing").skipped === "nothing_to_do",
    "nothing to install is nothing to install");
  ok(at("a target with no id is no target").skipped === "no_target", "and a target needs an id");
  ok(at("declines, and says why").skipped === "positions_open",
    "a guard that says now is not the time is obeyed, and its reason is kept",
    "there is another check along in half an hour; nothing is lost by declining this one");
  ok(at("is a refusal, not a crash").skipped === "guard_refused",
    "a guard that throws is a refusal");
  ok(at("but the target has to be the one the check found").error === "update_not_found",
    "and an install still has to name the target the check agreed on");

  /* the pieces */
  const fromZip = at("a file taken out of the archive");
  ok(fromZip && fromZip.hash === gitSha(REMOTE_APP),
    "a file comes out of the archive with the hash the tree listed");
  ok(at("one whose bytes are not the bytes the tree listed") === null
     && at("one that is not in the archive at all") === null
     && at("and one asked for by something that is not a sha") === null,
    "and anything the archive cannot answer for falls through to a real request",
    "the archive is a transport, never an authority");
  const restored = at("a restore puts back what was overwritten and deletes what was created");
  ok(restored.length === 2, "a restore reports every file it handled");
  ok(at("the overwritten one is the old one again")
     === crypto.createHash("sha256").update(LOCAL_APP).digest("hex"),
    "what was overwritten is put back");
  ok(at("and the created one is gone") === null, "and what was created is removed");
} catch (e) {
  fail("the assertions ran to the end", "threw at " + (e && e.message ? e.message : String(e)));
}

console.log("");
if (failures) {
  console.log("FAILURES:");
  for (const line of failLines.slice(0, 12)) console.log(line.slice(0, 900));
  console.log(`updater parity: ${failures} failure(s).`);
  process.exit(1);
}
console.log(`updater parity: the C# matches the JavaScript - ${script.length} steps, ${passes} assertions.`);
