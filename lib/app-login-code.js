"use strict";
/**
 * App Google-login handoff codes (PKCE-style, one-time).
 *
 * The local-first Android/Windows app serves its UI from
 * http://localhost:<port>, which is not an authorized domain for the
 * Firebase project, so Google sign-in cannot run inside the app origin.
 * Instead the app sends the user to the cloud login page with a PKCE
 * challenge; after Google sign-in there, the server issues a short-lived
 * one-time code bound to that challenge. The browser returns to the app
 * with the code, and the app exchanges code + verifier for the Google ID
 * token, then signs in locally with signInWithCredential.
 *
 * Codes live in memory only (never persisted, never logged), expire after
 * 3 minutes, and are deleted on first exchange attempt that matches.
 */
const crypto = require("crypto");

const APP_CODE_TTL_MS = 3 * 60 * 1000;
const MAX_PENDING_CODES = 1000;
const CHALLENGE_RE = /^[a-f0-9]{64}$/i;
const CODE_RE = /^[A-Za-z0-9_-]{32,128}$/;

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function isValidChallenge(challenge) {
  return typeof challenge === "string" && CHALLENGE_RE.test(challenge.trim());
}

/**
 * Strictly validate the app return URL supplied to the cloud login page.
 * Only http://localhost[:port]/... or http://127.0.0.1[:port]/... with no
 * embedded credentials is accepted, so the handoff can never be turned
 * into an open redirect that leaks a code to a third-party site.
 */
function validateAppReturnUrl(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 512) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:") return null;
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
  if (url.username || url.password) return null;
  return url;
}

/**
 * Validate claims from Google's tokeninfo endpoint for a Google ID token.
 * The audience must be our own OAuth client, the email must be verified
 * and match the Firebase bearer user, and the token must be unexpired.
 */
function validateGoogleIdTokenClaims(claims, { expectedAud, expectedEmail, nowSec } = {}) {
  if (!claims || typeof claims !== "object") return false;
  if (!expectedAud || String(claims.aud || "") !== String(expectedAud)) return false;
  const email = String(claims.email || "").trim().toLowerCase();
  if (!email || email !== String(expectedEmail || "").trim().toLowerCase()) return false;
  if (claims.email_verified !== true && claims.email_verified !== "true") return false;
  const exp = Number(claims.exp);
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(exp) || exp <= now) return false;
  return true;
}

class AppLoginCodeStore {
  constructor({ ttlMs = APP_CODE_TTL_MS, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.codes = new Map(); // codeHash -> { challenge, googleIdToken, expiresAt }
  }

  prune() {
    const now = this.now();
    for (const [hash, entry] of this.codes) {
      if (entry.expiresAt <= now) this.codes.delete(hash);
    }
  }

  issue({ challenge, googleIdToken }) {
    this.prune();
    if (this.codes.size >= MAX_PENDING_CODES) return null;
    const code = crypto.randomBytes(32).toString("base64url");
    this.codes.set(sha256Hex(code), {
      challenge: String(challenge).trim().toLowerCase(),
      googleIdToken: String(googleIdToken),
      expiresAt: this.now() + this.ttlMs
    });
    return code;
  }

  /**
   * Exchange code + PKCE verifier for the stored Google ID token.
   * Single-use: the entry is deleted whether the verifier matches or not,
   * so a leaked code cannot be brute-forced against many verifiers.
   * Returns the googleIdToken, or null on any failure.
   */
  exchange({ code, verifier }) {
    this.prune();
    if (typeof code !== "string" || !CODE_RE.test(code)) return null;
    if (typeof verifier !== "string" || verifier.length < 32 || verifier.length > 256) return null;
    const hash = sha256Hex(code);
    const entry = this.codes.get(hash);
    if (!entry) return null;
    this.codes.delete(hash);
    if (entry.expiresAt <= this.now()) return null;
    const actual = Buffer.from(sha256Hex(verifier), "hex");
    const expected = Buffer.from(entry.challenge, "hex");
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    return entry.googleIdToken;
  }
}

module.exports = {
  APP_CODE_TTL_MS,
  AppLoginCodeStore,
  isValidChallenge,
  sha256Hex,
  validateAppReturnUrl,
  validateGoogleIdTokenClaims
};
