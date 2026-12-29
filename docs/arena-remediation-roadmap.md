# AURION — Remediation Roadmap (Arena-owned)

> This file is maintained by the Arena agent. It is **not** a user document.
> It is rewritten after every batch. The repository and its Git state are
> always more authoritative than this file; if the two disagree, the file is
> wrong and must be reconciled against source.
>
> Nothing here is committed, pushed or merged. No user-owned document is
> touched. The other files in `docs/` (`run-install-update-audit.md`,
> `AURION-fa.pdf`, the HTML guides, `ar/`, `en/`, `fa/`) belong to the user
> and are never written by this process.

Last updated: 2026-12-28 (W02-33) · Branch `arena/24187b8b-aurion` · HEAD `c4c0aa4`

---

## 1. Program state

| | |
|---|---|
| Audit phase | **CLOSED** — IDs run **F-001…F-275**. Do not restart. |
| Finding registry | **Does not exist as a file.** No finding ID appears in any tracked source file, and the list itself was only ever held in conversation. The totals below are the honest limit of what this repository can evidence. |
| **F-001…F-145** (~135 IDs) | **Records missing / UNKNOWN** — see §4. The text of these findings was already unrecoverable when this work began. Not fixed, not refuted: *unknown*. They were never guessed at and never dropped from the schedule. |
| **F-146…F-275** | Issued by the Arena audit; ~86 active at its close |
| Findings tracked in §2 | **27** — only those actually worked on |
| Of those, fixed + validated | **23** (recounted from the §2 table, 2026-12-28; the figure here previously said 25) |
| Still open in §2 | F-252 (owner decision), F-265 (owner decision), F-270 (needs Windows runtime), F-275 (needs repo write access) |
| Issued but never individually tracked | roughly **59** |
| ID ceiling | **F-275** · next free ID **F-276** |
| Permanently burned | F-143, F-258 — never reusable |
| Commits / pushes | on `arena/24187b8b-aurion`, up to `c4c0aa4` |

> **The registry is the weak point of this whole effort.** Roughly 275 IDs
> were issued in total. About 135 of them — the F-001…F-145 block — have no
> surviving text at all, so nobody can say what they were, let alone whether
> they are fixed. Of the rest, only the findings actually worked on were
> ever written down here; the others exist solely in a transcript, which is
> compacted as it grows.
>
> So "are all ~250 bugs fixed?" cannot be answered from this repository, and
> the honest answer is **no**: 27 findings are tracked here and 23 of those
> are closed, with 4 still open (F-252, F-265, F-270, F-275). Everything else is either unknown or untracked, and some of it
> is certainly still live. Any count larger than 27 that anyone quotes from
> this file is an invention.
>
> Twice in one session this file sent a reviewer at findings that were
> already closed, because its own rows had gone stale. Treat it as a log of
> what was done, never as an inventory of what is left.

### Incident of record
The Python engine suite writes into the live `data/` directory. On
2026-12-26 it was run against the real repository and mutated five runtime
files. Forensic copies were taken, and a limited recovery of three JSON
files was performed under explicit user authorization and verified by
SHA-256. **The engine suite must never again be run against the real
repository.** See §6.

---

## 2. Finding status ledger (touched findings only)

| ID | Title | Severity | Confidence | Status | Evidence |
|---|---|---|---|---|---|
| F-243 | Prop lock reason → unescaped HTML sink | High | CONFIRMED | **VALIDATED** (display side) + **W02-02** (data side) | esc() at `app.js:10686`; harness 8/8; W02-02 harness 13/13 |
| F-255 | EA-sourced text → `table()` HTML sinks | High | CONFIRMED | **VALIDATED** | harness 8/8; suite 28/28 |
| F-247 | Updater path containment by `startsWith` | High | CONFIRMED | **VALIDATED** | `path.relative` check; 14/14 updater tests; harness 7/7 |
| F-250 | `/api/desk/status` unrate-limited | Medium | CONFIRMED | **VALIDATED** — limiter works and, since W02-32, its key is no longer spoofable | W02-07: focused test 8/8, pre-change control 5/8; `api-support.mjs` now runs and PASSES |
| — | `_risk_budget()` docstring claimed a fallback to the money cap that has never existed | Low | CONFIRMED (documentation) | **FIXED + VALIDATED** | `trader.py:2485`; 143 money/risk/prop tests pass |
| F-274 | Update-driven `npm install` ran without `--ignore-scripts`, so a dependency's lifecycle script executes as the trader | **High** | **CONFIRMED** | **FIXED + VALIDATED** | `backend/src/deps.js:223`; real install of all six pinned deps verified with the flag |
| F-275 | `installer/ci/build-msi.yml:114` interpolates `github.event.inputs.version` straight into a `pwsh` block | Low | CONFIRMED | Queue C | `workflow_dispatch` only, so it needs write access already |

> **CLOSED — already fixed.** `build-msi.yml` passes the dispatch input through `env: INPUT_VERSION`; nothing is substituted into the pwsh script as text. Pinned by `tests/audit-desk-containment.test.cjs`. Verified while closing S-024.

| F-272 | `sanitizeFilePath()` stripped `..` *before* the character filter, so the filter put it back | Medium | **CONFIRMED — DEMONSTRATED** | **FIXED + VALIDATED** | `admin/update-server/src/index.js:139`; harness 10/10, control 7/10 |
| F-273 | Update server's public endpoints have no rate limiting at all (`/api/updates/check` accepts 5 MB JSON unauthenticated) | Low | CONFIRMED | **FIXED** (W02-18) | limiter now present in `admin/update-server/src/index.js` |
| F-271 | Unauthenticated EA ingest grows `_specs` and `agents` without any cap, and both are broadcast in every desk snapshot | **High** | **CONFIRMED — MEASURED** | **FIXED + VALIDATED** | `SPECS_MAX=4096` + `AGENTS_MAX=512` with liveness protection; harness 13/13, control 11/13; suite 1811/25 |
| F-270 | `OpenExternally()` hands any non-desk URI to `ShellExecute` with no scheme allowlist — `file:`/UNC/protocol handlers included | Medium | **CONFIRMED (defence-in-depth); reachability NOT ESTABLISHED** | **VALIDATION BLOCKED (Queue B)** — same file family as F-268, same Windows batch | `AppWindow.cs:1803`, reached from `NavigationStarting:1590` and `NewWindowRequested:1585` |

> **CLOSED — already fixed.** `OpenExternally()` carries the `http`/`https`/`mailto` allowlist. Checking it exposed S-024: the *containment* half, `IsDesk()`, had none, and `Uri.IsLoopback` is true for local `file:` URIs. Fixed in `291829c`.

| F-268 | `SignedBy()` reads the embedded certificate but never verifies the signature — the only gate before running downloaded installers on the customer's machine | **High** | **FIXED + VALIDATED (runtime, Windows)** | Closed — see W02-20 | `Prerequisites.cs:1748`; gates `:695` Python, `:1668` WebView2, `:1730` generic |
| F-269 | `get-pip.py` downloaded and executed with no verification of any kind | Medium | CONFIRMED | **FIXED + COMPILED** (W02-18/W02-20); runtime exercise needs a non-bundled Windows build | `Prerequisites.cs:1461` |
| F-265 | Shared Telegram bot token: installs compete for one update queue; `/kill` can be swallowed and the victim told "denied" | **High** | **CONFIRMED** | **EXTERNAL DECISION BLOCKED (Queue C)** | W02-09: one token per build shipped to every customer; `getUpdates` at `bot.py:708` |
| F-266 | `build-msi.ps1:165` downloads and executes `dotnet-install.ps1` with no hash or signature check | Low | CONFIRMED | **FIXED** (W02-18); signature path unexercised off Windows | Developer/CI machine only |
| F-267 | Node zip verified against `SHASUMS256.txt` fetched from the same host; the published `.sig` is never checked | Low | CONFIRMED | **MECHANISM FIXED** (W02-27) — the pin value is an owner task, off-machine | `fetch-vendor.ps1` now throws on an empty `$NodeZipSha256` |
| F-264 | `readZip` decompresses without a size ceiling (archive bomb) | Medium | **CONFIRMED — RUNTIME EVIDENCE** | **VALIDATED** | W02-08: 408 KB archive → 818 MB RSS; fixed with per-entry + whole-tree caps; harness 12/12, control 8/12 |
| — | Zip Slip in the snapshot path | — | **REFUTED** | closed | zip entry names are map keys only; writes use the tree-listed `filePath` + `path.relative` containment |
| F-260 | Rate-limit / admin-lockout key is attacker-chosen (`x-forwarded-for`) | High | **CONFIRMED — RUNTIME EVIDENCE** | **FIXED + VALIDATED** — desk in W02-17b, key server in **W02-32** | W02-07: 300 requests with a rotating header, **0 limited**; W02-32 control 0/90 vs 90/90 |
| F-241 | Backtest accept TOCTOU | High | CONFIRMED | **VALIDATED** | W02-01 harness 15/15, negative control 6 fail pre-batch; 1811/25 unchanged |
| F-242 | Replay not cancelled on shutdown | Medium | CONFIRMED | **FIXED + VALIDATED** — `stop()` path, and the `/v1/shutdown` path in **W02-32** | harness 11/11, control 8/11; `engine/tests/test_shutdown_stops_the_replay.py` |
| F-254 | Revoked session keeps its live WebSocket | High | CONFIRMED | **VALIDATED** | W02-03 harness 10/10 against the shipped text; Node suite 169/19 |
| F-251 | `premium_active()` staleness / `developer` ordering | Medium | **SPLIT** | ordering sub-claim **REFUTED**; staleness **FIXED + VALIDATED** (W02-27) | see §8; `/tmp/w27` harness 17/17 |
| F-244 | Desk documents served with no CSP | High | CONFIRMED | **PARTIALLY VALIDATED** — enforced, browser evidence outstanding | W02-04 harness 18/18; HEAD scores 0 on the same checks |
| F-245 | Bearer token duplicated into `localStorage` | Medium | CONFIRMED | **VALIDATED** | W02-04 harness 11/11 incl. migration and logout |
| F-252 | `secret.key` beside `state.json` | Medium | CONFIRMED | **EXTERNAL DECISION BLOCKED** | no change made; see §9 |
| **F-261** | **Prop unlock clears an unrelated `safe_mode`** | **High** | **CONFIRMED (source)** | **FIXED + VALIDATED** (W02-24, commit `4a2b0bc`) | harness 13/13; see §4 |
| **F-262** | **`_local_secret()` falls back to a publicly derivable value** | **Medium** | **CONFIRMED (source)** | **FIXED + VALIDATED** (W02-26, commit `4a2b0bc`) | harness 16/16; see §9 |
| **F-263** | **Ticketless close bypasses duplicate protection and double-counts the ledger** | **High** | **CONFIRMED** | **VALIDATED** | W02-05 harness 11/11; pre-batch control reports 25.00 for one 12.50 trade |
| — | Log renderers escaped the message but not level/timestamp | Low | CONFIRMED — **NOT REACHABLE** | **VALIDATED (hardening)** | W02-06 harness 6/6 |

Everything else in the registry is **NOT STARTED**.

---

## 3. Completed batches

### W1-01 — F-243 + F-255 (display side)
`apps/web/js/app.js`: `esc()` applied at 10686 (`lock_reason`), 13695
(`data-ticket`), 13710 (cell text), 13711 (`data-close`).
Gates: `test:syntax` 265 clean · `check-views.mjs` exit 0 · `test:unit` 28/28 ·
`bt-pdf-and-prop-text`, `prop-trade-count`, `endpoints`, `desk-layout` PASS ·
harness 8/8. Zero API, protocol or schema change. Rollback = single-file revert.

### W1-02 — F-250
`store/keyserver/src/index.js` ~759: `guardRate(req, res, 60, 60_000)` on
`/api/desk/status`. `node --check` OK · `key-parity.mjs` PASS.
Full validation blocked: `api-support.mjs` is ESM and ignores `NODE_PATH`.

### W1-03 — F-247
`backend/src/updater.js:941`: `startsWith` containment replaced with a
`path.relative` test rejecting empty, `..`, `..`+sep and absolute results.
14/14 `*updat*` tests PASS before and after · harness 7/7.
The `/etc/passwd` "failure" was a wrong expectation in my own harness — the
harness was corrected, not the code.

### W02-01 — F-241 + F-242
`engine/aurion/runtime/trader.py`, five hunks:
`_one_replay_at_a_time` decorator (module level) · `_backtest_claimed` in
`__init__` · the decorator applied to `backtest()` · `stop()` cancels and
hands over a live replay · `BACKTEST_STOP_GRACE_S = 5.0`.
**The body of `backtest()` is byte-identical to pre-batch.** A decorator was
used precisely because nine tests read that function's source text verbatim,
including one that asserts an exact 12-space indentation.
Baseline 1811 passed / 25 failed → after 1811 / 25, **identical failure set**.
Harness 15/15; the same harness fails 6 checks against pre-batch code.

### W02-02 — F-243 (data side) · this batch
`engine/aurion/prop/rules.py`: `LOCK_REASON_MAX = 120`,
`VIOLATION_HISTORY = 200`, `_clean_reason()`, and `lock()`/`_record()` wired
to them. Engine-raised codes pass through verbatim. See §5.

---

## 4. Queues

### Queue A — READY
*Empty.* Everything remaining in the registry that is not already VALIDATED
needs either an owner decision (§4 Queue C), validation infrastructure that
does not exist (§4 Queue B), or belongs to the ~135 historical IDs whose
text was never recovered and must not be invented. The next step is a
triage pass over those historical IDs for any that can be re-derived from
source alone — not a new audit, and not guesswork.

