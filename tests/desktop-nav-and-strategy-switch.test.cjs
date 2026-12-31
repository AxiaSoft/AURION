"use strict";

/*
 * The desktop rail must collapse to usable icons rather than disappear, while
 * the centred Strategies/Indicators switch stays a solid Desk control. These
 * are structural/material contracts; they deliberately do not depend on a
 * browser screenshot.
 *
 *     node tests/desktop-nav-and-strategy-switch.test.cjs
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const app = read("apps/web/js/app.js");
const css = read("apps/web/css/app.css");
const themes = read("apps/web/css/themes.css");
const index = read("apps/web/index.html");

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    const note = fn();
    pass++;
    console.log("PASS  " + name + (note ? "  — " + note : ""));
  } catch (err) {
    fail++;
    console.log("FAIL  " + name + "  — " + err.message);
  }
}

function between(source, start, end) {
  const at = source.indexOf(start);
  if (at < 0) throw new Error("missing " + start);
  const stop = source.indexOf(end, at + start.length);
  if (stop < 0) throw new Error("missing end marker " + end);
  return source.slice(at, stop);
}

check("the desktop control persists a collapsed icon rail independently of the mobile drawer", () => {
  if (!/const NAV_COLLAPSED_KEY = "aurion\.nav\.collapsed"/.test(app)) {
    throw new Error("there is no persisted desktop rail preference");
  }
  if (!/function setDesktopNavCollapsed\(collapsed, remember\)/.test(app)) {
    throw new Error("the desktop rail has no dedicated collapse path");
  }
  if (!/desk\.classList\.toggle\("nav-collapsed", on\)/.test(app)) {
    throw new Error("the desktop collapse class is never applied");
  }
  if (!/localStorage\.setItem\(NAV_COLLAPSED_KEY, on \? "1" : "0"\)/.test(app)) {
    throw new Error("the chosen rail width is not remembered");
  }
  if (!/if \(isCompactNav\(\)\) \{[\s\S]{0,220}?setMenu\(!desk\.classList\.contains\("menu-open"\)\)/.test(app) ||
      !/else \{[\s\S]{0,180}?setDesktopNavCollapsed\(!desk\.classList\.contains\("nav-collapsed"\)\)/.test(app)) {
    throw new Error("the menu control does not choose the proper mobile or desktop action");
  }
  return "drawer on compact; icon rail on desktop";
});

check("a collapsed desktop rail keeps destination icons available and labels only are removed", () => {
  const rail = between(css, "@media (min-width:1201px){", ".ind-spec .ind-kv");
  if (!/#desk\.nav-collapsed\{--nav:72px\}/.test(rail)) {
    throw new Error("the collapsed desktop rail does not reserve its icon width");
  }
  if (!/#desk\.nav-collapsed \.nav button\{[\s\S]*?inline-size:48px[\s\S]*?justify-content:center/.test(rail)) {
    throw new Error("collapsed destinations are not real icon-sized buttons");
  }
  if (!/#desk\.nav-collapsed \.nav button span\{display:none\}/.test(rail)) {
    throw new Error("the collapsed rail does not hide only labels");
  }
  if (/\.nav\{display:none/.test(rail)) {
    throw new Error("the desktop rail itself is hidden instead of remaining selectable");
  }
  if (!/title="\$\{label\.replace/.test(app)) {
    throw new Error("icon-only destinations no longer retain their native label tooltip");
  }
  return "72px rail, 48px destination targets";
});

check("desktop rail feedback is one-shot hover, press, and selection motion", () => {
  const motion = between(themes, "/* A rail item answers", "/* The tab underline travels");
  if (!/@media \(min-width:1201px\) and \(hover:hover\)/.test(motion)) {
    throw new Error("desktop-only hover treatment is missing");
  }
  if (!/\.nav button:hover[\s\S]*?transform:translateX\(4px\)/.test(motion) ||
      !/html\[dir="rtl"\][\s\S]*?transform:translateX\(-4px\)/.test(motion)) {
    throw new Error("hover does not move in the reading direction");
  }
  if (!/\.nav button:active[\s\S]*?scale\(\.975\)[\s\S]*?inset/.test(motion)) {
    throw new Error("a pressed rail item has no inset response");
  }
  if (!/animation:navTabSettle/.test(motion) || !/@keyframes navTabSettle/.test(motion)) {
    throw new Error("a selected destination has no one-shot settle");
  }
  if (/infinite/.test(motion)) {
    throw new Error("the rail is running a permanent animation");
  }
  if (!/prefers-reduced-motion:reduce[\s\S]*?\.nav button[\s\S]*?animation:none/.test(motion)) {
    throw new Error("rail motion ignores reduced-motion preference");
  }
  return "no idle animation";
});

check("the Strategies and Indicators switch is solid Desk material, not an animated glass wash", () => {
  const strip = between(css, ".st-tabs-wrap", ".ind-spec .ind-kv");
  if (!/background:linear-gradient\(145deg,rgb\(var\(--s5\)\),rgb\(var\(--s3\)\)\)/.test(strip)) {
    throw new Error("the switch no longer uses the Desk surface ramp");
  }
  if (/stTabAmbient|stTabGlow|animation:[^;}]*infinite/.test(strip)) {
    throw new Error("the switch still contains a permanent ambient or underline animation");
  }
  if (!/\.st-seg button:active\{[^}]*scale\(\.975\)[^}]*inset/.test(strip)) {
    throw new Error("the switch has no pressed inset response");
  }
  if (!/@keyframes stTabSelect\{[^}]*translate3d\(-8px/.test(strip) ||
      !/@keyframes stTabSelectRtl\{[^}]*translate3d\(8px/.test(strip)) {
    throw new Error("the selected switch side does not settle horizontally in both directions");
  }
  const activeLine = /\.st-seg button\.on::after\{([^}]*)\}/.exec(strip);
  if (!activeLine || /animation\s*:/.test(activeLine[1])) {
    throw new Error("the active underline still animates continuously");
  }
  return "solid surface and one-shot selection";
});

check("the changed Desk assets have fresh cache addresses", () => {
  for (const token of ["css/app.css?v=desk303", "css/themes.css?v=desk208", "js/app.js?v=desk359"]) {
    if (!index.includes(token)) throw new Error("missing " + token);
  }
  return "three changed assets";
});

console.log(`\ndesktop-nav-and-strategy-switch: ${fail ? fail + " of " + (pass + fail) + " checks FAILED" : pass + " checks passed"}`);
process.exitCode = fail ? 1 : 0;
