"""How the robot stops itself having a bad day.

Three complaints, reported together:

  * "it should take the trades that make money, not the ones that lose —
    losses happen, but not a whole day of them";
  * "it should actually use the strategies we give it, in their own
    style, and take the best of what they offer";
  * "it must not trade a signal that has not formed and has not been
    approved".

The third one already has a home — runtime/conviction.py decides whether
a single signal has earned an order. What was missing is everything
ABOVE one signal: the robot had no memory of how the day was going and
no opinion about which of the loaded strategies was actually working.

Every brake the engine had before this was about ONE thing at a time:
re-entry is per symbol, the open-trade ceiling is per symbol and per
account, the prop guard is the firm's rulebook and only exists when the
trader is on a challenge. So a robot running six strategies over ten
symbols could lose on all of them, all day, and nothing in the system
was keeping score. That is the "whole losing day".

What lives here:

  * **The day's record.** Closed trades since the day began, their net
    in account currency, and the current run of losses — counted across
    the account, not per symbol.

  * **The day brake.** When the day's realised loss passes the trader's
    limit, or when enough trades have lost in a row, no new entry is
    sent until the cool-off has run out or the day turns over. Open
    trades are NOT touched: closing a position is the stop's job or the
    danger guard's, and a brake that liquidated the book on a bad
    morning would be a far worse rule than the one it replaces.

  * **The form table.** Each strategy's recent record — the last N
    closed trades it produced, their net, their profit factor — turned
    into three things the entry path can use: a state (good / watch /
    paused), a size factor, and a bump to the conviction floor. A
    strategy that is working gets its full size and its normal floor; a
    strategy that is bleeding gets less of the account and has to clear
    a higher bar; a strategy that is bleeding badly, over enough trades
    to mean something, stands down until the day turns.

Two deliberate limits:

  * **Nothing here invents a loss.** Every figure comes from closed
    trades the desk has already reconciled against MetaTrader. A brake
    driven by floating P/L would fire on an open position that was
    about to come good, which is the one mistake a drawdown rule must
    not make.

  * **Sample size is respected.** A strategy is never paused on three
    trades. Below `strategy_min_trades` the form table reports the
    record and changes nothing, because the alternative — switching off
    whatever lost twice this morning — is how a robot ends up trading
    only the strategy that has not had its turn to lose yet.

Pure arithmetic: no MT5, no config, no clock beyond what is passed in,
for the same reason runtime/conviction.py and runtime/gates.py are pure.
See engine/tests/test_discipline.py.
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
    "verdict",
    "form",
    "form_for",
    "apply_form",
]


#: The account's realised loss for the day, as a percentage of the
#: balance the day started at, before new entries stop.
#:
#: 3% because it has to sit BELOW the point at which a trader starts
#: taking manual action and above a normal losing morning. Two average
#: losses at the desk's default risk is well inside it; six is not.
#: 0 switches the rule off, for a trader who wants only the streak
#: brake.
DAILY_LOSS_PCT = 3.0

#: Losing trades in a row, across the whole account, before the robot
#: stands down.
#:
#: Four, and the number matters less than the fact that it is counted
#: ACROSS symbols. The per-symbol streak brake in runtime/reentry.py
#: already stops the robot grinding one instrument; what it cannot see
#: is six strategies each losing twice on a day the market is doing
#: something none of them were written for.
MAX_LOSSES_IN_ROW = 4

#: How long the brake holds once it fires, in minutes.
#:
#: Long enough to be a stand-down rather than a pause - the market that
#: produced four losses in a row is usually still that market a quarter
#: of an hour later - and short enough that a brake tripped in the first
#: hour does not cost the whole session. The day brake proper (the loss
#: limit) does not use this: it holds until the day turns over, which is
#: what a daily limit means.
COOL_OFF_MINUTES = 90

#: How many of a strategy's most recent closed trades count as its form.
STRATEGY_WINDOW = 25

#: How many it needs before the form table is allowed to change anything.
STRATEGY_MIN_TRADES = 10

#: Profit factor under which a strategy is stood down, and the one under
#: which it is merely watched.
#:
#: A profit factor of 1.0 is break-even. 0.6 means it is giving back
#: nearly two currency units for every one it makes over a meaningful
#: run of trades, which is not a rough patch, it is a strategy that does
#: not work in this market right now.
STRATEGY_PAUSE_PF = 0.6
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
    "daily_loss_pct": DAILY_LOSS_PCT,
    "max_losses_in_row": MAX_LOSSES_IN_ROW,
    "cool_off_minutes": COOL_OFF_MINUTES,
    "strategy_window": STRATEGY_WINDOW,
    "strategy_min_trades": STRATEGY_MIN_TRADES,
    "strategy_pause_pf": STRATEGY_PAUSE_PF,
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
    """Settings from disk, clamped into something that cannot lock the desk.

    Every bound exists because the value crosses an HTTP boundary: a
    daily loss limit of 0.01% is a robot that stops on its first spread,
    and a cool-off of a week is one that never trades again.
    """
    raw = cfg if isinstance(cfg, dict) else {}
    out = dict(DEFAULTS)
    out["enabled"] = bool(raw.get("enabled", DEFAULTS["enabled"]))
    # 0 is meaningful: no daily loss limit, leave it to the streak rule.
    out["daily_loss_pct"] = max(0.0, min(100.0, _num(raw.get("daily_loss_pct"), DAILY_LOSS_PCT)))
    # 0 is meaningful here too: no streak rule.
    out["max_losses_in_row"] = max(0, min(50, _int(raw.get("max_losses_in_row"), MAX_LOSSES_IN_ROW)))
    out["cool_off_minutes"] = max(1, min(1440, _int(raw.get("cool_off_minutes"), COOL_OFF_MINUTES)))
    out["strategy_window"] = max(5, min(500, _int(raw.get("strategy_window"), STRATEGY_WINDOW)))
    out["strategy_min_trades"] = max(3, min(200, _int(raw.get("strategy_min_trades"), STRATEGY_MIN_TRADES)))
    out["strategy_pause_pf"] = max(0.0, min(2.0, _num(raw.get("strategy_pause_pf"), STRATEGY_PAUSE_PF)))
    out["strategy_watch_pf"] = max(0.0, min(5.0, _num(raw.get("strategy_watch_pf"), STRATEGY_WATCH_PF)))
    if out["strategy_watch_pf"] < out["strategy_pause_pf"]:
        # A watch bar under the pause bar is a table with no middle
        # state, which would stand a strategy down with no warning.
        out["strategy_watch_pf"] = out["strategy_pause_pf"]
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


def verdict(
    summary: Any,
    cfg: Any = None,
    *,
    now_minutes: float = 0.0,
    held_since_minutes: float | None = None,
) -> dict[str, Any]:
    """May the robot open a new trade right now?

    ``now_minutes`` and ``held_since_minutes`` are minutes on any
    monotonic clock the caller likes - the brake only ever measures the
    difference. Passing neither means "no cool-off is running", which is
    the state of a desk that has just started.

    The answer carries the reason and, for the streak brake, when it
    lifts. The day-loss brake carries no lift time on purpose: it holds
    until the day turns over, which is what a daily limit means, and a
    countdown would invite a trader to wait it out.
    """
    s = summary if isinstance(summary, dict) else {}
    c = normalise(cfg)
    out: dict[str, Any] = {
        "ok": True,
        "code": "",
        "why": "",
        "until_minutes": 0.0,
        "trades": _int(s.get("trades"), 0),
        "net": _num(s.get("net")),
        "losses_in_row": _int(s.get("losses_in_row"), 0),
        "loss_pct": _num(s.get("loss_pct")),
        "limit_pct": c["daily_loss_pct"],
        "limit_streak": c["max_losses_in_row"],
        "enabled": c["enabled"],
    }
    if not c["enabled"]:
        out["code"] = "discipline_off"
        out["why"] = "the day brake is switched off"
        return out

    limit = c["daily_loss_pct"]
    if limit > 0 and _num(s.get("net")) < 0 and _num(s.get("loss_pct")) >= limit:
        out["ok"] = False
        out["code"] = "day_loss"
        out["why"] = (
            f"the account is down {_num(s.get('loss_pct')):.2f}% on the day and you asked "
            f"the robot to stop at {limit:.2f}% - no new entries until the day turns over"
        )
        return out

    streak = c["max_losses_in_row"]
    if streak > 0 and _int(s.get("losses_in_row"), 0) >= streak:
        out["ok"] = False
        out["code"] = "loss_streak"
        waited = None if held_since_minutes is None else max(0.0, _num(now_minutes) - _num(held_since_minutes))
        left = c["cool_off_minutes"] if waited is None else max(0.0, c["cool_off_minutes"] - waited)
        if waited is not None and left <= 0:
            # The cool-off has run out. The streak is still on the
            # record - it is the day's history and cannot be rewritten -
            # but the robot has stood down for as long as it was asked
            # to, and holding it any longer would need a new reason.
            out["ok"] = True
            out["code"] = "cooled_off"
            out["why"] = "the stand-down after the losing run has finished"
            return out
        out["until_minutes"] = round(left, 2)
        out["why"] = (
            f"{_int(s.get('losses_in_row'), 0)} trades in a row have lost and you asked the "
            f"robot to stand down after {streak} - it will look again in "
            f"{left:.0f} minute(s)"
        )
        return out

    out["code"] = "clear"
    out["why"] = "the day is within the limits you set"
    return out


def form(rows: Iterable[Any], cfg: Any = None) -> dict[str, dict[str, Any]]:
    """Each strategy's recent record, and what to do about it.

    ``rows`` is closed trades, newest last, each carrying a ``strategy``
    tag. Only the last ``strategy_window`` of each strategy's own trades
    count: a strategy that was excellent for a month and has been wrong
    all week is wrong all week, and an all-time ledger cannot say so.

    The returned table is keyed by strategy name, and every entry
    carries:

      ``state``        good, watch or paused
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
        state = "good"
        if enough and pf is not None:
            if pf < c["strategy_pause_pf"]:
                state = "paused"
            elif pf < c["strategy_watch_pf"]:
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
            "size_factor": 1.0 if state == "good" else (WATCH_SIZE_FACTOR if state == "watch" else 0.0),
            "floor_bump": 0.0 if state == "good" else WATCH_FLOOR_BUMP,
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
