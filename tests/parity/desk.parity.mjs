/* backend/src/index.js against Desk.cs.
 *
 * The desk itself: the routing table, the security headers, the CORS
 * rule, the two throttles, the role matrix, the end-of-support gate,
 * the engine passthrough and its three status codes, and what an
 * unknown /api path is answered with.
 *
 * Nothing in the middle is mocked. The real Express app is loaded with
 * AURION_DESK_EMBED=1 - which holds back only binding the port,
 * starting the supervisor, watching the owner pid and the timers,
 * never a route or a decision - and put on a port of its own. The
 * engine is a real HTTP server answering from a script. The requests
 * go over a real socket to both sides and what is compared is the
 * status, the headers the desk set, the body, and what reached the
 * engine.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* These harnesses spawn `dotnet run` rather than a published exe, so
   on a machine without .NET the spawn fails and the only thing said
   is "the C# side exited null" - which reads like a disagreement and
   is not one. The other parity scripts skip; so does this one. CI has
   .NET and runs it for real. */
if (!process.env.AURION_PARITY_EXE
    && spawnSync("dotnet", ["--version"], { encoding: "utf8" }).status !== 0) {
  console.log("SKIP desk parity \u2014 no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}
const REPO = path.resolve(HERE, "..", "..");
const RUNNER = path.join(HERE, "_desk-runner.cjs");
const EXE = process.env.AURION_PARITY_EXE
  || path.join(REPO, "native", "AurionDesk.Parity", "bin", "Release", "net8.0", "AurionDesk.Parity");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "aurion-desk-parity-")));
const jsRoot = path.join(TMP, "js");
const csRoot = path.join(TMP, "cs");

const FACTORY = JSON.parse(fs.readFileSync(path.join(REPO, "config", "aurion.factory.json"), "utf8"));
const LANGS = ["en", "fa", "ar"];

for (const r of [jsRoot, csRoot]) {
  for (const sub of ["data", "config", "lang", "apps/web", "backend/src"]) {
    fs.mkdirSync(path.join(r, sub), { recursive: true });
  }
  fs.writeFileSync(path.join(r, "config", "aurion.factory.json"), JSON.stringify(FACTORY, null, 2));
  fs.writeFileSync(path.join(r, "config", "aurion.json"), JSON.stringify(FACTORY, null, 2));
  for (const l of LANGS) {
    fs.copyFileSync(path.join(REPO, "lang", l + ".json"), path.join(r, "lang", l + ".json"));
  }
  /* the database is reached through a Python script that sits next to
     the JavaScript calling it, and the C# side looks for it under its
     own root */
  fs.copyFileSync(path.join(REPO, "backend", "src", "access_db.py"),
    path.join(r, "backend", "src", "access_db.py"));
  fs.writeFileSync(path.join(r, "apps", "web", "index.html"), "<!doctype html><title>AURION</title>\n");
  fs.writeFileSync(path.join(r, "apps", "web", "app.css"), "body{color:#fff}\n");
}

const script = [];
const tags = [];
function push(step, tag) {
  script.push(step);
  tags.push(tag || step.op + " " + (step.path || ""));
}
const req = (step, tag) => push(Object.assign({ op: "req" }, step), tag);

const OK = { "GET /v1/snapshot": { body: { ok: true, data: { license: { premium: true }, prop: {} } } } };

/* ---- is the desk up, and is the engine ------------------------------- */
push({ op: "engineUpd", replies: {} });
req({ path: "/api/alive", auth: false }, "the desk's own liveness answer");
req({ path: "/api/i18n/fa", auth: false, pick: "data.meta" }, "a language pack");
req({ path: "/api/i18n/zz", auth: false, pick: "data.meta" }, "a language nobody ships");
push({ op: "drainEngine" }, "none of that asked the engine anything");

push({
  op: "engineUpd",
  replies: {
    "/v1/health": { body: { ok: true, build_id: "deadbeefdeadbeef" } },
    "/v1/status": { body: { ok: true, data: { mode: "live" } } },
  },
});
req({ path: "/api/health", auth: false }, "the full health answer");

/* ---- the headers every answer carries --------------------------------- */
req({ path: "/api/alive", auth: false, headers: { Origin: "http://127.0.0.1:8080" } },
  "a request from the desk's own page");
req({ path: "/api/alive", auth: false, headers: { Origin: "http://localhost:3000" } },
  "one from a development server on this machine");
req({ path: "/api/alive", auth: false, headers: { Origin: "app://aurion" } },
  "one from the native window");
req({ path: "/api/alive", auth: false, headers: { Origin: "https://evil.example.com" } },
  "and one from a page on the internet");
req({ method: "OPTIONS", path: "/api/auth/login", auth: false,
  headers: { Origin: "http://127.0.0.1:8080", "Access-Control-Request-Method": "POST" } },
  "the preflight the browser sends first");
req({ path: "/index.html", auth: false }, "a page, which is not an api path");

/* ---- an /api path nobody claimed --------------------------------------- */
req({ path: "/api/nothing-here", auth: false }, "an api path nobody claimed, by a stranger");
req({ path: "/nothing-here", auth: false }, "a page path nobody claimed");
req({ path: "/app.css", auth: false }, "a file that is there");

/* ---- signing up, logging in -------------------------------------------- */
req({ method: "POST", path: "/api/auth/exists", auth: false, body: { username: "someone" } },
  "asking whether a name is taken");
req({ method: "POST", path: "/api/auth/exists", auth: false, body: { username: "" } },
  "asking about nothing");
req({ method: "POST", path: "/api/auth/setup", auth: false, body: { username: "firstowner@gmail.com" } },
  "a setup with no password");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "firstowner@gmail.com", password: "short" } }, "a password too short to be one");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "not-an-identity", password: "a-long-enough-one" } }, "a username that is not an identity");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "abc@gmail.com", password: "a-long-enough-one" } },
  "a gmail address shorter than Google issues");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "owner@gmail.com", password: "a-long-enough-one" } },
  "a setup by somebody calling themselves owner");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "firstowner@gmail.com", password: "a-long-enough-one", language: "fa" },
  keepToken: true }, "the first owner claiming the installation");
req({ method: "POST", path: "/api/auth/setup", auth: false,
  body: { username: "secondone@gmail.com", password: "a-long-enough-one" } },
  "and a second one trying the same thing");
