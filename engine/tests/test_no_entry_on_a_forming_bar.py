"""A trade is never decided on a candle that is still being written.

Reported: *"do not take a trade from a signal that is still forming."*

The gate for it existed - conviction.judge() refuses an entry marked
``forming`` - and the ordinary path never tripped it. When a candle
event announces a new bar, the bar that CLOSED is the previous one,
and the series the strategies were then asked about still ended with
the bar that had just opened: a few seconds old and one tick wide. The
strategy read it as its latest candle. Nothing marked the signal
provisional, because from the dispatcher's point of view this was a
closed-bar evaluation.

These tests pin the fix at both ends: the arithmetic that decides what
is finished, and the one call that must use it.
"""
from __future__ import annotations

import inspect
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from aurion.runtime.trader import Trader
from aurion.util.bars import bar_start, drop_forming, is_closed_bar

NOW = datetime(2026, 1, 5, 12, 10, 30, tzinfo=timezone.utc)


def _bar(minutes_ago: int, **extra):
    return {"time": (NOW - timedelta(minutes=minutes_ago)).isoformat().replace("+00:00", "Z"),
            "open": 1.0, "high": 1.1, "low": 0.9, "close": 1.05, **extra}


# --------------------------------------------------------------- arithmetic

def test_the_bar_that_opened_this_minute_is_not_finished():
    # M15, opened at 12:00, now 12:10:30 - ten minutes of a fifteen
    # minute candle. This is the bar the robot was deciding on.
    assert is_closed_bar(_bar(10), "M15", NOW) is False
    # And the one before it is finished whatever else is true.
    assert is_closed_bar(_bar(25), "M15", NOW) is True


def test_the_same_bar_is_finished_on_a_faster_chart():
    # 12:09:00 on M1 closed at 12:10:00, thirty seconds ago.
    assert is_closed_bar(_bar(1, time="2026-01-05T12:09:00Z"), "M1", NOW) is True


def test_a_bridge_that_says_so_is_believed_either_way():
    # MT5 history is closed bars whatever this machine's clock thinks,
    # and a bridge that labels a bar knows better than arithmetic.
    assert is_closed_bar({**_bar(0), "closed": True}, "H1", NOW) is True
    assert is_closed_bar({**_bar(600), "closed": False}, "M5", NOW) is False


def test_only_the_tail_is_trimmed():
    rows = [_bar(70), _bar(55), _bar(40), _bar(25), _bar(10)]
    out = drop_forming(rows, "M15", NOW)
    assert len(out) == 4, "the unfinished bar at the end should be gone"
    assert out == rows[:-1]
    # A series that ends on a closed bar is handed back untouched - the
    # normal case must not pay for this.
    done = rows[:-1]
    assert drop_forming(done, "M15", NOW) is done


def test_a_bar_with_no_readable_time_is_kept():
    # Dropping history the engine cannot date would lose real bars to
    # guard against a hypothetical one.
    rows = [_bar(70), {"open": 1, "high": 1, "low": 1, "close": 1}]
    assert drop_forming(rows, "M15", NOW) is rows
    assert bar_start({"nothing": 1}) is None


def test_epoch_stamps_are_understood():
    secs = int((NOW - timedelta(minutes=10)).timestamp())
    assert is_closed_bar({"time": secs}, "M15", NOW) is False
    assert is_closed_bar({"time": secs * 1000}, "M15", NOW) is False
    assert is_closed_bar({"time": secs}, "M5", NOW) is True


# --------------------------------------------------------------- the wiring

def _stub_trader(rows):
    """Just enough Trader for _ctx to run, with no MT5 anywhere."""
    candles = [SimpleNamespace(to_dict=lambda r=r: dict(r)) for r in rows]
    return SimpleNamespace(
        bridge=SimpleNamespace(
            candles_of=lambda s, t: candles,
            account=SimpleNamespace(to_dict=lambda: {}),
            positions=[],
            orders=[],
        ),
        store=SimpleNamespace(candles=lambda *a, **k: []),
        _is_ea_symbol=lambda s: True,
        _ai_for=lambda s: {},
        strategy=None,
    )


def test_a_decision_context_does_not_contain_the_forming_bar():
    # Dated against the real clock: _ctx has no `now` to inject, which
    # is the point - it asks what is unfinished right now.
    live = datetime.now(timezone.utc)

    def at(minutes_ago):
        return {"time": (live - timedelta(minutes=minutes_ago)).isoformat().replace("+00:00", "Z"),
                "open": 1.0, "high": 1.1, "low": 0.9, "close": 1.05}

    rows = [at(70), at(55), at(40), at(25), at(3)]
    trader = _stub_trader(rows)

    shown = Trader._ctx(trader, "EURUSD", "M15", closed_only=True)
    assert len(shown.candles) == 4, "the robot was shown a bar that has not closed"
    assert shown.candles[-1]["time"] == rows[-2]["time"]

    # The watch pass WANTS the forming bar - it draws provisional marks
    # from it and never trades - so the default is unchanged.
    watching = Trader._ctx(trader, "EURUSD", "M15")
    assert len(watching.candles) == 5


def test_the_closed_bar_handler_is_the_one_that_asks_for_it():
    """The path that can send an order must be the trimmed one.

    Pinned on the source because the alternative is standing up a
    bridge, an account and a strategy book to prove one keyword.
    """
    src = inspect.getsource(Trader._on_closed_candle)
    assert "closed_only=True" in src, (
        "the closed-bar path builds its context from the raw series again - "
        "the strategies can see the bar that is still forming"
    )
    # And the tick path still labels what it sends, so the approval
    # stage keeps refusing it.
    tick_src = inspect.getsource(Trader._maybe_strategy_tick)
    assert 'marked["forming"] = True' in tick_src
