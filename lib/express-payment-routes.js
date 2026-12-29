const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

let corePromise = null;
function loadPaymentsCore() {
  if (!corePromise) {
    const coreUrl = new URL("../functions/_lib/payments-core.js", "file://" + __filename.replace(/\\/g, "/")).href;
    corePromise = import(coreUrl);
  }
  return corePromise;
}

class ExpressPaymentRepository {
  constructor(storePath, atomicWriteJsonFn) {
    this.storePath = storePath;
    this.atomicWriteJson = atomicWriteJsonFn;
    this.data = {
      users: [],
      payment_orders: [],
      payment_transactions: [],
      payment_callbacks: [],
      subscriptions: [],
      payment_audit_logs: [],
      refunds: []
    };
    this.load();
  }

  load() {
    if (!fs.existsSync(this.storePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        for (const table of Object.keys(this.data)) {
          if (Array.isArray(parsed[table])) {
            this.data[table] = parsed[table];
          }
        }
      }
    } catch (err) {
      console.warn("Could not load express payment DB:", err?.message || err);
    }
  }

  save() {
    this.atomicWriteJson(this.storePath, this.data);
  }

  async upsertUser(user) {
    const now = Date.now();
    const idx = this.data.users.findIndex((u) => u.uid === user.uid);
    const rec = {
      uid: user.uid,
      email: String(user.email || ""),
      display_name: String(user.name || ""),
      phone: String(user.phone || ""),
      role: user.isAdmin ? "admin" : "user",
      email_verified: user.emailVerified !== false ? 1 : 0,
      created_at: idx >= 0 ? this.data.users[idx].created_at : now,
      updated_at: now
    };
    if (idx >= 0) this.data.users[idx] = rec;
    else this.data.users.push(rec);
    this.save();
    return rec;
  }

  async findOrderById(orderId) {
    return this.data.payment_orders.find((o) => o.order_id === orderId) || null;
  }

  async findOrderByInvoice(invoiceNumber) {
    return this.data.payment_orders.find((o) => o.invoice_number === invoiceNumber) || null;
  }

  async findOrderByGatewayPaymentId(provider, paymentId) {
    if (!paymentId) return null;
    return this.data.payment_orders.find((o) => o.provider === provider && o.gateway_payment_id === paymentId) || null;
  }

  async findOrderByIdempotencyKey(userId, idempotencyKey) {
    if (!idempotencyKey) return null;
    return this.data.payment_orders.find((o) => o.user_id === userId && o.idempotency_key === idempotencyKey) || null;
  }

  async findOrderByGatewayTrxId(provider, trxId) {
    if (!trxId) return null;
    return this.data.payment_orders.find((o) => o.provider === provider && o.gateway_transaction_id === trxId) || null;
  }

  async createOrder(order) {
    if (this.data.payment_orders.some((o) => o.order_id === order.order_id || o.invoice_number === order.invoice_number)) {
      throw new Error("Duplicate order_id or invoice_number.");
    }
    if (
      order.idempotency_key &&
      this.data.payment_orders.some((o) => o.user_id === order.user_id && o.idempotency_key === order.idempotency_key)
    ) {
      throw new Error("Duplicate idempotency_key.");
    }
    const copy = { ...order };
    this.data.payment_orders.unshift(copy);
    if (this.data.payment_orders.length > 5000) {
      this.data.payment_orders = this.data.payment_orders.slice(0, 5000);
    }
    this.save();
    return copy;
  }

  async updateOrder(orderId, fields) {
    const idx = this.data.payment_orders.findIndex((o) => o.order_id === orderId);
    if (idx < 0) return null;
    if (fields.gateway_transaction_id) {
      const targetProvider = this.data.payment_orders[idx].provider;
      const conflict = this.data.payment_orders.find(
        (o) => o.order_id !== orderId && o.provider === targetProvider && o.gateway_transaction_id === fields.gateway_transaction_id
      );
      if (conflict) {
        throw new Error("Unique constraint violation on (provider, gateway_transaction_id).");
      }
    }
    this.data.payment_orders[idx] = { ...this.data.payment_orders[idx], ...fields };
    this.save();
    return this.data.payment_orders[idx];
  }

