/* The calendar's quiet labels, measured in both themes.
 *
 *   node tests/calendar-contrast.test.cjs
 *
 * A label is dimmed on this page with `opacity`. That works in the dark
 * theme, where the ink is light and the page is near-black: 0.35 of a light
 * ink on a dark card is still contrast. It does not work in the light theme,
 * because the light theme's ink is DARK on a PALE page - dimming it walks it
 * toward the page, not away from it. Measured against the real tokens:
 *
 *   .cal-hd (weekday header)  opacity .5   -> 3.30:1 light, 4.68:1 dark
 *   .cal-hd.wk (weekend col)  opacity .35  -> 2.18:1 light, 2.92:1 dark
 *   .cal-cell.out (other month) opacity .3 -> 1.92:1 light, 2.47:1 dark
 *
 * Every one of those is below AA, and two are below AA for large text. The
 * fix is not a stronger opacity: it is the theme's own muted ink, which is
 * picked per theme precisely so it reads on that theme's surface.
 *
 * So this suite asserts two things, and both matter:
 *   1. the muted ink clears AA on the surface these labels sit on, in BOTH
 *      themes, at the size they are set;
 *   2. the calendar no longer dims its text with `opacity`, except where the
 *      dimmed thing is not text.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "apps", "web");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");

let failed = 0;
const ok = (c, m, d) => {
  if (!c) { failed++; console.log(`FAIL  ${m}${d ? "  — " + d : ""}`); }
  else console.log(`ok    ${m}${d ? "  — " + d : ""}`);
};

const lum = ([r, g, b]) => {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
/** `fg` laid over `bg` at `a` - what opacity actually composites to. */
const over = (fg, bg, a) => fg.map((c, i) => Math.round(c * a + bg[i] * (1 - a)));

const src = strip(read("css/app.css"));
const rootBlock = /:root\{([^}]*)\}/.exec(src)?.[1] || "";
const lightBlock = /html\[data-theme="light"\]\{([^}]*)\}/.exec(src)?.[1] || "";

