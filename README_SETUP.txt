# EPIC INVITES — Cloudflare Pages + Razorpay starter

This package preserves the supplied EPIC INVITES V2 HTML design and adds Cloudflare Pages Functions for Razorpay order creation and server-side payment verification.

## Important
- The displayed ₹199 is a sample price. The server uses `PRICE_PAISE` (default `19900` = ₹199).
- Do not put the Razorpay Key Secret in HTML, JavaScript served to customers, GitHub, or screenshots.
- The payment endpoints are not live until you add the environment variables in Cloudflare.
- Razorpay must be configured to capture payments. The verification endpoint deliberately unlocks only `captured` payments.
- This is a first payment integration foundation. Before taking real customer payments, add rate limiting, order persistence/one-time download tokens, privacy/terms/refund pages, and test with Razorpay Test Mode.

## Deploy as a NEW Cloudflare Pages project
Keep the existing InviteBloom/old site untouched. Create a separate project for EPIC INVITES.

1. Upload this folder to a new GitHub repository, e.g. `epic-invites-platform`.
2. In Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Select the new repository.
4. Framework preset: `None`; Build command: leave blank; Build output directory: `/`.
5. Deploy.

Cloudflare Pages Functions are deployed automatically from the `functions/` folder when using Git integration.

## Add Razorpay environment variables
In the new Pages project → Settings → Variables and Secrets, add:
- `RAZORPAY_KEY_ID` — Razorpay Test Mode key ID first
- `RAZORPAY_KEY_SECRET` — Razorpay Test Mode secret (mark as secret)
- `PRICE_PAISE` — `19900` for ₹199 (sample)

Redeploy after adding variables. Test Mode first. Do not use Live Mode keys until you have completed end-to-end testing.

## Endpoints included
- `POST /api/create-order` — creates a fixed-price INR Razorpay order. It ignores any amount sent by the browser.
- `POST /api/verify-payment` — checks the checkout HMAC signature and independently confirms the Razorpay payment is captured for the configured amount.

## Frontend behaviour
The existing HTML calls these same-origin endpoints. It downloads the customer's current invitation HTML only after `/api/verify-payment` responds with `{ "verified": true }`.

## Current limitations
- Drafts still use browser localStorage, so they do not sync across devices or accounts.
- Download is generated in the browser after server verification; production should use a short-lived, one-time server-issued download token.
- No user accounts, cloud project storage, admin dashboard, or automatic hosted invitation URL yet.
