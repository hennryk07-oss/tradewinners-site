import pytest
from tradewinners_engine.models import AccountSnapshot, AccountType, RiskContext, RiskDecision, RiskProfile, SessionState, StakeRequest, StrategySignal
from tradewinners_engine.orchestrator import TradingOrchestrator
from tradewinners_engine.risk import evaluate_stake


def make_request(balance=100.0, stake=1.0, account_type=AccountType.DEMO, **context):
    return StakeRequest(
        account=AccountSnapshot(account_id="CR123", account_type=account_type, currency="USD", balance=balance, available_balance=balance),
        profile=RiskProfile(risk_per_trade=0.05, min_stake=0.35),
        context=RiskContext(**context), requested_stake=stake,
    )


def test_approves_stake_inside_risk_budget():
    result = evaluate_stake(make_request(balance=100, stake=5))
    assert result.decision == RiskDecision.APPROVED and result.approved_stake == 5


def test_rejects_one_dollar_account_when_minimum_exceeds_risk_budget():
    result = evaluate_stake(make_request(balance=1, stake=0.35))
    assert result.decision == RiskDecision.REJECTED and "too small" in result.reason.lower()


def test_approves_real_account_when_stake_is_within_risk_budget():
    result = evaluate_stake(make_request(account_type=AccountType.REAL, balance=100, stake=1))
    assert result.decision == RiskDecision.APPROVED
    assert result.approved_stake == 1
    assert "real-account" in result.reason.lower()


def test_rejects_daily_loss_limit():
    result = evaluate_stake(make_request(balance=100, stake=1, realized_daily_pnl=-5))
    assert result.decision == RiskDecision.REJECTED


def test_daily_trade_count_does_not_block_new_entries():
    result = evaluate_stake(make_request(balance=100, stake=1, trades_today=500))
    assert result.decision == RiskDecision.APPROVED
    assert result.can_trade is True


def test_open_trade_limit_still_blocks_concurrent_entries():
    result = evaluate_stake(make_request(balance=100, stake=1, open_trades=1))
    assert result.decision == RiskDecision.REJECTED
    assert "concurrent open trades" in result.reason.lower()


def test_rejects_stake_above_ceiling_without_resizing():
    result = evaluate_stake(make_request(balance=100, stake=6))
    assert result.decision == RiskDecision.REJECTED and result.approved_stake is None


def test_stop_blocks_new_signals_and_emergency_stop_latches():
    engine = TradingOrchestrator()
    engine.start("CR123", "demo")
    signal = StrategySignal(signal_id="signal_0001", strategy_id="test", symbol="R_100", contract_type="CALL", requested_stake=1)
    assert engine.accept_signal("CR123", signal)
    assert not engine.accept_signal("CR123", signal)
    engine.emergency_stop("CR123")
    assert engine._session("CR123").state == SessionState.EMERGENCY_STOPPED
    assert not engine.accept_signal("CR123", signal)
    with pytest.raises(ValueError):
        engine.start("CR123", "demo")
    engine.reset_emergency_stop("CR123")
    assert engine._session("CR123").state == SessionState.STOPPED


def test_demo_and_real_sessions_are_independent_for_same_account_id():
    engine = TradingOrchestrator()
    demo = engine.start("CR123", "demo")
    real = engine.start("CR123", "real")
    assert demo.account_type == "demo"
    assert real.account_type == "real"
    assert demo is not real
    engine.emergency_stop("CR123", account_type="real")
    assert engine._session("CR123", "real").state == SessionState.EMERGENCY_STOPPED
    assert engine._session("CR123", "demo").state == SessionState.RUNNING


def test_invalid_account_type_cannot_start_session():
    engine = TradingOrchestrator()
    with pytest.raises(ValueError, match="demo or real"):
        engine.start("CR123", "practice")
