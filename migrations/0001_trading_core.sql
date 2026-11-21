-- TradeWinners durable trading ledger foundation.
-- No Deriv access tokens or other credentials are stored in this database.

CREATE TABLE IF NOT EXISTS trading_accounts (
  account_id TEXT PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('demo', 'real')),
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS trading_preferences (
  account_id TEXT PRIMARY KEY REFERENCES trading_accounts(account_id) ON DELETE CASCADE,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS trade_executions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES trading_accounts(account_id),
  contract_id TEXT NOT NULL,
  contract_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  stake REAL NOT NULL CHECK (stake > 0),
  payout REAL,
  profit REAL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'won', 'lost', 'sold', 'unknown')),
  opened_at TEXT NOT NULL,
  settled_at TEXT,
  source TEXT NOT NULL DEFAULT 'deriv-client-event',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(account_id, contract_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_executions_account_opened
  ON trade_executions(account_id, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_trade_executions_account_status
  ON trade_executions(account_id, status);

CREATE TABLE IF NOT EXISTS trading_engine_events (
  event_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES trading_accounts(account_id),
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_engine_events_account_created
  ON trading_engine_events(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS execution_intents (
  idempotency_key TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES trading_accounts(account_id),
  contract_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  stake REAL NOT NULL CHECK (stake > 0),
  status TEXT NOT NULL CHECK (status IN ('prepared', 'submitted', 'confirmed', 'failed', 'unknown')),
  deriv_request_id TEXT,
  contract_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_execution_intents_account_created
  ON execution_intents(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS engine_health (
  engine_name TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('online', 'degraded', 'offline', 'not_configured')),
  version TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
