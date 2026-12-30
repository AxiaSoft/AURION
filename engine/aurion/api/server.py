from __future__ import annotations

import asyncio
import json
import re
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

import os

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse

from .. import build_id
from ..util.errors import readable_error
from ..util.history import HISTORY_DAYS, at_least_window
from ..config import heal_packaged_files, load, merge, save
from ..mt5.protocol import parse_ea_json
from ..runtime.bus import QUEUE_MAX as BUS_QUEUE_MAX
from ..runtime.trader import Trader
from ..indicators import IndicatorError, IndicatorStore
from ..strategy.loader import BUILTIN_NAMES
from ..util.log import RING, get as get_log
from ..util.clock import utc_iso
from . import eatoken, localauth
#: When this process started, so the desk can say how old the engine it
#: is talking to actually is. A build id answers "which code"; this
#: answers "and since when", which is what makes a surviving process
#: from before the update recognisable as one.
_STARTED_AT = utc_iso()

log = get_log("api")

trader = Trader()


@asynccontextmanager
async def _lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Start and stop the trader with the application.

    This was a pair of @app.on_event("startup"/"shutdown") handlers.
    They still work, but FastAPI has deprecated them and will remove
    them, and an engine that refuses to boot on a newer FastAPI is the
    same class of problem as one that refuses to boot on a newer
    Python. The behaviour is unchanged: everything before the yield ran
    in the startup handler, everything after it in the shutdown one.
    """
    try:
        # MSI installs ship config/*.json read-only; repair the tree once so
        # the very first save (strategy toggle, MT5 connect, news cache) works
        # without a PermissionError 500.
        heal_packaged_files()
    except Exception:
        pass
    try:
        # The indicator template, laid back down in the working folder
        # from the copy inside the package. This is what makes a new
        # template arrive with an UPDATE rather than with a reinstall:
        # the updater ships engine/aurion and nothing under
        # engine/indicators, which is the trader's own folder.
        _indicator_store()
    except Exception:
        # A template that could not be written costs the trader the
        # convenience copy; the download button reads the packaged file
        # directly and still works. It must never stop the engine.
        pass
    await trader.start()
    yield
    await trader.stop()


app = FastAPI(title="AURION Engine", version="1.0.0", lifespan=_lifespan)
# Secure CORS: only localhost and app://aurion, never *
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "http://127.0.0.1:18765",
        "http://localhost:18765",
        "app://aurion",
    ],
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def _require_token(request: Request, call_next):
    """Every route needs the install's token, bar the three that cannot.

    Until this existed, all 82 routes answered anyone who could reach the
    port. Loopback binding is not a substitute: the trader's own browser can
    be made to POST to 127.0.0.1 by any page it visits, and /v1/order,
    /v1/kill and /v1/factory-reset are all reachable that way. CORS does not
    stop the request arriving — it only stops the page reading the answer.

    OPTIONS is let through so the CORS preflight can be answered; a preflight
    carries no credentials by definition and performs nothing.
    """
    path = request.url.path
    if request.method == "OPTIONS" or localauth.path_is_open(path):
        return await call_next(request)
    if localauth.auth_disabled():
        global _AUTH_OFF_WARNED
        if not _AUTH_OFF_WARNED:
            _AUTH_OFF_WARNED = True
            log.warning(
                "AURION_ENGINE_AUTH=off: the engine API is unauthenticated; "
                "anything on this machine can place orders through it"
            )
        return await call_next(request)
    # HTTP credentials belong in headers. Apart from leaking into browser
    # history and proxy logs, accepting `?token=` here would let a link become
    # authority over every order and reset route. The WebSocket handler below
    # is the only browser transport that opts into query authentication.
    if not localauth.matches(localauth.presented(request.headers)):
        return JSONResponse(
            {"ok": False, "error": "unauthorized", "detail": "engine token missing or wrong"},
            status_code=401,
        )
    return await call_next(request)


_AUTH_OFF_WARNED = False

# The desk's EA proxy has the same ceiling. Keep the direct engine route at
# that boundary too: FastAPI's `Request.body()` otherwise aggregates every
# byte accepted after the EA gate before the JSON parser can reject it.
MAX_EA_INGEST_BYTES = 4 * 1024 * 1024


async def _limited_body(request: Request, maximum: int) -> bytes | None:
    """Read an ASGI body without ever accumulating more than ``maximum``.

    `await request.body()` is convenient but unbounded. EA ingest is exposed
    to a terminal/desk boundary, so a malformed large POST must cost one 413,
    not an allocation proportional to the sender's chosen length.
    """
    total = 0
    chunks: list[bytes] = []
    async for chunk in request.stream():
        total += len(chunk)
        if total > maximum:
            return None
        chunks.append(chunk)
    return b"".join(chunks)


def ok(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse({"ok": True, "data": data}, status_code=status)


def fail(message: str, status: int = 400) -> JSONResponse:
    return JSONResponse({"ok": False, "error": message}, status_code=status)


@app.get("/health")
async def health() -> dict[str, Any]:
    """Alive, and running which code.

    build_id is a fingerprint of the Python source this process imported,
    taken before anything could change under it. The desk compares it with
    the same fingerprint of those files as they are now: a difference means
    an update landed on disk and this process is still the old one. That
    state used to be invisible -- an installation that had been updated
    kept reporting an error which had already been fixed.
    """
    return {
        "ok": True,
        "product": "AURION",
        "engine": "online",
        "build_id": build_id.BUILD_ID,
        # Which tree this fingerprint describes.
        #
        # Without it, two different installations on one machine look
        # exactly like one installation that failed to restart: the desk
        # hashes its own engine/aurion, the engine reports a hash of a
        # different engine/aurion, and the permanent disagreement reads
        # as "restart me" forever. The path is the only thing that tells
        # those two cases apart, and it costs nothing to say.
        "source_dir": str(build_id.SOURCE_DIR),
        # The process identity, so a desk that cannot kill the engine
        # can at least name it. Support asked "which PID" and nobody
        # could answer without Task Manager.
        "pid": os.getpid(),
        "started_at": _STARTED_AT,
    }


@app.get("/", response_class=HTMLResponse)
async def root() -> str:
    """A human landing page on the engine port.

    This port is the engine's machine API, not the desk. Opening it in a
    browser used to answer `{"detail":"Not Found"}`, which reads exactly like
    an engine that failed to start -- so anyone who reached for this port to
    check on the engine concluded it was down while it was serving happily.
    Say what this is and where the desk actually lives.
    """
    cfg = load()
    desk_port = int(cfg.get("backend", {}).get("port") or 8080)
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<title>AURION engine</title>
<style>
 html,body{{height:100%;margin:0;background:#06070b;color:#8b93a7;
   font:14px/1.7 "Segoe UI",system-ui,sans-serif}}
 main{{height:100%;display:grid;place-content:center;justify-items:center;
   gap:10px;text-align:center;padding:24px}}
 h1{{color:#e7ecf5;font-size:17px;margin:0;letter-spacing:.3px}}
 .ok{{color:#3ee0c4}}
 code{{background:#11141c;border-radius:6px;padding:2px 7px;color:#c8d2e4}}
 a{{color:#3ee0c4}}
</style></head>
<body><main>
 <h1>AURION engine <span class="ok">&#9679; online</span></h1>
 <p>This is the engine API, not the desk. There is no user interface here.</p>
 <p>The desk is on port {desk_port} &mdash; <a href="http://127.0.0.1:{desk_port}/">http://127.0.0.1:{desk_port}/</a><br />
 Behind a proxy, open the page published for port {desk_port}, not this one.</p>
 <p>Machine endpoints: <code>/health</code> &middot; <code>/v1/snapshot</code> &middot; <code>/v1/license</code></p>
</main></body></html>"""



