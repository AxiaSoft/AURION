"""The replay decides with the desk's settings, not with its own defaults.

Reported, repeatedly and in these words: *"I want everything the live
robot does with the robot settings to happen in the backtest too, in
the same detail, with nothing left out."*

A whole class of settings never reached the replay. They fall into two
kinds and both are covered here:

  * settings that REFUSE an entry - the AI veto - where the fault is
    silent: the run reports trades the live robot would never have
    opened, and nothing on the card says why the two disagree;

  * settings that SHAPE an entry - how many tickets, how large, and
    the whole style pack behind the stop and the target - where the
    fault is worse, because the numbers look reasonable. A desk set to
    scalping was backtested with normal's 1.6 ATR stop instead of its
    own 0.7, so every trade in the report had levels the robot would
    not have placed.

The arithmetic is asserted against the live methods it mirrors, by
value, so the two cannot drift apart quietly.
"""
from __future__ import annotations

import pytest

from aurion.backtest.robot import RobotRules, from_settings


# --------------------------------------------------------------- the AI veto

def _rules(**kw):
    base = dict(min_quality=0.0, conviction={"enabled": False}, smart_filters=False)
    base.update(kw)
    return RobotRules(**base)


def test_the_veto_is_silent_when_the_desk_has_not_asked_for_it():
    rules = _rules(require_ai_agree=False, min_ai_confidence=0.9)
    ok, code = rules.ai_allows("buy", {"ready": True, "confidence": 0.0, "direction": "bear"})
    assert ok is True and code == ""


def test_a_model_with_no_opinion_refuses_nothing():
    """A replay trains from nothing, so the first stretch has no read.

    Live says the same thing - the veto is inside `if ai.get("ready")`
    - but here it decides whether a run has a warmup at all or refuses
    every entry in it.
    """
    rules = _rules(require_ai_agree=True, min_ai_confidence=0.9)
    assert rules.ai_allows("buy", None)[0] is True
    assert rules.ai_allows("buy", {"ready": False, "confidence": 0.0})[0] is True


def test_the_confidence_floor_is_asked_before_the_direction():
    rules = _rules(require_ai_agree=True, min_ai_confidence=0.6)
    ok, code = rules.ai_allows("buy", {"ready": True, "confidence": 0.4, "direction": "bull"})
    assert (ok, code) == (False, "ai_low")
    assert rules.refusals["ai_low"] == 1


def test_a_model_reading_the_other_way_refuses_the_entry():
    rules = _rules(require_ai_agree=True, min_ai_confidence=0.3)
    assert rules.ai_allows("buy", {"ready": True, "confidence": 0.9, "direction": "bear"})[1] == "ai_disagree"
    assert rules.ai_allows("sell", {"ready": True, "confidence": 0.9, "direction": "bull"})[1] == "ai_disagree"


def test_a_neutral_reading_is_agreement():
    """Live treats neutral as not-against, and so must this."""
    rules = _rules(require_ai_agree=True, min_ai_confidence=0.3)
    assert rules.ai_allows("buy", {"ready": True, "confidence": 0.9, "direction": "neutral"})[0] is True
    assert rules.ai_allows("sell", {"ready": True, "confidence": 0.9, "direction": "bear"})[0] is True


# ------------------------------------------------------------- ticket counts

@pytest.mark.parametrize(
    "low, free, quality, expect",
    [
        # One ticket configured is one ticket taken, however strong.
        (1, 1, 1.0, 1),
        # The floor is taken by a weak-but-valid setup...
        (2, 5, 0.50, 2),
        # ...and a perfect one reaches the ceiling.
        (1, 3, 1.00, 3),
        # Halfway up the 0.5..0.9 band is halfway up the range.
        (1, 3, 0.70, 2),
        # Never more than the slots that are free.
        (3, 2, 1.00, 2),
        # A full book opens nothing.
        (1, 0, 1.00, 0),
    ],
)
def test_one_signal_opens_the_number_of_tickets_the_desk_is_set_to(low, free, quality, expect):
    """The digits of Trader._entries_for_signal, not an approximation.

    The replay used to open exactly one position per signal, so
    min_open_trades did nothing and a desk running three tickets saw a
    third of its own position size and a third of its own drawdown.
    """
    assert _rules(min_open_trades=low).tickets(quality, free) == expect


