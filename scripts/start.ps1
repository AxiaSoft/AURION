# Start AURION on Windows. Requires CPython 3.10, 3.11 or 3.12 (not 3.13/3.14).
#   powershell -ExecutionPolicy Bypass -File D:\aurion\scripts\start.ps1

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$env:PYTHONUNBUFFERED = "1"
$env:AURION_HOST = "0.0.0.0"
# Deliberately NOT setting AURION_PORT.
#
# An explicit AURION_PORT means "this port and no other" - correct for a
# person who names one, wrong for a script naming it on the user's
# behalf. Setting it here brought back the fault the desk was just
# taught to avoid: a machine whose 8080 belongs to another program
# (Adobe Connect, in the report) refused to start instead of stepping
# onto the next free port. The desk's own default is 8080 anyway.
$env:PIP_REQUIRE_HASHES = "0"
$env:PIP_NO_CACHE_DIR = "1"

function Get-PyExe {
  param([string]$Spec)
  try {
    $out = & py "-$Spec" -c "import sys; print(sys.executable)" 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) { return ([string]$out).Trim() }
  } catch { }
  return $null
}

function Get-AurionPython {
  if ($env:AURION_PYTHON -and (Test-Path -LiteralPath $env:AURION_PYTHON)) {
    return $env:AURION_PYTHON
  }

  # AURION's own interpreter first, exactly as start-aurion.cmd and
  # provision.ps1 do.
  #
  # This script used to go straight to `py -3.12` and then to whatever
  # `python` was, which on an installed machine is a different interpreter
  # from the one the desk runs on - so "installing the engine's packages"
  # here filled somebody else's site-packages, and the engine started by the
  # shortcut still could not import them.
  $mine = Join-Path $Root "runtime\python\python.exe"
  if (Test-Path -LiteralPath $mine) { return $mine }

  foreach ($ver in @("3.12", "3.11", "3.10")) {
    $exe = Get-PyExe $ver
    if ($exe) { return $exe }
  }
  $fallback = Get-Command python -ErrorAction SilentlyContinue
  # %LOCALAPPDATA%\Microsoft\WindowsApps\python.exe is an app execution
  # alias, not an interpreter: it opens the Store, or writes packages where
  # site-packages will never look.
  if ($fallback -and $fallback.Source -notlike "*\WindowsApps\*") { return $fallback.Source }
  return $null
}

function Assert-Ok {
  param([string]$What)
  if ($LASTEXITCODE -ne 0) { throw $What }
}

$Py = Get-AurionPython
if (-not $Py) {
  Write-Host "AURION needs Python 3.10 / 3.11 / 3.12."
  exit 1
}

$verLine = & $Py -c "import sys; print(str(sys.version_info[0]) + '.' + str(sys.version_info[1]))"
$verLine = ([string]$verLine).Trim()
$parts = $verLine.Split(".")
$major = [int]$parts[0]
$minor = [int]$parts[1]
Write-Host "AURION using $Py  (Python $verLine)"

if ($major -ne 3 -or $minor -lt 10 -or $minor -gt 12) {
  Write-Host "This interpreter is Python $verLine. Use 3.12."
  exit 1
}

# The wheels an installed copy carries. Preferring them costs a directory
# test and means a machine with the bundle never contacts PyPI, even when a
# package has to be put back after being deleted. On a development checkout
# there is no vendor\ folder, the list is empty, and pip goes to PyPI exactly
# as it always did.
$wheelDir = Join-Path $Root "vendor\wheels"
$fromBundle = @()
if (Test-Path -LiteralPath $wheelDir) { $fromBundle = @("--find-links", $wheelDir) }

Write-Host "AURION: checking NumPy..."
$npOut = & $Py -c "import numpy; print(numpy.__version__)" 2>&1 | Out-String
$npBad = ($LASTEXITCODE -ne 0) -or ($npOut -match "X86_V2|baseline optimizations") -or ($npOut -notmatch "1\.26\.")
if ($npBad) {
  Write-Host "Installing numpy==1.26.4 (ignore pip cache / hash leftovers)..."
  & $Py -m pip install --disable-pip-version-check --no-cache-dir --upgrade pip
  & $Py -m pip cache purge
  & $Py -m pip install --disable-pip-version-check --no-cache-dir --no-deps --only-binary=:all: @fromBundle numpy==1.26.4
  Assert-Ok "numpy wheel install failed"
}

