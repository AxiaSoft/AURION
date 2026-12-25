"""The replay moves a stop where the desk's risk-free card says to.

Part of *"everything the live robot does with the robot settings must
happen in the backtest too"*, and the half of it that changes the exit
of every winning trade.

The replay knew exactly one rule - move the stop to break-even at 0.8R
- and it applied it unconditionally. Six settings never reached it:

    risk_free.enabled      the switch itself
    risk_free.trigger_pct  when the stop moves
    risk_free.lock_pct     how far past the entry it then sits
    risk_free.ladder       whether it climbs rung by rung
    risk_free.steps        how many rungs
    risk_free.halves       whether the half-TPs count as rungs

So a trader who had armed the TP ladder was backtested on a single
break-even move, and a trader who had switched risk-free OFF was
backtested with it ON. Both reports described a robot nobody runs.

The precedence is what matters most and is asserted directly: live,
_maybe_trail resolves the ladder first, then the percentages, then the
R rules, against one stop. Get that order wrong and the ladder's work
is quietly undone by a rule that only ever pulls the stop back towards
the entry.
"""
from __future__ import annotations

import pytest

from aurion.backtest.engine import Backtester


def _bar(close: float) -> dict:
    return {"time": "2024-01-01T00:00:00Z", "open": close, "high": close,
            "low": close, "close": close}


def _long(sl: float = 99.0, tp: float = 110.0) -> dict:
    """A buy from 100 risking 1 and reaching for 10."""
    return {"type": "buy", "entry": 100.0, "sl": sl, "initial_sl": sl, "tp": tp}


def _short(sl: float = 101.0, tp: float = 90.0) -> dict:
    return {"type": "sell", "entry": 100.0, "sl": sl, "initial_sl": sl, "tp": tp}


def _rules(**risk_free):
    return Backtester()._manage_rules({}, risk_free or None)


# ------------------------------------------------------- the switch itself

def test_with_the_card_off_the_replay_keeps_the_R_rules_it_always_had():
    """The healthy default, deliberately unchanged.

    0.8R to break-even was measured, not guessed, and it is what live
    falls back to when the trader has armed nothing. It must keep
    working exactly as it did.
    """
    rules = _rules(enabled=False)
    pos = _long()
    Backtester()._manage(pos, _bar(100.9), rules)      # 0.9R up
    assert pos["sl"] > 100.0, "the R rule stopped working"
    assert pos["managed"] == "breakeven"


def test_an_unarmed_card_never_invents_a_ladder():
    rules = _rules(enabled=False, ladder=True, steps=3)
    pos = _long()
    Backtester()._manage(pos, _bar(104.0), rules)
    assert not str(pos.get("managed", "")).startswith("ladder")


# ------------------------------------------------------------ the ladder

def test_the_ladder_climbs_a_rung_at_a_time():
    """Three rungs on a 100 -> 110 trade are 103.33, 106.66 and 110.

    Reaching the first moves the stop to the entry; reaching the
    second moves it to the first. That is the whole point of the
    ladder over a single break-even move: a winner that gives
    everything back is stopped out in profit, not at entry.
    """
    rules = _rules(enabled=True, ladder=True, steps=3, lock_pct=0.0)
    pos = _long()

    Backtester()._manage(pos, _bar(103.5), rules)      # past rung 1
    assert pos["managed"] == "ladder1"
    assert pos["sl"] == pytest.approx(100.0)

    Backtester()._manage(pos, _bar(107.0), rules)      # past rung 2
    assert pos["managed"] == "ladder2"
    assert pos["sl"] == pytest.approx(103.3333, abs=1e-3)


def test_the_ladder_never_gives_a_rung_back():
    """Asked for in these words: once it is risk free it stays risk free."""
    rules = _rules(enabled=True, ladder=True, steps=3)
    pos = _long()
    Backtester()._manage(pos, _bar(107.0), rules)
    locked = pos["sl"]
    Backtester()._manage(pos, _bar(101.0), rules)      # price falls back
    assert pos["sl"] == locked


