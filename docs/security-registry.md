# AURION — Security Finding Registry

> **This file is the registry.** The previous audit kept its findings in a
> conversation; the conversation was compacted and roughly 135 of ~275 IDs
> now have no surviving text at all. Nobody can say what those findings
> were, let alone whether they were fixed. That failure is the reason this
> file exists, and the single rule that follows from it is:
>
> **A finding that is not in this file does not exist.** It is written here
> when it is found, in the same change that finds it — not at the end of a
> batch, not in a report, not in a commit message.
>
> Maintained by the Arena agent. Numbering restarts at **S-001** so these
> IDs can never be confused with the old `F-nnn` space. The old roadmap,
> `arena-remediation-roadmap.md`, is kept as a history of what was already
> done; it is not an inventory and must not be read as one.

## How to read a row

| Field | Meaning |
|---|---|
| **ID** | `S-nnn`, allocated in order, never reused — not even if the finding is later refuted |
| **Where** | `path:line` at the audited commit, so it can be checked |
| **Severity** | Blast radius if exploited, not how clever the bug is |
| **Confidence** | `CONFIRMED` = read in source · `DEMONSTRATED` = reproduced with a harness · `SUSPECTED` = needs work to confirm · `REFUTED` = looked real, is not |
| **Status** | `OPEN` · `FIXED` (code changed, harness + control) · `BLOCKED` (needs the owner or a machine I do not have) · `REFUTED` |

Severity is judged by what an attacker gets, assuming they are already
able to reach the surface. "Needs the admin token" is a mitigation and is
recorded in the row, not a reason to drop the severity to nil.

A finding is only `FIXED` when a harness proves the new behaviour **and**
the same harness fails against the previous commit. A green test suite is
not evidence: every suite in this repository passed while the licence
binding was stealable.

---

## Coverage map

What has actually been read, so the gaps are visible instead of implied.
"Audited" means every line of the listed files was read in this pass.

| Area | Files | Lines | Status | Pass |
|---|---|---|---|---|
| `admin/update-server/` | 2 | 860 | **AUDITED** — 4 findings, all fixed | A1 |
| `store/keyserver/src/` | 8 | 2 623 | **partial** — route/guard table for all 63 routes; `/api/keys/recover` (S-025), support tickets, `/api/desk/status`, `normalizeIdentity`, `notify.js`, `captcha.js`, `store.js` read. `zarinpal.js` and most admin handlers still unread. | S-025 |
| `backend/src/` | 26 | 10 032 | **partial** — `auth.js` and `otp.js` full; `index.js` route/guard table + auth routes; `updater.js` signing, download, apply, containment; `github-update.js` path filters + channel trust. `deps.js`, `db.js`, `engine-supervisor.js` reviewed for command execution; `billing.js` and its `access_db.py` bridge are now regression-tested for provider-callback state transitions. `excel.js`, `totp.js`, `mailer.js`, `notify.js`, `i18n.js`, `paths.js`, `support-window.js`, `config.js`, `identity.js`, `python.js`, `host.js`, and build stamps have been read; **owner/admin-only flows remain intentionally deferred**. | A2 (partial) |
| `engine/aurion/api/` | 3 | 1 650 | **partial** — `server.py`, `localauth.py`, and `eatoken.py` reviewed for non-admin routes and transports. HTTP local-token URLs (S-026) and direct EA body aggregation were fixed/tested. Telegram/admin-only sections are explicitly deferred. | S-026 |
| `engine/aurion/` (rest) | — | ~66 000 | **partial** — bridge ingest, history store bounds, indicator store, strategy loader, runtime chart/backtest callers inspected in support of API review; no claim of full-engine coverage. | S-026 |
| `apps/web/js/` | 35 | 55 020 | not yet | — |
| `installer/` | 25 | 12 787 | not yet | — |
| `scripts/` | 20 | 5 229 | not yet | — |

Order of work is by blast radius per line, not by size: the update server
ships executable code to customer machines, so it goes first despite being
the smallest thing here.

---

## Findings

| ID | Where | Severity | Confidence | Status | Summary |
|---|---|---|---|---|---|
| S-001 | `admin/update-server/src/index.js:146-199` | High | DEMONSTRATED | **FIXED** `698728f` | With `TRUST_PROXY=1`, `clientIp()` takes the **leftmost** `x-forwarded-for` entry, which the caller controls. Every request can mint a fresh rate-limit bucket. |
| S-002 | `admin/update-server/src/index.js:258-280` | Medium | DEMONSTRATED | **FIXED** `698728f` | The multer `fileFilter` builds an `allowed` extension list, then calls `cb(null, true)` unconditionally. The "check later" its comment promises does not exist anywhere. |
| S-003 | `admin/update-server/src/index.js:779` | High | DEMONSTRATED | **FIXED** `698728f` | The release version is interpolated raw into the **public, unauthenticated** front page. Stored XSS, and the page CSP allows `script-src 'unsafe-inline'`. |
| S-004 | `admin/update-server/src/index.js:708-712` | Low | DEMONSTRATED | **FIXED** `698728f` | The front page reports the **oldest** published release as "latest": `store.list()` sorts newest-first, the page then reads `live[live.length - 1]`. Correctness, not security — but it masked S-003. |
| S-005 | `backend/src/auth.js:44-110` | High | DEMONSTRATED | **FIXED** `ef552e6` | The **same** leftmost-`x-forwarded-for` bypass as S-001, in the authentication service, where `clientIp()` keys the login throttle and is written into session audit rows. Found while fixing S-001; `backend/` is not yet audited. |
| S-006 | `backend/src/index.js:352-353` + `engine/aurion/api/localauth.py:57` | **Critical** (was High) | **DEMONSTRATED** | FIXED `68f89de` | `/v1/ea/ingest` and `/api/ea/ingest` took a 4 MB body from anyone, with no token on the desk and an explicit exemption from the engine's token (`OPEN_PATHS`). The desk binds `0.0.0.0` by default. An unauthenticated caller injected `tick` and `candle` messages straight into the live bridge (**price injection**) and `_pop_http_cmd` handed it commands queued for the real EA (**command theft**). Fixed with a second token, `data/ea.token`, dropped into the inbox folders the expert can read, because MQL5 is sandboxed away from `data/engine.token`. **Closes the network channel only** — the loopback socket and the file inbox stay trusted. 4/20 → 20/20. |
| S-007 | `backend/src/updater.js:204-222` | **Critical** | DEMONSTRATED | **FIXED** `e41ba68` | Release signature verification was optional *and off by default*: with no `updates.public_key` configured — and none ships in `config/aurion.json` or the factory copy — `verifyManifest` returned `ok:true` and the install proceeded. A server answering the configured URL could serve an unsigned manifest and have its bytes written into the install tree. |
| S-008 | `backend/src/updater.js:604` (was `res.headers["x-file-path"]`) | High | DEMONSTRATED | **FIXED** `b1ff8a6` | The install **destination** was taken from an unsigned response header while the hash came from the signed manifest. A server could serve the genuine bytes of a signed entry and still choose where they landed — demonstrated by overwriting `scripts/start.ps1` with a file the manifest declared as `README-note.md`. Survived the S-007 fix. |
| S-009 | `backend/src/otp.js:121` + `backend/src/index.js:918,925` | High | DEMONSTRATED | **FIXED** `44b6fc3` | `otp.verify()` had no attempt counter and neither OTP route had a rate limit. Every wrong guess cost a **308 ms synchronous** bcrypt (cost 12), so ~3 unauthenticated requests/second occupied the desk's whole event loop. `otp.issue()` costs the same and also sends real mail/SMS to an address the caller names. |
| S-010 | `backend/src/deps.js:176` + `engine/requirements.txt` | Medium | CONFIRMED | **FIXED** `35f4930` | An update runs `pip install -r engine/requirements.txt`. `requirements.txt` is shippable, the pins are lower bounds (`>=`) with no hashes, and pip has no `--ignore-scripts`: a source distribution's `setup.py` executes as the trader. The npm call four lines below was closed with `--ignore-scripts` (F-274); the pip call had no equivalent. Closed with `--only-binary=:all:`, which the installer already used — **not** with exact pins, since that is the trade the platform matrix forbids and it stays recorded below. |
| S-011 | `backend/src/index.js:816,834` + `backend/src/auth.js:524` | **Critical** | DEMONSTRATED | **FIXED** `fc783d3` | Neither `/api/auth/login` nor `/api/auth/login/totp` was rate limited, and a wrong TOTP code did not consume the five-minute ticket. Measured against a running desk: **0/60** password attempts and **0/300** second-factor guesses refused, with the ticket still valid afterwards — a brute-forceable second factor. |
| S-012 | `store/keyserver/src/index.js:462` (`/api/auth/reset`) | **Critical** | DEMONSTRATED | **FIXED** `afc19ad` | `/api/auth/verify` capped OTP attempts at five; `/api/auth/reset` read the **same** row and neither checked nor incremented the counter, and takes no captcha. Measured against a running keyserver: **200/200** wrong reset codes processed, none refused, then the real code redeemed — password changed, identity marked verified, session token returned. Full account takeover. |
| S-013 | `store/keyserver/src/telegram-relay.js:239` + `engine/aurion/telegram/bot.py:850` | **Critical** | DEMONSTRATED | **FIXED** `7d4e3c6` | Pairing codes were matched with `text.includes(code)` — a substring, against **every** live code in the fleet. Codes are six digits, so one long run of digits sweeps many at once. Demonstrated: a chat never told the code captured a stranger's install after **111 messages** (~4 s at Telegram's rate), consuming the owner's code so their pairing silently failed. |
| S-014 | `README.md:54` + `engine/aurion/strategy/loader.py:116` | Medium | DEMONSTRATED | **FIXED (the claim)** `a0f634c` | The README advertised "a sandboxed loader". `validate_source` is an AST denylist and three one-line bypasses were demonstrated executing code on import. The product's own roadmap already said sandboxing was unbuilt (F-232/F-233/F-173). The false assurance is the risk: it invites a trader to run a strategy a stranger sent them. |
| S-015 | `scripts/set-endpoints.mjs` + `engine/aurion/telegram/relay.py:49` | High | CONFIRMED | **FIXED (the gap)** `f28c0a3` | The fleet ships **one** bot token to every customer (`stage.ps1` copies `config/telegram.token` into each package, deliberately). `telegram-relay.js` exists to make that safe and is finished and tested — but `telegram.relay_url` was set by **no** config, installer, launcher or provisioning script, so `tgrelay.enabled()` was always false in a shipped install and every desk polled the one bot directly. |
| S-016 | `engine/aurion/strategy/loader.py` (`load_path`, `build`, `forget`) + `engine/aurion/runtime/trader.py:5609` | Medium | DEMONSTRATED | **FIXED** `f8b33b3` | Three desk endpoints chose which file the importer opened, with no check of **where** it was. `POST /v1/strategy/toggle` joined the request's `name` onto the strategies folder — an absolute name is adopted whole by `Path` join and `../` walks out — and imported the result, which runs it. `POST /v1/strategy/apply` and the backtester pass the request's own `{"path": ...}` into `build()`, which honours it verbatim. `POST /v1/strategy/delete` joined the same `name` in `forget()` and **unlinked** it: arbitrary `.py` deletion. |
| S-017 | `scripts/relaunch-aurion.{cmd,sh}`, `scripts/restart-aurion.{cmd,sh}`, `scripts/update-installed-desk.ps1` | Low | DEMONSTRATED | **FIXED** `7362e9a` | Every one of these POSTs `/v1/persist` then `/v1/shutdown` "so a restart never loses what the trader applied", and none of them sent the engine token. The token is created on first boot whether or not anyone configures one, and only `/`, `/health` and `/v1/ea/ingest` are open — so both calls answered **401** and the scripts went straight on to killing the processes, on a machine that may be holding open positions. |
| S-018 | `installer/tools/fetch-vendor.ps1` + `scripts/provision.ps1` | Medium | CONFIRMED | **FIXED (the gap)** `dc071b5` | The Node zip is matched against nodejs.org's `SHASUMS256.txt` **and** a hash pinned in the source, and the build refuses to run unpinned without `-AllowUnpinnedNode`. The Python **.exe** must be Authenticode-signed by the Python Software Foundation. The embeddable Python **zip** — no signature, unpacked on the customer's machine, and it becomes the interpreter every line of the engine runs inside — was checked for being larger than 5 MB, and nothing else. |
| S-019 | `installer/window/Prerequisites.cs:1685,1691`, `installer/tools/stage.ps1:124`, `scripts/provision.ps1`, `start.ps1`, `start.sh`, `start-termux.sh`, `setup.sh`, `fix-npm.ps1` | Medium | CONFIRMED | **FIXED** `9e0493a` | `backend/src/deps.js` installs the desk's packages with `--ignore-scripts` and argues the case in a 20-line comment. The **other eight** installs of the same `backend/package.json` — including the MSI's first-run setup, which is the path every customer takes — did not pass it, so any of the 89 packages in the resolved tree could run a `preinstall`/`postinstall` script as the trader. |
| S-020 | `.github/ci-workflow.yml` | Medium | CONFIRMED | **FIXED** `f3715c1` | The CI pipeline declared **no** `permissions:` block, so every job took the repository's default `GITHUB_TOKEN` — read **and** write for a repository created before GitHub changed the default — while running the repository's own test code and three `npm install`s with dependency lifecycle scripts enabled. The sibling workflow `installer/ci/build-msi.yml` already declares `contents: read`. |
| S-021 | `scripts/capture-demo-fixtures.mjs` → `apps/web/demo/fixtures.js` | Medium | CONFIRMED (not leaked) | **FIXED** `4a9d4a1` | The GitHub Pages demo is a committed dump of **23 authenticated endpoints** taken from whatever desk the operator runs the tool against, written unexamined. The set includes `/api/users` (gmail, phone, timezone), `/api/access` (usernames + IPs), `/api/license` (the identity a licence was issued to) and `/api/host-logs`. The file in the repository today is clean — because it was captured on an empty dev desk, not because anything checked. |
| S-022 | `installer/shell/shared/Msi.cs:62` | Medium | DEMONSTRATED (mechanism) | **FIXED** `dc6ded5` | Both installers ran `msiexec.exe` as a **bare file name** with `UseShellExecute = false`. CreateProcess then searches the calling executable's directory and the current directory before System32 — for `AURION-Setup.exe` both are the folder the customer downloaded it into. An `msiexec.exe` planted beside the setup is run by the signed installer the user double-clicked. The only unqualified launch in the installer tree. |
| S-023 | `scripts/fix-numpy.ps1:251` | Medium | CONFIRMED | **FIXED** `f555cd9` | The repair script downloaded `get-pip.py` from `bootstrap.pypa.io` and executed it, unverified, as the second thing it tried — remote code run as the trader. It now prefers the `pip-*.whl` that `fetch-vendor.ps1` already bundles; the download survives as a last resort that announces itself, prints and logs the SHA-256 of what arrived, and accepts `-GetPipSha256`. Not pinned by default: the URL is a rolling file. |
| S-024 | `installer/window/AppWindow.cs:1799` `IsDesk()` | Medium (depth) | DEMONSTRATED (from the .NET source) | **FIXED** `291829c` | The containment test read `u.IsLoopback || scheme is data/blob/about`, and `Uri.IsLoopback` is **true for a local `file:` URI** — an empty host counts as loopback in the runtime. So `file:///C:/Windows/System32/calc.exe` was "the desk" and `NavigationStarting` did not cancel it. The disposal half (`OpenExternally`) had an allowlist; the containment half had none. |
| S-025 | `store/keyserver/src/index.js:733` `/api/keys/recover` | **High** | DEMONSTRATED | **FIXED** `20bc9f3` | The free-replacement cap was read from `row.replacements` and the incremented count written only onto the **new** row. `store.findIn` is `Array.find`, so replaying the original key matched the same original row for ever and its counter stayed 0. One paid order yielded **unlimited activatable licence keys**, every response reporting `replacements_left: 2`. Intermediate keys were left `unused`, so the lineage forked as well. |
| S-026 | `engine/aurion/api/localauth.py:133-147`, `server.py:116-124,1360-1369` | High | DEMONSTRATED | **FIXED** (this branch) | The engine’s shared local-control token was accepted from `?token=` on **every HTTP API route**. URLs are routinely retained in history, diagnostics, proxy logs and copied links; any recipient able to reach the engine could replay that bearer secret to place orders, reset data, or change configuration. The browser WebSocket stream cannot set headers, so query transport remains only as an explicit WebSocket exception. |

