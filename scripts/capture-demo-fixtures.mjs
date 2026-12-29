/**
 * Capture the desk's own API responses into the demo fixture file.
 *
 * The GitHub Pages build has no backend and no engine, so the desk there is
 * fed by apps/web/js/demo.js replaying canned responses.  Those responses are
 * captured from a real running desk rather than hand-written, because the
 * shapes are large, nested, and quietly load-bearing -- app.js reads fields
 * like strategy.auto_limit.left and prop.profile.label.fa, and a hand-made
 * fixture drifts from the real one the first time somebody adds a field.
 *
 * Usage, with the desk running on 8080:
 *
 *   node scripts/capture-demo-fixtures.mjs
 *   node scripts/capture-demo-fixtures.mjs --base http://127.0.0.1:8080
 *
 * It signs in through the freemium gate exactly as the browser does, so what
 * lands in the fixture is what a free visitor would really have seen.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const OUT = path.join(ROOT, "apps", "web", "demo", "fixtures.js");

const argBase = process.argv.indexOf("--base");
const BASE = argBase > -1 ? process.argv[argBase + 1] : "http://127.0.0.1:8080";

// GET endpoints the desk calls while a visitor clicks around.  Anything that
// writes is deliberately absent: the demo refuses those rather than faking a
// success, so there is nothing to capture for them.
const PATHS = [
  "/api/meta",
  "/api/license",
  "/api/snapshot",
  "/api/symbols",
  "/api/market/session",
  "/api/news",
  "/api/prop",
  "/api/agents",
  "/api/config",
  "/api/history?limit=400",
  "/api/logs?limit=200",
  "/api/logs?limit=400",
  "/api/access?limit=80",
  "/api/users",
  "/api/telegram",
  "/api/database",
  "/api/billing/plans",
  "/api/billing/history",
  "/api/updates",
  "/api/strategies/template",
  "/api/system/update/state",
  "/api/system/update/settings",
  "/api/host-logs",
];


/* ------------------------------------------------------------------ *
 * Scrubbing
 * ------------------------------------------------------------------ */

/* Keys whose value is never anybody's business in a public demo. The value
   is replaced, not deleted: demo.js reads these fields and a missing key is
   a different shape, which is the whole reason the fixture is captured
   rather than written by hand. */
const SECRET_KEYS = new Map([
  ["gmail", ""],
  ["email", ""],
  ["phone", ""],
  ["ip", "127.0.0.1"],
  ["identity", ""],
  ["machine", ""],
  ["machine_id", ""],
  ["token", ""],
  ["bot_token", ""],
  ["password", ""],
  ["secret", ""],
  ["license_key", ""],
  ["key", ""],
  ["public_url", ""],
  ["terminal_path", ""],
  ["url", ""],
]);

/* Free text can carry the same things in the middle of a sentence. */
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const TG_TOKEN = /\b\d{6,}:[\w-]{30,}\b/g;
const PHONE = /\+\d[\d\s()-]{7,}\d/g;

function scrub(value, where, log, key = "") {
  if (Array.isArray(value)) return value.map((v) => scrub(v, where, log, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.has(k) && typeof v !== "object") {
        if (v !== "" && v !== null && v !== undefined) log.push(`${where}  ${k}`);
        out[k] = SECRET_KEYS.get(k);
      } else {
        out[k] = scrub(v, where, log, k);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    let s = value;
    if (EMAIL.test(s)) { s = s.replace(EMAIL, "someone@example.com"); log.push(`${where}  ${key} (email in text)`); }
    if (TG_TOKEN.test(s)) { s = s.replace(TG_TOKEN, "000000:x"); log.push(`${where}  ${key} (bot token in text)`); }
    if (PHONE.test(s)) { s = s.replace(PHONE, "+00 000 0000"); log.push(`${where}  ${key} (phone in text)`); }
    return s;
  }
  return value;
}

/* The bytes that would be published, checked for the same things one last
   time. Loopback and the documented example address are allowed through
   because the demo is meant to look like a desk talking to itself. */
function findLeaks(text) {
  const found = [];
  const email = text.match(EMAIL) || [];
  for (const e of email) if (!e.endsWith("@example.com")) found.push("an email address: " + e);
  for (const t of text.match(TG_TOKEN) || []) found.push("something shaped like a bot token: " + t.slice(0, 12) + "…");
  for (const ip of text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) || []) {
    if (ip.startsWith("127.") || ip === "0.0.0.0" || ip.startsWith("192.0.2.")) continue;
    found.push("an IP address: " + ip);
  }
  return [...new Set(found)];
}

