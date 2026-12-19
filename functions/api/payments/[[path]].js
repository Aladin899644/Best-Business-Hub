import {
  D1PaymentRepository,
  PaymentError,
  assertHttpsRequestOrLocal,
  createPaymentSession,
  formatReceipt,
  getPublicGatewayCapabilities,
  handleGatewayCallback,
  jsonResponse,
  processAdminRefund,
  sanitizeIdParam,
  verifyAndFinalizeOrder
} from "../../_lib/payments-core.js";
import {
  checkWorkerRateLimit,
  getClientIpFromRequest,
  isSameOriginOrAllowedMutation,
  verifyFirebaseUserFromRequest
} from "../../_lib/cf-auth.js";

function handlePaymentError(err) {
  if (err instanceof PaymentError) {
    return jsonResponse(
      {
        ok: false,
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {})
      },
      err.status || 400
    );
  }
  console.error("Payment endpoint unexpected error:", err?.message || err);
  return jsonResponse({ ok: false, error: "Internal payment service error.", code: "INTERNAL_ERROR" }, 500);
}

export async function onRequest({ request, env }) {
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    assertHttpsRequestOrLocal(request.url, request.headers, env);

    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    // Path after /api/payments/
    const subPath = parts.slice(2).join("/");
    const ip = getClientIpFromRequest(request);

    if (!env?.DB || typeof env.DB.prepare !== "function") {
      return jsonResponse(
        {
          ok: false,
          error: "Cloudflare D1 database binding (DB) is not configured yet.",
          code: "D1_NOT_CONFIGURED"
        },
        503
      );
    }

    const repo = new D1PaymentRepository(env.DB);

    // 1. Public gateway readiness & plan config (never returns secrets)
    if (subPath === "config" && request.method === "GET") {
      return jsonResponse({ ok: true, ...getPublicGatewayCapabilities(env) });
    }

    // 2. Gateway Redirect Callbacks (browser redirects back from bKash / Nagad)
    if ((subPath === "bkash/callback" || subPath === "nagad/callback") && (request.method === "GET" || request.method === "POST")) {
      if (!checkWorkerRateLimit(`cb:${ip}`, 40, 5 * 60 * 1000)) {
        return jsonResponse({ ok: false, error: "Too many callback requests." }, 429);
      }
      const provider = subPath.startsWith("bkash") ? "bkash" : "nagad";
      const queryParams = Object.fromEntries(url.searchParams.entries());
      if (request.method === "POST") {
        const bodyParams = await request.json().catch(() => ({}));
        Object.assign(queryParams, bodyParams);
      }
      try {
        const result = await handleGatewayCallback({ env, repo, provider, queryParams, ip });
        const redirectTarget = new URL(url.origin);
        redirectTarget.hash = `#payment-result?orderId=${encodeURIComponent(result.order.orderId)}&provider=${encodeURIComponent(provider)}`;
        return Response.redirect(redirectTarget.toString(), 302);
      } catch (err) {
        const errCode = err instanceof PaymentError ? err.code : "CALLBACK_FAILED";
        const orderId = sanitizeIdParam(queryParams.orderId || "", 96);
        const redirectTarget = new URL(url.origin);
        redirectTarget.hash = `#payment-result?orderId=${encodeURIComponent(orderId)}&provider=${encodeURIComponent(provider)}&error=${encodeURIComponent(errCode)}`;
        return Response.redirect(redirectTarget.toString(), 302);
      }
    }

    // All remaining payment routes require authenticated Firebase user + same-origin check on mutations
    if (request.method !== "GET" && !isSameOriginOrAllowedMutation(request)) {
      return jsonResponse({ ok: false, error: "Cross-origin request rejected.", code: "ORIGIN_REJECTED" }, 403);
    }

    const user = await verifyFirebaseUserFromRequest(request, env);
    if (!user) {
      return jsonResponse({ ok: false, error: "Authentication required (valid Firebase ID token).", code: "AUTH_REQUIRED" }, 401);
    }

    // 3. List user's own payment orders / receipts
    if (subPath === "my" && request.method === "GET") {
      const orders = await repo.listUserPayments(user.uid, 30);
      const sub = await repo.getSubscription(user.uid);
      return jsonResponse({
        ok: true,
        orders: orders.map(formatReceipt),
        subscription: sub || null
      });
    }

    // 4. Create Payment Session (/api/payments/create | /bkash/create | /nagad/create)
    if (
      request.method === "POST" &&
      (subPath === "create" || subPath === "bkash/create" || subPath === "nagad/create")
    ) {
      if (!checkWorkerRateLimit(`create:${user.uid}:${ip}`, 20, 5 * 60 * 1000)) {
        return jsonResponse({ ok: false, error: "Rate limit exceeded. Try again shortly.", code: "RATE_LIMITED" }, 429);
      }
      const body = await request.json().catch(() => ({}));
      const forcedProvider = subPath === "bkash/create" ? "bkash" : subPath === "nagad/create" ? "nagad" : body.provider;
      const idempotencyKey = request.headers.get("idempotency-key") || body.idempotencyKey || "";
      const session = await createPaymentSession({
        env,
        repo,
        user,
        body: { ...body, provider: forcedProvider },
        origin: url.origin,
        idempotencyKey,
        ip
      });
      return jsonResponse({ ok: true, ...session }, session.idempotentReplay ? 200 : 201);
    }

    // 5. Server-side Verification (/api/payments/verify)
    if (subPath === "verify" && request.method === "POST") {
      if (!checkWorkerRateLimit(`verify:${user.uid}:${ip}`, 25, 5 * 60 * 1000)) {
        return jsonResponse({ ok: false, error: "Rate limit exceeded.", code: "RATE_LIMITED" }, 429);
      }
      const body = await request.json().catch(() => ({}));
      const orderId = sanitizeIdParam(body.orderId || body.order_id || "", 96);
      const invoice = sanitizeIdParam(body.invoiceNumber || "", 96);
      const order = orderId
        ? await repo.findOrderById(orderId)
        : invoice
          ? await repo.findOrderByInvoice(invoice)
          : null;
      if (!order) {
        return jsonResponse({ ok: false, error: "Order not found.", code: "ORDER_NOT_FOUND" }, 404);
      }
      if (order.user_id !== user.uid && !user.isAdmin) {
        return jsonResponse({ ok: false, error: "Forbidden.", code: "FORBIDDEN" }, 403);
      }
      const result = await verifyAndFinalizeOrder({
        env,
        repo,
        order,
        provider: order.provider,
        gatewayPaymentId: sanitizeIdParam(body.paymentID || "", 128) || order.gateway_payment_id,
        actor: user.email || user.uid,
        ip
      });
      return jsonResponse({ ok: true, ...result });
    }

    // 6. Order Status & Receipt Lookup (GET /api/payments/status/:orderId)
    if (subPath.startsWith("status/") && request.method === "GET") {
      const orderId = sanitizeIdParam(subPath.slice(7), 96);
      if (!orderId) {
        return jsonResponse({ ok: false, error: "Invalid order ID.", code: "INVALID_ORDER_ID" }, 400);
      }
      const order = await repo.findOrderById(orderId);
      if (!order) {
        return jsonResponse({ ok: false, error: "Order not found.", code: "ORDER_NOT_FOUND" }, 404);
      }
      if (order.user_id !== user.uid && !user.isAdmin) {
        return jsonResponse({ ok: false, error: "Forbidden.", code: "FORBIDDEN" }, 403);
      }
      return jsonResponse({ ok: true, order: formatReceipt(order) });
    }

    // 7. Admin-Only Refund (POST /api/payments/refund)
    if (subPath === "refund" && request.method === "POST") {
      if (!user.isAdmin) {
        return jsonResponse({ ok: false, error: "Administrator access required.", code: "ADMIN_REQUIRED" }, 403);
      }
      if (!checkWorkerRateLimit(`refund:${user.uid}:${ip}`, 15, 5 * 60 * 1000)) {
        return jsonResponse({ ok: false, error: "Rate limit exceeded.", code: "RATE_LIMITED" }, 429);
      }
      const body = await request.json().catch(() => ({}));
      const result = await processAdminRefund({ env, repo, adminUser: user, body, ip });
      return jsonResponse({ ok: true, ...result });
    }

    return jsonResponse({ ok: false, error: "Payment route not found.", code: "NOT_FOUND" }, 404);
  } catch (err) {
    return handlePaymentError(err);
  }
}
