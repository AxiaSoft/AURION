/**
 * The desk's hot paths, measured.
 *
 * Asked for as a general optimisation of the system. The only honest
 * way to do that is to find where the time actually goes and prove
 * the change, so each check here either RUNS the real code and times
 * it against a deliberately slow reference, or proves the two give
 * byte-identical answers. Nothing is asserted about speed that is not
 * measured in the same process.
 *
 * Three findings, all on the path a live tick takes:
 *
 *   1. barTime() is the most-called function on the desk - every
 *      forming bar and every sort of a held series runs it once per
 *      bar, and a held M15 series is seventeen thousand bars. It ran
 *      two unconditional regex replaces on strings that, in the
 *      overwhelming majority, needed neither.
 *
 *   2. the forming bar was found with a FORWARD findIndex that
 *      normalised every bar in the series on its way to the one it
 *      wanted - which is the LAST one, several times a second.
 *
 *   3. every sort of a bar series called barTime twice per
 *      comparison and compared the results with localeCompare, a
 *      collation routine, on fixed-width ASCII timestamps.
 *
 * Timings vary between machines, so the thresholds are deliberately
 * loose - they are there to catch a regression back to the old shape,
 * not to pin a number.
 *
 *     node tests/hot-path-cost.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { barTime, sortBarsByTime, findBarIndex } = require(path.join(ROOT, "apps/web/js/charts.js"));
const charts = fs.readFileSync(path.join(ROOT, "apps/web/js/charts.js"), "utf8");

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};

/* The implementation as it stood, kept here as the reference the new
   one has to agree with. It is not a description of the old code; it
   is the old code, and it is executed. */
function barTimeOld(value) {
  let text = String(value == null ? "" : value).trim();
  if (!text) return "";
  if (text.length > 10 && text[10] === " ") text = text.slice(0, 10) + "T" + text.slice(11);
  text = text.replace(/\.\d+/, "");
  text = text.replace(/(Z|[+-]\d{2}:?\d{2})$/, "");
  return text;
}

const ms = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };

/* ============================================ 1. same answers, always */
const SPELLINGS = [
  "2026-11-23T10:00:00", "2026-11-23 10:00:00", "2026-11-23T10:00:00Z",
  "2026-11-23T10:00:00+00:00", "2026-11-23T10:00:00+0330", "2026-11-23T10:00:00-05:00",
  "2026-11-23T10:00:00.123", "2026-11-23T10:00:00.123456Z", "2026-11-23 10:00:00.5+00:00",
  "2026-11-23", "  2026-11-23T10:00:00  ", "", "   ", "not a time",
  "2026-11-23T10:00", null, undefined, 0, 1735689600, "1735689600",
  /* Nineteen characters long, with a T at position ten, and still not
     normalised - the shape that makes a cheap length test wrong. */
  "2026-11-23T10:00.5Z", "2026-11-23T10:00:00", "2026/11/23T10:00:00",
];
const disagree = SPELLINGS.filter((v) => barTime(v) !== barTimeOld(v));
check("the faster barTime answers exactly as the old one did, on every spelling",
  disagree.length === 0,
  "disagrees on: " + JSON.stringify(disagree));

/* Including the awkward ones a date can produce by itself. */
let drift = 0;
for (let i = 0; i < 4000; i++) {
  const d = new Date(Date.UTC(2020, 0, 1) + i * 37 * 60000);
  for (const v of [d.toISOString(), d.toISOString().replace("T", " ").slice(0, 19),
    d.toISOString().replace("Z", "+00:00"), d.toISOString().slice(0, 19)]) {
    if (barTime(v) !== barTimeOld(v)) drift++;
  }
}
check("...and on sixteen thousand generated stamps", drift === 0, drift + " disagreements");

/* ================================================== 2. and it is faster */
const N = 17280;                      // what a held M15 series actually is
const stamps = [];
const bars = [];
for (let i = 0; i < N; i++) {
  const s = new Date(Date.UTC(2025, 0, 1) + i * 900000).toISOString().replace("T", " ").slice(0, 19);
  stamps.push(s);
  bars.push({ time: s, open: 1, high: 2, low: 0.5, close: 1.5 });
}

let sink = 0;
const warm = () => { for (const s of stamps) { sink += barTime(s).length + barTimeOld(s).length; } };
warm(); warm();

const tOld = ms(() => { for (let k = 0; k < 20; k++) for (const s of stamps) sink += barTimeOld(s).length; });
const tNew = ms(() => { for (let k = 0; k < 20; k++) for (const s of stamps) sink += barTime(s).length; });
check("barTime is measurably cheaper than the two unconditional replaces",
  tNew < tOld * 0.8,
  `new ${tNew.toFixed(0)}ms vs old ${tOld.toFixed(0)}ms over 20 passes of ${N} bars`);
