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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flash_bot_auth_sessions_account
  ON flash_bot_auth_sessions(account_id, account_type, status);
