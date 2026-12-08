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
     Glisse Liquid Glass Optical Engine.

     Synthesises Glisse's Snell's-law BEZEL (n = 1.5) refraction displacement
     maps, chromatic dispersion SVG filter graphs, and 9-slice directional
     specular rim data URLs (--lg-rim-card, --lg-rim-pill, --lg-rim-field,
     --lg-rim-pop) onto the root element without touching a single desk DOM
     node's layout or hierarchy. Active across all themes while preserving
     each theme's own palette, and automatically disables itself ONLY when
     Liquid Glass is turned off, when the fast rendering tier is active, or
     when the chosen material is Relief (neu) or Velvet (clay).
     ------------------------------------------------------------------------- */
  var GLISSE_EXCLUDED_SKINS = {
    neu: 1,
    clay: 1,
  };

  var GLISSE_BEZEL = (function () {
    var samples = [];
    var most = 0;
    var n = 256;
    for (var i = 0; i < n; i++) {
      var t = Math.max(0.004, i / (n - 1));
      var inv = 1 - t;
      var surface = Math.pow(Math.max(0, 1 - inv * inv * inv * inv), 0.25);
      var incident = surface > 0.0001 ? Math.atan((inv * inv * inv) / (surface * surface * surface)) : 1.5707;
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

  var glisseRimCache = {};
  var glisseLensCache = {};
  var glisseDefsReady = false;
  var glissePointerBound = false;

  function glisseDataPng(cols, rows, bytes) {
    try {
      if (!global.document || typeof global.document.createElement !== "function") return "";
      var cv = global.document.createElement("canvas");
      if (!cv || typeof cv.getContext !== "function") return "";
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

  function glisseRimUrl(width, height, radius, shine, edgeRgba, alongMode) {
    var key = [width, height, radius, shine.toFixed(3), alongMode ? "a" : edgeRgba.join(",")].join("|");
    if (glisseRimCache[key]) return glisseRimCache[key];
    var density = 2;
    var cols = Math.max(1, Math.round(width * density));
    var rows = Math.max(1, Math.round(height * density));
    var bytes = [];
    bytes.length = cols * rows * 4;
    for (var z = 0; z < bytes.length; z++) bytes[z] = 0;
    var hw = width / 2;
    var hh = height / 2;
    var corner = Math.min(Math.max(radius, 0), Math.min(hw, hh));
    var half = 0.5 / density;
    var rimW = 1.28;
    var edgeW = 0.55;
    var glowReach = 6.5;
    var at = { distance: 0, x: 0, y: 0 };

    for (var r = 0; r < rows; r++) {
      var y = ((r + 0.5) / rows) * height - hh;
      for (var c = 0; c < cols; c++) {
        var x = ((c + 0.5) / cols) * width - hw;
        glisseEdgeOf(x, y, hw, hh, corner, at);
        var depth = -at.distance;
        var idx = (r * cols + c) * 4;
        if (alongMode) {
          if (depth < -half || depth > glowReach) continue;
          var fy = at.y;
          if (fy <= 0) continue;
          var ins = Math.max(0, depth);
          var al = ins / rimW;
          var ln = al < 1 ? 1 - Math.pow(al, 1.5) : 0;
          var gl = 0.31 * Math.exp(-ins / 2.1) * (1 - ins / glowReach);
          var covA = Math.min(1, Math.max(0, (depth + half) * density));
          var aAlong = shine * fy * fy * fy * Math.max(ln, gl) * covA;
          if (aAlong <= 0) continue;
          bytes[idx] = 255;
          bytes[idx + 1] = 255;
          bytes[idx + 2] = 255;
          bytes[idx + 3] = Math.min(255, Math.round(255 * aAlong));
        } else {
          if (depth < -half || depth > 2.2 * rimW) continue;
          var nx = (x < 0 ? -1 : 1) * at.x;
          var ny = (y < 0 ? -1 : 1) * at.y;
          var facing = Math.abs(nx + ny);
          var along = Math.max(0, depth) / (rimW * Math.sqrt(Math.max(1, facing)));
          var cover = Math.min(1, Math.max(0, (depth + half) * density));
          var lined = Math.min(1, Math.max(0, (Math.min(edgeW, depth + half) - Math.max(0, depth - half)) * density));
          var light = along < 1 ? shine * Math.pow(Math.min(1, facing), 1.45) * (1 - Math.pow(along, 1.5)) * cover : 0;
          var line = edgeRgba[3] * lined * (1 - light);
          var alpha = light + line;
          if (alpha <= 0) continue;
          bytes[idx] = Math.round((255 * light + edgeRgba[0] * line) / alpha);
          bytes[idx + 1] = Math.round((255 * light + edgeRgba[1] * line) / alpha);
          bytes[idx + 2] = Math.round((255 * light + edgeRgba[2] * line) / alpha);
          bytes[idx + 3] = Math.min(255, Math.round(255 * alpha));
        }
      }
    }
    var url = glisseDataPng(cols, rows, bytes);
    if (url) glisseRimCache[key] = url;
    return url;
  }

  function glisseLensMaps(size, radius, bezelRatio, lightAngle) {
    var key = [size, radius, bezelRatio, lightAngle].join("|");
    if (glisseLensCache[key]) return glisseLensCache[key];
    var cols = size;
    var rows = size;
    var across = [];
    var down = [];
    var caught = [];
    across.length = down.length = caught.length = cols * rows * 4;
    var hw = size / 2;
    var hh = size / 2;
    var depth = Math.max(2, bezelRatio * size);
    var round = Math.min(hw, Math.max(radius, depth));
    var rad = (lightAngle * Math.PI) / 180;
    var cos = Math.cos(rad);
    var sin = Math.sin(rad);
    var at = { distance: 0, x: 0, y: 0 };

    for (var r = 0; r < rows; r++) {
      var y = ((r + 0.5) / rows) * size - hh;
      for (var c = 0; c < cols; c++) {
        var x = ((c + 0.5) / cols) * size - hw;
        var i = (r * cols + c) * 4;
        glisseEdgeOf(x, y, hw, hh, radius, at);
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
        var vAcross = Math.round((0.5 - 0.5 * px * amt) * 255);
        var vDown = Math.round((0.5 - 0.5 * py * amt) * 255);
        across[i] = across[i + 1] = across[i + 2] = vAcross; across[i + 3] = 255;
        down[i] = down[i + 1] = down[i + 2] = vDown; down[i + 3] = 255;

        var facing = Math.abs((x / hw) * cos + (y / hh) * sin);
        var glow = 0.38 * Math.pow(Math.max(0, (facing - 0.5) / 0.9), 1.6) * amt;
        var rim = 0.52 * Math.max(0, 1 + edge / 2.2) * Math.pow(facing, 1.4);
        var lum = Math.min(1, glow + rim);
        var bends = Math.min(1, amt * 18, -edge);
        caught[i] = caught[i + 1] = caught[i + 2] = Math.round(127 * lum + 128);
        caught[i + 3] = Math.round(255 * bends);
      }
    }
    var maps = {
      across: glisseDataPng(cols, rows, across),
      down: glisseDataPng(cols, rows, down),
      light: glisseDataPng(cols, rows, caught),
    };
    if (!maps.across || !maps.down || !maps.light) return null;
    glisseLensCache[key] = maps;
    return maps;
  }

  function buildGlisseFilterXml(id, maps, scaleX, scaleY, dispersion, shine) {
    var sp0 = 1 + 0.2 * dispersion;
    var sp1 = 1 + 0.1 * dispersion;
    var sp2 = 1;
    var spec = [sp0, sp1, sp2];
    var ch = [
      "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.3333 0",
      "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0.3333 0",
      "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 0.3333 0",
    ];
    var xml = '<filter id="' + id + '" filterUnits="objectBoundingBox" primitiveUnits="objectBoundingBox" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">' +
      '<feImage href="' + maps.across + '" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="ax"/>' +
      '<feImage href="' + maps.down + '" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="dy"/>' +
      '<feImage href="' + maps.light + '" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="raw"/>' +
      '<feFlood flood-color="rgb(128,128,128)" result="neu"/>' +
      '<feComposite in="ax" in2="neu" operator="over" result="axg"/>' +
      '<feComponentTransfer in="axg" result="axp"><feFuncA type="linear" slope="0" intercept="0.5"/></feComponentTransfer>' +
      '<feComposite in="dy" in2="neu" operator="over" result="dyg"/>' +
      '<feComponentTransfer in="dyg" result="dyp"><feFuncA type="linear" slope="0" intercept="0.5"/></feComponentTransfer>';

    for (var i = 0; i < 3; i++) {
      var sx = (scaleX * spec[i]).toFixed(5);
      var sy = (scaleY * spec[i]).toFixed(5);
      xml += '<feDisplacementMap in="SourceGraphic" in2="axp" scale="' + sx + '" xChannelSelector="R" yChannelSelector="A" result="rx' + i + '"/>' +
        '<feDisplacementMap in="rx' + i + '" in2="dyp" scale="' + sy + '" xChannelSelector="A" yChannelSelector="R" result="ray' + i + '"/>' +
        '<feColorMatrix in="ray' + i + '" type="matrix" values="' + ch[i] + '" result="lt' + i + '"/>';
    }
    xml += '<feComposite in="lt0" in2="lt1" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="lt01"/>' +
      '<feComposite in="lt01" in2="lt2" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="spr"/>' +
      '<feColorMatrix in="spr" type="matrix" values="3 0 0 0 0  0 3 0 0 0  0 0 3 0 0  0 0 0 1 0" result="bent"/>';

    if (shine >= 0) {
      xml += '<feColorMatrix in="raw" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 -0.50196" result="glint"/>' +
        '<feComposite in="glint" in2="bent" operator="arithmetic" k1="0" k2="' + shine.toFixed(3) + '" k3="1" k4="0" result="lit"/>';
    } else {
      var row = "0 0 " + shine.toFixed(3) + " 0 " + (1 - (128 * shine) / 255).toFixed(4);
      xml += '<feColorMatrix in="raw" type="matrix" values="' + row + "  " + row + "  " + row + '  0 0 0 0 1" result="shade"/>' +
        '<feComposite in="shade" in2="bent" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="lit"/>';
    }
    xml += '<feComposite in="lit" in2="raw" operator="in" result="inside"/>' +
      '<feComposite in="SourceGraphic" in2="raw" operator="out" result="outside"/>' +
      '<feComposite in="inside" in2="outside" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="seen"/>' +
      '</filter>';
    return xml;
  }

  function ensureGlisseSvgDefs(light) {
    try {
      if (!global.document || !global.document.body || typeof global.document.createElementNS !== "function") return false;
      var ua = (global.navigator && global.navigator.userAgent) || "";
      if (!/Chrom(?:e|ium)\//.test(ua)) return false;

      var mapsCard = glisseLensMaps(96, 18, 0.14, light ? 30 : 45);
      var mapsPop = glisseLensMaps(80, 16, 0.18, light ? 30 : 45);
      var mapsPill = glisseLensMaps(64, 32, 0.26, light ? 30 : 45);
      if (!mapsCard || !mapsPop || !mapsPill) return false;

      var host = global.document.getElementById("aurion-glisse-svg");
      if (!host) {
        host = global.document.createElementNS("http://www.w3.org/2000/svg", "svg");
        host.setAttribute("id", "aurion-glisse-svg");
        host.setAttribute("width", "0");
        host.setAttribute("height", "0");
        host.setAttribute("aria-hidden", "true");
        host.style.cssText = "position:fixed;width:0;height:0;pointer-events:none;overflow:hidden;opacity:0";
        global.document.body.appendChild(host);
      }
      var shine = light ? -0.92 : 0.84;
      host.innerHTML = "<defs>" +
        buildGlisseFilterXml("aurion-lg-lens-card", mapsCard, 0.044, 0.056, 0.72, shine) +
        buildGlisseFilterXml("aurion-lg-lens-pop", mapsPop, 0.058, 0.070, 0.80, shine) +
        buildGlisseFilterXml("aurion-lg-lens-pill", mapsPill, 0.068, 0.098, 0.62, shine) +
        "</defs>";
      glisseDefsReady = true;
      return true;
    } catch (e) {
      return false;
    }
  }

  function bindGlissePointerSheen() {
    if (glissePointerBound) return;
    try {
      if (!global.document || typeof global.document.addEventListener !== "function") return;
      glissePointerBound = true;
      var activeTarget = null;
      var raf = 0;
      var lx = 0;
      var ly = 0;
      global.document.addEventListener("pointermove", function (ev) {
        var html = root();
        if (!html || !html.dataset || html.dataset.glisse !== "1") return;
        if (!ev || !ev.target || typeof ev.target.closest !== "function") return;
        var card = ev.target.closest(".card, .modal-card, .auth-card, .plan-card, .set-block, .btn, .nav button.nav-tab, .set-jump button[data-jump]");
        if (!card || !card.style || typeof card.getBoundingClientRect !== "function") {
          if (activeTarget && activeTarget.style) {
            activeTarget.removeAttribute("data-lg-lit");
            activeTarget = null;
          }
          return;
        }
        activeTarget = card;
        lx = ev.clientX;
        ly = ev.clientY;
        if (raf) return;
        raf = global.requestAnimationFrame ? global.requestAnimationFrame(function () {
          raf = 0;
          if (!activeTarget) return;
          var r = activeTarget.getBoundingClientRect();
          if (!r.width || !r.height) return;
          var px = Math.round(lx - r.left);
          var py = Math.round(ly - r.top);
          activeTarget.style.setProperty("--lg-x", px + "px");
          activeTarget.style.setProperty("--lg-y", py + "px");
          activeTarget.setAttribute("data-lg-lit", "1");
        }) : 0;
      }, { passive: true });
    } catch (e) { /* optional interactive sheen */ }
  }

  function clearGlisseVars(el) {
    if (!el || !el.style) return;
    el.style.removeProperty("--lg-rim-card");
    el.style.removeProperty("--lg-rim-pop");
    el.style.removeProperty("--lg-rim-field");
    el.style.removeProperty("--lg-rim-pill");
    el.style.removeProperty("--lg-filter-card");
    el.style.removeProperty("--lg-filter-pop");
    el.style.removeProperty("--lg-filter-pill");
    if (el.dataset && el.dataset.glisse) delete el.dataset.glisse;
  }

  function syncGlisseOptics() {
    try {
      var el = root();
      if (!el || !el.style || !el.dataset) return;
      var skin = el.dataset.skin || "glass";
      var glassOff = el.dataset.glass === "off";
      var perfFast = el.dataset.perf === "fast";
      if (glassOff || perfFast || GLISSE_EXCLUDED_SKINS[skin]) {
        clearGlisseVars(el);
        return;
      }
      var light = el.dataset.theme === "light";
      var edge = light ? [0, 0, 0, 0.11] : [255, 255, 255, 0.14];
      var rimCard = glisseRimUrl(84, 84, 20, light ? 0.42 : 0.25, edge, false);
      var rimPop = glisseRimUrl(72, 72, 16, light ? 0.46 : 0.30, edge, false);
      var rimField = glisseRimUrl(64, 42, 14, light ? 0.56 : 0.34, edge, true);
      var rimPill = glisseRimUrl(64, 34, 17, light ? 0.52 : 0.32, edge, true);

      if (rimCard) el.style.setProperty("--lg-rim-card", 'url("' + rimCard + '")');
      if (rimPop) el.style.setProperty("--lg-rim-pop", 'url("' + rimPop + '")');
      if (rimField) el.style.setProperty("--lg-rim-field", 'url("' + rimField + '")');
      if (rimPill) el.style.setProperty("--lg-rim-pill", 'url("' + rimPill + '")');

      if (ensureGlisseSvgDefs(light)) {
        el.style.setProperty("--lg-filter-card", 'url("#aurion-lg-lens-card")');
        el.style.setProperty("--lg-filter-pop", 'url("#aurion-lg-lens-pop")');
        el.style.setProperty("--lg-filter-pill", 'url("#aurion-lg-lens-pill")');
      } else {
        el.style.removeProperty("--lg-filter-card");
        el.style.removeProperty("--lg-filter-pop");
        el.style.removeProperty("--lg-filter-pill");
      }
      el.dataset.glisse = "1";
      bindGlissePointerSheen();
    } catch (e) { /* optical upgrade degrades cleanly to CSS Liquid Glass */ }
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
