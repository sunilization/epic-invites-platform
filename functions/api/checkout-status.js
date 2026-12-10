import { checkoutResponse, checkoutStatus } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(env, () => checkoutStatus(request, env));