# ------------------------------------------------------------- entry sizing

def test_a_weak_setup_is_traded_smaller_and_a_strong_one_is_not():
    rules = _rules(smart_filters=True)
    assert rules.size_factor(1.0) == pytest.approx(1.0)
    assert rules.size_factor(0.5) == pytest.approx(0.6)
    assert rules.size_factor(0.7) == pytest.approx(0.8)


def test_poor_form_and_a_weak_setup_multiply_rather_than_fight():
    """Live: the two shrink factors multiply, so the smallest wins."""
    rules = _rules(smart_filters=True)
    assert rules.size_factor(0.5, 0.5) == pytest.approx(0.3)


def test_size_never_grows():
    rules = _rules(smart_filters=True)
    assert rules.size_factor(5.0, 1.0) <= 1.0


def test_with_smart_filters_off_only_the_form_factor_applies():
    rules = _rules(smart_filters=False)
    assert rules.size_factor(0.5, 0.8) == pytest.approx(0.8)


# ------------------------------------------------- what the settings bridge carries

def test_the_bridge_carries_the_settings_that_used_to_be_dropped():
    rules = from_settings({
        "require_ai_agree": True,
        "min_ai_confidence": 0.42,
        "min_open_trades": 3,
        "trade_style": "scalping",
    })
    assert rules.require_ai_agree is True
    assert rules.min_ai_confidence == pytest.approx(0.42)
    assert rules.min_open_trades == 3
    assert rules.trade_style == "scalping"


def test_a_missing_key_means_the_live_default_and_never_off():
    rules = from_settings({})
    assert rules.min_open_trades == 1
    assert rules.trade_style == "normal"


def test_the_summary_says_which_settings_it_used_and_which_could_not_apply():
    """"It used your settings" is an assertion until the run names them.

    max_chase_atr is the honest half of this: it measures the drift
    between the price a signal named and the price the order filled
    at, and a replay fills at the price it named. Reported as not
    applicable rather than left looking applied.
    """
    summary = from_settings({"require_ai_agree": True, "trade_style": "scalping"}).summary()
    assert summary["require_ai_agree"] is True
    assert summary["trade_style"] == "scalping"
    assert summary["min_open_trades"] == 1
    assert "conviction.max_chase_atr" in summary["not_applicable"]


# ------------------------------------------------------- the style pack wiring

def test_the_desk_sends_the_style_pack_into_the_replay():
    """Asserted against the source, because building a Trader needs MT5.

    The pack is written onto the instance the replay uses, in
    Trader.backtest, and the ORDER matters: the strategy's defaults
    first, the desk's style over them, and anything typed on the
    backtest card over everything - someone who typed a number meant
    it.
    """
    import inspect

    from aurion.runtime.trader import Trader

    src = inspect.getsource(Trader.backtest)
    assert "STYLE_PACKS" in src, "the style pack never reaches the replay's instance"
    line = next(ln for ln in src.splitlines() if "inst.params = {" in ln)
    i_defaults = line.index('getattr(inst, "params", {})')
    i_overlay = line.index("**overlay")
    assert i_defaults < i_overlay, "the style pack is applied in the wrong order"
    assert 'spec.get("params")' in src[src.index(line):], "what was typed on the card no longer wins"


def test_the_replay_asks_the_veto_between_approval_and_sizing():
    """The same place live asks it, so the same entries survive it."""
    import inspect

    from aurion.backtest.engine import Backtester

    # Sizing and opening now live in _open_entry, lifted out of
    # _replay whole so that a planted entry and a market one size
    # identically; the two together are the entry path.
    src = inspect.getsource(Backtester._replay) + inspect.getsource(Backtester._open_entry)
    i_allow = src.index("rules.allow(")
    i_ai = src.index("rules.ai_allows(")
    i_size = src.index("self._entry_volume(")
    assert i_allow < i_ai < i_size


def test_the_result_says_which_brain_decided_the_run():
    """A fresh model is right, and a report that hides it is not.

    The live model has been trained on the very period being replayed,
    so lending it to a backtest lets the run see its own future -
    _scratch_brain must stay. But the run then did not measure the
    model the desk trades on, and the result has to say so.
    """
    import inspect

    from aurion.backtest.engine import Backtester

    assert '"ai_model"' in inspect.getsource(Backtester._replay)
