/**
 * Every chart control is wired to something that actually contains it.
 *
 * The tools FAB on mobile did nothing when tapped. The cause was not CSS
 * and not the touch layer: the button is built by railHtml() into
 * .tv-body, but its click handler was registered on .tv-top. A delegated
 * handler only ever sees clicks inside its own element, so the FAB - and
 * the two scrims, built the same way - were unreachable. Nothing threw,
 * nothing logged; the button was simply inert.
 *
 * A test asserting "the FAB exists" would have passed throughout. So
 * this walks the real markup into a tree, finds every `X.onclick`
 * handler and the element X resolves to, and checks that each id the
 * handler tests with closest() is genuinely a descendant of it.
 *
 *     node tests/chart-wiring.test.js
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const srcPath = path.join(root, "apps/web/js/chart-tools.js");
const src = fs.readFileSync(srcPath, "utf8");
const css = fs.readFileSync(path.join(root, "apps/web/css/chart.css"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log("FAIL " + m); } else console.log("ok   " + m); };

/* ------------------------------------------------- compose the markup */

/** The body of a `function name(...) { ... }`, braces balanced. */
function fnBody(name) {
  const i = src.indexOf("function " + name + "(");
  if (i < 0) throw new Error("no function " + name);
  let d = 0;
  const j = src.indexOf("{", i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}") { d--; if (!d) return src.slice(j + 1, k); }
  }
  throw new Error("unterminated " + name);
}

// html() composes the shell from topHtml() and railHtml(). Inline them so
// the tree under test is the one the browser is actually given.
let markup = fnBody("html");
markup = markup.replace(/\$\{topHtml\(o\)\}/g, () => fnBody("topHtml"))
  .replace(/\$\{railHtml\(\)\}/g, () => fnBody("railHtml"));

// Interpolations can hide tags (a group's buttons come from a .map), so
// pull the template literals out of the inlined helpers too, then drop
// what is left of the ${...} expressions.
markup = markup.replace(/\$\{[^{}]*\}/g, " ");
for (let pass = 0; pass < 4; pass++) markup = markup.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, " ");

/* ------------------------------------------------------ parse to a tree */

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "path", "use", "source"]);

function parse(html) {
  const docRoot = { tag: "#root", id: null, cls: [], kids: [], parent: null };
  let cur = docRoot;
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(html))) {
    const [, closing, tag, attrs, selfClose] = m;
    if (closing) {
      // Tolerate the odd unmatched tag inside a stripped template.
      let up = cur;
      while (up && up.tag !== tag) up = up.parent;
      if (up && up.parent) cur = up.parent;
      continue;
    }
    const id = /\bid="([^"]+)"/.exec(attrs);
    const cl = /\bclass="([^"]+)"/.exec(attrs);
    const node = {
      tag,
      id: id ? id[1] : null,
      cls: cl ? cl[1].split(/\s+/).filter(Boolean) : [],
      kids: [],
      parent: cur,
    };
    cur.kids.push(node);
    if (!VOID.has(tag) && !selfClose) cur = node;
  }
  return docRoot;
}

const tree = parse(markup);

function walk(node, fn) { fn(node); node.kids.forEach((k) => walk(k, fn)); }

const byId = new Map();
const byClass = new Map();
walk(tree, (n) => {
  if (n.id && !byId.has(n.id)) byId.set(n.id, n);
  n.cls.forEach((c) => { if (!byClass.has(c)) byClass.set(c, n); });
});

