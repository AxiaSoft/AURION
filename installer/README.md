# AURION Installer

A real Windows Installer package (`.msi`) for the AURION desk — branded wizard,
smart upgrades, repair, modify and a branded uninstall flow that Windows itself
invokes from **Settings → Apps**.

```
installer/
├── AURION.wixproj              MSI project (WiX 5 MSBuild SDK)
├── Version.props               ← the ONLY place you bump the version
├── assets/
│   ├── build-assets.py         regenerates the branding from the app's own artwork
│   └── generated/              banner.bmp, dialog.bmp, aurion.ico, wizard glyphs
├── launcher/                   installer-owned helper (AURION-Stop.vbs)
├── window/                     AURION.exe - the WebView2 desk window (C#)
├── src/
│   ├── Variables.wxi           shared constants — no hard-coded paths anywhere else
│   ├── Package.wxs             product, upgrade policy, features, Windows integration
│   ├── Files.wxs               payload harvesting
│   ├── Registry.wxs            the single HKCU key the product owns
│   ├── Shortcuts.wxs           Start Menu / Desktop / uninstall shortcuts
│   ├── Prerequisites.wxs       Python / Node.js / MT5 / previous-version detection
│   ├── Actions.wxs             close-before-touch, opt-in data removal, launch
│   └── ui/
│       ├── AurionUI.wxs        the complete branded wizard (16 dialogs)
│       └── en-us.wxl           every visible string
└── tools/
    ├── build-msi.ps1           one-command build
    ├── fetch-vendor.ps1        downloads + verifies the runtimes to bundle
    ├── prepare-runtime.ps1     Python with the engine's libraries inside it
    ├── stage.ps1               assembles + verifies the payload
    └── check-authoring.py      static lint, runs on any OS
```

---

## Build it

