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
