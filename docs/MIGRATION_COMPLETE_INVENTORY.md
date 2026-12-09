# AURION - Complete Migration Inventory (handover)

Branch: `feature/aurion-react-glisse-migration` | PR #199 (Draft) | `main` untouched (tip `adb5f85`).
Purpose: the full bill of materials for replacing the Vanilla desk with React + Glisse.
Nothing may be dropped without explicit owner approval.

## 1. Runtime map (public entry points)

- Public GitHub Pages entry: repo root `/index.html` (React-first, host `#react-desktop`).
- Desk page: `apps/web/index.html` (hybrid shell; classic desk intact underneath, React overlay on top).
- Classic app: `apps/web/js/app.js` (26,228 lines) - 13 view renderers, owns `#stage`,
  `show(view)` repaints `stage.innerHTML`; paint is *the* single render door.
- Classic boot: `js/skins.js`, `js/themes.js`, `js/colorpicker.js`, `js/datetime.js`
  (pre-paint), `js/demo.js?demo=1` (canned API for Pages), `js/i18n.js`, `js/api.js`,
  `js/calendar.js`, `js/prop-stages.js`, `js/chart-layouts.js`, `js/chart-series.js`,
  `js/charts.js`, `js/chart-tools.js`, `js/prop-guide.js`, `js/pnl-charts.js`,
  `js/bt-pdf.js`, `js/app.js` (`boot()` + `boot()` call at EOF, SW register at EOF).
- Demo mode detection: `?demo=1`, `*.github.io` host, `file://` (see `js/demo.js`).

## 2. Views (13 renderers in `views`, app.js:11472; 12 required by tests)

`command`, `intelligence`, `calendar`, `strategies`, `execution`, `charts`,
`terminal`, `backtest`, `history`, `upgrade`, `settings`, `about`, `profile`.
`profile`/`execution` alias to `command` in `show()`; `calendar` mounts into
`.cal-*` + body-portalled day card; `charts` has a fullscreen EA workspace
(`S.chartFocus`, `AurionChartUI.replay*` family); `settings` is eight sections with
a jump rail; `upgrade` is the licence gate landing; `backtest` streams progress
into a PDF (`js/bt-pdf.js`).

## 3. Backend & API surface (classic desk)

Token: memory + `sessionStorage`/`localStorage` `aurion.token`, sent as
`Authorization: Bearer` - never in URL (`js/api.js`). 401 -> `aurion:auth-required`
event; 403 `support_expired` -> `aurion:support-expired` event. `X-` none.
WebSocket: `ws(s)://<host>/ws` with `{type:"auth",token}` first frame; server pushes
`{type:"hello",data:snapshot}` then tick/snapshot frames (~12 s cadence client-side
12 s poll keeps last-good snapshot).
HTTP endpoints in use (counted greps): `/api/snapshot`, `/api/meta`, `/api/health`,
`/api/candles`, `/api/auto`, `/api/order`, `/api/flatten`, `/api/kill`, `/api/candles`,
`/api/backtest` (+`/cancel`), `/api/history`, `/api/symbols`, `/api/market`,
`/api/market/session`, `/api/prop` (+`/lock|/unlock|/enable`), `/api/news`,
`/api/risk_free`, `/api/positions` via snapshot, `/api/journal`? (absent - journal is
computed client-side from history), `/api/logs`,
licence/account: `/api/license`, `/api/license/activate`, `/api/auth/license-session`,
`/api/auth/logout`, `/api/auth/language`, `/api/profile`, `/api/profile/settings`,
`/api/profile/password`, `/api/profile/totp/*`,
update-manager: `/api/system/update/*` (8), `/api/system/support`, `/api/host/restart`,
`/api/terminals/restart`, `/api/system/engine/replace`,
strategies/indicators: `/api/strategies*`, `/api/indicators*`,
billing/notify: `/api/billing/*`, `/api/notify*`, `/api/users`.
`demo.js` answers ALL of the above from fixtures when in demo mode - the Pages
public site has no Node/Python backend at all.

## 4. State & storage (51 `aurion.*` keys; the load-bearing ones)

