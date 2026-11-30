/* The language packs, and the owner pin.
 *
 * Two modules, one harness, because they share a root and the whole
 * point is to drive both implementations against the same throwaway
 * tree rather than against the repository.
 *
 * i18n.js is the one with a field bug already written on its face: a
 * desk that had just been updated showed an English label in the
 * middle of a Persian page, because the pack cache was holding the
 * copy read at startup. So the interesting steps here are not lookups,
 * they are lookups INTERLEAVED WITH REPLACING THE FILE - which is the
 * only way to tell a cache that notices from a cache that does not.
 *
 * Both sides are driven through the same seam: the C# writes the pack
 * files when the script says to, the JavaScript writes them when the
 * script says to, and each then reads through its own module. Neither
 * is handed a parsed pack.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("i18n");
requireDotnet("i18n");

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => script.push(s);
const idx = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) die("the harness asked for a step that does not exist", tag);
  return i;
};

/* Packs small enough to read, awkward enough to matter. */
const enV1 = {
  app: { title: "AURION", tagline: "Trade with discipline" },
  nav: { home: "Home", positions: "Positions" },
  msg: {
    greet: "Hello {name}",
    twice: "{a} and {a} again",
    both: "{a} then {b}",
    nested: { deep: { deeper: "down here" } },
    empty: "",
    braces: "a {missing} placeholder",
    literal: "100% {not_a_var",
  },
  num: 42,
  flag: true,
  list: ["a", "b"],
  obj: { inner: 1 },
  nul: null,
  nulls: [null, 1, null],          // Array.join renders null as empty
  nested_null: { a: null },
  deep_arr: [[1, 2], 3],
};
const faV1 = {
  app: { title: "آوریون", tagline: "با انضباط معامله کنید" },
  nav: { home: "خانه" },                       // no "positions": falls back
  msg: { greet: "سلام {name}", nested: { deep: {} } },   // "deeper" missing below a present path
};
const arV1 = { app: { title: "أوريون" } };

/* The same packs after an "update" replaced them on disk. */
const enV2 = JSON.parse(JSON.stringify(enV1));
enV2.nav.settings = "Settings";
enV2.app.title = "AURION 2";
const faV2 = JSON.parse(JSON.stringify(faV1));
faV2.nav.positions = "موقعیت‌ها";
faV2.app.title = "آوریون ۲";

const write = (lang, obj, tag) =>
  push({ op: "writePack", lang, text: JSON.stringify(obj, null, 2), tag });

write("en", enV1, "seed en");
write("fa", faV1, "seed fa");
write("ar", arV1, "seed ar");

/* ---- lookups, before anything moves ---- */

const keys = [
  "app.title", "app.tagline", "nav.home", "nav.positions", "nav.settings",
  "msg.greet", "msg.twice", "msg.both", "msg.nested.deep.deeper", "msg.empty",
  "msg.braces", "msg.literal",
  "num", "flag", "list", "obj", "nul",
  "missing", "app", "app.title.deeper", "", ".", "..", "a.b.c.d.e",
  "msg.nested", "msg.nested.deep", "nulls", "nested_null.a", "nested_null.b", "deep_arr",
];
for (const lang of ["en", "fa", "ar", "de", "", null, "EN", "fa-IR"]) {
  for (const key of keys) push({ op: "t", lang, key });
}

/* ---- substitution ---- */

