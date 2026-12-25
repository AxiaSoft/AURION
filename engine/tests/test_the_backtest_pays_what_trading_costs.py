"""The replay pays the spread, the commission and the swap.

Asked for in one sentence: *"if the real robot uses it, put it in the
backtest too."* That sentence is the whole specification, and it is
stronger than "subtract some money at the end", because the live robot
does not only PAY the spread - it DECIDES with it:

    risk.protective_distance   floors the protective stop at
                               STOP_SPREAD_MULT * spread
    trader._size_for_budget    floors the stop distance at
                               max(spread, spec.min_stop_distance)
    stops.breakeven_target     derives the lock from the spread when
                               no lock in points was set
    trader._trail              moves the stop only in steps of at
                               least spread * 0.5

A replay that charged the spread as money but placed stops as though
it were zero would report trades that the live engine would never have
sent. So the spread is wired into both halves, and these tests pin
both halves.

Commission and swap are different in kind and are treated differently
on purpose: nothing live CHOOSES anything because of them. They appear
only in realised money - the reconciler folds them into `net` and
discipline judges on that net. In the replay they are money and
nothing else.

Every cost defaults to ZERO. There is no cost data inside a candle, so
a default of anything else would be an assumption printed as a result,
and a trader who leaves the card empty must get exactly the costless
run they got before.
"""
from __future__ import annotations

from typing import Any

from aurion.backtest.engine import Backtester


PV = 1.0  # one unit of price is one unit of money per lot


def bars(n: int = 200, start: float = 1000.0, drift: float = 0.01,
         per_day: int = 10_000) -> list[dict[str, Any]]:
    """A gently rising series, one bar a minute by default.

    `per_day` bars share a date; above that the date rolls over, which
    is how the swap tests buy themselves a night without inventing a
    separate fixture.
    """
    out = []
    for i in range(n):
        mid = start + i * drift
        day = 1 + i // per_day
        out.append({
            "time": f"2026-01-{day:02d}T{(i % per_day) // 60:02d}:{i % 60:02d}:00",
            "open": round(mid, 4),
            "high": round(mid + 0.5, 4),
            "low": round(mid - 0.5, 4),
            "close": round(mid, 4),
            "volume": 1,
        })
    return out


class Once:
    """Opens one long and closes it later. Deliberately boring: these
    tests are about what the run CHARGES, so the trade must be the same
    trade every time."""

    name = "once"
    params: dict[str, Any] = {}

    def __init__(self, open_at: int = 100, close_at: int = 140) -> None:
        self.open_at, self.close_at = open_at, close_at

    def on_start(self, ctx) -> None:
        return None

    def on_candle(self, ctx):
        n = len(ctx.candles)
        close = float(ctx.candles[-1]["close"])
        if n == self.open_at:
            return {"action": "buy", "volume": 1.0, "sl": close - 500, "tp": close + 500}
        if n == self.close_at:
            return {"action": "close", "reason": "stub-close"}
        return None


def run(strategy, data=None, **kw) -> dict[str, Any]:
    return Backtester().run(
        strategy, data or bars(), "XAUUSD", "M1", 10_000.0, PV, 80, None, None, **kw)


# ------------------------------------------------------- reading the card

def test_no_card_at_all_charges_nothing():
    """The run a trader got before this existed, unchanged."""
    fees = Backtester()._cost_rules(None)
    assert fees == {"spread": 0.0, "commission": 0.0, "swap_long": 0.0, "swap_short": 0.0}


def test_the_card_survives_junk():
    fees = Backtester()._cost_rules(
        {"spread": "0.5", "commission": None, "swap_long": "nonsense", "swap_short": ""})
    assert fees["spread"] == 0.5
    assert fees["commission"] == 0.0
    assert fees["swap_long"] == 0.0
    assert fees["swap_short"] == 0.0


def test_a_negative_spread_or_commission_cannot_pay_the_trader():
    """Both are costs by definition. A negative one would be a broker
    handing money back on every round turn, which is not a thing to
    model quietly."""
    fees = Backtester()._cost_rules({"spread": -1.0, "commission": -5.0})
    assert fees["spread"] == 0.0
    assert fees["commission"] == 0.0


def test_swap_keeps_its_sign():
    """Most pairs pay on one side and charge on the other. Forcing this
    positive would turn a credit into a cost and quietly worsen every
    long-held trade."""
    fees = Backtester()._cost_rules({"swap_long": -2.5, "swap_short": 1.75})
    assert fees["swap_long"] == -2.5
    assert fees["swap_short"] == 1.75


# ------------------------------------------------------------ the charges

def _pos(**kw):
    base = {"type": "buy", "volume": 1.0, "entry": 1000.0, "time": "2026-01-01T00:00:00"}
    base.update(kw)
    return base


def test_the_spread_is_paid_once_for_the_round_turn():
    """Crossed on the way in and on the way out; charging it twice
    would double a cost the trader can check against their broker."""
    bt = Backtester()
    charge = bt._charges(_pos(), None, {"spread": 0.4}, PV)
    assert charge == 0.4 * 1.0 * PV


def test_commission_scales_with_the_lot():
    bt = Backtester()
    one = bt._charges(_pos(volume=1.0), None, {"commission": 7.0}, PV)
    two = bt._charges(_pos(volume=2.0), None, {"commission": 7.0}, PV)
    assert one == 7.0
    assert two == 14.0


