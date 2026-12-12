import { InputError, json } from '../../lib/catalog.js';
import { settlementPage } from '../../lib/live-revenue.js';

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  try {
    return json(await settlementPage(env, params.get('day') || '', Number(params.get('offset') ?? 0)));
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    return json({ error: 'Settlement reconciliation is unavailable.' }, 503);
  }
}
