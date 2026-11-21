from .models import RiskDecision, StakeDecision, StakeRequest

def evaluate_stake(request: StakeRequest) -> StakeDecision:
    """Evaluate a requested stake; never round up or escalate after losses."""
    account, profile, context = request.account, request.profile, request.context
    risk_budget = account.balance * profile.risk_per_trade
    daily_loss_limit = account.balance * profile.max_daily_loss_fraction

    def reject(reason: str) -> StakeDecision:
        return StakeDecision(
            decision=RiskDecision.REJECTED,
            requested_stake=request.requested_stake,
            risk_budget=round(risk_budget, 8),
            reason=reason,
            can_trade=False,
        )

    if account.account_type.value != "demo":
        return reject("Live-account execution is disabled in this engine build.")
    if context.realized_daily_pnl <= -daily_loss_limit:
        return reject("Daily loss limit reached; new entries are blocked.")
    if context.trades_today >= profile.max_trades_per_day:
        return reject("Maximum trades for this session/day reached.")
    if context.open_trades >= profile.max_open_trades:
        return reject("Maximum concurrent open trades reached.")
    if request.requested_stake < profile.min_stake:
        return reject(f"Requested stake is below the broker minimum of {profile.min_stake:g}.")

    ceiling = min(account.available_balance, risk_budget, profile.max_stake)
    if ceiling < profile.min_stake:
        return reject("Balance is too small for the broker minimum while respecting the risk budget.")
    if request.requested_stake > ceiling:
        return reject(
            f"Requested stake exceeds the risk-approved ceiling of {ceiling:.8g}; "
            "the engine will not silently increase or resize it."
        )

    return StakeDecision(
        decision=RiskDecision.APPROVED,
        requested_stake=request.requested_stake,
        approved_stake=request.requested_stake,
        risk_budget=round(risk_budget, 8),
        reason="Stake is within demo-account balance and configured risk limits.",
        can_trade=True,
    )
