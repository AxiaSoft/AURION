"use strict";
/* AURION Telegram relay — one bot, many desks, no stolen messages.
 *
 * WHY THIS EXISTS
 *
 * The product ships one bot token for the whole fleet. That is a reasonable
 * commercial choice, but Telegram makes it unworkable if every desk polls the
 * bot directly: getUpdates serves ONE queue per bot. Telegram hands each
 * update to whichever caller asks first, and the offset that caller then
 * sends acknowledges it for everybody. So a desk that reads a message, works
 * out it was meant for a different install and discards it has already
 * consumed it — the desk it belonged to never sees it. A /kill can be
 * swallowed this way, and the trader cannot tell "sent" from "acted on".
 *
 * Declining to advance the offset is not an escape: the offset is a single
 * watermark per bot, so a caller that refuses to move past update N never
 * receives N+1 and deadlocks itself.
 *
 * Routing by install id therefore needs exactly ONE poller. This is it. The
 * relay is the only thing that ever calls getUpdates. It decides which
 * install each chat belongs to and queues the update for that install alone.
 * Desks reach the relay outbound, which is what makes this work on a trader's
 * desktop: no inbound endpoint, no port forwarding, no webhook.
 *
 * WHAT A DESK CAN DO THROUGH IT
 *
 *   POST /api/tg/register   claim an install id with a secret (first wins)
 *   POST /api/tg/pair       register a live pairing code for this install
 *   POST /api/tg/call       getUpdates | sendMessage | getMe | deleteWebhook
 *
 * The desk never needs the bot token. That is a second reason to run this:
 * the credential stops being shipped to customers at all, so it cannot be
 * read out of an install and used to impersonate the bot towards everyone
 * else.
 *
 * WHAT IT DELIBERATELY WILL NOT DO
 *
 * sendMessage is refused unless the target chat is bound to the calling
 * install. Without that check a relay is strictly worse than the shared
 * token it replaces: any customer could message any other customer's chat
 * through it, and it would look like the official bot.
 */

const crypto = require("crypto");

const TG_API = process.env.TG_API_BASE || "https://api.telegram.org";
const POLL_HOLD_MS = 25_000;      // how long a desk's long-poll waits
const QUEUE_MAX = 200;            // updates held per install before dropping
const CODE_TTL_MS = 10 * 60_000;  // a pairing code outlives nothing longer
const SECRET_MIN = 32;

function now() { return Date.now(); }

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""), "utf8");
  const y = Buffer.from(String(b || ""), "utf8");
  if (x.length !== y.length || x.length === 0) return false;
  return crypto.timingSafeEqual(x, y);
}

function hashSecret(secret) {
  return crypto.createHash("sha256").update(String(secret), "utf8").digest("hex");
}

function cleanInstallId(raw) {
  const s = String(raw || "").trim().toUpperCase();
  return /^AUR-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(s) ? s : "";
}

/* The chat a message belongs to, whatever shape the update arrived in. */
function chatOf(update) {
  if (!update || typeof update !== "object") return 0;
  const m = update.message || update.edited_message
    || (update.callback_query && update.callback_query.message);
  const id = m && m.chat && m.chat.id;
  const n = Number(id);
  return Number.isSafeInteger(n) ? n : 0;
}

function textOf(update) {
  if (!update || typeof update !== "object") return "";
  const m = update.message || update.edited_message;
  if (m && typeof m.text === "string") return m.text;
  if (update.callback_query && typeof update.callback_query.data === "string") {
    return update.callback_query.data;
  }
  return "";
}

class Relay {
  /**
   * @param {object} opts
   * @param {object} opts.store      the key server's Store (persistence)
   * @param {string} opts.token      the fleet bot token
   * @param {function} [opts.fetch]  injectable for tests
   */
  constructor(opts = {}) {
    this.store = opts.store || null;
    this.token = String(opts.token || "").trim();
    this.fetch = opts.fetch || globalThis.fetch;
    this.offset = 0;
    this.me = null;
    this.lastError = "";
    this.running = false;
    /* Queues are in memory on purpose. A message that nobody collected
     * before a relay restart is a message the trader has to send again,
     * which is honest; persisting them would mean replaying stale /kill
     * commands at an engine that has moved on, which is not. */
    this.queues = new Map();   // install_id -> [update]
    this.waiters = new Map();  // install_id -> [resolve]
  }

  // -- persistence ---------------------------------------------------------
  _doc() {
    if (!this.store) return null;
    const d = this.store.doc;
    if (!d.tg_installs) d.tg_installs = {};
    if (!d.tg_chats) d.tg_chats = {};
    if (!d.tg_codes) d.tg_codes = {};
    return d;
  }

  _persist() { if (this.store) this.store.save(); }

