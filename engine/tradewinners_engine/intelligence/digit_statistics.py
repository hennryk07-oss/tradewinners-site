from __future__ import annotations

from collections import Counter
from math import log2, sqrt
from typing import Iterable

try:
    import numpy as np
except ImportError:  # pragma: no cover - optional acceleration
    np = None

try:
    from scipy.stats import chisquare as scipy_chisquare
except ImportError:  # pragma: no cover - optional statistics backend
    scipy_chisquare = None


def wilson_interval(successes: int, observations: int, z: float = 1.959963984540054) -> tuple[float, float]:
    if observations <= 0 or successes < 0 or successes > observations:
        raise ValueError("Wilson interval requires 0 <= successes <= observations and a positive sample size")
    p = successes / observations
    z2 = z * z
    denominator = 1.0 + z2 / observations
    center = (p + z2 / (2.0 * observations)) / denominator
    margin = z * sqrt((p * (1.0 - p) / observations) + (z2 / (4.0 * observations * observations))) / denominator
    return max(0.0, center - margin), min(1.0, center + margin)


def _validated_digits(values: Iterable[int], maximum: int = 10_000) -> list[int]:
    digits: list[int] = []
    for value in values:
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 9:
            raise ValueError("Every observation must be an integer digit from 0 through 9")
        digits.append(value)
        if len(digits) > maximum:
            raise ValueError(f"At most {maximum} observations are accepted per analysis")
    return digits


def _digit_counts(digits: list[int]) -> list[int]:
    if np is not None and digits:
        return [int(value) for value in np.bincount(np.asarray(digits, dtype=np.int8), minlength=10)]
    counts = [0] * 10
    for digit in digits:
        counts[digit] += 1
    return counts


def _markov_counts(digits: list[int]) -> list[list[int]]:
    matrix = [[0 for _ in range(10)] for _ in range(10)]
    for before, after in zip(digits, digits[1:]):
        matrix[before][after] += 1
    return matrix


def analyze_digit_sequence(values: Iterable[int], barrier: int = 4) -> dict:
    """Descriptive digit statistics. This function never predicts or authorizes a trade."""
    if isinstance(barrier, bool) or not isinstance(barrier, int) or not 0 <= barrier <= 8:
        raise ValueError("Over barrier must be an integer from 0 through 8")
    digits = _validated_digits(values)
    n = len(digits)
    counts = _digit_counts(digits)
    frequencies = [count / n for count in counts] if n else [0.0] * 10
    entropy = -sum(p * log2(p) for p in frequencies if p > 0.0) / log2(10) if n else 0.0
    expected = n / 10.0
    chi_square = sum(((count - expected) ** 2) / expected for count in counts) if n else None
    p_value = None
    if n and scipy_chisquare is not None:
        p_value = float(scipy_chisquare(counts).pvalue)
    wins = sum(digit > barrier for digit in digits)
    lower, upper = wilson_interval(wins, n) if n else (None, None)
    markov = _markov_counts(digits)
    transitions = [[(value / sum(row)) if sum(row) else 0.0 for value in row] for row in markov]
    rolling = {}
    for width in (30, 100, 500):
        sample = digits[-width:]
        rolling[str(width)] = {
            "sample_size": len(sample),
            "counts": _digit_counts(sample),
            "over_barrier_rate": (sum(digit > barrier for digit in sample) / len(sample)) if sample else None,
        }
    return {
        "sample_size": n,
        "barrier": barrier,
        "qualifying_digits": list(range(barrier + 1, 10)),
        "digit_counts": counts,
        "digit_frequencies": frequencies,
        "normalized_shannon_entropy": entropy,
        "chi_square_uniform_statistic": chi_square,
        "chi_square_uniform_p_value": p_value,
        "over_barrier_observed_rate": wins / n if n else None,
        "over_barrier_wins": wins,
        "over_barrier_wilson_95": {"lower": lower, "upper": upper},
        "markov_transition_counts": markov,
        "markov_transition_probabilities": transitions,
        "rolling_windows": rolling,
        "statistical_significance_available": p_value is not None,
        "interpretation": "Historical descriptive statistics only; digit frequencies and transitions do not establish that the next digit is predictable.",
        "trade_authorized": False,
    }
