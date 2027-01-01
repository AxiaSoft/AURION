/*
 * AURION interaction polish contract.
 *
 * The desk is mostly rendered at runtime, so this keeps the cross-cutting
 * guarantees that would otherwise be easy to undo while changing a view:
 * custom (not browser) tooltips, one safe blob lifecycle for every
 * desk-owned file, and physical previous/next controls in RTL as well as LTR.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const json = (p) => JSON.parse(read(p));

const APP = read("apps/web/js/app.js");
const API = read("apps/web/js/api.js");
const I18N = read("apps/web/js/i18n.js");
const CAL = read("apps/web/js/calendar.js");
const DT = read("apps/web/js/datetime.js");
const CSS = read("apps/web/css/app.css");
const THEMES = read("apps/web/css/themes.css");
const PACKS = ["en", "fa", "ar"].map((lang) => [lang, json(`lang/${lang}.json`)]);

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log("ok   " + name);
  else { failed += 1; console.error("FAIL " + name + (detail ? " — " + detail : "")); }
}
function part(src, from, to) {
  const start = src.indexOf(from);
  const end = to ? src.indexOf(to, start + from.length) : src.length;
  return start < 0 ? "" : src.slice(start, end < 0 ? src.length : end);
}

console.log("\nAURION tooltips");
check("a delegated AURION tooltip owns dynamically rendered titles",
  /function initAurionTooltips\(\)/.test(APP)
  && /new MutationObserver/.test(APP)
  && /attributeFilter: \["title", "data-aurion-tooltip"\]/.test(APP)
  && /el\.removeAttribute\("title"\)/.test(APP));
check("tooltip text is translated instead of returning to native title bubbles",
  /setAttribute\("data-aurion-tooltip", text\)/.test(I18N)
  && /el\.removeAttribute\("title"\)/.test(I18N));
check("tooltips expose an accessible relationship and dismiss on Escape",
  /setAttribute\("role", "tooltip"\)/.test(APP)
  && /aria-describedby/.test(APP)
  && /ev\.key === "Escape"/.test(APP));
check("a pointer hint needs one real second of hover and clears immediately",
  /const AURION_TOOLTIP_DELAY = 1000;/.test(APP)
  && /document\.addEventListener\("pointermove"/.test(APP)
  && /schedulePointer\(el\)/.test(APP)
  && /!el\.isConnected \|\| !el\.matches\(":hover"\)/.test(APP)
  && /document\.addEventListener\("pointerout"[\s\S]{0,400}next !== el\) hide\(\)/.test(APP)
  && /keyboardFocus = false;[\s\S]{0,120}hide\(\);/.test(APP)
  && /if \(!keyboardFocus\) return;/.test(APP)
  && !/document\.addEventListener\("pointerover"/.test(APP));
check("header and rail labels share one borderless, arrowless shape",
  /:where\(\.aurion-tooltip,\.nav-hover-label\)\{[\s\S]{0,650}border:0[\s\S]{0,650}transition:none/.test(CSS)
  && /\.aurion-tooltip::after\{content:none;display:none\}/.test(CSS)
  && !/aurionTipIn|aurion-tip-arrow/.test(CSS));
check("the tooltip is viewport-clamped and direction-aware",
  /Math\.max\(edge, Math\.min\(window\.innerWidth - w - edge/.test(APP)
  && /getComputedStyle\(el\)\.direction === "rtl"/.test(APP)
  && /:where\(\.aurion-tooltip,\.nav-hover-label\)\{[\s\S]{0,500}position:fixed/.test(CSS)
  && /max-inline-size:min\(320px,calc\(100vw - 20px\)\)/.test(CSS)
  && /@media \(pointer:coarse\)\{\.aurion-tooltip/.test(CSS));

console.log("\nAURION downloads");
check("one attached-anchor helper owns all blob URLs and delayed revocation",
  /saveBlob\(blob, filename, opts\)/.test(API)
  && /document\.body\.appendChild\(a\)/.test(API)
  && /a\.click\(\)/.test(API)
  && /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), wait\)/.test(API));
check("Expert and both PDFs use the shared blob hand-off",
  /function bindExpertsCard\(\)[\s\S]{0,1500}saveAurionDownload\(blob, file\)/.test(APP)
  && /async function btExportPdf[\s\S]{0,1400}saveAurionDownload\(blob, file, note\)/.test(APP)
  && /async function historyExportPdf[\s\S]{0,1100}saveAurionDownload\(blob, file\)/.test(APP));
check("the three flows show one branded busy state and download receipt",
  /function startAurionDownload/.test(APP)
  && /aurion-download-spin/.test(APP)
  && /variant: "download"/.test(APP)
  && /\.toast\.is-download/.test(CSS));
check("the established filenames are unchanged",
  /AurionBridge\.mq5/.test(APP)
  && /aurion-backtest-\$\{\(bt\.symbol \|\| "run"\)\}-\$\{new Date\(\)\.toISOString\(\)\.slice\(0, 10\)\}\.pdf/.test(APP)
  && /aurion-history-\$\{new Date\(\)\.toISOString\(\)\.slice\(0, 10\)\}\.pdf/.test(APP));
check("download feedback is present in all shipped languages",
  PACKS.every(([, p]) => p.download && ["preparing", "ready", "failed"].every((k) => typeof p.download[k] === "string")));

console.log("\nRTL previous and next controls");
const gates = part(APP, "function gateHtml()", "function patchGate()");
const slider = part(APP, "function chartSliderHtml", "function paintChartSlider");
check("sliders use physical SVG chevrons instead of bidi glyphs",
  /arrowLeft:/.test(APP) && /arrowRight:/.test(APP)
  && /icon\("arrowLeft"\)/.test(gates) && /icon\("arrowRight"\)/.test(gates)
  && /icon\("arrowLeft"\)/.test(slider) && /icon\("arrowRight"\)/.test(slider)
  && !/[‹›]/.test(gates + slider));
check("the date picker uses the same left/right SVG geometry",
  /data-dt-step="-1"[\s\S]{0,500}polyline points="14\.5,5\.5 8,12 14\.5,18\.5"/.test(DT)
  && /data-dt-step="1"[\s\S]{0,500}polyline points="9\.5,5\.5 16,12 9\.5,18\.5"/.test(DT)
  && !/&#8249;|&#8250;|[‹›]/.test(DT));
check("the calendar uses non-mirrored physical paths and translated tips",
  /side === "start" \? "M15 5 8 12l7 7" : "M9 5l7 7-7 7"/.test(CAL)
  && /data-aurion-tooltip="\$\{esc\(t\("calendar\.prev"\)\)\}"/.test(CAL)
  && /data-aurion-tooltip="\$\{esc\(t\("calendar\.next"\)\)\}"/.test(CAL));
check("RTL layout places previous left and next right without flipping the SVGs",
  /html\[dir="rtl"\] \.chart-slider,[\s\S]{0,120}html\[dir="rtl"\] \.dt-head \{ flex-direction: row-reverse \}/.test(CSS)
  && !/cal-arrow svg\{transform:scaleX\(-1\)\}/.test(CSS)
  && !/\.dt-nav\{ transform:scaleX\(-1\) \}/.test(THEMES));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exitCode = 1;
} else {
  console.log("\naurion-ui-polish: all checks passed");
}
