/* The JavaScript side of the desk parity run.
 *
 * Nothing here is a mock of the desk. The real backend/src/index.js is
 * loaded with AURION_DESK_EMBED=1 - which holds back only the things
 * that reach outside the process, never a route or a decision - and
 * put on a port of its own. The requests go over a real socket.
 *
 * The engine is a real HTTP server too, answering from a script, so
 * engine.js runs for real on both sides: its timeouts, its liveness
 * window and its engine_offline / engine_busy answers are the
 * production ones.
 */
"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

/* The desk writes to the console - a boot line, a shutdown line - and
   this process answers on stdout. They are not allowed to share it. */
console.log = (...parts) => process.stderr.write(parts.join(" ") + "\n");

const REPO = process.env.AURION_PARITY_REPO;
const job = JSON.parse(fs.readFileSync(0, "utf8"));

/* The engine, as far as the desk can tell. One scripted reply per
   path, plus a log of everything that was asked. */
const engineCalls = [];
let engineScript = {};
let engineDown = false;

const engineServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const bare = req.url.split("?")[0];
    engineCalls.push({
      method: req.method,
      url: req.url,
      body: body.length > 600 ? body.slice(0, 600) + "..." : body,
      auth: req.headers.authorization ? "bearer" : "",
    });
    const hit = engineScript[req.method + " " + req.url] || engineScript[req.method + " " + bare]
      || engineScript[bare] || null;
    if (hit && hit.hang) return; /* a request that outruns its timeout */
    const payload = hit ? hit.body : { ok: true, data: {} };
    const code = hit && hit.status ? hit.status : 200;
    const text = JSON.stringify(payload);
    res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
    res.end(text);
  });
});

function startAll(next) {
  engineServer.listen(0, "127.0.0.1", () => {
    const enginePort = engineServer.address().port;
    /* The desk reads the engine's port out of the config, so it is
       written before the modules that cache it are loaded. */
    const cfgFile = path.join(process.env.AURION_CONFIG_DIR, "aurion.json");
    const live = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    live.engine = Object.assign({}, live.engine, { host: "127.0.0.1", port: enginePort });
    live.backend = Object.assign({}, live.backend, { host: "127.0.0.1", port: 0 });
    fs.writeFileSync(cfgFile, JSON.stringify(live, null, 2));

    process.env.AURION_DESK_EMBED = "1";
    const desk = require(process.env.AURION_DESK_MOD || path.join(REPO, "backend/src/index.js"));
    desk.server.listen(0, "127.0.0.1", () => next(desk, desk.server.address().port));
  });
}

/* A request, and everything about the answer that is the desk's doing.
   The headers Node adds for every reply - Date, Connection, the
   transfer framing - say nothing about this port and are left out. */
const IGNORED = new Set(["date", "connection", "keep-alive", "transfer-encoding", "content-length", "etag", "last-modified"]);

function ask(port, step, cb) {
  const headers = Object.assign({}, step.headers || {});
  let payload;
  if (step.body !== undefined && step.body !== null) {
    payload = typeof step.body === "string" ? step.body : JSON.stringify(step.body);
    if (!headers["Content-Type"] && step.raw !== true) headers["Content-Type"] = "application/json";
  }
  const req = http.request({
    host: "127.0.0.1",
    port,
    method: step.method || "GET",
    path: step.path,
    headers,
    /* long enough to outlast the desk's own patience with the engine
       (25 s, then a health check), so a timeout here is always the
       desk's decision and never the harness's */
    timeout: 60000,
  }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      const buf = Buffer.concat(chunks);
      const got = {};
      for (const k of Object.keys(res.headers).sort()) {
        if (IGNORED.has(k)) continue;
        got[k] = String(res.headers[k]);
      }
      let parsed;
      const text = buf.toString("utf8");
      try { parsed = JSON.parse(text); }
      catch { parsed = { _text: text.length > 400 ? text.slice(0, 400) + "..." : text }; }
      /* Some answers are enormous and say the same thing a hundred
         times over - a language pack is four thousand strings. The
         step names the part of it that is the question. */
      if (step.pick) {
        let node = parsed;
        for (const seg of String(step.pick).split(".")) {
          node = node && typeof node === "object" ? node[seg] : undefined;
        }
        parsed = { _picked: node === undefined ? null : node, _keys: parsed && parsed.data
          ? Object.keys(parsed.data).length : 0 };
      }
      cb({ status: res.statusCode, headers: got, body: parsed });
    });
  });
  req.on("timeout", () => { req.destroy(new Error("client timeout")); });
  req.on("error", (e) => cb({ status: 0, headers: {}, body: "error:" + e.message }));
  if (payload !== undefined) req.write(payload);
  req.end();
}

