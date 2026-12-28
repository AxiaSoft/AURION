from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import platform
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from ..config import DATA_DIR, ROOT, load
from .ed25519 import sign as _ed_sign
from .ed25519 import verify as _ed_verify
from .material import ED25519_PUBLIC_HEX, ISSUER, PRODUCT

# freemium = no key yet / key expired. Everything above that line is premium.
PLANS: dict[str, dict[str, Any]] = {
    "freemium": {"days": 0, "bot_limit": None, "label": "freemium", "months": 0},
    "trial": {"days": 0, "bot_limit": None, "label": "freemium", "months": 0},
    "m1": {"days": 30, "bot_limit": None, "label": "1 month", "months": 1},
    "m3": {"days": 90, "bot_limit": None, "label": "3 months", "months": 3},
    "m6": {"days": 180, "bot_limit": None, "label": "6 months", "months": 6},
    "y1": {"days": 365, "bot_limit": None, "label": "12 months", "months": 12},
    "developer": {"days": 0, "bot_limit": None, "label": "developer", "months": 0},
}
PAID_PLANS = ("m1", "m3", "m6", "y1")

# Features locked in freemium mode (server-side enforced).
#
# "themes" is the one presentation-only entry: there is no engine endpoint to
# guard, so it is enforced in the desk. It lives here anyway so that the whole
# premium surface is described in a single list and the upgrade screen can read
# it from the same snapshot as everything else.
FREEMIUM_LOCKED = (
    "prop",
    "scalping",
    "strategy_upload",
    # A custom indicator is the trader's own code on the same terms as a
    # custom strategy, so it sits behind the same line.
    "indicator_upload",
    "telegram",
    "news",
    "chart_signals",
    "volume_mode",
    "themes",
)

# Freemium auto-trade allowance: N robot trades per rolling window, then the
# window locks and auto-resets after the cooldown.
FREE_BOT_LIMIT = 3
FREE_BOT_WINDOW_SEC = 5 * 3600
FREE_BOT_WINDOW_HOURS = 5

# Heartbeat cadence: at most one report per 12h (plus one on engine boot).
HEARTBEAT_MIN_INTERVAL_SEC = 12 * 3600

#: How long a paid install may go without reaching the key server before
#: premium is suspended. **0 disables the check**, and 0 is the default, so
#: nothing changes for any existing install until an owner sets a number.
#:
#: Why it is not simply switched on: a revoked or refunded key only stops
#: working when a heartbeat reports it, and an install that never reaches the
#: network never hears. But a trader on a VPS with the key server firewalled
#: off, or an offline activation, is a legitimate customer - and how many days
#: of that are acceptable is a commercial decision about the product, not a
#: security constant. Set ``license.offline_grace_days`` in config, or
#: ``AURION_LICENSE_OFFLINE_GRACE_DAYS`` in the environment.
OFFLINE_GRACE_DAYS_DEFAULT = 0

log = logging.getLogger(__name__)

DIR = DATA_DIR / "license"
STATE = DIR / "state.json"
USED = DIR / "used.json"
KEY_RE = re.compile(r"^(AXIA|AXI-DEV)(?:-[A-Z0-9]{2,4})+$")


def _pub() -> bytes:
    # Engine ships ONLY the Ed25519 public key (safe in a public repo).
    extra = os.environ.get("AXIASOFT_KEY_PUBLIC", "").strip()
    try:
        return bytes.fromhex(extra or ED25519_PUBLIC_HEX)
    except ValueError:
        return bytes.fromhex(ED25519_PUBLIC_HEX)


def _priv() -> bytes | None:
    # Private signing seed — owner machines only (never shipped). Minting is
    # impossible without it, even with the full client source code in hand.
    # Supports multiple env names for convenience:
    # - AXIASOFT_KEY_PRIVATE (primary, engine)
    # - AURION_KEY_PRIVATE_HEX (keyserver)
    # - AURION_KEY_PRIVATE / KEY_PRIVATE (fallbacks)
    for name in ("AXIASOFT_KEY_PRIVATE", "AURION_KEY_PRIVATE_HEX", "AURION_KEY_PRIVATE", "KEY_PRIVATE"):
        raw = os.environ.get(name, "").strip()
        if raw:
            try:
                return bytes.fromhex(raw)
            except ValueError:
                continue
    return None

def _priv_source() -> str:
    for name in ("AXIASOFT_KEY_PRIVATE", "AURION_KEY_PRIVATE_HEX", "AURION_KEY_PRIVATE", "KEY_PRIVATE"):
        if os.environ.get(name, "").strip():
            return name
    return ""


def _b32(data: bytes, n: int = 4) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    num = int.from_bytes(data, "big")
    out = []
    for _ in range(n):
        out.append(alphabet[num % 32])
        num //= 32
    return "".join(out)


def _b32dec(s: str, nbytes: int) -> bytes:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    num = 0
    for i, ch in enumerate(s):
        idx = alphabet.find(ch)
        if idx < 0:
            raise ValueError("bad base32")
        num += idx * (32**i)  # _b32 emits LSB-first
    return num.to_bytes(nbytes, "big")


