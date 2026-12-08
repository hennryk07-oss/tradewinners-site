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
    as_of = datetime.now(timezone.utc)

    context = ledger.risk_context("VRTC123456", as_of=as_of)
    assert context["trades_today"] == 3
    assert context["open_trades"] == 2  # UNKNOWN is conservatively treated as exposure.
    assert context["realized_daily_pnl"] == pytest.approx(0.27)
    assert context["timezone"] == "UTC"


def test_risk_context_rejects_naive_clock(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    with pytest.raises(ValueError, match="timezone-aware"):
        ledger.risk_context("VRTC123456", as_of=datetime(2026, 11, 21))



def test_demo_and_real_order_history_are_isolated_for_same_account_id(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    demo, _ = ledger.prepare(intent(idempotency_key="demo-order-key-001", account_type="demo"))
    real, _ = ledger.prepare(intent(idempotency_key="real-order-key-001", account_type="real"))
    assert demo["account_type"] == "demo"
    assert real["account_type"] == "real"

    assert ledger.claim_submission(demo["order_id"])
    ledger.record_open(demo["order_id"], "demo-contract-1")
    ledger.record_settled(demo["order_id"], {"status": "won", "profit": 0.40})

    assert ledger.claim_submission(real["order_id"])
    ledger.record_unknown(real["order_id"], "real response lost")

    demo_context = ledger.risk_context("VRTC123456", account_type="demo")
    real_context = ledger.risk_context("VRTC123456", account_type="real")
    assert demo_context["trades_today"] == 1
    assert demo_context["open_trades"] == 0
    assert demo_context["realized_daily_pnl"] == pytest.approx(0.40)
    assert real_context["trades_today"] == 1
    assert real_context["open_trades"] == 1
    assert real_context["realized_daily_pnl"] == 0


def test_existing_legacy_database_migrates_orders_to_demo(tmp_path):
    import sqlite3

    path = str(tmp_path / "legacy.sqlite3")
    conn = sqlite3.connect(path)
    conn.executescript("""
        CREATE TABLE orders (
            order_id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL,
            signal_id TEXT NOT NULL, symbol TEXT NOT NULL, contract_type TEXT NOT NULL,
            stake REAL NOT NULL, proposal_id TEXT NOT NULL, status TEXT NOT NULL,
            contract_id TEXT, result_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            UNIQUE(account_id, idempotency_key)
        );
        CREATE TABLE order_events (
            event_id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL REFERENCES orders(order_id),
            event_type TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL
        );
        INSERT INTO orders VALUES(
            'legacy-order','VRTC123456','legacy-key-0001','hash','signal-legacy',
            'R_100','CALL',0.5,'proposal-legacy','PREPARED',NULL,NULL,
            '2026-11-22T00:00:00+00:00','2026-11-22T00:00:00+00:00'
        );
        INSERT INTO order_events(order_id,event_type,details_json,created_at)
        VALUES('legacy-order','LEGACY_EVENT','{}','2026-11-22T00:00:00+00:00');
    """)
    conn.commit()
    conn.close()

    ledger = OrderLedger(path)
    legacy = ledger.get("legacy-order")
    assert legacy["account_type"] == "demo"
    assert ledger.risk_context("VRTC123456", account_type="demo")["trades_today"] == 0
    assert ledger.risk_context("VRTC123456", account_type="real")["trades_today"] == 0

    # The migrated database must allow the same idempotency key in the other
    # account mode while continuing to deduplicate within Demo.
    real, created = ledger.prepare(intent(
        idempotency_key="legacy-key-0001", account_type="real"
    ))
    assert created is True
    assert real["account_type"] == "real"
    repeated_demo, demo_created = ledger.prepare(intent(
        idempotency_key="legacy-key-0001", account_type="demo",
        signal_id="signal-legacy", proposal_id="proposal-legacy"
    ))
    assert demo_created is False
    assert repeated_demo["order_id"] == legacy["order_id"]

    with ledger._connection() as migrated:
        assert migrated.execute("PRAGMA foreign_key_check").fetchall() == []
        assert migrated.execute(
            "SELECT COUNT(*) FROM order_events WHERE order_id='legacy-order'"
        ).fetchone()[0] == 1



def broker_snapshot(*, account_type="demo", account_id="VRTC123456", open_contracts=None, closed_trades=None):
    return {
        "account_id": account_id,
        "account_type": account_type,
        "date_from": 1795305600,
        "date_to": 1795391999,
        "fetched_at": 1795340000,
        "open_contracts": open_contracts or [],
        "closed_trades": closed_trades or [],
        "profit_table_complete": True,
    }


def test_broker_reconciliation_import_is_idempotent_and_updates_open_to_closed(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    opened = {"contract_id": 123456, "buy_price": 0.5, "payout": 0.9,
              "purchase_time": 1795330000, "contract_type": "CALL"}
    first = ledger.import_broker_reconciliation(
        broker_snapshot(open_contracts=[opened])
    )
    second = ledger.import_broker_reconciliation(
        broker_snapshot(closed_trades=[{
            "contract_id": 123456, "buy_price": 0.5, "sell_price": 0.9,
            "payout": 0.9, "purchase_time": 1795330000, "sell_time": 1795330060,
            "contract_type": "CALL",
        }])
    )
    assert first["broker_contracts_upserted"] == 1
    assert second["broker_contracts_upserted"] == 1
    assert second["external_broker_contracts"] == 1
    summary = ledger.broker_reconciliation_summary("VRTC123456", account_type="demo")
    assert summary["open_contracts"] == 0
    assert summary["closed_contracts"] == 1
    assert summary["latest_snapshot"]["profit_table_complete"] == 1


def test_broker_contracts_are_isolated_between_demo_and_real(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    record = {"contract_id": 7654321, "buy_price": 1.0, "payout": 1.8,
              "purchase_time": 1795330000}
    ledger.import_broker_reconciliation(
        broker_snapshot(account_type="demo", open_contracts=[record])
    )
    ledger.import_broker_reconciliation(
        broker_snapshot(account_type="real", closed_trades=[{
            **record, "sell_price": 1.8, "sell_time": 1795330060,
        }])
    )
    demo = ledger.broker_reconciliation_summary("VRTC123456", account_type="demo")
    real = ledger.broker_reconciliation_summary("VRTC123456", account_type="real")
    assert demo["open_contracts"] == 1
    assert demo["closed_contracts"] == 0
    assert real["open_contracts"] == 0
    assert real["closed_contracts"] == 1


def test_broker_reconciliation_matches_local_order_without_changing_it(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    ledger.claim_submission(order["order_id"])
    ledger.record_open(order["order_id"], "998877")
    result = ledger.import_broker_reconciliation(
        broker_snapshot(open_contracts=[{"contract_id": 998877, "buy_price": 0.5}])
    )
    assert result["matched_local_orders"] == 1
    assert result["external_broker_contracts"] == 0
    assert ledger.get(order["order_id"])["status"] == "OPEN"
    assert result["risk_context_updated"] is False


def test_broker_reconciliation_rejects_account_mode_mismatch(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    with pytest.raises(ValueError, match="account_type"):
        ledger.import_broker_reconciliation(
            broker_snapshot(account_type="live")
        )


def test_broker_risk_context_uses_fresh_complete_snapshot_and_deduplicates_local_orders(tmp_path):
    from datetime import datetime, timezone

    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    as_of = datetime(2026, 11, 22, 9, 34, tzinfo=timezone.utc)
    order, _ = ledger.prepare(intent())
    ledger.claim_submission(order["order_id"])
    ledger.record_open(order["order_id"], "123456")
    with ledger._connection() as conn:
        conn.execute(
            "UPDATE orders SET created_at=? WHERE order_id=?",
            ("2026-11-22T09:00:00+00:00", order["order_id"]),
        )

    ledger.import_broker_reconciliation(broker_snapshot(
        open_contracts=[{
            "contract_id": 123456, "buy_price": 0.5,
            "purchase_time": 1795330000,
        }],
        closed_trades=[{
            "contract_id": 654321, "buy_price": 0.5, "sell_price": 0.9,
            "profit": 0.4, "purchase_time": 1795330100, "sell_time": 1795330160,
        }],
    ))

    context = ledger.broker_risk_context("VRTC123456", account_type="demo", as_of=as_of)
    assert context["eligible"] is True
    assert context["trades_today"] == 2
    assert context["open_trades"] == 1
    assert context["realized_daily_pnl"] == pytest.approx(0.4)


def test_broker_risk_context_ignores_incomplete_or_stale_snapshots(tmp_path):
    from datetime import datetime, timezone

    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    as_of = datetime(2026, 11, 22, 12, 0, tzinfo=timezone.utc)
    incomplete = broker_snapshot(closed_trades=[{
        "contract_id": 654321, "buy_price": 0.5, "sell_price": 0.9,
        "purchase_time": 1795330100, "sell_time": 1795330160,
    }])
    incomplete["profit_table_complete"] = False
    ledger.import_broker_reconciliation(incomplete)
    result = ledger.broker_risk_context("VRTC123456", account_type="demo", as_of=as_of)
    assert result["eligible"] is False
    assert result["reason"] == "snapshot_incomplete_stale_or_not_full_day"

    stale = broker_snapshot(closed_trades=[{
        "contract_id": 654322, "buy_price": 0.5, "sell_price": 0.9,
        "purchase_time": 1795330100, "sell_time": 1795330160,
    }])
    stale["fetched_at"] = 1795340000
    ledger.import_broker_reconciliation(stale)
    result = ledger.broker_risk_context("VRTC123456", account_type="demo", as_of=as_of)
    assert result["eligible"] is False
    assert result["reason"] == "snapshot_incomplete_stale_or_not_full_day"


def test_broker_risk_context_isolated_by_account_type(tmp_path):
    from datetime import datetime, timezone

    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    as_of = datetime(2026, 11, 22, 9, 34, tzinfo=timezone.utc)
    ledger.import_broker_reconciliation(broker_snapshot(
        account_type="demo",
        closed_trades=[{
            "contract_id": 654321, "buy_price": 0.5, "sell_price": 0.1,
            "profit": -0.4, "purchase_time": 1795330100, "sell_time": 1795330160,
        }],
    ))
    demo = ledger.broker_risk_context("VRTC123456", account_type="demo", as_of=as_of)
    real = ledger.broker_risk_context("VRTC123456", account_type="real", as_of=as_of)
    assert demo["eligible"] is True
    assert demo["realized_daily_pnl"] == pytest.approx(-0.4)
    assert real["eligible"] is False



@pytest.mark.parametrize("contract_type", [
    "CALL", "PUT", "HIGHER", "LOWER", "DIGITEVEN", "DIGITODD",
    "DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF",
])
def test_order_intent_accepts_supported_deriv_contract_types(contract_type):
    saved = intent(contract_type=contract_type)
    assert saved.contract_type == contract_type


def test_fresh_broker_closed_contract_resolves_matching_local_open_exposure(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent())
    assert ledger.claim_submission(order["order_id"])
    ledger.record_open(order["order_id"], "998877")
    now = datetime.now(timezone.utc)
    now_epoch = int(now.timestamp())
    day_start_epoch = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    ledger.import_broker_reconciliation({
        "account_id": "VRTC123456", "account_type": "demo",
        "date_from": day_start_epoch, "date_to": now_epoch + 300,
        "fetched_at": now_epoch, "profit_table_complete": True,
        "open_contracts": [],
        "closed_trades": [{
            "contract_id": "998877", "buy_price": 0.5, "sell_price": 0.9,
            "profit": 0.4, "purchase_time": now_epoch - 120, "sell_time": now_epoch - 60,
        }],
    })
    context = ledger.broker_risk_context("VRTC123456", account_type="demo", as_of=now)
    assert context["eligible"] is True
    assert context["open_trades"] == 0
    assert context["trades_today"] == 1
    assert context["realized_daily_pnl"] == pytest.approx(0.4)


def test_same_idempotency_key_is_independent_between_demo_and_real(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    demo, demo_created = ledger.prepare(intent(
        idempotency_key="shared-account-key-001", account_type="demo"
    ))
    real, real_created = ledger.prepare(intent(
        idempotency_key="shared-account-key-001", account_type="real"
    ))

    assert demo_created is True
    assert real_created is True
    assert demo["order_id"] != real["order_id"]
    assert demo["account_type"] == "demo"
    assert real["account_type"] == "real"

    repeated_demo, demo_recreated = ledger.prepare(intent(
        idempotency_key="shared-account-key-001", account_type="demo"
    ))
    repeated_real, real_recreated = ledger.prepare(intent(
        idempotency_key="shared-account-key-001", account_type="real"
    ))
    assert demo_recreated is False
    assert real_recreated is False
    assert repeated_demo["order_id"] == demo["order_id"]
    assert repeated_real["order_id"] == real["order_id"]


def test_risk_context_counts_open_exposure_from_positions_opened_before_today(tmp_path):
    ledger = OrderLedger(str(tmp_path / "orders.sqlite3"))
    order, _ = ledger.prepare(intent(idempotency_key="old-open-exposure-001", stake=1.25))
    assert ledger.claim_submission(order["order_id"])
    ledger.record_open(order["order_id"], "contract-old-001")
    with ledger._connection() as conn:
        conn.execute(
            "UPDATE orders SET created_at=? WHERE order_id=?",
            ("2020-01-01T00:00:00+00:00", order["order_id"]),
        )
    context = ledger.risk_context("VRTC123456")
    assert context["trades_today"] == 0
    assert context["open_trades"] == 1
    assert context["open_exposure"] == pytest.approx(1.25)


def test_flash_bot_session_counts_only_verified_settlements_and_stops_at_five(tmp_path):
    ledger = OrderLedger(str(tmp_path / "flash-bot.sqlite3"))
    session = ledger.start_flash_session("flash-session-0001", "CR12345", "demo", "1HZ10V", 0.5)
    assert session["status"] == "RUNNING"
    assert session["settled_count"] == 0

    for trade_number in range(1, 6):
        order, created = ledger.prepare(intent(
            account_id="CR12345",
            account_type="demo",
            idempotency_key=f"flash-order-{trade_number:02d}",
            signal_id=f"flash-session-0001:{trade_number}",
            symbol="1HZ10V",
            contract_type="DIGITMATCH",
            stake=0.5,
            proposal_id=f"proposal-{trade_number}",
        ))
        assert created
        ledger.prepare_flash_session_order("flash-session-0001", trade_number, order["order_id"], 7)
        ledger.claim_submission(order["order_id"])
        ledger.record_open(order["order_id"], f"contract-{trade_number}")
        ledger.update_flash_session_order("flash-session-0001", order["order_id"], "OPEN")
        result = {"status": "won" if trade_number == 1 else "lost", "profit": 0.4 if trade_number == 1 else -0.5}
        ledger.record_settled(order["order_id"], result)
        session = ledger.record_flash_session_settlement("flash-session-0001", order["order_id"], result)
        assert session["settled_count"] == trade_number

    assert session["status"] == "COMPLETE"
    assert len([item for item in session["orders"] if item["status"] == "SETTLED"]) == 5
    assert session["total_profit"] == pytest.approx(-1.6)


def test_flash_bot_session_blocks_overlapping_orders_and_is_idempotent(tmp_path):
    ledger = OrderLedger(str(tmp_path / "flash-bot-guards.sqlite3"))
    ledger.start_flash_session("flash-session-0002", "CR12345", "demo", "1HZ10V", 0.35)
    order, _ = ledger.prepare(intent(
        account_id="CR12345", account_type="demo", idempotency_key="flash-order-open-01",
        signal_id="flash-session-0002:1", symbol="1HZ10V", contract_type="DIGITMATCH",
        stake=0.35, proposal_id="proposal-open",
    ))
    ledger.prepare_flash_session_order("flash-session-0002", 1, order["order_id"], 3)
    with pytest.raises(ValueError, match="pending or unresolved"):
        other, _ = ledger.prepare(intent(
            account_id="CR12345", account_type="demo", idempotency_key="flash-order-open-02",
            signal_id="flash-session-0002:1:retry", symbol="1HZ10V", contract_type="DIGITMATCH",
            stake=0.35, proposal_id="proposal-open-2",
        ))
        ledger.prepare_flash_session_order("flash-session-0002", 1, other["order_id"], 3)
