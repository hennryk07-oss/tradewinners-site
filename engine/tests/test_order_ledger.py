import pytest
from datetime import datetime, timezone

from tradewinners_engine.order_ledger import (
    IdempotencyConflict, InvalidOrderTransition, OrderIntent, OrderLedger,
)


def intent(**overrides):
    values = dict(
        account_id="VRTC123456", idempotency_key="stable-key-0001",
        signal_id="strategy-signal-01", symbol="R_100", contract_type="CALL",
        stake=0.5, proposal_id="proposal-demo-123",
    )
    values.update(overrides)
    return OrderIntent(**values)


def test_prepare_is_persistent_and_idempotent(tmp_path):
    path = str(tmp_path / "orders.sqlite3")
    first = OrderLedger(path)
    saved, created = first.prepare(intent())
    assert created is True
    second = OrderLedger(path)
    repeated, created_again = second.prepare(intent())
    assert created_again is False
    assert repeated["order_id"] == saved["order_id"]
    assert repeated["status"] == "PREPARED"


def test_reusing_key_with_different_payload_is_conflict(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    ledger.prepare(intent())
    with pytest.raises(IdempotencyConflict):
        ledger.prepare(intent(stake=0.75))


def test_only_one_worker_can_claim_submission(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    assert ledger.claim_submission(order["order_id"]) is True
    assert ledger.claim_submission(order["order_id"]) is False
    assert ledger.get(order["order_id"])["status"] == "SUBMITTING"


def test_unknown_outcome_is_not_retried_automatically(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    assert ledger.claim_submission(order["order_id"])
    ledger.record_unknown(order["order_id"], "socket closed after send")
    assert ledger.claim_submission(order["order_id"]) is False
    assert ledger.get(order["order_id"])["status"] == "UNKNOWN"


def test_reconciliation_can_confirm_open_then_settled(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    ledger.claim_submission(order["order_id"])
    ledger.record_unknown(order["order_id"], "response timeout")
    ledger.record_open(order["order_id"], "contract-987")
    ledger.record_settled(order["order_id"], {"status": "won", "profit": 0.25, "payout": 0.75})
    saved = ledger.get(order["order_id"])
    assert saved["status"] == "SETTLED"
    assert saved["contract_id"] == "contract-987"
    assert [event["event_type"] for event in saved["events"]] == [
        "INTENT_PREPARED", "SUBMISSION_CLAIMED", "SUBMISSION_OUTCOME_UNKNOWN",
        "BROKER_CONFIRMED_OPEN", "CONTRACT_SETTLED",
    ]


def test_invalid_state_transition_is_rejected(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    with pytest.raises(InvalidOrderTransition):
        ledger.record_settled(order["order_id"], {"status": "won"})


def test_risk_context_counts_unresolved_orders_and_realized_daily_profit(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    as_of = datetime.now(timezone.utc)

    open_order, _ = ledger.prepare(intent(idempotency_key="stable-open-0001"))
    assert ledger.claim_submission(open_order["order_id"])
    ledger.record_open(open_order["order_id"], "123456")

    unknown_order, _ = ledger.prepare(intent(idempotency_key="stable-unknown-01"))
    assert ledger.claim_submission(unknown_order["order_id"])
    ledger.record_unknown(unknown_order["order_id"], "response lost")

    settled_order, _ = ledger.prepare(intent(idempotency_key="stable-settled-01"))
    assert ledger.claim_submission(settled_order["order_id"])
    ledger.record_open(settled_order["order_id"], "123457")
    ledger.record_settled(settled_order["order_id"], {"status": "won", "profit": 0.27})

    prepared_order, _ = ledger.prepare(intent(idempotency_key="stable-prepared-01"))

    context = ledger.risk_context("VRTC123456", as_of=as_of)
    assert context["trades_today"] == 3
    assert context["open_trades"] == 2  # UNKNOWN is conservatively treated as exposure.
    assert context["realized_daily_pnl"] == pytest.approx(0.27)
    assert context["timezone"] == "UTC"


def test_risk_context_rejects_naive_clock(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    with pytest.raises(ValueError, match="timezone-aware"):
        ledger.risk_context("VRTC123456", as_of=datetime(2026, 11, 21))
