"use strict";
/**
 * Shared persistent store for hub chunk uploads / AI jobs / OCR jobs /
 * credits (live fix 2026-12-22).
 *
 * Live evidence: JSONP chunk upload progressed 7/50 then returned
 * UPLOAD_NOT_FOUND. The chunk store was a per-process Map; the AI
 * Studio / Cloud Run deployment can route consecutive requests to
 * different instances (or restart between chunks), so chunks landed
 * on one instance and the job-start hit another with an empty Map.
 * Credits (hub-credits.json) and My QR sessions had the same
 * per-instance weakness.
 *
 * This store writes through to Firestore via its REST API using the
 * app's existing web config (project + apiKey + database id from
 * firebase-applet-config.json). No Admin SDK / service account is
 * available in this deployment, so access is governed by
 * firestore.rules: the hub* collections allow get/create/update/
 * delete by unguessable document id with a bounded JSON payload,
 * and never allow list/query. Document ids are capability tokens
 * (32-byte upload ids, 24-byte job ids, SHA-256 owner hashes).
 *
 * Every operation also mirrors into a local Map cache: reads check
 * memory first, then Firestore; writes go to both. If Firestore is
 * unreachable or rules are not yet published, operations degrade to
 * memory-only (previous behaviour) and `degraded` flips true so the
 * transport ping can report it — requests never hang on the store
 * (hard per-call timeout).
 */
const crypto = require("crypto");

const STORE_TIMEOUT_MS = 8000;

function ownerHash(accountKey) {
  return crypto.createHash("sha256").update(String(accountKey || "")).digest("hex");
}

function createSharedStore(opts = {}) {
  const cfg = opts.firebaseConfig || {};
  const projectId = String(cfg.projectId || process.env.FIREBASE_PROJECT_ID || "").trim();
  const apiKey = String(cfg.apiKey || process.env.FIREBASE_API_KEY || "").trim();
  const databaseId = String(cfg.firestoreDatabaseId || cfg.databaseId || process.env.FIREBASE_DATABASE_ID || "(default)").trim() || "(default)";
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : (typeof fetch === "function" ? fetch : null);
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : STORE_TIMEOUT_MS;
  const firestoreReady = Boolean(projectId && apiKey && fetchImpl && !opts.memoryOnly);
  const memory = opts.memory instanceof Map ? opts.memory : new Map();
  let degraded = false;
  let lastErrorStatus = 0;

  const memKey = (coll, id) => `${coll}/${id}`;
  const docUrl = (coll, id) =>
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(coll)}/${encodeURIComponent(id)}?key=${encodeURIComponent(apiKey)}`;

  async function fsCall(method, coll, id, bodyObj) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const res = await fetchImpl(docUrl(coll, id), {
        method,
        headers: { "content-type": "application/json" },
        body: bodyObj ? JSON.stringify(bodyObj) : undefined,
        signal: controller.signal
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function get(coll, id, opts = {}) {
    // fresh: bypass the per-instance memory cache. Chunk-upload meta
    // read through a stale cache was one half of the live
    // missing-chunks race (parallel writers overwrote each other's
    // received list); existence checks must see Firestore truth.
    if (!opts.fresh) {
      const cached = memory.get(memKey(coll, id));
      if (cached !== undefined) return cached;
    }
    if (!firestoreReady) return memory.get(memKey(coll, id)) ?? null;
    try {
      const res = await fsCall("GET", coll, id);
      if (res.status === 404) { memory.delete(memKey(coll, id)); return null; }
      if (!res.ok) { const e=new Error(`firestore GET ${res.status}`); e.status=res.status; throw e; }
      const data = await res.json();
      const payload = data?.fields?.payload?.stringValue;
      if (typeof payload !== "string") return null;
      const obj = JSON.parse(payload);
      memory.set(memKey(coll, id), obj);
      return obj;
    } catch (err) {
      degraded = true; lastErrorStatus = Number(err?.status||0);
      console.warn("shared-store get warning:", err?.message || err);
      // Degraded (e.g. rules 403): memory copy is still valid for
      // this instance; returning null lost chunks/jobs that were
      // stored here and broke drive execution.
      return lastErrorStatus === 403 ? (memory.get(memKey(coll, id)) ?? null) : null;
    }
  }

  async function set(coll, id, obj) {
    memory.set(memKey(coll, id), obj);
    if (!firestoreReady) return false;
    try {
      const res = await fsCall("PATCH", coll, id, {
        fields: {
          payload: { stringValue: JSON.stringify(obj) },
          expiresAt: { integerValue: String(Number(obj?.expiresAt) || 0) }
        }
      });
      if (!res.ok) { const e=new Error(`firestore PATCH ${res.status}`); e.status=res.status; throw e; }
      return true;
    } catch (err) {
      degraded = true; lastErrorStatus = Number(err?.status||0);
      console.warn("shared-store set warning:", err?.message || err);
      return false;
    }
  }

  async function del(coll, id) {
    memory.delete(memKey(coll, id));
    if (!firestoreReady) return false;
    try {
      const res = await fsCall("DELETE", coll, id);
      if (!res.ok && res.status !== 404) throw new Error(`firestore DELETE ${res.status}`);
      return true;
    } catch (err) {
      degraded = true;
      console.warn("shared-store delete warning:", err?.message || err);
      return false;
    }
  }

  return {
    get, set, del,
    get mode() { return firestoreReady ? (degraded ? "firestore-degraded" : "firestore") : "memory"; },
    get degraded() { return degraded; },
    get lastErrorStatus() { return lastErrorStatus; }
  };
}

module.exports = { createSharedStore, ownerHash };
