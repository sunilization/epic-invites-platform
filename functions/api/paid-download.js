import { checkoutResponse, paidDownload } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(env, () => paidDownload(request, env));
