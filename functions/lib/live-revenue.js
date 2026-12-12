import { InputError } from './catalog.js';
import { liveCheckoutConfigured, provider } from './checkout.js';

export async function liveRevenue(db) {
  const query = `WITH periods(label,start) AS (VALUES
    ('Today',unixepoch('now','+330 minutes','start of day','-330 minutes')),
    ('This week',unixepoch('now','+330 minutes','weekday 0','-6 days','start of day','-330 minutes')),
    ('This month',unixepoch('now','+330 minutes','start of month','-330 minutes')))
    SELECT label, COUNT(gross) AS orders, COALESCE(SUM(gross),0) AS gross,
           COALESCE(SUM(refunded),0) AS refunded, COALESCE(SUM(gross-refunded),0) AS net,
           SUM(fee) AS fee, SUM(tax) AS tax,
           COUNT(gross)-COUNT(fee) AS missing_fee, COUNT(gross)-COUNT(tax) AS missing_tax
    FROM periods LEFT JOIN (
      SELECT captured_at,gross,refunded,fee,tax FROM epic_checkout_attempts
      JOIN epic_live_payment_finance USING(attempt_hash)
    ) ON captured_at>=start GROUP BY label`;
  return (await db.prepare(query).all()).results;
}

export async function settlementPage(env, day, offset) {
  if (!liveCheckoutConfigured(env)) throw new InputError('Live settlement reporting is not configured.', 503);
  const stamp = Date.parse(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0,10) !== day ||
    !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
    throw new InputError('Select a valid settlement date and page.');
  }
  const [year, month, date] = day.split('-');
  const count = 50;
  const query = new URLSearchParams({ year, month, day: date, count, skip: offset });
  const response = await provider({
    RAZORPAY_KEY_ID: env.RAZORPAY_LIVE_KEY_ID,
    RAZORPAY_KEY_SECRET: env.RAZORPAY_LIVE_KEY_SECRET,
  }, '/settlements/recon/combined?' + query);
  if (!Array.isArray(response.items) || response.items.length > count) {
    throw new InputError('Razorpay returned an invalid settlement report.', 502);
  }
  const rows = [];
  for (const row of response.items) {
    if (!row || row.currency !== 'INR' || !['payment','refund'].includes(row.type)) continue;
    const paymentId = row.type === 'payment' ? row.entity_id : row.payment_id;
    if (typeof paymentId !== 'string' || !/^pay_[a-zA-Z0-9]{1,64}$/.test(paymentId)) continue;
    const saved = await env.LIVE_CHECKOUT_DB.prepare(
      'SELECT gross,refunded,template_id FROM epic_live_payment_finance JOIN epic_checkout_attempts USING(attempt_hash) WHERE payment_id=?'
    ).bind(paymentId).first();
    if (!saved) continue;
    const amount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const refund = row.type === 'refund' && typeof row.entity_id === 'string' ?
      await env.LIVE_CHECKOUT_DB.prepare('SELECT amount FROM epic_live_refunds WHERE refund_id=? AND payment_id=?')
        .bind(row.entity_id, paymentId).first() : null;
    rows.push({
      type: row.type, paymentId, templateId: saved.template_id,
      status: row.on_hold === true ? 'On hold' : row.settled === true ? 'Settled' : 'Pending',
      settlementId: typeof row.settlement_id === 'string' && /^setl_[a-zA-Z0-9]+$/.test(row.settlement_id) ? row.settlement_id : null,
      credit: amount(row.credit), debit: amount(row.debit), fee: amount(row.fee), tax: amount(row.tax),
      match: row.type === 'payment' ? row.amount === saved.gross : Boolean(refund && row.amount === refund.amount),
    });
  }
  return { rows, next: response.items.length === count && offset + count <= 10000 ? offset + count : null };
}
