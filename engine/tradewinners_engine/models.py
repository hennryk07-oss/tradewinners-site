from enum import StrEnum
from pydantic import BaseModel, ConfigDict, Field

class AccountType(StrEnum):
    DEMO = "demo"
    REAL = "real"

class RiskDecision(StrEnum):
    APPROVED = "approved"
    REJECTED = "rejected"

class SessionState(StrEnum):
    STOPPED = "stopped"
    RUNNING = "running"
    EMERGENCY_STOPPED = "emergency_stopped"

class AccountSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    account_type: AccountType
    currency: str = Field(min_length=2, max_length=12, pattern=r"^[A-Z_]+$")
    balance: float = Field(gt=0)
    available_balance: float = Field(gt=0)

class RiskProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    risk_per_trade: float = Field(default=0.02, gt=0, le=0.10)
    max_daily_loss_fraction: float = Field(default=0.05, gt=0, le=0.25)
    max_stake: float = Field(default=10.0, gt=0)
    min_stake: float = Field(default=0.35, gt=0)
    max_trades_per_day: int = Field(default=20, ge=1, le=500)
    max_open_trades: int = Field(default=1, ge=1, le=20)

class RiskContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    realized_daily_pnl: float = 0.0
    trades_today: int = Field(default=0, ge=0)
    open_trades: int = Field(default=0, ge=0)

class StakeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account: AccountSnapshot
    profile: RiskProfile = Field(default_factory=RiskProfile)
    context: RiskContext = Field(default_factory=RiskContext)
    requested_stake: float = Field(gt=0)

class StakeDecision(BaseModel):
    decision: RiskDecision
    requested_stake: float
    approved_stake: float | None = None
    risk_budget: float
    reason: str
    can_trade: bool

class StrategySignal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    strategy_id: str = Field(min_length=1, max_length=80)
    symbol: str = Field(min_length=2, max_length=32, pattern=r"^[A-Z0-9_]+$")
    contract_type: str = Field(min_length=2, max_length=40, pattern=r"^[A-Z_]+$")
    requested_stake: float = Field(gt=0)
    rationale: str = Field(default="", max_length=500)

class EngineStatus(BaseModel):
    name: str
    status: str
    role: str
    detail: str
    installed: bool = False
    execution_enabled: bool = False
