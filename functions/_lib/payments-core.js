// Cloudflare Workers / Node.js Web-Standard Dual Payment Engine (bKash & Nagad - BDT)
// Uses ONLY Web Standard APIs (fetch, crypto.subtle, URL, TextEncoder) so it executes identically
// inside Cloudflare Workers / Pages Functions (with D1) and Node.js 22+ Express.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PAYMENT_STATUSES = Object.freeze({
  PENDING: "PENDING",
  PROCESSING: "PROCESSING",
  SUCCESS: "SUCCESS",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
  EXPIRED: "EXPIRED",
  REFUNDED: "REFUNDED",
  UNKNOWN: "UNKNOWN"
});

export const TERMINAL_PAYMENT_STATUSES = new Set([
  PAYMENT_STATUSES.SUCCESS,
  PAYMENT_STATUSES.FAILED,
  PAYMENT_STATUSES.CANCELLED,
  PAYMENT_STATUSES.EXPIRED,
  PAYMENT_STATUSES.REFUNDED
]);

export const FORBIDDEN_WALLET_CREDENTIAL_KEYS = new Set([
  "pin",
  "mpin",
  "walletpin",
  "wallet_pin",
  "otp",
  "walletotp",
  "wallet_otp",
  "password",
  "walletpassword",
  "wallet_password",
  "bkashpin",
  "nagadpin",
  "app_secret",
  "appsecret",
  "privatekey",
  "private_key"
]);

const ORDER_TTL_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// In-memory random fallback for local preview only when PAYMENT_CALLBACK_SECRET is unset
const EPHEMERAL_FALLBACK_SECRET = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));

// Per-isolate bKash token cache (keyed by app_key + baseUrl fingerprint)
const bkashTokenCache = new Map();

// Single-process in-flight verification lock to prevent concurrent duplicate execution
const inFlightOrderVerifications = new Set();

export function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqualStrings(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  const bufA = encoder.encode(sa);
  const bufB = encoder.encode(sb);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
  }
  return diff === 0 && maxLen > 0;
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret || "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(String(message || "")));
  return bytesToHex(sig);
}

function getCallbackSigningSecret(env) {
  const configured = String(env?.PAYMENT_CALLBACK_SECRET || "").trim();
  if (configured) return configured;
  if (isProductionEnv(env)) {
    throw new PaymentError(
      "PAYMENT_CALLBACK_SECRET must be configured in Cloudflare Secrets for production.",
      500,
      "CALLBACK_SECRET_MISSING"
    );
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function isProductionEnv(env) {
  const mode = String(env?.ENVIRONMENT || env?.NODE_ENV || "").trim().toLowerCase();
  return mode === "production";
}

export function isSandboxSimulationAllowed(env) {
  if (isProductionEnv(env)) return false;
  return String(env?.ALLOW_PAYMENT_SANDBOX_SIMULATION || "").trim().toLowerCase() === "true";
}

export class PaymentError extends Error {
  constructor(message, status = 400, code = "PAYMENT_ERROR", details = null) {
    super(message);
    this.name = "PaymentError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extraHeaders
    }
  });
}

export function assertHttpsRequestOrLocal(urlStr, headers, env) {
  const url = new URL(urlStr);
  const host = url.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (isLocal && !isProductionEnv(env)) return;
  const protoHeader = String(headers?.get ? headers.get("x-forwarded-proto") : headers?.["x-forwarded-proto"] || "").toLowerCase();
  if (url.protocol === "https:" || protoHeader.includes("https")) return;
  if (isProductionEnv(env)) {
    throw new PaymentError("HTTPS is strictly required for payment requests.", 403, "HTTPS_REQUIRED");
  }
}

export function assertSafeExternalHttpsUrl(rawUrl, label = "Checkout URL") {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ""));
  } catch {
    throw new PaymentError(`${label} is invalid.`, 502, "INVALID_GATEWAY_URL");
  }
  if (parsed.protocol !== "https:") {
    throw new PaymentError(`${label} must use HTTPS.`, 502, "INSECURE_GATEWAY_URL");
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host.startsWith("10.") || host.startsWith("192.168.") || host === "169.254.169.254") {
    throw new PaymentError(`${label} host is not permitted.`, 502, "BLOCKED_GATEWAY_HOST");
  }
  return parsed.toString();
}

export function rejectForbiddenWalletCredentials(payload, depth = 0) {
  if (depth > 5 || !payload || typeof payload !== "object") return;
  for (const [k, v] of Object.entries(payload)) {
    const norm = String(k || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (FORBIDDEN_WALLET_CREDENTIAL_KEYS.has(norm)) {
      throw new PaymentError(
        "Security policy forbids sending customer PIN, OTP, or wallet passwords to the application server.",
        400,
        "FORBIDDEN_WALLET_CREDENTIAL"
      );
    }
    if (v && typeof v === "object") {
      rejectForbiddenWalletCredentials(v, depth + 1);
    }
  }
}

export function generateOrderId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `ORD-${Date.now().toString(36).toUpperCase()}-${bytesToHex(bytes).toUpperCase()}`;
}

export function generateInvoiceNumber() {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const rnd = bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase();
  return `SBH-${ymd}-${rnd}`;
}

export function sanitizeAmountBdt(rawAmount) {
  const num = Number(rawAmount);
  if (!Number.isFinite(num) || num <= 0 || num > 500000) {
    throw new PaymentError("Amount must be between ৳1 and ৳500,000 BDT.", 400, "INVALID_AMOUNT");
  }
  return Math.round(num * 100) / 100;
}

export function sanitizeIdParam(raw, maxLen = 96) {
  const val = String(raw || "").trim();
  if (!val || val.length > maxLen || !/^[A-Za-z0-9_\-:]+$/.test(val)) {
    return "";
  }
  return val;
}

export async function signCallbackToken(env, order) {
  const secret = getCallbackSigningSecret(env);
  const payload = [
    order.order_id,
    order.invoice_number,
    order.user_id,
    order.provider,
    Number(order.amount).toFixed(2),
    order.currency || "BDT",
    String(order.expires_at)
  ].join("|");
  return hmacSha256Hex(secret, payload);
}

export async function verifyCallbackToken(env, order, candidateSig) {
  if (!candidateSig || typeof candidateSig !== "string" || !/^[a-f0-9]{64}$/i.test(candidateSig.trim())) {
    return false;
  }
  const expected = await signCallbackToken(env, order);
  return timingSafeEqualStrings(expected, candidateSig.trim().toLowerCase());
}

export function redactSensitiveFields(obj) {
  if (!obj || typeof obj !== "object") return {};
  const clone = Array.isArray(obj) ? [...obj] : { ...obj };
  const secretKeys = /token|secret|password|app_key|private|authorization|pin|otp/i;
  for (const k of Object.keys(clone)) {
    if (secretKeys.test(k)) {
      clone[k] = "[REDACTED]";
    } else if (clone[k] && typeof clone[k] === "object") {
      clone[k] = redactSensitiveFields(clone[k]);
    }
  }
  return clone;
}

// ---------- Gateway Configuration & Onboarding Readiness (No Secrets Exposed) ----------

export function getBkashRuntimeConfig(env) {
  const sandbox = String(env?.BKASH_SANDBOX || "").trim().toLowerCase() === "true" || !isProductionEnv(env);
  const defaultBase = sandbox
    ? "https://tokenized.sandbox.bka.sh/v1.2.0-beta"
    : "https://tokenized.pay.bka.sh/v1.2.0-beta";
  const baseUrl = String(env?.BKASH_BASE_URL || defaultBase).trim().replace(/\/+$/, "");
  const appKey = String(env?.BKASH_APP_KEY || "").trim();
  const appSecret = String(env?.BKASH_APP_SECRET || "").trim();
  const username = String(env?.BKASH_USERNAME || "").trim();
  const password = String(env?.BKASH_PASSWORD || "").trim();
  const missing = [];
  if (!appKey) missing.push("BKASH_APP_KEY");
  if (!appSecret) missing.push("BKASH_APP_SECRET");
  if (!username) missing.push("BKASH_USERNAME");
  if (!password) missing.push("BKASH_PASSWORD");
  return {
    provider: "bkash",
    sandbox,
    baseUrl,
    configured: missing.length === 0,
    missingCredentials: missing,
    apiVersion: "Tokenized Checkout v1.2.0-beta",
    docsUrl: "https://developer.bka.sh/docs",
    appKey,
    appSecret,
    username,
    password
  };
}

