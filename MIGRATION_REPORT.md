# AURION React + Glisse Liquid Glass Migration

Branch: `feature/aurion-react-glisse-migration` (GitHub Pages source)
PR: https://github.com/AxiaSoft/AURION/pull/199 (Draft, NOT merged, awaiting owner approval)
`main` is untouched. Backup preserved at `/home/user/aurion-web-backup/web-original/`.

## Status after deployment investigation (2026-12-09)

The Pages site deployed the branch on every push (build_type `legacy`, source
branch `feature/aurion-react-glisse-migration`, path `/`). Three exact causes
kept the public URL on the classic experience; all are fixed and verified
against the live site:

1. **Stale artifacts in `<head>`.** `apps/web/index.html` loaded
   `build-react/assets/main-CTs37wjh.css` and `build-react/js/main-DDJf5k7d.js`,
   which do not exist in the branch (`main-*` hashed names had changed).
   The browser 404ed both. The live pair only existed at the end of `<body>`.
   `curl`/Pages status of the stale `build-react/js/main-BHCKe_Kn.js`: gone
   (fetch fails) — the pre-fix page referenced it and mounted nothing visible.
2. **The React layer mounted into an element the classic desk owns.**
   `js/app.js` rewrites `#stage.innerHTML` on every paint, and on GitHub Pages
   (demo mode) the licence gate hides `#desk` entirely. The stub bundle
   (`Glass` + `Button`) was mounted into that hidden, immediately overwritten
   element, so nothing of the migration was ever visible.
