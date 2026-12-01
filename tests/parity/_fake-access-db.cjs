/* A stand-in for the Python interpreter that runs access_db.py.
 *
 * The point of this file is that it is NOT a mock. Both implementations
 * really spawn it, really put arguments on its command line, really
 * write to its stdin, and really read its stdout - and it reports back
 * exactly what it was given. The harness then compares the two
 * accounts.
 *
 * That matters because the thing being checked IS the protocol. The
 * contract with access_db.py is: these arguments, in this order, with
 * sql and parameters on STDIN and never in argv, with the database URL
 * in the environment under this name. A mocked transport would have
 * proved only that both sides can call a function.
 *
 * Driven by AURION_FAKE_DB_MODE, so one script covers answering
 * normally, answering badly, and not answering at all.
 *
 * It is reached by pointing AURION_PY at node and putting this file
 * in NODE_OPTIONS as --require. Both implementations then spawn an
 * interpreter, hand it the REAL access_db.py path, the database file
 * and the command exactly as they would in production, and this module
 * runs and answers before node ever opens the Python file. Nothing is
 * special-cased inside either implementation, and it behaves the same
 * on Windows, where a shell wrapper or a shebang would not.
 */
const fs = require("node:fs");

const mode = process.env.AURION_FAKE_DB_MODE || "ok";
/* process.argv is [node, <access_db.py>, <database file>, <command>,
   ...]. The interpreter itself is argv[0]; the script it was told to
   run is argv[1]; everything after that is what the desk chose. */
const script = process.argv[1] || "";
const argv = process.argv.slice(2);

/* --require applies to EVERY node process started from this
   environment, including the harness's own helpers. Only the one that
   was actually asked to run access_db.py is the one pretending to be
   an interpreter; anything else must load this module and do
   nothing. */
if (!/access_db\.py$/.test(script)) {
  module.exports = {};
} else {

let stdin = "";
try {
  stdin = fs.readFileSync(0, "utf8");
} catch {
  stdin = "";
}

/* argv is [access_db, cmd, ...extra] - this file IS access_db.py, so
   the interpreter consumed the first one. Reported as given,
   with the two absolute paths reduced to their basenames so the answer
   does not depend on which temporary directory this run happened to
   get - the harness checks the paths separately and on purpose. */
const base = (p) => String(p).split(/[\\/]/).pop();
const seen = {
  script: base(script),
  argv: [base(argv[0]), ...argv.slice(1)],
  stdin,
  /* Only the variables the contract is about. Reporting the whole
     environment would make this fail for unrelated reasons. */
  env: {
    AURION_DATABASE_URL: process.env.AURION_DATABASE_URL ?? null,
    DATABASE_URL: process.env.DATABASE_URL ?? null,
  },
};

/* Some callers discard the answer entirely - notify.dismiss returns
   {ok:true} and nothing else - so what went over the wire is also
   appended to a log the harness can read back. Each side writes its
   own. */
if (process.env.AURION_WIRE_LOG) {
  try { fs.appendFileSync(process.env.AURION_WIRE_LOG, JSON.stringify(seen) + "\n"); } catch {}
}

const cmd = argv[1] || "";

const answer = (obj) => {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
};
/* ------------------------------------------------------------------
   "authdb": a tiny, honest store.

   auth.js reads every user and session out of db.snapshot(), which is
   refilled by a real `dump` after every write, so a stand-in that
   answered with fixed rows could not exercise a single stateful path -
   not a login, not a revocation, not a disabled account. This mode
   keeps the rows in a JSON file (each side gets its OWN file; they are
   compared, never shared) and applies the closed set of statements
   auth.js actually issues. Anything it does not recognise is recorded
   verbatim and changes nothing, so an unexpected statement shows up as
   a divergence rather than being silently swallowed.
------------------------------------------------------------------ */
const STATE = process.env.AURION_FAKE_DB_STATE || "";

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE, "utf8")); }
  catch { return { users: [], sessions: [], access_log: [], settings: {}, user_settings: {}, unknown: [] }; }
}
function saveState(st) {
  try { fs.writeFileSync(STATE, JSON.stringify(st), "utf8"); } catch {}
}

