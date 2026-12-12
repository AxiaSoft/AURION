/**
 * Items 4 and 6: the settings sections and the command centre.
 *
 * Asked for: a professional, modern redesign of the Robot, MetaTrader,
 * Telegram and System-update sections of Settings, and of everything
 * on the Command Centre from the account information downwards.
 *
 * What was actually wrong with them was not their paint:
 *
 *   - the robot page was TEN cards of equal weight flowed into two CSS
 *     columns. A column flow fills the first column to the bottom
 *     before it starts the second, so what sits beside what is an
 *     accident of card height: the lot size could land next to the
 *     danger guard. Finding a setting was a search of the page;
 *
 *   - all four sections reported their state at the BOTTOM. The
 *     MetaTrader card answered "am I connected?" on its last line,
 *     under four inputs and three buttons. Telegram said it was
 *     working by NOT printing a warning;
 *
 *   - the command centre's lower half was bare <h3> headings over
 *     lists: "Open positions" over rows you had to count and add up
 *     yourself, and "Live strategies" over a grid that is empty on a
 *     desk with nothing armed, which reads as a page that failed.
 *
 *     node tests/settings-and-command-redesign.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "apps/web/js/app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "apps/web/css/app.css"), "utf8");
const PACKS = ["en", "fa", "ar"].map((c) =>
  [c, JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${c}.json`), "utf8"))]);

let pass = 0;
let fail = 0;
const check = (name, cond, why) => {
  if (cond) { pass++; console.log("ok    " + name); }
  else { fail++; console.log("FAIL  " + name + (why ? "  \u2014 " + why : "")); }
};
const section = (t) => console.log("\n" + t);

const member = (needle) => {
  const at = APP.indexOf(needle);
  if (at < 0) throw new Error("missing " + needle);
  let d = 0;
  for (let k = APP.indexOf("{", at); k < APP.length; k++) {
    if (APP[k] === "{") d++;
    else if (APP[k] === "}") { d--; if (!d) return APP.slice(at, k + 1); }
  }
  throw new Error("unbalanced " + needle);
};
const rule = (sel) => {
  const re = new RegExp("(^|\\})\\s*" + sel + "\\s*\\{([^}]*)\\}", "m");
  const m = re.exec(CSS.replace(/\/\*[\s\S]*?\*\//g, ""));
  return m ? m[2] : "";
};

/* Run the two new builders for real. They are pure string functions. */
const KIT = new Function(`
  const I18N = { lang:'en', t:(k)=> k };
  const esc = (x)=> String(x == null ? '' : x).replace(/&/g,'&amp;').replace(/</g,'&lt;');
  const icon = (n)=> '<svg data-i="'+n+'"></svg>';
  ${member("function setHeadHtml(o)")}
  ${member("function setGroupHtml(ic, title, sub, body)")}
  return { setHeadHtml, setGroupHtml };
`)();

section("the shared panel head");

{
  const h = KIT.setHeadHtml({ icon: "term", title: "Terminal", sub: "where it is",
    state: "ok", stateText: "Connected", chipId: "s-chip" });
  check("it states what the section is and whether it works",
    /Terminal/.test(h) && /where it is/.test(h) && /Connected/.test(h));
  check("...and the state is a chip, not a sentence of grey sub-text",
    /class="sx-chip is-ok"/.test(h) && /id="s-chip"/.test(h));
  check("the icon is decorative, so it is hidden from a screen reader",
    /class="sx-ic" aria-hidden="true"/.test(h));

  const plain = KIT.setHeadHtml({ icon: "gear", title: "Updates" });
  check("a section with no state to report draws no chip at all",
    !/sx-chip/.test(plain),
    "an empty chip is worse than none: it looks like a state that failed to load");

  check("the title is escaped",
    /&lt;b&gt;|&lt;/.test(KIT.setHeadHtml({ title: "<b>x" })));

  const g = KIT.setGroupHtml("bolt", "How it trades", "when it may trade", "<i>CARD</i>");
  check("a group names itself and keeps its cards together",
    /sx-grp/.test(g) && /How it trades/.test(g)
    && /<div class="sx-grp-cards"><i>CARD<\/i><\/div>/.test(g));
}

section("4a. the robot page is grouped instead of flowed");

