from __future__ import annotations

from typing import Iterable

try:
    import numpy as np
except ImportError:  # pragma: no cover - optional research backend
    np = None

try:
    import pandas as pd
except ImportError:  # pragma: no cover - optional tabular backend
    pd = None

try:
    from sklearn.model_selection import TimeSeriesSplit
except ImportError:  # pragma: no cover - deterministic standard-library fallback
    TimeSeriesSplit = None

try:
    from numba import njit

    @njit(cache=False)
    def _numba_count_over(values, barrier):
        wins = 0
        for value in values:
            if value > barrier:
                wins += 1
        return wins
except Exception:  # pragma: no cover - optional JIT can be unavailable on some hosts
    _numba_count_over = None


def _folds(length: int, splits: int):
    if TimeSeriesSplit is not None and np is not None and length >= splits + 1:
        splitter = TimeSeriesSplit(n_splits=splits)
        return [(test.tolist()) for _, test in splitter.split(np.arange(length))]
    width = max(1, length // (splits + 1))
    result = []
    for index in range(splits):
        start = (index + 1) * width
        end = length if index == splits - 1 else min(length, start + width)
        if start < end:
            result.append(list(range(start, end)))
    return result


def walk_forward_over_barrier(values: Iterable[int], barrier: int = 4, splits: int = 5) -> dict:
    """Chronological historical outcome report; no fitted model or trade signal."""
    digits = list(values)
    if len(digits) > 10_000 or any(isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 9 for v in digits):
        raise ValueError("Backtest requires at most 10000 valid digit observations")
    if not isinstance(barrier, int) or isinstance(barrier, bool) or not 0 <= barrier <= 8:
        raise ValueError("Over barrier must be from 0 through 8")
    if not isinstance(splits, int) or isinstance(splits, bool) or not 2 <= splits <= 10:
        raise ValueError("splits must be between 2 and 10")
    folds = []
    for fold_number, indices in enumerate(_folds(len(digits), splits), start=1):
        test = [digits[index] for index in indices]
        wins = int(_numba_count_over(np.asarray(test, dtype=np.int64), barrier)) if _numba_count_over is not None and np is not None and len(test) >= 500 else sum(value > barrier for value in test)
        folds.append({
            "fold": fold_number,
            "test_start_index": indices[0],
            "test_end_index_exclusive": indices[-1] + 1,
            "observations": len(test),
            "wins": wins,
            "observed_rate": wins / len(test) if test else None,
        })
    frame_rows = [{"fold": item["fold"], "observations": item["observations"], "wins": item["wins"], "observed_rate": item["observed_rate"]} for item in folds]
    tabular_backend = "pandas" if pd is not None else "standard-library"
    if pd is not None and frame_rows:
        frame = pd.DataFrame(frame_rows)
        aggregate = {
            "observations": int(frame["observations"].sum()),
            "wins": int(frame["wins"].sum()),
            "observed_rate": float(frame["wins"].sum() / frame["observations"].sum()),
        }
    else:
        total = sum(item["observations"] for item in folds)
        wins = sum(item["wins"] for item in folds)
        aggregate = {"observations": total, "wins": wins, "observed_rate": wins / total if total else None}
    return {
        "barrier": barrier,
        "folds": folds,
        "aggregate_test": aggregate,
        "validation": "sklearn.TimeSeriesSplit" if TimeSeriesSplit is not None else "chronological_fallback",
        "tabular_backend": tabular_backend,
        "jit_backend": "numba" if _numba_count_over is not None else "python",
        "interpretation": "Chronological observed outcome rates only. This is not a forecast or an authorization to trade.",
        "execution_authority": "none",
    }
