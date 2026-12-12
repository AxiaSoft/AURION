"""The engine half of the shared signal-risk table.

The robot decides the risk per trade from how sure it is of the setup
(see tests/fixtures/signal-risk.json for the rule and why it exists in
two languages). The desk half is tests/signal-risk-agrees.test.cjs.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import pytest  # noqa: E402

from aurion.runtime.risk import signal_conviction, signal_risk_pct  # noqa: E402

FIX = json.loads((ROOT.parent / "tests" / "fixtures" / "signal-risk.json").read_text("utf-8"))
CASES = FIX["cases"]
D = FIX["defaults"]


@pytest.mark.parametrize("case", CASES, ids=[c["why"] for c in CASES])
def test_the_shared_table(case: dict) -> None:
    got = signal_risk_pct(
        case["confidence"],
        case["quality"],
        min_pct=D["risk_pct_min"],
        max_pct=D["risk_pct_max"],
        prop_pct=case["prop"],
        floor_pct=D["floor"],
        ceil_pct=D["ceil"],
    )
    assert abs(got - case["pct"]) < 0.005, f"{case['why']}: {got} != {case['pct']}"


def test_a_missing_read_does_not_halve_the_other() -> None:
    assert signal_conviction(0.9, None) == pytest.approx(0.9)
    assert signal_conviction(None, 0.9) == pytest.approx(0.9)
    assert signal_conviction(None, None) == pytest.approx(0.5)


def test_rubbish_is_the_cautious_end_rather_than_no_rule() -> None:
    for junk in ("", "x", None, float("nan"), -1):
        assert signal_risk_pct(junk, junk) == pytest.approx(0.25)