  // -- desks ---------------------------------------------------------------
  /** First registration of an install id wins and binds the secret to it. */
  register(installId, secret) {
    const id = cleanInstallId(installId);
    if (!id) return { ok: false, error: "bad_install_id" };
    const sec = String(secret || "");
    if (sec.length < SECRET_MIN) return { ok: false, error: "weak_secret" };
    const d = this._doc();
    if (!d) return { ok: false, error: "no_store" };
    const existing = d.tg_installs[id];
    if (existing) {
      if (!safeEqual(hashSecret(sec), existing.secret_hash)) {
        return { ok: false, error: "install_id_taken" };
      }
      existing.last_seen = new Date().toISOString();
      this._persist();
      return { ok: true, fresh: false };
    }
    d.tg_installs[id] = {
      secret_hash: hashSecret(sec),
      created: new Date().toISOString(),
      last_seen: new Date().toISOString(),
    };
    this._persist();
    return { ok: true, fresh: true };
  }

  authorize(installId, secret) {
    const id = cleanInstallId(installId);
    if (!id) return "";
    const d = this._doc();
    const row = d && d.tg_installs[id];
    if (!row) return "";
    if (!safeEqual(hashSecret(String(secret || "")), row.secret_hash)) return "";
    row.last_seen = new Date().toISOString();
    return id;
  }

  /** Make a pairing code live for one install. Codes are never shared. */
  setPairCode(installId, code, ttlMs) {
    const id = cleanInstallId(installId);
    const value = String(code || "").trim();
    if (!id || !/^[0-9]{4,12}$/.test(value)) return { ok: false, error: "bad_code" };
    const d = this._doc();
    if (!d) return { ok: false, error: "no_store" };
    const ttl = Math.min(Math.max(Number(ttlMs) || CODE_TTL_MS, 30_000), CODE_TTL_MS);
    /* Refuse BEFORE touching anything.
     *
     * The retirement below used to run first, so a request that then failed
     * on collision had already destroyed the install's working code: the
     * trader was holding six digits that no longer paired anything, and the
     * only sign was an error in a log they were not reading. A rejected
     * request must leave the world as it found it.
     *
     * A code already live for ANOTHER install is refused rather than stolen.
     * Two desks holding the same six digits is exactly the ambiguity this
     * service exists to remove; the desk asks again and gets different ones.
     */
    const clash = d.tg_codes[value];
    if (clash && clash.expires > now() && clash.install !== id) {
      return { ok: false, error: "code_collision" };
    }
    /* One live code per install: asking for a new one retires the old.
     * Leaving both alive would mean a code the trader believes has been
     * replaced can still bind a stranger. */
    for (const [c, row] of Object.entries(d.tg_codes)) {
      if (row && row.install === id) delete d.tg_codes[c];
    }
    d.tg_codes[value] = { install: id, expires: now() + ttl };
    this._persist();
    return { ok: true, expires: d.tg_codes[value].expires };
  }

  _sweepCodes() {
    const d = this._doc();
    if (!d) return;
    let dirty = false;
    for (const [c, row] of Object.entries(d.tg_codes)) {
      if (!row || row.expires <= now()) { delete d.tg_codes[c]; dirty = true; }
    }
    if (dirty) this._persist();
  }

  installOfChat(chatId) {
    const d = this._doc();
    const row = d && d.tg_chats[String(chatId)];
    return row ? String(row.install || "") : "";
  }

  bindChat(chatId, installId) {
    const d = this._doc();
    if (!d) return;
    d.tg_chats[String(chatId)] = { install: installId, bound: new Date().toISOString() };
    this._persist();
  }

  unbindChat(chatId, installId) {
    const d = this._doc();
    if (!d) return { ok: false, error: "no_store" };
    const key = String(chatId);
    const row = d.tg_chats[key];
    if (!row || row.install !== installId) return { ok: false, error: "not_yours" };
    delete d.tg_chats[key];
    this._persist();
    return { ok: true };
  }

  // -- routing -------------------------------------------------------------
  /** Hand one update to the install it belongs to. Returns that id, or "". */
  route(update) {
    const chat = chatOf(update);
    if (!chat) return "";
    let install = this.installOfChat(chat);
    if (!install) {
      /* An unknown chat is only interesting while somebody is waiting to be
       * paired. The code identifies the desk; the relay does the binding so
       * that no desk ever has to see a message addressed to another. */
      this._sweepCodes();
      const d = this._doc();
      install = this._claimByCode(chat, textOf(update), d);
    }
    if (!install) return "";
    this.deliver(install, update);
    return install;
  }

