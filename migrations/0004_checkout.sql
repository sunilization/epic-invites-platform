CREATE TABLE IF NOT EXISTS epic_checkout_attempts (
  attempt_hash TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 100),
  currency TEXT NOT NULL CHECK (currency = 'INR'),
  artifact_key TEXT NOT NULL,
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('creating','pending','review','captured','refunded')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  captured_at INTEGER
);

CREATE TABLE IF NOT EXISTS epic_checkout_webhooks (
  event_id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL DEFAULT (unixepoch())
);
