from tradewinners_engine.modules.contracts import MarketTick, StrategyCandidate, RiskAuthorization, DigitObservation
from tradewinners_engine.modules.market_data import validate_market_tick
from tradewinners_engine.modules.digit_recognition import recognize_last_digit
from tradewinners_engine.modules.data_processor import normalize_observations
from tradewinners_engine.modules.digit_picker import rank_observed_digits
from tradewinners_engine.modules.sniper_timing import evaluate_entry_window
from tradewinners_engine.modules.sniper_target import evaluate_over4_candidate
from tradewinners_engine.modules.risk_gate import authorize_over4_demo
from tradewinners_engine.modules.decision import authorize_over4_decision
from tradewinners_engine.modules.settlement import validate_broker_settlement
from tradewinners_engine.modules.metrics import summarize_engine_metrics
import pytest

def test_tick_validation_and_digit_recognition_use_market_pip_size():
    tick = MarketTick("R_100", "123.456", 100, "0.001", "seq-1")
    assert validate_market_tick(tick, now_epoch=101)["symbol"] == "R_100"
    assert recognize_last_digit(tick).digit == 6

def test_stale_tick_is_rejected():
    with pytest.raises(ValueError, match="stale"):
        validate_market_tick(MarketTick("R_100", "123.456", 90, "0.001", "seq-1"), now_epoch=100)

def test_data_processor_deduplicates_and_orders_events():
    rows = [DigitObservation("R_100", 2, 102, "b"), DigitObservation("R_100", 1, 101, "a"), DigitObservation("R_100", 9, 103, "a")]
    normalized = normalize_observations(rows)
    assert [item.epoch for item in normalized] == [102, 103]
    assert normalized[-1].digit == 9

def test_digit_picker_is_descriptive_not_predictive():
    result = rank_observed_digits([DigitObservation("R_100", 4, 1, "a"), DigitObservation("R_100", 4, 2, "b"), DigitObservation("R_100", 1, 3, "c")])
    assert result["ranked_digits"][0]["digit"] == 4
    assert result["predictive_authority"] == "none"

def test_over4_target_requires_validated_positive_out_of_sample_edge():
    candidate = StrategyCandidate("over-4", "R_100", "DIGITOVER", 4, 1, "t", 8, 100, 6000, 0.01, True)
    assert evaluate_over4_candidate(candidate)["eligible"] is True
    weak = StrategyCandidate("over-4", "R_100", "DIGITOVER", 4, 1, "t", 8, 100, 6000, -0.01, True)
    assert not evaluate_over4_candidate(weak)["eligible"]

def test_strict_risk_is_demo_only_fixed_stake_and_one_open_trade():
    good = authorize_over4_demo(account_type="demo", balance=100, requested_stake=0.35, realized_daily_pnl=0, trades_today=0, open_trades=0)
    assert good.approved and good.stake == 0.35
    assert not authorize_over4_demo(account_type="real", balance=100, requested_stake=0.35, realized_daily_pnl=0, trades_today=0, open_trades=0).approved
    assert not authorize_over4_demo(account_type="demo", balance=100, requested_stake=0.70, realized_daily_pnl=0, trades_today=0, open_trades=0).approved
    assert not authorize_over4_demo(account_type="demo", balance=100, requested_stake=0.35, realized_daily_pnl=0, trades_today=0, open_trades=1).approved

def test_decision_rejects_expired_signal_and_authorizes_only_validated_demo_command():
    candidate = StrategyCandidate("over-4", "R_100", "DIGITOVER", 4, 1, "t", 8, 100, 6000, 0.01, True)
    risk = RiskAuthorization(True, "demo", 0.35, "approved")
    cmd, reason = authorize_over4_decision(candidate=candidate, risk=risk, now_epoch=101, signal_id="signal-123")
    assert cmd is not None and cmd.account_type == "demo" and cmd.barrier == 4
    expired, reason = authorize_over4_decision(candidate=candidate, risk=risk, now_epoch=104, signal_id="signal-124")
    assert expired is None and reason == "signal_expired_or_future_dated"

def test_settlement_requires_exact_broker_contract_id():
    with pytest.raises(ValueError, match="does not match"):
        validate_broker_settlement(requested_contract_id="123", broker_contract={"contract_id":"456","is_sold":True,"profit":1})
    result = validate_broker_settlement(requested_contract_id="123", broker_contract={"contract_id":"123","is_sold":True,"profit":0.2})
    assert result["settled"] and result["authoritative"]

def test_metrics_report_observed_latency_only():
    result = summarize_engine_metrics([10, 20, 30], ticks_seen=3, ticks_rejected=1)
    assert result["latency_mean_ms"] == 20 and result["ticks_rejected"] == 1
