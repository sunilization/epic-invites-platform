import { businessPolicySettings, loadBusinessPolicy, renderPolicyPages, verifiedPublicEmail } from '../../lib/business-policy.js';
import { liveRevenue } from '../../lib/live-revenue.js';
import { checkoutActivity } from '../../lib/checkout-activity.js';
import { InputError, json, listCatalog, readLimited, validId } from '../../lib/catalog.js';

const settingFields = {
  heading: 150, subheading: 500, offer: 300, announcement: 300, contactEmail: 254, whatsapp: 15,
};
const decoder = new TextDecoder('utf-8', { fatal: true });
const key = () => crypto.randomUUID();

function string(value, limit, minimum = 0) {
  if (typeof value !== 'string' || value.trim().length < minimum || value.trim().length > limit) {
    throw new InputError('A text field is missing or too long.');
  }
  return value.trim();
}

function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new InputError('A numeric value is out of range.');
  return value;
}

async function body(request) {
  if (request.headers.get('Content-Type') !== 'application/json') throw new InputError('Expected application/json.', 415);
  const bytes = await readLimited(request, 16 * 1024);
  try {
    const data = JSON.parse(decoder.decode(bytes));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new InputError('Invalid JSON.');
}


async function checkWriteLimit(db, actor) {
  const minute = Math.floor(Date.now() / 60000);
  const accepted = await db.prepare(
    'INSERT INTO epic_admin_write_limits(actor,minute,attempts) VALUES (?,?,1) ' +
    'ON CONFLICT(actor) DO UPDATE SET minute=excluded.minute, ' +
    'attempts=CASE WHEN minute=excluded.minute THEN attempts+1 ELSE 1 END ' +
    'WHERE minute<>excluded.minute OR attempts<30 RETURNING attempts'
  ).bind(actor, minute).first();
  if (!accepted) throw new InputError('Too many admin changes. Try again in a minute.', 429);
}

async function audited(db, statement, actor, action, target, conflict = 'This record changed. Refresh and try again.') {
  const [result] = await db.batch([
    statement,
    db.prepare('INSERT INTO epic_admin_audit(actor,action,target) SELECT ?,?,? WHERE changes() = 1')
      .bind(actor, action, target),
  ]);
  // D1 counts trigger writes in the result; each catalog statement directly targets one row.
  if (!result.meta.changes) throw new InputError(conflict, 409);
}

async function template(db, id) {
  if (!validId(id)) throw new InputError('Invalid invitation.');
  const row = await db.prepare('SELECT * FROM epic_templates WHERE id=?').bind(id).first();
  if (!row) throw new InputError('Invitation not found.', 404);
  return row;
}

async function copyName(db, record) {
  const { results } = await db.prepare(
    "SELECT lower(json_extract(draft, '$.name')) AS name FROM epic_templates WHERE json_extract(draft, '$.category')=?"
  ).bind(record.category).all();
  const names = new Set(results.map(row => row.name));
  for (let number = 1; number <= names.size + 1; number++) {
    const suffix = number === 1 ? ' (copy)' : ' (copy ' + number + ')';
    const candidate = record.name.slice(0, 100 - suffix.length) + suffix;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
  throw new InputError('The copy could not be named. Try again.', 409);
}

async function draftFrom(db, input, current = {}) {
  const { category, free } = input;
  if (!validId(category) || !await db.prepare('SELECT id FROM epic_categories WHERE id=?').bind(category).first()) {
    throw new InputError('Select an existing category.');
  }
  if (typeof free !== 'boolean' || typeof input.featured !== 'boolean') throw new InputError('Invalid options.');
  const price = integer(input.price, 0, 100000000);
  const discount = input.discount === null ? null : integer(input.discount, 100, 100000000);
  if ((free && (price !== 0 || discount !== null)) || (!free && (price < 100 || discount >= price))) {
    throw new InputError('Enter a valid price and a discount below the regular price.');
  }
  if (input.kind !== undefined && !['classic', 'uploaded'].includes(input.kind)) throw new InputError('Select a template format.');
  if (current.kind === 'heritage' && !free) throw new InputError('The Heritage Scroll demo must stay free.');
  return {
    name: string(input.name, 100, 1), description: string(input.description, 1500),
    category, free, price, discount, position: integer(input.position, 0, 100000), featured: input.featured,
    kind: current.kind || input.kind || 'classic', theme: current.theme || 'green',
    thumbnail: current.thumbnail || null, html: current.html || null,
    ...(current.interactive ? { interactive: true, embeddedEditor: Boolean(current.embeddedEditor) } : {}),
  };
}

async function activity(db) {
  if (!db) return { orders: null, downloads: null };
  const { results } = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('checkout_orders','download_events')"
  ).all();
  const names = new Set(results.map(row => row.name));
  return {
    orders: names.has('checkout_orders') ? (await db.prepare(
      'SELECT invitation_id, amount, currency, status, created_at FROM checkout_orders ORDER BY created_at DESC LIMIT 100'
    ).all()).results : null,
    downloads: names.has('download_events') ? (await db.prepare(
      'SELECT event_type, invitation_name, created_at, status FROM download_events ORDER BY created_at DESC LIMIT 100'
    ).all()).results : null,
  };
}

export async function onRequestGet({ env, data, request }) {
  if (!env.CATALOG_DB) return json({ error: 'Catalog database is not configured.' }, 503);
  try {
    const db = env.CATALOG_DB;
    const params = request ? new URL(request.url).searchParams : new URLSearchParams();
    if (params.has('businessPolicyHistory')) {
      const current = await loadBusinessPolicy(db);
      if (!current) throw new InputError('Business policy storage is not configured.', 503);
      const before = params.has('before') ? integer(Number(params.get('before')),1,Number.MAX_SAFE_INTEGER) : current.revision + 1;
      const { results } = await db.prepare(
        'SELECT revision,published,created_at,actor FROM epic_business_policy_versions WHERE revision<? ORDER BY revision DESC LIMIT 21'
      ).bind(before).all();
      const versions = results.slice(0,20);
      return json({ versions, next:results.length > 20 ? versions.at(-1).revision : null });
    }
    if (params.has('history')) {
      const id = params.get('history');
      const record = await template(db, id);
      const before = params.has('before') ? integer(Number(params.get('before')), 1, Number.MAX_SAFE_INTEGER) : record.revision + 1;
      const { results } = await db.prepare(
        'SELECT revision,created_at,archived,published IS NOT NULL AS published,' +
        "json_extract(draft,'$.name') AS name FROM epic_template_versions WHERE template_id=? AND revision<? ORDER BY revision DESC LIMIT 21"
      ).bind(id, before).all();
      const versions = results.slice(0, 20);
      return json({ versions, next: results.length > 20 ? versions.at(-1).revision : null });
    }
    const [catalog, audit, history, testCheckout, liveCheckoutRevenue, businessDraft, businessPublished] = await Promise.all([
      listCatalog(db, true),
      db.prepare('SELECT created_at, actor, action, target FROM epic_admin_audit ORDER BY id DESC LIMIT 100').all(),
      activity(env.DOWNLOAD_DB).catch(error => {
        console.error('Download activity read failed', error.name);
        return { orders: null, downloads: null, activityUnavailable: true };
      }),
      checkoutActivity(db).catch(() => null),
      env.LIVE_CHECKOUT_DB && env.LIVE_CHECKOUT_DB !== db ? liveRevenue(env.LIVE_CHECKOUT_DB).catch(() => null) : null,
      loadBusinessPolicy(db),
      loadBusinessPolicy(db,true),
    ]);
    return json({
      ...catalog, ...history, testCheckout, liveCheckoutRevenue,
      businessPolicy: businessDraft ? {
        revision:businessDraft.revision, settings:businessDraft.settings, publishedRevision:businessPublished?.revision ?? null,
        supportVerified:Boolean(verifiedPublicEmail(businessDraft.settings,env)),
      } : null,
      suggestionReview: Boolean(request && env.ADMIN_ORIGIN?.endsWith('.pages.dev') &&
        new URL(request.url).origin === env.ADMIN_ORIGIN),
      audit: audit.results, uploads: Boolean(env.CATALOG_MEDIA), admin: data.admin,
    });
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    console.error('Admin catalog read failed', error.name);
    return json({ error: 'Catalog database is unavailable. Check the binding and migration.' }, 503);
  }
}

export async function onRequestPost({ request, env, data }) {
  const db = env.CATALOG_DB;
  if (!db) return json({ error: 'Catalog database is not configured.' }, 503);
  try {
    await checkWriteLimit(db, data.admin);
    const input = await body(request);
    const { action, id } = input;
    if (action === 'business-policy') {
      const seen = await loadBusinessPolicy(db);
      if (!seen) throw new InputError('Business policy storage is not configured.', 503);
      const revision = integer(input.revision,1,Number.MAX_SAFE_INTEGER-1);
      if (seen.revision !== revision) throw new InputError('Business settings changed. Reload and try again.',409);
      if (typeof input.publish !== 'boolean') throw new InputError('Select draft or publish.');
      const settings = businessPolicySettings(input.settings || {});
      const supportEmail = verifiedPublicEmail(settings,env);
      if (input.publish && (!supportEmail || !settings.legalName || !settings.registrationType ||
        !settings.customerPhone || !settings.grievanceDesignation || input.confirmedLegalDetails !== true)) {
        throw new InputError('Publishing requires a verified support mailbox and confirmed legal, registration, phone and grievance details.');
      }
      const pages = renderPolicyPages(settings,{ published:input.publish,supportEmail });
      await audited(db,db.prepare(
        'INSERT INTO epic_business_policy_versions(revision,settings,pages,published,actor) ' +
        'SELECT ?,?,?,?,? WHERE (SELECT MAX(revision) FROM epic_business_policy_versions)=?'
      ).bind(revision + 1,JSON.stringify(settings),JSON.stringify(pages),Number(input.publish),data.admin,revision),
      data.admin,input.publish ? 'publish-business-policy' : 'save-business-policy','business-support');
      return json({ revision:revision + 1 });
    }
    if (action === 'settings') {
      const settings = {};
      for (const [field, limit] of Object.entries(settingFields)) settings[field] = string(input[field], limit);
      if (settings.whatsapp && !/^[1-9][0-9]{6,14}$/.test(settings.whatsapp)) throw new InputError('Enter a WhatsApp number with country code and digits only.');
      if (settings.contactEmail && !/^[^@\s?#%&]+@[^@\s?#%&]+\.[a-zA-Z]{2,}$/.test(settings.contactEmail)) throw new InputError('Enter a valid contact email.');
      await audited(db, db.prepare('UPDATE epic_settings SET value=?, revision=revision+1 WHERE id=1 AND revision=?')
        .bind(JSON.stringify(settings), integer(input.revision, 1, Number.MAX_SAFE_INTEGER)), data.admin, action, 'homepage');
      return json({ ok: true });
    }
    if (action === 'category') {
      const name = string(input.name, 80, 1);
      const description = string(input.description, 300);
      if (id && !validId(id)) throw new InputError('Invalid category.');
      const existing = id ? await db.prepare('SELECT * FROM epic_categories WHERE id=?').bind(id).first() : null;
      if (id && !existing) throw new InputError('Category not found.', 404);
      const duplicate = await db.prepare('SELECT id FROM epic_categories WHERE name=? AND id<>?').bind(name, id || '').first();
      if (duplicate) throw new InputError('A category with that name already exists.', 409);
      const categoryId = id || key();
      const statement = existing
        ? db.prepare('UPDATE epic_categories SET name=?,description=? WHERE id=?').bind(name, description, id)
        : db.prepare('INSERT OR IGNORE INTO epic_categories(id,name,description,symbol,position) SELECT ?,?,?,?,COALESCE(MAX(position),-1)+1 FROM epic_categories')
          .bind(categoryId, name, description, name[0].toUpperCase());
      await audited(db, statement, data.admin, action, categoryId);
      return json({ id: categoryId });
    }
    if (action === 'create' || action === 'duplicate') {
      const record = action === 'create' ? await draftFrom(db, input) : JSON.parse((await template(db, id)).draft);
      if (action === 'duplicate') record.name = await copyName(db, record);
      const newId = key();
      await audited(db, db.prepare('INSERT OR IGNORE INTO epic_templates(id,draft) VALUES (?,?)')
        .bind(newId, JSON.stringify(record)), data.admin, action, newId, 'A template with that name already exists in the category.');
      return json({ id: newId, revision: 1, publicationStatus: 'unpublished' }, 201);
    }
    if (!['save', 'publish', 'unpublish', 'archive', 'restore', 'rollback'].includes(action)) throw new InputError('Unknown action.');
    const row = await template(db, id);
    const revision = integer(input.revision, 1, Number.MAX_SAFE_INTEGER);
    if (row.revision !== revision) throw new InputError('This invitation changed. Refresh and try again.', 409);
    if (row.archived && action !== 'restore') throw new InputError('Restore this invitation before editing or publishing.', 409);
    const current = JSON.parse(row.draft);
    let draft = action === 'save' ? JSON.stringify(await draftFrom(db, input, current)) : row.draft;
    if (action === 'rollback') {
      const from = integer(input.version, 1, revision - 1);
      const saved = await db.prepare('SELECT draft FROM epic_template_versions WHERE template_id=? AND revision=?')
        .bind(id, from).first();
      if (!saved) throw new InputError('Template version not found.', 404);
      draft = saved.draft;
    }
    if (action === 'publish' && current.kind === 'uploaded' && !current.html) {
      throw new InputError('Upload an invitation HTML file before publishing.');
    }
    let published = row.published;
    if (action === 'publish') published = draft;
    if (action === 'unpublish' || action === 'archive') published = null;
    const archived = action === 'archive' ? 1 : 0;
    await audited(db, db.prepare('UPDATE OR IGNORE epic_templates SET draft=?,published=?,archived=?,revision=revision+1 WHERE id=? AND revision=?')
      .bind(draft, published, archived, id, revision), data.admin, action, id,
    'The record changed or a template with that name already exists in the category.');
    return json({
      id, revision: revision + 1,
      publicationStatus: archived ? 'archived' : published ? 'published' : 'unpublished',
    });
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    console.error('Admin catalog write failed', error.name);
    return json({ error: 'Catalog update failed.' }, 500);
  }
}

function uploadType(request, bytes, type) {
  const contentType = request.headers.get('Content-Type');
  if (type === 'html') {
    if (contentType !== 'text/html') throw new InputError('Select an HTML file.', 415);
    let source;
    try { source = decoder.decode(bytes); } catch { throw new InputError('Use a UTF-8 HTML file.'); }
    if (!/^\s*(?:<!doctype html\s*>\s*)?<html(?:\s|>)/i.test(source)) throw new InputError('Upload a full HTML document.');
    return {
      contentType: 'text/html',
      embeddedEditor: /<dialog\b[^>]*\bid=["']invite-editor["']/i.test(source) &&
        /<script\b[^>]*\bid=["']editor-code["']/i.test(source),
    };
  }
  const matches = (offset, signature) => signature.every((byte, index) => bytes[index + offset] === byte);
  if (contentType === 'image/png' && matches(0, [137,80,78,71,13,10,26,10])) return { contentType };
  if (contentType === 'image/jpeg' && matches(0, [255,216,255])) return { contentType };
  if (contentType === 'image/webp' && matches(0, [82,73,70,70]) && matches(8, [87,69,66,80])) return { contentType };
  throw new InputError('Select a PNG, JPEG, or WebP image.', 415);
}

export async function onRequestPut({ request, env, data }) {
  const db = env.CATALOG_DB;
  const bucket = env.CATALOG_MEDIA;
  if (!db || !bucket) return json({ error: 'Upload storage is not configured.' }, 503);
  try {
    await checkWriteLimit(db, data.admin);
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    const type = params.get('type');
    if (!['thumbnail', 'html'].includes(type)) throw new InputError('Invalid upload field.');
    const row = await template(db, id);
    const revision = Number(params.get('revision'));
    if (row.archived || row.revision !== revision) throw new InputError('This invitation changed. Refresh and try again.', 409);
    const draft = JSON.parse(row.draft);
    if (type === 'html' && draft.kind === 'heritage') throw new InputError('The bundled Heritage Scroll editor requires its original template.');
    const bytes = await readLimited(request, (type === 'html' ? 24 : 2) * 1024 * 1024);
    const { contentType, embeddedEditor } = uploadType(request, bytes, type);
    const objectKey = 'catalog/' + id + '/' + key();
    await bucket.put(objectKey, bytes, { httpMetadata: { contentType },
      ...(type === 'html' ? { customMetadata: { interactive: '1' } } : {}),
    });
    draft[type] = objectKey;
    if (type === 'html') Object.assign(draft, { kind: 'uploaded', interactive: true, embeddedEditor });
    try {
      await audited(db, db.prepare('UPDATE epic_templates SET draft=?,revision=revision+1 WHERE id=? AND revision=?')
        .bind(JSON.stringify(draft), id, revision), data.admin, 'upload-' + type, id);
    } catch (error) {
      if (error instanceof InputError) await bucket.delete(objectKey);
      throw error;
    }
    return json({ id });
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    console.error('Catalog upload failed', error.name);
    return json({ error: 'Upload failed.' }, 500);
  }
}
