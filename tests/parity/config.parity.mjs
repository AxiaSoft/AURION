/* Does native/AurionDesk.Core/Config.cs keep the user's settings exactly
 * as backend/src/config.js keeps them?
 *
 * This is the port with the most to lose. config.js owns the live
 * settings - MT5 credentials, licence OTP, risk caps - and it does
 * something that turns any formatting difference into a hard failure:
 *
 *     if (fs.readFileSync(CONFIG, "utf8") !== text)
 *       throw new Error("config save verification failed");
 *
 * It reads back what it wrote and compares the bytes. So a serialiser
 * that escapes Persian as \uXXXX, or prints 1e21 as 1E+21, or sorts the
 * keys, does not produce a slightly different file - it makes saving a
 * setting impossible. Every `save` step below is therefore compared as
 * raw file text, not as a parsed object.
 *
 * The questions also cover the rules that exist to protect the user:
 * runtime-state is an overlay and must not be able to introduce a
 * database url, an OTP secret or an MT5 password; the backup must never
 * contain secrets; a missing config is a fresh install and is created
 * from the factory defaults; an existing one is never overwritten.
 *
 *   node tests/parity/config.parity.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { makeJudge, requireDotnet, askTheCSharp } from "./_harness.mjs";

const { ok, same, die, finish } = makeJudge("config");
requireDotnet("config");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-config-"));
const mk = (who) => {
  const data = path.join(tmp, who, "data");
  const conf = path.join(tmp, who, "config");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(conf, { recursive: true });
  return { data, conf, root: path.join(tmp, who) };
};
const js = mk("js");
const cs = mk("cs");

/* ------------------------------------------------------------ the config */

const factory = {
  runtime: { mode: "paper", tick_ms: 250 },
  prop: { enabled: false, active_profile: "ftmo", profile: { daily_dd: 5 } },
  execution: { kill_switch_default: true, flatten_on_disconnect: false },
  mt5: { terminal_path: "C:\\\\Program Files\\\\MetaTrader 5\\\\terminal64.exe", login: 123456, server: "Broker-Demo", portable: true, password: "hunter2" },
  ai: { enabled: true, min_bars_to_train: 500, retrain_every_bars: 100, online_learning: false, confidence_threshold: 0.62 },
  license: { otp: { smtp_host: "smtp.example.com", smtp_user: "u", smtp_pass: "p" } },
  billing: { zarinpal: { sandbox: true, merchant_id: "secret-merchant" } },
  database: { url: "postgres://user:pw@host/db" },
  default_language: "fa",
};

/* The settings a real user's file actually contains, in the shapes that
   break serialisers: Persian text, a Windows path, numbers that print
   differently in .NET, empty containers, deep nesting, nulls. */
const nasty = {
  "عنوان": "آرین — حساب اصلی",
  quote: 'he said "no"',
  back: "C:\\path\\to\\file",
  tabbed: "a\tb\nc\rd\be\ff",
  control: "\u0000\u0001\u001f",
  emoji: "نمودار 📈 سبز",
  empty_obj: {},
  empty_arr: [],
  nested: { a: { b: { c: { d: [1, 2, { e: null }] } } } },
  numbers: {
    zero: 0, negzero: -0, one: 1, onepointzero: 1.0, half: 0.5,
    tiny: 1e-7, tinier: 5e-324, small: 0.000001, smaller: 0.0000001,
    big: 1e21, bigger: 1.7976931348623157e308, round: 1e20,
    frac: 0.1, third: 0.3333333333333333, neg: -42.5,
    sci: 1.23e-15, exact: 9007199254740991,
  },
  truthy: [true, false, null, "", 0],
};

const base = { ...factory, ...nasty };

/* The factory file has to exist in both config directories BEFORE
   either side starts, because config.js resolves which factory file to
   use once, at module load. Writing it as the second step of the script
   meant the JavaScript had already settled on the repository's own
   config/aurion.factory.json while the C# found the temporary one -
   which is how the difference above was discovered. */
for (const dir of [js.conf, cs.conf]) {
  fs.writeFileSync(path.join(dir, "aurion.factory.json"),
                   JSON.stringify(factory, null, 2) + "\n");
}

/* ------------------------------------------------------------ the script */

const script = [];
const push = (s) => { script.push(s); return s; };

/* 1. A fresh install: no config, a factory file present. */
push({ op: "deleteConfig" });
push({ op: "ensure" });
push({ op: "readConfig" });
push({ op: "load" });

/* 2. Ensure again: an existing config must never be overwritten. */
push({ op: "writeFile", where: "config", name: "aurion.json", text: JSON.stringify({ mine: true, "فارسی": "بله" }, null, 2) + "\n" });
push({ op: "ensure" });
push({ op: "readConfig" });