@app.get("/v1/snapshot")
async def snapshot() -> dict[str, Any]:
    return {"ok": True, "data": trader.snapshot()}


@app.get("/v1/status")
async def status() -> dict[str, Any]:
    snap = trader.snapshot()
    return {
        "ok": True,
        "data": {
            "mt5": snap["mt5"],
            "kill_switch": snap["kill_switch"],
            "safe_mode": snap["safe_mode"],
            "strategy": snap["strategy"],
            "ai": snap["ai"],
            "prop": snap["prop"],
        },
    }


@app.get("/v1/account")
async def account() -> dict[str, Any]:
    return {"ok": True, "data": trader.bridge.account.to_dict()}


@app.get("/v1/positions")
async def positions() -> dict[str, Any]:
    return {"ok": True, "data": [p.to_dict() for p in trader.bridge.positions]}


@app.get("/v1/orders")
async def orders() -> dict[str, Any]:
    return {"ok": True, "data": [o.to_dict() for o in trader.bridge.orders]}


@app.get("/v1/ticks")
async def ticks() -> dict[str, Any]:
    return {"ok": True, "data": {k: v.to_dict() for k, v in trader.bridge.public_ticks().items()}}


@app.get("/v1/candles")
async def candles(
    symbol: str, timeframe: str = "M15", count: int = 0, before: str = ""
) -> dict[str, Any]:
    cached = trader.bridge._candles_for(symbol, timeframe)
    if not trader._is_ea_symbol(symbol) and not cached:
        return {"ok": False, "error": "no AurionBridge on that symbol", "data": [], "count": 0, "synthetic": False}
    # `before`: one slab older than what the desk already holds.
    #
    # Without it, going back in time meant asking for a BIGGER newest
    # window - two months to see the second month, six to see the
    # sixth - so every drag re-sent everything already on screen and
    # made the terminal re-serve it. On M1 the last of those requests
    # is a quarter of a million bars to reveal one more screenful.
    #
    # The answer comes out of this installation's own database, which
    # is where every bar that has ever been downloaded now lives, so
    # the terminal is not asked at all. Only when the database has
    # nothing for that stretch does it fall back to the live window.
    if before:
        want = count if count > 0 else 500
        rows = await asyncio.to_thread(
            trader.store.candles_before, symbol, timeframe, before, want
        )
        if not rows:
            # Nothing on disk for that stretch. The live tape may still
            # hold it, and failing that the terminal is asked once -
            # deeper than what is held, because "serve only the newest
            # candles" must not turn into "the old charts are gone".
            # Whatever comes back is written to the archive on the way
            # past, so the same drag never costs a download twice.
            held = trader.bridge.candles_of(symbol, timeframe)
            older = [b.to_dict() for b in held if str(b.time) < before]
            if not older:
                deep = min(len(held) + want * 2, 300_000)
                try:
                    pulled = await trader.bridge.pull_candles(
                        symbol, timeframe, deep, exact=True
                    )
                except Exception:  # noqa: BLE001 - a chart must not 500
                    pulled = []
                older = [b for b in pulled if str(b.get("time", "")) < before]
            rows = older[-want:]
        return {
            "ok": True,
            "data": rows,
            "count": len(rows),
            "before": before,
            "synthetic": False,
            "depth": trader.bridge.hist_depth(symbol, timeframe),
        }
    # `exact`: this is the desk asking for the window it is drawing.
    # Without it a chart opened on one month pulled six, which is the
    # start-up stall. count=0 still means "the promise".
    bars = await trader.bridge.pull_candles(symbol, timeframe, count, exact=True)
    # What the terminal itself holds for this series, when the expert has
    # said. A chart that stops short is either the broker's archive or
    # MetaTrader's own "Max bars in chart"; the desk cannot say which
    # without being told, and the trader certainly cannot.
    return {
        "ok": True,
        "data": bars,
        "count": len(bars),
        "synthetic": False,
        "depth": trader.bridge.hist_depth(symbol, timeframe),
    }


@app.get("/v1/agents")
async def agents() -> dict[str, Any]:
    return {"ok": True, "data": [a.to_dict() for a in trader.bridge.public_agents()]}


@app.get("/v1/ea/ingest")
async def ea_ingest_probe() -> dict[str, Any]:
    return {"ok": True, "service": "ea-ingest", "hint": "AurionBridge POSTs JSON here or writes aurion_in_*.jsonl"}