### Evidence

#### S-026 — engine-token HTTP transport

Harness: `tests/audit-engine-auth-transport.test.cjs`.

It executes `localauth.presented` without importing the engine runtime and
asserts that a query-only token is refused by default, a header token remains
accepted, and query transport succeeds only when the WebSocket caller names
`allow_query=True`. It also pins the two server call sites: HTTP passes only
headers, the WebSocket opts in, and EA ingest does not accidentally use a
query-presented engine token.

| Control | Result |
|---|---|
| `HEAD` before this branch’s change | **1 / 2** — default HTTP parser returns `url-secret` from `?token=` |
| this branch | **2 / 2** |

The EA credential’s separately documented `?ea_token=` fallback is unchanged;
MQL5 WebRequest needs it on some terminal versions. It is never treated as the
desk/engine token.

#### Billing callback safety control

`billing.handleCallback` existed but was not routed at `/api/billing/callback`,
so the checkout return URL could not complete a purchase. That is a product
failure, not a pre-existing reachable security finding, and therefore has no
S-ID. The route was restored only together with a one-winner state transition:
otherwise two concurrent `Status=OK` returns would both traverse its latent
issue flow.

Harness: `tests/audit-billing-callback.test.cjs` runs two overlapping callbacks
over a stateful payment store and a delayed provider-verification double. The
legacy handler reaches `/v1/license/issue` **twice**; the current handler
claims the row once, issues once, and reports the loser as `processing`. It
also runs the real `access_db.py` SQLite adapter and proves a conditional
update with no matching row reports `changes: 0` rather than a manufactured
success.

`/api/billing/callback` is deliberately public because it is where the gateway
returns the payer’s browser. It is placed before the session router, limited
per caller, returns only no-store HTML, and does not fulfil on a query value:
the pending authority, amount, and merchant verification still decide it.

#### EA direct-body control (defence in depth)

Harness: `tests/audit-engine-ingest-limits.test.cjs` extracts and executes the
streaming request reader. It accepts exactly four MiB-or-less chunks and stops
before appending a larger body; the route returns `413 payload_too_large`.
The prior source has no limiter and the unchanged harness fails to find one.
This is recorded as a control rather than a numbered finding: engine-token/EA
authentication happens before the body is read, so the confirmed security
finding in this pass is S-026.

Harness: `admin/update-server/test/audit-a1.test.cjs`. Run against a server
started with a fresh `DATA_DIR`. Each row above fails this harness on the
commit that introduced the registry, which is what makes the row a finding
rather than an opinion.

| Commit | Harness result |
|---|---|
| `ee81e85` (registry, no fixes) | **1 / 6** — S-001, S-002, S-003, S-003b, S-004 all fail |
| `698728f` (the fixes) | **6 / 6** |

The harness was not edited between those two runs. A fix is only recorded
as FIXED here when the same unchanged harness fails on the parent commit;
a green run on its own would prove nothing.

S-005 was recorded as CONFIRMED (read, not run). It has since been
demonstrated and fixed.

Harness: `backend/test/audit-a2-clientip.test.cjs`, driving the real exported
`auth.clientIp` over a real socket.

| Commit | Harness result |
|---|---|
| `e6cf360` (before the fix) | **1 / 5** |
| `ef552e6` (the fix) | **5 / 5** |

Measured on the login throttle, limit 5:

| leftmost `x-forwarded-for` | attempts throttled |
|---|---|
| rotating `203.0.113.N` | **0 / 40** before · 35 / 40 after |
| fixed `198.51.100.7` | 35 / 40 before · 40 / 40 after |

The forged value also reached `access_log.ip` and the session row, so a
caller chose the address its own activity was filed under.

**Behaviour change.** `AURION_TRUST_PROXY=1` alone no longer causes
`x-forwarded-for` to be honoured, and warns at boot. Trusting loopback is
not safe on the desk: real users reach it over loopback and so does any
local process, so a trusted-loopback rule would let any local caller forge
the chain and the bypass would survive its own fix. Operators with a real
proxy set `AURION_TRUSTED_PROXIES` to its address; S-005d proves that path
still recovers the true client (`198.51.100.42`) past two of our own hops.

