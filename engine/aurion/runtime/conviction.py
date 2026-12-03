"""Whether a signal has earned an order yet.

Three separate complaints, reported together, that turn out to be one
missing stage:

  * "it trades signals that are still forming — the candle has not
    closed, nobody yet knows which way it is going to point, and the
    robot has already announced the direction and sent the order";
  * "it trades every signal — it should use some judgement and only
    take the ones it is confident about";
  * "on some trades the entry is still late".

The first two are the same gap from opposite ends: between *a strategy
said buy* and *an order went to the broker* there was nothing but the
plumbing. A signal was news, and news was acted on. The third one looks
like the opposite request, and it is not: a late entry is almost always
a chased one. Price fired the setup, ran, and the order went in at
whatever the market had become by then — which is not the trade the
strategy described, and is the single worst fill of the move.

So this is the approval stage, and it answers one question per signal:
has this earned an order, right now, at this price? Four rules, in the
order a human would apply them:

  1. **Has the bar closed?** A setup measured on half a candle is not a
     setup. Half of a bullish engulfing is a long red candle.
  2. **Has it held?** Optional, and off by default — see CONFIRM_BARS.
  3. **Is there conviction behind it?** The blended score the desk
     already computes, against a floor the trader sets.
  4. **Has the price already gone?** If the market has run past the
     level the strategy named, the trade on offer is not the trade that
     was judged. Refuse it rather than chase it.

Pure arithmetic — no MT5, no config, no clock beyond what is passed in —
for the same reason runtime/stops.py and runtime/gates.py are pure: the
rules that decide whether money moves have to be testable without a
terminal.
"""
from __future__ import annotations

from typing import Any

__all__ = [
    "DEFAULTS",
    "Verdict",
    "judge",
    "normalise",
    "drift_in_atr",
    "PRESETS",
    "PRESET_ORDER",
    "preset_of",
    "apply_preset",
]


#: How many consecutive closed bars must agree before an entry is sent.
#:
#: 1 — the signalling bar itself — on purpose, and this is the setting
#: that must not be raised casually. Waiting for a second agreeing bar
#: is a whole bar of lateness bought in exchange for confirmation, and
#: lateness is itself one of the reported faults. It is offered because
#: on a slow timeframe a trader may genuinely want it; it is not the
#: default because for most of them it would make the thing they
#: complained about worse.
CONFIRM_BARS = 1

#: The conviction floor, as the blended 0..1 score the desk computes.
#:
#: This number has history and the history matters. The floor used to
#: refuse entries, and it was taken out after a measurement: over 2 837
#: priced trades in a seeded synthetic market it refused 2.9% of them,
#: and the refused ones were if anything slightly better than the ones
#: it let through (+0.099R against +0.057R, n=81). The honest reading
#: of that was never "selectivity is harmful" — n=81 is far too small
#: for that — it was "there is no measured evidence this protects
#: anything", which was not enough to justify a rule that stops a trade
#: nobody asked to have stopped.
#:
#: A trader has now asked to have it stopped. That changes the question:
#: it is no longer the engine quietly imposing a filter of its own, it
#: is the trader setting how selective their robot is. So the floor is
#: back as a setting with a default, the measurement above stays on the
#: record, and what the score is built from has not changed.
MIN_SCORE = 0.55

#: How far price may travel from the level the signal named, in ATR,
#: before the entry is treated as a chase rather than as the trade.
#:
#: 0.5 ATR is half the average bar of the timeframe being traded, which
#: is about the point at which the stop distance the strategy chose
#: stops describing the risk actually being taken: enter half an ATR
#: late on a 1.5-ATR stop and a third of the planned risk has been
#: spent before the position exists.
MAX_CHASE_ATR = 0.5


DEFAULTS: dict[str, Any] = {
    "enabled": True,
    # The one rule with no off switch in practice: see judge(). It is
    # still a key so a trader running a genuine tick scalper can say so.
    "allow_forming": False,
    "confirm_bars": CONFIRM_BARS,
    "min_score": MIN_SCORE,
    "max_chase_atr": MAX_CHASE_ATR,
}


