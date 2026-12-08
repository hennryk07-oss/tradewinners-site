CREATE TABLE IF NOT EXISTS flash_bot_auth_sessions (
  session_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('demo', 'real')),
  currency TEXT NOT NULL,
  symbol TEXT NOT NULL,
  stake REAL NOT NULL CHECK (stake > 0),
  encrypted_access_token TEXT NOT NULL,
  encryption_iv TEXT NOT NULL,
  session_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'STOPPED', 'COMPLETE')),
  settled_count INTEGER NOT NULL DEFAULT 0 CHECK (settled_count BETWEEN 0 AND 5),
  total_profit REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flash_bot_auth_sessions_account
  ON flash_bot_auth_sessions(account_id, account_type, status);

CREATE TABLE IF NOT EXISTS flash_bot_session_orders (
  order_record_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES flash_bot_auth_sessions(session_id) ON DELETE CASCADE,
  trade_number INTEGER NOT NULL CHECK (trade_number BETWEEN 1 AND 5),
  digit INTEGER NOT NULL CHECK (digit BETWEEN 0 AND 9),
  symbol TEXT NOT NULL,
  stake REAL NOT NULL CHECK (stake > 0),
  expected_spot_epoch INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  signal_id TEXT NOT NULL,
  order_id TEXT,
  contract_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'OPEN', 'UNKNOWN', 'SETTLED', 'REJECTED')),
  payout REAL,
  profit REAL,
  outcome TEXT,
  created_at TEXT NOT NULL,
  settled_at TEXT,
  UNIQUE (session_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_flash_bot_session_orders_session
  ON flash_bot_session_orders(session_id, trade_number, status);

CREATE INDEX IF NOT EXISTS idx_flash_bot_session_orders_contract
  ON flash_bot_session_orders(contract_id);
