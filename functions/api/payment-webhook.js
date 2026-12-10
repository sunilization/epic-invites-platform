import { checkoutResponse, paymentWebhook } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(env, () => paymentWebhook(request, env));
