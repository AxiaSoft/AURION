"""The robot on its own, with no strategy underneath it.

Asked for: "the robot can trade without a strategy — put it in the
backtest too, so we can see how the robot trades independently of the
strategies", and then: "when every strategy is off, the robot should
enter on its own."

Everywhere else in this product the AI is a filter and never a source of
signals: a strategy decides, and the model is allowed to veto. That rule
is deliberate and it stays. This is the one place the model is asked the
other question — *if nobody else had an opinion, what would you have
done?* — and it is asked only when nobody else does have one.

It is still not in BUILTIN_NAMES and it still cannot be added to the
book beside a strategy. There are exactly two ways in, and they build
the same class from the same parameters: a backtest asking for
``{"kind": "robot"}``, and a live desk whose book has nothing enabled
(Trader._solo_robot_slot, gated on the ``solo_robot`` setting). That
symmetry is the point — what the trader measured in the replay is what
trades.

How it decides
--------------
One input, on purpose: ``ctx.ai``, which is the same read the live desk
shows on the intelligence page. A direction, a confidence, and the
market state the confidence was scaled by. It enters when the model is
trained, says bull or bear, and clears the confidence floor; it sizes
the stop from the ATR with the same structure-aware helper the built-ins
use, so the money arithmetic is comparable with theirs; and it leaves
the trade to that stop and target unless the model turns around, which
closes it.

What it does NOT do
-------------------
It does not peek. ``learns = True`` tells the backtester to train the
brain forward through the run — on the bars already replayed and never
on the bars ahead — and to do it in a throwaway model directory, so a
replay can neither read the desk's live model's future nor overwrite it.

A run where the model never became ready is a legitimate answer and it
says so rather than quietly reporting zero trades: every refusal is
counted through ``decline()``, which is what the result's refusal report
is built from.
"""
from __future__ import annotations

from typing import Any

from ..ai.features import candles_to_frame
from .base import BaseStrategy, StrategyContext, StrategySignal
from .builtin._confluence import (
    atr_value,
    efficiency,
    htf_bias,
    not_exhausted,
    risk_levels,
    rsi_value,
    swing_levels,
    volatility_ok,
)