S-001, measured on two arms of 100 requests each against `TRUST_PROXY=1`:

| leftmost `x-forwarded-for` | requests refused (429) |
|---|---|
| rotating `203.0.113.N` | **0 / 100** |
| fixed `198.51.100.7` | 40 / 100 |

The limiter works; it just keys on a value the attacker supplies. This is the
same bypass closed in `store/keyserver` as F-260 — the fix was never carried
across, and the comment here claims the bug was avoided.

S-002: a `multipart/form-data` upload of `payload.dll` is accepted and
recorded in the update's file list, though `.dll` is not in `allowed`.
Admin-token gated, which is why this is Medium and not High.

S-003: creating a release with version `<script>x</script>` (the API stores it
verbatim; only length is validated, at line 433) and publishing it serves
`<dd><script>x</script></dd>` to any anonymous visitor of `/`.
This did not reproduce on the first attempt, because S-004 meant the page was
displaying an older release; it reproduces once the payload release is the
only published one.

### Not findings (checked, sound)

Recorded so the same ground is not re-walked.

- `sanitizeFilePath` (228-247) — filters characters *before* stripping `..`, and loops to a fixed point.
- `canonicalJson` / `signManifest` (315-340) — sorted keys, `signature` excluded from its own input, unset key means unsigned rather than silently trusted.
- Body-parser split (95-100) — 256 kb globally, 5 mb only on `/api/updates/check`.
- `adminThrottle` (191) — applied before `safeEqual`, so the token is not an oracle for an unthrottled attacker.
- `DELETE /api/admin/updates/:id` (473) — refuses to delete a published release; correct, and deliberate.
- `store.js` (all 145 lines) — id and collection names sanitised, writes are tmp-then-rename at `0600`, dirs `0700`, read/write size caps, serialised through a promise queue.

---

## S-006 — severity raised to Critical after reading the handler

The original entry graded this on the size of the body. That was wrong, and
reading `mt5/bridge.py:3488` is what corrected it. The payload does not sit
in a buffer; it goes to `_on_ea_message`, which dispatches on `type`:

| type | what an unauthenticated poster gets |
|---|---|
| `tick` | a bid/ask for any symbol, fed to the live bridge |
| `candle` | a complete OHLC bar, including the close |
| `hello` | registers a chart agent and marks it online |
| `spec` / `bye` | alters and ends that agent |

Prices are what the strategies and the prop-risk engine read. Feeding them
is not noise — it is the input the trading decisions are made from.

Demonstrated against the real `MT5Bridge.ingest_http`, with only the message
sink stubbed so the messages could be counted:

```
engine accepted the post: {'ok': True, 'has_cmd': False}
messages that reached the engine: ['hello', 'tick', 'candle']
injected close price: [99999]
```

There is a second half. After processing, `ingest_http` calls
`_pop_http_cmd(chart_id)` and returns the result **to the poster**. Commands
are queued for a chart and handed to whoever posts for that chart id next,
which is the same shape as S-013: the identifier is the authorisation. An
unauthenticated caller that polls with a guessed `chart_id` drains commands
intended for the trader's real EA, and the EA never sees them.

Reachability is unchanged and confirmed in config, not assumed:
`config/aurion.json` has `backend.host = "0.0.0.0"` and
`engine.bind = "127.0.0.1"`, so the engine itself is loopback-only and the
desk is the bridge to the network.

**Still not patched, and deliberately.** The exemption exists because the
MetaTrader expert posts over `WebRequest` and cannot read `data/engine.token`
from the install, and because whether a remote EA is a supported topology at
all is an open product question (roadmap F-253 / F-257, "Remote EA deployment
model", which also notes `"bind": "0.0.0.0"` is written in three config files
so a code-only change settles nothing). Patching this blind would either
break every EA in the field or silently drop a topology somebody is using.
What changed here is the price of the decision, not the decision.

## S-006 — it is three channels, not one

Worth writing down before anyone designs the fix, because closing the HTTP
route alone would look like closing the hole and would not be. The same
unauthenticated pipeline is reachable three ways, and all three end in
`_on_ea_message`:

| channel | where it listens | default exposure |
|---|---|---|
| `POST /v1/ea/ingest` | desk, proxied to the engine | **network** — `backend.host` is `0.0.0.0` |
| TCP EA socket | `mt5.ea_listen_host`, port 18766 | loopback, and the comment says plainly it is unauthenticated |
| file inbox | `aurion_in*.jsonl` in the inbox folders | **any program running as that user** |

The file route is the one that is easy to miss. `_inbox_dirs()` sweeps
`DATA_DIR/ea-inbox` and then every MetaQuotes terminal's `MQL5\Files` and
`Common\Files`. `Common\Files` is MetaTrader's shared drop box: it is
shared between *all* terminals belonging to that user, and any code running
with the trader's rights can write it. A trader's machine typically has
other experts, scripts and indicators on it, often from strangers — that is
the normal state of an MT5 install. Any of them can drop a file and feed
`tick` and `candle` frames to the engine, with no network access at all.
`_accept_file` hands those frames to the same `ingest_http`, so the
demonstration recorded above applies unchanged.

The same folder carries traffic the other way. `_write_cmd_file` appends
AURION's outgoing commands to `aurion_cmd_<chart>.json` in **every** inbox
directory, `Common\Files` included, so the trader's pending commands are
readable by anything else on the machine that cares to look.

To be precise about what this is and is not: these folders live under the
user's own `APPDATA`, so this is not an exposure to other user accounts or
to the network. It is an exposure to other code running as the trader,
which is exactly the population an MT5 desktop is full of.

A fix that only adds a token to the HTTP route leaves the other two open.
A fix that only locks the folder breaks the documented fallback the engine
relies on when port 18766 is busy. That is part of why this is recorded
rather than patched.

## S-006 — FIXED in `68f89de`: a second token, and what it does not cover

The network channel now requires a credential. The engine mints
`data/ea.token` (`engine/aurion/api/eatoken.py`, `secrets.token_urlsafe`,
chmod 600) and `MT5Bridge.publish_ea_token()` drops a copy as
`aurion_token.txt` into every folder in `_inbox_dirs()` — the same folders the
bridge already writes command files into, and the only place the expert can
read from. `AurionBridge.mq5` reads it (local `Files`, then `FILE_COMMON`),
caches it, and sends `X-Aurion-EA-Token`; because the 5-argument `WebRequest`
overload sends no headers at all, that call path appends `?ea_token=` instead.
The engine accepts the EA token **or** `localauth`'s engine token, since the
desk proxies with the latter. The desk returns **401 before proxying**,
comparing with `crypto.timingSafeEqual`.

The option list below was written before the handler was understood and the
first item in it is **wrong**: the EA cannot read `data/engine.token`. MQL5
file access is sandboxed to the terminal's own `MQL5\Files` and
`Common\Files`, which is the real reason the path was exempted. Requiring the
engine token would have been a fix that cannot be installed. It is left here
because the correction is the useful part of the record.

**Scope — this closes one of the three channels.** The loopback TCP socket
(`18766`) and the file inbox remain trusted-because-the-account-is-trusted. A
secret cannot defend a channel it must be stored beside: anything able to read
`aurion_token.txt` can equally drop a file in the inbox or connect to the
socket. Calling S-006 closed outright would be the same error as fixing half a
trust boundary and reporting the boundary fixed.

**Upgrade path.** A fail-closed check on a live price feed can strand a
working install, so: `AURION_EA_AUTH=off|0|false|no` disables the check on
both sides for an expert compiled before this change; the desk **allows** when
no token file exists at all (an engine that has never booted, where the engine
re-checks anyway); and the 401 body names the file to reinstall rather than
failing mutely.

**Evidence.** `backend/test/audit-ea-ingest-token.test.cjs`, unedited across
both arms: **4/20 on the pre-fix control, 20/20 after.** The four control
passes are the honest-path checks (a correctly tokened post, and the
query-string form, must still reach the engine), which pass on both arms by
design — they are there so a future change cannot satisfy the cap by breaking
the feed. The live half boots the real desk against a deliberately dead engine
port, so `503 engine_offline` means *accepted and forwarded* and `401` means
*refused before the proxy*: on the control an anonymous post is forwarded, on
the fix it is refused. Against the engine directly (`TestClient`): no token
and a wrong token are refused; the EA token, the query form and the engine
token are accepted.

### The original reasoning, kept for the record

The exemption is deliberate: the MetaTrader bridge posts here and has
nowhere obvious to keep a credential, which is presumably why the path was
added to `OPEN_PATHS` with a comment warning against prefix rules. So this
is not an oversight to patch quietly — the question is what the EA should
present, and that is the owner's call about the product, not mine.

What makes it worth a High: the exposure is not loopback. `backend/src/index.js:1909`
defaults the desk to `0.0.0.0` so a trader can reach it from a phone, and the
same bind makes this unauthenticated route reachable from every host on the
network. `localauth.py` argues correctly that loopback binding is no defence;
the EA path then skips the token entirely.

Severity is CONFIRMED by reading, not DEMONSTRATED: showing the effect means
running the desk and the engine together with a live bridge, which this pass
has not done. It must not be described as proven until that exists.

Options, for the owner to choose between: a shared token written to the same
`data/engine.token` the EA can already read on that machine; binding the EA
route to loopback only while the rest of the desk stays on `0.0.0.0`; or
accepting the risk explicitly and writing that down here.

---

## S-007 — the signature that was never required

`updater.js` carries a careful ed25519 scheme and a long comment explaining
why the hash must come from the signed manifest rather than the download's
own headers. All of that was correct and none of it was in force: no public
key ships, and a missing key was treated as permission to continue.

Demonstrated end to end against a local HTTPS update server holding a
certificate the desk accepts — a server takeover, which is the exact threat
the comment names, not a network attacker:

| Step | Result before the fix |
|---|---|
| manifest served with no `signature` field | accepted, `signature_verified: false` |
| `applyUpdate("evil-1", url)` | `ok: true`, `applied: ["backend/src/pwned.js"]` |
| file on disk afterwards | `// attacker-controlled code` |

The per-file SHA-256 check did not help: the hash came from the same
unsigned manifest, so the party choosing the bytes also chose the number
they were checked against.

Harness: `backend/test/audit-a2-update-signature.test.cjs`.

| Commit | Harness result |
|---|---|
| `4337647` (before the fix) | **3 / 5** — the two that fail are the ones where attacker code lands on disk |
| `e41ba68` (the fix) | **5 / 5** |

