import { checkoutResponse, paidDownload } from '../lib/checkout.js';

export const onRequestPost = ({ request, env }) => checkoutResponse(request, env, checkout => paidDownload(request, checkout));
