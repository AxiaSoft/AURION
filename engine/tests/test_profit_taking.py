"""A winner closes itself - and a loser is never touched by this rule.

Automatic profit taking is the only rule in the runtime that ends a
position for a good reason, so the tests below care about two things
above all: that it fires where the trader said it should, and that it
cannot be talked into closing a trade that is down. Closing a loss is
the stop's job; a profit rule that could do it would be a second,
hidden stop-loss nobody configured.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from aurion.runtime import profit


# Five rungs with the halves counted, so 0.8 is exactly TP4 and the
# tests below are about the rule rather than about the snapping.
ON_TP = {"enabled": True, "mode": "tp", "target": 0.8, "steps": 5,
         "halves": True, "giveback": 0}
ON_R = {"enabled": True, "mode": "r", "target": 2.0, "giveback": 0}


# ------------------------------------------------------------- the target --

def test_a_share_of_the_take_profit_is_what_it_says():
    # 100 in, target 110: four fifths of the way is 108.
    assert not profit.verdict("buy", 100.0, 99.0, 110.0, 107.9, 0, ON_TP).close
    said = profit.verdict("buy", 100.0, 99.0, 110.0, 108.0, 0, ON_TP)
    assert said.close and said.code == "target"


def test_the_same_share_on_a_sell():
    assert not profit.verdict("sell", 100.0, 101.0, 90.0, 92.1, 0, ON_TP).close
    assert profit.verdict("sell", 100.0, 101.0, 90.0, 92.0, 0, ON_TP).close


def test_multiples_of_risk_work_without_any_take_profit():
    # 100 in, stop 98: one R is 2. Two R is 104, and there is no TP.
    assert not profit.verdict("buy", 100.0, 98.0, 0, 103.5, 0, ON_R).close
    said = profit.verdict("buy", 100.0, 98.0, 0, 104.0, 0, ON_R)
    assert said.close and said.code == "target"


def test_a_share_of_nothing_never_fires():
    # No take-profit on the ticket, so "80% of the way there" has no
    # meaning - and must not be read as "anywhere in profit".
    assert not profit.verdict("buy", 100.0, 98.0, 0, 140.0, 0, ON_TP).close


# ----------------------------------------------------------- the give-back --

def test_handing_back_the_best_profit_closes_the_trade():
    cfg = {"enabled": True, "mode": "tp", "target": 1.0, "giveback": 35, "arm_r": 0.5}
    # 100 in, stop 98 (R = 2), it reached 106 - best gain 6.
    # 35% of 6 is 2.1, so anything at or below 103.8 is a give-back.
    assert not profit.verdict("buy", 100.0, 98.0, 110.0, 104.5, 6.0, cfg).close
    said = profit.verdict("buy", 100.0, 98.0, 110.0, 103.8, 6.0, cfg)
    assert said.close and said.code == "giveback"


def test_the_give_back_stays_asleep_until_the_trade_has_made_something():
    cfg = {"enabled": True, "mode": "tp", "target": 1.0, "giveback": 35, "arm_r": 0.5}
    # R = 2, so the rule arms at a best gain of 1.0. Best here is 0.4:
    # noise, not a profit to protect.
    assert not profit.verdict("buy", 100.0, 98.0, 110.0, 100.01, 0.4, cfg).close


def test_a_zero_give_back_switches_that_half_off():
    cfg = {"enabled": True, "mode": "tp", "target": 1.0, "giveback": 0}
    assert not profit.verdict("buy", 100.0, 98.0, 110.0, 100.01, 9.0, cfg).close


def test_the_best_is_carried_forward_for_the_caller():
    said = profit.verdict("buy", 100.0, 98.0, 110.0, 105.0, 3.0, ON_TP)
    assert said.best == 5.0  # now beats the remembered peak
    said = profit.verdict("buy", 100.0, 98.0, 110.0, 101.0, 7.0, ON_TP)
    assert said.best == 7.0  # the peak stands


# ------------------------------------------------------------ what it won't --

def test_it_never_closes_a_losing_position():
    cfg = {"enabled": True, "mode": "tp", "target": 0.1, "giveback": 1, "arm_r": 0}
    for price in (99.9, 95.0, 50.0):
        assert not profit.verdict("buy", 100.0, 98.0, 110.0, price, 8.0, cfg).close
    for price in (100.1, 120.0):
        assert not profit.verdict("sell", 100.0, 102.0, 90.0, price, 8.0, cfg).close


def test_switched_off_means_switched_off():
    off = dict(ON_TP, enabled=False)
    assert not profit.verdict("buy", 100.0, 98.0, 110.0, 109.9, 9.0, off).close
    assert not profit.verdict("buy", 100.0, 98.0, 110.0, 101.0, 9.0, dict(off, giveback=10)).close


# ------------------------------------------------------------- the settings --

def test_nothing_arrives_switched_on():
    assert profit.normalise(None)["enabled"] is False


def test_out_of_range_numbers_are_brought_into_range():
    wild = profit.normalise({"mode": "tp", "target": 4, "giveback": 500, "arm_r": -3})
    assert wild["target"] == 1.0
    assert wild["giveback"] == 90.0
    assert wild["arm_r"] == 0.0
    # Brought into range, then onto the nearest rung: a tenth of the
    # way is below TP0.5, which on three rungs is a sixth.
    assert profit.normalise({"mode": "tp", "target": 0.01})["target"] == 0.167
    assert profit.normalise({"mode": "r", "target": 999})["target"] == 20.0
    assert profit.normalise({"mode": "r", "target": 0.01})["target"] == 0.2


def test_junk_falls_back_to_the_defaults():
    for junk in (None, "", 7, [], {"mode": "sideways", "target": "soon"}):
        out = profit.normalise(junk)
        assert out["mode"] in profit.MODES
        assert isinstance(out["target"], float)


# ------------------------------------------------------------ the half-TPs --
#
# Asked for as "count the half-TPs too": TP0.5 and TP1.5 are places to
# act, not just TP1 and TP2. The ladder is shared with the risk-free
# stop (stops.ladder_steps) so that "closed at TP1.5" and "the stop
# reached TP1.5" name the same price.

def test_the_ladder_has_a_rung_between_every_pair():
    assert [r["label"] for r in profit.rungs(3, halves=True)] == [
        "TP0.5", "TP1", "TP1.5", "TP2", "TP2.5", "TP3"]
    assert [r["label"] for r in profit.rungs(3, halves=False)] == ["TP1", "TP2", "TP3"]


def test_a_half_rung_is_halfway_to_the_whole_one():
    rung = {r["label"]: r["fraction"] for r in profit.rungs(2, halves=True)}
    assert rung["TP0.5"] == 0.25
    assert rung["TP1"] == 0.5
    assert rung["TP1.5"] == 0.75


def test_the_target_lands_on_a_rung_that_has_a_name():
    # 0.8 of the way, on a three-rung ladder with halves, is TP2.5.
    out = profit.normalise({"mode": "tp", "target": 0.8, "steps": 3, "halves": True})
    assert out["target"] == 0.833
    assert profit.rung_of(out["target"], 3, True) == "TP2.5"
    # Without the halves the same request lands on TP2.
    out = profit.normalise({"mode": "tp", "target": 0.8, "steps": 3, "halves": False})
    assert out["target"] == 0.667
    assert profit.rung_of(out["target"], 3, False) == "TP2"


def test_closing_at_a_half_rung_fires_where_the_half_rung_is():
    # Two rungs with halves: TP1.5 is three quarters of the way.
    cfg = {"enabled": True, "mode": "tp", "target": 0.75, "steps": 2,
           "halves": True, "giveback": 0}
    assert profit.normalise(cfg)["target"] == 0.75
    # 100 in, target 120: three quarters of the way is 115.
    assert not profit.verdict("buy", 100.0, 98.0, 120.0, 114.9, 0, cfg).close
    said = profit.verdict("buy", 100.0, 98.0, 120.0, 115.0, 0, cfg)
    assert said.close and "TP1.5" in said.why


def test_the_rungs_are_the_same_ones_the_stop_climbs():
    from aurion.runtime import stops

    for steps in (1, 2, 3, 5):
        for halves in (False, True):
            assert [r["step"] for r in profit.rungs(steps, halves)] == \
                stops.ladder_steps(steps, halves)
