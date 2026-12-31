<#
    Bring D:\AURION-BUILD up to date, and say what arrived.

    Written because "I pulled but I do not see the change" has now cost
    several rounds, and every time the code was on the branch and the
    build tree was not.

    The usual cause is a branch with no upstream. These instructions:

        git fetch origin main
        git checkout -f -B main FETCH_HEAD

    create a local branch that tracks nothing, so a later bare `git pull`
    has nowhere to pull from. It prints a complaint and leaves the tree
    untouched, which from the outside looks exactly like a pull that
    worked and changed nothing.

    This fetches the branch by name - never relying on tracking - shows
    the commits that are about to land, and refuses to throw away local
    edits without being told to.

        powershell -ExecutionPolicy Bypass -File scripts\update-build-tree.ps1

    Local changes do not stop it. A build tree is a deployment, not a
    place to develop: refusing to update because a file was pasted in to
    test a fix is how a machine ends up three commits behind while its
    owner believes it is current. They are written out as a patch under
    data\local-changes\ first, so nothing is lost and `git apply` brings
    them back; then the branch is taken exactly as GitHub has it.

    Add -Keep to get the old behaviour: stop, and change nothing.

    A file deleted on the branch is deleted here too. `git reset --hard`
    removes the ones git is tracking; this also sweeps away untracked
    leftovers, which is the other half of the same complaint - a file
    that was removed upstream but stayed on disk because an earlier
    checkout left it behind, so the build kept compiling it.

    Protected from that sweep, because they are expensive or secret and
    git ignores them anyway: installer\vendor, node_modules, .venv_dev,
    every .env and data directory.

    Add -Deep to also throw away compiled build output (installer\build,
    installer\output, every bin and obj) so the next MSI is built from
    nothing but what GitHub just sent.
#>

[CmdletBinding()]
param(
    # main: see the note in update-installed-desk.ps1. A default pointing at
    # a deleted working branch is a script that only fails.
    [string] $Branch = "main",
    # Kept because it is in every note and every habit. It was the way
    # to say "yes, discard my changes"; that is now what happens anyway,
    # with the changes saved first, so passing it changes nothing.
    [switch] $Force,
    # The opposite, for the rare case where this folder really is being
    # edited: stop, and let the person decide.
    [switch] $Keep,
    [switch] $Deep
)

$ErrorActionPreference = "Stop"

function Say  { param([string] $T) Write-Host "  $T" }
function Head { param([string] $T) Write-Host ""; Write-Host $T -ForegroundColor Cyan }
function Good { param([string] $T) Write-Host "  $T" -ForegroundColor Green }
function Warn { param([string] $T) Write-Host "  $T" -ForegroundColor Yellow }

# Run git, print what it says, and hand back its exit code.
#
# Why this exists. PowerShell turns a native program's stderr into
# ErrorRecord objects the moment you merge it into the pipeline with
# `2>&1`, and with $ErrorActionPreference = "Stop" the first one of those
# is a terminating error. git writes ordinary progress to stderr - "From
# https://github.com/AxiaSoft/AURION" is stderr, not a failure - so
#
#     git fetch origin $Branch 2>&1 | ForEach-Object { Say $_ }
#
# killed this script on a fetch that had just succeeded, with a
# NativeCommandError pointing at the line that printed the good news.
# Here stderr comes back as plain text and nothing but the exit code is
# allowed to decide that something went wrong.
#
# Named Invoke-Git, NOT Git. PowerShell resolves commands
# case-insensitively and puts functions ahead of programs on the path,
# so a function called Git swallowed every plain `git rev-parse --short
# HEAD` in this file: "rev-parse" bound to -Arguments, "--short" had
# nowhere to go, and the whole updater died on its first line with
# "A positional parameter cannot be found that accepts argument
# '--short'" - on the one machine whose job is to pull the code.
function Invoke-Git {
    param(
        # Positions are pinned. Left implicit, a switch declared after an
        # array parameter is itself positional, and PowerShell 5.1 then
        # tried to put the argument array into -Quiet: "Cannot convert
        # value System.Object[] to type SwitchParameter". Callers also
        # name -Arguments, so neither side depends on an ordering rule.
        [Parameter(Mandatory = $true, Position = 0)] [string[]] $Arguments,
        [Parameter()] [switch] $Quiet
    )
    # Local to this function; the caller's "Stop" is untouched.
    $ErrorActionPreference = "Continue"
    & git @Arguments 2>&1 | ForEach-Object {
        $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message }
                else { [string] $_ }
        if (-not $Quiet -and $line.Trim().Length -gt 0) { Say $line.TrimEnd() }
    }
    return $LASTEXITCODE
}

