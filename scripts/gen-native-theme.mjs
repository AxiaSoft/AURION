/* Generate the native theme from the stylesheet that already defines it.
 *
 * The native desk has to look like the desk, not like a careful imitation
 * of it. The temptation is to open app.css, read off the colours and type
 * them into XAML - and that works exactly once, until the next time anyone
 * touches a token and the two drift apart silently. There is no test that
 * catches "the native build is three shades out".
 *
 * So the tokens are not copied, they are COMPILED. :root and the light
 * theme block in apps/web/css/app.css remain the single source of truth for
 * the whole product, web and native alike, and this writes the XAML.
 *
 *   node scripts/gen-native-theme.mjs          # write
 *   node scripts/gen-native-theme.mjs --check  # verify, write nothing
 *
 * --check is what the test runs, so a token changed in CSS without
 * regenerating fails the suite rather than shipping a mismatched window.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* Paths are relative to the repository, not to whoever is calling: the
   parity harness imports this from a throwaway working directory. */
/* fileURLToPath, not URL.pathname: on Windows the latter hands back
   "/C:/..." and every path built on it is wrong. */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (p) => path.join(REPO, p);

const CSS_REL = "apps/web/css/app.css";
const CSS_PATH = at(CSS_REL);
const OUT_DIR = at("installer/window/Theme");

/* The glass is spread across four sheets, not one. */
const GLASS_REL = [
  "apps/web/css/app.css",
  "apps/web/css/themes.css",
  "apps/web/css/skins.css",
  "apps/web/css/chart.css",
];
const GLASS_SHEETS = GLASS_REL.map(at);

/* ---------------------------------------------------------------- parsing */

/** Pull `--name: value;` pairs out of one declaration block. */
function readBlock(css, selector) {
  /* The sheet is append-only and a selector can appear many times; the
     tokens live in the one block that actually declares them. Take the
     first block for this selector that contains a custom property. */
  const re = new RegExp(
    selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}",
    "g",
  );
  let m;
  while ((m = re.exec(css))) {
    const body = m[1];
    if (!/--[\w-]+\s*:/.test(body)) continue;
    const out = new Map();
    for (const d of body.split(";")) {
      const i = d.indexOf(":");
      if (i < 0) continue;
      const k = d.slice(0, i).trim();
      if (!k.startsWith("--")) continue;
      out.set(k, d.slice(i + 1).trim());
    }
    return out;
  }
  return new Map();
}

/* -------------------------------------------------------------- resolving */

/** Expand var(--x, fallback) until nothing is left to expand. */
function expand(value, tokens, seen = new Set()) {
  let v = value;
  for (let pass = 0; pass < 12 && v.includes("var("); pass++) {
    v = v.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g,
      (_, name, fallback) => {
        if (seen.has(name)) return fallback ?? "";
        const t = tokens.get(name);
        if (t === undefined) return fallback ?? "";
        return t;
      });
  }
  return v.trim();
}

const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(n)));
const hex2 = (n) => clamp255(n).toString(16).padStart(2, "0").toUpperCase();

/** CSS colour -> #AARRGGBB, or null when the value is not a colour. */
function toArgb(value) {
  const v = value.trim();

  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) return "#FF" + m[1].toUpperCase();

  m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) {
    const [r, g, b] = m[1].split("");
    return ("#FF" + r + r + g + g + b + b).toUpperCase();
  }

  m = /^#([0-9a-f]{8})$/i.exec(v);
  if (m) {
    /* CSS is #RRGGBBAA, XAML is #AARRGGBB. */
    const s = m[1].toUpperCase();
    return "#" + s.slice(6, 8) + s.slice(0, 6);
  }

  /* rgba(r,g,b,a) and rgb(r,g,b) */
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (m) {
    const a = m[4] === undefined ? 1 : Number(m[4]);
    return "#" + hex2(a * 255) + hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3]);
  }

  /* The sheet's own idiom: rgb(<triplet> / <alpha>), where the triplet
     arrived from a token like --s5: 14 16 24. This is the form most of
     the glass is written in, so it is the one that matters most here. */
  m = /^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.%]+)\s*)?\)$/i.exec(v);
  if (m) {
    let a = 1;
    if (m[4] !== undefined) {
      a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
    }
    return "#" + hex2(a * 255) + hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3]);
  }

  /* A bare 'r g b' triplet is not a colour on its own - it is the raw
     material the rules above add alpha to - so it is deliberately not
     converted here. */
  return null;
}

/** A length token like 42px / 22px -> the number. */
function toLength(value) {
  const m = /^(-?[\d.]+)px$/.exec(value.trim());
  return m ? Number(m[1]) : null;
}