export function getNagadRuntimeConfig(env) {
  const sandbox = String(env?.NAGAD_SANDBOX || "").trim().toLowerCase() === "true" || !isProductionEnv(env);
  // IMPORTANT: Per Nagad onboarding policy, never invent official merchant endpoints.
  // Merchants must supply NAGAD_BASE_URL and path overrides from their official Nagad onboarding pack.
  const baseUrl = String(env?.NAGAD_BASE_URL || "").trim().replace(/\/+$/, "");
  const initPath = String(env?.NAGAD_INIT_PATH || "").trim();
  const completePath = String(env?.NAGAD_COMPLETE_PATH || "").trim();
  const verifyPath = String(env?.NAGAD_VERIFY_PATH || "").trim();
  const refundPath = String(env?.NAGAD_REFUND_PATH || "").trim();
  const merchantId = String(env?.NAGAD_MERCHANT_ID || "").trim();
  const merchantNumber = String(env?.NAGAD_MERCHANT_NUMBER || "").trim();
  const publicKey = String(env?.NAGAD_PUBLIC_KEY || "").trim();
  const privateKey = String(env?.NAGAD_PRIVATE_KEY || "").trim();

  const missing = [];
  if (!merchantId) missing.push("NAGAD_MERCHANT_ID");
  if (!merchantNumber) missing.push("NAGAD_MERCHANT_NUMBER");
  if (!publicKey) missing.push("NAGAD_PUBLIC_KEY");
  if (!privateKey) missing.push("NAGAD_PRIVATE_KEY");
  if (!baseUrl) missing.push("NAGAD_BASE_URL (from official Nagad merchant onboarding pack)");
  if (!initPath || !completePath || !verifyPath) {
    missing.push("NAGAD_INIT_PATH / NAGAD_COMPLETE_PATH / NAGAD_VERIFY_PATH (from official Nagad API specification)");
  }

  return {
    provider: "nagad",
    sandbox,
    baseUrl,
    initPath,
    completePath,
    verifyPath,
    refundPath,
    configured: missing.length === 0,
    missingCredentials: missing,
    onboardingRequired: missing.length > 0,
    merchantId,
    merchantNumber,
    publicKey,
    privateKey
  };
}

export function getPublicGatewayCapabilities(env, planConfig = null) {
  const bk = getBkashRuntimeConfig(env);
  const ng = getNagadRuntimeConfig(env);
  const weeklyPrice = Math.max(1, Number(planConfig?.monthlyPrice || planConfig?.weeklyPrice || env?.SUBSCRIPTION_MONTHLY_PRICE || 200));
  const yearlyPrice = Math.max(1, Number(planConfig?.yearlyPrice || env?.SUBSCRIPTION_YEARLY_PRICE || weeklyPrice * 10));
  const sandboxSim = isSandboxSimulationAllowed(env);

  return {
    currency: "BDT",
    currencySymbol: "৳",
    environment: isProductionEnv(env) ? "production" : "development",
    sandboxSimulationEnabled: sandboxSim,
    plans: [
      { code: "monthly_1", weeks: 1, months: 1, label: "১ মাস (৩০ দিন) Pro প্ল্যান", labelEn: "1 Month (30 Days) Pro Plan", amount: weeklyPrice },
      { code: "monthly_2", weeks: 2, months: 2, label: "২ মাস (৬০ দিন) Pro প্ল্যান", labelEn: "2 Months (60 Days) Pro Plan", amount: weeklyPrice * 2 },
      { code: "monthly_3", weeks: 3, months: 3, label: "৩ মাস (৯০ দিন) Pro প্ল্যান", labelEn: "3 Months (90 Days) Pro Plan", amount: weeklyPrice * 3 },
      { code: "yearly_12", weeks: 12, months: 12, planType: "yearly", label: "বার্ষিক ১২ মাস (৩৬০ দিন) Pro প্ল্যান — ২ মাস ফ্রি", labelEn: "Yearly 12 Months (360 Days) Pro Plan — 2 months free", amount: yearlyPrice }
    ],
    gateways: {
      bkash: {
        provider: "bkash",
        displayName: "bKash Merchant",
        apiVersion: bk.apiVersion,
        docsUrl: bk.docsUrl,
        sandbox: bk.sandbox,
        configured: bk.configured,
        readyForLiveCheckout: bk.configured || sandboxSim,
        missingCredentials: bk.missingCredentials
      },
      nagad: {
        provider: "nagad",
        displayName: "Nagad Merchant",
        apiVersion: "Merchant Onboarding Adapter",
        sandbox: ng.sandbox,
        configured: ng.configured,
        onboardingRequired: ng.onboardingRequired,
        readyForLiveCheckout: ng.configured || sandboxSim,
        missingCredentials: ng.missingCredentials
      }
    }
  };
}

// ---------- bKash Official Tokenized Checkout Client (https://developer.bka.sh/docs) ----------

async function bkashFetchJson(url, headers, bodyObj, timeoutMs = 15000) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...headers
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    throw new PaymentError(
      err?.name === "TimeoutError" ? "bKash gateway request timed out." : "Network error reaching bKash gateway.",
      504,
      "BKASH_NETWORK_TIMEOUT"
    );
  }
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new PaymentError(`Invalid JSON response from bKash (${res.status}).`, 502, "BKASH_BAD_RESPONSE");
  }
  if (!res.ok) {
    throw new PaymentError(
      data?.statusMessage || data?.message || `bKash HTTP error (${res.status}).`,
      res.status >= 400 && res.status < 500 ? 400 : 502,
      "BKASH_HTTP_ERROR",
      redactSensitiveFields(data)
    );
  }
  return data;
}