The fix fails closed: no key means no install. Two checks in the harness
exist to stop that being a cure worse than the disease — S-007c proves a
correctly signed manifest is still accepted and applied, and S-007e proves
`AURION_UPDATE_ALLOW_UNSIGNED=1` still lets an operator who wants unsigned
updates have them. **Deployments with no key configured will stop
installing updates until they set `updates.public_key` or that variable.**
That is the intended consequence; it is listed here so it is not a surprise.

---

## S-008 — signing the manifest, then letting the server pick the path

S-007 made the signature mandatory. This is what was still wrong underneath
it, and it is the more interesting of the two.

`downloadUpdateFile` already took the **hash** from the signed manifest, with
a comment explaining exactly why trusting `x-file-hash` had been a mistake:
the party choosing the content must not also choose the number it is checked
against. The **path** was left on the old footing — `res.headers["x-file-path"]`
— so the same party still chose where the bytes were written.

Demonstrated with a manifest correctly signed by the release key:

| | |
|---|---|
| manifest (signed) declares | `README-note.md` |
| response header says | `scripts/start.ps1` |
| `applied` | `["scripts/start.ps1"]` |
| launcher afterwards | `# harmless note, but it is now your launcher` |

Signature valid, hash valid, launcher overwritten. The `path.relative`
containment check (F-247) held — nothing was written outside the tree — but
the whole product lives inside that tree, so containment is not the
protection here.

Harness: `backend/test/audit-a2-update-path.test.cjs`.

| Commit | Harness result |
|---|---|
| `e41ba68` (before the fix) | **1 / 4** |
| `b1ff8a6` (the fix) | **4 / 4** |

S-008c and S-008d exist so the fix cannot pass by simply refusing
everything: an honest server must still install, and the install must not
depend on the header being sent at all.

### A note on the GitHub channel

`checkGithub()` has no signature step and never had one — `verifyManifest`
is only reached on the server channel, so S-007's fix does not cover it.
That is defensible: the bytes come from the repository over TLS and each
file is hashed against the SHA the tree listed, so GitHub is the trust
anchor instead of a release key. It is written down here because the two
channels now have genuinely different trust models, and the default is the
unsigned one. Deciding whether that is acceptable is an owner's call, not
an auditor's.

---

## S-009 — an unauthenticated caller could buy the desk's event loop

Two gaps that only matter together. `otp.verify()` counted nothing, so a
six-digit code (900 000 values) tolerated unlimited guesses for its ten
minute life; and `/api/auth/otp/verify` and `/api/auth/otp/request` were the
only auth-adjacent routes in `index.js` with no `rateLimited()` call.

What makes it High is not the guessing — it is the cost. Measured on this
machine, one wrong guess costs **308 ms of synchronous bcrypt** at cost 12.
Node runs one event loop, so roughly **three requests a second** from an
unauthenticated caller is enough to stop the desk answering anything at all.
`otp.issue()` hashes at the same cost, so the request route is the same
amplifier, and it additionally sends real mail or SMS to an address the
caller supplies.

Measured contrast, 40 wrong guesses against one issued code:

| | guesses reaching bcrypt | wall time |
|---|---|---|
| before | **40 / 40** | 12 029 ms |
| after | 5 / 40 | 1 555 ms |

What was checked before grading it: a guessed code on the bare verify route
does **not** take over an account. The state change lives on an
authenticated route, and signup codes sit under a different purpose key, so
the bare route only burns a pending code. The finding is denial of service
plus a guessing oracle, not account takeover, and is recorded as such.

The attempt counter is incremented *before* the comparison. Counting
afterwards would still pay for the bcrypt the attacker was buying.

Harness: `backend/test/audit-a2-otp.test.cjs`.

| Commit | Harness result |
|---|---|
| `b1ff8a6` (before the fix) | **2 / 5** |
| `44b6fc3` (the fix) | **5 / 5** |

S-009c and S-009d exist so the cap cannot pass by breaking the feature: a
correct code still verifies, and a user who mistypes twice can still use
the real one afterwards.

---

## S-010 — the Python half of the dependency problem

`deps.js` is careful about npm: `--ignore-scripts`, with a comment
explaining that an update deciding what gets fetched must not also be able
to run a lifecycle script as the trader. The pip call a few lines above has
no equivalent, and pip has no such flag — installing a source distribution
runs its `setup.py` by design.

Three facts together:

| | |
|---|---|
| `engine/requirements.txt` shippable? | **yes** — `isShippable()` returns true |
| version pins | lower bounds only (`fastapi>=0.116.1`, …) |
| hashes | none |

So each install resolves to whatever the index serves at that moment. The
exposure is no longer "anyone who can answer the update URL" — S-007 and
S-008 closed that — it is an upstream package being compromised, or a new
name being resolved from somewhere unexpected.

**FIXED in `35f4930` with `--only-binary=:all:`, and the pinning trade is
still refused.** This was left open on the grounds that hardening collides
with the x86 / aarch64 split around NumPy 1.26.4 and the x86-64-v2 wheel
baseline, where a wrong pin crashes an old x86 chip with an illegal
instruction. That objection was correct about **exact pins and
`--require-hashes`**, and it was wrong to let it block the third option:
`--only-binary` changes which *artefact* is acceptable, never which version
is chosen.

Verified rather than argued. `pip install --dry-run -r engine/requirements.txt`
with and without the flag resolves to a byte-identical install set on this
machine, `numpy-1.26.4` included — the marker split survives untouched:

```
Would install et_xmlfile-2.0.0 numpy-1.26.4 openpyxl-3.1.5 pandas-2.2.3
  python-multipart-0.0.37 pytz-2026.6 scikit-learn-1.5.2 scipy-1.14.1
  websockets-17.4
```

Nor was it a new trade for the product. `installer/window/Prerequisites.cs`
already passed `--only-binary=:all:` on both of its network-facing attempts,
and `fetch-vendor.ps1` collects the bundle with `pip download
--only-binary=:all:`. The update path was the one pip caller that never got
it — the asymmetry was the finding. The installer's *offline* attempt
(`--no-index --find-links vendor\wheels`) is brought into line in the same
commit: that folder should hold only wheels, but it lives inside the install
directory, and an sdist appearing there would have run its `setup.py` during
a repair.

**Demonstrated, not assumed.** A local sdist whose `setup.py` writes a marker
file: installed the way the update path installs today, pip ran `setup.py`
and the marker appeared; with the flag, `No matching distribution found` and
`setup.py` never executed.

**The cost, and why the hatch is shaped the way it is.** A platform with no
wheel now fails loudly instead of quietly compiling — intended on a
customer's machine, which has no compiler anyway. `AURION_PIP_ALLOW_SDIST=1`
exists for someone who knowingly runs on such a platform. It is an explicit
opt-in, reported in the update result, and deliberately **not** an automatic
retry on failure: a fallback that fires whenever the wheel install fails is
no boundary, because withdrawing the wheels is within reach of whoever
compromised the package.

**Reopened and finished in `f555cd9`.** Closing this on `deps.js` alone was
the repository's own recurring defect — the hardened caller is usually the
rare one. Searching for the *operation* instead of the file found five more
installs of the engine's requirements with no flag, all on a customer's or a
build machine:

| Where | Why it matters |
|---|---|
| `scripts/start.ps1` | the launcher. Its **numpy line already had the flag** and the requirements line directly below it did not — asymmetry inside one file. MetaTrader5 on the next line too. |
| `scripts/fix-numpy.ps1` | the worst of them: it accepts `-IndexUrl` / `AURION_PIP_INDEX_URL`, so the index is not necessarily PyPI. |
| `scripts/provision.ps1` | both branches. |
| `installer/tools/prepare-runtime.ps1` | both offline calls — a build machine should fail closed. |

The harness now enumerates call sites by searching every
`.ps1/.cs/.js/.sh/.cmd` for the operation rather than reading a hard-coded
file list; the list is exactly what let these hide. It needed a
false-positive pass of its own first — the pattern matched an
`Invoke-Python -What` label, an `Assert-Ok` message, an `echo`, and a regex
literal inside a test, none of which are calls.

**Deliberate exception, recorded not overlooked:** `scripts/start.sh`,
`setup.sh` and `start-termux.sh` still permit source archives. Termux on
Android, musl and 32-bit ARM have no wheels for this stack, so the flag
would turn a slow install into an impossible one on the machines those
scripts exist for, and they are not the shipped installer path.

**A test pinned the argv and had to be widened.**
`tests/installer-prereqs.test.js` asserted the exact
`"-m", "pip", "install", "-r", $Requirements` string and failed on the
change. A test that pins an argument list forbids adding a security flag to
it; both assertions now match the operation with a gap, and assert the flag
separately. 263/264 again, the one failure being the port-8080 message that
fails identically on the control.

Evidence after the sweep: **13/15 on the control, 15/15 after** — the control
names all six sites.

**Still open for the owner, and not closed by this:** exact pins plus
`--require-hashes` per platform. `--only-binary` stops `setup.py` running; it
does not stop a *compromised wheel* of a version the range already allows.
Hashes are the answer to that, and they are the thing the platform matrix
makes expensive. Recorded as an accepted risk, not as solved.

Evidence: `backend/test/audit-pip-only-binary.test.cjs`, unedited across both
arms — **5/12 on the control, 12/12 after.** The live half drives the real
`deps.ensure(["engine/requirements.txt"])` with `AURION_PY` pointed at a
recorder that logs its argv, so what is asserted is the command line the
module builds, not a flag found by grepping a source file. One check asserts
the NumPy marker split is still present, so a later "just pin everything"
cannot satisfy this file by breaking the hardware the split protects.

### Checked and sound in this pass

- `deps.js` npm install — `--ignore-scripts` present and still correct. Its comment cited F-246 and the `x-file-hash` header as live problems; both are now fixed, so the comment was rewritten to say what the flag actually still defends against. A stale comment that overstates a fix is how the next person skips a check.
- `db.js` — SQL and params go to Python over **stdin** as JSON, never argv, so nothing leaks into the process list; no shell anywhere; `spawnSync` with an argument array.
- `engine-supervisor.js` — spawns with an argument array and no shell, and binds the engine to `127.0.0.1` explicitly rather than inheriting a wildcard.

---

## Recon — the WebView2 message dispatch (closed, no finding)