  async createTransaction(tx) {
    if (tx.gateway_transaction_id) {
      const conflict = this.data.payment_transactions.find(
        (t) => t.provider === tx.provider && t.gateway_transaction_id === tx.gateway_transaction_id
      );
      if (conflict) {
        throw new Error("Unique constraint violation on transaction trxID.");
      }
    }
    this.data.payment_transactions.unshift({ ...tx });
    if (this.data.payment_transactions.length > 5000) {
      this.data.payment_transactions = this.data.payment_transactions.slice(0, 5000);
    }
    this.save();
  }

  async recordCallback(cb) {
    this.data.payment_callbacks.unshift({
      ...cb,
      signature_valid: cb.signature_valid ? 1 : 0,
      processed: cb.processed ? 1 : 0
    });
    if (this.data.payment_callbacks.length > 5000) {
      this.data.payment_callbacks = this.data.payment_callbacks.slice(0, 5000);
    }
    this.save();
  }

  async getSubscription(userId) {
    return this.data.subscriptions.find((s) => s.user_id === userId) || null;
  }

  async upsertSubscription(sub) {
    const idx = this.data.subscriptions.findIndex((s) => s.user_id === sub.user_id);
    const rec = { ...sub };
    if (idx >= 0) this.data.subscriptions[idx] = rec;
    else this.data.subscriptions.push(rec);
    this.save();
    return rec;
  }

  async recordAudit(log) {
    this.data.payment_audit_logs.unshift({
      id: log.id || crypto.randomUUID(),
      order_id: log.order_id || "",
      user_id: log.user_id || "",
      actor: log.actor || "",
      provider: log.provider || "",
      event_type: log.event_type,
      severity: log.severity || "info",
      details: String(log.details || "").slice(0, 1000),
      ip_address: log.ip_address || "",
      created_at: log.created_at || Date.now()
    });
    if (this.data.payment_audit_logs.length > 3000) {
      this.data.payment_audit_logs = this.data.payment_audit_logs.slice(0, 3000);
    }
    this.save();
  }

  async createRefund(refund) {
    this.data.refunds.unshift({ ...refund });
    if (this.data.refunds.length > 2000) {
      this.data.refunds = this.data.refunds.slice(0, 2000);
    }
    this.save();
  }

  async getRefundsForOrder(orderId) {
    return this.data.refunds.filter((r) => r.order_id === orderId);
  }

  async listUserPayments(userId, limit = 25) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
    return this.data.payment_orders
      .filter((o) => o.user_id === userId)
      .sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0))
      .slice(0, safeLimit);
  }

  async listAdminPayments(filters = {}) {
    const q = String(filters.q || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(500, Number(filters.limit) || 200));
    const filtered = this.data.payment_orders
      .filter((o) => {
        if ((filters.provider === "bkash" || filters.provider === "nagad") && o.provider !== filters.provider) return false;
        if (filters.status && o.status !== filters.status) return false;
        if (filters.fromMs && Number(o.created_at) < Number(filters.fromMs)) return false;
        if (filters.toMs && Number(o.created_at) > Number(filters.toMs)) return false;
        if (q) {
          const hay = [o.order_id, o.invoice_number, o.gateway_transaction_id, o.gateway_payment_id, o.user_email, o.item_title]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0))
      .slice(0, limit);

    return {
      orders: filtered,
      summaryRows: this.data.payment_orders.map((o) => ({
        provider: o.provider,
        status: o.status,
        amount: o.amount
      })),
      refunds: this.data.refunds.slice(0, 100),
      auditLogs: this.data.payment_audit_logs.slice(0, 120)
    };
  }
}

function getExpressOrigin(req, getValidatedHost) {
  const proto = String(req.headers["x-forwarded-proto"] || "").includes("https") || req.secure ? "https" : "http";
  const host = getValidatedHost(req);
  return `${proto}://${host}`;
}

function sendPaymentError(res, core, err) {
  if (err && err.name === "PaymentError") {
    return res.status(err.status || 400).json({
      ok: false,
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {})
    });
  }
  console.error("Express payment route error:", err?.message || err);
  return res.status(500).json({ ok: false, error: "Internal payment gateway error.", code: "INTERNAL_ERROR" });
}

