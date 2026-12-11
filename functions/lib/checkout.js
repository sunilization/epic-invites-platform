import { countPaidDownload } from './checkout-activity.js';
import { InputError, frameDocument, json, readLimited } from './catalog.js';
import { checkoutBody, classicDraft, htmlAttachment, publishedTemplate } from './checkout-input.js';
import { exportHTML } from './classic-export.js';

const encoder = new TextEncoder();
const providerHost = 'https://api.razorpay.com/v1';
const attemptPattern = /^[a-f0-9]{64}$/;
const orderPattern = /^order_[A-Za-z0-9]{1,64}$/;
const paymentPattern = /^pay_[A-Za-z0-9]{1,64}$/;
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');

export function testCheckoutEnabled(env) {
  return env.EPIC_CHECKOUT_MODE === 'test' && /^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID || '') &&
    Boolean(env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET && env.CATALOG_DB && env.CATALOG_MEDIA);
}

export function checkoutAvailable(request, env) {
  return new URL(request.url).origin === 'https://admin-management.epic-invites-platform.pages.dev' &&
    testCheckoutEnabled(env);
}

export async function checkoutResponse(request, env, action) {
  if (!checkoutAvailable(request, env)) return json({ error: 'Paid checkout is currently unavailable.' }, 503);
  try {
    return await action();
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    return json({ error: 'Checkout service is temporarily unavailable.' }, 503);
  }
}

async function attemptHash(token) {
  if (typeof token !== 'string' || !attemptPattern.test(token)) throw new InputError('Invalid checkout attempt.');
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
}

async function signatureMatches(secret, input, signature) {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g), value => Number.parseInt(value, 16));
  return crypto.subtle.verify('HMAC', key, bytes, input);
}

