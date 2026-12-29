from __future__ import annotations

import asyncio
import contextlib
import json
import os
import stat
import re
import socket
import time
from collections import defaultdict, deque
from dataclasses import replace
from pathlib import Path
from typing import Any, Awaitable, Callable

from ..config import DATA_DIR, ROOT, load
from ..util.clock import utc_iso
from ..util.log import get
from .native import AVAILABLE as NATIVE_AVAILABLE
from .native import NativeMT5
from .protocol import decode_buffer, encode, parse_ea_json
from .types import Account, Candle, ChartAgent, Deal, PendingOrder, Position, Tick, classify_account, timeframe_from_minutes, timeframe_minutes
from ..util.history import at_least_window, bars_for_days, cache_size, requested_window

log = get("mt5")

EventHandler = Callable[[str, dict[str, Any]], Awaitable[None] | None]


class _CandleBuckets(dict):
    """Per-series candle buffers, each sized for the HISTORY_DAYS window
    of ITS OWN timeframe.

    This was a defaultdict of deque(maxlen=3000), one size for every
    series. 3000 bars is six years of D1 and two days of M1, so the
    product's "at least HISTORY_DAYS of history" promise was quietly
    impossible on
    the fast timeframes no matter how many bars anything asked MT5 for:
    the buffer threw the older ones away on arrival.

    A defaultdict factory cannot see the key it is filling, so the size
    could not depend on the timeframe. __missing__ can.
    """

    def __missing__(self, key: Any) -> deque:
        timeframe = key[1] if isinstance(key, tuple) and len(key) > 1 else "M15"
        bucket: deque = deque(maxlen=cache_size(str(timeframe)))
        self[key] = bucket
        return bucket


def _new_tape() -> dict[str, Any]:
    """One isolated view of terminal state (live chart or tester chart)."""
    return {
        "ticks": {},
        "candles": _CandleBuckets(),
        "positions": [],
        "orders": [],
        "deals": [],
        "account": Account(),
        "last_tick_at": "",
    }


