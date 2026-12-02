/* ============================================================== bt-pdf ==
 *
 * A finished backtest, as one PDF, in all three languages.
 *
 * Why the pages are IMAGES
 * ------------------------
 * The report has to carry Persian, Arabic and English, and the first
 * two need contextual shaping and bidirectional layout - Arabic
 * letters change form depending on their neighbours, and a line that
 * mixes "۵٫۲٪" with "EURUSD M15" runs in two directions at once. A PDF
 * writer that lays out text itself would have to embed a font and
 * carry an OpenType shaper to do that correctly; written without one,
 * Persian comes out as disconnected letters in reverse order, which is
 * not a report, it is an insult.
 *
 * The browser already has a correct shaper and bidi engine, and canvas
 * fillText uses them. So each page is painted on a canvas and embedded
 * as a JPEG. The cost is that the text is not selectable; the benefit
 * is that what the trader sees on their screen is exactly what comes
 * out of the file, in every language, on every machine, with no font
 * to ship. For a report whose job is to be read and sent on, that is
 * the right side of the trade.
 *
 * The PDF container is written by hand here - a catalog, a pages tree,
 * and one DCTDecode image per page. That is a few hundred lines less
 * than any library would cost, and it is all this needs.
 */
(function () {
  "use strict";

  const LANGS = ["fa", "en", "ar"];
  const RTL = { fa: true, ar: true, en: false };

  /* A4 at 72dpi, in points. SCALE is the supersampling factor the
     canvas is painted at: 2x is the difference between type that is
     crisp on a laptop screen and type that looks like a screenshot. */
  const PW = 595, PH = 842, SCALE = 2;

  /* The palette. Deliberately NOT read from the live theme: a report
     is a document and should look the same whoever exports it, and a
     trader on the light theme should not get a white PDF with white
     text in it the day a variable is renamed. */
  const C = {
    bg: "#080b12",
    panel: "rgba(16, 22, 34, .82)",
    line: "rgba(255, 255, 255, .11)",
    ink: "#eef2f8",
    mute: "#98a3b8",
    accent: "#7c5cff",
    accent2: "#36d3c0",
    ok: "#2bd47d",
    bad: "#f4596c",
    warn: "#f2b544",
  };

  const esc = (v) => (v === null || v === undefined ? "" : String(v));

  /* ---- the language packs ---------------------------------------- */

  function look(pack, key) {
    let node = pack;
    for (const p of String(key).split(".")) {
      if (!node || typeof node !== "object" || !(p in node)) return null;
      node = node[p];
    }
    return typeof node === "string" ? node : null;
  }

  /** One translator per language, independent of the desk's current one. */
  function translator(pack, fallback) {
    return (key, vars) => {
      let text = look(pack, key);
      if (text === null) text = look(fallback, key);
      if (text === null) text = String(key).split(".").pop().replace(/_/g, " ");
      if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
      return text;
    };
  }

  async function packs() {
    const out = {};
    const en = (window.I18N && I18N.lang === "en" && I18N.pack) || null;
    for (const code of LANGS) {
      let p = null;
      /* The pack already in force is reused rather than refetched -
         it is the one case where the network can be skipped, and the
         export should work on a desk that has gone offline since it
         loaded. */
      if (window.I18N && I18N.lang === code && I18N.pack && Object.keys(I18N.pack).length) {
        p = I18N.pack;
      } else if (window.I18N && typeof I18N.fetchPack === "function") {
        try { p = await I18N.fetchPack(code); } catch (e) { p = null; }
      }
      out[code] = p || {};
    }
    return { packs: out, fallback: en || out.en || {} };
  }

  function logo() {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "icons/mark.png";
    });
  }

  /* ---- the canvas, and the house style --------------------------- */

  function page() {
    const cv = document.createElement("canvas");
    cv.width = Math.round(PW * SCALE);
    cv.height = Math.round(PH * SCALE);
    const g = cv.getContext("2d");
    g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    return { cv, g };
  }

  /**
   * The Aurion background.
   *
   * Asked for: some of the Aurion feel in the PDF, but never at the
   * cost of the text being readable. So every decorative layer here
   * is under 20% alpha and sits BEHIND panels that are themselves
   * 82% opaque - the glow is something you notice at the edges of the
   * page, not something a number has to be read through. A report
   * that looks impressive and cannot be read at a glance has failed
   * at the only job it has.
   */
  function paper(g) {
    g.fillStyle = C.bg;
    g.fillRect(0, 0, PW, PH);

    const glow = (x, y, r, col, a) => {
      const rad = g.createRadialGradient(x, y, 0, x, y, r);
      rad.addColorStop(0, col);
      rad.addColorStop(1, "rgba(0,0,0,0)");
      g.globalAlpha = a;
      g.fillStyle = rad;
      g.fillRect(0, 0, PW, PH);
      g.globalAlpha = 1;
    };
    glow(PW * 0.12, -40, 320, C.accent, 0.17);
    glow(PW * 0.95, PH * 0.18, 260, C.accent2, 0.1);
    glow(PW * 0.5, PH + 60, 300, C.accent, 0.08);

    // The faint grid the desk's own surfaces carry.
    g.globalAlpha = 0.035;
    g.strokeStyle = "#ffffff";
    g.lineWidth = 0.5;
    g.beginPath();
    for (let x = 0; x <= PW; x += 28) { g.moveTo(x + 0.25, 0); g.lineTo(x + 0.25, PH); }
    for (let y = 0; y <= PH; y += 28) { g.moveTo(0, y + 0.25); g.lineTo(PW, y + 0.25); }
    g.stroke();
    g.globalAlpha = 1;

    // One diagonal sheen, low enough to be a texture rather than a shape.
    const sheen = g.createLinearGradient(0, PH, PW, 0);
    sheen.addColorStop(0, "rgba(124,92,255,0)");
    sheen.addColorStop(0.5, "rgba(124,92,255,.055)");
    sheen.addColorStop(1, "rgba(54,211,192,0)");
    g.fillStyle = sheen;
    g.fillRect(0, 0, PW, PH);
  }

  function rounded(g, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    if (g.roundRect) g.roundRect(x, y, w, h, rr);
    else {
      g.moveTo(x + rr, y);
      g.arcTo(x + w, y, x + w, y + h, rr);
      g.arcTo(x + w, y + h, x, y + h, rr);
      g.arcTo(x, y + h, x, y, rr);
      g.arcTo(x, y, x + w, y, rr);
      g.closePath();
    }
  }

  /** A content card: opaque enough that nothing behind it reaches the text. */
  function card(g, x, y, w, h) {
    rounded(g, x, y, w, h, 12);
    g.fillStyle = C.panel;
    g.fill();
    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.stroke();
  }

  /**
   * One run of text.
   *
   * `rtl` sets the canvas direction, which is what makes the browser
   * shape Arabic script and order a mixed line correctly. Alignment
   * follows the language rather than the call site, so the same page
   * code lays out right-to-left without a single branch in it.
   */
  function text(g, s, x, y, o) {
    const opt = o || {};
    const size = opt.size || 10;
    const weight = opt.weight || 400;
    const fam = opt.mono
      ? "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
      : "'Vazirmatn', 'Noto Sans Arabic', 'Segoe UI', system-ui, sans-serif";
    g.font = `${weight} ${size}px ${fam}`;
    g.fillStyle = opt.col || C.ink;
    g.textBaseline = opt.baseline || "alphabetic";
    g.direction = opt.ltr ? "ltr" : (opt.rtl ? "rtl" : "ltr");
    g.textAlign = opt.align || (opt.rtl && !opt.ltr ? "right" : "left");
    g.fillText(esc(s), x, y);
    return g.measureText(esc(s)).width;
  }

  /** Wrapped paragraph text. Returns the y it finished on. */
  function para(g, s, x, y, w, o) {
    const opt = o || {};
    const size = opt.size || 9.5;
    const lh = opt.lh || size * 1.55;
    g.font = `${opt.weight || 400} ${size}px 'Vazirmatn', 'Noto Sans Arabic', 'Segoe UI', system-ui, sans-serif`;
    const words = esc(s).split(/\s+/).filter(Boolean);
    let line = "";
    let yy = y;
    for (const word of words) {
      const next = line ? line + " " + word : word;
      if (g.measureText(next).width > w && line) {
        text(g, line, x, yy, Object.assign({}, opt, { size }));
        line = word;
        yy += lh;
      } else line = next;
    }
    if (line) { text(g, line, x, yy, Object.assign({}, opt, { size })); yy += lh; }
    return yy;
  }

  /* ---- page furniture -------------------------------------------- */

  function header(g, st, title, sub) {
    const { rtl, mark } = st;
    const x = rtl ? PW - 36 : 36;
    if (mark) {
      const s = 26;
      const lx = rtl ? PW - 36 - s : 36;
      g.drawImage(mark, lx, 30, s, s);
    }
    const tx = rtl ? PW - 36 - 34 : 36 + 34;
    text(g, "AURION", tx, 44, { size: 15, weight: 700, rtl, ltr: true, align: rtl ? "right" : "left" });
    text(g, title, tx, 58, { size: 9, col: C.mute, rtl });
    if (sub) {
      text(g, sub, rtl ? 36 : PW - 36, 50, {
        size: 9, col: C.mute, rtl, mono: true, ltr: true, align: rtl ? "left" : "right",
      });
    }
    const rule = g.createLinearGradient(36, 0, PW - 36, 0);
    rule.addColorStop(0, C.accent);
    rule.addColorStop(1, "rgba(54,211,192,.25)");
    g.fillStyle = rule;
    g.fillRect(36, 70, PW - 72, 1.4);
    return 92;
  }

  function footer(g, st, n, total) {
    g.fillStyle = C.line;
    g.fillRect(36, PH - 46, PW - 72, 1);
    text(g, st.t("bt.pdf_footer"), st.rtl ? PW - 36 : 36, PH - 30,
      { size: 8, col: C.mute, rtl: st.rtl });
    text(g, `${n} / ${total}`, st.rtl ? 36 : PW - 36, PH - 30,
      { size: 8, col: C.mute, mono: true, ltr: true, align: st.rtl ? "left" : "right" });
  }

  /* ---- the charts ------------------------------------------------- */

  function candles(g, bars, x, y, w, h) {
    if (!Array.isArray(bars) || bars.length < 2) return;
    let lo = Infinity, hi = -Infinity;
    for (const b of bars) {
      if (Number.isFinite(b.l)) lo = Math.min(lo, b.l);
      if (Number.isFinite(b.h)) hi = Math.max(hi, b.h);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1e-12) return;
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;
    const cell = w / bars.length;
    const bw = Math.max(0.8, Math.min(6, cell * 0.68));
    const Y = (v) => y + h - ((v - lo) / (hi - lo)) * h;

    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    bars.forEach((b, i) => {
      const cx = x + (i + 0.5) * cell;
      const up = Number(b.c) >= Number(b.o);
      g.strokeStyle = up ? C.ok : C.bad;
      g.fillStyle = up ? C.ok : C.bad;
      g.lineWidth = 0.7;
      g.beginPath();
      g.moveTo(cx, Y(b.h));
      g.lineTo(cx, Y(b.l));
      g.stroke();
      const top = Y(Math.max(b.o, b.c));
      const bh = Math.max(0.7, Math.abs(Y(b.o) - Y(b.c)));
      g.fillRect(cx - bw / 2, top, bw, bh);
    });
    g.restore();
  }

  function curve(g, pts, x, y, w, h) {
    if (!Array.isArray(pts) || pts.length < 2) return;
    let lo = Math.min(...pts), hi = Math.max(...pts);
    if (hi - lo < 1e-9) { hi = lo + 1; lo -= 1; }
    const X = (i) => x + (i / (pts.length - 1)) * w;
    const Y = (v) => y + h - ((v - lo) / (hi - lo)) * h;

    // The fill under the line, which is the one place the report
    // borrows the desk's violet directly.
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, "rgba(124,92,255,.34)");
    grad.addColorStop(1, "rgba(124,92,255,0)");
    g.beginPath();
    g.moveTo(X(0), y + h);
    pts.forEach((v, i) => g.lineTo(X(i), Y(v)));
    g.lineTo(X(pts.length - 1), y + h);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    g.beginPath();
    pts.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.strokeStyle = pts[pts.length - 1] >= pts[0] ? C.ok : C.bad;
    g.lineWidth = 1.4;
    g.stroke();

    // The starting balance, so the line is read against something.
    g.setLineDash([3, 3]);
    g.strokeStyle = "rgba(255,255,255,.22)";
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(x, Y(pts[0]));
    g.lineTo(x + w, Y(pts[0]));
    g.stroke();
    g.setLineDash([]);
  }

  /* ---- the pages -------------------------------------------------- */

  function summaryPage(st, d) {
    const { g, rtl, t } = st;
    paper(g);
    let y = header(g, st, t("bt.pdf_title"), d.stamp);
    const L = 36, W = PW - 72;
    const sx = (indent) => (rtl ? PW - 36 - indent : 36 + indent);

    // What was run.
    card(g, L, y, W, 74);
    text(g, t("bt.pdf_run"), sx(14), y + 22, { size: 11, weight: 700, rtl });
    const facts = [
      [t("markets.symbol"), d.symbol],
      [t("markets.timeframe"), d.timeframe],
      [t("bt.strategy"), d.strategy],
      [t("bt.prov_window"), d.window],
    ];
    facts.forEach((f, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const cw = (W - 28) / 2;
      const base = 14 + col * cw;
      const yy = y + 44 + row * 17;
      text(g, f[0], sx(base), yy, { size: 8.5, col: C.mute, rtl });
      text(g, f[1], sx(base + 86), yy, { size: 9.5, mono: true, ltr: true, rtl, align: rtl ? "right" : "left" });
    });
    y += 86;

    // The numbers.
    const tiles = d.tiles;
    const tw = (W - 8 * 2) / 3;
    const th = 54;
    tiles.forEach((tile, i) => {
      const col = i % 3, row = Math.floor(i / 3);
      const tx = L + col * (tw + 8);
      const ty = y + row * (th + 8);
      card(g, tx, ty, tw, th);
      const ix = rtl ? tx + tw - 12 : tx + 12;
      text(g, tile.k, ix, ty + 20, { size: 8.5, col: C.mute, rtl });
      text(g, tile.v, ix, ty + 41, {
        size: 16, weight: 700, mono: true, ltr: true, rtl,
        align: rtl ? "right" : "left", col: tile.col || C.ink,
      });
    });
    y += Math.ceil(tiles.length / 3) * (th + 8) + 6;

    // The rulebook, when it was on.
    if (d.prop) {
      const p = d.prop;
      const h = 150;
      card(g, L, y, W, h);
      text(g, t("bt.prop_result"), sx(14), y + 22, { size: 11, weight: 700, rtl });
      text(g, p.verdict, sx(14), y + 41, {
        size: 10.5, weight: 700, rtl,
        col: p.state === "pass" ? C.ok : (p.state === "fail" ? C.bad : C.warn),
      });
      if (p.profile) {
        text(g, p.profile, rtl ? L + 14 : L + W - 14, y + 41,
          { size: 9, col: C.mute, mono: true, ltr: true, align: rtl ? "left" : "right" });
      }

      // The two gauges, drawn rather than listed: how close the
      // account came to the line is the whole question.
      let gy = y + 58;
      for (const gauge of p.gauges) {
        const bx = rtl ? L + 14 : L + 14;
        const bw2 = W - 28;
        text(g, gauge.label, sx(14), gy + 10, { size: 8.5, col: C.mute, rtl });
        text(g, gauge.value, rtl ? L + 14 : L + W - 14, gy + 10,
          { size: 9, mono: true, ltr: true, align: rtl ? "left" : "right" });
        g.fillStyle = "rgba(255,255,255,.1)";
        rounded(g, bx, gy + 16, bw2, 5, 3);
        g.fill();
        if (gauge.of > 0) {
          g.fillStyle = gauge.of >= 100 ? C.bad : (gauge.of >= 70 ? C.warn : C.ok);
          rounded(g, bx, gy + 16, Math.max(2, bw2 * Math.min(1, gauge.of / 100)), 5, 3);
          g.fill();
        }
        gy += 32;
      }
      if (p.why) {
        para(g, p.why, sx(14), gy + 10, W - 28, { size: 8.5, col: C.bad, rtl });
      }
      y += h + 8;
    }

    // The caveats.
    if (d.notes.length) {
      const h = 22 + d.notes.length * 26;
      card(g, L, y, W, h);
      let ny = y + 20;
      for (const n of d.notes) {
        ny = para(g, "• " + n, sx(14), ny, W - 28, { size: 8, col: C.mute, rtl }) + 6;
      }
    }
  }

  function chartPage(st, d) {
    const { g, rtl, t } = st;
    paper(g);
    let y = header(g, st, t("bt.pdf_charts"), d.stamp);
    const L = 36, W = PW - 72;

    const ch = 290;
    card(g, L, y, W, ch);
    text(g, t("bt.pdf_price", { symbol: d.symbol, tf: d.timeframe }),
      rtl ? PW - 50 : 50, y + 22, { size: 10.5, weight: 700, rtl });
    candles(g, d.bars, L + 14, y + 36, W - 28, ch - 52);
    if (!d.bars || d.bars.length < 2) {
      text(g, t("bt.pdf_nochart"), PW / 2, y + ch / 2, { size: 9, col: C.mute, align: "center", rtl });
    }
    y += ch + 10;

    const eh = 290;
    card(g, L, y, W, eh);
    text(g, t("bt.curve_title"), rtl ? PW - 50 : 50, y + 22, { size: 10.5, weight: 700, rtl });
    curve(g, d.curve, L + 14, y + 36, W - 28, eh - 62);
    // The two ends of the line, labelled, because a curve with no
    // numbers on it is a shape.
    if (d.curve.length > 1) {
      text(g, d.startTxt, rtl ? PW - 50 : 50, y + eh - 12,
        { size: 8.5, col: C.mute, mono: true, ltr: true, rtl, align: rtl ? "right" : "left" });
      text(g, d.finalTxt, rtl ? 50 : PW - 50, y + eh - 12,
        { size: 8.5, mono: true, ltr: true, align: rtl ? "left" : "right" });
    }
  }

  function tradePage(st, d, rows, from, pageNo, pages) {
    const { g, rtl, t } = st;
    paper(g);
    let y = header(g, st, t("bt.trades_title"), d.stamp);
    const L = 36, W = PW - 72;

    text(g, t("bt.pdf_trades_of", { a: String(from + 1), b: String(from + rows.length), n: String(d.tradeCount) }),
      rtl ? PW - 36 : 36, y + 2, { size: 8.5, col: C.mute, rtl });
    y += 16;

    /* Column widths as fractions, laid out from the reading edge so
       the table mirrors itself in Persian and Arabic without a second
       set of coordinates. */
    const cols = [0.17, 0.08, 0.08, 0.145, 0.145, 0.1, 0.12, 0.16];
    const heads = [t("bt.t_when"), t("bt.t_side"), t("bt.t_lots"), t("bt.t_entry"),
                   t("bt.t_exit"), t("bt.t_pips"), t("bt.t_pnl"), t("bt.t_why")];
    const at = (i) => {
      let acc = 0;
      for (let k = 0; k < i; k++) acc += cols[k] * W;
      return rtl ? PW - 36 - acc : 36 + acc;
    };

    card(g, L, y, W, PH - y - 60);
    y += 20;
    heads.forEach((h, i) => text(g, h, at(i) + (rtl ? -8 : 8), y, { size: 8, col: C.mute, rtl }));
    y += 6;
    g.fillStyle = C.line;
    g.fillRect(L + 8, y, W - 16, 1);
    y += 14;

    for (const r of rows) {
      // A banded row, so the eye can carry a value across eight columns.
      if (r.band) {
        g.fillStyle = "rgba(255,255,255,.028)";
        g.fillRect(L + 8, y - 9, W - 16, 15);
      }
      const cells = [
        { v: r.when, mono: true },
        { v: r.side, col: r.buy ? C.ok : C.bad, weight: 700 },
        { v: r.lots, mono: true },
        { v: r.entry, mono: true },
        { v: r.exit, mono: true },
        { v: r.pips, mono: true, col: r.win ? C.ok : C.bad },
        { v: r.pnl, mono: true, col: r.win ? C.ok : C.bad, weight: 700 },
        { v: r.why, col: C.mute },
      ];
      cells.forEach((c, i) => text(g, c.v, at(i) + (rtl ? -8 : 8), y, {
        size: 7.8, mono: c.mono, ltr: c.mono, col: c.col, weight: c.weight,
        rtl, align: rtl ? "right" : "left",
      }));
      y += 15;
    }
  }

  /* ---- the PDF container ------------------------------------------ */

  function jpegBytes(canvas) {
    const url = canvas.toDataURL("image/jpeg", 0.93);
    const b64 = url.slice(url.indexOf(",") + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /**
   * Wrap a list of JPEGs as one PDF, one page each.
   *
   * Written by hand because this is all the PDF a page of images
   * needs: a catalog, a pages tree, and per page a page object, a
   * tiny content stream that stretches the image over the media box,
   * and the image itself as a DCTDecode XObject. The JPEG bytes are
   * stored verbatim - no re-encoding, so the file is exactly as big
   * as the pictures in it.
   */
  function pdf(images) {
    const chunks = [];
    let length = 0;
    const put = (data) => {
      const bytes = typeof data === "string"
        ? Uint8Array.from(data, (ch) => ch.charCodeAt(0) & 0xff)
        : data;
      chunks.push(bytes);
      length += bytes.length;
      return length;
    };

    const objects = [];
    const obj = (body, stream) => {
      const id = objects.length + 1;
      objects.push({ id, body, stream });
      return id;
    };

    const pageIds = [];
    const bodies = [];
    for (const img of images) {
      const imgId = obj(
        `<</Type/XObject/Subtype/Image/Width ${img.w}/Height ${img.h}` +
        `/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${img.bytes.length}>>`,
        img.bytes);
      const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q\n`;
      const contentId = obj(`<</Length ${content.length}>>`, content);
      const pageId = obj("");                      // filled in once the tree id is known
      pageIds.push(pageId);
      bodies.push({ pageId, imgId, contentId });
    }
    const treeId = obj("");
    const catalogId = obj("");

    for (const b of bodies) {
      objects[b.pageId - 1].body =
        `<</Type/Page/Parent ${treeId} 0 R/MediaBox[0 0 ${PW} ${PH}]` +
        `/Resources<</XObject<</Im0 ${b.imgId} 0 R>>>>/Contents ${b.contentId} 0 R>>`;
    }
    objects[treeId - 1].body =
      `<</Type/Pages/Count ${pageIds.length}/Kids[${pageIds.map((i) => i + " 0 R").join(" ")}]>>`;
    objects[catalogId - 1].body = `<</Type/Catalog/Pages ${treeId} 0 R>>`;

    put("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    const offsets = [];
    for (const o of objects) {
      offsets[o.id] = length;
      put(`${o.id} 0 obj\n${o.body}\n`);
      if (o.stream !== undefined && o.stream !== null) {
        put("stream\n");
        put(o.stream);
        put("\nendstream\n");
      }
      put("endobj\n");
    }
    const xref = length;
    let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      table += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
    }
    put(table);
    put(`trailer\n<</Size ${objects.length + 1}/Root ${catalogId} 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

    const all = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return new Blob([all], { type: "application/pdf" });
  }

  /* ---- assembling one language ------------------------------------ */

  function build(st, d) {
    const out = [];
    const per = 40;
    /* Counted up front so every page can say "3 / 7". A footer that
       numbers pages without a total is the one thing that makes a
       printed report impossible to check for missing sheets. */
    const total = 2 + Math.ceil(d.rows.length / per);
    const shot = () => {
      const { cv, g } = page();
      out.push(cv);
      st.g = g;
      return g;
    };

    shot();
    summaryPage(st, d);
    footer(st.g, st, 1, total);

    shot();
    chartPage(st, d);
    footer(st.g, st, 2, total);

    let n = 3;
    for (let i = 0; i < d.rows.length; i += per) {
      shot();
      tradePage(st, d, d.rows.slice(i, i + per), i, n, total);
      n++;
    }
    return out;
  }

  /* ---- the public call -------------------------------------------- */

  async function exportPdf(bt, helpers) {
    const h = helpers || {};
    const { packs: all, fallback } = await packs();
    const mark = await logo();

    /* The desk's own language goes FIRST. All three are in the file
       because a prop firm, a partner or a funded-account reviewer may
       read any of them and a report that has to be regenerated per
       reader is a report that gets sent in the wrong one - but the
       person pressing the button is reading their own. */
    const order = [I18N && I18N.lang, ...LANGS].filter((v, i, a) => v && a.indexOf(v) === i && LANGS.includes(v));

    const canvases = [];
    for (const code of order) {
      const t = translator(all[code] || {}, fallback);
      const st = { t, rtl: Boolean(RTL[code]), mark, lang: code, g: null };
      canvases.push(...build(st, h.data(t, code)));
    }

    const images = canvases.map((cv) => ({ w: cv.width, h: cv.height, bytes: jpegBytes(cv) }));
    return pdf(images);
  }

  window.AurionBtPdf = {
    export: exportPdf,
    /* Exposed for the tests: the container and the page painters are
       the two things worth checking without a browser. */
    _pdf: pdf,
    _translator: translator,
    LANGS,
  };
}());
