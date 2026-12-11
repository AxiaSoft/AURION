"""The strategy form table: a record read as evidence, never as a brake.

Run from engine/:  python3 -m pytest tests/test_discipline.py -q
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.runtime import discipline  # noqa: E402


def row(net, *, strategy="ema_rsi", day="2026-10-05", at="10:00:00"):
    return {"net": net, "strategy": strategy, "time": f"{day}T{at}Z", "profit": net}


# ───────────────────────── settings ─────────────────────────

def test_normalise_clamps_a_hand_edited_config():
    cfg = discipline.normalise({"strategy_window": 1, "strategy_min_trades": 1})
    assert cfg["strategy_window"] == 5
    assert cfg["strategy_min_trades"] == 3


def test_there_is_no_brake_left_to_configure():
    """Taken out at the trader's word: the losing day was their example
    of a bad outcome, not a rule they wanted obeyed."""
    cfg = discipline.normalise(None)
    for gone in ("daily_loss_pct", "max_losses_in_row", "cool_off_minutes"):
        assert gone not in cfg
    assert not hasattr(discipline, "verdict")


def test_the_defaults_are_sane():
    cfg = discipline.normalise(None)
    assert cfg["enabled"] is True
    assert cfg["strategy_window"] >= 10
    assert cfg["strategy_min_trades"] >= 5


# ───────────────────────── the day ─────────────────────────

def test_only_todays_closed_trades_count():
    rows = [row(-10, day="2026-10-04"), row(-10, day="2026-10-05"), row(5, day="2026-10-05")]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["trades"] == 2
    assert out["net"] == -5.0


def test_a_trade_with_no_timestamp_is_dropped_rather_than_counted():
    """Yesterday's loss must not be able to trip today's brake."""
    rows = [{"net": -50, "strategy": "x"}, row(-10)]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["trades"] == 1


def test_net_uses_swap_and_commission_when_there_is_no_net_field():
    rows = [{"profit": 10, "swap": -2, "commission": -3, "time": "2026-10-05T10:00:00Z"}]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["net"] == 5.0


def test_the_streak_is_the_run_happening_now_not_the_worst_of_the_day():
    rows = [row(-1, at="09:00:00"), row(-1, at="09:10:00"), row(-1, at="09:20:00"),
            row(+5, at="10:00:00"), row(-1, at="10:10:00")]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["losses_in_row"] == 1


def test_a_scratch_trade_breaks_nothing_and_confirms_nothing():
    rows = [row(-1, at="09:00:00"), row(0, at="09:30:00"), row(-1, at="10:00:00")]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["losses_in_row"] == 2


def test_the_loss_percentage_is_measured_against_the_days_opening_balance():
    rows = [row(-30)]
    out = discipline.summarise(rows, today="2026-10-05", balance_start=1000)
    assert out["loss_pct"] == 3.0


# ───────────────────── the record as evidence ─────────────────────

def test_a_record_with_too_few_trades_casts_no_vote():
    """None is NO VOTE, and that is the important half: a guess dressed
    as a number would dilute every other read."""
    assert discipline.edge_of(2.0, enough=False) is None
    assert discipline.edge_of(None, enough=True) is None


def test_break_even_is_neither_for_nor_against():
    assert discipline.edge_of(1.0) == 0.5


def test_a_paying_record_votes_for_the_trade_and_a_bleeding_one_against():
    assert discipline.edge_of(2.0) > 0.5
    assert discipline.edge_of(0.5) < 0.5


def test_a_small_sample_being_loud_is_not_six_times_the_evidence():
    """A profit factor of six over twenty trades is one good run."""
    assert discipline.edge_of(6.0) <= 1.0
    assert discipline.edge_of(50.0) == discipline.edge_of(4.0)


def test_the_vote_stays_inside_nought_and_one():
    for pf in (0.0, 0.01, 0.5, 1.0, 3.0, 99.0):
        value = discipline.edge_of(pf)
        assert 0.0 <= value <= 1.0


# ───────────────────────── the form table ─────────────────────────

def test_a_small_sample_changes_nothing_at_all():
    rows = [row(-10, strategy="fresh") for _ in range(4)]
    table = discipline.form(rows, None)
    assert table["fresh"]["state"] == "good"
    assert table["fresh"]["size_factor"] == 1.0
    assert table["fresh"]["edge"] is None


def test_a_bleeding_strategy_is_taken_smaller_never_refused():
    """The correction: no strategy is ever stood down."""
    rows = [row(-10, strategy="bad") for _ in range(9)] + [row(+10, strategy="bad")]
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["bad"]["state"] == "watch"
    assert table["bad"]["size_factor"] > 0.0
    assert table["bad"]["floor_bump"] > 0.0
    assert table["bad"]["edge"] < 0.5


def test_no_state_in_the_table_can_ever_refuse_a_trade():
    rows = ([row(-100, strategy="awful") for _ in range(30)]
            + [row(+1, strategy="awful")])
    table = discipline.form(rows, {"strategy_min_trades": 5})
    assert table["awful"]["size_factor"] > 0.0
    assert table["awful"]["state"] != "paused"


def test_a_middling_strategy_is_watched_never_banned():
    rows = ([row(-10, strategy="mid") for _ in range(5)]
            + [row(+9, strategy="mid") for _ in range(5)])
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["mid"]["state"] == "watch"
    assert 0 < table["mid"]["size_factor"] < 1.0
    assert table["mid"]["floor_bump"] > 0


def test_a_winning_strategy_is_left_alone():
    rows = [row(+10, strategy="good") for _ in range(9)] + [row(-1, strategy="good")]
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["good"]["state"] == "good"
    assert table["good"]["size_factor"] == 1.0
    assert table["good"]["floor_bump"] == 0.0


def test_no_losses_at_all_is_not_an_infinite_profit_factor():
    rows = [row(+10, strategy="lucky") for _ in range(12)]
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["lucky"]["pf"] is None
    assert table["lucky"]["state"] == "good"


def test_only_the_recent_window_counts():
    """A strategy that was excellent for a month and has been wrong all
    week is wrong all week."""
    rows = ([row(+100, strategy="was_good") for _ in range(40)]
            + [row(-100, strategy="was_good") for _ in range(10)])
    table = discipline.form(rows, {"strategy_window": 10, "strategy_min_trades": 10})
    assert table["was_good"]["trades"] == 10
    assert table["was_good"]["state"] == "watch"
    assert table["was_good"]["edge"] < 0.5


def test_each_strategy_is_judged_on_its_own_trades():
    rows = ([row(-10, strategy="bad") for _ in range(10)]
            + [row(+10, strategy="good") for _ in range(10)])
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["bad"]["state"] == "watch"
    assert table["good"]["state"] == "good"


def test_an_unknown_strategy_trades_at_full_size():
    assert discipline.form_for({}, "never_seen")["size_factor"] == 1.0
    assert discipline.form_for({}, "never_seen")["state"] == "good"


def test_the_form_only_ever_raises_the_conviction_floor():
    base = {"min_score": 0.55}
    watched = discipline.apply_form(base, {"floor_bump": 0.08})
    assert abs(watched["min_score"] - 0.63) < 1e-9
    assert discipline.apply_form(base, {"floor_bump": 0.0})["min_score"] == 0.55
    assert discipline.apply_form(base, {"floor_bump": -0.5})["min_score"] == 0.55


def test_the_raised_floor_stays_inside_the_approval_stages_own_bounds():
    out = discipline.apply_form({"min_score": 0.94}, {"floor_bump": 0.5})
    assert out["min_score"] <= 0.95


def test_apply_form_does_not_mutate_the_settings_it_was_given():
    base = {"min_score": 0.55}
    discipline.apply_form(base, {"floor_bump": 0.2})
    assert base["min_score"] == 0.55
