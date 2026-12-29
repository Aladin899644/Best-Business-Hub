// Frontend Dual Bangladesh Mobile Payment Gateway Controller (bKash & Nagad - BDT)
(() => {
  const esc = (v) =>
    String(v === null || v === undefined ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmtBdt = (amt) => {
    const n = Number(amt) || 0;
    return `৳${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  };

  const fmtDate = (ts) => {
    if (!ts) return "-";
    try {
      return new Date(Number(ts)).toLocaleString("en-GB", {
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return String(ts);
    }
  };

  const $id = (id) => document.getElementById(id);

  let hostBridge = null;
  let gatewayConfig = null;
  let currentCheckoutContext = {
    mode: "gateway", // "gateway" | "manual"
    orderType: "subscription",
    itemTitle: "Sera Business Hub Pro",
    amount: 200,
    weeks: 1,
    quantity: 1,
    sourceRefId: "",
    idempotencyKey: ""
  };
  let adminFilterState = {
    provider: "",
    status: "",
    from: "",
    to: "",
    q: ""
  };
  let lastReceiptOrder = null;
  let pendingRefundOrder = null;

  function makeIdempotencyKey() {
    if (window.crypto?.randomUUID) return `idemp_${window.crypto.randomUUID()}`;
    return `idemp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  async function authHeaders(extra = {}) {
    if (hostBridge?.getAuthHeaders) {
      return hostBridge.getAuthHeaders(extra);
    }
    return { ...extra };
  }

  async function adminHeaders(extra = {}) {
    if (hostBridge?.getAdminHeaders) {
      return hostBridge.getAdminHeaders(extra);
    }
    return authHeaders({ "x-requested-with": "fetch", ...extra });
  }

  function getSelectedProvider() {
    return hostBridge?.getSelectedSubMethod?.() === "nagad" ? "nagad" : "bkash";
  }

  async function loadGatewayConfig(force = false) {
    if (gatewayConfig && !force) return gatewayConfig;
    try {
      const res = await fetch("/api/payments/config", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        gatewayConfig = data;
      }
    } catch {}
    return gatewayConfig;
  }

  function renderGatewaySummary() {
    const provider = getSelectedProvider();
    const weeksSel = $id("pg-weeks-select");
    const weeklyPrice = Number(hostBridge?.getSubscriptionState?.()?.plan?.monthlyPrice || hostBridge?.getSubscriptionState?.()?.plan?.weeklyPrice) || 200;
    const yearlyPrice = Number(hostBridge?.getSubscriptionState?.()?.plan?.yearlyPrice) || 2000;

    if (currentCheckoutContext.orderType === "subscription") {
      const selectedPlan = weeksSel?.value || "1";
      const weeks = selectedPlan === "yearly" ? 12 : Math.max(1, Number(selectedPlan) || 1);
      currentCheckoutContext.weeks = weeks;
      currentCheckoutContext.planType = selectedPlan === "yearly" || weeks === 12 ? "yearly" : "monthly";
      currentCheckoutContext.amount = currentCheckoutContext.planType === "yearly" ? yearlyPrice : weeklyPrice * weeks;
      currentCheckoutContext.itemTitle = currentCheckoutContext.planType === "yearly" ? "Sera Business Hub Pro (Yearly, 2 months free)" : `Sera Business Hub Pro (${weeks} Month${weeks > 1 ? "s" : ""})`;
      if (weeksSel?.parentElement) weeksSel.parentElement.hidden = false;
      if (weeksSel) {
        const cur = weeksSel.value || "1";
        weeksSel.replaceChildren();
        [1, 2, 3, 6].forEach((w) => {
          const opt = document.createElement("option");
          opt.value = String(w);
          opt.textContent = `${w} মাস (${w * 30} দিন) — ${fmtBdt(w * weeklyPrice)}`;
          weeksSel.appendChild(opt);
        });
        const yearlyOpt = document.createElement("option");
        yearlyOpt.value = "yearly";
        yearlyOpt.textContent = `বার্ষিক — ১২ মাস (৩৬০ দিন) — ${fmtBdt(yearlyPrice)} (২ মাস ফ্রি)`;
        weeksSel.appendChild(yearlyOpt);
        if (["1", "2", "3", "6", "yearly"].includes(cur)) weeksSel.value = cur;
      }
    } else if (weeksSel?.parentElement) {
      weeksSel.parentElement.hidden = true;
    }

    if ($id("pg-summary-item")) $id("pg-summary-item").textContent = currentCheckoutContext.itemTitle;
    if ($id("pg-summary-provider")) {
      $id("pg-summary-provider").textContent =
        provider === "nagad" ? "Nagad Merchant Gateway (BDT)" : "bKash Tokenized Checkout (BDT)";
    }
    if ($id("pg-summary-amount")) {
      $id("pg-summary-amount").textContent = `৳${Number(currentCheckoutContext.amount || 0).toFixed(2)}`;
    }

    const readyEl = $id("pg-summary-readiness");
    if (readyEl) {
      const gw = gatewayConfig?.gateways?.[provider];
      if (!gw) {
        readyEl.textContent = "Checking gateway credentials...";
        readyEl.className = "pg-readiness-text";
      } else if (gw.configured) {
        readyEl.textContent = gw.sandbox ? "Sandbox Merchant Ready" : "Live Production Merchant Ready";
        readyEl.className = "pg-readiness-text is-ready";
      } else if (gw.readyForLiveCheckout) {
        readyEl.textContent = "Sandbox Simulation Ready (Non-Production)";
        readyEl.className = "pg-readiness-text is-ready";
      } else {
        readyEl.textContent =
          provider === "nagad"
            ? "Requires Nagad Onboarding Spec & RSA Keys"
            : "Requires Merchant API Credentials (BKASH_*)";
        readyEl.className = "pg-readiness-text is-pending";
      }
    }
  }

  function setCheckoutMode(mode) {
    currentCheckoutContext.mode = mode === "manual" ? "manual" : "gateway";
    const isGw = currentCheckoutContext.mode === "gateway";
    $id("pg-mode-gateway-btn")?.classList.toggle("active", isGw);
    $id("pg-mode-manual-btn")?.classList.toggle("active", !isGw);
    if ($id("pg-official-checkout-pane")) $id("pg-official-checkout-pane").hidden = !isGw;
    if ($id("pg-manual-checkout-pane")) $id("pg-manual-checkout-pane").hidden = isGw;
    renderGatewaySummary();
  }

  function setCheckoutProcessing(on, msg = "Connecting to official merchant gateway...") {
    const box = $id("pg-processing-box");
    const txt = $id("pg-processing-text");
    const btn = $id("pg-official-pay-btn");
    if (box) box.hidden = !on;
    if (txt) txt.textContent = msg;
    if (btn) btn.disabled = Boolean(on);
  }

  function setCheckoutError(msg) {
    const el = $id("pg-checkout-error");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
  }

  async function startOfficialCheckout() {
    setCheckoutError("");
    const user = hostBridge?.getUser?.();
    if (!user) {
      hostBridge?.showToast?.("পেমেন্ট শুরু করতে আগে লগইন করুন।", "warning");
      hostBridge?.closeSubPayModal?.();
      hostBridge?.openAuthModal?.("login");
      return;
    }

    const provider = getSelectedProvider();
    const endpoint = provider === "nagad" ? "/api/payments/nagad/create" : "/api/payments/bkash/create";
    if (!currentCheckoutContext.idempotencyKey) {
      currentCheckoutContext.idempotencyKey = makeIdempotencyKey();
    }

    setCheckoutProcessing(
      true,
      provider === "nagad"
        ? "Initializing Nagad secure merchant session..."
        : "Generating bKash Tokenized Checkout session..."
    );

    try {
      const payload = {
        provider,
        orderType: currentCheckoutContext.orderType,
        itemTitle: currentCheckoutContext.itemTitle,
        quantity: currentCheckoutContext.quantity || 1,
        amount: currentCheckoutContext.amount,
        weeks: currentCheckoutContext.weeks || 1,
        planType: currentCheckoutContext.planType || "monthly",
        sourceRefId: currentCheckoutContext.sourceRefId || ""
      };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: await authHeaders({
          "content-type": "application/json",
          "idempotency-key": currentCheckoutContext.idempotencyKey
        }),
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.checkoutUrl) {
        currentCheckoutContext.idempotencyKey = "";
        let extra = "";
        if (data?.details?.missingCredentials?.length) {
          extra = ` Required Secrets: ${data.details.missingCredentials.join(", ")}.`;
        }
        throw new Error((data?.error || "Could not create official payment session.") + extra);
      }

      setCheckoutProcessing(true, "Redirecting safely to official merchant checkout...");
      currentCheckoutContext.idempotencyKey = "";
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      setCheckoutProcessing(false);
      setCheckoutError(err?.message || "Gateway session creation failed.");
    }
  }

  function buildReceiptHtml(order) {
    const status = String(order.status || "UNKNOWN");
    const statusLabel = status === "SUCCESS" ? "PAID & VERIFIED" : status;
    const shop = hostBridge?.getBusinessName?.() || "Sera Business Hub";
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Payment Receipt - ${esc(order.invoiceNumber)}</title>
<style>
  body { font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif; background:#f8fafc; color:#0f172a; margin:0; padding:32px; }
  .sheet { max-width:640px; margin:0 auto; background:#fff; border:1px solid #e2e8f0; border-radius:12px; padding:28px; }
  .head { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:1px solid #e2e8f0; padding-bottom:16px; margin-bottom:18px; }
  h1 { margin:0; font-size:20px; }
  .meta { color:#475569; font-size:13px; margin-top:4px; }
  .badge { font-weight:700; font-size:12px; padding:5px 10px; border-radius:6px; background:${status === "SUCCESS" ? "#dcfce7" : "#fee2e2"}; color:${status === "SUCCESS" ? "#166534" : "#991b1b"}; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  td { padding:9px 4px; border-bottom:1px solid #f1f5f9; }
  td:last-child { text-align:right; font-weight:600; font-variant-numeric:tabular-nums; }
  .total td { border-top:2px solid #0f172a; border-bottom:0; font-size:17px; font-weight:700; padding-top:14px; }
  .foot { margin-top:20px; font-size:12px; color:#64748b; text-align:center; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div>
        <h1>${esc(shop)}</h1>
        <div class="meta">Official Gateway Payment Receipt · Invoice #${esc(order.invoiceNumber)}</div>
      </div>
      <span class="badge">${esc(statusLabel)}</span>
    </div>
    <table>
      <tr><td>Order ID</td><td>${esc(order.orderId)}</td></tr>
      <tr><td>Invoice Number</td><td>${esc(order.invoiceNumber)}</td></tr>
      <tr><td>Customer</td><td>${esc(order.userEmail || order.userId)}</td></tr>
      <tr><td>Payment Gateway</td><td>${esc(String(order.provider || "").toUpperCase())} Merchant</td></tr>
      <tr><td>Gateway TrxID</td><td>${esc(order.gatewayTransactionId || "N/A")}</td></tr>
      <tr><td>Item / Plan</td><td>${esc(order.itemTitle)}</td></tr>
      <tr><td>Currency</td><td>${esc(order.currency || "BDT")}</td></tr>
      <tr><td>Created At</td><td>${esc(fmtDate(order.createdAt))}</td></tr>
      <tr><td>Verified At</td><td>${esc(order.verifiedAt ? fmtDate(order.verifiedAt) : "Not Verified")}</td></tr>
      <tr class="total"><td>Total Amount</td><td>BDT ${Number(order.amount || 0).toFixed(2)}</td></tr>
    </table>
    <div class="foot">Verified authoritatively by backend gateway verification engine. PIN/OTP/wallet passwords are never stored.</div>
  </div>
</body>
</html>`;
  }

  function downloadReceiptHtml(order) {
    if (!order) return;
    const html = buildReceiptHtml(order);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SBH-Receipt-${String(order.invoiceNumber || order.orderId || "payment").replace(/[^A-Za-z0-9_-]/g, "")}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function printReceiptViaFrame(order) {
    if (!order) return;
    const html = buildReceiptHtml(order);
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } finally {
          setTimeout(() => iframe.remove(), 2000);
        }
      }, 250);
    }
  }

  function renderReceiptModal(order, extraError = "") {
    const modal = $id("gateway-result-modal");
    const body = $id("pg-result-body");
    const verifyBtn = $id("pg-result-verify-btn");
    const dlBtn = $id("pg-result-download-btn");
    const printBtn = $id("pg-result-print-btn");
    if (!modal || !body) return;

    lastReceiptOrder = order || null;
    if (!order) {
      body.innerHTML = `<div class="pg-result-banner is-failed"><i class="fa-solid fa-circle-xmark"></i><div><strong>Verification Notice</strong><p class="hint" style="margin:4px 0 0">${esc(extraError || "Could not load order details.")}</p></div></div>`;
      if (verifyBtn) verifyBtn.hidden = true;
      if (dlBtn) dlBtn.hidden = true;
      if (printBtn) printBtn.hidden = true;
      modal.style.display = "flex";
      return;
    }

    const st = String(order.status || "UNKNOWN");
    const isSuccess = st === "SUCCESS";
    const isPending = st === "PENDING" || st === "PROCESSING";
    const stateClass = isSuccess ? "is-success" : isPending ? "is-pending" : "is-failed";
    const iconClass = isSuccess ? "fa-circle-check" : isPending ? "fa-hourglass-half" : "fa-circle-xmark";
    const headline = isSuccess
      ? "Payment Verified & Successful"
      : st === "CANCELLED"
        ? "Payment Cancelled"
        : st === "EXPIRED"
          ? "Payment Session Expired"
          : st === "REFUNDED"
            ? "Payment Refunded"
            : isPending
              ? "Awaiting Gateway Verification"
              : "Payment Failed";

    body.innerHTML = `
      <div class="pg-result-banner ${stateClass}">
        <i class="fa-solid ${iconClass}"></i>
        <div>
          <strong>${esc(headline)}</strong>
          <p class="hint" style="margin:3px 0 0">${esc(order.failureReason || extraError || (isSuccess ? "Confirmed directly via official merchant gateway verification." : "Order was NOT activated without backend verification."))}</p>
        </div>
      </div>
      <div class="pg-receipt-table">
        <div><span>Order ID</span><code class="pg-tabular">${esc(order.orderId)}</code></div>
        <div><span>Invoice Number</span><strong class="pg-tabular">${esc(order.invoiceNumber)}</strong></div>
        <div><span>Provider</span><strong>${esc(String(order.provider || "").toUpperCase())} Merchant</strong></div>
        <div><span>Transaction ID</span><code class="pg-tabular">${esc(order.gatewayTransactionId || "N/A")}</code></div>
        <div><span>Item / Plan</span><strong>${esc(order.itemTitle)}</strong></div>
        <div><span>Amount</span><strong class="pg-tabular">৳${Number(order.amount || 0).toFixed(2)} ${esc(order.currency || "BDT")}</strong></div>
        <div><span>Status</span><span class="pg-status-label is-${esc(st.toLowerCase())}">${esc(st)}</span></div>
        <div><span>Verified Time</span><span class="pg-tabular">${esc(order.verifiedAt ? fmtDate(order.verifiedAt) : "Not verified")}</span></div>
      </div>`;

    if (verifyBtn) verifyBtn.hidden = !isPending;
    if (dlBtn) dlBtn.hidden = false;
    if (printBtn) printBtn.hidden = false;
    modal.style.display = "flex";
  }

  async function inspectPaymentResultFromHash() {
    const hash = String(window.location.hash || "");
    if (!hash.startsWith("#payment-result")) return;
    const qIdx = hash.indexOf("?");
    const params = new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : "");
    const orderId = params.get("orderId") || "";
    const errCode = params.get("error") || "";
    if (!orderId) {
      if (errCode) renderReceiptModal(null, `Gateway callback failed (${errCode}).`);
      return;
    }

    try {
      let res = await fetch(`/api/payments/status/${encodeURIComponent(orderId)}`, {
        headers: await authHeaders(),
        cache: "no-store"
      });
      let data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not verify payment status.");
      }
      if (data.order && (data.order.status === "PENDING" || data.order.status === "PROCESSING")) {
        const vRes = await fetch("/api/payments/verify", {
          method: "POST",
          headers: await authHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({ orderId })
        });
        const vData = await vRes.json().catch(() => null);
        if (vRes.ok && vData?.order) {
          data = vData;
        }
      }
      renderReceiptModal(data.order, errCode ? `Callback note: ${errCode}` : "");
      if (data.order?.status === "SUCCESS") {
        hostBridge?.refreshSubscriptionStatus?.();
        hostBridge?.showToast?.("পেমেন্ট সফলভাবে ভেরিফাই হয়েছে!", "success", 4000);
      }
      try {
        history.replaceState(null, "", "#dashboard");
      } catch {}
    } catch (err) {
      renderReceiptModal(null, err?.message || "Sign in to view verified payment receipt.");
    }
  }

  // ---------- Admin Payment Management Dashboard ----------

  function renderAdminReadiness(capabilities) {
    const el = $id("admin-pg-gateway-readiness");
    if (!el || !capabilities?.gateways) return;
    const bk = capabilities.gateways.bkash || {};
    const ng = capabilities.gateways.nagad || {};
    const item = (label, gw) => {
      const ok = Boolean(gw.configured);
      const stateText = ok
        ? gw.sandbox ? "Sandbox Secrets Configured" : "Production Merchant Ready"
        : gw.missingCredentials?.length
          ? `Missing: ${gw.missingCredentials.join(", ")}`
          : "Credentials Required";
      return `<div class="pg-readiness-item">
        <strong>${esc(label)}</strong>
        <span class="pg-status-label ${ok ? "is-success" : "is-pending"}">${esc(ok ? "READY" : "ONBOARDING REQUIRED")}</span>
        <span class="hint" style="margin:0">${esc(stateText)}</span>
      </div>`;
    };
    el.innerHTML = item("bKash Tokenized Checkout (v1.2.0-beta)", bk) + item("Nagad Merchant API (Onboarding Adapter)", ng);
  }

  function renderInlineRefundBox(order) {
    const wrap = $id("admin-pg-orders-list");
    if (!wrap) return;
    $id("pg-inline-refund-box")?.remove();
    const box = document.createElement("form");
    box.id = "pg-inline-refund-box";
    box.className = "pg-inline-refund-box";
    box.innerHTML = `
      <div class="pg-refund-head">
        <strong>Refund Payment · Invoice #${esc(order.invoiceNumber)} (${esc(String(order.provider || "").toUpperCase())})</strong>
        <button type="button" id="pg-refund-cancel" class="small-btn btn-secondary">Cancel</button>
      </div>
      <div class="pg-refund-fields">
        <label>Amount (BDT) <input id="pg-refund-amount" type="number" step="0.01" min="1" max="${esc(String(order.amount))}" value="${esc(String(order.amount))}" required></label>
        <label>Reason <input id="pg-refund-reason" type="text" maxlength="200" value="Admin authorized refund" required></label>
        <button type="submit" id="pg-refund-submit" class="small-btn danger">Confirm Refund</button>
      </div>`;
    wrap.prepend(box);
    box.querySelector("#pg-refund-cancel")?.addEventListener("click", () => box.remove());
    box.addEventListener("submit", async (e) => {
      e.preventDefault();
      const amount = Number($id("pg-refund-amount")?.value);
      const reason = String($id("pg-refund-reason")?.value || "").trim();
      const btn = $id("pg-refund-submit");
      if (btn) btn.disabled = true;
      try {
        const res = await fetch("/api/payments/refund", {
          method: "POST",
          headers: await adminHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({ orderId: order.orderId, amount, reason })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || "Refund failed.");
        hostBridge?.showToast?.("Refund processed successfully.", "success", 3500);
        box.remove();
        loadAdminPaymentsDashboard();
      } catch (err) {
        hostBridge?.showToast?.(err?.message || "Refund error.", "error", 4500);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  async function loadAdminPaymentsDashboard() {
    const ordersEl = $id("admin-pg-orders-list");
    if (!ordersEl) return;
    try {
      const qs = new URLSearchParams();
      if (adminFilterState.provider) qs.set("provider", adminFilterState.provider);
      if (adminFilterState.status) qs.set("status", adminFilterState.status);
      if (adminFilterState.from) qs.set("from", adminFilterState.from);
      if (adminFilterState.to) qs.set("to", adminFilterState.to);
      if (adminFilterState.q) qs.set("q", adminFilterState.q);

      const res = await fetch(`/api/admin/payments?${qs.toString()}`, {
        headers: await adminHeaders(),
        cache: "no-store"
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        ordersEl.innerHTML = `<p class="hint">${esc(data?.error || "Unlock admin panel to inspect gateway transactions.")}</p>`;
        return;
      }

      const sum = data.summary || {};
      if ($id("admin-pg-total")) $id("admin-pg-total").textContent = `${fmtBdt(sum.totalVolume)} (${sum.totalCount || 0})`;
      if ($id("admin-pg-success")) $id("admin-pg-success").textContent = `${fmtBdt(sum.successVolume)} (${sum.successCount || 0})`;
      if ($id("admin-pg-pending")) $id("admin-pg-pending").textContent = String(sum.pendingCount || 0);
      if ($id("admin-pg-failed")) $id("admin-pg-failed").textContent = String(sum.failedCount || 0);

      renderAdminReadiness(data.capabilities);

      const orders = Array.isArray(data.orders) ? data.orders : [];
      ordersEl.innerHTML = orders.length
        ? `<table class="data-table"><thead><tr><th>Date</th><th>Invoice / Order</th><th>Customer</th><th>Method</th><th>TrxID</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead><tbody>${orders
            .map((o) => {
              const st = String(o.status || "UNKNOWN");
              const canVerify = st === "PENDING" || st === "PROCESSING";
              const canRefund = st === "SUCCESS";
              return `<tr>
                <td class="pg-tabular">${esc(fmtDate(o.createdAt))}</td>
                <td><strong class="pg-tabular">${esc(o.invoiceNumber)}</strong><div class="hint pg-tabular" style="margin:0;font-size:11px">${esc(o.orderId)}</div></td>
                <td>${esc(o.userEmail || o.userId)}</td>
                <td>${esc(String(o.provider || "").toUpperCase())}</td>
                <td><code class="pg-tabular">${esc(o.gatewayTransactionId || "-")}</code></td>
                <td class="pg-tabular">${esc(fmtBdt(o.amount))}</td>
                <td><span class="pg-status-label is-${esc(st.toLowerCase())}">${esc(st)}</span></td>
                <td class="pg-row-actions">
                  <button type="button" class="small-btn btn-secondary pg-admin-receipt-btn" data-order-id="${esc(o.orderId)}">Receipt</button>
                  ${canVerify ? `<button type="button" class="small-btn btn-primary pg-admin-verify-btn" data-order-id="${esc(o.orderId)}">Verify</button>` : ""}
                  ${canRefund ? `<button type="button" class="small-btn danger pg-admin-refund-btn" data-order-id="${esc(o.orderId)}">Refund</button>` : ""}
                </td>
              </tr>`;
            })
            .join("")}</tbody></table>`
        : `<p class="center">No gateway payments recorded matching current filters.</p>`;

      ordersEl.querySelectorAll(".pg-admin-receipt-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const found = orders.find((x) => x.orderId === btn.dataset.orderId);
          if (found) renderReceiptModal(found);
        });
      });
      ordersEl.querySelectorAll(".pg-admin-verify-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            const vRes = await fetch("/api/payments/verify", {
              method: "POST",
              headers: await adminHeaders({ "content-type": "application/json" }),
              body: JSON.stringify({ orderId: btn.dataset.orderId })
            });
            const vData = await vRes.json().catch(() => ({}));
            if (!vRes.ok) throw new Error(vData?.error || "Verification check failed.");
            hostBridge?.showToast?.(`Order status: ${vData.order?.status || "Checked"}`, "info", 3000);
            loadAdminPaymentsDashboard();
          } catch (err) {
            hostBridge?.showToast?.(err?.message || "Verification failed.", "error", 4000);
          } finally {
            btn.disabled = false;
          }
        });
      });
      ordersEl.querySelectorAll(".pg-admin-refund-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const found = orders.find((x) => x.orderId === btn.dataset.orderId);
          if (found) {
            pendingRefundOrder = found;
            renderInlineRefundBox(pendingRefundOrder);
          }
        });
      });

      const refundsEl = $id("admin-pg-refunds-list");
      if (refundsEl) {
        const refunds = Array.isArray(data.refunds) ? data.refunds : [];
        refundsEl.innerHTML = refunds.length
          ? `<table class="data-table"><thead><tr><th>Date</th><th>Refund ID</th><th>Invoice</th><th>Original TrxID</th><th>Refund TrxID</th><th>Amount</th><th>Status</th><th>Reason</th></tr></thead><tbody>${refunds
              .map(
                (r) => `<tr>
                  <td class="pg-tabular">${esc(fmtDate(r.created_at))}</td>
                  <td><code class="pg-tabular">${esc(r.refund_id)}</code></td>
                  <td class="pg-tabular">${esc(r.invoice_number)}</td>
                  <td><code class="pg-tabular">${esc(r.original_trx_id)}</code></td>
                  <td><code class="pg-tabular">${esc(r.refund_trx_id || "-")}</code></td>
                  <td class="pg-tabular">${esc(fmtBdt(r.amount))}</td>
                  <td><span class="pg-status-label is-${esc(String(r.status || "").toLowerCase())}">${esc(r.status)}</span></td>
                  <td>${esc(r.reason)}</td>
                </tr>`
              )
              .join("")}</tbody></table>`
          : `<p class="center">No refunds issued.</p>`;
      }

      const auditEl = $id("admin-pg-audit-list");
      if (auditEl) {
        const logs = Array.isArray(data.auditLogs) ? data.auditLogs : [];
        auditEl.innerHTML = logs.length
          ? `<table class="data-table"><thead><tr><th>Time</th><th>Severity</th><th>Event</th><th>Provider</th><th>Actor</th><th>Details</th></tr></thead><tbody>${logs
              .slice(0, 60)
              .map(
                (l) => `<tr>
                  <td class="pg-tabular">${esc(fmtDate(l.created_at))}</td>
                  <td><span class="security-severity-badge is-${esc(l.severity || "info")}">${esc(l.severity || "info")}</span></td>
                  <td><code>${esc(l.event_type)}</code></td>
                  <td>${esc(String(l.provider || "-").toUpperCase())}</td>
                  <td>${esc(l.actor || "-")}</td>
                  <td>${esc(l.details || "")}</td>
                </tr>`
              )
              .join("")}</tbody></table>`
          : `<p class="center">No payment security events logged yet.</p>`;
      }
    } catch (err) {
      ordersEl.innerHTML = `<p class="hint">${esc(err?.message || "Failed to load admin payments.")}</p>`;
    }
  }

  async function exportAdminPaymentsCsv() {
    try {
      const qs = new URLSearchParams({ format: "csv" });
      if (adminFilterState.provider) qs.set("provider", adminFilterState.provider);
      if (adminFilterState.status) qs.set("status", adminFilterState.status);
      if (adminFilterState.from) qs.set("from", adminFilterState.from);
      if (adminFilterState.to) qs.set("to", adminFilterState.to);
      if (adminFilterState.q) qs.set("q", adminFilterState.q);

      const res = await fetch(`/api/admin/payments?${qs.toString()}`, {
        headers: await adminHeaders()
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.error || "CSV export failed.");
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sera-payments-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      hostBridge?.showToast?.(err?.message || "CSV export failed.", "error", 3500);
    }
  }

  function wireDomEvents() {
    $id("pg-mode-gateway-btn")?.addEventListener("click", () => setCheckoutMode("gateway"));
    $id("pg-mode-manual-btn")?.addEventListener("click", () => setCheckoutMode("manual"));
    $id("pg-weeks-select")?.addEventListener("change", () => {
      currentCheckoutContext.idempotencyKey = "";
      renderGatewaySummary();
    });
    $id("sub-method-bkash")?.addEventListener("click", () => setTimeout(renderGatewaySummary, 0));
    $id("sub-method-nagad")?.addEventListener("click", () => setTimeout(renderGatewaySummary, 0));
    $id("pg-official-pay-btn")?.addEventListener("click", startOfficialCheckout);

    const closeRes = () => {
      if ($id("gateway-result-modal")) $id("gateway-result-modal").style.display = "none";
    };
    $id("pg-result-close-btn")?.addEventListener("click", closeRes);
    $id("pg-result-done-btn")?.addEventListener("click", closeRes);
    $id("gateway-result-modal")?.addEventListener("click", (e) => {
      if (e.target === $id("gateway-result-modal")) closeRes();
    });
    $id("pg-result-download-btn")?.addEventListener("click", () => downloadReceiptHtml(lastReceiptOrder));
    $id("pg-result-print-btn")?.addEventListener("click", () => printReceiptViaFrame(lastReceiptOrder));
    $id("pg-result-verify-btn")?.addEventListener("click", async () => {
      if (!lastReceiptOrder) return;
      const btn = $id("pg-result-verify-btn");
      if (btn) btn.disabled = true;
      try {
        const res = await fetch("/api/payments/verify", {
          method: "POST",
          headers: await authHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({ orderId: lastReceiptOrder.orderId })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || "Verification failed.");
        renderReceiptModal(data.order);
        if (data.order?.status === "SUCCESS") hostBridge?.refreshSubscriptionStatus?.();
      } catch (err) {
        hostBridge?.showToast?.(err?.message || "Verification failed.", "error", 3500);
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Admin filter & action wiring
    document.querySelectorAll(".pg-method-tabs .pg-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".pg-method-tabs .pg-seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        adminFilterState.provider = btn.dataset.pgProvider || "";
        loadAdminPaymentsDashboard();
      });
    });
    $id("admin-pg-status-filter")?.addEventListener("change", (e) => {
      adminFilterState.status = e.target.value || "";
      loadAdminPaymentsDashboard();
    });
    $id("admin-pg-from-date")?.addEventListener("change", (e) => {
      adminFilterState.from = e.target.value || "";
      loadAdminPaymentsDashboard();
    });
    $id("admin-pg-to-date")?.addEventListener("change", (e) => {
      adminFilterState.to = e.target.value || "";
      loadAdminPaymentsDashboard();
    });
    let searchTimer = null;
    $id("admin-pg-search")?.addEventListener("input", (e) => {
      adminFilterState.q = e.target.value || "";
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadAdminPaymentsDashboard, 260);
    });
    $id("admin-pg-refresh-btn")?.addEventListener("click", loadAdminPaymentsDashboard);
    $id("admin-pg-csv-btn")?.addEventListener("click", exportAdminPaymentsCsv);

    window.addEventListener("sera-admin-overview-loaded", loadAdminPaymentsDashboard);
    window.addEventListener("hashchange", inspectPaymentResultFromHash);
  }

  const api = {
    init(bridge) {
      hostBridge = bridge;
      loadGatewayConfig().then(renderGatewaySummary);
      inspectPaymentResultFromHash();
    },
    openSubscriptionCheckout() {
      currentCheckoutContext = {
        mode: "gateway",
        orderType: "subscription",
        itemTitle: "Sera Business Hub Pro",
        amount: Number(hostBridge?.getSubscriptionState?.()?.plan?.monthlyPrice || hostBridge?.getSubscriptionState?.()?.plan?.weeklyPrice) || 200,
        weeks: 1,
        quantity: 1,
        sourceRefId: "",
        idempotencyKey: ""
      };
      setCheckoutMode("gateway");
      setCheckoutProcessing(false);
      setCheckoutError("");
      loadGatewayConfig(true).then(renderGatewaySummary);
      const subModalEl = document.getElementById("sub-pay-modal");
      if (subModalEl) subModalEl.dataset.checkoutType = "subscription";
      hostBridge?.openSubPayModal?.(false);
    },
    openProductCheckout({ provider = "bkash", orderType = "product", itemTitle = "Order Payment", amount = 0, quantity = 1, sourceRefId = "" }) {
      currentCheckoutContext = {
        mode: "gateway",
        orderType: orderType || "product",
        itemTitle,
        amount: Number(amount) || 0,
        weeks: 1,
        quantity: Math.max(1, Number(quantity) || 1),
        sourceRefId,
        idempotencyKey: ""
      };
      hostBridge?.setSelectedSubMethod?.(provider === "nagad" ? "nagad" : "bkash");
      setCheckoutMode("gateway");
      setCheckoutProcessing(false);
      setCheckoutError("");
      loadGatewayConfig(true).then(renderGatewaySummary);
      const subModalEl = document.getElementById("sub-pay-modal");
      if (subModalEl) subModalEl.dataset.checkoutType = "product";
      hostBridge?.openSubPayModal?.(false);
    },
    refreshAdminDashboard: loadAdminPaymentsDashboard
  };

  wireDomEvents();
  window.SeraPaymentGateway = api;
  window.addEventListener("sera-payment-host-ready", (ev) => {
    if (ev?.detail) api.init(ev.detail);
  });
})();