#: Remembered for the life of the process.
#:
#: Without this, an install whose data directory cannot be written minted a
#: *fresh* random secret on every call - so the tag written by _sign_state
#: never matched the one _load recomputed, and a perfectly honest state.json
#: was declared tampered on every single read.
_SECRET_CACHE: bytes | None = None
#: True when the secret only lives in memory, i.e. it will not survive a
#: restart. The desk has no business claiming tamper-evidence in that state.
_SECRET_DEGRADED = False
_SECRET_WARNED = False


def _derived_secret() -> bytes:
    """The old fallback: sha256(public key + machine id).

    Kept for **verification only**. Both halves are readable on the machine -
    the public key is embedded in the shipped source and the machine id is
    computed from the machine itself - so anything that can run code here can
    recompute it, forge the tag, and edit state.json freely. As a secret it is
    not one. As a way to keep reading state written by an older build that had
    no choice but to use it, it is exactly right, which is why it is accepted
    below and then immediately re-signed with the real key.
    """
    return hashlib.sha256((_pub() + machine_id().encode())).digest()


# Why premium went away, in words a trader can act on.
_REVOKE_REASONS = {
    "install_mismatch": (
        "This licence is registered to a different AURION installation. "
        "A licence key works on one install only — if you have moved to a "
        "new machine or reinstalled, ask support to release the key."
    ),
    "revoked": "This licence key has been revoked. Contact support.",
    "expired": "This licence has expired. Renew it to restore premium.",
    "unknown_key": "The key server does not recognise this licence key.",
    "machine_mismatch": (
        "This licence is registered to a different machine. Ask support to "
        "reset the machine binding."
    ),
}


def _install_id() -> str:
    """This installation's public name, or "" if it cannot be read.

    Imported lazily and defensively: the licence must keep working on an
    install whose data folder is read-only, and a missing id simply means
    the server has nothing extra to check rather than a refusal.
    """
    try:
        from ..telegram.secret import install_id

        return str(install_id() or "")
    except Exception:
        return ""


def _local_secret() -> bytes:
    """Local HMAC secret for state.json - random 32 bytes, 0o600, per machine.
    Preserves Ed25519 license model, but makes state tampering require secret extraction."""
    global _SECRET_CACHE, _SECRET_DEGRADED, _SECRET_WARNED
    if _SECRET_CACHE is not None:
        return _SECRET_CACHE
    try:
        DIR.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(DIR, 0o700)
        except Exception:
            pass
        sec_path = DIR / "secret.key"
        if sec_path.exists():
            try:
                data = sec_path.read_bytes()
                if len(data) >= 32:
                    try:
                        os.chmod(sec_path, 0o600)
                    except Exception:
                        pass
                    return data[:32]
            except Exception:
                pass
        sec = os.urandom(32)
        try:
            tmp = sec_path.with_suffix(".key.tmp")
            tmp.write_bytes(sec)
            try:
                os.chmod(tmp, 0o600)
            except Exception:
                pass
            tmp.replace(sec_path)
            try:
                os.chmod(sec_path, 0o600)
            except Exception:
                pass
        except Exception:
            try:
                sec_path.write_bytes(sec)
            except Exception:
                pass
        if not sec_path.exists():
            # Written nowhere. Carry on with the random key for this process
            # rather than falling back to a value anyone here can recompute,
            # but say plainly that the guarantee is gone.
            _SECRET_DEGRADED = True
            if not _SECRET_WARNED:
                _SECRET_WARNED = True
                log.error(
                    "license secret could not be written to %s; state.json "
                    "tamper-evidence lasts only until this process exits",
                    sec_path,
                )
        _SECRET_CACHE = sec
        return sec
    except Exception:
        # Even the directory is unreachable. Same rule: a per-process random
        # key, never the publicly derivable one. _derived_secret() used to be
        # returned here, and because it is computable by anything running on
        # this machine the HMAC stopped being tamper-evidence at all - the
        # file said "signed" while anyone could sign it.
        _SECRET_DEGRADED = True
        if not _SECRET_WARNED:
            _SECRET_WARNED = True
            log.error(
                "license secret directory is unusable; state.json "
                "tamper-evidence lasts only until this process exits"
            )
        _SECRET_CACHE = os.urandom(32)
        return _SECRET_CACHE


def secret_is_durable() -> bool:
    """False when the HMAC key only lives in memory."""
    _local_secret()
    return not _SECRET_DEGRADED


def _mac(msg: str) -> str:
    """Tamper-evidence tag for local license state file using local secret, not public key."""
    return hmac.new(_local_secret(), msg.encode("utf-8"), hashlib.sha256).hexdigest()


def _mac_derived(msg: str) -> str:
    """The tag an older build would have produced on an unwritable install."""
    return hmac.new(_derived_secret(), msg.encode("utf-8"), hashlib.sha256).hexdigest()


