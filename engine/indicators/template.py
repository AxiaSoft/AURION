# =============================================================================
# AURION indicator template
# EN: One file, one indicator. Python 3, saved with a .py extension.
# FA: هر فایل یک اندیکاتور. زبان پایتون ۳ و پسوند فایل .py است.
# AR: ملف واحد لمؤشر واحد. بايثون 3 وامتداد الملف .py
# =============================================================================
#
# LANGUAGE / ZABAN / اللغة
#   Python 3.11+          file extension: .py          encoding: UTF-8
#   The same language and the same rules as a custom strategy, so a trader
#   who has written one already knows this. Allowed imports: math,
#   statistics, datetime, collections, typing, json. Forbidden: os, sys,
#   subprocess, socket, networking, eval, exec, deleting files. An
#   indicator reads candles and returns numbers; anything that reaches
#   outside the process is refused at upload, not at runtime.
#
# WHAT AN INDICATOR IS HERE
#   A pure function of the bars. Given the candles, return one list of
#   numbers per plot, the SAME LENGTH as the candles, with None where the
#   value does not exist yet (the warm-up at the left edge). That is the
#   whole contract: no state between calls, no orders, no side effects.
#   It is recomputed whenever the chart gets new bars, so a function that
#   remembers things between calls is a function that drifts.
#
# THE FIVE THINGS THE FILE MUST DECLARE
#   NAME    the key. Latin letters, digits and underscore. Must match the
#           file name: my_indicator.py -> NAME = "my_indicator".
#   TITLE   what the trader sees in the indicator picker.
#   ABOUT   one sentence. It is shown under the title, nothing more.
#   PANE    "main" to draw over the candles (an average, a band),
#           "sub"  to draw in its own strip underneath (an oscillator).
#   PLOTS   one entry per line you return from calc().
#
# =============================================================================

NAME = "my_indicator"
TITLE = "My indicator"
ABOUT = "The mean close, with a band at one standard deviation."
PANE = "main"

# Whatever the trader may tune, with the value it starts at. Every key here
# becomes a field in the indicator's settings; a key that is not here cannot
# be set, so a typo in calc() cannot silently read zero.
PARAMS = {
    "period": 20,
    "mult": 2.0,
}

# One per line drawn. "key" must match a key of the dict calc() returns.
#   kind:  "line" | "area" | "histogram"
#   color: "accent" | "gold" | "violet" | "up" | "down" | "muted"
PLOTS = [
    {"key": "mid", "kind": "line", "color": "accent"},
    {"key": "upper", "kind": "line", "color": "muted"},
    {"key": "lower", "kind": "line", "color": "muted"},
]


def price(candle, field="close"):
    """Read one price off a candle, whichever shape it arrives in.

    The backtester sends "open"/"high"/"low"/"close"; the live bridge can
    send "o"/"h"/"l"/"c". Returns None rather than raising, because a raise
    inside calc() is reported to the trader as "this indicator crashed" and
    the line simply disappears.
    """
    if not isinstance(candle, dict):
        return None
    value = candle.get(field)
    if value is None:
        value = candle.get(field[0])
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def calc(candles, params):
    """Return {plot key: list of values}, one value per candle.

    candles  list[dict]  oldest first. Each has time/open/high/low/close and,
                         when the feed carries it, volume.
    params   dict        PARAMS above, with the trader's own values merged in.

    Lists SHORTER than the candles are rejected: the chart has no way to know
    which end the missing values belong to, and a line drawn against the wrong
    bars is worse than no line. Pad the warm-up with None, as below.
    """
    period = max(1, int(params.get("period", 20)))
    mult = float(params.get("mult", 2.0))

    mid: list[float | None] = []
    upper: list[float | None] = []
    lower: list[float | None] = []

    window: list[float] = []
    for candle in candles:
        close = price(candle, "close")
        if close is None:
            # A bar with no usable close is a hole, not a zero.
            mid.append(None)
            upper.append(None)
            lower.append(None)
            continue
        window.append(close)
        if len(window) > period:
            window.pop(0)
        if len(window) < period:
            # Warm-up: there genuinely is no average yet.
            mid.append(None)
            upper.append(None)
            lower.append(None)
            continue
        mean = sum(window) / period
        variance = sum((v - mean) ** 2 for v in window) / period
        sigma = variance ** 0.5
        mid.append(mean)
        upper.append(mean + mult * sigma)
        lower.append(mean - mult * sigma)

    return {"mid": mid, "upper": upper, "lower": lower}
