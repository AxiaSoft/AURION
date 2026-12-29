"""S-016 - a strategy may only be loaded from a strategies folder.

Three request-fed paths reached the importer with no idea where the
file was:

  * POST /v1/strategy/toggle -> Trader.toggle_strategy joined the
    request's `name` onto the strategies folder. Path join adopts an
    absolute argument whole, and "../" walks out, so the request chose
    any .py on the machine - and importing it runs it.
  * POST /v1/strategy/apply and the backtester pass the request's own
    {"path": ...} into StrategyLoader.build(), which honours it.
  * POST /v1/strategy/delete -> loader.forget() joined the same `name`
    onto both folders and unlinked the result: arbitrary .py deletion.

These endpoints are token-gated and the trader can already upload code
that runs with their rights (S-014 - the loader is not a sandbox). What
is fixed here is narrower and still worth fixing: a request can no
longer reach a file nobody uploaded, and the delete path can no longer
remove one.

Each check is written so it FAILS on the pre-fix tree.
"""

from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aurion.strategy.loader import StrategyLoader, StrategyValidationError  # noqa: E402

GOOD = '''
from aurion.strategy.base import BaseStrategy


class Mine(BaseStrategy):
    name = "mine"

    def on_candle(self, ctx):
        return None
'''


@pytest.fixture()
def loader():
    ld = StrategyLoader()
    folder = Path(tempfile.mkdtemp(prefix="aurion-contain-"))
    vault = Path(tempfile.mkdtemp(prefix="aurion-vault-"))
    ld.dir = folder
    ld.vault = vault
    try:
        yield ld
    finally:
        shutil.rmtree(folder, ignore_errors=True)
        shutil.rmtree(vault, ignore_errors=True)


@pytest.fixture()
def outsider():
    """A loadable strategy file that is NOT in any strategies folder."""
    where = Path(tempfile.mkdtemp(prefix="aurion-outside-"))
    f = where / "outsider.py"
    f.write_text(GOOD, encoding="utf-8")
    try:
        yield f
    finally:
        shutil.rmtree(where, ignore_errors=True)


def test_an_absolute_path_outside_the_folder_is_refused(loader, outsider):
    with pytest.raises(StrategyValidationError):
        loader.load_path(outsider, {})


def test_a_traversal_out_of_the_folder_is_refused(loader, outsider):
    import os

    walked = loader.dir / f"{os.path.relpath(outsider.with_suffix(''), loader.dir)}.py"
    assert walked.resolve() == outsider.resolve(), "the probe must really point outside"
    with pytest.raises(StrategyValidationError):
        loader.load_path(walked, {})


def test_build_does_not_honour_a_path_outside_the_folder(loader, outsider):
    """What POST /v1/strategy/apply and the backtester hand straight over."""
    with pytest.raises(StrategyValidationError):
        loader.build({"kind": "file", "name": "whatever", "path": str(outsider)})


def test_the_refusal_says_where_a_strategy_may_live(loader, outsider):
    with pytest.raises(StrategyValidationError) as err:
        loader.load_path(outsider, {})
    assert "outside the strategies folder" in str(err.value)


def test_forget_cannot_delete_a_file_outside_the_folder(loader, outsider):
    import os

    loader.forget(os.path.relpath(outsider.with_suffix(""), loader.dir))
    assert outsider.exists(), "delete_strategy removed a file outside the folder"


def test_forget_still_deletes_the_users_own_strategy(loader):
    """The honest path: a real upload is still removed from both places."""
    dest = loader.save_upload("mine.py", GOOD)
    (loader.vault / "mine.py").write_text(GOOD, encoding="utf-8")
    assert dest.is_file()
    loader.forget("mine")
    assert not dest.exists()
    assert not (loader.vault / "mine.py").exists()


def test_an_uploaded_strategy_still_loads(loader):
    """The honest path: containment must not break the feature it guards."""
    dest = loader.save_upload("mine.py", GOOD)
    inst = loader.load_path(dest, {})
    assert inst.name == "mine"


def test_an_explicit_path_inside_the_folder_still_wins(loader):
    dest = loader.save_upload("mine.py", GOOD)
    inst = loader.build({"kind": "file", "name": "ignored", "path": str(dest)})
    assert inst.name == "mine"
