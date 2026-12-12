CREATE TABLE IF NOT EXISTS epic_template_versions (
  template_id TEXT NOT NULL REFERENCES epic_templates(id),
  revision INTEGER NOT NULL,
  draft TEXT NOT NULL,
  published TEXT,
  archived INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (template_id, revision)
);

INSERT OR IGNORE INTO epic_template_versions(template_id, revision, draft, published, archived)
SELECT id, revision, draft, published, archived FROM epic_templates;

CREATE TRIGGER IF NOT EXISTS epic_template_version_insert
AFTER INSERT ON epic_templates
BEGIN
  INSERT INTO epic_template_versions(template_id, revision, draft, published, archived)
  VALUES (NEW.id, NEW.revision, NEW.draft, NEW.published, NEW.archived);
END;

CREATE TRIGGER IF NOT EXISTS epic_template_version_update
AFTER UPDATE OF revision ON epic_templates
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO epic_template_versions(template_id, revision, draft, published, archived)
  VALUES (NEW.id, NEW.revision, NEW.draft, NEW.published, NEW.archived);
END;
