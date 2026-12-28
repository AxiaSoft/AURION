"use strict";
/* Audit pass A2 - backend/src/updater.js install destination. Covers S-008.
 *
 * Asserts the SAFE behaviour, so a failure is a live finding. Fails on the
 * commit that recorded S-008; passes once it is fixed.
 *
 *   node backend/test/audit-a2-update-path.test.cjs
 *
 * Runs in a throwaway tree under /tmp. Never point it at the repository:
 * applyUpdate writes files.
 */
const https = require("https");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, execFile } = require("child_process");

let ok = 0, fail = 0;
const check = (l, c, d) => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, d === undefined ? "" : d)); };

const REPO = path.resolve(__dirname, "..", "..");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-s008-"));
const HOME = path.join(WORK, "home");
fs.mkdirSync(path.join(HOME, "config"), { recursive: true });
fs.mkdirSync(path.join(HOME, "data"), { recursive: true });
fs.mkdirSync(path.join(HOME, "scripts"), { recursive: true });
fs.cpSync(path.join(REPO, "backend"), path.join(HOME, "backend"), { recursive: true });

execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", path.join(WORK, "key.pem"),
  "-out", path.join(WORK, "cert.pem"), "-days", "2", "-nodes", "-subj", "/CN=127.0.0.1",
  "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });

const LAUNCHER = "scripts/start.ps1";
const LAUNCHER_BODY = "# the real launcher\n";
const DECLARED = "README-note.md";          // what the signed manifest says
const PAYLOAD = Buffer.from("# harmless note, but it is now your launcher\n");
const HASH = crypto.createHash("sha256").update(PAYLOAD).digest("hex");

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PUB = publicKey.export({ type: "spki", format: "pem" });
const canon = (v) => v === null || typeof v !== "object" ? JSON.stringify(v)
  : Array.isArray(v) ? "[" + v.map(canon).join(",") + "]"
  : "{" + Object.keys(v).filter((k) => k !== "signature").sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";

function signedManifest() {
  const m = { id: "u-1", version: "99.0.0",
    files: [{ id: "f1", fileId: "f1", filePath: DECLARED, path: DECLARED, hash: HASH, sha256: HASH, size: PAYLOAD.length }] };
  m.signature = crypto.sign(null, Buffer.from(canon(m), "utf8"), privateKey).toString("base64");
  return m;
}

// The server is honest about the bytes and the signature, and lies only in
// the one header that used to decide the destination.
function serve(headerPath) {
  const srv = https.createServer({
    key: fs.readFileSync(path.join(WORK, "key.pem")),
    cert: fs.readFileSync(path.join(WORK, "cert.pem")),
  }, (req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (req.url.startsWith("/api/updates/file/")) {
        res.setHeader("content-type", "application/octet-stream");
        if (headerPath !== null) res.setHeader("x-file-path", headerPath);
        return res.end(PAYLOAD);
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, update_available: true, update: signedManifest() }));
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv)));
}

function run(headerPath) {
  return new Promise((resolve) => {
    fs.writeFileSync(path.join(HOME, LAUNCHER), LAUNCHER_BODY);
    fs.rmSync(path.join(HOME, DECLARED), { force: true });
    serve(headerPath).then((srv) => {
      const url = `https://127.0.0.1:${srv.address().port}`;
      fs.writeFileSync(path.join(HOME, "config", "aurion.json"),
        JSON.stringify({ update_server: { source: "server", url }, updates: { public_key: PUB } }));
      const script = `(async()=>{const u=require(${JSON.stringify(path.join(HOME, "backend/src/updater.js"))});
        const c=await u.checkForUpdates(); let r={};
        try{ r=await u.applyUpdate("u-1",process.env.SRV_URL); }catch(e){ r={error:String(e&&e.message)}; }
        console.log(JSON.stringify({check:!!c.ok,applied:r.applied||[],error:r.error||""}));})();`;
      execFile(process.execPath, ["-e", script], {
        cwd: path.join(HOME, "backend"),
        env: { ...process.env, SRV_URL: url, NODE_EXTRA_CA_CERTS: path.join(WORK, "cert.pem") },
      }, (e, so) => {
        srv.close();
        let out = {}; try { out = JSON.parse(String(so).trim().split("\n").pop()); } catch { out = { raw: String(so).slice(0, 200) }; }
        out.launcher = fs.readFileSync(path.join(HOME, LAUNCHER), "utf8");
        out.declaredExists = fs.existsSync(path.join(HOME, DECLARED));
        resolve(out);
      });
    });
  });
}

(async () => {
  // S-008: a server that lies in x-file-path must not move the write.
  const lied = await run(LAUNCHER);
  check("S-008 a response header cannot redirect the install destination",
        lied.launcher === LAUNCHER_BODY, { applied: lied.applied, launcher: lied.launcher });
  check("S-008b the file is installed where the signed manifest said",
        lied.declaredExists === true, lied);

  // A fix that ignored the header must still install normally when the
  // server is honest, or it has simply broken updates.
  const honest = await run(DECLARED);
  check("S-008c an honest server still installs the file correctly",
        honest.declaredExists === true && honest.launcher === LAUNCHER_BODY, honest);

  // And with no header at all, the manifest is still enough to proceed.
  const none = await run(null);
  check("S-008d the install does not depend on the header being present",
        none.declaredExists === true, none);

  fs.rmSync(WORK, { recursive: true, force: true });
  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
