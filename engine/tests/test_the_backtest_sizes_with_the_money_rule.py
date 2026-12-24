"""The replay sizes an entry the way the account's money rule does.

Part of *"everything the live robot does with the robot settings must
happen in the backtest too, with nothing left out"*.

Four settings never reached the replay:

    money.mode              fixed, or worked out from the setup
    money.risk_pct          the share of equity, in automatic mode
    money.max_loss_per_lot  the cap itself
    money.scope             whether the cap is per trade or per 0.01 lot

The replay sized every entry from the signal's confidence alone, so a
trader with a ten-dollar cap could be shown trades that lost hundreds,
and the automatic mode - where the risk is read off the setup and
scales with the account - did nothing whatsoever. The equity curve of
a cautious desk and a reckless one came out identical.

Two live behaviours are easy to get wrong and are pinned here:

  * the cap TIGHTENS rather than refuses. When the budget will not pay
    for the smallest lot the live engine pulls the stop in and sends
    0.01 anyway, because a ceiling nothing can reach is an off switch
    nobody asked for;

  * "lot" scope bounds the DISTANCE, not the size. The cap scales with
    the volume, so no volume satisfies it and the stop is what has to
    move.
"""
from __future__ import annotations

import pytest

from aurion.backtest.engine import Backtester


PV = 1.0        # one whole unit of price is worth one unit of money per lot


def _cap(**money):
    return Backtester()._money_rules(money)


# ------------------------------------------------------------- reading it

def test_nothing_at_all_is_no_rule_rather_than_a_zero_cap():
    rules = Backtester()._money_rules(None)
    assert rules["mode"] == "fixed"
    assert rules["max_loss_per_lot"] == 0.0
    assert rules["scope"] == "trade"


def test_automatic_mode_is_always_per_trade():
    """A percentage of the account that then multiplies by the lot size
    is not a percentage of the account - Trader._scope forces this."""
    assert _cap(mode="auto", scope="lot")["scope"] == "trade"


def test_the_card_survives_being_read_from_a_hostile_dict():
    rules = _cap(mode="AUTO", max_loss_per_lot="12.5", risk_pct=None, scope="nonsense")
    assert rules["mode"] == "fixed", "only the exact word auto means auto"
    assert rules["max_loss_per_lot"] == pytest.approx(12.5)
    assert rules["risk_pct"] == 0.0
    assert rules["scope"] == "trade"


# ---------------------------------------------------------------- the cap

def test_a_fixed_cap_is_the_number_that_was_typed():
    bt = Backtester()
    assert bt._money_cap(_cap(max_loss_per_lot=25.0), 10_000.0, 0.9) == 25.0


def test_the_automatic_cap_is_a_share_of_equity_that_moves_with_the_account():
    """An account that doubles risks twice as much; one in drawdown, less."""
    bt = Backtester()
    rules = _cap(mode="auto")
    small = bt._money_cap(rules, 5_000.0, 0.8)
    large = bt._money_cap(rules, 20_000.0, 0.8)
    assert 0 < small < large
    # Not exact: the cap is rounded to the currency, as live rounds it.
    assert large == pytest.approx(small * 4, rel=1e-3)


def test_a_stronger_setup_is_allowed_to_risk_more():
    """The percentage is read off the setup, not typed - signal_risk_pct."""
    bt = Backtester()
    rules = _cap(mode="auto")
    assert bt._money_cap(rules, 10_000.0, 0.95) > bt._money_cap(rules, 10_000.0, 0.5)


def test_a_prop_ceiling_can_only_bring_the_automatic_percentage_down():
    bt = Backtester()
    rules = _cap(mode="auto")
    free = bt._money_cap(rules, 10_000.0, 1.0)
    held = bt._money_cap(rules, 10_000.0, 1.0, prop_pct=0.1)
    assert held < free


def test_automatic_mode_with_no_equity_falls_back_to_the_typed_cap():
    """Fails closed. Zero here would mean "no rule", not "no risk"."""
    bt = Backtester()
    assert bt._money_cap(_cap(mode="auto", max_loss_per_lot=7.0), 0.0, 0.9) == 7.0


# ------------------------------------------------------------- applying it

def test_a_cap_that_the_entry_already_respects_changes_nothing():
    bt = Backtester()
    vol, sl = bt._apply_money_cap(_cap(), 100.0, "buy", 100.0, 99.0, 0.10, PV)
    assert (vol, sl) == (0.10, 99.0)


def test_per_trade_the_size_comes_down():
    """1.00 lot risking 1.00 of price is 100 of money; a 20 cap allows 0.20."""
    bt = Backtester()
    vol, sl = bt._apply_money_cap(_cap(scope="trade"), 20.0, "buy", 100.0, 99.0, 1.00, 100.0)
    assert vol == pytest.approx(0.20)
    assert sl == 99.0, "the stop must not move while there is size left to cut"


def test_per_trade_the_cap_tightens_the_stop_rather_than_refusing_the_trade():
    """Live: the budget that will not pay for 0.01 pulls the stop in.

    A ceiling nothing can reach is an off switch nobody asked for.
    """
    bt = Backtester()
    vol, sl = bt._apply_money_cap(_cap(scope="trade"), 0.50, "buy", 100.0, 99.0, 1.00, 100.0)
    assert vol == 0.01
    # 0.01 lot at 100 per unit may travel 0.50 / (0.01 * 100) = 0.50
    assert sl == pytest.approx(99.5)


def test_per_lot_the_distance_comes_in_and_the_size_stays():
    """The cap scales with the volume, so no volume satisfies it."""
    bt = Backtester()
    vol, sl = bt._apply_money_cap(_cap(scope="lot"), 0.50, "buy", 100.0, 99.0, 1.00, 100.0)
    assert vol == 1.00
    assert sl == pytest.approx(99.5)


def test_a_sell_is_tightened_the_other_way():
    bt = Backtester()
    _vol, sl = bt._apply_money_cap(_cap(scope="trade"), 0.50, "sell", 100.0, 101.0, 1.00, 100.0)
    assert sl == pytest.approx(100.5)


def test_no_cap_means_no_rule_and_the_entry_is_left_alone():
    bt = Backtester()
    assert bt._apply_money_cap(_cap(), 0.0, "buy", 100.0, 99.0, 5.0, PV) == (5.0, 99.0)


def test_an_entry_with_no_stop_cannot_be_measured_and_is_left_alone():
    bt = Backtester()
    assert bt._apply_money_cap(_cap(), 10.0, "buy", 100.0, 100.0, 5.0, PV) == (5.0, 100.0)


# ----------------------------------------------------------- the plumbing

def test_the_desk_sends_its_money_card_into_the_replay():
    import inspect

    from aurion.runtime.trader import Trader

    assert "_money_state()" in inspect.getsource(Trader._run_backtest)


def test_the_replay_caps_the_money_before_the_prop_book_caps_the_lot():
    """Two ceilings, and the lower one has to be allowed to win."""
    import inspect

    # The sizing block was lifted out of _replay into _open_entry so
    # that an entry planted earlier and one taken at market go through
    # the same arithmetic.
    src = inspect.getsource(Backtester._open_entry)
    assert src.index("_apply_money_cap(") < src.index("book.cap_volume(")


def test_the_result_says_which_money_rule_sized_the_run():
    import inspect

    assert '"money": dict(cash)' in inspect.getsource(Backtester._replay)
