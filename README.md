# AURION

Intelligent live execution operating system for **MetaTrader 5**.

AURION never invents candles, fills, equity, or AI signals. If the terminal is unreachable the desk shows a disconnected state and waits for a real tape.

## Try the desk in a browser

**<https://axiasoft.github.io/AURION/>** — the real desk, running on sample data.

There is no Node desk and no Python engine behind a static site, so that page
loads [`apps/web/js/demo.js`](apps/web/js/demo.js), which answers the API and
the websocket from canned responses captured off a running desk. There is no
key screen and nothing is locked: the demo reports a paid licence, so prop
profiles, scalping, strategy upload, Telegram, news, chart signals and the
themes are all open. You get the book, the account, the AI panel, and a live
chart you can pan, zoom and draw on — enough to find out whether the desk
suits you before installing anything.

The one rule above still holds: the demo is the single place where AURION
shows data that did not come from a terminal, it is labelled as such in a
banner on every screen, and every write — orders, key activation, config — is
refused rather than faked. It is there to show you the interface, not to trade.

**It is not in the MSI.** `apps/web/demo/` and `js/demo.js` are dropped from
the installer payload and the tag that loads them is stripped out of the
installed `index.html`, because an installed copy has a real desk and a real
engine and must never have a fake tape sitting next to the live one. The
staging script fails the build if either survives — see
[`installer/README.md`](installer/README.md).

Regenerate the captured responses with a desk running locally:

```bash
npm run demo:capture
```

```
MT5 terminal ── AurionBridge.mq5 ──┐
                                   ├── Python engine (AI, strategies, prop, backtest)
MT5 Python API (Windows) ──────────┘              │
                                                  ▼
                                         Node.js desk API + WebSocket
                                                  │
                    ┌─────────────────────────────┴──────────────────────────┐
                    ▼                                                        ▼
              Web desk on Windows                                  Hidden engine + desk
```

## What you get

