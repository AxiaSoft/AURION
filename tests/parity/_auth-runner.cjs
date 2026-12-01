/* The JavaScript side of the auth parity run, in its own file so a
   deliberately-nudged copy can stand in for the C# while the harness
   itself is being proved to bite. */

"use strict";
const fs = require("node:fs");
const path = require("node:path");
const REPO = process.env.AURION_PARITY_REPO;
const job = JSON.parse(fs.readFileSync(0, "utf8"));

/* The config has to exist before anything is required, because
   several modules read it at load time. */
for (const step of job.authScript) {
  if (step.op === "writeConfigAuth") {
    fs.mkdirSync(process.env.AURION_CONFIG_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.AURION_CONFIG_DIR, "aurion.json"), step.text, "utf8");
  }
}

const auth = require(path.join(REPO, "backend/src/auth.js"));
const db = require(path.join(REPO, "backend/src/db.js"));
const totp = require(path.join(REPO, "backend/src/totp.js"));
const bcrypt = require(path.join(REPO, "backend/node_modules/bcryptjs"));

let now = Number(process.env.AURION_PARITY_NOW || 0);
let uuids = [];
let random = [];
auth._setSeams({
  now: () => now,
  uuid: () => (uuids.length ? uuids.shift() : "00000000-0000-4000-8000-000000000000"),
  randomBytes: (n) => (random.length ? Buffer.from(random.shift(), "hex") : Buffer.alloc(n)),
});

const user = (x) => (typeof x === "string" ? auth.findById(x) : x);
const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

function strip(rows, drop) {
  return (rows || []).map((r) => {
    const c = Object.assign({}, r);
    for (const d of drop) if (d in c) c[d] = c[d] === null ? null : "<redacted>";
    return c;
  });
}