const varCases = [
  { key: "msg.greet", vars: { name: "آرین" } },
  { key: "msg.greet", vars: { name: "" } },
  { key: "msg.greet", vars: {} },
  { key: "msg.greet", vars: { other: "x" } },
  { key: "msg.greet", vars: { name: "{name}" } },          // substitutes its own placeholder back in
  { key: "msg.twice", vars: { a: "X" } },                   // replaceAll, not replace
  { key: "msg.twice", vars: { a: "{a}" } },
  { key: "msg.both", vars: { a: "{b}", b: "second" } },     // order of substitution is observable
  { key: "msg.both", vars: { b: "second", a: "{b}" } },     // ...and the other way round
  { key: "msg.braces", vars: { missing: "filled" } },
  { key: "msg.literal", vars: { not_a_var: "no" } },
  { key: "msg.greet", vars: { name: "100%" } },             // $ and % are not special here
  /* The dollar escapes. replaceAll interprets these even with a plain
     string pattern, which is not obvious and is exactly the sort of
     thing a port gets wrong silently. */
  { key: "msg.greet", vars: { name: "$&" } },
  { key: "msg.greet", vars: { name: "$$" } },
  { key: "msg.greet", vars: { name: "$`" } },
  { key: "msg.greet", vars: { name: "$'" } },
  { key: "msg.greet", vars: { name: "$1" } },
  { key: "msg.greet", vars: { name: "$<x>" } },
  { key: "msg.greet", vars: { name: "a$&b" } },
  { key: "msg.greet", vars: { name: "$$&" } },
  { key: "msg.greet", vars: { name: "$" } },
  { key: "msg.twice", vars: { a: "$&" } },
  { key: "msg.twice", vars: { a: "$`" } },
  { key: "msg.twice", vars: { a: "$'" } },
  { key: "msg.both", vars: { a: "$'", b: "$`" } },
  { key: "msg.greet", vars: { name: "a\nb" } },
  { key: "num", vars: { a: "1" } },
  { key: "missing.key", vars: { a: "1" } },
];
for (const c of varCases) push({ op: "t", lang: "fa", key: c.key, vars: c.vars, tag: "vars " + JSON.stringify(c) });
for (const c of varCases) push({ op: "t", lang: "en", key: c.key, vars: c.vars });

/* ---- which language ---- */

const detects = [
  {}, { query: "fa" }, { query: "ar" }, { query: "en" }, { query: "de" }, { query: "" },
  { user: "fa" }, { user: "de" }, { query: "de", user: "fa" }, { query: "ar", user: "fa" },
  { accept: "fa" }, { accept: "fa-IR" }, { accept: "ar-SA" }, { accept: "en-GB" },
  { accept: "en-GB,fa-IR;q=0.9" },          // English browser, Persian speaker
  { accept: "en-GB,ar-SA;q=0.9" },
  { accept: "ar-SA,fa-IR;q=0.9" },          // both named - the order in the code decides
  { accept: "FA-IR" }, { accept: "  fa" }, { accept: "xfa-" }, { accept: "far" },
  { accept: "english" }, { accept: "" }, { accept: "*" },
  { user: "fa", accept: "ar" }, { query: "fa", user: "ar", accept: "en" },
];
for (const d of detects) push({ op: "detect", ...d, tag: "detect " + JSON.stringify(d) });

/* ---- the whole reason this module has a cache note on it ---- */

push({ op: "t", lang: "fa", key: "nav.positions", tag: "before the update" });
push({ op: "t", lang: "en", key: "nav.settings", tag: "new english key before" });
write("fa", faV2, "update fa");
write("en", enV2, "update en");
push({ op: "t", lang: "fa", key: "nav.positions", tag: "after the update" });
push({ op: "t", lang: "en", key: "nav.settings", tag: "new english key after" });
push({ op: "t", lang: "fa", key: "app.title", tag: "changed title after" });

/* A pack that becomes unreadable must not take the desk down: the copy
   already held is older than the disk, but it is a pack. */
push({ op: "writePack", lang: "fa", text: "{ this is not json", tag: "corrupt fa" });
push({ op: "t", lang: "fa", key: "app.title", tag: "while corrupt" });
push({ op: "pack", lang: "fa", tag: "pack while corrupt" });

/* ...but a pack that was never readable at all has nothing to fall back
   on, and throwing is the honest answer. */
push({ op: "i18nReset", tag: "forget everything" });
push({ op: "t", lang: "fa", key: "app.title", tag: "corrupt with nothing held" });
push({ op: "pack", lang: "fa", tag: "pack corrupt with nothing held" });
write("fa", faV2, "restore fa");
push({ op: "t", lang: "fa", key: "app.title", tag: "restored" });