export const BkashGateway = {
  async grantToken(env) {
    const cfg = getBkashRuntimeConfig(env);
    if (!cfg.configured) {
      throw new PaymentError(
        `bKash merchant credentials not configured: ${cfg.missingCredentials.join(", ")}`,
        503,
        "BKASH_CREDENTIALS_MISSING",
        { missingCredentials: cfg.missingCredentials }
      );
    }
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/token/grant`,
      { username: cfg.username, password: cfg.password },
      { app_key: cfg.appKey, app_secret: cfg.appSecret }
    );
    if (!data?.id_token) {
      throw new PaymentError(data?.statusMessage || "bKash token grant failed.", 502, "BKASH_TOKEN_GRANT_FAILED");
    }
    const expiresInSec = Math.max(60, Number(data.expires_in) || 3600);
    const cacheKey = `${cfg.baseUrl}:${cfg.appKey}`;
    const entry = {
      idToken: data.id_token,
      refreshToken: data.refresh_token || "",
      expiresAt: Date.now() + expiresInSec * 1000
    };
    bkashTokenCache.set(cacheKey, entry);
    return entry.idToken;
  },

  async refreshToken(env, refreshToken) {
    const cfg = getBkashRuntimeConfig(env);
    if (!cfg.configured || !refreshToken) {
      return this.grantToken(env);
    }
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/token/refresh`,
      { username: cfg.username, password: cfg.password },
      { app_key: cfg.appKey, app_secret: cfg.appSecret, refresh_token: refreshToken }
    );
    if (!data?.id_token) {
      return this.grantToken(env);
    }
    const expiresInSec = Math.max(60, Number(data.expires_in) || 3600);
    const cacheKey = `${cfg.baseUrl}:${cfg.appKey}`;
    bkashTokenCache.set(cacheKey, {
      idToken: data.id_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresAt: Date.now() + expiresInSec * 1000
    });
    return data.id_token;
  },

  async getValidToken(env) {
    const cfg = getBkashRuntimeConfig(env);
    if (!cfg.configured) {
      throw new PaymentError(
        `bKash merchant credentials missing: ${cfg.missingCredentials.join(", ")}`,
        503,
        "BKASH_CREDENTIALS_MISSING",
        { missingCredentials: cfg.missingCredentials }
      );
    }
    const cacheKey = `${cfg.baseUrl}:${cfg.appKey}`;
    const cached = bkashTokenCache.get(cacheKey);
    if (cached && cached.expiresAt - 60000 > Date.now()) {
      return cached.idToken;
    }
    if (cached?.refreshToken) {
      try {
        return await this.refreshToken(env, cached.refreshToken);
      } catch {
        // Fallback to fresh grant token if refresh fails
      }
    }
    return this.grantToken(env);
  },

  async createPayment(env, { amount, invoiceNumber, payerReference, callbackURL }) {
    const cfg = getBkashRuntimeConfig(env);
    const idToken = await this.getValidToken(env);
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/create`,
      { Authorization: idToken, "X-APP-Key": cfg.appKey },
      {
        mode: "0011",
        payerReference: String(payerReference || invoiceNumber).slice(0, 128),
        callbackURL,
        amount: Number(amount).toFixed(2),
        currency: "BDT",
        intent: "sale",
        merchantInvoiceNumber: invoiceNumber
      }
    );
    if (data.statusCode !== "0000" || !data.paymentID || !data.bkashURL) {
      throw new PaymentError(
        data.statusMessage || "bKash Create Payment failed.",
        502,
        "BKASH_CREATE_FAILED",
        redactSensitiveFields(data)
      );
    }
    return {
      paymentID: String(data.paymentID),
      checkoutUrl: assertSafeExternalHttpsUrl(data.bkashURL, "bKash Checkout URL"),
      raw: redactSensitiveFields(data)
    };
  },

  async executePayment(env, paymentID) {
    const cfg = getBkashRuntimeConfig(env);
    const idToken = await this.getValidToken(env);
    try {
      const data = await bkashFetchJson(
        `${cfg.baseUrl}/tokenized/checkout/execute`,
        { Authorization: idToken, "X-APP-Key": cfg.appKey },
        { paymentID },
        15000
      );
      return redactSensitiveFields(data);
    } catch (err) {
      // Per bKash Tokenized Checkout spec: if execute times out or returns ambiguous gateway error, query payment status
      if (err?.code === "BKASH_NETWORK_TIMEOUT" || err?.status >= 500) {
        return this.queryPayment(env, paymentID);
      }
      throw err;
    }
  },

  async queryPayment(env, paymentID) {
    const cfg = getBkashRuntimeConfig(env);
    const idToken = await this.getValidToken(env);
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/payment/status`,
      { Authorization: idToken, "X-APP-Key": cfg.appKey },
      { paymentID }
    );
    return redactSensitiveFields(data);
  },

  async searchTransaction(env, trxID) {
    const cfg = getBkashRuntimeConfig(env);
    const idToken = await this.getValidToken(env);
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/general/searchTransaction`,
      { Authorization: idToken, "X-APP-Key": cfg.appKey },
      { trxID }
    );
    return redactSensitiveFields(data);
  },

  async refundPayment(env, { paymentID, amount, trxID, sku, reason }) {
    const cfg = getBkashRuntimeConfig(env);
    const idToken = await this.getValidToken(env);
    const data = await bkashFetchJson(
      `${cfg.baseUrl}/tokenized/checkout/payment/refund`,
      { Authorization: idToken, "X-APP-Key": cfg.appKey },
      {
        paymentID,
        amount: Number(amount).toFixed(2),
        trxID,
        sku: String(sku || "SUBSCRIPTION").slice(0, 64),
        reason: String(reason || "Admin authorized refund").slice(0, 200)
      }
    );
    return redactSensitiveFields(data);
  }
};

// ---------- Nagad Official Merchant Adapter Interface (Strictly Onboarding-Driven) ----------

function pemToArrayBuffer(pem, expectedType) {
  const clean = String(pem || "")
    .replace(/\\n/g, "\n")
    .replace(new RegExp(`-----BEGIN ${expectedType}-----`, "g"), "")
    .replace(new RegExp(`-----END ${expectedType}-----`, "g"), "")
    .replace(/\s+/g, "");
  if (!clean) {
    throw new PaymentError(`Invalid or missing Nagad ${expectedType} key.`, 500, "NAGAD_KEY_INVALID");
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export const NagadGatewayAdapter = {
  async generateSignature(env, plainTextPayload) {
    const cfg = getNagadRuntimeConfig(env);
    if (!cfg.privateKey) {
      throw new PaymentError("NAGAD_PRIVATE_KEY is missing.", 503, "NAGAD_ONBOARDING_REQUIRED");
    }
    const pkcs8 = pemToArrayBuffer(cfg.privateKey, "PRIVATE KEY");
    const signingKey = await crypto.subtle.importKey(
      "pkcs8",
      pkcs8,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      signingKey,
      encoder.encode(typeof plainTextPayload === "string" ? plainTextPayload : JSON.stringify(plainTextPayload))
    );
    let binary = "";
    const bytes = new Uint8Array(sigBuf);
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  },

  async verifySignature(env, plainTextPayload, signatureBase64) {
    const cfg = getNagadRuntimeConfig(env);
    if (!cfg.publicKey) {
      throw new PaymentError("NAGAD_PUBLIC_KEY is missing.", 503, "NAGAD_ONBOARDING_REQUIRED");
    }
    const spki = pemToArrayBuffer(cfg.publicKey, "PUBLIC KEY");
    const verifyKey = await crypto.subtle.importKey(
      "spki",
      spki,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const rawSig = atob(String(signatureBase64 || "").trim());
    const sigBytes = new Uint8Array(rawSig.length);
    for (let i = 0; i < rawSig.length; i += 1) sigBytes[i] = rawSig.charCodeAt(i);
    return crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      verifyKey,
      sigBytes.buffer,
      encoder.encode(typeof plainTextPayload === "string" ? plainTextPayload : JSON.stringify(plainTextPayload))
    );
  },

  assertConfiguredOrThrow(env) {
    const cfg = getNagadRuntimeConfig(env);
    if (!cfg.configured) {
      throw new PaymentError(
        "Nagad Merchant API requires official Nagad onboarding credentials and endpoint specification pack before live checkout.",
        503,
        "NAGAD_ONBOARDING_REQUIRED",
        {
          missingCredentials: cfg.missingCredentials,
          requiredSpec: [
            "NAGAD_MERCHANT_ID",
            "NAGAD_MERCHANT_NUMBER",
            "NAGAD_PUBLIC_KEY",
            "NAGAD_PRIVATE_KEY",
            "NAGAD_BASE_URL",
            "NAGAD_INIT_PATH",
            "NAGAD_COMPLETE_PATH",
            "NAGAD_VERIFY_PATH"
          ]
        }
      );
    }
    return cfg;
  },

  async initializeAndCreateCheckout(env, { order, callbackURL, clientIp }) {
    const cfg = this.assertConfiguredOrThrow(env);
    const base = assertSafeExternalHttpsUrl(cfg.baseUrl, "NAGAD_BASE_URL").replace(/\/+$/, "");
    const initUrl = `${base}/${cfg.initPath.replace(/^\/+/, "")}`;
    const completeUrl = `${base}/${cfg.completePath.replace(/^\/+/, "")}`;
    const sensitiveInitPayload = {
      merchantId: cfg.merchantId,
      datetime: new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14),
      orderId: order.invoice_number,
      challenge: bytesToHex(crypto.getRandomValues(new Uint8Array(16)))
    };
    const initSignature = await this.generateSignature(env, JSON.stringify(sensitiveInitPayload));

    const initRes = await fetch(initUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-KM-IP-V4": clientIp || "0.0.0.0",
        "X-KM-Client-Type": "PC_WEB",
        "X-KM-Api-Version": String(env?.NAGAD_API_VERSION || "v-0.2.0")
      },
      body: JSON.stringify({
        merchantId: cfg.merchantId,
        orderId: order.invoice_number,
        sensitiveData: JSON.stringify(sensitiveInitPayload),
        signature: initSignature
      }),
      signal: AbortSignal.timeout(15000)
    });
    const initData = await initRes.json().catch(() => ({}));
    if (!initRes.ok || !initData?.paymentReferenceId) {
      throw new PaymentError(
        initData?.message || "Nagad initialize payment rejected by gateway.",
        502,
        "NAGAD_INIT_FAILED",
        redactSensitiveFields(initData)
      );
    }

    const orderConfirmPayload = {
      merchantId: cfg.merchantId,
      orderId: order.invoice_number,
      currencyCode: "050",
      amount: Number(order.amount).toFixed(2),
      challenge: initData.challenge || sensitiveInitPayload.challenge
    };
    const confirmSignature = await this.generateSignature(env, JSON.stringify(orderConfirmPayload));
    const completeRes = await fetch(`${completeUrl}/${encodeURIComponent(initData.paymentReferenceId)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-KM-IP-V4": clientIp || "0.0.0.0",
        "X-KM-Client-Type": "PC_WEB",
        "X-KM-Api-Version": String(env?.NAGAD_API_VERSION || "v-0.2.0")
      },
      body: JSON.stringify({
        sensitiveData: JSON.stringify(orderConfirmPayload),
        signature: confirmSignature,
        merchantCallbackURL: callbackURL,
        additionalMerchantInfo: { internalOrderId: order.order_id }
      }),
      signal: AbortSignal.timeout(15000)
    });
    const completeData = await completeRes.json().catch(() => ({}));
    if (!completeRes.ok || !completeData?.callBackUrl) {
      throw new PaymentError(
        completeData?.message || "Nagad checkout session creation failed.",
        502,
        "NAGAD_CHECKOUT_FAILED",
        redactSensitiveFields(completeData)
      );
    }
    return {
      paymentID: String(initData.paymentReferenceId),
      checkoutUrl: assertSafeExternalHttpsUrl(completeData.callBackUrl, "Nagad Checkout URL"),
      raw: redactSensitiveFields(completeData)
    };
  },

  async verifyTransaction(env, paymentRefId) {
    const cfg = this.assertConfiguredOrThrow(env);
    const base = assertSafeExternalHttpsUrl(cfg.baseUrl, "NAGAD_BASE_URL").replace(/\/+$/, "");
    const verifyUrl = `${base}/${cfg.verifyPath.replace(/^\/+/, "")}/${encodeURIComponent(paymentRefId)}`;
    const res = await fetch(verifyUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-KM-Api-Version": String(env?.NAGAD_API_VERSION || "v-0.2.0")
      },
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new PaymentError(
        data?.message || `Nagad verify transaction failed (${res.status}).`,
        502,
        "NAGAD_VERIFY_FAILED",
        redactSensitiveFields(data)
      );
    }
    if (data?.signature && data?.signedPayload) {
      const okSig = await this.verifySignature(env, data.signedPayload, data.signature);
      if (!okSig) {
        throw new PaymentError("Nagad verification signature check failed.", 403, "NAGAD_INVALID_SIGNATURE");
      }
    }
    return redactSensitiveFields(data);
  },

  async refundPayment(env) {
    const cfg = this.assertConfiguredOrThrow(env);
    if (!cfg.refundPath) {
      throw new PaymentError(
        "Nagad refund API endpoint (NAGAD_REFUND_PATH) from your official Nagad onboarding specification is not configured.",
        501,
        "NAGAD_REFUND_SPEC_REQUIRED"
      );
    }
    throw new PaymentError(
      "Nagad merchant refund API transport must match the exact signed payload schema in your onboarding agreement.",
      501,
      "NAGAD_REFUND_ADAPTER_REQUIRED"
    );
  }
};