req({ method: "POST", path: "/api/auth/login", auth: false,
  body: { username: "firstowner@gmail.com", password: "wrong-one" } }, "a wrong password");
req({ method: "POST", path: "/api/auth/login", auth: false,
  body: { username: "firstowner@gmail.com", password: "a-long-enough-one" }, keepToken: true },
  "and the right one");
req({ path: "/api/nothing-here" }, "an api path nobody claimed, by somebody logged in");
req({ method: "POST", path: "/api/backtest/stop", body: {} },
  "the endpoint a page newer than its server asks for");
req({ path: "/api/auth/me" }, "who the desk thinks is asking");
req({ path: "/api/auth/me", auth: false }, "and who it thinks is asking with no token");
req({ path: "/api/auth/me", auth: false, headers: { Authorization: "Bearer short" } },
  "a token too short to be one");
req({ path: "/api/auth/me", auth: false, headers: { Authorization: "Basic abcdefghijklmnopqrstuvwx" } },
  "a scheme that is not Bearer");
req({ path: "/api/auth/me", auth: false,
  headers: { Authorization: "Bearer not.a.real.token.at.all.but.long.enough" } },
  "and a token that is not one");
req({ method: "POST", path: "/api/auth/language", body: { language: "de" } },
  "a language the product does not ship");
req({ method: "POST", path: "/api/auth/language", body: { language: "ar" } },
  "and one it does");

/* ---- the throttles ------------------------------------------------------ */
push({ op: "resetDesk" }, "a desk that has just come up");
for (let i = 0; i < 41; i++) {
  req({ method: "POST", path: "/api/auth/exists", auth: false, body: { username: "probe" + i } },
    "name probe " + i);
}
req({ method: "POST", path: "/api/auth/exists", auth: false, body: { username: "probe-last" } },
  "the probe past the hourly ceiling");
push({ op: "resetDesk" }, "and after the counters are cleared");
req({ method: "POST", path: "/api/auth/exists", auth: false, body: { username: "probeagain" } },
  "the same probe is allowed again");

/* ---- the engine passthrough, and its three answers ----------------------- */
push({ op: "resetDesk" });
req({ method: "POST", path: "/api/auth/login", auth: false,
  body: { username: "firstowner@gmail.com", password: "a-long-enough-one" }, keepToken: true },
  "logged in for the guarded routes");
push({
  op: "engineUpd",
  replies: Object.assign({}, OK, {
    "/v1/positions": { body: { ok: true, data: [{ ticket: 1, symbol: "XAUUSD" }] } },
    "/v1/account": { body: { ok: true, data: { balance: 10000 } } },
  }),
});
push({ op: "drainEngine" });
req({ path: "/api/positions" }, "the positions the engine has");
req({ path: "/api/history?limit=50&symbol=XAUUSD" }, "a request with a query string");
push({ op: "drainEngine" }, "the query string reaches the engine unaltered");
req({ method: "POST", path: "/api/order", body: { symbol: "XAUUSD", lots: 0.1 } },
  "an order, which is a POST with a body");
push({ op: "drainEngine" }, "whose body reaches the engine as it was sent");

push({ op: "engineUpd", replies: { "/v1/account": { hang: true } } });
req({ path: "/api/account" }, "a request the engine never answers");
push({ op: "engineUpd", replies: OK });
req({ path: "/api/snapshot" }, "the poll the desk makes every twelve seconds");

/* ---- who may do what ----------------------------------------------------- */
push({ op: "makeOwner", username: "thetrader@gmail.com", password: "a-long-enough-one", role: "trader" },
  "an installation with a trader on it");
push({ op: "makeOwner", username: "theadmin@gmail.com", password: "a-long-enough-one", role: "admin" },
  "and an administrator");
push({ op: "tokenFor", username: "thetrader@gmail.com" });
req({ path: "/api/users" }, "a trader asking for the user list");
req({ path: "/api/access" }, "a trader asking who has logged in");
req({ method: "POST", path: "/api/config", body: { risk: 1 } }, "a trader changing the machine's config");
req({ method: "POST", path: "/api/order", body: { symbol: "XAUUSD" } }, "a trader placing an order");
req({ method: "POST", path: "/api/system/update/apply", body: { update_id: "x" } },
  "a trader installing an update");
req({ path: "/api/system/update/state" }, "a trader reading the update state");
req({ path: "/api/system/support" }, "a trader asking how long the build has left");
push({ op: "tokenFor", username: "theadmin@gmail.com" });
req({ method: "POST", path: "/api/config", body: { risk: 1 } }, "an administrator changing the config");
req({ path: "/api/system/update/state" }, "an administrator reading the update state");
req({ method: "POST", path: "/api/system/update/apply", body: { update_id: "x" } },
  "an administrator installing an update");
req({ method: "POST", path: "/api/system/update/repair", body: {} },
  "an administrator repairing the installation");
req({ path: "/api/users" }, "an administrator asking for the user list");
push({ op: "tokenFor", username: "firstowner@gmail.com" });
req({ path: "/api/users" }, "the owner asking for the user list");
req({ method: "POST", path: "/api/system/update/apply", body: {} }, "the owner, with no update named");
req({ method: "POST", path: "/api/system/update/cancel", body: {} },
  "the owner cancelling an install that is not running");
req({ method: "POST", path: "/api/admin/mint-key", body: { plan: "nope" } },
  "a plan that does not exist");
req({ method: "POST", path: "/api/host/factory-reset", body: { confirm: "yes" } },
  "a factory reset without the word");

/* ---- signing up, both acts ------------------------------------------------ *
 *
 * Two seams make this comparable at all: whether a domain takes mail,
 * and what six digits the code is. Both are set on both sides, so what
 * is compared is the desk's decisions and never the weather.
 */
push({ op: "resetDesk" }, "the counters cleared before signing up");
push({ op: "mxUpd", ok: true }, "a domain that accepts mail");
push({ op: "otpUpd", code: 424242 }, "and a code we are allowed to know");
push({ op: "clearToken" }, "signing up is done by a stranger");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "newtrader", password: "longenough1", gmail: "newtrader9@gmail.com" } },
  "act one, with a gmail that works");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "shortpw", password: "abc", gmail: "newtrader9@gmail.com" } },
  "a password too short to be one");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "owner", password: "longenough1", gmail: "newtrader9@gmail.com" } },
  "a name nobody may have");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "nochannel", password: "longenough1" } },
  "and one with no way to reach them");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "badmail", password: "longenough1", gmail: "not-an-address" } },
  "an address that is not one");
