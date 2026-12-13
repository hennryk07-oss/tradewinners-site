import pytest

from tradewinners_engine.strategy_policy import validate_execution_strategy


@pytest.mark.parametrize(
    "contract_type,barrier",
    [("DIGITOVER", 3), ("DIGITUNDER", 4)],
)
def test_smart_trader_accepts_both_one_tick_contracts(contract_type, barrier):
    validate_execution_strategy("smart-trader", contract_type, barrier, 1, "t")


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITUNDER", 3, 1, "t"),
        ("DIGITOVER", 2, 1, "t"),
        ("DIGITOVER", 4, 1, "t"),
        ("DIGITUNDER", 5, 1, "t"),
        ("DIGITOVER", 3, 2, "t"),
        ("DIGITUNDER", 4, 2, "t"),
        ("DIGITOVER", 3, 1, "s"),
        ("CALL", None, 1, "t"),
    ],
)
def test_smart_trader_rejects_contracts_outside_its_two_allowed_one_tick_choices(
    contract_type, barrier, duration, duration_unit
):
    with pytest.raises(ValueError, match="Smart Trader allows only"):
        validate_execution_strategy(
            "smart-trader", contract_type, barrier, duration, duration_unit
        )


def test_speed_bot_retains_its_existing_under_eight_contract():
    validate_execution_strategy("speed-bot", "DIGITUNDER", 8, 1, "t")


def test_unknown_strategy_is_rejected():
    with pytest.raises(ValueError, match="Unknown execution strategy"):
        validate_execution_strategy("hybrid-ai", "DIGITOVER", 3, 1, "t")
