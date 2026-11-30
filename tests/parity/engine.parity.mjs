/* Do native/AurionDesk.Core/SupportWindow.cs and Engine.cs decide what
 * backend/src/support-window.js and engine.js decide?
 *
 * Two policies with teeth.
 *
 * support-window.js can LOCK A TRADER OUT OF THEIR OWN DESK. It is
 * written to fail open - no update known, no publish date, an
 * unreadable state file: all of those leave the desk working, and a
 * lockout is only ever the result of a positive, dated fact. The
 * direction of a mistake therefore matters more than the mistake: a
 * port that failed closed on a malformed field would lock people out
 * over a JSON file that would not parse. The corpus below is mostly
 * malformed fields for that reason.
 *
 * engine.js holds the busy/offline rule, which exists because of a
 * reported fault - "the engine light keeps going off and on". A dead
 * engine refuses the connection instantly; a busy one answers late.
 * The rule remembers the last good answer and calls a recent silence
 * `busy`, and the test drives that state machine on a clock it
 * controls, so the result does not depend on how long anything took.
 *
 * The HTTP half is not mocked. This starts a real server and both
 * implementations talk to it, including the case the rule was written
 * for: a request that times out while /health still answers.
 *
 *   node tests/parity/engine.parity.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("engine");
requireDotnet("engine");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-engine-"));
const engineDir = path.join(repoRoot, "engine", "aurion");

/* ------------------------------------------------- a real engine, sort of */

/* Started as a CHILD PROCESS, not inside this one. askTheCSharp uses
   execFileSync, which blocks this event loop until the C# exits - a
   server living here could not answer a single request the C# made.
   See the note at the top of _engine-server.mjs. */
const child = spawn(process.execPath, [path.join(here, "_engine-server.mjs"), engineDir], {
  stdio: ["ignore", "pipe", "inherit"],
});
const enginePort = await new Promise((resolve, reject) => {
  let buf = "";
  const timer = setTimeout(() => reject(new Error("the stand-in engine never reported a port")), 10000);
  child.stdout.on("data", (c) => {
    buf += String(c);
    if (buf.includes("\n")) { clearTimeout(timer); resolve(Number(buf.trim())); }
  });
  child.once("error", reject);
});
const stopServer = () => { try { child.kill(); } catch { /* already gone */ } };
process.on("exit", stopServer);

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);

const T0 = 1770000000000;   // a fixed instant, so "busy" is decided by the script

push({ op: "constants" });

/* ---- the lockout policy ---- */

const published = "2026-10-01T12:00:00.000Z";
const pub = Date.parse(published);

const states = [
  null,
  {},
  { update_available: false },
  { update_available: true },
  { update_available: true, latest: null },
  { update_available: true, latest: {} },
  /* An ordinary update must NEVER start the clock. */
  { update_available: true, latest: { version: "1.2.3", published_at: published } },
  { update_available: true, latest: { version: "1.2.3", published_at: published, version_changed: false } },
  { update_available: true, latest: { version: "1.2.3", published_at: published, published: false } },
  /* These do. */
  { update_available: true, latest: { version: "1.2.3", published_at: published, version_changed: true } },
  { update_available: true, latest: { version: "1.2.3", published_at: published, published: true } },
  /* Truthy-but-not-true must not count: the rule is === true. */
  { update_available: true, latest: { version: "1.2.3", published_at: published, version_changed: 1 } },
  { update_available: true, latest: { version: "1.2.3", published_at: published, version_changed: "yes" } },
  /* No date at all, and unparseable ones. */
  { update_available: true, latest: { version: "1.2.3", version_changed: true } },
  { update_available: true, latest: { version: "1.2.3", version_changed: true, published_at: "" } },
  { update_available: true, latest: { version: "1.2.3", version_changed: true, published_at: "not a date" } },
  { update_available: true, latest: { version: "1.2.3", version_changed: true, published_at: null } },
  { update_available: true, latest: { version: "1.2.3", version_changed: true, published_at: 1234567890 } },
  /* build_date is the fallback, and only the fallback. */
  { update_available: true, latest: { version: "1.2.3", version_changed: true, build_date: "2026-10-01" } },
  { update_available: true, latest: { version: "1.2.3", version_changed: true, published_at: published, build_date: "1999-01-01" } },
  /* Odd version values. */
  { update_available: true, latest: { version: 0, version_changed: true, published_at: published } },
  { update_available: true, latest: { version: 42, version_changed: true, published_at: published } },
  { update_available: true, latest: { version: null, version_changed: true, published_at: published } },
  { update_available: true, latest: { version: "", version_changed: true, published_at: published } },
  /* Truthiness of the outer fields. */
  { update_available: 1, latest: { version: "1", version_changed: true, published_at: published } },
  { update_available: "yes", latest: { version: "1", version_changed: true, published_at: published } },
  { update_available: 0, latest: { version: "1", version_changed: true, published_at: published } },
  { update_available: true, latest: "a string" },
  { update_available: true, latest: [1, 2, 3] },
];