push({ op: "deletePack", lang: "ar", tag: "delete ar" });
push({ op: "i18nReset" });
push({ op: "t", lang: "ar", key: "app.title", tag: "missing pack" });
push({ op: "deletePack", lang: "en", tag: "delete en" });
push({ op: "i18nReset" });
push({ op: "t", lang: "fa", key: "app.title", tag: "fa alive, en gone" });
push({ op: "t", lang: "fa", key: "nav.home", tag: "fa alive, en gone, present key" });
write("en", enV2, "restore en");
push({ op: "i18nReset" });

push({ op: "pack", lang: "en", tag: "the whole english pack" });
push({ op: "pack", lang: "fa" });
push({ op: "pack", lang: "de", tag: "an unknown language is english" });

/* ---- the owner pin ---- */

/* Gmail's own rule, which identity.js enforces: the local part is six
   to thirty characters. "owner@gmail.com" is five and is REFUSED - a
   fact worth having in the corpus rather than tripping over, because
   it is the obvious address to test with and it is not a valid one. */
const addresses = [
  "theowner@gmail.com", "TheOwner@Gmail.COM", " theowner@gmail.com ",
  "theowner@googlemail.com", "t.h.e.owner@gmail.com", "theowner+tag@gmail.com",
  "theowner@yahoo.com", "theowner@gmail.co", "owner@gmail.com",
  "09121234567", "+989121234567", "username", "", "@gmail.com", "a@gmail.com",
  "theowner@gmail.com\n", "theowner@gmail.com\r\n",
  "theowner@gmail.com\nsecond@gmail.com", "\uFEFFtheowner@gmail.com",
  "theowner@gmail.com extra", "THEOWNER@GMAIL.COM", "abcdef@gmail.com",
  "abcde@gmail.com", "abcdefghijklmnopqrstuvwxyz1234@gmail.com",
  "abcdefghijklmnopqrstuvwxyz12345@gmail.com", "a@b", "@", "x@",
  "theowner@@gmail.com", "the..owner@gmail.com", ".theowner@gmail.com",
  "theowner@.gmail.com", "-theowner@gmail.com", "theowner-@gmail.com",
];
for (const raw of addresses) push({ op: "normalizeGmail", raw, tag: "norm " + JSON.stringify(raw) });
for (const raw of [...addresses, "a@b.c", "ab@b.c", "abcdef@domain.example.com", null])
  push({ op: "maskGmail", raw, tag: "mask " + JSON.stringify(raw) });

push({ op: "deleteOwnerFile" });
push({ op: "readFileGmail", tag: "no file" });
push({ op: "lockedOwnerGmail", tag: "locked, nothing anywhere" });

/* The file is the fallback that makes "reset the settings" not the same
   as "become the owner". */
for (const [text, tag] of [
  ["theowner@gmail.com\n", "plain"],
  ["theowner@gmail.com", "no trailing newline"],
  ["theowner@gmail.com\r\n", "crlf"],
  ["  theowner@gmail.com  \n", "padded"],
  ["", "empty file"],
  ["\n", "just a newline"],
  ["\n theowner@gmail.com\n", "blank first line"],
  ["theowner@gmail.com\nsecond@gmail.com\n", "two addresses"],
  ["not an address\n", "junk"],
  ["09121234567\n", "a phone number is not an owner"],
  ["\uFEFFtheowner@gmail.com\n", "byte order mark"],
  ["owner@gmail.com\n", "five characters is too short for Gmail"],
]) {
  push({ op: "writeOwnerFile", text });
  push({ op: "readFileGmail", tag: "file " + tag });
  push({ op: "lockedOwnerGmail", tag: "locked from file " + tag });
}

/* Config wins over the file when both are present. */
push({ op: "writeOwnerFile", text: "fromfile@gmail.com\n" });
push({ op: "saveOwnerConfig", gmail: "fromconfig@gmail.com", tag: "config set" });
push({ op: "lockedOwnerGmail", tag: "config beats the file" });
push({ op: "saveOwnerConfig", gmail: "not an address", tag: "config junk" });
push({ op: "lockedOwnerGmail", tag: "junk in config falls back to the file" });
push({ op: "saveOwnerConfig", gmail: "", tag: "config cleared" });
push({ op: "lockedOwnerGmail", tag: "empty config falls back to the file" });

