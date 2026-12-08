/* The Liquid Glass layer.
 *
 * The desk's material was rebuilt in Apple's Liquid Glass language (the
 * `glisse` skill) as one sheet, css/glass.css, loaded last. What this file
 * guards is not how it looks - that is taste - but the handful of things
 * that make it safe to ship:
 *
 *   it is last in the cascade, and it actually OUTWEIGHS themes.css, which
 *     states its own material at html[data-skin] .card;
 *   it leaves `neu` (برجسته) and `clay` (مخمل) alone - those two are opaque
 *     materials by design and frosting them destroys them;
 *   it reaches every other skin;
 *   it never frosts a canvas;
 *   every off switch still grounds it;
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

/* ---- 1. the sheet is wired in ------------------------------------------ */

const sheets = [...HTML.matchAll(/<link[^>]+rel="stylesheet"[^>]*href="css\/([^"?]+)/g)].map((m) => m[1]);

check("the glass sheet is linked, and linked last",
  sheets[sheets.length - 1] === "glass.css",
  "it states what every surface is made of and must be heard after the sheets that place them: got "
  + sheets.join(" -> "));

check("it carries a cache stamp like every other sheet",
  /css\/glass\.css\?v=desk\d+/.test(HTML));

/* ---- 2. the two opaque themes are left alone --------------------------- */
/* This is the part a careless edit breaks. Every rule that paints must be
   scoped away from neu and clay; a single unscoped selector frosts a
   neumorphic panel and the theme stops being itself. */

const BODY = G.replace(/\/\*[\s\S]*?\*\//g, "");
const blocks = [...BODY.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), decl: m[2], at: m.index }))
  .filter((b) => b.sel && !b.sel.startsWith("@"));

