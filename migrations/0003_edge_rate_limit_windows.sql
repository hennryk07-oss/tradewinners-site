-- Atomic, account-local edge request counters stored in the existing D1 database.
-- Bucket identifiers are SHA-256 hashes; raw client IP addresses are never stored.
CREATE TABLE IF NOT EXISTS edge_rate_limit_windows (
 bucket TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 request_count INTEGER NOT NULL CHECK(request_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_edge_rate_limit_windows_start
 ON edge_rate_limit_windows(window_start);
