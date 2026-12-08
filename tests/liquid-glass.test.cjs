/* The Liquid Glass layer.
 *
 * The desk's material was rebuilt in Apple's Liquid Glass language
 * (the `glisse` skill) as one sheet, css/glass.css, loaded last. What
 * this file guards is not how it looks - that is taste - but the four
 * things that make it safe to ship:
 *
 *   it is last in the cascade, or it states nothing;
 *   it never paints a canvas, which is the one surface a chart needs
 *     unfrosted;
 *   the liquid-glass switch, reduced transparency and increased
 *     contrast all still ground it;
 *   every colour comes from the theme.
 */
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const HTML = read("apps/web/index.html");
const G = read("apps/web/css/glass.css");

let bad = 0;
const check = (name, cond, why) => {
  if (cond) { console.log("  ok   " + name); return; }
  bad++;
  console.log("  x    " + name + (why ? "\n       " + why : ""));
};

const sheets = [...HTML.matchAll(/<link[^>]+rel="stylesheet"[^>]*href="css\/([^"?]+)/g)].map((m) => m[1]);

check("the glass sheet is linked, and linked last",
  sheets[sheets.length - 1] === "glass.css",
  "it states what every surface is made of and has to win over the sheets that place them: got "
  + sheets.join(" -> "));

check("it carries a cache stamp like every other sheet",
  /css\/glass\.css\?v=desk\d+/.test(HTML));

check("the material is one recipe: tint, frost, lit rim, shadow",
  /backdrop-filter: blur\(var\(--lg-blur\)\) saturate\(var\(--lg-sat\)\)/.test(G)
  && /inset 0 1px 0 rgb\(255 255 255 \/ var\(--lg-rim-shine\)\)/.test(G)
  && /var\(--lg-shadow\)/.test(G));

check("the tokens are the ones the skill names",
  ["--lg-glass", "--lg-blur", "--lg-rim-shine", "--lg-corner-shape", "--lg-fill",
   "--lg-destructive", "--lg-foreground"].every((t) => G.includes(t + ":")),
  "theming is through --lg-*, not by overriding the material in place");

check("no canvas is ever frosted",
  /\.tv-stage, \.chart-box, \.tv-cell-box, canvas \{ backdrop-filter: none !important \}/.test(G),
  "a backdrop-filter over a canvas recomposites the whole chart on every frame of a pan");

check("the desk's own glass switch still grounds every surface in here",
  /html\[data-glass="off"\] :is\(/.test(G)
  && /backdrop-filter: none;\s*\n\s*-webkit-backdrop-filter: none;\s*\n\s*box-shadow: none;/.test(G),
  "this sheet is last, so an override written anywhere else loses to it");

check("reduced transparency and increased contrast land in the same place",
  /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/.test(G));

check("and there is exactly one reduced-motion block",
  (G.match(/@media \(prefers-reduced-motion/g) || []).length === 1,
  "one place that answers what the material does when motion is turned down");

check("right to left moves the specular to the leading corner",
  /html\[dir="rtl"\] :is\([\s\S]{0,200}\)::before \{/.test(G),
  "the light came from the top-left on a desk that ships in Persian and Arabic");

check("nothing is written in a bare hex",
  (() => {
    const hex = [...G.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0])
      .filter((h) => h !== "#06131a" && h !== "#ffffff");
    if (hex.length) console.log("       " + hex.join(", "));
    return hex.length === 0;
  })(),
  "the two allowed are the documented on-accent and on-danger fallbacks inside var()");

check("the braces balance",
  (() => { let d = 0; for (const ch of G) { if (ch === "{") d++; if (ch === "}") d--; } return d === 0; })());

console.log(`\n${bad ? bad + " failed" : "all good"}`);
process.exit(bad ? 1 : 0);
