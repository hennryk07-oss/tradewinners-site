from __future__ import annotations

from typing import Iterable

try:
    import numpy as np
except ImportError:  # pragma: no cover - optional regime dependencies
    np = None


def analyze_market_regime(values: Iterable[int], minimum_samples: int = 100) -> dict:
    """Optional offline change-point/HMM diagnostics; unavailable models fail closed."""
    digits = list(values)
    if any(isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 9 for value in digits):
        raise ValueError("Regime observations must be digits from 0 through 9")
    if len(digits) > 10_000:
        raise ValueError("At most 10000 observations are accepted")
    result = {
        "sample_size": len(digits),
        "status": "insufficient_data" if len(digits) < minimum_samples else "diagnostic_only",
        "change_points": {"available": False, "indices": [], "method": "ruptures.Pelt", "reason": "Insufficient data or optional dependency unavailable."},
        "hidden_markov": {"available": False, "states": [], "method": "hmmlearn.GaussianHMM", "reason": "Insufficient data or optional dependency unavailable."},
        "execution_authority": "none",
    }
    if len(digits) < minimum_samples or np is None:
        return result

    signal = np.asarray(digits, dtype=float).reshape(-1, 1)
    try:
        import ruptures as rpt
        points = rpt.Pelt(model="rbf", min_size=20).fit(signal).predict(pen=3.0)
        result["change_points"] = {"available": True, "indices": [int(index) for index in points if index < len(digits)], "method": "ruptures.Pelt-rbf", "reason": "Retrospective distribution segmentation only; not a next-digit forecast."}
    except ImportError:
        result["change_points"]["reason"] = "Install the intelligence extra to enable ruptures."
    except Exception as exc:  # model convergence is not allowed to break analysis or execution
        result["change_points"]["reason"] = "Change-point diagnostic unavailable: " + type(exc).__name__

    try:
        from hmmlearn.hmm import GaussianHMM
        model = GaussianHMM(n_components=3, covariance_type="diag", n_iter=100, random_state=7)
        model.fit(signal)
        states = model.predict(signal)
        result["hidden_markov"] = {"available": True, "states": [int(state) for state in states], "method": "hmmlearn.GaussianHMM-3", "reason": "Retrospective latent-state labels only; states are not trade signals."}
    except ImportError:
        result["hidden_markov"]["reason"] = "Install the intelligence extra to enable hmmlearn."
    except Exception as exc:
        result["hidden_markov"]["reason"] = "HMM diagnostic unavailable: " + type(exc).__name__
    return result