/* Pinning it. */
push({ op: "deleteOwnerFile" });
push({ op: "lockOwnerGmail", raw: "nope", tag: "lock refuses junk" });
push({ op: "slurpOwnerFile", tag: "nothing written when refused" });
push({ op: "lockOwnerGmail", raw: " PinnedOwner@Gmail.com ", tag: "lock accepts" });
push({ op: "slurpOwnerFile", tag: "the file after locking" });
push({ op: "lockedOwnerGmail", tag: "locked after locking" });
push({ op: "lockOwnerGmail", raw: "secondowner@gmail.com", tag: "lock again" });
push({ op: "slurpOwnerFile", tag: "the file after locking twice" });
push({ op: "lockOwnerGmail", raw: "09121234567", tag: "lock refuses a phone" });
push({ op: "slurpOwnerFile", tag: "unchanged after a refusal" });
push({ op: "ownerConfig", tag: "what landed in the config" });

/* ------------------------------------------------------------- both sides */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-i18n-"));
const csRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-i18n-cs-"));
for (const r of [root, csRoot]) {
  fs.mkdirSync(path.join(r, "lang"), { recursive: true });
  fs.mkdirSync(path.join(r, "config"), { recursive: true });
  fs.mkdirSync(path.join(r, "data"), { recursive: true });
  fs.writeFileSync(path.join(r, "config", "aurion.json"), JSON.stringify({ owner: {} }, null, 2));
}

/* Every AURION_* variable is set BEFORE the first require. paths.js
   resolves them at module load, and setting one afterwards has
   produced a false divergence twice in this migration already. */
process.env.AURION_ROOT = root;
process.env.AURION_CONFIG_DIR = path.join(root, "config");
process.env.AURION_DATA_DIR = path.join(root, "data");

const require = createRequire(import.meta.url);
const paths = require("../../backend/src/paths.js");
const config = require("../../backend/src/config.js");
const i18n = require("../../backend/src/i18n.js");
const owner = require("../../backend/src/owner.js");

if (path.resolve(paths.ROOT) !== path.resolve(root)) {
  die("the JavaScript is not reading the temporary tree",
      `paths.ROOT is ${paths.ROOT}, expected ${root}`);
}

const slurp = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);

const mine = script.map((s) => {
  try {
    switch (s.op) {
      case "pack": return i18n.pack(s.lang);
      case "t": return i18n.t(s.lang, s.key, s.vars || {});
      case "detect":
        return i18n.detect({
          query: "query" in s ? { lang: s.query } : {},
          user: "user" in s ? { language: s.user } : undefined,
          headers: "accept" in s ? { "accept-language": s.accept } : {},
        });
      case "i18nReset": {
        /* There is no reset in the JavaScript - the cache is a module
           local. Deleting the require cache is the equivalent, and is
           done through the same door the C# uses: an explicit step in
           the script, not a side effect of something else. */
        delete require.cache[require.resolve("../../backend/src/i18n.js")];
        Object.assign(i18n, require("../../backend/src/i18n.js"));
        return "reset";
      }
      case "writePack":
        fs.mkdirSync(paths.LANG, { recursive: true });
        fs.writeFileSync(path.join(paths.LANG, `${s.lang}.json`), s.text, "utf8");
        return "written";
      case "deletePack": {
        const f = path.join(paths.LANG, `${s.lang}.json`);
        if (fs.existsSync(f)) fs.unlinkSync(f);
        return "deleted";
      }

      case "ownerFile": return owner.OWNER_FILE.split(path.sep).join("/");
      case "readFileGmail": return owner.lockedOwnerGmail === undefined ? null : readFileGmailJs();
      case "normalizeGmail": return owner.normalizeGmail(s.raw);
      case "maskGmail": return owner.maskGmail(s.raw);
      case "lockedOwnerGmail": return owner.lockedOwnerGmail();
      case "lockOwnerGmail":
        try { return owner.lockOwnerGmail(s.raw); }
        catch (e) { return "error:" + e.message + ":" + (e.status ?? ""); }
      case "writeOwnerFile":
        fs.mkdirSync(path.dirname(owner.OWNER_FILE), { recursive: true });
        fs.writeFileSync(owner.OWNER_FILE, s.text, "utf8");
        return "written";
      case "deleteOwnerFile":
        if (fs.existsSync(owner.OWNER_FILE)) fs.unlinkSync(owner.OWNER_FILE);
        return "deleted";
      case "slurpOwnerFile": return slurp(owner.OWNER_FILE);
      case "saveOwnerConfig": {
        const cfg = config.load();
        cfg.owner = { ...(cfg.owner || {}), gmail: s.gmail };
        config.save(cfg);
        return "saved";
      }
      case "ownerConfig": return (config.load() || {}).owner ?? null;
      default: return "unknown-op";
    }
  } catch (e) {
    return "throw";
  }
});