### Queue B — VALIDATION BLOCKED
| Finding | Blocker |
|---|---|
| F-250 | `store/keyserver/test/api-support.mjs` is ESM; `NODE_PATH` does not apply. Needs a real `node_modules` in `store/keyserver/`, which would mean touching the manifest — not authorized. |
| F-243 / F-255 | jsdom is not a browser. Real-browser runtime verification outstanding. |
| F-237 / F-238 / F-239 / F-240 | No Golden Baseline; Sharpe sampling semantics undefined. `summarize()` cannot be fixed without a signature change — see the standing note not to invent a formula. |
| F-241 / F-242 | No live-engine evidence (engine + EA attached). In-suite and harness only. |

### Queue C — EXTERNAL DECISION BLOCKED
| Finding | Decision needed |
|---|---|
| **Engine API authentication (whole surface)** | **All 82 `@app.*` routes in `engine/aurion/api/server.py` are unauthenticated.** `/v1/prop/lock` is not an outlier; it is the rule. Adding auth to one route is not a fix, and adding it to all of them is a protocol change that would break the desk client. Depends on F-253 (bind address) and the production topology. |
| **F-261** | `/v1/prop/unlock` sets `trader.safe_mode = False` unconditionally. `safe_mode` is also set at `trader.py:3661` when a **strategy crashes** — nothing to do with prop. So a prop unlock resumes auto-trading with a known-faulting strategy. It cannot simply be made conditional: `safe_mode = False` appears at only three places (`__init__` 574, factory reset 7828, and this route), so prop-unlock is today the **only** way a user can clear a strategy fault without restarting. Fixing this requires a dedicated "clear fault" affordance — a product decision, not a patch. |
| F-260 | Production topology: reverse proxy? how many hops? overwrite or append `x-forwarded-for`? is 8899 internet-reachable? single process or cluster? **Must land before the rest of F-250.** |
| F-246 | Independent update-signing key + release infrastructure. The license key must never be reused. |
| F-259 | Payment reconciliation policy. Scenario E is unrecoverable: `zarinpal.js` exposes no transaction-query API. |
| F-253 / F-257 | Remote EA deployment model. Note `"bind": "0.0.0.0"` is written in three config files, so a code-only fix changes nothing. |
| F-111 → F-133 → F-135 | Chain order preserved. Original text unrecoverable; F-135 untouched. |
| Prop Live/Replay | No Parity Harness exists. No unification without one. |
| F-232 / F-233 / F-173 | Strategy sandboxing is a separate project. |
| F-249 | Needs a hash-pinned release lockfile; `requirements.txt` `>=` is intentional. |
| ≈135 historical IDs (F-001…F-145) | Record missing / UNKNOWN. Never guessed, never dropped from the schedule. |

---

## 5. W02-02 detail — F-243, data side

**Scope decision.** The obvious reading of "add authorization to
`POST /v1/prop/lock`" turns out to be wrong, and the reason is worth
recording. The engine API has **no authentication anywhere**. The
`license.feature("prop")` test on `/v1/prop/enable` is a *premium-feature*
check, not an access control. Gating one route behind a licence flag would
not stop an unauthenticated caller on the same network, and gating a
*lock* — an action that **stops** trading — is the wrong direction for
safety. The risk-increasing route is `/v1/prop/unlock`, and that one is
entangled with F-261. Both therefore move to Queue C.

What **is** local, provable and safe is the other half of the F-243 chain:
the reason string reaches storage, the WebSocket, the PDF and the Excel
export with no ceiling and no filter. W1-01 stopped it being *markup*. It
did not stop it being a megabyte, and it did not stop a newline from forging
a line in `desk.log` through `log.warning`.

**Changes — `engine/aurion/prop/rules.py` only**

| | |
|---|---|
| `LOCK_REASON_MAX = 120` | ceiling on a reason |
| `VIOLATION_HISTORY = 200` | ceiling on the violation list (`metrics()` reads `[-20:]`) |
| `_clean_reason()` | non-printables → space, whitespace collapsed, capped with `…`, empty falls back to `"manual"` |
| `lock()` | stores and records the cleaned reason |
| `_record()` | trims the violation list in place (stays a `list`; line 177 reassigns `[]`) |

**Evidence — harness `/tmp/w0202.py`, 13/13 PASS**

```
PASS  every engine-raised code passes through verbatim
PASS  a 100 000-character reason is capped
PASS  the cap is marked with an ellipsis, not silently truncated
PASS  newlines are stripped from the reason
PASS  the forged text collapses onto one line
PASS  NUL, BEL and escape sequences are removed
PASS  control-character padding does not defeat the cap
PASS  an empty or unprintable reason falls back to 'manual'
PASS  5 000 locks do not grow the violation list without end
PASS  the newest violations are the ones kept
PASS  metrics still has its twenty to show
PASS  lock() still sets locked
PASS  lock() still records a violation
```

Negative control against pre-batch source: **5 of 13 fail**, and measured
directly — reason length `100000`, violation list `5000` entries after 5 000
locks, newline preserved `True`.

Two harness defects were found and fixed in the harness, not the code:
`importlib.reload` returned the cached module so the "old" tree was silently
testing the new code; and one assertion was written against behaviour that
was itself undesirable. The second one did change the code — deleting a
control character welded the surrounding words together
(`"manual\nflatten"` → `"manualflatten"`), so removed control characters now
become a space.

**Limitations.** Source-level and harness evidence only; no live engine, no
EA attached. The route remains unauthenticated — that is Queue C, not this
batch. Status: **VALIDATED, not RESOLVED.**

### W02-03 — F-254 · this batch
`backend/src/index.js`: a `liveSockets` registry, a 15-second sweep that
re-runs `auth.tokenValid()` on the payload each socket was admitted with,
and closure with code **4401 / `session_revoked`** when it no longer passes.
Three authentication points register the socket (`watch(payload)`); the
existing `close` handler deregisters it. The timer is `unref`'d.

4401 is reused on purpose: it is already the code an unauthenticated socket
is closed with, so the desk's reconnect-and-reauthenticate path handles this
without learning anything new. No protocol field was added.

Harness `/tmp/w0203.cjs` — **10/10 PASS**. It does not re-type the sweep: it
cuts the exact block out of the shipped `index.js` and runs it in a `vm`
with stubs, so a source change that breaks the behaviour breaks the harness.
Against `HEAD:backend/src/index.js` the harness scores **0/10** — the block
does not exist there.

Covered: a valid session is untouched; a revoked one is closed with the
right code and told why first; it is dropped from the registry; only the
revoked socket of three closes; a socket that throws while closing does not
abort the sweep; and a session whose validity **cannot be checked** is
closed rather than trusted.

Limitation: no live browser and no running backend. The sweep interval means
a revoked session can live up to 15 s longer — a deliberate trade against
re-querying the sessions table per socket per message.

### W02-04 — F-244 + F-245 · this batch (F-252 queued, see §9)

**F-244 — `backend/src/index.js`.** The old policy covered `/api/` and
`/v1/` with `default-src 'none'`, which is correct for JSON and protects
nothing, because a JSON response is not a document. Everything that
actually renders — the desk, with 209 innerHTML sinks in it — had no policy
at all unless `AURION_FRAME_ANCESTORS` happened to be set, and then only
`frame-ancestors`.

The desk now gets:

```
default-src 'self'; script-src 'self' 'sha256-…' 'sha256-…';
style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
font-src 'self' data:; connect-src 'self'; media-src 'self';
object-src 'none'; frame-src 'none'; worker-src 'none';
base-uri 'none'; form-action 'self'; frame-ancestors …
```

- **No `'unsafe-inline'` and no `'unsafe-eval'` in `script-src`.** The two
  inline scripts in `index.html` are allowed by SHA-256 hash, computed at
  boot from the file that is actually served, so editing the page cannot
  leave a stale policy that blocks it — a restart suffices. There is no
  `eval`, no `new Function` and no `javascript:` URL anywhere in
  `apps/web`, so no exception was needed.
- **`style-src 'unsafe-inline'` is a deliberate, documented concession**,
  not a convenience: `app.js` emits 76 inline `style="…"` attributes and
  `chart-tools.js` another 6. Removing them is a refactor of the rendering
  layer. Inline style cannot execute script while `script-src` is strict.
- Every script and stylesheet the page loads is same-origin — verified, not
  assumed.
- If `index.html` cannot be read the policy **fails closed** (no hashes, so
  the inline scripts are blocked) rather than falling back to permissive.
- `frame-ancestors` is now computed once and applied to both policies, so
  the API and the desk can no longer disagree about framing.
- `AURION_CSP_REPORT_ONLY=1` publishes the identical policy as
  `Content-Security-Policy-Report-Only` for a first rollout. It is an escape
  hatch, not a setting to leave on.

**F-245 — `apps/web/js/api.js`.** The token was written to `sessionStorage`
*and* `localStorage`; the comment beside the writer said the second copy was
for backward compatibility and would be migrated away, and it never was. So
a bearer token survived the tab and the browser, readable by any script on
the origin, indefinitely.

`api.js` is the **only** module in `apps/web/js` that touches
`aurion.token` — verified by reading every other file. Login now writes the
session store only; a token found in the old place is **moved** into the
session store and removed from `localStorage`, so nobody currently signed in
is logged out; logout still clears both, so a copy left by an older build
cannot outlive the logout meant to remove it. The `Authorization` header,
the reconnect path and server-side revocation (W02-03) are untouched. No
token is written to any log or diagnostic line — asserted by the harness.

The one behavioural change: closing the browser now ends the session. That
is the stated intent of the code comment and the point of the finding.

### W02-05 — F-263 · duplicate ticketless closes

`record_trade()` deduplicated a close **only when the ticket was non-zero**
(`store.py:436`). A ticketless close is not a rare shape: `trader.py:6999`
records `result.deal or result.order or request.ticket or 0`, and
`_record_close` (`trader.py:1125`) skips its own in-memory ticket set on the
same condition. So a close with no ticket had no duplicate protection at
either layer, while `_bump_strategy_ledger` ran unconditionally for every
close row. The EA ingest route is unauthenticated and its only replay guard
suppresses byte-identical payloads within 1.6 s.

**Measured on pre-batch code: one closed trade of +12.50 reported as 25.00
in the strategy ledger after a single replay.** That is a fabricated P/L in
a number the trader reads.

The fix adds a second branch for close rows with no usable ticket,
deduplicating on the row's own content — timestamp, symbol, volume, price,
profit, strategy — and only when the **caller** supplied `time`. When it did
not, the row is stamped at insert, two replays differ by construction, and
there is nothing to match on; rather than invent a time window and risk
collapsing a genuine second close, it **fails open**. Dropping a real trade
is worse than recording one twice.

Harness `/tmp/w0205.py`, run against an isolated copy with a throwaway
database — **11/11 PASS**: one close accepted and its replay refused; ten
replays yield one row; the ledger counts 1 and sums 12.50; seven genuinely
different ticketless closes all survive; no caller timestamp fails open;
the original ticket guard still works; entries are untouched; a ticketless
close does not mask a ticketed one. Pre-batch control: **6/11**.

### W02-06 — log renderers (hardening, no ID of its own)

`renderRobotLogs` (4816) and `renderLogs` (13854) escaped the message and
interpolated `l.level` into a `class="…"` attribute and `l.ts` into content
raw — the Pattern-6 asymmetry.

**Reachability was checked before claiming anything: it is NOT REACHABLE.**
`level` is `record.levelname.lower()` and `ts` is `utc_iso()`
(`engine/aurion/util/log.py:23-31`), both machine-generated on every path.
This closes no hole that is open; it removes a trap for the next log
source. Recorded as hardening, Low, not as a vulnerability. Harness 6/6;
pre-batch 4/6.

**A regression I caused and fixed in the same batch.**
`chart-history-and-kill-live.test.js:144` greps `store.py` for the literal
word "exact" to prove the series reads never under-serve a strategy. My new
comment in W02-05 contained that word and failed the test. The guard is
crude, but the intent behind it is right, so **the prose moved and the test
did not**. Caught by the Node sweep, bisected by reverting one file at a
time, and re-verified.

### W02-07 — unblocking F-250's validation, and what it revealed

No code changed in this batch. The blocker was environmental: the keyserver
suite is ESM, and ESM ignores `NODE_PATH`, so `api-support.mjs` could not
resolve `bcryptjs`. Installing into the real `store/keyserver/` would have
meant creating a `node_modules` in the repository, which is not something to
do to a user's tree.

Instead the dependencies were installed in `/tmp/ks-deps` from a **copy** of
`store/keyserver/package.json` and placed inside the **isolated copy only**.
Versions resolved from the manifest ranges: `bcryptjs 2.4.3`,
`express 4.22.3`, `jsonwebtoken 9.0.3`, `nodemailer 6.10.1`. The real repo
has no `node_modules` at any level — verified after the run.
`package.json`, `package-lock.json` and `requirements.txt` were not touched.

**`api-support.mjs` now runs and PASSES** — "numbering, tickets, grant,
rebind, lockout, user disable, audit". `key-parity.mjs` passes too.

But it passes on the **pre-change** tree as well, and it never calls
`/api/desk/status`. So it is a regression check and nothing more. Saying
F-250 was validated on the strength of it would have been false.

A focused test was written instead (`test/ks-ratelimit.mjs`), booting the
real app on an ephemeral port with an isolated `DATA_DIR` — **8/8 PASS**:
the first 60 requests in the window are served, the 61st returns 429, it
stays refused, the refusal names itself and leaks no key state, a second
client is unaffected, `/api/captcha` still works, and below the limit the
route answers `invalid_key` as before. Against the pre-change code the same
test scores **5/8**, failing exactly the three assertions about the 61st
request.

**And then the limiter was attacked, which is the part that matters.**
`clientIp()` (`index.js:163`) trusts the first `x-forwarded-for` value and
`trust proxy` is never set, so the bucket key is chosen by the caller:

```
300 requests from one socket, rotating x-forwarded-for:   0 were limited
100 requests with a single stated IP:                    41 were limited
```

