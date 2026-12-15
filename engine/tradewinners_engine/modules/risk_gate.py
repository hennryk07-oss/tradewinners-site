from __future__ import annotations
from .contracts import RiskAuthorization
FIXED_DEMO_STAKE = 0.35
MAX_STAKE = 0.35
RISK_PER_TRADE = 0.01
MAX_DAILY_LOSS_FRACTION = 0.02
MAX_TRADES_PER_DAY = 5
MAX_OPEN_TRADES = 1
def authorize_over4_demo(*, account_type: str, balance: float, requested_stake: float, realized_daily_pnl: float, trades_today: int, open_trades: int) -> RiskAuthorization:
    def reject(reason: str) -> RiskAuthorization:
        return RiskAuthorization(False, account_type, None, reason)
    if account_type != "demo":
        return reject("Strict rollout permits Demo accounts only.")
    if balance <= 0 or requested_stake <= 0:
        return reject("Account balance and requested stake must be positive.")
    if abs(requested_stake - FIXED_DEMO_STAKE) > 1e-9:
        return reject("Over 4 is fixed at $0.35; stake changes are disabled.")
    if requested_stake > min(MAX_STAKE, balance * RISK_PER_TRADE):
        return reject("Fixed stake exceeds the 1% per-trade balance budget.")
    if realized_daily_pnl <= -(balance * MAX_DAILY_LOSS_FRACTION):
        return reject("Daily loss limit reached; new entries are blocked.")
    if trades_today >= MAX_TRADES_PER_DAY:
        return reject("Maximum of five Over 4 demo entries per day reached.")
    if open_trades >= MAX_OPEN_TRADES:
        return reject("One open contract is already present; concurrent entries are blocked.")
    return RiskAuthorization(True, "demo", FIXED_DEMO_STAKE, "Strict fixed-stake Demo risk checks passed.")