// ---------- Cloudflare D1 Repository (Strictly Parameterized Queries) ----------

export class D1PaymentRepository {
  constructor(db) {
    if (!db || typeof db.prepare !== "function") {
      throw new PaymentError("Cloudflare D1 binding (env.DB) is unavailable.", 500, "D1_UNAVAILABLE");
    }
    this.db = db;
  }

  async upsertUser(user) {
    const now = Date.now();
    await this.db
      .prepare(
        `INSERT INTO users (uid, email, display_name, phone, role, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           email = excluded.email,
           display_name = excluded.display_name,
           role = excluded.role,
           email_verified = excluded.email_verified,
           updated_at = excluded.updated_at`
      )
      .bind(
        user.uid,
        String(user.email || ""),
        String(user.name || ""),
        String(user.phone || ""),
        user.isAdmin ? "admin" : "user",
        user.emailVerified !== false ? 1 : 0,
        now,
        now
      )
      .run();
  }

  async findOrderById(orderId) {
    return this.db.prepare("SELECT * FROM payment_orders WHERE order_id = ?").bind(orderId).first();
  }

  async findOrderByInvoice(invoiceNumber) {
    return this.db.prepare("SELECT * FROM payment_orders WHERE invoice_number = ?").bind(invoiceNumber).first();
  }

  async findOrderByGatewayPaymentId(provider, paymentId) {
    if (!paymentId) return null;
    return this.db
      .prepare("SELECT * FROM payment_orders WHERE provider = ? AND gateway_payment_id = ?")
      .bind(provider, paymentId)
      .first();
  }

  async findOrderByIdempotencyKey(userId, idempotencyKey) {
    if (!idempotencyKey) return null;
    return this.db
      .prepare("SELECT * FROM payment_orders WHERE user_id = ? AND idempotency_key = ?")
      .bind(userId, idempotencyKey)
      .first();
  }

  async findOrderByGatewayTrxId(provider, trxId) {
    if (!trxId) return null;
    return this.db
      .prepare("SELECT * FROM payment_orders WHERE provider = ? AND gateway_transaction_id = ?")
      .bind(provider, trxId)
      .first();
  }

