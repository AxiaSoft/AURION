/**
 * Three reports, three fixes.
 *
 *   1. The challenge ladder did not move while a prop backtest was
 *      running. It was built into the finished report only, and the
 *      figure it read did not exist until the run ended.
 *   2. A Trading Sessions indicator, which the desk did not have.
 *   3. The prop card on the command centre was headed with the risk
 *      settings' title, which is about lot size and belongs to the
 *      desk, not to the firm — and it did not show the stages.
 *
 *     node tests/prop-ladder-live-and-sessions.test.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const APP = read("apps/web/js/app.js");
const CHARTS = read("apps/web/js/charts.js");
const TOOLS = read("apps/web/js/chart-tools.js");
const PACKS = ["en", "fa", "ar"].map((c) => [c, JSON.parse(read(`lang/${c}.json`))]);

const Series = require("../apps/web/js/chart-series.js");

let n = 0, bad = 0;
const check = (name, cond, why) => {
  n += 1;
  if (cond) { console.log("  ok   " + name); return; }
  bad += 1;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};
const fn = (sig) => {
  const at = APP.indexOf(sig);
  if (at < 0) return "";
  /* To the next top-level function, which is close enough to a body
     for the questions asked here. */
  const next = APP.indexOf("\nfunction ", at + sig.length);
  return APP.slice(at, next < 0 ? at + 4000 : next);
};

console.log("\n1. The ladder, live");

check("the gain is read from the engine's own running figure first",
  (() => {
    const body = fn("function btGainPct(bt, pr)");
    return /pr && pr\.total_move_pct/.test(body)
      && body.indexOf("total_move_pct") < body.indexOf("metrics");
  })(),
  "metrics.net does not exist until the run ends, so a ladder reading it had "
  + "nothing to draw until there was nothing left to watch");

check("...and that field is one the engine actually reports, on every bar",
  (() => {
    const py = read("engine/aurion/prop/replay.py");
    const at = py.indexOf("def live(");
    return /"total_move_pct": round\(self\.total_move_pct, 2\)/.test(py)
      && at > 0 && py.indexOf("total_move_pct", at) > at;
  })(),
  "a desk field with no engine behind it is a bar that never fills");

check("the ladder is inside the prop panel, which both the run and the report draw",
  (() => {
    const body = fn("function btPropGauges(pr)");
    return /propLadderHtml\(Number\(pr\.total_move_pct\), Boolean\(pr\.locked\)\)/.test(body)
      && /id="bt-prop-live"/.test(body);
  })(),
  "built into the report alone is exactly why it was not live");

check("the finished report no longer draws a second copy of it",
  (() => {
    const body = fn("function btPropVerdict(bt)");
    return !/btPropStages\(/.test(body);
  })(),
  "two ladders in one result is two things to keep in step");

check("between snapshots the rows are updated, not rebuilt",
  (() => {
    const body = fn("function paintPropLadder(host, gain, dead)");
    return /bar\.style\.setProperty\("--w"/.test(body)
      && /row\.classList\.toggle/.test(body)
      && !/innerHTML = propLadderHtml/.test(body);
  })(),
  "rebuilding twice a second restarts the width transition, so a filling bar flicks");

check("...and the repaint is actually called on each snapshot",
  /paintPropLadder\(host, Number\(pr\.total_move_pct\), Boolean\(pr\.locked\)\);/
    .test(fn("function paintPropGauges(box, pr)")));

check("a ladder whose stage count changed is rebuilt once rather than mismatched",
  /if \(rows\.length !== st\.stages\.length\)/.test(fn("function paintPropLadder(host, gain, dead)")),
  "the trader can edit the stages in another tab while a run is going");

check("a run that has not reported a gain yet draws nothing",
  /if \(!Number\.isFinite\(gain\)\) return "";/.test(fn("function propLadderHtml(gain, dead)")),
  "a row of empty bars is a measurement nobody took");

check("one rung is one function, used by all three places a ladder appears",
  (() => {
    const row = APP.indexOf("function propLadderRowHtml(");
    const uses = (APP.match(/propLadderRowHtml\(/g) || []).length;
    return row > 0 && uses >= 3;
  })());

check("a passed rung is green, a failed one is not, and the bar carries its width",
  (() => {
    const body = fn("function propLadderRowHtml(i, name, target, got, state)");
    return /class="pst-row is-\$\{state\}/.test(body) && /--w:\$\{pct\}%/.test(body);
  })());

check("the bar says its reading out loud",
  /role="img" aria-label="\$\{esc\(label\)\} \$\{fmt\(pct, 0\)\}%"/.test(APP),
  "a progress bar with no text is a coloured rectangle to anyone using a reader");

console.log("\n2. Trading sessions");

check("the indicator exists, in a group of its own",
  Boolean(Series.INDICATOR_BY_ID.sessions)
  && /\{ id: "sessions", label: "Sessions" \}/.test(TOOLS));

check("it marks three sessions and nothing else",
  (() => {
    const def = Series.INDICATOR_BY_ID.sessions;
    return def.plots.length === 3
      && def.plots.every((p) => p.kind === "zone")
      && def.plots.map((p) => p.key).join(",") === "asia,london,newyork";
  })());

check("each band lights only inside its own hours",
  (() => {
    const rows = Array.from({ length: 48 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 0, 1 + Math.floor(i / 24), i % 24)).toISOString(),
      o: 1, h: 1, l: 1, c: 1, v: 1,
    }));
    const def = Series.INDICATOR_BY_ID.sessions;
    const out = def.calc(rows, def.params);
    return out.asia[3] === 1 && out.asia[12] === 0
      && out.london[8] === 1 && out.london[3] === 0
      && out.newyork[14] === 1 && out.newyork[3] === 0;
  })());

