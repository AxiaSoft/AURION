"""Loading a backtest's candles must not be dominated by waiting.

Reported: "I want to run a backtest and it loads the candles very,
very slowly - even over three months it is terrifyingly slow."

It was not the arithmetic. Three months of M5 is about 26 000 bars,
and every piece of per-bar work on that path - building the Candle
objects, merging the series, converting it to wire format - measures
in tens of milliseconds. The time was going into waits:

  * **A complete series looked incomplete.** util/history.py sizes an
    ask in CALENDAR days divided by the bar length, and documents
    that this is deliberately about 7/5 of the bars a 24/5 instrument
    can have. ``_short_of`` then compared what we hold against that
    raw ask at 0.67, so a finished download had to reach 94% of a
    number it can only ever reach 71% of. Every series was therefore
    "short", and short is what sends the engine to the expert to sit
    out ``_history_timeout`` - up to 25 seconds - for bars it already
    had. Three tries per round, eighteen rounds.

  * **Nobody asked the terminal whether there was more.** It reports
    its own depth: how many bars it holds and the oldest one. Being
    level with that settles the question, and the loops kept asking
    anyway, three seconds apart, four more times.

  * **Work repeated per round rather than per change.** The merge
    rebuilt a dictionary of the whole series and sorted it on every
    round, including the rounds that brought nothing; the wire
    conversion rebuilt every dictionary of an unchanged series; and
    the backtest built the entire series into dicts before deciding
    whether it was even the right series.

The checks here are about behaviour, not the clock, except where a
ratio is being asserted against an obviously generous bound.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

from aurion.mt5.bridge import MT5Bridge
from aurion.mt5.native import _utc_stamp
from aurion.mt5.types import Candle
from aurion.util.history import at_least_window

ROOT = Path(__file__).resolve().parents[1]
BASE = 1_700_000_000


def series(n: int, off: int = 0, step: int = 300) -> list[Candle]:
    return [
        Candle(
            symbol="EURUSD",
            timeframe="M5",
            time=_utc_stamp(BASE + (i + off) * step),
            time_msc=(BASE + (i + off) * step) * 1000,
            open=1.0, high=1.1, low=0.9, close=1.05,
            volume=10.0, spread=1.0, real_volume=0.0,
        )
        for i in range(n)
    ]


# ───────────────────────── the wait that was the whole of it ─────────


def test_a_complete_series_no_longer_counts_as_short():
    """The 7/5 trap, closed.

    Three months of M5 asked for in calendar days is about 26 000
    bars; the market can fill roughly five sevenths of them. That
    answer is COMPLETE and must not send anybody to the expert.
    """
    asked = at_least_window("M5", 0)
    complete = int(asked * 5 / 7)
    assert MT5Bridge._short_of([None] * complete, asked) is False, (
        "a fully downloaded series still reads as short, which is what "
        "made every round wait out the expert timeout"
    )
    # And a genuinely short one still does.
    assert MT5Bridge._short_of([None] * int(complete * 0.4), asked) is True


@pytest.mark.parametrize(
    "held,asked,short",
    [
        (0, 0, True),
        (3000, 0, False),
        (3000, 17280, True),
        (3000, 3000, False),
        (2800, 3000, False),
        (1200, 3000, True),
    ],
)
def test_the_original_judgements_are_unchanged(held, asked, short):
    """The cases test_backtest_bounds_and_depth pinned still answer the
    same way. The correction moves the threshold, not the meaning."""
    assert MT5Bridge._short_of([None] * held, asked) is short


def _bridge_with_depth(depth: dict[str, Any] | None) -> MT5Bridge:
    b = MT5Bridge.__new__(MT5Bridge)
    b._hist_depth = {}
    if depth is not None:
        b._hist_depth[("EURUSD", "M5")] = depth
    return b


def test_the_terminal_is_believed_when_it_says_there_is_no_more():
    rows = series(5000)
    b = _bridge_with_depth({"at": "2026-01-01T00:00:00", "available": 5000,
                            "oldest": rows[0].time})
    assert b._terminal_may_have_more("EURUSD", "M5", rows) is False


def test_a_terminal_that_has_more_is_still_asked():
    rows = series(1000)
    b = _bridge_with_depth({"at": "2026-01-01T00:00:00", "available": 40000,
                            "oldest": "2020-01-01T00:00:00"})
    assert b._terminal_may_have_more("EURUSD", "M5", rows) is True


def test_silence_is_never_taken_for_a_no():
    """An old expert reports no depth at all. Not hearing back must not
    be read as 'there is nothing there' - that would turn a missing
    field into a refusal to download."""
    rows = series(10)
    assert _bridge_with_depth(None)._terminal_may_have_more("EURUSD", "M5", rows) is True
    assert _bridge_with_depth({"available": 9999})._terminal_may_have_more(
        "EURUSD", "M5", rows) is True, "a depth with no `at` was never answered"


def test_a_day_nobody_has_is_not_waited_for():
    # Held bars that START AFTER the terminal's oldest, so the only
    # thing deciding the answer is the day being asked for.
    rows = series(500, off=(1_767_225_600 - BASE) // 300)   # 2026-01-01 on
    b = _bridge_with_depth({"at": "x", "available": 99999,
                            "oldest": "2025-06-01T00:00:00"})
    # Before the terminal's own first bar: nobody has it, so the loop
    # must not spend four rounds waiting for it to arrive.
    assert b._terminal_may_have_more("EURUSD", "M5", rows, "2024-01-01") is False
    # Inside what the terminal holds, and we do not hold it yet: ask.
    assert b._terminal_may_have_more("EURUSD", "M5", rows, "2025-12-01") is True


def test_the_expert_is_not_asked_three_times_for_one_answer():
    src = (ROOT / "aurion/mt5/bridge.py").read_text("utf-8")
    at = src.index("async def pull_candles(")
    body = src[at: src.index("\n    async def ", at + 10)]
    assert "_terminal_may_have_more" in body
    assert "elif attempt + 1 < max(1, int(tries or 1)):" in body, \
        "an answer that stopped growing must end the retry loop"


def test_the_step_loop_stops_when_the_archive_does():
    src = (ROOT / "aurion/runtime/trader.py").read_text("utf-8")
    at = src.index("async def _pull_history_in_steps(")
    body = src[at: src.index("\n    async def ", at + 10)]
    assert "_terminal_may_have_more" in body, \
        "four barren rounds three seconds apart, for bars nobody has"


# ───────────────────────── the work repeated per round ───────────────


MERGE_SHAPES = {
    "tail extension": lambda n: (series(n), series(600, n - 100)),
    "a round that brought nothing": lambda n: (series(n), series(n)[-500:]),
    "the whole series again": lambda n: (series(n), series(n)),
    "a deeper answer": lambda n: (series(n), series(n + 900, -900)),
    "a gap in the middle": lambda n: (series(n), series(50, n + 500)),
    "only stale bars": lambda n: (series(n), series(50, -900)),
}


def _general(held, fresh):
    """The merge as it was written: dictionary of everything, sorted."""
    by_time: dict[str, Any] = {}
    for row in list(held) + list(fresh):
        when = str(getattr(row, "time", "") or "")
        if when:
            by_time[when] = row
    return sorted(by_time.values(),
                  key=lambda c: (str(getattr(c, "time", "")),
                                 int(getattr(c, "time_msc", 0) or 0)))


@pytest.mark.parametrize("name", sorted(MERGE_SHAPES))
def test_the_spliced_merge_answers_exactly_what_the_sort_answered(name):
    held, fresh = MERGE_SHAPES[name](4000)
    fast = MT5Bridge._merge_series(held, fresh)
    slow = _general(held, fresh)
    assert [c.time for c in fast] == [c.time for c in slow], name
    # The bar itself, not merely its stamp: where both sides have a
    # bar the FRESH one wins, because it is the later reading.
    assert [id(c) for c in fast] == [id(c) for c in slow], name


def test_merging_a_round_that_brought_nothing_is_cheap():
    """The shape that happens most and used to cost the most."""
    held = series(26000)
    fresh = held[-5000:]
    t = time.perf_counter()
    for _ in range(5):
        MT5Bridge._merge_series(held, fresh)
    each_ms = (time.perf_counter() - t) * 1000 / 5
    # It was ~13 ms a round on this size, on the event loop, eighteen
    # rounds a download. The bound is loose on purpose: this asserts
    # that the series is not being rebuilt, not a particular speed.
    assert each_ms < 4.0, f"{each_ms:.1f} ms - the series is being rebuilt"


def test_an_unchanged_series_is_converted_to_wire_format_once():
    import asyncio

    b = MT5Bridge.__new__(MT5Bridge)
    b._wire_cache = {}
    rows = series(3000)
    built = {"n": 0}

    class Counting(Candle):
        pass

    def run():
        return asyncio.run(_twice(b, rows))

    async def _twice(bridge, rows):
        a = await bridge._wire_bars(rows, key=("EURUSD", "M5"))
        c = await bridge._wire_bars(rows, key=("EURUSD", "M5"))
        return a, c

    first, second = run()
    assert first == second
    assert first is not second, "callers must not share one mutable list"
    assert len(b._wire_cache) == 1
    # A series that MOVED is converted again.
    grown = rows + series(1, 3000)
    third = asyncio.run(b._wire_bars(grown, key=("EURUSD", "M5")))
    assert len(third) == 3001


def test_the_backtest_does_not_build_the_series_before_it_needs_it():
    src = (ROOT / "aurion/runtime/trader.py").read_text("utf-8")
    at = src.index("    async def backtest(self, body")
    # To the next def, not +4000: a comment added above the line this
    # looks for used to be enough to fail it.
    body = src[at: src.index("\n    async def ", at + 10)]
    assert "held = self.bridge.candles_of(symbol, timeframe)" in body
    assert "bars = [c.to_dict() for c in self.bridge.candles_of(" not in body, \
        "a quarter of a million dicts built to read a length and one stamp"


# ───────────────────────── the stamp, which is a key ─────────────────


@pytest.mark.parametrize("t", [0, 1, 86_399, 86_400, 951_782_400,
                               1_709_164_800, 4_102_444_800, BASE])
def test_the_fast_stamp_is_spelled_exactly_as_datetime_spells_it(t):
    """This text is an index. The series is sorted on it, the archive
    stores it and the desk matches bars by it, so a stamp that is
    merely equivalent would split every series in two."""
    assert _utc_stamp(t) == datetime.fromtimestamp(t, tz=timezone.utc).isoformat()


def test_the_fast_stamp_agrees_across_a_long_run_of_bars():
    for i in range(0, 400_000, 1_013):
        t = BASE + i * 61
        assert _utc_stamp(t) == datetime.fromtimestamp(t, tz=timezone.utc).isoformat()
