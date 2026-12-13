import pytest
from pydantic import ValidationError

from tradewinners_engine.api import DerivExecutionRequest


BASE = {
    "strategy_id": "smart-trader-over3",
    "access_token": "temporary-secret-token",
    "account_id": "CR123456",
    "symbol": "R_100",
    "contract_type": "DIGITOVER",
    "stake": 0.35,
    "duration": 2,
    "duration_unit": "t",
    "barrier": 3,
    "idempotency_key": "smarttrader_test_0001",
    "signal_id": "smarttrader_signal_01",
}


def test_smart_trader_accepts_only_over_3_two_tick_contract():
    request = DerivExecutionRequest(**BASE)
    assert request.strategy_id == "smart-trader-over3"
    assert request.contract_type == "DIGITOVER"
    assert request.barrier == 3
    assert request.duration == 2
    assert request.duration_unit == "t"


def test_hybrid_ai_keeps_its_separate_under_7_two_tick_contract():
    request = DerivExecutionRequest(**{
        **BASE,
        "strategy_id": "hybrid-ai-under7",
        "contract_type": "DIGITUNDER",
        "barrier": 7,
    })
    assert request.strategy_id == "hybrid-ai-under7"
    assert request.contract_type == "DIGITUNDER"
    assert request.barrier == 7
    assert request.duration == 2
    assert request.duration_unit == "t"


@pytest.mark.parametrize(
    "override",
    [
        {"contract_type": "DIGITUNDER"},
        {"contract_type": "DIGITOVER", "barrier": 2},
        {"contract_type": "DIGITOVER", "barrier": 4},
        {"contract_type": "DIGITOVER", "duration": 1},
        {"contract_type": "DIGITOVER", "duration": 3},
        {"contract_type": "DIGITOVER", "duration_unit": "s"},
        {"strategy_id": "hybrid-ai-under7"},
        {"strategy_id": "smart-trader-over3", "contract_type": "DIGITUNDER", "barrier": 7},
        {"strategy_id": "hybrid-ai-under7", "contract_type": "DIGITOVER", "barrier": 3},
        {"strategy_id": "hybrid-ai-under7", "contract_type": "DIGITUNDER", "barrier": 8},
    ],
)
def test_smart_trader_rejects_alternative_contracts_barriers_and_expiries(override):
    payload = {**BASE, **override}
    with pytest.raises(ValidationError):
        DerivExecutionRequest(**payload)
