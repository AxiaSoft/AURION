#!/usr/bin/env python3
"""AURION engine process — FastAPI + live MT5 bridge."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "engine") not in sys.path:
    sys.path.insert(0, str(ROOT / "engine"))

#: The engine used to refuse outright to start on CPython 3.13 or newer.
#: That rule was a proxy for a real constraint and outlived it. The
#: constraint was never the language version: it was that NumPy 2.1+
#: builds its *x86* wheels for the x86-64-v2 baseline, which an old
#: x86 chip cannot execute, while the last wheel that runs everywhere
#: - 1.26.4 - publishes nothing for 3.13+.
#:
#: engine/requirements.txt now states that properly with environment
#: markers, so an x86 machine on 3.12 still gets 1.26.4 and everything
#: else gets the current release. A version check here would only
#: re-impose, on every architecture, a limit that applies to one.
#:
#: What can still go wrong is narrower and is handled below: the
#: libraries are missing, or a NumPy built for a newer baseline than
#: this CPU was installed anyway. Both are detected by trying, which
#: is the only way either can honestly be known.
try:
    from aurion.config import load  # noqa: E402
    from aurion.util.log import setup  # noqa: E402
except ModuleNotFoundError as exc:
    sys.stderr.write(
        f"\nAURION: a required Python library is missing ({exc.name}).\n"
        f"This is Python {sys.version.split()[0]} on {sys.platform}.\n\n"
        "Install the engine's dependencies into the interpreter you are\n"
        "starting it with:\n\n"
        f"  {Path(sys.executable).name} -m pip install -r engine/requirements.txt\n\n"
    )
    raise SystemExit(2) from exc
except RuntimeError as exc:
    msg = str(exc)
    if "X86_V2" in msg or "baseline optimizations" in msg:
        sys.stderr.write(
            "\nAURION: this NumPy wheel needs CPU flags your machine does not have (X86_V2).\n"
            "Fix it, then start the engine again:\n\n"
            "  powershell -ExecutionPolicy Bypass -File .\\scripts\\fix-numpy.ps1\n\n"
            "Or by hand:\n"
            "  python -m pip uninstall -y numpy\n"
            "  python -m pip install --no-cache-dir numpy==1.26.4\n\n"
        )
        raise SystemExit(2) from exc
    raise


def _die_numpy() -> None:
    sys.stderr.write(
        "\nAURION: this NumPy wheel needs CPU flags your machine does not have (X86_V2).\n"
        "Fix it, then start the engine again:\n\n"
        "  powershell -ExecutionPolicy Bypass -File .\\scripts\\fix-numpy.ps1\n\n"
        "Or by hand:\n"
        "  python -m pip uninstall -y numpy\n"
        "  python -m pip install --no-cache-dir numpy==1.26.4\n\n"
    )
    raise SystemExit(2)


# Told apart from every other non-zero exit. 3 is ours; 1 and 2 already
# mean "it broke" and "this machine cannot run it".
_EXIT_PORT_BUSY = 3

#: How far above the configured port the engine may look for a free one.
_PORT_WALK = 20


def _is_aurion_engine(port: int) -> bool:
    """Is the thing holding this port one of ours?

    The answer decides between standing down (another engine is already
    serving, which is correct and must stay correct) and stepping aside
    onto a free port (a foreign program, which used to stop the product
    dead). Asked over HTTP with a short timeout, because guessing wrong
    in either direction is expensive.
    """
    import json
    import urllib.request

    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/health", timeout=2
        ) as reply:
            body = json.loads(reply.read().decode("utf-8", "replace") or "{}")
    except Exception:
        return False
    if not isinstance(body, dict):
        return False
    # /health answers with the engine's own fields; anything that parses
    # as our health document is ours. A foreign web server on the port
    # will not satisfy this.
    return bool(body.get("ok") is not None or body.get("engine") or body.get("build"))


def _publish_port(port: int) -> None:
    """Record the port actually bound, for the desk to read.

    The desk cannot assume 18765 any more, for the same reason the
    launcher cannot assume 8080.
    """
    try:
        data = ROOT / "data"
        data.mkdir(parents=True, exist_ok=True)
        (data / "engine-port.txt").write_text(f"{port}\n", encoding="utf-8")
    except Exception:
        pass  # an engine that cannot write this still serves


def _claim_port(host: str, port: int):
    """Take the engine's listening socket, or return None if it is taken.

    Returns a bound, listening socket ready to hand to uvicorn.

    Deliberately does NOT set SO_REUSEADDR. On Linux that option would
    only allow rebinding a socket in TIME_WAIT, which is harmless, but
    on Windows SO_REUSEADDR lets a second process steal a port that is
    actively being listened on - the exact thing this function exists to
    prevent. Windows refuses the duplicate bind by default, so the
    default is what we want on both.
    """
    import socket

    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    try:
        sock.bind((host, port))
        sock.listen(2048)
    except OSError:
        sock.close()
        return None
    sock.set_inheritable(True)
    return sock


def main() -> None:
    parser = argparse.ArgumentParser(prog="aurion-engine")
    parser.add_argument("--host", default="")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    setup("INFO")
    cfg = load()
    # Loopback by default, and the default matters as much as the config
    # value: a config written before this changed, or one missing the key,
    # used to fall through to 0.0.0.0 here.
    #
    # The engine API has no authentication on any of its routes - not one.
    # It is the thing that opens and closes positions. Listening on every
    # interface meant anyone on the same network - a guest on the office
    # wi-fi, anything else infected on the LAN - could drive it directly,
    # without a password, bypassing the desk and its login entirely.
    #
    # Nothing legitimate is lost: the only consumer is the desk backend,
    # which connects to engine.host, already 127.0.0.1. The EA ingest is a
    # separate socket on another port and already defaults to loopback.
    # Set engine.bind back to 0.0.0.0 ONLY with the engine on a different
    # machine from the desk, and firewall the port when you do - until the
    # API has authentication, that address is an open trading terminal.
    host = args.host or cfg["engine"].get("bind") or "127.0.0.1"
    port = args.port or int(cfg["engine"].get("port") or 18765)

    # ------------------------------------------------------------------
    # Claim the port BEFORE a single piece of the engine starts.
    #
    # This is the fix for the engine that went offline and online and
    # offline again, and then stopped coming back at all.
    #
    # uvicorn.run() does application startup FIRST and binds the socket
    # AFTER it (Server.startup: `await self.lifespan.startup()`, then
    # `loop.create_server(...)`). Our startup event is trader.start(),
    # which opens the EA socket, attaches to MetaTrader and starts every
    # trading loop. So a second engine launched onto a machine that
    # already had one did not politely decline: it booted the whole
    # product - several seconds of importing numpy, pandas and
    # scikit-learn, then a live MetaTrader attach - and only then
    # discovered the port was taken and died.
    #
    # That is what turned one slow moment into the reported flapping.
    # The desk's supervisor starts an engine after three missed health
    # checks; a busy engine misses them; the spare engine it launches
    # burns CPU for several seconds on a machine that was already too
    # busy to answer in time, which guarantees the next checks are
    # missed too. Five attempts later the supervisor gave up, and that
    # was the "then nothing works at all".
    #
    # Binding first inverts it. A duplicate now costs one syscall and
    # exits in milliseconds, having touched nothing: no MetaTrader
    # attach, no EA socket, no loops, no CPU. And because the socket is
    # already ours when uvicorn gets it, there is no window in between
    # for a second process to win the race.
    sock = _claim_port(host, port)
    if sock is None and not _is_aurion_engine(port):
        # Somebody else's program owns the port.
        #
        # Reported from the field on the desk's side of this: Adobe
        # Connect holds 8080 from login, and AURION refused to run
        # rather than use a different number. The engine had the same
        # flaw, with a worse ending - it exits as "an engine is already
        # running", the supervisor believes it, and the desk waits
        # forever for an engine that was never going to exist.
        #
        # So walk. The first free port above the wanted one is taken,
        # and the number is written to data/engine-port.txt, which is
        # where the desk looks. An engine that is genuinely already
        # running still wins the branch below - checked first, because
        # a duplicate must never start on another port and fight it.
        for candidate in range(port + 1, port + 1 + _PORT_WALK):
            sock = _claim_port(host, candidate)
            if sock is not None:
                sys.stderr.write(
                    f"\nAURION: port {port} is held by another program - "
                    f"the engine is using {candidate} instead.\n\n"
                )
                port = candidate
                break

    if sock is None:
        sys.stderr.write(
            f"\nAURION: an engine is already listening on {host}:{port}.\n"
            "This one is stopping so it cannot fight the one that is running.\n\n"
        )
        # A distinct code, so that "an engine was already running"
        # (which is fine, and must never be counted as a failed start)
        # can be told from a real failure (which must). Nothing reads
        # it today - the desk's supervisor spawns detached and decides
        # by asking the port directly, which works for engines it did
        # not start - but a launcher or an installer that waits on this
        # process needs the distinction available, and inventing it
        # later would mean changing an exit code that by then has
        # callers.
        raise SystemExit(_EXIT_PORT_BUSY)

    # Only now - holding the port, certain we are the engine - is it
    # worth paying for the heavy imports. A duplicate used to spend
    # several seconds here, on a machine that was already too busy, to
    # find out it was not needed.
    try:
        import numpy  # noqa: F401
    except RuntimeError as exc:
        if "X86_V2" in str(exc) or "baseline optimizations" in str(exc):
            _die_numpy()
        raise
    import uvicorn

    _publish_port(port)

    try:
        config = uvicorn.Config(
            "aurion.api.server:app", host=host, port=port, reload=False, log_level="info"
        )
        uvicorn.Server(config).run(sockets=[sock])
    except RuntimeError as exc:
        if "X86_V2" in str(exc) or "baseline optimizations" in str(exc):
            _die_numpy()
        raise


if __name__ == "__main__":
    main()
