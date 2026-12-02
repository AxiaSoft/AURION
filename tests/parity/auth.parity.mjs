/* auth.js against Auth.cs - accounts, sessions, tokens.
 *
 * The doctrine, unchanged: the JavaScript asks and judges, the C#
 * only answers. No expected value is written down here. Every
 * assertion compares the two implementations, or compares one
 * implementation against something it already said.
 *
 * Two things are deliberately NOT compared byte for byte, because
 * they are random by design and a port that made them reproducible
 * would be the broken one:
 *
 *   - the bcrypt salt. Each side is asked to verify its OWN stored
 *     hash with the right password and with a wrong one, and to
 *     report the cost. That is the property that matters.
 *   - the signing secret and the TOTP secret. Each side makes its
 *     own, signs with its own, and verifies with its own; what is
 *     compared is length, shape and acceptance.
 *
 * The clock, the uuids and the random bytes ARE driven, through
 * additive seams in auth.js, because a token signed a millisecond
 * apart is a different token and comparing those would be comparing
 * the test runner's scheduling.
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
  console.log("SKIP auth parity \u2014 no dotnet on this machine.");
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}
const REPO = path.resolve(HERE, "..", "..");
const EXE = process.env.AURION_PARITY_EXE
  || path.join(REPO, "native", "AurionDesk.Parity", "bin", "Release", "net8.0", "AurionDesk.Parity");

/* ---- two separate trees, and a guard that dies if they are one ---- */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-auth-parity-"));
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

const FAKE_DB = path.join(HERE, "_fake-access-db.cjs");
const jsState = path.join(jsRoot, "fakedb.json");
const csState = path.join(csRoot, "fakedb.json");

/* ---- the config both sides read ----------------------------------- */

const CONFIG = {
  backend: { port: 8080, jwt_expires_hours: 9 },
  database: { url: "" },
};
const CONFIG_TEXT = JSON.stringify(CONFIG, null, 2);

/* ---- the script --------------------------------------------------- */

const script = [];
const tags = [];
function push(step, tag) {
  script.push(step);
  tags.push(tag || step.op);
}

const NOW = 1770000000000;
const U = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`.slice(-36);
const UUIDS = [];
for (let i = 1; i <= 40; i++) UUIDS.push(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`);
const RANDOM = [
  "a".repeat(96),  /* the jwt secret: 48 bytes of hex */
  "b".repeat(32),  /* boot id one: 16 bytes */
  "c".repeat(32),  /* boot id two */
  "d".repeat(32),
];

push({ op: "writeConfigAuth", text: CONFIG_TEXT });
push({ op: "seed", now: NOW, uuids: UUIDS, random: RANDOM });

/* the signing secret ------------------------------------------------ */
push({ op: "ownSecretLength" }, "the secret is as long as the bytes behind it");
push({ op: "secret" }, "and both sides derive it the same way from the same bytes");
push({ op: "secret" }, "and reading it twice does not change it");

/* the lone-surrogate guard ------------------------------------------ */
/* The lone surrogates are sent as CODE UNITS, not as text. A lone
   surrogate cannot survive a round trip through JSON - the writers
   and readers on both sides are entitled to replace it - so each side
   builds the string from the numbers and the transport never has to
   carry something that is not valid text. The answers come back as
   code units for the same reason. */
for (const [codes, tag] of [
  [[0xd83d], "half an emoji on its own"],
  [[0xdca9], "a trailing surrogate on its own"],
  [[0xd83d, 0xdca9], "a whole emoji is left alone"],
  [[0x61, 0xd800, 0x62], "a lone surrogate in the middle"],
  [[0x70, 0x6c, 0x61, 0x69, 0x6e], "an ordinary password"],
  [[], "an empty password"],
]) push({ op: "bcryptSafeCodes", codes }, `bcryptSafe: ${tag}`);
push({ op: "bcryptSafe", text: null }, "bcryptSafe of null is the string null");
push({ op: "bcryptSafe", text: 42 }, "bcryptSafe of a number");

/* request shape ------------------------------------------------------ */
const REQS = [
  [null, "no request at all"],
  [{}, "a request with no headers"],
  [{ headers: {} }, "no forwarding header"],
  [{ headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }, "the first hop of a forwarded chain"],
  [{ headers: { "x-forwarded-for": "   203.0.113.9   " } }, "and it is trimmed"],
  [{ headers: { "x-forwarded-for": "" }, socket: { remoteAddress: "::1" } }, "an empty header falls through to the socket"],
  [{ headers: { "x-real-ip": "198.51.100.4" } }, "x-real-ip when there is no x-forwarded-for"],
  [{ headers: { "x-forwarded-for": "1.1.1.1", "x-real-ip": "2.2.2.2" } }, "x-forwarded-for wins"],
  [{ socket: {} }, "a socket with no address"],
  [{ headers: { "user-agent": "AURION/1.0" } }, "a user agent"],
  [{ headers: {} }, "and no user agent is an empty string"],
];
for (const [req, tag] of REQS) {
  push({ op: "clientIp", req }, `ip: ${tag}`);
  push({ op: "clientUa", req }, `ua: ${tag}`);
}