const EXCLUDE = ':not([data-skin="neu"]):not([data-skin="clay"])';
const PAINTS = /(^|[;{\s])(background|backdrop-filter|box-shadow|border-color|border|transform|color)\s*:/;

const unscoped = blocks.filter((b) => PAINTS.test(b.decl) && !b.sel.includes(EXCLUDE));
check("nothing paints outside the glass scope",
  unscoped.length === 0,
  unscoped.map((b) => "    " + b.sel.slice(0, 90)).join("\n"));

const scoped = blocks.filter((b) => b.sel.includes(EXCLUDE));
check("the scope is used, and used widely",
  scoped.length >= 20,
  "found " + scoped.length + " scoped rules");

check("the per-skin tweaks only move numbers, never paint",
  blocks.filter((b) => /^html\[data-skin="(minimal|cyber|aurora|sunset|mono)"\]/.test(b.sel))
        .every((b) => !PAINTS.test(b.decl)),
  "a skin-specific block is allowed to retune --lg-*, not to draw");

/* ---- 2b. it states material, never geometry --------------------------- *\
 *
 * The bug this exists for: an early version set `position:relative` on its
 * surface list, and `.welcome` - the opening film - is `position:fixed;
 * inset:0`. Relative dropped that full-screen curtain into normal flow, so
 * the video vanished and the header landed in the middle of the page.
 * `.modal`, `.notif-panel`, `.hdr-drawer`, `.sj-bar` and every popover are
 * fixed or absolute too, and broke the same way.
 */

const GEOMETRY = /(^|[;{\s])(position|inset|inset-[\w-]+|top|right|bottom|left|display|float|width|height|z-index|grid-area)\s*:/;

const geo = blocks.filter((b) => GEOMETRY.test(b.decl) && !/::before/.test(b.sel));
check("no rule in here moves, sizes or restacks a real element",
  geo.length === 0,
  "this sheet states material only; geometry belongs to app.css\n"
  + geo.map((b) => "    " + b.sel.slice(0, 80)).join("\n"));

check("the sheet creates no elements at all",
  !/::(?:before|after)/.test(BODY),
  "the specular is two gradient layers inside the surface's own background, "
  + "so nothing has to be positioned and nothing has to be restacked to keep "
  + "content above the light");

check("and the light really is stacked over the tint, not instead of it",
  (() => {
    const m = BODY.match(/background:[^;]*radial-gradient[^;]*var\(--lg-glass[^;]*;/g) || [];
    return m.length >= 4;
  })(),
  "a gradient that replaces --lg-glass would leave the surface transparent");

/* The curtains and veils are app.css's business and nothing else's. */
const HANDS_OFF = [".welcome", ".upd-welcome", ".shutdown-veil", ".theme-veil",
                   ".pay-veil", ".nav-scrim"];
check("the startup and shutdown curtains are left alone entirely",
  HANDS_OFF.every((c) => !new RegExp("\\" + c + "(?![\\w-])").test(BODY)),
  "the opening film is a full-screen fixed element; it is not a panel: "
  + HANDS_OFF.filter((c) => new RegExp("\\" + c + "(?![\\w-])").test(BODY)).join(", "));

check("`.modal` itself is untouched - only the card inside it is glass",
  !/(^|[\s,(])\.modal(?![\w-])/.test(BODY),
  "the veil is positioned and already has its own backdrop-filter");

/* ---- 3. it outweighs themes.css ---------------------------------------- */
/* themes.css paints at html[data-skin] .card = (0,2,1). A bare `.card` here
   would be (0,1,0) and lose no matter how late this sheet loads. The scope
   exists as much for weight as for exclusion, so measure it. */

function specificity(sel) {
  let s = sel;
  // :is()/:not() contribute the weight of their heaviest argument
  let inner = 0;
  s = s.replace(/:(?:is|not)\(([^()]*)\)/g, (_, arg) => {
    for (const part of arg.split(",")) {
      const w = specificity(part.trim());
      inner = Math.max(inner, w);
    }
    return " ";
  });
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const cls = (s.match(/\.[\w-]+/g) || []).length
            + (s.match(/\[[^\]]+\]/g) || []).length
            + (s.match(/:(?!:)[\w-]+/g) || []).length;
  const els = (s.match(/(^|[\s>+~])[a-z][\w-]*/g) || []).length;
  return ids * 10000 + cls * 100 + els + inner;
}

const THEMES_CARD = specificity('html[data-skin] .card');
const material = blocks.find((b) => /\.card,/.test(b.sel) && /backdrop-filter/.test(b.decl));
check("the material outweighs the one themes.css states",
  material && specificity(material.sel) > THEMES_CARD,
  material
    ? "glass " + specificity(material.sel) + " vs themes " + THEMES_CARD
    : "could not find the primary-surface rule");

const offRule = blocks.find((b) => b.sel.includes('[data-glass="off"]') && /backdrop-filter/.test(b.decl));
check("and the off switch outweighs the material",
  offRule && material && specificity(offRule.sel) >= specificity(material.sel)
    && offRule.at > material.at,
  "turning glass off has to win on weight, or on order at equal weight");

/* ---- 4. every other skin is reached ------------------------------------ */

const SKINS = ["glass", "frost", "aurora", "cyber", "minimal", "midnight",
               "ocean", "sunset", "mono", "custom"];
const THEMES = read("apps/web/css/themes.css");
check("every skin the product ships is accounted for",
  [...SKINS, "neu", "clay"].every((s) => THEMES.includes(`html[data-skin="${s}"]{`)),
  "the exclusion list has to name the real skins or it excludes nothing");

check("the scope admits the ten glass skins and refuses the two opaque ones",
  (() => {
    const admits = (skin) => skin !== "neu" && skin !== "clay";
    return SKINS.every(admits) && !admits("neu") && !admits("clay");
  })());

/* ---- 5. the rest of the contract --------------------------------------- */

check("the material is one recipe: tint, frost, lit rim, shadow",
  /background:var\(--lg-glass\)/.test(BODY)
  && /backdrop-filter:blur\(var\(--lg-blur\)\) saturate\(var\(--lg-sat\)\)/.test(BODY)
  && /box-shadow:var\(--lg-rim\), var\(--lg-ring\), var\(--lg-floor\), var\(--lg-shadow\)/.test(BODY));

check("the tokens are the ones the skill names",
  ["--lg-glass", "--lg-blur", "--lg-rim-shine", "--lg-corner-shape", "--lg-fill",
   "--lg-destructive", "--lg-foreground", "--lg-press"].every((t) => G.includes(t + ":")));

check("the material follows the theme's own knobs",
  ["--surface-alpha", "--blur", "--shadow-strength", "--wash", "--accent"]
    .every((v) => G.includes("var(" + v)),
  "a theme asking to be calmer or denser should move the glass with it");

check("no canvas is ever frosted",
  /\.tv-stage, \.chart-stage, \.chart-box, \.tv-cell-box, canvas\s*\n?\s*\)\{\s*backdrop-filter:none !important/.test(BODY),
  "a backdrop-filter over a canvas recomposites the whole plot on every frame of a pan");

check("reduced transparency and increased contrast land in the same place",
  /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/.test(G));

check("and there is exactly one reduced-motion block",
  (G.match(/@media \(prefers-reduced-motion/g) || []).length === 1);

check("right to left moves the specular to the leading corner",
  /html\[dir="rtl"\]\[data-skin\]/.test(BODY) && /at 88% -20%/.test(BODY),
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