@app.post("/v1/ea/ingest")
async def ea_ingest(request: Request) -> Any:
    # The one route the desk's token gate lets past (OPEN_PATHS), because
    # the expert cannot read data/engine.token - MQL5 file access is
    # sandboxed to the terminal's own folders. So the credential is
    # checked HERE instead, against the token the bridge drops into those
    # folders for it (see api/eatoken.py and MT5Bridge._write_token_files).
    #
    # Until this existed, anything that could reach the port could inject
    # ticks and candles into the live bridge and collect the commands
    # queued for the real expert (S-006). "Loopback only" was never the
    # situation: engine.bind defaults to 0.0.0.0, and the desk proxies
    # this route from a 0.0.0.0 listener as well.
    #
    # The desk itself is let through on the engine token, which it
    # already attaches to every proxied call.
    if not eatoken.auth_disabled():
        # The EA has a narrowly documented query-string fallback for its own
        # credential. The desk's engine token does not: accepting `token=`
        # here would quietly reintroduce HTTP query-token auth on this open
        # route, despite the global HTTP gate rejecting it everywhere else.
        ea_offered = eatoken.presented(request.headers, request.query_params)
        desk_offered = localauth.presented(request.headers)
        if not (eatoken.matches(ea_offered) or localauth.matches(desk_offered)):
            log.warning(
                "EA ingest refused: no valid token from %s",
                getattr(getattr(request, "client", None), "host", "?"),
            )
            return {"ok": False, "error": "unauthorized", "has_cmd": False,
                    "detail": "this post carried no valid EA token - "
                              "reinstall AurionBridge.mq5, which reads "
                              "aurion_token.txt from its own Files folder"}
    raw = await _limited_body(request, MAX_EA_INGEST_BYTES)
    if raw is None:
        return JSONResponse(
            {"ok": False, "error": "payload_too_large", "has_cmd": False},
            status_code=413,
        )
    if not raw or not raw.strip().strip(b"\x00"):
        return {"ok": False, "error": "empty", "has_cmd": False}
    payload = parse_ea_json(raw)
    if payload is None:
        return {"ok": False, "error": "invalid json", "has_cmd": False}
    return await trader.bridge.ingest_http(payload, via="http")


@app.get("/v1/ai")
async def ai_state() -> dict[str, Any]:
    return {"ok": True, "data": trader.ai.last}


@app.post("/v1/ai/train")
async def ai_train(body: dict[str, Any]) -> dict[str, Any]:
    symbol = str(body.get("symbol") or trader.active_symbol or "")
    timeframe = str(body.get("timeframe") or trader.active_timeframe or "M15")
    if not trader._is_ea_symbol(symbol):
        return {"ok": False, "error": "AI trains only on a chart that has AurionBridge attached"}
    # The AI learns over the same window the trader is shown and the
    # backtester replays. It used to be a flat 1500 bars, so on M1 the
    # model was trained on a day of data and on H4 on nine months.
    bars = await trader.bridge.pull_candles(
        symbol, timeframe, at_least_window(timeframe, body.get("count"))
    )
    result = await asyncio.to_thread(trader.ai.train, bars, symbol, timeframe)
    return result


@app.post("/v1/market")
async def set_market(body: dict[str, Any]) -> dict[str, Any]:
    symbol = str(body.get("symbol") or "")
    timeframe = str(body.get("timeframe") or "M15")
    if not symbol:
        return {"ok": False, "error": "symbol is required"}
    # The desk says how much of the series it is about to draw, exactly
    # as it does on /v1/candles. Without this the engine fell back to
    # the whole six-month promise - 51 840 bars on M5 - for a chart
    # that was opening on one page of 10 000.
    try:
        count = int(body.get("count") or body.get("bars") or 0)
    except (TypeError, ValueError):
        count = 0
    return await trader.set_market(symbol, timeframe, count)


@app.post("/v1/mt5/connect")
async def mt5_connect(body: dict[str, Any]) -> dict[str, Any]:
    if body:
        patch = {"mt5": {k: body[k] for k in ("terminal_path", "login", "password", "server", "portable") if k in body}}
        if patch["mt5"]:
            merge(patch)
    return await trader.bridge.connect_native(body)


@app.post("/v1/mt5/disconnect")
async def mt5_disconnect() -> dict[str, Any]:
    await trader.bridge.disconnect_native()
    return {"ok": True}

@app.post("/v1/terminals/restart")
async def terminals_restart() -> dict[str, Any]:
    # Immediate restart of system terminals: disconnect native + clear agents heartbeat, then reconnect
    try:
        await trader.bridge.disconnect_native()
    except Exception:
        pass
    # Force re-connect if credentials exist
    try:
        cfg = trader.bridge._cfg() if hasattr(trader.bridge, "_cfg") else None
    except Exception:
        cfg = None
    # Attempt reconnect via trader
    try:
        # small delay to let terminal process settle
        import asyncio
        await asyncio.sleep(0.6)
        result = await trader.bridge.connect_native({})
        return {"ok": True, "restarted": True, "result": result}
    except Exception as exc:
        return {"ok": True, "restarted": True, "warning": str(exc)}

@app.get("/v1/terminals")
async def terminals_list() -> dict[str, Any]:
    return {"ok": True, "data": [a.to_dict() for a in trader.bridge.public_agents()], "mt5": trader.bridge.snapshot_status}



@app.post("/v1/order")
async def order(body: dict[str, Any]) -> dict[str, Any]:
    return await trader.execute(body)


