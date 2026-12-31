"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const results = [];
function check(name, ok, detail = "") {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

const sounds = ["alert", "chime", "ding", "fall", "rise", "soft"];
for (const name of sounds) {
  const file = path.join(ROOT, "apps", "web", "assets", "sounds", `${name}.ogg`);
  let bytes = Buffer.alloc(0);
  try { bytes = fs.readFileSync(file); } catch { /* reported below */ }
  check(`${name}.ogg is shipped as Ogg audio`, bytes.length >= 64 && bytes.subarray(0, 4).equals(Buffer.from("OggS")),
    `${bytes.length} bytes`);
}

const desk = read("backend/src/index.js");
check("the desk serves ordinary web assets", /express\.static\(WEB/.test(desk) && !/require\("\.\/seal"\)/.test(desk));
check("the desk page and CSP hashes read index.html directly",
  /sendFile\(path\.join\(WEB, "index\.html"\)\)/.test(desk) && /fs\.readFileSync\(path\.join\(WEB, "index\.html"\), "utf8"\)/.test(desk));

const app = read("apps/web/js/app.js");
check("sound loading keeps original Ogg bytes", /SOUND_FILES\.set\(name, \{ url, bytes, buffer: null \}\)/.test(app));
check("a sound waits for its shipped Ogg before considering a tone",
  /if \(SOUND_FILES_LOADING\)[\s\S]{0,450}?SOUND_FILES\.has\(name\)\) playSoundFile\(name, level\)[\s\S]{0,160}?else playSynthSound\(name, level\)/.test(app));
check("a synthesized tone is limited to failed file playback", /function playSoundFile[\s\S]{0,800}if \(!buf \|\| !ctx\) \{ playSynthSound/.test(app));

const stage = read("installer/tools/stage.ps1");
check("the installer stages the readable desk entry and sound directory",
  /app\\apps\\web\\index\.html/.test(stage) && /Copy-Tree -From \(Join-Path \$Root "apps\/web"\)/.test(stage));
check("staging has no source-sealing mode", !/ProtectSources|\.sealed|aurion_seal|seal-payload/i.test(stage));

for (const file of ["start-aurion.cmd", "start-desk.cmd", "scripts/start.ps1"]) {
  const source = read(file);
  check(`${file} starts the ordinary desk entry`, /src\\index\.js/.test(source) && !/boot\.js|protection\.json/i.test(source));
}

const updater = read("backend/src/updater.js");
check("in-app updates have no installer-only refusal", !/protected_build_requires_msi|sealedRelease|RELEASE_PROTECTION_FILE/.test(updater));
check("GitHub updates still ship desk sounds and sources", /"apps\/web"/.test(read("backend/src/github-update.js")) && /"backend\/src"/.test(read("backend/src/github-update.js")));

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
