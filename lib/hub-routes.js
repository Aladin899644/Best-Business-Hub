const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const QRCode = require("qrcode");
const { MyQrStore, renderUploadPage, MAX_PHOTOS, MAX_PHOTO_BYTES } = require("./myqr-sessions");
const { composeAiInstructions, composeBgRemoveInstructions, composeCleanupInstructions, sanitizeBgColor } = require("./ai-photo-prompt");
const { createSharedStore, ownerHash } = require("./shared-store");

const DEFAULT_STARTING_CREDITS = 25;
const AI_ENHANCE_COST = 2;
const AI_GENERATE_COST = 2; // screenshot pricing: 2 AI Coin per generated photo
const AI_BG_REMOVE_COST = 2; // premium server AI background removal
const AI_CLEANUP_COST = 2; // Cleanup object removal (Gemini + mask)
const AI_PROCESS_TIMEOUT_MS = 75_000;
const AI_JOB_TTL_MS = 15 * 60 * 1000;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
// Deployment identity marker: /api/hub/myqr/ping and session-create
// responses carry it so the live build can be verified by direct
// navigation (round-6 My QR JSONP transport, 2026-12-21).
const MYQR_VERSION = "myqr-round6-20261221";
const TRANSPORT_VERSION = "jsonp-chunk-v4-derived-20261222";
const CHUNK_MAX_CHARS = 65536; // POST fallback chunk ceiling
const GET_CHUNK_MAX_CHARS = 8000; // JSONP GET chunk ceiling (URL length)
const CHUNK_MAX_TOTAL = 2600; // 6000-char GET chunks for ~14.5MB data-URL cap

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

// Async, fire-and-forget: a stalling sync write on deployment disk
// blocks the event loop and hangs every API request (live bug
// 2026-12-21). Callers keep the in-memory object as source of truth
// for the current request.
function writeJsonAtomic(filePath, data) {
  const snapshot = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    .then(() => fs.promises.writeFile(tmp, snapshot, "utf8"))
    .then(() => fs.promises.rename(tmp, filePath))
    .catch((err) => console.warn("hub-credits write warning:", err?.message || err));
}

function sanitizeImageDataUrl(raw) {
  const s = String(raw || "").trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(s);
  if (!match) return null;
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) return null;
  const b64 = match[2];
  // Cap ~10MB binary (~13.5MB base64)
  if (b64.length > 14_000_000) return null;
  return { mime, data: b64 };
}

