-- SEVEN 7 member profile display and account activity timestamps.
ALTER TABLE seven7_members ADD COLUMN full_name TEXT NOT NULL DEFAULT '';
ALTER TABLE seven7_members ADD COLUMN last_seen_at TEXT;
CREATE INDEX IF NOT EXISTS idx_seven7_members_last_seen ON seven7_members(last_seen_at DESC);
