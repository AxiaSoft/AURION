# Making AURION native

Agreed goal: **one native .NET application**. No Node, no Python, no separate
runtimes on the user's machine. The three reasons given were stability,
performance and distribution — all of them, which is the right answer, because
they are the same problem seen from three sides: the product is currently three
programs that have to find each other, stay up together, and be shipped
together.

This document is the plan. It exists so that neither of us has to hold the
sequence in our heads, and so the order of work can be argued with before a
line of it is written rather than after.

## What is actually there

Measured, not estimated:

| Part | Language | Lines | Native today? |
|---|---|---|---|
| Window shell | C# / WinForms + WebView2 | 7,159 | **yes** |
| Desk backend | Node.js | 8,375 | no |
| Engine | Python | 29,075 (+24,035 tests) | no |
| Desk UI | JS / CSS / HTML | 28,919 | runs inside the native window |
| EA bridge | MQL5 on MetaTrader | — | out of scope, stays |

So roughly **37,000 lines** of Node and Python have to become C#, with 24,000
lines of Python tests that encode what the engine is *supposed* to do and are
the most valuable thing in the repository for this exercise.

The window is already native. That part is done and is not a rewrite.

## The constraint that shapes everything

**There is no .NET SDK in my sandbox**, and no Windows. I can write C#; I
cannot compile it, run it, or test it. For a program that moves real money,
writing tens of thousands of lines of unverifiable C# would be reckless.

So the first job was not code. It was a compiler.

The pipelines are now **live** — `.github/workflows/ci.yml` and
`.github/workflows/build-msi.yml`. Getting them there took longer than it
should have: GitHub refuses workflow files from a token without the
`workflows` permission, and it was granted only after two failed attempts
(one of which landed a copy at `installer/ci/.github/workflows/`, which
GitHub does not read, because the file was created from inside that folder).

What matters is the `Installer` job in **Build MSI**: it runs on
`windows-latest` with .NET 8, so from now on **every push proves the C#
compiles**, and leaves a finished MSI on the run for you to download. That is
the feedback loop this entire project depends on, and without it every line
of the migration would have been guesswork.

## Order of work

Each stage ships behind a switch, leaves the old path in place, and is
testable on its own. Nothing is deleted until its replacement has run.

### Stage 1 — the desk backend (Node → C#)

8,375 lines, no numerical code, no ML. It is an HTTP server, a SQLite store, a
WebSocket relay, an updater and a licence check. All of that has a direct .NET
equivalent, and `AurionWindow` is already a running .NET process that can host
it in-process.

This stage alone:

- removes one runtime from the installer (`node_modules` and the Node binary),
- removes one process boundary and one thing that can fail to start,
- and makes the desk reachable without a TCP hop.

It does not touch trading logic, so it cannot change how the robot behaves.
That is exactly why it goes first.

### Stage 2 — the engine, everything except the model

The EA socket, the file inbox, the position book, risk, stops, gates, the
strategy runners, the backtester. This is the bulk of the 29,000 lines and it
is ordinary logic — no sklearn.

The Python test suite is the specification. Each module is ported with its
tests ported alongside it, and the two implementations are run against the same
recorded EA traffic until they agree.

### Stage 3 — the model

`engine/aurion/ai/models.py` is 302 lines around scikit-learn's SGD classifier,
with feature building and pattern detection beside it. This is the only part
where "port it" does not mean "write the same thing in another language":
ML.NET's SGD is not bit-identical to scikit-learn's.

So this stage is not a port, it is a **replacement that has to be proved
equivalent**: both models are fed the same bars and their predictions compared
over a long window before the Python one is switched off. A silent change in
confidence output would change which trades are taken, which is the one
outcome nobody would notice until it had cost money.

### Stage 4 — the UI, in WinUI 3, with the glass kept

Decided: the interface is ported too, and **the liquid glass has to survive
it**. That is the hardest requirement in this document, so it is the one being
de-risked first, before any of the porting starts.

#### The glass is a system, not an effect

Counted in the stylesheet: **36 `backdrop-filter` declarations**, and they are
not 36 arbitrary values. All but a handful are written as
`blur(calc(var(--blur, 18px) * N / 18))`, which means there is one base blur
and everything else is a ratio of it:

| blur | saturate | uses | what wears it |
|---|---|---|---|
| 2–8px | no | 6 | hairline overlays, small chips |
| 12–16px | no | 8 | cards, docks, the nav |
| 18px | yes | 11 | the standard panel |
| 20–24px | mixed | 3 | sheets |
| 28px | yes | 8 | modals, the top bar |

Four tiers, one base. That is portable. Thirty-six hand-tuned values would not
have been.

#### How it maps

Windows has the material natively, and it is closer to the web idiom than it
first looks:

- **Window-level**: `DesktopAcrylicBackdrop` on the window gives the blur-
  behind that `backdrop-filter` gives the top bar and the modals. Mica is the
  wrong choice here — it samples the desktop wallpaper once and is deliberately
  flat; acrylic samples what is actually behind, which is what makes a panel
  over a moving chart feel like glass.
- **Inside the window**, where one panel floats over another, acrylic is not
  available per-element. The equivalent is a translucent brush over a blurred
  copy of what is beneath, composed with `CompositionBackdropBrush` and a
  `GaussianBlurEffect` from Win2D — the blur radius comes straight from the
  table above, so the tiers survive the move intact.
- **The tint** is already generated: `--glass` resolves to `#940E1018` dark
  and `#A8FFFFFF` light, and those are exactly the tint colour and tint opacity
  an acrylic brush takes. The numbers do not have to be invented.
- **`saturate(140%)`** has no acrylic equivalent and needs a
  `SaturationEffect` in the same composition chain, which is why the table
  records which tiers use it.

#### The foundation, done

`installer/window/Theme/Tokens.{Dark,Light}.xaml` — 34 colours and 7 metrics
per theme, **generated** from `:root` and `html[data-theme="light"]` by
`scripts/gen-native-theme.mjs`, never hand-written. `tests/native-theme.test.js`
fails if the stylesheet and the XAML disagree, and recomputes the colour
conversions independently rather than trusting the generator — which already
earned its keep by catching an `#RRGGBBAA`/`#AARRGGBB` transposition that the
staleness check alone passed.

So the desk and the native window now have one source of truth for their
appearance, and changing a token moves both.

After stages 1–3 the installer carries no Node and no Python. That is the
distribution and the performance goal met.

## On stability

The disconnect-and-reconnect problem, and the desk not coming back after a
restart, should **not** wait for this migration. Fewer processes will help, but
the behaviour in the log you sent has specific causes visible in it —
`EA history timeout after 25.0s`, and one ticket reporting TP1/TP2/TP3 and
"Closed" over and over — and those are worth fixing on their own, now, in the
code that exists. A rewrite is not a bug fix.

## How this is delivered

Nothing is merged to `main`. Every stage lands on its own branch and you get
the git command to fetch and test it.

## Known: the MSI job is red, and it is not the C#

The first time CI ever ran, the Windows `Installer` job failed — and it fails
the same way every time, on a clean hosted runner:

```
AttributeError: module 'numpy' has no attribute '__version__'
A runtime that fails here would fail on the customer's machine, so the build stops.
```

`prepare-runtime.ps1` attributes this to "something on this machine is
removing files faster than they can be put back" and ships a whole
`find-the-deleter.ps1` around that theory. **On a hosted runner that theory is
wrong.** I set Defender exclusions for the workspace and `RUNNER_TEMP` and the
build failed identically, which rules out the real-time scan and, with it, the
machine-specific explanation: this reproduces on a clean machine nobody else
has touched, so it is a packaging fault in how the embedded runtime is
assembled, not an environment one.

That is worth knowing and worth fixing, but it is a separate investigation
from this migration — and one with a shelf life, since stage 2 removes the
bundled Python altogether.

**It does not block the native work.** The `C# compiles` job is green in 27
seconds and is the gate that matters here.

## Stage 1 progress

Ported, each proved against the JavaScript it replaces by its own parity
check in `tests/parity/`:

| JavaScript | C# | what the check asks |
|---|---|---|
| `backend/src/totp.js` (124) | `native/AurionDesk.Core/Totp.cs` | base32 both ways incl. 5 inputs that must throw, HOTP past the 32-bit counter anchored to the RFC 4226 vector, the otpauth URI character for character, both directions of at-rest wrapping |
| `backend/src/identity.js` (100) | `Identity.cs` | 169 strings: every regex boundary, the reserved names in each case, trailing newlines, the Iranian prefixes that exist and those that do not, four spellings of one number |
| `backend/src/build-id.js` (121) | `BuildId.cs` | seven generated source trees: the skip list, byte-vs-locale ordering, an empty file, a non-ASCII name, an empty tree, a missing one |
| `backend/src/build-seq.js` (96) + `build-stamp.js` (136) + `paths.js` | `BuildSeq.cs`, `BuildStamp.cs`, `Paths.cs` | a 91-step transcript replayed by both sides into their own data directory, with the resulting ledger compared byte for byte |
| `backend/src/config.js` (228) | `Config.cs` + `JsJson.cs` | a 160-step script; every saved file compared as raw text, plus the overlay's secret-stripping rules and 48 awkward numbers |
| `backend/src/mailer.js` (151) + `host.js` (171) — partial | `Mailer.cs`, `Host.cs` | a 100-step script; the wipe compared as the complete list of what survived a populated installation |
| `backend/src/i18n.js` (79) + `owner.js` (89) — partial | `I18n.cs`, `Owner.cs` | **481 steps**: lookups interleaved with replacing the pack files on disk, every `$` escape in a substitution, and the owner pin judged through config-and-file precedence |
| `backend/src/db.js` (227) — the spawn protocol, not the database | `Db.cs` | **118 steps, 37 assertions**: both sides really launch an interpreter and hand it the real `access_db.py`, and a stand-in reports back argv, stdin and environment. Five nudged stand-ins proved red. The SQLite connection itself is Stage 2 — a proved-equivalent replacement, not a port |
| `backend/src/otp.js` (143) + `notify.js` (61) | `Otp.cs`, `Notify.cs` | **202 steps, 48 assertions**: twenty spellings of a six-digit code, the rate limit across the hour boundary, the store read back after every verify, and every notification statement read off the wire. Seven nudged stand-ins proved red |
| `backend/src/billing.js` (298) — everything but the TLS socket | `Billing.cs` | **338 steps, 97 assertions**: the double callback, verify code 101, eight ways of failing after the money is taken, and six spellings of the sandbox switch. Six nudged stand-ins proved red |
| `bcryptjs` (the dependency, not a file) | `Bcrypt.cs` | **390 steps, checked both ways**: every hash the C# makes is verified by bcryptjs and every hash bcryptjs makes is verified by the C#, and the strings are compared character for character |
| `backend/src/excel.js` (443) — everything but the compressed bytes | `Excel.cs` | **177 steps, 49 assertions**: the XML parts, the CRC-32, the ZIP container field by field, and each side's finished workbook read back through a real unzipper. Six nudged stand-ins proved red |
| `backend/src/auth.js` (647) + the HS256 slice of `jsonwebtoken` | `Auth.cs`, `Jwt.cs` | **201 steps, 105 assertions**: the owner protections, the session epoch, the bearer rule, the two-factor round trip and the lone-surrogate guard. Eight nudged stand-ins proved red |
| `backend/src/engine-supervisor.js` (589) — every decision, not the spawn | `EngineSupervisor.cs` | **184 steps, 78 assertions**: three strikes, the doubling backoff, the ceiling, the ten-minute rest, busy-not-gone, and every log line verbatim. Seven nudged stand-ins proved red |
| `backend/src/github-update.js` (1,036) — everything but the socket | `GithubUpdate.cs` | **521 steps, 128 assertions**: the conditional-request cache, the hourly budget, the pinned branch, the shippable set, the landing count behind the build number, git's own blob hash, the redirect rules and the zip reader - and what TRAVELLED, header by header. Eleven nudged stand-ins proved red |
| `backend/src/updater.js` (1,306) — everything but the old server's socket | `Updater.cs` | **187 steps, 95 assertions**: the settings the dashboard may and may not change, the stored token purged on first run, the manifest, the check, the install with its backups, the cooperative cancel that puts every file back, the forged file list that reaches nothing, the cache purge, the repair install and the automatic-install guard. Eleven nudged stand-ins proved red |
| `backend/src/support-window.js` + `engine.js` — partial | `SupportWindow.cs`, `Engine.cs` | a 602-step script against a stand-in engine in its own process: 261 malformed update-states at nine moments each, the busy/offline machine on a clock the test controls, and real requests to a route that never answers |

`proveExists()` in `identity.js` is deliberately not ported yet: it does a
live DNS MX lookup and cannot be compared offline, so it moves with the
HTTP layer.

Every harness was run against deliberately broken stand-ins before being
trusted. A check that has never failed has not been shown to work.

### Two divergences the ports would have shipped

Recorded because they are the shape of the danger in this whole stage -
both compile, both pass a build, and neither is visible until a user
hits it.

* **`\d` is not `\d`.** In JavaScript it is ASCII `0-9`; in .NET it is
  every Unicode decimal digit. A phone number or a date typed in Persian
  digits would have been accepted by the C# and refused by the Node desk
  it replaces. Every class in the ports is spelled `[0-9]`. `\s` differs
  too - JavaScript includes U+FEFF and .NET does not.
* **`pad2` stringifies, it does not round.** `String(5.5).padStart(2,"0")`
  is `"5.5"`. Casting to `int` would have been tidier and would have
  changed a build number already read back to support.

### The bug CI could not have found

A user ran `npm run test:parity` on their own Windows machine and three
checks failed that had been green on every CI run:

```
js  otpauth://totp/AURION%3A%D8%A2%D8%B1%DB%8C%D9%86?...
cs  otpauth://totp/AURION%3A%E2%95%AA%C3%B3%E2%95%AA...
```

`Console.In` on Windows decodes with the console's active code page, so
the Persian text in the questions arrived as mojibake — and with it the
passphrase, which is why the two wrapped-secret checks failed as well. A
user with a Persian passphrase would have been unable to open their own
2FA secret. The streams are now opened explicitly as UTF-8.