check("the overlap is drawn as an overlap, not resolved to one winner",
  (() => {
    const rows = [{ t: "2026-01-01T14:00:00Z", o: 1, h: 1, l: 1, c: 1, v: 1 }];
    const def = Series.INDICATOR_BY_ID.sessions;
    const out = def.calc(rows, def.params);
    return out.london[0] === 1 && out.newyork[0] === 1;
  })(),
  "London and New York share four hours and those are the busiest of the day");

check("a session that wraps midnight still draws",
  Series.inWindow(23, 22, 4) && Series.inWindow(2, 22, 4) && !Series.inWindow(10, 22, 4),
  "Sydney and Tokyo straddle 00:00 UTC; a naive comparison draws no band at all for them");

check("a zero-length window is off rather than permanently on",
  !Series.inWindow(5, 9, 9));

check("a bar with no clock is in no session",
  (() => {
    const def = Series.INDICATOR_BY_ID.sessions;
    const out = def.calc([{ o: 1, h: 1, l: 1, c: 1, v: 1 }], def.params);
    return out.asia[0] === 0 && out.london[0] === 0 && out.newyork[0] === 0;
  })(),
  "Renko and line-break bars are timeless by construction");

check("the hours are editable, and midnight is a legal one",
  (() => {
    const def = Series.INDICATOR_BY_ID.sessions;
    return def.bounds && Object.keys(def.bounds).length === 6
      && Object.values(def.bounds).every((b) => b[0] === 0 && b[1] === 24);
  })(),
  "every other parameter on this desk is a bar count whose floor is 1");

check("the field reads that range instead of the hardcoded floor",
  /const bound = \(def\.bounds \|\| \{\}\)\[k\];/.test(TOOLS)
  && /const lo = bound \? bound\[0\]/.test(TOOLS));

check("...and so does the handler, or typing 0 snaps back to 1",
  (() => {
    const at = TOOLS.indexOf('const p = e.target.closest("[data-ind-param]");');
    const body = TOOLS.slice(at, at + 1600);
    return /bounds \|\| \{\}\)\[p\.dataset\.key\]/.test(body)
      && /Math\.min\(ceil, Math\.max\(floor, raw\)\)/.test(body);
  })());

check("the bands are painted BEHIND the candles",
  (() => {
    const a = CHARTS.indexOf("this.paintZoneIndicators(L);");
    const b = CHARTS.indexOf("this.paintSeries(L);", a);
    return a > 0 && b > a;
  })(),
  "painted with the other indicators it would be a sheet lying over the price, "
  + "the drawings and the position lines");

check("a run of bars is one box, not one per bar",
  (() => {
    /* The METHOD, not the call site that appears before it. */
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return /let from = -1;/.test(body) && (body.match(/ctx\.fill\(\)/g) || []).length === 1;
  })(),
  "abutting translucent boxes seam at every edge, so a nine-hour session reads as stripes");

