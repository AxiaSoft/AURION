# CI

Both pipelines are live:

| File | What it covers |
|---|---|
| `workflows/ci.yml` | desk, engine, keyserver and translations, on every push |
| `workflows/build-msi.yml` | the repository suites, then **compiles the C#** on a Windows runner and builds the MSI |

They were parked outside `workflows/` for a long time, because the token that
pushes here was not allowed to create workflow files. That permission has been
granted and they are in place.

`build-msi.yml` matters more than usual now: the native migration
(`docs/NATIVE-MIGRATION.md`) is being written with no .NET SDK and no Windows
in reach, so its `Installer` job is the only proof that the C# being added
actually builds.

## What it runs

| Job | What it checks |
|---|---|
| `desk` | Node 18 / 20 / 22 — `npm test` (syntax, unit, static guards, jsdom render, GitHub Pages demo), then boots the desk and hits `/api/health` |
| `engine` | Python 3.10 / 3.11 / 3.12 — `pytest engine/tests`, then boots the engine and hits `/health` |
| `keyserver` | `store/keyserver` tests, including the Ed25519 parity check that mints keys in Node and decodes them in Python (and back) |
| `translations` | `lang/en.json`, `fa.json` and `ar.json` must define exactly the same keys |

Python is not capped. `engine/requirements.txt` picks NumPy by architecture, so an old x86 CPU keeps 1.26.4 while everything else takes the current release on any Python
and later, because `numpy==1.26.4` has no wheels for them.

All of it runs locally too:

```bash
npm test
pytest engine/tests -q
node scripts/check-lang.mjs
npm --prefix store/keyserver test
```