req({ method: "POST", path: "/api/auth/register/confirm", auth: false,
  body: { ticket: "00000000-0000-0000-0000-000000000000", gmail_code: "424242" } },
  "act two with a ticket nobody issued");
req({ method: "POST", path: "/api/auth/register/confirm", auth: false, useTicket: true,
  body: { gmail_code: "000000" } },
  "act two with the right ticket and the wrong code");
req({ method: "POST", path: "/api/auth/register/confirm", auth: false, useTicket: true,
  body: { gmail_code: "424242" } },
  "act two, done properly");
req({ method: "POST", path: "/api/auth/register/confirm", auth: false, useTicket: true,
  body: { gmail_code: "424242" } },
  "and the same ticket a second time");
push({ op: "mxUpd", ok: false }, "and now a domain that takes no mail at all");
req({ method: "POST", path: "/api/auth/register/start", auth: false,
  body: { username: "nomxhere", password: "longenough1", gmail: "nomxhere9@gmail.com" } },
  "an address at a domain with no mail exchanger");
push({ op: "mxUpd", ok: true }, "mail works again");
req({ method: "POST", path: "/api/auth/register", auth: false,
  body: { username: "oldroute", password: "longenough1", gmail: "oldroute99@gmail.com" } },
  "the name the first version shipped with, without a ticket");
req({ method: "POST", path: "/api/auth/register", auth: false,
  body: { ticket: "nope", gmail_code: "424242" } },
  "and the same name with one");

/* ---- the licence as the way in -------------------------------------------- */
push({ op: "clearToken" });
push({ op: "engineUpd", replies: { "/v1/license": { body: { ok: true, data: { premium: false } } } } });
req({ method: "POST", path: "/api/auth/license-session", auth: false, body: { mode: "auto" } },
  "no key, and no decision about it yet");
req({ method: "POST", path: "/api/auth/license-session", auth: false, body: { mode: "freemium" } },
  "no key, and the user said so");
push({ op: "engineUpd", replies: { "/v1/license": { body: { ok: true, data: { premium: true } } } } });
req({ method: "POST", path: "/api/auth/license-session", auth: false, body: {} },
  "a premium key, which needs no decision");
push({ op: "engineUpd", replies: {} });
push({ op: "drainEngine" }, "what the licence gate asked the engine");

/* ---- MetaTrader, the workbook, and the rest of the owner's screen --------- */
push({ op: "tokenFor", username: "firstowner@gmail.com" });
push({
  op: "engineUpd",
  replies: {
    "POST /v1/mt5/connect": { body: { ok: true, data: { connected: true } } },
    "/v1/history": { body: { ok: true, data: [{ ticket: 7, symbol: "XAUUSD", profit: 12.5 }] } },
    "/v1/equity": { body: { ok: true, data: [{ t: 1, equity: 1000 }] } },
    "/v1/account": { body: { ok: true, data: { balance: 1000, currency: "USD" } } },
    "GET /v1/snapshot": { body: { ok: true, data: { prop: { dd: 1.5 } } } },
  },
});
req({ method: "POST", path: "/api/mt5/connect",
  body: { terminal_path: "C:/mt5/terminal64.exe", login: "12345", server: "Broker-Live", password: "s3cret" } },
  "connecting a terminal");
push({ op: "drainEngine" }, "which the engine is told about");
req({ path: "/api/profile/settings" }, "and which is remembered on the account");
req({ method: "POST", path: "/api/export/excel", body: { lang: "en" } },
  "exporting the history as a workbook");
push({ op: "drainEngine", sorted: true }, "four questions asked at once");
req({ method: "POST", path: "/api/database", body: { url: "mysql://nope" } },
  "a database url of the wrong kind");
req({ method: "POST", path: "/api/database", body: { url: "" } },
  "and clearing it back to the file on disk");
req({ method: "POST", path: "/api/profile/channel", body: { identity: "spareline9@gmail.com" } },
  "adding a second way to be reached");
req({ method: "POST", path: "/api/profile/verify/request", body: { channel: "gmail" } },
  "asking for the code that proves it");
req({ method: "POST", path: "/api/profile/verify/confirm", body: { channel: "gmail", code: "000000" } },
  "and getting it wrong");
req({ method: "POST", path: "/api/profile/verify/confirm", body: { channel: "gmail", code: "424242" } },
  "and then right");
req({ method: "POST", path: "/api/billing/checkout", body: { plan: "m1" } },
  "paying for a month");
req({ method: "POST", path: "/api/users/no-such-user/role", body: { role: "admin" } },
  "promoting somebody who is not there");
req({ method: "POST", path: "/api/users/no-such-user/disable", body: {} },
  "and disabling them");

/* ---- the expert bridge, which speaks json badly --------------------------- */
req({ method: "POST", path: "/v1/ea/ingest", auth: false, raw: true,
  body: '{"type":"hello","account":123}', headers: {} }, "the bridge saying hello");
req({ method: "POST", path: "/v1/ea/ingest", auth: false, raw: true,
  body: '\uFEFF{"type":"hello"}', headers: {} }, "with a byte order mark in front of it");
req({ method: "POST", path: "/v1/ea/ingest", auth: false, raw: true,
  body: 'OK{"type":"hello"}trailing', headers: {} }, "with rubbish on both sides of it");
req({ method: "POST", path: "/v1/ea/ingest", auth: false, raw: true,
  body: 'not json at all', headers: {} }, "and with no json in it at all");
req({ method: "POST", path: "/v1/ea/ingest", auth: false, raw: true, body: "", headers: {} },
  "an empty body");
req({ path: "/v1/ea/ingest", auth: false }, "and a browser visiting the ingest url");

/* ---- the workbook download ------------------------------------------------- */
req({ path: "/api/exports/..%2f..%2fconfig%2faurion.json" }, "a download trying to leave the folder");
req({ path: "/api/exports/report.txt" }, "a download of something that is not a workbook");
req({ path: "/api/exports/missing.xlsx" }, "a workbook that is not there");

