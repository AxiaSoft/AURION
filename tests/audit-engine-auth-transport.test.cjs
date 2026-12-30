"use strict";

/*
 * HTTP query credentials turn URLs into bearer tokens: browser history,
 * support screenshots, proxy logs and copied links all become authority. The
 * browser WebSocket API cannot set headers, so it is the one explicit opt-in.
 *
 * This harness patches out localauth's package import and executes its public
 * parser, then checks the two call sites. It fails against the pre-S-026
 * implementation where the default HTTP path accepted `?token=`.
 *
 *   node tests/audit-engine-auth-transport.test.cjs
 */

const assert = require("assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const AUTH = path.resolve(process.env.AURION_LOCALAUTH_PATH || path.join(ROOT, "engine", "aurion", "api", "localauth.py"));
const SERVER = fs.readFileSync(path.join(ROOT, "engine", "aurion", "api", "server.py"), "utf8");

function pythonCommand() {
  const candidates = process.platform === "win32"
    ? [["py", ["-3"]], ["python", []], ["python3", []]]
    : [["python3", []], ["python", []]];
  for (const [cmd, prefix] of candidates) {
    const probe = spawnSync(cmd, [...prefix, "-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0 && String(probe.stdout).trim() === "3") return { cmd, prefix };
  }
  throw new Error("a Python 3 interpreter is required");
}

let passed = 0;
const failed = [];
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("PASS  " + name);
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
    console.log("FAIL  " + name + " — " + err.message);
  }
}

check("header transport is default; query transport needs an explicit WebSocket opt-in", () => {
  const py = pythonCommand();
  const program = String.raw`
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text(encoding="utf-8")
source = source.replace("from ..config import ROOT", "ROOT = Path('.')")
source = source.replace("from ..util.log import get as get_log", "def get_log(_):\n    class L:\n        def exception(self, *args, **kwargs): pass\n        def info(self, *args, **kwargs): pass\n        def error(self, *args, **kwargs): pass\n    return L()")
ns = {"__name__": "localauth_harness", "__file__": sys.argv[1]}
exec(compile(source, sys.argv[1], "exec"), ns)
presented = ns["presented"]
headers = {}
query = {"token": "url-secret"}
assert presented(headers, query) == "", "HTTP default accepted ?token="
assert presented({"x-aurion-token": "header-secret"}, query) == "header-secret"
assert presented(headers, query, allow_query=True) == "url-secret"
`;
  const result = spawnSync(py.cmd, [...py.prefix, "-c", program, AUTH], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, String(result.stderr || result.stdout).trim());
});

check("HTTP middleware cannot pass query parameters into the engine-token parser", () => {
  assert.ok(
    /localauth\.presented\(request\.headers\)/.test(SERVER),
    "HTTP auth still passes request.query_params",
  );
  assert.ok(
    /localauth\.presented\(ws\.headers, ws\.query_params, allow_query=True\)/.test(SERVER),
    "WebSocket query exception is not explicit",
  );
  assert.ok(
    /desk_offered = localauth\.presented\(request\.headers\)/.test(SERVER),
    "EA route can still use an engine token from a URL",
  );
});

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.error(failed.join("\n"));
  process.exitCode = 1;
}
