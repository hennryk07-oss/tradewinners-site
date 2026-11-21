-- SEVEN 7 member accounts, manual membership approvals, and notification delivery.
-- Never store Deriv tokens or plaintext passwords/OTP values here.
CREATE TABLE IF NOT EXISTS seven7_members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  email_notifications INTEGER NOT NULL DEFAULT 0 CHECK (email_notifications IN (0,1)),
  membership_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (membership_status IN ('pending_payment','payment_review','active','suspended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS seven7_email_otps (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_otps_member_created ON seven7_email_otps(member_id, created_at DESC);
CREATE TABLE IF NOT EXISTS seven7_sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_sessions_member ON seven7_sessions(member_id);
CREATE TABLE IF NOT EXISTS seven7_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_started_at TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS seven7_payment_requests (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  amount_usd REAL NOT NULL DEFAULT 20 CHECK (amount_usd = 20),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
  member_note TEXT,
  reviewed_by TEXT REFERENCES seven7_members(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_payment_requests_status ON seven7_payment_requests(status, created_at DESC);
CREATE TABLE IF NOT EXISTS seven7_email_outbox (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_seven7_outbox_member_created ON seven7_email_outbox(member_id, created_at DESC);
ALTER TABLE trading_accounts ADD COLUMN member_id TEXT REFERENCES seven7_members(id);
CREATE INDEX IF NOT EXISTS idx_trading_accounts_member ON trading_accounts(member_id);
