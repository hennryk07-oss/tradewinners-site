from __future__ import annotations

from typing import Literal

StrategyId = Literal["smart-trader", "speed-bot"]


def validate_execution_strategy(
    strategy_id: str,
    contract_type: str,
    barrier: int | None,
    duration: int,
    duration_unit: str,
) -> None:
    """Enforce the bot-specific contract at the trusted execution boundary."""
    if strategy_id == "smart-trader":
        valid = (
            (contract_type == "DIGITOVER" and barrier == 3)
            or (contract_type == "DIGITUNDER" and barrier == 4)
        ) and duration == 1 and duration_unit == "t"
        if not valid:
            raise ValueError(
                "Smart Trader allows only DIGITOVER barrier 3 or DIGITUNDER barrier 4 for 1 tick."
            )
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

    raise ValueError("Unknown execution strategy.")
