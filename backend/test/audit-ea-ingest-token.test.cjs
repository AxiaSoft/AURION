"use strict";
/* Audit - the EA ingest feed. Covers S-006 (Critical).
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-006; passes once it is fixed.
 *
 *   cd backend && node test/audit-ea-ingest-token.test.cjs
 *
 * This boots the real desk on a spare port with a real data dir and drives
 * /api/ea/ingest over a real socket. The engine port is pointed at a closed
 * port on purpose: a request that gets as far as the proxy answers
 * engine_offline, which is how an ACCEPTED post is distinguished from a
 * REFUSED one without needing a live engine. 401 = refused before the proxy;
 * 503 engine_offline = the desk was willing to forward it.
 *
 * Why a second token at all, and what this does NOT cover: MQL5 file access
 * is sandboxed to the terminal's own Files folders, so the expert cannot read
 * data/engine.token - which is exactly why this path sat in OPEN_PATHS. The
 * engine mints data/ea.token and drops a copy into the inbox folders the
 * expert can read. That closes the NETWORK channel only. The loopback TCP
 * socket and the file inbox stay trusted-because-the-account-is-trusted:
 * anything able to read the drop file could use those channels anyway.
 */
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

const REPO = path.resolve(__dirname, "..", "..");
const INDEX = path.join(REPO, "backend", "src", "index.js");
const EA_SRC = path.join(REPO, "engine", "ea", "AurionBridge.mq5");
const PY_TOKEN = path.join(REPO, "engine", "aurion", "api", "eatoken.py");
const PY_SERVER = path.join(REPO, "engine", "aurion", "api", "server.py");
const PY_BRIDGE = path.join(REPO, "engine", "aurion", "mt5", "bridge.py");

const TOKEN = "s006-test-ea-token";
const DESK_PORT = 8191;
const DEAD_ENGINE_PORT = 18999; // nothing listens here, deliberately

