-- SEVEN 7 background Security Guardian status and event history.
-- No credentials, Deriv tokens, or user secrets are stored here.
CREATE TABLE IF NOT EXISTS security_guardian_status (
 component TEXT PRIMARY KEY,
 status TEXT NOT NULL CHECK(status IN ('online','degraded','offline','not_configured')),
 issue_code TEXT,
 details_json TEXT NOT NULL DEFAULT '{}',
 consecutive_failures INTEGER NOT NULL DEFAULT 0,
 last_seen_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS security_guardian_events (
 id TEXT PRIMARY KEY,
 component TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('online','degraded','offline','not_configured')),
 issue_code TEXT,
 details_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_security_guardian_events_created ON security_guardian_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_guardian_events_component ON security_guardian_events(component,created_at DESC);
