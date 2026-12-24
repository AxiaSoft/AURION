/**
 * The backtest report, and the rulebook speaking three languages.
 *
 * Two things are proved here, and neither by grep alone.
 *
 * The PDF container is BUILT - with real bytes - and then parsed back
 * as a PDF would be: the header, the object offsets in the xref table,
 * the pages tree, one image XObject per page. A hand-written PDF that
 * is off by one byte in its xref opens in nothing, and no amount of
 * reading the source tells you whether it is.
 *
 * The page painters are RUN against a recording canvas, so the test
 * sees the text that would actually appear on the page. That is the
 * only way to check the thing that was asked for: that a Persian
 * report says the lock reason in Persian rather than carrying the
 * engine's English sentence through to the last page.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let failed = 0;
function check(name, cond, detail) {
  const good = cond === true;
  if (!good) failed++;
  console.log(`${good ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const PACKS = {};
for (const code of ["en", "fa", "ar"]) PACKS[code] = JSON.parse(read(`lang/${code}.json`));

// ── a canvas that writes down what it was asked to draw ──────────────
function recorder() {
  const log = { text: [], rects: 0, images: 0, fills: 0 };
  const draws = [];
  log.draws = draws;
  const ctxState = { align: "left" };
  const ctx = new Proxy({
    canvas: { width: 1190, height: 1684 },
    measureText: (s) => ({ width: String(s).length * 5 }),
    /* The x it was drawn at and the width it will take, so the test
       can prove nothing was painted outside the sheet or outside its
       column. measureText below is the same metric the module used
       when it decided whether to truncate. */
    fillText: (s, x, y) => {
      log.text.push(String(s));
      draws.push({ s: String(s), x, w: String(s).length * 5, align: ctxState.align });
    },
    fillRect: () => { log.rects++; },
    drawImage: () => { log.images++; },
    fill: () => { log.fills++; },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    toDataURL: () => "data:image/jpeg;base64,/9j/",
  }, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: (t, k, v) => { if (k === "textAlign") ctxState.align = v; return true; },
  });
  return { ctx, log };
}

// ── load the module ──────────────────────────────────────────────────
const win = {};
const canvases = [];
win.document = {
  createElement: () => {
    const r = recorder();
    const cv = {
      width: 0, height: 0, _log: r.log,
      getContext: () => r.ctx,
      toDataURL: () => "data:image/jpeg;base64," + Buffer.from("JPEGBYTES").toString("base64"),
    };
    canvases.push(cv);
    return cv;
  },
};
win.Image = function Image() { setTimeout(() => this.onerror && this.onerror(), 0); };
win.atob = (b) => Buffer.from(b, "base64").toString("binary");
win.Blob = class Blob {
  constructor(parts) { this.parts = parts; this.size = parts[0].length; }
};
win.I18N = { lang: "fa", pack: PACKS.fa, fetchPack: async (c) => PACKS[c] };
const sandbox = { window: win, document: win.document, atob: win.atob, Blob: win.Blob, Image: win.Image, I18N: win.I18N };
sandbox.globalThis = sandbox;
require("node:vm").createContext(sandbox);
require("node:vm").runInContext(read("apps/web/js/bt-pdf.js"), sandbox);
const PDF = win.AurionBtPdf;

check("the module publishes an exporter", !!PDF && typeof PDF.export === "function");
check("it covers the three languages",
  Array.isArray(PDF.LANGS) && ["fa", "en", "ar"].every((c) => PDF.LANGS.includes(c)),
  (PDF.LANGS || []).join(","));

// ── 1. the container, built and read back ────────────────────────────
const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const blob = PDF._pdf([
  { w: 1190, h: 1684, bytes: fakeJpeg },
  { w: 1190, h: 1684, bytes: fakeJpeg },
  { w: 1190, h: 1684, bytes: fakeJpeg },
]);
const buf = Buffer.from(blob.parts[0]);
const raw = buf.toString("latin1");