/* ------------------------------------------------------------------ names */

/** --accent-2 -> Accent2, --ctl-h -> CtlH */
function pascal(name) {
  return name
    .replace(/^--/, "")
    .split("-")
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}

/* ------------------------------------------------------------- generation */

const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function buildDictionary(tokens, { theme }) {
  const colours = [];
  const lengths = [];

  for (const [name, raw] of tokens) {
    const value = expand(raw, tokens, new Set([name]));
    const argb = toArgb(value);
    if (argb) {
      colours.push({ key: pascal(name), argb, from: name, css: value });
      continue;
    }
    const len = toLength(value);
    if (len !== null) lengths.push({ key: pascal(name), len, from: name });
  }

  colours.sort((a, b) => a.key.localeCompare(b.key));
  lengths.sort((a, b) => a.key.localeCompare(b.key));

  const lines = [];
  lines.push(`<?xml version="1.0" encoding="utf-8"?>`);
  lines.push(`<!--`);
  lines.push(`    GENERATED FILE - do not edit by hand.`);
  lines.push(``);
  lines.push(`    Written by scripts/gen-native-theme.mjs from the ${theme} tokens in`);
  lines.push(`    ${CSS_REL}, which stays the single source of truth for the`);
  lines.push(`    product's appearance. Edit the stylesheet and run:`);
  lines.push(``);
  lines.push(`        node scripts/gen-native-theme.mjs`);
  lines.push(``);
  lines.push(`    tests/native-theme.test.js fails if this file and the stylesheet`);
  lines.push(`    disagree, so the native window cannot quietly drift out of step`);
  lines.push(`    with the desk.`);
  lines.push(`-->`);
  lines.push(`<ResourceDictionary`);
  lines.push(`    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"`);
  lines.push(`    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"`);
  lines.push(`    xmlns:sys="clr-namespace:System;assembly=mscorlib">`);
  lines.push(``);
  lines.push(`    <!-- Colours -->`);
  for (const c of colours) {
    lines.push(`    <Color x:Key="${c.key}Color">${c.argb}</Color>`);
  }
  lines.push(``);
  lines.push(`    <!-- The same colours as brushes, which is what controls bind to. -->`);
  for (const c of colours) {
    lines.push(
      `    <SolidColorBrush x:Key="${c.key}Brush" Color="{StaticResource ${c.key}Color}" />`,
    );
  }
  lines.push(``);
  lines.push(`    <!-- Metrics -->`);
  for (const l of lengths) {
    lines.push(`    <sys:Double x:Key="${l.key}">${l.len}</sys:Double>`);
  }
  lines.push(``);
  lines.push(`</ResourceDictionary>`);
  return lines.join("\n") + "\n";
}


/* ------------------------------------------------------------- the glass */

/* Every blurred surface in the product, compiled into the handful of
 * recipes it actually uses.
 *
 * There are seventy-odd backdrop-filter declarations in the sheets and
 * almost none of them are an independent decision: they are written as
 * `blur(calc(var(--blur, 18px) * N / 18))`, which is one base blur and a
 * ratio. Read that way the whole system collapses to a short list of
 * (blur, saturation) pairs - and a short list is portable to a
 * composition chain, where seventy hand-tuned values would not have
 * been.
 *
 * The native side does not get to invent its own numbers: it binds to
 * these, and they come from the stylesheet every time this runs.
 */

/** The base blur and the named steps built on it, read from the sheets.
 *
 * Every declaration block, not just :root, and the FIRST definition
 * wins. Both halves of that matter: --blur-sm/md/lg are declared on
 * html[data-skin][data-theme] rather than on :root, so a :root-only
 * scan loses them and every recipe built on them vanishes from the
 * table without anything failing; and a later skin may restate --sat,
 * which is a variant of the default rather than a replacement for it.
 */
function glassVars(sheets) {
  const vars = new Map();
  for (const css of sheets) {
    for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
      for (const d of m[1].split(";")) {
        const i = d.indexOf(":");
        if (i < 0) continue;
        const k = d.slice(0, i).trim();
        if (!k.startsWith("--")) continue;
        if (!vars.has(k)) vars.set(k, d.slice(i + 1).trim());
      }
    }
  }
  return vars;
}