function applySql(st, sql, params) {
  const p = Array.isArray(params) ? params.slice() : [];
  const one = String(sql).replace(/\s+/g, " ").trim();
  let m;

  if (/^INSERT INTO users/i.test(one)) {
    const [id, username, identity_type, password_hash, language, role, is_owner,
           created, updated, display_name, gmail, phone, gmail_verified, phone_verified] = p;
    st.users.push({
      id, username, identity_type, password_hash, language, role, is_owner,
      disabled: 0, created, updated, last_login: null, display_name, gmail, phone,
      gmail_verified, phone_verified, totp_secret: "", totp_enabled: 0, timezone: "Asia/Tehran",
    });
    return 1;
  }

  if (/^INSERT OR REPLACE INTO settings/i.test(one)) {
    st.settings[p[0]] = p[1];
    return 1;
  }

  if (/^INSERT INTO sessions/i.test(one)) {
    const [id, user_id, boot_id, issued, expires, ip, user_agent] = p;
    st.sessions.push({ id, user_id, boot_id, issued, expires, revoked: 0, revoked_at: null, ip, user_agent });
    return 1;
  }

  if (/^INSERT INTO access_log/i.test(one)) {
    const [ts, user_id, username, action, detail, ip] = p;
    /* newest first, which is the order a real dump hands back */
    st.access_log.unshift({ ts, user_id, username, action, detail, ip });
    return 1;
  }

  if ((m = /^UPDATE users SET (.+) WHERE id = \?$/i.exec(one))) {
    const sets = m[1].split(",").map((x) => x.trim());
    const id = p[p.length - 1];
    const vals = p.slice(0, p.length - 1);
    let n = 0;
    for (const u of st.users) {
      if (u.id !== id) continue;
      let vi = 0;
      for (const set of sets) {
        const [col, rhs] = set.split("=").map((x) => x.trim());
        u[col] = rhs === "?" ? vals[vi++] : rhs.replace(/^'(.*)'$/, "$1");
      }
      n++;
    }
    return n;
  }

  if (/^UPDATE sessions SET revoked = 1/i.test(one)) {
    const when = p[0];
    let n = 0;
    const byId = / WHERE id = \? AND revoked = 0$/i.test(one);
    const byUser = / WHERE user_id = \? AND revoked = 0$/i.test(one);
    for (const s2 of st.sessions) {
      if (Number(s2.revoked) === 1) continue;
      if (byId && s2.id !== p[1]) continue;
      if (byUser && s2.user_id !== p[1]) continue;
      s2.revoked = 1;
      s2.revoked_at = when;
      n++;
    }
    return n;
  }

  st.unknown.push({ sql: one, params: p });
  return 0;
}

if (mode === "authdb") {
  const st = loadState();
  let body = {};
  try { body = stdin ? JSON.parse(stdin) : {}; } catch { body = {}; }

  switch (cmd) {
    case "init":
      saveState(st);
      answer({ ok: true, driver: "sqlite", seen });
      break;
    case "dump":
      answer({
        ok: true, driver: "sqlite",
        users: st.users, sessions: st.sessions,
        settings: st.settings, access_log: st.access_log, seen,
      });
      break;
    case "exec": {
      const changes = applySql(st, body.sql, body.params);
      saveState(st);
      answer({ ok: true, changes, seen });
      break;
    }
    case "query":
      answer({ ok: true, rows: [], seen });
      break;
    case "get_settings":
      answer({ ok: true, row: st.user_settings[argv[2]] ?? null, seen });
      break;
    case "put_settings": {
      let payload = {};
      try { payload = JSON.parse(argv[3] || "{}"); } catch { payload = {}; }
      const row = Object.assign({}, st.user_settings[argv[2]] || {}, payload,
        { user_id: argv[2], updated: "2026-10-05T12:00:00.000Z" });
      st.user_settings[argv[2]] = row;
      saveState(st);
      answer({ ok: true, row, seen });
      break;
    }
    default:
      answer({ ok: true, seen });
      break;
  }
}


