"""Reading the expert and acting on it are two jobs.

Reported, in these words: orders go late, the entry point is planted
late, even closing a position is late. All three are one fault, and it
is a deadlock rather than a slow machine.

The socket reader used to await the handler for each frame inline. A
tick is a frame, and handling a tick runs the robot: the stop cap, the
trailing stop, the take-profit rule, the danger guard and the
strategy's own entries all call ``bridge.send_order`` from inside that
handler. ``send_order`` then waits on a future for the expert's
confirmation - and the confirmation is a ``result`` frame arriving on
the SAME socket, which only the suspended reader reads.

So the reader was waiting for a message it was itself responsible for
reading. Nothing could resolve it. Every order sent from the tick path
took the full twelve-second timeout before the engine learned anything
about it, and for those twelve seconds no tick, no position update and
no account figure was read either - which is why closing felt late
too: it was being decided on stale prices, or not decided at all until
the backlog cleared.

These tests drive the bridge's own loops over a socket pair. No MT5,
no expert: the deadlock is in the engine and it reproduces in-process.
Each one runs its own event loop through asyncio.run, which is how the
rest of this suite drives asynchronous code.
"""
from __future__ import annotations

import asyncio
import json

from aurion.mt5.bridge import MT5Bridge


def _bridge() -> MT5Bridge:
    return MT5Bridge()


class _FakeWriter:
    """Just enough StreamWriter for the reader loop to accept."""

    def __init__(self) -> None:
        self.sent: list[bytes] = []

    def get_extra_info(self, _name, default=None):
        return default

    def write(self, data: bytes) -> None:
        self.sent.append(data)

    async def drain(self) -> None:
        return None

    def close(self) -> None:
        return None

    async def wait_closed(self) -> None:
        return None


def test_a_confirmation_is_read_while_a_handler_is_still_waiting():
    asyncio.run(_a_confirmation_is_read_while_a_handler_is_still_waiting())


async def _a_confirmation_is_read_while_a_handler_is_still_waiting():
    """The whole bug, in one assertion.

    A handler parks for as long as it takes the confirmation to
    arrive. If the confirmation can only be read by the task the
    handler is blocking, it never arrives.
    """
    bridge = _bridge()
    writer = _FakeWriter()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=bridge._EA_INBOX_MAX)

    started = asyncio.Event()
    waiting: asyncio.Future = asyncio.get_running_loop().create_future()

    async def handler(_writer, message):
        if str(message.get("type")) == "tick":
            started.set()
            # Exactly what send_order does: wait for a confirmation.
            await waiting
        elif str(message.get("type")) == "result":
            if not waiting.done():
                waiting.set_result(dict(message))

    bridge._on_ea_message = handler  # type: ignore[assignment]
    work = asyncio.create_task(bridge._work_ea(writer, inbox, "test"))
    try:
        await bridge._accept_ea(writer, {"type": "tick"}, inbox, "test")
        await asyncio.wait_for(started.wait(), timeout=1.0)
        # The reader is free: it hands the confirmation straight over.
        await bridge._accept_ea(writer, {"type": "result", "ok": True}, inbox, "test")
        got = await asyncio.wait_for(asyncio.shield(waiting), timeout=1.0)
        assert got["ok"] is True
    finally:
        work.cancel()


def test_the_confirmation_does_not_queue_behind_the_tick_that_wants_it():
    asyncio.run(_the_confirmation_does_not_queue_behind_the_tick_that_wants_it())


async def _the_confirmation_does_not_queue_behind_the_tick_that_wants_it():
    """It is handled on the spot, not put in the line it would block in."""
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=8)
    seen: list[str] = []

    async def handler(_writer, message):
        seen.append(str(message.get("type")))

    bridge._on_ea_message = handler  # type: ignore[assignment]
    # Nothing is draining the queue here on purpose.
    await bridge._accept_ea(None, {"type": "tick"}, inbox, "test")
    await bridge._accept_ea(None, {"type": "result", "ok": True}, inbox, "test")

    assert seen == ["result"], "the tick is queued; the confirmation is not"
    assert inbox.qsize() == 1


def test_a_latency_sample_is_also_taken_on_the_spot():
    asyncio.run(_a_latency_sample_is_also_taken_on_the_spot())


async def _a_latency_sample_is_also_taken_on_the_spot():
    """A pong that has waited in a line is not a latency measurement."""
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=8)
    seen: list[str] = []

    async def handler(_writer, message):
        seen.append(str(message.get("type")))

    bridge._on_ea_message = handler  # type: ignore[assignment]
    await bridge._accept_ea(None, {"type": "pong"}, inbox, "test")
    assert seen == ["pong"]


def test_frames_are_still_handled_in_the_order_they_arrived():
    asyncio.run(_frames_are_still_handled_in_the_order_they_arrived())


async def _frames_are_still_handled_in_the_order_they_arrived():
    """One worker, not a task per frame.

    A tick that overtook the position update before it would have the
    robot sizing against a book that no longer exists.
    """
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=32)
    seen: list[int] = []

    async def handler(_writer, message):
        # A deliberate yield, so an out-of-order implementation shows.
        await asyncio.sleep(0.001 if message["n"] % 2 else 0.003)
        seen.append(message["n"])

    bridge._on_ea_message = handler  # type: ignore[assignment]
    work = asyncio.create_task(bridge._work_ea(None, inbox, "test"))
    try:
        for n in range(8):
            await bridge._accept_ea(None, {"type": "tick", "n": n}, inbox, "test")
        await asyncio.wait_for(inbox.join(), timeout=2.0)
    finally:
        work.cancel()
    assert seen == list(range(8))


