from tradewinners_engine.intelligence.digit_statistics import analyze_digit_sequence, wilson_interval
from tradewinners_engine.intelligence.market_regime import analyze_market_regime
from tradewinners_engine.intelligence.online_learning import RiverOnlineShadowModel\nfrom tradewinners_engine.intelligence.backtesting import walk_forward_over_barrier


def test_all_ten_digits_are_counted_and_frequencies_sum_to_one():
    result = analyze_digit_sequence(list(range(10)) * 10, barrier=4)
    assert result["digit_counts"] == [10] * 10
    assert abs(sum(result["digit_frequencies"]) - 1.0) < 1e-12
    assert result["qualifying_digits"] == [5, 6, 7, 8, 9]
    assert result["over_barrier_wins"] == 50
    assert result["trade_authorized"] is False


def test_over_four_is_strictly_digits_five_through_nine():
    result = analyze_digit_sequence([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], barrier=4)
    assert result["over_barrier_wins"] == 5
    assert result["over_barrier_observed_rate"] == 0.5


def test_markov_counts_are_chronological_and_bounded():
    result = analyze_digit_sequence([1, 2, 1, 2, 2, 9], barrier=4)
    assert result["markov_transition_counts"][1][2] == 2
    assert result["markov_transition_counts"][2][1] == 1
    assert result["markov_transition_counts"][2][2] == 1
    assert result["sample_size"] == 6


def test_wilson_interval_contains_observed_rate():
    low, high = wilson_interval(60, 100)
    assert low < 0.6 < high


def test_rejects_invalid_digits_and_barriers():
    import pytest
    with pytest.raises(ValueError):
        analyze_digit_sequence([0, 1, 10])
    with pytest.raises(ValueError):
        analyze_digit_sequence([0, 1], barrier=9)


def test_regime_engine_is_explicitly_non_executable_when_data_is_short():
    result = analyze_market_regime([1, 2, 3, 4])
    assert result["status"] == "insufficient_data"
    assert result["execution_authority"] == "none"
    assert result["change_points"]["available"] is False


def test_walk_forward_backtest_uses_chronological_holdout_and_never_authorizes():\n    result = walk_forward_over_barrier(list(range(10)) * 30, barrier=4, splits=5)\n    assert result[\"aggregate_test\"][\"observations\"] > 0\n    assert result[\"aggregate_test\"][\"wins\"] == result[\"aggregate_test\"][\"observations\"] // 2\n    assert result[\"execution_authority\"] == \"none\"\n\n\ndef test_river_engine_never_returns_trade_authority():
    model = RiverOnlineShadowModel()
    snapshot = model.observe({"last_digit": 2.0, "frequency_2": 0.3}, True)
    assert snapshot["trade_authorized"] is False
    assert snapshot["model_purpose"] == "shadow_evaluation_only"