def _tag(body: str) -> str:
    """Short key tag — recomputable ONLY where the private seed lives."""
    priv = _priv()
    if not priv:
        raise RuntimeError("AXIASOFT_KEY_PRIVATE is not set")
    return _b32(_ed_sign(priv, body.encode("utf-8"))[:15], 24)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    if not dt:
        return None
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def normalize_identity(raw: str) -> tuple[str, str] | None:
    s = str(raw or "").strip()
    if not s:
        return None
    compact = re.sub(r"[\s\-]", "", s)
    phone = compact
    if phone.startswith("0098"):
        phone = "+98" + phone[4:]
    if phone.startswith("98") and len(phone) == 12:
        phone = "+" + phone
    if phone.startswith("09") and len(phone) == 11 and phone.isdigit():
        return "phone", phone
    if phone.startswith("+989") and len(phone) == 13 and phone[1:].isdigit():
        return "phone", "0" + phone[3:]
    email = s.lower()
    if re.fullmatch(r"[a-z0-9._%+\-]+@gmail\.com", email) or re.fullmatch(r"[a-z0-9._%+\-]+@googlemail\.com", email):
        return "gmail", email.replace("@googlemail.com", "@gmail.com")
    return None


def _machine_id_legacy() -> str:
    # Byte-identical copy of the original formula, kept ONLY to recognize
    # activations bound before the stable-id migration (including its quirks:
    # the doubled backslashes make the MachineGuid lookup fail, and `pathlib`
    # was never imported so /etc/machine-id never contributed).
    # Never used for new bindings.
    bits = []
    try:
        # Windows MachineGuid from registry
        if platform.system() == "Windows":
            try:
                import winreg
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography") as k:
                    guid, _ = winreg.QueryValueEx(k, "MachineGuid")
                    bits.append(str(guid))
            except Exception:
                pass
            try:
                # BIOS serial via wmic
                import subprocess
                out = subprocess.check_output("wmic bios get serialnumber", shell=True, timeout=3).decode(errors="ignore")
                for line in out.splitlines():
                    s = line.strip()
                    if s and s.lower() != "serialnumber":
                        bits.append(s)
                        break
            except Exception:
                pass
    except Exception:
        pass
    try:
        import uuid as _uuid
        mac = _uuid.getnode()
        bits.append(str(mac))
    except Exception:
        pass
    try:
        # /etc/machine-id on Linux
        mid_path = pathlib.Path("/etc/machine-id")  # noqa: F821 - intentional legacy quirk (NameError -> skipped)
        if mid_path.exists():
            bits.append(mid_path.read_text().strip()[:64])
    except Exception:
        pass
    bits.extend([
        platform.node(),
        platform.system(),
        platform.machine(),
        os.environ.get("USERNAME") or os.environ.get("USER") or "",
        str(ROOT),
    ])
    # hash all
    return hashlib.sha256("|".join(bits).encode("utf-8")).hexdigest()[:32]


def _cached_node() -> str:
    # Last-resort hardware bit (only when the OS offers no stable id):
    # uuid.getnode() can vary with adapters/VPNs, so persist the first value.
    cache = DIR / "machine.id"
    try:
        if cache.exists():
            val = cache.read_text(encoding="utf-8").strip()
            if val:
                return val[:64]
    except Exception:
        pass
    try:
        import uuid as _uuid
        val = str(_uuid.getnode())
    except Exception:
        return ""
    if val:
        try:
            DIR.mkdir(parents=True, exist_ok=True)
            cache.write_text(val, encoding="utf-8")
        except Exception:
            pass
    return val


def _stable_hw() -> str:
    # OS-level stable identity: Windows MachineGuid, /etc/machine-id,
    # else the cached getnode() fallback. No wmic subprocess (it flashes a
    # console window, is slow, and BIOS serials are unstable on VMs).
    if platform.system() == "Windows":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography") as k:
                guid, _ = winreg.QueryValueEx(k, "MachineGuid")
                if str(guid or "").strip():
                    return "machineguid:" + str(guid).strip()
        except Exception:
            pass
    else:
        try:
            mid = Path("/etc/machine-id")
            if mid.exists():
                val = mid.read_text(encoding="utf-8").strip()[:64]
                if val:
                    return "machine-id:" + val
        except Exception:
            pass
    return "node:" + _cached_node()


_MACHINE_ID_CACHE: str | None = None


def machine_id() -> str:
    # Stable machine binding: OS hardware id + install path. USERNAME, MAC,
    # hostname and BIOS serial were deliberately dropped — they change on
    # run-as-admin, VPN/adapter swaps, renames and VM moves, and each change
    # silently suspended premium and forced the key to be entered again.
    global _MACHINE_ID_CACHE
    if _MACHINE_ID_CACHE:
        return _MACHINE_ID_CACHE
    bits = [_stable_hw(), platform.system(), platform.machine(), str(ROOT)]
    _MACHINE_ID_CACHE = hashlib.sha256("|".join(bits).encode("utf-8")).hexdigest()[:32]
    return _MACHINE_ID_CACHE

def key_hash(key: str) -> str:
    return hashlib.sha256(normalize_key(key).encode("utf-8")).hexdigest()


def normalize_key(key: str) -> str:
    return re.sub(r"[^A-Z0-9\-]", "", str(key or "").upper())