/* the Bearer token rule ---------------------------------------------- */
const LONG = "x".repeat(40);
for (const [header, tag] of [
  [undefined, "no authorization header"],
  ["", "an empty header"],
  [`Bearer ${LONG}`, "a proper bearer token"],
  [`bearer ${LONG}`, "the scheme is case sensitive"],
  [`Bearer  ${LONG}`, "a double space, which trims to the token"],
  [`Bearer ${LONG} ${LONG}`, "two tokens separated by a space are refused"],
  ["Bearer short", "a token under twenty characters is refused"],
  ["Bearer ", "a bearer with nothing after it"],
  [`Bearer ${"y".repeat(19)}`, "nineteen characters is still too short"],
  [`Bearer ${"y".repeat(20)}`, "twenty is the first length accepted"],
  [`Bearer\t${LONG}`, "a tab instead of a space is not the scheme"],
  [`Bearer ${LONG}\n`, "a trailing newline trims away"],
  [`Basic ${LONG}`, "another scheme entirely"],
]) push({ op: "extractToken", req: { headers: header === undefined ? {} : { authorization: header } } },
  `token: ${tag}`);

/* first run ----------------------------------------------------------- */
push({ op: "boot" }, "boot initialises the store and rotates the epoch");
push({ op: "firstRun" }, "a desk with no users at all is a first run");
push({ op: "hasOwner" }, "and has no owner");
push({ op: "needsOwner" }, "so it needs one");
push({ op: "bootId" }, "the boot id is the one the rotation wrote");

/* making users --------------------------------------------------------- */
push({ op: "createUser", opts: { username: "  ", password: "secret12" } },
  "a username that is only spaces is no username");
push({ op: "createUser", opts: { username: "owner1", password: "secret12", role: "wizard" } },
  "an unknown role is refused");
push({ op: "createUser", opts: { username: "owner1", password: "secret12", is_owner: true, language: "fa" } },
  "the first owner is created");
push({ op: "createUser", opts: { username: "OWNER1", password: "secret12" } },
  "and the name is taken case-insensitively");
push({ op: "createUser", opts: { username: "owner2", password: "secret12", is_owner: true } },
  "a second owner is refused while the first is active");
push({ op: "createUser", opts: { username: "trader1", password: "secret12", role: "trader", gmail: "Trader1@Gmail.com" } },
  "a trader, whose gmail is folded to lower case");
push({ op: "createUser", opts: { username: "viewer1", password: "secret12", role: "viewer", identity_type: "phone", phone: "" } },
  "a viewer identified by phone takes the username as the number");
push({ op: "createUser", opts: { username: "longname", password: "secret12", display_name: "D".repeat(200) } },
  "a display name is cut to eighty");
push({ op: "createUser", opts: { username: "ownerish", password: "secret12", role: "viewer", is_owner: true } },
  "asking to be owner while one exists is refused before the role is looked at");

push({ op: "hasOwner" }, "now there is an owner");
push({ op: "firstRun" }, "and it is no longer a first run");
push({ op: "listUsers" }, "every user, in the public shape");
push({ op: "dbShape" }, "and the rows that were actually written");

/* looking users up ------------------------------------------------------ */
for (const [raw, tag] of [
  ["owner1", "by username"],
  ["OWNER1", "by username in the wrong case"],
  ["  owner1  ", "untrimmed - findByUsername does not trim"],
  ["trader1@gmail.com", "by gmail"],
  ["TRADER1@GMAIL.COM", "by gmail in upper case"],
  ["nobody", "by a name nobody has"],
  ["", "by nothing at all"],
  [null, "by null"],
  [{ value: "owner1" }, "by an identity object"],
  [{ value: "  owner1  " }, "an identity object IS trimmed"],
  [{ value: "" }, "an identity object with an empty value"],
  [["owner1"], "an array is an object but has no value property"],
  [{ value: "viewer1" }, "the phone user by the digits in the username"],
]) push({ op: "findByIdentity", raw }, `identity: ${tag}`);

for (const [name, tag] of [
  ["owner1", "the owner"],
  ["  owner1  ", "with spaces around it"],
  ["", "nothing"],
  [null, "null"],
]) push({ op: "findByUsername", name }, `username: ${tag}`);

/* logging in ------------------------------------------------------------ */
for (const [login, password, tag] of [
  ["owner1", "secret12", "the right password"],
  ["OWNER1", "secret12", "in the wrong case"],
  ["owner1", "secret13", "the wrong password"],
  ["owner1", "", "an empty password"],
  ["owner1", null, "no password at all"],
  ["nobody", "secret12", "a user who does not exist"],
  ["trader1@gmail.com", "secret12", "by gmail address"],
  ["", "secret12", "no login"],
  ["owner1", "secret12\ud83d", "a password with half an emoji on the end"],
]) push({ op: "authenticate", login, password }, `login: ${tag}`);

push({ op: "ownHashVerifies", id: "00000001-0000-4000-8000-000000000000", password: "secret12" },
  "each side's own stored hash accepts its own password and refuses another");