3. **The public landing URL was a JS/meta-refresh stub** ("Opening the
   desk..."). Any visitor or checker that does not execute the redirect saw
   only the stub. `/index.html` is now the React-first public entry: dark
   shell, `#react-desktop` host, `apps/web/build-react/js/main.js` +
   `assets/main.css`, `data-mark`/`data-classic-url` hooks, noscript and an
   on-demand classic-desk fallback. The desk page keeps the overlay too.

Vite `base` is now `/AURION/apps/web/build-react/`, matching the Pages
project path. The bundle mounts on `#react-desktop` (root page and the desk
overlay), not on the classic desk's `#stage`. Artifact names are stable
(`js/main.js`, `assets/main.css`) so the hand-maintained Pages shells never
404 their own bundle again.

## Fix (commit `ff8780e`)

- `apps/web/index.html` now carries exactly one injection: a
  `<div id="react-desktop"></div>` full-viewport layer (z-index 9000) plus
  `build-react/assets/main.css` and `build-react/js/main.js` (stable names).
- The React bundle mounts a real Liquid Glass demo desktop there: AURION
  wordmark + demo chip ("LIVE DEMO - SAMPLE DATA"), live clock, EN/FA/AR
  segmented control, Command Center snapshot (P/L, win rate, open risk,
  drawdown, daily-target progress), Market watch table, and a Risk gate card
  with working controls (desk alerts / glass effects switches, "Run risk check"
  with busy state and result). All figures are explicitly labelled SAMPLE and
  nothing is traded.
- `glisse/styles.css` is bundled for the glass material; tokens map onto the
  AURION palette (`--lg-fill: var(--accent)`, destructive `#f4475b`).
- The classic desk ships underneath unchanged; the top bar's "Classic desk"
  button hides the overlay and reveals it. `js/app.js` and all Vanilla modules
  are untouched; jsdom contracts hold (180/180 suites pass, `npm test` exit 0).
- Backup preserved; admin panel, engine, installer, store and `main` untouched.

## Verification (public URL, not local files)

- `gh api repos/AxiaSoft/AURION/pages` -> source `feature/aurion-react-glisse-migration`,
  `build_type: legacy`, path `/`, `status: built` for every pushed commit
  (ff8780e, aaf3437, 4612884, aa9f2bf) on 2026-12-09.
- `gh api repos/AxiaSoft/AURION/pages/builds` -> all of the above `built`.
- Public root `https://axiasoft.github.io/AURION/?b=aa9f2bf` renders the new
  Liquid Glass React desktop directly (Command Center snapshot, Market watch,
  Risk gate, sample labels).
- `https://axiasoft.github.io/AURION/apps/web/index.html?demo=1` renders the
  same React desktop as a full-viewport overlay over the classic desk; the
  top-bar "Classic desk" button hides the overlay and reveals the classic
  desk underneath (and navigates to it on the root entry).
- The unversioned root URL can lag by one Pages CDN TTL; the service worker
  is network-first, so returning visitors converge immediately.
- `npm test` exit 0 (all suites green) on the tip of the branch.

## React app - what is actually wired (2026-12-09, honest)

The React desktop is no longer only a static showcase. It is wired to the
same contracts as the classic desk:

- Routing: hash route (`#/command|charts|prop|journal|settings`), seeded from
  and persisted to `aurion.view` - the key the classic desk reads on boot.
- Backend probe on mount: `GET /api/health` then `GET /api/meta`, then
  `GET /api/snapshot` - re-polled every 12 s with last-good retention
  (stale chip), exactly like the classic desk's syncLive().
- Command Center - full port of the classic `command()` page, in the
  classic's own order: tape banner, support countdown banner (rides the
  same snapshot poll, recomputed every minute from the absolute deadline,
  Update button jumps to the classic desk's update section), market
  banner (news blackout / weekend close), the gate card ("who is allowed
  to trade", per-symbol slides from snap.gates with the liveGate()
  fallback, armed/idle face, six filled gate chips with tick/cross, the
  freemium_trade_limit reason answered with the licence's own numbers,
  prev/next + dots + touch swipe), the connect-a-terminal wizard with
  its four steps (shown only while no EA is attached), the account card
  (equity, open P/L + balance share, balance, margin, free margin,
  leverage, login, broker, server, account type/margin mode), the prop
  card (daily P/L and drawdown rows with firm-limit bars, is-near >= 75%,
  is-over >= 100%, drawn only when prop is enabled - plus the challenge
  ladder evaluated from aurion.prop.stages, mirroring the arithmetic of
  prop-stages.js), the open-positions book in the EA chart row shape
  (resting orders drawn as WAITING rows with Cancel, positions with
  per-row Close, no confirm - and a confirm-first Flatten all arming on
  a non-empty book; entry-mark pins, per-cell labels, stacked-card
  layout below 760px, row click jumps to the classic charts since the
  chart workspace is not ported yet), and the live robots grid (every
  strategy item, the classic card: switch wired to POST
  /api/strategies/toggle with the classic optimistic paint + revert,
  act/why line with the 60-second decision-outranks-watch rule,
  win-rate/net/trades/won-lost/PF/avg stats). On GitHub Pages (no
  backend) every figure stays labelled SAMPLE and every write is
  disabled - nothing trades.
- i18n: the desk boots the same pack files and the same
  aurion.pack.<code> cache as the classic desk (en/fa/ar, served by the
  engine at /api/i18n/<code> or as lang/<code>.json files). Command
  Center strings are looked up through the packs; the Settings Language
  switch applies live (no reload, RTL class flips) instead of the
  previous full-reload behaviour.
- Write-back: `POST /api/profile/settings {last_view, symbol, timeframe}`
  debounced 900 ms, only when a token exists - mirrors classic show().
- Settings view (real, shared): Theme Auto/Light/Dark -> `aurion.theme` +
  resolved `<html data-theme>`; Liquid Glass on/off -> `aurion.glass` +
  `data-glass`; Fast rendering tier -> `aurion.perf` + `data-perf`; Language
  EN/FA/AR -> `aurion.lang` (+ `<html lang>`); all applied without reload and
  shared with the classic desk on its next boot.
- ASCII-clean bundle (`no-emoji` compatible), glisse `Glass/Button/Switch/
  SegmentedControl/Progress/ScrollArea`, `--lg-*` mapped onto the AURION
  palette, `glisse/styles.css` bundled.
- Hooks on the host element (`data-mark`, `data-classic-url`) let the same
  bundle serve the root page and the embedded overlay in the desk.

Not yet ported (each still served, intact, by the classic desk behind the
React chrome - zero functionality removed): the licence gate + welcome, EA
chart workspace, journal, backtest pipeline + PDF, prop rule engine UI,
strategy/indicator editors, calendar/events, billing/upgrade screens, the
eight-section Settings sheet (React ships appearance + display section only).
Command Center strings are pack-driven (en/fa/ar); the remaining React
chrome strings (top bar, settings labels, footer) are still English
literals pending the chrome-i18n pass.
Notes on deliberate differences: a position row's click opens the classic
desk (the chart workspace that would fullscreen is not ported yet); the
flatten confirmation is an inline two-tap instead of the classic modal;
the in-place per-tick figure repaint is React re-renders.

Feature parity status: NOT met. The public Pages URL renders the React
desktop; feature parity (Phases 3, 5 fully, 6 fully, 8, 11) is pending and is
tracked in docs/MIGRATION_COMPLETE_INVENTORY.md, Phase 11/12 section.

## Build / test procedure

```bash
# build the bundle into apps/web/build-react (source of truth: /home/user/aurion-react-src)
cd /home/user/aurion-react-src && npm install && npm run build
cd /home/user/AURION && npm test
```

Artifacts are static; no dev environment is required to serve them.
`apps/web/build-react/` ships inside the branch Pages deploys from.

## Known limitations (honest)

- The React desktop is a demo slice, not a 1:1 port of the classic desk.
  EA charts, backtest reports and journaling still run on the classic desk
  behind the "Classic desk" reveal. The full port continues under PR #199.
- The GitHub Pages demo is offline/canned; it is not a broker connection.
- Arena's sandbox cannot complete TLS handshakes to `axiasoft.github.io`
  (`SSL_ERROR_SYSCALL`), so curl-based checks fail from here; verification
  above used the platform's fetch tool and the GitHub Pages build API.
