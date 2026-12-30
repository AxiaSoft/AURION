"use strict";

/**
 * Install what a new build needs, at the moment it lands.
 *
 * Found while auditing the update path, and it is the kind of fault
 * that is invisible until the day it takes every installation down at
 * once:
 *
 *   * the updater ships engine/requirements.txt - and nothing anywhere
 *     ran pip. The first release that needed a new Python package
 *     would have written the list and the code that imports it, and
 *     the engine would have exited 2, "a required Python library is
 *     missing", on every machine that took the update;
 *   * backend/package.json was not shipped AT ALL, so a desk
 *     dependency could not even be declared by an update. Code in
 *     backend/src that required a new package would have failed with
 *     MODULE_NOT_FOUND - and before the boot guard was added, silently.
 *
 * Both are now shipped (see github-update.js INCLUDE_FILES), which is
 * only safe because of this module: a manifest that can change has to
 * be acted on.
 *
 * Three rules shape everything here.
 *
 *   1. Nothing is installed on a hunch. Work is done when the manifest
 *      that was just written differs from what is installed, or when
 *      the packages it names cannot be imported. An update that
 *      touched a stylesheet must not spend four minutes on pip.
 *   2. A failure here is reported, never thrown. The files are already
 *      on disk; refusing to finish the install would leave a mixed
 *      tree and no relaunch, which is worse than a desk that says
 *      which package is missing.
 *   3. Every spawn is bounded. A hung npm must not hold an update open
 *      for ever.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { ROOT, DATA } = require("./paths");
const python = require("./python");

/* Long, because these really are slow: NumPy, SciPy and scikit-learn
   are around 90 MB and a cold pip on a laptop disk takes minutes. Long
   enough to succeed, bounded enough that nothing hangs for ever. */
const PIP_TIMEOUT_MS = 20 * 60 * 1000;
const NPM_TIMEOUT_MS = 10 * 60 * 1000;

const REQUIREMENTS = path.join(ROOT, "engine", "requirements.txt");
const BACKEND_DIR = path.join(ROOT, "backend");
const LEDGER = path.join(DATA, "deps-state.json");

function readLedger() {
  try {
    const raw = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}

function writeLedger(next) {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(LEDGER, JSON.stringify(next), "utf8");
  } catch { /* the work still happened; only the memory of it is lost */ }
}

/** A manifest's identity, so "has this changed" is a fact. */
function digest(file) {
  try {
    return require("crypto")
      .createHash("sha256")
      .update(fs.readFileSync(file))
      .digest("hex")
      .slice(0, 32);
  } catch { return ""; }
}

/**
 * npm, found the same way the desk finds Python: never assumed to be
 * on the PATH.
 *
 * On Windows npm is a .cmd beside node.exe, and the installed product
 * records node's absolute path in data/runtime.env precisely because
 * PATH cannot be relied on - a user deleting one PATH entry is what
 * started this whole line of work.
 */
function findNpm() {
  const win = process.platform === "win32";
  const names = win ? ["npm.cmd", "npm.exe"] : ["npm"];
  const candidates = [];

  const recorded = (() => {
    try {
      const raw = fs.readFileSync(path.join(DATA, "runtime.env"), "utf8");
      const m = /^\s*NODE\s*=\s*(.+?)\s*$/im.exec(raw);
      return m ? m[1] : "";
    } catch { return ""; }
  })();
  if (recorded) {
    for (const n of names) candidates.push(path.join(path.dirname(recorded), n));
  }
  for (const n of names) candidates.push(path.join(path.dirname(process.execPath), n));
  for (const n of names) candidates.push(path.join(ROOT, "runtime", "node", n));

  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* */ }
  }
  /* Last resort: the PATH. Returned even unverified, because a failed
     spawn with a named command in the log beats silence. */
  return names[0];
}

