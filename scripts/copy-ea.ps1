# Copy the AURION experts into every local MetaTrader 5 Experts\Aurion folder.
#
# This runs on every start, and again right after an update that changed the
# experts. It is the only half of "update everything together" that software
# can do on its own: the files land next to the terminal, but only the person
# at MetaTrader can press F7 and re-attach the expert to the chart.
#
# So it also leaves a receipt in data\ea-install.json - which version was
# copied, when, and into which terminals - and the desk reads that back on
# the Expert Advisors card. Without the receipt the user has no way to tell
# "the new file is waiting for you" from "nothing happened".
$Root = Split-Path -Parent $PSScriptRoot
$eaDir = Join-Path $Root "engine\ea"

# Protected releases ship compiled MetaEditor bytecode (.ex5), not readable
# .mq5 source. A checkout deliberately has only the source, so it remains a
# useful developer experience and keeps the existing F7 workflow. Prefer the
# protected artifact whenever it exists.
$src = Join-Path $eaDir "AurionBridge.ex5"
if (-not (Test-Path $src)) { $src = Join-Path $eaDir "AurionBridge.mq5" }
if (-not (Test-Path $src)) { exit 0 }
if (-not $env:APPDATA) { exit 0 }
$mq = Join-Path $env:APPDATA "MetaQuotes\Terminal"
if (-not (Test-Path $mq)) { exit 0 }

$version = ""
if ([IO.Path]::GetExtension($src).ToLowerInvariant() -eq ".mq5") {
  # The development copy has source, so the source remains authoritative.
  $match = Select-String -Path $src -Pattern '#property\s+version\s+"([0-9][0-9.]*)"' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($match) { $version = $match.Matches[0].Groups[1].Value }
} else {
  # `.ex5` is binary. The staging step writes this small metadata file from
  # the source it compiled, so the desk can still compare chart and shipped
  # versions without reintroducing source into the product payload.
  try {
    $manifest = Get-Content (Join-Path $eaDir "manifest.json") -Raw | ConvertFrom-Json
    $bridge = @($manifest.experts | Where-Object { $_.id -eq "bridge" }) | Select-Object -First 1
    if ($bridge) { $version = "$($bridge.version)" }
  } catch { }
}

$copied = New-Object System.Collections.ArrayList
$alias = Join-Path $eaDir ("AurionChartAgent" + [IO.Path]::GetExtension($src))

Get-ChildItem $mq -Directory -ErrorAction SilentlyContinue | ForEach-Object {
  $experts = Join-Path $_.FullName "MQL5\Experts"
  if (-not (Test-Path $experts)) { return }
  $destDir = Join-Path $experts "Aurion"
  New-Item -ItemType Directory -Force -Path $destDir | Out-Null
  Copy-Item $src (Join-Path $destDir ([IO.Path]::GetFileName($src))) -Force
  if (Test-Path $alias) { Copy-Item $alias (Join-Path $destDir ([IO.Path]::GetFileName($alias))) -Force }
  [void]$copied.Add($destDir)
}

try {
  $dataDir = Join-Path $Root "data"
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  $receipt = [ordered]@{
    version = $version
    at      = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    folders = @($copied)
  }
  $receipt | ConvertTo-Json -Depth 3 | Set-Content -Path (Join-Path $dataDir "ea-install.json") -Encoding UTF8
} catch { }
