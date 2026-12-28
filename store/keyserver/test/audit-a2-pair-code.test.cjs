"use strict";
/* Audit pass A2 - Telegram pairing codes. Covers S-013.
 *
 * Asserts the SAFE behaviour; fails on the commit that recorded S-013 and
 * passes once fixed. No server needed - the Relay is driven directly.
 *
 *   cd store/keyserver && node test/audit-a2-pair-code.test.cjs
 */
const path = require("path");
const os = require("os");
const fs = require("fs");
const R = require("../src/telegram-relay.js");
const { Store } = require("../src/store.js");

let ok = 0, fail = 0;
const check = (l, c, d) => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, d === undefined ? "" : d)); };

function newRelay() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pair-"));
  const store = new Store(path.join(dir, "keyserver.json"));
  return new R.Relay({ store, token: "123:FAKE", fetch: async () => ({ json: async () => ({ ok: true, result: [] }) }) });
}

/* B(10,6): every six-digit string appears exactly once. This is the cheap
 * way to sweep the whole code space, which is the attack being denied. */
function deBruijn(k, n) {
  const a = new Array(k * n).fill(0);
  const seq = [];
  (function db(t, p) {
    if (t > n) { if (n % p === 0) for (let i = 1; i <= p; i++) seq.push(a[i]); }
    else {
      a[t] = a[t - p]; db(t + 1, p);
      for (let j = a[t - p] + 1; j < k; j++) { a[t] = j; db(t + 1, t); }
    }
  })(1, 1);
  return seq.join("");
}

(async () => {
  const VICTIM = "AUR-VVVV-VVVV";
  const ATTACKER_CHAT = 999999;

  // --- the attack
  let relay = newRelay();
  relay.register(VICTIM, "v".repeat(40));
  const code = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
  relay.setPairCode(VICTIM, code, 10 * 60_000);

  const seq = deBruijn(10, 6);
  const full = seq + seq.slice(0, 5);
  const CHUNK = 4096; // one Telegram message
  let msgs = 0;
  for (let i = 0; i < full.length; i += CHUNK - 5) {
    msgs++;
    relay.route({ update_id: msgs, message: { chat: { id: ATTACKER_CHAT }, text: full.slice(i, i + CHUNK) } });
    if (relay.installOfChat(ATTACKER_CHAT)) break;
  }
  check(`S-013 digit stuffing cannot capture a pairing code (${msgs} messages sent)`,
    relay.installOfChat(ATTACKER_CHAT) === "", { bound_to: relay.installOfChat(ATTACKER_CHAT), msgs });
  check("S-013b the victim's code survives the attempt",
    Boolean(relay.store.doc.tg_codes[code]), Object.keys(relay.store.doc.tg_codes));

  const call = await relay.callFor(VICTIM, "sendMessage", { chat_id: ATTACKER_CHAT, text: "balance" });
  check("S-013c the desk still refuses to talk to the unbound chat", call.error === "chat_not_yours", call);

  // --- the honest path must still pair
  relay = newRelay();
  relay.register(VICTIM, "v".repeat(40));
  const good = "314159";
  relay.setPairCode(VICTIM, good, 10 * 60_000);
  relay.route({ update_id: 1, message: { chat: { id: 4242 }, text: `/start ${good}` } });
  check("S-013d a real /start pairing message still binds the chat",
    relay.installOfChat(4242) === VICTIM, { bound_to: relay.installOfChat(4242) });

  const call2 = await relay.callFor(VICTIM, "sendMessage", { chat_id: 4242, text: "hello" });
  check("S-013e and the desk can then message its own chat", call2.ok === true, call2);

  // a bare code, which is what a trader who skips the deep link types
  relay = newRelay();
  relay.register(VICTIM, "v".repeat(40));
  relay.setPairCode(VICTIM, "271828", 10 * 60_000);
  relay.route({ update_id: 1, message: { chat: { id: 7, }, text: "271828" } });
  check("S-013f a bare six-digit code still pairs", relay.installOfChat(7) === VICTIM);

  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
