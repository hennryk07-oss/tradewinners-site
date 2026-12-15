from __future__ import annotations
from dataclasses import dataclass
from typing import Literal
AccountMode = Literal["demo"]
@dataclass(frozen=True)
class MarketTick:
    symbol: str
    quote: str
    epoch: int
    pip_size: str
    sequence_id: str
@dataclass(frozen=True)
class DigitObservation:
    symbol: str
    digit: int
    epoch: int
    sequence_id: str
@dataclass(frozen=True)
class StrategyCandidate:
    strategy_id: str
    symbol: str
    contract_type: str
    barrier: int
    duration: int
    duration_unit: str
    observed_digit: int
    observed_at: int
    evidence_samples: int
    expected_value_per_stake: float | None
    out_of_sample_validated: bool
@dataclass(frozen=True)
class RiskAuthorization:
    approved: bool
    account_type: str
    stake: float | None
    reason: str
@dataclass(frozen=True)
class ExecutionCommand:
    signal_id: str
    account_type: AccountMode
    strategy_id: str
    symbol: str
    contract_type: str
    barrier: int
    duration: int
    duration_unit: str
    stake: float
