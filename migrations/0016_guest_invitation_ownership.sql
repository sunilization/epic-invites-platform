CREATE TABLE IF NOT EXISTS epic_guest_publish_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE epic_guest_invitation_owners (
  access TEXT PRIMARY KEY,
  owner_hash TEXT NOT NULL UNIQUE,
  template_id TEXT NOT NULL,
  theme TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  object_key TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
