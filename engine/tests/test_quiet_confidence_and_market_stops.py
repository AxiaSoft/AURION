"""Two faults a custom strategy runs into, in a replay and in the money rule.

Reported: *"my custom strategy used to backtest and now it returns
nothing"*, and *"in automatic money management the stops must be
placed so they are not touched straight away and turned into a loss."*

1. **A strategy that publishes no confidence scored zero.**
   ``StrategySignal.confidence`` defaults to 0.0, and most hand-written
   strategies - and the shipped template - never set it. Once the
   robot's settings reached the replay, the default quality floor of
   0.55 compared itself against that 0.0 and refused every entry, so
   a backtest that used to produce trades produced a flat line. The
   live engine has always read a missing confidence as "no opinion"
   (``signal_quality`` counts it only ``if signal_conf``), and the
   replay now agrees.

2. **An invented stop was placed by the money cap, not by the market.**
   A ticket arriving without a stop got one at the distance the cap
   buys at the lot already chosen - a few ticks on any decent lot.
   The market sets the distance now; the lot is what gets cut.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from aurion.backtest.robot import RobotRules  # noqa: E402
from aurion.runtime.risk import (  # noqa: E402
    SymbolSpec,
    protective_distance,
    protective_price,
)


def _rules(**kw):
    return RobotRules(min_quality=0.55, conviction={"preset": "balanced"},
                      smart_filters=False, **kw)


def test_a_strategy_that_names_no_confidence_is_not_refused_for_quality() -> None:
    """0.0 is the dataclass default, not a measurement of worthlessness."""
    rules = _rules()
    ok, code, _ = rules.allow({"action": "buy", "price": 100.0, "confidence": 0.0},
                              "buy", bar_index=10)
    assert ok, f"refused as {code} - a silent strategy must not score zero"
    assert "low_quality" not in rules.refusals

    rules = _rules()
    ok, code, _ = rules.allow({"action": "buy", "price": 100.0}, "buy", bar_index=10)
    assert ok, code


def test_a_confidence_that_is_really_low_is_still_refused() -> None:
    """The floor has not been switched off - only the default has."""
    rules = _rules()
    ok, code, _ = rules.allow({"action": "buy", "price": 100.0, "confidence": 0.2},
                              "buy", bar_index=10)
    assert not ok and code == "low_quality", code
    assert rules.refusals["low_quality"] == 1


def test_the_stop_distance_is_the_widest_of_the_three_floors() -> None:
    # The market's own movement.
    assert protective_distance(2.0, 0.1, 0.05) == 3.0           # 1.5 x ATR
    # The cost of getting out again, when the market is quiet.
    assert protective_distance(0.0, 0.5, 0.1) == 2.0            # 4 x spread
    # The broker's declared minimum, when both of those are tiny.
    assert protective_distance(0.001, 0.0, 5.0) == 5.0
    # Nothing measurable means no opinion, not a default.
    assert protective_distance(0, 0, 0) == 0.0


def test_an_invented_stop_sits_below_a_buy_and_above_a_sell() -> None:
    spec = SymbolSpec(symbol="XAUUSD", digits=2, tick_size=0.01, tick_value=1.0)
    assert protective_price("buy", 2000.0, 3.0, spec) == 1997.0
    assert protective_price("sell", 2000.0, 3.0, spec) == 2003.0
    assert protective_price("buy", 0.0, 3.0, spec) == 0.0
    assert protective_price("buy", 2000.0, 0.0, spec) == 0.0


def test_a_market_stop_is_wider_than_the_spread_can_reach() -> None:
    """The whole point: the stop must not be reachable by the spread alone.

    An account small enough that the cap only buys a few ticks used to
    get exactly those few ticks. Whatever the cap says, the distance
    now starts at several spreads.
    """
    spread = 0.30
    distance = protective_distance(0.0, spread, 0.0)
    assert distance > spread * 2, distance


def test_the_trader_places_a_market_stop_when_the_signal_has_none() -> None:
    """End to end through Trader._market_stop, with a fake bridge."""
    import asyncio
    from types import SimpleNamespace

    from aurion.runtime.trader import Trader

    trader = Trader.__new__(Trader)
    trader.active_timeframe = "M15"
    spec = SymbolSpec(symbol="XAUUSD", digits=2, tick_size=0.01, tick_value=1.0)
    trader.symbol_spec = lambda symbol: spec
    trader.tick_of = lambda symbol: {"bid": 1999.70, "ask": 2000.00}

    bars = []
    price = 2000.0
    for _ in range(40):
        bars.append(SimpleNamespace(to_dict=lambda p=price: {
            "open": p, "high": p + 2.0, "low": p - 2.0, "close": p,
        }))
    trader.bridge = SimpleNamespace(candles_of=lambda s, tf: bars)
    trader.store = SimpleNamespace(candles=lambda *a, **k: [])

    sl = trader._market_stop("XAUUSD", "buy", 2000.0)
    assert sl > 0, "a measurable market must produce a stop"
    # Four points of true range, so 1.5 ATR is six - far outside the
    # 0.30 spread, which is the fault being fixed.
    assert 2000.0 - sl >= 5.0, sl
    assert asyncio.iscoroutinefunction(Trader._apply_money_rules)
