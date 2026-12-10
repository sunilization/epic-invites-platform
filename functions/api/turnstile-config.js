import { json } from '../lib/catalog.js';
import { notificationsEnabled } from '../lib/heritage-notifications.js';

export function onRequestGet({ env }) {
  return json(notificationsEnabled(env) ? { enabled: true, siteKey: env.TURNSTILE_SITE_KEY } : { enabled: false });
}
