"""Where a trader's own indicators are kept, and what makes one valid.

An indicator is a pure function of the bars: give it the candles, it
returns one list of numbers per plot. There is no position, no order and
no state between calls, which is why this file is so much smaller than
the strategy loader - and why nothing here ever IMPORTS a user file.
The header is read with `ast`, statically. An indicator that crashes
must take its own line off the chart, never the engine down with it.

Everything else follows the strategy rules deliberately, because the
trader is the same person: the same forbidden imports, the same
validator, the same vault outside the installation so that an upgrade
cannot take their work, and the same premium gate on the way in.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import Any

from ..config import DATA_DIR, ROOT, load
from ..strategy.loader import validate_source
from ..util.log import get

log = get("indicators")

#: Shipped with the product rather than written by the trader, so it is
#: never listed as one of theirs and never copied into their vault - an
#: update that replaced the template would otherwise be undone by the
#: next sync.
SHIPPED = {"template"}

#: The template itself, and the one thing in this file that is about
#: DELIVERY rather than about indicators.
#:
#: It used to live at engine/indicators/template.py, and from there it
#: could only ever arrive with a fresh install: the updater ships a
#: fixed set of directories - backend/src, engine/aurion, engine/ea,
#: apps/web, lang, scripts - and engine/indicators was in none of them,
#: deliberately, because that folder is where a trader's own files go
#: and an update has no business writing into it.
#:
#: So the product's copy lives INSIDE the package, which every update
#: does deliver, as a .txt so that nothing ever imports it by accident
#: (it is a file to be read and handed over, not a module). The copy in
#: the working folder is a convenience for a trader who opens the
#: folder in an editor, and is refreshed from this one at startup -
#: which means an update to the template reaches an existing
#: installation with no reinstall and nothing to copy by hand.
PACKAGED_TEMPLATE = Path(__file__).resolve().with_name("template.py.txt")

#: Names the desk already uses for its own indicators. An upload called
#: one of these would sit in the picker beside a built-in of the same
#: name with no way to tell which line is which.
RESERVED = {
    "sma", "ema", "wma", "hma", "vwma", "bb", "donchian", "keltner",
    "vwap", "volume", "obv", "mfi", "cmf", "rsi", "macd", "stoch",
    "atr", "adx", "cci", "williams", "roc", "ao", "psar", "supertrend",
    "ichimoku", "sessions", "template",
}

PANES = ("main", "sub")
PLOT_KINDS = ("line", "area", "histogram")


class IndicatorError(Exception):
    """An indicator that cannot be accepted, with the reason in the text."""


def sanitize_stem(filename: str) -> str:
    """Normalise an uploaded file name to a safe indicator key."""
    stem = Path(str(filename or "")).name
    if stem.endswith(".py"):
        stem = stem[:-3]
    if stem.startswith("_") or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", stem or ""):
        raise IndicatorError(
            "illegal filename - use latin letters, digits and underscore (e.g. my_indicator.py)"
        )
    if stem in RESERVED:
        raise IndicatorError(f"'{stem}' is one of the built-in indicators - pick another file name")
    return stem


def _literal(node: ast.AST) -> Any:
    try:
        return ast.literal_eval(node)
    except (ValueError, SyntaxError):
        return None


def describe_source(source: str, stem: str = "") -> dict[str, Any]:
    """Read an indicator's header without running a line of it.

    Returns the declaration the desk needs to show the indicator and to
    build its settings. Raises IndicatorError when the file could not be
    drawn from: a missing calc() is not a warning, it is an indicator
    that produces nothing.
    """
    validate_source(source)
    tree = ast.parse(source)

    found: dict[str, Any] = {}
    has_calc = False
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "calc":
            has_calc = True
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    found[target.id] = _literal(node.value)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value:
            found[node.target.id] = _literal(node.value)

    if not has_calc:
        raise IndicatorError("no calc(candles, params) function - there is nothing to plot")

    name = str(found.get("NAME") or stem or "").strip()
    if not name:
        raise IndicatorError("NAME is missing - the indicator needs a key")
    if stem and name != stem:
        raise IndicatorError(f"NAME is '{name}' but the file is '{stem}.py' - they must match")

    pane = str(found.get("PANE") or "main").strip()
    if pane not in PANES:
        raise IndicatorError(f"PANE must be 'main' or 'sub', not '{pane}'")

    params = found.get("PARAMS") or {}
    if not isinstance(params, dict):
        raise IndicatorError("PARAMS must be a dict of name -> starting value")

    plots_raw = found.get("PLOTS") or []
    if not isinstance(plots_raw, list) or not plots_raw:
        raise IndicatorError("PLOTS must list at least one line to draw")
    plots: list[dict[str, Any]] = []
    for plot in plots_raw:
        if not isinstance(plot, dict) or not str(plot.get("key") or "").strip():
            raise IndicatorError("every entry in PLOTS needs a 'key' matching what calc() returns")
        kind = str(plot.get("kind") or "line")
        if kind not in PLOT_KINDS:
            raise IndicatorError(f"plot kind '{kind}' is not one of: {', '.join(PLOT_KINDS)}")
        plots.append({
            "key": str(plot["key"]).strip(),
            "kind": kind,
            "color": str(plot.get("color") or "accent"),
        })

    return {
        "name": name,
        "title": str(found.get("TITLE") or name),
        "about": str(found.get("ABOUT") or (ast.get_docstring(tree) or "").split("\n")[0]).strip(),
        "pane": pane,
        "params": params,
        "plots": plots,
        "kind": "custom",
    }


class IndicatorStore:
    """The trader's indicators on disk, in the working folder and the vault.

    Same two-folder arrangement as the strategies, for the same reason:
    the working folder is inside the installation and an upgrade can
    empty it, so every file is written to data/indicators as well and
    anything missing is written back at startup.
    """

    def __init__(self) -> None:
        cfg = load()
        paths = cfg.get("paths") or {}
        # .get with a default: a config written by an older build has no
        # entry here, and a missing path must not stop the engine.
        self.dir = ROOT / str(paths.get("indicators") or "engine/indicators")
        self.dir.mkdir(parents=True, exist_ok=True)
        self.vault = DATA_DIR / "indicators"
        # The shipped template, written back whenever this build's copy
        # differs from the one on disk. See PACKAGED_TEMPLATE.
        self.heal_template()
        try:
            self.sync_vault()
        except Exception:
            log.exception("could not reconcile the indicator vault")

    # ---------------------------------------------------------------- disk

    def _is_user_file(self, path: Path) -> bool:
        return (
            path.is_file()
            and path.suffix == ".py"
            and not path.name.startswith("_")
            and path.stem not in SHIPPED
        )

    def sync_vault(self) -> dict[str, list[str]]:
        """Reconcile the install folder with the trader's own copy."""
        restored: list[str] = []
        adopted: list[str] = []
        self.vault.mkdir(parents=True, exist_ok=True)
        for path in sorted(self.vault.glob("*.py")):
            if not self._is_user_file(path):
                continue
            live = self.dir / path.name
            if not live.exists():
                live.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
                restored.append(path.stem)
        for path in sorted(self.dir.glob("*.py")):
            if not self._is_user_file(path):
                continue
            kept = self.vault / path.name
            if not kept.exists():
                kept.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
                adopted.append(path.stem)
        return {"restored": restored, "adopted": adopted}

    def path_for(self, name: str) -> Path:
        return self.dir / f"{sanitize_stem(name)}.py"

    # --------------------------------------------------------------- reads

    def list(self) -> list[dict[str, Any]]:
        """Every indicator the trader has uploaded, described.

        A file that will not validate is listed WITH its error rather
        than dropped: an indicator that vanished from the page after an
        edit is a trader who cannot tell whether the upload failed or
        the page is broken.
        """
        items: list[dict[str, Any]] = []
        for path in sorted(self.dir.glob("*.py")):
            if not self._is_user_file(path):
                continue
            try:
                source = path.read_text(encoding="utf-8")
            except OSError as exc:
                items.append({"name": path.stem, "file": path.name, "ok": False, "error": str(exc)})
                continue
            try:
                info = describe_source(source, path.stem)
                info.update({"file": path.name, "ok": True, "error": ""})
                items.append(info)
            except Exception as exc:
                items.append({
                    "name": path.stem, "file": path.name, "kind": "custom",
                    "ok": False, "error": str(exc),
                })
        return items

    def source(self, name: str) -> dict[str, Any]:
        path = self.path_for(name)
        if not path.exists():
            raise IndicatorError(f"no indicator called '{path.stem}'")
        return {"name": path.stem, "file": path.name, "source": path.read_text(encoding="utf-8")}

    def template(self) -> str:
        """The template the desk hands the trader.

        Read from the packaged copy first, because that is the one an
        update refreshes. The working folder is only a fallback, for a
        tree assembled by hand.
        """
        for path in (PACKAGED_TEMPLATE, self.dir / "template.py"):
            try:
                if path.exists():
                    return path.read_text(encoding="utf-8")
            except OSError:
                log.exception("could not read the indicator template at %s", path)
        raise IndicatorError("the indicator template is missing from this installation")

    def heal_template(self) -> bool:
        """Put the shipped template in the working folder, or refresh it.

        Returns True when the file on disk changed. Never raises: a
        read-only install tree (which is what an MSI leaves behind) must
        cost the trader the convenience copy and nothing else - the
        download button reads the packaged file directly.
        """
        try:
            if not PACKAGED_TEMPLATE.exists():
                return False
            want = PACKAGED_TEMPLATE.read_text(encoding="utf-8")
            dest = self.dir / "template.py"
            if dest.exists() and dest.read_text(encoding="utf-8") == want:
                return False
            dest.write_text(want, encoding="utf-8")
            return True
        except OSError:
            log.exception("could not refresh the indicator template on disk")
            return False

    # -------------------------------------------------------------- writes

    def save_upload(self, filename: str, source: str) -> dict[str, Any]:
        if not str(source or "").strip():
            raise IndicatorError("empty indicator")
        stem = sanitize_stem(filename)
        info = describe_source(source, stem)
        dest = self.dir / f"{stem}.py"
        dest.write_text(source, encoding="utf-8")
        try:
            self.vault.mkdir(parents=True, exist_ok=True)
            (self.vault / f"{stem}.py").write_text(source, encoding="utf-8")
        except OSError:
            # Never fail an upload over the backup: the file is on disk
            # and usable, and the next sync picks it up.
            log.exception("could not copy indicator %s into the vault", stem)
        info.update({"file": dest.name, "ok": True, "error": ""})
        return info

    def delete(self, name: str) -> dict[str, Any]:
        stem = sanitize_stem(name)
        gone = False
        for base in (self.dir, self.vault):
            path = base / f"{stem}.py"
            try:
                if path.exists():
                    path.unlink()
                    gone = True
            except OSError:
                log.exception("could not delete indicator %s from %s", stem, base)
        if not gone:
            raise IndicatorError(f"no indicator called '{stem}'")
        return {"name": stem, "deleted": True}
