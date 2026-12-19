# Security Specification — Sera Business Hub Firestore Rules

## 1. Data Invariants
- Every private business collection (`products`, `sales`, `computerServices`, `schoolStudents`, `schoolFormQuestions`, `schoolDocuments`, `printOrders`, `bkashTransactions`, `nagadTransactions`, `dueLedger`, `businessSettings`) belongs to a single verified Firebase user (`uid == request.auth.uid`).
- No authenticated user may read, list, create, update, or delete another user's private business records, customer phone numbers (PII), due ledger, or wallet ledger.
- `onlineProducts` exposes only non-PII public catalog fields (`name`, `category`, `sellPrice`, `stock`, `img`, `district`, `ownerUid`, `sourceProductId`, `createdAt`, `updatedAt`) and may only be created, updated, or deleted by `ownerUid == request.auth.uid`.
- `dueLedger` status transitions are strictly one-way from `'due'` to `'paid'` for non-admin owners.
- Document IDs must match `^[a-zA-Z0-9_-]{1,128}$` to block resource poisoning, and every string/map field enforces bounded size limits.
- Unverified accounts (`email_verified != true`) are denied write access.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Identity Spoofing on Create**: Creating `/products/{id}` with `uid` set to another user's UID.
2. **Ghost / Shadow Field Injection**: Creating `/products/{id}` with an undeclared key such as `isAdmin: true` or `verified: true`.
3. **Cross-Tenant List Scraping**: Calling `getDocs(collection(db, "dueLedger"))` without filtering to `request.auth.uid`, attempting to dump other shops' customer phone numbers.
4. **UID Hijack on Update**: Updating `/products/{id}` to overwrite `uid` to someone else's UID.
5. **Immutable Timestamp Mutation**: Updating `/products/{id}` while altering `createdAt`.
6. **Terminal State Regression on Due**: Updating `/dueLedger/{id}` from `status: "paid"` back to `status: "due"`.
7. **Unverified Email Bypass**: Attempting write access with `email == 'hmd582600@gmail.com'` when `email_verified == false`.
8. **ID Poisoning**: Creating `/products/` + `'a'.repeat(500)` exceeding 128 chars or containing invalid characters.
9. **Value Type Poisoning**: Updating `products.stock` with a boolean or string instead of a `number >= 0`.
10. **String Bomb / Denial of Wallet**: Sending a 10KB string into `products.name` or `dueLedger.note`.
11. **Online Catalog Hijack**: Creating or updating `/onlineProducts/{id}` owned by another `ownerUid`.
12. **PII Leak via Cross-User Get**: Reading `/bkashTransactions/{id}` or `/schoolStudents/{id}` owned by a different user.
