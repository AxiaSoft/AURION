"""The replay stands down, and gets out of trouble, the way the desk does.

Part of *"everything the live robot does with the robot settings must
happen in the backtest too, with nothing left out"*. Two rules here,
and they fail in opposite directions.

**The re-entry brakes** were half-applied, which is worse than absent:
the guard ran, but on reentry.py's own defaults rather than on the
trader's numbers. A desk set to stand down twelve bars after a loss
was replayed standing down three; the consecutive-loss brake - the one
that stops a bad morning becoming a bad day - never fired in a single
report; and the two separate switches, cooldown and the repeated-setup
guard, were both driven by smart_filters, so turning one off turned
neither off.

**The danger guard** was absent entirely. Live it is what gets a
position out before its stop does, so every report contained losses
the robot would have cut, taken at the full width of the stop.
"""
from __future__ import annotations

import pytest

from aurion.backtest.engine import Backtester
from aurion.backtest.robot import from_settings
from aurion.runtime import reentry as reentry_rules


def _rules(**reentry):
    return from_settings({
        "min_signal_quality": 0.0,
        "conviction": {"enabled": False},
        "smart_filters": True,
        "reentry": reentry,
    })


def _signal(price: float = 100.0) -> dict:
    return {"symbol": "EURUSD", "side": "buy", "price": price,
            "sl": price - 1, "tp": price + 2, "confidence": 0.8}


# --------------------------------------------------------- the stand-down

def test_with_cooldown_off_nothing_stands_down():
    rules = _rules(cooldown=False, loss_bars=99)
    rules.note_close(-10.0, bar_index=0, strategy="s")
    assert rules.allow(_signal(101), "buy", bar_index=1, strategy="s")[0] is True


def test_the_stand_down_lasts_the_number_of_bars_the_trader_set():
    """Not reentry.py's default of three - the desk's own number."""
    rules = _rules(cooldown=True, loss_bars=8, win_bars=1)
    rules.note_close(-10.0, bar_index=0, strategy="s")

    assert rules.allow(_signal(101), "buy", bar_index=8, strategy="s")[1] == "cooldown"
    assert rules.allow(_signal(102), "buy", bar_index=9, strategy="s")[0] is True


def test_a_win_and_a_loss_stand_down_for_different_lengths():
    win = _rules(cooldown=True, loss_bars=8, win_bars=2)
    win.note_close(50.0, bar_index=0, strategy="s")
    assert win.allow(_signal(101), "buy", bar_index=3, strategy="s")[0] is True

    loss = _rules(cooldown=True, loss_bars=8, win_bars=2)
    loss.note_close(-50.0, bar_index=0, strategy="s")
    assert loss.allow(_signal(101), "buy", bar_index=3, strategy="s")[1] == "cooldown"


def test_break_even_counts_as_a_loss():
    """A trade that closed flat confirmed nothing, and the setup that
    produced it is the one still sitting on the chart."""
    rules = _rules(cooldown=True, loss_bars=8, win_bars=1)
    rules.note_close(0.0, bar_index=0, strategy="s")
    assert rules.allow(_signal(101), "buy", bar_index=4, strategy="s")[1] == "cooldown"


def test_several_losses_in_a_row_stand_down_for_much_longer():
    """The brake that never fired once in any report before this."""
    rules = _rules(cooldown=True, loss_bars=2, win_bars=1, max_consecutive_losses=3)
    for n in range(3):
        rules.note_close(-10.0, bar_index=n, strategy="s")
    # Two bars would have been enough for a single loss; the streak
    # rule holds it for reentry.DEFAULT_LOSS_STREAK_BARS instead.
    assert rules.allow(_signal(101), "buy", bar_index=5, strategy="s")[1] == "cooldown"
    # The third loss closed on bar 2, and the bar the stand-down ends
    # on is still inside it.
    clear = 2 + reentry_rules.DEFAULT_LOSS_STREAK_BARS + 1
    assert rules.allow(_signal(102), "buy", bar_index=clear, strategy="s")[0] is True


def test_a_win_resets_the_streak():
    rules = _rules(cooldown=True, loss_bars=1, win_bars=0, max_consecutive_losses=2)
    rules.note_close(-10.0, bar_index=0, strategy="s")
    rules.note_close(10.0, bar_index=1, strategy="s")
    rules.note_close(-10.0, bar_index=2, strategy="s")
    assert rules.allow(_signal(101), "buy", bar_index=4, strategy="s")[0] is True


