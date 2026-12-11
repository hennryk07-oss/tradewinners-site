-- Allow the separately priced SEVEN 7 AI Robot in lifetime checkout.
-- Rebuild both tables so existing orders and entitlements remain intact.
DROP INDEX IF EXISTS seven7_bot_orders_customer_idx;
ALTER TABLE seven7_bot_orders RENAME TO seven7_bot_orders_legacy;
CREATE TABLE seven7_bot_orders (
  order_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  bot_key TEXT NOT NULL CHECK (bot_key IN ('smart-trader','ai-digit-robot','hybrid-ai','flash-ai','speed-bot','classic-bot','spin-bot','ai-bot')),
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
INSERT INTO seven7_bot_orders SELECT * FROM seven7_bot_orders_legacy;
DROP TABLE seven7_bot_orders_legacy;
CREATE INDEX seven7_bot_orders_customer_idx ON seven7_bot_orders(customer_id,created_at DESC);

ALTER TABLE seven7_bot_entitlements RENAME TO seven7_bot_entitlements_legacy;
CREATE TABLE seven7_bot_entitlements (
  customer_id TEXT NOT NULL,
  bot_key TEXT NOT NULL CHECK (bot_key IN ('smart-trader','ai-digit-robot','hybrid-ai','flash-ai','speed-bot','classic-bot','spin-bot','ai-bot')),
  source_order_id TEXT,
  granted_by TEXT NOT NULL DEFAULT 'payment',
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY(customer_id,bot_key)
);
INSERT INTO seven7_bot_entitlements SELECT * FROM seven7_bot_entitlements_legacy;
DROP TABLE seven7_bot_entitlements_legacy;
