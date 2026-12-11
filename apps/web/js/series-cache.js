/* ===========================================================================
   AURION — what the desk already has, and what it still needs
   ===========================================================================
   Three reports, one cause.

     * "when the EA drops, the desk downloads the chart again even
       though it already had it";
     * "when AURION is restarted while the EA is on the chart, the
       charts get mixed up";
     * "chart downloads should be faster, and the desk has to cope with
       a hundred live charts without slowing down".

   The desk held its bars in a small map and, every time anything
   reminded it of a symbol - an agent list, a reconnect, opening the
   chart page - it asked the engine for the whole series again. On one
   chart that is a wasted second. On a hundred it is a hundred requests
   for data already in memory, which is most of the "it gets slower and
   slower" and all of the "it downloads it again".

   What lives here is the arithmetic of that decision and nothing else:
   given the bars already held and the clock, say whether a series
   needs the whole history, only the tail since its last bar, or
   nothing at all; and merge a tail into a series without duplicating
   or re-ordering a single bar.

   No DOM, no fetch, no state - so the rule that decides whether a
   download happens can be tested as a function, which is what it is.

   Two deliberate limits:

     * **A series is one symbol on one timeframe.** Every function here
       is handed the key and refuses to mix two of them. The "charts
       get mixed up" report is exactly that mistake made somewhere
       else, and nothing here may be the place it happens again.

     * **A gap is never guessed.** When the held bars do not reach back
       far enough, or their head cannot be dated, the answer is the
       full download. A top-up that silently skipped missing bars would
       leave a hole in the middle of the chart, which is worse than the
       wait it saved.
   =========================================================================== */
