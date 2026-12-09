-- Individual SEVEN 7 lifetime bot purchases and Safaricom Daraja STK Push.
CREATE TABLE IF NOT EXISTS seven7_payment_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  kes_per_usd REAL NOT NULL CHECK (kes_per_usd > 0 AND kes_per_usd <= 1000),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seven7_bot_orders (
  order_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  bot_key TEXT NOT NULL CHECK (bot_key IN ('smart-trader','hybrid-ai','flash-ai','speed-bot','classic-bot','spin-bot','ai-bot')),
  amount_usd REAL NOT NULL,
  fx_rate REAL NOT NULL,
  amount_kes INTEGER NOT NULL CHECK (amount_kes > 0),
  phone_number TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created','pending','paid','failed')),
  merchant_request_id TEXT,
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt TEXT UNIQUE,
  result_code TEXT,
  last_query_at TEXT,
  result_description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS seven7_bot_orders_customer_idx ON seven7_bot_orders(customer_id,created_at DESC);
CREATE TABLE IF NOT EXISTS seven7_bot_entitlements (
  customer_id TEXT NOT NULL,
  bot_key TEXT NOT NULL CHECK (bot_key IN ('smart-trader','hybrid-ai','flash-ai','speed-bot','classic-bot','spin-bot','ai-bot')),
  source_order_id TEXT,
  granted_by TEXT NOT NULL DEFAULT 'payment',
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY(customer_id,bot_key)
);
