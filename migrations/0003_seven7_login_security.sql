-- SEVEN 7 profile gender field and second-factor email login codes.
ALTER TABLE seven7_members ADD COLUMN gender TEXT NOT NULL DEFAULT 'prefer_not_to_say'
  CHECK (gender IN ('female','male','non_binary','prefer_not_to_say'));
CREATE TABLE IF NOT EXISTS seven7_login_challenges (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES seven7_members(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_seven7_login_challenges_member_created
  ON seven7_login_challenges(member_id,created_at DESC);
