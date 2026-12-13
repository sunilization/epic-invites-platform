import { InputError } from './catalog.js';
import { classicDraft } from './checkout-input.js';

export const tokenPattern = /^[a-f0-9]{64}$/;
export const token = () => crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','');
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
const sha = async value => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const now = () => Math.floor(Date.now()/1000);
const ownerHash = code => sha('epic-guest-owner-v1:' + code);

export function guestUrl(request, access) {
  return new URL('/api/free-invitation?access=' + access,request.url).href;
}

export async function reserveGuestRequest(db, request, action, limit) {
  const hour = Math.floor(now()/3600);
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = await sha(action + ':' + hour + ':' + address);
  const [, rows] = await db.batch([
    db.prepare('DELETE FROM epic_guest_publish_limits WHERE expires_at<=?').bind(hour),
    db.prepare('INSERT INTO epic_guest_publish_limits(bucket,attempts,expires_at) VALUES (?,1,?) ' +
      'ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(bucket,hour+1),
  ]);
  if ((rows.results?.[0]?.attempts ?? Infinity) > limit) {
    throw new InputError('Too many requests. Try again later.',429);
  }
}

export function guestOwnerByAccess(db, access) {
  return db.prepare('SELECT theme,object_key,expires_at FROM epic_guest_invitation_owners WHERE access=?').bind(access).first();
}

export async function ownerDraft(storage, key) {
  const asset = await storage.get(key);
  if (!asset) throw new InputError('Invitation temporarily unavailable.',503);
  return JSON.parse(await asset.text());
}

async function storeDraft(storage, access, draft) {
  const key = 'owned-guest-drafts/' + access + '/' + crypto.randomUUID() + '.json';
  await storage.put(key,JSON.stringify(draft),{httpMetadata:{contentType:'application/json'}});
  return key;
}

export async function createGuestOwner(env, templateId, theme, draft, expiresAt) {
  const access = token();
  const ownerCode = token();
  const key = await storeDraft(env.CATALOG_MEDIA,access,draft);
  await env.CATALOG_DB.prepare('INSERT INTO epic_guest_invitation_owners(access,owner_hash,template_id,theme,object_key,expires_at) VALUES (?,?,?,?,?,?)')
    .bind(access,await ownerHash(ownerCode),templateId,theme || '',key,expiresAt).run();
  return { access, ownerCode };
}

export async function manageGuestOwner(env, request, input) {
  if (typeof input.code !== 'string' || !tokenPattern.test(input.code)) {
    throw new InputError('Enter a valid private recovery code.');
  }
  const hash = await ownerHash(input.code);
  const db = env.CATALOG_DB;
  const record = await db.prepare('SELECT access,revision,object_key,expires_at FROM epic_guest_invitation_owners WHERE owner_hash=? AND expires_at>?')
    .bind(hash,now()).first();
  if (!record) throw new InputError('Invitation not found or expired.',404);
  const draft = await ownerDraft(env.CATALOG_MEDIA,record.object_key);
  const { photoData, ...details } = draft;
  const response = { url:guestUrl(request,record.access), revision:record.revision, expiresAt:record.expires_at, draft:details };
  if (input.action === 'recover') return response;
  if (!Number.isSafeInteger(input.revision) || input.revision !== record.revision) {
    throw new InputError('Invitation changed. Recover it again before saving.',409);
  }
  const next = classicDraft({...input.draft, photoData});
  const key = await storeDraft(env.CATALOG_MEDIA,record.access,next);
  const result = await db.prepare('UPDATE epic_guest_invitation_owners SET object_key=?,revision=revision+1 WHERE owner_hash=? AND revision=? AND expires_at>?')
    .bind(key,hash,record.revision,now()).run();
  if (!result.meta.changes) {
    await env.CATALOG_MEDIA.delete(key).catch(() => {});
    throw new InputError('Invitation changed or expired. Recover it again before saving.',409);
  }
  return { url:response.url, revision:record.revision+1, expiresAt:record.expires_at };
}
