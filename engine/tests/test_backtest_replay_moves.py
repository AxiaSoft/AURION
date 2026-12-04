"""The replay has to be visible while it runs.

Reported in these words: "I run a backtest and it stops moving; when I
cancel it, some results come out." Nothing was stuck. The replay
reported itself every ``total // 50`` bars - two per cent of the WORK,
not of the time - and the robot asks the model for a read on every
bar, so on a real window that is minutes of wall clock with nothing
sent to the desk. The trader saw a progress bar on zero and an empty
chart, and cancelling was the only thing that produced output.

Source-level, deliberately: the replay loop cannot be driven here
without numpy and a terminal, and what went wrong was not a value but
the UNIT - bars where seconds belong.
"""

from __future__ import annotations

import re
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1] / "aurion/backtest/engine.py"
TRADER = Path(__file__).resolve().parents[1] / "aurion/runtime/trader.py"


def _replay_loop() -> str:
    """The bar loop, sliced to the next def rather than by a count."""
    src = ENGINE.read_text("utf-8")
    at = src.index("for i in range(warmup, len(bars)):")
    nxt = re.search(r"\n    (?:async )?def ", src[at:])
    return src[at: at + nxt.start()] if nxt else src[at:]


def _cadence() -> float:
    src = ENGINE.read_text("utf-8")
    return float(src.split("\n_REPLAY_EVERY_S = ")[1].split("\n")[0])


def test_the_replay_reports_on_a_clock_not_on_a_bar_count():
    body = _replay_loop()
    assert "(i - warmup) % step == 0" not in body, (
        "two per cent of a slow run is minutes of silence - the whole of "
        "'the backtest runs but the candles never move'"
    )
    assert "now_s - last_report >= _REPLAY_EVERY_S" in body


def test_the_last_bar_always_reports():
    """Otherwise a run ending between two ticks leaves the desk short."""
    assert "or (i == len(bars) - 1)" in _replay_loop()


def test_the_cancel_check_still_runs_on_every_bar():
    """The button must not inherit the reporter's throttle."""
    body = _replay_loop()
    at_stop = body.index("if should_stop():")
    at_report = body.index("_REPLAY_EVERY_S")
    assert at_stop < at_report, (
        "cancelling is checked per bar on purpose; moving it under the "
        "clock would make the button feel broken again"
    )


def test_the_replay_cadence_is_a_fraction_of_a_second():
    assert 0.1 <= _cadence() <= 1.0, "a screen being fed needs a human cadence"


def test_the_traders_own_gate_is_shorter_than_the_replays():
    """Two equal clocks drift and silently drop every other frame."""
    src = TRADER.read_text("utf-8")
    at = src.index("def report(done: int, total: int")
    gate = float(re.search(r"now - last_sent < ([\d.]+)", src[at: at + 2000]).group(1))
    assert gate < _cadence(), (
        "the trader's throttle must not fight the replay's own cadence"
    )


def test_the_frame_still_carries_the_bars_and_the_marks():
    """A cadence fix must not quietly thin what each frame contains."""
    body = _replay_loop()
    for field in ('"replay_bars"', '"marks"', '"equity_curve"', '"at"'):
        assert field in body, f"the desk draws the replay from {field}"
