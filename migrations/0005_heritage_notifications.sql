-- Apply to the optional preview DOWNLOAD_DB, not CATALOG_DB.
CREATE TABLE IF NOT EXISTS epic_heritage_notifications (
  event_key TEXT PRIMARY KEY,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'notification_accepted', 'notification_failed'))
);
CREATE INDEX IF NOT EXISTS epic_heritage_notifications_time ON epic_heritage_notifications (created_at);
CREATE INDEX IF NOT EXISTS epic_heritage_notifications_ip_time ON epic_heritage_notifications (ip_hash, created_at);
