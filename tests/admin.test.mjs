import { onRequestGet as viewLink, onRequestPost as shareLink } from '../functions/api/invitation-link.js';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { protect } from '../functions/lib/admin-auth.js';
import { onRequestGet, onRequestPost, onRequestPut } from '../functions/api/admin/index.js';
import { onRequestGet as storefront } from '../functions/api/catalog/index.js';
import { onRequestGet as paymentOrders } from '../functions/api/admin/payment-orders.js';
import { onRequestGet as settlements } from '../functions/api/admin/settlements.js';
import { serveMedia } from '../functions/lib/catalog-media.js';
import { onRequestPost as checkoutStatus } from '../functions/api/checkout-status.js';
import { onRequestPost as createOrder } from '../functions/api/create-order.js';
import { onRequestPost as verifyPayment } from '../functions/api/verify-payment.js';
import { onRequestPost as freeExport } from '../functions/api/free-export.js';
import { onRequestPost as paidDownload } from '../functions/api/paid-download.js';
import { onRequestPost as downloadEvent } from '../functions/api/download-event.js';
import { onRequestGet as turnstileConfig } from '../functions/api/turnstile-config.js';
import { onRequestPost as paymentWebhook } from '../functions/api/payment-webhook.js';
import { onRequest as unknownApi } from '../functions/api/[[path]].js';

const migration = readFileSync(new URL('../migrations/0003_admin_catalog.sql', import.meta.url), 'utf8');

test('unknown Preview API routes return uncached JSON 404s without changing other hosts', async () => {
  const origin = 'https://admin-management.epic-invites-platform.pages.dev';
  const next = () => assert.fail('An unknown Preview API route must not reach the storefront fallback.');
  for (const path of ['/api', '/api/unknown', '/api/admin/razorpay-diagnostic']) {
    const response = await unknownApi({ request: new Request(origin + path), next });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'Not found.' });
  }
  const head = await unknownApi({ request: new Request(origin + '/api/unknown', { method: 'HEAD' }), next });
  assert.equal(head.status, 404);
  assert.equal(await head.text(), '');
  const fallback = new Response('existing fallback');
  const production = new Request('https://epicinvites.co.in/api/unknown');
  assert.equal(await unknownApi({ request: production, next: () => fallback }), fallback);
});