This is runtime proof of **F-260**, which until now was source-only. It
also caps F-250 honestly: the limiter does exactly what it was written to
do, and an attacker who rotates one header walks straight past it. The same
key feeds `adminRequired`/`adminFails` on 20+ routes, so the admin
brute-force lockout has the same hole. **F-260 must land before the rest of
F-250**, and it needs the production topology answered — reverse proxy or
not, how many hops, overwrite or append — which is an owner decision.

### W02-08 — the zipball path: one refutation, one real bug

Two things were checked in the unread archive code. One suspicion did not
survive; the other turned out to be worse than the one I went looking for.

**Zip Slip — REFUTED, and recorded as refuted.** `readZip` does not
constrain entry names and `fetchSnapshot` strips only the leading
`<owner>-<repo>-<sha>/` segment, so a `../../evil` entry does reach the
returned map. It cannot become a write path. `takeFromSnapshot`
(`updater.js:619`) *looks a file up* by `f.filePath` from the tree listing
and returns that path; the entry name is never anything but a map key, the
bytes are hashed against the SHA the tree listed, and the write is still
behind the `path.relative` containment check from W02-04. Three
independent reasons, so this is closed rather than left open "to be safe".

**The decompression bomb — CONFIRMED, with a measurement.** `MAX_ARCHIVE`
caps the *download* at 60 MB. Nothing capped what it expanded into:
`zlib.inflateRawSync(raw)` ran unbounded. Measured through the real
`readZip`:

```
uncompressed 400 MB  compressed 398 KB  ratio 1029:1
readZip ACCEPTED it -> 419,430,400 bytes, RSS +818 MB in 840 ms
the download cap only ever saw 407,827 bytes
```

At the 60 MB ceiling the same ratio reaches tens of gigabytes. One archive
ends the backend process. The existing suite asserts *"the download is
capped, so a huge answer cannot exhaust memory"* — true of the transfer,
false of the process, and that gap is the whole finding.

Fixed with two ceilings, because the declared size is itself input: each
entry held to `MAX_BLOB` (25 MB — the limit the per-file blobs path already
applies, so nothing installable is newly refused) and the whole tree to a
new `MAX_UNPACKED` (256 MB, against a real tree of ~10 MB).
`maxOutputLength` stops inflate mid-stream instead of after the memory has
been taken, and the declared `usize` is rejected before any work is spent.
An entry that *understates* its size is caught by the second check.

**Reachability, stated plainly.** The archive comes from `github.com` over
pinned TLS, so this is not an anonymous internet attack. But `owner` and
`repo` come from config (`getSource:321`), so any repository the desk is
pointed at can serve the bomb — and that is a config edit, not a
compromise of GitHub. Medium, not High.

One harness assertion forced a second code change: entries that are each
legal but together exceed the tree ceiling were refused with
`archive_entry_too_large`. Correct refusal, misleading label — "entry too
large" about a 2 MB file sends the reader after the wrong problem. The
message now distinguishes which ceiling was hit. The test was right; the
code moved.

**Validation.** `/tmp/w0208.cjs` **12/12**, including that an ordinary
archive still reads byte-for-byte and a file at exactly the per-entry limit
is still accepted. Control on the unmodified file **8/12**, failing exactly
the four bomb assertions. `tests/github-update.test.js` 181/181.

**A control that lied, and why.** The full sweep showed the control tree
with one *extra* failure (`update-and-stop-faults`), deterministic across
three runs. Cause: the user is editing `github-update.js` concurrently —
their hunk adds `backend/package.json` and `backend/package-lock.json` to
`INCLUDE_FILES` — so `git show HEAD:` reverted *their* work as well as
mine. Not a regression. Their hunk is preserved; my diff is the bomb fix
and nothing else. **`git show HEAD:<file>` is only a valid control for a
file the user is not also editing.**

### W02-09 — the installer surface, and what was actually behind it

**Scoping result first, because it changes the risk picture.** All nine
`installer/tools/*.ps1` (4,316 lines) are invoked only by `build-msi.ps1`,
`installer/ci/build-msi.yml`, or `.vscode/tasks.json`, and none of them are
staged into the MSI payload. They run on the **developer's build machine**,
never a customer's. I had ranked this as the highest-risk unread surface
because it runs elevated; that ranking was wrong, and the two issues found
there are supply-chain, not user-facing:

- **F-266** — `dotnet-install.ps1` is fetched from `https://dot.net` and
  executed with no hash or signature check (`build-msi.ps1:165-168`).
- **F-267** — the Node zip *is* hashed, but against a `SHASUMS256.txt`
  pulled from the same host (`fetch-vendor.ps1:222-232`). That catches
  corruption, not a host that serves both files. Node publishes a signed
  `SHASUMS256.txt.sig`; it is never verified.

Both are Low **because** they are build-time. The signing path
(`Assert-SignedBy`, Authenticode) is otherwise sound.

### F-265 — the finding that actually matters

Following the one secret the build deliberately ships led somewhere worse
than a leaked credential.

`stage.ps1:208-212` copies `config/telegram.token` into every package and
prints *"telegram.token included — every copy of this build talks to that
bot"*. One bot, one token, every customer of that build.

The engine polls that bot with `getUpdates` (`bot.py:708`). **Telegram
hands a long-polled update to exactly one caller, and confirming it with
`offset` deletes it for everyone.** The code knows this — the comment at
`bot.py:683-688` states it exactly — and mitigates with `_should_poll()`,
which keeps installs that have nobody paired off the wire.

**The mitigation does not reach the case that matters.** `_should_poll()`
returns True the moment an install has one paired chat (`:739`). So every
*active* customer polls, and active customers are the whole population.
They compete for one queue. The chain:

1. Trader A sends `/kill` — the kill switch.
2. Desk B's poll wins the race and receives it.
3. B advances `_offset` (`:720`) — the update is now **permanently gone**.
4. B's `_authorized()` correctly refuses to act (`:1084`) — and then
   `await self.send(chat_id, "denied")` **replies to Trader A**.

A's kill switch never arrives at A's desk, and A is told by the bot that
they are not authorised. A safety control that fails silently, plus
misdirection, plus disclosure of A's message content to B's process. The
same applies to `/auto`, `/strategy` and `/style`.

And any customer can read `config/telegram.token` out of their own
installation, which gives them the whole queue and `sendMessage` to any
chat id they observe.

**Why I did not fix it.** There is no correct local fix. `getUpdates` has
no way to confirm one update and leave another, so a desk cannot decline a
foreign update without re-receiving it forever. The real options are a
per-install webhook, a bot per customer, or a relay the desk authenticates
to — all product and infrastructure decisions with provisioning
consequences. Suppressing the "denied" reply would hide the symptom and is
itself a UX choice I will not make unilaterally. **Queue C, High — the
highest-severity open item I have.**

No code changed in this batch.

### W02-10 — the MSI and the customer-machine provisioner

`Actions.wxs` (196 lines) read in full. The package is `Scope="perUser"`,
every state-changing action is deferred, nothing is downloaded by a custom
action, and the opt-in data removal enumerates paths rather than recursing
over `INSTALLFOLDER`. The discipline claimed in its header comment is
actually kept. One note rather than a finding: `AurionCleanGenerated`
recurses `for /d /r "[INSTALLFOLDER]"` deleting every `__pycache__`
beneath it, and `INSTALLFOLDER` is `ConfigurableDirectory`. A trader who
installs into an already-populated folder loses unrelated `__pycache__`
directories under it on uninstall. Per-user scope and a narrow target, so
Low and recorded here, not raised.

The real surface was `installer/window/Prerequisites.cs` (2,162 lines) —
the `AURION.exe --setup` path that downloads and runs **Python, Node and
WebView2 on the customer's machine**.

Most of it is careful: HTTPS throughout, size sanity checks, the Node zip
hashed against the published `SHASUMS256.txt`, and a stated refusal to
pin hashes so a vendor patch does not start failing. The protection it
relies on instead is `SignedBy()`.

**F-268 — `SignedBy()` does not check a signature.**

```csharp
using var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(path));
var subject = cert.Subject ?? "";
return subject.IndexOf(publisher, StringComparison.OrdinalIgnoreCase) >= 0;
```

`CreateFromSignedFile` **extracts the certificate embedded in the PE**. It
does not hash the file, does not check that the signature covers the
bytes, does not build or validate a chain, and does not consult
revocation. It answers "what does this file *claim*", not "is this file
genuine". A binary carrying a copied certificate blob — or a genuine
signed installer modified after signing — returns the Python Software
Foundation subject and passes.

That is the only gate before `python-3.12.7-amd64.exe` and the WebView2
bootstrapper are executed. The doc comment reinforces the error: it calls
this "the same question Windows itself asks before it runs the thing".
Windows asks `WinVerifyTrust`, which is a different question.

**Reachability, stated honestly.** The downloads are HTTPS to
`python.org`, `nodejs.org` and `go.microsoft.com`, so this needs network
position — a hostile proxy, DNS, or a TLS-intercepting middlebox. This
codebase elsewhere explicitly anticipates corporate TLS interception
(`github-update.js` network-error comment), so that is not a hypothetical
population. High, because the outcome is code execution on the trader's
machine during a trusted install.

Related, same file: the Node zip's `SHASUMS256.txt` is fetched from the
same host as the zip (the user-machine twin of **F-267**), so it catches
corruption rather than a controlled host; Node's signed `.sig` is never
checked. And **F-269**: on a build that did not bundle it, `get-pip.py` is
pulled from `bootstrap.pypa.io` and executed by Python with no check
beyond "at least 100 KB".

**Why I wrote no fix.** The correct fix is to call `WinVerifyTrust` via
P/Invoke (and keep the subject check on the verified chain). There is no
.NET SDK and no Windows in this sandbox — `dotnet` is not installed — so I
could neither compile nor test it. Hand-written, uncompiled, untested
P/Invoke into the security gate of an installer is a worse outcome than
the finding. **Queue B: implementable in one batch the moment a Windows
build host is available.**

No code changed in this batch.

### W02-11 — the desk window host and the rest of WiX

`AppWindow.cs` (1,935 lines), `Program.cs`, `Registry.wxs`,
`Shortcuts.wxs` read. The WiX side is clean: registry values are all
build constants or Windows Installer properties, the uninstall strings
use `[ProductCode]`, and `Program.cs` compares argv with
`string.Equals` against fixed switches rather than prefix-matching.

**F-270 — the navigation guard hands off more than it should.**

The WebView2 host correctly refuses to browse: anything that is not the
desk is cancelled and opened outside.

```csharp
private static bool IsDesk(string uri) =>
    Uri.TryCreate(uri, UriKind.Absolute, out var u) &&
    (u.IsLoopback || u.Scheme is "data" or "blob" or "about");

private static void OpenExternally(string uri) =>
    Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
```

`IsDesk` is a correct *containment* test and `OpenExternally` is not a
safe *disposal*. There is no scheme allowlist on the way out, and
`UseShellExecute = true` is ShellExecute: `file:///C:/…/x.exe`, a UNC path
such as `\\host\share\x.exe`, and any registered protocol handler are all
launched rather than opened in a browser. Both the `NavigationStarting`
and `NewWindowRequested` paths reach it.

**Reachability: NOT ESTABLISHED, and I am not going to overstate it.**
Triggering this needs an attacker-controlled URI inside the desk page.
The `innerHTML` census found no live injection, and the one place that
renders a link — `brokerLinkHtml()` — builds it from engine state through
`esc()`, with no remote-controlled `href`. So this closes no open hole
today.

What makes it worth recording rather than dismissing is the *gradient*. A
page-level injection in this product is normally contained to the page;
with this handoff, the same injection becomes "launch an arbitrary
executable on the trader's machine". W02-06 showed how near the log path
came to exactly that class of bug. The fix is a scheme allowlist:

```csharp
if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return;
if (u.Scheme is not ("http" or "https" or "mailto")) return;
```

**Not applied, for the same reason as F-268:** no .NET SDK and no Windows
in this sandbox, so it cannot be compiled or tested. It belongs in the
same Windows batch as F-268 — same project, one build, one verification.

Recorded as **Medium / defence-in-depth**, not as a vulnerability.

### W02-12 — the money path in `trader.py`

The highest-value unread region: `_apply_money_rules` (2087),
`_size_for_budget` (2226), `_apply_broker_ceilings` (2355), `_cap` (1953),
`_risk_budget` (2485), plus the position-reconciliation logic
(`_close_is_evidenced` 1284, `_is_resurrection` 1307).

**No defect found in the behaviour, and that is the finding.** This code
is the most carefully written in the repository. `_cap()` genuinely fails
closed through three layers (live equity → last computed cap → stored
fixed cap). `_size_for_budget` does not merely refuse when the budget
cannot pay for the broker's minimum lot; it tightens the stop and sends
the smallest lot, and it checks *both* floors — the spread and the
broker's declared `min_stop_distance` — before deciding a tightened stop
is still a stop. `_is_resurrection` is a correct fix for a real phantom
trade, and it consistently treats ticket 0 as never-a-resurrection, which
matches the ticketless-close handling in F-263.

One thing checked and cleared rather than assumed: `_risk_budget()`
returns 0 whenever prop is off, and `_size_for_budget` skips entirely on a
zero budget. That looks like a fail-open on the money rule. It is not —
`_apply_money_rules` applies `_cap()` unconditionally on a separate path,
so the per-trade cap still binds with prop disabled. Prop's percentage is
a *second, tighter* ceiling, not the only one.

**But the docstring said otherwise**, claiming the budget falls back to
"the cap itself, read as one lot's worth". It never has. That is not a
cosmetic error: it makes the independent `_cap()` check in
`_apply_money_rules` look redundant, and that check is the only thing
holding the line when prop is off. A maintainer trusting the docstring
could delete the real protection as a duplicate. Reworded to state what
the function does and to name the rule that does the rest.

