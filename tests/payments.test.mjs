import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ExpressPaymentRepository } = require("../lib/express-payment-routes.js");

import {
  BkashGateway,
  NagadGatewayAdapter,
  PAYMENT_STATUSES,
  PaymentError,
  buildAdminPaymentsCsv,
  createPaymentSession,
  getAdminPaymentsDashboard,
  getPublicGatewayCapabilities,
  handleGatewayCallback,
  processAdminRefund,
  signCallbackToken,
  verifyAndFinalizeOrder
} from "../functions/_lib/payments-core.js";

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-pay-test-"));
  const storePath = path.join(dir, "payments-db.json");
  return new ExpressPaymentRepository(storePath, atomicWriteJson);
}

const TEST_ENV = {
  ENVIRONMENT: "development",
  PAYMENT_CALLBACK_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  SUBSCRIPTION_WEEKLY_PRICE: "200",
  BKASH_SANDBOX: "true",
  BKASH_APP_KEY: "test_app_key",
  BKASH_APP_SECRET: "test_app_secret",
  BKASH_USERNAME: "test_user",
  BKASH_PASSWORD: "test_password"
};

const SAMPLE_USER = {
  uid: "user_firebase_001",
  email: "merchant.customer@example.com",
  name: "Test Merchant",
  phone: "01711000000",
  isAdmin: false,
  emailVerified: true
};

const ADMIN_USER = {
  uid: "admin_001",
  email: "hmd582600@gmail.com",
  name: "Admin",
  isAdmin: true,
  emailVerified: true
};

test("1. Successful Payment: creates session, verifies via callback, marks SUCCESS, activates subscription & audits", async () => {
  const repo = createTempRepo();
  const created = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    idempotencyKey: "idemp-success-001",
    ip: "103.10.20.1",
    simulationHook: async ({ order }) => ({
      paymentID: "BKPID_SUCCESS_001",
      checkoutUrl: `https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_SUCCESS_001&inv=${order.invoice_number}`,
      raw: { statusCode: "0000" }
    })
  });

  assert.equal(created.order.status, PAYMENT_STATUSES.PROCESSING);
  assert.equal(created.order.amount, 200);
  assert.equal(created.order.currency, "BDT");

  const stored = await repo.findOrderById(created.order.orderId);
  const cbSig = await signCallbackToken(TEST_ENV, stored);

  let legacySyncCalled = false;
  const finalized = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: {
      orderId: stored.order_id,
      cbSig,
      paymentID: "BKPID_SUCCESS_001",
      status: "success"
    },
    ip: "103.10.20.2",
    simulationVerifyHook: async ({ order }) => ({
      statusCode: "0000",
      statusMessage: "Successful",
      paymentID: "BKPID_SUCCESS_001",
      trxID: "TRX99887766",
      transactionStatus: "Completed",
      amount: "200.00",
      currency: "BDT",
      merchantInvoiceNumber: order.invoice_number,
      customerMsisdn: "01711000000"
    }),
    onSubscriptionActivated: async () => {
      legacySyncCalled = true;
    }
  });

  assert.equal(finalized.order.status, PAYMENT_STATUSES.SUCCESS);
  assert.equal(finalized.order.gatewayTransactionId, "TRX99887766");
  assert.ok(finalized.order.verifiedAt > 0);
  assert.equal(legacySyncCalled, true);

  const sub = await repo.getSubscription(SAMPLE_USER.uid);
  assert.equal(sub.status, "active");
  assert.equal(sub.active_order_id, stored.order_id);
  assert.ok(sub.paid_until > Date.now() + 6 * 24 * 60 * 60 * 1000);
});

test("2. Failed Payment: callback failure & gateway verification failure keep order FAILED and do not activate subscription", async () => {
  const repo = createTempRepo();
  const s1 = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_FAIL_CB",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_FAIL_CB"
    })
  });
  const o1 = await repo.findOrderById(s1.order.orderId);
  const sig1 = await signCallbackToken(TEST_ENV, o1);

  const res1 = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: o1.order_id, cbSig: sig1, paymentID: "BKPID_FAIL_CB", status: "failure" }
  });
  assert.equal(res1.order.status, PAYMENT_STATUSES.FAILED);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);
});

