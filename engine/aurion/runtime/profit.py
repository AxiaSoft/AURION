"""When a winning trade has taken what it is going to take, and closes.

Asked for in these words: *"make the robot take as much profit as it
can and then close the trade automatically; put the setting in the
robot settings so I can say how much of the take-profit to take, and
let the whole thing be switched off."*

Two different questions, and the feature is both of them:

  * **The target.** Close at a share of the way to the take-profit, or
    at a number of R. A trader who has watched price reach 90% of the
    target and turn around three times wants out at 80% of it, and the
    broker's TP cannot express that - it is one price, and it is all
    or nothing.

  * **The give-back.** "As much as it can" is not a number anybody can
    name in advance, so it is not asked for as one. The position's
    best profit so far is remembered, and when it hands back more than
    a share of that, the trade is closed. That is what "it had 40
    dollars and gave it all back" is, written as a rule.

Both are quoted in R - the distance from the entry to the stop the
strategy itself chose - or as a share of the distance to the target,
because neither points nor money means the same thing on EURUSD and
on gold. See stops.risk_distance for the same reasoning.

Pure arithmetic and no imports worth the name, like stops.py and for
the same reason: this decides when to end a live position, the live
engine and the backtest must apply exactly the same rule, and neither
copy may drift from the other.
"""

from __future__ import annotations

from typing import Any

__all__ = [
    "DEFAULTS",
    "MODES",
    "Verdict",
    "normalise",
    "progress",
    "rungs",
    "verdict",
]

#: How the target is expressed.
#:
#: ``tp``  - a share of the distance from the entry to the take-profit,
#:           so 0.8 means "close when four fifths of the way there".
#:           Needs a take-profit on the ticket; without one there is no
#:           distance to take a share of and only the give-back applies.
#: ``r``   - multiples of the risk, so 2 means "close at twice what was
#:           risked". Works on a ticket with no target at all.
MODES = ("tp", "r")

DEFAULTS: dict[str, Any] = {
    # Off until the trader asks for it. This closes positions; nothing
    # that closes positions may arrive switched on because of an
    # update.
    "enabled": False,
    "mode": "tp",
    # Four fifths of the way to the target. Deliberately not 1.0: at
    # 1.0 this rule is the broker's own take-profit, arriving a
    # moment later and costing a round trip.
    "target": 0.8,
    # Hand back a third of the best profit and the trade is over.
    # 0 switches the give-back off and leaves only the target.
    "giveback": 35.0,
    # The ladder the target is chosen on, and whether the points
    # between its rungs count as rungs too.
    #
    # Asked for as "the half-TPs should count as well": with three
    # rungs and the halves on, the trade can be closed at TP0.5, TP1,
    # TP1.5 ... up to the target itself, instead of only at the thirds.
    # It changes nothing about what a rung means - TP1 is still a third
    # of the way there - it only puts a stopping point between each
    # pair of them, which is what somebody who closes "at half TP1" is
    # already doing by hand.
    "steps": 3,
    "halves": True,
    # Below this the give-back does not apply at all. A position that
    # is a tenth of an R up has not "made" anything to give back, and
    # a rule that closed it would be a rule against ordinary noise.
    "arm_r": 0.5,
}


class Verdict:
    """Whether to close this position now, and the reason in one word."""

    __slots__ = ("close", "code", "why", "progress", "best")

    def __init__(self, close: bool, code: str = "", why: str = "",
                 progress: float = 0.0, best: float = 0.0) -> None:
        self.close = bool(close)
        self.code = code
        self.why = why
        self.progress = float(progress)
        self.best = float(best)

    def __bool__(self) -> bool:
        return self.close

    def __repr__(self) -> str:  # pragma: no cover - debugging only
        return f"Verdict(close={self.close!r}, code={self.code!r}, why={self.why!r})"


def _f(value: Any, default: float = 0.0) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default


def normalise(cfg: Any) -> dict[str, Any]:
    """Anything the desk, a config file or an API caller sent, as the rule.

    Out-of-range numbers are brought into range rather than refused: a
    setting that silently does nothing is worse than one that does the
    nearest sensible thing and says so in the state the desk draws.
    """
    raw = cfg if isinstance(cfg, dict) else {}
    mode = str(raw.get("mode") or DEFAULTS["mode"]).strip().lower()
    if mode not in MODES:
        mode = DEFAULTS["mode"]
    target = _f(raw.get("target"), DEFAULTS["target"])
    steps = int(_f(raw.get("steps"), DEFAULTS["steps"]) or DEFAULTS["steps"])
    steps = max(1, min(5, steps))
    halves = bool(raw.get("halves", DEFAULTS["halves"]))
    if mode == "tp":
        # A share of the way to the target. Above 1 would mean "close
        # past the take-profit", which the ticket closes itself.
        target = max(0.1, min(1.0, target))
        # Snapped onto the ladder, so the number the trader chose is
        # always a rung with a name. A target of 0.47 is not a worse
        # rule than 0.5 - it is an unnameable one, and a trade that
        # closed "just before TP1.5" would have nothing to point at in
        # the journal or in the backtest report.
        target = _snap(target, steps, halves)
    else:
        target = max(0.2, min(20.0, target))
    return {
        "enabled": bool(raw.get("enabled", DEFAULTS["enabled"])),
        "mode": mode,
        "steps": steps,
        "halves": halves,
        "target": round(target, 3),
        "giveback": round(max(0.0, min(90.0, _f(raw.get("giveback"), DEFAULTS["giveback"]))), 1),
        "arm_r": round(max(0.0, min(10.0, _f(raw.get("arm_r"), DEFAULTS["arm_r"]))), 2),
    }