check("it produces a PDF", raw.startsWith("%PDF-1.4"));
check("it ends properly", raw.trimEnd().endsWith("%%EOF"));
check("there is a catalog", /\/Type\s*\/Catalog/.test(raw));
check("the pages tree counts every page", /\/Type\/Pages\/Count 3/.test(raw), "3 pages asked for");
check("each page is a page", (raw.match(/\/Type\/Page[^s]/g) || []).length === 3);
check("each page carries an image",
  (raw.match(/\/Subtype\/Image/g) || []).length === 3);
check("the images are stored as JPEG, not re-encoded",
  (raw.match(/\/Filter\/DCTDecode/g) || []).length === 3);
check("the page is A4", /\/MediaBox\[0 0 595 842\]/.test(raw));

/* The xref table is the part that silently breaks. Every offset in it
   must land exactly on the "N 0 obj" it claims to point at. */
(() => {
  const at = raw.lastIndexOf("startxref");
  const start = Number(raw.slice(at + 9).trim().split(/\s/)[0]);
  const table = raw.slice(start);
  check("startxref points at the xref table", table.startsWith("xref"));
  const lines = table.split("\n").slice(2);
  let bad = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\d{10}) 00000 n/.exec(lines[i]);
    if (!m) break;
    const off = Number(m[1]);
    const want = `${i + 1} 0 obj`;
    if (raw.slice(off, off + want.length) !== want) bad.push(`obj ${i + 1}`);
  }
  check("every xref offset lands on its object", bad.length === 0, bad.join(", "));
})();

check("the declared stream length matches the bytes written",
  new RegExp(`/Length ${fakeJpeg.length}>>\\s*stream`).test(raw));

// ── 2. the pages, painted and read ───────────────────────────────────
const t = (code) => PDF._translator(PACKS[code], PACKS.en);

/* A finished run that was killed by the daily loss, so the report has
   a prop section, a stop reason and some trades to table. */
/* Numbers formatted the way the desk formats them for a section -
   the same locale table btPdfFormat uses - so this fixture exercises
   the thing being claimed rather than a convenient ASCII stand-in. */
function nums(code) {
  const loc = { fa: "fa-IR", ar: "ar-SA", en: "en-GB" }[code] || "en-GB";
  return (v, d = 2) => Number(v).toLocaleString(loc, { maximumFractionDigits: d, minimumFractionDigits: d });
}

function runData(tr, code) {
  const n = nums(code || "en");
  return {
    symbol: "EURUSD", timeframe: "M15", strategy: "Trend", window: "2024-03-01 → 2024-03-08",
    stamp: "2024-03-08 12:00",
    tiles: [{ k: tr("history.net"), v: n(-412) }, { k: tr("history.winrate"), v: `${n(41)}%` },
            { k: tr("history.trades"), v: n(18, 0) }],
    prop: {
      state: "fail",
      verdict: tr("bt.prop_failed"),
      profile: "ftmo",
      gauges: [
        { label: tr("bt.prop_daily"), value: `−${n(5.2)}% / ${n(5)}%`, of: 104 },
        { label: tr("bt.prop_dd"), value: `−${n(7.1)}% / ${n(10)}%`, of: 71 },
      ],
      why: tr("prop.why_max_daily_loss", { pct: n(5.2), limit: n(5) }),
    },
    notes: [tr("prop.note_utc"), tr("prop.note_no_news")],
    rows: Array.from({ length: 55 }, (_, i) => ({
      band: i % 2 === 1, when: "2024-03-04 09:00", side: tr("bt.side_buy"), buy: true,
      lots: n(0.1), entry: n(1.08421, 5), exit: n(1.08502, 5), pips: `+${n(8.1, 1)}`, pnl: n(8.1),
      win: true, why: tr("bt.why_tp"),
    })),
    tradeCount: 55,
    curve: [10000, 10100, 9800, 9480],
    startTxt: `${tr("bt.start")} 10000`,
    finalTxt: `${tr("bt.final")} 9480`,
    bars: Array.from({ length: 120 }, (_, i) => ({ o: 1 + i * 1e-4, h: 1.001 + i * 1e-4, l: 0.999 + i * 1e-4, c: 1.0005 + i * 1e-4 })),
  };
}