def test_the_number_of_rungs_is_the_trader_s_own():
    """Two rungs on 100 -> 110 are 105 and 110, not 103.33 and 106.66."""
    rules = _rules(enabled=True, ladder=True, steps=2)
    pos = _long()
    Backtester()._manage(pos, _bar(104.0), rules)
    assert pos.get("managed") is None, "104 is short of the first rung of two"
    Backtester()._manage(pos, _bar(105.5), rules)
    assert pos["managed"] == "ladder1"


def test_the_half_rungs_are_counted_when_the_trader_asks_for_them():
    """With halves on, TP0.5 is a rung and is reached at 101.66."""
    rules = _rules(enabled=True, ladder=True, steps=3, halves=True)
    pos = _long()
    Backtester()._manage(pos, _bar(102.0), rules)
    assert pos["managed"] == "ladder0.5"


def test_the_ladder_works_the_same_way_on_a_sell():
    rules = _rules(enabled=True, ladder=True, steps=3)
    pos = _short()
    Backtester()._manage(pos, _bar(96.0), rules)
    assert pos["managed"] == "ladder1"
    assert pos["sl"] == pytest.approx(100.0)


def test_a_position_with_no_target_has_no_rungs_to_climb():
    """And falls through to the percentages rather than doing nothing."""
    rules = _rules(enabled=True, ladder=True, steps=3, trigger_pct=1.0)
    pos = _long(tp=0.0)
    Backtester()._manage(pos, _bar(102.0), rules)
    assert pos["managed"] == "breakeven"


# -------------------------------------------------------- the percentages

def test_the_trigger_percentage_decides_when_the_stop_moves():
    """1% of a 100 entry is a point of profit, not 0.8 of the risk."""
    rules = _rules(enabled=True, ladder=False, trigger_pct=1.0)
    pos = _long()

    Backtester()._manage(pos, _bar(100.5), rules)
    assert pos.get("managed") is None, "half a percent moved a one-percent trigger"

    Backtester()._manage(pos, _bar(101.2), rules)
    assert pos["managed"] == "breakeven"


def test_the_lock_percentage_decides_where_it_lands():
    rules = _rules(enabled=True, ladder=False, trigger_pct=1.0, lock_pct=0.2)
    pos = _long()
    Backtester()._manage(pos, _bar(101.5), rules)
    assert pos["sl"] == pytest.approx(100.2)


def test_the_percentages_outrank_the_R_rules_when_they_are_armed():
    """Live: use_pct wins over use_r. 0.9R must not move a 5% trigger."""
    rules = _rules(enabled=True, ladder=False, trigger_pct=5.0)
    pos = _long()
    Backtester()._manage(pos, _bar(100.9), rules)
    assert pos.get("managed") is None


# ----------------------------------------------------------- the plumbing

def test_the_settings_survive_being_read_from_a_hostile_dict():
    rules = _rules(enabled=1, trigger_pct="0.3", steps="4", halves="yes", ladder=None)
    free = rules["risk_free"]
    assert free["enabled"] is True and free["ladder"] is False
    assert free["trigger_pct"] == pytest.approx(0.3)
    assert free["steps"] == 4 and free["halves"] is True


def test_nothing_at_all_still_leaves_a_usable_rule():
    free = Backtester()._manage_rules({}, None)["risk_free"]
    assert free["enabled"] is False and free["steps"] == 3


def test_the_desk_sends_its_risk_free_card_into_the_replay():
    """Asserted against the source, because building a Trader needs MT5."""
    import inspect

    from aurion.runtime.trader import Trader

    src = inspect.getsource(Trader._run_backtest)
    assert "_risk_free_state()" in src, "the risk-free card never reaches the replay"


def test_the_result_says_how_it_managed_its_stops():
    import inspect

    from aurion.backtest.engine import Backtester as B

    assert '"manage"' in inspect.getsource(B._replay)


def test_the_ladder_is_resolved_before_the_percentages_and_the_R_rules():
    """The live precedence, asserted by position in the source.

    Out of order, the ladder's rung is immediately pulled back towards
    the entry by a rule that knows nothing about it.
    """
    import inspect

    src = inspect.getsource(Backtester._manage)
    assert src.index("ladder_target(") < src.index("resolve_stop(") < src.index("resolve_stop_r(")
