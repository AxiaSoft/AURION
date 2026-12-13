"""When the book splits, the stronger case trades - not nobody.

Reported as a loss of potential rather than as a bug: a desk running
four strategies got no entries at all whenever one of them pointed the
other way, however weak that one was and however well the other three
agreed. The old rule was a set of sides and `len(sides) > 1 -> return`.

The rule now weighs each opinion by what it is worth - the strategy's
own confidence and its recent record - and trades the winning side only
when it is clearly ahead. A close split is still no entry: that is a
market the book genuinely does not agree about.
"""

from __future__ import annotations

import asyncio
import sys
from collections import deque
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.runtime.trader import Trader  # noqa: E402
from aurion.strategy.base import StrategyContext, StrategySignal  # noqa: E402


class _Bus:
    async def publish(self, kind, payload=None):
        return None


class _Strategy:
    """A strategy that always says the same thing."""

    def __init__(self, side: str, confidence: float) -> None:
        self.side = side
        self.confidence = confidence

    def on_candle(self, ctx):
        return StrategySignal(
            self.side, ctx.symbol, volume=0.1, sl=1.0, tp=2.0,
            confidence=self.confidence, reason=f"{self.side} please",
        )


def _trader(book: dict[str, tuple[str, float]], form: dict[str, float] | None = None):
    t = Trader.__new__(Trader)
    t.bus = _Bus()
    t.robot_log = deque(maxlen=50)
    t.active_symbol = "EURUSD"
    t.active_timeframe = "M15"
    t.dispatched: list[tuple[str, str]] = []
    t.journal_lines: list[tuple[str, str]] = []
    t.book = {
        name: {"inst": _Strategy(side, conf), "enabled": True, "symbols": {},
               "last_action": "", "last_reason": "", "last_ts": "", "started": True}
        for name, (side, conf) in book.items()
    }
    t._form_table = {
        name: {"strategy": name, "size_factor": factor, "state": "good"}
        for name, factor in (form or {}).items()
    }

    async def journal(level, code, text, extra=None):
        t.journal_lines.append((code, text))

    async def safe_dispatch(signal, name):
        t.dispatched.append((name, signal.action))

    t.journal = journal
    t._safe_dispatch = safe_dispatch
    t._sync_book_meta = lambda: None
    t.strategy_meta = {}
    t._note_symbol = lambda *a, **k: None
    t._day_state = lambda: {}
    t.free_slots = lambda symbol=None: 5
    t._open_count = lambda: 0
    t._total_cap = lambda: 5
    return t


def _run(t):
    ctx = StrategyContext(
        symbol="EURUSD", timeframe="M15", candles=[{"close": 1.1}] * 50,
        tick=None, account={}, positions=[], orders=[], ai={}, params={},
        now="2026-01-01T00:00:00Z",
    )
    asyncio.run(t._run_enabled_strategies(ctx, execute=True))
    return t


def test_an_agreeing_book_still_trades_all_of_it():
    t = _run(_trader({"a": ("buy", 0.7), "b": ("buy", 0.6)}))
    assert [name for name, _ in t.dispatched] == ["a", "b"]


def test_one_weak_dissenter_no_longer_vetoes_the_book():
    t = _run(_trader({
        "a": ("buy", 0.8), "b": ("buy", 0.8), "c": ("buy", 0.7),
        "d": ("sell", 0.3),
    }))
    assert sorted(name for name, _ in t.dispatched) == ["a", "b", "c"]
    assert all(action == "buy" for _, action in t.dispatched)


def test_a_close_split_is_still_no_entry():
    t = _run(_trader({"a": ("buy", 0.7), "b": ("sell", 0.7)}))
    assert t.dispatched == []
    assert any(code == "disagree" for code, _ in t.journal_lines)


def test_recent_form_is_part_of_what_an_opinion_weighs():
    # Same confidence both ways, but the seller has been losing and is
    # already being sized down by the discipline table.
    t = _run(_trader(
        {"winner": ("buy", 0.8), "loser": ("sell", 0.8)},
        form={"winner": 1.0, "loser": 0.25},
    ))
    assert [name for name, _ in t.dispatched] == ["winner"]


def test_the_journal_says_which_case_won_and_why():
    t = _run(_trader({
        "a": ("buy", 0.9), "b": ("buy", 0.9), "c": ("sell", 0.3),
    }))
    said = " ".join(text for code, text in t.journal_lines if code == "disagree")
    assert "buy" in said and "c" in said