/* 3. A broken factory file - the hard-coded fallback shape. */
push({ op: "deleteConfig" });
push({ op: "writeFile", where: "config", name: "aurion.factory.json", text: "{ not json" });
push({ op: "ensure" });
push({ op: "readConfig" });
push({ op: "writeFile", where: "config", name: "aurion.factory.json", text: '"a string, not an object"' });
push({ op: "deleteConfig" });
push({ op: "ensure" });
push({ op: "readConfig" });

/* 4. The real work: save the nasty config and compare the bytes. */
push({ op: "save", data: base });
push({ op: "readConfig", tag: "saved" });
push({ op: "readFile", name: "runtime-state.json", tag: "overlay-written" });
push({ op: "readFile", name: "settings-backup.json", tag: "backup" });

/* 5. Save again - the backup and the .bak of the overlay now exist. */
push({ op: "save", data: { ...base, runtime: { mode: "live", tick_ms: 100 } } });
push({ op: "readConfig" });
push({ op: "readFile", name: "runtime-state.json" });
push({ op: "readFile", name: "runtime-state.bak.json" });
push({ op: "readFile", name: "settings-backup.json" });

/* 6. The overlay must not be able to introduce secrets. */
push({ op: "writeFile", name: "runtime-state.json", text: JSON.stringify({
  runtime: { mode: "overlaid" },
  database: { url: "postgres://attacker/evil" },
  license: { otp: { smtp_host: "smtp.attacker", smtp_pass: "stolen" } },
  mt5: { password: "overwritten", login: 999999 },
  __proto__: { polluted: true },
  nested: { __proto__: { polluted: true }, constructor: 1, ok: 2 },
}, null, 2) });
push({ op: "load", tag: "overlaid" });

/* 7. An overlay that is too large is ignored; the .bak is then used. */
push({ op: "writeFile", name: "runtime-state.json", text: JSON.stringify({ runtime: { pad: "x".repeat(70000) } }) });
push({ op: "writeFile", name: "runtime-state.bak.json", text: JSON.stringify({ runtime: { mode: "from-the-backup" } }) });
push({ op: "load", tag: "from-bak" });

/* 8. A corrupt overlay, and ones that are not objects at all. */
for (const text of ["}{", "null", '"a string"', "[1,2,3]", "123", ""]) {
  push({ op: "writeFile", name: "runtime-state.json", text });
  push({ op: "writeFile", name: "runtime-state.bak.json", text: "{}" });
  push({ op: "load" });
}

/* 9. deepUpdate and sanitizeOverlay on their own. */
const mergeCases = [
  [{ a: 1 }, { a: 2 }],
  [{ a: { b: 1 } }, { a: { c: 2 } }],
  [{ a: { b: 1 } }, { a: 5 }],
  [{ a: 5 }, { a: { b: 1 } }],
  [{ a: [1, 2] }, { a: [3] }],
  [{ a: { b: 1 } }, { a: [3] }],
  [{ a: [1] }, { a: { b: 2 } }],
  [{}, { fresh: "key" }],
  [{ a: 1 }, null],
  [{ a: 1 }, "not an object"],
  [{ a: 1 }, { __proto__: { bad: 1 }, constructor: 2, prototype: 3, good: 4 }],
  [{ a: { b: { c: 1 } } }, { a: { b: { c: 2, d: 3 } } }],
  [{ a: null }, { a: { b: 1 } }],
  [{ a: { b: 1 } }, { a: null }],
];
for (const [b, p] of mergeCases) push({ op: "deepUpdate", base: b, patch: p });
for (const [, p] of mergeCases) push({ op: "sanitize", data: p });
push({ op: "sanitize", data: nasty });

/* 10. slimState, including sections that are missing or the wrong type. */
for (const d of [base, {}, { runtime: null }, { runtime: [1, 2] }, { runtime: "x" },
                 { prop: { enabled: true } }, { mt5: { login: 0, password: "x" } },
                 { ai: { enabled: false, confidence_threshold: null } },
                 { default_language: null }, { execution: 0 }]) {
  push({ op: "slim", data: d });
}

/* 11. The serialiser itself, since everything above rests on it. */
for (const d of [base, nasty, factory, {}, [], null, [[]], { "": "" },
                 { a: [{ b: [] }, {}] }, "top level string", 42, true]) {
  push({ op: "stringify", data: d });
  /* Compact, too. JSON.stringify with no space argument is not
     "indented by zero" - it has no newlines and no space after the
     colon, and the engine is sent its bodies that way. A writer that
     pretty-printed at indent 0 shipped a different payload on the wire
     and was only caught by an /echo endpoint. */
  push({ op: "stringifyCompact", data: d });
}
/* Numbers are where a JSON writer quietly diverges, and the file is
   compared byte for byte, so the corpus is deliberately unkind: the
   boundaries of positional notation (1e-7 and 1e21), values whose
   shortest round-trip form has seventeen significant digits, both
   denormal ends, and the ones that caught a bug here already. */
