# Bangladesh Dual Mobile Payment Integration Guide (bKash & Nagad)

Production integration architecture, merchant onboarding checklist, security specification, and Cloudflare Pages + Workers + D1 deployment guide for **Sera Business Hub** (`BDT ৳`).

---

## 1. End-to-End Payment Architecture

```
CUSTOMER (Website / Mobile PWA)
  ├── Select Subscription Plan or Business Order (Amount in BDT ৳)
  └── Select Payment Method (bKash Merchant / Nagad Merchant)
        │
        ▼ (HTTPS + Firebase ID Token + Idempotency-Key)
BACKEND PAYMENT GATEWAY (Cloudflare Pages Functions / Express Preview)
  ├── POST /api/payments/create | /api/payments/bkash/create | /api/payments/nagad/create
  ├── Rejects any customer PIN / OTP / wallet password fields (400 FORBIDDEN_WALLET_CREDENTIAL)
  ├── Persists PENDING order + unique internal order_id + unique invoice_number
  └── Calls bKash Tokenized Checkout API or Nagad Merchant Onboarding Adapter
        │
        ▼
OFFICIAL GATEWAY CHECKOUT (Hosted bKash / Nagad Page)
  └── Customer authorizes payment directly with bKash / Nagad (PIN & OTP stay at gateway)
        │
        ▼
PAYMENT CALLBACK (GET /api/payments/bkash/callback | /api/payments/nagad/callback)
  ├── Validates HMAC-SHA256 signed callback state token (cbSig)
  ├── Records raw redacted callback in payment_callbacks
  └── NEVER activates an order on frontend redirect status alone
        │
        ▼
AUTHORITATIVE SERVER-SIDE VERIFICATION ENGINE
  ├── bKash: Tokenized Checkout Execute Payment (+ Query Payment fallback on timeout)
  ├── Nagad: Merchant Verify Transaction + RSA-SHA256 signature verification
  ├── Strict verification checks:
  │     • Gateway status == Completed / Success & statusCode == 0000
  │     • Amount matches order amount (within ৳0.01) and Currency == BDT
  │     • Merchant Invoice / Order ID matches internal invoice_number
  │     • Unique Gateway Transaction ID (UNIQUE (provider, gateway_transaction_id))
  │     • Session not expired (expires_at check)
  ▼
DATABASE TRANSACTION (Cloudflare D1 / Local Express JSON)
  ├── SUCCESS -> Record payment_transactions + Activate subscription/order + Audit log
  └── FAILED / CANCELLED / EXPIRED / UNKNOWN -> Record failure + Order NOT activated
        │
        ▼
CUSTOMER RECEIPT & ADMIN DASHBOARD
  ├── Customer redirected to /#payment-result?orderId=...&provider=...
  ├── Verified receipt displayed with TrxID + Downloadable HTML / Printable Receipt
  └── Admin Dashboard (GET /api/admin/payments & POST /api/payments/refund)
```

---

## 2. Database Schema (`migrations/0002_payments.sql`)

Apply the D1 schema with 7 relational tables:

- `users` — Verified Firebase user mirror (`uid`, `email`, `role`, `email_verified`)
- `payment_orders` — Master order lifecycle (`PENDING`, `PROCESSING`, `SUCCESS`, `FAILED`, `CANCELLED`, `EXPIRED`, `REFUNDED`, `UNKNOWN`) with unique `invoice_number`, `(user_id, idempotency_key)`, and `(provider, gateway_transaction_id)`
- `payment_transactions` — Gateway request/verification snapshots (redacted)
- `payment_callbacks` — Raw callback audit trail + HMAC validation status
- `subscriptions` — Active paid window (`paid_until`, `active_order_id`, `last_verified_at`)
- `payment_audit_logs` — Immutable security & compliance audit stream
- `refunds` — Authorized admin refund records (`original_trx_id`, `refund_trx_id`, `amount`, `status`)

---

## 3. Merchant Onboarding Requirements

### A. bKash Merchant (Tokenized Checkout API)

- Official documentation: <https://developer.bka.sh/docs>
- API Version implemented: **Tokenized Checkout `v1.2.0-beta`**
  - Sandbox Base URL: `https://tokenized.sandbox.bka.sh/v1.2.0-beta`
  - Production Base URL: `https://tokenized.pay.bka.sh/v1.2.0-beta`
- Implemented operations (`functions/_lib/payments-core.js -> BkashGateway`):
  1. Grant Token (`/tokenized/checkout/token/grant`)
  2. Refresh Token (`/tokenized/checkout/token/refresh`)
  3. Create Payment (`/tokenized/checkout/create`)
  4. Execute Payment (`/tokenized/checkout/execute`)
  5. Query Payment (`/tokenized/checkout/payment/status`) — automatically used on `execute` timeout/5xx
  6. Search Transaction (`/tokenized/checkout/general/searchTransaction`)
  7. Refund Payment (`/tokenized/checkout/payment/refund`)

Required bKash Cloudflare Secrets:
- `BKASH_APP_KEY`
- `BKASH_APP_SECRET`
- `BKASH_USERNAME`
- `BKASH_PASSWORD`
- `BKASH_SANDBOX` (`"true"` for sandbox, `"false"` for production)
- `BKASH_BASE_URL` (optional override)

