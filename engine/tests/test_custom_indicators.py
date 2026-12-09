"""A trader's own indicator: the template, the rules, and the gate.

The ask was \"let me write an indicator the way I write a strategy\", and
the danger in granting it is that an indicator looks harmless - it only
draws a line - so the guards that a strategy gets can quietly be left
off. They are not. The same validator refuses the same imports, the
same premium line applies, and the header is read with ast rather than
by importing the file, so a module that raises at import time cannot
take the engine with it.

    python3 -m pytest engine/tests/test_custom_indicators.py
"""

from __future__ import annotations

from pathlib import Path

import pytest

from aurion.indicators.store import (
    IndicatorError,
    IndicatorStore,
    describe_source,
    sanitize_stem,
)

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = ROOT / "engine" / "aurion" / "indicators" / "template.py.txt"


# --------------------------------------------------------------- the template

def test_the_template_ships_and_is_python():
    assert TEMPLATE.exists(), "the indicator template is part of the product"
    # Inside the package, because that is the only part of the tree an
    # update delivers - see PACKAGED_TEMPLATE. It is a .txt so nothing
    # can import it; the trader downloads it as .py.
    assert TEMPLATE.parent == ROOT / "engine" / "aurion" / "indicators"


def test_the_template_states_the_language_and_the_extension():
    """A trader must not have to guess what to write it in."""
    text = TEMPLATE.read_text(encoding="utf-8")
    assert "Python 3" in text
    assert ".py" in text
    # And the contract it has to satisfy.
    for token in ("NAME", "TITLE", "PANE", "PARAMS", "PLOTS", "def calc("):
        assert token in text, token


def test_the_template_describes_itself_under_its_own_name():
    info = describe_source(TEMPLATE.read_text(encoding="utf-8"), "my_indicator")
    assert info["name"] == "my_indicator"
    assert info["pane"] in {"main", "sub"}
    assert info["plots"] and all(p["key"] for p in info["plots"])
    assert info["about"]


def test_the_template_actually_computes_something():
    """It is copied and run. A template that returns nothing teaches nothing."""
    namespace: dict = {}
    exec(compile(TEMPLATE.read_text(encoding="utf-8"), str(TEMPLATE), "exec"), namespace)
    candles = [{"close": 100 + (i % 7)} for i in range(40)]
    out = namespace["calc"](candles, dict(namespace["PARAMS"]))
    assert set(out) == {"mid", "upper", "lower"}
    for key, values in out.items():
        assert len(values) == len(candles), f"{key} must be one value per candle"
        # The warm-up is None, not zero: a zero would be drawn.
        assert values[0] is None
        assert values[-1] is not None


# ------------------------------------------------------------------ the rules

def test_a_file_without_calc_is_not_an_indicator():
    with pytest.raises(IndicatorError):
        describe_source("NAME = 'x'\nPLOTS = [{'key': 'a'}]\n", "x")


def test_the_name_must_match_the_file():
    source = "NAME = 'alpha'\nPLOTS = [{'key': 'a'}]\ndef calc(c, p):\n    return {}\n"
    with pytest.raises(IndicatorError):
        describe_source(source, "beta")


def test_plots_are_required():
    source = "NAME = 'alpha'\ndef calc(c, p):\n    return {}\n"
    with pytest.raises(IndicatorError):
        describe_source(source, "alpha")


def test_an_indicator_may_not_reach_outside_the_process():
    """Same refusal a strategy gets, for the same reason."""
    source = (
        "import os\n"
        "NAME = 'alpha'\nPLOTS = [{'key': 'a'}]\n"
        "def calc(c, p):\n    return {}\n"
    )
    with pytest.raises(Exception):
        describe_source(source, "alpha")


def test_a_builtin_name_cannot_be_taken():
    for taken in ("rsi", "macd", "ichimoku"):
        with pytest.raises(IndicatorError):
            sanitize_stem(taken + ".py")


def test_a_path_cannot_be_smuggled_through_the_filename():
    # A directory part is stripped rather than refused - the file still
    # lands in the indicator folder and nowhere else.
    assert sanitize_stem("../../evil.py") == "evil"
    assert sanitize_stem("/etc/passwd.py") == "passwd"
    # Anything that is not a plain identifier is refused outright.
    for bad in ("my indicator.py", "_hidden.py", "", "sl-ash.py", "9lives.py"):
        with pytest.raises(IndicatorError):
            sanitize_stem(bad)


# ------------------------------------------------------------------ the store