class RobotSolo(BaseStrategy):
    """The AI's own read, traded directly. Backtest only."""

    name = "robot"
    version = "1.0.0"
    language = "en"

    evidence = {
        "state": "unmeasured",
        "basis": "the robot's own read of the market; what it is worth depends "
                 "entirely on what the model has learned on this symbol",
    }

    #: Tell the backtester to train the brain as the replay moves, in a
    #: throwaway model directory. Without it a replay would be scored by
    #: whatever the desk's live model happens to know today, which is a
    #: different question and is not reproducible.
    learns = True

    #: Enough bars before the first decision for the model to have been
    #: trained at all: min_bars_to_train is 160 and the feature frame
    #: drops its own indicator warmup on top of that.
    warmup_bars = 400

    #: The AI reads the last bar of what it is handed and every feature
    #: is causal, so a window keeps a long replay linear.
    history_window = 1500

    params: dict[str, Any] = {
        # The quality floor. The default is the factory value of the
        # live setting this mirrors -- runtime.min_ai_confidence, "the
        # minimum confidence for a robot entry" on the Robot page -- and
        # a backtest started from the desk overrides it with whatever
        # the trader has that setting on, so the replay answers for the
        # robot they are actually running rather than for a default.
        "min_confidence": 0.35,
        "volume": 0.10,
        "sl_atr": 1.6,
        "tp_atr": 2.4,
        "min_rr": 1.6,
        # Close on a reversal rather than sit through it. The model is
        # the only thing in the trade; when it changes its mind there is
        # nothing else holding the position open.
        "flip_on_reverse": True,
        # --- the confirmations ------------------------------------
        #
        # The robot used to trade on two numbers - the model's
        # direction and its confidence - and ignore everything else the
        # same read already contains: the vote agreement behind that
        # direction, the market regime, the trend one timeframe up, and
        # whether the market is moving at all. Every built-in strategy
        # in this product has to pass those checks before it may enter;
        # the robot, which is the one deciding when no strategy is on,
        # was held to a lower standard than the strategies it replaces.
        #
        # Each of these can be switched off, and each refusal is
        # counted, so a backtest says which filter cost which trade
        # instead of reporting a smaller number of trades with no
        # explanation.
        "require_htf": True,          # the slower chart may not be against us
        "htf_factor": 4,
        # How decided the slower chart has to be before it may veto.
        # A nearly flat EMA spread is not a trend to be "against": at
        # 0.1 strength the higher timeframe has no opinion worth
        # overruling the entry chart with, and treating it as one
        # silences the robot in exactly the quiet conditions where its
        # own read is all there is.
        "htf_min_strength": 0.25,
        "min_agreement": 0.5,         # of the reads behind the direction
        # The bet has to pay. The model's probability for this side is
        # now the probability that the target is reached before the
        # stop (ai/engine.py labels the bars with the trade's own
        # barriers), so a trade can be refused for the only reason that
        # ever really matters: at this win rate and this reward-to-risk
        # it loses money. 0.0 means "break even is enough"; the default
        # asks for a little more than nothing.
        "min_expectancy_r": 0.05,
        "avoid_chop": True,           # a ranging regime needs more confidence
        "chop_extra": 0.1,
        "min_atr_pct": 0.0003,        # a market that is not moving
        "max_atr_pct": 0.05,          # ...and one that has come apart
        "rsi_exhaustion": 82.0,       # do not buy the top of a vertical move
        "trend_tp_boost": 1.25,       # let a target run when the trend agrees
        "stop_buffer_atr": 0.15,
        "stop_floor": 0.6,
        "stop_ceiling": 1.8,
    }

    def on_candle(self, ctx: StrategyContext) -> StrategySignal | None:
        ai = ctx.ai or {}
        if not ai:
            return self.decline("the robot has no read of this bar")
        if not ai.get("ready"):
            return self.decline("the robot has not learned this market yet")

        direction = str(ai.get("direction") or "neutral")
        confidence = float(ai.get("confidence") or 0.0)
        side = "buy" if direction == "bull" else "sell" if direction == "bear" else ""
        pos = ctx.position()

        if bool(self.params.get("flip_on_reverse", True)) and pos and side:
            holding = str(pos.get("type") or "")
            if (holding == "buy" and side == "sell") or (holding == "sell" and side == "buy"):
                return StrategySignal(
                    "close", ctx.symbol,
                    reason="the robot turned around", comment="AURION robot",
                )

        if not side:
            return self.decline("the robot sees no direction")

        frame = candles_to_frame(ctx.candles)
        if len(frame) < 60:
            return self.decline("not enough history")
        price = float(frame["close"].iloc[-1])
        atr_now = atr_value(frame)
        if price <= 0 or atr_now <= 0:
            return self.decline("no usable price or volatility on this bar")

        # --- how much of the read is actually behind this direction ----
        #
        # ai["confidence_why"]["agreement"] is the share of the reads
        # the engine already collected - the candle pattern, the EMA
        # spread, MACD, DI, RSI and any strategy votes - that point the
        # same way as the model. The model being 60% sure while four of
        # six reads disagree is not a 60% setup, and the number was
        # sitting there unused.
        why = ai.get("confidence_why") if isinstance(ai.get("confidence_why"), dict) else {}
        agreement = float(why.get("agreement") or 0.0)
        min_agree = float(self.params.get("min_agreement") or 0.0)
        if why and agreement and agreement < min_agree:
            return self.decline("the reads behind the direction disagree",
                                f"{agreement:.0%} agree, needs {min_agree:.0%}")

        # --- is this bet worth taking at all --------------------------
        want_ev = float(self.params.get("min_expectancy_r") or 0.0)
        ev = ai.get("expectancy_r")
        if ev is not None and want_ev > 0:
            try:
                ev = float(ev)
            except (TypeError, ValueError):
                ev = None
            if ev is not None and ev < want_ev:
                return self.decline(
                    "the odds do not pay at this reward-to-risk",
                    f"{ev:+.2f}R expected, needs {want_ev:+.2f}R "
                    f"(win rate must beat {float(ai.get('breakeven_p') or 0):.0%})")

        # The floor, raised when the market is ranging. A model trained
        # on a trending stretch is at its least reliable in chop, and
        # chop is where its small edge is eaten by the spread.
        floor = float(self.params.get("min_confidence") or 0.0)
        regime = ai.get("regime_obj") if isinstance(ai.get("regime_obj"), dict) else ai.get("regime")
        regime_name = str((regime or {}).get("name") if isinstance(regime, dict) else (regime or "")).lower()
        choppy = bool(self.params.get("avoid_chop", True)) and (
            "chop" in regime_name or "range" in regime_name
        )
        if choppy:
            floor += float(self.params.get("chop_extra") or 0.0)
        if confidence < floor:
            return self.decline(
                "below the robot's confidence floor" + (" for a ranging market" if choppy else ""),
                f"{confidence:.2f} < {floor:.2f}")

        # --- is this market worth trading right now --------------------
        if not volatility_ok(
            frame,
            float(self.params.get("min_atr_pct") or 0.0),
            float(self.params.get("max_atr_pct") or 1.0),
        ):
            return self.decline("the market is too quiet or too wild to trade")

        # --- the slower chart ------------------------------------------
        bias, strength = htf_bias(frame, int(self.params.get("htf_factor") or 4))
        want = "bull" if side == "buy" else "bear"
        if (bool(self.params.get("require_htf", True))
                and bias not in {"neutral", want}
                and strength >= float(self.params.get("htf_min_strength") or 0.0)):
            return self.decline("the slower chart is against this direction",
                                f"higher timeframe {bias} at {strength:.2f}")

        # --- not at the end of a vertical move -------------------------
        #
        # With one exception, and it matters: in a trend that the slower
        # chart confirms, a high RSI is strength, not exhaustion.
        # Refusing every reading above the limit would make the robot
        # sit out precisely the runs it is supposed to be in, and sell
        # them short on the way up. The check is for the move that has
        # gone vertical with nothing behind it.
        limit = float(self.params.get("rsi_exhaustion") or 0.0)
        trend_backed = bias == want and strength >= 0.4
        if limit > 0 and not trend_backed and not not_exhausted(
            side, rsi_value(frame), limit, 100.0 - limit,
        ):
            return self.decline("the move is exhausted here")

        self.accepted()
        # Let the target run when the trend is behind it, and keep it
        # short when nothing is. Efficiency is how much of the last ten
        # bars' travel went one way: a market grinding sideways gives
        # back a stretched target, a market in a run does not.
        boost = 1.0
        if bias == want and strength >= 0.4 and efficiency(frame) >= 0.35:
            boost = float(self.params.get("trend_tp_boost") or 1.0)
        sl, tp = risk_levels(
            side,
            price,
            atr_now,
            float(self.params["sl_atr"]),
            float(self.params["tp_atr"]) * boost,
            # The reward-to-risk floor is stretched by the same factor.
            # Stretching only the ATR target would often change
            # nothing: risk_levels takes whichever of the two is
            # larger, and on a structure-placed stop that is usually
            # the RR floor.
            float(self.params.get("min_rr") or 1.3) * boost,
            swing_levels(frame, 20),
            buffer_atr=float(self.params.get("stop_buffer_atr", 0.15) or 0.0),
            floor=float(self.params.get("stop_floor", 0.6) or 0.6),
            ceiling=float(self.params.get("stop_ceiling", 1.8) or 1.8),
        )
        return StrategySignal(
            side,
            ctx.symbol,
            volume=float(self.params["volume"]),
            sl=sl,
            tp=tp,
            price=price,
            confidence=confidence,
            reason=(f"the robot's own read: {direction} at {confidence:.2f}"
                    + (f", {agreement:.0%} of its reads agree" if agreement else "")
                    + (f", {bias} on the slower chart" if bias == want else "")),
            comment="AURION robot",
            extra={
                "atr": atr_now,
                "entry": price,
                "setup": "robot",
                "agreement": round(agreement, 3),
                "htf": bias,
                "htf_strength": round(strength, 3),
                "regime": regime_name,
                "tp_boost": boost,
                "expectancy_r": ai.get("expectancy_r"),
            },
        )