### B. Nagad Merchant Payment API (Onboarding Adapter)

Because Nagad assigns merchant-specific endpoint URLs, RSA public/private key pairs, and payload rules during merchant onboarding, **no speculative endpoints or credentials are hardcoded**.

`NagadGatewayAdapter` enforces `NAGAD_ONBOARDING_REQUIRED` (`HTTP 503`) until you configure the values from your official Nagad Merchant Onboarding Kit:

- `NAGAD_MERCHANT_ID`
- `NAGAD_MERCHANT_NUMBER`
- `NAGAD_PUBLIC_KEY` (PEM PKCS#8 / SPKI `-----BEGIN PUBLIC KEY-----...`)
- `NAGAD_PRIVATE_KEY` (PEM PKCS#8 `-----BEGIN PRIVATE KEY-----...` for `RSASSA-PKCS1-v1_5` SHA-256)
- `NAGAD_BASE_URL` (official Nagad merchant gateway HTTPS base URL)
- `NAGAD_INIT_PATH` (initialize endpoint path from Nagad API spec)
- `NAGAD_COMPLETE_PATH` (checkout completion endpoint path)
- `NAGAD_VERIFY_PATH` (transaction verification endpoint path)
- `NAGAD_REFUND_PATH` (optional refund endpoint path if enabled in your agreement)
- `NAGAD_API_VERSION` (e.g., `v-0.2.0` per your onboarding kit)
- `NAGAD_SANDBOX` (`"true"` or `"false"`)

---

## 4. API Endpoints Reference

| Endpoint | Method | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/payments/config` | `GET` | Public (safe metadata only) | Returns BDT plans & gateway configuration readiness |
| `/api/payments/my` | `GET` | Authenticated User | Lists user's orders & subscription status |
| `/api/payments/create` | `POST` | Authenticated User | Creates bKash or Nagad payment session (`Idempotency-Key` supported) |
| `/api/payments/bkash/create` | `POST` | Authenticated User | Creates bKash Tokenized Checkout session |
| `/api/payments/nagad/create` | `POST` | Authenticated User | Creates Nagad checkout session via Merchant Adapter |
| `/api/payments/bkash/callback` | `GET` | Signed `cbSig` HMAC state | Handles bKash redirect & runs backend Execute/Query verify |
| `/api/payments/nagad/callback` | `GET` / `POST` | Signed `cbSig` HMAC state | Handles Nagad redirect & runs backend Verify |
| `/api/payments/verify` | `POST` | Owner / Admin | Re-verifies an in-progress or callback order server-side |
| `/api/payments/status/:orderId` | `GET` | Owner / Admin | Returns order status & downloadable receipt payload |
| `/api/payments/refund` | `POST` | Admin Only | Executes gateway refund & revokes subscription if applicable |
| `/api/admin/payments` | `GET` | Admin Only | KPI totals, filtered transactions, refunds, audit logs, `&format=csv` |

---

## 5. Cloudflare Pages + Workers + D1 Deployment

1. **Create Cloudflare D1 database**:
   ```bash
   npx wrangler d1 create sera-business-hub-db
   ```
2. **Update `wrangler.toml`**:
   Replace `REPLACE_WITH_YOUR_CLOUDFLARE_D1_DATABASE_ID` with the `database_id` output by Wrangler.
3. **Apply D1 SQL Migrations**:
   ```bash
   npx wrangler d1 migrations apply sera-business-hub-db --remote
   ```
4. **Set Production Cloudflare Secrets** (never commit secrets in `wrangler.toml` or `.env`):
   ```bash
   npx wrangler pages secret put ENVIRONMENT                # production
   npx wrangler pages secret put PAYMENT_CALLBACK_SECRET    # 64+ hex char random secret
   npx wrangler pages secret put FIREBASE_WEB_API_KEY       # Firebase Web API key
   npx wrangler pages secret put ADMIN_EMAIL                # Admin email address

   # bKash Secrets
   npx wrangler pages secret put BKASH_APP_KEY
   npx wrangler pages secret put BKASH_APP_SECRET
   npx wrangler pages secret put BKASH_USERNAME
   npx wrangler pages secret put BKASH_PASSWORD

   # Nagad Secrets (from official Nagad merchant onboarding pack)
   npx wrangler pages secret put NAGAD_MERCHANT_ID
   npx wrangler pages secret put NAGAD_MERCHANT_NUMBER
   npx wrangler pages secret put NAGAD_PUBLIC_KEY
   npx wrangler pages secret put NAGAD_PRIVATE_KEY
   npx wrangler pages secret put NAGAD_BASE_URL
   npx wrangler pages secret put NAGAD_INIT_PATH
   npx wrangler pages secret put NAGAD_COMPLETE_PATH
   npx wrangler pages secret put NAGAD_VERIFY_PATH
   ```
5. **Deploy to Cloudflare Pages**:
   ```bash
   npx wrangler pages deploy .
   ```

---

## 6. Verification & Automated Testing

Run the comprehensive dual-payment integration test suite covering all 10 required scenarios and security controls:

```bash
node --test tests/payments.test.mjs
```