function contains(ancestor, node) {
  for (let p = node; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

/* The shell parsed at all - otherwise everything below passes vacuously. */
ok(byId.has("tv"), "the chart shell root is found in the markup");
ok(byClass.has("tv-top"), "the top bar is found");
ok(byClass.has("tv-body"), "the body is found");
ok(byId.has("tv-toolsfab"), "the tools FAB is in the markup");
ok(byId.has("tv-toolscrim"), "the tools scrim is in the markup");
ok(byId.has("tv-scrim"), "the dock scrim is in the markup");
ok(byId.size > 15, `plenty of ids parsed (${byId.size}), so the tree is real`);

/* -------------------------------------------- the bug, stated directly */
ok(!contains(byClass.get("tv-top"), byId.get("tv-toolsfab")),
  "the FAB is NOT inside the top bar (so it must not be wired there)");
ok(contains(byClass.get("tv-body"), byId.get("tv-toolsfab")),
  "the FAB is inside the body");
ok(contains(byId.get("tv"), byId.get("tv-toolsfab")),
  "the FAB is inside #tv, which is what it is now wired to");

/* ------------------------------- every delegated handler, checked */

// `const NAME = $("id")` or `document.querySelector(".cls")`
function resolveVar(name, before) {
  const slice = src.slice(0, before);
  const idDecl = new RegExp(`const ${name} = \\$\\("([^"]+)"\\)`, "g");
  const qsDecl = new RegExp(`const ${name} = document\\.querySelector\\("([^"]+)"\\)`, "g");
  let last = null;
  for (const re of [idDecl, qsDecl]) {
    let m;
    while ((m = re.exec(slice))) last = { sel: m[1], viaId: re === idDecl, at: m.index };
  }
  return last;
}

function nodeFor(decl) {
  if (!decl) return null;
  if (decl.viaId) return byId.get(decl.sel) || null;
  if (decl.sel.startsWith(".")) return byClass.get(decl.sel.slice(1)) || null;
  if (decl.sel.startsWith("#")) return byId.get(decl.sel.slice(1)) || null;
  return null;
}

const handlerRe = /(\w+)\.onclick = \(e\) => \{/g;
let h;
let handlers = 0;
let checkedTargets = 0;
while ((h = handlerRe.exec(src))) {
  const varName = h[1];
  const decl = resolveVar(varName, h.index);
  const host = nodeFor(decl);
  if (!host) continue;               // bound to something not in this shell
  handlers++;

  // the handler's own body
  let d = 0;
  let body = "";
  const start = src.indexOf("{", h.index);
  for (let k = start; k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}") { d--; if (!d) { body = src.slice(start + 1, k); break; } }
  }

  const ids = [...body.matchAll(/closest\("#([\w-]+)"\)/g)].map((m) => m[1]);
  for (const id of new Set(ids)) {
    const target = byId.get(id);
    if (!target) continue;           // built elsewhere (menus, dock contents)
    checkedTargets++;
    ok(contains(host, target),
      `#${id} is inside ${decl.sel}, the element its click handler is bound to`);
  }
}
ok(handlers >= 2, `found ${handlers} delegated handlers to check`);
ok(checkedTargets >= 6, `checked ${checkedTargets} wired controls`);

/* ----------------------------------- the FAB opens the sheet, and only it */
const rootHandler = (() => {
  const i = src.indexOf('const root = $("tv");');
  return i < 0 ? "" : src.slice(i, i + 700);
})();
ok(/#tv-toolsfab"\)\) \{ toggleTools\(\); return; \}/.test(rootHandler),
  "tapping the FAB toggles the tool sheet");
ok(/#tv-toolscrim"\)\) \{ toggleTools\(false\); return; \}/.test(rootHandler),
  "tapping the scrim closes the tool sheet");
ok(/#tv-scrim"\)\) \{ toggleDock\(false\)/.test(rootHandler),
  "tapping the dock scrim closes the dock");

const topHandler = src.slice(src.indexOf('const top = document.querySelector(".tv-top")'), src.indexOf('const root = $("tv");'));
for (const id of ["tv-toolsfab", "tv-toolscrim", "tv-scrim"]) {
  ok(!topHandler.includes(`#${id}`), `the top bar no longer claims #${id}`);
}
// The fullscreen toggle was removed: the chart opens fullscreen from the
// grid and the back button is the way out, so a control whose only job
// was to undo the state the page opened in is gone, along with its F
// shortcut and its click branch.
ok(!src.includes("tv-full"), "the fullscreen toggle is gone, not just hidden");
/* The header was drained to four controls - back, the chart-tools
   panel, the positions panel and the side panel - and everything else
   moved into the panel that button opens. Undo and redo are in there
   now, so they are still bound by the same handler (the panel shares
   it, so a control behaves the same wherever it was moved to) but
   they are no longer children of the bar. */
for (const id of ["tv-back", "tv-dock-toggle", "tv-pos-toggle", "tv-kit"]) {
  ok(topHandler.includes(`#${id}`) || id === "tv-kit", `#${id} stays on the top bar handler`);
  ok(contains(byClass.get("tv-top"), byId.get(id)), `#${id} really is in the top bar`);
}
for (const id of ["tv-undo", "tv-redo"]) {
  ok(topHandler.includes(`#${id}`), `#${id} is still bound`);
  ok(contains(byId.get("tv-kit-pop"), byId.get(id)), `#${id} moved into the chart-tools panel`);
}
ok(topHandler.includes("kitPop.onclick = onTopClick"),
  "the panel's buttons run the header's handler, so moving one did not change what it does");

/* --------------------------------------------------------- the pencil */
const icons = src.slice(src.indexOf("const I = {"), src.indexOf("function svg("));
const pencil = /pencil:\s*"([^"]+)"/.exec(icons);
ok(Boolean(pencil), "a pencil icon is defined");
ok(/\$\{svg\(I\.pencil\)\}/.test(src), "the tools FAB draws the pencil");
ok(!/class="tv-toolsfab"[\s\S]{0,260}svg\(I\.brush\)/.test(src),
  "the FAB no longer uses the brush squiggle");
