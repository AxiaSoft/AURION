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


# ------------------------------------------- what the model is trained on --
#
# Reported as "every trade loses, with every strategy". The largest
# single reason was that the model was trained on a question nobody
# traded: does price move +-0.9 ATR within six bars, free of cost. The
# robot then risked 1.6 ATR for 2.4 ATR with no time limit. A model can
# be perfectly accurate on the first and lose money on the second.

from aurion.ai import engine as ai_engine  # noqa: E402


def _frame(path):
    """A frame with a known ATR and a path of closes after bar 0."""
    rows = []
    for i, px in enumerate(path):
        rows.append({"time": f"2026-01-01T{i:02d}:00:00Z", "open": px,
                     "high": px, "low": px, "close": px, "volume": 1})
    frame = pd.DataFrame(rows)
    # One per cent of price, so the barriers are easy to read: the
    # target sits at +2.6% (2.4 plus 0.2 of cost) and the stop at -1.6%.
    frame["atr_pct"] = 0.01
    return frame


def test_the_label_measures_the_trade_s_own_barriers():
    flat = [100.0] * 40
    # Up 3% with nothing against it: a long would have paid.
    win = _frame([100.0] + [103.0] * 39)
    y, _ = ai_engine._labels_from_frame(win)
    assert y[0] == 1
    # Down 3%: a short would have paid.
    short = _frame([100.0] + [97.0] * 39)
    y, _ = ai_engine._labels_from_frame(short)
    assert y[0] == -1
    # Nothing happens: not a setup, and not a direction either.
    y, _ = ai_engine._labels_from_frame(_frame(flat))
    assert y[0] == 0


def test_the_cost_of_getting_in_is_charged_to_the_winner():
    # +2.5% clears the old 2.4 ATR target but not the 2.6 ATR one that
    # includes the spread. A move that only pays on paper is not a win.
    nearly = _frame([100.0] + [102.5] * 39)
    y, _ = ai_engine._labels_from_frame(nearly)
    assert y[0] == 0


def test_the_stop_is_what_loses_the_label_not_a_small_dip():
    # Down 1.7% (past the stop) and then up 5%: the trade was already
    # out. Labelling that as a win is how a backtest lies to itself.
    trap = _frame([100.0, 98.3] + [105.0] * 38)
    y, _ = ai_engine._labels_from_frame(trap)
    assert y[0] == 0


def test_the_horizon_is_long_enough_for_the_trade_to_finish():
    # Six bars could not resolve a 2.4 ATR target on any timeframe.
    assert ai_engine.HORIZON >= 20
    # And the trainer purges exactly that overlap from the holdout.
    assert ai_engine.PROFIT_ATR > ai_engine.LOSS_ATR > 0
    assert ai_engine.COST_ATR > 0


# ------------------------------------------------ the bet, not the opinion --

def test_the_robot_refuses_a_bet_that_does_not_pay():
    # 30% of reaching the target before the stop, at 1.5:1, is
    # -0.25R a trade. Confident, bullish, and a loser.
    ai = {**READY, "expectancy_r": -0.25, "breakeven_p": 0.4}
    assert RobotSolo().on_candle(_ctx(ai)) is None


def test_a_positive_expectancy_is_traded():
    ai = {**READY, "expectancy_r": 0.4, "breakeven_p": 0.4}
    out = RobotSolo().on_candle(_ctx(ai))
    assert out is not None and out.action == "buy"
    assert out.extra.get("expectancy_r") == 0.4


def test_an_older_read_without_expectancy_is_not_blocked():
    # The field arrives with this version; a state that predates it
    # must not silence the robot.
    ai = {k: v for k, v in READY.items()}
    assert RobotSolo().on_candle(_ctx(ai)) is not None
