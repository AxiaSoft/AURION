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

## Parity pass against the classic `command()` (2026-12-09, honest)

Asked for directly: compare the classic Command Center against the React
one, and take out anything the new page has that the old one does not. What
came out, and what was corrected to match:

- **Invented sample figures removed.** The Pages/sample snapshot in the
  React bundle was a fabricated broker (Sample Broker Ltd, equity 10,184.50,
  +1.85 % day P/L, two positions and a resting limit order, win rate etc.).
  The classic desk's Pages demo never shows these - its `/api/snapshot`
  fixture is an engine that is on, a terminal that is NOT connected, an empty
  book, prop guard off and the three built-ins disabled. The React sample
  state is now that fixture, verbatim as far as this page reads it. The
  account card, book and robots render zeros / empty where the fixture is
  empty, and the prop card is hidden exactly like the classic `propOn` guard.
- **Removed from Command Center (existed in React, absent in classic):** the
  inline `SAMPLE ACCOUNT` tag under the account identity line; the SAMPLE
  profile-label chip on the prop rules card header; the strategy name printed
  under the symbol in a book row (the classic keeps the strategy as a row
  `title` tooltip only). No other block was present in the React page that
  the classic lacks: the order of sections, the banners (tape / support
  countdown / market), the gate card, the wizard, the account band, the risk
  bars, the resting-orders book and the robots grid all trace back to
  `command()`.
- **Figure formatting now matches the classic.** `fmtSigned` prints a plus
  only above zero (zero is bare, matching the classic), `clsPnl`'s React
  equivalent gives zero no tone class, and money cells use the same
  thousands-separated two-decimal shape.
- **Entry-mark pins.** A row whose entry price is missing or not a finite
  positive number renders NO pin (the classic `entryMarkHtml` rule). The
  remaining pin is always hollow with the `table.entry_elsewhere` label -
  the correct state on the Command Center, where there is no chart in front
  of you - exactly the classic's call with no `focus` argument.
- **Toasts carry the engine's own words.** `errText()` is ported 1:1
  (engerr.<code> lookup for a bare token, else the engine's message, else
  `errors.generic`) and is used for close / cancel / flatten / strategy
  -toggle failures - previously a blanket "errors.generic".
- **Gate swipe.** A mostly-vertical swipe no longer flips the slide
  (the classic `bindGateSlider` 1.2 aspect guard, `dy` captured on
  touchmove).
- **Prop/account separator.** The hairline rule between the account section
  and the prop risk section is drawn only when prop is enabled (classic
  `ccx-sep` around the prop block).
- **Sample-mode guarantees unchanged.** "PAGES DEMO - SAMPLE DATA" chip;
  MT5 pill is green only when live AND `mt5.connected`; nothing trades;
  support-banner update action routes to the classic desk (the React
  Settings has no update section).
- **Documented differences kept (not hidden):** typographic marks - the
  classic prints an em dash for an unmeasured figure and a mid dot as the
  identity separator; the shipped bundle must stay pure ASCII, so this
  build prints a hyphen in both roles. The React prop ladder on the command
  centre stays silent unless `aurion.prop.stages` carries `enabled: true`;
  the classic `commandPropLadder()` does not look at that flag (its own
  `propLadderHtml()` does). Kept because it respects the trader's tracking
  switch; flagged here for the owner. The classic full-screen support lock
  raised when the countdown reaches zero is NOT ported yet.
- **Verified:** jsdom render of the shipped bundle against the real packs
  (EN renders every contract-relevant section with the zeroed fixture -
  correctly NO prop card; FA boots `lang=fa dir=rtl` with all Persian
  strings found). `npm test` exit 0; `npm run test:react` 6/6; bundle
  non-ASCII scan: NONE.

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

## This round: Glisse throughout, the classic light theme, en/fa/ar

Branch `arena/7304acf9-aurion`, from `758a122` (2026-12-09). Scope, as the
owner set it: (a) every component uses Glisse, (b) the light theme is the
classic one ported exactly, (c) language switching is fixed for en/fa/ar, (d)
the header chevron is mobile-only like the classic one, and (e) nothing else
changes.

