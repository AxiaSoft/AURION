/**
 * Four things asked for in one pass.
 *
 *   1. The side panel scrolls its tabs instead of pushing them out
 *      of the box.
 *   2. Every indicator the public chart sites offer and Aurion did
 *      not, with maths that is driven here rather than grepped.
 *   6. Prop challenge stages, with a celebration on a pass and no
 *      celebration at all on a failure.
 *   7. The same ladder inside a backtest result.
 *   8. The spinner on the update screen stops wobbling.
 *
 *     node tests/prop-stages-and-indicators.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
/* Comments stripped: several of the rules below are explained in a
   comment that quotes the very declaration being replaced, and a
   check reading the raw text would find the word it was told to
   refuse inside the paragraph saying why it was refused. */
const APPCSS = read("apps/web/css/app.css").replace(/\/\*[\s\S]*?\*\//g, "");
const CHARTCSS = read("apps/web/css/chart.css");
const TOOLS = read("apps/web/js/chart-tools.js");
const CHARTS = read("apps/web/js/charts.js");
const HTML = read("apps/web/index.html");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

const Series = require("../apps/web/js/chart-series.js");
const Stages = require("../apps/web/js/prop-stages.js");

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const section = (t) => console.log("\n" + t);

/* A series with a real shape to it - a trend, a pullback and some
   noise - so an indicator cannot pass by returning a constant. */
function bars(count) {
  const out = [];
  let p = 100;
  for (let i = 0; i < count; i++) {
    p += Math.sin(i / 9) * 1.8 + Math.cos(i / 23) * 0.9 + ((i * 37) % 11 - 5) * 0.05;
    const o = p - 0.25, c = p + 0.15;
    out.push({
      t: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      o, h: Math.max(o, c) + 0.7, l: Math.min(o, c) - 0.7, c, v: 500 + ((i * 53) % 400),
    });
  }
  return out;
}

/* ─────────────────── 1. the side panel ─────────────────── */
section("The side panel scrolls its tabs instead of bursting its box");

check("the tab strip is allowed to shrink below its content",
  /\.tvd-bar \.tvd-tabs \{[^}]*min-inline-size: 0/.test(CHARTCSS),
  "a flex item's automatic minimum is its content width - without this the "
  + "strip could never reach the overflow:auto it already had");

check("...and it still has somewhere to scroll to",
  /\.tvd-tabs \{[^}]*overflow-x: auto/.test(CHARTCSS));

check("the strip shows that it scrolls",
  /\.tvd-bar::after \{[^}]*linear-gradient/.test(CHARTCSS),
  "a row cut off with no fade reads as a row that is broken");

/* ─────────────────── 2. the indicators ─────────────────── */
section("Every indicator a trader arrives expecting");

const WANT = ["sma", "ema", "wma", "hma", "vwma", "bb", "keltner", "donchian",
  "ichimoku", "psar", "supertrend", "vwap", "volume", "obv", "mfi", "cmf",
  "rsi", "macd", "stoch", "cci", "williams", "adx", "roc", "ao", "atr"];

check(`the catalogue holds all ${WANT.length} of them`,
  WANT.every((id) => Series.INDICATOR_BY_ID[id]),
  "missing: " + WANT.filter((id) => !Series.INDICATOR_BY_ID[id]).join(", "));

check("every one of them actually computes, with no holes and no infinities",
  (() => {
    const rows = bars(400);
    const broken = [];
    for (const def of Series.INDICATORS) {
      let out;
      try { out = def.calc(rows, def.params); }
      catch (e) { broken.push(def.id + " threw " + e.message); continue; }
      for (const plot of def.plots) {
        const v = out[plot.key];
        if (!Array.isArray(v)) { broken.push(def.id + "." + plot.key + " is not a series"); continue; }
        if (v.length !== rows.length) broken.push(def.id + "." + plot.key + " is the wrong length");
        if (v.some((x) => typeof x === "number" && !Number.isFinite(x))) {
          broken.push(def.id + "." + plot.key + " has a non-finite value");
        }
        if (v.every((x) => x === null)) broken.push(def.id + "." + plot.key + " is entirely null");
      }
    }
    if (broken.length) console.log("       " + broken.join("\n       "));
    return broken.length === 0;
  })());

check("a two-bar series does not throw anything over",
  (() => {
    const rows = bars(2);
    for (const def of Series.INDICATORS) {
      try { def.calc(rows, def.params); } catch (e) { console.log("       " + def.id + ": " + e.message); return false; }
    }
    return true;
  })(),
  "a chart opens before its history has landed");

check("RSI and MFI stay inside nought and a hundred",
  (() => {
    const rows = bars(300);
    const r = Series.rsi(rows, 14).filter((v) => v !== null);
    const m = Series.mfi(rows, 14).filter((v) => v !== null);
    return r.every((v) => v >= 0 && v <= 100) && m.every((v) => v >= 0 && v <= 100);
  })());

check("Williams %R stays inside minus a hundred and nought",
  Series.williams(bars(200), 14).filter((v) => v !== null).every((v) => v >= -100 && v <= 0));

check("supertrend reports a side for every level it draws",
  (() => {
    const r = Series.supertrend(bars(300), 10, 3);
    return r.line.every((v, i) => (v === null) === (r.dir[i] === null))
      && r.dir.some((d) => d === 1) && r.dir.some((d) => d === -1);
  })(),
  "a stop drawn in one colour says where but not which way");

check("the parabolic flips sides rather than drifting through price",
  (() => {
    const rows = bars(300);
    const sar = Series.psar(rows, 0.02, 0.2);
    let above = 0, below = 0;
    sar.forEach((v, i) => {
      if (v === null) return;
      if (v > rows[i].h) above += 1;
      if (v < rows[i].l) below += 1;
    });
    return above > 5 && below > 5;
  })());

check("the Ichimoku cloud is projected forward, not drawn on today",
  (() => {
    const rows = bars(200);
    const r = Series.ichimoku(rows, 9, 26, 52, 26);
    // Span A at bar i is built from the conversion and base lines of
    // bar i-26; that displacement IS the indicator.
    const i = 150;
    const expect = (r.tenkan[i - 26] + r.kijun[i - 26]) / 2;
    return Math.abs(r.spanA[i] - expect) < 1e-9;
  })());

check("the lagging span is computed but not plotted",
  (() => {
    const def = Series.INDICATOR_BY_ID.ichimoku;
    const out = def.calc(bars(200), def.params);
    return Array.isArray(out.chikou) && !def.plots.some((p) => p.key === "chikou");
  })(),
  "its last 26 values do not exist yet, so at the live edge it reads as a broken line");

check("the two new plot kinds are drawn rather than ignored",
  /paintSeriesDots\(/.test(CHARTS) && /paintDirectionalLine\(/.test(CHARTS)
  && /plot\.kind === "dots"/.test(CHARTS) && /plot\.color === "directional"/.test(CHARTS));

check("a fractional parameter gets a field that accepts fractions",
  /const fractional = Number\.isFinite\(v\) && !Number\.isInteger\(v\);/.test(TOOLS)
  && /const lo = bound \? bound\[0\] : \(fractional \? 0\.001 : 1\);/.test(TOOLS),
  "min=1 step=1 rejected both of parabolic SAR's own numbers");

check("every new indicator is named in all three packs",
  (() => {
    const missing = [];
    for (const [code, d] of PACKS) {
      for (const id of WANT) {
        if (!d.chart || !d.chart.ind || !d.chart.ind[id]) missing.push(`${code}.${id}`);
      }
    }
    if (missing.length) console.log("       " + missing.join(", "));
    return missing.length === 0;
  })());

/* ─────────────────── 6. the challenge ─────────────────── */
section("Prop stages: a ladder, a celebration, and no celebration");

check("a ladder with nothing in it reports nothing rather than zero",
  (() => {
    const r = Stages.evaluate({ stages: [], index: 0, start: 0 }, { balance: 0 });
    return r.verdict === "none" && r.gain === null && r.known === false;
  })());

check("progress is measured from the stage's own starting balance",
  (() => {
    const r = Stages.evaluate({ stages: [{ name: "p1", target: 8 }], index: 0, start: 10000 },
      { balance: 10400 });
    return Math.abs(r.gain - 4) < 1e-9 && Math.abs(r.current.pct - 50) < 1e-9
      && r.current.state === "running";
  })());

check("a stage is passed the moment its target is met, not before",
  (() => {
    const st = { stages: [{ target: 8 }], index: 0, start: 10000 };
    return Stages.evaluate(st, { balance: 10799 }).current.state === "running"
      && Stages.evaluate(st, { balance: 10800 }).current.state === "passed";
  })());

check("the next stage starts from the balance that passed the last one",
  (() => {
    const st = { stages: [{ target: 8 }, { target: 5 }], index: 0, start: 10000 };
    const next = Stages.advance(st, 10800);
    return next.index === 1 && next.start === 10800;
  })(),
  "measured from the original deposit, phase two would already be passed");

check("a locked account fails the running stage and keeps the banked ones",
  (() => {
    const st = { stages: [{ target: 8 }, { target: 5 }], index: 1, start: 10800 };
    const r = Stages.evaluate(st, { balance: 10400, locked: true });
    return r.verdict === "failed" && r.stages[0].state === "passed" && r.stages[1].state === "failed";
  })());

check("the whole ladder done is its own verdict",
  (() => {
    const st = { stages: [{ target: 8 }, { target: 5 }], index: 2, start: 11340 };
    return Stages.evaluate(st, { balance: 11340 }).verdict === "funded";
  })());

check("a ladder is cleaned on the way in - no zero targets, no endless list",
  (() => {
    const messy = [{ target: 0 }, { target: -3 }, { target: "4.5", name: "x" }, null]
      .concat(Array.from({ length: 20 }, () => ({ target: 1 })));
    const out = Stages.normalise(messy);
    return out.length === 8 && out[0].target === 4.5 && out.every((s) => s.target > 0);
  })());

check("the announcement fires on the change and not on every snapshot",
  (() => {
    const before = { verdict: "running", index: 0, stages: [{ state: "running" }] };
    const after = { verdict: "funded", index: 1, stages: [{ state: "passed" }] };
    return Stages.announce(before, after) === "funded"
      && Stages.announce(after, after) === null;
  })(),
  "confetti driven by state instead of by change throws itself all week");

check("the desk stores what it has already announced",
  /told: String\(raw\.told \|\| ""\)/.test(APP) && /if \(told === seal\) return;/.test(APP));

check("the settings page carries the ladder, and binds it",
  /function propStagesHtml\(\)/.test(APP) && /bindPropStages\(\);/.test(APP)
  && /\$\{propStagesHtml\(\)\}/.test(APP));

check("typing in a stage name does not rebuild the field under the caret",
  /commit\(\{ \.\.\.st, stages \}, false\);/.test(APP),
  "a text box that repaints on every keystroke cannot be typed into");

check("a pass celebrates and a failure does not",
  (() => {
    const at = APP.indexOf("function showPropStageModal(");
    const body = APP.slice(at, at + 2200);
    return /const good = kind !== "failed";/.test(body)
      && /good\s*\n?\s*\? `<div class="pst-confetti"/.test(body)
      && /icon\(good \? "smile" : "frown"\)/.test(body);
  })(),
  "losing an account must not be dressed up");

check("the confetti is markup with an end, not a render loop",
  /\.pst-confetti > i\{/.test(APPCSS.replace(/\s*\n\s*/g, ""))
  && /@media \(prefers-reduced-motion:reduce\)\{[\s\S]{0,200}\.pst-confetti\{display:none\}/
    .test(APPCSS.replace(/\s*\n\s*/g, "")),
  "a particle canvas on a desk that never reloads is a loop left running");

check("the takeover is built on the shell the lock and the update already use",
  /host\.className = "ovr pst-ovr"/.test(APP) && /\.pst-ovr\{--ovr-tone/.test(APPCSS.replace(/\s*\n\s*/g, "")));

check("every stage string is in all three packs",
  (() => {
    const keys = ["stages", "stages_hint", "stages_track", "stage_add", "stage_n",
      "passed_title", "won_title", "lost_title", "lost_body", "stages_restart"];
    const missing = [];
    for (const [code, d] of PACKS) {
      for (const k of keys) if (!d.prop || !d.prop[k]) missing.push(`${code}.prop.${k}`);
    }
    if (missing.length) console.log("       " + missing.join(", "));
    return missing.length === 0;
  })());

check("the Persian pack is translated, not copied",
  (() => {
    const en = PACKS.find(([c]) => c === "en")[1].prop;
    const fa = PACKS.find(([c]) => c === "fa")[1].prop;
    return ["stages", "won_title", "lost_title"].every((k) => fa[k] && fa[k] !== en[k]);
  })());

/* ─────────────────── 7. the backtest ─────────────────── */
section("The same ladder, replayed");

check("a prop backtest draws the stages with a bar each",
  /function btPropStages\(bt, pr\)/.test(APP)
  && /propLadderHtml\(Number\(pr\.total_move_pct\), Boolean\(pr\.locked\)\)/.test(APP),
  /* The ladder moved into the prop panel itself, which is what both a
     running replay and a finished report draw - see
     tests/prop-ladder-live-and-sessions.test.cjs. Mounted only in the
     report, as it was when this check was written, it could never be
     live, which is what the trader reported. */);

check("the gain is spent down the ladder, not compared to every rung at once",
  (() => {
    /* The walk moved into prop-stages.js when the backtest gained a
       high-water mark, so it is now asked of the function rather than
       of the markup that calls it. */
    const lib = require("../apps/web/js/prop-stages.js");
    const read = lib.replay(10, [{ name: "a", target: 8 }, { name: "b", target: 5 }], null);
    return read.stages[0].state === "passed" && read.stages[1].state === "running"
      && Math.abs(read.stages[1].got - 2) < 1e-9;
  })(),
  "phase two does not start until phase one is banked");

check("a run with no reported gain draws nothing at all",
  /if \(gain === null\) return "";/.test(APP),
  "a ladder measured against a number the engine never reported is decoration");

check("a breach fails the running stage and leaves the banked ones alone",
  (() => {
    const lib = require("../apps/web/js/prop-stages.js");
    const read = lib.replay(10, [{ name: "a", target: 8 }, { name: "b", target: 5 }], { dead: true });
    return read.stages[0].state === "passed" && read.stages[1].state === "failed";
  })());

check("a passed rung is green and a failed one is not",
  (() => {
    const flat = APPCSS.replace(/\s*\n\s*/g, "");
    return /\.pst-row\.is-passed \.pst-bar > i\{background:var\(--ok/.test(flat)
      && /\.pst-row\.is-failed \.pst-bar > i\{background:var\(--bad/.test(flat);
  })());

/* ─────────────────── 8. the update spinner ─────────────────── */
section("The ring around the update icon stops wobbling");

check("the spinner is a circle, not a rotating rounded square",
  (() => {
    const flat = APPCSS.replace(/\s*\n\s*/g, "");
    const m = /\.upd-install-spin\{([^}]*)\}/.exec(flat);
    return m && /border-radius:50%/.test(m[1]) && !/border-radius:inherit/.test(m[1]);
  })(),
  "a rounded rectangle is not symmetric under rotation, so the coloured arc "
  + "changed length as it travelled - which is what was reported as broken");

check("the arc runs on a visible track rather than on nothing",
  /\.upd-install-spin\{[^}]*border:2px solid rgb\(var\(--ovr-tone-rgb/
    .test(APPCSS.replace(/\s*\n\s*/g, "")));

check("it is still centred on the mark in a right-to-left desk",
  /html\[dir="rtl"\] \.upd-install-spin\{margin:/.test(APPCSS.replace(/\s*\n\s*/g, "")));

/* ─────────────────── wiring ─────────────────── */
section("The desk actually loads it");

check("prop-stages.js is on the page, before app.js",
  (() => {
    const a = HTML.indexOf("js/prop-stages.js");
    const b = HTML.indexOf("js/app.js");
    return a > 0 && b > a;
  })());

check("every file touched here carries a fresh cache stamp",
  (() => {
    const want = { "app.js": 320, "app.css": 288, "chart.css": 245, "chart-tools.js": 247, "charts.js": 249, "chart-series.js": 97 };
    for (const [file, was] of Object.entries(want)) {
      const m = new RegExp(file.replace(".", "\\.") + "\\?v=desk(\\d+)").exec(HTML);
      if (!m || Number(m[1]) <= was) { console.log("       " + file + " is still at " + (m ? m[1] : "none")); return false; }
    }
    return true;
  })());

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
