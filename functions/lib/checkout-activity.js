export async function countFreeDownload(db, templateId) {
  return db.prepare(
    'INSERT INTO epic_template_download_totals(template_id,downloads) VALUES (?,1) ' +
    'ON CONFLICT(template_id) DO UPDATE SET downloads=downloads+1'
  ).bind(templateId).run();
}

export async function countPaidDownload(db, attemptHash, templateId) {
  return db.prepare('INSERT OR IGNORE INTO epic_paid_downloads(attempt_hash,template_id) VALUES (?,?)')
    .bind(attemptHash, templateId).run();
}

export async function checkoutActivity(db) {
  const [orders, reports, downloads] = await db.batch([
    db.prepare(
      "SELECT template_id, amount, created_at, status FROM (" +
      "SELECT template_id, amount, COALESCE(captured_at,created_at) AS created_at, " +
      "CASE state WHEN 'captured' THEN 'successful' WHEN 'creating' THEN 'pending' ELSE state END AS status " +
      "FROM epic_checkout_attempts UNION ALL " +
      "SELECT template_id, amount, created_at, 'failed' FROM epic_test_payment_failures" +
      ") ORDER BY created_at DESC LIMIT 100"
    ),
    db.prepare(
      "SELECT * FROM (WITH ranges(label,start) AS (VALUES " +
      "('Today',unixepoch('now','+330 minutes','start of day','-330 minutes')), " +
      "('This week',unixepoch('now','+330 minutes','weekday 0','-6 days','start of day','-330 minutes')), " +
      "('This month',unixepoch('now','+330 minutes','start of month','-330 minutes'))) " +
      "SELECT ranges.label, COUNT(orders.captured_at) AS sales, COALESCE(SUM(orders.amount),0) AS amount " +
      "FROM ranges LEFT JOIN epic_checkout_attempts AS orders ON orders.state='captured' AND orders.captured_at>=ranges.start " +
      "GROUP BY ranges.label)"
    ),
    db.prepare('SELECT template_id, downloads FROM epic_template_download_totals ORDER BY downloads DESC, template_id'),
  ]);
  return { orders: orders.results, reports: reports.results, downloads: downloads.results };
}