/* ---- the last word ---------------------------------------------------------- */
req({ method: "POST", path: "/api/auth/login", auth: false, raw: true,
  body: "{not json", headers: { "Content-Type": "application/json" } },
  "a body that is not the json it says it is");
req({ method: "POST", path: "/api/profile", body: null }, "a post with no body at all");

/* ---- the glass, and the colours it is tinted with ------------------------- */
push({ op: "glassUpd" }, "every blurred surface in the product");
push({ op: "coloursUpd", theme: "dark" }, "the dark theme, token by token");
push({ op: "coloursUpd", theme: "light" }, "and the light one");

/* ---- where a candle lands on the canvas ---------------------------------- */
const tape = [
  { open: 1.1010, high: 1.1032, low: 1.1004, close: 1.1028 },
  { open: 1.1028, high: 1.1040, low: 1.1019, close: 1.1021 },
  { open: 1.1021, high: 1.1025, low: 1.0990, close: 1.0996 },
  { open: 1.0996, high: 1.1012, low: 1.0994, close: 1.1011 },
];
push({ op: "chartUpd", candles: tape, width: 800, height: 300, pad: 12 },
  "four candles on a canvas");
push({ op: "chartUpd", candles: tape.slice(0, 1), width: 120, height: 80, pad: 4 },
  "one candle, which still has to fill its slot");
push({ op: "chartUpd", candles: [{ open: 1, high: 1, low: 1, close: 1 }],
  width: 200, height: 100, pad: 8 }, "a price that has not moved at all");
push({ op: "chartUpd", candles: [{ open: 0, high: 0, low: 0, close: 0 }],
  width: 200, height: 100, pad: 8 }, "and one that is flat at nought");
push({ op: "chartUpd", candles: [{ open: 2, high: 3, low: 1, close: 2 }],
  width: 200, height: 100, pad: 8 }, "a doji, whose body has no height to draw");
push({ op: "chartUpd", candles: [{ open: "1.5", high: 2, low: 1, close: null }],
  width: 200, height: 100, pad: 8 }, "a row the engine did not finish sending");
push({ op: "chartUpd", candles: [], width: 200, height: 100, pad: 8 },
  "no candles at all");

/* ---- what an automatic install has to wait on ----------------------------- */
push({ op: "engineUpd", replies: { "/v1/positions": { body: [] } } });
push({ op: "guardUpd" }, "an engine with nothing open");
push({ op: "engineUpd", replies: { "/v1/positions": { body: [{ ticket: 1 }] } } });
push({ op: "guardUpd" }, "an engine with a position open");
push({ op: "engineUpd", replies: { "/v1/positions": { body: { ok: true } } } });
push({ op: "guardUpd" }, "an engine whose answer has no list in it");
push({ op: "engineUpd", replies: { "/v1/positions": { status: 502, body: { error: "down" } } } });
push({ op: "guardUpd" }, "an engine that answers with an error");
push({ op: "engineUpd", replies: { "/v1/positions": { body: { positions: [] } } } });
push({ op: "guardUpd" }, "and a list under a key instead of at the top");

/* ---- the support clock ---------------------------------------------------- */
push({ op: "supportDelayUpd", status: { ms_left: 5000 } }, "a deadline five seconds out");
push({ op: "supportDelayUpd", status: { ms_left: 0 } }, "a deadline that has already passed");
push({ op: "supportDelayUpd", status: {} }, "a status with no deadline in it");
push({ op: "supportDelayUpd", status: { ms_left: 7 * 60 * 60 * 1000 } },
  "a deadline further out than this process can see");

/* ---- somebody already has the port ---------------------------------------- */
push({ op: "busyPortUpd", answered: { product: "AURION", role: "desk", pid: 4242 } },
  "the port is held by another AURION desk");
push({ op: "busyPortUpd", answered: { product: "AURION", role: "engine" } },
  "the port is held by the engine, not a desk");
push({ op: "busyPortUpd", answered: null }, "the port is held by something that will not say");

/* ---- the live socket ------------------------------------------------------ */
push({ op: "clearToken" });
push({ op: "wsUpd", auth: false, ms: 7000 }, "a socket that never says who it is");
push({ op: "wsUpd", auth: false, ms: 1200, send: { type: "hello" } },
  "and one whose first word is not a login");
push({ op: "tokenFor", username: "firstowner@gmail.com" });
push({ op: "wsUpd", ms: 4000 }, "a socket with a session, against an engine with no stream");

/* ---- what never reaches the log file -------------------------------------- */
push({ op: "redactUpd", value: "sent code=123456 to the owner" }, "a one-time code in a line");
push({ op: "redactUpd", value: 'Authorization: Bearer abc.DEF-123_x' }, "a session token in a line");
push({ op: "redactUpd", value: '{"username":"x","password":"hunter2"}' }, "a password in some json");
push({ op: "redactUpd", value: "password: hunter2 and more" }, "a password written as a pair");
push({ op: "redactUpd", value: { password: "hunter2", note: "code=987654" } }, "and an object, not a string");
push({ op: "redactUpd", value: "nothing secret here" }, "a line with nothing to hide");

/* ---- the window that started us ------------------------------------------ */
push({ op: "watchOwnerUpd", pid: "0" }, "a pid that is not a number at all");
push({ op: "watchOwnerUpd", pid: "4000000" }, "a pid that was already dead at boot");
push({ op: "watchOwnerUpd", pid: "<self>" }, "and the window that is really there");

/* The shutdown is last on purpose: it answers first and then ends the
   process, which is exactly what it is for. Embedded, the ending is
   held back and everything up to it is compared. */
push({ op: "supUpd" }, "the supervisor's seams, armed the same on both sides");
req({ method: "POST", path: "/api/shutdown", auth: false, body: { reason: "parity" } },
  "the one call that stops the product");
push({ op: "waitUpd", ms: 400 }, "long enough for the shutdown behind the reply");
push({ op: "shutdownUpd", reason: "second-caller" },
  "and a second caller, who gets the first one's answer");

/* ---- running both sides ------------------------------------------------ */