function registerHubRoutes(app, deps) {
  const { storageDir, getGeminiClient, getConfiguredGeminiApiKey, getSessionUser } = deps;
  // Shared persistent store (Firestore REST, memory fallback): chunk
  // uploads, AI/OCR jobs, credits and idempotency must survive
  // requests landing on different deployment instances (live
  // UPLOAD_NOT_FOUND at chunk 7/50, 2026-12-22).
  const shared = deps.sharedStore || createSharedStore({
    firebaseConfig: deps.firebaseConfig,
    fetchImpl: deps.sharedStoreFetch
  });
  const aiTimeoutMs = Number(deps.aiProcessTimeoutMs) > 0 ? Number(deps.aiProcessTimeoutMs) : AI_PROCESS_TIMEOUT_MS;
  const creditsPath = path.join(storageDir, "hub-credits.json");

  // Owner resolution is fully synchronous, bounded and
  // exception-proof: no fs, no network, capped header scan. A
  // logged-in workspace cookie resolves via getSessionUser (in-memory
  // session map in server.js); anything unexpected falls back to the
  // guest cookie bucket instead of throwing or stalling the request.
  function resolveAccountKey(req) {
    try {
      const user = typeof getSessionUser === "function" ? getSessionUser(req) : null;
      if (user && user.email) {
        const email = String(user.email).trim().toLowerCase().slice(0, 254);
        if (email) return `user:${email}`;
      }
    } catch {}
    try {
      const cookies = String(req?.headers?.cookie || "").slice(0, 8192);
      const match = /(?:^|;\s*)sbh_guest_id=([a-zA-Z0-9_-]{8,64})/.exec(cookies);
      if (match) return `guest:${match[1]}`;
    } catch {}
    return "guest:default";
  }

  function ensureGuestCookie(req, res) {
    try {
      const cookies = String(req?.headers?.cookie || "").slice(0, 8192);
      if (!/(?:^|;\s*)sbh_guest_id=[a-zA-Z0-9_-]{8,64}/.test(cookies)) {
        const resolved = resolveAccountKey(req);
        if (resolved.startsWith("user:")) return resolved;
        const id = crypto.randomBytes(12).toString("hex");
        try {
          res.setHeader("Set-Cookie", `sbh_guest_id=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 86400}`);
        } catch {}
        return `guest:${id}`;
      }
    } catch {}
    return resolveAccountKey(req);
  }

  // CSRF guard for session creation without custom headers: the AI
  // Studio applet proxy was observed hanging on in-app requests that
  // carried X-Requested-With / JSON content type, while plain GET
  // navigation answered instantly (live evidence 2026-12-21). So the
  // modal now sends only simple requests, and creation is guarded by
  // Fetch Metadata + Origin/Referer host checks instead. Session
  // creation is low-impact (it only opens the caller's own 5-minute
  // upload window), but cross-site triggers are still blocked.
  function myQrCreateAllowed(req) {
    try {
      const site = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
      if (site === "cross-site") return false;
      const hosts = new Set([
        String(req.headers.host || "").split(",")[0].trim().toLowerCase(),
        String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase()
      ].filter(Boolean));
      for (const header of ["origin", "referer"]) {
        const value = String(req.headers[header] || "").trim().slice(0, 2048);
        if (!value) continue;
        try {
          const host = new URL(value).host.toLowerCase();
          if (host && hosts.size && !hosts.has(host)) return false;
        } catch {
          return false;
        }
      }
      // same-origin / same-site / none (direct navigation) and
      // header-less non-browser clients are allowed.
      return true;
    } catch {
      return false;
    }
  }

  // Round 6 transport change: live evidence showed direct GET
  // navigation to the My QR API answering in ~1s while in-app fetch
  // from the embedded hub iframe hung past every deadline. Script-tag
  // (JSONP-style) loading behaves like navigation/static script
  // loading, so session create + poll + ping accept ?callback=<name>
  // and answer application/javascript "<name>(<json>);". The callback
  // name is strictly validated; without a callback, responses stay
  // plain JSON exactly as before.
  const MYQR_CALLBACK_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
  function myQrCallbackName(req) {
    const raw = req?.query?.callback;
    if (raw === undefined) return null;
    const name = String(raw);
    return MYQR_CALLBACK_RE.test(name) ? name : "";
  }
  // Returns false when an invalid callback was rejected (response sent).
  function sendMyQr(req, res, status, payload) {
    const callback = myQrCallbackName(req);
    res.setHeader("cache-control", "no-store");
    if (callback === "") {
      return res.status(400).json({ error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
    }
    if (!callback) return res.status(status).json(payload);
    const body = JSON.stringify(payload)
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
    res.setHeader("content-type", "application/javascript; charset=utf-8");
    res.setHeader("x-content-type-options", "nosniff");
    // Script elements only execute reliably on 200; creation success
    // is 201 in JSON mode and 200 in JSONP mode.
    return res.status(status === 201 ? 200 : status).send(`${callback}(${body});`);
  }
  // JSONP mutating endpoints (chunk upload / job start): always HTTP
  // 200 in JSONP mode so the script reliably executes; the real
  // status travels in payload.httpStatus. Plain JSON keeps status.
  function sendJsonpOk(req, res, status, payload) {
    if (myQrCallbackName(req)) return sendMyQr(req, res, 200, { ...payload, httpStatus: status });
    res.setHeader("cache-control", "no-store");
    return res.status(status).json(payload);
  }
  function myQrTokenOk(session, tokenRaw) {
    const token = String(tokenRaw || "");
    if (!session || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return false;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const storedHash = String(session.tokenHash || "");
    return storedHash.length === 64 &&
      crypto.timingSafeEqual(Buffer.from(tokenHash), Buffer.from(storedHash));
  }
  const MYQR_BEACON_GIF = Buffer.from("R0lGODlhAQABAAAAACw=", "base64");
  function sendMyQrBeacon(res, status) {
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", "image/gif");
    res.setHeader("x-myqr-version", MYQR_VERSION);
    return res.status(status).send(MYQR_BEACON_GIF);
  }

  // Loaded once at startup and kept in memory: reading the ledger with
  // sync fs on every request risks the same event-loop stall that hung
  // My QR session creation on the deployment (2026-12-21).

  // ---- Simple-request body parsing (live transport fix 2026-12-22) ----
  // Premium bg-remove job start failed within seconds live and OCR
  // spun >120s, balance unchanged: large application/json POSTs
  // (base64 image) do not reliably traverse the AI Studio applet
  // proxy, the same family as the My QR fetch hangs. Clients now
  // send multipart/form-data (a CORS "simple request", binary image
  // instead of +33% base64) with a text/plain JSON fallback; plain
  // JSON stays accepted for tests/legacy clients. Parse errors and
  // oversize bodies answer JSON Bengali errors (express.json answered
  // HTML, which the client could only show as a generic failure).
  function parseMultipart(buffer, boundary) {
    const body = {};
    const delimiter = Buffer.from(`--${boundary}`);
    let start = buffer.indexOf(delimiter);
    while (start !== -1) {
      start += delimiter.length;
      if (buffer[start] === 45 && buffer[start + 1] === 45) break; // closing --
      if (buffer[start] === 13 && buffer[start + 1] === 10) start += 2;
      else if (buffer[start] === 10) start += 1;
      const headerEnd = buffer.indexOf("\r\n\r\n", start);
      if (headerEnd === -1) break;
      const headers = buffer.slice(start, headerEnd).toString("utf8");
      const dataStart = headerEnd + 4;
      const next = buffer.indexOf(delimiter, dataStart);
      if (next === -1) break;
      let dataEnd = next;
      if (buffer[dataEnd - 2] === 13 && buffer[dataEnd - 1] === 10) dataEnd -= 2;
      else if (buffer[dataEnd - 1] === 10) dataEnd -= 1;
      const nameMatch = /name="([^"]+)"/.exec(headers);
      if (nameMatch) {
        const name = nameMatch[1].slice(0, 64);
        const fileMatch = /filename="([^"]*)"/.exec(headers);
        const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headers);
        const data = buffer.slice(dataStart, dataEnd);
        if (fileMatch && fileMatch[1]) {
          const mime = (typeMatch ? typeMatch[1].trim().toLowerCase() : "application/octet-stream").slice(0, 80);
          const dataUrl = `data:${mime};base64,${data.toString("base64")}`;
          body[name] = dataUrl;
          if (name === "image") body.imageDataUrl = dataUrl;
          if (name === "mask") body.maskDataUrl = dataUrl;
          if (name === "file") body.fileDataUrl = dataUrl;
        } else {
          const value = data.toString("utf8");
          body[name] = value === "true" ? true : value === "false" ? false : value;
        }
      }
      start = next;
    }
    return body;
  }
  function simpleBody(limitBytes) {
    return (req, res, next) => {
      const chunks = [];
      let total = 0;
      let rejected = false;
      req.on("data", (chunk) => {
        if (rejected) return;
        total += chunk.length;
        if (total > limitBytes) {
          rejected = true;
          res.setHeader("cache-control", "no-store");
          return res.status(413).json({ code: "PAYLOAD_TOO_LARGE", error: "ফাইলটি অনেক বড়। ছোট ছবি দিয়ে আবার চেষ্টা করুন।" });
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (rejected) return;
        const buffer = Buffer.concat(chunks);
        const ctype = String(req.headers["content-type"] || "").toLowerCase();
        try {
          if (ctype.startsWith("multipart/form-data")) {
            const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(ctype);
            if (!boundary) throw new Error("NO_BOUNDARY");
            req.body = parseMultipart(buffer, (boundary[1] || boundary[2]).trim());
          } else if (ctype.startsWith("application/x-www-form-urlencoded")) {
            req.body = Object.fromEntries(new URLSearchParams(buffer.toString("utf8")));
          } else {
            const text = buffer.toString("utf8").trim();
            req.body = text ? JSON.parse(text) : {};
          }
        } catch {
          res.setHeader("cache-control", "no-store");
          return res.status(400).json({ code: "BAD_BODY", error: "অনুরোধটি পড়া যায়নি। আবার চেষ্টা করুন।" });
        }
        return next();
      });
      req.on("error", () => {
        if (rejected) return;
        rejected = true;
        res.setHeader("cache-control", "no-store");
        return res.status(400).json({ code: "UPLOAD_FAILED", error: "ছবি পাঠানো যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।" });
      });
    };
  }


  // ---- Chunked upload transport (live fix 2026-12-22, round 2) ----
  // Even multipart/text POSTs carrying a 215KB+ image timed out in
  // the AI Studio applet proxy, while tiny GET/JSONP (My QR) works.
  // So the image data-URL is split into <=48KB slices; each slice is
  // one small text/plain (or urlencoded) POST, the server assembles
  // by upload id, and the job-start POST then carries only small
  // fields + the upload id. Polling stays GET/JSONP as before.
  const UPLOAD_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
  // Upload meta/chunks live in the shared store, not a per-process
  // Map: consecutive chunk requests may hit different instances.
  // Unguessable ids (>=32 chars, the JSONP client always sends 64
  // hex) act as capability tokens, so an owner-cookie change between
  // chunks no longer yields UPLOAD_NOT_FOUND; short legacy ids stay
  // owner-scoped.
  // Received/missing is DERIVED from chunk-doc existence, never from
  // a received list stored on the meta doc. Live 2026-12-22: with
  // the shared store live, chunks 41-45/50 were reported missing —
  // parallel chunk writers each read meta, appended their index and
  // wrote the whole meta back, so concurrent writes overwrote each
  // other's received entries (plus per-instance stale meta cache).
  // Chunk docs are write-once per index, so probing them is atomic.
  async function probeChunks(meta, withData) {
    const parts = new Array(meta.total).fill(null);
    for (let base = 0; base < meta.total; base += 20) {
      const batch = [];
      for (let i = base; i < Math.min(meta.total, base + 20); i += 1) {
        batch.push(shared.get("hubUploadChunks", `${meta.id}_${i}`, { fresh: true })
          .then((doc) => { parts[i] = doc && typeof doc.data === "string" ? doc.data : null; })
          .catch(() => { parts[i] = null; }));
      }
      await Promise.all(batch);
    }
    const missing = [];
    for (let i = 0; i < meta.total; i += 1) if (parts[i] === null) missing.push(i);
    return { parts: withData ? parts : null, missing, received: meta.total - missing.length };
  }
  function uploadView(meta, probe) {
    return {
      ok: probe.missing.length === 0, uploadId: meta.id, received: probe.received,
      total: meta.total, complete: probe.missing.length === 0,
      missing: probe.missing.slice(0, 64), missingCount: probe.missing.length,
      version: TRANSPORT_VERSION, storeMode: shared.mode
    };
  }
  function uploadOwnerOk(meta, accountKey) {
    return meta.id.length >= 32 || meta.ownerHash === ownerHash(accountKey);
  }
  async function getUploadMeta(uploadId) {
    const meta = await shared.get("hubUploads", uploadId, { fresh: true });
    if (!meta || Number(meta.expiresAt) < Date.now()) return null;
    return meta;
  }
  // Ack a chunk only after the shared-store write really succeeded;
  // a swallowed Firestore failure previously acked chunks that were
  // never stored. Memory mode (no Firestore configured) accepts.
  async function setSharedChecked(coll, id, obj) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const persisted = await shared.set(coll, id, obj);
      if (persisted || !String(shared.mode).startsWith("firestore")) return true;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
    return false;
  }
  async function deleteUpload(uploadId, total) {
    const jobs = [shared.del("hubUploads", uploadId)];
    for (let i = 0; i < (total || 0); i += 1) jobs.push(shared.del("hubUploadChunks", `${uploadId}_${i}`));
    await Promise.allSettled(jobs);
  }
  // Diagnostic ping/echo: client fallback chain probes these first so
  // a dead transport fails fast with a code instead of a long spinner.
  // Ping also plants the guest cookie so chunk owner-scope is stable.
  app.get("/api/hub/transport/ping", (req, res) => {
    ensureGuestCookie(req, res);
    return sendMyQr(req, res, 200, {
      ok: true, version: TRANSPORT_VERSION, time: new Date().toISOString(),
      chunkChars: 6000, postChunkChars: 49152, maxChunks: CHUNK_MAX_TOTAL, storeMode: shared.mode
    });
  });
  app.post("/api/hub/transport/echo", simpleBody(128 * 1024), (req, res) => {
    const data = typeof req.body?.data === "string" ? req.body.data : "";
    res.setHeader("cache-control", "no-store");
    return res.json({ ok: true, version: TRANSPORT_VERSION, receivedChars: data.length });
  });
  // Shared chunk store for POST (fallback) and GET JSONP (primary).
  // Security: CSRF guard (Sec-Fetch-Site/Origin), unguessable
  // 32-byte upload id (required for GET), owner scope for short ids,
  // size caps, 15-min expiry, chunk data never logged.
  async function storeChunk(req, res, fields, viaGet) {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "আপলোড করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
    }
    const accountKey = ensureGuestCookie(req, res);
    const uploadId = String(fields.uploadId || "");
    const index = Number(fields.index);
    const total = Number(fields.total);
    const data = typeof fields.data === "string" ? fields.data : "";
    const idOk = viaGet ? /^[A-Za-z0-9_-]{32,64}$/.test(uploadId) : UPLOAD_ID_RE.test(uploadId);
    const maxChars = viaGet ? GET_CHUNK_MAX_CHARS : CHUNK_MAX_CHARS;
    if (!idOk || !Number.isInteger(index) || !Number.isInteger(total)
      || total < 1 || total > CHUNK_MAX_TOTAL || index < 0 || index >= total
      || !data || data.length > maxChars || !/^[A-Za-z0-9+/=;:,._-]+$/.test(data)) {
      return sendJsonpOk(req, res, 400, { code: "BAD_CHUNK", error: "ছবির অংশ পাঠানো যায়নি (কোড: BAD_CHUNK, HTTP 400)। আবার চেষ্টা করুন।" });
    }
    try {
      let meta = await getUploadMeta(uploadId);
      if (meta && !uploadOwnerOk(meta, accountKey)) {
        return sendJsonpOk(req, res, 404, { code: "UPLOAD_NOT_FOUND", error: "আপলোডটি পাওয়া যায়নি (কোড: UPLOAD_NOT_FOUND, HTTP 404)। আবার চেষ্টা করুন।" });
      }
      if (meta && meta.total !== total) {
        return sendJsonpOk(req, res, 409, { code: "UPLOAD_MISMATCH", error: "আপলোডের অংশ মিলছে না (কোড: UPLOAD_MISMATCH, HTTP 409)। আবার চেষ্টা করুন।" });
      }
      if (!meta) {
        // Meta is created once and never read-modify-written again:
        // parallel creators write near-identical docs (same id/total/
        // expiry window), and received state lives in the chunk
        // docs themselves, so no write can clobber another chunk.
        meta = {
          id: uploadId, ownerHash: ownerHash(accountKey), total,
          createdAt: Date.now(), expiresAt: Date.now() + AI_JOB_TTL_MS
        };
        if (!await setSharedChecked("hubUploads", uploadId, meta)) {
          return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR, HTTP 502)। আবার চেষ্টা করুন।" });
        }
      }
      // Assembled-size cap is enforced at resolve time; per-chunk and
      // total caps above already bound the worst case.
      const stored = await setSharedChecked("hubUploadChunks", `${uploadId}_${index}`, {
        uploadId, index, data, expiresAt: meta.expiresAt
      });
      if (!stored) {
        return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR, HTTP 502)। আবার চেষ্টা করুন।" });
      }
      return sendJsonpOk(req, res, 200, {
        ok: true, uploadId, index, total, stored: true,
        version: TRANSPORT_VERSION, storeMode: shared.mode
      });
    } catch (err) {
      console.warn("chunk store warning:", err?.message || err);
      return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR)। আবার চেষ্টা করুন।" });
    }
  }
  app.get("/api/hub/upload/chunk-jsonp", (req, res) => {
    const q = req.query || {};
    return storeChunk(req, res, { uploadId: q.uploadId, index: q.index, total: q.total, data: q.data }, true);
  });
  app.post("/api/hub/upload/chunk", simpleBody(128 * 1024), (req, res) => {
    return storeChunk(req, res, req.body || {}, false);
  });
  app.get("/api/hub/upload/:id/status", async (req, res) => {
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { code: "CSRF_BLOCKED", error: "আপলোডের অবস্থা জানা যায়নি।" });
    }
    const accountKey = resolveAccountKey(req);
    const meta = await getUploadMeta(String(req.params.id || "")).catch(() => null);
    if (!meta || !uploadOwnerOk(meta, accountKey)) {
      return sendMyQr(req, res, 404, { code: "UPLOAD_NOT_FOUND", error: "আপলোডটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    return sendMyQr(req, res, 200, uploadView(meta, await probeChunks(meta, false)));
  });
  // Resolve {imageUploadId|maskUploadId|fileUploadId} into data-URLs
  // assembled from the shared store (any instance). Returns
  // { body } or { httpStatus, payload } for incomplete upload.
  async function resolveChunkUploads(body, accountKey) {
    const out = { ...(body || {}) };
    const fields = [["imageUploadId", "imageDataUrl"], ["maskUploadId", "maskDataUrl"], ["fileUploadId", "fileDataUrl"]];
    for (const [idField, dataField] of fields) {
      const uploadId = String(out[idField] || "");
      if (!uploadId) continue;
      const meta = await getUploadMeta(uploadId).catch(() => null);
      if (!meta || !uploadOwnerOk(meta, accountKey)) {
        return { httpStatus: 404, payload: { code: "UPLOAD_NOT_FOUND", error: "পাঠানো ছবিটি সার্ভারে পাওয়া যায়নি (কোড: UPLOAD_NOT_FOUND, HTTP 404)। আবার চেষ্টা করুন।" } };
      }
      const probe = await probeChunks(meta, true);
      if (probe.missing.length) {
        return { httpStatus: 409, payload: { code: "UPLOAD_INCOMPLETE", received: probe.received, total: meta.total, missing: probe.missing.slice(0, 64), missingCount: probe.missing.length, error: `ছবির সব অংশ পৌঁছায়নি (${probe.received}/${meta.total})। আবার চেষ্টা করুন।` } };
      }
      const parts = probe.parts;
      const assembled = parts.join("");
      if (assembled.length > 14_500_000) {
        return { httpStatus: 413, payload: { code: "PAYLOAD_TOO_LARGE", error: "ফাইলটি অনেক বড়। ছোট ছবি দিয়ে আবার চেষ্টা করুন।" } };
      }
      out[dataField] = assembled;
      delete out[idField];
      // Keep chunks until 15-min expiry: an idempotent job-start
      // retry re-resolves the same upload id and must find it.
      // expiresAt on every doc enables Firestore TTL cleanup.
    }
    return { body: out };
  }

  const ledgerCache = readJsonSafe(creditsPath, { accounts: {}, idempotency: {} });
  if (!ledgerCache.accounts || typeof ledgerCache.accounts !== "object") ledgerCache.accounts = {};
  if (!ledgerCache.idempotency || typeof ledgerCache.idempotency !== "object") ledgerCache.idempotency = {};
  function getLedger() {
    return ledgerCache;
  }

  // Credits in the shared store too: the file ledger alone loses
  // debits/refunds when requests land on different instances.
  async function loadAccount(accountKey) {
    const sharedAcct = await shared.get("hubCredits", ownerHash(accountKey)).catch(() => null);
    if (sharedAcct && typeof sharedAcct.balance === "number" && Array.isArray(sharedAcct.transactions)) {
      getLedger().accounts[accountKey] = sharedAcct;
      return sharedAcct;
    }
    return getOrCreateAccount(getLedger(), accountKey);
  }
  async function saveAccount(accountKey) {
    const acct = getOrCreateAccount(getLedger(), accountKey);
    writeJsonAtomic(creditsPath, getLedger());
    await shared.set("hubCredits", ownerHash(accountKey), {
      balance: acct.balance, transactions: acct.transactions.slice(0, 60),
      expiresAt: Date.now() + 365 * 86400 * 1000
    }).catch(() => {});
    return acct;
  }
  function getOrCreateAccount(ledger, accountKey) {
    if (!ledger.accounts[accountKey]) {
      ledger.accounts[accountKey] = {
        balance: DEFAULT_STARTING_CREDITS,
        transactions: [
          {
            id: `tx_welcome_${Date.now()}`,
            type: "credit",
            amount: DEFAULT_STARTING_CREDITS,
            reason: "স্বাগতম ফ্রি স্টার্টার ক্রেডিট",
            createdAt: new Date().toISOString(),
            status: "completed"
          }
        ]
      };
    }
    return ledger.accounts[accountKey];
  }

  app.get("/api/hub/credits", async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const acct = await loadAccount(accountKey);
    await saveAccount(accountKey);
    return sendMyQr(req, res, 200, {
      balance: acct.balance,
      transactions: acct.transactions.slice(0, 40),
      costs: {
        enhance: AI_ENHANCE_COST,
        generate: AI_GENERATE_COST,
        bgRemove: AI_BG_REMOVE_COST,
        cleanup: AI_CLEANUP_COST
      },
      aiConfigured: Boolean(getConfiguredGeminiApiKey())
    });
  });

  app.get("/api/hub/ai-photo/status", (_req, res) => {
    res.setHeader("cache-control", "no-store");
    return res.json({
      configured: Boolean(getConfiguredGeminiApiKey()),
      provider: "Gemini Image Studio",
      model: "gemini-3.1-flash-lite-image",
      costs: {
        enhance: AI_ENHANCE_COST,
        generate: AI_GENERATE_COST,
        bgRemove: AI_BG_REMOVE_COST,
        cleanup: AI_CLEANUP_COST
      }
    });
  });

  // ---- Async AI photo jobs ----
  // Live 2026-12-22: premium bg-remove hung 6-7 min on "AI কাজ করছে"
  // with balance unchanged. The single long-held POST (large image up,
  // large image down, Gemini wait in between) stalls in the AI Studio
  // applet proxy, same transport family as the My QR fetch hangs.
  // Fix: POST only validates + debits + starts the job and answers in
  // well under a second; the client polls a simple GET (JSONP script
  // fallback) for status/result. Server timeout ends the job and
  // refunds even if the Gemini call itself never settles.
  const aiJobs = new Map();
  const aiJobByIdempotency = new Map();
  function purgeAiJobs() {
    const now = Date.now();
    for (const [id, job] of aiJobs) {
      if (now - job.createdAt > AI_JOB_TTL_MS) {
        aiJobs.delete(id);
        if (job.idempotencyKey) aiJobByIdempotency.delete(`${job.accountKey}:${job.idempotencyKey}`);
      }
    }
  }
  // Persist job state (result image split into shared chunks, doc
  // size limits) so polling any instance finds the job.
  async function persistAiJob(job) {
    try {
      const doc = {
        id: job.id, ownerHash: ownerHash(job.accountKey), accountKey: job.accountKey,
        mode: job.mode, cost: job.cost, debitTxId: job.debitTxId,
        idempotencyKey: job.idempotencyKey || "", status: job.status,
        createdAt: job.createdAt, refunded: Boolean(job.refunded),
        error: job.error || null, expiresAt: job.createdAt + AI_JOB_TTL_MS,
        resultMeta: null
      };
      if (job.status === "done" && job.result?.imageDataUrl) {
        const data = job.result.imageDataUrl;
        const CH = 100000;
        const total = Math.ceil(data.length / CH);
        for (let i = 0; i < total; i += 1) {
          await shared.set("hubJobChunks", `${job.id}_${i}`, {
            jobId: job.id, index: i, data: data.slice(i * CH, (i + 1) * CH),
            expiresAt: doc.expiresAt
          });
        }
        doc.resultMeta = { total, model: job.result.model, verificationCode: job.result.verificationCode };
      }
      await shared.set("hubJobs", job.id, doc);
    } catch (err) {
      console.warn("persistAiJob warning:", err?.message || err);
    }
  }
  async function loadAiJob(jobId, accountKey) {
    purgeAiJobs();
    const local = aiJobs.get(jobId);
    if (local) return local.accountKey === accountKey ? local : null;
    const doc = await shared.get("hubJobs", jobId).catch(() => null);
    if (!doc || Number(doc.expiresAt) < Date.now() || doc.ownerHash !== ownerHash(accountKey)) return null;
    const job = {
      id: doc.id, accountKey, mode: doc.mode, cost: doc.cost,
      debitTxId: doc.debitTxId, idempotencyKey: doc.idempotencyKey,
      status: doc.status, createdAt: doc.createdAt, settled: doc.status !== "running",
      refunded: Boolean(doc.refunded), error: doc.error, result: null
    };
    if (doc.status === "done" && doc.resultMeta?.total) {
      const parts = new Array(doc.resultMeta.total);
      for (let i = 0; i < doc.resultMeta.total; i += 1) {
        const part = await shared.get("hubJobChunks", `${jobId}_${i}`).catch(() => null);
        parts[i] = part?.data || "";
      }
      job.result = {
        imageDataUrl: parts.join(""), model: doc.resultMeta.model,
        verificationCode: doc.resultMeta.verificationCode
      };
    }
    aiJobs.set(job.id, job);
    return job;
  }
  function aiJobView(job, acct) {
    acct = acct || getOrCreateAccount(getLedger(), job.accountKey);
    const view = {
      ok: job.status === "done",
      jobId: job.id,
      status: job.status,
      mode: job.mode,
      cost: job.cost,
      balance: acct.balance,
      transactions: acct.transactions.slice(0, 40),
      pollAfterMs: 2500
    };
    if (job.status === "done" && job.result) Object.assign(view, job.result);
    if (job.status === "error") {
      view.error = job.error;
      view.refunded = job.refunded;
    }
    return view;
  }
  async function refundAiJob(job) {
    if (job.refunded) return;
    job.refunded = true;
    const acct = await loadAccount(job.accountKey);
    acct.balance += job.cost;
    const origTx = acct.transactions.find((t) => t.id === job.debitTxId);
    if (origTx) origTx.status = "refunded";
    acct.transactions.unshift({
      id: `tx_refund_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      type: "refund",
      amount: job.cost,
      reason: "AI প্রসেসিং ব্যর্থ হওয়ায় ক্রেডিট ফেরত দেওয়া হয়েছে",
      createdAt: new Date().toISOString(),
      status: "completed"
    });
    acct.transactions = acct.transactions.slice(0, 60);
    await saveAccount(job.accountKey);
  }
  async function runAiJob(job, ai, parsed, instructions, maskParsed) {
    const modelId = "gemini-3.1-flash-lite-image";
    let timeoutTimer;
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: modelId,
          input: [
            { type: "image", mime_type: parsed.mime, data: parsed.data },
            ...(maskParsed ? [{ type: "image", mime_type: maskParsed.mime, data: maskParsed.data }] : []),
            { type: "text", text: instructions }
          ],
          response_format: { type: "image" },
          store: false
        }),
        new Promise((_, reject) => {
          timeoutTimer = setTimeout(() => {
            const e = new Error("AI_PROCESS_TIMEOUT");
            e.code = "AI_PROCESS_TIMEOUT";
            reject(e);
          }, aiTimeoutMs);
          if (typeof timeoutTimer.unref === "function") timeoutTimer.unref();
        })
      ]).finally(() => clearTimeout(timeoutTimer));
      if (job.settled) return; // timed out already; late result discarded
      const outImg = interaction?.output_image;
      if (!outImg?.data) throw new Error("NO_IMAGE_OUTPUT");
      job.settled = true;
      const mimeOut = outImg.mime_type || "image/png";
      job.result = {
        imageDataUrl: `data:${mimeOut};base64,${outImg.data}`,
        model: modelId,
        verificationCode: `SBH-${crypto.createHash("sha256").update(outImg.data.slice(0, 2048)).digest("hex").slice(0, 10).toUpperCase()}`
      };
      job.status = "done";
      await persistAiJob(job);
      if (job.idempotencyKey) {
        const ledger = getLedger();
        const acct = await loadAccount(job.accountKey);
        ledger.idempotency[`${job.accountKey}:${job.idempotencyKey}`] = {
          status: 200,
          payload: { ...aiJobView(job, acct) }
        };
        writeJsonAtomic(creditsPath, ledger);
      }
    } catch (err) {
      if (job.settled) return;
      job.settled = true;
      await refundAiJob(job);
      const rawMsg = String(err?.message || "");
      const status = Number(err?.status || err?.statusCode || 0);
      let userError = "AI ফটো প্রসেসিংয়ে সমস্যা হয়েছে। আপনার ক্রেডিট স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে।";
      if (err?.code === "AI_PROCESS_TIMEOUT") {
        userError = "AI প্রসেসিংয়ে বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। আপনার কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।";
      } else if (status === 403 || status === 400 || /API_KEY|PERMISSION_DENIED/i.test(rawMsg)) {
        userError = "GEMINI_API_KEY সঠিক নয় অথবা অনুমতি নেই। Settings > Secrets প্যানেলে কী যাচাই করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      } else if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
        userError = "AI ইমেজ মডেলের ফ্রি কোটা শেষ হয়েছে বা বিলিং প্রয়োজন। Settings > Secrets প্যানেলে পেইড API কী যুক্ত করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      }
      job.error = userError;
      job.status = "error";
      await persistAiJob(job);
    }
  }
  // Validates, debits and starts a job. Returns { httpStatus, payload, job }.
  async function startAiJob(body, accountKey) {
    purgeAiJobs();
    const mode = ["generate", "bg-remove", "cleanup"].includes(body.mode) ? body.mode : "enhance";
    const cost = mode === "generate" ? AI_GENERATE_COST : mode === "bg-remove" ? AI_BG_REMOVE_COST : mode === "cleanup" ? AI_CLEANUP_COST : AI_ENHANCE_COST;
    const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 96);
    const parsed = sanitizeImageDataUrl(body.imageDataUrl);
    if (!parsed) {
      return { httpStatus: 400, payload: { code: "BAD_IMAGE", error: "সঠিক JPG, PNG অথবা WebP ছবি আপলোড করুন (সর্বোচ্চ ১০ এমবি)।" } };
    }
    const ai = typeof getGeminiClient === "function" ? getGeminiClient() : null;
    if (!ai) {
      return { httpStatus: 503, payload: { code: "MISSING_API_KEY", error: "AI ফটো এডিটিং সেবাটি এখনো সক্রিয় করা হয়নি। সার্ভার সেটিংসে GEMINI_API_KEY যুক্ত করলে AI ইমেজ জেনারেট ও এনহ্যান্স চালু হবে। তবে লোকাল ক্যানভাস এডিটিং (ক্রপ, রোটেট, ব্রাইটনেস, ব্যাকগ্রাউন্ড ফিল ও প্রিন্ট শিট) এখনই সম্পূর্ণ চালু রয়েছে।" } };
    }
    if (idempotencyKey) {
      const idemHash = ownerHash(`${accountKey}:${idempotencyKey}`);
      const sharedIdem = await shared.get("hubIdempotency", idemHash).catch(() => null);
      const existingId = aiJobByIdempotency.get(`${accountKey}:${idempotencyKey}`) || sharedIdem?.jobId;
      if (existingId) {
        const existing = await loadAiJob(existingId, accountKey);
        if (existing) {
          const acct0 = await loadAccount(accountKey);
          return { httpStatus: 202, payload: aiJobView(existing, acct0), job: existing };
        }
      }
      const cached = getLedger().idempotency[`${accountKey}:${idempotencyKey}`];
      if (cached) return { httpStatus: cached.status || 200, payload: cached.payload };
    }
    const acct = await loadAccount(accountKey);
    if (acct.balance < cost) {
      return { httpStatus: 402, payload: { code: "INSUFFICIENT_CREDITS", error: `আপনার অ্যাকাউন্টে পর্যাপ্ত ক্রেডিট নেই (প্রয়োজন: ${cost}, বর্তমান: ${acct.balance})।`, balance: acct.balance } };
    }
    const maskParsed = mode === "cleanup" ? sanitizeImageDataUrl(body.maskDataUrl) : null;
    if (mode === "cleanup" && !maskParsed) {
      return { httpStatus: 400, payload: { code: "MASK_REQUIRED", error: "মুছার জায়গাটা ব্রাশ দিয়ে রঙ করে চিহ্নিত করুন।" } };
    }
    const instructions = mode === "cleanup"
      ? composeCleanupInstructions()
      : mode === "bg-remove"
      ? composeBgRemoveInstructions({ bgColor: sanitizeBgColor(body.bgColor) })
      : composeAiInstructions({
          mode,
          bgColor: body.bgColor,
          outfitPreset: body.outfitPreset,
          faceEnhance: body.faceEnhance,
          preserveSkinTone: body.preserveSkinTone,
          lightingCorrection: body.lightingCorrection,
          instructions: body.instructions,
          customPrompt: body.customPrompt
        });
    const debitTxId = `tx_debit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    acct.balance -= cost;
    acct.transactions.unshift({
      id: debitTxId,
      type: "debit",
      amount: cost,
      reason: mode === "generate" ? "AI স্টুডিও ফটো জেনারেট" : mode === "bg-remove" ? "AI নিখুঁত ব্যাকগ্রাউন্ড রিমুভ" : mode === "cleanup" ? "Cleanup ছবি থেকে মুছুন" : "AI ফটো এনহ্যান্সমেন্ট",
      createdAt: new Date().toISOString(),
      status: "completed"
    });
    acct.transactions = acct.transactions.slice(0, 60);
    await saveAccount(accountKey);
    const job = {
      id: crypto.randomBytes(24).toString("hex"),
      accountKey, mode, cost, debitTxId, idempotencyKey,
      status: "running", createdAt: Date.now(),
      settled: false, refunded: false, result: null, error: null
    };
    aiJobs.set(job.id, job);
    if (idempotencyKey) {
      aiJobByIdempotency.set(`${accountKey}:${idempotencyKey}`, job.id);
      await shared.set("hubIdempotency", ownerHash(`${accountKey}:${idempotencyKey}`), {
        jobId: job.id, expiresAt: Date.now() + AI_JOB_TTL_MS
      }).catch(() => {});
    }
    await persistAiJob(job);
    // Fire and forget: the POST answers immediately; Gemini runs async.
    runAiJob(job, ai, parsed, instructions, maskParsed).catch(() => {});
    return { httpStatus: 202, payload: aiJobView(job, acct), job };
  }

  app.post("/api/hub/ai-photo/jobs", simpleBody(12 * 1024 * 1024), async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const resolved = await resolveChunkUploads(req.body || {}, accountKey);
    if (!resolved.body) { res.setHeader("cache-control", "no-store"); return res.status(resolved.httpStatus).json(resolved.payload); }
    const { httpStatus, payload } = await startAiJob(resolved.body, accountKey);
    res.setHeader("cache-control", "no-store");
    return res.status(httpStatus).json(payload);
  });

  // Job start via JSONP GET (primary live transport): small scalar
  // params + upload ids only; the image already arrived in chunks.
  // Idempotency key makes a JSONP->POST fallback retry debit-safe.
  app.get("/api/hub/ai-photo/jobs-jsonp", async (req, res) => {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "কাজ শুরু করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
    }
    const accountKey = ensureGuestCookie(req, res);
    const q = req.query || {};
    const bool = (v) => v === "true" ? true : v === "false" ? false : undefined;
    const body = {
      mode: String(q.mode || "enhance").slice(0, 32),
      bgColor: String(q.bgColor || "").slice(0, 32),
      outfitPreset: String(q.outfitPreset || "").slice(0, 64),
      faceEnhance: bool(q.faceEnhance),
      preserveSkinTone: bool(q.preserveSkinTone),
      lightingCorrection: bool(q.lightingCorrection),
      instructions: String(q.instructions || "").slice(0, 2000),
      customPrompt: String(q.customPrompt || "").slice(0, 2000),
      imageUploadId: String(q.imageUploadId || ""),
      maskUploadId: String(q.maskUploadId || ""),
      idempotencyKey: String(q.idempotencyKey || "").slice(0, 96)
    };
    const resolved = await resolveChunkUploads(body, accountKey);
    if (!resolved.body) return sendJsonpOk(req, res, resolved.httpStatus, resolved.payload);
    const { httpStatus, payload } = await startAiJob(resolved.body, accountKey);
    return sendJsonpOk(req, res, httpStatus, payload);
  });

  app.get("/api/hub/ai-photo/jobs/:id", async (req, res) => {
    // JSONP fallback (script-tag) gets the same CSRF guard as My QR.
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "কাজটি পাওয়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    const job = await loadAiJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job) {
      return sendMyQr(req, res, 404, { error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    const acct = await loadAccount(accountKey);
    return sendMyQr(req, res, 200, aiJobView(job, acct));
  });

  // Legacy synchronous endpoint: starts a job and waits for it.
  // Kept for compatibility; new clients use /jobs + polling so no
  // single request is held open through the applet proxy.
  app.post("/api/hub/ai-photo/process", simpleBody(12 * 1024 * 1024), async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const resolved = await resolveChunkUploads(req.body || {}, accountKey);
    if (!resolved.body) return res.status(resolved.httpStatus).json(resolved.payload);
    const { httpStatus, payload, job } = await startAiJob(resolved.body, accountKey);
    if (!job) return res.status(httpStatus).json(payload);
    const deadline = Date.now() + aiTimeoutMs + 5000;
    while (job.status === "running" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    const view = aiJobView(job, await loadAccount(accountKey));
    if (job.status === "done") return res.json(view);
    return res.status(502).json(view);
  });

  // ---- OCR (OCR.space proxy, async job) ----
  // Key stays server-side: OCR_SPACE_API_KEY env (owner's free key).
  // Without it the public demo key is used with its strict limits;
  // the UI shows a Bengali note. Never expose/print the key.
  // Live 2026-12-22: extraction spun >120s with no error — one
  // long-held JSON POST through the applet proxy. Now: multipart
  // simple-request start (answers immediately) + GET/JSONP poll,
  // 45s server timeout, owner-scoped job.
  const ocrApiKey = () => String(deps.ocrApiKey || process.env.OCR_SPACE_API_KEY || "").trim();
  const ocrTimeoutMs = Number(deps.ocrTimeoutMs) > 0 ? Number(deps.ocrTimeoutMs) : 45_000;
  const ocrJobs = new Map();
  app.get("/api/hub/ocr/status", (req, res) => {
    return sendMyQr(req, res, 200, { ok: true, demo: !ocrApiKey(), provider: "OCR.space" });
  });
  async function runOcr(body) {
    const raw = String(body.fileDataUrl || body.imageDataUrl || "").trim();
    const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif|bmp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
    if (!match) {
      return { httpStatus: 400, payload: { error: "সঠিক JPG, PNG, WebP ছবি অথবা PDF ফাইল আপলোড করুন।" } };
    }
    const binaryBytes = Math.floor(match[2].length * 3 / 4);
    if (binaryBytes > 1024 * 1024) {
      return { httpStatus: 413, payload: { error: "ফাইলটি ১ এমবির বেশি। OCR.space ফ্রি সীমা ১ এমবি — ছোট ছবি/PDF দিন অথবা ছবি কমপ্রেস করে আবার চেষ্টা করুন।" } };
    }
    const language = body.language === "eng" ? "eng" : "ben";
    const engine = body.engine === 2 || body.engine === "2" ? "2" : "1";
    const form = new URLSearchParams();
    form.set("apikey", ocrApiKey() || "helloworld");
    form.set("base64Image", raw);
    form.set("language", language);
    form.set("OCREngine", engine);
    form.set("scale", body.scale === false || body.scale === "false" ? "false" : "true");
    form.set("isTable", body.isTable === true || body.isTable === "true" ? "true" : "false");
    form.set("detectOrientation", "true");
    form.set("isOverlayRequired", "false");
    const ocrFetch = typeof deps.ocrFetch === "function" ? deps.ocrFetch : fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ocrTimeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const upstream = await Promise.race([
        ocrFetch("https://api.ocr.space/parse/image", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          signal: controller.signal
        }),
        new Promise((_, reject) => {
          const t = setTimeout(() => { const e = new Error("OCR_TIMEOUT"); e.code = "OCR_TIMEOUT"; reject(e); }, ocrTimeoutMs);
          if (typeof t.unref === "function") t.unref();
        })
      ]);
      const data = await upstream.json().catch(() => null);
      if (!data) {
        return { httpStatus: 502, payload: { error: "OCR সার্ভার থেকে সঠিক উত্তর আসেনি। আবার চেষ্টা করুন।" } };
      }
      const results = Array.isArray(data.ParsedResults) ? data.ParsedResults : [];
      const text = results.map((r) => String(r?.ParsedText || "")).join("\n").trim();
      if (data.IsErroredOnProcessing || (!text && Number(data.OCRExitCode) !== 1)) {
        const rawErr = String(data.ErrorMessage || data.ErrorDetails || "");
        const hint = /limit|exceed|quota|helloworld|demo/i.test(rawErr)
          ? " ডেমো কী-র সীমা শেষ হতে পারে — নিজের ফ্রি OCR.space কী সার্ভার সেটিংসে (OCR_SPACE_API_KEY) বসালে সীমা বাড়বে।"
          : "";
        return { httpStatus: 502, payload: { error: `লেখা পড়া যায়নি। পরিষ্কার, সোজা ছবি দিয়ে আবার চেষ্টা করুন।${hint}` } };
      }
      if (!text) {
        return { httpStatus: 200, payload: { ok: true, text: "", demo: !ocrApiKey(), warning: "ছবিতে কোনো লেখা পাওয়া যায়নি। পরিষ্কার ও বড় লেখার ছবি দিয়ে আবার চেষ্টা করুন।" } };
      }
      return { httpStatus: 200, payload: { ok: true, text, demo: !ocrApiKey(), language, engine: Number(engine) } };
    } catch (err) {
      const timedOut = err?.name === "AbortError" || err?.code === "OCR_TIMEOUT";
      return { httpStatus: 502, payload: {
        error: timedOut
          ? "OCR-এ বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। ছোট ফাইল দিয়ে আবার চেষ্টা করুন।"
          : "OCR সার্ভারের সাথে সংযোগ করা যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।"
      } };
    } finally {
      clearTimeout(timer);
    }
  }
  function ocrJobView(job) {
    const view = { ok: job.status === "done", jobId: job.id, status: job.status, pollAfterMs: 2000 };
    if (job.status === "done") Object.assign(view, job.payload);
    if (job.status === "error") { view.error = job.error; view.code = job.code || "OCR_FAILED"; }
    return view;
  }
  async function persistOcrJob(job) {
    await shared.set("hubOcrJobs", job.id, {
      id: job.id, ownerHash: ownerHash(job.accountKey), status: job.status,
      createdAt: job.createdAt, payload: job.payload, error: job.error,
      code: job.code || null, expiresAt: job.createdAt + AI_JOB_TTL_MS
    }).catch(() => {});
  }
  async function startOcrJob(body, accountKey) {
    const now = Date.now();
    for (const [id, job] of ocrJobs) if (now - job.createdAt > AI_JOB_TTL_MS) ocrJobs.delete(id);
    const resolved = await resolveChunkUploads(body || {}, accountKey);
    if (!resolved.body) return { httpStatus: resolved.httpStatus, payload: resolved.payload };
    const job = {
      id: crypto.randomBytes(24).toString("hex"),
      accountKey, status: "running", createdAt: now, payload: null, error: null
    };
    ocrJobs.set(job.id, job);
    await persistOcrJob(job);
    runOcr(resolved.body).then(async ({ httpStatus, payload }) => {
      if (httpStatus >= 200 && httpStatus < 300) {
        job.status = "done"; job.payload = payload;
      } else {
        job.status = "error"; job.error = payload.error || "লেখা পড়া যায়নি। আবার চেষ্টা করুন।"; job.code = payload.code || "OCR_FAILED";
      }
      await persistOcrJob(job);
    }).catch(async () => {
      job.status = "error"; job.error = "লেখা পড়া যায়নি। আবার চেষ্টা করুন।";
      await persistOcrJob(job);
    });
    return { httpStatus: 202, payload: ocrJobView(job) };
  }
  app.post("/api/hub/ocr", simpleBody(3 * 1024 * 1024), async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const { httpStatus, payload } = await startOcrJob(req.body || {}, accountKey);
    res.setHeader("cache-control", "no-store");
    return res.status(httpStatus).json(payload);
  });
  // OCR start via JSONP GET (primary): upload id + small params.
  app.get("/api/hub/ocr-jsonp", async (req, res) => {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "OCR শুরু করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
    }
    const accountKey = ensureGuestCookie(req, res);
    const q = req.query || {};
    const { httpStatus, payload } = await startOcrJob({
      fileUploadId: String(q.fileUploadId || ""),
      language: String(q.language || "ben").slice(0, 8),
      engine: String(q.engine || "1").slice(0, 4),
      scale: q.scale === "false" ? false : true,
      isTable: q.isTable === "true"
    }, accountKey);
    return sendJsonpOk(req, res, httpStatus, payload);
  });
  app.get("/api/hub/ocr/jobs/:id", async (req, res) => {
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "কাজটি পাওয়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    let job = ocrJobs.get(String(req.params.id || ""));
    if (!job) {
      const doc = await shared.get("hubOcrJobs", String(req.params.id || "")).catch(() => null);
      if (doc && Number(doc.expiresAt) >= Date.now() && doc.ownerHash === ownerHash(accountKey)) {
        job = { id: doc.id, accountKey, status: doc.status, createdAt: doc.createdAt, payload: doc.payload, error: doc.error, code: doc.code };
        ocrJobs.set(job.id, job);
      }
    }
    if (!job || job.accountKey !== accountKey) {
      return sendMyQr(req, res, 404, { error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    return sendMyQr(req, res, 200, ocrJobView(job));
  });


  // ---- Gamma (AI presentation) proxy ----
  // Key server-side only: GAMMA_API_KEY env. Without it the tool's
  // local outline + Gamma handoff still works; UI shows Bengali note.
  const gammaApiKey = () => String(deps.gammaApiKey || process.env.GAMMA_API_KEY || "").trim();
  const gammaBase = () => String(deps.gammaApiBase || process.env.GAMMA_API_BASE || "https://public-api.gamma.app/v1.0").replace(/\/$/, "");
  app.get("/api/hub/gamma/status", (req, res) => {
    return sendMyQr(req, res, 200, { ok: true, configured: Boolean(gammaApiKey()), provider: "Gamma" });
  });
  app.post("/api/hub/gamma", express.json({ limit: "256kb" }), async (req, res) => {
    if (!gammaApiKey()) {
      return res.status(503).json({ code: "GAMMA_NOT_CONFIGURED", error: "Gamma API কী এখনো বসানো হয়নি। সার্ভার সেটিংসে GAMMA_API_KEY বসালে এখান থেকেই প্রেজেন্টেশন তৈরি হবে। ততক্ষণ আউটলাইন কপি করে Gamma ওয়েবসাইটে বসান।" });
    }
    const body = req.body || {};
    const inputText = String(body.outline || body.topic || "").trim().slice(0, 20000);
    if (!inputText) return res.status(400).json({ error: "প্রথমে বিষয় লিখুন।" });
    const numCards = Math.min(30, Math.max(3, Number(body.slideCount) || 8));
    const gammaFetch = typeof deps.gammaFetch === "function" ? deps.gammaFetch : fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const upstream = await gammaFetch(`${gammaBase()}/generations`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": gammaApiKey() },
        body: JSON.stringify({
          inputText,
          textMode: "generate",
          format: "presentation",
          numCards,
          additionalInstructions: String(body.additionalInstructions || "").slice(0, 2000)
        }),
        signal: controller.signal
      });
      const data = await upstream.json().catch(() => null);
      const generationId = data?.generationId || data?.id;
      if (!upstream.ok || !generationId) {
        return res.status(502).json({ error: "Gamma প্রেজেন্টেশন শুরু করা যায়নি। API কী ও কোটা যাচাই করে আবার চেষ্টা করুন।" });
      }
      return res.status(202).json({ ok: true, generationId, status: data.status || "pending" });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Gamma-তে বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Gamma সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।" });
    } finally { clearTimeout(timer); }
  });
  app.get("/api/hub/gamma/:id", async (req, res) => {
    if (!gammaApiKey()) return res.status(503).json({ code: "GAMMA_NOT_CONFIGURED", error: "Gamma API কী বসানো হয়নি।" });
    const gammaFetch = typeof deps.gammaFetch === "function" ? deps.gammaFetch : fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const upstream = await gammaFetch(`${gammaBase()}/generations/${encodeURIComponent(String(req.params.id || ""))}`, {
        headers: { "x-api-key": gammaApiKey() },
        signal: controller.signal
      });
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok || !data) return res.status(502).json({ error: "Gamma অবস্থা জানা যায়নি। আবার চেষ্টা করুন।" });
      return res.json({
        ok: true,
        status: data.status || "pending",
        gammaUrl: data.gammaUrl || data.url || null,
        exportUrl: data.exportUrl || null
      });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Gamma-তে বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Gamma সার্ভারের সাথে সংযোগ করা যায়নি।" });
    } finally { clearTimeout(timer); }
  });

  // ---- Datawrapper (chart) proxy ----
  // Token server-side only: DATAWRAPPER_API_TOKEN env. Local chart
  // rendering works without it; UI shows Bengali note.
  const dwToken = () => String(deps.datawrapperToken || process.env.DATAWRAPPER_API_TOKEN || "").trim();
  app.get("/api/hub/datawrapper/status", (req, res) => {
    return sendMyQr(req, res, 200, { ok: true, configured: Boolean(dwToken()), provider: "Datawrapper" });
  });
  app.post("/api/hub/datawrapper", express.json({ limit: "512kb" }), async (req, res) => {
    if (!dwToken()) {
      return res.status(503).json({ code: "DATAWRAPPER_NOT_CONFIGURED", error: "Datawrapper টোকেন এখনো বসানো হয়নি। সার্ভার সেটিংসে DATAWRAPPER_API_TOKEN বসালে এখান থেকেই Datawrapper চার্ট তৈরি হবে। ততক্ষণ লোকাল চার্ট ডাউনলোড করুন।" });
    }
    const body = req.body || {};
    const title = String(body.title || "চার্ট").trim().slice(0, 200) || "চার্ট";
    const typeMap = { bar: "d3-bars", line: "d3-lines", pie: "d3-pies" };
    const dwType = typeMap[body.type] || "d3-bars";
    const csv = String(body.csv || "").trim().slice(0, 200000);
    if (!csv || csv.split("\n").length < 2) return res.status(400).json({ error: "প্রথমে ডেটা দিন (নাম, মান)।" });
    const dwFetch = typeof deps.datawrapperFetch === "function" ? deps.datawrapperFetch : fetch;
    const headers = { authorization: `Bearer ${dwToken()}` };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const createRes = await dwFetch("https://api.datawrapper.de/v3/charts", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ title, type: dwType }),
        signal: controller.signal
      });
      const chart = await createRes.json().catch(() => null);
      if (!createRes.ok || !chart?.id) {
        return res.status(502).json({ error: "Datawrapper চার্ট তৈরি করা যায়নি। টোকেন যাচাই করে আবার চেষ্টা করুন।" });
      }
      const dataRes = await dwFetch(`https://api.datawrapper.de/v3/charts/${chart.id}/data`, {
        method: "PUT",
        headers: { ...headers, "content-type": "text/csv" },
        body: csv,
        signal: controller.signal
      });
      if (!dataRes.ok) return res.status(502).json({ error: "Datawrapper-এ ডেটা বসানো যায়নি। CSV ঠিক করে আবার চেষ্টা করুন।" });
      const pubRes = await dwFetch(`https://api.datawrapper.de/v3/charts/${chart.id}/publish`, {
        method: "POST",
        headers,
        signal: controller.signal
      });
      const published = await pubRes.json().catch(() => null);
      const publicUrl = published?.data?.publicUrl || chart.publicUrl || `https://datawrapper.dwcdn.net/${chart.id}/`;
      return res.json({ ok: true, chartId: chart.id, publicUrl, embed: `<iframe src="${publicUrl}" style="width:100%;height:480px;border:0"></iframe>` });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Datawrapper-এ বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Datawrapper সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।" });
    } finally { clearTimeout(timer); }
  });

  // ---- My QR: customer photo upload sessions ----
  const myQr = new MyQrStore(storageDir);
  try { myQr.purge(); } catch {}
  const myQrPurgeTimer = setInterval(() => { try { myQr.purge(); } catch {} }, 60 * 60 * 1000);
  if (typeof myQrPurgeTimer.unref === "function") myQrPurgeTimer.unref();

  // Watchdog: a My QR request must always answer with JSON quickly,
  // even if storage or a downstream step stalls.
  function myQrWatchdog(req, res, next) {
    return myQrWatchdogMs(8000)(req, res, next);
  }
  function myQrWatchdogMs(ms) {
    return (req, res, next) => {
      const t = setTimeout(() => {
        if (!res.headersSent) {
          sendMyQr(req, res, 503, { error: "সার্ভার ব্যস্ত আছে। একটু পরে আবার চেষ্টা করুন।", version: MYQR_VERSION });
        }
      }, ms);
      if (typeof t.unref === "function") t.unref();
      res.on("finish", () => clearTimeout(t));
      res.on("close", () => clearTimeout(t));
      next();
    };
  }

  function createMyQrSession(req, res) {
    try {
      if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
      if (!myQrCreateAllowed(req)) {
        return sendMyQr(req, res, 403, { error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
      }
      const ownerKey = ensureGuestCookie(req, res);
      const { session, token } = myQr.createSession(ownerKey);
      return sendMyQr(req, res, 201, {
        ...myQr.ownerView(session),
        version: MYQR_VERSION,
        token,
        uploadPath: `/qr-upload/${token}`
      });
    } catch (err) {
      console.error("myqr session create failed:", err?.message || err);
      return sendMyQr(req, res, 500, { error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
    }
  }

  // Deployment identity check, reachable by direct navigation:
  // GET /api/hub/myqr/ping -> { ok:true, version, time }
  app.get("/api/hub/myqr/ping", myQrWatchdog, (req, res) => {
    return sendMyQr(req, res, 200, { ok: true, version: MYQR_VERSION, time: new Date().toISOString() });
  });

  // Session creation accepts only simple requests from the modal:
  // plain GET first, then POST with a text/plain body. Both avoid
  // custom headers and JSON content type, which the AI Studio applet
  // proxy was observed hanging on from the embedded hub iframe while
  // plain GET navigation answered (2026-12-21). The JSON parser also
  // accepts text/plain so the simple POST body "{}" parses; legacy
  // application/json clients keep working. CSRF is guarded inside
  // createMyQrSession via Sec-Fetch-Site / Origin / Referer.
  const myQrCreateBody = express.json({ limit: "16kb", type: ["application/json", "text/plain"] });
  app.post("/api/hub/myqr/session", myQrWatchdog, (req, res, next) => {
    myQrCreateBody(req, res, (err) => {
      if (err) return res.status(400).json({ error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
      return next();
    });
  }, createMyQrSession);

  app.get("/api/hub/myqr/session/new", myQrWatchdog, createMyQrSession);


  // Server-rendered QR PNG for the owner modal. Round 5: live modal
  // hung forever on "QR কোড তৈরি হচ্ছে…" with no error — session data
  // had returned but client-side QRCode.toDataURL never settled (or
  // the main thread was blocked), and setSession only ran after it.
  // Now the server renders the QR; the client just loads an <img>.
  // Owner cookie AND the session token must both match this session,
  // so this cannot be used as an open QR generator for arbitrary
  // content: the encoded URL is always this session's upload path on
  // the validated request host.
  app.get("/api/hub/myqr/session/:id/qr", myQrWatchdog, async (req, res) => {
    try {
      const ownerKey = resolveAccountKey(req);
      myQr.purge();
      const session = myQr.findOwned(req.params.id, ownerKey);
      const token = String(req.query.t || "");
      const tokenOk = myQrTokenOk(session, token);
      if (!session || !tokenOk) {
        return res.status(404).json({ error: "QR কোড পাওয়া যায়নি।", version: MYQR_VERSION });
      }
      if (!myQr.isUploadOpen(session)) {
        return res.status(410).json({ error: "সেশনের মেয়াদ শেষ। নতুন সেশন শুরু করুন।", version: MYQR_VERSION });
      }
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
        .split(",")[0].trim().toLowerCase();
      if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) {
        return res.status(400).json({ error: "QR কোড তৈরি করা যায়নি।", version: MYQR_VERSION });
      }
      const protoRaw = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
      const proto = protoRaw === "http" || protoRaw === "https" ? protoRaw : (req.protocol === "http" ? "http" : "https");
      const uploadUrl = `${proto}://${host}/qr-upload/${token}`;
      const png = await QRCode.toBuffer(uploadUrl, { width: 640, margin: 2, type: "png" });
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-type", "image/png");
      res.setHeader("x-myqr-version", MYQR_VERSION);
      return res.status(200).send(png);
    } catch (err) {
      console.error("myqr qr render failed:", err?.message || err);
      if (!res.headersSent) {
        return res.status(500).json({ error: "QR কোড তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
      }
      return res.end();
    }
  });

  app.get("/api/hub/myqr/session/:id", myQrWatchdog, (req, res) => {
    if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
    // JSONP is readable cross-site by design, so script-tag polls get
    // the same Fetch-Metadata / Origin / Referer guard as creation.
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "সেশন পাওয়া যায়নি।", version: MYQR_VERSION });
    }
    const ownerKey = resolveAccountKey(req);
    myQr.purge();
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) return sendMyQr(req, res, 404, { error: "সেশন পাওয়া যায়নি।", version: MYQR_VERSION });
    return sendMyQr(req, res, 200, { ...myQr.ownerView(session), version: MYQR_VERSION });
  });

  // Img-beacon fallbacks for close/delete when in-app fetch hangs
  // (round 6). State-changing GETs, so owner cookie AND the session
  // token AND the CSRF guard must all pass; answers a 1x1 GIF.
  app.get("/api/hub/myqr/session/:id/close-beacon", myQrWatchdog, (req, res) => {
    if (!myQrCreateAllowed(req)) return sendMyQrBeacon(res, 403);
    const ownerKey = resolveAccountKey(req);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session || !myQrTokenOk(session, req.query.t)) return sendMyQrBeacon(res, 404);
    myQr.closeSession(req.params.id, ownerKey);
    return sendMyQrBeacon(res, 200);
  });

  app.get("/api/hub/myqr/session/:id/photos/:photoId/delete-beacon", myQrWatchdog, (req, res) => {
    if (!myQrCreateAllowed(req)) return sendMyQrBeacon(res, 403);
    const ownerKey = resolveAccountKey(req);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session || !myQrTokenOk(session, req.query.t)) return sendMyQrBeacon(res, 404);
    const after = myQr.deletePhoto(req.params.id, ownerKey, req.params.photoId);
    return sendMyQrBeacon(res, after ? 200 : 404);
  });

  app.post("/api/hub/myqr/session/:id/close", myQrWatchdog, (req, res) => {
    const ownerKey = resolveAccountKey(req);
    const session = myQr.closeSession(req.params.id, ownerKey);
    if (!session) return res.status(404).json({ error: "সেশন পাওয়া যায়নি।" });
    return res.json(myQr.ownerView(session));
  });

  app.delete("/api/hub/myqr/session/:id/photos/:photoId", myQrWatchdog, (req, res) => {
    const ownerKey = resolveAccountKey(req);
    const session = myQr.deletePhoto(req.params.id, ownerKey, req.params.photoId);
    if (!session) return res.status(404).json({ error: "ছবি পাওয়া যায়নি।" });
    return res.json(myQr.ownerView(session));
  });

  app.get("/api/hub/myqr/session/:id/photos/:photoId", myQrWatchdog, (req, res) => {
    const ownerKey = resolveAccountKey(req);
    myQr.purge();
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) return res.status(404).json({ error: "সেশন পাওয়া যায়নি।" });
    const photo = session.photos.find((p) => p.id === req.params.photoId);
    if (!photo) return res.status(404).json({ error: "ছবি পাওয়া যায়নি।" });
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", photo.mime);
    res.setHeader("content-disposition", `inline; filename="${encodeURIComponent(photo.filename)}"`);
    const buffered = typeof myQr.photoBuffer === "function" ? myQr.photoBuffer(session, photo) : null;
    if (buffered) return res.status(200).send(buffered);
    const full = myQr.photoFilePath(session, photo);
    if (!full) return res.status(404).json({ error: "ছবির ফাইল পাওয়া যায়নি।" });
    // Stream manually: storage lives under a dot-directory (.cloud-storage)
    // which express sendFile would refuse by default.
    const stream = fs.createReadStream(full);
    stream.on("error", () => {
      if (!res.headersSent) res.status(404).json({ error: "ছবির ফাইল পাওয়া যায়নি।" });
      else res.end();
    });
    return stream.pipe(res);
  });

  app.get("/api/hub/myqr/public/:token", myQrWatchdog, (req, res) => {
    const status = myQr.publicStatus(req.params.token);
    res.setHeader("cache-control", "no-store");
    if (!status) {
      return res.status(404).json({ open: false, error: "এই আপলোড লিংকটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।" });
    }
    if (!status.open) {
      return res.json({ ...status, error: "আপলোডের সময় শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।" });
    }
    return res.json(status);
  });

  app.post("/api/hub/myqr/upload/:token", myQrWatchdogMs(60000), express.json({ limit: "4mb" }), (req, res) => {
    const body = req.body || {};
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(String(body.dataUrl || "").trim());
    if (!match) {
      return res.status(415).json({ error: "শুধুমাত্র JPG, PNG অথবা WebP ছবি পাঠানো যাবে।" });
    }
    let buffer;
    try {
      buffer = Buffer.from(match[2], "base64");
    } catch {
      return res.status(400).json({ error: "ছবি পড়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const declaredMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    const result = myQr.addPhoto(req.params.token, {
      filename: body.filename,
      declaredMime,
      buffer
    });
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    return res.status(201).json({
      ok: true,
      received: result.received,
      remaining: result.remaining,
      maxPhotos: MAX_PHOTOS,
      maxBytes: MAX_PHOTO_BYTES
    });
  });

  app.get(["/qr-upload", "/qr-upload/:token"], (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.send(renderUploadPage(req.params.token));
  });

}

module.exports = { registerHubRoutes, MYQR_VERSION };
