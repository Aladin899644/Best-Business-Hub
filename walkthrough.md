# Security Summary

A full-stack security audit and hardening pass was completed across the Express server (`server.js`), Cloudflare Pages Functions (`functions/api/product-photo.js`, `functions/api/cloud/[[path]].js`), frontend modules (`index.html`, `boot-init.js`, `boot-loader.js`, `script.js`, `jarvis-assistant.js`, `cloud/index.html`, `cloud/cloud-app.js`, `service-worker.js`), and Firestore security rules (`firestore.rules`). All existing workflows—including the 3-step login and permanent Studio/Grocery lock, 1-to-1 normalized email alias identity binding, Gmail-gated Admin panel, Cloud Storage, bKash/Nagad SMS webhook sync, and Jarvis HUD—were preserved.

## Key Hardening Improvements

1. **Strict Security Headers & Content Security Policy (CSP)**
   - Removed the `X-Powered-By` header, disabled `TRACE` and `TRACK` HTTP methods (`405`), and enforced `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and conditional `Strict-Transport-Security`.
   - Eliminated inline executable `<script>` blocks from `index.html` and `cloud/index.html` by extracting them into `boot-init.js`, `boot-loader.js`, and `cloud/cloud-app.js`, removing `'unsafe-inline'` from `script-src` while preserving Google Sign-In and AI Studio preview embedding (`frame-ancestors`).
   - Added SHA-384 Subresource Integrity (`integrity`) and `crossorigin="anonymous"` / `referrerpolicy="no-referrer"` attributes to all pinned third-party CDN scripts and stylesheets.

2. **Cross-Origin Request Forgery (CSRF) & Host Header Protection**
   - Hardened `verifyCookieOrigin` in `server.js` so forged cross-site `Origin` headers are rejected (`403`) even when `X-Requested-With` or a custom header is supplied, and applied origin verification across state-changing authentication, admin, workspace, AI, wallet, subscription, and cloud endpoints.
   - Validated forwarded `Host` headers against a strict hostname allowlist before generating webhook and file share URLs.

3. **Cloud Storage & File Upload XSS Defense**
   - Restricted inline cloud file previews and shared file links in both `server.js` and `functions/api/cloud/[[path]].js` to an explicit allowlist of safe image, audio, video, PDF, and plain-text media types.
   - Forced active web document uploads (such as `.html` or `.svg`) to be served as `application/octet-stream` with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and a restrictive `sandbox; default-src 'none'` CSP header.
   - Added strict UUID and share-token format validation across cloud download, preview, share, and folder management routes.

4. **Server-Side Request Forgery (SSRF) Prevention**
   - Hardened `downloadImageAsDataUrl` in both `server.js` and `functions/api/product-photo.js` with `http:`/`https:` scheme validation, DNS resolution checks blocking loopback, link-local, metadata, and private IPv4/IPv6 ranges, disabled automatic redirects with hop-by-hop re-validation, enforced size caps, and verified image magic bytes before encoding.

5. **Access Control, Brute-Force Throttling, & Prototype Pollution Defense**
   - Protected `/api/system/metrics` behind user authentication (`401` when unauthenticated) and updated `jarvis-assistant.js` to attach authentication headers automatically.
   - Added sliding-window rate limits on barcode lookup, product photo search, AI agent chat/TTS, authentication security management, MFA login attempts (max 5 tries per challenge), subscription submissions, and wallet SMS webhooks.
   - Removed plaintext recovery codes from server logs, masked email addresses in recovery logs, and expanded HTTP static-file blocking (`404`) for configuration, server source, rules, and internal documentation files.
   - Stripped `__proto__`, `constructor`, and `prototype` keys recursively (`sanitizePlainValue`, `toSafeNullDict`) across workspace, subscription, wallet, and admin mutation payloads.

6. **Frontend DOM Sanitization & Local Fallback Crypto**
   - Added `sanitizeImageUrl` and `sanitizeNavUrl` in `script.js` to block dangerous URI schemes (`javascript:`, untrusted `data:` HTML/SVG) in rendered product rows, barcode cards, online product listings, and user profile avatars, while adding `rel="noopener noreferrer"` to external document links and escaping attributes across table builders.
   - Replaced `innerHTML` string interpolation in `jarvis-assistant.js`'s Picture-in-Picture window with direct DOM node creation (`textContent`), and restricted offline file previews in `cloud/cloud-app.js` to safe raster image/video/PDF types.
   - Upgraded client-side static fallback password hashing in `script.js` and `cloud/cloud-app.js` from unsalted/simple SHA-256 to salted PBKDF2 (`100,000` iterations, `SHA-256`) using `crypto.getRandomValues`, maintaining backward compatibility for legacy saved hashes.

## PoC Verification

All checks were executed against the live local server (`http://127.0.0.1:3000`) after restarting with the hardened build:

1. **CSP, Header Hygiene, & HTTP Method Blocking**
   - `GET /` and `GET /cloud/` returned `200 OK` with no `X-Powered-By` header, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `script-src` free of `'unsafe-inline'`, zero inline JavaScript `<script>` elements, and SHA-384 `integrity` attributes on CDN tags.
   - `TRACE /` returned `405 Method Not Allowed`.

2. **Sensitive File Access Blocking**
   - `GET` requests to `/server.js`, `/.env`, `/.env.example`, `/firebase-applet-config.json`, `/firestore.rules`, `/firebase.json`, `/package.json`, `/SECURITY.md`, and `/walkthrough.md` all returned `404 Not Found`.

3. **Unauthenticated Access & Cross-Origin Rejection**
   - Unauthenticated `GET` requests to `/api/admin/overview`, `/api/workspace/docs/products`, `/api/cloud/me`, and `/api/system/metrics` all returned `401` / `403`.
   - `POST /api/auth/logout` with a forged `Origin: https://evil.example` and `X-Requested-With: fetch` returned `403 Cross-origin request rejected`.

4. **Stored XSS Prevention on Cloud File Uploads & Share Links**
   - Authenticated upload of an HTML payload (`text/html`) to `/api/cloud/upload?name=xss.html` succeeded (`201`).
   - Subsequent requests to `/api/cloud/preview/:id` and the generated `/api/cloud/share/:token` link both returned `Content-Type: application/octet-stream`, `Content-Disposition: attachment`, and a `sandbox; default-src 'none'` `Content-Security-Policy` header. Test artifacts were deleted afterward.

5. **1-to-1 Email Alias Integrity & Prototype Pollution Immunity**
   - Registering a canonical Gmail address (`201`) followed by attempting duplicate registration with a dotted `+tag` `@googlemail.com` alias returned `409 Conflict`, while logging in with the alias resolved to the exact original `uid`.
   - Sending `{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}` to `POST /api/workspace/docs/products` persisted only sanitized product fields without mutating `Object.prototype`. Test records were cleaned up afterward.