function registerDualPaymentRoutes(app, deps) {
  const {
    express,
    STORAGE_DIR,
    atomicWriteJson,
    userFromRequest,
    isAdmin,
    resolveAdminActor,
    requireAdminMiddleware,
    verifyCookieOrigin,
    checkRateLimitBucket,
    getValidatedHost,
    getSubscriptionPlanConfig,
    subscriptionStore,
    saveSubscriptionStore,
    recordAdminAudit,
    getOrCreateUserSubscription
  } = deps;

  const repo = new ExpressPaymentRepository(path.join(STORAGE_DIR, "payments-db.json"), atomicWriteJson);
  const paymentRateMap = new Map();

  function syncLegacySubscriptionOnPayment({ order, weeks, paidUntil }) {
    if (!subscriptionStore?.accounts) return;
    const now = Date.now();
    let acct = subscriptionStore.accounts[order.user_id];
    if (!acct || typeof acct !== "object") {
      acct = {
        uid: order.user_id,
        email: String(order.user_email || ""),
        name: "",
        trialStartedAt: now,
        trialEndsAt: now,
        paidUntil,
        lastPaymentAt: now,
        updatedAt: now
      };
      subscriptionStore.accounts[order.user_id] = acct;
    } else {
      acct.paidUntil = Math.max(Number(acct?.paidUntil) || 0, paidUntil);
      acct.lastPaymentAt = now;
      acct.updatedAt = now;
    }
    if (order.gateway_transaction_id && !subscriptionStore.usedTrxIds.includes(order.gateway_transaction_id)) {
      subscriptionStore.usedTrxIds.push(order.gateway_transaction_id);
    }
    const existingIdx = subscriptionStore.payments.findIndex((p) => p.orderId === order.order_id);
    const legacyEntry = {
      id: order.order_id,
      orderId: order.order_id,
      invoiceNumber: order.invoice_number,
      uid: order.user_id,
      email: String(order.user_email || ""),
      name: acct.name || "",
      method: order.provider,
      senderPhone: "",
      trxId: order.gateway_transaction_id,
      amount: Number(order.amount) || 0,
      weeks,
      months: weeks,
      planType: weeks === 12 ? "yearly" : "monthly",
      paidUntil,
      status: "active",
      gatewayVerified: true,
      createdAt: order.verified_at || now
    };
    if (existingIdx >= 0) subscriptionStore.payments[existingIdx] = legacyEntry;
    else subscriptionStore.payments.unshift(legacyEntry);
    saveSubscriptionStore();
    recordAdminAudit(
      "GATEWAY_PAYMENT_VERIFIED",
      order.user_email || order.user_id,
      `${order.provider.toUpperCase()} ৳${order.amount} BDT Invoice:${order.invoice_number} TrxID:${order.gateway_transaction_id}`
    );
  }

  app.get("/api/payments/config", async (_req, res) => {
    try {
      const core = await loadPaymentsCore();
      res.setHeader("cache-control", "no-store");
      res.json({ ok: true, ...core.getPublicGatewayCapabilities(process.env, getSubscriptionPlanConfig()) });
    } catch (err) {
      sendPaymentError(res, null, err);
    }
  });

  app.get("/api/payments/my", async (req, res) => {
    try {
      const core = await loadPaymentsCore();
      const user = await userFromRequest(req);
      if (!user || !user.uid || user.uid === "local-workspace") {
        return res.status(401).json({ ok: false, error: "Authentication required.", code: "AUTH_REQUIRED" });
      }
      const orders = await repo.listUserPayments(user.uid, 30);
      const sub = await repo.getSubscription(user.uid);
      res.setHeader("cache-control", "no-store");
      res.json({ ok: true, orders: orders.map(core.formatReceipt), subscription: sub });
    } catch (err) {
      sendPaymentError(res, null, err);
    }
  });

  async function handleCreatePaymentRoute(req, res, forcedProvider = "") {
    const core = await loadPaymentsCore();
    try {
      if (!verifyCookieOrigin(req)) {
        return res.status(403).json({ ok: false, error: "Cross-origin request rejected.", code: "ORIGIN_REJECTED" });
      }
      if (!checkRateLimitBucket(paymentRateMap, req, 20, 5 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: "অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।", code: "RATE_LIMITED" });
      }
      const origin = getExpressOrigin(req, getValidatedHost);
      core.assertHttpsRequestOrLocal(`${origin}${req.originalUrl}`, req.headers, process.env);

      const user = await userFromRequest(req);
      if (!user || !user.uid || user.uid === "local-workspace") {
        return res.status(401).json({ ok: false, error: "পেমেন্ট শুরু করতে আগে লগইন করুন।", code: "AUTH_REQUIRED" });
      }
      const enrichedUser = {
        ...user,
        isAdmin: Boolean(isAdmin(user))
      };
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const idempotencyKey = String(req.headers["idempotency-key"] || body.idempotencyKey || "").trim();
      const ip = String(req.ip || req.socket?.remoteAddress || "unknown");

      const result = await core.createPaymentSession({
        env: process.env,
        repo,
        user: enrichedUser,
        body: { ...body, provider: forcedProvider || body.provider || body.method },
        origin,
        idempotencyKey,
        ip,
        planConfig: getSubscriptionPlanConfig()
      });

      res.status(result.idempotentReplay ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      sendPaymentError(res, core, err);
    }
  }

  app.post("/api/payments/create", express.json({ limit: "24kb" }), (req, res) => handleCreatePaymentRoute(req, res, ""));
  app.post("/api/payments/bkash/create", express.json({ limit: "24kb" }), (req, res) => handleCreatePaymentRoute(req, res, "bkash"));
  app.post("/api/payments/nagad/create", express.json({ limit: "24kb" }), (req, res) => handleCreatePaymentRoute(req, res, "nagad"));

  async function handleExpressCallback(req, res, provider) {
    const core = await loadPaymentsCore();
    const origin = getExpressOrigin(req, getValidatedHost);
    const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
    const queryParams = { ...(req.query || {}), ...(req.body && typeof req.body === "object" ? req.body : {}) };
    try {
      const result = await core.handleGatewayCallback({
        env: process.env,
        repo,
        provider,
        queryParams,
        ip,
        onSubscriptionActivated: syncLegacySubscriptionOnPayment
      });
      return res.redirect(
        302,
        `${origin}/#payment-result?orderId=${encodeURIComponent(result.order.orderId)}&provider=${encodeURIComponent(provider)}`
      );
    } catch (err) {
      const code = err?.code || "CALLBACK_FAILED";
      const oid = core.sanitizeIdParam(queryParams.orderId || "", 96);
      return res.redirect(
        302,
        `${origin}/#payment-result?orderId=${encodeURIComponent(oid)}&provider=${encodeURIComponent(provider)}&error=${encodeURIComponent(code)}`
      );
    }
  }

  app.get("/api/payments/bkash/callback", (req, res) => handleExpressCallback(req, res, "bkash"));
  app.get("/api/payments/nagad/callback", (req, res) => handleExpressCallback(req, res, "nagad"));
  app.post("/api/payments/nagad/callback", express.json({ limit: "24kb" }), (req, res) => handleExpressCallback(req, res, "nagad"));

  app.post("/api/payments/verify", express.json({ limit: "16kb" }), async (req, res) => {
    const core = await loadPaymentsCore();
    try {
      if (!verifyCookieOrigin(req)) {
        return res.status(403).json({ ok: false, error: "Cross-origin request rejected.", code: "ORIGIN_REJECTED" });
      }
      if (!checkRateLimitBucket(paymentRateMap, req, 25, 5 * 60 * 1000)) {
        return res.status(429).json({ ok: false, error: "Rate limit exceeded.", code: "RATE_LIMITED" });
      }
      const user = await userFromRequest(req);
      const adminActor = await resolveAdminActor(req, { requireStepUp: false });
      if ((!user || !user.uid || user.uid === "local-workspace") && !adminActor) {
        return res.status(401).json({ ok: false, error: "Authentication required.", code: "AUTH_REQUIRED" });
      }
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const orderId = core.sanitizeIdParam(body.orderId || body.order_id || "", 96);
      const invoice = core.sanitizeIdParam(body.invoiceNumber || "", 96);
      const order = orderId
        ? await repo.findOrderById(orderId)
        : invoice
          ? await repo.findOrderByInvoice(invoice)
          : null;
      if (!order) {
        return res.status(404).json({ ok: false, error: "Order not found.", code: "ORDER_NOT_FOUND" });
      }
      const isUserAdmin = Boolean(adminActor || isAdmin(user));
      if (!isUserAdmin && order.user_id !== user?.uid) {
        return res.status(403).json({ ok: false, error: "Forbidden.", code: "FORBIDDEN" });
      }
      const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
      const result = await core.verifyAndFinalizeOrder({
        env: process.env,
        repo,
        order,
        provider: order.provider,
        gatewayPaymentId: core.sanitizeIdParam(body.paymentID || "", 128) || order.gateway_payment_id,
        actor: user?.email || adminActor?.actor || user?.uid,
        ip,
        onSubscriptionActivated: syncLegacySubscriptionOnPayment
      });
      const updatedSub = user ? getOrCreateUserSubscription(user, isUserAdmin) : null;
      res.json({ ok: true, ...result, ...(updatedSub ? { subscription: updatedSub } : {}) });
    } catch (err) {
      sendPaymentError(res, core, err);
    }
  });

  app.get("/api/payments/status/:orderId", async (req, res) => {
    const core = await loadPaymentsCore();
    try {
      const user = await userFromRequest(req);
      const adminActor = await resolveAdminActor(req, { requireStepUp: false });
      if ((!user || !user.uid || user.uid === "local-workspace") && !adminActor) {
        return res.status(401).json({ ok: false, error: "Authentication required.", code: "AUTH_REQUIRED" });
      }
      const orderId = core.sanitizeIdParam(req.params.orderId || "", 96);
      if (!orderId) {
        return res.status(400).json({ ok: false, error: "Invalid order ID.", code: "INVALID_ORDER_ID" });
      }
      const order = await repo.findOrderById(orderId);
      if (!order) {
        return res.status(404).json({ ok: false, error: "Order not found.", code: "ORDER_NOT_FOUND" });
      }
      const isUserAdmin = Boolean(adminActor || isAdmin(user));
      if (!isUserAdmin && order.user_id !== user?.uid) {
        return res.status(403).json({ ok: false, error: "Forbidden.", code: "FORBIDDEN" });
      }
      res.setHeader("cache-control", "no-store");
      res.json({ ok: true, order: core.formatReceipt(order) });
    } catch (err) {
      sendPaymentError(res, core, err);
    }
  });

  app.post("/api/payments/refund", requireAdminMiddleware, express.json({ limit: "16kb" }), async (req, res) => {
    const core = await loadPaymentsCore();
    try {
      const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
      const adminUser = {
        uid: req.adminAuth?.actor || "admin",
        email: req.adminAuth?.actor || "admin",
        isAdmin: true
      };
      const result = await core.processAdminRefund({
        env: process.env,
        repo,
        adminUser,
        body: req.body || {},
        ip
      });
      if (result.order?.orderType === "subscription" && subscriptionStore?.accounts?.[result.order.userId]) {
        subscriptionStore.accounts[result.order.userId].paidUntil = Date.now();
        const payRow = subscriptionStore.payments.find((p) => p.orderId === result.order.orderId);
        if (payRow) payRow.status = "refunded";
        saveSubscriptionStore();
      }
      recordAdminAudit(
        "PAYMENT_REFUNDED",
        adminUser.email,
        `Refunded ৳${result.refund.amount} (${result.refund.provider.toUpperCase()}) Order:${result.order.invoiceNumber}`
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      sendPaymentError(res, core, err);
    }
  });

  app.get("/api/admin/payments", requireAdminMiddleware, async (req, res) => {
    const core = await loadPaymentsCore();
    try {
      const provider = String(req.query.provider || "").trim().toLowerCase();
      const rawStatus = String(req.query.status || "").trim().toUpperCase();
      const status = core.PAYMENT_STATUSES[rawStatus] ? rawStatus : "";
      const q = String(req.query.q || "").trim().slice(0, 100);
      const fromParam = req.query.from ? String(req.query.from) : "";
      const toParam = req.query.to ? String(req.query.to) : "";
      const fromMs = fromParam ? Date.parse(fromParam) : 0;
      const toMs = toParam ? Date.parse(toParam) + 86399999 : 0;
      const format = String(req.query.format || "").trim().toLowerCase();

      const dashboard = await core.getAdminPaymentsDashboard({
        env: process.env,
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
        const csv = core.buildAdminPaymentsCsv(dashboard.orders);
        res.setHeader("content-type", "text/csv; charset=utf-8");
        res.setHeader("content-disposition", `attachment; filename="payments-export-${new Date().toISOString().slice(0, 10)}.csv"`);
        res.setHeader("cache-control", "no-store");
        return res.send(csv);
      }

      res.setHeader("cache-control", "no-store");
      res.json({ ok: true, ...dashboard });
    } catch (err) {
      sendPaymentError(res, core, err);
    }
  });

  return { repo, loadPaymentsCore, ExpressPaymentRepository };
}

module.exports = { registerDualPaymentRoutes, ExpressPaymentRepository, loadPaymentsCore };