def test_the_streak_brake_is_off_when_the_trader_turns_it_off():
    rules = _rules(cooldown=True, loss_bars=1, win_bars=1, max_consecutive_losses=0)
    for n in range(6):
        rules.note_close(-10.0, bar_index=n, strategy="s")
    assert rules.allow(_signal(101), "buy", bar_index=7, strategy="s")[0] is True


# ------------------------------------------------- the repeated-setup guard

def test_the_same_setup_twice_running_is_refused_once_and_not_after_an_exit():
    """Live: the fingerprint guard is about one signal repeating itself,
    not about never trading the same setup twice. An exit clears it."""
    rules = _rules(cooldown=False)
    same = _signal(100.0)

    assert rules.allow(dict(same), "buy", bar_index=1, strategy="s")[0] is True
    assert rules.allow(dict(same), "buy", bar_index=2, strategy="s")[1] == "same_setup"

    rules.note_close(5.0, bar_index=3, strategy="s")
    assert rules.allow(dict(same), "buy", bar_index=4, strategy="s")[0] is True


def test_the_two_switches_are_separate():
    """Both used to be driven by smart_filters, so turning one off
    turned neither off."""
    guard_off = _rules(enabled=False, cooldown=True, loss_bars=5)
    same = _signal(100.0)
    guard_off.allow(dict(same), "buy", bar_index=1, strategy="s")
    assert guard_off.allow(dict(same), "buy", bar_index=2, strategy="s")[0] is True, \
        "the repeated-setup guard is off and should not refuse"

    guard_off.note_close(-1.0, bar_index=3, strategy="s")
    assert guard_off.allow(_signal(105), "buy", bar_index=4, strategy="s")[1] == "cooldown", \
        "cooldown is on and should still refuse"


def test_the_summary_says_which_brake_numbers_the_run_used():
    summary = _rules(cooldown=True, loss_bars=7, win_bars=2,
                     max_consecutive_losses=4).summary()["reentry"]
    assert summary == {"enabled": True, "cooldown": True, "loss_bars": 7,
                       "win_bars": 2, "max_consecutive_losses": 4}


# ---------------------------------------------------------- the danger guard

def test_the_guard_is_off_unless_the_desk_armed_it():
    assert Backtester()._danger_rules(None)["enabled"] is False
    assert Backtester()._danger_rules({"enabled": True})["enabled"] is True


def test_a_higher_sensitivity_fires_on_a_lower_score():
    """The live curve: sensitivity 90 fires on almost any warning sign,
    sensitivity 10 only on real danger."""
    jumpy = Backtester()._danger_rules({"enabled": True, "sensitivity": 90})
    calm = Backtester()._danger_rules({"enabled": True, "sensitivity": 10})
    assert jumpy["threshold"] < calm["threshold"]


def test_a_nonsense_sensitivity_lands_on_the_default():
    rules = Backtester()._danger_rules({"enabled": True, "sensitivity": "soon"})
    assert rules["sensitivity"] == 50
    assert rules["threshold"] == pytest.approx(50.0)


def test_the_replay_asks_the_guard_before_the_profit_rule():
    """Live order: the guard gets a position out of trouble first."""
    import inspect

    src = inspect.getsource(Backtester._replay)
    assert src.index("danger_rules.score_position(") < src.index("profit_rule.verdict(")


def test_the_guard_leaves_the_bar_a_position_opened_on_alone():
    """The replay's reading of the live grace period. A position judged
    on the tick it was placed is judged on the spread."""
    import inspect

    src = inspect.getsource(Backtester._replay)
    assert 'pos.get("time") != bar.get("time")' in src


def test_a_cut_position_says_why_and_how_badly():
    import inspect

    src = inspect.getsource(Backtester._replay)
    assert '"exit_reason": "danger"' in src and '"danger": round(' in src


def test_the_desk_sends_both_cards_into_the_replay():
    import inspect

    from aurion.runtime.trader import Trader

    assert "_danger_state()" in inspect.getsource(Trader._run_backtest)
    assert '"reentry"' in inspect.getsource(Trader._backtest_robot_settings)