**Requirements:** Windows 10/11, **.NET SDK 6.0+**, **Node.js 18+** (to restore the
desk's production dependencies) and **Python 3.12** (to collect the engine's
wheels — see [What the MSI carries](#what-the-msi-carries)). NuGet pulls the WiX 5
toolset in automatically on the first build.

```powershell
powershell -ExecutionPolicy Bypass -File installer\tools\build-msi.ps1
```

No .NET SDK on the machine? The script offers to install it for you — per-user,
into `%LocalAppData%\Microsoft\dotnet`, with no administrator rights and no
machine-wide change. Just answer **Y**. To skip the question (CI, unattended):

```powershell
powershell -ExecutionPolicy Bypass -File installer\tools\build-msi.ps1 -InstallDotnet
```

The script prints its own revision on the first line. If it does not print one,
you are running a stale copy — refresh the `installer\` folder before anything
else.

> The .NET **Runtime** is not enough: WiX is an MSBuild SDK, and only the **SDK**
> ships MSBuild. The script checks for a real SDK (`dotnet --list-sdks`) and also
> looks in `%ProgramFiles%\dotnet` and `%LocalAppData%\Microsoft\dotnet`, so an
> SDK that is installed but missing from `PATH` is still found.
>
> The first build needs internet access to restore the WiX toolset from
> nuget.org. Later builds work offline from the NuGet cache.

Output:

```
installer\output\AURION-1.0.0-x64.msi
installer\output\AURION-1.0.0-x64.msi.sha256
```

Useful switches:

| Switch | What it does |
|---|---|
| `-Version 1.1.0` | build a version without editing `Version.props` (CI) |
| `-CertThumbprint <hash>` | Authenticode-sign the finished MSI |
| `-SkipNpm` | reuse the staged `node_modules` (local iteration only) |
| `-UnprotectedDevelopmentBuild` | disable release source protection for a local diagnostic only — **never distribute that MSI** |

A Release build protects AURION-owned source in the staged payload by default.
It requires the completed vendor runtime and the two compiled MetaTrader
artifacts (`engine\\ea\\AurionBridge.ex5` and `AurionChartAgent.ex5`). See
[`docs/release-source-protection.md`](../docs/release-source-protection.md)
for the exact process, update rule and the important client-side limits.

Before a build — or from Linux/macOS/CI where WiX cannot run — lint the authoring:

```bash
python installer/tools/check-authoring.py
```

---

## What ends up inside

**Installed:** the Python engine, the Node.js desk API and its production
`node_modules`, the web desk, translations, helper scripts, factory
configuration, and (optionally) the offline docs. In a normal **Release** MSI,
AURION-owned Python, backend JavaScript and browser JavaScript are protected at
rest rather than copied as raw source; the MetaTrader bridge is compiled `.ex5`
bytecode rather than `.mq5` source. The development checkout is intentionally
not transformed. See
[`docs/release-source-protection.md`](../docs/release-source-protection.md).

**Never installed:** `store/` (key server), `admin/` (update server + Telegram
panel), `data/` (databases, logs, exports, `jwt.secret`, licence state) and
`config/aurion.json`. The staging script *fails the build* if any of them, or any
file matching a secret pattern, reaches the payload — see the verification block
at the end of `tools/stage.ps1`.

**Also never installed: the public demo.** `apps/web/demo/` and
`apps/web/js/demo.js` exist so the GitHub Pages build has something to show —
they stand in for the desk API and the engine and serve a canned tape. An
installed copy has both services for real, so shipping the demo would put a
fake tape next to a live one on a trader's machine. Staging drops those files,
strips the `<script src="js/demo.js">` tag out of the installed `index.html`,
and then fails the build if either survives. If you ever rename or reformat
that tag, staging stops with a message telling you so rather than shipping a
desk that 404s on launch.

The key server, the admin key-minting tool and the update panel are hosted
separately, exactly as intended; this MSI is the trader-machine half only.

---

## Design decisions (and why)

**Per-user install, no elevation.** AURION writes into its own tree at runtime —
`data\`, `config\aurion.json`, `engine\models\`. Under `Program Files` that needs
either a loosened ACL or elevation on every launch. So the package installs
per-user into `%LocalAppData%\Programs\AURION` (the user can redirect it, e.g. to
`D:\aurion`), registers under `HKCU`, and asks for no administrator rights at all.

**The application was not modified.** The MSI packages the app as it is. The only
added files are two installer-owned launchers (`AURION-Launch.vbs`,
`AURION-Stop.vbs`) that wrap the app's existing `start-aurion.cmd` /
`stop-aurion.cmd` so shortcuts get a proper icon, a correct working directory and
no console flash.

**Runtimes travel with the MSI.** Python 3.10–3.12 and Node.js 18+ are still
detected with a plain `AppSearch` (so detection is also correct during a silent
install) and shown on a status page, but a release build carries everything a
bare machine needs, so that page usually comes up already green:

* `vendor\runtime-python.zip` — CPython 3.12.7 with **the engine's libraries
  already installed in it** (fastapi, NumPy 1.26.4, SciPy, pandas, scikit-learn,
  uvicorn, MetaTrader5, …) plus the Visual C++ runtime DLLs beside `python.exe`.
  Installing it is one unzip: no python.org bundle, so nothing to queue behind
  Windows Installer, no pip run, no wheel to unpack, nothing that can reach the
  network.
* `vendor\wheels\*.whl` — the same libraries as wheels, for an offline repair.
* `vendor\node-v20.17.0-win-x64.zip` + `SHASUMS256.txt` — Node, checked against
  the vendor's published checksum with no network needed.
* `vendor\MicrosoftEdgeWebview2Setup.exe` — WebView2, Authenticode-verified.
* `vendor\get-pip.py` — pip, carried inside it, for repair on a machine with none.

They are collected on the build machine by `fetch-vendor.ps1` (downloads,
signature and checksum checks) and `prepare-runtime.ps1` (unpacks the embeddable
Python, installs every wheel into it from `vendor\wheels` with `--no-index`, and
proves the result by importing the engine's libraries from it in isolation
before packaging). Both are called by `build-msi.ps1`; nothing needs to be run by
hand.

### Pinning the Node hash

`fetch-vendor.ps1` checks the Node zip against `SHASUMS256.txt` — which it
fetches from the same host, over the same connection, moments earlier.
Whoever can serve a bad zip can serve a matching checksum for it, so that
check catches corruption and nothing else.

The real control is `$NodeZipSha256` near the top of `fetch-vendor.ps1`: a
hash that travels with the source, through code review and git history,
instead of over the wire next to the thing it vouches for. It is **empty on
purpose** — it has to be filled in by a person, from a machine other than the
build machine, or it just pins whatever was served.

To fill it in: open `https://nodejs.org/dist/<version>/SHASUMS256.txt`
somewhere other than the build machine, cross-check it against the published
`SHASUMS256.txt.sig` or simply a second network, and paste the
`node-<version>-win-x64.zip` hash into `$NodeZipSha256`.

While it is empty **the build stops**. To build anyway and accept the weaker
check, pass `-AllowUnpinnedNode` to `build-msi.ps1` or `fetch-vendor.ps1`.
This used to be a warning that scrolled past in a few hundred lines of build
output, which is not a decision anyone makes; now it is one, and it is
recorded in the command line.

Two deliberate constraints shape the rest:

* **Everything that needs the network happens at build time.** A build that
  cannot produce a complete bundle stops rather than shipping an MSI that quietly
  installs libraries on the trader's machine: `stage.ps1` refuses a `vendor\`
  folder without `runtime-python.zip`, and `build-msi.ps1` requires a Python on
  the build machine for the same reason.
* **Nothing is installed from inside the transaction.** Windows Installer's
  `_MSIExecute` mutex forbids a nested install, so provisioning is a separate
  process after `InstallFinalize`: with the full wizard the Finish button starts
  it (`AurionProvisionRuntimes`, published only when the user did *not* tick
  "Start AURION now"); with `/qn`, `/qb` or `/qr` there is no finish page, so it
  runs unconditionally. Short of a Burn bundle this is the supported shape.

Everything is per-user — `%LocalAppData%\Programs\AURION` — so installing AURION
raises no UAC prompt and no administrator rights are needed.

**The one thing that can still need the network.** WebView2 is a Windows
component, not something AURION can ship in a signed installer of its own: it is
included in Windows 11 and was delivered to eligible Windows 10 machines by Edge.
Microsoft's `MicrosoftEdgeWebview2Setup.exe` — the artifact bundled here — is a
bootstrapper that downloads the runtime when the machine does not already have
it. On Windows 11, and on any Windows 10 that has had Edge, nothing is
downloaded. On a Windows 10 image that has never had it and has no network, the
desk window cannot open: install Microsoft's **Evergreen Standalone Installer
(x64)** once on that machine, or bake it into the image. The engine and the desk
API are unaffected — they run without WebView2, and the desk can be used in a
browser.

**Building without the bundle.** `-NoBundle` skips the vendored runtimes entirely
(the setup window then downloads from python.org and nodejs.org on the target
machine, as it did originally), `-SkipWheels` skips the wheel collection and the
prepared runtime, and `stage.ps1 -AllowIncompleteVendor` lets a deliberately
incomplete `vendor\` through. All three produce an installer that needs the
network; none of them is a release build.

**Config survives upgrades by construction.** Only `config/aurion.factory.json`
ships. The engine creates `config/aurion.json` from it on first run
(`ensure_config()` in `engine/aurion/config.py`), so no installer transaction ever
owns — or can overwrite — the trader's live settings.

**Stable identity.** `UpgradeCode` is frozen in `Version.props` for the life of
the product. `ProductCode` is regenerated per build, which is what Windows
Installer *requires* for major upgrades; the UpgradeCode is what keeps a single
Apps & Features entry across versions.

**The desk opens in its own window, with no browser involved.** AURION's UI is
a local web app, but a trading desk has to look and behave like an application.
`AURION.exe` (sources in `installer/window/`) is a small WinForms host built on
**WebView2**: its own title bar, taskbar button and icon, no address bar, no
tabs, and no dependency on which browser is installed or which one is default.

It is published **self-contained**, so the trader's machine needs no .NET
runtime. It contains no application logic whatsoever: it runs the application's
own `start-aurion.cmd`, waits for `/api/health`, and then shows the desk.

| Choice | Value | Why |
|---|---|---|
| Opening size | 1270 x 720, centred | a window, never maximised - traders keep the desk beside MetaTrader |
| Later runs | the size and position the user left | stored in `%LocalAppData%\AxiaSoft\AURION\window.txt`; a position on an unplugged monitor is ignored rather than hiding the window |
| Web profile | `%LocalAppData%\AxiaSoft\AURION\Window` | the user's own browser profile, tabs, sign-ins and extensions are never touched |
| External links | handed to the default browser | the desk is an application, not a place to browse from |
| Second launch | raises the existing window | a mutex, so a second double-click never starts a second stack |
| DPI | PerMonitorV2 | stays crisp when dragged to a monitor with a different scale |
| Uninstall | `AurionCleanWindowProfile` removes the profile folder | it is installer-owned |

**WebView2 runtime.** WebView2 is a Windows component, not a browser: it ships
with Windows 11 and reaches Windows 10 through Edge servicing, so in practice
it is already there. If it is genuinely missing, the window says so plainly and
falls back to opening the desk in the default browser, so the trader is never
stuck.

**The one change made to the application.** `start-aurion.cmd` ended by opening
a browser tab. With the desk already hosted in `AURION.exe` that tab is a
duplicate, so the two `start "" "http://..."` lines are now guarded by
`if not defined AURION_NO_BROWSER`, and `AURION.exe` sets that variable. Running
`start-aurion.cmd` by hand behaves exactly as it always did. This is the only
edit to the application in the whole installer project, and it is one condition
on two lines - everything else is additive.

**ICE validation stays on, with five documented suppressions.** The build runs
the full ICE suite (`PedanticBuild`), and `AURION.wixproj` suppresses exactly
five checks, each with its reason written next to it. Four of the five exist
because ICE rules assume a *per-machine* package, and this one is per-user:

| ICE | Why it fires here | Why suppressing it is safe |
|---|---|---|
| ICE38 | components install into the user profile without an HKCU keypath | in a per-user package every component already belongs to the installing user; file keypaths are correct and give real per-file self-repair |
| ICE64 | profile directories are not in the `RemoveFile` table | that rule protects *other* users' profiles in a per-machine install; Windows Installer removes the directories it created here, and `AurionCleanGenerated` sweeps runtime leftovers |
| ICE91 | installing to `LocalAppData` | that is the design (no elevation) |
| ICE69 | formatted paths crossing components | all inside our own install folder |
| ICE61 | `AllowSameVersionUpgrades` | deliberate, so re-installing the same build works |

Do not add suppressions casually: an ICE that fires for a reason not in that
table is a real bug. Uninstall cleanliness in particular is verified by an
actual install/uninstall test, not by ICE64.

---

## Wizard flows

```
Install    Welcome → Environment → Location → Options → Ready → Progress → Finish
Upgrade    Welcome → Environment → Options → Ready → Progress → Finish
           (location is reused; the old version is named on screen)
Repair     Maintenance → Ready → Progress → Finish
Modify     Maintenance → Components → Ready → Progress → Finish
Uninstall  Maintenance → Remove confirmation → Ready → Progress → Finish
```

`Settings → Apps → AURION → Uninstall` runs `msiexec /x {ProductCode}` at full UI
level, so it enters the same branded set at the Maintenance page — no generic
Windows uninstall box. The Start Menu "Uninstall AURION" shortcut calls exactly
the same command.

**Running app.** Before any file is touched (upgrade, repair, uninstall) a
deferred action runs the product's own `stop-aurion.cmd` and waits for it.
Anything still holding a file falls through to the branded **Files in use** /
Restart Manager pages rather than a sharing-violation error.

**User data on uninstall.** The branded uninstaller asks an explicit either/or:
**Keep my licence** leaves only `data\license` and removes settings, history,
exports, strategies, runtimes and all program files; **Remove everything**
removes the entire install root including the licence. The full-wipe custom
action runs from `System32` after Windows Installer's component removal, and the
temporary branded uninstaller repeats the root sweep after `msiexec` exits, so
an unregistered generated file cannot leave the root behind.

---

## Upgrades and downgrades

| Situation | Behaviour |
|---|---|
| Newer version over older | Major upgrade: old product removed, new installed, one ARP entry, data kept, obsolete files gone |
| Same version again | Repairs in place (`AllowSameVersionUpgrades`) |
| Older over newer | Refused with a plain-language message; the newer install is untouched |
| Different folder chosen on upgrade | The previous folder is pre-filled and reused — the desk never silently moves |

---

## Silent / managed installs

Every wizard choice is a public property, so the MSI is fully scriptable:

```powershell
# silent install, desktop shortcut on, custom folder
msiexec /i AURION-1.0.0-x64.msi /qn INSTALLFOLDER="D:\aurion" AURION_WANT_DESKTOP=yes

# silent uninstall, keep the trader's data (default)
msiexec /x AURION-1.0.0-x64.msi /qn

# silent uninstall, remove the entire installation including the licence
msiexec /x AURION-1.0.0-x64.msi /qn AURION_REMOVE_DATA=all

# administrative install (extract the payload to a share)
msiexec /a AURION-1.0.0-x64.msi TARGETDIR=\\server\software\aurion
```

| Property | Values | Default |
|---|---|---|
| `INSTALLFOLDER` | any path | `%LocalAppData%\Programs\AURION` |
| `AURION_WANT_STARTMENU` | `yes` / omit | `yes` |
| `AURION_WANT_DESKTOP` | `yes` / omit | off |
| `AURION_LAUNCH_AFTER` | `yes` / omit | `yes` (finish page only; silent installs never launch) |
| `AURION_REMOVE_DATA` | `all` / omit | off — direct silent uninstall keeps user data; the branded interactive uninstaller offers **Keep licence only** |
| `AURION_SKIP_PROVISION` | `1` / omit | off — missing runtimes are installed |

> Conditions treat *any* non-empty string as true, which is why these are `yes`
> or absent — never `0`. `AURION_SKIP_PROVISION` is the one exception: it is
> compared against the literal `1`, so that the obvious-looking
> `AURION_SKIP_PROVISION=0` cannot silently mean "yes, skip".

---

## Logging and troubleshooting

`MsiLogging` is baked into the package, so **every** install writes
`%TEMP%\MSI*.LOG` even when the user just double-clicks. For a targeted log:

```powershell
msiexec /i AURION-1.0.0-x64.msi /l*v "%TEMP%\aurion-install.log"
msiexec /x AURION-1.0.0-x64.msi /l*v "%TEMP%\aurion-uninstall.log"
```

Read the log from the bottom: search for `Return value 3` — the action just above
it is the one that failed.

| Symptom | Where to look |
|---|---|
| Build fails | `installer\output\build.binlog`, open with <https://msbuildlog.com> |
| "Payload rejected" | `stage.ps1` found a secret, a hosted-service folder, or the web demo in the payload |
| "index.html no longer loads js/demo.js" | the demo script tag was renamed or reformatted; update the strip in `stage.ps1` |
| Install rolls back | `Return value 3` in the MSI log |
| Desk will not start after install | `data\logs\engine.log` and `data\logs\desk.log` in the install folder |
| Wizard says a runtime is missing | Nothing to do — setup installs it when you click Finish. To redo it later: `AURION.exe --setup` |
| Provisioning failed or was skipped | `data\logs\setup.log` in the install folder. Re-run `AURION.exe --setup`; it only touches what is still missing |
| Window says the engine's Python libraries are missing | `data\logs\setup.log` — pip's own output is there, line by line — then `scripts\fix-numpy.ps1` |
| pip cannot reach PyPI (proxy, filter, no route) | should not happen on a bundled build — the libraries arrive installed in `vendor\runtime-python.zip`. Otherwise: `AURION_PIP_INDEX_URL` for a mirror, or `vendor\wheels` with `scripts\fix-numpy.ps1 -Offline` |
| `vendor\ is missing runtime-python.zip` while building | `fetch-vendor.ps1` did not finish, or the machine has no Python. Run it directly to see why; `-NoBundle` builds an installer that downloads instead |
| `msvcp140.dll could not be found` while building | Install the Microsoft Visual C++ 2015-2022 Redistributable (x64) on the build machine, or point `prepare-runtime.ps1 -VcRuntimeDir` at a folder that has it |
| Setup stopped and said nothing | It no longer can: every unexpected stop writes `SETUP STOPPED: <reason>` to `data\logs\setup.log` and exits non-zero |

Exit codes are the standard Windows Installer ones: `0` success, `1602` user
cancelled, `1603` fatal error, `1618` another install in progress, `1638` a
different version is already installed.

### When the engine's libraries will not install

The engine runs on the Python inside the installation (`runtime\python`), so
"the libraries are missing" is about *that* interpreter — not the machine's.
Three things can install them, and all three look for the same one:

| Entry point | When it runs |
|---|---|
| `AURION.exe` (the window) | Automatically, before the desk is started, every launch |
| `scripts\provision.ps1` | Unattended, from `start-aurion.cmd`, when something is missing |
| `scripts\fix-numpy.ps1` | By hand, when the first two could not finish |

All three set pip up first if the interpreter has none (the embeddable build
ships without it), install `engine\requirements.txt`, and then **prove it by
importing** — a library that installs but will not import is reported as a
failure, not as success.

A machine that cannot reach `pypi.org` is the one case none of them can solve
on its own. Two ways out, in order of how little they need:

```powershell
# an index this machine can reach
setx AURION_PIP_INDEX_URL https://<mirror>/simple

# or no network at all: copy wheels from a build machine, then
powershell -ExecutionPolicy Bypass -File scripts\fix-numpy.ps1 -Offline
```

`-Wheels <folder>` points the last one at any folder of `.whl` files.

---

## Shipping a new version

1. Bump `AurionVersion` in `installer/Version.props` (three numeric fields —
   Windows Installer ignores a fourth). **Never touch `AurionUpgradeCode`.**
2. `powershell -File installer\tools\build-msi.ps1 -CertThumbprint <hash>`
3. Test the three paths on a machine that already has the previous version:
   upgrade, then repair, then uninstall.
4. Publish the MSI and its `.sha256`.

Adding files to the app needs no installer change — `stage.ps1` copies the tree
and WiX harvests it. Only a *new top-level folder* needs a line in `stage.ps1`.

**Re-branding:** drop new files into `assets/generated/` (banner `493×58`,
dialog `493×312`, both 24-bit BMP) or edit `assets/build-assets.py` and re-run it.
No `.wxs` file references an image by path.

**Another language:** copy `src/ui/en-us.wxl` to e.g. `fa-ir.wxl`, translate the
values, add the culture to `<Cultures>` in `AURION.wixproj`. Right-to-left
cultures also need `RightToLeft="yes"` on the `<Dialog>` elements — the desk
itself is already fully trilingual, so this only affects setup.
