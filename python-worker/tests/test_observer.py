import pytest

from observer import analyze_observation


def test_observer_returns_descriptive_metrics_without_execution_authority():
    result = analyze_observation({
        "account_type": "demo",
        "symbol": "R_100",
        "contract_type": "DIGITUNDER",
        "ticks": [
            {"quote": 100.1, "digit": 1, "epoch": 1},
            {"quote": 100.2, "digit": 2, "epoch": 2},
            {"quote": 100.0, "digit": 0, "epoch": 3},
        ],
    })

    assert result["sample_count"] == 3
    assert result["last_digit_counts"] == [1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
    assert result["execution_authority"] == "none"
    assert result["trade_decision"] == "not_evaluated"


def test_observer_rejects_oversized_tick_history():
    with pytest.raises(ValueError, match="600"):
        analyze_observation({
            "account_type": "demo",
            "symbol": "R_100",
            "contract_type": "CALL",
            "ticks": [{}] * 601,
        })


def test_observer_rejects_invalid_tick_values():
    with pytest.raises(ValueError, match="quote"):
        analyze_observation({
            "account_type": "real",
            "symbol": "R_100",
            "contract_type": "CALL",
            "ticks": [{"quote": float("nan"), "digit": 1, "epoch": 1}],
        })
