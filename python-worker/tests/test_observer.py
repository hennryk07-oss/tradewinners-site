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


from ai_bot_engines import analyze_ai_bot_tick, build_ai_bot_execution_plan


def test_ai_bot_python_engine_builds_over2_only_for_zero_and_one():
    for digit in (0, 1):
        plan = build_ai_bot_execution_plan(digit)
        assert plan["eligible"] is True
        assert plan["contract_type"] == "DIGITOVER"
        assert plan["barrier"] == "2"
        assert plan["duration"] == 1
        assert plan["execution_authority"] == "none"


def test_ai_bot_python_engine_never_triggers_for_other_digits():
    for digit in (2, 3, 4, 5, 6, 7, 8, 9):
        assert build_ai_bot_execution_plan(digit)["eligible"] is False


def test_ai_bot_python_analysis_is_bounded_and_observational():
    result = analyze_ai_bot_tick({
        "symbol": "R_50",
        "ticks": [{"quote": 100.0 + i * 0.01, "digit": i % 10, "epoch": 1800000000 + i} for i in range(30)],
    })
    assert result["sample_count"] == 30
    assert result["execution_plan"]["eligible"] is False
    assert result["analysis_only"] is True
    assert result["execution_authority"] == "none"


def test_ai_bot_python_engine_rejects_unbounded_or_invalid_ticks():
    with pytest.raises(ValueError, match="30"):
        analyze_ai_bot_tick({"ticks": [{"quote": 100.0, "digit": 0, "epoch": 1}] * 31})
    with pytest.raises(ValueError, match="quote"):
        analyze_ai_bot_tick({"ticks": [{"quote": float("nan"), "digit": 0, "epoch": 1}]})



def test_sniper_python_observer_reports_bounded_digit_telemetry_only():
    from sniper_digit_match import analyze_sniper_observation

    result = analyze_sniper_observation({
        "account_id": "CR12345",
        "account_type": "demo",
        "symbol": "1HZ10V",
        "ticks": [
            {"quote": 100.0 + index * 0.01, "digit": digit, "epoch": 1800000000 + index}
            for index, digit in enumerate([1, 1, 2, 3, 3, 3, 9, 0, 1, 2, 2, 2])
        ],
    })
    assert result["strategy_id"] == "sniper-digit-match"
    assert result["sample_count"] == 12
    assert result["latest_digit"] == 2
    assert result["latest_run_length"] == 3
    assert result["longest_run_length"] == 3
    assert len(result["digit_frequencies"]) == 10
    assert result["execution_authority"] == "none"
    assert result["trade_decision"] == "not_authorized"


def test_sniper_python_observer_rejects_more_than_30_ticks():
    from sniper_digit_match import analyze_sniper_observation
    import pytest

    with pytest.raises(ValueError, match="30"):
        analyze_sniper_observation({"ticks": [
            {"quote": 100.0, "digit": 1, "epoch": index + 1} for index in range(31)
        ]})


def test_sniper_python_observer_rejects_invalid_digits():
    from sniper_digit_match import analyze_sniper_observation
    import pytest

    with pytest.raises(ValueError, match="digit"):
        analyze_sniper_observation({"ticks": [{"quote": 100.0, "digit": 10, "epoch": 1}]})
