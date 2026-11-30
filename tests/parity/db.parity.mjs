/* The database gateway - the half of it that can be ported today.
 *
 * Every read in the desk spawns a Python interpreter to run
 * access_db.py. Replacing that with a direct SQLite connection is
 * Stage 2 and a REPLACEMENT, not a port. What is checked here is
 * everything around the spawn, which is where the faults live and
 * which has to keep speaking the same language to access_db.py while
 * the two implementations coexist.
 *
 * Nothing is mocked. Both sides really spawn _fake-python.mjs, really
 * put arguments on its command line, really write to its stdin, and
 * really read what comes back - and it reports what it was given, so
 * the two accounts can be compared. The contract being checked is
 * precisely that: these arguments in this order, sql and parameters on
 * STDIN and never in argv, the database URL in the environment under
 * this name.
 *
 * Why stdin and not argv is not a style preference. Parameters here
 * include password hashes and session tokens, and anything in argv is
 * readable in the process list by any user on the machine. A port that
 * moved them to the command line would pass every functional test ever
 * written and leak credentials on a shared machine.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("db");
requireDotnet("db");

/* fileURLToPath, not url.pathname: on Windows that gives
   "/D:/a/..." and node cannot require it. */
const here = path.dirname(fileURLToPath(import.meta.url));
const standIn = path.join(here, "_fake-access-db.cjs");

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);
const idx = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

push({ op: "launcher", tag: "which interpreter" });
push({ op: "label", tag: "the label" });

/* ---- the database URL, read from the config ---- */

push({ op: "urlFromConfig", tag: "no config" });
for (const [cfg, tag] of [
  [{ database: { url: "postgres://host/db" } }, "a url"],
  [{ database: { url: "  postgres://host/db  " } }, "a padded url"],
  [{ database: { url: "" } }, "an empty url"],
  [{ database: {} }, "no url key"],
  [{ database: null }, "a null database"],
  [{ database: "a string" }, "a string database"],
  [{ database: { url: 42 } }, "a numeric url"],
  [{ database: { url: null } }, "a null url"],
  [{ database: { url: "postgres://u:p@host/db?x=1&y=2" } }, "a url with credentials"],
  [{}, "an empty config"],
]) {
  push({ op: "writeConfig", text: JSON.stringify(cfg, null, 2) });
  push({ op: "urlFromConfig", tag: "url from " + tag });
}
push({ op: "writeConfig", text: "{ not json" });
push({ op: "urlFromConfig", tag: "url from broken json" });
push({ op: "writeConfigHuge", tag: "write an oversized config" });
push({ op: "urlFromConfig", tag: "url from an oversized config" });
push({ op: "writeConfig", text: JSON.stringify({ database: { url: "" } }, null, 2) });

/* ---- the protocol ---- */

push({ op: "run", cmd: "init", extra: [], tag: "init on the wire" });
push({ op: "run", cmd: "dump", extra: [], tag: "dump on the wire" });
push({ op: "run", cmd: "info", extra: [], tag: "info on the wire" });

/* The one that matters: sql and parameters must be on stdin. */
const sqls = [
  ["SELECT * FROM users WHERE id = ?", ["u1"]],
  ["SELECT * FROM users WHERE id = ? AND token = ?", ["u1", "a-session-token"]],
  ["INSERT INTO users(id, password_hash) VALUES (?, ?)", ["u1", "$2a$12$abcdefghijklmnopqrstuu"]],
  ["SELECT 1", []],
  ["SELECT * FROM t WHERE name = ?", ["آرین"]],
  ["SELECT * FROM t WHERE name = ?", ["o'brien"]],
  ["SELECT * FROM t WHERE j = ?", ['{"nested":"json"}']],
  ["SELECT * FROM t WHERE n = ?", [42]],
  ["SELECT * FROM t WHERE n = ?", [1e21]],
  ["SELECT * FROM t WHERE n = ?", [null]],
  ["SELECT * FROM t WHERE n = ?", [true]],
  ["SELECT * FROM t WHERE a = ?", [[1, 2]]],
  ["SELECT * FROM t WHERE o = ?", [{ a: 1 }]],
  ["SELECT * FROM t -- a comment\nWHERE x = ?", ["y"]],
  ["SELECT * FROM t WHERE x = ?", ["line\nbreak"]],
  ["SELECT * FROM t WHERE x = ?", ["\u0000nul"]],
  ["", []],
];
for (const [sql, params] of sqls) {
  push({ op: "query", sql, params, tag: "query " + JSON.stringify([sql, params]) });
}
push({ op: "exec", sql: "UPDATE t SET x = ?", params: ["v"], tag: "exec on the wire" });