Checked first — after the `exact` incident — that no test greps this
text. **Validated:** `py_compile` OK; all 11 money/risk/prop test modules
(143 tests) pass in an isolated copy; real `data/` byte-identical.

### W02-13 — `bridge.py`: what unauthenticated input is allowed to grow

The EA ingest route takes no credential. `/v1/ea/ingest` and
`/api/ea/ingest` are registered at `backend/src/index.js:352-353` with
only `express.raw({ limit: "4mb" })` in front of them — no auth, and
registered well before the `/api` guard. The only replay protection,
`_dup_ingest`, suppresses byte-identical payloads within 1.6 s, which
varying one field defeats. So the question for this file is simply: what
can a stranger make it allocate?

**F-271 — two unbounded collections, both keyed by attacker input.**

1. `remember_spec()` (`:458`) writes `self._specs[name]`, where `name` is
   `_norm_sym(symbol)` — "every alphanumeric character, uppercased"
   (`:2944`). No allowlist, no cap, no eviction. Worse, the EA path at
   `:2584` passes `message.get("spec") or message`, so when no `spec` key
   is present **the entire attacker-supplied message is stored** as the
   spec, keys and all.
2. `self.agents[cid] = agent` (`:1032`) is keyed by `chart_id` straight
   off the message through `_cid()`. No cap either.

Measured, not asserted — `MT5Bridge` driven directly in an isolated copy:

```
specs retained : 50000
RSS growth     : 17.3 MB
per symbol     : 364 bytes
```

Nothing ever removes them. This is permanent growth in the **trading
engine process**, driven by an endpoint that asks for no credential, on a
service whose configured bind is `0.0.0.0` (F-253).

**The amplification is the part that makes this High rather than a slow
leak.** Both collections are republished continuously:
`snapshot_full()` (`:828`) serialises `"agents": [a.to_dict() for a in
self.agents.values()]` into every full snapshot, and
`trader.py:3218` walks `known_symbols()` to build the money state the
desk receives. So the cost is not only the engine's memory — every
snapshot to every connected desk carries the attacker's entries, turning
a 364-byte write into repeated serialisation and bandwidth for the
lifetime of the process.

**Not fixed in this batch, deliberately.** A cap here is not a one-liner:
evicting the spec of a live symbol makes `symbol_spec()` return nothing,
which routes into `_no_spec()` and can refuse a genuine trade. The fix
has to be an LRU that cannot evict a symbol that is online or carries an
open position, plus purging of offline agents through the existing
`_purge_chart`. That is a full batch with a harness proving live symbols
survive eviction pressure, and it is trading-critical code — I am not
shipping it unproven at the end of a long batch.

**Queue A, next batch** — the first Queue A item since F-264, and unlike
F-265/F-268/F-270 it is Python, so I can both fix and validate it here.

### W02-13b — two defects in my own isolation harness

**The detector was not idempotent.** `verify-isolation.sh` hashed the
sentinel into its manifest and then deleted that sentinel on success, so
a second run against the same copy always reported `ISOLATION BREACH`.
It did exactly that this batch. I checked the full diff rather than
waving it away: the only differing line was the sentinel, and all three
canonical data hashes were unchanged. Both scripts now exclude
`.arena-sentinel` from the manifest (32 files, not 33). Re-verified:
two consecutive runs both report VERIFIED, and a deliberate tamper still
exits 1.

**And a mistake of mine worth stating plainly.** To re-test the tamper
control I appended a byte to the real `data/license/state.json` instead
of using a scratch file, then restored it with `git show HEAD:`. The
file is byte-identical again (`433a6017…`, unchanged) and nothing was
lost — but writing to real data to test a detector is precisely the
class of carelessness that caused the original incident, and it was
unnecessary: the positive control belongs on a file in the copy. Future
tamper tests use `$DEST/data`, never `$REAL/data`.

### W02-14 — F-271 fixed: bounding what a stranger can allocate

Two caps, both with the same rule: **the bound may only ever take
something nothing is using.**

`SPECS_MAX = 4096` on `_specs`, trimmed by `_trim_specs()`. Python dicts
keep insertion order, so that order is the eviction order, and
`remember_spec` now re-inserts (`pop` then assign) instead of updating in
place — a symbol that is still being talked about moves back to the end
and is never the one dropped. `_protected_symbols()` fences off anything
the desk or trader could ask to price right now: every charted symbol,
every open position, every resting order, every symbol carrying a tick.
If everything is protected the dict is allowed to exceed the cap, because
refusing to price a live symbol is worse than holding it — evicting a
live spec makes `symbol_spec()` return nothing, which lands in
`_no_spec()` and **refuses a real trade**. That failure mode is the whole
reason this took a batch of its own rather than a one-line `if len(...)`.

`AGENTS_MAX = 512` on `self.agents`, trimmed by `_trim_agents()`, which
only ever considers charts with no fresh heartbeat and takes the stalest
first. A live terminal is never dropped whatever the pressure. The
companion maps (`_agent_beat`, `_http_seen`, `_agent_owner`) are cleared
with it so the leak does not simply move next door.

**Validation.** `/tmp/w0214.py` **13/13**, and the assertions that matter
are the survival ones, not the bounding ones: a symbol with an open
position, with a live chart, or carrying a tick all survive a flood of
three times the cap; a merely-refreshed unprotected name also survives;
and specs still round-trip, merge rather than replace, keep the broker's
own name, and still reach `known_symbols()`. Control on the unmodified
file **11/13**, failing exactly the two bounding assertions.

Full engine suite in the isolated copy: **1811 passed / 25 failed** —
the documented baseline exactly. 175 bridge/EA/candle/history tests pass.
`tests/backtest-history-speed.test.cjs` greps `bridge.py` source text, so
its assertions were checked against the new wording first (they target
`_terminal_may_have_more`, `pull_candles`, `_merge_series`, `_wire_bars`,
`archive_candles` — no collision).

**Two notes against myself.** The `git show HEAD:` control reverted the
user's own concurrent edits to `bridge.py` as well as mine — the same
trap as `github-update.js` in W02-08; the harness signal was still clean,
but the lesson stands. And `py_compile` left an
`engine/aurion/mt5/__pycache__` in the real repository; it was gitignored
and contained only my own artifact, and it has been removed. The
untracked count moved 34 → 35 because the **user** added a file, not me.

### W02-15 — the update server

564 lines read. The admin API is properly gated: `requireAdmin` with a
constant-time compare, and the public file route filters `updateId` and
`fileId` down to `[a-zA-Z0-9_-]` before they reach `path.join`, so the
obvious traversal is genuinely blocked. **F-246 is confirmed by absence**
— there is no `sign`, `signature`, `ed25519` or `createSign` anywhere in
the file, so the manifest a desk acts on is unsigned, exactly as
recorded. **F-273**: no rate limiting of any kind on the public
endpoints.

**F-272 — a sanitiser that rebuilt what it had just removed.**

```js
let clean = String(p).replace(/\\/g, "/").replace(/\.\./g, "").replace(/^\/+/, "");
clean = clean.replace(/[^a-zA-Z0-9_\-./]/g, "");   // <-- runs AFTER
```

The `..` strip ran first and the character filter second. `"a/. ./b"`
contains no `..`, so the strip pass left it untouched; deleting the
illegal space then produced `"a/../b"`. Demonstrated rather than argued:

```
"a/. ./b"             -> "a/../b"            <== TRAVERSAL SURVIVES
". ./. ./etc/passwd"  -> "../../etc/passwd"  <== TRAVERSAL SURVIVES
"a/.\u0000./b"        -> "a/../b"            <== TRAVERSAL SURVIVES
```

A NUL byte works as well as a space. The resulting string is stored as
the file's `path`, served back as the `X-File-Path` header, and used by
the desk's updater as its write target.

Fixed by running the character filter **first** — it is the only order in
which the search sees the string the caller will actually receive — and
then stripping `..` to a fixed point in a loop, because a single
non-recursive pass also collapses `"....//"` into `".."`.

**Reachability, honestly.** Uploading requires `requireAdmin`, and the
desk-side write has had `path.relative` containment since W02-04
(F-247). So this is the middle layer of three, and the outer one already
holds. It is still worth fixing: a sanitiser that can be made to emit the
exact string it exists to remove is not a control, and the client-side
check is the only thing that was standing between it and an arbitrary
write. Medium.

**Validation.** `/tmp/w0215.cjs` **10/10** — ten crafted bypasses all
closed, and ordinary paths, leading-slash stripping, backslash
conversion, the 500-character ceiling and illegal-character removal all
unchanged. Control on the unmodified function **7/10**, failing exactly
the three traversal assertions. Full Node sweep in an isolated copy:
**158 pass / 30 fail**, and the failure set is byte-identical to the same
sweep on a control tree — zero regressions.

### W02-16 — the last surfaces, and why F-246 got worse

`github-update.js:1-830`, both CI workflows, and the remaining helpers.

The shipping allowlist is strict and correct. `isShippable()` requires a
path to sit under one of six `INCLUDE_DIRS` or match `INCLUDE_FILES`
exactly, `isProtected()` fences `data/**`, `config/aurion.json` and the
news calendar, and the dotfile rule `/(^|\/)\./` incidentally rejects any
segment beginning with a dot — which includes `..`. Traversal through
the shipping list is not possible, independently of the `path.relative`
check at the write.

**F-274 — the user's newest feature widened an existing finding.**

`backend/package.json` and `backend/package-lock.json` became shippable
this session, and `applyUpdate` now runs the installs through the new
`backend/src/deps.js`. That is a sensible fix for a real problem — a
release could not previously add a Node dependency at all. But it moves
the manifest that decides *what npm fetches* into the set of things an
update can replace, and the install ran:

```js
run(findNpm(), ["install", "--omit=dev", "--no-audit", "--no-fund"], …)
```

No `--ignore-scripts`. So a dependency's `preinstall`/`postinstall` runs
as the trader during an update. Combined with what is already recorded —
the update-server manifest is unsigned (**F-246**) and the desk still
trusts an `x-file-hash` header it is handed (**F-247** residual) —
"whoever can influence an update" is a wider set than "whoever owns the
release", and the outcome moved from *wrong files written* to *arbitrary
code executed*. **F-246's severity is raised accordingly: it is no
longer only an integrity problem.**

Fixed by adding `--ignore-scripts`. Nothing legitimate is lost: all six
dependencies (`bcryptjs`, `cors`, `express`, `jsonwebtoken`, `uuid`,
`ws`) are pure JavaScript at exact pinned versions, so none has a build
step. Verified by actually running
`npm install --omit=dev --no-audit --no-fund --ignore-scripts` against a
copy of the real manifest: all six resolve at their pinned versions. A
comment marks the line so that adding a native package is a deliberate
decision rather than a discovery.

The pip install on the same path takes `-r requirements.txt` without an
equivalent restriction; sdists run `setup.py` at install time. Left
alone — `--only-binary=:all:` would change which Python packages can be
installed at all, which is a rollout decision, not a cleanup.

**F-275**: `installer/ci/build-msi.yml` interpolates
`${{ github.event.inputs.version }}` directly into a `pwsh run:` block.
Classic Actions script injection, but the trigger is `workflow_dispatch`
only, so it needs repository write access — which already permits worse.
Low; the fix is to pass it through `env:` and read `$env:VERSION`.
Actions are pinned to mutable tags (`@v4`) rather than SHAs, which is
F-249's territory.

**Validation.** Full Node sweep in an isolated copy: **158 pass / 30
fail**, zero regressions. The control tree showed one *extra* failure
(`update-and-stop-faults`) for the third time this programme, and for
the same reason: `git show HEAD:` reverts the user's concurrent work as
well as mine. On the patched tree that test is **0 FAILED of 40**.

---

## TRACK 1 COMPLETE — what the audit of the unread surface produced

Roughly 15,200 unread lines across six batches (W02-11 … W02-16).

| Finding | Severity | State |
|---|---|---|
| F-265 Telegram shared bot queue | High | Queue C — product decision |
| F-268 `SignedBy()` verifies nothing | High | Queue B — needs Windows/.NET |
| F-274 update-driven `npm install` ran lifecycle scripts | High | **FIXED** |
| F-271 unbounded `_specs`/`agents` | High | **FIXED** |
| F-272 sanitiser rebuilt `..` | Medium | **FIXED** |
| F-270 `ShellExecute` with no scheme allowlist | Medium | Queue B — needs Windows/.NET |
| F-269 `get-pip.py` unverified | Medium | Queue B |
| F-266/267/273/275 | Low | Queue C |
| `_risk_budget` docstring | Low | **FIXED** |

Five fixed and validated here; four blocked on a Windows build host or an
owner decision. The money path in `trader.py` and the MSI custom actions
were read in full and found sound — recorded as cleared, not skipped.

---

## 6. Test isolation procedure (mandatory, proven)

1. `tar --exclude=./.git --exclude=./data --exclude=./node_modules` into
   `/tmp/aurion-runNN`, then `mkdir` a fresh empty `data/` inside it.
2. Audit: `find -type l` must be empty; no absolute reference to
   `/home/user/AURION` in any `.py`/`.json`/`.cfg`/`.ini`/`.toml`.
3. Hash every file under the real `data/` **before** the run.
4. Run the suite inside the copy only.
5. Hash the real `data/` again and `diff`. Must be empty.
6. Positive control: confirm the copy's own `data/` was written to, otherwise
   the isolation proof is vacuous.

Verified on every engine run so far: the real `data/` is byte-identical
before and after, while `/tmp/aurion-runNN/data/strategies/` fills up.

**The Node suite also writes to the real repository**, though far less: the
engine-supervisor tests append to `data/logs/desk.log`. Six lines were added
on 2026-12-27 by the W02-03 regression sweep. It is an append-only log, no
user record is altered, and the file was already classified
*CURRENT STATE MUST BE PRESERVED*. From here the Node suite should be run
from an isolated copy too.