/* disabling, roles ------------------------------------------------------- */
const OWNER = "00000001-0000-4000-8000-000000000000";
const TRADER = "00000002-0000-4000-8000-000000000000";
push({ op: "findById", id: OWNER }, "the owner by id");
push({ op: "findById", id: TRADER }, "the trader by id");
push({ op: "setRole", id: TRADER, role: "admin", actor: { id: OWNER, username: "owner1" } },
  "the trader is promoted");
push({ op: "setRole", id: TRADER, role: "owner" },
  "but nobody can be promoted to owner through this door");
push({ op: "setRole", id: OWNER, role: "admin" },
  "and the owner cannot be demoted");
push({ op: "setRole", id: "nobody", role: "admin" },
  "a role change for a user who does not exist");
push({ op: "setDisabled", id: OWNER, disabled: true },
  "the owner cannot be disabled either");
push({ op: "updateLanguage", id: TRADER, language: "ar" }, "the language follows");
push({ op: "updateProfile", id: TRADER, patch: { display_name: "N".repeat(100), timezone: "Z".repeat(100) } },
  "a profile is cut to its limits");
push({ op: "updateProfile", id: TRADER, patch: {} }, "an empty patch keeps what was there");
push({ op: "updateProfile", id: TRADER, patch: { display_name: "" } },
  "an empty display name IS a value, because the test is != null");
push({ op: "updateProfile", id: TRADER, patch: { timezone: "" } },
  "but an empty timezone is not, because that test is truthiness");
push({ op: "attachChannel", id: TRADER, ident: { type: "gmail", value: "new@gmail.com" } },
  "attaching a gmail clears its verified flag");
push({ op: "markVerified", id: TRADER, type: "gmail" }, "and verifying sets it again");
push({ op: "attachChannel", id: TRADER, ident: { type: "wat", value: "x" } },
  "an unknown channel changes nothing");
push({ op: "markVerified", id: TRADER, type: "phone" }, "the phone flag is its own flag");

/* sessions and tokens ----------------------------------------------------- */
push({ op: "sessionHours" }, "the session length comes from the config");
push({ op: "verifyOwnToken", user: OWNER },
  "each side signs a token and accepts its own");
push({ op: "dbShape" }, "and a session row was written for it");

push({ op: "sign", user: OWNER, req: { headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "AURION/1.0" } } },
  "the token itself, byte for byte");
push({ op: "dbShape" }, "with the address and agent recorded against the session");

/* the token just signed is step-local, so the next few steps are driven
   through verifyOwnToken and through explicitly built payloads */
push({ op: "tokenValid", payload: null }, "a missing payload is not a session");
push({ op: "tokenValid", payload: {} }, "an empty payload is not a session");
push({ op: "tokenValid", payload: { sub: OWNER } }, "a payload with no jti is not a session");
push({ op: "tokenValid", payload: { sub: OWNER, jti: "nope", boot: "x" } },
  "a payload from another epoch is not a session");

