# Audit: what can stop AURION running, installing, updating or repairing

Read-only review of the launch, install, update and repair paths. Nothing
here is fixed yet. Ordered by what costs the trader most.

---

## P0-0 — the build number describes WHEN THE DESK LOOKED, not which build it is

Reported: *"I am installing build 26D1301 for the first time and it counted
the version as 26D2001."* Both halves of the stamp are wrong for the same
reason, and the reason is structural.

**Nothing in a build carries its own number.** The MSI, the staged tree and
`update-build-tree.ps1` write no build metadata at all. The desk therefore
has to deduce the stamp at runtime, and both ways it can do that are
deductions about this machine:

1. `backend/src/updater.js:383` — on the first check that finds nothing to
   install, it records the **head of main's** `build_date` and `build_seq`
   (`github-update.js resolveTarget`/`dailySeq`). A machine that installed
   the 13 December build and first reaches GitHub on 20 December is
   stamped 2026-12-20 / 01 — exactly `26D2001`. The code calls this
   "this machine IS the target", but "no shipped file differs" is not
   "these are the same build": a build cut on the 13th and a head on the
   20th whose differences are all in non-shipped paths (tests, installer,
   docs) compare as equal.
2. `backend/src/index.js:526` fallback — no stamp yet means the date is
   the **mtime of `config/aurion.json`** (i.e. when the installer or the
   user last wrote it) and the sequence comes from `build-seq.js`, which
   counts distinct engine fingerprints *this installation* has seen today.
   A fresh install has seen one, so it always says `01`. That is the
   "it should be 26D2005 and it says 26D2001" half of the report.

Consequences beyond the wrong digits:

- Two machines running identical bytes disagree, which defeats the one
  purpose of a build identifier — being read back to support.
- An offline installation can never learn its number.
- `dailySeq` recomputes the position from the day's landing history at
  **check time**, so the same installed build can be numbered differently
  depending on when it is asked.

**Direction for the fix** (next turn): stamp the build at build time.
A `build.json` (ISO date, daily sequence, commit sha, version) written by
the MSI workflow and by `update-build-tree.ps1` from the commit actually
being built; the desk prefers it over everything; the updater overwrites it
when an update installs (there, and only there, the remote number is a
fact about the software that just landed); the "check found nothing"
recording only stands when the offered build's fingerprint matches the
disk. `build-seq.js` stays as the last resort for a tree nobody stamped.

## P0-1 — "Stop AURION" can leave the engine running and trading

`stop-aurion.cmd` posts `/v1/persist` and `/v1/shutdown` to a hard-coded
`127.0.0.1:18765`, and `scripts/stop-engine.ps1` builds its port list from
`config/aurion.json` (18765, 18766, 8080).

Since the engine and the desk may now take a different port when another
program holds theirs, both lists can be wrong at exactly the moment they
matter. The result: the user closes AURION, the shutdown call lands on
nothing, no AURION-owned process is found on the listed ports, the script
reports success — and an engine stays attached to MetaTrader, still
trading, with no window anywhere.

Fix: both must read `data/engine-port.txt` and `data/desk-port.txt` and
add those ports to the list.

## P0-2 — the benign "another program owns the port" exit is read as a failure

`stop-engine.ps1` now returns 2 for "a foreign program holds a port,
nothing of ours is stuck". Three callers test `if errorlevel 1`, which in
cmd is true for 2 as well:

- `stop-aurion.cmd:14` → prints "Some AURION process survived. Restart
  Windows before starting AURION again."
- `scripts/relaunch-aurion.cmd:73` → `goto :HELD`
- `scripts/restart-aurion.cmd:25` → `goto :HELD`

So the machine with Adobe Connect on 8080 is told to reboot on every stop,
and the update relaunch takes its degraded path for no reason. A
regression from the port work; `start-aurion.cmd` was updated, these three
were not.

## P0-3 — an update can deliver code whose dependencies are never installed

