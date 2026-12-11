-- Secure Telegram-to-Deriv account linking.
-- OAuth access tokens are encrypted with SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY.
CREATE TABLE IF NOT EXISTS telegram_deriv_link_pending (
  state_hash TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  verifier_ciphertext TEXT NOT NULL,
  verifier_iv TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_telegram_deriv_pending_expiry ON telegram_deriv_link_pending(expires_at);

CREATE TABLE IF NOT EXISTS telegram_deriv_links (
  chat_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('demo', 'real')),
  currency TEXT NOT NULL,
  balance REAL,
  token_ciphertext TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