**`/tmp` does not survive between sessions.** The virtualenv, the isolated
copies, the baselines and the harnesses must be rebuilt each time. Rebuild
cost: ~30 s for the venv, ~13 min per full engine suite.

---

## 9. F-252 — why it is queued rather than patched, and F-262

`secret.key` is the local HMAC secret that makes `state.json` tamper-evident
(`guard.py:_local_secret()` 122-162, consumed by `_mac()` 164). It is 32
random bytes, written atomically through a `.tmp` and `replace()`, chmod
`0600`, in a directory chmod `0700`. The installer already refuses to ship
it (`installer/tools/stage.ps1:333`), and `backend/src/config.js:221`
creates `data/license/` as `0700`.

The finding is that it sits next to the file it protects, so anyone who can
read `state.json` to tamper with it can read the key as well.

**Relocation does not fix this, and that is provable rather than a matter of
taste.** The engine runs as the user. Every path the engine can read, a
process running as that user can read. Moving the key to another directory
owned by the same user changes which path is read, not who can read it. The
only fixes that change the threat model are an OS keystore (DPAPI on
Windows, Keychain, libsecret) or a TPM — platform-specific infrastructure,
with its own backup, recovery and offline-activation consequences for every
existing install.

The instruction was explicit: do not relocate unless backward-compatible
migration **and** recovery are proven. They cannot be, so **no change was
made**. `guard.py:255`, `_machine_id_legacy()` and `LEGACY_BUILTINS` were
not touched. No key was rotated, regenerated or invalidated.

**F-262 (new, distinct root cause).** While tracing the above: if the key
file cannot be written, `_local_secret()` returns
`sha256(_pub() + machine_id())` (line 162). `_pub()` is the embedded public
key and `machine_id()` is derivable on the machine itself, so in that
fallback the "secret" is computable by anyone who can run code there and the
HMAC stops being tamper-evidence at all. It is a separate defect from the
adjacency one and gets its own ID rather than being folded in. Changing it
touches licence cryptography and needs compatibility tests for existing
installs and offline activation first — **Queue C**, not fixed.

---

## 8. F-251 — split after re-reading the source

The finding carried two claims. They do not stand together.

**Ordering — REFUTED.** `premium_active()` does return `True` for a
`developer` plan at line 598 before reaching `expired()`. But `expired()`
itself returns `False` for `developer` (line 580), so removing the early
return changes nothing at all. There is no behavioural difference to fix,
and claiming one would be inventing a defect.

**Heartbeat staleness — CONFIRMED, Queue C.** `remote_revoked` is only ever
set by a successful heartbeat, and nothing ages out a licence that has not
heard from the keyserver. Blocking the keyserver therefore defeats
revocation indefinitely. Fixing it means choosing how long a paid install
may run offline before premium lapses — and offline activation is a
supported feature, so that number is a commercial decision, not a patch.
No change made. `guard.py:255`, `_machine_id_legacy()` and
`LEGACY_BUILTINS` were not touched.

---

## 7. Next action

Queue A is empty **not** because the work is done — 77 findings are
untouched — but because the next items by priority all turned out to need an
owner decision (API authentication, F-260 topology, F-246 signing key,
F-259 payment policy) or validation infrastructure that does not exist
(Golden Baseline, Parity Harness).

The next batch must therefore be selected from findings that are local,
testable and free of those dependencies. Candidates to triage first:

- **F-251** — `guard.py premium_active()` 585-601: no heartbeat-staleness
  check, and `developer` returns True *before* `expired()`. Licence-sensitive;
  needs compatibility tests for existing installs and offline activation
  before any change. `guard.py:255`, `_machine_id_legacy()`, `LEGACY_BUILTINS`
  are untouchable.
- **F-254** — `revokeSession` does not close live WebSockets.
- **F-244** — CSP applied only to `/api/` and `/v1/`.
- **F-245** — token held in both session storage and `localStorage`.
- **F-252** — `secret.key` sits beside `state.json`.
- `store.py:437-447` — the duplicate-close guard is skipped when
  `ticket_i == 0`, so ticket-0 closes can be recorded twice. Needs a
  finding ID if it is not already covered.


---

## Appendix A — isolation scripts (recreate verbatim each session)

`/tmp` does not survive between sessions, so these are kept here rather than
rediscovered. The breach detector is self-tested every session by tampering
with the sentinel and confirming a non-zero exit before it is trusted.

`/tmp/isolate.sh <dest>` — copy the repo without `.git`, `data`,
`node_modules`, `__pycache__`; create an empty `data/`; fail on any symlink;
fail on any reference to the real `data` path (inert mentions of the repo
root elsewhere are reported only); drop a sentinel in the real `data/`; and
hash every file there into `<dest>/.real-data.sha256`.

`/tmp/verify-isolation.sh <dest>` — rehash the real `data/`, diff against
the manifest, and exit non-zero on any difference; report whether the copy
wrote into its own `data/` (a positive control, without which the proof is
vacuous); remove the sentinel.

Keyserver ESM tests additionally need `npm install` run in `/tmp/ks-deps`
from a copy of `store/keyserver/package.json`, with the resulting
`node_modules` placed inside the isolated copy — **never** in the real tree.


## W02-17 — Windows patches (F-268, F-270) + Telegram stopgap (F-265)

User chose `ci`: Arena writes the C# patches, the user compiles them on their own
Windows runner. **No C# toolchain exists in this sandbox** (`dotnet`/`mono`/`csc`
all absent), so both C# patches are shipped **UNCOMPILED**. They are brace-balanced
and reviewed, and every Node test that greps them passes, but only the user's CI
can prove they build.

**F-268 (High) — PATCHED, UNCOMPILED.** `Prerequisites.cs` `SignedBy()` relied on
`X509Certificate.CreateFromSignedFile`, which only *reads* the embedded certificate:
no file hash, no signature check, no chain, no revocation. Added a `WinVerifyTrust`
P/Invoke (`TrustedByWindows`) and gated `SignedBy` on it before the existing subject
match, so both questions are now asked: is the signature genuine and over these bytes,
and is the publisher the one we wanted. `WTD_REVOKE_NONE` is deliberate — setup runs on
machines with no route to a CRL/OCSP responder and a revocation timeout would fail
installs for a non-security reason. Added `using System.Runtime.InteropServices`.
The state handle is closed on every path or it leaks per verified file.
Gates the Python installer (`:696`), WebView2 (`:1669`) and the generic downloader (`:1731`).

**F-270 (Medium) — PATCHED, UNCOMPILED.** `AppWindow.cs` `OpenExternally()` passed any
string to `Process.Start(UseShellExecute = true)`, i.e. ShellExecute, so `file://`,
UNC paths and registered protocol handlers were *launched*, not browsed. Now parses
the URI and allows only `http`/`https`/`mailto`. No open hole was closed (nothing in
the desk renders an attacker-controlled href today) — this caps what a future
page-level injection would be worth.

**F-265 (High) — STOPGAP ONLY, root cause still open.** Commands were never exposed
to strangers (`_authorized` already gated them), so the leak was the *reply*: because
`stage.ps1:208-212` ships one bot token to every customer, every desk polls the same
bot, and an unknown `/start` drew a "not linked" answer from whichever install won the
`getUpdates` race — telling a stranger that an unrelated machine is online. Added
`_pairing_open()` and suppressed the reply unless this desk is actually inside its
pairing window; `_should_poll()` now reuses it so the window is defined once.
**This does not fix the shared token.** One install still consumes updates destined for
another (`getUpdates` hands each update to a single caller and `_offset` acks it away).
The real fix is a per-customer bot token issued at provisioning time — a `stage.ps1`
change, outside what `bot.py` can reach. Recommended over a per-install webhook: a
webhook needs an inbound-reachable endpoint, which a trader's desktop does not have.

**Validation.** Node sweep `/tmp/w17-run` vs a **line-precise** control `/tmp/w17-ctl`
(only my own lines reverted, user hunks preserved): **30 vs 30, sets identical** ⇒ zero
regressions. A whole-file `git show HEAD:` control was tried first and wrongly showed two
new failures (`installer-prereqs`, `engine-stability`) — both come from the **user's own
uncommitted AppWindow.cs refactor**, which removed `WhoHasPort8080()` that those tests
still assert on. Python: telegram/errno/strategy suites **67 passed**; the `-k` sweep ran
**181 passed / 1 failed**, and that failure (`test_robot_trades_end_to_end`) reproduces
on HEAD (date-dependent `market_closed_weekend`).

**Still open:** F-269 (`get-pip.py` run with only a length check) — same file, needs a
pinned hash, deferred so the user's CI can confirm F-268 builds first.


## W02-17b — F-260 FIXED; Track-1 low-severity sweep DONE (F-273/275/266/267/269) (spoofable client IP defeats every rate limit)

**Topology answered.** The user confirmed the desk is a *local* application: the
trader opens it on their own Windows machine and nobody connects over the internet.
There is therefore **no reverse proxy in front of it**, which is what the fix turned on.

Worth flagging to the user: `engine.bind` is `0.0.0.0`, not loopback, so the desk is
in fact reachable from anything on the same LAN even though it is thought of as
local-only. That does not change the fix — it makes it matter more.

**The bug.** `auth.js clientIp()` returned the first `x-forwarded-for` / `x-real-ip`
value whenever one was present, and `index.js` carried **two more hand-rolled copies**
of the same logic (`rateLimited()` and `gateThrottle()`, the product-key brute-force
gate). These are request headers — any caller sets them freely. Every per-IP limit in
the backend was therefore free to bypass by rotating a header. Measured: 300 requests
with a rotating header ⇒ **0** limited; 100 from one fixed IP ⇒ **41** limited.

**The fix.** One implementation in `auth.js`, exported and reused by both `index.js`
call sites, so the three copies cannot drift again. The headers are honoured **only**
when the operator sets `AURION_TRUST_PROXY=1`. Opt-in in both directions on purpose:
trusting the header with no proxy reopens the bypass, and ignoring it behind a real
proxy would collapse every user onto the proxy's single address and rate-limit the
whole customer base as one person. With no proxy deployed, the socket address is the
only trustworthy source.

**Validation.** `/tmp/w0217.cjs` (9 assertions, extracts `clientIp` by regex and
rebuilds it with the flag both ways, tree root as `argv[2]`): **9/9** on the patched
tree, **6/9** on a HEAD control — failing exactly the three bypass assertions,
including "300 rotated headers collapse to ONE bucket". Full Node sweep in
`/tmp/w17b`: **30 failures, set-identical** to the W02-17 baseline ⇒ zero regressions.
`node --check` clean on both files.


## W02-18 — the "everything I can close alone" sweep (F-273, F-275, F-266, F-267, F-269)

User instruction: work this list to the end, leave the two items that need their
input until just before the commit.

**F-273 (Low) — FIXED and proven against a running server.** The update server had no
rate limiting of any kind. Added a dependency-free limiter (a Map of timestamps; adding
`express-rate-limit` would mean editing the manifest of the very service whose
dependency installs were F-274). Applied: `/api/updates/latest` 60/min,
`/api/updates/check` 30/min, `/api/updates/file/...` 120/min, and **`requireAdmin`
itself 20/min** — the admin bearer token had no attempt limit, so it was brute-forceable
at line speed. The Map is swept above 10,000 entries so the limiter cannot itself become
the memory exhaustion. `TRUST_PROXY=1` gates the forwarded header, same reasoning as
F-260 but defaulting the other way is wrong here because this server may really sit
behind a proxy.

**Also found while fixing it:** `express.json({ limit: "10mb" })` was mounted globally,
and a global parser runs before any route-level one — so the `limit: "5mb"` written on
`/api/updates/check` was **dead code** and the real ceiling everywhere was 10 MB,
unauthenticated. Global limit is now 256 kB with `/api/updates/check` excluded so its
own 5 MB parser is the one that applies.

*Evidence (live server, `/tmp/us17`, real deps):* 70 calls to `/latest` ⇒ **60 allowed /
10 × 429**. 30 wrong admin tokens ⇒ **20 × 401 / 10 × 429**. 2 MB JSON to an admin route
⇒ **413** (was accepted before). 1 MB to `/api/updates/check` ⇒ **200** (still works);
6 MB ⇒ **413**. After waiting out the 60 s window both routes return **200** again, so
the limiter releases rather than wedging.

**F-275 (Low) — FIXED.** `build-msi.yml` interpolated `github.event.inputs.version`
directly into a `pwsh` block, where `${{ }}` is substituted as text before pwsh parses
it. Now passed through `env: INPUT_VERSION` and read as `$env:INPUT_VERSION`. Verified
by parsing the YAML: the step has the `env` key and the `run` body contains no raw
interpolation.

**F-266 (Low) — FIXED.** `build-msi.ps1` downloaded `dotnet-install.ps1` and executed it
with nothing in between. A pinned hash is not usable (rolling script), but it is
Authenticode-signed, so it is now checked with `Get-AuthenticodeSignature`: status must
be `Valid` **and** the signer subject must contain `O=Microsoft Corporation` — the second
half matters, since any valid signature would otherwise pass.

**F-267 (Low) — MECHANISM ADDED, VALUE NOT SET.** The Node zip is checked against
`SHASUMS256.txt` fetched from the same host at the same moment, so it catches corruption
and nothing else; the published `.sig` is never checked. Verifying the `.sig` needs the
release keyring and GPG on every build machine. Added `$NodeZipSha256`, checked against
the download when set, **left empty on purpose**: nodejs.org is outside this sandbox's
network allowlist, so I cannot obtain the authoritative value, and copying it off a build
machine's own download would pin whatever was served and defeat the point. Build still
works and emits a warning while it is empty. **This one needs a human to finish.**

