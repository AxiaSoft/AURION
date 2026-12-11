"""The engine's own speed, where it is spent once a second forever.

"Make the engine faster, more stable, more optimised - give the speed
to the robot and to the user."

Speed in an engine like this is almost never one slow function. It is
a cheap thing done on a loop that nobody counted: the desk polls for a
snapshot about once a second, the snapshot asks a dozen questions, and
any one of those questions that reads a file or walks a list is being
asked eighty-six thousand times a day for an answer that changed
twice.

Two of those were found and fixed, and this file is what keeps them
fixed. The checks are about BEHAVIOUR - how many times the file is
read, how many rows are looked at - rather than wall-clock timings,
which measure the machine the test runs on as much as the code.
"""
from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.mt5 import experts            # noqa: E402
from aurion.prop.rules import PropEngine  # noqa: E402


# ----------------------------------------------------------------------
# The shipped experts: ninety kilobytes, read once a second
# ----------------------------------------------------------------------

def test_the_shipped_version_is_not_reread_on_every_snapshot(monkeypatch):
    """The bridge expert is 90 KB, and its version changes on update.

    Reading it on every snapshot put a 90 KB file read plus a regex on
    the event loop once a second, forever - and on Windows every such
    read goes through the virus scanner first.
    """
    experts._SHIPPED_CACHE = None
    reads: list[Path] = []
    real = experts.file_version

    def counted(path: Path) -> str:
        reads.append(path)
        return real(path)

    monkeypatch.setattr(experts, "file_version", counted)
    first = experts.shipped()
    assert first, "there are experts to report"
    after_first = len(reads)
    for _ in range(50):
        experts.shipped()
    assert len(reads) == after_first, "the files were read again for an unchanged build"


def test_an_update_that_replaces_an_expert_is_noticed(tmp_path, monkeypatch):
    """The one case the cache must not miss.

    AURION updates itself and the experts are part of what it ships.
    A cached version number that survived an update would have the
    desk reporting the old expert as current - which is the exact
    failure the version check exists to catch.
    """
    experts._SHIPPED_CACHE = None
    bridge = tmp_path / "AurionBridge.mq5"
    bridge.write_text('#property version "1.10"\n', encoding="utf-8")
    (tmp_path / "AurionChartAgent.mq5").write_text('#property version "1.10"\n', encoding="utf-8")
    monkeypatch.setattr(experts, "ea_dir", lambda: tmp_path)
    assert experts.shipped_version() == "1.10"

    bridge.write_text('#property version "1.11"\n' + "// padding\n", encoding="utf-8")
    assert experts.shipped_version() == "1.11", "an update replaced the expert and nobody noticed"


def test_the_reply_cannot_be_edited_through_the_cache(monkeypatch):
    experts._SHIPPED_CACHE = None
    experts.shipped()
    first = experts.shipped()
    first[0]["version"] = "999"
    assert experts.shipped()[0]["version"] != "999"


# ----------------------------------------------------------------------
# The news calendar: asked per symbol, per poll
# ----------------------------------------------------------------------

def _guard(events):
    g = PropEngine.__new__(PropEngine)
    g.profile = {"news_filter": True, "news_blackout_before": 15, "news_blackout_after": 15}
    g.news_events = events
    g._news_rows = []
    g._news_stamp = None
    g._news_epoch = 0
    return g