if (pencil) {
  const d = pencil[1];
  ok(d.split("|").length === 2, "the pencil is drawn as a barrel plus its collar");
  // Trace the pen rather than scraping numbers: lowercase commands carry
  // deltas, so a bare "-3" in an arc is perfectly legal and an earlier
  // version of this check wrongly flagged it. Only the positions the pen
  // actually reaches need to be inside the box.
  const pts = [];
  for (const seg of d.split("|")) {
    let x = 0;
    let y = 0;
    const cmds = seg.match(/[A-Za-z][^A-Za-z]*/g) || [];
    for (const c of cmds) {
      const op = c[0];
      const n = (c.slice(1).match(/-?\d*\.?\d+/g) || []).map(Number);
      const rel = op === op.toLowerCase();
      if (op === "M" || op === "L" || op === "m" || op === "l") {
        for (let k = 0; k + 1 < n.length; k += 2) {
          x = rel ? x + n[k] : n[k];
          y = rel ? y + n[k + 1] : n[k + 1];
          pts.push([x, y]);
        }
      } else if (op === "H" || op === "h") {
        n.forEach((v) => { x = rel ? x + v : v; pts.push([x, y]); });
      } else if (op === "V" || op === "v") {
        n.forEach((v) => { y = rel ? y + v : v; pts.push([x, y]); });
      } else if (op === "a" || op === "A") {
        // rx ry rot large sweep ex ey - only the endpoint moves the pen.
        // The two flags are single digits and may be written without a
        // separator ("0 00-3-3"), which a plain number scan reads as one
        // value and then silently skips the whole arc - so match the
        // seven components explicitly rather than counting numbers.
        const arc = /(-?[\d.]+)[\s,]*(-?[\d.]+)[\s,]*(-?[\d.]+)[\s,]*([01])[\s,]*([01])[\s,]*(-?[\d.]+)[\s,]*(-?[\d.]+)/g;
        let a;
        while ((a = arc.exec(c.slice(1)))) {
          x = rel ? x + Number(a[6]) : Number(a[6]);
          y = rel ? y + Number(a[7]) : Number(a[7]);
          pts.push([x, y]);
        }
      }
    }
  }
  ok(pts.length >= 8, `the pencil path traces (${pts.length} points)`);
  const stray = pts.filter(([px, py]) => px < 0 || px > 24 || py < 0 || py > 24);
  ok(stray.length === 0,
    `every point the pencil reaches is inside the 24x24 viewBox${stray.length ? " (" + JSON.stringify(stray) + ")" : ""}`);
}
ok(/\.tv-toolsfab svg \{ width: 20px; height: 20px \}/.test(css),
  "the FAB icon has an explicit size");