  async createOrder(order) {
    await this.db
      .prepare(
        `INSERT INTO payment_orders (
          order_id, invoice_number, user_id, user_email, provider, order_type, plan_code,
          item_title, quantity, amount, currency, gateway_payment_id, gateway_transaction_id,
          checkout_url, idempotency_key, status, failure_reason, metadata_json, expires_at,
          created_at, updated_at, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        order.order_id,
        order.invoice_number,
        order.user_id,
        order.user_email || "",
        order.provider,
        order.order_type,
        order.plan_code,
        order.item_title,
        order.quantity || 1,
        order.amount,
        order.currency || "BDT",
        order.gateway_payment_id || "",
        order.gateway_transaction_id || "",
        order.checkout_url || "",
        order.idempotency_key || "",
        order.status,
        order.failure_reason || "",
        order.metadata_json || "{}",
        order.expires_at,
        order.created_at,
        order.updated_at,
        order.verified_at || null
      )
      .run();
    return this.findOrderById(order.order_id);
  }

  async updateOrder(orderId, fields) {
    const allowed = [
      "gateway_payment_id",
      "gateway_transaction_id",
      "checkout_url",
      "status",
      "failure_reason",
      "metadata_json",
      "updated_at",
      "verified_at"
    ];
    const sets = [];
    const vals = [];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(fields, key)) {
        sets.push(`${key} = ?`);
        vals.push(fields[key]);
      }
    }
    if (!sets.length) return this.findOrderById(orderId);
    vals.push(orderId);
    await this.db.prepare(`UPDATE payment_orders SET ${sets.join(", ")} WHERE order_id = ?`).bind(...vals).run();
    return this.findOrderById(orderId);
  }

  async createTransaction(tx) {
    await this.db
      .prepare(
        `INSERT INTO payment_transactions (
          id, order_id, invoice_number, user_id, provider, gateway_payment_id, gateway_transaction_id,
          payer_reference, customer_msisdn, amount, currency, status, gateway_status_code,
          gateway_status_message, raw_response_redacted, created_at, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        tx.id,
        tx.order_id,
        tx.invoice_number,
        tx.user_id,
        tx.provider,
        tx.gateway_payment_id || "",
        tx.gateway_transaction_id || "",
        tx.payer_reference || "",
        tx.customer_msisdn || "",
        tx.amount,
        tx.currency || "BDT",
        tx.status,
        tx.gateway_status_code || "",
        tx.gateway_status_message || "",
        tx.raw_response_redacted || "{}",
        tx.created_at,
        tx.verified_at || null
      )
      .run();
  }

  async recordCallback(cb) {
    await this.db
      .prepare(
        `INSERT INTO payment_callbacks (
          id, order_id, provider, gateway_payment_id, gateway_transaction_id,
          callback_status, signature_valid, source_ip, payload_json, processed, processing_result, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        cb.id,
        cb.order_id || "",
        cb.provider,
        cb.gateway_payment_id || "",
        cb.gateway_transaction_id || "",
        cb.callback_status || "",
        cb.signature_valid ? 1 : 0,
        cb.source_ip || "",
        cb.payload_json || "{}",
        cb.processed ? 1 : 0,
        cb.processing_result || "",
        cb.received_at
      )
      .run();
  }

  async getSubscription(userId) {
    return this.db.prepare("SELECT * FROM subscriptions WHERE user_id = ?").bind(userId).first();
  }

  async upsertSubscription(sub) {
    await this.db
      .prepare(
        `INSERT INTO subscriptions (
          user_id, email, plan_code, status, active_order_id,
          trial_started_at, trial_ends_at, paid_until, last_verified_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          email = excluded.email,
          plan_code = excluded.plan_code,
          status = excluded.status,
          active_order_id = excluded.active_order_id,
          paid_until = excluded.paid_until,
          last_verified_at = excluded.last_verified_at,
          updated_at = excluded.updated_at`
      )
      .bind(
        sub.user_id,
        sub.email || "",
        sub.plan_code || "monthly_1",
        sub.status,
        sub.active_order_id || "",
        sub.trial_started_at || 0,
        sub.trial_ends_at || 0,
        sub.paid_until || 0,
        sub.last_verified_at || 0,
        sub.updated_at
      )
      .run();
  }

  async recordAudit(log) {
    await this.db
      .prepare(
        `INSERT INTO payment_audit_logs (
          id, order_id, user_id, actor, provider, event_type, severity, details, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        log.id || crypto.randomUUID(),
        log.order_id || "",
        log.user_id || "",
        log.actor || "",
        log.provider || "",
        log.event_type,
        log.severity || "info",
        String(log.details || "").slice(0, 1000),
        log.ip_address || "",
        log.created_at || Date.now()
      )
      .run();
  }

  async createRefund(refund) {
    await this.db
      .prepare(
        `INSERT INTO refunds (
          refund_id, order_id, invoice_number, user_id, provider, gateway_payment_id,
          original_trx_id, refund_trx_id, amount, currency, reason, status, initiated_by,
          raw_response_redacted, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        refund.refund_id,
        refund.order_id,
        refund.invoice_number,
        refund.user_id,
        refund.provider,
        refund.gateway_payment_id || "",
        refund.original_trx_id,
        refund.refund_trx_id || "",
        refund.amount,
        refund.currency || "BDT",
        refund.reason || "",
        refund.status,
        refund.initiated_by,
        refund.raw_response_redacted || "{}",
        refund.created_at,
        refund.completed_at || null
      )
      .run();
  }

  async getRefundsForOrder(orderId) {
    const res = await this.db.prepare("SELECT * FROM refunds WHERE order_id = ? ORDER BY created_at DESC").bind(orderId).all();
    return res?.results || [];
  }

  async listUserPayments(userId, limit = 25) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
    const res = await this.db
      .prepare("SELECT * FROM payment_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
      .bind(userId, safeLimit)
      .all();
    return res?.results || [];
  }

  async listAdminPayments(filters = {}) {
    const conds = [];
    const args = [];
    if (filters.provider === "bkash" || filters.provider === "nagad") {
      conds.push("provider = ?");
      args.push(filters.provider);
    }
    if (filters.status && PAYMENT_STATUSES[filters.status]) {
      conds.push("status = ?");
      args.push(filters.status);
    }
    if (filters.fromMs) {
      conds.push("created_at >= ?");
      args.push(Number(filters.fromMs));
    }
    if (filters.toMs) {
      conds.push("created_at <= ?");
      args.push(Number(filters.toMs));
    }
    if (filters.q) {
      const like = `%${String(filters.q).trim()}%`;
      conds.push("(order_id LIKE ? OR invoice_number LIKE ? OR gateway_transaction_id LIKE ? OR gateway_payment_id LIKE ? OR user_email LIKE ?)");
      args.push(like, like, like, like, like);
    }
    const whereSql = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, Number(filters.limit) || 200));

    const ordersRes = await this.db
      .prepare(`SELECT * FROM payment_orders ${whereSql} ORDER BY created_at DESC LIMIT ?`)
      .bind(...args, limit)
      .all();
    const allOrdersRes = await this.db
      .prepare("SELECT provider, status, amount FROM payment_orders")
      .all();
    const refundsRes = await this.db
      .prepare("SELECT * FROM refunds ORDER BY created_at DESC LIMIT 100")
      .all();
    const auditRes = await this.db
      .prepare("SELECT * FROM payment_audit_logs ORDER BY created_at DESC LIMIT 120")
      .all();

    return {
      orders: ordersRes?.results || [],
      summaryRows: allOrdersRes?.results || [],
      refunds: refundsRes?.results || [],
      auditLogs: auditRes?.results || []
    };
  }
}

// ---------- Core Payment Orchestration & Verification Engine ----------

function computeSummaryFromRows(rows) {
  let totalCount = 0;
  let totalVolume = 0;
  let successCount = 0;
  let successVolume = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let refundedVolume = 0;
  let bkashCount = 0;
  let bkashSuccessVolume = 0;
  let nagadCount = 0;
  let nagadSuccessVolume = 0;

  for (const r of rows || []) {
    const amt = Number(r.amount) || 0;
    const st = String(r.status || "");
    totalCount += 1;
    totalVolume += amt;
    if (r.provider === "bkash") bkashCount += 1;
    if (r.provider === "nagad") nagadCount += 1;
    if (st === PAYMENT_STATUSES.SUCCESS) {
      successCount += 1;
      successVolume += amt;
      if (r.provider === "bkash") bkashSuccessVolume += amt;
      if (r.provider === "nagad") nagadSuccessVolume += amt;
    } else if (st === PAYMENT_STATUSES.PENDING || st === PAYMENT_STATUSES.PROCESSING) {
      pendingCount += 1;
    } else if (st === PAYMENT_STATUSES.FAILED || st === PAYMENT_STATUSES.CANCELLED || st === PAYMENT_STATUSES.EXPIRED) {
      failedCount += 1;
    } else if (st === PAYMENT_STATUSES.REFUNDED) {
      refundedVolume += amt;
    }
  }
  return {
    totalCount,
    totalVolume: Math.round(totalVolume * 100) / 100,
    successCount,
    successVolume: Math.round(successVolume * 100) / 100,
    pendingCount,
    failedCount,
    refundedVolume: Math.round(refundedVolume * 100) / 100,
    bkashCount,
    bkashSuccessVolume: Math.round(bkashSuccessVolume * 100) / 100,
    nagadCount,
    nagadSuccessVolume: Math.round(nagadSuccessVolume * 100) / 100
  };
}

export function formatReceipt(order) {
  if (!order) return null;
  let meta = {};
  try {
    meta = typeof order.metadata_json === "string" ? JSON.parse(order.metadata_json) : (order.metadata_json || {});
  } catch {
    meta = {};
  }
  return {
    orderId: order.order_id,
    invoiceNumber: order.invoice_number,
    userId: order.user_id,
    userEmail: order.user_email || "",
    provider: order.provider,
    orderType: order.order_type,
    planCode: order.plan_code,
    itemTitle: order.item_title,
    quantity: Number(order.quantity) || 1,
    amount: Number(order.amount) || 0,
    currency: order.currency || "BDT",
    gatewayPaymentId: order.gateway_payment_id || "",
    gatewayTransactionId: order.gateway_transaction_id || "",
    status: order.status,
    failureReason: order.failure_reason || "",
    customerMsisdn: meta.customerMsisdn || "",
    weeks: Number(meta.weeks) || 1,
    expiresAt: order.expires_at,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    verifiedAt: order.verified_at || null
  };
}

export async function createPaymentSession({
  env,
  repo,
  user,
  body,
  origin,
  idempotencyKey = "",
  ip = "",
  planConfig = null,
  simulationHook = null
}) {
  if (!user || !user.uid || user.uid === "local-workspace") {
    throw new PaymentError("অর্ডার বা পেমেন্ট শুরু করতে অনুগ্রহ করে লগইন করুন।", 401, "AUTH_REQUIRED");
  }
  rejectForbiddenWalletCredentials(body);

  const provider = String(body?.provider || body?.method || "").trim().toLowerCase();
  if (provider !== "bkash" && provider !== "nagad") {
    throw new PaymentError("পেমেন্ট মাধ্যম হিসেবে অবশ্যই bKash অথবা Nagad নির্বাচন করুন।", 400, "INVALID_PROVIDER");
  }

  const orderType = ["subscription", "product", "service"].includes(String(body?.orderType || "subscription").toLowerCase())
    ? String(body?.orderType || "subscription").toLowerCase()
    : "subscription";

  const weeklyPrice = Math.max(1, Number(planConfig?.monthlyPrice || planConfig?.weeklyPrice || env?.SUBSCRIPTION_MONTHLY_PRICE || 200));
  const yearlyPrice = Math.max(1, Number(planConfig?.yearlyPrice || env?.SUBSCRIPTION_YEARLY_PRICE || weeklyPrice * 10));
  let authoritativeAmount = 0;
  let planCode = String(body?.planCode || "monthly_1").trim().slice(0, 64);
  let itemTitle = "";
  let weeks = 1;
  const quantity = Math.max(1, Math.min(500, Math.floor(Number(body?.quantity) || 1)));

  if (orderType === "subscription") {
    const reqWeeks = Math.floor(Number(body?.months ?? body?.weeks) || (planCode === "yearly_12" ? 12 : planCode.endsWith("_3") ? 3 : planCode.endsWith("_2") ? 2 : 1));
    weeks = [1, 2, 3, 6, 12].includes(reqWeeks) ? reqWeeks : 1;
    const yearly = String(body?.planType || "").toLowerCase() === "yearly" || weeks === 12;
    if (yearly) weeks = 12;
    authoritativeAmount = sanitizeAmountBdt(yearly ? yearlyPrice : weeklyPrice * weeks);
    planCode = yearly ? "yearly_12" : `monthly_${weeks}`;
    itemTitle = yearly ? "Sera Business Hub Pro (Yearly, 2 months free)" : `Sera Business Hub Pro (${weeks} Month${weeks > 1 ? "s" : ""})`;
  } else {
    authoritativeAmount = sanitizeAmountBdt(body?.amount);
    itemTitle = String(body?.itemTitle || body?.productName || "Business Order Payment").trim().slice(0, 160) || "Business Order Payment";
  }

  const cleanIdemp = sanitizeIdParam(idempotencyKey || body?.idempotencyKey || "", 96);
  if (cleanIdemp) {
    const existing = await repo.findOrderByIdempotencyKey(user.uid, cleanIdemp);
    if (existing) {
      if (existing.provider !== provider || Math.abs(Number(existing.amount) - authoritativeAmount) > 0.01) {
        throw new PaymentError("Idempotency-Key reused with mismatched payment parameters.", 409, "IDEMPOTENCY_CONFLICT");
      }
      return {
        idempotentReplay: true,
        order: formatReceipt(existing),
        checkoutUrl: existing.checkout_url || ""
      };
    }
  }

  await repo.upsertUser(user);

  const now = Date.now();
  const orderId = generateOrderId();
  const invoiceNumber = generateInvoiceNumber();
  const expiresAt = now + ORDER_TTL_MS;

  const baseOrder = {
    order_id: orderId,
    invoice_number: invoiceNumber,
    user_id: user.uid,
    user_email: String(user.email || ""),
    provider,
    order_type: orderType,
    plan_code: planCode,
    item_title: itemTitle,
    quantity,
    amount: authoritativeAmount,
    currency: "BDT",
    gateway_payment_id: "",
    gateway_transaction_id: "",
    checkout_url: "",
    idempotency_key: cleanIdemp,
    status: PAYMENT_STATUSES.PENDING,
    failure_reason: "",
    metadata_json: JSON.stringify({
      weeks,
      planType: planCode === "yearly_12" ? "yearly" : "monthly",
      sourceRefId: sanitizeIdParam(body?.sourceRefId || "", 96),
      sandbox: provider === "bkash" ? getBkashRuntimeConfig(env).sandbox : getNagadRuntimeConfig(env).sandbox
    }),
    expires_at: expiresAt,
    created_at: now,
    updated_at: now,
    verified_at: null
  };

  await repo.createOrder(baseOrder);

  const cbSig = await signCallbackToken(env, baseOrder);
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const callbackURL = `${cleanOrigin}/api/payments/${provider}/callback?orderId=${encodeURIComponent(orderId)}&cbSig=${encodeURIComponent(cbSig)}`;

  try {
    let gwSession;
    if (typeof simulationHook === "function") {
      if (isProductionEnv(env)) {
        throw new PaymentError("Simulation hooks are forbidden in production.", 403, "SIMULATION_FORBIDDEN");
      }
      gwSession = await simulationHook({ order: baseOrder, callbackURL });
    } else if (provider === "bkash") {
      gwSession = await BkashGateway.createPayment(env, {
        amount: authoritativeAmount,
        invoiceNumber,
        payerReference: user.phone || user.email || user.uid,
        callbackURL
      });
    } else {
      gwSession = await NagadGatewayAdapter.initializeAndCreateCheckout(env, {
        order: baseOrder,
        callbackURL,
        clientIp: ip
      });
    }

    const updated = await repo.updateOrder(orderId, {
      gateway_payment_id: gwSession.paymentID,
      checkout_url: gwSession.checkoutUrl,
      status: PAYMENT_STATUSES.PROCESSING,
      updated_at: Date.now()
    });

    await repo.createTransaction({
      id: crypto.randomUUID(),
      order_id: orderId,
      invoice_number: invoiceNumber,
      user_id: user.uid,
      provider,
      gateway_payment_id: gwSession.paymentID,
      gateway_transaction_id: "",
      payer_reference: String(user.email || user.uid).slice(0, 128),
      amount: authoritativeAmount,
      currency: "BDT",
      status: PAYMENT_STATUSES.PROCESSING,
      gateway_status_code: "0000",
      gateway_status_message: "Session Created",
      raw_response_redacted: JSON.stringify(gwSession.raw || {}),
      created_at: Date.now(),
      verified_at: null
    });

    await repo.recordAudit({
      order_id: orderId,
      user_id: user.uid,
      actor: user.email || user.uid,
      provider,
      event_type: "PAYMENT_SESSION_CREATED",
      severity: "info",
      details: `${provider.toUpperCase()} ৳${authoritativeAmount} BDT Invoice:${invoiceNumber} PaymentID:${gwSession.paymentID}`,
      ip_address: ip
    });

    return {
      idempotentReplay: false,
      order: formatReceipt(updated),
      checkoutUrl: gwSession.checkoutUrl
    };
  } catch (err) {
    const reason = err?.message || "Gateway session creation failed.";
    await repo.updateOrder(orderId, {
      status: PAYMENT_STATUSES.FAILED,
      failure_reason: reason.slice(0, 400),
      updated_at: Date.now()
    });
    await repo.recordAudit({
      order_id: orderId,
      user_id: user.uid,
      actor: user.email || user.uid,
      provider,
      event_type: "PAYMENT_SESSION_FAILED",
      severity: "warning",
      details: `${err?.code || "ERR"}: ${reason}`,
      ip_address: ip
    });
    throw err;
  }
}

async function activateOrderFulfillment(repo, order, customerMsisdn, onSubscriptionActivated) {
  let meta = {};
  try {
    meta = typeof order.metadata_json === "string" ? JSON.parse(order.metadata_json) : {};
  } catch {
    meta = {};
  }
  meta.customerMsisdn = String(customerMsisdn || "").slice(0, 32);
  await repo.updateOrder(order.order_id, {
    metadata_json: JSON.stringify(meta)
  });

  if (order.order_type === "subscription") {
    const now = Date.now();
    const weeks = Math.max(1, Math.floor(Number(meta.weeks) || 1));
    const existingSub = await repo.getSubscription(order.user_id);
    const baseTime = Math.max(now, Number(existingSub?.paid_until) || 0, Number(existingSub?.trial_ends_at) || 0);
    const newPaidUntil = baseTime + weeks * 30 * DAY_MS;

    await repo.upsertSubscription({
      user_id: order.user_id,
      email: order.user_email || "",
      plan_code: order.plan_code || `monthly_${weeks}`,
      status: "active",
      active_order_id: order.order_id,
      trial_started_at: Number(existingSub?.trial_started_at) || now,
      trial_ends_at: Number(existingSub?.trial_ends_at) || now,
      paid_until: newPaidUntil,
      last_verified_at: now,
      updated_at: now
    });

    if (typeof onSubscriptionActivated === "function") {
      await onSubscriptionActivated({
        order,
        weeks,
        paidUntil: newPaidUntil
      });
    }
  }
}

export async function verifyAndFinalizeOrder({
  env,
  repo,
  order,
  provider,
  gatewayPaymentId = "",
  actor = "gateway-callback",
  ip = "",
  simulationVerifyHook = null,
  onSubscriptionActivated = null
}) {
  if (!order) {
    throw new PaymentError("Order not found.", 404, "ORDER_NOT_FOUND");
  }
  if (TERMINAL_PAYMENT_STATUSES.has(order.status)) {
    return {
      order: formatReceipt(order),
      alreadyFinalized: true
    };
  }
  if (Date.now() > Number(order.expires_at)) {
    const expired = await repo.updateOrder(order.order_id, {
      status: PAYMENT_STATUSES.EXPIRED,
      failure_reason: "Payment session expired before verification.",
      updated_at: Date.now()
    });
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor,
      provider,
      event_type: "PAYMENT_EXPIRED",
      severity: "warning",
      details: `Order ${order.invoice_number} expired.`,
      ip_address: ip
    });
    return { order: formatReceipt(expired), alreadyFinalized: false };
  }

  if (inFlightOrderVerifications.has(order.order_id)) {
    throw new PaymentError("Verification is already in progress for this order.", 409, "VERIFICATION_IN_PROGRESS");
  }
  inFlightOrderVerifications.add(order.order_id);

  try {
    const targetPid = String(gatewayPaymentId || order.gateway_payment_id || "").trim();
    if (!targetPid) {
      throw new PaymentError("Missing gateway payment reference ID.", 400, "MISSING_GATEWAY_PAYMENT_ID");
    }
    if (order.gateway_payment_id && order.gateway_payment_id !== targetPid) {
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "GATEWAY_PAYMENT_ID_MISMATCH",
        severity: "critical",
        details: `Expected ${order.gateway_payment_id}, got ${targetPid}`,
        ip_address: ip
      });
      throw new PaymentError("Gateway Payment ID mismatch.", 400, "PAYMENT_ID_MISMATCH");
    }

    let gwResp;
    if (typeof simulationVerifyHook === "function") {
      if (isProductionEnv(env)) {
        throw new PaymentError("Simulation hooks are forbidden in production.", 403, "SIMULATION_FORBIDDEN");
      }
      gwResp = await simulationVerifyHook({ order, paymentID: targetPid });
    } else if (provider === "bkash") {
      gwResp = await BkashGateway.executePayment(env, targetPid);
      if (gwResp?.transactionStatus !== "Completed") {
        const queried = await BkashGateway.queryPayment(env, targetPid);
        if (queried?.transactionStatus === "Completed") gwResp = queried;
      }
    } else {
      gwResp = await NagadGatewayAdapter.verifyTransaction(env, targetPid);
    }

    const txStatus = String(gwResp?.transactionStatus || gwResp?.status || "").trim();
    const statusCode = String(gwResp?.statusCode || gwResp?.statusCode || "").trim();
    const gwTrxId = String(gwResp?.trxID || gwResp?.issuerPaymentRefNo || "").trim().toUpperCase();
    const gwAmount = Number(gwResp?.amount);
    const gwCurrency = String(gwResp?.currency || "BDT").trim().toUpperCase();
    const gwInvoice = String(gwResp?.merchantInvoiceNumber || gwResp?.orderId || "").trim();

    const isGatewayCompleted =
      provider === "bkash"
        ? statusCode === "0000" && txStatus === "Completed"
        : (txStatus === "Success" || txStatus === "Completed") && (statusCode === "0000" || statusCode === "00_0000_000");

    if (!isGatewayCompleted) {
      const nextStatus =
        /cancel/i.test(txStatus) ? PAYMENT_STATUSES.CANCELLED
          : /fail|declin/i.test(txStatus) ? PAYMENT_STATUSES.FAILED
            : PAYMENT_STATUSES.FAILED;
      const failedOrder = await repo.updateOrder(order.order_id, {
        status: nextStatus,
        gateway_transaction_id: gwTrxId || order.gateway_transaction_id || "",
        failure_reason: String(gwResp?.statusMessage || gwResp?.message || `Gateway status: ${txStatus || "Unverified"}`).slice(0, 400),
        updated_at: Date.now()
      });
      await repo.createTransaction({
        id: crypto.randomUUID(),
        order_id: order.order_id,
        invoice_number: order.invoice_number,
        user_id: order.user_id,
        provider,
        gateway_payment_id: targetPid,
        gateway_transaction_id: gwTrxId,
        amount: Number(order.amount),
        currency: "BDT",
        status: nextStatus,
        gateway_status_code: statusCode,
        gateway_status_message: String(gwResp?.statusMessage || txStatus || "Failed").slice(0, 200),
        raw_response_redacted: JSON.stringify(redactSensitiveFields(gwResp)),
        created_at: Date.now(),
        verified_at: null
      });
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "PAYMENT_VERIFICATION_FAILED",
        severity: "warning",
        details: `Gateway did not confirm payment (${statusCode} / ${txStatus})`,
        ip_address: ip
      });
      return { order: formatReceipt(failedOrder), alreadyFinalized: false };
    }

    // Strict Amount, Currency, Invoice, and Duplicate TrxID Enforcement
    if (!Number.isFinite(gwAmount) || Math.abs(gwAmount - Number(order.amount)) > 0.01 || gwCurrency !== "BDT") {
      const reason = `Strict amount/currency verification failed. Expected ${order.amount} BDT, got ${gwAmount} ${gwCurrency}.`;
      const failed = await repo.updateOrder(order.order_id, {
        status: PAYMENT_STATUSES.FAILED,
        failure_reason: reason,
        updated_at: Date.now()
      });
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "PAYMENT_AMOUNT_MISMATCH",
        severity: "critical",
        details: reason,
        ip_address: ip
      });
      return { order: formatReceipt(failed), alreadyFinalized: false };
    }

    if (gwInvoice && gwInvoice !== order.invoice_number) {
      const reason = `Invoice mismatch. Expected ${order.invoice_number}, got ${gwInvoice}.`;
      const failed = await repo.updateOrder(order.order_id, {
        status: PAYMENT_STATUSES.FAILED,
        failure_reason: reason,
        updated_at: Date.now()
      });
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "PAYMENT_INVOICE_MISMATCH",
        severity: "critical",
        details: reason,
        ip_address: ip
      });
      return { order: formatReceipt(failed), alreadyFinalized: false };
    }

    if (!gwTrxId) {
      const reason = "Gateway did not return a valid Transaction ID.";
      const failed = await repo.updateOrder(order.order_id, {
        status: PAYMENT_STATUSES.UNKNOWN,
        failure_reason: reason,
        updated_at: Date.now()
      });
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "PAYMENT_MISSING_TRX_ID",
        severity: "critical",
        details: reason,
        ip_address: ip
      });
      return { order: formatReceipt(failed), alreadyFinalized: false };
    }

    const dupOrder = await repo.findOrderByGatewayTrxId(provider, gwTrxId);
    if (dupOrder && dupOrder.order_id !== order.order_id) {
      const reason = `Duplicate gateway Transaction ID ${gwTrxId} already bound to ${dupOrder.order_id}.`;
      const failed = await repo.updateOrder(order.order_id, {
        status: PAYMENT_STATUSES.FAILED,
        failure_reason: reason,
        updated_at: Date.now()
      });
      await repo.recordAudit({
        order_id: order.order_id,
        user_id: order.user_id,
        actor,
        provider,
        event_type: "DUPLICATE_TRX_PREVENTED",
        severity: "critical",
        details: reason,
        ip_address: ip
      });
      return { order: formatReceipt(failed), alreadyFinalized: false };
    }

    const verifiedAt = Date.now();
    const customerMsisdn = String(gwResp?.customerMsisdn || gwResp?.payerAccount || "").slice(0, 32);

    await repo.createTransaction({
      id: crypto.randomUUID(),
      order_id: order.order_id,
      invoice_number: order.invoice_number,
      user_id: order.user_id,
      provider,
      gateway_payment_id: targetPid,
      gateway_transaction_id: gwTrxId,
      payer_reference: customerMsisdn,
      customer_msisdn: customerMsisdn,
      amount: gwAmount,
      currency: "BDT",
      status: PAYMENT_STATUSES.SUCCESS,
      gateway_status_code: statusCode,
      gateway_status_message: String(gwResp?.statusMessage || "Completed").slice(0, 200),
      raw_response_redacted: JSON.stringify(redactSensitiveFields(gwResp)),
      created_at: verifiedAt,
      verified_at: verifiedAt
    });

    await repo.updateOrder(order.order_id, {
      gateway_payment_id: targetPid,
      gateway_transaction_id: gwTrxId,
      status: PAYMENT_STATUSES.SUCCESS,
      failure_reason: "",
      updated_at: verifiedAt,
      verified_at: verifiedAt
    });

    const latestOrder = await repo.findOrderById(order.order_id);
    await activateOrderFulfillment(repo, latestOrder, customerMsisdn, onSubscriptionActivated);

    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor,
      provider,
      event_type: "PAYMENT_VERIFIED_SUCCESS",
      severity: "info",
      details: `${provider.toUpperCase()} ৳${gwAmount} BDT TrxID:${gwTrxId} Invoice:${order.invoice_number}`,
      ip_address: ip
    });

    return {
      order: formatReceipt(await repo.findOrderById(order.order_id)),
      alreadyFinalized: false
    };
  } finally {
    inFlightOrderVerifications.delete(order.order_id);
  }
}

export async function handleGatewayCallback({
  env,
  repo,
  provider,
  queryParams,
  ip = "",
  simulationVerifyHook = null,
  onSubscriptionActivated = null
}) {
  const orderId = sanitizeIdParam(queryParams?.orderId || queryParams?.order_id || "", 96);
  const cbSig = String(queryParams?.cbSig || "").trim();
  const paymentID = sanitizeIdParam(
    queryParams?.paymentID || queryParams?.payment_ref_id || queryParams?.paymentId || "",
    128
  );
  const cbStatus = String(queryParams?.status || "").trim().toLowerCase();

  let order = orderId ? await repo.findOrderById(orderId) : null;
  if (!order && paymentID) {
    order = await repo.findOrderByGatewayPaymentId(provider, paymentID);
  }

  const sigValid = order ? await verifyCallbackToken(env, order, cbSig) : false;

  await repo.recordCallback({
    id: crypto.randomUUID(),
    order_id: order?.order_id || orderId || "",
    provider,
    gateway_payment_id: paymentID,
    gateway_transaction_id: sanitizeIdParam(queryParams?.trxID || "", 64),
    callback_status: cbStatus,
    signature_valid: sigValid,
    source_ip: ip,
    payload_json: JSON.stringify(redactSensitiveFields(queryParams || {})),
    processed: 0,
    processing_result: sigValid ? "signature_verified" : "signature_invalid",
    received_at: Date.now()
  });

  if (!order) {
    throw new PaymentError("Callback order record not found.", 404, "CALLBACK_ORDER_NOT_FOUND");
  }
  if (!sigValid) {
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor: "gateway-callback",
      provider,
      event_type: "CALLBACK_INVALID_SIGNATURE",
      severity: "critical",
      details: `Rejected callback with invalid HMAC state token for ${order.invoice_number}`,
      ip_address: ip
    });
    throw new PaymentError("Invalid callback security signature.", 403, "INVALID_CALLBACK_SIGNATURE");
  }

  if (TERMINAL_PAYMENT_STATUSES.has(order.status)) {
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor: "gateway-callback",
      provider,
      event_type: "DUPLICATE_CALLBACK_IGNORED",
      severity: "info",
      details: `Order ${order.invoice_number} already terminal (${order.status}); idempotent replay handled.`,
      ip_address: ip
    });
    return { order: formatReceipt(order), duplicate: true };
  }

  if (Date.now() > Number(order.expires_at)) {
    const expired = await repo.updateOrder(order.order_id, {
      status: PAYMENT_STATUSES.EXPIRED,
      failure_reason: "Payment session expired.",
      updated_at: Date.now()
    });
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor: "gateway-callback",
      provider,
      event_type: "CALLBACK_EXPIRED_ORDER",
      severity: "warning",
      details: `Callback arrived after expiry for ${order.invoice_number}`,
      ip_address: ip
    });
    return { order: formatReceipt(expired), duplicate: false };
  }

  if (cbStatus === "cancel" || cbStatus === "cancelled") {
    const cancelled = await repo.updateOrder(order.order_id, {
      status: PAYMENT_STATUSES.CANCELLED,
      failure_reason: "Customer cancelled payment on gateway checkout.",
      updated_at: Date.now()
    });
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor: "gateway-callback",
      provider,
      event_type: "PAYMENT_CANCELLED",
      severity: "info",
      details: `Customer cancelled ${provider.toUpperCase()} payment ${order.invoice_number}`,
      ip_address: ip
    });
    return { order: formatReceipt(cancelled), duplicate: false };
  }

  if (cbStatus === "failure" || cbStatus === "failed") {
    const failed = await repo.updateOrder(order.order_id, {
      status: PAYMENT_STATUSES.FAILED,
      failure_reason: "Payment failed or declined on gateway checkout.",
      updated_at: Date.now()
    });
    await repo.recordAudit({
      order_id: order.order_id,
      user_id: order.user_id,
      actor: "gateway-callback",
      provider,
      event_type: "PAYMENT_FAILED_CALLBACK",
      severity: "warning",
      details: `Gateway reported failure for ${order.invoice_number}`,
      ip_address: ip
    });
    return { order: formatReceipt(failed), duplicate: false };
  }

  // NEVER activate on cbStatus === 'success' alone — ALWAYS perform authoritative backend verification!
  return verifyAndFinalizeOrder({
    env,
    repo,
    order,
    provider,
    gatewayPaymentId: paymentID || order.gateway_payment_id,
    actor: "gateway-callback",
    ip,
    simulationVerifyHook,
    onSubscriptionActivated
  });
}

export async function processAdminRefund({
  env,
  repo,
  adminUser,
  body,
  ip = "",
  simulationRefundHook = null
}) {
  if (!adminUser) {
    throw new PaymentError("Admin authorization required for refunds.", 403, "ADMIN_REQUIRED");
  }
  const orderId = sanitizeIdParam(body?.orderId || body?.order_id || "", 96);
  const order = await repo.findOrderById(orderId);
  if (!order) {
    throw new PaymentError("Order not found.", 404, "ORDER_NOT_FOUND");
  }
  if (order.status !== PAYMENT_STATUSES.SUCCESS) {
    throw new PaymentError("Only verified SUCCESS payments can be refunded.", 400, "ORDER_NOT_REFUNDABLE");
  }
  if (!order.gateway_transaction_id) {
    throw new PaymentError("Order has no gateway transaction ID to refund.", 400, "MISSING_TRX_ID");
  }

  const existingRefunds = await repo.getRefundsForOrder(order.order_id);
  const alreadyRefunded = existingRefunds
    .filter((r) => r.status === PAYMENT_STATUSES.SUCCESS)
    .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const maxRefundable = Math.max(0, Number(order.amount) - alreadyRefunded);
  const requestedAmount = body?.amount !== undefined && body?.amount !== null && body?.amount !== ""
    ? sanitizeAmountBdt(body.amount)
    : maxRefundable;

  if (requestedAmount <= 0 || requestedAmount > maxRefundable + 0.001) {
    throw new PaymentError(`Refund amount exceeds remaining refundable balance (৳${maxRefundable}).`, 400, "REFUND_EXCEEDS_AMOUNT");
  }

  const reason = String(body?.reason || "Admin authorized refund").trim().slice(0, 200) || "Admin authorized refund";
  const refundId = `RFD-${Date.now().toString(36).toUpperCase()}-${bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase()}`;

  let gwRes;
  if (typeof simulationRefundHook === "function") {
    if (isProductionEnv(env)) {
      throw new PaymentError("Simulation hooks are forbidden in production.", 403, "SIMULATION_FORBIDDEN");
    }
    gwRes = await simulationRefundHook({ order, amount: requestedAmount, reason });
  } else if (order.provider === "bkash") {
    gwRes = await BkashGateway.refundPayment(env, {
      paymentID: order.gateway_payment_id,
      amount: requestedAmount,
      trxID: order.gateway_transaction_id,
      sku: order.plan_code || "ORDER",
      reason
    });
  } else {
    gwRes = await NagadGatewayAdapter.refundPayment(env, {
      order,
      amount: requestedAmount,
      reason
    });
  }

  const refundCompleted =
    String(gwRes?.transactionStatus || "").toLowerCase() === "completed" ||
    String(gwRes?.statusCode || "") === "0000";
  const refundStatus = refundCompleted ? PAYMENT_STATUSES.SUCCESS : PAYMENT_STATUSES.FAILED;
  const refundTrxId = String(gwRes?.refundTrxID || gwRes?.trxID || "").trim();
  const completedAt = refundCompleted ? Date.now() : null;

  const refundRecord = {
    refund_id: refundId,
    order_id: order.order_id,
    invoice_number: order.invoice_number,
    user_id: order.user_id,
    provider: order.provider,
    gateway_payment_id: order.gateway_payment_id || "",
    original_trx_id: order.gateway_transaction_id,
    refund_trx_id: refundTrxId,
    amount: requestedAmount,
    currency: "BDT",
    reason,
    status: refundStatus,
    initiated_by: adminUser.email || adminUser.uid,
    raw_response_redacted: JSON.stringify(redactSensitiveFields(gwRes || {})),
    created_at: Date.now(),
    completed_at: completedAt
  };
  await repo.createRefund(refundRecord);

  if (refundCompleted) {
    await repo.updateOrder(order.order_id, {
      status: PAYMENT_STATUSES.REFUNDED,
      updated_at: Date.now()
    });
    if (order.order_type === "subscription") {
      const sub = await repo.getSubscription(order.user_id);
      if (sub && sub.active_order_id === order.order_id) {
        await repo.upsertSubscription({
          ...sub,
          status: "refunded",
          paid_until: Date.now(),
          updated_at: Date.now()
        });
      }
    }
  }

  await repo.recordAudit({
    order_id: order.order_id,
    user_id: order.user_id,
    actor: adminUser.email || adminUser.uid,
    provider: order.provider,
    event_type: refundCompleted ? "PAYMENT_REFUNDED" : "PAYMENT_REFUND_FAILED",
    severity: refundCompleted ? "info" : "warning",
    details: `Refund ৳${requestedAmount} BDT TrxID:${order.gateway_transaction_id} RefundTrx:${refundTrxId || "N/A"} Reason:${reason}`,
    ip_address: ip
  });

  if (!refundCompleted) {
    throw new PaymentError(
      String(gwRes?.statusMessage || "Gateway refund request did not complete."),
      502,
      "REFUND_FAILED",
      { refund: refundRecord }
    );
  }

  return {
    refund: refundRecord,
    order: formatReceipt(await repo.findOrderById(order.order_id))
  };
}

export function escapeCsvCell(val) {
  let str = String(val === null || val === undefined ? "" : val);
  // Prevent CSV formula injection in Excel / Google Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAdminPaymentsCsv(orders) {
  const headers = [
    "Order ID",
    "Invoice Number",
    "User ID",
    "User Email",
    "Provider",
    "Order Type",
    "Item Title",
    "Amount (BDT)",
    "Currency",
    "Gateway Payment ID",
    "Gateway Transaction ID",
    "Status",
    "Failure Reason",
    "Created At",
    "Verified At"
  ];
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const o of orders || []) {
    lines.push([
      o.orderId || o.order_id,
      o.invoiceNumber || o.invoice_number,
      o.userId || o.user_id,
      o.userEmail || o.user_email || "",
      String(o.provider || "").toUpperCase(),
      o.orderType || o.order_type || "",
      o.itemTitle || o.item_title || "",
      Number(o.amount || 0).toFixed(2),
      o.currency || "BDT",
      o.gatewayPaymentId || o.gateway_payment_id || "",
      o.gatewayTransactionId || o.gateway_transaction_id || "",
      o.status,
      o.failureReason || o.failure_reason || "",
      o.createdAt || o.created_at ? new Date(Number(o.createdAt || o.created_at)).toISOString() : "",
      o.verifiedAt || o.verified_at ? new Date(Number(o.verifiedAt || o.verified_at)).toISOString() : ""
    ].map(escapeCsvCell).join(","));
  }
  return lines.join("\r\n");
}

export async function getAdminPaymentsDashboard({ env, repo, filters = {} }) {
  const data = await repo.listAdminPayments(filters);
  const summary = computeSummaryFromRows(data.summaryRows);
  return {
    summary,
    orders: (data.orders || []).map(formatReceipt),
    refunds: data.refunds || [],
    auditLogs: data.auditLogs || [],
    capabilities: getPublicGatewayCapabilities(env)
  };
}
