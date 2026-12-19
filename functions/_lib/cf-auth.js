const DEFAULT_ADMIN_EMAIL = "hmd582600@gmail.com";
const PUBLIC_FIREBASE_API_KEY = "AIzaSyCVj0rHsze4z6hFK6w-xdocbRbytUbKQP8";

const workerRateLimits = new Map();

export function checkWorkerRateLimit(key, maxRequests = 30, windowMs = 5 * 60 * 1000) {
  const now = Date.now();
  if (workerRateLimits.size > 3000) {
    for (const [k, v] of workerRateLimits.entries()) {
      if (!v || now - v.windowStart > windowMs) workerRateLimits.delete(k);
    }
  }
  const entry = workerRateLimits.get(key);
  if (!entry || now - entry.windowStart > windowMs) {
    workerRateLimits.set(key, { windowStart: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxRequests;
}

export function getClientIpFromRequest(request) {
  return String(
    request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0] ||
      "unknown"
  ).trim();
}

export function isSameOriginOrAllowedMutation(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const reqUrl = new URL(request.url);
    const originUrl = new URL(origin);
    return reqUrl.origin === originUrl.origin;
  } catch {
    return false;
  }
}

export async function verifyFirebaseUserFromRequest(request, env) {
  const authHeader = String(request.headers.get("authorization") || "");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || token.length < 20) return null;

  const firebaseApiKey = String(env?.FIREBASE_API_KEY || "").trim() || PUBLIC_FIREBASE_API_KEY;
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken: token }),
        signal: AbortSignal.timeout(8000)
      }
    );
    if (!response.ok) return null;
    const data = await response.json();
    const user = data?.users?.[0];
    if (!user?.localId) return null;
    const email = String(user.email || "").trim().toLowerCase();
    const emailVerified = Boolean(user.emailVerified);
    const adminEmail = String(env?.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
    const isAdmin = Boolean(email && emailVerified && adminEmail && email === adminEmail);
    return {
      uid: String(user.localId),
      email,
      name: String(user.displayName || ""),
      phone: String(user.phoneNumber || ""),
      emailVerified,
      verified: emailVerified,
      isAdmin
    };
  } catch {
    return null;
  }
}
