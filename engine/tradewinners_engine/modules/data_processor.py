from __future__ import annotations
from .contracts import DigitObservation
def normalize_observations(items: list[DigitObservation], *, limit: int = 1200) -> list[DigitObservation]:
    if limit < 1 or limit > 10000:
        raise ValueError("Observation limit must be between 1 and 10000.")
    unique: dict[tuple[str, str], DigitObservation] = {}
    for item in items:
        if not 0 <= item.digit <= 9 or item.epoch <= 0:
            raise ValueError("Invalid digit observation.")
        unique[(item.symbol, item.sequence_id)] = item
    return sorted(unique.values(), key=lambda item: (item.epoch, item.sequence_id))[-limit:]
