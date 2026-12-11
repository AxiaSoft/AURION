"""The robot's memory of what has actually been paying.

Reported, and then corrected, which is why this module is shaped the
way it is.

The first reading of "it should take trades that profit rather than
lose - losses happen, but not a whole day of them" produced a brake: a
daily loss limit and a losing-streak stand-down with a cool-off. The
trader's answer to that was plain - the losing day was an EXAMPLE of a
bad outcome, not a rule they wanted. What they want is a stronger
read: trades taken because the evidence says they pay.

So nothing here stops the robot. There is no day limit, no streak
rule, no cool-off and no clock. What is left is the part that was
always the useful half:

  * **The day's record.** Closed trades since the day began and their
    net, for the desk to show. Information, not a gate.

  * **The form table.** Each strategy's recent record - the last N
    closed trades it produced, their net, their profit factor - turned
    into three things the entry path can USE: an ``edge`` between 0 and
    1 that the prediction weighs like any other read, a size factor,
    and a bump to the conviction floor. A strategy that has been
    paying is taken at full size; one that has been bleeding has to
    clear a higher bar and goes in smaller. Neither is ever refused.

Two deliberate limits:

  * **Nothing here invents a figure.** Every number comes from closed
    trades the desk has already reconciled against MetaTrader, never
    from floating P/L - an open position that is down is not a loss,
    it is a position.

  * **Sample size is respected, by saying nothing.** Below
    ``strategy_min_trades``, or with no losing trade yet, the form
    table reports the record and casts NO vote. A guess dressed as a
    number is worse than silence here, because every other read would
    then be diluted by it.

Pure arithmetic: no MT5, no config, no clock, for the same reason
runtime/conviction.py and runtime/gates.py are pure. See
engine/tests/test_discipline.py.
"""
from __future__ import annotations

from typing import Any, Iterable

__all__ = [
    "DEFAULTS",
    "normalise",
    "day_of",
    "closed_today",
    "net_of",
    "summarise",
    "edge_of",
    "form",
    "form_for",
    "apply_form",
]


#: How many of a strategy's most recent closed trades count as its form.
STRATEGY_WINDOW = 25

#: How many it needs before the form table is allowed to change anything.
STRATEGY_MIN_TRADES = 10

#: Profit factor under which a strategy is "watched" - a smaller
#: position and a higher bar to clear, never a refusal.
#:
#: 1.0 is break-even, and break-even is the honest place to put it: a
#: strategy that has been giving back as much as it makes has not
#: earned full size, and nothing below that line needs a second
#: threshold now that nothing is ever stood down.
STRATEGY_WATCH_PF = 1.0

#: The least of the account a watched strategy may still trade with, and
#: the most its conviction floor is raised by.
#:
#: Halved rather than switched off: the measurement that removed the old
#: quality floor (see trader.py) also showed that conviction predicts
#: return across its range, so the honest response to a weak recent
#: record is a smaller position and a higher bar, not a ban.
WATCH_SIZE_FACTOR = 0.6
WATCH_FLOOR_BUMP = 0.08


DEFAULTS: dict[str, Any] = {
    "enabled": True,
    "strategy_window": STRATEGY_WINDOW,
    "strategy_min_trades": STRATEGY_MIN_TRADES,
    "strategy_watch_pf": STRATEGY_WATCH_PF,
}


def _num(value: Any, default: float = 0.0) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default         # NaN without importing math


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def normalise(cfg: Any) -> dict[str, Any]:
    """Settings from disk, clamped into something sane.

    Every bound exists because the value crosses an HTTP boundary: a
    form window of two trades is noise given a vote, and one of fifty
    thousand is an all-time ledger pretending to be recent form.
    """
    raw = cfg if isinstance(cfg, dict) else {}
    out = dict(DEFAULTS)
    out["enabled"] = bool(raw.get("enabled", DEFAULTS["enabled"]))
    out["strategy_window"] = max(5, min(500, _int(raw.get("strategy_window"), STRATEGY_WINDOW)))
    out["strategy_min_trades"] = max(3, min(200, _int(raw.get("strategy_min_trades"), STRATEGY_MIN_TRADES)))
    out["strategy_watch_pf"] = max(0.0, min(5.0, _num(raw.get("strategy_watch_pf"), STRATEGY_WATCH_PF)))
    return out


