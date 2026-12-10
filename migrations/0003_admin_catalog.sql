CREATE TABLE IF NOT EXISTS epic_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  description TEXT NOT NULL,
  symbol TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS epic_templates (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 1,
  draft TEXT NOT NULL CHECK(json_valid(draft)),
  published TEXT CHECK(published IS NULL OR json_valid(published)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
);

CREATE TABLE IF NOT EXISTS epic_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL DEFAULT 1,
  value TEXT NOT NULL CHECK(json_valid(value))
);

CREATE TABLE IF NOT EXISTS epic_admin_audit (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL
);

INSERT OR IGNORE INTO epic_settings(id, value) VALUES (1, '{}');
INSERT OR IGNORE INTO epic_categories VALUES ('wedding','Wedding','A beautiful beginning, told in your own style.','W',0);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('wedding-1','{"name":"Royal Heritage","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"Royal Heritage","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('wedding-2','{"name":"Make a Wish","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Make a Wish","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('wedding-3','{"name":"Blossom","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Blossom","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('wedding-4','{"name":"Forever","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":3,"featured":false,"kind":"classic","theme":"plum","thumbnail":null,"html":null}','{"name":"Forever","category":"wedding","description":"","free":false,"price":19900,"discount":null,"position":3,"featured":false,"kind":"classic","theme":"plum","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('wedding-5','{"name":"Heritage Scroll","category":"wedding","description":"","free":true,"price":0,"discount":null,"position":4,"featured":false,"kind":"heritage","theme":"green","thumbnail":null,"html":null}','{"name":"Heritage Scroll","category":"wedding","description":"","free":true,"price":0,"discount":null,"position":4,"featured":false,"kind":"heritage","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_categories VALUES ('birthday','Birthdays','Make their special day feel truly unforgettable.','B',1);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('birthday-1','{"name":"Golden Celebration","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"Golden Celebration","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('birthday-2','{"name":"Pastel Wishes","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Pastel Wishes","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('birthday-3','{"name":"Blossom Party","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Blossom Party","category":"birthday","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_categories VALUES ('saree','Saree Ceremony','Celebrate a cherished tradition with elegance.','S',2);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('saree-1','{"name":"Royal Tradition","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"Royal Tradition","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('saree-2','{"name":"Blossom","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Blossom","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('saree-3','{"name":"Classic Gold","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Classic Gold","category":"saree","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_categories VALUES ('engagement','Engagement','The first chapter of a lifetime together.','E',3);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('engagement-1','{"name":"Forever","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"Forever","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('engagement-2','{"name":"Golden Promise","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Golden Promise","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('engagement-3','{"name":"Blossom","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Blossom","category":"engagement","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_categories VALUES ('naming','Naming Ceremony','A little name, a lifetime of love.','N',4);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('naming-1','{"name":"Little Heirloom","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"Little Heirloom","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('naming-2','{"name":"Blue Serenity","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Blue Serenity","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('naming-3','{"name":"Blossom","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Blossom","category":"naming","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_categories VALUES ('housewarming','Housewarming','A warm welcome to a beautiful new beginning.','H',5);
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('housewarming-1','{"name":"New Beginnings","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}','{"name":"New Beginnings","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":0,"featured":false,"kind":"classic","theme":"green","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('housewarming-2','{"name":"Classic Gold","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}','{"name":"Classic Gold","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":1,"featured":false,"kind":"classic","theme":"blue","thumbnail":null,"html":null}');
INSERT OR IGNORE INTO epic_templates(id,draft,published) VALUES ('housewarming-3','{"name":"Royal Heritage","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}','{"name":"Royal Heritage","category":"housewarming","description":"","free":false,"price":19900,"discount":null,"position":2,"featured":false,"kind":"classic","theme":"floral","thumbnail":null,"html":null}');

CREATE TABLE IF NOT EXISTS epic_catalog_checkout (
  order_id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 100),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS epic_admin_write_limits (
  actor TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS epic_templates_category_name
  ON epic_templates(json_extract(draft, '$.category'), lower(json_extract(draft, '$.name')));