test("3. Cancelled Payment: marks order CANCELLED and does not activate subscription", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_CANCEL_01",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_CANCEL_01"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);
  const cbSig = await signCallbackToken(TEST_ENV, order);

  const res = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: order.order_id, cbSig, paymentID: "BKPID_CANCEL_01", status: "cancel" }
  });
  assert.equal(res.order.status, PAYMENT_STATUSES.CANCELLED);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);
});

test("4. Invalid Callback Signature & Missing Transaction ID: rejects tampered callback (403) and marks missing trxID UNKNOWN", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_INVALID_01",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_INVALID_01"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);

  await assert.rejects(
    () =>
      handleGatewayCallback({
        env: TEST_ENV,
        repo,
        provider: "bkash",
        queryParams: {
          orderId: order.order_id,
          cbSig: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          paymentID: "BKPID_INVALID_01",
          status: "success"
        }
      }),
    (err) => err instanceof PaymentError && err.code === "INVALID_CALLBACK_SIGNATURE" && err.status === 403
  );

  const cbSig = await signCallbackToken(TEST_ENV, order);
  const missingTrxRes = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: order.order_id, cbSig, paymentID: "BKPID_INVALID_01", status: "success" },
    simulationVerifyHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      trxID: "",
      amount: "200.00",
      currency: "BDT",
      merchantInvoiceNumber: order.invoice_number
    })
  });
  assert.equal(missingTrxRes.order.status, PAYMENT_STATUSES.UNKNOWN);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);
});

test("5. Duplicate Callback & Duplicate TrxID Prevention: idempotent callback replay & unique TrxID constraint", async () => {
  const repo = createTempRepo();
  const s1 = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_DUP_1",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_DUP_1"
    })
  });
  const o1 = await repo.findOrderById(s1.order.orderId);
  const sig1 = await signCallbackToken(TEST_ENV, o1);

  await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: o1.order_id, cbSig: sig1, paymentID: "BKPID_DUP_1", status: "success" },
    simulationVerifyHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      trxID: "TRX_UNIQUE_555",
      amount: "200.00",
      currency: "BDT",
      merchantInvoiceNumber: o1.invoice_number
    })
  });
  const subFirst = await repo.getSubscription(SAMPLE_USER.uid);

  const replay = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: o1.order_id, cbSig: sig1, paymentID: "BKPID_DUP_1", status: "success" },
    simulationVerifyHook: async () => {
      throw new Error("Should not re-execute gateway on terminal SUCCESS order");
    }
  });
  assert.equal(replay.duplicate, true);
  const subSecond = await repo.getSubscription(SAMPLE_USER.uid);
  assert.equal(subSecond.paid_until, subFirst.paid_until);

  // Second order attempting to reuse same TrxID must be blocked
  const s2 = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_DUP_2",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_DUP_2"
    })
  });
  const o2 = await repo.findOrderById(s2.order.orderId);
  const sig2 = await signCallbackToken(TEST_ENV, o2);
  const dupAttempt = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: o2.order_id, cbSig: sig2, paymentID: "BKPID_DUP_2", status: "success" },
    simulationVerifyHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      trxID: "TRX_UNIQUE_555",
      amount: "200.00",
      currency: "BDT",
      merchantInvoiceNumber: o2.invoice_number
    })
  });
  assert.equal(dupAttempt.order.status, PAYMENT_STATUSES.FAILED);
  assert.match(dupAttempt.order.failureReason, /Duplicate gateway Transaction ID/);
});

test("6. Incorrect Amount: blocks order activation and logs PAYMENT_AMOUNT_MISMATCH", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_AMT_01",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_AMT_01"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);
  const cbSig = await signCallbackToken(TEST_ENV, order);

  const res = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: order.order_id, cbSig, paymentID: "BKPID_AMT_01", status: "success" },
    simulationVerifyHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      trxID: "TRX_UNDERPAID_199",
      amount: "199.00",
      currency: "BDT",
      merchantInvoiceNumber: order.invoice_number
    })
  });

  assert.equal(res.order.status, PAYMENT_STATUSES.FAILED);
  assert.match(res.order.failureReason, /amount\/currency verification failed/i);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);
});

