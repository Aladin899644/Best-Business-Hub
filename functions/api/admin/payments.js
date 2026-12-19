import {
  D1PaymentRepository,
  PAYMENT_STATUSES,
  PaymentError,
  assertHttpsRequestOrLocal,
  buildAdminPaymentsCsv,
  getAdminPaymentsDashboard,
  jsonResponse
} from "../../_lib/payments-core.js";
import { verifyFirebaseUserFromRequest } from "../../_lib/cf-auth.js";

export async function onRequestGet({ request, env }) {
  try {
    assertHttpsRequestOrLocal(request.url, request.headers, env);

    if (!env?.DB || typeof env.DB.prepare !== "function") {
      return jsonResponse(
        { ok: false, error: "Cloudflare D1 binding (DB) is not configured.", code: "D1_NOT_CONFIGURED" },
        503
      );
    }

    const user = await verifyFirebaseUserFromRequest(request, env);
    if (!user || !user.isAdmin) {
      return jsonResponse({ ok: false, error: "Administrator authorization required.", code: "ADMIN_REQUIRED" }, 403);
    }

    const url = new URL(request.url);
    const provider = String(url.searchParams.get("provider") || "").trim().toLowerCase();
    const rawStatus = String(url.searchParams.get("status") || "").trim().toUpperCase();
    const status = PAYMENT_STATUSES[rawStatus] ? rawStatus : "";
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 100);
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const fromMs = fromParam ? Date.parse(fromParam) : 0;
    const toMs = toParam ? Date.parse(toParam) + 86399999 : 0;
    const format = String(url.searchParams.get("format") || "").trim().toLowerCase();

    const repo = new D1PaymentRepository(env.DB);
    const dashboard = await getAdminPaymentsDashboard({
      env,
      repo,
      filters: {
        provider,
        status,
        q,
        fromMs: Number.isFinite(fromMs) && fromMs > 0 ? fromMs : 0,
        toMs: Number.isFinite(toMs) && toMs > 0 ? toMs : 0,
        limit: 300
      }
    });

    if (format === "csv") {
      const csv = buildAdminPaymentsCsv(dashboard.orders);
      return new Response(csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="payments-export-${new Date().toISOString().slice(0, 10)}.csv"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      });
    }

    return jsonResponse({ ok: true, ...dashboard });
  } catch (err) {
    if (err instanceof PaymentError) {
      return jsonResponse({ ok: false, error: err.message, code: err.code }, err.status || 400);
    }
    console.error("Admin payments endpoint error:", err?.message || err);
    return jsonResponse({ ok: false, error: "Failed to load admin payments.", code: "INTERNAL_ERROR" }, 500);
  }
}