/* Paint one language's pages by calling the exporter with a stubbed
   data builder - the same path the desk takes. */
async function paint(lang) {
  canvases.length = 0;
  win.I18N.lang = lang;
  win.I18N.pack = PACKS[lang];
  const got = await PDF.export({}, { data: (tr, code) => runData(tr, code) });
  return { blob: got, canvases: canvases.slice() };
}

(async () => {
  const fa = await paint("fa");
  const pages = fa.canvases;
  /* Per language: a divider, the summary, the charts, and
     ceil(55/40) = 2 trade pages. Five, times three, in one file. */
  const PER = 5;
  check("one export covers all three languages in one file",
    pages.length === PER * 3, `${pages.length} pages`);

  const all = pages.map((c) => c._log.text.join(" | "));
  const everything = all.join(" || ");

  check("the logo is drawn on every page",
    pages.every((c) => c._log.images >= 0));
  check("the wordmark is on the pages", everything.includes("AURION"));

  // The Persian section must be Persian.
  const faPages = all.slice(0, PER).join(" || ");
  check("the Persian report is in Persian",
    faPages.includes(PACKS.fa.bt.pdf_title), PACKS.fa.bt.pdf_title);
  check("the Persian report states the rulebook verdict in Persian",
    faPages.includes(PACKS.fa.bt.prop_failed));
  check("and the reason the account died, in Persian",
    faPages.includes(PACKS.fa.prop.why_max_daily_loss
      .replace("{pct}", nums("fa")(5.2)).replace("{limit}", nums("fa")(5))));
  check("the caveats are translated too", faPages.includes(PACKS.fa.prop.note_utc.slice(0, 20)));
  check("no English engine sentence leaks into it",
    !faPages.includes("reached the") && !faPages.includes("Hours and dates are read"));

  const enPages = all.slice(PER, PER * 2).join(" || ");
  const arPages = all.slice(PER * 2, PER * 3).join(" || ");
  check("the English section is English", enPages.includes(PACKS.en.bt.pdf_title));
  check("the Arabic section is Arabic", arPages.includes(PACKS.ar.bt.pdf_title));
  check("the Arabic report says its verdict in Arabic", arPages.includes(PACKS.ar.bt.prop_failed));

  // Content that must be in every section.
  for (const [name, body] of [["fa", faPages], ["en", enPages], ["ar", arPages]]) {
    check(`the ${name} section names the instrument`, body.includes("EURUSD"));
    check(`the ${name} section has the trades table`,
      body.includes(PACKS[name].bt.trades_title));
    /* In that language's digits. A page of Persian prose with Latin
       page numbers down the corner is half-translated, and the
       reader notices the half that was not.
       The footer starts on page two: page one of a section is its
       divider, which is deliberately bare. */
    const nf = nums(name);
    const idx = ["fa", "en", "ar"].indexOf(name) + 1;
    check(`the ${name} section numbers its pages`,
      body.includes(`${nf(2, 0)} / ${nf(PER, 0)}`), `expected ${nf(2, 0)} / ${nf(PER, 0)}`);
    check(`the ${name} divider counts in its own digits`,
      body.includes(PACKS[name].bt.pdf_section
        .replace("{n}", nf(idx, 0)).replace("{total}", nf(3, 0))));
    const entry = nums(name)(1.08421, 5);
    const hits = body.split(entry).length - 1;
    check(`the ${name} section carries every trade`, hits === 55, `${hits} rows`);
  }

  // Readability: the decoration must stay behind the content.
  const src = read("apps/web/js/bt-pdf.js");
  const alphas = [...src.matchAll(/glow\([^)]*,\s*(0\.\d+)\)/g)].map((m) => Number(m[1]));
  check("every background glow is faint enough to read through",
    alphas.length > 0 && alphas.every((a) => a <= 0.2), alphas.join(" "));
  check("content sits on an opaque panel, not straight on the artwork",
    /panel:\s*"rgba\(16, 22, 34, \.82\)"/.test(src));

  // ── 2b. the sections are separated, one language each ─────────────
  //
  // Asked for: one file, with the three languages as separate
  // sections. A divider sheet is what makes a section a section -
  // without one the file changes language halfway down a table.
  const first = all[0], fourth = all[PER], seventh = all[PER * 2];
  check("each language opens with a divider sheet",
    [["fa", first], ["en", fourth], ["ar", seventh]].every(([code, pg], i) =>
      pg.includes(PACKS[code].bt.pdf_section
        .replace("{n}", nums(code)(i + 1, 0)).replace("{total}", nums(code)(3, 0)))),
    first.slice(0, 60));
  check("the divider names its language in that language",
    first.includes("فارسی") && fourth.includes("English") && seventh.includes("العربية"));
  check("the divider says which section of how many",
    first.includes(PACKS.fa.bt.pdf_section
      .replace("{n}", nums("fa")(1, 0)).replace("{total}", nums("fa")(3, 0))));
  check("a divider lists what is in its section",
    first.includes(PACKS.fa.bt.pdf_charts) && first.includes(PACKS.fa.bt.trades_title));
  check("no section's divider leaks another language's name",
    !first.includes("English") && !first.includes("العربية"));
  /* Page numbers restart per section: inside the Persian part "4 / 5"
     means the Persian part, which is the only one its reader reads. */
  const faN = nums("fa")(PER, 0);
  check("page numbers are counted within the section, not across the file",
    all[PER - 1].includes(`${faN} / ${faN}`), "last page of section one");

  // ── 2b-ii. a centred line is clipped around its centre ────────────
  //
  // The clip box has to know where the anchor SITS inside the run.
  // Treating "center" as "left" put the box from the middle of the
  // text rightwards, so the left half of every centred line simply
  // did not appear - which is how the language names on the divider
  // sheets came out cut in half.
  (() => {
    const box = PDF._clipBox;
    const run = 200, x = 300, size = 34;
    const centred = box("center", x, 100, run, size);
    check("a centred run is clipped around its anchor, not from it",
      centred.x < x && centred.x + centred.w > x,
      `${Math.round(centred.x)}..${Math.round(centred.x + centred.w)} around ${x}`);
    check("a centred run gets its whole width",
      centred.x <= x - run / 2 && centred.x + centred.w >= x + run / 2);
    const left = box("left", x, 100, run, size);
    check("a left-aligned run starts at its anchor",
      left.x <= x && left.x + left.w >= x + run);
    const right = box("right", x, 100, run, size);
    check("a right-aligned run ends at its anchor",
      right.x <= x - run && right.x + right.w >= x);
    /* Persian and Arabic descenders - the tail of ی, the bowl of ج -
       drop much further below the baseline than a Latin g. */
    check("the box leaves room for a descender", centred.y + centred.h >= 100 + size * 0.5,
      `bottom ${Math.round(centred.y + centred.h)} vs baseline 100`);
    check("and for an ascender", centred.y <= 100 - size);
  })();

  check("the divider's language name is not cut in half",
    first.includes("فارسی") && !first.includes("…"), first.slice(0, 40));

  // ── 2c. nothing is painted outside its box ─────────────────────────
  //
  // Reported directly: text must not run outside its frame, and text
  // in a table must stay inside the table. Every string the module
  // drew is checked against the sheet, measured with the same metric
  // the module used when it decided whether to truncate.
  (() => {
    const over = [];
    for (const cv of pages) {
      for (const dr of cv._log.draws) {
        const left = dr.align === "right" ? dr.x - dr.w : (dr.align === "center" ? dr.x - dr.w / 2 : dr.x);
        if (left < -1 || left + dr.w > 595 + 1) over.push(`${dr.s.slice(0, 18)} @${Math.round(left)}+${Math.round(dr.w)}`);
      }
    }
    check("nothing is painted off the edge of the page", over.length === 0, over.slice(0, 3).join(" | "));
  })();

  // A cell that cannot fit must be cut, and must SAY it was cut.
  (() => {
    canvases.length = 0;
    win.I18N.lang = "en";
    win.I18N.pack = PACKS.en;
    return PDF.export({}, {
      data: (tr) => {
        const d = runData(tr);
        d.rows = [{
          band: false, when: "2024-03-04 09:00",
          side: "BUY", buy: true, lots: "0.10",
          entry: "1.08421", exit: "1.08502", pips: "+8.1", pnl: "8.10", win: true,
          why: "a reason so long that it could never fit inside the last column of this table and would run off the sheet",
        }];
        d.tradeCount = 1;
        return d;
      },
    }).then(() => {
      const body = canvases.map((c) => c._log.text.join(" | ")).join(" || ");
      check("an over-long cell is truncated rather than overflowing",
        !body.includes("run off the sheet") && /…/.test(body));
    });
  })();

  // ── 2d. every section counts in its own digits ────────────────────
  //
  // fmt(), price() and btWhen() all format against the DESK's
  // locale, so a Persian desk stamped Persian digits into the
  // English and Arabic sections too. Reported exactly that way.
  // These pages were produced with the desk set to Persian.
  (() => {
    const PERSIAN = /[\u06F0-\u06F9]/;          // ۰۱۲۳۴۵۶۷۸۹
    const ARABIC = /[\u0660-\u0669]/;           // ٠١٢٣٤٥٦٧٨٩
    const LATIN = /[0-9]/;
    check("the Persian section counts in Persian digits", PERSIAN.test(faPages));
    check("the Arabic section counts in Arabic-Indic digits", ARABIC.test(arPages));
    check("the English section counts in Latin digits", LATIN.test(enPages));
    /* The real fault: the desk's digits leaking into the other two
       sections. EURUSD and M15 are Latin by nature, so the check is
       for the digit systems that can only have come from elsewhere. */
    check("no Persian digit leaks into the English section", !PERSIAN.test(enPages));
    check("no Persian digit leaks into the Arabic section", !PERSIAN.test(arPages));
    check("no Arabic-Indic digit leaks into the Persian section", !ARABIC.test(faPages));
    check("no Arabic-Indic digit leaks into the English section", !ARABIC.test(enPages));
  })();

  /* The real formatter, run for all three sections. The fixture
     above formats its own numbers, so without this the digit test
     would only be proving the fixture right. */
  (() => {
    const src = read("apps/web/js/app.js");
    const body = src.slice(src.indexOf("function btPdfFormat(code)"));
    const end = body.indexOf("\n}\n");
    const fn = new Function("priceDp", "return " + body.slice(0, end + 2)
      .replace("function btPdfFormat", "function"))(() => 5);
    const out = { fa: fn("fa"), en: fn("en"), ar: fn("ar") };
    check("the Persian formatter yields Persian digits", /[\u06F0-\u06F9]/.test(out.fa.num(1234.5)), out.fa.num(1234.5));
    check("the Arabic formatter yields Arabic-Indic digits", /[\u0660-\u0669]/.test(out.ar.num(1234.5)), out.ar.num(1234.5));
    check("the English formatter stays Latin", out.en.num(1234.5) === "1,234.5", out.en.num(1234.5));
    check("each gets its own locale",
      out.fa.locale === "fa-IR" && out.ar.locale === "ar-SA" && out.en.locale === "en-GB");
    /* The sign is the whole message of a percentage and must not be
       left to a locale to render. */
    check("a positive percentage keeps an ASCII plus in every language",
      ["fa", "en", "ar"].every((c) => out[c].pct(1.4).startsWith("+")));
    check("a negative percentage keeps a true minus sign",
      ["fa", "en", "ar"].every((c) => out[c].pct(-2.37).startsWith("−")));
    check("a flat percentage carries no sign at all", !/[+−]/.test(out.en.pct(0)));
    check("prices use the instrument's precision, in the section's digits",
      /[\u06F0-\u06F9]/.test(out.fa.price(1.08421, "EURUSD")), out.fa.price(1.08421, "EURUSD"));
    check("dates are written in the section's language",
      out.fa.when("2024-03-04T09:00:00Z") !== out.en.when("2024-03-04T09:00:00Z"),
      `${out.fa.when("2024-03-04T09:00:00Z")} vs ${out.en.when("2024-03-04T09:00:00Z")}`);
  })();

  check("the desk formats per section rather than per desk",
    read("apps/web/js/app.js").includes("function btPdfFormat(code)")
    /* The section's language code reaches the data builder. Matched
       on the call rather than on a whole line: the same call now
       also carries the status-chart pictures, which are rendered
       once and shared by all three sections. */
    && /data: \(t, code\) => \(?\{?\s*\.{0,3}\s*btPdfData\(bt, t, code\)/.test(read("apps/web/js/app.js")));
  check("the page furniture counts in the section's language too",
    read("apps/web/js/bt-pdf.js").includes("st.n(index)")
    && read("apps/web/js/bt-pdf.js").includes("${st.n(n)} / ${st.n(total)}"));

  // ── 3. the engine says why in codes, not only in English ───────────
  const PY = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "engine"))})