/* And it is a box: "it must be drawn as a box, without taking the
   whole height". It was a lane along the top; asked for again since,
   the box is now around the candles of the session itself - bounded
   by that run's own high and low, which is still not the height of
   the chart and now says where the session was. */
check("a band does not take the whole height of the chart",
  (() => {
    const at = CHARTS.indexOf("  paintZoneIndicators(L) {");
    const body = CHARTS.slice(at, CHARTS.indexOf("  paintMainIndicators(L) {", at));
    return /L\.yOf\(hi\)/.test(body) && /L\.yOf\(lo\)/.test(body)
      && !/fillRect\(x0, top, w, height\)/.test(body);
  })(),
  "three full-height washes tint every candle, and the overlap twice");

check("the normal indicator pass skips a zone so it is not drawn twice",
  /if \(plot\.kind === "zone"\) return;/.test(CHARTS));

check("the third band has a colour of its own that is not a price colour",
  (() => {
    const at = CHARTS.indexOf('case "accent2"');
    return at > 0 && /case "accent2": return T\.accent \|\| T\.violet;/.test(CHARTS)
      && /up, down, gold, violet, accent, ok, bad,/.test(CHARTS);
  })(),
  "a band drawn in the up colour says the session is bullish, which it does not");

check("it is named and described in all three packs",
  (() => {
    const missing = [];
    for (const [code, d] of PACKS) {
      if (!d.chart.ind.sessions) missing.push(code + ".ind");
      if (!d.chart.ind_d.sessions) missing.push(code + ".ind_d");
      if (!d.chart.indgrp || !d.chart.indgrp.sessions) missing.push(code + ".indgrp");
      for (const k of ["asia_open", "london_close", "ny_open"]) {
        if (!d.chart.ind_p[k]) missing.push(`${code}.ind_p.${k}`);
      }
    }
    if (missing.length) console.log("       " + missing.join(", "));
    return missing.length === 0;
  })());

console.log("\n3. The prop card on the command centre");

check("it no longer borrows the risk settings' heading",
  (() => {
    const body = fn("function commandView(");
    const card = APP.slice(APP.indexOf('<section class="card ccx-risk sx-card">'),
      APP.indexOf('<section class="card ccx-risk sx-card">') + 900);
    return !/risk\.sec_limits/.test(card) && !/settings\.grp_protect_sub/.test(card)
      && /command\.prop_rules/.test(card) && /command\.prop_rules_sub/.test(card)
      && body !== undefined;
  })(),
  "nothing in that card is about lot size, and those limits are the firm's, not the desk's");

check("the new title says whose rules they are",
  PACKS.every(([, d]) => d.command.prop_rules && d.command.prop_rules_sub
    && d.command.prop_rules !== d.command.prop_rules_sub));

check("the Persian title is translated rather than copied",
  (() => {
    const en = PACKS.find(([c]) => c === "en")[1].command;
    const fa = PACKS.find(([c]) => c === "fa")[1].command;
    return fa.prop_rules !== en.prop_rules && fa.prop_rules_sub !== en.prop_rules_sub;
  })());

check("the stages are shown there too, when the trader is tracking a challenge",
  /\$\{commandPropLadder\(\)\}/.test(APP) && APP.includes("function commandPropLadder()"));

check("...and nothing at all when they are not",
  /if \(!now \|\| !now\.known \|\| !now\.stages\.length\) return "";/
    .test(fn("function commandPropLadder()")),
  "a ladder with no stages is a heading with nothing underneath");

check("the live ladder is drawn from the account, not from the backtest walker",
  (() => {
    const body = fn("function commandPropLadder()");
    return /now\.stages\.map/.test(body) && !/propLadderHtml\(/.test(body);
  })(),
  "a live account re-bases on every pass, so its gain is this stage's - feeding "
  + "that to the walker shows a funded account at the bottom of its own ladder");

check("the card keeps the rule between the gauges and the ladder",
  /\.ccx-stages \{ border-block-start/.test(read("apps/web/css/app.css")));

console.log(`\n${n} checks, ${n - bad} passed, ${bad} failed`);
if (bad) { console.log("FAIL"); process.exit(1); }
