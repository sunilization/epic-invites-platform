# EPIC INVITES backup and recovery

## Daily backup preparation

Use an approved runner with encrypted local storage, a dedicated Preview backup identity, and the verified fingerprint of the recovery recipient's OpenPGP public key. Keep the decryption key offline. Do not stage `.env` files, cookies, API credentials, webhook payloads, provider tokens, or full dashboard exports.

1. On the runner, create a new staging directory with mode `0700`. Schedule the collection and packaging job daily after the destination and backup identity are approved. Alert on any unsuccessful export, packaging job, or transfer.
2. Export the Preview `CATALOG_DB` into `catalog.sql` with Wrangler D1 export. It contains catalog records, published and draft templates, checkout orders, payment state, webhook receipt IDs, and reporting data. Export a separate Preview download database into `downloads.sql` only if it is bound. Fetch data through the runner's existing credential manager.
3. Copy the private Preview `CATALOG_MEDIA` objects into `media/`, preserving keys and recording content types and checksums. Include catalog media and the checkout artifacts referenced by the database. Keep the scope to that Preview bucket. Compare the exported database references to the captured object keys before accepting the package. If a concurrent edit causes a mismatch, repeat collection during a quiet period.
4. Create `website.bundle` from the approved branch or commit using `git bundle create`, after the repository owner verifies that its included history is safe to archive. Keep the approved commit reference with the bundle. Record only the project name, environment, branch, deployment ID, build command, output path, binding names and resource references, and Access route scope in `cloudflare-settings.txt`. Record the **names** of secrets. Keep the secrets in their existing credential manager.
5. Run `scripts/encrypt-recovery-backup.sh STAGE RECIPIENT_FINGERPRINT /absolute/private/path/epic-preview-DATE.tar.gpg`. Copy only the encrypted archive to the approved private destination. Confirm that the transfer succeeded and apply the approved retention schedule. Remove the temporary staging directory according to the runner's existing encrypted-storage procedure.

The packaging script selects explicit inputs and publishes a new archive only after successful encryption. It does not provision storage, install a scheduler, or grant any permissions.

## Isolated recovery

1. Decrypt into an empty private staging directory. Inspect the archive member names and checksums before loading the data.
2. Import `catalog.sql` and, if present, `downloads.sql` into new isolated databases. Run `PRAGMA integrity_check`, compare row counts, and verify representative catalog, order, and reporting records.
3. Restore `media/` into a new private bucket. Verify the referenced key inventory and media checksums. Leave public development URLs and public custom domains disabled.
4. Clone the bundle, check out the recorded commit, and run `node scripts/build-pages.mjs`. Use the configuration inventory to recreate Preview-only bindings on an isolated deployment. Enter any required secrets separately via the secret manager with fresh test credentials.
5. Verify admin authentication, catalog edits, the public catalog, free export, and protected paid downloads. Simulate payment only after confirming Test Mode and registering a webhook for the isolated environment. Review the recovery result before approving any production restore.
