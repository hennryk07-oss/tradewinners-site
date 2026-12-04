from __future__ import annotations

import time
import pytest
from pydantic import ValidationError

from tradewinners_engine.sniper_analysis import analyze_sniper_ticks
from tradewinners_engine.api import SniperExecutionRequest


def ticks(count: int, *, start: int | None = None, seed: int = 0):
    base = start if start is not None else int(time.time()) - count
    return [
        {"quote": 100.0 + i / 100, "digit": (i * 7 + seed) % 10, "epoch": base + i}
        for i in range(count)
    ]


def payload(values, account="CR123456"):
    return {"account_id": account, "account_type": "demo", "symbol": "1HZ10V", "ticks": values}


def test_analysis_ranks_all_digits_without_fabricating_probability():
    result = analyze_sniper_ticks(payload(ticks(700)))
    assert len(result["digit_statistics"]) == 10
    assert sorted(row["digit"] for row in result["digit_statistics"]) == list(range(10))
    assert len(result["best_single"]) == 1
    assert len(result["best_two"]) == 2
    assert len(result["best_three"]) == 3
    assert result["execution_authority"] == "none"
    assert result["forward_test"]["calibrated_confidence_available"] is False
    assert all(row["calibrated_confidence"] is None for row in result["forward_test"]["stats"])


def test_forward_test_uses_only_ticks_after_selection_and_scores_same_next_tick():
    first = ticks(600, seed=2)
    initial = analyze_sniper_ticks(payload(first, account="CR654321"))
    assert all(row["sample_count"] == 0 for row in initial["forward_test"]["stats"])
    next_tick = {"quote": 999.99, "digit": 7, "epoch": first[-1]["epoch"] + 1}
    updated = analyze_sniper_ticks(payload(first + [next_tick], account="CR654321"))
    selected = initial["ranked_candidates"][:3]
    stats = {row["digit"]: row for row in updated["forward_test"]["stats"]}
    assert all(stats[digit]["sample_count"] == 1 for digit in selected)
    assert all(stats[digit]["hits"] == int(digit == 7) for digit in selected)


def test_analysis_rejects_small_duplicate_out_of_order_and_invalid_tick_data():
    with pytest.raises(ValueError, match="500"):
        analyze_sniper_ticks(payload(ticks(499)))
    duplicate = ticks(500)
    duplicate[20]["epoch"] = duplicate[19]["epoch"]
    with pytest.raises(ValueError, match="strictly increasing"):
        analyze_sniper_ticks(payload(duplicate))
    invalid = ticks(500)
    invalid[30]["digit"] = 10
    with pytest.raises(ValueError, match="digit"):
        analyze_sniper_ticks(payload(invalid))


def test_sniper_execution_request_is_restricted_to_one_tick_digitmatch():
    valid = SniperExecutionRequest(
        access_token="temporary-secret-token", account_id="CR123456",
        symbol="1HZ10V", stake=0.35, barrier=7,
        idempotency_key="sniper-idempotency-001", signal_id="sniper-signal-001",
        max_concurrent=2, max_trades_per_session=10,
    )
    assert valid.contract_type == "DIGITMATCH"
    assert valid.duration == 1 and valid.duration_unit == "t"
    with pytest.raises(ValidationError):
        SniperExecutionRequest(
            access_token="temporary-secret-token", account_id="CR123456",
            symbol="1HZ10V", contract_type="DIGITOVER", stake=0.35, barrier=7,
            idempotency_key="sniper-idempotency-002", signal_id="sniper-signal-002",
        )