def day_of(stamp: Any) -> str:
    """The calendar day of an ISO timestamp, as ``YYYY-MM-DD``.

    String slicing rather than datetime parsing, because the stamps
    reaching here come from four writers - the EA, the MetaTrader5
    package, the desk and the reconciler - in three spellings, and the
    only part all of them agree on is the first ten characters.
    """
    text = str(stamp or "").strip()
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    return ""


def _net_of(row: Any) -> float:
    """What one closed trade did to the balance.

    ``net`` when the reconciler has written one - profit plus swap and
    commission - because that is what the account actually did. A
    strategy whose gross wins are eaten by swap did not have a good day.
    """
    if not isinstance(row, dict):
        return 0.0
    raw = row.get("net")
    if raw not in (None, ""):
        return _num(raw)
    return _num(row.get("profit")) + _num(row.get("swap")) + _num(row.get("commission"))


#: Public name for the same reading. The trader asks "what did today's
#: closed trades do to the balance" in one place of its own, and
#: reaching into a private helper for it would make this module's
#: surface a matter of luck.
net_of = _net_of


def _stamp_of(row: Any) -> str:
    if not isinstance(row, dict):
        return ""
    for key in ("time", "ts", "close_time", "time_close"):
        value = row.get(key)
        if value:
            return str(value)
    return ""


def closed_today(rows: Iterable[Any], today: Any) -> list[dict[str, Any]]:
    """The closed trades that belong to one calendar day, oldest first.

    A row with no readable timestamp is dropped rather than counted: a
    trade that cannot be dated cannot be known to be today's, and
    guessing in favour of including it would let yesterday's losses
    trip today's brake.
    """
    want = day_of(today)
    out: list[dict[str, Any]] = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        stamp = _stamp_of(row)
        if not stamp or (want and day_of(stamp) != want):
            continue
        out.append(row)
    out.sort(key=lambda r: str(_stamp_of(r)))
    return out


def summarise(rows: Iterable[Any], *, today: Any = "", balance_start: Any = 0.0) -> dict[str, Any]:
    """The day as three numbers: what it cost, how many, how many in a row.

    ``losses_in_row`` is counted backwards from the newest trade, so it
    is the run that is happening NOW rather than the worst run of the
    day. A robot that lost four, won two and is trading well again is
    not in trouble, and a brake that could not tell the difference
    would hold it down for the rest of the session.
    """
    day = closed_today(rows, today) if today else [
        r for r in (rows or []) if isinstance(r, dict)
    ]
    net = 0.0
    wins = 0
    losses = 0
    for row in day:
        value = _net_of(row)
        net += value
        if value > 0:
            wins += 1
        elif value < 0:
            losses += 1
    streak = 0
    for row in reversed(day):
        value = _net_of(row)
        if value < 0:
            streak += 1
        elif value > 0:
            break
        # Exactly zero is neither: a scratch trade breaks nothing and
        # confirms nothing.
    start = _num(balance_start)
    return {
        "day": day_of(today),
        "trades": len(day),
        "wins": wins,
        "losses": losses,
        "net": round(net, 2),
        "losses_in_row": streak,
        "balance_start": round(start, 2) if start else 0.0,
        "loss_pct": round(abs(net) / start * 100.0, 3) if start > 0 and net < 0 else 0.0,
    }


def edge_of(pf: Any, enough: Any = True) -> float | None:
    """A profit factor as a 0..1 vote the prediction can weigh.

    This is the point of keeping a record at all: "this strategy has
    been paying two to one lately" is a real piece of evidence about
    the next trade, and the robot had no way to say it.

    ``None`` means NO VOTE, and that is the important half. A strategy
    with too few trades, or one with no losing trade yet, has not told
    us anything; a guess dressed as a number would be worse than
    silence, because every other read would then be diluted by it.

    1.0 maps to the middle - a strategy that breaks even is neither
    evidence for nor against - so a losing record pulls the score down
    and a paying one lifts it, both gently: this is one vote among
    several and it is about the strategy, not about this setup.
    """
    if not enough or pf is None:
        return None
    try:
        value = float(pf)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return 0.0
    # 0.5 -> 0.25, 1.0 -> 0.5, 2.0 -> 0.75, and it saturates after that:
    # a profit factor of six over twenty trades is a small sample being
    # loud, not six times the evidence of a profit factor of two.
    import math

    span = max(-1.0, min(1.0, math.log(value, 4.0)))
    return round(0.5 + 0.5 * span, 4)


