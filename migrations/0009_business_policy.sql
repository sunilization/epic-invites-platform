CREATE TABLE IF NOT EXISTS epic_business_policy_versions (
  revision INTEGER PRIMARY KEY,
  settings TEXT NOT NULL CHECK (json_valid(settings)),
  pages TEXT NOT NULL CHECK (json_valid(pages)),
  published INTEGER NOT NULL CHECK (published IN (0,1)),
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

INSERT OR IGNORE INTO epic_business_policy_versions(revision,settings,pages,published,actor)
VALUES (1,'{"businessName":"EPIC INVITES","legalName":"","registrationType":"","address":"Maruthi Complex, Opp. JM Goud Complex, Nalgonda, Telangana – 508001, India.","customerPhone":"+91 9676271828","whatsapp":"","supportEmail":"support@epicinvites.co.in","grievanceName":"Sunil Kumar","grievanceDesignation":"Owner / Grievance Contact","supportHours":"","refundWindow":7,"responseMinimum":24,"responseMaximum":48,"initiationDays":2,"creditMinimum":5,"creditMaximum":7,"eligible":["duplicate","incorrect","download","unlock"]}','{}',0,'migration');
