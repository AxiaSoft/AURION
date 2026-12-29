"""The credential the MetaTrader expert presents, and nowhere else.

Why this is a second token and not the engine's own
---------------------------------------------------
`localauth.py` holds the desk's token in ``data/engine.token``. The expert
cannot read it: MQL5's file functions are sandboxed to the terminal's
``MQL5\\Files`` and ``Common\\Files`` folders and cannot reach into
AURION's installation. That is precisely why ``/v1/ea/ingest`` was put in
``OPEN_PATHS`` — the route had no credential the expert could produce.

So the engine produces one *for* it, in the only place both sides can
reach: the same inbox folders the bridge already writes commands into.
The expert reads ``aurion_token.txt`` beside its own command file and
presents it on every HTTP post.

What this does and does not defend
----------------------------------
It closes the **network** channel, which is the one that matters: the
desk binds ``0.0.0.0`` so a trader can reach it from a phone, and that
same bind put an unauthenticated price-injection and command-theft route
in front of every host on the network (S-006).

It does **not** defend the loopback TCP socket or the file inbox, and it
is not pretended that it does. Both are reachable only by code already
running as the trader — code that can equally read the token file sitting
in the same folder. A secret does not defend a channel it has to be
stored next to. Those two remain what they always were: trusted because
the account is trusted.
"""

from __future__ import annotations

import hmac
import os
import secrets
import stat

from ..config import DATA_DIR
from ..util.log import get

log = get("ea-token")

TOKEN_FILE = DATA_DIR / "ea.token"

#: The name the expert looks for inside its own sandbox folder.
DROP_NAME = "aurion_token.txt"

_cached: str | None = None


def _env_token() -> str:
    return (os.environ.get("AURION_EA_TOKEN") or "").strip()


def auth_disabled() -> bool:
    """Opt out, loudly and on purpose.

    An expert built before this existed cannot present a token, and a
    trader who upgrades the desk without re-copying the .mq5 would
    otherwise lose their feed with no idea why. The escape hatch is an
    environment variable so that choosing it is an act, and it is logged
    every time the route is used.
    """
    return (os.environ.get("AURION_EA_AUTH") or "").strip().lower() in {
        "off", "0", "false", "no",
    }


def _read_file() -> str:
    try:
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    except Exception:
        return ""


def token() -> str:
    """The token this engine expects from the expert, created on first use."""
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
    fresh = secrets.token_urlsafe(24)
    try:
        TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        TOKEN_FILE.write_text(fresh + "\n", encoding="utf-8")
        try:
            TOKEN_FILE.chmod(stat.S_IRUSR | stat.S_IWUSR)
        except Exception:
            # Windows ACLs are not POSIX modes; the file is still inside
            # the user's own data folder.
            pass
    except Exception:
        log.exception("could not write %s", TOKEN_FILE)
    _cached = fresh
    return _cached


def presented(headers, query=None) -> str:
    """Pull the token out of a request, whichever way the expert sent it.

    MQL5's WebRequest takes a headers string, so a header is the normal
    path. The query parameter is there because some MetaTrader builds
    refuse a custom header on a plain-text URL, and a post that cannot
    carry the credential is a feed that silently stops.
    """
    raw = (headers.get("x-aurion-ea-token") or "").strip()
    if not raw:
        raw = (headers.get("x-aurion-token") or "").strip()
    if not raw and query is not None:
        raw = (query.get("ea_token") or query.get("token") or "").strip()
    return raw


def matches(candidate: str) -> bool:
    want = token()
    if not candidate or not want:
        return False
    return hmac.compare_digest(candidate, want)