The follow-up is the part worth keeping. A parity job was added on
`windows-latest`, and then the bug was deliberately pushed back to see
whether that job caught it. **It did not** — a hosted agent has no
console attached, so .NET falls back to UTF-8 and the fault cannot
occur there. The guarantee therefore lives in `tests/native-stdio.test.js`,
which reads the C# source and fails identically everywhere. The Windows
job is kept for the differences it *can* see: path separators, line
endings, file locking.

### Why config.js needed a JSON writer of its own

`save()` reads the file back and compares it to what it meant to write:

```js
if (fs.readFileSync(CONFIG, "utf8") !== text)
  throw new Error("config save verification failed");
```

So formatting is not cosmetic. `System.Text.Json` escapes non-ASCII,
spells exponents `1E+21`, and reprints numbers from the parsed token —
each of which would make **saving a setting impossible on a Persian
user's machine**. `JsJson.cs` is `JSON.stringify(x, null, 2)` written out
by hand so every one of those decisions is visible.

Three divergences CI caught after the port looked finished:

* **`FACTORY` is resolved once, at module load.** Per-call resolution
  silently switches to the copy in the source tree if the file beside the
  live config is removed while the desk runs.
* **An array overlay merges its indices.** `[1,2,3]` in
  `runtime-state.json` puts `"0"`, `"1"`, `"2"` into the user's config,
  because `Object.entries` does not care that an array is an array. The
  port skipped arrays — more sensible, and wrong.
* **Expanding an exponent must move the point, not reformat.**
  `123456789012345680000` came back as `123456789012346000000`.

`db.js` is deliberately not ported. It spawns a Python interpreter for
every read, so replacing it is a database decision that belongs with the
engine work, not a line-by-line port.

### What is deliberately NOT ported yet

Listed so nobody has to discover it:

* **the SMTP conversation** in `mailer.js` — connect, `EHLO`, `STARTTLS`,
  `AUTH LOGIN`. Comparing it needs a scripted SMTP peer on both sides;
  the message body and the base64 encoding it puts on the wire *are*
  compared.
* **`engine.js`'s HTTP transport** beyond what the live-server steps
  reach, and **`support-window.js`'s Express middleware** — the policies
  are ported and checked; the plumbing around them is not.
* **two bcryptjs faults**, deliberately — see below.
* **V8's legacy date parser**, deliberately. `Date.parse("9")` is
  September 2001 and `Date.parse("-1")` is 2001; that is a fallback, not
  a specification, and the updater only ever writes ISO. Also refused:
  impossible dates, because V8 rolls `2026-02-31` forward into **March
  3rd**, which is inventing a date rather than reading one. The port
  accepts ISO and refuses the rest, and the harness holds that
  difference to two rules: it may refuse where JavaScript accepts, and
  it may never answer a *different* date — so wherever the two policies
  diverge, the C# is the side that leaves the desk working. A lockout
  policy may under-enforce; it may not invent a deadline.



### Three JavaScript behaviours that do not survive a naive port

Each of these was found by CI or by a user, not by reading the code.

**`replaceAll` interprets `$` escapes in the replacement — even with a
plain string pattern and no capture groups.**

```js
"Hello {name}".replaceAll("{name}", "$&")  // "Hello {name}"
"Hello {name}".replaceAll("{name}", "$'")  // "Hello "
"Hello {name}".replaceAll("{name}", "$$")  // "Hello $"
```

`string.Replace` in .NET is literal. Any label whose substituted value
contained one of those rendered differently — and those values are not
hypothetical, they are names and symbols that came from a user.

**A JSON null is not an absent key.** `System.Text.Json` returns a null
`JsonNode` for both `{"k": null}` and a missing `k`; JavaScript does not
treat them alike — `"k" in node` is true for the first, so the walk
finishes and `String(null)` prints `"null"`. Collapsing the two printed
`"undefined"` *and* fell back to the English pack for a key the Persian
pack genuinely had. The walk now reports whether it **arrived**
separately from what it arrived at.

**`parseInt` is not `int.TryParse`, and `[0-9]` is not `\d`.** `"12abc"`
is 12 to JavaScript and a refusal to `TryParse`; a Persian numeral is a
digit to `char.IsDigit` and not to `parseInt`. That trap has now come up
three times in this migration.

And one that is about the harness rather than the port: **the C# inherits
the harness's environment.** The `AURION_*` variables set for the
JavaScript pointed the C# at the *JavaScript's* tree, and since the C#
runs after the whole script has finished, it opened files the JavaScript
had already written — a step asking "with nothing pinned anywhere" came
back with an address pinned fifty steps later. There is a guard now that
fails loudly if both sides ever land on the same tree.
### The timezone bug CI could not have found

