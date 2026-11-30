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

const CSS_PATH = "apps/web/css/app.css";
const OUT_DIR = "installer/window/Theme";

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
  lines.push(`    ${CSS_PATH}, which stays the single source of truth for the`);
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

  const files = {
    "Tokens.Dark.xaml": buildDictionary(root, { theme: "dark (:root)" }),
    "Tokens.Light.xaml": buildDictionary(light, { theme: 'light (html[data-theme="light"])' }),
  };

  let bad = 0;
  for (const [name, body] of Object.entries(files)) {
    const dest = path.join(OUT_DIR, name);
    const have = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : null;
    if (check) {
      if (have !== body) {
        bad++;
        console.log(`STALE  ${dest}`);
      }
      continue;
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(dest, body);
    const n = (body.match(/<Color /g) || []).length;
    const m = (body.match(/<sys:Double /g) || []).length;
    console.log(`wrote  ${dest}  (${n} colours, ${m} metrics)`);
  }

  if (check) {
    if (bad) {
      console.log(
        `\n${bad} generated file(s) do not match ${CSS_PATH}.\n` +
          `Run: node scripts/gen-native-theme.mjs`,
      );
      process.exit(1);
    }
    console.log(`native theme is in step with ${CSS_PATH}`);
  }
}

main();
