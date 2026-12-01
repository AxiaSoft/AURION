/* The history workbook.
 *
 * excel.js writes an .xlsx by hand - the XML parts, the CRC-32 and the
 * ZIP container, with no library between it and the bytes. That makes
 * it easy to get subtly wrong and, happily, easy to check: the output
 * is deterministic.
 *
 * What the workbook is FOR is what decides which questions matter. It
 * is the file a trader opens beside the broker's own statement to
 * reconcile the two line by line. So the harness holds both sides to:
 * the same rows (an entry row with nine empty columns is a line the
 * reader must find and skip by hand); commission, swap and a net,
 * without which no reconciliation is possible at all; a close that was
 * ESTIMATED being labelled rather than presented as a quoted price;
 * and numbers arriving as numbers rather than as text, because a
 * column Excel reads as text cannot be summed.
 *
 * ONE DIVERGENCE IS DELIBERATE AND IS NOT A FAILURE: the compressed
 * bytes. Node's zlib and .NET's DeflateStream both emit valid raw
 * deflate and they do not emit the same bytes. Nothing observable
 * depends on which - a spreadsheet is judged by what a reader gets out
 * of it - so the container is compared field by field with the
 * compressed payload left out, the CRC-32 and the uncompressed lengths
 * (which are what actually protect the reader) ARE compared, and then
 * each side reads its own finished file back through a real unzipper
 * and the recovered parts are compared. A port that wrote a corrupt
 * archive fails that last step.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("excel");
requireDotnet("excel");

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);
const idx = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

/* ---- escaping, which is the difference between a file Excel opens
        and one it refuses ---- */

for (const s of [
  "plain", "", "a & b", "<tag>", 'say "hi"', "it's", "a&amp;b", "<&>\"'",
  "&&&", "\u0000", "line\nbreak", "tab\there", "آرین", "€", "\ud83d\ude00",
  "x".repeat(40), "AT&T <Ltd> \"Co\"", "&lt;already&gt;",
]) {
  push({ op: "xmlEscape", s, tag: "escape " + JSON.stringify(s) });
}
push({ op: "xmlEscape", s: null, tag: "escape null" });
push({ op: "xmlEscape", s: 42, tag: "escape a number" });
push({ op: "xmlEscape", s: true, tag: "escape a boolean" });

/* ---- column names ---- */

for (const n of [1, 2, 25, 26, 27, 28, 51, 52, 53, 78, 702, 703, 704, 16384, 0, -1, 1.5]) {
  push({ op: "colName", n, tag: "column " + n });
}

/* ---- single cells: the type a value lands as ---- */

for (const [v, s, tag] of [
  ["text", 9, "a string"],
  [42, 9, "a number"],
  [42.5, 9, "a fraction"],
  [0, 9, "zero"],
  [-1.25, 9, "a negative"],
  ["42", 9, "a numeric STRING"],
  ["0042", 9, "a string with leading zeros"],
  [1e21, 9, "a very large number"],
  [1e-7, 9, "a very small number"],
  [0.1 + 0.2, 9, "a number that is not quite itself"],
  [null, 9, "null"],
  [undefined, 9, "undefined"],
  ["", 9, "an empty string"],
  [true, 9, "a boolean"],
  ["a & b", 9, "a string needing escapes"],
  ["آرین", 9, "Persian text"],
  ["text", null, "no style"],
  ["text", undefined, "an undefined style"],
  ["text", 0, "style zero"],
  ["", null, "empty with no style"],
]) {
  push({ op: "cellXml", ref: "A1", v, s, tag: "cell " + tag });
}

/* ---- whole sheets ---- */

