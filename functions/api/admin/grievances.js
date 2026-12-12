import { InputError, json } from '../../lib/catalog.js';
import { checkoutBody } from '../../lib/checkout-input.js';
import { fileComplaint, grievanceError, grievanceId, grievanceText } from '../../lib/grievances.js';

export async function onRequestGet({ request, env }) {
  try {
    const db = env.CATALOG_DB;
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (id) {
      if (!grievanceId(id)) throw new InputError('Invalid complaint reference.');
      const row = await db.prepare(
        'SELECT id,complaint,recorded_copy,resolution,source,created_at,acknowledged_at,due_at,recorded_at,resolved_at,revision FROM epic_grievances WHERE id=?'
      ).bind(id).first();
      if (!row) throw new InputError('Complaint not found.',404);
      return json(row);
    }
    const before = Number(params.get('before') || Number.MAX_SAFE_INTEGER);
    const cursor = params.get('cursor') || 'ZZ';
    if (!Number.isSafeInteger(before) || before < 0 || (cursor !== 'ZZ' && !grievanceId(cursor))) {
      throw new InputError('Invalid queue page.');
    }
    const { results } = await db.prepare(
      'SELECT id,source,created_at,acknowledged_at,due_at,recorded_at,resolved_at FROM epic_grievances ' +
      'WHERE created_at < ? OR (created_at = ? AND id < ?) ORDER BY created_at DESC,id DESC LIMIT 21'
    ).bind(before,before,cursor).all();
    return json({ rows:results.slice(0,20), more:results.length > 20 });
  } catch (error) {
    return grievanceError(error,json);
  }
}

export async function onRequestPost({ request, env, data }) {
  try {
    const db = env.CATALOG_DB;
    const input = await checkoutBody(request,24 * 1024);
    const { action, id, revision } = input;
    const now = Math.floor(Date.now() / 1000);
    if (action === 'intake') {
      const received = typeof input.receivedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.receivedAt)
        ? Date.parse(input.receivedAt + ':00+05:30') / 1000 : NaN;
      if (!Number.isSafeInteger(received) || received > now || received < 0 ||
          new Date((received + 19800) * 1000).toISOString().slice(0,16) !== input.receivedAt) {
        throw new InputError('Enter when the complaint was received in India Standard Time.');
      }
      return json(await fileComplaint(db,grievanceText(input.text,'Complaint'),'support',now,data.admin,received),201);
    }
    if (!grievanceId(id) || !Number.isSafeInteger(revision) || revision < 1) throw new InputError('Invalid complaint revision.');
    let statement;
    if (action === 'record') {
      statement = db.prepare('UPDATE epic_grievances SET recorded_copy=?,recorded_at=?,revision=revision+1 WHERE id=? AND revision=? AND recorded_at IS NULL')
        .bind(grievanceText(input.text,'Recorded copy'),now,id,revision);
    } else if (action === 'resolve') {
      statement = db.prepare('UPDATE epic_grievances SET resolution=?,resolved_at=?,revision=revision+1 WHERE id=? AND revision=? AND recorded_at IS NOT NULL AND resolved_at IS NULL')
        .bind(grievanceText(input.text,'Resolution'),now,id,revision);
    } else {
      throw new InputError('Unknown complaint action.');
    }
    const [result] = await db.batch([
      statement,
      db.prepare('INSERT INTO epic_admin_audit(actor,action,target) SELECT ?,?,? WHERE changes()=1')
        .bind(data.admin,'grievance-'+action,id),
    ]);
    if (!result.meta.changes) throw new InputError('Complaint changed or this step is no longer available. Refresh and try again.',409);
    return json({ ok:true });
  } catch (error) {
    return grievanceError(error,json);
  }
}
