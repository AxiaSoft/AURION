"""The two rules that could silence a perfectly good strategy.

Reported: *"I just added several custom strategies and it takes no
trades - look into what happened."*

Two faults, both of which look identical from the outside (the robot
reads the market, says it fired, and nothing is ever sent) and both of
which hit a user's own strategy hardest:

1. **The confirmation rule could never be satisfied.** "Wait for N
   closed bars carrying this same setup" counted bars on which the
   re-entry FINGERPRINT matched - and the fingerprint carries the
   entry price to five decimals. A strategy prices its entry off the
   bar it is reading, so the price moved every bar, so the streak
   restarted at one every bar. Any confirm_bars above 1 - which is
   exactly what the "careful" preset is - refused every entry for
   ever, saying "this setup has held for 1 closed bar(s) and you asked
   for 2".

2. **The AI floor could be set above what the AI can report.** Its
   confidence is shrunk towards "no information" by the edge measured
   out of sample, so it has a ceiling of about 0.53 before any edge
   exists. A floor of 0.55 above it is not a strict filter, it is an
   off switch: every entry refused, with a sentence that reads like
   the market's fault.
"""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from aurion.backtest.robot import RobotRules  # noqa: E402
from aurion.runtime import reentry  # noqa: E402
from aurion.runtime.trader import Trader  # noqa: E402


# ── 1. the setup's shape, not its price ───────────────────────────────

def test_the_shape_of_a_setup_survives_the_price_moving() -> None:
    a = {"symbol": "EURUSD", "side": "buy", "strategy": "mine", "price": 1.10000}
    b = {**a, "price": 1.10240}
    assert reentry.setup_shape(a) == reentry.setup_shape(b)
    # ...and the fingerprint still tells them apart, because the
    # re-entry guard asks a different question.
    assert reentry.setup_fingerprint(a) != reentry.setup_fingerprint(b)


def test_a_different_side_or_strategy_is_a_different_setup() -> None:
    a = {"symbol": "EURUSD", "side": "buy", "strategy": "mine"}
    assert reentry.setup_shape(a) != reentry.setup_shape({**a, "side": "sell"})
    assert reentry.setup_shape(a) != reentry.setup_shape({**a, "strategy": "other"})
    assert reentry.setup_shape(a) != reentry.setup_shape({**a, "symbol": "XAUUSD"})


def _trader() -> Trader:
    t = Trader.__new__(Trader)
    t._setup_streak = {}
    t._last_bar_time = {}
    t.active_timeframe = "M15"
    t._reentry_key = lambda symbol: str(symbol)
    return t


def test_the_live_streak_counts_bars_rather_than_restarting_on_every_price() -> None:
    t = _trader()
    for i, price in enumerate((1.1000, 1.1012, 1.1031)):
        t._last_bar_time[("EURUSD", "M15")] = f"2026-01-01T0{i}:00:00"
        seen = t._setup_bars("EURUSD", "buy", {"strategy": "mine", "price": price})
    assert seen == 3, "confirm_bars above 1 could never be reached"


def test_two_calls_on_one_candle_are_not_two_bars_of_agreement() -> None:
    t = _trader()
    t._last_bar_time[("EURUSD", "M15")] = "2026-01-01T00:00:00"
    t._setup_bars("EURUSD", "buy", {"strategy": "mine", "price": 1.1})
    assert t._setup_bars("EURUSD", "buy", {"strategy": "mine", "price": 1.1005}) == 1


def test_the_replay_confirms_the_same_way_the_live_engine_does() -> None:
    rules = RobotRules(conviction={"confirm_bars": 2}, smart_filters=False)
    first = rules.allow({"symbol": "EURUSD", "strategy": "mine", "price": 1.1000},
                        "buy", bar_index=0, strategy="mine")
    second = rules.allow({"symbol": "EURUSD", "strategy": "mine", "price": 1.1021},
                         "buy", bar_index=1, strategy="mine")
    assert first[0] is False and first[1] == "not_confirmed"
    assert second[0] is True, "a replay could never confirm a moving entry either"


# ── 2. an AI floor nothing can clear ──────────────────────────────────

def _ai_trader(want: float, ceiling: float) -> Trader:
    t = Trader.__new__(Trader)
    t.min_ai_confidence = want
    t.ai = SimpleNamespace(last={"ceiling": ceiling})
    return t


def test_an_impossible_floor_is_held_at_what_the_model_can_report() -> None:
    assert _ai_trader(0.55, 0.53)._ai_floor_now() == 0.53


def test_a_reachable_floor_is_left_exactly_as_the_trader_set_it() -> None:
    assert _ai_trader(0.40, 0.53)._ai_floor_now() == 0.40
    assert _ai_trader(0.55, 0.0)._ai_floor_now() == 0.55


def test_the_held_filter_still_filters() -> None:
    """Held is not off: a reading under the ceiling is still refused."""
    t = _ai_trader(0.90, 0.53)
    assert 0.0 < t._ai_floor_now() <= 0.53
