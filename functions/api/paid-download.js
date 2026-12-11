import { checkoutResponse, paidDownload } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, () => paidDownload(request, env));
