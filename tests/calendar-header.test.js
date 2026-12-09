/* The calendar's header band.
 *
 *   node tests/calendar-header.test.js
 *
 * The month grid was tuned over several releases; the band above it was
 * not. It had accumulated four things on the left, stacked: the month, the
 * year (dimmed, inline), the two companion month names on a line of their
 * own, and the event count on a third line. On the right, six things in
 * three different wells: the arrows' well, the calendar switch's well, and
 * the status chips - at three different heights (34px arrows, 30px switch,
 * ~26px chips).
 *
 * Two faults come out of that, and this suite pins both:
 *
 *   1. the same fact was written twice, vertically. "December 2026",
 *      "Muharram · Azar" and "14 events" are one heading, and they took
 *      three lines of a band whose whole job is to be read once.
 *   2. nothing in the band was the same size as anything else in it. A
 *      control bar whose parts are 34/30/26px does not read as a bar; it
 *      reads as three controls that happen to be near each other.
 *
 * The header is layout, not behaviour, so this is a cascade model over the
 * real app.css - the same resolver the calendar-layout suite uses.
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

/* ------------------------------------------------ a small cascade model */

/* Split the stylesheet into { cond, sel, body } in source order, keeping the
   enclosing @media so the resolver can filter by width. */
function blocks(css) {
  const out = [];
  const media = [];
  let i = 0;
  let buf = "";
  while (i < css.length) {
    const ch = css[i];
    if (ch === "@" && /^@media/.test(css.slice(i, i + 6))) {
      const open = css.indexOf("{", i);
      media.push(css.slice(i, open).trim());
      buf = buf.slice(0, buf.lastIndexOf("}") + 1);
      css = css.slice(0, i) + css.slice(open + 1);
      // find the matching close for this block: handled by walking braces
      let depth = 1;
      let j = i;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      const inner = css.slice(i, j - 1);
      const rest = css.slice(j);
      for (const r of blocks(inner)) out.push({ ...r, cond: media[media.length - 1] });
      media.pop();
      css = rest;
      buf = "";
      i = 0;
      continue;
    }
    if (ch === "{") {
      const close = css.indexOf("}", i);
      const sel = buf.trim();
      const body = css.slice(i + 1, close);
      if (sel && !sel.startsWith("@")) out.push({ cond: "", sel, body });
      buf = "";
      i = close + 1;
      continue;
    }
    if (ch === "}") { buf = ""; i++; continue; }
    buf += ch;
    i++;
  }
  return out;
}

const minOf = (cond) => {
  const m = /min-width:\s*(\d+)px/.exec(cond || "");
  return m ? Number(m[1]) : null;
};
const maxOf = (cond) => {
  const m = /max-width:\s*(\d+)px/.exec(cond || "");
  return m ? Number(m[1]) : null;
};

const declarations = (body) => {
  const out = {};
  /* Newlines are kept by the block walker (a rule body spans several lines),
     so shorthand and `;`-less line breaks both have to be read as ends of
     declaration. */
  for (const part of body.split(/[;\n]/)) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
};

/** Last declaration of `prop` for an element matching `classes`, at `vw`. */
function resolve(rules, classes, prop, vw) {
  let val = null;
  for (const r of rules) {
    const mn = minOf(r.cond);
    const mx = maxOf(r.cond);
    if (mn !== null && vw < mn) continue;
    if (mx !== null && vw > mx) continue;
    const hit = r.sel.split(",").some((s) => {
      /* A descendant selector is a different element: `.cal-arrow svg` must
         not answer a question about `.cal-arrow`, or the arrow's height
         comes back as its icon's. One compound only, and every class in it
         is on the element (`.cal-chip.cal-count` answers for `.cal-count`,
         and for a box carrying both). */
      const parts = s.trim().split(/\s*[>+~]\s*|\s+/).filter(Boolean);
      if (parts.length !== 1) return false;
      const sels = parts[0].match(/\.([\w-]+)/g) || [];
      return sels.length > 0 && sels.every((c) => classes.includes(c.slice(1)));
    });
    if (!hit) continue;
    const d = declarations(r.body);
    if (prop in d) val = { val: d[prop], sel: r.sel.trim() };
  }
  return val;
}

/** A declaration from the rule with this exact selector text (last wins). */
function declOf(rules, selector, prop) {
  let val = null;
  for (const r of rules) {
    if (r.cond) continue;
    const hit = r.sel.split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector);
    if (!hit) continue;
    const d = declarations(r.body);
    if (prop in d) val = d[prop];
  }
  return val;
}

const css = strip(read("css/app.css"));
const rules = blocks(css);
const calJs = strip(read("js/calendar.js"));
const num = (v) => {
  const raw = v && typeof v === "object" ? v.val : v;
  return raw == null ? NaN : Number(String(raw).match(/(-?[\d.]+)/)?.[1] ?? NaN);
};

ok(rules.length > 300, `app.css parsed into rules (${rules.length})`);

/* ------------------------------------------- 1. the band is one heading */

const TOP = ["cal-top"];
const TOP_L = ["cal-top-l"];
const COUNT = ["cal-chip", "cal-count"];

