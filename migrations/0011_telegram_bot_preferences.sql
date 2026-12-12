-- Persist each Telegram user's chosen strategy independently of controller heartbeats.
CREATE TABLE IF NOT EXISTS telegram_bot_preferences (
  chat_id TEXT PRIMARY KEY,
  strategy_id TEXT NOT NULL CHECK (strategy_id IN (
    'smart-trader','diamond','hybrid-ai','flash-ai',
    'classic-bot','spin-bot','speed-bot','ai-bot'
  )),
  settings_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
