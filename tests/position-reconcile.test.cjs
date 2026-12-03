/**
 * A position you closed stays closed.
 *
 * Three faults were reported, and they are one fault:
 *
 *   1. "when I close positions it closes them very late"
 *   2. "sometimes the position I closed from MetaTrader shows as open
 *      again in the desk, and every time I close it it comes back, and
 *      after two or three goes it finally goes away"
 *
 * The desk mirrors MetaTrader from two sources. A live socket push
 * arrives the instant the terminal confirms a trade - the expert sends
 * it from OnTradeTransaction, inside a tick of the close. A REST
 * snapshot poll runs every twelve seconds. refresh() took the poll's
 * body whole, positions included, so a poll ISSUED before a close and
 * ANSWERED after it reinstated the position: a textbook lost update.
 * "Two or three goes" is the retry eventually landing outside that
 * twelve-second window, which is the signature of a race and not of a
 * broker problem.
 *
 * Neither the order path nor the expert was slow: the EA polls its
 * command queue every 100ms. What took twelve seconds was the DESK
 * noticing. So this is tested where the bug is - at the reconciliation
 * - and the real functions are read out of app.js and executed, rather
 * than grepped for, because "does a stale answer win" is a question a
 * regex cannot ask.
 *
 *     node tests/position-reconcile.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");

let pass = 0;
let fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
}

/* The two functions under test, lifted verbatim. Slicing them out
   rather than loading app.js whole keeps this a unit test: app.js
   wants a document, a WebSocket and a backend before it will run. */
function lift(name) {
  const at = src.indexOf("function " + name + "(");
  if (at < 0) throw new Error("app.js no longer defines " + name);
  let depth = 0;
  let i = src.indexOf("{", at);
  const start = i;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  return src.slice(at, i + 1) + "\n";
}

const TTL = Number((src.match(/const CLOSED_TICKET_TTL = (\d+)/) || [])[1] || 0);
check("the suppression has a stated lifetime",
  TTL >= 30000 && TTL <= 600000,
  "a desk left open must not hide a ticket for ever");

const sandbox = {
  S: { _closedTickets: null, _posTruthAt: 0, snap: { positions: [] } },
  CLOSED_TICKET_TTL: TTL,
  Date: { now: () => sandbox.NOW },
  NOW: 1000,
  console,
};
vm.createContext(sandbox);
vm.runInContext(lift("suppressTicket") + lift("adoptPositions"), sandbox);

const { S } = sandbox;
const P = (ticket) => ({ ticket, symbol: "XAUUSD" });
const at = (t) => { sandbox.NOW = t; };

/* ---------------------------------------------------------------
   The reported race, played out in order.
--------------------------------------------------------------- */
at(1000);
S.snap.positions = [P(1), P(2)];
const issuedAt = sandbox.NOW;          // the poll goes out

at(1200);                               // the trader closes #1
sandbox.suppressTicket(1);
S.snap.positions = sandbox.adoptPositions(S.snap.positions);
check("the row goes the moment the broker confirms, not on the next poll",
  S.snap.positions.length === 1 && S.snap.positions[0].ticket === 2,
  "this is the whole of the reported 'closing is very slow'");

at(1400);                               // the pre-close poll finally lands
const held = S.snap.positions;
const stalePoll = [P(1), P(2)];
const adopted = (S._posTruthAt > issuedAt) ? held : sandbox.adoptPositions(stalePoll);
check("a snapshot older than the close cannot reinstate the position",
  adopted.length === 1,
  "the answer describes a world that no longer exists");

/* ---------------------------------------------------------------
   The filter is a second line of defence, not the only one.
--------------------------------------------------------------- */
S._posTruthAt = 0;
check("and if the stamp guard misses, the filter still catches it",
  sandbox.adoptPositions([P(1), P(2)]).length === 1,
  "two independent mechanisms, because one of them is a clock");

/* ---------------------------------------------------------------
   Nothing is hidden for longer than the server insists on it.
--------------------------------------------------------------- */
check("the ticket is released once the server stops reporting it",
  sandbox.adoptPositions([P(2)]).length === 1 && !S._closedTickets.has("1"),
  "the desk stops second-guessing the engine as soon as they agree");

at(2000);
sandbox.suppressTicket(7);
check("other positions are never touched",
  sandbox.adoptPositions([P(2), P(7), P(9)]).map((p) => p.ticket).join() === "2,9",
  "suppression is per ticket or it is censorship");

at(2000 + TTL + 1);
check("suppression expires on its own",
  sandbox.adoptPositions([P(7)]).length === 1,
  "a position the engine still reports after the TTL is real; show it");

check("a missing or zero ticket is not suppressible",
  (sandbox.suppressTicket(0), sandbox.suppressTicket(undefined),
   sandbox.adoptPositions([P(0)]).length === 1),
  "0 is what an absent ticket reads as; hiding on it would blank the book");

/* ---------------------------------------------------------------
   The wiring: both writers must go through the filter, or the one
   that does not becomes the way the bug returns.
--------------------------------------------------------------- */
check("the snapshot poll reconciles instead of replacing",
  /const issuedAt = Date\.now\(\);/.test(src) &&
  /S\._posTruthAt > issuedAt/.test(src) &&
  /S\.snap\.positions = adoptPositions\(S\.snap\.positions\)/.test(src),
  "S.snap = r.data took the poll's word for the book");

check("the live push stamps itself as the newer truth",
  /S\._posTruthAt = Date\.now\(\);\s*\n\s*S\.snap\.positions = adoptPositions\(raw\)/.test(src),
  "the socket is what the terminal sent at the moment of the fill");

check("closing one position suppresses its ticket",
  /suppressTicket\(ticket\);/.test(src),
  "the confirmation is the only safe moment to hide a row");

check("and closing everything suppresses all of them",
  /open\.forEach\(suppressTicket\)/.test(src),
  "flatten had the same race, one row at a time");

/* ---------------------------------------------------------------
   The expert going away must not blank the chart (reported 2).
--------------------------------------------------------------- */
check("a detached expert leaves the bars on screen",
  /S\.eaOffline = true;/.test(src) && !/forgetSeries\(\);\s*\n\s*\}\s*\n\s*if \(S\.chartFocus/.test(src),
  "blanking lost history that cannot be re-fetched with nothing attached");

check("but the desk says so, rather than looking live",
  /charts\.offline_title/.test(src) && /ea-offline/.test(src),
  "a stopped feed that looks running is the dangerous state");

const ea = fs.readFileSync(path.join(ROOT, "engine/ea/AurionBridge.mq5"), "utf8");
check("the expert says goodbye when its chart closes, not only on removal",
  /REASON_CHARTCLOSE/.test(ea) && /REASON_CLOSE/.test(ea),
  "otherwise the desk waits out the 18s heartbeat before it notices");

check("but stays quiet for a re-init that comes straight back",
  !/REASON_PARAMETERS/.test(ea) && !/REASON_CHARTCHANGE/.test(ea),
  "announcing those would flicker the chart out and back on a timeframe change");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
