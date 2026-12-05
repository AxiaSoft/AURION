/* ===========================================================================
   AURION — series transforms and indicator mathematics
   ===========================================================================
   Everything in this file is pure: bars in, numbers out. No canvas, no DOM.
   That is deliberate - it is the half of the charting stack that can be
   tested without a browser, and apps/web/js/chart-math.test.cjs does exactly
   that against hand-computed values.

   A "row" is the engine's normalised bar: { t, o, h, l, c, v }.

   Two rules hold throughout:

     1. Nothing here invents data. A transform that cannot be computed from
        OHLCV is not in this file, and is not offered in the interface.
     2. Every series returns one value per input row, with null for the
        warm-up period, so a plot never has to guess where a line starts.
   =========================================================================== */
(function (global) {
  "use strict";

  /* ------------------------------------------------------------------ util */

  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

  /** Simple moving average over a field, null until the window is full. */
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    if (period < 1) return out;
    let sum = 0, have = 0;
    for (let i = 0; i < values.length; i++) {
      const v = num(values[i]);
      if (v === null) { sum = 0; have = 0; continue; }
      sum += v; have++;
      if (have > period) { sum -= num(values[i - period]) || 0; have = period; }
      if (have === period) out[i] = sum / period;
    }
    return out;
  }

  /** Exponential moving average, seeded with the first SMA so it is stable. */
  function ema(values, period) {
    const out = new Array(values.length).fill(null);
    if (period < 1) return out;
    const k = 2 / (period + 1);
    let prev = null, sum = 0, have = 0;
    for (let i = 0; i < values.length; i++) {
      const v = num(values[i]);
      if (v === null) continue;
      if (prev === null) {
        sum += v; have++;
        if (have === period) { prev = sum / period; out[i] = prev; }
        continue;
      }
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  /** Weighted moving average - recent bars weigh proportionally more. */
  function wma(values, period) {
    const out = new Array(values.length).fill(null);
    const denom = (period * (period + 1)) / 2;
    for (let i = period - 1; i < values.length; i++) {
      let acc = 0, ok = true;
      for (let j = 0; j < period; j++) {
        const v = num(values[i - period + 1 + j]);
        if (v === null) { ok = false; break; }
        acc += v * (j + 1);
      }
      if (ok) out[i] = acc / denom;
    }
    return out;
  }

  /** Wilder's smoothing - the average ATR and RSI are actually defined with. */
  function rma(values, period) {
    const out = new Array(values.length).fill(null);
    let prev = null, sum = 0, have = 0;
    for (let i = 0; i < values.length; i++) {
      const v = num(values[i]);
      if (v === null) continue;
      if (prev === null) {
        sum += v; have++;
        if (have === period) { prev = sum / period; out[i] = prev; }
        continue;
      }
      prev = (prev * (period - 1) + v) / period;
      out[i] = prev;
    }
    return out;
  }

  /** Population standard deviation over a rolling window. */
  function stdev(values, period) {
    const out = new Array(values.length).fill(null);
    for (let i = period - 1; i < values.length; i++) {
      let sum = 0, ok = true;
      for (let j = 0; j < period; j++) {
        const v = num(values[i - j]);
        if (v === null) { ok = false; break; }
        sum += v;
      }
      if (!ok) continue;
      const mean = sum / period;
      let acc = 0;
      for (let j = 0; j < period; j++) acc += Math.pow(num(values[i - j]) - mean, 2);
      out[i] = Math.sqrt(acc / period);
    }
    return out;
  }

  function closes(rows) { return rows.map((r) => r.c); }
  function highs(rows) { return rows.map((r) => r.h); }
  function lows(rows) { return rows.map((r) => r.l); }
  function hlc3(rows) { return rows.map((r) => (r.h + r.l + r.c) / 3); }

  /** True range per bar - the first bar has no previous close to reach for. */
  function trueRange(rows) {
    return rows.map((r, i) => {
      if (i === 0) return r.h - r.l;
      const pc = rows[i - 1].c;
      return Math.max(r.h - r.l, Math.abs(r.h - pc), Math.abs(r.l - pc));
    });
  }

  function atr(rows, period) { return rma(trueRange(rows), period); }

  /** Relative strength index, Wilder. Flat input gives 100 by definition. */
  function rsi(rows, period) {
    const gains = [], losses = [];
    for (let i = 0; i < rows.length; i++) {
      if (i === 0) { gains.push(null); losses.push(null); continue; }
      const d = rows[i].c - rows[i - 1].c;
      gains.push(Math.max(0, d));
      losses.push(Math.max(0, -d));
    }
    const ag = rma(gains, period);
    const al = rma(losses, period);
    return ag.map((g, i) => {
      if (g === null || al[i] === null) return null;
      if (al[i] === 0) return 100;
      const rs = g / al[i];
      return 100 - 100 / (1 + rs);
    });
  }

  function macd(rows, fast, slow, signal) {
    const c = closes(rows);
    const f = ema(c, fast), s = ema(c, slow);
    const line = f.map((v, i) => (v === null || s[i] === null ? null : v - s[i]));
    const sig = ema(line, signal);
    const hist = line.map((v, i) => (v === null || sig[i] === null ? null : v - sig[i]));
    return { line, signal: sig, hist };
  }

  function bollinger(rows, period, mult) {
    const c = closes(rows);
    const mid = sma(c, period);
    const sd = stdev(c, period);
    return {
      mid,
      upper: mid.map((m, i) => (m === null || sd[i] === null ? null : m + sd[i] * mult)),
      lower: mid.map((m, i) => (m === null || sd[i] === null ? null : m - sd[i] * mult)),
    };
  }

  function donchian(rows, period) {
    const up = new Array(rows.length).fill(null);
    const dn = new Array(rows.length).fill(null);
    const mid = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = 0; j < period; j++) {
        hi = Math.max(hi, rows[i - j].h);
        lo = Math.min(lo, rows[i - j].l);
      }
      up[i] = hi; dn[i] = lo; mid[i] = (hi + lo) / 2;
    }
    return { upper: up, lower: dn, mid };
  }

  /**
   * Stochastic oscillator. %K over `period`, smoothed by `smoothK`, and %D as
   * the moving average of that.
   */
  function stochastic(rows, period, smoothK, smoothD) {
    const raw = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = 0; j < period; j++) {
        hi = Math.max(hi, rows[i - j].h);
        lo = Math.min(lo, rows[i - j].l);
      }
      raw[i] = hi === lo ? 50 : ((rows[i].c - lo) / (hi - lo)) * 100;
    }
    const k = smoothK > 1 ? sma(raw, smoothK) : raw;
    return { k, d: sma(k, smoothD) };
  }

  /**
   * Volume-weighted average price over the visible window.
   *
   * A true VWAP resets at the session open; the desk charts a rolling window
   * of bars whose session boundaries it cannot always know, so this is
   * anchored at the first bar handed to it and labelled "anchored VWAP" in
   * the interface rather than pretending to be the session figure.
   */
  function vwap(rows) {
    let pv = 0, vol = 0;
    return rows.map((r) => {
      const v = r.v > 0 ? r.v : 1;
      pv += ((r.h + r.l + r.c) / 3) * v;
      vol += v;
      return vol ? pv / vol : null;
    });
  }

  /* ============================================================
     The second shelf of indicators
     ============================================================
     Everything above is what the desk shipped with. What follows is
     the set a trader arriving from any public charting site expects
     to find and did not: a trend cloud, a trailing stop, a strength
     index, two volume-flow measures and the usual oscillators.

     All of them are written the same way as the first shelf - arrays
     the length of `rows`, null where there is not enough history, no
     exceptions thrown on a short series - because the drawing code
     downstream trusts that shape and nothing else.
     ============================================================ */

  /** Hull moving average: fast, and far less laggy than an EMA. */
  function hma(values, period) {
    const half = wma(values, Math.max(1, Math.round(period / 2)));
    const full = wma(values, period);
    const raw = half.map((v, i) => (v === null || full[i] === null ? null : 2 * v - full[i]));
    return wma(raw, Math.max(1, Math.round(Math.sqrt(period))));
  }

  /** Volume-weighted moving average. Where the volume was, weighted. */
  function vwma(rows, period) {
    const out = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      let pv = 0, v = 0;
      for (let j = 0; j < period; j++) {
        const r = rows[i - j];
        const vol = r.v > 0 ? r.v : 1;
        pv += r.c * vol; v += vol;
      }
      out[i] = v ? pv / v : null;
    }
    return out;
  }

  /**
   * Ichimoku Kinko Hyo.
   *
   * Two of its five lines are drawn in the FUTURE and one in the past -
   * that displacement is the indicator, not a decoration - so the two
   * spans are returned already shifted forward by `span` bars and the
   * lagging line already shifted back. Callers draw them against the
   * same index as everything else and the offsets come out right.
   */
  function ichimoku(rows, conv, base, spanB, disp) {
    const mid = (period, i) => {
      if (i < period - 1) return null;
      let hi = -Infinity, lo = Infinity;
      for (let j = 0; j < period; j++) { hi = Math.max(hi, rows[i - j].h); lo = Math.min(lo, rows[i - j].l); }
      return (hi + lo) / 2;
    };
    const n = rows.length;
    const tenkan = new Array(n).fill(null);
    const kijun = new Array(n).fill(null);
    const a = new Array(n).fill(null);
    const b = new Array(n).fill(null);
    const chikou = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      tenkan[i] = mid(conv, i);
      kijun[i] = mid(base, i);
    }
    for (let i = 0; i < n; i++) {
      const at = i - disp;
      if (at >= 0 && tenkan[at] !== null && kijun[at] !== null) a[i] = (tenkan[at] + kijun[at]) / 2;
      if (at >= 0) b[i] = mid(spanB, at);
      if (i + disp < n) chikou[i] = rows[i + disp].c;
    }
    return { tenkan, kijun, spanA: a, spanB: b, chikou };
  }

  /**
   * Parabolic SAR, Wilder's own recursion.
   *
   * The acceleration steps up only when the trend makes a NEW extreme,
   * and the stop is never allowed inside the last two bars' range -
   * both rules are what stops it whipsawing, and both are the ones
   * most reimplementations quietly drop.
   */
  function psar(rows, step, maxStep) {
    const n = rows.length;
    const out = new Array(n).fill(null);
    if (n < 2) return out;
    let up = rows[1].c >= rows[0].c;
    let sar = up ? rows[0].l : rows[0].h;
    let ep = up ? rows[0].h : rows[0].l;
    let af = step;
    for (let i = 1; i < n; i++) {
      sar = sar + af * (ep - sar);
      if (up) {
        sar = Math.min(sar, rows[i - 1].l, rows[Math.max(0, i - 2)].l);
        if (rows[i].l < sar) { up = false; sar = ep; ep = rows[i].l; af = step; }
        else if (rows[i].h > ep) { ep = rows[i].h; af = Math.min(maxStep, af + step); }
      } else {
        sar = Math.max(sar, rows[i - 1].h, rows[Math.max(0, i - 2)].h);
        if (rows[i].h > sar) { up = true; sar = ep; ep = rows[i].h; af = step; }
        else if (rows[i].l < ep) { ep = rows[i].l; af = Math.min(maxStep, af + step); }
      }
      out[i] = sar;
    }
    return out;
  }

  /** Average directional index, with the two directional lines. */
  function adx(rows, period) {
    const n = rows.length;
    const plus = new Array(n).fill(null), minus = new Array(n).fill(null);
    for (let i = 1; i < n; i++) {
      const upMove = rows[i].h - rows[i - 1].h;
      const downMove = rows[i - 1].l - rows[i].l;
      plus[i] = (upMove > downMove && upMove > 0) ? upMove : 0;
      minus[i] = (downMove > upMove && downMove > 0) ? downMove : 0;
    }
    const tr = rma(trueRange(rows), period);
    const p = rma(plus, period), m = rma(minus, period);
    const pdi = p.map((v, i) => (v === null || !tr[i] ? null : (v / tr[i]) * 100));
    const mdi = m.map((v, i) => (v === null || !tr[i] ? null : (v / tr[i]) * 100));
    const dx = pdi.map((v, i) => {
      if (v === null || mdi[i] === null) return null;
      const sum = v + mdi[i];
      return sum ? (Math.abs(v - mdi[i]) / sum) * 100 : 0;
    });
    return { adx: rma(dx, period), plus: pdi, minus: mdi };
  }

  /** Commodity channel index, on the typical price. */
  function cci(rows, period) {
    const tp = hlc3(rows);
    const avg = sma(tp, period);
    const out = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      if (avg[i] === null) continue;
      let dev = 0;
      for (let j = 0; j < period; j++) dev += Math.abs(tp[i - j] - avg[i]);
      const mad = dev / period;
      out[i] = mad ? (tp[i] - avg[i]) / (0.015 * mad) : 0;
    }
    return out;
  }

  /** Williams %R: the stochastic read from the top of the range down. */
  function williams(rows, period) {
    const out = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = 0; j < period; j++) { hi = Math.max(hi, rows[i - j].h); lo = Math.min(lo, rows[i - j].l); }
      out[i] = hi === lo ? -50 : ((hi - rows[i].c) / (hi - lo)) * -100;
    }
    return out;
  }

  /** On-balance volume. A running total signed by the bar's direction. */
  function obv(rows) {
    let total = 0;
    return rows.map((r, i) => {
      if (i === 0) return 0;
      const v = r.v > 0 ? r.v : 0;
      if (r.c > rows[i - 1].c) total += v;
      else if (r.c < rows[i - 1].c) total -= v;
      return total;
    });
  }

  /** Money flow index: the RSI of money flow rather than of price. */
  function mfi(rows, period) {
    const tp = hlc3(rows);
    const out = new Array(rows.length).fill(null);
    for (let i = period; i < rows.length; i++) {
      let pos = 0, neg = 0;
      for (let j = 0; j < period; j++) {
        const at = i - j;
        const flow = tp[at] * (rows[at].v > 0 ? rows[at].v : 1);
        if (tp[at] > tp[at - 1]) pos += flow;
        else if (tp[at] < tp[at - 1]) neg += flow;
      }
      out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
    }
    return out;
  }

  /** Chaikin money flow: where in its range each bar closed, volume-weighted. */
  function cmf(rows, period) {
    const out = new Array(rows.length).fill(null);
    for (let i = period - 1; i < rows.length; i++) {
      let mf = 0, vol = 0;
      for (let j = 0; j < period; j++) {
        const r = rows[i - j];
        const span = r.h - r.l;
        const v = r.v > 0 ? r.v : 1;
        mf += (span ? ((r.c - r.l) - (r.h - r.c)) / span : 0) * v;
        vol += v;
      }
      out[i] = vol ? mf / vol : null;
    }
    return out;
  }

  /** Keltner channels: an EMA with ATR bands, not standard-deviation ones. */
  function keltner(rows, period, mult) {
    const mid = ema(closes(rows), period);
    const range = atr(rows, period);
    return {
      mid,
      upper: mid.map((m, i) => (m === null || range[i] === null ? null : m + range[i] * mult)),
      lower: mid.map((m, i) => (m === null || range[i] === null ? null : m - range[i] * mult)),
    };
  }

  /**
   * Supertrend: an ATR band that only ever moves in the trend's favour,
   * and flips when price closes through it. Returned with the direction,
   * so the line can be drawn in the colour of the side it is on.
   */
  function supertrend(rows, period, mult) {
    const n = rows.length;
    const range = atr(rows, period);
    const line = new Array(n).fill(null);
    const dir = new Array(n).fill(null);
    let upper = null, lower = null, trendUp = true;
    for (let i = 0; i < n; i++) {
      if (range[i] === null) continue;
      const mid = (rows[i].h + rows[i].l) / 2;
      let u = mid + mult * range[i];
      let l = mid - mult * range[i];
      // The band ratchets: it may tighten towards price but never widen
      // away from it while the trend holds. Without this the stop walks
      // backwards on a quiet bar and stops being a stop.
      if (upper !== null && rows[i - 1] && rows[i - 1].c <= upper) u = Math.min(u, upper);
      if (lower !== null && rows[i - 1] && rows[i - 1].c >= lower) l = Math.max(l, lower);
      if (upper !== null) trendUp = rows[i].c > upper ? true : (rows[i].c < lower ? false : trendUp);
      upper = u; lower = l;
      line[i] = trendUp ? l : u;
      dir[i] = trendUp ? 1 : -1;
    }
    return { line, dir };
  }

  /** Rate of change, as a percentage of the bar `period` ago. */
  function roc(rows, period) {
    const c = closes(rows);
    return c.map((v, i) => (i < period || !c[i - period] ? null : ((v - c[i - period]) / c[i - period]) * 100));
  }

  /** Awesome oscillator: the gap between a fast and a slow median average. */
  function awesome(rows, fast, slow) {
    const med = rows.map((r) => (r.h + r.l) / 2);
    const f = sma(med, fast), s = sma(med, slow);
    return f.map((v, i) => (v === null || s[i] === null ? null : v - s[i]));
  }

  /* -------------------------------------------------------------- series -- */

  /**
   * Heikin Ashi. The close is the bar's average, the open is the midpoint of
   * the previous synthetic bar, and the extremes take the real ones into
   * account - which is what smooths the series.
   */
  function heikin(rows) {
    const out = [];
    let po = null, pc = null;
    for (const r of rows) {
      const c = (r.o + r.h + r.l + r.c) / 4;
      const o = po === null ? (r.o + r.c) / 2 : (po + pc) / 2;
      out.push({
        t: r.t, o, c, v: r.v,
        h: Math.max(r.h, o, c),
        l: Math.min(r.l, o, c),
      });
      po = o; pc = c;
    }
    return out;
  }

  /**
   * Renko. Bricks of a fixed price size, drawn only when price has actually
   * travelled that far, so time is no longer the x axis.
   *
   * The brick size defaults to the ATR of the series rather than a round
   * number: a fixed 10-pip brick is meaningless on an index and invisible on
   * a currency pair.
   */
  function renko(rows, size) {
    if (!rows.length) return [];
    let brick = Number(size) || 0;
    if (!brick) {
      const a = atr(rows, Math.min(14, Math.max(2, rows.length - 1)));
      const last = a.filter((v) => v !== null).pop();
      brick = last || (rows[0].c * 0.002) || 1;
    }
    if (!(brick > 0)) return [];
    const out = [];
    let base = Math.floor(rows[0].c / brick) * brick;
    for (const r of rows) {
      let guard = 0;
      while (r.c >= base + brick * 2 && guard++ < 500) {
        out.push({ t: r.t, o: base + brick, c: base + brick * 2, h: base + brick * 2, l: base + brick, v: r.v });
        base += brick;
      }
      while (r.c <= base - brick && guard++ < 500) {
        out.push({ t: r.t, o: base, c: base - brick, h: base, l: base - brick, v: r.v });
        base -= brick;
      }
    }
    return out;
  }

  /**
   * Line Break. A new block is drawn when the close passes the extreme of the
   * last `count` blocks - the classic three-line break by default.
   */
  function lineBreak(rows, count) {
    const n = Math.max(1, Number(count) || 3);
    const out = [];
    for (const r of rows) {
      if (!out.length) {
        out.push({ t: r.t, o: r.o, c: r.c, h: Math.max(r.o, r.c), l: Math.min(r.o, r.c), v: r.v });
        continue;
      }
      const look = out.slice(-n);
      const hi = Math.max(...look.map((b) => Math.max(b.o, b.c)));
      const lo = Math.min(...look.map((b) => Math.min(b.o, b.c)));
      const last = out[out.length - 1];
      if (r.c > hi) out.push({ t: r.t, o: Math.max(last.o, last.c), c: r.c, h: r.c, l: Math.max(last.o, last.c), v: r.v });
      else if (r.c < lo) out.push({ t: r.t, o: Math.min(last.o, last.c), c: r.c, h: Math.min(last.o, last.c), l: r.c, v: r.v });
    }
    return out;
  }

  /** Least-squares fit over the closes: slope and intercept in bar space. */
  function regression(rows) {
    const n = rows.length;
    if (n < 2) return null;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) {
      sx += i; sy += rows[i].c; sxy += i * rows[i].c; sxx += i * i;
    }
    const denom = n * sxx - sx * sx;
    if (!denom) return null;
    const slope = (n * sxy - sx * sy) / denom;
    const intercept = (sy - slope * sx) / n;
    let dev = 0;
    for (let i = 0; i < n; i++) dev += Math.pow(rows[i].c - (intercept + slope * i), 2);
    return { slope, intercept, sigma: Math.sqrt(dev / n) };
  }

  /* ---------------------------------------------------------- the catalogue */

  /**
   * Every indicator the desk can actually compute, with where it is drawn and
   * what it is made of. The interface is generated from this table, so an
   * indicator cannot appear in the picker without a function behind it.
   *
   *   pane "main"  drawn over the candles
   *   pane "sub"   drawn in its own strip under the chart
   */
  const INDICATORS = [
    {
      id: "sma", group: "ma", pane: "main", short: "SMA",
      params: { period: 20 },
      plots: [{ key: "line", kind: "line", color: "gold" }],
      calc: (rows, p) => ({ line: sma(closes(rows), p.period) }),
    },
    {
      id: "ema", group: "ma", pane: "main", short: "EMA",
      params: { period: 50 },
      plots: [{ key: "line", kind: "line", color: "violet" }],
      calc: (rows, p) => ({ line: ema(closes(rows), p.period) }),
    },
    {
      id: "wma", group: "ma", pane: "main", short: "WMA",
      params: { period: 20 },
      plots: [{ key: "line", kind: "line", color: "accent" }],
      calc: (rows, p) => ({ line: wma(closes(rows), p.period) }),
    },
    {
      id: "bb", group: "volatility", pane: "main", short: "BB",
      params: { period: 20, mult: 2 },
      plots: [
        { key: "upper", kind: "line", color: "violet" },
        { key: "mid", kind: "line", color: "muted", dash: true },
        { key: "lower", kind: "line", color: "violet" },
      ],
      band: ["upper", "lower"],
      calc: (rows, p) => bollinger(rows, p.period, p.mult),
    },
    {
      id: "donchian", group: "volatility", pane: "main", short: "DC",
      params: { period: 20 },
      plots: [
        { key: "upper", kind: "line", color: "up" },
        { key: "mid", kind: "line", color: "muted", dash: true },
        { key: "lower", kind: "line", color: "down" },
      ],
      band: ["upper", "lower"],
      calc: (rows, p) => donchian(rows, p.period),
    },
    {
      /* Trading sessions. `zones` rather than lines, and `bounds`
         because an hour is the one parameter on this desk whose
         legal floor is 0 - the generic field would have refused
         midnight. */
      id: "sessions", group: "sessions", pane: "main", short: "SESS",
      /* LOCAL hours in each centre's own time zone, not UTC.
         Reported: the indicator "lies about the markets", and it did
         for half the year - fixed UTC windows are right in summer and
         an hour out all winter, because London and New York keep
         summer time and Tokyo does not. The hours below are the ones
         a trader in that city would name; the conversion to the
         bar's clock is done per bar, so the bands move with the
         clocks instead of pretending nothing happened. */
      params: {
        asia_open: 9, asia_close: 18,
        london_open: 8, london_close: 17,
        ny_open: 8, ny_close: 17,
      },
      bounds: {
        asia_open: [0, 24], asia_close: [0, 24],
        london_open: [0, 24], london_close: [0, 24],
        ny_open: [0, 24], ny_close: [0, 24],
      },
      plots: [
        /* Named, because a coloured block behind the candles that
           nobody can read is decoration. The chart prints the label
           in the band's own colour whenever the run is wide enough
           to hold it. */
        { key: "asia", kind: "zone", color: "violet", label: "ASIA" },
        { key: "london", kind: "zone", color: "accent2", label: "LONDON" },
        { key: "newyork", kind: "zone", color: "gold", label: "NEW YORK" },
      ],
      calc: (rows, p) => sessions(rows, p),
    },
    {
      id: "vwap", group: "volume", pane: "main", short: "VWAP",
      params: {},
      plots: [{ key: "line", kind: "line", color: "gold" }],
      calc: (rows) => ({ line: vwap(rows) }),
    },
    {
      id: "volume", group: "volume", pane: "sub", short: "Vol", height: 0.16,
      params: { ma: 20 },
      plots: [
        { key: "bars", kind: "histogram", color: "direction" },
        { key: "ma", kind: "line", color: "gold" },
      ],
      zero: true,
      calc: (rows, p) => ({
        bars: rows.map((r) => r.v || 0),
        ma: sma(rows.map((r) => r.v || 0), p.ma),
      }),
    },
    {
      id: "rsi", group: "momentum", pane: "sub", short: "RSI", height: 0.2,
      params: { period: 14 },
      range: [0, 100], guides: [30, 50, 70],
      plots: [{ key: "line", kind: "line", color: "violet" }],
      calc: (rows, p) => ({ line: rsi(rows, p.period) }),
    },
    {
      id: "macd", group: "momentum", pane: "sub", short: "MACD", height: 0.2,
      params: { fast: 12, slow: 26, signal: 9 },
      guides: [0],
      plots: [
        { key: "hist", kind: "histogram", color: "signed" },
        { key: "line", kind: "line", color: "accent" },
        { key: "signal", kind: "line", color: "gold" },
      ],
      calc: (rows, p) => macd(rows, p.fast, p.slow, p.signal),
    },
    {
      id: "stoch", group: "momentum", pane: "sub", short: "Stoch", height: 0.2,
      params: { period: 14, smoothK: 3, smoothD: 3 },
      range: [0, 100], guides: [20, 80],
      plots: [
        { key: "k", kind: "line", color: "accent" },
        { key: "d", kind: "line", color: "gold" },
      ],
      calc: (rows, p) => stochastic(rows, p.period, p.smoothK, p.smoothD),
    },
    {
      id: "atr", group: "volatility", pane: "sub", short: "ATR", height: 0.16,
      params: { period: 14 },
      plots: [{ key: "line", kind: "line", color: "gold" }],
      calc: (rows, p) => ({ line: atr(rows, p.period) }),
    },
    /* ---- the second shelf ------------------------------------- */
    {
      id: "hma", group: "ma", pane: "main", short: "HMA",
      params: { period: 21 },
      plots: [{ key: "line", kind: "line", color: "accent" }],
      calc: (rows, p) => ({ line: hma(closes(rows), p.period) }),
    },
    {
      id: "vwma", group: "ma", pane: "main", short: "VWMA",
      params: { period: 20 },
      plots: [{ key: "line", kind: "line", color: "violet" }],
      calc: (rows, p) => ({ line: vwma(rows, p.period) }),
    },
    {
      id: "ichimoku", group: "ma", pane: "main", short: "Ichimoku",
      params: { conv: 9, base: 26, spanB: 52, disp: 26 },
      plots: [
        { key: "tenkan", kind: "line", color: "accent" },
        { key: "kijun", kind: "line", color: "violet" },
        { key: "spanA", kind: "line", color: "up" },
        { key: "spanB", kind: "line", color: "down" },
        /* The lagging span is computed above but deliberately not
           plotted. It is the close drawn 26 bars BEHIND, so its last
           26 values do not exist yet - at the live edge, which is
           where this desk spends its life, it is a line that stops
           short of the newest candle and reads as a broken
           indicator. The cloud and the two averages are what the
           indicator is traded on; the lag is available to anything
           that wants it. */
      ],
      // The cloud is the point of it: the band between the two spans,
      // shaded, is what the indicator is read for.
      band: ["spanA", "spanB"],
      calc: (rows, p) => ichimoku(rows, p.conv, p.base, p.spanB, p.disp),
    },
    {
      id: "psar", group: "volatility", pane: "main", short: "PSAR",
      params: { step: 0.02, max: 0.2 },
      plots: [{ key: "dots", kind: "dots", color: "gold" }],
      calc: (rows, p) => ({ dots: psar(rows, p.step, p.max) }),
    },
    {
      id: "supertrend", group: "volatility", pane: "main", short: "ST",
      params: { period: 10, mult: 3 },
      plots: [{ key: "line", kind: "line", color: "directional" }],
      calc: (rows, p) => supertrend(rows, p.period, p.mult),
    },
    {
      id: "keltner", group: "volatility", pane: "main", short: "KC",
      params: { period: 20, mult: 2 },
      plots: [
        { key: "upper", kind: "line", color: "accent" },
        { key: "mid", kind: "line", color: "muted", dash: true },
        { key: "lower", kind: "line", color: "accent" },
      ],
      band: ["upper", "lower"],
      calc: (rows, p) => keltner(rows, p.period, p.mult),
    },
    {
      id: "adx", group: "momentum", pane: "sub", short: "ADX", height: 0.18,
      params: { period: 14 },
      range: [0, 100], guides: [20, 40],
      plots: [
        { key: "adx", kind: "line", color: "accent" },
        { key: "plus", kind: "line", color: "up" },
        { key: "minus", kind: "line", color: "down" },
      ],
      calc: (rows, p) => adx(rows, p.period),
    },
    {
      id: "cci", group: "momentum", pane: "sub", short: "CCI", height: 0.18,
      params: { period: 20 },
      guides: [-100, 0, 100],
      plots: [{ key: "line", kind: "line", color: "violet" }],
      calc: (rows, p) => ({ line: cci(rows, p.period) }),
    },
    {
      id: "williams", group: "momentum", pane: "sub", short: "%R", height: 0.18,
      params: { period: 14 },
      range: [-100, 0], guides: [-80, -20],
      plots: [{ key: "line", kind: "line", color: "gold" }],
      calc: (rows, p) => ({ line: williams(rows, p.period) }),
    },
    {
      id: "roc", group: "momentum", pane: "sub", short: "ROC", height: 0.16,
      params: { period: 9 },
      guides: [0],
      plots: [{ key: "line", kind: "line", color: "accent" }],
      calc: (rows, p) => ({ line: roc(rows, p.period) }),
    },
    {
      id: "ao", group: "momentum", pane: "sub", short: "AO", height: 0.16,
      params: { fast: 5, slow: 34 },
      guides: [0],
      plots: [{ key: "hist", kind: "histogram", color: "signed" }],
      calc: (rows, p) => ({ hist: awesome(rows, p.fast, p.slow) }),
    },
    {
      id: "obv", group: "volume", pane: "sub", short: "OBV", height: 0.16,
      params: {},
      plots: [{ key: "line", kind: "line", color: "accent" }],
      calc: (rows) => ({ line: obv(rows) }),
    },
    {
      id: "mfi", group: "volume", pane: "sub", short: "MFI", height: 0.18,
      params: { period: 14 },
      range: [0, 100], guides: [20, 80],
      plots: [{ key: "line", kind: "line", color: "violet" }],
      calc: (rows, p) => ({ line: mfi(rows, p.period) }),
    },
    {
      id: "cmf", group: "volume", pane: "sub", short: "CMF", height: 0.16,
      params: { period: 20 },
      guides: [0],
      plots: [{ key: "line", kind: "line", color: "gold" }],
      calc: (rows, p) => ({ line: cmf(rows, p.period) }),
    },
  ];

  const BY_ID = {};
  INDICATORS.forEach((i) => { BY_ID[i.id] = i; });

  /* ============================================================
     Trading sessions
     ============================================================
     Not an indicator in the sense the rest of this file uses the
     word - it computes nothing from price. It says WHEN, and on a
     24-hour market that is the fact most often missing from a
     chart: the same candle means a different thing at 03:00 UTC
     with Tokyo alone open than it does at 14:00 with London and New
     York both in.

     Three bands, each a plain on/off array the length of `rows`,
     painted behind the candles. They are kept separate rather than
     resolved into one "current session" because the sessions
     genuinely overlap - London and New York share four hours, and
     those four hours are the busiest of the day. Overlaid, two
     translucent bands make that window visibly darker, which is the
     honest picture; a single winner-takes-all band would hide it.

     The hours are parameters because they are not universal. A
     broker's server clock, summer time and a trader's own idea of
     where a session starts all move them, so the defaults below are
     the usual UTC windows and every one of them can be changed.
     ============================================================ */

  /** The UTC hour of a bar, as a fraction, or null if it has no clock. */
  function utcHour(row) {
    const t = row && row.t;
    if (!t) return null;
    const d = t instanceof Date ? t : new Date(t);
    const ms = d.getTime();
    if (!Number.isFinite(ms)) return null;
    return d.getUTCHours() + d.getUTCMinutes() / 60;
  }

  /**
   * Is this hour inside [open, close)?
   *
   * Written to handle a window that wraps midnight, because one of
   * them always does: Sydney and Tokyo straddle 00:00 UTC, and a
   * naive `h >= open && h < close` draws no band at all for them.
   */
  function inWindow(h, open, close) {
    if (h === null) return false;
    const a = ((Number(open) % 24) + 24) % 24;
    const b = ((Number(close) % 24) + 24) % 24;
    if (a === b) return false;          /* a zero-length session is off */
    return a < b ? (h >= a && h < b) : (h >= a || h < b);
  }

  /* Each centre's own zone. Summer time is the whole reason these are
     named rather than written as UTC offsets: Europe/London is UTC+0
     in January and UTC+1 in July, and a band that does not know that
     is wrong for seven months of the year. */
  const SESSION_TZ = {
    asia: "Asia/Tokyo",
    london: "Europe/London",
    newyork: "America/New_York",
  };

  const TZ_FMT = {};
  function tzParts(ms, tz) {
    let f = TZ_FMT[tz];
    if (f === undefined) {
      try {
        f = new Intl.DateTimeFormat("en-GB", {
          timeZone: tz, hour12: false,
          weekday: "short", hour: "2-digit", minute: "2-digit",
        });
      } catch (e) { f = null; }
      TZ_FMT[tz] = f;
    }
    if (!f) return null;
    const out = {};
    for (const part of f.formatToParts(new Date(ms))) out[part.type] = part.value;
    const hour = Number(out.hour);
    return {
      /* "24" is midnight in some engines' en-GB output. */
      h: (hour === 24 ? 0 : hour) + Number(out.minute || 0) / 60,
      day: String(out.weekday || ""),
    };
  }

  function barMs(row) {
    const t = row && row.t;
    if (!t) return null;
    const d = t instanceof Date ? t : new Date(t);
    const ms = d.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  /**
   * Is the FX market open at this instant?
   *
   * Friday 17:00 New York to Sunday 17:00 New York it is not, and a
   * session band drawn across a closed weekend is the plainest form
   * of the lie that was reported: three coloured blocks over two days
   * on which not one of those three centres was trading.
   */
  function marketOpen(ms) {
    const p = tzParts(ms, "America/New_York");
    if (!p) return true;
    if (p.day === "Sat") return false;
    if (p.day === "Fri" && p.h >= 17) return false;
    if (p.day === "Sun" && p.h < 17) return false;
    return true;
  }

  function sessions(rows, p) {
    p = p || {};
    const band = (tz, open, close) => rows.map((r) => {
      const ms = barMs(r);
      if (ms === null) return 0;
      if (!marketOpen(ms)) return 0;
      const parts = tzParts(ms, tz);
      /* No Intl database on this engine: fall back to the bar's UTC
         hour rather than drawing nothing, and be an hour out in
         winter instead of absent all year. */
      const h = parts ? parts.h : utcHour(r);
      return inWindow(h, open, close) ? 1 : 0;
    });
    return {
      asia: band(SESSION_TZ.asia, p.asia_open, p.asia_close),
      london: band(SESSION_TZ.london, p.london_open, p.london_close),
      newyork: band(SESSION_TZ.newyork, p.ny_open, p.ny_close),
    };
  }

  /** The chart types the engine can genuinely draw from OHLCV. */
  const SERIES_TYPES = [
    { id: "candles", geometry: "candle" },
    { id: "hollow", geometry: "candle" },
    { id: "bar", geometry: "bar" },
    { id: "line", geometry: "line" },
    { id: "area", geometry: "area" },
    { id: "baseline", geometry: "area" },
    { id: "heikin", geometry: "candle", transform: heikin },
    { id: "renko", geometry: "candle", transform: renko, timeless: true },
    { id: "linebreak", geometry: "candle", transform: lineBreak, timeless: true },
  ];

  const API = {
    sma, ema, wma, rma, stdev, atr, rsi, macd, bollinger, donchian,
    stochastic, vwap, trueRange, heikin, renko, lineBreak, regression,
    hma, vwma, ichimoku, psar, adx, cci, williams, obv, mfi, cmf,
    keltner, supertrend, roc, awesome, sessions, inWindow, utcHour,
    marketOpen, tzParts,
    closes, highs, lows, hlc3,
    INDICATORS, INDICATOR_BY_ID: BY_ID, SERIES_TYPES,
  };

  global.AurionSeries = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
