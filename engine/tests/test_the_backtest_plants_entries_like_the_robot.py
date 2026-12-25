"""Auto entry: the replay rests its orders at a level, as the desk does.

Six settings - the switch, zone depth, the ATR offset, the shelf life,
the confirmation mode and the drift guard - none of which reached the
replay. A desk that plants its entries at a level and fills only on
confirmation was replayed buying every signal at the close of the bar
it fired on: a different price, a different stop distance, a different
result. That is the whole reason the setting exists, so a report made
without it was measuring a robot nobody was running.

The three endings all have to be modelled or the setting looks free:
the plan fills at its own price, the plan expires unfilled (the trades
auto entry COSTS), or price runs so far past the level that the
original stop makes it a different trade (the drift guard).
"""
from __future__ import annotations

import inspect

import pytest

from aurion.backtest.engine import Backtester
from aurion.runtime import auto_entry as auto_entry_rules


def _rules(**cfg):
    return Backtester()._auto_entry_rules(cfg or None)


def _bars(prices, step=900):
    return [{"time": i * step, "open": p, "high": p + 0.5, "low": p - 0.5, "close": p}
            for i, p in enumerate(prices)]


# ------------------------------------------------------------- the card

def test_auto_entry_is_off_unless_the_desk_armed_it():
    assert Backtester()._auto_entry_rules(None)["enabled"] is False
    assert _rules(enabled=True)["enabled"] is True


def test_the_numbers_are_clamped_to_the_bands_the_desk_clamps_them_to():
    """A value that could never be set on the desk cannot be replayed."""
    wild = _rules(enabled=True, zone_depth=9, offset_atr=-3, max_drift=99,
                  expiry_minutes=999999)
    assert wild["zone_depth"] == 1.0
    assert wild["offset_atr"] == 0.0
    assert wild["max_drift"] == 5.0
    assert wild["expiry_minutes"] == 10080


def test_nonsense_values_fall_back_to_the_defaults():
    junk = _rules(enabled=True, zone_depth="deep", offset_atr=None,
                  expiry_minutes="soon", confirm="eventually")
    assert junk["zone_depth"] == pytest.approx(auto_entry_rules.DEFAULT_ZONE_DEPTH)
    assert junk["offset_atr"] == pytest.approx(auto_entry_rules.DEFAULT_OFFSET_ATR)
    assert junk["expiry_minutes"] == 120
    assert junk["confirm"] == "normal"


def test_the_confirmation_mode_is_carried_through():
    assert _rules(enabled=True, confirm="strict")["confirm"] == "strict"
    assert _rules(enabled=True, confirm="off")["confirm"] == "off"


# -------------------------------------------------------- planting a plan

def test_a_buy_is_rested_below_the_market_and_a_sell_above_it():
    bt = Backtester()
    gate = _rules(enabled=True, offset_atr=1.0)
    window = _bars([100 + i * 0.1 for i in range(40)])

    buy = bt._plan_entry(gate, {"sl": 95.0, "tp": 110.0}, "buy", 104.0, window, 10, 1.0)
    sell = bt._plan_entry(gate, {"sl": 112.0, "tp": 96.0}, "sell", 104.0, window, 10, 1.0)

    assert buy is not None and buy["price"] < 104.0
    assert sell is not None and sell["price"] > 104.0


def test_a_deeper_offset_rests_the_order_further_away():
    bt = Backtester()
    window = _bars([100 + i * 0.1 for i in range(40)])
    near = bt._plan_entry(_rules(enabled=True, offset_atr=0.5),
                          {"sl": 95.0, "tp": 110.0}, "buy", 104.0, window, 10, 1.0)
    far = bt._plan_entry(_rules(enabled=True, offset_atr=3.0),
                         {"sl": 95.0, "tp": 110.0}, "buy", 104.0, window, 10, 1.0)
    assert far["price"] < near["price"]


def test_no_better_price_means_the_market_order_the_strategy_asked_for():
    """None, not a refusal. Auto entry is a preference about HOW to
    enter, not a veto on entering."""
    bt = Backtester()
    flat = [{"time": i * 900, "open": 100, "high": 100, "low": 100, "close": 100}
            for i in range(40)]
    assert bt._plan_entry(_rules(enabled=True), {"sl": 95.0, "tp": 110.0},
                          "buy", 100.0, flat, 10, 1.0) is None


def test_the_plan_carries_its_own_stop_and_target():
    bt = Backtester()
    window = _bars([100 + i * 0.1 for i in range(40)])
    plan = bt._plan_entry(_rules(enabled=True, offset_atr=1.0),
                          {"sl": 95.0, "tp": 110.0, "confidence": 0.8},
                          "buy", 104.0, window, 10, 1.0)
    assert plan["payload"]["sl"] == pytest.approx(95.0)
    assert plan["payload"]["confidence"] == pytest.approx(0.8)
    assert plan["order_type"] == "buy_limit"


# ------------------------------------------------------- the three endings

