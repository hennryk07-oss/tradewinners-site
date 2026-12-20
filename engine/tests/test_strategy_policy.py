import pytest

from tradewinners_engine.strategy_policy import validate_execution_strategy


@pytest.mark.parametrize(
    "contract_type,barrier",
    [("DIGITOVER", 3)],
)
def test_smart_trader_accepts_only_one_tick_over_three(contract_type, barrier):
    validate_execution_strategy("smart-trader", contract_type, barrier, 1, "t")


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITUNDER", 3, 1, "t"),
        ("DIGITOVER", 2, 1, "t"),
        ("DIGITOVER", 4, 1, "t"),
        ("DIGITUNDER", 5, 1, "t"),
        ("DIGITOVER", 3, 2, "t"),
        ("DIGITUNDER", 4, 1, "t"),
        ("DIGITOVER", 3, 1, "s"),
        ("CALL", None, 1, "t"),
    ],
)
def test_smart_trader_rejects_contracts_outside_one_tick_over_three(
    contract_type, barrier, duration, duration_unit
):
    with pytest.raises(ValueError, match="Smart Trader allows only"):
        validate_execution_strategy(
            "smart-trader", contract_type, barrier, duration, duration_unit
        )


def test_lite_bot_accepts_only_one_tick_over_two():
    validate_execution_strategy("lite-bot", "DIGITOVER", 2, 1, "t", entry_digit=3)


def test_lite_bot_accepts_under_seven_as_digit_eight_entry_or_marked_recovery():
    validate_execution_strategy("lite-bot", "DIGITUNDER", 7, 1, "t", recovery_mode=True, entry_digit=8)
    validate_execution_strategy("lite-bot", "DIGITUNDER", 7, 1, "t", recovery_mode=False, entry_digit=8)


@pytest.mark.parametrize(
    "contract_type,barrier,recovery_mode,entry_digit",
    [("DIGITOVER", 2, True, 3), ("DIGITUNDER", 7, False, 7), ("DIGITUNDER", 8, True, 8)],
)
def test_lite_bot_rejects_wrong_recovery_state(contract_type, barrier, recovery_mode, entry_digit):
    with pytest.raises(ValueError, match="Lite Bot requires"):
        validate_execution_strategy("lite-bot", contract_type, barrier, 1, "t", recovery_mode=recovery_mode, entry_digit=entry_digit)


@pytest.mark.parametrize(
    "contract_type,barrier,duration,duration_unit",
    [
        ("DIGITOVER", 3, 1, "t"),
        ("DIGITUNDER", 2, 1, "t"),
        ("DIGITOVER", 2, 2, "t"),
    ],
)
def test_lite_bot_rejects_contracts_outside_one_tick_over_two(
    contract_type, barrier, duration, duration_unit
):
    with pytest.raises(ValueError, match="Lite Bot allows only"):
        validate_execution_strategy("lite-bot", contract_type, barrier, duration, duration_unit, entry_digit=3)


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
