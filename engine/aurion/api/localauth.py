"""The shared secret that lets the desk, and only the desk, drive the engine.

Every one of the engine's routes was open to whatever could reach the port.
Binding to 127.0.0.1 narrows "whatever" to this machine, and that is worth
having, but it is not an answer on its own: a trader's desktop runs a
browser, and any page in it can issue cross-site POSTs to a loopback port.
``/v1/order``, ``/v1/kill``, ``/v1/flatten``, ``/v1/factory-reset`` and
``/v1/config`` are all one such request away. The CORS policy does not help
here — the browser will refuse to let the page *read* the reply, but the
request has already arrived and the order has already been placed.

So the engine issues itself a secret at boot and the desk proves it can read
it. The proof of locality is filesystem access, which is exactly the property
a loopback-only service wants and exactly the one a remote page cannot forge.

Where it lives: ``data/engine.token``.  ``data/`` is the install's own folder —
``stage.ps1`` does not package it and the updater's ``isProtected()`` fences
it — so the secret survives an update and is never shipped to anyone. It is
written ``0600`` where the platform supports it.

How it is presented:

* HTTP: ``X-Aurion-Token: <token>`` or ``Authorization: Bearer <token>``
* WebSocket only: ``?token=<token>`` — browsers cannot set WebSocket headers

The token must not be accepted from an HTTP URL. Query strings are routinely
saved in browser history, copied into diagnostics and reverse-proxy logs, and
can be forwarded in a Referer header. The stream is the narrow exception:
the browser WebSocket API has no way to attach a request header, so its route
opts in explicitly below.

What is deliberately left open:

* ``/health`` and ``/`` — liveness. They carry no account data and the desk
  needs them to answer before it has read anything.
* ``/v1/ea/ingest`` — the MetaTrader expert posts here over WebRequest and has
  no way to read a file from the install. It stays loopback-only.

Set ``AURION_ENGINE_TOKEN`` to pin a token instead of using the file, and
``AURION_ENGINE_AUTH=off`` to disable the check (for a harness; it is logged
loudly, because an engine running that way is an engine anything can drive).
"""

from __future__ import annotations

import hmac
import os
import secrets
import stat
from pathlib import Path

from ..config import ROOT
from ..util.log import get as get_log

log = get_log("api.auth")

TOKEN_FILE = ROOT / "data" / "engine.token"

#: Paths that answer without a token. Exact matches only — a prefix rule here
#: would be a way in ("/health/../v1/kill" is not a thing FastAPI routes, but
#: an allowlist that compares prefixes invites the next person to add one).
OPEN_PATHS = frozenset({"/", "/health", "/v1/ea/ingest"})

_cached: str | None = None


def _env_token() -> str:
    return (os.environ.get("AURION_ENGINE_TOKEN") or "").strip()


def auth_disabled() -> bool:
    return (os.environ.get("AURION_ENGINE_AUTH") or "").strip().lower() in {
        "off", "0", "false", "no",
    }


def _read_file() -> str:
    try:
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    except Exception:
        return ""


def _write_file(token: str) -> bool:
    try:
        TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        TOKEN_FILE.write_text(token + "\n", encoding="utf-8")
        try:
            TOKEN_FILE.chmod(stat.S_IRUSR | stat.S_IWUSR)
        except Exception:
            # Windows ACLs are not POSIX modes; the file is still inside the
            # user's own install folder. Not fatal.
            pass
        return True
    except Exception:
        log.exception("could not write %s", TOKEN_FILE)
        return False


def token() -> str:
    """The token this engine expects, creating one on first use.

    Cached, because it is checked on every request. The environment always
    wins and is never cached over, so a harness that sets it gets it.
    """
    global _cached
    env = _env_token()
    if env:
        return env
    if _cached:
        return _cached
    existing = _read_file()
    if existing:
        _cached = existing
        return _cached
    fresh = secrets.token_urlsafe(32)
    if _write_file(fresh):
        _cached = fresh
        log.info("engine access token created at %s", TOKEN_FILE)
        return _cached
    # No file and no environment: refusing every request would brick an
    # install whose data folder is not writable, so fall back to the token
    # we just generated in memory and say so. The desk cannot read it, which
    # is loud in exactly the right way.
    _cached = fresh
    log.error(
        "engine access token could not be persisted to %s; the desk will not "
        "be able to authenticate until that path is writable", TOKEN_FILE,
    )
    return _cached


def presented(headers, query=None, *, allow_query: bool = False) -> str:
    """Return an HTTP header credential, plus an explicit WebSocket escape.

    ``allow_query`` defaults to false deliberately. Callers cannot accidentally
    make every HTTP route authenticate from a URL merely by passing a query
    object; the one browser WebSocket route must name its exception.
    """
    raw = (headers.get("x-aurion-token") or "").strip()
    if not raw:
        auth = (headers.get("authorization") or "").strip()
        if auth[:7].lower() == "bearer ":
            raw = auth[7:].strip()
    if not raw and allow_query and query is not None:
        raw = (query.get("token") or "").strip()
    return raw


def matches(candidate: str) -> bool:
    """Constant-time comparison; a length-leaking == is not needed here."""
    want = token()
    if not candidate or not want:
        return False
    return hmac.compare_digest(candidate, want)


def path_is_open(path: str) -> bool:
    return str(path or "") in OPEN_PATHS
