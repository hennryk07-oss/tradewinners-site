import pytest

from market_analysis import analyze_market
from observer import analyze_observation


def test_observer_returns_market_analysis_without_execution_authority():
    result = analyze_observation({
        "account_type": "demo",
        "symbol": "R_100",
        "contract_type": "DIGITUNDER",
        "ticks": [
            {"quote": 100.1 + index * 0.001, "digit": index % 10, "epoch": index}
            for index in range(60)
        ],
    })
    assert result["sample_count"] == 60
    assert result["market_analysis"]["status"] == "analyzed"
    assert result["market_analysis"]["signal"] == "HOLD"
    assert result["execution_authority"] == "none"
    assert result["trade_decision"] == "not_authorized"


def test_market_analysis_requires_minimum_history():
    result = analyze_market([{"quote": 100.0} for _ in range(10)], "CALL")
    assert result["status"] == "insufficient_data"
    assert result["signal"] == "HOLD"


def test_digit_contracts_are_never_signaled_from_digit_frequency():
    ticks = [{"quote": 100 + index * 0.001, "digit": index % 10} for index in range(100)]
    result = analyze_market(ticks, "DIGITOVER")
    assert result["signal"] == "HOLD"
    assert "do not establish" in result["reason"]


def test_high_volatility_is_held():
    quotes = [100.0]
    for index in range(1, 40):
        quotes.append(quotes[-1] * (1.01 if index % 2 else 0.99))
    result = analyze_market([{"quote": quote} for quote in quotes], "CALL")
    assert result["regime"] == "high_volatility"
    assert result["signal"] == "HOLD"


def test_observer_rejects_oversized_tick_history():
    with pytest.raises(ValueError, match="600"):
        analyze_observation({
            "account_type": "demo", "symbol": "R_100", "contract_type": "CALL",
            "ticks": [{"quote": 100.0, "digit": 1, "epoch": 1}] * 601,
        })


def test_observer_rejects_invalid_tick_values():
    with pytest.raises(ValueError, match="quote"):
        analyze_observation({
            "account_type": "real", "symbol": "R_100", "contract_type": "CALL",
            "ticks": [{"quote": float("nan"), "digit": 1, "epoch": 1}],
        })



def test_flash_ai_observer_reports_under7_telemetry_without_execution_authority():
    result = analyze_observation({
        "strategy_id": "flash-ai-under7",
        "account_type": "demo",
        "symbol": "1HZ10V",
        "contract_type": "DIGITUNDER",
        "currency": "USD",
        "stake": 0.35,
        "ticks": [
            {"quote": 100.1 + index * 0.001, "digit": index % 10, "epoch": index}
            for index in range(60)
        ],
    })
    assert result["strategy_id"] == "flash-ai-under7"
    assert result["flash_ai_under7"]["recent_digit_count"] == 40
    assert result["flash_ai_under7"]["latest_digit"] == 9
    assert result["execution_authority"] == "none"
    assert result["trade_decision"] == "not_authorized"
