from __future__ import annotations

from collections import deque
from typing import Any

import numpy as np

from ..config import ROOT, abspath, load
from ..util.clock import utc_iso
from ..util.log import get
from .features import FEATURE_COLUMNS, build_feature_frame, last_features, matrix, matrix_columns
from .models import LiveModels
from .patterns import detect, regime_from_features

log = get("ai")


#: How far ahead the label looks, in bars.
#:
#: It was 6. A trade that risks 1.6 ATR to make 2.4 ATR does not
#: resolve in six bars on any timeframe - see _labels_from_frame for
#: why that one number was costing more than everything else in this
#: file put together.
HORIZON = 24

#: The barriers the label is measured against, as multiples of ATR.
#: These are the robot's own stop and target (strategy/robot.py
#: params sl_atr and tp_atr), on purpose: the model is asked the
#: question the trade asks and no other.
LOSS_ATR = 1.6
PROFIT_ATR = 2.4

#: What getting in and out costs, as a share of ATR, charged to the
#: profit barrier only. A move that only pays on paper is a loss on
#: the account, and a model that has never been told that will keep
#: recommending them. Deliberately a modest default - roughly a fifth
#: of an average-timeframe ATR - because overstating it teaches the
#: model that nothing is tradeable.
COST_ATR = 0.2


def _labels_from_frame(
    frame,
    horizon: int = HORIZON,
    profit_atr: float = PROFIT_ATR,
    loss_atr: float = LOSS_ATR,
    cost_atr: float = COST_ATR,
) -> tuple[np.ndarray, slice]:
    """Label each bar by which of the TRADE's barriers is touched first.

    Reported as "every trade loses, with every strategy". The biggest
    single reason was here, and it is not a bug in the sense of a wrong
    line - every line was right about the wrong question.

    The label used to be: within the next 6 bars, does price touch
    +0.9 ATR or -0.9 ATR first, with no cost charged either way. The
    robot then traded that answer by risking 1.6 ATR to make 2.4 ATR,
    with no time limit. Those are different questions, and being right
    about the first tells you very little about the second:

      * symmetric vs asymmetric - a market that nudges 0.9 ATR up then
        falls 1.6 ATR is a WIN by the old label and a full stop-out on
        the account;
      * 6 bars vs however long the trade takes - most real setups had
        not resolved yet, so they were labelled by noise;
      * free vs paid - the spread and the commission were nowhere in
        it, so a barely-positive move trained the model as a winner
        and settled as a loss.

    A model can be perfectly accurate on that label and still lose on
    every ticket. That is the shape of the complaint.

    So the barriers are now the trade's own: the target above, the stop
    below, the cost charged to the target, and long enough to let the
    trade finish. Anything that resolves neither way inside the horizon
    is 0 - "not a setup" - which is also the honest answer and keeps
    the model from being taught that drift is an entry.
    """
    n = len(frame)
    if n <= horizon + 1:
        return np.zeros(0, dtype=int), slice(0, 0)
    close = frame["close"].to_numpy(dtype=float)
    high = frame["high"].to_numpy(dtype=float) if "high" in frame else close
    low = frame["low"].to_numpy(dtype=float) if "low" in frame else close
    atr_pct = frame["atr_pct"].to_numpy(dtype=float) if "atr_pct" in frame else np.full(n, 0.0004)
    atr_pct = np.nan_to_num(atr_pct, nan=0.0004, posinf=0.0004, neginf=0.0004)
    atr_pct = np.where(atr_pct <= 0, 0.0004, atr_pct)
    limit = n - horizon
    y = np.zeros(limit, dtype=int)
    for i in range(limit):
        entry = close[i]
        if entry <= 0:
            continue
        atr = entry * atr_pct[i]
        # The long case and the short case are labelled separately,
        # because the payoff is asymmetric: +1 means "a long would have
        # paid", -1 means "a short would have", 0 means neither did.
        up_tp = entry + atr * (profit_atr + cost_atr)
        up_sl = entry - atr * loss_atr
        dn_tp = entry - atr * (profit_atr + cost_atr)
        dn_sl = entry + atr * loss_atr
        # The two sides are walked independently. The long is settled
        # by ITS target and ITS stop; the short's levels say nothing
        # about it. (An earlier version shared one loop and let either
        # side's stop end both, which quietly labelled clean winners as
        # "no setup".)
        label = 0
        long_done = short_done = False
        for j in range(i + 1, i + horizon + 1):
            hi, lo = high[j], low[j]
            if not long_done:
                if lo <= up_sl:
                    long_done = True            # stopped out
                elif hi >= up_tp:
                    long_done = True
                    label = 1
                    break
            if not short_done:
                if hi >= dn_sl:
                    short_done = True
                elif lo <= dn_tp:
                    short_done = True
                    label = -1
                    break
            if long_done and short_done:
                break
        y[i] = label
    return y, slice(0, limit)


