from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any


ALLOWED_DIGITS = frozenset(range(2, 10))


class FlashBotSessionLedger:
    """SQLite-backed Flash Bot session gate, isolated from every other bot."""

    def __init__(self, database_path: str):
        self.database_path = database_path
        if database_path != ":memory:":
            Path(database_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
        with self._connection() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS flash_bot_sessions (
                    session_id TEXT PRIMARY KEY,
                    account_type TEXT NOT NULL CHECK(account_type IN ('demo','real')),
                    account_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('RUNNING','STOPPED','COMPLETED')),
                    trade_limit INTEGER NOT NULL CHECK(trade_limit BETWEEN 1 AND 5),
                    completed_trades INTEGER NOT NULL DEFAULT 0,
                    wins INTEGER NOT NULL DEFAULT 0,
                    losses INTEGER NOT NULL DEFAULT 0,
                    realized_profit REAL NOT NULL DEFAULT 0,
                    last_entry_tick_epoch REAL,
                    last_settlement_epoch REAL,
                    last_signal_id TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            """)
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_flash_sessions_account
                ON flash_bot_sessions(account_type, account_id, created_at)
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS flash_bot_trades (
                    contract_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES flash_bot_sessions(session_id),
                    signal_id TEXT NOT NULL,
                    target_digit INTEGER NOT NULL CHECK(target_digit BETWEEN 2 AND 9),
                    entry_tick_epoch REAL NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('OPEN','UNKNOWN','SETTLED')),
                    profit REAL,
                    result TEXT,
                    settled_at REAL
                )
            """)
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_flash_trades_session
                ON flash_bot_trades(session_id, status)
            """)

    @contextmanager
    def _connection(self):
        conn = sqlite3.connect(self.database_path, timeout=10, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=10000")
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            yield conn
        finally:
            conn.close()

    def start(self, account_id: str, account_type: str, trade_limit: int) -> dict[str, Any]:
        if account_type not in {"demo", "real"}:
            raise ValueError("Account type must be demo or real.")
        if not account_id or not account_id.isalnum() or account_id.upper() != account_id:
            raise ValueError("A valid Deriv account ID is required.")
        if isinstance(trade_limit, bool) or not isinstance(trade_limit, int) or not 1 <= trade_limit <= 5:
            raise ValueError("Flash Bot session limit must be between 1 and 5 settled trades.")
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            unresolved = conn.execute("""
                SELECT COUNT(*) AS n FROM flash_bot_trades t
                JOIN flash_bot_sessions s ON s.session_id=t.session_id
                WHERE s.account_type=? AND s.account_id=? AND t.status IN ('OPEN','UNKNOWN')
            """, (account_type, account_id)).fetchone()["n"]
            if unresolved:
                conn.rollback()
                raise ValueError("An existing Flash Bot contract is unresolved; reconcile it before starting another session.")
            conn.execute("""
                UPDATE flash_bot_sessions SET status='STOPPED'
                WHERE account_type=? AND account_id=? AND status='RUNNING'
            """, (account_type, account_id))
            session_id = str(uuid.uuid4())
            conn.execute("""
                INSERT INTO flash_bot_sessions(session_id,account_type,account_id,status,trade_limit)
                VALUES(?,?,?,'RUNNING',?)
            """, (session_id, account_type, account_id, trade_limit))
            conn.commit()
            return self.get(session_id)

    def get(self, session_id: str) -> dict[str, Any]:
        with self._connection() as conn:
            row = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if row is None:
                raise ValueError("Flash Bot session was not found.")
            item = dict(row)
            item["trades"] = [dict(x) for x in conn.execute(
                "SELECT contract_id,signal_id,target_digit,entry_tick_epoch,status,profit,result,settled_at "
                "FROM flash_bot_trades WHERE session_id=? ORDER BY rowid", (session_id,)
            ).fetchall()]
            return item

    def authorize_entry(self, session_id: str, *, contract_type: str, digit: int,
                        signal_id: str, tick_epoch: float) -> dict[str, Any]:
        if contract_type != "DIGITMATCH":
            raise ValueError("Flash Bot accepts Digit Match contracts only.")
        if isinstance(digit, bool) or not isinstance(digit, int) or digit not in ALLOWED_DIGITS:
            raise ValueError("Purchase blocked: only Digit Match targets 2 through 9 are permitted.")
        if not signal_id or len(signal_id) < 8:
            raise ValueError("A unique signal ID is required.")
        if isinstance(tick_epoch, bool) or not isinstance(tick_epoch, (int, float)):
            raise ValueError("A valid live tick epoch is required.")
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if row is None or row["status"] != "RUNNING":
                conn.rollback()
                raise ValueError("Flash Bot session is not running.")
            if row["completed_trades"] >= row["trade_limit"]:
                conn.rollback()
                raise ValueError("Flash Bot session trade limit has been reached.")
            open_count = conn.execute(
                "SELECT COUNT(*) AS n FROM flash_bot_trades WHERE session_id=? AND status IN ('OPEN','UNKNOWN')",
                (session_id,),
            ).fetchone()["n"]
            if open_count:
                conn.rollback()
                raise ValueError("An existing contract is still unresolved.")
            if signal_id == row["last_signal_id"]:
                conn.rollback()
                raise ValueError("Duplicate signal rejected.")
            floor = max(float(row["last_entry_tick_epoch"] or 0), float(row["last_settlement_epoch"] or 0))
            if float(tick_epoch) <= floor:
                conn.rollback()
                raise ValueError("A fresh tick after the previous settlement is required.")
            conn.commit()
            return {"authorized": True, "session_id": session_id, "digit": digit,
                    "signal_id": signal_id, "tick_epoch": float(tick_epoch)}

    def record_open(self, session_id: str, contract_id: str, *, signal_id: str,
                    digit: int, entry_tick_epoch: float) -> None:
        if digit not in ALLOWED_DIGITS:
            raise ValueError("Prohibited target digit cannot be recorded.")
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            session = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if session is None or session["status"] != "RUNNING":
                conn.rollback()
                raise ValueError("Session stopped before contract confirmation.")
            if session["completed_trades"] >= session["trade_limit"]:
                conn.rollback()
                raise ValueError("Session trade limit has been reached.")
            if conn.execute(
                "SELECT 1 FROM flash_bot_trades WHERE session_id=? AND status IN ('OPEN','UNKNOWN')",
                (session_id,),
            ).fetchone():
                conn.rollback()
                raise ValueError("Only one unresolved Flash Bot contract is allowed.")
            conn.execute("""
                INSERT INTO flash_bot_trades(contract_id,session_id,signal_id,target_digit,entry_tick_epoch,status)
                VALUES(?,?,?,?,?,'OPEN')
            """, (contract_id, session_id, signal_id, digit, entry_tick_epoch))
            conn.execute("""
                UPDATE flash_bot_sessions SET last_entry_tick_epoch=?,last_signal_id=?
                WHERE session_id=?
            """, (entry_tick_epoch, signal_id, session_id))
            conn.commit()

    def settle(self, session_id: str, contract_id: str, *, profit: float,
               result: str, settled_at: float) -> dict[str, Any]:
        if result not in {"WIN", "LOSS"}:
            raise ValueError("Settlement result must be WIN or LOSS.")
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            trade = conn.execute(
                "SELECT * FROM flash_bot_trades WHERE contract_id=? AND session_id=?",
                (contract_id, session_id),
            ).fetchone()
            session = conn.execute("SELECT * FROM flash_bot_sessions WHERE session_id=?", (session_id,)).fetchone()
            if trade is None or session is None:
                conn.rollback()
                raise ValueError("Contract or session was not found.")
            if trade["status"] == "SETTLED":
                conn.commit()
                return self.get(session_id)
            if trade["status"] != "OPEN":
                conn.rollback()
                raise ValueError("Only a confirmed open contract can be settled.")
            if trade["target_digit"] not in ALLOWED_DIGITS:
                conn.rollback()
                raise ValueError("Settlement violates the 2–9 target policy.")
            conn.execute("""
                UPDATE flash_bot_trades SET status='SETTLED',profit=?,result=?,settled_at=?
                WHERE contract_id=?
            """, (profit, result, settled_at, contract_id))
            completed = int(session["completed_trades"]) + 1
            conn.execute("""
                UPDATE flash_bot_sessions SET completed_trades=?,wins=?,losses=?,realized_profit=?,
                    last_settlement_epoch=?,status=?
                WHERE session_id=?
            """, (
                completed,
                int(session["wins"]) + (1 if result == "WIN" else 0),
                int(session["losses"]) + (1 if result == "LOSS" else 0),
                round(float(session["realized_profit"]) + float(profit), 2),
                settled_at,
                "COMPLETED" if completed >= int(session["trade_limit"]) else session["status"],
                session_id,
            ))
            conn.commit()
        return self.get(session_id)

    def stop(self, session_id: str) -> dict[str, Any]:
        with self._connection() as conn:
            conn.execute(
                "UPDATE flash_bot_sessions SET status='STOPPED' WHERE session_id=? AND status='RUNNING'",
                (session_id,),
            )
        return self.get(session_id)