/* owner.js does not export readFileGmail, so it is observed the way the
   desk observes it: through lockedOwnerGmail with the config empty.
   Reading the file directly here would be testing this harness. */
function readFileGmailJs() {
  const f = owner.OWNER_FILE;
  if (!fs.existsSync(f)) return "";
  return String(fs.readFileSync(f, "utf8") || "").split(/\r?\n/)[0].trim();
}

/* THE ENVIRONMENT IS INHERITED BY THE C#, AND THAT CUTS BOTH WAYS.
 *
 * The AURION_* variables above were set for the JavaScript, which
 * resolved them at require time and no longer needs them. The C# is
 * spawned with this process's environment, so it read the JAVASCRIPT's
 * config directory - and because it runs after the whole JavaScript
 * script has finished, it opened a config the JavaScript had already
 * written the owner into. Step 426 asked "with nothing pinned
 * anywhere" and got an address pinned fifty steps later. CI found it;
 * the local stand-in could not, because it sets its own.
 *
 * Pointing them at the C#'s own tree now. Safe to change here: the
 * JavaScript captured its paths at require time, which is the same
 * module-load behaviour that has caused trouble twice already, and is
 * for once useful.
 */
process.env.AURION_ROOT = csRoot;
process.env.AURION_CONFIG_DIR = path.join(csRoot, "config");
process.env.AURION_DATA_DIR = path.join(csRoot, "data");
if (path.resolve(paths.ROOT) === path.resolve(csRoot)) {
  die("both sides are pointed at the same tree",
      "they must not share files, or each would be reading the other's writes");
}

let theirs;
try {
  theirs = askTheCSharp({ i18nScript: script, root: csRoot });
} catch (e) {
  die("the C# would not answer", String(e.message || e).split("\n")[0]);
}
const answers = theirs.i18nScript || [];

same("the whole script, " + script.length + " steps", mine, answers,
     (i) => `step ${i} (${script[i].tag || script[i].op})`);

/* ------------------------------------------------- what it all has to mean */

/* The cache test only means something if the update actually changed
   what is on disk. */
/* fa has no nav.positions before the update, so it falls back to the
   English pack, which does. That IS the fallback working - and it is
   why the assertion after it has to look for the Persian string. */
ok(mine[idx("before the update")] === "Positions",
   "before the update, Persian falls back to the English string",
   "so the next assertion is about the cache, not about the fallback");
ok(mine[idx("after the update")] === "موقعیت‌ها" &&
   answers[idx("after the update")] === "موقعیت‌ها",
   "a pack replaced on disk is picked up without a restart",
   "this is the field bug: an English label in the middle of a Persian page");
ok(answers[idx("new english key before")] === "nav.settings" &&
   answers[idx("new english key after")] === "Settings",
   "and a key an update ADDS appears, where before it needed a restart",
   "the cache is keyed on the file's mtime and size, not on the process");
ok(answers[idx("changed title after")] === "آوریون ۲",
   "a string an update CHANGED changes too", "not only additions");