/** `calc(var(--blur) * .45)` and friends -> a number of pixels. */
function lengthPx(expr, vars, depth = 0) {
  if (depth > 6) return null;
  let v = String(expr).trim();

  const varRe = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/;
  let m;
  while ((m = varRe.exec(v))) {
    const named = vars.get(m[1]);
    const chosen = named !== undefined ? named : (m[2] ?? "");
    v = v.slice(0, m.index) + "(" + chosen + ")" + v.slice(m.index + m[0].length);
  }

  /* calc() is a wrapper, not arithmetic: the brackets it leaves behind
     are the grouping, and a substituted token can bury one several
     levels down where matching it at the ends would miss it. */
  v = v.replace(/calc\s*\(/g, "(");

  /* Only the arithmetic the sheets actually use: a chain of * / + -
     over px lengths and bare numbers, with brackets kept so that
     grouping survives. */
  const cleaned = v.replace(/px\b/g, "");
  if (!/^[\s\d.*/+()-]+$/.test(cleaned)) return null;
  let n;
  try {
    // eslint-disable-next-line no-new-func
    n = Function(`"use strict";return (${cleaned});`)();
  } catch { return null; }
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** `140%` or `var(--sat)` -> 1.4 */
function satFactor(expr, vars) {
  let v = String(expr).trim();
  const m = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*)\s*)?\)/.exec(v);
  if (m) v = (vars.get(m[1]) ?? m[2] ?? "").trim();
  if (v.endsWith("%")) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? Math.round(n) / 100 : null;
  }
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** The argument of `name(...)`, counting brackets rather than guessing
 *  a depth: these values nest three deep - saturate(var(--sat)) is the
 *  shallow one, blur(calc(var(--blur, 18px) * 28 / 18)) is not. */
function fnArg(value, name) {
  const at = value.indexOf(name + "(");
  if (at < 0) return null;
  let depth = 0;
  for (let i = at + name.length; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") {
      depth--;
      if (depth === 0) return value.slice(at + name.length + 1, i);
    }
  }
  return null;
}

/** One key per recipe: Glass18Sat140, or Glass12 when there is no saturate. */
function glassKey(blur, sat) {
  const b = String(blur).replace(".", "p");
  return sat === null ? `Glass${b}` : `Glass${b}Sat${Math.round(sat * 100)}`;
}

function collectGlass(sheets) {
  const vars = glassVars(sheets);
  const recipes = new Map();
  let dropped = 0;

  for (const css of sheets) {
    const re = /(?:^|[;{\s])backdrop-filter\s*:\s*([^;}]+)/g;
    let m;
    while ((m = re.exec(css))) {
      const value = m[1].trim();
      if (/^none\b/i.test(value)) { dropped++; continue; }
      const blurExpr = fnArg(value, "blur");
      if (blurExpr === null) continue;
      const blur = lengthPx(blurExpr, vars);
      if (blur === null) continue;
      const satExpr = fnArg(value, "saturate");
      const sat = satExpr === null ? null : satFactor(satExpr, vars);
      const key = glassKey(blur, sat);
      const have = recipes.get(key);
      if (have) have.uses++;
      else recipes.set(key, { key, blur, sat, uses: 1 });
    }
  }

  const list = [...recipes.values()].sort((a, b) =>
    a.blur - b.blur || (a.sat ?? 0) - (b.sat ?? 0));
  return { list, dropped, base: lengthPx("var(--blur)", vars) };
}

function buildGlass(sheets) {
  const { list, dropped, base } = collectGlass(sheets);
  const lines = [];
  lines.push(`<?xml version="1.0" encoding="utf-8"?>`);
  lines.push(`<!--`);
  lines.push(`    GENERATED FILE - do not edit by hand.`);
  lines.push(``);
  lines.push(`    Every blurred surface in the product, reduced to the recipes it`);
  lines.push(`    actually uses. Written by scripts/gen-native-theme.mjs from the`);
  lines.push(`    backdrop-filter declarations in:`);
  lines.push(``);
  for (const f of GLASS_REL) lines.push(`        ${f}`);
  lines.push(``);
  lines.push(`    Base blur: ${base}px. ${list.length} recipes,`);
  lines.push(`    plus ${dropped} declarations that switch the glass off outright`);
  lines.push(`    (the fast performance mode and reduced-transparency), which the`);
  lines.push(`    native side honours by not composing the chain at all.`);
  lines.push(``);
  lines.push(`    Blur is a gaussian radius in device-independent pixels;`);
  lines.push(`    Saturation is the factor a SaturationEffect takes, and is absent`);
  lines.push(`    where the CSS has no saturate().`);
  lines.push(`-->`);
  lines.push(`<ResourceDictionary`);
  lines.push(`    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"`);
  lines.push(`    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"`);
  lines.push(`    xmlns:sys="clr-namespace:System;assembly=mscorlib">`);
  lines.push(``);
  lines.push(`    <sys:Double x:Key="GlassBaseBlur">${base}</sys:Double>`);
  lines.push(``);
  for (const r of list) {
    lines.push(`    <!-- ${r.uses} surface${r.uses === 1 ? "" : "s"} -->`);
    lines.push(`    <sys:Double x:Key="${r.key}Blur">${r.blur}</sys:Double>`);
    if (r.sat !== null) {
      lines.push(`    <sys:Double x:Key="${r.key}Saturation">${r.sat}</sys:Double>`);
    }
  }
  lines.push(``);
  lines.push(`</ResourceDictionary>`);
  return lines.join("\n") + "\n";
}