console.log(`      barTime: ${tOld.toFixed(0)}ms -> ${tNew.toFixed(0)}ms`);

/* ====================================== 3. the forming-bar lookup */
const when = barTime(stamps[N - 1]);
const forward = (list, w) => list.findIndex((b) => b && barTime(b.time) === w);
check("the lookup finds the same bar the forward scan did",
  findBarIndex(bars, when) === forward(bars, when) && findBarIndex(bars, when) === N - 1);
check("...and an older bar is still found, so it is a full scan and not a peek at the tail",
  findBarIndex(bars, barTime(stamps[17])) === 17,
  "a late correction to a bar further back must still land");

const tFwd = ms(() => { for (let k = 0; k < 50; k++) sink += forward(bars, when); });
const tBack = ms(() => { for (let k = 0; k < 50; k++) sink += findBarIndex(bars, when); });
check("finding the forming bar costs a fraction of what it did",
  tBack < tFwd * 0.1,
  `backward ${tBack.toFixed(2)}ms vs forward ${tFwd.toFixed(0)}ms over 50 lookups`);
console.log(`      forming-bar lookup: ${tFwd.toFixed(0)}ms -> ${tBack.toFixed(2)}ms`);

/* =============================================== 4. sorting a series */
const shuffled = bars.slice();
for (let i = shuffled.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
const oldSort = (list) => list.slice()
  .sort((a, b) => barTimeOld(a.time).localeCompare(barTimeOld(b.time)));

const a = sortBarsByTime(shuffled.slice()).map((b) => b.time);
const b = oldSort(shuffled).map((x) => x.time);
check("the sort produces exactly the order the old comparator did",
  a.length === b.length && a.every((v, i) => v === b[i]));

check("it sorts in place and hands the same array back",
  (() => { const arr = shuffled.slice(0, 50); return sortBarsByTime(arr) === arr; })(),
  "callers pass S.candles and expect it to be the sorted one");

check("a bar with no time at all does not throw the sort over",
  (() => {
    try {
      const out = sortBarsByTime([{ time: "2026-01-02T00:00:00" }, null, {}, { ts: "2026-01-01T00:00:00" }]);
      return out.length === 4;
    } catch (e) { return false; }
  })(),
  "the feed does send malformed bars and the chart must survive them");

check("it reads ts as well as time",
  sortBarsByTime([{ ts: "2026-01-02T00:00:00" }, { ts: "2026-01-01T00:00:00" }])[0].ts
    === "2026-01-01T00:00:00",
  "half the desk's bars arrive under the short spelling");

const tSortOld = ms(() => { oldSort(shuffled); });
const tSortNew = ms(() => { sortBarsByTime(shuffled.slice()); });
check("sorting a held series is measurably cheaper",
  tSortNew < tSortOld * 0.6,
  `new ${tSortNew.toFixed(1)}ms vs old ${tSortOld.toFixed(1)}ms for ${N} bars`);
console.log(`      series sort: ${tSortOld.toFixed(1)}ms -> ${tSortNew.toFixed(1)}ms`);

/* ============================== 5. no comparator may call barTime again */
/* Comment lines are stripped first - the explanation of what was
   removed quotes the very expression being searched for, and a check
   that its own documentation trips is a check nobody can keep. */
const code = charts.split("\n").filter((ln) => !/^\s*(\*|\/\/|\/\*)/.test(ln)).join("\n");
check("no sort is left calling barTime inside its comparator",
  !/sort\(\([^)]*\)\s*=>\s*barTime\(/.test(code),
  "that is two normalisations per comparison, which is where the cost was");
check("and none is left collating ASCII timestamps",
  !/barTime\([^)]*\)\.localeCompare\(/.test(code),
  "localeCompare on fixed-width ASCII stamps is a collation routine doing nothing");

/* ====================================== 6. painting once per frame */
check("a tick schedules a paint instead of painting on the spot",
  /this\.tick = tick;[\s\S]{0,900}?this\.scheduleDraw\(\);/.test(charts),
  "two ticks in one frame painted twice and the first was never seen");
check("so does a forming bar",
  /setLastBar\(b\)\s*\{[\s\S]*?this\.scheduleDraw\(\);\n  \}\n\n  setBars\(/.test(charts),
  "the forming bar comes back several times a second");
check("the scheduler still coalesces to one paint per frame",
  /scheduleDraw\(\)\s*\{\s*if \(this\._raf\) return;/.test(charts),
  "without the guard this is just draw() with extra steps");
check("and falls back when there is no animation frame to wait for",
  /setTimeout\(fn, 16\)/.test(charts),
  "the PDF and test harnesses have no requestAnimationFrame");

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