`AppWindow.cs:1598` `WebMessageReceived` dispatches on **substrings of the raw
JSON**, and its own comments show the author knew that was sharp: two of them
explain that `"shutdown"` is a substring of `"ask-shutdown-shown"`, so the
acknowledgements have to be tested first or they would quit the application.

The question this pass asked is the one those comments do not: the `news`
message carries `body`, which embeds an economic release title, and those
titles come off a **remote third-party feed** — `news_feed.py:37`,
`https://nfs.faireconomy.media/ff_calendar_thisweek.json` — by way of
`/api/news`, `calendar.js:994`. A headline containing the quoted word
`"shutdown"` is not hypothetical; a US government shutdown produces exactly
that. If it matched, feed text would terminate the desk.

It does not. `JSON.stringify` escapes the inner quotes, so the posted string
contains `\"shutdown\"` — backslash, quote, `shutdown`, backslash, quote —
and the C# test `raw.Contains("\"shutdown\"")` needs a quote *immediately*
after the final `n`, which is a backslash. Checked against the real strings,
in dispatch order: the headline above matches only `"news"`, which is the
correct branch.

Not a finding, but the reason is worth writing down, because it is nowhere in
the file: what holds this up is **not** the ordering the comments describe —
it is that every poster serialises with `JSON.stringify`. All three
(`app.js:3125`, `app.js:3546`, `app.js:3846`, `calendar.js:994`) do. A future
caller that hand-builds a message string, or posts one field unescaped, would
hand remote headline text a route to `Close()`. The ordering comments would
still read as if the problem were handled.

---
## S-022 — the installer's one unqualified launch

`Msi.cs` builds a `ProcessStartInfo` with `FileName = "msiexec.exe"` and
`UseShellExecute = false`. .NET hands that to CreateProcess as a command line
with **no application name**, and CreateProcess then searches, in order: the
directory of the calling executable, **the current directory**, the system
directory, the Windows directory, then `PATH`.

The first two are the interesting ones. `AURION-Setup.exe` is a standalone
wizard a customer downloads and runs — so both its own directory and its
working directory are typically `Downloads`. Anything that can drop a file
called `msiexec.exe` there gets that file executed by the signed installer
the user deliberately double-clicked. The usual deliveries are a zip
containing setup and the plant side by side, or simply a second download into
a folder that already holds one. The user does nothing unusual; the trust
they extend is to AURION's installer, and it is AURION's installer that
spends it.

It is the **only** unqualified launch in the installer tree. Every other
`ProcessStartInfo` — `uninstall/Program.cs`, `AppWindow.cs` ×2,
`Prerequisites.cs` — builds its `FileName` with `Path.Combine`.

**Fix.** `GetFolderPath(SpecialFolder.System)`, which is not user-writable,
then `%SystemRoot%\System32` as a second absolute attempt, `File.Exists` on
each so an absolute path that is not there does not turn into a failed
install. The bare name survives only as the last fallback, after both, since
a machine where those calls return nothing should still install rather than
crash. `WorkingDirectory` is set to the system directory too, so nothing
msiexec itself starts inherits the download folder.

**Evidence.** There is no dotnet and no Windows in this sandbox, so the C#
cannot be run. Two things stand in for it, and neither is a grep for the fix:

1. the search-order claim is demonstrated for real, in the one language
   available — a child launched by bare name with a planted copy earlier in
   the search runs the plant; the same child launched by absolute path runs
   the real one with the plant still sitting there. The mechanism is the
   finding, and the OS it is shown on is not;
2. the C# side **enumerates** every `ProcessStartInfo` in the installer tree
   and requires that none launches by bare name, rather than checking the one
   call this commit changed. A hard-coded file list is how the next
   unqualified launch gets in.

`tests/audit-msiexec-path.test.cjs` (`npm run test:msiexec`): **9/14 on the
control, 14/14 after.**

**The enumeration needed a false-positive pass before it was worth
anything.** Its first version read the nearest `var <name> =` and flagged
`Prerequisites.cs` twice over
`known.Length > 0 ? known : FindNode(installDir)`. That is not the
declaration — `exe` there is a *parameter* of `RunAsync`, and the regex had
matched an unrelated line. Both routes are absolute in fact, which the test
now asserts directly: `FindNode` returns `Path.Combine` results or the empty
string, never a bare name. Loosening the pattern until it went green would
have thrown the check away.

---
## S-024 — half a boundary, again: `IsDesk` vs `OpenExternally`

`AppWindow.cs` holds two halves of one boundary:

| | |
|---|---|
| `IsDesk(uri)` | containment — may this stay in the WebView? |
| `OpenExternally(uri)` | disposal — hand it to `ShellExecute` |

The disposal half has an allowlist (`http`, `https`, `mailto`) and a comment
explaining that without it `file:///C:/.../x.exe` and every registered
protocol handler were *launched* rather than browsed to. The containment
half had no allowlist at all:

```csharp
u.IsLoopback || u.Scheme is "data" or "blob" or "about"
```

**`Uri.IsLoopback` does not mean what it reads like.** Taken from the
runtime source rather than assumed — `System.Private.Uri/src/System/Uri.cs`,
`CreateHostStringHelper`, `case Flags.BasicHostType`: a `file:` URI with a
drive letter is `BasicHostType | DosPath`, so `host = string.Empty`, and the
next branch is, verbatim, `// A empty host would count for a loopback` →
`loopback = true` → `Flags.LoopbackHost` → `IsLoopback`.

So `file:///C:/Windows/System32/calc.exe` satisfied `IsDesk`, and
`NavigationStarting` therefore did **not** cancel it. The whole `file:`
scheme was inside the containment boundary while the disposal half was busy
refusing it. Remote UNC (`file://host/share`) was never loopback and already
fell through to `OpenExternally`, which refuses it.

Reaching this still needs a page-level injection, so it is depth rather than
an open hole — but it is the line that decides what such an injection is
worth: a local file rendered in the desk's own window instead of a cancelled
navigation. The same shape as the bug `OpenExternally`'s own comment
describes, one function above it.

**Fix.** Loopback is required **and** the scheme named, so an empty host
cannot stand in for `127.0.0.1`.

### F-270 and F-275 were already fixed — the roadmap rows are stale

This finding came out of going back for the two items left in
`docs/arena-remediation-roadmap.md` that were **not** owner decisions.
Neither is open:

- **F-270** — `OpenExternally` already carries the scheme allowlist.
- **F-275** — `installer/ci/build-msi.yml` already passes the dispatch input
  through `env: INPUT_VERSION` and reads `$env:INPUT_VERSION`, so nothing is
  substituted into the script as text.

Both are now pinned by the test so they cannot quietly regress, the workflow
one by **parsing** each workflow job by job and asserting no `${{ }}`
expression reaches a `run:` block — in either file, not just the one F-275
named.

**Evidence.** `tests/audit-desk-containment.test.cjs`
(`npm run test:deskcontain`): **10/12 on the control, 12/12 after.** There is
no .NET in this sandbox, so the predicate is re-implemented from the C# and
exercised against both the old and the new shape. That is weaker than
running the real thing and is labelled as such in the file; the .NET
behaviour it rests on is quoted from the runtime rather than guessed. The
model needed fixing before it could be trusted — the first version kept the
port on the host, so `http://127.0.0.1:8080/` looked non-loopback. The model
was wrong and the assertion was right.

---
## S-025 — one purchase, unlimited licence keys

`/api/keys/recover` gives a customer a free replacement key when they lose
one, capped at `MAX_REPLACEMENTS` (3, and the product page sells it as
"بازیابی رایگان تا ۳ بار"). The cap did not exist.

```js
const row = store.findIn("keys", k => k.user_id === req.user.id && (k.key === raw || ...));
if ((row.replacements || 0) >= MAX_REPLACEMENTS) return ...replacement_limit
row.status = "replaced";
const fresh = store.push("keys", { ..., replacements: (row.replacements || 0) + 1, ... });
```

The incremented count goes onto the **new** row. The original's
`replacements` is never written. And `store.findIn` is `Array.find`, so
replaying the original key matches that same original row every time —
`status` is set to `"replaced"` again, and the counter it is checked against
is still 0.

**Demonstrated against a running key server** as an ordinary verified
customer holding one paid order (seeded with `/api/admin/grant`):

```
 attempt 1: MINTED AXIA-M1-FAA9-...  replacements_left=2
 attempt 2: MINTED AXIA-M1-0102-...  replacements_left=2
 attempt 3: MINTED AXIA-M1-0381-...  replacements_left=2
 attempt 4: MINTED AXIA-M1-CE45-...  replacements_left=2
 attempt 5: MINTED AXIA-M1-BA40-...  replacements_left=2
 attempt 6: MINTED AXIA-M1-C34A-...  replacements_left=2
 ==> 6 fresh licence keys from ONE purchase   (cap says 3)
```

`/api/desk/status` reports each of them `unused` — fully activatable. The
only brake is the endpoint's own 6-per-hour throttle, which bounds the rate
and not the total.

The control arm of the test turned up a second half of the same bug: because
only the row the caller *typed* was marked replaced, every intermediate key
stayed `unused` too. The lineage forked rather than advancing.

**Fix.** The cap is counted over the order's whole key lineage —
`filterIn("keys", k => k.order_id === row.order_id && k.user_id === row.user_id)`
— so it is derived from the rows that exist instead of a stored tally that
can drift from them. The row retired is whichever key of that order is still
live, not the one the caller quoted: someone who lost the newest key only
has an older one to hand, so refusing those would lock out the very case the
endpoint exists for, while acting on the old row is what let the lineage
fork. A `revoked` key is now refused outright rather than laundered into a
fresh one.

**Evidence.** `store/keyserver/test/audit-key-recovery-cap.test.cjs`:
**7/11 on the control, 11/11 after.** It keeps honest-path checks — recovery
must still work, and the newest key must still be live for the desk — so a
cap cannot pass by breaking the feature.

Two harness traps are recorded in the file because both bit while writing
it: the endpoint is throttled to 6/hour per address, so a loop longer than
`MAX + 2` measures the throttle instead of the cap; and that limiter is in
memory, so each arm needs a freshly started server on a clean `DATA_DIR`.
The suite now exits with a *harness error* rather than a finding when the
throttle fires, because a throttled run proves nothing either way.

### Checked and sound in the same pass

- Ticket ownership — `/api/support/ticket`, `/api/support/reply` and
  `/api/support/tickets` all scope by `x.user_id === req.user.id`; no IDOR.