function run(cmd, args, opts) {
  const out = spawnSync(cmd, args, {
    cwd: (opts && opts.cwd) || ROOT,
    encoding: "utf8",
    timeout: (opts && opts.timeout) || NPM_TIMEOUT_MS,
    windowsHide: true,
    /* npm on Windows is a shell script wrapper. */
    shell: process.platform === "win32" && /\.cmd$/i.test(String(cmd)),
    maxBuffer: 8 * 1024 * 1024,
  });
  const tail = (s) => String(s || "").trim().split(/\r?\n/).slice(-8).join("\n");
  if (out.error) return { ok: false, detail: String(out.error.message || out.error) };
  if (out.status !== 0) {
    return { ok: false, detail: tail(out.stderr) || tail(out.stdout) || `exit ${out.status}` };
  }
  return { ok: true, detail: tail(out.stdout) };
}

/** Can the engine's interpreter import what the engine imports? */
function engineImportsWork(py) {
  if (!py || !py.cmd) return false;
  const out = spawnSync(
    py.cmd,
    [...(py.args || []), "-c", "import fastapi, numpy, sklearn, pandas"],
    { encoding: "utf8", timeout: 120000, windowsHide: true },
  );
  return out.status === 0;
}

/**
 * Bring the installed dependencies up to what this build declares.
 *
 * `applied` is the list of relative paths an update just wrote; pass
 * nothing to check everything (used by a repair).
 */