/* Each state at several moments: well inside the window, the hour
   before the deadline, the millisecond either side of it, and long
   after. The boundary is where a lockout policy earns its keep. */
const moments = [
  pub,                       // the instant it was published
  pub + 1,
  pub + 1000 * 60 * 60,      // an hour in
  pub + 4 * 24 * 3600 * 1000,
  pub + 5 * 24 * 3600 * 1000 - 1,   // one millisecond of support left
  pub + 5 * 24 * 3600 * 1000,       // exactly out
  pub + 5 * 24 * 3600 * 1000 + 1,
  pub + 30 * 24 * 3600 * 1000,
  pub - 24 * 3600 * 1000,    // a clock that is behind
];
for (const state of states) {
  for (const now of moments) push({ op: "evaluate", state, now });
}

/* parseWhen is the one place the port deliberately differs - see the
   long comment in SupportWindow.cs. Date.parse falls back to V8's
   legacy parser, which reads "9" as September 2001. These are compared
   under a different rule, below: the C# may refuse where JavaScript
   accepts, and may never return a DIFFERENT date. */
const whenCases = ["", null, "2026-10-01T12:00:00.000Z", "2026-10-01", "2026-10-01T12:00:00",
                   "not a date", "0", "1970-01-01T00:00:00.000Z", "2026-13-45T00:00:00Z",
                   "Thu, 01 Oct 2026 12:00:00 GMT", "2026-10-01T12:00:00+03:30",
                   "9", "-1", "50", "99", "1999", "2026", "0000", " 0 ",
                   "2026-10-01T12:00:00Z", "2026-10-01T12:00:00.123456Z",
                   "2026-10-01 12:00:00", "20261001", "October 1, 2026",
                   "2026/10/01", "1770000000000",
                   /* The zone rules, which are not the same for the two
                      shapes and are the reason this check exists at all:
                      a date-only form is UTC, a date-TIME with no offset
                      is LOCAL. */
                   "2026-10", "2026-10-01T00:00", "2026-10-01T23:59:59.999",
                   "2026-10-01T12:00:00-08:00", "2026-10-01T12:00:00+00:00",
                   "2026-10-01t12:00:00z", "2026-10-01T24:00:00", "2026-10-01T24:00:01",
                   "+010000-01-01", "-000001-01-01", "2024-02-29", "2023-02-29",
                   "2026-02-31", "2026-10-01T23:59:60", "2026-10-01T12:60:00",
                   /* Midnight and the second either side of it, local, on
                      the day a lockout would land. An update published
                      near midnight is the case where a wrong zone moves
                      the deadline to a different DAY. */
                   "2026-10-01T00:00:00", "2026-09-30T23:59:59", "2026-10-01T00:00:01"];
for (const value of whenCases) push({ op: "parseWhen", value, when: true, tag: `parseWhen ${value}` });

