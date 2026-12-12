import { InputError, frameDocument, invitationPolicy, json, readLimited } from './catalog.js';
import { checkoutBody, classicDraft, publishedTemplate } from './checkout-input.js';
import { loadBusinessPolicy, policyVersion, verifiedPublicEmail } from './business-policy.js';
import { exportHTML } from './classic-export.js';

const encoder = new TextEncoder();
const providerHost = 'https://api.razorpay.com/v1';
const attemptPattern = /^[a-f0-9]{64}$/;
const orderPattern = /^order_[A-Za-z0-9]{1,64}$/;
const paymentPattern = /^pay_[A-Za-z0-9]{1,64}$/;
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const previewOrigin = 'https://admin-management.epic-invites-platform.pages.dev';
const productionOrigin = 'https://epicinvites.co.in';

export function testCheckoutEnabled(env) {
  return env.EPIC_CHECKOUT_MODE === 'test' && /^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID || '') &&
    Boolean(env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET && env.CATALOG_DB && env.CATALOG_MEDIA);
}

function checkoutMode(request, env) {
  const origin = new URL(request.url).origin;
  if (origin === previewOrigin && testCheckoutEnabled(env)) return 'test';
  if (origin === productionOrigin && liveCheckoutConfigured(env)) return 'live';
  return null;
}

export function liveCheckoutConfigured(env) {
  return Boolean(env.EPIC_CHECKOUT_MODE === 'live' &&
    /^rzp_live_[a-zA-Z0-9]+$/.test(env.RAZORPAY_LIVE_KEY_ID || '') &&
    env.RAZORPAY_LIVE_KEY_SECRET && env.RAZORPAY_LIVE_WEBHOOK_SECRET &&
    env.CATALOG_DB && env.CATALOG_MEDIA && env.LIVE_CHECKOUT_DB && env.LIVE_CHECKOUT_MEDIA &&
    env.LIVE_CHECKOUT_DB !== env.CATALOG_DB && env.LIVE_CHECKOUT_MEDIA !== env.CATALOG_MEDIA);
}

export function checkoutProcessingAvailable(request, env) {
  return checkoutMode(request, env) === 'test';
}

export function checkoutAvailable(request, env) {
  return checkoutProcessingAvailable(request, env) && env.EPIC_CHECKOUT_PAUSE_NEW_ORDERS !== 'true';
}

export function liveCheckoutAvailability(request, env) {
  const processing = checkoutMode(request, env) === 'live';
  const liveCheckout = processing && env.EPIC_LIVE_NEW_ORDERS === 'enabled' &&
    env.EPIC_CHECKOUT_PAUSE_NEW_ORDERS !== 'true';
  return { liveCheckout, liveCheckoutRecovery: processing && !liveCheckout };
}

