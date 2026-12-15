from __future__ import annotations
from collections import Counter
from .contracts import DigitObservation
def rank_observed_digits(items: list[DigitObservation]) -> dict:
    """Descriptive frequency ranking only; never represents a future-digit prediction."""
    if not items:
        return {"sample_count": 0, "ranked_digits": [], "predictive_authority": "none"}
    counts = Counter(item.digit for item in items)
    ranked = sorted(({"digit": digit, "count": count, "frequency": count / len(items)} for digit, count in counts.items()), key=lambda row: (-row["count"], row["digit"]))
    return {"sample_count": len(items), "ranked_digits": ranked, "predictive_authority": "none", "note": "Historical frequency is descriptive and does not predict the next tick."}