`aurion.token` (auth), `aurion.view` (last view), `aurion.lang`, `aurion.theme`,
`aurion.theme.skin`, `aurion.theme.paid`, `aurion.theme.custom`, `aurion.theme.edits`,
`aurion.theme.bg{image,dim,fit,x,y,zoom}`, `aurion.accent`, `aurion.glass`,
`aurion.perf`, `aurion.show`, `aurion.set`, `aurion.notify`, `aurion.upd`,
`aurion.signals`, `aurion.draw.*`, `aurion.chart.*` (+`.dock`, `.lasttool`, `.toollock`,
`.split`, `.view.*`), `aurion.chartview.*`, `aurion.cal.system`, `aurion.bt`,
`aurion.history.pnl.mode`, `aurion.prop.stages`, `aurion.pack.*`, `aurion.intro`,
`aurion.cmd`, `aurion.wallpaper`, `aurion.seen`, `aurion.demo`.

## 5. Theming / glass system

`data-theme` (dark/light resolved from `aurion.theme` + prefers-color-scheme),
`data-glass` (on/off), `data-perf` (rich/fast; `auto`-> hardware heuristic),
`data-skin` (`glass` default; premium paid skins via `aurion.theme.paid`).
Pre-paint bootstrap inside `apps/web/index.html` head. CSS: `css/app.css` (8.4k L),
`css/skins.css` (1.1k), `css/chart.css` (4k), `css/themes.css` (2.8k).
Appearance/desk-chrome/no-emoji tests pin cascade, emoji and selector invariants.

## 6. i18n

`js/i18n.js?v=lang*` loads `lang/<lang>.json` via `I18N.load`; `data-i18n*` attributes
drive text; dir/rtl for fa/ar; lang pills in welcome/gate/desk; `aurion.lang` key.
Backend answers `POST /api/auth/language`.

## 7. Tests & guardrails (must stay green, additive only)

~180 suites via `npm test` (syntax, unit, static guards incl. `check-calls.mjs`,
`check-views.mjs`, jsdom render). Critical: `desk-render`, `desk-layout`,
`appearance`, `desk-chrome`, `a11y-audit`, `theme-materials`, `no-emoji`,
`theme-controls` (pins `sw.js` -> `aurion-shell-v243`), `settings-sheet`,
`page-budget-and-update-hygiene` (pins `apps/web/index.html` head/body budget),
`update-screen`, `settings-and-command-redesign`, `demo-not-shipped`,
`powershell-syntax`, `shell-syntax`, `lang-token`, `admin-panel`, `store-overlay`.
Staging contract: `installer/tools/stage.ps1` excludes `js/demo.js`+`demo/fixtures.js`
from shipped builds; `backend/src/github-update.js` `MAX_FILES=600`, `INCLUDE_DIRS=apps/web`.

## 8. Deployment wiring

GitHub Pages, `build_type: legacy`, source `feature/aurion-react-glisse-migration`,
path `/`. Root `index.html` = public landing (React-first since commit 4612884;
fallback-on-demand 9737ff4-era rewrite). `apps/web/index.html` = desk page with the
React overlay injected before classic scripts. Build artifacts committed under
`apps/web/build-react/` (stable names `js/main.js`, `assets/main.css`).
Backup: `/home/user/aurion-web-backup/web-original/` (pristine).

## 9. Why "the React page is separate from the desktop" happened

The previous hybrid injected a stub bundle that mounted `Glass`+`Button` into
`#stage` - the element owned and repainted by classic `app.js` (`show()` rewrites
`stage.innerHTML`). On Pages (demo mode) `#desk` is hidden behind the licence gate,
and the licence gate hides everything unconditionally. Result: React ran, but into
an invisible, immediately-overwritten element. Separately, the repo root was a
meta-refresh stub, so the public landing showed "Opening the desk..." to anyone
whose fetch did not execute the redirect. Root cause fixes: commit `ff8780e`
(root React-first + overlay mounts into dedicated `#react-desktop`), `aa9f2bf`/`4612884`
(root carries no redirect; on-demand classic-desk fallback), `9a0ddb6..9737ff4`
(history cleanup + report).

## 10. React source of truth

`/home/user/aurion-react-src/` (vite, react@18, glisse@1.0.2), build with
`cd /home/user/aurion-react-src && npm run build` -> `apps/web/build-react/`
(ASCII charset, stable artifact names, `base: '/AURION/apps/web/build-react/'`).

## 11. Phase mapping & status (honest)

