"""Prop rules, applied to a backtest instead of to a live account.

Asked for directly: a prop switch on the backtest page, so a replay can
be run under the funded-account rulebook *whether or not* prop mode is
armed on the live desk.

The reason that is worth building rather than approximating is that a
prop account is not a normal account with smaller lots. It is an account
that can be ENDED - by one bad day, or by one drawdown - and a strategy's
average return says nothing about whether it survives that. Two
strategies with the same expectancy can be one pass and one blown
challenge, and the only way to find out which is which, before paying a
firm for the privilege, is to replay them under the rules.

Why this is not PropEngine
--------------------------
PropEngine is the live one, and it is bound to live things: wall-clock
``time.time()`` for the gap between entries, a day baseline persisted to
disk and keyed to a broker login, an equity figure arriving from
MetaTrader, a news file read from the calendar cache. A replay has none
of those and must not touch any of them - a backtest that rolled the
live daily baseline, or that measured "15 minutes between entries"
against the real clock while replaying last March, would be both wrong
and destructive.

So the rulebook is re-stated here against replay time: every decision is
a function of the profile, the bar's own timestamp and the replay's own
equity. Nothing is read from disk and nothing is written to it. The
profile dict is the same shape PropEngine uses, which is the point -
there is one definition of what "FTMO-style" means in this product.

What is enforced, and what is not
---------------------------------
Enforced: the daily loss and maximum drawdown, the daily profit stop and
the profit target, the lot ceilings, the per-trade risk cap, the trading
hours and weekdays, the Friday close, holding over the weekend, the
minimum and maximum hold, the allowed-symbol list, hedging, and - when
the profile opts into them - the count limits (open trades, per symbol,
per day, the gap between entries, the losing streak).

Not enforced, and said plainly rather than faked: the news blackout. A
replay would need the economic calendar as it stood on each historical
bar, and the desk keeps only the current one. Pretending otherwise would
produce a result that looked stricter than the rules it claims to model.
The run reports the omission; see ``notes()``.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

__all__ = ["PropReplay", "parse_bar_time"]


def _num(value: Any, default: float = 0.0) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def parse_bar_time(stamp: Any) -> datetime | None:
    """A bar's timestamp as a UTC datetime, or None.

    MT5 hands these over in several shapes depending on which end of the
    bridge produced them, and the rules below are all about *when*, so a
    stamp this cannot read has to be None rather than "now" - a replay
    that silently used the current clock for a bar from last March would
    apply this morning's trading hours to it.
    """
    if stamp in (None, "", 0):
        return None
    if isinstance(stamp, datetime):
        return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)
    if isinstance(stamp, (int, float)):
        try:
            return datetime.fromtimestamp(float(stamp), tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    text = str(stamp).strip()
    if not text:
        return None
    text = text.replace("/", "-")
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        out = datetime.fromisoformat(text)
    except ValueError:
        for shape in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
            try:
                out = datetime.strptime(text, shape)
                break
            except ValueError:
                continue
        else:
            return None
    return out if out.tzinfo else out.replace(tzinfo=timezone.utc)


def _minutes(hhmm: Any, default: int) -> int:
    """"HH:MM" as minutes past midnight."""
    text = str(hhmm or "").strip()
    if not text or ":" not in text:
        return default
    try:
        hh, mm = text.split(":", 1)
        return max(0, min(24 * 60, int(hh) * 60 + int(mm)))
    except (TypeError, ValueError):
        return default


class PropReplay:
    """One prop account, simulated across a replay.

    Drive it from the bar loop:

      * ``on_bar(when, equity)`` first, every bar - it rolls the day and
        trips the account-level breaches;
      * ``allow_entry(...)`` before opening;
      * ``cap_volume(...)`` to size what is allowed;
      * ``note_entry`` / ``note_close`` as trades happen;
      * ``must_close(...)`` to find positions the rules force out.

    ``locked`` is the one piece of state that matters at the end: a
    challenge that was failed is not a strategy with a drawdown, it is a
    strategy that stopped existing on that date.
    """

    def __init__(self, profile: dict[str, Any] | None, start_equity: float) -> None:
        self.profile: dict[str, Any] = dict(profile or {})
        self.start_equity = max(0.0, _num(start_equity))
        self.high_water = self.start_equity
        self.day: str = ""
        self.day_start_equity = self.start_equity
        self.locked = False
        self.lock_reason = ""
        self.lock_args: dict[str, Any] = {}
        self.day_move_pct = 0.0
        self.total_move_pct = 0.0
        self.day_closed_args: dict[str, Any] = {}
        self.lock_code = ""
        self.locked_at = ""
        # Per-day counters. Reset by _roll_day, never by anything else.
        self.entries_today = 0
        self.day_closed = False
        self.day_closed_why = ""
        # Across the whole run.
        self.consecutive_losses = 0
        self.last_entry: datetime | None = None
        self.refusals: dict[str, int] = {}
        self.target_hit_at = ""

        # ---- the two figures a prop trader actually watches ------------
        #
        # Every one of these starts here, in __init__, and that is the
        # answer to "they have to reset for each new backtest": a
        # PropReplay is built fresh inside Backtester.run for every
        # single run, so there is no state to reset and nowhere for the
        # previous run's drawdown to survive. Nothing about the account
        # is held at module level, on the trader, or on disk - which is
        # also why a prop backtest cannot touch the live prop engine's
        # day baseline.
        #
        # Four numbers, not two, because "how bad is it now" and "how
        # bad did it get" are different questions and a trader needs
        # both. The live pair say whether the account is in trouble on
        # this bar; the worst pair say whether it ever was, which is
        # what a result has to be judged on - a run that dipped to
        # 4.9% against a 5% limit and recovered has a flattering final
        # equity and was one bad hour from being over.
        self.equity = self.start_equity
        self.daily_loss_pct = 0.0      # now, positive = down on the day
        self.drawdown_pct = 0.0        # now, positive = below the high water
        self.worst_daily_loss_pct = 0.0
        self.worst_drawdown_pct = 0.0
        self.worst_daily_loss_at = ""
        self.worst_drawdown_at = ""
        self.days = 0

    # ------------------------------------------------------------ profile
    def _f(self, key: str, default: float = 0.0) -> float:
        return _num(self.profile.get(key), default)

    def _i(self, key: str, default: int = 0) -> int:
        return _int(self.profile.get(key), default)

    @property
    def throttles(self) -> bool:
        """Does this profile count tickets as well as money?

        Off for the firm-shaped profiles, for the reason recorded in
        prop/profiles.py: no published rulebook limits the number of
        trades, so enforcing one under a firm's name throttles a
        strategy without modelling anything the firm measures.
        """
        return bool(self.profile.get("throttle_entries"))

    # --------------------------------------------------------------- day
    def on_bar(self, when: datetime | None, equity: float) -> None:
        """Advance the account to this bar, and fail it if it is failed.

        Order matters: the day rolls first, because a new day's baseline
        is what the daily-loss rule is measured against, and then the
        two account-level breaches are checked. Both are checked on
        EQUITY rather than on closed profit - a prop firm's daily loss
        includes open positions, which is exactly the rule that catches
        a strategy holding a loser overnight.
        """
        value = _num(equity)
        if when is not None:
            key = when.strftime("%Y-%m-%d")
            if key != self.day:
                self._roll_day(key, value)
        self.high_water = max(self.high_water, value)
        self.equity = value

        # The two gauges, measured on every bar whether or not the
        # profile sets a limit for them.
        #
        # Deliberately not conditional on `max_daily_loss_pct` being
        # set: the figure is a fact about the account, and a profile
        # that happens not to cap the daily loss is not a profile where
        # the trader stops wanting to know what it was. Measured on
        # equity including open positions, for the same reason the
        # breach below is - that difference is the whole of what
        # catches a strategy sitting on a loser.
        if self.day_start_equity > 0:
            moved_now = (value - self.day_start_equity) / self.day_start_equity * 100.0
            # The day's move WITH its sign, beside the loss-only figure.
            #
            # daily_loss_pct is clamped at zero because it is measured
            # against a limit, and "how far into the daily loss am I"
            # has no meaning on a day that is up. But that clamp throws
            # away the fact that the day is up at all, and a gauge
            # reading a flat 0.00% on a day that made 1.4% tells the
            # trader nothing about which side of the line they are on.
            # So the signed figure is reported too, and the desk colours
            # from it.
            self.day_move_pct = moved_now
            self.daily_loss_pct = max(0.0, -moved_now)
            if self.daily_loss_pct > self.worst_daily_loss_pct:
                self.worst_daily_loss_pct = self.daily_loss_pct
                self.worst_daily_loss_at = when.isoformat() if when else ""
        if self.high_water > 0:
            self.drawdown_pct = max(0.0, (self.high_water - value) / self.high_water * 100.0)
            # Where the account stands against where it STARTED, which
            # is the figure that can be positive. A drawdown cannot:
            # it is distance below the high-water mark, so its best
            # possible reading is zero, and showing it with a sign
            # would be showing a minus sign that never goes away.
            if self.start_equity > 0:
                self.total_move_pct = (value - self.start_equity) / self.start_equity * 100.0
            if self.drawdown_pct > self.worst_drawdown_pct:
                self.worst_drawdown_pct = self.drawdown_pct
                self.worst_drawdown_at = when.isoformat() if when else ""

        if self.locked:
            return

        daily = self._f("max_daily_loss_pct")
        if daily > 0 and self.day_start_equity > 0:
            moved = (value - self.day_start_equity) / self.day_start_equity * 100.0
            if moved <= -abs(daily):
                # abs(), because `moved` is signed and "daily loss
                # -6.19%" reads as a loss of a negative amount. The
                # word already carries the direction.
                self._lock("max_daily_loss",
                           f"daily loss {abs(moved):.2f}% reached the {daily:g}% limit", when,
                           {"pct": round(abs(moved), 2), "limit": round(abs(daily), 2)})
                return
            stop = self._f("max_daily_profit_pct")
            if stop > 0 and moved >= stop and not self.day_closed:
                # Not a failure: a daily profit cap stops the day, not
                # the account. The distinction is the whole reason this
                # is a separate flag from `locked`.
                self.day_closed = True
                self.day_closed_why = (
                    f"daily profit {moved:.2f}% reached the {stop:g}% stop — no more "
                    f"entries today"
                )
                self.day_closed_args = {"pct": round(moved, 2), "limit": round(stop, 2)}

        dd = self._f("max_drawdown_pct")
        if dd > 0 and self.high_water > 0:
            fallen = (self.high_water - value) / self.high_water * 100.0
            if fallen >= abs(dd):
                self._lock("max_drawdown",
                           f"drawdown {fallen:.2f}% reached the {dd:g}% limit", when,
                           {"pct": round(abs(fallen), 2), "limit": round(abs(dd), 2)})
                return

        target = self._f("profit_target_pct")
        if target > 0 and self.start_equity > 0 and not self.target_hit_at:
            gained = (value - self.start_equity) / self.start_equity * 100.0
            if gained >= target:
                self.target_hit_at = when.isoformat() if when else ""

    def _roll_day(self, key: str, equity: float) -> None:
        self.day = key
        self.day_start_equity = _num(equity) or self.start_equity
        self.entries_today = 0
        self.day_closed = False
        self.day_closed_why = ""
        # The live daily figure belongs to the day it is measured in.
        # Carrying yesterday's -3.8% into the first bar of today would
        # show a trader a loss they have not taken. The WORST figure is
        # deliberately not reset: it is the high-water mark of the whole
        # run, and resetting it every midnight would make it mean the
        # same thing as the live one.
        self.daily_loss_pct = 0.0
        self.day_move_pct = 0.0
        self.days += 1

    def _lock(self, code: str, why: str, when: datetime | None,
              args: dict[str, Any] | None = None) -> None:
        """Lock the account, and say why TWICE.

        ``lock_reason`` is the English sentence - it is what goes in a
        log, and a log that changes language with the desk's setting is
        a log nobody can search. ``lock_args`` is the same fact as
        numbers, so the desk can build that sentence again in Persian
        or Arabic instead of showing a trader an English one at the end
        of their own backtest. Asked for directly: the English text
        that gives the reason has to be set up for all three languages.
        """
        self.locked = True
        self.lock_code = code
        self.lock_reason = why
        self.lock_args = dict(args or {})
        self.locked_at = when.isoformat() if when else ""

    # ------------------------------------------------------------ entries
    def allow_entry(
        self,
        *,
        when: datetime | None,
        symbol: str,
        side: str,
        positions: list[dict[str, Any]],
    ) -> tuple[bool, str]:
        """May this entry open? ``(ok, why not)``.

        Every refusal is tallied, because the useful output of a prop
        backtest is not only "did it pass" but "what stopped it" - a
        strategy refused four hundred times by the trading-hours window
        is a strategy that needs a different session, not a different
        strategy.
        """
        if self.locked:
            return self._no("locked", self.lock_reason or "the account is locked")
        if self.day_closed:
            return self._no("day_closed", self.day_closed_why or "the day is closed")

        allowed = str(self.profile.get("allowed_symbols") or "").strip()
        if allowed and symbol:
            names = {s.strip().upper() for s in allowed.replace(";", ",").split(",") if s.strip()}
            if names and symbol.upper() not in names:
                return self._no("symbol", f"{symbol} is not on the allowed list")

        ok_when, why_when = self._session_open(when)
        if not ok_when:
            return self._no("hours", why_when)

        if not self.profile.get("hedging_allowed", True) and symbol:
            want = str(side or "").lower()
            against = "sell" if want == "buy" else "buy"
            if any(str(p.get("type") or "").lower() == against and p.get("symbol") == symbol
                   for p in positions):
                return self._no("hedging", "hedging is not allowed on this profile")

        if self.throttles:
            cap = self._i("max_open_trades")
            if cap > 0 and len(positions) >= cap:
                return self._no("max_open", f"{cap} open trades already")
            per = self._i("max_positions_per_symbol")
            if per > 0 and len([p for p in positions if p.get("symbol") == symbol]) >= per:
                return self._no("per_symbol", f"{per} position(s) on {symbol} already")
            day_cap = self._i("max_trades_per_day")
            if day_cap > 0 and self.entries_today >= day_cap:
                return self._no("per_day", f"{day_cap} trades today already")
            streak = self._i("max_consecutive_losses")
            if streak > 0 and self.consecutive_losses >= streak:
                return self._no("losing_streak", f"{self.consecutive_losses} losses in a row")
            gap = self._f("min_minutes_between_trades")
            if gap > 0 and self.last_entry is not None and when is not None:
                waited = (when - self.last_entry).total_seconds() / 60.0
                if waited < gap:
                    return self._no("gap", f"only {waited:.0f} of {gap:g} minutes since the last entry")

        return True, ""

    def _no(self, code: str, why: str) -> tuple[bool, str]:
        self.refusals[code] = self.refusals.get(code, 0) + 1
        return False, why

    def _session_open(self, when: datetime | None) -> tuple[bool, str]:
        """Trading hours, weekdays, the weekend and the Friday close.

        Measured in UTC and said so. A profile may name its own
        timezone for the live desk; a replay has only the bar stamps,
        which are the broker's, and converting them with today's offset
        would be an invented number. Stating the basis is better than
        hiding it - see notes().
        """
        if when is None:
            return True, ""
        weekday = when.weekday()                       # 0 = Monday
        if weekday >= 5 and not self.profile.get("allow_weekend", False):
            return False, "the market window excludes the weekend"
        hours = self.profile.get("trading_hours")
        hours = hours if isinstance(hours, dict) else {}
        days = hours.get("weekdays")
        if isinstance(days, (list, tuple)) and days and weekday not in {_int(d, -1) for d in days}:
            return False, f"{when:%A} is not a trading day on this profile"
        start = _minutes(hours.get("start"), 0)
        end = _minutes(hours.get("end"), 24 * 60)
        now = when.hour * 60 + when.minute
        if start != end:
            inside = (start <= now < end) if start < end else (now >= start or now < end)
            if not inside:
                return False, (
                    f"{when:%H:%M} UTC is outside the "
                    f"{hours.get('start') or '00:00'}–{hours.get('end') or '24:00'} window"
                )
        friday = self._i("friday_close_utc_hour", 0)
        if weekday == 4 and friday > 0 and when.hour >= friday:
            return False, f"Friday close at {friday:02d}:00 UTC"
        return True, ""

    def cap_volume(self, volume: float, symbol: str, positions: list[dict[str, Any]],
                   equity: float, risk_per_lot: float = 0.0) -> tuple[float, str]:
        """The largest lot this profile permits for this entry.

        Returns ``(volume, note)``. A volume of 0 means the rules leave
        no room at all, which is a refusal; the caller treats it as one.

        Capped rather than refused wherever a cap is meaningful. A prop
        firm with a 2-lot ceiling does not reject a 3-lot order, the
        trader sends 2 - and a replay that refused the trade instead
        would report a strategy taking far fewer trades than it really
        would.
        """
        out = max(0.0, _num(volume))
        note = ""
        ceiling = self._f("max_lot")
        if ceiling > 0 and out > ceiling:
            out, note = ceiling, f"lot capped to the {ceiling:g} profile ceiling"
        per = self._f("max_lot_per_symbol")
        if per > 0 and symbol:
            used = sum(_num(p.get("volume")) for p in positions if p.get("symbol") == symbol)
            room = max(0.0, per - used)
            if out > room:
                out, note = room, f"lot capped to the {per:g} ceiling on {symbol}"
        risk_pct = self._f("max_risk_per_trade_pct")
        if risk_pct > 0 and risk_per_lot > 0 and _num(equity) > 0:
            budget = _num(equity) * risk_pct / 100.0
            room = budget / risk_per_lot
            if out > room:
                out, note = room, f"lot capped to the {risk_pct:g}% risk-per-trade limit"
        return (round(out, 2) if out > 0 else 0.0), note

    def note_entry(self, when: datetime | None) -> None:
        self.entries_today += 1
        if when is not None:
            self.last_entry = when

    def note_close(self, profit: float) -> None:
        value = _num(profit)
        if value < 0:
            self.consecutive_losses += 1
        elif value > 0:
            self.consecutive_losses = 0

    # ------------------------------------------------------------- exits
    def must_close(self, position: dict[str, Any], when: datetime | None) -> str:
        """Why the rules force this position out now, or "".

        The hold limits and the weekend rule are the two that actually
        close trades a strategy wanted to keep, and they are the two
        most often missed when someone estimates a prop result by hand:
        a swing strategy under a no-weekend-hold profile is a different
        strategy, not the same one with a footnote.
        """
        # Before the `when` guard, deliberately. A locked account is
        # not a question about time: the firm has closed it, and a bar
        # whose stamp could not be parsed must not be the reason a
        # position outlives the account it was opened on.
        if self.locked:
            return self.lock_reason or "prop lock"
        if when is None:
            return ""
        opened = parse_bar_time(position.get("time"))
        hours = self._f("max_hold_hours")
        if hours > 0 and opened is not None:
            if when - opened >= timedelta(hours=hours):
                return f"max hold {hours:g}h reached"
        if not self.profile.get("allow_hold_over_weekend", True):
            friday = self._i("friday_close_utc_hour", 0)
            if when.weekday() == 4 and friday > 0 and when.hour >= friday:
                return f"flat before the weekend (Friday {friday:02d}:00 UTC)"
            if when.weekday() >= 5:
                return "flat over the weekend"
        return ""

    def may_close(self, position: dict[str, Any], when: datetime | None) -> bool:
        """False while a minimum-hold rule still holds this position.

        Only consulted for a close the STRATEGY asked for. A stop, a
        target and a forced exit are not choices and are never held
        back by this - a minimum hold that stopped a stop-loss would
        turn a risk rule into a risk.
        """
        floor = self._f("min_hold_minutes")
        if floor <= 0 or when is None:
            return True
        opened = parse_bar_time(position.get("time"))
        if opened is None:
            return True
        return (when - opened).total_seconds() / 60.0 >= floor

    # ------------------------------------------------------------ result
    #: The caveats this replay can raise, as code -> English sentence.
    #: The code is what travels; the sentence is the fallback for a
    #: reader with no language pack and the text that goes in a log.
    NOTE_TEXT = {
        "utc": ("Hours and dates are read from the bars' own (broker) timestamps "
                "and treated as UTC."),
        "no_news": ("The news blackout is NOT applied: a replay would need the economic "
                    "calendar as it stood on each historical bar, and only the current "
                    "one is kept."),
        "no_throttles": ("Ticket-count limits are off on this profile, so only the money "
                         "rules are enforced."),
    }

    def note_codes(self) -> list[str]:
        """Which caveats apply, as codes the desk can translate."""
        out = ["utc"]
        if self.profile.get("news_filter"):
            out.append("no_news")
        if not self.throttles:
            out.append("no_throttles")
        return out

    def notes(self) -> list[str]:
        """What this simulation does not model, stated rather than hidden."""
        return [self.NOTE_TEXT[c] for c in self.note_codes()]

    def live(self) -> dict[str, Any]:
        """The two gauges, as the replay stands on this bar.

        Published with every progress tick so the desk can watch the
        daily loss and the drawdown move while the run is going, which
        is the whole point of showing them: a final figure says whether
        the account survived, and a moving one says where it nearly
        did not. Each is paired with the limit it is measured against,
        because "3.8%" means nothing until you know whether the cap is
        4% or 10% - the desk should never have to look the profile up
        to draw the bar.

        A limit of 0 means the profile does not cap that figure. The
        measurement is still reported; it is the bar that has nothing
        to fill.
        """
        return {
            "applied": True,
            "equity": round(self.equity, 2),
            "start_equity": round(self.start_equity, 2),
            "high_water": round(self.high_water, 2),
            "daily_loss_pct": round(self.daily_loss_pct, 2),
            # Signed: negative is a day in loss, positive a day in
            # profit. The desk reads the DIRECTION from this one and
            # the limit proportion from the pair above.
            "day_move_pct": round(self.day_move_pct, 2),
            "total_move_pct": round(self.total_move_pct, 2),
            "daily_loss_limit": round(abs(self._f("max_daily_loss_pct")), 2),
            "drawdown_pct": round(self.drawdown_pct, 2),
            "drawdown_limit": round(abs(self._f("max_drawdown_pct")), 2),
            "worst_daily_loss_pct": round(self.worst_daily_loss_pct, 2),
            "worst_drawdown_pct": round(self.worst_drawdown_pct, 2),
            "day": self.day,
            "locked": self.locked,
            "lock_code": self.lock_code,
            "lock_reason": self.lock_reason,
            # The same reason as numbers, for a desk that has to say it
            # in a language this file does not speak.
            "lock_args": dict(self.lock_args),
            "day_closed": self.day_closed,
            "day_closed_args": dict(self.day_closed_args),
        }

    def summary(self) -> dict[str, Any]:
        """What the prop account did, beside what the strategy did."""
        return {
            "applied": True,
            # The gauges again, at their final reading and at their
            # worst. The worst pair is what a result has to be read
            # on: an account that touched 4.9% of a 5% daily cap and
            # recovered ends the run looking healthy, and was an hour
            # from being over.
            **self.live(),
            "worst_daily_loss_at": self.worst_daily_loss_at,
            "worst_drawdown_at": self.worst_drawdown_at,
            "days": self.days,
            "profile": str(self.profile.get("id") or "custom"),
            "passed": bool(self.target_hit_at) and not self.locked,
            "locked": self.locked,
            "lock_code": self.lock_code,
            "lock_reason": self.lock_reason,
            "locked_at": self.locked_at,
            "target_hit_at": self.target_hit_at,
            "high_water": round(self.high_water, 2),
            "start_equity": round(self.start_equity, 2),
            "refusals": dict(self.refusals),
            "refused_total": sum(self.refusals.values()),
            "notes": self.notes(),
            "note_codes": self.note_codes(),
        }