def _store(tmp_path, monkeypatch) -> IndicatorStore:
    import aurion.indicators.store as mod

    monkeypatch.setattr(mod, "load", lambda: {"paths": {"indicators": "engine/indicators"}})
    monkeypatch.setattr(mod, "ROOT", tmp_path)
    monkeypatch.setattr(mod, "DATA_DIR", tmp_path / "data")
    return IndicatorStore()


GOOD = (
    "NAME = 'my_thing'\n"
    "TITLE = 'My thing'\n"
    "ABOUT = 'A line.'\n"
    "PANE = 'sub'\n"
    "PARAMS = {'period': 5}\n"
    "PLOTS = [{'key': 'line', 'kind': 'line', 'color': 'accent'}]\n"
    "def calc(candles, params):\n"
    "    return {'line': [None] * len(candles)}\n"
)


def test_an_upload_is_listed_and_can_be_deleted(tmp_path, monkeypatch):
    store = _store(tmp_path, monkeypatch)
    store.save_upload("my_thing.py", GOOD)
    names = [i["name"] for i in store.list()]
    assert "my_thing" in names
    store.delete("my_thing")
    assert "my_thing" not in [i["name"] for i in store.list()]


def test_an_upload_survives_the_install_folder_being_emptied(tmp_path, monkeypatch):
    """The vault, exactly as the strategies have one."""
    store = _store(tmp_path, monkeypatch)
    store.save_upload("my_thing.py", GOOD)
    (store.dir / "my_thing.py").unlink()
    store.sync_vault()
    assert (store.dir / "my_thing.py").exists()


def test_a_broken_file_is_listed_with_its_reason_rather_than_hidden(tmp_path, monkeypatch):
    store = _store(tmp_path, monkeypatch)
    (store.dir / "broken.py").write_text("NAME = 'broken'\n", encoding="utf-8")
    row = next(i for i in store.list() if i["name"] == "broken")
    assert row["ok"] is False
    assert row["error"]


def test_the_template_is_never_listed_as_the_traders_own(tmp_path, monkeypatch):
    store = _store(tmp_path, monkeypatch)
    (store.dir / "template.py").write_text(TEMPLATE.read_text(encoding="utf-8"), encoding="utf-8")
    assert "template" not in [i["name"] for i in store.list()]


# ------------------------------------------------------- reaching the trader

def test_an_update_alone_puts_the_template_on_the_desk(tmp_path, monkeypatch):
    """No reinstall: the store serves the copy inside the package.

    The install folder is empty here - exactly the state of a machine
    that has taken an update but never run the new installer - and the
    download must still answer.
    """
    store = _store(tmp_path, monkeypatch)
    for path in store.dir.glob("*.py"):
        path.unlink()
    assert "def calc(" in store.template()


def test_the_working_folder_copy_is_refreshed_from_the_package(tmp_path, monkeypatch):
    store = _store(tmp_path, monkeypatch)
    dest = store.dir / "template.py"
    assert dest.exists(), "the shipped template is laid down beside the trader's files"
    dest.write_text("# an older build left this here\n", encoding="utf-8")
    assert store.heal_template() is True
    assert dest.read_text(encoding="utf-8") == TEMPLATE.read_text(encoding="utf-8")
    # And it is idempotent: a desk that restarts twice rewrites nothing.
    assert store.heal_template() is False


def test_a_read_only_install_tree_costs_only_the_convenience_copy(tmp_path, monkeypatch):
    store = _store(tmp_path, monkeypatch)

    def refuse(*a, **k):
        raise OSError("read-only")

    monkeypatch.setattr(type(store.dir / "x"), "write_text", refuse, raising=False)
    assert store.heal_template() is False
    assert "def calc(" in store.template()


def test_the_template_sits_where_the_updater_can_deliver_it():
    """The whole point of moving it. Both update channels must carry it."""
    rel = "engine/aurion/indicators/template.py.txt"
    gh = (ROOT / "backend" / "src" / "github-update.js").read_text(encoding="utf-8")
    dirs = gh.split("const INCLUDE_DIRS = [")[1].split("]")[0]
    assert '"engine/aurion"' in dirs, "the package is no longer shipped by the updater"
    assert not rel.endswith((".pyc", ".log")), "the updater skips these extensions"
    upd = (ROOT / "backend" / "src" / "updater.js").read_text(encoding="utf-8")
    assert '"engine", "aurion"' in upd, "the local manifest no longer walks the package"


# ------------------------------------------------------------------- the gate

def test_custom_indicators_are_premium():
    """Same line as a custom strategy, named in the same list."""
    from aurion.license.guard import FREEMIUM_LOCKED

    assert "indicator_upload" in FREEMIUM_LOCKED
    assert "strategy_upload" in FREEMIUM_LOCKED
