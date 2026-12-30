"use strict";

/*
 * The engine's EA route is the one HTTP body it parses itself. `Request.body`
 * aggregates every incoming byte, so applying a JSON schema after it returns
 * is too late to protect the process. Execute the extracted streaming helper
 * with a synthetic ASGI request to pin its allocation boundary.
 *
 *   node tests/audit-engine-ingest-limits.test.cjs
 */

const assert = require("assert");
const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.resolve(process.env.AURION_ENGINE_SERVER_PATH || path.join(ROOT, "engine", "aurion", "api", "server.py"));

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

const py = pythonCommand();
const program = String.raw`
import ast
import asyncio
from pathlib import Path
import sys

source_path = Path(sys.argv[1])
tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
node = next((n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == "_limited_body"), None)
assert node is not None, "streaming body limiter is missing"
module = ast.Module(body=[node], type_ignores=[])
ast.fix_missing_locations(module)
ns = {"Request": object}
exec(compile(module, str(source_path), "exec"), ns)
read = ns["_limited_body"]

class Request:
    def __init__(self, chunks): self.chunks = chunks
    async def stream(self):
        for chunk in self.chunks:
            yield chunk

async def main():
    assert await read(Request([b"ab", b"cd"]), 4) == b"abcd"
    assert await read(Request([b"ab", b"cde"]), 4) is None

asyncio.run(main())
`;
const run = spawnSync(py.cmd, [...py.prefix, "-c", program, SERVER], { encoding: "utf8" });
assert.strictEqual(run.status, 0, String(run.stderr || run.stdout).trim());

const source = require("fs").readFileSync(SERVER, "utf8");
assert.ok(/MAX_EA_INGEST_BYTES\s*=\s*4 \* 1024 \* 1024/.test(source), "EA cap is not four MiB");
assert.ok(/raw = await _limited_body\(request, MAX_EA_INGEST_BYTES\)/.test(source), "EA route still calls unbounded Request.body()");
assert.ok(/payload_too_large[\s\S]{0,120}status_code=413/.test(source), "oversize EA post is not rejected with 413");

console.log("PASS  EA ingest stops streaming before it aggregates a body over four MiB");