class AIEngine:
    #: How many per-market models are kept in memory at once. A desk
    #: with more charts than this still works - the least recently used
    #: model is dropped and re-read from disk when that chart speaks
    #: again - it just pays a file read for it.
    MAX_MODELS = 12

    def __init__(self) -> None:
        cfg = load()
        directory = abspath(cfg["ai"]["model_dir"])
        if not directory.is_absolute():
            directory = ROOT / directory
        self.directory = directory
        # One model per market, not one model for all of them.
        #
        # This was the quietest fault in the product. There was a single
        # live.joblib: every closed bar on every attached chart trained
        # it, and every read of it was answered by whatever had trained
        # last. Two charts open - gold on M15 and EURUSD on M5 - and the
        # robot was asking a model trained on EURUSD what gold was about
        # to do, with a confidence measured on EURUSD's holdout. Nothing
        # reported it, because each individual train and each individual
        # read was perfectly well formed; only the pairing was wrong.
        #
        # Markets do not share a scale, a volatility or a session, and
        # the features are not normalised across them, so this was not
        # "one model generalising" - it was one model being overwritten
        # several times a minute.
        self._pool: dict[str, LiveModels] = {}
        self._pinned = False
        self._models = LiveModels(directory)
        self.last: dict[str, Any] = self._idle()
        # Latest AI state per chart (symbol) so multi-chart desks can show each
        # symbol's direction independently, not just whoever inferred last.
        self.by_symbol: dict[str, dict[str, Any]] = {}
        self.bars_since_train = 0
        self.enabled = bool(cfg["ai"].get("enabled", True))
        self.activity: deque[dict[str, Any]] = deque(maxlen=80)

    # ``models`` stays a plain attribute from the outside: the backtest
    # assigns a throwaway LiveModels to it (Backtester._scratch_brain)
    # and that assignment has to keep working and has to stick - a
    # replay must never be routed back to the desk's real models.
    @property
    def models(self) -> LiveModels:
        return self._models

    @models.setter
    def models(self, value: LiveModels) -> None:
        self._models = value
        self._pinned = True
        self._pool.clear()

    @staticmethod
    def _market_key(symbol: str, timeframe: str) -> str:
        """One model per symbol and timeframe, as a safe file name.

        The timeframe is part of it on purpose: the label looks six bars
        ahead, and six bars of M1 and six bars of H1 are different
        questions about a different horizon.
        """
        raw = f"{str(symbol or '').strip().upper()}-{str(timeframe or '').strip().upper()}"
        safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in raw).strip("_-")
        return safe or "live"

    def model_for(self, symbol: str, timeframe: str) -> LiveModels:
        """The model that speaks for this market, loaded on first use."""
        if self._pinned:
            return self._models
        key = self._market_key(symbol, timeframe)
        found = self._pool.get(key)
        if found is None:
            found = LiveModels(
                self.directory / "markets",
                name=key,
                # Until this market has been trained once it answers with
                # the general model rather than refusing - see
                # LiveModels.load.
                warm_from=self.directory / "live.joblib",
            )
            self._pool[key] = found
        else:
            # Touch it, so MAX_MODELS drops the coldest chart and not
            # the one being traded.
            self._pool[key] = self._pool.pop(key)
        while len(self._pool) > self.MAX_MODELS:
            self._pool.pop(next(iter(self._pool)))
        self._models = found
        return found

    def _idle(self) -> dict[str, Any]:
        return {
            "ready": False,
            "status": "idle",
            "direction": "neutral",
            "confidence": 0.0,
            "regime": {"name": "unknown", "vol": "unknown"},
            "pattern": {"name": "", "bias": "neutral", "score": 0.0},
            "features": {},
            "reason": "AI is idle until real bars arrive",
            "samples": self.models.samples,
            "updated": self.models.updated,
            "symbol": "",
            "timeframe": "",
            "hint": "neutral",
            "display_direction": "neutral",
            "need": int(load().get("ai", {}).get("min_bars_to_train") or 160),
            "activity": list(self.activity)[-12:] if getattr(self, "activity", None) else [],
            "outlook": {
                "direction": "neutral",
                "live": False,
                "ready": False,
                "strength": 0.0,
                "horizon": "",
                "symbol": "",
                "votes": {"bull": 0, "bear": 0, "total": 0},
                "text": "AI is idle until a live AurionBridge chart is attached",
            },
            "ts": utc_iso(),
        }

    def note(self, text: str, extra: dict[str, Any] | None = None) -> None:
        item = {"ts": utc_iso(), "text": text, **(extra or {})}
        if not hasattr(self, "activity") or self.activity is None:
            self.activity = deque(maxlen=80)
        self.activity.append(item)

    def _remember(self, symbol: str, timeframe: str, state: dict[str, Any]) -> None:
        """Snapshot latest state per chart — now includes full regime object and
        live features so the intelligence tab slider can show direction+regime
        per chart and features per selected chart."""
        symbol = str(symbol or "").strip()
        if not symbol:
            return
        regime = state.get("regime") or {}
        pattern = state.get("pattern") or {}
        outlook = state.get("outlook") or {}
        feats = state.get("features") or {}
        # keep features compact but meaningful: top 18 keys rounded
        compact_feats: dict[str, float] = {}
        try:
            for k, v in list(feats.items())[:24]:
                try:
                    compact_feats[str(k)] = float(v) if isinstance(v, (int, float)) else 0.0
                except Exception:
                    continue
        except Exception:
            compact_feats = {}
        # regime full object for slider merge
        regime_obj = regime if isinstance(regime, dict) else {"name": str(regime or "")}
        pattern_obj = pattern if isinstance(pattern, dict) else {"name": str(pattern or "")}
        self.by_symbol[symbol] = {
            "symbol": symbol,
            "timeframe": str(timeframe or state.get("timeframe") or ""),
            "ready": bool(state.get("ready")),
            "status": str(state.get("status") or ""),
            "direction": str(state.get("direction") or "neutral"),
            "hint": str(state.get("hint") or "neutral"),
            "display_direction": str(state.get("display_direction") or "neutral"),
            "confidence": float(state.get("confidence") or 0.0),
            "reason": str(state.get("reason") or ""),
            # legacy string fields for old UI
            "regime": str(regime_obj.get("name") or "") if isinstance(regime_obj, dict) else "",
            "pattern": str(pattern_obj.get("name") or "") if isinstance(pattern_obj, dict) else "",
            # new full objects for v54 merged slider
            "regime_obj": regime_obj,
            "pattern_obj": pattern_obj,
            "features": compact_feats,
            "confidence_why": state.get("confidence_why") or {},
            "outlook_strength": float(outlook.get("strength") or 0.0) if isinstance(outlook, dict) else 0.0,
            "outlook_text": str(outlook.get("text") or "") if isinstance(outlook, dict) else "",
            # The desk rebuilds the outlook sentence in the reader's own
            # language, so it needs the counts the sentence is made of,
            # not only the finished English line.
            "outlook_votes": dict(outlook.get("votes") or {}) if isinstance(outlook, dict) else {},
            "need": int(state.get("need") or 0),
            "samples": int(state.get("samples") or 0),
            "ts": str(state.get("ts") or utc_iso()),
        }
        while len(self.by_symbol) > 24:
            self.by_symbol.pop(next(iter(self.by_symbol)))

    def train(self, rows: list[dict[str, Any]], symbol: str, timeframe: str) -> dict[str, Any]:
        cfg = load()
        self.model_for(symbol, timeframe)
        minimum = int(cfg["ai"].get("min_bars_to_train") or 160)
        frame = build_feature_frame(rows)
        feature_min = max(80, minimum - 50)
        if len(frame) < feature_min:
            prev = dict(self.last or self._idle())
            prev.update(
                {
                    "status": "waiting",
                    "reason": f"need {feature_min} feature-complete bars (from {minimum} candles), have {len(frame)}",
                    "symbol": symbol,
                    "timeframe": timeframe,
                    "samples": len(frame),
                    "need": minimum,
                    "activity": list(self.activity)[-12:],
                }
            )
            self.last = prev
            self._remember(symbol, timeframe, prev)
            self.note(f"learning {symbol} {timeframe}: {len(frame)}/{feature_min} feature bars")
            return {"ok": False, "error": self.last["reason"], "state": self.last}
        y_full = np.zeros(len(frame), dtype=int)
        y, sl = _labels_from_frame(frame)
        y_full[sl] = y
        X = matrix(frame.iloc[sl])
        y = y_full[sl]
        # Drop the leftover tail already sliced; also drop pure-noise if any NaN.
        mask = np.isfinite(X).all(axis=1)
        X, y = X[mask], y[mask]
        # Pass the column names so the model addresses features by name,
        # and the label horizon so it can purge the overlap at the split.
        result = self.models.fit(X, y, columns=matrix_columns(frame.iloc[sl]), purge=HORIZON)
        self.bars_since_train = 0
        if result.get("ok"):
            log.info("retrained on %s %s bars=%s", symbol, timeframe, self.models.samples)
            self.note(f"trained {symbol} {timeframe} samples={self.models.samples}")
        return {**result, "state": self.infer(rows, symbol, timeframe)}

    # detect() reads the last three bars and, for its structure check, the
    # last eight closes. It was being handed the entire history every
    # call, which turned a three-bar look into a full DataFrame build.
    PATTERN_BARS = 16

    def infer(
        self,
        rows: list[dict[str, Any]],
        symbol: str,
        timeframe: str,
        strategy_votes: list[str] | None = None,
        frame: "pd.DataFrame | None" = None,
    ) -> dict[str, Any]:
        """Read the market as it stands on the last bar of `rows`.

        `frame` is an optimisation for callers that replay bar by bar.
        This method only ever reads the final row of the feature frame
        (last_features, and matrix of iloc[[-1]]), and every feature is
        causal -- EMAs, backward rolling windows and shift(1), never a
        centred window. So a caller that has already built the features
        for the whole series can hand over the single row for this bar
        instead of making us rebuild the frame from scratch, which is
        what made a replay quadratic in the number of bars.
        """
        self.model_for(symbol, timeframe)
        if not rows:
            idle = self._idle()
            idle["symbol"] = symbol
            idle["timeframe"] = timeframe
            self.last = idle
            self._remember(symbol, timeframe, idle)
            return idle
        if frame is None:
            frame = build_feature_frame(rows)
        pattern = detect(rows[-self.PATTERN_BARS:] if len(rows) > self.PATTERN_BARS else rows)
        features = last_features(frame)
        regime = regime_from_features(features)
        if frame.empty:
            state = self._idle()
            state.update({"pattern": pattern, "symbol": symbol, "timeframe": timeframe, "status": "waiting"})
            self.last = state
            self._remember(symbol, timeframe, state)
            return state
        x = matrix(frame.iloc[[-1]])
        prediction = self.models.infer(x[0] if len(x) else np.zeros(len(FEATURE_COLUMNS)))
        direction = prediction["direction"] if prediction["ready"] else "neutral"
        confidence = float(prediction["confidence"] if prediction["ready"] else 0.0)
        atr_now = float(features.get("atr_pct") or 0)
        mom = float(features.get("ema_spread") or 0) + 0.35 * float(features.get("ret5") or 0)
        mom_dir = "bull" if mom > 0.0004 else "bear" if mom < -0.0004 else "neutral"
        macd_h = float(features.get("macd_hist") or 0)
        di = float(features.get("di_spread") or 0)
        er = float(features.get("er10") or 0)
        macd_dir = "bull" if macd_h > 1e-5 else "bear" if macd_h < -1e-5 else "neutral"
        di_dir = "bull" if di > 0.05 else "bear" if di < -0.05 else "neutral"
        votes = []
        if prediction["ready"] and direction in {"bull", "bear"}:
            votes.append(direction)
        if pattern.get("bias") in {"bull", "bear"} and float(pattern.get("score") or 0) >= 0.6:
            votes.append(pattern["bias"])
        if mom_dir in {"bull", "bear"}:
            votes.append(mom_dir)
        if macd_dir in {"bull", "bear"}:
            votes.append(macd_dir)
        if di_dir in {"bull", "bear"}:
            votes.append(di_dir)
        for sv in (strategy_votes or getattr(self, "_strategy_votes", None) or []):
            if sv in {"bull", "bear"}:
                votes.append(sv)
        rsi = float(features.get("rsi14") or 50)
        if rsi >= 62:
            votes.append("bull")
        elif rsi <= 38:
            votes.append("bear")
        hint = "neutral"
        if votes:
            bull_n = votes.count("bull")
            bear_n = votes.count("bear")
            if bull_n > bear_n:
                hint = "bull"
            elif bear_n > bull_n:
                hint = "bear"
        if prediction["ready"]:
            if pattern.get("bias") in {"bull", "bear"} and pattern.get("bias") == direction:
                confidence = min(0.98, confidence + 0.05 * float(pattern.get("score") or 0))
            elif pattern.get("bias") in {"bull", "bear"} and pattern.get("bias") != direction:
                confidence *= 0.72
            if mom_dir in {"bull", "bear"} and mom_dir != direction:
                confidence *= 0.82
            if macd_dir in {"bull", "bear"} and macd_dir != direction:
                confidence *= 0.88
            if di_dir in {"bull", "bear"} and di_dir != direction:
                confidence *= 0.88
            if atr_now and atr_now < 0.00025:
                confidence *= 0.55
            if er and er < 0.18:
                confidence *= 0.78
            if abs(di) < 0.025 and abs(float(features.get("ema_spread") or 0)) < 0.0005:
                confidence *= 0.8
            if votes:
                agree = votes.count(direction) / len(votes) if direction in {"bull", "bear"} else 0.0
                confidence *= 0.55 + 0.45 * agree
                if agree < 0.34:
                    direction = "neutral"
                    confidence *= 0.5
        else:
            # Never invent a tradeable direction before the model is trained.
            direction = "neutral"
            confidence = 0.0
        model_p = float(prediction.get("confidence") or 0)
        agree = 0.0
        if votes and direction in {"bull", "bear"}:
            agree = votes.count(direction) / len(votes)
        why = {
            "model": round(model_p, 3),
            "agreement": round(agree, 3),
            "pattern": str(pattern.get("name") or ""),
            "pattern_score": round(float(pattern.get("score") or 0), 3),
            "votes": votes[-8:],
            "text": (
                f"Model probability {model_p:.0%} of the last live bars, "
                f"then scaled by candle-pattern / EMA / MACD / DI / RSI agreement "
                f"({agree:.0%} with {direction}). Low ATR or chop cuts the score. "
                f"The setting in Robot is the minimum of this number required to allow a robot entry."
            ),
        }
        # What this read is worth per trade, in R.
        #
        # Confidence alone cannot answer "is this worth taking": a 45%
        # chance is a good bet at 1.5:1 and a terrible one at 1:1. The
        # labels now measure the trade's own barriers, so the model's
        # probability for this side IS the probability that the target
        # is reached before the stop - which makes the arithmetic of a
        # break-even win rate available for the first time:
        #
        #     EV = p * reward_R - (1 - p) * 1        (per 1R risked)
        #
        # and the robot can refuse everything with a negative one. That
        # is the difference between "the model leans bullish" and "this
        # is a bet that pays".
        reward_r = max(0.1, PROFIT_ATR / max(0.1, LOSS_ATR))
        proba_map = prediction.get("proba") or {}
        label = 1 if direction == "bull" else -1 if direction == "bear" else 0
        p_side = float(proba_map.get(label, 0.0) or 0.0) if label else 0.0
        expectancy = round(p_side * reward_r - (1.0 - p_side), 4) if p_side else 0.0
        breakeven_p = round(1.0 / (1.0 + reward_r), 4)
        why["expectancy_r"] = expectancy
        why["breakeven_p"] = breakeven_p
        why["reward_r"] = round(reward_r, 3)

        display = direction if prediction["ready"] else (hint if hint != "neutral" else "neutral")
        reason_parts = []
        if prediction["ready"]:
            reason_parts.append(f"model={prediction['direction']} p={confidence:.2f}")
            reason_parts.append(f"agree={agree:.2f}")
        else:
            reason_parts.append("learning automatically from live EA candles - no train button needed")
            if hint != "neutral":
                reason_parts.append(f"hint={hint} (untrained)")
        if pattern.get("name"):
            reason_parts.append(f"pattern={pattern['name']}")
        if regime.get("name"):
            reason_parts.append(f"regime={regime['name']}/{regime.get('vol')}")
        if mom_dir != "neutral":
            reason_parts.append(f"mom={mom_dir}")
        if macd_dir != "neutral":
            reason_parts.append(f"macd={macd_dir}")
        if di_dir != "neutral":
            reason_parts.append(f"di={di_dir}")
        state = {
            "ready": bool(prediction["ready"]),
            "status": "ready" if prediction["ready"] else "waiting",
            "direction": direction,
            "hint": hint,
            "display_direction": display,
            "need": int(load().get("ai", {}).get("min_bars_to_train") or 160),
            "activity": list(self.activity)[-16:],
            "confidence": confidence,
            "ceiling": float(prediction.get("ceiling") or 0.0),
            "confidence_why": why,
            # The read as a bet rather than as an opinion: what one
            # trade on it is worth in R, and the win rate it has to
            # beat to be worth anything at all.
            "expectancy_r": expectancy,
            "breakeven_p": breakeven_p,
            "proba": prediction.get("proba") or {},
            "regime": regime,
            "pattern": pattern,
            "features": features,
            "reason": "; ".join(reason_parts),
            "samples": self.models.samples,
            "updated": self.models.updated,
            # Which model answered. With one model per market this is
            # the difference between "the robot has learned gold" and
            # "something has been trained lately".
            "model": str(getattr(self.models, "name", "live")),
            "edge": round(float(getattr(self.models, "edge", 0.0) or 0.0), 4),
            "metrics": dict(self.models.metrics or {}),
            "symbol": symbol,
            "timeframe": timeframe,
            "ts": utc_iso(),
        }
        bull_n = votes.count("bull")
        bear_n = votes.count("bear")
        outlook_dir = display if display != "neutral" else hint
        strength = float(confidence) if prediction["ready"] else min(0.45, 0.18 + 0.08 * max(bull_n, bear_n))
        if outlook_dir == "neutral":
            strength = min(strength, 0.34)
        state["outlook"] = {
            "direction": outlook_dir,
            "live": True,
            "ready": bool(prediction["ready"]),
            "strength": round(strength, 3),
            "horizon": timeframe,
            "symbol": symbol,
            "votes": {"bull": bull_n, "bear": bear_n, "total": len(votes)},
            "text": (
                f"{outlook_dir} {timeframe} · conf={strength:.0%} · "
                f"votes {bull_n}↑/{bear_n}↓ · {pattern.get('name') or 'no pattern'} · "
                f"{regime.get('name') or 'regime?'}"
            ),
        }
        shown = outlook_dir
        self.note(
            f"{symbol} {timeframe} {shown} conf={confidence:.2f} "
            f"{'ready' if prediction['ready'] else 'learning'} bars={len(rows)}"
        )
        state["activity"] = list(self.activity)[-16:]
        self.last = state
        self._remember(symbol, timeframe, state)
        return state

    def on_closed_bar(self, rows: list[dict[str, Any]], symbol: str, timeframe: str) -> dict[str, Any]:
        cfg = load()
        self.model_for(symbol, timeframe)
        state = self.infer(rows, symbol, timeframe)
        self.bars_since_train += 1
        need = int(cfg["ai"].get("min_bars_to_train") or 160)
        every = int(cfg["ai"].get("retrain_every_bars") or 40)
        if (not self.models.ready and len(rows) >= min(need, 80)) or (self.models.ready and self.bars_since_train >= every):
            state = {**state, "retrain_due": True}
            return state
        if self.models.ready and bool(cfg["ai"].get("online_learning")):
            try:
                frame = build_feature_frame(rows)
                if len(frame) > 5:
                    y, sl = _labels_from_frame(frame)
                    if len(y):
                        X = matrix(frame.iloc[sl])
                        if len(X):
                            self.models.partial(X[-1], int(y[-1]))
            except Exception:
                log.exception("online partial_fit skipped")
        return state
