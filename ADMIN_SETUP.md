# EPIC INVITES administration

The Pages Function at `/admin` serves the dashboard. `/api/admin` handles catalog writes and `/api/admin/media` serves private draft media. Cloudflare Access performs email one-time PIN sign-in. The Functions validate the application JWT, check the email allowlist and reject requests on alternate origins. Changes affect shoppers only when an invitation draft is published. Category names and homepage settings take effect immediately.

## Preview checklist

1. Sign into the account that owns the Pages project with `wrangler login` or the Cloudflare dashboard. Authorize GitHub write access to `sunilization/epic-invites-platform` if using the connected Git workflow. Keep `main` as the production branch.
2. Inspect the existing Pages bindings and D1 schema. Choose a preview D1 database that is isolated from production, and configure its Pages binding as `CATALOG_DB`. Apply the additive catalog migration to that preview database only.

   ```sh
   wrangler d1 execute PREVIEW_CATALOG_DATABASE_NAME --remote --file migrations/0003_admin_catalog.sql
   ```

3. Bind a private preview R2 bucket as `CATALOG_MEDIA`. Disable both public bucket access and public custom-domain access. For an existing preview download-tracking database, retain `DOWNLOAD_DB`. The dashboard reads the existing `checkout_orders` and `download_events` tables if present. Orders and downloads display an unconfigured state when their data source is absent.
4. Prefer one Access application for the preview admin hostname. For a Git-integrated preview, use a [custom domain attached to the preview branch alias](https://developers.cloudflare.com/pages/how-to/custom-branch-aliases/). In Cloudflare One, enable the [One-time PIN login method](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) and create a self-hosted Access application for this hostname. Set an Allow policy with Emails exactly `epicinvites.in@gmail.com`, choose One-time PIN as the sole login method, and set an application session duration of one hour. Turn on instant authentication if available. Use a separate preview project if you need to test deployment settings independently of the connected production project.
5. Set these variables under the **Preview** environment. The origin is the URL scheme and hostname with no trailing slash.

   | Pages variable | Value |
   | --- | --- |
   | `ACCESS_TEAM_DOMAIN` | Your Zero Trust team domain, such as `your-team.cloudflareaccess.com` |
   | `ACCESS_AUD` | Application Audience (AUD) tag of the preview admin Access application |
   | `ADMIN_ORIGIN` | Exact origin on which the Access application serves preview admin |

6. Build the static assets with `node scripts/build-pages.mjs`. Use `dist` as the static output and the repository root as the build root so Pages sees `functions/`. For a Git preview, push only `admin-management` after confirming the branch is enabled for previews. A CLI preview, where supported, can be deployed from the repository root using `wrangler pages deploy dist --project-name epic-invites-platform --branch admin-management`. The unprotected preview URL can be used to verify public shopper routes. Open `/admin` on the Access-protected hostname to sign in.
7. Enter the PIN directly on the Cloudflare Access screen. Verify the allowed email, sign-out, expired session, denied alternate account and direct unauthenticated requests to the admin API. Test branding and catalog edits on the preview, and check the public preview for their published values.

Cloudflare documents a Pages Access toggle for **preview deployments** and a separate method for the entire project `pages.dev` hostname. The latter would place the public storefront behind Access. For production, use an Access-protected custom hostname for the dashboard such as `admin.<your-domain>/admin` on the same Pages project. The original storefront can continue to serve its public Pages hostname. Treat path-scoped Access on the project `pages.dev` hostname as unverified until the account can configure and exercise that exact routing without affecting public traffic. [Cloudflare Pages Access options](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)

## Uploads and current checkout scope

Images must be PNG, JPEG or WebP. HTML uploads must be UTF-8 documents with an HTML root. Each file is limited to 2 MiB. Uploaded HTML runs inside a sandbox with scripts, external subresources and forms disabled. Inline styles and embedded data images work. Free uploaded HTML is available as a sandboxed preview and downloadable wrapper. A paid uploaded template can list its price and thumbnail, and fulfillment requires a future verified payment flow for R2 assets. The built-in classic invitation editor and Heritage Scroll demo have their own existing editing and export routes. The bundled Heritage Scroll source remains outside the upload workflow.

## Backup and production rollback

- Record the active Pages deployment ID and binding inventory before an approved production release. Export the identified production D1 database to a backup location outside the repository with `wrangler d1 export CATALOG_DATABASE_NAME --remote --output /approved/backup/path/catalog.sql`. Verify the backup by importing it into an isolated database. Retain an independent copy of the private R2 objects or preserve the immutable keys referenced by the backup. D1 keeps only the object references.
- The migration seeds the 20 catalog listings and six categories found on the storefront using stable IDs. It uses additive tables and skips existing seed IDs on another run. Run it first on preview and compare the existing data. Apply it to production only after approval and a verified backup.
- To roll back application code, use the previous Pages deployment ID in Cloudflare's deployment history. The additive D1 tables can remain in place. If content must be recovered, inspect a restored copy before rebinding or restoring production. A Pages deployment rollback has no effect on D1 data or R2 objects.
- Keep an audit and usage review for the admin hostname. On a Cloudflare zone where HTTP rate limiting is available, scope an appropriate rule to admin API writes. Cloudflare Access owns PIN issuance. Admin API writes and uploads share a D1-backed limit of 30 requests per administrator per minute. Confirm Pages Function security settings, including fail-closed behavior where appropriate, before release.

## Local checks

```sh
node scripts/build-pages.mjs
wrangler pages functions build --outdir /tmp/epic-invites-function-build
node --test tests/admin.test.mjs
```

The automated suite uses Node 24, SQLite for D1 SQL behavior, and a temporary RSA signing key for JWT validation. It requires no Cloudflare credentials.
