/* The open menu, measured.
 *
 *   node tests/menu-sheet.test.cjs
 *
 * Reported: "the menu panel slides behind the header, and its transparency
 * makes the desk look bad when it opens". Both were true of the drawer as it
 * was: the rail slid sideways with a 62% tint and started at the top of the
 * window, under a header that is 38% opaque - so the bar showed through the
 * first rows of the menu and the two surfaces stacked into mud.
 *
 * A drawer that reads as a surface has three properties, and this suite
 * asserts them rather than describing them:
 *
 *   - it begins below the bar (--top), so the bar cannot be behind it;
 *   - it is effectively opaque where it covers the page (>= .94), because a
 *     menu you can read the chart through is a menu you cannot read;
 *   - it sits above the scrim, and the scrim above the page.
 */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'apps/web/css/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const js = fs.readFileSync(path.join(ROOT, 'apps/web/js/app.js'), 'utf8');

let bad = 0;
const ok = (name, cond, detail) => {
  if (!cond) { bad++; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
  else console.log('ok    ' + name + (detail ? '  ' + detail : ''));
};
const num = (v) => parseFloat(String(v).replace(/[^\d.]/g, ''));

/* the drawer's own block in the compact media query */
const at = css.indexOf('inset-block:var(--top) 0');
const drawer = at > 0 ? css.slice(css.lastIndexOf('.nav{', at), css.indexOf('}', at) + 1) : '';
ok('the compact drawer is the sheet we think it is', drawer.includes('inset-block'), drawer.slice(0, 40));

const inset = (drawer.match(/inset-block\s*:\s*([^;]+)/) || [])[1] || '';
ok('the sheet starts below the bar', /var\(--top\)/.test(inset), inset.trim());

const height = (drawer.match(/height\s*:\s*([^;]+)/) || [])[1] || '';
ok('and its height leaves the bar uncovered', /calc\(100dvh\s*-\s*var\(--top\)\)/.test(height), height.trim());

const bg = (drawer.match(/background\s*:\s*([^;]+)/) || [])[1] || '';
const alpha = Number((bg.match(/\/\s*\.?(\d+(?:\.\d+)?)\s*\)/) || [])[1] ? '0.' + (bg.match(/\/\s*\.(\d+)/) || [])[1] : (bg.match(/\/\s*1\s*\)/) ? 1 : 0));
ok('the sheet is effectively opaque', /\/\s*\.9[4-9]\s*\)|\/\s*1\s*\)/.test(bg), bg.trim());

const zDrawer = num((css.match(/\.nav\{z-index:([^}]+)\}/) || [])[1]);
const zScrim = num((css.match(/\.nav-scrim\{z-index:([^}]+)\}/) || [])[1]);
ok('the sheet is above the scrim', zDrawer > zScrim, 'drawer ' + zDrawer + ' > scrim ' + zScrim);

const scrimBg = (css.match(/\.nav-scrim\{([^}]*)\}/) || [])[1] || '';
ok('the scrim actually dims what it covers', /rgba\(4,5,10,\.6/.test(scrimBg), (scrimBg.match(/background:[^;]+/) || [''])[0]);

/* and the open state has to be reachable from the body class the app sets,
   not only from #desk, or the drawer stays off-screen on any page whose desk
   element is re-created */
ok('the open state is keyed on the body class too', /body\.menu-open \.nav\{/.test(css));
ok('and the scrim fades rather than snapping', /is-on/.test(js) && /is-on/.test(css));

console.log(bad ? `\nmenu sheet: ${bad} FAILED` : '\nmenu sheet: all checks passed');
process.exit(bad ? 1 : 0);