class MT5Bridge:
    """Single source of truth for live terminal state.

    Data only enters this object from:
      1. The official MetaTrader5 package (same machine as the terminal)
      2. AurionBridge.mq5 (TCP 18766 or HTTP POST /v1/ea/ingest)

    There is no simulator, no replay clock, and no placeholder candles.
    """

    def __init__(self) -> None:
        self.native = NativeMT5()
        self._server: asyncio.AbstractServer | None = None
        # Empty while the EA socket is fine; otherwise why it is not,
        # so the desk can say so instead of the trader wondering why
        # the lowest-latency route is quiet.
        self.ea_socket_error: str = ""
        self._ea_clients: dict[asyncio.StreamWriter, dict[str, Any]] = {}
        self._handlers: list[EventHandler] = []
        self._lock = asyncio.Lock()
        # Terminal state is kept strictly per tape: "live" is the real chart,
        # "tester" is the Strategy Tester chart. The desk, the robot and the
        # risk engine only ever read the ACTIVE tape, so an AurionBridge
        # running inside the Strategy Tester can never overwrite live prices,
        # positions or the account — and vice versa.
        self._tapes: dict[str, dict[str, Any]] = {"live": _new_tape(), "tester": _new_tape()}
        self._tape_hint = "live"
        self.agents: dict[int, ChartAgent] = {}
        self.symbols: list[str] = []
        self.last_error: str = ""
        self.connected = False
        self.source: str = ""
        self.latency_ms: float = 0.0
        self._native_task: asyncio.Task[None] | None = None
        self._started = False
        self._ea_grace_until = 0.0
        self._order_waiters: list[asyncio.Future] = []
        #: The file fallback's own queue and the task that drains it.
        self._file_inbox: asyncio.Queue | None = None
        self._file_work: asyncio.Task | None = None
        self._hist_waiters: dict[tuple[str, str], list[asyncio.Future]] = defaultdict(list)
        #: (symbol, tf) -> (when we last asked, what we asked for, what we got).
        #: What stops a series the broker cannot deepen from being asked
        #: for its full window on every single request.
        self._hist_asked: dict[tuple[str, str], tuple[float, int, int]] = {}
        # What the TERMINAL holds per series, as the expert last reported
        # it: {"requested", "available", "oldest"}. This is the only way
        # to tell a short chart caused by the broker's archive from one
        # caused by MetaTrader's own "Max bars in chart" setting, and
        # the trader cannot tell those apart by looking.
        self._hist_depth: dict[tuple[str, str], dict[str, Any]] = {}
        #: (symbol, tf) -> how many bars the expert was last asked for.
        #: Only needed so a half-arrived stream can be reported as a
        #: fraction rather than as a spinner: six months of M1 is a
        #: quarter of a million candles and the trader is entitled to
        #: know it is moving.
        self._hist_want: dict[tuple[str, str], int] = {}
        #: (symbol, tf) -> (when, newest bar time) of the last PARTIAL
        #: set of bars handed to the desk mid-download. See
        #: _maybe_partial_candles: it is what lets a chart appear after
        #: the first readable month instead of after the last bar of
        #: six months.
        self._hist_shown: dict[tuple[str, str], tuple[float, str]] = {}
        #: Series with a bar known to be out of time order. See
        #: _order_bucket: the ingest marks, one place sorts.
        self._hist_unsorted: set[tuple[str, str]] = set()
        #: Bar time -> position, per candle buffer. See _bucket_map:
        #: without it, re-streaming a window the engine already holds
        #: is quadratic, which is the second way a long download took
        #: the engine down.
        self._bucket_maps: dict[int, list[Any]] = {}
        #: What was last written to the archive, per series: how many
        #: bars, and the first and last bar time. See archive_candles.
        self._archived_mark: dict[tuple[str, str], tuple[int, str, str]] = {}
        #: First and last bar time already written, per series, so a
        #: series that grew by one bar costs one row rather than a
        #: quarter of a million. See archive_candles.
        self._archived_span: dict[tuple[str, str], tuple[str, str]] = {}
        #: The last wire-format build of each series, by (symbol, tf).
        #: See _wire_bars: a backtest asks in rounds and most rounds
        #: bring nothing new.
        self._wire_cache: dict[tuple[str, str], tuple[tuple[int, str, str], list[dict[str, Any]]]] = {}
        #: Series whose missing tail has already been chased since the
        #: expert last connected. See _tail_already_chased: the hole
        #: this fills is made by AURION being closed, so it is asked
        #: about once per connection and not by every poll.
        self._tail_chased: set[tuple[str, str]] = set()
        self._agent_owner: dict[int, asyncio.StreamWriter | None] = {}
        self._purge_gen: dict[int, int] = {}
        self._http_seen: dict[int, float] = {}
        self._http_inbox: dict[int, list[dict[str, Any]]] = defaultdict(list)
        self._http_task: asyncio.Task[None] | None = None
        self._file_task: asyncio.Task[None] | None = None
        self._file_off: dict[str, int] = {}
        self._last_ingest_at: str = ""
        self._last_hello_at: str = ""
        self._last_file_inbox: str = ""
        self._ingest_count: int = 0
        self._http_post_at: dict[int, float] = {}
        self._ingest_seen: dict[str, float] = {}
        self._last_pos_mark = 0.0
        self._agent_beat: dict[int, float] = {}
        # Which chart has already been told its expert is out of date, and
        # for which version - so the warning is said once, not every hello.
        self._ea_version_warned: dict[int, str] = {}
        # The version each chart's expert last introduced itself with, kept
        # ACROSS the life of the agent record.
        #
        # Reported: "the Aurion Bridge card says 'version unknown'". Only
        # hello carries a version, and an agent is also created the moment
        # a tick or a candle arrives for a chart we have not met - which
        # is routinely first, because the expert sends a tick in the same
        # breath as the hello and the two can be read in either order, and
        # because a purge (a chart closed, a reattach, a terminal
        # restarted) throws the record away while the expert carries on
        # streaming. A rebuilt agent then had version "" forever, and the
        # desk has no word for that except "unknown".
        #
        # So the number is remembered here, by chart and by symbol, and a
        # rebuilt agent inherits it. It is the same expert on the same
        # chart; the only thing that was lost was our note of it.
        self._ea_versions: dict[int, str] = {}
        self._ea_versions_by_symbol: dict[str, str] = {}
        #: The last version ANY chart reported. One terminal usually runs
        #: one compiled expert, so for a chart we have never had a hello
        #: from this is a far better answer than nothing - and it is only
        #: ever used when there is nothing.
        self._ea_version_seen: str = ""
        self.AGENT_LIVE_SEC = 18.0
        # The broker's contract specification, per symbol: what one tick is
        # worth, the lot step, the digits. Money rules cannot be applied
        # without it, and it changes about as often as the broker changes
        # its mind, so it is cached and refreshed rather than asked for on
        # every order. Either source may fill it — the native terminal
        # directly, or an attached EA that reports its chart's symbol.
        self._specs: dict[str, dict[str, Any]] = {}
        # When each symbol's spec was last re-read from the terminal,
        # and which re-reads are in the air - see symbol_spec().
        self._spec_checked: dict[str, float] = {}
        self._spec_pending: set[str] = set()
        self._spec_tasks: set[asyncio.Task[None]] = set()
        # Where downloaded bars are kept between runs, and where they are
        # read back from. Installed by the Trader, which owns the store;
        # the bridge must not know what a database is. Absent - a test
        # harness, a bridge built on its own - and everything below
        # degrades to exactly the old in-memory behaviour.
        self._tape_save: Callable[[str, str, list[Candle]], Any] | None = None
        self._tape_load: Callable[[str, str, int], Any] | None = None
        #: Series already read back from disk this run, so a chart that
        #: is redrawn twenty times costs one read.
        self._tape_warmed: set[tuple[str, str]] = set()

    # ---- the candle archive ----------------------------------------------

    def use_candle_archive(
        self,
        save: Callable[[str, str, list[Candle]], Any] | None,
        load: Callable[[str, str, int], Any] | None,
    ) -> None:
        """Keep downloaded bars, and read them back after a restart.

        Asked for directly: "when candles are downloaded, store them in
        AURION's own files". They partly were - bars pushed by the
        expert went into the engine's database on their way past - but
        bars read from the terminal through the MetaTrader5 package
        never did, and NOTHING ever read any of them back. The bridge
        starts every run with empty deques, so the first chart a trader
        opened after a restart downloaded six months again, from a
        broker, over the internet, for data already sitting on the
        disk.
        """
        self._tape_save = save
        self._tape_load = load

    def _archive(self, symbol: str, timeframe: str, rows: list[Candle]) -> None:
        """Write a series to disk. Live tape only, and never fatal.

        The Strategy Tester's tape is a simulation of a past the broker
        has already lived through; writing it into the same table as
        live history would silently rewrite what the robot learns from.
        """
        if not rows or not self._tape_save:
            return
        if self.active_tape() != "live":
            return
        try:
            self._tape_save(symbol, timeframe, list(rows))
        except Exception:
            # A chart must never fail to draw because a write failed.
            log.exception("could not archive %s %s", symbol, timeframe)

    async def archive_candles(self, symbol: str, timeframe: str, rows: list[Candle]) -> None:
        """:meth:`_archive`, off the event loop. Use this from a coroutine.

        Writing a series to SQLite is not a quick call. Six months of
        M1 is 259 200 bars and was measured at 2.44 seconds of
        `executemany` - and every one of those seconds was spent
        inside `async def`, so the event loop ran nothing at all: not
        the /health route the desk polls, not the tick broadcast, not
        the socket the expert is streaming down.

        That is the whole of "the engine goes connected, disconnected,
        connected", "no setting can be touched - the engine is off",
        and "dropping the expert on a chart blocks the desk and the
        prices stop". The desk calls the engine offline after fifteen
        seconds of silence; an attaching expert archives several
        series back to back, and on a slow disk the stalls reach it.

        The write still happens, still in full, still before anything
        depends on it having happened - in a worker thread, where
        taking a while costs nobody anything. See
        tests/test_history_does_not_stall_the_engine.py, which fails
        if this ever goes back on the loop.
        """
        if not rows or not self._tape_save:
            return
        # Not the same series twice.
        #
        # A backtest asks for its window in rounds, and a round that
        # brought nothing still arrived here with the whole series: up
        # to fifty rewrites of the same quarter of a million rows for
        # one download, each a couple of seconds of disk. The bars are
        # identified by how many there are and where they start and
        # end - enough to tell a series that grew from one that was
        # handed over again unchanged.
        key = (symbol, self._norm_tf(timeframe))
        mark = self._series_mark(rows)
        if self._archived_mark.get(key) == mark:
            return
        self._archived_mark[key] = mark
        # Only the part that is NEW.
        #
        # A series that grew by one closed bar was still handed over
        # whole, so the minute candle of a six-month M1 series cost a
        # quarter of a million row upserts. The rows written are the
        # ones past the newest already on disk, plus a two-bar overlap
        # so the bar that was still forming when it was last written
        # is corrected rather than trusted.
        #
        # The whole series is written whenever the FRONT of it moved -
        # which is what a deeper pull looks like - because those bars
        # are older than any tail and slicing would drop them. That is
        # the one case where the full write is the correct one, and it
        # happens once per deepening rather than once per minute.
        rows = list(rows)
        span = (str(getattr(rows[0], "time", "")), str(getattr(rows[-1], "time", "")))
        known = getattr(self, "_archived_span", None)
        if known is None:
            known = self._archived_span = {}
        was = known.get(key)
        write = rows
        if was and was[0] <= span[0]:
            tail = was[1]
            fresh = [r for r in rows if str(getattr(r, "time", "")) >= tail]
            # An overlap of two bars, and never an empty write: a
            # series whose newest bar merely changed still has to go.
            write = fresh[-max(2, len(fresh)):] if fresh else rows[-2:]
        known[key] = span
        await asyncio.to_thread(self._archive, symbol, timeframe, write)

    async def warm_candles_from_disk(
        self, symbol: str, timeframe: str, count: int
    ) -> list[Candle]:
        """:meth:`_warm_from_disk`, off the event loop.

        The read is the same hazard as the write and on a hotter
        path: it runs for every chart opened after a restart. Only
        the database read goes to the thread; deciding what to do
        with the answer, and replacing the series, stay on the loop
        so no other coroutine can see the deque half-swapped.
        """
        if not self._tape_load:
            return []
        key = (symbol, timeframe)
        if key in self._tape_warmed:
            return self._candles_for(symbol, timeframe)
        # Claimed BEFORE the await. Two charts opening at once would
        # otherwise both find the series unwarmed, both read it, and
        # both rewrite the same deque.
        self._tape_warmed.add(key)
        if self.active_tape() != "live":
            return []
        rows = await asyncio.to_thread(self._read_archive, symbol, timeframe, count)
        return self._apply_warmed(symbol, timeframe, rows)

    def _read_archive(self, symbol: str, timeframe: str, count: int) -> list[Any]:
        """The blocking half of a warm: the database read, and nothing else."""
        if not self._tape_load:
            return []
        try:
            return list(self._tape_load(symbol, timeframe, max(0, int(count or 0))) or [])
        except Exception:
            log.exception("could not read stored candles for %s %s", symbol, timeframe)
            return []

    def _warm_from_disk(self, symbol: str, timeframe: str, count: int) -> list[Candle]:
        """Fill an empty series from what this installation already has.

        Only when the live cache is genuinely short of the ask: a
        warmed series must never be allowed to overwrite bars the
        terminal just sent. Read once per series per run.

        Blocking, so it must not be called from a coroutine - use
        :meth:`warm_candles_from_disk` there.
        """
        if not self._tape_load:
            return []
        key = (symbol, timeframe)
        if key in self._tape_warmed:
            return self._candles_for(symbol, timeframe)
        self._tape_warmed.add(key)
        if self.active_tape() != "live":
            return []
        rows = self._read_archive(symbol, timeframe, count)
        return self._apply_warmed(symbol, timeframe, rows)

    def _apply_warmed(self, symbol: str, timeframe: str, rows: list[Any]) -> list[Candle]:
        """The loop-side half of a warm: decide, and swap the series in."""
        held = self._candles_for(symbol, timeframe)
        fresh = [c for c in (self._candle_from_row(symbol, timeframe, r) for r in rows) if c]
        fresh = self._one_bar_per_time(fresh)
        if not fresh:
            return held
        # Merged, not chosen between.
        #
        # This used to keep whichever series reached further back and
        # discard the other whole. On the path it matters most - the
        # first chart after a restart - the two sides are the archive,
        # which is deep and stops where AURION was closed, and
        # whatever the expert has pushed since it came back. Picking
        # one threw away either the months or the morning. See
        # _merge_series.
        out = self._install_series(symbol, timeframe, fresh)
        log.info("warmed %s %s with %d stored bars", symbol, timeframe, len(fresh))
        return out

    @staticmethod
    def _one_bar_per_time(rows: list[Candle]) -> list[Candle]:
        """One candle per bar time, in time order.

        The archive on an installation that ran before bar times were
        normalised holds the same bar under two spellings -
        "...T10:00:00" from the expert and "...T10:00:00+00:00" from
        the MetaTrader5 package - because they were two different
        primary keys. Reading them back now produces two Candles with
        the same time, which is a duplicate candle on the chart: the
        exact fault that normalising was meant to end, resurrected
        from disk. The later row wins, since that is the one written
        most recently.
        """
        by_time: dict[str, Candle] = {}
        for row in rows:
            if row.time:
                by_time[row.time] = row
        return sorted(by_time.values(), key=lambda c: (c.time, int(c.time_msc or 0)))

    @staticmethod
    def _candle_from_row(symbol: str, timeframe: str, row: Any) -> Candle | None:
        """One stored row back into a Candle.

        The table calls the timestamp `ts` and the wire calls it `time`;
        both are accepted, and a row with neither is dropped rather than
        being given a time of its own.
        """
        if not isinstance(row, dict):
            return None
        when = str(row.get("time") or row.get("ts") or "")
        if not when:
            return None
        num = lambda v: float(v or 0)  # noqa: E731 - local, and reads better inline
        return Candle(
            symbol=str(row.get("symbol") or symbol),
            timeframe=str(row.get("timeframe") or timeframe),
            time=when,
            time_msc=int(row.get("time_msc") or 0),
            open=num(row.get("open")),
            high=num(row.get("high")),
            low=num(row.get("low")),
            close=num(row.get("close")),
            volume=num(row.get("volume")),
            spread=num(row.get("spread")),
        )

    # ---- contract specification ------------------------------------------

    #: The most contract specs worth keeping. A broker's full symbol list
    #: runs to a couple of thousand; this is well clear of any real book
    #: and still a bound. See _trim_specs() for why there is one at all.
    SPECS_MAX = 4096

    def _protected_symbols(self) -> set[str]:
        """Normalised names that must never be evicted from ``_specs``.

        Anything the desk or the trader could ask to price right now:
        every chart that has been seen, every open position, every
        resting order, and every symbol carrying a tick. Dropping a spec
        for one of these makes ``symbol_spec()`` come back empty, which
        lands in ``_no_spec()`` and refuses a real trade - so the cap is
        only ever allowed to take names nothing is using.
        """
        keep: set[str] = set()
        for agent in self.agents.values():
            if agent.symbol:
                keep.add(self._norm_sym(agent.symbol))
        for row in list(self.positions) + list(self.orders):
            name = getattr(row, "symbol", "")
            if name:
                keep.add(self._norm_sym(name))
        for name in self.ticks:
            if name:
                keep.add(self._norm_sym(name))
        keep.discard("")
        return keep

    def _trim_specs(self) -> None:
        """Hold ``_specs`` to SPECS_MAX, oldest unused entry first.

        ``remember_spec`` is reachable from the EA ingest route, which
        asks for no credential and whose only replay guard suppresses
        byte-identical payloads inside 1.6 s. The symbol is used directly
        as the key, so without a bound a stranger can make this dict grow
        for as long as the process lives - and ``snapshot_full`` and the
        desk's money state republish what is in it, so the cost is paid
        again on every snapshot rather than once.

        Insertion order is the eviction order and ``remember_spec`` moves
        a name to the end each time it is seen, so what goes is whatever
        has been quiet longest. Protected names are skipped entirely; if
        everything is protected the dict is simply allowed to be large,
        because refusing to price a live symbol is worse than holding it.
        """
        if len(self._specs) <= self.SPECS_MAX:
            return
        protected = self._protected_symbols()
        for name in list(self._specs):
            if len(self._specs) <= self.SPECS_MAX:
                break
            if name in protected:
                continue
            del self._specs[name]

    def remember_spec(self, symbol: str, spec: dict[str, Any] | None) -> None:
        """Keep what a source said about a symbol, if it said anything."""
        name = self._norm_sym(symbol)
        if not name or not isinstance(spec, dict):
            return
        clean = {k: v for k, v in spec.items() if v not in (None, "")}
        if not clean:
            return
        clean["symbol"] = str(symbol)
        merged = {**self._specs.pop(name, {}), **clean}
        # Re-inserted rather than updated in place: the dict's own order is
        # what _trim_specs evicts by, so a symbol that is still being talked
        # about has to move back to the end.
        self._specs[name] = merged
        self._trim_specs()

    def known_symbols(self) -> list[str]:
        """Every symbol a contract spec has been seen for.

        The desk prices its own tickets - how many points a stop is and
        what it costs - and to do that it needs these numbers in the
        browser. Exposed as a method rather than letting callers read
        ``_specs``, because the names in there are normalised and the
        ones a caller wants back are the broker's own.
        """
        out: list[str] = []
        for value in self._specs.values():
            name = str((value or {}).get("symbol") or "").strip()
            if name and name not in out:
                out.append(name)
        return out

    #: How often one symbol's contract spec is re-read from the terminal.
    #:
    #: A spec is the lot step, the tick value, the digits. These change
    #: when a broker changes them, which is to say almost never, so
    #: re-reading one every time a price is formatted is pure cost -
    #: and on a terminal that has gone away it is worse than cost, see
    #: symbol_spec().
    _SPEC_REFRESH_SECONDS = 30.0

    def symbol_spec(self, symbol: str) -> dict[str, Any]:
        """The contract spec for a symbol, or {} when nobody can say.

        An empty dict is a real answer and callers depend on it: without
        a tick value, money cannot be computed, and inventing one would
        put a confident wrong number on somebody's risk.

        NEVER waits for the terminal.

        Reported: "when MetaTrader disconnects, or I attach and detach
        the expert, the engine keeps going off and on - it is not
        stable." This was one of the ways. This method is synchronous
        and it is called from inside request handlers, which means it
        was called ON THE EVENT LOOP; it then called into the
        MetaTrader5 package, which is a blocking IPC round trip to the
        terminal. While the terminal is healthy that is a millisecond
        and nobody notices. While the terminal is going away - closing,
        logging out, or sitting with a dead pipe - it is however long
        that call takes to give up, and for all of that time the engine
        answers NOTHING. Not /health either. So the desk's health probe
        times out, the light goes red, the call returns, the next probe
        succeeds, the light goes green: an engine that was never down
        flashing on and off in time with a terminal that was.

        So the cache answers, always and immediately, and the terminal
        is re-read in the background at most once every
        _SPEC_REFRESH_SECONDS per symbol. The first ask for an unknown
        symbol returns {} - which is already a defined answer here -
        and the one after it, a moment later, has the spec.
        """
        name = self._norm_sym(symbol)
        if not name:
            return {}
        if self.native.connected:
            self._refresh_spec_later(str(symbol), name)
        cached = self._specs.get(name)
        if cached:
            return dict(cached)
        # The EA reports its own chart's symbol; a suffix mismatch between
        # "EURUSD" and "EURUSD.m" must not lose the spec.
        for key, value in self._specs.items():
            if self._sym_match(key, name):
                return dict(value)
        return {}

    def _refresh_spec_later(self, symbol: str, name: str) -> None:
        """Re-read one symbol's spec off the event loop, rarely.

        Off the loop because the call can block for as long as a dying
        terminal takes to answer - see symbol_spec. Rarely because a
        contract spec does not change between two ticks.

        With no running loop - a synchronous caller, which is how the
        tests and the tools use this - the call is made inline. There
        is nothing to protect in that case: blocking a script is just
        the script taking longer.
        """
        now = time.time()
        due = self._spec_checked.get(name, 0.0)
        if now - due < self._SPEC_REFRESH_SECONDS:
            return
        self._spec_checked[name] = now

        def read() -> None:
            try:
                info = self.native.symbol_info(symbol)
            except Exception:  # pragma: no cover - terminal misbehaving
                log.exception("symbol_info failed for %s", symbol)
                return
            if info:
                self.remember_spec(symbol, info)

        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            read()
            return
        if name in self._spec_pending:
            return
        self._spec_pending.add(name)

        async def run() -> None:
            try:
                await asyncio.to_thread(read)
            finally:
                self._spec_pending.discard(name)

        task = loop.create_task(run(), name=f"aurion-spec-{name}")
        # Held so the task is not garbage collected mid-flight, and
        # dropped the moment it finishes.
        self._spec_tasks.add(task)
        task.add_done_callback(self._spec_tasks.discard)

    def on_event(self, handler: EventHandler) -> None:
        self._handlers.append(handler)

    async def emit(self, kind: str, payload: dict[str, Any]) -> None:
        for handler in list(self._handlers):
            try:
                result = handler(kind, payload)
                if asyncio.iscoroutine(result):
                    await result
            except Exception:
                log.exception("event handler failed")

    # ------------------------------------------------------------------
    # Tape separation (live chart vs Strategy Tester chart)
    # ------------------------------------------------------------------
    def _compute_tape(self) -> str:
        if self.native.connected:
            return "live"
        live_hit = False
        tester_hit = False
        for agent in self.agents.values():
            if agent.status == "offline" or not agent.symbol:
                continue
            if not self._fresh_beat(int(agent.chart_id)):
                continue
            if self._is_tester_agent(agent):
                tester_hit = True
            else:
                live_hit = True
        if live_hit:
            return "live"
        if tester_hit:
            return "tester"
        return ""

    def active_tape(self) -> str:
        tape = self._compute_tape()
        if tape:
            self._tape_hint = tape
            return tape
        # Nothing online right now — keep showing the last tape we had so the
        # desk does not flicker to empty values during a reconnect gap.
        return self._tape_hint or "live"

    def _tape_store(self, tape: str | None = None) -> dict[str, Any]:
        key = tape if tape in self._tapes else self.active_tape()
        return self._tapes[key]

    def _msg_tape(self, message: dict[str, Any]) -> str:
        """Attribute one EA message to the live or the tester tape."""
        if isinstance(message, dict):
            if "tester" in message:
                return "tester" if message.get("tester") else "live"
            mode = str(message.get("mode") or "").lower()
            if mode in {"tester", "backtest"}:
                return "tester"
            if mode in {"live", "real"}:
                return "live"
            cid = self._cid(message.get("chart_id"))
            agent = self.agents.get(cid) if cid else None
            if agent is not None and agent.symbol:
                return "tester" if self._is_tester_agent(agent) else "live"
        return self.active_tape()

    def active_agents(self) -> list[ChartAgent]:
        tape = self.active_tape()
        want_tester = tape == "tester"
        return [a for a in self.online_agents(include_tester=True) if self._is_tester_agent(a) == want_tester]

    async def _refresh_tape_view(self, prev: str) -> None:
        """Re-publish the full board when the active tape flips."""
        now = self.active_tape()
        if not prev or now == prev:
            return
        log.info("active tape switched %s -> %s", prev, now)
        await self.emit("ticks", {k: v.to_dict() for k, v in self.public_ticks().items()})
        await self.emit("account", self.account.to_dict())
        await self.emit("positions", [p.to_dict() for p in self.positions])
        await self.emit("orders", [o.to_dict() for o in self.orders])
        await self.emit("deals", [d.to_dict() for d in self.deals[-400:]])
        # Every series held, at once. On a desk with four charts open
        # this is the single largest thing the engine ever emits; the
        # trader now asks for a hundred, and a hundred full histories
        # built back to back is a stall long enough for the health
        # check to call the engine dead.
        #
        # Every one of them still goes - a tape flip means the series
        # the desk is holding belong to the OTHER account, and a chart
        # left showing them is the worst outcome available here, worse
        # than any delay. What changed is that the loop is given back
        # between each: the ticks, the fills and the health check keep
        # being answered while the board is republished, which is the
        # difference between a slow refresh and a frozen engine.
        #
        # Newest series first, so the chart the trader is most likely
        # to be looking at is corrected first rather than last.
        def _freshness(item: tuple[tuple[str, str], Any]) -> str:
            rows = item[1]
            return str(getattr(rows[-1], "time", "")) if rows else ""

        for (symbol, tf), rows in sorted(self.candles.items(), key=_freshness, reverse=True):
            if rows:
                wire = await self._wire_bars(rows)
                await self.emit("candles", {"symbol": symbol, "timeframe": tf, "bars": wire, "depth": self.hist_depth(symbol, tf)})
                await asyncio.sleep(0)
        await self.emit("agents", {"items": [a.to_dict() for a in self.online_agents()]})
        await self.emit("status", self.snapshot_status)

    # Active-tape views. The trader, the API and the native poller keep using
    # these names; they always resolve to whichever tape the desk is showing.
    @property
    def account(self) -> Account:
        return self._tape_store()["account"]

    @account.setter
    def account(self, value: Account) -> None:
        self._tape_store()["account"] = value

    @property
    def ticks(self) -> dict[str, Tick]:
        return self._tape_store()["ticks"]

    @ticks.setter
    def ticks(self, value: dict[str, Tick]) -> None:
        self._tape_store()["ticks"] = value

    @property
    def candles(self) -> dict[tuple[str, str], deque[Candle]]:
        return self._tape_store()["candles"]

    @candles.setter
    def candles(self, value: Any) -> None:
        self._tape_store()["candles"] = value

    @property
    def positions(self) -> list[Position]:
        return self._tape_store()["positions"]

    @positions.setter
    def positions(self, value: list[Position]) -> None:
        self._tape_store()["positions"] = value

    @property
    def orders(self) -> list[PendingOrder]:
        return self._tape_store()["orders"]

    @orders.setter
    def orders(self, value: list[PendingOrder]) -> None:
        self._tape_store()["orders"] = value

    @property
    def deals(self) -> list[Deal]:
        return self._tape_store()["deals"]

    @deals.setter
    def deals(self, value: list[Deal]) -> None:
        self._tape_store()["deals"] = value

    @property
    def last_tick_at(self) -> str:
        return str(self._tape_store()["last_tick_at"] or "")

    @last_tick_at.setter
    def last_tick_at(self, value: str) -> None:
        self._tape_store()["last_tick_at"] = str(value or "")

    @property
    def snapshot_status(self) -> dict[str, Any]:
        live = (
            self.connected
            or (self._ea_grace_until > time.time())
            or bool(self._ea_clients)
            or self._http_live()
            or self.native.connected
        )
        return {
            "connected": live,
            "source": self.source,
            "native_package": NATIVE_AVAILABLE,
            "account": self.account.to_dict(),
            "symbols": sorted(self.online_symbols()),
            "last_tick_at": self.last_tick_at,
            "latency_ms": self.latency_ms,
            "ea_charts": len(self.online_agents()),
            "live_charts": len(self.online_agents(include_tester=False)),
            "tester_charts": len([a for a in self.online_agents(include_tester=True) if self._is_tester_agent(a)]),
            "last_error": self.last_error,
            "ea_last_ingest": self._last_ingest_at,
            "ea_last_hello": self._last_hello_at,
            "ea_file_inbox": self._last_file_inbox,
            "ea_ingest_count": self._ingest_count,
            "tape": self.tape_mode(),
            "open_positions": len(self.positions),
            "pending_orders": len(self.orders),
            "link": self.link_status(),
        }

    def link_status(self) -> dict[str, Any]:
        """How this desk is joined to the broker, in the desk's words.

        Two routes exist and they are not interchangeable:

          direct  - the engine logged into the account itself with the
                    number, the server and a password. It needs the
                    MetaTrader5 Python package, so it is Windows only.
          expert  - AurionBridge running on a chart inside MetaTrader,
                    which is what most desks use.

        The desk used to be told only "mt5: live", which is true of both
        and useful for neither: a trader looking at a dead chart cannot
        tell whether the terminal is logged out or the expert was never
        attached, and a trader on an investor password cannot tell why
        a perfectly healthy connection refuses to place an order.

        can_trade is the honest answer to "will a signal become an
        order". On a direct link it is the broker's own verdict -
        trade_allowed is false for an investor password - and on the
        expert route it is whether a live chart is actually attached.
        """
        acc = self.account
        if self.native.connected:
            route = "direct"
            can_trade = bool(acc.trade_allowed)
            # An investor password logs in perfectly and then refuses
            # every order. The account reads back with trading off while
            # the terminal itself is happy, which is the one shape the
            # desk can tell apart from a terminal in read-only mode.
            reason = "" if can_trade else "read_only"
        elif self._ea_clients or self._http_live():
            route = "expert"
            can_trade = len(self.online_agents(include_tester=False)) > 0
            reason = "" if can_trade else "tester_only"
        else:
            route = "none"
            can_trade = False
            reason = "offline"
        return {
            "route": route,
            "can_trade": can_trade,
            "reason": reason,
            "login": int(acc.login or 0),
            "server": str(acc.server or ""),
            "company": str(acc.company or ""),
            "currency": str(acc.currency or ""),
            "leverage": int(acc.leverage or 0),
            "account_type": str(acc.account_type or ""),
            "account_label": str(acc.account_label or ""),
            "native_package": NATIVE_AVAILABLE,
        }

    def snapshot_full(self) -> dict[str, Any]:
        candles = {
            f"{sym}:{tf}": [c.to_dict() for c in rows]
            for (sym, tf), rows in self.candles.items()
        }
        return {
            "status": self.snapshot_status,
            "ticks": {k: v.to_dict() for k, v in self.ticks.items()},
            "candles": candles,
            "positions": [p.to_dict() for p in self.positions],
            "orders": [o.to_dict() for o in self.orders],
            "deals": [d.to_dict() for d in self.deals[-400:]],
            "agents": [a.to_dict() for a in self.agents.values()],
        }

    def candles_of(self, symbol: str, timeframe: str) -> list[Candle]:
        return list(self.candles.get((symbol, timeframe), ()))

    async def _warn_if_expert_is_old(self, agent: ChartAgent) -> None:
        """Say it the moment an old expert attaches, not only on a settings page.

        AURION updates itself; the expert inside MetaTrader cannot update
        itself, because recompiling an .mq5 is something only the person at
        the terminal can do. So the one moment where the warning certainly
        reaches them is the moment the chart connects - and it is said once
        per chart per version, because a heartbeat repeating it every second
        would be noise rather than a warning.
        """
        from . import experts

        want = experts.shipped_version()
        verdict = experts.compare(str(agent.version or ""), want)
        if verdict not in {"old", "unknown"}:
            self._ea_version_warned.pop(int(agent.chart_id), None)
            return
        seen = self._ea_version_warned.get(int(agent.chart_id))
        if seen == str(agent.version or ""):
            return
        self._ea_version_warned[int(agent.chart_id)] = str(agent.version or "")
        running = str(agent.version or "") or "?"
        await self.emit(
            "log",
            {
                "level": "warning",
                "lang_key": "logs.ea_outdated",
                "message": (
                    f"{agent.ea_name} on {agent.symbol or 'chart'} {agent.timeframe} is version {running}; "
                    f"AURION ships {want}. Recompile and re-attach it in MetaTrader 5 "
                    f"(Settings -> System -> Expert Advisors)."
                ),
            },
        )

    def _is_tester_agent(self, agent: ChartAgent | None) -> bool:
        if not agent:
            return False
        params = agent.params or {}
        return bool(params.get("tester") or str(params.get("mode") or "").lower() in {"tester", "backtest"})

    def _fresh_beat(self, chart_id: int) -> bool:
        last = float(self._agent_beat.get(int(chart_id), 0) or 0)
        return last > 0 and (time.time() - last) <= float(self.AGENT_LIVE_SEC)

    def tape_mode(self) -> str:
        return self._compute_tape() or "idle"

    def online_agents(self, include_tester: bool = True) -> list[ChartAgent]:
        out: list[ChartAgent] = []
        for agent in self.agents.values():
            if agent.status == "offline" or not agent.symbol:
                continue
            if not self._fresh_beat(int(agent.chart_id)):
                continue
            if (not include_tester) and self._is_tester_agent(agent):
                continue
            out.append(agent)
        return out

    def online_symbols(self) -> set[str]:
        # Only the ACTIVE tape feeds the desk: a tester chart on the same
        # symbol must not hijack live prices, and a live chart must not leak
        # into a backtest view.
        return {a.symbol for a in self.active_agents()}

    def is_ea_symbol(self, symbol: str) -> bool:
        want = str(symbol or "").strip()
        if not want:
            return False
        return any(self._sym_match(want, a.symbol) for a in self.active_agents())

    def public_agents(self) -> list[ChartAgent]:
        # Only charts that actually have AurionBridge attached. Leftover ticks
        # must not invent a broken market-watch card.
        return self.online_agents()

    def public_ticks(self) -> dict[str, Tick]:
        online = self.online_symbols()
        keep = set(online) | {p.symbol for p in self.positions if p.symbol and p.symbol in online}
        if not keep:
            return {}
        return {k: v for k, v in self.ticks.items() if k in keep}

    def _cid(self, raw: Any, fallback: int = 0) -> int:
        if isinstance(raw, bool):
            raw = fallback
        if raw is None or raw == "":
            raw = fallback
        if isinstance(raw, int):
            return raw
        if isinstance(raw, float):
            try:
                return int(raw)
            except (OverflowError, ValueError):
                return int(fallback or 0)
        s = str(raw).strip().strip("\"'")
        if not s:
            return int(fallback or 0)
        if s.lstrip("-").isdigit():
            try:
                return int(s)
            except ValueError:
                return int(fallback or 0)
        return int(fallback or 0)

    @staticmethod
    def _inum(raw: Any, default: int = 0) -> int:
        try:
            if raw is None or raw is False or raw == "":
                return default
            return int(raw)
        except (TypeError, ValueError):
            return default

    @staticmethod
    def _fnum(raw: Any, default: float = 0.0) -> float:
        try:
            if raw is None or raw is False or raw == "":
                return default
            return float(raw)
        except (TypeError, ValueError):
            return default

    def remember_ea_version(self, chart_id: int, symbol: str, version: str) -> None:
        """File a version a hello just reported, so a rebuilt agent keeps it."""
        version = str(version or "").strip()
        if not version:
            return
        cid = self._cid(chart_id)
        if cid > 0:
            self._ea_versions[cid] = version
        sym = str(symbol or "").strip().upper()
        if sym:
            self._ea_versions_by_symbol[sym] = version
        self._ea_version_seen = version

    def remembered_ea_version(self, chart_id: int, symbol: str = "") -> str:
        """The best answer available for "which expert is this chart running".

        In order: what THIS chart said, what this symbol's chart said, what
        any chart said. Never a guess at a number nobody reported.
        """
        cid = self._cid(chart_id)
        if cid > 0 and self._ea_versions.get(cid):
            return self._ea_versions[cid]
        sym = str(symbol or "").strip().upper()
        if sym and self._ea_versions_by_symbol.get(sym):
            return self._ea_versions_by_symbol[sym]
        return self._ea_version_seen

    async def _touch_agent(
        self,
        chart_id: int,
        symbol: str = "",
        timeframe: str = "",
        writer: asyncio.StreamWriter | None = None,
        emit: bool = True,
    ) -> ChartAgent | None:
        cid = self._cid(chart_id)
        symbol = str(symbol or "").strip()
        timeframe = self._norm_tf(timeframe) if timeframe else ""
        if cid <= 0 and symbol:
            for existing in self.agents.values():
                if existing.symbol and self._sym_match(existing.symbol, symbol):
                    cid = int(existing.chart_id)
                    break
        if cid <= 0 and symbol:
            cid = (abs(hash(symbol)) % 1_000_000_000) + 1
        if cid <= 0:
            return None
        created = cid not in self.agents
        agent = self.agents.get(cid)
        if not agent:
            agent = ChartAgent(
                chart_id=cid,
                symbol=symbol,
                timeframe=timeframe or "M15",
                ea_name="AurionBridge",
                # Not "" - see _ea_versions. A chart met through a tick
                # rather than a hello is still running an expert whose
                # version we have very probably already been told.
                version=self.remembered_ea_version(cid, symbol),
                status="online",
                last_seen=utc_iso(),
            )
            self.agents[cid] = agent
            created = True
            self._trim_agents()
        else:
            agent.status = "online"
            agent.last_seen = utc_iso()
            if symbol:
                agent.symbol = symbol
            if timeframe:
                agent.timeframe = timeframe
            if not str(agent.version or ""):
                agent.version = self.remembered_ea_version(cid, symbol)
        self._agent_beat[cid] = time.time()
        self._http_seen[cid] = time.time()
        self.connected = True
        if writer is not None:
            self._agent_owner[cid] = writer
        if emit and created:
            log.info("EA chart visible %s %s id=%s", agent.symbol, agent.timeframe, cid)
            await self.emit("agents", {"items": [a.to_dict() for a in self.online_agents()]})
            await self.emit("status", self.snapshot_status)
        return agent

    #: The most charts worth tracking at once. A trader runs a handful;
    #: a platform full of them is a few dozen. Same reasoning as
    #: SPECS_MAX, and the same untrusted source: chart_id comes straight
    #: off the message.
    AGENTS_MAX = 512

    def _trim_agents(self) -> None:
        """Hold ``self.agents`` to AGENTS_MAX, stalest chart first.

        ``chart_id`` is attacker-chosen on the ingest route, and every
        new one allocates an agent that ``snapshot_full`` then serialises
        into each snapshot the desk receives.

        A chart with a fresh heartbeat is never dropped, whatever the
        pressure: it is a real terminal and losing it would blank a live
        card. Only charts that have gone quiet are candidates, oldest
        beat first.
        """
        if len(self.agents) <= self.AGENTS_MAX:
            return
        stale = [
            cid for cid in self.agents
            if not self._fresh_beat(int(cid))
        ]
        stale.sort(key=lambda cid: float(self._agent_beat.get(int(cid), 0.0) or 0.0))
        for cid in stale:
            if len(self.agents) <= self.AGENTS_MAX:
                break
            self.agents.pop(cid, None)
            self._agent_beat.pop(cid, None)
            self._http_seen.pop(cid, None)
            self._agent_owner.pop(cid, None)

    @staticmethod
    def _merged_candle(held: Candle, fresh: Candle) -> Candle:
        """One bar, arriving again - under a bar's own arithmetic.

        Reported from the desk as "when a new candle arrives the candles
        before it come away from it, get taller and read at higher
        prices". A bar reaches the engine many times: once a second or
        so while it forms, again the moment it closes, again inside a
        history answer, and from an expert that also feeds the timeframe
        the desk is showing. Those copies do not agree with each other -
        a bar seen while it was forming has a smaller range than the
        finished one - and replacing the stored bar with whichever copy
        arrived last therefore made a finished candle change shape.

        A bar's own arithmetic does not allow that. Once it has opened,
        its open never changes; its high only rises and its low only
        falls. Only the close, the volume and the spread move freely.

        A full history answer still arrives with ``replace: true``, which
        clears the buffer first - so a broker that genuinely revises its
        series is not fought with, and only the re-sends are reconciled.
        """
        if not held:
            return fresh
        merged = replace(fresh)
        if held.open:
            merged.open = held.open
        merged.high = max(held.high or 0.0, fresh.high or 0.0) or (fresh.high or held.high)
        lows = [v for v in (held.low, fresh.low) if v]
        merged.low = min(lows) if lows else (fresh.low or held.low)
        # The body has to stay inside the wick, whichever copy supplied it.
        for price in (merged.open, merged.close):
            if not price:
                continue
            if not merged.high or price > merged.high:
                merged.high = price
            if not merged.low or price < merged.low:
                merged.low = price
        merged.volume = max(held.volume or 0.0, fresh.volume or 0.0)
        return merged

    def _forget_bucket(self, bucket: list[Candle]) -> None:
        """Drop the position index for a buffer that was rewritten.

        Any wholesale swap - a sort, a warm from disk, a series
        replaced by what the terminal just handed over - moves every
        bar without necessarily changing how many there are, and a
        length check cannot see that. The index is cheap to rebuild
        and catastrophic to trust when it is wrong, so these paths say
        so explicitly.
        """
        self._bucket_maps.pop(id(bucket), None)

    def _bucket_map(self, bucket: list[Candle]) -> dict[str, int]:
        """Where each bar time sits in this buffer.

        Built once per buffer and kept in step by the append paths.
        Every path that swaps a buffer wholesale says so through
        _forget_bucket; the length check here is the backstop for a
        future one that forgets to, because a stale index does not
        fail loudly - it appends a second bar at a time that already
        had one.

        The buffer object itself is held alongside the index so that a
        recycled id() can never match the wrong list.
        """
        cached = self._bucket_maps.get(id(bucket))
        if cached is not None and cached[0] is bucket and cached[1] == len(bucket):
            return cached[2]
        where = {str(c.time): i for i, c in enumerate(bucket)}
        self._bucket_maps[id(bucket)] = [bucket, len(bucket), where]
        return where

    def _put_candle(self, candle: Candle, tape: str = "") -> None:
        if not candle.symbol or not candle.close:
            return
        bucket = self._tape_store(tape or None)["candles"][(candle.symbol, candle.timeframe)]
        # The two cases that are almost all of the traffic, taken
        # first and in constant time.
        #
        # This used to scan the whole buffer for a bar of the same
        # time before every single append. A history download hands
        # over the series in time order - fifty thousand bars of a
        # six-month M5 window, each one newer than the last - so the
        # scan found nothing fifty thousand times and cost about a
        # billion comparisons for one download, on the event loop,
        # while ticks waited behind it. It is the measured reason a
        # health check went from 7ms to 200ms during an ingest.
        #
        # A bar is either newer than everything held (append), the
        # same bar as the newest one arriving again as it forms
        # (replace in place), or - rarely - a gap being backfilled,
        # which still pays for the scan.
        if bucket:
            newest = bucket[-1]
            if candle.time == newest.time:
                bucket[-1] = self._merged_candle(newest, candle)
                return
            if candle.time > newest.time:
                bucket.append(candle)
                cached = self._bucket_maps.get(id(bucket))
                if (cached is not None and cached[0] is bucket
                        and cached[1] == len(bucket) - 1):
                    # Keep the index in step rather than throwing it
                    # away: a download is almost entirely this branch,
                    # and rebuilding per bar would be the quadratic
                    # cost all over again. Updated in place - a bar of
                    # history must not cost a tuple.
                    cached[2][candle.time] = cached[1]
                    cached[1] = len(bucket)
                return
        # The backfill case: a bar that is neither new nor the newest.
        #
        # This used to be a linear scan of the buffer, which is fine
        # for the odd late bar and ruinous for the case that actually
        # happens on a long backtest: the expert re-streams a window
        # it has already sent, so EVERY bar takes the scan. Measured
        # at 8.7 seconds of event loop to re-stream 20 000 bars, and
        # it is quadratic, so three months of M5 is about a minute of
        # an engine that cannot answer anything. The desk calls that
        # dead after fifteen.
        #
        # A position index over the buffer makes it a dict lookup.
        where = self._bucket_map(bucket)
        at = where.get(candle.time)
        if at is not None and at < len(bucket) and bucket[at].time == candle.time:
            bucket[at] = self._merged_candle(bucket[at], candle)
            return
        where[candle.time] = len(bucket)
        bucket.append(candle)
        cached = self._bucket_maps.get(id(bucket))
        if cached is not None and cached[0] is bucket:
            cached[1] = len(bucket)
        if len(bucket) >= 2 and str(bucket[-1].time) < str(bucket[-2].time):
            # Out of order. NOTED rather than fixed here: sorting on
            # arrival is what made a long download quadratic - see
            # _order_bucket, which does it once when it matters.
            self._hist_unsorted.add((candle.symbol, candle.timeframe))

    #: Series whose buffer is known to have a bar out of time order.
    #:
    #: The expert streams history oldest bar first, so a download is
    #: already in order by construction and sorting it is pure cost.
    #: The exceptions - a gap backfilled, two charts feeding the same
    #: series, a bar re-sent late - are rare and are exactly what this
    #: set records.
    def _order_bucket(self, symbol: str, timeframe: str, bucket: list[Candle]) -> None:
        """Put a series in time order, if anything has disturbed it.

        The measurement this exists for: a six-month M5 download is
        51 840 bars in about a hundred chunks, and the ingest sorted
        the WHOLE buffer after every chunk - 987 ms of event loop for
        one series, climbing with each chunk because the buffer keeps
        growing. Several charts download at once and a three-month
        backtest asks in rounds, so that figure multiplies.

        The desk's health check gives the engine five seconds and the
        supervisor restarts it after three misses, which is the
        "engine connects, disconnects, connects, then dies" that was
        reported while a long backtest pulled its history.

        Sorting is still done - a series out of order would draw as a
        scribble - but once, when a bar actually arrived out of
        sequence, rather than a hundred times on the chance that one
        did.
        """
        key = (symbol, timeframe)
        if key not in self._hist_unsorted:
            return
        self._hist_unsorted.discard(key)
        ordered = sorted(bucket, key=lambda c: (str(c.time), int(c.time_msc or 0)))
        bucket.clear()
        bucket.extend(ordered)
        # Every position just moved, and the length did not change, so
        # the index cannot detect this for itself.
        self._forget_bucket(bucket)

    async def _mark_positions_from_tick(self, tick: Tick) -> None:
        if not self.positions or not tick.symbol:
            return
        changed = False
        for pos in self.positions:
            # Strict: this marks a position's live profit. Pricing
            # EURUSD from EURUSDT's tick is a money error, not a
            # cosmetic one.
            if not self._same_series(pos.symbol, tick.symbol):
                continue
            px = tick.bid if pos.type == "buy" else tick.ask
            if not px:
                px = tick.last or tick.bid or tick.ask
            if not px:
                continue
            old = float(pos.price_current or 0)
            if old and abs(px - old) < 1e-12:
                continue
            sign = 1.0 if pos.type == "buy" else -1.0
            open_px = float(pos.price_open or 0)
            if old and open_px and abs(old - open_px) > 1e-12:
                denom = (old - open_px) * sign
                if abs(denom) > 1e-12:
                    unit = float(pos.profit) / denom
                    pos.profit = unit * (px - open_px) * sign
            pos.price_current = px
            changed = True
        if changed:
            now = time.time()
            if now - float(getattr(self, "_last_pos_mark", 0) or 0) < 0.25:
                return
            self._last_pos_mark = now
            await self.emit("positions", [p.to_dict() for p in self.positions])

    def _dup_ingest(self, msg: dict[str, Any]) -> bool:
        kind = str(msg.get("type") or "")
        if kind in {"hello", "bye", "result"}:
            return False
        try:
            raw = json.dumps(msg, sort_keys=True, default=str)[:2400]
        except Exception:
            return False
        import hashlib

        digest = hashlib.sha1(raw.encode("utf-8", errors="ignore")).hexdigest()
        now = time.time()
        last = self._ingest_seen.get(digest, 0)
        if now - last < 1.6:
            return True
        self._ingest_seen[digest] = now
        if len(self._ingest_seen) > 500:
            cut = now - 4.0
            self._ingest_seen = {k: v for k, v in self._ingest_seen.items() if v >= cut}
        return False

    @staticmethod
    def _norm_tf(tf: str) -> str:
        t = str(tf or "M15").strip().upper()
        aliases = {"1": "M1", "5": "M5", "15": "M15", "30": "M30", "60": "H1", "240": "H4", "1440": "D1"}
        return aliases.get(t, t)

    def _candles_for(self, symbol: str, timeframe: str) -> list[Candle]:
        """The bars held for this series, and never another's.

        The fallback below used to run on _sym_match, which answers a
        deliberately generous question. That made this lookup return
        EURUSDT's rows for EURUSD, and XAUUSD's for XAU - and because
        the caller asked for one symbol and got an answer, nothing
        downstream had any reason to doubt it. The desk then stamped
        those bars with the name it had asked for and drew them. One
        candle at the real price among a thousand from somewhere
        else, which is exactly the fault that was reported.

        Two things stop that here. The fallback is strict, so only a
        broker's account-type suffix is folded away. And the rows are
        checked against their OWN symbol before they are handed over,
        so a wrongly-keyed entry cannot escape through this door
        either.
        """
        tf = self._norm_tf(timeframe)
        exact = self.candles_of(symbol, tf)
        if exact:
            return exact
        for (sym, t), rows in self.candles.items():
            if self._norm_tf(t) != tf or not rows:
                continue
            if not self._same_series(sym, symbol):
                continue
            if not self._rows_belong_to(rows, symbol):
                continue
            return list(rows)
        return []

    def _rows_belong_to(self, rows: list[Candle], symbol: str) -> bool:
        """Do these candles say they are this symbol's?

        A candle carries the symbol it was cut from, so a mis-keyed
        slab is detectable rather than merely unlikely. Checked at
        both ends of the list: a slab that drifted mid-stream is the
        case worth catching, and checking every row of 259 200 on
        every lookup would cost more than it saves.
        """
        if not rows:
            return False
        for row in (rows[0], rows[-1]):
            sym = getattr(row, "symbol", "") or ""
            if sym and not self._same_series(sym, symbol):
                return False
        return True

    #: Below this fraction of what was asked for, the cache counts as
    #: short and the expert is asked. Not an equality test: MetaTrader
    #: answers a 17 280-bar ask with however many bars the symbol has,
    #: and a weekend, a holiday or a young symbol legitimately leaves a
    #: gap. A tenth of a window missing is normal; a third is not.
    _HIST_ENOUGH = 0.67

    #: Never re-ask a series more often than this when the last answer
    #: came up short. The expert may still be streaming, and the broker
    #: may simply not have the bars - neither is improved by asking
    #: again immediately.
    _HIST_RETRY_S = 20.0

    #: How much of a CALENDAR window a 24/5 instrument can actually
    #: fill. Five trading days in seven.
    #:
    #: This number is the difference between a backtest that takes ten
    #: seconds and one that takes three minutes, and it is the second
    #: half of a trap util/history.py documents and then leaves set:
    #: the ask is deliberately generous, calendar days divided by the
    #: bar length, so a COMPLETE answer is always about 5/7 of it.
    #: Judging the cache against the raw ask therefore declared every
    #: finished series short, and "short" is what sends the engine to
    #: the expert and makes it sit out _history_timeout - up to 25
    #: seconds, three times per round, eighteen rounds - waiting for
    #: bars it already had.
    #:
    #: native.candles already carries the other half of this fix (see
    #: its "an answer that has stopped growing is a finished answer").
    #: This is the same realisation on the expert's side of the house.
    _TRADING_WEEK = 5.0 / 7.0

    @classmethod
    def _short_of(cls, rows: list[Any], count: int) -> bool:
        """Is what we hold materially less than what CAN be had?

        Not "less than what was asked for": see _TRADING_WEEK. The ask
        is calendar-sized and the market is not open on a calendar, so
        the comparison is against the bars the window can contain.
        """
        want = max(0, int(count or 0))
        if want <= 0:
            return not rows
        return len(rows) < want * cls._HIST_ENOUGH * cls._TRADING_WEEK

    @staticmethod
    def _merge_series(held: list[Any], fresh: list[Any]) -> list[Any]:
        """Every bar either side knows about, once each, in time order.

        This replaces a decision that should never have been a
        decision. A fresh answer used to either overwrite the held
        series or be thrown away whole, chosen by which one reached
        further back - so the shorter one was always LOST, including
        the bars it had that the longer one did not.

        That is the reported fault, exactly:

            "AURION closed at 1:30 and was off until 2. When I opened
             it again the candle for 2 was there, but everything from
             1:30 onwards is simply gone."

        The stored series reaches back six months and stops at 1:30;
        the terminal's answer starts this morning and contains the
        missing half hour. The deep one wins, the other is discarded,
        and the hole is permanent - nothing ever asks again, because
        the cache is long and looks complete.

        Two series of the same instrument and timeframe are not rivals
        - they are two readings of one history. The union of them is
        the history. Where both have a bar, the fresh one wins: it is
        the later reading of a bar that may still have been forming
        when the other was taken.
        """
        if not held:
            return list(fresh)
        if not fresh:
            return list(held)
        # The two shapes that are almost every real call, spliced
        # rather than rebuilt.
        #
        # Both lists are already in time order, and a fresh answer is
        # a window taken from the right-hand edge: it either extends
        # what we hold or it is a re-reading of the end of it. For
        # those the union is `held up to where fresh starts` followed
        # by `fresh`, which is two slices - no dictionary of a quarter
        # of a million rows, no sort.
        #
        # This matters because a backtest asks in rounds and most
        # rounds bring nothing new, so the general path below was
        # rebuilding and re-sorting the entire series to arrive back
        # at the series it started with. Measured at 13 ms per round
        # on three months of M5, 140 ms on six months of M1, on the
        # event loop, times eighteen rounds.
        #
        # The general path is still here and still correct; this only
        # takes the cases it can prove.
        f_first = str(getattr(fresh[0], "time", "") or "")
        f_last = str(getattr(fresh[-1], "time", "") or "")
        h_last = str(getattr(held[-1], "time", "") or "")
        if f_first and f_last and h_last and f_last >= h_last:
            # bisect_left over the time strings: the first held bar
            # that fresh is going to restate.
            lo, hi = 0, len(held)
            while lo < hi:
                mid = (lo + hi) // 2
                if str(getattr(held[mid], "time", "") or "") < f_first:
                    lo = mid + 1
                else:
                    hi = mid
            # Only when the join is clean - no held bar after the cut
            # that fresh does not cover. held is sorted, so the slice
            # from the cut is exactly the overlap, and fresh ending at
            # or after h_last is what makes it a cover.
            return held[:lo] + list(fresh)
        by_time: dict[str, Any] = {}
        for row in held:
            when = str(getattr(row, "time", "") or "")
            if when:
                by_time[when] = row
        for row in fresh:
            when = str(getattr(row, "time", "") or "")
            if when:
                by_time[when] = row
        return sorted(
            by_time.values(),
            key=lambda c: (str(getattr(c, "time", "")), int(getattr(c, "time_msc", 0) or 0)),
        )

    def _install_series(
        self, symbol: str, timeframe: str, rows: list[Any], tape: str = "live",
    ) -> list[Any]:
        """Put a whole-series answer into the buffer without losing bars.

        The buffer is bounded by its own timeframe's window, so a merge
        can only ever push the OLDEST bars out - never the ones a
        trader is looking at. See _merge_series for why this is a merge
        and not an assignment.
        """
        bucket = self._tape_store(tape or "live")["candles"][(symbol, timeframe)]
        merged = self._merge_series(list(bucket), list(rows))
        if len(merged) == len(bucket) and merged and bucket and merged[-1] is bucket[-1] \
                and merged[0] is bucket[0]:
            return list(bucket)
        bucket.clear()
        bucket.extend(merged)
        self._forget_bucket(bucket)
        return list(bucket)

    #: How far behind "now" the newest bar may be before the series is
    #: treated as having a hole at its end, in bar lengths.
    #:
    #: Two, not one: the bar currently forming has not closed yet, and
    #: a broker that is a minute late with it is not a gap. Three would
    #: already be fifteen minutes of M5 missing from a live chart.
    _TAIL_GAP_BARS = 2

    def _tail_is_stale(self, rows: list[Any], timeframe: str) -> bool:
        """Does this series stop well short of now?

        The question nothing used to ask. Every "do we need to
        download?" test counted bars - is the series long enough, does
        it reach far enough BACK - and a series can satisfy both while
        ending hours ago, which is precisely the state AURION is in
        every time it is started after being closed for a while.

        Only ever a reason to ASK. Whether the broker has those bars is
        its own business: a weekend, a holiday or a closed market
        legitimately ends a series in the past, which is why the asking
        is rate-limited and done once per series per connection rather
        than on every poll.
        """
        if not rows:
            return False
        when = str(getattr(rows[-1], "time", "") or "")
        if not when:
            return False
        try:
            from datetime import datetime, timezone

            text = when.replace("Z", "+00:00")
            last = datetime.fromisoformat(text)
            if last.tzinfo is None:
                last = last.replace(tzinfo=timezone.utc)
            behind = (datetime.now(timezone.utc) - last).total_seconds()
        except Exception:
            return False
        minutes = max(1, int(timeframe_minutes(timeframe) or 1))
        return behind > minutes * 60 * self._TAIL_GAP_BARS

    def _tail_already_chased(self, symbol: str, timeframe: str) -> bool:
        """Have we already gone after this series' missing tail?

        Once per series per expert connection. The gap is created by
        AURION being away, so it is a start-up and reconnect question,
        not something a two-second poll should keep re-opening against
        a market that is simply shut.
        """
        key = (symbol, self._norm_tf(timeframe))
        if key in self._tail_chased:
            return True
        self._tail_chased.add(key)
        return False

    @staticmethod
    def _reaches_further(held: list[Any], fresh: list[Any]) -> bool:
        """Does what we already hold go back further than a new answer?

        Both are the same series, so "further" is simply an older first
        bar; the length is the tie-breaker for the case where a partial
        answer happens to start on the same bar.
        """
        if not held:
            return False
        if not fresh:
            return True
        first_held = str(getattr(held[0], "time", "") or "")
        first_fresh = str(getattr(fresh[0], "time", "") or "")
        if first_held and first_fresh and first_held != first_fresh:
            return first_held < first_fresh
        return len(held) > len(fresh)

    async def _say_history_progress(
        self, symbol: str, timeframe: str, got: int, done: bool,
    ) -> None:
        """Tell the desk how far a history download has got.

        Reported from the chunks as they land rather than from a timer,
        because the expert is the only thing that knows: it streams a
        few hundred bars per message and a six-month M1 series is a
        quarter of a million of them. Without this the desk could only
        show a spinner, and a spinner that may have thirty seconds left
        in it is indistinguishable from one that has hung - which is
        how "the candles are not loading" gets reported.
        """
        tf = self._norm_tf(timeframe)
        want = int(self._hist_want.get((symbol, tf), 0) or 0)
        await self.emit(
            "hist_progress",
            {
                "symbol": symbol,
                "timeframe": tf,
                "have": max(0, int(got)),
                "want": max(0, want),
                "done": bool(done),
                "depth": self.hist_depth(symbol, tf),
            },
        )

    #: Don't hand the desk a half-download more often than this.
    #: Each one is the whole series, so it is not free; on the other
    #: hand a trader staring at a loading panel for two minutes is not
    #: free either.
    _PARTIAL_EVERY_S = 3.0

    #: Above this many bars, building the wire payload goes to a
    #: thread instead of running inline.
    #:
    #: Below it the handover costs more than the work: a few hundred
    #: bars is well under a millisecond. Above it the figures are the
    #: ones that took the engine down - 51 840 M5 bars measured at
    #: 22 ms of to_dict and 120 ms of JSON, 9.6 MB on the wire.
    _OFFLOAD_BARS = 2000

    @staticmethod
    def _series_mark(rows: list[Any]) -> tuple[int, str, str]:
        """Enough of a series to tell it from a different one.

        How many bars, and the first and last stamp. A series that
        grew, shrank or moved changes at least one of the three; a
        series handed over again unchanged matches all three. Already
        the identity archive_candles dedupes on - named here so the
        two cannot drift apart.
        """
        return (
            len(rows),
            str(getattr(rows[0], "time", "") or "") if rows else "",
            str(getattr(rows[-1], "time", "") or "") if rows else "",
        )

    async def _wire_bars(
        self, rows: list[Candle], key: tuple[str, str] | None = None,
    ) -> list[dict[str, Any]]:
        """`rows` as plain dicts, off the event loop when that is worth it.

        Every path that hands a whole series to the desk goes through
        here. It is pure CPU over a list that can be a quarter of a
        million long, and doing it inline is one of the measured
        reasons a health check missed its five second window while a
        three-month backtest pulled its history.

        `key` names the series, and turns this into a cache. A
        backtest pulls its window in rounds and most rounds bring
        nothing new, so the same unchanged series was being rebuilt
        into the same quarter of a million dictionaries once per
        round and thrown away. With the key, an unchanged series is
        converted once.

        The list is copied before it leaves: the buffer it comes from
        is appended to by the ingest, and iterating it from a thread
        while that happens is how a RuntimeError ends a download.

        A COPY of the cached list goes back, not the list itself.
        Callers hand this to the bus and to the archive, and a shared
        mutable list is a bug waiting for the first caller that sorts
        it in place.
        """
        mark = self._series_mark(rows) if key else None
        if key is not None:
            hit = self._wire_cache.get(key)
            if hit and hit[0] == mark:
                return list(hit[1])
        if len(rows) < self._OFFLOAD_BARS:
            out = [c.to_dict() for c in rows]
        else:
            snapshot = list(rows)
            out = await asyncio.to_thread(lambda: [c.to_dict() for c in snapshot])
        if key is not None:
            # One series per key: this is a memo, not a history.
            self._wire_cache[key] = (mark, out)
        return list(out) if key is not None else out

    def _partial_interval(self, held: int) -> float:
        """How often a half-finished download may be pushed to the desk.

        Flat three seconds was right when a partial was a few hundred
        bars. It is not right for fifty thousand: each one is 9.6 MB
        of JSON that has to be encoded once per listener, so a sixty
        second download spent about three seconds of its life inside
        the encoder, on top of everything else the ingest was doing.

        So the interval grows with the series. A chart that is nearly
        there does not need twenty updates a minute; it needs an
        engine that is still answering.
        """
        if held <= 2000:
            return self._PARTIAL_EVERY_S
        return min(20.0, self._PARTIAL_EVERY_S * (held / 2000.0))

    async def _maybe_partial_candles(self, symbol: str, timeframe: str) -> None:
        """Let the desk draw what has arrived, while the rest arrives.

        Asked for in these words: "once the candles reach at least a
        month back it is fine for the loading to go away, but let the
        download carry on - like the download status in the corner of
        the chart."

        Until now the bars travelled only on `final`, so a six-month
        download meant a blank, loading chart for as long as the
        broker took, even though a readable month had been in memory
        the whole time.

        Two guards, because a partial must never make the chart worse:

        * It must be worth drawing - a month of this timeframe, or
          everything the terminal says it holds.
        * It must not go BACKWARDS at the right-hand edge. The expert
          streams oldest bar first, so the early chunks of a re-stream
          are old history with no recent end; sending those would
          replace a current chart with a stale one. Nothing is sent
          until the newest bar is at least as new as the newest bar
          the desk was last given.
        """
        tf = self._norm_tf(timeframe)
        key = (symbol, tf)
        rows = self._candles_for(symbol, tf)
        if not rows:
            return
        month = bars_for_days(tf, 30)
        depth = self._hist_depth.get(key) or {}
        try:
            available = int(depth.get("available") or 0)
        except (TypeError, ValueError):
            available = 0
        enough = len(rows) >= month or (available > 0 and len(rows) >= available)
        if not enough:
            return
        newest = str(getattr(rows[-1], "time", "") or "")
        when, shown = self._hist_shown.get(key, (0.0, ""))
        now = time.time()
        if now - when < self._partial_interval(len(rows)):
            return
        if shown and newest < shown:
            return
        self._hist_shown[key] = (now, newest)
        wire = await self._wire_bars(rows)
        await self.emit(
            "candles",
            {
                "symbol": symbol,
                "timeframe": tf,
                "bars": wire,
                "depth": self.hist_depth(symbol, tf),
                # The desk keeps the download status up while this is
                # true, instead of treating the bars as the last word.
                "partial": True,
            },
        )

    def _history_timeout(self, count: int) -> float:
        """How long to wait for the expert, scaled to the size of the ask.

        The expert streams history in chunks on its own timer, so a
        bigger window genuinely takes longer to arrive. A flat eight
        seconds was fine for the few hundred bars this used to request
        and far too short for a six-month window; a flat sixty would
        hold up every chart that opens. Bounded at both ends, and the
        caller gets whatever has landed when the wait is over - the
        rest keeps arriving into the cache behind it.
        """
        want = max(0, int(count or 0))
        return max(8.0, min(25.0, 6.0 + want / 900.0))

    def _may_ask_history(self, symbol: str, timeframe: str, count: int) -> bool:
        """Is it worth asking the expert for this window again?

        Refuses only the case that has already been answered: the same
        series, asked for at least as much, recently, and the answer
        was short. A bigger ask than last time always goes out.
        """
        last = self._hist_asked.get((symbol, timeframe))
        if not last:
            return True
        when, asked, got = last
        if int(count or 0) > asked:
            return True
        if self._short_of([None] * got, count):
            return (time.time() - when) >= self._HIST_RETRY_S
        return True

    def _note_history_answer(self, symbol: str, timeframe: str, count: int, got: int) -> None:
        self._hist_asked[(symbol, timeframe)] = (time.time(), max(0, int(count or 0)), int(got))

    def _note_hist_depth(self, symbol: str, timeframe: str, message: dict[str, Any]) -> None:
        """Remember what the terminal said it holds for this series.

        Experts before 1.20 send none of these fields, and an absent
        answer must not overwrite a known one with zeroes - a desk that
        forgets what it was told is worse than a desk never told.
        """
        if "available" not in message and "oldest" not in message:
            return
        self._hist_depth[(symbol, self._norm_tf(timeframe))] = {
            "requested": self._inum(message.get("requested")),
            "available": self._inum(message.get("available")),
            "oldest": str(message.get("oldest") or ""),
            "at": time.time(),
        }

    def hist_depth(self, symbol: str, timeframe: str) -> dict[str, Any]:
        """What the terminal holds for this series, or {} if never said."""
        tf = self._norm_tf(timeframe)
        found = self._hist_depth.get((symbol, tf))
        if found:
            return dict(found)
        for (sym, t), info in self._hist_depth.items():
            # Strict: "how deep is this chart" answered from another
            # instrument's chart is how a short series passes for a
            # full one.
            if self._norm_tf(t) == tf and self._same_series(sym, symbol):
                return dict(info)
        return {}

    def _terminal_may_have_more(
        self, symbol: str, timeframe: str, rows: list[Any], need_day: str = "",
    ) -> bool:
        """Is there anything left for the expert to send us?

        Answered from what the TERMINAL said, not from what we wanted.
        `hist_depth` is its own report of the series: how many bars it
        has and the oldest one. Two facts, either of which settles it:

          * we hold at least as many bars as it says exist, or
          * our oldest bar is no newer than its oldest bar.

        Silence is not an answer. A terminal that has never reported
        its depth - an old expert, a series never asked about - returns
        True here, so the only thing this can do is stop a request that
        provably has nothing to collect.
        """
        depth = self.hist_depth(symbol, timeframe)
        if not depth or not depth.get("at"):
            return True
        try:
            available = int(depth.get("available") or 0)
        except (TypeError, ValueError):
            available = 0
        held = len(rows or ())
        oldest_there = str(depth.get("oldest") or "")[:10]
        oldest_here = str(getattr(rows[0], "time", "") or "")[:10] if rows else ""
        # Asked to reach a particular day, and the terminal's own
        # oldest bar is newer than it? Then nobody has those bars and
        # waiting for them is waiting for nothing.
        if need_day and oldest_there and oldest_there > need_day:
            return False
        if available > 0 and held >= available:
            return False
        if oldest_there and oldest_here and oldest_here <= oldest_there:
            return False
        return True

    def _resolve_hist(self, symbol: str, timeframe: str, final: bool = False) -> None:
        """Hand the bars we now hold to whoever is waiting for them.

        `final` marks the expert's last word on one request. Expert 1.20
        answers a request it could not fill with an empty final reply -
        it asked CopyRates for about a hundred seconds, said so in the
        Experts log, and gave up. That reply used to be dropped here,
        because "no rows" returned before the waiters were touched, and
        the desk then sat out the full timeout on a question that had
        already been answered. Worse, the waiter list was left behind,
        so the NEXT request for the same series joined the stale queue
        instead of asking again.

        A shortfall is a legitimate answer and is delivered as one: the
        empty list travels, the caller reports the depth the broker
        actually has, and the trader is told rather than left watching
        a spinner.
        """
        tf = self._norm_tf(timeframe)
        rows = self._candles_for(symbol, tf)
        if not rows and not final:
            return
        payload = [c.to_dict() for c in rows]
        for key in list(self._hist_waiters.keys()):
            # Strict: this is the delivery itself. A generous match
            # here resolves one symbol's request with another
            # symbol's bars.
            if self._norm_tf(key[1]) == tf and self._same_series(key[0], symbol):
                waiters = self._hist_waiters.pop(key, [])
                for fut in waiters:
                    if not fut.done():
                        fut.set_result(payload)

    async def _request_ea_history(self, symbol: str, timeframe: str, timeout: float = 8.0, count: int = 0) -> list[Candle]:
        """Ask the attached expert for history over the window asked for.

        `count` is passed to the expert, which sizes its CopyRates call
        from it. Experts older than 1.19 ignore the field and send their
        own fixed depth, which is why the desk reports an out-of-date
        expert rather than pretending the window is there.
        """
        tf = self._norm_tf(timeframe)
        if not self._ea_clients and not self._http_live():
            return []
        loop = asyncio.get_running_loop()
        fut: asyncio.Future = loop.create_future()
        key = (symbol, tf)
        already = bool(self._hist_waiters.get(key))
        self._hist_waiters[key].append(fut)
        minutes = {"M1": 1, "M5": 5, "M15": 15, "M30": 30, "H1": 60, "H4": 240, "D1": 1440, "W1": 10080, "MN1": 43200}.get(tf, 15)
        if not already:
            n = await self.broadcast_ea(
                {
                    "type": "request_history",
                    "symbol": symbol,
                    "timeframe": minutes,
                    "timeframe_name": tf,
                    # Already resolved by the caller - raising it again here
                    # would undo an exact request on its way to the EA.
                    "count": max(1, int(count or 0)) or at_least_window(tf),
                },
                symbol=symbol,
                any_ok=False,
                once=True,
            )
            if n <= 0:
                waiters = self._hist_waiters.get(key) or []
                if fut in waiters:
                    waiters.remove(fut)
                if not waiters:
                    self._hist_waiters.pop(key, None)
                return []
            log.info("requested EA history %s %s via %s chart(s)", symbol, tf, n)
            # The ask is remembered before the first chunk lands, so the
            # very first progress line already has a denominator.
            self._hist_want[key] = max(0, int(count or 0))
            await self._say_history_progress(
                symbol, tf, len(self._candles_for(symbol, tf)), False,
            )
        try:
            await asyncio.wait_for(asyncio.shield(fut), timeout=timeout)
        except asyncio.TimeoutError:
            log.warning("EA history timeout %s %s after %.1fs", symbol, tf, timeout)
        finally:
            waiters = self._hist_waiters.get(key) or []
            if fut in waiters:
                waiters.remove(fut)
            if not waiters:
                self._hist_waiters.pop(key, None)
        return self._candles_for(symbol, tf)

    async def start(self) -> None:
        if self._started:
            return
        self._started = True
        cfg = load()
        # Loopback by default. This socket is an unauthenticated ingest into a
        # live trading engine -- whatever reaches it becomes ticks, candles and
        # account state -- so it is not something to expose by accident. The
        # usual setup has MT5 on the same machine. Set mt5.ea_listen_host to
        # 0.0.0.0 deliberately when the terminal runs on another box, and
        # firewall the port to it.
        host = cfg["mt5"].get("ea_listen_host") or "127.0.0.1"
        port = int(cfg["mt5"]["ea_listen_port"])
        # A busy EA port is a degradation, not the end of the engine.
        #
        # This used to be a bare start_server inside application
        # startup: anything else on 18766 - a zombie AURION, somebody
        # else's software - raised OSError, uvicorn's startup failed,
        # and the whole engine died. There was no reason for that. The
        # EA has two other ways in, both already running below:
        # POST /v1/ea/ingest and the file inbox. Losing the socket
        # costs the lowest-latency route, not the product.
        self.ea_socket_error = ""
        try:
            self._server = await asyncio.start_server(self._handle_ea, host, port)
        except OSError as exc:
            self._server = None
            self.ea_socket_error = f"{host}:{port} - {exc.strerror or exc}"
            log.warning(
                "EA socket could not be opened on %s:%s (%s). The engine keeps running: "
                "the EA can still reach it over HTTP /v1/ea/ingest and the file inbox.",
                host, port, exc,
            )
            await self.emit("log", {
                "level": "warn",
                "lang_key": "logs.ea_socket_busy",
                "message": f"EA socket {host}:{port} is in use - using HTTP and the file inbox",
            })
        if self._http_task is None or self._http_task.done():
            self._http_task = asyncio.create_task(self._http_sweep_loop(), name="aurion-ea-http")
        if self._file_task is None or self._file_task.done():
            self._file_task = asyncio.create_task(self._file_sweep_loop(), name="aurion-ea-file")
        # Before anything is accepted: the expert needs its credential in
        # place, or its first post is refused and the trader sees a feed
        # that will not start.
        try:
            self.publish_ea_token()
        except Exception:
            log.exception("could not publish the EA token")
        inbox = ", ".join(str(p) for p in self._inbox_dirs()[:3])
        if self._server is not None:
            log.info("EA socket listening on %s:%s (HTTP /v1/ea/ingest + file inbox %s)", host, port, inbox)
            await self.emit("log", {"level": "info", "lang_key": "logs.connected", "message": f"EA socket {host}:{port}"})
        else:
            log.info("EA ingest over HTTP /v1/ea/ingest + file inbox %s (no TCP socket)", inbox)

    async def stop(self) -> None:
        if self._http_task:
            self._http_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._http_task
            self._http_task = None
        if self._file_task:
            self._file_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._file_task
            self._file_task = None
        if self._file_work:
            self._file_work.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._file_work
            self._file_work = None
            self._file_inbox = None
        if self._native_task:
            self._native_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._native_task
        if self._server:
            self._server.close()
            await self._server.wait_closed()
        for writer in list(self._ea_clients):
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
        # Off the loop: mt5.shutdown() talks to the terminal and can
        # take as long as a terminal that is already gone takes to
        # admit it. See symbol_spec().
        await asyncio.to_thread(self.native.shutdown)
        self.connected = False
        self.source = ""
        self._started = False

    async def connect_native(self, credentials: dict[str, Any] | None = None) -> dict[str, Any]:
        cfg = load()
        creds = credentials or {}
        path = creds.get("terminal_path") or cfg["mt5"].get("terminal_path") or ""
        login = int(creds.get("login") or cfg["mt5"].get("login") or 0)
        password = creds.get("password") if creds.get("password") is not None else cfg["mt5"].get("password") or ""
        server = creds.get("server") or cfg["mt5"].get("server") or ""
        timeout = int(cfg["mt5"].get("timeout_ms") or 10000)
        portable = bool(cfg["mt5"].get("portable"))
        # Checked here rather than left to the terminal. Without a
        # number and a server MetaTrader attaches to whichever account
        # the terminal happens to be logged into, which is how a desk
        # ends up showing a different account's equity and nobody can
        # see why.
        if login and not server:
            return {"ok": False, "error": "the broker's server name is missing - it is on the same line as the account number in the broker's email", "reason": "no_server"}
        if server and not login:
            return {"ok": False, "error": "the account number is missing", "reason": "no_login"}
        if login and not password:
            return {"ok": False, "error": "the account password is missing", "reason": "no_password"}
        ok, message = await asyncio.to_thread(
            self.native.initialize, path, login, password, server, timeout, portable
        )
        if not ok:
            self.last_error = message
            log.warning("native MT5 connect failed: %s", message)
            return {"ok": False, "error": message}
        prev_tape = self.active_tape()
        self.connected = True
        self.source = "native"
        self.last_error = ""
        await self._refresh_native()
        if self._native_task is None or self._native_task.done():
            self._native_task = asyncio.create_task(self._native_loop(), name="aurion-native-mt5")
        await self._refresh_tape_view(prev_tape)
        await self.emit("status", self.snapshot_status)
        await self.emit("log", {"level": "info", "lang_key": "logs.connected", "message": "native MT5 connected"})
        # The link goes back with the account: whether this login can
        # trade is decided at connect time, and the desk should be able
        # to say so without waiting for the next status broadcast.
        return {"ok": True, "account": self.account.to_dict(), "link": self.link_status()}

    async def disconnect_native(self) -> None:
        prev_tape = self.active_tape()
        if self._native_task:
            self._native_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._native_task
            self._native_task = None
        await asyncio.to_thread(self.native.shutdown)   # see symbol_spec()
        live_store = self._tape_store("live")
        live_store["account"] = Account()
        live_store["positions"] = []
        live_store["orders"] = []
        live_store["ticks"] = {}
        live_store["last_tick_at"] = ""
        if not self._ea_clients and not self._http_live():
            self.connected = False
            self.source = ""
        await self._refresh_tape_view(prev_tape)
        await self.emit("status", self.snapshot_status)

    async def _native_loop(self) -> None:
        while True:
            try:
                await self._refresh_native()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("native poll failed")
            await asyncio.sleep(0.4)

    async def _refresh_native(self) -> None:
        if not self.native.connected:
            return
        t0 = time.perf_counter()
        account = await asyncio.to_thread(self.native.account)
        positions = await asyncio.to_thread(self.native.positions)
        orders = await asyncio.to_thread(self.native.orders)
        self.latency_ms = (time.perf_counter() - t0) * 1000.0
        cfg = load()
        live_store = self._tape_store("live")
        wanted = list(cfg["mt5"].get("symbols") or [])
        if not wanted:
            wanted = list(self.online_symbols())
        wanted = [s for s in dict.fromkeys(wanted) if s and self.is_ea_symbol(s)]
        ticks_changed: list[Tick] = []
        for symbol in dict.fromkeys(wanted):
            if not symbol:
                continue
            tick = await asyncio.to_thread(self.native.tick, symbol)
            if tick:
                prev = live_store["ticks"].get(symbol)
                live_store["ticks"][symbol] = tick
                live_store["last_tick_at"] = tick.time
                if not prev or prev.time_msc != tick.time_msc or prev.bid != tick.bid or prev.ask != tick.ask:
                    ticks_changed.append(tick)
        live_store["account"] = account
        live_store["positions"] = positions
        live_store["orders"] = orders
        self.symbols = sorted(self.online_symbols())
        self.connected = True
        if self.source != "ea":
            self.source = "native"
        if self.active_tape() != "live":
            return
        for tick in ticks_changed:
            await self.emit("tick", tick.to_dict())
        await self.emit("account", account.to_dict())
        await self.emit("positions", [p.to_dict() for p in positions])
        await self.emit("orders", [o.to_dict() for o in orders])

    async def pull_candles(
        self, symbol: str, timeframe: str, count: int = 0, exact: bool = False,
        need_from: str = "", tries: int = 1,
    ) -> list[dict[str, Any]]:
        """Bars for this series.

        `count` used to default to 800, which is eight days of M15 and
        thirteen hours of M1. It is normally only a floor-raiser: a
        caller that wants more history still gets it, and a caller that
        asks for less - or forgets to ask - gets the HISTORY_DAYS
        window the product promises on that timeframe.

        `exact` is for the one caller that genuinely knows better: the
        desk, asking for the period it is currently drawing. A chart
        opened on one month should cost one month, not six; without
        this flag the floor turned every chart that opened into a
        full-window pull and the desk appeared to hang on start-up.
        The promise still holds for everyone who does not set it, and
        for the desk the moment the trader picks a wider range.

        `need_from` is the earliest DAY the caller must be able to see,
        "YYYY-MM-DD". A count cannot express that: a cache can be very
        long and still begin last Tuesday, which is how a backtest of
        November came to be answered out of bars that began in March.
        When what we hold does not reach that far back, the expert is
        asked again however many bars are already sitting in it.

        `tries` is how many times to go back to the expert for a series
        it has not finished building. One is right for anything on a
        timer - a poll that keeps re-asking is a poll that never stops.
        It is wrong for something a trader pressed: a timeframe no
        chart has ever been opened on does not exist in the terminal
        yet, MetaTrader starts downloading it only when it is asked
        for, and the first answer to a six-month M5 window is routinely
        empty. Giving up there is what told a trader there was "no
        history" for a symbol whose H1 chart was open in front of them.
        """
        symbol = str(symbol or "").strip()
        tf = self._norm_tf(timeframe)
        count = requested_window(tf, count) if exact else at_least_window(tf, count)
        if not symbol:
            return []
        cached = self._candles_for(symbol, tf)
        if not self.is_ea_symbol(symbol):
            return []
        # What this installation already downloaded, before anybody is
        # asked to download it again. This is the whole of "the first
        # chart after a restart takes six months to open": the bars were
        # on the disk and nothing read them.
        if self._short_of(cached, count):
            cached = await self.warm_candles_from_disk(symbol, tf, count) or cached
        rows: list[Candle] = []
        # Did anything actually change? See the emit at the end: a
        # cached answer has nothing to tell the other desks.
        changed = False
        if self.native.connected and self.is_ea_symbol(symbol):
            rows = await asyncio.to_thread(self.native.candles, symbol, tf, count)
            # The terminal's own answer does not automatically win.
            #
            # It used to overwrite the cache unconditionally, and the
            # cache is where the expert's deep history lands. A Python
            # API that answers out of a series MetaTrader has only
            # partly built - which is what happens on a timeframe no
            # chart is open on - therefore threw away months the
            # expert had already gone and fetched, and the next request
            # started from the short answer again. Whichever reaches
            # further back is the one that is kept.
            if rows:
                # Merged with what is held rather than weighed against
                # it. The terminal's answer is often shallower than the
                # cache and still the only place the newest bars exist
                # - which is every start-up after AURION has been
                # closed for a while. See _merge_series.
                merged = self._install_series(symbol, tf, rows)
                changed = len(merged) != len(cached) or bool(rows)
                rows = merged
                await self.archive_candles(symbol, tf, rows)
        if not rows:
            rows = cached
        # Ask the expert when what we hold falls SHORT OF WHAT WAS ASKED
        # FOR - not only when the series is empty.
        #
        # It used to ask only when the cache held fewer than twenty
        # bars, and that one threshold is the whole of "the past months
        # are not shown" and "a backtest of last month finds no bars",
        # because the expert pushes its own default depth
        # when it attaches (3000 bars: a month of M15, ten days of M5),
        # the engine cached that, and from then on every request - a
        # chart dragged into the past, a replay of three months, the
        # AI's training window - was answered out of a cache that was
        # comfortably over twenty bars and nowhere near the window the
        # product promises. Nothing ever went back and asked for more.
        # Deep enough, as opposed to merely long enough. See `need_from`.
        want_day = str(need_from or "").strip()[:10]

        def shallow(held: list[Any]) -> bool:
            return bool(want_day) and (
                not held or str(getattr(held[0], "time", "") or "")[:10] > want_day
            )

        # A series can be long enough, deep enough, and still stop
        # hours ago - which is the state every restart leaves behind.
        # Checked once per series per expert connection, so a shut
        # market cannot turn into a poll. See _tail_is_stale.
        chase_tail = bool(rows) and self._tail_is_stale(rows, tf) \
            and not self._tail_already_chased(symbol, tf)
        for attempt in range(max(1, int(tries or 1))):
            if not (self._short_of(rows, count) or shallow(rows) or chase_tail):
                break
            # Does the terminal actually have more than this?
            #
            # It has already told us, in so many words: hist_depth
            # carries what it said it holds and how far back that
            # reaches. When we are level with that, asking again
            # cannot produce a bar - it can only spend
            # _history_timeout, which on a deep window is 25 seconds,
            # per attempt, per round. That wait, multiplied out over
            # the rounds of a three-month pull, IS the reported
            # "loading the candles is terrifyingly slow".
            #
            # Only ever used to STOP asking, never to start: a
            # terminal that has said nothing is a terminal we must go
            # and ask.
            if not chase_tail and not self._terminal_may_have_more(symbol, tf, rows, want_day):
                break
            chase_tail = False
            if not self.is_ea_symbol(symbol):
                break
            # The cooldown stops a poll from asking the same question
            # every second. A caller that asked for more than one try
            # is not a poll - it is a trader waiting on an answer - so
            # only the first attempt is subject to it.
            if attempt == 0 and not self._may_ask_history(symbol, tf, count):
                break
            fetched = await self._request_ea_history(
                symbol, tf, timeout=self._history_timeout(count), count=count
            )
            before = (len(rows), str(getattr(rows[-1], "time", "")) if rows else "")
            if fetched:
                rows = fetched
            else:
                rows = self._candles_for(symbol, tf)
            await self.archive_candles(symbol, tf, rows)
            self._note_history_answer(symbol, tf, count, len(rows))
            # Only when the bars genuinely moved.
            #
            # This used to be an unconditional `changed = True`, which
            # was harmless while a request was only ever made for a
            # series that was short - it had something new by
            # definition. A stale tail is now also a reason to ask,
            # and the common answer to that is "there is nothing more"
            # on a market that is simply closed. Re-sending the whole
            # window to every desk over that is the broadcast storm
            # the silence rule exists to prevent.
            after = (len(rows), str(getattr(rows[-1], "time", "")) if rows else "")
            if after != before:
                changed = True
            elif attempt + 1 < max(1, int(tries or 1)):
                # An answer that has stopped growing is a finished
                # answer - the same rule native.candles applies to the
                # terminal, applied here to the expert. Without it a
                # caller that asked for three tries always paid for
                # three, including the overwhelmingly common case
                # where the first one already brought everything
                # there is. Three 25-second waits for one round.
                break
        # Built once. This used to be two separate list comprehensions
        # over the same bars - the broadcast's copy and the caller's -
        # and on a six-month M5 window that is 52 000 dictionaries
        # built twice for one request.
        out = await self._wire_bars(rows, key=(symbol, tf))
        # Broadcast only what is NEWS.
        #
        # Every call used to push the whole series to every connected
        # desk, including the common case: a cache hit, answering a
        # question the asker already has the answer to, re-sending
        # bars nobody's chart has changed. On a deep window that is
        # megabytes of JSON encoded once per listener, on the event
        # loop, for nothing. A cached read is now silent; the moment
        # the bars genuinely move, the frame goes out as before.
        if changed:
            await self.emit(
                "candles",
                {
                    "symbol": symbol,
                    "timeframe": tf,
                    "bars": out,
                    "depth": self.hist_depth(symbol, tf),
                },
            )
        return out

    async def _prime_agent(self, agent: ChartAgent) -> None:
        symbol = str(agent.symbol or "")
        tf = self._norm_tf(agent.timeframe)
        if not symbol or not self.native.connected:
            return
        if self._is_tester_agent(agent):
            return
        try:
            live_store = self._tape_store("live")
            tick = await asyncio.to_thread(self.native.tick, symbol)
            if tick:
                live_store["ticks"][symbol] = tick
                live_store["last_tick_at"] = tick.time
                await self.emit("tick", tick.to_dict())
            rows = await asyncio.to_thread(self.native.candles, symbol, tf, at_least_window(tf))
            if rows:
                # See _merge_series: priming a chart adds to what this
                # installation knows, it does not redefine it.
                rows = self._install_series(symbol, tf, rows)
                await self.archive_candles(symbol, tf, rows)
                wire = await self._wire_bars(rows)
                await self.emit("candles", {"symbol": symbol, "timeframe": tf, "bars": wire, "depth": self.hist_depth(symbol, tf)})
                self._resolve_hist(symbol, tf)
        except Exception:
            log.exception("prime agent %s %s failed", symbol, tf)

    async def pull_deals(self, date_from, date_to) -> list[dict[str, Any]]:
        if self.native.connected:
            rows = await asyncio.to_thread(self.native.deals, date_from, date_to)
            if rows:
                self._tapes["live"]["deals"] = rows
        return [d.to_dict() for d in self.deals]

    #: How many unhandled expert frames may queue up behind a slow
    #: handler before the oldest are dropped. Generous enough to hold
    #: a burst of history chunks, small enough that a wedged handler
    #: cannot grow the process.
    _EA_INBOX_MAX = 512

    #: Frames handled the instant they are read, ahead of the queue.
    #:
    #: These are the ones nothing may be allowed to sit behind. A
    #: "result" is the confirmation some other task is holding an
    #: order open for - queueing it behind the very tick whose handler
    #: is waiting for it reproduces the deadlock the queue exists to
    #: break. A "pong" is a latency sample and is meaningless once it
    #: has waited in a line. Neither can start a trade, so neither can
    #: block anything in turn.
    _EA_NOW = frozenset({"result", "pong"})

    async def _accept_ea(self, writer: asyncio.StreamWriter | None,
                         message: dict[str, Any], inbox: "asyncio.Queue",
                         peer: Any) -> None:
        """Take one frame off the wire without ever waiting on the robot."""
        kind = str(message.get("type") or "")
        if kind in self._EA_NOW:
            try:
                await self._on_ea_message(writer, message)
            except Exception:
                log.exception("EA message %s failed from %s", kind, peer)
            return
        try:
            inbox.put_nowait(message)
            return
        except asyncio.QueueFull:
            pass
        # The handler is not keeping up. The OLDEST frame is dropped,
        # not the newest: everything on this socket is a snapshot of
        # something - the price, the account, the open positions - and
        # a stale one is worth less than the one that has just
        # arrived. Dropping the new frame would leave the robot acting
        # on the oldest price in the backlog, which is the opposite of
        # what a late robot needs.
        with contextlib.suppress(asyncio.QueueEmpty):
            inbox.get_nowait()
            inbox.task_done()
        with contextlib.suppress(asyncio.QueueFull):
            inbox.put_nowait(message)

    async def _work_ea(self, writer: asyncio.StreamWriter | None,
                       inbox: "asyncio.Queue", peer: Any) -> None:
        """Handle expert frames in order, beside the loop that reads them.

        One task, so the frames of a connection are still processed
        one after another and in the order they arrived - a tick that
        overtook the position update before it would have the robot
        sizing against a book that no longer exists. What has changed
        is only that the socket keeps being drained while this runs.
        """
        while True:
            message = await inbox.get()
            try:
                await self._on_ea_message(writer, message)
            except Exception:
                log.exception("EA message %s failed from %s", message.get("type"), peer)
            finally:
                inbox.task_done()

    async def _handle_ea(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        peer = writer.get_extra_info("peername")
        sock = writer.get_extra_info("socket")
        if sock is not None:
            with contextlib.suppress(OSError):
                sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            with contextlib.suppress(OSError):
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        self._ea_clients[writer] = {"peer": peer, "charts": []}
        buffer = bytearray()
        log.info("EA connected from %s", peer)
        # Reading and acting are two jobs, and doing them in one task
        # is why every order was late.
        #
        # Reported: "orders go late, the entry point is planted late,
        # even closing a position is late." All three are the same
        # fault, and it is a deadlock, not a slow machine.
        #
        # This loop used to await _on_ea_message inline. A tick is an
        # EA message, and handling a tick runs the robot: the stop
        # cap, the trailing stop, the take-profit rule, the danger
        # guard and the strategy's own entries all call
        # bridge.send_order from inside that handler. send_order waits
        # on a future for the expert's confirmation - and that
        # confirmation is a "result" frame arriving on THIS socket,
        # which only this loop reads. So the loop was suspended
        # waiting for a message it was itself responsible for
        # reading. Nothing could resolve it, and every single order
        # sent from the tick path took the full 12-second timeout
        # before the engine learned what had happened.
        #
        # Worse than the order itself: while that handler was parked,
        # nothing else on the socket was read either. No ticks, no
        # position updates, no account. The robot went blind for
        # twelve seconds at a time, which is why closing felt late
        # too - the close was decided on stale prices, or not decided
        # at all until the backlog cleared.
        #
        # So the socket is now drained by this loop and the work is
        # done by a second task beside it. See _accept_ea for the
        # frames that must still be handled here, on the spot.
        inbox: asyncio.Queue = asyncio.Queue(maxsize=self._EA_INBOX_MAX)
        work = asyncio.create_task(
            self._work_ea(writer, inbox, peer), name="aurion-ea-work")
        # A new expert is a new chance to collect whatever happened
        # while nobody was listening - the bars between the moment
        # AURION was closed and the moment it came back. See
        # _tail_already_chased.
        self._tail_chased.clear()
        try:
            # Do not write first. Some MT5 builds return 5273 on SocketSend
            # if the peer already pushed data before the EA read.
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                buffer.extend(chunk)
                messages, buffer = decode_buffer(buffer)
                for message in messages:
                    await self._accept_ea(writer, message, inbox, peer)
        except asyncio.CancelledError:
            raise
        except (ConnectionResetError, BrokenPipeError, asyncio.IncompleteReadError) as exc:
            log.warning("EA socket closed from %s: %s", peer, exc)
        except Exception:
            log.exception("EA socket error from %s", peer)
        finally:
            work.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await work
            meta = self._ea_clients.pop(writer, {})
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
            for chart_id in meta.get("charts", []):
                cid = int(chart_id)
                if self._agent_owner.get(cid) is not writer:
                    continue
                await self._mark_agent_offline(cid)
            if not self._ea_clients and not self._http_live() and not self.native.connected:
                self._ea_grace_until = time.time() + 2.0
                asyncio.create_task(self._drop_after_grace())
            await self.emit("status", self.snapshot_status)
            log.info("EA disconnected %s", peer)

    async def _drop_after_grace(self) -> None:
        await asyncio.sleep(2.2)
        if self._ea_clients or self._http_live() or self.native.connected:
            self._ea_grace_until = 0.0
            return
        if time.time() < self._ea_grace_until:
            return
        self.connected = False
        if not self.source.startswith("native"):
            self.source = ""
        await self.emit("status", self.snapshot_status)

    async def _on_ea_message(self, writer: asyncio.StreamWriter | None, message: dict[str, Any]) -> None:
        kind = str(message.get("type") or "")
        if kind == "hello":
            minutes = self._inum(message.get("timeframe") if message.get("timeframe") is not None else message.get("tf"), 15)
            tf = message.get("timeframe_name") or timeframe_from_minutes(minutes)
            params = dict(message.get("params") or {}) if isinstance(message.get("params"), dict) else {}
            transport = str(message.get("transport") or ("http" if writer is None else "tcp"))
            params["transport"] = transport
            tester = bool(message.get("tester") or str(message.get("mode") or "").lower() in {"tester", "backtest"})
            params["tester"] = tester
            params["mode"] = "tester" if tester else "live"
            symbol = str(message.get("symbol") or "")
            prev_tape = self.active_tape()
            agent = await self._touch_agent(self._cid(message.get("chart_id")), symbol, str(tf), writer=writer, emit=False)
            if not agent:
                return
            chart_id = self._cid(agent.chart_id)
            if isinstance(message.get("spec"), dict):
                self.remember_spec(symbol, message.get("spec"))
            agent.ea_name = str(message.get("ea_name") or "AurionBridge")
            agent.version = str(message.get("version") or "1.0.0")
            # Kept past the life of this agent record: a reattach, a chart
            # close, a terminal restart all throw the record away, and the
            # expert does not re-introduce itself to a desk that is already
            # receiving its ticks. See _ea_versions.
            self.remember_ea_version(chart_id, agent.symbol, agent.version)
            agent.params = {**agent.params, **params}
            agent.status = "online"
            self._agent_owner[chart_id] = writer
            self._purge_gen[chart_id] = self._purge_gen.get(chart_id, 0) + 1
            if writer is not None:
                self._http_seen.pop(chart_id, None)
                meta = self._ea_clients.setdefault(
                    writer, {"peer": writer.get_extra_info("peername"), "charts": [], "symbols": []}
                )
                charts = meta.setdefault("charts", [])
                if chart_id not in charts:
                    charts.append(chart_id)
                if agent.symbol and agent.symbol not in meta.setdefault("symbols", []):
                    meta["symbols"].append(agent.symbol)
            else:
                self._http_seen[chart_id] = time.time()
            self.connected = True
            self._ea_grace_until = 0.0
            self._last_hello_at = utc_iso()
            self.source = "ea" if not self.native.connected else "native+ea"
            await self.emit("agents", {"items": [a.to_dict() for a in self.online_agents()]})
            await self.emit("status", self.snapshot_status)
            via = transport or ("HTTP" if writer is None else "TCP")
            tape_label = "tester" if tester else "live"
            log.info("EA hello %s %s chart=%s via %s v=%s tape=%s", agent.symbol, agent.timeframe, chart_id, via, agent.version, tape_label)
            await self.emit(
                "log",
                {
                    "level": "info",
                    "lang_key": "logs.connected",
                    "message": f"EA {agent.symbol} {agent.timeframe} chart {chart_id} via {via} ({tape_label} tape)",
                },
            )
            await self._warn_if_expert_is_old(agent)
            await self._refresh_tape_view(prev_tape)
            if agent.symbol:
                asyncio.create_task(self._prime_agent(agent), name=f"aurion-prime-{chart_id}")
            return
        if kind == "spec":
            # The EA's answer to "what is this contract worth". Sent on
            # attach and refreshed on a slow timer, because a stop in
            # money cannot be computed from price alone.
            self.remember_spec(str(message.get("symbol") or ""), message.get("spec") or message)
            return
        if kind == "bye":
            chart_id = self._cid(message.get("chart_id"))
            reason = str(message.get("reason") or "remove")
            if reason in {"remove", "chartclose"}:
                await self._purge_chart(chart_id, force=True)
            else:
                await self._mark_agent_offline(chart_id)
            return
        if kind == "tick":
            tick = Tick(
                symbol=str(message.get("symbol") or ""),
                time=str(message.get("time") or utc_iso()),
                bid=self._fnum(message.get("bid")),
                ask=self._fnum(message.get("ask")),
                last=self._fnum(message.get("last")),
                volume=self._fnum(message.get("volume")),
                time_msc=self._inum(message.get("time_msc")),
            )
            if tick.symbol and (tick.bid or tick.ask):
                tape = self._msg_tape(message)
                agent = await self._touch_agent(self._cid(message.get("chart_id")), tick.symbol, str(message.get("timeframe_name") or ""))
                if agent and (message.get("tester") or str(message.get("mode") or "").lower() in {"tester", "backtest"}):
                    agent.params = {**(agent.params or {}), "tester": True, "mode": "tester"}
                    tape = "tester"
                store = self._tape_store(tape)
                store["ticks"][tick.symbol] = tick
                store["last_tick_at"] = tick.time
                self.connected = True
                # Only the active tape reaches the desk and the robot. The other
                # chart keeps updating its own store so switching is instant.
                if tape == self.active_tape():
                    await self.emit("tick", tick.to_dict())
                    await self._mark_positions_from_tick(tick)
            return
        if kind == "candle":
            minutes = self._inum(message.get("timeframe") if message.get("timeframe") is not None else message.get("tf"), 15)
            tf = str(message.get("timeframe_name") or timeframe_from_minutes(minutes))
            candle = Candle(
                symbol=str(message.get("symbol") or ""),
                timeframe=tf,
                time=str(message.get("time") or utc_iso()),
                time_msc=self._inum(message.get("time_msc")),
                open=self._fnum(message.get("open") if message.get("open") is not None else message.get("o")),
                high=self._fnum(message.get("high") if message.get("high") is not None else message.get("h")),
                low=self._fnum(message.get("low") if message.get("low") is not None else message.get("l")),
                close=self._fnum(message.get("close") if message.get("close") is not None else message.get("c")),
                volume=self._fnum(message.get("volume") if message.get("volume") is not None else message.get("v")),
                spread=self._fnum(message.get("spread")),
            )
            if candle.symbol and candle.close:
                tape = self._msg_tape(message)
                # The chart's own timeframe, not the candle's. Since EA
                # 1.22 a chart also feeds the timeframe the desk is
                # looking at, so taking the candle's would rewrite the
                # agent's timeframe to whatever the trader last viewed
                # and the chart list would flicker between the two.
                agent = await self._touch_agent(
                    self._cid(message.get("chart_id")),
                    candle.symbol,
                    str(message.get("chart_timeframe") or candle.timeframe),
                )
                if agent and (message.get("tester") or str(message.get("mode") or "").lower() in {"tester", "backtest"}):
                    agent.params = {**(agent.params or {}), "tester": True, "mode": "tester"}
                    tape = "tester"
                self._put_candle(candle, tape)
                if tape != self.active_tape():
                    return
                payload = candle.to_dict()
                if "closed" in message:
                    payload["closed"] = bool(message.get("closed"))
                await self.emit("candle", payload)
            return
        if kind == "candles":
            symbol = str(message.get("symbol") or "")
            minutes = self._inum(message.get("timeframe"), 15)
            tf = str(message.get("timeframe_name") or timeframe_from_minutes(minutes))
            tape = self._msg_tape(message)
            if symbol:
                # As above: history is asked for on the timeframe the
                # desk shows, which is not the chart's own.
                await self._touch_agent(
                    self._cid(message.get("chart_id")),
                    symbol,
                    str(message.get("chart_timeframe") or tf),
                )
            bucket = self._tape_store(tape)["candles"][(symbol, tf)]
            replace = True if "replace" not in message else bool(message.get("replace"))
            final = True if "final" not in message else bool(message.get("final"))
            if replace:
                if tape != "live":
                    # A tester rerun is a different simulated past and
                    # must not be laid over the previous one.
                    bucket.clear()
                else:
                    # The live tape is replaced FROM THE ANSWER'S OWN
                    # START, not from the beginning of time.
                    #
                    # "replace" means "these bars are authoritative",
                    # and they are - for the window they cover. It used
                    # to empty the buffer, which also threw away
                    # everything OLDER than that window: the bars this
                    # installation had downloaded before it was last
                    # closed. A terminal that answers with a short
                    # recent window therefore erased months, and the
                    # chart came back with a hole where AURION had been
                    # away. See _merge_series.
                    #
                    # Bars at or after the answer's first bar still go,
                    # so a corrected bar is corrected outright rather
                    # than merged with the version it replaces.
                    first_in = min(
                        (str(r.get("time") or "") for r in (message.get("bars") or []) if r.get("time")),
                        default="",
                    )
                    if first_in and bucket:
                        keep = [c for c in bucket if str(c.time) < first_in]
                        if len(keep) != len(bucket):
                            bucket.clear()
                            bucket.extend(keep)
                            self._forget_bucket(bucket)
            # Let the loop breathe during a long history.
            #
            # A six-month M5 reply is several thousand bars in a single
            # message, and this used to build and file every one of them
            # without once yielding. Nothing else could run in the
            # meantime: not the health check the desk uses to decide
            # whether the engine is alive, not the EA's ingest posts,
            # not the tick stream. Measured at ~190 ms for 8640 bars on
            # a developer machine, and four charts ask at once on a
            # trader's.
            #
            # That is not fatal on its own, but it is one of the things
            # that pushes a health answer past the desk's timeout, and
            # that used to be enough to have a perfectly healthy engine
            # declared dead and "restarted". Yielding every 500 bars
            # costs nothing measurable and takes the whole class of
            # problem away.
            for index, row in enumerate(message.get("bars") or []):
                if index and index % 250 == 0:
                    await asyncio.sleep(0)
                self._put_candle(
                    Candle(
                        symbol=symbol,
                        timeframe=tf,
                        time=str(row.get("time") or ""),
                        time_msc=self._inum(row.get("time_msc")),
                        open=self._fnum(row.get("open") if row.get("open") is not None else row.get("o")),
                        high=self._fnum(row.get("high") if row.get("high") is not None else row.get("h")),
                        low=self._fnum(row.get("low") if row.get("low") is not None else row.get("l")),
                        close=self._fnum(row.get("close") if row.get("close") is not None else row.get("c")),
                        volume=self._fnum(row.get("volume") if row.get("volume") is not None else row.get("v")),
                        spread=self._fnum(row.get("spread")),
                    ),
                    tape,
                )
            if not final and tape == self.active_tape():
                # Mid-stream. The desk gets a number rather than a
                # spinner; see _say_history_progress. Only for the tape
                # on screen: a Strategy Tester chart streaming its own
                # history is not what the trader is waiting for.
                await self._say_history_progress(symbol, tf, len(bucket), False)
                # ...and the bars themselves, once there are enough of
                # them to be worth looking at. A download that has
                # already delivered a readable month should be behind a
                # chart, not behind a loading panel.
                self._order_bucket(symbol, tf, bucket)
                await self._maybe_partial_candles(symbol, tf)
            if final:
                self._order_bucket(symbol, tf, bucket)
                self._note_hist_depth(symbol, tf, message)
                self._hist_shown.pop((symbol, tf), None)
                if tape == self.active_tape():
                    wire = await self._wire_bars(list(bucket))
                    await self.emit(
                        "candles",
                        {
                            "symbol": symbol,
                            "timeframe": tf,
                            "bars": wire,
                            "depth": self.hist_depth(symbol, tf),
                        },
                    )
                    # final:true from the expert - including the empty
                    # reply it sends when the broker has nothing more.
                    self._resolve_hist(symbol, tf, final=True)
                    await self._say_history_progress(symbol, tf, len(bucket), True)
            return
        if kind == "account":
            kind_info = classify_account(
                trade_mode=int(message.get("trade_mode") if message.get("trade_mode") is not None else -1),
                margin_mode=int(message.get("margin_mode") if message.get("margin_mode") is not None else -1),
                server=str(message.get("server") or ""),
                company=str(message.get("company") or ""),
                name=str(message.get("name") or ""),
            )
            lev = self._inum(message.get("leverage"))
            tape = self._msg_tape(message)
            prev_acc = self._tape_store(tape)["account"]
            if lev <= 0 and prev_acc.leverage:
                lev = int(prev_acc.leverage)
            acc = Account(
                login=self._inum(message.get("login")) or prev_acc.login,
                name=str(message.get("name") or prev_acc.name or ""),
                server=str(message.get("server") or prev_acc.server or ""),
                currency=str(message.get("currency") or prev_acc.currency or ""),
                company=str(message.get("company") or prev_acc.company or ""),
                leverage=lev,
                balance=float(message.get("balance") or 0),
                equity=float(message.get("equity") or 0),
                margin=float(message.get("margin") or 0),
                margin_free=float(message.get("margin_free") or message.get("free_margin") or 0),
                margin_level=float(message.get("margin_level") or 0),
                profit=float(message.get("profit") or 0),
                credit=float(message.get("credit") or 0),
                trade_allowed=bool(message.get("trade_allowed", True)),
                trade_expert=bool(message.get("trade_expert", True)),
                connected=True,
                account_type=str(kind_info["account_type"]),
                account_label=str(kind_info["account_label"]),
                margin_mode=str(kind_info["margin_mode"]),
                trade_mode_code=int(kind_info["trade_mode_code"]),
                margin_mode_code=int(kind_info["margin_mode_code"]),
            )
            self._tape_store(tape)["account"] = acc
            self.connected = True
            if tape == self.active_tape():
                await self.emit("account", acc.to_dict())
            return
        if kind == "positions":
            tape = self._msg_tape(message)
            rows = []
            for row in message.get("items") or message.get("positions") or []:
                rows.append(
                    Position(
                        ticket=int(row.get("ticket") or 0),
                        symbol=str(row.get("symbol") or ""),
                        type=str(row.get("type") or row.get("side") or "buy"),
                        volume=float(row.get("volume") or 0),
                        price_open=float(row.get("price_open") or row.get("price") or 0),
                        price_current=float(row.get("price_current") or 0),
                        sl=float(row.get("sl") or 0),
                        tp=float(row.get("tp") or 0),
                        profit=float(row.get("profit") or 0),
                        swap=float(row.get("swap") or 0),
                        time=str(row.get("time") or ""),
                        magic=int(row.get("magic") or 0),
                        comment=str(row.get("comment") or ""),
                        strategy=str(row.get("strategy") or ""),
                    )
                )
            store = self._tape_store(tape)
            store["positions"] = rows
            if tape == self.active_tape():
                await self.emit("positions", [p.to_dict() for p in rows])
            return
        if kind == "orders":
            tape = self._msg_tape(message)
            rows = []
            for row in message.get("items") or message.get("orders") or []:
                rows.append(
                    PendingOrder(
                        ticket=int(row.get("ticket") or 0),
                        symbol=str(row.get("symbol") or ""),
                        type=str(row.get("type") or ""),
                        volume=float(row.get("volume") or 0),
                        price=float(row.get("price") or 0),
                        sl=float(row.get("sl") or 0),
                        tp=float(row.get("tp") or 0),
                        time=str(row.get("time") or ""),
                        magic=int(row.get("magic") or 0),
                        comment=str(row.get("comment") or ""),
                    )
                )
            self._tape_store(tape)["orders"] = rows
            if tape == self.active_tape():
                await self.emit("orders", [o.to_dict() for o in rows])
            return
        if kind == "deals":
            tape = self._msg_tape(message)
            rows = []
            for row in message.get("items") or []:
                rows.append(
                    Deal(
                        ticket=int(row.get("ticket") or 0),
                        order=int(row.get("order") or 0),
                        symbol=str(row.get("symbol") or ""),
                        type=str(row.get("type") or ""),
                        volume=float(row.get("volume") or 0),
                        price=float(row.get("price") or 0),
                        profit=float(row.get("profit") or 0),
                        swap=float(row.get("swap") or 0),
                        commission=float(row.get("commission") or 0),
                        time=str(row.get("time") or ""),
                        magic=int(row.get("magic") or 0),
                        comment=str(row.get("comment") or ""),
                        position_id=int(row.get("position_id") or 0),
                        entry=str(row.get("entry") or ""),
                    )
                )
            if rows:
                self._tape_store(tape)["deals"] = rows
                if tape == self.active_tape():
                    await self.emit("deals", [d.to_dict() for d in rows])
            return
        if kind == "log":
            chart_id = self._cid(message.get("chart_id"))
            entry = {
                "ts": message.get("time") or utc_iso(),
                "level": message.get("level") or "info",
                "message": message.get("message") or "",
                "chart_id": chart_id,
            }
            agent = self.agents.get(chart_id)
            if agent:
                agent.logs.append(entry)
                agent.logs = agent.logs[-200:]
                agent.last_seen = utc_iso()
            await self.emit("ea_log", entry)
            return
        if kind == "signal":
            chart_id = self._cid(message.get("chart_id"))
            agent = self.agents.get(chart_id)
            if agent:
                agent.last_signal = message
                agent.last_seen = utc_iso()
            await self.emit("ea_signal", message)
            return
        if kind == "ping":
            agent = await self._touch_agent(
                self._cid(message.get("chart_id")),
                str(message.get("symbol") or ""),
                str(message.get("timeframe_name") or ""),
            )
            if agent and "tester" in message:
                agent.params = {**(agent.params or {}), "tester": bool(message.get("tester")), "mode": "tester" if message.get("tester") else "live"}
            return
        if kind == "pong":
            sent = float(message.get("ping_ms") or 0)
            if sent:
                self.latency_ms = max(0.0, (time.time() * 1000.0) - sent)
            return
        if kind == "result":
            payload = {
                "ok": bool(message.get("ok")),
                "error": None if message.get("ok") else (message.get("detail") or message.get("error") or "EA rejected the order"),
                "detail": message.get("detail") or message.get("error") or "",
                "symbol": message.get("symbol") or "",
                "routed": "ea",
                "retcode": message.get("retcode"),
            }
            for fut in list(self._order_waiters):
                if not fut.done():
                    fut.set_result(payload)
                    break
            await self.emit("order_result", payload)
            return

    @staticmethod
    def _norm_sym(symbol: str) -> str:
        return "".join(ch for ch in str(symbol or "").upper() if ch.isalnum())

    #: A broker's account-type suffix, written as its own token: the
    #: ".m" of XAUUSD.m, the "-ECN", the "_i", the ".raw", the ".cash".
    #: Letters only and at most four of them, because that is what
    #: distinguishes an account type from part of a contract's name -
    #: "CL.F25" is a dated future, not crude oil with a suffix, and
    #: the digits are what say so.
    _SUFFIX_RE = re.compile(r"[._\-\s][A-Za-z]{1,4}$")

    @classmethod
    def _series_key(cls, symbol: str) -> str:
        """The identity of a series, for deciding whose candles these are.

        Deliberately stricter than _sym_match. That one answers a
        cosmetic question - is an expert attached to roughly this
        market, so should the card light up - and being generous
        there costs nothing. This one decides whose PRICES these
        are, and being generous here puts one instrument's candles
        on another instrument's chart.

        So only a separator-delimited account-type suffix is folded
        away: XAUUSD.m, XAUUSD-ECN and XAUUSD_i are all XAUUSD. A
        glued suffix is NOT folded, because nothing in the text
        distinguishes the "m" of XAUUSDm from the "T" of EURUSDT,
        and those are two different instruments. That costs only a
        cross-spelling substitution that was never needed - the desk
        asks with the name the expert itself advertised - and it
        buys the guarantee that a lookup never answers with somebody
        else's prices.
        """
        s = str(symbol or "").strip().upper()
        if not s:
            return ""
        m = cls._SUFFIX_RE.search(s)
        if m and m.start() >= 3:
            s = s[: m.start()]
        return "".join(ch for ch in s if ch.isalnum())

    @classmethod
    def _same_series(cls, a: str, b: str) -> bool:
        """Are these two spellings the same series, strictly?"""
        ka, kb = cls._series_key(a), cls._series_key(b)
        return bool(ka) and ka == kb

    def _sym_match(self, a: str, b: str) -> bool:
        """Are these two spellings the same instrument?

        Prefix matching exists for broker suffixes: the same gold is
        XAUUSD here, XAUUSD.m there, XAUUSDm, XAUUSD-ECN, XAUUSD_i. A
        trader whose broker adds one of those must not be told the
        expert is attached to something else.

        But a prefix is only a suffix away from a DIFFERENT
        instrument, and the extra part starting with a digit is how
        you tell: US30 and US3000 are two indices, NAS100 and NAS1000
        are two indices, and matching them crosses two markets'
        candles into one series. A broker suffix is never a number -
        it names an account type, not a contract size.

        That is the one case ruled out here, deliberately and no
        more. Tightening further - insisting the remainder be one of
        a known list - would break brokers nobody here has seen.
        """
        na, nb = self._norm_sym(a), self._norm_sym(b)
        if not na or not nb:
            return False
        if na == nb:
            return True
        longer, shorter = (na, nb) if len(na) > len(nb) else (nb, na)
        if not longer.startswith(shorter):
            return False
        return not longer[len(shorter)].isdigit()

    async def _mark_agent_offline(self, chart_id: int) -> None:
        agent = self.agents.get(int(chart_id))
        if not agent:
            return
        prev_tape = self.active_tape()
        agent.status = "offline"
        self._purge_gen[int(chart_id)] = self._purge_gen.get(int(chart_id), 0) + 1
        gen = self._purge_gen[int(chart_id)]
        gone_sym = str(agent.symbol or "")
        gone_tape = "tester" if self._is_tester_agent(agent) else "live"
        if gone_sym:
            others = [a for a in self.online_agents(True) if a.symbol == gone_sym and self._is_tester_agent(a) == (gone_tape == "tester")]
            if not others:
                self._tape_store(gone_tape)["ticks"].pop(gone_sym, None)
        await self._refresh_tape_view(prev_tape)
        await self.emit("agents", {"items": [a.to_dict() for a in self.online_agents()]})
        await self.emit("ticks", {k: v.to_dict() for k, v in self.public_ticks().items()})
        await self.emit("status", self.snapshot_status)
        asyncio.create_task(self._purge_chart(int(chart_id), gen=gen))

    async def _purge_chart(self, chart_id: int, force: bool = False, gen: int = 0) -> None:
        prev_tape = self.active_tape()
        if not force:
            await asyncio.sleep(20.0)
        if not force and self._purge_gen.get(int(chart_id), 0) != gen:
            return
        agent = self.agents.get(int(chart_id))
        if not agent:
            return
        if not force and agent.status != "offline":
            return
        gone = self.agents.pop(int(chart_id), None)
        gone_tape = "tester" if (gone and self._is_tester_agent(gone)) else "live"
        store = self._tape_store(gone_tape)
        self._agent_owner.pop(int(chart_id), None)
        self._http_seen.pop(int(chart_id), None)
        self._http_inbox.pop(int(chart_id), None)
        for meta in self._ea_clients.values():
            charts = meta.get("charts") or []
            meta["charts"] = [c for c in charts if int(c) != int(chart_id)]
            still = set()
            for cid in meta["charts"]:
                ag = self.agents.get(int(cid))
                if ag and ag.status != "offline" and ag.symbol:
                    still.add(ag.symbol)
            meta["symbols"] = list(still)
        dropped = []
        if gone and gone.symbol:
            remaining = [a for a in self.online_agents(True) if a.symbol == gone.symbol and self._is_tester_agent(a) == (gone_tape == "tester")]
            if not remaining:
                store["ticks"].pop(gone.symbol, None)
                for key in list(store["candles"].keys()):
                    if key[0] == gone.symbol:
                        store["candles"].pop(key, None)
                dropped.append(gone.symbol)
                for key in list(self._hist_waiters):
                    if self._sym_match(key[0], gone.symbol):
                        for fut in self._hist_waiters.pop(key, []):
                            if not fut.done():
                                fut.set_result([])
        await self._refresh_tape_view(prev_tape)
        await self.emit("agents", {"items": [a.to_dict() for a in self.online_agents()]})
        if dropped:
            await self.emit("ticks", {k: v.to_dict() for k, v in self.public_ticks().items()})
        await self.emit("status", self.snapshot_status)
        log.info("EA chart %s removed (%s)", chart_id, gone.symbol if gone else "")

    def _writers_for_symbol(self, symbol: str | None, any_ok: bool) -> list[asyncio.StreamWriter]:
        if not self._ea_clients:
            return []
        # Commands only ever travel to agents of the ACTIVE tape. A Strategy
        # Tester chart is read-only for the desk.
        want_tester = self.active_tape() == "tester"
        if not symbol:
            return list(self._ea_clients)[:1] if any_ok else []
        matched = []
        for writer, meta in self._ea_clients.items():
            symbols = set(meta.get("symbols") or [])
            for chart_id in meta.get("charts") or []:
                agent = self.agents.get(int(chart_id))
                if agent and agent.status != "offline" and agent.symbol:
                    if self._is_tester_agent(agent) != want_tester:
                        continue
                    symbols.add(agent.symbol)
            if any(self._sym_match(symbol, s) for s in symbols):
                matched.append(writer)
        if matched:
            return matched
        return list(self._ea_clients)[:1] if any_ok else []

    def _http_live(self) -> bool:
        now = time.time()
        return any(now - seen < 20.0 for seen in self._http_seen.values())

    def _queue_http(self, chart_id: int, message: dict[str, Any]) -> None:
        q = self._http_inbox.setdefault(int(chart_id), [])
        q.append(dict(message))
        if len(q) > 32:
            del q[: len(q) - 32]
        http_fresh = time.time() - self._http_post_at.get(int(chart_id), 0) < 12.0
        if not http_fresh:
            self._write_cmd_file(int(chart_id), message)

    def _pop_http_cmd(self, chart_id: int) -> dict[str, Any] | None:
        q = self._http_inbox.get(int(chart_id)) or []
        if not q:
            return None
        cmd = q.pop(0)
        if not q:
            self._http_inbox.pop(int(chart_id), None)
        return cmd

    async def _http_sweep_loop(self) -> None:
        """Retire charts that have genuinely stopped talking.

        Two faults were reported out of this one loop, and they have the
        same shape: silence was being read as absence.

        1. An expert that was plainly attached in MetaTrader kept being
           drawn as detached. A chart speaks over three transports - the
           socket, HTTP, and the file inbox - and this loop retired a
           chart on HTTP silence ALONE. So a chart that posted over HTTP
           once and then went back to the socket, or whose HTTP post was
           refused while the file drop carried on feeding us perfectly,
           was announced offline while its data was still arriving.
           ``_agent_beat`` is the one clock every transport winds, so it
           now has the final say: HTTP going quiet retires the HTTP
           bookkeeping and nothing else.

        2. Worse, and invisible until the engine logs were read beside
           the terminal's: when the engine's own event loop stalls -
           a news refresh, a retrain, a terminal that will not answer -
           NOTHING is read for the length of the stall, so every chart
           looks stale the instant the loop runs again, and the sweep
           fired on all of them at once. The desk went dark, the experts
           went grey, and the only thing that had actually happened was
           that the engine was busy. A watchdog must not count time it
           was not awake for: this pass measures how late it is and
           forgives exactly that much.
        """
        asked = 4.0
        last = time.time()
        while True:
            await asyncio.sleep(asked)
            now = time.time()
            # Time this pass overshot by. If the loop was blocked for
            # twelve seconds, every chart is twelve seconds quieter than
            # it deserves, through no fault of its own.
            overrun = max(0.0, (now - last) - asked)
            last = now
            grace = min(overrun, 120.0)
            for cid, seen in list(self._http_seen.items()):
                if now - seen > 20.0 + grace:
                    # HTTP has gone quiet for this chart. That is all it
                    # means: drop the HTTP bookkeeping and let the beat
                    # below decide whether anyone is still home.
                    self._http_seen.pop(cid, None)
            for cid, beat in list(self._agent_beat.items()):
                if now - beat > float(self.AGENT_LIVE_SEC) + 2.0 + grace and cid in self.agents:
                    await self._mark_agent_offline(cid)

    def _inbox_dirs(self) -> list[Path]:
        dirs: list[Path] = []
        seen: set[str] = set()

        def add(path: Path) -> None:
            try:
                key = str(path.resolve()) if path.exists() else str(path)
            except Exception:
                key = str(path)
            if key in seen:
                return
            seen.add(key)
            dirs.append(path)

        add(DATA_DIR / "ea-inbox")
        appdata = os.environ.get("APPDATA") or ""
        home = os.environ.get("HOME") or ""
        roots: list[Path] = []
        if appdata:
            roots.append(Path(appdata) / "MetaQuotes" / "Terminal")
        if home:
            roots.append(Path(home) / "AppData" / "Roaming" / "MetaQuotes" / "Terminal")
        for mq in roots:
            add(mq / "Common" / "Files")
            try:
                if mq.is_dir():
                    for child in mq.iterdir():
                        if child.is_dir():
                            add(child / "MQL5" / "Files")
                            add(child / "Common" / "Files")
            except Exception:
                pass
        return dirs

    def _inbox_files(self) -> list[Path]:
        files: list[Path] = []
        for folder in self._inbox_dirs():
            if not folder.is_dir():
                continue
            try:
                for path in folder.iterdir():
                    name = path.name.lower()
                    if path.is_file() and name.startswith("aurion_in") and name.endswith((".jsonl", ".json")):
                        files.append(path)
            except Exception:
                continue
        return files

    def publish_ea_token(self) -> int:
        """Put the expert's credential where the expert can read it.

        MQL5 cannot open a file outside the terminal's own Files folders,
        which is the whole reason /v1/ea/ingest had no credential and was
        exempted from the engine's token gate (S-006). The bridge already
        writes commands into exactly those folders, so the token goes the
        same way: one short text file the expert reads once at start and
        sends with every post.

        This is the NETWORK channel's defence and nothing more. Anything
        able to read this file is already running as the trader, and so
        can use the TCP socket and the file inbox regardless - see the
        module docstring in api/eatoken.py, which says so rather than
        letting the next reader assume three channels got locked.
        """
        from ..api import eatoken

        try:
            value = eatoken.token()
        except Exception:
            log.exception("could not resolve the EA token")
            return 0
        if not value:
            return 0
        blob = (value + "\n").encode("utf-8")
        written = 0
        for folder in self._inbox_dirs():
            try:
                folder.mkdir(parents=True, exist_ok=True)
                path = folder / eatoken.DROP_NAME
                # Only when it changed: this runs at every start and the
                # file sits in a folder MetaTrader watches.
                try:
                    if path.read_bytes() == blob:
                        written += 1
                        continue
                except Exception:
                    pass
                path.write_bytes(blob)
                try:
                    path.chmod(stat.S_IRUSR | stat.S_IWUSR)
                except Exception:
                    pass
                written += 1
            except Exception:
                continue
        return written

    def _write_cmd_file(self, chart_id: int, message: dict[str, Any]) -> None:
        """Queue one command for a chart. APPENDED, never overwritten.

        This file used to be written with write_bytes, which replaces
        whatever was already in it. The expert reads it on its timer, so
        any two commands issued inside one poll window left only the
        second: the first was dropped on the floor, silently, and the
        engine then sat out its twelve-second wait for an acknowledgement
        that could never come.

        That is not a rare race. Closing several positions sends one
        command per ticket back to back, and a trader pressing two close
        buttons does the same thing - which is exactly the "closing a
        position takes far too long" that was reported, because the
        twelve seconds were spent waiting for a command nobody still had.

        One JSON object per line, so the expert can drain every command
        that arrived since it last looked.
        """
        name = f"aurion_cmd_{int(chart_id)}.json"
        try:
            blob = json.dumps(message, ensure_ascii=False).encode("utf-8") + b"\n"
        except Exception:
            return
        for folder in self._inbox_dirs():
            try:
                folder.mkdir(parents=True, exist_ok=True)
                with open(folder / name, "ab") as handle:
                    handle.write(blob)
            except Exception:
                continue

    async def _ingest_raw_blob(self, raw: bytes) -> int:
        text = raw.replace(b"\x00", b"").decode("utf-8", errors="ignore")
        if text.startswith("\ufeff"):
            text = text.lstrip("\ufeff")
        count = 0
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            obj = parse_ea_json(line)
            if obj is None:
                continue
            # The same split as the socket, for the same reason. The
            # file fallback is swept by ONE loop, so a handler that
            # parks waiting for an order confirmation stops that loop
            # reading the very line the confirmation is written on.
            await self._accept_file(obj)
            count += 1
        return count

    async def _accept_file(self, message: dict[str, Any]) -> None:
        """Queue one frame from the file fallback, confirmations first."""
        if str(message.get("type") or "") in self._EA_NOW:
            with contextlib.suppress(Exception):
                await self.ingest_http(message, via="file")
            return
        inbox = self._file_inbox
        if inbox is None:
            inbox = self._file_inbox = asyncio.Queue(maxsize=self._EA_INBOX_MAX)
        if self._file_work is None or self._file_work.done():
            self._file_work = asyncio.create_task(
                self._work_file(inbox), name="aurion-file-work")
        try:
            inbox.put_nowait(message)
            return
        except asyncio.QueueFull:
            pass
        with contextlib.suppress(asyncio.QueueEmpty):
            inbox.get_nowait()
            inbox.task_done()
        with contextlib.suppress(asyncio.QueueFull):
            inbox.put_nowait(message)

    async def _work_file(self, inbox: "asyncio.Queue") -> None:
        """Handle file-fallback frames in order, beside the sweep."""
        while True:
            message = await inbox.get()
            try:
                await self.ingest_http(message, via="file")
            except Exception:
                log.exception("ingest message %s failed", message.get("type"))
            finally:
                inbox.task_done()

    #: A leftover file backlog bigger than this, with no expert
    #: online, is treated as the tail of a download whose terminal
    #: has gone away rather than as data to catch up on.
    _INBOX_STALE_BYTES = 32_000

    async def _consume_inbox_file(self, path: Path) -> int:
        key = str(path)
        try:
            data = path.read_bytes()
        except Exception:
            return 0
        if key not in self._file_off:
            try:
                age = time.time() - path.stat().st_mtime
            except Exception:
                age = 999.0
            if age > 15.0 or len(data) > 80_000:
                self._file_off[key] = len(data)
                return 0
            self._file_off[key] = max(0, len(data) - 24_000)
        off = self._file_off.get(key, 0)
        if off > len(data):
            off = 0
        chunk = data[off:]
        if not chunk.strip():
            return 0
        # A big backlog with nobody left to have written it.
        #
        # The expert writes to this file as well as to the socket, so
        # a download that was in flight when MetaTrader closed leaves
        # its remainder sitting on disk. The engine then went on
        # ingesting it - for as long as it took - which is why the
        # desk kept reporting a download running after the terminal
        # had been shut and the expert removed.
        #
        # Those bars are not wanted by anyone: the chart they were
        # for is gone, and whatever attaches next asks for itself.
        # Skipped to the end, and said out loud, because silently
        # discarding data has to be findable in a log.
        if len(chunk) > self._INBOX_STALE_BYTES and not self.online_agents():
            self._file_off[key] = len(data)
            log.info(
                "EA file inbox %s: skipped %s bytes left behind by a terminal that is gone",
                path.name, len(chunk),
            )
            return 0
        n = await self._ingest_raw_blob(chunk)
        self._file_off[key] = len(data)
        if n:
            self._last_file_inbox = path.name
            log.info("EA file inbox %s +%s msg (%s bytes)", path.name, n, len(chunk))
        if len(data) > 400_000:
            try:
                path.write_bytes(b"")
                self._file_off[key] = 0
            except Exception:
                pass
        return n

    async def _file_sweep_loop(self) -> None:
        logged = False
        while True:
            try:
                files = self._inbox_files()
                if not logged:
                    dirs = [str(p) for p in self._inbox_dirs() if p.exists() or str(p).endswith("ea-inbox")]
                    log.info("watching EA file inbox in %s", dirs or self._inbox_dirs()[:2])
                    logged = True
                for path in files:
                    try:
                        await self._consume_inbox_file(path)
                    except Exception:
                        log.exception("EA file inbox failed %s", path)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("EA file sweep failed")
            await asyncio.sleep(0.25)

    async def ingest_http(self, payload: Any, via: str = "http") -> dict[str, Any]:
        if isinstance(payload, (bytes, bytearray, str)):
            parsed = parse_ea_json(payload)
            if parsed is None:
                return {"ok": False, "error": "invalid json", "has_cmd": False}
            payload = parsed
        messages: list[dict[str, Any]] = []
        chart_id = 0
        if isinstance(payload, list):
            messages = [m for m in payload if isinstance(m, dict)]
        elif isinstance(payload, dict) and str(payload.get("type") or "") == "bundle":
            chart_id = self._cid(payload.get("chart_id"))
            messages = [m for m in (payload.get("messages") or []) if isinstance(m, dict)]
        elif isinstance(payload, dict):
            messages = [payload]
            chart_id = self._cid(payload.get("chart_id"))
        else:
            return {"ok": False, "error": "invalid payload", "has_cmd": False}
        self._last_ingest_at = utc_iso()
        self._ingest_count += 1
        for msg in messages:
            if self._dup_ingest(msg):
                continue
            cid = self._cid(msg.get("chart_id"), chart_id)
            if cid:
                self._http_seen[cid] = time.time()
                if via == "http":
                    self._http_post_at[cid] = time.time()
                chart_id = cid
                agent = self.agents.get(cid)
                if agent:
                    agent.last_seen = utc_iso()
                    if agent.status == "offline":
                        agent.status = "online"
            try:
                await self._on_ea_message(None, msg)
            except Exception:
                log.exception("ingest message %s failed", msg.get("type"))
        if not chart_id:
            return {"ok": True, "has_cmd": False}
        cmd = self._pop_http_cmd(chart_id)
        if not cmd:
            return {"ok": True, "has_cmd": False}
        out: dict[str, Any] = {"ok": True, "has_cmd": True}
        out.update(cmd)
        return out

    async def broadcast_ea(self, message: dict[str, Any], symbol: str | None = None, any_ok: bool = True, once: bool = False) -> int:
        dead: list[asyncio.StreamWriter] = []
        sent = 0
        payload = encode(message)
        writers = self._writers_for_symbol(symbol, any_ok=any_ok)
        if once and writers:
            writers = writers[:1]
        for writer in writers:
            try:
                writer.write(payload)
                await writer.drain()
                sent += 1
            except Exception:
                dead.append(writer)
        for writer in dead:
            self._ea_clients.pop(writer, None)
        if once and sent:
            return sent
        now = time.time()
        want_tester = self.active_tape() == "tester"
        for agent in list(self.agents.values()):
            cid = int(agent.chart_id)
            if agent.status == "offline" or not agent.symbol:
                continue
            if self._is_tester_agent(agent) != want_tester:
                continue
            if cid not in self._http_seen or now - self._http_seen.get(cid, 0) > 20.0:
                continue
            if symbol and not self._sym_match(symbol, agent.symbol):
                continue
            self._queue_http(cid, message)
            sent += 1
            if once:
                return sent
        if sent == 0 and any_ok:
            for cid, seen in self._http_seen.items():
                if now - seen > 20.0:
                    continue
                agent = self.agents.get(int(cid))
                if agent is not None and self._is_tester_agent(agent) != want_tester:
                    continue
                self._queue_http(int(cid), message)
                sent += 1
                break
        return sent

    @staticmethod
    def _ea_frame_type(request: dict[str, Any]) -> str:
        action = str(request.get("action") or request.get("type") or "order").lower()
        mapping = {
            "close": "close",
            "modify": "modify",
            "flatten": "flatten",
            "cancel": "cancel",
            "market": "order",
            "buy": "order",
            "sell": "order",
            "pending": "pending",
            "limit": "pending",
            "stop": "pending",
            "order": "order",
        }
        return mapping.get(action, "order")

    async def send_order(self, request: dict[str, Any]) -> dict[str, Any]:
        if self.native.connected:
            # An investor password logs in, streams prices and account
            # figures perfectly, and refuses every order. Letting the
            # request through returns retcode 10027 ("autotrading
            # disabled by client terminal") or 10018, which is a number
            # the trader cannot act on and which blames the terminal for
            # a password choice. Refused here instead, with the reason,
            # before anything is sent.
            if not self.account.trade_allowed:
                # Two different causes read back the same way on the
                # account, so the terminal is asked which one it is
                # rather than guessing. Naming the wrong one sends the
                # trader to re-enter a password that was never the
                # problem.
                term = await asyncio.to_thread(self.native.terminal_info)
                terminal_off = term is not None and term.get("trade_allowed") is False
                result = {
                    "ok": False,
                    "error": (
                        "MetaTrader itself is not accepting orders - the AutoTrading button "
                        "in the terminal is off. Switch it on and try again."
                        if terminal_off else
                        "this login is read-only - it was opened with the investor password, "
                        "so the broker will not accept orders from it. Reconnect with the "
                        "master password, or let AurionBridge place the orders."
                    ),
                    "reason": "autotrading_off" if terminal_off else "read_only",
                    "routed": "none",
                    "route": "direct",
                }
                await self.emit("order_result", result)
                return result
            built = self._to_native_request(request)
            if not built.get("ok", True) and "error" in built:
                return built
            result = await asyncio.to_thread(self.native.send_order, built)
            await self.emit("order_result", result)
            return result
        if self._ea_clients or self._http_live():
            request = dict(request)
            action = str(request.get("action") or "order").lower()
            if self.active_tape() == "tester" and not self.online_agents(include_tester=False):
                return {
                    "ok": False,
                    "error": "Only a Strategy Tester chart is attached - the backtest tape is read-only. Attach AurionBridge to a live chart to trade.",
                    "routed": "none",
                    "tape": "tester",
                }
            request["type"] = self._ea_frame_type(request)
            request["ts"] = utc_iso()
            if request.get("side"):
                request["side"] = str(request["side"]).lower()
            symbol = str(request.get("symbol") or "")
            any_ok = (not symbol) or action in {"close", "flatten", "modify", "cancel"}
            attached = sorted({a.symbol for a in self.active_agents() if a.symbol})
            n_targets = len(self._writers_for_symbol(symbol or None, any_ok=any_ok))
            if n_targets <= 0 and self._http_live():
                n_targets = 1
            if n_targets <= 0:
                hint = f" attached: {', '.join(attached)}" if attached else " - attach AurionBridge to a chart"
                return {"ok": False, "error": f"no EA attached to {symbol or 'any chart'}{hint}"}
            loop = asyncio.get_running_loop()
            fut: asyncio.Future = loop.create_future()
            self._order_waiters.append(fut)
            try:
                n = await self.broadcast_ea(request, symbol=symbol or None, any_ok=any_ok, once=True)
                if n <= 0:
                    return {"ok": False, "error": f"no EA attached to {symbol or 'any chart'}"}
                result = await asyncio.wait_for(asyncio.shield(fut), timeout=12.0)
                if isinstance(result, dict):
                    result = {**result, "clients": n, "type": request["type"]}
                return result
            except asyncio.TimeoutError:
                return {
                    "ok": False,
                    "error": "EA did not confirm the order within 12s. Turn AutoTrading ON on the chart and retry.",
                    "routed": "ea",
                    "clients": n_targets,
                }
            finally:
                if fut in self._order_waiters:
                    self._order_waiters.remove(fut)
        return {"ok": False, "error": "MetaTrader 5 is not reachable. AURION will not fabricate a fill."}

    def _to_native_request(self, request: dict[str, Any]) -> dict[str, Any]:
        import MetaTrader5 as mt5  # type: ignore

        action = str(request.get("action") or "market").lower()
        side = str(request.get("side") or "buy").lower()
        symbol = str(request.get("symbol") or "")
        volume = float(request.get("volume") or 0)
        if action == "cancel":
            # Deleting a resting order needs nothing but its ticket, and the
            # symbol/volume checks below would reject it for not having them.
            return {
                "action": mt5.TRADE_ACTION_REMOVE,
                "order": int(request.get("ticket") or request.get("order") or 0),
            }
        if action in {"close", "flatten", "modify"}:
            ticket = int(request.get("ticket") or 0)
            pos = next((p for p in self.positions if p.ticket == ticket), None) if ticket else None
            if pos:
                symbol = symbol or pos.symbol
                volume = volume or float(pos.volume)
        if action not in {"close", "flatten", "modify"} and (not symbol or volume <= 0):
            return {"ok": False, "error": "symbol and volume are required"}
        info = self.native.symbol_info(symbol)
        if not info:
            self.native.ensure_symbol(symbol)
            info = self.native.symbol_info(symbol)
        filling = int(info.get("filling_mode") or 1) if info else 1
        type_filling = mt5.ORDER_FILLING_IOC
        if filling & 1:
            type_filling = mt5.ORDER_FILLING_FOK
        elif filling & 2:
            type_filling = mt5.ORDER_FILLING_IOC
        else:
            type_filling = mt5.ORDER_FILLING_RETURN
        tick = self.ticks.get(symbol)
        price = float(request.get("price") or 0)
        if action in {"close", "flatten"}:
            ticket = int(request.get("ticket") or 0)
            pos = next((p for p in self.positions if p.ticket == ticket), None)
            if action == "flatten":
                return {"ok": False, "error": "flatten is handled by the trader, not a single native request"}
            if not pos:
                return {"ok": False, "error": f"position {ticket} not found"}
            order_type = mt5.ORDER_TYPE_SELL if pos.type == "buy" else mt5.ORDER_TYPE_BUY
            px = (tick.bid if pos.type == "buy" else tick.ask) if tick else pos.price_current
            return {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": pos.symbol,
                "volume": float(request.get("volume") or pos.volume),
                "type": order_type,
                "position": ticket,
                "price": float(px or 0),
                "deviation": int(request.get("deviation") or 20),
                "magic": int(request.get("magic") or 908173),
                "comment": str(request.get("comment") or "AURION close"),
                "type_filling": type_filling,
                "type_time": mt5.ORDER_TIME_GTC,
            }
        if action == "modify":
            return {
                "action": mt5.TRADE_ACTION_SLTP,
                "symbol": symbol,
                "position": int(request.get("ticket") or 0),
                "sl": float(request.get("sl") or 0),
                "tp": float(request.get("tp") or 0),
            }
        if action in {"pending", "limit", "stop"}:
            mapping = {
                "buy_limit": mt5.ORDER_TYPE_BUY_LIMIT,
                "sell_limit": mt5.ORDER_TYPE_SELL_LIMIT,
                "buy_stop": mt5.ORDER_TYPE_BUY_STOP,
                "sell_stop": mt5.ORDER_TYPE_SELL_STOP,
            }
            key = str(request.get("order_type") or f"{side}_limit")
            return {
                "action": mt5.TRADE_ACTION_PENDING,
                "symbol": symbol,
                "volume": volume,
                "type": mapping.get(key, mt5.ORDER_TYPE_BUY_LIMIT),
                "price": price,
                "sl": float(request.get("sl") or 0),
                "tp": float(request.get("tp") or 0),
                "deviation": int(request.get("deviation") or 20),
                "magic": int(request.get("magic") or 908173),
                "comment": str(request.get("comment") or "AURION"),
                "type_filling": type_filling,
                "type_time": mt5.ORDER_TIME_GTC,
            }
        order_type = mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL
        if not price and tick:
            price = tick.ask if side == "buy" else tick.bid
        return {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": symbol,
            "volume": volume,
            "type": order_type,
            "price": float(price or 0),
            "sl": float(request.get("sl") or 0),
            "tp": float(request.get("tp") or 0),
            "deviation": int(request.get("deviation") or 20),
            "magic": int(request.get("magic") or 908173),
            "comment": str(request.get("comment") or "AURION"),
            "type_filling": type_filling,
            "type_time": mt5.ORDER_TIME_GTC,
        }