/* The same inputs again, but as whole policy decisions - because what
   matters is not that the two parsers differ, it is whether the
   difference can ever lock somebody out. Judged below by that rule. */
for (const value of whenCases) {
  push({ op: "evaluate", whenPolicy: true,
         state: { update_available: true, latest: { version: "9", version_changed: true, published_at: value } },
         now: pub + 365 * 24 * 3600 * 1000 });
}

/* What still works once support has ended. Getting this wrong locks a
   trader out of their own open positions. */
const paths = [
  "/auth", "/auth/", "/auth/login", "/authx", "/auth?next=/",
  "/system/update", "/system/update/", "/system/update/install", "/system/updatex",
  "/system/support", "/system/support/", "/system/supported",
  "/profile", "/profile/", "/profile/avatar", "/license", "/host-logs",
  "/host/restart", "/host/restartx", "/flatten", "/kill", "/kill/", "/killswitch",
  "/positions", "/orders", "/", "", "/?x=1", "//auth", "/AUTH", "/Flatten",
  "/system/update/../positions", "/flatten/../../etc",
];
for (const p of paths) {
  for (const method of ["GET", "POST", "OPTIONS", "options", "", null]) {
    push({ op: "allowed", method, path: p });
  }
  push({ op: "normalise", path: p });
}

/* ---- the busy/offline rule ---- */

push({ op: "forget" });
push({ op: "tick", to: T0 });
push({ op: "liveness", ok: false });            // never seen it -> offline
push({ op: "liveness", ok: true });             // online
push({ op: "note", ok: true });                 // remembered at T0
push({ op: "tick", to: T0 + 1 });
push({ op: "liveness", ok: false });            // busy
push({ op: "tick", to: T0 + 14999 });
push({ op: "liveness", ok: false });            // still busy, just
push({ op: "tick", to: T0 + 15000 });
push({ op: "liveness", ok: false });            // offline, exactly
push({ op: "tick", to: T0 + 15001 });
push({ op: "liveness", ok: false });
push({ op: "note", ok: false });                // a failure does not refresh it
push({ op: "liveness", ok: false });
push({ op: "note", ok: true });                 // but a success does
push({ op: "liveness", ok: false });            // busy again
push({ op: "forget" });
push({ op: "liveness", ok: false });            // offline again

/* ---- buildState's derivation ---- */

push({ op: "forget" });
push({ op: "tick", to: T0 });
for (const [data, online] of [
  [{}, false],
  [{ ok: true }, true],
  [{ ok: true, build_id: "feedfacefeedface" }, true],
  [{ ok: true, build_id: "" }, true],
  [{ ok: true, build_id: 0 }, true],
  [{ ok: true, build_id: false }, true],
  [{ ok: true, build_id: "aaaa", source_dir: engineDir }, true],
  [{ ok: true, build_id: "aaaa", source_dir: engineDir + "/" }, true],
  [{ ok: true, build_id: "aaaa", source_dir: engineDir + "\\" }, true],
  [{ ok: true, build_id: "aaaa", source_dir: engineDir.toUpperCase() }, true],
  [{ ok: true, build_id: "aaaa", source_dir: "D:/other/engine/aurion" }, true],
  [{ ok: true, build_id: "aaaa", source_dir: "" }, true],
  [{ ok: true, build_id: "aaaa", source_dir: "D:/other" }, false],
  [{ ok: true, pid: "4242" }, true],
  [{ ok: true, pid: 0 }, true],
  [{ ok: true, pid: "not a number" }, true],
  [{ ok: true, started_at: "2026-10-05T00:00:00Z" }, true],
  [{ ok: true, started_at: 0 }, true],
]) push({ op: "derive", data, online });

/* ---- where the engine is ---- */