**F-269 (Medium) — FIXED (UNCOMPILED).** `get-pip.py` was downloaded and executed with
only a `< 100_000` length check, which rejects an error page and nothing else. It cannot
be pinned or signature-checked — bootstrap.pypa.io publishes neither, and the script is
rolling. But **no release build reaches this path**: `fetch-vendor.ps1` bundles the file
and the bundled copy is taken first. So the remote execute is now opt-in behind
`AURION_ALLOW_UNVERIFIED_GETPIP=1`; without it the customer gets the repair instruction
that already existed at the bottom of the same function.

**Validation.** `tests/powershell-syntax.test.cjs` **48/48**. `node --check` clean.
`Prerequisites.cs` brace-balanced (324/324). Full Node sweep `/tmp/w17d`: **30 failures,
set-identical** to the W02-17b baseline ⇒ zero regressions.

**Queue A is now genuinely empty.** Everything left needs the owner's decision, a Windows
build host, or a browser.


## W02-19 — Windows patches compile; commit afd8bf0 pushed

**Commit.** `afd8bf0` on `arena/24187b8b-aurion`, pushed. The first push was rejected:
the remote carried **26 commits of the user's work** that were not in this checkout —
work I had been seeing only as uncommitted working-tree edits. Rebased onto the remote;
exactly one conflict (`deps.js`, the `--ignore-scripts` line), resolved in favour of the
fix. **All 43 deleted lines in the commit were audited individually** and every one is a
line this work deliberately replaced — nothing of the user's was reverted. The rebase
also correctly de-duplicated the user's `AppWindow.cs` refactor. Re-ran the full sweep
on the NEW base (the earlier result no longer applied): **30 vs 30, sets identical.**
`data/` byte-identical, 33 files, positive control present.

**Lesson, repeating an old one in a worse form.** Staging whole files when the user is
editing the same files concurrently nearly reverted 26 commits. `git diff --stat` before
staging is not enough — check `git fetch` and compare against the remote first. Stage
hunks, not files, when the working tree is shared.

**F-268 / F-270 / F-269 — now COMPILED.** `dotnet build AurionWindow.csproj -c Release`
succeeds on the user's Windows machine. The `WinVerifyTrust` P/Invoke, the struct
layouts and the `InteropServices` using all build clean under
`<Nullable>enable</Nullable>`.

**Still unproven: runtime behaviour.** A P/Invoke that compiles can still be wrong —
wrong `cbStruct`, wrong pack, a flag misread — and the failure mode that matters here is
silent: `SignedBy()` returning `true` for a file Windows would reject, which would leave
F-268 open while looking fixed. Compilation moves this from "unknown" to "builds"; it
does not move it to VALIDATED. A runtime check against a known-good and a known-tampered
binary is still outstanding.


## W02-20 — F-268 VALIDATED at runtime (the first real proof on Windows)

Compilation was never the question; a P/Invoke that builds can still be wrong, and the
dangerous failure mode was silent — `SignedBy()` returning `true` for a file Windows
rejects would leave F-268 open while looking fixed.

**Test design.** Two earlier attempts were invalid and are recorded so they are not
repeated:

1. `notepad.exe` — **catalog-signed, not embedded.** The original verifies via the system
   catalog; a copy in `%TEMP%` is simply `NotSigned`. Proves nothing about hash checking.
2. Flipping a byte at `-16` from end of file — that is **inside the WIN_CERTIFICATE blob**
   itself, so the signature became unparseable (`UnknownError`) rather than mismatched.

The valid design uses `installer/vendor/python-3.12.7-amd64.exe` — an **embedded-signed**
binary, and one of the actual files this gate protects — with a byte XORed at offset
`0x2000`, well inside the code section. `Get-AuthenticodeSignature` confirms the scenario:
original `Valid` / `CN=Python Software Foundation`, tampered **`HashMismatch`**. The
certificate is intact and still Python's; only the content changed. That is exactly the
attack F-268 described.

**Execution.** A throwaway console app loaded the built `AURION.dll` and invoked the real
private `SignedBy` by reflection — the shipped code, no source modification.

| call | result | meaning |
|---|---|---|
| genuine + correct publisher | `True` | the fix does not break legitimate installs |
| **tampered + correct publisher** | **`False`** | **WinVerifyTrust really does check the hash — F-268 closed** |
| genuine + wrong publisher | `False` | the publisher check still works |

The middle row is the whole finding: the old code returned `True` there.

**Two false negatives along the way, both worth remembering.** The first three runs
printed `True/True/False` — indistinguishable from the unpatched code — because the test
loaded `bin\Release\net8.0-windows\**win-x64**\AURION.dll`, a stale *self-contained
publish* that `dotnet build` does not refresh. The build log said plainly it was writing
to `net8.0-windows\AURION.dll`. Also: `Select-String -Encoding Unicode` on a .NET
assembly returns 0 for strings that are there — metadata is UTF-8 — so that check
"confirmed" the wrong conclusion. **When a verification result exactly matches the
pre-fix behaviour, suspect the harness before the fix.**

**Status.** F-268 moves CONFIRMED → **FIXED + VALIDATED**, the only Windows High with
runtime evidence. F-270 and F-269 remain compiled-but-unexercised: neither path runs in a
normal build (F-269 needs a build with no bundled get-pip.py; F-266's signature check
needs a machine with no .NET SDK).


## W02-21 — engine.bind closed, and two corrections to what I told the user

**I was wrong twice and both corrections matter.**

*Correction 1.* I told the user "your panel is open to the whole network, contrary to
what you think". For the **desk** (`backend.host = 0.0.0.0`, port 8080) that is wrong:
it is deliberate and documented — `index.js:491` says the desk listens on 0.0.0.0 *so a
trader can reach it from a phone on the same network*, and `/api/shutdown` carries its
own loopback-only guard precisely because of it. It is also behind authentication. Left
alone.

*Correction 2.* The real concern was `engine.bind = 0.0.0.0` — the engine API, which has
**no authentication on any of its 82 routes** and is the thing that opens and closes
positions. But this was **not a live hole either**: every shipped launcher passes
`--host 127.0.0.1` explicitly (`engine-supervisor.js:207`, `start.ps1:132`, `start.sh:29`,
`start-termux.sh:349`, `relaunch-aurion.sh:85`, `restart-aurion.sh:33`,
`start-aurion.cmd:248/266`, `start-engine.cmd:56`), and the CLI argument wins over the
config. So `engine.bind` was effectively **dead config** in every real path.

**Changed anyway, as defence in depth**, because the exposure returns the moment anyone
runs `python engine/main.py` directly, or a new launcher forgets the flag:
`config/aurion.json`, `config/aurion.factory.json` → `"bind": "127.0.0.1"`, and the
*code* fallback in `engine/main.py` → `127.0.0.1` (a config written before this change,
or one missing the key, used to land on `0.0.0.0`). `data/settings-backup.json` still
holds the old value and was **not touched** — it is under `data/`.

*Socket proof:* a listener on `0.0.0.0` is reachable from this machine's LAN address
(`169.254.0.21`); on `127.0.0.1` it is not, while loopback still connects — which is how
the desk reaches it (`engine.host` is already `127.0.0.1`). The EA ingest is a separate
port and already defaulted to loopback.

**A false regression, and the same trap for the THIRD time.** The first sweep showed
`engine-flapping.test.cjs` newly failing. It was not mine: `git show HEAD:engine/main.py`
reverted **88 lines of the user's uncommitted work** — the entire port-walk feature
(`_PORT_WALK`, `_is_aurion_engine`, `_publish_port`) is in the working tree and not in
HEAD. With a control that reverts **only my one line**, the test fails on *both* arms and
the full sweep is **30 vs 30, set-identical** ⇒ zero regressions.