Reported from a real machine: the support deadline was out by exactly
12,600,000 milliseconds — Iran's offset from UTC. ECMAScript gives the
two date shapes **different** default zones, and it is not a detail:

| written | means |
|---|---|
| `2026-10-01` | midnight **UTC** |
| `2026-10-01T12:00:00` | noon **local time** |
| `2026-10-01T12:00:00Z` | noon **UTC** |

The port assumed UTC for all three. Every CI run passed, because every
runner is on UTC and the two rules are indistinguishable there. For an
update published near midnight, 3h30m is a different **day** — and the
day is what decides whether a desk is locked out of its own open
positions.

`parseWhen` is now written out rather than handed to
`DateTimeOffset.TryParse` (which was also accepting `2026/10/01` and
`October 1, 2026`): the ISO grammar, both zone defaults, milliseconds
truncated to three digits, `24:00` legal and `24:00:01` not, expanded
six-digit years, and the ±8.64e15 range of a JavaScript `Date`. Before
it was trusted, the same algorithm was run against `Date.parse` over
**960,000 generated date strings in each of five timezones** — including
half-hour and 45-minute offsets — with zero disagreements.

**CI now runs the whole parity suite twice, under `UTC` and
`Asia/Tehran`.** The second zone is not arbitrary: it is where the desk
is used, and its half-hour offset catches the class of bug that assumes
whole hours. Measured: a stand-in carrying the original UTC assumption
fails under Tehran and passes under UTC, which is what says the new job
would have caught the original.

This is the second bug in this migration that only a non-default
environment could expose — the first was the Windows console code page
mangling Persian. Both were found by a user running the harness, not by
CI. The lesson is in the test matrix now rather than in a comment.
### bcrypt: one hole closed, two faults not copied

Writing a password KDF by hand is normally the wrong answer, and it was
taken here for one reason: there are installations in the field whose
`users.json` already holds bcryptjs hashes, and anything that does not
reproduce bcryptjs **exactly** locks those users out at upgrade, with no
error anyone can read. It is never trusted on inspection — the harness
checks it against bcryptjs in both directions.

Three things came out of writing it.

**A password containing half an emoji could kill the desk.** bcryptjs's
UTF-16 to UTF-8 encoder does not terminate on an unpaired surrogate; it
allocates until the process aborts (`Fatal JavaScript invalid size error`
on Node 24). `JSON.parse` accepts `"\ud83d"` happily, so one
unauthenticated POST to the login route was enough — no account needed.
Every bcrypt call site in `auth.js` was reachable that way. They now go
through `bcryptSafe`, which substitutes U+FFFD exactly as UTF-8 encoding
would, which is what the C# already did. Pinned by
`tests/lone-surrogate.test.js`, in `npm test` rather than only in the
parity harness, because the harness needs .NET and the hole is in the
JavaScript that ships today.

**A malformed cost is not cost `NaN`.** `bcrypt.hashSync(pw, "$2a$xx$…")`
does not throw: `parseInt("x")` is `NaN`, and both halves of
`rounds < 4 || rounds > 31` are false for `NaN`, so the guard never
fires, `1 << NaN` is 1, and it hashes at **a single round** in four
milliseconds — then labels it `$2a$NaN$` at 61 characters, which bcryptjs
cannot verify. The port refuses instead, and the harness checks the
*direction*: where the two disagree the C# must be the one that refuses,
and what the JavaScript produced must be something bcryptjs itself cannot
verify.

**An unreadable cost is an absence, not `-1`.** `getRounds` answers `NaN`;
a caller writing `rounds < 12` to decide whether to re-hash treats `-1`
as "re-hash" and `NaN` as "leave it". The port returns `int?`.

And one belief of mine did not survive. I had written that bcryptjs does
not truncate at 72 bytes, because `_streamtoword` cycles the key with a
modulo. Measured, it does: the schedule draws 18 words, which is exactly
72 bytes, so `"a" × 73` and `"a" × 200` hash identically to `"a" × 72`.
A 200-character passphrase is worth its first 72 bytes. The assertion now
pins the direction that is true — byte 72 must count, byte 73 must not.
* **`owner.js`'s `shouldClaimOwner` and `publicState`** — both reach into
  `auth.js` for the user list, which is still JavaScript.
* **the detached script spawn** in `host.js` — `cscript.exe` on Windows,
  `bash` elsewhere. The decision of *which* script and *whether* to run
  it is compared; actually launching it is not.
* **`db.js`** — it spawns a Python interpreter per read. Replacing it is
  a database decision, not a port.

### A test that passed and proved nothing

The last two lines of `wipeDeskState` recreate `logs/` and
`engine/models/`. A stand-in with both deleted passed all 100 steps,
including the ones written to catch exactly that — because
`wipeDirContents` already creates a directory that is missing, so the
two `mkdir` calls can never be reached. They are carried over unchanged
(this is a port), but `Host.cs` and the harness both say they are dead
rather than letting a green run imply coverage.

