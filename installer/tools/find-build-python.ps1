<#
    Which Python can this BUILD machine use?

    Dot-source it, then call Find-BuildPython:

        . "$PSScriptRoot\find-build-python.ps1"
        $py = Find-BuildPython        # @("py","-3.12") or @("C:\...\python.exe")
        if (-not $py) { ... }

    Written after a build that failed twice over, in two different
    places, for the same reason. build-msi.ps1 printed

        C:\Users\...\AppData\Local\Microsoft\WindowsApps\python.exe

    as the Python it had found, and then fetch-vendor.ps1 said "No
    Python on this build machine" and stopped the build. Both were
    right, and neither was any help: one had found the Microsoft Store
    alias and believed it, the other had tried the same alias, got a
    non-zero exit, and concluded the machine had nothing - on a machine
    where python.org's 3.12 was installed and working.

    The alias is the heart of it. %LOCALAPPDATA%\Microsoft\WindowsApps\
    python.exe is not an interpreter; it is a stub that opens the
    Microsoft Store. Uninstalling the Store Python LEAVES THE STUB
    BEHIND, still first on PATH, so `Get-Command python` keeps
    answering with it long after there is nothing behind it.

    So this never trusts a name. It asks each candidate where it really
    lives and what version it is, refuses anything under WindowsApps,
    and - unlike a bare `Get-Command` - knows the two places a quiet
    python.org install hides: the registry key it always writes, and
    the folders it installs into when PATH was left alone.

    Order, most specific first:

      1. AURION's own runtime\python, if this tree has one;
      2. the py launcher, 3.12 then 3.11 then 3.10;
      3. HKCU/HKLM Software\Python\PythonCore\<v>\InstallPath;
      4. the usual per-user and machine-wide install folders;
      5. uv's own store, %APPDATA%\uv\python and the LOCALAPPDATA twin;
      6. a bare `python`, last, and only if it is 3.10-3.12.

    The engine is pinned to NumPy 1.26.4 - the last official Windows
    wheel that does not need x86-64-v2 - and that wheel exists only for
    CPython 3.9 to 3.12. A 3.13 on the build machine can collect no
    usable wheels, so it is refused here rather than discovered later
    as an MSI that installs and then cannot import numpy.
#>

Set-StrictMode -Version Latest

