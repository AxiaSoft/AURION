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

/* ------------------------------------------------------------- the glass */

/* The glass is the hardest thing to carry across, and the one most
 * likely to be quietly approximated. So the recipes are recomputed
 * here from the stylesheets, by hand, and compared with the generated
 * table - not read back out of it. */

const GLASS_SHEETS = [
  "apps/web/css/app.css",
  "apps/web/css/themes.css",
  "apps/web/css/skins.css",
  "apps/web/css/chart.css",
];
const GLASS_PATH = "installer/window/Theme/Glass.xaml";
const glassXaml = fs.existsSync(GLASS_PATH) ? fs.readFileSync(GLASS_PATH, "utf8") : "";

{
  const sheets = GLASS_SHEETS.map((f) =>
    fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));

  /* The base, and the three named steps the sheets build on it. Read
     by hand: --blur from :root, the steps from wherever they are. */
  const all = sheets.join("\n");
  const decl = (name) =>
    (new RegExp("(?:^|[;{])\\s*" + name + "\\s*:\\s*([^;}]+)").exec(all) || [])[1];
  const base = parseFloat(decl("--blur"));
  const factor = (name) => {
    const v = String(decl(name));
    if (/^var\(--blur\)$/.test(v.trim())) return 1;
    const m = /\*\s*([\d.]+)/.exec(v);
    return m ? Number(m[1]) : null;
  };
  const named = {
    "--blur-sm": base * factor("--blur-sm"),
    "--blur-md": base * factor("--blur-md"),
    "--blur-lg": base * factor("--blur-lg"),
  };
  const defaultSat = parseFloat(decl("--sat")) / 100;

  ok(base === 18, "there is one base blur and it is 18px", `--blur ${decl("--blur")}`);

  /* Every backdrop-filter in the product, by hand. */
  const want = new Map();
  let off = 0;
  for (const css of sheets) {
    for (const m of css.matchAll(/(?:^|[;{\s])backdrop-filter\s*:\s*([^;}]+)/g)) {
      const value = m[1].trim();
      if (/^none\b/i.test(value)) { off++; continue; }

      let blur = null;
      let r;
      if ((r = /blur\(calc\(var\(--blur,\s*18px\)\s*\*\s*([\d.]+)\s*\/\s*18\)\)/.exec(value))) {
        /* the ratio idiom: N/18 of the base, which with base 18 is N */
        blur = Math.round(base * (Number(r[1]) / 18) * 100) / 100;
      } else if ((r = /blur\(calc\(var\((--blur-\w+)\)\s*\+\s*([\d.]+)px\)\)/.exec(value))) {
        blur = Math.round((named[r[1]] + Number(r[2])) * 100) / 100;
      } else if ((r = /blur\(var\((--blur-\w+)\)\)/.exec(value))) {
        blur = Math.round(named[r[1]] * 100) / 100;
      } else if (/blur\(var\(--blur,\s*[\d.]+px\)\)/.test(value)) {
        /* The fallback in var(--blur, 10px) is dead code in the
           product: --blur is always defined, so the browser never
           reaches it, and a native table that honoured it would blur
           three chart surfaces less than the desk does. */
        blur = base;
      } else if ((r = /blur\(([\d.]+)px\)/.exec(value))) {
        blur = Number(r[1]);
      }
      if (blur === null) continue;

      let sat = null;
      if (/saturate\(var\(--sat\)\)/.test(value)) sat = defaultSat;
      else if ((r = /saturate\(([\d.]+)%\)/.exec(value))) sat = Number(r[1]) / 100;

      const key = "Glass" + String(blur).replace(".", "p")
        + (sat === null ? "" : "Sat" + Math.round(sat * 100));
      want.set(key, { blur, sat });
    }
  }

  ok(want.size > 10 && off > 0,
    "the stylesheets really are where the glass lives",
    `${want.size} recipes, ${off} declarations that switch it off`);

  const have = new Map();
  for (const m of glassXaml.matchAll(/<sys:Double x:Key="(Glass\w+?)Blur">([\d.]+)</g)) {
    have.set(m[1], { blur: Number(m[2]), sat: null });
  }
  for (const m of glassXaml.matchAll(/<sys:Double x:Key="(Glass\w+?)Saturation">([\d.]+)</g)) {
    if (have.has(m[1])) have.get(m[1]).sat = Number(m[2]);
  }
  have.delete("GlassBase");

  const missing = [...want.keys()].filter((k) => !have.has(k));
  const extra = [...have.keys()].filter((k) => !want.has(k));
  ok(missing.length === 0 && extra.length === 0,
    "every blurred surface in the product has a recipe in the native table, and no invented ones",
    missing.length || extra.length
      ? `missing: ${missing.join(", ") || "-"} / extra: ${extra.join(", ") || "-"}`
      : `${have.size} recipes, both sides agreeing`);

  const wrong = [...want.entries()].filter(([k, v]) =>
    have.has(k) && (have.get(k).blur !== v.blur || have.get(k).sat !== v.sat));
  ok(wrong.length === 0,
    "and each one carries the same blur radius and saturation the CSS asks for",
    wrong.length ? wrong.map(([k]) => k).join(", ") : "recomputed independently");

  const tiers = new Set([...want.values()].map((v) => v.blur));
  /* Thirteen, not the four that app.css alone suggests: themes.css
     builds its own steps off the base with fractional multipliers. A
     short list either way - and far from the seventy-odd declarations
     that wear them. */
  ok(tiers.size <= 16 && tiers.size >= 4,
    "the whole system is a short list of tiers, which is what makes it portable at all",
    [...tiers].sort((a, b) => a - b).join(", "));

  ok(/GENERATED FILE - do not edit by hand/.test(glassXaml),
    "the glass table says it is generated too");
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
