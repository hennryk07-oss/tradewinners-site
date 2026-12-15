from __future__ import annotations
from .contracts import StrategyCandidate
def evaluate_over4_candidate(candidate: StrategyCandidate) -> dict:
    """Require independent out-of-sample evidence; never infer an edge from digit streaks."""
    if candidate.strategy_id != "over-4" or candidate.contract_type != "DIGITOVER" or candidate.barrier != 4:
        return {"eligible": False, "reason": "strategy_contract_mismatch"}
    if candidate.duration != 1 or candidate.duration_unit != "t":
        return {"eligible": False, "reason": "reference_strategy_is_one_tick_only"}
    if not 0 <= candidate.observed_digit <= 9:
        return {"eligible": False, "reason": "invalid_observed_digit"}
    if candidate.evidence_samples < 5000 or not candidate.out_of_sample_validated:
        return {"eligible": False, "reason": "out_of_sample_evidence_required"}
    if candidate.expected_value_per_stake is None or candidate.expected_value_per_stake <= 0:
        return {"eligible": False, "reason": "positive_validated_expected_value_required"}
    return {"eligible": True, "reason": "validated_candidate", "barrier": 4}
