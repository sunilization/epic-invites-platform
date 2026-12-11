import { json } from '../../lib/catalog.js';

export async function onRequestGet({ request, env }) {
  if (new URL(request.url).origin !== 'https://admin-management.epic-invites-platform.pages.dev') {
    return json({ error: 'Not found.' }, 404);
  }

  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  const bindings = {
    modeIsTest: env.EPIC_CHECKOUT_MODE === 'test',
    keyIdIsTest: /^rzp_test_[A-Za-z0-9]+$/.test(keyId || ''),
    secretPresent: typeof keySecret === 'string' && keySecret.length > 0,
    secretContainsWhitespace: typeof keySecret === 'string' && /\s/.test(keySecret),
    secretIsPrintableAscii: /^[!-~]+$/.test(keySecret || ''),
    webhookSecretPresent: Boolean(env.RAZORPAY_WEBHOOK_SECRET),
  };
  if (!bindings.modeIsTest || !bindings.keyIdIsTest || !bindings.secretIsPrintableAscii) {
    return json({ bindings, ordersGetStatus: null });
  }

  try {
    const auth = btoa(keyId + ':' + keySecret);
    const response = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      method: 'GET',
      headers: { Authorization: 'Basic ' + auth },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    return json({ bindings, ordersGetStatus: response.status });
  } catch {
    return json({ bindings, ordersGetStatus: null });
  }
}
