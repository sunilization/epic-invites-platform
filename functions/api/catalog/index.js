import { json, listCatalog } from '../../lib/catalog.js';

import { checkoutAvailable, checkoutProcessingAvailable, liveCheckoutAvailability } from '../../lib/checkout.js';

export async function onRequestGet({ request, env }) {
  if (!env.CATALOG_DB) return json({ error: 'Catalog is not configured.' }, 503);
  try {
    const testCheckout = checkoutAvailable(request, env);
    const testCheckoutRecovery = !testCheckout && checkoutProcessingAvailable(request, env);
    return json({ ...await listCatalog(env.CATALOG_DB), testCheckout, testCheckoutRecovery, ...liveCheckoutAvailability(request, env) });
  } catch (error) {
    console.error('Catalog read failed', error.name);
    return json({ error: 'Catalog is unavailable.' }, 503);
  }
}
