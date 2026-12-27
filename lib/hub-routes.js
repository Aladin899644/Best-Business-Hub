const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const QRCode = require("qrcode");
const { MyQrStore, renderUploadPage, renderUploadClientJs, MYQR_UPLOAD_VERSION, MAX_PHOTOS, MAX_PHOTO_BYTES } = require("./myqr-sessions");
const { composeAiInstructions, composeBgRemoveInstructions, composeCleanupInstructions, sanitizeBgColor } = require("./ai-photo-prompt");
const { createSharedStore, ownerHash } = require("./shared-store");

const DEFAULT_STARTING_CREDITS = 25;
const AI_ENHANCE_COST = 2;
const AI_GENERATE_COST = 2; // screenshot pricing: 2 AI Coin per generated photo
const AI_BG_REMOVE_COST = 2; // premium server AI background removal
const AI_CLEANUP_COST = 2; // Cleanup object removal (Gemini + mask)
// Aligned deadlines (live 2026-12-22 premium client timed out at
// ~60-90s while Gemini + 429 fallback needed longer): client 180s,
// drive request 160s, job 170s, Gemini total inside job-5s, and a
// per-model cap so one hanging model cannot eat the whole budget
// before the 429/unavailable fallback chain reaches the next model.
const AI_PROCESS_TIMEOUT_MS = 170_000;
const AI_DRIVE_WAIT_MS = 160_000;
const AI_GEMINI_TIMEOUT_MS = 160_000;
const AI_GEMINI_PER_MODEL_TIMEOUT_MS = 70_000;
const AI_JOB_TTL_MS = 15 * 60 * 1000;
// Gemini image-edit models, best first. Env override wins; the
// 2.5 flash image model is the proven fallback when the lite
// model / Interactions API is unavailable for the owner's key.
// Live 2026-12-22: lite interactions returned 429 (rate limit)
// while the job simply failed. A 429 now falls through to the
// next model, and the rate-limited model is deprioritised for a
// cooldown so following jobs prefer 2.5-flash-image first.
const GEMINI_RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const geminiRateLimitedUntil = new Map();
function isGeminiRateLimit(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  return status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(String(err?.message || ""));
}
function geminiImageModels() {
  const override = String(process.env.GEMINI_IMAGE_MODEL || "").trim();
  const chain = override ? [override] : [];
  for (const m of ["gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"]) {
    if (!chain.includes(m)) chain.push(m);
  }
  const now = Date.now();
  const ready = chain.filter((m) => (geminiRateLimitedUntil.get(m) || 0) <= now);
  const cooling = chain.filter((m) => (geminiRateLimitedUntil.get(m) || 0) > now);
  // Env override stays first even while cooling; otherwise a
  // rate-limited lite model yields to 2.5-flash-image.
  return override ? chain : [...ready, ...cooling];
}