**Handed to the user:** `engine-flapping.test.cjs` section 3 expects exit code 3 ("an
engine is already listening") for a port held by a *silent* listener. With their new
port-walk code the engine correctly identifies that holder as a foreign program and steps
to the next port instead, so the test's expectation is now out of date. **Their feature
versus their test — not mine to resolve.**


## W02-22 — F-246: the update channel can now prove who made a release

**The hole.** The desk fetched a manifest over https and believed it. The file list, the
paths to write, and the sha256 each file was checked against all arrived in the same
response as the file itself (`x-file-hash`), so whoever could answer as the update server
chose both the bytes and the number they were measured by — the check could never fail.
Worse, the test was `if (fileHash && ...)`: **omitting the header skipped verification
entirely.** TLS authenticates the host; it says nothing about whether a release is ours.
After F-274 this stopped being an integrity problem — a manifest can ship
`backend/package.json` and applying an update runs `npm install`.

**What was built (both halves, no new dependencies — ed25519 via `node:crypto`).**

*Desk* (`backend/src/updater.js`): `canonicalJson()` (keys sorted at every level,
`signature` excluded since it cannot cover itself), `verifyManifest()`, and
`updatePublicKey()` reading `AURION_UPDATE_PUBKEY` or `config.updates.public_key`.
Verification runs in `checkForUpdates` **before the manifest is persisted**, so a rejected
one never becomes the `latest` a later apply reads back. The result is recorded as
`signature_verified` so the desk can distinguish verified from merely-downloaded.

*Server* (`admin/update-server/src/index.js`): `signManifest()` over the identical
canonical form, key from `UPDATE_SIGNING_KEY`, applied to both `/api/updates/latest` and
`/api/updates/check`. A signing failure logs and serves **unsigned** rather than serving
a bad signature.

*The half that makes the signature worth anything:* the expected hash now comes from the
**signed manifest** (`f.hash`, passed into `downloadUpdateFile`) instead of the response
header, and a manifest entry with no hash is **refused** rather than accepted. Signing a
manifest and then still trusting a per-response header would have left the same hole one
level down.

**Deliberately opt-in, failing safe in both directions.** No key configured ⇒ behaves as
before and reports `verified: false`. Public key configured ⇒ an unsigned or badly signed
manifest is **rejected**. Nothing breaks on existing installs; protection begins when the
operator has a key on the server and the public half on the desks.

**Evidence.** Real ed25519 keypair via openssl. Signature harness **9/9**: valid accepted;
unsigned rejected when a key is present; flipping one file's hash, adding a file
(`backend/package.json`), or changing the version each break the signature; a different
key is rejected; key order is irrelevant (canonical form really is canonical); a malformed
signature refuses instead of throwing. Download harness against a live HTTP server
**5/5**, including the actual attack — *server returns a malicious file and sets
`X-File-Hash` to match* ⇒ rejected — and *omitting the header* ⇒ still rejected. Control
on the pre-fix code: **2/5**, failing exactly those three. Full Node sweep **30, set-identical**
⇒ zero regressions. `data/` byte-identical (33 files, positive control).

**Still the operator's to finish:** generate the keypair, put the private half with
whoever cuts releases (**never on the update server, never the licence key**), and
distribute the public half. Until then this is capability, not protection.


## W02-23 — F-265: a way off the shared Telegram bot

**Why the shared token is not just untidy.** `stage.ps1:208-212` copies
`config/telegram.token` into every package, so every customer of a build holds the same
bot credential. The product intends this (the desk is a client of the vendor's bot and
the trader supplies no credential) but three things follow, and the first is a trading
safety problem:

1. Every desk polls `getUpdates` on the same bot. **Telegram hands each update to exactly
   one caller** and the offset then acks it away, so one customer's desk can consume
   another's message. A `/kill` swallowed that way never reaches the desk it was meant
   for, and the trader cannot tell "sent" from "acted on".
2. The credential ships to everyone, so any customer can read it out of their install and
   then act **as the bot** toward every other customer.
3. It cannot be rotated per customer — one secret for the whole estate.

**Decision (the user delegated this one: "whichever is better").** A per-install **bot**,
not a webhook: a webhook needs an inbound-reachable endpoint and a trader's desktop does
not have one. Implemented as an opt-in that cannot surprise anyone.

**Change.** `secret.py` gains `INSTALL_TOKEN_FILE = data/telegram.token`, preferred over
the build token (`env > install > build`). Under `data/` deliberately: `data/` is not
packaged by `stage.ps1` and is fenced by `isProtected()`, so an install's own token
survives updates — a `config/` file would not. `token_origin()` now reports the file
*actually used* and says "shared with every install of this build" when that is what is
happening, so the panel cannot tell someone they are on a private bot while they are not.
Added `is_shared()`, `install_token()`, `shared_token()`, `install_path_hint()`; `public()`
exposes `token_shared` + `install_token_path`; the poll loop logs the warning **once per
process** (a per-poll warning is one nobody reads).

**An install that sets nothing behaves exactly as before.** This is a route off the shared
bot, available without waiting for a release, chosen by the operator.

**Evidence.** Harness loading the real `secret.py` against a synthetic tree, **12/12**:
install token beats build token; env beats both; `is_shared()` true only when the build
token is what will actually be used; an invalid install file falls back rather than
breaking Telegram; origin strings correct in each case. Engine tests
`-k "telegram or notify or bot or secret"`: **176 passed, 1 failed** — the failure is
`test_robot_trades_end_to_end` (`market_closed_weekend`, date-dependent, already shown to
reproduce without these changes). Node sweep **30, set-identical** ⇒ zero regressions.
The fresh venv needed `engine/requirements.txt` installed before any of this could be
claimed; "the Node suite is clean" is not evidence about Python.

**Still the vendor's decision:** whether to stop shipping a shared token at all. This
makes escape possible; it does not make it the default.

## W02-24 — F-261: an unlock that cleared somebody else's fault

**Where.** `engine/aurion/runtime/trader.py` + `engine/aurion/api/server.py`
(`/v1/prop/unlock`).

**What was wrong.** `safe_mode` is one flag with at least three unrelated
causes: a prop rule tripped (`_handle_prop_trip`), a strategy crashed inside
`on_tick`, or the trader threw the hand switch (`set_safe`). The unlock route
did a bare `trader.safe_mode = False`. So a trader clearing a prop breach also
cleared a safe mode that a crashed strategy had set thirty seconds earlier —
the fault was still there, the only visible sign of it was gone, and
auto-trade resumed. Nothing anywhere recorded *why* the desk was safe, so
neither the engine nor the desk could tell the two apart.

**Fix.** `safe_mode_origin` / `safe_mode_detail` beside the flag.
`enter_safe_mode(origin, detail)` records the **first** cause and does not let
a later one relabel it — if a strategy is broken, a prop trip on top does not
get to own the fault. `release_safe_mode(origin)` clears the flag only when
the origin matches, returns False otherwise, and logs what it kept. The hand
switch stays an override: turning it off clears anything, because a human
looked. `/v1/prop/unlock` now calls `release_safe_mode("prop")` and, when it
is refused, returns `safe_mode: true` plus a plain-language `note` so the desk
cannot read "unlocked" as "ready". `snapshot()` carries both new fields.

A bare `safe_mode = True` set by older code or by a test leaves the origin
empty, and an empty origin is still clearable by anyone — chosen deliberately
so the change cannot strand an install in safe mode.

**Validation.** Line-exact harness against the real methods: **13/13**,
covering prop-clears-prop, prop-does-not-clear-strategy, prop-does-not-clear-
the-hand-switch, first-cause-wins, clean-desk no-op, and the legacy bare flag.
Full engine suite **1811 passed / 25 failed** — byte-identical to the standing
baseline. Node sweep 30, set unchanged.


## W02-25 — the engine API had no authentication at all (all 82 routes)

This was the top open item on the standing list and it is now closed.

**What was wrong.** Every `@app.*` route in `engine/aurion/api/server.py`
answered whoever reached the port: `/v1/order`, `/v1/kill`, `/v1/flatten`,
`/v1/factory-reset`, `/v1/config`, `/v1/license/*`, and the `/v1/stream`
WebSocket, whose very first frame is a full account snapshot.

Binding to 127.0.0.1 (W02-21) narrowed "whoever" to this machine and is worth
having, but it is not an answer. A trader's desktop runs a browser, and any
page it visits can issue cross-site POSTs to a loopback port. CORS does not
help: it stops the page **reading** the reply, after the order has already
been placed.

**Fix — a per-install token, proven by filesystem access.** New
`engine/aurion/api/localauth.py`. The engine mints 32 urlsafe bytes at first
use into `data/engine.token`, `0600` where the platform allows. `data/` is the
install's own folder — `stage.ps1` does not package it and the updater's
`isProtected()` fences it — so the secret survives updates and is shipped to
nobody. An HTTP middleware rejects anything without it with 401; the
WebSocket checks for itself **before `accept()`**, because HTTP middleware
never sees a WebSocket scope. Accepted as `X-Aurion-Token`,
`Authorization: Bearer`, or `?token=` (the query form exists because a browser
cannot set headers on a WebSocket). Comparison is `hmac.compare_digest`.

**Deliberately left open**, as an exact-match allowlist rather than a prefix
rule: `/health` and `/` (liveness, no account data, needed before anything has
been read) and `/v1/ea/ingest` (the MetaTrader expert posts over WebRequest
and cannot read a file out of the install; it stays loopback-only). `OPTIONS`
passes so the CORS preflight can be answered — a preflight carries no
credentials and performs nothing.

**Desk side.** `backend/src/engine.js` gained `engineToken()`, read per call
with an mtime cache, and attaches the header in the single `request()`
chokepoint every backend→engine call already goes through.
`backend/src/index.js` passes it on the upstream `/v1/stream` socket. No token
file ⇒ no header is sent: the engine answers 401 and the desk reports it,
rather than the desk inventing a credential. `AURION_ENGINE_TOKEN` pins one
for both sides; `AURION_ENGINE_AUTH=off` disables the check for a harness and
logs loudly, once.

The browser never reaches the engine directly (`apps/web/js/app.js` contains
zero `/v1/` calls — it talks to the Node desk), so no front-end change was
needed. Guide updated in both languages.

**Validation.** TestClient against the real app: **24/24** — six POST and
seven GET routes 401 without a token, wrong and truncated tokens 401, all
three presentation forms accepted, `/health`, `/` and EA ingest still open,
preflight not blocked. WebSocket: **4/4** — refused unauthenticated, refused
on a wrong token, accepted on header and on query, `hello` received. Backend:
**5/5** — reads the file, trims it, honours a rotation without a desk restart,
env overrides, and sends nothing when the file is absent. Engine suite
**1811/25**, Node sweep 30, both unchanged.


## W02-26 — F-262: the fallback "secret" anyone on the machine could compute

**Where.** `engine/aurion/license/guard.py` `_local_secret()`.

**What was wrong.** When `secret.key` could not be written, `_local_secret()`
returned `sha256(_pub() + machine_id())`. The public key is embedded in the
shipped source and the machine id is computed from the machine itself, so
anything able to run code there could recompute the "secret", forge the HMAC
and edit `state.json` freely. The file still said *signed*. A second defect sat
next to it: on the partially-failed write path the function returned a **fresh
random** key on every call, so a perfectly honest `state.json` was declared
tampered on every read.

**Fix.** The secret is memoised for the process, which kills the
regenerate-per-call bug outright. Both failure paths now return a per-process
random key and never the derivable one, and say so through `log.error` once;
`secret_is_durable()` reports the state so nothing claims tamper-evidence it
does not have. `_derived_secret()` survives **for verification only**.

**Why that is not a loophole, and why it is required.** An install upgrading
from a build that fell back to the derivable value has a genuine `state.json`
carrying that tag and no other. Refusing it would wipe a paid activation on
upgrade. So `_load()` accepts it **once**, marks `secret_migrated`, and the
write at the end of `_load()` immediately re-signs with the real per-machine
key — after which the weak tag is neither produced nor accepted for that file
again. The flag is popped in `_write()`: it describes this load, not the
licence.

`guard.py:255`, `_machine_id_legacy()` and `LEGACY_BUILTINS` untouched. No key
rotated, regenerated or invalidated.

**Validation.** `/tmp/w25b/engine/f262.py` against the real module: **16/16** —
including "a forgery signed with the derivable key is accepted once, and a
second one is rejected", which is the migration window stated as a test rather
than as a promise. Hand-edited state still caught and reset to freemium.
Engine suite **1811/25**, Node sweep 30.

## W02-27 — F-251 (staleness half) and F-267, both turned into decisions

Two findings that had sat in Queue C because closing them means choosing a
number or pasting a value. Neither can be decided by this process, so both
were implemented as *mechanisms that default to today's behaviour*, leaving
the owner one setting to change rather than a patch to write.

**F-251 — no heartbeat-staleness check.** A revoked or refunded key only
stops working when a heartbeat reports it, and an install that never reaches
the key server never hears. `premium_active()` therefore stayed true forever
on a machine with the key server firewalled off.

The reason this was never just switched on is that the same description fits
a legitimate customer: a VPS without outbound access, or an offline
activation. How many days of that the product accepts is a commercial
decision.

So: `offline_grace_days()` reads `AURION_LICENSE_OFFLINE_GRACE_DAYS` or
`license.offline_grace_days`, **defaults to 0, and 0 means off** — identical
behaviour to before for every existing install. Above zero,
`premium_active()` returns False once `heartbeat_age_days()` exceeds it, and
one successful heartbeat clears it because `last_heartbeat` moves. Age is
measured from `last_heartbeat` **or** `activated`, because measuring from
`last_heartbeat` alone would make "never contacted anyone" the safest state
to be in. With neither date, the install is *not* suspended: no evidence is
not evidence. `developer` is exempt. Any unparseable value means off, so a
typo can never lock a paying customer out. `public()` exposes all three
fields so the desk can warn before the grace runs out instead of greeting a
trader with a dead premium one morning.

The ordering sub-claim of F-251 (`developer` returning True before
`expired()`) stays REFUTED — `expired()` already returns False for
`developer`, so the order cannot matter.

**Validation.** `/tmp/w27/engine/f251.py` against the real module: **17/17**,
including the four nonsense-value cases and "a 900-day-stale install is still
premium by default", which is the compatibility promise stated as a test.

**F-267 — unpinned Node was the silent default.** `fetch-vendor.ps1` checks
the Node zip against `SHASUMS256.txt` fetched from the same host over the
same connection; whoever can substitute one can substitute the other. The
real control, `$NodeZipSha256`, is deliberately empty because only a person
with a second network can fill it in honestly — and while it was empty the
script printed a warning and carried on. A warning inside a few hundred lines
of build output is not a decision anybody makes.

Now the build **stops**, with an error that says exactly where to get the
hash and why not to take it from the build machine. `-AllowUnpinnedNode`
accepts the weaker check explicitly and is plumbed through `build-msi.ps1`,
so the choice is recorded in the command line instead of scrolling past.
Documented under "Pinning the Node hash" in `installer/README.md`.

The hash itself still cannot be supplied from here — `nodejs.org` is outside
this sandbox's allowlist, and guessing one would be worse than leaving it
blank.

**Validation.** `powershell-syntax` **48/48**. Engine suite **1811/25**, Node
sweep **30** — both unchanged.

**Also re-checked this batch:** `store.py:437-447`, the ticket-0 duplicate
close, was already fixed in an earlier batch (the `elif is_close` branch
deduplicates on content when there is no usable ticket). No action needed.
`engine/aurion/runtime/` is gitignored, so that fix still exists only in the
working tree.

## W02-28 — Telegram: the owner's model, and the one part of it that cannot work

The owner specified: one bot token held in the source and provisioned through
the environment so it never leaks; every install given a unique id; each
install talking to that one bot "independently and coherently"; accounts
confirmed with a verification code.

Three of those four already existed or were built here. The fourth cannot be
built, and the reason is a property of Telegram rather than of this codebase.

**Built — unique install id.** `secret.install_id()`, stored in
`data/install.id`, format `AUR-XXXX-XXXX` from a 29-character alphabet with
`0/O`, `1/I/L` and `5/S` removed because the string gets read over the phone.
Under `data/` for the same reason the token is: `stage.ps1` does not package
it and the updater fences it, so it is not cloned into every copy of a build
the way a `config/` file would be. `AURION_INSTALL_ID` pins it. It appears in
`make_pair_code()`, in the pairing confirmation, at the top of `/status`, and
in `/v1/telegram/admin`.

It **identifies and never authenticates** — pairing does that — so it is safe
to print in a chat, which is the whole point of it.

**Built — env token scope.** `AURION_TELEGRAM_TOKEN` was already first in the
precedence order, so the owner's provisioning model needed no change. But the
variable said nothing about *how many* desks were given that value, and
`is_shared()` was answering False for all of them — which silently disabled
the shared-bot protections in exactly the deployment that needs them.
`env_token_scope()` now defaults an env token to **shared** and accepts
`AURION_TELEGRAM_TOKEN_SCOPE=install` as the opt-out. Guessing in this
direction only turns protections on. A nonsense value also means shared.

**Cannot be built — per-install routing over one shared bot.** A unique id
does not fix the collision, and it is worth being exact about why.
`getUpdates` serves **one queue per bot**. Telegram hands a given update to
whichever caller asks first, and the `offset` that caller then sends
acknowledges it for everybody. So by the time a desk can read an install id
out of a message and conclude "this was not for me", it has already consumed
it and acked it away. Not advancing the offset is not an escape either: the
offset is a single watermark, so a desk that declines to advance past update
N never sees N+1 and deadlocks itself.

Routing by id therefore requires exactly **one** poller. The two shapes that
give that are: a bot per install (built, `data/telegram.token`), or one relay
service that polls the shared bot and hands each message to the right install
by id, with desks long-polling the relay outbound — a new server-side
component, which is an owner decision and not something to start unasked. The
existing `store/keyserver` would be its natural home.

Until one of those is chosen, `_should_poll()` keeps an idle desk off the
wire entirely, which shrinks the collision window to the pairing minutes
rather than closing it.

**Validation.** `/tmp/w29/engine/tgid.py` against the real module: **16/16**.
Targeted engine run `-k "telegram or notify or bot or secret or license"`:
**193 passed, 1 failed** (the known date-dependent one). Full suite and Node
sweep below.

## W02-29 — the Telegram relay (owner chose option B)

W02-28 ended with two shapes that make a shared bot routable, and the owner
picked the relay. Built, wired at both ends, proven end to end.

**Server — `store/keyserver/src/telegram-relay.js`.** It lives in the key
server because it needs exactly what that process already has: a persistent
store, a rate limiter, and a public address desks can reach outbound. Off
unless `AURION_TELEGRAM_TOKEN` is set, because a relay with no bot is a set
of endpoints answering `relay_has_no_token`, which is worse than a 404.

Surface: `POST /api/tg/register` (claim an install id with a secret, first
wins), `/api/tg/pair` (announce a live pairing code), `/api/tg/unpair`,
`/api/tg/call` (`getUpdates` | `sendMessage` | `getMe` | `deleteWebhook`),
`GET /api/tg/status`. Auth is `install_id` + `X-Install-Secret`, compared
with `timingSafeEqual`.

**Client — `engine/aurion/telegram/relay.py` + three hooks in `bot.py`.**
`_call()` routes through the relay whenever one is configured; an explicit
`token=` argument still goes direct, because that path is the admin panel
testing a token somebody just typed and is about that token, not this
install's bot. `make_pair_code()` parks the code in `_pending_code` and the
poll loop announces it, because the former is sync and the relay call is
not. The shared-bot warning no longer fires when a relay is in use — the
relay is the fix it was nagging about.

**The desk never needs the bot token.** That is the second reason to run
this: the credential stops being shipped to customers at all, so it cannot
be read out of an install and used to impersonate the bot towards everyone
else. It also only ever makes outbound requests, which is what makes it work
on a trader's desktop — no inbound endpoint, no webhook.

**Decisions worth recording.**

* *Queues are in memory.* A message nobody collected before a relay restart
  must be sent again. Persisting them would mean replaying a stale `/kill`
  at an engine that has long moved past that moment.
* *The cap drops the oldest, not the newest* (200/install). The newest
  command is the one the trader is waiting on.
* *The offset advances for unrouted updates too.* This is the only reader of
  the queue, so an unowned message is genuinely nobody's; holding the
  watermark back for it would stall the entire fleet.
* *`sendMessage` is refused unless the chat belongs to the caller.* Without
  that check a relay is strictly worse than the shared token it replaces:
  any customer could message any other customer's chat wearing the official
  bot's name.
* *Registration is TOFU.* The install id is 8 characters of a 29-symbol
  alphabet, so squatting an unregistered desk's id means guessing it; the
  README says so plainly rather than implying more than it delivers.

**Two real bugs the harnesses found, both fixed.**

1. *A failed `setPairCode` destroyed the install's working code.* Retirement
   of the old code ran before the collision check, so a rejected request
   left the trader holding six digits that paired nothing, with the only
   sign in a log nobody reads. A rejected request must leave the world as it
   found it — the check now runs first.
2. *The poll loop could spin at network speed.* `getUpdates` is supposed to
   block, but a proxy or a stub can answer instantly and forever; with one
   event loop that starves the HTTP side, so every desk's poll times out and
   the relay looks dead while working flat out. A 250 ms floor fixes it.

Also removed a `timer.unref()` on the long-poll timeout: it let the process
exit out from under a desk that was waiting for an answer.

**Validation.** Relay unit harness **36/36** (two desks, one bot: each gets
its own `/start`, A's `/kill` reaches A and B never sees it, a stranger is
dropped while the offset still advances, the queue cap keeps the newest,
A cannot message B's chat, a desk cannot reconfigure the bot). Code-state
harness **6/6**. End-to-end with the real engine module against a real relay
on port 8991 in front of a fake Telegram: **21/21**. Node sweep **30**, diff
empty. Engine suite below. `shell-syntax` 33/33.

**Still the owner's to do:** point `AURION_TELEGRAM_RELAY` at the key server
on each desk, set `AURION_TELEGRAM_TOKEN` on the key server only, and stop
`stage.ps1:208-212` copying `config/telegram.token` into packages — that last
line is now the only thing still shipping the credential to customers.

---

## W02-30 — one licence, one installation

A licence key could be activated on one desk and then run on as many more as
the customer cared to copy the folder onto. The key server already recorded a
machine fingerprint, but a fingerprint answers a different question: it moves
when the customer upgrades a disk, and it does *not* move when the whole
install directory is copied to a second PC and the hardware happens to match
— a VM template, a cloned image, two identical office machines. The two
checks fail in opposite directions, so the install id is recorded *alongside*
the fingerprint rather than instead of it, and each closes the other's gap.

**What binds.** Every desk mints an id in `data/install.id` (`AUR-XXXX-XXXX`,
eight symbols of a 29-character alphabet, no vowels or lookalikes). The desk
sends it on `/api/desk/activate` and on every `/api/desk/heartbeat`; the key
server stores it on the key row on first activation and compares it forever
after.

**Three decisions worth stating, because each one costs something.**

*Adopt on first sight, then enforce.* Keys sold before install ids existed
have none recorded, and every one of those belongs to a paying customer.
Refusing them would have been a self-inflicted outage on exactly the people
who already paid. The first desk to present an id for such a key takes it;
from then on the key is bound. A desk that sends no id at all is an older
build and is not checked — the binding arrives when they update.

*Enforcement bites at heartbeat, not at activation.* Activation happens once,
possibly years ago; heartbeats run forever. A copied install is therefore
caught within one heartbeat interval even if the copy never activates
anything, and it is caught with the engine running, which is when it matters.
Activation refuses a mismatched id too, but that is the lesser gate.

*Releasing a licence clears the machine fingerprint as well.* Support
releases a key when a customer's PC has died, and that customer's new machine
has both a new install id and new hardware. Clearing one half would hand them
a second refusal from the other half, which to them reads as "support did
nothing". Both go. One install may hold only one licence — `install-bind`
returns 409 on a clash — because otherwise "which key is this desk running?"
stops having an answer.

**For the owner.** A new *نصب‌ها* tab lists every install, its licence (key
tail only — full keys are never sent to the browser), plan, status, machine,
when it bound and when it last called home, with a release button. Below it
sits every heartbeat that arrived from an install id other than the bound
one: that table is the copied-licence report. Releases and manual binds are
written to the audit log.

**What the trader sees.** `install_mismatch` was going to reach them as the
literal string `install_mismatch`, which reads like a crash. The guard now
carries a `revoked_reason` in plain language: the licence belongs to a
different installation, and if they have moved machines, support can release
it.

**Validation.** Server harness against a live key server **24/24**; the same
harness against the unmodified server scores **9/24**, and every one of the
nine is a backward-compatibility or auth test that is supposed to pass on
both arms — no claim about binding passes without the fix. End-to-end with a
real `Guard` against a real key server **11/11** (desk A activates; desk B is
a literal `copytree` of desk A's directory; B is refused, A is unaffected,
support releases, B takes over); the same e2e on the unmodified guard scores
**7/11**. Node sweep **30**, diff against the W02-29 baseline empty. Engine
suite 1811 passed / 25 failed, unchanged.

---

## W02-31 — the install binding could be stolen from the customer

A review of W02-30, the morning it was committed. The enforcement was
sound; the *adoption* clause was not, and it failed toward the worst
possible party.

**The hole.** Adopt-on-first-sight took the first install id it saw for an
unbound key. `/api/desk/heartbeat` authenticates nothing but a SHA-256 of
the key, and the one group guaranteed to possess a copied licence is the
group that copied it. So a thief could bind a legacy key to their own
install before the real customer's desk next phoned home. From that moment
the customer — the one with the receipt — heartbeats with a different id
and is refused. The anti-piracy feature becomes a tool for locking paying
customers out of licences they own.

There was a machine fingerprint check sitting right above it, and it did
not help, because it is written `if (bound && machine && bound !== machine)`
— it only fires when the caller *supplies* a fingerprint. Sending no
`machine` field at all skipped it and went straight to adoption. The attack
needed no forgery, just an omission.

The activate path had the same flaw in a sharper form: `installCheck` ran
*before* the machine comparison, so a thief activating from the wrong
machine was refused — and got the binding written to the row on the way
out.

**The fix.** Adoption now requires evidence that the caller is the
established holder: the recorded machine fingerprint must match. Both call
sites pass it. An absent fingerprint cannot satisfy the comparison, which
is the entire point — "said nothing" must not read as "matched".

Where no fingerprint was ever recorded, adoption still proceeds: there is
nothing to impersonate and so nothing to steal.

When the evidence is missing the call **succeeds and the key stays
unbound**. Refusing would break exactly the legacy desks the adoption
clause exists to protect, and the cost of staying unbound is nil: the
legitimate desk matches its own fingerprint and binds on its next
heartbeat, after which the thief is a second seat and is refused like any
other.

**Validation.** Eight new cases in `store/keyserver/test/install-binding.test.cjs`,
driving the attack as a thief would: heartbeat with a stolen key hash and
no machine field, then with a lying one, then the real customer binding
normally, then the thief refused — and the activate variant. Against the
fix **32/32**. Against the version committed that morning, **25/32**, and
the failures are the theft itself: the thief claims the key, and
`the established machine still binds normally` fails, which is the customer
discovering they have been locked out. End-to-end **11/11** and the relay
suites **36/36** and **6/6** confirm the legitimate path was not collateral
damage.

The lesson worth keeping: a bootstrap clause that exists to avoid breaking
honest users is an authentication decision, and the attacker reaches it on
the same path they do.

---

## W02-32 — the key server's rate limits were never really on, and shutdown severed running work

Two findings the ledger had wrong, plus the ledger itself.

### F-260, the half nobody closed

W02-17b fixed the attacker-chosen rate-limit key in the *desk*. The key
server kept this:

```js
function clientIp(req) { return String(req.headers["x-forwarded-for"] || ...
function guardRate(req, res, n, windowMs) {
  if (!captcha.rateLimit(clientIp(req) + ":" + req.path, n, windowMs))
```

`x-forwarded-for` is a request header. Anyone can send it, and the
*leftmost* entry — the one this took — is the one furthest away and the
easiest to invent. Rotating it bought a fresh bucket every request, which
made the limits on `activate` and `heartbeat` decorative, made the admin
login lockout bypassable by brute force, and meant the audit log recorded
whatever address the caller felt like typing. The `install_release` and
`install_bind` rows added in W02-30 inherited that: an audit trail of
attacker-supplied IPs.

**The desk's fix does not port.** The desk is a local application with
nothing in front of it, so ignoring the header there is free. This is a
public service that in practice sits behind nginx or Cloudflare; ignoring
the header would collapse every customer in the world onto the proxy's
single address and rate-limit them as one person. That is an outage, and
it is the same shape of self-inflicted wound as refusing legacy keys in
W02-30.

So: the header is honoured **only** when the machine that actually opened
the TCP connection is a proxy the operator named in
`KEYSERVER_TRUSTED_PROXIES`, and then the **rightmost** entry that is not
itself a trusted proxy is used. Rightmost because the chain is appended to
as it travels — everything left of our own hops was written by someone
with no reason to be believed. Unset means no proxy and the socket address
is used: safe by default, with a boot warning so a proxied deployment that
forgot to configure it finds out at startup instead of during an incident.

A `::ffff:` normaliser is in there because Node reports IPv4 peers on a
dual-stack socket in that form, and without it a proxy would not match its
own entry in the list.

**Validation.** `rate-limit-key.test.cjs` **5/5** against the fix; against
HEAD **3/5**, and the decisive numbers are an honest caller limited 30/90
while a caller rotating the header is limited **0/90** — a total bypass.
`rate-limit-proxy.test.cjs` **5/5** covers the half a careless fix breaks:
behind a configured proxy, two different customers still get their own
budgets, an exhausted customer cannot escape by prepending junk to the
chain, and the forged prefix is never mistaken for the client.

One thing this cost: the boot warning was written above the `const` it
reads, so the server died on startup with a temporal-dead-zone
`ReferenceError`. `node --check` passed it happily. Only booting the thing
caught it — which is the argument for booting the thing.

### F-242, the other half

`stop()` was fixed long ago; `/v1/shutdown` was not. It persisted the
runtime, waited 400 ms, and called `os._exit(0)`.

`os._exit` does not unwind threads, and a replay runs inside
`asyncio.to_thread`. Closing the desk during a backtest therefore ended the
process mid-bar: no partial result, no journal line, no bus message — and
the state persisted a moment earlier described a run that was still going.
The replay has had a proper way to be called off the whole time
(`cancel_backtest` sets the flag the bar loop checks, and the run finishes
through its normal path). Shutdown simply never called it.

The persist also ran *first*, so anything the replay did in its last
seconds was never written. The save now happens after the work stops.

The wait is bounded at 5 s, because shutdown must not become a hang: a
replay stuck in a broker call would otherwise hold the desk open for as
long as the trader was willing to stare at it. On timeout, or if cancelling
raises, we persist what we have and leave. A desk that refuses to close is
a worse bug than a replay that lost its final bar.

**Validation.** Harness **11/11**, control **8/11** with exactly the three
cancellation claims failing. Promoted to
`engine/tests/test_shutdown_stops_the_replay.py` (5 cases), so the engine
suite baseline moves from 1811 to 1816 passed.

The control needed rewriting once: the first version reached for
`SHUTDOWN_GRACE_S`, which does not exist on HEAD, so the harness crashed
instead of the code — a control that measures the harness measures nothing.
It now drives the public endpoint, which exists on both arms.

### The ledger

Ten rows in §2 were out of date — F-261, F-262, F-266, F-267, F-269, F-273,
F-250, F-251, F-242 and F-260 all described work that had already been
done, in some cases commits earlier. Twice in two sessions that sent a
reviewer to re-examine closed findings. They now match the code.

---

## W02-33 — reviewing the admin panel by actually opening it

A review pass over the surfaces this session touched. The server side held
up; the part that had never been *run* did not.

**An endpoint with no button.** `install-bind` was written, documented and
covered by tests in W02-30, and the panel never grew a control for it. The
owner asked for installs to be controllable from the admin panel and got
half of that: release, and nothing else.

That gap is worse than cosmetic, because of how release works. Release
deliberately clears the install id *and* the machine fingerprint, so for
the window between support pressing the button and the customer's desk
calling in, both gates are open and adopt-on-first-sight applies. Anyone
holding a copy of that licence can take it — and the customer who phoned
support may well be phoning *because* a copy already locked them out.
Pinning is the answer to that race, and pinning was the control that did
not exist. The tab now offers it, and says in as many words that a
suspected copy should be pinned rather than released.

Also: the tab rendered blank tables instead of an error when the call
failed, and three of its error codes reached the owner as raw ASCII
identifiers. Both fixed.

**How the gaps were found: by rendering the page.** Every other test in
`store/keyserver/test` talks to the HTTP API, and all of them passed
against a panel whose tab had never once been drawn. `node --check` passed
it too. A new test loads the real page in jsdom, logs in through the form
(solving the arithmetic captcha), clicks the tab, and presses the buttons:
**16/16**. Against `ef5f55f` it correctly reports the missing pin button
while everything else passes.

Two things the DOM harness taught, both recorded because they cost time:
jsdom ships no `fetch`, so without a polyfill every call in the page takes
its "network" branch and the result is indistinguishable from a broken
page; and the page declares its state with `const`, so it cannot be driven
from outside — which is a point in the page's favour and simply means the
test has to use the DOM, like a user.

**Validation.** UI 16/16 (control: pin button absent). install-binding
32/32, relay 36/36 and 6/6, rate-limit 5/5 and 5/5, key-parity and
api-support pass. Node sweep **30**, unchanged. The engine suite was not
re-run: no Python file changed in this entry.
