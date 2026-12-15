import pytest

from tradewinners_engine.strategy_policy import validate_execution_strategy


@pytest.mark.parametrize(
    "contract_type,barrier",
    [("DIGITOVER", 3)],
)
def test_smart_trader_accepts_only_three_tick_over_three(contract_type, barrier):
    validate_execution_strategy("smart-trader", contract_type, barrier, 3, "t")


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITUNDER", 3, 3, "t"),
        ("DIGITOVER", 2, 3, "t"),
        ("DIGITOVER", 4, 3, "t"),
        ("DIGITUNDER", 5, 3, "t"),
        ("DIGITOVER", 3, 2, "t"),
        ("DIGITUNDER", 4, 3, "t"),
        ("DIGITOVER", 3, 1, "s"),
        ("CALL", None, 1, "t"),
    ],
)
def test_smart_trader_rejects_contracts_outside_three_tick_over_three(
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


def test_robot_bot_accepts_only_one_tick_under_seven():
    validate_execution_strategy("robot-bot", "DIGITUNDER", 7, 1, "t")


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITUNDER", 8, 1, "t"),
        ("DIGITUNDER", 7, 2, "t"),
        ("DIGITOVER", 7, 1, "t"),
    ],
)
def test_robot_bot_rejects_contracts_outside_one_tick_under_seven(
    contract_type, barrier, duration, duration_unit
):
    with pytest.raises(ValueError, match="Robot Bot is locked"):
        validate_execution_strategy(
            "robot-bot", contract_type, barrier, duration, duration_unit
        )


def test_over4_accepts_only_one_tick_digit_over_four():
    validate_execution_strategy("over-4", "DIGITOVER", 4, 1, "t")


@pytest.mark.parametrize("contract_type,barrier,duration,unit", [
    ("DIGITOVER", 3, 1, "t"),
    ("DIGITUNDER", 4, 1, "t"),
    ("DIGITOVER", 4, 2, "t"),
    ("DIGITOVER", 4, 1, "s"),
])
def test_over4_rejects_contracts_outside_its_locked_policy(contract_type, barrier, duration, unit):
    with pytest.raises(ValueError, match="Over 4 is locked"):
        validate_execution_strategy("over-4", contract_type, barrier, duration, unit)
