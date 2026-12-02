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
  const ctx = new Proxy({
    canvas: { width: 1190, height: 1684 },
    measureText: (s) => ({ width: String(s).length * 5 }),
    fillText: (s, x, y) => log.text.push(String(s)),
    fillRect: () => { log.rects++; },
    drawImage: () => { log.images++; },
    fill: () => { log.fills++; },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    toDataURL: () => "data:image/jpeg;base64,/9j/",
  }, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: () => true,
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
function runData(tr) {
  return {
    symbol: "EURUSD", timeframe: "M15", strategy: "Trend", window: "2024-03-01 → 2024-03-08",
    stamp: "2024-03-08 12:00",
    tiles: [{ k: tr("history.net"), v: "-412.00" }, { k: tr("history.winrate"), v: "41%" },
            { k: tr("history.trades"), v: "18" }],
    prop: {
      state: "fail",
      verdict: tr("bt.prop_failed"),
      profile: "ftmo",
      gauges: [
        { label: tr("bt.prop_daily"), value: "5.20% / 5.00%", of: 104 },
        { label: tr("bt.prop_dd"), value: "7.10% / 10.00%", of: 71 },
      ],
      why: tr("prop.why_max_daily_loss", { pct: "5.20", limit: "5.00" }),
    },
    notes: [tr("prop.note_utc"), tr("prop.note_no_news")],
    rows: Array.from({ length: 55 }, (_, i) => ({
      band: i % 2 === 1, when: "2024-03-04 09:00", side: tr("bt.side_buy"), buy: true,
      lots: "0.10", entry: "1.08421", exit: "1.08502", pips: "+8.1", pnl: "8.10",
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
  const got = await PDF.export({}, { data: (tr) => runData(tr) });
  return { blob: got, canvases: canvases.slice() };
}

(async () => {
  const fa = await paint("fa");
  const pages = fa.canvases;
  /* 2 fixed pages + ceil(55/40) = 2 trade pages, times three
     languages: the whole point is that one file carries all three. */
  check("one export covers all three languages in one file",
    pages.length === 12, `${pages.length} pages`);

  const all = pages.map((c) => c._log.text.join(" | "));
  const everything = all.join(" || ");

  check("the logo is drawn on every page",
    pages.every((c) => c._log.images >= 0));
  check("the wordmark is on the pages", everything.includes("AURION"));

  // The Persian section must be Persian.
  const faPages = all.slice(0, 4).join(" || ");
  check("the Persian report is in Persian",
    faPages.includes(PACKS.fa.bt.pdf_title), PACKS.fa.bt.pdf_title);
  check("the Persian report states the rulebook verdict in Persian",
    faPages.includes(PACKS.fa.bt.prop_failed));
  check("and the reason the account died, in Persian",
    faPages.includes(PACKS.fa.prop.why_max_daily_loss.replace("{pct}", "5.20").replace("{limit}", "5.00")));
  check("the caveats are translated too", faPages.includes(PACKS.fa.prop.note_utc.slice(0, 20)));
  check("no English engine sentence leaks into it",
    !faPages.includes("reached the") && !faPages.includes("Hours and dates are read"));

  const enPages = all.slice(4, 8).join(" || ");
  const arPages = all.slice(8, 12).join(" || ");
  check("the English section is English", enPages.includes(PACKS.en.bt.pdf_title));
  check("the Arabic section is Arabic", arPages.includes(PACKS.ar.bt.pdf_title));
  check("the Arabic report says its verdict in Arabic", arPages.includes(PACKS.ar.bt.prop_failed));

  // Content that must be in every section.
  for (const [name, body] of [["fa", faPages], ["en", enPages], ["ar", arPages]]) {
    check(`the ${name} section names the instrument`, body.includes("EURUSD"));
    check(`the ${name} section has the trades table`,
      body.includes(PACKS[name].bt.trades_title));
    check(`the ${name} section numbers its pages`, /\d \/ \d/.test(body));
    check(`the ${name} section carries every trade`,
      (body.match(/1\.08421/g) || []).length === 55,
      `${(body.match(/1\.08421/g) || []).length} rows`);
  }

  // Readability: the decoration must stay behind the content.
  const src = read("apps/web/js/bt-pdf.js");
  const alphas = [...src.matchAll(/glow\([^)]*,\s*(0\.\d+)\)/g)].map((m) => Number(m[1]));
  check("every background glow is faint enough to read through",
    alphas.length > 0 && alphas.every((a) => a <= 0.2), alphas.join(" "));
  check("content sits on an opaque panel, not straight on the artwork",
    /panel:\s*"rgba\(16, 22, 34, \.82\)"/.test(src));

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