function localDatabase() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  sql.exec(migration);
  sql.exec(readFileSync(new URL('../migrations/0004_checkout.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0006_activity_reporting.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0007_live_finance.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0008_template_versions.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0009_business_policy.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0010_grievances.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0005_heritage_notifications.sql', import.meta.url), 'utf8'));
  return {
    prepare(query) {
      const statement = sql.prepare(query);
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        all() { return { results: statement.all(...params) }; },
        first() { return statement.get(...params); },
        run() { return { meta: { changes: statement.run(...params).changes } }; },
        execute() { return /^(SELECT)|\bRETURNING\b/i.test(query) ? this.all() : this.run(); },
      };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('Access signature, audience, expiration, email allowlist and mutation origin', async () => {
  const env = {
    ACCESS_TEAM_DOMAIN: 'test-team.cloudflareaccess.com', ACCESS_AUD: 'test-audience', ADMIN_ORIGIN: 'https://admin.example.test',
  };
  const keys = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(url, 'https://test-team.cloudflareaccess.com/cdn-cgi/access/certs');
    return Response.json({ keys: [{ ...jwk, kid: 'test-key' }] });
  };
  try {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    async function jwt(overrides = {}) {
      const message = encode({ alg: 'RS256', kid: 'test-key' }) + '.' + encode({
        iss: 'https://test-team.cloudflareaccess.com', aud: ['test-audience'], iat: now, exp: now + 60,
        email: 'epicinvites.in@gmail.com', ...overrides,
      });
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, Buffer.from(message));
      return message + '.' + Buffer.from(signature).toString('base64url');
    }
    async function check(token, expected, options = {}) {
      const { method = 'GET', origin, url = env.ADMIN_ORIGIN, config = env } = options;
      const headers = new Headers();
      if (token) headers.set('Cf-Access-Jwt-Assertion', token);
      if (origin) {
        headers.set('Origin', origin);
        headers.set('X-Epic-Admin', '1');
      }
      const data = {};
      const response = await protect({
        request: new Request(url + '/api/admin', { method, headers }), env: config, data,
        next: () => Response.json({ email: data.admin }),
      });
      assert.equal(response.status, expected);
      if (expected === 200) assert.equal((await response.json()).email, 'epicinvites.in@gmail.com');
    }
    const signed = await jwt();
    await check(undefined, 401);
    await check(undefined, 503, { config: {} });
    await check(signed, 200);
    await check(signed, 403, { url: 'https://alternate.example.test' });
    await check(signed, 403, { method: 'POST', origin: 'https://other.example.test' });
    await check(signed, 200, { method: 'POST', origin: env.ADMIN_ORIGIN });
    await check(signed.replace(/\.[^.]+$/, '.AAAA'), 401);
    await check(await jwt({ email: 'other@example.test' }), 403);
    await check(await jwt({ exp: now - 1 }), 401);
    await check(await jwt({ aud: ['wrong-app'] }), 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('seed, drafts, publish, uploads, archive, restore, category, settings and audit', async () => {
  const objects = new Map();
  const env = {
    CATALOG_DB: localDatabase(),
    CATALOG_MEDIA: {
      async put(key, bytes, { httpMetadata, customMetadata }) { objects.set(key, { bytes, httpMetadata, customMetadata }); },
      async delete(key) { objects.delete(key); },
      async get(key) {
        const object = objects.get(key);
        if (object) return { body: new Blob([object.bytes]).stream(), httpMetadata: object.httpMetadata, customMetadata: object.customMetadata };
      },
    },
  };
  const url = 'https://admin.example.test/api/admin';
  const data = { admin: 'epicinvites.in@gmail.com' };
  const post = input => onRequestPost({
    env, data, request: new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  });
  const upload = (id, revision, type, contentType, body) => onRequestPut({
    env, data, request: new Request(url + '?' + new URLSearchParams({ id, revision, type }), {
      method: 'PUT', headers: { 'Content-Type': contentType }, body,
    }),
  });
  const admin = async () => (await onRequestGet({ env, data })).json();
  const publicCatalog = async () => (await storefront({ env, request: new Request('https://epicinvites.co.in/api/catalog') })).json();
  const seed = await publicCatalog();
  assert.equal(seed.templates.length, 20);
  assert.equal(seed.categories.length, 6);
  assert.equal((await admin()).orders, null);
  const details = { name: 'Garden', category: 'wedding', description: 'A spring invitation', free: true, featured: true, price: 0, discount: null, position: 0 };
  assert.equal((await post({ action: 'create', ...details, category: 'missing' })).status, 400);
  const created = await post({ action: 'create', ...details });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await post({ action: 'create', ...details, name: 'GARDEN' })).status, 409);
  assert.equal((await publicCatalog()).templates.some(row => row.id === id), false);
  assert.equal((await upload(id, 1, 'thumbnail', 'image/svg+xml', '<svg/>')).status, 415);
  assert.equal((await onRequestPut({ env, data, request: new Request(url + '?' +
    new URLSearchParams({ id, revision: 1, type: 'html' }), {
    method: 'PUT', headers: { 'Content-Type': 'text/html', 'Content-Length': String(24 * 1024 * 1024 + 1) }, body: 'x',
  }) })).status, 413);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2JkAAAAASUVORK5CYII=', 'base64');
  assert.equal((await upload(id, 1, 'thumbnail', 'image/png', png)).status, 200);
  const html = '<!doctype html><html><h1>Spring garden</h1></html>';
  assert.equal((await upload(id, 2, 'html', 'text/html', html)).status, 200);
  const readMedia = (type, preview = false) => serveMedia({
    env, params: { id, type }, request: new Request(url + '?download'),
  }, preview);
  assert.equal((await readMedia('html')).status, 404);
  const preview = await readMedia('html', true);
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(await preview.text(), /sandbox="allow-scripts allow-forms" srcdoc="&lt;!doctype html/);
  assert.equal((await post({ action: 'publish', id, revision: 3 })).status, 200);
  let publicRecord = (await publicCatalog()).templates.find(row => row.id === id).published;
  assert.equal(publicRecord.thumbnail, true);
  assert.equal(publicRecord.html, undefined);
  assert.equal((await readMedia('thumbnail')).headers.get('content-type'), 'image/png');
  const freeMedia = await readMedia('html');
  assert.match(freeMedia.headers.get('content-disposition'), /attachment/);
  assert.match(await freeMedia.text(), /EPIC INVITES/);
  assert.equal((await post({ action: 'save', id, revision: 3, ...details })).status, 409);
  assert.equal((await post({ action: 'save', id, revision: 4, ...details, name: 'Rose garden', free: false, price: 24900, discount: 19900 })).status, 200);
  assert.equal((await publicCatalog()).templates.find(row => row.id === id).published.name, 'Garden');
  const stalePublish = await post({ action: 'publish', id, revision: 4 });
  assert.equal(stalePublish.status, 409);
  assert.equal((await publicCatalog()).templates.find(row => row.id === id).published.name, 'Garden');
  const publish = await post({ action: 'publish', id, revision: 5 });
  assert.equal(publish.status, 200);
  assert.deepEqual(await publish.json(), { id, revision: 6, publicationStatus: 'published' });
  publicRecord = (await publicCatalog()).templates.find(row => row.id === id).published;
  assert.equal(publicRecord.name, 'Rose garden');
  assert.equal(publicRecord.discount, 19900);
  assert.equal((await readMedia('html')).status, 403);
  assert.equal((await post({ action: 'unpublish', id, revision: 6 })).status, 200);
  assert.equal((await publicCatalog()).templates.some(row => row.id === id), false);
  assert.equal((await post({ action: 'archive', id, revision: 7 })).status, 200);
  assert.equal((await post({ action: 'restore', id, revision: 8 })).status, 200);
  assert.equal((await post({ action: 'duplicate', id })).status, 201);
  const history = (await (await onRequestGet({
    env, data, request: new Request(url + '?history=' + id),
  })).json()).versions;
  assert.equal(history.length, 9);
  assert.equal(history[0].revision, 9);
  assert.equal((await post({ action: 'rollback', id, revision: 9, version: 3 })).status, 200);
  assert.equal((await admin()).templates.find(row => row.id === id).draft.name, 'Garden');
  assert.match(await (await readMedia('html', true)).text(), /Spring garden/);
  const previousCover = (await admin()).templates.find(row => row.id === id).draft.thumbnail;
  assert.equal((await upload(id, 10, 'thumbnail', 'image/png', png)).status, 200);
  assert.notEqual((await admin()).templates.find(row => row.id === id).draft.thumbnail, previousCover);
  assert.equal(objects.has(previousCover), true);
  assert.equal((await publicCatalog()).templates.some(row => row.id === id), false);

  assert.equal((await post({ action: 'category', name: 'Wedding', description: '' })).status, 409);
  assert.equal((await post({ action: 'category', name: 'Anniversary', description: 'Mark the occasion' })).status, 200);
  assert.equal((await post({ action: 'settings', revision: 1, heading: 'A new heading', subheading: '', contactEmail: '', whatsapp: '', announcement: 'New', offer: '' })).status, 200);
  const persisted = await admin();
  assert.equal(persisted.templates.find(row => row.id === id).draft.name, 'Garden');
  assert.equal(persisted.templates.find(row => row.id === id).archived, false);
  assert.equal(persisted.audit.length, 14);
  assert.equal((await publicCatalog()).settings.heading, 'A new heading');
  assert.equal((await storefront({ env: {} })).status, 503);
});

test('admin mutation rate limit resets for the next minute', async context => {
  const env = { CATALOG_DB: localDatabase() };
  const data = { admin: 'epicinvites.in@gmail.com' };
  const threshold = 600000;
  const time = context.mock.method(Date, 'now', () => threshold);
  const post = () => onRequestPost({
    env, data,
    request: new Request('https://admin.example.test/api/admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }),
  });
  for (let attempt = 0; attempt < 30; attempt++) assert.equal((await post()).status, 400);
  assert.equal((await post()).status, 429);
  time.mock.mockImplementation(() => threshold + 60000);
  assert.equal((await post()).status, 400);
});

const sampleDraft = { name1: 'కృష్ణ', name2: 'లీల', date: '2027-02-16', venue: 'హైదరాబాద్' };

const previewOrigin = 'https://admin-management.epic-invites-platform.pages.dev';

function shopPost(path, body, origin, host = 'https://shop.example.test') {
  return new Request(host + '/api/' + path, {
    method: 'POST', headers: { Origin: origin ?? host, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

const paymentPost = (path, body, origin) => shopPost(path, body, origin, previewOrigin);

test('disabled checkout and live keys fail closed on every payment endpoint', async () => {
  for (const route of [createOrder, verifyPayment, paidDownload, paymentWebhook]) {
    for (const env of [{}, { EPIC_CHECKOUT_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_live_unusable' }]) {
      assert.equal((await route({ env, request: paymentPost('payments', {}) })).status, 503);
    }
  }
});

test('classic free export requires a published free item and preserves Telugu', async () => {
  const db = localDatabase();
  const env = { CATALOG_DB: db };
  const exportDraft = () => freeExport({ env, request: shopPost('free-export', {
    ...sampleDraft, catalogTemplateId: 'wedding-1',
  }) });
  assert.equal((await exportDraft()).status, 403);
  await db.prepare("UPDATE epic_templates SET published=json_set(published, '$.free', json('true')) WHERE id='wedding-1'").run();
  const result = await exportDraft();
  assert.equal(result.status, 200);
  const freeHtml = await result.text();
  assert.match(freeHtml, /lang="te".*కృష్ణ.*హైదరాబాద్/s);
  assert.match(freeHtml, /EPIC INVITES/);
  await db.prepare("UPDATE epic_templates SET archived=1 WHERE id='wedding-1'").run();
  assert.equal((await exportDraft()).status, 404);
});

test('checkout prices and reserves one provider order, and rejects unverified fulfillment', async context => {
  const db = localDatabase();
  const objects = new Map();
  const env = {
    EPIC_CHECKOUT_MODE: 'test', CATALOG_DB: db, CATALOG_MEDIA: {
      put: async (key, source) => objects.set(key, source),
      get: async () => assert.fail('An unverified payment must never read the artifact'),
    },
    RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture', RAZORPAY_WEBHOOK_SECRET: 'webhook-fixture',
  };
  const templateId = 'wedding-1';
  const setPrice = price => db.prepare(
    "UPDATE epic_templates SET published=json_set(published, '$.price', ?) WHERE id=?"
  ).bind(price, templateId).run();

  await setPrice(24900);
  let providerOrders = 0;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.razorpay.com/v1/orders');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('rzp_test_fixture:fixture').toString('base64'));
    providerOrders++;
    assert.equal(JSON.parse(options.body).amount, 24900);
    return Response.json({ id: 'order_fixture', amount: 24900, currency: 'INR' });
  });
  const attemptToken = randomBytes(32).toString('hex');
  const input = { templateId, attemptToken, confirmedAmount: 24900, draft: sampleDraft };
  const create = (value, origin) => createOrder({ env, request: paymentPost('create-order', value, origin) });
  assert.equal((await create(input, 'https://external.example')).status, 403);
  const stale = await create({ ...input, confirmedAmount: 1 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).amount, 24900);
  const [first, second] = await Promise.all([create(input), create(input)]);
  assert.ok([first.status, second.status].includes(200));
  assert.equal(providerOrders, 1);
  assert.equal(objects.size, 1);

  await setPrice(29900);
  const replay = await create(input);
  assert.equal((await replay.json()).amount, 24900);
  assert.equal(providerOrders, 1);
  assert.equal((await create({ ...input, templateId: 'wedding-2' })).status, 409);

  assert.equal((await paidDownload({ env, request: paymentPost('paid-download', { attemptToken }) })).status, 403);
  assert.equal((await verifyPayment({ env, request: paymentPost('verify-payment', {
    attemptToken, razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'invalid',
  }) })).status, 400);
  assert.equal((await paymentWebhook({ env, request: paymentPost('payment-webhook', { event: 'payment.captured' }) })).status, 400);
  const body = JSON.stringify({ event: 'payment.failed' });
  const signed = () => new Request('https://admin-management.epic-invites-platform.pages.dev/api/payment-webhook', {
    method: 'POST', body, headers: {
      'X-Razorpay-Signature': createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex'),
      'x-razorpay-event-id': 'failed_fixture',
    },
  });
  assert.equal((await paymentWebhook({ env, request: signed() })).status, 200);
  assert.equal((await paymentWebhook({ env, request: signed() })).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM epic_checkout_webhooks').first()).count, 1);
  assert.equal((await paidDownload({ env, request: paymentPost('paid-download', { attemptToken }) })).status, 403);
});


function paymentEnvironment() {
  const objects = new Map();
  return {
    EPIC_CHECKOUT_MODE: 'test',
    RAZORPAY_KEY_ID: 'rzp_test_fixture',
    RAZORPAY_KEY_SECRET: 'fixture',
    RAZORPAY_WEBHOOK_SECRET: 'webhook-fixture',
    CATALOG_DB: localDatabase(),
    CATALOG_MEDIA: {
      put: async (key, source) => objects.set(key, source),
      get: async key => objects.has(key) ? { text: async () => objects.get(key) } : null,
    },
  };
}

function webhookRequest(env, event, eventId, modifyBody = body => body) {
  const body = JSON.stringify(event);
  return new Request(previewOrigin + '/api/payment-webhook', {
    method: 'POST', body: modifyBody(body), headers: {
      'X-Razorpay-Signature': createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex'),
      'X-Razorpay-Event-Id': eventId,
    },
  });
}

const orderFixture = { id: 'order_fixture', amount: 19900, currency: 'INR' };
const paymentFixture = { id: 'pay_fixture', order_id: orderFixture.id, amount: orderFixture.amount, currency: 'INR' };

async function reservePayment(env, attemptToken = randomBytes(32).toString('hex')) {
  const input = { templateId: 'wedding-1', attemptToken, confirmedAmount: orderFixture.amount, draft: sampleDraft };
  const response = await createOrder({ env, request: paymentPost('create-order', input) });
  return { input, response };
}

test('test credentials cannot enable checkout on production or another Pages URL', async () => {
  const env = paymentEnvironment();
  for (const host of ['https://epicinvites.co.in', 'https://admin.epicinvites.co.in', 'https://epic-invites-platform.pages.dev']) {
    const catalog = await storefront({ env, request: new Request(host + '/api/catalog') });
    assert.equal((await catalog.json()).testCheckout, false);
    for (const route of [createOrder, checkoutStatus, verifyPayment, paidDownload, paymentWebhook]) {
      assert.equal((await route({ env, request: shopPost('payments', {}, host, host) })).status, 503);
    }
  }
  const preview = await storefront({ env, request: new Request(previewOrigin + '/api/catalog') });
  assert.equal((await preview.json()).testCheckout, true);
});

test('live checkout isolates records, requires an order opt-in and preserves payment processing when paused', async context => {
  const origin = 'https://epicinvites.co.in';
  const env = paymentEnvironment();
  const live = paymentEnvironment();
  Object.assign(env, {
    EPIC_CHECKOUT_MODE: 'live',
    RAZORPAY_LIVE_KEY_ID: 'rzp_live_fixture',
    RAZORPAY_LIVE_KEY_SECRET: 'live-fixture',
    RAZORPAY_LIVE_WEBHOOK_SECRET: 'live-webhook-fixture',
    LIVE_CHECKOUT_DB: live.CATALOG_DB,
    LIVE_CHECKOUT_MEDIA: live.CATALOG_MEDIA,
  });
  env.EPIC_VERIFIED_SUPPORT_EMAIL = 'support@epicinvites.co.in';
  env.CATALOG_DB.prepare(
    "INSERT INTO epic_business_policy_versions(revision,settings,pages,published,actor) SELECT 2,settings,pages,1,'fixture' FROM epic_business_policy_versions WHERE revision=1"
  ).run();
  const call = (handler, path, body, host = origin) =>
    handler({ env, request: shopPost(path, body, host, host) });
  const attemptToken = randomBytes(32).toString('hex');
  const orderInput = { templateId: 'wedding-1', attemptToken, confirmedAmount: 19900, draft: sampleDraft, policyAcceptance: 'business-policy-2' };
  let providerCalls = 0;
  let refundedAmount = 0;
  let paymentStatus = 'captured';
  let refundAmount = 0;
  let refundStatus = 'processed';
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    providerCalls++;
    assert.equal(options.headers.Authorization,
      'Basic ' + Buffer.from('rzp_live_fixture:live-fixture').toString('base64'));
    if (url.endsWith('/orders')) return Response.json(orderFixture);
    if (url.includes('/settlements/recon/combined?')) {
      assert.equal(options.method, undefined);
      assert.equal(new URL(url).searchParams.get('day'), '12');
      return Response.json({ items: [
        { type: 'payment', entity_id: 'pay_fixture', amount: 19900, currency: 'INR',
          credit: 19400, debit: 0, fee: 500, tax: 76, settled: true, settlement_id: 'setl_fixture' },
        { type: 'refund', entity_id: 'rfnd_partial', payment_id: 'pay_fixture', amount: 5000, currency: 'INR',
          credit: 0, debit: 5000, fee: 0, tax: 0, on_hold: true, settlement_id: 'setl_fixture' },
        { type: 'payment', entity_id: 'pay_other', amount: 1, currency: 'INR' },
      ] });
    }
    if (url.includes('/refunds?')) {
      assert.equal(options.method,undefined);
      return Response.json({items:[{id:'rfnd_failed',payment_id:paymentFixture.id,currency:'INR',amount:5000,status:'failed',created_at:1,email:'private@example.test'}]});
    }
    if (url.includes('/refunds/')) {
      assert.equal(options.method, undefined);
      return Response.json({ id: url.split('/').at(-1), payment_id: paymentFixture.id,
        amount: refundAmount, currency: 'INR', status: refundStatus });
    }
    assert.ok(url.endsWith('/payments/' + paymentFixture.id));
    return Response.json({ ...paymentFixture, status: paymentStatus, amount_refunded: refundedAmount, fee: 500, tax: 76 });
  });
  assert.equal((await call(createOrder, 'create-order', orderInput)).status, 503);
  env.EPIC_LIVE_NEW_ORDERS = 'enabled';
  assert.equal((await call(createOrder, 'create-order', orderInput, previewOrigin)).status, 503);
  assert.equal(providerCalls, 0);
  assert.equal((await call(createOrder,'create-order',{...orderInput,policyAcceptance:undefined})).status,400);
  assert.equal(providerCalls, 0);
  assert.equal((await call(createOrder, 'create-order', orderInput)).status, 200);
  assert.equal((await call(createOrder, 'create-order', orderInput)).status, 200);
  assert.equal(providerCalls, 1);
  env.EPIC_CHECKOUT_PAUSE_NEW_ORDERS = 'true';
  assert.equal((await call(createOrder, 'create-order', orderInput)).status, 503);

  const event = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: paymentFixture } } });
  const webhook = secret => paymentWebhook({ env, request: new Request(origin + '/api/payment-webhook', {
    method: 'POST', body: event, headers: {
      'X-Razorpay-Event-Id': 'event_live_fixture',
      'X-Razorpay-Signature': createHmac('sha256', secret).update(event).digest('hex'),
    },
  }) });
  assert.equal((await webhook(env.RAZORPAY_WEBHOOK_SECRET)).status, 400);
  assert.equal((await webhook(env.RAZORPAY_LIVE_WEBHOOK_SECRET)).status, 200);
  assert.equal((await webhook(env.RAZORPAY_LIVE_WEBHOOK_SECRET)).status, 200);
  assert.equal((await call(paidDownload, 'paid-download', { attemptToken: 'f'.repeat(64) })).status, 403);
  assert.equal((await call(shareLink, 'invitation-link', { attemptToken: 'f'.repeat(64) })).status, 403);
  const issued = await call(shareLink, 'invitation-link', { attemptToken });
  assert.equal(issued.status, 200);
  const { url: sharedUrl, receipt } = await issued.json();
  assert.equal(receipt.paymentId,paymentFixture.id);
  assert.equal(receipt.amount,19900);
  assert.equal(receipt.test,false);
  assert.ok(!sharedUrl.includes(attemptToken));
  const view = tokenUrl => viewLink({ env, request: new Request(tokenUrl) });
  const invite = await view(sharedUrl);
  assert.equal(invite.status, 200);
  assert.equal(invite.headers.get('referrer-policy'), 'no-referrer');
  const sharedHtml = await invite.text();
  assert.match(sharedHtml, /కృష్ణ/);
  assert.match(sharedHtml, /og:image[^>]+invitation-share[.]jpg/);
  assert.doesNotMatch(sharedHtml, /EPIC INVITES/);
  assert.equal((await view(sharedUrl + '0')).status, 404);

  const file = await call(paidDownload, 'paid-download', { attemptToken });
  assert.equal(file.status, 410);
  assert.equal(file.headers.get('Content-Disposition'), null);
  const adminOrders = query => paymentOrders({env,request:new Request('https://admin.epicinvites.co.in/api/admin/payment-orders?mode=live'+query)});
  const list = await (await adminOrders('')).json();
  assert.deepEqual(list.rows.map(row=>[row.provider_order_id,row.provider_payment_id,row.state]),[[orderFixture.id,paymentFixture.id,'captured']]);
  const refunds = await (await adminOrders('&payment='+paymentFixture.id)).json();
  assert.equal(refunds.rows[0].status,'failed');
  assert.equal(refunds.rows[0].email,undefined);
  assert.equal((await env.CATALOG_DB.prepare('SELECT COUNT(*) AS count FROM epic_checkout_attempts').first()).count, 0);
  assert.equal((await env.LIVE_CHECKOUT_DB.prepare('SELECT COUNT(*) AS count FROM epic_checkout_attempts').first()).count, 1);
  function refundWebhook(id, amount, event = 'refund.processed') {
    const payload = JSON.stringify({ event, payload: { refund: { entity: { id, payment_id: paymentFixture.id, amount } } } });
    return paymentWebhook({ env, request: new Request(origin + '/api/payment-webhook', {
      method: 'POST', body: payload, headers: {
        'X-Razorpay-Event-Id': 'event_' + id + event.replace('.','_'),
        'X-Razorpay-Signature': createHmac('sha256', env.RAZORPAY_LIVE_WEBHOOK_SECRET).update(payload).digest('hex'),
      },
    }) });
  }
  refundAmount = 5000;
  refundStatus = 'pending';
  assert.equal((await refundWebhook('rfnd_failed',refundAmount,'refund.created')).status,200);
  refundStatus = 'failed';
  assert.equal((await refundWebhook('rfnd_failed',refundAmount,'refund.failed')).status,200);
  assert.equal((await refundWebhook('rfnd_failed',refundAmount,'refund.failed')).status,200);
  assert.equal((await view(sharedUrl)).status,200);
  assert.equal((await env.LIVE_CHECKOUT_DB.prepare('SELECT COUNT(*) AS n FROM epic_live_refunds').first()).n,0);
  refundStatus = 'processed';
  refundedAmount = refundAmount = 5000;
  assert.equal((await refundWebhook('rfnd_partial', refundAmount)).status, 200);
  assert.equal((await refundWebhook('rfnd_partial', refundAmount)).status, 200);
  assert.equal((await view(sharedUrl)).status, 200);
  const reportRequest = day => settlements({ env, request: new Request('https://admin.epicinvites.co.in/api/admin/settlements?day=' + day) });
  assert.equal((await reportRequest('2026-02-30')).status, 400);
  const settlement = await (await reportRequest('2026-12-12')).json();
  assert.deepEqual(settlement.rows.map(row => [row.status, row.match, row.credit, row.debit]),
    [['Settled', true, 19400, 0], ['On hold', true, 0, 5000]]);
  const dashboard = await (await onRequestGet({ env, data: { admin: 'fixture' } })).json();
  assert.ok(dashboard.liveCheckoutRevenue.every(row => row.gross === 19900 && row.refunded === 5000 && row.net === 14900));
  assert.ok(dashboard.testCheckout.reports.every(row => row.amount === 0));
  refundedAmount = 19900;
  refundAmount = 14900;
  paymentStatus = 'refunded';
  assert.equal((await refundWebhook('rfnd_final', refundAmount)).status, 200);
  assert.equal((await view(sharedUrl)).status, 403);
  assert.equal((await call(paidDownload, 'paid-download', { attemptToken })).status, 403);
  const final = await (await onRequestGet({ env, data: { admin: 'fixture' } })).json();
  assert.ok(final.liveCheckoutRevenue.every(row => row.net === 0 && row.refunded === 19900));

});

test('Razorpay authentication errors distinguish upstream status without exposing the response body', async context => {
  let upstreamStatus = 401;
  context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { description: 'private upstream details' } }, { status: upstreamStatus })
  );
  for (const [status, message] of [
    [401, 'Razorpay rejected API authentication (HTTP 401).'],
    [403, 'Razorpay denied access to the API request (HTTP 403).'],
  ]) {
    upstreamStatus = status;
    const { response } = await reservePayment(paymentEnvironment());
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: message });
  }
});