/* ------------------------------------------------------------- the skins */

/* The eleven themes, compiled the same way the two modes are.
 *
 * A theme in this product is not a colour scheme with a name: it is a
 * palette, six material numbers (how opaque a panel is, how present a
 * hairline, how far the blur reaches, how round the corners, how deep
 * the shadow, how lively the motion) and a photograph behind the lot.
 * The native desk shipped with one palette and no photograph, which is
 * most of why it did not look like the desk.
 *
 * Both halves come from the files the browser already reads:
 * themes.css for the palettes, js/themes.js for the knobs. Nothing is
 * retyped, so a theme edited for the web is a theme the window gets.
 */
const SKIN_IDS = [
  "glass", "frost", "neu", "clay", "aurora", "cyber",
  "minimal", "midnight", "ocean", "sunset", "mono",
];

/* AURION's own backdrop is the orb, not a photograph in the gallery. */
const SKIN_BG = {
  glass: ["assets/login-orb.png", "assets/login-orb-light.png"],
};

const THEMES_CSS_REL = "apps/web/css/themes.css";
const THEMES_JS_REL = "apps/web/js/themes.js";

/** The six knobs each theme nominates, read out of js/themes.js. */
function readKnobs() {
  const js = fs.readFileSync(at(THEMES_JS_REL), "utf8");
  const out = new Map();
  const re = /id:\s*"([a-z]+)",\s*accent:\s*"([a-z]+)"[\s\S]{0,400}?knobs:\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(js))) {
    const knobs = new Map();
    knobs.set("accent", m[2]);
    for (const pair of m[3].split(",")) {
      const [k, v] = pair.split(":").map((x) => (x || "").trim());
      if (k && v !== undefined && Number.isFinite(Number(v))) knobs.set(k, Number(v));
    }
    if (knobs.size) out.set(m[1], knobs);
  }
  return out;
}

function skinTokens(appCss, themesCss, skin, mode) {
  const tokens = new Map(readBlock(appCss, ":root"));
  for (const [k, v] of readBlock(themesCss, `html[data-skin="${skin}"]`)) tokens.set(k, v);
  if (mode === "light") {
    for (const [k, v] of readBlock(appCss, 'html[data-theme="light"]')) tokens.set(k, v);
    for (const [k, v] of readBlock(themesCss, `html[data-skin="${skin}"][data-theme="light"]`)) {
      tokens.set(k, v);
    }
  }
  return tokens;
}

/** One file naming every theme's material numbers and its wallpaper. */
function buildSkins(knobs) {
  const lines = [];
  lines.push(`<?xml version="1.0" encoding="utf-8"?>`);
  lines.push(`<!--`);
  lines.push(`    GENERATED FILE - do not edit by hand.`);
  lines.push(``);
  lines.push(`    Written by scripts/gen-native-theme.mjs from ${THEMES_JS_REL}`);
  lines.push(`    and ${THEMES_CSS_REL}. One entry per theme: the six material`);
  lines.push(`    numbers it nominates, and the picture it is read against.`);
  lines.push(`-->`);
  lines.push(`<ResourceDictionary`);
  lines.push(`    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"`);
  lines.push(`    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"`);
  lines.push(`    xmlns:sys="clr-namespace:System;assembly=mscorlib">`);
  lines.push(``);
  lines.push(`    <sys:String x:Key="SkinList">${SKIN_IDS.join(" ")}</sys:String>`);
  lines.push(``);
  for (const id of SKIN_IDS) {
    const k = knobs.get(id);
    if (!k) throw new Error(`js/themes.js names no knobs for the ${id} theme`);
    const name = id.charAt(0).toUpperCase() + id.slice(1);
    const [dark, light] = SKIN_BG[id] || [`assets/bg/${id}-dark.jpg`, `assets/bg/${id}-light.jpg`];
    lines.push(`    <!-- ${id} -->`);
    for (const knob of ["surface", "border", "blur", "radius", "shadow", "motion"]) {
      const key = name + knob.charAt(0).toUpperCase() + knob.slice(1);
      lines.push(`    <sys:Double x:Key="${key}">${k.get(knob)}</sys:Double>`);
    }
    /* Which of the twenty accents this theme asks for. The accent
       is not in the palette: the stylesheet derives it, and the
       window has the same twenty names in Accents.cs. */
    lines.push(`    <sys:String x:Key="${name}Accent">${k.get("accent")}</sys:String>`);
    lines.push(`    <sys:String x:Key="${name}BgDark">${dark}</sys:String>`);
    lines.push(`    <sys:String x:Key="${name}BgLight">${light}</sys:String>`);
    lines.push(``);
  }
  lines.push(`</ResourceDictionary>`);
  return lines.join("\n") + "\n";
}

