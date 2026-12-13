import { hostedOwnership } from '../../lib/hosted-guest.js';
import { isPolicyPreview, loadBusinessPolicy, policyVersion, verifiedPublicEmail } from '../../lib/business-policy.js';
import { json, listCatalog } from '../../lib/catalog.js';

import { checkoutAvailable, checkoutProcessingAvailable, liveCheckoutAvailability } from '../../lib/checkout.js';

export async function onRequestGet({ request, env }) {
  if (!env.CATALOG_DB) return json({ error: 'Catalog is not configured.' }, 503);
  try {
    const testCheckout = checkoutAvailable(request, env);
    const testCheckoutRecovery = !testCheckout && checkoutProcessingAvailable(request, env);
    const published = await loadBusinessPolicy(env.CATALOG_DB,true);
    const supportEmail = published && verifiedPublicEmail(published.settings,env);
    const businessPolicy = supportEmail ? {
      version:policyVersion(published.revision), businessName:published.settings.businessName,
      supportEmail, whatsapp:published.settings.whatsapp.replace(/[+ ]/g,''),
    } : null;
    const live = liveCheckoutAvailability(request,env);
    return json({ ...await listCatalog(env.CATALOG_DB), testCheckout, testCheckoutRecovery, businessPolicy,
      freeHostedPublishing:hostedOwnership(request) && Boolean(env.CATALOG_MEDIA),
      policyPreview:isPolicyPreview(request),
      clarityPolicyReady:Boolean(businessPolicy && published.pages.privacy?.includes('id="optional-analytics"')),
      liveCheckout:live.liveCheckout && Boolean(businessPolicy),
      liveCheckoutRecovery:live.liveCheckoutRecovery || (live.liveCheckout && !businessPolicy),
    });
  } catch (error) {
    console.error('Catalog read failed', error.name);
    return json({ error: 'Catalog is unavailable.' }, 503);
  }
}