const answers = [];
for (const step of job.authScript) {
  try {
    let v;
    switch (step.op) {
      case "writeConfigAuth": v = "written"; break;
      case "seed":
        now = step.now; uuids = step.uuids.slice(); random = step.random.slice(); v = "seeded"; break;
      case "tick": now += step.ms; v = now; break;
      case "boot": auth.boot(); v = "booted"; break;
      case "bootId": v = auth.bootId(); break;
      case "rotateBoot": v = auth._rotateBoot(); break;
      case "secret": v = auth.secret(); break;
      case "ownSecretLength": v = auth.secret().length; break;
      case "nowIso": v = auth._nowIso(); break;
      case "sessionHours": v = auth._sessionHours(); break;
      case "bcryptSafe": v = auth.bcryptSafe(step.text); break;
      case "bcryptSafeCodes": {
        const text = String.fromCharCode(...step.codes);
        const outp = auth.bcryptSafe(text);
        v = Array.from(outp).flatMap((ch) => (ch.length === 2 ? [ch.charCodeAt(0), ch.charCodeAt(1)] : [ch.charCodeAt(0)]));
        break;
      }
      case "clientIp": v = auth._clientIp(step.req); break;
      case "clientUa": v = auth._clientUa(step.req); break;
      case "extractToken": v = auth.extractToken(step.req); break;
      case "localOperator": v = auth.localOperator(); break;
      case "publicUser": v = auth.publicUser(step.user); break;
      case "publicSettings": v = auth.publicSettings(step.row); break;
      case "createUser": v = auth.createUser(step.opts); break;
      case "authenticate": {
        const u = auth.authenticate(step.login, step.password);
        v = u ? auth.publicUser(u) : null;
        break;
      }
      case "findByUsername": v = auth.publicUser(auth.findByUsername(step.name)); break;
      case "findById": v = auth.publicUser(auth.findById(step.id)); break;
      case "findByIdentity": v = auth.publicUser(auth.findByIdentity(step.raw)); break;
      case "hasOwner": v = auth.hasOwner(); break;
      case "firstRun": v = auth.firstRun(); break;
      case "needsOwner": v = auth.needsOwner(); break;
      case "listUsers": v = auth.listUsers(); break;
      case "listAccess": v = auth.listAccess(step.limit); break;
      case "sign": v = auth.sign(user(step.user), step.req); break;
      case "verify": v = auth.verify(step.token); break;
      case "tokenValid": v = auth.publicUser(auth.tokenValid(step.payload)); break;
      case "middleware": {
        /* the real handler, driven through a recording res: what is
           compared is what it decided, not how Express carries it */
        let got = null;
        const res = {
          status(code) { got = { status: code }; return res; },
          json(body) { got = Object.assign(got || {}, { error: body.error }); return res; },
        };
        const req = JSON.parse(JSON.stringify(step.req));
        let called = false;
        auth.middleware(req, res, () => { called = true; });
        v = called
          ? { status: 0, user: req.user, auth: req.auth }
          : { status: got.status, error: got.error };
        break;
      }
      case "optional": {
        const req = JSON.parse(JSON.stringify(step.req));
        auth.optionalMiddleware(req, {}, () => {});
        v = {};
        if (req.user !== undefined) v.user = req.user;
        if (req.auth !== undefined) v.auth = req.auth;
        break;
      }
      case "requireRole": {
        const gate = auth.requireRole(...step.roles);
        let got = null;
        const res = {
          status(code) { got = { status: code }; return res; },
          json(body) { got = Object.assign(got || {}, { error: body.error }); return res; },
        };
        let called = false;
        gate({ user: step.user }, res, () => { called = true; });
        v = called ? { status: 0 } : { status: got.status, error: got.error };
        break;
      }
      case "revokeSession": auth.revokeSession(step.jti); v = "revoked"; break;
      case "revokeUserSessions": auth.revokeUserSessions(step.id); v = "revoked"; break;
      case "updateLanguage": v = auth.updateLanguage(step.id, step.language); break;
      case "setDisabled": v = auth.setDisabled(step.id, step.disabled, step.actor, step.req); break;
      case "setRole": v = auth.setRole(step.id, step.role, step.actor, step.req); break;
      case "updateProfile": v = auth.updateProfile(step.id, step.patch); break;
      case "attachChannel": v = auth.attachChannel(step.id, step.ident); break;
      case "markVerified": v = auth.markVerified(step.id, step.type); break;
      case "setPassword": v = auth.setPassword(step.id, step.current, step.next); break;
      case "totpStart": {
        const r = auth.totpStart(step.id);
        if (r.secret) {
          const sec = r.secret;
          r.secret = "<" + sec.length + " base32 chars>";
          if (r.otpauth) r.otpauth = r.otpauth.split(sec).join("<secret>");
        }
        v = r;
        break;
      }
      case "totpConfirm": v = auth.totpConfirm(step.id, step.code); break;
      case "totpDisable": v = auth.totpDisable(step.id, step.code); break;
      case "totpCheck": v = auth.totpCheck(user(step.user), step.code); break;
      case "totpRoundTripDisable": {
        const u = auth.findById(step.id);
        const plain = totp.unwrapSecret(u && u.totp_secret, auth.secret());
        const code = totp._totpAt(totp.b32decode(plain), 30, Date.now());
        const off = auth.totpDisable(step.id, code);
        v = { ok: off.ok, disabled: off.user ? off.user.totp_enabled === false : null };
        break;
      }
      case "totpRoundTrip": {
        const u = auth.findById(step.id);
        const plain = totp.unwrapSecret(u && u.totp_secret, auth.secret());
        const code = totp._totpAt(totp.b32decode(plain), 30, Date.now());
        const confirmed = auth.totpConfirm(step.id, code);
        v = {
          digits: code.length,
          confirmed: confirmed.ok,
          enabled: confirmed.user ? confirmed.user.totp_enabled : null,
        };
        break;
      }
      case "issueTicket": v = auth.issueTotpTicket(user(step.user)); break;
      case "peekTicket": v = auth.publicUser(auth.peekTotpTicket(step.ticket)); break;
      case "consumeTicket": v = auth.publicUser(auth.consumeTotpTicket(step.ticket)); break;
      case "getSettings": v = auth.getSettings(step.id); break;
      case "saveSettings": v = auth.saveSettings(step.id, step.patch); break;
      case "logAccess":
        auth.logAccess({ user: step.user, action: step.action, detail: step.detail, req: step.req });
        v = "logged";
        break;
      case "dbShape": {
        const snap = db.reload();
        v = {
          users: strip(snap.users, ["password_hash", "totp_secret"]),
          sessions: snap.sessions || [],
          access_log: snap.access_log || [],
        };
        break;
      }
      case "ownHashVerifies": {
        const u = auth.findById(step.id);
        const hash = u && u.password_hash;
        v = {
          right: bcrypt.compareSync(auth.bcryptSafe(step.password), hash),
          wrong: bcrypt.compareSync("definitely-not-" + String(step.password), hash),
          cost: bcrypt.getRounds(hash),
          length: hash ? hash.length : -1,
        };
        break;
      }
      case "verifyOwnToken": {
        const tok = auth.sign(user(step.user), null);
        let payload;
        try { payload = auth.verify(tok); }
        catch (e) { answers.push("error:" + e.message); continue; }
        const u2 = auth.tokenValid(payload);
        v = {
          parts: tok.split(".").length,
          accepted: Boolean(u2),
          sub: payload.sub,
          role: payload.role,
          owner: payload.owner,
          exp_minus_iat: payload.exp - payload.iat,
        };
        break;
      }
      default: v = "unknown-op";
    }
    answers.push(clone(v));
  } catch (e) {
    const status = e && e.status;
    answers.push(status ? "error:" + status + ":" + e.message : "error:" + (e && e.message ? e.message : String(e)));
  }
}
process.stdout.write(JSON.stringify({ authScript: answers }));
