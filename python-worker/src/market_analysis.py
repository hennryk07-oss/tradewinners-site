from __future__ import annotations

from math import isfinite, sqrt
from statistics import mean, pstdev
from typing import Any

try:
    import numpy as np
    import pandas as pd
except ImportError:  # Cloudflare's Pyodide runtime may not provide binary wheels.
    np = None
    pd = None


def analyze_market(ticks: list[dict[str, Any]], contract_type: str) -> dict[str, Any]:
    """Describe recent market conditions; this is research output, never a BUY instruction."""
    quotes = [float(item["quote"]) for item in ticks]
    if len(quotes) < 30:
        return {
            "status": "insufficient_data",
            "sample_count": len(quotes),
            "regime": "unknown",
            "trend": "unknown",
            "volatility": None,
            "signal": "HOLD",
            "reason": "At least 30 valid ticks are required for market analysis.",
            "execution_authority": "none",
        }

    if any(not isfinite(value) or value <= 0 for value in quotes):
        raise ValueError("quotes must be finite positive numbers")

    if pd is not None and np is not None:
        quote_series = pd.Series(quotes, dtype="float64")
        short_mean = float(quote_series.tail(10).mean())
        long_mean = float(quote_series.tail(30).mean())
        returns = quote_series.pct_change().dropna().tail(20).to_numpy(dtype="float64")
        mean_return = float(np.mean(returns))
        volatility = float(np.std(returns, ddof=0))
    else:
        short_window = quotes[-10:]
        long_window = quotes[-30:]
        returns = [
            (quotes[index] - quotes[index - 1]) / quotes[index - 1]
            for index in range(len(quotes) - 20, len(quotes))
        ]
        short_mean = mean(short_window)
        long_mean = mean(long_window)
        mean_return = mean(returns)
        volatility = pstdev(returns)

    relative_spread = abs(short_mean - long_mean) / long_mean

    if volatility > 0.002:
        regime = "high_volatility"
    elif relative_spread > 0.00015:
        regime = "trending"
    else:
        regime = "range_bound"

    if short_mean > long_mean:
        trend = "up"
    elif short_mean < long_mean:
        trend = "down"
    else:
        trend = "flat"

    # Digit outcomes are discrete and cannot be forecast from frequency counts.
    # For directional contracts, trend is descriptive only; proposal/risk checks
    # and an independently validated strategy are still required.
    if contract_type.startswith("DIGIT"):
        signal = "HOLD"
        reason = "Digit frequency and recent ticks do not establish a predictive edge."
    elif regime == "high_volatility":
        signal = "HOLD"
        reason = "Volatility is elevated; no entry is recommended by this analysis layer."
    else:
        signal = "WATCH_UP" if trend == "up" else "WATCH_DOWN" if trend == "down" else "HOLD"
        reason = "Trend observation only; this is not an order authorization."

    return {
        "status": "analyzed",
        "sample_count": len(quotes),
        "regime": regime,
        "trend": trend,
        "short_mean": short_mean,
        "long_mean": long_mean,
        "mean_return": mean_return,
        "volatility": volatility,
        "signal": signal,
        "reason": reason,
        "execution_authority": "none",
    }
