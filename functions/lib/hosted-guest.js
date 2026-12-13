import qrCode from '../vendor/qrcode.mjs';
import { frameDocument, invitationPolicy } from './catalog.js';
import { guestCard } from './guest-card.js';

export const guestPreviewOrigin = 'https://admin-management.epic-invites-platform.pages.dev';
export const guestProduction = request => new URL(request.url).origin === 'https://epicinvites.co.in';
export const hostedPreview = request => new URL(request.url).origin === guestPreviewOrigin;

export const hostedOwnership = request => hostedPreview(request) || guestProduction(request);

export function guestResponse(request, source, { interactive = false } = {}) {
  const original = new URL(request.url);
  const url = new URL(original.pathname,original.origin);
  url.searchParams.set('access',original.searchParams.get('access'));
  const qr = qrCode(0,'M');
  qr.addData(url.href);
  qr.make();
  if (original.searchParams.get('image') === '1') return guestCard(qr);
  const cover = new URL(url);
  cover.searchParams.set('image','1');
  return new Response(frameDocument(source,{
    interactive, branded:true, sharePreview:true, guestUrl:url.href,
    qrImage:qr.createDataURL(3,12), cover:cover.href,
  }), { headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':invitationPolicy(interactive) + " frame-ancestors 'none';",
  } });
}
