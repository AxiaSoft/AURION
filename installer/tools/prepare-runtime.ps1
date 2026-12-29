<#
.SYNOPSIS
    Builds the Python that AURION ships, with the engine's libraries already
    inside it.

.DESCRIPTION
    fetch-vendor.ps1 collects the raw pieces: the embeddable Python, get-pip.py
    and the engine's wheels. That is enough to install AURION on a machine with
    no network, but it leaves the expensive half of the job - pip resolving and
    unpacking ninety megabytes of NumPy, SciPy, pandas and scikit-learn - to
    the setup window on the trader's machine.

    This does it here instead, once, on the build machine. The result is one
    file:

        installer\vendor\runtime-python.zip
            python.exe, python312.dll, python312.zip (the standard library)
            Lib\site-packages\   fastapi, numpy 1.26.4, scipy, scikit-learn,
                                 pandas, uvicorn, MetaTrader5, ...
            vcruntime140.dll, vcruntime140_1.dll, msvcp140.dll
            python312._pth       already patched to enable site-packages

    Unzipping it into runtime\python is the whole install: no pip run, no
    index, no compiler, no wheel to build, nothing that can decide to reach
    the network. The setup window and scripts\provision.ps1 both prefer it and
    fall back to the old pieces when a build does not have it.

    Everything is verified before it is packaged. The finished tree is run with
    -I (isolated: no PYTHONPATH, no PYTHONHOME, no user site-packages) and the
    engine's libraries are imported from it. A runtime that cannot import what
    the engine needs fails the build here, on a machine with a developer, and
    never on the customer's.

.PARAMETER Vendor
    The folder fetch-vendor.ps1 filled in. Defaults to installer\vendor.

.PARAMETER Root
    The repository root. Defaults to two levels above this script.

.PARAMETER Force
    Rebuild even when runtime-python.zip is newer than everything that went
    into it.

.PARAMETER KeepTests
    Keep the test suites that some wheels ship inside their packages. They are
    dropped by default: they more than double the size of the runtime, contain
    the longest paths in it, and nothing imports them.

.PARAMETER Work
    Where to assemble the runtime before it is zipped. Defaults to a hidden
    folder inside installer\vendor. Point it at a folder your antivirus does
    not watch when the scanner keeps taking python.exe out of the build:

        -Work D:\build-scratch

    The same thing, when build-msi.ps1 or fetch-vendor.ps1 is what you run:

        $env:AURION_RUNTIME_WORK = "D:\build-scratch"

.PARAMETER VcRuntimeDir
    Where to take the Visual C++ runtime DLLs from, when they are not in
    C:\Windows\System32. Any folder that has them will do.

.PARAMETER SkipVcRuntime
    Package the runtime even if msvcp140.dll could not be found. The engine's
    C++ wheel builds (pandas, scikit-learn) need it; a machine that has never
    had a C++ program installed may not provide it. Only for a diagnostic
    build - a release build should not use this.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File installer\tools\prepare-runtime.ps1
#>
[CmdletBinding()]
param(
    [string] $Vendor = "",
    [string] $Root   = "",
    [string] $PythonZipName = "python-3.12.7-embed-amd64.zip",
    [string] $GetPipName    = "get-pip.py",
    [string] $OutputName    = "runtime-python.zip",
    [string] $VcRuntimeDir  = "",
    [string] $Work          = "",
    [switch] $Force,
    [switch] $KeepTests,
    [switch] $SkipVcRuntime
)

Set-StrictMode -Version Latest

# Declared up front. Under StrictMode, reading a $script: variable that
# has never been assigned is a terminating error - and these are read in
# the failure path, so a build that was already failing died with
# "The variable '$script:HollowAtInstall' cannot be retrieved" and threw
# away the diagnosis it was in the middle of printing.
$script:HollowAtInstall = $false
$script:HollowAfterTrim = $false
$ErrorActionPreference = "Stop"

function Say([string] $msg) { Write-Host "  $msg" }
function Head([string] $msg) { Write-Host ""; Write-Host $msg -ForegroundColor Cyan }

$installerDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $Vendor) { $Vendor = Join-Path $installerDir "vendor" }
if (-not $Root)   { $Root   = (Resolve-Path (Join-Path $installerDir "..")).Path }

$vendorDir = $Vendor
$requirements = Join-Path $Root "engine\requirements.txt"
$wheelDir = Join-Path $vendorDir "wheels"
$embedZip = Join-Path $vendorDir $PythonZipName
$getPip   = Join-Path $vendorDir $GetPipName
$output   = Join-Path $vendorDir $OutputName
# Where the runtime is assembled before it is zipped.
#
# Normally inside vendor\, which keeps everything about a build in one place
# (stage.ps1 excludes it from the payload). It is overridable because on a
# machine whose antivirus keeps taking python.exe out of this folder, the
# cheapest answer is to assemble it somewhere that is excluded from scanning
# - without having to exclude the whole source tree.
#
#   -Work D:\build-scratch            or      $env:AURION_RUNTIME_WORK
#
# The environment variable exists so it also reaches this script when
# fetch-vendor.ps1 or build-msi.ps1 is the thing being run.
# No ?? here: this script also runs under Windows PowerShell 5.1.
if (-not $Work -and $env:AURION_RUNTIME_WORK) { $Work = $env:AURION_RUNTIME_WORK.Trim() }
if ($Work) {
    # Always a subfolder of what was given. The unpack step starts by
    # deleting $work outright, and a -Work pointed at something that already
    # has files in it would be a destructive surprise.
    New-Item -ItemType Directory -Path $Work -Force | Out-Null
    $work = Join-Path (Resolve-Path -LiteralPath $Work).Path "aurion-runtime-build"
} else {
    $work = Join-Path $vendorDir ".runtime-build"
}
$python   = Join-Path $work "python"
$exe      = Join-Path $python "python.exe"

Add-Type -AssemblyName System.IO.Compression.FileSystem

# The embeddable build ships with site-packages switched off. Left as it is,
# pip installs into a folder the interpreter never looks in and every import
# the engine needs fails with the libraries sitting right there. A function,
# not a block, because the repair below can have to put the file back.
function Enable-SitePackages {
    $pth = Join-Path $python "python312._pth"
    if (-not (Test-Path -LiteralPath $pth)) {
        $found = @(Get-ChildItem -LiteralPath $python -Filter "python*._pth" -File -ErrorAction SilentlyContinue)
        if ($found.Count -gt 0) { $pth = $found[0].FullName }
    }
    if (-not (Test-Path -LiteralPath $pth)) {
        throw "No ._pth file in $PythonZipName, so site-packages cannot be enabled."
    }
    $lines = @(Get-Content -LiteralPath $pth |
               ForEach-Object { if ($_.Trim() -eq "#import site") { "import site" } else { $_ } })
    if ($lines -notcontains "import site") { $lines += "import site" }
    if ($lines -notcontains "Lib\site-packages") { $lines += "Lib\site-packages" }
    Set-Content -LiteralPath $pth -Value $lines
    Say "patched $(Split-Path -Leaf $pth): site-packages enabled"
}

