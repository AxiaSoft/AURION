"""Talking to the Telegram relay instead of to Telegram.

The fleet shares one bot, and Telegram serves one update queue per bot: it
hands each message to whichever caller asks first, and that caller's offset
acknowledges it for everybody. So if every desk polls the bot directly, one
customer's desk consumes another customer's message — a ``/kill`` can be
swallowed and never reach the desk it was meant for.

The relay is the single poller. It works out which install each chat belongs
to and holds that install's messages for it alone. This module is the desk
side of that: it registers the install, tells the relay about pairing codes,
and turns the bot's Telegram calls into relay calls.

Two things the desk gains besides correct routing:

* it never needs the bot token, so the credential stops being shipped to
  customers and cannot be read out of an install;
* it only ever makes **outbound** requests, which is what makes this work on
  a trader's desktop — no inbound endpoint, no port forwarding, no webhook.

Configuration — nothing here is on by default:

* ``AURION_TELEGRAM_RELAY`` or ``telegram.relay_url`` in config: the relay's
  base URL. Empty means the desk talks to Telegram directly, exactly as
  before.
* ``data/relay.secret``: this install's password to the relay, generated on
  first use. Under ``data/`` so it survives updates and is not packaged.
"""

from __future__ import annotations

import os
from typing import Any

from ..config import ROOT
from ..util.log import get as get_log
from . import secret as tgsecret

log = get_log("telegram.relay")

SECRET_FILE = ROOT / "data" / "relay.secret"
#: Slightly under the relay's own hold, so the desk times out first and
#: reconnects, rather than both ends waiting on each other.
POLL_TIMEOUT_S = 35.0

_secret_cache = ""


def relay_url() -> str:
    raw = (os.environ.get("AURION_TELEGRAM_RELAY") or "").strip()
    if not raw:
        try:
            from ..config import load

            raw = str(((load() or {}).get("telegram") or {}).get("relay_url") or "").strip()
        except Exception:
            raw = ""
    return raw.rstrip("/")


def enabled() -> bool:
    return bool(relay_url())


def install_secret() -> str:
    """This install's password to the relay, created once.

    Not derived from the install id: the id is printed in chats and read
    aloud over the phone, so anything computed from it would be a password
    the customer has already given away.
    """
    global _secret_cache
    if _secret_cache:
        return _secret_cache
    env = (os.environ.get("AURION_TELEGRAM_RELAY_SECRET") or "").strip()
    if env:
        _secret_cache = env
        return _secret_cache
    try:
        existing = SECRET_FILE.read_text(encoding="utf-8").strip()
        if len(existing) >= 32:
            _secret_cache = existing
            return _secret_cache
    except Exception:
        pass
    import secrets as _secrets

    fresh = _secrets.token_urlsafe(32)
    try:
        SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
        SECRET_FILE.write_text(fresh + "\n", encoding="utf-8")
        try:
            SECRET_FILE.chmod(0o600)
        except Exception:
            pass
    except Exception:
        log.error(
            "could not write %s; this desk will have to re-register with the "
            "relay on every restart, and the first registration wins", SECRET_FILE,
        )
    _secret_cache = fresh
    return _secret_cache


def _headers() -> dict[str, str]:
    return {"content-type": "application/json", "x-install-secret": install_secret()}


async def _post(client: Any, path: str, body: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
    url = f"{relay_url()}{path}"
    try:
        kwargs: dict[str, Any] = {"json": body, "headers": _headers()}
        if timeout is not None:
            kwargs["timeout"] = timeout
        res = await client.post(url, **kwargs)
        data = res.json()
        if not isinstance(data, dict):
            return {"ok": False, "error": "bad_response"}
        return data
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


async def register(client: Any) -> dict[str, Any]:
    """Claim this install id at the relay. First registration wins.

    A repeat with the same secret is a no-op, so this is safe to call on
    every start — which it is, because a relay can be rebuilt or moved.
    """
    return await _post(client, "/api/tg/register", {
        "install_id": tgsecret.install_id(),
        "secret": install_secret(),
    })


async def announce_code(client: Any, code: str, ttl_s: float) -> dict[str, Any]:
    """Tell the relay which install a pairing code belongs to.

    Without this the relay has no way to answer "whose /start was that?",
    and pairing is the one moment when a chat has no owner yet.
    """
    return await _post(client, "/api/tg/pair", {
        "install_id": tgsecret.install_id(),
        "code": str(code),
        "ttl_ms": int(max(1.0, ttl_s) * 1000),
    })


async def call(client: Any, method: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """Make a bot call through the relay, in this install's name.

    The relay refuses to send to a chat that is not bound to this install,
    so a desk cannot reach another customer's chat even though the bot is
    shared. That check is what makes a relay better than the shared token
    rather than merely different.
    """
    timeout = POLL_TIMEOUT_S if method == "getUpdates" else None
    return await _post(client, "/api/tg/call", {
        "install_id": tgsecret.install_id(),
        "method": str(method),
        "payload": payload or {},
    }, timeout=timeout)
