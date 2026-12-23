"""Which bars have finished, and which one is still being written.

Reported: *"do not take a trade from a signal that is still being
formed - wait until the candle exists."*

The approval stage already refuses an entry marked ``forming``
(runtime/conviction.py), and the tick path marks its signals that way.
What nothing covered was the ordinary path, and the reason is worth
writing down because it is not obvious:

A candle event arrives, its timestamp differs from the last one, and
the engine correctly concludes that *a* bar has closed - the previous
one. It then asks every strategy for a decision on the series as it
now stands, and the last row of that series is the bar that has just
OPENED: a few seconds old, one tick wide, and still being written.
The strategy reads it as its most recent bar, prices its entry off it,
and the signal is not marked forming because, from the dispatcher's
point of view, this was a closed-bar evaluation.

So the robot was deciding on half a candle on the one path that was
supposed to be the safe one, and the rule that exists to stop exactly
that never saw it.

The fix is not another gate. It is to stop handing the decision a bar
that has not happened yet: trim the unfinished tail before the
strategies are asked. A strategy cannot be tempted by a bar it was
never shown, and this needs no cooperation from strategy authors -
including the ones a trader writes themselves.

Pure arithmetic over timestamps, no MT5 and no engine state, for the
same reason runtime/stops.py and runtime/conviction.py are pure: the
rules that decide whether money moves have to be testable without a
terminal.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..mt5.types import timeframe_minutes

__all__ = ["bar_start", "is_closed_bar", "drop_forming"]


def _parse(value: Any) -> datetime | None:
    """A bar's timestamp as an aware UTC datetime, or None.

    Accepts what the bridges actually send: an ISO string (with or
    without ``Z``), epoch seconds, and epoch milliseconds. A bar whose
    time cannot be read is never *declared* unfinished - see
    drop_forming - because guessing would throw away real history.
    """
    if value in (None, "", 0):
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, (int, float)):
        seconds = float(value)
        # Milliseconds, the way MT5's own tick stamps arrive.
        if seconds > 1e11:
            seconds /= 1000.0
        try:
            return datetime.fromtimestamp(seconds, timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        out = datetime.fromisoformat(text)
    except ValueError:
        # "2026-01-02 15:04:05" without a separator T is common from EAs.
        try:
            out = datetime.strptime(text[:19], "%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None
    return out if out.tzinfo else out.replace(tzinfo=timezone.utc)


def bar_start(row: Any) -> datetime | None:
    """When the bar in `row` opened, or None if it does not say."""
    if not isinstance(row, dict):
        return None
    for key in ("time", "ts", "timestamp", "datetime", "date"):
        got = _parse(row.get(key))
        if got is not None:
            return got
    return None


def is_closed_bar(row: Any, timeframe: str, now: datetime | None = None) -> bool:
    """Has this bar finished?

    An explicit flag wins: a bridge that says ``closed`` knows better
    than any arithmetic here, and MT5's own history is all closed bars
    whatever the clock on this machine says.

    Otherwise: the bar is closed once its own period has elapsed. A
    bar with no readable time is treated as closed, because the
    alternative - dropping history the engine cannot date - loses real
    bars to protect against a hypothetical one.
    """
    if isinstance(row, dict):
        flag = row.get("closed")
        if flag is True:
            return True
        if flag is False:
            return False
    opened = bar_start(row)
    if opened is None:
        return True
    minutes = max(1, int(timeframe_minutes(timeframe) or 1))
    at = now or datetime.now(timezone.utc)
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    return (at - opened).total_seconds() >= minutes * 60


def drop_forming(
    rows: list[dict[str, Any]],
    timeframe: str,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """`rows` without the unfinished bar at the end of it.

    Only the tail is examined, and only while it keeps being
    unfinished: a gap in the middle of a series is the broker's
    business, not this function's, and a bar that the arithmetic
    cannot date is left exactly where it is.

    Returns the same list object when there is nothing to drop, so the
    normal case - a series that ends on a closed bar - costs nothing.
    """
    if not rows:
        return rows
    cut = len(rows)
    while cut > 0 and not is_closed_bar(rows[cut - 1], timeframe, now):
        cut -= 1
    if cut == len(rows):
        return rows
    return rows[:cut]