test('only a signed matching capture permits fulfillment and a refund revokes it', async context => {
  const env = paymentEnvironment();
  let payment = { ...paymentFixture, status: 'failed' };
  context.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/orders')) return Response.json(orderFixture);
    assert.ok(url.endsWith('/payments/' + paymentFixture.id));
    return Response.json(payment);
  });
  const { response, input: { attemptToken } } = await reservePayment(env);
  assert.equal(response.status, 200);
  env.EPIC_CHECKOUT_PAUSE_NEW_ORDERS = 'true';
  const catalog = await storefront({ env, request: new Request(previewOrigin + '/api/catalog') });
  const pausedCatalog = await catalog.json();
  assert.equal(pausedCatalog.testCheckout, false);
  assert.equal(pausedCatalog.testCheckoutRecovery, true);
  assert.equal((await reservePayment(env)).response.status, 503);
  const verify = () => verifyPayment({ env, request: paymentPost('verify-payment', {
    attemptToken, razorpay_order_id: orderFixture.id, razorpay_payment_id: paymentFixture.id,
    razorpay_signature: createHmac('sha256', env.RAZORPAY_KEY_SECRET).update(orderFixture.id + '|' + paymentFixture.id).digest('hex'),
  }) });
  const download = (token = attemptToken) => paidDownload({ env, request: paymentPost('paid-download', { attemptToken: token }) });
  assert.equal((await download()).status, 403); // Cancelled or abandoned.
  assert.equal((await verify()).status, 202);
  for (const status of ['authorized', 'captured']) {
    payment = { ...paymentFixture, status, amount: status === 'captured' ? 100 : orderFixture.amount };
    assert.equal((await verify()).status, status === 'captured' ? 409 : 202);
    assert.equal((await download()).status, 403);
  }
  payment = { ...paymentFixture, status: 'captured', currency: 'USD' };
  assert.equal((await verify()).status, 409);
  payment = { ...paymentFixture, status: 'captured', order_id: 'order_other' };
  assert.equal((await verify()).status, 409);
  payment = { ...paymentFixture, status: 'captured', amount_refunded: 0 };
  assert.deepEqual(await (await verify()).json(), { state: 'captured', verified: true });
  assert.equal((await download('f'.repeat(64))).status, 403);
  const file = await download();
  assert.equal(file.status,410);
  assert.equal(file.headers.get('Content-Disposition'),null);
  const accepted = await shareLink({ env, request: paymentPost('invitation-link',{attemptToken}) });
  const {url,receipt} = await accepted.json();
  assert.equal(receipt.test,true);
  const hosted = await viewLink({env,request:new Request(url)});
  assert.equal(hosted.status,200);
  assert.match(await hosted.text(),/కృష్ణ/);
  await env.CATALOG_DB.prepare('UPDATE epic_checkout_attempts SET captured_at=unixepoch()-86401').run();
  assert.equal((await download()).status, 410);
  await env.CATALOG_DB.prepare('UPDATE epic_checkout_attempts SET captured_at=unixepoch()').run();
  payment = { ...payment, amount_refunded: 100 };
  assert.equal((await download()).status, 403);
  assert.equal((await env.CATALOG_DB.prepare('SELECT state FROM epic_checkout_attempts').first()).state, 'refunded');
  const dashboard = await onRequestGet({ env, data: { admin: 'fixture' } });
  const { testCheckout } = await dashboard.json();
  assert.equal(testCheckout.orders[0].status, 'refunded');
  assert.ok(testCheckout.reports.every(report => report.amount === 0 && report.sales === 0));
  assert.equal(testCheckout.downloads.length,0);
});

