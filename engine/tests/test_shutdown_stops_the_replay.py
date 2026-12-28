"""Closing the desk during a backtest must stop it, not sever it.

``/v1/shutdown`` used to do two things in the wrong order and skip a
third. It persisted the runtime, waited four hundred milliseconds, and
called ``os._exit``.

``os._exit`` does not unwind threads. A replay runs inside
``asyncio.to_thread``, so closing the desk mid-run ended the process
where it stood: no partial result, no journal line, no bus message, and
the state written a moment earlier described a run that was still
going. The replay already has a proper way to be called off —
``cancel_backtest`` sets the flag the bar loop checks, and the run then
finishes through its normal path — and shutdown simply never used it.

The persist ran first, before any of that, so whatever the replay did
in its last seconds was never written. The save belongs after the work
has stopped.

What must stay true in every case: the process still exits. A desk that
refuses to close is a worse bug than a replay that lost its final bar,
so a wedged or exploding replay is bounded and then abandoned.

    python3 -m pytest engine/tests/test_shutdown_stops_the_replay.py
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.api import server as srv  # noqa: E402


class FakeTrader:
    """A replay that stops only when it is asked to."""

    def __init__(self, running: bool = True, stops_after: float = 0.05,
                 raises: bool = False) -> None:
        self.backtest_run = {"running": running, "mode": "replay"}
        self.events: list[str] = []
        self._stops_after = stops_after
        self._raises = raises

    async def cancel_backtest(self) -> dict[str, object]:
        self.events.append("cancel")
        if self._raises:
            raise RuntimeError("broker call wedged")

        async def finish() -> None:
            await asyncio.sleep(self._stops_after)
            self.backtest_run = {"running": False, "mode": "replay",
                                 "cancelled": True}
            self.events.append("replay_finished")

        asyncio.get_running_loop().create_task(finish())
        return {"ok": True}

    def _persist_runtime(self) -> None:
        self.events.append("persist")


async def _shutdown(trader: FakeTrader, grace: float = 5.0,
                    settle: float = 2.5) -> list[int]:
    """Drive the public endpoint and wait for the exit it schedules.

    The endpoint is used rather than the internal coroutine so this test
    says something about the behaviour a caller sees.
    """
    exits: list[int] = []
    real_exit, real_trader = srv.os._exit, srv.trader
    real_grace = srv.SHUTDOWN_GRACE_S
    srv.os._exit = lambda code: exits.append(code)  # type: ignore[assignment]
    srv.trader = trader  # type: ignore[assignment]
    srv.SHUTDOWN_GRACE_S = grace
    try:
        reply = await srv.shutdown_now()
        assert reply.get("ok") is True and reply.get("stopping") is True
        loop = asyncio.get_running_loop()
        deadline = loop.time() + settle
        while not exits and loop.time() < deadline:
            await asyncio.sleep(0.02)
    finally:
        srv.os._exit = real_exit  # type: ignore[assignment]
        srv.trader = real_trader  # type: ignore[assignment]
        srv.SHUTDOWN_GRACE_S = real_grace
    return exits


def test_a_running_replay_is_cancelled_and_allowed_to_finish() -> None:
    trader = FakeTrader(running=True, stops_after=0.05)
    exits = asyncio.run(_shutdown(trader))
    assert trader.events == ["cancel", "replay_finished", "persist"], trader.events
    assert exits == [0]


def test_the_save_happens_after_the_replay_stops() -> None:
    """Otherwise the last bars of the run are lost."""
    trader = FakeTrader(running=True, stops_after=0.1)
    asyncio.run(_shutdown(trader))
    assert trader.events.index("replay_finished") < trader.events.index("persist")


def test_an_idle_engine_is_not_asked_to_cancel_anything() -> None:
    trader = FakeTrader(running=False)
    exits = asyncio.run(_shutdown(trader))
    assert trader.events == ["persist"]
    assert exits == [0]


def test_a_wedged_replay_does_not_hang_the_desk() -> None:
    trader = FakeTrader(running=True, stops_after=99)
    exits = asyncio.run(_shutdown(trader, grace=0.3, settle=2.0))
    assert exits == [0]
    assert "persist" in trader.events


def test_a_cancel_that_raises_still_saves_and_exits() -> None:
    trader = FakeTrader(running=True, raises=True)
    exits = asyncio.run(_shutdown(trader))
    assert exits == [0]
    assert "persist" in trader.events
