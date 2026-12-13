import { InputError, json } from '../../lib/catalog.js';
import { checkoutBody } from '../../lib/checkout-input.js';
import { issuer } from '../../lib/admin-auth.js';

const statuses = new Set(['pending', 'reviewed', 'accepted', 'completed', 'rejected']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const now = () => Math.floor(Date.now() / 1000);

export function suggestionReviewAvailable(request, env) {
  return Boolean(request && issuer(env) && ['https://admin.epicinvites.co.in',
    'https://admin-management.epic-invites-platform.pages.dev'].includes(env.ADMIN_ORIGIN) &&
    new URL(request.url).origin === env.ADMIN_ORIGIN);
}

async function handle({ request, env, data }, operation) {
  // The parent middleware verifies the signed Access assertion and the mutation origin.
  if (!data?.admin || !suggestionReviewAvailable(request, env)) return json({ error: 'Not found.' }, 404);
  try {
    return await operation(env.CATALOG_DB);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    return json({ error: 'Suggestion review is unavailable.' }, 503);
  }
}

export function onRequestGet(context) {
  return handle(context, async db => {
    const params = new URL(context.request.url).searchParams;
    const before = Number(params.get('before') ?? Number.MAX_SAFE_INTEGER);
    const cursor = params.get('cursor') ?? '~';
    const status = params.get('status') ?? '';
    if (!Number.isSafeInteger(before) || before < 1 || (cursor !== '~' && !uuid.test(cursor)) ||
        (status && !statuses.has(status))) throw new InputError('Invalid suggestion filter.');
    const { results } = await db.prepare(
      'SELECT s.id,s.template_id,s.message,s.customer_name,s.contact,s.created_at,s.status,s.revision,' +
      "COALESCE(json_extract(t.published,'$.name'),json_extract(t.draft,'$.name')) AS template_name " +
      'FROM epic_template_suggestions s LEFT JOIN epic_templates t ON t.id=s.template_id ' +
      'WHERE s.expires_at>? AND (s.created_at<? OR (s.created_at=? AND s.id<?)) ' +
      (status ? 'AND s.status=? ' : '') + 'ORDER BY s.created_at DESC,s.id DESC LIMIT 21'
    ).bind(now(), before, before, cursor, ...(status ? [status] : [])).all();
    return json({ rows: results.slice(0, 20), more: results.length > 20 });
  });
}

export function onRequestPost(context) {
  return handle(context, async db => {
    const { id, revision, status } = await checkoutBody(context.request, 2048);
    if (typeof id !== 'string' || !uuid.test(id) || !Number.isSafeInteger(revision) ||
        revision < 1 || !statuses.has(status)) throw new InputError('Invalid suggestion change.');
    const [updated] = await db.batch([
      db.prepare('UPDATE epic_template_suggestions SET status=?,revision=revision+1 ' +
        'WHERE id=? AND revision=? AND expires_at>? AND status<>?').bind(status, id, revision, now(), status),
      db.prepare('INSERT INTO epic_admin_audit(actor,action,target) SELECT ?,?,? WHERE changes()=1')
        .bind(context.data.admin, 'suggestion-' + status, id),
    ]);
    if (!updated.meta.changes) throw new InputError('Suggestion changed or expired. Refresh the queue.', 409);
    return json({ ok: true });
  });
}