for (const [rows, opts, tag] of [
  [[], {}, "no rows at all"],
  [[[]], {}, "one empty row"],
  [[["a", "b"], ["c", "d"]], {}, "a plain grid"],
  [[[{ v: "h", s: 4 }], [{ v: 1, s: 11 }]], {}, "styled cells"],
  [[["a"]], { freeze: 1 }, "a frozen header"],
  [[["a"]], { freeze: 0 }, "freeze zero"],
  [[["a"]], { freeze: 3 }, "freeze three"],
  [[["a"]], { widths: [10, 20.5] }, "column widths"],
  [[["a"]], { widths: [] }, "an empty width list"],
  [[["a"]], { titleRow: true }, "a title row"],
  [[["a"], ["b"]], { titleRow: true }, "a title row with more below"],
  [[["a"]], { defaultStyle: 7 }, "a default style"],
  [[[{ s: 4 }]], {}, "a cell with a style and no value"],
  [[[{ v: "x" }]], {}, "a cell with a value and no style"],
  [[[{ other: 1 }]], {}, "an object that is not a cell"],
  [[[["nested"]]], {}, "an array in a cell"],
  [[["a", null, "", 0, false]], {}, "a row of awkward values"],
  [[["a"]], { freeze: 1, widths: [12], titleRow: true }, "everything at once"],
]) {
  push({ op: "sheetXml", rows, opts, tag: "sheet with " + tag });
}

/* ---- the package parts ---- */

for (const n of [0, 1, 3, 10]) {
  push({ op: "contentTypes", n, tag: "content types for " + n });
  push({ op: "workbookRels", n, tag: "workbook rels for " + n });
}
push({ op: "styles", tag: "the stylesheet" });
push({ op: "rootRels", tag: "the root relationships" });

for (const [names, tag] of [
  [["History", "Equity", "AURION"], "the usual three"],
  [["تاریخچه", "موجودی", "آوریون"], "Persian sheet names"],
  [["a & b"], "a name needing escapes"],
  [["x".repeat(40)], "a name over the 31-character limit"],
  [["&".repeat(20)], "a name of ampersands, which escape to five characters each"],
  [[""], "an empty name"],
  [[null], "a null name"],
  [[], "no sheets at all"],
]) {
  push({ op: "workbookXml", names, tag: "workbook with " + tag });
}

/* ---- crc32, which is what protects the reader ---- */

for (const s of ["", "a", "abc", "The quick brown fox", "آرین", "\u0000\u0001\u0002",
                 "x".repeat(1000), "123456789"]) {
  push({ op: "crc32", s, tag: "crc of " + JSON.stringify(s.slice(0, 20)) });
}

/* ---- which rows belong in the file ---- */

for (const [trade, tag] of [
  [null, "null"],
  ["a string", "a string"],
  [{}, "an empty object"],
  [{ kind: "in" }, "kind in"],
  [{ kind: "IN" }, "kind IN, upper case"],
  [{ kind: "entry" }, "kind entry"],
  [{ kind: "out" }, "kind out"],
  [{ kind: "inout" }, "kind inout"],
  [{ kind: "close" }, "kind close"],
  [{ kind: "weird" }, "an unknown kind"],
  [{ entry: "in" }, "entry in, the older spelling"],
  [{ entry: "out" }, "entry out"],
  [{ kind: "", entry: "in" }, "an empty kind falls through to entry"],
  [{ profit: 10 }, "a profit and nothing else"],
  [{ profit: 0 }, "a profit of exactly zero"],
  [{ profit: -10 }, "a loss"],
  [{ profit: null }, "a null profit"],
  [{ profit: "" }, "an empty profit"],
  [{ profit: "10" }, "a profit as a string"],
  [{ profit: "0" }, "a zero profit as a string"],
  [{ profit: "pending" }, "a profit that is not a number at all"],
  [{ net: 5 }, "a net only"],
  [{ swap: -0.5 }, "a swap only"],
  [{ commission: -7 }, "a commission only"],
  [{ profit: 0, swap: 0, commission: 0, net: 0 }, "all four at zero"],
  [{ profit: 0, swap: 0, commission: 0, net: 0.01 }, "all zero but a net of a cent"],
  [{ kind: "in", profit: 100 }, "an entry row that somehow has a profit"],
]) {
  push({ op: "isFinished", trade, tag: "finished? " + tag });
}

/* ---- the number and colour rules ---- */

