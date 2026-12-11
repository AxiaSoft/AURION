"""The other timeframes, downloaded behind the one on screen.

Reported, three things in one breath:

  * "make all the timeframes download in the background - the one we
    are on finishes, and while that is happening I want the candles on
    the other timeframes downloading too";
  * "I want the candle download to be much faster, extremely fast";
  * "the candles that are downloaded must be stored in memory at
    AURION's install location, so it does not go and download them
    again - it reads those and displays them properly".

The third was already built (bridge.archive_candles writes every
series to this installation's database and warm_candles_from_disk
reads it back before anybody is asked to download anything), and the
tests for it live in test_history_does_not_stall_the_engine.py. What
is new here is the background fill, and the part of "faster" that the
archive was still getting wrong: it rewrote the whole series every
time one bar closed.

Run from engine/:
    python3 -m pytest tests/test_history_warms_every_timeframe.py -q
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.runtime.trader import Trader   # noqa: E402


class FakeBridge:
    """Just enough bridge to watch what gets asked for."""

    def __init__(self, held: dict[tuple[str, str], int] | None = None) -> None:
        self.asked: list[tuple[str, str, int]] = []
        self.held = dict(held or {})
        self.slow = 0.0

    def candles_of(self, symbol: str, timeframe: str) -> list:
        return [object()] * int(self.held.get((symbol, timeframe), 0))

    async def pull_candles(self, symbol, timeframe, count=0, exact=False, **kw):
        self.asked.append((symbol, timeframe, int(count)))
        if self.slow:
            await asyncio.sleep(self.slow)
        return [{"time": "2026-01-01T00:00:00Z"}] * 10


def _trader(bridge: FakeBridge, symbol: str = "EURUSD") -> Trader:
    t = Trader.__new__(Trader)
    t.bridge = bridge
    t.active_symbol = symbol
    t.active_timeframe = "M15"
    t._is_ea_symbol = lambda s: True
    t.WARM_GAP_S = 0.0          # the test is about order, not patience
    return t


async def _settle(t: Trader) -> None:
    task = getattr(t, "_warm_task", None)
    if task is not None:
        try:
            await asyncio.wait_for(task, timeout=5)
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass


# ----------------------------------------------------------------------
# the background fill
# ----------------------------------------------------------------------

def test_the_other_timeframes_are_fetched_behind_the_one_on_screen():
    async def go():
        bridge = FakeBridge()
        t = _trader(bridge)
        t._warm_other_timeframes("EURUSD", "M15")
        await _settle(t)
        return {tf for _s, tf, _n in bridge.asked}

    got = asyncio.run(go())
    assert "H1" in got and "M5" in got and "D1" in got


def test_the_timeframe_already_on_screen_is_not_fetched_twice():
    async def go():
        bridge = FakeBridge()
        t = _trader(bridge)
        t._warm_other_timeframes("EURUSD", "H1")
        await _settle(t)
        return [tf for _s, tf, _n in bridge.asked]

    asked = asyncio.run(go())
    assert "H1" not in asked, "the foreground had just downloaded it"


def test_a_timeframe_already_on_disk_costs_no_request():
    """The archive is the whole point: a series this installation has
    already downloaded must not be downloaded again."""
    async def go():
        from aurion.util.history import page_window

        bridge = FakeBridge(held={("EURUSD", "H1"): page_window("H1") + 10})
        t = _trader(bridge)
        t._warm_other_timeframes("EURUSD", "M15")
        await _settle(t)
        return [tf for _s, tf, _n in bridge.asked]

    assert "H1" not in asyncio.run(go())


def test_switching_instrument_stops_the_old_fill():
    """Four symbols clicked through must not leave four fills running,
    each asking MetaTrader for an instrument nobody is looking at."""
    async def go():
        bridge = FakeBridge()
        bridge.slow = 0.05
        t = _trader(bridge)
        t.WARM_GAP_S = 0.01
        t._warm_other_timeframes("EURUSD", "M15")
        await asyncio.sleep(0.03)
        first = t._warm_task
        t.active_symbol = "XAUUSD"
        t._warm_other_timeframes("XAUUSD", "M15")
        await asyncio.sleep(0.02)
        return first, t._warm_task

    first, second = asyncio.run(go())
    assert first is not second
    assert first.cancelled() or first.done()


def test_a_fill_already_running_for_this_symbol_is_left_alone():
    """Otherwise every snapshot restarts it and nothing finishes."""
    async def go():
        bridge = FakeBridge()
        bridge.slow = 0.05
        t = _trader(bridge)
        t.WARM_GAP_S = 0.01
        t._warm_other_timeframes("EURUSD", "M15")
        first = t._warm_task
        t._warm_other_timeframes("EURUSD", "M15")
        same = t._warm_task is first
        if t._warm_task:
            t._warm_task.cancel()
        return same

    assert asyncio.run(go()) is True


def test_the_fill_stops_when_the_trader_moves_on_mid_series():
    async def go():
        bridge = FakeBridge()
        t = _trader(bridge)
        t.WARM_GAP_S = 0.0
        t.active_symbol = "XAUUSD"       # already somewhere else
        t._warm_other_timeframes("EURUSD", "M15")
        await _settle(t)
        return bridge.asked

    assert asyncio.run(go()) == []


def test_a_failure_in_the_background_is_never_fatal():
    """A fill nobody is waiting on must not be able to break anything."""
    async def go():
        class Angry(FakeBridge):
            async def pull_candles(self, *a, **kw):
                raise RuntimeError("terminal said no")

        t = _trader(Angry())
        t._warm_other_timeframes("EURUSD", "M15")
        await _settle(t)
        return True

    assert asyncio.run(go()) is True


def test_warming_never_stops_a_chart_opening_without_a_loop():
    """Called from a synchronous caller there is no loop to schedule
    on, and a chart must still open."""
    t = _trader(FakeBridge())
    t._warm_other_timeframes("EURUSD", "M15")
    assert t._warm_task is None


def test_the_dearest_timeframe_is_filled_last():
    """Six months of M1 is 259 200 bars; a trader who wants it has
    usually already clicked it."""
    assert Trader.WARM_TIMEFRAMES[-1] == "M1"


# ----------------------------------------------------------------------
# the archive, written incrementally
# ----------------------------------------------------------------------

class Row:
    def __init__(self, stamp: str) -> None:
        self.time = stamp

    def to_dict(self):
        return {"time": self.time}


def _series(n: int, start: int = 0) -> list[Row]:
    return [Row(f"2026-01-01T{(start + i) // 60:02d}:{(start + i) % 60:02d}:00Z")
            for i in range(n)]


def _bridge_with_capture():
    from aurion.mt5.bridge import MT5Bridge

    bridge = MT5Bridge.__new__(MT5Bridge)
    bridge._archived_mark = {}
    bridge._archived_span = {}
    written: list[list[Row]] = []
    bridge._tape_save = lambda *a: None
    bridge._norm_tf = lambda tf: str(tf)
    bridge._series_mark = lambda rows: (len(rows), str(rows[0].time), str(rows[-1].time))
    bridge._archive = lambda s, tf, rows: written.append(list(rows))
    return bridge, written


def test_the_first_write_is_the_whole_series():
    async def go():
        bridge, written = _bridge_with_capture()
        await bridge.archive_candles("EURUSD", "M1", _series(500))
        return written

    written = asyncio.run(go())
    assert len(written) == 1 and len(written[0]) == 500


def test_one_new_bar_costs_a_handful_of_rows_not_the_whole_series():
    """The speed complaint, measured.

    A six-month M1 series is 259 200 bars, and every closing minute
    rewrote all of them.
    """
    async def go():
        bridge, written = _bridge_with_capture()
        rows = _series(500)
        await bridge.archive_candles("EURUSD", "M1", rows)
        await bridge.archive_candles("EURUSD", "M1", rows + _series(1, start=500))
        return written

    written = asyncio.run(go())
    assert len(written) == 2
    assert len(written[1]) <= 4, f"{len(written[1])} rows written for one new bar"


def test_the_bar_that_was_still_forming_is_rewritten():
    """An overlap, so the last bar written is corrected rather than
    trusted - it was almost certainly still forming."""
    async def go():
        bridge, written = _bridge_with_capture()
        rows = _series(100)
        await bridge.archive_candles("EURUSD", "M1", rows)
        await bridge.archive_candles("EURUSD", "M1", rows + _series(1, start=100))
        return written, rows

    written, rows = asyncio.run(go())
    assert str(written[1][0].time) <= str(rows[-1].time)


def test_a_deeper_pull_writes_the_whole_series_again():
    """Older bars are older than any tail, so slicing would drop them.
    This is the one case where the full write is the correct one."""
    async def go():
        bridge, written = _bridge_with_capture()
        await bridge.archive_candles("EURUSD", "M1", _series(100, start=100))
        await bridge.archive_candles("EURUSD", "M1", _series(200, start=0))
        return written

    written = asyncio.run(go())
    assert len(written[1]) == 200


def test_the_same_series_twice_is_not_written_twice():
    async def go():
        bridge, written = _bridge_with_capture()
        rows = _series(100)
        await bridge.archive_candles("EURUSD", "M1", rows)
        await bridge.archive_candles("EURUSD", "M1", list(rows))
        return written

    assert len(asyncio.run(go())) == 1


if __name__ == "__main__":       # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-q"]))