def mint(plan: str, note: str = "", offline: bool = False) -> str:
    """Mint a license key. Runs ONLY on the owner signing machine: without the
    AXIASOFT_KEY_PRIVATE seed there is no way to produce valid keys — that is
    the whole point of the asymmetric (Ed25519) design.

    offline=True mints an AXIO- key: the same plan, carrying a FULL Ed25519
    signature instead of a 15-byte prefix of one. A truncated signature
    cannot be verified at all — that is why ordinary customer keys need the
    key server, and why a trader on a desk with no internet could not turn
    Premium on. A full signature is checkable by anyone holding the public
    key, which every copy of AURION ships with.

    The trade is deliberate and worth stating: an AXIO key cannot be revoked
    and cannot be capped to a number of machines, because nothing it needs is
    on a server. It is the key you issue to somebody whose desk will never
    see the internet, not the default."""
    plan = str(plan or "").lower()
    if plan not in PLANS or plan == "trial":
        raise ValueError("plan must be m1, m3, m6, y1 or developer")
    if offline and plan not in PAID_PLANS:
        raise ValueError("offline keys are for paid plans: m1, m3, m6, y1")
    priv = _priv()
    if not priv:
        raise RuntimeError(
            "Private key not set - set AXIASOFT_KEY_PRIVATE or AURION_KEY_PRIVATE_HEX "
            "(64 hex chars) in env. Keys can only be minted on the owner signing machine."
        )
    nonce = os.urandom(8).hex().upper()
    body = f"{PRODUCT}|{plan}|{nonce}"
    if plan == "developer":
        # Owner key: FULL Ed25519 signature — self-verifying offline anywhere
        # with only the public key (leak-proof authenticity). 103 base32 chars.
        sig = _b32(_ed_sign(priv, body.encode("utf-8")), 103)
        sgroups = [sig[i : i + 4] for i in range(0, len(sig), 4)]
        groups = [nonce[:4], nonce[4:8], nonce[8:12], nonce[12:16]] + sgroups
        return "AXI-DEV-" + "-".join(groups)
    if offline:
        sig = _b32(_ed_sign(priv, body.encode("utf-8")), 103)
        sgroups = [sig[i : i + 4] for i in range(0, len(sig), 4)]
        groups = [plan.upper(), nonce[:4], nonce[4:8], nonce[8:12], nonce[12:16]] + sgroups
        return "AXIO-" + "-".join(groups)

    sig = _b32(_ed_sign(priv, body.encode("utf-8"))[:15], 24)
    sgroups = [sig[i : i + 4] for i in range(0, 24, 4)]
    groups = [plan.upper(), nonce[:4], nonce[4:8], nonce[8:12], nonce[12:16]] + sgroups
    return "AXIA-" + "-".join(groups)


def decode_key(key: str) -> dict[str, Any] | None:
    """Parse a key. Developer keys are fully VERIFIED here (Ed25519 + public
    key — unforgeable offline). Customer keys carry a short tag that only the
    key server (private-seed holder) can recompute, so the client just parses
    them and the online activation verdict is the authenticity proof."""
    k = normalize_key(key)
    parts = k.split("-")
    if k.startswith("AXI-DEV-"):
        plan = "developer"
        rest = parts[2:]
        if len(rest) != 30:
            return None
        nonce = "".join(rest[:4])
        sig_s = "".join(rest[4:])
        if len(sig_s) != 103:
            return None
        try:
            raw_sig = _b32dec(sig_s, 64)
        except (ValueError, OverflowError):
            return None
        body = f"{PRODUCT}|{plan}|{nonce}"
        if not _ed_verify(raw_sig, body.encode("utf-8"), _pub()):
            return None
        return {"plan": plan, "nonce": nonce, "key": k, "verified": True}
    if k.startswith("AXIO-"):
        # Offline customer key: same body as every other key, but carrying
        # the whole signature, so this verdict is final and needs nothing
        # else. No server, no clock skew, no "internet_required".
        if len(parts) != 32:
            return None
        plan = parts[1].lower()
        if plan not in PAID_PLANS:
            return None
        rest = parts[2:]
        nonce = "".join(rest[:4])
        sig_s = "".join(rest[4:])
        if len(nonce) != 16 or len(sig_s) != 103:
            return None
        try:
            raw_sig = _b32dec(sig_s, 64)
        except (ValueError, OverflowError):
            return None
        body = f"{PRODUCT}|{plan}|{nonce}"
        if not _ed_verify(raw_sig, body.encode("utf-8"), _pub()):
            return None
        return {"plan": plan, "nonce": nonce, "key": k, "verified": True, "offline": True}
    if k.startswith("AXIA-"):
        if len(parts) != 12:
            return None
        tag = parts[1].lower()
        if tag not in PLANS:
            return None
        plan = tag
        rest = parts[2:]
        nonce = "".join(rest[:4])
        if len(nonce) != 16 or len("".join(rest[4:])) != 24:
            return None
        return {"plan": plan, "nonce": nonce, "key": k, "verified": False}
    return None