- `notify.js` — OTPs are bcrypt-hashed before storage and the dev fallback
  is behind `DEV_OTP_FALLBACK`; `mask()` is applied on every identity echoed
  back.
- `/api/desk/status` is unauthenticated but answers only about a key the
  caller already holds, and leaks no identity.
- `normalizeIdentity` — gmail/googlemail and Iranian mobile only, normalised
  before lookup, so two spellings cannot become two accounts.

---
## S-011 — the second factor could be guessed

The TOTP implementation itself is fine: AES-256-GCM around the stored
secret, a timing-safe comparison, a one-step window. What was missing sat
around it.

`/api/auth/login` and `/api/auth/login/totp` were the last two
auth-adjacent routes in `index.js` with no `rateLimited()` call, and
`peekTotpTicket` only deleted the ticket on **success**. So a caller who
got past the password step held a five-minute window in which wrong codes
cost nothing.

Measured against a desk actually running, not read off the source:

| | before | after |
|---|---|---|
| password attempts refused | **0 / 60** | 42 / 60 |
| second-factor guesses refused | **0 / 300** | 30 / 60 |
| ticket still valid after the run | **yes** | no |

Three valid codes in a million per guess is a fine margin against a handful
of attempts and no margin at all against unlimited ones inside five
minutes. Password login was also running bcrypt per attempt, so the same
route was the S-009 event-loop problem a second time.

Both halves were needed. A limiter alone still allows a slow grind across
fresh tickets; an attempt counter alone leaves the route itself free.

Harness: `backend/test/audit-a2-login-throttle.test.cjs` — it needs a
running desk and a seeded user, and the desk must be **restarted between
runs** because the buckets live in memory.

| Commit | Harness result |
|---|---|
| `691e88e` (before the fix) | **2 / 5** |
| `fc783d3` (the fix) | **5 / 5** |

A note on the method: the first run of the fixed arm came back 2/5 and the
cause was the isolate still holding the old `auth.js` — the fix had never
been copied in. The arm was checked before it was believed, which is the
only reason that run was recorded as the control it actually was rather
than as a failed fix.

### Also checked in this pass, and sound

- `excel.js` — every cell is written as `inlineStr`, never `<f>`, so a value beginning with `=` stays a literal string rather than becoming a formula; XML entities escaped.
- `/api/exports/:name` — `path.basename`, an `^[A-Za-z0-9._-]+\.xlsx$` allowlist, a containment check and `auth.middleware`.
- `billing.js` — the gateway callback re-verifies server-to-server with the amount taken from the stored row, and is idempotent once `status === "paid"`, so a forged callback cannot grant a licence.
- `totp.js` — GCM-wrapped secret, `timingSafeEqual`, ±1 step. One known limitation left as-is: a code can be replayed inside its own 30-second step, which the attempt cap and the limiter now bound.

---

## S-012 — the password-reset code had no attempt limit

Two routes consume the same OTP row. `/api/auth/verify` counted attempts
and locked at five. `/api/auth/reset` did neither, and unlike `forgot` and
`login` it asks for no captcha. So the cheaper door was guarded and the
expensive one was not: reset sets a new password, flips `verified` to
true, and hands back a session token.

Measured against a keyserver actually running, with a different source
address every few guesses, which is the shape a real attempt has:

| | before | after |
|---|---|---|
| wrong reset codes processed (of 200) | **200** | 5 |
| the real code still redeemable afterwards | **yes** | no |
| honest user: one typo then the right code | works | works |

The per-IP bucket (`guardRate`, 10 per 10 minutes) was the only thing in
the way, and it is not a substitute. It makes one source slow and does
nothing about many, which is what credential-stuffing already looks like.
A six-digit code has to be guarded on the code itself.

The fix is one `checkOtp()` helper that both routes call, rather than the
same cap written twice. The two had already drifted once; written twice,
they drift again. It counts the attempt **before** the bcrypt compare and
persists it, so a flood cannot buy free guesses between the read and the
write — the same ordering S-009 needed on the desk.

Harness: `store/keyserver/test/audit-a2-otp-reset.test.cjs` — needs a
running keyserver with `DEV_OTP_FALLBACK=1` and a **throwaway** `DATA_DIR`
(users and OTP rows persist; a reused store sends the run down the
`identity_taken` path instead of the one under test).

| Commit | Harness result |
|---|---|
| `691e88e` (before the fix) | **4 / 6** |
| `afc19ad` (the fix) | **6 / 6** |

Two notes on method, both the same mistake caught twice. The first "fixed"
run came back 4/6 and the cause was not the fix: the new server had died
with `EADDRINUSE` and a **stale control process** was still answering on
the port, so the fixed arm was measuring the old code. `ss -lptn` and a
pid check sorted it. It is the second time in two passes that a stale
listener has impersonated an arm — the arm gets verified before the number
is believed, every time.

The suites `test:installs` (7/32) and `test:ratelimit` (4/5) were run on
**both** arms and scored identically, so neither is a regression from this
change; they depend on fixtures this environment does not supply. They are
started by hand against a server, not self-starting, which is why a plain
`npm run` of them reports a connection error rather than a failure.

### Also checked in this keyserver pass, and sound

- `ed25519.js` — RFC 8032 port, parity-tested against the Python engine; `verify` rejects `S >= l` (no signature malleability) and validates that the point is on the curve.
- `keys.js` — owner keys carry a full Ed25519 signature verified against a public key; customer tags are compared with `timingSafeEqual` after a length check. The private seed is never in the repo.
- `/api/pay/callback` — re-verifies with the gateway using the **stored** order amount, requires the `authority` to match the order, and is idempotent once paid; a forged callback mints nothing.
- `/api/cart/checkout` and `/api/orders` — prices come from the product table, never from the request body; quantity is clamped to 1..10.
- `/api/desk/activate` and `/api/desk/heartbeat` — machine and install binding, with the mismatch check deliberately ordered before the adopt so a rejected caller cannot capture the binding.
- `adminRequired` — constant-time token compare behind a per-IP lockout; `clientIp` honours `x-forwarded-for` only from a configured trusted proxy and takes the rightmost untrusted hop.

---

## S-013 — a Telegram pairing code could be swept, not guessed

`route()` asked, for every live pairing code, whether the incoming message
text *contained* it. The code is six digits (`secrets.randbelow(1_000_000)`),
and a substring test over a long run of digits checks a code per position.
A de Bruijn sequence over all 10^6 six-digit strings is a million digits —
about 245 Telegram messages of 4096 characters, which is a few seconds at
the rate Telegram accepts.

Driven directly against the relay:

| | before | after |
|---|---|---|
| messages to capture a stranger's install | **111** | never (all 245 sent) |
| victim's code afterwards | **consumed** | intact |
| attacker's chat bound to the victim | **yes** | no |
| honest `/start 123456`, and a bare code | pairs | pairs |

The consequence is not just eavesdropping. Once the chat is bound, the
relay hands that desk's updates to the attacker and accepts the attacker's
commands as the owner's — the chat binding *is* the authorisation. The
owner's own code was spent in the process, so their pairing fails with no
explanation while the attacker's succeeds.

The fix splits the text into runs of digits and requires a run to **equal**
a code, then looks that run up directly instead of scanning every live code
in the fleet. `/start 123456` is unaffected; a 4096-digit blob is one run
of 4096 digits and equals no six-digit code. A message carrying a fistful
of distinct numbers gets four tries, not one per number.

The desk has the same shape at `bot.py:850` (`self._pair_code not in blob`)
and is fixed the same way. Its blast radius is smaller — only that desk's
own code is in reach — but it polls Telegram directly whenever no relay is
configured, so the arithmetic is identical.

Harness: `store/keyserver/test/audit-a2-pair-code.test.cjs`. No server
needed; it drives the `Relay` class with a stub fetch.

| Commit | Harness result |
|---|---|
| `691e88e` (before the fix) | **3 / 6** |
| `7d4e3c6` (the fix) | **6 / 6** |

The three checks that pass on both arms are the honest ones — `/start`
pairing, a bare code, and the desk messaging its own chat. They are there
so the attack cannot be "fixed" by breaking pairing.

Regression: keyserver `npm test` 36/36 and 6/6; `engine/tests/test_fixes.py`
and `test_telegram_isolation.py` run on **both** trees with an identical
17-failure set (this sandbox has no MetaTrader5), and the pairing test in
`test_fixes.py` passes on both.

### Also checked in the relay, and sound

- `/api/tg/call` — `sendMessage` and friends are refused unless the target chat is bound to the calling install; the method list is an allowlist; `getUpdates` is served from the install's own queue, never from Telegram directly.
- `register` / `authorize` — secret is stored as a SHA-256 hash, compared with `timingSafeEqual` behind a length check, 32-character minimum, first claim wins.
- `setPairCode` — refuses a code already live for another install, and refuses **before** retiring the caller's existing code, so a rejected request leaves the trader's working code alone.
- `pollOnce` — advances the offset for every update including unrouted ones, which is correct for the single-poller design, and the loop has a 250 ms floor so a misbehaving upstream cannot spin the event loop.

---

## Pass A2 — `apps/web/js/` (52 511 lines): no finding

Reviewed for XSS and token handling. Nothing was found that warrants an
S-number, which is worth stating plainly rather than leaving a silence.

Method, so the limits are visible: a script walked every backtick template
in every non-test file, kept the ones containing an HTML tag, and listed
each `${...}` interpolation not wrapped in `esc()` / `icon()` / `svg()` /
`fmt*()` / `I18N.t()`. That produced 172 candidates; filtering to
expressions naming data that arrives over the network (`symbol`,
`strategy`, `message`, `name`, `detail`, `comment`, `user`, …) left about
40, and each was read. All were internal identifiers, numbers, i18n keys,
or already-escaped HTML fragments being composed.

The boundaries most likely to carry hostile text were checked by hand and
all escape: engine log lines (`renderLogs`, `renderRobotLogs`), strategy
names (which a customer supplies as a filename), admin user and audit
tables, the confirm/modal body, and backtest result fields.

Not XSS but checked while here: `location.href = r.data.url` on the
billing redirect. The URL is built server-side in `billing.js:144` as
`https://${startHost}/pg/StartPay/${authority}`, so the scheme is fixed and
a `javascript:` target cannot be returned. No URL-derived value reaches
HTML; `location.search` is read only for a `paid=ok|fail` comparison.

