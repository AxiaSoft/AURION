"""The robot's own settings, applied to a replay.

Reported, and it is a serious one: *"every robot setting should affect
the backtest too. I changed the settings and the equity curve showed
the same thing - the backtest did not run according to the robot's
settings."*

It did not. The replay was handed the lot rule, the open-trade ceiling
and the prop profile, and nothing else. The approval stage, the
quality floor and the re-entry brakes - everything the live robot uses
to decide whether a signal becomes an order - lived only on the live
path, so a trader could move the conviction floor from 0.55 to 0.90,
run a backtest, and see a curve drawn by a robot nobody was running.
That is worse than having no backtest: it is a measurement of the
wrong thing, presented as a measurement of the right one.

This applies those decisions to a replay, using the SAME pure modules
the live engine uses - runtime/conviction.py, runtime/reentry.py,
runtime/discipline.py - rather than a second implementation of them.
A second implementation would drift, and the one thing a backtest must
not do is drift away from the robot it claims to be testing.

What is deliberately NOT here:

  * **Anything needing a live market.** The chase rule (how far price
    has run from the signal) compares the signal's price with the
    market's at the moment of sending; in a replay they are the same
    number by construction, so applying it would always pass and
    pretending otherwise would be theatre.

  * **Anything needing an account.** The licence gate, the kill
    switch, the connection state. A replay is not a trading account.

  * **The AI's vote.** The live quality score blends the model, the
    higher timeframe and the regime. The replay has its own brain and
    its own read; what travels into this module is the one score the
    replay can compute honestly, and the floor is applied to that.

Every refusal is counted and named, because "what stopped it" is most
of what a backtest is for. A run that took four trades instead of
forty should be able to say that the conviction floor refused
thirty-six of them.
"""
from __future__ import annotations

from typing import Any

from ..runtime import conviction as approval
from ..runtime import discipline, reentry

__all__ = ["RobotRules", "from_settings"]


def _num(value: Any, default: float = 0.0) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default


