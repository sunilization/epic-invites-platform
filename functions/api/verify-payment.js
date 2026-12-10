import { checkoutResponse, verifyPayment } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(env, () => verifyPayment(request, env));