Token handling was already corrected in an earlier pass and remains so:
`sessionStorage`, never `localStorage`, never in a query string, with a
one-time migration that clears the legacy key.

### Hardening applied (not a vulnerability)

Four copies of `esc()` exist — `app.js`, `chart-tools.js`, `datetime.js`,
`pnl-charts.js` — and only `pnl-charts.js` escaped the apostrophe. No
template in the app uses single-quoted attributes, so nothing was
exploitable; the three weaker copies now escape `'` as well. The reason to
touch it at all is S-012: when the same guard is written four times, the
copies drift, and the next person to write `attr='${esc(x)}'` should not
have to know which copy is in scope. `app.js`'s copy also rendered
`null` as the text "null"; it now renders empty, matching its siblings.

All 13 `apps/web/js/*.test.cjs` suites pass.

---

## S-014 — the loader was advertised as a sandbox and is not one

Two statements in this repository could not both be true. `README.md:54`
sold "Hot-swappable Python strategies with a sandboxed loader", while
`docs/arena-remediation-roadmap.md:167` recorded "Strategy sandboxing is a
separate project" under F-232 / F-233 / F-173. The README was wrong.

`validate_source` walks the AST and refuses a denylist of modules, names
and calls. That genuinely catches the careless author — `import os`, a
stray `eval`. It cannot catch anyone who is trying, because a denylist
cannot contain Python. Three bypasses, each accepted by the validator and
each confirmed to execute on import:

| source | why it passes |
|---|---|
| `importlib.import_module('o'+'s')` then `getattr(m,'sys'+'tem')` | `importlib` is not a forbidden module; the names are built at runtime so no `ast.Name` ever reads `os` |
| `getattr(builtins,'ev'+'al')` | same trick, against the builtins |
| `().__class__.__bases__[0].__subclasses__()` | reaches the class hierarchy with no import at all |

End to end: the validator accepted the first, `exec_module` ran it — the
same call the loader uses — and the directory it was told to create
appeared on disk.

**What was fixed is the claim, not the execution.** Closing those three
holes would achieve nothing; the fourth is another string concatenation
away. A real boundary means a separate interpreter with dropped
privileges, and the roadmap is right that this is its own project. So:

- the README now says the upload is checked for obvious mistakes, **not**
  sandboxed, and that a strategy runs with the user's own rights;
- `validate_source` carries a docstring naming these three bypasses, so
  the next reader cannot mistake it for a boundary;
- nothing about the trading behaviour changed.

This grading is deliberate. On a single-user desk the person uploading is
the owner, and running their own code is the product working. The risk is
the sentence in the README: traders pass strategy files around, and
"sandboxed" is exactly the word that makes someone open one from a
stranger. Rated Medium for that reason, not for the code execution, which
is by design.

Harness: `engine/tests/test_audit_strategy_validator.py` — 9 checks. It
asserts the three bypasses are **accepted**, which is a record rather than
a wish: if someone later builds a real boundary these fail and tell them
the claim they are now allowed to make.

| Commit | Harness result |
|---|---|
| before | **8 / 9** (fails only on the README claim) |
| `a0f634c` | **9 / 9** |

A note on method: an earlier draft of the filename test demanded that
`"../../evil"` be *refused*. It is not — it is flattened to `evil.py`
inside the strategies folder, which is the property that actually matters.
The test was wrong, not the code, and it now asserts containment. It also
accepts either outcome for a backslash path, because a backslash is a
separator on Windows and an ordinary character on POSIX.

### Also checked in the engine API, and sound

