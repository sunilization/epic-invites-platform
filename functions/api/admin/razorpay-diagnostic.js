import { json } from '../../lib/catalog.js';

async function ordersStatus(keyId, keySecret) {
  try {
    const response = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      method: 'GET',
      headers: { Authorization: 'Basic ' + btoa(keyId + ':' + keySecret) },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return null;
  }
}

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

  const reference = /^(rzp_test_[A-Za-z0-9]+):([!-~]+)$/.exec(env.EPIC_RAZORPAY_DIAGNOSTIC_REFERENCE || '');
  const ordersGetStatus = await ordersStatus(keyId, keySecret);
  if (!reference) return json({ bindings, ordersGetStatus, referenceReady: false });

  const [, referenceId, referenceSecret] = reference;
  const keyIdMatches = keyId === referenceId;
  const keySecretMatches = keySecret === referenceSecret;
  const referenceGetStatus = keyIdMatches && keySecretMatches
    ? ordersGetStatus
    : await ordersStatus(referenceId, referenceSecret);
  return json({ bindings, ordersGetStatus, referenceReady: true, keyIdMatches, keySecretMatches, referenceGetStatus });
}