/* Malformed parameters are allowed to throw, before anything is
   spawned - which is how a caller finds out early. */
push({ op: "run", cmd: "query", extra: ["SELECT 1", "{not json"], tag: "unparseable params", shape: "throws" });
push({ op: "run", cmd: "query", extra: ["SELECT 1", ""], tag: "empty params string", shape: "throws" });
push({ op: "run", cmd: "query", extra: ["SELECT 1"], tag: "params missing entirely" });
push({ op: "run", cmd: "get_settings", extra: ["u1"], tag: "a command whose argument IS argv" });
push({ op: "run", cmd: "put_settings", extra: ["u1", '{"a":1}'], tag: "two argv arguments" });

/* ---- the environment ---- */

push({ op: "writeConfig", text: JSON.stringify({ database: { url: "postgres://from-config/db" } }) });
push({ op: "run", cmd: "info", extra: [], tag: "url comes from the config" });
push({ op: "setEnv", name: "AURION_DATABASE_URL", value: "postgres://from-env/db" });
push({ op: "run", cmd: "info", extra: [], tag: "an explicit env var wins" });
push({ op: "setEnv", name: "AURION_DATABASE_URL", value: null });
push({ op: "setEnv", name: "DATABASE_URL", value: "postgres://from-other-env/db" });
push({ op: "run", cmd: "info", extra: [], tag: "DATABASE_URL also suppresses the config" });
push({ op: "setEnv", name: "DATABASE_URL", value: null });
push({ op: "writeConfig", text: JSON.stringify({ database: { url: "" } }) });

/* ---- what comes back, including what should not ---- */

for (const mode of ["silent", "silentquiet", "garbage", "notok", "notokquiet", "nullout"]) {
  push({ op: "setMode", mode });
  push({ op: "run", cmd: "dump", extra: [], tag: "answer: " + mode });
  push({ op: "info", tag: "info survives " + mode });
}
push({ op: "setMode", mode: "ok" });

/* ---- the cache, and the fall back ---- */

push({ op: "dbReset" });
push({ op: "snapshot", tag: "an empty snapshot" });
push({ op: "init", tag: "init" });
push({ op: "snapshot", tag: "the snapshot after init" });
for (const [key, fallback] of [
  ["theme", "light"], ["empty", "something"], ["zero", 9], ["no", true],
  ["nul", "fallback used"], ["count", 0], ["missing", "fallback used"],
  ["missing", null], ["", "x"],
]) {
  push({ op: "setting", key, fallback, tag: `setting ${key} / ${JSON.stringify(fallback)}` });
}
push({ op: "reload", tag: "reload" });
push({ op: "setSetting", key: "theme", value: "light", tag: "set a setting" });
push({ op: "getUserSettings", userId: "u1", tag: "user settings" });
push({ op: "getUserSettings", userId: "", tag: "user settings, no id" });
push({ op: "getUserSettings", userId: null, tag: "user settings, null id" });
push({ op: "putUserSettings", userId: "u1", payload: { a: 1, fa: "آرین" }, tag: "put user settings" });
push({ op: "putUserSettings", userId: "u1", payload: null, tag: "put nothing" });

/* The fall back exists so that a desk whose Postgres URL is wrong
   still starts - the alternative is a trader who cannot see their own
   open positions - and so that it SAYS so rather than looking
   healthy. */
push({ op: "setMode", mode: "urlfails" });
push({ op: "dbReset" });
push({ op: "writeConfig", text: JSON.stringify({ database: { url: "postgres://wrong/db" } }) });
push({ op: "init", tag: "init with a database that refuses" });
push({ op: "info", tag: "info after a database that refuses" });
/* The same refusal, but with the url in the environment instead of
   the config - which turns out to be a completely different
   outcome. */
push({ op: "dbReset" });
push({ op: "writeConfig", text: JSON.stringify({ database: { url: "" } }) });
push({ op: "setEnv", name: "AURION_DATABASE_URL", value: "postgres://wrong-env/db" });
push({ op: "init", tag: "init with a refusing url in the environment" });
push({ op: "snapshot", tag: "the snapshot after falling back" });
push({ op: "setEnv", name: "AURION_DATABASE_URL", value: null });
push({ op: "setMode", mode: "notok" });
push({ op: "dbReset" });
push({ op: "writeConfig", text: JSON.stringify({ database: { url: "" } }) });
push({ op: "init", tag: "init with nothing to fall back to" });
push({ op: "setMode", mode: "ok" });

/* ------------------------------------------------------------- both sides */

