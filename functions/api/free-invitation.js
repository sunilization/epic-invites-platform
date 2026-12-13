import { InputError, json } from '../lib/catalog.js';
import { checkoutBody, classicDraft, publishedTemplate } from '../lib/checkout-input.js';
import { exportHTML } from '../lib/classic-export.js';
import { guestResponse, hostedOwnership, hostedPreview } from '../lib/hosted-guest.js';

import { createGuestOwner, guestOwnerByAccess, guestUrl, ownerDraft, reserveGuestRequest, token, tokenPattern } from '../lib/guest-ownership.js';

const maxAge = 7 * 86400;

export async function onRequestPost({ request, env }) {
  if (!hostedOwnership(request)) return json({ error:'Not found.' },404);
  if (!env.CATALOG_DB || !env.CATALOG_MEDIA) return json({ error:'Publishing unavailable.' },503);
  try {
    const input = await checkoutBody(request,6_025_000);
    await reserveGuestRequest(env.CATALOG_DB,request,'publish',8);
    const id = input.catalogTemplateId;
    const template = await publishedTemplate(env.CATALOG_DB,id);
    if (!template.free || !(template.kind === 'classic' || (hostedPreview(request) && template.kind === 'uploaded'))) {
      throw new InputError('This template requires verified checkout.',403);
    }
    const expiresAt = Math.floor(Date.now()/1000) + maxAge;
    if (template.kind === 'classic') {
      const owner = await createGuestOwner(env,id,template.theme,classicDraft(input),expiresAt);
      return json({ url:guestUrl(request,owner.access), ownerCode:owner.ownerCode, expiresAt },201);
    }
    const asset = template.kind === 'uploaded' && template.html ? await env.CATALOG_MEDIA.get(template.html) : null;
    if (template.kind === 'uploaded' && !asset) throw new InputError('Invitation file unavailable.',404);
    const source = asset.body ?? await asset.text();
    const interactive = Boolean(asset && template.interactive && asset.customMetadata?.interactive === '1');
    const access = token();
    await env.CATALOG_MEDIA.put('free-guests/' + access + '.html',source,{
      httpMetadata:{contentType:'text/html'},
      customMetadata:{interactive:interactive ? '1' : '0',
        expires:String(expiresAt)},
    });
    return json({ url:guestUrl(request,access) },201);
  } catch(error) {
    return error instanceof InputError ? json({error:error.message},error.status) : json({error:'Publishing unavailable.'},503);
  }
}

export async function onRequestGet({ request, env }) {
  const access = new URL(request.url).searchParams.get('access');
  if (!hostedOwnership(request) || !tokenPattern.test(access || '')) return json({error:'Invitation not found.'},404);
  if (!env.CATALOG_MEDIA) return json({error:'Invitation unavailable.'},503);
  try {
    const owner = await guestOwnerByAccess(env.CATALOG_DB,access);
    if (owner) {
      if (owner.expires_at <= Math.floor(Date.now()/1000)) return json({error:'Invitation not found or expired.'},404);
      const draft = await ownerDraft(env.CATALOG_MEDIA,owner.object_key);
      return guestResponse(request,exportHTML(draft,{theme:owner.theme}));
    }
  } catch (error) {
    return json({error:'Invitation temporarily unavailable.'},503);
  }
  if (!hostedPreview(request)) return json({error:'Invitation not found.'},404);
  const asset = await env.CATALOG_MEDIA.get('free-guests/' + access + '.html');
  const metadata = asset?.customMetadata;
  if (!metadata || !/^\d+$/.test(metadata.expires) || Number(metadata.expires) <= Math.floor(Date.now()/1000)) {
    return json({error:'Invitation not found or expired.'},404);
  }
  return guestResponse(request,asset.body ?? await asset.text(),{interactive:metadata.interactive === '1'});
}