# Ask Windows Defender whether it took the file, instead of suggesting it.
#
# The first version of this message told the reader to run Get-MpThreat
# themselves. Asking here costs one call and turns a suspicion into a line
# naming the threat and the file - or into the knowledge that Defender has
# nothing to do with it, which is just as useful and much harder to get
# afterwards, because a detection that is not read is still there but the
# build that provoked it is gone.
function Get-DefenderEvidence {
    param([string] $PathLike)
    $lines = @()
    try {
        if (-not (Get-Command Get-MpThreatDetection -ErrorAction SilentlyContinue)) {
            return @("  (Windows Defender's cmdlets are not on this machine, so it could not be asked.)")
        }
        $since = (Get-Date).AddHours(-6)
        $hits = @(Get-MpThreatDetection -ErrorAction SilentlyContinue |
                  Where-Object { $_.InitialDetectionTime -ge $since })
        foreach ($h in $hits) {
            $what = @($h.Resources) -join " "
            if ($PathLike -and $what -and ($what -notlike "*$PathLike*")) { continue }
            $name = ""
            try { $name = (Get-MpThreat -ErrorAction SilentlyContinue |
                           Where-Object { $_.ThreatID -eq $h.ThreatID } |
                           Select-Object -First 1).ThreatName } catch { }
            $lines += ("  Defender: {0:u}  {1}`n            {2}" -f $h.InitialDetectionTime, $name, $what)
        }
        if ($lines.Count -eq 0) {
            $lines += "  Defender reports no detection in this folder in the last six hours."
        }
    } catch {
        $lines += "  (Defender could not be asked: " + $_.Exception.Message + ")"
    }
    return $lines
}

# Put the interpreter back from the zip it came out of.
#
# Observed on a real build machine: every phase ran - pip installed ninety
# megabytes of libraries with this interpreter - and between the trimming
# step and the verification step python.exe was no longer on disk, with the
# rest of the tree untouched. Nothing in this script deletes it. A scanner
# removing a freshly extracted .exe that has just written thousands of files
# is the explanation that fits, and the trimming step is a long window of
# deletions for one to finish a scan in.
#
# Losing a ten-minute build to that is unnecessary. The files are verbatim
# copies of entries in an embeddable zip whose checksum fetch-vendor.ps1
# already verified, so putting them back is not a guess - it is the same
# extraction, repeated. Twice at most: a third time means something on this
# machine is removing them faster than the build can work, and no number of
# retries will finish.
$script:Restores = 0
function Restore-Interpreter {
    param([string] $Phase)
    if (-not (Test-Path -LiteralPath $python)) { return $false }
    if (-not (Test-Path -LiteralPath $embedZip)) { return $false }
    if ($script:Restores -ge 2) { return $false }

    $putBack = @()
    $zip = [System.IO.Compression.ZipFile]::OpenRead($embedZip)
    try {
        foreach ($entry in $zip.Entries) {
            # Root entries only. Anything in a subfolder is either the
            # standard library (inside python312.zip, one entry) or something
            # pip installed, which this cannot and must not recreate.
            if ($entry.FullName.Contains("/")) { continue }
            if (-not $entry.Name) { continue }
            $dest = Join-Path $python $entry.Name
            if (Test-Path -LiteralPath $dest) { continue }
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
            $putBack += $entry.Name
        }
    } finally {
        $zip.Dispose()
    }

    if (-not (Test-Path -LiteralPath $exe)) { return $false }
    $script:Restores += 1

    Write-Host ""
    Write-Host ("  $exe was missing at $Phase and has been put back from $PythonZipName.") -ForegroundColor Yellow
    Write-Host ("  restored: " + ($putBack -join ", ")) -ForegroundColor Yellow
    Write-Host "  Something on this machine is removing it mid-build - see the end of this run." -ForegroundColor Yellow
    foreach ($line in (Get-DefenderEvidence -PathLike $python)) { Write-Host $line -ForegroundColor Yellow }
    Write-Host ""

    # A ._pth that went with it would leave site-packages switched off, and
    # everything pip installed invisible. Cheap to redo, fatal to skip.
    if ($putBack | Where-Object { $_ -like "*._pth" }) { Enable-SitePackages }
    return $true
}

