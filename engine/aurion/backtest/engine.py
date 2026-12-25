from __future__ import annotations

import logging
import shutil
import tempfile
import time
from copy import deepcopy
from itertools import product
from pathlib import Path
from typing import Any

from ..ai.engine import AIEngine
from ..ai.features import FramedWindow, build_feature_frame, candles_to_frame
from ..ai.models import LiveModels
from ..prop.replay import PropReplay, parse_bar_time
from ..runtime.risk import normalise_scope, round_money, signal_risk_pct
from ..runtime.sizing import auto_lot
from ..runtime.stops import ladder_target, resolve_stop, resolve_stop_r
from ..strategy.base import StrategyContext
from ..util.clock import utc_iso
from .metrics import summarize
from .robot import RobotRules
from ..runtime import auto_entry as auto_entry_rules
from ..runtime import danger as danger_rules
from ..runtime import profit as profit_rule
from .robot import from_settings as robot_rules

def _f(value: Any, default: float = 0.0) -> float:
    """A number, or the default - never an exception on the trade path."""
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out == out else default


log = logging.getLogger(__name__)


def _bar_time(bar: Any) -> str:
    """The timestamp MT5 put on a bar, whatever key it arrived under.

    Reported rather than derived: this is the one field that lets someone
    verify a result against their own terminal, so it is never filled in
    with "now" when the bar did not carry a time.
    """
    if not isinstance(bar, dict):
        return ""
    for key in ("time", "ts", "timestamp", "datetime", "date"):
        val = bar.get(key)
        if val not in (None, "", 0):
            return str(val)
    return ""


#: How far from the entry a stop or a target may sit, as a fraction of
#: the entry price. Deliberately enormous: this is not a risk rule, it
#: is the line past which a number cannot be a price for this
#: instrument at all.
_MAX_BOUND_SPAN = 0.5


def sane_bounds(side: str, entry: float, sl: float, tp: float) -> tuple[float, float, list[str]]:
    """A stop and a target that can only do what they are named for.

    Reported from a real run: trades that LOST money were listed with
    "tp" as the reason they closed. A take-profit cannot lose - unless
    it is on the wrong side of the entry, and then it is hit on the
    very next bar at a price far away from the market, which is how a
    strategy that returns a DISTANCE ("sl": 20) instead of a PRICE, or
    that has its buy and sell branches crossed, produces a book full of
    catastrophic "profits taken".

    The replay used to honour whatever number it was handed, which made
    an unanswerable result: the table said tp, the money said loss, and
    neither was wrong about what had been executed. So the bounds are
    checked against the direction of the trade when the position opens:

      buy   stop below the entry, target above it
      sell  stop above the entry, target below it

    A bound on the wrong side is DROPPED, not corrected - the engine
    does not know what the strategy meant, and inventing a target is
    worse than trading without one. Each drop is named in the returned
    list so the run can report how many it refused rather than quietly
    changing somebody's strategy.

    Zero means "not set" throughout, which is MetaTrader's own
    convention and the one the strategies already use.
    """
    dropped: list[str] = []
    try:
        entry_f = float(entry or 0)
        sl_f = float(sl or 0)
        tp_f = float(tp or 0)
    except (TypeError, ValueError):
        return 0.0, 0.0, ["sl", "tp"]
    if entry_f <= 0:
        return 0.0, 0.0, []
    buy = str(side or "").lower() == "buy"
    if sl_f > 0 and (sl_f >= entry_f if buy else sl_f <= entry_f):
        dropped.append("sl")
        sl_f = 0.0
    if tp_f > 0 and (tp_f <= entry_f if buy else tp_f >= entry_f):
        dropped.append("tp")
        tp_f = 0.0
    # Far enough away to be a different number entirely.
    #
    # The side test alone passes ("sl": 20, "tp": 40) on gold at 2000:
    # 20 is genuinely below the entry, so it reads as a legal stop, and
    # the trade then runs with a 99% stop that can never be reached.
    # That is the other half of the distance-for-a-price mistake, and
    # the half that produces a book of trades which only ever close at
    # the end of the run. Nothing legitimate puts a bound half the
    # price of the instrument away from the market.
    span = _MAX_BOUND_SPAN * entry_f
    if sl_f > 0 and abs(entry_f - sl_f) > span:
        dropped.append("sl")
        sl_f = 0.0
    if tp_f > 0 and abs(tp_f - entry_f) > span:
        dropped.append("tp")
        tp_f = 0.0
    # A negative or zero price is not a bound, it is a bug upstream.
    if sl_f < 0:
        dropped.append("sl")
        sl_f = 0.0
    if tp_f < 0:
        dropped.append("tp")
        tp_f = 0.0
    return sl_f, tp_f, dropped


# How many replayed bars travel with each progress update. Enough for
# the desk to draw a chart that is recognisably moving, small enough
# that the cost per update does not grow with the length of the run.
_REPLAY_BARS = 160

#: How often the replay reports itself, in seconds of wall clock.
#:
#: It used to report every `total // 50` bars - "~2% at a time" - and
#: that is the whole of "the backtest runs but the candles never
#: move". Two per cent is a fraction of the WORK, not of the time, and
#: the robot asks the model for a read on every bar: on a six-month M5
#: window two per cent is several minutes of silence, during which the
#: desk has a spinner, a progress bar on 0, and no replay frame at
#: all. The trader cancels - which is the one thing that does produce
#: output - and reports that the run only works when stopped.
#:
#: A clock is the right unit because what is being fed is a screen. It
#: also bounds the cost from the other side: on a fast window of a few
#: thousand bars the old rule fired fifty times no matter how quick
#: they were, and this fires no more often than twice a second however
#: many bars pass in between.
_REPLAY_EVERY_S = 0.5

#: Ceiling on a strategy's declared history window, so a typo in an
#: uploaded strategy cannot ask for more bars than the run holds. The
#: window itself comes from the strategy (BaseStrategy.history_window);
#: 0 there means "the whole run", which is the default and the old
#: behaviour.
#:
#: Why strategies may declare one at all: a replay hands ctx.candles to
#: the strategy on every bar and the builtins turn that straight into a
#: DataFrame, so a full-history window makes a run quadratic. Thirty
#: days of M1 is 43 200 bars, and that was 745 seconds.
#:
#: MEASURED before any builtin was given a window. 30 days of M15 (2880
#: bars) and of M5 (8640), window 1500 against the full history:
#: ema_rsi, price_action and atr_breakout produced an identical trade
#: count, identical per-trade profits and an identical equity curve, at
#: 51s against 65s on M5. smart_money did NOT - 14 trades against 11 -
#: because _htf_bias resamples the whole frame, so it declares no window
#: and still gets everything. The A/B is engine/tests/test_backtest_window.py.
#:
#: Raised from 200 000 when the product window went to six months: M1 is
#: now 259 200 bars, and a ceiling below the window silently becomes the
#: window - which is the whole failure mode this constant exists to be
#: measured against rather than guessed at.
_WINDOW_CEILING = 400_000

#: How often a learning replay retrains, in bars.
#:
#: Only strategies that declare ``learns = True`` train at all, and today
#: that is the robot-only replay. Live, the AI retrains every
#: ``retrain_every_bars`` (40 by default), which would be hundreds of
#: full refits across a replay and would make a run take longer than
#: anyone will wait. 250 keeps the model moving through the window
#: without the replay turning into a training job; every refit uses only
#: bars already replayed, so the choice of interval cannot leak the
#: future either way.
_LEARN_EVERY = 250

#: Bars handed to each of those refits. A cap, so the cost of a refit is
#: flat instead of growing with how far into the run it happens.
_LEARN_BARS = 6_000


def _slim(bar: Any) -> dict[str, Any]:
    """A bar reduced to what a chart needs.

    MT5 bars carry spread, tick volume and real volume as well; none of
    that is drawn, and all of it would be sent twice a second.
    """
    if not isinstance(bar, dict):
        return {}
    def num(*keys: str) -> float:
        for k in keys:
            v = bar.get(k)
            if v not in (None, ""):
                try:
                    return round(float(v), 6)
                except (TypeError, ValueError):
                    return 0.0
        return 0.0
    return {
        "t": _bar_time(bar),
        "o": num("open", "o"),
        "h": num("high", "h"),
        "l": num("low", "l"),
        "c": num("close", "c"),
    }


def _strategy_declines(strategy: Any, top: int = 8) -> list[tuple[str, int]]:
    """What the strategy said when it declined, worst first.

    Every built-in and the shipped template call ``self.decline(...)``
    rather than returning a bare None, so this is the difference
    between "no trades" and "no trades because the last leg was never
    a higher low, 727 times". A strategy that does not use it reports
    nothing, which is honest: it has not said.
    """
    try:
        rows = strategy.refusal_report(top) if hasattr(strategy, "refusal_report") else []
    except Exception:
        return []
    out: list[tuple[str, int]] = []
    for row in rows or []:
        try:
            out.append((str(row[0]), int(row[1])))
        except (TypeError, ValueError, IndexError):
            continue
    return out