def test_a_trade_closed_the_same_day_pays_no_swap():
    bt = Backtester()
    same = {"time": "2026-01-01T23:59:00"}
    assert bt._charges(_pos(), same, {"swap_long": -3.0}, PV) == 0.0


def test_swap_is_charged_per_night_held():
    bt = Backtester()
    later = {"time": "2026-01-04T00:00:00"}
    # Three date changes, a three dollar nightly charge, one lot.
    assert bt._charges(_pos(), later, {"swap_long": -3.0}, PV) == 9.0


def test_a_swap_credit_reduces_the_bill():
    bt = Backtester()
    later = {"time": "2026-01-03T00:00:00"}
    assert bt._charges(_pos(), later, {"swap_long": 2.0}, PV) == -4.0


def test_the_two_sides_take_their_own_swap():
    bt = Backtester()
    later = {"time": "2026-01-02T00:00:00"}
    card = {"swap_long": -1.0, "swap_short": 4.0}
    assert bt._charges(_pos(type="buy"), later, card, PV) == 1.0
    assert bt._charges(_pos(type="sell"), later, card, PV) == -4.0


def test_an_unreadable_time_costs_no_swap_rather_than_a_guess():
    bt = Backtester()
    assert bt._nights(_pos(time="not a date"), {"time": "2026-01-05T00:00:00"}) == 0


# ------------------------------------------------- the money in the report

def test_a_costless_run_is_exactly_the_run_it_always_was():
    plain = run(Once())
    zeroed = run(Once(), costs={"spread": 0, "commission": 0, "swap_long": 0, "swap_short": 0})
    assert plain["ok"] and zeroed["ok"]
    assert [t["profit"] for t in plain["trades"]] == [t["profit"] for t in zeroed["trades"]]
    assert plain["metrics"]["final_equity"] == zeroed["metrics"]["final_equity"]


def test_costs_come_out_of_the_result():
    """A report has to be readable on its own. Two runs of the same
    strategy over the same period that disagree are only explicable if
    the costs they were charged travel with them."""
    res = run(Once(), costs={"spread": 0.3, "commission": 5.0})
    assert res["costs"]["spread"] == 0.3
    assert res["costs"]["commission"] == 5.0


def test_commission_actually_leaves_the_account():
    free = run(Once())
    paid = run(Once(), costs={"commission": 25.0})
    assert len(free["trades"]) == len(paid["trades"]) == 1
    assert paid["trades"][0]["profit"] < free["trades"][0]["profit"]
    # One lot, one round turn, twenty-five dollars.
    assert round(free["trades"][0]["profit"] - paid["trades"][0]["profit"], 6) == 25.0


def test_a_held_position_pays_its_nights():
    """Bars one a minute would never cross midnight in a 200 bar run, so
    the fixture is told to roll the date every 50 bars."""
    overnight = bars(per_day=50)
    free = run(Once(), overnight)
    paid = run(Once(), overnight, costs={"swap_long": -4.0})
    assert paid["trades"][0]["profit"] < free["trades"][0]["profit"]


def test_the_costs_reach_the_equity_curve_and_not_just_the_rows():
    """The curve is what the trader looks at. A cost taken off the trade
    rows but not out of the equity would make the two disagree."""
    free = run(Once())
    paid = run(Once(), costs={"commission": 25.0})
    assert paid["metrics"]["final_equity"] < free["metrics"]["final_equity"]


# ------------------------------------------- the spread as a decision input

def test_the_money_cap_will_not_tighten_a_stop_inside_the_spread():
    """The cap's last resort pulls the stop in until the smallest lot
    fits the budget. Without a floor it can pull it closer than the
    spread, which is a trade stopped out on its own entry tick - a
    loss the live engine would never have taken, reported as one it
    would."""
    rules = Backtester()._money_rules({"mode": "fixed", "max_loss_per_lot": 1.0, "scope": "trade"})
    _, stop = Backtester()._apply_money_cap(
        rules, 1.0, "buy", 1000.0, 900.0, 0.01, 100.0, floor=2.0)
    assert round(1000.0 - stop, 6) >= 2.0


def test_without_a_spread_the_cap_behaves_exactly_as_before():
    rules = Backtester()._money_rules({"mode": "fixed", "max_loss_per_lot": 1.0, "scope": "trade"})
    before = Backtester()._apply_money_cap(rules, 1.0, "buy", 1000.0, 900.0, 0.01, 100.0)
    after = Backtester()._apply_money_cap(
        rules, 1.0, "buy", 1000.0, 900.0, 0.01, 100.0, floor=0.0)
    assert before == after


def test_a_short_gets_its_floor_on_the_other_side():
    rules = Backtester()._money_rules({"mode": "fixed", "max_loss_per_lot": 1.0, "scope": "trade"})
    _, stop = Backtester()._apply_money_cap(
        rules, 1.0, "sell", 1000.0, 1100.0, 0.01, 100.0, floor=2.0)
    assert round(stop - 1000.0, 6) >= 2.0


def test_the_spread_reaches_the_auto_entry_planner():
    """plan_entry is given a bid and an ask live. Handed one price
    twice it has no scale on which to judge "too close to rest an
    order", so the replay rested orders a tick off the market that the
    live desk would have taken at market instead."""
    gate = Backtester()._auto_entry_rules({"enabled": True, "spread": 0.8})
    assert gate["spread"] == 0.8


def test_the_planner_spread_defaults_to_nothing():
    gate = Backtester()._auto_entry_rules({"enabled": True})
    assert gate["spread"] == 0.0