def form(rows: Iterable[Any], cfg: Any = None) -> dict[str, dict[str, Any]]:
    """Each strategy's recent record, and what to do about it.

    ``rows`` is closed trades, newest last, each carrying a ``strategy``
    tag. Only the last ``strategy_window`` of each strategy's own trades
    count: a strategy that was excellent for a month and has been wrong
    all week is wrong all week, and an all-time ledger cannot say so.

    The returned table is keyed by strategy name, and every entry
    carries:

      ``state``        good or watch - never a refusal
      ``size_factor``  what to multiply the lot by (1.0 = untouched)
      ``floor_bump``   what to add to the conviction floor
      plus the record the verdict was formed from, so the desk can show
      the reason rather than an opinion with nothing behind it.
    """
    c = normalise(cfg)
    window = int(c["strategy_window"])
    buckets: dict[str, list[dict[str, Any]]] = {}
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("strategy") or "").strip()
        if not name:
            continue
        buckets.setdefault(name, []).append(row)

    table: dict[str, dict[str, Any]] = {}
    for name, items in buckets.items():
        recent = items[-window:]
        won = sum(_net_of(r) for r in recent if _net_of(r) > 0)
        lost = -sum(_net_of(r) for r in recent if _net_of(r) < 0)
        wins = sum(1 for r in recent if _net_of(r) > 0)
        net = round(won - lost, 2)
        # No losses at all is not an infinite profit factor, it is a
        # sample with no downside in it yet. Reported as None so nothing
        # downstream can compare it and conclude the strategy is
        # perfect.
        pf = None if lost <= 0 else round(won / lost, 3)
        enough = len(recent) >= int(c["strategy_min_trades"])
        # Asked for, explicitly: do NOT stand the robot down. The record
        # is EVIDENCE, not a brake - a strategy that has been wrong all
        # week has to clear a higher bar and goes in smaller, and that
        # is the whole of it. There is no state that refuses a trade.
        state = "good"
        if enough and pf is not None and pf < c["strategy_watch_pf"]:
            state = "watch"
        table[name] = {
            "strategy": name,
            "trades": len(recent),
            "wins": wins,
            "losses": len(recent) - wins,
            "net": net,
            "pf": pf,
            "win_rate": round(100.0 * wins / len(recent), 1) if recent else 0.0,
            "enough": enough,
            "state": state,
            "size_factor": 1.0 if state == "good" else WATCH_SIZE_FACTOR,
            "floor_bump": 0.0 if state == "good" else WATCH_FLOOR_BUMP,
            "edge": edge_of(pf, enough),
        }
    return table


def form_for(table: Any, name: Any) -> dict[str, Any]:
    """One strategy's row, or the neutral one.

    A strategy nobody has a record for trades at full size against the
    normal floor. Treating "unknown" as "suspect" would mean every newly
    uploaded strategy started life half-sized, which is the opposite of
    being able to test what you have written.
    """
    key = str(name or "").strip()
    row = (table or {}).get(key) if isinstance(table, dict) else None
    if isinstance(row, dict):
        return row
    return {
        "strategy": key,
        "trades": 0,
        "wins": 0,
        "losses": 0,
        "net": 0.0,
        "pf": None,
        "win_rate": 0.0,
        "enough": False,
        "state": "good",
        "size_factor": 1.0,
        "floor_bump": 0.0,
        "edge": None,
    }


def apply_form(settings: Any, row: Any) -> dict[str, Any]:
    """Approval settings with a strategy's form folded into the floor.

    Returned as a plain dict for conviction.judge(), which normalises
    whatever it is handed. The floor is only ever RAISED here: a
    strategy on good form earns its normal bar, not a lower one, because
    a robot that relaxes its standards for whatever has been winning is
    a robot that buys the top of every run.
    """
    base = dict(settings) if isinstance(settings, dict) else {}
    bump = _num((row or {}).get("floor_bump")) if isinstance(row, dict) else 0.0
    if bump <= 0:
        return base
    # 0.55 is conviction.MIN_SCORE. Written as a number rather than
    # imported so this module stays free of every other import; the
    # value only matters when the caller passed no settings at all,
    # and the caller is the trader, which always does.
    floor = _num(base.get("min_score"), 0.55)
    base["min_score"] = min(0.95, floor + bump)
    return base