@app.post("/v1/flatten")
async def flatten(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.flatten((body or {}).get("reason") or "desk")


@app.post("/v1/kill")
async def kill(body: dict[str, Any]) -> dict[str, Any]:
    return trader.set_kill(bool(body.get("armed", True)))


@app.post("/v1/safe")
async def safe(body: dict[str, Any]) -> dict[str, Any]:
    return trader.set_safe(bool(body.get("value", True)))


def _readable_error(text: str) -> str:
    """Turn a raw OS error into a sentence, wherever one leaks out.

    A customer saw this, three times, months apart, from three
    different strategies:

        [Errno 2] No such file or directory:
          'C:\\Users\\...\\AURION\\engine\\strategies\\aurion_gold_pullback'

    Every join that produced a path like that has been fixed, and the
    loader turns a missing file into a sentence naming the strategies
    that do exist. This is the net under all of it.

    The implementation moved to util/errors.py the third time it was
    reported, because living here it only covered the endpoints below -
    and a backtest answers over the websocket, not through them, so it
    was never covered at all.
    """
    return readable_error(text)


def _strategy_reply(result: Any) -> Any:
    """Every strategy answer, made readable and attributable.

    Two things are added to a failure, and only to a failure:

      * the error is run through _readable_error, so no errno reaches
        the desk whatever path inside produced it;
      * build_id, the fingerprint of the source this engine imported.

    The second one exists because of how long the first fault took to
    pin down. The same message kept coming back from a machine whose
    files had already been fixed - because the files had been replaced
    under a running process that went on executing the old ones. With
    the build stamped on the error, "this is not the code you shipped"
    is visible in the message itself instead of taking a week.
    """
    if not isinstance(result, dict) or result.get("ok") is not False:
        return result
    out = dict(result)
    if isinstance(out.get("error"), str):
        out["error"] = _readable_error(out["error"])
    out.setdefault("build_id", build_id.BUILD_ID)
    return out


@app.get("/v1/strategies")
async def strategies() -> dict[str, Any]:
    return {
        "ok": True,
        "data": {
            "items": trader.loader.list(),
            "builtins": list(BUILTIN_NAMES),
            "active": trader.strategy_meta,
        },
    }


@app.post("/v1/strategies/apply")
async def apply_strategy(body: dict[str, Any]) -> dict[str, Any]:
    return _strategy_reply(await trader.apply_strategy(body))


@app.post("/v1/strategies/toggle")
async def toggle_strategy(body: dict[str, Any]) -> dict[str, Any]:
    return _strategy_reply(
        await trader.toggle_strategy(str(body.get("name") or ""), bool(body.get("enabled")), body.get("params"))
    )


@app.post("/v1/auto")
async def set_auto(body: dict[str, Any]) -> dict[str, Any]:
    return trader.set_auto(body or {})


@app.post("/v1/timezone")
async def timezone_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.set_timezone(body or {})


@app.post("/v1/profit_close")
async def profit_close_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.set_profit_close(body or {})


@app.post("/v1/risk_free")
async def risk_free_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.set_risk_free(body or {})


@app.post("/v1/money")
async def money_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.set_money(body or {})


@app.post("/v1/danger")
async def danger_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return await trader.set_danger(body or {})


@app.post("/v1/strategies/upload")
async def upload_strategy(body: dict[str, Any]) -> dict[str, Any]:
    if not trader.license.feature("strategy_upload"):
        return {"ok": False, "error": "premium_required", "feature": "strategy_upload", "upgrade": True}
    filename = str(body.get("filename") or "custom.py")
    source = str(body.get("source") or "")
    if not source.strip():
        return {"ok": False, "error": "empty strategy"}
    try:
        dest = trader.loader.save_upload(filename, source)
        # Always register the strategy in the live book so its card shows up on
        # the desk immediately — armed only when the upload asked for it.
        applied = await trader.apply_strategy(
            {"kind": "file", "name": dest.name, "params": body.get("params") or {}, "enabled": bool(body.get("activate"))}
        )
        return _strategy_reply({**applied, "file": dest.name, "name": dest.stem})
    except Exception as exc:
        return _strategy_reply({"ok": False, "error": str(exc)})


@app.get("/v1/strategies/source")
async def strategy_source(name: str = "") -> dict[str, Any]:
    return _strategy_reply(trader.strategy_source(name))


@app.post("/v1/strategies/update")
async def update_strategy(body: dict[str, Any]) -> dict[str, Any]:
    if not trader.license.feature("strategy_upload"):
        return {"ok": False, "error": "premium_required", "feature": "strategy_upload", "upgrade": True}
    return _strategy_reply(
        await trader.update_strategy(str(body.get("name") or ""), str(body.get("source") or ""))
    )


@app.post("/v1/strategies/delete")
async def delete_strategy(body: dict[str, Any]) -> dict[str, Any]:
    return _strategy_reply(await trader.delete_strategy(str(body.get("name") or "")))


@app.get("/v1/strategies/template")
async def strategy_template() -> dict[str, Any]:
    from ..config import ROOT

    path = ROOT / "engine" / "strategies" / "template.py"
    if path.is_file():
        # Development trees intentionally keep the reviewed template editable.
        text = path.read_text(encoding="utf-8")
    else:
        # A protected MSI does not leave vendor examples/templates as raw Python
        # in its install tree. The generic importer holds this resource sealed
        # until a trader explicitly asks for a copy to start their own strategy.
        from aurion_seal import read_resource
        text = read_resource("resources/strategies/template.py.fernet")
    return {"ok": True, "data": text, "filename": "template.py"}


# ---------------------------------------------------------------- indicators
#
# A custom indicator is the trader's own code, in the same language and
# under the same rules as a custom strategy, so it is behind the same
# premium gate. READING the list is open: the page has to be able to
# show a freemium trader what the indicators are and what the custom
# ones would be, otherwise the upgrade is being sold blind.

_indicators: IndicatorStore | None = None


def _indicator_store() -> IndicatorStore:
    global _indicators
    if _indicators is None:
        _indicators = IndicatorStore()
    return _indicators


def _indicator_gate() -> dict[str, Any] | None:
    if trader.license.feature("indicator_upload"):
        return None
    return {"ok": False, "error": "premium_required", "feature": "indicator_upload", "upgrade": True}


@app.get("/v1/indicators")
async def indicators() -> dict[str, Any]:
    try:
        items = _indicator_store().list()
    except Exception as exc:
        return {"ok": False, "error": str(exc), "data": {"items": []}}
    return {
        "ok": True,
        "data": {
            "items": items,
            "language": "python",
            "extension": ".py",
            "allowed": trader.license.feature("indicator_upload"),
        },
    }


@app.get("/v1/indicators/template")
async def indicator_template() -> dict[str, Any]:
    try:
        return {
            "ok": True,
            "data": _indicator_store().template(),
            "filename": "indicator_template.py",
            "language": "python",
            "extension": ".py",
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@app.get("/v1/indicators/source")
async def indicator_source(name: str = "") -> dict[str, Any]:
    try:
        return {"ok": True, "data": _indicator_store().source(name)}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@app.post("/v1/indicators/upload")
async def upload_indicator(body: dict[str, Any]) -> dict[str, Any]:
    locked = _indicator_gate()
    if locked:
        return locked
    try:
        info = _indicator_store().save_upload(
            str(body.get("filename") or "my_indicator.py"),
            str(body.get("source") or ""),
        )
        return {"ok": True, "data": info}
    except IndicatorError as exc:
        return {"ok": False, "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "error": readable_error(exc)}


@app.post("/v1/indicators/delete")
async def delete_indicator(body: dict[str, Any]) -> dict[str, Any]:
    locked = _indicator_gate()
    if locked:
        return locked
    try:
        return {"ok": True, "data": _indicator_store().delete(str(body.get("name") or ""))}
    except IndicatorError as exc:
        return {"ok": False, "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "error": readable_error(exc)}


@app.get("/v1/prop")
async def prop_state() -> dict[str, Any]:
    from ..prop.profiles import PROFILES

    return {"ok": True, "data": {"metrics": trader.prop.metrics(trader.bridge.account.to_dict()), "profiles": list(PROFILES.values())}}


@app.post("/v1/prop")
async def prop_save(body: dict[str, Any]) -> dict[str, Any]:
    if not trader.license.feature("prop"):
        return {"ok": False, "error": "premium_required", "feature": "prop", "upgrade": True}
    profile = trader.prop.set_profile(body.get("profile") or body)
    cfg = load()
    prop = dict(cfg.get("prop") or {})
    prop["active_profile"] = profile.get("id") or "custom"
    prop["enabled"] = trader.prop.enabled
    if profile.get("id") == "custom":
        prop["profile"] = profile
    else:
        prop["profile"] = {"id": profile.get("id")}
    cfg["prop"] = prop
    save(cfg)
    metrics = trader.prop.metrics(trader.bridge.account.to_dict())
    trader._sync_book_meta()
    await trader.bus.publish("prop", metrics)
    await trader.bus.publish("strategy", trader.strategy_meta)
    return {"ok": True, "data": profile, "prop": metrics}


@app.post("/v1/prop/unlock")
async def prop_unlock() -> dict[str, Any]:
    trader.prop.unlock(trader.bridge.account.to_dict())
    # Release safe mode only if the prop rule is what set it.
    #
    # This used to be a bare ``trader.safe_mode = False``: unlocking a
    # prop breach also cleared a safe mode that a crashed strategy or
    # the trader's own hand switch had set, and auto-trade resumed with
    # the real fault still in place and no longer visible anywhere.
    released = trader.release_safe_mode("prop")
    metrics = trader.prop.metrics(trader.bridge.account.to_dict())
    await trader.bus.publish("prop", metrics)
    out: dict[str, Any] = {"ok": True, "prop": metrics, "safe_mode": bool(trader.safe_mode)}
    if not released:
        # Say so plainly, so the desk does not read "unlocked" as "ready".
        out["safe_mode_origin"] = getattr(trader, "safe_mode_origin", "")
        out["note"] = "prop unlocked, but the desk stays in safe mode: " + (
            getattr(trader, "safe_mode_detail", "") or out["safe_mode_origin"] or "another fault"
        )
    return out


@app.post("/v1/prop/lock")
async def prop_lock(body: dict[str, Any]) -> dict[str, Any]:
    trader.prop.lock(str(body.get("reason") or "manual"))
    metrics = trader.prop.metrics(trader.bridge.account.to_dict())
    await trader.bus.publish("prop", metrics)
    return {"ok": True, "prop": metrics}


@app.post("/v1/prop/enable")
async def prop_enable(body: dict[str, Any]) -> dict[str, Any]:
    if body.get("enabled") and not trader.license.feature("prop"):
        return {"ok": False, "error": "premium_required", "feature": "prop", "upgrade": True}
    result = trader.prop.set_enabled(bool(body.get("enabled", True)))
    merge({"prop": {"enabled": trader.prop.enabled}})
    metrics = trader.prop.metrics(trader.bridge.account.to_dict())
    trader._sync_book_meta()
    await trader.bus.publish("prop", metrics)
    await trader.bus.publish("strategy", trader.strategy_meta)
    return {**result, "prop": metrics}


@app.get("/v1/history")
async def history(limit: int = 400) -> dict[str, Any]:
    """Closed trades only.

    This used to answer with ``closed_only=False``, so every position
    appeared the moment it opened. The intention was that a trade
    should not be invisible while it is running - but the row that
    arrived had no close time, no close price, no profit, no swap, no
    commission and no net, which is nine of the seventeen columns
    empty. A reader cannot tell that row from a broken one, it cannot
    be checked against the broker's statement, and it sorts in among
    the finished trades as though it were one.

    An open position is already on the desk, in the positions dock,
    with a live P/L that a history row could never have. History is
    the record of what finished.
    """
    return {"ok": True, "data": trader.store.history(limit, closed_only=True)}


@app.get("/v1/equity")
async def equity(limit: int = 2000) -> dict[str, Any]:
    return {"ok": True, "data": trader.store.equity_series(limit)}


@app.get("/v1/logs")
async def logs(limit: int = 300) -> dict[str, Any]:
    return {"ok": True, "data": RING.snapshot(limit)}


@app.get("/v1/robot")
async def robot_log(limit: int = 300) -> dict[str, Any]:
    rows = list(trader.robot_log)
    return {"ok": True, "data": rows[-int(limit or 300) :]}


@app.post("/v1/factory-reset")
async def factory_reset() -> dict[str, Any]:
    return await trader.factory_reset()


@app.post("/v1/history/reset")
async def history_reset(request: Request) -> dict[str, Any]:
    try:
        raw = await request.body()
        body = json.loads(raw.decode("utf-8") or "{}") if raw else {}
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {}
    days = int(body.get("days") or 0)
    result = trader.store.archive_and_reset(days)
    if result.get("ok"):
        trader._closed_tickets = set()
        trader._known_pos = {}
        trader._sync_book_meta()
        await trader.bus.publish("history", {"items": []})
        await trader.bus.publish("strategy", trader.strategy_meta)
    return result


@app.get("/v1/telegram")
async def telegram_state() -> dict[str, Any]:
    bot = getattr(trader, "telegram", None)
    if bot is None:
        from ..telegram.bot import TelegramBot

        bot = TelegramBot(trader)
        trader.telegram = bot
    state = bot.public()
    # The dashboard is a client: it gets no part of the token, not even the
    # masked fingerprint.  Only the local-only admin panel sees that.
    state.pop("token_hint", None)
    return {"ok": True, "data": state}


@app.post("/v1/telegram")
async def telegram_save(body: dict[str, Any] | None = None) -> dict[str, Any]:
    if not trader.license.feature("telegram"):
        return {"ok": False, "error": "premium_required", "feature": "telegram", "upgrade": True}
    bot = getattr(trader, "telegram", None)
    if bot is None:
        from ..telegram.bot import TelegramBot

        bot = TelegramBot(trader)
        trader.telegram = bot
    return bot.apply(body or {})


@app.post("/v1/telegram/pair")
async def telegram_pair() -> dict[str, Any]:
    if not trader.license.feature("telegram"):
        return {"ok": False, "error": "premium_required", "feature": "telegram", "upgrade": True}
    bot = getattr(trader, "telegram", None)
    if bot is None:
        return {"ok": False, "error": "telegram"}
    return bot.make_pair_code()


@app.post("/v1/telegram/test")
async def telegram_test() -> dict[str, Any]:
    if not trader.license.feature("telegram"):
        return {"ok": False, "error": "premium_required", "feature": "telegram", "upgrade": True}
    bot = getattr(trader, "telegram", None)
    if bot is None:
        return {"ok": False, "error": "telegram"}
    return await bot.send_test()


@app.post("/v1/telegram/unlink")
async def telegram_unlink(body: dict[str, Any] | None = None) -> dict[str, Any]:
    if not trader.license.feature("telegram"):
        return {"ok": False, "error": "premium_required", "feature": "telegram", "upgrade": True}
    bot = getattr(trader, "telegram", None)
    if bot is None:
        return {"ok": False, "error": "telegram"}
    body = body or {}
    return bot.unlink(int(body.get("chat_id") or body.get("id") or 0))


def _local(request: Request) -> bool:
    host = request.client.host if request.client else ""
    return host in {"127.0.0.1", "::1", "localhost"}


@app.get("/v1/market/session")
async def market_session_now() -> dict[str, Any]:
    """Weekend / session awareness for the desk and the journal."""
    return {"ok": True, "data": trader.market_state()}


# A conservative default basket: used only when neither MT5 nor an attached
# chart can answer, so the prop filter dropdown is never empty.
FALLBACK_SYMBOLS = (
    "EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD",
    "XAUUSD", "XAGUSD", "US30", "US500", "NAS100", "GER40", "UK100",
    "BTCUSD", "ETHUSD", "WTI", "BRENT",
)


@app.get("/v1/symbols")
async def symbols_available() -> dict[str, Any]:
    """The list the prop "allowed symbols" dropdown is built from.

    Order of preference: the broker's own symbol table, then symbols with an
    attached chart, then the configured watchlist.  The desk never asks the
    user to type a symbol again.
    """
    bridge = trader.bridge
    broker: list[str] = []
    try:
        broker = sorted({str(x).strip().upper() for x in (bridge.native.symbols() or []) if str(x or "").strip()})
    except Exception:
        broker = []
    try:
        online = sorted({str(x).strip().upper() for x in bridge.online_symbols() if str(x or "").strip()})
    except Exception:
        online = []
    try:
        watch = sorted({str(x).strip().upper() for x in (load()["mt5"].get("symbols") or []) if str(x or "").strip()})
    except Exception:
        watch = []
    active = str(trader.active_symbol or "").strip().upper()

    merged: list[str] = []
    for pool in (broker, online, watch, list(FALLBACK_SYMBOLS)):
        for sym in pool:
            if sym and sym not in merged:
                merged.append(sym)
    return {
        "ok": True,
        "data": {
            "symbols": merged,
            "broker": broker,
            "online": online,
            "watchlist": watch,
            "active": active,
            "source": "broker" if broker else ("charts" if online else ("watchlist" if watch else "default")),
        },
    }


@app.get("/v1/news")
async def news_events(request: Request) -> dict[str, Any]:
    """Economic-calendar events behind the news blackout and the Calendar tab."""
    from .. import news_feed

    feed = news_feed.refresh(force=str(request.query_params.get("refresh") or "") in {"1", "true"})
    try:
        count = trader.prop.reload_news()
    except Exception:
        count = 0
    rows = list(getattr(trader.prop, "news_events", None) or [])
    cfg = trader.prop.profile or {}
    return {
        "ok": True,
        "data": {
            "count": count,
            "source": str(load()["prop"].get("news_calendar_path") or ""),
            "blackout_before": int(cfg.get("news_blackout_minutes_before") or 15),
            "blackout_after": int(cfg.get("news_blackout_minutes_after") or 15),
            "feed": feed,
            "events": rows,
        },
    }


@app.get("/v1/telegram/admin")
async def telegram_admin_state(request: Request) -> dict[str, Any]:
    """Owner-only control surface. The dashboard is a client, never the admin."""
    if not _local(request):
        return {"ok": False, "error": "local_only"}
    from ..telegram import secret

    bot = getattr(trader, "telegram", None)
    if bot is None:
        from ..telegram.bot import TelegramBot

        bot = TelegramBot(trader)
        trader.telegram = bot
    state = bot.public()
    state.update(
        {
            "licensed": bool(trader.license.feature("telegram")),
            "token_origin": bot.token_origin(),
            "token_from_source": bot.source_token_set(),
            "source_path": secret.source_path_hint(),
            "install_id": secret.install_id(),
            "install_id_path": str(secret.INSTALL_ID_FILE),
            "uptime_seconds": bot.uptime(),
        }
    )
    return {"ok": True, "data": state}


@app.post("/v1/telegram/admin")
async def telegram_admin_action(request: Request, body: dict[str, Any] | None = None) -> dict[str, Any]:
    """start / stop / restart / test / enable / disable — owner machine only."""
    if not _local(request):
        return {"ok": False, "error": "local_only"}
    body = dict(body or {})
    action = str(body.get("action") or "").lower()
    bot = getattr(trader, "telegram", None)
    if bot is None:
        from ..telegram.bot import TelegramBot

        bot = TelegramBot(trader)
        trader.telegram = bot
    if not bot.token():
        from ..telegram import secret

        return {"ok": False, "error": "no_token", "source_path": secret.source_path_hint()}
    try:
        if action in {"start", "enable", "on"}:
            bot.set_enabled(True)
            await bot.restart()
        elif action in {"stop", "disable", "off"}:
            bot.set_enabled(False)
            await bot.stop()
        elif action == "restart":
            await bot.restart()
        elif action == "test":
            return await bot.send_test()
        else:
            return {"ok": False, "error": "action"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "data": bot.public()}


@app.post("/v1/persist")
async def persist_now() -> dict[str, Any]:
    try:
        trader._persist_runtime()
        return {"ok": True}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


#: How long shutdown waits for a running replay to notice it was cancelled.
SHUTDOWN_GRACE_S = 5.0


async def _shutdown_sequence() -> None:
    """Stop the work, save the result, then go.

    The old sequence was: persist, wait four hundred milliseconds, call
    os._exit. Both halves were wrong in the same way - they assumed
    nothing else was in flight.

    A replay runs in a worker thread and os._exit does not unwind
    threads, it ends the process where it stands. So closing the desk
    during a backtest killed the run mid-bar: no partial result, no
    journal line, no bus message, and the state persisted a moment
    earlier described a run that was still going. The replay already has
    a proper way to be called off - cancel_backtest sets the flag the
    bar loop checks, and the run then finishes through its normal path.
    Shutdown should use it rather than pulling the plug.

    And the persist ran first, before any of that, so whatever the
    replay did in its final seconds was never written. The save belongs
    after the work has stopped, not before.

    The wait is bounded because shutdown must not become a hang: a
    replay wedged in a broker call would otherwise keep the desk alive
    for as long as the trader was prepared to stare at it. If the time
    runs out we persist whatever we have and leave, which is no worse
    than the old behaviour and is the only case that reaches it.
    """
    # Let the HTTP response reach the desk before the process ends.
    await asyncio.sleep(0.4)
    try:
        if bool((trader.backtest_run or {}).get("running")):
            await trader.cancel_backtest()
            deadline = asyncio.get_running_loop().time() + SHUTDOWN_GRACE_S
            while bool((trader.backtest_run or {}).get("running")):
                if asyncio.get_running_loop().time() >= deadline:
                    break
                await asyncio.sleep(0.05)
    except Exception:
        # Nothing here may stop the shutdown; a desk that refuses to
        # close is a worse bug than a replay that lost its last bar.
        pass
    try:
        trader._persist_runtime()
    except Exception:
        pass
    os._exit(0)


@app.post("/v1/shutdown")
async def shutdown_now() -> dict[str, Any]:
    asyncio.get_running_loop().create_task(_shutdown_sequence())
    return {"ok": True, "stopping": True}


@app.get("/v1/chart/signals")
async def chart_signals(symbol: str, timeframe: str = "M15", count: int = 800, strict: bool = True) -> dict[str, Any]:
    return await trader.chart_signals(symbol, timeframe, count, strict)

@app.post("/v1/chart/signals")
async def chart_signals_post(body: dict[str, Any]) -> dict[str, Any]:
    return await trader.chart_signals(
        str(body.get("symbol") or ""),
        str(body.get("timeframe") or "M15"),
        int(body.get("count") or 800),
        bool(body.get("strict", True)),
    )

@app.post("/v1/backtest")
async def backtest(body: dict[str, Any]) -> dict[str, Any]:
    return await trader.backtest(body)


@app.post("/v1/backtest/cancel")
async def backtest_cancel() -> dict[str, Any]:
    """Stop the replay that is running. Safe to call twice."""
    return await trader.cancel_backtest()


@app.get("/v1/backtest")
async def backtest_state() -> dict[str, Any]:
    return {"ok": True, "data": trader.backtest_run or {"running": False, "mode": "idle"}}


@app.get("/v1/analysis")
async def analysis(symbol: str = "", strategy: str = "") -> dict[str, Any]:
    """What the robot makes of one symbol with one strategy, right now."""
    return {"ok": True, "data": trader.analysis(symbol, strategy)}


@app.get("/v1/license")
async def license_state() -> dict[str, Any]:
    return {"ok": True, "data": trader.license.public()}


@app.post("/v1/license/issue")
async def license_issue(request: Request, body: dict[str, Any]) -> dict[str, Any]:
    host = request.client.host if request.client else ""
    # Strict local-only: never exposed to internet. Private key lives only on owner machine.
    if host not in {"127.0.0.1", "::1", "localhost"}:
        return {"ok": False, "error": "local_only"}
    plan = str(body.get("plan") or "").lower()
    # Allow all mintable plans locally: m1,m3,m6,y1 + developer (admin). Billing still uses m1..y1 only.
    if plan not in {"m1", "m3", "m6", "y1", "developer"}:
        return {"ok": False, "error": "plan"}
    from ..license.guard import mint

    try:
        key = mint(plan, str(body.get("note") or body.get("identity") or ""))
    except RuntimeError:
        return {"ok": False, "error": "signing_not_configured"}
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "key": key, "plan": plan}


@app.post("/v1/license/activate")
async def license_activate(body: dict[str, Any]) -> dict[str, Any]:
    key = str(body.get("key") or "")
    identity = str(body.get("identity") or "")
    result = trader.license.activate(key, identity)
    if result.get("ok"):
        await trader.bus.publish("license", result.get("license") or {})
        await trader.journal("info", "license", f"License activated: {result['license'].get('plan')}")
    return result


@app.post("/v1/license/bind")
async def license_bind(body: dict[str, Any]) -> dict[str, Any]:
    trader.license.bind_identity(str(body.get("identity") or ""))
    return {"ok": True, "data": trader.license.public()}


@app.get("/v1/experts")
async def experts_state() -> dict[str, Any]:
    """What AURION ships for MetaTrader, and what each chart is running."""
    return {"ok": True, "data": trader.experts_state()}


@app.get("/v1/experts/source")
async def experts_source(id: str = "bridge") -> dict[str, Any]:
    """The expert's source, so the desk can hand the user the file.

    The identifier comes from a browser, so it is matched against the
    shipped list rather than joined onto a path.
    """
    from ..mt5 import experts

    name, text = experts.source(str(id or ""))
    if not name:
        return {"ok": False, "error": "unknown_expert"}
    return {"ok": True, "data": {"file": name, "source": text, "version": experts.shipped_version()}}


@app.get("/v1/updates")
async def updates() -> dict[str, Any]:
    from ..license.updates import check

    return check()


@app.get("/v1/config")
async def get_config() -> dict[str, Any]:
    cfg = load()
    public = json.loads(json.dumps(cfg))
    if public.get("mt5"):
        if public["mt5"].get("password"):
            public["mt5"]["password"] = "***"
    if public.get("telegram") and public["telegram"].get("bot_token"):
        from ..telegram.bot import mask_token

        public["telegram"]["bot_token"] = mask_token(str(public["telegram"].get("bot_token") or ""))
    return {"ok": True, "data": public}


@app.post("/v1/config")
async def set_config(body: dict[str, Any]) -> dict[str, Any]:
    cfg = merge(body)
    if cfg.get("mt5") and cfg["mt5"].get("password"):
        cfg = json.loads(json.dumps(cfg))
        cfg["mt5"]["password"] = "***"
    return {"ok": True, "data": cfg}


@app.get("/v1/i18n/{lang}")
async def i18n(lang: str) -> dict[str, Any]:
    from ..i18n import pack

    return {"ok": True, "data": pack(lang)}


#: Above this many rows in a payload, the frame is encoded in a thread
#: rather than on the event loop. A three-month M5 history is 51 840
#: bars - 7.8 MB of JSON, measured at 109 ms to encode, per client,
#: per push, with the engine unable to answer anything meanwhile.
#: Below it the thread handover costs more than the encoding.
BIG_FRAME_ROWS = 2_000


def _frame_rows(payload: Any) -> int:
    """How many rows this event carries, without encoding it.

    The decision about where to encode has to be made before the
    encoding, so it is made on the shape of the payload: the only
    events that are ever large are the ones carrying a list of bars
    or deals, and counting a list is free.
    """
    if not isinstance(payload, dict):
        return 0
    data = payload.get("data")
    body = data if isinstance(data, dict) else payload
    biggest = 0
    for value in body.values():
        if isinstance(value, list):
            biggest = max(biggest, len(value))
    return biggest


async def _send(ws: WebSocket, payload: Any) -> None:
    """Send one event, keeping a large one off the event loop.

    send_json encodes inline. That is right for a tick and wrong for
    a history push, which is the largest message this engine produces
    and which arrives while the ingest is already busy. json.dumps
    releases the GIL around its C encoder, so handing the big ones to
    a thread gives the loop back to the health check the desk uses to
    decide whether the engine is still alive.

    A payload that will not encode still raises TypeError, because
    the caller treats that as "drop this one event" rather than as a
    reason to disconnect a desk.
    """
    def encode() -> str:
        return json.dumps(payload, separators=(",", ":"))

    if _frame_rows(payload) >= BIG_FRAME_ROWS:
        text = await asyncio.to_thread(encode)
    else:
        text = encode()
    await ws.send_text(text)


@app.websocket("/v1/stream")
async def stream(ws: WebSocket) -> None:
    """The desk's live feed.

    This connection is also the desk's engine light: the backend
    proxies it and tells the browser "offline" the moment it closes.
    That makes every avoidable disconnection here a red light in front
    of a trader on a perfectly healthy engine - which is exactly what
    was reported ("the engine keeps going on and off in the desk").

    Two of them were avoidable and are handled below rather than being
    allowed to end the connection:

      * one frame that is not JSON used to kill the reader, and the
        reader and the writer are gathered, so it killed the socket;
      * one payload that json cannot encode used to kill the writer,
        for every client at once, every time that event was published.

    Neither is a reason to disconnect a desk. They are logged and
    skipped.
    """
    # HTTP middleware never sees a WebSocket scope, so the stream has to ask
    # for itself. It is refused BEFORE accept(): an unauthenticated client
    # must not get a socket at all, let alone the snapshot sent below, which
    # carries the account. A browser cannot set headers on a WebSocket, so
    # ?token= is accepted here as well.
    if not localauth.auth_disabled():
        if not localauth.matches(
            localauth.presented(ws.headers, ws.query_params, allow_query=True)
        ):
            await ws.close(code=4401)
            return
    await ws.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=BUS_QUEUE_MAX)
    trader.bus.add_client(queue)
    await ws.send_json({"type": "hello", "data": trader.snapshot()})
    try:
        async def reader() -> None:
            while True:
                try:
                    message = await ws.receive_json()
                except (WebSocketDisconnect, asyncio.CancelledError):
                    raise
                except Exception:
                    # Not JSON, or not an object. Ignore the frame.
                    continue
                if not isinstance(message, dict):
                    continue
                kind = message.get("type")
                if kind == "ping":
                    await ws.send_json({"type": "pong", "ts": message.get("ts")})
                elif kind == "subscribe_market":
                    await trader.set_market(message.get("symbol"), message.get("timeframe") or "M15")

        async def writer() -> None:
            while True:
                payload = await queue.get()
                try:
                    await _send(ws, payload)
                except (WebSocketDisconnect, asyncio.CancelledError):
                    raise
                except TypeError:
                    # Something in this payload is not JSON. One bad
                    # event must not take the trader's feed down with
                    # it; it is dropped and named in the log.
                    log.warning("stream: dropped an unencodable %s event",
                                (payload or {}).get("type", "?"))
                    continue

        await asyncio.gather(reader(), writer())
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        trader.bus.drop_client(queue)