def _parked(price=100.0, side="buy", since=0, sl=95.0):
    return {"buy|x": {"key": "buy|x", "side": side, "price": price, "since": since,
                      "form_factor": 1.0, "payload": {"sl": sl, "tp": 110.0}}}


def test_a_plan_that_is_never_confirmed_expires_and_is_counted():
    """The trades auto entry COSTS. A report that hid them would make
    the setting look free."""
    bt = Backtester()
    gate = _rules(enabled=True, expiry_minutes=60)   # 4 bars of M15
    window = _bars([100 + i * 0.1 for i in range(40)])
    parked, refused = _parked(since=0), {}

    bt._release_parked(parked, gate, window[-1], window, 2, refused)
    assert parked, "still inside its shelf life"

    bt._release_parked(parked, gate, window[-1], window, 20, refused)
    assert parked == {}
    assert refused["entry_expired"] == 1


def test_a_shelf_life_of_zero_never_expires():
    bt = Backtester()
    window = _bars([100 + i * 0.1 for i in range(40)])
    parked, refused = _parked(), {}
    bt._release_parked(parked, _rules(enabled=True, expiry_minutes=0),
                       window[-1], window, 9999, refused)
    assert refused.get("entry_expired", 0) == 0


def test_the_shelf_life_is_read_off_the_bars_not_the_timeframe_name():
    """A gapped series must not silently change how long a plan lives."""
    bt = Backtester()
    gate = {"expiry_minutes": 60}
    assert bt._expiry_bars(gate, _bars([1, 2, 3, 4], step=900)) == 4     # M15
    assert bt._expiry_bars(gate, _bars([1, 2, 3, 4], step=300)) == 12    # M5
    assert bt._expiry_bars(gate, _bars([1, 2, 3, 4], step=0)) == 0


def test_a_confirmed_plan_fills_at_its_own_price_not_the_market():
    """The whole point: the trade is taken at the level, which is a
    different price and a different stop distance from the close."""
    bt = Backtester()
    gate = _rules(enabled=True, confirm="off", expiry_minutes=0, max_drift=5.0)
    window = _bars([100 - i * 0.2 for i in range(20)])
    level = float(window[-1]["low"])
    parked = _parked(price=level)

    ready = bt._release_parked(parked, gate, window[-1], window, 5, {})
    assert len(ready) == 1
    assert ready[0]["price"] == pytest.approx(level)
    assert parked == {}, "a filled plan is no longer waiting"


def test_price_that_ran_far_past_the_level_is_no_longer_the_planned_trade():
    """The drift guard. Taking it late keeps the original stop: less
    reward, a nearer stop, and a quick exit straight back into the
    re-entry loop."""
    bt = Backtester()
    gate = _rules(enabled=True, confirm="off", expiry_minutes=0, max_drift=0.05)
    window = _bars([100 - i * 0.2 for i in range(20)])
    level = float(window[-1]["low"])
    parked, refused = _parked(price=level, sl=level - 1.0), {}
    # Price has run most of the way from the level to the stop before
    # the confirmation arrived - almost all of the intended risk is
    # already spent, and the reward with it.
    far = {**window[-1], "close": level - 0.9}

    assert bt._release_parked(parked, gate, far, window, 5, refused) == []
    assert refused["entry_drift"] == 1
    assert parked == {}


def test_a_stricter_confirmation_fills_no_more_often_than_a_looser_one():
    bt = Backtester()
    window = _bars([100 - i * 0.2 for i in range(20)])
    level = float(window[-1]["low"])
    loose = bt._release_parked(
        _parked(price=level), _rules(enabled=True, confirm="off", max_drift=5.0),
        window[-1], window, 5, {})
    strict = bt._release_parked(
        _parked(price=level), _rules(enabled=True, confirm="strict", max_drift=5.0),
        window[-1], window, 5, {})
    assert len(strict) <= len(loose)


# --------------------------------------------------------------- the wiring

def test_a_planted_entry_opens_through_the_same_sizing_as_a_market_one():
    """Two entry paths that size differently is how a replay starts
    disagreeing with itself."""
    src = inspect.getsource(Backtester._replay)
    assert src.count("self._open_entry(") == 2
    assert "_release_parked(" in src


def test_waiting_plans_have_first_claim_on_the_bar():
    """Live they were decided first; the strategy speaks after."""
    src = inspect.getsource(Backtester._replay)
    assert src.index("_release_parked(") < src.index("strategy.on_candle(")


def test_a_run_reports_its_auto_entry_card_and_what_is_still_waiting():
    src = inspect.getsource(Backtester._replay)
    assert '"auto_entry": dict(gate)' in src
    assert '"waiting_entries"' in src


def test_the_desk_sends_the_auto_entry_card_into_the_replay():
    from aurion.runtime.trader import Trader

    src = inspect.getsource(Trader._run_backtest)
    assert '"zone_depth"' in src and '"max_drift"' in src and '"expiry_minutes"' in src
