const clientScript = `const routes = [
  '/api/admin/razorpay-diagnostic',
  '/api/admin/unknown-preview-route',
  '/api/unknown-preview-route',
  '/api',
  '/api/admin',
  '/api/catalog',
  '/',
  '/unknown-preview-storefront-route',
];

Promise.all(routes.map(async path => {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
  return { path, status: response.status, type: response.headers.get('Content-Type') };
})).then(results => {
  document.getElementById('result').textContent = JSON.stringify(results);
}).catch(() => {
  document.getElementById('result').textContent = 'Status check failed';
});
`;

export function onRequestGet({ request, next }) {
  if (new URL(request.url).origin !== 'https://admin-management.epic-invites-platform.pages.dev') return next();
  if (new URL(request.url).searchParams.has('script')) {
    return new Response(clientScript, { headers: { 'Content-Type': 'text/javascript; charset=UTF-8' } });
  }
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Preview route check</title><pre id="result">Checking</pre><script src="/api/admin/preview-route-check?script=1" defer></script>',
    { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
  );
}