# Run from the repository, wherever this script was called from.
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $root

Write-Host ""
Write-Host "  AURION build tree update" -ForegroundColor White
Write-Host "  ------------------------" -ForegroundColor White
Say "folder  $root"
Say "branch  $Branch"

if (-not (Test-Path ".git")) {
    Warn "This is not a git checkout. Nothing to update."
    exit 1
}

# ---------------------------------------------------------------------------
# What is here now
# ---------------------------------------------------------------------------
$before = (git rev-parse --short HEAD).Trim()
# Tracked edits only.
#
# --porcelain also lists untracked files, and in this folder those are
# data\runtime.env, data\logs\, update_backups\ - everything a build
# tree writes about itself. Counting them called a clean machine "13
# local changes", saved an empty patch, and then blamed line endings,
# because the tracked diff behind those 13 entries was empty. What is
# untracked is never overwritten by a reset, so it is not this
# section's business; the sweep below decides what to remove.
$dirty  = @(git status --porcelain --untracked-files=no)

Head "Before"
Say "at $before  $((git log -1 --format='%s').Trim())"

if ($dirty.Count -gt 0) {
    Warn "$($dirty.Count) local change(s) in this folder:"
    $dirty | Select-Object -First 8 | ForEach-Object { Say "    $_" }
    if ($dirty.Count -gt 8) { Say "    ... and $($dirty.Count - 8) more" }

    if ($Keep) {
        Write-Host ""
        Warn "-Keep given; stopping so none of that is lost."
        Warn "Keep them:     git stash"
        Warn "Then run this again."
        exit 2
    }

    # Why this no longer refuses.
    #
    # It used to stop and ask for -Force, which is the correct instinct
    # for a working copy and the wrong one for a build tree. This folder
    # is a deployment: nobody develops in it, and the "local changes"
    # are almost always something that was pasted in to test a fix, or a
    # line-ending difference nobody made on purpose. Refusing turned a
    # one-command update into the same four-step dance every time -
    # which is how a machine sat three commits behind while its owner
    # believed it was current, and read the resulting failures as bugs.
    #
    # So it takes the branch. It does not throw the changes away: they
    # are written out as a patch first, which can be read, kept, or
    # applied again with `git apply`.
    $sameButWhitespace = $false
    try {
        $realDiff = @(git diff --ignore-all-space --ignore-blank-lines --name-only HEAD 2>$null)
        $sameButWhitespace = ($realDiff.Count -eq 0)
    } catch { }

    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $saveDir = Join-Path $root "data\local-changes"
    New-Item -ItemType Directory -Path $saveDir -Force | Out-Null
    $patch = Join-Path $saveDir "$stamp.patch"
    $patchErr = $patch + ".stderr"
    try {
        # Let Git write the patch itself. Sending a native diff through a
        # PowerShell pipeline turns ordinary CRLF warnings into ErrorRecord
        # objects under $ErrorActionPreference = Stop, so a perfectly good
        # backup used to be reported as failed and was then overwritten by the
        # hard reset below. --output keeps the bytes out of that pipeline.
        $savedPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = "Continue"
            & git diff HEAD --binary "--output=$patch" 2> $patchErr
            $patchExit = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $savedPreference
        }
        if ($patchExit -ne 0) { throw "git diff failed (exit $patchExit)" }
        if ((Test-Path -LiteralPath $patch) -and ((Get-Item -LiteralPath $patch).Length -gt 0)) {
            Good "saved to  data\local-changes\$stamp.patch   (git apply that file to get them back)"
        } else {
            Remove-Item -LiteralPath $patch -Force -ErrorAction SilentlyContinue
            # A dirty tracked tree with no binary diff is not safe to reset.
            # Stop rather than claim a patch exists when Git did not write one.
            throw "git diff wrote an empty patch"
        }
    } catch {
        Remove-Item -LiteralPath $patch -Force -ErrorAction SilentlyContinue
        Warn "could not write the patch: $($_.Exception.Message)"
        Warn "Stopping before reset so the local changes remain intact."
        exit 5
    } finally {
        Remove-Item -LiteralPath $patchErr -Force -ErrorAction SilentlyContinue
    }

    if ($sameButWhitespace -and $dirty.Count -gt 0) {
        # Worth naming, because it comes back every single time until
        # it is fixed, and it is not an edit anybody made.
        Warn "Those files differ only in whitespace or line endings - nobody edited them."
        Warn "An editor or a copy/paste rewrote CRLF as LF, or the reverse. Fix it once:"
        Warn "    git config --global core.autocrlf true"
    }

    Warn "Taking the branch as it is on GitHub."
}

