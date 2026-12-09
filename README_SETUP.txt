# EPIC INVITES — Cloudflare Pages deployment

This repository contains the existing EPIC INVITES website, invitation demos, and Cloudflare Pages Functions for Razorpay order creation and server-side payment verification. The production Cloudflare Pages project is `epic-invites-platform`, connected to this GitHub repository on the `main` branch.

## Important
- The displayed ₹199 is a sample price. The server uses `PRICE_PAISE` (default `19900` = ₹199).
- Do not put the Razorpay Key Secret in HTML, JavaScript served to customers, GitHub, or screenshots.
- The payment endpoints are not live until you add the environment variables in Cloudflare.
- Razorpay must be configured to capture payments. The verification endpoint deliberately unlocks only `captured` payments.
- This is a first payment integration foundation. Before taking real customer payments, add rate limiting, order persistence/one-time download tokens, privacy/terms/refund pages, and test with Razorpay Test Mode.

## Existing Cloudflare Pages deployment
Use the existing `epic-invites-platform` Pages project connected to `https://github.com/sunilization/epic-invites-platform`.

- Production branch: `main`
- Framework preset: `None`
- Build command: leave blank (the site is static HTML/CSS/JavaScript)
- Build output directory: `/` (repository root)
- Functions directory: `functions/` (Cloudflare Pages deploys these with Git integration)

After the reviewed changes are approved, push them to `main`; the existing Pages Git integration will build and deploy this repository. Do not create another Pages project.

## Add Razorpay environment variables
In the existing `epic-invites-platform` Pages project → Settings → Variables and Secrets, add:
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