/* Two throwaway trees, so neither implementation can read what the
   other wrote. Only the data and config directories move: the root
   stays the real installation, because ACCESS_PY is resolved next to
   the backend source and both sides must name the identical file. */
const jsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-db-js-"));
const csRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-db-cs-"));
if (jsRoot === csRoot) die("both sides would share one tree", jsRoot);
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
  fs.mkdirSync(path.join(r, "data"), { recursive: true });
  fs.writeFileSync(path.join(r, "config", "aurion.json"), "{}");
}

const repoRoot = path.resolve(here, "..", "..");

/* The stand-in interpreter. AURION_PY is node and the stand-in is
   loaded by --require, so the real access_db.py path is still what
   gets handed over - it is simply never opened. The alternative,
   mocking the spawn, would have proved only that both sides can call
   a function. */
/* Forward slashes and plain quotes: NODE_OPTIONS is not JSON, and a
   Windows path full of backslashes does not survive JSON escaping.
   Node accepts forward slashes on Windows. */
const nodeOptions = `--require "${standIn.split(path.sep).join("/")}"`;

/* Every AURION_* variable is set BEFORE the first require: db.js and
   paths.js read them at module load. */
process.env.AURION_CONFIG_DIR = path.join(jsRoot, "config");
process.env.AURION_DATA_DIR = path.join(jsRoot, "data");
process.env.AURION_PY = process.execPath;
process.env.AURION_FAKE_DB_MODE = "ok";
delete process.env.AURION_DATABASE_URL;
delete process.env.DATABASE_URL;

const require = createRequire(import.meta.url);
const paths = require("../../backend/src/paths.js");
const db = require("../../backend/src/db.js");

if (path.resolve(paths.CONFIG) !== path.resolve(jsRoot, "config", "aurion.json")) {
  die("the JavaScript is not reading the temporary tree", `CONFIG is ${paths.CONFIG}`);
}
if (!fs.existsSync(paths.ACCESS_PY)) {
  die("access_db.py is not where the desk thinks it is", paths.ACCESS_PY);
}

/* NODE_OPTIONS is set only now - before this point it would have
   applied to nothing, and after it is set every spawned interpreter is
   the stand-in. */
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, nodeOptions].filter(Boolean).join(" ");

const HUGE = '{"database":{"url":"postgres://x/y"},"pad":"' + "x".repeat(1024 * 1024 + 16) + '"}';

const runStep = (s) => {
  switch (s.op) {
    case "launcher": {
      const l = db.pythonLabel();
      return { cmd: l, prefix: [] };
    }
    case "label": return db.pythonLabel();
    case "dbReset": db._resetForTests(); return "reset";
    case "urlFromConfig": return db.databaseUrlFromConfig();
    case "writeConfig": fs.writeFileSync(paths.CONFIG, s.text, "utf8"); return "written";
    case "writeConfigHuge": fs.writeFileSync(paths.CONFIG, HUGE, "utf8"); return "written";
    case "run": return db.run(s.cmd, s.extra || []);
    case "query": return db.query(s.sql, s.params);
    case "exec": return db.exec(s.sql, s.params);
    case "reload": return db.reload();
    case "init": return db.init();
    case "snapshot": return db.snapshot ? db.snapshot() : db.reload();
    case "setting": return db.setting(s.key, s.fallback);
    case "setSetting": db.setSetting(s.key, s.value); return "set";
    case "info": return db.info();
    case "getUserSettings": return db.getUserSettings(s.userId);
    case "putUserSettings": return db.putUserSettings(s.userId, s.payload);
    case "setEnv":
      if (s.value === null) delete process.env[s.name];
      else process.env[s.name] = s.value;
      return "env";
    case "setMode": process.env.AURION_FAKE_DB_MODE = s.mode; return "mode";
    default: return "unknown-op";
  }
};

const mine = script.map((s) => {
  try {
    return scrub(runStep(s));
  } catch (e) {
    return "error:" + String(e && e.message ? e.message : e);
  }
});

/* Absolute paths, the node binary and the temporary directory names
   differ by machine. They are checked on purpose elsewhere; here they
   would only make the comparison fail for the wrong reason. */
function scrub(v) {
  if (v === null || v === undefined) return v === undefined ? null : v;
  const text = JSON.stringify(v);
  if (text === undefined) return String(v);
  return JSON.parse(
    text
      .split(JSON.stringify(jsRoot).slice(1, -1)).join("<root>")
      .split(JSON.stringify(csRoot).slice(1, -1)).join("<root>")
      .split(JSON.stringify(process.execPath).slice(1, -1)).join("<python>")
  );
}

