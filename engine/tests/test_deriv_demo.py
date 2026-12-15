import pytest
from pydantic import ValidationError
from tradewinners_engine.deriv import DerivDemoRequest, proposal_payload


def test_demo_request_rejects_unknown_contract_type():
    with pytest.raises(ValidationError):
        DerivDemoRequest(
            access_token="temporary-secret-token",
            account_id="CR123456",
            symbol="R_100",
            contract_type="BUY",
            stake=0.35,
            duration=1,
            duration_unit="m",
        )


def test_demo_request_rejects_invalid_duration_unit():
    with pytest.raises(ValidationError):
        DerivDemoRequest(
            access_token="temporary-secret-token",
            account_id="CR123456",
            symbol="R_100",
            contract_type="CALL",
            stake=0.35,
            duration=1,
            duration_unit="weeks",
        )


def test_proposal_uses_stake_basis_and_exact_requested_amount():
    payload = proposal_payload(
        symbol="R_100", contract_type="CALL", stake=0.35,
        currency="USD", duration=1, duration_unit="m",
    )
    assert payload["basis"] == "stake"
    assert payload["amount"] == 0.35
    assert payload["proposal"] == 1


def test_proposal_rejects_unknown_symbol_format():
    with pytest.raises(ValueError):
        proposal_payload(
            symbol="R 100", contract_type="CALL", stake=1,
            currency="USD", duration=1, duration_unit="m",
        )

def test_digit_contract_proposal_includes_required_barrier():
    payload = proposal_payload(
        symbol="1HZ100V", contract_type="DIGITUNDER", stake=0.35,
        currency="USD", duration=7, duration_unit="t", barrier=5,
    )
    assert payload["contract_type"] == "DIGITUNDER"
    assert payload["barrier"] == 5
    assert payload["amount"] == 0.35


def test_digit_contract_proposal_requires_barrier():
    with pytest.raises(ValueError):
        proposal_payload(
            symbol="1HZ100V", contract_type="DIGITUNDER", stake=0.35,
            currency="USD", duration=7, duration_unit="t",
        )


def test_digit_contract_request_validates_barrier_range():
    request = DerivDemoRequest(
        access_token="temporary-secret-token",
        account_id="CR123456",
        symbol="1HZ100V",
        contract_type="DIGITUNDER",
        stake=0.35,
        duration=7,
        duration_unit="t",
        barrier=5,
    )
    assert request.barrier == 5

    with pytest.raises(ValidationError):
        DerivDemoRequest(
            access_token="temporary-secret-token",
            account_id="CR123456",
            symbol="1HZ100V",
            contract_type="DIGITUNDER",
            stake=0.35,
            duration=7,
            duration_unit="t",
            barrier=10,
        )

def test_preflight_d1_risk_context_accepts_only_conservative_values():
    request = DerivDemoRequest(
        access_token="temporary-secret-token",
        account_id="CR123456",
        symbol="R_100",
        contract_type="CALL",
        stake=0.35,
        duration=1,
        duration_unit="m",
        d1_trades_today=4,
        d1_open_trades=1,
        d1_realized_daily_loss=-0.75,
    )
    assert request.d1_trades_today == 4
    assert request.d1_open_trades == 1
    assert request.d1_realized_daily_loss == -0.75


def test_preflight_d1_risk_context_rejects_positive_reported_profit():
    with pytest.raises(ValidationError):
        DerivDemoRequest(
            access_token="temporary-secret-token",
            account_id="CR123456",
            symbol="R_100",
            contract_type="CALL",
            stake=0.35,
            duration=1,
            duration_unit="m",
            d1_realized_daily_loss=0.50,
        )


def test_preflight_d1_risk_context_rejects_unbounded_counts():
    with pytest.raises(ValidationError):
        DerivDemoRequest(
            access_token="temporary-secret-token",
            account_id="CR123456",
            symbol="R_100",
            contract_type="CALL",
            stake=0.35,
            duration=1,
            duration_unit="m",
            d1_trades_today=100001,
        )


def test_real_execution_is_blocked_even_when_real_account_is_requested(monkeypatch):
    from tradewinners_engine.deriv import assert_demo_execution_mode, DerivConnectionError
    monkeypatch.setenv("TRADING_EXECUTION_MODE", "demo")
    with pytest.raises(DerivConnectionError, match="Real-account execution is disabled"):
        assert_demo_execution_mode("real")


def test_demo_execution_mode_is_required(monkeypatch):
    from tradewinners_engine.deriv import assert_demo_execution_mode, DerivConnectionError
    monkeypatch.setenv("TRADING_EXECUTION_MODE", "disabled")
    with pytest.raises(DerivConnectionError, match="configured for Demo only"):
        assert_demo_execution_mode("demo")


def test_demo_execution_mode_allows_only_demo(monkeypatch):
    from tradewinners_engine.deriv import assert_demo_execution_mode
    monkeypatch.setenv("TRADING_EXECUTION_MODE", "demo")
    assert_demo_execution_mode("demo")