ok(resolve(rules, TOP, "display", 1280)?.val === "flex",
  "the header is a flex band", resolve(rules, TOP, "display", 1280)?.val);

/* The left group carries the month, the companion names and the count on
   ONE baseline. Baseline alignment is what says "these are one heading";
   `center` would float the count against a two-line title. */
ok(resolve(rules, TOP_L, "align-items", 1280)?.val === "baseline",
  "...whose left group is baseline-aligned, so month and count share a line",
  resolve(rules, TOP_L, "align-items", 1280)?.val);
ok(resolve(rules, TOP_L, "flex-wrap", 1280)?.val === "wrap",
  "...and wraps rather than overflowing on a narrow desk");

/* The companion month names were a second line under the title. They are
   now separated from it on the same line, and separated is the assertion:
   a divider, not a margin alone. */
ok(resolve(rules, ["cal-alt"], "margin", 1280)?.val === "0",
  "the companion month names carry no line of their own",
  resolve(rules, ["cal-alt"], "margin", 1280)?.val);
ok(/border-inline-start/.test(resolve(rules, ["cal-alt"], "border-inline-start", 1280)?.val || "") ||
   /1px/.test(resolve(rules, ["cal-alt"], "border-inline-start", 1280)?.val || ""),
  "...they are set off by a divider on the same line",
  resolve(rules, ["cal-alt"], "border-inline-start", 1280)?.val || "none");

/* The count used to hang under the title on its own margin. */
ok(num(resolve(rules, COUNT, "margin", 1280)?.val) === 0,
  "the event count no longer hangs below the title",
  resolve(rules, COUNT, "margin", 1280)?.val);

/* The month is the one thing in the band allowed to be large. */
ok((num(resolve(rules, ["cal-month"], "font-size", 1280)?.val) || 0) >= 1.25,
  "the month is set larger than the band's controls",
  resolve(rules, ["cal-month"], "font-size", 1280)?.val);

/* ---------------------------------------- 2. one bar, one height */

/* Every control in the bar takes the same height. This is the whole fix:
   36px for the arrows, 36px for Today, 36px for the switch's buttons, so
   the row has one silhouette instead of three. */
const heights = {
  "the arrows": resolve(rules, ["cal-arrow"], "height", 1280)?.val,
  "Today": resolve(rules, ["cal-now"], "height", 1280)?.val,
  /* The switch's buttons are a descendant rule, so they are read from the
     selector text rather than resolved onto a class. */
  "the calendar switch": declOf(rules, ".cal-seg button", "height"),
};
const vals = Object.values(heights).map((v) => num(v));
ok(vals.every((v) => v === 36),
  "...every control in the right-hand bar is the same 36px high",
  Object.entries(heights).map(([k, v]) => `${k} ${v}`).join(", "));

/* The two wells that hold those controls (the arrows, the switch) take the
   same padding, so the wells themselves are level too - equal controls in
   unequal frames is the same misalignment one step out. */
ok(resolve(rules, ["cal-nav"], "padding", 1280)?.val === resolve(rules, ["cal-seg"], "padding", 1280)?.val,
  "...and the two wells holding them share one padding",
  `${resolve(rules, ["cal-nav"], "padding", 1280)?.val} / ${resolve(rules, ["cal-seg"], "padding", 1280)?.val}`);

/* The switch is a control, not a decoration: the chosen one is a filled
   segment with an edge, not just a tint with more opacity. */
const onBody = /\.cal-seg button\.on\{([^}]*)\}/.exec(css)?.[1] || "";
ok(/box-shadow/.test(onBody), "the chosen calendar system reads as pressed in", onBody.trim().slice(0, 60));

/* The arrow well, the switch well and the chips sit in one row with one
   gap - not 10px here and 8px there. */
ok(num(resolve(rules, ["cal-top-r"], "gap", 1280)?.val) === 8,
  "the bar's parts are one gap apart",
  resolve(rules, ["cal-top-r"], "gap", 1280)?.val);

/* ------------------------------- 3. nothing was dropped on the way */

/* The switch, the arrows, Today and the chips are all still in the markup
   and all still have a rule. A header rebuilt by deletion would pass the
   assertions above and lose a control the trader uses. */
for (const [id, need] of [
  ["cal-prev", "the previous-month arrow"],
  ["cal-next", "the next-month arrow"],
  ["cal-today", "Today"],
  ["cal-sys", "the calendar-system switch"],
]) {
  ok(new RegExp(`id="${id}"`).test(calJs), `${need} is still emitted`, id);
}
ok(/cal-chip/.test(calJs) && /\.cal-chip\{/.test(css),
  "the status chips still have a place in the bar and a rule to wear");

/* The month heading is still built from the calendar engine, so a rebuild
   of the band cannot quietly turn the title into a fixed string. */
ok(/class="cal-month">\$\{esc\(this\.monthName/.test(calJs),
  "the month still comes from the calendar engine");

console.log(failed ? `\ncalendar-header: ${failed} failed` : "\ncalendar-header: all checks passed");
process.exit(failed ? 1 : 0);