test('webhook raw signature, retries and authenticated provider reconciliation protect fulfillment', async context => {
  const env = paymentEnvironment();
  let payment = { ...paymentFixture, status: 'authorized' };
  let reads = 0;
  context.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/orders')) return Response.json(orderFixture);
    reads++;
    if (url.endsWith('/' + orderFixture.id + '/payments')) return Response.json({ items: [payment] });
    assert.ok(url.endsWith('/payments/' + paymentFixture.id));
    return Response.json(payment);
  });
  const { response, input: { attemptToken } } = await reservePayment(env);
  assert.equal(response.status, 200);
  const event = { event: 'payment.captured', payload: { payment: { entity: { id: paymentFixture.id } } } };
  const send = (modifier) => paymentWebhook({ env, request: webhookRequest(env, event, 'event_capture', modifier) });
  assert.equal((await send(body => body + '\n')).status, 400);
  assert.equal(reads, 0);
  assert.equal((await send()).status, 503);
  assert.equal((await env.CATALOG_DB.prepare('SELECT COUNT(*) AS count FROM epic_checkout_webhooks').first()).count, 0);
  payment = { ...payment, status: 'captured' };
  const status = await checkoutStatus({ env, request: paymentPost('checkout-status', { attemptToken, reconcile: true }) });
  assert.equal((await status.json()).state, 'captured');
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal(reads, 3);

  const refund = { event: 'refund.processed', payload: { refund: { entity: { payment_id: paymentFixture.id } } } };
  const sendRefund = () => paymentWebhook({ env, request: webhookRequest(env, refund, 'event_refund') });
  assert.equal((await sendRefund()).status, 503);
  payment = { ...payment, status: 'refunded', amount_refunded: payment.amount };
  assert.equal((await sendRefund()).status, 200);
  assert.equal((await sendRefund()).status, 200);
  assert.equal((await env.CATALOG_DB.prepare('SELECT state FROM epic_checkout_attempts').first()).state, 'refunded');
  const dashboard = await onRequestGet({ env, data: { admin: 'fixture' } });
  const { testCheckout } = await dashboard.json();
  assert.equal(testCheckout.orders[0].status, 'refunded');
  assert.ok(testCheckout.reports.every(report => report.amount === 0 && report.sales === 0));
  assert.equal(testCheckout.downloads.length, 0);
});

