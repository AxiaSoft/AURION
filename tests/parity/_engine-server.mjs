/* A stand-in engine, in its OWN PROCESS.
 *
 * It has to be its own process. The harness asks the C# for its answers
 * with execFileSync, which blocks the Node event loop until the child
 * exits - so a server running inside the harness cannot answer anything
 * the C# asks it. Every request from the C# side timed out, the run took
 * two and a half minutes instead of two seconds, and `healthy` came back
 * false: a harness fault that looked exactly like a broken port.
 *
 * Prints its port on the first line of stdout, then serves until killed.
 */
import http from "node:http";

const engineDir = process.argv[2] || "";

const server = http.createServer((req, res) => {
  const url = req.url || "/";
  const json = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.startsWith("/health")) {
    json(200, { ok: true, build_id: "feedfacefeedface", pid: 4242,
                source_dir: engineDir, started_at: "2026-10-05T00:00:00Z" });
  } else if (url.startsWith("/slow")) {
    /* Never answers. This is the case the busy/offline rule exists for:
       one request taking too long while the engine is plainly alive. */
  } else if (url.startsWith("/notjson")) {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("this is not json at all");
  } else if (url.startsWith("/empty")) {
    res.writeHead(204);
    res.end();
  } else if (url.startsWith("/boom")) {
    json(500, { ok: false, error: "exploded" });
  } else if (url.startsWith("/echo")) {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => json(200, { ok: true, saw: Buffer.concat(chunks).toString("utf8") }));
  } else {
    json(404, { ok: false, error: "nope" });
  }
});

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(String(server.address().port) + "\n");
});
