"use strict";
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PLAN = Object.freeze({
  enabled: true,
  trialDays: 7,
  monthlyPrice: 200,
  yearlyPrice: 2000,
  yearlyMonths: 12,
  periodDays: 30,
  bkashNumber: "01626375270",
  bkashType: "Personal"
});
function clampInt(v, lo, hi, fallback) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.max(lo, Math.min(hi, n)) : fallback;
}
function normalizePlan(raw = {}, env = {}) {
  const monthlyPrice = clampInt(raw.monthlyPrice ?? raw.subscriptionMonthlyPrice ?? raw.weeklyPrice ?? raw.subscriptionWeeklyPrice ?? env.SUBSCRIPTION_MONTHLY_PRICE, 1, 50000, DEFAULT_PLAN.monthlyPrice);
  const yearlyPrice = clampInt(raw.yearlyPrice ?? raw.subscriptionYearlyPrice ?? env.SUBSCRIPTION_YEARLY_PRICE, 1, 500000, monthlyPrice * 10);
  const bkashNumber = String(raw.bkashNumber ?? raw.subscriptionBkashNumber ?? env.SUBSCRIPTION_BKASH_NUMBER ?? DEFAULT_PLAN.bkashNumber).replace(/[^0-9+]/g, "").slice(0, 20) || DEFAULT_PLAN.bkashNumber;
  return {
    enabled: raw.enabled !== false && raw.subscriptionEnabled !== false,
    trialDays: clampInt(raw.trialDays ?? raw.subscriptionTrialDays, 1, 30, 7),
    monthlyPrice,
    yearlyPrice,
    yearlyMonths: 12,
    weeklyPrice: monthlyPrice, // legacy alias for gateway code; period is monthly
    periodDays: clampInt(raw.periodDays ?? raw.subscriptionPeriodDays, 1, 366, 30),
    bkashNumber,
    bkashType: ["Personal", "Merchant", "Agent"].includes(raw.bkashType ?? raw.subscriptionBkashType) ? (raw.bkashType ?? raw.subscriptionBkashType) : "Personal",
    method: "bkash"
  };
}
function computeStatus(acct, plan, now = Date.now(), payments = []) {
  const trialEndsAt = Number(acct?.trialEndsAt) || 0;
  const paidUntil = Number(acct?.paidUntil) || 0;
  const activeUntil = Math.max(trialEndsAt, paidUntil);
  const inPaid = paidUntil > now;
  const inTrial = !inPaid && trialEndsAt > now;
  const active = !plan.enabled || activeUntil > now;
  const remainingMs = Math.max(0, activeUntil - now);
  const daysLeft = !plan.enabled ? 9999 : Math.ceil(remainingMs / DAY_MS);
  const pending = payments.filter((p) => p && p.status === "pending");
  return {
    state: !plan.enabled ? "free" : inPaid ? "paid" : inTrial ? "trial" : "expired",
    active,
    locked: !active,
    isAdmin: false,
    trialStartedAt: Number(acct?.trialStartedAt) || 0,
    trialEndsAt,
    paidUntil,
    activeUntil,
    daysLeft,
    hoursLeft: !plan.enabled ? 9999 : Math.ceil(remainingMs / 3600000),
    renewalDue: Boolean(plan.enabled && active && activeUntil > 0 && daysLeft <= 3),
    pendingPayment: pending[0] || null,
    plan,
    payments: payments.slice(0, 15)
  };
}
function validatePaymentInput(body, plan) {
  const method = String(body?.method || "bkash").trim().toLowerCase();
  if (method !== "bkash") return { error: "শুধু বিকাশ (bKash) পেমেন্ট গ্রহণ করা হয়।" };
  const bnDigits = "০১২৩৪৫৬৭৮৯";
  let senderPhone = String(body?.senderPhone || "").replace(/[০-৯]/g, (c) => String(bnDigits.indexOf(c))).replace(/[^0-9]/g, "");
  if (senderPhone.startsWith("880")) senderPhone = "0" + senderPhone.slice(3);
  if (!/^01[3-9]\d{8}$/.test(senderPhone)) return { error: "সঠিক ১১ সংখ্যার বিকাশ নম্বর দিন (যেমন: 017XXXXXXXX)।" };
  const trxId = String(body?.trxId || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6,24}$/.test(trxId)) return { error: "সঠিক Transaction ID (কমপক্ষে ৬ অক্ষরের TrxID) দিন।" };
  const requestedPlan = String(body?.planType || "").trim().toLowerCase();
  const months = requestedPlan === "yearly" ? 12 : clampInt(body?.months ?? body?.weeks, 1, 12, 1);
  const planType = months === 12 ? "yearly" : "monthly";
  const amount = planType === "yearly" ? plan.yearlyPrice : months * plan.monthlyPrice;
  return { method, senderPhone, trxId, months, planType, amount };
}
function approvePayment(acct, payment, plan, now = Date.now()) {
  const months = clampInt(payment?.months ?? payment?.weeks, 1, 12, 1);
  const base = Math.max(now, Number(acct?.paidUntil) || 0);
  const paidUntil = base + months * plan.periodDays * DAY_MS;
  return {
    account: { ...acct, paidUntil, lastPaymentAt: now, updatedAt: now },
    payment: { ...payment, status: "approved", months, planType: months === 12 ? "yearly" : "monthly", amount: Number(payment?.amount) > 0 ? Number(payment.amount) : (months === 12 ? plan.yearlyPrice : months * plan.monthlyPrice), paidUntil, reviewedAt: now, updatedAt: now }
  };
}
module.exports = { DAY_MS, DEFAULT_PLAN, normalizePlan, computeStatus, validatePaymentInput, approvePayment };
