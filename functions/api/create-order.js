import { checkoutResponse, createOrder } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, (checkout, mode) => createOrder(request, checkout, mode));
