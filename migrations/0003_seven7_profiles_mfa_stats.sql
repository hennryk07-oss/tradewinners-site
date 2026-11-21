-- SEVEN 7 profile, login second-factor, live bot presence and public aggregate statistics.
ALTER TABLE seven7_members ADD COLUMN gender TEXT NOT NULL DEFAULT 'prefer_not_to_say'
  CHECK (gender IN ('woman','man','non_binary','prefer_not_to_say','self_described'));
ALTER TABLE seven7_members ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE seven7_members ADD COLUMN terms_version TEXT;

CREATE TABLE IF NOT EXISTS seven7_login_challenges (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_login_challenges_member ON seven7_login_challenges(member_id,created_at DESC);

CREATE TABLE IF NOT EXISTS seven7_bot_presence (
  member_id TEXT PRIMARY KEY REFERENCES seven7_members(id) ON DELETE CASCADE,
  account_id TEXT,
  is_running INTEGER NOT NULL DEFAULT 0 CHECK (is_running IN (0,1)),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_bot_presence_seen ON seven7_bot_presence(is_running,last_seen_at);

ALTER TABLE trade_executions ADD COLUMN strategy_id TEXT NOT NULL DEFAULT 'unknown';
CREATE INDEX IF NOT EXISTS idx_trade_executions_strategy_status ON trade_executions(strategy_id,status);