/* ---------------------------------------------------------------- the run */

function main() {
  const check = process.argv.includes("--check");
  const css = fs.readFileSync(CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  const root = readBlock(css, ":root");
  if (root.size === 0) throw new Error(":root defines no tokens - has the sheet moved?");

  /* The light theme restates a subset; everything it does not restate is
     inherited from :root, so the light dictionary is the merge. Getting
     this wrong would leave the light window with dark panels. */
  const lightOnly = readBlock(css, 'html[data-theme="light"]');
  const light = new Map(root);
  for (const [k, v] of lightOnly) light.set(k, v);

  const sheets = GLASS_SHEETS.map((f) =>
    fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));

  const files = {
    "Tokens.Dark.xaml": buildDictionary(root, { theme: "dark (:root)" }),
    "Tokens.Light.xaml": buildDictionary(light, { theme: 'light (html[data-theme="light"])' }),
    "Glass.xaml": buildGlass(sheets),
  };

  /* And one pair per theme. The default theme's pair is the two files
     above - glass IS the product's own palette - but it is written
     again under its own name so the loader has one rule rather than a
     special case. */
  const themesCss = fs.readFileSync(at(THEMES_CSS_REL), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const skin of SKIN_IDS) {
    const name = skin.charAt(0).toUpperCase() + skin.slice(1);
    for (const mode of ["dark", "light"]) {
      files[`Tokens.${name}.${mode === "dark" ? "Dark" : "Light"}.xaml`] =
        buildDictionary(skinTokens(css, themesCss, skin, mode), {
          theme: `${skin} ${mode} (html[data-skin="${skin}"])`,
        });
    }
  }

  files["Skins.xaml"] = buildSkins(readKnobs());

  let bad = 0;
  for (const [name, body] of Object.entries(files)) {
    const dest = path.join(OUT_DIR, name);
    const have = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : null;
    if (check) {
      if (have !== body) {
        bad++;
        console.log(`STALE  ${path.relative(REPO, dest)}`);
      }
      continue;
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(dest, body);
    const n = (body.match(/<Color /g) || []).length;
    const m = (body.match(/<sys:Double /g) || []).length;
    console.log(`wrote  ${path.relative(REPO, dest)}  (${n} colours, ${m} numbers)`);
  }

  if (check) {
    if (bad) {
      console.log(
        `\n${bad} generated file(s) do not match ${CSS_REL}.\n` +
          `Run: node scripts/gen-native-theme.mjs`,
      );
      process.exit(1);
    }
    console.log(`native theme is in step with ${CSS_REL}`);
  }
}

/* Importable as well as runnable.
 *
 * The parity harness compares what this computes from the stylesheet
 * with what the native loader reads back out of the generated XAML, so
 * it needs the functions - but importing a script that runs on import
 * would regenerate files underneath a test. Hence the guard. */
const RUN_DIRECTLY = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (RUN_DIRECTLY) main();

/** The sheets, comments stripped, as the other exports expect them. */
export function glassSheets() {
  return GLASS_SHEETS.map((f) =>
    fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));
}

/** Every colour of one theme, as the generator computes it: key -> #AARRGGBB. */
export function colourTable(theme) {
  const css = fs.readFileSync(CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const root = readBlock(css, ":root");
  const tokens = new Map(root);
  if (theme === "light") {
    for (const [k, v] of readBlock(css, 'html[data-theme="light"]')) tokens.set(k, v);
  }
  const out = {};
  for (const [name, raw] of tokens) {
    const argb = toArgb(expand(raw, tokens, new Set([name])));
    if (argb) out[pascal(name)] = argb;
  }
  return out;
}

export { collectGlass, GLASS_SHEETS };
