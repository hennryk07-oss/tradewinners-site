-- Persistent per-bot failed-attempt tracking. Three wrong codes lock that bot on this browser/network identity.
CREATE TABLE IF NOT EXISTS vip_bot_attempts (
  bot_key TEXT NOT NULL CHECK (bot_key IN ('smart-trader','hybrid-ai','flash-ai')),
  identity_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 3),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bot_key, identity_hash)
);
