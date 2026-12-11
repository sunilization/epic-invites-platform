import { checkoutResponse, verifyPayment } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, () => verifyPayment(request, env));
