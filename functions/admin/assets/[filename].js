import { adminScriptName } from '../../lib/admin-script.generated.js';

export function onRequestGet({ request, env, params }) {
  if (params.filename === adminScriptName) {
    return env.ASSETS.fetch(new URL('/admin-assets/versioned/' + adminScriptName, request.url));
  }
  if (params.filename === 'admin.css') {
    return env.ASSETS.fetch(new URL('/admin-assets/admin.css', request.url));
  }
  return new Response('Not found.', { status: 404 });
}
