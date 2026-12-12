import { isPolicyPreview, loadBusinessPolicy, policyFiles, renderPolicyPages, verifiedPublicEmail } from '../lib/business-policy.js';

export async function onRequestGet({ request, env, params }) {
  const name = params.page.replace(/\.html$/, '');
  if (!policyFiles.includes(name)) return new Response('Policy not found.', { status:404 });
  const preview = isPolicyPreview(request);
  const row = await loadBusinessPolicy(env.CATALOG_DB, !preview);
  if (!row) return new Response('Policy not yet available.', { status:404 });
  const email = verifiedPublicEmail(row.settings,env);
  if (!preview && !email) return new Response('Policy not yet available.', { status:503 });
  const pages = row.pages[name] ? row.pages : renderPolicyPages(row.settings,{ supportEmail:email });
  // Even in Preview, use the current deployment's verification gate for a previously captured address.
  const html = preview && !email && row.pages[name] ?
    row.pages[name].replace(/<dt>Email<\/dt><dd>[^]*?<\/dd>/g,'') : pages[name];
  return new Response(html,{headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':name === 'contact' ? 'no-store, no-transform' : 'no-store',
    'X-Content-Type-Options':'nosniff',
    ...(preview || !row.published ? {'X-Robots-Tag':'noindex'} : {}),
  }});
}
