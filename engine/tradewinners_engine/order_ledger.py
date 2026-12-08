from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class OrderIntent(BaseModel):
    """A durable order intent. Credentials are never persisted."""
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    account_type: str = Field(default="demo", pattern=r"^(demo|real)$")
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    contract_type: str = Field(pattern=r"^(CALL|PUT|HIGHER|LOWER|DIGITEVEN|DIGITODD|DIGITOVER|DIGITUNDER|DIGITMATCH|DIGITDIFF)$")
    stake: float = Field(gt=0, le=1000)
    proposal_id: str = Field(min_length=1, max_length=160)


class OrderLedgerError(Exception):
    pass


class IdempotencyConflict(OrderLedgerError):
    pass


class InvalidOrderTransition(OrderLedgerError):
    pass


class OrderLedger:
    """SQLite-backed order journal with atomic idempotency and state transitions."""

    def __init__(self, database_path: str) -> None:
        self.database_path = database_path
        if database_path != ":memory:":
            Path(database_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.database_path, timeout=10, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=10000")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    @contextmanager
    def _connection(self):
        conn = self._connect()
        try:
            yield conn
        finally:
            conn.close()

    def _initialize(self) -> None:
        with self._connection() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS orders (
                    order_id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    account_type TEXT NOT NULL DEFAULT 'demo' CHECK(account_type IN ('demo','real')),
                    idempotency_key TEXT NOT NULL,
                    request_hash TEXT NOT NULL,
                    signal_id TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    contract_type TEXT NOT NULL,
                    stake REAL NOT NULL CHECK(stake > 0),
                    proposal_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN
                        ('PREPARED','SUBMITTING','OPEN','UNKNOWN','SETTLED','REJECTED')),
                    contract_id TEXT,
                    result_json TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE(account_type, account_id, idempotency_key)
                );
                CREATE INDEX IF NOT EXISTS idx_orders_account_status
                    ON orders(account_id, status);
                CREATE INDEX IF NOT EXISTS idx_orders_account_created
                    ON orders(account_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_orders_account_updated
                    ON orders(account_id, updated_at);
                CREATE TABLE IF NOT EXISTS order_events (
                    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_id TEXT NOT NULL REFERENCES orders(order_id),
                    event_type TEXT NOT NULL,
                    details_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_order_events_order
                    ON order_events(order_id, event_id);
            """)
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(orders)").fetchall()}
            if "account_type" not in columns:
                conn.execute(
                    "ALTER TABLE orders ADD COLUMN account_type TEXT NOT NULL DEFAULT 'demo' "
                    "CHECK(account_type IN ('demo','real'))"
                )
            # Older databases used UNIQUE(account_id, idempotency_key), which
            # accidentally coupled Demo and Real idempotency when their account IDs
            # matched. Rebuild the table with the selected account mode in the key.
            unique_scopes = []
            for index in conn.execute("PRAGMA index_list(orders)").fetchall():
                if index["unique"]:
                    index_name = str(index["name"]).replace('"', '""')
                    columns_for_index = conn.execute(
                        f'PRAGMA index_info("{index_name}")'
                    ).fetchall()
                    unique_scopes.append(tuple(column["name"] for column in columns_for_index))
            legacy_scope = ("account_id", "idempotency_key")
            if legacy_scope in unique_scopes:
                conn.execute("PRAGMA foreign_keys=OFF")
                try:
                    conn.execute("BEGIN IMMEDIATE")
                    conn.execute("""
                        CREATE TABLE orders_new (
                            order_id TEXT PRIMARY KEY,
                            account_id TEXT NOT NULL,
                            account_type TEXT NOT NULL DEFAULT 'demo'
                                CHECK(account_type IN ('demo','real')),
                            idempotency_key TEXT NOT NULL,
                            request_hash TEXT NOT NULL,
                            signal_id TEXT NOT NULL,
                            symbol TEXT NOT NULL,
                            contract_type TEXT NOT NULL,
                            stake REAL NOT NULL CHECK(stake > 0),
                            proposal_id TEXT NOT NULL,
                            status TEXT NOT NULL CHECK(status IN
                                ('PREPARED','SUBMITTING','OPEN','UNKNOWN','SETTLED','REJECTED')),
                            contract_id TEXT,
                            result_json TEXT,
                            created_at TEXT NOT NULL,
                            updated_at TEXT NOT NULL,
                            UNIQUE(account_type, account_id, idempotency_key)
                        )
                    """)
                    conn.execute("""
                        INSERT INTO orders_new (
                            order_id, account_id, account_type, idempotency_key,
                            request_hash, signal_id, symbol, contract_type, stake,
                            proposal_id, status, contract_id, result_json, created_at, updated_at
                        )
                        SELECT
                            order_id, account_id, account_type, idempotency_key,
                            request_hash, signal_id, symbol, contract_type, stake,
                            proposal_id, status, contract_id, result_json, created_at, updated_at
                        FROM orders
                    """)
                    conn.execute("DROP TABLE orders")
                    conn.execute("ALTER TABLE orders_new RENAME TO orders")
                    conn.execute(
                        "CREATE INDEX idx_orders_account_status ON orders(account_id, status)"
                    )
                    conn.execute(
                        "CREATE INDEX idx_orders_account_created ON orders(account_id, created_at)"
                    )
                    conn.execute(
                        "CREATE INDEX idx_orders_account_updated ON orders(account_id, updated_at)"
                    )
                    conn.execute(
                        "CREATE INDEX idx_orders_account_type_status "
                        "ON orders(account_type, account_id, status)"
                    )
                    # Rebuild the idempotency digest using the current canonical payload,
                    # including the migrated Demo account scope.
                    for legacy_row in conn.execute("SELECT * FROM orders").fetchall():
                        legacy_intent = OrderIntent(
                            account_id=legacy_row["account_id"],
                            account_type=legacy_row["account_type"],
                            idempotency_key=legacy_row["idempotency_key"],
                            signal_id=legacy_row["signal_id"],
                            symbol=legacy_row["symbol"],
                            contract_type=legacy_row["contract_type"],
                            stake=legacy_row["stake"],
                            proposal_id=legacy_row["proposal_id"],
                        )
                        canonical = self._request_data(legacy_intent)
                        digest = hashlib.sha256(
                            json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode()
                        ).hexdigest()
                        conn.execute("UPDATE orders SET request_hash=? WHERE order_id=?",
                                     (digest, legacy_row["order_id"]))
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    conn.execute("PRAGMA foreign_keys=ON")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_orders_account_type_status "
                "ON orders(account_type, account_id, status)"
            )
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS flash_bot_sessions (
                    session_id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    account_type TEXT NOT NULL CHECK(account_type IN ('demo','real')),
                    symbol TEXT NOT NULL,
                    stake REAL NOT NULL CHECK(stake > 0),
                    status TEXT NOT NULL CHECK(status IN ('RUNNING','STOPPED','COMPLETE')),
                    settled_count INTEGER NOT NULL DEFAULT 0 CHECK(settled_count BETWEEN 0 AND 5),
                    total_profit REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_flash_bot_sessions_account
                    ON flash_bot_sessions(account_type, account_id, status);
                CREATE TABLE IF NOT EXISTS flash_bot_session_orders (
                    order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
                    session_id TEXT NOT NULL REFERENCES flash_bot_sessions(session_id),
                    trade_number INTEGER NOT NULL CHECK(trade_number BETWEEN 1 AND 5),
                    digit INTEGER NOT NULL CHECK(digit BETWEEN 0 AND 9),
                    status TEXT NOT NULL CHECK(status IN ('PENDING','OPEN','UNKNOWN','SETTLED','REJECTED')),
                    profit REAL,
                    outcome TEXT,
                    created_at TEXT NOT NULL,
                    settled_at TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_flash_bot_session_orders_session
                    ON flash_bot_session_orders(session_id, trade_number, status);
            """)
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS broker_reconciliation_snapshots (
                    snapshot_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    account_type TEXT NOT NULL CHECK(account_type IN ('demo','real')),
                    account_id TEXT NOT NULL,
                    date_from INTEGER NOT NULL,
                    date_to INTEGER NOT NULL,
                    fetched_at INTEGER NOT NULL,
                    open_count INTEGER NOT NULL,
                    closed_count INTEGER NOT NULL,
                    profit_table_complete INTEGER NOT NULL CHECK(profit_table_complete IN (0,1)),
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_broker_snapshots_account
                    ON broker_reconciliation_snapshots(account_type,account_id,snapshot_id);
                CREATE TABLE IF NOT EXISTS broker_contracts (
                    account_type TEXT NOT NULL CHECK(account_type IN ('demo','real')),
                    account_id TEXT NOT NULL,
                    contract_id TEXT NOT NULL,
                    state TEXT NOT NULL CHECK(state IN ('open','closed')),
                    transaction_id TEXT,
                    purchase_time INTEGER,
                    sell_time INTEGER,
                    buy_price REAL,
                    sell_price REAL,
                    payout REAL,
                    profit REAL,
                    record_json TEXT NOT NULL,
                    first_seen_at TEXT NOT NULL,
                    last_seen_at TEXT NOT NULL,
                    last_seen_snapshot_id INTEGER,
                    PRIMARY KEY(account_type,account_id,contract_id)
                );
                CREATE INDEX IF NOT EXISTS idx_broker_contracts_account_state
                    ON broker_contracts(account_type,account_id,state);
            """)
            broker_columns = {row["name"] for row in conn.execute("PRAGMA table_info(broker_contracts)").fetchall()}
            if "last_seen_snapshot_id" not in broker_columns:
                conn.execute("ALTER TABLE broker_contracts ADD COLUMN last_seen_snapshot_id INTEGER")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_orders_account_type_created "
                "ON orders(account_type, account_id, created_at)"
            )

    @staticmethod
    def _request_data(intent: OrderIntent) -> dict[str, Any]:
        return intent.model_dump(exclude={"idempotency_key"})

    @staticmethod
    def _append_event(conn: sqlite3.Connection, order_id: str,
                      event_type: str, details: dict[str, Any] | None = None) -> None:
        conn.execute(
            "INSERT INTO order_events(order_id,event_type,details_json,created_at) VALUES(?,?,?,?)",
            (order_id, event_type, json.dumps(details or {}, sort_keys=True), _now()),
        )

    def prepare(self, intent: OrderIntent) -> tuple[dict[str, Any], bool]:
        payload = self._request_data(intent)
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        now, order_id = _now(), str(uuid.uuid4())
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT * FROM orders WHERE account_type=? AND account_id=? AND idempotency_key=?",
                (intent.account_type, intent.account_id, intent.idempotency_key),
            ).fetchone()
            if existing:
                if existing["request_hash"] != digest:
                    conn.rollback()
                    raise IdempotencyConflict("This idempotency key was already used with a different order payload.")
                conn.commit()
                return self._row(existing), False
            conn.execute("""
                INSERT INTO orders(order_id,account_id,account_type,idempotency_key,request_hash,signal_id,
                    symbol,contract_type,stake,proposal_id,status,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?, 'PREPARED',?,?)
            """, (order_id, intent.account_id, intent.account_type, intent.idempotency_key, digest,
                  intent.signal_id, intent.symbol, intent.contract_type, intent.stake,
                  intent.proposal_id, now, now))
            self._append_event(conn, order_id, "INTENT_PREPARED")
            row = conn.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
            conn.commit()
            return self._row(row), True

    @staticmethod
    def _row(row: sqlite3.Row) -> dict[str, Any]:
        item = dict(row)
        item.pop("request_hash", None)
        item.pop("idempotency_key", None)
        return item

    def get(self, order_id: str) -> dict[str, Any] | None:
        with self._connection() as conn:
            row = conn.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
            if not row:
                return None
            item = self._row(row)
            item["events"] = [
                {"event_type": e["event_type"], "details": json.loads(e["details_json"]),
                 "created_at": e["created_at"]}
                for e in conn.execute(
                    "SELECT event_type,details_json,created_at FROM order_events WHERE order_id=? ORDER BY event_id",
                    (order_id,),
                ).fetchall()
            ]
            return item

    def risk_context(self, account_id: str, *, account_type: str = "demo", as_of: datetime | None = None) -> dict[str, Any]:
        """Derive daily trade counts, unresolved exposure and realized P/L from the journal.

        UNKNOWN is deliberately counted as open exposure because a broker submission may
        have succeeded even when its response was lost. PREPARED intents are not trades.
        All day boundaries and comparisons use UTC.
        """
        if account_type not in {"demo", "real"}:
            raise ValueError("account_type must be demo or real.")
        moment = as_of or datetime.now(timezone.utc)
        if moment.tzinfo is None:
            raise ValueError("as_of must be timezone-aware.")
        moment = moment.astimezone(timezone.utc)
        day_start = moment.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        moment_iso = moment.isoformat()
        with self._connection() as conn:
            rows = conn.execute(
                """SELECT status, created_at, updated_at, result_json
                   FROM orders WHERE account_type=? AND account_id=? AND created_at>=? AND created_at<=?""",
                (account_type, account_id, day_start, moment_iso),
            ).fetchall()
            unresolved_rows = conn.execute(
                """SELECT stake FROM orders
                   WHERE account_type=? AND account_id=? AND status IN ('SUBMITTING','OPEN','UNKNOWN')""",
                (account_type, account_id),
            ).fetchall()
            trades_today = sum(1 for row in rows if row["status"] != "PREPARED")
            open_trades = len(unresolved_rows)
            open_exposure = sum(float(row["stake"] or 0) for row in unresolved_rows)
            settled = conn.execute(
                """SELECT result_json FROM orders
                   WHERE account_type=? AND account_id=? AND status='SETTLED' AND updated_at>=? AND updated_at<=?""",
                (account_type, account_id, day_start, moment_iso),
            ).fetchall()
        realized_daily_pnl = 0.0
        for row in settled:
            try:
                profit = json.loads(row["result_json"] or "{}").get("profit")
                if isinstance(profit, (int, float)) and not isinstance(profit, bool) and math.isfinite(profit):
                    realized_daily_pnl += float(profit)
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
        return {
            "account_id": account_id,
            "account_type": account_type,
            "realized_daily_pnl": realized_daily_pnl,
            "trades_today": trades_today,
            "open_trades": open_trades,
            "open_exposure": round(open_exposure, 8),
            "as_of": moment_iso,
            "timezone": "UTC",
        }

    def claim_submission(self, order_id: str) -> bool:
        """Atomically grant one worker permission to attempt submission exactly once."""
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute(
                "UPDATE orders SET status='SUBMITTING',updated_at=? WHERE order_id=? AND status='PREPARED'",
                (_now(), order_id),
            )
            if cur.rowcount == 1:
                self._append_event(conn, order_id, "SUBMISSION_CLAIMED")
            conn.commit()
            return cur.rowcount == 1

    def record_open(self, order_id: str, contract_id: str) -> dict[str, Any]:
        if not contract_id or len(contract_id) > 100:
            raise ValueError("A valid broker contract ID is required.")
        return self._transition(order_id, {"SUBMITTING", "UNKNOWN"}, "OPEN",
                                 "BROKER_CONFIRMED_OPEN", {"contract_id": contract_id},
                                 contract_id=contract_id)

    def record_unknown(self, order_id: str, reason: str) -> dict[str, Any]:
        return self._transition(order_id, {"SUBMITTING"}, "UNKNOWN",
                                 "SUBMISSION_OUTCOME_UNKNOWN", {"reason": reason[:240]})

    def record_rejected(self, order_id: str, reason: str) -> dict[str, Any]:
        return self._transition(order_id, {"SUBMITTING", "UNKNOWN"}, "REJECTED",
                                 "BROKER_REJECTED", {"reason": reason[:240]})

    def record_settled(self, order_id: str, result: dict[str, Any]) -> dict[str, Any]:
        safe = {k: result[k] for k in ("status", "profit", "payout", "sell_price")
                if k in result and isinstance(result[k], (str, int, float, bool, type(None)))}
        return self._transition(order_id, {"OPEN", "UNKNOWN"}, "SETTLED",
                                 "CONTRACT_SETTLED", safe, result_json=json.dumps(safe, sort_keys=True))

    def _transition(self, order_id: str, allowed: set[str], target: str, event: str,
                    details: dict[str, Any], **updates: Any) -> dict[str, Any]:
        now = _now()
        assignments = ["status=?", "updated_at=?"]
        values: list[Any] = [target, now]
        for key, value in updates.items():
            assignments.append(f"{key}=?")
            values.append(value)
        values.extend([order_id, *sorted(allowed)])
        placeholders = ",".join("?" for _ in allowed)
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute(
                f"UPDATE orders SET {','.join(assignments)} WHERE order_id=? AND status IN ({placeholders})",
                values,
            )
            if cur.rowcount != 1:
                conn.rollback()
                raise InvalidOrderTransition("Order is missing or its current state does not allow this transition.")
            self._append_event(conn, order_id, event, details)
            row = conn.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
            conn.commit()
            return self._row(row)



    def start_flash_session(self, session_id: str, account_id: str, account_type: str,
                            symbol: str, stake: float, settled_count: int = 0,
                            total_profit: float = 0.0) -> dict[str, Any]:
        if not re.fullmatch(r"[A-Za-z0-9_-]{12,128}", session_id):
            raise ValueError("Invalid Flash Bot session ID.")
        if account_type not in {"demo", "real"} or not re.fullmatch(r"[A-Z0-9]{3,32}", account_id):
            raise ValueError("Invalid Flash Bot account.")
        if not re.fullmatch(r"[A-Z0-9_]{2,30}", symbol) or not math.isfinite(stake) or not 0 < stake <= 1000:
            raise ValueError("Invalid Flash Bot market or fixed stake.")
        if not isinstance(settled_count, int) or settled_count < 0 or settled_count > 5 or not math.isfinite(total_profit):
            raise ValueError("Invalid persisted Flash Bot session totals.")
        now = _now()
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if existing:
                if (existing["account_id"], existing["account_type"], existing["symbol"], float(existing["stake"])) != (account_id, account_type, symbol, float(stake)):
                    conn.rollback()
                    raise IdempotencyConflict("Flash Bot session ID was reused with different settings.")
                active = conn.execute(
                    "SELECT 1 FROM flash_bot_session_orders WHERE session_id=? AND status IN ('PENDING','OPEN','UNKNOWN') LIMIT 1",
                    (session_id,),
                ).fetchone()
                other = conn.execute(
                    "SELECT session_id FROM flash_bot_sessions WHERE account_id=? AND account_type=? AND status='RUNNING' AND session_id<>? LIMIT 1",
                    (account_id, account_type, session_id),
                ).fetchone()
                if not active:
                    if other and existing["status"] == "STOPPED" and settled_count < 5:
                        conn.rollback()
                        raise IdempotencyConflict("Another Flash Bot session is already running for this Deriv account.")
                    next_status = "COMPLETE" if settled_count >= 5 else ("RUNNING" if existing["status"] in {"RUNNING", "STOPPED"} else existing["status"])
                    conn.execute(
                        "UPDATE flash_bot_sessions SET settled_count=?,total_profit=?,status=?,updated_at=? WHERE session_id=?",
                        (settled_count, float(total_profit), next_status, now, session_id),
                    )
                conn.commit()
                return self.get_flash_session(session_id)
            other = conn.execute(
                "SELECT session_id FROM flash_bot_sessions WHERE account_id=? AND account_type=? AND status='RUNNING' LIMIT 1",
                (account_id, account_type),
            ).fetchone()
            if other:
                conn.rollback()
                raise IdempotencyConflict("Another Flash Bot session is already running for this Deriv account.")
            conn.execute(
                "INSERT INTO flash_bot_sessions(session_id,account_id,account_type,symbol,stake,status,settled_count,total_profit,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (session_id, account_id, account_type, symbol, float(stake), "COMPLETE" if settled_count >= 5 else "RUNNING", settled_count, float(total_profit), now, now),
            )
            conn.commit()
        return self.get_flash_session(session_id)

    def get_flash_session(self, session_id: str) -> dict[str, Any] | None:
        with self._connection() as conn:
            row = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if not row:
                return None
            result = dict(row)
            result["orders"] = [
                dict(item) for item in conn.execute(
                    """SELECT so.order_id,so.trade_number,so.digit,so.status,so.profit,so.outcome,so.created_at,so.settled_at,
                              o.contract_id,o.symbol,o.contract_type,o.stake,o.status AS order_status
                       FROM flash_bot_session_orders so JOIN orders o ON o.order_id=so.order_id
                       WHERE so.session_id=? ORDER BY so.trade_number,so.created_at""",
                    (session_id,),
                ).fetchall()
            ]
            return result

    def prepare_flash_session_order(self, session_id: str, trade_number: int, order_id: str, digit: int) -> dict[str, Any]:
        if not isinstance(digit, int) or digit < 0 or digit > 9:
            raise ValueError("Flash Bot prediction digit must be from 0 to 9.")
        now = _now()
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            session = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            order = conn.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
            if not session or not order:
                conn.rollback()
                raise ValueError("Flash Bot session or order was not found.")
            if (order["account_id"], order["account_type"], order["symbol"], order["contract_type"], float(order["stake"])) != (session["account_id"], session["account_type"], session["symbol"], "DIGITMATCH", float(session["stake"])):
                conn.rollback()
                raise ValueError("Flash Bot order does not match its session configuration.")
            if session["status"] != "RUNNING" or int(session["settled_count"]) >= 5 or trade_number != int(session["settled_count"]) + 1:
                conn.rollback()
                raise ValueError("Flash Bot session is stopped or the trade number is not the next unsettled trade.")
            active = conn.execute(
                "SELECT 1 FROM flash_bot_session_orders WHERE session_id=? AND status IN ('PENDING','OPEN','UNKNOWN') AND order_id<>? LIMIT 1",
                (session_id, order_id),
            ).fetchone()
            if active:
                conn.rollback()
                raise ValueError("Flash Bot already has a pending or unresolved contract.")
            previous = conn.execute("SELECT * FROM flash_bot_session_orders WHERE order_id=?", (order_id,)).fetchone()
            if previous:
                if previous["session_id"] != session_id or int(previous["trade_number"]) != trade_number or int(previous["digit"]) != digit:
                    conn.rollback()
                    raise IdempotencyConflict("Flash Bot order was already assigned to a different session trade.")
                conn.commit()
                return dict(previous)
            settled = conn.execute(
                "SELECT 1 FROM flash_bot_session_orders WHERE session_id=? AND trade_number=? AND status='SETTLED' LIMIT 1",
                (session_id, trade_number),
            ).fetchone()
            if settled:
                conn.rollback()
                raise ValueError("This Flash Bot trade number has already settled.")
            conn.execute(
                "INSERT INTO flash_bot_session_orders(order_id,session_id,trade_number,digit,status,created_at) VALUES(?,?,?,?,'PENDING',?)",
                (order_id, session_id, trade_number, digit, now),
            )
            conn.commit()
        return {"order_id": order_id, "session_id": session_id, "trade_number": trade_number, "status": "PENDING"}

    def update_flash_session_order(self, session_id: str, order_id: str, status: str) -> None:
        if status not in {"OPEN", "UNKNOWN", "REJECTED"}:
            raise ValueError("Invalid Flash Bot order state.")
        with self._connection() as conn:
            conn.execute(
                "UPDATE flash_bot_session_orders SET status=? WHERE session_id=? AND order_id=? AND status IN ('PENDING','OPEN','UNKNOWN')",
                (status, session_id, order_id),
            )

    def record_flash_session_settlement(self, session_id: str, order_id: str,
                                        result: dict[str, Any]) -> dict[str, Any]:
        profit = result.get("profit")
        if not isinstance(profit, (int, float)) or isinstance(profit, bool) or not math.isfinite(float(profit)):
            raise ValueError("A verified finite broker profit is required.")
        outcome = str(result.get("status") or "sold")[:24]
        now = _now()
        broker_time = result.get('sell_time') or result.get('date_expiry')
        try:
            settled_at = datetime.fromtimestamp(float(broker_time), timezone.utc).isoformat() if broker_time is not None else now
        except (TypeError, ValueError, OverflowError):
            settled_at = now
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT * FROM flash_bot_session_orders WHERE session_id=? AND order_id=?",
                (session_id, order_id),
            ).fetchone()
            if not row:
                conn.rollback()
                raise ValueError("Settled order does not belong to this Flash Bot session.")
            if row["status"] != "SETTLED":
                if row["status"] not in {"OPEN", "UNKNOWN", "PENDING"}:
                    conn.rollback()
                    raise ValueError("Flash Bot order is not eligible for settlement.")
                conn.execute(
                    "UPDATE flash_bot_session_orders SET status='SETTLED',profit=?,outcome=?,settled_at=? WHERE order_id=?",
                    (float(profit), outcome, settled_at, order_id),
                )
                session = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
                settled_count = int(session["settled_count"]) + 1
                total_profit = float(session["total_profit"]) + float(profit)
                status = "COMPLETE" if settled_count >= 5 else session["status"]
                if total_profit <= -5 * float(session["stake"]):
                    status = "STOPPED"
                conn.execute(
                    "UPDATE flash_bot_sessions SET settled_count=?,total_profit=?,status=?,updated_at=? WHERE session_id=?",
                    (settled_count, total_profit, status, now, session_id),
                )
            conn.commit()
        return self.get_flash_session(session_id)

    def stop_flash_session(self, session_id: str, account_id: str, account_type: str) -> dict[str, Any]:
        with self._connection() as conn:
            conn.execute(
                "UPDATE flash_bot_sessions SET status='STOPPED',updated_at=? WHERE session_id=? AND account_id=? AND account_type=? AND status='RUNNING'",
                (_now(), session_id, account_id, account_type),
            )
        result = self.get_flash_session(session_id)
        if not result or result["account_id"] != account_id or result["account_type"] != account_type:
            raise ValueError("Flash Bot session was not found for this account.")
        return result

    def import_broker_reconciliation(self, snapshot: dict[str, Any]) -> dict[str, Any]:
        """Idempotently persist broker contracts and snapshot metadata without changing order states."""
        account_id = snapshot.get("account_id")
        account_type = snapshot.get("account_type")
        if not isinstance(account_id, str) or not 3 <= len(account_id) <= 32:
            raise ValueError("A valid broker account ID is required.")
        if account_type not in {"demo", "real"}:
            raise ValueError("account_type must be demo or real.")
        open_contracts = snapshot.get("open_contracts")
        closed_trades = snapshot.get("closed_trades")
        if not isinstance(open_contracts, list) or not isinstance(closed_trades, list):
            raise ValueError("Broker contract collections must be arrays.")
        fetched_at = snapshot.get("fetched_at")
        date_from, date_to = snapshot.get("date_from"), snapshot.get("date_to")
        complete = snapshot.get("profit_table_complete") is True
        if not all(isinstance(v, int) and not isinstance(v, bool) and v >= 0
                   for v in (fetched_at, date_from, date_to)) or date_from > date_to:
            raise ValueError("Invalid broker snapshot timestamps.")

        normalized: dict[str, tuple[str, dict[str, Any]]] = {}
        for state, records in (("open", open_contracts), ("closed", closed_trades)):
            for record in records:
                if not isinstance(record, dict):
                    continue
                raw_id = record.get("contract_id")
                if raw_id is None or isinstance(raw_id, bool):
                    continue
                contract_id = str(raw_id)
                if not contract_id or len(contract_id) > 100:
                    continue
                safe_fields = (
                    "contract_id", "transaction_id", "contract_type", "currency",
                    "buy_price", "sell_price", "payout", "profit", "purchase_time", "date_start",
                    "expiry_time", "sell_time", "underlying_symbol", "shortcode",
                    "longcode", "duration_type", "auto_run_id",
                )
                safe = {key: record[key] for key in safe_fields if key in record}
                normalized[contract_id] = (state, safe)

        now = _now()
        matched = []
        external = []
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            cursor = conn.execute(
                """INSERT INTO broker_reconciliation_snapshots
                   (account_type,account_id,date_from,date_to,fetched_at,open_count,
                    closed_count,profit_table_complete,created_at)
                   VALUES(?,?,?,?,?,?,?,?,?)""",
                (account_type, account_id, date_from, date_to, fetched_at,
                 len(open_contracts), len(closed_trades), int(complete), now),
            )
            snapshot_id = cursor.lastrowid
            for contract_id, (state, data) in normalized.items():
                buy_price = data.get("buy_price")
                sell_price = data.get("sell_price")
                profit = None
                reported_profit = data.get("profit")
                if state == "closed" and isinstance(reported_profit, (int, float)) and not isinstance(reported_profit, bool) and math.isfinite(reported_profit):
                    profit = float(reported_profit)
                elif state == "closed" and isinstance(buy_price, (int, float)) and not isinstance(buy_price, bool) and isinstance(sell_price, (int, float)) and not isinstance(sell_price, bool) and math.isfinite(buy_price) and math.isfinite(sell_price):
                    profit = float(sell_price) - float(buy_price)
                transaction_id = data.get("transaction_id")
                conn.execute(
                    """INSERT INTO broker_contracts
                       (account_type,account_id,contract_id,state,transaction_id,purchase_time,
                        sell_time,buy_price,sell_price,payout,profit,record_json,first_seen_at,last_seen_at,last_seen_snapshot_id)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(account_type,account_id,contract_id) DO UPDATE SET
                         state=CASE WHEN excluded.state='closed' THEN 'closed' ELSE broker_contracts.state END,
                         transaction_id=COALESCE(excluded.transaction_id,broker_contracts.transaction_id),
                         purchase_time=COALESCE(excluded.purchase_time,broker_contracts.purchase_time),
                         sell_time=COALESCE(excluded.sell_time,broker_contracts.sell_time),
                         buy_price=COALESCE(excluded.buy_price,broker_contracts.buy_price),
                         sell_price=COALESCE(excluded.sell_price,broker_contracts.sell_price),
                         payout=COALESCE(excluded.payout,broker_contracts.payout),
                         profit=COALESCE(excluded.profit,broker_contracts.profit),
                         record_json=excluded.record_json,last_seen_at=excluded.last_seen_at,
                         last_seen_snapshot_id=excluded.last_seen_snapshot_id""",
                    (account_type, account_id, contract_id, state,
                     str(transaction_id) if transaction_id is not None else None,
                     data.get("purchase_time"), data.get("sell_time"), buy_price,
                     sell_price, data.get("payout"), profit,
                     json.dumps(data, sort_keys=True), now, now, snapshot_id),
                )
                local = conn.execute(
                    """SELECT order_id,status FROM orders
                       WHERE account_type=? AND account_id=? AND contract_id=?""",
                    (account_type, account_id, contract_id),
                ).fetchone()
                item = {"contract_id": contract_id, "broker_state": state}
                if local:
                    item.update({"local_order_id": local["order_id"], "local_status": local["status"]})
                    if (state == "open" and local["status"] == "SETTLED") or (
                        state == "closed" and local["status"] == "OPEN"
                    ):
                        item["discrepancy"] = "broker_local_status_mismatch"
                    matched.append(item)
                else:
                    item["discrepancy"] = "broker_contract_not_in_local_order_ledger"
                    external.append(item)
            conn.commit()

        return {
            "account_id": account_id,
            "account_type": account_type,
            "snapshot_saved": True,
            "broker_contracts_upserted": len(normalized),
            "matched_local_orders": len(matched),
            "external_broker_contracts": len(external),
            "matched": matched,
            "external": external,
            "profit_table_complete": complete,
            "risk_context_updated": False,
            "note": "Broker records are durably stored and deduplicated by account type, account ID and contract ID. Local order states are never changed by import; preflight may consume the snapshot only when it is complete, full-day, and fresh.",
        }


    def broker_risk_context(
        self, account_id: str, *, account_type: str,
        as_of: datetime | None = None, max_age_seconds: int = 300,
    ) -> dict[str, Any]:
        """Use only a fresh, complete, full-UTC-day broker snapshot; otherwise decline it."""
        if account_type not in {"demo", "real"}:
            raise ValueError("account_type must be demo or real.")
        if max_age_seconds < 0:
            raise ValueError("max_age_seconds cannot be negative.")
        moment = as_of or datetime.now(timezone.utc)
        if moment.tzinfo is None:
            raise ValueError("as_of must be timezone-aware.")
        moment = moment.astimezone(timezone.utc)
        day_start = moment.replace(hour=0, minute=0, second=0, microsecond=0)
        day_start_epoch = int(day_start.timestamp())
        moment_epoch = int(moment.timestamp())
        day_start_iso, moment_iso = day_start.isoformat(), moment.isoformat()
        with self._connection() as conn:
            latest = conn.execute(
                """SELECT snapshot_id,date_from,date_to,fetched_at,profit_table_complete
                   FROM broker_reconciliation_snapshots
                   WHERE account_type=? AND account_id=?
                   ORDER BY snapshot_id DESC LIMIT 1""",
                (account_type, account_id),
            ).fetchone()
            if not latest:
                return {"eligible": False, "reason": "no_broker_snapshot"}
            age = moment_epoch - latest["fetched_at"]
            if (not latest["profit_table_complete"] or latest["date_from"] > day_start_epoch
                    or latest["date_to"] < moment_epoch or age < 0 or age > max_age_seconds):
                return {
                    "eligible": False,
                    "reason": "snapshot_incomplete_stale_or_not_full_day",
                    "snapshot_age_seconds": age,
                    "profit_table_complete": bool(latest["profit_table_complete"]),
                }

            broker_rows = conn.execute(
                """SELECT contract_id,state,purchase_time,sell_time,profit,buy_price
                   FROM broker_contracts
                   WHERE account_type=? AND account_id=? AND last_seen_snapshot_id=?""",
                (account_type, account_id, latest["snapshot_id"]),
            ).fetchall()
            local_rows = conn.execute(
                """SELECT order_id,contract_id,status,created_at,updated_at,result_json,stake
                   FROM orders WHERE account_type=? AND account_id=?
                   AND created_at>=? AND created_at<=?""",
                (account_type, account_id, day_start_iso, moment_iso),
            ).fetchall()
            local_settled = conn.execute(
                """SELECT contract_id,result_json FROM orders
                   WHERE account_type=? AND account_id=? AND status='SETTLED'
                   AND updated_at>=? AND updated_at<=?""",
                (account_type, account_id, day_start_iso, moment_iso),
            ).fetchall()

        broker_ids = {row["contract_id"] for row in broker_rows}
        broker_trades = {
            row["contract_id"] for row in broker_rows
            if isinstance(row["purchase_time"], int)
            and day_start_epoch <= row["purchase_time"] <= moment_epoch
        }
        local_trades = {
            row["contract_id"] or f"local:{row['order_id']}"
            for row in local_rows
            if row["status"] != "PREPARED"
            and row["contract_id"] not in broker_ids
        }
        broker_open = {row["contract_id"] for row in broker_rows if row["state"] == "open"}
        local_open_rows = [
            row for row in local_rows
            if row["status"] in {"SUBMITTING", "OPEN", "UNKNOWN"}
            and (not row["contract_id"] or row["contract_id"] not in broker_ids)
        ]
        local_open = {
            row["contract_id"] or f"local:{row['order_id']}"
            for row in local_open_rows
        }
        open_ids = broker_open | local_open
        broker_open_exposure = sum(
            float(row["buy_price"] or 0) for row in broker_rows
            if row["state"] == "open" and isinstance(row["buy_price"], (int, float))
            and math.isfinite(float(row["buy_price"]))
        )
        unmatched_local_open_exposure = sum(float(row["stake"] or 0) for row in local_open_rows)

        realized = 0.0
        for row in broker_rows:
            if row["state"] != "closed" or not isinstance(row["sell_time"], int):
                continue
            if day_start_epoch <= row["sell_time"] <= moment_epoch:
                if isinstance(row["profit"], (int, float)) and not isinstance(row["profit"], bool) and math.isfinite(row["profit"]):
                    realized += float(row["profit"])
        for row in local_settled:
            if row["contract_id"] in broker_ids:
                continue
            try:
                value = json.loads(row["result_json"] or "{}").get("profit")
                if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
                    realized += float(value)
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
        return {
            "eligible": True,
            "account_id": account_id,
            "account_type": account_type,
            "realized_daily_pnl": realized,
            "trades_today": len(broker_trades | local_trades),
            "open_trades": len(open_ids),
            "open_exposure": round(broker_open_exposure + unmatched_local_open_exposure, 8),
            "as_of": moment_iso,
            "timezone": "UTC",
            "snapshot_age_seconds": age,
            "snapshot_id": latest["snapshot_id"],
            "broker_contracts_in_snapshot": len(broker_rows),
            "risk_context_source": "fresh_complete_deriv_snapshot_plus_unmatched_python_ledger",
        }

    def broker_reconciliation_summary(self, account_id: str, *, account_type: str) -> dict[str, Any]:
        if account_type not in {"demo", "real"}:
            raise ValueError("account_type must be demo or real.")
        with self._connection() as conn:
            counts = conn.execute(
                """SELECT state,COUNT(*) AS total FROM broker_contracts
                   WHERE account_type=? AND account_id=? GROUP BY state""",
                (account_type, account_id),
            ).fetchall()
            latest = conn.execute(
                """SELECT date_from,date_to,fetched_at,open_count,closed_count,
                          profit_table_complete,created_at
                   FROM broker_reconciliation_snapshots
                   WHERE account_type=? AND account_id=? ORDER BY snapshot_id DESC LIMIT 1""",
                (account_type, account_id),
            ).fetchone()
        result = {"account_id": account_id, "account_type": account_type,
                  "open_contracts": 0, "closed_contracts": 0}
        for row in counts:
            result[f"{row['state']}_contracts"] = row["total"]
        result["latest_snapshot"] = dict(latest) if latest else None
        return result
