const path = require("path");
const os = require("os");
const fs = require("fs");
const R = require("../src/telegram-relay.js");
const { Store } = require("../src/store.js");

let ok = 0, fail = 0;
const check = (l, c, e = "") => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, e)); };

// --- a fake Telegram: one queue, served to whoever asks first (the real rule)
function fakeTelegram() {
  const sent = [];
  let next = 1;
  const pending = [];
  return {
    sent,
    push(chatId, text) { pending.push({ update_id: next++, message: { chat: { id: chatId }, text } }); },
    async fetch(url, init) {
      const method = url.split("/").pop();
      const body = JSON.parse(init.body || "{}");
      if (method === "getUpdates") {
        const from = Number(body.offset || 0);
        const out = pending.filter((u) => u.update_id >= from);
        return { json: async () => ({ ok: true, result: out }) };
      }
      if (method === "getMe") return { json: async () => ({ ok: true, result: { username: "AurionBot" } }) };
      sent.push({ method, body });
      return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
    },
  };
}

function newRelay(tg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));
  const store = new Store(path.join(dir, "keyserver.json"));
  return new R.Relay({ store, token: "123:FAKE", fetch: tg.fetch });
}

(async () => {
  const S1 = "s".repeat(40), S2 = "t".repeat(40);
  const A = "AUR-AAAA-AAAA", B = "AUR-BBBB-BBBB";

  // ---- registration
  let tg = fakeTelegram(); let r = newRelay(tg);
  check("a desk can claim its install id", r.register(A, S1).fresh === true);
  check("the same desk re-registering is fine", r.register(A, S1).fresh === false);
  check("a DIFFERENT secret cannot steal that id", r.register(A, S2).error === "install_id_taken");
  check("a short secret is refused", r.register(B, "abc").error === "weak_secret");
  check("a malformed install id is refused", r.register("hello", S1).error === "bad_install_id");
  check("authorize accepts the right secret", r.authorize(A, S1) === A);
  check("authorize rejects the wrong one", r.authorize(A, S2) === "");
  check("authorize rejects an unknown install", r.authorize(B, S2) === "");

  // ---- pairing
  r.register(B, S2);
  check("a pairing code can be registered", r.setPairCode(A, "123456", 60000).ok === true);
  check("the same code cannot be live for two desks", r.setPairCode(B, "123456", 60000).error === "code_collision");
  check("a non-numeric code is refused", r.setPairCode(A, "abc", 60000).error === "bad_code");
  check("a new code retires the old one for that desk", (() => {
    r.setPairCode(A, "222222", 60000);
    return r._doc().tg_codes["123456"] === undefined && r._doc().tg_codes["222222"].install === A;
  })());

  // ---- THE CORE CLAIM: two desks, one bot, no stolen messages
  tg = fakeTelegram(); r = newRelay(tg);
  r.register(A, S1); r.register(B, S2);
  r.setPairCode(A, "111111", 60000);
  r.setPairCode(B, "999999", 60000);
  tg.push(5001, "/start 111111");      // customer A's phone
  tg.push(6001, "/start 999999");      // customer B's phone
  let out = await r.pollOnce(0);
  check("both pairings routed", out.routed === 2, JSON.stringify(out));
  check("chat 5001 belongs to A", r.installOfChat(5001) === A);
  check("chat 6001 belongs to B", r.installOfChat(6001) === B);
  check("a used code is burned", r._doc().tg_codes["111111"] === undefined);

  // The /start itself is also delivered: the desk runs its own _try_pair on
  // it, which is how the chat ends up in that desk's config.
  let drainA = await r.takeUpdates(A, 10);
  let drainB = await r.takeUpdates(B, 10);
  check("each desk saw its OWN /start and nobody else's",
        drainA.length === 1 && drainA[0].message.chat.id === 5001 &&
        drainB.length === 1 && drainB[0].message.chat.id === 6001,
        JSON.stringify([drainA, drainB]));

  tg.push(5001, "/kill");
  tg.push(6001, "/status");
  await r.pollOnce(0);
  const forA = await r.takeUpdates(A, 10);
  const forB = await r.takeUpdates(B, 10);
  check("A's /kill went to A and only A", forA.length === 1 && forA[0].message.text === "/kill", JSON.stringify(forA));
  check("B got its own message, not A's", forB.length === 1 && forB[0].message.text === "/status", JSON.stringify(forB));
  check("A's queue is now empty", (await r.takeUpdates(A, 10)).length === 0);

  // ---- a message from nobody
  tg.push(7777, "hello?");
  const strangerId = 5;
  out = await r.pollOnce(0);
  check("an unpaired stranger is dropped, not broadcast", out.dropped === 1 && out.routed === 0, JSON.stringify(out));
  check("and no desk received it",
        (await r.takeUpdates(A, 10)).length === 0 && (await r.takeUpdates(B, 10)).length === 0);
  check("the offset still advanced past it (no fleet stall)",
        r.offset === strangerId + 1, r.offset);

  // ---- sending: the check that makes a relay better than a shared token
  let res = await r.callFor(A, "sendMessage", { chat_id: 5001, text: "hi" });
  check("A can message its own chat", res.ok === true);
  res = await r.callFor(A, "sendMessage", { chat_id: 6001, text: "hi" });
  check("A CANNOT message B's chat", res.ok === false && res.error === "chat_not_yours");
  res = await r.callFor(A, "sendMessage", { text: "no chat" });
  check("a send with no chat is refused", res.error === "chat_id_required");
  res = await r.callFor(A, "setWebhook", { chat_id: 5001, url: "http://evil" });
  check("a desk cannot reconfigure the bot", res.error === "method_not_allowed");
  res = await r.callFor(A, "deleteWebhook", {});
  check("deleteWebhook is answered locally, never forwarded", res.ok === true &&
        !tg.sent.some((s) => s.method === "deleteWebhook"));
  res = await r.callFor(A, "getMe", {});
  check("getMe works and is cached", res.ok === true && r.me.username === "AurionBot");

  // ---- long poll
  const started = Date.now();
  const waiting = r.takeUpdates(A, 2000);
  setTimeout(() => r.deliver(A, { update_id: 99, message: { chat: { id: 5001 }, text: "late" } }), 80);
  const got = await waiting;
  check("a long poll wakes the moment a message lands",
        got.length === 1 && Date.now() - started < 1500, Date.now() - started);
  const t0 = Date.now();
  check("and returns empty when nothing comes", (await r.takeUpdates(A, 120)).length === 0 && Date.now() - t0 >= 100);

  // ---- expiry + queue cap
  r.setPairCode(A, "555555", 30000);
  r._doc().tg_codes["555555"].expires = Date.now() - 1;
  tg.push(8888, "/start 555555");
  out = await r.pollOnce(0);
  check("an expired code does not pair anybody", r.installOfChat(8888) === "");
  for (let i = 0; i < 260; i++) r.deliver(A, { update_id: 1000 + i, message: { chat: { id: 5001 }, text: `m${i}` } });
  const q = await r.takeUpdates(A, 10);
  check("the queue is capped", q.length === 200, q.length);
  check("and it kept the NEWEST, dropping stale commands",
        q[q.length - 1].message.text === "m259" && q[0].message.text === "m60", q[0].message.text);

  // ---- unbind
  check("a desk can unbind its own chat", r.unbindChat(5001, A).ok === true);
  check("but not somebody else's", r.unbindChat(6001, A).error === "not_yours");

  console.log(`\n${ok}/${ok + fail}`);
  process.exit(fail ? 1 : 0);
})();
