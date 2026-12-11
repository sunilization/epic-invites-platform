import { checkoutResponse, paymentWebhook } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, () => paymentWebhook(request, env));