async function main() {
  const gate = await fetch(`${BASE}/api/auth/license-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "freemium" }),
  }).then((r) => r.json());

  if (!gate.ok) {
    console.error(`gate refused: ${gate.error || "unknown"} -- is the desk running on ${BASE}?`);
    process.exit(1);
  }
  const token = gate.data.token;

  const out = {};
  const redactions = [];
  for (const p of PATHS) {
    const res = await fetch(BASE + p, { headers: { authorization: `Bearer ${token}` } });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      console.warn(`skip ${p} -- not JSON (http ${res.status})`);
      continue;
    }
    out[p] = scrub(json, p, redactions);
    console.log(`${String(res.status).padEnd(4)} ${p}  ${text.length} bytes`);
  }

  // Nothing leaves this script unread.
  //
  // What is captured here is 23 AUTHENTICATED endpoints from whatever desk
  // the operator happens to point it at, and the result is committed and
  // published on GitHub Pages. /api/users carries gmail, phone and
  // timezone; /api/access carries usernames and IP addresses; /api/license
  // carries the identity a licence was issued to; /api/host-logs carries
  // whatever the logs carry. Capturing from a clean dev desk makes a clean
  // fixture, and capturing from a real one - which is the obvious way to
  // get a convincing demo - publishes a trader's details.
  //
  // The engine already masks mt5.password and the bot token behind
  // /v1/config and /v1/telegram, so those two were never in here. This is
  // everything else.
  if (redactions.length) {
    console.log("");
    console.log(`redacted ${redactions.length} field(s) before writing:`);
    for (const r of [...new Set(redactions)].sort()) console.log("  " + r);
  }

  // Written as a script that assigns a global, not as .json.  demo.js needs
  // the fixtures before app.js boots, and a <script> tag is the only way to
  // get a synchronous load that also survives being opened from file://,
  // where fetch and XMLHttpRequest on a sibling file are blocked outright.
  const banner = [
    "/* Generated by scripts/capture-demo-fixtures.mjs -- do not edit by hand.",
    " *",
    " * Captured responses from a real AURION desk, replayed by js/demo.js so",
    " * the GitHub Pages build has something to show.  Regenerate with the desk",
    " * running:  node scripts/capture-demo-fixtures.mjs",
    " */",
    "window.AURION_DEMO_FIXTURES = ",
  ].join("\n");

  const body = banner + JSON.stringify(out, null, 1) + ";\n";

  // A last read of the bytes themselves, not of the shapes. A field this
  // script has never heard of is exactly how the next leak gets in, so the
  // file is refused rather than written when one of these survives.
  const leaks = findLeaks(body);
  if (leaks.length) {
    console.error("");
    console.error("REFUSING to write the fixture: it still contains");
    for (const l of leaks) console.error("  " + l);
    console.error("");
    console.error("Add the field to SECRET_KEYS in this script, or capture from a");
    console.error("desk that has no real account on it. Nothing was written.");
    process.exit(1);
  }

  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, body);
  const size = (await fs.stat(OUT)).size;
  console.log(`\nwrote ${path.relative(ROOT, OUT)} -- ${Object.keys(out).length} endpoints, ${(size / 1024).toFixed(0)} KB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
