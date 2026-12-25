"""The backtest decides with the robot's own settings.

Reported: *"every robot setting should affect the backtest too. I
changed the settings and the equity curve showed the same thing - the
backtest did not run according to the robot's settings."*

It did not. The replay was handed the lot rule, the open-trade ceiling
and the prop profile, and nothing else: the conviction floor, the
quality floor and the re-entry brakes were live-only. A trader could
move the floor from 0.55 to 0.90, run a backtest, and measure a robot
nobody was running - which is worse than having no backtest, because
it is a measurement of the wrong thing presented as the right one.

Run from engine/:
    python3 -m pytest tests/test_backtest_uses_robot_settings.py -q
"""
from __future__ import annotations

import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.backtest.engine import Backtester            # noqa: E402
from aurion.backtest.robot import RobotRules, from_settings  # noqa: E402


class Always:
    """A strategy that always wants in, so the only thing that can
    refuse an entry is the robot's own settings."""

    name = "always"
    learns = False

    def __init__(self, confidence: float = 0.6) -> None:
        self.confidence = confidence

    def on_start(self, ctx) -> None:        # pragma: no cover - lifecycle
        return None

    def on_candle(self, ctx):
        bar = ctx.candles[-1]
        close = float(bar["close"])
        return {"action": "buy", "confidence": self.confidence,
                "sl": close * 0.995, "tp": close * 1.005}


def _bars(n: int = 400, seed: int = 7):
    random.seed(seed)
    out = []
    price = 100.0
    for i in range(n):
        price *= 1.0 + random.uniform(-0.004, 0.0042)
        out.append({
            "time": f"2026-01-01T{i // 60:02d}:{i % 60:02d}:00Z",
            "open": price, "high": price * 1.002,
            "low": price * 0.998, "close": price, "volume": 10,
        })
    return out


def _run(**robot):
    return Backtester().run(
        Always(), _bars(), "EURUSD", "M1", 10_000.0, 1.0, 80,
        max_open=3, robot=(robot or None),
    )


# ----------------------------------------------------------------------
# the report itself
# ----------------------------------------------------------------------

def test_a_higher_floor_changes_the_result():
    """The whole complaint, as one assertion."""
    loose = _run(min_signal_quality=0.0, conviction={"min_score": 0.1}, smart_filters=False)
    tight = _run(min_signal_quality=0.9, conviction={"min_score": 0.9}, smart_filters=False)
    assert len(loose["trades"]) > 0
    assert len(tight["trades"]) < len(loose["trades"])
    assert loose["equity_curve"][-1] != tight["equity_curve"][-1]


def test_the_quality_floor_refuses_and_says_so():
    out = _run(min_signal_quality=0.9, smart_filters=False)
    assert out["trades"] == []
    assert out["robot"]["refusals"]["low_quality"] > 0


def test_the_conviction_floor_refuses_separately_from_the_quality_floor():
    out = _run(min_signal_quality=0.0, conviction={"min_score": 0.95}, smart_filters=False)
    assert out["robot"]["refusals"].get("low_conviction", 0) > 0
    assert out["robot"]["refusals"].get("low_quality", 0) == 0


def test_confirm_bars_is_measured_over_consecutive_bars():
    """A replay can model this exactly: the bars ARE the clock."""
    one = _run(conviction={"confirm_bars": 1, "min_score": 0.1}, smart_filters=False)
    four = _run(conviction={"confirm_bars": 4, "min_score": 0.1}, smart_filters=False)
    assert len(four["trades"]) <= len(one["trades"])
    assert four["robot"]["refusals"].get("not_confirmed", 0) > 0


def test_the_re_entry_brakes_apply_too():
    """And they apply only when the desk has them switched on.

    This used to compare smart_filters alone, because the replay drove
    BOTH brakes from that one flag. Live they are two switches -
    reentry_guard for the repeated-setup fingerprint and
    cooldown_enabled for the stand-down - and cooldown is off by
    default, so a replay that stood down anyway was refusing entries
    the live robot would have taken.
    """
    off = _run(min_signal_quality=0.0, conviction={"min_score": 0.1}, smart_filters=False)
    on = _run(min_signal_quality=0.0, conviction={"min_score": 0.1}, smart_filters=True,
              reentry={"enabled": True, "cooldown": True, "loss_bars": 5, "win_bars": 2})
    assert len(on["trades"]) < len(off["trades"])
    refused = on["robot"]["refusals"]
    assert refused.get("cooldown", 0) + refused.get("same_setup", 0) > 0


