"""The day brake and the strategy form table.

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
    cfg = discipline.normalise({
        "daily_loss_pct": -4, "max_losses_in_row": 900,
        "cool_off_minutes": 0, "strategy_window": 1,
        "strategy_min_trades": 1, "strategy_pause_pf": 9,
    })
    assert cfg["daily_loss_pct"] == 0.0
    assert cfg["max_losses_in_row"] == 50
    assert cfg["cool_off_minutes"] == 1
    assert cfg["strategy_window"] == 5
    assert cfg["strategy_min_trades"] == 3
    assert cfg["strategy_pause_pf"] <= 2.0


def test_a_watch_bar_under_the_pause_bar_is_lifted():
    """Otherwise the table has no middle state and stands a strategy
    down with no warning."""
    cfg = discipline.normalise({"strategy_pause_pf": 1.2, "strategy_watch_pf": 0.5})
    assert cfg["strategy_watch_pf"] >= cfg["strategy_pause_pf"]


def test_nothing_is_on_by_surprise_but_the_defaults_are_sane():
    cfg = discipline.normalise(None)
    assert cfg["enabled"] is True
    assert 0 < cfg["daily_loss_pct"] <= 10
    assert cfg["max_losses_in_row"] >= 3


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


# ───────────────────────── the brake ─────────────────────────

def test_a_clear_day_lets_the_robot_trade():
    out = discipline.verdict(
        discipline.summarise([row(5)], today="2026-10-05", balance_start=1000), None)
    assert out["ok"] is True
    assert out["code"] == "clear"


def test_the_daily_loss_limit_stops_new_entries():
    day = discipline.summarise([row(-40)], today="2026-10-05", balance_start=1000)
    out = discipline.verdict(day, {"daily_loss_pct": 3})
    assert out["ok"] is False
    assert out["code"] == "day_loss"
    assert "3" in out["why"]


def test_the_daily_limit_carries_no_countdown():
    """It holds until the day turns over; a countdown would invite the
    trader to wait it out."""
    day = discipline.summarise([row(-40)], today="2026-10-05", balance_start=1000)
    out = discipline.verdict(day, {"daily_loss_pct": 3})
    assert out["until_minutes"] == 0.0


def test_a_profitable_day_never_trips_the_loss_limit():
    day = discipline.summarise([row(400)], today="2026-10-05", balance_start=1000)
    assert discipline.verdict(day, {"daily_loss_pct": 1})["ok"] is True


def test_a_losing_run_stands_the_robot_down_across_symbols():
    rows = [row(-1, strategy="a"), row(-1, strategy="b"), row(-1, strategy="c"), row(-1, strategy="d")]
    day = discipline.summarise(rows, today="2026-10-05", balance_start=100000)
    out = discipline.verdict(day, {"max_losses_in_row": 4})
    assert out["ok"] is False
    assert out["code"] == "loss_streak"


def test_the_stand_down_lifts_when_the_cool_off_has_run():
    rows = [row(-1) for _ in range(4)]
    day = discipline.summarise(rows, today="2026-10-05", balance_start=100000)
    cfg = {"max_losses_in_row": 4, "cool_off_minutes": 30}
    held = discipline.verdict(day, cfg, now_minutes=1000.0, held_since_minutes=995.0)
    assert held["ok"] is False
    assert 24 <= held["until_minutes"] <= 25
    freed = discipline.verdict(day, cfg, now_minutes=1031.0, held_since_minutes=1000.0)
    assert freed["ok"] is True
    assert freed["code"] == "cooled_off"


def test_switching_the_brake_off_says_so_rather_than_refusing():
    day = discipline.summarise([row(-400)], today="2026-10-05", balance_start=1000)
    out = discipline.verdict(day, {"enabled": False})
    assert out["ok"] is True
    assert out["code"] == "discipline_off"


def test_a_zero_limit_is_off_not_instant():
    day = discipline.summarise([row(-1)], today="2026-10-05", balance_start=1000)
    out = discipline.verdict(day, {"daily_loss_pct": 0, "max_losses_in_row": 0})
    assert out["ok"] is True


# ───────────────────────── the form table ─────────────────────────

def test_a_strategy_is_never_stood_down_on_a_small_sample():
    rows = [row(-10, strategy="fresh") for _ in range(4)]
    table = discipline.form(rows, None)
    assert table["fresh"]["state"] == "good"
    assert table["fresh"]["size_factor"] == 1.0


def test_a_bleeding_strategy_over_enough_trades_is_stood_down():
    rows = [row(-10, strategy="bad") for _ in range(9)] + [row(+10, strategy="bad")]
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["bad"]["state"] == "paused"
    assert table["bad"]["size_factor"] == 0.0
    assert table["bad"]["pf"] is not None and table["bad"]["pf"] < 0.6


def test_a_middling_strategy_is_watched_not_banned():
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
    assert table["was_good"]["state"] == "paused"


def test_each_strategy_is_judged_on_its_own_trades():
    rows = ([row(-10, strategy="bad") for _ in range(10)]
            + [row(+10, strategy="good") for _ in range(10)])
    table = discipline.form(rows, {"strategy_min_trades": 10})
    assert table["bad"]["state"] == "paused"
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