# ---------------------------------------------------------------------------
# Fetch by name, never by tracking
# ---------------------------------------------------------------------------
Head "Fetching"
$code = Invoke-Git -Arguments @("fetch", "origin", $Branch)
if ($code -ne 0) {
    Warn "Could not reach GitHub. Check the connection and try again."
    exit 3
}

$target = (git rev-parse --short FETCH_HEAD).Trim()
if ($target -eq $before -and $dirty.Count -eq 0) {
    Head "Already up to date"
    Say "at $target - nothing new on $Branch."
    Write-Host ""
    exit 0
}

# ---------------------------------------------------------------------------
# What is about to land
# ---------------------------------------------------------------------------
$incoming = @(git log --oneline "$before..FETCH_HEAD" 2>$null)
if ($incoming.Count -gt 0) {
    Head "Arriving ($($incoming.Count) commit(s))"
    $incoming | Select-Object -First 15 | ForEach-Object { Say $_ }
    if ($incoming.Count -gt 15) { Say "... and $($incoming.Count - 15) more" }
}

Head "Updating"
$code = Invoke-Git -Arguments @("reset", "--hard", "FETCH_HEAD")
if ($code -ne 0) {
    Warn "The reset failed. Nothing was changed."
    exit 4
}

# Point the branch at origin, so a plain `git pull` works from now on.
$null = Invoke-Git -Arguments @("branch", "--set-upstream-to=origin/$Branch") -Quiet

$after = (git rev-parse --short HEAD).Trim()

# ---------------------------------------------------------------------------
# Remove what the branch removed
#
# reset --hard has already deleted the tracked files that went away. What
# it never touches is an untracked file - and a file deleted upstream
# often survives exactly that way, because some earlier checkout wrote it
# while it was still tracked and nothing has owned it since. It then sits
# in the build tree looking current.
# ---------------------------------------------------------------------------
Head "Sweeping"

# Never sweep these: they are costly to rebuild or hold secrets, and git
# ignores them, so they are untracked by design.
$keep = @(
    "-e", "installer/vendor",
    "-e", "node_modules",
    "-e", ".venv_dev",
    "-e", "*.env",
    "-e", "panel.token",
    "-e", "seed.key",
    "-e", "data/",
    # runtime/ holds this tree's own Python - the FIRST interpreter the
    # build looks for, and on a machine with no system Python the only
    # one. It is untracked, so the sweep deleted it, and the next build
    # stopped with "No usable Python was found" on a machine that had
    # been building happily for weeks. It went unnoticed for as long as
    # it did because the script used to die at the fetch and never
    # reached this line.
    "-e", "runtime/"
)

