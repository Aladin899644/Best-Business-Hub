const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const zlib = require("zlib");
const os = require("os");
const dns = require("dns").promises;
const net = require("net");
const { execFile } = require("child_process");
const { GoogleGenAI, Type, ThinkingLevel } = require("@google/genai");
const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");
const { WebSocketServer } = require("ws");
const QRCode = require("qrcode");
const subCore = require("./lib/subscription-core");
const { createSubscriptionFirestore } = require("./lib/subscription-firestore");
const {
  AppLoginCodeStore,
  isValidChallenge,
  validateGoogleIdTokenClaims
} = require("./lib/app-login-code");
const { validateNewPassword, LoginGuard } = require("./lib/auth-security");

if (typeof process.loadEnvFile === "function" && fs.existsSync(path.join(__dirname, ".env"))) {
  try {
    process.loadEnvFile(path.join(__dirname, ".env"));
  } catch {}
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((req, res, next) => {
  if (req.method === "HEAD" || req.headers.range) return next();
  const ae = String(req.headers["accept-encoding"] || "");
  if (!/\bgzip\b/i.test(ae)) return next();
  // Hub API responses (My QR, AI jobs, OCR) are small JSON: never
  // gzip them (live 2026-12-22 job-start/OCR stalls), so a
  // 201 + Set-Cookie response always ends immediately (round-4
  // timeout diagnosis, 2026-12-21).
  if (req.path.startsWith("/api/cloud/") || req.path.startsWith("/api/admin/export-zip") || req.path.startsWith("/api/workspace/stream") || req.path.startsWith("/api/hub/")) {
    return next();
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);
  let gzipStream = null;
  let decided = false;
  let ended = false;
  let socketBackpressured = false;
  let needsPipeDrain = false;

  const shouldCompress = () => {
    if (decided) return Boolean(gzipStream);
    decided = true;
    if (res.headersSent) return false;
    if (res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 204 || res.statusCode === 304) return false;
    if (res.getHeader("content-encoding")) return false;
    const ctype = String(res.getHeader("content-type") || "").toLowerCase();
    if (!ctype || ctype.includes("text/event-stream")) return false;
    if (!/(?:text\/|application\/javascript|application\/json|image\/svg\+xml|application\/manifest\+json)/i.test(ctype)) {
      return false;
    }
    const rawLen = Number(res.getHeader("content-length") || 0);
    if (rawLen > 0 && rawLen < 1024) return false;
    res.removeHeader("content-length");
    res.setHeader("content-encoding", "gzip");
    const etag = res.getHeader("etag");
    if (typeof etag === "string" && etag && !etag.startsWith("W/")) {
      res.setHeader("etag", `W/${etag}`);
    }
    const vary = String(res.getHeader("vary") || "");
    if (!/\baccept-encoding\b/i.test(vary)) {
      res.setHeader("vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
    }
    gzipStream = zlib.createGzip({ level: 5 });
    gzipStream.on("data", (chunk) => {
      if (origWrite(chunk) === false) {
        socketBackpressured = true;
        gzipStream.pause();
      }
    });
    gzipStream.on("drain", () => {
      if (!ended && !socketBackpressured && needsPipeDrain) {
        needsPipeDrain = false;
        res.emit("drain");
      }
    });
    gzipStream.on("end", () => {
      ended = true;
      origEnd();
    });
    gzipStream.on("error", () => {
      ended = true;
      try { origEnd(); } catch {}
    });
    return true;
  };

  res.on("drain", () => {
    if (socketBackpressured) {
      socketBackpressured = false;
      if (gzipStream && !gzipStream.destroyed) {
        gzipStream.resume();
        if (needsPipeDrain && !ended && !gzipStream.writableNeedDrain) {
          needsPipeDrain = false;
          res.emit("drain");
        }
      }
    }
  });
  res.on("close", () => {
    ended = true;
    if (gzipStream && !gzipStream.destroyed) {
      gzipStream.destroy();
    }
  });

  res.writeHead = (statusCode, statusMessage, headers) => {
    if (typeof statusMessage === "object" && statusMessage !== null) {
      for (const [k, v] of Object.entries(statusMessage)) {
        res.setHeader(k, v);
      }
      statusMessage = undefined;
    } else if (headers && typeof headers === "object") {
      for (const [k, v] of Object.entries(headers)) {
        res.setHeader(k, v);
      }
    }
    res.statusCode = statusCode;
    shouldCompress();
    return statusMessage ? origWriteHead(statusCode, statusMessage) : origWriteHead(statusCode);
  };

  res.write = (chunk, encoding, cb) => {
    if (shouldCompress()) {
      const ok = gzipStream.write(chunk, encoding, cb);
      if (!ok) needsPipeDrain = true;
      return ok;
    }
    return origWrite(chunk, encoding, cb);
  };
  res.end = (chunk, encoding, cb) => {
    if (shouldCompress()) {
      if (typeof chunk === "function") {
        gzipStream.end(chunk);
      } else if (chunk !== undefined && chunk !== null) {
        if (typeof encoding === "function") gzipStream.end(chunk, encoding);
        else if (encoding) gzipStream.end(chunk, encoding, cb);
        else gzipStream.end(chunk, cb);
      } else {
        gzipStream.end(typeof encoding === "function" ? encoding : cb);
      }
      return res;
    }
    return origEnd(chunk, encoding, cb);
  };
  next();
});

/* Performance: precompress the large HTML shells and versioned text
   assets once per file version (Brotli when accepted, gzip otherwise)
   instead of streaming + gzipping hundreds of KB on every request.
   Versioned assets stay immutable for a year; HTML keeps ETag
   revalidation so deploys are visible immediately. */
const compressedFileCache = new Map();
const VERSIONED_TEXT_ASSETS = {
  "/script.js": ["script.js", "136", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "115", "text/css; charset=utf-8"],
  "/design-themes.css": ["design-themes.css", "10", "text/css; charset=utf-8"],
  "/design-themes.js": ["design-themes.js", "4", "text/javascript; charset=utf-8"],
  "/boot-init.js": ["boot-init.js", "1", "text/javascript; charset=utf-8"],
  "/boot-loader.js": ["boot-loader.js", "5", "text/javascript; charset=utf-8"],
  "/customer-helpers.js": ["customer-helpers.js", "4", "text/javascript; charset=utf-8"],
  "/landing.js": ["landing.js", "2", "text/javascript; charset=utf-8"],
  "/due-ledger-engine.js": ["due-ledger-engine.js", "108", "text/javascript; charset=utf-8"],
  "/payment-gateway-ui.js": ["payment-gateway-ui.js", "110", "text/javascript; charset=utf-8"],
  "/jarvis-assistant.js": ["jarvis-assistant.js", "108", "text/javascript; charset=utf-8"],
  "/pwa.js": ["pwa.js", "111", "text/javascript; charset=utf-8"],
  "/vendor/fontawesome/css/all.min.css": ["vendor/fontawesome/css/all.min.css", "640", "text/css; charset=utf-8"]
};
function preferredEncoding(req) {
  const ae = String(req.headers["accept-encoding"] || "");
  if (/\bbr\b/i.test(ae)) return "br";
  if (/\bgzip\b/i.test(ae)) return "gzip";
  return "";
}
async function compressedFileVariant(filePath, variant, transform) {
  const stat = await fs.promises.stat(filePath);
  const key = `${filePath}|${variant}|${stat.mtimeMs}|${stat.size}`;
  let entry = compressedFileCache.get(key);
  if (!entry) {
    entry = (async () => {
      let raw = await fs.promises.readFile(filePath);
      if (transform) raw = Buffer.from(transform(raw.toString("utf8")), "utf8");
      const [br, gz] = await Promise.all([
        new Promise((resolve, reject) => zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, (e, b) => e ? reject(e) : resolve(b))),
        new Promise((resolve, reject) => zlib.gzip(raw, { level: 6 }, (e, b) => e ? reject(e) : resolve(b)))
      ]);
      return { raw, br, gzip: gz, etagBase: `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}-${variant}"` };
    })();
    compressedFileCache.set(key, entry);
    if (compressedFileCache.size > 40) compressedFileCache.delete(compressedFileCache.keys().next().value);
    entry.catch(() => compressedFileCache.delete(key));
  }
  return entry;
}
async function sendCompressedFile(req, res, filePath, { contentType, cacheControl, variant = "raw", transform = null }) {
  const data = await compressedFileVariant(filePath, variant, transform);
  const encoding = preferredEncoding(req);
  const etag = encoding ? `W/${data.etagBase.slice(0, -1)}-${encoding}"` : data.etagBase;
  res.setHeader("content-type", contentType);
  res.setHeader("cache-control", cacheControl);
  res.setHeader("etag", etag);
  res.setHeader("vary", "Accept-Encoding");
  const inm = String(req.headers["if-none-match"] || "");
  if (inm && inm.split(",").map(x => x.trim().replace(/^W\//, "")).includes(etag.replace(/^W\//, ""))) {
    return res.status(304).end();
  }
  const body = encoding ? data[encoding] : data.raw;
  if (encoding) res.setHeader("content-encoding", encoding);
  res.setHeader("content-length", String(body.length));
  if (req.method === "HEAD") return res.status(200).end();
  return res.status(200).send(body);
}
function sendCachedHtml(req, res, filePath, options = {}) {
  return sendCompressedFile(req, res, filePath, {
    contentType: "text/html; charset=utf-8",
    cacheControl: options.cacheControl || "no-cache, must-revalidate",
    variant: options.variant || "html",
    transform: options.transform || null
  }).catch(() => {
    if (!res.headersSent) res.sendFile(filePath);
  });
}
app.use((req, res, next) => {
  if ((req.method !== "GET" && req.method !== "HEAD") || req.headers.range) return next();
  const asset = VERSIONED_TEXT_ASSETS[String(req.path || "").toLowerCase()];
  if (!asset || String(req.query?.v || "") !== asset[1]) return next();
  return sendCompressedFile(req, res, path.join(__dirname, asset[0]), {
    contentType: asset[2],
    cacheControl: "public, max-age=31536000, immutable",
    variant: `v${asset[1]}`
  }).catch(next);
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const MAX_FILE = 50 * 1024 * 1024;
const TOTAL_QUOTA = 10 * 1024 * 1024 * 1024;
const SAFE_INLINE_CLOUD_MIME_RE = /^(?:image\/(?:png|jpeg|webp|gif)|application\/pdf|video\/(?:mp4|webm|ogg)|audio\/(?:mpeg|mp4|ogg|wav|webm)|text\/plain)$/i;
const FORBIDDEN_OBJ_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_HOST_RE = /^[a-z0-9.\-:[\]]{1,253}$/i;

function isForbiddenKey(k) {
  return FORBIDDEN_OBJ_KEYS.has(String(k || ""));
}

function sanitizePlainValue(val, depth = 0) {
  if (depth > 12 || val === null || val === undefined) return val;
  if (typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((item) => sanitizePlainValue(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (isForbiddenKey(k)) continue;
    out[k] = sanitizePlainValue(v, depth + 1);
  }
  return out;
}

function toSafeNullDict(raw) {
  const dict = Object.create(null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return dict;
  for (const [k, v] of Object.entries(raw)) {
    if (isForbiddenKey(k)) continue;
    dict[k] = sanitizePlainValue(v);
  }
  return dict;
}

function getValidatedHost(req) {
  const raw = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (raw && VALID_HOST_RE.test(raw)) return raw;
  return `127.0.0.1:${PORT}`;
}

function normalizeCloudServeMime(rawMime) {
  const clean = String(rawMime || "").split(";")[0].trim().toLowerCase();
  const normalized = clean === "image/jpg" ? "image/jpeg" : clean;
  if (SAFE_INLINE_CLOUD_MIME_RE.test(normalized)) return normalized;
  return "application/octet-stream";
}

function getSafeShareCsp(isSafeInline) {
  return isSafeInline
    ? "sandbox; default-src 'none'; img-src 'self' blob:; media-src 'self' blob:; style-src 'unsafe-inline'"
    : "sandbox; default-src 'none'";
}

const APP_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://cdnjs.cloudflare.com https://unpkg.com https://www.gstatic.com https://apis.google.com https://accounts.google.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com https://accounts.google.com",
  "font-src 'self' https://cdnjs.cloudflare.com https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob: ws: wss: https://accounts.google.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://firebasestorage.googleapis.com https://www.gstatic.com https://storage.googleapis.com https://cdn.jsdelivr.net https://huggingface.co https://*.cdn.hf.co https://cdn-lfs.huggingface.co https://api.ocr.space https://tessdata.projectnaptha.com",
  "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com",
  "worker-src 'self' blob: https://cdn.jsdelivr.net",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com https://*.run.app"
].join("; ");

app.use((req, res, next) => {
  if (req.method === "TRACE" || req.method === "TRACK") {
    return res.status(405).end();
  }
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  res.setHeader("permissions-policy", "camera=(self), microphone=(self), geolocation=()");
  res.setHeader("cross-origin-opener-policy", "same-origin-allow-popups");
  res.setHeader("cross-origin-resource-policy", "same-origin");
  if (isHttpsRequest(req)) {
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  if (!req.path.startsWith("/api/")) {
    res.setHeader("content-security-policy", APP_PAGE_CSP);
  }
  // Private app areas must never be indexed (robots.txt is not access
  // control; data APIs enforce auth separately). Public: / and /customer.
  if (/^\/(?:api|studio|grocery|business|login|shop-select|admin|account|qr-upload|jarvis-remote)(?:\/|$)/i.test(req.path)) {
    res.setHeader("x-robots-tag", "noindex, nofollow");
  }
  next();
});

function resolveStorageDir() {
  const candidates = [
    path.join(__dirname, ".cloud-storage"),
    path.join(os.tmpdir(), "sera-business-hub-storage")
  ];
  for (const dir of candidates) {
    try {
      fs.mkdirSync(path.join(dir, "blobs"), { recursive: true });
      const probe = path.join(dir, `.write-test-${process.pid}`);
      fs.writeFileSync(probe, "ok");
      fs.unlinkSync(probe);
      return dir;
    } catch {}
  }
  return candidates[1];
}

const STORAGE_DIR = resolveStorageDir();
const BLOBS_DIR = path.join(STORAGE_DIR, "blobs");
const BACKUPS_DIR = path.join(STORAGE_DIR, "backups");
const META_PATH = path.join(STORAGE_DIR, "metadata.json");
const ADMIN_STORE_PATH = path.join(STORAGE_DIR, "admin-store.json");
const SUBSCRIPTION_STORE_PATH = path.join(STORAGE_DIR, "subscription-store.json");
const WORKSPACE_USERS_PATH = path.join(STORAGE_DIR, "workspace-users.json");
const WORKSPACE_SESSIONS_PATH = path.join(STORAGE_DIR, "workspace-sessions.json");
const WORKSPACE_DB_PATH = path.join(STORAGE_DIR, "workspace-db.json");
const EMAIL_ALIASES_PATH = path.join(STORAGE_DIR, "email-aliases.json");
const WALLET_SYNC_PATH = path.join(STORAGE_DIR, "wallet-sync.json");
const SECURITY_EVENTS_PATH = path.join(STORAGE_DIR, "security-events.json");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const WORKSPACE_ACCESS_TTL_MS = 15 * 60 * 1000;
const WORKSPACE_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const RECOVERY_TOKEN_TTL_MS = 15 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const BOT_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const EMAIL_VERIFY_TTL_MS = 15 * 60 * 1000;
const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CLOUD_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const SECURITY_HMAC_KEY = String(process.env.SESSION_SECRET || "").trim() || crypto.randomBytes(32).toString("hex");
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const WORKSPACE_COLLECTIONS = new Set([
  "products",
  "sales",
  "computerServices",
  "schoolStudents",
  "schoolFormQuestions",
  "schoolDocuments",
  "printOrders",
  "bkashTransactions",
  "nagadTransactions",
  "dueLedger",
  "businessSettings",
  "onlineProducts",
  "publicShopProfiles"
]);
const adminSessions = new Map();
const adminRateLimits = new Map();
const authRateLimits = new Map();
const workspaceUsers = new Map();
const workspaceSessions = new Map();
const emailAliases = new Map();
const recoveryTokens = new Map();
const mfaChallenges = new Map();
const emailVerificationTokens = new Map();
const webauthnChallenges = new Map();
const usedBotChallengeNonces = new Map();
const apiGlobalRateLimits = new Map();
const ipViolationBuckets = new Map();
const failedLoginBuckets = new Map();
const loginGuard = new LoginGuard();
const LOGIN_LOCKED_ERROR = "অনেকবার ভুল চেষ্টা হয়েছে। নিরাপত্তার জন্য কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন।";
function loginGuardKey(req, identifier) {
  const norm = normalizeEmailAlias(identifier) || String(identifier || "").trim().toLowerCase().slice(0, 140);
  return `${getClientIp(req)}|${norm}`;
}
function sendLoginLocked(res, retryAfterSec) {
  res.setHeader("retry-after", String(Math.max(1, retryAfterSec || 60)));
  return res.status(429).json({ error: LOGIN_LOCKED_ERROR, retryAfterSec: Math.max(1, retryAfterSec || 60) });
}
const workspaceDb = Object.create(null);

try {
  fs.mkdirSync(BLOBS_DIR, { recursive: true });
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
} catch (err) {
  console.warn("Could not create storage directories:", err.message);
}

// Data Protection Layer: AES-256-GCM Encryption at Rest (when DATA_ENCRYPTION_KEY env secret is configured)
let cachedDataKeySource = "";
let cachedDataKeyBuf = null;
function getDataEncryptionKey() {
  const raw = String(process.env.DATA_ENCRYPTION_KEY || "").trim();
  if (!raw) return null;
  if (cachedDataKeyBuf && cachedDataKeySource === raw) return cachedDataKeyBuf;
  cachedDataKeySource = raw;
  cachedDataKeyBuf = crypto.scryptSync(raw, "sera-business-hub-aes256gcm-v1", 32, SCRYPT_PARAMS);
  return cachedDataKeyBuf;
}

const BLOB_ENC_MAGIC = Buffer.from("SERAENC1", "ascii");
function encryptBufferAtRest(plainBuf) {
  const key = getDataEncryptionKey();
  const buf = Buffer.isBuffer(plainBuf) ? plainBuf : Buffer.from(plainBuf || "");
  if (!key) return buf;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(buf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BLOB_ENC_MAGIC, iv, tag, ct]);
}

function decryptBufferAtRest(storedBuf) {
  const buf = Buffer.isBuffer(storedBuf) ? storedBuf : Buffer.from(storedBuf || "");
  if (buf.length < 36 || !buf.subarray(0, 8).equals(BLOB_ENC_MAGIC)) {
    return buf;
  }
  const key = getDataEncryptionKey();
  if (!key) {
    throw new Error("Encrypted data requires DATA_ENCRYPTION_KEY in server environment.");
  }
  const iv = buf.subarray(8, 20);
  const tag = buf.subarray(20, 36);
  const ct = buf.subarray(36);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function encryptSecretField(plain) {
  const str = String(plain || "");
  if (!str) return "";
  if (str.startsWith("enc:v1:")) return str;
  const key = getDataEncryptionKey();
  if (!key) return str;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(str, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

function decryptSecretField(stored) {
  const str = String(stored || "");
  if (!str) return "";
  if (!str.startsWith("enc:v1:")) return str;
  const key = getDataEncryptionKey();
  if (!key) return "";
  const parts = str.split(":");
  if (parts.length !== 5) return "";
  try {
    const iv = Buffer.from(parts[2], "base64url");
    const tag = Buffer.from(parts[3], "base64url");
    const ct = Buffer.from(parts[4], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

// Security Monitoring, WAF, Threat Detection & Incident Response Store
let securityState = {
  lockdownMode: false,
  blockedIps: [],
  events: []
};

function loadSecurityState() {
  if (!fs.existsSync(SECURITY_EVENTS_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(SECURITY_EVENTS_PATH, "utf8"));
    const now = Date.now();
    securityState = {
      lockdownMode: Boolean(raw?.lockdownMode),
      blockedIps: Array.isArray(raw?.blockedIps)
        ? raw.blockedIps.filter((b) => b && b.ip && (b.permanent || (Number(b.expiresAt) || 0) > now)).slice(0, 500)
        : [],
      events: Array.isArray(raw?.events) ? raw.events.slice(0, 300) : []
    };
  } catch (err) {
    console.warn("Could not load security state:", err.message);
  }
}

// Async, debounced, fire-and-forget: this runs on the /api gateway
// request path (e.g. CORS origin mismatch -> recordSecurityViolation
// -> saveSecurityState). A stalling sync write on deployment disk
// blocks the event loop, so the request hangs and even route
// watchdog timers cannot fire — matching the live My QR hang where
// in-app fetches (which carry an Origin header) timed out while
// direct navigation (no Origin) answered instantly (2026-12-21).
// In-memory securityState stays the source of truth per request.
let securitySaveTimer = null;
let securitySaveInFlight = false;
let securitySavePending = false;
function saveSecurityState() {
  if (securitySaveTimer) return;
  securitySaveTimer = setTimeout(() => {
    securitySaveTimer = null;
    if (securitySaveInFlight) {
      securitySavePending = true;
      return;
    }
    securitySaveInFlight = true;
    const snapshot = JSON.stringify(securityState, null, 2);
    const tmp = `${SECURITY_EVENTS_PATH}.${process.pid}.tmp`;
    fs.promises.mkdir(path.dirname(SECURITY_EVENTS_PATH), { recursive: true })
      .then(() => fs.promises.writeFile(tmp, snapshot, "utf8"))
      .then(() => fs.promises.rename(tmp, SECURITY_EVENTS_PATH))
      .catch((err) => console.warn("Could not save security state:", err.message))
      .finally(() => {
        securitySaveInFlight = false;
        if (securitySavePending) {
          securitySavePending = false;
          saveSecurityState();
        }
      });
  }, 150);
  if (typeof securitySaveTimer.unref === "function") securitySaveTimer.unref();
}

loadSecurityState();

function getClientIp(req) {
  const raw = String(req?.headers?.["x-forwarded-for"] || req?.ip || req?.socket?.remoteAddress || "unknown")
    .split(",")[0]
    .trim();
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw || "unknown";
}

function recordSecurityEvent({ type, severity = "info", category = "general", req = null, ip = "", actor = "", details = "", email = "" }) {
  const evtIp = String(ip || (req ? getClientIp(req) : "")).slice(0, 64);
  const evt = {
    id: crypto.randomUUID(),
    type: String(type || "EVENT").slice(0, 64),
    severity: ["info", "warning", "high", "critical"].includes(severity) ? severity : "info",
    category: String(category || "general").slice(0, 32),
    ip: evtIp,
    actor: String(actor || "").slice(0, 140),
    email: normalizeEmailAlias(email || actor || "") || String(email || "").slice(0, 140),
    path: req ? String(req.originalUrl || req.url || "").slice(0, 180) : "",
    details: String(details || "").slice(0, 260),
    acknowledged: false,
    createdAt: Date.now()
  };
  const duplicate = securityState.events.find((e) =>
    e.type === evt.type && e.email === evt.email && e.ip === evt.ip &&
    e.details === evt.details && Math.abs((Number(e.createdAt) || 0) - evt.createdAt) < 60000);
  if (duplicate) return duplicate;
  securityState.events.unshift(evt);
  if (securityState.events.length > 300) {
    securityState.events = securityState.events.slice(0, 300);
  }
  saveSecurityState();
  return evt;
}

function getBlockedIpEntry(ip) {
  const cleanIp = String(ip || "").trim();
  if (!cleanIp) return null;
  const now = Date.now();
  let changed = false;
  const active = [];
  let match = null;
  for (const item of securityState.blockedIps) {
    if (!item || !item.ip) continue;
    if (!item.permanent && (Number(item.expiresAt) || 0) <= now) {
      changed = true;
      continue;
    }
    active.push(item);
    if (item.ip === cleanIp) match = item;
  }
  if (changed) {
    securityState.blockedIps = active;
    saveSecurityState();
  }
  return match;
}

function blockIpAddress(ip, reason, { permanent = false, durationMs = 15 * 60 * 1000, actor = "system" } = {}) {
  const cleanIp = String(ip || "").trim();
  if (!cleanIp || cleanIp === "unknown") return null;
  const now = Date.now();
  securityState.blockedIps = securityState.blockedIps.filter((b) => b.ip !== cleanIp);
  const rec = {
    ip: cleanIp,
    reason: String(reason || "Suspicious activity").slice(0, 180),
    permanent: Boolean(permanent),
    blockedAt: now,
    expiresAt: permanent ? 0 : now + durationMs,
    actor: String(actor || "system").slice(0, 120)
  };
  securityState.blockedIps.unshift(rec);
  if (securityState.blockedIps.length > 500) {
    securityState.blockedIps = securityState.blockedIps.slice(0, 500);
  }
  saveSecurityState();
  recordSecurityEvent({
    type: "SUSPICIOUS_IP_BLOCKED",
    severity: "critical",
    category: "threat",
    ip: cleanIp,
    actor,
    details: `${rec.reason} (${permanent ? "permanent" : "15m auto-block"})`
  });
  return rec;
}

function recordSecurityViolation(req, type, details) {
  const ip = getClientIp(req);
  const now = Date.now();
  if (ipViolationBuckets.size > 3000) pruneRateLimitMap(ipViolationBuckets, 10 * 60 * 1000);
  const bucket = ipViolationBuckets.get(ip);
  let count = 1;
  if (!bucket || now - bucket.windowStart > 10 * 60 * 1000) {
    ipViolationBuckets.set(ip, { windowStart: now, count: 1 });
  } else {
    bucket.count += 1;
    count = bucket.count;
  }
  recordSecurityEvent({ type, severity: "high", category: "waf", req, ip, details });
  if (count >= 12 && ip !== "127.0.0.1" && ip !== "::1") {
    blockIpAddress(ip, `Exceeded security violation threshold (${count}/10m: ${type})`, { permanent: false, durationMs: 15 * 60 * 1000 });
  }
}

function trackFailedLogin(req, identifier) {
  const ip = getClientIp(req);
  const normEmail = normalizeEmailAlias(identifier) || String(identifier || "").trim().toLowerCase().slice(0, 140);
  const key = `${ip}|${normEmail}`;
  const now = Date.now();
  if (failedLoginBuckets.size > 3000) pruneRateLimitMap(failedLoginBuckets, 10 * 60 * 1000);
  const bucket = failedLoginBuckets.get(key);
  let count = 1;
  if (!bucket || now - bucket.windowStart > 10 * 60 * 1000) {
    failedLoginBuckets.set(key, { windowStart: now, count: 1 });
  } else {
    bucket.count += 1;
    count = bucket.count;
  }
  recordSecurityEvent({
    type: count >= 3 ? "FAILED_LOGIN_ALERT" : "FAILED_LOGIN",
    severity: count >= 3 ? "critical" : "warning",
    category: "auth",
    req,
    ip,
    actor: normEmail || "unknown",
    email: normEmail,
    details: count >= 3 ? `${count} consecutive failed login attempts in 10 minutes` : "Invalid credentials supplied"
  });
  if (count >= 10 && ip !== "127.0.0.1" && ip !== "::1") {
    blockIpAddress(ip, `Brute-force login threshold reached (${count} failed attempts)`, { permanent: false, durationMs: 15 * 60 * 1000 });
  }
}

const WAF_URL_PATTERNS = [
  /\.\.[/\\]/i,
  /%2e%2e[%2f\\]/i,
  /%00|\x00/,
  /<\s*script\b/i,
  /javascript\s*:/i,
  /\bunion\s+all\s+select\b|\bunion\s+select\b/i,
  /['"`]\s*or\s+['"`]?\d+['"`]?\s*=\s*['"`]?\d+/i,
  /;\s*(?:drop|truncate|alter)\s+table\b/i
];

const WAF_STRUCTURED_TEXT_RE = /<\s*script\b|\bon(?:error|load|click)\s*=|javascript\s*:|\x00/i;

function inspectWafPayload(val, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return "";
  if (typeof val === "string") {
    if (WAF_STRUCTURED_TEXT_RE.test(val)) return "Suspicious script/null-byte pattern in structured field";
    return "";
  }
  if (Array.isArray(val)) {
    for (const item of val.slice(0, 200)) {
      const hit = inspectWafPayload(item, depth + 1);
      if (hit) return hit;
    }
    return "";
  }
  if (typeof val === "object") {
    for (const [k, v] of Object.entries(val)) {
      if (isForbiddenKey(k)) return `Forbidden object key (${k})`;
      if (String(k).startsWith("$")) return `Forbidden query operator (${k})`;
      const hit = inspectWafPayload(v, depth + 1);
      if (hit) return hit;
    }
  }
  return "";
}

function enforceStructuredWaf(req, res) {
  if (!req.body || typeof req.body !== "object") return true;
  const hit = inspectWafPayload(req.body);
  if (!hit) return true;
  recordSecurityViolation(req, "WAF_BLOCKED", hit);
  res.status(400).json({ error: "Request rejected by API Security Gateway (WAF)." });
  return false;
}

app.use("/api/auth", (req, res, next) => {
  res.setHeader("cache-control", "no-store");
  next();
});

// API Security Gateway: Strict CORS Allowlisting, IP Blocking, Global Rate Limit & Request Validation
app.use("/api", (req, res, next) => {
  const clientIp = getClientIp(req);
  const blocked = getBlockedIpEntry(clientIp);
  if (blocked) {
    return res.status(403).json({
      error: "Access temporarily blocked due to suspicious activity.",
      blocked: true,
      expiresAt: blocked.expiresAt || 0
    });
  }

  const origin = String(req.headers.origin || "").trim();
  const reqHost = getValidatedHost(req).toLowerCase();
  const isWebhookRoute = req.path === "/wallet/sms-webhook";
  const isPublicReadRoute = req.method === "GET" && (
    req.path === "/firebase-config" ||
    req.path === "/site-config" ||
    req.path === "/hub/bg-model" ||
    req.path === "/hub/application-portals" ||
    req.path === "/hub/portal-preview" ||
    req.path.startsWith("/cloud/share/")
  );

  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = "";
    }
    const allowedOriginHosts = new Set([
      reqHost,
      String(req.headers.host || "").split(",")[0].trim().toLowerCase(),
      String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase()
    ].filter(Boolean));
    if (originHost && allowedOriginHosts.has(originHost)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-credentials", "true");
      res.setHeader("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("access-control-allow-headers", "Authorization, Content-Type, Idempotency-Key, X-Admin-Token, X-Requested-With, X-Wallet-Token");
      res.setHeader("vary", "Origin");
    } else if (!isWebhookRoute && !isPublicReadRoute) {
      recordSecurityViolation(req, "CORS_ORIGIN_BLOCKED", `Cross-origin blocked from ${origin.slice(0, 120)}`);
      return res.status(403).json({ error: "Cross-origin API request rejected by CORS policy." });
    }
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (!checkRateLimitBucket(apiGlobalRateLimits, req, 300, 60 * 1000)) {
    recordSecurityViolation(req, "RATE_LIMIT_EXCEEDED", "Global API rate limit exceeded (300/min)");
    return res.status(429).json({ error: "Too many API requests. Please slow down." });
  }

  const targetUrl = String(req.originalUrl || req.url || "");
  let decodedUrl = targetUrl;
  try {
    decodedUrl = decodeURIComponent(targetUrl);
  } catch {}
  for (const re of WAF_URL_PATTERNS) {
    if (re.test(targetUrl) || re.test(decodedUrl)) {
      recordSecurityViolation(req, "WAF_BLOCKED", `Blocked suspicious URL/query pattern on ${req.path}`);
      return res.status(400).json({ error: "Request rejected by API Security Gateway (WAF)." });
    }
  }

  next();
});

// Bot Protection Challenge & Verification
function issueBotChallenge(req) {
  const now = Date.now();
  const uaHash = hashTokenSha256(String(req.headers["user-agent"] || "browser")).slice(0, 16);
  const payload = Buffer.from(JSON.stringify({
    n: crypto.randomBytes(12).toString("hex"),
    u: uaHash,
    iat: now,
    exp: now + BOT_CHALLENGE_TTL_MS
  }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SECURITY_HMAC_KEY).update(payload).digest("base64url");
  return { challengeToken: `${payload}.${sig}`, issuedAt: now, expiresAt: now + BOT_CHALLENGE_TTL_MS };
}

function verifyBotSubmission(req, res) {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const trap = String(b.botTrap || b.company_website || b.website || "").trim();
  if (trap) {
    recordSecurityViolation(req, "BOT_HONEYPOT_TRIGGERED", "Hidden honeypot field filled by automated client");
    res.status(403).json({ error: "Automated bot submission rejected." });
    return false;
  }
  const token = String(b.botChallenge || "").trim();
  if (!token || !token.includes(".")) {
    recordSecurityEvent({ type: "BOT_CHALLENGE_MISSING", severity: "warning", category: "bot", req, details: "Missing anti-bot challenge token" });
    res.status(403).json({ error: "নিরাপত্তা যাচাই অসম্পূর্ণ। অনুগ্রহ করে আবার চেষ্টা করুন।", challengeRequired: true });
    return false;
  }
  const [payload, sig] = token.split(".");
  const expectedSig = crypto.createHmac("sha256", SECURITY_HMAC_KEY).update(payload || "").digest("base64url");
  if (!sig || sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    recordSecurityViolation(req, "BOT_CHALLENGE_INVALID", "Invalid anti-bot challenge signature");
    res.status(403).json({ error: "নিরাপত্তা টোকেন অবৈধ। পেজ রিলোড করে আবার চেষ্টা করুন।", challengeRequired: true });
    return false;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    res.status(403).json({ error: "Invalid security challenge.", challengeRequired: true });
    return false;
  }
  const now = Date.now();
  if (!parsed?.n || !parsed.exp || parsed.exp < now) {
    res.status(403).json({ error: "নিরাপত্তা যাচাইয়ের মেয়াদ শেষ হয়েছে। আবার চেষ্টা করুন।", challengeRequired: true });
    return false;
  }
  const uaHash = hashTokenSha256(String(req.headers["user-agent"] || "browser")).slice(0, 16);
  if (parsed.u && parsed.u !== uaHash) {
    recordSecurityViolation(req, "BOT_CHALLENGE_MISMATCH", "Bot challenge user-agent mismatch");
    res.status(403).json({ error: "Browser security mismatch. Refresh and try again.", challengeRequired: true });
    return false;
  }
  if (usedBotChallengeNonces.size > 4000) pruneRateLimitMap(usedBotChallengeNonces, BOT_CHALLENGE_TTL_MS);
  if (usedBotChallengeNonces.has(parsed.n)) {
    res.status(403).json({ error: "নিরাপত্তা টোকেন আগে ব্যবহৃত হয়েছে। আবার চেষ্টা করুন।", challengeRequired: true });
    return false;
  }
  usedBotChallengeNonces.set(parsed.n, { windowStart: now });
  return true;
}

app.get("/api/security/challenge", (req, res) => {
  res.setHeader("cache-control", "no-store");
  res.json({ ok: true, ...issueBotChallenge(req) });
});

// Minimal Pure-Node CBOR & WebAuthn Passkey Verification Helpers (No External Dependencies)
function decodeCborValue(buf, offset = 0) {
  if (offset >= buf.length) throw new Error("Unexpected end of CBOR data");
  const initial = buf[offset++];
  const major = initial >> 5;
  const addl = initial & 31;

  function readLen() {
    if (addl < 24) return addl;
    if (addl === 24) return buf[offset++];
    if (addl === 25) { const v = buf.readUInt16BE(offset); offset += 2; return v; }
    if (addl === 26) { const v = buf.readUInt32BE(offset); offset += 4; return v; }
    if (addl === 27) { const v = Number(buf.readBigUInt64BE(offset)); offset += 8; return v; }
    throw new Error("Unsupported CBOR length");
  }

  if (major === 0) return { value: readLen(), offset };
  if (major === 1) return { value: -1 - readLen(), offset };
  if (major === 2) {
    const len = readLen();
    const value = buf.subarray(offset, offset + len);
    return { value, offset: offset + len };
  }
  if (major === 3) {
    const len = readLen();
    const value = buf.subarray(offset, offset + len).toString("utf8");
    return { value, offset: offset + len };
  }
  if (major === 4) {
    const len = readLen();
    const arr = [];
    for (let i = 0; i < len; i += 1) {
      const r = decodeCborValue(buf, offset);
      arr.push(r.value);
      offset = r.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const len = readLen();
    const map = new Map();
    for (let i = 0; i < len; i += 1) {
      const kr = decodeCborValue(buf, offset);
      const vr = decodeCborValue(buf, kr.offset);
      map.set(kr.value, vr.value);
      offset = vr.offset;
    }
    return { value: map, offset };
  }
  if (major === 7) {
    if (addl === 20) return { value: false, offset };
    if (addl === 21) return { value: true, offset };
    if (addl === 22) return { value: null, offset };
    return { value: undefined, offset };
  }
  throw new Error("Unsupported CBOR major type");
}

function coseKeyToSpkiPem(coseMap) {
  if (!(coseMap instanceof Map)) throw new Error("Invalid COSE key");
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  if (kty === 2) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
      throw new Error("Unsupported EC curve (only P-256 supported)");
    }
    const keyObj = crypto.createPublicKey({
      key: { kty: "EC", crv: "P-256", x: x.toString("base64url"), y: y.toString("base64url") },
      format: "jwk"
    });
    return { alg: Number(alg) || -7, spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString() };
  }
  if (kty === 3) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new Error("Invalid RSA COSE key");
    }
    const keyObj = crypto.createPublicKey({
      key: { kty: "RSA", n: n.toString("base64url"), e: e.toString("base64url") },
      format: "jwk"
    });
    return { alg: Number(alg) || -257, spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString() };
  }
  throw new Error("Unsupported passkey algorithm");
}

function parseAttestedAuthData(authDataBuf) {
  if (!Buffer.isBuffer(authDataBuf) || authDataBuf.length < 55) {
    throw new Error("Invalid authenticatorData length");
  }
  const rpIdHash = authDataBuf.subarray(0, 32);
  const flags = authDataBuf[32];
  const signCount = authDataBuf.readUInt32BE(33);
  if (!(flags & 0x40)) throw new Error("Missing attested credential data");
  const credIdLen = authDataBuf.readUInt16BE(53);
  const credStart = 55;
  const credEnd = credStart + credIdLen;
  if (authDataBuf.length <= credEnd) throw new Error("Truncated credentialId");
  const credentialId = authDataBuf.subarray(credStart, credEnd);
  const coseDecoded = decodeCborValue(authDataBuf, credEnd);
  const { alg, spkiPem } = coseKeyToSpkiPem(coseDecoded.value);
  return { rpIdHash, flags, signCount, credentialId, alg, spkiPem };
}

// Persistent local store for Cloud Storage (/api/cloud/*)
const cloudFolders = new Map();
const cloudFiles = new Map();
const cloudShares = new Map();

function loadMetadata() {
  if (!fs.existsSync(META_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(META_PATH, "utf8"));
    for (const folder of raw.folders || []) {
      if (folder && folder.id) cloudFolders.set(folder.id, folder);
    }
    for (const file of raw.files || []) {
      if (file && file.id) cloudFiles.set(file.id, file);
    }
    for (const share of raw.shares || []) {
      if (share && share.token) cloudShares.set(share.token, share);
    }
  } catch (err) {
    console.warn("Could not load cloud metadata:", err.message);
  }
}

function saveMetadata() {
  const payload = {
    folders: [...cloudFolders.values()],
    files: [...cloudFiles.values()],
    shares: [...cloudShares.values()]
  };
  const tmp = META_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, META_PATH);
}

loadMetadata();

const DEFAULT_ADMIN_SETTINGS = {
  noticeEnabled: false,
  noticeText: "",
  noticeTone: "info",
  maintenanceEnabled: false,
  maintenanceMessage: "",
  enableCloudUploads: true,
  enableAiAgents: true,
  enableOnlineCatalog: true,
  requireAdminMfa: false,
  supportPhone: "",
  supportEmail: "mbaladin295@gmail.com",
  subscriptionEnabled: true,
  subscriptionTrialDays: 7,
  subscriptionMonthlyPrice: 200,
  subscriptionYearlyPrice: 2000,
  subscriptionWeeklyPrice: 200,
  subscriptionPeriodDays: 30,
  subscriptionBkashNumber: "01626375270",
  subscriptionBkashType: "Personal"
};

let adminStore = {
  passcodeHash: "",
  passcodeSalt: "",
  settings: { ...DEFAULT_ADMIN_SETTINGS },
  auditLogs: []
};

function loadAdminStore() {
  if (!fs.existsSync(ADMIN_STORE_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(ADMIN_STORE_PATH, "utf8"));
    adminStore = {
      passcodeHash: typeof raw.passcodeHash === "string" ? raw.passcodeHash : "",
      passcodeSalt: typeof raw.passcodeSalt === "string" ? raw.passcodeSalt : "",
      settings: {
        ...DEFAULT_ADMIN_SETTINGS,
        ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {})
      },
      auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs.slice(0, 100) : []
    };
  } catch (err) {
    console.warn("Could not load admin store:", err.message);
  }
}

function saveAdminStore() {
  const tmp = ADMIN_STORE_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(adminStore, null, 2));
  fs.renameSync(tmp, ADMIN_STORE_PATH);
}

function recordAdminAudit(action, actor, details = "") {
  adminStore.auditLogs.unshift({
    id: crypto.randomUUID(),
    action: String(action || "").slice(0, 80),
    actor: String(actor || "admin").slice(0, 120),
    details: String(details || "").slice(0, 240),
    createdAt: Date.now()
  });
  if (adminStore.auditLogs.length > 100) {
    adminStore.auditLogs = adminStore.auditLogs.slice(0, 100);
  }
  saveAdminStore();
}

loadAdminStore();

function atomicWriteJson(filePath, data) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.warn("atomicWriteJson failed:", err.message);
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function normalizeEmailAlias(raw) {
  const cleaned = String(raw || "").trim().toLowerCase();
  if (!cleaned || cleaned.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return "";
  const atIdx = cleaned.lastIndexOf("@");
  if (atIdx <= 0) return "";
  let local = cleaned.slice(0, atIdx);
  let domain = cleaned.slice(atIdx + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    const plusIdx = local.indexOf("+");
    if (plusIdx > 0) local = local.slice(0, plusIdx);
    local = local.replace(/\./g, "");
  }
  if (!local || !domain) return "";
  return `${local}@${domain}`;
}

function isValidEmailAlias(raw) {
  return Boolean(normalizeEmailAlias(raw));
}

function saveEmailAliases() {
  const serialized = [...emailAliases.values()].map((a) => ({
    ...a,
    mfaSecret: a.mfaSecret ? encryptSecretField(a.mfaSecret) : "",
    mfaPendingSecret: a.mfaPendingSecret ? encryptSecretField(a.mfaPendingSecret) : undefined
  }));
  atomicWriteJson(EMAIL_ALIASES_PATH, serialized);
}

function loadEmailAliases() {
  if (fs.existsSync(EMAIL_ALIASES_PATH)) {
    try {
      const list = JSON.parse(fs.readFileSync(EMAIL_ALIASES_PATH, "utf8"));
      for (const a of Array.isArray(list) ? list : []) {
        const canonical = normalizeEmailAlias(a?.canonicalEmail || a?.displayEmail || "");
        if (!canonical || !a?.primaryUserId) continue;
        const decryptedSecret = decryptSecretField(a.mfaSecret ? String(a.mfaSecret) : "");
        const decryptedPending = a.mfaPendingSecret ? decryptSecretField(String(a.mfaPendingSecret)) : "";
        emailAliases.set(canonical, {
          canonicalEmail: canonical,
          displayEmail: String(a.displayEmail || canonical).trim().toLowerCase(),
          primaryUserId: String(a.primaryUserId),
          workspaceUserId: a.workspaceUserId ? String(a.workspaceUserId) : "",
          firebaseUid: a.firebaseUid ? String(a.firebaseUid) : "",
          providers: Array.isArray(a.providers) ? [...new Set(a.providers.map(String))] : [],
          emailVerified: Boolean(a.emailVerified),
          mfaEnabled: Boolean(a.mfaEnabled && decryptedSecret),
          mfaSecret: decryptedSecret,
          ...(decryptedPending ? { mfaPendingSecret: decryptedPending } : {}),
          passkeys: Array.isArray(a.passkeys) ? a.passkeys.filter((p) => p && p.credentialIdB64Url && p.spkiPem).slice(0, 10) : [],
          shopType: ["studio", "grocery"].includes(a.shopType) ? a.shopType : "",
          migratedToFirestoreAt: a.migratedToFirestoreAt || "",
          createdAt: a.createdAt || new Date().toISOString(),
          updatedAt: a.updatedAt || new Date().toISOString()
        });
      }
    } catch (err) {
      console.warn("Could not load email aliases:", err.message);
    }
  }
}

function reconcileEmailAliasesFromUsers() {
  let dirty = false;
  for (const u of workspaceUsers.values()) {
    const emailSource = u.email || (String(u.identifier || "").includes("@") ? u.identifier : "");
    const canonical = normalizeEmailAlias(emailSource);
    if (!canonical) continue;
    if (u.canonicalEmail !== canonical) {
      u.canonicalEmail = canonical;
      dirty = true;
    }
    const existing = emailAliases.get(canonical);
    const wsUid = "ws_" + u.id;
    if (!existing) {
      emailAliases.set(canonical, {
        canonicalEmail: canonical,
        displayEmail: String(emailSource).trim().toLowerCase(),
        primaryUserId: wsUid,
        workspaceUserId: u.id,
        firebaseUid: "",
        providers: ["password"],
        emailVerified: Boolean(u.emailVerified),
        mfaEnabled: Boolean(u.mfaEnabled && u.mfaSecret),
        mfaSecret: u.mfaSecret || "",
        shopType: "",
        migratedToFirestoreAt: "",
        createdAt: u.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      dirty = true;
    } else if (!existing.workspaceUserId) {
      existing.workspaceUserId = u.id;
      if (!existing.providers.includes("password")) existing.providers.push("password");
      existing.updatedAt = new Date().toISOString();
      dirty = true;
    }
  }
  if (dirty) {
    saveWorkspaceUsers();
    saveEmailAliases();
  }
}

function findAliasByAnyUid(uid) {
  const cleanUid = String(uid || "");
  if (!cleanUid) return null;
  const bareId = cleanUid.startsWith("ws_") ? cleanUid.slice(3) : cleanUid;
  for (const alias of emailAliases.values()) {
    if (
      alias.primaryUserId === cleanUid ||
      alias.firebaseUid === cleanUid ||
      (alias.workspaceUserId && ("ws_" + alias.workspaceUserId === cleanUid || alias.workspaceUserId === bareId))
    ) {
      return alias;
    }
  }
  return null;
}

function findWorkspaceUserByIdentifier(rawIdentifier) {
  const trimmed = String(rawIdentifier || "").trim().toLowerCase();
  if (!trimmed) return null;
  if (workspaceUsers.has(trimmed)) return workspaceUsers.get(trimmed);
  const canonical = normalizeEmailAlias(trimmed);
  if (canonical) {
    const alias = emailAliases.get(canonical);
    if (alias?.workspaceUserId) {
      for (const u of workspaceUsers.values()) {
        if (u.id === alias.workspaceUserId) return u;
      }
    }
    for (const u of workspaceUsers.values()) {
      if (normalizeEmailAlias(u.email || u.identifier) === canonical) return u;
    }
  }
  return null;
}

function loadWorkspaceStores() {
  if (fs.existsSync(WORKSPACE_USERS_PATH)) {
    try {
      const users = JSON.parse(fs.readFileSync(WORKSPACE_USERS_PATH, "utf8"));
      for (const u of Array.isArray(users) ? users : []) {
        if (u && u.id && u.identifier && u.passwordHash && u.salt) {
          workspaceUsers.set(String(u.identifier).toLowerCase(), u);
        }
      }
    } catch (err) {
      console.warn("Could not load workspace users:", err.message);
    }
  }
  if (fs.existsSync(WORKSPACE_SESSIONS_PATH)) {
    try {
      const now = Date.now();
      const sessions = JSON.parse(fs.readFileSync(WORKSPACE_SESSIONS_PATH, "utf8"));
      for (const s of Array.isArray(sessions) ? sessions : []) {
        if (!s || !(s.expiresAt > now)) continue;
        const accessTokenHash = s.accessTokenHash || s.tokenHash || "";
        if (!accessTokenHash) continue;
        const sessionId = s.sessionId || accessTokenHash;
        workspaceSessions.set(sessionId, {
          ...s,
          sessionId,
          accessTokenHash,
          accessExpiresAt: Number(s.accessExpiresAt) || s.expiresAt,
          refreshTokenHash: s.refreshTokenHash || "",
          previousRefreshHashes: Array.isArray(s.previousRefreshHashes) ? s.previousRefreshHashes.slice(-25) : [],
          rotationCount: Number(s.rotationCount) || 0,
          lastRotatedAt: Number(s.lastRotatedAt) || Number(s.createdAt) || now
        });
      }
    } catch (err) {
      console.warn("Could not load workspace sessions:", err.message);
    }
  }
  for (const coll of WORKSPACE_COLLECTIONS) {
    workspaceDb[coll] = [];
  }
  if (fs.existsSync(WORKSPACE_DB_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(WORKSPACE_DB_PATH, "utf8"));
      for (const coll of WORKSPACE_COLLECTIONS) {
        workspaceDb[coll] = Array.isArray(raw?.[coll]) ? raw[coll] : [];
      }
    } catch (err) {
      console.warn("Could not load workspace db:", err.message);
    }
  }
  loadEmailAliases();
  reconcileEmailAliasesFromUsers();
}

function saveWorkspaceUsers() {
  atomicWriteJson(WORKSPACE_USERS_PATH, [...workspaceUsers.values()]);
}

function saveWorkspaceSessions() {
  const now = Date.now();
  const valid = [...workspaceSessions.values()].filter((s) => s.expiresAt > now);
  atomicWriteJson(WORKSPACE_SESSIONS_PATH, valid);
}

function saveWorkspaceDb() {
  const out = {};
  for (const coll of WORKSPACE_COLLECTIONS) {
    out[coll] = workspaceDb[coll] || [];
  }
  atomicWriteJson(WORKSPACE_DB_PATH, out);
}

loadWorkspaceStores();

const DAY_MS = 24 * 60 * 60 * 1000;
let subscriptionStore = {
  accounts: Object.create(null),
  payments: [],
  usedTrxIds: []
};

function loadSubscriptionStore() {
  if (!fs.existsSync(SUBSCRIPTION_STORE_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(SUBSCRIPTION_STORE_PATH, "utf8"));
    const loadedAccounts = toSafeNullDict(raw && raw.accounts);
    for (const [k, v] of Object.entries(loadedAccounts)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        delete loadedAccounts[k];
      }
    }
    subscriptionStore = {
      accounts: loadedAccounts,
      payments: Array.isArray(raw?.payments) ? raw.payments.filter((p) => p && typeof p === "object") : [],
      usedTrxIds: Array.isArray(raw?.usedTrxIds) ? raw.usedTrxIds.map((x) => String(x).toUpperCase()) : []
    };
  } catch (err) {
    console.warn("Could not load subscription store:", err.message);
  }
}

function saveSubscriptionStore() {
  atomicWriteJson(SUBSCRIPTION_STORE_PATH, subscriptionStore);
}

loadSubscriptionStore();

let subPlanCache = null;
let subPlanCacheAt = 0;
function getSubscriptionPlanConfig() {
  if (subPlanCache) return subPlanCache;
  return subCore.normalizePlan({
    enabled: true,
    trialDays: adminStore.settings.subscriptionTrialDays,
    monthlyPrice: adminStore.settings.subscriptionMonthlyPrice || adminStore.settings.subscriptionWeeklyPrice,
    yearlyPrice: adminStore.settings.subscriptionYearlyPrice,
    periodDays: adminStore.settings.subscriptionPeriodDays,
    bkashNumber: adminStore.settings.subscriptionBkashNumber,
    bkashType: adminStore.settings.subscriptionBkashType
  }, process.env);
}
function subFirestore() { return createSubscriptionFirestore(getFirebaseConfig()); }
function bearerToken(req) {
  const h = String(req?.headers?.authorization || "");
  const t = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  return t && !/^[a-f0-9]{64}$/i.test(t) ? t : "";
}
async function refreshSubscriptionPlan() {
  if (subPlanCache && Date.now() - subPlanCacheAt < 60000) return subPlanCache;
  try {
    const doc = await subFirestore().getDoc("subscriptionSettings", "plan", "");
    subPlanCache = subCore.normalizePlan(doc || {}, process.env);
  } catch { subPlanCache = getSubscriptionPlanConfig(); }
  subPlanCacheAt = Date.now();
  return subPlanCache;
}
async function getSubscriptionForRequest(req, user, adminSessionActive = false) {
  const plan = await refreshSubscriptionPlan();
  if (adminSessionActive || (user && isAdmin(user))) {
    return { state: "admin", active: true, locked: false, isAdmin: true, trialStartedAt: 0, trialEndsAt: 0, paidUntil: 0, activeUntil: 0, daysLeft: 9999, hoursLeft: 9999, renewalDue: false, pendingPayment: null, plan, payments: [] };
  }
  if (!user || !user.uid || user.uid === "local-workspace") {
    return { state: plan.enabled ? "guest" : "free", active: true, locked: false, isAdmin: false, trialStartedAt: 0, trialEndsAt: 0, paidUntil: 0, activeUntil: 0, daysLeft: plan.trialDays, hoursLeft: plan.trialDays * 24, renewalDue: false, pendingPayment: null, plan, payments: [] };
  }
  const token = bearerToken(req);
  if (token && !user.workspaceAuth) {
    try {
      const fsx = subFirestore();
      let acct = await fsx.getDoc("subscriptionAccounts", user.uid, token);
      if (!acct) {
        const now = Date.now();
        acct = { uid: user.uid, email: String(user.email || ""), name: String(user.name || ""), trialStartedAt: now, trialEndsAt: now + plan.trialDays * DAY_MS, paidUntil: 0, lastPaymentAt: 0, createdAt: now, updatedAt: now };
        try { acct = await fsx.createDoc("subscriptionAccounts", user.uid, acct, token); }
        catch (err) { if (err.status === 409) acct = await fsx.getDoc("subscriptionAccounts", user.uid, token); else throw err; }
      }
      const payments = (await fsx.queryByUid("subscriptionPayments", user.uid, token).catch(() => []))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      // keep a local mirror for admin overview fallback
      subscriptionStore.accounts[user.uid] = { ...acct };
      return subCore.computeStatus(acct, plan, Date.now(), payments);
    } catch (err) {
      console.warn("subscription firestore status fallback:", err.message);
    }
  }
  return getOrCreateUserSubscription(user, false);
}

function getOrCreateUserSubscription(user, adminSessionActive = false) {
  const plan = getSubscriptionPlanConfig();
  const now = Date.now();
  if (adminSessionActive || (user && isAdmin(user))) {
    return {
      state: "admin",
      active: true,
      locked: false,
      isAdmin: true,
      trialStartedAt: 0,
      trialEndsAt: 0,
      paidUntil: 0,
      activeUntil: 0,
      daysLeft: 9999,
      hoursLeft: 9999,
      plan,
      payments: []
    };
  }
  if (!user || !user.uid || user.uid === "local-workspace") {
    return {
      state: !plan.enabled ? "free" : "guest",
      active: true,
      locked: false,
      isAdmin: false,
      trialStartedAt: 0,
      trialEndsAt: 0,
      paidUntil: 0,
      activeUntil: 0,
      daysLeft: !plan.enabled ? 9999 : plan.trialDays,
      hoursLeft: !plan.enabled ? 9999 : plan.trialDays * 24,
      plan,
      payments: []
    };
  }

  let acct = subscriptionStore.accounts[user.uid];
  let dirty = false;
  if (!acct || typeof acct !== "object") {
    acct = {
      uid: user.uid,
      email: String(user.email || ""),
      name: String(user.name || ""),
      trialStartedAt: now,
      trialEndsAt: now + plan.trialDays * DAY_MS,
      paidUntil: 0,
      lastPaymentAt: 0,
      updatedAt: now
    };
    subscriptionStore.accounts[user.uid] = acct;
    dirty = true;
  } else {
    if (user.email && acct.email !== user.email) {
      acct.email = String(user.email);
      dirty = true;
    }
    if (user.name && acct.name !== user.name) {
      acct.name = String(user.name);
      dirty = true;
    }
  }
  if (dirty) saveSubscriptionStore();

  const payments = subscriptionStore.payments.filter((p) => p.uid === user.uid).slice(0, 15);
  return subCore.computeStatus(acct, plan, now, payments);
}

async function checkUserSubscriptionGate(req) {
  const adminActor = await resolveAdminActor(req);
  if (adminActor) return { ok: true, sub: getOrCreateUserSubscription(null, true) };
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") {
    return { ok: true, user, sub: getOrCreateUserSubscription(user, false) };
  }
  const sub = await getSubscriptionForRequest(req, user, false);
  return { ok: !sub.locked, user, sub };
}

function getFirebaseConfig() {
  const appletConfigPath = path.join(__dirname, "firebase-applet-config.json");
  if (fs.existsSync(appletConfigPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(appletConfigPath, "utf8"));
      if (parsed && parsed.apiKey) return parsed;
    } catch (err) {
      console.warn("Could not read firebase-applet-config.json:", err.message);
    }
  }
  return {
    apiKey: process.env.FIREBASE_API_KEY || "AIzaSyCVj0rHsze4z6hFK6w-xdocbRbytUbKQP8",
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || "gen-lang-client-0050429980.firebaseapp.com",
    projectId: process.env.FIREBASE_PROJECT_ID || "gen-lang-client-0050429980",
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || "ai-studio-business-d3116d84-5b83-4553-9b41-ce75173d8ffe",
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || "gen-lang-client-0050429980.firebasestorage.app",
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "430392829983",
    appId: process.env.FIREBASE_APP_ID || "1:430392829983:web:55c08652b088f4f0d18d2a",
    oAuthClientId:
      process.env.GOOGLE_OAUTH_CLIENT_ID ||
      "430392829983-iu1u6op4a2lauaakfuu2sce333v66rta.apps.googleusercontent.com",
    measurementId: process.env.FIREBASE_MEASUREMENT_ID || ""
  };
}

function cleanName(name) {
  return String(name || "file").replace(/[\\/\0-\x1f\x7f]/g, "_").slice(0, 180);
}

function getConfiguredAdminEmail() {
  return String(process.env.ADMIN_EMAIL || "hmd582600@gmail.com").trim().toLowerCase();
}

function isAdmin(user) {
  const adminEmail = getConfiguredAdminEmail();
  return Boolean(
    user &&
      user.verified &&
      (user.emailVerified === true || user.workspaceAuth === true) &&
      user.email &&
      adminEmail &&
      user.email === adminEmail
  );
}

function hashPasscode(passcode, saltHex) {
  return crypto.scryptSync(String(passcode), saltHex, 64, SCRYPT_PARAMS).toString("hex");
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function generateBase32Secret(byteLen = 20) {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function decodeBase32(secret) {
  const clean = String(secret || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpCodeAt(secret, counter) {
  const key = decodeBase32(secret);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, "0");
}

function verifyTotpCode(secret, candidateCode) {
  const clean = String(candidateCode || "").replace(/\s+/g, "");
  if (!secret || !/^\d{6}$/.test(clean)) return false;
  const step = Math.floor(Date.now() / 30000);
  for (let delta = -1; delta <= 1; delta += 1) {
    const expected = generateTotpCodeAt(secret, step + delta);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

function verifyPasscodeMatch(passcode) {
  const envPass = String(process.env.ADMIN_PASSCODE || "");
  if (envPass) {
    const a = crypto.createHash("sha256").update(String(passcode || "")).digest();
    const b = crypto.createHash("sha256").update(envPass).digest();
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!adminStore.passcodeHash || !adminStore.passcodeSalt) return false;
  const candidate = Buffer.from(hashPasscode(passcode, adminStore.passcodeSalt), "hex");
  const expected = Buffer.from(adminStore.passcodeHash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function isPasscodeConfigured() {
  return Boolean(String(process.env.ADMIN_PASSCODE || "") || (adminStore.passcodeHash && adminStore.passcodeSalt));
}

function pruneRateLimitMap(map, windowMs, maxEntries = 5000) {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || now - v.windowStart > windowMs) map.delete(k);
  }
  if (map.size > maxEntries) {
    const excess = map.size - maxEntries;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function checkRateLimitBucket(map, req, maxRequests, windowMs) {
  if (map.size > 2000) pruneRateLimitMap(map, windowMs);
  const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
  const now = Date.now();
  const entry = map.get(ip);
  if (!entry || now - entry.windowStart > windowMs) {
    map.set(ip, { windowStart: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxRequests;
}

const aiRateLimits = new Map();
const lookupRateLimits = new Map();
const subPayRateLimits = new Map();
const webhookRateLimits = new Map();
const refreshRateLimits = new Map();

function checkAdminRateLimit(req) {
  return checkRateLimitBucket(adminRateLimits, req, 15, 5 * 60 * 1000);
}

function clearAdminRateLimit(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
  adminRateLimits.delete(ip);
}

function getAdminSessionFromToken(token) {
  if (!token) return null;
  const session = adminSessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return session;
}

async function resolveAdminActor(req, { requireStepUp = true } = {}) {
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!bearer) return null;

  const fbUser = await userFromRequest({ headers: { authorization: "Bearer " + bearer } });
  if (!isAdmin(fbUser)) return null;

  const actor = fbUser.email || fbUser.uid;
  const canonical = normalizeEmailAlias(fbUser.email || "");
  const adminAlias = canonical ? emailAliases.get(canonical) : null;
  const adminHasTotp = Boolean(adminAlias?.mfaEnabled && adminAlias?.mfaSecret);
  const stepUpEnabled = Boolean(adminStore.settings.requireAdminMfa);
  const adminToken = String(req.headers["x-admin-token"] || "").trim();
  const sess = getAdminSessionFromToken(adminToken);
  const stepUpVerified = !stepUpEnabled || Boolean(sess && sess.actor === actor && (!adminHasTotp || sess.totpVerified));

  if (requireStepUp && !stepUpVerified) return null;
  return {
    ok: true,
    mode: stepUpEnabled ? "firebase+mfa" : "firebase",
    actor,
    token: sess ? adminToken : "",
    stepUpRequired: !stepUpVerified,
    hasTotpMfa: adminHasTotp
  };
}

function checkAuthRateLimit(req) {
  return checkRateLimitBucket(authRateLimits, req, 25, 5 * 60 * 1000);
}

function clearAuthRateLimit(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
  authRateLimits.delete(ip);
}

function parseCookies(req) {
  const out = Object.create(null);
  const raw = String(req.headers.cookie || "");
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  return Boolean(req.secure || proto.includes("https"));
}

function buildWorkspaceCookie(name, value, maxAgeSeconds, cookiePath, https) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${cookiePath}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    "HttpOnly"
  ];
  // Top-level app (Render): SameSite=Lax + Secure persists reliably in
  // Chrome/Safari/Firefox. SameSite=None;Partitioned (CHIPS) is dropped
  // or partitioned away by some browsers, silently losing the session.
  attrs.push("SameSite=Lax");
  if (https) attrs.push("Secure");
  return attrs.join("; ");
}

function setWorkspaceAuthCookies(req, res, accessToken, refreshToken, refreshExpiresAt) {
  const https = isHttpsRequest(req);
  const accessMaxAge = Math.floor(WORKSPACE_ACCESS_TTL_MS / 1000);
  const refreshMaxAge = Math.max(60, Math.floor((Number(refreshExpiresAt || 0) - Date.now()) / 1000));
  const cookies = [
    buildWorkspaceCookie("sera_ws_session", accessToken, accessMaxAge, "/", https)
  ];
  if (refreshToken) {
    cookies.push(buildWorkspaceCookie("sera_ws_refresh", refreshToken, refreshMaxAge, "/", https));
  }
  res.setHeader("Set-Cookie", cookies);
}

function clearWorkspaceSessionCookie(req, res) {
  const https = isHttpsRequest(req);
  res.setHeader("Set-Cookie", [
    buildWorkspaceCookie("sera_ws_session", "", 0, "/", https),
    buildWorkspaceCookie("sera_ws_refresh", "", 0, "/", https),
    buildWorkspaceCookie("sera_ws_refresh", "", 0, "/api/auth", https)
  ]);
}

function hashTokenSha256(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

function formatWorkspaceUserPayload(session) {
  const canonical = normalizeEmailAlias(session.canonicalEmail || session.email || session.identifier);
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(session.effectiveUid || ("ws_" + session.userId));
  const resolvedUid = alias?.primaryUserId || session.effectiveUid || ("ws_" + session.userId);
  return {
    uid: resolvedUid,
    workspaceUid: "ws_" + session.userId,
    email: alias?.displayEmail || session.email || "",
    canonicalEmail: alias?.canonicalEmail || canonical || "",
    emailVerified: Boolean(alias?.emailVerified),
    name: session.name || session.identifier || "Workspace User",
    identifier: session.identifier || "",
    verified: false,
    workspaceAuth: true,
    sessionId: session.sessionId,
    accessExpiresAt: session.accessExpiresAt
  };
}

function findSessionByAccessToken(token) {
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = hashTokenSha256(token);
  const now = Date.now();
  for (const [sid, session] of workspaceSessions.entries()) {
    if (!session) continue;
    if (session.expiresAt < now) {
      workspaceSessions.delete(sid);
      continue;
    }
    if (session.accessTokenHash === tokenHash) {
      if ((Number(session.accessExpiresAt) || 0) < now) {
        return null;
      }
      return session;
    }
  }
  return null;
}

function findSessionByRefreshToken(refreshToken) {
  if (!refreshToken || !/^[a-f0-9]{64}$/i.test(refreshToken)) return null;
  const refreshHash = hashTokenSha256(refreshToken);
  const now = Date.now();
  let dirty = false;
  for (const [sid, session] of workspaceSessions.entries()) {
    if (!session || session.expiresAt < now) {
      workspaceSessions.delete(sid);
      dirty = true;
      continue;
    }
    if (session.refreshTokenHash && session.refreshTokenHash === refreshHash) {
      if (dirty) saveWorkspaceSessions();
      return { session, reuseDetected: false };
    }
    if (Array.isArray(session.previousRefreshHashes) && session.previousRefreshHashes.includes(refreshHash)) {
      if (dirty) saveWorkspaceSessions();
      return { session, reuseDetected: true };
    }
  }
  if (dirty) saveWorkspaceSessions();
  return null;
}

function resolveWorkspaceSession(token) {
  const session = findSessionByAccessToken(token);
  if (!session) return null;
  return formatWorkspaceUserPayload(session);
}

function verifyCookieOrigin(req) {
  const origin = String(req.headers.origin || "").trim();
  const allowedHosts = new Set([
    String(req.headers.host || "").split(",")[0].trim().toLowerCase(),
    String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase()
  ].filter(Boolean));
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!allowedHosts.has(originHost)) return false;
    } catch {
      return false;
    }
  }
  const authHeader = String(req.headers.authorization || "");
  if (authHeader.startsWith("Bearer ") && authHeader.slice(7).trim()) return true;
  if (req.headers["x-requested-with"]) return true;
  return Boolean(origin);
}

async function userFromRequest(req) {
  const apiKey = getFirebaseConfig().apiKey;
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (bearer && /^[a-f0-9]{64}$/i.test(bearer)) {
    return resolveWorkspaceSession(bearer);
  }

  if (bearer && apiKey) {
    try {
      const response = await fetch(
        "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
          encodeURIComponent(apiKey),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ idToken: bearer }),
          signal: AbortSignal.timeout(5000)
        }
      );
      if (response.ok) {
        const data = await response.json();
        const user = data.users && data.users[0];
        if (user && user.localId) {
          return {
            uid: user.localId,
            email: String(user.email || "").toLowerCase(),
            emailVerified: user.emailVerified === true,
            name: user.displayName || "",
            verified: true,
            workspaceAuth: false
          };
        }
      }
    } catch {}
  }

  const cookieToken = parseCookies(req).sera_ws_session || "";
  const cookieUser = resolveWorkspaceSession(cookieToken);
  if (cookieUser) return cookieUser;

  if (!apiKey && !bearer) {
    return {
      uid: "local-workspace",
      email: "",
      name: "Local Workspace",
      verified: false,
      workspaceAuth: false
    };
  }

  return null;
}

function getTotalUsedBytes() {
  let total = 0;
  for (const file of cloudFiles.values()) {
    total += file.size || 0;
  }
  return total;
}

function blobPathForId(id) {
  if (!UUID_RE.test(id)) return null;
  const resolved = path.resolve(BLOBS_DIR, id);
  if (!resolved.startsWith(path.resolve(BLOBS_DIR) + path.sep)) return null;
  return resolved;
}

function deleteFileRecord(file) {
  const blobPath = blobPathForId(file.id);
  if (blobPath && fs.existsSync(blobPath)) {
    fs.unlinkSync(blobPath);
  }
  cloudFiles.delete(file.id);
  for (const [token, share] of cloudShares.entries()) {
    if (share.file_id === file.id) cloudShares.delete(token);
  }
}

function softDeleteFileRecord(file, deletedBy = "") {
  if (!file) return;
  const now = Date.now();
  file.deletedAt = now;
  file.purgeAfter = now + CLOUD_TRASH_RETENTION_MS;
  file.deletedBy = String(deletedBy || file.owner_uid || "").slice(0, 140);
  for (const [token, share] of cloudShares.entries()) {
    if (share.file_id === file.id) cloudShares.delete(token);
  }
}

function purgeExpiredCloudTrash() {
  const now = Date.now();
  let purged = 0;
  for (const file of [...cloudFiles.values()]) {
    if (file.deletedAt && Number(file.purgeAfter || 0) <= now) {
      deleteFileRecord(file);
      purged += 1;
    }
  }
  if (purged > 0) saveMetadata();
  return purged;
}

app.get("/api/firebase-config", (_req, res) => {
  res.setHeader("cache-control", "public, max-age=300, stale-while-revalidate=3600");
  res.json(getFirebaseConfig());
});

function normalizeBarcodeParam(raw) {
  const bnDigits = "০১২৩৪৫৬৭৮৯";
  return String(raw || "")
    .replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)))
    .replace(/[\s-]+/g, "")
    .trim();
}

async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "SeraBusinessHub/1.0" }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

app.get("/api/barcode/:code", async (req, res) => {
  if (!checkRateLimitBucket(lookupRateLimits, req, 45, 60 * 1000)) {
    return res.status(429).json({ error: "Too many barcode lookups. Please wait a moment." });
  }
  const code = normalizeBarcodeParam(req.params.code);
  if (!/^[A-Za-z0-9]{3,64}$/.test(code)) {
    return res.status(400).json({ error: "Invalid barcode format." });
  }

  const encoded = encodeURIComponent(code);
  const [off, obf, opf, upc] = await Promise.all([
    fetchJsonWithTimeout(`https://world.openfoodfacts.org/api/v2/product/${encoded}.json`),
    fetchJsonWithTimeout(`https://world.openbeautyfacts.org/api/v2/product/${encoded}.json`),
    fetchJsonWithTimeout(`https://world.openproductsfacts.org/api/v2/product/${encoded}.json`),
    fetchJsonWithTimeout(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encoded}`)
  ]);

  const upcItem = upc && upc.code === "OK" && Array.isArray(upc.items) ? upc.items[0] : null;
  const openFactEntry = [
    { data: off, source: "Open Food Facts" },
    { data: obf, source: "Open Beauty Facts" },
    { data: opf, source: "Open Products Facts" }
  ].find((entry) => entry.data && entry.data.status === 1 && entry.data.product);

  const ofProduct = openFactEntry ? openFactEntry.data.product : null;

  if (!upcItem && !ofProduct) {
    return res.json({ found: false, code });
  }

  const offers = Array.isArray(upcItem?.offers)
    ? upcItem.offers
        .filter((o) => o && (o.price || o.merchant))
        .slice(0, 5)
        .map((o) => ({
          merchant: o.merchant || "",
          price: Number.isFinite(Number(o.price)) ? Number(o.price) : null,
          currency: o.currency || "USD",
          link: typeof o.link === "string" && /^https?:\/\//i.test(o.link) ? o.link : ""
        }))
    : [];

  const title =
    upcItem?.title ||
    ofProduct?.product_name ||
    ofProduct?.product_name_en ||
    ofProduct?.generic_name ||
    "";
  const brand = upcItem?.brand || ofProduct?.brands || "";
  const category =
    upcItem?.category ||
    (Array.isArray(ofProduct?.categories_tags) && ofProduct.categories_tags.length
      ? ofProduct.categories_tags[0].replace(/^[a-z]{2}:/, "").replace(/-/g, " ")
      : ofProduct?.categories || "");
  const quantity = ofProduct?.quantity || upcItem?.size || "";
  const image =
    (Array.isArray(upcItem?.images) && upcItem.images[0]) ||
    ofProduct?.image_front_small_url ||
    ofProduct?.image_url ||
    "";

  res.json({
    found: Boolean(title || image || offers.length),
    code,
    title,
    brand,
    category,
    quantity,
    image,
    lowestPrice: Number.isFinite(Number(upcItem?.lowest_recorded_price))
      ? Number(upcItem.lowest_recorded_price)
      : null,
    highestPrice: Number.isFinite(Number(upcItem?.highest_recorded_price))
      ? Number(upcItem.highest_recorded_price)
      : null,
    currency: offers[0]?.currency || "USD",
    offers,
    source: upcItem ? "UPCitemdb" : openFactEntry.source
  });
});

function isPrivateOrReservedIp(ipRaw) {
  const ip = String(ipRaw || "").trim().toLowerCase();
  if (!ip) return true;
  const v4Mapped = ip.startsWith("::ffff:") ? ip.slice(7) : "";
  if (v4Mapped && net.isIPv4(v4Mapped)) return isPrivateOrReservedIp(v4Mapped);
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (/^fe[89ab]/i.test(ip)) return true;
    if (ip.startsWith("ff")) return true;
    return false;
  }
  return true;
}

async function validateExternalHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ""));
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return null;
  }
  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host) ? null : parsed;
  }
  try {
    const addrs = await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateOrReservedIp(a.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function detectSafeImageMime(buf) {
  if (!buf || buf.byteLength < 12) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "";
}

async function downloadImageAsDataUrl(imageUrl, timeoutMs = 4500, redirectsLeft = 2) {
  if (typeof imageUrl !== "string" || !/^https?:\/\//i.test(imageUrl)) return null;
  const safeUrl = await validateExternalHttpUrl(imageUrl);
  if (!safeUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl.href, {
      signal: controller.signal,
      redirect: "manual",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        accept: "image/avif,image/webp,image/png,image/jpeg,*/*"
      }
    });
    if (res.status >= 300 && res.status < 400 && redirectsLeft > 0) {
      const loc = res.headers.get("location");
      if (!loc) return null;
      const nextHref = new URL(loc, safeUrl.href).href;
      clearTimeout(timer);
      return downloadImageAsDataUrl(nextHref, timeoutMs, redirectsLeft - 1);
    }
    if (!res.ok) return null;
    const ctype = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(ctype)) return null;
    const arrBuf = await res.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength < 256 || arrBuf.byteLength > 850000) return null;
    const buf = Buffer.from(arrBuf);
    const detectedMime = detectSafeImageMime(buf);
    if (!detectedMime) return null;
    const b64 = buf.toString("base64");
    return `data:${detectedMime};base64,${b64}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchBingImageUrls(query, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&first=1`,
      {
        signal: controller.signal,
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36",
          "accept-language": "en-US,en;q=0.9,bn;q=0.8"
        }
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    for (const m of html.matchAll(/murl(?:&quot;|")?\s*:\s*(?:&quot;|")(https?:\/\/[^"&]+)/gi)) {
      const candidate = m[1].replace(/&amp;/g, "&");
      if (!out.includes(candidate)) out.push(candidate);
      if (out.length >= 4) break;
    }
    for (const m of html.matchAll(/https:\/\/tse\d+\.mm\.bing\.net\/th\/id\/OIP\.[a-zA-Z0-9_-]+(?:\?[^"&\s]*)?/gi)) {
      const thumb = m[0].replace(/&amp;/g, "&");
      if (!out.includes(thumb)) out.push(thumb);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

app.get("/api/product-photo", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!checkRateLimitBucket(lookupRateLimits, req, 45, 60 * 1000)) {
    return res.status(429).json({ found: false, error: "Too many photo lookups. Please wait a moment." });
  }
  const rawQuery = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  const code = normalizeBarcodeParam(req.query.barcode || "");
  if (!rawQuery && !/^[A-Za-z0-9]{3,64}$/.test(code)) {
    return res.status(400).json({ found: false, error: "Query or barcode required." });
  }

  const candidates = [];
  if (/^[A-Za-z0-9]{3,64}$/.test(code)) {
    const encoded = encodeURIComponent(code);
    const [off, obf, opf, upc] = await Promise.all([
      fetchJsonWithTimeout(`https://world.openfoodfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://world.openbeautyfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://world.openproductsfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encoded}`, 3500)
    ]);
    const upcImg = upc?.code === "OK" && Array.isArray(upc.items) ? upc.items[0]?.images?.[0] : "";
    const ofProd = [off, obf, opf].find((x) => x && x.status === 1 && x.product)?.product;
    const ofImg = ofProd?.image_front_small_url || ofProd?.image_url || "";
    if (upcImg) candidates.push({ url: upcImg, source: "UPCitemdb" });
    if (ofImg) candidates.push({ url: ofImg, source: "OpenFoodFacts" });
  }

  const searchTerms = rawQuery || code;
  if (searchTerms) {
    const bingUrls = await searchBingImageUrls(searchTerms, 4500);
    for (const u of bingUrls) {
      candidates.push({ url: u, source: "Bing Images" });
    }
    if (!bingUrls.length) {
      const ov = await fetchJsonWithTimeout(
        `https://api.openverse.org/v1/images/?q=${encodeURIComponent(searchTerms)}&page_size=4`,
        4000
      );
      for (const item of ov?.results || []) {
        const u = item?.thumbnail || item?.url;
        if (u) candidates.push({ url: u, source: "Openverse" });
      }
    }
  }

  for (const c of candidates.slice(0, 6)) {
    const dataUrl = await downloadImageAsDataUrl(c.url, 4000);
    if (dataUrl) {
      return res.json({ found: true, url: c.url, dataUrl, source: c.source });
    }
  }
  if (candidates.length) {
    return res.json({ found: true, url: candidates[0].url, dataUrl: "", source: candidates[0].source });
  }
  return res.json({ found: false, url: "", dataUrl: "" });
});

function getConfiguredGeminiApiKey() {
  return String(
    process.env.GEMINI_API_KEY ||
      process.env.API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
  ).trim();
}

function getConfiguredOpenRouterApiKey() {
  return String(process.env.OPENROUTER_API_KEY || "").trim();
}

const OPENROUTER_FALLBACK_FREE_MODELS = [
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "google/gemma-4-26b-a4b-it:free"
];

function normalizeOpenRouterModelId(rawValue) {
  const raw = String(rawValue || "").trim();
  if (
    !raw ||
    /^(?:free(?:\s*all|-all|\s*models?)?|all|auto|default|openrouter\/free(?::free)?)$/i.test(raw) ||
    /\s/.test(raw) ||
    !raw.includes("/")
  ) {
    return "openrouter/free";
  }
  return raw;
}

function getConfiguredOpenRouterModel() {
  return normalizeOpenRouterModelId(process.env.OPENROUTER_MODEL);
}

let geminiClient = null;
let geminiClientKey = "";
function getGeminiClient() {
  const apiKey = getConfiguredGeminiApiKey();
  if (!apiKey) return null;
  if (!geminiClient || geminiClientKey !== apiKey) {
    geminiClientKey = apiKey;
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return geminiClient;
}

let geminiTtsClient = null;
let geminiTtsClientKey = "";
function getGeminiTtsClient() {
  const apiKey = getConfiguredGeminiApiKey();
  if (!apiKey) return null;
  if (!geminiTtsClient || geminiTtsClientKey !== apiKey) {
    geminiTtsClientKey = apiKey;
    geminiTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return geminiTtsClient;
}

const WORKSPACE_PAGES = [
  "dashboard", "products", "electronics", "computer", "school", "print",
  "bkash", "nagad", "due", "online-products", "barcode", "product-photos",
  "cloud", "ai-agent", "admin", "settings"
];

const WORKSPACE_TOOLS = [
  {
    name: "navigatePage",
    description: "Open or switch to any section/page in the Sera Business Hub workspace sidebar.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        page: {
          type: Type.STRING,
          description: "Target page ID: dashboard, products, electronics, computer, school, print, bkash, nagad, due, online-products, barcode, product-photos, cloud, ai-agent, admin, or settings."
        }
      },
      required: ["page"]
    }
  },
  {
    name: "searchDashboard",
    description: "Filter products in the dashboard inventory table by keyword (or clear search with empty string).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Search keyword for product name or category." }
      },
      required: ["query"]
    }
  },
  {
    name: "exportMonthlyPdf",
    description: "Generate and download the monthly sales and profit report PDF.",
    parameters: { type: Type.OBJECT, properties: {} }
  },
  {
    name: "addProduct",
    description: "Add a new product to the inventory (Products or Electronics Products). If buyPrice or category is omitted in a voice command, estimate or use reasonable defaults (e.g. buyPrice 0, category General or ইলেকট্রনিক্স).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Product name." },
        category: { type: Type.STRING, description: "Product category (e.g. Electronics, ইলেকট্রনিক্স, General)." },
        stock: { type: Type.NUMBER, description: "Initial stock quantity (default 1)." },
        buyPrice: { type: Type.NUMBER, description: "Buying cost per unit in BDT (default 0 if omitted)." },
        sellPrice: { type: Type.NUMBER, description: "Selling price per unit in BDT." },
        barcode: { type: Type.STRING, description: "Optional barcode number." },
        isElectronics: { type: Type.BOOLEAN, description: "True if this belongs in Electronics Products." },
        fetchPhotoOnline: {
          type: Type.BOOLEAN,
          description: "Set true when the user asks to download/fetch a product photo from online."
        },
        photoQuery: {
          type: Type.STRING,
          description: "Optional search keyword for downloading the product photo online (defaults to product name)."
        }
      },
      required: ["name", "sellPrice"]
    }
  },
  {
    name: "queryInventory",
    description: "Check product stock levels, current prices, or list low-stock products (স্টক সতর্কতা / পণ্যের দাম দেখাও).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Optional product name or category to inspect." },
        lowStockOnly: { type: Type.BOOLEAN, description: "True to list low-stock alert products." },
        threshold: { type: Type.NUMBER, description: "Low stock threshold (default 5)." }
      }
    }
  },
  {
    name: "sellProduct",
    description: "Record a product sale, decrement stock, and record the chosen payment method (cash, bkash, nagad, or due).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        productName: { type: Type.STRING, description: "Product name or barcode to sell." },
        quantity: { type: Type.NUMBER, description: "Units sold (default 1)." },
        paymentMethod: { type: Type.STRING, description: "cash, bkash, nagad, or due (default cash)." },
        customerPhone: { type: Type.STRING, description: "Optional customer phone/wallet number." },
        trxId: { type: Type.STRING, description: "Optional bKash/Nagad Transaction ID." },
        customerName: { type: Type.STRING, description: "Customer name (recommended if paymentMethod is due)." }
      },
      required: ["productName"]
    }
  },
  {
    name: "restockProduct",
    description: "Add stock quantity to an existing product in the inventory.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        productName: { type: Type.STRING, description: "Product name or barcode to restock." },
        quantity: { type: Type.NUMBER, description: "Number of units to add." }
      },
      required: ["productName", "quantity"]
    }
  },
  {
    name: "addComputerService",
    description: "Log a Computer Service, Photocopy, or Print entry. If the user mentions multiple services (e.g. 50 prints and 20 photocopies), call this tool once per service. If price is omitted, omit or pass 0 so workspace auto-calculates standard rate per page.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        serviceName: { type: Type.STRING, description: "Service name (e.g. Document Printing, Document Photocopy, ID Card Photocopy, Typing and Printing, Online Application, Computer Repair, Windows Installation, Software Installation, Passport Size Photo, Other)." },
        colorType: { type: Type.STRING, description: "color, bw, or non (for print services)." },
        pages: { type: Type.NUMBER, description: "Number of pages/copies/quantity (default 1)." },
        details: { type: Type.STRING, description: "Customer or service details." },
        price: { type: Type.NUMBER, description: "Total service price in BDT (optional; auto-calculated if omitted for prints/photocopy)." },
        paymentMethod: { type: Type.STRING, description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["serviceName"]
    }
  },
  {
    name: "addSchoolStudent",
    description: "Save a student record in the School & College module.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        schoolName: { type: Type.STRING, description: "School or college name." },
        studentName: { type: Type.STRING, description: "Student name." },
        phone: { type: Type.STRING, description: "Mobile phone number." },
        className: { type: Type.STRING, description: "Class or grade." },
        fee: { type: Type.NUMBER, description: "Fee amount in BDT." }
      },
      required: ["schoolName", "studentName"]
    }
  },
  {
    name: "addSchoolQuestion",
    description: "Add a custom field question to the School & College student form.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: { type: Type.STRING, description: "Custom question/field label." }
      },
      required: ["question"]
    }
  },
  {
    name: "addPrintOrder",
    description: "Create a new Card / Photo Print order.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Customer name." },
        phone: { type: Type.STRING, description: "Customer phone number." },
        orderType: { type: Type.STRING, description: "Order type (e.g. Visiting Card, Passport Photo, Print)." },
        quantity: { type: Type.NUMBER, description: "Order quantity." },
        price: { type: Type.NUMBER, description: "Total order price in BDT." },
        paymentMethod: { type: Type.STRING, description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["customerName", "price"]
    }
  },
  {
    name: "addBkashTransaction",
    description: "Save a bKash Agent transaction record (Cash-In, Cash-Out, Payment, Send Money, Bill Pay, or Float). Phone is optional for quick voice entries.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Customer name." },
        phone: { type: Type.STRING, description: "Optional bKash mobile number." },
        type: { type: Type.STRING, description: "cash-in, cash-out, payment, send-money, bill-pay, or float." },
        amount: { type: Type.NUMBER, description: "Amount in BDT." },
        note: { type: Type.STRING, description: "Optional note." }
      },
      required: ["amount"]
    }
  },
  {
    name: "addNagadTransaction",
    description: "Save a Nagad Agent transaction record (Cash-In, Cash-Out, Payment, Send Money, Bill Pay, or Float). Phone is optional for quick voice entries.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Customer name." },
        phone: { type: Type.STRING, description: "Optional Nagad mobile number." },
        type: { type: Type.STRING, description: "cash-in, cash-out, payment, send-money, bill-pay, or float." },
        amount: { type: Type.NUMBER, description: "Amount in BDT." },
        note: { type: Type.STRING, description: "Optional note." }
      },
      required: ["amount"]
    }
  },
  {
    name: "queryWalletStatus",
    description: "Check bKash and/or Nagad Agent e-money/cash balance, daily transactions, and daily/total agent commission.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        provider: { type: Type.STRING, description: "bkash, nagad, or both (default both)." }
      }
    }
  },
  {
    name: "addDueRecord",
    description: "Add a new entry in the Due Ledger (বাকি খাতা).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Customer name." },
        phone: { type: Type.STRING, description: "Customer phone number." },
        amount: { type: Type.NUMBER, description: "Due amount in BDT." },
        status: { type: Type.STRING, description: "due or paid (default due)." },
        note: { type: Type.STRING, description: "Optional note." }
      },
      required: ["customerName", "amount"]
    }
  },
  {
    name: "markDuePaid",
    description: "Record a due payment or mark a customer's due entry in the Due Ledger (বাকি খাতা) as paid via cash, bkash, or nagad.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Customer name." },
        amount: { type: Type.NUMBER, description: "Optional partial or full payment amount in BDT." },
        paymentMethod: { type: Type.STRING, description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["customerName"]
    }
  },
  {
    name: "checkCustomerDue",
    description: "Check a specific customer's remaining unpaid due balance or list unpaid dues in the Due Ledger (করিমের কত টাকা বাকি আছে দেখাও).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: "Optional customer name to look up." }
      }
    }
  },
  {
    name: "viewOnlineProducts",
    description: "Open Online Products and filter published products by Bangladesh district.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        district: { type: Type.STRING, description: "Bangladesh district name in English or Bengali (e.g. Dhaka, Chattogram, Rajshahi)." }
      },
      required: ["district"]
    }
  },
  {
    name: "lookupBarcode",
    description: "Open Barcode Price page and search local inventory and online product prices for a barcode.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        code: { type: Type.STRING, description: "Barcode digits/code." }
      },
      required: ["code"]
    }
  },
  {
    name: "controlBarcodeScanner",
    description: "Start or stop the live camera barcode scanner.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "start or stop." }
      },
      required: ["action"]
    }
  },
  {
    name: "findProductPhotos",
    description: "Open Product Photos page and search product photos by barcode or query.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Barcode or product search text." }
      },
      required: ["query"]
    }
  },
  {
    name: "controlCloudStorage",
    description: "Control Cloud Storage: open My Drive, create a folder, search files, or refresh.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "open_home, create_folder, search, or refresh." },
        folderName: { type: Type.STRING, description: "Folder name when action is create_folder." },
        query: { type: Type.STRING, description: "Search keyword when action is search." }
      },
      required: ["action"]
    }
  },
  {
    name: "updateAppearance",
    description: "Change the app visual theme (light, dark, night) and/or UI language (bn, en) in Settings.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        theme: { type: Type.STRING, description: "glass, light, dark, or night." },
        language: { type: Type.STRING, description: "bn for Bengali or en for English." }
      }
    }
  },
  {
    name: "updateBusinessSettings",
    description: "Update Business Settings (business name, phone, address, shop bKash/Nagad payment numbers, or online product publishing toggle/district).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        businessName: { type: Type.STRING, description: "Business name." },
        businessPhone: { type: Type.STRING, description: "Business phone number." },
        businessAddress: { type: Type.STRING, description: "Business address." },
        businessBkash: { type: Type.STRING, description: "Shop bKash payment number." },
        businessBkashType: { type: Type.STRING, description: "Personal, Merchant, or Agent." },
        businessNagad: { type: Type.STRING, description: "Shop Nagad payment number." },
        businessNagadType: { type: Type.STRING, description: "Personal, Merchant, or Agent." },
        onlineEnabled: { type: Type.BOOLEAN, description: "Whether to publish products online." },
        onlineDistrict: { type: Type.STRING, description: "Bangladesh district name or slug." }
      }
    }
  },
  {
    name: "saveJarvisMemory",
    description: "Save an important business rule, supplier note, preference, or reminder into Jarvis long-term memory.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING, description: "notes, projects, preferences, or reminders." },
        note: { type: Type.STRING, description: "Memory note to save." }
      },
      required: ["note"]
    }
  },
  {
    name: "controlAssistant",
    description: "Control Jarvis HUD and voice settings (enable/disable voice replies, clear chat, open full page or floating HUD).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING, description: "jarvis." },
        action: { type: Type.STRING, description: "voice_on, voice_off, clear_chat, open, open_hud, or close_hud." }
      },
      required: ["action"]
    }
  },
  {
    name: "getBusinessSummary",
    description: "Generate a daily or monthly profit-loss, sales, computer service, wallet commission, and due summary.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        period: { type: Type.STRING, description: "today, month, or all (default today)." }
      }
    }
  },
  {
    name: "openModal",
    description: "Open a specific popup modal dialog such as add_product, subscription, or auth_login.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        modal: { type: Type.STRING, description: "add_product, subscription, auth_login, or jarvis_hud." }
      },
      required: ["modal"]
    }
  },
  {
    name: "closeActivePopups",
    description: "Close any currently open modals, popups, dialogs, or optionally the JARVIS HUD overlay.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeHud: { type: Type.BOOLEAN, description: "Whether to also minimize the floating JARVIS HUD (default false)." }
      }
    }
  },
  {
    name: "manageSecurityTimer",
    description: "Schedule or cancel an auto-logout or screen lock countdown timer, or lock/logout immediately.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "schedule_lock, schedule_logout, lock_now, logout_now, or cancel." },
        delaySeconds: { type: Type.NUMBER, description: "Countdown duration in seconds (e.g. 60 for 1 minute)." }
      },
      required: ["action"]
    }
  },
  {
    name: "controlVision",
    description: "Control PC & Mobile live camera access, front/rear camera switching, PC live screen share, or mobile/app screen snapshot capture & analysis.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "start_camera, stop_camera, flip_camera, start_screen, stop_screen, capture_screen, or analyze_view."
        },
        facing: {
          type: Type.STRING,
          description: "Optional camera facing mode for start_camera: 'environment' (rear) or 'user' (front)."
        },
        prompt: {
          type: Type.STRING,
          description: "Optional question/instruction to analyze when using capture_screen or analyze_view."
        }
      },
      required: ["action"]
    }
  },
  {
    name: "controlBackgroundMode",
    description: "Enable, disable, or toggle JARVIS Always-On wake-word & background mode, or open/close the always-on-top Floating PiP HUD window outside the app.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "enable_always_on, disable_always_on, toggle_always_on, open_floating_window, or close_floating_window."
        }
      },
      required: ["action"]
    }
  },
  {
    name: "executeUniversalTask",
    description: "Perform tasks outside the business app: create safe clickable launch links (Google Search, YouTube, Google Maps, WhatsApp, Gmail, Google Translate, Phone Call, Calculator, or HTTPS URL), set background countdown/alarm reminders with spoken alert + OS notification, copy drafts to clipboard, share via OS share sheet, or download notes/code.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskType: {
          type: Type.STRING,
          description: "external_link, set_reminder, cancel_reminder, copy_text, share_text, or download_note."
        },
        target: {
          type: Type.STRING,
          description: "For external_link: google_search, youtube, google_maps, whatsapp, gmail, translate, call, or url."
        },
        query: { type: Type.STRING, description: "Search query, destination, email subject/body, or translation text." },
        phone: { type: Type.STRING, description: "Phone number for WhatsApp or call target." },
        url: { type: Type.STRING, description: "Full https:// URL when target is url." },
        text: { type: Type.STRING, description: "Content to copy, share, download, or pre-fill in WhatsApp/Gmail." },
        title: { type: Type.STRING, description: "Reminder title or file/share title." },
        delaySeconds: { type: Type.NUMBER, description: "Delay in seconds for set_reminder (e.g. 300 for 5 minutes)." }
      },
      required: ["taskType"]
    }
  },
  {
    name: "manageRoutine",
    description: "Mark-LVIII Unified Routine Engine: schedule, list, pause/resume, run now, or delete recurring daily, weekly, or interval business briefings, audits, News/weather checks, and reminders.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "add, list, toggle, run_now, or delete."
        },
        title: { type: Type.STRING, description: "Short routine title (e.g. Morning Business Briefing)." },
        prompt: { type: Type.STRING, description: "Instruction JARVIS executes when this routine triggers." },
        scheduleType: { type: Type.STRING, description: "daily, weekly, or interval." },
        time: { type: Type.STRING, description: "24-hour HH:MM time (e.g. 09:00 or 21:30) for daily/weekly schedules." },
        weekday: { type: Type.STRING, description: "Optional weekday for weekly schedule (sun, mon, tue, wed, thu, fri, sat)." },
        intervalMinutes: { type: Type.NUMBER, description: "Repeat interval in minutes when scheduleType is interval." },
        enabled: { type: Type.BOOLEAN, description: "Optional enabled state for toggle." }
      },
      required: ["action"]
    }
  },
  {
    name: "queueBackgroundTask",
    description: "Mark-LVIII Background Task Engine: queue an asynchronous research, audit, comparison, or long-form drafting task to run in the background without blocking chat, or list/clear queued tasks.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "queue, list, or clear_completed." },
        title: { type: Type.STRING, description: "Task title." },
        prompt: { type: Type.STRING, description: "Full research or analysis prompt to run asynchronously." },
        useSearch: { type: Type.BOOLEAN, description: "Whether the background task should use live web search." }
      },
      required: ["action"]
    }
  },
  {
    name: "showHudContent",
    description: "Mark-LVIII HUD Content Stage: display a rich structured report, draft message, calculation breakdown, or external launch card cleanly inside the JARVIS stage viewer.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: "Stage card headline." },
        content: { type: Type.STRING, description: "Detailed formatted text/report to display in the stage." },
        kind: { type: Type.STRING, description: "report, draft, code, or summary." },
        url: { type: Type.STRING, description: "Optional https:// reference link to attach." }
      },
      required: ["title", "content"]
    }
  },
  {
    name: "controlRemoteDevices",
    description: "JARVIS Home Control Remote Hub: generate QR pairing code for Windows 11 PC & Android, list paired remote devices, or dispatch a real-time WebSocket command (speak text, push clipboard, open URL, lock screen, or run workspace prompt) to connected devices.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "open_pairing, regenerate_qr, list_devices, send_prompt, speak_remote, push_clipboard, open_url, or lock_remote."
        },
        targetDevice: { type: Type.STRING, description: "all, windows, android, or hud (default all)." },
        text: { type: Type.STRING, description: "Command prompt, speech text, or clipboard text to transmit." },
        url: { type: Type.STRING, description: "Optional https:// URL to open on the paired device." }
      },
      required: ["action"]
    }
  }
];

function extractGroundingSources(response) {
  const rawChunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seenUrls = new Set();
  const sources = [];
  for (const chunk of rawChunks) {
    const uri = chunk?.web?.uri;
    if (typeof uri === "string" && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
      seenUrls.add(uri);
      sources.push({
        title: String(chunk?.web?.title || uri).slice(0, 120),
        url: uri
      });
    }
  }
  return sources;
}

async function generateWithRetry(ai, params, maxAttempts = 2) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const status = Number(err?.status) || 0;
      const retriable = status === 429 || status >= 500 || /timeout|network|ECONNRESET|ETIMEDOUT/i.test(String(err?.message || ""));
      if (!retriable || attempt >= maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  throw lastErr;
}

async function runAgentWithTools(ai, { contents, systemInstruction, useSearch = false }) {
  const executePass = async (enableSearch) => {
    const tools = enableSearch
      ? [{ googleSearch: {} }, { functionDeclarations: WORKSPACE_TOOLS }]
      : [{ functionDeclarations: WORKSPACE_TOOLS }];
    const config = {
      systemInstruction,
      tools,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
    };
    if (enableSearch) {
      config.toolConfig = { includeServerSideToolInvocations: true };
    }

    const response1 = await generateWithRetry(ai, {
      model: "gemini-4-hydrogen",
      contents,
      config
    });

    const calls = Array.isArray(response1.functionCalls) ? response1.functionCalls : [];
    const actions = calls.map((call) => ({
      name: String(call.name || ""),
      args: call.args && typeof call.args === "object" ? call.args : {}
    }));
    const sources = extractGroundingSources(response1);

    return {
      reply: (response1.text || "").trim(),
      actions,
      sources
    };
  };

  try {
    const firstResult = await executePass(useSearch);
    if (firstResult.reply || firstResult.actions.length) return firstResult;
    if (useSearch) {
      const fallbackResult = await executePass(false);
      if (fallbackResult.reply || fallbackResult.actions.length) return fallbackResult;
    }
    return firstResult;
  } catch (err) {
    const status = Number(err?.status) || 0;
    if (useSearch && (status === 400 || /tool|search|argument/i.test(String(err?.message || "")))) {
      return await executePass(false);
    }
    throw err;
  }
}

function buildNormalizedHistory(history) {
  const contents = [];
  for (const item of Array.isArray(history) ? history.slice(-14) : []) {
    if (!item || item.isError || typeof item.text !== "string") continue;
    const text = item.text.trim().slice(0, 4000);
    if (!text) continue;
    const role = item.role === "model" ? "model" : "user";
    if (!contents.length && role !== "user") continue;
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += "\n" + text;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  if (contents.length && contents[contents.length - 1].role === "user") {
    contents.pop();
  }
  return contents;
}

function toJsonSchemaParam(schema) {
  if (!schema || typeof schema !== "object") return { type: "object", properties: {} };
  const typeMap = {
    OBJECT: "object",
    STRING: "string",
    NUMBER: "number",
    INTEGER: "integer",
    BOOLEAN: "boolean",
    ARRAY: "array"
  };
  const out = {};
  if (schema.type) out.type = typeMap[String(schema.type).toUpperCase()] || String(schema.type).toLowerCase();
  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.properties && typeof schema.properties === "object") {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = toJsonSchemaParam(v);
    }
  }
  if (schema.items) out.items = toJsonSchemaParam(schema.items);
  return out;
}

function buildOpenRouterTools() {
  return WORKSPACE_TOOLS.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: toJsonSchemaParam(tool.parameters)
    }
  }));
}

async function runOpenRouterWithTools({ contents, systemInstruction, apiKey, model, appOrigin }) {
  const messages = [{ role: "system", content: systemInstruction }];
  for (const item of Array.isArray(contents) ? contents : []) {
    const role = item.role === "model" ? "assistant" : "user";
    const parts = Array.isArray(item.parts) ? item.parts : [];
    const contentParts = [];
    for (const p of parts) {
      if (p?.text) contentParts.push({ type: "text", text: p.text });
      else if (p?.inlineData?.data && /^image\//i.test(String(p.inlineData.mimeType || ""))) {
        contentParts.push({
          type: "image_url",
          image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` }
        });
      }
    }
    if (!contentParts.length) continue;
    if (contentParts.length === 1 && contentParts[0].type === "text") {
      messages.push({ role, content: contentParts[0].text });
    } else {
      messages.push({ role, content: contentParts });
    }
  }

  const callOpenRouter = async (targetModel, msgList, includeTools = true) => {
    const payload = {
      model: targetModel,
      messages: msgList,
      ...(includeTools ? { tools: buildOpenRouterTools(), tool_choice: "auto" } : {})
    };
    const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
        "http-referer": appOrigin || "http://localhost:3000",
        "x-title": "JARVIS Home Control - Sera Business Hub"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000)
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(json?.error?.message || `OpenRouter HTTP ${resp.status}`);
      err.status = resp.status;
      throw err;
    }
    return json;
  };

  const candidates = Array.from(
    new Set([normalizeOpenRouterModelId(model), ...OPENROUTER_FALLBACK_FREE_MODELS])
  );

  let data1 = null;
  let activeModel = candidates[0];
  let lastErr = null;
  for (const candidateModel of candidates) {
    activeModel = candidateModel;
    try {
      try {
        data1 = await callOpenRouter(candidateModel, messages, true);
      } catch (toolErr) {
        const msg = String(toolErr?.message || "");
        if (Number(toolErr?.status) === 400 && /tool|function/i.test(msg) && !/not a valid model/i.test(msg)) {
          data1 = await callOpenRouter(candidateModel, messages, false);
        } else {
          throw toolErr;
        }
      }
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      const status = Number(err?.status) || 0;
      const msg = String(err?.message || "");
      const isAuthErr = status === 401 || status === 403 || /invalid_api_key|incorrect api key|unauthorized/i.test(msg);
      const isModelOrTransientErr =
        status === 400 ||
        status === 404 ||
        status === 429 ||
        status >= 500 ||
        err?.name === "TimeoutError" ||
        err?.name === "AbortError" ||
        /not a valid model|invalid model|no endpoints|rate_limit|provider returned error|timeout/i.test(msg);
      if (isAuthErr || !isModelOrTransientErr) {
        throw err;
      }
    }
  }
  if (!data1 && lastErr) throw lastErr;

  const choice = data1?.choices?.[0]?.message || {};
  const toolCalls = Array.isArray(choice.tool_calls) ? choice.tool_calls : [];
  const actions = [];
  for (const tc of toolCalls) {
    const fnName = String(tc?.function?.name || "").trim();
    if (!fnName) continue;
    let parsedArgs = {};
    try {
      parsedArgs = typeof tc.function.arguments === "string" ? JSON.parse(tc.function.arguments || "{}") : (tc.function.arguments || {});
    } catch {
      parsedArgs = {};
    }
    actions.push({ name: fnName, args: parsedArgs && typeof parsedArgs === "object" ? parsedArgs : {} });
  }

  const reply = String(choice.content || "").trim();
  return { reply, actions, sources: [], model: activeModel };
}

function getConfiguredAiProviders() {
  return [
    {
      id: "gemini",
      label: "Google AI Studio (Gemini)",
      secretName: "GEMINI_API_KEY",
      model: "gemini-4-hydrogen",
      configured: Boolean(getConfiguredGeminiApiKey())
    },
    {
      id: "openrouter",
      label: "OpenRouter AI",
      secretName: "OPENROUTER_API_KEY",
      model: getConfiguredOpenRouterModel(),
      configured: Boolean(getConfiguredOpenRouterApiKey())
    }
  ];
}

function formatProviderError(err, lang, providerLabel = "AI", secretName = "GEMINI_API_KEY") {
  const msg = String(err?.message || `Failed to get a response from ${providerLabel}.`);
  const status = Number(err?.status) || 0;
  if (status === 401 || status === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid_api_key|incorrect api key|unauthorized/i.test(msg)) {
    return {
      status: status || 403,
      error:
        lang === "en"
          ? `${providerLabel} API key is missing or invalid. Check ${secretName} in Settings > Secrets.`
          : `${providerLabel} API key সঠিক নয় বা সেট করা নেই। Settings > Secrets থেকে ${secretName} যাচাই করুন।`
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate_limit|insufficient_quota/i.test(msg)) {
    return {
      status: 429,
      error:
        lang === "en"
          ? `${providerLabel} rate limit or quota reached. Please wait a moment and try again.`
          : `${providerLabel} কোটা বা রিকোয়েস্ট সীমা পূর্ণ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।`
    };
  }
  if (/not a valid model|invalid model/i.test(msg)) {
    return {
      status: status || 400,
      error:
        lang === "en"
          ? `${providerLabel} model ID is invalid. Set OPENROUTER_MODEL to "openrouter/free" (or leave it empty) in Settings > Secrets.`
          : `${providerLabel} মডেল আইডি সঠিক নয়। Settings > Secrets-এ OPENROUTER_MODEL হিসেবে "openrouter/free" দিন অথবা ফাঁকা রাখুন।`
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 502,
    error: msg
  };
}


app.get("/api/ai-agent/providers", (_req, res) => {
  res.setHeader("cache-control", "no-store");
  res.json({ providers: getConfiguredAiProviders() });
});

let prevCpuTimes = null;
let prevNetSample = null;
function sampleSystemMetrics() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times || {};
    idle += t.idle || 0;
    total += (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + (t.idle || 0);
  }
  let cpuPct = 0;
  if (prevCpuTimes && total > prevCpuTimes.total) {
    const idleDiff = idle - prevCpuTimes.idle;
    const totalDiff = total - prevCpuTimes.total;
    cpuPct = Math.max(0, Math.min(100, ((totalDiff - idleDiff) / totalDiff) * 100));
  } else {
    const load1 = os.loadavg()[0] || 0;
    cpuPct = Math.max(2, Math.min(100, (load1 / Math.max(1, cpus.length)) * 100));
  }
  prevCpuTimes = { idle, total };

  const totalMem = os.totalmem() || 1;
  const freeMem = os.freemem() || 0;
  const memPct = Math.max(0, Math.min(100, ((totalMem - freeMem) / totalMem) * 100));

  let diskPct = 0;
  try {
    if (typeof fs.statfsSync === "function") {
      const st = fs.statfsSync(process.cwd());
      const blocks = Number(st.blocks) || 0;
      const bavail = Number(st.bavail) || 0;
      if (blocks > 0) diskPct = Math.max(0, Math.min(100, ((blocks - bavail) / blocks) * 100));
    }
  } catch {}

  let netKbs = 0;
  try {
    const raw = fs.readFileSync("/proc/net/dev", "utf8");
    let rx = 0;
    let tx = 0;
    for (const line of raw.split("\n").slice(2)) {
      const m = line.trim().match(/^([^:]+):\s*(.+)$/);
      if (!m || m[1] === "lo") continue;
      const parts = m[2].trim().split(/\s+/);
      rx += Number(parts[0]) || 0;
      tx += Number(parts[8]) || 0;
    }
    const now = Date.now();
    if (prevNetSample && now > prevNetSample.ts) {
      const dt = (now - prevNetSample.ts) / 1000;
      netKbs = Math.max(0, ((rx + tx - prevNetSample.bytes) / dt) / 1024);
    }
    prevNetSample = { bytes: rx + tx, ts: now };
  } catch {}

  let procCount = 0;
  try {
    procCount = fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n)).length;
  } catch {}

  const plat = os.platform();
  const platformLabel = plat === "win32" ? "WINDOWS" : plat === "darwin" ? "MACOS" : plat.toUpperCase();
  const loadAvg = Number((os.loadavg()[0] || 0).toFixed(2));
  return {
    cpuPct: Number(cpuPct.toFixed(1)),
    memPct: Number(memPct.toFixed(1)),
    memUsedGb: Number(((totalMem - freeMem) / 1073741824).toFixed(2)),
    memTotalGb: Number((totalMem / 1073741824).toFixed(2)),
    diskPct: Number(diskPct.toFixed(1)),
    netKbs: Number(netKbs.toFixed(1)),
    uptimeSec: Math.round(os.uptime()),
    procCount,
    loadAvg,
    cores: cpus.length || 1,
    platform: platformLabel
  };
}

app.get("/api/system/metrics", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const user = await userFromRequest(req);
  const firebaseConfigured = Boolean(getFirebaseConfig().apiKey);
  if (!user || (firebaseConfigured && user.uid === "local-workspace")) {
    return res.status(401).json({ error: "Sign in required." });
  }
  res.json(sampleSystemMetrics());
});

// ── JARVIS Home Control: Real-Time WebSocket Remote Hub (PC & Android) ──────
const jarvisRemoteRooms = new Map();
const jarvisUserRoomCodes = new Map();
const JARVIS_REMOTE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function generateJarvisRoomCode() {
  return "JRV-" + crypto.randomBytes(3).toString("hex").toUpperCase();
}

function signJarvisRemoteToken({ uid, roomCode, nonce, exp }) {
  const payload = Buffer.from(JSON.stringify({ uid, roomCode, nonce, exp }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SECURITY_HMAC_KEY).update(`jarvis-remote:${payload}`).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyJarvisRemoteToken(token, expectedRoomCode = "") {
  const raw = String(token || "").trim();
  if (!raw || !raw.includes(".")) return null;
  const [payload, sig] = raw.split(".");
  const expectedSig = crypto.createHmac("sha256", SECURITY_HMAC_KEY).update(`jarvis-remote:${payload || ""}`).digest("base64url");
  if (!sig || sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed?.roomCode || !parsed?.uid || !(Number(parsed.exp) > Date.now())) return null;
    if (expectedRoomCode && parsed.roomCode !== expectedRoomCode) return null;
    const room = jarvisRemoteRooms.get(parsed.roomCode);
    if (!room || room.nonce !== parsed.nonce) return null;
    return { ...parsed, room };
  } catch {
    return null;
  }
}

function getOrCreateJarvisRemoteRoom(uid, { regenerate = false } = {}) {
  const cleanUid = String(uid || "workspace").slice(0, 140);
  let roomCode = jarvisUserRoomCodes.get(cleanUid);
  let room = roomCode ? jarvisRemoteRooms.get(roomCode) : null;
  if (!room || regenerate) {
    if (room && regenerate) {
      for (const dev of room.clients.values()) {
        try { dev.ws.close(4001, "Pairing code regenerated"); } catch {}
      }
      jarvisRemoteRooms.delete(room.roomCode);
    }
    roomCode = generateJarvisRoomCode();
    const now = Date.now();
    room = {
      roomCode,
      uid: cleanUid,
      nonce: crypto.randomBytes(8).toString("hex"),
      createdAt: now,
      exp: now + JARVIS_REMOTE_TOKEN_TTL_MS,
      clients: new Map(),
      events: []
    };
    jarvisRemoteRooms.set(roomCode, room);
    jarvisUserRoomCodes.set(cleanUid, roomCode);
  } else if (room.exp - Date.now() < 60 * 60 * 1000) {
    room.exp = Date.now() + JARVIS_REMOTE_TOKEN_TTL_MS;
  }
  const token = signJarvisRemoteToken({ uid: cleanUid, roomCode: room.roomCode, nonce: room.nonce, exp: room.exp });
  return { room, token };
}

function serializeJarvisRoomState(room) {
  const devices = [];
  for (const [deviceId, entry] of room.clients.entries()) {
    if (entry.ws.readyState !== 1) continue;
    devices.push({
      id: deviceId,
      deviceName: entry.deviceName,
      deviceType: entry.deviceType,
      connectedAt: entry.connectedAt,
      lastSeen: entry.lastSeen
    });
  }
  return {
    roomCode: room.roomCode,
    expiresAt: room.exp,
    deviceCount: devices.length,
    devices,
    events: room.events.slice(0, 20)
  };
}

function broadcastJarvisRoomEvent(room, payload, excludeDeviceId = "") {
  const raw = JSON.stringify(payload);
  for (const [devId, entry] of room.clients.entries()) {
    if (excludeDeviceId && devId === excludeDeviceId) continue;
    if (entry.ws.readyState === 1) {
      try { entry.ws.send(raw); } catch {}
    }
  }
}

function dispatchCommandToJarvisRoom(room, { type, text = "", url = "", targetDevice = "all", senderName = "HUD", action = null }) {
  const cmd = {
    id: crypto.randomUUID(),
    type: String(type || "jarvis_prompt").slice(0, 48),
    text: String(text || "").slice(0, 2000),
    url: /^https?:\/\//i.test(String(url || "")) ? String(url).slice(0, 800) : "",
    targetDevice: ["all", "windows", "android", "hud"].includes(String(targetDevice || "").toLowerCase())
      ? String(targetDevice).toLowerCase()
      : "all",
    senderName: String(senderName || "HUD").slice(0, 60),
    action: action && typeof action === "object" ? sanitizePlainValue(action) : null,
    createdAt: Date.now()
  };
  room.events.unshift(cmd);
  if (room.events.length > 30) room.events = room.events.slice(0, 30);

  let delivered = 0;
  const payload = JSON.stringify({ event: "command", command: cmd });
  for (const entry of room.clients.values()) {
    if (entry.ws.readyState !== 1) continue;
    if (cmd.targetDevice === "all" || entry.deviceType === cmd.targetDevice) {
      try {
        entry.ws.send(payload);
        delivered++;
      } catch {}
    }
  }
  broadcastJarvisRoomEvent(room, { event: "room_state", state: serializeJarvisRoomState(room) });
  return { command: cmd, delivered };
}

function getAppOriginForReq(req) {
  const envUrl = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  const reqHost = getValidatedHost(req);
  const proto = isHttpsRequest(req) ? "https" : "http";
  return reqHost ? `${proto}://${reqHost}` : (envUrl || `http://127.0.0.1:${PORT}`);
}

async function resolveRemoteActor(req) {
  const roomQuery = String(req.query?.room || req.body?.roomCode || "").trim().toUpperCase();
  const tokenHeader = String(req.headers["x-jarvis-remote-token"] || req.query?.token || req.body?.token || "").trim();
  if (tokenHeader) {
    const verified = verifyJarvisRemoteToken(tokenHeader, roomQuery);
    if (verified) return { via: "token", uid: verified.uid, room: verified.room, token: tokenHeader };
  }
  const user = await userFromRequest(req);
  const adminActor = await resolveAdminActor(req);
  const firebaseConfigured = Boolean(getFirebaseConfig().apiKey);
  if (adminActor && (!user || user.uid === "local-workspace")) {
    const { room, token } = getOrCreateJarvisRemoteRoom(`admin:${adminActor.actor || "root"}`);
    return { via: "admin", uid: room.uid, room, token };
  }
  if (!user || (firebaseConfigured && user.uid === "local-workspace")) return null;
  const { room, token } = getOrCreateJarvisRemoteRoom(user.uid);
  return { via: "user", uid: user.uid, room, token };
}

app.post("/api/jarvis/remote/pair", express.json({ limit: "32kb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  const adminActor = await resolveAdminActor(req);
  const firebaseConfigured = Boolean(getFirebaseConfig().apiKey);
  let uid = "";
  if (user && (!firebaseConfigured || user.uid !== "local-workspace")) uid = user.uid;
  else if (adminActor) uid = `admin:${adminActor.actor || "root"}`;
  else return res.status(401).json({ error: "Sign in required for remote device pairing." });

  const regenerate = Boolean(req.body?.regenerate);
  const { room, token } = getOrCreateJarvisRemoteRoom(uid, { regenerate });
  const origin = getAppOriginForReq(req);
  const companionUrl = `${origin}/jarvis-remote?room=${encodeURIComponent(room.roomCode)}&token=${encodeURIComponent(token)}`;
  const pcAgentUrl = `${origin}/api/jarvis/remote/pc-agent?room=${encodeURIComponent(room.roomCode)}&token=${encodeURIComponent(token)}`;
  let qrDataUrl = "";
  try {
    qrDataUrl = await QRCode.toDataURL(companionUrl, {
      width: 240,
      margin: 2,
      color: { dark: "#00d4ff", light: "#00060a" }
    });
  } catch {}
  return res.json({
    ok: true,
    roomCode: room.roomCode,
    token,
    companionUrl,
    pcAgentUrl,
    qrDataUrl,
    state: serializeJarvisRoomState(room)
  });
});

app.get("/api/jarvis/remote/status", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const actor = await resolveRemoteActor(req);
  if (!actor) return res.status(401).json({ error: "Unauthorized" });
  return res.json({ ok: true, state: serializeJarvisRoomState(actor.room) });
});

app.post("/api/jarvis/remote/command", express.json({ limit: "32kb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const actor = await resolveRemoteActor(req);
  if (!actor) return res.status(401).json({ error: "Unauthorized" });
  const body = req.body || {};
  const result = dispatchCommandToJarvisRoom(actor.room, {
    type: body.type || "jarvis_prompt",
    text: body.text || "",
    url: body.url || "",
    targetDevice: body.targetDevice || "all",
    senderName: body.senderName || (actor.via === "token" ? "Remote Controller" : "Main HUD"),
    action: body.action || null
  });
  return res.json({ ok: true, ...result, state: serializeJarvisRoomState(actor.room) });
});

app.get("/api/jarvis/remote/pc-agent", async (req, res) => {
  const actor = await resolveRemoteActor(req);
  if (!actor) return res.status(401).send("Unauthorized: Valid room token required.");
  const origin = getAppOriginForReq(req);
  const wsUrl = origin.replace(/^http/i, "ws") + `/ws/jarvis?room=${encodeURIComponent(actor.room.roomCode)}&token=${encodeURIComponent(actor.token)}&type=windows&name=${encodeURIComponent("Windows-11-PC")}`;
  const psScript = [
    "# JARVIS Home Control - Windows 11 Companion Bridge (PowerShell 5.1+ / 7+)",
    `$WsUri = '${wsUrl}'`,
    `$DeviceId = 'win11-' + $env:COMPUTERNAME`,
    "Write-Host '==================================================' -ForegroundColor Cyan",
    "Write-Host ' J.A.R.V.I.S HOME CONTROL - WINDOWS 11 PC AGENT' -ForegroundColor Cyan",
    "Write-Host '==================================================' -ForegroundColor Cyan",
    `Write-Host 'Room: ${actor.room.roomCode} | Host: ' $env:COMPUTERNAME -ForegroundColor Green`,
    "$ws = New-Object System.Net.WebSockets.ClientWebSocket",
    "$cts = New-Object System.Threading.CancellationTokenSource",
    "$ws.ConnectAsync([Uri]$WsUri, $cts.Token).Wait()",
    "Write-Host 'Connected to JARVIS WebSocket Hub!' -ForegroundColor Green",
    "$buf = New-Object byte[] 8192",
    "while ($ws.State -eq 'Open') {",
    "  $seg = New-Object System.ArraySegment[byte] -ArgumentList @(,$buf)",
    "  $res = $ws.ReceiveAsync($seg, $cts.Token).Result",
    "  if ($res.MessageType -eq 'Close') { break }",
    "  $jsonStr = [System.Text.Encoding]::UTF8.GetString($buf, 0, $res.Count)",
    "  try { $msg = $jsonStr | ConvertFrom-Json } catch { continue }",
    "  if ($msg.event -eq 'command' -and ($msg.command.targetDevice -eq 'all' -or $msg.command.targetDevice -eq 'windows')) {",
    "    $cmd = $msg.command",
    "    Write-Host ('[CMD] ' + $cmd.type + ': ' + $cmd.text + ' ' + $cmd.url) -ForegroundColor Yellow",
    "    if ($cmd.type -eq 'open_url' -and $cmd.url -match '^https?://') { Start-Process $cmd.url }",
    "    elseif ($cmd.type -eq 'clipboard_push' -and $cmd.text) { Set-Clipboard -Value $cmd.text }",
    "    elseif ($cmd.type -eq 'lock_workspace') { rundll32.exe user32.dll,LockWorkStation }",
    "    elseif ($cmd.type -eq 'tts_speak' -and $cmd.text) {",
    "      Add-Type -AssemblyName System.Speech",
    "      $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "      $synth.SpeakAsync($cmd.text) | Out-Null",
    "    }",
    "  }",
    "}",
    "Write-Host 'Disconnected.' -ForegroundColor Red"
  ].join("\r\n");
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.setHeader("content-disposition", `attachment; filename="jarvis-windows11-agent-${actor.room.roomCode}.ps1"`);
  res.setHeader("cache-control", "no-store");
  return res.send(psScript);
});

app.get("/jarvis-remote", (_req, res) => {
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.send(`<!doctype html>
<html lang="bn">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>JARVIS Remote Controller — PC &amp; Android</title>
  <link rel="stylesheet" href="/vendor/fontawesome/css/all.min.css?v=640" />
  <style>
    :root { --bg:#00060a; --panel:#010d14; --border:#0d3347; --pri:#00d4ff; --green:#00ff88; --amb:#ffb547; --red:#ff3355; --txt:#d8f8ff; --dim:#5ab8cc; }
    * { box-sizing:border-box; }
    body { margin:0; min-height:100vh; background:radial-gradient(circle at top, #001f2e, #00060a 65%); color:var(--txt); font-family:"JetBrains Mono","Segoe UI","Noto Sans Bengali",monospace; padding:16px; display:flex; justify-content:center; }
    .shell { width:min(540px,100%); display:flex; flex-direction:column; gap:12px; }
    .card { background:rgba(1,13,20,.92); border:1px solid var(--border); padding:14px; position:relative; }
    .card::before { content:""; position:absolute; top:0; left:0; width:10px; height:10px; border-top:2px solid var(--pri); border-left:2px solid var(--pri); }
    .head { display:flex; align-items:center; justify-content:space-between; gap:10px; }
    .brand { font-size:17px; font-weight:800; letter-spacing:3px; color:#fff; }
    .sub { font-size:10px; color:var(--dim); letter-spacing:1.4px; margin-top:2px; }
    .badge { padding:4px 10px; border:1px solid var(--border); font-size:10px; font-weight:700; letter-spacing:1px; }
    .badge.is-live { border-color:var(--green); color:var(--green); }
    .badge.is-off { border-color:var(--red); color:var(--red); }
    .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
    input, select, button { font-family:inherit; font-size:13px; border:1px solid var(--border); background:#000a10; color:var(--txt); padding:9px 11px; }
    input { flex:1; min-width:140px; }
    button { cursor:pointer; background:rgba(0,212,255,.14); border-color:var(--pri); color:#fff; font-weight:700; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
    button:hover { background:rgba(0,212,255,.26); }
    button.is-mic { border-color:var(--green); color:var(--green); }
    button.is-mic.is-rec { border-color:var(--red); color:var(--red); background:rgba(255,51,85,.18); }
    button.is-danger { border-color:var(--red); color:#ff9aae; background:rgba(255,51,85,.12); }
    .quick-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
    .devices-list, .log-list { display:flex; flex-direction:column; gap:6px; max-height:180px; overflow-y:auto; margin-top:8px; font-size:11px; }
    .dev-item { display:flex; justify-content:space-between; align-items:center; padding:6px 8px; border:1px solid var(--border); background:#011520; }
    .log-item { padding:6px 8px; border-left:2px solid var(--pri); background:#011520; word-break:break-word; }
    .dim { color:var(--dim); font-size:11px; }
  </style>
</head>
<body>
  <main class="shell">
    <section class="card">
      <div class="head">
        <div>
          <div class="brand">J.A.R.V.I.S REMOTE</div>
          <div class="sub">WINDOWS 11 PC &amp; ANDROID CONTROLLER</div>
        </div>
        <span id="remote-conn-badge" class="badge is-off">CONNECTING...</span>
      </div>
      <div class="row" style="margin-top:10px;">
        <span class="dim">ROOM: <strong id="remote-room-label">--</strong></span>
        <span class="dim">DEVICE: <strong id="remote-device-label">--</strong></span>
      </div>
    </section>

    <section class="card">
      <div class="sub">VOICE OR TEXT COMMAND TO MAIN HUD</div>
      <form id="remote-cmd-form" class="row">
        <input id="remote-cmd-input" type="text" placeholder="বাংলা বা ইংরেজিতে কমান্ড লিখুন বা বলুন..." autocomplete="off" />
        <button type="button" id="remote-mic-btn" class="is-mic" title="Voice"><i class="fa-solid fa-microphone"></i></button>
        <button type="submit"><i class="fa-solid fa-paper-plane"></i> পাঠান</button>
      </form>
      <div class="row">
        <select id="remote-target-select" aria-label="Target Device">
          <option value="all">ALL DEVICES</option>
          <option value="hud">MAIN BROWSER HUD</option>
          <option value="windows">WINDOWS 11 PC</option>
          <option value="android">ANDROID DEVICE</option>
        </select>
        <select id="remote-lang-select" aria-label="Voice Language">
          <option value="bn-BD">বাংলা (bn-BD)</option>
          <option value="en-US">English (en-US)</option>
        </select>
      </div>
    </section>

    <section class="card">
      <div class="sub" style="margin-bottom:8px;">QUICK REMOTE ACTIONS</div>
      <div class="quick-grid">
        <button type="button" data-quick="summary"><i class="fa-solid fa-chart-line"></i> আজকের ব্যবসার হিসাব</button>
        <button type="button" data-quick="speak"><i class="fa-solid fa-volume-high"></i> HUD-এ কথা বলাও</button>
        <button type="button" data-quick="clipboard"><i class="fa-solid fa-clipboard"></i> ক্লিপবোর্ড পাঠাও</button>
        <button type="button" data-quick="youtube"><i class="fa-brands fa-youtube"></i> YouTube খোলো</button>
        <button type="button" data-quick="camera"><i class="fa-solid fa-camera"></i> ক্যামেরা চালু</button>
        <button type="button" data-quick="lock" class="is-danger"><i class="fa-solid fa-lock"></i> ডিভাইস লক করো</button>
      </div>
    </section>

    <section class="card">
      <div class="head">
        <div class="sub">CONNECTED DEVICES</div>
        <span id="remote-dev-count" class="dim">0 ONLINE</span>
      </div>
      <div id="remote-devices-list" class="devices-list"></div>
    </section>

    <section class="card">
      <div class="sub">LIVE COMMAND STREAM</div>
      <div id="remote-log-list" class="log-list"></div>
    </section>
  </main>
  <script src="/jarvis-remote-client.js" defer></script>
</body>
</html>`);
});

app.post("/api/ai-agent/chat", express.json({ limit: "12mb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!verifyCookieOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }
  if (!checkRateLimitBucket(aiRateLimits, req, 30, 60 * 1000)) {
    return res.status(429).json({ error: "অনেকবার অনুরোধ করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।" });
  }
  if (!adminStore.settings.enableAiAgents) {
    return res.status(403).json({ error: "AI Agents are currently disabled by the site administrator." });
  }
  const subCheck = await checkUserSubscriptionGate(req);
  if (!subCheck.ok) {
    return res.status(402).json({
      error: "৭ দিনের ফ্রি ট্রায়াল শেষ হয়েছে। ব্যবহার চালিয়ে যেতে বিকাশ বা নগদে ৳২০০ পেমেন্ট করুন।",
      subscriptionRequired: true,
      subscription: subCheck.sub
    });
  }
  const body = req.body || {};
  const lang = body.language === "en" ? "en" : "bn";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const attachment = body.attachment && typeof body.attachment === "object" ? body.attachment : null;
  if ((!message && !attachment) || message.length > 4000) {
    return res.status(400).json({
      error:
        lang === "en"
          ? "Please enter a valid message or attach a file (up to 4000 characters)."
          : "সঠিক প্রশ্ন লিখুন অথবা ফাইল/ছবি সংযুক্ত করুন (সর্বোচ্চ ৪০০০ অক্ষর)।"
    });
  }

  const providers = getConfiguredAiProviders();
  const requestedProvider = String(body.provider || "auto").trim().toLowerCase();
  let chosen = null;
  if (requestedProvider && requestedProvider !== "auto") {
    chosen = providers.find((p) => p.id === requestedProvider) || null;
    if (chosen && !chosen.configured) {
      const hints =
        lang === "en"
          ? `${chosen.label} is not configured yet. Add ${chosen.secretName} in Settings > Secrets.`
          : `${chosen.label} এখনো সেট করা নেই। Settings > Secrets প্যানেলে ${chosen.secretName} যুক্ত করুন।`;
      return res.status(503).json({ error: hints, providers });
    }
  }
  if (!chosen) {
    chosen = providers.find((p) => p.configured) || providers[0];
  }
  if (!chosen.configured) {
    const hints =
      lang === "en"
        ? "No AI Brain key is configured yet. Add GEMINI_API_KEY or OPENROUTER_API_KEY in Settings > Secrets."
        : "কোনো AI ব্রেন কী সেট করা নেই। Settings > Secrets প্যানেলে GEMINI_API_KEY অথবা OPENROUTER_API_KEY যুক্ত করুন।";
    return res.status(503).json({ error: hints, providers });
  }

  const memory = Array.isArray(body.memory) ? body.memory.slice(0, 30) : [];
  const context = body.context && typeof body.context === "object" ? body.context : {};
  const useSearch = Boolean(body.useSearch);

  const memoryLines = memory
    .filter((m) => m && typeof m.note === "string" && m.note.trim())
    .map((m) => `- [${String(m.category || "notes").slice(0, 24)}] ${m.note.trim().slice(0, 300)}`)
    .join("\n");

  const systemInstruction = [
    "You are JARVIS (Mark-LVIII & JARVIS Home Control Unified Architecture), the flagship futuristic AI Assistant & Cybernetic Universal Co-Pilot inside and outside 'সেরা বিজনেস হাব' (Sera Business Hub).",
    "DIRECT EXECUTION RULE (CRITICAL): Whenever the user asks you to do ANY action (navigate to a page, add/sell/restock products, log bKash/Nagad/due/computer service/print/school entries, open/flip/stop camera, share screen, open QR remote pairing, dispatch remote device commands, set timers/locks, export monthly PDF, toggle theme/language, or open YouTube/Google/Maps/WhatsApp), call the matching tool IMMEDIATELY in this same turn. NEVER ask for confirmation, NEVER tell the user to click buttons themselves, and NEVER explain manual steps instead of executing the tool.",
    `You directly control every workspace module via tool calls: ${WORKSPACE_PAGES.join(", ")}, product inventory (addProduct, restockProduct, sellProduct, queryInventory), computer services/photocopy/print (addComputerService — call multiple times for combined print+photocopy requests), school students/questions, print orders, bKash & Nagad agent transactions & commission/balance audits (addBkashTransaction, addNagadTransaction, queryWalletStatus), due ledger entries, payments & customer balance lookup (addDueRecord, markDuePaid, checkCustomerDue), profit-loss summaries (getBusinessSummary), modal open/close (openModal, closeActivePopups), auto-logout & screen lock timers (manageSecurityTimer), PC & mobile camera and screen vision (controlVision), Always-On wake-word standby & floating PiP window outside the app (controlBackgroundMode), Windows 11 PC & Android real-time WebSocket remote pairing & device control (controlRemoteDevices), universal outside-app actions (executeUniversalTask), unified recurring routines (manageRoutine), asynchronous background research/audit tasks (queueBackgroundTask), HUD content stage (showHudContent), online products, barcode lookup & scanner, product photos, cloud storage, PDF export, theme/language, and Jarvis memory.`,
    "Mark-LVIII Strict Tool-Routing Guardrails: Never call mutating, shutdown/lock, clear, or saveJarvisMemory tools on casual greetings or closing remarks (such as 'ধন্যবাদ', 'থ্যাংক ইউ', 'ঠিক আছে', 'ok thanks', 'bye', 'ভালো আছো?'). Only call saveJarvisMemory when the user states an explicit rule/fact to remember. Route recurring scheduled briefings/checks to manageRoutine, deep/async research or audits to queueBackgroundTask, long structured drafts/reports to showHudContent, and Windows 11 PC / Android pairing, QR codes, or cross-device commands to controlRemoteDevices.",
    "Outside the business app, you are also a full general-purpose personal assistant: answer general knowledge, math, coding, translation, writing (emails, applications, WhatsApp/Facebook posts, CVs, letters), live web search questions, daily advice, and external web/app launches via executeUniversalTask.",
    "You can also inspect attached live camera frames, PC screen shares, and mobile/app screen snapshots directly to read receipts, products, barcodes, or on-screen numbers. When the user asks to pair a PC or Android phone, open QR pairing, send commands/clipboard/links to paired devices, open/flip/stop camera, share PC/mobile screen, keep JARVIS always active outside the app, open the floating window, set a reminder, or open YouTube/Google/Maps/WhatsApp, call the matching tool immediately.",
    "Understand natural Bengali (বাংলা), Banglish (Bengali typed in Roman letters like 'fofo 150 taka baki bakir khar likho' or 'amr sathe bangla kotha bolbe' or 'poner nema fresh khata mrp 40 barcod 8941161009841 photo onlin theke dowlodko re pono talikar add koro'), and English typed or voice inputs (including minor speech-to-text typos). When adding a product and the user asks to download/fetch a photo online, set fetchPhotoOnline: true in addProduct. CRITICAL LANGUAGE RULE: Whenever the user writes in Bengali OR Banglish, or the app language is 'bn', ALWAYS respond in natural, clean, spoken-friendly Bengali script (বাংলা) — never reply in Banglish or English unless the user writes purely in English and asks for an English reply.",
    "Never invent workspace numbers or claim a workspace write happened unless you called the corresponding tool.",
    "BUSINESS QUESTIONS & SALES QUERIES: When the user asks about sales, profit, balance, or dues (e.g. 'শুধু আজকের মোট বিক্রি কত টাকা? এই মাসের মোট থেকে আলাদা করে বলো' or 'আজকের বিক্রি কত?'), you must answer directly using the exact numbers from 'Current live workspace context' (todaySales vs monthSales vs totalSales, clearly separated) or call getBusinessSummary. NEVER reply with current time or date for sales or business queries!",
    memoryLines ? `User long-term memory:\n${memoryLines}` : "",
    `Current live workspace context: ${JSON.stringify(context).slice(0, 8000)}`
  ]
    .filter(Boolean)
    .join("\n");

  const finalPromptText =
    message ||
    (lang === "en"
      ? "Analyze this attached file/receipt and extract actionable items or summary."
      : "সংযুক্ত ফাইল বা রসিদটি বিশ্লেষণ করে মূল তথ্য ও করণীয় সাজিয়ে দাও।");

  const contents = buildNormalizedHistory(body.history);
  const userParts = [];
  if (attachment) {
    const fileName = String(attachment.name || "file").slice(0, 120);
    const mimeType = String(attachment.mimeType || "application/octet-stream").slice(0, 100);
    if (typeof attachment.textContent === "string" && attachment.textContent.trim()) {
      userParts.push({
        text: `[Attached file: ${fileName} (${mimeType})]\n${attachment.textContent.slice(0, 30000)}`
      });
    } else if (
      typeof attachment.dataBase64 === "string" &&
      attachment.dataBase64.length > 0 &&
      attachment.dataBase64.length <= 8500000
    ) {
      userParts.push({
        inlineData: { mimeType, data: attachment.dataBase64 }
      });
    }
  }
  userParts.push({ text: finalPromptText });
  contents.push({ role: "user", parts: userParts });

  const executeChosenProvider = async (prov) => {
    if (prov.id === "openrouter") {
      return await runOpenRouterWithTools({
        contents,
        systemInstruction,
        apiKey: getConfiguredOpenRouterApiKey(),
        model: getConfiguredOpenRouterModel(),
        appOrigin: getAppOriginForReq(req)
      });
    }
    const ai = getGeminiClient();
    return await runAgentWithTools(ai, { contents, systemInstruction, useSearch });
  };

  let activeProv = chosen;
  try {
    let result;
    try {
      result = await executeChosenProvider(activeProv);
    } catch (primaryErr) {
      const openrouterProv = providers.find((p) => p.id === "openrouter" && p.configured);
      if (requestedProvider === "auto" && activeProv.id === "gemini" && openrouterProv) {
        activeProv = openrouterProv;
        result = await executeChosenProvider(openrouterProv);
      } else {
        throw primaryErr;
      }
    }

    if (!result.reply && !result.actions.length) {
      return res.status(502).json({
        error: lang === "en" ? "Jarvis received an empty response. Please try again." : "Jarvis কোনো উত্তর পায়নি। আবার চেষ্টা করুন।"
      });
    }
    return res.json({
      reply:
        result.reply ||
        (lang === "en" ? "Action dispatched to your workspace." : "ওয়ার্কস্পেসে নির্দেশনা পাঠানো হয়েছে।"),
      actions: result.actions,
      sources: result.sources || [],
      provider: activeProv.id,
      providerLabel: activeProv.label,
      model: result.model || activeProv.model
    });
  } catch (err) {
    const formatted = formatProviderError(err, lang, activeProv.label, activeProv.secretName);
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

const ALLOWED_EDGE_VOICES = new Set([
  "bn-IN-TanishaaNeural",
  "bn-IN-BashkarNeural",
  "bn-BD-NabanitaNeural",
  "bn-BD-PradeepNeural",
  "en-US-AriaNeural",
  "en-US-GuyNeural"
]);

const edgeTtsCache = new Map();

function escapeSsmlText(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function prepareEdgeTtsText(raw, lang = "bn") {
  const isEn = lang === "en";
  const txt = String(raw || "")
    .replace(/```[\s\S]*?```/g, isEn ? " code snippet " : " কোড অংশ ")
    .replace(/https?:\/\/\S+/g, isEn ? " link " : " লিংক ")
    .replace(/[·|;—–]/g, ", ")
    .replace(/[*_`#>~•]/g, " ")
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202F\uFEFF\u00AD]/g, " ")
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/([0-9০-৯]),(?=[0-9০-৯]{2,3}\b)/g, "$1")
    .replace(/৳\s*([0-9০-৯.]+)/g, isEn ? "$1 taka" : "$1 টাকা")
    .replace(/৳/g, isEn ? " taka " : " টাকা ")
    .replace(/&/g, isEn ? " and " : " এবং ")
    .replace(/%/g, isEn ? " percent " : " শতাংশ ")
    .replace(/(?:^|\s)-(?=\s)/g, ", ")
    .replace(/([0-9০-৯])([\u0980-\u09FFa-zA-Z])/g, "$1 $2")
    .replace(/([\u0980-\u09FFa-zA-Z])([0-9০-৯])/g, "$1 $2")
    .replace(/\s*,\s*(?:,\s*)+/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2200);
  return /[\p{L}\p{N}]/u.test(txt) ? txt : "";
}

function resolveEdgeVoiceChain(requested, text, lang) {
  const hasBengali = /[\u0980-\u09FF]/.test(text);
  const primary = ALLOWED_EDGE_VOICES.has(requested)
    ? requested
    : hasBengali || lang !== "en"
      ? "bn-IN-TanishaaNeural"
      : "en-US-AriaNeural";
  const chain = [primary];
  if (primary.startsWith("en-") && !hasBengali) {
    for (const v of ["en-US-AriaNeural", "en-US-GuyNeural"]) {
      if (!chain.includes(v)) chain.push(v);
    }
  } else {
    for (const v of ["bn-IN-TanishaaNeural", "bn-IN-BashkarNeural", "bn-BD-NabanitaNeural", "bn-BD-PradeepNeural"]) {
      if (!chain.includes(v)) chain.push(v);
    }
  }
  return chain;
}

async function synthesizeEdgeTtsSingleVoice(safeInput, voiceName) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 4500, synthesisTimeoutMs: 7500 });
  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(safeInput, { rate: 0.96, pitch: "+0Hz" });
    const audioBuffer = await new Promise((resolve, reject) => {
      const chunks = [];
      let settled = false;
      const done = (err, buf) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(buf);
      };
      const timer = setTimeout(() => done(new Error("Edge-TTS synthesis timeout")), 7500);
      audioStream.on("data", (c) => chunks.push(c));
      audioStream.on("end", () => done(null, Buffer.concat(chunks)));
      audioStream.on("error", (err) => done(err));
    });
    if (!audioBuffer || !audioBuffer.length) {
      throw new Error("Edge-TTS returned empty audio");
    }
    return {
      audioBase64: audioBuffer.toString("base64"),
      mimeType: "audio/mpeg",
      voice: voiceName,
      provider: "edge-tts",
      model: voiceName
    };
  } finally {
    try {
      tts.close();
    } catch {}
  }
}

async function synthesizeEdgeTts(text, { lang = "bn", voiceName = "" } = {}) {
  const cleanText = prepareEdgeTtsText(text, lang);
  if (!cleanText) return null;
  const safeInput = escapeSsmlText(cleanText);
  const voiceChain = resolveEdgeVoiceChain(voiceName, cleanText, lang);
  const cacheKey = `${voiceChain[0]}:${cleanText}`;
  const cached = edgeTtsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }
  let lastErr = null;
  for (let i = 0; i < voiceChain.length; i++) {
    try {
      const out = await synthesizeEdgeTtsSingleVoice(safeInput, voiceChain[i]);
      if (out && out.audioBase64) {
        if (edgeTtsCache.size >= 150) {
          const oldestKey = edgeTtsCache.keys().next().value;
          if (oldestKey) edgeTtsCache.delete(oldestKey);
        }
        edgeTtsCache.set(cacheKey, { payload: out, expiresAt: Date.now() + 2 * 60 * 60 * 1000 });
      }
      return out;
    } catch (err) {
      lastErr = err;
      if (i < voiceChain.length - 1) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
  }
  throw lastErr || new Error("Edge-TTS synthesis unavailable");
}

app.post("/api/ai-agent/tts", express.json({ limit: "64kb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!verifyCookieOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }
  if (!checkRateLimitBucket(aiRateLimits, req, 45, 60 * 1000)) {
    return res.status(429).json({ error: "Too many TTS requests." });
  }
  if (!adminStore.settings.enableAiAgents) {
    return res.status(403).json({ error: "AI Agents are currently disabled by the site administrator." });
  }
  const subCheck = await checkUserSubscriptionGate(req);
  if (!subCheck.ok) {
    return res.status(402).json({
      error: "৭ দিনের ফ্রি ট্রায়াল শেষ হয়েছে। ব্যবহার চালিয়ে যেতে বিকাশ বা নগদে ৳২০০ পেমেন্ট করুন।",
      subscriptionRequired: true,
      subscription: subCheck.sub
    });
  }
  const body = req.body || {};
  const lang = body.language === "en" ? "en" : "bn";
  const rawText = typeof body.text === "string" ? body.text.trim().slice(0, 2400) : "";
  if (!rawText) {
    return res.status(400).json({ error: "Text is required." });
  }
  const speakableText = prepareEdgeTtsText(rawText, lang);
  if (!speakableText) {
    return res.json({ audioBase64: "", fallback: "browser", reason: "no_speakable_text" });
  }

  // 1. Primary: Microsoft Edge-TTS (Free Bangladeshi Bangla neural voices with automatic retry/fallback)
  try {
    const edgeOut = await synthesizeEdgeTts(speakableText, {
      lang,
      voiceName: typeof body.voiceName === "string" ? body.voiceName : ""
    });
    if (edgeOut && edgeOut.audioBase64) {
      return res.json(edgeOut);
    }
  } catch {}

  // 2. Fallback: Gemini 3.8 Flash Lite TTS (if GEMINI_API_KEY is configured)
  const ttsAi = getGeminiTtsClient();
  if (!ttsAi) {
    return res.json({ audioBase64: "", fallback: "browser", reason: "tts_unavailable" });
  }
  const allowedVoices = new Set(["Puck", "Charon", "Kore", "Fenrir", "Zephyr"]);
  const voiceName = allowedVoices.has(body.voiceName) ? body.voiceName : "Kore";
  const hasBengali = /[\u0980-\u09FF]/.test(speakableText);
  const style =
    hasBengali || lang !== "en"
      ? "Natural, warm, fluent Bangladeshi Bengali (bn-BD) assistant voice reading the exact written text verbatim without adding or skipping words."
      : "Clear, natural, warm personal assistant voice reading the exact written text verbatim.";

  try {
    const response = await ttsAi.models.generateContent({
      model: "gemini-3.8-flash-lite-tts",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: speakableText,
              speechMetadata: { style }
            }
          ]
        }
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      }
    });
    const inlinePart = response?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
    const audioBase64 = inlinePart?.inlineData?.data || "";
    const mimeType = inlinePart?.inlineData?.mimeType || "audio/wav";
    if (!audioBase64) {
      return res.json({ audioBase64: "", fallback: "browser", reason: "tts_empty_audio" });
    }
    return res.json({ audioBase64, mimeType, voice: voiceName, provider: "gemini-tts", model: "gemini-3.8-flash-lite-tts" });
  } catch {
    return res.json({ audioBase64: "", fallback: "browser", reason: "tts_fallback" });
  }
});

// Public cloud share download
app.get("/api/cloud/share/:token", (req, res) => {
  const token = String(req.params.token || "");
  if (!/^[a-z0-9-]{20,120}$/i.test(token)) {
    return res.status(404).json({ error: "Share link expired or not found." });
  }
  const share = cloudShares.get(token);
  if (!share || share.expires_at < Date.now()) {
    return res.status(404).json({ error: "Share link expired or not found." });
  }
  const file = cloudFiles.get(share.file_id);
  const blobPath = file ? blobPathForId(file.id) : null;
  if (!file || file.deletedAt || !blobPath || !fs.existsSync(blobPath)) {
    return res.status(404).json({ error: "Share link expired or not found." });
  }
  let plainBuf;
  try {
    plainBuf = decryptBufferAtRest(fs.readFileSync(blobPath));
  } catch {
    return res.status(500).json({ error: "Could not decrypt file payload." });
  }
  const safeMime = normalizeCloudServeMime(file.mime_type);
  const canInline = SAFE_INLINE_CLOUD_MIME_RE.test(safeMime);
  res.setHeader("content-type", safeMime);
  res.setHeader(
    "content-disposition",
    (canInline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(cleanName(file.name))
  );
  res.setHeader("content-security-policy", getSafeShareCsp(canInline));
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("x-content-type-options", "nosniff");
  return res.send(plainBuf);
});

// Authenticated Cloud Storage API routes
app.use("/api/cloud", async (req, res, next) => {
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "HEAD" && !verifyCookieOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin state change rejected." });
  }
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Please sign in first." });
  const sub = getOrCreateUserSubscription(user, Boolean(await resolveAdminActor(req)));
  if (sub.locked) {
    return res.status(402).json({
      error: "৭ দিনের ফ্রি ট্রায়াল শেষ হয়েছে। ব্যবহার চালিয়ে যেতে বিকাশ বা নগদে ৳২০০ পেমেন্ট করুন।",
      subscriptionRequired: true,
      subscription: sub
    });
  }
  req.cloudUser = user;
  next();
});

app.get("/api/cloud/me", (req, res) => {
  const user = req.cloudUser;
  const trashCount = [...cloudFiles.values()].filter((f) => f.owner_uid === user.uid && f.deletedAt).length;
  res.json({
    user: {
      email: user.email,
      name: user.name,
      admin: isAdmin(user),
      localMode: !user.verified && !user.workspaceAuth,
      workspaceAuth: Boolean(user.workspaceAuth)
    },
    usedBytes: getTotalUsedBytes(),
    quotaBytes: TOTAL_QUOTA,
    trashCount,
    encryptionAtRest: Boolean(getDataEncryptionKey())
  });
});

app.get("/api/cloud/files", (req, res) => {
  const user = req.cloudUser;
  const parent = String(req.query.parent || "");
  const files = [...cloudFiles.values()]
    .filter((f) => f.owner_uid === user.uid && !f.deletedAt && (f.parent_id || "") === parent)
    .sort((a, b) => b.created_at - a.created_at)
    .map(({ id, name, mime_type, size, parent_id, created_at, encryptedAtRest }) => ({
      id,
      name,
      mime_type,
      size,
      parent_id,
      created_at,
      encryptedAtRest: Boolean(encryptedAtRest)
    }));
  const folders = [...cloudFolders.values()]
    .filter((f) => f.owner_uid === user.uid && (f.parent_id || "") === parent)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ id, name, parent_id, created_at }) => ({
      id,
      name,
      parent_id,
      created_at
    }));
  res.json({ files, folders });
});

app.get("/api/cloud/trash", (req, res) => {
  purgeExpiredCloudTrash();
  const user = req.cloudUser;
  const files = [...cloudFiles.values()]
    .filter((f) => f.owner_uid === user.uid && f.deletedAt)
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
    .map(({ id, name, mime_type, size, deletedAt, purgeAfter }) => ({
      id,
      name,
      mime_type,
      size,
      deletedAt,
      purgeAfter
    }));
  res.json({ files });
});

app.post("/api/cloud/restore/:id", (req, res) => {
  const user = req.cloudUser;
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid file ID." });
  const file = cloudFiles.get(id);
  if (!file || file.owner_uid !== user.uid || !file.deletedAt) {
    return res.status(404).json({ error: "Trashed file not found." });
  }
  if (file.parent_id && !cloudFolders.has(file.parent_id)) {
    file.parent_id = null;
  }
  delete file.deletedAt;
  delete file.purgeAfter;
  delete file.deletedBy;
  saveMetadata();
  recordSecurityEvent({
    type: "CLOUD_FILE_RESTORED",
    severity: "info",
    category: "recovery",
    req,
    actor: user.email || user.uid,
    details: `Restored cloud file: ${file.name}`
  });
  res.json({ ok: true, id: file.id, name: file.name });
});

app.delete("/api/cloud/purge/:id", (req, res) => {
  const user = req.cloudUser;
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid file ID." });
  const file = cloudFiles.get(id);
  if (!file || file.owner_uid !== user.uid) {
    return res.status(404).json({ error: "File not found." });
  }
  deleteFileRecord(file);
  saveMetadata();
  res.json({ ok: true });
});

app.post("/api/cloud/folders", express.json(), (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  const user = req.cloudUser;
  const name = cleanName(req.body && req.body.name).trim();
  const parent = (req.body && req.body.parentId) || null;
  if (!name || name === "file") {
    return res.status(400).json({ error: "Folder name required." });
  }
  if (parent) {
    const parentFolder = cloudFolders.get(parent);
    if (!parentFolder || parentFolder.owner_uid !== user.uid) {
      return res.status(404).json({ error: "Parent folder not found." });
    }
  }
  const id = crypto.randomUUID();
  cloudFolders.set(id, {
    id,
    owner_uid: user.uid,
    name,
    parent_id: parent,
    created_at: Date.now()
  });
  saveMetadata();
  res.status(201).json({ id, name });
});

app.delete("/api/cloud/folders/:id", (req, res) => {
  const user = req.cloudUser;
  const rootId = String(req.params.id || "");
  if (!UUID_RE.test(rootId)) {
    return res.status(400).json({ error: "Invalid folder ID." });
  }
  const rootFolder = cloudFolders.get(rootId);
  if (!rootFolder || rootFolder.owner_uid !== user.uid) {
    return res.status(404).json({ error: "Folder not found." });
  }

  const folderIdsToDelete = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of cloudFolders.values()) {
      if (
        folder.owner_uid === user.uid &&
        folder.parent_id &&
        folderIdsToDelete.has(folder.parent_id) &&
        !folderIdsToDelete.has(folder.id)
      ) {
        folderIdsToDelete.add(folder.id);
        changed = true;
      }
    }
  }

  for (const file of [...cloudFiles.values()]) {
    if (file.owner_uid === user.uid && file.parent_id && folderIdsToDelete.has(file.parent_id)) {
      file.parent_id = null;
      softDeleteFileRecord(file, user.email || user.uid);
    }
  }
  for (const folderId of folderIdsToDelete) {
    cloudFolders.delete(folderId);
  }
  saveMetadata();
  res.json({ ok: true });
});

app.post(
  "/api/cloud/upload",
  express.raw({ type: "*/*", limit: MAX_FILE }),
  (req, res) => {
    if (securityState.lockdownMode && !isAdmin(req.cloudUser)) {
      return res.status(503).json({ error: "Security lockdown mode is active. Uploads are temporarily paused." });
    }
    if (!adminStore.settings.enableCloudUploads) {
      return res.status(403).json({ error: "Cloud uploads are temporarily disabled by Admin." });
    }
    const user = req.cloudUser;
    const name = cleanName(req.query.name);
    const parent = req.query.parent ? String(req.query.parent) : null;
    const mime = normalizeCloudServeMime(req.headers["content-type"] || "application/octet-stream");
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const size = body.byteLength;

    if (!size || size > MAX_FILE) {
      return res.status(413).json({ error: "File must be between 1 byte and 50 MB." });
    }
    if (parent) {
      const parentFolder = cloudFolders.get(parent);
      if (!parentFolder || parentFolder.owner_uid !== user.uid) {
        return res.status(404).json({ error: "Folder not found." });
      }
    }
    if (getTotalUsedBytes() + size > TOTAL_QUOTA) {
      return res.status(413).json({ error: "The shared 10 GB storage quota is full." });
    }

    const id = crypto.randomUUID();
    const blobPath = blobPathForId(id);
    const storedBuf = encryptBufferAtRest(body);
    fs.writeFileSync(blobPath, storedBuf);

    const key = user.uid + "/" + id;
    cloudFiles.set(id, {
      id,
      owner_uid: user.uid,
      name,
      mime_type: mime,
      size,
      object_key: key,
      parent_id: parent,
      encryptedAtRest: Boolean(getDataEncryptionKey()),
      created_at: Date.now()
    });
    saveMetadata();
    res.status(201).json({ id, name, size, encryptedAtRest: Boolean(getDataEncryptionKey()) });
  }
);

app.get(["/api/cloud/download/:id", "/api/cloud/preview/:id"], (req, res) => {
  const user = req.cloudUser;
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  const preview = req.path.includes("/preview/");
  const file = cloudFiles.get(id);
  const blobPath = file ? blobPathForId(file.id) : null;
  if (!file || file.deletedAt || file.owner_uid !== user.uid || !blobPath || !fs.existsSync(blobPath)) {
    return res.status(404).json({ error: "File not found." });
  }
  let plainBuf;
  try {
    plainBuf = decryptBufferAtRest(fs.readFileSync(blobPath));
  } catch {
    return res.status(500).json({ error: "Could not decrypt stored file." });
  }
  const safeMime = normalizeCloudServeMime(file.mime_type);
  const canInline = preview && SAFE_INLINE_CLOUD_MIME_RE.test(safeMime);
  res.setHeader("content-type", safeMime);
  res.setHeader(
    "content-disposition",
    (canInline ? "inline" : "attachment") +
      "; filename*=UTF-8''" +
      encodeURIComponent(cleanName(file.name))
  );
  res.setHeader("content-security-policy", getSafeShareCsp(canInline));
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("x-content-type-options", "nosniff");
  return res.send(plainBuf);
});

app.delete("/api/cloud/delete/:id", (req, res) => {
  const user = req.cloudUser;
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  const file = cloudFiles.get(id);
  if (!file || file.owner_uid !== user.uid) {
    return res.status(404).json({ error: "File not found." });
  }
  if (file.deletedAt) {
    deleteFileRecord(file);
    saveMetadata();
    return res.json({ ok: true, purged: true });
  }
  softDeleteFileRecord(file, user.email || user.uid);
  saveMetadata();
  res.json({ ok: true, trashed: true, purgeAfter: file.purgeAfter });
});

app.post("/api/cloud/share/:id", (req, res) => {
  const user = req.cloudUser;
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  const file = cloudFiles.get(id);
  if (!file || file.deletedAt || file.owner_uid !== user.uid) {
    return res.status(404).json({ error: "File not found." });
  }
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
  cloudShares.set(token, {
    token,
    file_id: file.id,
    owner_uid: user.uid,
    expires_at: expires,
    created_at: Date.now()
  });
  saveMetadata();
  const origin = `${isHttpsRequest(req) ? "https" : "http"}://${getValidatedHost(req)}`;
  res.json({ url: origin + "/api/cloud/share/" + token, expiresAt: expires });
});

app.get("/api/cloud/admin", (req, res) => {
  if (!isAdmin(req.cloudUser)) {
    return res.status(403).json({ error: "Admin access required." });
  }
  const filesList = [...cloudFiles.values()].filter((f) => !f.deletedAt);
  const trashedCount = [...cloudFiles.values()].filter((f) => f.deletedAt).length;
  const totals = {
    files: filesList.length,
    trashed: trashedCount,
    bytes: getTotalUsedBytes()
  };
  const byUser = new Map();
  for (const f of filesList) {
    const entry = byUser.get(f.owner_uid) || {
      owner_uid: f.owner_uid,
      files: 0,
      bytes: 0,
      last_upload: 0
    };
    entry.files += 1;
    entry.bytes += f.size;
    entry.last_upload = Math.max(entry.last_upload, f.created_at);
    byUser.set(f.owner_uid, entry);
  }
  const users = [...byUser.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 100);
  const latest = filesList
    .slice()
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 50)
    .map(({ name, mime_type, size, owner_uid, created_at }) => ({
      name,
      mime_type,
      size,
      owner_uid,
      created_at
    }));
  res.json({ totals, users, latest });
});

// Workspace Account Authentication (Strict 1-to-1 Email Alias + Scrypt + Optional TOTP MFA + Recovery)
function migrateUidDataToTarget(fromUid, toUid) {
  if (!fromUid || !toUid || fromUid === toUid) return { migratedDocs: [], migratedCount: 0, lockedShopType: "" };
  const migratedDocs = [];
  let dbDirty = false;
  let lockedShopType = "";

  for (const coll of WORKSPACE_COLLECTIONS) {
    const list = workspaceDb[coll] || [];
    for (let i = 0; i < list.length; i += 1) {
      const d = list[i];
      if (!d || typeof d !== "object") continue;
      const isOwner = coll === "onlineProducts" ? d.ownerUid === fromUid : d.uid === fromUid;
      if (!isOwner) continue;

      if (coll === "businessSettings") {
        if (["studio", "grocery"].includes(d.shopType)) lockedShopType = d.shopType;
        const existingTargetSettings = list.find((item) => item && item.uid === toUid);
        if (existingTargetSettings) {
          if (!["studio", "grocery"].includes(existingTargetSettings.shopType) && lockedShopType) {
            existingTargetSettings.shopType = lockedShopType;
            dbDirty = true;
          }
          migratedDocs.push({ coll, id: existingTargetSettings.id, data: { ...existingTargetSettings } });
          list.splice(i, 1);
          i -= 1;
          dbDirty = true;
          continue;
        }
      }

      if (coll === "onlineProducts") d.ownerUid = toUid;
      else d.uid = toUid;
      dbDirty = true;
      migratedDocs.push({ coll, id: d.id, data: { ...d } });
    }
  }
  if (dbDirty) saveWorkspaceDb();

  let subDirty = false;
  const oldSub = subscriptionStore.accounts[fromUid];
  if (oldSub && typeof oldSub === "object") {
    const targetSub = subscriptionStore.accounts[toUid];
    if (!targetSub || typeof targetSub !== "object") {
      subscriptionStore.accounts[toUid] = { ...oldSub, uid: toUid, updatedAt: Date.now() };
    } else {
      targetSub.paidUntil = Math.max(Number(targetSub.paidUntil) || 0, Number(oldSub.paidUntil) || 0);
      targetSub.trialEndsAt = Math.max(Number(targetSub.trialEndsAt) || 0, Number(oldSub.trialEndsAt) || 0);
      targetSub.updatedAt = Date.now();
    }
    delete subscriptionStore.accounts[fromUid];
    subDirty = true;
  }
  for (const p of subscriptionStore.payments) {
    if (p.uid === fromUid) {
      p.uid = toUid;
      subDirty = true;
    }
  }
  if (subDirty) saveSubscriptionStore();

  let walletDirty = false;
  const oldLink = walletSyncStore.links[fromUid];
  if (oldLink) {
    if (!walletSyncStore.links[toUid]) {
      walletSyncStore.links[toUid] = { ...oldLink, uid: toUid, updatedAt: Date.now() };
    }
    delete walletSyncStore.links[fromUid];
    walletDirty = true;
  }
  for (const item of walletSyncStore.pending) {
    if (item.uid === fromUid) {
      item.uid = toUid;
      walletDirty = true;
    }
  }
  if (walletSyncStore.seenTrx[fromUid]) {
    const mergedSeen = new Set([...(walletSyncStore.seenTrx[toUid] || []), ...walletSyncStore.seenTrx[fromUid]]);
    walletSyncStore.seenTrx[toUid] = [...mergedSeen].slice(-500);
    delete walletSyncStore.seenTrx[fromUid];
    walletDirty = true;
  }
  if (walletDirty) saveWalletSyncStore();

  let sessionDirty = false;
  for (const s of workspaceSessions.values()) {
    if (s.effectiveUid === fromUid || ("ws_" + s.userId === fromUid && !s.effectiveUid)) {
      s.effectiveUid = toUid;
      sessionDirty = true;
    }
  }
  if (sessionDirty) saveWorkspaceSessions();

  return { migratedDocs, migratedCount: migratedDocs.length, lockedShopType };
}

function getLockedShopTypeForUid(uid) {
  const linked = getLinkedUidsForUid(uid);
  const settings = (workspaceDb.businessSettings || []).find((d) => linked.has(d?.uid) && ["studio", "grocery"].includes(d?.shopType));
  if (settings) return settings.shopType;
  const alias = findAliasByAnyUid(uid);
  return alias?.shopType || "";
}

function getLinkedUidsForUid(uid) {
  const out = new Set();
  if (!uid) return out;
  out.add(uid);
  const alias = findAliasByAnyUid(uid);
  if (alias) {
    if (alias.primaryUserId) out.add(alias.primaryUserId);
    if (alias.firebaseUid) out.add(alias.firebaseUid);
    if (alias.workspaceUserId) out.add("ws_" + alias.workspaceUserId);
  }
  return out;
}

function issueWorkspaceSession(req, res, userRecord, alias, methodLabel = "password") {
  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const accessToken = crypto.randomBytes(32).toString("hex");
  const refreshToken = crypto.randomBytes(32).toString("hex");
  const accessTokenHash = hashTokenSha256(accessToken);
  const refreshTokenHash = hashTokenSha256(refreshToken);
  const accessExpiresAt = now + WORKSPACE_ACCESS_TTL_MS;
  const expiresAt = now + WORKSPACE_SESSION_TTL_MS;
  const effectiveUid = alias?.primaryUserId || ("ws_" + userRecord.id);
  const displayEmail = alias?.displayEmail || userRecord.email || userRecord.identifier;
  const canonicalEmail = alias?.canonicalEmail || normalizeEmailAlias(displayEmail);
  workspaceSessions.set(sessionId, {
    sessionId,
    accessTokenHash,
    accessExpiresAt,
    refreshTokenHash,
    previousRefreshHashes: [],
    rotationCount: 0,
    lastRotatedAt: now,
    userId: userRecord.id,
    effectiveUid,
    identifier: userRecord.identifier,
    email: displayEmail,
    canonicalEmail,
    name: userRecord.name,
    createdAt: now,
    expiresAt
  });
  saveWorkspaceSessions();
  clearAuthRateLimit(req);
  loginGuard.success(loginGuardKey(req, canonicalEmail || displayEmail));
  setWorkspaceAuthCookies(req, res, accessToken, refreshToken, expiresAt);
  recordSecurityEvent({
    type: "LOGIN_SUCCESS",
    severity: "info",
    category: "auth",
    req,
    actor: displayEmail,
    email: canonicalEmail,
    details: `Signed in via ${methodLabel}`
  });
  return {
    token: accessToken,
    expiresIn: Math.floor(WORKSPACE_ACCESS_TTL_MS / 1000),
    accessExpiresAt,
    user: {
      uid: effectiveUid,
      workspaceUid: "ws_" + userRecord.id,
      email: displayEmail,
      canonicalEmail,
      emailVerified: Boolean(alias?.emailVerified),
      displayName: userRecord.name,
      workspaceAuth: true
    }
  };
}

app.post("/api/auth/register", express.json({ limit: "16kb" }), (req, res) => {
  if (securityState.lockdownMode) {
    return res.status(503).json({ error: "নিরাপত্তা লকডাউন চালু আছে। নতুন রেজিস্ট্রেশন সাময়িকভাবে বন্ধ।" });
  }
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  if (!verifyBotSubmission(req, res)) return;
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const rawEmail = String(b.email || b.identifier || "").trim();
  const displayEmail = rawEmail.toLowerCase().slice(0, 160);
  const canonicalEmail = normalizeEmailAlias(rawEmail);
  const name = String(b.name || "").trim().slice(0, 80) || displayEmail.split("@")[0] || "User";
  const password = typeof b.password === "string" ? b.password : "";

  if (!canonicalEmail) {
    return res.status(400).json({ error: "সঠিক Gmail বা ইমেইল ঠিকানা লিখুন (যেমন: name@gmail.com)।" });
  }
  const pwCheck = validateNewPassword(password, { email: canonicalEmail });
  if (!pwCheck.ok) {
    return res.status(400).json({ error: pwCheck.error });
  }

  const existingAlias = emailAliases.get(canonicalEmail);
  const existingWs = findWorkspaceUserByIdentifier(displayEmail) || findWorkspaceUserByIdentifier(canonicalEmail);
  if (existingAlias || existingWs) {
    // No account enumeration: never reveal whether/how the email is
    // registered (no provider list, no hint). Point to login/recovery.
    return res.status(409).json({
      error: "এই ইমেইল দিয়ে নতুন অ্যাকাউন্ট খোলা যাচ্ছে না। আপনার অ্যাকাউন্ট থাকলে লগইন করুন, Google (Gmail) দিয়ে লগইন করুন, অথবা পাসওয়ার্ড ভুলে গেলে রিকভারি ব্যবহার করুন।"
    });
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = hashPasscode(password, salt);
  const userId = crypto.randomUUID();
  const primaryUserId = "ws_" + userId;
  const nowIso = new Date().toISOString();

  const userRecord = {
    id: userId,
    identifier: displayEmail,
    email: displayEmail,
    canonicalEmail,
    name,
    salt,
    passwordHash,
    emailVerified: false,
    mfaEnabled: false,
    mfaSecret: "",
    createdAt: nowIso
  };
  workspaceUsers.set(displayEmail, userRecord);
  saveWorkspaceUsers();

  const aliasRecord = {
    canonicalEmail,
    displayEmail,
    primaryUserId,
    workspaceUserId: userId,
    firebaseUid: "",
    providers: ["password"],
    emailVerified: false,
    mfaEnabled: false,
    mfaSecret: "",
    passkeys: [],
    shopType: "",
    migratedToFirestoreAt: "",
    createdAt: nowIso,
    updatedAt: nowIso
  };
  emailAliases.set(canonicalEmail, aliasRecord);
  saveEmailAliases();
  recordAdminAudit("USER_REGISTERED", displayEmail, `1-to-1 Alias bound (${primaryUserId})`);
  recordSecurityEvent({
    type: "USER_REGISTERED",
    severity: "info",
    category: "auth",
    req,
    actor: displayEmail,
    email: canonicalEmail,
    details: "New workspace account registered"
  });

  const issued = issueWorkspaceSession(req, res, userRecord, aliasRecord, "register");
  res.status(201).json({
    ok: true,
    token: issued.token,
    expiresIn: issued.expiresIn,
    accessExpiresAt: issued.accessExpiresAt,
    user: issued.user,
    alias: {
      canonicalEmail: aliasRecord.canonicalEmail,
      displayEmail: aliasRecord.displayEmail,
      primaryUserId: aliasRecord.primaryUserId,
      providers: aliasRecord.providers,
      emailVerified: aliasRecord.emailVerified
    }
  });
});

app.post("/api/auth/login", express.json({ limit: "16kb" }), (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  if (!verifyBotSubmission(req, res)) return;
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const rawIdentifier = String(b.identifier || b.email || "").trim().toLowerCase().slice(0, 160);
  const password = typeof b.password === "string" ? b.password : "";
  const guardKey = loginGuardKey(req, rawIdentifier);
  const guardState = loginGuard.check(guardKey);
  if (guardState.locked) return sendLoginLocked(res, guardState.retryAfterSec);
  const userRecord = findWorkspaceUserByIdentifier(rawIdentifier);

  if (!userRecord || !password) {
    // Perform dummy scrypt to keep timing uniform against email enumeration
    hashPasscode(password || "dummy-pass-timing", "00112233445566778899aabbccddeeff");
    loginGuard.fail(guardKey);
    trackFailedLogin(req, rawIdentifier);
    return res.status(401).json({ error: "ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।" });
  }

  const candidate = Buffer.from(hashPasscode(password, userRecord.salt), "hex");
  const expected = Buffer.from(userRecord.passwordHash, "hex");
  if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
    loginGuard.fail(guardKey);
    trackFailedLogin(req, rawIdentifier);
    return res.status(401).json({ error: "ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।" });
  }

  const canonical = normalizeEmailAlias(userRecord.canonicalEmail || userRecord.email || userRecord.identifier);
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid("ws_" + userRecord.id);

  if (alias?.mfaEnabled && alias?.mfaSecret) {
    const challengeId = crypto.randomBytes(24).toString("hex");
    mfaChallenges.set(challengeId, {
      challengeId,
      userId: userRecord.id,
      canonicalEmail: alias.canonicalEmail,
      attempts: 0,
      expiresAt: Date.now() + MFA_CHALLENGE_TTL_MS
    });
    return res.json({
      ok: false,
      mfaRequired: true,
      challengeId,
      emailHint: (alias.displayEmail || userRecord.email || "").replace(/^(.{2}).*(@.*)$/, "$1***$2")
    });
  }

  const issued = issueWorkspaceSession(req, res, userRecord, alias, "password");
  res.json({
    ok: true,
    token: issued.token,
    expiresIn: issued.expiresIn,
    accessExpiresAt: issued.accessExpiresAt,
    user: issued.user
  });
});

app.post("/api/auth/login/mfa", express.json({ limit: "16kb" }), (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const challengeId = String(b.challengeId || "").trim();
  const code = String(b.totpCode || b.code || "").trim();
  const challenge = mfaChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt < Date.now()) {
    mfaChallenges.delete(challengeId);
    return res.status(401).json({ error: "MFA সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে আবার লগইন করুন।" });
  }
  const alias = emailAliases.get(challenge.canonicalEmail);
  const userRecord = [...workspaceUsers.values()].find((u) => u.id === challenge.userId);
  if (!alias || !userRecord || !verifyTotpCode(alias.mfaSecret, code)) {
    challenge.attempts = (challenge.attempts || 0) + 1;
    loginGuard.fail(loginGuardKey(req, challenge.canonicalEmail));
    trackFailedLogin(req, challenge.canonicalEmail);
    if (challenge.attempts >= 5) {
      mfaChallenges.delete(challengeId);
      return res.status(429).json({ error: "অনেকবার ভুল কোড দেওয়া হয়েছে। অনুগ্রহ করে আবার লগইন করুন।" });
    }
    return res.status(401).json({ error: "৬ সংখ্যার MFA কোডটি সঠিক নয়।" });
  }
  mfaChallenges.delete(challengeId);
  const issued = issueWorkspaceSession(req, res, userRecord, alias, "password+mfa");
  res.json({ ok: true, token: issued.token, expiresIn: issued.expiresIn, accessExpiresAt: issued.accessExpiresAt, user: issued.user });
});

// App Google-login handoff: the local-first app (http://localhost:<port>)
// cannot run Google sign-in on its own origin, so the user signs in on this
// cloud origin and receives a one-time PKCE-bound code to carry back to the
// app. Codes/tokens are kept in memory only and never logged.
const appLoginCodes = new AppLoginCodeStore();
const APP_LOGIN_ERROR = "Gmail লগইন সম্পন্ন করা যায়নি। আবার চেষ্টা করুন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।";

app.post("/api/auth/app-code", express.json({ limit: "16kb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  const fbUser = await userFromRequest(req);
  if (!fbUser || !fbUser.verified || !fbUser.uid || fbUser.workspaceAuth || !fbUser.email) {
    return res.status(401).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  const challenge = String(req.body?.challenge || "").trim();
  const googleIdToken = String(req.body?.googleIdToken || "").trim();
  if (!isValidChallenge(challenge) || !googleIdToken || googleIdToken.length > 8192) {
    return res.status(400).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  const expectedAud = String(
    process.env.GOOGLE_OAUTH_CLIENT_ID || getFirebaseConfig().oAuthClientId || ""
  ).trim();
  let claims = null;
  try {
    const response = await fetch(
      "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(googleIdToken),
      { signal: AbortSignal.timeout(5000) }
    );
    if (response.ok) claims = await response.json().catch(() => null);
  } catch {}
  if (!validateGoogleIdTokenClaims(claims, { expectedAud, expectedEmail: fbUser.email })) {
    return res.status(401).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  const code = appLoginCodes.issue({ challenge, googleIdToken });
  if (!code) {
    return res.status(429).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  return res.json({ ok: true, code });
});

app.post("/api/auth/app-code/exchange", express.json({ limit: "16kb" }), async (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  const googleIdToken = appLoginCodes.exchange({
    code: String(req.body?.code || ""),
    verifier: String(req.body?.verifier || "")
  });
  if (!googleIdToken) {
    return res.status(401).json({ ok: false, error: APP_LOGIN_ERROR });
  }
  return res.json({ ok: true, googleIdToken });
});

app.post("/api/auth/sync-google", express.json({ limit: "16kb" }), async (req, res) => {
  const fbUser = await userFromRequest(req);
  if (!fbUser || !fbUser.verified || !fbUser.uid || fbUser.workspaceAuth) {
    return res.status(401).json({ error: "Verified Google / Firebase sign-in required." });
  }
  if (fbUser.emailVerified !== true) {
    return res.status(403).json({ error: "ইমেইল যাচাই করা হয়নি। Google অ্যাকাউন্টের ইমেইল verify করে আবার লগইন করুন।" });
  }
  const canonicalEmail = normalizeEmailAlias(fbUser.email);
  if (!canonicalEmail) {
    return res.status(400).json({ error: "Account has no valid email alias." });
  }

  const nowIso = new Date().toISOString();
  let alias = emailAliases.get(canonicalEmail);
  let migratedDocs = [];
  let linkedShopType = "";

  if (!alias) {
    alias = {
      canonicalEmail,
      displayEmail: fbUser.email,
      primaryUserId: fbUser.uid,
      workspaceUserId: "",
      firebaseUid: fbUser.uid,
      providers: ["google"],
      emailVerified: true,
      mfaEnabled: false,
      mfaSecret: "",
      shopType: getLockedShopTypeForUid(fbUser.uid),
      migratedToFirestoreAt: "",
      createdAt: nowIso,
      updatedAt: nowIso
    };
    emailAliases.set(canonicalEmail, alias);
    saveEmailAliases();
  } else {
    if (alias.firebaseUid && alias.firebaseUid !== fbUser.uid) {
      // Prevent conflicting Firebase UID hijack; reconcile to active verified Firebase UID only if unverified previously
      recordAdminAudit("ALIAS_UID_MISMATCH", canonicalEmail, `Existing fb:${alias.firebaseUid} vs ${fbUser.uid}`);
    }
    const prevPrimary = alias.primaryUserId;
    const prevWsUid = alias.workspaceUserId ? "ws_" + alias.workspaceUserId : "";
    alias.firebaseUid = fbUser.uid;
    alias.primaryUserId = fbUser.uid;
    alias.displayEmail = fbUser.email || alias.displayEmail;
    alias.emailVerified = true;
    if (!alias.providers.includes("google")) alias.providers.push("google");

    for (const sourceUid of new Set([prevPrimary, prevWsUid].filter((x) => x && x !== fbUser.uid))) {
      const m = migrateUidDataToTarget(sourceUid, fbUser.uid);
      if (m.migratedDocs.length) migratedDocs.push(...m.migratedDocs);
      if (m.lockedShopType && !linkedShopType) linkedShopType = m.lockedShopType;
    }
    if (!linkedShopType) {
      linkedShopType = getLockedShopTypeForUid(fbUser.uid) || alias.shopType || "";
    }
    if (linkedShopType) alias.shopType = linkedShopType;
    alias.updatedAt = nowIso;
    saveEmailAliases();
  }

  if (!linkedShopType) {
    linkedShopType = getLockedShopTypeForUid(fbUser.uid) || alias.shopType || "";
  }

  // Verified Google sign-in also establishes the HttpOnly workspace
  // session cookie, so protected Online Tools routes can be guarded
  // server-side (Firebase auth alone is invisible to Express).
  issueWorkspaceSession(req, res, {
    id: alias.workspaceUserId || fbUser.uid,
    identifier: fbUser.email,
    email: fbUser.email,
    name: fbUser.name || fbUser.email
  }, alias, "google");
  res.json({
    ok: true,
    alias: {
      canonicalEmail: alias.canonicalEmail,
      displayEmail: alias.displayEmail,
      primaryUserId: alias.primaryUserId,
      providers: alias.providers,
      emailVerified: alias.emailVerified,
      mfaEnabled: Boolean(alias.mfaEnabled),
      shopType: linkedShopType
    },
    linkedShopType,
    migratedDocs
  });
});

app.post("/api/auth/sync-google/ack", express.json({ limit: "16kb" }), async (req, res) => {
  const fbUser = await userFromRequest(req);
  if (!fbUser || !fbUser.verified || !fbUser.uid) {
    return res.status(401).json({ error: "Verified sign-in required." });
  }
  const canonicalEmail = normalizeEmailAlias(fbUser.email);
  const alias = canonicalEmail ? emailAliases.get(canonicalEmail) : null;
  if (alias) {
    alias.migratedToFirestoreAt = new Date().toISOString();
    if (["studio", "grocery"].includes(req.body?.shopType) && !alias.shopType) {
      alias.shopType = req.body.shopType;
    }
    alias.updatedAt = new Date().toISOString();
    saveEmailAliases();
  }
  res.json({ ok: true });
});

async function sendTransactionalEmail({ to, subject, text, html }) {
  const apiKey = String(process.env.RESEND_API_KEY || "").trim();
  const from = String(process.env.EMAIL_FROM || "").trim() || "Sera Business Hub <onboarding@resend.dev>";
  if (!apiKey || !to) return { sent: false, reason: "not_configured" };
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ from, to: [to], subject, text, html })
    });
    if (!resp.ok) {
      return { sent: false, reason: `http_${resp.status}` };
    }
    return { sent: true };
  } catch {
    return { sent: false, reason: "network_error" };
  }
}

app.post("/api/auth/recover", express.json({ limit: "16kb" }), async (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  if (!verifyBotSubmission(req, res)) return;
  const rawEmail = String(req.body?.email || req.body?.identifier || "").trim();
  const canonical = normalizeEmailAlias(rawEmail);
  // Anti-enumeration: identical generic success response whether account exists or not
  if (canonical) {
    const alias = emailAliases.get(canonical);
    if (alias && alias.workspaceUserId) {
      for (const [k, v] of recoveryTokens.entries()) {
        if (v.canonicalEmail === canonical) recoveryTokens.delete(k);
      }
      const rawCode = crypto.randomBytes(5).toString("hex").toUpperCase();
      const tokenHash = hashTokenSha256(`${canonical}:${rawCode}`);
      recoveryTokens.set(tokenHash, {
        canonicalEmail: canonical,
        expiresAt: Date.now() + RECOVERY_TOKEN_TTL_MS
      });
      await sendTransactionalEmail({
        to: alias.displayEmail || canonical,
        subject: "Sera Business Hub - Account Recovery Code",
        text: `Your single-use password recovery code is: ${rawCode} (valid for 15 minutes).`
      });
      recordAdminAudit("ACCOUNT_RECOVERY_REQUEST", canonical, "Issued single-use 15m recovery code (server-side)");
      recordSecurityEvent({
        type: "RECOVERY_CODE_ISSUED",
        severity: "info",
        category: "auth",
        req,
        actor: canonical,
        email: canonical,
        details: "Single-use 15m password recovery code issued"
      });
      const maskedEmail = canonical.replace(/^(.{2}).*(@.*)$/, "$1***$2");
      console.info(`[Recovery] 15-min single-use recovery code generated for ${maskedEmail}`);
    }
  }
  res.json({
    ok: true,
    message: "যদি এই ইমেইলটির সাথে কোনো অ্যাকাউন্ট যুক্ত থাকে, তবে অ্যাকাউন্ট রিকভারি প্রক্রিয়া শুরু করা হয়েছে। Google দিয়ে খোলা অ্যাকাউন্ট হলে 'Google (Gmail) দিয়ে লগইন' ব্যবহার করুন অথবা রিকভারি কোড দিয়ে নতুন পাসওয়ার্ড সেট করুন।"
  });
});

app.post("/api/auth/reset-password", express.json({ limit: "16kb" }), (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const canonical = normalizeEmailAlias(b.email || b.identifier || "");
  const code = String(b.recoveryCode || b.code || "").trim().toUpperCase();
  const newPassword = typeof b.newPassword === "string" ? b.newPassword : "";
  const pwCheck = validateNewPassword(newPassword, { email: canonical });
  if (!canonical || !code || !pwCheck.ok) {
    return res.status(400).json({ error: !canonical || !code ? "সঠিক ইমেইল ও রিকভারি কোড দিন।" : pwCheck.error });
  }
  const resetGuardKey = loginGuardKey(req, canonical);
  const resetGuardState = loginGuard.check(resetGuardKey);
  if (resetGuardState.locked) return sendLoginLocked(res, resetGuardState.retryAfterSec);
  const tokenHash = hashTokenSha256(`${canonical}:${code}`);
  const tokenRec = recoveryTokens.get(tokenHash);
  if (!tokenRec || tokenRec.expiresAt < Date.now() || tokenRec.canonicalEmail !== canonical) {
    loginGuard.fail(resetGuardKey);
    recoveryTokens.delete(tokenHash);
    return res.status(401).json({ error: "রিকভারি কোডটি ভুল অথবা মেয়াদ শেষ হয়ে গেছে।" });
  }
  recoveryTokens.delete(tokenHash);

  const alias = emailAliases.get(canonical);
  const userRecord = alias?.workspaceUserId
    ? [...workspaceUsers.values()].find((u) => u.id === alias.workspaceUserId)
    : null;
  if (!alias || !userRecord) {
    return res.status(400).json({ error: "এই অ্যাকাউন্টে পাসওয়ার্ড রিসেট সক্রিয় নয়। অনুগ্রহ করে Google দিয়ে লগইন করুন।" });
  }

  const salt = crypto.randomBytes(16).toString("hex");
  userRecord.salt = salt;
  userRecord.passwordHash = hashPasscode(newPassword, salt);
  saveWorkspaceUsers();

  // Invalidate previous active sessions for security (session rotation)
  for (const [th, sess] of workspaceSessions.entries()) {
    if (sess.userId === userRecord.id) workspaceSessions.delete(th);
  }
  saveWorkspaceSessions();
  recordAdminAudit("PASSWORD_RESET", canonical, "Password reset using recovery code");
  recordSecurityEvent({
    type: "PASSWORD_RESET",
    severity: "warning",
    category: "auth",
    req,
    actor: canonical,
    email: canonical,
    details: "Password reset completed and prior sessions rotated"
  });

  const issued = issueWorkspaceSession(req, res, userRecord, alias, "recovery");
  res.json({ ok: true, token: issued.token, expiresIn: issued.expiresIn, accessExpiresAt: issued.accessExpiresAt, user: issued.user });
});

app.get("/api/auth/account-security", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Sign in required." });
  }
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  const passkeys = Array.isArray(alias?.passkeys)
    ? alias.passkeys.map((p) => ({
        id: p.id,
        name: p.name || "Passkey",
        alg: p.alg,
        createdAt: p.createdAt,
        lastUsedAt: p.lastUsedAt || 0
      }))
    : [];
  const dayAgo = Date.now() - DAY_MS;
  const failedLoginAlerts24h = canonical
    ? securityState.events.filter(
        (ev) => ev.email === canonical && (ev.type === "FAILED_LOGIN" || ev.type === "FAILED_LOGIN_ALERT") && ev.createdAt >= dayAgo
      ).length
    : 0;
  const emailProviderConfigured = Boolean(String(process.env.RESEND_API_KEY || "").trim());

  if (!alias) {
    return res.json({
      bound: false,
      primaryUserId: user.uid,
      canonicalEmail: canonical,
      displayEmail: user.email || "",
      emailVerified: Boolean(user.emailVerified),
      providers: user.workspaceAuth ? ["password"] : ["google"],
      hasPassword: Boolean(user.workspaceAuth),
      mfaEnabled: false,
      passkeys,
      failedLoginAlerts24h,
      emailProviderConfigured,
      shopType: getLockedShopTypeForUid(user.uid)
    });
  }
  res.json({
    bound: true,
    primaryUserId: alias.primaryUserId,
    canonicalEmail: alias.canonicalEmail,
    displayEmail: alias.displayEmail,
    emailVerified: Boolean(alias.emailVerified),
    providers: alias.providers,
    hasPassword: Boolean(alias.workspaceUserId),
    mfaEnabled: Boolean(alias.mfaEnabled),
    passkeys,
    failedLoginAlerts24h,
    emailProviderConfigured,
    shopType: alias.shopType || getLockedShopTypeForUid(user.uid)
  });
});

app.post("/api/auth/set-password", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Sign in required." });
  }
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const pwCheck = validateNewPassword(newPassword, { email: canonical });
  if (!pwCheck.ok) {
    return res.status(400).json({ error: pwCheck.error });
  }
  if (!canonical) {
    return res.status(400).json({ error: "অ্যাকাউন্টের সাথে বৈধ ইমেইল যুক্ত নেই।" });
  }
  let alias = emailAliases.get(canonical) || findAliasByAnyUid(user.uid);
  const nowIso = new Date().toISOString();
  if (!alias) {
    alias = {
      canonicalEmail: canonical,
      displayEmail: String(user.email || canonical).toLowerCase(),
      primaryUserId: user.uid,
      workspaceUserId: "",
      firebaseUid: user.verified ? user.uid : "",
      providers: user.verified ? ["google"] : [],
      emailVerified: Boolean(user.emailVerified),
      mfaEnabled: false,
      mfaSecret: "",
      shopType: getLockedShopTypeForUid(user.uid),
      migratedToFirestoreAt: "",
      createdAt: nowIso,
      updatedAt: nowIso
    };
    emailAliases.set(canonical, alias);
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = hashPasscode(newPassword, salt);
  let wsUser = alias.workspaceUserId
    ? [...workspaceUsers.values()].find((u) => u.id === alias.workspaceUserId)
    : null;
  if (!wsUser) {
    const wsId = crypto.randomUUID();
    wsUser = {
      id: wsId,
      identifier: alias.displayEmail,
      email: alias.displayEmail,
      canonicalEmail: alias.canonicalEmail,
      name: user.name || alias.displayEmail.split("@")[0] || "User",
      salt,
      passwordHash,
      emailVerified: Boolean(alias.emailVerified),
      mfaEnabled: Boolean(alias.mfaEnabled),
      mfaSecret: alias.mfaSecret || "",
      createdAt: nowIso
    };
    workspaceUsers.set(wsUser.identifier, wsUser);
    alias.workspaceUserId = wsId;
  } else {
    wsUser.salt = salt;
    wsUser.passwordHash = passwordHash;
  }
  if (!alias.providers.includes("password")) alias.providers.push("password");
  alias.updatedAt = nowIso;
  saveWorkspaceUsers();
  saveEmailAliases();
  // Password change revokes every other session for this account; the
  // current session (cookie/bearer on this request) stays signed in.
  const currentAccessHash = (() => {
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const token = (bearer && /^[a-f0-9]{64}$/i.test(bearer) ? bearer : "") || parseCookies(req).sera_ws_session || "";
    return token && /^[a-f0-9]{64}$/i.test(token) ? hashTokenSha256(token) : "";
  })();
  let revokedSessions = 0;
  for (const [sid, sess] of workspaceSessions.entries()) {
    if (sess.userId === wsUser.id && sess.accessTokenHash !== currentAccessHash) {
      workspaceSessions.delete(sid);
      revokedSessions += 1;
    }
  }
  if (revokedSessions) saveWorkspaceSessions();
  recordSecurityEvent({
    type: "PASSWORD_CHANGED",
    severity: "warning",
    category: "auth",
    req,
    actor: alias.displayEmail,
    email: canonical,
    details: `Password changed; ${revokedSessions} other session(s) revoked`
  });
  recordAdminAudit("LINK_PASSWORD_AUTH", alias.displayEmail, `Password credential updated on 1-to-1 alias (${alias.primaryUserId})`);
  res.json({ ok: true, providers: alias.providers, hasPassword: true });
});

app.post("/api/auth/mfa/setup", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (!alias) return res.status(400).json({ error: "Valid email alias required for MFA." });
  const pendingSecret = generateBase32Secret(20);
  alias.mfaPendingSecret = pendingSecret;
  alias.updatedAt = new Date().toISOString();
  saveEmailAliases();
  const issuer = encodeURIComponent("Sera Business Hub");
  const label = encodeURIComponent(`Sera Business Hub:${alias.displayEmail}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${pendingSecret}&issuer=${issuer}&digits=6&period=30`;
  res.json({ ok: true, secret: pendingSecret, otpauthUrl });
});

app.post("/api/auth/mfa/enable", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (!alias || !alias.mfaPendingSecret) return res.status(400).json({ error: "Start MFA setup first." });
  const code = String(req.body?.code || "").trim();
  if (!verifyTotpCode(alias.mfaPendingSecret, code)) {
    return res.status(400).json({ error: "Authenticator অ্যাপের ৬ সংখ্যার কোডটি সঠিক নয়।" });
  }
  alias.mfaSecret = alias.mfaPendingSecret;
  alias.mfaEnabled = true;
  delete alias.mfaPendingSecret;
  alias.updatedAt = new Date().toISOString();
  saveEmailAliases();
  recordAdminAudit("MFA_ENABLED", alias.displayEmail, "Enabled 2FA TOTP protection");
  res.json({ ok: true, mfaEnabled: true });
});

app.post("/api/auth/mfa/disable", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (alias?.mfaEnabled && alias?.mfaSecret) {
    // Turning MFA off requires proving possession of the authenticator.
    const code = String(req.body?.code || "").trim();
    if (!verifyTotpCode(alias.mfaSecret, code)) {
      loginGuard.fail(loginGuardKey(req, canonical));
      return res.status(401).json({ error: "MFA বন্ধ করতে Authenticator অ্যাপের ৬ সংখ্যার কোডটি সঠিকভাবে দিন।" });
    }
  }
  if (alias) {
    alias.mfaEnabled = false;
    alias.mfaSecret = "";
    delete alias.mfaPendingSecret;
    alias.updatedAt = new Date().toISOString();
    saveEmailAliases();
    recordAdminAudit("MFA_DISABLED", alias.displayEmail, "Disabled 2FA TOTP protection");
  }
  res.json({ ok: true, mfaEnabled: false });
});

app.post("/api/auth/verify-email/request", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (!alias || !canonical) return res.status(400).json({ error: "Valid email alias required." });
  if (alias.emailVerified) return res.json({ ok: true, alreadyVerified: true });

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashTokenSha256(`${canonical}:${code}`);
  emailVerificationTokens.set(canonical, {
    codeHash,
    expiresAt: Date.now() + EMAIL_VERIFY_TTL_MS,
    attempts: 0
  });
  const delivery = await sendTransactionalEmail({
    to: alias.displayEmail,
    subject: "Verify your Sera Business Hub Email",
    text: `Your 6-digit email verification code is ${code}. It expires in 15 minutes.`
  });
  recordSecurityEvent({
    type: "EMAIL_VERIFY_REQUESTED",
    severity: "info",
    category: "auth",
    req,
    actor: alias.displayEmail,
    email: canonical,
    details: delivery.sent ? "Verification code dispatched via email" : "Verification code generated (email provider not configured)"
  });
  res.json({
    ok: true,
    emailSent: delivery.sent,
    message: delivery.sent
      ? "আপনার ইমেইলে ৬ সংখ্যার ভেরিফিকেশন কোড পাঠানো হয়েছে।"
      : "ভেরিফিকেশন কোড তৈরি হয়েছে। স্বয়ংক্রিয় ইমেইল পাঠাতে সার্ভারে RESEND_API_KEY সেট করুন অথবা Google (Gmail) দিয়ে লগইন করুন।"
  });
});

app.post("/api/auth/verify-email/confirm", express.json({ limit: "16kb" }), async (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAuthRateLimit(req)) return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  const code = String(req.body?.code || "").trim();
  const pending = canonical ? emailVerificationTokens.get(canonical) : null;
  if (!alias || !pending || pending.expiresAt < Date.now()) {
    if (canonical) emailVerificationTokens.delete(canonical);
    return res.status(400).json({ error: "ভেরিফিকেশন কোডের মেয়াদ শেষ হয়েছে। নতুন কোড চান।" });
  }
  const candBuf = Buffer.from(hashTokenSha256(`${canonical}:${code}`), "hex");
  const expBuf = Buffer.from(pending.codeHash, "hex");
  if (!/^\d{6}$/.test(code) || candBuf.length !== expBuf.length || !crypto.timingSafeEqual(candBuf, expBuf)) {
    pending.attempts += 1;
    if (pending.attempts >= 5) emailVerificationTokens.delete(canonical);
    return res.status(401).json({ error: "৬ সংখ্যার ভেরিফিকেশন কোডটি সঠিক নয়।" });
  }
  emailVerificationTokens.delete(canonical);
  alias.emailVerified = true;
  alias.updatedAt = new Date().toISOString();
  saveEmailAliases();
  if (alias.workspaceUserId) {
    const wsUser = [...workspaceUsers.values()].find((u) => u.id === alias.workspaceUserId);
    if (wsUser) {
      wsUser.emailVerified = true;
      saveWorkspaceUsers();
    }
  }
  recordSecurityEvent({
    type: "EMAIL_VERIFIED",
    severity: "info",
    category: "auth",
    req,
    actor: alias.displayEmail,
    email: canonical,
    details: "Email address verified successfully"
  });
  res.json({ ok: true, emailVerified: true });
});

function getWebAuthnRpId(req) {
  const host = getValidatedHost(req).toLowerCase();
  return host.replace(/^\[|\]$/g, "").replace(/:\d+$/, "") || "localhost";
}

app.post("/api/auth/passkey/register-options", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (!alias || !canonical) return res.status(400).json({ error: "Valid email alias required for Passkey." });

  const challenge = crypto.randomBytes(32).toString("base64url");
  const challengeId = crypto.randomBytes(16).toString("hex");
  const rpId = getWebAuthnRpId(req);
  webauthnChallenges.set(challengeId, {
    type: "register",
    challenge,
    rpId,
    canonicalEmail: canonical,
    expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS
  });
  res.json({
    ok: true,
    challengeId,
    options: {
      challenge,
      rp: { name: "Sera Business Hub", id: rpId },
      user: {
        id: Buffer.from(alias.primaryUserId, "utf8").toString("base64url"),
        name: alias.displayEmail,
        displayName: user.name || alias.displayEmail
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 }
      ],
      timeout: 60000,
      attestation: "none",
      excludeCredentials: (alias.passkeys || []).map((p) => ({
        type: "public-key",
        id: p.credentialIdB64Url
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred"
      }
    }
  });
});

app.post("/api/auth/passkey/register-verify", express.json({ limit: "32kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const rec = webauthnChallenges.get(String(b.challengeId || ""));
  if (!rec || rec.type !== "register" || rec.expiresAt < Date.now()) {
    webauthnChallenges.delete(String(b.challengeId || ""));
    return res.status(400).json({ error: "Passkey registration challenge expired." });
  }
  webauthnChallenges.delete(String(b.challengeId || ""));
  const alias = emailAliases.get(rec.canonicalEmail);
  if (!alias) return res.status(404).json({ error: "Account alias not found." });

  try {
    const clientDataBuf = Buffer.from(String(b.clientDataJSON || ""), "base64url");
    const clientData = JSON.parse(clientDataBuf.toString("utf8"));
    if (clientData.type !== "webauthn.create" || clientData.challenge !== rec.challenge) {
      return res.status(400).json({ error: "Passkey challenge mismatch." });
    }
    const originHost = new URL(clientData.origin).hostname.toLowerCase();
    if (originHost !== rec.rpId) {
      return res.status(400).json({ error: "Passkey origin mismatch." });
    }
    const attestationBuf = Buffer.from(String(b.attestationObject || ""), "base64url");
    const decoded = decodeCborValue(attestationBuf);
    const authData = decoded.value instanceof Map ? decoded.value.get("authData") : null;
    const parsed = parseAttestedAuthData(authData);
    const expectedRpHash = crypto.createHash("sha256").update(rec.rpId).digest();
    if (!parsed.rpIdHash.equals(expectedRpHash)) {
      return res.status(400).json({ error: "Passkey RP ID verification failed." });
    }
    const credIdB64 = parsed.credentialId.toString("base64url");
    alias.passkeys = Array.isArray(alias.passkeys) ? alias.passkeys : [];
    if (!alias.passkeys.some((p) => p.credentialIdB64Url === credIdB64)) {
      alias.passkeys.push({
        id: crypto.randomUUID(),
        name: String(b.name || "").trim().slice(0, 60) || `Passkey ${alias.passkeys.length + 1}`,
        credentialIdB64Url: credIdB64,
        spkiPem: parsed.spkiPem,
        alg: parsed.alg,
        signCount: parsed.signCount,
        createdAt: Date.now(),
        lastUsedAt: 0
      });
    }
    alias.updatedAt = new Date().toISOString();
    saveEmailAliases();
    recordSecurityEvent({
      type: "PASSKEY_REGISTERED",
      severity: "info",
      category: "auth",
      req,
      actor: alias.displayEmail,
      email: alias.canonicalEmail,
      details: "Registered hardware/device Passkey (WebAuthn)"
    });
    res.status(201).json({ ok: true, count: alias.passkeys.length });
  } catch (err) {
    return res.status(400).json({ error: err?.message || "Invalid Passkey registration payload." });
  }
});

app.post("/api/auth/passkey/login-options", express.json({ limit: "16kb" }), (req, res) => {
  if (!enforceStructuredWaf(req, res)) return;
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const canonical = normalizeEmailAlias(req.body?.email || req.body?.identifier || "");
  const alias = canonical ? emailAliases.get(canonical) : null;
  const challenge = crypto.randomBytes(32).toString("base64url");
  const challengeId = crypto.randomBytes(16).toString("hex");
  const rpId = getWebAuthnRpId(req);
  const allowCredentials = Array.isArray(alias?.passkeys)
    ? alias.passkeys.map((p) => ({ type: "public-key", id: p.credentialIdB64Url }))
    : [];
  webauthnChallenges.set(challengeId, {
    type: "login",
    challenge,
    rpId,
    canonicalEmail: canonical,
    expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS
  });
  res.json({
    ok: true,
    challengeId,
    options: {
      challenge,
      rpId,
      timeout: 60000,
      userVerification: "preferred",
      allowCredentials
    }
  });
});

app.post("/api/auth/passkey/login-verify", express.json({ limit: "32kb" }), (req, res) => {
  if (!checkAuthRateLimit(req)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const rec = webauthnChallenges.get(String(b.challengeId || ""));
  if (!rec || rec.type !== "login" || rec.expiresAt < Date.now()) {
    webauthnChallenges.delete(String(b.challengeId || ""));
    return res.status(401).json({ error: "Passkey login challenge expired." });
  }
  webauthnChallenges.delete(String(b.challengeId || ""));

  const credId = String(b.id || b.rawId || "").trim();
  let matchedAlias = null;
  let matchedKey = null;
  const searchList = rec.canonicalEmail && emailAliases.get(rec.canonicalEmail)
    ? [emailAliases.get(rec.canonicalEmail)]
    : [...emailAliases.values()];
  for (const a of searchList) {
    if (!a || !Array.isArray(a.passkeys)) continue;
    const pk = a.passkeys.find((k) => k.credentialIdB64Url === credId);
    if (pk) {
      matchedAlias = a;
      matchedKey = pk;
      break;
    }
  }
  if (!matchedAlias || !matchedKey) {
    trackFailedLogin(req, rec.canonicalEmail || "passkey");
    return res.status(401).json({ error: "এই Passkey-টি নিবন্ধিত নয়।" });
  }

  try {
    const clientDataBuf = Buffer.from(String(b.clientDataJSON || ""), "base64url");
    const clientData = JSON.parse(clientDataBuf.toString("utf8"));
    if (clientData.type !== "webauthn.get" || clientData.challenge !== rec.challenge) {
      return res.status(401).json({ error: "Passkey challenge mismatch." });
    }
    const originHost = new URL(clientData.origin).hostname.toLowerCase();
    if (originHost !== rec.rpId) {
      return res.status(401).json({ error: "Passkey origin mismatch." });
    }
    const authData = Buffer.from(String(b.authenticatorData || ""), "base64url");
    if (authData.length < 37) return res.status(401).json({ error: "Invalid authenticator data." });
    const expectedRpHash = crypto.createHash("sha256").update(rec.rpId).digest();
    if (!authData.subarray(0, 32).equals(expectedRpHash)) {
      return res.status(401).json({ error: "Passkey RP ID mismatch." });
    }
    const clientHash = crypto.createHash("sha256").update(clientDataBuf).digest();
    const signedData = Buffer.concat([authData, clientHash]);
    const sigBuf = Buffer.from(String(b.signature || ""), "base64url");
    const verified = crypto.verify("sha256", signedData, matchedKey.spkiPem, sigBuf);
    if (!verified) {
      trackFailedLogin(req, matchedAlias.canonicalEmail);
      return res.status(401).json({ error: "Passkey cryptographic signature invalid." });
    }
    const signCount = authData.readUInt32BE(33);
    if (matchedKey.signCount > 0 && signCount > 0 && signCount <= matchedKey.signCount) {
      recordSecurityEvent({
        type: "PASSKEY_CLONE_WARNING",
        severity: "critical",
        category: "threat",
        req,
        actor: matchedAlias.displayEmail,
        email: matchedAlias.canonicalEmail,
        details: "Passkey signCount did not increment"
      });
    }
    matchedKey.signCount = Math.max(matchedKey.signCount || 0, signCount);
    matchedKey.lastUsedAt = Date.now();
    saveEmailAliases();

    let userRecord = matchedAlias.workspaceUserId
      ? [...workspaceUsers.values()].find((u) => u.id === matchedAlias.workspaceUserId)
      : null;
    if (!userRecord) {
      userRecord = {
        id: matchedAlias.workspaceUserId || matchedAlias.primaryUserId.replace(/^ws_/, ""),
        identifier: matchedAlias.displayEmail,
        email: matchedAlias.displayEmail,
        canonicalEmail: matchedAlias.canonicalEmail,
        name: matchedAlias.displayEmail.split("@")[0] || "User"
      };
    }
    const issued = issueWorkspaceSession(req, res, userRecord, matchedAlias, "passkey");
    res.json({ ok: true, token: issued.token, expiresIn: issued.expiresIn, accessExpiresAt: issued.accessExpiresAt, user: issued.user });
  } catch {
    trackFailedLogin(req, matchedAlias.canonicalEmail);
    return res.status(401).json({ error: "Passkey verification failed." });
  }
});

app.delete("/api/auth/passkey/:id", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Sign in required." });
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const alias = (canonical && emailAliases.get(canonical)) || findAliasByAnyUid(user.uid);
  if (!alias) return res.status(404).json({ error: "Account not found." });
  const targetId = String(req.params.id || "").trim();
  const before = (alias.passkeys || []).length;
  alias.passkeys = (alias.passkeys || []).filter((p) => p.id !== targetId);
  if (alias.passkeys.length !== before) {
    alias.updatedAt = new Date().toISOString();
    saveEmailAliases();
  }
  res.json({ ok: true, count: alias.passkeys.length });
});

app.get("/api/auth/security-events", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Sign in required." });
  }
  const canonical = normalizeEmailAlias(user.canonicalEmail || user.email || "");
  const events = canonical
    ? securityState.events
        .filter((e) => e.email === canonical)
        .slice(0, 25)
        .map(({ id, type, severity, ip, details, createdAt }) => {
          const m = String(ip || "").match(/^(\d+)\.(\d+)\./);
          return { id, type, severity, ipMasked: m ? `${m[1]}.${m[2]}.•••.•••` : (ip ? "•••" : ""), details: String(details || "").replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "•••"), createdAt };
        })
    : [];
  const failedAlerts = events.filter((e) => e.type === "FAILED_LOGIN_ALERT" || (e.type === "FAILED_LOGIN" && e.createdAt >= Date.now() - DAY_MS)).length;
  res.json({ ok: true, events, failedAlerts });
});

app.post("/api/auth/refresh", (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (!verifyCookieOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }
  if (!checkRateLimitBucket(refreshRateLimits, req, 60, 5 * 60 * 1000)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const cookies = parseCookies(req);
  const refreshToken = String(cookies.sera_ws_refresh || "").trim();
  const lookup = findSessionByRefreshToken(refreshToken);
  if (!lookup) {
    clearWorkspaceSessionCookie(req, res);
    return res.status(401).json({ error: "সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে আবার লগইন করুন।" });
  }
  const { session, reuseDetected } = lookup;
  if (reuseDetected) {
    workspaceSessions.delete(session.sessionId);
    saveWorkspaceSessions();
    recordAdminAudit("REFRESH_REUSE_REVOKED", session.email || session.userId, `Revoked session family ${session.sessionId}`);
    clearWorkspaceSessionCookie(req, res);
    return res.status(401).json({
      error: "নিরাপত্তার কারণে সেশনটি বাতিল করা হয়েছে। অনুগ্রহ করে আবার লগইন করুন।",
      sessionRevoked: true
    });
  }

  const now = Date.now();
  const nextAccessToken = crypto.randomBytes(32).toString("hex");
  const nextRefreshToken = crypto.randomBytes(32).toString("hex");
  const prevHistory = Array.isArray(session.previousRefreshHashes) ? session.previousRefreshHashes : [];
  if (session.refreshTokenHash) prevHistory.push(session.refreshTokenHash);
  session.previousRefreshHashes = prevHistory.slice(-25);
  session.accessTokenHash = hashTokenSha256(nextAccessToken);
  session.accessExpiresAt = now + WORKSPACE_ACCESS_TTL_MS;
  session.refreshTokenHash = hashTokenSha256(nextRefreshToken);
  session.rotationCount = (Number(session.rotationCount) || 0) + 1;
  session.lastRotatedAt = now;
  saveWorkspaceSessions();

  setWorkspaceAuthCookies(req, res, nextAccessToken, nextRefreshToken, session.expiresAt);
  const wsUser = formatWorkspaceUserPayload(session);
  res.json({
    ok: true,
    token: nextAccessToken,
    expiresIn: Math.floor(WORKSPACE_ACCESS_TTL_MS / 1000),
    accessExpiresAt: session.accessExpiresAt,
    rotationCount: session.rotationCount,
    user: {
      uid: wsUser.uid,
      workspaceUid: wsUser.workspaceUid,
      email: wsUser.email || wsUser.identifier,
      canonicalEmail: wsUser.canonicalEmail,
      emailVerified: wsUser.emailVerified,
      displayName: wsUser.name,
      workspaceAuth: true
    }
  });
});

app.get("/api/auth/me", (req, res) => {
  res.setHeader("cache-control", "no-store");
  const cookies = parseCookies(req);
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const token = (bearer && /^[a-f0-9]{64}$/i.test(bearer) ? bearer : "") || cookies.sera_ws_session || "";
  const wsUser = resolveWorkspaceSession(token);
  if (!wsUser) {
    const refreshLookup = findSessionByRefreshToken(cookies.sera_ws_refresh || "");
    const refreshAvailable = Boolean(refreshLookup && !refreshLookup.reuseDetected);
    return res.json({ authenticated: false, refreshAvailable, user: null });
  }
  res.json({
    authenticated: true,
    accessExpiresAt: wsUser.accessExpiresAt,
    user: {
      uid: wsUser.uid,
      workspaceUid: wsUser.workspaceUid,
      email: wsUser.email || wsUser.identifier,
      canonicalEmail: wsUser.canonicalEmail,
      emailVerified: wsUser.emailVerified,
      displayName: wsUser.name,
      workspaceAuth: true
    }
  });
});

app.post("/api/auth/logout", (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const cookies = parseCookies(req);
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const accessToken = (bearer && /^[a-f0-9]{64}$/i.test(bearer) ? bearer : "") || cookies.sera_ws_session || "";
  const refreshToken = String(cookies.sera_ws_refresh || "").trim();
  let deleted = false;
  if (accessToken && /^[a-f0-9]{64}$/i.test(accessToken)) {
    const ah = hashTokenSha256(accessToken);
    for (const [sid, sess] of workspaceSessions.entries()) {
      if (sess.accessTokenHash === ah) {
        workspaceSessions.delete(sid);
        deleted = true;
      }
    }
  }
  if (refreshToken && /^[a-f0-9]{64}$/i.test(refreshToken)) {
    const rh = hashTokenSha256(refreshToken);
    for (const [sid, sess] of workspaceSessions.entries()) {
      if (sess.refreshTokenHash === rh || (Array.isArray(sess.previousRefreshHashes) && sess.previousRefreshHashes.includes(rh))) {
        workspaceSessions.delete(sid);
        deleted = true;
      }
    }
  }
  if (deleted) saveWorkspaceSessions();
  clearWorkspaceSessionCookie(req, res);
  res.json({ ok: true });
});

// Subscription: 7-day trial, then ৳200/month or ৳2,000/year via bKash Send Money.
// User submits sender number + TrxID; admin approves/rejects (manual).
app.get("/api/subscription/status", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const adminActor = await resolveAdminActor(req);
  const user = await userFromRequest(req);
  const sub = await getSubscriptionForRequest(req, user, Boolean(adminActor));
  res.json({ subscription: sub });
});

app.post("/api/subscription/pay", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkRateLimitBucket(subPayRateLimits, req, 15, 5 * 60 * 1000)) {
    return res.status(429).json({ error: "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।" });
  }
  const user = await userFromRequest(req);
  if (!user || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "পেমেন্ট জমা দিতে আগে লগইন করুন।" });
  }
  const plan = await refreshSubscriptionPlan();
  const v = subCore.validatePaymentInput(req.body || {}, plan);
  if (v.error) return res.status(400).json({ error: v.error });
  const now = Date.now();
  const payment = {
    uid: user.uid, email: String(user.email || ""), name: String(user.name || ""),
    method: "bkash", senderPhone: v.senderPhone, trxId: v.trxId,
    amount: v.amount, months: v.months, planType: v.planType, status: "pending",
    paidUntil: 0, createdAt: now, updatedAt: now, reviewedAt: 0
  };
  let docId = crypto.createHash("sha256").update("bkash:" + v.trxId).digest("hex");
  const token = bearerToken(req);
  let stored = null;
  if (token && !user.workspaceAuth) {
    try {
      await getSubscriptionForRequest(req, user, false); // ensure trial account doc exists
      const mine = await subFirestore().queryByUid("subscriptionPayments", user.uid, token).catch(() => []);
      const sameTrx = mine.filter((x) => x.trxId === v.trxId);
      if (sameTrx.some((x) => x.status !== "rejected")) {
        return res.status(409).json({ error: "এই Transaction ID আগেই জমা দেওয়া হয়েছে।" });
      }
      if (sameTrx.length) {
        // Rejected before: new attempt doc so resubmission is possible.
        docId = crypto.createHash("sha256").update(`bkash:${v.trxId}:${user.uid}:${sameTrx.length}`).digest("hex");
      }
      stored = await subFirestore().createDoc("subscriptionPayments", docId, payment, token);
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ error: "এই Transaction ID আগেই জমা দেওয়া হয়েছে।" });
      console.warn("subscription payment firestore fallback:", err.message);
    }
  }
  if (!stored) {
    if (subscriptionStore.payments.some((p) => p.trxId === v.trxId && p.status !== "rejected")) {
      return res.status(409).json({ error: "এই Transaction ID আগেই জমা দেওয়া হয়েছে।" });
    }
    stored = { id: docId, ...payment };
    subscriptionStore.payments.unshift(stored);
    subscriptionStore.payments = subscriptionStore.payments.slice(0, 500);
    saveSubscriptionStore();
  }
  recordAdminAudit("SUBSCRIPTION_PAYMENT_PENDING", user.email || user.uid, `BKASH ৳${v.amount} (${v.planType}/${v.months}mo) TrxID:${v.trxId}`);
  const subscription = await getSubscriptionForRequest(req, user, false);
  res.status(201).json({ ok: true, pending: true, payment: stored, subscription, message: "পেমেন্ট জমা হয়েছে। অ্যাডমিন যাচাই করে অনুমোদন দিলে প্রিমিয়াম চালু হবে।" });
});

// bKash & Nagad Verified Agent Number + Real SMS Auto-Forwarder Webhook Sync (/api/wallet/*)
let walletSyncStore = {
  links: Object.create(null),
  pending: [],
  seenTrx: Object.create(null)
};

function loadWalletSyncStore() {
  if (!fs.existsSync(WALLET_SYNC_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(WALLET_SYNC_PATH, "utf8"));
    walletSyncStore = {
      links: toSafeNullDict(raw && raw.links),
      pending: Array.isArray(raw?.pending) ? raw.pending.slice(0, 1000) : [],
      seenTrx: toSafeNullDict(raw && raw.seenTrx)
    };
  } catch (err) {
    console.warn("Could not load wallet sync store:", err.message);
  }
}

function saveWalletSyncStore() {
  atomicWriteJson(WALLET_SYNC_PATH, walletSyncStore);
}

loadWalletSyncStore();

function normalizeBdMobileServer(raw) {
  let d = String(raw || "").replace(/[^\d]/g, "");
  if (d.startsWith("880") && d.length >= 13) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return /^01[3-9]\d{8}$/.test(d) ? d : "";
}

function ensureUserWalletLink(uid) {
  let link = walletSyncStore.links[uid];
  let dirty = false;
  if (!link || typeof link !== "object") {
    link = {
      uid,
      bkashNumber: "",
      bkashVerified: false,
      nagadNumber: "",
      nagadVerified: false,
      webhookToken: crypto.randomBytes(24).toString("hex"),
      updatedAt: Date.now()
    };
    walletSyncStore.links[uid] = link;
    dirty = true;
  } else if (!link.webhookToken) {
    link.webhookToken = crypto.randomBytes(24).toString("hex");
    dirty = true;
  }
  if (dirty) saveWalletSyncStore();
  return link;
}

function buildWalletWebhookUrls(req, token) {
  const proto = isHttpsRequest(req) ? "https" : "http";
  const host = getValidatedHost(req);
  const base = `${proto}://${host}/api/wallet/sms-webhook?token=${encodeURIComponent(token)}`;
  return { bkash: `${base}&provider=bkash`, nagad: `${base}&provider=nagad` };
}

function findWalletLinkByToken(candidateToken) {
  const token = String(candidateToken || "").trim();
  if (!token || token.length < 16) return null;
  const candBuf = Buffer.from(token);
  for (const link of Object.values(walletSyncStore.links)) {
    if (!link || typeof link.webhookToken !== "string") continue;
    const expectedBuf = Buffer.from(link.webhookToken);
    if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(candBuf, expectedBuf)) {
      return link;
    }
  }
  return null;
}

function normalizeDigitsServer(raw) {
  const bn = "০১২৩৪৫৬৭৮৯";
  return String(raw || "").replace(/[০-৯]/g, (ch) => String(bn.indexOf(ch)));
}

function extractPhonesServer(raw) {
  const normalized = normalizeDigitsServer(raw);
  const matches = normalized.match(/(?:\+?88[-\s]?)?01[3-9](?:[-\s]?\d){8}/g) || [];
  const out = [];
  matches.forEach((m) => {
    const clean = normalizeBdMobileServer(m);
    if (clean && !out.includes(clean)) out.push(clean);
  });
  return out;
}

function parseMfsSmsServer(rawSms, { sender = "", receiver = "", link = null, providerHint = "" } = {}) {
  const txt = normalizeDigitsServer(String(rawSms || "").trim());
  if (!txt || txt.length < 10) return null;
  const lower = txt.toLowerCase();
  const senderLower = String(sender || "").toLowerCase();
  const recvNorm = normalizeBdMobileServer(normalizeDigitsServer(receiver));

  // Provider routing: explicit brand (sender 16167/16247 or brand word) wins;
  // then the webhook URL's provider hint / receiving SIM; "TrxID"/"TxnId"
  // spelling alone must not reroute a Nagad SMS to bKash (or vice versa).
  const hint = providerHint === "nagad" || providerHint === "bkash" ? providerHint : "";
  // Anchor short-codes: a customer phone containing 16167/16247 must
  // never reroute the SMS. Strip phone numbers before brand scan.
  const senderDigits = senderLower.replace(/\D/g, "");
  const senderBrand = senderDigits === "16167" || /\bnagad\b|নগদ/i.test(senderLower) ? "nagad"
    : senderDigits === "16247" || /\bbkash\b|বিকাশ/i.test(senderLower) ? "bkash" : "";
  const txtNoPhones = txt.replace(/(?:\+?88[-\s]?)?01[3-9](?:[-\s]?\d){8}/g, " ");
  const textNagad = /\bnagad\b|নগদ|(?<!\d)16167(?!\d)/i.test(txtNoPhones);
  const textBkash = /\bbkash\b|বিকাশ|(?<!\d)16247(?!\d)/i.test(txtNoPhones);
  const recvProvider =
    recvNorm && link?.nagadNumber === recvNorm && link?.bkashNumber !== recvNorm
      ? "nagad"
      : recvNorm && link?.bkashNumber === recvNorm && link?.nagadNumber !== recvNorm
        ? "bkash"
        : "";
  let provider = "";
  // Explicit brand in the message itself wins (mixed batches forwarded
  // under one sender must still route each item correctly).
  if (textNagad && !textBkash) provider = "nagad";
  else if (textBkash && !textNagad) provider = "bkash";
  else if (senderBrand) provider = senderBrand;
  else if (hint) provider = hint;
  else if (recvProvider) provider = recvProvider;
  else if (/txn\s*id/i.test(txt)) provider = "nagad";
  else provider = "bkash";

  const boundNumber = provider === "nagad" ? normalizeBdMobileServer(link?.nagadNumber) : normalizeBdMobileServer(link?.bkashNumber);
  if (recvNorm && boundNumber && recvNorm !== boundNumber) {
    return { rejectedMismatch: true, provider, expected: boundNumber, got: recvNorm };
  }

  let txType = "";
  if (/bill\s*pay|pay\s*bill|bill\s*payment|utility\s*bill|বিল\s*পে|mobile\s*recharge|flexiload|মোবাইল\s*রিচার্জ/i.test(txt)) txType = "bill-pay";
  else if (/cash[\s-]*in|ক্যাশ\s*ইন/i.test(txt)) txType = "cash-in";
  else if (/cash[\s-]*out|ক্যাশ\s*আউট/i.test(txt)) txType = "cash-out";
  else if (/send\s*money|sent\s*(?:tk|bdt|৳)|সেন্ড\s*মানি/i.test(txt)) txType = "send-money";
  else if (/b2b|float|distributor|dealer|transfer\s+(?:of\s+)?(?:tk|bdt|৳)|balance\s+load|agent\s*load/i.test(txt)) txType = "float";
  else if (/payment|received\s*(?:tk|bdt|৳|payment|money)|money\s*received|পেমেন্ট|টাকা\s*পেয়েছেন/i.test(txt)) txType = "payment";
  if (!txType) return null;

  const cutIdx = lower.search(/\b(fee|comm|commission|balance|bal|চার্জ|কমিশন|ব্যালেন্স)\b/);
  const headSlice = cutIdx > 4 ? txt.slice(0, cutIdx) : txt;
  const amtPatternA = /(?:tk\.?|bdt|৳|টাকা)\s*[:.]?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i;
  const amtPatternB = /([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:tk\.?|bdt|৳|টাকা)/i;
  const amtMatch =
    headSlice.match(amtPatternA) ||
    headSlice.match(amtPatternB) ||
    txt.match(amtPatternA) ||
    txt.match(amtPatternB);
  const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, "")) : 0;
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const trxMatch = txt.match(/(?:trx\s*id|txn\s*id|transaction\s*id|ref)\s*[:#-]?\s*([A-Z0-9]{5,24})/i);
  const trxId = trxMatch ? trxMatch[1].toUpperCase() : "";
  const commMatch = txt.match(/(?:comm|commission|কমিশন)\s*[:.]?\s*(?:tk\.?|bdt|৳)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i);
  const commVal = commMatch ? Number(commMatch[1].replace(/,/g, "")) : 0;
  const phoneMatches = extractPhonesServer(txt);
  const customerPhone = phoneMatches.find((p) => p !== boundNumber) || phoneMatches[0] || "";
  const acctMatch = txt.match(/(?:a\/c|account|biller|to)\s*[:#-]?\s*([A-Za-z0-9 ._-]{2,40})/i);
  const acctClean = acctMatch
    ? acctMatch[1].replace(/\b(trx\s*id|txn\s*id|transaction\s*id|ref|fee|comm|commission|balance|bal)\b.*$/i, "").trim()
    : "";
  const acctIsPhone = /^(?:\+?88)?01[3-9]\d{8}\b/.test(acctClean.replace(/[\s-]/g, ""));
  const labelName =
    txType === "bill-pay" && acctClean && !acctIsPhone && /[A-Za-z\u0980-\u09FF]/.test(acctClean)
      ? `Bill: ${acctClean}`
      : customerPhone || `${provider === "nagad" ? "Nagad" : "bKash"} Webhook`;

  const noteParts = [];
  if (boundNumber) noteParts.push(`Agent: ${boundNumber}`);
  if (trxId) noteParts.push(`TrxID: ${trxId}`);
  if (Number.isFinite(commVal) && commVal > 0) noteParts.push(`Comm: ৳${commVal}`);
  noteParts.push("Webhook Auto");

  return {
    provider,
    type: txType,
    amount: Math.round(amount * 100) / 100,
    phone: customerPhone,
    name: labelName.slice(0, 200),
    trxId,
    agentNumber: boundNumber || recvNorm || "",
    note: noteParts.join(" · ").slice(0, 400)
  };
}

function parseMfsSmsBatchServer(rawText, opts = {}) {
  const blocks = String(rawText || "")
    .split(/\n{2,}|(?<=\n)(?=(?:nagad\b|bkash\b|নগদ|বিকাশ|You have received|Cash[\s-]*In|Cash[\s-]*Out|Send Money|Bill Pay|Pay Bill|Payment of|Payment Tk|Money Received|Mobile Recharge|B2B|ক্যাশ\s*ইন|ক্যাশ\s*আউট|সেন্ড\s*মানি|বিল\s*পে))/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);
  const items = [];
  const seen = new Set();
  for (const blk of blocks) {
    const parsed = parseMfsSmsServer(blk, opts);
    if (!parsed) continue;
    if (parsed.rejectedMismatch) { items.skippedMismatch = (items.skippedMismatch || 0) + 1; continue; }
    const sig = parsed.trxId ? `${parsed.provider}:${parsed.trxId}` : `${parsed.provider}:${parsed.type}:${parsed.amount}:${parsed.phone}:${blk.slice(0, 24)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    items.push(parsed);
  }
  return items;
}

app.get("/api/wallet/agent-link", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const user = await userFromRequest(req);
  if (!user || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Please sign in first." });
  }
  const link = ensureUserWalletLink(user.uid);
  const pendingCount = walletSyncStore.pending.filter((item) => item.uid === user.uid).length;
  res.json({
    ok: true,
    link: {
      bkashNumber: link.bkashNumber || "",
      bkashVerified: Boolean(link.bkashVerified),
      nagadNumber: link.nagadNumber || "",
      nagadVerified: Boolean(link.nagadVerified)
    },
    webhookUrls: buildWalletWebhookUrls(req, link.webhookToken),
    pendingCount
  });
});

app.post("/api/wallet/agent-link", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Please sign in first." });
  }
  const link = ensureUserWalletLink(user.uid);
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const provider = String(b.provider || "").trim().toLowerCase();
  const number = normalizeBdMobileServer(b.number);
  if (provider === "bkash") {
    if (b.number && !number) return res.status(400).json({ error: "Invalid bKash mobile number." });
    link.bkashNumber = number;
    link.bkashVerified = false; // client cannot self-assert verification
  } else if (provider === "nagad") {
    if (b.number && !number) return res.status(400).json({ error: "Invalid Nagad mobile number." });
    link.nagadNumber = number;
    link.nagadVerified = false; // client cannot self-assert verification
  }
  if (b.rotateToken) {
    link.webhookToken = crypto.randomBytes(24).toString("hex");
  }
  link.updatedAt = Date.now();
  saveWalletSyncStore();
  res.json({
    ok: true,
    link: {
      bkashNumber: link.bkashNumber || "",
      bkashVerified: Boolean(link.bkashVerified),
      nagadNumber: link.nagadNumber || "",
      nagadVerified: Boolean(link.nagadVerified)
    },
    webhookUrls: buildWalletWebhookUrls(req, link.webhookToken)
  });
});

app.all("/api/wallet/sms-webhook", express.json({ limit: "64kb" }), express.urlencoded({ extended: false, limit: "64kb" }), express.text({ type: ["text/plain", "text/*"], limit: "64kb" }), (req, res) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!checkRateLimitBucket(webhookRateLimits, req, 60, 60 * 1000)) {
    return res.status(429).json({ error: "Too many webhook requests." });
  }
  // SMS Forwarder apps send different shapes: JSON fields, form fields,
  // or the raw SMS as a plain-text body. Accept all of them.
  let b = req.body && typeof req.body === "object" ? req.body : {};
  let plainBody = typeof req.body === "string" ? req.body.trim() : "";
  if (plainBody.startsWith("{")) {
    try { const parsedJson = JSON.parse(plainBody); if (parsedJson && typeof parsedJson === "object") { b = parsedJson; plainBody = ""; } } catch { /* keep plain text */ }
  }
  const q = req.query && typeof req.query === "object" ? req.query : {};
  const token = String(q.token || req.headers["x-webhook-token"] || b.token || "").trim();
  const link = findWalletLinkByToken(token);
  if (!link) {
    return res.status(401).json({ error: "Invalid or missing webhook token." });
  }
  const rawTitle = String(b.title || q.title || b.app || q.app || b.contact || "").trim();
  const rawBody = String(b.message || b.text || b.body || b.msg || b.content || b.sms || b.notification || b.formatted_message || b.smsBody || b.messageBody || q.message || q.text || q.msg || q.sms || plainBody || "").trim();
  const rawSms = rawTitle && rawBody && !rawBody.toLowerCase().includes(rawTitle.toLowerCase()) ? `${rawTitle} ${rawBody}` : rawBody;
  const sender = String(b.from || b.sender || b.address || b.sender_number || b.senderNumber || b.originator || q.from || q.sender || rawTitle || "").trim();
  const receiver = String(b.sim || b.receiver || b.to || b.agentNumber || q.sim || q.receiver || q.to || "").trim();
  if (!rawSms) {
    return res.status(400).json({ error: "SMS text field (message/text/body/msg) is required." });
  }
  const providerHint = String(q.provider || b.provider || "").trim().toLowerCase();
  const parsedItems = parseMfsSmsBatchServer(rawSms, { sender, receiver, link, providerHint });
  if (!parsedItems.length && !parsedItems.skippedMismatch) {
    // Valid token but not a transaction (e.g. the forwarder app's
    // built-in "This is a test message."): acknowledge with 200 so the
    // app shows success and does not retry; nothing is queued.
    return res.status(200).json({
      ok: true,
      queued: 0,
      ignored: true,
      reason: "No bKash/Nagad transaction recognized; message ignored."
    });
  }
  if (!parsedItems.length && parsedItems.skippedMismatch) {
    return res.status(200).json({
      ok: true,
      queued: 0,
      skipped: parsedItems.skippedMismatch,
      reason: "SIM/receiver number does not match the linked agent number."
    });
  }
  const seenList = Array.isArray(walletSyncStore.seenTrx[link.uid]) ? walletSyncStore.seenTrx[link.uid] : [];
  const queuedItems = [];
  let skipped = 0;
  for (const parsed of parsedItems) {
    const trxKey = parsed.trxId ? `${parsed.provider}:${parsed.trxId}` : "";
    if (trxKey && seenList.includes(trxKey)) {
      skipped++;
      continue;
    }
    const record = {
      id: crypto.randomUUID(),
      uid: link.uid,
      provider: parsed.provider,
      type: parsed.type,
      amount: parsed.amount,
      phone: parsed.phone,
      name: parsed.name,
      trxId: parsed.trxId,
      agentNumber: parsed.agentNumber,
      note: parsed.note,
      createdAt: new Date().toISOString()
    };
    walletSyncStore.pending.push(record);
    queuedItems.push(record);
    if (trxKey) seenList.push(trxKey);
  }
  // Expire stale pending items (30 days) and cap per user so one
  // account cannot evict another account's queued SMS.
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  walletSyncStore.pending = walletSyncStore.pending.filter((item) => {
    const t = Date.parse(item.createdAt || "");
    return !Number.isFinite(t) || t >= cutoff;
  });
  const mine = walletSyncStore.pending.filter((item) => item.uid === link.uid);
  if (mine.length > 200) {
    const drop = new Set(mine.slice(0, mine.length - 200).map((i) => i.id));
    walletSyncStore.pending = walletSyncStore.pending.filter((item) => !drop.has(item.id));
  }
  if (queuedItems.length) {
    walletSyncStore.seenTrx[link.uid] = seenList.slice(-2000);
    saveWalletSyncStore();
  }
  res.status(queuedItems.length ? 201 : 200).json({
    ok: true,
    queued: queuedItems.length,
    skipped,
    duplicate: queuedItems.length === 0 && skipped > 0,
    items: queuedItems,
    item: queuedItems[0] || null
  });
});

app.get("/api/wallet/pending", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const user = await userFromRequest(req);
  if (!user || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Please sign in first." });
  }
  const items = walletSyncStore.pending.filter((item) => item.uid === user.uid);
  res.json({ ok: true, items });
});

app.post("/api/wallet/ack", express.json({ limit: "32kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Please sign in first." });
  }
  const ids = new Set(Array.isArray(req.body?.ids) ? req.body.ids.map((x) => String(x || "")) : []);
  if (!ids.size) return res.json({ ok: true, removed: 0 });
  const before = walletSyncStore.pending.length;
  walletSyncStore.pending = walletSyncStore.pending.filter((item) => !(item.uid === user.uid && ids.has(String(item.id || ""))));
  const removed = before - walletSyncStore.pending.length;
  if (removed > 0) saveWalletSyncStore();
  res.json({ ok: true, removed });
});

// Persistent Workspace Business Database API (/api/workspace/*)
function ownsWorkspaceDoc(coll, doc, uid) {
  if (!doc || typeof doc !== "object" || !uid) return false;
  const linked = getLinkedUidsForUid(uid);
  return (coll === "onlineProducts" || coll === "publicShopProfiles") ? linked.has(doc.ownerUid) : linked.has(doc.uid);
}

app.use("/api/workspace", async (req, res, next) => {
  if (req.method === "OPTIONS" || (req.method === "GET" && req.path === "/docs/onlineProducts" && req.query.district && req.query.mine !== "1") || (req.method === "GET" && req.path === "/docs/publicShopProfiles" && req.query.public === "1")) {
    return next();
  }
  const subCheck = await checkUserSubscriptionGate(req);
  if (!subCheck.ok) {
    return res.status(402).json({
      error: "৭ দিনের ফ্রি ট্রায়াল শেষ হয়েছে। ব্যবহার চালিয়ে যেতে বিকাশ বা নগদে ৳২০০ পেমেন্ট করুন।",
      subscriptionRequired: true,
      subscription: subCheck.sub
    });
  }
  next();
});

app.post("/api/workspace/sync-snapshot", express.json({ limit: "6mb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const user = await userFromRequest(req);
  if (!user || !user.verified || !user.uid || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Verified sign-in required." });
  }
  const collections = req.body?.collections && typeof req.body.collections === "object" ? req.body.collections : {};
  let updated = 0;
  for (const [coll, rawDocs] of Object.entries(collections)) {
    if (!WORKSPACE_COLLECTIONS.has(coll) || !Array.isArray(rawDocs)) continue;
    const list = workspaceDb[coll] || (workspaceDb[coll] = []);
    const existingSettings = coll === "businessSettings"
      ? list.find((d) => ownsWorkspaceDoc("businessSettings", d, user.uid))
      : null;
    const lockedShop = existingSettings && ["studio", "grocery"].includes(existingSettings.shopType)
      ? existingSettings.shopType
      : "";
    const filteredOther = list.filter((d) => !ownsWorkspaceDoc(coll, d, user.uid));
    const normalizedDocs = rawDocs
      .filter((d) => d && typeof d === "object" && d.id)
      .slice(0, 1500)
      .map((d) => {
        const clean = sanitizePlainValue(d);
        clean.id = String(clean.id).slice(0, 120);
        if (isForbiddenKey(clean.id)) return null;
        if (coll === "onlineProducts" || coll === "publicShopProfiles") clean.ownerUid = user.uid;
        else clean.uid = user.uid;
        if (coll === "businessSettings" && lockedShop) clean.shopType = lockedShop;
        return clean;
      }).filter(Boolean);
    workspaceDb[coll] = [...filteredOther, ...normalizedDocs];
    updated += normalizedDocs.length;
  }
  if (updated > 0) saveWorkspaceDb();
  const canonical = normalizeEmailAlias(user.email || "");
  if (canonical) {
    const alias = emailAliases.get(canonical);
    const lockedShop = getLockedShopTypeForUid(user.uid);
    if (alias && lockedShop && alias.shopType !== lockedShop) {
      alias.shopType = lockedShop;
      alias.updatedAt = new Date().toISOString();
      saveEmailAliases();
    }
  }
  res.json({ ok: true, updated });
});

app.get("/api/workspace/docs/:coll", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const coll = String(req.params.coll || "");
  if (!WORKSPACE_COLLECTIONS.has(coll)) {
    return res.status(400).json({ error: "Invalid collection." });
  }
  if (coll === "onlineProducts" && req.query.district && req.query.mine !== "1") {
    const district = String(req.query.district || "");
    const allItems = workspaceDb.onlineProducts || [];
    const matched =
      district === "all"
        ? allItems
        : allItems.filter((d) => d.district === district);
    const shopIdByOwner = new Map((workspaceDb.publicShopProfiles || []).filter((d) => d.publicShopId).map((d) => [d.ownerUid, d.publicShopId]));
    const docs = matched.map(({ stock: _hiddenStock, ownerUid: _owner, ...rest }) => ({ ...rest, publicShopId: shopIdByOwner.get(_owner) || "" }));
    return res.json({ docs });
  }
  if (coll === "publicShopProfiles" && req.query.public === "1") {
    const shop = String(req.query.shop || "");
    const allProfiles = workspaceDb.publicShopProfiles || [];
    const matched = shop ? allProfiles.filter((d) => d.publicShopId === shop || d.ownerUid === shop || d.id === shop) : allProfiles;
    // Public response never carries the account UID / document id.
    const docs = matched.map(({ ownerUid: _o, id: _i, uid: _u, ...rest }) => rest);
    return res.json({ docs });
  }
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") {
    return res.status(401).json({ error: "Please sign in first." });
  }
  const docs = (workspaceDb[coll] || []).filter((d) => ownsWorkspaceDoc(coll, d, user.uid));
  res.json({ docs });
});

app.post("/api/workspace/docs/:coll", express.json({ limit: "4mb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!enforceStructuredWaf(req, res)) return;
  const coll = String(req.params.coll || "");
  if (!WORKSPACE_COLLECTIONS.has(coll)) return res.status(400).json({ error: "Invalid collection." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Please sign in first." });

  const body = req.body && typeof req.body === "object" ? sanitizePlainValue(req.body) : {};
  const rawId = typeof body.id === "string" && body.id.trim() ? body.id.trim().slice(0, 120) : crypto.randomUUID();
  const id = isForbiddenKey(rawId) ? crypto.randomUUID() : rawId;
  delete body.id;
  if (coll === "onlineProducts" || coll === "publicShopProfiles") {
    body.ownerUid = user.uid;
  } else {
    body.uid = user.uid;
  }
  if (!body.createdAt) body.createdAt = new Date().toISOString();
  const record = { id, ...body };
  const list = workspaceDb[coll] || (workspaceDb[coll] = []);
  const existingIdx = list.findIndex((d) => d.id === id);
  if (existingIdx >= 0 && !ownsWorkspaceDoc(coll, list[existingIdx], user.uid)) {
    return res.status(409).json({ error: "এই আইডির রেকর্ড অন্য অ্যাকাউন্টে আছে। নতুন আইডি দিয়ে আবার চেষ্টা করুন।" });
  }
  const idx = existingIdx;
  if (coll === "businessSettings") {
    const existingSettings = list.find((d) => ownsWorkspaceDoc("businessSettings", d, user.uid));
    if (existingSettings && (existingSettings.shopType === "studio" || existingSettings.shopType === "grocery")) {
      record.shopType = existingSettings.shopType;
    }
    const alias = findAliasByAnyUid(user.uid);
    if (alias && ["studio", "grocery"].includes(record.shopType) && !alias.shopType) {
      alias.shopType = record.shopType;
      alias.updatedAt = new Date().toISOString();
      saveEmailAliases();
    }
  }
  if (idx >= 0) {
    list[idx] = record;
  } else {
    list.push(record);
  }
  saveWorkspaceDb();
  res.status(201).json({ id, doc: record });
});

app.patch("/api/workspace/docs/:coll/:id", express.json({ limit: "4mb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!enforceStructuredWaf(req, res)) return;
  const coll = String(req.params.coll || "");
  const id = String(req.params.id || "");
  if (!WORKSPACE_COLLECTIONS.has(coll) || !id || isForbiddenKey(id)) return res.status(400).json({ error: "Invalid request." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Please sign in first." });

  const list = workspaceDb[coll] || [];
  const idx = list.findIndex((d) => d.id === id);
  if (idx < 0 || !ownsWorkspaceDoc(coll, list[idx], user.uid)) {
    return res.status(404).json({ error: "Record not found." });
  }
  const patch = req.body && typeof req.body === "object" ? sanitizePlainValue(req.body) : {};
  delete patch.id;
  delete patch.uid;
  delete patch.ownerUid;
  if (coll === "businessSettings" && (list[idx].shopType === "studio" || list[idx].shopType === "grocery")) {
    if (patch.shopType && patch.shopType !== list[idx].shopType) {
      return res.status(403).json({ error: "Shop type is permanent and cannot be changed once selected." });
    }
    patch.shopType = list[idx].shopType;
  }
  list[idx] = { ...list[idx], ...patch };
  saveWorkspaceDb();
  res.json({ id, doc: list[idx] });
});

app.delete("/api/workspace/docs/:coll/:id", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const coll = String(req.params.coll || "");
  const id = String(req.params.id || "");
  if (!WORKSPACE_COLLECTIONS.has(coll) || !id || isForbiddenKey(id)) return res.status(400).json({ error: "Invalid request." });
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Please sign in first." });

  const list = workspaceDb[coll] || [];
  const idx = list.findIndex((d) => d.id === id);
  if (idx < 0 || !ownsWorkspaceDoc(coll, list[idx], user.uid)) {
    return res.status(404).json({ error: "Record not found." });
  }
  if (coll === "onlineProducts") {
    return res.status(403).json({ error: "Published online products cannot be deleted once added." });
  }
  if (coll === "businessSettings" && (list[idx].shopType === "studio" || list[idx].shopType === "grocery")) {
    return res.status(403).json({ error: "Shop type is permanent and cannot be deleted once selected." });
  }
  const [removed] = list.splice(idx, 1);
  if (coll === "schoolDocuments" && removed?.blobId && UUID_RE.test(removed.blobId)) {
    const bp = blobPathForId(removed.blobId);
    if (bp && fs.existsSync(bp)) {
      try { fs.unlinkSync(bp); } catch {}
    }
    if (cloudFiles.delete(removed.blobId)) saveMetadata();
  }
  saveWorkspaceDb();
  res.json({ ok: true });
});

app.post("/api/workspace/batch", express.json({ limit: "6mb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!enforceStructuredWaf(req, res)) return;
  const user = await userFromRequest(req);
  if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Please sign in first." });
  const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
  if (ops.length > 500) return res.status(400).json({ error: "Too many batch operations." });
  const touched = new Set();
  let metaDirty = false;

  for (const op of ops) {
    const coll = String(op?.coll || "");
    const id = String(op?.id || "").trim().slice(0, 120);
    if (!WORKSPACE_COLLECTIONS.has(coll) || !id || isForbiddenKey(id)) continue;
    const list = workspaceDb[coll] || (workspaceDb[coll] = []);
    const idx = list.findIndex((d) => d.id === id);
    if (op.op === "delete") {
      if (coll === "onlineProducts") {
        continue;
      }
      if (idx >= 0 && ownsWorkspaceDoc(coll, list[idx], user.uid)) {
        if (coll === "businessSettings" && (list[idx].shopType === "studio" || list[idx].shopType === "grocery")) {
          continue;
        }
        const [removed] = list.splice(idx, 1);
        if (coll === "schoolDocuments" && removed?.blobId && UUID_RE.test(removed.blobId)) {
          const bp = blobPathForId(removed.blobId);
          if (bp && fs.existsSync(bp)) {
            try { fs.unlinkSync(bp); } catch {}
          }
          if (cloudFiles.delete(removed.blobId)) metaDirty = true;
        }
        touched.add(coll);
      }
    } else if (op.op === "set" && op.data && typeof op.data === "object") {
      const data = sanitizePlainValue(op.data);
      delete data.id;
      if (coll === "onlineProducts" || coll === "publicShopProfiles") data.ownerUid = user.uid;
      else data.uid = user.uid;
      if (coll === "businessSettings") {
        const existingSettings = list.find((d) => ownsWorkspaceDoc("businessSettings", d, user.uid));
        if (existingSettings && (existingSettings.shopType === "studio" || existingSettings.shopType === "grocery")) {
          data.shopType = existingSettings.shopType;
        }
      }
      if (idx >= 0) {
        if (ownsWorkspaceDoc(coll, list[idx], user.uid)) {
          list[idx] = { id, ...data };
          touched.add(coll);
        }
      } else {
        list.push({ id, ...data });
        touched.add(coll);
      }
    }
  }
  if (metaDirty) saveMetadata();
  saveWorkspaceDb();
  res.json({ ok: true, collections: [...touched] });
});

app.post(
  "/api/workspace/upload-doc",
  express.raw({ type: "*/*", limit: "25mb" }),
  async (req, res) => {
    if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
    const user = await userFromRequest(req);
    if (!user || user.uid === "local-workspace") return res.status(401).json({ error: "Please sign in first." });
    if (securityState.lockdownMode && !isAdmin(user)) {
      return res.status(503).json({ error: "Security lockdown mode is active." });
    }
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      return res.status(400).json({ error: "Empty file." });
    }
    const name = cleanName(req.query.name || "document.docx");
    const blobId = crypto.randomUUID();
    const blobPath = blobPathForId(blobId);
    fs.writeFileSync(blobPath, encryptBufferAtRest(body));
    const meta = {
      id: blobId,
      owner_uid: user.uid,
      name,
      mime_type: String(req.headers["content-type"] || "application/octet-stream").slice(0, 120),
      size: body.length,
      parent_id: "__school_docs__",
      encryptedAtRest: Boolean(getDataEncryptionKey()),
      created_at: Date.now()
    };
    cloudFiles.set(blobId, meta);
    saveMetadata();
    res.status(201).json({
      blobId,
      storagePath: `workspaceDocs/${user.uid}/${blobId}_${name}`,
      fileUrl: `/api/cloud/download/${blobId}`
    });
  }
);

// Public site settings read-only endpoint (no secrets)
app.get("/api/site-config", (_req, res) => {
  res.setHeader("cache-control", "public, max-age=60, stale-while-revalidate=300");
  res.json({
    settings: adminStore.settings
  });
});

// Admin Panel API endpoints
app.get("/api/admin/status", async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const auth = await resolveAdminActor(req, { requireStepUp: false });
  const envPasscodeConfigured = Boolean(String(process.env.ADMIN_PASSCODE || ""));
  const isAdminUser = Boolean(auth);
  const authenticated = Boolean(auth && !auth.stepUpRequired);
  res.json({
    isAdminUser,
    authenticated,
    stepUpRequired: Boolean(auth && auth.stepUpRequired),
    hasTotpMfa: Boolean(auth && auth.hasTotpMfa),
    requireAdminMfa: Boolean(adminStore.settings.requireAdminMfa),
    mode: isAdminUser ? auth.mode : null,
    actor: isAdminUser ? auth.actor : "",
    needsSetup: isAdminUser ? !isPasscodeConfigured() : false,
    envPasscodeConfigured: isAdminUser ? envPasscodeConfigured : false,
    firebaseConfigured: Boolean(getFirebaseConfig().apiKey),
    configuredAdminEmail: isAdminUser ? getConfiguredAdminEmail() : ""
  });
});

app.post("/api/admin/setup", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAdminRateLimit(req)) {
    return res.status(429).json({ error: "Too many attempts. Please wait a few minutes." });
  }
  const actorAuth = await resolveAdminActor(req, { requireStepUp: false });
  if (!actorAuth) {
    return res.status(403).json({ error: "Admin Gmail sign-in required." });
  }
  if (isPasscodeConfigured()) {
    return res.status(409).json({ error: "Admin passcode is already configured." });
  }
  const passcode = typeof req.body?.passcode === "string" ? req.body.passcode : "";
  if (passcode.length < 6 || passcode.length > 128) {
    return res.status(400).json({ error: "Passcode must be between 6 and 128 characters." });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  adminStore.passcodeSalt = salt;
  adminStore.passcodeHash = hashPasscode(passcode, salt);
  const token = crypto.randomBytes(32).toString("hex");
  const actor = actorAuth.actor || getConfiguredAdminEmail() || "admin";
  adminSessions.set(token, {
    actor,
    totpVerified: true,
    createdAt: Date.now(),
    expiresAt: Date.now() + ADMIN_SESSION_TTL_MS
  });
  clearAdminRateLimit(req);
  recordAdminAudit("ADMIN_SETUP", actor, "Configured initial admin passcode");
  recordSecurityEvent({ type: "ADMIN_SETUP", severity: "info", category: "admin", req, actor, details: "Initial admin passcode configured" });
  res.status(201).json({ ok: true, token, actor });
});

app.post("/api/admin/login", express.json({ limit: "16kb" }), async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!checkAdminRateLimit(req)) {
    return res.status(429).json({ error: "Too many login attempts. Please wait a few minutes." });
  }
  const actorAuth = await resolveAdminActor(req, { requireStepUp: false });
  if (!actorAuth) {
    return res.status(403).json({ error: "Admin Gmail sign-in required." });
  }
  if (!isPasscodeConfigured()) {
    return res.status(400).json({ error: "Admin passcode has not been set up yet." });
  }
  const passcode = typeof req.body?.passcode === "string" ? req.body.passcode : "";
  if (!verifyPasscodeMatch(passcode)) {
    trackFailedLogin(req, actorAuth.actor);
    return res.status(401).json({ error: "Invalid admin passcode." });
  }
  if (actorAuth.hasTotpMfa) {
    const canonical = normalizeEmailAlias(actorAuth.actor);
    const adminAlias = canonical ? emailAliases.get(canonical) : null;
    const totpCode = String(req.body?.totpCode || "").trim();
    if (!adminAlias || !verifyTotpCode(adminAlias.mfaSecret, totpCode)) {
      trackFailedLogin(req, actorAuth.actor);
      return res.status(401).json({ error: "৬ সংখ্যার Admin Authenticator কোডটি সঠিক নয়।" });
    }
  }
  const token = crypto.randomBytes(32).toString("hex");
  const actor = actorAuth.actor || getConfiguredAdminEmail() || "admin";
  adminSessions.set(token, {
    actor,
    totpVerified: true,
    createdAt: Date.now(),
    expiresAt: Date.now() + ADMIN_SESSION_TTL_MS
  });
  clearAdminRateLimit(req);
  recordAdminAudit("ADMIN_LOGIN", actor, actorAuth.hasTotpMfa ? "Signed in via admin passcode + TOTP MFA" : "Signed in via admin passcode");
  recordSecurityEvent({ type: "ADMIN_LOGIN", severity: "info", category: "admin", req, actor, details: "Admin step-up verification passed" });
  res.json({ ok: true, token, actor });
});

app.post("/api/admin/logout", async (req, res) => {
  if (!verifyCookieOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  const adminToken = String(req.headers["x-admin-token"] || "").trim();
  const auth = await resolveAdminActor(req, { requireStepUp: false });
  if (auth && adminToken) {
    adminSessions.delete(adminToken);
  }
  res.json({ ok: true });
});

async function requireAdminMiddleware(req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD" && !verifyCookieOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }
  const auth = await resolveAdminActor(req, { requireStepUp: true });
  if (!auth) {
    return res.status(403).json({ error: "Admin authentication (or step-up MFA) required." });
  }
  req.adminAuth = auth;
  next();
}

app.get("/api/admin/overview", requireAdminMiddleware, async (req, res) => {
  res.setHeader("cache-control", "no-store");
  purgeExpiredCloudTrash();
  const allFiles = [...cloudFiles.values()];
  const filesList = allFiles.filter((f) => !f.deletedAt);
  const trashedFilesList = allFiles.filter((f) => f.deletedAt);
  const foldersList = [...cloudFolders.values()];
  const sharesList = [...cloudShares.values()].filter((s) => s.expires_at > Date.now());
  const byUser = new Map();
  for (const f of filesList) {
    const entry = byUser.get(f.owner_uid) || {
      owner_uid: f.owner_uid,
      files: 0,
      bytes: 0,
      last_upload: 0
    };
    entry.files += 1;
    entry.bytes += f.size || 0;
    entry.last_upload = Math.max(entry.last_upload, f.created_at || 0);
    byUser.set(f.owner_uid, entry);
  }
  const files = filesList
    .slice()
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 100)
    .map((f) => ({
      id: f.id,
      name: f.name,
      mime_type: f.mime_type,
      size: f.size,
      owner_uid: f.owner_uid,
      created_at: f.created_at,
      encryptedAtRest: Boolean(f.encryptedAtRest),
      shares: sharesList.filter((s) => s.file_id === f.id).length
    }));
  const trashedFiles = trashedFilesList
    .slice()
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
    .slice(0, 100)
    .map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size,
      owner_uid: f.owner_uid,
      deletedAt: f.deletedAt,
      purgeAfter: f.purgeAfter
    }));
  const shares = sharesList
    .slice()
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 50)
    .map((s) => ({
      token: s.token,
      fileId: s.file_id,
      fileName: cloudFiles.get(s.file_id)?.name || "Unknown",
      owner_uid: s.owner_uid,
      expiresAt: s.expires_at
    }));

  res.json({
    settings: adminStore.settings,
    system: {
      geminiConfigured: Boolean(getConfiguredGeminiApiKey()),
      firebaseConfigured: Boolean(getFirebaseConfig().apiKey),
      envPasscodeConfigured: Boolean(String(process.env.ADMIN_PASSCODE || "")),
      encryptionAtRestEnabled: Boolean(getDataEncryptionKey()),
      requireAdminMfa: Boolean(adminStore.settings.requireAdminMfa),
      lockdownMode: Boolean(securityState.lockdownMode),
      uptimeSeconds: Math.floor(process.uptime()),
      metrics: sampleSystemMetrics()
    },
    subscriptions: await (async () => {
      const now = Date.now();
      let fsPayments = [], fsAccounts = [];
      const adminToken = bearerToken(req);
      if (adminToken) {
        try {
          const fsx = subFirestore();
          [fsPayments, fsAccounts] = await Promise.all([
            fsx.listDocs("subscriptionPayments", adminToken, 200).catch(() => []),
            fsx.listDocs("subscriptionAccounts", adminToken, 200).catch(() => [])
          ]);
        } catch {}
      }
      const payById = new Map();
      for (const p of [...fsPayments, ...(subscriptionStore.payments || [])]) if (p && p.id && !payById.has(p.id)) payById.set(p.id, p);
      const allPayments = [...payById.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const acctByUid = new Map();
      for (const a of [...fsAccounts, ...Object.values(subscriptionStore.accounts || {})]) if (a && a.uid && !acctByUid.has(a.uid)) acctByUid.set(a.uid, a);
      const accts = [...acctByUid.values()];
      const activePaidCount = accts.filter((a) => (Number(a?.paidUntil) || 0) > now).length;
      const activeTrialCount = accts.filter((a) => (Number(a?.paidUntil) || 0) <= now && (Number(a?.trialEndsAt) || 0) > now).length;
      const expiredCount = accts.filter((a) => Math.max(Number(a?.paidUntil) || 0, Number(a?.trialEndsAt) || 0) <= now).length;
      const totalRevenue = allPayments
        .filter((p) => p && (p.status === "approved" || p.status === "active"))
        .reduce((sum, p) => sum + (Number(p?.amount) || 0), 0);
      return {
        accountsCount: accts.length,
        activePaidCount,
        activeTrialCount,
        expiredCount,
        totalRevenue,
        pendingCount: allPayments.filter((p) => p.status === "pending").length,
        payments: allPayments.slice(0, 60),
        accounts: accts.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 60)
      };
    })(),
    cloud: {
      totalFiles: filesList.length,
      trashedCount: trashedFilesList.length,
      totalFolders: foldersList.length,
      usedBytes: getTotalUsedBytes(),
      quotaBytes: TOTAL_QUOTA,
      activeShares: sharesList.length,
      users: [...byUser.values()].sort((a, b) => b.bytes - a.bytes),
      files,
      trashedFiles,
      shares
    },
    auditLogs: adminStore.auditLogs.slice(0, 40)
  });
});

app.put("/api/admin/settings", requireAdminMiddleware, express.json({ limit: "32kb" }), async (req, res) => {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const tone = ["info", "warning", "success"].includes(b.noticeTone) ? b.noticeTone : adminStore.settings.noticeTone;
  adminStore.settings = {
    noticeEnabled: Boolean(b.noticeEnabled),
    noticeText: String(b.noticeText || "").trim().slice(0, 300),
    noticeTone: tone,
    maintenanceEnabled: Boolean(b.maintenanceEnabled),
    maintenanceMessage: String(b.maintenanceMessage || "").trim().slice(0, 300),
    enableCloudUploads: b.enableCloudUploads !== undefined ? Boolean(b.enableCloudUploads) : adminStore.settings.enableCloudUploads,
    enableAiAgents: b.enableAiAgents !== undefined ? Boolean(b.enableAiAgents) : adminStore.settings.enableAiAgents,
    enableOnlineCatalog: b.enableOnlineCatalog !== undefined ? Boolean(b.enableOnlineCatalog) : adminStore.settings.enableOnlineCatalog,
    requireAdminMfa: b.requireAdminMfa !== undefined ? Boolean(b.requireAdminMfa) : Boolean(adminStore.settings.requireAdminMfa),
    supportPhone: String(b.supportPhone || "").trim().slice(0, 40),
    supportEmail: String(b.supportEmail || "").trim().slice(0, 120),
    subscriptionEnabled: b.subscriptionEnabled !== undefined ? Boolean(b.subscriptionEnabled) : adminStore.settings.subscriptionEnabled !== false,
    subscriptionTrialDays: b.subscriptionTrialDays !== undefined ? Math.max(1, Math.min(30, Number(b.subscriptionTrialDays) || 7)) : (adminStore.settings.subscriptionTrialDays || 7),
    subscriptionMonthlyPrice: Math.max(1, Math.min(50000, Number(b.subscriptionMonthlyPrice ?? b.subscriptionWeeklyPrice) || adminStore.settings.subscriptionMonthlyPrice || 200)),
    subscriptionWeeklyPrice: Math.max(1, Math.min(50000, Number(b.subscriptionMonthlyPrice ?? b.subscriptionWeeklyPrice) || adminStore.settings.subscriptionMonthlyPrice || 200)),
    subscriptionYearlyPrice: Math.max(1, Math.min(500000, Number(b.subscriptionYearlyPrice) || adminStore.settings.subscriptionYearlyPrice || 2000)),
    subscriptionPeriodDays: 30,
    subscriptionBkashNumber: String(b.subscriptionBkashNumber ?? adminStore.settings.subscriptionBkashNumber ?? "01626375270").replace(/[^0-9+]/g, "").slice(0, 20) || "01626375270",
    subscriptionBkashType: ["Personal", "Merchant", "Agent"].includes(b.subscriptionBkashType) ? b.subscriptionBkashType : (adminStore.settings.subscriptionBkashType || "Personal")
  };
  saveAdminStore();
  subPlanCache = subCore.normalizePlan({
    enabled: adminStore.settings.subscriptionEnabled, trialDays: adminStore.settings.subscriptionTrialDays,
    monthlyPrice: adminStore.settings.subscriptionMonthlyPrice, yearlyPrice: adminStore.settings.subscriptionYearlyPrice, periodDays: 30,
    bkashNumber: adminStore.settings.subscriptionBkashNumber, bkashType: adminStore.settings.subscriptionBkashType
  }, process.env);
  subPlanCacheAt = Date.now();
  let persisted = false;
  const adminToken = bearerToken(req);
  if (adminToken) {
    try {
      await subFirestore().patchDoc("subscriptionSettings", "plan", { ...subPlanCache, weeklyPrice: subPlanCache.monthlyPrice, updatedAt: Date.now() }, adminToken);
      persisted = true;
    } catch (err) { console.warn("subscription settings firestore save failed:", err.message); }
  }
  recordAdminAudit("UPDATE_SITE_SETTINGS", req.adminAuth.actor, "Updated site controls & subscription settings");
  res.json({ ok: true, settings: adminStore.settings, subscriptionPersisted: persisted });
});

app.post("/api/admin/subscription/grant", requireAdminMiddleware, express.json({ limit: "16kb" }), async (req, res) => {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const uid = String(b.uid || "").trim().slice(0, 128);
  const days = Math.max(1, Math.min(365, Math.floor(Number(b.days) || 30)));
  if (!uid || isForbiddenKey(uid)) return res.status(400).json({ error: "Valid User ID required." });
  const now = Date.now();
  const plan = getSubscriptionPlanConfig();
  let acct = subscriptionStore.accounts[uid];
  if (!acct || typeof acct !== "object") {
    acct = {
      uid,
      email: "",
      name: "",
      trialStartedAt: now,
      trialEndsAt: now + plan.trialDays * DAY_MS,
      paidUntil: 0,
      lastPaymentAt: 0,
      updatedAt: now
    };
    subscriptionStore.accounts[uid] = acct;
  }
  const base = Math.max(now, Number(acct?.paidUntil) || 0);
  acct.paidUntil = base + days * DAY_MS;
  acct.updatedAt = now;
  saveSubscriptionStore();
  const adminToken = bearerToken(req);
  if (adminToken) {
    try {
      const fsx = subFirestore();
      const remote = await fsx.getDoc("subscriptionAccounts", uid, adminToken);
      const remoteBase = Math.max(now, Number(remote?.paidUntil) || 0);
      const fields = { uid, email: String(remote?.email || acct.email || ""), name: String(remote?.name || acct.name || ""), trialStartedAt: Number(remote?.trialStartedAt) || acct.trialStartedAt, trialEndsAt: Number(remote?.trialEndsAt) || acct.trialEndsAt, paidUntil: remoteBase + days * DAY_MS, lastPaymentAt: now, createdAt: Number(remote?.createdAt) || now, updatedAt: now };
      await fsx.patchDoc("subscriptionAccounts", uid, fields, adminToken);
      acct.paidUntil = fields.paidUntil;
    } catch (err) { console.warn("subscription grant firestore failed:", err.message); }
  }
  recordAdminAudit("SUBSCRIPTION_GRANT", req.adminAuth.actor, `Granted +${days} days to ${uid}`);
  res.json({ ok: true, account: acct });
});

function buildAliasAuditReport() {
  const byCanonical = new Map();
  const byPrimaryUid = new Map();
  const flags = [];

  for (const u of workspaceUsers.values()) {
    const c = normalizeEmailAlias(u.canonicalEmail || u.email || u.identifier);
    if (!c) {
      flags.push({ code: "ORPHAN_LEGACY_USER", severity: "warning", target: u.identifier, message: `Legacy non-email account (${u.id})` });
      continue;
    }
    if (!byCanonical.has(c)) byCanonical.set(c, []);
    byCanonical.get(c).push(u);
  }

  for (const [c, list] of byCanonical.entries()) {
    if (list.length > 1) {
      flags.push({ code: "DUPLICATE_EMAIL", severity: "critical", target: c, message: `${list.length} workspace users share ${c}` });
    }
    if (!emailAliases.has(c)) {
      flags.push({ code: "MISSING_ALIAS_ENTRY", severity: "warning", target: c, message: `Workspace user missing entry in alias registry` });
    }
  }

  const aliases = [...emailAliases.values()].map((a) => {
    if (!byPrimaryUid.has(a.primaryUserId)) byPrimaryUid.set(a.primaryUserId, []);
    byPrimaryUid.get(a.primaryUserId).push(a.canonicalEmail);
    return {
      canonicalEmail: a.canonicalEmail,
      displayEmail: a.displayEmail,
      primaryUserId: a.primaryUserId,
      workspaceUserId: a.workspaceUserId ? "ws_" + a.workspaceUserId : "",
      firebaseUid: a.firebaseUid || "",
      providers: a.providers,
      emailVerified: Boolean(a.emailVerified),
      mfaEnabled: Boolean(a.mfaEnabled),
      shopType: a.shopType || getLockedShopTypeForUid(a.primaryUserId) || "",
      updatedAt: a.updatedAt
    };
  });

  for (const [uid, emails] of byPrimaryUid.entries()) {
    if (emails.length > 1) {
      flags.push({ code: "DUPLICATE_UID", severity: "critical", target: uid, message: `UID ${uid} linked to multiple aliases: ${emails.join(", ")}` });
    }
  }

  return {
    summary: {
      totalAliases: aliases.length,
      verifiedCount: aliases.filter((a) => a.emailVerified).length,
      mfaCount: aliases.filter((a) => a.mfaEnabled).length,
      googleLinkedCount: aliases.filter((a) => a.providers.includes("google")).length,
      passwordLinkedCount: aliases.filter((a) => a.providers.includes("password")).length,
      flagCount: flags.length
    },
    aliases: aliases.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))),
    flags
  };
}

app.get("/api/admin/aliases", requireAdminMiddleware, (_req, res) => {
  res.setHeader("cache-control", "no-store");
  res.json(buildAliasAuditReport());
});

app.post("/api/admin/aliases/reconcile", requireAdminMiddleware, (req, res) => {
  reconcileEmailAliasesFromUsers();
  const report = buildAliasAuditReport();
  recordAdminAudit("RECONCILE_ALIASES", req.adminAuth.actor, `Audited ${report.summary.totalAliases} aliases (${report.summary.flagCount} flags)`);
  res.json({ ok: true, ...report });
});

app.post("/api/admin/subscription/review", requireAdminMiddleware, express.json({ limit: "16kb" }), async (req, res) => {
  const paymentId = String(req.body?.paymentId || "").trim();
  const action = String(req.body?.action || "").trim().toLowerCase();
  if (!paymentId || !["approve", "reject"].includes(action)) return res.status(400).json({ error: "paymentId ও action (approve/reject) দিন।" });
  const plan = await refreshSubscriptionPlan();
  const now = Date.now();
  const adminToken = bearerToken(req);
  let payment = null, acct = null, remote = false;
  if (adminToken) {
    try {
      const fsx = subFirestore();
      payment = await fsx.getDoc("subscriptionPayments", paymentId, adminToken);
      if (payment) { acct = await fsx.getDoc("subscriptionAccounts", payment.uid, adminToken); remote = true; }
    } catch (err) { console.warn("subscription review firestore read failed:", err.message); }
  }
  if (!payment) {
    payment = subscriptionStore.payments.find((p) => p.id === paymentId) || null;
    if (payment) acct = subscriptionStore.accounts[payment.uid] || null;
  }
  if (!payment) return res.status(404).json({ error: "Payment record not found." });
  if (payment.status !== "pending") return res.status(409).json({ error: "এই পেমেন্ট আগেই যাচাই করা হয়েছে।" });
  if (!acct) acct = { uid: payment.uid, email: payment.email || "", name: payment.name || "", trialStartedAt: now, trialEndsAt: now, paidUntil: 0, lastPaymentAt: 0, createdAt: now, updatedAt: now };
  let nextPayment, nextAcct = acct;
  if (action === "approve") {
    if (acct.lastApprovedPaymentId === paymentId) {
      nextAcct = acct;
      nextPayment = { ...payment, status: "approved", paidUntil: Number(acct.paidUntil) || 0, reviewedAt: now, updatedAt: now };
    } else {
      const out = subCore.approvePayment(acct, payment, plan, now);
      nextAcct = { ...out.account, lastApprovedPaymentId: paymentId }; nextPayment = out.payment;
    }
  } else {
    nextPayment = { ...payment, status: "rejected", reviewedAt: now, updatedAt: now };
  }
  if (remote && adminToken) {
    const fsx = subFirestore();
    // Account first, payment second: if the second write fails the
    // payment stays pending and retry is safe because the account
    // records lastApprovedPaymentId (no double extension).
    if (action === "approve" && acct.lastApprovedPaymentId !== paymentId) {
      await fsx.patchDoc("subscriptionAccounts", payment.uid, { uid: payment.uid, email: String(nextAcct.email || ""), name: String(nextAcct.name || ""), trialStartedAt: Number(nextAcct.trialStartedAt) || now, trialEndsAt: Number(nextAcct.trialEndsAt) || now, paidUntil: Number(nextAcct.paidUntil) || 0, lastPaymentAt: now, lastApprovedPaymentId: paymentId, createdAt: Number(nextAcct.createdAt) || now, updatedAt: now }, adminToken);
    }
    await fsx.patchDoc("subscriptionPayments", paymentId, { status: nextPayment.status, amount: Number(nextPayment.amount) || 0, months: Number(nextPayment.months) || 1, planType: nextPayment.planType || (Number(nextPayment.months) === 12 ? "yearly" : "monthly"), paidUntil: Number(nextPayment.paidUntil) || 0, reviewedAt: now, updatedAt: now }, adminToken);
  }
  const localIdx = subscriptionStore.payments.findIndex((p) => p.id === paymentId);
  if (localIdx >= 0) subscriptionStore.payments[localIdx] = { ...subscriptionStore.payments[localIdx], ...nextPayment, id: paymentId };
  else subscriptionStore.payments.unshift({ ...nextPayment, id: paymentId });
  if (action === "approve") {
    subscriptionStore.accounts[payment.uid] = { ...nextAcct };
    if (!subscriptionStore.usedTrxIds.includes(payment.trxId)) subscriptionStore.usedTrxIds.push(payment.trxId);
  }
  saveSubscriptionStore();
  recordAdminAudit(action === "approve" ? "SUBSCRIPTION_APPROVED" : "SUBSCRIPTION_REJECTED", req.adminAuth.actor, `${payment.trxId} (${payment.uid})`);
  res.json({ ok: true, payment: { ...nextPayment, id: paymentId }, account: nextAcct });
});

app.post("/api/admin/subscription/revoke", requireAdminMiddleware, express.json({ limit: "16kb" }), async (req, res) => {
  const paymentId = String(req.body?.paymentId || "").trim();
  let payment = subscriptionStore.payments.find((p) => p.id === paymentId) || null;
  const adminToken = bearerToken(req);
  let remoteAcct = null;
  if (adminToken) {
    try {
      const remotePayment = await subFirestore().getDoc("subscriptionPayments", paymentId, adminToken);
      if (remotePayment) {
        payment = { ...remotePayment, id: paymentId };
        remoteAcct = await subFirestore().getDoc("subscriptionAccounts", payment.uid, adminToken);
      }
    } catch (err) { console.warn("subscription revoke firestore read failed:", err.message); }
  }
  if (!payment) return res.status(404).json({ error: "Payment record not found." });
  if (payment.status !== "approved") return res.status(409).json({ error: "শুধু অনুমোদিত পেমেন্ট বাতিল করা যাবে।" });
  const deductMs = (Number(payment.months ?? payment.weeks) || 1) * 30 * DAY_MS;
  const basePaidUntil = Number(remoteAcct?.paidUntil ?? subscriptionStore.accounts[payment.uid]?.paidUntil) || 0;
  let nextPaidUntil = Math.max(0, basePaidUntil - deductMs);
  if (nextPaidUntil <= Date.now()) nextPaidUntil = 0;
  if (adminToken && remoteAcct) {
    await subFirestore().patchDoc("subscriptionAccounts", payment.uid, { paidUntil: nextPaidUntil, updatedAt: Date.now() }, adminToken);
    await subFirestore().patchDoc("subscriptionPayments", paymentId, { status: "revoked", updatedAt: Date.now() }, adminToken);
  }
  const localPayment = subscriptionStore.payments.find((x) => x.id === paymentId);
  if (localPayment) localPayment.status = "revoked";
  else subscriptionStore.payments.unshift({ ...payment, status: "revoked" });
  const acct = subscriptionStore.accounts[payment.uid] || (subscriptionStore.accounts[payment.uid] = { uid: payment.uid, paidUntil: 0 });
  acct.paidUntil = nextPaidUntil;
  acct.updatedAt = Date.now();
  saveSubscriptionStore();
  recordAdminAudit("SUBSCRIPTION_REVOKE", req.adminAuth.actor, `Revoked payment ${payment.trxId} (${payment.uid})`);
  res.json({ ok: true });
});

app.post("/api/admin/change-passcode", requireAdminMiddleware, express.json({ limit: "16kb" }), (req, res) => {
  if (String(process.env.ADMIN_PASSCODE || "")) {
    return res.status(400).json({ error: "Passcode is managed by the ADMIN_PASSCODE environment secret." });
  }
  const nextPass = typeof req.body?.newPasscode === "string" ? req.body.newPasscode : "";
  if (nextPass.length < 6 || nextPass.length > 128) {
    return res.status(400).json({ error: "New passcode must be between 6 and 128 characters." });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  adminStore.passcodeSalt = salt;
  adminStore.passcodeHash = hashPasscode(nextPass, salt);
  recordAdminAudit("CHANGE_PASSCODE", req.adminAuth.actor, "Updated admin passcode");
  res.json({ ok: true });
});

app.delete("/api/admin/cloud/files/:id", requireAdminMiddleware, (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  const file = cloudFiles.get(id);
  if (!file) {
    return res.status(404).json({ error: "File not found." });
  }
  if (file.deletedAt) {
    deleteFileRecord(file);
    saveMetadata();
    recordAdminAudit("PURGE_CLOUD_FILE", req.adminAuth.actor, `Permanently purged file: ${file.name}`);
    return res.json({ ok: true, purged: true });
  }
  softDeleteFileRecord(file, req.adminAuth.actor);
  saveMetadata();
  recordAdminAudit("TRASH_CLOUD_FILE", req.adminAuth.actor, `Moved file to trash: ${file.name}`);
  res.json({ ok: true, trashed: true });
});

app.post("/api/admin/cloud/files/:id/restore", requireAdminMiddleware, (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid file ID." });
  const file = cloudFiles.get(id);
  if (!file || !file.deletedAt) return res.status(404).json({ error: "Trashed file not found." });
  if (file.parent_id && !cloudFolders.has(file.parent_id)) file.parent_id = null;
  delete file.deletedAt;
  delete file.purgeAfter;
  delete file.deletedBy;
  saveMetadata();
  recordAdminAudit("RESTORE_CLOUD_FILE", req.adminAuth.actor, `Restored file: ${file.name}`);
  res.json({ ok: true });
});

app.delete("/api/admin/cloud/files/:id/purge", requireAdminMiddleware, (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid file ID." });
  const file = cloudFiles.get(id);
  if (!file) return res.status(404).json({ error: "File not found." });
  deleteFileRecord(file);
  saveMetadata();
  recordAdminAudit("PURGE_CLOUD_FILE", req.adminAuth.actor, `Permanently purged file: ${file.name}`);
  res.json({ ok: true });
});

app.delete("/api/admin/cloud/shares/:token", requireAdminMiddleware, (req, res) => {
  const token = String(req.params.token || "");
  if (!cloudShares.has(token)) {
    return res.status(404).json({ error: "Share link not found." });
  }
  cloudShares.delete(token);
  saveMetadata();
  recordAdminAudit("REVOKE_SHARE_LINK", req.adminAuth.actor, "Revoked public share link");
  res.json({ ok: true });
});

// Automated Backup & Recovery Engine + Security Monitoring & Incident Response
const BACKUP_FILE_RE = /^backup-[a-z0-9_-]{6,80}\.bak$/i;
function backupFilePathForId(id) {
  if (!BACKUP_FILE_RE.test(String(id || ""))) return null;
  const resolved = path.resolve(BACKUPS_DIR, String(id));
  if (!resolved.startsWith(path.resolve(BACKUPS_DIR) + path.sep)) return null;
  return resolved;
}

const BACKUP_STORE_FILES = [
  "metadata.json",
  "admin-store.json",
  "subscription-store.json",
  "workspace-users.json",
  "workspace-db.json",
  "email-aliases.json",
  "wallet-sync.json",
  "security-events.json"
];

function listBackupSnapshots() {
  try {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    const files = fs.readdirSync(BACKUPS_DIR).filter((f) => BACKUP_FILE_RE.test(f));
    const list = [];
    for (const f of files) {
      const full = backupFilePathForId(f);
      if (!full) continue;
      try {
        const stat = fs.statSync(full);
        const envRaw = JSON.parse(zlib.gunzipSync(fs.readFileSync(full)).toString("utf8"));
        list.push({
          id: f,
          reason: envRaw.reason || "manual",
          actor: envRaw.actor || "system",
          createdAt: Number(envRaw.createdAt) || stat.mtimeMs,
          encrypted: Boolean(envRaw.encrypted),
          fileCount: Number(envRaw.fileCount) || 0,
          sha256: String(envRaw.sha256 || "").slice(0, 16),
          sizeBytes: stat.size
        });
      } catch {}
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

function createSystemBackupSnapshot({ reason = "manual", actor = "system" } = {}) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const filesData = {};
  let fileCount = 0;
  for (const name of BACKUP_STORE_FILES) {
    const p = path.resolve(STORAGE_DIR, name);
    if (p.startsWith(path.resolve(STORAGE_DIR) + path.sep) && fs.existsSync(p)) {
      filesData[name] = fs.readFileSync(p, "utf8");
      fileCount += 1;
    }
  }
  const innerJson = Buffer.from(JSON.stringify({ stores: filesData }), "utf8");
  const compressed = zlib.gzipSync(innerJson);
  const sha256 = crypto.createHash("sha256").update(compressed).digest("hex");
  const encrypted = Boolean(getDataEncryptionKey());
  const sealed = encryptBufferAtRest(compressed);
  const now = Date.now();
  const cleanReason = String(reason || "manual").replace(/[^a-z0-9_-]/gi, "-").slice(0, 24) || "manual";
  const id = `backup-${now}-${cleanReason}.bak`;
  const envelope = zlib.gzipSync(
    Buffer.from(
      JSON.stringify({
        version: 1,
        id,
        reason: cleanReason,
        actor: String(actor || "system").slice(0, 120),
        createdAt: now,
        encrypted,
        fileCount,
        sha256,
        dataB64: sealed.toString("base64")
      }),
      "utf8"
    )
  );
  const dest = backupFilePathForId(id);
  fs.writeFileSync(dest, envelope);

  // Retain latest 20 snapshots
  const all = listBackupSnapshots();
  if (all.length > 20) {
    for (const old of all.slice(20)) {
      const p = backupFilePathForId(old.id);
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch {}
      }
    }
  }
  return { id, reason: cleanReason, actor, createdAt: now, encrypted, fileCount, sha256: sha256.slice(0, 16), sizeBytes: envelope.length };
}

function restoreSystemBackupSnapshot(id, actor) {
  const full = backupFilePathForId(id);
  if (!full || !fs.existsSync(full)) {
    throw new Error("Backup snapshot not found.");
  }
  const envRaw = JSON.parse(zlib.gunzipSync(fs.readFileSync(full)).toString("utf8"));
  const sealed = Buffer.from(String(envRaw.dataB64 || ""), "base64");
  const compressed = decryptBufferAtRest(sealed);
  const actualHash = crypto.createHash("sha256").update(compressed).digest("hex");
  if (envRaw.sha256 && actualHash !== envRaw.sha256) {
    throw new Error("Backup integrity checksum verification failed.");
  }
  const inner = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
  const stores = inner?.stores && typeof inner.stores === "object" ? inner.stores : null;
  if (!stores) throw new Error("Invalid backup archive payload.");

  // Create pre-restore safety snapshot first
  createSystemBackupSnapshot({ reason: "pre-restore", actor });

  const storagePrefix = path.resolve(STORAGE_DIR) + path.sep;
  for (const name of BACKUP_STORE_FILES) {
    if (typeof stores[name] !== "string") continue;
    const dest = path.resolve(STORAGE_DIR, name);
    if (!dest.startsWith(storagePrefix)) continue;
    const tmp = `${dest}.${process.pid}.restore.tmp`;
    fs.writeFileSync(tmp, stores[name], "utf8");
    fs.renameSync(tmp, dest);
  }

  cloudFolders.clear();
  cloudFiles.clear();
  cloudShares.clear();
  loadMetadata();
  loadAdminStore();
  loadSubscriptionStore();
  workspaceUsers.clear();
  emailAliases.clear();
  loadWorkspaceStores();
  loadWalletSyncStore();
  loadSecurityState();

  recordAdminAudit("BACKUP_RESTORED", actor, `Restored snapshot ${id}`);
  recordSecurityEvent({
    type: "BACKUP_RESTORED",
    severity: "warning",
    category: "recovery",
    actor,
    details: `System state restored from ${id}`
  });
  return { ok: true, restoredId: id, restoredAt: Date.now() };
}

app.get("/api/admin/backups", requireAdminMiddleware, (_req, res) => {
  res.setHeader("cache-control", "no-store");
  res.json({
    ok: true,
    encryptionAtRest: Boolean(getDataEncryptionKey()),
    backups: listBackupSnapshots()
  });
});

app.post("/api/admin/backups", requireAdminMiddleware, (req, res) => {
  try {
    const snap = createSystemBackupSnapshot({ reason: "manual", actor: req.adminAuth.actor });
    recordAdminAudit("BACKUP_CREATED", req.adminAuth.actor, `Created snapshot ${snap.id} (${snap.fileCount} stores)`);
    recordSecurityEvent({
      type: "BACKUP_CREATED",
      severity: "info",
      category: "recovery",
      req,
      actor: req.adminAuth.actor,
      details: `Snapshot ${snap.id} created`
    });
    res.status(201).json({ ok: true, backup: snap, backups: listBackupSnapshots() });
  } catch (err) {
    res.status(500).json({ error: err?.message || "Failed to create backup." });
  }
});

app.get("/api/admin/backups/:id/download", requireAdminMiddleware, (req, res) => {
  const id = String(req.params.id || "");
  const full = backupFilePathForId(id);
  if (!full || !fs.existsSync(full)) {
    return res.status(404).json({ error: "Backup snapshot not found." });
  }
  res.setHeader("content-type", "application/octet-stream");
  res.setHeader("content-disposition", `attachment; filename="${id}"`);
  res.setHeader("cache-control", "no-store");
  return res.sendFile(full, { dotfiles: "allow" });
});

app.post("/api/admin/backups/:id/restore", requireAdminMiddleware, (req, res) => {
  try {
    const id = String(req.params.id || "");
    const result = restoreSystemBackupSnapshot(id, req.adminAuth.actor);
    res.json({ ...result, backups: listBackupSnapshots() });
  } catch (err) {
    res.status(400).json({ error: err?.message || "Failed to restore backup." });
  }
});

app.get("/api/admin/security/overview", requireAdminMiddleware, (_req, res) => {
  res.setHeader("cache-control", "no-store");
  const now = Date.now();
  const dayAgo = now - DAY_MS;
  const activeBlocked = securityState.blockedIps.filter((b) => b.permanent || (Number(b.expiresAt) || 0) > now);
  if (activeBlocked.length !== securityState.blockedIps.length) {
    securityState.blockedIps = activeBlocked;
    saveSecurityState();
  }
  const events24h = securityState.events.filter((e) => e.createdAt >= dayAgo);
  const failedAlerts24h = events24h.filter((e) => e.type === "FAILED_LOGIN_ALERT" || e.type === "FAILED_LOGIN").length;
  const wafBlocked24h = events24h.filter((e) => e.category === "waf" || e.category === "bot").length;
  const activeSessionsCount = [...workspaceSessions.values()].filter((s) => s.expiresAt > now).length;

  res.json({
    ok: true,
    lockdownMode: Boolean(securityState.lockdownMode),
    encryptionAtRestEnabled: Boolean(getDataEncryptionKey()),
    requireAdminMfa: Boolean(adminStore.settings.requireAdminMfa),
    activeSessionsCount,
    metrics: {
      blockedIpsCount: activeBlocked.length,
      failedAlerts24h,
      wafBlocked24h,
      events24hCount: events24h.length
    },
    posture: {
      frontendSecurity: {
        cspHeaders: true,
        xssSanitization: true,
        csrfOriginCheck: true,
        botProtection: true
      },
      authentication: {
        emailPassword: true,
        googleOAuth: Boolean(getFirebaseConfig().apiKey),
        emailVerification: true,
        mfaAndPasskeys: true,
        rateLimiting: true
      },
      apiGateway: {
        tokenVerification: true,
        strictCors: true,
        wafRequestValidation: true,
        abuseDetection: true
      },
      dataProtection: {
        userIsolation: true,
        parameterizedValidation: true,
        encryptionAtRest: Boolean(getDataEncryptionKey())
      },
      monitoringAndRecovery: {
        auditLogs: true,
        failedLoginAlerts: true,
        ipBlocking: true,
        automatedBackups: true
      }
    },
    blockedIps: activeBlocked,
    events: securityState.events.slice(0, 80)
  });
});

app.post("/api/admin/security/incident", requireAdminMiddleware, express.json({ limit: "16kb" }), (req, res) => {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const action = String(b.action || "").trim();
  const actor = req.adminAuth.actor;

  if (action === "block_ip") {
    const ip = String(b.ip || "").trim();
    const reason = String(b.reason || "Blocked by Administrator").trim().slice(0, 180);
    if (!net.isIP(ip)) return res.status(400).json({ error: "Valid IPv4/IPv6 address required." });
    if (ip === getClientIp(req)) return res.status(400).json({ error: "Cannot block your own current admin IP." });
    const rec = blockIpAddress(ip, reason, { permanent: b.permanent !== false, actor });
    recordAdminAudit("INCIDENT_BLOCK_IP", actor, `Blocked IP ${ip}: ${reason}`);
    return res.json({ ok: true, blocked: rec });
  }

  if (action === "unblock_ip") {
    const ip = String(b.ip || "").trim();
    securityState.blockedIps = securityState.blockedIps.filter((x) => x.ip !== ip);
    saveSecurityState();
    recordAdminAudit("INCIDENT_UNBLOCK_IP", actor, `Unblocked IP ${ip}`);
    recordSecurityEvent({ type: "IP_UNBLOCKED", severity: "info", category: "admin", req, actor, ip, details: `Unblocked IP ${ip}` });
    return res.json({ ok: true });
  }

  if (action === "revoke_all_sessions") {
    const count = workspaceSessions.size;
    workspaceSessions.clear();
    saveWorkspaceSessions();
    recordAdminAudit("INCIDENT_REVOKE_SESSIONS", actor, `Revoked ${count} active workspace sessions`);
    recordSecurityEvent({ type: "ALL_SESSIONS_REVOKED", severity: "critical", category: "incident", req, actor, details: `Revoked ${count} active sessions` });
    return res.json({ ok: true, revokedCount: count });
  }

  if (action === "toggle_lockdown") {
    const next = b.enabled !== undefined ? Boolean(b.enabled) : !securityState.lockdownMode;
    securityState.lockdownMode = next;
    saveSecurityState();
    recordAdminAudit("INCIDENT_LOCKDOWN", actor, next ? "Enabled Emergency Lockdown Mode" : "Disabled Emergency Lockdown Mode");
    recordSecurityEvent({
      type: next ? "LOCKDOWN_ENABLED" : "LOCKDOWN_DISABLED",
      severity: next ? "critical" : "warning",
      category: "incident",
      req,
      actor,
      details: next ? "Registrations and non-admin uploads paused" : "Normal operations resumed"
    });
    return res.json({ ok: true, lockdownMode: securityState.lockdownMode });
  }

  if (action === "clear_alerts") {
    for (const ev of securityState.events) ev.acknowledged = true;
    saveSecurityState();
    recordAdminAudit("INCIDENT_ACK_ALERTS", actor, "Acknowledged security alerts");
    return res.json({ ok: true });
  }

  return res.status(400).json({ error: "Unsupported incident response action." });
});

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectProjectFiles(rootDir) {
  const files = [];
  const skipNames = new Set(["node_modules", ".cloud-storage", ".git", "dist", ".DS_Store", "Thumbs.db", "tmp_test.js"]);
  const basePrefix = path.resolve(rootDir) + path.sep;

  function walk(currentDir, relPrefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (skipNames.has(entry.name)) continue;
      if ((entry.name === ".env" || entry.name.startsWith(".env.")) && entry.name !== ".env.example") continue;
      if (entry.name.endsWith(".log")) continue;
      const fullPath = path.resolve(currentDir, entry.name);
      if (!fullPath.startsWith(basePrefix)) continue;
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        files.push({ fullPath, relPath });
      }
    }
  }
  walk(rootDir, "");
  return files;
}

function buildZipFromRecords(records) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const item of records) {
    const raw = Buffer.isBuffer(item.data) ? item.data : fs.readFileSync(item.fullPath);
    const compressed = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(item.relPath, "utf8");
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(records.length, 8);
  eocd.writeUInt16LE(records.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function buildProjectZipBuffer(rootDir) {
  return buildZipFromRecords(collectProjectFiles(rootDir));
}

function buildAndroidApkProjectZipBuffer(rootDir, liveOriginUrl) {
  const androidDir = path.join(rootDir, "android-apk");
  if (!fs.existsSync(androidDir)) {
    throw new Error("Android APK template directory not found.");
  }
  let cleanHomeUrl = "https://businesshisab.pages.dev/";
  let cleanHost = "businesshisab.pages.dev";
  try {
    const u = new URL(String(liveOriginUrl || ""));
    if (u.protocol === "https:" && VALID_HOST_RE.test(u.host)) {
      cleanHomeUrl = `${u.origin}/`;
      cleanHost = u.hostname;
    }
  } catch {}

  const entries = collectProjectFiles(androidDir).map((item) => {
    const rel = `android-apk/${item.relPath}`;
    if (item.relPath === "app/build.gradle" || item.relPath === "app/src/main/AndroidManifest.xml") {
      const txt = fs.readFileSync(item.fullPath, "utf8")
        .replace(/https:\/\/businesshisab\.pages\.dev\//g, cleanHomeUrl)
        .replace(/businesshisab\.pages\.dev/g, cleanHost);
      return { relPath: rel, data: Buffer.from(txt, "utf8") };
    }
    return { relPath: rel, fullPath: item.fullPath };
  });

  const wfPath = path.join(rootDir, ".github", "workflows", "build-android-apk.yml");
  if (fs.existsSync(wfPath)) {
    const wfTxt = fs.readFileSync(wfPath, "utf8").replace(/https:\/\/businesshisab\.pages\.dev\//g, cleanHomeUrl);
    entries.push({ relPath: ".github/workflows/build-android-apk.yml", data: Buffer.from(wfTxt, "utf8") });
  }
  return buildZipFromRecords(entries);
}

app.get("/api/admin/export-zip", requireAdminMiddleware, (req, res) => {
  try {
    const zipBuffer = buildProjectZipBuffer(__dirname);
    recordAdminAudit("EXPORT_PROJECT_ZIP", req.adminAuth.actor, "Downloaded complete project ZIP archive");
    res.setHeader("content-type", "application/zip");
    res.setHeader("content-disposition", 'attachment; filename="sera-business-hub-complete.zip"');
    res.setHeader("cache-control", "no-store");
    return res.send(zipBuffer);
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to generate project ZIP." });
  }
});

app.get("/api/android/export-apk-project", async (req, res) => {
  try {
    const adminActor = await resolveAdminActor(req, { requireStepUp: false });
    const user = await userFromRequest(req);
    if (!adminActor && (!user || !user.uid || user.uid === "local-workspace")) {
      return res.status(401).json({ error: "APK প্রজেক্ট ডাউনলোড করতে আগে লগইন করুন।" });
    }
    const reqProto = isHttpsRequest(req) ? "https" : "http";
    const reqOrigin = `${reqProto}://${getValidatedHost(req)}`;
    const requestedUrl = typeof req.query?.appUrl === "string" ? req.query.appUrl.trim() : "";
    const targetUrl = requestedUrl.startsWith("https://")
      ? requestedUrl
      : reqOrigin.startsWith("https://")
        ? reqOrigin
        : "https://businesshisab.pages.dev/";
    const zipBuffer = buildAndroidApkProjectZipBuffer(__dirname, targetUrl);
    res.setHeader("content-type", "application/zip");
    res.setHeader("content-disposition", 'attachment; filename="sera-business-hub-android-apk-project.zip"');
    res.setHeader("cache-control", "no-store");
    return res.send(zipBuffer);
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to generate Android APK project ZIP." });
  }
});

function buildWindowsExeProjectZipBuffer(rootDir, liveOriginUrl) {
  const winDir = path.join(rootDir, "windows-exe");
  if (!fs.existsSync(winDir)) {
    throw new Error("Windows EXE template directory not found.");
  }
  let cleanHomeUrl = "https://businesshisab.pages.dev/";
  let cleanOrigin = "https://businesshisab.pages.dev";
  try {
    const u = new URL(String(liveOriginUrl || ""));
    if (u.protocol === "https:" && VALID_HOST_RE.test(u.host)) {
      cleanHomeUrl = `${u.origin}/`;
      cleanOrigin = u.origin;
    }
  } catch {}

  const entries = collectProjectFiles(winDir).map((item) => {
    const rel = `windows-exe/${item.relPath}`;
    if (item.relPath === "main.js") {
      const txt = fs.readFileSync(item.fullPath, "utf8")
        .replace(/https:\/\/businesshisab\.pages\.dev\//g, cleanHomeUrl)
        .replace(/https:\/\/businesshisab\.pages\.dev/g, cleanOrigin);
      return { relPath: rel, data: Buffer.from(txt, "utf8") };
    }
    return { relPath: rel, fullPath: item.fullPath };
  });

  const iconPath = path.join(rootDir, "app-icon-512.png");
  if (fs.existsSync(iconPath)) {
    entries.push({ relPath: "windows-exe/icon.png", fullPath: iconPath });
  }
  const wfPath = path.join(rootDir, ".github", "workflows", "build-windows-exe.yml");
  if (fs.existsSync(wfPath)) {
    const wfTxt = fs.readFileSync(wfPath, "utf8").replace(/https:\/\/businesshisab\.pages\.dev\//g, cleanHomeUrl);
    entries.push({ relPath: ".github/workflows/build-windows-exe.yml", data: Buffer.from(wfTxt, "utf8") });
  }
  return buildZipFromRecords(entries);
}

app.get("/api/desktop/export-exe-project", async (req, res) => {
  try {
    const adminActor = await resolveAdminActor(req, { requireStepUp: false });
    const user = await userFromRequest(req);
    if (!adminActor && (!user || !user.uid || user.uid === "local-workspace")) {
      return res.status(401).json({ error: "Windows .exe প্রজেক্ট ডাউনলোড করতে আগে লগইন করুন।" });
    }
    const reqProto = isHttpsRequest(req) ? "https" : "http";
    const reqOrigin = `${reqProto}://${getValidatedHost(req)}`;
    const requestedUrl = typeof req.query?.appUrl === "string" ? req.query.appUrl.trim() : "";
    const targetUrl = requestedUrl.startsWith("https://")
      ? requestedUrl
      : reqOrigin.startsWith("https://")
        ? reqOrigin
        : "https://businesshisab.pages.dev/";
    const zipBuffer = buildWindowsExeProjectZipBuffer(__dirname, targetUrl);
    res.setHeader("content-type", "application/zip");
    res.setHeader("content-disposition", 'attachment; filename="sera-business-hub-windows-exe-project.zip"');
    res.setHeader("cache-control", "no-store");
    return res.send(zipBuffer);
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to generate Windows EXE project ZIP." });
  }
});

// Dual Bangladesh Mobile Payment Gateway API (bKash Tokenized Checkout & Nagad Merchant API)
try {
  const { registerDualPaymentRoutes } = require("./lib/express-payment-routes");
  registerDualPaymentRoutes(app, {
    express,
    STORAGE_DIR,
    atomicWriteJson,
    userFromRequest,
    isAdmin,
    resolveAdminActor,
    requireAdminMiddleware,
    verifyCookieOrigin,
    checkRateLimitBucket,
    getValidatedHost,
    getSubscriptionPlanConfig,
    subscriptionStore,
    saveSubscriptionStore,
    recordAdminAudit,
    getOrCreateUserSubscription
  });
} catch (err) {
  console.error("Failed to initialize dual payment routes:", err?.message || err);
}

// Block direct HTTP access to server/config/storage internal files
app.use((req, res, next) => {
  const p = req.path.toLowerCase();
  if (
    p === "/server.js" ||
    p === "/package.json" ||
    p === "/package-lock.json" ||
    p === "/bun.lock" ||
    p === "/metadata.json" ||
    p === "/wrangler.toml" ||
    p === "/.assetsignore" ||
    p === "/firebase.json" ||
    p === "/firebase-applet-config.json" ||
    p === "/firebase-blueprint.json" ||
    p === "/firestore.rules" ||
    p === "/eslint.config.mjs" ||
    p === "/security_spec.md" ||
    p === "/security.md" ||
    p === "/walkthrough.md" ||
    p === "/payment-integration-guide.md" ||
    p === "/cloud-storage-setup.md" ||
    p.startsWith("/.git") ||
    p.startsWith("/.github") ||
    p.startsWith("/.env") ||
    p.startsWith("/.cloud-storage") ||
    p.startsWith("/.firebase") ||
    p.startsWith("/.vscode") ||
    p.startsWith("/android-apk") ||
    p.startsWith("/sera-business-hub-apk") ||
    p.startsWith("/functions") ||
    p.startsWith("/lib") ||
    p.startsWith("/migrations") ||
    p.startsWith("/tests") ||
    p.startsWith("/node_modules")
  ) {
    return res.status(404).end();
  }
  next();
});

app.get(["/health", "/healthz", "/_ah/health"], (_req, res) => {
  res.setHeader("cache-control", "no-store");
  res.status(200).json({ ok: true, uptime: Math.floor(process.uptime()) });
});

app.get("/.well-known/assetlinks.json", (_req, res) => {
  const pkg = String(process.env.ANDROID_PACKAGE_NAME || "com.serabusinesshub.app").trim();
  const fp = String(process.env.ANDROID_SHA256_FINGERPRINT || "").trim();
  const fingerprints = fp ? fp.split(",").map((s) => s.trim()).filter(Boolean) : ["REPLACE_WITH_YOUR_ANDROID_SIGNING_KEY_SHA256"];
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "public, max-age=300");
  res.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints
      }
    }
  ]);
});

app.get("/manifest.webmanifest", (req, res) => {
  const origin = String(req.headers.origin || "").trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const reqHost = getValidatedHost(req).toLowerCase();
      if (originHost && reqHost && originHost === reqHost) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("access-control-allow-credentials", "true");
        res.setHeader("vary", "Origin");
      }
    } catch {}
  }
  res.setHeader("content-type", "application/manifest+json; charset=utf-8");
  res.setHeader("cache-control", "no-cache, must-revalidate");
  res.sendFile(path.join(__dirname, "manifest.webmanifest"));
});

const { registerHubRoutes } = require("./lib/hub-routes");
registerHubRoutes(app, {
  storageDir: STORAGE_DIR,
  // Shared Firestore store for chunk uploads/jobs/credits across
  // deployment instances (web config only; rules govern access).
  firebaseConfig: getFirebaseConfig(),
  getGeminiClient,
  getConfiguredGeminiApiKey,
  // Synchronous, bounded, exception-proof owner resolution for hub
  // routes: in-memory workspace session lookup from the session
  // cookie only (no fs, no network). The previous code called a
  // non-existent session helper, so logged-in owners silently fell
  // back to the guest cookie bucket.
  getSessionUser: (req) => {
    try {
      const raw = String(req?.headers?.cookie || "").slice(0, 8192);
      const match = /(?:^|;\s*)sera_ws_session=([a-f0-9]{64})(?:;|$)/i.exec(raw);
      if (!match) return null;
      return resolveWorkspaceSession(match[1]) || null;
    } catch {}
    return null;
  }
});

const HUB_DIST_DIR = path.join(__dirname, "dist");
const HUB_INDEX_FILE = path.join(HUB_DIST_DIR, "hub.html");
const HUB_VITE_BIN = path.join(__dirname, "node_modules", "vite", "bin", "vite.js");
const HUB_VITE_CONFIG = path.join(__dirname, "vite.config.mts");
let hubBuildPromise = null;

function hubSourceNewestMtime() {
  // dist/ is gitignored and persists across GitHub/AI Studio syncs, so a
  // previously built bundle would otherwise be served forever and client
  // fixes would never deploy. Compare source mtimes against the bundle.
  let newest = 0;
  const consider = (file) => {
    try {
      const m = fs.statSync(file).mtimeMs;
      if (m > newest) newest = m;
    } catch {}
  };
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else consider(full);
    }
  };
  walk(path.join(__dirname, "src"));
  consider(path.join(__dirname, "hub.html"));
  consider(path.join(__dirname, "vite.config.mts"));
  consider(path.join(__dirname, "package.json"));
  return newest;
}

// Content-hash stale check. Mtime comparison alone failed live
// 2026-12-21: after AI Studio sync the tools grid still showed 29
// tools (new NID scanner missing) because synced source files can
// carry timestamps older than the existing dist bundle. Hash the
// source tree contents and compare with the hash recorded at build
// time; a missing hash file (old bundle) also forces one rebuild.
const HUB_HASH_FILE = path.join(HUB_DIST_DIR, ".hub-source-hash");
let hubHashCache = { key: "", hash: "" };
function hubSourceHash() {
  const newest = hubSourceNewestMtime();
  if (hubHashCache.hash && hubHashCache.key === String(newest)) return hubHashCache.hash;
  const hash = crypto.createHash("sha256");
  const addFile = (file) => {
    try {
      hash.update(path.relative(__dirname, file));
      hash.update(fs.readFileSync(file));
    } catch {}
  };
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else addFile(full);
    }
  };
  walk(path.join(__dirname, "src"));
  addFile(path.join(__dirname, "hub.html"));
  addFile(path.join(__dirname, "vite.config.mts"));
  addFile(path.join(__dirname, "package.json"));
  const digest = hash.digest("hex");
  hubHashCache = { key: String(newest), hash: digest };
  return digest;
}

function hubBundleStale() {
  try {
    if (!fs.existsSync(HUB_INDEX_FILE)) return true;
    const recorded = fs.readFileSync(HUB_HASH_FILE, "utf8").trim();
    return recorded !== hubSourceHash();
  } catch {
    return true; // missing bundle or hash record
  }
}

function ensureHubBuilt() {
  // Free-tier containers (Cloud Run/Render/Railway) prebuild the hub in
  // the image; HUB_PREBUILT=1 skips the source-hash check so cold starts
  // never spend CPU/memory rebuilding Vite at runtime.
  if (process.env.HUB_PREBUILT === "1" && fs.existsSync(HUB_INDEX_FILE)) return Promise.resolve(true);
  if (fs.existsSync(HUB_INDEX_FILE) && !hubBundleStale()) return Promise.resolve(true);
  if (hubBuildPromise) return hubBuildPromise;
  if (!fs.existsSync(HUB_VITE_BIN) || !fs.existsSync(HUB_VITE_CONFIG)) {
    // Cannot build here; serve the existing (possibly stale) bundle.
    return Promise.resolve(fs.existsSync(HUB_INDEX_FILE));
  }
  console.log("[studio-hub] dist/hub.html missing or stale — building workspace bundle...");
  hubBuildPromise = new Promise((resolve) => {
    execFile(
      process.execPath,
      [HUB_VITE_BIN, "build", "--config", HUB_VITE_CONFIG],
      { cwd: __dirname, timeout: 120000 },
      (err, _stdout, stderr) => {
        hubBuildPromise = null;
        if (err) {
          console.error("[studio-hub] Auto-build failed:", err.message, stderr ? String(stderr).slice(0, 400) : "");
          return resolve(fs.existsSync(HUB_INDEX_FILE));
        }
        const ok = fs.existsSync(HUB_INDEX_FILE);
        if (ok) {
          try { fs.writeFileSync(HUB_HASH_FILE, hubSourceHash()); } catch {}
        }
        console.log(ok ? "[studio-hub] Build completed." : "[studio-hub] Build finished without dist/hub.html.");
        return resolve(ok);
      }
    );
  });
  return hubBuildPromise;
}

app.use("/assets", express.static(path.join(HUB_DIST_DIR, "assets"), {
  immutable: true,
  maxAge: "1y"
}));

const MEDIAPIPE_LOCAL_MODEL_PATH = path.join(__dirname, "public", "mediapipe", "selfie_segmenter.tflite");
const MEDIAPIPE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";
let cachedBgModelBuffer = null;
let bgModelFetchPromise = null;

if (fs.existsSync(MEDIAPIPE_LOCAL_MODEL_PATH)) {
  try {
    cachedBgModelBuffer = fs.readFileSync(MEDIAPIPE_LOCAL_MODEL_PATH);
  } catch {
    cachedBgModelBuffer = null;
  }
}

async function fetchBgModelBuffer() {
  if (cachedBgModelBuffer) return cachedBgModelBuffer;
  if (fs.existsSync(MEDIAPIPE_LOCAL_MODEL_PATH)) {
    try {
      const localBuf = fs.readFileSync(MEDIAPIPE_LOCAL_MODEL_PATH);
      if (localBuf.length >= 10000) {
        cachedBgModelBuffer = localBuf;
        return cachedBgModelBuffer;
      }
    } catch {
      // Fall back to upstream download
    }
  }
  if (bgModelFetchPromise) return bgModelFetchPromise;
  bgModelFetchPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const upstream = await fetch(MEDIAPIPE_MODEL_URL, { signal: controller.signal });
      if (!upstream.ok) {
        throw new Error(`Model upstream HTTP ${upstream.status}`);
      }
      const arr = await upstream.arrayBuffer();
      if (arr.byteLength < 10000 || arr.byteLength > 2 * 1024 * 1024) {
        throw new Error("Unexpected model payload size");
      }
      cachedBgModelBuffer = Buffer.from(arr);
      return cachedBgModelBuffer;
    } finally {
      clearTimeout(timer);
      bgModelFetchPromise = null;
    }
  })();
  return bgModelFetchPromise;
}

const serveBgModel = async (_req, res) => {
  try {
    const buf = await fetchBgModelBuffer();
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("cache-control", "public, max-age=604800, immutable");
    res.setHeader("content-length", String(buf.length));
    return res.status(200).send(buf);
  } catch (err) {
    console.error("[bg-model] failed to fetch model:", err && err.message ? err.message : err);
    return res.status(502).json({
      error: "AI মডেল প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।"
    });
  }
};

app.get("/api/hub/bg-model", serveBgModel);
app.get("/mediapipe/selfie_segmenter.tflite", serveBgModel);

const { createApplicationPortalsService } = require("./lib/application-portals-service");
const { createSharedStore: createPortalSharedStore } = require("./lib/shared-store");
const applicationPortalsService = createApplicationPortalsService(STORAGE_DIR, {
  // Survive Render restarts / instance changes: synced portals are
  // mirrored to Firestore and merged back before the first snapshot.
  sharedStore: createPortalSharedStore({ firebaseConfig: getFirebaseConfig() })
});

app.get("/api/hub/application-portals", async (_req, res) => {
  res.setHeader("cache-control", "no-cache");
  await applicationPortalsService.ensureLoaded();
  return res.status(200).json(applicationPortalsService.getSnapshot());
});

app.post("/api/hub/application-portals/sync", async (_req, res) => {
  try {
    const syncResult = await applicationPortalsService.syncFromLiveFeeds();
    return res.status(200).json({
      ...syncResult,
      ...applicationPortalsService.getSnapshot()
    });
  } catch (err) {
    return res.status(502).json({
      error: (err && err.message) || "নতুন আবেদন পোর্টাল খোঁজা যায়নি।"
    });
  }
});

app.get("/api/hub/portal-preview", async (req, res) => {
  const targetUrl = String(req.query.url || "").trim();
  if (!targetUrl) {
    return res.status(400).json({ error: "Missing url parameter." });
  }
  try {
    const preview = await applicationPortalsService.fetchWebsitePreview(targetUrl);
    res.setHeader("cache-control", "public, max-age=3600");
    return res.status(200).json(preview);
  } catch (err) {
    return res.status(400).json({ error: (err && err.message) || "Invalid URL." });
  }
});

app.post("/api/hub/application-portals/add", async (req, res) => {
  // Global portal list must not be poisonable by logged-out callers.
  const portalSessionUser = resolveWorkspaceSession(parseCookies(req).sera_ws_session || "");
  if (!portalSessionUser) {
    return res.status(401).json({ error: "নতুন ওয়েবসাইট যুক্ত করতে আগে লগইন করুন।" });
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  try {
    const item = await applicationPortalsService.addCustomPortal({
      url: body.url,
      category: body.category,
      title: body.title,
      description: body.description
    });
    return res.status(201).json({
      item,
      ...applicationPortalsService.getSnapshot()
    });
  } catch (err) {
    return res.status(400).json({
      error: (err && err.message) || "ওয়েবসাইটটি যুক্ত করা যায়নি।"
    });
  }
});

const MEDIAPIPE_WASM_DIR = path.join(__dirname, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const mediapipeGzipCache = new Map();
if (fs.existsSync(MEDIAPIPE_WASM_DIR)) {
  // Pre-compress the core runtime files asynchronously at startup so first user request is instant
  for (const coreFile of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
    const corePath = path.join(MEDIAPIPE_WASM_DIR, coreFile);
    if (fs.existsSync(corePath)) {
      fs.promises.readFile(corePath)
        .then((buf) => new Promise((resolve, reject) => {
          zlib.gzip(buf, { level: 6 }, (err, gz) => (err ? reject(err) : resolve(gz)));
        }))
        .then((gz) => mediapipeGzipCache.set(coreFile, gz))
        .catch(() => {});
    }
  }

  app.get(/^\/mediapipe\/wasm\/([a-z0-9_.-]+\.(?:wasm|js))$/i, (req, res, next) => {
    const fileName = req.params[0];
    const fullPath = path.join(MEDIAPIPE_WASM_DIR, fileName);
    if (!fullPath.startsWith(MEDIAPIPE_WASM_DIR) || !fs.existsSync(fullPath)) {
      return next();
    }
    const isWasm = fileName.toLowerCase().endsWith(".wasm");
    const contentType = isWasm ? "application/wasm" : "text/javascript; charset=utf-8";
    const acceptEncoding = String(req.headers["accept-encoding"] || "");
    res.setHeader("content-type", contentType);
    res.setHeader("cache-control", "public, max-age=2592000, immutable");
    res.setHeader("vary", "Accept-Encoding");
    if (acceptEncoding.includes("gzip")) {
      const cached = mediapipeGzipCache.get(fileName);
      if (cached) {
        res.setHeader("content-encoding", "gzip");
        res.setHeader("content-length", String(cached.length));
        return res.status(200).send(cached);
      }
      fs.promises.readFile(fullPath)
        .then((raw) => {
          zlib.gzip(raw, { level: 6 }, (err, gz) => {
            if (err) return res.sendFile(fullPath);
            mediapipeGzipCache.set(fileName, gz);
            if (!res.headersSent) {
              res.setHeader("content-encoding", "gzip");
              res.setHeader("content-length", String(gz.length));
              res.status(200).send(gz);
            }
          });
        })
        .catch(() => {
          if (!res.headersSent) next();
        });
      return;
    }
    return res.sendFile(fullPath);
  });
  app.use("/mediapipe/wasm", express.static(MEDIAPIPE_WASM_DIR, {
    immutable: true,
    maxAge: "30d"
  }));
}

// Build/rebuild at startup so a synced source update deploys even if an
// old dist/ bundle is still on disk.
ensureHubBuilt().catch(() => {});

// Public SEO landing page. The app itself lives behind /login and
// /studio/* (auth + noindex); existing bookmarks to / now land here
// with clear login/dashboard entry points.
function hasValidWorkspacePageSession(req) {
  const cookies = parseCookies(req);
  if (resolveWorkspaceSession(cookies.sera_ws_session || "")) return true;
  const refresh = findSessionByRefreshToken(cookies.sera_ws_refresh || "");
  return Boolean(refresh && !refresh.reuseDetected);
}
// Share links from Facebook/Google/etc. arrive as /?fbclid=... or with
// utm_* parameters. Redirect those to the clean canonical URL (keeping any
// real parameters) so tracking queries never become separate cache entries
// or stale service-worker navigations. The browser carries the #hash over
// to the redirect target, so /?fbclid=...#online-tools still scrolls.
const TRACKING_QUERY_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "ttclid",
  "twclid", "igshid", "mc_cid", "mc_eid", "_ga", "_gl", "yclid"
]);
function cleanedTrackingQuery(req) {
  let params;
  try {
    params = new URL(String(req.originalUrl || "/"), "http://localhost").searchParams;
  } catch {
    return null;
  }
  let changed = false;
  for (const key of [...params.keys()]) {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase()) || /^utm_/i.test(key)) {
      params.delete(key);
      changed = true;
    }
  }
  if (!changed) return null;
  const query = params.toString();
  return query ? `/?${query}` : "/";
}
app.get("/", (req, res) => {
  if (hasValidWorkspacePageSession(req)) {
    res.setHeader("cache-control", "no-store");
    return res.redirect(302, "/studio/dashboard");
  }
  const cleanedUrl = cleanedTrackingQuery(req);
  if (cleanedUrl) {
    res.setHeader("cache-control", "no-store");
    return res.redirect(302, cleanedUrl);
  }
  // HTML must revalidate on every visit so a new landing deploy is
  // visible immediately; ETag still lets unchanged pages answer 304.
  return sendCachedHtml(req, res, path.join(__dirname, "landing.html"), { variant: "landing" });
});
app.get("/landing.html", (_req, res) => res.redirect(301, "/"));
function policySupportEmail() {
  const raw = String(adminStore?.settings?.supportEmail || DEFAULT_ADMIN_SETTINGS.supportEmail || "").trim();
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(raw) ? raw : "";
}
function policySections(pathname) {
  const email = policySupportEmail();
  const contact = email
    ? `<p>যোগাযোগ: <a href="mailto:${email}">${email}</a>। পাসওয়ার্ড, যাচাই কোড, webhook লিংক বা পেমেন্ট PIN কখনো ইমেইলে পাঠাবেন না।</p>`
    : `<p>যোগাযোগের জন্য অ্যাপে লগইন করে সাহায্য কেন্দ্র দেখুন। পাসওয়ার্ড, যাচাই কোড, webhook লিংক বা পেমেন্ট PIN কাউকে দেবেন না।</p>`;
  if (pathname === "/privacy") return ["প্রাইভেসি পলিসি", `
    <h2>কোন তথ্য সংরক্ষণ হয়</h2><p>অ্যাকাউন্টের ইমেইল/লগইন মাধ্যম, দোকানের সেটিং, পণ্য, বিক্রি, বাকি, সার্ভিস অর্ডার, bKash/Nagad এজেন্ট হিসাব এবং আপনি আপলোড করা ফাইল আপনার অ্যাকাউন্টের কাজের জন্য সংরক্ষণ করা হয়। নিরাপত্তার জন্য লগইন সফল/ব্যর্থ হওয়ার মতো সীমিত security event-ও রাখা হতে পারে।</p>
    <h2>কাস্টমার পেজে কী দেখা যায়</h2><p>শুধু নির্দিষ্ট দোকানের লিংকে (?shop=…) সেই দোকান সেটিংসে প্রকাশ করা নাম, ঠিকানা, ফোন/WhatsApp, খোলার সময়, Facebook লিংক ও অনলাইনে প্রকাশিত পণ্য দেখা যায়। শুধু /customer খুললে কোনো নির্দিষ্ট দোকান অনুমান করে তার তথ্য দেখানো হয় না। স্টকের সঠিক সংখ্যা ডিফল্টভাবে লুকানো থাকে; দোকানদার চালু করলেই দেখা যায়।</p>
    <h2>পেমেন্ট ও তৃতীয় পক্ষ</h2><p>সাবস্ক্রিপশন যাচাইয়ে প্ল্যান, পরিমাণ ও TrxID ব্যবহার হয়। Google লগইন, Firebase, হোস্টিং, ইমেইল পাঠানো বা AI টুল ব্যবহার করলে সংশ্লিষ্ট সেবাদাতা তাদের নিজস্ব নীতিমালা অনুযায়ী প্রয়োজনীয় তথ্য প্রক্রিয়া করতে পারে। ছবি/ডকুমেন্ট টুলে আপলোডের আগে সংবেদনশীল তথ্য যাচাই করুন।</p>
    <h2>আপনার নিয়ন্ত্রণ</h2><p>সেটিংস থেকে দোকানের প্রকাশিত তথ্য ও অনলাইন পণ্য বন্ধ/বদল করা যায়। অ্যাকাউন্টের হিসাব মোছার অপশন সেটিংসে আছে; মোছার আগে ব্যাকআপ নিন, কারণ মুছে ফেলা হিসাব ফেরত নাও আসতে পারে।</p>${contact}`];
  if (pathname === "/terms") return ["শর্তাবলি", `
    <h2>সেবা ও অ্যাকাউন্ট</h2><p>সেরা বিজনেস হাব দোকানের হিসাব, স্টুডিও/সার্ভিস কাজ, বাকি খাতা, মোবাইল ব্যাংকিং এজেন্ট হিসাব ও অনলাইন টুলের সফটওয়্যার। নিজের অ্যাকাউন্ট ও লগইন তথ্য সুরক্ষিত রাখা এবং হিসাবের তথ্যের সঠিকতা যাচাই করা ব্যবহারকারীর দায়িত্ব। অন্যের অ্যাকাউন্ট ব্যবহার, ভুয়া তথ্য বা সেবার অপব্যবহার করলে অ্যাকাউন্ট সীমিত হতে পারে।</p>
    <h2>ট্রায়াল ও প্ল্যান</h2><p>৭ দিনের ফ্রি ট্রায়ালের পর মাসিক ৳২০০ (৩০ দিন) বা বার্ষিক ৳২,০০০ (৩৬০ দিন, ২ মাস ফ্রি) প্ল্যান প্রযোজ্য। bKash-এ পেমেন্ট করে সঠিক TrxID জমা দিলে যাচাই ও অনুমোদনের পর মেয়াদ যোগ হয়। ভুল TrxID/পরিমাণ হলে অনুমোদন আটকে যেতে পারে।</p>
    <h2>ডেটা ও সেবার उपलब्धতা</h2><p>গুরুত্বপূর্ণ হিসাবের নিয়মিত ব্যাকআপ রাখুন। ফ্রি হোস্টিং ঘুমিয়ে থাকলে প্রথমবার খুলতে দেরি হতে পারে এবং রক্ষণাবেক্ষণ/নেটওয়ার্ক সমস্যায় সাময়িক বিঘ্ন ঘটতে পারে। আইন বা অফিসিয়াল আবেদনের ক্ষেত্রে সংশ্লিষ্ট অফিসিয়াল ওয়েবসাইটের তথ্যই চূড়ান্ত।</p>${contact}`];
  return ["সাপোর্ট", `
    <h2>সাহায্য পাওয়ার উপায়</h2><p>আগে লগইন করে অ্যাপের সাহায্য কেন্দ্রের গাইড দেখুন। সমস্যা থাকলে কোন পেজে, কী চাপার পর, কী বার্তা এসেছে—স্ক্রিনশটসহ লিখুন। সাহায্য কেন্দ্রের নোট ফর্মটি শুধু আপনার ডিভাইসে সংরক্ষণ হয়, সাপোর্টে পাঠায় না।</p>
    <h2>পেমেন্ট সমস্যা</h2><p>TrxID, প্ল্যানের ধরন (মাসিক/বার্ষিক), পরিমাণ ও তারিখ সংরক্ষণ করুন এবং সেগুলো জানান। পাসওয়ার্ড, যাচাই কোড বা PIN কখনো জানাবেন না।</p>
    <h2>লগইন সমস্যা</h2><p>Google দিয়ে খোলা অ্যাকাউন্টে একই Google অ্যাকাউন্ট ব্যবহার করুন। ইমেইল/পাসওয়ার্ড অ্যাকাউন্টে পাসওয়ার্ড ভুলে গেলে লগইন পেজের রিকভারি ব্যবহার করুন।</p>${contact}`];
}
app.get(["/privacy", "/privacy-policy", "/policy", "/policy/", "/terms", "/terms-of-service", "/support"], (req, res) => {
  if (req.path === "/privacy-policy" || req.path === "/policy" || req.path === "/policy/") return res.redirect(301, "/privacy");
  if (req.path === "/terms-of-service") return res.redirect(301, "/terms");
  const [title, body] = policySections(req.path);
  res.setHeader("cache-control", "no-cache, must-revalidate");
  res.type("html").send(`<!DOCTYPE html><html lang="bn"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#04101f"><title>${title} | সেরা বিজনেস হাব</title><link rel="icon" href="/app-icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/design-themes.css?v=10"><script src="/design-themes.js?v=4"></script><style>*{box-sizing:border-box}body{font-family:"Noto Sans Bengali","Hind Siliguri",system-ui,sans-serif;margin:0;min-height:100vh;line-height:1.8;color:var(--sera-ink)}header{position:sticky;top:0;z-index:10}.policy-wrap{max-width:900px;margin:auto;padding:28px 20px 48px}.policy-brand{display:flex;align-items:center;gap:10px;color:var(--sera-ink);text-decoration:none;font-weight:800;font-size:20px}.policy-brand img{width:38px;height:38px}.policy-top{display:flex;align-items:center;justify-content:space-between;gap:14px;max-width:900px;margin:auto;padding:13px 20px}.policy-card{margin-top:26px;padding:clamp(24px,5vw,44px);background:var(--sera-surface);border:var(--sera-border-width) solid var(--sera-line);border-radius:var(--sera-radius-lg);box-shadow:var(--sera-shadow-soft);backdrop-filter:var(--sera-blur)}.policy-card h1{margin:0 0 14px;font-size:clamp(28px,5vw,40px);line-height:1.3}.policy-card h2{margin:26px 0 6px;font-size:21px}.policy-card p{color:var(--sera-muted);font-size:17px;margin:6px 0}.policy-card a{color:var(--sera-accent);font-weight:700}.policy-links{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}.policy-links a{padding:10px 16px;border:1px solid var(--sera-line);border-radius:999px;background:var(--sera-surface-2);color:var(--sera-ink);text-decoration:none;font-weight:700}.policy-links a[aria-current="page"]{background:var(--sera-accent);color:var(--sera-on-accent);border-color:transparent}</style></head><body><header><div class="policy-top"><a class="policy-brand" href="/"><img src="/app-icon.svg" alt="">সেরা বিজনেস হাব</a><div data-sera-theme-switcher></div></div></header><main class="policy-wrap"><article class="policy-card"><a href="/">← হোম</a><h1>${title}</h1>${body}<nav class="policy-links" aria-label="নীতিমালা"><a href="/privacy"${req.path==="/privacy"?' aria-current="page"':""}>প্রাইভেসি পলিসি</a><a href="/terms"${req.path==="/terms"?' aria-current="page"':""}>শর্তাবলি</a><a href="/support"${req.path==="/support"?' aria-current="page"':""}>সাপোর্ট</a><a href="/login">লগইন</a></nav></article></main></body></html>`);
});
app.get(["/auth", "/auth/"], (req, res) => {
  res.setHeader("cache-control", "no-store");
  const query = String(req.originalUrl || "").split("?").slice(1).join("?");
  return res.redirect(302, `/login${query ? `?${query}` : ""}`);
});
app.get("/dashboard", (_req, res) => {
  res.setHeader("cache-control", "no-store");
  return res.redirect(302, "/studio/dashboard");
});

app.get("/manifest.json", (_req, res) => {
  res.setHeader("content-type", "application/manifest+json; charset=utf-8");
  res.setHeader("cache-control", "no-cache, must-revalidate");
  res.sendFile(path.join(__dirname, "manifest.webmanifest"));
});

const HUB_ROUTE_META = {
  "/tools": ["অনলাইন টুলস (৩৪টি)", "PDF, ছবি, QR, CV ও ডকুমেন্টের সাইন আপের পর ৩৪টি অনলাইন টুল এক জায়গায়।"],
  "/ai-studio": ["AI ফটো স্টুডিও", "AI দিয়ে ফটো এডিট, ব্যাকগ্রাউন্ড রিমুভ ও আউটফিট স্টুডিও।"],
  "/photo-studio": ["ফটো স্টুডিও BD", "পাসপোর্ট ও স্ট্যাম্প সাইজ ফটো তৈরি ও প্রিন্ট শিট।"],
  "/nid-scanner": ["NID কার্ড স্ক্যানার", "জাতীয় পরিচয়পত্র সোজা করে স্ক্যান ও প্রিন্ট কপি তৈরি।"],
  "/ocr": ["OCR — ছবি থেকে লেখা", "ছবি বা PDF থেকে বাংলা ও ইংরেজি লেখা বের করুন।"],
  "/a4-print-copy": ["A4 প্রিন্ট কপি", "ছবি বা ডকুমেন্ট A4 পেজে সাজিয়ে প্রিন্ট করুন।"],
  "/studio-hub": ["স্টুডিও হাব ও আবেদন পোর্টাল", "সব টুল ও বাংলাদেশের অফিসিয়াল আবেদন পোর্টাল এক জায়গায়।"]
};
// Friendly portal aliases must not 404: land on the portals section.
// Logged-out visitors keep the hash through login via ?next= (a URL
// fragment never reaches the server, so it cannot be preserved here).
app.get(["/application-portals", "/application-portal", "/portals"], (req, res) => {
  res.setHeader("cache-control", "no-store");
  if (hasValidWorkspacePageSession(req)) {
    return res.redirect(302, "/studio-hub#application-portals");
  }
  return res.redirect(302, `/login?next=${encodeURIComponent("/studio-hub#application-portals")}`);
});
app.get([
  "/studio-hub",
  "/tools",
  "/online-tools",
  "/ai-studio",
  "/photo-studio",
  "/joint-photo",
  "/nid-scanner",
  "/a4-print-copy",
  "/ocr",
  "/gamma",
  "/datawrapper",
  "/cleanup",
  "/google-fonts",
  "/class-central",
  "/links",
  "/community",
  "/account",
  "/admin",
  "/doc-generator"
 ], async (req, res) => {
  // Online Tools (36) are members-only: logged-out visitors go to
  // login and return to the exact tool after sign-in. Landing and
  // /customer stay public for SEO/customers.
  if (!hasValidWorkspacePageSession(req)) {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-robots-tag", "noindex");
    // Hash fragments never reach the server. Serve a tiny redirect page
    // so /studio-hub#application-portals keeps its hash inside ?next=.
    return res.type("html").send(`<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>লগইনে যাচ্ছে…</title></head><body><p>লগইন পেজে যাচ্ছে…</p><script src="/login-redirect.js?v=1"></script></body></html>`);
  }
  const ok = await ensureHubBuilt();
  if (ok && fs.existsSync(HUB_INDEX_FILE)) {
    res.setHeader("cache-control", "no-cache, must-revalidate");
    const meta = HUB_ROUTE_META[String(req.path || "").toLowerCase()];
    if (meta) {
      const [title, desc] = meta;
      const url = `https://sera-business-hub.onrender.com${req.path.toLowerCase()}`;
      return sendCachedHtml(req, res, HUB_INDEX_FILE, {
        variant: `hub-${req.path.toLowerCase()}`,
        transform: html => html
          .replace(/<title>[^<]*<\/title>/, `<title>${title} | সেরা বিজনেস হাব</title>`)
          .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${desc}$2`)
          .replace("</head>", `<link rel="canonical" href="${url}"><meta property="og:url" content="${url}"></head>`)
      });
    }
    return sendCachedHtml(req, res, HUB_INDEX_FILE, { variant: "hub" });
  }
  res.setHeader("cache-control", "no-store");
  return res.status(503).send(
    "<!doctype html><html lang=\"bn\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"3\"><title>স্টুডিও লোড হচ্ছে</title></head><body style=\"background:#0b1117;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center\"><div><h2>স্টুডিও ওয়ার্কস্পেস প্রস্তুত হচ্ছে...</h2><p style=\"color:#94a3b8\">অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করুন, পেজটি স্বয়ংক্রিয়ভাবে রিলোড হবে।</p></div></body></html>"
  );
});

app.get(/^\/business(?:\/.*)?$/i, (req, res) => {
  return sendCachedHtml(req, res, path.join(__dirname, "index.html"), { cacheControl: "no-store", variant: "index" });
});

app.get(/^\/customer\/?$/i, (req, res) => {
  return sendCachedHtml(req, res, path.join(__dirname, "index.html"), {
    variant: "customer",
    transform: html => html
      .replace('<meta name="robots" content="noindex, nofollow">', '<meta name="robots" content="index, follow">')
      .replace('<meta name="googlebot" content="noindex, nofollow">', '<meta name="googlebot" content="index, follow">')
      .replace('<link rel="canonical" href="https://sera-business-hub.onrender.com/">', '<link rel="canonical" href="https://sera-business-hub.onrender.com/customer">')
      .replace('<meta property="og:url" content="https://sera-business-hub.onrender.com/">', '<meta property="og:url" content="https://sera-business-hub.onrender.com/customer">')
  });
});

// Never serve source/config/docs from the static root.
app.use((req, res, next) => {
  const pth = String(req.path || "").toLowerCase();
  if (/^\/(src|lib|tests|functions|cloud|windows-exe|android-apk|sera-business-hub-apk|migrations|\.github)(\/|$)/.test(pth)
    || /\.(md|ya?ml|toml|lock)$/.test(pth)
    || /^\/(dockerfile|package\.json|package-lock\.json|tsconfig\.json|vite\.config\..*|eslint\.config\..*|firestore\.rules|firebase\.json|firebase-applet-config\.json|firebase-blueprint\.json|metadata\.json|security_spec\.md|mark58-face\.json|hub\.html)$/.test(pth)) {
    return res.status(404).type("html").send("Not found");
  }
  return next();
});

app.use(express.static(__dirname, {
  dotfiles: "deny",
  etag: true,
  setHeaders(res, filePath) {
    const base = path.basename(filePath).toLowerCase();
    // Versioned URLs (script.js?v=112) are immutable: browsers/CDN keep
    // them a year, saving free-tier bandwidth and repeat loading.
    const KNOWN_VERSIONS = { "script.js": "140", "boot-loader.js": "5", "boot-init.js": "1", "design-themes.css": "10", "design-themes.js": "4", "style.css": "116", "due-ledger-engine.js": "108", "payment-gateway-ui.js": "110", "jarvis-assistant.js": "108", "pwa.js": "111", "customer-helpers.js": "4", "landing.js": "2", "all.min.css": "640" };
    const vMatch = /[?&]v=(\d+)/.exec(String(res.req?.originalUrl || ""));
    const versioned = Boolean(vMatch && KNOWN_VERSIONS[base] === vMatch[1]);
    if (versioned && /\.(?:js|css|png|svg|webp|ico|jpg|jpeg|woff2?)$/i.test(base)) {
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
    } else if (base === "index.html" || base === "landing.html" || base === "service-worker.js" || /\.(?:js|css|html|json|webmanifest)$/i.test(base)) {
      res.setHeader("cache-control", "no-cache, must-revalidate");
    } else if (/\.(?:png|svg|webp|ico|jpg|jpeg|woff2?)$/i.test(base)) {
      res.setHeader("cache-control", "public, max-age=604800, stale-while-revalidate=86400");
    }
  }
}));

app.get(/^\/(?:login|shop-select|customer|studio(?:\/.*)?|grocery(?:\/.*)?)\/?$/i, (req, res) => {
  return sendCachedHtml(req, res, path.join(__dirname, "index.html"), { cacheControl: "no-store", variant: "index" });
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "পাওয়া যায়নি।" });
  }
  res.setHeader("cache-control", "no-store");
  return res.status(404).type("html").send(`<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>পেজ পাওয়া যায়নি | সেরা বিজনেস হাব</title><link rel="stylesheet" href="/design-themes.css?v=10"><script src="/design-themes.js?v=4"></script><style>body{font-family:"Noto Sans Bengali",system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}main{max-width:520px;text-align:center;background:var(--sera-surface);color:var(--sera-ink);border:var(--sera-border-width) solid var(--sera-line);border-radius:var(--sera-radius-lg);box-shadow:var(--sera-shadow);padding:36px 28px}a{display:inline-block;margin:8px;padding:12px 20px;border-radius:var(--sera-radius);background:var(--sera-accent);color:var(--sera-on-accent);text-decoration:none;font-weight:800}a.alt{background:var(--sera-surface-2);color:var(--sera-ink);border:1px solid var(--sera-line)}.sera-theme-floating{position:fixed!important;top:16px!important;right:16px!important;bottom:auto!important;left:auto!important;height:fit-content!important;align-self:start}main a{color:var(--sera-on-accent)!important}main a.alt{color:var(--sera-ink)!important}</style></head><body><main><h1>পেজ পাওয়া যায়নি</h1><p>আপনি যে পেজটি খুঁজছেন সেটি নেই অথবা সরানো হয়েছে।</p><a href="/">হোমে যান</a><a class="alt" href="/login">লগইন করুন</a><a class="alt" href="/tools">টুলস</a></main></body></html>`);
});

app.use((err, req, res, _next) => {
  console.error("Unhandled server error:", err?.message || err);
  const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (req.path.startsWith("/api/")) {
    return res.status(status).json({ error: status >= 500 ? "Internal server error." : (err?.message || "Bad request.") });
  }
  return res.status(status).send(status >= 500 ? "Server error" : (err?.message || "Bad request"));
});

process.on("unhandledRejection", (reason) => {
  console.warn("Unhandled promise rejection:", reason?.message || reason);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err?.stack || err?.message || err);
});

const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const server = app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
  try {
    purgeExpiredCloudTrash();
    const existing = listBackupSnapshots();
    if (!existing.length || Date.now() - existing[0].createdAt > BACKUP_INTERVAL_MS) {
      createSystemBackupSnapshot({ reason: "auto-startup", actor: "scheduler" });
    }
  } catch (err) {
    console.warn("Initial maintenance task warning:", err?.message || err);
  }
});

// Keep-alive tuned for free-tier proxies (Cloud Run/Render): reuse
// connections, but never hang forever on slow clients. Long AI jobs
// get 5 minutes; headers must arrive within ~66s.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 300000;
if (Number(process.env.MAX_CONNECTIONS) > 0) server.maxConnections = Number(process.env.MAX_CONNECTIONS);

const jarvisWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on("upgrade", (req, socket, head) => {
  try {
    const parsedUrl = new URL(req.url || "/", `http://${getValidatedHost(req)}`);
    if (parsedUrl.pathname !== "/ws/jarvis") {
      socket.destroy();
      return;
    }
    const roomCode = String(parsedUrl.searchParams.get("room") || "").trim().toUpperCase();
    const token = String(parsedUrl.searchParams.get("token") || "").trim();
    const verified = verifyJarvisRemoteToken(token, roomCode);
    if (!verified) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    jarvisWss.handleUpgrade(req, socket, head, (ws) => {
      jarvisWss.emit("connection", ws, req, verified, parsedUrl);
    });
  } catch {
    try { socket.destroy(); } catch {}
  }
});

jarvisWss.on("connection", (ws, _req, verified, parsedUrl) => {
  const { room } = verified;
  const deviceId = crypto.randomUUID();
  const rawType = String(parsedUrl.searchParams.get("type") || "browser").toLowerCase();
  const deviceType = ["hud", "windows", "android", "browser"].includes(rawType) ? rawType : "browser";
  const deviceName = String(parsedUrl.searchParams.get("name") || deviceType.toUpperCase()).replace(/[^\w\s.\-()]/g, "").slice(0, 48) || "Device";

  room.clients.set(deviceId, {
    ws,
    deviceType,
    deviceName,
    connectedAt: Date.now(),
    lastSeen: Date.now()
  });

  try {
    ws.send(JSON.stringify({ event: "connected", deviceId, state: serializeJarvisRoomState(room) }));
  } catch {}
  broadcastJarvisRoomEvent(room, { event: "room_state", state: serializeJarvisRoomState(room) });

  ws.on("message", (rawBuf) => {
    try {
      const msg = JSON.parse(String(rawBuf || "{}"));
      const entry = room.clients.get(deviceId);
      if (entry) entry.lastSeen = Date.now();
      if (msg.type === "ping") {
        ws.send(JSON.stringify({ event: "pong", ts: Date.now() }));
        return;
      }
      if (msg.type === "command" && msg.command) {
        dispatchCommandToJarvisRoom(room, {
          type: msg.command.type || "jarvis_prompt",
          text: msg.command.text || "",
          url: msg.command.url || "",
          targetDevice: msg.command.targetDevice || "all",
          senderName: entry?.deviceName || deviceName,
          action: msg.command.action || null
        });
      }
    } catch {}
  });

  ws.on("close", () => {
    room.clients.delete(deviceId);
    broadcastJarvisRoomEvent(room, { event: "room_state", state: serializeJarvisRoomState(room) });
  });
});

setInterval(() => {
  try {
    purgeExpiredCloudTrash();
    createSystemBackupSnapshot({ reason: "auto-6h", actor: "scheduler" });
  } catch (err) {
    console.warn("Scheduled backup warning:", err?.message || err);
  }
}, BACKUP_INTERVAL_MS).unref();

server.on("error", (err) => {
  console.error("HTTP server error:", err?.message || err);
});

function gracefulShutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  try { jarvisWss.close(); } catch {}
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