  /* Match a pairing code as a WHOLE number in the message, never as a
   * substring. (S-013)
   *
   * This used to ask, for every live code, whether the message text
   * contained it anywhere. Codes are six digits, so one message carrying a
   * long run of digits covers a window per position: a de Bruijn sequence
   * over all 10^6 codes is a million digits, which is about 245 Telegram
   * messages, and a message is not rate limited in any way that matters.
   * Demonstrated against this relay: a chat that had never been told the
   * code was bound to a stranger's install after 111 messages - roughly
   * four seconds - and the real desk's code was consumed in the process,
   * so the owner's pairing silently failed while the attacker's succeeded.
   * From there the attacker's chat receives that desk's messages and sends
   * it commands, which is the whole desk.
   *
   * The pairing message is "/start 123456". Splitting the text into runs of
   * digits and requiring a run to EQUAL a code costs nothing legitimate and
   * removes the stuffing entirely: a 4096-digit blob is one run of 4096
   * digits, which equals no six-digit code. Looking the run up directly
   * also stops the scan over every live code in the fleet.
   */
  _claimByCode(chat, text, d) {
    if (!d) return "";
    const runs = String(text || "").match(/\d+/g);
    if (!runs) return "";
    // A pairing message carries one code. Someone sending a fistful of
    // numbers is not pairing, and is not given a free pass per number.
    const tried = new Set();
    for (const run of runs) {
      if (tried.size >= 4) break;
      if (tried.has(run)) continue;
      tried.add(run);
      const row = d.tg_codes[run];
      if (!row || row.expires <= now() || !row.install) continue;
      this.bindChat(chat, row.install);
      delete d.tg_codes[run];
      this._persist();
      return row.install;
    }
    return "";
  }

  deliver(installId, update) {
    const waiting = this.waiters.get(installId);
    if (waiting && waiting.length) {
      const resolve = waiting.shift();
      resolve([update]);
      return;
    }
    let q = this.queues.get(installId);
    if (!q) { q = []; this.queues.set(installId, q); }
    q.push(update);
    /* Drop the OLDEST when a desk has been offline too long. The newest
     * command is the one the trader is waiting on; replaying a stale one
     * first would act on an intention they have already moved past. */
    while (q.length > QUEUE_MAX) q.shift();
  }