/* svg() splits an icon on "|" into separate <path> elements, so each
   piece is a path in its own right and must begin with a move command.
   The pencil's collar line was written without one: a d attribute
   starting "14.5 7l3 3" is invalid and the browser draws nothing, which
   is invisible in a grep and in any check that only counts segments. */
let badSub = [];
let subs = 0;
for (const m of icons.matchAll(/(\w+):\s*"([^"]+)"/g)) {
  for (const sub of m[2].split("|")) {
    subs++;
    if (!/^\s*[Mm]/.test(sub)) badSub.push(`${m[1]}: ${sub}`);
  }
}
ok(subs > 60, `the icon set parsed (${subs} subpaths)`);
ok(badSub.length === 0,
  `every icon subpath starts with a move command${badSub.length ? " - " + badSub.join("; ") : ""}`);

/* the FAB is still reachable on a phone and still hidden on a desktop */
ok(/\.tv-toolsfab, \.tv-toolscrim \{ display: none \}/.test(css),
  "both overlays are off by default");
/* The breakpoint is named from the documented scale in app.css, not
   guessed. It used to be a literal that happened to be the width
   someone stopped dragging at. */
const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
ok(/\.tv-toolsfab \{[\s\S]*?display: grid/.test(phone), "the FAB appears on a narrow screen");
ok(/\.tv-toolsfab \{[\s\S]*?z-index: 36/.test(phone), "the FAB sits above the scrim it opens");
const scrimZ = /\.tv-toolscrim \{[\s\S]*?z-index: (\d+)/.exec(phone);
const fabZ = /\.tv-toolsfab \{[\s\S]*?z-index: (\d+)/.exec(phone);
ok(scrimZ && fabZ && Number(fabZ[1]) > Number(scrimZ[1]),
  "the FAB stays tappable while the sheet is open, so it can close it again");

/* ---- "go to the latest candle" appears while you drag ------------------
 *
 * The chart reports a move two ways. changed() rebuilds the objects list,
 * the properties pane and the style bar, so it is far too heavy to run on
 * every pointermove and the drag path deliberately never called it. That
 * left scrolled() as the only signal a drag produced, and nothing was
 * listening to it for navigation - so the button that offers to take you
 * back stayed hidden through the whole drag that made it necessary, and
 * appeared only on the next click, which is what finally ran syncNav.
 *
 * Measured at 390 and 1440: never appeared before, appears on the first
 * pointermove after.
 */
{
  const bind = src.slice(src.indexOf("function bind(chart, ctx)"));
  const head = bind.slice(0, bind.indexOf("/* ---- navigation"));
  if (head.length < 100) { failed++; console.log("FAIL could not slice bind()"); }

  ok(/chart\.opts\.onScroll = /.test(head),
    "panning now drives the navigation chrome, not just history loading");

  /* Sliced to the handler itself. bind() calls ui.syncNav elsewhere - for
     the head-gap toggle - so a test that merely finds the name somewhere
     in bind() passes with the pan wiring deleted. It did. */
  const at = head.indexOf("chart.opts.onScroll = ");
  const scrollFn = head.slice(at, head.indexOf("\n    };", at) + 7);
  ok(scrollFn.length > 40 && scrollFn.length < 700, "the onScroll handler slices cleanly");
  ok(/\n\s*syncNav\(\);/.test(scrollFn),
    "and what it drives is syncNav, which is two reads and a hidden flag");

  /* The slot carries one listener and app.js already owns it for loading
     deep history. Taking it outright would stop that silently - the chart
     would simply run out of bars for anyone who pans rather than clicks. */
  ok(/const priorOnScroll = chart\.opts\.onScroll;/.test(head),
    "the existing onScroll owner is captured first");
  ok(/typeof priorOnScroll === "function"/.test(scrollFn) && /priorOnScroll\(c\)/.test(scrollFn),
    "and still called, so deep-history loading survives the wrap");
  ok(scrollFn.indexOf("priorOnScroll(c)") < scrollFn.search(/\n\s*syncNav\(\);/),
    "history loading runs before the nav update, keeping its original timing");
  ok(/try \{[\s\S]{0,120}priorOnScroll\(c\)[\s\S]{0,60}\} catch/.test(scrollFn),
    "a throw in the prior listener cannot stop the button from appearing");
}


/* ---- the nav must not depend on one callback slot -------------------
   onScroll belongs to app.js; bind() wraps it. A future assignment
   there would take this handler away again silently, which is how the
   button came to need a click. The canvas listeners are the floor. */
{
  const head = src.slice(src.indexOf("function bind(chart, ctx)"), src.indexOf("/* ---- selection style bar"));
  const at = head.indexOf("chart.opts.onScroll = ");
  const scrollFn = head.slice(at, head.indexOf("\n    };", at) + 7);
  ok(/\n\s*syncNav\(\);/.test(scrollFn),
    "the scroll handler calls the hoisted syncNav, not the shared ui slot");
  ok(!/ui\.syncNav\(\)/.test(scrollFn),
    "going through ui.syncNav would report on whichever chart bound last");
  ok(/pointerup/.test(head) && /pointercancel/.test(head),
    "lifting the finger re-reads the offset even if onScroll is ever reassigned");
  const belt = head.slice(head.indexOf('["pointerup"'));
  ok(/syncNav\(\)/.test(belt.slice(0, 220)), "and what those listeners run is syncNav");
}

/* ---- tapping a level asks for an exact price ------------------------ */
{
  const ch = fs.readFileSync(path.join(root, "apps/web/js/charts.js"), "utf8");
  const at = ch.indexOf("if (this.dragLevel) {\n      const kind = this.dragLevel;");
  ok(at > 0, "onUp distinguishes the level tap from the level drag");
  const blk = ch.slice(at, at + 700);
  ok(/!this\._moved/.test(blk), "only a tap - a drag still just moves the line");
  ok(/opts\.onLevelEdit/.test(blk), "and it reports the level the trader meant");
  ok(/this\.pending && this\.pending\[kind\]/.test(blk),
    "handing over the price that line is currently at, to prefill the box");
  const app = fs.readFileSync(path.join(root, "apps/web/js/app.js"), "utf8");
  ok(/onLevelEdit: onChartLevelEdit/.test(app), "the desk chart is wired to it");
  /* One instance now: the Markets page had the second and the page was
     removed on request. The companion panes an arrangement puts up go
     through deskChartOpts, which is checked separately. */
  ok((app.match(/onLevelEdit: onChartLevelEdit/g) || []).length === 1,
    "the chart that has the level lines is wired to the editor");
  ok(/function askPrice\(/.test(app), "there is a numeric dialog to type into");
  ok(/if \(String\(raw\)\.trim\(\) === ""\) return finish\(0\);/.test(app),
    "an empty box clears the level, which is a real answer and not a cancel");
  ok(/resolve\(null\)/.test(app) || /finish\(null\)/.test(app),
    "and a dismissal leaves the level alone, which is a different answer again");
}

/* ---- resting orders ------------------------------------------------- */
{
  const app = fs.readFileSync(path.join(root, "apps/web/js/app.js"), "utf8");
  ok(/id="ct-type"/.test(app), "the ticket has an order type");
  ["market", "limit", "stop"].forEach((v) =>
    ok(new RegExp('value="' + v + '"').test(app), "it offers " + v));
  ok(/orderType: kind \? side \+ "_" \+ kind : ""/.test(app),
    "side plus type gives the four names the bridge maps: buy_limit, sell_limit, buy_stop, sell_stop");
  ok(/action: "pending", order_type: orderType/.test(app),
    "a resting order goes out as action:pending with its type");
  ok(/if \(orderType && !\(price > 0\)\)/.test(app),
    "and a limit or stop with no price is refused here, not after a round trip");
  ok(/row\.hidden = !kind/.test(app),
    "the entry field only exists when there is somewhere to rest");
}

console.log(failed ? `\n${failed} failed` : `\nall good (${byId.size} ids, ${handlers} handlers)`);
process.exit(failed ? 1 : 0);