async function provider(env, path, options = {}) {
  const key = env.RAZORPAY_KEY_SECRET;
  if (!/^[!-~]+$/.test(key)) {
    throw new InputError('Payment provider credentials require attention.', 502);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(providerHost + path, {
      ...options,
      redirect: 'manual',
      headers: {
        Authorization: 'Basic ' + btoa(env.RAZORPAY_KEY_ID + ':' + key),
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    if (response.status === 401) {
      throw new InputError('Razorpay rejected API authentication (HTTP 401).', 502);
    }
    if (response.status === 403) {
      throw new InputError('Razorpay denied access to the API request (HTTP 403).', 502);
    }
    if (response.status >= 300 && response.status < 400) {
      throw new InputError('Payment provider returned an unexpected redirect.', 502);
    }
    if (!response.ok) throw new InputError('Payment provider unavailable.', 502);
    return await response.json().catch(() => {
      throw new InputError('Payment provider returned an unreadable response.', 502);
    });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(
      controller.signal.aborted ? 'Payment provider connection timed out.' : 'Payment provider connection failed.', 503
    );
  } finally {
    clearTimeout(timeout);
  }
}

const getAttempt = (db, hash) => db.prepare('SELECT * FROM epic_checkout_attempts WHERE attempt_hash=?').bind(hash).first();
const getOrder = (db, orderId) => db.prepare('SELECT * FROM epic_checkout_attempts WHERE provider_order_id=?').bind(orderId).first();

function orderResponse(env, order) {
  if (order.state === 'captured') return json({ state: 'captured', order_id: order.provider_order_id });
  if (order.state === 'creating') return json({ state: 'creating' }, 202);
  if (order.state !== 'pending') return json({ state: order.state, error: 'Checkout is awaiting review.' }, 409);
  return json({ state: 'pending', key_id: env.RAZORPAY_KEY_ID, order_id: order.provider_order_id, amount: order.amount, currency: order.currency });
}

export async function createOrder(request, env) {
  const input = await checkoutBody(request, 6_025_000);
  const hash = await attemptHash(input.attemptToken);
  const db = env.CATALOG_DB;
  const existing = await getAttempt(db, hash);
  if (existing) {
    if (existing.template_id !== input.templateId) throw new InputError('The checkout attempt belongs to another invitation.', 409);
    return orderResponse(env, existing);
  }

  const item = await publishedTemplate(db, input.templateId);
  const amount = item.discount ?? item.price;
  if (item.free || !['classic', 'uploaded'].includes(item.kind) || !Number.isSafeInteger(amount) || amount < 100 || (item.kind === 'uploaded' && !item.html)) {
    throw new InputError('This invitation is unavailable for paid checkout.', 409);
  }
  if (input.confirmedAmount !== amount) return json({ error: 'Confirm the current price before paying.', amount, currency: 'INR' }, 409);

  const classic = item.kind === 'classic' ? exportHTML(classicDraft(input.draft)) : null;
  const artifact = classic === null ? item.html : 'checkout/' + hash + '.html';
  const reserved = await db.prepare(
    "INSERT OR IGNORE INTO epic_checkout_attempts(attempt_hash,template_id,revision,amount,currency,artifact_key,state) VALUES (?,?,?,?,'INR',?,'creating')"
  ).bind(hash, input.templateId, item.revision, amount, artifact).run();
  if (!reserved.meta.changes) {
    const winner = await getAttempt(db, hash);
    if (winner.template_id !== input.templateId) throw new InputError('The checkout attempt belongs to another invitation.', 409);
    return orderResponse(env, winner);
  }

  try {
    if (classic !== null) await env.CATALOG_MEDIA.put(artifact, classic);
    else if (!await env.CATALOG_MEDIA.head(artifact)) throw new InputError('The invitation file is unavailable.', 409);
    const order = await provider(env, '/orders', {
      method: 'POST',
      body: JSON.stringify({ amount, currency: 'INR', receipt: 'epic_' + hash.slice(0, 32) }),
    });
    if (!orderPattern.test(order.id || '') || order.amount !== amount || order.currency !== 'INR') {
      throw new InputError('Payment provider returned invalid order details.', 502);
    }
    await db.prepare("UPDATE epic_checkout_attempts SET provider_order_id=?,state='pending' WHERE attempt_hash=? AND state='creating'")
      .bind(order.id, hash).run();
    return orderResponse(env, await getAttempt(db, hash));
  } catch (error) {
    // An ambiguous provider failure must not issue a second order for this attempt.
    await db.prepare("UPDATE epic_checkout_attempts SET state='review' WHERE attempt_hash=? AND state='creating'").bind(hash).run();
    throw error;
  }
}

async function reconcile(env, order, paymentId, payment) {
  if (payment.id !== paymentId || payment.order_id !== order.provider_order_id ||
    payment.amount !== order.amount || payment.currency !== order.currency) {
    throw new InputError('Payment does not match the order.', 409);
  }
  const db = env.CATALOG_DB;
  if (payment.status === 'refunded' || payment.amount_refunded > 0) {
    await db.prepare("UPDATE epic_checkout_attempts SET state='refunded' WHERE attempt_hash=? AND state IN ('pending','captured') AND (provider_payment_id IS NULL OR provider_payment_id=?)")
      .bind(order.attempt_hash, paymentId).run();
    return 'refunded';
  }
  if (payment.status !== 'captured') return 'pending';
  await db.prepare(
    "UPDATE epic_checkout_attempts SET provider_payment_id=?,state='captured',captured_at=unixepoch() WHERE attempt_hash=? AND state='pending'"
  ).bind(paymentId, order.attempt_hash).run();
  const saved = await getAttempt(db, order.attempt_hash);
  if (saved.state === 'captured' && saved.provider_payment_id !== paymentId) throw new InputError('Another payment already fulfilled this attempt.', 409);
  return saved.state;
}

export async function verifyPayment(request, env) {
  const input = await checkoutBody(request);
  const order = await getAttempt(env.CATALOG_DB, await attemptHash(input.attemptToken));
  const paymentId = input.razorpay_payment_id;
  if (!order?.provider_order_id || order.provider_order_id !== input.razorpay_order_id ||
    typeof paymentId !== 'string' || !paymentPattern.test(paymentId) ||
    !await signatureMatches(env.RAZORPAY_KEY_SECRET, encoder.encode(order.provider_order_id + '|' + paymentId), input.razorpay_signature)) {
    throw new InputError('Payment verification failed.', 400);
  }
  const payment = await provider(env, '/payments/' + paymentId);
  const state = await reconcile(env, order, paymentId, payment);
  return json({ state, verified: state === 'captured' }, state === 'captured' ? 200 : 202);
}

export async function paymentWebhook(request, env) {
  const bytes = await readLimited(request, 256 * 1024);
  if (!await signatureMatches(env.RAZORPAY_WEBHOOK_SECRET, bytes, request.headers.get('X-Razorpay-Signature'))) {
    throw new InputError('Invalid webhook signature.', 400);
  }
  const eventId = request.headers.get('x-razorpay-event-id') || '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(eventId)) throw new InputError('Invalid webhook event.');
  const db = env.CATALOG_DB;
  const seen = await db.prepare('SELECT event_id FROM epic_checkout_webhooks WHERE event_id=?').bind(eventId).first();
  if (seen) return json({ received: true });
  let event;
  try { event = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new InputError('Invalid webhook body.'); }
  if (['payment.captured', 'payment.failed', 'refund.processed'].includes(event?.event)) {
    const paymentId = event?.payload?.payment?.entity?.id ?? event?.payload?.refund?.entity?.payment_id;
    if (typeof paymentId !== 'string' || !paymentPattern.test(paymentId)) {
      if (event.event === 'payment.failed' && paymentId === undefined) return recordWebhook(db, eventId);
      throw new InputError('Invalid webhook payment.');
    }
    const payment = await provider(env, '/payments/' + paymentId);
    if (!orderPattern.test(payment.order_id || '')) throw new InputError('Invalid provider order.', 502);
    const order = await getOrder(db, payment.order_id);
    if (order) {
      if (event.event === 'payment.failed') {
        if (payment.status === 'failed' && payment.id === paymentId &&
            payment.amount === order.amount && payment.currency === order.currency) {
          await db.prepare('INSERT OR IGNORE INTO epic_test_payment_failures(payment_id,template_id,amount,created_at) VALUES (?,?,?,?)')
            .bind(paymentId, order.template_id, payment.amount,
              Number.isSafeInteger(payment.created_at) ? payment.created_at : Math.floor(Date.now() / 1000)).run();
        }
      } else {
        const state = await reconcile(env, order, paymentId, payment);
        if (state === 'pending' || (event.event === 'refund.processed' && state !== 'refunded')) {
          throw new InputError('Payment status is awaiting reconciliation.', 503);
        }
      }
    }
  }
  return recordWebhook(db, eventId);
}

async function recordWebhook(db, eventId) {
  await db.prepare('INSERT OR IGNORE INTO epic_checkout_webhooks(event_id) VALUES (?)').bind(eventId).run();
  return json({ received: true });
}

export async function checkoutStatus(request, env) {
  const input = await checkoutBody(request);
  const order = await getAttempt(env.CATALOG_DB, await attemptHash(input.attemptToken));
  if (!order) throw new InputError('Checkout attempt not found.', 404);
  let state = order.state;
  if (state === 'pending' && input.reconcile === true) {
    const payments = await provider(env, '/orders/' + order.provider_order_id + '/payments');
    if (!Array.isArray(payments.items)) throw new InputError('Payment provider returned invalid payment details.', 502);
    const captured = payments.items.find(payment => payment?.status === 'captured' || payment?.status === 'refunded');
    if (captured) {
      if (!paymentPattern.test(captured.id || '')) throw new InputError('Invalid provider payment.', 502);
      state = await reconcile(env, order, captured.id, captured);
    }
  }
  return json({ state, order_id: order.provider_order_id });
}

export async function paidDownload(request, env) {
  const input = await checkoutBody(request);
  const order = await getAttempt(env.CATALOG_DB, await attemptHash(input.attemptToken));
  if (order?.state !== 'captured') throw new InputError('A verified, captured payment is required.', 403);
  if (order.captured_at < Math.floor(Date.now() / 1000) - 86_400) {
    throw new InputError('This download access has expired. Contact support with your order reference.', 410);
  }
  const payment = await provider(env, '/payments/' + order.provider_payment_id);
  if (await reconcile(env, order, order.provider_payment_id, payment) !== 'captured') {
    throw new InputError('A verified, captured payment is required.', 403);
  }
  const artifact = await env.CATALOG_MEDIA.get(order.artifact_key);
  if (!artifact) throw new InputError('Your download is temporarily unavailable.', 503);
  const source = await artifact.text();
  const attachment = htmlAttachment(order.artifact_key.startsWith('checkout/') ? source : frameDocument(source));
  await countPaidDownload(env.CATALOG_DB, order.attempt_hash, order.template_id).catch(() => {});
  return attachment;
}