#: Named settings, because four independent numbers are not a choice.
#:
#: Reported: "the signal approval settings are very vague and I, an
#: unskilled user, cannot work out how to set them." The words on the
#: card were not the problem - they are accurate. The problem is that
#: a conviction floor, a bar count and an ATR allowance are three
#: different units, they interact, and nothing told the reader what any
#: COMBINATION of them would do. Being asked to choose four numbers is
#: not being given a choice; it is being given homework.
#:
#: So the question is asked once, in the terms a trader actually holds
#: it in - how selective should the robot be - and these are the
#: answers. The numbers are still there underneath for anyone who wants
#: them, and a setting that matches no preset is "custom" rather than
#: being snapped to one.
#:
#: They live here rather than in the desk so that the backtest, the
#: robot and the card cannot drift apart: the report promises what the
#: robot does because both read this table.
PRESETS: dict[str, dict[str, Any]] = {
    # Fewer trades, and only the ones with a wide margin. Waits for a
    # second agreeing bar, which costs a bar of lateness - acceptable
    # here because this is the setting for someone who would rather
    # miss a trade than take a poor one.
    "careful": {
        "min_score": 0.70,
        "confirm_bars": 2,
        "max_chase_atr": 0.25,
        "allow_forming": False,
    },
    # The defaults, under a name. Whatever DEFAULTS says, so the two
    # can never disagree about what "balanced" means.
    "balanced": {
        "min_score": MIN_SCORE,
        "confirm_bars": CONFIRM_BARS,
        "max_chase_atr": MAX_CHASE_ATR,
        "allow_forming": False,
    },
    # Takes more of what the strategy offers and tolerates a wider
    # entry. Still refuses an unfinished candle: that is not a
    # selectivity setting, it is whether the setup exists yet.
    "quick": {
        "min_score": 0.40,
        "confirm_bars": CONFIRM_BARS,
        "max_chase_atr": 1.00,
        "allow_forming": False,
    },
}

#: The order the desk offers them in: most selective first.
PRESET_ORDER: tuple[str, ...] = ("careful", "balanced", "quick")


def preset_of(cfg: Any) -> str:
    """Which named setting this configuration IS, or "custom".

    Deliberately an exact match on every rule a preset names. A card
    that rounded 0.69 to "careful" would be lying about what the robot
    will do, and the trader who set 0.69 on purpose would watch the
    desk overwrite their intent the next time they touched anything
    else on the page.
    """
    cur = normalise(cfg)
    for name in PRESET_ORDER:
        values = PRESETS[name]
        if all(_same(cur.get(k), v) for k, v in values.items()):
            return name
    return "custom"


def apply_preset(cfg: Any, name: Any) -> dict[str, Any]:
    """A configuration with one preset's rules written over it.

    Anything the preset does not name - `enabled`, above all - is left
    exactly as the trader had it. Choosing how selective the robot is
    must not quietly switch approval on or off.
    """
    out = normalise(cfg)
    values = PRESETS.get(str(name or "").strip().lower())
    if not values:
        return out
    return normalise({**out, **values})


def _same(a: Any, b: Any) -> bool:
    if isinstance(b, bool):
        return bool(a) is b
    if isinstance(b, int) and not isinstance(b, bool):
        return _int(a, -1) == b
    return abs(_num(a, -1.0) - float(b)) < 1e-9


class Verdict(dict):
    """Approved, or the reason it was not.

    A dict so it travels the bus and lands on the strategy card
    unchanged. ``ok`` is the answer; ``code`` is what the desk
    translates; ``why`` is the English sentence for the log.
    """

    @property
    def ok(self) -> bool:            # pragma: no cover - convenience only
        return bool(self.get("ok"))


def _num(value: Any, default: float = 0.0) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default       # NaN without importing math


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def normalise(cfg: Any) -> dict[str, Any]:
    """A settings blob from disk, clamped into something usable.

    Every bound here exists because the value crosses an HTTP boundary:
    a confirm_bars of 400 is a robot that never trades again, and a
    negative chase allowance is one that never trades at all.
    """
    raw = cfg if isinstance(cfg, dict) else {}
    out = dict(DEFAULTS)
    out["enabled"] = bool(raw.get("enabled", DEFAULTS["enabled"]))
    out["allow_forming"] = bool(raw.get("allow_forming", DEFAULTS["allow_forming"]))
    out["confirm_bars"] = max(1, min(10, _int(raw.get("confirm_bars"), CONFIRM_BARS)))
    out["min_score"] = max(0.0, min(0.95, _num(raw.get("min_score"), MIN_SCORE)))
    # 0 is meaningful and is NOT "no limit": it says the entry must be
    # at the level or not at all. "No limit" is what a very large
    # number says, and the ceiling is high enough to be one.
    out["max_chase_atr"] = max(0.0, min(50.0, _num(raw.get("max_chase_atr"), MAX_CHASE_ATR)))
    return out


