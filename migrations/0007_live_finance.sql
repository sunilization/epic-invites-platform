-- Apply to the dedicated live checkout database after 0004 and 0006.
CREATE TABLE IF NOT EXISTS epic_live_payment_finance (
  attempt_hash TEXT PRIMARY KEY REFERENCES epic_checkout_attempts(attempt_hash),
  payment_id TEXT NOT NULL UNIQUE,
  gross INTEGER NOT NULL CHECK (gross > 0),
  refunded INTEGER NOT NULL CHECK (refunded >= 0 AND refunded <= gross),
  fee INTEGER,
  tax INTEGER
);

CREATE TABLE IF NOT EXISTS epic_live_refunds (
  refund_id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES epic_live_payment_finance(payment_id),
  amount INTEGER NOT NULL CHECK (amount > 0)
);
