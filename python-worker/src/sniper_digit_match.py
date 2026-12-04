from __future__ import annotations

from collections import Counter
from math import log2
from typing import Any


def analyze_sniper_observation(payload: dict[str, Any]) -> dict[str, Any]:
    """Bounded descriptive digit telemetry. This module cannot select or authorize trades."""
    ticks = payload.get("ticks")
    if not isinstance(ticks, list) or not 1 <= len(ticks) <= 30:
        raise ValueError("ticks must contain between 1 and 30 observations")
    digits: list[int] = []
    for tick in ticks:
        if not isinstance(tick, dict):
            raise ValueError("each tick must be an object")
        digit = tick.get("digit")
        quote = tick.get("quote")
        epoch = tick.get("epoch")
        if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
            raise ValueError("digit must be an integer from 0 to 9")
        if isinstance(quote, bool) or not isinstance(quote, (int, float)) or quote <= 0:
            raise ValueError("quote must be a positive finite number")
        if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch <= 0:
            raise ValueError("epoch must be a positive integer")
        digits.append(digit)

    counts = Counter(digits)
    recent = digits[-10:]
    recent_counts = Counter(recent)
    frequencies = [
        {"digit": digit, "count": counts[digit], "frequency": counts[digit] / len(digits),
         "recent_count": recent_counts[digit], "recent_frequency": recent_counts[digit] / len(recent)}
        for digit in range(10)
    ]
    runs: list[dict[str, int]] = []
    for digit in digits:
        if runs and runs[-1]["digit"] == digit:
            runs[-1]["length"] += 1
        else:
            runs.append({"digit": digit, "length": 1})
    pair_counts = Counter("".join(map(str, digits[i:i + 2])) for i in range(len(digits) - 1))
    triple_counts = Counter("".join(map(str, digits[i:i + 3])) for i in range(len(digits) - 2))
    entropy = -sum((count / len(digits)) * log2(count / len(digits)) for count in counts.values())
    return {
        "status": "observed",
        "engine": "tradewinners-python-background-engine",
        "engine_version": "0.3.0",
        "strategy_id": "sniper-digit-match",
        "account_type": payload.get("account_type"),
        "symbol": payload.get("symbol"),
        "sample_count": len(digits),
        "latest_digit": digits[-1],
        "digit_frequencies": frequencies,
        "digit_entropy_bits": entropy,
        "latest_run_length": runs[-1]["length"],
        "longest_run_length": max((run["length"] for run in runs), default=0),
        "repeated_pairs": [{"pattern": key, "count": count} for key, count in pair_counts.most_common(5) if count > 1],
        "repeated_triples": [{"pattern": key, "count": count} for key, count in triple_counts.most_common(5) if count > 1],
        "execution_authority": "none",
        "trade_decision": "not_authorized",
        "message": "Python Sniper telemetry completed. TypeScript remains the sole signal gate and Deriv execution controller.",
    }
