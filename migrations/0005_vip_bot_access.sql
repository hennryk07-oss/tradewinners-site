-- Separate, server-verified VIP access codes for each SEVEN 7 workspace.
CREATE TABLE IF NOT EXISTS vip_bot_codes (
  bot_key TEXT PRIMARY KEY CHECK (bot_key IN ('smart-trader','hybrid-ai','flash-ai')),
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vip_bot_sessions (
  bot_key TEXT NOT NULL REFERENCES vip_bot_codes(bot_key) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (bot_key, token_hash)
);
CREATE INDEX IF NOT EXISTS vip_bot_sessions_expiry_idx ON vip_bot_sessions(bot_key, expires_at);
