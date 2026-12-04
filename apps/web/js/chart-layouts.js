/* ===========================================================================
   AURION — chart layouts
   ===========================================================================
   A named workspace: the instrument, the interval, the candle type, the
   indicators with the parameters they were tuned to, and how the scales and
   the crosshair were set. Save it, come back tomorrow, open it again.

   Why it exists. Every public chart site has this and this desk did not, so
   a trader who had built a setup - Ichimoku with the cloud shifted, a log
   scale, the 4h - rebuilt it by hand on every instrument they looked at.
   The work was already being stored, but only as ONE state, overwritten the
   moment anything changed. This is the same information with a name on it
   and room for more than one.

   What is deliberately NOT in here: the drawings. Trend lines are anchored
   to prices and times on a particular instrument, and restoring a layout
   saved on gold onto a chart of EURUSD would scatter them off the screen or
   bunch them into the corner. Drawings stay with their symbol, where the
   engine already keeps them; a layout is how the chart is set up, not what
   has been drawn on it.

   This file is arithmetic and plain objects. No DOM, no storage, no network -
   the caller owns all three - which is what lets the rules below be tested
   directly instead of through a browser.
   =========================================================================== */
(function (global) {
  "use strict";

  /* Twenty is past the point where a list is read rather than scanned, and
     well past the point where a trader has distinct setups rather than
     near-duplicates. The cap is here so that a save button held down, or a
     script, cannot grow the stored blob without end. */
  const CAP = 20;
  const NAME_MAX = 40;

  const CROSSHAIRS = ["cross", "dot", "none"];
  const MAGNETS = ["off", "weak", "strong"];

  const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
  const bool = (v) => Boolean(v);
  const oneOf = (v, list, fallback) => (list.indexOf(v) >= 0 ? v : fallback);

  /**
   * Read a layout off a live chart.
   *
   * Only the fields listed here are taken. Copying the whole chart object
   * would capture the offset, the zoom and the candle array too, and a
   * layout that restored the scroll position would snap a trader back to
   * wherever they happened to be looking a week ago.
   */
  function snapshot(chart, ctx, name) {
    chart = chart || {};
    ctx = ctx || {};
    const scale = chart.scale || {};
    return normalise({
      name: name,
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      type: chart.type,
      grid: chart.grid,
      crosshair: chart.crosshair,
      magnet: chart.magnet,
      snapTime: chart.snapTime,
      scale: {
        auto: scale.auto, log: scale.log,
        percent: scale.percent, invert: scale.invert,
      },
      indicators: (chart.indicators || []).map((ind) => ({
        type: ind.type,
        params: Object.assign({}, ind.params),
        visible: ind.visible !== false,
      })),
    });
  }

  /**
   * Make an entry safe to store and safe to apply.
   *
   * Everything here comes back out of localStorage, which anything running
   * on the page can write to, and is then fed to chart setters. A crosshair
   * mode of "<img onerror>" is not a security problem on its own, but a
   * value the engine has no branch for leaves the chart in a state with no
   * way back through the UI. Unknown values become the default rather than
   * being passed through.
   */
  function normalise(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    const scale = raw.scale && typeof raw.scale === "object" ? raw.scale : {};
    const out = {
      id: str(raw.id, 40) || ("ly" + Math.random().toString(36).slice(2, 9)),
      name: str(raw.name, NAME_MAX),
      symbol: str(raw.symbol, 32).toUpperCase(),
      timeframe: str(raw.timeframe, 8),
      type: str(raw.type, 16) || "candles",
      grid: bool(raw.grid),
      crosshair: oneOf(str(raw.crosshair, 8), CROSSHAIRS, "cross"),
      magnet: oneOf(str(raw.magnet, 8), MAGNETS, "off"),
      snapTime: bool(raw.snapTime),
      scale: {
        auto: scale.auto !== false,
        log: bool(scale.log),
        percent: bool(scale.percent),
        invert: bool(scale.invert),
      },
      indicators: (Array.isArray(raw.indicators) ? raw.indicators : [])
        .filter((i) => i && typeof i === "object" && str(i.type, 24))
        .slice(0, 24)
        .map((i) => {
          const params = {};
          const src = i.params && typeof i.params === "object" ? i.params : {};
          for (const k of Object.keys(src).slice(0, 12)) {
            const n = Number(src[k]);
            if (Number.isFinite(n)) params[str(k, 16)] = n;
          }
          return { type: str(i.type, 24), params, visible: i.visible !== false };
        }),
      saved: Number(raw.saved) || Date.now(),
    };
    if (!out.name) out.name = autoName(out);
    return out;
  }

  /** A name for a layout the trader did not name: what it actually is. */
  function autoName(entry) {
    const parts = [entry.symbol, entry.timeframe].filter(Boolean);
    return str(parts.join(" ") || "Layout", NAME_MAX);
  }

  /** The whole stored list, cleaned, newest first. */
  function list(raw) {
    return (Array.isArray(raw) ? raw : [])
      .map(normalise)
      .sort((a, b) => b.saved - a.saved)
      .slice(0, CAP);
  }

  /**
   * Add or replace.
   *
   * A save under a name that is already taken REPLACES it. Two layouts
   * called "gold swing" that differ is a list the trader cannot use, and
   * the alternative - refusing the save - loses the work they just did.
   */
  function save(current, entry) {
    const next = normalise(entry);
    const key = next.name.toLowerCase();
    const rest = list(current).filter((l) => l.name.toLowerCase() !== key && l.id !== next.id);
    return list([next].concat(rest));
  }

  function remove(current, id) {
    return list(current).filter((l) => l.id !== id);
  }

  function rename(current, id, name) {
    return list(list(current).map((l) => (l.id === id ? Object.assign({}, l, { name: str(name, NAME_MAX) || l.name }) : l)));
  }

  function find(current, id) {
    return list(current).find((l) => l.id === id) || null;
  }

  /**
   * One line describing a layout, for the row under its name.
   * Returned as parts so the caller can translate and join them; a string
   * assembled here would be English wherever it was shown.
   */
  function describe(entry) {
    const l = normalise(entry);
    return {
      symbol: l.symbol,
      timeframe: l.timeframe,
      type: l.type,
      indicators: l.indicators.length,
      saved: l.saved,
    };
  }

  /**
   * Is this layout already what is on screen?
   *
   * Used to mark the open layout in the list. Compared on the things a
   * trader would call "the same setup" - not on the saved timestamp, and
   * not on indicator order, which changes whenever one is removed and
   * re-added.
   */
  function matches(entry, chart, ctx) {
    const a = normalise(entry);
    const b = snapshot(chart, ctx, a.name);
    const key = (l) => [l.symbol, l.timeframe, l.type, l.grid, l.crosshair,
      l.magnet, l.snapTime, l.scale.auto, l.scale.log, l.scale.percent, l.scale.invert,
      l.indicators.map((i) => i.type + ":" + JSON.stringify(i.params)).sort().join(","),
    ].join("|");
    return key(a) === key(b);
  }

  const api = { CAP, NAME_MAX, CROSSHAIRS, MAGNETS, snapshot, normalise, autoName, list, save, remove, rename, find, describe, matches };
  global.AurionChartLayouts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
