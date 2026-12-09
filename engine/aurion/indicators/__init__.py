"""Custom chart indicators written by the trader.

The desk ships two dozen indicators of its own, computed in the browser.
This package is the other half: an indicator the trader writes, in the
same language and under the same rules as a custom strategy, stored in
the same way and locked behind the same licence.
"""

from .store import (
    IndicatorError,
    IndicatorStore,
    describe_source,
    sanitize_stem,
)

__all__ = ["IndicatorError", "IndicatorStore", "describe_source", "sanitize_stem"]
