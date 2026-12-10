import { checkoutBody } from './checkout-input.js';
import { InputError, json } from './catalog.js';

const fileId = 'heritage-scroll-12134';
const encoder = new TextEncoder();

export function notificationsEnabled(env) {
  return env.EPIC_HERITAGE_NOTIFICATIONS === 'enabled' && Boolean(
    env.DOWNLOAD_DB && env.DOWNLOAD_RATE_LIMIT_SECRET && env.TURNSTILE_SECRET_KEY &&
    /^[A-Za-z0-9_-]{10,64}$/.test(env.TURNSTILE_SITE_KEY || '') && env.WHATSAPP_ACCESS_TOKEN &&
    /^\d+$/.test(env.WHATSAPP_PHONE_NUMBER_ID || '') && /^\d{8,16}$/.test(env.WHATSAPP_RECIPIENT_NUMBER || '') &&
    /^v\d+(?:\.\d+)?$/.test(env.WHATSAPP_API_VERSION || '') && /^[a-z0-9_]{1,512}$/.test(env.WHATSAPP_FREE_TEMPLATE_NAME || '')
  );
}

async function digest(key, value) {
  if (!key) return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))), byte => byte.toString(16).padStart(2, '0')).join('');
  const secret = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', secret, encoder.encode(value))), byte => byte.toString(16).padStart(2, '0')).join('');
}

function istTimestamp(date) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true
  }).format(date);
}

async function verifyTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) return { valid: false, unavailable: true };
  if (typeof token !== "string" || token.length < 1 || token.length > 2048) return { valid: false };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token });
    const remoteIp = request.headers.get("CF-Connecting-IP");
    if (remoteIp) form.set("remoteip", remoteIp);
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: controller.signal
    });
    if (!response.ok) return { valid: false, unavailable: true };
    const result = await response.json();
    return { valid: result.success === true && result.action === "invite_export" && result.hostname === new URL(request.url).hostname, unavailable: false };
  } catch { return { valid: false, unavailable: true }; }
  finally { clearTimeout(timeout); }
}

async function notify(env, eventKey, now) {
  const values = ['Heritage Scroll', fileId, istTimestamp(new Date(now)), 'Download Initiated'];
  let sent = false;
  try {
    const response = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.WHATSAPP_ACCESS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: env.WHATSAPP_RECIPIENT_NUMBER, type: 'template',
        template: {
          name: env.WHATSAPP_FREE_TEMPLATE_NAME, language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US' },
          components: [{ type: 'body', parameters: values.map(text => ({ type: 'text', text })) }],
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    sent = response.ok;
  } catch {}
  try {
    await env.DOWNLOAD_DB.prepare('UPDATE epic_heritage_notifications SET status=? WHERE event_key=?')
      .bind(sent ? 'notification_accepted' : 'notification_failed', eventKey).run();
  } catch {
    console.error('Heritage notification status could not be recorded.');
  }
}

export async function recordHeritageDownload(context) {
  const { request, env } = context;
  if (!notificationsEnabled(env)) return json({ enabled: false }, 200);
  try {
    const body = await checkoutBody(request, 4096);
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip || body.invitationId !== fileId || typeof body.eventId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.eventId) ||
        typeof body.turnstileToken !== 'string') return json({ error: 'Invalid download event.' }, 400);
    const db = env.DOWNLOAD_DB;
    const ipHash = await digest(env.DOWNLOAD_RATE_LIMIT_SECRET, ip);
    const eventKey = await digest(null, 'free:' + fileId + ':' + ipHash + ':' + body.eventId);
    const lookup = () => db.prepare('SELECT event_key FROM epic_heritage_notifications WHERE event_key=?').bind(eventKey).first();
    if (await lookup()) return json({ accepted: true, duplicate: true }, 202);
    const challenge = await verifyTurnstile(env, request, body.turnstileToken);
    if (!challenge.valid) return json({ error: 'Notification verification unavailable.' }, challenge.unavailable ? 503 : 403);

    const now = Date.now();
    const cutoff = now - 600_000;
    const claim = await db.prepare(
      `INSERT OR IGNORE INTO epic_heritage_notifications(event_key,ip_hash,created_at,status)
       SELECT ?,?,?,'pending'
       WHERE (SELECT COUNT(*) FROM epic_heritage_notifications WHERE ip_hash=? AND created_at>?) < 8
         AND (SELECT COUNT(*) FROM epic_heritage_notifications WHERE created_at>?) < 10000`,
    ).bind(eventKey, ipHash, now, ipHash, cutoff, cutoff).run();
    if (!claim.meta.changes) {
      return await lookup() ? json({ accepted: true, duplicate: true }, 202) : json({ error: 'Notification limit reached.' }, 429);
    }
    const send = notify(env, eventKey, now);
    if (context.waitUntil) context.waitUntil(send);
    else await send;
    return json({ accepted: true }, 202);
  } catch (error) {
    return error instanceof InputError ? json({ error: error.message }, error.status) : json({ error: 'Notification unavailable.' }, 503);
  }
}