for (const v of [1, -1, 0, "1", "-1", "0", "", null, "abc", true, false, 1e21, -0]) {
  push({ op: "num", v, tag: "num " + JSON.stringify(v) });
  push({ op: "profitStyle", v, tag: "profitStyle " + JSON.stringify(v) });
}
for (const v of ["buy", "BUY", "Buy", "sell", "SELL", "", null, "long", 0, 1]) {
  push({ op: "sideStyle", v, tag: "sideStyle " + JSON.stringify(v) });
}

/* ---- the container ---- */

for (const [files, tag] of [
  [[{ name: "a.txt", data: "hello" }], "one small file"],
  [[{ name: "a.txt", data: "" }], "an empty file"],
  [[{ name: "a.txt", data: "a" }, { name: "b/c.txt", data: "bb" }], "two files, one in a folder"],
  [[{ name: "آرین.txt", data: "آرین" }], "a Persian filename and contents"],
  [[{ name: "big.txt", data: "x".repeat(70000) }], "a file past 64 KiB"],
  [[{ name: "a.txt", data: "repeat ".repeat(5000) }], "a very compressible file"],
  [[], "no files at all"],
]) {
  push({ op: "zipShape", files, tag: "zip with " + tag });
}

/* ---- the whole workbook ---- */

const PACK = {
  meta: { locale: "fa-IR" },
  brand: { name: "آوریون", tagline: "خط فرمان" },
  command: { login: "ورود", server: "سرور", currency: "ارز", balance: "موجودی",
             equity: "ارزش", profit: "سود", drawdown: "افت" },
  history: { title: "تاریخچه", net: "خالص", winrate: "نرخ برد", pf: "ضریب سود",
             sharpe: "شارپ", rr: "نسبت" },
  table: { ticket: "شماره", symbol: "نماد", side: "جهت", volume: "حجم",
           sl: "حد ضرر", tp: "حد سود", profit: "سود", comment: "توضیح", time: "زمان" },
};
/* i18n.js maps any unknown code to "en" BEFORE it opens a file, so a
   made-up language cannot be used to test this - the pack has to be
   one of the three the desk ships. fa is overwritten in both trees
   with a known pack so the two sides read identical text. */
push({ op: "writePack", lang: "fa", text: JSON.stringify(PACK, null, 2) });

const TRADES = [
  { kind: "out", ticket: 100001, symbol: "XAUUSD", side: "buy", volume: 0.1,
    price_open: 2650.5, price: 2661.25, sl: 2640, tp: 2670, profit: 107.5,
    swap: -0.42, commission: -1.2, net: 105.88, ts: "2026-10-01T09:00:00Z",
    time_open: "2026-10-01T08:00:00Z", strategy: "trend", comment: "a & b",
    source: "mt5" },
  { kind: "out", ticket: 100002, symbol: "EURUSD", type: "sell", volume: 1,
    price_open: 1.1, price: 1.095, profit: -50, swap: 0, commission: -3,
    ts: "2026-10-02T09:00:00Z", source: "estimate", comment: "<flat>" },
  { kind: "in", ticket: 100003, symbol: "XAUUSD", side: "buy", volume: 0.2,
    price_open: 2600, ts_open: "2026-10-03T08:00:00Z" },
  { ticket: 100004, symbol: "GBPUSD", side: "sell", profit: 0, swap: 0,
    commission: 0, net: 0, ts: "2026-10-04T09:00:00Z" },
  { ticket: 100005, symbol: "USDJPY", side: "buy", profit: 12.5,
    ts: "2026-10-05T09:00:00Z", comment: "آرین" },
  { kind: "out", ticket: 100006, symbol: "خیلی", side: "buy", profit: 1,
    net: 0, ts: "2026-10-06T09:00:00Z" },
];
const EQUITY = [
  { ts: "2026-10-01T00:00:00Z", balance: 10000, equity: 10000, profit: 0, drawdown: 0 },
  { ts: "2026-10-02T00:00:00Z", balance: 10107.5, equity: 10090, profit: 107.5, drawdown: -17.5 },
  { ts: "2026-10-03T00:00:00Z", balance: "bad", equity: null, profit: -50, drawdown: 2 },
];
const ACCOUNT = { login: 908173, server: "Axia-Live", currency: "USD", balance: 10057.5, equity: 10040 };
const METRICS = { net: 57.5, win_rate: 66.6, profit_factor: 2.15, sharpe: 1.3, avg_rr: 1.8 };

