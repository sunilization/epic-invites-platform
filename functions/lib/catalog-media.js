import { countFreeDownload } from './checkout-activity.js';
import { frameDocument, invitationPolicy, json, validId } from './catalog.js';

export async function serveMedia(context, admin = false) {
  const { env, params } = context;
  const { id, type } = params;
  if (!validId(id) || !['thumbnail', 'html'].includes(type)) return json({ error: 'Media not found.' }, 404);
  if (!env.CATALOG_DB || !env.CATALOG_MEDIA) return json({ error: 'Media storage is not configured.' }, 503);
  const row = await env.CATALOG_DB.prepare(admin ?
    'SELECT draft AS record FROM epic_templates WHERE id=?' :
    'SELECT published AS record FROM epic_templates WHERE id=? AND archived=0').bind(id).first();
  const record = row?.record && JSON.parse(row.record);
  if (!record?.[type]) return json({ error: 'Media not found.' }, 404);
  if (!admin && type === 'html' && !record.free) return json({ error: 'Paid checkout is not configured for this invitation.' }, 403);
  const asset = await env.CATALOG_MEDIA.get(record[type]);
  if (!asset) return json({ error: 'Media not found.' }, 404);
  if (type === 'html') {
    const download = !admin && new URL(context.request.url).searchParams.has('download');
    const interactive = record.interactive === true && asset.customMetadata?.interactive === '1';
    const source = frameDocument(asset.body, { interactive, downloads: !admin, branded: !admin && record.free });
    if (download && !admin) await countFreeDownload(env.CATALOG_DB, id).catch(() => {});
    return new Response(source, { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': (interactive ? '' : 'sandbox; ') + invitationPolicy(interactive) + (admin ? " frame-ancestors 'self';" : " frame-ancestors 'none';"),
      ...(download ? { 'Content-Disposition': 'attachment; filename="invitation.html"' } : {}),
    } });
  }
  return new Response(asset.body, { headers: {
    'Content-Type': asset.httpMetadata.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