test('ambiguous order creation fails closed and a retry cannot create a second order', async context => {
  const env = paymentEnvironment();
  let creates = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    creates++;
    throw new Error('Order response lost');
  });
  const attemptToken = randomBytes(32).toString('hex');
  assert.equal((await reservePayment(env, attemptToken)).response.status, 503);
  const retry = (await reservePayment(env, attemptToken)).response;
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).state, 'review');
  assert.equal(creates, 1);
});


test('opt-in Heritage notification deduplicates accepted exports and isolates delivery failure', async context => {
  const db = localDatabase();
  const env = {
    DOWNLOAD_DB: db, DOWNLOAD_RATE_LIMIT_SECRET: 'fixture-ip',
    TURNSTILE_SITE_KEY: 'fixture_site', TURNSTILE_SECRET_KEY: 'fixture-turnstile',
    WHATSAPP_ACCESS_TOKEN: 'fixture-provider', WHATSAPP_PHONE_NUMBER_ID: '123',
    WHATSAPP_API_VERSION: 'v10.0', WHATSAPP_RECIPIENT_NUMBER: '1234567890', WHATSAPP_FREE_TEMPLATE_NAME: 'free_fixture',
  };
  assert.deepEqual(await turnstileConfig({ env }).json(), { enabled: false });
  env.EPIC_HERITAGE_NOTIFICATIONS = 'enabled';
  assert.deepEqual(await turnstileConfig({ env }).json(), { enabled: true, siteKey: 'fixture_site' });
  let verifications = 0;
  let sends = 0;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('/siteverify')) {
      verifications++;
      return Response.json({ success: true, action: 'invite_export', hostname: 'shop.example.test' });
    }
    sends++;
    assert.equal(JSON.parse(options.body).template.name, 'free_fixture');
    return new Response(null, { status: 502 });
  });
  const pending = [];
  const submit = () => {
    const request = shopPost('download-event', {
      invitationId: 'heritage-scroll-12134', eventId: '11111111-1111-4111-8111-111111111111', turnstileToken: 'fixture',
    });
    request.headers.set('CF-Connecting-IP', '192.0.2.1');
    return downloadEvent({ request, env, waitUntil: promise => pending.push(promise) });
  };
  assert.equal((await submit()).status, 202);
  assert.deepEqual(await (await submit()).json(), { accepted: true, duplicate: true });
  await Promise.all(pending);
  assert.equal(verifications, 1);
  assert.equal(sends, 1);
  assert.equal((await db.prepare('SELECT status FROM epic_heritage_notifications').first()).status, 'notification_failed');
});