def _calendar(n, around=None, currency="EUR", impact="high"):
    """A year of calendar centred on now, one event a minute."""
    base = around or datetime.now(timezone.utc)
    return [
        {
            "time": (base + timedelta(minutes=i - n // 2)).isoformat(),
            "currency": currency,
            "impact": impact,
            "title": f"event {i}",
        }
        for i in range(n)
    ]


def test_a_release_inside_the_window_still_blocks():
    """Before anything about speed: the answer has to be the same one."""
    now = datetime.now(timezone.utc)
    g = _guard([{"time": (now - timedelta(minutes=5)).isoformat(),
                 "currency": "EUR", "impact": "high", "title": "CPI"}])
    blocked, why = g._news_blackout("EURUSD", force=True)
    assert blocked and "CPI" in why


def test_a_release_outside_the_window_does_not():
    now = datetime.now(timezone.utc)
    g = _guard([{"time": (now - timedelta(hours=4)).isoformat(),
                 "currency": "EUR", "impact": "high", "title": "CPI"}])
    assert g._news_blackout("EURUSD", force=True) == (False, "")


def test_a_release_in_another_currency_is_not_this_symbol_s_problem():
    now = datetime.now(timezone.utc)
    g = _guard([{"time": now.isoformat(), "currency": "JPY", "impact": "high", "title": "BoJ"}])
    assert g._news_blackout("EURUSD", force=True)[0] is False
    assert g._news_blackout("USDJPY", force=True)[0] is True


def test_a_low_impact_release_is_not_a_blackout():
    now = datetime.now(timezone.utc)
    g = _guard([{"time": now.isoformat(), "currency": "EUR", "impact": "low", "title": "survey"}])
    assert g._news_blackout("EURUSD", force=True)[0] is False


def test_a_calendar_that_does_not_grade_its_rows_is_treated_as_high():
    """Unchanged on purpose: no impact column is not permission to trade."""
    now = datetime.now(timezone.utc)
    g = _guard([{"time": now.isoformat(), "currency": "EUR", "title": "unknown"}])
    assert g._news_blackout("EURUSD", force=True)[0] is True


def test_the_calendar_is_parsed_once_and_not_once_per_question():
    """The cost that was actually being paid.

    The snapshot asks this for the active market and again for every
    chart in the gate slider, and the desk polls about once a second.
    With a real calendar that was thousands of timestamps parsed from
    text a dozen times a second, for an answer that changes every
    quarter of an hour.
    """
    g = _guard(_calendar(4000))
    g._news_blackout("EURUSD", force=True)
    built = g._news_rows
    for _ in range(100):
        g._news_blackout("EURUSD", force=True)
    assert g._news_rows is built, "the calendar was re-parsed for an unchanged question"


def test_only_the_events_near_now_are_looked_at():
    """A year of calendar, and a handful of rows read.

    Measured rather than asserted by eye: a sentinel that counts how
    many rows the window actually touches.
    """
    g = _guard(_calendar(4000))
    g._news_blackout("EURUSD", force=True)

    seen = {"n": 0}

    class Counting(list):
        def __getitem__(self, item):
            out = list.__getitem__(self, item)
            if isinstance(item, slice):
                seen["n"] += len(out)
            return out

    g._news_rows = Counting(g._news_rows)
    g._news_blackout("GBPUSD", force=True)
    assert seen["n"] <= 64, f"{seen['n']} rows read to answer one question"


def test_a_new_calendar_is_noticed():
    """The cache must never answer today with yesterday's events."""
    now = datetime.now(timezone.utc)
    g = _guard([{"time": (now - timedelta(hours=9)).isoformat(),
                 "currency": "EUR", "impact": "high", "title": "old"}])
    assert g._news_blackout("EURUSD", force=True)[0] is False
    g.news_events = [{"time": now.isoformat(), "currency": "EUR", "impact": "high", "title": "new"}]
    blocked, why = g._news_blackout("EURUSD", force=True)
    assert blocked and "new" in why, "a reloaded calendar was answered from the old index"


def test_a_calendar_appended_to_in_place_is_noticed_too():
    """reload_news() empties the list and appends to it, in place."""
    now = datetime.now(timezone.utc)
    g = _guard([])
    assert g._news_blackout("EURUSD", force=True)[0] is False
    g.news_events.append({"time": now.isoformat(), "currency": "EUR",
                          "impact": "high", "title": "late"})
    assert g._news_blackout("EURUSD", force=True)[0] is True


def test_the_window_comes_from_the_profile_without_reading_the_config(monkeypatch):
    """load() deep-copies the whole configuration.

    Doing that a dozen times a second to read two integers is the kind
    of cost that never shows up in any one place.
    """
    import aurion.prop.rules as rules

    calls = {"n": 0}

    def counted(*args, **kwargs):
        calls["n"] += 1
        return {"prop": {}}

    monkeypatch.setattr(rules, "load", counted)
    g = _guard(_calendar(10))
    for _ in range(50):
        g._news_blackout("EURUSD", force=True)
    assert calls["n"] == 0, "the config file was read to answer a question the profile answers"


def test_the_config_fallback_is_still_there_and_is_not_read_per_call(monkeypatch):
    import aurion.prop.rules as rules

    calls = {"n": 0}

    def counted(*args, **kwargs):
        calls["n"] += 1
        return {"prop": {"news_blackout_minutes_before": 30,
                         "news_blackout_minutes_after": 30}}

    monkeypatch.setattr(rules, "load", counted)
    now = datetime.now(timezone.utc)
    g = _guard([{"time": (now - timedelta(minutes=22)).isoformat(),
                 "currency": "EUR", "impact": "high", "title": "CPI"}])
    g.profile = {"news_filter": True}       # nothing of its own to say
    assert g._news_blackout("EURUSD", force=True)[0] is True, "the config's wider window was ignored"
    for _ in range(40):
        g._news_blackout("EURUSD", force=True)
    assert calls["n"] <= 2, f"the config was read {calls['n']} times for one answer"


def test_the_filter_is_still_off_when_the_profile_says_so():
    now = datetime.now(timezone.utc)
    g = _guard([{"time": now.isoformat(), "currency": "EUR", "impact": "high", "title": "CPI"}])
    g.profile = {"news_filter": False, "news_blackout_before": 15, "news_blackout_after": 15}
    assert g._news_blackout("EURUSD") == (False, "")
    assert g._news_blackout("EURUSD", force=True)[0] is True


def test_an_unreadable_timestamp_is_skipped_not_fatal():
    now = datetime.now(timezone.utc)
    g = _guard([
        {"time": "not a date", "currency": "EUR", "impact": "high", "title": "junk"},
        {"time": now.isoformat(), "currency": "EUR", "impact": "high", "title": "CPI"},
    ])
    assert g._news_blackout("EURUSD", force=True)[0] is True


def test_a_naive_timestamp_is_read_as_utc():
    """Every writer in this system means UTC; read as local it would
    put a release hours away from where it is."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    g = _guard([{"time": now.isoformat(), "currency": "EUR", "impact": "high", "title": "CPI"}])
    assert g._news_blackout("EURUSD", force=True)[0] is True


# ----------------------------------------------------------------------
# The tape flip: the biggest thing the engine ever emits
# ----------------------------------------------------------------------

def test_republishing_the_board_gives_the_loop_back_between_series():
    """A hundred charts is a hundred histories to re-send.

    Built back to back with no await in between, that is a stall long
    enough for the desk's health check to call the engine dead. Every
    series still goes - after a tape flip the desk's bars belong to
    the other account, and leaving one on screen is worse than any
    delay - but the loop is given back between them.
    """
    src = Path(__file__).resolve().parents[1] / "aurion" / "mt5" / "bridge.py"
    text = src.read_text(encoding="utf-8")
    at = text.index("async def _refresh_tape_view")
    body = text[at:at + 2600]
    assert "await asyncio.sleep(0)" in body, "the republish never yields to the event loop"
    assert 'self.emit("candles"' in body, "every held series must still be re-sent"
    assert "reverse=True" in body, "the series the trader is most likely watching should go first"


if __name__ == "__main__":       # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-q"]))