class Guard:
    def __init__(self) -> None:
        DIR.mkdir(parents=True, exist_ok=True)
        self.state = self._load()

    def _empty(self) -> dict[str, Any]:
        return {
            "plan": "freemium",
            "identity": "",
            "activated": None,
            "expires": None,
            "key_hash": "",
            "machine": machine_id(),
            "bot_trades": 0,
            "last_seen": _iso(_now()),
            "issuer": ISSUER,
            "product": PRODUCT,
        }

    def _sign_state(self, st: dict[str, Any]) -> str:
        payload = json.dumps(
            {k: st.get(k) for k in ("plan", "identity", "activated", "expires", "key_hash", "machine", "bot_trades")},
            sort_keys=True,
            separators=(",", ":"),
        )
        return _mac(payload)

    def _load(self) -> dict[str, Any]:
        if not STATE.exists():
            st = self._empty()
            self._write(st)
            return st
        try:
            raw = STATE.read_text(encoding="utf-8")
            if len(raw) > 1024*1024:
                return self._empty()
            st = json.loads(raw)
        except Exception:
            return self._empty()
        sig = str(st.pop("signature", "") or "")
        # verify with local secret (not public)
        if sig and not hmac.compare_digest(sig, self._sign_state(st)):
            # Before calling it tampered, ask whether an OLDER build wrote it.
            #
            # That build fell back to sha256(public key + machine id) whenever
            # secret.key could not be written, so a genuine state.json on such
            # an install carries that tag and nothing else. Refusing it would
            # wipe a paid activation on upgrade. It is accepted once, here,
            # and the write below re-signs it with the real key - after which
            # the weak tag is never produced or accepted for that file again.
            payload = json.dumps(
                {k: st.get(k) for k in ("plan", "identity", "activated", "expires",
                                        "key_hash", "machine", "bot_trades")},
                sort_keys=True,
                separators=(",", ":"),
            )
            legacy_ok = False
            try:
                legacy_ok = hmac.compare_digest(sig, _mac_derived(payload))
            except Exception:
                legacy_ok = False
            if legacy_ok:
                st["secret_migrated"] = True
                log.info("license state re-signed with the per-machine secret key")
            else:
                st = self._empty()
                st["tampered"] = True
                st["tamper_time"] = _iso(_now())
        last = parse_iso(st.get("last_seen"))
        now = _now()
        if last and last - now > timedelta(hours=12):
            st["clock_rollback"] = True
            # enforce: if rollback >12h, clear premium until heartbeat clears it
            # keep plan but premium_active will check flag
        bound = str(st.get("machine") or "").strip()
        if bound and bound != machine_id():
            # Activation bound with the pre-migration formula? Adopt the
            # stable id so the key stays valid across restarts. Otherwise
            # this is a genuine other-machine/other-install state.
            try:
                legacy = _machine_id_legacy()
            except Exception:
                legacy = ""
            if legacy and hmac.compare_digest(bound, legacy):
                st["machine"] = machine_id()
                st["machine_migrated"] = True
                log.info("license machine id migrated to the stable formula; activation kept")
            else:
                st["machine_mismatch"] = True
                log.warning("license is bound to another machine/install; premium suspended until re-activation")
        else:
            st.pop("machine_mismatch", None)
        st["last_seen"] = _iso(now)
        st["machine_now"] = machine_id()
        self._write(st)
        return st

    def _write(self, st: dict[str, Any]) -> None:
        blob = dict(st)
        blob.pop("machine_now", None)
        # A note about THIS load, not a property of the licence. Persisting it
        # would make every later read look like a fresh migration.
        blob.pop("secret_migrated", None)
        blob["signature"] = self._sign_state(blob)
        tmp = STATE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(blob, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            import os
            os.chmod(tmp, 0o600)
        except Exception:
            pass
        tmp.replace(STATE)
        try:
            import os
            os.chmod(STATE, 0o600)
            os.chmod(DIR, 0o700)
        except Exception:
            pass
        self.state = st

    def _used(self) -> dict[str, Any]:
        if not USED.exists():
            return {"keys": {}}
        try:
            return json.loads(USED.read_text(encoding="utf-8"))
        except Exception:
            return {"keys": {}}

    def _mark_used(self, key: str, identity: str, plan: str) -> None:
        db = self._used()
        db.setdefault("keys", {})
        db["keys"][key_hash(key)] = {
            "used": _iso(_now()),
            "identity": identity,
            "plan": plan,
            "machine": machine_id(),
        }
        USED.write_text(json.dumps(db, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            import os
            os.chmod(USED, 0o600)
            os.chmod(DIR, 0o700)
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Freemium / premium state
    # ------------------------------------------------------------------
    def _is_paid_plan(self) -> bool:
        return str(self.state.get("plan") or "") in set(PAID_PLANS) | {"developer"}

    def expired(self) -> bool:
        plan = str(self.state.get("plan") or "")
        if plan in {"", "freemium", "trial", "developer"}:
            return False
        exp = parse_iso(self.state.get("expires"))
        return bool(exp) and exp <= _now()

    def offline_grace_days(self) -> int:
        """0 means the staleness check is off. Never negative."""
        raw = os.environ.get("AURION_LICENSE_OFFLINE_GRACE_DAYS", "").strip()
        if not raw:
            try:
                raw = str(((load() or {}).get("license") or {}).get("offline_grace_days") or "")
            except Exception:
                raw = ""
        try:
            days = int(float(raw)) if raw else OFFLINE_GRACE_DAYS_DEFAULT
        except (TypeError, ValueError):
            days = OFFLINE_GRACE_DAYS_DEFAULT
        return days if days > 0 else 0

    def heartbeat_age_days(self) -> float | None:
        """Days since this install last proved itself to the key server.

        Falls back to the activation date, because an install that has never
        heartbeated at all is the case the check most needs to cover - using
        last_heartbeat alone would make "never contacted anyone" the safest
        state to be in. None when there is no date to measure from.
        """
        when = parse_iso(self.state.get("last_heartbeat")) or parse_iso(self.state.get("activated"))
        if not when:
            return None
        delta = (_now() - when).total_seconds()
        return max(0.0, delta / 86400.0)

    def heartbeat_stale(self) -> bool:
        grace = self.offline_grace_days()
        if not grace:
            return False
        age = self.heartbeat_age_days()
        if age is None:
            # Paid, but no activation date and no heartbeat to judge by.
            # Suspending on no evidence would punish a state we cannot read,
            # so this is not stale.
            return False
        return age > grace

    def premium_active(self) -> bool:
        if not self._is_paid_plan():
            return False
        if self.state.get("remote_revoked"):
            return False
        if self.state.get("tampered"):
            return False
        if self.state.get("clock_rollback"):
            # clock rollback detected - require successful heartbeat to clear
            return False
        bound = str(self.state.get("machine") or "").strip()
        if bound and bound != machine_id():
            return False
        if str(self.state.get("plan")) == "developer":
            return True
        if self.heartbeat_stale():
            # Off unless an owner sets license.offline_grace_days. A single
            # successful heartbeat clears it, because last_heartbeat moves.
            return False
        return not self.expired()

    def feature(self, name: str) -> bool:
        if name not in FREEMIUM_LOCKED:
            return True
        return self.premium_active()

    def features(self) -> dict[str, bool]:
        premium = self.premium_active()
        return {name: premium for name in FREEMIUM_LOCKED}

    def license_urls(self) -> dict[str, str]:
        try:
            cfg = load()
            lic = cfg.get("license") or {}
        except Exception:
            lic = {}
        server = os.environ.get("AURION_KEYSERVER_URL", "").strip() or str(lic.get("keyserver_url") or "").strip()
        store = os.environ.get("AURION_STORE_URL", "").strip() or str(lic.get("store_url") or "").strip() or server
        return {"keyserver_url": server.rstrip("/"), "store_url": store.rstrip("/")}

    def public(self) -> dict[str, Any]:
        now = _now()
        plan = str(self.state.get("plan") or "freemium")
        if plan == "trial":
            plan = "freemium"
        exp_dt = parse_iso(self.state.get("expires"))
        expired = self.expired()
        premium = self.premium_active()
        account_type = "premium" if premium else "freemium"
        days_left = None
        hours_left = None
        if exp_dt and plan not in {"freemium", "developer"}:
            delta = exp_dt - now
            days_left = max(0, delta.days)
            hours_left = max(0, int(delta.total_seconds() // 3600))
        return {
            "issuer": ISSUER,
            "product": PRODUCT,
            "plan": plan,
            "plan_label": PLANS.get(plan, PLANS["freemium"])["label"],
            "months": PLANS.get(plan, {}).get("months") or 0,
            "account_type": account_type,
            "premium": premium,
            "paid": premium,
            "identity": str(self.state.get("identity") or ""),
            "activated": self.state.get("activated"),
            "expires": self.state.get("expires"),
            "days_left": days_left,
            "hours_left": hours_left,
            "expired": expired,
            "trial": not premium,
            "developer": plan == "developer",
            "bot_trades": int(self.state.get("bot_trades") or 0),
            "bot_limit": (self.bot_usage().get("limit")),
            "bot_remaining": (self.bot_usage().get("left")),
            "bot_ok": bool(self.bot_usage().get("ok")),
            "bot_lock_until": (
                datetime.fromtimestamp(float(self.bot_usage()["lock_until"]), tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z")
                if self.bot_usage().get("lock_until")
                else None
            ),
            "bot_window_hours": FREE_BOT_WINDOW_HOURS,
            "machine_ok": str(self.state.get("machine") or "") == machine_id(),
            "remote_revoked": self.state.get("remote_revoked") or "",
            "revoked_reason": self.state.get("revoked_reason") or "",
            "last_heartbeat": self.state.get("last_heartbeat") or "",
            # So the desk can warn a trader BEFORE the grace runs out rather
            # than greeting them with a dead premium one morning.
            "offline_grace_days": self.offline_grace_days(),
            "heartbeat_age_days": self.heartbeat_age_days(),
            "heartbeat_stale": self.heartbeat_stale(),
            "tampered": bool(self.state.get("tampered")),
            "clock_rollback": bool(self.state.get("clock_rollback")),
            "features": self.features(),
            "locked": [k for k, v in self.features().items() if not v],
            "keyserver_url": self.license_urls().get("keyserver_url") or "",
            "store_url": self.license_urls().get("store_url") or "",
            "plans": {k: {"days": v["days"], "label": v["label"], "months": v.get("months") or 0} for k, v in PLANS.items() if k in PAID_PLANS},
        }

    def bot_usage(self) -> dict[str, Any]:
        """Freemium auto-trade window state; premium is unlimited."""
        if self.premium_active():
            return {"premium": True, "ok": True, "limit": None, "used": 0, "left": None, "lock_until": None}
        now = time.time()
        lock_until = float(self.state.get("bot_lock_until") or 0)
        if lock_until and now >= lock_until:
            # Window expired -> fresh allowance.
            self.state["bot_window_count"] = 0
            self.state["bot_lock_until"] = 0
            lock_until = 0
            self._write(self.state)
        used = int(self.state.get("bot_window_count") or 0)
        left = max(0, FREE_BOT_LIMIT - used)
        locked = bool(lock_until) and now < lock_until
        return {
            "premium": False,
            "ok": (not locked) and left > 0,
            "limit": FREE_BOT_LIMIT,
            "used": used,
            "left": 0 if locked else left,
            "lock_until": lock_until or None,
        }

    def allow_bot_entry(self) -> dict[str, Any]:
        usage = self.bot_usage()
        if usage["ok"]:
            return {"ok": True, "license": self.public()}
        until = usage.get("lock_until")
        return {
            "ok": False,
            "error": "freemium_trade_limit",
            "license": self.public(),
            "limit": FREE_BOT_LIMIT,
            "limit_until": datetime.fromtimestamp(float(until or time.time()), tz=timezone.utc).isoformat().replace("+00:00", "Z"),
            "window_hours": FREE_BOT_WINDOW_HOURS,
        }

    def note_bot_fill(self) -> None:
        self.state["bot_trades"] = int(self.state.get("bot_trades") or 0) + 1
        if not self.premium_active():
            count = int(self.state.get("bot_window_count") or 0) + 1
            self.state["bot_window_count"] = count
            if count >= FREE_BOT_LIMIT:
                self.state["bot_lock_until"] = time.time() + FREE_BOT_WINDOW_SEC
        self._write(self.state)

    def bind_identity(self, identity: str) -> None:
        ident = normalize_identity(identity)
        value = ident[1] if ident else str(identity or "").strip().lower()
        if value and not self.state.get("identity"):
            self.state["identity"] = value
            self._write(self.state)

    def heartbeat(self, force: bool = False) -> dict[str, Any]:
        """Report 'this key lives on this machine' to the key server with TLS verification."""
        skipped = {"ok": True, "skipped": True}
        if not self._is_paid_plan():
            return skipped
        bound = str(self.state.get("machine") or "").strip()
        if bound and bound != machine_id():
            return skipped
        if str(self.state.get("plan")) != "developer" and self.expired():
            return skipped
        # Clock rollback enforcement: if rollback detected, force freemium until heartbeat ok
        if self.state.get("clock_rollback") and not force:
            # allow heartbeat to try to clear, but premium is blocked in premium_active via flag
            pass
        server = self.license_urls().get("keyserver_url") or ""
        kh = str(self.state.get("key_hash") or "")
        if not server or not kh:
            return skipped
        last = parse_iso(self.state.get("last_heartbeat"))
        if not force and last and (_now() - last).total_seconds() < HEARTBEAT_MIN_INTERVAL_SEC:
            return skipped
        import urllib.request
        import ssl
        body = json.dumps(
            {
                "key_hash": kh,
                "machine": machine_id(),
                # The desk's own name for itself, sent alongside the hardware
                # fingerprint rather than instead of it. The two fail in
                # opposite directions: the machine id moves when a customer
                # changes a disk, and the install id travels if somebody
                # copies the whole folder. Requiring both means neither
                # failure alone hands out a free seat - and this is the call
                # that runs forever, so a copied licence is caught here
                # within a heartbeat rather than never.
                "install_id": _install_id(),
                "plan": str(self.state.get("plan") or ""),
                "product": PRODUCT,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            server + "/api/desk/heartbeat",
            data=body,
            headers={"content-type": "application/json"},
            method="POST",
        )
        try:
            ctx = ssl.create_default_context()
            # enforce TLS verification
            with urllib.request.urlopen(req, timeout=8, context=ctx) as res:
                payload = json.loads(res.read().decode("utf-8") or "{}")
        except Exception as exc:
            return {"ok": True, "skipped": True, "detail": str(exc)}
        self.state["last_heartbeat"] = _iso(_now())
        # clear rollback flag on successful heartbeat (time is now trusted)
        self.state.pop("clock_rollback", None)
        if payload.get("ok"):
            self.state.pop("remote_revoked", None)
            self.state.pop("revoked_reason", None)
            self._write(self.state)
            return {"ok": True}
        code = str(payload.get("error") or "unknown")
        self.state["remote_revoked"] = f"{code} @ {self.state['last_heartbeat']}"
        # A revoked key and a copied install are different accidents and need
        # different answers from the trader. "install_mismatch" on its own
        # reads like a bug report; said plainly it tells them what to do.
        self.state["revoked_reason"] = _REVOKE_REASONS.get(code, "")
        self._write(self.state)
        return {"ok": False, "error": self.state["remote_revoked"]}

    def _consume_online(self, key: str) -> dict[str, Any] | None:
        """Ask the key server to consume the key with TLS verification."""
        import urllib.request
        import ssl
        server = self.license_urls().get("keyserver_url") or ""
        if not server:
            return None
        body = json.dumps({
            "key": key,
            "machine": machine_id(),
            "install_id": _install_id(),
            "product": PRODUCT,
        }).encode("utf-8")
        req = urllib.request.Request(
            server + "/api/desk/activate",
            data=body,
            headers={"content-type": "application/json"},
            method="POST",
        )
        ctx = ssl.create_default_context()
        with urllib.request.urlopen(req, timeout=12, context=ctx) as res:
            return json.loads(res.read().decode("utf-8") or "{}")

    def activate(self, key: str, identity: str) -> dict[str, Any]:
        ident = normalize_identity(identity)
        who = ident[1] if ident else str(identity or "").strip().lower()
        parsed = decode_key(key)
        if not parsed:
            return {"ok": False, "error": "invalid_key"}
        parsed_key = parsed["key"]
        plan = parsed["plan"]
        is_dev = plan == "developer"
        kh = key_hash(parsed_key)
        used = self._used().get("keys") or {}
        if kh in used and not is_dev:
            return {"ok": False, "error": "key_used"}

        expires = None
        activated_iso = None

        if parsed.get("offline"):
            # Nothing to ask anyone. The signature over PRODUCT|plan|nonce
            # was checked against the bundled public key in decode_key, and
            # that is the entire proof of authenticity - the same proof the
            # owner key has always relied on.
            #
            # The term comes from the plan, as it always has: PLANS[plan]
            # already carries the day count the rest of the code expects,
            # and public() already turns an expiry into days_left. There is
            # no new clock here, only one that finally gets wound up without
            # a server.
            days = int(PLANS.get(plan, {}).get("days") or 0)
            now = _now()
            activated_iso = _iso(now)
            expires = now + timedelta(days=days) if days > 0 else None

            self._mark_used(parsed_key, who, plan)
            self.state = {
                "plan": plan,
                "identity": who,
                "activated": activated_iso,
                "expires": _iso(expires),
                "key_hash": kh,
                "machine": machine_id(),
                "bot_trades": 0,
                "last_seen": _iso(now),
                "issuer": ISSUER,
                "product": PRODUCT,
                "offline": True,
            }
            self._write(self.state)
            return {"ok": True, "license": self.public()}

        if is_dev:
            # Owner key (AXI-DEV-…, full Ed25519 — already signature-verified
            # locally with the public key). When a key server is reachable it
            # also REGISTERS there: machine cap + one-click revocation, so a
            # leaked owner key can be killed without rotating anything.
            # The owner key is Ed25519-signed and was verified locally in
            # decode_key, so the server call is a courtesy: it registers the
            # machine and makes one-click revocation possible. It was being
            # treated as mandatory, which meant the one key that provably
            # does not need the internet was the one refusing to work
            # without it.
            verdict = None
            try:
                verdict = self._consume_online(parsed_key)
            except Exception:
                verdict = None
            if verdict is not None:
                if not verdict.get("ok"):
                    return {"ok": False, "error": str(verdict.get("error") or "activation_failed")}
                activated_iso = str(verdict.get("activated_at") or _iso(_now()))
            else:
                activated_iso = _iso(_now())
        else:
            try:
                verdict = self._consume_online(parsed_key)
            except Exception as exc:
                log_warning = str(exc)
                return {"ok": False, "error": "internet_required", "detail": log_warning}
            if verdict is None:
                # Customer keys carry a short tag that only the key server can
                # recompute (private seed). Without the server there is no
                # legitimate way to check authenticity — refuse offline use.
                return {"ok": False, "error": "internet_required"}
            if not verdict.get("ok"):
                out = {"ok": False, "error": str(verdict.get("error") or "activation_failed")}
                if verdict.get("recover"):
                    out["recover"] = True
                return out
            plan = str(verdict.get("plan") or plan)
            activated_iso = str(verdict.get("activated_at") or _iso(_now()))
            expires = parse_iso(str(verdict.get("expires_at") or ""))
        self._mark_used(parsed_key, who, plan)
        self.state = {
            "plan": plan,
            "identity": who,
            "activated": activated_iso,
            "expires": _iso(expires),
            "key_hash": kh,
            "machine": machine_id(),
            "bot_trades": 0,
            "last_seen": _iso(_now()),
            "issuer": ISSUER,
            "product": PRODUCT,
        }
        self._write(self.state)
        return {"ok": True, "license": self.public()}


if __name__ == "__main__":  # CLI key mint:  python -m aurion.license.guard <plan> [note] [--offline]
    import sys

    _args = [a for a in sys.argv[1:] if a != "--offline"]
    _offline = "--offline" in sys.argv
    _plan = str(_args[0] if _args else "developer").lower()
    _note = str(_args[1] if len(_args) > 1 else "cli")
    try:
        key = mint(_plan, _note, offline=_offline)
        src = _priv_source()
        print(key)
        if src:
            kind = "offline (AXIO)" if _offline else "online (AXIA/AXI-DEV)"
            print(f"# minted via {src} plan={_plan} note={_note} kind={kind}", file=sys.stderr)
        if _offline:
            print(
                "# this key activates with no internet and CANNOT be revoked "
                "or machine-capped - issue it only to a desk that will never "
                "be online",
                file=sys.stderr,
            )
    except ValueError as exc:
        print(f"error: {exc}  (plans: m1, m3, m6, y1, developer)", file=sys.stderr)
        sys.exit(2)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        print("hint:  set AXIASOFT_KEY_PRIVATE or AURION_KEY_PRIVATE_HEX=<64-hex-seed> first (owner machine only)", file=sys.stderr)
        print("hint:  Windows: set AXIASOFT_KEY_PRIVATE=...  then python admin/mint_local.py developer", file=sys.stderr)
        sys.exit(3)