# Built as a plain array and splatted into git itself. The dry run used
# to splat $keep in the middle of a hand-written command line, which is
# one more thing to get wrong in a section that has already cost two
# failed builds.
# And none of it may fail the update.
#
# The code that matters - fetch, reset - has already run and succeeded
# by the time this starts. Twice now a fault in this housekeeping has
# ended the script with exit 1 on a tree that was perfectly up to date,
# which reads as "the update did not finish cleanly" and sends someone
# looking for a problem upstream that is not there.
try {
    $dryRun = @("clean", "-nd") + $keep
    $stray = @(@(& git @dryRun 2>$null) | ForEach-Object { $_ -replace "^Would remove ", "" })
    if ($stray.Count -gt 0) {
        Say "$($stray.Count) leftover file(s)/folder(s) not on the branch:"
        $stray | Select-Object -First 10 | ForEach-Object { Say "    $_" }
        if ($stray.Count -gt 10) { Say "    ... and $($stray.Count - 10) more" }
        $removeArgs = @("clean", "-fd") + $keep
        # Do not hand this variable-length array to the wrapper's optional
        # switch. Windows PowerShell 5.1 can bind that array to -Quiet even
        # when -Arguments is named, producing:
        #
        #   Cannot convert value "System.Object[]" to type SwitchParameter
        #
        # `git clean` is housekeeping, not a command whose chatter belongs in
        # the update report. Run it directly, hide its ordinary file list, and
        # use its exit code explicitly. There is therefore no PowerShell
        # parameter binder between the array and git.
        & git @removeArgs 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "git clean failed (exit $LASTEXITCODE)" }
        Good "removed."
    } else {
        Say "nothing left over."
    }
} catch {
    Warn "the sweep could not run: $($_.Exception.Message)"
    Warn "the branch is still in place - leftovers, if any, were not removed."
}

if ($Deep) {
    $built = @(
        "installer\build", "installer\output",
        "installer\window\bin", "installer\window\obj",
        "installer\shell\setup\bin", "installer\shell\setup\obj",
        "installer\shell\uninstall\bin", "installer\shell\uninstall\obj"
    )
    $gone = 0
    foreach ($b in $built) {
        if (Test-Path $b) { Remove-Item -Recurse -Force $b; $gone++ }
    }
    Say "-Deep: removed $gone build output folder(s); the next build starts clean."
}

# ---------------------------------------------------------------------------
# Prove it
# ---------------------------------------------------------------------------
Head "After"
Good "at $after  $((git log -1 --format='%s').Trim())"

$changes = @(git diff --name-status "$before..$after" 2>$null)
$added   = @($changes | Where-Object { $_ -match "^A" })
$deleted = @($changes | Where-Object { $_ -match "^D" })
$edited  = @($changes | Where-Object { $_ -match "^M" })

if ($changes.Count -gt 0) {
    Say ""
    Say "$($changes.Count) file(s): $($added.Count) new, $($edited.Count) changed, $($deleted.Count) deleted."
    $changes | Select-Object -First 10 | ForEach-Object { Say "    $_" }
    if ($changes.Count -gt 10) { Say "    ... and $($changes.Count - 10) more" }
}
if ($deleted.Count -gt 0) {
    Say ""
    Say "Deleted on the branch, and now gone from this folder:"
    $deleted | Select-Object -First 10 | ForEach-Object { Say "    $($_ -replace '^D\s+', '')" }
    if ($deleted.Count -gt 10) { Say "    ... and $($deleted.Count - 10) more" }
}

# The build's own number, rewritten for the commit this folder is now at.
#
# Without it the installed copy deduces a number from its own history -
# which is how a 13 December build reported itself as 26D2001 after first
# reaching GitHub on the 20th. See scripts\stamp-build.mjs.
Head "Build stamp"
try {
    & node (Join-Path $root "scripts/stamp-build.mjs") | ForEach-Object { Say $_ }
} catch {
    Warn "the build stamp could not be written: $($_.Exception.Message)"
}

# The question that actually gets asked: is the thing I came for here?
Head "Spot check"
$look = @(
    "admin/new-seed.py",
    "admin/panel/server.js",
    "admin/start-panel.cmd",
    "admin/start-keyserver.cmd",
    "engine/aurion/prop/hours.py",
    "engine/aurion/runtime/stops.py"
)
foreach ($f in $look) {
    if (Test-Path $f) { Good "$f" } else { Warn "$f   MISSING" }
}

Write-Host ""
Say "Next:  powershell -ExecutionPolicy Bypass -File installer\tools\build-msi.ps1"
Write-Host ""
