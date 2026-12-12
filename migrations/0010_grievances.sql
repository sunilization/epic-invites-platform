CREATE TABLE IF NOT EXISTS epic_grievances (
  id TEXT PRIMARY KEY,
  tracking_hash TEXT NOT NULL UNIQUE,
  complaint TEXT NOT NULL,
  recorded_copy TEXT,
  resolution TEXT,
  source TEXT NOT NULL CHECK (source IN ('website','support')),
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  recorded_at INTEGER,
  resolved_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS epic_grievance_queue ON epic_grievances(created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS epic_grievance_rate (
  bucket TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS epic_grievance_rate_expiry ON epic_grievance_rate(expires_at);