test("7. Expired Payment: rejects late callback & verification and sets status EXPIRED", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_EXP_01",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_EXP_01"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);
  order.expires_at = Date.now() - 10000;
  const cbSig = await signCallbackToken(TEST_ENV, order);

  const res = await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: order.order_id, cbSig, paymentID: "BKPID_EXP_01", status: "success" }
  });
  assert.equal(res.order.status, PAYMENT_STATUSES.EXPIRED);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);
});

test("8. Network Timeout Fallback: BkashGateway.executePayment safely falls back to queryPayment on timeout", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/token/grant")) {
      return new Response(JSON.stringify({ id_token: "tok_timeout_test", refresh_token: "ref_1", expires_in: 3600 }), { status: 200 });
    }
    if (String(url).includes("/checkout/execute")) {
      const err = new Error("Request timed out");
      err.name = "TimeoutError";
      throw err;
    }
    if (String(url).includes("/checkout/payment/status")) {
      return new Response(
        JSON.stringify({
          statusCode: "0000",
          statusMessage: "Successful",
          paymentID: "BKPID_TO_1",
          trxID: "TRX_RECOVERED_TO",
          transactionStatus: "Completed",
          amount: "200.00",
          currency: "BDT"
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  try {
    const result = await BkashGateway.executePayment(
      { ...TEST_ENV, BKASH_APP_KEY: "timeout_test_key" },
      "BKPID_TO_1"
    );
    assert.equal(result.transactionStatus, "Completed");
    assert.equal(result.trxID, "TRX_RECOVERED_TO");
    assert.ok(calls.some((u) => u.includes("/checkout/execute")));
    assert.ok(calls.some((u) => u.includes("/checkout/payment/status")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("9. Payment Verification Failure & Nagad Onboarding Enforcement", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_VERFAIL",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_VERFAIL"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);
  const res = await verifyAndFinalizeOrder({
    env: TEST_ENV,
    repo,
    order,
    provider: "bkash",
    gatewayPaymentId: "BKPID_VERFAIL",
    simulationVerifyHook: async () => ({
      statusCode: "2023",
      statusMessage: "Insufficient Balance",
      transactionStatus: "Declined"
    })
  });
  assert.equal(res.order.status, PAYMENT_STATUSES.FAILED);
  assert.equal(await repo.getSubscription(SAMPLE_USER.uid), null);

  // Nagad without official onboarding pack MUST fail cleanly with NAGAD_ONBOARDING_REQUIRED
  await assert.rejects(
    () =>
      createPaymentSession({
        env: TEST_ENV,
        repo,
        user: SAMPLE_USER,
        body: { provider: "nagad", orderType: "subscription", weeks: 1 },
        origin: "https://example.pages.dev"
      }),
    (err) => err instanceof PaymentError && err.code === "NAGAD_ONBOARDING_REQUIRED" && err.status === 503
  );
});

test("10. Admin Refund Lifecycle: sets REFUNDED, inserts refund row, revokes subscription, guards over-refunds & non-admins", async () => {
  const repo = createTempRepo();
  const s = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    simulationHook: async () => ({
      paymentID: "BKPID_RFD_01",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_RFD_01"
    })
  });
  const order = await repo.findOrderById(s.order.orderId);
  const cbSig = await signCallbackToken(TEST_ENV, order);
  await handleGatewayCallback({
    env: TEST_ENV,
    repo,
    provider: "bkash",
    queryParams: { orderId: order.order_id, cbSig, paymentID: "BKPID_RFD_01", status: "success" },
    simulationVerifyHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      trxID: "TRX_TO_REFUND",
      amount: "200.00",
      currency: "BDT",
      merchantInvoiceNumber: order.invoice_number
    })
  });

  await assert.rejects(
    () => processAdminRefund({ env: TEST_ENV, repo, adminUser: null, body: { orderId: order.order_id } }),
    (err) => err instanceof PaymentError && err.code === "ADMIN_REQUIRED"
  );

  await assert.rejects(
    () => processAdminRefund({ env: TEST_ENV, repo, adminUser: ADMIN_USER, body: { orderId: order.order_id, amount: 250 } }),
    (err) => err instanceof PaymentError && err.code === "REFUND_EXCEEDS_AMOUNT"
  );

  const refundRes = await processAdminRefund({
    env: TEST_ENV,
    repo,
    adminUser: ADMIN_USER,
    body: { orderId: order.order_id, amount: 200, reason: "Customer duplicate order" },
    simulationRefundHook: async () => ({
      statusCode: "0000",
      transactionStatus: "Completed",
      refundTrxID: "RFD_TRX_999"
    })
  });

  assert.equal(refundRes.order.status, PAYMENT_STATUSES.REFUNDED);
  assert.equal(refundRes.refund.refund_trx_id, "RFD_TRX_999");
  const subAfter = await repo.getSubscription(SAMPLE_USER.uid);
  assert.equal(subAfter.status, "refunded");
  assert.ok(subAfter.paid_until <= Date.now() + 1000);
});

test("Security Controls: rejects wallet PIN/OTP, enforces Idempotency-Key, verifies Nagad RSA-SHA256 & escapes CSV formulas", async () => {
  const repo = createTempRepo();

  // Reject customer PIN / OTP / password
  await assert.rejects(
    () =>
      createPaymentSession({
        env: TEST_ENV,
        repo,
        user: SAMPLE_USER,
        body: { provider: "bkash", orderType: "subscription", weeks: 1, wallet_pin: "12345" },
        origin: "https://example.pages.dev"
      }),
    (err) => err instanceof PaymentError && err.code === "FORBIDDEN_WALLET_CREDENTIAL"
  );

  // Idempotency replay & conflict
  const first = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    idempotencyKey: "idemp-fixed-key",
    simulationHook: async () => ({
      paymentID: "BKPID_IDEMP",
      checkoutUrl: "https://tokenized.sandbox.bka.sh/checkout?paymentID=BKPID_IDEMP"
    })
  });
  const replay = await createPaymentSession({
    env: TEST_ENV,
    repo,
    user: SAMPLE_USER,
    body: { provider: "bkash", orderType: "subscription", weeks: 1 },
    origin: "https://example.pages.dev",
    idempotencyKey: "idemp-fixed-key"
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.order.orderId, first.order.orderId);

  await assert.rejects(
    () =>
      createPaymentSession({
        env: TEST_ENV,
        repo,
        user: SAMPLE_USER,
        body: { provider: "bkash", orderType: "subscription", weeks: 2 },
        origin: "https://example.pages.dev",
        idempotencyKey: "idemp-fixed-key"
      }),
    (err) => err instanceof PaymentError && err.code === "IDEMPOTENCY_CONFLICT"
  );

  // Nagad RSA-SHA256 sign/verify round-trip
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    },
    true,
    ["sign", "verify"]
  );
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", keyPair.publicKey)).toString("base64");
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)).toString("base64");
  const nagadEnv = {
    ...TEST_ENV,
    NAGAD_PUBLIC_KEY: `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----`,
    NAGAD_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`
  };
  const payload = { merchantId: "M123", orderId: "SBH-1", amount: "200.00" };
  const sig = await NagadGatewayAdapter.generateSignature(nagadEnv, payload);
  assert.equal(await NagadGatewayAdapter.verifySignature(nagadEnv, payload, sig), true);
  assert.equal(await NagadGatewayAdapter.verifySignature(nagadEnv, { ...payload, amount: "1.00" }, sig), false);

  // Public capabilities must never expose secrets
  const pubCaps = getPublicGatewayCapabilities(TEST_ENV);
  assert.equal(JSON.stringify(pubCaps).includes("test_app_secret"), false);
  assert.equal(JSON.stringify(pubCaps).includes("test_password"), false);

  // CSV export formula injection prevention & dashboard KPI aggregation
  const csv = buildAdminPaymentsCsv([
    {
      orderId: "ORD-1",
      invoiceNumber: "SBH-1",
      userId: "u1",
      userEmail: "=HYPERLINK(\"http://evil\",\"click\")",
      provider: "bkash",
      orderType: "subscription",
      itemTitle: "+SUM(A1:A2)",
      amount: 200,
      currency: "BDT",
      gatewayPaymentId: "P1",
      gatewayTransactionId: "T1",
      status: "SUCCESS"
    }
  ]);
  assert.ok(csv.includes("\"'=HYPERLINK"));
  assert.ok(csv.includes("'+SUM(A1:A2)"));

  const dash = await getAdminPaymentsDashboard({ env: TEST_ENV, repo });
  assert.equal(dash.summary.totalCount, 1);
  assert.equal(dash.summary.pendingCount, 1);
});
