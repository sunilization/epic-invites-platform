import { json, listCatalog } from '../../lib/catalog.js';

export async function onRequestGet({ env }) {
  if (!env.CATALOG_DB) return json({ error: 'Catalog is not configured.' }, 503);
  try {
    return json(await listCatalog(env.CATALOG_DB));
  } catch (error) {
    console.error('Catalog read failed', error.name);
    return json({ error: 'Catalog is unavailable.' }, 503);
  }
}
