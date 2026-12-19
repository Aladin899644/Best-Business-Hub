# Cloud Storage setup for businesshisab.pages.dev

This adds a private Backblaze B2-backed file manager at /cloud/ and API routes at /api/cloud/*.

## Backblaze B2
1. Create a private B2 bucket. Copy its S3 endpoint and region.
2. Create a standard Application Key restricted to this bucket, with read and write capabilities. Do not use the master key.
3. Keep the key ID and application key secret. Never put them in browser code or GitHub.

## Cloudflare Pages resources
1. Create a D1 database named businesshisab-cloud-db.
2. Apply migrations/0001_cloud_storage.sql using the D1 console or Wrangler.
3. In Pages project businesshisab > Settings > Variables and Secrets, add:
   - B2_ENDPOINT = s3.<region>.backblazeb2.com (hostname only; no https://)
   - B2_REGION = the region from the endpoint, e.g. us-east-005
   - B2_BUCKET = exact B2 bucket name
   - B2_KEY_ID = Backblaze Application Key ID (encrypted secret)
   - B2_APPLICATION_KEY = Backblaze Application Key (encrypted secret)
   - FIREBASE_API_KEY = the Web API key for Firebase project sera-business-hub (encrypted secret)
   - ADMIN_EMAIL = exact administrator Google login email
4. In Pages project Settings > Bindings, add D1 database binding DB and select businesshisab-cloud-db.
5. Redeploy Pages after adding the variables and D1 binding.
6. Open https://businesshisab.pages.dev/cloud/

## D1 schema
Run migrations/0001_cloud_storage.sql in the D1 console, or:
npx wrangler d1 execute businesshisab-cloud-db --remote --file=migrations/0001_cloud_storage.sql

## Important
- The B2 bucket must remain private.
- The API uses AWS Signature Version 4 to access the B2 S3-compatible endpoint.
- Firebase Authentication verifies the existing Google sign-in. The API validates Firebase ID tokens with Firebase Identity Toolkit.
- Files are private to their owner. Share links are bearer links that expire after 7 days.
- The first version accepts files up to 50 MB each and enforces a shared 10 GB total quota in the D1 metadata layer. The quota is an application-level shared limit, not a Backblaze billing limit.
- B2 free allowances and overage prices can change; check the current Backblaze pricing page before uploading important data.
- Test with two Google accounts before production use. This is an MVP, not yet a fully audited production storage service.
