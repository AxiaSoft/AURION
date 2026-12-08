/* ===========================================================================
   AURION — Glisse Liquid Glass Optical & Tactile Engine (glisse@1.0.2).

   Pure vanilla browser port of upstream `glisse`'s optical refraction,
   9-slice specular rims, selection lenses, and physically-simulated spring
   press stretch/scale:

     1. Spring physics (`createSpring`, `springing`, `prefersReducedMotion`):
        exact analytical second-order harmonic oscillator (critically-damped,
        overdamped, and underdamped closed-form solutions) for tactile press
        and release (`POINTER`: [417.6, 29.2] / [230, 23.7], `TOUCH`:
        [515, 27.3] / [250, 11.8]).
     2. Snell's-law (n = 1.5) SVG displacement refraction (`BEZEL`, `puller`,
        `lensMap`, `graph`, `fitBackdropLens`): synthesises pixel-coordinate
        `userSpaceOnUse` SVG `<filter>` graphs with 3-channel RGB chromatic
        dispersion (`1 + 0.2d`, `1 + 0.1d`, `1.0`) and directional interior
        sheen, written to `--lg-filter: url("#glisse-backdrop-N") var(--lg-finish)`.
     3. 9-slice Specular Rims (`rimMap`, `alongRimMap`, `rimPicture`,
        `slicedRim`, `paintRim`): draws exact corner curvature (`round` or
        `squircle`) with -45deg/+135deg specular catchlight over `--lg-edge`,
        composited via 9-slice SVG data URLs so wide panels never allocate full
        bitmaps or stretch corners into ovals.
     4. Selection Lenses (`selectionMaps`, `selectionLens`, `fitSelection`):
        3-band iridescent edge glint (`--lg-rim`, `--lg-rim-bright`) and edge
        refraction for active navigation and tab pills.

   Cleanly gated on `html[data-glisse="1"]`. Never clones DOM nodes (omits
   idle `understudy` rehearsal so button text/metrics stay untouched), never
   touches layout or event routing, and tears down cleanly when Liquid Glass
   is turned off (`data-glass="off"`), when `data-perf="fast"` is active, or
   on Relief (`neu`) / Velvet (`clay`) materials.
   =========================================================================== */