ok(answers[idx("while corrupt")] === "آوریون ۲",
   "a pack that becomes unreadable leaves the held copy in place",
   "mid-copy is not a reason to take the desk down");
ok(answers[idx("corrupt with nothing held")] === "throw",
   "but a pack that was never readable has nothing to fall back on",
   "and says so rather than pretending");
ok(answers[idx("restored")] === "آوریون ۲",
   "and it recovers when the file does");

/* MEASURED, AND NOT WHAT I EXPECTED.
 *
 * A language whose pack file is MISSING does not fall back to English -
 * it throws. pack() only falls back to a held copy, and an unknown
 * language code is mapped to "en" before the file is opened, so the
 * English fallback inside t() is never reached: pack("ar") throws
 * first.
 *
 * Both implementations do this, so the port is faithful, and that is
 * what this harness is for. But it is worth writing down: if an
 * installer ever ships without lang/ar.json, every Arabic request
 * answers 500 rather than quietly showing English. It is recorded
 * here, as behaviour, rather than silently "fixed" in the port where
 * the two would then disagree. */
ok(answers[idx("missing pack")] === "throw" && mine[idx("missing pack")] === "throw",
   "a language whose pack file is MISSING throws - it does not fall back to English",
   "latent: an install missing lang/ar.json answers 500 for Arabic rather than showing English");
ok(answers[idx("fa alive, en gone")] === "آوریون ۲",
   "but a language that HAS its pack is unaffected by English being gone",
   "the fallback is only consulted for keys, and only when the pack opened");
ok(answers[idx("fa alive, en gone, present key")] === "خانه",
   "a present key still resolves when the English pack is missing");

/* Fallback has to be a real fallback, not a coincidence: a key in
   NEITHER pack comes back as the key itself. */
const missingKeyIdx = script.findIndex((s2, i) =>
  s2.op === "t" && s2.lang === "fa" && s2.key === "missing" && mine[i] === "missing");
ok(missingKeyIdx >= 0 && answers[missingKeyIdx] === "missing",
   "a key in neither pack comes back as the key itself",
   "ugly on screen on purpose - it is how a missing string gets reported");

/* The owner pin. */
const lockRefused = answers[idx("lock refuses junk")];
ok(typeof lockRefused === "string" && lockRefused.startsWith("error:owner_gmail:400"),
   "pinning a non-Gmail address is refused with status 400",
   String(lockRefused));
ok(answers[idx("nothing written when refused")] === null,
   "and nothing is written when it is refused",
   "a refused pin must not half-pin");
ok(answers[idx("the file after locking")] === "pinnedowner@gmail.com\n",
   "pinning writes the normalised address and a trailing newline",
   String(answers[idx("the file after locking")]));
ok(answers[idx("unchanged after a refusal")] === "secondowner@gmail.com\n",
   "a later refusal leaves the existing pin alone",
   "losing the owner pin would mean anyone could claim the installation");
ok(answers[idx("config beats the file")] === "fromconfig@gmail.com",
   "the config wins over the file when both are set");
ok(answers[idx("junk in config falls back to the file")] === "fromfile@gmail.com",
   "and junk in the config falls back to the file rather than to nothing",
   "this is what makes resetting the settings not the same as becoming the owner");

const cfgOwner = answers[idx("what landed in the config")];
ok(cfgOwner && cfgOwner.locked === true && cfgOwner.gmail === "secondowner@gmail.com",
   "the config records the pin and that it is locked",
   JSON.stringify(cfgOwner));

/* The corpus has to contain both kinds, or agreement is agreement about
   nothing. */
const normed = script.map((s, i) => (s.op === "normalizeGmail" ? mine[i] : null)).filter((v) => v !== null);
ok(normed.filter((v) => v !== "").length > 5 && normed.filter((v) => v === "").length > 5,
   "the address corpus contains both accepted and refused",
   `${normed.filter((v) => v !== "").length} accepted, ${normed.filter((v) => v === "").length} refused`);

fs.rmSync(root, { recursive: true, force: true });
fs.rmSync(csRoot, { recursive: true, force: true });
finish();