(function (global) {
  "use strict";

  /** One bar of each timeframe, in seconds. An unknown one is M15. */
  const TF_SECONDS = {
    M1: 60, M2: 120, M3: 180, M4: 240, M5: 300, M6: 360,
    M10: 600, M12: 720, M15: 900, M20: 1200, M30: 1800,
    H1: 3600, H2: 7200, H3: 10800, H4: 14400, H6: 21600,
    H8: 28800, H12: 43200, D1: 86400, W1: 604800, MN1: 2592000,
  };

  const FALLBACK_TF = "M15";

  function barSeconds(timeframe) {
    const key = String(timeframe || "").trim().toUpperCase();
    return TF_SECONDS[key] || TF_SECONDS[FALLBACK_TF];
  }

  /** A bar's time as milliseconds, or NaN when it cannot be read. */
  function barMs(bar) {
    if (!bar) return NaN;
    const raw = bar.t != null ? bar.t : bar.time;
    if (raw == null || raw === "") return NaN;
    if (typeof raw === "number") {
      /* Seconds or milliseconds: anything below this is a timestamp in
         seconds, because a millisecond value that small is 1970. */
      return raw < 1e11 ? raw * 1000 : raw;
    }
    const text = String(raw);
    /* A bare "2026-10-05T10:00:00" is UTC as far as every writer in
       this system is concerned - the EA, the MetaTrader5 package and
       the engine all speak UTC - but a browser reads it as local time
       and would put the head of the chart hours out, which is a gap
       the desk would then "fill". */
    const naive = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(text);
    const at = Date.parse(naive ? text.replace(" ", "T") + "Z" : text);
    return Number.isFinite(at) ? at : NaN;
  }

  /** The key a series is filed under. Empty when it is not a series. */
  function keyOf(symbol, timeframe) {
    const s = String(symbol || "").trim();
    const t = String(timeframe || "").trim();
    return s && t ? s + "|" + t : "";
  }

  /**
   * How stale a held series is, in bars.
   *
   * `null` when it cannot be known - no bars, or a head that will not
   * parse - because unknown is not "fresh". Every caller here treats
   * null as "download the lot", which is the safe direction.
   */
  function ageInBars(bars, nowMs, timeframe) {
    const list = Array.isArray(bars) ? bars : [];
    if (!list.length) return null;
    const head = barMs(list[list.length - 1]);
    if (!Number.isFinite(head)) return null;
    const now = Number(nowMs);
    if (!Number.isFinite(now)) return null;
    const span = barSeconds(timeframe) * 1000;
    return Math.max(0, Math.floor((now - head) / span));
  }

  /**
   * Does this series claim to be the one asked for?
   *
   * Only the ends are read: a slab that drifted mid-stream is the case
   * worth catching, and walking a quarter of a million rows on every
   * merge is not free. Bars with no symbol on them pass - older
   * engines and the backtester send bare OHLC, and refusing those
   * would empty every chart rather than fix one.
   */
  function barsAgree(bars, symbol) {
    const list = Array.isArray(bars) ? bars : [];
    if (!list.length || !symbol) return true;
    const mine = String(symbol).toUpperCase();
    for (const bar of [list[0], list[list.length - 1]]) {
      const sym = String((bar && bar.symbol) || "").toUpperCase();
      if (sym && sym !== mine) return false;
    }
    return true;
  }

  /**
   * What this series needs from the engine, right now.
   *
   *   { mode: "full",  count }  nothing usable is held - fetch it all
   *   { mode: "topup", count }  held and only a few bars behind
   *   { mode: "none",  count:0 } held and current - do not ask at all
   *
   * `topUp` is the slack: a few extra bars beyond the gap so the last
   * held bar is re-sent and can be corrected rather than trusted. The
   * forming bar is the one most likely to have changed since it was
   * stored, and re-reading it costs nothing next to re-reading the
   * month behind it.
   */
  function plan(held, opts) {
    const o = opts || {};
    const want = Math.max(1, Math.trunc(Number(o.want) || 0) || 1);
    const bars = Array.isArray(held) ? held : [];
    const symbol = o.symbol || "";
    if (!bars.length) return { mode: "full", count: want, why: "nothing held" };
    if (symbol && !barsAgree(bars, symbol)) {
      /* Bars that belong to something else are not stale data, they
         are wrong, and a chart of the wrong instrument is worse than
         no chart. This is the "charts get mixed up" report, refused
         before it can become a top-up onto a foreign series. */
      return { mode: "full", count: want, why: "held bars are another symbol's" };
    }
    /* Shorter than what is being drawn: the missing part is at the far
       END of the history, which no tail request can reach. */
    if (bars.length < want) return { mode: "full", count: want, why: "held series is too short" };
    const age = ageInBars(bars, o.nowMs, o.timeframe);
    if (age === null) return { mode: "full", count: want, why: "the head of the series cannot be dated" };
    const slack = Math.max(2, Math.trunc(Number(o.topUp) || 0) || 3);
    /* A gap longer than this is not a top-up, it is a hole: asking for
       a thousand bars to patch a series is both slower than the full
       download and far more likely to leave the chart with a missing
       stretch in the middle of it. */
    const maxTopUp = Math.max(10, Math.trunc(Number(o.maxTopUp) || 0) || 500);
    if (age <= 0) return { mode: "none", count: 0, age, why: "the head bar is the current one" };
    if (age + slack > maxTopUp || age >= want) {
      return { mode: "full", count: want, age, why: "too far behind to patch" };
    }
    return { mode: "topup", count: age + slack, age, why: "only the tail is missing" };
  }

  /**
   * A tail merged into a held series: no duplicates, no re-ordering.
   *
   * The tail wins wherever the two overlap. That is the whole point of
   * the slack in plan(): the last bars the desk holds are the ones
   * most likely to have been forming when they were stored, and the
   * fresh copy is the finished one.
   */
  function mergeTail(held, tail) {
    const base = Array.isArray(held) ? held : [];
    const extra = Array.isArray(tail) ? tail : [];
    if (!extra.length) return base.slice();
    if (!base.length) return extra.slice();
    const at = new Map();
    const out = [];
    for (const bar of base) {
      const t = barMs(bar);
      if (!Number.isFinite(t)) continue;
      at.set(t, out.length);
      out.push(bar);
    }
    let appended = false;
    for (const bar of extra) {
      const t = barMs(bar);
      if (!Number.isFinite(t)) continue;
      const i = at.get(t);
      if (i === undefined) {
        at.set(t, out.length);
        out.push(bar);
        appended = true;
      } else {
        out[i] = bar;
      }
    }
    /* Sorted only when something was actually added out of order. A
       tail normally arrives in order and after everything held, and
       sorting a quarter of a million bars for nothing is exactly the
       kind of per-message cost a hundred charts cannot afford. */
    if (appended) {
      let sorted = true;
      for (let i = 1; i < out.length; i += 1) {
        if (barMs(out[i]) < barMs(out[i - 1])) { sorted = false; break; }
      }
      if (!sorted) out.sort((a, b) => barMs(a) - barMs(b));
    }
    return out;
  }

  /**
   * Which series to drop so a hundred charts still fit in memory.
   *
   * Two budgets, because either one alone fails: a count alone lets
   * ten series of fifty thousand bars sit there, and a bar budget
   * alone lets a thousand tiny series pile up as a thousand map
   * entries. Least recently used goes first, and anything named in
   * `keep` - the series on screen, the cells of the current
   * arrangement - is never dropped whatever its age.
   *
   * Returns the keys to delete, rather than deleting them, so the
   * caller's store stays the caller's business and this stays a
   * function that can be tested.
   */
  function evict(entries, opts) {
    const o = opts || {};
    const maxSeries = Math.max(1, Math.trunc(Number(o.maxSeries) || 0) || 120);
    const maxBars = Math.max(1000, Math.trunc(Number(o.maxBars) || 0) || 400000);
    const keep = new Set((o.keep || []).filter(Boolean));
    const rows = Object.keys(entries || {}).map((key) => {
      const row = entries[key] || {};
      const bars = Array.isArray(row.bars) ? row.bars.length : 0;
      return { key, at: Number(row.at) || 0, bars };
    });
    let total = rows.reduce((sum, r) => sum + r.bars, 0);
    let count = rows.length;
    const drop = [];
    const order = rows
      .filter((r) => !keep.has(r.key))
      .sort((a, b) => a.at - b.at);
    for (const row of order) {
      if (count <= maxSeries && total <= maxBars) break;
      drop.push(row.key);
      count -= 1;
      total -= row.bars;
    }
    return drop;
  }

  const API = {
    TF_SECONDS, FALLBACK_TF, barSeconds, barMs, keyOf,
    ageInBars, barsAgree, plan, mergeTail, evict,
  };
  global.AurionSeriesCache = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