  /** Long-poll for one install. Resolves with [] when nothing arrives. */
  takeUpdates(installId, holdMs = POLL_HOLD_MS) {
    const q = this.queues.get(installId);
    if (q && q.length) {
      this.queues.set(installId, []);
      return Promise.resolve(q);
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        const list = this.waiters.get(installId) || [];
        const i = list.indexOf(finish);
        if (i >= 0) list.splice(i, 1);
        clearTimeout(timer);
        resolve(value);
      };
      /* Not unref'd. A pending long poll is a desk waiting for an answer,
       * and the process must not be allowed to exit out from under it -
       * which is exactly what an unref'd timer permits whenever this is
       * the only work left. The cost is that shutdown can take up to
       * holdMs; stop() plus the client disconnecting is the fast path. */
      const timer = setTimeout(() => finish([]), Math.max(1, holdMs));
      const list = this.waiters.get(installId) || [];
      list.push(finish);
      this.waiters.set(installId, list);
    });
  }

  // -- Telegram ------------------------------------------------------------
  async callTelegram(method, payload) {
    if (!this.token) return { ok: false, error: "relay_has_no_token" };
    const res = await this.fetch(`${TG_API}/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    const data = await res.json();
    return data && typeof data === "object" ? data : { ok: false, error: "bad_response" };
  }

  /** What a desk is allowed to ask the bot to do, and on whose behalf. */
  async callFor(installId, method, payload) {
    const m = String(method || "");
    if (m === "getUpdates") {
      const updates = await this.takeUpdates(installId);
      return { ok: true, result: updates };
    }
    if (m === "deleteWebhook") {
      /* The relay owns the transport. A desk asking to drop the webhook is
       * harmless and must not be forwarded, or one desk would reconfigure
       * the bot for the whole fleet. */
      return { ok: true, result: true };
    }
    if (m === "getMe") {
      if (this.me) return { ok: true, result: this.me };
      const out = await this.callTelegram("getMe", {});
      if (out.ok && out.result) this.me = out.result;
      return out;
    }
    const body = payload && typeof payload === "object" ? { ...payload } : {};
    const chat = Number(body.chat_id);
    if (!Number.isSafeInteger(chat) || !chat) {
      return { ok: false, error: "chat_id_required" };
    }
    if (this.installOfChat(chat) !== installId) {
      /* The whole point. Without this a relay is worse than the shared
       * token: every customer could message every other customer's chat,
       * wearing the official bot's name. */
      return { ok: false, error: "chat_not_yours" };
    }
    const allowed = new Set([
      "sendMessage", "editMessageText", "editMessageReplyMarkup",
      "answerCallbackQuery", "sendChatAction", "deleteMessage",
    ]);
    if (!allowed.has(m)) return { ok: false, error: "method_not_allowed" };
    return this.callTelegram(m, body);
  }

  // -- the single poller ---------------------------------------------------
  async pollOnce(timeoutSec = 25) {
    const data = await this.callTelegram("getUpdates", {
      offset: this.offset,
      timeout: timeoutSec,
      allowed_updates: ["message", "edited_message", "callback_query"],
    });
    if (!data.ok) {
      this.lastError = String(data.description || data.error || "getUpdates");
      return { ok: false, routed: 0, dropped: 0 };
    }
    this.lastError = "";
    let routed = 0;
    let dropped = 0;
    for (const upd of data.result || []) {
      if (!upd || typeof upd !== "object") continue;
      const uid = Number(upd.update_id || 0);
      /* The offset advances for EVERY update, including ones nobody owns.
       * This is the only process reading the queue, so an unrouted message
       * is genuinely nobody's and holding the watermark back for it would
       * stall the whole fleet. */
      if (uid) this.offset = Math.max(this.offset, uid + 1);
      if (this.route(upd)) routed += 1; else dropped += 1;
    }
    return { ok: true, routed, dropped };
  }

  async start() {
    if (this.running) return;
    this.running = true;
    while (this.running) {
      try {
        const before = now();
        const out = await this.pollOnce();
        if (!out.ok) {
          await new Promise((r) => setTimeout(r, 4000));
        } else if (now() - before < 250) {
          /* A floor on the loop rate.
           *
           * getUpdates is supposed to block for `timeout` seconds when
           * there is nothing to send, but a proxy, a stub or a Telegram
           * that is having a bad day can answer instantly and forever.
           * Without this the loop spins at the speed of the network, pins
           * a core, and - because this is one event loop - starves the
           * HTTP side, so every desk's poll times out and the relay looks
           * dead while working perfectly hard. */
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch (err) {
        this.lastError = String((err && err.message) || err);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  stop() { this.running = false; }

  status() {
    const d = this._doc();
    return {
      running: this.running,
      has_token: Boolean(this.token),
      offset: this.offset,
      installs: d ? Object.keys(d.tg_installs).length : 0,
      chats: d ? Object.keys(d.tg_chats).length : 0,
      codes_live: d ? Object.values(d.tg_codes).filter((r) => r.expires > now()).length : 0,
      queued: [...this.queues.values()].reduce((n, q) => n + q.length, 0),
      last_error: this.lastError,
    };
  }
}

/* ---------------------------------------------------------------------------
 * HTTP surface
 * ------------------------------------------------------------------------ */
function mount(app, relay, guardRate) {
  const rate = typeof guardRate === "function" ? guardRate : () => true;

  const auth = (req, res) => {
    const id = String(req.body?.install_id || req.query?.install_id || "");
    const secret = String(
      req.get("x-install-secret") || req.body?.secret || req.query?.secret || ""
    );
    const ok = relay.authorize(id, secret);
    if (!ok) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return "";
    }
    return ok;
  };

  app.post("/api/tg/register", (req, res) => {
    if (!rate(req, res, 10, 60_000)) return;
    const out = relay.register(req.body?.install_id, req.body?.secret);
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.post("/api/tg/pair", (req, res) => {
    if (!rate(req, res, 20, 60_000)) return;
    const id = auth(req, res);
    if (!id) return;
    res.json(relay.setPairCode(id, req.body?.code, req.body?.ttl_ms));
  });

  app.post("/api/tg/unpair", (req, res) => {
    if (!rate(req, res, 20, 60_000)) return;
    const id = auth(req, res);
    if (!id) return;
    res.json(relay.unbindChat(req.body?.chat_id, id));
  });

  app.post("/api/tg/call", async (req, res) => {
    /* Generous, because getUpdates is a long poll: a desk legitimately
     * issues one of these every ~25 seconds, forever. */
    if (!rate(req, res, 240, 60_000)) return;
    const id = auth(req, res);
    if (!id) return;
    try {
      res.json(await relay.callFor(id, req.body?.method, req.body?.payload));
    } catch (err) {
      res.status(502).json({ ok: false, error: String((err && err.message) || err) });
    }
  });

  app.get("/api/tg/status", (req, res) => {
    if (!rate(req, res, 30, 60_000)) return;
    const id = auth(req, res);
    if (!id) return;
    const s = relay.status();
    /* An install sees the health of the relay, never the fleet's roster. */
    res.json({
      ok: true,
      running: s.running,
      has_token: s.has_token,
      last_error: s.last_error,
      chats: Object.entries(relay._doc()?.tg_chats || {})
        .filter(([, r]) => r.install === id)
        .map(([chat]) => Number(chat)),
    });
  });
}

module.exports = { Relay, mount, chatOf, textOf, cleanInstallId, hashSecret };
