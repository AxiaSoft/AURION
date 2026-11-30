/* The native window's theme must be the desk's theme.
 *
 * The whole point of generating installer/window/Theme/*.xaml from
 * apps/web/css/app.css is that nobody has to remember to keep them in
 * step. That only holds if something fails when they are not, so this is
 * that something.
 *
 * It deliberately does NOT trust the generator. Re-running the generator
 * and comparing its output to itself would pass even if its colour maths
 * were wrong. So the conversions are also recomputed here, independently,
 * straight from the stylesheet.
 */
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

let fails = 0;
const ok = (c, m, d) => {
  if (!c) { fails++; console.log("FAIL " + m + (d ? "  — " + d : "")); }
  else console.log("ok   " + m + (d ? "  — " + d : ""));
};

const CSS = fs.readFileSync("apps/web/css/app.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const DARK_PATH = "installer/window/Theme/Tokens.Dark.xaml";
const LIGHT_PATH = "installer/window/Theme/Tokens.Light.xaml";

/* ---------------------------------------------------------------- in step */

{
  let out = "", code = 0;
  try {
    out = execFileSync("node", ["scripts/gen-native-theme.mjs", "--check"], { encoding: "utf8" });
  } catch (e) {
    code = e.status ?? 1;
    out = (e.stdout || "") + (e.stderr || "");
  }
  ok(code === 0,
    "the generated theme matches the stylesheet it came from",
    code === 0 ? "gen-native-theme --check" : out.trim().split("\n").slice(0, 3).join(" / "));
}

const dark = fs.existsSync(DARK_PATH) ? fs.readFileSync(DARK_PATH, "utf8") : "";
const light = fs.existsSync(LIGHT_PATH) ? fs.readFileSync(LIGHT_PATH, "utf8") : "";
ok(dark.length > 0 && light.length > 0, "both theme dictionaries exist");

const keysOf = (xaml) =>
  new Set([...xaml.matchAll(/<Color x:Key="(\w+)Color">/g)].map((m) => m[1]));
const colourOf = (xaml, key) =>
  (new RegExp(`<Color x:Key="${key}Color">(#[0-9A-F]{8})<`).exec(xaml) || [])[1] || null;

{
  const d = keysOf(dark), l = keysOf(light);
  const missing = [...d].filter((k) => !l.has(k)).concat([...l].filter((k) => !d.has(k)));
  ok(missing.length === 0,
    "the two themes define exactly the same set of colours",
    missing.length ? "only in one: " + missing.join(", ") : `${d.size} each`);
}

/* --------------------------------------------- the conversions, recomputed */

/* Read a token straight out of :root, without the generator's help. */
function rootToken(name) {
  const block = /:root\s*\{([\s\S]*?)\}/.exec(CSS);
  const m = new RegExp("(?:^|;)\\s*" + name + "\\s*:\\s*([^;]+)").exec(block ? block[1] : "");
  return m ? m[1].trim() : null;
}

{
  /* A flat hex token should arrive opaque and unchanged. */
  const inkCss = rootToken("--ink");
  ok(colourOf(dark, "Ink") === "#FF" + String(inkCss).replace("#", "").toUpperCase(),
    "a plain hex token carries through opaque",
    `--ink ${inkCss} -> ${colourOf(dark, "Ink")}`);
}

{
  /* The sheet's own idiom, and the one the glass is written in:
     rgb(<triplet> / <alpha>) where the triplet came from another token.
     This is the conversion most likely to be wrong, so it is checked by
     doing the arithmetic here rather than by reading it back. */
  const glass = rootToken("--glass");                     // rgb(var(--s5) / .58)
  const tripleName = (/var\((--[\w-]+)\)/.exec(glass) || [])[1];
  const triple = rootToken(tripleName);                   // 14 16 24
  const alpha = Number((/\/\s*([\d.]+)\s*\)/.exec(glass) || [])[1]);
  const [r, g, b] = String(triple).trim().split(/\s+/).map(Number);
  const h2 = (n) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();
  const expect = "#" + h2(alpha * 255) + h2(r) + h2(g) + h2(b);
  ok(colourOf(dark, "Glass") === expect,
    "the glass idiom rgb(triplet / alpha) converts to #AARRGGBB correctly",
    `${glass}  [${tripleName}=${triple}]  -> ${expect}, got ${colourOf(dark, "Glass")}`);
  ok(alpha > 0 && alpha < 1,
    "and the glass is genuinely translucent, which is the whole look",
    `alpha ${alpha}`);
}

{
  /* CSS writes #RRGGBBAA, XAML writes #AARRGGBB. Getting this backwards
     produces colours that are merely plausible, which is the worst kind
     of wrong, so prove the alpha is in front. */
  const withAlpha = [...CSS.matchAll(/--([\w-]+)\s*:\s*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)/g)];
  if (withAlpha.length) {
    const [, name, a] = withAlpha[0];
    const key = name.split("-").map((p) => p[0].toUpperCase() + p.slice(1)).join("");
    const got = colourOf(dark, key);
    const want = "#" + Math.round(Number(a) * 255).toString(16).padStart(2, "0").toUpperCase() + "FFFFFF";
    ok(got === want, "alpha lands in front, not behind — #AARRGGBB not #RRGGBBAA",
      `--${name} ${a} -> want ${want}, got ${got}`);
  }
}

/* ------------------------------------------------------- the themes differ */

{
  /* A light theme that merely inherited :root would produce a dark
     window with light labels. These are the tokens it must restate. */
  const mustDiffer = ["Ink", "Bg", "Glass", "Accent", "Muted"];
  const same = mustDiffer.filter((k) => colourOf(dark, k) === colourOf(light, k));
  ok(same.length === 0,
    "the light theme actually restates the tokens that carry the theme",
    same.length ? "identical in both: " + same.join(", ") : mustDiffer.join(", ") + " all differ");
}

{
  /* Direction colours are not decoration and are deliberately not the
     accent - the stylesheet says so at length, and the native window
     inherits that rule whether or not anyone reads the comment. */
  ok(colourOf(dark, "CandleUp") !== colourOf(dark, "Accent")
    && colourOf(dark, "CandleDown") !== colourOf(dark, "Accent"),
    "up and down stay their own colours, not the accent");
  ok(colourOf(dark, "Ok") !== colourOf(dark, "Bad")
    && colourOf(light, "Ok") !== colourOf(light, "Bad"),
    "profit and loss are plainly different hues in both themes",
    `dark ${colourOf(dark, "Ok")}/${colourOf(dark, "Bad")}, light ${colourOf(light, "Ok")}/${colourOf(light, "Bad")}`);
}

/* ------------------------------------------------------------- hand-edited */

{
  ok(/GENERATED FILE - do not edit by hand/.test(dark),
    "the generated files say so, so nobody edits one and loses the edit");
  const brushes = (dark.match(/<SolidColorBrush /g) || []).length;
  const colours = (dark.match(/<Color /g) || []).length;
  ok(brushes === colours && colours > 20,
    "every colour is also exposed as a brush, which is what controls bind to",
    `${colours} colours, ${brushes} brushes`);
}

console.log(fails ? `\nnative theme: ${fails} FAILED` : "\nnative theme: all checks passed");
process.exit(fails ? 1 : 0);