switch (mode) {
  case "silent":
    /* Nothing on stdout, something on stderr: the shape of an
       interpreter that could not import its own dependencies. */
    process.stderr.write("ModuleNotFoundError: No module named 'psycopg'\n");
    process.exit(3);
    break;

  case "silentquiet":
    /* Nothing on either pipe. The error has to be built from the exit
       code alone. */
    process.exit(7);
    break;

  case "garbage":
    process.stdout.write("Traceback (most recent call last):\n  File \"access_db.py\"\n");
    process.exit(0);
    break;

  case "notok":
    answer({ ok: false, error: "could not connect to the configured database" });
    break;

  case "notokquiet":
    answer({ ok: false });
    break;

  case "nullout":
    process.stdout.write("null");
    process.exit(0);
    break;

  case "urlfails":
    /* A configured database that refuses, and a sqlite that does not -
       which is the whole reason init() has a fall back. */
    if (cmd === "init" && process.env.AURION_DATABASE_URL) {
      answer({ ok: false, error: "connection refused: " + process.env.AURION_DATABASE_URL });
    }
    break;

  default:
    break;
}

switch (cmd) {
  case "init":
    answer({ ok: true, driver: process.env.AURION_DATABASE_URL ? "postgres" : "sqlite", seen });
    break;
  case "dump":
    answer({
      ok: true,
      driver: process.env.AURION_DATABASE_URL ? "postgres" : "sqlite",
      users: [{ id: "u1", username: "trader" }],
      sessions: [{ id: "s1" }],
      settings: { theme: "dark", empty: "", zero: 0, no: false, nul: null, count: 3 },
      access_log: [{ at: "2026-10-01T00:00:00Z" }],
      seen,
    });
    break;
  case "query":
    /* The notification harness needs a query that answers with no
       rows (so push() inserts) and one that answers with a row (so it
       de-duplicates, and so list() has something to hand back). The
       report from this stand-in rides along INSIDE the row, because
       query() returns only the rows and discards everything else. */
    if (mode === "rows0") answer({ ok: true, rows: [], seen });
    /* A payments row, pending or already paid, so the billing harness
       can drive the callback without a database. */
    if (mode === "payrow" || mode === "paidrow") {
      const paid = mode === "paidrow";
      answer({ ok: true, rows: [{
        id: "p1", user_id: "u1", plan: "m1", amount: 1000000, currency: "IRR",
        provider: "zarinpal", authority: "A1", ref_id: paid ? "555" : null,
        status: paid ? "paid" : "pending", created: "2026-10-01T00:00:00.000Z",
        updated: "2026-10-01T00:00:00.000Z", paid_at: paid ? "2026-10-02T00:00:00.000Z" : null,
        fail_reason: null, key_prefix: paid ? "AURION-KEY-0\u2026" : null, key_hash: null,
      }], seen });
    }
    if (mode === "rows1") answer({ ok: true, rows: [{ id: "n1", seen }], seen });
    answer({ ok: true, rows: [{ echoed: true }, { seen }], seen });
    break;
  case "exec":
    answer({ ok: true, changes: 1, seen });
    break;
  case "info":
    answer({
      ok: true,
      driver: "sqlite",
      wanted: process.env.AURION_DATABASE_URL ? "postgres" : "",
      url_set: Boolean(process.env.AURION_DATABASE_URL || process.env.DATABASE_URL),
      seen,
    });
    break;
  case "get_settings":
    answer({ ok: true, row: argv[2] ? { user_id: argv[2], payload: "{}" } : null, seen });
    break;
  case "put_settings":
    answer({ ok: true, row: { user_id: argv[2] || "", payload: argv[3] ?? null }, seen });
    break;
  default:
    answer({ ok: true, seen });
    break;
}
}
