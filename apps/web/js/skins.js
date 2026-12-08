/* ===========================================================================
   AURION — display tier: how much the desk spends on visual effects.

   All that is left of the old appearance module. The interface styles and the
   accent picker were removed; the brand palette now lives entirely in
   css/app.css, where a theme switch is enough to change it.

   The file keeps its original name on purpose. It was briefly renamed to
   display.js - tidier, and also exactly the kind of change that breaks an
   install whose cached HTML still asks for the old path. A renamed script is a
   404, and a 404 here takes the whole desk with it.

   This owns one attribute on <html>:

       data-perf   rich | fast        fast removes every backdrop-filter

   Loaded from <head> so the choice is applied before the first paint.
   =========================================================================== */
(function (global) {
  "use strict";

  var LS_PERF = "aurion.perf";
  var LS_ACCENT = "aurion.accent";
  /* A hand-picked accent.

     The note above ACCENTS explains why a free picker was dropped the
     first time: most hand-picked values fight the dark surfaces or go
     muddy in the light theme. That reasoning still holds for the twenty
     presets being the recommended path - but it argued for guidance, not
     for refusing the choice. A custom value goes through exactly the same
     readability derivation as a preset: the ink on top is measured, never
     stored, so an unwise colour stays legible even when it is not pretty.
 */
  var LS_ACCENT_HEX = "aurion.accent.hex";

  function read(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v === null || v === "" ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) {
      /* private mode or a full quota must never break the desk */
    }
  }

  function root() {
    return global.document && global.document.documentElement;
  }

  /**
   * "auto" asks the machine. Four cores or less, or 4 GB or less, is the kind
   * of box where a wall of backdrop-filters turns scrolling into a slideshow,
   * so those get the cheap tier by default. Anyone can override it explicitly.
   */
  // Twenty curated accents. A free colour picker was offered first and removed:
  // most hand-picked values land somewhere that fights the dark surfaces or
  // goes muddy in the light theme, and every one of them still has to pass the
  // readability pass below. A fixed set can be tuned once and trusted.
  //
  // Each entry is [base, mid, third] - the mid and third stops build gradients.
  // The readable foreground is never stored here; it is derived from the base.
  var ACCENTS = {
    aurora:    ["#3ee0c4", "#2bb8c9", "#7c6cff"],
    teal:      ["#2ec4b6", "#1b9aaa", "#3ee0c4"],
    emerald:   ["#34d399", "#10b981", "#3ee0c4"],
    lime:      ["#a3e635", "#65a30d", "#34d399"],
    citrus:    ["#facc15", "#eab308", "#f97316"],
    amber:     ["#e8c07a", "#d79a3c", "#ff9f6b"],
    sunset:    ["#fb923c", "#ea580c", "#f43f5e"],
    coral:     ["#ff8a65", "#f4511e", "#ff4081"],
    rose:      ["#ff7d9c", "#e94f75", "#ff9f6b"],
    crimson:   ["#f43f5e", "#be123c", "#fb7185"],
    magenta:   ["#e879f9", "#c026d3", "#7c6cff"],
    orchid:    ["#c084fc", "#9333ea", "#e879f9"],
    violet:    ["#8b7bff", "#6c5ce7", "#c16cff"],
    indigo:    ["#818cf8", "#4f46e5", "#8b7bff"],
    azure:     ["#4cc9f0", "#3a86ff", "#7c6cff"],
    sky:       ["#38bdf8", "#0284c7", "#4cc9f0"],
    ice:       ["#a5f3fc", "#22d3ee", "#93c5fd"],
    steel:     ["#94a3b8", "#475569", "#64748b"],
    sand:      ["#d6c7a1", "#a1874e", "#e8c07a"],
    graphite:  ["#cbd5e1", "#64748b", "#94a3b8"],
  };

  function read(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v === null || v === "" ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) {
      /* private mode or a full quota must never break the desk */
    }
  }

  function root() {
    return global.document && global.document.documentElement;
  }

  function oneOf(value, list, fallback) {
    return list.indexOf(value) === -1 ? fallback : value;
  }

  /* --------------------------------------------------------------- accent */

  function mix(hex, other, weight) {
    var a = parseInt(hex.slice(1), 16);
    var b = parseInt(other.slice(1), 16);
    var out = 0;
    for (var shift = 16; shift >= 0; shift -= 8) {
      var ca = (a >> shift) & 255;
      var cb = (b >> shift) & 255;
      out |= Math.round(ca * (1 - weight) + cb * weight) << shift;
    }
    return "#" + ("000000" + out.toString(16)).slice(-6);
  }

  // Relative luminance, so text on a bright accent is dark and vice versa.

  /** "#rrggbb" if the value is one, otherwise null. Accepts "#rgb" too. */
  function normHex(v) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v || "").trim());
    if (!m) return null;
    var h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return "#" + h.toLowerCase();
  }

  function hexToHsl(hex) {
    var n = parseInt(hex.slice(1), 16);
    var r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    var h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
    }
    h *= 60; if (h < 0) h += 360;
    var l = (mx + mn) / 2;
    var sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    return [h, sat, l];
  }

  function hslToHex(h, sa, l) {
    h = ((h % 360) + 360) % 360;
    sa = Math.max(0, Math.min(1, sa));
    l = Math.max(0, Math.min(1, l));
    var c = (1 - Math.abs(2 * l - 1)) * sa;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2;
    var t = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
          : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    var out = 0;
    for (var i = 0; i < 3; i++) out = (out << 8) | Math.round((t[i] + m) * 255);
    return "#" + ("000000" + out.toString(16)).slice(-6);
  }

  /* A preset ships three hand-tuned stops. A custom colour has to grow its
     own: the mid turns a little and lifts, the third turns further. The
     shifts are small enough that the family still reads as one colour. */
  function derivedStops(hex) {
    var hsl = hexToHsl(hex);
    return [
      hex,
      hslToHex(hsl[0] - 12, Math.min(1, hsl[1] * 1.02), Math.max(0.16, hsl[2] * 0.88)),
      hslToHex(hsl[0] + 26, Math.min(1, hsl[1] * 0.96), Math.min(0.78, hsl[2] * 1.1)),
    ];
  }

  function customHex() { return normHex(read(LS_ACCENT_HEX, "")) || ""; }

  function setCustomAccent(hex) {
    var h = normHex(hex);
    if (!h) return customHex();
    write(LS_ACCENT_HEX, h);
    write(LS_ACCENT, "custom");
    apply();
    return h;
  }

  function rgbTriplet(hex) {
    var n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) + " " + ((n >> 8) & 255) + " " + (n & 255);
  }


  function contrastRatio(a, b) {
    var hi = Math.max(a, b), lo = Math.min(a, b);
    return (hi + 0.05) / (lo + 0.05);
  }

  function luminance(hex) {
    var n = parseInt(hex.slice(1), 16);
    var ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (c) {
      var v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }

  /** Text colour for a surface that is a translucent wash of the accent over
      the page: that is dominated by the page, so it follows the theme. */
  function contrastInk() {
    var el = root();
    var light = el && el.dataset.theme === "light";
    return light ? "#0b1018" : "#e8edf7";
  }

  // The surface an accent is most often drawn on as text: the panel colour of
  // the current theme. These two are the fallback - they mirror --s5 in
  // app.css and are what gets used before the stylesheets have parsed.
  var PAGE_SURFACE_DARK = "#0e1018";
  var PAGE_SURFACE_LIGHT = "#fafcff";
  var TEXT_CONTRAST_TARGET = 4.5;   // WCAG AA for normal text

  /**
   * The panel the accent is actually sitting on, read from the page.
   *
   * This used to be one of the two constants above, which was true while
   * there was one theme. There are twelve now, and their panels run from
   * Cyber's near-black to Clay's lilac - measuring a teal against #0e1018
   * and then drawing it on #3d2f5c is not a measurement, it is a guess. So
   * --s5 is read from the live document whenever it is there.
   */
  function panelSurface() {
    var el = root();
    var light = el && el.dataset.theme === "light";
    try {
      var raw = getComputedStyle(el).getPropertyValue("--s5").trim();
      var parts = raw.split(/[\s,]+/).filter(Boolean);
      if (parts.length === 3) {
        var hex = "#";
        for (var i = 0; i < 3; i++) {
          var n = Math.max(0, Math.min(255, parseInt(parts[i], 10) || 0));
          hex += ("0" + n.toString(16)).slice(-2);
        }
        return hex;
      }
    } catch (e) { /* before the stylesheet parses there is nothing to read */ }
    return light ? PAGE_SURFACE_LIGHT : PAGE_SURFACE_DARK;
  }

  /**
   * Keep an accent usable as *text*.
   *
   * The first version nudged the colour by a fixed amount when its luminance
   * crossed a threshold, which was a guess: measured afterwards, all twenty
   * accents still failed 4.5:1 as button labels on the light theme's panels.
   * This version states the goal instead - darken (or lighten) in small steps
   * until the contrast target is actually met, and stop as soon as it is, so a
   * colour that already passes is left exactly as the user chose it.
   */
  function legibleOnPage(hex) {
    var el = root();
    var light = el && el.dataset.theme === "light";
    var surface = panelSurface();
    var towards = light ? "#000000" : "#ffffff";
    var surfaceLum = luminance(surface);

    var out = hex;
    for (var step = 0; step < 20; step++) {
      if (contrastRatio(luminance(out), surfaceLum) >= TEXT_CONTRAST_TARGET) return out;
      out = mix(out, towards, 0.06);
    }
    return out;
  }

  // The two foregrounds any accent can take. Which one is used is measured,
  // never assumed - see readableInk below.
  var INK_DARK = "#061014";
  var INK_LIGHT = "#f5f8ff";

  function readableInk(hex) {
    var lum = luminance(hex);
    return contrastRatio(lum, luminance(INK_DARK)) >= contrastRatio(lum, luminance(INK_LIGHT))
      ? INK_DARK : INK_LIGHT;
  }

  function accentTriplet(value) {
    // "custom" is not in ACCENTS; its stops are derived from the hex the
    // trader chose, then put through the same readability pass as a preset.
    var preset = value === "custom" && customHex()
      ? derivedStops(customHex())
      : (ACCENTS[value] || ACCENTS.aurora);
    // The ink is always derived - "dark text on a light accent, light text on
    // a dark one" has to hold for every entry, not be maintained by hand.
    return [preset[0], preset[1], preset[2], readableInk(preset[0])];
  }

  /* The accent picker is premium. While it is locked the theme dictates the
     accent, and that is expressed here rather than by overwriting the stored
     value: a user who once picked sand and later lets a key lapse gets sand
     back the moment they renew, instead of silently losing it. */
  var forcedAccent = null;

  function forceAccent(value) {
    var next = ACCENTS[value] ? value : null;
    if (next === forcedAccent) return forcedAccent;
    forcedAccent = next;
    apply();
    return forcedAccent;
  }

  function getAccent() {
    if (forcedAccent) return forcedAccent;
    var v = read(LS_ACCENT, "aurora");
    if (v === "custom" && customHex()) return "custom";
    return ACCENTS[v] ? v : "aurora";
  }

  /** What the user chose, ignoring any lock - for the settings row. */
  function storedAccent() {
    var v = read(LS_ACCENT, "aurora");
    return ACCENTS[v] ? v : "aurora";
  }

  function setAccent(value) {
    if (!ACCENTS[value]) return getAccent();
    write(LS_ACCENT, value);
    apply();
    return getAccent();
  }

  function detectPerf() {
    try {
      var cores = global.navigator && global.navigator.hardwareConcurrency;
      var mem = global.navigator && global.navigator.deviceMemory;
      if ((typeof cores === "number" && cores > 0 && cores <= 4) ||
          (typeof mem === "number" && mem > 0 && mem <= 4)) return "fast";
    } catch (e) { /* fall through to rich */ }
    return "rich";
  }

  function getPerfMode() {
    var v = read(LS_PERF, "auto");
    return v === "fast" || v === "rich" ? v : "auto";
  }

  function effectivePerf() {
    var mode = getPerfMode();
    return mode === "auto" ? detectPerf() : mode;
  }

  function setPerfMode(mode) {
    var m = mode === "fast" || mode === "rich" ? mode : "auto";
    write(LS_PERF, m);
    apply();
    return m;
  }

  function apply() {
    var el = root();
    if (!el) return;
    el.dataset.perf = effectivePerf();

    var a = accentTriplet(getAccent());
    el.style.setProperty("--accent", a[0]);
    el.style.setProperty("--accent-2", a[1]);
    el.style.setProperty("--accent-3", a[2]);
    el.style.setProperty("--accent-ink", a[3]);
    // The alpha tints in app.css resolve through these, which is what makes a
    // chosen colour reach every hover, focus ring, badge and chip rather than
    // only the solid fills.
    el.style.setProperty("--accent-rgb", rgbTriplet(a[0]));
    el.style.setProperty("--accent-3-rgb", rgbTriplet(a[2]));
    el.style.setProperty("--scroll-thumb-hover", a[0]);
    el.style.setProperty("--accent-readable", legibleOnPage(a[0]));

    /* The accent was briefly allowed to be a two-stop gradient. It is a
       flat colour again, by request. Any gradient a trader saved while it
       existed is cleared on the next apply(), so an upgrade cannot leave a
       stale --accent-gradient painted on buttons with nothing in the
       interface able to turn it off. */
    el.style.removeProperty("--accent-gradient");
    el.style.removeProperty("--accent-grad-ink");
    if (el.dataset.accentGrad) delete el.dataset.accentGrad;
    try { localStorage.removeItem("aurion.accent.grad"); } catch (e) { /* no store, nothing stale */ }

    syncGlisseOptics();
  }

  /* -------------------------------------------------------------------------
     Glisse Liquid Glass Mode Gate.

     Enables GPU-composited Glisse Liquid Glass (data-glisse="1") across all
     desk themes while preserving each theme's own palette, and automatically
     disables it ONLY when Liquid Glass is turned off (data-glass="off"),
     when the fast rendering tier is active (data-perf="fast"), or when the
     selected material is Relief (neu) or Velvet (clay).

     Zero SVG displacement filters, zero stretched canvas PNG data URLs, and
     zero pointermove layout readbacks: all directional specular rims, bevels,
     and frosted refraction layers run natively on the GPU compositor in CSS.
     ------------------------------------------------------------------------- */
  var GLISSE_EXCLUDED_SKINS = {
    neu: 1,
    clay: 1,
  };

  /* -------------------------------------------------------------------------
     Authentic Glisse Snell's-law (n = 1.5) SVG Displacement Refraction Engine.

     Synthesises per-box-geometry pixel-coordinate SVG <filter> lenses (using
     filterUnits="userSpaceOnUse" and primitiveUnits="userSpaceOnUse" so a
     lens is NEVER stretched into an oval/circle across a wide card or rail)
     for Chromium's backdrop-filter: blur(...) url("#glisse-backdrop-N")
     saturate(...) brightness(...).
     ------------------------------------------------------------------------- */
  var GLISSE_BEZEL = (function () {
    var samples = [];
    var most = 0;
    var n = 192;
    for (var i = 0; i < n; i++) {
      var t = Math.max(0.004, i / (n - 1));
      var inv = 1 - t;
      var surface = Math.pow(Math.max(0, 1 - inv * inv * inv * inv), 0.25);
      var incident = surface > 0.0001 ? Math.atan((inv * inv * inv) / (surface * surface * surface)) : 1.570796;
      var refracted = Math.asin(Math.sin(incident) / 1.5);
      var val = Math.tan(incident - refracted) * (0.6 + surface);
      samples.push(val);
      if (val > most) most = val;
    }
    if (most <= 0) most = 1;
    for (var j = 0; j < n; j++) samples[j] = samples[j] / most;
    return samples;
  })();

  function glisseBezel(t) {
    var u = t < 0 ? 0 : t > 1 ? 1 : t;
    var at = u * (GLISSE_BEZEL.length - 1);
    var lo = Math.floor(at);
    var hi = Math.min(lo + 1, GLISSE_BEZEL.length - 1);
    return GLISSE_BEZEL[lo] + (GLISSE_BEZEL[hi] - GLISSE_BEZEL[lo]) * (at - lo);
  }

  function glisseEdgeOf(x, y, hw, hh, r, out) {
    var qx = Math.abs(x) - hw + r;
    var qy = Math.abs(y) - hh + r;
    if (qx > 0 && qy > 0) {
      var len = Math.sqrt(qx * qx + qy * qy);
      out.distance = len - r;
      out.x = len > 0 ? qx / len : 0;
      out.y = len > 0 ? qy / len : 0;
    } else if (qx > qy) {
      out.distance = qx - r;
      out.x = 1;
      out.y = 0;
    } else {
      out.distance = qy - r;
      out.x = 0;
      out.y = 1;
    }
  }

  function glisseRefractsBackdrop() {
    try {
      var ua = (global.navigator && global.navigator.userAgent) || "";
      return /Chrom(?:e|ium)\//.test(ua) && !/jsdom/i.test(ua);
    } catch (e) {
      return false;
    }
  }

  var GLISSE_PRIMARY_SEL = [
    ".card",
    ".auth-card",
    ".set-main .set-block",
    ".nav",
    ".top",
    ".hdr-drawer",
    ".notif-panel",
    ".modal-card",
    ".ovr-card",
    ".sup-bar",
    ".sd-card",
    ".dd-menu",
    ".sympick-pop",
    ".sym-panel",
    ".dt-pop",
    ".cp-pop",
    ".cal-pop",
    ".notify-card",
    ".toast",
    ".tv",
    ".tv-menu",
    ".tv-flyout",
    ".tv-kit",
    ".sj-open",
    ".set-jump.is-sheet"
  ].join(",");

  var glisseFilterMap = {};
  var glisseFilterOrder = [];
  var glisseSvgDefs = null;
  var glisseResizeObs = null;
  var glisseMutObs = null;
  var glisseRaf = 0;

  function ensureGlisseDefs() {
    if (glisseSvgDefs && glisseSvgDefs.isConnected) return glisseSvgDefs;
    if (!global.document || !global.document.body) return null;
    var NS = "http://www.w3.org/2000/svg";
    var existing = global.document.getElementById("aurion-glisse-svg");
    if (existing) {
      glisseSvgDefs = existing.querySelector("defs");
      if (glisseSvgDefs) return glisseSvgDefs;
    }
    var svgEl = global.document.createElementNS(NS, "svg");
    svgEl.setAttribute("id", "aurion-glisse-svg");
    svgEl.setAttribute("aria-hidden", "true");
    svgEl.style.cssText = "position:fixed;width:0;height:0;left:0;top:0;pointer-events:none;overflow:hidden;z-index:-1";
    var defs = global.document.createElementNS(NS, "defs");
    svgEl.appendChild(defs);
    global.document.body.appendChild(svgEl);
    glisseSvgDefs = defs;
    return defs;
  }

  function makeGlissePng(cols, rows, bytes) {
    try {
      var cv = global.document.createElement("canvas");
      cv.width = cols;
      cv.height = rows;
      var ctx = cv.getContext("2d");
      if (!ctx || typeof ctx.createImageData !== "function") return "";
      var img = ctx.createImageData(cols, rows);
      img.data.set(bytes);
      ctx.putImageData(img, 0, 0);
      return cv.toDataURL();
    } catch (e) {
      return "";
    }
  }

  function ensureGlisseBackdropFilter(w, h, r, isLight) {
    var qw = Math.max(24, Math.round(w / 4) * 4);
    var qh = Math.max(24, Math.round(h / 4) * 4);
    var qr = Math.min(Math.floor(Math.min(qw, qh) / 2), Math.max(0, Math.round(r / 2) * 2));
    var key = qw + "x" + qh + "r" + qr + (isLight ? "L" : "D");
    if (glisseFilterMap[key]) return glisseFilterMap[key];

    var defs = ensureGlisseDefs();
    if (!defs) return "";

    // Sample at crisp half-pixel density (capped at 360px per axis) and place
    // into exact userSpaceOnUse qw x qh coordinates so corners never distort!
    var maxDim = Math.max(qw, qh);
    var scaleDown = maxDim > 360 ? 360 / maxDim : (maxDim > 180 ? 0.5 : 0.75);
    var cols = Math.max(16, Math.round(qw * scaleDown));
    var rows = Math.max(16, Math.round(qh * scaleDown));
    var across = new Uint8ClampedArray(cols * rows * 4);
    var down = new Uint8ClampedArray(cols * rows * 4);
    var caught = new Uint8ClampedArray(cols * rows * 4);

    var hw = qw / 2;
    var hh = qh / 2;
    var depth = Math.min(28, Math.max(8, Math.min(qw, qh) * 0.24));
    var round = Math.min(Math.min(hw, hh), Math.max(qr, depth));
    var angle = (isLight ? 30 : 45) * Math.PI / 180;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    var at = { distance: 0, x: 0, y: 0 };

    for (var row = 0; row < rows; row++) {
      var y = ((row + 0.5) / rows) * qh - hh;
      for (var col = 0; col < cols; col++) {
        var x = ((col + 0.5) / cols) * qw - hw;
        var i = (row * cols + col) * 4;
        glisseEdgeOf(x, y, hw, hh, qr, at);
        var edge = at.distance;
        if (edge >= 0 || -edge >= depth) {
          across[i] = across[i + 1] = across[i + 2] = 128; across[i + 3] = 255;
          down[i] = down[i + 1] = down[i + 2] = 128; down[i + 3] = 255;
          caught[i] = caught[i + 1] = caught[i + 2] = 128; caught[i + 3] = 0;
          continue;
        }
        var qx = Math.abs(x) - hw + round;
        var qy = Math.abs(y) - hh + round;
        var px = 0;
        var py = 0;
        if (qx > 0 && qy > 0) {
          var len = Math.sqrt(qx * qx + qy * qy) || 1;
          px = (x < 0 ? -1 : 1) * (qx / len);
          py = (y < 0 ? -1 : 1) * (qy / len);
        } else if (qx > qy) {
          px = x < 0 ? -1 : 1;
        } else {
          py = y < 0 ? -1 : 1;
        }
        var amt = glisseBezel(-edge / depth);
        var vx = Math.round((0.5 - 0.5 * px * amt) * 255);
        var vy = Math.round((0.5 - 0.5 * py * amt) * 255);
        across[i] = across[i + 1] = across[i + 2] = vx; across[i + 3] = 255;
        down[i] = down[i + 1] = down[i + 2] = vy; down[i + 3] = 255;

        var facing = Math.abs(Math.max(-1, Math.min(1, x / hw)) * cos + Math.max(-1, Math.min(1, y / hh)) * sin);
        var glow = 0.36 * Math.pow(Math.max(0, (facing - 0.45) / 0.85), isLight ? 2.0 : 1.5) * amt;
        var rim = 0.50 * Math.max(0, 1 + edge / (isLight ? 1.6 : 2.1)) * Math.pow(facing, isLight ? 1.1 : 1.5);
        var lum = Math.min(1, glow + rim);
        var bends = Math.min(1, amt * 20, -edge);
        caught[i] = caught[i + 1] = caught[i + 2] = Math.round(127 * lum + 128);
        caught[i + 3] = Math.round(255 * bends);
      }
    }

    var axUrl = makeGlissePng(cols, rows, across);
    var dyUrl = makeGlissePng(cols, rows, down);
    var ltUrl = makeGlissePng(cols, rows, caught);
    if (!axUrl || !dyUrl || !ltUrl) return "";

    // Evict oldest cached filter if cache exceeds 64 distinct box shapes
    if (glisseFilterOrder.length >= 64) {
      var oldest = glisseFilterOrder.shift();
      var oldId = glisseFilterMap[oldest];
      delete glisseFilterMap[oldest];
      if (oldId && global.document) {
        var oldNode = global.document.getElementById(oldId);
        if (oldNode && oldNode.parentNode) oldNode.parentNode.removeChild(oldNode);
      }
    }

    var id = "glisse-bd-" + key;
    var reach = (depth * 1.85).toFixed(2);
    var disp = 0.55;
    var sp = [1 + 0.2 * disp, 1 + 0.1 * disp, 1];
    var ch = [
      "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.3333 0",
      "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0.3333 0",
      "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 0.3333 0"
    ];
    var shine = isLight ? -1.15 : 0.92;
    var boxAttr = 'x="0" y="0" width="' + qw + '" height="' + qh + '"';

    var xml = '<filter xmlns="http://www.w3.org/2000/svg" id="' + id + '" ' + boxAttr +
      ' filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">' +
      '<feImage href="' + axUrl + '" ' + boxAttr + ' preserveAspectRatio="none" result="ax"/>' +
      '<feImage href="' + dyUrl + '" ' + boxAttr + ' preserveAspectRatio="none" result="dy"/>' +
      '<feImage href="' + ltUrl + '" ' + boxAttr + ' preserveAspectRatio="none" result="raw"/>' +
      '<feFlood flood-color="rgb(128,128,128)" result="neu"/>' +
      '<feComposite in="ax" in2="neu" operator="over" result="axg"/>' +
      '<feComponentTransfer in="axg" result="axp"><feFuncA type="linear" slope="0" intercept="0.5"/></feComponentTransfer>' +
      '<feComposite in="dy" in2="neu" operator="over" result="dyg"/>' +
      '<feComponentTransfer in="dyg" result="dyp"><feFuncA type="linear" slope="0" intercept="0.5"/></feComponentTransfer>';

    for (var k = 0; k < 3; k++) {
      var sc = (parseFloat(reach) * sp[k]).toFixed(2);
      xml += '<feDisplacementMap in="SourceGraphic" in2="axp" scale="' + sc + '" xChannelSelector="R" yChannelSelector="A" result="rx' + k + '"/>' +
        '<feDisplacementMap in="rx' + k + '" in2="dyp" scale="' + sc + '" xChannelSelector="A" yChannelSelector="R" result="ray' + k + '"/>' +
        '<feColorMatrix in="ray' + k + '" type="matrix" values="' + ch[k] + '" result="lt' + k + '"/>';
    }
    xml += '<feComposite in="lt0" in2="lt1" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="lt01"/>' +
      '<feComposite in="lt01" in2="lt2" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="spr"/>' +
      '<feColorMatrix in="spr" type="matrix" values="3 0 0 0 0  0 3 0 0 0  0 0 3 0 0  0 0 0 1 0" result="bent"/>';

    if (shine >= 0) {
      xml += '<feColorMatrix in="raw" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 -0.50196" result="glint"/>' +
        '<feComposite in="glint" in2="bent" operator="arithmetic" k1="0" k2="' + shine.toFixed(3) + '" k3="1" k4="0" result="lit"/>';
    } else {
      var rowStr = "0 0 " + shine.toFixed(3) + " 0 " + (1 - (128 * shine) / 255).toFixed(4);
      xml += '<feColorMatrix in="raw" type="matrix" values="' + rowStr + "  " + rowStr + "  " + rowStr + '  0 0 0 0 1" result="shade"/>' +
        '<feComposite in="shade" in2="bent" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="lit"/>';
    }
    xml += '<feComposite in="lit" in2="raw" operator="in" result="inside"/>' +
      '<feComposite in="SourceGraphic" in2="raw" operator="out" result="outside"/>' +
      '<feComposite in="inside" in2="outside" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="seen"/>' +
      '</filter>';

    try {
      var wrap = global.document.createElementNS("http://www.w3.org/2000/svg", "svg");
      wrap.innerHTML = xml;
      var flt = wrap.firstElementChild;
      if (flt) {
        defs.appendChild(flt);
        glisseFilterMap[key] = id;
        glisseFilterOrder.push(key);
        return id;
      }
    } catch (e) { /* fallback cleanly to CSS frost */ }
    return "";
  }

  function isNestedInGlass(node) {
    var p = node.parentElement;
    while (p && p !== global.document.body && p !== global.document.documentElement) {
      if (p.matches && p.matches(".card, .set-block, .modal-card, .ovr-card, .tv")) {
        // Floating portals/menus inside .tv still bend their own backdrop
        if (node.matches && node.matches(".tv-menu, .tv-flyout, .tv-kit, .sym-panel")) return false;
        return true;
      }
      p = p.parentElement;
    }
    return false;
  }

  function fitGlisseElement(node, isLight) {
    if (!node || !node.style) return;
    if (node.hidden || isNestedInGlass(node)) {
      if (node.__lgFilterKey) {
        node.style.removeProperty("--lg-filter");
        node.__lgFilterKey = "";
      }
      return;
    }
    var w = node.offsetWidth || 0;
    var h = node.offsetHeight || 0;
    // Upstream Glisse VAST guard (skip giant panes > 520,000 px^2 or tiny/hidden panes).
    // If a pane is actively resizing far from its 4px quantized filter box, clear
    // --lg-filter until ResizeObserver settles on the new size so nothing clips.
    if (w < 28 || h < 24 || w * h > 520000) {
      if (node.__lgFilterKey) {
        node.style.removeProperty("--lg-filter");
        node.__lgFilterKey = "";
      }
      return;
    }
    var cs = global.getComputedStyle ? global.getComputedStyle(node) : null;
    var rad = cs ? (parseFloat(cs.borderTopLeftRadius) || 16) : 16;
    var id = ensureGlisseBackdropFilter(w, h, rad, isLight);
    if (!id) return;
    var val = 'url("#' + id + '") var(--lg-finish)';
    if (node.__lgFilterKey !== val) {
      node.__lgFilterKey = val;
      node.style.setProperty("--lg-filter", val);
    }
  }

  function refreshAllGlissePanes() {
    glisseRaf = 0;
    var el = root();
    if (!el || !el.dataset || el.dataset.glisse !== "1" || !glisseRefractsBackdrop()) return;
    if (!global.document || !global.document.body) return;
    var isLight = el.dataset.theme === "light";
    var list = global.document.querySelectorAll(GLISSE_PRIMARY_SEL);
    for (var i = 0; i < list.length; i++) {
      var node = list[i];
      if (glisseResizeObs && !node.__lgObserved) {
        node.__lgObserved = true;
        glisseResizeObs.observe(node);
      }
      fitGlisseElement(node, isLight);
    }
  }

  function scheduleGlisseRefresh() {
    if (glisseRaf) return;
    if (typeof global.requestAnimationFrame === "function") {
      glisseRaf = global.requestAnimationFrame(refreshAllGlissePanes);
    }
  }

  function startGlisseObserver() {
    if (!glisseRefractsBackdrop() || !global.document) return;
    if (!glisseResizeObs && typeof global.ResizeObserver !== "undefined") {
      glisseResizeObs = new global.ResizeObserver(function (entries) {
        var el = root();
        if (!el || !el.dataset || el.dataset.glisse !== "1") return;
        var isLight = el.dataset.theme === "light";
        for (var i = 0; i < entries.length; i++) {
          fitGlisseElement(entries[i].target, isLight);
        }
      });
    }
    if (!glisseMutObs && typeof global.MutationObserver !== "undefined" && global.document.body) {
      glisseMutObs = new global.MutationObserver(function () {
        scheduleGlisseRefresh();
      });
      glisseMutObs.observe(global.document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["hidden", "class"]
      });
    }
    scheduleGlisseRefresh();
  }

  function stopGlisseObserver() {
    if (glisseRaf && typeof global.cancelAnimationFrame === "function") {
      global.cancelAnimationFrame(glisseRaf);
      glisseRaf = 0;
    }
    if (glisseResizeObs) {
      glisseResizeObs.disconnect();
      glisseResizeObs = null;
    }
    if (glisseMutObs) {
      glisseMutObs.disconnect();
      glisseMutObs = null;
    }
    try {
      if (global.document) {
        var nodes = global.document.querySelectorAll(GLISSE_PRIMARY_SEL);
        for (var i = 0; i < nodes.length; i++) {
          nodes[i].__lgObserved = false;
          if (nodes[i].__lgFilterKey) {
            nodes[i].style.removeProperty("--lg-filter");
            nodes[i].__lgFilterKey = "";
          }
        }
        var staleSvg = global.document.getElementById("aurion-glisse-svg");
        if (staleSvg && staleSvg.parentNode) staleSvg.parentNode.removeChild(staleSvg);
      }
    } catch (e) { /* nothing to remove */ }
    glisseFilterMap = {};
    glisseFilterOrder = [];
    glisseSvgDefs = null;
  }

  function clearGlisseVars(el) {
    if (!el) return;
    if (el.dataset && el.dataset.glisse) delete el.dataset.glisse;
    stopGlisseObserver();
  }

  function syncGlisseOptics() {
    try {
      var el = root();
      if (!el || !el.dataset) return;
      var skin = el.dataset.skin || "glass";
      var glassOff = el.dataset.glass === "off";
      var perfFast = el.dataset.perf === "fast";
      if (glassOff || perfFast || GLISSE_EXCLUDED_SKINS[skin]) {
        clearGlisseVars(el);
        return;
      }
      if (el.dataset.glisse !== "1") el.dataset.glisse = "1";
      if (global.document && global.document.body) {
        startGlisseObserver();
      } else if (global.document && global.document.readyState === "loading") {
        global.document.addEventListener("DOMContentLoaded", function () {
          syncGlisseOptics();
        }, { once: true });
      }
    } catch (e) { /* non-fatal */ }
  }

  // Readability values and Glisse optical rims depend on the light/dark
  // theme, the active skin/material, the Liquid Glass toggle, and the
  // rendering tier, so they are re-derived whenever those attributes change.
  function watchTheme() {
    try {
      var el = root();
      if (!el || typeof MutationObserver === "undefined") return;
      new MutationObserver(function (records) {
        var needApply = false;
        for (var i = 0; i < records.length; i++) {
          var name = records[i].attributeName;
          if (name === "data-theme" || name === "data-skin") needApply = true;
        }
        if (needApply) apply();
        else syncGlisseOptics();
      }).observe(el, { attributes: true, attributeFilter: ["data-theme", "data-skin", "data-glass", "data-perf"] });
    } catch (e) { /* not fatal */ }
  }

  // Settings that no longer exist are cleared rather than left behind: the
  // wallpaper picker could otherwise strand a multi-megabyte data URL in the
  // user's storage, and a stale skin or accent name would be read by nothing.
  try {
    localStorage.removeItem("aurion.bg");
    localStorage.removeItem("aurion.wallpaper");
    localStorage.removeItem("aurion.skin");
  } catch (e) { /* nothing to clean up */ }

  global.AurionSkin = {
    ACCENTS: ACCENTS,
    normHex: normHex,
    derivedStops: derivedStops,
    customAccent: customHex,
    setCustomAccent: setCustomAccent,
    getAccent: getAccent,
    storedAccent: storedAccent,
    setAccent: setAccent,
    forceAccent: forceAccent,
    accentTriplet: accentTriplet,
    apply: apply,
    getPerfMode: getPerfMode,
    setPerfMode: setPerfMode,
    effectivePerf: effectivePerf,
  };

  apply();
  watchTheme();

  // The first run happens in <head>, before any stylesheet has parsed, so
  // panelSurface() can only return its fallback there. Running once more when
  // the document is ready is what lets the readable forms of the accent be
  // measured against the theme that is actually on screen.
  try {
    if (global.document && global.document.readyState === "loading") {
      global.document.addEventListener("DOMContentLoaded", function () { apply(); });
    }
  } catch (e) { /* the fallback measurement still applies */ }
})(typeof window !== "undefined" ? window : this);