function Test-BuildPythonCandidate {
    <#  Returns an object: Exe (the real executable, or "") and Why (if
        it was refused, in words). One probe answers both questions
        that matter: where it actually is, and whether its version is
        one the engine's wheels exist for.

        It reports WHY, not just no. The message used to list the
        places it had looked, which is not the same information: on a
        machine whose owner knew Python was installed, "looked in the
        registry" left nothing to act on, and three builds in a row
        failed without anyone learning what was on the disk. #>
    param([string[]] $Candidate)

    $no = { param([string] $Reason) [pscustomobject]@{ Exe = ""; Why = $Reason } }

    if (-not $Candidate -or $Candidate.Count -lt 1) { return (& $no "nothing to try") }

    $tail = @()
    # Not [1..($Count-1)]: on a one-element array that range is 1,0 in
    # PowerShell, which quietly prepends an empty argument. That exact
    # mistake shipped an MSI with no wheels in it once already.
    if ($Candidate.Count -gt 1) { $tail = @($Candidate[1..($Candidate.Count - 1)]) }

    $script = "import sys; print(sys.executable); print('%d.%d' % sys.version_info[:2])"

    # stderr is kept, not discarded. Throwing it away turned every
    # launch failure into a bare exit code: "py -3.12 ran, but exited
    # 101" on a machine where the person was certain 3.12 was there,
    # with the interpreter's own explanation deleted one line earlier.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $out = @()
    $errs = @()
    $code = $null
    try {
        & $Candidate[0] @tail -c $script 2>&1 | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) { $errs += "$($_.Exception.Message)" }
            else { $out += "$_" }
        }
        $code = $LASTEXITCODE
    } catch {
        return (& $no "not on this machine")
    } finally {
        $ErrorActionPreference = $previous
    }

    # The launcher's own codes, which say far more than the number does.
    $said = @($errs | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join "; "
    if ($code -ne 0) {
        $hint = switch ($code) {
            103     { "the py launcher has no such version installed" }
            101     { "the py launcher knows this version but could not start it - the install is registered but broken or removed" }
            9009    { "not on PATH at all" }
            default { "exited $code" }
        }
        if ($said) { $hint = "$hint - $said" }
        return (& $no $hint)
    }

    $lines = @($out | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
    if ($lines.Count -lt 2) { return (& $no "ran, but said nothing useful") }

    $exe = $lines[0]
    $ver = $lines[1]

    # The stub, by whichever name it was reached.
    if ($exe -like "*\WindowsApps\*") {
        return (& $no "the Microsoft Store stub at $exe - not an interpreter")
    }
    if (-not (Test-Path -LiteralPath $exe)) {
        return (& $no "claims to be $exe, which does not exist")
    }

    # NumPy 1.26.4 has no wheel above CPython 3.12.
    try {
        $v = [version] $ver
        if ($v -lt [version] "3.10" -or $v -gt [version] "3.12") {
            return (& $no "$exe is Python $ver - the engine needs 3.10 to 3.12")
        }
    } catch { return (& $no "$exe reported an unreadable version '$ver'") }

    return [pscustomobject]@{ Exe = $exe; Why = "" }
}

function Find-BuildPython {
    <#  Returns an argv array to invoke Python with - @("py","-3.12") or
        @("C:\Python312\python.exe") - or $null. #>
    param([string] $RepoRoot = "")

    $candidates = @()

    if ($RepoRoot) {
        $own = Join-Path $RepoRoot "runtime\python\python.exe"
        if (Test-Path -LiteralPath $own) { $candidates += , @($own) }
    }

    foreach ($v in @("3.12", "3.11", "3.10")) { $candidates += , @("py", "-$v") }

    # Where python.org records what it installed. This key is written
    # even when the installer was told not to touch PATH and not to
    # install the launcher - which is how a perfectly good interpreter
    # becomes invisible to every `Get-Command` on the machine.
    foreach ($v in @("3.12", "3.11", "3.10")) {
        foreach ($hive in @("HKCU:", "HKLM:")) {
            try {
                $key = "$hive\Software\Python\PythonCore\$v\InstallPath"
                $dir = (Get-ItemProperty -Path $key -ErrorAction Stop)."(default)"
                if ($dir) {
                    $exe = Join-Path $dir "python.exe"
                    if (Test-Path -LiteralPath $exe) { $candidates += , @($exe) }
                }
            } catch { }
        }
    }

    # And the folders it uses when nothing was recorded at all.
    foreach ($v in @("312", "311", "310")) {
        foreach ($dir in @(
            (Join-Path $env:LOCALAPPDATA "Programs\Python\Python$v"),
            "C:\Python$v",
            (Join-Path ${env:ProgramFiles} "Python$v")
        )) {
            if (-not $dir) { continue }
            $exe = Join-Path $dir "python.exe"
            if (Test-Path -LiteralPath $exe) { $candidates += , @($exe) }
        }
    }

    # uv's interpreters. uv is how a lot of machines get a Python now,
    # and it installs nowhere this function used to look: not the
    # registry, not Program Files, not PATH. A build box had
    # 'uv python install 3.12' sitting unused in %APPDATA%\uv\python
    # while the build insisted there was no Python at all.
    #
    # Newest first within a version, so 3.12.16 beats 3.12.1.
    foreach ($base in @(
        (Join-Path $env:APPDATA "uv\python"),
        (Join-Path $env:LOCALAPPDATA "uv\python")
    )) {
        if (-not $base -or -not (Test-Path -LiteralPath $base)) { continue }
        foreach ($v in @("3.12", "3.11", "3.10")) {
            $dirs = @(Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue |
                      Where-Object { $_.Name -like "cpython-$v.*" } |
                      Sort-Object Name -Descending)
            foreach ($d in $dirs) {
                $exe = Join-Path $d.FullName "python.exe"
                if (Test-Path -LiteralPath $exe) { $candidates += , @($exe) }
            }
        }
    }

    $candidates += , @("python")

    # Why a script-scoped variable: the caller that prints the advice is
    # several frames away, in another file, and threading a return value
    # through it would mean changing every call site of a function whose
    # whole job is to answer yes or no.
    $script:BuildPythonTried = @()

    foreach ($c in $candidates) {
        $how = (@($c) -join " ")
        $r = Test-BuildPythonCandidate -Candidate $c
        if ($r.Exe) {
            return [pscustomobject]@{
                Argv = @($c)
                Exe  = $r.Exe
                How  = $how
            }
        }
        $script:BuildPythonTried += , [pscustomobject]@{ How = $how; Why = $r.Why }
    }
    return $null
}

function Get-BuildPythonTried {
    <#  What the last Find-BuildPython tried, and why each was refused.
        Empty until it has run. #>
    if (Get-Variable -Name BuildPythonTried -Scope Script -ErrorAction SilentlyContinue) {
        return @($script:BuildPythonTried)
    }
    return @()
}

function Get-BuildPythonAdvice {
    <#  What to say when there is none. The old message - "install
        Python 3.12" - was wrong on the machine that needed it: Python
        3.12 was installed. What was missing was a way to REACH it.

        -UsedSkipRuntime: the message used to list the switches that
        avoid needing Python without mentioning the one the person had
        just typed. Someone passed -SkipRuntime, read "skip", reasonably
        expected it to skip this, and got a wall of text that never
        referred to their command. -SkipRuntime still collects the
        wheels, and collecting wheels needs a pip; say so by name
        instead of leaving them to infer it. #>
    param([switch] $UsedSkipRuntime)

    # What was actually on the disk, and what was wrong with it. This is
    # the part that was missing: "looked in the registry" tells the
    # reader nothing they can act on, and three builds in a row failed
    # on a machine whose owner knew perfectly well that Python was
    # installed. Now the refusal names the interpreter and the reason.
    $tried = @(Get-BuildPythonTried | Where-Object { $_.Why -ne "not on this machine" })
    $found = @()
    if ($tried.Count -gt 0) {
        $found = @("What was tried on this machine, and why each was refused:")
        foreach ($t in $tried) { $found += ("  * {0,-22} {1}" -f $t.How, $t.Why) }
        $found += ""
    }

    # And what the launcher itself believes it has. "py -3.12 exited
    # 101" means the launcher has a 3.12 registered that will not
    # start - usually an install that was moved or removed without the
    # launcher's index being updated. Printing its own inventory turns
    # that from a riddle into a line the reader can check.
    $registered = @()
    try {
        $previous = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $list = @(& py -0p 2>&1 | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
        $ErrorActionPreference = $previous
        if ($LASTEXITCODE -eq 0 -and $list.Count -gt 0) {
            $registered = @("The py launcher reports these installs (py -0p):")
            foreach ($l in $list) { $registered += "  $l" }
            $registered += ""
        }
    } catch { }

    $why = @()
    if ($UsedSkipRuntime) {
        $why = @(
            "-SkipRuntime does not remove the need for Python. It only skips",
            "pre-building runtime-python.zip; the wheels are still collected,",
            "and collecting them needs a pip. Use -SkipWheels or -NoBundle to",
            "build without Python at all.",
            ""
        )
    }

    return @(
        "No usable Python was found on this build machine.",
        ""
    ) + $why + $found + $registered + @(
        "Looked for, in order: this tree's runtime\python, the py launcher",
        "(3.12/3.11/3.10), the python.org registry key, the usual install",
        "folders, uv's store under %APPDATA%\uv\python, and finally a",
        "bare 'python'.",
        "",
        "Two things are refused on purpose:",
        "  * %LOCALAPPDATA%\Microsoft\WindowsApps\python.exe - the Microsoft",
        "    Store stub. Uninstalling the Store Python leaves it behind, still",
        "    first on PATH, answering every `where python` with nothing behind it.",
        "  * Python 3.13 or newer - the engine is pinned to NumPy 1.26.4, whose",
        "    last official Windows wheel is for CPython 3.12.",
        "",
        "Fix it with any of:",
        "  * uv python install 3.12            (fastest, if uv is here)",
        "  * install python.org's Python 3.12 with 'py launcher' ticked, or",
        "  * winget install -e --id Python.Python.3.12",
        "then open a NEW shell (this one inherited the old PATH) and build again.",
        "",
        "To build anyway, knowing the MSI will need the customer's network:",
        "  -SkipWheels   no wheels and no runtime-python.zip",
        "  -NoBundle     no bundled runtime at all"
    )
}
