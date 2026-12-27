"""Where the Telegram bot token comes from.

Rule: the token is provisioned **in the source**, not through the dashboard.
The desk is a client of the bot; it never supplies the credential.  A token
typed into the UI is accepted only when no source token is present, so an
existing install keeps working while the shipped configuration stays in charge.

Lookup order (first hit wins):

1. ``AURION_TELEGRAM_TOKEN`` / ``AURION_TELEGRAM_BOT_TOKEN`` environment variable
2. ``config/telegram.token``      — plain text, one token per line (gitignored)
3. ``config/telegram.local.json`` — ``{"bot_token": "..."}``        (gitignored)
4. ``telegram.bot_token`` in ``config/aurion.json`` — legacy fallback only
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from ..config import ROOT

TOKEN_FILE = ROOT / "config" / "telegram.token"
TOKEN_JSON = ROOT / "config" / "telegram.local.json"

# A token belonging to THIS install only, and to no other.
#
# config/telegram.token is copied into the package by stage.ps1, so every
# customer of a build receives the same bot credential. Three consequences,
# and the first is the one that matters for a trading product:
#
#  1. Every desk polls getUpdates on the same bot. Telegram hands each
#     update to exactly ONE caller and the offset then acks it away, so one
#     customer's desk can consume another customer's message. A /kill that
#     is swallowed this way is never seen by the desk it was meant for, and
#     the trader has no way to tell "sent" from "acted on".
#  2. The credential is shipped to everyone, so any customer can read it out
#     of their own install and then act AS the bot towards every other
#     customer - including sending them messages that look like the product.
#  3. It cannot be rotated for one customer; it is one secret for the estate.
#
# Lives under data/ deliberately: data/ is not packaged by stage.ps1 and is
# fenced from updates by isProtected(), so an install-specific token is not
# overwritten by the next release the way a config/ file would be.
INSTALL_TOKEN_FILE = ROOT / "data" / "telegram.token"

ENV_KEYS = ("AURION_TELEGRAM_TOKEN", "AURION_TELEGRAM_BOT_TOKEN")

# Tokens are ``<bot id>:<35 chars>``.  Anything else is a typo, not a token.
MIN_LEN = 20


def _clean(value: Any) -> str:
    return str(value or "").strip()


def _looks_like_token(value: str) -> bool:
    return len(value) >= MIN_LEN and ":" in value and " " not in value


def _from_env() -> str:
    for key in ENV_KEYS:
        value = _clean(os.environ.get(key))
        if _looks_like_token(value):
            return value
    return ""


def _from_file() -> str:
    try:
        if TOKEN_FILE.exists():
            for line in TOKEN_FILE.read_text(encoding="utf-8").splitlines():
                value = _clean(line)
                if value and not value.startswith("#") and _looks_like_token(value):
                    return value
    except Exception:
        pass
    try:
        if TOKEN_JSON.exists():
            blob = json.loads(TOKEN_JSON.read_text(encoding="utf-8"))
            value = _clean(blob.get("bot_token") if isinstance(blob, dict) else "")
            if _looks_like_token(value):
                return value
    except Exception:
        pass
    return ""


def _from_install() -> str:
    """The token this install owns, if its operator has set one."""
    try:
        if INSTALL_TOKEN_FILE.exists():
            for line in INSTALL_TOKEN_FILE.read_text(encoding="utf-8").splitlines():
                value = _clean(line)
                if value and not value.startswith("#") and _looks_like_token(value):
                    return value
    except Exception:
        pass
    return ""


def install_token() -> str:
    """Token belonging to this install alone. '' when none is configured."""
    return _from_install()


def shared_token() -> str:
    """The build-wide token every copy of this build received."""
    return _from_file()


def env_token_scope() -> str:
    """Is the token in the environment this install's, or the whole fleet's?

    ``AURION_TELEGRAM_TOKEN`` is the recommended way to provision a bot,
    because the credential then never touches a file that could be packaged
    or copied. But it says nothing about **how many** desks were given that
    same value, and the two cases need opposite handling: one bot per
    install is safe, one bot across the fleet means every desk is competing
    for everyone else's messages.

    The default is ``shared``, because that is the deployment the variable
    was introduced for and because guessing wrong in that direction only
    turns protections on. Set ``AURION_TELEGRAM_TOKEN_SCOPE=install`` when
    each desk genuinely has its own bot.
    """
    raw = (os.environ.get("AURION_TELEGRAM_TOKEN_SCOPE") or "").strip().lower()
    return "install" if raw in {"install", "own", "private", "per-install"} else "shared"


def is_shared() -> bool:
    """Is the bot we are about to talk to shared with other customers?

    An install that put its own token in ``data/telegram.token`` chose that
    file for itself, so it is never sharing. An environment token is taken
    as fleet-wide unless the operator says otherwise - see
    ``env_token_scope()``. The build token is shared by definition.
    """
    if _from_install():
        return False
    if _from_env():
        return env_token_scope() != "install"
    return bool(_from_file())


def source_token() -> str:
    """Token provisioned in the source (env, this install, or the build).

    The install's own token is preferred over the one baked into the build.
    That ordering is the whole point: it is the only way a customer can get
    off the shared bot without waiting for a new release, and it is chosen
    by the person running the install, so it cannot surprise anyone who has
    not asked for it. An install that sets nothing keeps the shipped token
    and behaves exactly as before.
    """
    return _from_env() or _from_install() or _from_file()


def token_origin() -> str:
    """Where the active token came from — safe to show in the admin panel.

    Reports the file actually used, not the first one that exists, so the
    panel cannot tell someone they are on their own bot while the shared
    one is in use.
    """
    if _from_env():
        if env_token_scope() == "install":
            return "env (this install only)"
        return "env (shared with every install given this value)"
    if _from_install():
        return "file:data/telegram.token"
    if TOKEN_FILE.exists() and _from_file():
        return "file:config/telegram.token (shared with every install of this build)"
    if TOKEN_JSON.exists() and _from_file():
        return "file:config/telegram.local.json (shared with every install of this build)"
    return ""


def source_path_hint() -> str:
    """Path shown to the admin when no source token is configured yet."""
    try:
        return str(TOKEN_FILE.relative_to(ROOT)).replace("\\", "/")
    except ValueError:
        return str(TOKEN_FILE)


def install_path_hint() -> str:
    """Where to put a token that belongs to this install only."""
    try:
        return str(INSTALL_TOKEN_FILE.relative_to(ROOT)).replace("\\", "/")
    except ValueError:
        return str(INSTALL_TOKEN_FILE)


def resolve(config_token: Any = None) -> tuple[str, str]:
    """Return ``(token, origin)`` — source wins over anything the desk saved."""
    token = source_token()
    if token:
        return token, token_origin()
    legacy = _clean(config_token)
    if _looks_like_token(legacy):
        return legacy, "config:aurion.json"
    return "", ""


# ---------------------------------------------------------------------------
# Who this desk is
# ---------------------------------------------------------------------------
#
# A short, stable, human-sayable name for THIS installation.
#
# Needed as soon as more than one desk shares a bot: a trader with two
# machines, or a support conversation about "my desk", has nothing to point
# at otherwise. It appears in the pairing message and in /status, so the
# person reading Telegram can tell which machine answered.
#
# It is NOT a secret and must never be treated as one. It identifies, it does
# not authenticate - pairing does that. Printing it in a chat is fine; it is
# designed to be read aloud.
#
# Format: AUR-XXXX-XXXX from an unambiguous alphabet. 0/O, 1/I/L and 5/S are
# left out, because this string gets read over the phone.
INSTALL_ID_FILE = ROOT / "data" / "install.id"
_ID_ALPHABET = "ABCDEFGHJKMNPQRTUVWXYZ2346789"
_install_id_cache = ""


def _format_install_id(raw: bytes) -> str:
    chars = [_ID_ALPHABET[b % len(_ID_ALPHABET)] for b in raw[:8]]
    return "AUR-" + "".join(chars[:4]) + "-" + "".join(chars[4:8])


def install_id() -> str:
    """This installation's name, created once and then never changed.

    Lives in ``data/install.id`` for the same reason the bot token does:
    ``data/`` is not packaged by ``stage.ps1`` and is fenced by the updater,
    so the identity survives an update and is not cloned into every copy of
    a build the way anything under ``config/`` would be.
    """
    global _install_id_cache
    if _install_id_cache:
        return _install_id_cache
    env = (os.environ.get("AURION_INSTALL_ID") or "").strip()
    if env:
        _install_id_cache = env
        return _install_id_cache
    try:
        existing = INSTALL_ID_FILE.read_text(encoding="utf-8").strip()
        if existing:
            _install_id_cache = existing
            return _install_id_cache
    except Exception:
        pass
    import secrets as _secrets

    fresh = _format_install_id(_secrets.token_bytes(8))
    try:
        INSTALL_ID_FILE.parent.mkdir(parents=True, exist_ok=True)
        INSTALL_ID_FILE.write_text(fresh + "\n", encoding="utf-8")
    except Exception:
        # Unwritable data folder. The id then lasts for this process only,
        # which is worse than useless for support but harmless: nothing
        # authenticates with it.
        pass
    _install_id_cache = fresh
    return _install_id_cache
