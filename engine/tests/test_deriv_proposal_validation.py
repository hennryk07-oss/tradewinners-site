import pytest

from tradewinners_engine.deriv import DerivConnectionError, validate_execution_proposal


def valid_proposal_message():
    return {
        "req_id": 2,
        "echo_req": {
            "proposal": 1,
            "amount": 0.35,
            "basis": "stake",
            "contract_type": "DIGITOVER",
            "currency": "USD",
            "duration": 2,
            "duration_unit": "t",
            "underlying_symbol": "R_100",
            "barrier": 3,
        },
        "proposal": {
            "id": "proposal-123",
            "ask_price": 0.35,
            "payout": 0.65,
            "spot": 100.01,
            "spot_time": 999,
            "valid_to": 1010,
        },
    }


def validate(message, now_epoch=1000):
    return validate_execution_proposal(
        message,
        symbol="R_100",
        contract_type="DIGITOVER",
        stake=0.35,
        currency="USD",
        duration=2,
        duration_unit="t",
        barrier=3,
        now_epoch=now_epoch,
    )


def test_execution_proposal_accepts_fresh_exact_over3_quote():
    quote = validate(valid_proposal_message())
    assert quote["id"] == "proposal-123"
    assert quote["ask_price"] == 0.35


@pytest.mark.parametrize(
    "mutate",
    [
        lambda m: m["echo_req"].update(contract_type="DIGITUNDER"),
        lambda m: m["echo_req"].update(barrier=2),
        lambda m: m["echo_req"].update(duration=1),
        lambda m: m["echo_req"].update(underlying_symbol="R_50"),
        lambda m: m["echo_req"].update(amount=0.50),
        lambda m: m["proposal"].update(ask_price=0.50),
        lambda m: m["proposal"].update(payout=0.20),
        lambda m: m["proposal"].update(spot_time=990),
        lambda m: m["proposal"].update(valid_to=999),
    ],
)
def test_execution_proposal_rejects_mismatched_or_stale_quote(mutate):
    message = valid_proposal_message()
    mutate(message)
    with pytest.raises(DerivConnectionError):
        validate(message)