push({ op: "verify", token: "" }, "an empty token");
push({ op: "verify", token: "abc" }, "a token that is not three parts");
push({ op: "verify", token: "a.b.c.d" }, "four parts is malformed too");
push({ op: "verify", token: "a.b.c" }, "three parts of nonsense");
push({ op: "verify", token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJhIjoxfQ." },
  "a token with no signature at all");
push({ op: "verify", token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJhIjoxfQ.notthesignature" },
  "a signature that is not the signature");
push({ op: "verify", token: "eyJhIjoxfQ.eyJiIjoyfQ.sig" }, "a header with no algorithm");

/* middleware, as a decision ------------------------------------------------ */
push({ op: "middleware", req: { headers: {} } }, "no token is a 401 asking for auth");
push({ op: "middleware", req: { headers: { authorization: "Bearer short" } } },
  "a token too short to be one is the same as no token");
push({ op: "middleware", req: { headers: { authorization: `Bearer ${LONG}` } } },
  "a token that is not a token at all");
push({ op: "optional", req: { headers: {} } }, "the optional gate lets an anonymous request through");
push({ op: "optional", req: { headers: { authorization: `Bearer ${LONG}` } } },
  "and swallows a bad token rather than failing");

for (const [user, roles, tag] of [
  [null, [], "nobody is not allowed"],
  [{ role: "viewer" }, [], "a viewer is not an admin"],
  [{ role: "admin" }, [], "an admin is"],
  [{ role: "owner" }, [], "and so is an owner by role"],
  [{ role: "viewer", is_owner: true }, [], "the owner flag beats the role list"],
  [{ role: "viewer", is_owner: 1 }, [], "and a one counts as the flag"],
  [{ role: "viewer", is_owner: 0 }, [], "a zero does not"],
  [{ role: "trader" }, ["trader"], "an explicit list"],
  [{ role: "trader" }, ["viewer"], "and a list that does not include them"],
  [{ role: null }, ["trader"], "a user with no role at all"],
]) push({ op: "requireRole", user, roles }, `role gate: ${tag}`);

/* revocation --------------------------------------------------------------- */
push({ op: "revokeSession", jti: null }, "revoking nothing is not an error");
push({ op: "revokeSession", jti: "00000011-0000-4000-8000-000000000000" }, "revoking a session");
push({ op: "revokeUserSessions", id: OWNER }, "revoking everything a user has");
push({ op: "dbShape" }, "and both are marked revoked with a time");
push({ op: "setDisabled", id: TRADER, disabled: true, actor: { id: OWNER, username: "owner1" } },
  "disabling a user revokes their sessions too");
push({ op: "authenticate", login: "trader1", password: "secret12" },
  "and a disabled user cannot log in even with the right password");
push({ op: "setDisabled", id: TRADER, disabled: false, actor: { id: OWNER, username: "owner1" } },
  "enabling them again");
push({ op: "authenticate", login: "trader1", password: "secret12" }, "and they are back");

/* passwords ----------------------------------------------------------------- */
push({ op: "setPassword", id: "nobody", current: "x", next: "longenough" }, "a password change for nobody");
push({ op: "setPassword", id: TRADER, current: "wrong", next: "short" },
  "a wrong current password is reported before the new one is judged");
push({ op: "setPassword", id: TRADER, current: "secret12", next: "short" }, "a new password under eight");
push({ op: "setPassword", id: TRADER, current: "secret12", next: "newsecret99" }, "and a good one");
push({ op: "authenticate", login: "trader1", password: "secret12" }, "the old password stops working");
push({ op: "authenticate", login: "trader1", password: "newsecret99" }, "and the new one works");
push({ op: "ownHashVerifies", id: TRADER, password: "newsecret99" },
  "each side's own new hash accepts its own new password");

/* two-factor ------------------------------------------------------------------ */
push({ op: "totpStart", id: "nobody" }, "enrolling a user who does not exist");
push({ op: "totpStart", id: TRADER }, "enrolling the trader");
push({ op: "totpRoundTrip", id: TRADER }, "each side makes a code from its own secret and confirms it");
push({ op: "totpConfirm", id: TRADER, code: "000000" }, "and a wrong code does not confirm it");
push({ op: "totpCheck", user: TRADER, code: "000000" }, "nor does it check out");
push({ op: "totpDisable", id: TRADER, code: "000000" },
  "a confirmed enrolment cannot be disabled with a wrong code");
push({ op: "totpRoundTripDisable", id: TRADER }, "but it can with a right one");
push({ op: "totpCheck", user: TRADER, code: "000000" }, "and now there is no secret to check against");

/* the five-minute ticket --------------------------------------------------------- */
push({ op: "issueTicket", user: OWNER }, "a ticket is issued");
push({ op: "peekTicket", ticket: "00000007-0000-4000-8000-000000000000" }, "and peeking does not consume it");
push({ op: "peekTicket", ticket: "00000007-0000-4000-8000-000000000000" }, "twice");
push({ op: "consumeTicket", ticket: "00000007-0000-4000-8000-000000000000" }, "consuming returns the user");
push({ op: "consumeTicket", ticket: "00000007-0000-4000-8000-000000000000" }, "and only once");
push({ op: "peekTicket", ticket: "not-a-ticket" }, "a ticket nobody issued");
push({ op: "issueTicket", user: OWNER }, "another ticket");
push({ op: "tick", ms: 5 * 60 * 1000 - 1 }, "just under five minutes later");
push({ op: "peekTicket", ticket: "00000008-0000-4000-8000-000000000000" }, "it is still good");
push({ op: "tick", ms: 2 }, "and a moment after five minutes");
push({ op: "peekTicket", ticket: "00000008-0000-4000-8000-000000000000" }, "it is gone");

/* settings ------------------------------------------------------------------------ */
push({ op: "publicSettings", row: null }, "settings for nothing are the defaults");
push({ op: "publicSettings", row: {} }, "and so is an empty row");
push({ op: "publicSettings", row: { prefs: '{"a":1}' } }, "prefs stored as a string are parsed");
push({ op: "publicSettings", row: { prefs: "not json" } }, "prefs that are not json become empty");
push({ op: "publicSettings", row: { prefs: "" } }, "an empty prefs string is an empty object");
push({ op: "publicSettings", row: { prefs: 7 } }, "prefs that are a number are not an object");
push({ op: "publicSettings", row: { prefs: ["a"] } }, "prefs that are an array survive, because arrays are objects");
push({ op: "publicSettings", row: { language: "", timezone: null, symbol: "XAUUSD" } },
  "empty and null fall back to the defaults, a real value does not");
push({ op: "getSettings", id: TRADER }, "the settings row as stored");
push({ op: "saveSettings", id: TRADER, patch: { language: "fa", symbol: "XAUUSD" } },
  "saving a patch");
push({ op: "saveSettings", id: TRADER, patch: { language: "zz" } },
  "a language the desk does not ship is kept in settings but not copied to the user row");
push({ op: "saveSettings", id: TRADER, patch: { symbol: null } },
  "a null in a patch means keep what was there");
push({ op: "saveSettings", id: TRADER, patch: { symbol: "" } },
  "but an empty string is a value and clears it");
push({ op: "findById", id: TRADER }, "and the user row followed only the shipped language");

/* the access log -------------------------------------------------------------------- */
push({ op: "logAccess", user: { id: OWNER, username: "owner1" }, action: "test", detail: "D".repeat(900), req: { headers: { "x-forwarded-for": "203.0.113.9" } } },
  "a log line, whose detail is cut to four hundred");
push({ op: "logAccess", user: null, action: null, detail: null, req: null },
  "a log line with nothing in it at all");
push({ op: "listAccess", limit: 2 }, "the two newest lines");
push({ op: "listAccess", limit: null }, "no limit means eighty");
push({ op: "listAccess", limit: 0 }, "a zero limit also means eighty");
push({ op: "listAccess", limit: "abc" }, "and so does nonsense");
push({ op: "listAccess", limit: 9999 }, "a huge limit is capped at three hundred");
push({ op: "listAccess", limit: -5 }, "a negative limit slices from the END");

/* the epoch ----------------------------------------------------------------------------- */
push({ op: "bootId" }, "the epoch before rotating");
push({ op: "rotateBoot" }, "rotating it");
push({ op: "bootId" }, "gives a new one");
push({ op: "dbShape" }, "and every live session was revoked by the rotation");
push({ op: "localOperator" }, "the local operator is a fixed shape, not a row");

/* ---- running both sides ------------------------------------------------- */

const job = { root: null, authScript: script };

function runJs() {
  const out = execFileSync(process.execPath, [RUNNER], {
    cwd: jsRoot,
    env: {
      ...process.env,
      AURION_ROOT: jsRoot,
      AURION_DATA_DIR: path.join(jsRoot, "data"),
      AURION_CONFIG_DIR: path.join(jsRoot, "config"),
      AURION_PY: process.execPath,
      AURION_FAKE_DB_MODE: "authdb",
      AURION_FAKE_DB_STATE: jsState,
      AURION_DATABASE_URL: "",
      DATABASE_URL: "",
      NODE_OPTIONS: `--require ${FAKE_DB}`,
      NODE_PATH: path.join(REPO, "backend", "node_modules"),
      AURION_JWT_SECRET: "",
      AURION_PARITY_REPO: REPO,
      AURION_PARITY_NOW: String(NOW),
    },
    input: JSON.stringify(job),
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out.toString("utf8"));
}

function runCs() {
  const res = spawnSync(EXE, [], {
    cwd: csRoot,
    env: {
      ...process.env,
      AURION_ROOT: csRoot,
      AURION_DATA_DIR: path.join(csRoot, "data"),
      AURION_CONFIG_DIR: path.join(csRoot, "config"),
      AURION_PY: process.execPath,
      AURION_FAKE_DB_MODE: "authdb",
      AURION_FAKE_DB_STATE: csState,
      AURION_DATABASE_URL: "",
      DATABASE_URL: "",
      NODE_OPTIONS: `--require ${FAKE_DB}`,
      NODE_PATH: path.join(REPO, "backend", "node_modules"),
      AURION_JWT_SECRET: "",
      AURION_PARITY_REPO: REPO,
      AURION_PARITY_NOW: String(NOW),
    },
    input: JSON.stringify({ ...job, root: csRoot }),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    console.error("FAIL the C# side exited " + res.status);
    console.error(String(res.stderr || "").slice(-2000));
    process.exit(1);
  }
  return JSON.parse(res.stdout.toString("utf8"));
}

const RUNNER = path.join(HERE, "_auth-runner.cjs");

const js = runJs().authScript;
if (process.env.AURION_DUMP) {
  for (let i = 0; i < tags.length; i++) console.error(i + " " + tags[i] + " => " + JSON.stringify(js[i]).slice(0, 220));
}
const cs = runCs().authScript;

/* ---- judging ------------------------------------------------------------- */

let failures = 0;
const failLines = [];
const fail = (what, why) => {
  failures++;
  const line = "FAIL " + what + (why ? "  \u2014 " + why : "");
  failLines.push(line);
  console.log(line);
};
/* On CI only the LAST 25 lines of output become annotations, and a
   hundred passing lines push every failure out of that window. So on
   CI the passes are counted and not printed; locally they are shown,
   because locally the whole run is readable. */
const QUIET = Boolean(process.env.CI);
let passes = 0;
const ok = (cond, what, why) => {
  if (!cond) { fail(what, why); return; }
  passes++;
  if (!QUIET) console.log("ok   " + what + (why ? "  \u2014 " + why : ""));
};
function die(message) {
  console.log("FAIL " + message);
  console.log("");
  console.log("auth parity: " + (failures + 1) + " failure(s).");
  process.exit(1);
}
function idx(tag) {
  const i = tags.indexOf(tag);
  if (i < 0) die("the harness asked for a step that is not in the script: " + tag);
  return i;
}
const at = (tag) => js[idx(tag)];

/* the whole transcript, step by step */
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

/* It has died once in CI with no verdict at all - the last line was
   an ok and then nothing - so the judging reports where it got to and
   says something even on a hard exit. */
process.on("uncaughtException", (e) => {
  console.log("FAIL the harness died outside any assertion  \u2014 " + (e && e.stack ? e.stack.slice(0, 600) : String(e)));
  process.exit(1);
});
process.on("exit", (code) => {
  if (code !== 0) console.log("-- auth parity ended at: " + section);
});
let section = "before judging";
const mark = (name) => { section = name; if (!QUIET) console.log("-- " + name); };

/* An assertion that throws is a failure like any other, and it has to
   say which step it was reading - a bare TypeError two thousand miles
   away in CI tells nobody anything. */
try {
  /* ---- and now what the answers have to MEAN -------------------------------- */

  const secret1 = at("and both sides derive it the same way from the same bytes");
  ok(typeof secret1 === "string" && secret1.length === 96,
    "the signing secret is 48 bytes of hex", `${String(secret1).length} characters`);
  ok(secret1 === at("and reading it twice does not change it"),
    "and reading it twice gives the same secret",
    "a secret that changed would invalidate every live session");

  ok(at("bcryptSafe: half an emoji on its own") !== "\ud83d",
    "a lone surrogate never reaches bcrypt",
    "hashing one aborts the process - this is the fix, in both languages");
  ok(JSON.stringify(at("bcryptSafe: a whole emoji is left alone")) === JSON.stringify([0xd83d, 0xdca9]),
    "but a whole emoji is untouched",
    "the guard must not mangle a password somebody actually uses");
  ok(JSON.stringify(at("bcryptSafe: a lone surrogate in the middle")) === JSON.stringify([0x61, 0xfffd, 0x62]),
    "and only the broken half is replaced, in place");

  mark("requests and tokens");
  ok(at("ip: the first hop of a forwarded chain") === "203.0.113.9",
    "only the first hop of a forwarded chain is recorded");
  ok(at("ip: x-forwarded-for wins") === "1.1.1.1",
    "and x-forwarded-for is preferred to x-real-ip");

  ok(at("token: a proper bearer token").length >= 20,
    "a long bearer token is accepted");
  ok(at("token: two tokens separated by a space are refused") === "",
    "a token containing whitespace is refused",
    "it is the shape of a header smuggling two values");
  ok(at("token: nineteen characters is still too short") === ""
     && at("token: twenty is the first length accepted") !== "",
    "and twenty characters is exactly the floor");

  mark("making users");
  ok(String(at("a username that is only spaces is no username")).startsWith("error:400:"),
    "a blank username is a 400, not a user");
  ok(String(at("a second owner is refused while the first is active")).startsWith("error:409:"),
    "a second owner is a 409",
    "the owner is the one account that cannot be duplicated");
  ok(String(at("asking to be owner while one exists is refused before the role is looked at")).startsWith("error:409:"),
    "and asking for owner is judged by the owner rule, not the role rule");
  ok(String(at("and the name is taken case-insensitively")).startsWith("error:409:"),
    "a username differing only in case is taken");

  const owner = at("the first owner is created");
  ok(owner && owner.is_owner === true && owner.role === "owner",
    "the first owner really is the owner", "is_owner and role both say so");
  ok(owner && !("password_hash" in owner),
    "and the public shape never carries the hash",
    "this object is what the HTTP layer returns to a browser");

  const trader = at("a trader, whose gmail is folded to lower case");
  ok(trader && trader.gmail === "trader1@gmail.com",
    "a gmail address is stored folded to lower case",
    "so the same address cannot be registered twice in two cases");

  const longname = at("a display name is cut to eighty");
  ok(longname && longname.display_name.length === 80,
    "a display name is cut to eighty characters");

  ok(at("identity: by gmail in upper case") !== null,
    "an identity lookup by gmail ignores case");
  ok(at("identity: an identity object IS trimmed") !== null
     && at("username: with spaces around it") === null,
    "an identity object is trimmed and a bare username is not",
    "the two lookups really do differ, and the port must keep the difference");
  ok(at("identity: an array is an object but has no value property") === null,
    "an array takes the object branch and then finds no value, so it matches nobody",
    "measured rather than assumed - typeof [] is \"object\", so it is NOT wrapped");

  mark("logging in");
  ok(at("login: the right password") !== null, "the right password gets in");
  ok(at("login: in the wrong case") !== null, "and the username is case insensitive");
  ok(at("login: the wrong password") === null, "the wrong one does not");
  ok(at("login: an empty password") === null, "nor does an empty one");
  ok(at("login: no password at all") === null, "nor none at all");
  ok(at("login: a password with half an emoji on the end") === null,
    "and half an emoji is refused rather than killing the process",
    "this is the vulnerability that started the port");

  const hashes = at("each side's own stored hash accepts its own password and refuses another");
  ok(hashes && hashes.right === true && hashes.wrong === false,
    "each side's own hash accepts its own password and refuses another");
  ok(hashes && hashes.cost === 12, "at cost 12", `cost ${hashes && hashes.cost}`);
  ok(hashes && hashes.length === 60, "and is a 60-character bcrypt string");

  mark("roles and profiles");
  ok(String(at("but nobody can be promoted to owner through this door")).startsWith("error:400:"),
    "owner is not a role anybody can be given");
  ok(String(at("and the owner cannot be demoted")).startsWith("error:403:"),
    "and the owner cannot be demoted");
  ok(String(at("the owner cannot be disabled either")).startsWith("error:403:"),
    "nor disabled", "there must always be a way back in");
  ok(at("a role change for a user who does not exist") === null,
    "a role change for a missing user is null, not an error");

  const prof = at("a profile is cut to its limits");
  ok(prof && prof.display_name.length === 80 && prof.timezone.length === 64,
    "a profile is cut to eighty and sixty-four");
  ok(at("an empty display name IS a value, because the test is != null").display_name === "",
    "an empty display name clears the field");
  ok(at("but an empty timezone is not, because that test is truthiness").timezone !== "",
    "an empty timezone does not, because that branch tests truthiness",
    "two fields, two different tests, in the same function");

  const attached = at("attaching a gmail clears its verified flag");
  ok(attached && attached.gmail === "new@gmail.com" && attached.gmail_verified === false,
    "attaching an address clears its verified flag",
    "otherwise anyone could inherit somebody else's verification");
  ok(at("and verifying sets it again").gmail_verified === true,
    "and verifying sets it again");
  ok(at("the phone flag is its own flag").phone_verified === true
     && at("the phone flag is its own flag").gmail_verified === true,
    "the two channels are verified independently");

  mark("sessions and jwt");
  ok(at("the session length comes from the config") === 9,
    "the session length comes from the config, not a constant");

  const signed = at("each side signs a token and accepts its own");
  ok(signed && signed.parts === 3, "a signed token has three parts");
  ok(signed && signed.accepted === true, "and each side accepts the token it signed");
  ok(signed && signed.exp_minus_iat === 9 * 3600,
    "which expires exactly the configured number of hours later",
    `${signed && signed.exp_minus_iat} seconds`);
  ok(signed && signed.owner === true, "and carries the owner flag as a boolean");

  const token = at("the token itself, byte for byte");
  ok(typeof token === "string" && token.split(".").length === 3,
    "the token both sides produced is the same token",
    "same clock, same jti, same secret, same bytes");

  ok(at("a missing payload is not a session") === null
     && at("an empty payload is not a session") === null
     && at("a payload with no jti is not a session") === null
     && at("a payload from another epoch is not a session") === null,
    "a payload missing anything is not a session");

  for (const tag of [
    "an empty token", "a token that is not three parts", "four parts is malformed too",
    "three parts of nonsense", "a token with no signature at all",
    "a signature that is not the signature", "a header with no algorithm",
  ]) {
    ok(String(at(tag)).startsWith("error:"), `${tag} is refused`);
  }
  ok(String(at("a signature that is not the signature")).includes("signature"),
    "and a forged signature says so",
    "auth.js reads this message to choose between invalid_token and token_expired");

  mark("middleware");
  ok(at("no token is a 401 asking for auth").status === 401
     && at("no token is a 401 asking for auth").error === "auth_required",
    "no token is a 401 asking for auth");
  ok(at("a token that is not a token at all").error === "invalid_token",
    "and nonsense in the header is an invalid token, not an expired one");
  ok(Object.keys(at("the optional gate lets an anonymous request through")).length === 0,
    "the optional gate attaches nothing to an anonymous request");
  ok(Object.keys(at("and swallows a bad token rather than failing")).length === 0,
    "and swallows a bad token rather than failing the request");

  ok(at("role gate: nobody is not allowed").status === 401, "the role gate wants a user first");
  ok(at("role gate: a viewer is not an admin").status === 403, "a viewer is not an admin");
  ok(at("role gate: an admin is").status === 0, "an admin is");
  ok(at("role gate: the owner flag beats the role list").status === 0,
    "and the owner flag beats every list");
  ok(at("role gate: a zero does not").status === 403,
    "but a zero in that flag is not an owner");
  ok(at("role gate: a user with no role at all").status === 403,
    "a user with no role is refused rather than defaulting");

  const afterRevoke = at("and both are marked revoked with a time");
  ok(afterRevoke.sessions.every((s) => Number(s.revoked) === 1 && s.revoked_at),
    "a revoked session carries both the flag and the time",
    "the time is what makes an audit possible");

  mark("revocation and passwords");
  ok(at("and a disabled user cannot log in even with the right password") === null,
    "a disabled user cannot log in with the right password");
  ok(at("and they are back") !== null, "and enabling them lets them back in");

  ok(at("a password change for nobody").error === "missing",
    "a password change for a missing user says so");
  ok(at("a wrong current password is reported before the new one is judged").error === "invalid",
    "a wrong current password is reported even when the new one is also bad",
    "the caller is never told which of the two was the problem");
  ok(at("a new password under eight").error === "weak_password",
    "a new password under eight characters is refused");
  ok(at("and a good one").ok === true, "and a good one is accepted");
  ok(at("the old password stops working") === null && at("and the new one works") !== null,
    "changing the password really changes the password");

  mark("two factor");
  ok(at("enrolling a user who does not exist").error === "missing",
    "enrolling a user who does not exist");
  const enrol = at("enrolling the trader");
  ok(enrol.ok === true && /32 base32 chars/.test(enrol.secret),
    "an enrolment issues a 32-character base32 secret",
    enrol.secret);
  ok(typeof enrol.otpauth === "string" && enrol.otpauth.startsWith("otpauth://totp/"),
    "with an otpauth url around it");
  ok(enrol.otpauth.includes("<secret>"),
    "and the url carries that same secret and no other",
    "the harness replaced it, so this proves the two agree about which secret is in the url");
  const round = at("each side makes a code from its own secret and confirms it");
  ok(round.digits === 6, "a code is six digits");
  ok(round.confirmed === true && round.enabled === true,
    "and each side's own code confirms its own enrolment",
    "the secret is wrapped with the signing secret, so this exercises the whole round trip");
  ok(at("and a wrong code does not confirm it").error === "totp",
    "a wrong code does not confirm an enrolment");
  ok(at("nor does it check out") === false, "and does not check out");
  ok(at("a confirmed enrolment cannot be disabled with a wrong code").error === "totp",
    "a confirmed enrolment cannot be turned off with a wrong code",
    "otherwise the second factor would be one request away from gone");
  ok(at("but it can with a right one").disabled === true,
    "and a right one turns it off");
  ok(at("and now there is no secret to check against") === false,
    "and the secret is really gone afterwards");

  mark("tickets");
  ok(at("and peeking does not consume it") !== null
     && at("twice") !== null,
    "peeking at a ticket does not consume it");
  ok(at("consuming returns the user") !== null && at("and only once") === null,
    "consuming it does, exactly once");
  ok(at("a ticket nobody issued") === null, "and an invented ticket is nothing");
  ok(at("it is still good") !== null, "a ticket just under five minutes old is still good");
  ok(at("it is gone") === null, "and a moment past five minutes it is not",
    "the window is five minutes, measured at both edges");

  ok(at("prefs stored as a string are parsed").prefs.a === 1,
    "prefs stored as a json string come back as an object");
  ok(Object.keys(at("prefs that are not json become empty").prefs).length === 0,
    "and prefs that are not json become empty rather than throwing");
  ok(Array.isArray(at("prefs that are an array survive, because arrays are objects").prefs),
    "an array survives the object test, because in JavaScript it is one",
    "measured");
  ok(at("empty and null fall back to the defaults, a real value does not").language === "en"
     && at("empty and null fall back to the defaults, a real value does not").timezone === "Asia/Tehran"
     && at("empty and null fall back to the defaults, a real value does not").symbol === "XAUUSD",
    "empty and null fall back to the defaults and a real value does not");

  ok(at("saving a patch").symbol === "XAUUSD", "a saved patch comes back");
  ok(at("a null in a patch means keep what was there").symbol === "XAUUSD",
    "a null in a patch keeps what was there");
  ok(at("but an empty string is a value and clears it").symbol === "",
    "and an empty string clears it",
    "null and empty are different instructions");
  ok(at("and the user row followed only the shipped language").language === "fa",
    "the user row followed the shipped language and ignored the one that is not shipped",
    "settings may hold anything; the user row holds only what the desk can render");

  mark("the access log");
  const twoNewest = at("the two newest lines");
  ok(twoNewest.length === 2, "a limit of two gives two lines");
  ok(twoNewest[0].detail.length <= 400,
    "and a long detail was cut to four hundred before it was stored",
    `${twoNewest[0].detail.length} characters`);
  ok(at("no limit means eighty").length <= 80 && at("a zero limit also means eighty").length <= 80
     && at("and so does nonsense").length <= 80,
    "an absent, zero or nonsense limit all mean eighty");
  const neg = at("a negative limit slices from the END");
  const all = at("no limit means eighty");
  ok(Array.isArray(neg) && neg.length === Math.max(0, all.length - 5),
    "a negative limit is handed to slice, which reads it as an offset from the end",
    "nobody meant that, but both sides do it, so the desk and its replacement still agree");

  mark("the epoch");
  const before = at("the epoch before rotating");
  const after = at("gives a new one");
  ok(before !== after && typeof after === "string" && after.length === 32,
    "rotating the epoch gives a different sixteen-byte id");
  const rotated = at("and every live session was revoked by the rotation");
  ok(rotated.sessions.every((s) => Number(s.revoked) === 1),
    "and every live session is revoked by it",
    "that is what makes a restart log everybody out");

  const local = at("the local operator is a fixed shape, not a row");
  ok(local.id === "local" && local.is_owner === true && local.created === null,
    "the local operator is a fixed object with no row behind it");


} catch (e) {
  fail("the assertions ran to the end",
    "threw at " + (e && e.message ? e.message : String(e)));
  for (let i = 0; i < tags.length; i++) {
    if (JSON.stringify(js[i]) !== JSON.stringify(cs[i])) {
      console.log("   step " + (i + 1) + " " + tags[i]
        + " JS " + JSON.stringify(js[i]).slice(0, 200)
        + " C# " + JSON.stringify(cs[i]).slice(0, 200));
    }
  }
}

console.log("");
if (failures) {
  /* CI turns only the last 25 lines into annotations, so the
     failures are repeated here where they can be seen. */
  console.log("FAILURES:");
  for (const line of failLines.slice(0, 12)) console.log(line.slice(0, 900));
  console.log(`auth parity: ${failures} failure(s).`);
  process.exit(1);
}
console.log(`auth parity: the C# matches the JavaScript - ${script.length} steps, ${passes} assertions.`);
