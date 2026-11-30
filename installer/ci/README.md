# Building the MSI on GitHub

The workflow is **live** at `.github/workflows/build-msi.yml`. It produces a
real installer on a Windows runner and leaves it as a downloadable artifact,
by running the project's own `installer\tools\build-msi.ps1`; nothing about
the build is reimplemented in it.

## This folder used to hold a copy

It was parked here because GitHub refuses a push that creates or changes
anything under `.github/workflows/` unless the pushing credential holds the
`workflows` permission, which the assistant's app token did not. The
permission has since been granted and the workflow installed, so the copy is
gone — two files that have to be kept identical by hand will not stay
identical, and only one of them was ever the one GitHub read.

Edit `.github/workflows/build-msi.yml` directly.

## What it does

| Job | Runner | What it proves |
|---|---|---|
| `Tests` | ubuntu-latest | the desk and repository suites pass |
| `Installer` | windows-latest | **the C# compiles** under .NET 8, and a finished MSI can be downloaded from the run |

The `Installer` job is the one that matters for the native migration
(`docs/NATIVE-MIGRATION.md`): that work is written without a .NET SDK or
Windows anywhere near it, so this is the only thing standing between it and
guesswork.