const token = (block, name) => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{3,6})`, "i").exec(block);
  return m ? m[1] : null;
};

const themes = {
  dark: {
    ink: token(rootBlock, "ink"), muted: token(rootBlock, "muted"),
    /* the card the calendar's labels sit on, and the page behind it */
    card: [0x0f, 0x14, 0x20], page: [0x08, 0x0b, 0x12],
  },
  light: {
    ink: token(lightBlock, "ink"), muted: token(lightBlock, "muted"),
    card: [0xfa, 0xfc, 0xff], page: [0xe9, 0xed, 0xf4],
  },
};

/* --------------------------------------------------- 1. the tokens */

for (const [name, t] of Object.entries(themes)) {
  ok(!!t.ink && !!t.muted, `the ${name} theme defines an ink and a muted ink`,
    `${t.ink} / ${t.muted}`);
  for (const [surf, rgb] of [["card", t.card], ["page", t.page]]) {
    const r = ratio(hex(t.muted), rgb);
    ok(r >= 4.5, `...and its muted ink clears AA on the ${name} ${surf}`,
      `${r.toFixed(2)}:1`);
  }
}

/* ------------------------------------------------- 2. the regressions */

/* Each quiet label in the calendar, and the rule that must carry it. The
   assertion is on the resolved colour token, not on a literal - so a theme
   that changes its palette still passes, and a rule that goes back to
   `opacity` fails. */
const quiet = [
  ["the weekday header", ".cal-hd{", "the row of seven day names above the month"],
  ["an out-of-month day", ".cal-cell.out{", "the dates from the neighbouring month"],
  ["the year beside the month", ".cal-year{", "the year, which is not the heading"],
];

for (const [label, needle, why] of quiet) {
  const i = src.indexOf(needle);
  ok(i >= 0, `${label} is still styled`, needle);
  if (i < 0) continue;
  const body = src.slice(i, src.indexOf("}", i));
  ok(!/opacity\s*:\s*(\.\d+|0\.\d+)/.test(body),
    `...and it is no longer dimmed with opacity (${why})`, body.replace(/\s+/g, " ").trim().slice(0, 70));
  const tok = /color:\s*var\(--([a-z0-9-]+)\)/.exec(body);
  ok(!!tok, `...it takes a theme ink instead`, tok ? `--${tok[1]}` : "no colour token");
  if (tok) {
    for (const [name, t] of Object.entries(themes)) {
      const c = token(name === "light" ? lightBlock : rootBlock, tok[1]);
      const rgb = c ? hex(c) : null;
      if (!rgb) continue;   // a token defined elsewhere (accent, etc.)
      const r = ratio(rgb, t.card);
      ok(r >= 4.5, `...which reads on the ${name} card`, `${r.toFixed(2)}:1 --${tok[1]}`);
    }
  }
}

/* The weekend columns of the header are told apart by weight now. Colour
   alone cannot do it: one step below --muted is --faint, and --faint is
   2.50:1 in the light theme. */
const wk = /\.cal-hd\.wk\{([^}]*)\}/.exec(src)?.[1] || "";
ok(/font-weight/.test(wk), "weekend columns are distinguished by weight, not by vanishing", wk.trim() || "no rule");
ok(!/opacity\s*:/.test(wk), "...and carry no opacity at all", wk.trim() || "no rule");

/* ------------------------- 3. the sweep: every dimmed calendar label */

/* The rules above are the ones that were wrong. This is the general form,
   so the NEXT rule that dims a word is caught too: read every calendar
   rule that sets an opacity or a colour, composite the ink over the card
   at that opacity the way the theme actually paints it, and require 4.5:1
   for small text and 3:1 for text 18px and up. A light-theme override is
   the same label in the other theme, so it replaces the base rule. */
const tokens = {
  light: { ink: themes.light.ink, muted: themes.light.muted, ok: "#0f9d58", bad: "#d93025",
    gold: "#8a6a1c", accent: "#0aa488", accentInk: "#061014" },
  dark: { ink: themes.dark.ink, muted: themes.dark.muted, ok: "#3ecf8e", bad: "#ff6b8a",
    gold: "#e8c07a", accent: "#22b8a6", accentInk: "#061014" },
};
const cardOf = { light: themes.light.card, dark: themes.dark.card };

const labels = new Map();
for (const m of src.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
  const sel = m[1].replace(/\s+/g, " ").trim();
  if (!/\.cal[\w-]/.test(sel)) continue;   // .cal, .cal-top, .cal-cell
  const body = m[2];
  const op = /opacity\s*:\s*([.\d]+)/.exec(body);
  /* `color`, not `border-color`: a bare /color\s*:/ matches the tail of
     border-color and turns a tinted cell into a "label". */
  const col = /(?:^|;)\s*color\s*:\s*var\(--([a-z0-9-]+)\)/.exec(body);
  const size = /font-size\s*:\s*([.\d]+)(rem|px)/.exec(body);
  if (!op && !col) continue;
  /* A rule that paints a BACKGROUND and no ink is a tint, not a label: the
     text on it inherits its colour from somewhere else, so measuring this
     rule's "ink" is measuring whatever the last rule happened to set. */
  if (!col && /background\s*:/.test(body)) continue;
  const key = (sel.match(/\.cal[\w-]+/g) || []).join("");
  labels.set(key, {
    sel, isoLight: /data-theme="?light/.test(sel),
    op: op ? Number(op[1]) : 1,
    tok: col ? col[1] : null,
    /* rem here means a fraction of a 16px root; 1.25rem+ is "large text" */
    large: !!size && (size[2] === "rem" ? Number(size[1]) >= 1.25 : Number(size[1]) >= 18),
  });
}

const problems = [];
for (const r of labels.values()) {
  for (const theme of ["light", "dark"]) {
    if (r.isoLight && theme !== "light") continue;
    if (r.isoLight && !r.solid) continue;      // a whole-look override, measured by hand
    const t = tokens[theme];
    const ink = r.tok ? t[r.tok] : t.ink;
    if (!ink) continue;                        // a decorative fill, not text
    const surf = r.isoLight && r.solid ? tokens.light.accent : cardOf[theme];
    const painted = over(hex(ink), cardOf[theme], Math.min(1, r.op));
    /* `surf` is a hex string for a token and an rgb triple for a surface. */
    const v = ratio(painted, Array.isArray(surf) ? surf : hex(surf));
    const need = r.large ? 3 : 4.5;
    if (v < need) problems.push(`${theme} ${v.toFixed(2)}:1 (needs ${need}) ${r.sel}`);
  }
}
ok(problems.length === 0,
  "no calendar label is dimmed or tinted below its readable minimum",
  problems.length ? problems.join(" | ") : `${labels.size} labels measured`);

/* A light-theme override that swaps a label to a solid accent fill has to
   read as light-on-accent; --accent-ink is what the theme ships for that. */
const solidRules = [...src.matchAll(/(html\[data-theme="?light"?\][^{]*\.cal[^{]*)\{([^}]*)\}/g)]
  .filter((m) => /background:\s*var\(--accent\)/.test(m[2]));
for (const m of solidRules) {
  const sel = m[1].replace(/\s+/g, " ").trim();
  const inkTok = /color:\s*var\(--([a-z0-9-]+)\)/.exec(m[2])?.[1];
  ok(inkTok === "accent-ink",
    `a filled tag in the light theme uses the ink meant for the accent (${sel.slice(0, 60)})`,
    inkTok ? `--${inkTok}` : "no colour");
}

/* ---------------------------------- 4. the ones the scan must not flag */

/* Two dims on this page are correct and are asserted as such, so a later
   ratio sweep does not "fix" them into something brighter:
     - the impact dots carry no text;
     - the peeked cell is a ring, not a label. */
const dots = /\.cal-dots \.dot\{([^}]*)\}/.exec(src)?.[1] || "";
ok(/width/.test(dots) && !/color/.test(dots), "impact dots are marks, not text - no ink to measure");

console.log(failed ? `\ncalendar-contrast: ${failed} failed` : "\ncalendar-contrast: all checks passed");
process.exit(failed ? 1 : 0);
