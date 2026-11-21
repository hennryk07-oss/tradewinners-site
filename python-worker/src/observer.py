from __future__ import annotations

from math import isfinite
from typing import Any


def analyze_observation(payload: dict[str, Any]) -> dict[str, Any]:
    """Return descriptive shadow telemetry only; never authorize or place a trade."""
    ticks = payload.get("ticks", [])
    if not isinstance(ticks, list) or len(ticks) > 600:
        raise ValueError("ticks must be a list containing no more than 600 observations")

    digits = [0] * 10
    quotes: list[float] = []
    for tick in ticks:
        if not isinstance(tick, dict):
            raise ValueError("each tick must be an object")
        quote = tick.get("quote")
        digit = tick.get("digit")
        if isinstance(quote, bool) or not isinstance(quote, (int, float)) or not isfinite(float(quote)) or float(quote) <= 0:
            raise ValueError("tick quote must be a finite positive number")
        if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
            raise ValueError("tick digit must be an integer from 0 to 9")
        quotes.append(float(quote))
        digits[digit] += 1

    returns = [
        abs((quotes[index] - quotes[index - 1]) / quotes[index - 1])
        for index in range(1, len(quotes))
        if quotes[index - 1] > 0
    ]
    mean_absolute_return = sum(returns) / len(returns) if returns else 0.0

    return {
        "status": "observed",
        "engine": "tradewinners-python-background-engine",
        "engine_version": "0.1.0",
        "strategy_id": "smart-trader-diamond",
        "account_type": payload["account_type"],
        "symbol": payload["symbol"],
        "contract_type": payload["contract_type"],
        "sample_count": len(quotes),
        "mean_absolute_return": mean_absolute_return,
        "last_digit_counts": digits,
        "execution_authority": "none",
        "trade_decision": "not_evaluated",
        "message": "Python shadow analysis completed. The Deriv execution engine remains authoritative.",
    }