## Two faults in `db.js` found by porting it

Neither was repaired in the port. The port reproduces both, so the
desk and its replacement stay interchangeable; each repair is a change
to the desk and belongs in its own commit with its own evidence.

**The sqlite fall back cannot fire when the url comes from the
config.** `init()` catches a refusal, deletes `AURION_DATABASE_URL` and
`DATABASE_URL`, and tries again — but `run()` re-injects the url from
`config/aurion.json` into the child's environment on *every* call. The
retry therefore reaches the same dead database and refuses again, and
the desk does not start at all. The fall back only ever works when the
url was in the environment to begin with, which is not how an
installer configures a machine. A customer with a stale Postgres url
gets a desk that will not open rather than one running on sqlite.

**When the fall back does fire, the reason is lost.** The append reads
`cache.error = cache.error + " (fell back to sqlite)"`, and `reload()`
sets `cache.error` to `""` two lines earlier. The operator is told
that something failed and never which database, or why. Measured, not
reasoned about: the parity harness pins the message to exactly
`" (fell back to sqlite)"`.

**And the one thing the port had to get exactly right:** for `exec`
and `query` the payload goes on **stdin**, never argv. Parameters
carry password hashes and session tokens, and a command line is
readable in the process list by any other user on the machine. A port
that moved the payload to argv would pass every functional test ever
written, which is why `tests/parity/db.parity.mjs` does not mock the
spawn — both implementations really launch an interpreter and the
stand-in reports back what it was actually given.

## Three faults the C# had that only CI could find

The parity harnesses are driven against a stand-in built out of the
JavaScript, which proves the questions bite but cannot exercise the
C#. These three came back from the real .NET run and are worth
recording, because all three are the kind of mistake that compiles,
runs, and quietly does the wrong thing.

**A `JsonValue` holding a CLR `long` throws when read as a `double`.**
`Otp.RecordAttempt` writes timestamps as longs; `AsMs` read them as
doubles, every read threw, the catch treated every stored attempt as
unreadable, and the five-an-hour rate limit silently stopped limiting
anything. `TryGetValue` in the right order, or nothing.

**`DeepClone()` on a null node throws.** `notify.push` with no user id
is a row the desk inserts quite happily; the port threw a
NullReferenceException on it.

**A key that was never there is not a key that is null.** JavaScript
drops an undefined property when it stringifies and keeps an explicit
null, and `System.Text.Json` cannot tell them apart from the value, so
`publicRow` has to decide on the presence of the key. This is the
second time the same distinction has bitten this migration - the first
was the dotted-path walk in `i18n.js`.

## And one more fault in the desk

A `data/otp.json` whose contents are a JSON array - `[]` - is not
rejected. JavaScript hangs `items` and `attempts` off the array, so
`issue()` works, a code is sent, and then `JSON.stringify` drops those
properties again and writes `[]` back. The user is sent a code that
can never verify. The port reproduces it exactly, and
`tests/parity/otp.parity.mjs` pins all three steps of it.

## What porting `billing.js` turned up

Four C# faults, all found by CI rather than by the local stand-in, and
all of the kind that compiles and quietly misbehaves:

* **`String(number)` is not `JSON.stringify(number)`.** A nonsense
  port in the config really does make the desk build
  `http://127.0.0.1:NaN`; the port wrote `null`.
* **`res && res.data` keeps three states apart that C# collapses into
  one `null`** - no answer at all, an answer with no `data` key, and
  an answer whose `data` is null - and they produce three different
  reply bodies.
* **`user.gmail || user.phone || user.username` can be undefined**,
  and an undefined property is dropped from the request body rather
  than sent as `""`. The engine sees a licence request with no
  identity key at all.
* **`sort((a, b) => b - a)` is descending.** An insertion sort written
  with the comparator the wrong way round warned the customer at the
  wrong threshold - which is a message about their own money.

And one behaviour of the desk worth stating plainly, because it is
load-bearing rather than accidental: **`z.sandbox !== false` means
anything that is not literally the boolean false keeps the gateway in
sandbox mode** - a missing key, `0`, `null`, and the string `"false"`
all stay in the sandbox. Six spellings are driven in the harness.
Getting this backwards takes real money on a test install.

## What porting `excel.js` turned up

`excel.js` writes an `.xlsx` with nothing between it and the bytes -
the XML parts, the CRC-32 and the ZIP container are all hand-rolled -
so the port is judged against the bytes.