let theirs;
try {
  /* The child INHERITS this environment, so the variables are pointed
     at the C#'s own tree immediately before spawning. Safe, because
     the JavaScript captured its paths when it was required. */
  process.env.AURION_CONFIG_DIR = path.join(csRoot, "config");
  process.env.AURION_DATA_DIR = path.join(csRoot, "data");
  process.env.AURION_FAKE_DB_MODE = "ok";
  delete process.env.AURION_DATABASE_URL;
  delete process.env.DATABASE_URL;
  theirs = askTheCSharp({ dbScript: script, root: repoRoot });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}
const answers = (theirs.dbScript || []).map(scrub);

/* A step marked "throws" is compared by outcome, not by wording: the
   message comes from each runtime's own JSON parser - "Expected
   property name" against "'n' is an invalid start of a property name"
   - and no part of the desk depends on it. What has to match is that
   malformed parameters are refused before anything is spawned. The
   collapse is applied to BOTH sides, so a step that stops throwing
   still disagrees. */
const collapse = (list) => list.map((v, i) =>
  script[i] && script[i].shape === "throws"
    ? (typeof v === "string" && v.startsWith("error:") ? "threw" : v)
    : v);

same("the whole script, " + script.length + " steps", collapse(mine), collapse(answers),
     (i) => `step ${i} (${script[i].tag || script[i].op})`);

/* ------------------------------------------------- what it all has to mean */

const seenAt = (tag) => {
  const a = answers[idx(tag)];
  if (!a || typeof a !== "object") die("that step did not answer with anything to inspect", tag + ": " + JSON.stringify(a));
  /* query() hands back the rows, exec() an object - the report from
     the stand-in interpreter is wherever it ended up. */
  const seen = Array.isArray(a) ? (a.find((r) => r && r.seen) || {}).seen : a.seen;
  if (!seen) die("the stand-in interpreter did not report what it was given", tag + ": " + JSON.stringify(a).slice(0, 120));
  return seen;
};

/* THE ONE THAT MATTERS. Parameters carry password hashes and session
   tokens, and anything in argv is readable in the process list by any
   other user on the machine. A port that moved the payload to the
   command line would pass every functional check ever written and leak
   credentials on a shared desk. */
const tokenTag = 'query ["SELECT * FROM users WHERE id = ? AND token = ?",["u1","a-session-token"]]';
const token = seenAt(tokenTag);
ok(token.stdin.includes("a-session-token"),
   "sql and parameters arrive on STDIN",
   "where the process list cannot see them");
ok(!JSON.stringify(token.argv).includes("a-session-token"),
   "and NOT on the command line",
   JSON.stringify(token.argv));
ok(!JSON.stringify(token.argv).includes("SELECT"),
   "the sql is not on the command line either",
   JSON.stringify(token.argv));
ok(!/\n/.test(token.stdin),
   "the payload is compact json, on one line",
   "access_db.py reads one payload; pretty-printing it is a different wire format");
ok(JSON.parse(token.stdin).sql === "SELECT * FROM users WHERE id = ? AND token = ?" &&
   JSON.parse(token.stdin).params[1] === "a-session-token",
   "and it is {sql, params}, with the parameters parsed back out of their json",
   token.stdin.slice(0, 80));

const init = seenAt("init on the wire");
ok(init.script === "access_db.py", "the interpreter is handed access_db.py", init.script);
ok(init.argv[0] === "aurion.access.db" && init.argv[1] === "init",
   "then the database file, then the command",
   JSON.stringify(init.argv));
ok(init.stdin === "", "and a command with no payload writes nothing to stdin");

const argvCmd = seenAt("a command whose argument IS argv");
ok(argvCmd.argv[2] === "u1" && argvCmd.stdin === "",
   "a command that is not query or exec puts its arguments in argv",
   "two different shapes on one wire, and the port has to pick the same one each time");
const oneExtra = seenAt("params missing entirely");
ok(oneExtra.argv[2] === "SELECT 1" && oneExtra.stdin === "",
   "and so does a query with fewer than two extras - the stdin path needs both",
   JSON.stringify(oneExtra.argv));

/* The environment. */
ok(seenAt("url comes from the config").env.AURION_DATABASE_URL === "postgres://from-config/db",
   "a url in the config reaches the child in the environment");
ok(seenAt("an explicit env var wins").env.AURION_DATABASE_URL === "postgres://from-env/db",
   "an explicit environment variable is not overwritten by the config");
