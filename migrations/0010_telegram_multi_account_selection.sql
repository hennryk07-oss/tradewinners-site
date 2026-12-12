-- Store each authorized Deriv account separately so Telegram users explicitly choose DEMO or REAL.
CREATE TABLE IF NOT EXISTS telegram_deriv_accounts (
  chat_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('demo', 'real')),
  currency TEXT NOT NULL,
  balance REAL,
  token_ciphertext TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (chat_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_telegram_deriv_accounts_expiry ON telegram_deriv_accounts(expires_at);