def test_a_wedged_handler_cannot_grow_the_process():
    asyncio.run(_a_wedged_handler_cannot_grow_the_process())


async def _a_wedged_handler_cannot_grow_the_process():
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=4)

    async def handler(_writer, _message):
        return None

    bridge._on_ea_message = handler  # type: ignore[assignment]
    for n in range(50):
        await bridge._accept_ea(None, {"type": "tick", "n": n}, inbox, "test")
    assert inbox.qsize() == 4


def test_the_oldest_frame_is_the_one_dropped():
    asyncio.run(_the_oldest_frame_is_the_one_dropped())


async def _the_oldest_frame_is_the_one_dropped():
    """Everything on this socket is a snapshot of something.

    A stale price is worth less than the one that has just arrived, so
    dropping the NEW frame would leave a late robot acting on the
    oldest price in the backlog - the opposite of what it needs.
    """
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=3)

    async def handler(_writer, _message):
        return None

    bridge._on_ea_message = handler  # type: ignore[assignment]
    for n in range(6):
        await bridge._accept_ea(None, {"type": "tick", "n": n}, inbox, "test")

    kept = []
    while not inbox.empty():
        kept.append(inbox.get_nowait()["n"])
    assert kept == [3, 4, 5]


def test_a_handler_that_raises_does_not_stop_the_queue():
    asyncio.run(_a_handler_that_raises_does_not_stop_the_queue())


async def _a_handler_that_raises_does_not_stop_the_queue():
    bridge = _bridge()
    inbox: asyncio.Queue = asyncio.Queue(maxsize=8)
    seen: list[int] = []

    async def handler(_writer, message):
        if message["n"] == 1:
            raise RuntimeError("bad frame")
        seen.append(message["n"])

    bridge._on_ea_message = handler  # type: ignore[assignment]
    work = asyncio.create_task(bridge._work_ea(None, inbox, "test"))
    try:
        for n in range(4):
            await bridge._accept_ea(None, {"type": "tick", "n": n}, inbox, "test")
        await asyncio.wait_for(inbox.join(), timeout=2.0)
    finally:
        work.cancel()
    assert seen == [0, 2, 3]


def test_the_reader_loop_never_awaits_a_handler_for_a_tick():
    asyncio.run(_the_reader_loop_never_awaits_a_handler_for_a_tick())


async def _the_reader_loop_never_awaits_a_handler_for_a_tick():
    """Source-level, because this is the shape that was wrong.

    A future rewrite that puts the handler back in the read loop
    restores a twelve-second blindness that no behavioural test of a
    healthy path would notice.
    """
    import inspect

    src = inspect.getsource(MT5Bridge._handle_ea)
    assert "await self._on_ea_message(writer, message)" not in src
    assert "await self._accept_ea(writer, message, inbox, peer)" in src
    assert "self._work_ea(" in src


def test_the_file_fallback_got_the_same_split():
    asyncio.run(_the_file_fallback_got_the_same_split())


async def _the_file_fallback_got_the_same_split():
    """It is swept by ONE loop, so it had the same deadlock."""
    import inspect

    src = inspect.getsource(MT5Bridge._ingest_raw_blob)
    assert "await self._accept_file(obj)" in src
    assert "await self.ingest_http(obj, via=\"file\")" not in src


def test_the_worker_is_stopped_with_its_connection():
    asyncio.run(_the_worker_is_stopped_with_its_connection())


async def _the_worker_is_stopped_with_its_connection():
    import inspect

    src = inspect.getsource(MT5Bridge._handle_ea)
    assert "work.cancel()" in src, "a task per dead socket is a leak"
    assert "work.cancel()" in src.split("finally:")[-1]


def test_a_real_socket_keeps_being_read_through_a_parked_handler():
    asyncio.run(_a_real_socket_keeps_being_read_through_a_parked_handler())


async def _a_real_socket_keeps_being_read_through_a_parked_handler():
    """End to end over a real TCP connection, no mocking of the loop.

    The reader is given a frame whose handler never returns, then two
    more frames. Before the split, the second and third were still in
    the kernel's buffer when the test timed out.
    """
    bridge = _bridge()
    server_side: list = []

    async def on_client(reader, writer):
        server_side.append(asyncio.create_task(bridge._handle_ea(reader, writer)))

    held = asyncio.Event()
    release = asyncio.Event()
    got: list[str] = []

    async def handler(_writer, message):
        kind = str(message.get("type"))
        got.append(kind)
        if kind == "tick":
            held.set()
            await release.wait()

    bridge._on_ea_message = handler  # type: ignore[assignment]

    server = await asyncio.start_server(on_client, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    try:
        for frame in ({"type": "tick"}, {"type": "result", "ok": True}, {"type": "pong"}):
            writer.write((json.dumps(frame) + "\n").encode())
        await writer.drain()
        await asyncio.wait_for(held.wait(), timeout=2.0)

        async def wait_for_both():
            while not ({"result", "pong"} <= set(got)):
                await asyncio.sleep(0.01)

        await asyncio.wait_for(wait_for_both(), timeout=2.0)
    finally:
        release.set()
        writer.close()
        with __import__("contextlib").suppress(Exception):
            await writer.wait_closed()
        for task in server_side:
            task.cancel()
        server.close()
        await server.wait_closed()
