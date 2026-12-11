import { json } from '../lib/catalog.js';

export function onRequest({ request, next }) {
  if (new URL(request.url).origin !== 'https://admin-management.epic-invites-platform.pages.dev') {
    return next();
  }

  const response = json({ error: 'Not found.' }, 404);
  return request.method === 'HEAD' ? new Response(null, response) : response;
}