**One divergence is deliberate: the compressed payload.** Node's zlib
and .NET's `DeflateStream` both emit valid raw deflate, they do not
emit the same bytes, and nothing a user can observe depends on which,
because a spreadsheet is judged by what a reader gets out of it. So
the harness compares the container field by field with the compressed
bytes excluded - signatures, flags, method, the zeroed timestamps that
make the output reproducible, name lengths, offsets, the end record -
compares the CRC-32 and the uncompressed lengths, which are what
protect the reader, and then has **each side read its own finished
archive back through a real unzipper** and compares the recovered
parts. A port that wrote a corrupt file fails that last step.

### Three faults this port had, and what they teach

* **`String(["nested"])` is `"nested"`, not `["nested"]`.** JavaScript
  stringifies an array by joining it with commas; the C# was writing
  JSON into the cell. A spreadsheet full of `[&quot;…&quot;]` would
  have reached a user.
* **A C# raw string literal inherits the newlines of the file it is
  written in**, so the stylesheet came out CRLF on the Windows runner
  and LF everywhere else - the same source producing two different
  workbooks depending on how the repository was checked out.
* The parity `Program.cs` was pasted in twice by a bad merge and the
  compiler, not a reviewer, caught it.

### Two behaviours reproduced rather than repaired

* **A closed trade whose profit, swap, commission and net are all
  exactly zero is dropped along with the entry rows.** The rule that
  decides what belongs in the sheet has only money-that-moved to go
  on, and none moved. The sheet still matches the screen, which is
  what matters for reconciliation, so both sides keep the behaviour.
* **`workbookXml` escapes the sheet name and *then* cuts it to 31
  characters**, so a name whose 31st character lands inside an
  `&amp;` is truncated to broken XML and Excel refuses to open the
  file. Reproduced exactly in `Excel.cs`; the repair belongs in its
  own commit, against the Node desk and the port together.

## What porting `auth.js` turned up

This is the module that decides who gets in, so nothing in it was
reasoned about. Every branch is driven on both sides and compared.

`jsonwebtoken` came with it. Only HS256 sign and verify are ported,
and they had to be exact in two ways that are easy to miss:

* **auth.js reads the error MESSAGE** to choose between
  `token_expired` and `invalid_token`. A port with its own wording
  would quietly stop telling users to log in again and start telling
  them their token was forged.
* **the key order of the signed payload is part of the token.** The
  harness compares the token byte for byte, so `iat` keeps its place
  and `exp` is derived from it, exactly as the library does.

### What cannot be compared directly, and what is compared instead

Three things are random by design, and a port that made them
reproducible would be the broken one:

| random thing | what is compared |
| --- | --- |
| the bcrypt salt | each side verifies its OWN stored hash with the right password and with a wrong one, and reports the cost and length |
| the signing secret | each side signs with its own and accepts its own token |
| the TOTP secret | each side makes a code from its own secret and confirms its own enrolment; the secret is scrubbed out of the otpauth url before either side answers |

The clock, the uuids and the random bytes ARE driven, through additive
seams, because a token signed a millisecond apart is a different token.

The database stand-in grew a small real store for this. `auth.js`
reads every user and session out of a snapshot that a real `dump`
refills after every write, so fixed rows could not have exercised one
stateful path - not a login, not a revocation, not a disabled account.
Each side gets its OWN state file.

### Five faults this port had

All five compiled. Four of them reached CI looking perfect.

* **`String(null)` is the four letters "null"**, and
  `String(undefined)` is nine letters. Both are passwords somebody can
  end up hashing, and System.Text.Json hands back a C# `null` for a
  JSON null AND for an absent key, so the caller has to tell them
  apart.
* **Indexing an array by a property name throws in .NET** where
  JavaScript hands back `undefined` - and an array really does reach
  `findByIdentity`, because `typeof [] === "object"`.
* **A lone surrogate cannot survive a round trip through JSON.** The
  harness was comparing the guard against half an emoji by sending
  half an emoji; both sides' JSON layers are entitled to replace it.
  The step now carries code units and each side builds the string.
* `CS0136` again: the parity program is one long method.
* The namespace. Twenty files say `Aurion.Desk`; the two new ones
  said something else.

### One accident reproduced rather than repaired

`listAccess` hands its limit to `Array.slice`, so a **negative** limit
is read as an offset from the end of the log and returns almost
everything rather than nothing. Nobody meant that. Both sides do it,
so the desk and its replacement still agree; the repair belongs in its
own commit.

### And one lesson about the harness, not the port

It died in CI once with no verdict at all - the last line was a pass
and then nothing. Only the last 25 lines of output become annotations,
and a hundred passing lines push every failure out of that window. The
harness now prints passes only when it is not on CI, repeats its
failures at the end, names the section it reached, and treats an
assertion that throws as a failure that still says which step it was
reading.

## What porting `engine-supervisor.js` turned up

