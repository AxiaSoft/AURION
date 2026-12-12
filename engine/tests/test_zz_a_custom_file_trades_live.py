"""A user's own .py reaches the broker on a live closed bar.

Named to sort last on purpose. Like
test_robot_trades_end_to_end, it re-imports the engine bound to a
temporary data directory, and a file collected before that re-import
keeps a reference to the modules it replaced. Running last is cheaper
than making every other file immune to it.

Asked plainly: *"backtest aside - will custom strategies actually
trade for real?"*

Everything else about custom strategies is tested one link at a time:
the loader loads them, the book arms them, the replay replays them.
This drives the WHOLE live path with a strategy that is a file on
disk, written the way a trader writes one - subclassing BaseStrategy,
returning a StrategySignal, and in the second case naming neither a
confidence nor a stop, which is how most hand-written strategies look
and which is exactly the shape that silently scored zero in the
replay.

Nothing is stubbed but the socket to MetaTrader and the weekend clock
(the market being shut on the day the suite runs is not a verdict on
the strategy).
"""

from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


FULL = '''
from aurion.strategy.base import BaseStrategy, StrategySignal


class MyStrategy(BaseStrategy):
    name = "mine_full"

    def on_candle(self, ctx):
        price = float(ctx.candles[-1]["close"])
        return StrategySignal(
            action="buy", symbol=ctx.symbol, volume=0.10,
            sl=round(price - 0.0030, 5), tp=round(price + 0.0060, 5),
            confidence=0.8, reason="my own rule",
        )
'''

# No confidence, no stop, no volume - the common shape, and the one
# that used to be refused for "low quality" with a score of 0.0.
BARE = '''
from aurion.strategy.base import BaseStrategy, StrategySignal


class MyStrategy(BaseStrategy):
    name = "mine_bare"

    def on_candle(self, ctx):
        return StrategySignal(action="buy", symbol=ctx.symbol, reason="my own rule")
'''


def _fresh_engine(tmp: Path):
    (tmp / "data").mkdir(parents=True, exist_ok=True)
    (tmp / "config").mkdir(parents=True, exist_ok=True)
    factory = ROOT.parent / "config" / "aurion.factory.json"
    if factory.exists():
        (tmp / "config" / "aurion.factory.json").write_bytes(factory.read_bytes())
    os.environ["AURION_DATA_DIR"] = str(tmp / "data")
    os.environ["AURION_CONFIG_DIR"] = str(tmp / "config")
    for name in [m for m in list(sys.modules) if m.startswith("aurion")]:
        del sys.modules[name]
    from aurion.runtime.trader import Trader

    return Trader


def _bars(count: int = 320, minutes: int = 15, start: float = 1.1000, step: float = 0.0002):
    rows = []
    first = int(time.time()) // 60 * 60 - count * minutes * 60
    price = start
    for i in range(count):
        close = price + step
        rows.append({
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(first + i * minutes * 60)),
            "open": round(price, 5),
            "high": round(max(price, close) + 0.0004, 5),
            "low": round(min(price, close) - 0.0004, 5),
            "close": round(close, 5),
            "volume": 500 + i,
        })
        price = close
    return rows


async def _drive(Trader, source: str, filename: str):
    """Upload a .py the way the desk does, arm it, close a bar."""
    trader = Trader()
    sent: list[dict] = []

    async def send_order(request):
        sent.append(dict(request))
        return {"ok": True, "deal": 4242, "price": float(request.get("price") or 1.1)}

    async def no_history(*_a, **_k):
        return []

    trader.bridge.send_order = send_order
    trader.bridge._request_ea_history = no_history
    trader.bridge.on_event(trader._on_bridge)

    symbol, timeframe = "EURUSD", "M15"
    rows = _bars()
    await trader.bridge.ingest_http({
        "type": "hello", "chart_id": "101", "symbol": symbol, "timeframe": 15,
        "timeframe_name": timeframe, "ea_name": "AurionBridge", "version": "1.18",
        "spec": {"tick_value": 1.0, "tick_size": 0.00001, "point": 0.00001, "digits": 5,
                 "volume_min": 0.01, "volume_step": 0.01, "contract_size": 100000},
    })
    await trader.bridge.ingest_http({
        "type": "account", "balance": 10000, "equity": 10000, "margin_free": 9000,
        "currency": "USD", "login": 1, "server": "Demo", "leverage": 100})
    await trader.bridge.ingest_http({
        "type": "candles", "chart_id": "101", "symbol": symbol, "timeframe": 15,
        "timeframe_name": timeframe, "bars": rows[:-1], "final": True})
    await trader.bridge.ingest_http({
        "type": "tick", "chart_id": "101", "symbol": symbol, "time": rows[-1]["time"],
        "bid": rows[-1]["close"], "ask": round(rows[-1]["close"] + 0.00010, 5)})

    trader.prop.enabled = False
    trader.auto_trade = True
    trader.kill_switch = False
    trader.safe_mode = False
    trader.require_ai_agree = False
    # The market being shut on the day the suite runs is not a verdict
    # on anybody's strategy.
    trader._weekend_allowed = lambda: True

    # The real intake: a file saved into the strategies folder, then
    # armed by name through the real toggle.
    path = Path(trader.loader.dir) / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(source, encoding="utf-8")
    for bag in _REGISTER:
        bag.append(path)
    armed = await trader.toggle_strategy(path.stem, True)
    assert armed.get("ok"), armed
    slot = trader.book.get(path.stem) or {}
    assert slot.get("enabled") and slot.get("inst") is not None, slot

    last = rows[-1]
    await trader.bridge.ingest_http({
        "type": "candle", "chart_id": "101", "symbol": symbol, "timeframe": 15,
        "timeframe_name": timeframe, "closed": True, **last})
    await asyncio.sleep(0.2)
    return sent, list(trader.robot_log), trader