def test_the_stand_down_is_not_applied_when_the_desk_has_it_switched_off():
    """Cooldown is off by default live, and must be off here too."""
    out = _run(min_signal_quality=0.0, conviction={"min_score": 0.1}, smart_filters=True)
    assert out["robot"]["refusals"].get("cooldown", 0) == 0


def test_the_run_reports_which_settings_it_used():
    """"It used your settings" is an assertion until the result says
    which ones - the same reason the lot mode is reported."""
    out = _run(min_signal_quality=0.4, conviction={"min_score": 0.7, "confirm_bars": 2})
    rb = out["robot"]
    assert rb["min_quality"] == pytest.approx(0.4)
    assert rb["conviction"]["min_score"] == pytest.approx(0.7)
    assert rb["conviction"]["confirm_bars"] == 2
    assert rb["smart_filters"] is True


def test_a_run_with_no_robot_settings_is_unchanged():
    """The old call signature still means the old behaviour: no block
    in the result at all, rather than one reporting zeroes."""
    out = Backtester().run(Always(), _bars(), "EURUSD", "M1", 10_000.0, 1.0, 80, max_open=3)
    assert "robot" not in out
    assert len(out["trades"]) > 0


def test_a_signal_with_no_confidence_is_not_judged_on_an_invented_one():
    """Live, a score of None means nothing had an opinion and the
    strategy's own gates stand. Inventing a zero here would silently
    refuse every strategy that does not publish a confidence."""
    class Quiet(Always):
        def on_candle(self, ctx):
            out = super().on_candle(ctx)
            out.pop("confidence")
            return out

    result = Backtester().run(
        Quiet(), _bars(), "EURUSD", "M1", 10_000.0, 1.0, 80, max_open=3,
        robot={"min_signal_quality": 0.9, "conviction": {"min_score": 0.9},
               "smart_filters": False},
    )
    assert len(result["trades"]) > 0
    assert result["robot"]["refusals"].get("low_quality", 0) == 0


# ----------------------------------------------------------------------
# the rules object on its own
# ----------------------------------------------------------------------

def test_a_missing_setting_means_the_live_default_not_off():
    """A backtest that quietly dropped a rule because the caller forgot
    to pass it would reproduce the very fault this fixes."""
    rules = from_settings({})
    assert rules.smart_filters is True
    assert rules.conviction["min_score"] > 0
    assert rules.enabled is True


def test_the_form_table_is_built_from_the_runs_own_closed_trades():
    rules = RobotRules(conviction={"min_score": 0.0}, smart_filters=False)
    for i in range(12):
        rules.note_close(-10.0, bar_index=i, strategy="bleeder")
    ok, code, factor = rules.allow({"confidence": 0.9}, "buy", bar_index=99, strategy="bleeder")
    assert ok is True, f"the form table refused a trade ({code})"
    assert 0.0 < factor < 1.0, "a strategy bleeding inside the run should go in smaller"


def test_nothing_in_the_form_table_can_refuse_an_entry():
    rules = RobotRules(conviction={"min_score": 0.0}, smart_filters=False)
    for i in range(40):
        rules.note_close(-100.0, bar_index=i, strategy="awful")
    ok, _code, factor = rules.allow({"confidence": 0.9}, "buy", bar_index=500, strategy="awful")
    assert ok is True
    assert factor > 0.0


def test_the_chase_rule_is_not_pretended_to_have_been_checked():
    """In a replay the signal price and the market price are the same
    number by construction; applying the rule would always pass and
    saying it was checked would be theatre."""
    src = (Path(__file__).resolve().parents[1]
           / "aurion" / "backtest" / "robot.py").read_text(encoding="utf-8")
    assert "market_price" not in src.split("def allow")[1].split("def summary")[0]
    assert "chase" in src.lower(), "and the reason is written down"


def test_disabled_rules_change_nothing():
    rules = RobotRules(min_quality=0.99, conviction={"min_score": 0.99}, enabled=False)
    ok, code, factor = rules.allow({"confidence": 0.0}, "buy", bar_index=1)
    assert (ok, code, factor) == (True, "", 1.0)


if __name__ == "__main__":       # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-q"]))
