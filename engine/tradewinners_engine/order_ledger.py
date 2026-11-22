from __future__ import annotations

import hashlib
import json
import math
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
    """A durable, non-executable order instruction. Never contains credentials."""
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    account_type: str = Field(default="demo", pattern=r"^(demo|real)$")
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    contract_type: str = Field(pattern=r"^(CALL|PUT|HIGHER|LOWER)$")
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
            conn.execute("""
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
                    UNIQUE(account_id, account_type, idempotency_key)
                )
            """)
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(orders)").fetchall()}
            if "account_type" not in columns:
                # Legacy rows predate account selection and are assigned to Demo.
                conn.execute("PRAGMA foreign_keys=OFF")
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("""
                    CREATE TABLE orders_new (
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
                        UNIQUE(account_id, account_type, idempotency_key)
                    )
                """)
                conn.execute("""
                    INSERT INTO orders_new(order_id,account_id,account_type,idempotency_key,
                        request_hash,signal_id,symbol,contract_type,stake,proposal_id,status,
                        contract_id,result_json,created_at,updated_at)
                    SELECT order_id,account_id,'demo',idempotency_key,request_hash,signal_id,
                        symbol,contract_type,stake,proposal_id,status,contract_id,result_json,
                        created_at,updated_at FROM orders
                """)
                conn.execute("DROP TABLE orders")
                conn.execute("ALTER TABLE orders_new RENAME TO orders")
                conn.commit()
                conn.execute("PRAGMA foreign_keys=ON")
            conn.executescript("""
                CREATE INDEX IF NOT EXISTS idx_orders_account_status
                    ON orders(account_id, account_type, status);
                CREATE INDEX IF NOT EXISTS idx_orders_account_created
                    ON orders(account_id, account_type, created_at);
                CREATE INDEX IF NOT EXISTS idx_orders_account_updated
                    ON orders(account_id, account_type, updated_at);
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
                "SELECT * FROM orders WHERE account_id=? AND account_type=? AND idempotency_key=?",
                (intent.account_id, intent.account_type, intent.idempotency_key),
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
                VALUES(?,?,?,?,?,?,?,?,?,?,'PREPARED',?,?)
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

    def risk_context(self, account_id: str, account_type: str = 'demo', *, as_of: datetime | None = None) -> dict[str, Any]:
        """Derive daily trade counts, unresolved exposure and realized P/L from the journal.

        UNKNOWN is deliberately counted as open exposure because a broker submission may
        have succeeded even when its response was lost. PREPARED intents are not trades.
        All day boundaries and comparisons use UTC.
        """
        if account_type not in {'demo', 'real'}:
            raise ValueError('Account type must be demo or real.')
        moment = as_of or datetime.now(timezone.utc)
        if moment.tzinfo is None:
            raise ValueError("as_of must be timezone-aware.")
        moment = moment.astimezone(timezone.utc)
        day_start = moment.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        moment_iso = moment.isoformat()
        with self._connection() as conn:
            rows = conn.execute(
                """SELECT status, created_at, updated_at, result_json
                   FROM orders WHERE account_id=? AND account_type=? AND created_at>=? AND created_at<=?""",
                (account_id, account_type, day_start, moment_iso),
            ).fetchall()
            trades_today = sum(1 for row in rows if row["status"] != "PREPARED")
            open_trades = sum(
                1 for row in rows if row["status"] in {"SUBMITTING", "OPEN", "UNKNOWN"}
            )
            settled = conn.execute(
                """SELECT result_json FROM orders
                   WHERE account_id=? AND account_type=? AND status='SETTLED' AND updated_at>=? AND updated_at<=?""",
                (account_id, account_type, day_start, moment_iso),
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
