-- SmartTrader Diamond customer access: 20 customer accounts, separate from owner access.
CREATE TABLE IF NOT EXISTS diamond_customers (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','expired','suspended','revoked')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  activated_at TEXT,
  expires_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS diamond_invites (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES diamond_customers(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('initial','renewal')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS diamond_sessions (
  token_hash TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES diamond_customers(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS diamond_invites_customer_idx ON diamond_invites(customer_id, used_at);
CREATE INDEX IF NOT EXISTS diamond_sessions_customer_idx ON diamond_sessions(customer_id);