- Live MT5 bridge (official Python package on Windows **and** a socket/file EA on every chart)
- AI that trains only on real OHLC from that account
- Hot-swappable Python strategies, checked for obvious mistakes on upload (**not** a security sandbox — a strategy file runs with your own user's rights, so only upload code you would run yourself)
- Prop-firm rules (daily loss, drawdown, lot, hours, optional news calendar) bound to the live account, so a new login always starts a flat day
- A robot trade budget you set yourself — "open between 1 and N trades" — plus smart filters (higher-timeframe trend, spread, chop) and one quality score per entry
- Backtester that refuses to run without real history
- Liquid-glass desk in English, فارسی, العربية with live RTL/LTR
- Twelve themes, each a full material and not a colour swap — Liquid Glass, Arctic, Relief, Velvet, Aurora, Cyber Neon, Minimal, Midnight, Ocean, Sunset, Monochrome and a Custom theme with its own surface, border, blur, radius, shadow and motion controls (Settings → Personalization)
- Excel export with translated headers and P/L colouring
- 30-day archive / reset
- Read-only **Telegram** status bot (open/close alerts with live P/L — no trading commands)

## Repository layout

| Folder | What lives there |
|---|---|
| `backend/` | Node.js desk API, WebSocket fan-out, Excel export |
| `engine/` | Python engine: AI, strategies, prop rules, backtest, MT5 bridge |
| `apps/web/` | The desk UI (served by the backend on :8080) |
| `config/`, `lang/`, `data/` | Configuration, translations, live state |
| `scripts/` | Day-to-day helpers used by `start-aurion.cmd` (`find-runtime.cmd`, `hidden.vbs`, `copy-ea.ps1`, `restart-aurion.cmd`, `fix-npm.ps1`, `fix-numpy.ps1`), `provision.ps1`, the unattended setup it runs when a runtime or the engine's libraries are missing, and `engine-doctor.ps1`, the read-only answer to "why will the engine not start" |
| [`store/`](store/README.md) | **The shop** — standalone key server / store (own app, own deploy) |
| [`admin/`](admin/README.md) | **Owner/admin tooling** — local key minting, update server and its hidden panel |

## Windows — installing with the MSI

The supported way to put AURION on a trader's machine is the signed installer:

```
AURION-<version>-x64.msi
```

Double-click it. The wizard checks the environment, installs to
`%LocalAppData%\Programs\AURION` (changeable), creates the shortcuts you pick and
can start the desk when it finishes. **No administrator rights are required**
to install AURION itself.

### A machine with nothing on it

**You do not have to install Python or Node.js first.** The environment page
lists what is missing; when the wizard finishes, a window opens, tells you what
it is about to fetch and how large it is, and installs it once you say go:

| Missing | What setup installs | From |
|---|---|---|
| Python 3.10-3.12 | Python 3.12, per-user, added to `PATH` | python.org |
| The engine's packages | `pip install -r engine\requirements.txt` | PyPI |
| Node.js 18+ | Node.js 20 — **this one asks for administrator rights**, because Node's own installer is per-machine | nodejs.org |
| The desk API's packages | `npm install` in `backend\` | npm |
| WebView2 | The evergreen runtime, if Windows does not already have it | Microsoft |

Every download is checked against its vendor's Authenticode signature before it
is allowed to run, and the whole run is logged to `data\logs\setup.log`.
Nothing is bundled inside the MSI, so the runtimes are always the vendors'
current ones rather than whatever was current when AURION shipped.

The same check runs every time AURION starts, so a machine that loses its
Python later is offered the fix instead of an error. To do it on demand:
`AURION.exe --setup`.

Deploying to machines you image yourself and want none of this on:
`msiexec /i AURION-<version>-x64.msi /qn AURION_SKIP_PROVISION=1`.

Written up in Persian, including the failure modes and where to look:
[`docs/fa/prerequisites.md`](docs/fa/prerequisites.md).

Upgrade, Repair, Modify and Uninstall all run from **Settings → Apps → AURION**
and use the same branded wizard. Your settings, trading history, licence state
and trained models survive every upgrade, and uninstall keeps them unless you
tick the box that says otherwise.

Building the MSI, silent-install switches, logging and the release checklist:
[`installer/README.md`](installer/README.md).

The key server (`store/`) and the owner tooling (`admin/`) are hosted separately
and are deliberately not part of the MSI.

## VS Code

`Ctrl+Shift+P` → **Tasks: Run Task** — update from GitHub, build the MSI, start
and stop the app, run the suites. `Ctrl+Shift+B` builds the MSI.
Defined in [`.vscode/tasks.json`](.vscode/tasks.json); the raw commands, with
the three things that catch people out on the first pull, are written up in
Persian in [`docs/fa/vscode.md`](docs/fa/vscode.md).

## Windows — running from the source tree

Copy the **full** tree to `D:\aurion` (not nested `D:\aurion\aurion`).

| When | What to run |
|---|---|
| First time | Install **Python 3.10 or newer** + **Node.js 18-30**, `pip install -r engine\requirements.txt`, then `npm install` in `backend\` — or just run `start-aurion.cmd` and let it do all of that for you |
| Every later day | **`start-aurion.cmd`** |
| Stop | **`stop-aurion.cmd`** |

`start-aurion.cmd` checks the prerequisites — and, if any are missing, hands over to the same setup window the installer uses rather than leaving you with an error — waits for `/api/health` before opening the browser, and runs engine + desk **hidden**. Logs live inside the dashboard (**Terminal**).

Python must be **3.10 or newer**, including the current release. `engine/requirements.txt` selects the right NumPy for the machine with environment markers: an x86 CPU older than the x86-64-v2 baseline still gets `numpy==1.26.4` (the last wheel that runs on it, and the reason the old 3.12 ceiling existed), while every other architecture takes the current release and any Python. Node **18 to 30** is fine, including **26**.

Desk: `http://127.0.0.1:8080`  

First launch creates the administrator. There is no factory password.

## Linux / macOS host (desk only)

```bash
cd aurion
bash scripts/setup.sh
bash scripts/start.sh
```

Execution still needs a Windows/VPS MetaTrader 5 terminal with AurionBridge attached.

## From a clone — the short version

Two processes, no build step. The engine owns MT5, the AI and the strategies;
the desk serves `apps/web` and proxies the engine.

```bash
git clone https://github.com/AxiaSoft/AURION.git && cd AURION

python3 -m venv .venv && . .venv/bin/activate     # Python 3.10 or newer
pip install -r engine/requirements.txt
npm install && npm --prefix backend install

python engine/main.py --host 127.0.0.1 --port 18765 &   # engine
node backend/src/index.js                               # desk → http://127.0.0.1:8080
```

First launch creates the administrator. There is no factory password.

### Configuration

Everything is optional and documented in [`.env.example`](.env.example). The
two that matter most:

| Variable | What it does |
|---|---|
| `AURION_DATA_DIR` | Move everything written at runtime (databases, JWT secret, logs, exports, licence state) out of the source tree. Honoured by the desk **and** the engine. |
| `AURION_FRAME_ANCESTORS` / `AURION_ALLOWED_ORIGINS` | Required to run behind a reverse proxy. The desk is a local application by default: it refuses to be framed and accepts CORS only from loopback. |

### Tests

```bash
npm test                              # JS: syntax, chart/theme units, static guards, jsdom render, demo
pytest engine/tests -q                # engine: 160 tests
node scripts/check-lang.mjs           # en / fa / ar key parity
npm --prefix store/keyserver test     # key server + Ed25519 parity with the engine
```

All four are wired into a GitHub Actions pipeline — [`.github/ci-workflow.yml`](.github/ci-workflow.yml). It ships parked next to the workflows directory rather than inside it; [`.github/README.md`](.github/README.md) has the one command that activates it.

## MetaTrader 5

Compile `engine/ea/AurionBridge.mq5` with **F7**. Version must be **1.33**. Attach it to every chart you want on the desk. AutoTrading green. Not Strategy Tester.

WebRequest is optional. If you want HTTP too, allow-list:

- `127.0.0.1`
- `http://127.0.0.1`
- `http://127.0.0.1:18765`

## Documentation

Interactive three-language guides inside the desk:

- `/guide.html` — how the robot trades
- `/guide-backtest.html` — backtest

Markdown (each topic in EN / AR — this tree has no `docs/fa/`; the Persian
guides ship inside the desk as `apps/web/guide*.html`):

| Topic | EN | AR |
|---|---|---|
| Installation | [docs/en/01-installation.md](docs/en/01-installation.md) | [docs/ar/01-installation.md](docs/ar/01-installation.md) |
| System setup | [docs/en/02-system-setup.md](docs/en/02-system-setup.md) | [docs/ar/02-system-setup.md](docs/ar/02-system-setup.md) |
| Troubleshooting | — | [docs/ar/03-troubleshooting.md](docs/ar/03-troubleshooting.md) |
| User manual | — | [docs/ar/04-user-manual.md](docs/ar/04-user-manual.md) |
| Advanced | — | [docs/ar/05-advanced.md](docs/ar/05-advanced.md) |

Store and admin documentation:
[`admin/`](admin/README.md), [`store/`](store/README.md).

## Windows only

AURION is a Windows desk. There is no Android app, APK, Flutter project, or Android SDK in this tree. The official MetaTrader 5 **mobile** application cannot host Expert Advisors and has no public trade API. Execution always happens on the Windows / VPS terminal where `AurionBridge.mq5` (or the official Python API) is running.

## Licence

Private desk software. Use on accounts you are authorised to trade. Prop-firm compatibility means the rules engine can enforce typical challenge constraints — it does not replace the firm’s own legal terms.

## Licensing (product key + key server)

AURION runs in **freemium** mode until a product key is activated:

- **Key gate on boot** — no username/password. Premium machines never see the key screen; freemium/expired machines meet it every start and can continue free with *“I don’t have a key”*.
- **Freemium mode** keeps live trading, the desk and the built-in strategies. **Prop profiles, scalping style and custom strategy upload are locked** (enforced server-side in the engine, not just in the UI).
- **Premium** — activate a key once (online, one-time): it binds to the machine, the plan (۱/۳/۶/۱۲ months) starts at first activation and the desk shows the type, plan, expiry and days left in the **Account upgrade** page and the sidebar footer (logo + copyright year follows the UI language: Gregorian / شمسی / هجری).
- **Lost key / reinstall / new PC** — keys are single-use. The customer gets a **free replacement** from the store website (old key dies), or re-activates the same key when the machine fingerprint still matches.
- **Key server** — the standalone issuer lives in [`store/keyserver/`](store/keyserver/README.md) (own app + sample store + ZarinPal). It is NOT part of the desk: register with Gmail or Iranian mobile + password → OTP verification at first login → anti-bot captcha → pay → key. Admin (owner) mints/revokes keys with `ADMIN_TOKEN`.

Connect the desk to your key server via env or `config/aurion.json → license`:

```
AURION_KEYSERVER_URL=https://your-keyserver
AURION_STORE_URL=https://your-keyserver
```
