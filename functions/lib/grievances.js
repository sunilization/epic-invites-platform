import { InputError } from './catalog.js';

const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const hash = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
export const grievanceId = value => typeof value === 'string' && /^EI-[A-F0-9]{16}$/.test(value);
export const grievanceError = (error, json) => error instanceof InputError
  ? json({ error: error.message }, error.status) : json({ error: 'Complaint service is temporarily unavailable.' }, 503);

export function grievanceText(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    throw new InputError(label + ' must contain 1–4,000 characters.');
  }
  return value.trim();
}

export function resolutionDeadline(now) {
  const target = new Date(now * 1000 + 19800000);
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day,lastDay));
  return (target.getTime() - 19800000) / 1000;
}

export async function limitIntake(db, ip, now) {
  if (!ip) throw new InputError('Complaint intake is unavailable. Contact support.',503);
  const hour = Math.floor(now / 3600);
  const bucket = await hash(hour + ':' + ip);
  const [, result] = await db.batch([
    db.prepare('DELETE FROM epic_grievance_rate WHERE expires_at<=?').bind(now),
    db.prepare('INSERT INTO epic_grievance_rate VALUES (?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=MIN(hits+1,6) RETURNING hits')
      .bind(bucket,(hour+1)*3600),
  ]);
  if (result.results[0].hits > 5) throw new InputError('Too many submissions. Try again later or contact support.',429);
}

export async function fileComplaint(db, text, source, now, actor, received = now) {
  const id = 'EI-' + hex(crypto.getRandomValues(new Uint8Array(8))).toUpperCase();
  const trackingCode = hex(crypto.getRandomValues(new Uint8Array(24)));
  const dueAt = resolutionDeadline(received);
  const statements = [db.prepare(
    'INSERT INTO epic_grievances(id,tracking_hash,complaint,source,created_at,acknowledged_at,due_at) VALUES (?,?,?,?,?,?,?)'
  ).bind(id,await hash(trackingCode),text,source,received,now,dueAt)];
  if (actor) statements.push(db.prepare('INSERT INTO epic_admin_audit(actor,action,target) VALUES (?,?,?)')
    .bind(actor,'grievance-intake',id));
  await db.batch(statements);
  return { id, trackingCode, complaint:text, acknowledged_at:now, created_at:received, due_at:dueAt };
}

export async function findComplaint(db, id, trackingCode) {
  if (!grievanceId(id) || typeof trackingCode !== 'string' || !/^[a-f0-9]{48}$/.test(trackingCode)) {
    throw new InputError('Enter a valid complaint reference and tracking code.');
  }
  const row = await db.prepare(
    'SELECT id,complaint,recorded_copy,resolution,created_at,acknowledged_at,due_at,recorded_at,resolved_at FROM epic_grievances WHERE id=? AND tracking_hash=?'
  ).bind(id,await hash(trackingCode)).first();
  if (!row) throw new InputError('Complaint not found. Check your reference and tracking code.',404);
  return row;
}
