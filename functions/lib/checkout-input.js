import { InputError, invitationPolicy, readLimited, validId } from './catalog.js';

export async function checkoutBody(request, limit = 16 * 1024) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) throw new InputError('Request origin denied.', 403);
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') throw new InputError('Expected JSON.', 415);
  const bytes = await readLimited(request, limit);
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new InputError('Invalid JSON.');
}

export async function publishedTemplate(db, id) {
  if (!validId(id)) throw new InputError('Select an invitation from the catalog.');
  const row = await db.prepare('SELECT revision,published FROM epic_templates WHERE id=? AND archived=0').bind(id).first();
  if (!row?.published) throw new InputError('The invitation is no longer available.', 404);
  return { revision: row.revision, ...JSON.parse(row.published) };
}

export function classicDraft(input) {
  const draft = {};
  const limits = { name1: 150, name2: 150, date: 100, time: 100, venue: 200, address: 700, closing: 700, eyebrow: 200, message: 2000 };
  for (const [name, limit] of Object.entries(limits)) {
    const value = input?.[name] ?? '';
    if (typeof value !== 'string' || value.length > limit) throw new InputError('An invitation field is invalid.');
    draft[name] = value;
  }
  if (['name1', 'name2', 'date', 'venue'].some(key => !draft[key].trim())) throw new InputError('Names, date and venue are required.');
  const photo = input?.photoData || '';
  if (typeof photo !== 'string' || photo.length > 6_000_000 || (photo && !/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))) {
    throw new InputError('Use a PNG, JPEG, WebP or GIF photo up to 4.5 MB.');
  }
  draft.photoData = photo;
  return draft;
}

export function htmlAttachment(source, interactive = false) {
  return new Response(source, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Disposition': 'attachment; filename="epic-invite.html"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': (interactive ? '' : 'sandbox; ') + invitationPolicy(interactive) + " frame-ancestors 'none';",
  } });
}