const numbers = [0, -0, 1, -1, 0.5, 1 / 3, 1e-6, 1e-7, 1e-21, 1e20, 1e21, 1e22,
  5e-324, 1.7976931348623157e308, 123456789012345680000, 0.1 + 0.2,
  -2.5e-9, 9007199254740991, 100, 1.5, 2.675, 1e6, 1.0000000000000002,
  2 ** 53, 2 ** 53 + 2, -(2 ** 53), 1234567890123456789, 99999999999999999999,
  0.000001, 0.0000001, 1e-10, 1.23456789e-8, 5e-7, 1e15, 1e16, 1e17,
  -1e21, -1e-7, 4.35, 1.005, 0.07, 1e-300, 1e300, 2.2250738585072014e-308,
  -0.0000001, 123.456e10, 7e-5, 1 / 7, 1e-5 / 3];
for (const n of numbers) push({ op: "number", n });

/* 12. ensureDirs. */
push({ op: "ensureDirs" });

/* ------------------------------------------------- what the JavaScript does */

process.env.AURION_DATA_DIR = js.data;
process.env.AURION_CONFIG_DIR = js.conf;
const require = createRequire(import.meta.url);
const config = require("../../backend/src/config.js");
const paths = require("../../backend/src/paths.js");

const slurp = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };

const mine = script.map((s) => {
  try {
    switch (s.op) {
      case "ensure": config.ensureConfig(); return "ensured";
      case "load": return config.load();
      case "save": return config.save(JSON.parse(JSON.stringify(s.data)));
      case "slim": return config.slimState(s.data);
      case "stringify": return JSON.stringify(s.data, null, 2) + "\n";
      case "stringifyCompact": return JSON.stringify(s.data) ?? null;
      case "number": return String(s.n);
      case "deepUpdate": return config.deepUpdate(JSON.parse(JSON.stringify(s.base)), s.patch);
      case "sanitize": return config.sanitizeOverlay(s.data);
      case "ensureDirs":
        config.ensureDirs();
        return fs.readdirSync(js.data, { withFileTypes: true })
          .filter((e) => e.isDirectory()).map((e) => e.name).sort();
      case "readFile": return slurp(path.join(js.data, s.name));
      case "readConfig": return slurp(paths.CONFIG);
      case "writeFile": {
        const target = path.join(s.where === "config" ? js.conf : js.data, s.name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, s.text);
        return "written";
      }
      case "deleteConfig": try { fs.unlinkSync(paths.CONFIG); } catch { /* */ } return "deleted";
      default: return "unknown-op";
    }
  } catch {
    return "throw";
  }
});

let theirs;
try {
  theirs = askTheCSharp({
    configScript: script, dataDir: cs.data, configDir: cs.conf, root: repoRoot,
  });
} catch (e) {
  die("the C# could not answer at all", String(e && e.message ? e.message : e));
}

const align = (v) => v ?? null;

const label = (i) => `step ${i} (${script[i].op}${script[i].name ? " " + script[i].name : ""}${script[i].n !== undefined ? " " + String(script[i].n) : ""})`;

same(`the whole script, ${script.length} steps`,
     mine.map(align), (theirs.configScript || []).map(align), label);

/* --------------------------------------------------- and the facts behind it */

/* Looked up by tag rather than by counting occurrences - the first
   version of this counted, got the indices wrong, and reported five
   failures against a transcript that had just agreed on all 123 steps.
   A check that can be wrong about which answer it is reading is not a
   check. */
const at = (tag) => {
  const i = script.findIndex((s) => s.tag === tag);
  if (i < 0) throw new Error("no step tagged " + tag);
  return mine[i];
};

const savedText = at("saved");
ok(typeof savedText === "string" && savedText.includes("آرین"),
   "Persian is written as itself, not as \\uXXXX",
   "if this ever escapes, every save fails its own verification");
ok(typeof savedText === "string" && savedText.includes('"big": 1e+21'),
   "numbers keep JavaScript's spelling", "1e+21, not 1E+21");

const backup = at("backup");
ok(typeof backup === "string" && !backup.includes("hunter2") && !backup.includes("smtp_pass")
   && !backup.includes("secret-merchant"),
   "the backup contains no password, no otp secret and no merchant id");

const overlaid = at("overlaid");
ok(overlaid && overlaid.runtime && overlaid.runtime.mode === "overlaid",
   "the overlay really is being applied", "otherwise the next three prove nothing");
ok(overlaid && overlaid.database && overlaid.database.url && !String(overlaid.database.url).includes("attacker"),
   "the overlay cannot replace the database url");
ok(overlaid && overlaid.license.otp.smtp_host === "smtp.example.com",
   "the overlay cannot replace the otp configuration");
ok(overlaid && overlaid.mt5.password === "hunter2" && overlaid.mt5.login === 999999,
   "the overlay cannot replace the mt5 password, but may set the login");

const fromBak = at("from-bak");
ok(fromBak && fromBak.runtime && fromBak.runtime.mode === "from-the-backup",
   "an oversized overlay is skipped and the backup is used instead");

fs.rmSync(tmp, { recursive: true, force: true });
finish();
