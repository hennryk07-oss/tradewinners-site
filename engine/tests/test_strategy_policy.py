import pytest

from tradewinners_engine.strategy_policy import validate_execution_strategy


def test_smart_trader_accepts_only_over_three_for_two_ticks():
    validate_execution_strategy("smart-trader", "DIGITOVER", 3, 2, "t")


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITUNDER", 3, 2, "t"),
        ("DIGITOVER", 2, 2, "t"),
        ("DIGITOVER", 4, 2, "t"),
        ("DIGITOVER", 3, 1, "t"),
        ("DIGITOVER", 3, 2, "s"),
        ("CALL", None, 2, "t"),
    ],
)
def test_smart_trader_rejects_every_alternative_contract(
    contract_type, barrier, duration, duration_unit
):
    with pytest.raises(ValueError, match="Smart Trader is locked"):
        validate_execution_strategy(
            "smart-trader", contract_type, barrier, duration, duration_unit
        )


def test_speed_bot_retains_its_existing_under_eight_contract():
    validate_execution_strategy("speed-bot", "DIGITUNDER", 8, 1, "t")


def test_unknown_strategy_is_rejected():
    with pytest.raises(ValueError, match="Unknown execution strategy"):
        validate_execution_strategy("hybrid-ai", "DIGITOVER", 3, 2, "t")
