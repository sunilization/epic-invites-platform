CREATE TABLE IF NOT EXISTS epic_template_download_totals (
  template_id TEXT PRIMARY KEY,
  downloads INTEGER NOT NULL CHECK (downloads > 0)
);

CREATE TABLE IF NOT EXISTS epic_paid_downloads (
  attempt_hash TEXT PRIMARY KEY,
  template_id TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS epic_count_paid_download
AFTER INSERT ON epic_paid_downloads
BEGIN
  INSERT INTO epic_template_download_totals(template_id, downloads) VALUES (NEW.template_id, 1)
  ON CONFLICT(template_id) DO UPDATE SET downloads=downloads+1;
END;

CREATE TABLE IF NOT EXISTS epic_test_payment_failures (
  payment_id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
