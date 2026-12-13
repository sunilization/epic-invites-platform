ALTER TABLE epic_template_suggestions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'
  CHECK (status IN ('pending','reviewed','accepted','completed','rejected'));
ALTER TABLE epic_template_suggestions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
CREATE INDEX epic_template_suggestions_queue ON epic_template_suggestions(created_at DESC,id DESC);