def _thin(values: list[float], most: int) -> list[float]:
    """Shorten a long series without losing what happened in it.

    The live curve is republished twice a second while a replay runs, so
    sending every point would grow without bound over a long test. The
    first and last points are always kept: the ends are the two the eye
    actually reads.

    This used to take every Nth point, and on a long run N is large -
    twenty thousand points down to five hundred is one sample in forty.
    A drawdown that opened and closed inside forty points was therefore
    not drawn small, it was not drawn at all: the curve the desk
    received had never been below the line the equity really went
    below. "The backtest curve does not show the losses" was reported
    exactly that way, and it was true - the losses were dropped here,
    in a function whose job was supposed to be making the same shape
    smaller.

    So each bucket now contributes its lowest and its highest value, in
    the order they happened. The extremes of every stretch survive at
    any length, which is what makes the thinned curve a picture of the
    run rather than a picture of forty of its points. The output is the
    same length as before, because it is the transport budget that
    decided that number.
    """
    n = len(values)
    if n <= most:
        return [round(float(v), 2) for v in values]
    buckets = max(1, most // 2)
    out: list[float] = []
    for k in range(buckets):
        a = (k * n) // buckets
        b = max(a + 1, ((k + 1) * n) // buckets)
        chunk = values[a:b]
        lo = min(chunk)
        hi = max(chunk)
        # In the order they occurred, or the line would zigzag against
        # time and the shape would be a lie of a different kind.
        out.extend([lo, hi] if chunk.index(lo) <= chunk.index(hi) else [hi, lo])
    # The ends are facts, not samples: where the run started and where
    # it finished.
    out[0] = values[0]
    out[-1] = values[-1]
    while len(out) < most:
        out.append(values[-1])
    return [round(float(v), 2) for v in out[:most]]


class Backtester:
    """Offline replay of REAL historical bars supplied by MT5.

    The backtester never invents candles. If `bars` is empty it refuses to run.
    Live trading never imports this class.
    """

    def run(
        self,
        strategy,
        bars: list[dict[str, Any]],
        symbol: str,
        timeframe: str,
        initial_equity: float = 10_000.0,
        point_value: float = 1.0,
        warmup: int = 80,
        ai: AIEngine | None = None,
        progress: Any = None,
        volume_mode: str = "auto",
        manual_volume: float = 0.0,
        max_open: int = 1,
        pip_size: float = 0.0,
        should_stop: Any = None,
        prop: dict[str, Any] | None = None,
        robot: Any = None,
        profit: Any = None,
        risk_free: dict[str, Any] | None = None,
        money: dict[str, Any] | None = None,
        danger: dict[str, Any] | None = None,
        auto_entry: dict[str, Any] | None = None,
        costs: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Replay real bars. `progress(done, total)` is optional and never fatal.

        `prop` is a prop profile to hold the replay to - the same dict
        shape the live PropEngine carries. Passed, the run is a funded
        account rather than a trading account: it can be stopped for the
        day, it can be failed outright, and its lots are capped. Omitted
        (the normal case), nothing changes. See prop/replay.py, and note
        that this is deliberately independent of whether prop mode is
        armed on the live desk: the question "would this survive a
        challenge" is one a trader asks BEFORE arming anything.

        `should_stop()` is asked, every bar, whether the trader has
        called the run off. A replay asks the AI for a fresh read on
        every bar, so a six-month M1 run is minutes of work that used
        to be uninterruptible: the only way out was to close the desk
        or wait. Asked for in those words - "put something in the
        backtest to cancel it".

        Stopping is not failing. The bars that were replayed were
        really replayed and the trades they produced are real, so the
        run returns what it has with `cancelled` set, and says how far
        it got. What it must never do is present a part of a window as
        though it were the whole of it, which is why the flag travels
        all the way to the result rather than being swallowed here.

        A run asks the AI for a fresh read on every bar, so fifteen hundred
        bars is not instant. Without a progress callback the only thing the
        desk could do was wait on one HTTP request and eventually decide the
        engine had died - which is exactly what it did.

        `volume_mode` and `manual_volume` are the desk's own lot setting,
        passed in so a replay sizes its trades the way the live robot
        would: manual pins every entry to the trader's fixed lot, auto
        leaves the strategy's own volume alone. The backtest used to
        ignore the setting entirely and fall back to a hard-coded 0.1
        lot, so the money it reported was not the money the same signals
        would have made.

        `max_open` is how many positions may run at once, matching the
        live cap. It was fixed at one: every signal after the first was
        silently dropped until the open trade closed, which is why a
        strategy that fires in clusters showed a handful of trades over
        a window where the robot would have taken many.
        """
        # A strategy may need more settling than the caller's default --
        # the robot-only replay cannot decide anything until the model it
        # *is* has been trained. Clamped to half the run so a greedy
        # declaration cannot leave nothing to test.
        try:
            want = int(getattr(strategy, "warmup_bars", 0) or 0)
        except (TypeError, ValueError):
            want = 0
        if want > warmup and bars:
            warmup = max(warmup, min(want, max(1, len(bars) // 2)))
        if not bars or len(bars) < warmup + 5:
            return {"ok": False, "error": "not enough real historical bars from MT5 to backtest"}
        if getattr(strategy, "on_start", None) is None:
            return {"ok": False, "error": "strategy has no lifecycle methods"}
        equity = initial_equity
        peak = initial_equity
        curve = [equity]
        trades: list[dict[str, Any]] = []
        positions: list[dict[str, Any]] = []
        cap = max(1, int(max_open or 1))
        # Normalised once here and reported in the result below, so what
        # the desk prints is what the replay sized its entries with.
        mode = "manual" if str(volume_mode or "auto").lower() == "manual" else "auto"
        lot = max(0.0, float(manual_volume or 0.0))
        # A learning replay trains as it goes, so it must never touch the
        # desk's live model: it gets its own brain with a throwaway model
        # directory, which is deleted when the run ends. A caller that
        # passed a brain in keeps that brain -- that is an explicit
        # choice and the tests rely on it.
        learns = bool(getattr(strategy, "learns", False))
        scratch: Any = None
        if learns and ai is None:
            brain, scratch = self._scratch_brain()
        else:
            brain = ai or AIEngine()
        try:
            return self._replay(
                strategy, bars, symbol, timeframe, initial_equity, point_value,
                warmup, brain, progress, volume_mode, manual_volume, cap, pip_size,
                mode, lot, equity, peak, curve, trades, positions, learns,
                should_stop,
                PropReplay(prop, initial_equity) if prop else None,
                # The robot's own decision settings. Reported: "I
                # changed the robot's settings and the equity curve
                # showed the same thing" - it did, because only the lot
                # rule and the prop profile ever reached the replay.
                # See backtest/robot.py.
                robot if isinstance(robot, RobotRules) else (
                    robot_rules(robot) if robot is not None else None
                ),
                # Automatic profit taking, applied here too. Every
                # robot setting has to reach the replay or the curve
                # describes a robot nobody is running - and this one
                # closes trades, so leaving it out would change every
                # exit in the report.
                profit_rule.normalise(profit),
                scratch is not None,
                # The desk's risk-free card. Without it the replay
                # moved every stop to break-even at 0.8R whatever the
                # trader had armed - see _manage_rules.
                risk_free,
                # The four cards that were accepted here and then
                # dropped on the floor.
                #
                # run() grew a parameter for each of them as they were
                # added - money, danger, auto_entry - and the call
                # below was never extended to match, so the desk sent
                # them, this method took them, and _replay ran on its
                # defaults. Every one of them is a setting a trader
                # can see on their own screen, which is the whole
                # reason they were wired in the first place.
                money,
                danger,
                auto_entry,
                costs,
            )
        finally:
            if scratch is not None:
                shutil.rmtree(scratch, ignore_errors=True)

    @staticmethod
    def _scratch_brain() -> tuple[AIEngine, str]:
        """A brain with its own empty model directory, and that directory.

        ``AIEngine()`` loads (and ``fit`` later overwrites) the model the
        live desk trades on. A replay that trains would therefore both
        start from whatever the desk happens to know today -- which
        includes the future, relative to the window being replayed -- and
        leave its own half-trained weights behind. Both are disqualifying,
        so the replay learns in a temporary directory instead.
        """
        brain = AIEngine()
        directory = tempfile.mkdtemp(prefix="aurion-replay-")
        brain.models = LiveModels(Path(directory))
        brain.last = brain._idle()
        brain.by_symbol = {}
        return brain, directory

    def _replay(
        self,
        strategy,
        bars: list[dict[str, Any]],
        symbol: str,
        timeframe: str,
        initial_equity: float,
        point_value: float,
        warmup: int,
        brain: AIEngine,
        progress: Any,
        volume_mode: str,
        manual_volume: float,
        cap: int,
        pip_size: float,
        mode: str,
        lot: float,
        equity: float,
        peak: float,
        curve: list[float],
        trades: list[dict[str, Any]],
        positions: list[dict[str, Any]],
        learns: bool = False,
        should_stop: Any = None,
        book: PropReplay | None = None,
        rules: Any = None,
        taking: dict[str, Any] | None = None,
        fresh_brain: bool = False,
        risk_free: dict[str, Any] | None = None,
        money: dict[str, Any] | None = None,
        danger: dict[str, Any] | None = None,
        auto_entry: dict[str, Any] | None = None,
        costs: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """The bar loop itself. Split out only so run() can clean up after it.

        ``book`` is the prop account, when there is one. It is consulted
        at four points and nowhere else: the top of the bar (roll the
        day, trip the breaches), before an entry, when sizing it, and
        when deciding whether an open position is allowed to stay. Kept
        to those four so a run WITHOUT a prop profile executes exactly
        the path it executed before this existed.
        """
        feats = self._precompute_features(bars)
        # The strategies' own frame, hoisted the same way and for the
        # same reason as the AI's above. See FramedWindow: every builtin
        # opens its bar with candles_to_frame(ctx.candles), and rebuilding
        # that from dicts once per bar was 42% of a replay.
        #
        # The shortcut is only offered when the frame has exactly one row
        # per bar. candles_to_frame drops rows whose OHLC will not parse,
        # and a single dropped row shifts every position after it, so a
        # window addressed by position would then be quietly wrong -
        # reading the wrong bars rather than failing. Series with bad
        # rows in them simply keep the old path.
        shared = None
        try:
            built = candles_to_frame(bars)
            if len(built) == len(bars) and not built.empty:
                shared = built
        except Exception:
            shared = None       # never let an optimisation break a run
        # What the strategy says it reads. 0 (the default) means the
        # whole run, which is how this always behaved.
        try:
            span = max(0, min(_WINDOW_CEILING, int(getattr(strategy, "history_window", 0) or 0)))
        except (TypeError, ValueError):
            span = 0
        ctx_start = self._ctx(strategy, symbol, timeframe, bars[:warmup], None, equity, [], brain)
        strategy.on_start(ctx_start)
        fees = self._cost_rules(costs)
        manage = self._manage_rules(getattr(strategy, "params", {}) or {}, risk_free)
        # Carried with the stop rules rather than passed separately:
        # _manage is called from the bar loop and every caller would
        # otherwise have to remember it.
        manage["costs"] = dict(fees)
        cash = self._money_rules(money)
        guard = self._danger_rules(danger)
        gate = self._auto_entry_rules(
            {**(auto_entry if isinstance(auto_entry, dict) else {}),
             "spread": fees["spread"]})
        #: Plans waiting at their own price for the market to agree.
        parked: dict[str, dict[str, Any]] = {}
        # Stops and targets the strategy asked for and this replay would
        # not place, counted by kind. Reported with the result: a run
        # that silently dropped half its targets is a different run from
        # one that placed them, and the trader has to be able to see
        # which one they are reading.
        refused: dict[str, int] = {}
        # How often the STRATEGY itself had something to say, and how
        # often that became a position.
        #
        # Reported: "with my custom strategy I get no signal, no trade,
        # and even the backtest shows nothing." A result that says "0
        # trades" and nothing else cannot tell the three cases apart:
        # a strategy that never fired, a strategy that fired and was
        # refused by the robot's settings, and a strategy that fired
        # into a cap. Those have completely different answers, so the
        # run counts them.
        seen_entries = 0
        opened_entries = 0
        total = max(1, len(bars) - warmup)
        # Time, not bar count: see _REPLAY_EVERY_S. Zero means the
        # first bar of the run reports immediately, so the desk has a
        # frame to draw before the first bar has even been priced.
        last_report = 0.0
        # Where the replay actually stopped, and whether it was called
        # off. On a run that finishes these are the last bar and False,
        # which is what every line below already assumed.
        stopped_at = len(bars) - 1
        cancelled = False
        # Set when the prop rulebook ends the run; see the breach check
        # in the bar loop. None on every other kind of ending.
        prop_stop: dict[str, Any] | None = None
        for i in range(warmup, len(bars)):
            # Asked every bar, not every progress tick: a tick is up to
            # two per cent of the run, which on a long replay is the
            # difference between a button that works and a button that
            # appears not to.
            if should_stop is not None:
                try:
                    if should_stop():
                        cancelled = True
                        stopped_at = max(warmup, i - 1)
                        break
                except Exception:
                    # A broken canceller must not end the run; it just
                    # stops being consulted.
                    should_stop = None
            due = False
            if progress is not None:
                now_s = time.monotonic()
                # The last bar always reports, so a run that ends
                # between two ticks still leaves the desk on 100%
                # rather than on whatever it last happened to see.
                due = (now_s - last_report >= _REPLAY_EVERY_S) or (i == len(bars) - 1)
                if due:
                    last_report = now_s
            if due:
                try:
                    # Carry the run's state, not just how far along it is.
                    # A percentage says the engine is alive; it does not
                    # let the desk show the replay happening. The curve is
                    # thinned to something a sparkline can use, and only
                    # the tail of the trade list travels - the whole thing
                    # arrives at the end anyway.
                    # The bars being replayed travel with the progress.
                    #
                    # Without them the desk had nothing of the test to
                    # draw, so it drew the only candles it had - the live
                    # market - beside a replay of a window that had
                    # finished hours ago. Two unrelated things in one
                    # panel, the larger of them labelled as the test.
                    # A window of the most recent bars is enough to show
                    # the replay moving and is a fixed cost per update.
                    seen = bars[max(warmup, i - _REPLAY_BARS + 1): i + 1]
                    progress(i - warmup, total, {
                        "equity": round(equity, 2),
                        "peak": round(peak, 2),
                        "equity_curve": _thin(curve, 240),
                        "trades_so_far": len(trades),
                        "recent_trades": trades[-12:],
                        "at": _bar_time(bars[i]),
                        "open_side": (positions[0].get("type") if positions else None),
                        "open_count": len(positions),
                        "replay_bars": [_slim(b) for b in seen],
                        # Where the trades sit on those bars, so they can
                        # be marked rather than merely counted.
                        "marks": self._marks(trades, positions, seen),
                        # The prop account's two gauges, live.
                        #
                        # Sent with the progress rather than only with
                        # the result because the daily loss and the
                        # drawdown are the figures a prop trader
                        # watches WHILE a run goes, and a final reading
                        # cannot show the hour the account nearly died.
                        # Absent entirely on an ordinary run, so the
                        # desk has nothing to decide about an empty
                        # prop block.
                        **({"prop": book.live()} if book is not None else {}),
                    })
                except TypeError:
                    # An older two-argument reporter. Keep it working.
                    try:
                        progress(i - warmup, total)
                    except Exception:
                        progress = None
                except Exception:
                    progress = None         # a broken reporter must not stop the run
            lo = max(0, i + 1 - span) if span else 0
            window = FramedWindow(bars[lo : i + 1], shared, lo, i + 1)
            bar = bars[i]
            price = float(bar.get("close") or bar.get("c") or 0)
            if price <= 0:
                continue
            # Read once per bar. Every prop rule is a question about
            # when, and parsing the stamp four times a bar on a
            # 250 000-bar run is not free.
            when = parse_bar_time(bar.get("time")) if book is not None else None
            # Settle every open trade against this bar before asking the
            # strategy anything. Iterated over a copy, because closing
            # removes from the list being walked.
            for pos in list(positions):
                hit = self._hit(pos, bar)
                if hit:
                    pnl = self._pnl(pos, hit["price"], point_value, fees, bar)
                    equity += pnl
                    if book is not None:
                        book.note_close(pnl)
                    if rules is not None:
                        # The re-entry stand-down is measured in BARS,
                        # and in a replay the bars are the clock - so
                        # this is the one place the brake can be
                        # modelled exactly rather than approximated.
                        rules.note_close(
                            pnl, bar_index=i,
                            strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                        )
                    risk0 = pos.get("initial_sl") or pos.get("sl")
                    trades.append({
                        **pos,
                        "exit": hit["price"],
                        "profit": pnl,
                        "exit_time": bar.get("time"),
                        "exit_reason": hit["reason"],
                        "pips": self._pips(pos, hit["price"], pip_size),
                        "risk": abs(pos["entry"] - float(risk0)) * pos["volume"] * point_value if risk0 else 0,
                    })
                    positions.remove(pos)
                else:
                    # Automatic profit taking, exactly as live.
                    #
                    # Measured on the CLOSE of the bar, never on its
                    # high: a rule that reacts to the best price
                    # inside a bar is reading the future, which is the
                    # classic way a replay flatters itself. The live
                    # rule sees every tick and will usually do a
                    # little better than this; a backtest that claimed
                    # the high would be promising something the robot
                    # cannot deliver. Same reasoning as _manage.
                    # The danger guard, before the profit rule: live it
                    # is the rule that gets a position out of trouble,
                    # and a replay that never ran it reported losses
                    # the robot would have cut.
                    #
                    # Not applied on the bar the position opened, which
                    # is this replay's reading of the live grace
                    # period: a position judged on the tick it was
                    # placed is judged on the spread.
                    if guard["enabled"] and pos.get("time") != bar.get("time"):
                        verdict = danger_rules.score_position(
                            {"type": pos.get("type"), "price_open": pos.get("entry"),
                             "price_current": price, "sl": pos.get("sl"),
                             "profit": self._pnl(pos, price, point_value, fees, bar)},
                            candles=list(window)[-32:],
                            ai=state,
                            balance=equity,
                        )
                        if float(verdict.get("score") or 0) >= guard["threshold"]:
                            pnl = self._pnl(pos, price, point_value, fees, bar)
                            equity += pnl
                            if book is not None:
                                book.note_close(pnl)
                            if rules is not None:
                                rules.note_close(
                                    pnl, bar_index=i,
                                    strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                                )
                            risk0 = pos.get("initial_sl") or pos.get("sl")
                            trades.append({
                                **pos,
                                "exit": price,
                                "profit": pnl,
                                "exit_time": bar.get("time"),
                                "exit_reason": "danger",
                                "danger": round(float(verdict.get("score") or 0), 1),
                                "pips": self._pips(pos, price, pip_size),
                                "risk": (abs(pos["entry"] - float(risk0)) * pos["volume"] * point_value
                                         if risk0 else 0),
                            })
                            positions.remove(pos)
                            continue

                    said = None
                    if taking and taking.get("enabled"):
                        said = profit_rule.verdict(
                            pos.get("type"), pos.get("entry"),
                            pos.get("initial_sl") or pos.get("sl"), pos.get("tp"),
                            price, float(pos.get("best_gain") or 0.0), taking,
                        )
                        pos["best_gain"] = said.best
                    if said is not None and said.close:
                        pnl = self._pnl(pos, price, point_value, fees, bar)
                        equity += pnl
                        if book is not None:
                            book.note_close(pnl)
                        if rules is not None:
                            rules.note_close(
                                pnl, bar_index=i,
                                strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                            )
                        risk0 = pos.get("initial_sl") or pos.get("sl")
                        trades.append({
                            **pos,
                            "exit": price,
                            "profit": pnl,
                            "exit_time": bar.get("time"),
                            "exit_reason": f"take_profit_{said.code}",
                            "pips": self._pips(pos, price, pip_size),
                            "risk": (abs(pos["entry"] - float(risk0)) * pos["volume"] * point_value
                                     if risk0 else 0),
                        })
                        positions.remove(pos)
                        continue
                    # Manage the stop the way the live robot manages it.
                    self._manage(pos, bar, manage)
            # The prop account sees this bar before anything else does.
            #
            # On equity, including what is still open: a funded
            # account's daily loss is not a closed-profit figure, and
            # that difference is precisely what catches a strategy
            # sitting on a loser. Done after the exits above so the
            # equity it judges is this bar's, not last bar's.
            if book is not None:
                book.on_bar(when, equity)
                # Positions the rulebook will not let stay: a hold that
                # has run too long, or anything at all once the account
                # is locked or the weekend is here.
                for pos in list(positions):
                    forced = book.must_close(pos, when)
                    if not forced:
                        continue
                    pnl = self._pnl(pos, price, point_value, fees, bar)
                    equity += pnl
                    book.note_close(pnl)
                    if rules is not None:
                        rules.note_close(
                            pnl, bar_index=i,
                            strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                        )
                    trades.append({**pos, "exit": price, "profit": pnl,
                                   "exit_time": bar.get("time"),
                                   "exit_reason": "prop", "prop_reason": forced,
                                   "pips": self._pips(pos, price, pip_size),
                                   "risk": self._risk(pos, point_value)})
                    positions.remove(pos)
                # A failed challenge ends the run here.
                #
                # Asked for: "when prop is violated the backtest should
                # stop and the reason should be written." Continuing
                # past a breach is not a conservative choice, it is a
                # misleading one - the account did not exist after that
                # bar, so every trade the replay would go on to take is
                # a trade on an account the firm has closed, and the
                # equity curve drawn from them is a curve nobody could
                # have had. Stopping is what makes "it failed on day
                # four" a result rather than a footnote under six
                # months of fiction.
                #
                # must_close above has already flattened the book at
                # this bar's price, so the figures are settled before
                # the break; prop_stop carries the reason out to the
                # caller. A cancel sets `cancelled` and this does not:
                # they are different endings and the desk labels them
                # differently.
                if book.locked:
                    prop_stop = {
                        "code": book.lock_code,
                        "why": book.lock_reason,
                        # Numbers as well as the sentence: the desk
                        # rebuilds this line in the trader's own
                        # language from the code and these.
                        "args": dict(book.lock_args),
                        "at": _bar_time(bar),
                    }
                    stopped_at = i
                    curve.append(equity)
                    peak = max(peak, equity)
                    break
            account = {"equity": equity, "balance": equity, "profit": 0, "currency": "USD"}
            if learns and (i - warmup) % _LEARN_EVERY == 0:
                # Trained on bars already replayed and never on the ones
                # ahead. A failure here is not fatal: the strategy simply
                # keeps seeing a model that is not ready, which it
                # reports as a refusal rather than as silence.
                try:
                    brain.train(bars[max(0, i + 1 - _LEARN_BARS): i + 1], symbol, timeframe)
                except Exception:
                    log.exception("replay retrain skipped")
            # Entries planted on an earlier bar, asked again. Live this
            # is watch_parked_entries on its own cycle; here the bar IS
            # the cycle. Done before the strategy speaks, because an
            # entry already waiting at a price has first claim on this
            # bar - it was decided first.
            if parked:
                for ready in self._release_parked(parked, gate, bar, window, i, refused):
                    if len(positions) >= cap:
                        break
                    opened_entries += self._open_entry(
                        payload=ready["payload"], action=ready["side"],
                        price=float(ready["price"]), symbol=symbol, bar=bar, when=when,
                        positions=positions, cap=cap, equity=equity, cash=cash,
                        book=book, rules=rules, mode=mode, volume_mode=volume_mode,
                        manual_volume=manual_volume, point_value=point_value,
                        form_factor=float(ready.get("form_factor") or 1.0), refused=refused,
                        spread=fees["spread"],
                    )
            state = brain.infer(window, symbol, timeframe, frame=self._feature_row(feats, i, bars))
            ctx = self._ctx(strategy, symbol, timeframe, window, bar, equity, positions, brain, state)
            signal = strategy.on_candle(ctx)
            if not signal:
                peak = max(peak, equity)
                curve.append(equity)
                continue
            payload = signal.to_dict() if hasattr(signal, "to_dict") else dict(signal)
            entry_px = price
            action = payload.get("action")
            if action == "close" and positions:
                # A close signal flattens the book, the way it does live -
                # except where a minimum-hold rule still holds a
                # position. Only a close the STRATEGY chose is held
                # back; stops, targets and forced exits are never
                # delayed by it, because a minimum hold that could
                # postpone a stop-loss would turn a risk rule into a
                # risk. See PropReplay.may_close.
                kept: list[dict[str, Any]] = []
                for pos in list(positions):
                    if book is not None and not book.may_close(pos, when):
                        kept.append(pos)
                        continue
                    pnl = self._pnl(pos, price, point_value, fees, bar)
                    equity += pnl
                    if book is not None:
                        book.note_close(pnl)
                    if rules is not None:
                        # The re-entry stand-down is measured in BARS,
                        # and in a replay the bars are the clock - so
                        # this is the one place the brake can be
                        # modelled exactly rather than approximated.
                        rules.note_close(
                            pnl, bar_index=i,
                            strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                        )
                    trades.append({**pos, "exit": price, "profit": pnl, "exit_time": bar.get("time"),
                                   "exit_reason": payload.get("reason") or "strategy",
                                   "pips": self._pips(pos, price, pip_size),
                                   "risk": self._risk(pos, point_value)})
                positions = kept
            elif action in {"buy", "sell"}:
                seen_entries += 1
            if action in {"buy", "sell"} and len(positions) < cap:
                # The prop rulebook gets the first word on an entry.
                #
                # Before the levels are worked out, because a refused
                # entry has no levels: the hours window, the allowed
                # symbols, the lock, the day stop and - where the
                # profile opts into them - the ticket counts. Each
                # refusal is tallied rather than merely dropped, since
                # "what stopped it" is most of what a prop backtest is
                # for: four hundred refusals from the session window is
                # a strategy that needs a different session, not a
                # different strategy.
                if book is not None:
                    allowed, _why = book.allow_entry(
                        when=when, symbol=symbol, side=action, positions=positions,
                    )
                    if not allowed:
                        peak = max(peak, equity)
                        curve.append(equity)
                        continue
                # Then the robot's own settings - the quality floor,
                # the approval stage and the re-entry brakes - using
                # the same pure modules the live engine decides with.
                #
                # Reported: "every robot setting should affect the
                # backtest too; I changed them and the equity curve
                # showed the same thing". It did: none of these ever
                # reached the replay, so a trader could move the
                # conviction floor from 0.55 to 0.90 and measure a
                # robot nobody was running.
                form_factor = 1.0
                if rules is not None:
                    ok_robot, _code, form_factor = rules.allow(
                        payload, str(action), bar_index=i,
                        strategy=getattr(strategy, "name", "") or strategy.__class__.__name__,
                    )
                    if not ok_robot:
                        refused[_code] = refused.get(_code, 0) + 1
                        peak = max(peak, equity)
                        curve.append(equity)
                        continue
                    # Then the AI veto, which live sits immediately
                    # after the approval stage and immediately before
                    # the entry is sized - the same place, so the same
                    # entries survive it.
                    #
                    # It was missing entirely: a desk running with
                    # "the AI must agree" switched on measured a robot
                    # that asked nobody, and every entry the model
                    # would have blocked was in the report as a trade.
                    ok_ai, ai_code = rules.ai_allows(str(action), state)
                    if not ok_ai:
                        refused[ai_code] = refused.get(ai_code, 0) + 1
                        peak = max(peak, equity)
                        curve.append(equity)
                        continue
                # Auto entry: rest the order at its own level instead
                # of taking the market, and wait for the candles to
                # agree with it.
                #
                # The setting did nothing here. A desk that plants its
                # entries at a level and fills on confirmation was
                # replayed buying every signal at the close of the bar
                # it fired on - a different price, a different stop
                # distance and a different result, which is the whole
                # reason the setting exists.
                if gate["enabled"]:
                    held = self._plan_entry(
                        gate, payload, str(action), price, window, i, form_factor)
                    if held is not None:
                        parked[held["key"]] = held
                        refused["waiting_entry"] = refused.get("waiting_entry", 0) + 1
                        peak = max(peak, equity)
                        curve.append(equity)
                        continue
                opened_entries += self._open_entry(
                    payload=payload, action=action, price=entry_px, symbol=symbol,
                    bar=bar, when=when, positions=positions, cap=cap, equity=equity,
                    cash=cash, book=book, rules=rules, mode=mode,
                    volume_mode=volume_mode, manual_volume=manual_volume,
                    point_value=point_value, form_factor=form_factor, refused=refused,
                    spread=fees["spread"],
                )
                peak = max(peak, equity)
                curve.append(equity)
                stopped_at = i
                continue
            peak = max(peak, equity)
            curve.append(equity)
            stopped_at = i
        # Anything still open is closed on the last bar that was
        # REPLAYED, not the last bar that was handed over. On a
        # completed run they are the same bar; on a cancelled one they
        # are not, and closing at bars[-1] would settle a position at a
        # price from the future of the run the trader stopped.
        final = bars[max(0, min(stopped_at, len(bars) - 1))]
        for pos in list(positions):
            last = float(final.get("close") or 0)
            pnl = self._pnl(pos, last, point_value, fees, final)
            equity += pnl
            trades.append({**pos, "exit": last, "profit": pnl, "exit_time": final.get("time"),
                           "exit_reason": "cancelled" if cancelled else "eod",
                           "pips": self._pips(pos, last, pip_size),
                           "risk": self._risk(pos, point_value)})
            curve.append(equity)
        positions = []
        metrics = summarize(trades, curve, initial_equity)
        if progress is not None:
            try:
                progress(total, total)
            except Exception:
                pass
        return {
            "ok": True,
            "mode": "backtest",
            # A cancelled run is a real result over a shorter window,
            # not an error: the desk needs to label it so a half window
            # is never read as a whole one. Absent from a run that
            # finished, rather than reported as False.
            **({"cancelled": True} if cancelled else {}),
            # Ended by the rulebook, not by the trader and not by the
            # end of the data. Carries the rule that was broken and the
            # bar it broke on, so the desk can say which one in the
            # trader's own language rather than printing the engine's
            # sentence. Absent unless it happened.
            **({"prop_stopped": prop_stop} if prop_stop else {}),
            "symbol": symbol,
            "timeframe": timeframe,
            "bars": len(bars),
            "strategy": getattr(strategy, "name", "unknown"),
            "metrics": metrics,
            "management": manage,
            # The prop account's own verdict, beside the strategy's.
            # Absent entirely on an ordinary run rather than reported
            # as applied:false, so nothing downstream has to decide
            # what an empty prop block means.
            **({"prop": book.summary()} if book is not None else {}),
            # Which of the robot's own settings this run decided with,
            # and what each of them refused.
            #
            # Same reason the lot mode is reported: "it used your
            # settings" is an assertion until the result says which
            # ones. A run that took four trades instead of forty
            # should be able to say that the conviction floor refused
            # thirty-six of them.
            **({"robot": rules.summary()} if rules is not None else {}),
            # Automatic profit taking, as this run applied it. Absent
            # when it is off, so an older engine and a run with the
            # rule disabled look the same to the desk.
            **({"take_profit": dict(taking)} if taking and taking.get("enabled") else {}),
            "trades": trades[-200:],
            # The WHOLE run, thinned - not the last 500 points.
            #
            # Reported: "the equity curve changes when the backtest
            # finishes and no longer matches what it showed while it
            # ran". It did. The live panel publishes _thin(curve, 240),
            # which is the entire run evenly sampled, and the result
            # published curve[-500:], which is the tail. On any run with
            # more than 500 curve points the two describe different
            # periods, so the picture visibly jumped at the finish and
            # the final one silently hid the beginning - including, on a
            # long run, the drawdown the trader was looking for.
            #
            # Same function, same meaning, slightly denser because this
            # one is drawn large and only sent once.
            "equity_curve": _thin(curve, 500),
            "ts": utc_iso(),
            # Provenance. The run already refuses to start without real
            # bars from MT5, but "it is real" is an assertion until the
            # result says which bars. These are read off the first and
            # last bar actually replayed, so a trader can open the same
            # window in MetaTrader and check the figures came from there.
            "data": {
                "source": "mt5",
                # The first bar TRADED, not the first bar handed over.
                #
                # A run over a named period is given several hundred
                # bars of run-up before that period so the indicators
                # arrive primed. This reported bars[0] - the first
                # run-up bar - so the result of "test the 5th of March"
                # was headed with a window starting days earlier, and
                # the trader quite reasonably read that as the replay
                # having tested a different date than the one they
                # chose. The run-up is still reported, under its own
                # name, because it is a fact about the run; it is just
                # not the window the figures are about.
                "first_bar": _bar_time(bars[min(int(warmup), len(bars) - 1)]),
                # The last bar REPLAYED. On a cancelled run this is
                # where the trader stopped it, so the reported window
                # is the window the figures are actually about.
                "last_bar": _bar_time(final),
                "warmup_bars": int(warmup),
                "warmup_from": _bar_time(bars[0]) if int(warmup) > 0 else "",
                "tested_bars": max(0, min(stopped_at + 1, len(bars)) - int(warmup)),
            },
            # Bounds refused for being on the wrong side of the entry.
            # Absent from a clean run rather than reported as zeros, so
            # the desk can show a line only when there is something to
            # say about it.
            **({"refused_bounds": dict(refused)} if refused else {}),
            # Why the run looks the way it does, from the strategy's
            # side. "0 trades" on its own cannot tell apart a strategy
            # that never fired, one whose signals the robot refused,
            # and one that fired into a full book - and those have
            # three different answers. Reported as "with my custom
            # strategy I get no signal, no trade, and even the
            # backtest shows nothing".
            "signals": {
                "seen": int(seen_entries),
                "opened": int(opened_entries),
                "bars": int(max(0, len(bars) - warmup)),
                # The strategy's own words for why it stayed out, as
                # it counted them: BaseStrategy.decline().
                "declines": [
                    {"reason": str(reason), "count": int(count)}
                    for reason, count in _strategy_declines(strategy)
                ],
            },
            # The lot rule this run actually used, for the same reason as
            # `data` above. The replay has honoured the desk's auto/fixed
            # lot setting and its open-trade cap for a while, but the
            # result said nothing about either, so a run under the right
            # rule and a run under the wrong one produced identical
            # output. "It used your settings" is an assertion until the
            # result names them. These are the values in force here, not
            # the ones that were requested, so the 0.1 fallback inside
            # _entry_volume cannot hide behind a reported 0.0.
            "volume_mode": mode,
            "manual_volume": lot,
            "max_open": cap,
            # And what a whole unit of price was worth per lot, which is
            # the factor that turns a price distance into money. It was
            # a hard-coded 1.0, so every figure in this result used to
            # be out by the broker's tick_value/tick_size - about
            # 10 000 on a five-digit pair, which is why a run reported
            # profits in fractions of a cent. Named here because a run
            # priced off the broker's spec and a run that fell back to
            # 1.0 because the spec was unreadable would otherwise look
            # the same.
            "point_value": float(point_value),
            # What one pip was taken to be. 0 means the broker did not
            # say and no pip figure was computed, which the desk shows
            # as a dash rather than a zero.
            "pip_size": float(pip_size or 0.0),
            # Which brain decided this run.
            #
            # "fresh" means the replay trained its own model in a
            # temporary directory and threw it away - see
            # _scratch_brain. That is deliberate and must stay: the
            # live model has been trained on the very period being
            # replayed, so lending it to a backtest lets the run see
            # its own future. But it also means the run did NOT
            # measure the model the desk trades on, and a result that
            # does not say so is quietly answering a different
            # question than the one asked.
            "ai_model": "fresh" if fresh_brain else "desk",
            # How this run moved its stops, for the same reason the lot
            # rule is named: a run under the trader's own ladder and a
            # run under the engine's 0.8R default used to produce
            # indistinguishable output.
            # The money rule this run sized its entries under, for the
            # same reason as the lot mode above.
            "money": dict(cash),
            "danger": dict(guard),
            "auto_entry": dict(gate),
            # Printed whatever it is, including all zeros: a run whose
            # costs are not recoverable from its own report is a
            # result nobody can check.
            "costs": dict(fees),
            # Plans that were still waiting when the run ended. Live
            # they would still be on the desk; a report that quietly
            # dropped them would be hiding entries the trader is owed
            # an explanation for.
            "waiting_entries": [
                {"side": it["side"], "price": it["price"], "since": it["since"]}
                for it in parked.values()
            ],
            "manage": {
                "risk_free": dict(manage.get("risk_free") or {}),
                **{k: v for k, v in manage.items() if k != "risk_free"},
            },
        }

    # ------------------------------------------------------------------
    # Trade management
    #
    # The live robot does not simply place a stop and a target and walk
    # away: runtime/stops.py moves the stop to break-even and trails it.
    # The replay used to ignore all of that, so every backtest measured a
    # strategy nobody actually runs - and measured it at its worst, since
    # the one rule it left out is the one that stops winners turning back
    # into losers. Both now go through the same arithmetic.
    # ------------------------------------------------------------------

    # Measured, not guessed. Over three independent samples and every
    # built-in strategy, moving the stop to break-even at 0.8R lifted the
    # win rate by 9 to 18 points and the profit factor in all of them
    # (ema_rsi 1.16 -> 1.32, price_action 0.89 -> 1.09, atr_breakout
    # 1.38 -> 1.59). Trailing on top of it was neutral at best and cost
    # one strategy a third of its edge, so it ships available and off.
    MANAGE_DEFAULTS = {
        "be_at_r": 0.8,
        "be_lock_r": 0.1,
        "trail_at_r": 0.0,
        "trail_r": 0.0,
    }

    #: The desk's risk-free card, as _maybe_trail reads it. All off
    #: here: a replay that invented a ladder nobody had armed would be
    #: the same fault in the other direction.
    RISK_FREE_DEFAULTS = {
        "enabled": False,
        "trigger_pct": 0.0,
        "lock_pct": 0.0,
        "ladder": False,
        "steps": 3,
        "halves": False,
    }

    def _manage_rules(self, params: dict[str, Any],
                      risk_free: dict[str, Any] | None = None) -> dict[str, Any]:
        """What moves a stop in this run, and in the live order.

        Live, _maybe_trail resolves three rules against one stop and the
        precedence is not negotiable:

          1. the ladder, when it is armed and the position has a target
             to measure rungs against - it protects strictly more than
             a single break-even move;
          2. the account's risk-free percentages, when they are armed;
          3. the R rules, which are the default and the only thing the
             replay used to know about.

        The replay knew only (3), with 0.8R and 0.1R hard-coded, so a
        trader who had armed the ladder at TP1 was still backtested on
        a single break-even move at 0.8R - and one who had switched
        risk-free OFF was backtested with it on. Both reports described
        a robot nobody was running.
        """
        rules: dict[str, Any] = {}
        for key, default in self.MANAGE_DEFAULTS.items():
            try:
                rules[key] = float(params.get(key, default))
            except (TypeError, ValueError):
                rules[key] = float(default)
        cfg = risk_free if isinstance(risk_free, dict) else {}
        free: dict[str, Any] = {}
        for key, default in self.RISK_FREE_DEFAULTS.items():
            value = cfg.get(key, default)
            if isinstance(default, bool):
                free[key] = bool(value)
            elif isinstance(default, int):
                try:
                    free[key] = int(value)
                except (TypeError, ValueError):
                    free[key] = int(default)
            else:
                try:
                    free[key] = float(value)
                except (TypeError, ValueError):
                    free[key] = float(default)
        rules["risk_free"] = free
        return rules

    def _manage(self, position: dict[str, Any], bar: dict[str, Any], rules: dict[str, float]) -> None:
        """Move this position's stop, using the bar that has just closed.

        Deliberately driven by the close and not by the high or the low:
        a rule that reacts to the best price inside a bar is reading the
        future, and it is the classic way a backtest flatters itself.
        """
        entry = float(position.get("entry") or 0)
        initial = float(position.get("initial_sl") or position.get("sl") or 0)
        close = float(bar.get("close") or bar.get("c") or 0)
        if entry <= 0 or initial <= 0 or close <= 0:
            return
        side = str(position.get("type") or "").lower()
        free = rules.get("risk_free") or {}
        current = float(position.get("sl") or 0)

        # The percentages, which are what the desk's own card asks for.
        # A percentage is the same number on every instrument, which is
        # the only kind of number one box can sensibly ask for: 150
        # points is a fair trigger on EURUSD and meaningless on gold.
        armed = bool(free.get("enabled"))
        lock = entry * float(free.get("lock_pct") or 0.0) / 100.0 if armed else 0.0

        # 1. The ladder first, exactly as live. It protects strictly
        #    more than a single break-even move, and the rules below
        #    would only ever pull the stop back towards the entry.
        if armed and bool(free.get("ladder")):
            rung = ladder_target(
                side,
                entry,
                float(position.get("tp") or 0),
                close,
                steps=int(free.get("steps") or 3),
                halves=bool(free.get("halves")),
                lock_points=lock,
            )
            if rung is not None:
                target, reached = rung
                # Forward only. A rung already locked is never given
                # up - the same rule the live floor enforces, and here
                # the position's own stop is that memory.
                better = (current <= 0
                          or (side == "buy" and target > current)
                          or (side == "sell" and target < current))
                if better:
                    self._note_managed(position, bar, target, f"ladder{reached:g}")
                return

        # 2. Then the risk-free percentages, when they are armed.
        if armed:
            plan = resolve_stop(
                side,
                entry,
                close,
                current,
                breakeven_points=entry * float(free.get("trigger_pct") or 0.0) / 100.0,
                breakeven_lock_points=lock,
                trailing_points=0.0,
                # The cost that has to be crossed on the way out, and
                # the difference between "cannot lose" and "loses a
                # little". Live it is the measured spread; here it is
                # the one the desk typed. Zero behaves exactly as
                # before.
                spread=float((rules.get("costs") or {}).get("spread") or 0.0),
            )
            if plan is not None:
                self._note_managed(position, bar, plan.sl, plan.reason)
            return

        # 3. And the R rules, which are the default and were the only
        #    thing this replay used to know about.
        plan = resolve_stop_r(
            position.get("type"),
            entry,
            initial,
            close,
            float(position.get("sl") or 0),
            be_at_r=rules.get("be_at_r", 0.0),
            be_lock_r=rules.get("be_lock_r", 0.0),
            trail_at_r=rules.get("trail_at_r", 0.0),
            trail_r=rules.get("trail_r", 0.0),
        )
        if plan is not None:
            self._note_managed(position, bar, plan.sl, plan.reason)

    @staticmethod
    def _note_managed(position: dict[str, Any], bar: dict[str, Any],
                      sl: float, reason: str) -> None:
        """Move the stop, and remember WHEN it moved and to where.

        The move was already being made; what was missing was any
        record of it, so a finished run could not be asked the one
        question a trader asks of a managed trade - at which bar did
        this stop become risk-free, and at which rung.

        Reported, in these words: the backtest chart should show the
        stop, the target, the entry, the risk-free move and which rung
        the profit was taken at. The first three were on the trade
        already; these two fields are the other two.
        """
        position["sl"] = sl
        position["managed"] = reason
        position["managed_at"] = bar.get("time")
        position["managed_sl"] = sl
        # Every move, not only the last one: a ladder that climbed
        # three rungs is three decisions, and the chart draws each.
        steps = position.get("managed_steps")
        if not isinstance(steps, list):
            steps = []
            position["managed_steps"] = steps
        if len(steps) < 24:
            steps.append({"at": bar.get("time"), "sl": sl, "why": reason})

    def optimize(
        self,
        factory,
        grid: dict[str, list[Any]],
        bars: list[dict[str, Any]],
        symbol: str,
        timeframe: str,
        initial_equity: float = 10_000.0,
        max_combinations: int = 80,
    ) -> dict[str, Any]:
        keys = list(grid.keys())
        combos = list(product(*[grid[k] for k in keys]))
        if len(combos) > max_combinations:
            combos = combos[:max_combinations]
        results = []
        for combo in combos:
            params = dict(zip(keys, combo))
            strategy = factory(params)
            run = self.run(strategy, bars, symbol, timeframe, initial_equity=initial_equity)
            if run.get("ok"):
                results.append({"params": params, "metrics": run["metrics"]})
        results.sort(key=lambda r: (r["metrics"]["profit_factor"], r["metrics"]["net"]), reverse=True)
        return {"ok": True, "tested": len(results), "best": results[:10], "mode": "backtest"}

    def _ctx(self, strategy, symbol, timeframe, window, tick, equity, positions, brain, state=None):
        return StrategyContext(
            symbol=symbol,
            timeframe=timeframe,
            candles=window,
            tick=tick,
            account={"equity": equity, "balance": equity, "profit": 0},
            positions=[p for p in positions if p],
            orders=[],
            ai=state or brain.last,
            params=getattr(strategy, "params", {}),
            now=str((window[-1] or {}).get("time") or utc_iso()),
        )

    def _precompute_features(self, bars: list[dict[str, Any]]):
        """The AI's feature frame for the whole series, built once.

        A replay asks the AI to read every bar in turn. The AI builds its
        feature frame from whatever list it is handed, and the replay was
        handing it bars[:i+1] -- so the frame was rebuilt from the start
        of history on every single bar, and a run cost time proportional
        to the square of its length. Profiled on 500 tested bars of real
        EURUSD M15, that was 48 of 61 seconds.

        It is safe to hoist because every feature is causal: EMAs,
        backward rolling windows and shift(1), with no centred window
        anywhere, so the value on row i is the same whether the frame was
        built from the first i bars or from all of them. infer() reads
        only the last row, so one row is all it needs.

        The rows are matched back to the bars by timestamp rather than by
        position. build_feature_frame drops its own warmup -- the opening
        bars where a rolling indicator is still NaN -- and reindexes, so
        row i of the frame is not bar i. Lining the two up by position
        would hand the AI the features of a different bar, which is the
        kind of mistake that silently improves a backtest.

        Returns None if the bars carry no usable unique timestamps, and
        the caller then falls back to the original per-bar rebuild.
        """
        try:
            frame = build_feature_frame(bars)
        except Exception:
            return None
        if frame is None or frame.empty or "time" not in frame.columns:
            return None
        times = [str(t) for t in frame["time"].tolist()]
        index: dict[str, int] = {}
        for pos, t in enumerate(times):
            if t in index:                  # duplicate stamps: cannot match safely
                return None
            index[t] = pos
        return (frame, index)

    @staticmethod
    def _feature_row(feats, i: int, bars: list[dict[str, Any]] | None = None):
        """The single feature row for bar i, or None to rebuild as before.

        None is returned for the bars whose features were dropped as
        indicator warmup. Those sit before the replay's own warmup, so in
        practice the slow path is never actually taken.
        """
        if not feats or bars is None or i < 0 or i >= len(bars):
            return None
        frame, index = feats
        pos = index.get(str((bars[i] or {}).get("time")))
        if pos is None:
            return None
        return frame.iloc[[pos]]

    def _entry_volume(
        self,
        payload: dict[str, Any],
        mode: str,
        manual: float,
        equity: float = 0.0,
    ) -> float:
        """The lot this entry would actually have been given.

        Mirrors the live robot's rule (runtime/trader.py::_robot_volume)
        exactly, or the replay is a test of a robot nobody is running:
        manual pins every entry to the trader's fixed lot; auto sizes it
        from the signal's own confidence against the equity standing
        behind it at that bar, which is why `equity` is the running
        figure rather than the starting one - a replay that drew down
        trades smaller afterwards, the same way the live desk would.

        A signal carrying no confidence keeps the volume it asked for;
        there is nothing to size it from.
        """
        if str(mode or "auto") == "manual":
            try:
                fixed = float(manual or 0)
            except (TypeError, ValueError):
                fixed = 0.0
            if fixed > 0:
                return fixed
        try:
            conf = float(payload.get("confidence") or 0)
        except (TypeError, ValueError):
            conf = 0.0
        if conf > 0:
            return auto_lot(conf, equity)
        try:
            vol = float(payload.get("volume") or 0)
        except (TypeError, ValueError):
            vol = 0.0
        # Last resort only: a strategy that names no size still has to
        # trade something, or the run reports nothing at all.
        return vol if vol > 0 else 0.1

    @staticmethod
    def _danger_rules(danger: Any) -> dict[str, Any]:
        """The danger guard's switch and the score it fires at.

        Off unless the desk says otherwise, and the threshold comes
        from danger.threshold_for - the same curve the live guard uses,
        where a higher sensitivity means a lower score is enough.
        """
        cfg = danger if isinstance(danger, dict) else {}
        sensitivity = danger_rules.clamp_sensitivity(cfg.get("sensitivity"), 50)
        return {
            "enabled": bool(cfg.get("enabled")),
            "sensitivity": int(sensitivity),
            "threshold": float(danger_rules.threshold_for(sensitivity)),
        }

    #: The band the automatic money mode moves inside, as the live
    #: engine declares it. Copied as two numbers rather than imported
    #: from Trader, which cannot be imported here - the trader imports
    #: this module.
    AUTO_RISK_MIN_PCT = 0.05
    AUTO_RISK_MAX_PCT = 10.0

    #: The desk's money card, as _cap() and _scope() read it. A zero cap
    #: means no rule, which is what a replay handed nothing should apply.
    MONEY_DEFAULTS = {
        "mode": "fixed",
        "risk_pct": 0.0,
        "max_loss_per_lot": 0.0,
        "scope": "trade",
    }

    @staticmethod
    def _money_rules(money: Any) -> dict[str, Any]:
        cfg = money if isinstance(money, dict) else {}
        out = dict(Backtester.MONEY_DEFAULTS)
        out["mode"] = "auto" if str(cfg.get("mode") or "fixed") == "auto" else "fixed"
        for key in ("risk_pct", "max_loss_per_lot"):
            try:
                out[key] = max(0.0, float(cfg.get(key, 0.0) or 0.0))
            except (TypeError, ValueError):
                out[key] = 0.0
        # Automatic mode is always per trade. A percentage of the account
        # that then multiplies by the lot size is not a percentage of the
        # account - the same reason Trader._scope() forces it.
        out["scope"] = "trade" if out["mode"] == "auto" else normalise_scope(cfg.get("scope"))
        return out

    def _money_cap(self, rules: dict[str, Any], equity: float,
                   confidence: Any, prop_pct: float = 0.0) -> float:
        """The most this one trade may lose, in money.

        Fixed mode is the number the trader typed. Automatic mode is a
        share of equity worked out from the setup itself - conviction
        moves it inside a band - which is signal_risk_pct, the same
        pure function the live engine and the desk's money card both
        run. Recomputed per entry, so an account that grows risks more
        and an account in drawdown risks less, exactly as live.
        """
        if str(rules.get("mode")) != "auto":
            return max(0.0, float(rules.get("max_loss_per_lot") or 0.0))
        if equity <= 0:
            return max(0.0, float(rules.get("max_loss_per_lot") or 0.0))
        pct = signal_risk_pct(
            confidence, None,
            min_pct=self.AUTO_RISK_MIN_PCT, max_pct=self.AUTO_RISK_MAX_PCT,
            prop_pct=prop_pct,
        )
        return max(0.0, round_money(equity * pct / 100.0))

    @staticmethod
    def _apply_money_cap(rules: dict[str, Any], cap: float, side: str, entry: float,
                         sl: float, volume: float, point_value: float,
                         floor: float = 0.0) -> tuple[float, float]:
        """Hold one entry to the cap, and return (volume, stop).

        Two readings of the same number, both live:

          "trade" - the cap is the most this ticket may lose whatever
                    size it is sent at, so the SIZE comes down;
          "lot"   - the cap is quoted per 0.01 lot and scales with the
                    size, so no size satisfies it and the STOP comes in
                    instead.

        And one shared last resort, which is what the live engine does
        when the budget will not pay for the smallest lot: the cap
        tightens the stop rather than refusing the trade. A refusal
        there is an off switch nobody asked for.
        """
        distance = abs(float(entry) - float(sl))
        if cap <= 0 or distance <= 0 or point_value <= 0 or volume <= 0:
            return volume, sl
        per_lot = distance * point_value

        if str(rules.get("scope")) == "trade":
            allowed = cap / per_lot
            if allowed >= volume - 1e-9:
                return volume, sl
            if allowed >= 0.01:
                return round(max(0.01, allowed), 2), sl
            # Even the smallest lot costs more than the cap: pull the
            # stop in until it does not.
            volume = 0.01
            per_lot = cap / volume
        else:
            # Per 0.01 lot: the cap bounds the distance, not the size.
            if per_lot * 0.01 <= cap + 1e-12:
                return volume, sl
            per_lot = cap / 0.01

        fitted = per_lot / point_value
        # A stop inside the spread is not a stop, it is an instant exit
        # wearing one, and the live sizer floors this distance for
        # exactly that reason. Honoured here even though it means the
        # ticket can cost more than the cap: the alternative is a
        # report full of trades that would have been stopped out on
        # their own entry tick.
        fitted = max(fitted, max(0.0, float(floor)))
        stop = entry - fitted if str(side) == "buy" else entry + fitted
        return volume, round(stop, 6)

    @staticmethod
    def _auto_entry_rules(auto_entry: Any) -> dict[str, Any]:
        """The auto-entry card, with the trader's own numbers.

        Off unless the desk says otherwise, and every number clamped
        to the same band Trader.set_auto clamps it to, so a value that
        could never be set on the desk cannot be replayed either.
        """
        cfg = auto_entry if isinstance(auto_entry, dict) else {}

        def band(key: str, default: float, lo: float, hi: float) -> float:
            try:
                return max(lo, min(hi, float(cfg.get(key, default))))
            except (TypeError, ValueError):
                return default

        mode = str(cfg.get("confirm") or "normal").lower()
        try:
            expiry = max(0, min(10080, int(float(cfg.get("expiry_minutes", 120)))))
        except (TypeError, ValueError):
            expiry = 120
        return {
            "enabled": bool(cfg.get("enabled")),
            "zone_depth": band("zone_depth", auto_entry_rules.DEFAULT_ZONE_DEPTH, 0.0, 1.0),
            "offset_atr": band("offset_atr", auto_entry_rules.DEFAULT_OFFSET_ATR, 0.0, 5.0),
            "max_drift": band("max_drift", auto_entry_rules.DEFAULT_MAX_DRIFT, 0.0, 5.0),
            "expiry_minutes": expiry,
            "confirm": mode if mode in {"off", "normal", "strict"} else "normal",
            # Carried on this card so plan_entry gets a bid and an ask
            # rather than one price twice. Without a spread it has no
            # scale to judge "too close to rest an order" on and falls
            # back to zero, which rests orders a tick off the market.
            "spread": max(0.0, float((cfg or {}).get("spread") or 0.0)),
        }

    def _plan_entry(
        self,
        gate: dict[str, Any],
        payload: dict[str, Any],
        side: str,
        price: float,
        window: list[dict[str, Any]],
        bar_index: int,
        form_factor: float,
    ) -> dict[str, Any] | None:
        """Rest this entry at its own level, or None to take the market.

        None rather than a refusal, exactly as live: auto entry is a
        preference about *how* to enter, not a veto on entering. When
        the price cannot be improved the honest outcome is the market
        order the strategy asked for, not a silently skipped trade.

        A replay has no bid and no ask - there are no ticks in a candle
        - so the bar's close stands for both. That is the one thing
        this model cannot do faithfully, and it is also the reason the
        spread question is still open: with a spread the two prices
        would differ and the resting level would move with them.
        """
        extra = payload.get("extra") if isinstance(payload.get("extra"), dict) else {}
        if "atr" not in extra:
            extra = {**extra, "atr": danger_rules.atr(list(window)[-32:])}
        half = max(0.0, float(gate.get("spread") or 0.0)) / 2.0
        plan = auto_entry_rules.plan_entry(
            side, price - half, price + half,
            _f(payload.get("sl")), _f(payload.get("tp")), extra,
            zone_depth=float(gate["zone_depth"]),
            offset_atr=float(gate["offset_atr"]),
            expiry_minutes=int(gate["expiry_minutes"]),
        )
        if not plan:
            return None
        return {
            "key": f"{side}|{round(float(plan['price']), 6)}",
            "side": side,
            "price": float(plan["price"]),
            "order_type": plan.get("order_type"),
            "since": int(bar_index),
            "form_factor": float(form_factor or 1.0),
            # The plan's stop and target, not the signal's: the entry
            # moved, and live the order goes on the wire carrying the
            # levels plan_entry worked out for it.
            "payload": {**payload, "sl": plan.get("sl"), "tp": plan.get("tp"),
                        "entry_plan": plan.get("order_type")},
        }

    def _release_parked(
        self,
        parked: dict[str, dict[str, Any]],
        gate: dict[str, Any],
        bar: dict[str, Any],
        window: list[dict[str, Any]],
        bar_index: int,
        refused: dict[str, int],
    ) -> list[dict[str, Any]]:
        """Ask the market again about every entry still waiting.

        Mirrors Trader.watch_parked_entries. Three endings, and the
        replay must model all three or it flatters the setting:

        * the shelf life runs out and the plan is dropped, counted as
          ``entry_expired`` - these are the trades auto entry COSTS,
          and a report that hid them would make the setting look free;
        * the candles confirm the level and it fills at its own price;
        * price ran so far past the level that this is no longer the
          planned trade, which live is the drift guard, counted as
          ``entry_drift``.

        Live counts the shelf life in minutes off the clock. Here it is
        converted to bars, because a replay's clock is its bars.
        """
        ready: list[dict[str, Any]] = []
        bars_live = self._expiry_bars(gate, window)
        for key, item in list(parked.items()):
            if bars_live > 0 and (bar_index - int(item["since"])) > bars_live:
                parked.pop(key, None)
                refused["entry_expired"] = refused.get("entry_expired", 0) + 1
                continue
            level = float(item["price"])
            verdict = auto_entry_rules.confirm_entry(
                item["side"], list(window)[-8:], level, mode=str(gate["confirm"]),
            )
            if not verdict.get("confirmed"):
                continue
            # Confirmed. Live the order is already resting, so it fills
            # at its own price; what has to be checked is whether price
            # has run so far past the level that the ORIGINAL stop
            # would now make this a different trade - less reward, a
            # nearer stop, and a quick exit straight back into the
            # re-entry loop.
            market = _f(bar.get("close"))
            ok_drift, _drift = auto_entry_rules.drift_ok(
                item["side"], level, market, _f((item["payload"] or {}).get("sl")),
                max_drift=float(gate["max_drift"]),
            )
            parked.pop(key, None)
            if not ok_drift:
                refused["entry_drift"] = refused.get("entry_drift", 0) + 1
                continue
            ready.append(item)
        return ready

    @staticmethod
    def _expiry_bars(gate: dict[str, Any], window: list[dict[str, Any]]) -> int:
        """The shelf life in bars, read off the bars themselves.

        The run's own spacing is used rather than the timeframe name,
        so a gapped or irregular series does not silently change how
        long a plan lives.
        """
        minutes = int(gate.get("expiry_minutes") or 0)
        if minutes <= 0:
            return 0
        rows = list(window)[-3:]
        step = 0.0
        for before, after in zip(rows, rows[1:]):
            gap = _f(after.get("time")) - _f(before.get("time"))
            if gap > 0:
                step = gap if step <= 0 else min(step, gap)
        if step <= 0:
            return 0
        return max(1, int(minutes * 60 / step))

    def _open_entry(
        self,
        *,
        payload: dict[str, Any],
        action: str,
        price: float,
        symbol: str,
        bar: dict[str, Any],
        when: Any,
        positions: list[dict[str, Any]],
        cap: int,
        equity: float,
        cash: dict[str, Any],
        book: Any,
        rules: Any,
        mode: Any,
        volume_mode: Any,
        manual_volume: Any,
        point_value: float,
        form_factor: float,
        refused: dict[str, int],
        spread: float = 0.0,
    ) -> int:
        """Size one approved entry and put its tickets on the book.

        Lifted out of _replay unchanged so that an entry which was
        planted earlier and has only now been confirmed opens through
        exactly the same arithmetic as one taken on the bar it fired -
        same lot mode, same size factors, same money cap, same prop
        ceiling, same ticket count. Two entry paths that size
        differently is how a replay starts disagreeing with itself.

        Appends to ``positions`` in place and returns how many tickets
        were opened, which may be zero.
        """
        opened = 0
        # Checked against the direction of the trade before the
        # position exists. A target on the wrong side of the
        # entry is hit on the next bar and books a loss called
        # "tp" - see sane_bounds.
        sl_px, tp_px, dropped = sane_bounds(
            action, price, payload.get("sl"), payload.get("tp")
        )
        for which in dropped:
            refused[which] = refused.get(which, 0) + 1
        size = self._entry_volume(payload, volume_mode, manual_volume, equity)
        # How weak the setup was, and how the strategy has been
        # doing inside this run. Live these are one calculation
        # in the dispatcher - a weak-but-valid setup goes in
        # smaller, a strategy on poor form goes in smaller, and
        # the two multiply rather than fight. The replay applied
        # only the second half of it.
        #
        # Skipped in manual lot mode for the live reason: a
        # trader who typed a size meant that size.
        if rules is not None and str(mode) != "manual":
            shrink = rules.size_factor(payload.get("confidence"), form_factor)
            if shrink and shrink != 1.0:
                size = round(max(0.01, size * float(shrink)), 2)
        elif form_factor and form_factor != 1.0:
            size = round(max(0.01, size * float(form_factor)), 2)
        # The account's money rule, after the size is known and
        # before the prop book caps it.
        #
        # Live this is two ceilings and the lower one wins: the
        # money cap says what a trade may lose, prop says what
        # the account may lose on one trade. The replay knew
        # only prop's - it sized every entry from the signal's
        # confidence alone, through auto_lot - so a trader with
        # a 10-dollar cap could be shown trades that lost
        # hundreds, and the automatic mode, where the risk is
        # worked out from the setup and scales with equity, did
        # nothing at all.
        if cash["max_loss_per_lot"] or cash["mode"] == "auto":
            cap_money = self._money_cap(
                cash, equity, payload.get("confidence"),
                # The prop profile's risk-per-trade limit can
                # only bring the automatic percentage down -
                # the same ceiling signal_risk_pct is given
                # live. The prop book applies it to the lot as
                # well, one step below; both are ceilings and
                # the lower one wins.
                book._f("max_risk_per_trade_pct") if book is not None else 0.0,
            )
            size, sl_px = self._apply_money_cap(
                cash, cap_money, str(action), price, sl_px, size, point_value,
                # Live this floor is max(spread, spec.min_stop_distance);
                # a replay has no broker spec, so the spread is the
                # whole of it.
                floor=max(0.0, float(spread or 0.0)))

        # How many tickets this one signal opens.
        #
        # Live, a confirmed signal opens between min_open_trades
        # and the open-trade ceiling, scaled by how strong it
        # was - see Trader._entries_for_signal. The replay always
        # opened exactly one, so a desk configured to take three
        # tickets on a strong setup was shown a third of its own
        # position and a third of its own drawdown, and the
        # min_open_trades setting did nothing at all.
        want = 1
        if rules is not None:
            want = rules.tickets(payload.get("confidence"), cap - len(positions))
            if want <= 0:
                return 0
        for _ticket in range(want):
            if len(positions) >= cap:
                break
            ticket_size = size
            if book is not None:
                # Capped, not refused. A firm with a two-lot
                # ceiling does not reject a three-lot order - the
                # trader sends two - and a replay that refused it
                # would report a strategy taking far fewer trades
                # than it really would. Zero room is the one case
                # that is a refusal.
                #
                # Asked per ticket, because each one it has
                # already allowed is part of the book the next
                # one is measured against - exactly as live,
                # where the loop waits for MT5 to report the
                # position before sizing the one after it.
                per_lot = abs(price - sl_px) * point_value if sl_px else 0.0
                ticket_size, _note = book.cap_volume(
                    ticket_size, symbol, positions, equity, per_lot)
                if ticket_size <= 0:
                    book.refusals["lot"] = book.refusals.get("lot", 0) + 1
                    break
                book.note_entry(when)
            positions.append(self._new_position(
                symbol, action, ticket_size, price, sl_px, tp_px, bar, payload))
            opened += 1
        return opened

    @staticmethod
    def _new_position(symbol, side, volume, price, sl_px, tp_px, bar, payload) -> dict[str, Any]:
        """One open position, in the shape the rest of the replay reads.

        Lifted out of the bar loop unchanged when a signal became able
        to open more than one ticket: the fields are identical for
        every ticket of the same signal, and writing them twice is how
        two tickets of one trade start to differ.
        """
        return {
            "symbol": symbol,
            "type": side,
            "volume": volume,
            "entry": price,
            "sl": sl_px,
            # The stop as it was placed. Break-even and trailing
            # move "sl", and R has to keep meaning what it meant
            # when the risk was taken.
            "initial_sl": sl_px,
            "tp": tp_px,
            "time": bar.get("time"),
            "reason": payload.get("reason"),
            # Carried through so a finished run can be split by it.
            # The live quality floor is the strategy's own
            # confidence whenever nothing else has an opinion -
            # a model that is still learning does not vote - so
            # this is the field that makes "what would the floor
            # have refused, and was it right to" an answerable
            # question instead of an argument.
            "confidence": float(payload.get("confidence") or 0),
        }

    def _marks(
        self,
        trades: list[dict[str, Any]],
        positions: list[dict[str, Any]],
        window: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        """Entries and exits that fall inside the bars being sent.

        Filtered to the window rather than sent whole: a long run
        accumulates hundreds of trades and only the ones on screen can
        be drawn. Open positions are included so a trade in progress is
        visible before it has a result.
        """
        if not window:
            return []
        times = {_bar_time(b) for b in window}
        out: list[dict[str, Any]] = []
        for t in trades[-60:]:
            at_in = str(t.get("time") or "")
            if at_in in times:
                out.append({"t": at_in, "kind": "in", "side": t.get("type"),
                            "price": t.get("entry"), "volume": t.get("volume")})
            at_out = str(t.get("exit_time") or "")
            if at_out in times:
                out.append({"t": at_out, "kind": "out", "side": t.get("type"),
                            "price": t.get("exit"), "profit": round(float(t.get("profit") or 0), 2),
                            "reason": t.get("exit_reason")})
        for pos in positions:
            at_in = str(pos.get("time") or "")
            if at_in in times:
                out.append({"t": at_in, "kind": "in", "side": pos.get("type"),
                            "price": pos.get("entry"), "volume": pos.get("volume"), "open": True})
        return out

    def _hit(self, position: dict[str, Any], bar: dict[str, Any]) -> dict[str, Any] | None:
        high = float(bar.get("high") or bar.get("h") or 0)
        low = float(bar.get("low") or bar.get("l") or 0)
        sl, tp = float(position.get("sl") or 0), float(position.get("tp") or 0)
        # The second line of the same defence as sane_bounds, because
        # "sl" is MOVED while a position is open (break-even, trailing)
        # and a management rule with its arithmetic the wrong way round
        # would otherwise book the same impossible exit. A stop that is
        # not on the losing side and a target that is not on the
        # winning side are not a stop and a target, and they are
        # ignored here rather than executed.
        # Equality is allowed on the stop and only on the stop: a
        # break-even rule moves it exactly to the entry, and that is a
        # real stop with zero risk, not a crossed one.
        entry = float(position.get("entry") or 0)
        if entry > 0:
            if position["type"] == "buy":
                if sl > entry:
                    sl = 0.0
                if tp <= entry:
                    tp = 0.0
            else:
                if sl and sl < entry:
                    sl = 0.0
                if tp and tp >= entry:
                    tp = 0.0
        if position["type"] == "buy":
            if sl and low <= sl:
                return {"price": sl, "reason": "sl"}
            if tp and high >= tp:
                return {"price": tp, "reason": "tp"}
        else:
            if sl and high >= sl:
                return {"price": sl, "reason": "sl"}
            if tp and low <= tp:
                return {"price": tp, "reason": "tp"}
        return None

    def _risk(self, position: dict[str, Any], point_value: float) -> float:
        """What this position had at stake when it was opened, in money.

        Reported for every exit, not only the ones that hit a stop. R was
        being recorded as zero for strategy closes and for the open trade
        at the end of the run, which quietly dropped those trades out of
        the average-R figure - the one number that says whether the thing
        makes money.
        """
        initial = float(position.get("initial_sl") or position.get("sl") or 0)
        entry = float(position.get("entry") or 0)
        if initial <= 0 or entry <= 0:
            return 0.0
        return abs(entry - initial) * float(position.get("volume") or 0) * float(point_value)

    @staticmethod
    def _pips(position: dict[str, Any], exit_price: float, pip_size: float) -> float:
        """How far the trade went, in pips, signed by whether it won.

        The result listed money and left "how far did it actually move"
        to be inferred from two prices, which on a five-decimal pair
        nobody can do at a glance. Money also mixes two different
        things - distance and lot size - so two trades of the same
        quality look nothing alike.

        Signed against the direction, so a losing short is negative.
        pip_size of 0 means the broker never said, and the field is
        then omitted rather than guessed: a pip count computed from an
        assumed tick size is a wrong number stated confidently.
        """
        try:
            size = float(pip_size)
            if size <= 0:
                return 0.0
            direction = 1.0 if position.get("type") == "buy" else -1.0
            return round((float(exit_price) - float(position["entry"])) * direction / size, 1)
        except (TypeError, ValueError, KeyError, ZeroDivisionError):
            return 0.0

    def _pnl(self, position: dict[str, Any], exit_price: float, point_value: float,
             cost: dict[str, Any] | None = None, bar: dict[str, Any] | None = None) -> float:
        direction = 1.0 if position["type"] == "buy" else -1.0
        gross = ((exit_price - float(position["entry"])) * direction
                 * float(position["volume"]) * float(point_value))
        return gross - self._charges(position, bar, cost, point_value)

    @staticmethod
    def _cost_rules(costs: Any) -> dict[str, float]:
        """What a round turn costs on this account, as the desk typed it.

        Every one defaults to ZERO, which means "do not charge". There
        is no cost data inside a candle and no honest default: a
        number invented here would be an assumption printed as a
        result. A trader who leaves the card empty gets the costless
        run they used to get, and the report says so.

        Spread is in price units, commission is per lot for the round
        turn, and the two swaps are per lot per night.
        """
        cfg = costs if isinstance(costs, dict) else {}

        def num(key: str) -> float:
            try:
                v = float(cfg.get(key, 0.0) or 0.0)
            except (TypeError, ValueError):
                return 0.0
            return v if v == v else 0.0

        return {
            "spread": max(0.0, num("spread")),
            "commission": max(0.0, num("commission")),
            # Swap is signed: most pairs pay on one side and charge on
            # the other, and forcing it positive would turn a credit
            # into a cost.
            "swap_long": num("swap_long"),
            "swap_short": num("swap_short"),
        }

    @staticmethod
    def _nights(position: dict[str, Any], bar: dict[str, Any] | None) -> int:
        """How many rollovers this position has sat through.

        Counted as date changes between the entry bar and this one,
        which is what a broker charges on. Wednesday's triple swap is
        deliberately not modelled: it depends on the broker's rollover
        hour, and a replay that guessed it would be inventing a cost
        rather than applying one.
        """
        if not bar:
            return 0
        a = parse_bar_time(_bar_time(position))
        b = parse_bar_time(_bar_time(bar))
        if a is None or b is None:
            return 0
        return max(0, (b.date() - a.date()).days)

    def _charges(self, position: dict[str, Any], bar: dict[str, Any] | None,
                 cost: dict[str, Any] | None, point_value: float) -> float:
        """What this position has cost in money, over and above the move.

        Live, these are three different kinds of thing and the robot
        treats them differently, so the replay does too:

        * the SPREAD is crossed once on the way in and once on the way
          out, so a round turn pays it once in full. The live engine
          also makes decisions with it - the stop floor, the size, the
          break-even step - and those are wired separately;
        * COMMISSION is the broker's fee per lot, charged on the round
          turn;
        * SWAP is per lot per night held.

        Charged whole from the moment the position exists, including
        in the unrealised figure the danger guard reads, because that
        figure is what the position would net if it closed now.
        """
        rules = cost if isinstance(cost, dict) else None
        if not rules:
            return 0.0
        volume = float(position.get("volume") or 0)
        if volume <= 0:
            return 0.0
        side = str(position.get("type") or "").lower()
        swap = float(rules.get("swap_long" if side == "buy" else "swap_short") or 0.0)
        return (
            float(rules.get("spread") or 0.0) * volume * float(point_value)
            + float(rules.get("commission") or 0.0) * volume
            - swap * volume * self._nights(position, bar)
        )
