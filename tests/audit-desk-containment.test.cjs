"use strict";
/* Audit - what the desk window treats as "still the desk". Covers S-024.
 *
 * Each check asserts the SAFE behaviour, so a failure is a live finding.
 * Fails on the commit that recorded S-024; passes once it is fixed.
 *
 *   node tests/audit-desk-containment.test.cjs
 *
 * AppWindow.cs has two halves of one boundary:
 *
 *   IsDesk(uri)          - containment: may this stay in the WebView?
 *   OpenExternally(uri)  - disposal:    hand it to ShellExecute.
 *
 * OpenExternally grew a scheme allowlist (http/https/mailto) and its comment
 * explains why. IsDesk never got one. It read
 * `u.IsLoopback || scheme is data/blob/about`, and Uri.IsLoopback is true
 * for a local file: URI - verified in the .NET runtime source rather than
 * assumed: System.Private.Uri/src/System/Uri.cs, CreateHostStringHelper,
 * case Flags.BasicHostType -> `if (StaticInFact(flags, Flags.DosPath))
 * { host = string.Empty; }` then `// A empty host would count for a
 * loopback` -> `loopback = true` -> Flags.LoopbackHost -> IsLoopback.
 *
 * So file:///C:/Windows/System32/calc.exe satisfied IsDesk, and
 * NavigationStarting did not cancel it: the entire file: scheme sat inside
 * the containment boundary while the disposal half was busy refusing it.
 *
 * There is no .NET here, so the predicate is re-implemented from the C#
 * source text and exercised against both the old and the new shape. That is
 * weaker than running the real thing and is called out as such - but the
 * .NET behaviour it depends on is quoted from the runtime, not guessed, and
 * the source-shape checks below pin the C# itself.
 */
const fs = require("fs");
const path = require("path");

let ok = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { ok++; console.log("PASS", label); }
  else { fail++; console.log("FAIL", label, detail === undefined ? "" : detail); }
}

const REPO = path.resolve(__dirname, "..");
const APP = path.join(REPO, "installer", "window", "AppWindow.cs");
const src = fs.readFileSync(APP, "utf8");

const body = src.slice(src.indexOf("private static bool IsDesk"));
const isDesk = body.slice(0, body.indexOf(";") + 1);

/* ---------------------------------------------- the containment predicate */
check("IsDesk requires a scheme, not loopback alone",
  /u\.IsLoopback\s*&&\s*u\.Scheme is/.test(isDesk),
  "Uri.IsLoopback is true for file:///C:/... because the host is empty");
check("IsDesk does not admit the file scheme",
  !/"file"/.test(isDesk), isDesk.replace(/\s+/g, " ").slice(0, 200));
check("the in-window schemes the desk really uses are still admitted",
  /"http"/.test(isDesk) && /"https"/.test(isDesk),
  "a containment test that rejects the desk's own URL breaks the window");
check("data, blob and about are still admitted",
  /"data"/.test(isDesk) && /"blob"/.test(isDesk) && /"about"/.test(isDesk),
  "the splash and the error pages are built from these");

/* ------------------------------------------------- the disposal half, too */
const disposal = src.slice(src.indexOf("private static void OpenExternally"));
const disposalBody = disposal.slice(0, disposal.indexOf("\n    }\n") + 6);
check("OpenExternally still refuses anything but http, https and mailto",
  /Scheme is not \("http" or "https" or "mailto"\)/.test(disposalBody),
  "the two halves have to stay in step");
check("OpenExternally parses before it launches",
  disposalBody.indexOf("Uri.TryCreate") < disposalBody.indexOf("Process.Start"));

/* ------- the predicate's behaviour, re-implemented from the source text --- */
/* Modelling Uri.IsLoopback for the cases that matter. The file: row is the
   one the finding turns on and is quoted from the runtime source above. */
function isLoopbackDotNet(u) {
  // file:///C:/... -> empty host -> loopback (BasicHostType + DosPath).
  // file://localhost/... -> UncNameHelper also reports loopback.
  if (u.scheme === "file") return u.host === "" || u.host === "localhost";
  return ["127.0.0.1", "localhost", "::1", ""].includes(u.host);
}
function parse(uri) {
  const m = /^([a-z][a-z0-9+.-]*):(?:\/\/([^/?#]*))?/i.exec(uri);
  if (!m) return null;
  // The authority is user@host:port; IsLoopback is about the host alone.
  // Leaving the port on it was the first version of this model and it made
  // http://127.0.0.1:8080/ look non-loopback, i.e. the model was wrong and
  // the assertion was right. Fixed here rather than by relaxing the check.
  let host = (m[2] || "").toLowerCase();
  const at = host.lastIndexOf("@");
  if (at !== -1) host = host.slice(at + 1);
  if (host.startsWith("[")) host = host.slice(1, host.indexOf("]"));
  else if (host.includes(":")) host = host.slice(0, host.indexOf(":"));
  return { scheme: m[1].toLowerCase(), host };
}
const OLD = (uri) => {
  const u = parse(uri); if (!u) return false;
  return isLoopbackDotNet(u) || ["data", "blob", "about"].includes(u.scheme);
};
const NEW = (uri) => {
  const u = parse(uri); if (!u) return false;
  return (isLoopbackDotNet(u) && ["http", "https"].includes(u.scheme))
      || ["data", "blob", "about"].includes(u.scheme);
};

const HOSTILE = [
  "file:///C:/Windows/System32/calc.exe",
  "file:///C:/Users/trader/AppData/Roaming/AURION/data/jwt.secret",
  "file://localhost/C:/Windows/System32/calc.exe",
];
const LEGITIMATE = [
  "http://127.0.0.1:8080/",
  "http://localhost:8080/panel",
  "about:blank",
  "data:text/html,<p>splash</p>",
];

check("the old predicate admitted local file: URIs - the finding",
  HOSTILE.every(OLD), HOSTILE.filter((u) => !OLD(u)).join(" | "));
check("the new predicate rejects every one of them",
  HOSTILE.every((u) => !NEW(u)), HOSTILE.filter(NEW).join(" | "));
check("the new predicate still admits what the desk actually loads",
  LEGITIMATE.every(NEW), LEGITIMATE.filter((u) => !NEW(u)).join(" | "));
check("a rejected file: URI then meets the disposal allowlist, which also refuses it",
  HOSTILE.every((u) => !["http", "https", "mailto"].includes(parse(u).scheme)));

/* ------------------------------------- the workflow half of the same pass */
/* F-275 was recorded as an open interpolation of github.event.inputs.version
   into a pwsh block. It is already fixed, and this pins it: no GitHub
   expression may reach a run: block in either workflow, in any job. */
for (const wf of [path.join(REPO, ".github", "ci-workflow.yml"),
                  path.join(REPO, "installer", "ci", "build-msi.yml")]) {
  if (!fs.existsSync(wf)) { check(`${path.basename(wf)} exists`, false); continue; }
  const text = fs.readFileSync(wf, "utf8");
  const lines = text.split("\n");
  const offending = [];
  let inRun = false, runIndent = 0;
  for (const line of lines) {
    const m = /^(\s*)(- )?run:\s*\|?/.exec(line);
    if (m) { inRun = true; runIndent = m[1].length; continue; }
    if (inRun) {
      const indent = line.search(/\S/);
      if (indent !== -1 && indent <= runIndent) inRun = false;
      else if (line.includes("${{")) offending.push(line.trim().slice(0, 90));
    }
  }
  check(`${path.basename(wf)}: no GitHub expression is substituted into a run block`,
    offending.length === 0, offending.join(" | "));
}

console.log(`\n${ok} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
