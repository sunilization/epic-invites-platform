const routes = [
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
