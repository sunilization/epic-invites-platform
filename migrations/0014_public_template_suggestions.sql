CREATE TABLE IF NOT EXISTS epic_template_suggestions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES epic_templates(id),
  message TEXT NOT NULL,
  customer_name TEXT,
  contact TEXT,
  fingerprint TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS epic_template_suggestions_expiry ON epic_template_suggestions(expires_at);

CREATE TABLE IF NOT EXISTS epic_template_suggestion_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS epic_template_suggestion_limits_expiry ON epic_template_suggestion_limits(expires_at);
