import { checkoutResponse, createInvitationLink, viewInvitationLink } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env,
  checkout => createInvitationLink(request, checkout));
export const onRequestGet = ({ request, env }) => checkoutResponse(request, env,
  checkout => viewInvitationLink(request, checkout));