# Put the libraries back, when putting the interpreter back was not enough.
#
# Three builds in a row on the same machine got this far and then failed on
# an interpreter that was missing from a folder nobody had touched, with
# Windows Defender reporting no detection and, on the third run, Defender
# exclusions already in place for the whole build tree. Whatever is removing
# files here is not Defender, and it does not only take python.exe:
#
#     AttributeError: module 'numpy' has no attribute '__version__'
#
# That error is not a numpy bug and not a version clash. `import numpy`
# succeeded, so the folder is still on sys.path - it is numpy/__init__.py
# that is gone, which leaves Python treating the directory as an empty
# namespace package. Something removed files from inside site-packages at
# the same time it took the interpreter's own.
#
# Restore-Interpreter cannot repair that. It re-extracts root entries of the
# embeddable zip, and deliberately refuses to recreate anything in a
# subfolder, because it has no idea what pip put there. So the build
# restored a working python.exe, immediately failed the import check with
# half a numpy, and threw - having done ten minutes of work and thrown all
# of it away over damage it could have simply redone.
#
# This redoes it. site-packages is deleted and rebuilt from the same bundled
# wheels, offline, exactly as step 5 built it the first time. pip goes with
# it - pip lives in site-packages - so get-pip runs again first. Once per
# build: if the libraries are damaged twice, something is actively eating
# this tree and the honest outcome is the throw that follows.
$script:LibraryRepairs = 0
function Repair-Libraries {
    param([string] $Phase)
    if ($script:LibraryRepairs -ge 1) { return $false }
    if (-not (Test-Path -LiteralPath $exe)) { return $false }
    if (-not (Test-Path -LiteralPath $getPip)) { return $false }
    if ($wheels.Count -lt 1) { return $false }
    $script:LibraryRepairs += 1

    Write-Host ""
    Write-Host ("  The libraries did not survive $Phase, so they are being installed again.") -ForegroundColor Yellow
    Write-Host "  Putting python.exe back cannot repair what pip wrote; this can." -ForegroundColor Yellow
    Write-Host ""

    $site = Join-Path $python "Lib\site-packages"
    if (Test-Path -LiteralPath $site) { Remove-Item -LiteralPath $site -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Path $site -Force | Out-Null
    # The ._pth may have gone with everything else, and without it the
    # reinstall below lands somewhere the interpreter will not look.
    Enable-SitePackages

    Say "pip, again"
    try {
        $null = Invoke-Python -What "get-pip.py" -Arguments @(
            $getPip, "--no-warn-script-location", "--no-input", "--disable-pip-version-check",
            "--no-setuptools", "--no-wheel")
    } catch {
        Say "get-pip.py did not accept the offline flags; trying again without them"
        $null = Invoke-Python -What "get-pip.py" -Arguments @(
            $getPip, "--no-warn-script-location", "--no-input", "--disable-pip-version-check")
    }

    # A repair that fails is not a new kind of failure. Returning false puts
    # the original import error back in front of the person reading this,
    # with the advice that follows it, instead of burying it under a second
    # one from pip.
    Say "the engine's libraries, again, from vendor\wheels"
    try {
        $null = Invoke-Python -What "pip install -r engine\requirements.txt" -Arguments @(
            "-m", "pip", "install", "--only-binary=:all:", "-r", $requirements,
            "--no-index", "--find-links", $wheelDir,
            "--no-cache-dir", "--no-warn-script-location", "--disable-pip-version-check")
    } catch {
        Write-Host "  the reinstall did not finish:" -ForegroundColor Yellow
        Write-Host (($_.Exception.Message -split "`r?`n" | Select-Object -First 5) -join [Environment]::NewLine) -ForegroundColor Yellow
        return $false
    }

    $mt5Again = @($wheels | Where-Object { $_.Name -like "MetaTrader5-*" })
    if ($mt5Again.Count -gt 0) {
        $mt5Repair = Invoke-PythonRaw -Phase "reinstalling MetaTrader5" -Arguments @(
            "-m", "pip", "install", "MetaTrader5", "--no-index", "--find-links", $wheelDir,
            "--no-cache-dir", "--no-warn-script-location", "--disable-pip-version-check")
        if ($mt5Repair.Code -eq 0) { Say "MetaTrader5 reinstalled" }
        else { Write-Host "  MetaTrader5 did not reinstall; the desk will run without the terminal" -ForegroundColor Yellow }
    }

    # Step 7 ran before this and will not run again, and a reinstall writes
    # bytecode as it goes. Dropping it here keeps the finished zip the size
    # it would have been.
    $pycAgain = @(Get-ChildItem -LiteralPath $python -Recurse -File -ErrorAction SilentlyContinue |
                  Where-Object { $_.Extension -eq ".pyc" -or $_.Extension -eq ".pyo" })
    foreach ($f in $pycAgain) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue }
    $cacheAgain = @(Get-ChildItem -LiteralPath $python -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue)
    foreach ($d in $cacheAgain) { Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue }

    Say "the libraries have been reinstalled; verifying again"
    return $true
}