function post(opts) {
  return new Promise((resolve) => {
    const body = JSON.stringify({
      type: "tick", chart_id: "1", symbol: "XAUUSD", bid: 1, ask: 2,
    });
    const req = http.request({
      host: "127.0.0.1", port: DESK_PORT, method: "POST",
      path: opts.path || "/api/ea/ingest",
      headers: Object.assign(
        { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
        opts.headers || {},
      ),
    }, (res) => {
      let buf = "";
      res.on("data", (c) => { buf += c; });
      res.on("end", () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on("error", (e) => resolve({ status: 0, body: String(e.message) }));
    req.write(body);
    req.end();
  });
}

function startDesk(dataDir) {
  const child = spawn(process.execPath, [INDEX], {
    cwd: REPO,
    env: Object.assign({}, process.env, {
      AURION_DATA_DIR: dataDir,
      AURION_ENGINE_PORT: String(DEAD_ENGINE_PORT),
      PORT: String(DESK_PORT),
      AURION_PORT: String(DESK_PORT),
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});
  return child;
}

async function waitUp(child) {
  for (let i = 0; i < 100; i++) {
    const r = await post({ headers: { "x-aurion-ea-token": TOKEN } });
    if (r.status !== 0) return true;
    if (child.exitCode !== null) return false;
    await new Promise((r2) => setTimeout(r2, 200));
  }
  return false;
}

function accepted(r) {
  // The desk was willing to forward it: either it reached the dead engine,
  // or (on a repo where the route does not exist) it 404s - which is not a
  // refusal of the credential and must not be read as one.
  return r.status === 503 || /engine_offline|ECONNREFUSED/.test(r.body);
}

(async () => {
  /* ---- Static half: the four files that have to agree ---- */
  const idx = fs.readFileSync(INDEX, "utf8");
  const ea = fs.existsSync(EA_SRC) ? fs.readFileSync(EA_SRC, "utf8") : "";

  check("engine has an eatoken module", fs.existsSync(PY_TOKEN));
  const pyt = fs.existsSync(PY_TOKEN) ? fs.readFileSync(PY_TOKEN, "utf8") : "";
  check("engine compares the token in constant time",
    /hmac\.compare_digest/.test(pyt));
  check("engine mints a token rather than shipping a default",
    /secrets\.token_urlsafe/.test(pyt) && !/["']changeme|["']aurion["']\s*#\s*default/.test(pyt));

  const srv = fs.existsSync(PY_SERVER) ? fs.readFileSync(PY_SERVER, "utf8") : "";
  const ingest = srv.slice(srv.indexOf('post("/v1/ea/ingest"'));
  check("engine /v1/ea/ingest handler checks a token",
    /eatoken\.matches/.test(ingest.slice(0, 2000)),
    "the handler must not trust the socket alone");
  check("engine still accepts the desk's own engine token",
    /localauth\.matches/.test(ingest.slice(0, 2000)),
    "the desk proxies with x-aurion-token; breaking that breaks the desk");

  const br = fs.existsSync(PY_BRIDGE) ? fs.readFileSync(PY_BRIDGE, "utf8") : "";
  check("the bridge publishes the token where the expert can read it",
    /def publish_ea_token/.test(br) && /_inbox_dirs\(\)/.test(br));
  check("the bridge publishes it at startup, not only on demand",
    /publish_ea_token\(\)/.test(br.slice(br.indexOf("def start"))));

  check("the expert presents the token in a header",
    /X-Aurion-EA-Token/i.test(ea));
  check("the expert has a query fallback for the header-less WebRequest form",
    /ea_token=/.test(ea),
    "the 5-arg WebRequest overload sends no headers");
  check("the expert reads the drop file from its own sandbox",
    /aurion_token\.txt/.test(ea) && /FILE_COMMON/.test(ea));

  check("the desk compares the token in constant time",
    /timingSafeEqual/.test(idx));
  check("the desk refuses with 401 rather than a silent drop",
    /401[\s\S]{0,200}unauthorized|unauthorized[\s\S]{0,200}401/.test(idx));
  check("there is a documented opt-out for pre-upgrade experts",
    /AURION_EA_AUTH/.test(idx) && /AURION_EA_AUTH/.test(pyt));

  /* ---- Live half: the desk proxy, two credentials ---- */
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "s006-"));
  fs.writeFileSync(path.join(dataDir, "ea.token"), TOKEN + "\n");
  const child = startDesk(dataDir);
  try {
    const up = await waitUp(child);
    check("desk under test came up", up, "cannot run the live half");
    if (up) {
      const anon = await post({});
      check("anonymous POST /api/ea/ingest is refused with 401",
        anon.status === 401,
        `got ${anon.status} ${anon.body.slice(0, 120)}`);
      check("the refusal does not leak the token",
        !anon.body.includes(TOKEN), anon.body.slice(0, 120));

      const wrong = await post({ headers: { "x-aurion-ea-token": "wrong-token" } });
      check("a wrong token is refused with 401",
        wrong.status === 401, `got ${wrong.status}`);

      const short = await post({ headers: { "x-aurion-ea-token": TOKEN.slice(0, 5) } });
      check("a truncated token is refused (length is not a shortcut to equal)",
        short.status === 401, `got ${short.status}`);

      // Honest-path checks: a fix that just breaks the feed is not a fix.
      const good = await post({ headers: { "x-aurion-ea-token": TOKEN } });
      check("a correctly tokened POST is still forwarded to the engine",
        accepted(good), `got ${good.status} ${good.body.slice(0, 120)}`);

      const q = await post({ path: `/api/ea/ingest?ea_token=${encodeURIComponent(TOKEN)}` });
      check("the query-string form is accepted too (header-less WebRequest)",
        accepted(q), `got ${q.status} ${q.body.slice(0, 120)}`);
    }
  } finally {
    child.kill("SIGKILL");
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\n${ok} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})();
