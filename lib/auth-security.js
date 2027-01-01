"use strict";

// Login hardening helpers: new-password policy + progressive lockout.
// Pure and dependency-free so they can be unit-tested directly.

const COMMON_PASSWORDS = new Set([
  "password", "password1", "password123", "passw0rd", "12345678", "123456789",
  "1234567890", "qwerty123", "qwertyui", "11111111", "00000000", "abc12345",
  "abcd1234", "iloveyou", "admin123", "letmein1", "welcome1", "football",
  "baseball", "sunshine", "princess", "dragon123", "monkey123", "shadow123",
  "superman", "trustno1", "bangladesh", "bangladesh1", "dhaka123", "sera1234",
  "business1", "shop1234", "dokan123", "mobile123", "bkash123", "nagad123",
  "allah123", "islam123", "rahim123", "karim123", "hasan123", "sakib123",
  "tamim123", "messi123", "ronaldo7", "cricket1", "freefire", "pubg1234"
]);

const PASSWORD_RULE_BN =
  "শক্ত পাসওয়ার্ড দিন: কমপক্ষে ৮ অক্ষর, একটি ইংরেজি অক্ষর ও একটি সংখ্যা। সহজ/পরিচিত পাসওয়ার্ড চলবে না।";

// Validates a NEW password (register / reset / set-password). Existing
// passwords are never re-checked, so current users are not locked out.
function validateNewPassword(password, { email = "" } = {}) {
  const pw = typeof password === "string" ? password : "";
  if (pw.length < 8 || pw.length > 128 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
    return { ok: false, error: PASSWORD_RULE_BN };
  }
  const lower = pw.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    return { ok: false, error: "এই পাসওয়ার্ডটি খুব সহজ ও পরিচিত। অন্য একটি শক্ত পাসওয়ার্ড দিন।" };
  }
  if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|9876543210|abcdefgh|qwertyui)/.test(lower)) {
    return { ok: false, error: "পরপর সাজানো অক্ষর/সংখ্যার পাসওয়ার্ড চলবে না। অন্য একটি শক্ত পাসওয়ার্ড দিন।" };
  }
  const local = String(email || "").split("@")[0].toLowerCase().replace(/[^a-z0-9]/g, "");
  if (local.length >= 4 && lower.replace(/[^a-z0-9]/g, "").includes(local)) {
    return { ok: false, error: "পাসওয়ার্ডে নিজের ইমেইলের নাম রাখা যাবে না। অন্য একটি শক্ত পাসওয়ার্ড দিন।" };
  }
  return { ok: true };
}

// Progressive lockout keyed by caller (server uses IP + account, so an
// attacker cannot lock the real owner out from a different network).
// 5 fails/10min -> 1min, 8 -> 5min, 12 -> 15min. Success clears.
class LoginGuard {
  constructor({ now = () => Date.now(), windowMs = 10 * 60 * 1000, maxEntries = 5000 } = {}) {
    this.now = now;
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
    this.buckets = new Map();
  }

  _prune(now) {
    for (const [k, v] of this.buckets.entries()) {
      if (!v || (now - v.windowStart > this.windowMs && v.lockedUntil <= now)) {
        this.buckets.delete(k);
      }
    }
    while (this.buckets.size > this.maxEntries) {
      const first = this.buckets.keys().next().value;
      if (first === undefined) break;
      this.buckets.delete(first);
    }
  }

  check(key) {
    const now = this.now();
    const bucket = this.buckets.get(String(key || ""));
    if (bucket && bucket.lockedUntil > now) {
      return { locked: true, retryAfterSec: Math.ceil((bucket.lockedUntil - now) / 1000) };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  fail(key) {
    const now = this.now();
    if (this.buckets.size > 2000) this._prune(now);
    const k = String(key || "");
    let bucket = this.buckets.get(k);
    if (!bucket || now - bucket.windowStart > this.windowMs) {
      bucket = { windowStart: now, count: 0, lockedUntil: 0 };
      this.buckets.set(k, bucket);
    }
    bucket.count += 1;
    let lockMs = 0;
    if (bucket.count >= 12) lockMs = 15 * 60 * 1000;
    else if (bucket.count >= 8) lockMs = 5 * 60 * 1000;
    else if (bucket.count >= 5) lockMs = 60 * 1000;
    if (lockMs) bucket.lockedUntil = Math.max(bucket.lockedUntil, now + lockMs);
    return { count: bucket.count, locked: bucket.lockedUntil > now, retryAfterSec: Math.ceil(Math.max(0, bucket.lockedUntil - now) / 1000) };
  }

  success(key) {
    this.buckets.delete(String(key || ""));
  }
}

module.exports = { COMMON_PASSWORDS, PASSWORD_RULE_BN, validateNewPassword, LoginGuard };
