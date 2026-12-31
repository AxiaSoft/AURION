"use strict";

/**
 * Which Python does THIS installation use?
 *
 * One answer, in one place. There were three, and the difference
 * between them is a fault report: "I removed a PATH entry that
 * belonged to AURION's Python runtime - the engine runs, but the desk
 * will not come up", surviving a reinstall of the runtime and then of
 * the whole application.
 *
 * That is exactly what the three answers predict:
 *
 *   * the launcher starts the engine with an ABSOLUTE path to
 *     runtime\python\python.exe (start-aurion.cmd :FINDPY), so the
 *     engine does not care what is on the PATH - it kept working;
 *   * engine-supervisor.js resolves the same way and also kept working;
 *   * db.js - which the desk calls at boot for users, sessions and
 *     settings - only ever tried `py`, `python` and `python3` ON THE
 *     PATH. It knew nothing about runtime\python or data\runtime.env,
 *     the two places that survive a PATH edit.
 *
 * So the one component that needed no Python of its own was the only
 * one that could not find it. Reinstalling could not help: the
 * installer rewrites runtime\python and data\runtime.env, neither of
 * which db.js read, and an uninstall does not put back a PATH entry
 * the user deleted by hand.
 *
 * Order, and why:
 *
 *   1. A protected release uses runtime/python only. It ships that runtime,
 *      so accepting an override, PATH entry or old runtime.env would let a
 *      build-tree interpreter escape the installed product root.
 *   2. Development/no-bundle builds may use AURION_PY / AURION_PYCMD, then
 *      runtime/python, then the PATH, newest supported version first.
 *
 * runtime.env is deliberately not an external-Python source: it persists
 * across launches, which made a setup started from D:\AURION-BUILD teach the
 * installed desk to launch D:\AURION-BUILD\runtime\python\python.exe.
 *
 * The Microsoft Store alias is refused everywhere. It is not an
 * interpreter: it resolves only inside an interactive session
 * belonging to the user who installed it, redirects writes away from
 * site-packages, and spawned detached it exits with no output and no
 * log - which is how a failed run produced two empty log files.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { DATA, ROOT } = require("./paths");

const STORE_ALIAS = /windowsapps/i;
const WIN = process.platform === "win32";
const PROTECTED_RELEASE = fs.existsSync(path.join(ROOT, "protection.json"));

let cached = null;

/** Where an interpreter really lives, or null when it will not say. */
function realExecutable(cmd, args) {
  try {
    const probe = spawnSync(cmd, [...(args || []), "-c", "import sys; print(sys.executable)"], {
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
    });
    if (probe.error || probe.status !== 0) return null;
    const out = String(probe.stdout || "").trim();
    return out || null;
  } catch {
    return null;
  }
}

function usable(cmd, args) {
  const exe = realExecutable(cmd, args);
  return Boolean(exe) && !STORE_ALIAS.test(exe);
}

/** True only for the interpreter physically owned by this installation. */
function isPrivateRuntime(exe) {
  try {
    const mine = WIN
      ? path.join(ROOT, "runtime", "python", "python.exe")
      : path.join(ROOT, "runtime", "python", "bin", "python3");
    return path.resolve(exe) === path.resolve(mine);
  } catch {
    return false;
  }
}

/**
 * The PYTHON= line setup wrote, when it still names this installation's
 * private interpreter. Older setup builds could have recorded a build-tree
 * path; it is ignored rather than trusted as an executable authority.
 */
function fromRuntimeEnv() {
  try {
    const raw = fs.readFileSync(path.join(DATA, "runtime.env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*PYTHON\s*=\s*(.+?)\s*$/i.exec(line);
      if (m && m[1] && !STORE_ALIAS.test(m[1]) && isPrivateRuntime(m[1]) && fs.existsSync(m[1])) return m[1];
    }
  } catch {
    /* no file is the normal case outside a packaged install */
  }
  return "";
}

/** AURION's own interpreter, unpacked by setup. */
function bundled() {
  const exe = WIN
    ? path.join(ROOT, "runtime", "python", "python.exe")
    : path.join(ROOT, "runtime", "python", "bin", "python3");
  return fs.existsSync(exe) ? exe : "";
}

/**
 * The interpreter to use: { cmd, args, from, ok }.
 *
 * ``ok`` is false when nothing could be verified. The command is still
 * returned, because a spawn that fails with a real error beside it is
 * more use than a caller that gives up without saying what it tried.
 */
function resolve({ refresh = false } = {}) {
  if (cached && !refresh) return cached;

  const tried = [];
  const settle = (cmd, args, from, ok = true) => {
    cached = { cmd, args, from, ok, tried };
    return cached;
  };

  const own = bundled();
  if (PROTECTED_RELEASE) {
    if (own) return settle(own, [], "bundled runtime");
    tried.push("runtime/python (absent from protected release)");
    // Keep a concrete target for callers that spawn it, but mark it false so
    // the desk can explain that setup must restore the bundled runtime.
    const expected = WIN
      ? path.join(ROOT, "runtime", "python", "python.exe")
      : path.join(ROOT, "runtime", "python", "bin", "python3");
    return settle(expected, [], "protected release runtime (missing)", false);
  }

  const override = String(process.env.AURION_PY || process.env.AURION_PYCMD || "").trim();
  if (override) {
    // A bare word (python3) is a command; anything else must exist.
    if (!override.includes(path.sep) || fs.existsSync(override)) {
      return settle(override, [], "AURION_PY");
    }
    tried.push(`AURION_PY=${override} (not found)`);
  }

  if (own) return settle(own, [], "bundled runtime");
  tried.push("runtime/python (absent)");

  // Retained solely for a private runtime written by a current setup; it will
  // never accept an absolute path outside this installation.
  const recorded = fromRuntimeEnv();
  if (recorded) return settle(recorded, [], "data/runtime.env (private)");
  tried.push("data/runtime.env (absent or not private)");

  if (WIN) {
    for (const v of ["-3.12", "-3.11", "-3.10"]) {
      if (usable("py", [v])) return settle("py", [v], "py launcher");
      tried.push(`py ${v}`);
    }
    if (usable("python", [])) return settle("python", [], "PATH");
    tried.push("python on PATH");
    // Nothing verified. Hand back the most likely candidate so the
    // caller fails with a real spawn error rather than silently.
    return settle("py", ["-3.12"], "py launcher (unverified)", false);
  }

  for (const cmd of ["python3", "python"]) {
    if (usable(cmd, [])) return settle(cmd, [], "PATH");
    tried.push(`${cmd} on PATH`);
  }
  return settle("python3", [], "PATH (unverified)", false);
}

/** The resolved interpreter as one printable string. */
function label() {
  try {
    const r = resolve();
    return [r.cmd, ...(r.args || [])].join(" ");
  } catch {
    return "";
  }
}

/**
 * Why Python could not be found, in words a trader can act on.
 *
 * Returned to the desk rather than only logged: this is the message
 * that was missing when the desk failed to start and left an empty
 * desk.log behind it.
 */
function diagnosis() {
  const r = resolve();
  if (r.ok) return "";
  return [
    "AURION could not find a usable Python.",
    `Looked for: ${(r.tried || []).join(", ")}.`,
    "The engine ships its own interpreter in runtime/python; if that folder",
    "is missing, reinstall it with: powershell -ExecutionPolicy Bypass -File scripts/provision.ps1",
  ].join(" ");
}

/** Forget the cached answer. Used after a repair installs one. */
function reset() {
  cached = null;
}

module.exports = { resolve, label, diagnosis, reset, realExecutable, STORE_ALIAS };
