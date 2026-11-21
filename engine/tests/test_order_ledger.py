import pytest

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
