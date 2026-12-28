"""Audit pass A2 - what the strategy validator does and does not stop. S-014.

This test exists to keep a claim honest rather than to guard a boundary.
``validate_source`` is a denylist over the AST: useful against mistakes,
powerless against intent. The README used to call the loader "sandboxed",
which would make a trader comfortable running a strategy a stranger sent
them; it no longer does.

The bypass cases below are asserted to be ACCEPTED on purpose. If somebody
later builds a real boundary, these assertions fail and the person doing it
is told exactly which claim they are now allowed to make - and should then
rewrite this file rather than delete it.
"""

import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from aurion.strategy.loader import (  # noqa: E402
    StrategyValidationError,
    sanitize_stem,
    validate_source,
)

CAUGHT = {
    "a plain forbidden import": "import os\nos.system('id')\n",
    "a bare eval": "eval('1+1')\n",
    "a bare exec": "exec('x=1')\n",
    "an attribute the denylist names": "import json\njson.loads.system('id')\n",
}

# Accepted today. Each one runs arbitrary code the moment the file imports.
NOT_CAUGHT = {
    "importlib with a runtime-built name":
        "import importlib\nm = importlib.import_module('o'+'s')\ngetattr(m, 'sys'+'tem')('id')\n",
    "builtins reached by getattr":
        "import builtins\ngetattr(builtins, 'ev'+'al')('1+1')\n",
    "the subclass walk, with no import at all":
        "base = ().__class__.__bases__[0]\nleaks = base.__subclasses__()\n",
}


@pytest.mark.parametrize("label", sorted(CAUGHT))
def test_the_obvious_mistakes_are_refused(label):
    """The part that genuinely works: careless code is turned away."""
    with pytest.raises(StrategyValidationError):
        validate_source(CAUGHT[label])


@pytest.mark.parametrize("label", sorted(NOT_CAUGHT))
def test_known_bypasses_are_still_accepted(label):
    """Not a wish - a record. A denylist cannot contain Python.

    If this starts failing, the validator has been given teeth. Check what
    actually changed, then rewrite this file to describe the new boundary
    honestly instead of deleting it.
    """
    assert validate_source(NOT_CAUGHT[label]) == {"ok": True}


def test_the_readme_does_not_promise_a_sandbox():
    """The fix for S-014 was the claim, so the claim is what is pinned."""
    readme = (pathlib.Path(__file__).resolve().parents[2] / "README.md").read_text(encoding="utf-8")
    offending = [
        line for line in readme.splitlines()
        if "sandbox" in line.lower() and "not" not in line.lower()
    ]
    assert offending == [], offending


def test_upload_filenames_cannot_escape_the_strategies_folder():
    """Unrelated to the denylist, and genuinely sound - worth pinning.

    Note what the right assertion is. A traversal attempt is not refused,
    it is *flattened*: "../../evil" keeps only its basename and lands as
    evil.py inside the strategies folder. That is the property that
    matters, so containment is what gets asserted. An earlier draft of
    this test demanded a refusal and failed - the test was wrong, not the
    code.
    """
    for traversal in ["../../evil", "/etc/passwd", "..\\..\\evil"]:
        # Either outcome is safe, and which one happens is platform
        # dependent: a backslash is a separator on Windows and an ordinary
        # character on POSIX, so "..\\..\\evil" flattens on one and is
        # refused outright on the other. Both are asserted rather than
        # picking the one this runner happens to produce.
        try:
            stem = sanitize_stem(traversal)
        except StrategyValidationError:
            continue
        assert "/" not in stem and "\\" not in stem and ".." not in stem, stem

    for junk in ["_hidden", "has space", "", "dot.dot", "sem;colon"]:
        with pytest.raises(StrategyValidationError):
            sanitize_stem(junk)

    assert sanitize_stem("my_strategy.py") == "my_strategy"
