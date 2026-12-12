"""An empty run has to say which kind of empty it is.

Reported: *"with my custom strategy I get no signal, no trade, and
even the backtest shows nothing - I am testing with several
strategies, tested ones and custom ones."*

Two faults behind that sentence:

1. **A result of "0 trades" is not an answer.** It covers three
   completely different situations - the strategy never fired, the
   strategy fired and the robot's settings refused every entry, or it
   fired into a full book - and they have three different fixes. The
   replay now counts all three and carries the strategy's own
   ``decline()`` reasons with the result.

2. **Arming a strategy disarmed the others.** ``toggle_strategy`` was
   a radio, while the desk draws an independent switch per strategy.
   Someone testing several strategies at once was running exactly one
   of them - whichever was clicked last.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from aurion.backtest.engine import Backtester  # noqa: E402
from aurion.strategy.base import BaseStrategy, StrategySignal  # noqa: E402


def _bars(n: int = 600) -> list[dict]:
    """A plain rising-then-falling series. Deterministic, no randomness."""
    out = []
    price = 2000.0
    for i in range(n):
        price += 1.0 if (i // 40) % 2 == 0 else -1.0
        out.append({
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(1700000000 + i * 900)),
            "open": price, "high": price + 1.0, "low": price - 1.0,
            "close": price, "volume": 100,
        })
    return out


class _Silent(BaseStrategy):
    """Never fires, and says why - the shape a user's strategy has."""

    name = "silent"

    def on_candle(self, ctx):
        return self.decline("the trend has not turned")


class _Chatty(BaseStrategy):
    """Fires on every bar it sees."""

    name = "chatty"

    def on_candle(self, ctx):
        bar = (ctx.candles or [])[-1]
        price = float(bar["close"])
        return StrategySignal(
            symbol=ctx.symbol, action="buy", confidence=0.7, reason="always",
            sl=price * 0.99, tp=price * 1.02,
        )


def _run(strategy):
    return Backtester().run(strategy, _bars(), "XAUUSD", "M15", point_value=1.0)


def test_a_run_reports_how_many_signals_the_strategy_gave() -> None:
    res = _run(_Chatty())
    sig = res.get("signals")
    assert isinstance(sig, dict), "the result must carry a signals block"
    assert sig["seen"] > 0, sig
    assert sig["opened"] > 0, sig
    assert sig["opened"] <= sig["seen"]
    assert sig["bars"] > 0


def test_a_silent_strategy_is_reported_as_silent_not_as_zero_trades() -> None:
    res = _run(_Silent())
    sig = res["signals"]
    assert sig["seen"] == 0, sig
    assert sig["opened"] == 0, sig
    # And it says WHY it stayed out, in the strategy's own words.
    reasons = {row["reason"] for row in sig["declines"]}
    assert "the trend has not turned" in reasons, sig["declines"]
    assert all(int(row["count"]) > 0 for row in sig["declines"])


def test_the_robots_settings_are_blamed_for_refusals_not_the_strategy() -> None:
    """A strategy that fires every bar, with the robot refusing most of it.

    The two numbers must disagree: ``seen`` is the strategy's work and
    ``opened`` is what survived the gates, so a trader can tell which
    half of the system to go and change.
    """
    res = Backtester().run(
        _Chatty(), _bars(), "XAUUSD", "M15", point_value=1.0,
        robot={"enabled": True, "min_signal_quality": 0.95,
               "conviction": {"preset": "careful"}, "smart_filters": True},
    )
    sig = res["signals"]
    assert sig["seen"] > sig["opened"], sig
    refusals = (res.get("robot") or {}).get("refusals") or {}
    assert sum(int(v) for v in refusals.values()) > 0, res.get("robot")


def test_arming_one_strategy_leaves_the_others_armed() -> None:
    """The radio is gone: several strategies can be under test at once."""
    import asyncio

    from aurion.runtime.trader import Trader
    from aurion.strategy.loader import StrategyLoader

    trader = Trader.__new__(Trader)
    trader.book = {}
    trader.strategy_meta = {}
    trader.loader = StrategyLoader()
    trader._persist_runtime = lambda: None
    trader._sync_book_meta = lambda: None

    class _Bus:
        async def publish(self, kind, payload=None):
            return None

    trader.bus = _Bus()

    async def run() -> None:
        for name in ("ema_rsi", "price_action", "atr_breakout"):
            res = await trader.toggle_strategy(name, True)
            assert res.get("ok"), res
        armed = sorted(k for k, v in trader.book.items() if v.get("enabled"))
        assert armed == ["atr_breakout", "ema_rsi", "price_action"], armed

    asyncio.run(run())