### What changed

| Area | Before | Now |
|---|---|---|
| Header controls | styled `<div>`/`<button>`s | Glisse `Button` (chevron, bell, refresh, theme, language, flatten-all, kill switch, the hidden restart/logout) |
| Nav rail | hand-built column of buttons | Glisse `Sidebar` + `SidebarMenu` (11 destinations, mark header, foot); the old `.r-rail`, `.r-rail-btn`, `.r-spacer` CSS is deleted |
| Status drawer | absolutely positioned bar under the header | Glisse `Sheet` (bottom) carrying the same chips + equity/balance/profit, opened by the chevron at <=900px only |
| Notifications | divs | Glisse `Button` (dismiss, clear-all); the transient card, scrim and panel keep their classic look |
| Modal | hand-built overlay | Glisse `Modal` (Flatten, Shut down, price entry, and the update nag, which is no longer a second modal built out of divs) |
| Update progress | gradient div | Glisse `Progress` + `Spinner` |
| Gate dots | `<button class="r-gate-dot">` | Glisse `Button`, face kept 7px round so it still reads as dots |
| Light theme | dark only | the classic palette value for value |
| Fonts | system only | Outfit / IBM Plex Mono / Vazirmatn (`apps/web/fonts`), as the classic desk loads them |
| Language | packs loaded, but screens stayed English in places | new keys + the React-only English literals through the packs; `lang`/`dir` at boot; `body.dir` follows the pack |

### The light theme

Port of `apps/web/css/app.css` `html[data-theme="light"]`:
`#e9edf4` page, `#151b28` ink, `#5a6478` muted, `#98a2b6` faint, the ink wash
`rgb(21 27 40 / .08)` for hairlines, the deepened accent as text `#08806a`,
the market pair `#0f9d58` / `#d93025`, the gold `#8a6a1c` and the rose
`#d63a5c`. It is spent on every dark-pinned colour in the React desk: the
page and its three glows, the header, the chips in all five states, the tape
banner, the risk bars, the drawer's KPI cells, the notification cards, the
bell panel, the update and support overlays, the pay veil, the shutdown veil,
the toast, the gate reasons and the placeholder card. Both shells also set
`data-theme` before the first paint, so neither build flashes the other's
appearance.

### The languages

- The packs already had 2286 keys each and no gaps. What was broken was
  everything around them, and it was:
  1. **No `@font-face` in the React build.** Persian and Arabic strings were
     set in whatever the OS had, and the Latin copy in `system-ui`. The four
     faces are carried over now, with Vazirmatn's Arabic ranges.
  2. **English literals in the JSX**: Menu, Refresh, Theme, Local time, the
     live/sample chips and their tooltips, the four settings rows and their
     hints, the shared-keys note, the migration placeholder and the footer.
     All through the packs now (11 new keys + the probing label).
  3. **`dir` was set late and only on `<html>`.** The desk now restates
     `lang`/`dir` at boot from `aurion.lang` and sets `body.dir`, as the
     classic `i18n.install()` does.
- The settings card reads the classic desk's own hint keys
  (`settings.perf_hint`, `settings.liquid_glass_hint`, `settings.language_hint`)
  so there is one wording per setting, not two. `settings.theme_hint` is new
  because the classic card has no single sentence for the theme row.

### Verification (run here, not asserted)

- `cd /home/user/aurion-react-src && npm run build` -> `apps/web/build-react/`
  (429 kB js / 120 kB css; the bundle stays pure ASCII).
- `npm test` in the repo root: **exit 0**, 4540 checks (includes the lang
  token, the no-em-dash rule and `tests/react-pages-entry.test.cjs`).
- jsdom harness, 109 checks: the desk mounts, the panel is a Glisse sidebar
  with the 11 destinations, the chevron opens/closes the sheet, the bell
  panel, flatten and quit modals, the shutdown veil, the three packs, RTL.
