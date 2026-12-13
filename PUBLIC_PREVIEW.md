# EPIC INVITES public storefront Preview

## Scope

The public-site worktree branches from the verified hosted-payment storefront at `182081d`. It is separate from `admin-management` and its uncommitted invitation and WhatsApp work. Pages renders the premium storefront with self-hosted OFL Cormorant Garamond and DM Sans. Public metadata and social artwork URLs retain their previous values. The invitation editor, guest invitations, administrative screens, payment processing and policies retain their existing source and content.

## Suggestions

- The form submits the selected published template ID and 10–2,000 characters of feedback. Name and contact are optional. The API rejects a foreign origin, malformed contact, unknown or unpublished templates, oversized input and link-heavy content.
- A hidden field catches simple bots. D1 applies an hourly submission limit and deduplicates matching messages. Rate buckets rotate hourly and contain a digest rather than the original network address. The API returns an acknowledgement without exposing feedback or contact details.
- Migration `0014_public_template_suggestions.sql` is additive. Apply it only to the verified Preview catalog D1 for this rollout. Feedback rows have a 30-day expiry. New submissions prune expired rows. Periodic retention enforcement during quiet periods and an authorized feedback review workflow are prerequisites for public release. Admin functionality is outside this change.
- The write route accepts the protected Preview branch alias only. Review the production enablement gate, retention operation and applicable customer disclosure before approving a Production deployment.

## Deploy and roll back

1. Verify the Pages Production branch is `main` and the Preview catalog D1 database ID is different from every Production binding.
2. Verify anonymous access to the planned branch alias redirects to the existing Cloudflare Access login. Keep payment and messaging feature gates disabled.
3. Deploy only the committed `codex/premium-public` branch. Repeat the Access check on the alias and deployment URL. The unrelated `admin-management` Preview remains available.
4. For a Preview rollback, redeploy the previous storefront commit from the branch or withdraw this Preview. The two additive suggestion tables can stay in Preview D1. Never restore old D1 data over the working catalog. The existing Production deployment is outside this rollout.