push({ op: "exportHistory", lang: "fa", trades: TRADES, equity: EQUITY,
       account: ACCOUNT, metrics: METRICS, tag: "the whole workbook" });
push({ op: "exportHistory", lang: "fa", trades: [], equity: [], account: null, metrics: null,
       tag: "a workbook with nothing in it" });
push({ op: "exportHistory", lang: "en", trades: TRADES, equity: EQUITY,
       account: ACCOUNT, metrics: METRICS, tag: "the workbook in English" });
push({ op: "exportHistory", lang: "fa", trades: null, equity: null, account: {}, metrics: {},
       tag: "a workbook with nulls where the arrays go" });

/* ------------------------------------------------------------- both sides */

const jsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-xl-js-"));
const csRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-xl-cs-"));
if (jsRoot === csRoot) die("both sides would share one tree", jsRoot);
const repoLang = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "lang");
for (const r of [jsRoot, csRoot]) {
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
  fs.mkdirSync(path.join(r, "data", "exports"), { recursive: true });
  fs.mkdirSync(path.join(r, "lang"), { recursive: true });
  /* The real packs, so "en" means what it means in the product. */
  for (const f of fs.readdirSync(repoLang)) {
    fs.copyFileSync(path.join(repoLang, f), path.join(r, "lang", f));
  }
  fs.writeFileSync(path.join(r, "config", "aurion.json"), "{}");
}

process.env.AURION_ROOT = jsRoot;
process.env.AURION_CONFIG_DIR = path.join(jsRoot, "config");
process.env.AURION_DATA_DIR = path.join(jsRoot, "data");

const require = createRequire(import.meta.url);
const paths = require("../../backend/src/paths.js");
if (path.resolve(paths.EXPORTS) !== path.resolve(jsRoot, "data", "exports")) {
  die("the JavaScript is not reading the temporary tree", `EXPORTS is ${paths.EXPORTS}`);
}
const excel = require("../../backend/src/excel.js");
excel._setClock(() => new Date("2026-10-05T12:00:00.000Z"));

const runStep = async (s) => {
  switch (s.op) {
    case "xmlEscape": return excel._xml(s.s);
    case "colName": return excel._colName(s.n);
    case "cellXml": return excel._cellXml(s.ref, s.v, s.s);
    case "sheetXml": return excel._sheetXml(s.rows, s.opts);
    case "contentTypes": return excel._contentTypes(s.n);
    case "workbookXml": return excel._workbookXml(s.names);
    case "workbookRels": return excel._workbookRels(s.n);
    case "styles": return excel._styles;
    case "rootRels": return excel._rootRels;
    case "crc32": return excel._crc32(Buffer.from(s.s, "utf8"));
    case "isFinished": return excel.isFinishedTrade(s.trade);
    case "num": return excel._num(s.v);
    case "sideStyle": return excel._sideStyle(s.v);
    case "profitStyle": return excel._profitStyle(s.v);
    case "zipShape": return zipShape(excel._zipStore(s.files), s.files.length);
    case "writePack":
      fs.writeFileSync(path.join(paths.ROOT, "lang", s.lang + ".json"), s.text, "utf8");
      return "written";
    case "exportHistory": {
      const built = await excel.exportHistory({
        lang: s.lang, trades: s.trades, equity: s.equity,
        account: s.account, metrics: s.metrics,
      });
      const bytes = fs.readFileSync(built.path);
      return {
        filename: built.filename,
        locale: built.locale,
        parts: unzip(bytes),
        order: built.files.map((f) => f.name),
        shape: zipShape(bytes, built.files.length),
      };
    }
    default: return "unknown-op";
  }
};