for (const [envHost, envPort, cfg] of [
  [null, null, { engine: { host: "10.0.0.5", port: 9999 } }],
  [null, null, { engine: {} }],
  [null, null, { engine: { host: "", port: 0 } }],
  ["192.168.1.1", null, { engine: { host: "10.0.0.5", port: 9999 } }],
  [null, "4242", { engine: { host: "10.0.0.5", port: 9999 } }],
  ["", "", { engine: { host: "10.0.0.5", port: 9999 } }],
  [null, null, { engine: { host: "h", port: "018765" } }],
]) push({ op: "base", envHost, envPort, cfg });

/* ---- and the real socket ---- */

push({ op: "healthy" });
push({ op: "requestStatus", method: "GET", path: "/health" });
push({ op: "requestStatus", method: "GET", path: "/boom" });
push({ op: "requestStatus", method: "GET", path: "/notjson" });
push({ op: "requestStatus", method: "GET", path: "/empty" });
push({ op: "requestStatus", method: "GET", path: "/nowhere" });
push({ op: "proxy", method: "GET", path: "/health" });
push({ op: "proxy", method: "GET", path: "/boom" });
push({ op: "proxy", method: "GET", path: "/notjson" });
push({ op: "proxy", method: "POST", path: "/echo", body: { a: 1, "فارسی": "بله" } });
/* The one the rule was written for: this request times out while
   /health keeps answering, so the honest answer is busy, not offline. */
push({ op: "proxy", method: "GET", path: "/slow", timeout: 1200, tag: "the-timeout" });

/* ------------------------------------------------- what the JavaScript does */

/* Both of these must be set BEFORE the require below. paths.js reads
   them at module load and config.js keeps the resolved path, so setting
   AURION_CONFIG_DIR afterwards left the JavaScript reading the
   repository's own config while the C# read the temporary one - the
   same mistake, in the same place, as the factory-path one two modules
   ago. */
process.env.AURION_DATA_DIR = tmp;
process.env.AURION_CONFIG_DIR = tmp;
fs.writeFileSync(path.join(tmp, "aurion.json"), JSON.stringify({ engine: {} }));
const require = createRequire(import.meta.url);
const support = require("../../backend/src/support-window.js");
const engineMod = require("../../backend/src/engine.js");

/* engine.js reads the endpoint from config and the environment on every
   request, so the test server is pointed at through the environment -
   the same seam a deployment uses. */
process.env.AURION_ENGINE_HOST = "127.0.0.1";
process.env.AURION_ENGINE_PORT = String(enginePort);

let clock = 0;
const realNow = Date.now;
Date.now = () => clock;

const mine = [];
for (const s of script) {
  try {
    switch (s.op) {
      case "constants":
        mine.push({ health: engineMod.HEALTH_TIMEOUT_MS, grace: engineMod.ENGINE_BUSY_GRACE_MS,
                    days: support.SUPPORT_GRACE_DAYS, graceMs: support.GRACE_MS, dayMs: support.DAY_MS });
        break;
      case "evaluate": mine.push(support.evaluate(s.state, s.now)); break;
      case "allowed": mine.push(support.isAllowedWhileExpired(s.method, s.path)); break;
      case "normalise": {
        /* normalisePath is internal; it is observed through the only
           thing it feeds, which is the allow decision. Asking for it
           separately would mean reimplementing it here and comparing
           the reimplementation. */
        mine.push("internal");
        break;
      }
      case "parseWhen": {
        const t = Date.parse(String(s.value || ""));
        mine.push(Number.isFinite(t) ? t : null);
        break;
      }
      case "tick": clock = s.to; mine.push(clock); break;
      case "note": mine.push(engineMod.noteHealthy(s.ok)); break;
      case "liveness": mine.push(engineMod.liveness(s.ok)); break;
      case "forget": engineMod.forgetHealth(); mine.push("forgotten"); break;
      case "derive": mine.push(engineMod.deriveBuildState(s.data, s.online)); break;
      case "base": {
        const keepH = process.env.AURION_ENGINE_HOST, keepP = process.env.AURION_ENGINE_PORT;
        if (s.envHost === null) delete process.env.AURION_ENGINE_HOST; else process.env.AURION_ENGINE_HOST = s.envHost;
        if (s.envPort === null) delete process.env.AURION_ENGINE_PORT; else process.env.AURION_ENGINE_PORT = s.envPort;
        const cfgPath = path.join(tmp, "aurion.json");
        fs.writeFileSync(cfgPath, JSON.stringify(s.cfg));
        const b = engineMod.base();
        mine.push({ host: String(b.host), port: String(b.port) });
        process.env.AURION_ENGINE_HOST = keepH; process.env.AURION_ENGINE_PORT = keepP;
        break;
      }
      case "healthy": {
        Date.now = realNow;
        mine.push(await engineMod.healthy());
        Date.now = () => clock;
        break;
      }
      case "requestStatus": {
        Date.now = realNow;
        const r = await engineMod.request(s.method, s.path, s.body, 3000);
        Date.now = () => clock;
        mine.push({ status: r.status, data: r.data });
        break;
      }
      case "proxy": {
        Date.now = realNow;
        const r = await engineMod.proxy(s.method, s.path, s.body, s.timeout);
        Date.now = () => clock;
        mine.push(r);
        break;
      }
      default: mine.push("unknown-op");
    }
  } catch (e) {
    mine.push("throw");
  }
}
Date.now = realNow;

