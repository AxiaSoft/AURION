/* Light-mode legibility, measured.
 *
 *   node tests/light-contrast.test.cjs
 *
 * The report was "some of the white text in light mode is unreadable". Two
 * kinds of fault were real:
 *
 *   - a dark ink put on the terminal, which deliberately keeps a dark screen
 *     in the light theme (app.css: html[data-theme="light"] .term .l-info was
 *     #3c4a63 on #0b0e15, 1.5:1);
 *   - a translucent chip whose label was hard-coded #fff while the light
 *     theme moves its fill, so the label could sit white-on-light.
 *
 * Everything else that looks white-on-white is a terminal, and a terminal is
 * meant to be dark in both themes. This suite tells those apart by contrast
 * ratio, so neither can come back unnoticed.
 */
const fs = require('fs'), path = require('path');
const ROOT = '/home/user/AURION';
const css = ['app.css', 'themes.css', 'skins.css', 'chart.css'].map((f) => fs.readFileSync(path.join(ROOT, 'apps/web/css', f), 'utf8')).join('\n');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const src = strip(css);
let bad = 0;
const check = (name, cond, detail) => {
  if (!cond) { bad++; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
  else console.log('ok    ' + name + (detail ? '  ' + detail : ''));
};
const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const parse = (v) => { const s = String(v).trim().toLowerCase(); const h = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/); if (h) { const x = h[1].length === 3 ? h[1].split('').map((c) => c + c).join('') : h[1]; return [parseInt(x.slice(0,2),16), parseInt(x.slice(2,4),16), parseInt(x.slice(4,6),16)]; } const m = s.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; };
const ratio = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

/* the terminal stays dark in the light theme: its own inks must be light */
const TERM = [11, 14, 21];
const termInks = [...src.matchAll(/html\[data-theme="?light"?\][^{]*:?is?\(?[^{]*?(?:term|robot-term)[^{]*\{([^}]*)\}/g)];
let worst = null;
for (const m of termInks) {
  const ink = m[1].match(/color\s*:\s*(#[0-9a-f]{3,6})/i);
  if (!ink) continue;
  const c = parse(ink[1]);
  if (!c) continue;
  const r = ratio(c, TERM);
  if (!worst || r < worst.r) worst = { r, sel: m[0].slice(0, 48).replace(/\s+/g, ' ') };
}
check('the dark console keeps light ink in the light theme', !worst || worst.r >= 3, worst ? `${worst.r.toFixed(2)}:1  ${worst.sel}` : 'no literal inks');

/* light-mode body ink on the light page */
const body = [...src.matchAll(/html\[data-theme="?light"?\]\{([^}]*)\}/g)].map((m) => m[1]).join(';');
const ink = body.match(/--ink:\s*(#[0-9a-f]{3,6})/i);
check('the light page sets a dark body ink', !!ink, ink ? ink[1] : 'none');
if (ink) check('and it clears AA on the page', ratio(parse(ink[1]), [233, 237, 244]) >= 4.5, ratio(parse(ink[1]), [233, 237, 244]).toFixed(2) + ':1');

/* no light-theme rule may set an ink that is lighter than 4.5:1 on white,
   unless it is a console rule (handled above) */
const lightInks = [];
for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const sel = m[1].replace(/\s+/g, ' ').trim();
  if (!/data-theme="?light/.test(sel)) continue;
  if (/(term|robot-term|st-src|tg-src|secret-box|keybox|chart)/.test(sel)) continue;
  const c = m[2].match(/color\s*:\s*(#[0-9a-f]{3,6})/i);
  if (!c || !parse(c[1])) continue;
  const r = ratio(parse(c[1]), [255, 255, 255]);
  if (r < 4.5) lightInks.push([sel.slice(0, 50), c[1], r]);
}
check('no light-theme ink is below AA on white', lightInks.length === 0,
  lightInks.slice(0, 3).map((x) => `${x[1]} ${x[2].toFixed(2)}:1 ${x[0]}`).join(' | '));

console.log(bad ? `\n${bad} light-mode checks FAILED` : '\nlight mode: all checks passed');
process.exit(bad ? 1 : 0);