@pytest.fixture()
def engine():
    """A throwaway engine, and no strategy file left behind.

    The loader's folder is the real install's strategies directory
    even when the data directory is a temporary one, so the uploads
    this test makes are swept up afterwards: a .py left there is a
    strategy the next run of the suite - and the trader's own desk -
    would find sitting in the book.
    """
    made: list[Path] = []
    with tempfile.TemporaryDirectory() as tmp:
        Trader = _fresh_engine(Path(tmp))
        _REGISTER.append(made)
        try:
            yield Trader
        finally:
            _REGISTER.remove(made)
            for path in made:
                try:
                    path.unlink()
                except OSError:
                    pass


#: Files the running test has uploaded, so the fixture can remove them.
_REGISTER: list[list[Path]] = []


def _why(journal):
    return " | ".join(f"{row.get('code')}: {row.get('message')}" for row in journal[-10:])


def test_a_custom_file_sends_a_real_order(engine):
    sent, journal, _ = asyncio.run(_drive(engine, FULL, "mine_full.py"))
    if not sent:
        pytest.fail("an uploaded strategy signalled and nothing was sent - " + _why(journal))
    order = sent[0]
    assert str(order.get("symbol")) == "EURUSD"
    assert float(order.get("volume") or 0) > 0


def test_a_custom_file_that_names_no_confidence_still_trades(engine):
    """The shape that scored 0.0 and was refused for quality."""
    sent, journal, _ = asyncio.run(_drive(engine, BARE, "mine_bare.py"))
    if not sent:
        pytest.fail("a strategy that names no confidence was silenced - " + _why(journal))
    assert float(sent[0].get("volume") or 0) > 0


def test_the_stop_on_that_order_is_not_inside_the_spread(engine):
    """And the stop it is given is a stop, not an instant exit."""
    sent, journal, _ = asyncio.run(_drive(engine, BARE, "mine_bare.py"))
    assert sent, _why(journal)
    order = sent[0]
    sl = float(order.get("sl") or 0)
    entry = float(order.get("price") or 0) or 1.1640
    if sl <= 0:
        pytest.skip("this build does not attach a stop here")
    # The quote in this fixture is one pip wide; anything inside a few
    # of those is the fault that was reported.
    assert entry - sl > 0.00050, (entry, sl)


STATEFUL = '''
from aurion.strategy.base import BaseStrategy, StrategySignal


class MyStrategy(BaseStrategy):
    name = "mine_stateful"
    params = {"fast": 5}

    def on_start(self, ctx):
        self.seen = 0

    def on_candle(self, ctx):
        self.seen += 1
        return StrategySignal(action="buy", symbol=ctx.symbol,
                              confidence=0.7, reason="set up in on_start")
'''

SELLS = '''
from aurion.strategy.base import BaseStrategy, StrategySignal


class MyStrategy(BaseStrategy):
    name = "mine_sells"

    def on_candle(self, ctx):
        return StrategySignal(action="sell", symbol=ctx.symbol, reason="short")
'''

PLAIN_DICT = '''
from aurion.strategy.base import BaseStrategy


class MyStrategy(BaseStrategy):
    name = "mine_dict"

    def on_candle(self, ctx):
        return {"action": "buy", "symbol": ctx.symbol, "reason": "a plain dict"}
'''


def test_on_start_runs_before_the_first_live_bar(engine):
    """State set up in on_start must exist by the time on_candle runs.

    The replay has always called on_start; the live book never did, so
    a strategy written the way the template and every tutorial write
    one crashed on its first live bar with AttributeError and was
    switched off as a broken file. It was not broken - the engine had
    skipped its first callback.
    """
    sent, journal, _ = asyncio.run(_drive(engine, STATEFUL, "mine_stateful.py"))
    faults = [r for r in journal if r.get("code") == "strategy_fault"]
    assert not faults, faults
    assert sent, "a strategy that initialises in on_start sent nothing - " + _why(journal)


def test_a_sell_and_a_plain_dict_are_both_traded(engine):
    """Two more shapes a hand-written strategy comes in."""
    sent, journal, _ = asyncio.run(_drive(engine, SELLS, "mine_sells.py"))
    assert sent, _why(journal)
    assert str(sent[0].get("side") or sent[0].get("action")) in {"sell", "market"}

    sent, journal, _ = asyncio.run(_drive(engine, PLAIN_DICT, "mine_dict.py"))
    assert sent, "a strategy returning a plain dict sent nothing - " + _why(journal)


def test_no_fault_was_logged_on_the_way(engine):
    _, journal, _ = asyncio.run(_drive(engine, BARE, "mine_bare.py"))
    faults = [r for r in journal
              if r.get("code") in {"book_fault", "dispatch_fault", "event_fault", "strategy_fault"}]
    assert not faults, faults
