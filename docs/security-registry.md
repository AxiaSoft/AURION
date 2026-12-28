# AURION — Security Finding Registry

> **This file is the registry.** The previous audit kept its findings in a
> conversation; the conversation was compacted and roughly 135 of ~275 IDs
> now have no surviving text at all. Nobody can say what those findings
> were, let alone whether they were fixed. That failure is the reason this
> file exists, and the single rule that follows from it is:
>
> **A finding that is not in this file does not exist.** It is written here
> when it is found, in the same change that finds it — not at the end of a
> batch, not in a report, not in a commit message.
>
> Maintained by the Arena agent. Numbering restarts at **S-001** so these
> IDs can never be confused with the old `F-nnn` space. The old roadmap,
> `arena-remediation-roadmap.md`, is kept as a history of what was already
> done; it is not an inventory and must not be read as one.

## How to read a row

| Field | Meaning |
|---|---|
| **ID** | `S-nnn`, allocated in order, never reused — not even if the finding is later refuted |
| **Where** | `path:line` at the audited commit, so it can be checked |
| **Severity** | Blast radius if exploited, not how clever the bug is |
| **Confidence** | `CONFIRMED` = read in source · `DEMONSTRATED` = reproduced with a harness · `SUSPECTED` = needs work to confirm · `REFUTED` = looked real, is not |
| **Status** | `OPEN` · `FIXED` (code changed, harness + control) · `BLOCKED` (needs the owner or a machine I do not have) · `REFUTED` |

Severity is judged by what an attacker gets, assuming they are already
able to reach the surface. "Needs the admin token" is a mitigation and is
recorded in the row, not a reason to drop the severity to nil.

A finding is only `FIXED` when a harness proves the new behaviour **and**
the same harness fails against the previous commit. A green test suite is
not evidence: every suite in this repository passed while the licence
binding was stealable.

---

## Coverage map

What has actually been read, so the gaps are visible instead of implied.
"Audited" means every line of the listed files was read in this pass.

| Area | Files | Lines | Status | Pass |
|---|---|---|---|---|
| `admin/update-server/` | 2 | 860 | **AUDITED** | A1 |
| `store/keyserver/src/` | 8 | 2 562 | not yet | — |
| `backend/src/` | 26 | 10 032 | not yet | — |
| `engine/aurion/api/` | — | — | not yet | — |
| `engine/aurion/` (rest) | — | ~66 000 | not yet | — |
| `apps/web/js/` | 35 | 55 020 | not yet | — |
| `installer/` | 25 | 12 787 | not yet | — |
| `scripts/` | 20 | 5 229 | not yet | — |

Order of work is by blast radius per line, not by size: the update server
ships executable code to customer machines, so it goes first despite being
the smallest thing here.

---

## Findings

| ID | Where | Severity | Confidence | Status | Summary |
|---|---|---|---|---|---|
| S-001 | `admin/update-server/src/index.js:146-156` | High | DEMONSTRATED | OPEN | With `TRUST_PROXY=1`, `clientIp()` takes the **leftmost** `x-forwarded-for` entry, which the caller controls. Every request can mint a fresh rate-limit bucket. |
| S-002 | `admin/update-server/src/index.js:216-224` | Medium | DEMONSTRATED | OPEN | The multer `fileFilter` builds an `allowed` extension list, then calls `cb(null, true)` unconditionally. The "check later" its comment promises does not exist anywhere. |
| S-003 | `admin/update-server/src/index.js:675` | High | DEMONSTRATED | OPEN | The release version is interpolated raw into the **public, unauthenticated** front page. Stored XSS, and the page CSP allows `script-src 'unsafe-inline'`. |
| S-004 | `admin/update-server/src/index.js:637-640` | Low | DEMONSTRATED | OPEN | The front page reports the **oldest** published release as "latest": `store.list()` sorts newest-first, the page then reads `live[live.length - 1]`. Correctness, not security — but it masked S-003. |

### Evidence

Harness: `admin/update-server/test/audit-a1.test.cjs`. Run against a server
started with a fresh `DATA_DIR`. Each row above fails this harness on the
commit that introduced the registry, which is what makes the row a finding
rather than an opinion.

S-001, measured on two arms of 100 requests each against `TRUST_PROXY=1`:

| leftmost `x-forwarded-for` | requests refused (429) |
|---|---|
| rotating `203.0.113.N` | **0 / 100** |
| fixed `198.51.100.7` | 40 / 100 |

The limiter works; it just keys on a value the attacker supplies. This is the
same bypass closed in `store/keyserver` as F-260 — the fix was never carried
across, and the comment here claims the bug was avoided.

S-002: a `multipart/form-data` upload of `payload.dll` is accepted and
recorded in the update's file list, though `.dll` is not in `allowed`.
Admin-token gated, which is why this is Medium and not High.

S-003: creating a release with version `<script>x</script>` (the API stores it
verbatim; only length is validated, at line 433) and publishing it serves
`<dd><script>x</script></dd>` to any anonymous visitor of `/`.
This did not reproduce on the first attempt, because S-004 meant the page was
displaying an older release; it reproduces once the payload release is the
only published one.

### Not findings (checked, sound)

Recorded so the same ground is not re-walked.

- `sanitizeFilePath` (228-247) — filters characters *before* stripping `..`, and loops to a fixed point.
- `canonicalJson` / `signManifest` (315-340) — sorted keys, `signature` excluded from its own input, unset key means unsigned rather than silently trusted.
- Body-parser split (95-100) — 256 kb globally, 5 mb only on `/api/updates/check`.
- `adminThrottle` (191) — applied before `safeEqual`, so the token is not an oracle for an unthrottled attacker.
- `DELETE /api/admin/updates/:id` (473) — refuses to delete a published release; correct, and deliberate.
- `store.js` (all 145 lines) — id and collection names sanitised, writes are tmp-then-rename at `0600`, dirs `0700`, read/write size caps, serialised through a promise queue.
