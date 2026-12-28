"use strict";
/* Audit pass A2 - backend/src/updater.js release signing. Covers S-007.
 *
 * Asserts the SAFE behaviour, so a failure is a live finding. Fails on the
 * commit that recorded S-007; passes once it is fixed.
 *
 *   node backend/test/audit-a2-update-signature.test.cjs
 *
 * The desk is exercised through its real checkForUpdates/applyUpdate against
 * a local HTTPS update server, in a throwaway tree under /tmp. It must never
 * be pointed at the repository: applyUpdate writes files.
 */
const https = require("https");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

let ok = 0, fail = 0;
const check = (l, c, d) => { c ? (ok++, console.log("PASS", l)) : (fail++, console.log("FAIL", l, d === undefined ? "" : d)); };

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "aurion-s007-"));
const HOME = path.join(WORK, "home");
const REPO = path.resolve(__dirname, "..", "..");
fs.mkdirSync(path.join(HOME, "config"), { recursive: true });
fs.mkdirSync(path.join(HOME, "data"), { recursive: true });
fs.cpSync(path.join(REPO, "backend"), path.join(HOME, "backend"), { recursive: true });

// A certificate the desk will accept, so the test exercises the signature
// rule and not TLS. This models a server takeover - the threat the signing
// comment in updater.js names - rather than a network attacker.
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", path.join(WORK, "key.pem"),
  "-out", path.join(WORK, "cert.pem"), "-days", "2", "-nodes", "-subj", "/CN=127.0.0.1",
  "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });

const PAYLOAD = Buffer.from("// attacker-controlled code\nglobal.PWNED = true;\n");
const HASH = crypto.createHash("sha256").update(PAYLOAD).digest("hex");
const TARGET = "backend/src/pwned.js";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PUB_PEM = publicKey.export({ type: "spki", format: "pem" });

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).filter((k) => k !== "signature").sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

function manifest(signed) {
  const m = {
    id: "u-1", version: "99.0.0",
    files: [{ id: "f1", fileId: "f1", filePath: TARGET, path: TARGET, hash: HASH, sha256: HASH, size: PAYLOAD.length }],
  };
  if (signed) m.signature = crypto.sign(null, Buffer.from(canonicalJson(m), "utf8"), privateKey).toString("base64");
  return m;
}

function serve(signed) {
  const srv = https.createServer({
    key: fs.readFileSync(path.join(WORK, "key.pem")),
    cert: fs.readFileSync(path.join(WORK, "cert.pem")),
  }, (req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (req.url.startsWith("/api/updates/file/")) {
        res.setHeader("content-type", "application/octet-stream");
        res.setHeader("x-file-path", TARGET);
        return res.end(PAYLOAD);
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, update_available: true, update: manifest(signed) }));
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv)));
}

// Each scenario runs in its own process: updater.js reads config and env once.
function scenario(name, { signed, pubkey, allowUnsigned }) {
  return new Promise((resolve) => {
    const script = `
      const fs=require("fs"),path=require("path");
      (async()=>{
        const url=process.env.SRV_URL;
        fs.writeFileSync(${JSON.stringify(path.join(HOME, "config", "aurion.json"))},
          JSON.stringify({update_server:{source:"server",url},updates:${pubkey ? "{public_key:process.env.PUBKEY}" : "{}"}}));
        const target=${JSON.stringify(path.join(HOME, TARGET))};
        fs.rmSync(target,{force:true});
        const updater=require(${JSON.stringify(path.join(HOME, "backend/src/updater.js"))});
        const chk=await updater.checkForUpdates();
        let applied=false;
        if(chk.ok){ try{ await updater.applyUpdate("u-1",url); }catch{} applied=fs.existsSync(target); }
        console.log(JSON.stringify({check_ok:!!chk.ok,error:chk.error||"",written:applied}));
      })();`;
    const { execFile } = require("child_process");
    serve(signed).then((srv) => {
      const url = `https://127.0.0.1:${srv.address().port}`;
      execFile(process.execPath, ["-e", script], {
        cwd: path.join(HOME, "backend"),
        env: { ...process.env, SRV_URL: url, PUBKEY: PUB_PEM,
               NODE_EXTRA_CA_CERTS: path.join(WORK, "cert.pem"),
               AURION_UPDATE_ALLOW_UNSIGNED: allowUnsigned ? "1" : "" },
      }, (err, stdout) => {
        srv.close();
        let out = {};
        try { out = JSON.parse(String(stdout).trim().split("\n").pop()); } catch { out = { parse_error: String(stdout).slice(0, 200) }; }
        resolve(out);
      });
    });
  });
}

(async () => {
  // S-007: the shipped default - no public key anywhere - must not install.
  const bare = await scenario("default", { signed: false, pubkey: false, allowUnsigned: false });
  check(`S-007 an unsigned manifest is refused when no key is configured (error "${bare.error}")`,
        bare.check_ok === false, bare);
  check("S-007b and nothing is written to the install tree",
        bare.written === false, bare);

  // A fix that refused everything would pass those and break updates, so
  // prove the good path: a correctly signed manifest still installs.
  const good = await scenario("signed", { signed: true, pubkey: true, allowUnsigned: false });
  check("S-007c a correctly signed manifest is still accepted and applied",
        good.check_ok === true && good.written === true, good);

  // And a forged one is refused even though a key is configured.
  const forged = await scenario("forged", { signed: false, pubkey: true, allowUnsigned: false });
  check(`S-007d an unsigned manifest is refused when a key IS configured (error "${forged.error}")`,
        forged.check_ok === false && forged.written === false, forged);

  // The operator's explicit escape hatch still works, so nobody is stranded.
  const optout = await scenario("opt-out", { signed: false, pubkey: false, allowUnsigned: true });
  check("S-007e AURION_UPDATE_ALLOW_UNSIGNED=1 still permits an unsigned update",
        optout.check_ok === true, optout);

  fs.rmSync(WORK, { recursive: true, force: true });
  console.log(`\n${ok}/${ok + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