Write-Host "AURION: installing engine packages..."
# --only-binary=:all:, the same flag the numpy line above already uses. pip
# has no --ignore-scripts, so a source distribution's setup.py runs as the
# trader; this is the one call that fetches the whole requirements file from
# a network index, and it was the one without the flag. The asymmetry inside
# this file was the finding, not the absence in general.
& $Py -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: @fromBundle -r (Join-Path $Root "engine\requirements.txt")
Assert-Ok "pip install -r engine\requirements.txt failed"
& $Py -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: @fromBundle "MetaTrader5>=5.0.4874"
if ($LASTEXITCODE -ne 0) {
  Write-Host "MetaTrader5 package skipped (install it later on the MT5 machine)."
}

& $Py -c "import numpy, pandas, sklearn, fastapi, uvicorn; print('py-stack', numpy.__version__, 'ok')"
Assert-Ok "Python stack import failed"

if (-not (Test-Path (Join-Path $Root "backend\node_modules\express"))) {
  Write-Host "AURION: installing desk packages..."
  Push-Location (Join-Path $Root "backend")
  # --ignore-scripts: see backend/src/deps.js. Six pure-JavaScript
  # dependencies pinned exactly, so no build step is lost.
  npm install --no-audit --no-fund --no-optional --omit=dev --ignore-scripts
  $npmOk = $LASTEXITCODE
  Pop-Location
  if ($npmOk -ne 0) {
    throw "npm install failed. Run: powershell -ExecutionPolicy Bypass -File .\scripts\fix-npm.ps1"
  }
}

New-Item -ItemType Directory -Force -Path data\exports, data\uploads, data\archive, engine\models | Out-Null

Get-NetTCPConnection -LocalPort 18765,8080 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

New-Item -ItemType Directory -Force -Path (Join-Path $Root "data\logs") | Out-Null
$vbs = Join-Path $Root "scripts\hidden.vbs"
$engineLog = Join-Path $Root "data\logs\engine.log"
$deskLog = Join-Path $Root "data\logs\desk.log"
& cscript //nologo $vbs $Root $engineLog "`"$Py`"" "engine\main.py" "--host" "127.0.0.1" "--port" "18765"
Start-Sleep -Seconds 3
# The customer MSI encrypts backend\src\*.js and places protection.json at
# the application root. Node must enter the generic boot loader first in that
# layout; a development checkout has no marker and keeps the direct source
# entrypoint for normal contributor workflows.
$deskEntry = if (Test-Path -LiteralPath (Join-Path $Root "protection.json")) { "boot.js" } else { "src\index.js" }
& cscript //nologo $vbs (Join-Path $Root "backend") $deskLog "node" $deskEntry
Start-Sleep -Seconds 2

try {
  $deskPort = 8080
  $pf = Join-Path $Root "data\desk-port.txt"
  if (Test-Path $pf) { try { $deskPort = [int] ((Get-Content $pf -Raw).Trim()) } catch { } }
  $h = Invoke-RestMethod -Uri "http://127.0.0.1:$deskPort/api/health" -TimeoutSec 4
  Write-Host ("health backend={0} engine={1}" -f $h.backend, $h.engine)
} catch {
  Write-Host "Desk did not answer yet. Open the minimized python/node windows for the real error."
}

$deskPort = 8080
$pf = Join-Path $Root "data\desk-port.txt"
if (Test-Path $pf) { try { $deskPort = [int] ((Get-Content $pf -Raw).Trim()) } catch { } }
Start-Process "http://127.0.0.1:$deskPort"
Write-Host "AURION desk  http://127.0.0.1:$deskPort"
Write-Host "Engine       http://127.0.0.1:18765"