export async function checkoutResponse(request, env, action) {
  const mode = checkoutMode(request, env);
  if (!mode) return json({ error: 'Paid checkout is currently unavailable.' }, 503);
  const checkout = mode === 'live' ? {
    ...env,
    CHECKOUT_DB: env.LIVE_CHECKOUT_DB,
    CHECKOUT_MEDIA: env.LIVE_CHECKOUT_MEDIA,
    RAZORPAY_KEY_ID: env.RAZORPAY_LIVE_KEY_ID,
    RAZORPAY_KEY_SECRET: env.RAZORPAY_LIVE_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: env.RAZORPAY_LIVE_WEBHOOK_SECRET,
  } : env;
  try {
    return await action(checkout, mode);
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

export async function provider(env, path, options = {}) {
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

export async function createOrder(request, env, mode) {
  if (env.EPIC_CHECKOUT_PAUSE_NEW_ORDERS === 'true' ||
    (mode === 'live' && env.EPIC_LIVE_NEW_ORDERS !== 'enabled')) {
    return json({ error: 'New checkout orders are currently paused.' }, 503);
  }
  const input = await checkoutBody(request, 6_025_000);
  let acceptedVersion;
  if (mode === 'live') {
    const policy = await loadBusinessPolicy(env.CATALOG_DB,true);
    if (!policy || !verifiedPublicEmail(policy.settings,env)) throw new InputError('Purchase policies are unavailable.',503);
    acceptedVersion = policyVersion(policy.revision);
    if (input.policyAcceptance !== acceptedVersion) throw new InputError('Review and accept the current purchase terms before paying.');
  }
  const hash = await attemptHash(input.attemptToken);
  const db = env.CHECKOUT_DB || env.CATALOG_DB;
  const existing = await getAttempt(db, hash);
  if (existing) {
    if (existing.template_id !== input.templateId) throw new InputError('The checkout attempt belongs to another invitation.', 409);
    return orderResponse(env, existing);
  }

  const item = await publishedTemplate(env.CATALOG_DB, input.templateId);
  const amount = item.discount ?? item.price;
  if (item.free || !['classic', 'uploaded'].includes(item.kind) || !Number.isSafeInteger(amount) || amount < 100 || (item.kind === 'uploaded' && !item.html)) {
    throw new InputError('This invitation is unavailable for paid checkout.', 409);
  }
  if (input.confirmedAmount !== amount) return json({ error: 'Confirm the current price before paying.', amount, currency: 'INR' }, 409);

  const classic = item.kind === 'classic' ? exportHTML(classicDraft(input.draft), { theme: item.theme }) : null;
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
    if (mode === 'live') {
      await env.CHECKOUT_MEDIA.put('checkout-consent/' + hash + '.json', JSON.stringify({
        version: acceptedVersion, acceptedAt: new Date().toISOString(),
      }), { httpMetadata: { contentType: 'application/json' } });
    }
    if (classic !== null) await (env.CHECKOUT_MEDIA || env.CATALOG_MEDIA).put(artifact, classic);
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
  const db = env.CHECKOUT_DB || env.CATALOG_DB;
  if (env.CHECKOUT_DB) return reconcileLive(db, order, paymentId, payment);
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

async function reconcileLive(db, order, paymentId, payment) {
  if (!['captured', 'refunded'].includes(payment.status)) return order.state;
  const refunded = payment.amount_refunded ?? 0;
  if (!Number.isSafeInteger(refunded) || refunded < 0 || refunded > order.amount ||
    (payment.status === 'refunded' && refunded !== order.amount)) {
    throw new InputError('Payment refund details are awaiting reconciliation.', 503);
  }
  const nonnegative = amount => Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
  await db.batch([
    db.prepare(
      "UPDATE epic_checkout_attempts SET provider_payment_id=?, captured_at=COALESCE(captured_at,unixepoch()), " +
      "state=CASE WHEN ?=amount THEN 'refunded' ELSE state END " +
      "WHERE attempt_hash=? AND state IN ('captured','refunded') AND provider_payment_id=?"
    ).bind(paymentId, refunded, order.attempt_hash, paymentId),
    db.prepare(
      "UPDATE epic_checkout_attempts SET provider_payment_id=?, captured_at=unixepoch(), " +
      "state=CASE WHEN ?=amount THEN 'refunded' ELSE 'captured' END WHERE attempt_hash=? AND state='pending'"
    ).bind(paymentId, refunded, order.attempt_hash),
    db.prepare(
      "INSERT INTO epic_live_payment_finance(attempt_hash,payment_id,gross,refunded,fee,tax) " +
      "SELECT attempt_hash,provider_payment_id,amount,?,?,? FROM epic_checkout_attempts " +
      "WHERE attempt_hash=? AND provider_payment_id=? AND state IN ('captured','refunded') " +
      "ON CONFLICT(attempt_hash) DO UPDATE SET refunded=MAX(refunded,excluded.refunded), " +
      "fee=COALESCE(excluded.fee,fee),tax=COALESCE(excluded.tax,tax)"
    ).bind(refunded, nonnegative(payment.fee), nonnegative(payment.tax), order.attempt_hash, paymentId),
  ]);
  const saved = await getAttempt(db, order.attempt_hash);
  if (saved.provider_payment_id !== paymentId) throw new InputError('Another payment already fulfilled this attempt.', 409);
  return saved.state;
}

export async function verifyPayment(request, env) {
  const input = await checkoutBody(request);
  const order = await getAttempt(env.CHECKOUT_DB || env.CATALOG_DB, await attemptHash(input.attemptToken));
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
  const db = env.CHECKOUT_DB || env.CATALOG_DB;
  const seen = await db.prepare('SELECT event_id FROM epic_checkout_webhooks WHERE event_id=?').bind(eventId).first();
  if (seen) return json({ received: true });
  let event;
  try { event = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new InputError('Invalid webhook body.'); }
  if (['payment.captured', 'payment.failed', 'refund.created', 'refund.failed', 'refund.processed'].includes(event?.event)) {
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
      } else if (['refund.created','refund.failed'].includes(event.event)) {
        // Re-read provider status so a delayed failure event cannot revoke captured access.
        await verifiedProviderRefund(env,event,paymentId);
      } else {
        const state = await reconcile(env, order, paymentId, payment);
        if (state === 'pending' || (event.event === 'refund.processed' && !env.CHECKOUT_DB && state !== 'refunded')) {
          throw new InputError('Payment status is awaiting reconciliation.', 503);
        }
        if (event.event === 'refund.processed' && env.CHECKOUT_DB) {
          await recordLiveRefund(env, event, paymentId, payment.amount_refunded);
        }
      }
    }
  }
  return recordWebhook(db, eventId);
}

async function verifiedProviderRefund(env, event, paymentId) {
  const id = event.payload?.refund?.entity?.id;
  if (typeof id !== 'string' || !/^rfnd_[a-zA-Z0-9]{1,64}$/.test(id)) throw new InputError('Invalid webhook refund.');
  const refund = await provider(env, '/refunds/' + id);
  if (refund.id !== id || refund.payment_id !== paymentId || refund.currency !== 'INR' ||
    !['pending','processed','failed'].includes(refund.status) || !Number.isSafeInteger(refund.amount) || refund.amount <= 0) {
    throw new InputError('Refund details are awaiting reconciliation.', 503);
  }
  return refund;
}

async function recordLiveRefund(env, event, paymentId, refundedTotal) {
  const refund = await verifiedProviderRefund(env,event,paymentId);
  if (refund.status !== 'processed' || !Number.isSafeInteger(refundedTotal) || refund.amount > refundedTotal) {
    throw new InputError('Refund details are awaiting reconciliation.',503);
  }
  const id = refund.id;
  await env.CHECKOUT_DB.prepare(
    'INSERT OR IGNORE INTO epic_live_refunds(refund_id,payment_id,amount) VALUES (?,?,?)'
  ).bind(id, paymentId, refund.amount).run();
  const saved = await env.CHECKOUT_DB.prepare('SELECT payment_id,amount FROM epic_live_refunds WHERE refund_id=?').bind(id).first();
  if (saved?.payment_id !== paymentId || saved.amount !== refund.amount) throw new InputError('Refund details conflict.', 409);
}

async function recordWebhook(db, eventId) {
  await db.prepare('INSERT OR IGNORE INTO epic_checkout_webhooks(event_id) VALUES (?)').bind(eventId).run();
  return json({ received: true });
}

export async function checkoutStatus(request, env) {
  const input = await checkoutBody(request);
  const order = await getAttempt(env.CHECKOUT_DB || env.CATALOG_DB, await attemptHash(input.attemptToken));
  if (!order) throw new InputError('Checkout attempt not found.', 404);
  let state = order.state;
  if (state === 'pending' && input.reconcile === true) {
    const payments = await provider(env, '/orders/' + order.provider_order_id + '/payments');
    if (!Array.isArray(payments.items)) throw new InputError('Payment provider returned invalid payment details.', 502);
    const captured = payments.items.find(payment => payment?.status === 'captured' || payment?.status === 'refunded');
    if (captured) {
      if (!paymentPattern.test(captured.id || '')) throw new InputError('Invalid provider payment.', 502);
      state = await reconcile(env, order, captured.id, captured);
    } else if (payments.items.some(payment => payment?.status === 'authorized' &&
        payment.order_id === order.provider_order_id && payment.amount === order.amount && payment.currency === order.currency)) {
      state = 'processing';
    }
  }
  return json({ state, order_id: order.provider_order_id });
}

async function verifiedOrder(env, hash) {
  const db = env.CHECKOUT_DB || env.CATALOG_DB;
  const order = await getAttempt(db, hash);
  if (order?.state !== 'captured') throw new InputError('A verified, captured payment is required.', 403);
  if (order.captured_at < Math.floor(Date.now() / 1000) - 86_400) {
    throw new InputError('This invitation access has expired. Contact support with your order reference.', 410);
  }
  const payment = await provider(env, '/payments/' + order.provider_payment_id);
  if (await reconcile(env, order, order.provider_payment_id, payment) !== 'captured') {
    throw new InputError('A verified, captured payment is required.', 403);
  }
  return order;
}

async function invitationArtifact(env, order) {
  const personalized = order.artifact_key.startsWith('checkout/');
  const storage = personalized ? (env.CHECKOUT_MEDIA || env.CATALOG_MEDIA) : env.CATALOG_MEDIA;
  const artifact = await storage.get(order.artifact_key);
  if (!artifact) throw new InputError('Your invitation is temporarily unavailable.', 503);
  const source = artifact.body ?? await artifact.text();
  const interactive = !personalized && artifact.customMetadata?.interactive === '1';
  return { source, interactive, personalized };
}

export async function paidDownload(request, env) {
  const input = await checkoutBody(request);
  await verifiedOrder(env, await attemptHash(input.attemptToken));
  return json({ error: 'Paid invitations are available as hosted viewing links.' }, 410);
}

// Share URLs contain a signed, domain-separated grant, never the buyer's checkout token.
const sharePayload = hash => encoder.encode('epic-invitation-share-v1:' + hash);

export async function createInvitationLink(request, env) {
  const { attemptToken } = await checkoutBody(request);
  const hash = await attemptHash(attemptToken);
  const order = await verifiedOrder(env, hash);
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.RAZORPAY_WEBHOOK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, sharePayload(hash))));
  return json({
    url: new URL('/api/invitation-link?access=' + hash + '.' + signature, request.url).href,
    receipt: {
      orderId:order.provider_order_id, paymentId:order.provider_payment_id, amount:order.amount,
      currency:order.currency, capturedAt:order.captured_at, test:!env.CHECKOUT_DB,
    },
  });
}

export async function viewInvitationLink(request, env) {
  const grant = new URL(request.url).searchParams.get('access');
  const match = grant?.match(/^([a-f0-9]{64})\.([a-f0-9]{64})$/);
  if (!match || !await signatureMatches(env.RAZORPAY_WEBHOOK_SECRET, sharePayload(match[1]), match[2])) {
    throw new InputError('Invitation link not found.', 404);
  }
  const order = await verifiedOrder(env, match[1]);
  const { source, interactive } = await invitationArtifact(env, order);
  return new Response(frameDocument(source, { interactive, sharePreview: true }), { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': invitationPolicy(interactive) + " frame-ancestors 'none';",
  } });
}
