from __future__ import annotations

from math import isfinite
from typing import Any

TRIGGER_DIGITS = frozenset({0, 1})


def build_ai_bot_execution_plan(digit: int) -> dict[str, Any]:
    """Build a single Over 2 intent; this module never submits a broker order."""
    eligible = isinstance(digit, int) and not isinstance(digit, bool) and digit in TRIGGER_DIGITS
    return {
        "eligible": eligible,
        "trigger_digit": digit if eligible else None,
        "strategy": "OVER",
        "contract_type": "DIGITOVER",
        "barrier": "2",
        "duration": 1,
        "duration_unit": "t",
        "execution_authority": "none",
    }


def analyze_ai_bot_tick(payload: dict[str, Any]) -> dict[str, Any]:
    ticks = payload.get("ticks", [])
    if not isinstance(ticks, list) or len(ticks) > 30:
        raise ValueError("ticks must contain no more than 30 live observations")
    if not ticks:
        raise ValueError("at least one fresh live tick is required")

    validated: list[dict[str, Any]] = []
    for tick in ticks:
        quote, digit, epoch = tick.get("quote"), tick.get("digit"), tick.get("epoch")
        if isinstance(quote, bool) or not isinstance(quote, (int, float)) or not isfinite(float(quote)) or quote <= 0:
            raise ValueError("tick quote must be finite and positive")
        if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
            raise ValueError("tick digit must be an integer from 0 to 9")
        if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch <= 0:
            raise ValueError("tick epoch must be a positive integer")
        validated.append({"quote": float(quote), "digit": digit, "epoch": epoch})

    latest = validated[-1]
    quotes = [item["quote"] for item in validated]
    returns = [abs((quotes[index] - quotes[index - 1]) / quotes[index - 1]) for index in range(1, len(quotes))]
    digit_counts = [0] * 10
    for item in validated:
        digit_counts[item["digit"]] += 1

    return {
        "status": "observed",
        "engine": "ai-bot-python-background",
        "symbol": payload.get("symbol"),
        "sample_count": len(validated),
        "latest_digit": latest["digit"],
        "latest_epoch": latest["epoch"],
        "digit_counts": digit_counts,
        "mean_absolute_return": sum(returns) / len(returns) if returns else 0.0,
        "execution_plan": build_ai_bot_execution_plan(latest["digit"]),
        "analysis_only": True,
        "execution_authority": "none",
    }