This module DECIDES, so the decision is what is tested. The spawn is
taken away - a suite that really starts interpreters leaves processes
behind on whatever machine runs it, and the JavaScript already had
that seam before the port existed. The clock, the health answer, the
port probe, the engine's HTTP replies, the platform and the PowerShell
fallback are driven the same way, so both sides see one world.

What remains is all of the interesting part, and it is compared step
by step: three missed checks before it acts and never one, the wait
doubling between attempts, the ceiling, the ten-minute rest after it,
and **the log lines verbatim** - those sentences are what support
reads, so they are a product decision, not debug output.

The behaviours that were bugs before are the ones most worth holding:

* an engine that **holds the port is busy, not gone**: nothing is
  started, and `attempts` is not incremented, so an engine that is up
  can never walk the supervisor towards giving up;
* **giving up is a rest, not a death**, and a person reloading the
  page is a reason to try again, logged by name;
* a replace that cannot stop the old engine **does not start a new
  one** - the newcomer loses the race for the port, exits, and the
  survivor keeps answering, which looks like success to anything that
  only checks health;
* persist comes before shutdown and is allowed longer, because a kill
  would skip the trader's settings.

### Three things the harness measured that nobody had written down

All three are reproduced rather than repaired: the desk and its
replacement have to behave identically before either can change.

* **`Number(AURION_ENGINE_PORT)` of nonsense is NaN**, and that NaN
  really does reach the log line and the `port + 1` arithmetic. The
  C# returns a `double` for exactly that reason - an `int` would have
  quietly turned the port into zero, which is a different bug wearing
  the same face.
* **A healthy tick clears the counters but not the time of the last
  attempt**, so the backoff from the previous collapse is still
  running when the next one begins.
* **`stopEngine` on an engine that was already gone returns before the
  counter reset**, so a supervisor mid-recovery keeps its place.

### And one about Windows paths

The harness compared an interpreter path against the tree each side
was given, and failed on the runner: Windows handed back the long
form of a directory whose short 8.3 form had been written into the
file. Same directory, two spellings. Both sides now normalise the
separators and fall back to the last segment of the root.

## What porting `github-update.js` turned up

This is the module that decides what a trading machine installs, so
the seam was drawn tightly: the https module and the clock, and
nothing else. Both sides run the real cache, the real conditional
request, the real rate accounting, the real redirect rules, the real
zip reader and the real hashing against the same scripted answers -
and the harness compares what was SENT as well as what was decided.
A port that forgot `If-None-Match` would pass every behavioural check
and quietly spend a customer's sixty requests an hour; a port that
sent the token on the redirect to codeload would leak it. Both fail
here.

### Two more faults reproduced rather than repaired

Both are in error reporting, and both come from the same place: the
module destroys its own request and then renames the error.

* **A request that times out reads as `network_error`.** The timeout
  handler calls `req.destroy(new Error("timeout"))`, which fires the
  error handler, which replaces the message with
  `network_error` plus the error's `code` - and a hand-made Error has
  no code. The word "timeout" never reaches a caller. The same is
  true of the 40 MiB response ceiling and the 60 MiB archive ceiling:
  `response_too_large` and `archive_too_large` are constructed and
  then thrown away.
* **A download URL that will not parse escapes as `Invalid URL`.**
  The URL is built before anything is checked, so what a caller sees
  is the URL parser's own words rather than one of this module's
  errors.

Neither is repaired here. The desk and its replacement have to agree
before either can change, and each repair belongs in its own commit.

### A decoder that has to be loose

The blobs API wraps its base64 at sixty columns, so `Buffer.from(s,
"base64")` - which ignores whitespace, ignores anything that is not
base64, and does not insist on padding - is doing real work. A strict
`Convert.FromBase64String` refuses every genuine answer GitHub gives.
The C# therefore strips to the base64 alphabet and re-pads before
decoding, which is what the JavaScript does in C.


## What porting `updater.js` turned up

The GitHub channel is not mocked here. Both sides run the real update
client against its own transport seam, so the install loop in this
harness is driven by real archives, real blob hashes and real
rate-limit errors; only the clock, the platform, the old private update
server's socket, the PowerShell that copies the experts and the
auto-check timer are stood in for.

Two things were learned rather than ported.

**The file list is filtered twice, and either guard alone is enough.**
A forged `data/update-state.json` naming `data/users.json` is refused
by the protected-path test and, independently, by holding the write to
the same set the check was allowed to read. Removing either one on its
own changes nothing observable; the harness only goes red when both
are gone. That is defence in depth working as intended, and it is
recorded here so a later reader does not delete the "dead" one.

**Installing an update that has just been installed is not
`already_current`.** The state file stops offering it, so the id no
longer matches and the module re-checks; the re-check finds the desk
current and the call ends `update_not_found`. `already_current` is
reached by a different road - a target whose every file is filtered
out - which is what the forged-list step exercises.
