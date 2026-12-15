from __future__ import annotations

from collections import deque
from typing import Mapping


class RiverOnlineShadowModel:
    """Prequential River classifier with ADWIN drift suspension; never grants trade authority."""

    def __init__(self, history_capacity: int = 500) -> None:
        if history_capacity < 20:
            raise ValueError("history_capacity must be at least 20")
        self.history = deque(maxlen=history_capacity)
        self.suspended = False
        self.reason = "warming_up"
        self.model = None
        self.detector = None
        self._available = False
        try:
            from river import compose, drift, linear_model, preprocessing
            self.model = compose.Pipeline(preprocessing.StandardScaler(), linear_model.LogisticRegression())
            self.detector = drift.ADWIN()
            self._available = True
        except ImportError:
            self.reason = "river_not_installed"

    def observe(self, features: Mapping[str, float], outcome: bool) -> dict:
        if any(not isinstance(key, str) or not isinstance(value, (int, float)) for key, value in features.items()):
            raise ValueError("Online model features must be numeric")
        if self.suspended:
            return self.snapshot()
        if not self._available or self.model is None or self.detector is None:
            return self.snapshot()
        probabilities = self.model.predict_proba_one(dict(features))
        probability = float(probabilities.get(True, 0.5))
        loss = (1.0 - probability) if outcome else probability
        self.history.append({"probability": probability, "outcome": bool(outcome), "brier": (probability - float(outcome)) ** 2})
        self.detector.update(loss)
        if self.detector.drift_detected:
            self.suspended = True
            self.reason = "adwin_drift_detected_manual_review_required"
        else:
            self.reason = "monitoring"
        self.model.learn_one(dict(features), bool(outcome))
        return self.snapshot()

    def snapshot(self) -> dict:
        observations = list(self.history)
        brier = sum(item["brier"] for item in observations) / len(observations) if observations else None
        accuracy = sum((item["probability"] >= 0.5) == item["outcome"] for item in observations) / len(observations) if observations else None
        return {
            "available": self._available,
            "observations": len(observations),
            "brier_score": brier,
            "classification_accuracy": accuracy,
            "drift_suspended": self.suspended,
            "status": "suspended" if self.suspended else ("shadow_monitoring" if self._available else "unavailable"),
            "reason": self.reason,
            "prediction_calibration": "rolling prequential Brier score; descriptive only",
            "trade_authorized": False,
            "model_purpose": "shadow_evaluation_only",
        }

    def reset_after_review(self) -> None:
        self.history.clear()
        self.suspended = False
        self.reason = "manual_reset_after_review"
        if self._available:
            from river import compose, drift, linear_model, preprocessing
            self.model = compose.Pipeline(preprocessing.StandardScaler(), linear_model.LogisticRegression())
            self.detector = drift.ADWIN()