`backend/src/github-update.js` ships `backend/src`, `engine/aurion`,
`engine/ea`, `apps/web`, `lang`, `scripts`, plus a few single files
including `engine/requirements.txt`. Nothing anywhere runs `npm install`
or `pip install` after an update.

Two consequences:

- A release that adds a Python package writes the new `requirements.txt`
  and the code that imports it. After the relaunch the engine exits 2,
  "a required Python library is missing".
- `backend/package.json` is not in the shipped set at all, so a desk
  dependency cannot even be declared by an update. `backend/src` code that
  requires a new package fails with `MODULE_NOT_FOUND` — and, until the
  guard added for the Python fault, that killed the desk silently.

This is the single most dangerous property of the updater: it is fine
until the first release that needs a dependency, and then it bricks every
installation at once.

## P0-4 — a busy EA port takes the whole engine down

`engine/aurion/mt5/bridge.py:1938` does `await asyncio.start_server(...)`
on `mt5.ea_listen_port` (18766) inside application startup. A foreign
program — or a zombie AURION — on that port raises `OSError`, the startup
fails and the engine dies.

It should not. The EA has two other ingest routes that need no socket at
all (`POST /v1/ea/ingest` and the file inbox), both already implemented.
Losing the TCP listener should be a reported degradation, not the end of
the engine.

---

## P1-5 — three start scripts pin the port and lose the automatic move

`scripts/start.ps1:10` sets `$env:AURION_PORT = "8080"`; `scripts/start.sh`
and `scripts/start-termux.sh` export `AURION_PORT` unconditionally. The
desk treats an explicit `AURION_PORT` as "this port and no other", which is
correct for a human who names one — but these scripts name it on the
user's behalf, so anyone starting AURION this way gets the old
"port is held, refusing to start" behaviour back.

`scripts/relaunch-aurion.cmd:184` likewise opens `http://127.0.0.1:8080`
after an update, and `relaunch-aurion.sh` / `restart-aurion.sh` kill and
wait on fixed ports.

## P1-6 — the repair tools diagnose against the wrong ports

`scripts/engine-doctor.ps1:316` reports "the desk does not answer on 8080"
and `scripts/check-install.ps1` checks the same fixed numbers. On a machine
where the desk moved, the doctor declares a healthy installation broken —
and the doctor is what a trader is pointed at when something is wrong.

## P1-7 — a stale `data/desk-port.txt` can send the window to an empty port

The desk deletes the file on a clean exit and the launcher deletes
`engine-port.txt` before starting the engine, but nothing clears
`desk-port.txt` before a start. After a kill (or a crash), the installer
window reads the old number and navigates there while the new desk is
coming up on another port. Self-corrects within a second in the common
case; it should not depend on timing at all.

## P1-8 — `update-installed-desk.ps1` stops by name and never refreshes packages

The rescue script finds processes by name (`AURION`, `python`, `node`)
filtered to the install folder, which is sound, but it never asks the desk
or the engine to shut down over HTTP, so a trade in flight is killed rather
than flushed. It also copies `backend\` wholesale without running
`npm install`, so it inherits P0-3.

## P2-9 — `backend/src/billing.js:87` builds a URL from the configured port

Not the bound one. Cosmetic today (it appears in a licence link), wrong for
the same reason as the rest.

---

## Suggested order of work

0. P0-0 — stamp the build at build time. It is the one the user is
   looking at, and every other number in the product is honest already.
1. P0-2 — three one-line `errorlevel` tests. Minutes, and it stops a
   misleading "restart Windows" on a machine that is fine.
2. P0-1 — port files into `stop-engine.ps1` and `stop-aurion.cmd`. This is
   the one with money attached.
3. P0-4 — degrade the EA listener instead of failing startup.
4. P0-3 — ship `backend/package.json`, and run `npm install` /
   `pip install -r` after an update when those files changed.
5. P1-5, P1-6, P1-7, P1-8, P2-9.