class RobotRules:
    """One replay's copy of the robot's decision settings.

    Stateful on purpose: the confirm-bars rule and the re-entry brakes
    are both about what happened on the bars BEFORE this one, which is
    exactly the kind of thing a replay can model properly and a live
    engine has to approximate.
    """

    def __init__(
        self,
        *,
        min_quality: float = 0.0,
        conviction: Any = None,
        smart_filters: bool = True,
        form: Any = None,
        enabled: bool = True,
    ) -> None:
        self.enabled = bool(enabled)
        self.min_quality = max(0.0, min(1.0, _num(min_quality)))
        self.conviction = approval.normalise(conviction)
        self.smart_filters = bool(smart_filters)
        self.form_cfg = discipline.normalise(form)
        #: What refused how many entries, for the result card.
        self.refusals: dict[str, int] = {}
        #: Consecutive bars the current setup has been seen on.
        self._side = ""
        self._fingerprint = ""
        self._agreed = 0
        #: Bar index until which this symbol is standing down, and the
        #: fingerprint of the setup that was last acted on.
        self._cool_until = -1
        self._last_taken = ""
        #: Closed trades of this run, newest last, in the shape
        #: discipline.form() reads.
        self._closed: list[dict[str, Any]] = []
        self._form_table: dict[str, Any] = {}

    # -- bookkeeping -------------------------------------------------

    def _refuse(self, code: str) -> None:
        self.refusals[code] = self.refusals.get(code, 0) + 1

    def see(self, payload: Any, side: str) -> None:
        """Note the setup on this bar, before deciding anything.

        Called on every bar that produced an entry signal, so that
        ``confirm_bars`` can mean what it means live: how many
        consecutive closed bars have carried this same setup.

        The setup's SHAPE, not its price - see reentry.setup_shape.
        Counting the price here meant the streak restarted on every
        bar (a strategy prices its entry off the bar it is reading),
        so confirm_bars above 1 refused every entry in a replay too.
        """
        if not isinstance(payload, dict):
            payload = {}
        mark = reentry.setup_shape(payload)
        if side == self._side and reentry.same_setup(self._fingerprint, mark):
            self._agreed += 1
        else:
            self._agreed = 1
        self._side = str(side or "")
        self._fingerprint = mark

    def note_close(self, net: float, *, bar_index: int, strategy: Any = "",
                   timeframe: str = "") -> None:
        """A trade closed in the replay: start the stand-down, keep the record."""
        bars = reentry.cooldown_bars(_num(net))
        self._cool_until = max(self._cool_until, int(bar_index) + int(bars))
        self._closed.append({
            "net": _num(net),
            "strategy": str(strategy or "strategy"),
            # Dated by bar index rather than by clock: the form table
            # only needs an order, and a replay's wall clock is a lie.
            "time": f"2000-01-01T00:00:{int(bar_index) % 60:02d}Z",
        })
        # Rebuilt rather than updated: form() is a few hundred rows of
        # arithmetic and this runs once per CLOSE, not once per bar.
        self._form_table = discipline.form(self._closed[-500:], self.form_cfg)

    # -- the decision ------------------------------------------------

    def allow(
        self,
        payload: Any,
        side: str,
        *,
        bar_index: int,
        strategy: Any = "",
    ) -> tuple[bool, str, float]:
        """May this entry be taken, and at what fraction of its size?

        Returns ``(ok, code, size_factor)``. ``code`` is the rule that
        refused it, empty when it passed, and the same code the live
        engine would have used - so the desk can explain a replay's
        refusals with the sentences it already has.
        """
        if not self.enabled:
            return True, "", 1.0
        if not isinstance(payload, dict):
            payload = {}
        self.see(payload, side)

        # The re-entry brakes, which are the live engine's first word
        # on an entry too. A replay measures them properly: live they
        # are counted in bars off the clock, here the bars ARE the
        # clock.
        if self.smart_filters:
            mark = reentry.setup_fingerprint(payload)
            if int(bar_index) <= self._cool_until:
                self._refuse("cooldown")
                return False, "cooldown", 0.0
            if self._last_taken and reentry.same_setup(self._last_taken, mark):
                self._refuse("same_setup")
                return False, "same_setup", 0.0

        # How this strategy has been doing inside the run so far. Live
        # this is read from the desk's closed trades; here it is read
        # from the replay's own, which is the same question asked of
        # the same arithmetic.
        row = discipline.form_for(self._form_table, str(strategy or "strategy"))
        size_factor = max(0.0, min(1.0, _num(row.get("size_factor"), 1.0)))

        # The quality floor, then the approval stage - in that order,
        # because that is the order the live dispatcher uses.
        #
        # The replay's honest score is the strategy's own confidence.
        # A signal that carries none is not judged on one: live, a
        # score of None means "nothing had an opinion", and the
        # strategy's own gates stand. Inventing a zero here would
        # silently refuse every strategy that does not publish a
        # confidence.
        # A missing confidence AND a zero one both mean "this strategy
        # does not publish one". StrategySignal.confidence defaults to
        # 0.0, so every strategy that never sets the field - which is
        # most user-written ones, and the shipped template - arrived
        # here scoring exactly 0 and was refused by any floor at all.
        # That is what "my custom strategy used to backtest and now
        # returns nothing" was: the moment the robot's settings
        # reached the replay, the default quality floor of 0.55
        # refused every entry of every strategy that is silent about
        # confidence, and the curve went flat.
        #
        # The live engine already reads it this way: signal_quality()
        # counts the strategy's confidence as a vote only `if
        # signal_conf`, and with no votes at all the score becomes the
        # floor rather than zero. The replay must agree with it.
        raw = payload.get("confidence")
        score = None if raw in (None, "") else max(0.0, min(1.0, _num(raw)))
        if score is not None and score <= 0.0:
            score = None
        if score is not None and self.min_quality and score < self.min_quality:
            self._refuse("low_quality")
            return False, "low_quality", 0.0

        verdict = approval.judge(
            settings=discipline.apply_form(self.conviction, row),
            # Every bar a replay sees is a closed bar. The forming-bar
            # rule has nothing to catch here, and saying so is more
            # honest than pretending it was checked.
            forming=False,
            score=score,
            agreed_bars=self._agreed,
            side=side,
        )
        if not verdict.get("ok"):
            self._refuse(str(verdict.get("code") or "not_approved"))
            return False, str(verdict.get("code") or "not_approved"), 0.0

        if self.smart_filters:
            self._last_taken = reentry.setup_fingerprint(payload)
        return True, "", size_factor

    # -- what the result card shows ----------------------------------

    def summary(self) -> dict[str, Any]:
        """The settings this run actually used, and what they refused.

        Reported alongside the equity curve for the same reason the lot
        mode is: "it used your settings" is an assertion until the run
        says which ones.
        """
        return {
            "enabled": bool(self.enabled),
            "min_quality": round(self.min_quality, 3),
            "smart_filters": bool(self.smart_filters),
            "conviction": dict(self.conviction),
            "form": {k: dict(v) for k, v in (self._form_table or {}).items()},
            "refusals": dict(self.refusals),
        }


def from_settings(settings: Any) -> RobotRules:
    """Build the replay's rules from the desk's robot settings.

    A missing key means the live default, never "off": a backtest that
    quietly dropped a rule because the caller forgot to pass it would
    reproduce the very fault this module exists to fix.
    """
    cfg = settings if isinstance(settings, dict) else {}
    return RobotRules(
        enabled=bool(cfg.get("enabled", True)),
        min_quality=_num(cfg.get("min_signal_quality"), 0.0),
        conviction=cfg.get("conviction"),
        smart_filters=bool(cfg.get("smart_filters", True)),
        form=cfg.get("discipline"),
    )