function envFor(root) {
  return {
    ...process.env,
    AURION_ROOT: root,
    AURION_DATA_DIR: path.join(root, "data"),
    AURION_CONFIG_DIR: path.join(root, "config"),
    AURION_WEB_DIR: path.join(root, "apps", "web"),
    AURION_LANG_DIR: path.join(root, "lang"),
    AURION_PARITY_REPO: REPO,
    /* The theme is generated into the repository, not into the
       throwaway root each side is given, so point both at it. */
    AURION_THEME_DIR: path.join(REPO, "installer", "window", "Theme"),
    AURION_SECRET: "a-fixed-secret-so-both-sides-agree",
    AURION_ALLOWED_ORIGINS: "",
    AURION_FRAME_ANCESTORS: "",
    NODE_ENV: "test",
    NODE_PATH: path.join(REPO, "backend", "node_modules"),
  };
}

function runJs() {
  const out = execFileSync(process.execPath, [RUNNER], {
    cwd: jsRoot,
    env: envFor(jsRoot),
    input: JSON.stringify({ root: jsRoot, deskScript: script }),
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return JSON.parse(out.toString("utf8"));
}

function runCs() {
  const res = spawnSync(EXE, [], {
    cwd: csRoot,
    env: envFor(csRoot),
    input: JSON.stringify({ root: csRoot, deskScript: script }),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error("FAIL the C# side exited " + res.status);
    console.error(String(res.stderr || "").slice(-2000));
    process.exit(1);
  }
  return JSON.parse(res.stdout.toString("utf8"));
}

const js = runJs().deskScript;
if (process.env.AURION_DUMP) {
  for (let i = 0; i < tags.length; i++) {
    console.error(i + " " + tags[i] + " => " + JSON.stringify(js[i]).slice(0, 400));
  }
}
const cs = runCs().deskScript;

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
  console.log(`desk parity: ${failures + 1} failure(s).`);
  process.exit(1);
}
function idx(tag) {
  const i = tags.indexOf(tag);
  if (i < 0) die("the harness asked for a step that is not in the script: " + tag);
  return i;
}
const at = (tag) => js[idx(tag)];

/* The one thing in an answer that belongs to the JSON parser rather
   than to the desk: the sentence a malformed body produces. Both sides
   must answer 500 server_error - that is asserted below, and that the
   desk hands the parser's own words through is the behaviour - but
   "Expected property name" and "is an invalid start of a property name"
   are the same fact in two dialects. */
const cmp = (v) => JSON.stringify(normalise(v));
function normalise(v) {
  if (!v || typeof v !== "object") return v;
  const body = v.body;
  if (body && typeof body === "object" && body.code === "server_error") {
    return Object.assign({}, v, {
      body: Object.assign({}, body, { error: typeof body.error === "string" ? "<parser>" : body.error }),
    });
  }
  return v;
}

let firstBad = -1;
for (let i = 0; i < script.length; i++) {
  if (cmp(js[i]) !== cmp(cs[i])) { firstBad = i; break; }
}
if (firstBad >= 0) {
  const cut = (v) => JSON.stringify(v === undefined ? null : v).slice(0, 700);
  fail(`the whole script, ${script.length} steps`,
    `at step ${firstBad + 1} (${tags[firstBad]}): JS ${cut(js[firstBad])} vs C# ${cut(cs[firstBad])}`);
} else {
  ok(true, `the whole script, ${script.length} steps`, "every answer identical");
}
if (js.length !== cs.length) fail("both sides answered every step", `JS ${js.length} vs C# ${cs.length}`);

/* ---- what signing up, the licence gate and the workbook must do -------- */

const act1 = at("act one, with a gmail that works");
ok(act1.status === 200 && act1.body.data.need_otp === true,
  "act one asks for a code rather than making an account", `status ${act1.status}`);
ok(Array.isArray(act1.body.data.channels) && act1.body.data.channels.length === 1
  && act1.body.data.channels[0].to === "ne***@gmail.com",
  "and names the channel it sent it to, masked", JSON.stringify(act1.body.data.channels));
ok(at("a password too short to be one").body.error === "weak_password",
  "a short password is refused before anything is sent");
ok(at("a name nobody may have").body.error === "username",
  "and so is a reserved name");
ok(at("and one with no way to reach them").body.error === "need_channel",
  "a signup with no channel cannot be completed");
ok(at("an address at a domain with no mail exchanger").body.error === "mx",
  "a domain that takes no mail is refused as mx, not as identity");
ok(at("act two with a ticket nobody issued").status === 401,
  "a ticket nobody issued is not a signup");
ok(at("act two with the right ticket and the wrong code").status === 401,
  "nor is the right ticket with the wrong code");
const done2 = at("act two, done properly");
ok(done2.status === 200 && typeof done2.body.data.token === "string",
  "the code completes the signup and hands back a session", `status ${done2.status}`);
ok(done2.body.data.user.role === "trader" && done2.body.data.user.gmail_verified === true,
  "the account is a trader with a proven address",
  JSON.stringify(done2.body.data.user && done2.body.data.user.role));
ok(at("and the same ticket a second time").status === 401,
  "a ticket is spent when it is used");
ok(at("the name the first version shipped with, without a ticket").body.data.need_otp === true,
  "the old register route is act one");
ok(at("and the same name with one").status === 401,
  "and with a ticket it is act two");

ok(at("no key, and no decision about it yet").status === 402,
  "the licence gate will not let anyone past without a decision");
/* REPRODUCED, NOT REPAIRED. The licence gate signs the session in as a
   user literally named "owner". On a fresh install that works. Once an
   owner exists under any other name - which is what every real
   installation looks like after setup - createUser refuses with
   owner_exists, the fallback lookup for the name "owner" finds nothing,
   and the gate answers 500 owner_unavailable instead of either letting
   the holder in or saying why not. Both sides do it, which is what is
   pinned here; the desk should be reaching for the owner it HAS. */
const free = at("no key, and the user said so");
ok(free.status === 500 && free.body.error === "owner_unavailable",
  "a licence session on a desk that already has an owner cannot be opened (a fault, pinned)",
  JSON.stringify(free.body).slice(0, 200));
ok(at("a premium key, which needs no decision").status === 500,
  "and a premium key does not change that");
ok(at("no key, and no decision about it yet").body.license.premium === false,
  "the gate still reports the licence it was shown");

const mt5 = at("connecting a terminal");
ok(mt5.status === 200 && mt5.body.saved === true,
  "a terminal is saved whether or not the engine takes it");
ok(JSON.stringify(at("which the engine is told about")).includes("/v1/mt5/connect"),
  "and the engine is told");
ok(!JSON.stringify(at("and which is remembered on the account")).includes("s3cret"),
  "the terminal password is never read back from the account");
const xl = at("exporting the history as a workbook");
ok(xl.status === 200 && /^aurion-history-en-.*\.xlsx$/.test(String(xl.body.data.filename)),
  "the export names a workbook", JSON.stringify(xl.body.data));
const asked = JSON.stringify(at("four questions asked at once"));
ok(asked.includes("/v1/history?limit=2000") && asked.includes("/v1/equity?limit=4000")
  && asked.includes("/v1/account") && asked.includes("/v1/snapshot"),
  "and asks the engine all four questions");
ok(at("a database url of the wrong kind").body.error === "db_url",
  "a database url that is not postgres is refused");
ok(at("and getting it wrong").status === 401 && at("and then right").status === 200,
  "a channel is proven by the code and nothing else");
const glass = at("every blurred surface in the product");
ok(glass.base === 18 && glass.recipes.length >= 15,
  "the native side reads the whole glass system, not a sample of it",
  `base ${glass.base}px, ${glass.recipes.length} recipes`);
ok(glass.recipes.some((r) => r.sat !== null) && glass.recipes.some((r) => r.sat === null),
  "a surface with no saturate() stays that way - a no-op stage is work on every frame");
ok(at("the dark theme, token by token").Glass !== at("and the light one").Glass,
  "the two themes are genuinely different glass, read through the native loader",
  `${at("the dark theme, token by token").Glass} vs ${at("and the light one").Glass}`);

ok(at("an engine with nothing open").ok === true,
  "an update may install itself when nothing is open");
ok(at("an engine with a position open").why === "positions_open",
  "and not while a position is open");
ok(at("an engine whose answer has no list in it").why === "positions_unknown",
  "an answer with no list in it is not read as an empty one");
ok(at("an engine that answers with an error").why === "engine_unreachable",
  "and an engine that cannot say is a refusal, never a green light");
ok(at("and a list under a key instead of at the top").ok === true,
  "a list under positions counts as the list");

ok(at("a deadline five seconds out").delay === 6000,
  "the one shot fires a second after the deadline, not exactly on it");
ok(at("a deadline that has already passed").delay === -1
  && at("a status with no deadline in it").delay === -1,
  "nothing is armed for a deadline that is past or unknown");
ok(at("a deadline further out than this process can see").delay === -1,
  "nor for one four ticks away - that is the next tick's business");

const held = at("the port is held by another AURION desk");
ok(held.exit === 0 && held.msg.includes("pid 4242") && held.stream === "out",
  "a desk that is already running is not a conflict - this one stands down, quietly and with 0",
  JSON.stringify(held));
ok(at("the port is held by the engine, not a desk").exit === 1,
  "the engine answering on the desk's port is still a conflict");
const stranger = at("the port is held by something that will not say");
ok(stranger.exit === 1 && stranger.stream === "err" && stranger.msg.includes("8080"),
  "and something that will not say who it is names the port, on stderr, with 1",
  JSON.stringify(stranger));

const nameless = at("a socket that never says who it is");
ok(nameless.closed === 4401 && nameless.frames.some((f) => f.error === "auth_required"),
  "a socket that never says who it is is told so and closed with 4401",
  JSON.stringify(nameless).slice(0, 200));
ok(at("and one whose first word is not a login").closed === 4401,
  "and a first word that is not a login is the same answer");
const live = at("a socket with a session, against an engine with no stream");
ok(live.frames.some((f) => f.type === "ready" && f.user === true),
  "a session is answered with ready, and the user it belongs to",
  JSON.stringify(live.frames).slice(0, 200));
ok(live.frames.some((f) => f.type === "engine" && f.data && f.data.state === "offline"),
  "an engine that will not take the stream is called offline - after the retries, not on the first drop",
  JSON.stringify(live.frames).slice(0, 200));

ok(at("a one-time code in a line").line.includes("code=***"),
  "a one-time code never reaches the log file");
ok(at("a session token in a line").line.includes("Bearer ***"),
  "nor does a session token");
ok(at("a password in some json").arg.includes('"password":"***"'),
  "a password in json is taken out on the way through the console");
ok(at("a password written as a pair").line.includes("password=***"),
  "and a password written as a pair is taken out on the way to the file");
ok(at("and an object, not a string").arg.includes("code=***"),
  "an object is turned into its json and read the same way");
ok(at("a line with nothing to hide").line === "nothing secret here\n",
  "a line with nothing to hide is written as it was said, with one newline");

const stale = at("a pid that was already dead at boot");
ok(stale.watching === false && String(stale.said[0] || "").includes("stale value"),
  "a pid that was dead before the desk started is a stale variable, not a window that vanished",
  JSON.stringify(stale.said));
ok(at("a pid that is not a number at all").watching === false,
  "and no pid at all is nothing to watch");
ok(at("and the window that is really there").watching === true,
  "a live window is watched");
const bye = at("and a second caller, who gets the first one's answer");
ok(bye.ok === true && bye.reason === "parity",
  "a shutdown happens once: the second caller is given the first one's answer",
  JSON.stringify(bye).slice(0, 200));
ok(Array.isArray(bye.steps) && bye.steps.includes("supervisor stopped")
  && bye.steps.indexOf("supervisor stopped") < bye.steps.length - 1,
  "nothing may restart the engine before the engine is stopped",
  JSON.stringify(bye.steps));

ok(at("promoting somebody who is not there").status === 404
  && at("and disabling them").status === 404,
  "a user who is not there is a 404, not a crash");

try {
  /* the desk's own liveness */
  const alive = at("the desk's own liveness answer");
  ok(alive.status === 200 && alive.body.ok === true && alive.body.role === "desk"
     && alive.body.product === "AURION",
    "the liveness probe names the product and the role, and asks nothing of anybody",
    "it answered by asking the engine, so a slow backtest read as a dead desk and a second one was started");
  ok(at("none of that asked the engine anything").length === 0,
    "with no engine call behind it");

  const health = at("the full health answer");
  ok(health.body.backend === "online" && health.body.build !== undefined
     && health.body.supervisor !== undefined,
    "health is the other question: the engine, the build on disk and what is being done about it");
  ok(["online", "busy", "offline"].includes(health.body.engine),
    "the engine is one of three states, not two", String(health.body.engine));

  /* the headers */
  const page = at("a page, which is not an api path");
  const api = at("the desk's own liveness answer");
  ok(api.headers["x-content-type-options"] === "nosniff"
     && api.headers["referrer-policy"] === "no-referrer"
     && api.headers["x-frame-options"] === "DENY",
    "every answer refuses sniffing, referrers and frames");
  ok(api.headers["content-security-policy"] === "default-src 'none'; frame-ancestors 'none'",
    "an api answer is allowed to load nothing at all");
  ok(page.headers["content-security-policy"] === undefined,
    "while a page is not given that policy, because a page has to load its own stylesheet",
    String(page.headers["content-security-policy"]));
  ok(api.headers["x-xss-protection"] === "0",
    "the old XSS filter is turned off rather than left to default",
    "it is a known hole in itself and the CSP is the real defence");

  const own = at("a request from the desk's own page");
  ok(own.headers["access-control-allow-origin"] === "http://127.0.0.1:8080",
    "the desk's own page may call it");
  ok(at("one from a development server on this machine").headers["access-control-allow-origin"]
     === "http://localhost:3000",
    "and so may a development server on this machine");
  ok(at("one from the native window").headers["access-control-allow-origin"] === "app://aurion",
    "and the native window, which has its own scheme");
  const evil = at("and one from a page on the internet");
  ok(evil.headers["access-control-allow-origin"] === undefined,
    "a page on the internet is not told it may read the answer",
    "the desk listens on 0.0.0.0 so a trader can reach it from their phone, which is the whole risk");
  ok(evil.status === 200,
    "the request is still answered, because refusing the browser is the browser's job");
  const pre = at("the preflight the browser sends first");
  ok(pre.status === 204 && String(pre.headers["access-control-allow-methods"]).includes("POST"),
    "the preflight names the methods", JSON.stringify(pre.headers["access-control-allow-methods"]));
  ok(String(pre.headers["access-control-allow-headers"]).includes("Authorization"),
    "and the one header that matters");

  /* unknown paths */
  const stranger = at("an api path nobody claimed, by a stranger");
  ok(stranger.status === 401 && stranger.body.error === "auth_required",
    "an unclaimed api path is refused for want of a session before it is called unknown",
    "the guarded router is mounted on the whole of /api, so the gate is reached first - "
    + "which also means a stranger cannot map the routing table by asking for paths");
  const unknown = at("an api path nobody claimed, by somebody logged in");
  ok(unknown.status === 404 && unknown.body.code === "unknown_endpoint",
    "an unclaimed api path is answered in json, not in Express's html page",
    "the desk's fetch wrapper can only read html as 'bad_response', which is what the trader was shown");
  ok(unknown.body.endpoint === "GET /api/nothing-here" && typeof unknown.body.build === "string",
    "and it says what was asked for and which build was asked",
    "because the usual cause is a server older than the page it just served");
  ok(at("the endpoint a page newer than its server asks for").body.endpoint === "POST /api/backtest/stop",
    "including the method, since the same path can exist for one verb and not another");
  const spa = at("a page path nobody claimed");
  ok(spa.status === 200 && String(spa.body._text || "").includes("AURION"),
    "a page path that is not a file falls through to the app, which does its own routing");
  ok(at("a file that is there").status === 200, "and a file that is there is served");

  /* signing up */
  const fa = at("a language pack");
  ok(fa.status === 200 && fa.body._picked.dir === "rtl" && fa.body._picked.code === "fa",
    "a language pack states its own direction, which is what makes the desk right-to-left");
  ok(fa.body._keys > 20, "and carries the whole dictionary", String(fa.body._keys));
  ok(at("a language nobody ships").body._picked.code === "en",
    "a language nobody ships falls back to English rather than to nothing",
    JSON.stringify(at("a language nobody ships").body._picked));

  ok(at("asking whether a name is taken").body.data.exists === false,
    "a free name is free");
  ok(at("asking about nothing").status === 400, "and nothing is not a name");
  ok(at("a setup with no password").body.error === "need_fields", "setup needs both fields");
  ok(at("a password too short to be one").body.error === "weak_password",
    "eight characters, and it is checked before anything is written");
  ok(at("a username that is not an identity").body.error === "identity",
    "a login has to be a gmail address or a phone number");
  ok(at("a setup by somebody calling themselves owner").body.error === "identity",
    "and owner@, admin@, root@ and support@ are nobody's address here",
    "a reserved local part cannot be claimed by whoever registers first");
  ok(at("a gmail address shorter than Google issues").body.error === "identity",
    "and an address Google would never have issued is not one either",
    "six characters is Google's own minimum; shorter is a typo or an invention");
  const claimed = at("the first owner claiming the installation");
  ok(claimed.status === 200 && claimed.body.data.token && claimed.body.data.user.role === "owner",
    "the first person to set the desk up owns it");
  const second = at("and a second one trying the same thing");
  ok(second.status === 409 && second.body.error === "already_initialized",
    "and the second cannot", JSON.stringify(second.body));
  ok(at("a wrong password").status === 401 && at("a wrong password").body.error === "invalid",
    "a wrong password is refused without saying which half was wrong");
  ok(at("and the right one").body.data.token, "the right one is a session");
  ok(at("who the desk thinks is asking").body.data.username === "firstowner@gmail.com",
    "which the desk can then read back");
  ok(at("and who it thinks is asking with no token").status === 401,
    "no token is no session");
  ok(at("a token too short to be one").body.error === "auth_required",
    "and neither is a word after Bearer", JSON.stringify(at("a token too short to be one").body));
  ok(at("a scheme that is not Bearer").status === 401, "a scheme that is not Bearer is not a session");
  ok(at("and a token that is not one").body.error === "invalid_token",
    "a token that will not verify says so, so the desk knows to log in again rather than retry",
    JSON.stringify(at("and a token that is not one").body));
  ok(at("a language the product does not ship").status === 400,
    "the three languages are a closed set");
  ok(at("and one it does").body.data.token,
    "and changing it issues a new session, because the language is in the token");

  /* the throttles */
  ok(at("name probe 39").status === 200, "forty name probes an hour are allowed");
  ok(at("the probe past the hourly ceiling").status === 429
     && at("the probe past the hourly ceiling").body.error === "rate",
    "the forty-second is not",
    "the route answers whether a gmail address is registered here, which is worth something to a stranger");
  ok(at("the same probe is allowed again").status === 200,
    "and the window is a window, not a ban");

  /* the passthrough */
  const pos = at("the positions the engine has");
  ok(pos.status === 200 && pos.body.data[0].symbol === "XAUUSD",
    "a passthrough hands back what the engine said, unaltered");
  const q = at("the query string reaches the engine unaltered")
    .filter((c) => c.url.startsWith("/v1/history"));
  ok(q.length === 1 && q[0].url === "/v1/history?limit=50&symbol=XAUUSD",
    "a query string is forwarded exactly, not rebuilt",
    "rebuilding it through URLSearchParams reorders and re-encodes, and the engine parses what it is sent");
  const body = at("whose body reaches the engine as it was sent");
  ok(body.length === 1 && JSON.parse(body[0].body).lots === 0.1,
    "and so is a body", JSON.stringify(body));
  const slow = at("a request the engine never answers");
  ok(slow.status === 504 && slow.body.error === "engine_busy",
    "an engine that is busy is 504, not 503",
    "503 means gone, and painting a working engine dead was the complaint");
  ok(at("the poll the desk makes every twelve seconds").body.support !== undefined,
    "the support countdown rides along with the poll the desk already makes",
    "rather than costing a request of its own every twelve seconds");

  /* who may do what */
  ok(at("a trader asking for the user list").status === 403,
    "a trader may not read the user list");
  ok(at("a trader asking who has logged in").status === 403,
    "nor the access log");
  ok(at("a trader changing the machine's config").status === 403,
    "nor change the machine's configuration");
  ok(at("a trader placing an order").status === 200,
    "but a trader may trade, which is what a trader is");
  ok(at("a trader installing an update").status === 403,
    "a trader may not install an update");
  ok(at("a trader reading the update state").status === 403,
    "nor read the update panel");
  ok(at("a trader asking how long the build has left").status === 200,
    "but may always ask how long this build has left",
    "the lock falls on the trader too, and a trader who cannot ask why is left with a screen that looks broken");
  ok(at("an administrator changing the config").status === 200,
    "an administrator may change the configuration");
  ok(at("an administrator reading the update state").status === 200,
    "and read the update panel");
  ok(at("an administrator installing an update").status === 403
     && at("an administrator installing an update").body.error === "owner_only",
    "but installing one is the owner's alone",
    "it replaces the product on this machine and restarts it");
  ok(at("an administrator repairing the installation").status === 403,
    "and so is the repair");
  ok(at("an administrator asking for the user list").status === 403,
    "the user list is the owner's alone too");
  ok(at("the owner asking for the user list").status === 200, "who can read it");
  ok(at("the owner, with no update named").body.error === "need_update_id",
    "an install has to name what it is installing");
  ok(at("the owner cancelling an install that is not running").status === 409,
    "cancelling nothing is a conflict, not a success");
  ok(at("a plan that does not exist").status === 400
     && Array.isArray(at("a plan that does not exist").body.need),
    "a bad plan is told which plans there are");
  ok(at("a factory reset without the word").status === 400,
    "and a factory reset needs the word typed out",
    "it is the one button that throws away everything the installation knows");

  /* the bridge */
  const hello = at("the bridge saying hello");
  ok(hello.status === 200 && hello.body.ok === true,
    "the bridge is heard", JSON.stringify(hello.body));
  const bom = at("with a byte order mark in front of it");
  ok(bom.status === 200 && bom.body.ok === true && bom.body.error === undefined,
    "a byte order mark is not a parse error",
    "MetaTrader's WebRequest sends one and the hello was being dropped as an empty body");
  const noisy = at("with rubbish on both sides of it");
  ok(noisy.status === 200 && noisy.body.ok === true && noisy.body.error === undefined,
    "and neither is rubbish either side of the object",
    "the object is found between the first brace and the last, because the alternative is "
    + "a bridge that silently never connects");
  const garbage = at("and with no json in it at all");
  ok(garbage.status === 200 && garbage.body.ok === false && garbage.body.error === "invalid json",
    "a body with no json in it is answered 200 with ok:false",
    "the bridge is an expert advisor in MetaTrader: a non-200 is a WebRequest error it cannot read");
  ok(garbage.body.has_cmd === false,
    "and told there is no command for it, which is the field it reads");
  ok(at("and a browser visiting the ingest url").body.service === "ea-ingest-desk",
    "a person who opens the url in a browser is told what it is for");

  /* the download */
  ok(at("a download trying to leave the folder").status === 400,
    "a download cannot name its way out of the exports folder");
  ok(at("a download of something that is not a workbook").status === 400,
    "nor ask for something that is not a workbook");
  ok(at("a workbook that is not there").status === 404, "and a missing one is missing");

  /* the last word */
  const badJson = at("a body that is not the json it says it is");
  ok(badJson.status === 500 && badJson.body.code === "server_error",
    "a malformed body is answered 500 rather than 400 - REPRODUCED, NOT REPAIRED",
    "express.json throws a SyntaxError carrying status 400, and the error handler at the bottom "
    + "of index.js ignores err.status and answers 500 for everything. The desk shows an error "
    + "either way, so the repair belongs in its own commit");
  ok(at("a post with no body at all").status < 500,
    "and a handler reading an absent body does not take the desk down with it",
    "there are twenty async handlers here and an unhandled rejection used to exit the process");

  const bye = at("the one call that stops the product");
  ok(bye.status === 200 && bye.body.stopping === true && bye.body.reason === "parity",
    "the shutdown answers first and stops afterwards",
    "a caller that is told nothing cannot tell a shutdown from a hang");
} catch (e) {
  fail("the assertions ran to the end", "threw at " + (e && e.message ? e.message : String(e)));
}

console.log("");
if (failures) {
  console.log("FAILURES:");
  for (const line of failLines.slice(0, 12)) console.log(line.slice(0, 900));
  console.log(`desk parity: ${failures} failure(s).`);
  process.exit(1);
}
console.log(`desk parity: the C# matches the JavaScript - ${script.length} steps, ${passes} assertions.`);