let theirs;
try {
  theirs = askTheCSharp({
    engineScript: script, dataDir: tmp, root: repoRoot, engineDir,
    enginePort, startClock: 0,
  });
} catch (e) {
  stopServer();
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

/* The one field that cannot match: Node and .NET word a refused
   connection and a timeout differently, and neither wording is the
   behaviour. The error CODE is compared; the prose is only checked for
   being present. */
const details = [];
const strip = (v, i) => {
  if (script[i] && script[i].op === "normalise") return "internal";
  /* Held out of the exact comparison and judged below instead. */
  if (script[i] && (script[i].when || script[i].whenPolicy)) return "judged-separately";
  if (v && typeof v === "object" && typeof v.detail === "string" && v.error === "engine_offline") {
    details.push(v.detail);
    return { ...v, detail: "<reason>" };
  }
  return v ?? null;
};

const label = (i) => `step ${i} (${script[i].op}${script[i].path ? " " + script[i].path : ""}${script[i].now ? " @" + script[i].now : ""})`;

same(`the whole script, ${script.length} steps`,
     mine.map(strip), (theirs.engineScript || []).map(strip), label);

/* -------------------------------------------------- and the facts behind it */

const idx = (tag) => script.findIndex((s) => s.tag === tag);
const timeout = mine[idx("the-timeout")];
ok(timeout && timeout.error === "engine_busy",
   "a request that times out while /health answers is BUSY, not offline",
   "this is the whole reason engine.js remembers anything; " + JSON.stringify(timeout));

/* The deliberate divergence, judged on its own terms. */
const softened = [];
let hardFail = 0;
for (let i = 0; i < script.length; i++) {
  if (!script[i].when) continue;
  const a = mine[i];
  const b = (theirs.engineScript || [])[i] ?? null;
  if (a === b) continue;
  if (b === null) { softened.push(JSON.stringify(script[i].value)); continue; }
  hardFail++;
  ok(false, "parseWhen invented a different date",
     `${JSON.stringify(script[i].value)}: JS ${a} vs C# ${b}`);
}
ok(hardFail === 0,
   "where parseWhen differs, the C# only ever refuses - it never answers a different date",
   `${softened.length} refused that JavaScript accepted: ${softened.join(", ") || "none"}`);

/* And refusing has to be the SAFE direction. This is the assertion
   that matters: wherever the two policies differ, the C# must be the
   one that leaves the desk working. A lockout policy is allowed to
   under-enforce; it is not allowed to invent a deadline. The dates
   above are a year old, so JavaScript expires every one it can parse -
   which is what makes this a real question and not a formality. */
let unsafeDifferences = 0;
let differedSafely = 0;
for (let i = 0; i < script.length; i++) {
  if (!script[i].whenPolicy) continue;
  const a = mine[i];
  const b = (theirs.engineScript || [])[i] ?? null;
  if (JSON.stringify(a) === JSON.stringify(b)) continue;
  if (b && b.expired === false && b.supported === true) { differedSafely++; continue; }
  unsafeDifferences++;
  ok(false, "a parseWhen difference locked a desk that JavaScript left working",
     `${JSON.stringify(script[i].state.latest.published_at)}: C# ${JSON.stringify(b)}`);
}
ok(unsafeDifferences === 0,
   "every difference between the two date parsers falls on the safe side",
   `${differedSafely} differed, all of them leaving the desk supported`);

/* ------------------------------------------------ the zone, pinned hard */

/* A date-only form is UTC and a date-TIME with no offset is LOCAL.
   Getting that wrong put the port's support deadline 3h30m from the
   JavaScript's on a machine in Tehran, and every CI run had passed,
   because CI runs in UTC. For an update published near midnight that
   is a different DAY, and the day is what decides whether a desk is
   locked out of its own positions.

   This is asked of the C# rather than asserted from here: the offset
   is whatever the machine running the test is set to, so the check is
   that the two agree about it, not what it is. */
const bare = (theirs.engineScript || [])[idx("parseWhen 2026-10-01T12:00:00")] ?? null;
const zulu = (theirs.engineScript || [])[idx("parseWhen 2026-10-01T12:00:00Z")] ?? null;
const dateOnly = (theirs.engineScript || [])[idx("parseWhen 2026-10-01")] ?? null;
const localOffsetMs = -new Date("2026-10-01T12:00:00").getTimezoneOffset() * 60000;

ok(bare !== null && zulu !== null && zulu - bare === localOffsetMs,
   "a date-time with no offset is read as LOCAL time, exactly as Date.parse does",
   `this machine is ${localOffsetMs / 3600000}h from UTC, and the two forms differ by that much`);
ok(dateOnly === Date.parse("2026-10-01"),
   "a date-ONLY form is read as UTC, which is the opposite default",
   "same specification, different rule for the shorter shape - it has to be spelled out");
if (localOffsetMs === 0) {
  console.log("note: this machine is on UTC, so the two rules above cannot be told apart here.");
  console.log("      CI runs the parity suite under a non-UTC TZ for exactly that reason.");
}

const evaluations = mine.filter((v, i) => script[i].op === "evaluate");
const expired = evaluations.filter((v) => v && v.expired).length;
const supported = evaluations.filter((v) => v && v.supported).length;
ok(expired > 10 && supported > 10,
   "the corpus locks and unlocks, so the comparison is of something",
   `${expired} expired, ${supported} supported`);

const noVersion = support.evaluate(
  { update_available: true, latest: { version: "9", published_at: published } },
  pub + 365 * 24 * 3600 * 1000);
ok(noVersion.supported === true && noVersion.reason === "no_new_version",
   "an ordinary update a year old still does not lock the desk",
   "every merge on main ships; if this ever flips, every merge schedules every desk to stop");

const noDate = support.evaluate(
  { update_available: true, latest: { version: "9", version_changed: true } }, Date.now());
ok(noDate.supported === true && noDate.reason === "no_release_date",
   "an update with no date cannot be timed, so nothing is enforced");

ok(support.isAllowedWhileExpired("GET", "/flatten") && support.isAllowedWhileExpired("GET", "/kill"),
   "a locked desk can still flatten the book and arm the kill switch");

ok(details.length === 0 || details.every((d) => typeof d === "string" && d.length > 0),
   "where the wording of a network error differs, there is still a reason given",
   `${details.length} compared by code only`);

stopServer();
fs.rmSync(tmp, { recursive: true, force: true });
finish();
