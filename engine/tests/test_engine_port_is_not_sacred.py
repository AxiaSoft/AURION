"""A program on the engine's port must not stop the engine.

Reported from the field, on the desk's half of this: Adobe Connect owns
port 8080 from the moment Windows logs in, and AURION refused to start
rather than use a different number - advising a reboot that could never
help, because Connect takes the port again every time.

The engine had the same flaw with a worse ending. It bound 18765 or
exited "an engine is already listening", the supervisor believed that
sentence, and the desk waited for an engine that was never going to
exist.

Two rules, and they must not be confused with one another:

  * another AURION engine on the port -> stand down, exactly as before.
    Two engines on one machine, both attached to MetaTrader, is the one
    outcome worse than no engine.
  * anything else -> step up to the next free port and publish the
    number, so the desk can follow.
"""

from __future__ import annotations

import http.server
import json
import socket
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT / "engine") not in sys.path:
    sys.path.insert(0, str(ROOT / "engine"))

import main as engine_main  # noqa: E402


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class _Handler(http.server.BaseHTTPRequestHandler):
    """Stands in for whatever is holding the port."""

    body = b"this is not an engine"

    def do_GET(self):  # noqa: N802 - http.server's spelling
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(self.body)

    def log_message(self, *_args):
        pass


def _serve(port: int, body: bytes):
    handler = type("H", (_Handler,), {"body": body})
    httpd = http.server.HTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd


def test_a_foreign_program_is_not_mistaken_for_an_engine():
    port = _free_port()
    httpd = _serve(port, b"this is not an engine")
    try:
        assert engine_main._is_aurion_engine(port) is False
    finally:
        httpd.shutdown()


def test_an_engine_on_the_port_is_recognised():
    """So a duplicate still stands down instead of starting beside it."""
    port = _free_port()
    httpd = _serve(port, json.dumps({"ok": True, "engine": "AURION"}).encode())
    try:
        assert engine_main._is_aurion_engine(port) is True
    finally:
        httpd.shutdown()


def test_a_silent_port_is_not_an_engine():
    """Something listening that never answers is not ours either."""
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(1)
    port = sock.getsockname()[1]
    try:
        assert engine_main._is_aurion_engine(port) is False
    finally:
        sock.close()


def test_the_walk_finds_the_next_free_port():
    """The behaviour main() relies on, without starting an engine."""
    port = _free_port()
    blocker = socket.socket()
    blocker.bind(("127.0.0.1", port))
    blocker.listen(1)
    try:
        assert engine_main._claim_port("127.0.0.1", port) is None

        found = None
        for candidate in range(port + 1, port + 1 + engine_main._PORT_WALK):
            got = engine_main._claim_port("127.0.0.1", candidate)
            if got is not None:
                found = candidate
                got.close()
                break
        assert found is not None, "no free port within the walk"
        assert found != port
    finally:
        blocker.close()


def test_the_walk_is_bounded():
    """Not an unbounded scan of the machine's ports."""
    assert 1 <= engine_main._PORT_WALK <= 50


def test_the_port_it_bound_is_published(tmp_path, monkeypatch):
    """The desk reads this file; without it the move is invisible."""
    monkeypatch.setattr(engine_main, "ROOT", tmp_path)
    engine_main._publish_port(18771)
    assert (tmp_path / "data" / "engine-port.txt").read_text().strip() == "18771"


def test_publishing_never_raises(monkeypatch):
    """An engine that cannot write the file must still serve."""
    monkeypatch.setattr(engine_main, "ROOT", Path("/this/does/not/exist/ever"))
    engine_main._publish_port(18765)  # must not raise


def test_standing_down_is_checked_before_stepping_aside():
    """Order matters more than either rule.

    If the walk came first, a second engine would start on another port
    and both would talk to MetaTrader. The source is asserted because
    the alternative is spawning two real engines in a test run.
    """
    src = (ROOT / "engine" / "main.py").read_text(encoding="utf-8")
    walk = src.index("for candidate in range(port + 1")
    guard = src.index("if sock is None and not _is_aurion_engine(port):")
    assert guard < walk, "the engine could start beside another engine"
