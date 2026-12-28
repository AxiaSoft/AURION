// A real relay on a real port, in front of a fake Telegram.
const express = require("express");
const path = require("path"), os = require("os"), fs = require("fs");
const R = require("/home/user/AURION/store/keyserver/src/telegram-relay.js");
const { Store } = require("/home/user/AURION/store/keyserver/src/store.js");

const pending = []; let next = 1; const sent = [];
const fakeFetch = async (url, init) => {
  const method = url.split("/").pop();
  const body = JSON.parse(init.body || "{}");
  if (method === "getUpdates") {
    const from = Number(body.offset || 0);
    const out = pending.filter(u => u.update_id >= from);
    // Behave like the real thing: block when there is nothing to say.
    if (!out.length) await new Promise(r => setTimeout(r, 300));
    return { json: async () => ({ ok: true, result: out }) };
  }
  if (method === "getMe") return { json: async () => ({ ok: true, result: { username: "AurionBot" } }) };
  sent.push({ method, body });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relaysrv-"));
const store = new Store(path.join(dir, "keyserver.json"));
const relay = new R.Relay({ store, token: "123:FAKE", fetch: fakeFetch });
const app = express();
app.use(express.json({ limit: "256kb" }));
R.mount(app, relay, () => true);
// test-only hooks
app.post("/__push", (req, res) => { pending.push({ update_id: next++, message: { chat: { id: req.body.chat }, text: req.body.text } }); res.json({ ok: true }); });
app.get("/__sent", (_q, res) => res.json(sent));
app.get("/__state", (_q, res) => res.json(relay.status()));
relay.start();
app.listen(8991, "127.0.0.1", () => console.log("RELAY-READY"));