ok(seenAt("DATABASE_URL also suppresses the config").env.AURION_DATABASE_URL === null,
   "and DATABASE_URL alone suppresses the config too",
   "otherwise the desk would talk to two different databases depending on which variable was set");

/* THE FALL BACK, AND WHY IT DOES NOT WORK.
 *
 * init() is written to fall back to sqlite when the configured
 * database refuses, so that a desk with a stale Postgres url still
 * starts and the trader can still see their own open positions. It
 * does that by deleting AURION_DATABASE_URL and DATABASE_URL from the
 * environment and trying again.
 *
 * But run() re-injects the url from the config on every single call.
 * So when the url came from the config - which is the normal case,
 * and the only case an installer produces - the retry is handed the
 * same dead database, refuses again, and the desk does not start at
 * all. The fall back only ever fires when the url came from the
 * environment.
 *
 * This is recorded, not quietly repaired: the port has to behave the
 * way the desk behaves today, and the repair is a change to the desk
 * that belongs in its own commit with its own evidence.
 */
const fell = answers[idx("init with a database that refuses")];
ok(typeof fell === "string" && fell.startsWith("error:") && fell.includes("connection refused"),
   "a url in the CONFIG defeats the sqlite fall back and the desk does not start",
   "run() re-injects the config url on the retry, so the retry hits the same dead database");
const fellInfo = answers[idx("info after a database that refuses")];
ok(fellInfo && typeof fellInfo === "object" &&
   typeof fellInfo.error === "string" && fellInfo.error.includes("connection refused"),
   "and the recorded reason survives in the diagnostics panel, which is the only place it appears",
   JSON.stringify(fellInfo).slice(0, 100));

const fellEnv = answers[idx("init with a refusing url in the environment")];
ok(fellEnv && typeof fellEnv === "object" && fellEnv.driver === "sqlite",
   "a url in the ENVIRONMENT does fall back to sqlite, and the desk starts",
   JSON.stringify(fellEnv).slice(0, 90));
ok(fellEnv && typeof fellEnv.error === "string" && fellEnv.error.includes("(fell back to sqlite)"),
   "and it says so, rather than looking healthy",
   JSON.stringify(fellEnv && fellEnv.error));
ok(fellEnv && fellEnv.error === " (fell back to sqlite)",
   "but the reason is LOST - reload() clears cache.error before the note is appended",
   "an operator is told that something failed and never which database, or why");

const noFall = answers[idx("init with nothing to fall back to")];
ok(typeof noFall === "string" && noFall.startsWith("error:"),
   "with no url configured at all there is nothing to fall back to, and it throws",
   String(noFall).slice(0, 80));

/* Errors are what an operator reads. */
for (const [tag, must] of [
  ["answer: silent", "access_db empty:"],
  ["answer: silentquiet", "access_db empty: exit"],
  ["answer: garbage", "access_db parse:"],
  ["answer: notok", "could not connect"],
  ["answer: notokquiet", "access_db failed"],
]) {
  const v = answers[idx(tag)];
  ok(typeof v === "string" && v.includes(must), `the error for ${tag} reads "${must}..."`, String(v).slice(0, 90));
}
ok(!String(answers[idx("answer: silent")]).includes("SELECT"),
   "and no error message carries the sql with it",
   "an operator pasting an error into a ticket must not paste a session token with it");

for (const tag of ["info survives silent", "info survives garbage", "info survives notok"]) {
  const v = answers[idx(tag)];
  ok(v && typeof v === "object" && v.ok === false && typeof v.error === "string",
     `${tag} - the diagnostics panel reports rather than throws`, JSON.stringify(v).slice(0, 90));
}

/* Only undefined and null fall back. */
ok(answers[idx('setting empty / "something"')] === "",
   "an empty string is a value somebody chose, not a missing one");
ok(answers[idx("setting zero / 9")] === 0, "and so is zero");
ok(answers[idx("setting no / true")] === false, "and so is false");
ok(answers[idx('setting nul / "fallback used"')] === "fallback used",
   "a null setting does fall back");
ok(answers[idx('setting missing / "fallback used"')] === "fallback used",
   "and so does one that is not there");

ok(answers[idx("url from an oversized config")] === "",
   "a config over a megabyte is not parsed at all",
   "the same cap config.js uses - a file that size is corrupt or hostile");
ok(answers[idx("url from broken json")] === "",
   "and unreadable json gives no url rather than throwing");
ok(answers[idx("url from a padded url")] === "postgres://host/db",
   "a url is trimmed, because an operator pasting one brings whitespace with it");

fs.rmSync(jsRoot, { recursive: true, force: true });
fs.rmSync(csRoot, { recursive: true, force: true });
finish();