function ensure(applied) {
  const touched = (Array.isArray(applied) ? applied : []).map((p) => String(p).replace(/\\/g, "/"));
  const all = !Array.isArray(applied);
  const ledger = readLedger();
  const results = [];

  /* ---------------------------------------------------------- engine */
  const reqDigest = digest(REQUIREMENTS);
  const known = String(ledger.requirements || "");
  /* "Changed" needs something to have changed FROM. The first run after
     an install has an empty ledger, and treating that as a change would
     spend twenty minutes on pip for a machine whose packages the
     installer already placed. Unknown is resolved by asking the
     interpreter instead, which costs a second. */
  const reqChanged = Boolean(reqDigest) && Boolean(known) && reqDigest !== known;
  const reqUnknown = Boolean(reqDigest) && !known;
  const reqShipped = touched.includes("engine/requirements.txt");
  if (fs.existsSync(REQUIREMENTS) && (all || reqShipped || reqChanged || reqUnknown)) {
    const py = python.resolve();
    if (!py || !py.cmd) {
      results.push({ what: "python packages", ok: false, detail: python.diagnosis() });
    } else if (!reqChanged && !reqShipped && engineImportsWork(py)) {
      /* Remember what satisfied it, so the question is cheap next time. */
      ledger.requirements = reqDigest;
      results.push({ what: "python packages", ok: true, skipped: true, detail: "already satisfied" });
    } else {
      /* --only-binary=:all:, for the reason --ignore-scripts is on the npm
         call below: engine/requirements.txt is a shippable file, so the
         manifest that reaches a desk decides what pip fetches here. pip has
         no --ignore-scripts, and a source distribution's setup.py runs as
         the trader at install time - so a package compromised upstream, or
         a version range resolved to a release that only ships an sdist,
         turns a content compromise straight into code execution on every
         desk that takes the update. Refusing source archives is the only
         switch pip offers that closes it.

         This is not a new trade for the product. installer/window/
         Prerequisites.cs already passes --only-binary=:all: on both of its
         network-facing attempts, and fetch-vendor.ps1 collects the bundle
         with it too, so vendor\wheels holds no sdists either. The update
         path was simply the one pip caller that never got the flag.

         It also costs nothing in version terms: --only-binary changes which
         ARTEFACT is acceptable, never which version is chosen, so the
         python_version / platform_machine markers in requirements.txt - the
         NumPy 1.26.4 x86 baseline split - resolve exactly as before.

         What it does change: a platform with no wheel for some package now
         fails loudly instead of quietly building from source. That is the
         intended behaviour on a customer's machine, which has no compiler
         anyway, and AURION_PIP_ALLOW_SDIST=1 is there for the person who
         knowingly runs on such a platform. It is an explicit opt-in, not an
         automatic fallback: a fallback that triggers whenever the wheel
         install fails is no boundary at all, because yanking the wheels is
         within reach of whoever compromised the package. */
      const allowSdist = /^(1|true|yes|on)$/i.test(String(process.env.AURION_PIP_ALLOW_SDIST || "").trim());
      const r = run(py.cmd, [
        ...(py.args || []), "-m", "pip", "install", "--disable-pip-version-check",
        "--no-warn-script-location",
        ...(allowSdist ? [] : ["--only-binary=:all:"]),
        "-r", REQUIREMENTS,
      ], { timeout: PIP_TIMEOUT_MS });
      if (allowSdist) {
        r.detail = `AURION_PIP_ALLOW_SDIST is set: source archives were allowed to build.\n${r.detail || ""}`.trim();
      }
      results.push({ what: "python packages", ...r });
      if (r.ok) { ledger.requirements = reqDigest; }
    }
  }

  /* ------------------------------------------------------------ desk */
  const pkg = path.join(BACKEND_DIR, "package.json");
  const pkgDigest = digest(pkg);
  const pkgChanged = Boolean(pkgDigest) && pkgDigest !== String(ledger.backend_package || "");
  const pkgShipped = touched.some((p) => p === "backend/package.json" || p === "backend/package-lock.json");
  if (fs.existsSync(pkg) && (all || pkgShipped || pkgChanged)) {
    /* What the manifest asks for, against what is actually there. An
       npm install that has nothing to do still costs seconds and a
       lock file rewrite, and an update is not the place for either. */
    let missing = [];
    try {
      const deps = JSON.parse(fs.readFileSync(pkg, "utf8")).dependencies || {};
      missing = Object.keys(deps).filter(
        (d) => !fs.existsSync(path.join(BACKEND_DIR, "node_modules", d)),
      );
    } catch { missing = []; }
    if (!missing.length && !pkgChanged && !pkgShipped) {
      results.push({ what: "desk packages", ok: true, skipped: true, detail: "already satisfied" });
    } else if (!missing.length && !all) {
      /* The manifest moved but every package it names is present -
         a version bump nobody has to wait for mid-update. */
      results.push({ what: "desk packages", ok: true, skipped: true, detail: "nothing missing" });
      ledger.backend_package = pkgDigest;
    } else {
      /* --ignore-scripts, because this install is driven by an update.
         backend/package.json became a shippable file (see INCLUDE_FILES
         in github-update.js), so the manifest that reaches a desk now
         decides what npm fetches here.

         The two reasons originally given for this flag no longer hold:
         the update-server manifest must now be signed (S-007) and the
         install path comes from that signed manifest rather than a
         response header (S-008). The flag stays anyway. It defends
         against the case those fixes do not touch - a dependency on the
         registry being compromised upstream - where a preinstall or
         postinstall script would otherwise run as the trader, turning a
         content compromise straight into code execution.

         Nothing legitimate is lost: all six dependencies are pure
         JavaScript and pinned to exact versions, so none of them has a
         build step to skip. If a native package is ever added, this is
         the line that has to be revisited deliberately rather than
         discovered. */
      const r = run(findNpm(), ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"], {
        cwd: BACKEND_DIR, timeout: NPM_TIMEOUT_MS,
      });
      results.push({ what: "desk packages", ...r, missing });
      if (r.ok) { ledger.backend_package = pkgDigest; }
    }
  }

  writeLedger(ledger);

  const failed = results.filter((r) => r && r.ok === false);
  return {
    ran: results.length > 0,
    ok: failed.length === 0,
    results,
    /* One sentence a human can act on, for the panel and the log. */
    summary: failed.length
      ? failed.map((f) => `${f.what}: ${f.detail}`).join(" | ")
      : results.filter((r) => !r.skipped).map((r) => r.what).join(", "),
  };
}

module.exports = { ensure, findNpm, LEDGER };
