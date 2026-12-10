/* ===========================================================================
   AURION — prop challenge stages
   ===========================================================================
   A funded-account challenge is not one target, it is a ladder: pass
   phase one, pass phase two, then trade funded. The desk already knew
   every RULE of a prop account - the daily loss, the drawdown, the
   lot caps - and knew nothing at all about WHERE IN THE CHALLENGE the
   trader was. That is the one thing they check every morning.

   What lives here is the arithmetic of that ladder and nothing else:
   given a list of stages, a starting balance and where the account is
   now, say which stage is running, how far through it is, and whether
   the thing has been passed or lost. No DOM, no storage, no network -
   so it can be tested as a function, which is what it is.

   Two deliberate limits:

   * A stage's target is a PROFIT target measured from the balance the
     stage started at, because that is how every firm writes it. It is
     not measured from equity, which moves with open trades and would
     declare a pass in the middle of a position that has not closed.

   * Failure is reported from the rules the engine already enforces -
     the prop guard's own lock - rather than recomputed here. Two
     places deciding that an account is dead is one place too many.
   =========================================================================== */
(function (global) {
  "use strict";

  /** The ladder a trader gets before they have written their own. */
  const DEFAULT_STAGES = [
    { name: "phase1", target: 8 },
    { name: "phase2", target: 5 },
  ];

  const num = (v, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  };

  /**
   * Clean a stored or user-entered ladder into something the rest of
   * this file can trust: at most eight stages, every target a positive
   * number, every name a short string.
   *
   * Eight because a challenge with nine phases does not exist and an
   * unbounded list is a way to make the settings page unusable with a
   * stuck key.
   */
  function normalise(stages) {
    const out = [];
    for (const s of Array.isArray(stages) ? stages : []) {
      if (!s) continue;
      const target = num(s.target, NaN);
      if (!Number.isFinite(target) || target <= 0) continue;
      out.push({
        name: String(s.name || "").slice(0, 40),
        target: Math.min(1000, Math.round(target * 100) / 100),
      });
      if (out.length >= 8) break;
    }
    return out;
  }

  /**
   * Where the challenge stands.
   *
   * `state` carries what the desk has stored: the ladder, the balance
   * the current stage began at, and how many stages are already behind
   * it. `now` carries what is true today: the balance, and whether the
   * prop guard has locked the account.
   *
   * Returns one object describing every stage - passed, running or
   * still ahead - plus the verdict for the challenge as a whole.
   */
  function evaluate(state, now) {
    const st = state || {};
    const stages = normalise(st.stages);
    const at = Math.max(0, Math.min(stages.length, Math.trunc(num(st.index, 0))));
    const start = num(st.start, NaN);
    const balance = num(now && now.balance, NaN);
    const locked = Boolean(now && now.locked);

    /* No ladder, or no balance to measure it against: say so rather
       than reporting a zero, which would draw an empty bar and read
       as "no progress" instead of "nothing to report". */
    const known = Number.isFinite(start) && start > 0 && Number.isFinite(balance);
    const gain = known ? ((balance - start) / start) * 100 : null;

    const rows = stages.map((s, i) => {
      if (i < at) return { ...s, i, state: "passed", pct: 100, gain: null };
      if (i > at) return { ...s, i, state: "ahead", pct: 0, gain: null };
      if (locked) return { ...s, i, state: "failed", pct: barPct(gain, s.target), gain };
      const done = gain !== null && gain >= s.target;
      return { ...s, i, state: done ? "passed" : "running", pct: barPct(gain, s.target), gain };
    });

    const everyPassed = rows.length > 0 && rows.every((r) => r.state === "passed");
    const verdict = locked ? "failed" : (everyPassed ? "funded" : (rows.length ? "running" : "none"));

    return {
      stages: rows,
      index: at,
      gain,
      known,
      verdict,
      /* The one the interface draws large. With the whole ladder
         finished there is no current stage, so the last one stands in
         - the alternative is a panel that empties at the moment the
         trader most wants to look at it. */
      current: rows[Math.min(at, rows.length - 1)] || null,
    };
  }

  /** A target's progress as a percentage of itself, floored and capped. */
  function barPct(gain, target) {
    if (gain === null || !Number.isFinite(gain) || !(target > 0)) return 0;
    return Math.max(0, Math.min(100, (gain / target) * 100));
  }

  /**
   * Has something happened that the trader should be TOLD about?
   *
   * Called with the previous verdict and the current one. It answers
   * only on a transition, so a passed challenge does not throw its
   * confetti again on every snapshot for the rest of the week - which
   * is the failure mode of every celebration that is driven by state
   * instead of by change.
   */
  function announce(before, after) {
    if (!after) return null;
    const was = before || {};
    if (after.verdict === "failed" && was.verdict !== "failed") return "failed";
    if (after.verdict === "funded" && was.verdict !== "funded") return "funded";
    const wasAt = Math.trunc(num(was.index, -1));
    const nowPassed = after.stages.filter((s) => s.state === "passed").length;
    const wasPassed = Math.max(0, wasAt);
    if (nowPassed > wasPassed && after.verdict !== "funded") return "stage";
    return null;
  }

  /**
   * The ladder advanced by one, ready to be stored.
   *
   * The next stage starts from the balance the last one ENDED at, not
   * from the original deposit: a firm resets the target at each phase,
   * and measuring phase two from the phase-one starting balance would
   * hand the trader a target they had already met.
   */
  function advance(state, balance) {
    const st = state || {};
    const stages = normalise(st.stages);
    const at = Math.max(0, Math.min(stages.length, Math.trunc(num(st.index, 0))));
    const bal = num(balance, NaN);
    return {
      ...st,
      stages,
      index: Math.min(stages.length, at + 1),
      start: Number.isFinite(bal) && bal > 0 ? bal : st.start,
    };
  }

  /**
   * The ladder as a REPLAY walks it.
   *
   * A backtest produces one cumulative profit figure and the ladder is
   * walked with it: the first stage takes as much of the gain as its
   * target needs, the next takes what is left, and so on.
   *
   * The thing this adds over doing that arithmetic inline is the
   * `best` mark. Asked for in those words: once a stage is passed in a
   * backtest it must be locked and never change again. A replay's gain
   * goes up and down - a stage passed on bar four hundred would
   * un-pass itself on bar four hundred and one when the open trade
   * gave half of it back, and the trader would watch a green rung turn
   * amber. So the walk is done against the HIGH-WATER gain, not
   * today's: `best` is carried from the previous call, raised when the
   * run beats it, and never lowered.
   *
   * `dead` is the prop guard's lock. It kills the stage that was
   * running when the breach happened and leaves the ones already
   * banked alone - which is what a firm does.
   *
   * Returns the rows, the mark to carry into the next call, how many
   * rungs are behind the run, and `complete`: every stage passed, the
   * moment the run should stop and the trader should be told.
   */
  function replay(gain, stages, prev) {
    const list = normalise(stages);
    const now = num(gain, NaN);
    const was = num(prev && prev.best, -Infinity);
    const dead = Boolean(prev && prev.dead);
    const known = Number.isFinite(now);
    /* A mark is only ever raised. An unknown gain cannot lower it
       either - a snapshot that reported nothing is not a loss. */
    const best = Math.max(known ? now : -Infinity, was);
    const have = Number.isFinite(best) ? best : NaN;
    let left = have;
    const rows = list.map((sg, i) => {
      const target = num(sg.target, 0);
      const got = Number.isFinite(left) ? Math.max(0, Math.min(target, left)) : 0;
      if (Number.isFinite(left)) left -= got;
      const passed = target > 0 && got >= target - 1e-9;
      const state = passed ? "passed" : (dead ? "failed" : (got > 0 ? "running" : "ahead"));
      return {
        name: sg.name,
        target,
        got,
        i,
        pct: barPct(got, target),
        state,
      };
    });
    const passed = rows.filter((r) => r.state === "passed").length;
    return {
      stages: rows,
      best: Number.isFinite(best) ? best : null,
      known,
      gain: known ? now : null,
      passed,
      complete: rows.length > 0 && passed === rows.length,
    };
  }

  const API = { DEFAULT_STAGES, normalise, evaluate, announce, advance, barPct, replay };
  global.AurionPropStages = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
