import { InputError, json } from '../lib/catalog.js';
import { checkoutBody } from '../lib/checkout-input.js';
import { manageGuestOwner, reserveGuestRequest } from '../lib/guest-ownership.js';
import { hostedOwnership } from '../lib/hosted-guest.js';

const fields = {
  name1:['First name',150], name2:['Second name',150], date:['Date',100], time:['Time',100],
  venue:['Venue',200], address:['Address',700], closing:['Closing',700],
  eyebrow:['Intro text',200], message:['Message',2000],
};

export function onRequestGet({ request }) {
  if (!hostedOwnership(request)) return json({error:'Not found.'},404);
  const inputs = Object.entries(fields).map(([name,[label,max]]) =>
    '<p><label>' + label + ' <textarea name="' + name + '" maxlength="' + max + '"' +
    (['name1','name2','date','venue'].includes(name) ? ' required' : '') + '></textarea></label></p>').join('');
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Manage invitation | EPIC INVITES</title>
<main><h1>Manage your invitation</h1>
<form id="recover"><label>Private recovery code <input name="code" type="password" required
autocomplete="off" maxlength="64" pattern="[a-f0-9]{64}"></label> <button>Recover invitation</button></form>
<p role="status"></p>
<form id="edit" hidden><p>Your photo and guest link stay the same.</p>${inputs}
<button>Save invitation updates</button> <a id="guestLink" rel="noreferrer" target="_blank">Open guest link</a></form>
</main><script src="/assets/invitation-owner.js" defer></script></html>`,{headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }});
}

export async function onRequestPost({ request,env }) {
  if (!hostedOwnership(request)) return json({error:'Not found.'},404);
  if (!env.CATALOG_DB || !env.CATALOG_MEDIA) return json({error:'Invitation management unavailable.'},503);
  try {
    const input = await checkoutBody(request, 32 * 1024);
    if (!['recover','update'].includes(input.action)) throw new InputError('Invalid invitation action.');
    await reserveGuestRequest(env.CATALOG_DB,request,'owner',30);
    return json(await manageGuestOwner(env,request,input));
  } catch (error) {
    return error instanceof InputError ? json({error:error.message},error.status) :
      json({error:'Invitation management unavailable.'},503);
  }
}