/* Everything about the container EXCEPT the compressed payload. Two
   valid writers may legitimately disagree about those bytes and about
   nothing else here. */
function zipShape(zip, count) {
  const locals = [];
  const central = [];
  let at = 0;
  const hex = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, "0");
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 26);
    const compLen = zip.readUInt32LE(at + 18);
    locals.push({
      signature: hex(zip.readUInt32LE(at)),
      version: zip.readUInt16LE(at + 4),
      flags: zip.readUInt16LE(at + 6),
      method: zip.readUInt16LE(at + 8),
      modTime: zip.readUInt16LE(at + 10),
      modDate: zip.readUInt16LE(at + 12),
      crc: hex(zip.readUInt32LE(at + 14)),
      uncompressed: zip.readUInt32LE(at + 22),
      nameLength: nameLen,
      extraLength: zip.readUInt16LE(at + 28),
      name: zip.slice(at + 30, at + 30 + nameLen).toString("utf8"),
    });
    at += 30 + nameLen + compLen;
  }
  const centralStart = at;
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 28);
    central.push({
      signature: hex(zip.readUInt32LE(at)),
      versionMadeBy: zip.readUInt16LE(at + 4),
      versionNeeded: zip.readUInt16LE(at + 6),
      flags: zip.readUInt16LE(at + 8),
      method: zip.readUInt16LE(at + 10),
      crc: hex(zip.readUInt32LE(at + 16)),
      uncompressed: zip.readUInt32LE(at + 24),
      nameLength: nameLen,
      commentLength: zip.readUInt16LE(at + 32),
      diskStart: zip.readUInt16LE(at + 34),
      internalAttrs: zip.readUInt16LE(at + 36),
      externalAttrs: zip.readUInt32LE(at + 38),
      name: zip.slice(at + 46, at + 46 + nameLen).toString("utf8"),
    });
    at += 46 + nameLen;
  }
  const end = at;
  return {
    locals,
    central,
    endSignature: hex(zip.readUInt32LE(end)),
    entriesOnDisk: zip.readUInt16LE(end + 8),
    entriesTotal: zip.readUInt16LE(end + 10),
    centralSize: zip.readUInt32LE(end + 12) === end - centralStart,
    centralOffsetIsEndOfBody: zip.readUInt32LE(end + 16) === centralStart,
    commentLength: zip.readUInt16LE(end + 20),
    trailingBytes: zip.length - (end + 22),
  };
}

/* Reads the archive back the way a reader would - following the
   central directory, inflating each entry - which is what proves the
   file is one that can be opened at all. */
