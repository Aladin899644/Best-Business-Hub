"use strict";
/* Firestore REST access for subscription data, always with the caller's
 * Firebase ID token so firestore.rules decide: users own their account
 * doc + pending payment requests; only the admin can approve/reject or
 * change paidUntil/settings. No service account needed, and data
 * survives Render restarts (unlike the local JSON store). */
function encodeValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
function decodeValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("nullValue" in v) return null;
  return null;
}
function encodeDoc(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = encodeValue(v);
  return { fields };
}
function decodeDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) out[k] = decodeValue(v);
  const name = String(doc.name || "");
  out.id = name.split("/").pop() || out.id || "";
  return out;
}
function createSubscriptionFirestore(cfg = {}, fetchImpl) {
  const projectId = String(cfg.projectId || process.env.FIREBASE_PROJECT_ID || "").trim();
  const apiKey = String(cfg.apiKey || process.env.FIREBASE_API_KEY || "").trim();
  const databaseId = String(cfg.firestoreDatabaseId || cfg.databaseId || process.env.FIREBASE_DATABASE_ID || "(default)").trim() || "(default)";
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : fetch;
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  async function call(method, path, { token, body } = {}) {
    if (!projectId || !apiKey) throw new Error("Firestore not configured");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    if (timer.unref) timer.unref();
    try {
      const res = await doFetch(`${base}${path}${path.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.error?.message || `Firestore ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  return {
    async getDoc(coll, id, token) {
      try { return decodeDoc(await call("GET", `/${coll}/${encodeURIComponent(id)}`, { token })); }
      catch (err) { if (err.status === 404) return null; throw err; }
    },
    async createDoc(coll, id, obj, token) {
      return decodeDoc(await call("POST", `/${coll}?documentId=${encodeURIComponent(id)}`, { token, body: encodeDoc(obj) }));
    },
    async patchDoc(coll, id, obj, token) {
      const mask = Object.keys(obj).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
      return decodeDoc(await call("PATCH", `/${coll}/${encodeURIComponent(id)}?${mask}`, { token, body: encodeDoc(obj) }));
    },
    async listDocs(coll, token, pageSize = 100) {
      const data = await call("GET", `/${coll}?pageSize=${pageSize}`, { token });
      return (data.documents || []).map(decodeDoc).filter(Boolean);
    },
    async queryByUid(coll, uid, token) {
      const data = await call("POST", ":runQuery", {
        token,
        body: { structuredQuery: { from: [{ collectionId: coll }], where: { fieldFilter: { field: { fieldPath: "uid" }, op: "EQUAL", value: { stringValue: uid } } }, limit: 50 } }
      });
      return (Array.isArray(data) ? data : []).map((r) => decodeDoc(r.document)).filter(Boolean);
    }
  };
}
module.exports = { createSubscriptionFirestore, encodeDoc, decodeDoc };
