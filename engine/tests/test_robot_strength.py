"""The robot must use everything it already knows before it trades.

Three faults are pinned here, all of them of the same kind: work the
engine had already done and then threw away.

  1. One model served every chart. Gold trained it, EURUSD read it.
  2. The robot entered on the model's direction and confidence alone,
     ignoring the agreement behind that direction, the regime, the
     slower chart and whether the market was moving at all - checks
     every built-in strategy has to pass.
  3. Two strategies disagreeing meant nobody traded, however lopsided
     the disagreement was.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import pandas as pd

from aurion.ai.engine import AIEngine
from aurion.strategy.base import StrategyContext
from aurion.strategy.robot import RobotSolo


# ------------------------------------------------------- one model per market --

def test_each_market_gets_its_own_model():
    brain = AIEngine()
    gold = brain.model_for("XAUUSD", "M15")
    euro = brain.model_for("EURUSD", "M5")
    assert gold is not euro
    assert gold.path != euro.path
    # And the same market always comes back to the same model.
    assert brain.model_for("XAUUSD", "M15") is gold


def test_the_timeframe_is_part_of_the_market():
    # The label looks six bars ahead; six bars of M1 and six of H1 are
    # not the same question.
    brain = AIEngine()
    assert brain.model_for("XAUUSD", "M1") is not brain.model_for("XAUUSD", "H1")


def test_a_pinned_model_is_never_routed_away():
    # The backtest hands its own throwaway model to the brain. If
    # routing overrode that, a replay would train the desk's real model
    # on the window it is replaying.
    brain = AIEngine()
    scratch = brain.model_for("XAUUSD", "M15")
    brain.models = scratch
    assert brain.model_for("EURUSD", "M5") is scratch


def test_the_pool_does_not_grow_without_limit():
    brain = AIEngine()
    for i in range(brain.MAX_MODELS + 6):
        brain.model_for(f"SYM{i}", "M15")
    assert len(brain._pool) <= brain.MAX_MODELS


# --------------------------------------------------- the robot's own entries --

def _bars(n=400, step=1.0, noise=0.0, pull=1.0):
    """A trend with pullbacks in it, like a market rather than a ramp.

    A monotonic ramp is not a usable fixture here: RSI pins at 100 and
    the robot correctly refuses to buy the top of a vertical move.
    """
    rows = []
    price = 2000.0
    for i in range(n):
        wave = [0.0, 1.2, -2.6, 1.0, -2.2][i % 5] * abs(step or 1.0) * pull
        price += step + wave + (noise if i % 2 else -noise)
        rows.append({
            "time": f"2026-01-01T{i // 60:02d}:{i % 60:02d}:00Z",
            "open": price - 0.5, "high": price + 1.0,
            "low": price - 1.0, "close": price, "volume": 100,
        })
    return rows


def _ctx(ai, bars=None):
    return StrategyContext(
        symbol="XAUUSD", timeframe="M15", candles=bars or _bars(),
        tick=None, account={}, positions=[], orders=[],
        ai=ai, params={}, now="2026-01-01T00:00:00Z",
    )


READY = {
    "ready": True, "direction": "bull", "confidence": 0.8,
    "confidence_why": {"agreement": 0.9},
    "regime_obj": {"name": "trend"},
}


def test_it_still_trades_a_clean_setup():
    out = RobotSolo().on_candle(_ctx(READY))
    assert out is not None and out.action == "buy"
    assert out.sl < out.price < out.tp


def test_it_stands_aside_when_its_own_reads_disagree():
    ai = {**READY, "confidence_why": {"agreement": 0.2}}
    assert RobotSolo().on_candle(_ctx(ai)) is None


def test_a_ranging_market_has_to_clear_a_higher_bar():
    bot = RobotSolo()
    bot.params = {**bot.params, "min_confidence": 0.75}
    trending = {**READY, "confidence": 0.8}
    assert bot.on_candle(_ctx(trending)) is not None
    ranging = {**trending, "regime_obj": {"name": "chop"}}
    assert bot.on_candle(_ctx(ranging)) is None  # 0.8 < 0.75 + 0.1


def test_it_will_not_trade_against_the_slower_chart():
    # A long, clean downtrend, and a model that wants to buy it.
    down = _bars(step=-1.0)
    assert RobotSolo().on_candle(_ctx(READY, down)) is None


def test_a_dead_market_is_skipped():
    flat = [dict(b, high=b["close"], low=b["close"], open=b["close"]) for b in _bars(step=0.0)]
    assert RobotSolo().on_candle(_ctx(READY, flat)) is None


def test_every_refusal_is_counted_and_named():
    bot = RobotSolo()
    bot.on_candle(_ctx({**READY, "confidence_why": {"agreement": 0.2}}))
    bot.on_candle(_ctx(READY, _bars(step=-1.0)))
    assert sum(bot.refusals.values()) == 2
    assert len(bot.refusals) == 2  # two different reasons, each named


def test_the_target_is_let_out_when_the_trend_agrees():
    # A clean run: the slower chart agrees and most of the travel went
    # one way, which is the case the boost is for.
    clean = _bars(pull=0.8)
    bot = RobotSolo()
    with_boost = bot.on_candle(_ctx(READY, clean))
    bot.params = {**bot.params, "trend_tp_boost": 1.0}
    without = bot.on_candle(_ctx(READY, clean))
    assert with_boost.tp > without.tp
    # The stop is untouched by it: this lets a winner run, it does not
    # widen the risk.
    assert with_boost.sl == without.sl


def test_the_checks_can_each_be_switched_off():
    bot = RobotSolo()
    bot.params = {**bot.params, "require_htf": False}
    assert bot.on_candle(_ctx(READY, _bars(step=-1.0))) is not None