(function (global) {
  "use strict";

  var doc = global.document;
  if (!doc) return;

  var SVG_NS = "http://www.w3.org/2000/svg";
  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };

  function isGlisseActive() {
    var el = doc.documentElement;
    return Boolean(el && el.dataset && el.dataset.glisse === "1");
  }

  function isRealBrowser() {
    try {
      var ua = (global.navigator && global.navigator.userAgent) || "";
      return !/jsdom/i.test(ua);
    } catch (e) {
      return false;
    }
  }

  /** Only Chromium applies SVG <filter> chains inside CSS backdrop-filter. */
  function refractsBackdrop() {
    try {
      var ua = (global.navigator && global.navigator.userAgent) || "";
      return /Chrom(?:e|ium)\//.test(ua) && !/jsdom/i.test(ua);
    } catch (e) {
      return false;
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {
      return false;
    }
  }

  /* -------------------------------------------------------------------------
     1. Exact Second-Order Analytical Spring Physics (from glisse spring.ts)
     ------------------------------------------------------------------------- */
  var movingSprings = new Set();
  var springFrame = 0;
  var springLast = 0;
  var springStirred = -Infinity;

  function springing() {
    var ago = Date.now() - springStirred;
    return movingSprings.size > 0 && ago >= 0 && ago < 250;
  }

  function advanceSpring(s, dt) {
    var x = s.value - s.target;
    var v = s.velocity;
    var half = s.damping / 2;
    var disc = half * half - s.stiffness;
    if (Math.abs(disc) < 1e-4) {
      var decay0 = Math.exp(-half * dt);
      var b0 = v + half * x;
      s.value = s.target + decay0 * (x + b0 * dt);
      s.velocity = decay0 * (v - half * b0 * dt);
    } else if (disc > 0) {
      var root = Math.sqrt(disc);
      var r1 = -half + root;
      var r2 = -half - root;
      var a = (v - r2 * x) / (r1 - r2);
      var b = x - a;
      s.value = s.target + a * Math.exp(r1 * dt) + b * Math.exp(r2 * dt);
      s.velocity = a * r1 * Math.exp(r1 * dt) + b * r2 * Math.exp(r2 * dt);
    } else {
      var omega = Math.sqrt(-disc);
      var decay = Math.exp(-half * dt);
      var cos = Math.cos(omega * dt);
      var sin = Math.sin(omega * dt);
      s.value = s.target + decay * (x * cos + ((v + half * x) / omega) * sin);
      s.velocity = decay * (v * cos - ((half * v + s.stiffness * x) / omega) * sin);
    }
  }

  function tickSprings(time) {
    springFrame = 0;
    springStirred = Date.now();
    var dt = Math.min(0.1, Math.max(0, (time - springLast) / 1000));
    springLast = time;
    movingSprings.forEach(function (s) {
      advanceSpring(s, dt);
      if (Math.abs(s.value - s.target) < 1e-4 && Math.abs(s.velocity) < 0.001) {
        s.value = s.target;
        s.velocity = 0;
        movingSprings.delete(s);
      }
      s.paint(s.value);
    });
    if (movingSprings.size > 0) {
      springFrame = global.requestAnimationFrame(tickSprings);
    }
  }

  function createSpring(initial, stiffness, damping, paint) {
    var s = {
      value: initial,
      target: initial,
      velocity: 0,
      stiffness: stiffness,
      damping: damping,
      paint: paint,
    };
    return {
      paint: function () { paint(s.value); },
      set: function (target, instant, velocity) {
        s.target = target;
        if (velocity !== undefined) s.velocity = velocity;
        var rootEl = doc.documentElement;
        var motionOff = rootEl && rootEl.dataset && rootEl.dataset.motion === "off";
        if (instant || doc.hidden || motionOff || prefersReducedMotion() || typeof global.requestAnimationFrame !== "function") {
          s.value = target;
          s.velocity = 0;
          movingSprings.delete(s);
          paint(target);
          return;
        }
        movingSprings.add(s);
        springStirred = Date.now();
        if (!springFrame) {
          springLast = Number((doc.timeline && doc.timeline.currentTime) || (global.performance ? global.performance.now() : Date.now()));
          springFrame = global.requestAnimationFrame(tickSprings);
        }
      },
      tune: function (nextStiffness, nextDamping) {
        s.stiffness = nextStiffness;
        s.damping = nextDamping;
      },
      stop: function () {
        movingSprings.delete(s);
      },
    };
  }

  /* -------------------------------------------------------------------------
     2. Shared SVG Filter Container (from glisse svg.ts)
     ------------------------------------------------------------------------- */
  var svgDefs = null;

  function svgEl(name, attrs) {
    var el = doc.createElementNS(SVG_NS, name);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = attrs[k];
        if (v !== undefined) el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function ensureContainer() {
    if (svgDefs && svgDefs.isConnected) return svgDefs;
    if (!doc.body) return null;
    var existing = doc.getElementById("aurion-glisse-svg");
    if (existing) {
      svgDefs = existing.querySelector("defs");
      if (svgDefs) return svgDefs;
    }
    var rootSvg = svgEl("svg", {
      id: "aurion-glisse-svg",
      "aria-hidden": "true",
    });
    rootSvg.style.cssText = "position:fixed;width:0;height:0;left:0;top:0;pointer-events:none;overflow:hidden;z-index:-1";
    svgDefs = svgEl("defs");
    rootSvg.appendChild(svgDefs);
    doc.body.appendChild(rootSvg);
    return svgDefs;
  }

  /* -------------------------------------------------------------------------
     3. Geometry, Superellipse SDF & Snell's-Law Bezel (from glisse lens.ts)
     ------------------------------------------------------------------------- */
  var DARK_LIGHT = {
    angle: 45,
    glow: 0.4,
    spread: 0.5,
    glowPower: 1.5,
    edge: 0.5,
    edgeWidth: 2,
    edgePower: 1.5,
  };
  var LIGHT_LIGHT = {
    angle: 30,
    glow: 0.4,
    spread: 0.5,
    glowPower: 2,
    edge: 0.5,
    edgeWidth: 1.5,
    edgePower: 1,
  };

  var GLASS_OPTS = {
    strength: 2,
    strengthProperty: "--lg-glass-bend",
    dispersion: 0.6,
    dispersionProperty: "--lg-glass-dispersion",
    depth: 0.3,
    maxDepth: 36,
    dome: 0,
    splay: 1,
    relative: true,
    bezel: true,
    paintsLight: true,
  };

  function squarer(x, y, radius, exponent, edge) {
    var most = Math.max(x, y);
    var across = x / most;
    var down = y / most;
    var level = most * Math.pow(Math.pow(across, exponent) + Math.pow(down, exponent), 1 / exponent);
    var nx = Math.pow(across, exponent - 1);
    var ny = Math.pow(down, exponent - 1);
    var len = Math.hypot(nx, ny) || 1;
    var sl = len / Math.pow(level / most, exponent - 1);
    var depth = radius - level;
    var eased = depth > 0 ? sl + (1 - sl) * (depth / radius) : sl;
    edge.distance = -Math.min(radius, depth / (eased || 1));
    edge.x = nx / len;
    edge.y = ny / len;
  }

  function edgeOf(x, y, halfWidth, halfHeight, radius, exponent, edge) {
    var qx = Math.abs(x) - halfWidth + radius;
    var qy = Math.abs(y) - halfHeight + radius;
    if (qx > 0 && qy > 0) {
      if (!exponent || exponent === 2 || radius <= 0) {
        var len = Math.hypot(qx, qy);
        edge.distance = len - radius;
        edge.x = len > 0 ? qx / len : 0;
        edge.y = len > 0 ? qy / len : 0;
      } else {
        squarer(qx, qy, radius, exponent, edge);
      }
    } else if (qx > qy) {
      edge.distance = qx - radius;
      edge.x = 1;
      edge.y = 0;
    } else {
      edge.distance = qy - radius;
      edge.x = 0;
      edge.y = 1;
    }
  }

  var tmpEdge = { distance: 0, x: 0, y: 0 };
  function sdfDistance(x, y, hw, hh, radius, exponent) {
    if (exponent && exponent !== 2) {
      edgeOf(x, y, hw, hh, radius, exponent, tmpEdge);
      return tmpEdge.distance;
    }
    var qx = Math.abs(x) - hw + radius;
    var qy = Math.abs(y) - hh + radius;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  }

  var BEZEL = (function () {
    var samples = new Float32Array(256);
    var most = 0;
    for (var i = 0; i < samples.length; i++) {
      var t = Math.max(0.004, i / (samples.length - 1));
      var inv = 1 - t;
      var surface = Math.pow(1 - Math.pow(inv, 4), 0.25);
      var incident = Math.atan(Math.pow(inv, 3) / Math.pow(surface, 3));
      var refracted = Math.asin(Math.sin(incident) / 1.5);
      samples[i] = Math.tan(incident - refracted) * (0.6 + surface);
      if (samples[i] > most) most = samples[i];
    }
    if (most <= 0) most = 1;
    for (var j = 0; j < samples.length; j++) samples[j] /= most;
    return samples;
  })();

  function bezelAt(t) {
    var at = clamp(t, 0, 1) * (BEZEL.length - 1);
    var lower = Math.floor(at);
    var a = BEZEL[lower];
    return a + (BEZEL[Math.min(lower + 1, BEZEL.length - 1)] - a) * (at - lower);
  }

  function depthOf(shape, options) {
    var d = options.depth * (options.relative ? Math.min(shape.width, shape.height) : 1);
    return options.maxDepth === undefined ? d : Math.min(d, options.maxDepth);
  }

  function puller(shape, options) {
    var hw = shape.width / 2;
    var hh = shape.height / 2;
    var radius = clamp(shape.radius, 0, Math.min(hw, hh));
    var exponent = shape.exponent || 2;
    var depth = depthOf(shape, options);
    var round = clamp(Math.max(radius, depth), 0, Math.min(hw, hh));
    return function (x, y, pull) {
      pull.edge = sdfDistance(x, y, hw, hh, radius, exponent);
      pull.x = pull.y = pull.amount = 0;
      if (pull.edge >= 0 || depth <= 0 || -pull.edge >= depth) return;
      var qx = Math.abs(x) - hw + round;
      var qy = Math.abs(y) - hh + round;
      if (qx > 0 && qy > 0) {
        var most = Math.max(qx, qy);
        var tx = exponent === 2 ? qx : Math.pow(qx / most, exponent - 1);
        var ty = exponent === 2 ? qy : Math.pow(qy / most, exponent - 1);
        var len = Math.hypot(tx, ty) || 1;
        pull.x = (x < 0 ? -1 : x > 0 ? 1 : 0) * (tx / len);
        pull.y = (y < 0 ? -1 : y > 0 ? 1 : 0) * (ty / len);
      } else if (qx > qy) {
        pull.x = x < 0 ? -1 : 1;
      } else {
        pull.y = y < 0 ? -1 : 1;
      }
      pull.amount = bezelAt(-pull.edge / depth);
    };
  }

  function squareness(style) {
    var s = "";
    try { s = (style.getPropertyValue("corner-top-left-shape") || "").trim(); } catch (e) { s = ""; }
    if (s === "squircle") return 2;
    if (s === "square") return Infinity;
    if (s === "round" || !s) return 1;
    var m = /^superellipse\(\s*(.+?)\s*\)$/.exec(s);
    if (!m) return 1;
    var v = parseFloat(m[1]);
    return Number.isFinite(v) ? v : 1;
  }

  function shapeOf(el, style) {
    var w = el.offsetWidth;
    var h = el.offsetHeight;
    if (!w || !h) return null;
    var st = style || global.getComputedStyle(el);
    var corner = st.borderTopLeftRadius || "0px";
    var k = squareness(st);
    var raw = corner.endsWith("%") ? (Math.min(w, h) * parseFloat(corner)) / 100 : parseFloat(corner) || 0;
    var radius = k >= 10 ? 0 : Math.min(w / 2, h / 2, raw);
    // Quantize slightly (2px grid) so responsive cards reuse filters cleanly without thrashing
    var qw = Math.max(4, Math.round(w / 2) * 2);
    var qh = Math.max(4, Math.round(h / 2) * 2);
    var qr = Math.min(Math.min(qw, qh) / 2, Math.max(0, Math.round(radius)));
    return k > 1 && qr > 0
      ? { width: qw, height: qh, radius: qr, exponent: Math.pow(2, k) }
      : { width: qw, height: qh, radius: qr, exponent: 2 };
  }

  function isFlat(el) {
    var near = el.closest ? el.closest("[data-glisse-refraction]") : null;
    return Boolean(near && near.getAttribute("data-glisse-refraction") === "off");
  }

  /* -------------------------------------------------------------------------
     4. Lens Maps & Chromatic-Dispersion SVG Filter Graph (from glisse lens.ts)
     ------------------------------------------------------------------------- */
  var encodedMaps = new Map();
  var MAX_ENCODED = 72;

  function lensMap(shape, options, light, density) {
    var width = shape.width;
    var height = shape.height;
    var hw = width / 2;
    var hh = height / 2;
    var columns = Math.max(1, Math.round(width * density));
    var rows = Math.max(1, Math.round(height * density));
    var pullAcross = new Uint8ClampedArray(columns * rows * 4);
    var pullDown = new Uint8ClampedArray(columns * rows * 4);
    var caught = new Uint8ClampedArray(columns * rows * 4);
    var pullAt = puller(shape, options);
    var pull = { edge: 0, x: 0, y: 0, amount: 0 };
    var cos = Math.cos((light.angle * Math.PI) / 180);
    var sin = Math.sin((light.angle * Math.PI) / 180);
    var glowStart = (1 - light.spread) * Math.SQRT2;
    var glowRange = light.spread * Math.SQRT2;

    var grey = function (arr, idx, val, alpha) {
      arr[idx] = arr[idx + 1] = arr[idx + 2] = val;
      arr[idx + 3] = alpha === undefined ? 255 : alpha;
    };

    for (var row = 0; row < rows; row++) {
      var y = ((row + 0.5) / rows) * height - hh;
      for (var col = 0; col < columns; col++) {
        var idx = (row * columns + col) * 4;
        var x = ((col + 0.5) / columns) * width - hw;
        pullAt(x, y, pull);
        var edge = pull.edge;
        var falloff = pull.amount;
        if (edge >= 0) {
          grey(pullAcross, idx, 128, 255);
          grey(pullDown, idx, 128, 255);
          grey(caught, idx, 128, 0);
          continue;
        }
        grey(pullAcross, idx, Math.round((0.5 - 0.5 * pull.x * falloff) * 255), 255);
        grey(pullDown, idx, Math.round((0.5 - 0.5 * pull.y * falloff) * 255), 255);
        var facing = Math.abs(clamp(x / hw, -1, 1) * cos + clamp(y / hh, -1, 1) * sin);
        var glow = glowRange > 0.001
          ? light.glow * Math.pow(clamp((facing - glowStart) / glowRange, 0, 1), light.glowPower) * falloff
          : 0;
        var rim = light.edge * Math.max(0, 1 + edge / light.edgeWidth) * Math.pow(facing, light.edgePower);
        var amt = Math.min(1, glow + rim);
        var bendMask = Math.min(1, falloff * 20, -edge);
        grey(caught, idx, Math.round(127 * amt + 128), Math.round(255 * bendMask));
      }
    }
    return { columns: columns, rows: rows, across: pullAcross, down: pullDown, light: caught };
  }

  var mapCanvas = null;
  var mapCtx = null;

  function encodeLensMaps(key, compute) {
    var hit = encodedMaps.get(key);
    if (hit) return hit;
    var map = compute();
    if (!mapCanvas) {
      mapCanvas = doc.createElement("canvas");
      mapCtx = mapCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!mapCtx || typeof mapCtx.createImageData !== "function") return null;
    mapCanvas.width = map.columns;
    mapCanvas.height = map.rows;
    var img = mapCtx.createImageData(map.columns, map.rows);
    var toPng = function (bytes) {
      img.data.set(bytes);
      mapCtx.putImageData(img, 0, 0);
      return mapCanvas.toDataURL();
    };
    var res = {
      across: toPng(map.across),
      down: toPng(map.down),
      light: toPng(map.light),
    };
    if (encodedMaps.size >= MAX_ENCODED) {
      var oldest = encodedMaps.keys().next().value;
      encodedMaps.delete(oldest);
    }
    encodedMaps.set(key, res);
    return res;
  }

  var CHANNELS = [
    "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0",
    "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0",
    "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0",
  ];

  function buildLensGraph(maps, shine, width, height, reach, dispersion) {
    var filter = svgEl("filter", {
      x: 0,
      y: 0,
      width: width,
      height: height,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    });

    var rect = { x: 0, y: 0, width: width, height: height, preserveAspectRatio: "none" };
    filter.appendChild(svgEl("feImage", Object.assign({ href: maps.across, result: "across-0" }, rect)));
    filter.appendChild(svgEl("feImage", Object.assign({ href: maps.down, result: "down-0" }, rect)));
    filter.appendChild(svgEl("feImage", Object.assign({ href: maps.light, result: "raw" }, rect)));
    filter.appendChild(svgEl("feFlood", { "flood-color": "rgb(128, 128, 128)", result: "neutral-0" }));

    ["across", "down"].forEach(function (axis) {
      filter.appendChild(svgEl("feComposite", {
        in: axis + "-0",
        in2: "neutral-0",
        operator: "over",
        result: axis + "-grey-0",
      }));
      var half = svgEl("feComponentTransfer", {
        in: axis + "-grey-0",
        result: axis + "-pull-0",
      });
      half.appendChild(svgEl("feFuncA", { type: "linear", slope: 0, intercept: 0.5 }));
      filter.appendChild(half);
    });

    var spectrum = [1 + 0.2 * dispersion, 1 + 0.1 * dispersion, 1];
    CHANNELS.forEach(function (ch, i) {
      var sc = String((reach * spectrum[i]).toFixed(2));
      filter.appendChild(svgEl("feDisplacementMap", {
        in: "SourceGraphic",
        in2: "across-pull-0",
        scale: sc,
        xChannelSelector: "R",
        yChannelSelector: "A",
        result: "across-0-" + i,
      }));
      filter.appendChild(svgEl("feDisplacementMap", {
        in: "across-0-" + i,
        in2: "down-pull-0",
        scale: sc,
        xChannelSelector: "A",
        yChannelSelector: "R",
        result: "ray-0-" + i,
      }));
      filter.appendChild(svgEl("feColorMatrix", {
        in: "ray-0-" + i,
        type: "matrix",
        values: ch + "  0 0 0 0.3333 0",
        result: "light-0-" + i,
      }));
    });

    filter.appendChild(svgEl("feComposite", {
      in: "light-0-0",
      in2: "light-0-1",
      operator: "arithmetic",
      k2: 1,
      k3: 1,
      result: "light-0-01",
    }));
    filter.appendChild(svgEl("feComposite", {
      in: "light-0-01",
      in2: "light-0-2",
      operator: "arithmetic",
      k2: 1,
      k3: 1,
      result: "spread-0",
    }));
    filter.appendChild(svgEl("feColorMatrix", {
      in: "spread-0",
      type: "matrix",
      values: "3 0 0 0 0  0 3 0 0 0  0 0 3 0 0  0 0 0 1 0",
      result: "bent-0",
    }));

    var lit = "bent-0";
    if (shine > 0) {
      filter.appendChild(svgEl("feColorMatrix", {
        in: "raw",
        type: "matrix",
        values: "0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 " + String(-128 / 255),
        result: "glint-0",
      }));
      filter.appendChild(svgEl("feComposite", {
        in: "glint-0",
        in2: "bent-0",
        operator: "arithmetic",
        k2: shine,
        k3: 1,
        result: "lit-0",
      }));
      lit = "lit-0";
    } else if (shine < 0) {
      var rowStr = "0 0 " + shine + " 0 " + (1 - (128 * shine) / 255);
      filter.appendChild(svgEl("feColorMatrix", {
        in: "raw",
        type: "matrix",
        values: rowStr + "  " + rowStr + "  " + rowStr + "  0 0 0 0 1",
        result: "shade-0",
      }));
      filter.appendChild(svgEl("feComposite", {
        in: "shade-0",
        in2: "bent-0",
        operator: "arithmetic",
        k1: 1,
        result: "lit-0",
      }));
      lit = "lit-0";
    }

    filter.appendChild(svgEl("feComposite", { in: lit, in2: "raw", operator: "in", result: "inside" }));
    filter.appendChild(svgEl("feComposite", { in: "SourceGraphic", in2: "raw", operator: "out", result: "outside" }));
    filter.appendChild(svgEl("feComposite", {
      in: "inside",
      in2: "outside",
      operator: "arithmetic",
      k2: 1,
      k3: 1,
      result: "seen",
    }));
    return filter;
  }

  var backdropFilters = new Map();
  var backdropCount = 0;
  var MAX_BACKDROP_FILTERS = 64;
  var VAST_AREA = 110000;

  function fitBackdropLens(el, options) {
    var opts = options || GLASS_OPTS;
    var style = global.getComputedStyle(el);
    var shape = shapeOf(el, style);
    if (!shape) return;
    if (shape.width * shape.height > VAST_AREA || isFlat(el)) {
      el.style.removeProperty("--lg-filter");
      return;
    }
    var defs = ensureContainer();
    if (!defs) return;

    var page = parseFloat(style.getPropertyValue("--lg-lens-shine")) || 0;
    var tunedStrength = opts.strengthProperty ? parseFloat(style.getPropertyValue(opts.strengthProperty)) : NaN;
    var strength = Number.isFinite(tunedStrength) ? tunedStrength : opts.strength;
    var tunedDisp = opts.dispersionProperty ? parseFloat(style.getPropertyValue(opts.dispersionProperty)) : NaN;
    var dispersion = Number.isFinite(tunedDisp) ? Math.max(0, tunedDisp) : opts.dispersion;
    var reach = strength * (opts.bezel ? depthOf(shape, opts) : Math.min(shape.width, shape.height));
    var shine = opts.paintsLight ? 0 : page;

    // Cap synthesis density so large cards compute in < 1.5ms while keeping crisp bevels
    var maxSide = Math.max(shape.width, shape.height);
    var density = maxSide > 480 ? 0.5 : maxSide > 240 ? 0.75 : 1;
    var light = page < 0 && !opts.paintsLight ? LIGHT_LIGHT : DARK_LIGHT;
    var mapKey = [shape.width, shape.height, shape.radius, shape.exponent || 2, density, page < 0 ? "L" : "D"].join("|");
    var maps = encodeLensMaps(mapKey, function () {
      return lensMap(shape, opts, light, density);
    });
    if (!maps) return;

    var filterKey = mapKey + "|" + reach.toFixed(1) + "|" + dispersion.toFixed(2) + "|" + shine.toFixed(2);
    var id = backdropFilters.get(filterKey);
    if (!id) {
      if (backdropFilters.size >= MAX_BACKDROP_FILTERS) {
        var firstKey = backdropFilters.keys().next().value;
        var oldId = backdropFilters.get(firstKey);
        backdropFilters.delete(firstKey);
        var oldNode = doc.getElementById(oldId);
        if (oldNode && oldNode.parentNode) oldNode.parentNode.removeChild(oldNode);
      }
      id = "glisse-backdrop-" + (++backdropCount);
      var filterEl = buildLensGraph(maps, shine, shape.width, shape.height, reach, dispersion);
      filterEl.setAttribute("id", id);
      defs.appendChild(filterEl);
      backdropFilters.set(filterKey, id);
    }
    el.style.setProperty("--lg-filter", 'url("#' + id + '") var(--lg-finish, saturate(1.5))');
  }

  /* -------------------------------------------------------------------------
     5. 9-Slice Specular Rims (from glisse rimMap / slicedRim / paintRim)
     ------------------------------------------------------------------------- */
  var RIM_WIDTH = 1.22;
  var EDGE_WIDTH = 0.5;
  var GLOW = 0.31;
  var GLOW_FALL = 2.1;
  var GLOW_REACH = 7;
  var PAST = 3;
  var BETWEEN = 2;
  var rimCache = new Map();
  var MAX_RIMS = 96;
  var colourCtx = null;

  function parseColour(colour) {
    if (!colourCtx) {
      var cv = doc.createElement("canvas");
      cv.width = cv.height = 1;
      colourCtx = cv.getContext("2d");
    }
    if (!colourCtx) return [255, 255, 255, 0.14];
    colourCtx.fillStyle = "#0000";
    colourCtx.fillStyle = colour;
    var val = String(colourCtx.fillStyle);
    if (val.charAt(0) === "#") {
      if (val.length === 7) {
        return [
          parseInt(val.slice(1, 3), 16),
          parseInt(val.slice(3, 5), 16),
          parseInt(val.slice(5, 7), 16),
          1,
        ];
      }
      if (val.length === 9) {
        return [
          parseInt(val.slice(1, 3), 16),
          parseInt(val.slice(3, 5), 16),
          parseInt(val.slice(5, 7), 16),
          parseInt(val.slice(7, 9), 16) / 255,
        ];
      }
    }
    var nums = (val.match(/[\d.]+/g) || []).map(Number);
    return [nums[0] || 0, nums[1] || 0, nums[2] || 0, nums[3] === undefined ? 1 : nums[3]];
  }

  function rimMap(shape, shine, density, edge) {
    var width = shape.width;
    var height = shape.height;
    var radius = shape.radius;
    var exponent = shape.exponent || 2;
    var columns = Math.max(1, Math.round(width * density));
    var rows = Math.max(1, Math.round(height * density));
    var data = new Uint8ClampedArray(columns * rows * 4);
    var hw = width / 2;
    var hh = height / 2;
    var corner = clamp(radius, 0, Math.min(hw, hh));
    var half = 0.5 / density;
    var at = { distance: 0, x: 0, y: 0 };
    var band = 2 * RIM_WIDTH + 2 / density;

    for (var row = 0; row < rows; row++) {
      var y = ((row + 0.5) / rows) * height - hh;
      var down = hh - Math.abs(y);
      var inner = down > band ? hw - Math.max(band, down < corner ? corner : 0) : 0;
      var from = inner > 0 ? Math.ceil(((hw - inner) / width) * columns) : columns;
      var to = columns - from;
      for (var col = 0; col < columns; col++) {
        if (col === from && to > from) col = to;
        var x = ((col + 0.5) / columns) * width - hw;
        edgeOf(x, y, hw, hh, corner, exponent, at);
        var depth = -at.distance;
        if (depth < -half || depth > 2 * RIM_WIDTH) continue;
        var nx = (x < 0 ? -1 : x > 0 ? 1 : 0) * at.x;
        var ny = (y < 0 ? -1 : y > 0 ? 1 : 0) * at.y;
        var facing = Math.abs(nx + ny);
        var along = Math.max(0, depth) / (RIM_WIDTH * Math.sqrt(Math.max(1, facing)));
        var cover = clamp((depth + half) * density, 0, 1);
        var lined = clamp((Math.min(EDGE_WIDTH, depth + half) - Math.max(0, depth - half)) * density, 0, 1);
        var light = along < 1 ? shine * Math.pow(Math.min(1, facing), 1.5) * (1 - Math.pow(along, 1.5)) * cover : 0;
        var line = edge[3] * lined * (1 - light);
        var alpha = light + line;
        if (alpha <= 0) continue;
        var idx = (row * columns + col) * 4;
        for (var c = 0; c < 3; c++) {
          data[idx + c] = Math.round((255 * light + edge[c] * line) / alpha);
        }
        data[idx + 3] = Math.round(255 * alpha);
      }
    }
    return { columns: columns, rows: rows, data: data };
  }

  function alongRimMap(shape, shine, density) {
    var width = shape.width;
    var height = shape.height;
    var radius = shape.radius;
    var exponent = shape.exponent || 2;
    var columns = Math.max(1, Math.round(width * density));
    var rows = Math.max(1, Math.round(height * density));
    var data = new Uint8ClampedArray(columns * rows * 4);
    var hw = width / 2;
    var hh = height / 2;
    var corner = clamp(radius, 0, Math.min(hw, hh));
    var half = 0.5 / density;
    var at = { distance: 0, x: 0, y: 0 };
    var band = GLOW_REACH + 2 / density;

    for (var row = 0; row < rows; row++) {
      var y = ((row + 0.5) / rows) * height - hh;
      if (hh - Math.abs(y) > band) continue;
      for (var col = 0; col < columns; col++) {
        edgeOf(((col + 0.5) / columns) * width - hw, y, hw, hh, corner, exponent, at);
        var depth = -at.distance;
        if (depth < -half || depth > GLOW_REACH) continue;
        var facing = at.y;
        if (facing <= 0) continue;
        var inside = Math.max(0, depth);
        var along = inside / RIM_WIDTH;
        var line = along < 1 ? 1 - Math.pow(along, 1.5) : 0;
        var glow = GLOW * Math.exp(-inside / GLOW_FALL) * (1 - inside / GLOW_REACH);
        var alpha = shine * Math.pow(facing, 3) * Math.max(line, glow) * clamp((depth + half) * density, 0, 1);
        if (alpha <= 0) continue;
        var idx = (row * columns + col) * 4;
        data[idx] = data[idx + 1] = data[idx + 2] = 255;
        data[idx + 3] = Math.round(255 * alpha);
      }
    }
    return { columns: columns, rows: rows, data: data };
  }

  function rimPicture(shape, shine, edge, density) {
    var key = [
      shape.width,
      shape.height,
      shape.radius,
      shape.exponent || 2,
      shine.toFixed(3),
      edge ? edge.join(",") : "along",
      density,
    ].join("|");
    var url = rimCache.get(key);
    if (url) return url;
    if (!mapCanvas) {
      mapCanvas = doc.createElement("canvas");
      mapCtx = mapCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!mapCtx || typeof mapCtx.createImageData !== "function") return "";
    var built = edge ? rimMap(shape, shine, density, edge) : alongRimMap(shape, shine, density);
    mapCanvas.width = built.columns;
    mapCanvas.height = built.rows;
    var img = mapCtx.createImageData(built.columns, built.rows);
    img.data.set(built.data);
    mapCtx.putImageData(img, 0, 0);
    url = mapCanvas.toDataURL();
    if (rimCache.size >= MAX_RIMS) {
      rimCache.delete(rimCache.keys().next().value);
    }
    rimCache.set(key, url);
    return url;
  }

  /** Always 9-slice large glass boxes so corner tiles stay tiny (< 80x80 px)
      and never stretch corners into ovals across wide cards or rails. */
  function slicedRim(shape, shine, edge, density) {
    var corner = clamp(shape.radius, 0, Math.min(shape.width, shape.height) / 2);
    var most = 2 * (corner + (edge ? PAST : GLOW_REACH)) + BETWEEN;
    var wide = shape.width > most;
    var tall = shape.height > most;
    if (!wide && !tall) return rimPicture(shape, shine, edge, density);
    var tile = {
      width: wide ? Math.ceil(most) : shape.width,
      height: tall ? Math.ceil(most) : shape.height,
      radius: corner,
      exponent: shape.exponent || 2,
    };
    var picture = rimPicture(tile, shine, edge, density);
    if (!picture) return "";
    var along = function (size, tiled, stretched) {
      var end = stretched ? (tiled - BETWEEN) / 2 : size / 2;
      var pieces = [
        [0, end, 0, end],
        [size - end, end, tiled - end, end],
      ];
      if (stretched) pieces.push([end, size - 2 * end, end, BETWEEN]);
      return pieces;
    };
    var piecesXml = "";
    var xs = along(shape.width, tile.width, wide);
    var ys = along(shape.height, tile.height, tall);
    for (var xi = 0; xi < xs.length; xi++) {
      var xp = xs[xi];
      for (var yi = 0; yi < ys.length; yi++) {
        var yp = ys[yi];
        piecesXml +=
          "<svg x='" + xp[0] + "' y='" + yp[0] + "' width='" + xp[1] + "' height='" + yp[1] +
          "' viewBox='" + xp[2] + " " + yp[2] + " " + xp[3] + " " + yp[3] +
          "' preserveAspectRatio='none'><use href='#tile'/></svg>";
      }
    }
    return "data:image/svg+xml," + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' width='" + shape.width + "' height='" + shape.height +
      "'><defs><image id='tile' width='" + tile.width + "' height='" + tile.height +
      "' preserveAspectRatio='none' href='" + picture + "'/></defs>" + piecesXml + "</svg>"
    );
  }

  function paintRim(el) {
    var style = global.getComputedStyle(el);
    var shape = shapeOf(el, style);
    if (!shape) return;
    var tuned = parseFloat(style.getPropertyValue("--lg-rim-shine"));
    var shine = Number.isFinite(tuned) ? clamp(tuned, 0, 1) : 0.22;
    var litMode = (style.getPropertyValue("--lg-rim-lit") || "").trim();
    var edgeStr = (style.getPropertyValue("--lg-edge") || "").trim() || "rgba(255,255,255,0.14)";
    var edge = litMode === "along" ? null : parseColour(edgeStr);
    var density = Math.min(global.devicePixelRatio || 1, 2);
    var url = slicedRim(shape, shine, edge, density);
    if (!url) return;
    el.style.setProperty("--lg-rim", 'url("' + url + '")');
    el.setAttribute("data-glisse-rim", "");
  }

  /* -------------------------------------------------------------------------
     6. Iridescent Selection Lenses (from glisse selectionLens / fitSelection)
     ------------------------------------------------------------------------- */
  var selectionCache = new Map();
  var MAX_SELECTIONS = 32;

  function selectionProfile(bezel, thickness) {
    var samples = new Float32Array(128);
    var maximum = 0;
    for (var i = 0; i < samples.length; i++) {
      var t = Math.max(0.001, i / (samples.length - 1));
      var inv = 1 - t;
      var surface = Math.pow(1 - Math.pow(inv, 4), 0.25);
      var incident = Math.atan(Math.pow(inv, 3) / Math.pow(surface, 3));
      var refracted = Math.asin(Math.sin(incident) / 1.5);
      samples[i] = Math.tan(incident - refracted) * (thickness + surface * bezel);
      if (samples[i] > maximum) maximum = samples[i];
    }
    return { samples: samples, maximum: maximum || 1 };
  }

  function selectionMaps(shape) {
    var width = shape.width;
    var height = shape.height;
    var radius = shape.radius;
    var exponent = shape.exponent || 2;
    var density = Math.min(global.devicePixelRatio || 1, 1.5);
    var bezel = clamp(Math.min(width, height) * 0.12, 4, 10);
    var prof = selectionProfile(bezel, clamp(Math.min(width, height) * 0.2, 8, 24));
    var samples = prof.samples;
    var maximum = prof.maximum;

    if (!mapCanvas) {
      mapCanvas = doc.createElement("canvas");
      mapCtx = mapCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!mapCtx || typeof mapCtx.createImageData !== "function") return null;

    var cw = Math.max(1, Math.ceil(width * density));
    var ch = Math.max(1, Math.ceil(height * density));
    mapCanvas.width = cw;
    mapCanvas.height = ch;

    var field = mapCtx.createImageData(cw, ch);
    var shine = mapCtx.createImageData(cw, ch);
    var bright = mapCtx.createImageData(cw, ch);
    var at = { distance: 0, x: 0, y: 0 };

    for (var y = 0; y < ch; y++) {
      var py = ((y + 0.5) * height) / ch - height / 2;
      for (var x = 0; x < cw; x++) {
        var px = ((x + 0.5) * width) / cw - width / 2;
        edgeOf(px, py, width / 2, height / 2, radius, exponent, at);
        var dist = -at.distance;
        var nx = at.x * (px < 0 ? -1 : px > 0 ? 1 : 0);
        var ny = at.y * (py < 0 ? -1 : py > 0 ? 1 : 0);
        var shift = 0;
        if (dist >= 0 && dist < bezel) {
          var sIdx = (dist / bezel) * (samples.length - 1);
          var lo = Math.floor(sIdx);
          var a = samples[lo];
          shift = a + (samples[Math.min(lo + 1, samples.length - 1)] - a) * (sIdx - lo);
        }
        var i = (y * cw + x) * 4;
        field.data[i] = Math.round(127.5 + ((nx * shift) / maximum) * 127.5);
        field.data[i + 1] = Math.round(127.5 + ((ny * shift) / maximum) * 127.5);
        field.data[i + 2] = 128;
        field.data[i + 3] = 255;

        var light = -(nx + ny) * Math.SQRT1_2;
        var glint = Math.pow(Math.max(light, 0), 3);
        var reflected = Math.pow(Math.max(-light, 0), 3);
        shine.data[i] = shine.data[i + 1] = shine.data[i + 2] = 255;
        var alpha = 0;
        if (dist >= 0 && dist < 4.5) {
          var b0 = Math.exp(-Math.pow((dist - 0.18) / 0.22, 2));
          var b1 = Math.exp(-Math.pow((dist - 0.42) / 0.22, 2));
          var b2 = Math.exp(-Math.pow((dist - 0.66) / 0.22, 2));
          var peak = Math.max(b0, b1, b2);
          alpha = peak * (0.06 + 0.8 * glint + 0.35 * reflected) * 0.85;
          var bands = [b0, b1, b2];
          for (var c = 0; c < 3; c++) {
            shine.data[i + c] = Math.round(255 * (0.65 + 0.35 * (peak ? bands[c] / peak : 0)));
          }
          var w0 = Math.exp(-Math.pow((dist - 0.4) / 0.4, 2));
          var w1 = Math.exp(-Math.pow((dist - 0.5) / 0.4, 2));
          var w2 = Math.exp(-Math.pow((dist - 0.6) / 0.4, 2));
          var top = Math.max(w0, w1, w2);
          var wide = [w0, w1, w2];
          for (var c2 = 0; c2 < 3; c2++) {
            bright.data[i + c2] = Math.round(255 * (0.85 + 0.15 * (top ? wide[c2] / top : 0)));
          }
          bright.data[i + 3] = Math.round(clamp(top * (0.55 + 0.3 * glint + 0.15 * reflected), 0, 1) * 255);
        }
        shine.data[i + 3] = Math.round(clamp(alpha, 0, 1) * 255);
      }
    }
    mapCtx.putImageData(field, 0, 0);
    var displacement = mapCanvas.toDataURL();
    mapCtx.putImageData(shine, 0, 0);
    var highlight = mapCanvas.toDataURL();
    mapCtx.putImageData(bright, 0, 0);
    var brightHighlight = mapCanvas.toDataURL();
    return {
      displacement: displacement,
      highlight: highlight,
      brightHighlight: brightHighlight,
      scale: maximum * 2,
    };
  }

  function selectionLens(shape) {
    var key = [shape.width, shape.height, shape.radius, shape.exponent || 2].join("-");
    var cached = selectionCache.get(key);
    if (cached) return cached;
    var defs = ensureContainer();
    var maps = selectionMaps(shape);
    if (!maps || !defs) return null;

    if (selectionCache.size >= MAX_SELECTIONS) {
      var oldest = selectionCache.keys().next().value;
      var oldEntry = selectionCache.get(oldest);
      selectionCache.delete(oldest);
      if (oldEntry && oldEntry.id) {
        var n = doc.getElementById(oldEntry.id);
        if (n && n.parentNode) n.parentNode.removeChild(n);
      }
    }

    var id = "glisse-selection-" + (++backdropCount);
    var box = { x: 0, y: 0, width: shape.width, height: shape.height };
    var filter = svgEl("filter", Object.assign({
      id: id,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    }, box));
    filter.appendChild(svgEl("feImage", Object.assign({
      href: maps.displacement,
      preserveAspectRatio: "none",
      result: "field",
    }, box)));

    var rays = [
      ["r", 1.035, "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"],
      ["g", 1.0,   "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0"],
      ["b", 0.965, "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0"],
    ];
    rays.forEach(function (spec) {
      filter.appendChild(svgEl("feDisplacementMap", {
        in: "SourceGraphic",
        in2: "field",
        scale: (maps.scale * spec[1]).toFixed(2),
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: spec[0] + "-ray",
      }));
      filter.appendChild(svgEl("feColorMatrix", {
        in: spec[0] + "-ray",
        type: "matrix",
        values: spec[2],
        result: spec[0],
      }));
    });
    filter.appendChild(svgEl("feComposite", { in: "r", in2: "g", operator: "arithmetic", k2: 1, k3: 1, result: "rg" }));
    filter.appendChild(svgEl("feComposite", { in: "rg", in2: "b", operator: "arithmetic", k2: 1, k3: 1 }));
    defs.appendChild(filter);

    var entry = {
      id: id,
      filter: 'url("#' + id + '")',
      rim: 'url("' + maps.highlight + '")',
      brightRim: 'url("' + maps.brightHighlight + '")',
    };
    selectionCache.set(key, entry);
    return entry;
  }

  function fitSelection(el) {
    var shape = shapeOf(el);
    if (!shape || shape.width * shape.height > 32000) return;
    var lens = selectionLens(shape);
    if (!lens) return;
    if (refractsBackdrop() && !isFlat(el)) {
      el.style.setProperty("--lg-filter", lens.filter);
    } else {
      el.style.removeProperty("--lg-filter");
    }
    el.style.setProperty("--lg-rim", lens.rim);
    el.style.setProperty("--lg-rim-bright", lens.brightRim);
    el.setAttribute("data-glisse-sel", "");
  }

  /* -------------------------------------------------------------------------
     7. Tactile Spring Press Delegation (from glisse press.ts, zero cloning)
     ------------------------------------------------------------------------- */
  var POINTER_FEEL = { grow: 5, press: [417.6, 29.2], release: [230, 23.7] };
  var TOUCH_FEEL = { grow: 12, press: [515, 27.3], release: [250, 11.8] };
  var PRESS_SELECTOR = [
    ".btn",
    ".icon-btn",
    ".menu-btn",
    ".switch",
    ".nav button.nav-tab",
    ".set-jump button[data-jump]",
    ".tabs button",
    ".seg button",
    ".pc-seg button",
    ".cal-seg button",
    ".lang-pills button",
    ".sympick-btn",
    ".dd-btn",
    ".dt-btn",
    ".theme-card",
    ".bg-tile",
    ".accent-dot",
  ].join(",");

  var pressStates = new WeakMap();
  var activePress = null;
  var pressBound = false;

  function ensurePressSprings(el) {
    var st = pressStates.get(el);
    if (st) return st;
    var value = [1, 1, 0, 0];
    var paint = function () {
      var sx = value[0];
      var sy = value[1];
      var tx = value[2];
      var ty = value[3];
      if (Math.abs(sx - 1) < 0.0005 && Math.abs(sy - 1) < 0.0005 && Math.abs(tx) < 0.05 && Math.abs(ty) < 0.05) {
        el.style.removeProperty("scale");
        el.style.removeProperty("translate");
      } else {
        el.style.scale = sx.toFixed(4) + " " + sy.toFixed(4);
        if (Math.abs(tx) >= 0.05 || Math.abs(ty) >= 0.05) {
          el.style.translate = tx.toFixed(2) + "px " + ty.toFixed(2) + "px";
        } else {
          el.style.removeProperty("translate");
        }
      }
    };
    var springs = value.map(function (init, idx) {
      return createSpring(init, POINTER_FEEL.release[0], POINTER_FEEL.release[1], function (next) {
        value[idx] = next;
        paint();
      });
    });
    st = {
      value: value,
      springs: springs,
      target: function (next, tunePair, instant) {
        for (var i = 0; i < 4; i++) {
          springs[i].tune(tunePair[0], tunePair[1]);
          springs[i].set(next[i] || 0, Boolean(instant));
        }
      },
      clear: function () {
        for (var i = 0; i < 4; i++) springs[i].stop();
        el.style.removeProperty("scale");
        el.style.removeProperty("translate");
        el.style.removeProperty("--lg-x");
        el.style.removeProperty("--lg-y");
        if (el.dataset) delete el.dataset.pressed;
      },
    };
    pressStates.set(el, st);
    return st;
  }

  function trackPress(ev) {
    if (!activePress) return;
    var el = activePress.el;
    var box = activePress.box;
    var feel = activePress.feel;
    var st = activePress.state;
    if (!box.width || !box.height) return;

    var rx = clamp(((ev.clientX - box.left) / box.width) * 100, 0, 100);
    var ry = clamp(((ev.clientY - box.top) / box.height) * 100, 0, 100);
    el.style.setProperty("--lg-x", rx.toFixed(1) + "%");
    el.style.setProperty("--lg-y", ry.toFixed(1) + "%");

    var maxDim = Math.max(box.width, box.height);
    var base = 1 + feel.grow / Math.max(maxDim, 32);
    var aspect = box.width / box.height;
    var dx = (ev.clientX - activePress.x) / aspect;
    var dy = ev.clientY - activePress.y;
    var len = Math.hypot(dx, dy);
    if (!len || !activePress.stretches) {
      st.target([base, base, 0, 0], feel.press);
      return;
    }
    var nx = dx / len;
    var ny = dy / len;
    var rubber = 1 - 1 / (1 + len / box.height / (5 * aspect));
    var stretch = 1 + (5 / Math.max(box.height, 28)) * rubber * Math.abs(Math.abs(nx) - Math.abs(ny));
    var horizontal = Math.abs(nx) > Math.abs(ny);
    // Keep translate subtle on positioned controls so layout/sheets never shift
    var pullPx = activePress.allowsTranslate ? 4.5 * rubber : 0;
    st.target([
      base * (horizontal ? stretch : 1 / stretch),
      base * (horizontal ? 1 / stretch : stretch),
      nx * pullPx,
      ny * pullPx,
    ], feel.press);
  }

  function onPointerMove(ev) {
    if (activePress && ev.pointerId === activePress.id) {
      trackPress(ev);
    }
  }

  function onPointerEnd(ev) {
    if (!activePress) return;
    if (ev && ev.pointerId !== undefined && ev.pointerId !== activePress.id) return;
    var cur = activePress;
    activePress = null;
    if (cur.el && cur.el.dataset) delete cur.el.dataset.pressed;
    global.removeEventListener("pointermove", onPointerMove);
    global.removeEventListener("pointerup", onPointerEnd);
    global.removeEventListener("pointercancel", onPointerEnd);
    cur.state.target([1, 1, 0, 0], cur.feel.release);
  }

  function onPointerDown(ev) {
    if (!isGlisseActive()) return;
    if (!ev.isPrimary || (ev.button !== undefined && ev.button !== 0)) return;
    var target = ev.target && ev.target.closest ? ev.target.closest(PRESS_SELECTOR) : null;
    if (!target) return;
    if (target.matches(":disabled, [aria-disabled='true']")) return;
    var box = target.getBoundingClientRect();
    if (!box.width || !box.height) return;

    if (activePress) onPointerEnd();
    var comp = global.getComputedStyle(target);
    var stretchProp = (comp.getPropertyValue("--lg-press-stretch") || "").trim();
    var hasOwnTranslate = comp.translate && comp.translate !== "none" && comp.translate !== "0px";
    var state = ensurePressSprings(target);
    activePress = {
      id: ev.pointerId,
      el: target,
      x: ev.clientX,
      y: ev.clientY,
      box: box,
      feel: ev.pointerType === "mouse" ? POINTER_FEEL : TOUCH_FEEL,
      stretches: stretchProp !== "none",
      allowsTranslate: !hasOwnTranslate && !target.classList.contains("sj-open"),
      state: state,
    };
    if (target.dataset) target.dataset.pressed = "";
    global.addEventListener("pointermove", onPointerMove, { passive: true });
    global.addEventListener("pointerup", onPointerEnd, { passive: true });
    global.addEventListener("pointercancel", onPointerEnd, { passive: true });
    trackPress(ev);
  }

  function bindPressListeners() {
    if (pressBound || !isRealBrowser()) return;
    pressBound = true;
    doc.addEventListener("pointerdown", onPointerDown, { passive: true });
    global.addEventListener("blur", function () { onPointerEnd(); });
  }

  /* -------------------------------------------------------------------------
     8. Live Surface Observation & Refraction Lifecycle
     ------------------------------------------------------------------------- */
  var REFRACT_SURFACES = [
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
    ".st-drop",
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
    ".set-jump.is-sheet",
  ].join(",");

  var RIM_SURFACES = [
    ".card",
    ".auth-card",
    ".set-main .set-block",
    ".hdr-drawer",
    ".notif-panel",
    ".modal-card",
    ".ovr-card",
    ".sup-bar",
    ".sd-card",
    ".dd-menu",
    ".sympick-pop",
    ".sym-panel",
    ".st-drop",
    ".dt-pop",
    ".cp-pop",
    ".cal-pop",
    ".notify-card",
    ".toast",
    ".tv-menu",
    ".tv-flyout",
    ".tv-kit",
    ".plan-card",
  ].join(",");

  var SELECTION_SURFACES = [
    ".nav button.nav-tab.on",
    ".set-jump button[data-jump].on",
  ].join(",");

  var resizeObs = null;
  var mutObs = null;
  var observedEls = new WeakSet();
  var pendingEls = new Set();
  var fitRaf = 0;

  function isNestedInGlass(el) {
    var p = el.parentElement;
    while (p && p !== doc.body && p !== doc.documentElement) {
      if (p.matches && p.matches(".card, .set-block, .modal-card, .ovr-card, .tv")) {
        if (el.matches && el.matches(".tv-menu, .tv-flyout, .tv-kit, .sym-panel, .dd-menu, .sympick-pop, .dt-pop, .cp-pop")) {
          return false;
        }
        return true;
      }
      p = p.parentElement;
    }
    return false;
  }

  function fitElement(el) {
    if (!el || !el.isConnected || !isGlisseActive()) return;
    if (!el.matches(SELECTION_SURFACES)) {
      var nested = isNestedInGlass(el);
      if (!nested && refractsBackdrop() && el.matches && el.matches(REFRACT_SURFACES)) {
        fitBackdropLens(el, GLASS_OPTS);
      } else {
        el.style.removeProperty("--lg-filter");
      }
      if (el.matches && el.matches(RIM_SURFACES)) {
        paintRim(el);
      }
      return;
    }
    fitSelection(el);
  }

  function flushPending() {
    fitRaf = 0;
    if (!isGlisseActive()) {
      pendingEls.clear();
      return;
    }
    var batch = Array.from(pendingEls);
    pendingEls.clear();
    // Budget per frame so page switches stay butter-smooth at 60fps
    var start = global.performance ? global.performance.now() : Date.now();
    for (var i = 0; i < batch.length; i++) {
      fitElement(batch[i]);
      var now = global.performance ? global.performance.now() : Date.now();
      if (now - start > 14 && i + 1 < batch.length) {
        for (var j = i + 1; j < batch.length; j++) pendingEls.add(batch[j]);
        fitRaf = typeof global.requestAnimationFrame === "function"
          ? global.requestAnimationFrame(flushPending)
          : global.setTimeout(flushPending, 16);
        break;
      }
    }
  }

  function queueFit(el) {
    if (!el || el.nodeType !== 1) return;
    pendingEls.add(el);
    if (!fitRaf) {
      if (typeof global.requestAnimationFrame === "function") {
        fitRaf = global.requestAnimationFrame(flushPending);
      } else {
        fitRaf = global.setTimeout(flushPending, 16);
      }
    }
  }

  function observeSurface(el) {
    if (!el || el.nodeType !== 1) return;
    if (resizeObs && !observedEls.has(el)) {
      observedEls.add(el);
      resizeObs.observe(el);
    }
    queueFit(el);
  }

  function scanTree(rootNode) {
    if (!rootNode || !rootNode.querySelectorAll || !isGlisseActive()) return;
    var combined = REFRACT_SURFACES + "," + RIM_SURFACES + "," + SELECTION_SURFACES;
    if (rootNode.nodeType === 1 && rootNode.matches && rootNode.matches(combined)) {
      observeSurface(rootNode);
    }
    var list = rootNode.querySelectorAll(combined);
    for (var i = 0; i < list.length; i++) {
      observeSurface(list[i]);
    }
  }

  function clearSelectionProps(el) {
    if (!el || !el.style) return;
    el.style.removeProperty("--lg-filter");
    el.style.removeProperty("--lg-rim");
    el.style.removeProperty("--lg-rim-bright");
    el.removeAttribute("data-glisse-sel");
  }

  function startEngine() {
    if (!isRealBrowser() || !doc.body) return;
    bindPressListeners();

    if (!resizeObs && typeof global.ResizeObserver !== "undefined") {
      resizeObs = new global.ResizeObserver(function (entries) {
        if (!isGlisseActive()) return;
        for (var i = 0; i < entries.length; i++) {
          queueFit(entries[i].target);
        }
      });
    }

    if (!mutObs && typeof global.MutationObserver !== "undefined") {
      mutObs = new global.MutationObserver(function (records) {
        if (!isGlisseActive()) return;
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          if (rec.type === "childList") {
            for (var j = 0; j < rec.addedNodes.length; j++) {
              var n = rec.addedNodes[j];
              if (n && n.nodeType === 1) scanTree(n);
            }
          } else if (rec.type === "attributes" && rec.target && rec.target.nodeType === 1) {
            var t = rec.target;
            if (rec.attributeName === "class") {
              if (t.matches && t.matches(".nav button.nav-tab, .set-jump button[data-jump]")) {
                if (t.classList.contains("on")) observeSurface(t);
                else clearSelectionProps(t);
              } else if (t.matches && t.matches(REFRACT_SURFACES + "," + RIM_SURFACES)) {
                observeSurface(t);
              }
            } else if (rec.attributeName === "hidden" && !t.hidden) {
              scanTree(t);
            }
          }
        }
      });
      mutObs.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "hidden"],
      });
    }

    scanTree(doc.body);
  }

  function stopEngine() {
    if (fitRaf) {
      if (typeof global.cancelAnimationFrame === "function") global.cancelAnimationFrame(fitRaf);
      else global.clearTimeout(fitRaf);
      fitRaf = 0;
    }
    pendingEls.clear();
    if (activePress) onPointerEnd();
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
      observedEls = new WeakSet();
    }
    if (mutObs) {
      mutObs.disconnect();
      mutObs = null;
    }
    if (!doc.body) return;
    var decorated = doc.querySelectorAll("[data-glisse-rim], [data-glisse-sel], [style*='--lg-filter']");
    for (var i = 0; i < decorated.length; i++) {
      var el = decorated[i];
      el.style.removeProperty("--lg-filter");
      el.style.removeProperty("--lg-rim");
      el.style.removeProperty("--lg-rim-bright");
      el.removeAttribute("data-glisse-rim");
      el.removeAttribute("data-glisse-sel");
    }
  }

  var lastTheme = "";
  var lastSkin = "";

  function sync() {
    if (!isRealBrowser()) return;
    var rootEl = doc.documentElement;
    if (!rootEl) return;
    if (!isGlisseActive()) {
      stopEngine();
      return;
    }
    if (!doc.body) {
      if (doc.readyState === "loading") {
        doc.addEventListener("DOMContentLoaded", function () { sync(); }, { once: true });
      }
      return;
    }
    var curTheme = rootEl.dataset.theme || "dark";
    var curSkin = rootEl.dataset.skin || "glass";
    var paletteChanged = curTheme !== lastTheme || curSkin !== lastSkin;
    lastTheme = curTheme;
    lastSkin = curSkin;

    startEngine();
    if (paletteChanged) {
      scanTree(doc.body);
    }
  }

  global.AurionGlisse = {
    version: "1.0.2",
    sync: sync,
    springing: springing,
    createSpring: createSpring,
    paintRim: paintRim,
    fitBackdropLens: fitBackdropLens,
    fitSelection: fitSelection,
  };

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", function () { sync(); }, { once: true });
  } else {
    sync();
  }
})(typeof window !== "undefined" ? window : this);
