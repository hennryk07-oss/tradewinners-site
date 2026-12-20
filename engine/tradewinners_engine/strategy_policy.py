from __future__ import annotations

from typing import Literal

StrategyId = Literal["smart-trader", "lite-bot", "speed-bot", "robot-bot"]


def validate_execution_strategy(
    strategy_id: str,
    contract_type: str,
    barrier: int | None,
    duration: int,
    duration_unit: str,
    recovery_mode: bool = False,
) -> None:
    """Enforce the bot-specific contract at the trusted execution boundary."""
    if strategy_id == "smart-trader":
        valid = (
            contract_type == "DIGITOVER"
            and barrier == 3
            and duration == 1
            and duration_unit == "t"
        )
        if not valid:
            raise ValueError(
                "Smart Trader allows only DIGITOVER barrier 3 for 1 tick."
            )
        return

    if strategy_id == "lite-bot":
        primary_valid = (
            not recovery_mode
            and contract_type == "DIGITOVER"
            and barrier == 2
            and duration == 1
            and duration_unit == "t"
        )
        recovery_valid = (
            recovery_mode
            and contract_type == "DIGITUNDER"
            and barrier == 7
            and duration == 1
            and duration_unit == "t"
        )
        if not (primary_valid or recovery_valid):
            raise ValueError("Lite Bot allows only Over 2 normally and one marked Under 7 recovery, both for 1 tick.")
        return

    if strategy_id == "speed-bot":
        valid = (
            contract_type == "DIGITUNDER"
            and barrier == 8
            and duration == 1
            and duration_unit == "t"
        )
        if not valid:
            raise ValueError("Speed Bot is locked to DIGITUNDER barrier 8 for 1 tick.")
        return

    if strategy_id == "robot-bot":
        valid = (
            contract_type == "DIGITUNDER"
            and barrier == 7
            and duration == 1
            and duration_unit == "t"
        )
        if not valid:
            raise ValueError("Robot Bot is locked to DIGITUNDER barrier 7 for 1 tick.")
        return

    raise ValueError("Unknown execution strategy.")