// BRIA RMBG-3.0: weights are CC BY-NC 4.0 (non-commercial), gated
// on Hugging Face, 8B params / 32GB+ GPU, no ONNX/browser build —
// cannot run in this shop app directly. Commercial route is the
// Bria API (model RMBG3) with BRIA_API_TOKEN in server Secrets.
function getBriaApiToken(){return String(process.env.BRIA_API_TOKEN||"").trim();}
async function callBriaRmbg3(parsed, deadlineAt){
  const token=getBriaApiToken(); if(!token) throw Object.assign(new Error("BRIA token missing"),{code:"BRIA_MISSING_TOKEN"});
  const attempts=[{model:"RMBG3",method:"bria-api",status:0,code:""}];
  const remaining=()=>Math.max(1000,deadlineAt-Date.now());
  let res;
  try{
    res=await fetch("https://engine.prod.bria-api.com/v2/image/edit/remove_background",{method:"POST",headers:{"api_token":token,"Content-Type":"application/json"},body:JSON.stringify({image:parsed.data,model:"RMBG3",sync:false,preserve_alpha:true}),signal:AbortSignal.timeout(Math.min(60000,remaining()))});
  }catch(e){attempts[0].code="BRIA_NETWORK";const err=new Error("BRIA network: "+e.message);err.attempts=attempts;throw err;}
  attempts[0].status=res.status;
  let body=await res.json().catch(()=>({}));
  if(!res.ok){const err=new Error("BRIA HTTP "+res.status+" "+JSON.stringify(body).slice(0,200));err.status=res.status;err.attempts=attempts;throw err;}
  let imageUrl=body?.result?.image_url||body?.image_url||"";
  const statusUrl=body?.status_url||body?.result?.status_url||"";
  while(!imageUrl && statusUrl && Date.now()<deadlineAt){
    await new Promise(r=>setTimeout(r,2500));
    let trusted=false; try{const h=new URL(statusUrl).hostname; trusted=h==="bria-api.com"||h.endsWith(".bria-api.com");}catch{}
    if(!trusted) break;
    const sr=await fetch(statusUrl,{headers:{"api_token":token},signal:AbortSignal.timeout(Math.min(30000,remaining()))}).catch(()=>null);
    if(!sr) continue; attempts[0].status=sr.status;
    const sb=await sr.json().catch(()=>({}));
    imageUrl=sb?.result?.image_url||sb?.image_url||"";
    if(/fail|error/i.test(String(sb?.status||""))){const err=new Error("BRIA job failed");err.attempts=attempts;throw err;}
  }
  if(!imageUrl){const err=new Error("BRIA timeout/no result");err.code="AI_PROCESS_TIMEOUT";err.attempts=attempts;throw err;}
  const ir=await fetch(imageUrl,{signal:AbortSignal.timeout(Math.min(60000,remaining()))});
  if(!ir.ok){const err=new Error("BRIA result download HTTP "+ir.status);err.status=ir.status;err.attempts=attempts;throw err;}
  const buf=Buffer.from(await ir.arrayBuffer());
  return {outImg:{data:buf.toString("base64"),mime:ir.headers.get("content-type")||"image/png"},modelId:"bria-rmbg-3.0",attempts};
}
function imageAspectRatio(parsed) {
  try {
    const buf = Buffer.from(parsed.data.slice(0, 200000), "base64");
    let w = 0, h = 0;
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
    else if (buf.length > 10 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break;
        }
        i += 2 + len;
      }
    }
    if (!w || !h) return undefined;
    const ratios = [[1,1],[2,3],[3,2],[3,4],[4,3],[4,5],[5,4],[9,16],[16,9],[21,9]];
    const target = w / h;
    let best = ratios[0], bestDiff = Infinity;
    for (const r of ratios) { const d = Math.abs(Math.log(target / (r[0] / r[1]))); if (d < bestDiff) { bestDiff = d; best = r; } }
    return `${best[0]}:${best[1]}`;
  } catch { return undefined; }
}
function extractGeminiImage(resp) {
  const direct = resp?.output_image || resp?.outputImage;
  if (direct?.data) return { data: direct.data, mime: direct.mime_type || direct.mimeType || "image/png" };
  const parts = resp?.candidates?.[0]?.content?.parts || resp?.parts || [];
  for (const part of parts) {
    const inline = part?.inlineData || part?.inline_data;
    if (inline?.data) return { data: inline.data, mime: inline.mimeType || inline.mime_type || "image/png" };
  }
  return null;
}
function isModelUnavailable(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || "");
  return status === 404 || /not found|not supported|unsupported|unknown model|model.*unavailable|interactions|response_format|INVALID_ARGUMENT/i.test(msg);
}
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
// Deployment identity marker: /api/hub/myqr/ping and session-create
// responses carry it so the live build can be verified by direct
// navigation (round-6 My QR JSONP transport, 2026-12-21).
const MYQR_VERSION = MYQR_UPLOAD_VERSION; // myqr-copyfix-20261224
const TRANSPORT_VERSION = "jsonp-chunk-v5-drive-20261222";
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
  // Job deadline (poll-enforced): a job that has not settled by
  // deadlineAt is marked failed + refunded by whichever poll/drive
  // request notices first — never an endless spinner. Live
  // 2026-12-22 upload passed but jobs hung >210s: fire-and-forget
  // work after the start response is frozen/throttled on Cloud Run
  // (CPU only during requests), so execution is now also driven
  // inside poll/drive requests (see driveAiJob/driveOcrJob).
  const aiTimeoutMs = Number(deps.aiProcessTimeoutMs) > 0 ? Number(deps.aiProcessTimeoutMs) : AI_PROCESS_TIMEOUT_MS;
  const aiGeminiTimeoutMs = Number(deps.aiGeminiTimeoutMs) > 0 ? Number(deps.aiGeminiTimeoutMs) : Math.min(AI_GEMINI_TIMEOUT_MS, aiTimeoutMs);
  const aiGeminiPerModelTimeoutMs = Number(deps.aiGeminiPerModelTimeoutMs) > 0 ? Number(deps.aiGeminiPerModelTimeoutMs) : AI_GEMINI_PER_MODEL_TIMEOUT_MS;
  const heartbeatStaleMs = Number(deps.jobHeartbeatStaleMs) > 0 ? Number(deps.jobHeartbeatStaleMs) : 20_000;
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
          const secure = String(req.headers["x-forwarded-proto"] || "").includes("https") || String(req.headers.host || "").includes("onrender.com");
          res.setHeader("Set-Cookie", `sbh_guest_id=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 86400}${secure ? "; Secure" : ""}`);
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
      return res.status(400).json({ error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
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
          return res.status(413).json({ code: "PAYLOAD_TOO_LARGE", error: "ফাইলটি অনেক বড়। ছোট ছবি দিয়ে আবার চেষ্টা করুন।" });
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
          return res.status(400).json({ code: "BAD_BODY", error: "অনুরোধটি পড়া যায়নি। আবার চেষ্টা করুন।" });
        }
        return next();
      });
      req.on("error", () => {
        if (rejected) return;
        rejected = true;
        res.setHeader("cache-control", "no-store");
        return res.status(400).json({ code: "UPLOAD_FAILED", error: "ছবি পাঠানো যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।" });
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
    // One re-probe round for misses: a transient shared-store read
    // must not report acked chunks as missing at finish time.
    for (let base = 0; base < meta.total; base += 20) {
      const batch = [];
      for (let i = base; i < Math.min(meta.total, base + 20); i += 1) {
        if (parts[i] !== null) continue;
        batch.push(shared.get("hubUploadChunks", `${meta.id}_${i}`, { fresh: true })
          .then((doc) => { if (doc && typeof doc.data === "string") parts[i] = doc.data; })
          .catch(() => {}));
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
  async function getUploadMeta(uploadId, opts) {
    const tries = opts && opts.retry ? 4 : 1;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      const meta = await shared.get("hubUploads", uploadId, { fresh: true }).catch(() => null);
      if (meta && Number(meta.expiresAt) >= Date.now()) return meta;
      if (attempt + 1 < tries) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
    return null;
  }
  // Ack a chunk only after the shared-store write really succeeded;
  // a swallowed Firestore failure previously acked chunks that were
  // never stored. Memory mode (no Firestore configured) accepts.
  async function setSharedChecked(coll, id, obj) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const persisted = await shared.set(coll, id, obj);
      if (persisted || !String(shared.mode).startsWith("firestore")) return true;
      // Store degraded (Firestore 403/rules): accept the memory copy
      // so the job can still complete via drive on this instance
      // instead of failing every chunk with STORE_ERROR.
      if (shared.mode === "firestore-degraded" && shared.lastErrorStatus === 403) {
        const mem = await shared.get(coll, id).catch(() => null);
        if (mem) return true;
      }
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
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "আপলোড করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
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
      return sendJsonpOk(req, res, 400, { code: "BAD_CHUNK", error: "ছবির অংশ পাঠানো যায়নি (কোড: BAD_CHUNK, HTTP 400)। আবার চেষ্টা করুন।" });
    }
    try {
      // Capability GET chunks: skip the per-chunk meta read (halves
      // shared-store calls; parallel meta reads/writes under Firestore
      // latency pushed chunks past the client deadline live
      // 2026-12-24, generic "সংযোগ সমস্যা"). Index 0 creates meta for
      // status checks; finish reconstructs from chunk docs anyway.
      let meta = viaGet && index !== 0 ? { id: uploadId, total, expiresAt: Date.now() + AI_JOB_TTL_MS, capability: true } : await getUploadMeta(uploadId);
      if (meta && !viaGet && !uploadOwnerOk(meta, accountKey)) {
        return sendJsonpOk(req, res, 404, { code: "UPLOAD_NOT_FOUND", error: "আপলোডটি পাওয়া যায়নি (কোড: UPLOAD_NOT_FOUND, HTTP 404)। আবার চেষ্টা করুন।" });
      }
      if (meta && meta.total !== total) {
        return sendJsonpOk(req, res, 409, { code: "UPLOAD_MISMATCH", error: "আপলোডের অংশ মিলছে না (কোড: UPLOAD_MISMATCH, HTTP 409)। আবার চেষ্টা করুন।" });
      }
      if (!meta || (viaGet && index === 0 && !meta.createdAt)) {
        // Meta is created once and never read-modify-written again:
        // parallel creators write near-identical docs (same id/total/
        // expiry window), and received state lives in the chunk
        // docs themselves, so no write can clobber another chunk.
        meta = {
          id: uploadId, ownerHash: ownerHash(accountKey), total,
          createdAt: Date.now(), expiresAt: Date.now() + AI_JOB_TTL_MS
        };
        if (!await setSharedChecked("hubUploads", uploadId, meta)) {
          return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR, HTTP 502)। আবার চেষ্টা করুন।" });
        }
      }
      // Assembled-size cap is enforced at resolve time; per-chunk and
      // total caps above already bound the worst case.
      const stored = await setSharedChecked("hubUploadChunks", `${uploadId}_${index}`, {
        uploadId, index, data, expiresAt: meta.expiresAt
      });
      if (!stored) {
        return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR, HTTP 502)। আবার চেষ্টা করুন।" });
      }
      return sendJsonpOk(req, res, 200, {
        ok: true, uploadId, index, total, stored: true,
        version: TRANSPORT_VERSION, storeMode: shared.mode
      });
    } catch (err) {
      console.warn("chunk store warning:", err?.message || err);
      return sendJsonpOk(req, res, 502, { code: "STORE_ERROR", error: "ছবির অংশ সার্ভারে রাখা যায়নি (কোড: STORE_ERROR)। আবার চেষ্টা করুন।" });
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
      return sendMyQr(req, res, 403, { code: "CSRF_BLOCKED", error: "আপলোডের অবস্থা জানা যায়নি।" });
    }
    const accountKey = resolveAccountKey(req);
    const meta = await getUploadMeta(String(req.params.id || "")).catch(() => null);
    if (!meta || !uploadOwnerOk(meta, accountKey)) {
      return sendMyQr(req, res, 404, { code: "UPLOAD_NOT_FOUND", error: "আপলোডটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    return sendMyQr(req, res, 200, uploadView(meta, await probeChunks(meta, false)));
  });
  // Resolve {imageUploadId|maskUploadId|fileUploadId} into data-URLs
  // assembled from the shared store (any instance). Returns
  // { body } or { httpStatus, payload } for incomplete upload.
  async function resolveChunkUploads(body, accountKey, opts) {
    const out = { ...(body || {}) };
    const fields = [["imageUploadId", "imageDataUrl"], ["maskUploadId", "maskDataUrl"], ["fileUploadId", "fileDataUrl"]];
    for (const [idField, dataField] of fields) {
      const uploadId = String(out[idField] || "");
      if (!uploadId) continue;
      let meta = await getUploadMeta(uploadId, { retry: true }).catch(() => null);
      // Capability mode (My QR finish): the 40-char uploadId + session
      // token are the credentials; guest-cookie owner scope is not
      // reliable across script-tag requests through the proxy.
      // Live 2026-12-23: all chunks acked, finish on another instance
      // got UPLOAD_NOT_FOUND (meta doc read missed). Chunk docs are
      // the truth: with the client-supplied total, reconstruct meta
      // from chunk existence instead of failing on the meta doc.
      if (!meta && opts && opts.capability && Number.isInteger(opts.total)
        && opts.total >= 1 && opts.total <= CHUNK_MAX_TOTAL && uploadId.length >= 32) {
        meta = { id: uploadId, total: opts.total, expiresAt: Date.now() + AI_JOB_TTL_MS, reconstructed: true };
      }
      if (!meta || (!(opts && opts.capability) && !uploadOwnerOk(meta, accountKey))) {
        return { httpStatus: 404, payload: { code: "UPLOAD_NOT_FOUND", error: "পাঠানো ছবিটি সার্ভারে পাওয়া যায়নি (কোড: UPLOAD_NOT_FOUND, HTTP 404)। আবার চেষ্টা করুন।" } };
      }
      const probe = await probeChunks(meta, true);
      if (probe.missing.length) {
        return { httpStatus: 409, payload: { code: "UPLOAD_INCOMPLETE", received: probe.received, total: meta.total, missing: probe.missing.slice(0, 64), missingCount: probe.missing.length, error: `ছবির সব অংশ পৌঁছায়নি (${probe.received}/${meta.total})। আবার চেষ্টা করুন।` } };
      }
      const parts = probe.parts;
      const assembled = parts.join("");
      if (assembled.length > 14_500_000) {
        return { httpStatus: 413, payload: { code: "PAYLOAD_TOO_LARGE", error: "ফাইলটি অনেক বড়। ছোট ছবি দিয়ে আবার চেষ্টা করুন।" } };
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
  async function loadAccount(accountKey, fresh) {
    const sharedAcct = await shared.get("hubCredits", ownerHash(accountKey), fresh ? { fresh: true } : undefined).catch(() => null);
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
      configured: Boolean(getConfiguredGeminiApiKey()) || Boolean(getBriaApiToken()),
      geminiConfigured: Boolean(getConfiguredGeminiApiKey()),
      quotaCooldownUntil: Math.max(0, ...geminiRateLimitedUntil.values()),
      quotaCoolingDown: Date.now() < Math.max(0, ...geminiRateLimitedUntil.values()),
      briaConfigured: Boolean(getBriaApiToken()),
      briaModel: "RMBG3",
      provider: getBriaApiToken() ? "BRIA RMBG-3.0 + Gemini" : "Gemini Image Studio",
      model: geminiImageModels()[0],
      models: geminiImageModels(),
      costs: {
        enhance: AI_ENHANCE_COST,
        generate: AI_GENERATE_COST,
        bgRemove: AI_BG_REMOVE_COST,
        cleanup: AI_CLEANUP_COST
      }
    });
  });

  // ---- Async AI photo jobs ----
  // Live 2026-12-22 (round 5): chunk upload passed, then jobs hung
  // >210s with no error. Root cause family: the start request fired
  // Gemini in the background and answered immediately; on Cloud Run
  // CPU is throttled/frozen after the response, so the background
  // promise (and its timeout timer) may never run, and polls on
  // other instances saw "running" forever.
  // Fix: job input + stage/heartbeat/deadline live in the shared
  // store; execution is driven INSIDE requests (start attempt,
  // /drive long-poll, stale-heartbeat poll) under a claim, the
  // Gemini call has a 60s hard abort, poll enforces the 75s job
  // deadline (mark failed + refund exactly once), and the result
  // image is stored as verified chunks the client fetches in small
  // JSONP slices (a large poll body is itself a proxy-hang risk).
  const aiJobs = new Map();
  const aiJobByIdempotency = new Map();
  const guestAiStartsByIp = new Map(); // ip -> {day,count} anti credit-farming
  function purgeAiJobs() {
    const now = Date.now();
    for (const [id, job] of aiJobs) {
      if (now - job.createdAt > AI_JOB_TTL_MS) {
        aiJobs.delete(id);
        if (job.idempotencyKey) aiJobByIdempotency.delete(`${job.accountKey}:${job.idempotencyKey}`);
      }
    }
  }
  const JOB_CHUNK_CHARS = 100000;
  async function storeJobChunks(jobId, kind, dataUrl, expiresAt) {
    const total = Math.max(1, Math.ceil(dataUrl.length / JOB_CHUNK_CHARS));
    for (let i = 0; i < total; i += 1) {
      const okStore = await setSharedChecked("hubJobChunks", `${jobId}_${kind}_${i}`, {
        jobId, kind, index: i, data: dataUrl.slice(i * JOB_CHUNK_CHARS, (i + 1) * JOB_CHUNK_CHARS),
        expiresAt
      });
      if (!okStore) throw new Error("JOB_STORE_FAILED");
    }
    // Verify every chunk is really readable before claiming stored.
    for (let i = 0; i < total; i += 1) {
      const doc = await shared.get("hubJobChunks", `${jobId}_${kind}_${i}`, { fresh: true }).catch(() => null);
      if (!doc || typeof doc.data !== "string") throw new Error("JOB_STORE_VERIFY_FAILED");
    }
    return total;
  }
  async function loadJobChunks(jobId, kind, total) {
    const parts = new Array(total);
    for (let i = 0; i < total; i += 1) {
      const doc = await shared.get("hubJobChunks", `${jobId}_${kind}_${i}`, { fresh: true }).catch(() => null);
      if (!doc || typeof doc.data !== "string") return null;
      parts[i] = doc.data;
    }
    return parts.join("");
  }
  async function persistAiJob(job) {
    try {
      const doc = {
        id: job.id, ownerHash: ownerHash(job.accountKey), accountKey: job.accountKey,
        mode: job.mode, cost: job.cost, debitTxId: job.debitTxId,
        refundTxId: job.refundTxId || `tx_refund_${job.id}`,
        idempotencyKey: job.idempotencyKey || "", status: job.status,
        stage: job.stage || (job.status === "done" ? "done" : job.status === "error" ? "failed" : "uploaded"),
        createdAt: job.createdAt, startedAt: job.startedAt || job.createdAt,
        heartbeatAt: job.heartbeatAt || job.createdAt,
        deadlineAt: job.deadlineAt || job.createdAt + aiTimeoutMs,
        claimId: job.claimId || "",
        instructions: job.instructions || "",
        inputMeta: job.inputMeta || null,
        refunded: Boolean(job.refunded),
        attempts: Array.isArray(job.attempts) ? job.attempts.slice(0, 8) : [],
        error: job.error || null, errorCode: job.errorCode || null,
        expiresAt: job.createdAt + AI_JOB_TTL_MS,
        resultMeta: job.resultMeta || null
      };
      if (job.status === "done" && job.result?.imageDataUrl && !job.resultStored) {
        const total = await storeJobChunks(job.id, "result", job.result.imageDataUrl, doc.expiresAt);
        doc.resultMeta = {
          total, chars: job.result.imageDataUrl.length,
          model: job.result.model, verificationCode: job.result.verificationCode
        };
        job.resultMeta = doc.resultMeta;
        job.resultStored = true;
      }
      const persisted = await setSharedChecked("hubJobs", job.id, doc);
      if (!persisted && String(shared.mode).startsWith("firestore")) {
        console.warn("persistAiJob warning: shared store write not confirmed");
      }
    } catch (err) {
      console.warn("persistAiJob warning:", err?.message || err);
      throw err;
    }
  }
  function aiJobFromDoc(doc, accountKey) {
    return {
      id: doc.id, accountKey, mode: doc.mode, cost: doc.cost,
      debitTxId: doc.debitTxId, refundTxId: doc.refundTxId || `tx_refund_${doc.id}`,
      idempotencyKey: doc.idempotencyKey,
      status: doc.status, stage: doc.stage || "uploaded",
      createdAt: doc.createdAt, startedAt: doc.startedAt || doc.createdAt,
      heartbeatAt: doc.heartbeatAt || doc.createdAt,
      deadlineAt: doc.deadlineAt || doc.createdAt + aiTimeoutMs,
      claimId: doc.claimId || "", instructions: doc.instructions || "",
      inputMeta: doc.inputMeta || null,
      settled: doc.status !== "running",
      refunded: Boolean(doc.refunded), attempts: Array.isArray(doc.attempts) ? doc.attempts : [], error: doc.error,
      errorCode: doc.errorCode || null, result: null,
      resultMeta: doc.resultMeta || null, resultStored: Boolean(doc.resultMeta)
    };
  }
  async function loadAiJob(jobId, accountKey, opts = {}) {
    purgeAiJobs();
    const local = aiJobs.get(jobId);
    if (local && local.accountKey !== accountKey) return null;
    // Fresh shared read wins over a stale local "running": another
    // instance may have driven/finished/failed this job.
    const doc = await shared.get("hubJobs", jobId, { fresh: true }).catch(() => null);
    if (doc && Number(doc.expiresAt) >= Date.now() && doc.ownerHash === ownerHash(accountKey)) {
      const fromDoc = aiJobFromDoc(doc, accountKey);
      const localSettled = local && local.status !== "running";
      if (!local || fromDoc.status !== "running" || !localSettled) {
        if (local?.result) fromDoc.result = local.result;
        aiJobs.set(jobId, fromDoc);
        return fromDoc;
      }
      return local;
    }
    if (opts.freshOnly) return null;
    return local || null;
  }
  async function ensureAiResult(job) {
    if (job.status !== "done" || job.result?.imageDataUrl) return job.result;
    if (!job.resultMeta?.total) return null;
    const dataUrl = await loadJobChunks(job.id, "result", job.resultMeta.total);
    if (!dataUrl) return null;
    job.result = {
      imageDataUrl: dataUrl, model: job.resultMeta.model,
      verificationCode: job.resultMeta.verificationCode
    };
    return job.result;
  }
  function aiJobView(job, acct, opts = {}) {
    acct = acct || getOrCreateAccount(getLedger(), job.accountKey);
    const view = {
      ok: job.status === "done",
      jobId: job.id,
      status: job.status,
      stage: job.stage || (job.status === "done" ? "done" : job.status === "error" ? "failed" : "uploaded"),
      mode: job.mode,
      cost: job.cost,
      balance: acct.balance,
      transactions: acct.transactions.slice(0, 40),
      startedAt: job.startedAt || job.createdAt,
      heartbeatAt: job.heartbeatAt || job.createdAt,
      deadlineAt: job.deadlineAt || job.createdAt + aiTimeoutMs,
      pollAfterMs: 2500
    };
    if (job.status === "done") {
      view.model = job.result?.model || job.resultMeta?.model;
      view.verificationCode = job.result?.verificationCode || job.resultMeta?.verificationCode;
      if (job.resultMeta) {
        view.resultChunks = job.resultMeta.total;
        view.resultChars = job.resultMeta.chars || null;
      }
      // meta=1 omits the large image; the client fetches verified
      // result chunks in small JSONP slices instead.
      if (!opts.meta && job.result?.imageDataUrl) view.imageDataUrl = job.result.imageDataUrl;
    }
    if (Array.isArray(job.attempts) && job.attempts.length) view.attempts = job.attempts;
    if (job.status === "error") {
      view.error = job.error;
      view.code = job.errorCode || "AI_FAILED";
      view.refunded = job.refunded;
    }
    return view;
  }
  // Refund exactly once, even when several polls/instances race the
  // deadline: the refund transaction id is deterministic per job
  // and the account is re-read fresh before crediting.
  async function refundAiJob(job) {
    const refundTxId = job.refundTxId || `tx_refund_${job.id}`;
    job.refundTxId = refundTxId;
    const acct = await loadAccount(job.accountKey, true);
    if (acct.transactions.some((t) => t.id === refundTxId)) {
      job.refunded = true;
      return acct;
    }
    acct.balance += job.cost;
    const origTx = acct.transactions.find((t) => t.id === job.debitTxId);
    if (origTx) origTx.status = "refunded";
    acct.transactions.unshift({
      id: refundTxId,
      type: "refund",
      amount: job.cost,
      reason: "AI প্রসেসিং ব্যর্থ হওয়ায় ক্রেডিট ফেরত দেওয়া হয়েছে",
      createdAt: new Date().toISOString(),
      status: "completed"
    });
    acct.transactions = acct.transactions.slice(0, 200);
    job.refunded = true;
    await saveAccount(job.accountKey);
    return acct;
  }
  async function failAiJob(job, errorCode, userError) {
    if (job.status === "done") return job;
    job.status = "error";
    job.stage = "failed";
    job.settled = true;
    job.errorCode = errorCode;
    job.error = userError;
    job.heartbeatAt = Date.now();
    await refundAiJob(job).catch(() => {});
    await persistAiJob(job).catch(() => {});
    aiJobs.set(job.id, job);
    return job;
  }
  // Diagnosis suffix: which models/methods were tried and the HTTP
  // status each returned (e.g. 429), so a failure is explainable
  // from the UI without server logs. No key/message content.
  function attemptsSuffix(attempts) {
    if (!Array.isArray(attempts) || !attempts.length) return "";
    const parts = attempts.slice(0, 8).map((a) =>
      `${a.model}/${a.method} HTTP ${Number(a.status) || 0}${a.code ? ` ${a.code}` : ""}`);
    return ` (চেষ্টা: ${parts.join("; ")})`;
  }
  // Poll-enforced deadline: never leave a job "running" past it.
  async function enforceAiDeadline(job) {
    if (job.status !== "running") return job;
    const deadlineAt = job.deadlineAt || job.createdAt + aiTimeoutMs;
    if (Date.now() <= deadlineAt) return job;
    return failAiJob(job, "AI_TIMEOUT",
      "AI প্রসেসিংয়ে বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। আপনার কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।" + attemptsSuffix(job.attempts));
  }
  // Claim execution: only one driver runs Gemini for a job; a stale
  // heartbeat (frozen background instance) lets the next request
  // take over.
  async function claimAiJob(job) {
    const fresh = await loadAiJob(job.id, job.accountKey).catch(() => job);
    const current = fresh || job;
    if (current.status !== "running") return { job: current, claimed: false };
    const heartbeatAge = Date.now() - (current.heartbeatAt || current.createdAt);
    if (current.stage === "processing" && heartbeatAge < heartbeatStaleMs) {
      return { job: current, claimed: false };
    }
    current.stage = "processing";
    current.claimId = crypto.randomBytes(12).toString("hex");
    current.heartbeatAt = Date.now();
    aiJobs.set(current.id, current);
    await persistAiJob(current).catch(() => {});
    return { job: current, claimed: true };
  }
  async function callGeminiImage(ai, parsed, instructions, maskParsed, deadlineAt, job) {
    let lastErr = null;
    let attempted = 0;
    let rateLimited = 0;
    const attempts = [];
    const recordAttempt = (modelId, method, status, code) => {
      attempts.push({ model: modelId, method, status: Number(status) || 0, code: String(code || "") });
      if (job) job.attempts = attempts.slice(0, 8);
    };
    // Attempt queue: model by model, interactions then
    // generateContent. A 429 reorders the rest of the queue so
    // the next model is tried via generateContent first.
    const queue = [];
    for (const modelId of geminiImageModels()) {
      if (typeof ai?.interactions?.create === "function") queue.push({ modelId, method: "interactions" });
      if (typeof ai?.models?.generateContent === "function") queue.push({ modelId, method: "generateContent" });
    }
    while (queue.length) {
      const { modelId, method } = queue.shift();
      {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 1000) {
          const e = lastErr || Object.assign(new Error("AI_PROCESS_TIMEOUT"), { code: "AI_PROCESS_TIMEOUT" });
          e.attempts = attempts; throw e;
        }
        // Per-model cap: a hanging first model must leave time for
        // the fallback model inside the job deadline. Only cap when
        // another model remains in the queue; the last attempt may
        // use everything left.
        const otherModelQueued = queue.some((a) => a.modelId !== modelId);
        const attemptMs = otherModelQueued
          ? Math.min(remainingMs, aiGeminiPerModelTimeoutMs)
          : remainingMs;
        let timer;
        try {
          const call = method === "interactions"
            ? ai.interactions.create({
                model: modelId,
                input: [
                  { type: "image", mime_type: parsed.mime, data: parsed.data },
                  ...(maskParsed ? [{ type: "image", mime_type: maskParsed.mime, data: maskParsed.data }] : []),
                  { type: "text", text: instructions }
                ],
                response_format: { type: "image" },
                store: false
              })
            : ai.models.generateContent({
                model: modelId,
                contents: [{
                  role: "user",
                  parts: [
                    { inlineData: { mimeType: parsed.mime, data: parsed.data } },
                    ...(maskParsed ? [{ inlineData: { mimeType: maskParsed.mime, data: maskParsed.data } }] : []),
                    { text: instructions }
                  ]
                }],
                config: {
                  responseModalities: ["IMAGE"],
                  imageConfig: { aspectRatio: imageAspectRatio(parsed), imageSize: "1K" }
                }
              });
          const resp = await Promise.race([
            call,
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                const e = new Error("AI_PROCESS_TIMEOUT"); e.code = "AI_PROCESS_TIMEOUT";
                e.modelTimeout = attemptMs < remainingMs; reject(e);
              }, attemptMs);
              if (typeof timer.unref === "function") timer.unref();
            })
          ]).finally(() => clearTimeout(timer));
          const outImg = extractGeminiImage(resp);
          if (!outImg?.data) throw new Error("NO_IMAGE_OUTPUT");
          recordAttempt(modelId, method, 200, "OK");
          return { outImg, modelId, attempts };
        } catch (err) {
          attempted += 1;
          lastErr = err;
          err.attempts = attempts;
          recordAttempt(modelId, method, err?.status || err?.statusCode || 0,
            err?.code || (isGeminiRateLimit(err) ? "RATE_LIMIT" : isModelUnavailable(err) ? "UNAVAILABLE" : ""));
          console.warn(`[gemini-image] model=${modelId} method=${method} status=${Number(err?.status || err?.statusCode || 0)} code=${err?.code || ""} msg=${String(err?.message || "").slice(0, 160)}`);
          if (err?.code === "AI_PROCESS_TIMEOUT") {
            // Per-model cap hit with another model queued: skip this
            // model's other method and try the next model.
            if (err.modelTimeout && queue.some((a) => a.modelId !== modelId)) {
              const rest = queue.filter((a) => a.modelId !== modelId);
              queue.length = 0; queue.push(...rest);
              continue;
            }
            err.attempts = attempts; throw err;
          }
          if (isGeminiRateLimit(err)) {
            rateLimited += 1;
            geminiRateLimitedUntil.set(modelId, Date.now() + GEMINI_RATE_LIMIT_COOLDOWN_MS);
            // Skip this model's other method; go straight to the
            // next model via generateContent after a brief backoff.
            const rest = queue.filter((a) => a.modelId !== modelId);
            queue.length = 0;
            const genIdx = rest.findIndex((a) => a.method === "generateContent");
            if (genIdx > 0) rest.unshift(rest.splice(genIdx, 1)[0]);
            queue.push(...rest);
            if (!queue.length) break;
            const backoffMs = Math.min(1500, Math.max(0, deadlineAt - Date.now() - 1000));
            if (backoffMs > 0) await new Promise((r) => setTimeout(r, backoffMs));
            continue;
          }
          // Only fast, structural failures fall through to the next
          // method/model; key errors are final.
          if (!isModelUnavailable(err)) throw err;
        }
      }
    }
    if (lastErr && attempted > 0 && rateLimited === attempted) lastErr.allRateLimited = true;
    const finalErr = lastErr || new Error("NO_IMAGE_OUTPUT");
    finalErr.attempts = attempts;
    throw finalErr;
  }
  async function runAiJob(job, ai, parsed, instructions, maskParsed) {
    const claimId = job.claimId;
    const heartbeat = setInterval(() => {
      if (job.status !== "running" || job.claimId !== claimId) return;
      job.heartbeatAt = Date.now();
      persistAiJob(job).catch(() => {});
    }, 5000);
    if (typeof heartbeat.unref === "function") heartbeat.unref();
    try {
      const deadlineAt = Math.max(
        Date.now() + 1000,
        Math.min(Date.now() + aiGeminiTimeoutMs, (job.deadlineAt || Date.now() + aiTimeoutMs) - 5000)
      );
      let outImg, modelId, attempts;
      if (job.mode === "bg-remove" && getBriaApiToken()) {
        try { ({ outImg, modelId, attempts } = await callBriaRmbg3(parsed, deadlineAt)); }
        catch (briaErr) {
          if (!ai) throw briaErr;
          ({ outImg, modelId, attempts } = await callGeminiImage(ai, parsed, instructions, maskParsed, deadlineAt, job));
          attempts = [...(briaErr.attempts || []), ...(attempts || [])];
        }
      } else {
        ({ outImg, modelId, attempts } = await callGeminiImage(ai, parsed, instructions, maskParsed, deadlineAt, job));
      }
      if (attempts) job.attempts = attempts;
      // Another driver/deadline may have settled the job meanwhile.
      const current = await loadAiJob(job.id, job.accountKey).catch(() => job);
      if (current && current.status !== "running") return current;
      job.settled = true;
      const mimeOut = outImg.mime || "image/png";
      job.result = {
        imageDataUrl: `data:${mimeOut};base64,${outImg.data}`,
        model: modelId,
        verificationCode: `SBH-${crypto.createHash("sha256").update(outImg.data.slice(0, 2048)).digest("hex").slice(0, 10).toUpperCase()}`
      };
      job.status = "done";
      job.stage = "done";
      job.heartbeatAt = Date.now();
      await persistAiJob(job); // stores + verifies result chunks
      aiJobs.set(job.id, job);
      if (job.idempotencyKey) {
        const ledger = getLedger();
        const acct = await loadAccount(job.accountKey);
        ledger.idempotency[`${job.accountKey}:${job.idempotencyKey}`] = {
          status: 200,
          payload: { ...aiJobView(job, acct, { meta: true }) }
        };
        writeJsonAtomic(creditsPath, ledger);
      }
      return job;
    } catch (err) {
      const current = await loadAiJob(job.id, job.accountKey).catch(() => null);
      if (current && current.status !== "running") return current;
      const rawMsg = String(err?.message || "");
      const status = Number(err?.status || err?.statusCode || 0);
      let userError = "AI ফটো প্রসেসিংয়ে সমস্যা হয়েছে। আপনার ক্রেডিট স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে।";
      let errorCode = "AI_FAILED";
      if (err?.code === "AI_PROCESS_TIMEOUT") {
        errorCode = "AI_TIMEOUT";
        userError = "AI প্রসেসিংয়ে বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। আপনার কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।";
      } else if (isModelUnavailable(err)) {
        errorCode = "GEMINI_MODEL_UNAVAILABLE";
        userError = "Gemini ইমেজ মডেল এই API কী-তে চালু নেই। AI Studio-তে GEMINI_API_KEY যাচাই করুন অথবা GEMINI_IMAGE_MODEL বসান। আপনার কয়েন ফেরত দেওয়া হয়েছে।";
      } else if (status === 403 || /API_KEY|PERMISSION_DENIED/i.test(rawMsg)) {
        errorCode = "GEMINI_KEY_INVALID";
        userError = "GEMINI_API_KEY সঠিক নয় অথবা অনুমতি নেই। Settings > Secrets প্যানেলে কী যাচাই করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      } else if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(rawMsg)) {
        errorCode = "GEMINI_QUOTA";
        userError = err?.allRateLimited
          ? "Gemini AI-এর সব ইমেজ মডেল এখন রেট-লিমিটে (429) আছে — ফ্রি কোটা শেষ অথবা কিছুক্ষণের জন্য সীমা পূর্ণ। কয়েক মিনিট পরে আবার চেষ্টা করুন, অথবা Settings > Secrets-এ পেইড GEMINI_API_KEY বসান। আপনার কয়েন ফেরত দেওয়া হয়েছে।"
          : "AI ইমেজ মডেলের ফ্রি কোটা শেষ হয়েছে বা বিলিং প্রয়োজন। Settings > Secrets প্যানেলে পেইড API কী যুক্ত করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      } else if (/BRIA/.test(rawMsg)) {
        errorCode = status === 401 || status === 403 ? "BRIA_TOKEN_INVALID" : "BRIA_FAILED";
        userError = status === 401 || status === 403
          ? "BRIA_API_TOKEN সঠিক নয়। Settings > Secrets-এ BRIA_API_TOKEN যাচাই করুন। আপনার কয়েন ফেরত দেওয়া হয়েছে।"
          : "BRIA RMBG-3.0 সেবা এখন সাড়া দিচ্ছে না। আপনার কয়েন ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।";
      } else if (/JOB_STORE/.test(rawMsg)) {
        errorCode = "STORE_ERROR";
        userError = "AI ফলাফল সার্ভারে রাখা যায়নি। আপনার কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।";
      }
      if (Array.isArray(err?.attempts) && err.attempts.length) job.attempts = err.attempts;
      return failAiJob(job, errorCode, userError + attemptsSuffix(job.attempts));
    } finally {
      clearInterval(heartbeat);
    }
  }
  // Drive execution inside the current request (CPU is allocated
  // while a request is open). Loads the stored input so any
  // instance can drive; waits briefly if another driver holds a
  // fresh claim.
  async function driveAiJob(job, waitMs = AI_DRIVE_WAIT_MS) {
    job = await enforceAiDeadline(job);
    if (job.status !== "running") return job;
    const { job: claimedJob, claimed } = await claimAiJob(job);
    job = claimedJob;
    if (job.status !== "running") return enforceAiDeadline(job);
    if (!claimed) {
      const until = Math.min(Date.now() + waitMs, (job.deadlineAt || Date.now() + aiTimeoutMs));
      while (Date.now() < until && job.status === "running") {
        await new Promise((r) => setTimeout(r, 1000));
        job = await loadAiJob(job.id, job.accountKey).catch(() => job) || job;
        job = await enforceAiDeadline(job);
        if (job.status === "running" && Date.now() - (job.heartbeatAt || 0) >= heartbeatStaleMs) {
          return driveAiJob(job, Math.max(0, until - Date.now()));
        }
      }
      return job;
    }
    const ai = typeof getGeminiClient === "function" ? getGeminiClient() : null;
    if (!ai && !(job.mode === "bg-remove" && getBriaApiToken())) {
      return failAiJob(job, "MISSING_API_KEY",
        "AI সেবা সক্রিয় নয়: সার্ভারে GEMINI_API_KEY (অথবা API_KEY / GOOGLE_API_KEY) বসানো নেই। আপনার কয়েন ফেরত দেওয়া হয়েছে।");
    }
    const imageDataUrl = job.inputMeta?.imageChunks
      ? await loadJobChunks(job.id, "input", job.inputMeta.imageChunks)
      : null;
    const parsed = sanitizeImageDataUrl(imageDataUrl);
    if (!parsed) {
      return failAiJob(job, "INPUT_LOST",
        "পাঠানো ছবিটি সার্ভারে পাওয়া যায়নি। আপনার কয়েন ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।");
    }
    const maskDataUrl = job.inputMeta?.maskChunks
      ? await loadJobChunks(job.id, "mask", job.inputMeta.maskChunks)
      : null;
    const maskParsed = maskDataUrl ? sanitizeImageDataUrl(maskDataUrl) : null;
    return runAiJob(job, ai, parsed, job.instructions || "", maskParsed);
  }
  // Validates, debits and starts a job. Returns { httpStatus, payload, job }.
  async function startAiJob(body, accountKey, clientIp = "") {
    purgeAiJobs();
    const mode = ["generate", "bg-remove", "cleanup"].includes(body.mode) ? body.mode : "enhance";
    const cost = mode === "generate" ? AI_GENERATE_COST : mode === "bg-remove" ? AI_BG_REMOVE_COST : mode === "cleanup" ? AI_CLEANUP_COST : AI_ENHANCE_COST;
    const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 96);
    const parsed = sanitizeImageDataUrl(body.imageDataUrl);
    if (!parsed) {
      return { httpStatus: 400, payload: { code: "BAD_IMAGE", error: "সঠিক JPG, PNG অথবা WebP ছবি আপলোড করুন (সর্বোচ্চ ১০ এমবি)।" } };
    }
    const ai = typeof getGeminiClient === "function" ? getGeminiClient() : null;
    if (!ai && !(mode === "bg-remove" && getBriaApiToken())) {
      return { httpStatus: 503, payload: { code: "MISSING_API_KEY", error: "AI ফটো এডিটিং সেবাটি এখনো সক্রিয় করা হয়নি। সার্ভার সেটিংসে GEMINI_API_KEY (অথবা API_KEY / GOOGLE_API_KEY) যুক্ত করলে AI ইমেজ জেনারেট ও এনহ্যান্স চালু হবে। কয়েন কাটা হয়নি। তবে লোকাল ক্যানভাস এডিটিং (ক্রপ, রোটেট, ব্রাইটনেস, ব্যাকগ্রাউন্ড ফিল ও প্রিন্ট শিট) এখনই সম্পূর্ণ চালু রয়েছে।" } };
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
    if (String(accountKey).startsWith("guest:") && clientIp) {
      const day = new Date().toISOString().slice(0, 10);
      const rec = guestAiStartsByIp.get(clientIp);
      const count = rec && rec.day === day ? rec.count : 0;
      if (count >= 12) {
        return { httpStatus: 429, payload: { code: "GUEST_AI_LIMIT", error: "অতিথি হিসেবে আজকের ফ্রি AI সীমা শেষ। আরও ব্যবহার করতে লগইন করুন। কয়েন কাটা হয়নি।" } };
      }
      guestAiStartsByIp.set(clientIp, { day, count: count + 1 });
      if (guestAiStartsByIp.size > 5000) guestAiStartsByIp.clear();
    }
    const acct = await loadAccount(accountKey);
    if (acct.balance < cost) {
      return { httpStatus: 402, payload: { code: "INSUFFICIENT_CREDITS", error: `আপনার অ্যাকাউন্টে পর্যাপ্ত ক্রেডিট নেই (প্রয়োজন: ${cost}, বর্তমান: ${acct.balance})।`, balance: acct.balance } };
    }
    const maskParsed = mode === "cleanup" ? sanitizeImageDataUrl(body.maskDataUrl) : null;
    if (mode === "cleanup" && !maskParsed) {
      return { httpStatus: 400, payload: { code: "MASK_REQUIRED", error: "মুছার জায়গাটা ব্রাশ দিয়ে রঙ করে চিহ্নিত করুন।" } };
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
    acct.transactions = acct.transactions.slice(0, 200);
    await saveAccount(accountKey);
    const now = Date.now();
    const job = {
      id: crypto.randomBytes(24).toString("hex"),
      accountKey, mode, cost, debitTxId, idempotencyKey,
      refundTxId: "",
      status: "running", stage: "uploaded", createdAt: now,
      startedAt: now, heartbeatAt: now, deadlineAt: now + aiTimeoutMs,
      claimId: "", instructions, inputMeta: null,
      settled: false, refunded: false, result: null, error: null, errorCode: null
    };
    job.refundTxId = `tx_refund_${job.id}`;
    aiJobs.set(job.id, job);
    if (idempotencyKey) {
      aiJobByIdempotency.set(`${accountKey}:${idempotencyKey}`, job.id);
      await shared.set("hubIdempotency", ownerHash(`${accountKey}:${idempotencyKey}`), {
        jobId: job.id, expiresAt: Date.now() + AI_JOB_TTL_MS
      }).catch(() => {});
    }
    try {
      // Persist input (verified chunks) so any instance's poll/drive
      // request can execute the job; background-only execution froze
      // live after the start response (Cloud Run CPU throttling).
      const expiresAt = job.createdAt + AI_JOB_TTL_MS;
      const imageChunks = await storeJobChunks(job.id, "input", body.imageDataUrl, expiresAt);
      const maskChunks = maskParsed ? await storeJobChunks(job.id, "mask", body.maskDataUrl, expiresAt) : 0;
      job.inputMeta = { imageChunks, maskChunks };
      job.stage = "uploaded";
      job.heartbeatAt = Date.now();
      await persistAiJob(job);
    } catch {
      await failAiJob(job, "STORE_ERROR",
        "ছবিটি সার্ভারে রাখা যায়নি। আপনার কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে — আবার চেষ্টা করুন।");
      const acctAfter = await loadAccount(accountKey, true);
      return { httpStatus: 502, payload: aiJobView(job, acctAfter), job };
    }
    // Best-effort background attempt; the client's /drive request is
    // the guaranteed execution path if this instance freezes.
    driveAiJob(job, 0).catch(() => {});
    return { httpStatus: 202, payload: aiJobView(job, acct), job };
  }

  app.post("/api/hub/ai-photo/jobs", simpleBody(12 * 1024 * 1024), async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const resolved = await resolveChunkUploads(req.body || {}, accountKey);
    if (!resolved.body) { res.setHeader("cache-control", "no-store"); return res.status(resolved.httpStatus).json(resolved.payload); }
    const { httpStatus, payload } = await startAiJob(resolved.body, accountKey, String(req.ip || req.headers["x-forwarded-for"] || "").split(",")[0].trim());
    res.setHeader("cache-control", "no-store");
    return res.status(httpStatus).json(payload);
  });

  // Job start via JSONP GET (primary live transport): small scalar
  // params + upload ids only; the image already arrived in chunks.
  // Idempotency key makes a JSONP->POST fallback retry debit-safe.
  app.get("/api/hub/ai-photo/jobs-jsonp", async (req, res) => {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "কাজ শুরু করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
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
    const { httpStatus, payload } = await startAiJob(resolved.body, accountKey, String(req.ip || req.headers["x-forwarded-for"] || "").split(",")[0].trim());
    return sendJsonpOk(req, res, httpStatus, payload);
  });

  app.get("/api/hub/ai-photo/jobs/:id", async (req, res) => {
    // JSONP fallback (script-tag) gets the same CSRF guard as My QR.
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "কাজটি পাওয়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    let job = await loadAiJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job) {
      return sendMyQr(req, res, 404, { error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    // Poll enforces the server deadline and revives a job whose
    // driver heartbeat went stale (frozen background instance).
    job = await enforceAiDeadline(job);
    if (job.status === "running" && Date.now() - (job.heartbeatAt || 0) >= heartbeatStaleMs) {
      driveAiJob(job, 0).catch(() => {});
    }
    if (job.status === "error" && job.refundTxId) await refundAiJob(job).catch(() => {});
    const meta = String(req.query?.meta || "") === "1";
    if (job.status === "done" && !meta) await ensureAiResult(job).catch(() => null);
    const acct = await loadAccount(accountKey, job.status !== "running");
    return sendMyQr(req, res, 200, aiJobView(job, acct, { meta }));
  });

  // Drive execution inside this request: the client holds this
  // JSONP GET open while Gemini runs (small response, no image), so
  // Cloud Run keeps CPU allocated. Safe to call repeatedly; claim +
  // deadline + refund-once guards make retries harmless.
  app.get("/api/hub/ai-photo/jobs/:id/drive", async (req, res) => {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "কাজটি চালানো যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    let job = await loadAiJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job) {
      return sendJsonpOk(req, res, 404, { code: "JOB_NOT_FOUND", error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    job = await driveAiJob(job);
    const acct = await loadAccount(accountKey, job.status !== "running");
    return sendJsonpOk(req, res, 200, aiJobView(job, acct, { meta: true }));
  });

  // Result image in small slices (client JSONP): a single large
  // poll body is a proxy-hang risk live.
  app.get("/api/hub/ai-photo/jobs/:id/result-chunk", async (req, res) => {
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "ফলাফল পাওয়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    const job = await loadAiJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job || job.status !== "done") {
      return sendMyQr(req, res, 404, { code: "RESULT_NOT_READY", error: "ফলাফল এখনো তৈরি হয়নি।" });
    }
    const result = await ensureAiResult(job).catch(() => null);
    if (!result?.imageDataUrl) {
      return sendMyQr(req, res, 502, { code: "STORE_ERROR", error: "ফলাফল সার্ভার থেকে পড়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const sliceChars = 6000;
    const total = Math.ceil(result.imageDataUrl.length / sliceChars);
    const index = Number(req.query?.index);
    if (!Number.isInteger(index) || index < 0 || index >= total) {
      return sendMyQr(req, res, 400, { code: "BAD_CHUNK", error: "ফলাফলের অংশ মিলছে না। আবার চেষ্টা করুন।" });
    }
    return sendMyQr(req, res, 200, {
      ok: true, jobId: job.id, index, total,
      data: result.imageDataUrl.slice(index * sliceChars, (index + 1) * sliceChars)
    });
  });

  // Legacy synchronous endpoint: starts a job and waits for it.
  // Kept for compatibility; new clients use /jobs + polling so no
  // single request is held open through the applet proxy.
  app.post("/api/hub/ai-photo/process", simpleBody(12 * 1024 * 1024), async (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const resolved = await resolveChunkUploads(req.body || {}, accountKey);
    if (!resolved.body) return res.status(resolved.httpStatus).json(resolved.payload);
    const { httpStatus, payload, job } = await startAiJob(resolved.body, accountKey, String(req.ip || req.headers["x-forwarded-for"] || "").split(",")[0].trim());
    if (!job) return res.status(httpStatus).json(payload);
    const deadline = Date.now() + aiTimeoutMs + 5000;
    // The driver may settle a claimed copy of the job object, so
    // re-read the shared job instead of trusting this reference.
    let settled = job;
    while (settled.status === "running" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      settled = await loadAiJob(job.id, accountKey).catch(() => settled) || settled;
    }
    const settledJob = settled.status === "running" ? (await loadAiJob(job.id, accountKey).catch(() => settled) || settled) : settled;
    if (settledJob.status === "done") await ensureAiResult(settledJob).catch(() => null);
    const view = aiJobView(settledJob, await loadAccount(accountKey));
    if (settledJob.status === "done") return res.json(view);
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
  // Job deadline 45s (poll-enforced); each upstream attempt aborts
  // at 30s hard, with an Engine 2 fallback inside the deadline.
  const ocrTimeoutMs = Number(deps.ocrTimeoutMs) > 0 ? Number(deps.ocrTimeoutMs) : 45_000;
  const ocrUpstreamTimeoutMs = Number(deps.ocrUpstreamTimeoutMs) > 0
    ? Number(deps.ocrUpstreamTimeoutMs) : Math.min(30_000, ocrTimeoutMs);
  const ocrJobs = new Map();
  app.get("/api/hub/ocr/status", (req, res) => {
    return sendMyQr(req, res, 200, { ok: true, demo: !ocrApiKey(), provider: "OCR.space" });
  });
  async function runOcrAttempt(body, engine, attemptTimeoutMs) {
    const raw = String(body.fileDataUrl || body.imageDataUrl || "").trim();
    const language = body.language === "eng" ? "eng" : "ben";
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
    const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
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
          const t = setTimeout(() => { const e = new Error("OCR_TIMEOUT"); e.code = "OCR_TIMEOUT"; reject(e); }, attemptTimeoutMs);
          if (typeof t.unref === "function") t.unref();
        })
      ]);
      const data = await upstream.json().catch(() => null);
      if (!data) {
        return { httpStatus: 502, payload: { code: "OCR_BAD_RESPONSE", error: "OCR সার্ভার থেকে সঠিক উত্তর আসেনি। আবার চেষ্টা করুন।" } };
      }
      const results = Array.isArray(data.ParsedResults) ? data.ParsedResults : [];
      const text = results.map((r) => String(r?.ParsedText || "")).join("\n").trim();
      if (data.IsErroredOnProcessing || (!text && Number(data.OCRExitCode) !== 1)) {
        const rawErr = String(data.ErrorMessage || data.ErrorDetails || "");
        const hint = /limit|exceed|quota|helloworld|demo/i.test(rawErr)
          ? " ডেমো কী-র সীমা শেষ হতে পারে — নিজের ফ্রি OCR.space কী সার্ভার সেটিংসে (OCR_SPACE_API_KEY) বসালে সীমা বাড়বে।"
          : "";
        return { httpStatus: 502, payload: { code: "OCR_FAILED", error: `লেখা পড়া যায়নি। পরিষ্কার, সোজা ছবি দিয়ে আবার চেষ্টা করুন।${hint}` } };
      }
      if (!text) {
        return { httpStatus: 200, payload: { ok: true, text: "", demo: !ocrApiKey(), warning: "ছবিতে কোনো লেখা পাওয়া যায়নি। পরিষ্কার ও বড় লেখার ছবি দিয়ে আবার চেষ্টা করুন।" } };
      }
      return { httpStatus: 200, payload: { ok: true, text, demo: !ocrApiKey(), language, engine: Number(engine) } };
    } catch (err) {
      const timedOut = err?.name === "AbortError" || err?.code === "OCR_TIMEOUT";
      return { httpStatus: 502, payload: {
        code: timedOut ? "OCR_TIMEOUT" : "OCR_NETWORK",
        error: timedOut
          ? "OCR-এ বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। ছোট ফাইল দিয়ে আবার চেষ্টা করুন।"
          : "OCR সার্ভারের সাথে সংযোগ করা যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।"
      } };
    } finally {
      clearTimeout(timer);
    }
  }
  async function runOcr(body, deadlineAt) {
    const raw = String(body.fileDataUrl || body.imageDataUrl || "").trim();
    const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif|bmp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
    if (!match) {
      return { httpStatus: 400, payload: { code: "BAD_FILE", error: "সঠিক JPG, PNG, WebP ছবি অথবা PDF ফাইল আপলোড করুন।" } };
    }
    const binaryBytes = Math.floor(match[2].length * 3 / 4);
    if (binaryBytes > 1024 * 1024) {
      return { httpStatus: 413, payload: { code: "FILE_TOO_LARGE", error: "ফাইলটি ১ এমবির বেশি। OCR.space ফ্রি সীমা ১ এমবি — ছোট ছবি/PDF দিন অথবা ছবি কমপ্রেস করে আবার চেষ্টা করুন।" } };
    }
    const firstEngine = body.engine === 2 || body.engine === "2" ? "2" : "1";
    const remaining = () => Math.max(0, (deadlineAt || Date.now() + ocrTimeoutMs) - Date.now());
    // First attempt gets the larger share; Engine 2 fallback uses
    // whatever is left inside the job deadline.
    const firstTimeout = Math.max(500, Math.min(ocrUpstreamTimeoutMs, Math.floor(remaining() * 0.65) || ocrUpstreamTimeoutMs));
    const first = await runOcrAttempt(body, firstEngine, firstTimeout);
    if (first.httpStatus >= 200 && first.httpStatus < 300) return first;
    const fallbackEngine = firstEngine === "1" ? "2" : "1";
    const left = remaining();
    if (left < 800) return first;
    const second = await runOcrAttempt(body, fallbackEngine, Math.min(ocrUpstreamTimeoutMs, left));
    if (second.httpStatus >= 200 && second.httpStatus < 300) return second;
    return first.payload?.code === "OCR_TIMEOUT" && second.payload?.code !== "OCR_TIMEOUT" ? second : first;
  }
  function ocrJobView(job) {
    const view = {
      ok: job.status === "done", jobId: job.id, status: job.status,
      stage: job.stage || (job.status === "done" ? "done" : job.status === "error" ? "failed" : "uploaded"),
      startedAt: job.startedAt || job.createdAt,
      heartbeatAt: job.heartbeatAt || job.createdAt,
      deadlineAt: job.deadlineAt || job.createdAt + ocrTimeoutMs,
      pollAfterMs: 2000
    };
    if (job.status === "done") Object.assign(view, job.payload);
    if (job.status === "error") { view.error = job.error; view.code = job.code || "OCR_FAILED"; }
    return view;
  }
  async function persistOcrJob(job) {
    await shared.set("hubOcrJobs", job.id, {
      id: job.id, ownerHash: ownerHash(job.accountKey), status: job.status,
      stage: job.stage, createdAt: job.createdAt,
      startedAt: job.startedAt || job.createdAt,
      heartbeatAt: job.heartbeatAt || job.createdAt,
      deadlineAt: job.deadlineAt || job.createdAt + ocrTimeoutMs,
      claimId: job.claimId || "",
      params: job.params || null, inputChunks: job.inputChunks || 0,
      payload: job.payload, error: job.error,
      code: job.code || null, expiresAt: job.createdAt + AI_JOB_TTL_MS
    }).catch(() => {});
  }
  function ocrJobFromDoc(doc, accountKey) {
    return {
      id: doc.id, accountKey, status: doc.status, stage: doc.stage || "uploaded",
      createdAt: doc.createdAt, startedAt: doc.startedAt || doc.createdAt,
      heartbeatAt: doc.heartbeatAt || doc.createdAt,
      deadlineAt: doc.deadlineAt || doc.createdAt + ocrTimeoutMs,
      claimId: doc.claimId || "", params: doc.params || null,
      inputChunks: doc.inputChunks || 0,
      payload: doc.payload, error: doc.error, code: doc.code
    };
  }
  async function loadOcrJob(jobId, accountKey) {
    const local = ocrJobs.get(jobId);
    if (local && local.accountKey !== accountKey) return null;
    const doc = await shared.get("hubOcrJobs", jobId, { fresh: true }).catch(() => null);
    if (doc && Number(doc.expiresAt) >= Date.now() && doc.ownerHash === ownerHash(accountKey)) {
      const fromDoc = ocrJobFromDoc(doc, accountKey);
      if (!local || fromDoc.status !== "running" || local.status !== "running") {
        ocrJobs.set(jobId, fromDoc);
        return fromDoc;
      }
      return local;
    }
    return local || null;
  }
  async function failOcrJob(job, code, error) {
    if (job.status === "done") return job;
    job.status = "error"; job.stage = "failed";
    job.code = code; job.error = error; job.heartbeatAt = Date.now();
    ocrJobs.set(job.id, job);
    await persistOcrJob(job);
    return job;
  }
  async function enforceOcrDeadline(job) {
    if (job.status !== "running") return job;
    if (Date.now() <= (job.deadlineAt || job.createdAt + ocrTimeoutMs)) return job;
    return failOcrJob(job, "OCR_TIMEOUT",
      "OCR-এ বেশি সময় লেগেছে, তাই বন্ধ করা হয়েছে। ছোট/পরিষ্কার ফাইল দিয়ে আবার চেষ্টা করুন।");
  }
  // Drive OCR inside the current request (background work froze
  // live after the start response). Claim + stale-heartbeat takeover.
  async function driveOcrJob(job, waitMs = 20_000) {
    job = await enforceOcrDeadline(job);
    if (job.status !== "running") return job;
    const current = await loadOcrJob(job.id, job.accountKey).catch(() => job) || job;
    job = current;
    if (job.status !== "running") return enforceOcrDeadline(job);
    const heartbeatAge = Date.now() - (job.heartbeatAt || job.createdAt);
    if (job.stage === "processing" && heartbeatAge < heartbeatStaleMs) {
      const until = Date.now() + waitMs;
      while (Date.now() < until && job.status === "running") {
        await new Promise((r) => setTimeout(r, 800));
        job = await loadOcrJob(job.id, job.accountKey).catch(() => job) || job;
        job = await enforceOcrDeadline(job);
        if (job.status === "running" && Date.now() - (job.heartbeatAt || 0) >= heartbeatStaleMs) {
          return driveOcrJob(job, Math.max(0, until - Date.now()));
        }
      }
      return job;
    }
    job.stage = "processing";
    job.claimId = crypto.randomBytes(12).toString("hex");
    job.heartbeatAt = Date.now();
    ocrJobs.set(job.id, job);
    await persistOcrJob(job);
    const heartbeat = setInterval(() => {
      if (job.status !== "running") return;
      job.heartbeatAt = Date.now();
      persistOcrJob(job).catch(() => {});
    }, 5000);
    if (typeof heartbeat.unref === "function") heartbeat.unref();
    try {
      const fileDataUrl = job.inputChunks
        ? await loadJobChunks(job.id, "ocrinput", job.inputChunks)
        : null;
      if (!fileDataUrl) {
        return failOcrJob(job, "INPUT_LOST", "পাঠানো ফাইলটি সার্ভারে পাওয়া যায়নি। আবার চেষ্টা করুন।");
      }
      const { httpStatus, payload } = await runOcr(
        { ...(job.params || {}), fileDataUrl }, job.deadlineAt);
      const latest = await loadOcrJob(job.id, job.accountKey).catch(() => null);
      if (latest && latest.status !== "running") return latest;
      if (httpStatus >= 200 && httpStatus < 300) {
        job.status = "done"; job.stage = "done"; job.payload = payload;
        job.heartbeatAt = Date.now();
        ocrJobs.set(job.id, job);
        await persistOcrJob(job);
        return job;
      }
      return failOcrJob(job, payload.code || "OCR_FAILED",
        payload.error || "লেখা পড়া যায়নি। আবার চেষ্টা করুন।");
    } catch {
      return failOcrJob(job, "OCR_FAILED", "লেখা পড়া যায়নি। আবার চেষ্টা করুন।");
    } finally {
      clearInterval(heartbeat);
    }
  }
  async function startOcrJob(body, accountKey) {
    const now = Date.now();
    for (const [id, job] of ocrJobs) if (now - job.createdAt > AI_JOB_TTL_MS) ocrJobs.delete(id);
    const resolved = await resolveChunkUploads(body || {}, accountKey);
    if (!resolved.body) return { httpStatus: resolved.httpStatus, payload: resolved.payload };
    const job = {
      id: crypto.randomBytes(24).toString("hex"),
      accountKey, status: "running", stage: "uploaded", createdAt: now,
      startedAt: now, heartbeatAt: now, deadlineAt: now + ocrTimeoutMs,
      claimId: "", payload: null, error: null, code: null,
      params: {
        language: resolved.body.language, engine: resolved.body.engine,
        scale: resolved.body.scale, isTable: resolved.body.isTable
      },
      inputChunks: 0
    };
    ocrJobs.set(job.id, job);
    try {
      job.inputChunks = await storeJobChunks(
        job.id, "ocrinput",
        String(resolved.body.fileDataUrl || resolved.body.imageDataUrl || ""),
        job.createdAt + AI_JOB_TTL_MS);
    } catch {
      await failOcrJob(job, "STORE_ERROR", "ফাইলটি সার্ভারে রাখা যায়নি। আবার চেষ্টা করুন।");
      return { httpStatus: 502, payload: ocrJobView(job) };
    }
    job.heartbeatAt = Date.now();
    await persistOcrJob(job);
    driveOcrJob(job, 0).catch(() => {});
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
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "OCR শুরু করা যায়নি (কোড: CSRF_BLOCKED, HTTP 403)। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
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
      return sendMyQr(req, res, 403, { error: "কাজটি পাওয়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    let job = await loadOcrJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job || job.accountKey !== accountKey) {
      return sendMyQr(req, res, 404, { error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    job = await enforceOcrDeadline(job);
    if (job.status === "running" && Date.now() - (job.heartbeatAt || 0) >= heartbeatStaleMs) {
      driveOcrJob(job, 0).catch(() => {});
    }
    return sendMyQr(req, res, 200, ocrJobView(job));
  });
  app.get("/api/hub/ocr/jobs/:id/drive", async (req, res) => {
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { code: "CSRF_BLOCKED", error: "OCR চালানো যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।" });
    }
    const accountKey = resolveAccountKey(req);
    let job = await loadOcrJob(String(req.params.id || ""), accountKey).catch(() => null);
    if (!job || job.accountKey !== accountKey) {
      return sendJsonpOk(req, res, 404, { code: "JOB_NOT_FOUND", error: "কাজটি পাওয়া যায়নি বা মেয়াদ শেষ। আবার চেষ্টা করুন।" });
    }
    job = await driveOcrJob(job);
    return sendJsonpOk(req, res, 200, ocrJobView(job));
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
      return res.status(503).json({ code: "GAMMA_NOT_CONFIGURED", error: "Gamma API কী এখনো বসানো হয়নি। সার্ভার সেটিংসে GAMMA_API_KEY বসালে এখান থেকেই প্রেজেন্টেশন তৈরি হবে। ততক্ষণ আউটলাইন কপি করে Gamma ওয়েবসাইটে বসান।" });
    }
    const body = req.body || {};
    const inputText = String(body.outline || body.topic || "").trim().slice(0, 20000);
    if (!inputText) return res.status(400).json({ error: "প্রথমে বিষয় লিখুন।" });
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
        return res.status(502).json({ error: "Gamma প্রেজেন্টেশন শুরু করা যায়নি। API কী ও কোটা যাচাই করে আবার চেষ্টা করুন।" });
      }
      return res.status(202).json({ ok: true, generationId, status: data.status || "pending" });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Gamma-তে বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Gamma সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।" });
    } finally { clearTimeout(timer); }
  });
  app.get("/api/hub/gamma/:id", async (req, res) => {
    if (!gammaApiKey()) return res.status(503).json({ code: "GAMMA_NOT_CONFIGURED", error: "Gamma API কী বসানো হয়নি।" });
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
      if (!upstream.ok || !data) return res.status(502).json({ error: "Gamma অবস্থা জানা যায়নি। আবার চেষ্টা করুন।" });
      return res.json({
        ok: true,
        status: data.status || "pending",
        gammaUrl: data.gammaUrl || data.url || null,
        exportUrl: data.exportUrl || null
      });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Gamma-তে বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Gamma সার্ভারের সাথে সংযোগ করা যায়নি।" });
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
      return res.status(503).json({ code: "DATAWRAPPER_NOT_CONFIGURED", error: "Datawrapper টোকেন এখনো বসানো হয়নি। সার্ভার সেটিংসে DATAWRAPPER_API_TOKEN বসালে এখান থেকেই Datawrapper চার্ট তৈরি হবে। ততক্ষণ লোকাল চার্ট ডাউনলোড করুন।" });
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
        return res.status(502).json({ error: "Datawrapper চার্ট তৈরি করা যায়নি। টোকেন যাচাই করে আবার চেষ্টা করুন।" });
      }
      const dataRes = await dwFetch(`https://api.datawrapper.de/v3/charts/${chart.id}/data`, {
        method: "PUT",
        headers: { ...headers, "content-type": "text/csv" },
        body: csv,
        signal: controller.signal
      });
      if (!dataRes.ok) return res.status(502).json({ error: "Datawrapper-এ ডেটা বসানো যায়নি। CSV ঠিক করে আবার চেষ্টা করুন।" });
      const pubRes = await dwFetch(`https://api.datawrapper.de/v3/charts/${chart.id}/publish`, {
        method: "POST",
        headers,
        signal: controller.signal
      });
      const published = await pubRes.json().catch(() => null);
      const publicUrl = published?.data?.publicUrl || chart.publicUrl || `https://datawrapper.dwcdn.net/${chart.id}/`;
      return res.json({ ok: true, chartId: chart.id, publicUrl, embed: `<iframe src="${publicUrl}" style="width:100%;height:480px;border:0"></iframe>` });
    } catch (err) {
      return res.status(502).json({ error: err?.name === "AbortError" ? "Datawrapper-এ বেশি সময় লেগেছে। আবার চেষ্টা করুন।" : "Datawrapper সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।" });
    } finally { clearTimeout(timer); }
  });

  // ---- My QR: customer photo upload sessions ----
  const myQr = new MyQrStore(storageDir);
  // Shared My QR (live defect): sessions/photos lived only in one
  // instance's memory, so an upload or poll landing on another
  // Cloud Run instance saw no session/photo and transfer failed.
  // Sessions + photo chunks now go through the shared store using
  // the already-published hubJobs/hubJobChunks collections (no new
  // Firestore rules needed); doc ids are SHA-256 capability hashes.
  const myQrSharedId = (kind, value) =>
    crypto.createHash("sha256").update(`myqr-${kind}:${value}`).digest("hex");
  const myQrPersistRetryTimers = new Map();
  async function persistMyQrSessionOnce(session) {
    const { _removedPhoto, ...clean } = session;
    const doc = {
      kind: "myqr-session",
      expiresAt: session.expiresAt ? Math.max(session.expiresAt, session.createdAt + 12 * 60 * 60 * 1000) : session.createdAt + 365 * 24 * 60 * 60 * 1000,
      session: { ...clean, ownerKey: undefined }
    };
    const [sessionOk] = await Promise.all([
      shared.set("hubJobs", myQrSharedId("session", session.id), doc).catch(() => false),
      shared.set("hubJobs", myQrSharedId("token", session.tokenHash), {
        kind: "myqr-token", sessionId: session.id, expiresAt: doc.expiresAt
      }).catch(() => false)
    ]);
    return Boolean(sessionOk);
  }
  async function persistMyQrSession(session, attempt = 0) {
    if (!session) return false;
    // Quota/transient shared-store failures must not turn a local
    // delete into "session not found": local session is authoritative,
    // persist retries with backoff and a background retry is queued.
    for (let i = 0; i < 3; i += 1) {
      if (await persistMyQrSessionOnce(session)) return true;
      if (shared.mode === "memory") return false;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
    if (attempt < 5 && !myQrPersistRetryTimers.has(session.id)) {
      const timer = setTimeout(() => {
        myQrPersistRetryTimers.delete(session.id);
        const local = myQr.load().sessions.find((x) => x.id === session.id) || session;
        persistMyQrSession(local, attempt + 1).catch(() => false);
      }, Math.min(60000, 5000 * (attempt + 1)));
      if (timer.unref) timer.unref();
      myQrPersistRetryTimers.set(session.id, timer);
    }
    return false;
  }
  function myQrSharedDegraded() {
    return shared.mode === "firestore-degraded" || [429, 500, 502, 503].includes(Number(shared.lastErrorStatus || 0));
  }
  async function deleteMyQrPhotoShared(session, photoId, ownerKey) {
    const removed = session?.photos?.find((ph) => ph.id === photoId) || null;
    const after = myQr.deletePhoto(session.id, ownerKey, photoId);
    if (!after) return { after: null, persisted: false };
    const persisted = await persistMyQrSession(after);
    // Remove shared photo bytes too; tombstone above is authoritative
    // for the grid even if chunk cleanup lags/fails.
    const file = removed?.file || after._removedPhoto?.file;
    if (file) {
      const meta = await myQrRace(shared.get("hubJobs", myQrSharedId("photo-meta", file), { fresh: true }), 3000);
      const total = Number(meta?.total || 0);
      const jobs = [shared.del("hubJobs", myQrSharedId("photo-meta", file)).catch(() => false)];
      for (let i = 0; i < total; i += 1) jobs.push(shared.del("hubJobChunks", `${myQrSharedId("photo", file)}_${i}`).catch(() => false));
      await Promise.all(jobs);
    }
    delete after._removedPhoto;
    return { after, persisted };
  }
  // Bounded: a stalling shared-store read must never hang verify/
  // poll past the client deadline (live 2026-12-23: upload page
  // stuck on "লিংক যাচাই" 30s+). Local copy wins instantly; the
  // shared read races a 3s deadline and falls back to local.
  function myQrRace(promise, ms) {
    return Promise.race([
      Promise.resolve(promise).catch(() => null),
      new Promise((r) => { const t = setTimeout(() => r(null), ms); if (t.unref) t.unref(); })
    ]);
  }
  async function loadMyQrSessionById(id) {
    const local = myQr.load().sessions.find((s) => s.id === id) || null;
    const doc = await myQrRace(shared.get("hubJobs", myQrSharedId("session", id), { fresh: true }), 3000);
    if (doc?.kind === "myqr-session" && doc.session?.id === id) return myQr.adoptSession(doc.session);
    // Shared-store miss / Firestore quota: local session wins, never
    // report a locally-known session as not found.
    return local;
  }
  async function loadMyQrSessionByToken(token) {
    const local = myQr.findByToken(token);
    if (local) return local;
    const tokenHash = crypto.createHash("sha256").update(String(token || "")).digest("hex");
    const idx = await myQrRace(shared.get("hubJobs", myQrSharedId("token", tokenHash), { fresh: true }), 3000);
    if (idx?.sessionId) return loadMyQrSessionById(idx.sessionId);
    return null;
  }
  async function persistMyQrPhoto(session, photo, buffer) {
    const b64 = buffer.toString("base64");
    const size = 200000;
    const total = Math.ceil(b64.length / size);
    for (let i = 0; i < total; i += 1) {
      await shared.set("hubJobChunks", `${myQrSharedId("photo", photo.file)}_${i}`, {
        kind: "myqr-photo", data: b64.slice(i * size, (i + 1) * size), expiresAt: photo.deleteAt
      }).catch(() => false);
    }
    await shared.set("hubJobs", myQrSharedId("photo-meta", photo.file), {
      kind: "myqr-photo-meta", total, expiresAt: photo.deleteAt
    }).catch(() => false);
  }
  async function loadMyQrPhotoBuffer(session, photo) {
    const local = myQr.photoBuffer(session, photo);
    if (local) return local;
    const meta = await shared.get("hubJobs", myQrSharedId("photo-meta", photo.file), { fresh: true }).catch(() => null);
    if (!meta?.total) return null;
    let b64 = "";
    for (let i = 0; i < meta.total; i += 1) {
      const chunk = await shared.get("hubJobChunks", `${myQrSharedId("photo", photo.file)}_${i}`, { fresh: true }).catch(() => null);
      if (!chunk?.data) return null;
      b64 += chunk.data;
    }
    const buffer = Buffer.from(b64, "base64");
    myQr.memoryPhotos.set(photo.file, buffer);
    return buffer;
  }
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

  // Idempotent session creation: client retries (jsonp->get->post) send
  // the same clientRequestId, so a timed-out first attempt that actually
  // created a session returns that session instead of orphaning it.
  const myQrCreateDedupe = new Map();
  async function createMyQrSession(req, res) {
    try {
      if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
      if (!myQrCreateAllowed(req)) {
        return sendMyQr(req, res, 403, { error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
      }
      const ownerKey = ensureGuestCookie(req, res);
      const ttlRaw = (req.query && req.query.ttl) ?? (req.body && req.body.ttl);
      const clientRequestId = String((req.query && req.query.crid) || (req.body && req.body.crid) || "").slice(0, 80);
      const dedupeKey = clientRequestId ? `${ownerKey}:${clientRequestId}` : "";
      if (dedupeKey) {
        const hit = myQrCreateDedupe.get(dedupeKey);
        if (hit && hit.expiresAt > Date.now()) {
          const existing = myQr.findOwned ? myQr.findOwned(hit.sessionId, ownerKey) : null;
          const session = existing || hit.session;
          return sendMyQr(req, res, 201, {
            ...myQr.ownerView(session),
            version: MYQR_VERSION,
            token: hit.token,
            uploadPath: `/qr-upload/${hit.token}?v=${MYQR_VERSION}`
          });
        }
        myQrCreateDedupe.delete(dedupeKey);
      }
      const { session, token } = myQr.createSession(ownerKey, ttlRaw);
      if (dedupeKey) {
        if (myQrCreateDedupe.size > 500) myQrCreateDedupe.clear();
        myQrCreateDedupe.set(dedupeKey, { sessionId: session.id, session, token, expiresAt: Date.now() + 15 * 60 * 1000 });
      }
      await myQrRace(persistMyQrSession(session), 4000);
      return sendMyQr(req, res, 201, {
        ...myQr.ownerView(session),
        version: MYQR_VERSION,
        token,
        uploadPath: `/qr-upload/${token}?v=${MYQR_VERSION}`
      });
    } catch (err) {
      console.error("myqr session create failed:", err?.message || err);
      return sendMyQr(req, res, 500, { error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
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
      if (err) return res.status(400).json({ error: "সেশন তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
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
      await loadMyQrSessionById(req.params.id);
      const session = myQr.findOwned(req.params.id, ownerKey);
      const token = String(req.query.t || "");
      const tokenOk = myQrTokenOk(session, token);
      if (!session || !tokenOk) {
        return res.status(404).json({ error: "QR কোড পাওয়া যায়নি।", version: MYQR_VERSION });
      }
      if (!myQr.isUploadOpen(session)) {
        return res.status(410).json({ error: "সেশনের মেয়াদ শেষ। নতুন সেশন শুরু করুন।", version: MYQR_VERSION });
      }
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
        .split(",")[0].trim().toLowerCase();
      if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) {
        return res.status(400).json({ error: "QR কোড তৈরি করা যায়নি।", version: MYQR_VERSION });
      }
      const protoRaw = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
      const proto = protoRaw === "http" || protoRaw === "https" ? protoRaw : (req.protocol === "http" ? "http" : "https");
      const uploadUrl = `${proto}://${host}/qr-upload/${token}?v=${MYQR_VERSION}`;
      const png = await QRCode.toBuffer(uploadUrl, { width: 640, margin: 2, type: "png" });
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-type", "image/png");
      res.setHeader("x-myqr-version", MYQR_VERSION);
      return res.status(200).send(png);
    } catch (err) {
      console.error("myqr qr render failed:", err?.message || err);
      if (!res.headersSent) {
        return res.status(500).json({ error: "QR কোড তৈরি করা যায়নি। আবার চেষ্টা করুন।", version: MYQR_VERSION });
      }
      return res.end();
    }
  });

  app.get("/api/hub/myqr/session/:id", myQrWatchdog, async (req, res) => {
    if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
    // JSONP is readable cross-site by design, so script-tag polls get
    // the same Fetch-Metadata / Origin / Referer guard as creation.
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { error: "সেশন পাওয়া যায়নি।", version: MYQR_VERSION });
    }
    const ownerKey = resolveAccountKey(req);
    myQr.purge();
    await loadMyQrSessionById(req.params.id);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) return sendMyQr(req, res, 404, { error: "সেশন পাওয়া যায়নি।", version: MYQR_VERSION });
    return sendMyQr(req, res, 200, { ...myQr.ownerView(session), version: MYQR_VERSION });
  });

  // Img-beacon fallbacks for close/delete when in-app fetch hangs
  // (round 6). State-changing GETs, so owner cookie AND the session
  // token AND the CSRF guard must all pass; answers a 1x1 GIF.
  app.get("/api/hub/myqr/session/:id/close-beacon", myQrWatchdog, async (req, res) => {
    if (!myQrCreateAllowed(req)) return sendMyQrBeacon(res, 403);
    const ownerKey = resolveAccountKey(req);
    await loadMyQrSessionById(req.params.id);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session || !myQrTokenOk(session, req.query.t)) return sendMyQrBeacon(res, 404);
    await persistMyQrSession(myQr.closeSession(req.params.id, ownerKey));
    return sendMyQrBeacon(res, 200);
  });

  app.get("/api/hub/myqr/session/:id/photos/:photoId/delete-beacon", myQrWatchdog, async (req, res) => {
    if (!myQrCreateAllowed(req)) return sendMyQrBeacon(res, 403);
    const ownerKey = resolveAccountKey(req);
    await loadMyQrSessionById(req.params.id);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) return sendMyQrBeacon(res, myQrSharedDegraded() ? 200 : 404);
    if (!myQrTokenOk(session, req.query.t)) return sendMyQrBeacon(res, 404);
    const { after } = await deleteMyQrPhotoShared(session, req.params.photoId, ownerKey);
    // Local tombstone is authoritative; persist retry runs in background.
    return sendMyQrBeacon(res, after || (session.deletedPhotoIds || []).includes(req.params.photoId) ? 200 : 404);
  });

  // Primary delete transport: JSONP script-tag (proven through the
  // applet proxy; DELETE fetch hung/failed silently live, grid
  // stayed 1/10). Owner cookie + session token + CSRF guard.
  app.get("/api/hub/myqr/session/:id/photos/:photoId/delete-jsonp", myQrWatchdog, async (req, res) => {
    if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
    if (!myQrCreateAllowed(req)) return sendJsonpOk(req, res, 403, { error: "ছবি মোছা যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।", version: MYQR_VERSION });
    const ownerKey = resolveAccountKey(req);
    await loadMyQrSessionById(req.params.id);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) {
      // Quota/shared miss is not a real delete failure: owner UI
      // tombstones locally and retries persist; exact error only
      // when lookup truly confirms no such session.
      if (myQrSharedDegraded()) return sendJsonpOk(req, res, 202, { ok: true, deletedPhotoId: req.params.photoId, persistPending: true, code: "MYQR_PERSIST_PENDING", version: MYQR_VERSION });
      return sendJsonpOk(req, res, 404, { error: "ছবি মোছা যায়নি। সেশন পাওয়া যায়নি, নতুন সেশন শুরু করুন।", version: MYQR_VERSION });
    }
    if (!myQrTokenOk(session, req.query.t)) {
      return sendJsonpOk(req, res, 404, { error: "ছবি মোছা যায়নি। সেশন পাওয়া যায়নি, নতুন সেশন শুরু করুন।", version: MYQR_VERSION });
    }
    if (!session.photos.some((ph) => ph.id === req.params.photoId)) {
      // Idempotent: already deleted (tombstone) counts as success.
      if ((session.deletedPhotoIds || []).includes(req.params.photoId)) {
        return sendJsonpOk(req, res, 200, { ...myQr.ownerView(session), deletedPhotoId: req.params.photoId, version: MYQR_VERSION });
      }
      return sendJsonpOk(req, res, 404, { error: "ছবিটি পাওয়া যায়নি। হয়তো আগেই মুছে গেছে।", version: MYQR_VERSION });
    }
    const { after, persisted } = await deleteMyQrPhotoShared(session, req.params.photoId, ownerKey);
    if (!after) return sendJsonpOk(req, res, 404, { error: "ছবিটি পাওয়া যায়নি। হয়তো আগেই মুছে গেছে।", version: MYQR_VERSION });
    return sendJsonpOk(req, res, 200, { ...myQr.ownerView(after), deletedPhotoId: req.params.photoId, persistPending: !persisted && shared.mode !== "memory", version: MYQR_VERSION });
  });

  app.post("/api/hub/myqr/session/:id/close", myQrWatchdog, async (req, res) => {
    const ownerKey = resolveAccountKey(req);
    await loadMyQrSessionById(req.params.id);
    const session = myQr.closeSession(req.params.id, ownerKey);
    if (session) await persistMyQrSession(session);
    if (!session) return res.status(404).json({ error: "সেশন পাওয়া যায়নি।" });
    return res.json(myQr.ownerView(session));
  });

  app.delete("/api/hub/myqr/session/:id/photos/:photoId", myQrWatchdog, async (req, res) => {
    const ownerKey = resolveAccountKey(req);
    await loadMyQrSessionById(req.params.id);
    const found = myQr.findOwned(req.params.id, ownerKey);
    if (!found) {
      if (myQrSharedDegraded()) return res.status(202).json({ ok: true, deletedPhotoId: req.params.photoId, persistPending: true, code: "MYQR_PERSIST_PENDING", version: MYQR_VERSION });
      return res.status(404).json({ error: "ছবি মোছা যায়নি। সেশন পাওয়া যায়নি, নতুন সেশন শুরু করুন।", version: MYQR_VERSION });
    }
    const { after, persisted } = await deleteMyQrPhotoShared(found, req.params.photoId, ownerKey);
    if (!after) return res.status(404).json({ error: "ছবিটি পাওয়া যায়নি। হয়তো আগেই মুছে গেছে।", version: MYQR_VERSION });
    return res.json({ ...myQr.ownerView(after), deletedPhotoId: req.params.photoId, persistPending: !persisted && shared.mode !== "memory", version: MYQR_VERSION });
  });

  app.get("/api/hub/myqr/session/:id/photos/:photoId", myQrWatchdog, async (req, res) => {
    const ownerKey = resolveAccountKey(req);
    myQr.purge();
    await loadMyQrSessionById(req.params.id);
    const session = myQr.findOwned(req.params.id, ownerKey);
    if (!session) return res.status(404).json({ error: "সেশন পাওয়া যায়নি।" });
    const photo = session.photos.find((p) => p.id === req.params.photoId);
    if (!photo) return res.status(404).json({ error: "ছবি পাওয়া যায়নি।" });
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", photo.mime);
    res.setHeader("content-disposition", `inline; filename="${encodeURIComponent(photo.filename)}"`);
    const buffered = await loadMyQrPhotoBuffer(session, photo);
    if (buffered) return res.status(200).send(buffered);
    const full = myQr.photoFilePath(session, photo);
    if (!full) return res.status(404).json({ error: "ছবির ফাইল পাওয়া যায়নি।" });
    // Stream manually: storage lives under a dot-directory (.cloud-storage)
    // which express sendFile would refuse by default.
    const stream = fs.createReadStream(full);
    stream.on("error", () => {
      if (!res.headersSent) res.status(404).json({ error: "ছবির ফাইল পাওয়া যায়নি।" });
      else res.end();
    });
    return stream.pipe(res);
  });

  // Public verify: JSONP script-tag primary (proven through the
  // applet proxy; plain fetch hung live 2026-12-23), plain JSON
  // without callback. Token is the capability; cross-site script
  // reads are blocked by the same guard as poll.
  app.get("/api/hub/myqr/public/:token", myQrWatchdog, async (req, res) => {
    if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
    if (myQrCallbackName(req) && !myQrCreateAllowed(req)) {
      return sendMyQr(req, res, 403, { open: false, error: "লিংক যাচাই করা যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।", version: MYQR_VERSION });
    }
    await loadMyQrSessionByToken(req.params.token);
    const status = myQr.publicStatus(req.params.token);
    if (!status) {
      return sendJsonpOk(req, res, 404, { open: false, error: "এই আপলোড লিংকটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।", version: MYQR_VERSION });
    }
    if (!status.open) {
      return sendJsonpOk(req, res, 200, { ...status, error: "আপলোডের সময় শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।", version: MYQR_VERSION });
    }
    return sendJsonpOk(req, res, 200, { ...status, version: MYQR_VERSION });
  });

  // Chunked JSONP upload finish: photo data arrives via the proven
  // /api/hub/upload/chunk-jsonp GET transport (POST JSON hangs in
  // the proxy), then this GET assembles + stores it in the session.
  app.get("/api/hub/myqr/upload-finish/:token", myQrWatchdogMs(60000), async (req, res) => {
    if (myQrCallbackName(req) === "") return sendMyQr(req, res, 400, {});
    if (!myQrCreateAllowed(req)) {
      return sendJsonpOk(req, res, 403, { error: "ছবি পাঠানো যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।", version: MYQR_VERSION });
    }
    const accountKey = ensureGuestCookie(req, res);
    const resolved = await resolveChunkUploads({ imageUploadId: String(req.query.uploadId || "") }, accountKey, { capability: true, total: Number(req.query.total) });
    if (!resolved.body) return sendJsonpOk(req, res, resolved.httpStatus || 409, { ...resolved.payload, version: MYQR_VERSION });
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(String(resolved.body.imageDataUrl || "").trim());
    if (!match) return sendJsonpOk(req, res, 415, { error: "শুধুমাত্র JPG, PNG অথবা WebP ছবি পাঠানো যাবে।", version: MYQR_VERSION });
    const buffer = Buffer.from(match[2], "base64");
    const declaredMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    const sharedSession = await loadMyQrSessionByToken(req.params.token);
    const result = myQr.addPhoto(req.params.token, {
      filename: String(req.query.filename || "photo.jpg").slice(0, 120), declaredMime, buffer
    });
    if (result.error) return sendJsonpOk(req, res, result.status || 400, { error: result.error, version: MYQR_VERSION });
    await myQrRace(Promise.all([persistMyQrPhoto(sharedSession, result.photo, buffer), persistMyQrSession(sharedSession)]), 20000);
    return sendJsonpOk(req, res, 201, {
      ok: true, received: result.received, remaining: result.remaining,
      maxPhotos: MAX_PHOTOS, maxBytes: MAX_PHOTO_BYTES, version: MYQR_VERSION
    });
  });

  app.post("/api/hub/myqr/upload/:token", myQrWatchdogMs(60000), express.json({ limit: "4mb" }), async (req, res) => {
    const body = req.body || {};
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(String(body.dataUrl || "").trim());
    if (!match) {
      return res.status(415).json({ error: "শুধুমাত্র JPG, PNG অথবা WebP ছবি পাঠানো যাবে।" });
    }
    let buffer;
    try {
      buffer = Buffer.from(match[2], "base64");
    } catch {
      return res.status(400).json({ error: "ছবি পড়া যায়নি। আবার চেষ্টা করুন।" });
    }
    const declaredMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    const sharedSession = await loadMyQrSessionByToken(req.params.token);
    const result = myQr.addPhoto(req.params.token, {
      filename: body.filename,
      declaredMime,
      buffer
    });
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    await myQrRace(Promise.all([persistMyQrPhoto(sharedSession, result.photo, buffer), persistMyQrSession(sharedSession)]), 20000);
    return res.status(201).json({
      ok: true,
      received: result.received,
      remaining: result.remaining,
      maxPhotos: MAX_PHOTOS,
      maxBytes: MAX_PHOTO_BYTES
    });
  });

  // External client JS: app CSP is script-src 'self', so the upload
  // page's inline script never executed live (verify stuck forever).
  app.get("/qr-upload-client.js", (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-type", "application/javascript; charset=utf-8");
    res.setHeader("x-myqr-version", MYQR_VERSION);
    return res.send(renderUploadClientJs(MYQR_VERSION));
  });

  app.get(["/qr-upload", "/qr-upload/:token"], (req, res) => {
    res.setHeader("cache-control", "no-store, no-cache, must-revalidate");
    res.setHeader("pragma", "no-cache");
    res.setHeader("expires", "0");
    res.setHeader("x-myqr-version", MYQR_VERSION);
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.send(renderUploadPage(req.params.token, MYQR_VERSION));
  });

}

module.exports = { registerHubRoutes, MYQR_VERSION };