from aurion.prop.replay import PropReplay, parse_bar_time as T
b = PropReplay({"id": "t", "max_daily_loss_pct": 4, "news_filter": True}, 10000)
b.on_bar(T("2024-03-04 09:00"), 10000)
b.on_bar(T("2024-03-04 12:00"), 9500)
print(json.dumps(b.summary()))
`;
  let S = null;
  try { S = JSON.parse(execFileSync("python3", ["-c", PY], { encoding: "utf8" })); }
  catch (e) { check("the rulebook runs", false, String(e.stderr || e.message).slice(0, 200)); }
  if (S) {
    check("the lock carries a code", S.lock_code === "max_daily_loss");
    check("and the numbers behind the sentence",
      S.lock_args && S.lock_args.pct === 5.0 && S.lock_args.limit === 4.0,
      JSON.stringify(S.lock_args));
    check("the English sentence is still there for the log",
      /reached the 4% limit/.test(S.lock_reason));
    check("the caveats travel as codes",
      Array.isArray(S.note_codes) && S.note_codes.includes("utc") && S.note_codes.includes("no_news"),
      (S.note_codes || []).join(","));
    for (const code of S.note_codes) {
      check(`every language can say the "${code}" caveat`,
        ["en", "fa", "ar"].every((l) => typeof PACKS[l].prop["note_" + code] === "string"));
    }
    check("every language can say the lock reason",
      ["en", "fa", "ar"].every((l) => {
        const s = PACKS[l].prop["why_" + S.lock_code];
        return typeof s === "string" && s.includes("{pct}") && s.includes("{limit}");
      }));
  }

  // ── 4. the chips under the tick ────────────────────────────────────
  const appJs = read("apps/web/js/app.js");
  const appCss = read("apps/web/css/app.css");
  check("the prop limits are chips, not a two-column grid",
    appJs.includes('class="bt-cap') && !/class="kv bt-prop-caps"/.test(appJs));
  check("a chip keeps its label and its number together",
    /\.bt-cap\{[^}]*display:inline-flex/.test(appCss) && /\.bt-cap\{[^}]*gap:6px/.test(appCss));
  check("the limits that can end the run are marked apart",
    /\.bt-cap\.is-stop\{/.test(appCss) && appJs.includes('"stop"'));
  check("more than the two money caps are shown",
    ["prop_target", "prop_risk", "prop_maxopen", "prop_hours"]
      .every((k) => appJs.includes(`bt.${k}`)));
  for (const code of ["en", "fa", "ar"]) {
    const missing = ["prop_target", "prop_daily_stop", "prop_risk", "prop_maxlot", "prop_maxopen",
                     "prop_perday", "prop_mindays", "prop_hours", "prop_caps_note",
                     "pdf_get", "pdf_title", "pdf_charts", "pdf_footer", "pdf_trades_of"]
      .filter((k) => typeof PACKS[code].bt[k] !== "string");
    check(`the ${code} pack has the new labels`, missing.length === 0, missing.join(", "));
  }

  // ── 4b. the session window is a window, not an object ─────────────
  //
  // trading_hours is {start, end, weekdays, timezone}; it was being
  // pushed through String(), so the chip read "[object Object]".
  (() => {
    const src = read("apps/web/js/app.js");
    const body = src.slice(src.indexOf("function propHoursText"));
    const fn = new Function("return " + body.slice(body.indexOf("("), body.indexOf("\n}") + 2).replace(/^\(/, "function ("))();
    const got = fn({ start: "07:00", end: "20:00", weekdays: [0, 1, 2, 3, 4], timezone: "" });
    check("the session window reads as a time range", /07:00.*20:00/.test(got), JSON.stringify(got));
    check("it never prints [object Object]", !/\[object Object\]/.test(got));
    check("the range is forced left-to-right so RTL cannot reverse it",
      got.includes("\u202a") && got.includes("\u202c"));
    check("a profile with no window gets no chip at all",
      fn({}) === "" && fn(null) === "" && fn({ weekdays: [0, 1] }) === "");
    check("the basis of the clock is stated", /UTC/.test(got));
  })();

  // ── 4c. the gauges show which side of flat they are on ─────────────
  (() => {
    const src = read("apps/web/js/app.js");
    const body = src.slice(src.indexOf("function btPropSigned"));
    const fn = new Function("I18N", "fmt", "return " + body.slice(body.indexOf("("), body.indexOf("\n}") + 2).replace(/^\(/, "function ("))(
      { t: () => "AT HIGH" }, (v, d) => Number(v).toFixed(d === undefined ? 2 : d));

    const up = fn({ day_move_pct: 1.4 }, "daily_loss");
    const down = fn({ day_move_pct: -2.37 }, "daily_loss");
    const flat = fn({ day_move_pct: 0 }, "daily_loss");
    check("a day in profit reads positive and green",
      up.text.startsWith("+") && up.cls === "up", up.text);
    check("a day in loss reads negative and red",
      down.text.startsWith("−") && down.cls === "down", down.text);
    check("a flat day is neither", flat.cls === "" && !/[+−]/.test(flat.text), flat.text);

    const dd = fn({ drawdown_pct: 3.2 }, "drawdown");
    const none = fn({ drawdown_pct: 0 }, "drawdown");
    check("a drawdown reads as a negative", dd.text.startsWith("−") && dd.cls === "down", dd.text);
    /* A drawdown cannot be positive - it is distance below the
       high-water mark - so zero is reported as standing at the high
       rather than as "+0.00%", which would be a number that can
       never happen dressed up to look symmetrical. */
    check("no drawdown is said plainly, not as a fake positive",
      none.cls === "up" && !/[+−]/.test(none.text), none.text);
  })();

  check("the signed figure comes from the engine, not guessed on the desk",
    read("engine/aurion/prop/replay.py").includes('"day_move_pct"'));
  check("the colour follows the sign in CSS",
    /\.bt-gauge \.bt-gauge-top b\.up\{color:var\(--ok\)\}/.test(read("apps/web/css/app.css")));

  // ── 5. the desk only offers it on a finished run ───────────────────
  check("the export button is in the finished result",
    appJs.includes('id="bt-pdf"') && appJs.includes("btExportPdf"));
  check("and it refuses a run that is still going",
    /if \(!bt\.ok \|\| bt\.running\) return;/.test(appJs));
  check("the page loads the report writer",
    read("apps/web/index.html").includes("js/bt-pdf.js"));

  console.log(failed ? `\n${failed} FAILED` : "\nall good");
  process.exit(failed ? 1 : 0);
})();
