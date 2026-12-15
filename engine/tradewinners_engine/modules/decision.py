from __future__ import annotations
from .contracts import StrategyCandidate, ExecutionCommand, RiskAuthorization
from .sniper_target import evaluate_over4_candidate
from .sniper_timing import evaluate_entry_window
def authorize_over4_decision(*, candidate: StrategyCandidate, risk: RiskAuthorization, now_epoch: int, signal_id: str) -> tuple[ExecutionCommand | None, str]:
    timing = evaluate_entry_window(observed_at=candidate.observed_at, now_epoch=now_epoch)
    if not timing["eligible"]:
        return None, timing["reason"]
    target = evaluate_over4_candidate(candidate)
    if not target["eligible"]:
        return None, target["reason"]
    if not risk.approved or risk.account_type != "demo" or risk.stake is None:
        return None, risk.reason
    if len(signal_id) < 8:
        return None, "signal_id_invalid"
    return ExecutionCommand(signal_id, "demo", "over-4", candidate.symbol, "DIGITOVER", 4, 1, "t", risk.stake), "authorized_demo_command"
