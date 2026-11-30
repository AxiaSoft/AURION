/* The parts every parity check needs, so that adding one is a matter of
 * writing questions rather than re-solving how to talk to the C#.
 *
 * The doctrine, repeated here because it is the whole point: the
 * JavaScript builds the questions and judges the answers, and the C# only
 * answers. The side being replaced decides whether its replacement is
 * correct. Nothing in this file may ever contain an expected value.
 */
import { execFileSync, spawnSync } from "node:child_process";

const CI = !!process.env.GITHUB_ACTIONS;

export function makeJudge(subject) {
  const state = { fails: 0 };

  const annotate = (text) => {
    if (CI) console.log("::error::parity(" + subject + "): " +
      text.replace(/\r?\n/g, " ").replace(/::/g, ":"));
  };

  const ok = (cond, what, detail) => {
    if (!cond) {
      state.fails++;
      console.log("FAIL " + what + (detail ? "  — " + detail : ""));
      annotate(what + (detail ? " — " + detail : ""));
    } else {
      console.log("ok   " + what + (detail ? "  — " + detail : ""));
    }
  };

  /* Comparing structures one field at a time produces a wall of output and
     hides which element of four hundred disagreed. This reports the first
     difference and the input that caused it. */
  const same = (what, mine, theirs, labelOf) => {
    const a = Array.isArray(mine) ? mine : [mine];
    const b = Array.isArray(theirs) ? theirs : [theirs];
    if (a.length !== b.length) {
      ok(false, what, `JS gave ${a.length} answers, C# gave ${b.length}`);
      return;
    }
    for (let i = 0; i < a.length; i++) {
      const x = JSON.stringify(a[i] ?? null);
      const y = JSON.stringify(b[i] ?? null);
      if (x !== y) {
        ok(false, what, `at ${labelOf ? labelOf(i) : "#" + i}: JS ${x} vs C# ${y}`);
        return;
      }
    }
    ok(true, what, a.length + " agreed");
  };

  const die = (what, detail) => {
    console.log("FAIL " + what + "  — " + detail);
    annotate(what + " — " + detail);
    process.exit(1);
  };

  const finish = () => {
    console.log(state.fails
      ? `\n${subject} parity: ${state.fails} disagreement(s).`
      : `\n${subject} parity: the C# matches the JavaScript.`);
    process.exit(state.fails ? 1 : 0);
  };

  return { ok, same, die, finish, state };
}

/** Skip, rather than fail, where there is no .NET - CI has one and runs it. */
export function requireDotnet(subject) {
  if (process.env.AURION_PARITY_EXE) return;
  if (spawnSync("dotnet", ["--version"], { encoding: "utf8" }).status === 0) return;
  console.log(`SKIP ${subject} parity — no dotnet on this machine.`);
  console.log("     The C# half is checked by the 'C# compiles' CI job, which has one.");
  process.exit(0);
}

export function askTheCSharp(job) {
  const payload = JSON.stringify(job);
  if (process.env.AURION_PARITY_EXE) {
    return JSON.parse(execFileSync(process.env.AURION_PARITY_EXE, {
      input: payload, encoding: "utf8", maxBuffer: 1 << 24,
    }));
  }
  const out = execFileSync("dotnet", [
    "run", "--project", "native/AurionDesk.Parity/AurionDesk.Parity.csproj",
    "-c", "Release", "--verbosity", "quiet", "--nologo",
  ], { input: payload, encoding: "utf8", maxBuffer: 1 << 24 });
  const lines = out.trim().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch { /* keep looking */ }
  }
  throw new Error("the C# produced no JSON:\n" + out);
}
