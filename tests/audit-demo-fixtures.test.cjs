/* S-021 - the published demo is a dump of 23 authenticated endpoints.
 *
 * apps/web/demo/fixtures.js is committed and served on GitHub Pages. It
 * is produced by scripts/capture-demo-fixtures.mjs, which signs in to a
 * running desk and writes the raw body of every response into the file,
 * unexamined. Among those endpoints: /api/users (gmail, phone,
 * timezone), /api/access (usernames and IP addresses), /api/license
 * (the identity a licence was issued to) and /api/host-logs.
 *
 * Capturing from a clean dev desk - which is what the committed file
 * happens to be - produces a clean fixture. Capturing from a real desk,
 * the obvious way to make the demo convincing, publishes a trader's
 * details. The engine masks mt5.password and the bot token behind
 * /v1/config and /v1/telegram, so those two were never the exposure;
 * everything else was.
 *
 * Two halves are checked: the tool now scrubs and then refuses, and the
 * artefact actually in the repository is clean.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let pass = 0;
let fail = 0;

function check(name, ok) {
  if (ok) {
    pass += 1;
  } else {
    fail += 1;
    console.log("FAIL: " + name);
  }
}

const tool = fs.readFileSync(path.join(ROOT, "scripts/capture-demo-fixtures.mjs"), "utf8");
const fixture = fs.readFileSync(path.join(ROOT, "apps/web/demo/fixtures.js"), "utf8");

/* ---- the tool ----------------------------------------------------- */

check("the capture tool scrubs before writing", /function scrub\(/.test(tool));
check("it knows which keys are nobody's business",
  /SECRET_KEYS/.test(tool) && ["gmail", "phone", "identity", "machine", "bot_token"]
    .every((k) => new RegExp(`["']${k}["']`).test(tool)));
check("it also scrubs free text, not just known keys",
  /email in text/.test(tool) && /bot token in text/.test(tool));
check("it re-reads the bytes it is about to publish", /function findLeaks\(/.test(tool));
check("it refuses to write when something survives",
  /REFUSING to write the fixture/.test(tool) && /process\.exit\(1\)/.test(tool));
check("the refusal happens before the file is written",
  tool.indexOf("REFUSING to write the fixture") < tool.indexOf("await fs.writeFile(OUT"));
check("it reports what it redacted", /redacted \$\{redactions\.length\}/.test(tool));

/* Honest path: the tool must still capture a usable fixture. */
check("it still captures every endpoint the desk calls",
  /const PATHS = \[/.test(tool) && (tool.match(/"\/api\//g) || []).length > 15);
check("it still writes the fixture file", /await fs\.writeFile\(OUT/.test(tool));
check("it still signs in through the freemium gate",
  /\/api\/auth\/license-session/.test(tool));

/* ---- the artefact in the repository ------------------------------- */

const emails = (fixture.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [])
  .filter((e) => !e.endsWith("@example.com"));
check("the published fixture carries no email address", emails.length === 0);

const tokens = fixture.match(/\b\d{6,}:[\w-]{30,}\b/g) || [];
check("the published fixture carries nothing shaped like a bot token", tokens.length === 0);

const ips = (fixture.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) || [])
  .filter((ip) => !ip.startsWith("127.") && ip !== "0.0.0.0" && !ip.startsWith("192.0.2."));
check("the published fixture carries no routable IP address", ips.length === 0);

const phones = fixture.match(/\+\d[\d\s()-]{7,}\d/g) || [];
check("the published fixture carries no phone number", phones.length === 0);

check("the published fixture still has the shapes the demo reads",
  /AURION_DEMO_FIXTURES/.test(fixture) && fixture.includes("/api/snapshot"));

console.log("");
console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