| Phase | Status | Evidence |
|---|---|---|
| 1 Architecture study | Done | this file + MIGRATION_REPORT.md |
| 2 Structure preserved | Yes | backend/engine/installer/store/admin untouched; `git diff origin/main...HEAD` only `index.html`, `apps/web/index.html`, `apps/web/build-react/*`, `MIGRATION_REPORT.md`, `tests/` (additive) |
| 3 Feature parity | NOT done | The Command Center is a full port of the classic page (banners, gate card with per-symbol slides + swipe, connect wizard, account card, prop card + challenge ladder, positions book with resting orders + cancel, live robots grid with real `/api/strategies/toggle` writes), and a parity pass (2026-12-09) removed what the React port had invented or added beyond the classic desk (fabricated sample broker figures, SAMPLE account/profile chips, strategy names in book rows) and aligned figure formatting, entry-mark pins, error toasts (1:1 `errText` port) and swipe handling. Charts, journal, backtest, licence gate, calendar, prop rule engine still execute on the classic desk behind the React chrome. No feature was removed; the classic desk remains the functional engine for everything not yet ported. |
| 4 React + Glisse | Partial | `Glass`, `Button`, `Switch`, `SegmentedControl`, `Progress`, `ScrollArea` in use; `--lg-*` mapped to AURION palette; `glisse/styles.css` bundled |
| 5 Desktop entry replaced | Partial | Public Pages root is React-first (verified live); embedded overlay covers the classic desk (behind it, one "Classic desk" click away); classic `#stage` untouched per test contracts |
| 6 Backend contract | Partial | `/api/health`, `/api/meta`, `/api/snapshot` probing (12 s poll, last-good retained, stale chip; top-level `support` ridden on the same poll); write paths `POST /api/profile/settings`, `POST /api/order {action:'close'|'cancel', ticket}` (single close/cancel ask no confirm, mirrors classic), `POST /api/flatten {reason}` (two-tap confirm), `POST /api/strategies/toggle {name, enabled}` (optimistic paint + revert, mirrors classic); demo labelling + disabled writes when the backend is absent |
| 7 Pages/deployment | Done (see report) | builds API + live fetch evidence |
| 8 Adaptive tests | Partial | 180/180 green; additive `tests/react-pages-entry.test.cjs` added |
| 9 Non-negotiables | Held | no main merge, PR #199 Draft, admin untouched, backup intact |
| 10 Rollback | Held | tag `backup/aurion-web-vanilla-baseline`; pristine backup dir; branch history append-only |
| 11 Final criteria | NOT met | 3/11 criteria hold on Pages; feature parity (3,4,5,9,12) pending |
| 12 Report | This file + MIGRATION_REPORT.md | updated every push |

## 12. Port order for the remaining work

1. Licence gate + welcome (port to React; keep `showGate` semantics bit-for-bit).
2. Settings sheet (8 sections; appearance + perf + language already ported in React core).
3. ~~Command Center~~ DONE and deployed: full classic page -
   tape/support/market banners, gate card (per-symbol slides from
   snap.gates + liveGate() fallback, touch swipe with the vertical-scroll
   guard, freemium reason text),
   connect wizard (visible until an EA attaches; verify jumps to the
   classic desk), account card, prop card + aurion.prop.stages ladder,
   positions book with resting orders/cancel + flatten, robots grid with
   working enable/disable switches. i18n pack boot (en/fa/ar) shared with
   the classic desk; live language switch without reload. Row click and
   wizard-verify land on the classic desk until the chart workspace ports.
   Parity pass (2026-12-09): Pages/sample snapshot is now the classic demo
   fixture's own /api/snapshot state (terminal not connected, empty book,
   prop off, built-ins disabled) instead of invented figures; anything the
   React page had that the classic lacks was removed; figure formatting,
   entry-mark pins, errText-based toasts and the gate swipe guard now
   match the classic. Known kept differences are documented in
   MIGRATION_REPORT.md ("Parity pass" section), including the absent
   full-screen support lock and the ASCII-only typographic marks.
4. Intelligence / terminal / execution views.
5. Chart workspace (AurionChartUI) - largest chunk; port only after 1-4, with the
   jsdom contracts as the acceptance oracle.
6. Backtest pipeline + `bt-pdf.js`; strategy editor; indicators.
7. Only then: remove nothing from classic; ship React-only after the owner signs off.