/* Tokens, ids, timestamps and random secrets differ between two runs of
   two different products. What they are is never the question; that
   there is one, and what shape it has, is. */
function scrub(v, key) {
  /* the one number that is a fact about the process rather than about
     the answer */
  if (key === "pid") return "<pid>";
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    let s = v;
    s = s.replace(/^eyJ[A-Za-z0-9_\-]*\.[A-Za-z0-9_\-]*\.[A-Za-z0-9_\-]*$/, "<jwt>");
    s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>");
    s = s.replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/g, "<iso>");
    /* the same instant inside a workbook's filename, where the colons
       and the dot have been turned into dashes */
    s = s.replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z/g, "<iso>");
    const root = String(process.env.AURION_ROOT).split("\\").join("/");
    s = s.split("\\").join("/").split(root).join("<root>");
    return s;
  }
  if (Array.isArray(v)) return v.map((e) => scrub(e));
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = scrub(v[k], k);
    return out;
  }
  return v;
}

startAll((desk, port) => {
  const answers = [];
  let token = "";
  let lastTicket = "";

  const steps = job.deskScript.slice();
  let i = 0;

  const done = () => {
    /* written out before the process ends: an exit() straight after a
       write truncates the pipe, which reads as a torn answer rather
       than as what it is */
    process.stdout.write(JSON.stringify({ deskScript: answers }), () => process.exit(0));
  };

  const record = (v) => { answers.push(scrub(v)); next(); };

  function next() {
    if (i >= steps.length) return done();
    const step = steps[i++];
    try {
      switch (step.op) {
        case "engineUpd": {
          engineScript = {};
          for (const k of Object.keys(step.replies || {})) engineScript[k] = step.replies[k];
          engineDown = Boolean(step.down);
          return record("armed");
        }
        case "drainEngine": {
          /* The licence bind is sent and forgotten - a login does not
             wait for it - so which drain it lands in is a matter of
             scheduling rather than of behaviour. It is asserted on its
             own, not here. */
          const v = engineCalls.filter((c) => !String(c.url).startsWith("/v1/license/bind"));
          engineCalls.length = 0;
          /* Four questions asked at once arrive in whatever order the
             sockets happen to settle: that they were all asked is the
             behaviour, the order is the weather. */
          if (step.sorted) v.sort((a, b) => (a.method + a.url).localeCompare(b.method + b.url));
          return record(v);
        }
        case "resetDesk": desk._resetThrottles(); return record("reset");
        case "makeOwner": {
          const auth = require(path.join(REPO, "backend/src/auth.js"));
          let user = auth.findByUsername(step.username);
          if (!user) {
            user = auth.createUser({
              username: step.username,
              password: step.password,
              language: "en",
              role: step.role,
              is_owner: step.role === "owner",
            });
          }
          return record({ role: user.role, is_owner: Boolean(user.is_owner) });
        }
        case "tokenFor": {
          const auth = require(path.join(REPO, "backend/src/auth.js"));
          const user = auth.findByUsername(step.username);
          token = user ? auth.sign(user) : "";
          return record(token ? "<token>" : "");
        }
        case "clearToken": token = ""; return record("cleared");
        /* Two seams, set on both sides alike: whether a domain accepts
           mail (otherwise the comparison depends on a nameserver), and
           the six digits a code is (otherwise the half of signing up
           after the code cannot be driven at all). */
        case "mxUpd": {
          const identity = require(path.join(REPO, "backend/src/identity.js"));
          identity._setResolveMx(async () => {
            if (!step.ok) throw new Error("no mx");
            return [{ exchange: "mx.example", priority: 10 }];
          });
          return record("mx " + (step.ok ? "yes" : "no"));
        }
        case "otpUpd": {
          const otpmod = require(path.join(REPO, "backend/src/otp.js"));
          otpmod._setNextCode(() => Number(step.code));
          return record("code armed");
        }
        case "req": {
          const headers = Object.assign({}, step.headers || {});
          if (step.auth !== false && token) headers.Authorization = "Bearer " + token;
          /* A ticket is a fresh uuid every run, so a step that has to
             present one takes the one the previous answer handed out. */
          const sent = Object.assign({}, step, { headers });
          if (step.useTicket && sent.body && typeof sent.body === "object") {
            sent.body = Object.assign({}, sent.body, { ticket: lastTicket });
          }
          return ask(port, sent, (v) => {
            /* a route that hands out a session: keep it for what follows */
            const data = v.body && v.body.data;
            if (data && typeof data.ticket === "string") lastTicket = data.ticket;
            if (step.keepToken && data && typeof data.token === "string") token = data.token;
            record(v);
          });
        }
        case "supportBootUpd": desk.supportBoot(); return record("booted");

        /* ---- stopping, and the window that started us -------------- */
        case "supUpd": {
          /* The supervisor's own seams, armed the same on both sides,
             so a shutdown is compared for what it does and in what
             order rather than for what is installed on the runner. */
          const sup = require(path.join(REPO, "backend/src/engine-supervisor.js"));
          sup._setSeams({
            healthy: async () => false,
            portHeld: () => false,
            stopScript: () => ({ status: 1, said: "" }),
            realExe: () => null,
            sleep: async () => {},
          });
          return record("supervisor stubbed");
        }
        case "redactUpd":
          return record({
            arg: desk._redactArg(step.value),
            line: desk._redactLine(typeof step.value === "string" ? step.value : JSON.stringify(step.value)),
          });
        /* ---- the live socket -------------------------------------- */
        case "wsUpd": {
          /* resolved the way the desk resolves it, not from a guessed
             path: the harness and the product share one install */
          const WebSocket = require("module")
            .createRequire(path.join(REPO, "backend/src/index.js"))("ws");
          const headers = {};
          if (step.auth !== false && token) headers.Authorization = "Bearer " + token;
          const seen = [];
          let closed = null;
          const sock = new WebSocket("ws://127.0.0.1:" + port + "/ws", { headers });
          /* Once: the close event and the budget's timer both end
             this step, and whichever is second must not answer twice. */
          let answered = false;
          const finish = () => {
            if (answered) return;
            answered = true;
            try { sock.close(); } catch { /* */ }
            record({ frames: seen, closed });
          };
          const timer = setTimeout(finish, Number(step.ms) || 1500);
          sock.on("open", () => {
            if (step.send) { try { sock.send(JSON.stringify(step.send)); } catch { /* */ } }
          });
          sock.on("message", (buf) => {
            let parsed;
            try { parsed = JSON.parse(buf.toString()); } catch { parsed = { _text: buf.toString() }; }
            /* the user row is the login's business, not this socket's */
            if (parsed && parsed.type === "ready") parsed = { type: "ready", user: Boolean(parsed.user) };
            seen.push(parsed);
          });
          sock.on("close", (code) => { closed = code; clearTimeout(timer); finish(); });
          sock.on("error", () => { /* a refused socket closes too */ });
          return undefined;
        }
        /* ---- the theme, compiled from the stylesheet ---------------- */
        case "glassUpd": {
          import(require("node:url").pathToFileURL(
            path.join(REPO, "scripts/gen-native-theme.mjs")).href).then((gen) => {
              const { list, base } = gen.collectGlass(gen.glassSheets());
              record({
                base,
                recipes: list.map((r) => ({
                  key: r.key, blur: r.blur, sat: r.sat === null ? null : r.sat,
                })),
              });
            }, (e) => record({ error: String(e && e.message) }));
          return undefined;
        }
        case "chartUpd": {
          /* The JavaScript mirror of ChartGeometry.
             Written out here rather than imported from the web chart
             because the web chart draws straight onto a 2D context
             and has no separable geometry to import - and because a
             port checked against a copy of itself checks nothing. */
          const rnd = (v) => Math.round(v * 1e6) / 1e6;
          const rows = Array.isArray(step.candles) ? step.candles : [];
          const cs = [];
          for (const r of rows) {
            const n = (x) => (x === null || x === undefined || x === "" || isNaN(Number(x))
              ? null : Number(x));
            const o = n(r.open ?? r.o), h = n(r.high ?? r.h);
            const l = n(r.low ?? r.l), c = n(r.close ?? r.c);
            if (o === null || h === null || l === null || c === null) continue;
            cs.push({ o, h, l, c });
          }
          const W = step.width, H = step.height, pad = step.pad;
          if (!cs.length || W <= 0 || H <= 0) {
            record({ low: 0, high: 0, bars: [], ticks: [] });
            return undefined;
          }
          const inner = Math.max(1, H - pad * 2);
          let low = Math.min(...cs.map((x) => x.l));
          let high = Math.max(...cs.map((x) => x.h));
          if (!(high > low)) {
            const nominal = Math.abs(high) > 0 ? Math.abs(high) * 0.001 : 1;
            low = high - nominal;
            high = high + nominal;
          }
          const span = high - low;
          const slot = W / cs.length;
          const body = Math.max(1, slot * 0.7);
          const y = (p) => pad + inner * (1 - (p - low) / span);
          const bars = cs.map((c, i) => {
            const top = y(Math.max(c.o, c.c));
            const bottom = y(Math.min(c.o, c.c));
            return {
              x: rnd(i * slot + (slot - body) / 2),
              w: rnd(body),
              bodyTop: rnd(top),
              bodyH: rnd(Math.max(1, bottom - top)),
              wickTop: rnd(y(c.h)),
              wickH: rnd(Math.max(1, y(c.l) - y(c.h))),
              up: c.c >= c.o,
            };
          });
          const ticks = [];
          for (let i = 0; i < 5; i++) ticks.push(rnd(high - (span * i) / 4));
          record({ low: rnd(low), high: rnd(high), bars, ticks });
          return undefined;
        }
        case "coloursUpd": {
          import(require("node:url").pathToFileURL(
            path.join(REPO, "scripts/gen-native-theme.mjs")).href).then((gen) => {
              record(gen.colourTable(step.theme));
            }, (e) => record({ error: String(e && e.message) }));
          return undefined;
        }
        case "guardUpd":
          desk._autoInstallGuard().then(record, () => record({ ok: false, why: "guard_threw" }));
          return undefined;
        case "supportDelayUpd":
          return record({ delay: desk._supportDeadlineDelay(step.status) });
        case "busyPortUpd":
          return record(desk._busyPortVerdict(step.answered, "127.0.0.1", 8080));
        case "waitUpd":
          return setTimeout(() => record("waited"), Number(step.ms) || 0);
        case "shutdownUpd": {
          return desk.shutdownAurion(step.reason, { hard: Boolean(step.hard) })
            .then((v) => record(v), (e) => record("error:" + e.message));
        }
        case "watchOwnerUpd": {
          const pid = step.pid === "<self>" ? process.pid : Number(step.pid);
          const said = [];
          const real = console.log;
          console.log = (line) => { said.push(String(line)); };
          let timer = null;
          try { timer = desk.watchOwner(pid, 60000); } finally { console.log = real; }
          if (timer) clearInterval(timer);
          return record({
            watching: Boolean(timer),
            said: said.map((l) => l.replace(String(pid), "<pid>")),
          });
        }

        case "fileUpd": {
          const full = path.join(process.env.AURION_ROOT, step.path);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, Buffer.from(step.b64, "base64"));
          return record("written");
        }
        case "rmUpd":
          fs.rmSync(path.join(process.env.AURION_ROOT, step.path), { recursive: true, force: true });
          return record("removed");
        default: return record("unknown-op");
      }
    } catch (e) {
      return record("error:" + (e && e.message ? e.message : String(e)));
    }
  }

  next();
});