def drift_in_atr(signal_price: float, market_price: float, atr: float) -> float | None:
    """How far the market has moved from the signal's level, in ATR.

    ``None`` when it cannot be known — no level on the ticket, no price,
    or no ATR to measure in. Unknown is not zero: a missing ATR must not
    read as "the price has not moved", because that would wave through
    exactly the chase this is here to catch.
    """
    level = _num(signal_price)
    now = _num(market_price)
    unit = _num(atr)
    if level <= 0 or now <= 0 or unit <= 0:
        return None
    return abs(now - level) / unit


def judge(
    *,
    settings: Any = None,
    forming: bool = False,
    score: float | None = None,
    agreed_bars: int = 1,
    signal_price: float = 0.0,
    market_price: float = 0.0,
    atr: float = 0.0,
    side: str = "",
) -> Verdict:
    """Approve this entry, or say which rule stopped it.

    ``score`` is the desk's blended judgement of the setup, 0..1, or
    None when nothing could be computed. None is not a failure: the
    strategy's own gates have already passed, and refusing a trade
    because the *judging* machinery had nothing to say would be the
    engine punishing a trader for a cold model. See signal_quality().

    ``agreed_bars`` is how many consecutive closed bars have carried
    this same setup, the signalling bar included — so 1 is the normal
    case and 0 should never be passed.
    """
    cfg = normalise(settings)
    out = Verdict({
        "ok": True,
        "code": "",
        "why": "",
        "score": None if score is None else round(_num(score), 3),
        "floor": cfg["min_score"],
        "agreed_bars": max(0, _int(agreed_bars, 1)),
        "need_bars": cfg["confirm_bars"],
        "drift_atr": None,
        "max_chase_atr": cfg["max_chase_atr"],
        "enabled": cfg["enabled"],
    })

    # The forming-bar rule is checked even with the stage switched off.
    #
    # Everything else here is an opinion about a setup and a trader is
    # entitled to overrule it. This one is not an opinion: a signal
    # measured on an unfinished candle is a reading of a number that is
    # still changing, and acting on it is not aggressive trading, it is
    # acting on data that does not exist yet. Turning the approval stage
    # off returns the robot to "trade what the strategy says on the
    # close" - which is what it was always documented to do - not to
    # "trade half-candles".
    if forming and not cfg["allow_forming"]:
        out["ok"] = False
        out["code"] = "forming_bar"
        out["why"] = (
            "the candle this setup was read from has not closed yet, so which "
            "way it points is not decided"
        )
        return out

    if not cfg["enabled"]:
        out["code"] = "approval_off"
        out["why"] = "the approval stage is switched off"
        return out

    need = int(cfg["confirm_bars"])
    seen = max(0, _int(agreed_bars, 1))
    if need > 1 and seen < need:
        out["ok"] = False
        out["code"] = "not_confirmed"
        out["why"] = (
            f"this setup has held for {seen} closed bar(s) and you asked for {need} "
            f"before an order goes out"
        )
        return out

    if score is not None:
        value = _num(score)
        if value < cfg["min_score"]:
            out["ok"] = False
            out["code"] = "low_conviction"
            out["why"] = (
                f"conviction {value:.2f} is under the {cfg['min_score']:.2f} you asked "
                f"for — the setup is valid, it is just not one of the good ones"
            )
            return out

    drift = drift_in_atr(signal_price, market_price, atr)
    out["drift_atr"] = None if drift is None else round(drift, 3)
    if drift is not None and drift > cfg["max_chase_atr"]:
        out["ok"] = False
        out["code"] = "chased"
        out["why"] = (
            f"price is already {drift:.2f} ATR past the {side or 'entry'} level this "
            f"setup named, and you asked not to chase more than "
            f"{cfg['max_chase_atr']:.2f} — the trade on offer is not the one that "
            f"was judged"
        )
        return out

    out["code"] = "approved"
    out["why"] = "approved"
    return out