test('business settings require verification to publish and retain accepted snapshots', async () => {
  const db = localDatabase();
  const env = { CATALOG_DB:db };
  const data = { admin:'policy-editor@example.test' };
  const url = 'https://admin-management.epic-invites-platform.pages.dev';
  const read = async () => (await onRequestGet({env,data})).json();
  const post = input => onRequestPost({
    env,data,request:new Request(url + '/api/admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}),
  });
  const { businessPolicy } = await read();
  const input = {
    action:'business-policy',revision:1,confirmedLegalDetails:true,
    settings:{...businessPolicy.settings,legalName:'Fixture <script>',registrationType:'Fixture',grievanceDesignation:'Grievance Officer'},
    publish:true,
  };
  assert.equal((await post(input)).status,400);
  env.EPIC_VERIFIED_SUPPORT_EMAIL = 'support@epicinvites.co.in';
  assert.equal((await post({...input,confirmedLegalDetails:false})).status,400);
  assert.equal((await post({...input,settings:{...input.settings,responseMaximum:49}})).status,400);
  assert.equal((await post(input)).status,200);
  assert.equal((await post(input)).status,409);
  const saved = db.prepare('SELECT pages FROM epic_business_policy_versions WHERE revision=2').first().pages;
  assert.match(JSON.parse(saved).contact,/Fixture &lt;script&gt;/);
  assert.equal((await post({...input,revision:2,publish:false,settings:{...input.settings,address:'New draft'}})).status,200);
  const { onRequestGet:policyPage } = await import('../functions/policies/[page].js');
  const response = await policyPage({env,request:new Request('https://epicinvites.co.in/policies/contact.html'),params:{page:'contact.html'}});
  assert.equal(response.headers.get('Cache-Control'),'no-store, no-transform');
  assert.equal(await response.text(),JSON.parse(saved).contact);
  const preview = await policyPage({env,request:new Request(url + '/policies/contact.html'),params:{page:'contact.html'}});
  assert.match(await preview.text(),/New draft/);
  assert.equal(preview.headers.get('X-Robots-Tag'),'noindex');
  assert.equal((await read()).audit.filter(item=>item.target==='business-support').length,2);
});

test('grievances require private tracking, preserve the recorded copy and stay gated in Production',async()=>{
  const publicApi = await import('../functions/api/grievances.js');
  const adminApi = await import('../functions/api/admin/grievances.js');
  const { resolutionDeadline } = await import('../functions/lib/grievances.js');
  const preview = 'https://admin-management.epic-invites-platform.pages.dev';
  const db = localDatabase();
  const env = { CATALOG_DB:db, EPIC_VERIFIED_SUPPORT_EMAIL:'support@epicinvites.co.in' };
  const data = {admin:'officer@example.test'};
  const request = (host,path,body,origin=host) => new Request(host+path,{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body),
  });
  const call = (input,host=preview) => publicApi.onRequestPost({env,request:request(host,'/api/grievances',input)});
  const admin = input => adminApi.onRequestPost({env,data,request:request(preview,'/api/admin/grievances',input)});
  assert.equal((await call({action:'file',complaint:'fixture'},'https://epicinvites.co.in')).status,503);
  assert.equal((await publicApi.onRequestPost({env,request:request(preview,'/api/grievances',{action:'file'},'https://other.example')})).status,403);
  const filed = await call({action:'file',complaint:'Fixture <script> complaint'});
  assert.equal(filed.status,201);
  const row = await filed.json();
  assert.notEqual(db.prepare('SELECT tracking_hash FROM epic_grievances').first().tracking_hash,row.trackingCode);
  const track = {action:'track',reference:row.id,trackingCode:row.trackingCode};
  assert.equal((await call({...track,trackingCode:'a'.repeat(48)})).status,404);
  assert.equal((await call(track)).headers.get('Cache-Control'),'no-store');
  assert.equal((await admin({action:'resolve',id:row.id,revision:1,text:'Premature'})).status,409);
  assert.equal((await admin({action:'record',id:row.id,revision:1,text:'Recorded copy'})).status,200);
  assert.equal((await admin({action:'record',id:row.id,revision:2,text:'Overwrite'})).status,409);
  assert.equal((await admin({action:'resolve',id:row.id,revision:2,text:'Resolution sent'})).status,200);
  const status = await (await call(track)).json();
  assert.equal(status.recorded_copy,'Recorded copy');
  assert.equal(status.resolution,'Resolution sent');
  assert.equal(status.trackingCode,undefined);
  for(let n=0;n<4;n++) assert.equal((await call({action:'file',complaint:'Rate test'})).status,201);
  assert.equal((await call({action:'file',complaint:'Rate test'})).status,429);
  assert.equal((await admin({action:'intake',text:'Support fixture',receivedAt:'2026-02-31T09:00'})).status,400);
  const manual = await admin({action:'intake',text:'Support fixture',receivedAt:'2025-01-31T09:00'});
  assert.equal(manual.status,201);
  assert.equal((await manual.json()).due_at, Date.parse('2025-02-28T09:00:00+05:30') / 1000);
  assert.equal(resolutionDeadline(Date.parse('2025-01-31T18:50:00Z')/1000),Date.parse('2025-02-28T18:50:00Z')/1000);
  assert.equal(db.prepare("SELECT count(*) AS n FROM epic_admin_audit WHERE action LIKE 'grievance-%'").first().n,3);
});
