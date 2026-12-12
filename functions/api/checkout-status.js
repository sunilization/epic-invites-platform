import { checkoutResponse, checkoutStatus } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, checkout => checkoutStatus(request, checkout));
