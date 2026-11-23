-- Shared SEVEN 7 homepage promotion countdown. The first homepage visit starts the one-time 14-hour offer.
CREATE TABLE IF NOT EXISTS seven7_promotion_campaign (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
