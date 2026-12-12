"""Automatic money management: the cap is a share of the live account.

Asked for: a money-management mode that manages itself. A fixed
currency amount, typed once when the desk was set up, is the one risk
setting guaranteed to be wrong later - the account that was 1 000 is
1 600, or it is 700, and the number no longer means what the trader
meant by it.

Automatic mode is now automatic in the other direction too: nobody
types the percentage either. The robot reads how sure it is of the
setup in front of it - the strategy's confidence blended with the
engine's quality score - and spends between risk.SIGNAL_RISK_FLOOR_PCT
and risk.SIGNAL_RISK_CEIL_PCT of live equity accordingly, recomputed
for every ticket. It is implemented in Trader._cap() and nowhere else,
because _cap() is the single number the whole money rule is built on:
lot sizing, stop capping and the chart replay all read it, so one
insertion point means they cannot disagree.

Two things it must never do: multiply the percentage by the lot size
(then it is not a percentage of the account), and quietly become "no
rule" when the account has not reported equity yet.
"""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from aurion.runtime.trader import Trader  # noqa: E402


def _trader(equity: float = 10_000.0, balance: float | None = None,
            conviction: float | None = None, **kw) -> Trader:
    t = Trader.__new__(Trader)
    # How sure the robot is of the setup it is pricing. None means it
    # has not read one yet, which prices at the weak end of the band.
    t._risk_read = {}
    t._risk_read_last = None if conviction is None else (conviction, conviction)
    t.max_loss_per_lot = 10.0
    t.money_scope = "lot"
    t.money_mode = "auto"
    t.money_risk_pct = 1.0
    t._auto_cap_last = 0.0
    t.prop = SimpleNamespace(enabled=False, profile={})
    account = {"equity": equity, "balance": balance if balance is not None else equity}
    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=lambda: account))
    for key, value in kw.items():
        setattr(t, key, value)
    return t


# ── the cap follows the account ───────────────────────────────────────


def test_a_strong_signal_is_a_share_of_the_account() -> None:
    # Conviction 0.90 is the top of the band: 1.5% of 10 000.
    assert _trader(10_000.0, conviction=0.90)._cap() == 150.0


def test_it_grows_and_shrinks_with_the_account() -> None:
    assert _trader(16_000.0, conviction=0.90)._cap() == 240.0
    assert _trader(7_000.0, conviction=0.90)._cap() == 105.0


def test_the_robot_decides_the_percentage_from_its_own_signal() -> None:
    """The point of the mode: the number is read, not typed.

    A setup the robot barely believes is a small trade; one every read
    agrees on is a large one - and the stored percentage, which used
    to be the whole rule, no longer moves either of them.
    """
    weak = _trader(10_000.0, conviction=0.50, money_risk_pct=9.0)._cap()
    mid = _trader(10_000.0, conviction=0.70, money_risk_pct=9.0)._cap()
    strong = _trader(10_000.0, conviction=0.90, money_risk_pct=0.1)._cap()
    assert weak == 25.0 and strong == 150.0
    assert weak < mid < strong


def test_an_unread_setup_prices_at_the_weak_end() -> None:
    # Not zero: "we have not judged this one" is a small trade, not
    # the removal of the rule.
    assert _trader(10_000.0)._cap() == 25.0


def test_equity_is_preferred_over_balance() -> None:
    # A floating loss has already happened; risking a percentage of a
    # balance the account no longer has is risking more than was asked.
    assert _trader(equity=8_000.0, balance=10_000.0, conviction=0.90)._cap() == 120.0


def test_balance_is_used_when_equity_is_missing() -> None:
    t = _trader(conviction=0.90)
    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=lambda: {"balance": 5_000.0}))
    assert t._cap() == 75.0


def test_fixed_mode_is_untouched() -> None:
    t = _trader(10_000.0, money_mode="fixed")
    assert t._cap() == 10.0


# ── it is always per trade ────────────────────────────────────────────


def test_automatic_mode_is_always_per_trade() -> None:
    t = _trader(10_000.0)
    t.money_scope = "lot"
    assert t._scope() == "trade", \
        "a percentage of the account that multiplies by the lot is not a percentage of the account"