- `localauth.py` — token from `data/engine.token` (0600, excluded from packaging and fenced by the updater's `isProtected`), `hmac.compare_digest`, accepted via header, bearer or query for the WebSocket; `OPEN_PATHS` is an exact-match frozenset, deliberately not a prefix rule.
- `sanitize_stem` — basename, strict `[A-Za-z_][A-Za-z0-9_]*`, leading underscore refused, reserved names refused. No traversal reaches the strategies folder.

---

## S-015 — the relay was built, tested, and unreachable

`store/keyserver/src/telegram-relay.js` is 498 lines with its own passing
suites, and its header explains precisely why it has to exist: `getUpdates`
serves **one queue per bot**, Telegram hands each update to whichever caller
asks first, and the offset that caller sends acknowledges it for everybody.
So when many desks share a bot, one customer's message can be consumed by
another customer's desk — and the desk it was meant for never sees it. The
header's own example is a `/kill` going missing.

Sharing a bot is deliberate: `installer/tools/stage.ps1:208` copies
`config/telegram.token` into every package and prints "every copy of this
build talks to that bot". That is a reasonable commercial choice, and the
relay is what makes it safe.

The relay was never switched on. `tgrelay.enabled()` is just
`bool(relay_url())`, and `relay_url()` reads `AURION_TELEGRAM_RELAY` or
`telegram.relay_url`. Searching the whole tree for either name outside the
Python client and the keyserver's own implementation returns **nothing** —
not in `config/aurion.json`, not in `config/aurion.factory.json`, not in
`stage.ps1`, not in the launchers, and not in `set-endpoints.mjs`, which is
the documented way every other address is provisioned. There was no
supported way for an operator to turn it on, so no shipped install had it
on, and `bot.py:774` even warns about the shared token at runtime — a
warning with nowhere to go.

What was fixed is the missing half, not the relay:

- `set-endpoints.mjs` gains `--telegram-relay <url>`, writing
  `telegram.relay_url` into the **factory** file (the only copy the MSI
  ships — editing the live file changes nothing for a customer, which that
  script's own header is at pains to explain);
- the URL goes through the same `checkUrl` as the others, so a `127.0.0.1`
  relay is refused with the reason rather than shipping an address that
  points at the customer's own machine;
- provisioning `--telegram` **without** a relay now prints what that means:
  one bot, every desk, messages landing on the wrong one.

No URL was invented. The operator supplies it, exactly as for `--store` and
`--updates`; guessing an endpoint here would be the same mistake the script
warns about.

Verified by running it: `--telegram-relay https://keys.example.com` wrote
`relay_url` into both the factory and live files;
`--telegram-relay http://127.0.0.1:8099` was refused and wrote nothing;
`--telegram` alone produced the warning. The real configs were restored
afterwards and `git status config/` is clean.

**Not closed by this.** Existing installs in the field have no relay URL and
this only fixes builds made from now on. Whether to push one through the
update channel is the owner's call.


## S-016 — the loader never asked where the file was

S-014 said the loader is not a sandbox. This is the other half: it also
did not care which file it was given.

| Entry point | What it hands the importer | Pre-fix result |
|---|---|---|
| `POST /v1/strategy/toggle` | `loader.dir / f"{name}.py"` with `name` straight off the wire (`trader.py:5609`) | `"name": "/tmp/x"` resolves to `/tmp/x.py` (`Path` join adopts an absolute operand); `"../../../../../tmp/x"` walks out. Both **imported**, i.e. executed. |
| `POST /v1/strategy/apply`, `POST /v1/backtest` | `loader.build(spec)` with `spec["path"]` from the body (`loader.py:593` → `load_path(Path(explicit))`) | Any `.py` on the machine, imported. |
| `POST /v1/strategy/delete` | `forget(name)` → `(base / f"{name}.py").unlink()` for **both** the folder and the vault | Any `.py` on the machine, deleted. |

**Demonstrated** against the real `StrategyLoader`, with a strategy file
placed outside every strategies folder: both the absolute and the
traversal form reported `LOADED: Evil` and left the side-effect file the
module wrote at import time; `forget()` with the traversal form removed a
file outside the folder. Re-run after the fix: both refused with
*"'evil.py' is outside the strategies folder"*, no side effect, victim
file intact, and the shipped example still loads.

**Scoped honestly.** These are token-gated loopback endpoints, and a
trader who can reach them can already upload code that runs with their
own rights (S-014). So this is **not** privilege escalation for that
user, and it is graded Medium rather than Critical. It matters because
(a) the delete primitive destroys files the product never created,
(b) the import primitive runs a file **nobody uploaded** — a path chosen
by the request, not by the trader, which is exactly what a CSRF-ish or
confused-deputy caller would need, and (c) the folder is the boundary the
product describes, so every future caller inherited the hole.

**Fixed** by putting the check where every route converges rather than in
each caller: `StrategyLoader.contain()` resolves the path and requires it
to be under `self.dir`, `self.vault`, or the installation's own
`engine/strategies` (the shipped examples); `load_path` calls it, which
covers `build()` and all three endpoints. `forget()` now takes
`Path(name).name` — the same sanitiser `file_for()` already used, so the
two agree. `trader.py` no longer joins the raw name at all; it asks
`loader.file_for(name)`.

**This is still not a sandbox.** A strategy inside the folder runs with
the user's rights. S-014 stands.

Regression: `engine/tests/test_audit_strategy_path_containment.py`,
8 checks, **3/8 on the pre-fix tree and 8/8 after** — the three that pass
both ways are the honest-path checks (a real upload still loads, an
explicit in-folder path still wins, a real delete still removes both
copies), so the containment cannot pass by breaking the feature.
Full engine run unchanged against the pre-fix control: **132 vs 132**
`FAILED`/`ERROR` lines, zero diff.


## S-017 — the save-before-restart step was answering 401

Measured against the real application (`fastapi.testclient` over
`aurion.api.server:app`, no stubs):

```
/v1/persist    no token -> 401 {"ok":false,"error":"unauthorized", ...}
/v1/shutdown   no token -> 401
/v1/persist  with token -> 200
```

The token is not optional and not opt-in: `localauth.token()` generates
and persists one on first use, so **every** install has auth on. Each of
the five scripts carefully reads `data\engine-port.txt` so it talks to
the port the engine really took — and then sends no credential at all,
so the request it worked that hard to address was refused. The failure
is silent by construction (`catch {}` / `|| true`), which is why it
survived: the next lines kill the ports, and the only symptom is
settings that quietly revert after a restart.

This is **not** an exposure — it is the mirror image of S-010 and S-015,
the recurring defect in this repo: a control that works, and a caller
that was never told about it.

**Fixed** by reading `data/engine.token` next to the port file and
presenting it as `x-aurion-token`, in all five scripts, still
best-effort (absent token ⇒ no header, same as before).

Regression: `tests/audit-launcher-token.test.cjs`, 25 checks,
**15/25 on the pre-fix tree and 25/25 after**. The ten honest-path
checks (the persist call, the shutdown call and the recorded-port read,
per file) pass both ways, so a "fix" that deleted the calls could not
pass. Existing suites unchanged: `powershell-syntax` 48/48,
`shell-syntax` 33/33, `update-relaunch` 33/33,
`update-recovery-and-relaunch` 26/26.


## S-018 — the one runtime that was never verified

Everything else in the same two scripts is verified, which is what makes
this a finding rather than a preference:

| Artefact | Build machine (`fetch-vendor.ps1`) | Customer machine (`provision.ps1`) |
|---|---|---|
| `python-3.12.7-amd64.exe` | Authenticode = Python Software Foundation | Authenticode = Python Software Foundation |
| `node-v20.17.0-win-x64.zip` | vendor `SHASUMS256.txt` **+** pinned hash, build stops unless `-AllowUnpinnedNode` | bundled `SHASUMS256.txt`, or the published one |
| WebView2 bootstrapper | Authenticode = Microsoft Corporation | — |
| **`python-3.12.7-embed-amd64.zip`** | **`Length -lt 5MB`** | **`Length -lt 100000`** |
| `get-pip.py` | `Length -lt 100KB` | same, then **executed by the interpreter** |

`provision.ps1` argued the case for the zip in a comment: it "arrived over
https, is the size of a Python, and unpacks into an interpreter that
runs - which Find-Python and the pip step below both do, and would fail
loudly if it did not." A substituted interpreter also runs. That is the
same reasoning the Node path in the same repository explicitly rejects —
"whoever can serve a bad zip can serve a matching checksum for it".

**Fixed, without inventing a value.** Both scripts now carry
`$PythonZipSha256`, **empty on purpose**, with the identical instruction
the Node pin already carries: fill it from python.org's published
checksum for this exact file, read on a machine other than the build
machine, never copied from this build's own download. On the build
machine the behaviour mirrors Node exactly — stop, with an explanation
and an `-AllowUnpinnedPython` opt-out recorded on the command line. On
the customer's machine it does **not** fail closed: an install that stops
dead because nobody filled in a hash is worse than the risk it guards
(the lesson from S-012's fail-closed review). It verifies when a pin is
present, and writes "was NOT verified against a checksum" into setup.log
when it is not. The misleading comment is replaced with what is
actually true.

`get-pip.py` is deliberately **not** pinned, and now says so:
bootstrap.pypa.io serves an unversioned file, so a pin would break at the
next upstream rebuild and the "fix" would be to paste in whatever was
just served. Its SHA-256 is printed at bundle time so two builds can be
compared. The real control there is that the bundled copy is what ships;
the network fetch is only a fallback.

**Still open for the owner:** nothing in the tree fills either pin. Until
`$NodeZipSha256` and `$PythonZipSha256` hold real values, the build must
be run with `-AllowUnpinnedNode -AllowUnpinnedPython`, which is the
point — it is now a decision on the command line instead of a silent
default.

Regression: `tests/audit-vendor-pinning.test.cjs`, 16 checks,
**5/16 on the pre-fix tree and 16/16 after**. The five that pass both
ways are the honest-path checks (Node's checksum file, Node's pin and
opt-out, both Authenticode checks, the downloads themselves, the size
checks), so the pinning cannot pass by removing what already worked.
Existing suites unchanged: `powershell-syntax` 48/48, `endpoints`,
`engine-start` 21/21, `msi-build-python` 15/15, `live-signalling` all ok;
`installer-prereqs` 263/264 — the one failure is identical on the
pre-fix control and is about port 8080, not this change.


## S-019 — the armoured install was the one nobody takes

`backend/src/deps.js:227` is explicit:

> `--ignore-scripts` ... defends against the case those fixes do not
> touch - a dependency on the registry being compromised upstream -
> where a preinstall or postinstall script would otherwise run as the
> trader ... Nothing legitimate is lost: all six dependencies are pure
> JavaScript and pinned to exact versions, so none of them has a build
> step to skip.

That reasoning is about `backend/package.json`, not about the update
channel. Every other caller installs the same manifest:

| Where | What it is | Flag before |
|---|---|---|
| `installer/window/Prerequisites.cs` (×2) | the MSI's first-run setup — **every customer** | no |
| `installer/tools/stage.ps1` | `npm ci` on the build machine; the staged `node_modules` is what ships | no |
| `scripts/provision.ps1` (×2) | the scripted install | no |
| `scripts/start.ps1`, `start.sh`, `start-termux.sh` | launchers, which install when packages are missing | no |
| `scripts/setup.sh`, `fix-npm.ps1` | developer setup and the npm repair tool | no |
| `backend/src/deps.js` | the update-driven install | **yes** |

Six dependencies are pinned exactly, but `backend/package-lock.json`
resolves to **89** packages: the lifecycle scripts that matter belong to
the 83 nobody pinned by hand. The build-machine case is the sharpest of
them — a script there runs during `npm ci` **and** decides what goes into
the package every customer then installs.

**Fixed** by passing `--ignore-scripts` at all eight sites, each
pointing at the reasoning in `deps.js` rather than restating it. Nothing
else changed: the installs stay `--omit=dev`, the build machine still
uses `npm ci`, and the lockfile still governs.

**Relation to S-010.** S-010 is the *pip* half of the same question
(`engine/requirements.txt` is installed with no `--require-hashes` and
version ranges) and stays OPEN as the owner's decision. This row is only
the npm half, where the project had already decided — and then applied
the decision in one place out of nine.

Regression: `tests/audit-npm-ignore-scripts.test.cjs`, 23 checks,
**14/23 on the pre-fix tree and 23/23 after**. The checks that pass both
ways are the honest-path ones (production-only installs, `npm ci` on the
build machine, the lockfile present, six dependencies), so the flag
cannot have been bought by breaking the install. Existing suites
unchanged: `powershell-syntax` 48/48, `shell-syntax` 33/33,
`csharp-sanity` 37/37, `build-stamp` 20, `build-tree-update` 16/16,
`demo-not-shipped` 9/9, `update-and-stop-faults` 0 failed of 40,
`engine-start` 21/21, `msi-build-python` 15/15, `endpoints` all passed;
`installer-prereqs` 263/264, identical on the control.


## S-020 — the pipeline that runs on every push took the default token

Two workflows are parked in this repository (neither is under
`.github/workflows/`, because the pushing credential has no `workflows`
permission — the READMEs beside them explain it and the owner installs
them by hand):

| File | `permissions` before | npm installs | Runs on |
|---|---|---|---|
| `installer/ci/build-msi.yml` | `contents: read` | — | push to installer paths, manual |
| `.github/ci-workflow.yml` | **none** | three, scripts enabled | **every push, every pull request** |

With no block the job inherits the repository default. The jobs need to
read a checkout and nothing else: they publish nothing and comment on
nothing. What they *do* is execute the repository's test suites and
whatever npm resolves for `package.json`, `backend/package.json` and
`store/keyserver/package.json` — with `GITHUB_TOKEN` in the
environment. A token that cannot write is the difference between a bad
dependency spoiling a run and a bad dependency pushing a commit.

**Fixed:** top-level `permissions: contents: read`, and
`--ignore-scripts` on all three installs (S-019's reasoning: none of
these manifests has a dependency with a build step). Parsed back with a
YAML loader to confirm both files now resolve to
`{'contents': 'read'}` rather than merely containing the text.

**Not in scope, noted:** neither workflow pins its actions to a commit
SHA (`actions/checkout@v4`, not `@<sha>`). That is a real supply-chain
consideration and a deliberate trade against unreadable diffs on every
bump; it is the owner's call, and it is recorded here rather than
changed.

Regression: `tests/audit-ci-workflow.test.cjs`, 19 checks,
**15/19 on the pre-fix tree and 19/19 after**. The honest-path checks
(both workflows still check out, still run steps, and the CI file still
has its four jobs, its installs and its suites) pass both ways.


## S-021 — the demo is a published dump of the desk's private API

`apps/web/demo/fixtures.js` is committed, served on GitHub Pages, and
generated by signing in to a running desk and writing the raw body of
every response into a file. There was no scrubbing step and no check.

What the engine already protects: `/api/config` and `/api/telegram` are
pass-throughs to `/v1/config` and `/v1/telegram`, which mask
`mt5.password` and the bot token — so those two were never in the
fixture. Everything else was in scope:

| Endpoint | Carries |
|---|---|
| `/api/users` | `gmail`, `phone`, timezone, role, user ids |
| `/api/access` | usernames, actions, **IP addresses** |
| `/api/license` | the identity a licence was issued to, machine state |
| `/api/host-logs` | whatever the logs hold |
| `/api/snapshot`, `/api/history` | the operator's own trades |

**I checked the committed artefact before writing anything.** It is
clean: one `owner` user with empty `gmail`/`phone`, `127.0.0.1` only, no
trades. That is the property of the desk it was captured on, not of the
tool — and "make the demo look convincing" means capturing from a desk
that is *not* empty.

**Fixed** on both halves of the problem:

1. `scrub()` walks the captured JSON and replaces the value of known
   keys (`gmail`, `email`, `phone`, `ip`, `identity`, `machine`,
   `token`, `bot_token`, `password`, `secret`, `license_key`,
   `public_url`, `terminal_path`, `url`) — replaced, not deleted, since
   `demo.js` reads these fields and a missing key is a different shape.
   Free text is scanned too, for emails, phone numbers and
   bot-token-shaped strings.
2. `findLeaks()` then re-reads the **bytes about to be published** and
   the script **refuses to write** when anything survives, naming it.
   A field this script has never heard of is exactly how the next leak
   would get in.

Verified end to end against a stub desk serving planted data
(`real.trader@gmail.com`, `+98 912 1234567`, `203.0.113.9`, a
token-shaped string and an email inside a log line): **7 fields
redacted**, listed by endpoint and key, and then the write **refused**
over an IP address embedded in a log line that scrubbing by key could not
reach — exactly the case the second half exists for. Nothing was
written. Run against the real repository the committed fixture is
unchanged.

Regression: `tests/audit-demo-fixtures.test.cjs`, 15 checks,
**9/15 on the pre-fix tree and 15/15 after**. Half the checks are on the
tool and half are on the artefact actually in the repository (no email,
no token shape, no routable IP, no phone number) — those pass on both
trees today and are there to fail the day somebody re-captures from a
real desk.
