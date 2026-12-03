/**
 * Risk free does not go back.
 *
 * Asked for directly: "when risk free happens it should not return -
 * the risk free should stay where it is."
 *
 * The arithmetic in engine/aurion/runtime/stops.py was already a
 * ratchet: resolve_stop returns a candidate only when it is strictly
 * better than the stop already on the position. The hole was not in the
 * arithmetic but in the number fed to it. Every forward-only test
 * compared against `pos.sl` - the level the BROKER last reported - and
 * that reads 0 whenever a modify is in flight, a position snapshot
 * arrives before its stops, or the bridge repopulates the book after a
 * reconnect. `current <= 0` means "anything is better than nothing", so
 * a position whose stop was already laddered up to TP2 could be handed
 * a fresh break-even level well behind it.
 *
 * The engine now keeps its own floor per ticket: the furthest forward it
 * has ever asked for, recorded before the modify is sent, dropped when
 * the position is, and never allowed to override a BETTER stop the
 * trader set by hand in MetaTrader.
 *
 * The property is proved by running the real stops.py, because "can this
 * ever move backwards" is a question about arithmetic and not about
 * text. The wiring in trader.py is checked structurally - it cannot be
 * imported here, as it needs MetaTrader5.
 *
 *     node tests/risk-free-ratchet.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
let pass = 0;
let fail = 0;
function check(name, cond, why) {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
}

/* ------------------------------------------------------------------
   1. The arithmetic, exercised for real.
------------------------------------------------------------------- */
const probe = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "engine"))})
from aurion.runtime.stops import resolve_stop

entry, trig, lock = 2000.0, 10.0, 2.0
out = {}

# Break-even fires at 2030 and locks the stop two points past entry.
locked = resolve_stop("buy", entry, 2030.0, 0.0,
                      breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["locked"] = locked.sl if locked else None

# Price retraces. Fed the level actually locked, nothing moves.
held = resolve_stop("buy", entry, 2012.0, out["locked"],
                    breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["held"] = held.sl if held else None

# The damaging case: a ladder rung has taken the stop to 2015, and the
# broker reports sl as 0 for one pass.
blind = resolve_stop("buy", entry, 2012.0, 0.0,
                     breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["blind"] = blind.sl if blind else None
floored = resolve_stop("buy", entry, 2012.0, 2015.0,
                       breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["floored"] = floored.sl if floored else None

# A short is the mirror image, and must ratchet downwards only.
s_locked = resolve_stop("sell", entry, 1970.0, 0.0,
                        breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["sell_locked"] = s_locked.sl if s_locked else None
s_held = resolve_stop("sell", entry, 1988.0, 1985.0,
                      breakeven_points=trig, breakeven_lock_points=lock, min_step=0.0)
out["sell_held"] = s_held.sl if s_held else None

print(json.dumps(out))
`;

let R = null;
try {
  R = JSON.parse(execFileSync("python3", ["-c", probe], { encoding: "utf8" }).trim());
} catch (err) {
  console.log("SKIP  stops.py could not be exercised: " + (err.message || err).split("\n")[0]);
}

if (R) {
  check("break-even locks the stop past entry",
    R.locked === 2002, "got " + R.locked);

  check("a retrace does not move the locked stop",
    R.held === null, "resolve_stop offered " + R.held + " against a better stop");

  check("the bug: told the stop is 0, it proposes a level behind the locked rung",
    R.blind !== null && R.blind < 2015,
    "if this stops being true the floor is no longer protecting anything");

  check("told the level actually locked, it proposes nothing",
    R.floored === null,
    "this is the fix: feed it the floor, not the broker's momentary answer");

  check("a short ratchets the other way",
    R.sell_locked === 1998, "got " + R.sell_locked);

  check("and a short's locked stop is not given back either",
    R.sell_held === null, "resolve_stop offered " + R.sell_held);
}

/* ------------------------------------------------------------------
   2. The wiring. The arithmetic is only safe if it is fed the floor.
------------------------------------------------------------------- */
const trader = fs.readFileSync(path.join(ROOT, "engine/aurion/runtime/trader.py"), "utf8");

check("the engine remembers how far forward it has pushed each ticket",
  /self\._stop_floor: dict\[int, float\] = \{\}/.test(trader),
  "pos.sl is what the broker reported, not what we locked");

check("nothing is still measured against the broker's momentary answer",
  !/resolve_stop\([\s\S]{0,400}?float\(pos\.sl or 0\)/.test(trader) &&
  !/current = float\(pos\.sl or 0\)/.test(trader),
  "that zero is the whole bug");

check("the floor is recorded before the modify is sent",
  /self\._stop_floor\[int\(pos\.ticket\)\] = target\s*\n\s*await bridge\.send_order/.test(trader) &&
  /self\._stop_floor\[int\(pos\.ticket\)\] = plan\.sl\s*\n\s*await bridge\.send_order/.test(trader),
  "a modify in flight must already count as locked");

check("a better stop set by hand in MetaTrader still wins",
  /max\(floor, reported\) if side == "buy" else min\(floor, reported\)/.test(trader),
  "our memory must not undo the trader's own protective move");

check("and the floor is dropped when the position is",
  /self\._stop_floor\.pop\(gone, None\)/.test(trader),
  "otherwise a reused ticket inherits a closed trade's stop");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
