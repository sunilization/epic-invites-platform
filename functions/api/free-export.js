import { InputError, json } from '../lib/catalog.js';
import { checkoutBody, classicDraft, htmlAttachment, publishedTemplate } from '../lib/checkout-input.js';
import { exportHTML } from '../lib/classic-export.js';

export async function onRequestPost({ request, env }) {
  if (!env.CATALOG_DB) return json({ error: 'Catalog unavailable.' }, 503);
  try {
    const body = await checkoutBody(request, 6_025_000);
    const template = await publishedTemplate(env.CATALOG_DB, body.catalogTemplateId);
    if (!template.free || template.kind !== 'classic') return json({ error: 'Free export unavailable.' }, 403);
    return htmlAttachment(exportHTML(classicDraft(body)));
  } catch (error) {
    return error instanceof InputError ? json({ error: error.message }, error.status) : json({ error: 'Export unavailable.' }, 503);
  }
}
