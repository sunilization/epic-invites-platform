import { checkoutResponse, createOrder } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(env, () => createOrder(request, env));