def rung_numbers(steps: int = 3, halves: bool = True) -> list[float]:
    """The rungs of the ladder, nearest first: 1, 2, 3 - or 0.5, 1, 1.5...

    The same grid stops.ladder_steps walks the stop up, so "close at
    TP1.5" and "the stop reached TP1.5" mean the one price.
    """
    steps = max(1, min(5, int(steps or 1)))
    if not halves:
        return [float(i) for i in range(1, steps + 1)]
    return [i / 2 for i in range(1, steps * 2 + 1)]


def rung_label(step: float) -> str:
    """A rung as the desk and the journal name it: TP1, TP1.5."""
    step = _f(step)
    return f"TP{step:g}" if step % 1 else f"TP{int(step)}"


def rungs(steps: int = 3, halves: bool = True) -> list[dict[str, Any]]:
    """Every place this rule could close a trade, named and measured."""
    steps = max(1, min(5, int(steps or 1)))
    return [
        {"step": n, "label": rung_label(n), "fraction": round(n / steps, 4)}
        for n in rung_numbers(steps, halves)
    ]


def _snap(share: float, steps: int, halves: bool) -> float:
    """The nearest rung to the share asked for, as a share."""
    grid = [n / steps for n in rung_numbers(steps, halves)]
    return min(grid, key=lambda f: abs(f - share)) if grid else share


def rung_of(share: float, steps: int = 3, halves: bool = True) -> str:
    """Which rung a share of the way to the target lands on, by name.

    Empty when it is not on the ladder at all, which the desk prints as
    a bare percentage rather than as a rung it cannot name.
    """
    steps = max(1, min(5, int(steps or 1)))
    for n in rung_numbers(steps, halves):
        # Loose, because the share is stored rounded to three places
        # and 2.5/3 is not 0.833.
        if abs(n / steps - _f(share)) < 5e-4:
            return rung_label(n)
    return ""


def gain(side: Any, entry: Any, price: Any) -> float:
    """How far this position is in profit, in price. Negative when losing."""
    entry_v, price_v = _f(entry), _f(price)
    if entry_v <= 0 or price_v <= 0:
        return 0.0
    return (price_v - entry_v) if str(side or "").strip().lower() == "buy" else (entry_v - price_v)


def progress(side: Any, entry: Any, tp: Any, price: Any) -> float:
    """How far along the way to the take-profit this position is, 0..1+.

    0.0 when it cannot be measured - no entry, no target, or a target
    on the wrong side of the entry, which is not a target.
    """
    entry_v, tp_v = _f(entry), _f(tp)
    if entry_v <= 0 or tp_v <= 0:
        return 0.0
    span = (tp_v - entry_v) if str(side or "").strip().lower() == "buy" else (entry_v - tp_v)
    if span <= 0:
        return 0.0
    return max(0.0, gain(side, entry_v, price) / span)


def verdict(
    side: Any,
    entry: Any,
    initial_sl: Any,
    tp: Any,
    price: Any,
    best_gain: Any = 0.0,
    cfg: Any = None,
) -> Verdict:
    """Close this position now?

    ``best_gain`` is the furthest this position has ever been in
    profit, in price, as the caller remembered it - the live engine
    per ticket, the replay per open position. 0 means "no memory", in
    which case only the target can fire, which is the honest answer
    rather than a give-back measured against a peak nobody recorded.

    Never closes a losing position. This rule is about taking profit;
    getting out of a loser is the stop's job and the danger guard's,
    and a profit rule that could close a loss would be a second, hidden
    stop-loss nobody configured.
    """
    rule = normalise(cfg)
    now = gain(side, entry, price)
    best = max(_f(best_gain), now)
    if not rule["enabled"] or now <= 0:
        return Verdict(False, progress=progress(side, entry, tp, price), best=best)

    r = abs(_f(entry) - _f(initial_sl)) if _f(initial_sl) > 0 else 0.0
    done = progress(side, entry, tp, price)

    # The target, first: it is the number the trader typed.
    if rule["mode"] == "tp":
        if done > 0 and done >= rule["target"]:
            named = rung_of(rule["target"], rule["steps"], rule["halves"])
            asked = (f"{named}, {rule['target'] * 100:.0f}% of the way"
                     if named else f"{rule['target'] * 100:.0f}% of the way")
            return Verdict(
                True, "target",
                f"took {done * 100:.0f}% of the way to the target "
                f"(asked for {asked})",
                progress=done, best=best,
            )
    elif r > 0 and now >= rule["target"] * r:
        return Verdict(
            True, "target",
            f"made {now / r:.2f}R (asked for {rule['target']:.2f}R)",
            progress=done, best=best,
        )

    # Then the give-back: it had more than this and handed it back.
    give = rule["giveback"]
    if give > 0 and best > 0:
        armed = r <= 0 or best >= rule["arm_r"] * r
        if armed and now <= best * (1.0 - give / 100.0):
            handed = (best - now) / best * 100.0 if best else 0.0
            return Verdict(
                True, "giveback",
                f"gave back {handed:.0f}% of its best profit "
                f"(limit {give:.0f}%)",
                progress=done, best=best,
            )

    return Verdict(False, progress=done, best=best)
