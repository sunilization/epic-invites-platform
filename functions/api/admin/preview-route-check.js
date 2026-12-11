export function onRequestGet({ request, next }) {
  if (new URL(request.url).origin !== 'https://admin-management.epic-invites-platform.pages.dev') return next();
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Preview route check</title><pre id="result">Checking</pre><script src="/admin-assets/preview-route-check.js" defer></script>',
    { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
  );
}