# Say it before the ten minutes, not after.
#
# Both builds that lost their interpreter found out at the end, having
# already unpacked Python, installed pip and unpacked ninety megabytes of
# libraries. Real-time protection watching the folder this assembles in is
# knowable in one call, at the start, for nothing.
function Show-ScannerAdvisory {
    try {
        if (-not (Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue)) { return }
        $status = Get-MpComputerStatus -ErrorAction SilentlyContinue
        if (-not $status -or -not $status.RealTimeProtectionEnabled) { return }

        $excluded = @()
        try { $excluded = @((Get-MpPreference -ErrorAction SilentlyContinue).ExclusionPath) } catch { }
        foreach ($path in $excluded) {
            if ($path -and $work.ToLowerInvariant().StartsWith($path.ToLowerInvariant().TrimEnd('\'))) { return }
        }

        Write-Host ""
        Write-Host "  Windows Defender real-time protection is on and $work is not excluded." -ForegroundColor DarkYellow
        Write-Host "  A freshly extracted python.exe that writes thousands of files is a" -ForegroundColor DarkYellow
        Write-Host "  heuristic match, and this build has lost one mid-run before. If it" -ForegroundColor DarkYellow
        Write-Host "  happens, in an administrator PowerShell:" -ForegroundColor DarkYellow
        Write-Host "      Add-MpPreference -ExclusionPath '$work'" -ForegroundColor DarkYellow
        Write-Host ""
    } catch {
        # An advisory that fails is not a build problem.
    }
}

# Which packages are hollow?
#
# "AttributeError: module 'numpy' has no attribute '__version__'" is not a
# broken numpy. It is numpy imported as a NAMESPACE package: the directory
# survived and its __init__.py did not, so Python imports the folder, finds
# no module code, and every attribute is missing. The traceback names the
# attribute and never the cause, and a build was spent reading it as a
# version conflict.
#
# It is also the clearest possible evidence of partial deletion - more
# specific than "python.exe went away", because it says which package lost
# which file.
function Get-HollowPackages {
    <#  Which installed distributions lost their package?

        The first version of this asked "is there an __init__.py, and
        if not does the folder still hold .py or .pyd files?" - the
        second half meant as protection against flagging a genuine
        namespace package. It made the check useless on the one case
        it was written for: numpy had lost its __init__.py AND every
        other file at its top level, so the folder looked like an
        ordinary namespace package and was skipped. The build then
        reported nothing while the interpreter was reporting
        origin=None.

        pip leaves the answer behind. A <name>-<version>.dist-info
        directory means pip installed that distribution as a real
        package; top_level.txt names the import packages it wrote. If
        one of those has no usable __init__.py, the install is damaged
        - no guessing about namespaces required. #>
    $hollow = @()
    try {
        if (-not (Test-Path -LiteralPath $site)) { return $hollow }
        foreach ($info in @(Get-ChildItem -LiteralPath $site -Directory -Filter "*.dist-info" -ErrorAction SilentlyContinue)) {
            $tops = @()
            $topFile = Join-Path $info.FullName "top_level.txt"
            if (Test-Path -LiteralPath $topFile) {
                $tops = @(Get-Content -LiteralPath $topFile -ErrorAction SilentlyContinue |
                          ForEach-Object { "$_".Trim() } | Where-Object { $_ })
            } else {
                # No top_level.txt (newer wheels often omit it): fall back
                # to the distribution name, normalised the way pip does.
                $tops = @(($info.Name -split "-")[0] -replace "[-.]", "_")
            }
            foreach ($t in $tops) {
                $dir = Join-Path $site $t
                if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
                $init = Join-Path $dir "__init__.py"
                $len = -1
                if (Test-Path -LiteralPath $init) {
                    try { $len = (Get-Item -LiteralPath $init -ErrorAction Stop).Length } catch { $len = -1 }
                }
                # Missing, unreadable, or zero bytes: all three import as
                # a module with nothing in it.
                if ($len -le 0 -and $hollow -notcontains $t) { $hollow += $t }
            }
        }
    } catch { }
    return $hollow
}

# Ask the interpreter where it actually got a module from.
#
# "module 'numpy' has no attribute '__version__'" with numpy's
# __init__.py present and non-empty means the name resolved somewhere
# else entirely - a stray folder called numpy on the path, or a .pth
# file pointing out of the runtime. Guessing at that from the outside
# cost several builds; Python can simply be asked.
function Get-ImportDiagnosis {
    param([string] $Module = "numpy")
    $probe = @"
import sys, importlib.util, os
print('sys.path:')
for p in sys.path:
    print('   ', repr(p))
spec = importlib.util.find_spec('$Module')
print('spec     :', spec)
if spec is not None:
    print('origin   :', spec.origin)
    print('locations:', list(spec.submodule_search_locations or []))
    if spec.origin and os.path.isfile(spec.origin):
        print('bytes    :', os.path.getsize(spec.origin))
"@
    try {
        $r = Invoke-PythonRaw -Phase "asking where $Module comes from" -Arguments @("-I", "-c", $probe)
        return $r.Text
    } catch { return "" }
}

# Is real-time protection watching the folder we assemble in? The advisory
# at the start answers this; the failure at the end needs it too, and used
# to leave it out - so a run that had already warned "Defender is on and
# this folder is not excluded" ended by saying the cause was something else.
function Test-ScannerWatching {
    try {
        if (-not (Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue)) { return $false }
        $status = Get-MpComputerStatus -ErrorAction SilentlyContinue
        if (-not $status -or -not $status.RealTimeProtectionEnabled) { return $false }
        $excluded = @()
        try { $excluded = @((Get-MpPreference -ErrorAction SilentlyContinue).ExclusionPath) } catch { }
        foreach ($path in $excluded) {
            if ($path -and $work.ToLowerInvariant().StartsWith($path.ToLowerInvariant().TrimEnd('\'))) { return $false }
        }
        return $true
    } catch { return $false }
}

# Is the interpreter we unpacked still there?
#
# PowerShell's own answer when it is not - "The term '...python.exe' is not
# recognized as the name of a cmdlet, function, script file, or operable
# program" - reads like a typo in this script rather than like a file that
# has been taken away, and it arrives attached to whichever phase happened
# to run next.
function Assert-Interpreter {
    param([string] $Phase)
    if (Test-Path -LiteralPath $exe) { return }
    if (Restore-Interpreter -Phase $Phase) { return }

    $evidence = (Get-DefenderEvidence -PathLike $python) -join [Environment]::NewLine
    $again = if ($script:Restores -gt 0) {
        "  It has already been put back $($script:Restores) time(s) in this run and taken away again,`n" +
        "  so something on this machine is removing it faster than the build can work.`n"
    } else { "" }

    throw ("The interpreter is gone: $exe`n" +
           "  It was unpacked successfully, and by $Phase it was no longer on disk.`n" +
           $again +
           "  Nothing in this script deletes it. What does:`n" +
           "$evidence`n" +
           "    * an antivirus scanner. Exclude the build tree, in an administrator PowerShell:`n" +
           "        Add-MpPreference -ExclusionPath '$work'`n" +
           "      or assemble the runtime somewhere already excluded:`n" +
           "        powershell -ExecutionPolicy Bypass -File installer\tools\prepare-runtime.ps1 -Force -Work D:\build-scratch`n" +
           "        (`$env:AURION_RUNTIME_WORK does the same through build-msi.ps1)`n" +
           "    * a second build running in the same tree at the same time.")
}

# Native calls below write progress to stderr and are not errors.
#
# $LASTEXITCODE is reset first. It survives from whatever ran before, so a
# call that never starts leaves the previous command's 0 in place and is read
# as a success - which is how a missing interpreter could be reported three
# phases after the phase that should have caught it.
function Invoke-PythonRaw {
    param([string] $Phase, [string[]] $Arguments)
    Assert-Interpreter -Phase $Phase
    $global:LASTEXITCODE = -1
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $text = & $exe @Arguments 2>&1 | Out-String
        $code = $LASTEXITCODE
    } catch [System.Management.Automation.CommandNotFoundException] {
        # PowerShell could not resolve python.exe: it has been removed since
        # the check at the top of this function. Assert again - which repairs
        # it if it can - and run once more before giving up.
        Assert-Interpreter -Phase $Phase
        $global:LASTEXITCODE = -1
        $text = & $exe @Arguments 2>&1 | Out-String
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousEap
    }
    return [pscustomobject]@{ Code = $code; Text = $text }
}

function Invoke-Python {
    param([string] $What, [string[]] $Arguments)
    $run = Invoke-PythonRaw -Phase $What -Arguments $Arguments
    if ($run.Code -ne 0) {
        $tail = ($run.Text.Trim() -split "`r?`n" | Select-Object -Last 25) -join [Environment]::NewLine
        throw ("$What failed with exit code $($run.Code).`n" + $tail)
    }
    return $run.Text
}

# ---------------------------------------------------------------------------
# 1. What we need, and a clear account of anything missing.
# ---------------------------------------------------------------------------
Head "Python runtime for the engine, libraries included"
Say "vendor $vendorDir"

$missing = @()
foreach ($need in @(
    @{ Path = $embedZip;     What = "$PythonZipName - run fetch-vendor.ps1" },
    @{ Path = $getPip;       What = "$GetPipName - run fetch-vendor.ps1" },
    @{ Path = $requirements; What = "engine\requirements.txt" })) {
    if (-not (Test-Path -LiteralPath $need.Path)) { $missing += $need.What }
}
$wheels = @()
if (Test-Path -LiteralPath $wheelDir) {
    $wheels = @(Get-ChildItem -LiteralPath $wheelDir -Filter *.whl -File)
}
if ($wheels.Count -eq 0) { $missing += "wheels\*.whl - run fetch-vendor.ps1 with a Python on this machine" }

if ($missing.Count -gt 0) {
    throw ("The Python runtime cannot be built from what is in $vendorDir.`n" +
           (($missing | ForEach-Object { "  missing: $_" }) -join [Environment]::NewLine) + "`n" +
           "  Every one of those comes from: powershell -ExecutionPolicy Bypass -File installer\tools\fetch-vendor.ps1`n" +
           "  Without them the installer falls back to installing the libraries on the`n" +
           "  customer's machine, which is what this build is meant to remove.")
}

# ---------------------------------------------------------------------------
# 2. Reuse, when nothing that goes into it has changed.
# ---------------------------------------------------------------------------
# Ticks rather than DateTime: Measure-Object's -Maximum is happy with numbers
# everywhere, and this has to work on Windows PowerShell 5.1 as well as 7.
$inputs = @($embedZip, $getPip, $requirements, $PSCommandPath) +
          @($wheels | ForEach-Object { $_.FullName })
$newest = ($inputs |
           ForEach-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc.Ticks } |
           Measure-Object -Maximum).Maximum
if ((Test-Path -LiteralPath $output) -and -not $Force) {
    $built = (Get-Item -LiteralPath $output).LastWriteTimeUtc.Ticks
    if ($built -ge $newest) {
        Say ("{0} is up to date, {1:N1} MB" -f $OutputName, ((Get-Item -LiteralPath $output).Length / 1MB))
        Say "nothing to do (-Force rebuilds it)"
        return
    }
}

# ---------------------------------------------------------------------------
# 3. Unpack the interpreter.
# ---------------------------------------------------------------------------
# One build at a time in one tree.
#
# The first thing this step does is delete .runtime-build and unpack it
# again. Two builds started a few minutes apart in the same checkout - the
# easiest mistake in the world to make, and one that produces no warning -
# therefore take each other's interpreter away mid-run, and the one that
# loses reports it several phases later as "python.exe is not recognized".
#
# The marker lives in TEMP, not in vendor\: everything in vendor\ is staged
# into the MSI, and a stray file there is payload. A marker left behind by a
# build that crashed names a process that no longer exists, and is ignored.
# A stable hash of the path, not String.GetHashCode: .NET randomises that
# per process, so two builds would compute two different names and the lock
# would never see them.
$lockKey = [System.BitConverter]::ToString(
    [System.Security.Cryptography.MD5]::Create().ComputeHash(
        [System.Text.Encoding]::UTF8.GetBytes($vendorDir.ToLowerInvariant()))).Replace("-", "").Substring(0, 8)
$lockName = "aurion-prepare-runtime-$lockKey.pid"
$lockFile = Join-Path ([System.IO.Path]::GetTempPath()) $lockName
# A PID on its own is not an identity. Windows reuses process ids, so a
# marker left by a build that crashed can name a browser tab started
# hours later, and the build then refuses to run for a reason that
# cannot be checked by the person reading it. The marker therefore
# records WHEN the process started, and a candidate only counts as the
# same process if its start time matches to the second.
if (Test-Path -LiteralPath $lockFile) {
    $previousPid = 0
    $startedAt = ""
    $recorded = (Get-Content -LiteralPath $lockFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($recorded) {
        $parts = @($recorded -split "\s+" | Where-Object { $_ })
        if ($parts.Count -ge 1) { [void][int]::TryParse($parts[0], [ref] $previousPid) }
        if ($parts.Count -ge 2) { $startedAt = $parts[1] }
    }
    $other = $null
    if ($previousPid -gt 0 -and $previousPid -ne $PID) {
        $other = Get-Process -Id $previousPid -ErrorAction SilentlyContinue
    }
    if ($other -and $startedAt) {
        $same = $false
        try {
            $same = ((Get-Date $other.StartTime).ToUniversalTime().ToString("yyyyMMddTHHmmssZ") -eq $startedAt)
        } catch {
            # A process we cannot read the start time of is not one we can
            # claim is ours. Treat the marker as stale rather than blocking.
            $same = $false
        }
        if (-not $same) { $other = $null }
    }
    if ($other) {
        $what = ""
        try { $what = " - $($other.ProcessName)" } catch { }
        throw ("Another build is already building the runtime in this tree (process $previousPid$what).`n" +
               "  Two of them delete and unpack $work at the same time, and the one that`n" +
               "  loses fails with an interpreter that has vanished. Wait for it, or stop it:`n" +
               "      Stop-Process -Id $previousPid`n" +
               "  The marker is $lockFile.")
    }
    # Stale: either nothing is running under that id, or something else is.
    Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
}
$myStart = (Get-Date (Get-Process -Id $PID).StartTime).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
Set-Content -LiteralPath $lockFile -Value ("{0}  {1}  {2:u}  {3}" -f $PID, $myStart, (Get-Date), $vendorDir)

Show-ScannerAdvisory

Head "Unpacking $PythonZipName"
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $python -Force | Out-Null
[System.IO.Compression.ZipFile]::ExtractToDirectory($embedZip, $python)

if (-not (Test-Path -LiteralPath $exe)) {
    throw "$PythonZipName does not contain python.exe at its root, so it is not the embeddable build."
}

# The embeddable build ships with site-packages switched off. Left as it is,
# pip installs into a folder the interpreter never looks in and every import
# the engine needs fails with the libraries sitting right there. provision.ps1
# and Prerequisites.cs both patch this too; doing it here is what lets the
# finished zip be unzipped and used without any further step.
Enable-SitePackages
New-Item -ItemType Directory -Path (Join-Path $python "Lib\site-packages") -Force | Out-Null

$version = (Invoke-Python -What "Checking the interpreter" -Arguments @("-V")).Trim()
Say "interpreter: $version"

# ---------------------------------------------------------------------------
# 4. pip. Carried inside get-pip.py, so this needs no network either.
# ---------------------------------------------------------------------------
Head "Installing pip into it"
# --no-setuptools / --no-wheel keep get-pip from going to PyPI for the two
# packages it only installs by default; nothing here builds a source
# distribution, so neither is needed.
Say "get-pip.py (its own copy of pip, no network)"
# --no-setuptools / --no-wheel keep get-pip from fetching the two packages it
# only installs by default. They are get-pip's own options and have been for
# years, but a bootstrap script is not something we pin - if a future one
# stops recognising them, the flags are dropped rather than the build.
try {
    $null = Invoke-Python -What "get-pip.py" -Arguments @(
        $getPip, "--no-warn-script-location", "--no-input", "--disable-pip-version-check",
        "--no-setuptools", "--no-wheel")
} catch {
    Say "get-pip.py did not accept the offline flags; trying again without them"
    Say ($_.Exception.Message -split "`r?`n" | Select-Object -First 3 | Out-String).Trim()
    $null = Invoke-Python -What "get-pip.py" -Arguments @(
        $getPip, "--no-warn-script-location", "--no-input", "--disable-pip-version-check")
}

# ---------------------------------------------------------------------------
# 5. The engine's libraries, from the bundled wheels only.
# ---------------------------------------------------------------------------
Head "Installing the engine's libraries from vendor\wheels"
Say ("{0} wheels, {1:N1} MB" -f $wheels.Count, ((($wheels | Measure-Object Length -Sum).Sum) / 1MB))

# Is every wheel actually whole?
#
# A wheel is a zip. A download cut short loses the central directory at
# the end of the file and will not open at all - which is worth finding
# HERE, by name, rather than twenty minutes later as "module numpy has
# no attribute '__version__'" with nothing pointing at the wheel.
#
# This folder is reused between runs, so one bad download survives every
# retry until something looks at it. Opening each central directory
# costs about a second for the lot.
Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
$damaged = @()
foreach ($w in $wheels) {
    try {
        $zip = [System.IO.Compression.ZipFile]::OpenRead($w.FullName)
        try {
            if (@($zip.Entries).Count -lt 1) { $damaged += $w }
        } finally { $zip.Dispose() }
    } catch {
        $damaged += $w
    }
}
if ($damaged.Count -gt 0) {
    foreach ($w in $damaged) {
        Write-Host ("  unreadable wheel, deleting: {0}" -f $w.Name) -ForegroundColor Yellow
        Remove-Item -LiteralPath $w.FullName -Force -ErrorAction SilentlyContinue
    }
    throw ("{0} wheel(s) in vendor\wheels are not readable zips and have been deleted.`n" -f $damaged.Count +
           "  A truncated download stays a valid-looking file, so pip installs part of`n" +
           "  the package and says nothing. Re-run the build to collect them again.")
}
# --no-index is the point: not "prefer the wheels", but "only the wheels". A
# build that silently reached PyPI here would produce a zip nobody can audit,
# and would hide a wheel that fetch-vendor.ps1 failed to collect.
Say "this is the slow one: pip unpacking the engine's libraries into the runtime"
$null = Invoke-Python -What "pip install -r engine\requirements.txt" -Arguments @(
    "-m", "pip", "install", "--only-binary=:all:", "-r", $requirements,
    "--no-index", "--find-links", $wheelDir,
    "--no-cache-dir", "--no-warn-script-location", "--disable-pip-version-check")

# MetaTrader5 is Windows-only and deliberately marked optional in
# requirements.txt, so it is bundled by name rather than by the requirement
# file. Without it the desk installs fine and then cannot talk to the
# terminal - and the old code fetched it from PyPI on the customer's machine
# at first run, which is the thing this build exists to stop.
$mt5 = @($wheels | Where-Object { $_.Name -like "MetaTrader5-*" })
if ($mt5.Count -gt 0) {
    Say "MetaTrader5 ($($mt5[0].Name))"
    $run = Invoke-PythonRaw -Phase "installing MetaTrader5" -Arguments @(
        "-m", "pip", "install", "MetaTrader5", "--no-index", "--find-links", $wheelDir,
        "--no-cache-dir", "--no-warn-script-location", "--disable-pip-version-check")
    $out = $run.Text
    $code = $run.Code
    if ($code -ne 0) {
        # Not fatal: the engine imports it optionally and says so. But it is
        # the one library a trader is most likely to miss, so it is loud.
        Write-Host "  MetaTrader5 could not be installed into the runtime - the desk will" -ForegroundColor Yellow
        Write-Host "  start, but it cannot reach the terminal until it is repaired:" -ForegroundColor Yellow
        Write-Host (($out.Trim() -split "`r?`n" | Select-Object -Last 5) -join [Environment]::NewLine) -ForegroundColor Yellow
    } else {
        Say "MetaTrader5 installed"
    }
} else {
    Write-Host "  no MetaTrader5 wheel in vendor\wheels - the desk will not reach the terminal" -ForegroundColor Yellow
    Write-Host "  until it is installed; fetch-vendor.ps1 collects it when it can." -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------
# 6. The Visual C++ runtime, next to python.exe.
# ---------------------------------------------------------------------------
# The wheels' compiled modules import vcruntime140.dll, vcruntime140_1.dll and
# msvcp140.dll. The embeddable Python carries the first; the other two come
# with the VC++ redistributable, which a machine that has never run a C++
# program may not have. Shipping them next to python.exe is what makes "no
# prerequisite downloads" true rather than nearly true: a DLL that sits in the
# same folder as the .exe that needs it wins without being registered
# anywhere.
Head "Visual C++ runtime"
$dllNames = @("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll",
              "msvcp140_1.dll", "msvcp140_2.dll", "concrt140.dll")
$sources = @()
if ($VcRuntimeDir) { $sources += $VcRuntimeDir }
if ($env:SystemRoot) {
    $system32 = Join-Path $env:SystemRoot "System32"
    # A 32-bit PowerShell is shown SysWOW64 as "System32", which would put
    # 32-bit DLLs next to a 64-bit python.exe and fail every import with a
    # message about the wrong machine type. Sysnative is the real folder.
    if (-not [Environment]::Is64BitProcess) {
        $native = Join-Path $env:SystemRoot "Sysnative"
        if (Test-Path -LiteralPath $native) { $system32 = $native }
    }
    $sources += $system32
}
$copied = @()
foreach ($dll in $dllNames) {
    $dst = Join-Path $python $dll
    if (Test-Path -LiteralPath $dst) { $copied += "$dll (from the embeddable build)"; continue }
    foreach ($dir in $sources) {
        $src = Join-Path $dir $dll
        if (Test-Path -LiteralPath $src) {
            Copy-Item -LiteralPath $src -Destination $dst -Force
            $copied += $dll
            break
        }
    }
}
foreach ($c in $copied) { Say $c }
foreach ($required in @("vcruntime140.dll", "msvcp140.dll")) {
    if (-not (Test-Path -LiteralPath (Join-Path $python $required))) {
        if ($SkipVcRuntime) {
            Write-Host "  $required is not on this machine and -SkipVcRuntime was given." -ForegroundColor Yellow
            Write-Host "  pandas and scikit-learn will not import on a machine that lacks it." -ForegroundColor Yellow
        } else {
            throw ("$required could not be found, and the engine's compiled libraries need it.`n" +
                   "  Install the Microsoft Visual C++ 2015-2022 Redistributable (x64) on this`n" +
                   "  build machine - it puts the DLLs in C:\Windows\System32 - or point`n" +
                   "  -VcRuntimeDir at a folder that has them.`n" +
                   "  (-SkipVcRuntime packages the runtime anyway, for a diagnostic build.)")
        }
    }
}

# ---------------------------------------------------------------------------
# 7. Trim what nothing imports.
# ---------------------------------------------------------------------------
Assert-Interpreter -Phase "the trimming step"
$site = Join-Path $python "Lib\site-packages"

# Measure before and after, because the answer decides where to look.
#
# When 28 of 34 distributions turn up without an __init__.py, "something
# on this machine is deleting files" and "this script deleted them" look
# identical in the output - and this step is the only thing standing
# between pip finishing and the check noticing. One count on each side
# of it settles which, and costs a directory listing.
$hollowBefore = @(Get-HollowPackages)

# Filtered by extension, never with -Include.
#
# -Include is only applied when the path carries a wildcard; -LiteralPath
# exists precisely to switch wildcard processing off, so the pair silently
# matches EVERYTHING. This line reported "dropped 12192 bytecode files"
# and had in fact deleted every file under the runtime - python.exe, the
# DLLs, and the __init__.py of 28 packages. That is the whole mystery:
# the interpreter that kept vanishing, the libraries that would not
# survive, the numpy with no __version__, and an antivirus hunt for a
# deleter that was this script.
$pyc = @(Get-ChildItem -LiteralPath $python -Recurse -File -ErrorAction SilentlyContinue |
         Where-Object { $_.Extension -eq ".pyc" -or $_.Extension -eq ".pyo" })
# A second lock on the same door. The filter above is correct now, but
# this loop deletes whatever it is handed, and when it was handed the
# whole runtime it removed it without a word. Anything that is not
# bytecode stops the build instead.
$stray = @($pyc | Where-Object { $_.Extension -ne ".pyc" -and $_.Extension -ne ".pyo" })
if ($stray.Count -gt 0) {
    throw ("The trimming step was about to delete {0} file(s) that are not bytecode, " -f $stray.Count +
           "starting with $($stray[0].FullName).`n" +
           "  Refusing: this is how the runtime was emptied while reporting that it had " +
           "dropped bytecode.")
}
foreach ($f in $pyc) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue }
$cacheDirs = @(Get-ChildItem -LiteralPath $python -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue)
foreach ($d in $cacheDirs) { Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Say ("dropped {0} bytecode files and {1} __pycache__ folders" -f $pyc.Count, $cacheDirs.Count)

if (-not $KeepTests) {
    # Several wheels ship their own test suite. pandas' alone is bigger than
    # the rest of the library, and the longest paths in the runtime are inside
    # them - the sort of thing that turns into a "path too long" during
    # extraction on a machine with a long user name. Nothing imports them.
    $testDirs = @(Get-ChildItem -LiteralPath $site -Recurse -Directory -ErrorAction SilentlyContinue |
                  Where-Object { $_.Name -in @("tests", "test") })
    # Only ones inside a package: a top-level "tests" folder is not something
    # pip installs, and deleting it would be guesswork.
    $testDirs = @($testDirs | Where-Object { $_.FullName.StartsWith($site) -and
                    (Split-Path $_.FullName -Parent) -ne $site })
    foreach ($d in $testDirs) { Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue }
    Say ("dropped {0} test folders" -f $testDirs.Count)
}

# ---------------------------------------------------------------------------
# 8. Prove it works before it is packaged.
# ---------------------------------------------------------------------------
# This is the part that makes the rest worth doing. -I isolates the run from
# this machine: no PYTHONPATH, no PYTHONHOME, no user site-packages. If an
# import below succeeds, it succeeded on what is in the zip and nothing else.
# Check the install the moment it is made, not only when an import fails
# at the end. "numpy has no attribute __version__" is the symptom seen
# twenty minutes and two repair passes later; "numpy was installed
# without its __init__.py" is the same fact, named, here.
$hollowNow = @(Get-HollowPackages)
if ($hollowNow.Count -gt 0) {
    Write-Host ("  installed but incomplete: {0}" -f (($hollowNow | Select-Object -First 12) -join ", ")) -ForegroundColor Yellow
    if ($hollowBefore.Count -ge $hollowNow.Count) {
        # They were already like that when pip finished. Nothing between
        # pip and here touched them, so the install itself is the place
        # to look - not a scanner, and not this script.
        Write-Host ("  {0} of them were already incomplete when pip finished, before this" -f $hollowBefore.Count) -ForegroundColor Yellow
        Write-Host "  script removed anything - so they were never fully written." -ForegroundColor Yellow
        $script:HollowAtInstall = $true
    } else {
        # They were whole, and the trimming step is between the two counts.
        Write-Host ("  they were whole when pip finished ({0} incomplete) and are not now ({1})." -f $hollowBefore.Count, $hollowNow.Count) -ForegroundColor Yellow
        Write-Host "  The trimming step above is the only thing in between." -ForegroundColor Yellow
        $script:HollowAfterTrim = $true
    }
}

Head "Verifying the runtime in isolation"
$imports = "import sys, fastapi, uvicorn, numpy, pandas, scipy, sklearn, pydantic, websockets, httpx, openpyxl, tzdata; print('ok', sys.version.split()[0], numpy.__version__, pandas.__version__, sklearn.__version__)"
$run = Invoke-PythonRaw -Phase "verifying the runtime" -Arguments @("-I", "-c", $imports)
# A failure here used to end the build. Most of the time what it means is
# that site-packages was damaged while this was being assembled - the same
# thing that takes python.exe - and that is repairable from the wheels that
# are still sitting in vendor\wheels. Try once, then decide.
if ($run.Code -ne 0 -and (Repair-Libraries -Phase "the build")) {
    $run = Invoke-PythonRaw -Phase "verifying the runtime after the repair" -Arguments @("-I", "-c", $imports)
}
$report = $run.Text
$code = $run.Code
if ($code -ne 0) {
    $advice = ""

    # Name the packages that lost their __init__.py, and lead with the
    # scanner when the scanner is in fact watching. The old text asserted
    # "it is not Defender" from one machine where that had been checked,
    # and then shipped to machines where it was.
    # Which module could not produce its version, so the probe asks about
    # the right one rather than always about numpy.
    $blamed = "numpy"
    $m = [regex]::Match($report, "module '([A-Za-z0-9_\.]+)' has no attribute")
    if ($m.Success) { $blamed = $m.Groups[1].Value }
    $where = Get-ImportDiagnosis -Module $blamed
    if ($where) {
        $advice += ("`n  Where '$blamed' actually came from, asked of the packaged`n" +
                    "  interpreter itself:`n" +
                    (($where.Trim() -split "`r?`n" | ForEach-Object { "      $_" }) -join [Environment]::NewLine) + "`n")
    }

    $hollow = @(Get-HollowPackages)
    if ($hollow.Count -gt 0) {
        $advice += ("`n  These packages are present but hollow - the folder is there and its`n" +
                    "  __init__.py is not, which is why the import succeeds and the version`n" +
                    "  is missing. Files were deleted after pip wrote them:`n" +
                    "      " + (($hollow | Select-Object -First 12) -join ", "))
        if ($hollow.Count -gt 12) { $advice += (" ... and " + ($hollow.Count - 12) + " more") }
        $advice += "`n"
    }

    if (Test-ScannerWatching) {
        $advice += ("`n  Windows Defender real-time protection is on and this folder is not`n" +
                    "  excluded. That is the first thing to rule out, in an administrator`n" +
                    "  PowerShell:`n" +
                    "      Add-MpPreference -ExclusionPath '$work'`n" +
                    "  then run this build again.`n")
    }

    if ($script:HollowAtInstall) {
        # Measured, not guessed: they were already incomplete the moment
        # pip returned. Sending someone to hunt a deleter from here has
        # cost this investigation several hours.
        $advice += ("`n  Those packages were already incomplete when pip finished, before`n" +
                    "  anything here deleted a file - so nothing is removing them after`n" +
                    "  the fact. The install itself is where to look:`n" +
                    "      powershell -ExecutionPolicy Bypass -File installer\tools\prepare-runtime.ps1 -Force -Verbose`n" +
                    "  and read pip's own output for the packages named above.`n")
    }
    elseif ($script:LibraryRepairs -gt 0 -or $script:Restores -gt 0) {
        # Said plainly, because builds have been lost to this and the next
        # step is not another build.
        #
        # This used to assert outright that it was not Defender. That was
        # true of the ONE machine it was written on - real-time protection
        # off, SecurityCenter2 listing nothing else - and the conclusion
        # travelled to machines where protection was on and the folder was
        # not excluded, telling their owners to rule out the one cause that
        # was staring at them from the top of the same run. Hence the
        # scanner block above, which tests rather than remembers.
        $advice += ("`n  This runtime was repaired during the build and still does not work, so`n" +
                   "  something on this machine is removing files faster than they can be put`n" +
                   "  back. Have Windows name it:`n" +
                   "      powershell -ExecutionPolicy Bypass -File installer\tools\find-the-deleter.ps1 -Arm`n" +
                   "          (in an administrator PowerShell)`n" +
                   "      ... run this build again and let it fail ...`n" +
                   "      powershell -ExecutionPolicy Bypass -File installer\tools\find-the-deleter.ps1 -Report`n" +
                   "      powershell -ExecutionPolicy Bypass -File installer\tools\find-the-deleter.ps1 -Off`n" +
                   "  Or sidestep it entirely by assembling the runtime somewhere else:`n" +
                   "      `$env:AURION_RUNTIME_WORK = 'C:\rtbuild'")
    }
    throw ("The packaged Python cannot import the engine's libraries:`n" +
           (($report.Trim() -split "`r?`n" | Select-Object -Last 25) -join [Environment]::NewLine) + "`n" +
           "  A runtime that fails here would fail on the customer's machine, so the build stops." +
           $advice)
}
Say $report.Trim()

# MetaTrader5 imports its own compiled module; a machine without the terminal
# still imports it, so this only proves the wheel landed intact.
try {
    $mt5Run = Invoke-PythonRaw -Phase "importing MetaTrader5" `
        -Arguments @("-I", "-c", "import MetaTrader5; print('MetaTrader5 imports')")
    $mt5Out = $mt5Run.Text
    $mt5Code = $mt5Run.Code
    if ($mt5Code -eq 0) { Say $mt5Out.Trim() }
    else { Write-Host "  MetaTrader5 does not import here; the desk will run without the terminal" -ForegroundColor Yellow }
} catch { }

# pip's own dependency audit. Not fatal - a wheel that needs something newer
# than the pin would already have failed the import above - but it is the one
# place a half-satisfied requirement shows up by name.
$audit = (Invoke-PythonRaw -Phase "auditing the libraries" -Arguments @("-I", "-m", "pip", "check")).Text.Trim()
if ($audit -and $audit -notmatch "No broken requirements found") {
    Write-Host "  pip check:" -ForegroundColor Yellow
    Write-Host $audit -ForegroundColor Yellow
}

$pipRun = Invoke-PythonRaw -Phase "checking pip in the finished runtime" -Arguments @("-I", "-m", "pip", "--version")
$pipOut = $pipRun.Text.Trim()
$pipCode = $pipRun.Code
if ($pipCode -ne 0) { throw "The packaged Python has no working pip, so it cannot be repaired offline: $pipOut" }
Say $pipOut

# ---------------------------------------------------------------------------
# 9. Package it.
# ---------------------------------------------------------------------------
Head "Packaging $OutputName"
# .part, so an interrupted build cannot leave a half-written zip that the
# next one would happily ship. Built by concatenation, not "$output.part":
# inside a double-quoted string that is a member access, and a string has no
# .part.
$part = $output + ".part"
if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Force }

Assert-Interpreter -Phase "packaging"
$files = @(Get-ChildItem -LiteralPath $python -Recurse -File)
$rawMb = (($files | Measure-Object Length -Sum).Sum / 1MB)
Say ("{0} files, {1:N1} MB uncompressed" -f $files.Count, $rawMb)

# includeBaseDirectory = $false: python.exe has to be at the root of the zip,
# because the installer unzips it straight into runtime\python.
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $python, $part, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Move-Item -LiteralPath $part -Destination $output -Force

$zipBytes = (Get-Item -LiteralPath $output).Length
Say ("{0}, {1:N1} MB" -f $OutputName, ($zipBytes / 1MB))

Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue

Write-Host ""
if ($script:Restores -gt 0) {
    # The zip is sound - it proved itself by importing in isolation above -
    # but a machine that removes a build's interpreter will do it again, and
    # next time it may be during the one phase that cannot be repaired.
    Write-Host ("  python.exe was removed from under this build {0} time(s) and put back." -f $script:Restores) -ForegroundColor Yellow
    Write-Host "  The runtime was verified after that, so this zip is good. The machine is not:" -ForegroundColor Yellow
    foreach ($line in (Get-DefenderEvidence -PathLike $python)) { Write-Host $line -ForegroundColor Yellow }
    Write-Host "      Add-MpPreference -ExclusionPath '$work'        (administrator PowerShell)" -ForegroundColor Yellow
    Write-Host "      or build with -Work D:\build-scratch, somewhere already excluded" -ForegroundColor Yellow
    Write-Host ""
}
Write-Host ("  runtime ready: {0} ({1:N1} MB, {2:N1} MB unpacked)" -f
            $output, ($zipBytes / 1MB), $rawMb) -ForegroundColor Green
Write-Host "  the installer unpacks this; it runs no pip on the target machine" -ForegroundColor Green
Write-Host ""
