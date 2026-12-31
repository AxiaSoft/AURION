<#
.SYNOPSIS
    Builds the exact file tree that the AURION MSI will ship.

.DESCRIPTION
    Windows Installer packages what it is given, so the payload is assembled
    here - deliberately, file by file - instead of pointing WiX at the source
    tree and hoping. That keeps three classes of file out of every release:

      secrets      data\jwt.secret, data\license\*, data\*.db, logs, exports
      foreign apps store\  (key server)  and  admin\  (update server, panel)
                   both of which are hosted separately and must never be
                   installed on a trader's machine
      build waste  .git, __pycache__, *.pyc, node_modules dev dependencies

    Layout produced:

      stage\app\        -> INSTALLFOLDER
      stage\docs\       -> INSTALLFOLDER   (Documentation feature)
      stage\launcher\   -> INSTALLFOLDER   (installer-owned .vbs helpers)

.PARAMETER SkipNpm
    Reuse an existing stage\app\backend\node_modules instead of running
    "npm ci --omit=dev". Only for fast local iteration - never for a release.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File installer\tools\stage.ps1
#>
[CmdletBinding()]
param(
    [string] $Root  = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path,
    [string] $Stage = (Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")).Path "stage"),
    [switch] $SkipNpm,
    [switch] $AllowIncompleteVendor,
    # Release-only transform: no raw AURION Node/Python/browser source in the
    # staged app. It needs the bundled Python runtime and compiled MT5 experts.
    [switch] $ProtectSources
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Say([string] $msg, [string] $colour = "Gray") { Write-Host "  $msg" -ForegroundColor $colour }

function Copy-Tree {
    param(
        [Parameter(Mandatory)] [string] $From,
        [Parameter(Mandatory)] [string] $To,
        [string[]] $ExcludeDirs  = @(),
        [string[]] $ExcludeFiles = @()
    )
    if (-not (Test-Path $From)) { throw "Source missing: $From" }
    New-Item -ItemType Directory -Force -Path $To | Out-Null

    # Both separators, deliberately. PowerShell runs on Linux too - the CI
    # runner and the phone build both stage from there - and on Linux a
    # backslash is an ordinary character in a filename, not a separator.
    $seps = [char[]]@('\', '/')
    $fromFull = (Resolve-Path $From).Path.TrimEnd($seps)
    Get-ChildItem -Path $From -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($fromFull.Length).TrimStart($seps)
        $parts = $rel.Split($seps, [StringSplitOptions]::RemoveEmptyEntries)

        foreach ($bad in $ExcludeDirs) {
            if ($parts -contains $bad) { return }
        }
        foreach ($pattern in $ExcludeFiles) {
            if ($_.Name -like $pattern) { return }
        }

        $target = Join-Path $To $rel
        $dir = Split-Path $target -Parent
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        Copy-Item -LiteralPath $_.FullName -Destination $target -Force
    }
}

$appDir      = Join-Path $Stage "app"
$docsDir     = Join-Path $Stage "docs"
$launcherDir = Join-Path $Stage "launcher"

Write-Host ""
Write-Host "AURION payload staging" -ForegroundColor Cyan
Write-Host "  source $Root"
Write-Host "  stage  $Stage"
Write-Host ""

# ---------------------------------------------------------------------------
# 0. Clean slate. A stale stage folder is how ghost files get shipped.
# ---------------------------------------------------------------------------
if (Test-Path $Stage) {
    Say "cleaning previous stage"
    Remove-Item -LiteralPath $Stage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $appDir, $docsDir, $launcherDir | Out-Null

$noPy = @("__pycache__", ".pytest_cache", ".mypy_cache")

# ---------------------------------------------------------------------------
# 1. Python engine
# ---------------------------------------------------------------------------
Say "engine\"
$engineExcludeFiles = @("*.pyc", "*.pyo", "a.txt")
if ($ProtectSources) {
    # The protected release is allowed to contain MetaEditor bytecode only.
    # Stage writes a manifest for the two .ex5 files below; a raw .mq5 in a
    # customer installation would defeat the entire source-protection mode.
    $engineExcludeFiles += "*.mq5"
}
Copy-Tree -From (Join-Path $Root "engine") -To (Join-Path $appDir "engine") `
          -ExcludeDirs ($noPy + @("models", "tests")) `
          -ExcludeFiles $engineExcludeFiles

# ---------------------------------------------------------------------------
# 2. Node.js desk API  (+ production dependencies)
# ---------------------------------------------------------------------------
Say "backend\src"
Copy-Tree -From (Join-Path $Root "backend/src") -To (Join-Path $appDir "backend/src") `
          -ExcludeDirs $noPy -ExcludeFiles @("*.pyc")
Copy-Item (Join-Path $Root "backend/package.json")      (Join-Path $appDir "backend") -Force
Copy-Item (Join-Path $Root "backend/package-lock.json") (Join-Path $appDir "backend") -Force

if ($SkipNpm) {
    Say "npm install skipped (-SkipNpm)" "Yellow"
} else {
    Say "npm ci --omit=dev  (production dependencies only)"
    Push-Location (Join-Path $appDir "backend")
    # npm reports progress on stderr even when it succeeds. Merging that into
    # the pipeline while $ErrorActionPreference is 'Stop' would abort the build
    # on a perfectly good install, so native output is relaxed just here.
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        # --ignore-scripts: the staged node_modules is what ships, so a
        # lifecycle script here runs on the build machine AND decides what
        # goes in the package. backend/src/deps.js makes the same call for
        # the same six pure-JavaScript dependencies.
        & npm ci --omit=dev --no-audit --no-fund --ignore-scripts 2>&1 | ForEach-Object { Write-Verbose "$_" }
        if ($LASTEXITCODE -ne 0) {
            throw "npm ci failed with exit code $LASTEXITCODE. Run it by hand in $((Get-Location).Path) to see why."
        }
    } finally {
        $ErrorActionPreference = $previousEap
        Pop-Location
    }

    # npm leaves caches and native build leftovers behind; they bloat the CAB
    # and are never needed at runtime.
    Get-ChildItem (Join-Path $appDir "backend/node_modules") -Recurse -Force -Directory `
        -Include ".cache", ".bin.cache", "test", "tests", "__tests__", ".github" -ErrorAction SilentlyContinue |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    Get-ChildItem (Join-Path $appDir "backend/node_modules") -Recurse -Force -File `
        -Include "*.md", "*.markdown", "*.ts.map", "*.map" -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------------------
# 3. Web desk, translations, helper scripts
# ---------------------------------------------------------------------------
Say "apps\web\  (without the GitHub Pages demo)"
# apps\web\demo\ and js\demo.js are the public demo: they stand in for the
# desk API and the engine so the published web page has something to show.
# An installed copy has both services for real, so shipping them would mean
# putting a fake tape next to a live one on a trader's machine. They stay out.
Copy-Tree -From (Join-Path $Root "apps/web") -To (Join-Path $appDir "apps/web") `
          -ExcludeDirs @("demo") -ExcludeFiles @("demo.js", "*.test.js", "*.test.cjs", "*.test.mjs", "check-*.mjs")

# ...and the tag that loads it, so the installed desk does not ask for a file
# that is deliberately absent. Matched on the src attribute rather than the
# whole line so a reformat of index.html cannot quietly stop this working.
$deskIndex = Join-Path $appDir "apps/web/index.html"
$indexHtml = Get-Content -LiteralPath $deskIndex -Raw
$stripped  = [regex]::Replace(
    $indexHtml,
    '(?s)\s*<!--(?:(?!-->).)*?-->\s*(?=<script[^>]*\bsrc="js/demo\.js)|\s*<script[^>]*\bsrc="js/demo\.js[^>]*>\s*</script>',
    '')
if ($stripped -eq $indexHtml) {
    throw "apps\web\index.html no longer loads js/demo.js the way stage.ps1 expects. Check the script tag before shipping."
}
Set-Content -LiteralPath $deskIndex -Value $stripped -NoNewline

# __*.html are local scratch pages used to eyeball skins during development.
# They are git-ignored, but a developer's working copy is what gets staged, so
# the payload drops them explicitly rather than trusting that.
Get-ChildItem (Join-Path $appDir "apps/web") -Filter "__*.html" -File -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue

Say "lang\"
Copy-Tree -From (Join-Path $Root "lang") -To (Join-Path $appDir "lang")

Say "scripts\"
# capture-demo-fixtures.mjs only exists to regenerate the public demo's canned
# responses. It is a maintainer tool, not part of the product.
Copy-Tree -From (Join-Path $Root "scripts") -To (Join-Path $appDir "scripts") `
          -ExcludeFiles @("capture-demo-fixtures.mjs")

# ---------------------------------------------------------------------------
# 4. Configuration
#    Factory defaults only. config\aurion.json is NOT shipped: the engine
#    creates it from the factory copy on first run (see ensure_config() in
#    engine\aurion\config.py), which is what makes an upgrade unable to
#    overwrite the trader's live settings.
# ---------------------------------------------------------------------------
Say "config\ (factory defaults only - live config is never shipped)"
$cfgOut = Join-Path $appDir "config"
New-Item -ItemType Directory -Force -Path $cfgOut | Out-Null
foreach ($f in @("aurion.factory.json", "news_calendar.template.csv",
                 "owner.gmail.example", "telegram.token.example")) {
    $src = Join-Path $Root "config/$f"
    if (Test-Path $src) { Copy-Item $src $cfgOut -Force }
}

# The Telegram bot token, if this build has one.
#
# It is the only secret that is MEANT to travel: the desk is a client of
# your bot and the trader never supplies a credential (see the rule at
# the top of engine\aurion\telegram\secret.py). Without it in the
# package the feature is simply off on every machine you ship to, and
# you cannot go and add it afterwards.
#
# Provision it with:  node scripts\set-endpoints.mjs --telegram <token>
$tgToken = Join-Path $Root "config/telegram.token"
if (Test-Path $tgToken) {
    Copy-Item $tgToken $cfgOut -Force
    Say "  telegram.token included - every copy of this build talks to that bot"
} else {
    Say "  no config\telegram.token - Telegram notifications will be off on the installed copy"
}

# ---------------------------------------------------------------------------
# 5. Launch scripts at the tree root
# ---------------------------------------------------------------------------
Say "start/stop scripts"
foreach ($f in @("start-aurion.cmd", "stop-aurion.cmd", "start-desk.cmd",
                 "start-engine.cmd", "README.md")) {
    $src = Join-Path $Root $f
    if (Test-Path $src) { Copy-Item $src $appDir -Force }
}

# ---------------------------------------------------------------------------
# 5a. The build's own number
# ---------------------------------------------------------------------------
# Reported: "I am installing build 26D1301 for the first time and it counted
# the version as 26D2001." Nothing in a build carried its number, so the desk
# had to deduce one - from the head of main at the moment it first reached
# GitHub, or from the mtime of its own config. Both describe the machine, not
# the software, and two installations of identical bytes disagreed.
#
# Written here, from the commit being built. See scripts\stamp-build.mjs.
Say "build stamp"
$stampOut = Join-Path $appDir "build.json"
try {
    & node (Join-Path $Root "scripts/stamp-build.mjs") --out $stampOut
    if ($LASTEXITCODE -ne 0) { throw "stamp-build.mjs exited $LASTEXITCODE" }
} catch {
    # Not fatal: a build with no stamp falls back to what it can work out,
    # which is where this started. Said loudly so it is never a surprise.
    # One line on purpose: Windows PowerShell 5.1 would not parse the
    # same expression split after the first string, and a parse error
    # in a staging script stops the whole MSI build.
    $why = $_.Exception.Message
    Say "  ! the build stamp could not be written - the installed copy will guess its build number ($why)"
}

# ---------------------------------------------------------------------------
# 5b. Bundled runtimes
# ---------------------------------------------------------------------------
# installer\vendor is produced by fetch-vendor.ps1 on the build machine. When
# it is there, the MSI carries Python, Node, WebView2 and the engine's wheels,
# and a customer's machine installs AURION without touching the network at
# all. When it is not, nothing breaks: the setup window falls back to
# downloading, exactly as it did before.
$vendorSrc = Join-Path $PSScriptRoot "../vendor"
if (Test-Path $vendorSrc) {
    $vendorSrc = (Resolve-Path $vendorSrc).Path
    $runtimeZip = Join-Path $vendorSrc "runtime-python.zip"

    # The prepared runtime is what makes a first run on a raw machine short:
    # the interpreter arrives with NumPy, SciPy, pandas, scikit-learn, pandas'
    # friends and MetaTrader5 already inside it, so the setup window unzips one
    # file instead of running pip over ninety megabytes of wheels.
    #
    # It is also the line between "this MSI needs nothing from the network"
    # and "this MSI needs nothing from the network, probably". A vendor folder
    # without it is a half-finished bundle: on a machine that has never had
    # AURION, it still installs offline, but it installs *slowly* and the
    # difference is invisible until someone counts the minutes. Refusing to
    # stage it is cheaper than finding out later.
    if (-not (Test-Path -LiteralPath $runtimeZip)) {
        if ($AllowIncompleteVendor) {
            Say "vendor\ has no runtime-python.zip - the target machine will install the" "Yellow"
            Say "engine's libraries from vendor\wheels on first run (-AllowIncompleteVendor)" "Yellow"
        } else {
            throw ("vendor\ is missing runtime-python.zip, so this build would install the`n" +
                   "  engine's libraries on the customer's machine instead of shipping them ready.`n" +
                   "  Build it with: powershell -ExecutionPolicy Bypass -File installer\tools\fetch-vendor.ps1`n" +
                   "  (it runs prepare-runtime.ps1)`n" +
                   "  or stage with -AllowIncompleteVendor if you meant to ship without it.")
        }
    }

    Say "vendor\  (bundled runtimes, Python with its libraries - no download on the target)"
    Copy-Tree -From $vendorSrc -To (Join-Path $appDir "vendor") `
              -ExcludeDirs @(".runtime-build") -ExcludeFiles @("*.part")

    if (Test-Path -LiteralPath $runtimeZip) {
        # Superseded by the prepared runtime: the runtime zip *is* this Python
        # with its libraries, so shipping the installer bundle and the bare
        # embeddable zip next to it is 36 MB of payload nothing would open.
        # The setup window prefers the prepared zip and never looks at these.
        foreach ($stale in @("python-*-amd64.exe", "python-*-embed-amd64.zip")) {
            $gone = @(Get-ChildItem -LiteralPath (Join-Path $appDir "vendor") -Filter $stale -File -ErrorAction SilentlyContinue)
            foreach ($f in $gone) { Remove-Item -LiteralPath $f.FullName -Force }
            if ($gone.Count -gt 0) {
                Say ("  not shipped: {0} x{1} (the ready runtime replaces it)" -f $stale, $gone.Count)
            }
        }
    }
} else {
    Say "vendor\ is absent - the target machine will download its runtimes" "Yellow"
}

# ---------------------------------------------------------------------------
# 6. Documentation feature
# ---------------------------------------------------------------------------
Say "docs\ (Documentation feature)"
Copy-Tree -From (Join-Path $Root "docs") -To (Join-Path $docsDir "docs")
foreach ($f in @("AURION-GUIDE.html", "AURION-BACKTEST-GUIDE.html")) {
    $src = Join-Path $Root $f
    if (Test-Path $src) { Copy-Item $src $docsDir -Force }
}

# ---------------------------------------------------------------------------
# 7. Installer-owned launcher helpers
# ---------------------------------------------------------------------------
Say "launcher helpers"
Copy-Item (Join-Path $PSScriptRoot "../launcher/*.vbs") $launcherDir -Force

# ---------------------------------------------------------------------------
# 8. Release source protection
# ---------------------------------------------------------------------------
# A desktop program must eventually decrypt its own code to execute it, so
# this is deliberately described as *source protection at rest*, never DRM.
# It prevents a customer from opening an installed .py/.js file as source;
# it cannot make a machine the customer controls a place for server secrets.
# Those stay on the server. The release transform is deliberately performed
# only after staging: the repository remains reviewable and testable source.
if ($ProtectSources) {
    Say "protecting release sources (encrypted Node/browser JavaScript/HTML/CSS/Python; compiled MT5 experts)"

    # aurion_seal.py uses cryptography and the supplied runtime must contain
    # it. An unbundled installer could start a system interpreter before it
    # has installed that dependency, producing an unrecoverable first-run
    # failure. A source-protected release is therefore always a full bundle.
    if (-not (Test-Path (Join-Path $appDir "vendor/runtime-python.zip"))) {
        throw "Source protection requires the bundled runtime-python.zip. Do not use -NoBundle, -SkipWheels or -SkipRuntime for a protected release."
    }

    # The EA source is the one language the Node/Python sealing tool cannot
    # execute. MetaEditor must compile it on the release machine; then .ex5
    # is what customers receive. Refuse a superficially protected MSI that
    # quietly falls back to shipping .mq5 files.
    $eaOut = Join-Path $appDir "engine/ea"
    $eaIn  = Join-Path $Root "engine/ea"
    $eaRows = @()
    foreach ($spec in @(
        @{ Id = "bridge"; Source = "AurionBridge.mq5"; Binary = "AurionBridge.ex5" },
        @{ Id = "chart_agent"; Source = "AurionChartAgent.mq5"; Binary = "AurionChartAgent.ex5" }
    )) {
        $source = Join-Path $eaIn $spec.Source
        $binary = Join-Path $eaOut $spec.Binary
        if (-not (Test-Path -LiteralPath $binary)) {
            throw ("Protected MSI needs $($spec.Binary), compiled from engine\\ea\\$($spec.Source) by MetaEditor on the release machine. " +
                   "The .mq5 source is deliberately excluded from this package.")
        }
        $text = Get-Content -LiteralPath $source -Raw
        $match = [regex]::Match($text, '#property\s+version\s+"([0-9][0-9.]*)"')
        if (-not $match.Success) { throw "Cannot read the version from $source for the protected EA manifest." }
        $eaRows += [ordered]@{ id = $spec.Id; file = $spec.Binary; version = $match.Groups[1].Value }
    }
    @{ format = "aurion-ea-release-v1"; experts = @($eaRows) } |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $eaOut "manifest.json") -Encoding UTF8

    # Every shipped launcher selects backend\boot.js itself when the release
    # marker exists. Keeping that decision in the launchers rather than doing
    # a fragile text replacement here covers start-aurion.cmd, start-desk.cmd
    # and their future repair paths consistently.

    & node (Join-Path $PSScriptRoot "seal-payload.mjs") $appDir
    if ($LASTEXITCODE -ne 0) { throw "seal-payload.mjs failed with exit code $LASTEXITCODE" }

    # Postconditions are a release gate, not a best-effort cleanup. The two
    # small Python bootstraps are generic decrypt/import plumbing; every piece
    # of AURION engine logic belongs below engine\\.sealed instead.
    $rawEngine = @(Get-ChildItem (Join-Path $appDir "engine/aurion") -Recurse -File -Filter "*.py" -ErrorAction SilentlyContinue)
    if ($rawEngine.Count -gt 0) { throw "Source protection failed: raw engine Python remains in the stage." }
    # A trader's own strategies live under data\\strategies and remain
    # deliberately editable. The staged engine\\strategies directory however
    # starts with AURION's template/examples, so those vendor .py files must
    # also be sealed rather than escaping through an editable-looking folder.
    $rawVendorStrategies = @(Get-ChildItem (Join-Path $appDir "engine/strategies") -Recurse -File -Filter "*.py" -ErrorAction SilentlyContinue)
    if ($rawVendorStrategies.Count -gt 0) { throw "Source protection failed: raw vendor strategy Python remains in the stage." }
    $rawWeb = @(Get-ChildItem (Join-Path $appDir "apps/web/js") -Recurse -File -Filter "*.js" -ErrorAction SilentlyContinue)
    if ($rawWeb.Count -gt 0) { throw "Source protection failed: raw browser JavaScript remains in the stage." }
    $rawWebMarkup = @(Get-ChildItem (Join-Path $appDir "apps/web") -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -in @(".html", ".css") })
    if ($rawWebMarkup.Count -gt 0) { throw "Source protection failed: raw browser HTML or CSS remains in the stage." }
    $rawMql = @(Get-ChildItem (Join-Path $appDir "engine/ea") -Recurse -File -Filter "*.mq5" -ErrorAction SilentlyContinue)
    if ($rawMql.Count -gt 0) { throw "Source protection failed: raw MetaTrader source remains in the stage." }
}

# ---------------------------------------------------------------------------
# 9. Safety net: refuse to ship a payload that contains secrets or the
#    separately hosted services. Cheap to run, and it turns a catastrophic
#    mistake into a build error.
# ---------------------------------------------------------------------------
Say "verifying payload"
$forbidden = @(
    @{ Pattern = "jwt.secret";        Why = "JWT signing secret" },
    @{ Pattern = "secret.key";        Why = "licence HMAC secret" },
    @{ Pattern = "*.db";              Why = "user database" },
    @{ Pattern = "*.db-wal";          Why = "user database" },
    @{ Pattern = "*.db-shm";          Why = "user database" },
    @{ Pattern = "aurion.json";       Why = "live configuration (ship the factory copy only)" },
    @{ Pattern = "*.xlsx";            Why = "exported trading history" },
    @{ Pattern = "*.log";             Why = "runtime log" },
    @{ Pattern = "state.json";        Why = "licence state" },
    @{ Pattern = "used.json";         Why = "licence state" },
    # Scoped with Under, because unlike "jwt.secret" these are ordinary
    # filenames. Sweeping the whole payload for "fixtures.js" would turn the
    # day some transitive npm dependency ships one into a baffling build
    # failure about a demo the dependency has never heard of.
    @{ Pattern = "demo.js";     Why = "GitHub Pages demo - fakes the API and the engine"; Under = "app/apps/web" },
    @{ Pattern = "fixtures.js"; Why = "GitHub Pages demo data";                           Under = "app/apps/web" },
    @{ Pattern = "capture-demo-fixtures.mjs"; Why = "demo maintenance tool";              Under = "app/scripts" }
)
# NOTE: the accumulation below deliberately uses foreach statements, not the
# ForEach-Object cmdlet. Assigning to $problems inside a cmdlet script block
# writes to a child scope, so the list would always come back empty and this
# safety net would silently pass everything.
$problems = @()
foreach ($rule in $forbidden) {
    $searchRoot = if ($rule.ContainsKey("Under")) { Join-Path $Stage $rule.Under } else { $Stage }
    if (-not (Test-Path $searchRoot)) { continue }
    $hits = @(Get-ChildItem -Path $searchRoot -Recurse -File -Filter $rule.Pattern -ErrorAction SilentlyContinue)
    foreach ($hit in $hits) {
        $problems += ("{0}  <- {1}" -f $hit.FullName.Substring($Stage.Length), $rule.Why)
    }
}
foreach ($dir in @("store", "admin", ".git", "data")) {
    if (Test-Path (Join-Path $appDir $dir)) { $problems += "$dir\  <- must not be installed on a trader machine" }
}
# A dangling <script src="js/demo.js"> would be a 404 on every desk launch,
# and is the tell-tale that the strip above silently stopped matching. In a
# protected stage index.html has already become encrypted index.html.sealed;
# the strip check above ran while its plaintext was still present, so do not
# attempt to read a deliberately absent source file here.
if (-not $ProtectSources) {
    $shipped = Get-Content -LiteralPath (Join-Path $appDir "apps/web/index.html") -Raw
    if ($shipped -match 'demo\.js|AURION_DEMO') {
        $problems += "apps\web\index.html  <- still references the demo"
    }
}
if ($problems.Count -gt 0) {
    Write-Host ""
    Write-Host "PAYLOAD REJECTED - these must not ship:" -ForegroundColor Red
    foreach ($p in $problems) { Write-Host "    $p" -ForegroundColor Red }
    throw "Staging aborted: forbidden content in payload."
}

# sanity: the thing we actually run must be there. A protected stage has
# encrypted browser markup, so its runnable index is the sealed sibling rather
# than a raw index.html.
$mustHave = @("app\backend\src\index.js", "app\engine\main.py",
              "app\start-aurion.cmd", "launcher\AURION-Stop.vbs")
if ($ProtectSources) {
    # main.py is only the tiny generic entrypoint in this layout. The loader is
    # a separate file so Python and backend/src/access_db.py share the exact
    # same Fernet/import implementation; failing here is better than shipping
    # an MSI that reaches "No module named aurion_seal" on first start.
    $mustHave += @("app\backend\boot.js", "app\apps\web\index.html.sealed", "app\engine\aurion_seal.py")
} else {
    $mustHave += "app\apps\web\index.html"
}
foreach ($must in $mustHave) {
    if (-not (Test-Path (Join-Path $Stage $must))) { throw "Payload incomplete: $must is missing." }
}

$files = @(Get-ChildItem $Stage -Recurse -File)
$sizeMb = [math]::Round((($files | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ""
Write-Host ("  payload OK: {0} files, {1} MB" -f $files.Count, $sizeMb) -ForegroundColor Green
Write-Host ""
