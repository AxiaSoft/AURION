# Making AURION native

Agreed goal: **one native .NET application**. No Node, no Python, no separate
runtimes on the user's machine. The three reasons given were stability,
performance and distribution — all of them, which is the right answer, because
they are the same problem seen from three sides: the product is currently three
programs that have to find each other, stay up together, and be shipped
together.

This document is the plan. It exists so that neither of us has to hold the
sequence in our heads, and so the order of work can be argued with before a
line of it is written rather than after.

## What is actually there

Measured, not estimated:

| Part | Language | Lines | Native today? |
|---|---|---|---|
| Window shell | C# / WinForms + WebView2 | 7,159 | **yes** |
| Desk backend | Node.js | 8,375 | no |
| Engine | Python | 29,075 (+24,035 tests) | no |
| Desk UI | JS / CSS / HTML | 28,919 | runs inside the native window |
| EA bridge | MQL5 on MetaTrader | — | out of scope, stays |

So roughly **37,000 lines** of Node and Python have to become C#, with 24,000
lines of Python tests that encode what the engine is *supposed* to do and are
the most valuable thing in the repository for this exercise.

The window is already native. That part is done and is not a rewrite.

## The constraint that shapes everything

**There is no .NET SDK in my sandbox**, and no Windows. I can write C#; I
cannot compile it, run it, or test it. For a program that moves real money,
writing tens of thousands of lines of unverifiable C# would be reckless.

So the first job is not code. It is a compiler.

`installer/ci/build-msi.yml` already exists and already builds the C# on a
`windows-latest` runner with .NET 8. It has simply never been installed at
`.github/workflows/`, because the token that pushes here is not allowed to
create workflow files — I tried, and GitHub refused the push outright:

```
! [remote rejected] refusing to allow a GitHub App to create or update
  workflow `.github/workflows/build-msi.yml` without `workflows` permission
```

**This is the one thing I need you to do, and it is three commands.** Until it
is done, every line of C# in this migration is unverified:

```bash
mkdir -p .github/workflows
git mv .github/ci-workflow.yml .github/workflows/ci.yml
cp installer/ci/build-msi.yml .github/workflows/build-msi.yml
git add -A .github && git commit -m "ci: enable the pipelines" && git push
```

After that, every push compiles the C# on a Windows runner and leaves a
downloadable installer on the run. That is the feedback loop this entire
project depends on.

## Order of work

Each stage ships behind a switch, leaves the old path in place, and is
testable on its own. Nothing is deleted until its replacement has run.

### Stage 1 — the desk backend (Node → C#)

8,375 lines, no numerical code, no ML. It is an HTTP server, a SQLite store, a
WebSocket relay, an updater and a licence check. All of that has a direct .NET
equivalent, and `AurionWindow` is already a running .NET process that can host
it in-process.

This stage alone:

- removes one runtime from the installer (`node_modules` and the Node binary),
- removes one process boundary and one thing that can fail to start,
- and makes the desk reachable without a TCP hop.

It does not touch trading logic, so it cannot change how the robot behaves.
That is exactly why it goes first.

### Stage 2 — the engine, everything except the model

The EA socket, the file inbox, the position book, risk, stops, gates, the
strategy runners, the backtester. This is the bulk of the 29,000 lines and it
is ordinary logic — no sklearn.

The Python test suite is the specification. Each module is ported with its
tests ported alongside it, and the two implementations are run against the same
recorded EA traffic until they agree.

### Stage 3 — the model

`engine/aurion/ai/models.py` is 302 lines around scikit-learn's SGD classifier,
with feature building and pattern detection beside it. This is the only part
where "port it" does not mean "write the same thing in another language":
ML.NET's SGD is not bit-identical to scikit-learn's.

So this stage is not a port, it is a **replacement that has to be proved
equivalent**: both models are fed the same bars and their predictions compared
over a long window before the Python one is switched off. A silent change in
confidence output would change which trades are taken, which is the one
outcome nobody would notice until it had cost money.

### Stage 4 — the UI, in WinUI 3, with the glass kept

Decided: the interface is ported too, and **the liquid glass has to survive
it**. That is the hardest requirement in this document, so it is the one being
de-risked first, before any of the porting starts.

#### The glass is a system, not an effect

Counted in the stylesheet: **36 `backdrop-filter` declarations**, and they are
not 36 arbitrary values. All but a handful are written as
`blur(calc(var(--blur, 18px) * N / 18))`, which means there is one base blur
and everything else is a ratio of it:

| blur | saturate | uses | what wears it |
|---|---|---|---|
| 2–8px | no | 6 | hairline overlays, small chips |
| 12–16px | no | 8 | cards, docks, the nav |
| 18px | yes | 11 | the standard panel |
| 20–24px | mixed | 3 | sheets |
| 28px | yes | 8 | modals, the top bar |

Four tiers, one base. That is portable. Thirty-six hand-tuned values would not
have been.

#### How it maps

Windows has the material natively, and it is closer to the web idiom than it
first looks:

- **Window-level**: `DesktopAcrylicBackdrop` on the window gives the blur-
  behind that `backdrop-filter` gives the top bar and the modals. Mica is the
  wrong choice here — it samples the desktop wallpaper once and is deliberately
  flat; acrylic samples what is actually behind, which is what makes a panel
  over a moving chart feel like glass.
- **Inside the window**, where one panel floats over another, acrylic is not
  available per-element. The equivalent is a translucent brush over a blurred
  copy of what is beneath, composed with `CompositionBackdropBrush` and a
  `GaussianBlurEffect` from Win2D — the blur radius comes straight from the
  table above, so the tiers survive the move intact.
- **The tint** is already generated: `--glass` resolves to `#940E1018` dark
  and `#A8FFFFFF` light, and those are exactly the tint colour and tint opacity
  an acrylic brush takes. The numbers do not have to be invented.
- **`saturate(140%)`** has no acrylic equivalent and needs a
  `SaturationEffect` in the same composition chain, which is why the table
  records which tiers use it.

#### The foundation, done

`installer/window/Theme/Tokens.{Dark,Light}.xaml` — 34 colours and 7 metrics
per theme, **generated** from `:root` and `html[data-theme="light"]` by
`scripts/gen-native-theme.mjs`, never hand-written. `tests/native-theme.test.js`
fails if the stylesheet and the XAML disagree, and recomputes the colour
conversions independently rather than trusting the generator — which already
earned its keep by catching an `#RRGGBBAA`/`#AARRGGBB` transposition that the
staleness check alone passed.

So the desk and the native window now have one source of truth for their
appearance, and changing a token moves both.

After stages 1–3 the installer carries no Node and no Python. That is the
distribution and the performance goal met.

## On stability

The disconnect-and-reconnect problem, and the desk not coming back after a
restart, should **not** wait for this migration. Fewer processes will help, but
the behaviour in the log you sent has specific causes visible in it —
`EA history timeout after 25.0s`, and one ticket reporting TP1/TP2/TP3 and
"Closed" over and over — and those are worth fixing on their own, now, in the
code that exists. A rewrite is not a bug fix.

## How this is delivered

Nothing is merged to `main`. Every stage lands on its own branch and you get
the git command to fetch and test it.
