# Windows release source protection

## What this protects

A **Release** MSI now stages a protected application by default. The Git
checkout stays normal, reviewable source; the transform happens only in
`installer/tools/stage.ps1`, after the release tree has been copied.

| Payload | Release representation |
|---|---|
| `backend/src/*.js` | AES-256-GCM ciphertext under the original filename; `backend/boot.js` is a small generic CommonJS decrypting loader. |
| `apps/web/js/*.js`, `sw.js` | AES-256-GCM ciphertext as `*.sealed`; the local desk backend decrypts a script only when the local WebView asks to execute it. |
| `engine/aurion/**/*.py`, `engine/main.py`, `backend/src/access_db.py` | Fernet-encrypted files in `engine/.sealed`; generic Python entrypoints/importer decrypt them in memory. |
| Shipped `engine/strategies/**/*.py` template/examples | Fernet-encrypted resources under `engine/.sealed/resources/strategies`. The desk decrypts the template only when a trader explicitly requests a starting copy for their own strategy. |
| `engine/ea/*.mq5` | **Never staged in a protected build.** The release carries the MetaEditor-produced `AurionBridge.ex5` and `AurionChartAgent.ex5`, with a small version manifest. |

The stage gate checks that raw vendor engine/strategy Python, browser JavaScript
and MetaTrader source did not survive. It also removes web test/check files
from every MSI, protected or otherwise. `protection.json` records that a tree
is sealed.

A trader's own uploaded strategies and indicators are intentionally different:
they are created, edited and executed as source beneath the customer data area
(for example `data\\strategies`). They are not AURION vendor payload and must
remain readable to their owner; source protection must never absorb or replace
them during an install or update.

## An important, honest limit

This is **source protection at rest**, not a claim of impossible client-side
secrecy. A program that runs on a customer's machine must eventually decrypt
or execute its code. A customer controlling that machine can inspect memory,
hook a loader or record the browser response. The browser UI in particular
must become JavaScript before Chromium can execute it.

Therefore:

* this prevents plain source files from being copied out of an installed
  AURION directory;
* it raises the work needed to casually inspect or alter the product;
* it **does not** make customer-side code a suitable place for server signing
  keys, bot tokens, payment credentials or algorithms that must be truly
  secret. Keep those operations on a service you control.

The generic loaders carry their per-build keys because they have to run
locally. Do not mistake those keys for secret-management infrastructure.

## Build a protected MSI

A normal release command is protected:

```powershell
powershell -ExecutionPolicy Bypass -File installer\tools\build-msi.ps1
```

It requires the complete vendor bundle. `-NoBundle`, `-SkipWheels` and
`-SkipRuntime` are deliberately refused for a protected release because the
Python importer requires `cryptography` on its first launch.

Before the command, build both MetaTrader experts in **MetaEditor on the
Windows release machine** and place the compiled artifacts beside their source:

```text
engine\ea\AurionBridge.ex5
engine\ea\AurionChartAgent.ex5
```

The build stops if either is missing. That is intentional: silently falling
back to shipping a `.mq5` file would defeat the protection policy. The staging
step reads the version from the reviewed `.mq5` source and writes
`engine\ea\manifest.json` beside the `.ex5` files, so the desk can continue to
compare the attached expert version without exposing the source.

`-UnprotectedDevelopmentBuild` exists only to diagnose a build/runtime issue:

```powershell
powershell -ExecutionPolicy Bypass -File installer\tools\build-msi.ps1 `
  -UnprotectedDevelopmentBuild
```

It prints a warning. It must never be used for an MSI supplied to a customer.
A Debug build is also unprotected by default.

## Updates

The previous in-app update path fetches individual source files directly from
GitHub. Applying that update over a sealed tree would recreate raw source
files, so a protected release rejects it with
`protected_build_requires_msi`.

Publish the next **signed protected MSI** instead. Windows Installer's existing
major-upgrade path replaces the sealed payload while preserving `data\license`
during an upgrade. Bump `installer/Version.props` for every public release and
ship `AURION-Setup.exe` beside its matching MSI.

## Uninstall contract

The branded uninstaller now has exactly two explicit outcomes:

* **Keep my licence** — the temporary uninstaller removes every install-root
  child and every `data` child except `data\license`. Settings, databases,
  history, exports, custom strategies, runtimes and executable files are gone.
* **Remove everything** — the MSI and the temporary uninstaller both remove the
  entire install root. The second sweep is necessary because Windows Installer
  intentionally only removes components it owns; an old updater or generated
  file must not leave the root behind.

The temporary copy is important: `AURION-Uninstall.exe` relaunches from `%TEMP%`
before removal, so it never prevents deletion by holding its own installed file
open. A silent full wipe is available with:

```powershell
msiexec /x AURION-x64.msi /qn AURION_REMOVE_DATA=all
```