- jsdom harness, 65 checks: light/dark/en/fa/ar - `data-theme`, the
  `theme-color` meta on boot and on toggle, `aurion.theme` persisted, the
  language button cycling without a reload, `dir` and `body.dir` following
  the pack, the settings card in the pack's language, no `.r-rail` left.
- The classic desk's own suites are untouched and green (`desk-layout`,
  `appearance`, `personalisation`, `desk-chrome`, `chart-props-rtl`, ...).

### Known limits

- The chevron's panel is a **bottom Sheet** (Glisse's only sheet) rather than
  the classic bar hanging under the header. Same content, same <=900px rule,
  same outside-click/Escape close; the anchor differs. Say the word and it
  becomes a classic-anchored panel restyled with Glisse primitives.
- The unpublished views (charts, backtest, journal, ...) are still honest
  placeholders - that is the standing scope, not a regression.

## This round (round 5)

### Intelligence: the whole classic page, on Glisse

The classic desk's `intelligence()` screen is now the React desk's
Intelligence page, ported detail for detail:

| Classic (`apps/web/js/app.js`) | React (`src/main.jsx`) |
| --- | --- |
| `aiKillBlockHtml()` / `bindAiKillBlock()` | `AiKillCard` - replaces the page, both actions, `POST /api/kill {armed:false}` |
| `chartSliderHtml()` / `bindChartSlider()` / `aiSlideInnerHtml()` | `AiSlider` + `AiHero` - arrows, dots, RTL-aware swipe, no timer |
| `analysisCardHtml()` (verdict, meter, blockers, when, console) | `AiAnalysisCard` |
| `currentAnalysis()` + `aiSlides()` / `aiPerSymbol()` | `analysisForSlide()` + `aiSlidesOf()` - the card follows the slider |
| the three read tiles + `#btn-train` | the tiles + retrain (`POST /api/ai/train {symbol,timeframe}`) |
| `#ai-feed`, `#ai-feat`, `#ai-why`, `chart.regime_hint` | the activity card, the folded feature dump, the reasoning line, the hint |
| `aiWhyText` / `aiReasonText` / `aiOutlookText` / `regLabel` / `shownDir` | same functions, same keys (`ai.*`, `ai.an.*`, `blocker.*`) |

Containers are Glisse `Glass`, controls Glisse `Button`, the meter Glisse
`Progress` (the threshold is a sibling line, because a bar can show a value
and not a limit). Classic measurements kept: the 3px verdict edge, the
120px gauge on `--p`, 42x54 arrows, 8px meter, the folded `<details>`.

RTL: logical properties throughout; the slider row reverses so previous
stays on the left in every language, as the classic rule does, and the
slide animation mirrors; timestamps stay isolated LTR. The light theme has
its own pass. The bundle stays pure ASCII (`·` `×` `‹` `›` are built
through `String.fromCharCode`, because the minifier folds both typed
characters and literal calls straight into the output).

Buttons carry the classic measurements over Glisse's scale: `.btn.tiny` is
32px tall with 12px sides, `.btn` is 42/16, the slider arrows are the
classic 42x54 tile, the dots keep their 8px face growing to a 24px bar.
The console is drawn open like classic and then left to the reader; both
feeds keep the `.term` panel.

### Routing fix found on the way

`VIEWS` was built with `NAV.map((n) => n.id)` while `NAV` holds
`['id', 'label', 'icon']` tuples, so the set contained one `undefined` and
`viewFromHash()` never matched: every reload and every `#/<view>` link
fell back to the Command Center. Built from `n[0]` now, and the harness
opens the Intelligence page from the hash alone.

### Glisse everywhere in the desk

The four remaining hand-rolled containers on the Command Center - the gate
card, the connect wizard, positions and the robot grid - are Glisse `Glass`
now. Every `.r-card` on the desk is a `.lg-glass`.

Verified: `node /tmp/ai-view.cjs` 52 checks (kill switch, slider, analysis,
per-symbol follow, Persian, containers, stylesheet rules), `probe-final.cjs`
109 checks, `lang-theme.cjs` 65 checks, `npm test` (react-pages-entry 6/6).