function unzip(zip) {
  const out = {};
  const count = zip.readUInt16LE(zip.length - 22 + 10);
  let at = zip.readUInt32LE(zip.length - 22 + 16);
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const name = zip.slice(at + 46, at + 46 + nameLen).toString("utf8");
    const local = zip.readUInt32LE(at + 42);
    const compLen = zip.readUInt32LE(at + 20);
    const localNameLen = zip.readUInt16LE(local + 26);
    const localExtraLen = zip.readUInt16LE(local + 28);
    const start = local + 30 + localNameLen + localExtraLen;
    out[name] = zlib.inflateRawSync(zip.slice(start, start + compLen)).toString("utf8");
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const mine = [];
for (const s of script) {
  try {
    const v = await runStep(s);
    mine.push(v === undefined ? null : JSON.parse(JSON.stringify(v ?? null)));
  } catch (e) {
    mine.push("error:" + String(e && e.message ? e.message : e));
  }
}

let theirs;
try {
  process.env.AURION_ROOT = csRoot;
  process.env.AURION_CONFIG_DIR = path.join(csRoot, "config");
  process.env.AURION_DATA_DIR = path.join(csRoot, "data");
  theirs = askTheCSharp({ xlScript: script, root: csRoot });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}
const answers = (theirs.xlScript || []).map((v) => (v === undefined ? null : v));

same("the whole script, " + script.length + " steps", mine, answers,
     (i) => `step ${i} (${script[i].tag || script[i].op})`);

/* ------------------------------------------------- what it all has to mean */

const at_ = (tag) => answers[idx(tag)];
const book = at_("the whole workbook");
const sheet1 = book.parts["xl/worksheets/sheet1.xml"];
const sheet3 = book.parts["xl/worksheets/sheet3.xml"];

/* The file has to be openable. This is read back through a real
   unzipper, from the bytes that were actually written. */
ok(Object.keys(book.parts).length === 8,
   "the finished file unzips to eight parts",
   Object.keys(book.parts).join(" "));
ok(typeof sheet1 === "string" && sheet1.startsWith("<?xml"),
   "and the trades sheet comes back out intact");
ok(book.shape.trailingBytes === 0, "with nothing dangling off the end of the archive");
ok(book.shape.centralOffsetIsEndOfBody && book.shape.centralSize,
   "and a central directory that points where it says it does",
   "an off-by-one here is a file Excel refuses to open at all");
ok(book.shape.locals.every((l) => l.signature === "04034B50") &&
   book.shape.endSignature === "06054B50",
   "every signature is the one the format calls for");
ok(book.shape.locals.every((l, i) => l.crc === book.shape.central[i].crc),
   "and each entry's checksum matches between its header and the directory",
   "this is the check a reader uses to decide the file is not damaged");

/* The rows. */
const rowCount = (sheet1.match(/<row /g) || []).length;
ok(rowCount === 5,
   "four finished trades and a header - the entry row is left out",
   `${rowCount} rows; an entry row has nine empty columns and no counterpart in the broker's statement`);
ok(!sheet1.includes("100003"),
   "the entry row is not in the file at all",
   "it is a line the reader would have to find and skip by hand");
/* MEASURED, and worth stating: a closed trade whose profit, swap,
   commission and net are ALL exactly zero is dropped too. The rule
   cannot tell it apart from an entry row, because the only evidence
   either way is money that moved and none did. Both sides agree, so
   the sheet and the screen still match; it is recorded here as
   behaviour rather than quietly called correct. */
ok(!sheet1.includes("100004"),
   "a closed trade that moved no money at all is indistinguishable from an entry and is dropped too",
   "there is nothing in the row to tell the two apart; recorded, not fixed");

/* The columns that make reconciliation possible. */
const header = sheet1.slice(0, sheet1.indexOf("</row>"));
for (const [must, why] of [
  ["Commission", "a broker statement nets commission; without the column the two cannot be reconciled"],
  ["Swap", "and swap"],
  ["Net", "and the net is what the statement actually shows"],
  ["Open time", "open time is how a row is identified in MetaTrader's History tab"],
  ["Open", "and so is the open price - here as the pack's own short label"],
]) {
  ok(header.includes(must), `the header carries ${must}`, why);
}
const cols = (header.match(/<c /g) || []).length;
ok(cols === 17, "seventeen columns", String(cols));

/* Numbers must arrive as numbers. */
ok(/t="n"><v>107\.5</.test(sheet1),
   "a profit is written as a number, not as text",
   "a column Excel reads as text cannot be summed, which is the first thing anyone does to this file");
ok(/t="n"><v>105\.88</.test(sheet1), "and so is the stored net");
ok(sheet1.includes("<v>-50</v>"), "a loss keeps its sign");
ok(/t="inlineStr"/.test(sheet1), "while the text columns stay text");
ok(sheet1.includes("a &amp; b") && !sheet1.includes("a & b"),
   "a comment containing an ampersand is escaped",
   "an unescaped one is a file that will not open");
ok(sheet1.includes("&lt;flat&gt;"), "and so are angle brackets");

/* The estimate flag. */
ok(sheet1.includes("estimate") && sheet1.includes("mt5"),
   "an estimated close is labelled, a real one says mt5",
   "a guessed close price presented as a quoted one is the worst thing this file could carry");
const estimateCount = (sheet1.match(/>estimate</g) || []).length;
ok(estimateCount === 1, "exactly the one estimated row is labelled", String(estimateCount));

/* Colour carries meaning, so it has to follow the number. */
ok(sheet1.includes(`s="5"`), "a gain is styled as a gain");
ok(sheet1.includes(`s="6"`), "and a loss as a loss");
ok(at_("profitStyle 0") === 11 && at_("profitStyle 1") === 5 && at_("profitStyle -1") === 6,
   "zero is neither a gain nor a loss");
ok(at_('profitStyle "abc"') === 11,
   "and neither is something that is not a number",
   "colouring a NaN red would be an invented fact");

/* The cover sheet. */
ok(sheet3.includes("908173"), "the cover sheet carries the account login");
ok(sheet3.includes("آوریون"), "and the brand in the chosen language");
ok(book.locale === "fa-IR", "and reports the locale from the pack", book.locale);
ok(book.filename === "aurion-history-fa-2026-10-05T12-00-00-000Z.xlsx",
   "the filename carries the language and a sortable timestamp",
   book.filename);
ok(!/[:*?"<>|]/.test(book.filename.replace(/^[A-Za-z]:/, "")),
   "and contains no character Windows refuses in a filename",
   book.filename);

/* An empty export is still a valid workbook. */
const emptyBook = at_("a workbook with nothing in it");
ok(Object.keys(emptyBook.parts).length === 8,
   "an export with no trades at all is still a complete workbook",
   "a trader with a fresh account must not be handed a corrupt file");
ok(emptyBook.parts["xl/worksheets/sheet1.xml"].includes("<row r=\"1\""),
   "with its header row still in place");
ok(at_("a workbook with nulls where the arrays go").parts["xl/worksheets/sheet2.xml"].length > 0,
   "and nulls where the arrays should be do not break it");

/* Sheet names. */
const wb = book.parts["xl/workbook.xml"];
ok((wb.match(/<sheet /g) || []).length === 3, "three sheets");
ok(wb.includes("تاریخچه"), "named from the pack");
const longName = at_("workbook with a name over the 31-character limit");
ok(/name="x{31}"/.test(longName),
   "a long sheet name is cut to the 31 characters Excel allows",
   "a longer one is rejected by Excel outright");

/* The container, in general. */
const bigZip = at_("zip with a file past 64 KiB");
ok(bigZip.locals[0].uncompressed === 70000,
   "a file past 64 KiB records its real uncompressed size", String(bigZip.locals[0].uncompressed));
ok(at_("zip with no files at all").entriesTotal === 0,
   "an archive with no entries is still structurally valid");
ok(at_("zip with a Persian filename and contents").locals[0].flags === 0,
   "filenames are written as UTF-8 bytes",
   "with the flag left as the desk leaves it, so both produce the same header");
ok(at_("zip with one small file").locals[0].modTime === 0 &&
   at_("zip with one small file").locals[0].modDate === 0,
   "and the timestamp is zeroed, which is what makes the output reproducible",
   "two exports of the same data must not differ byte for byte");

/* Escaping, in detail. */
ok(at_('escape "it\'s"') === "it's",
   "an apostrophe is deliberately NOT escaped",
   "every attribute this module writes is double-quoted, so it does not need to be");
ok(at_('escape "a&amp;b"') === "a&amp;amp;b",
   "and already-escaped text is escaped again rather than guessed at");
ok(at_("escape null") === "", "null escapes to nothing, not to the word null");
ok(at_("escape a number") === "42", "and a number to its digits");

/* Column names. */
ok(at_("column 26") === "Z" && at_("column 27") === "AA" && at_("column 702") === "ZZ" &&
   at_("column 703") === "AAA",
   "column names roll over at Z, ZZ and ZZZ",
   "the seventeen-column sheet never reaches it, but the equity sheet is generated from data");
ok(at_("column 0") === "" && at_("column -1") === "",
   "and a column index of zero or less is empty rather than a control character");

fs.rmSync(jsRoot, { recursive: true, force: true });
fs.rmSync(csRoot, { recursive: true, force: true });
finish();