def test_the_stored_scope_is_not_rewritten() -> None:
    """Switching to automatic must not destroy the fixed-mode setting."""
    t = _trader(10_000.0)
    assert t.money_scope == "lot"
    t._scope()
    assert t.money_scope == "lot"


# ── bounds, and the prop ceiling ──────────────────────────────────────


def test_the_percentage_stays_inside_the_band() -> None:
    for conv in (-5.0, 0.0, 0.5, 0.7, 0.9, 1.0, 99.0):
        pct = _trader(10_000.0, conviction=conv)._auto_risk_pct()
        assert Trader.AUTO_RISK_MIN_PCT <= pct <= Trader.AUTO_RISK_MAX_PCT
        assert 0.25 <= pct <= 1.5


def test_an_armed_prop_profile_can_only_lower_it() -> None:
    t = _trader(10_000.0, conviction=0.90)
    t.prop = SimpleNamespace(enabled=True, profile={"max_risk_per_trade_pct": 0.5})
    assert t._auto_risk_pct() == 0.5
    assert t._cap() == 50.0


def test_a_looser_prop_profile_does_not_raise_it() -> None:
    t = _trader(10_000.0, conviction=0.50)
    t.prop = SimpleNamespace(enabled=True, profile={"max_risk_per_trade_pct": 5.0})
    assert t._auto_risk_pct() == 0.25


def test_a_disarmed_prop_profile_is_ignored() -> None:
    t = _trader(10_000.0, conviction=0.90)
    t.prop = SimpleNamespace(enabled=False, profile={"max_risk_per_trade_pct": 0.1})
    assert t._auto_risk_pct() == 1.5


def test_each_symbol_is_priced_by_its_own_setup() -> None:
    """The stop cap runs on every tick, on whichever symbol it belongs to."""
    t = _trader(10_000.0)
    t.note_signal_conviction("EURUSD", 0.9, 0.9)
    t.note_signal_conviction("XAUUSD", 0.5, 0.5)
    assert t._cap("EURUSD") == 150.0
    assert t._cap("XAUUSD") == 25.0


# ── it fails closed ───────────────────────────────────────────────────


def test_an_unknown_account_holds_the_last_cap_rather_than_dropping_the_rule() -> None:
    t = _trader(10_000.0, conviction=0.90)
    assert t._cap() == 150.0
    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=lambda: {}))
    assert t._cap() == 150.0, \
        "a reconnect silently removed the stop cap - zero means 'no rule', not 'no risk'"


def test_with_nothing_known_at_all_it_falls_back_to_the_fixed_amount() -> None:
    t = _trader(10_000.0)
    t.max_loss_per_lot = 25.0
    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=lambda: {}))
    assert t._cap() == 25.0


def test_a_broken_bridge_does_not_raise() -> None:
    t = _trader(10_000.0)

    def _boom():
        raise RuntimeError("mid reconnect")

    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=_boom))
    assert t._cap() == 10.0  # the stored fixed amount, not an exception


# ── what the desk is told ─────────────────────────────────────────────


def test_the_words_a_human_reads_name_the_percentage_and_the_equity() -> None:
    words = _trader(10_000.0, conviction=0.90)._cap_words()
    assert "150.00" in words and "1.50%" in words and "10000.00" in words
    assert "signal" in words, "the trader has to be told where the percentage came from"


def test_the_words_admit_when_equity_is_unknown() -> None:
    t = _trader(10_000.0)
    t.bridge = SimpleNamespace(account=SimpleNamespace(to_dict=lambda: {}))
    assert "not reported" in t._cap_words()


def test_the_signal_path_tells_the_money_rule_what_it_read() -> None:
    """The conviction has to be recorded where the setup is judged.

    Without this line the rule is correct and never fed: every trade
    prices at the cautious end for ever, which looks like the robot
    being shy rather than like a missing call.
    """
    src = (Path(__file__).resolve().parents[1] / "aurion" / "runtime" / "trader.py").read_text("utf-8")
    at = src.index('payload["quality"] = round(quality, 3)')
    assert "note_signal_conviction(" in src[at:at + 500], \
        "the quality the filters just computed never reaches the money rule"