{
  const fn = member("function robotPanelHtml()");
  check("three named groups, not one column flow",
    (fn.match(/setGroupHtml\(/g) || []).length === 3
    && /class="robot-groups"/.test(fn)
    && !/class="robot-cols"/.test(fn),
    "a column flow fills column one to the bottom first, so neighbours are an accident of height");

  check("...and the groups are the three questions the page answers",
    /settings\.grp_trading/.test(fn) && /settings\.grp_size/.test(fn)
    && /settings\.grp_protect/.test(fn));

  check("the money card moved next to the lot size, where it belongs",
    (() => {
      const lot = fn.indexOf("strategies.lot_title");
      const money = fn.indexOf("robotMoneyCardHtml");
      const protect = fn.indexOf("settings.grp_protect");
      return lot > 0 && money > lot && money < protect;
    })(),
    "together they are the whole answer to 'how much is at stake'");

  /* It was moved without a line of it changing. It has since been
     rewritten, on the trader's instruction, and the ambiguous
     per-lot reading and the four stacked notes were deleted with it.
     What this check is for is unchanged: every id the page binds a
     handler to has to exist in the markup the page renders. */
  check("...and every id the card is bound by still exists",
    (() => {
      const m = member("function robotMoneyCardHtml(st, money)");
      /* The typed percentage and the Save button were both deleted on
         the trader's instruction - automatic mode decides the risk
         itself, and the card saves itself - so what is left is what
         a handler still binds to. */
      return ["set-money", "money-mode-tabs", "st-money-cap",
        "st-money-unit", "st-money-line", "st-money-auto-note"].every((id) => m.includes(id))
        && !m.includes("money-scope-tabs")
        && !m.includes("st-money-pct") && !m.includes("st-money-save");
    })(),
    "a redesign that drops an id silently unbinds a handler");

  check("every control the robot page is bound to survived the regrouping",
    (() => {
      const all = fn + member("function robotMoneyCardHtml(st, money)");
      return ["st-auto", "style-tabs", "set-slots", "st-news", "set-autoentry",
        "vol-tabs", "st-vol", "st-ai", "st-conf", "st-rf", "st-rf-steps",
        "st-danger", "st-danger-sens"].every((id) => all.includes(id));
    })());

  /* Asked for after the grouping landed: keep the groups, drop the
     tiling. These are settings read in order, not dashboard tiles
     compared side by side - two columns of them makes the eye choose
     which of two cards to read first on every row. */
  check("one setting per row, full width - the group is not tiled",
    (() => {
      const r = rule("\\.sx-grp-cards");
      return /display:flex/.test(r) && /flex-direction:column/.test(r)
        && !/grid-template-columns/.test(r);
    })(),
    rule("\\.sx-grp-cards"));

  check("...and a card cannot sit narrower than the row it owns",
    /inline-size:100%/.test(rule("\\.sx-grp-cards > \\.card")));

  check("the group owns its gap, so no card inside is shortened by a stacking margin",
    /\.sx-grp-cards, \.robot-groups/.test(CSS),
    "see tests/card-stacking.test.js - this list is the thing that rots");
}

section("4b. MetaTrader answers its one question first");

{
  const v = APP.slice(APP.indexOf('${block("set-mt5"'), APP.indexOf('${block("set-personal"'));
  check("the connection state is at the head of the card",
    v.indexOf("setHeadHtml") < v.indexOf('id="s-path"')
    && /settings\.conn_live/.test(v) && /settings\.conn_down/.test(v),
    "it used to be the last line, under four inputs and three buttons");

  check("the four fields are a grid, so the buttons are on screen with them",
    /<div class="sx-fields">/.test(v)
    && (v.match(/class="field is-wide"/g) || []).length === 2,
    "four boxes in one column made the card taller than the viewport");

  check("...two to a row, one on a phone",
    /grid-template-columns:repeat\(2, minmax\(0, 1fr\)\)/.test(rule("\\.sx-fields"))
    && /@media \(max-width:560px\)\{ \.sx-fields\{ grid-template-columns:1fr \} \}/.test(CSS));

  check("every field and button kept its id",
    ["s-path", "s-login", "s-server", "s-pass", "s-save", "s-con", "s-dis", "s-msg"]
      .every((id) => v.includes(`id="${id}"`)));

  check("the chip is live, because a terminal drops without anybody clicking",
    (() => {
      const i = APP.indexOf('const chip = $("s-chip");');
      const b = APP.slice(i, i + 700);
      return i > 0 && /classList\.toggle\("is-ok", ok\)/.test(b)
        && /classList\.toggle\("is-off", !ok\)/.test(b);
    })(),
    "a card that states its state only at render time lies for as long as the page is open");

  check("...and the live update rewrites the text node, not the whole chip",
    (() => {
      const i = APP.indexOf('const chip = $("s-chip");');
      return /nodeType === 3/.test(APP.slice(i, i + 700));
    })(),
    "innerHTML would throw away the dot on every poll");
}

section("4c. Telegram says whether it is paired");

{
  const fn = member("function telegramPanelHtml()");
  check("paired / not paired / service down, in one chip at the top",
    /const tgState = tg\.running === false \? "warn" : chats\.length \? "ok" : "off";/.test(fn)
    && /chipId: "tg-chip"/.test(fn),
    "the page used to say it was working by NOT printing a warning");

  check("the bot's own name is on the head, where it identifies the section",
    /sub: botName/.test(fn));

  /* The switches are built by switchRow, which takes the id as a
     property rather than writing the attribute here, so the subject
     is the id appearing at all - not the shape it is passed in. */
  check("nothing in the pairing flow was disturbed",
    ["tg-code", "tg-copy", "tg-pair", "tg-test", "tg-msg", "tg-open", "tg-close", "tg-save"]
      .every((id) => fn.includes(id)));
}

section("4d. the update section");

{
  const v = APP.slice(APP.indexOf('${block("set-update"'), APP.indexOf('${block("set-system"'));
  check("both cards carry the shared head instead of a bare h3",
    (v.match(/setHeadHtml\(/g) || []).length === 2
    && !/<h3>\$\{I18N\.t\("upd\.status"\)\}<\/h3>/.test(v));

  check("every control on it survived",
    ["upd-auto", "upd-save-msg", "upd-current", "upd-current-build", "upd-last-check",
      "upd-chip", "upd-check", "upd-repair", "upd-stale", "upd-swap", "upd-build", "upd-result"]
      .every((id) => v.includes(id)));
}

section("6. the command centre below the account card");

{
  const fn = member("  command() {");
  /* The account's reference figures moved INTO the masthead card -
     all of the account in one container - so the panel that used to
     sit beside the limits is gone and its head with it. */
  check("the limits panel and the robots carry the shared head",
    (fn.match(/setHeadHtml\(/g) || []).length === 2
    && /class="card ccx-risk sx-card"/.test(fn)
    && !/class="card ccx-ref sx-card"/.test(fn));

  check("the robots card says how many are running",
    /chipId: "live-st-chip"/.test(fn) && /strategyItems\(\)\.filter/.test(fn),
    "an empty grid under a bare heading reads as a page that failed to load");

  check("...counted from the same list the cards below are drawn from",
    /const live = strategyItems\(\)\.filter\(\(x\) => x && x\.enabled\);/.test(fn),
    "two sources would let the count disagree with what is underneath it");

  check("the account container names the broker it is describing",
    /acc\.company, acc\.server, acc\.margin_mode/.test(
      fn.slice(fn.indexOf('class="ccx-head"'), fn.indexOf("ccx-rule"))),
    "the identity line under the account type is where the broker is now named");

  check("the risk panel is still only drawn when prop is on",
    (() => {
      /* The guard, not the whitespace between it and the section.
         The markup it wraps now carries a comment explaining whose
         rules those two bars belong to, and a regex that required
         the section tag to be the next thing after the `<hr>` failed
         on the comment while the guard itself was untouched. */
      const at = fn.indexOf("${propOn ?");
      if (at < 0) return false;
      const head = fn.slice(at, at + 1400);
      return /<hr class="ccx-sep" \/>/.test(head)
        && /<section class="card ccx-risk sx-card">/.test(head);
    })(),
    "two bars at 0% would be reporting a measurement nobody took");

  check("everything the command centre is bound to is still there",
    ["cmd-acc-type", "live-pos", "live-st", "live-st-wrap"]
      .every((id) => fn.includes(`id="${id}"`)));
}

{
  const fn = member("function posCardHead(title)");
  check("the positions heading states how much is open and what it is worth",
    /allPositions\(\)/.test(fn) && /fmtSigned\(net\)/.test(fn)
    && /id="pos-head-chip"/.test(fn),
    "the trader had to count the rows and add up the column themselves");

  check("...green when the book is up, amber when it is down, grey when it is empty",
    /const state = !rows\.length \? "off" : net >= 0 \? "ok" : "warn";/.test(fn));

  check("an empty book says so rather than showing a zero",
    /I18N\.t\("status\.no_positions"\)/.test(fn));

  check("the close-all button is untouched",
    /class="pos-flat" data-flatten disabled/.test(fn));
}

section("the three packs");

for (const key of ["grp_trading", "grp_trading_sub", "grp_size", "grp_size_sub",
  "grp_protect", "grp_protect_sub", "conn_live", "conn_down", "conn_paired",
  "conn_unpaired", "mt5_account", "mt5_account_sub"]) {
  check("settings." + key + " in all three packs",
    PACKS.every(([, p]) => p.settings && p.settings[key]),
    PACKS.filter(([, p]) => !(p.settings && p.settings[key])).map(([c]) => c).join(","));
}

console.log("\n" + (pass + fail) + " checks, " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
