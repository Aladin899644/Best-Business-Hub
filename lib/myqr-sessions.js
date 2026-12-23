"use strict";
/**
 * My QR — customer photo upload sessions.
 *
 * A shop owner creates a short-lived session (5-minute upload window).
 * The customer scans a QR code, opens /qr-upload/<token> on their phone
 * (no login) and uploads up to 10 photos, each max 2 MB. Photos are
 * stored server-side scoped to the owning account and auto-deleted
 * 12 hours after upload. Only a SHA-256 hash of the session token is
 * persisted, so a leaked sessions file does not reveal upload links.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SESSION_TTL_MS = 5 * 60 * 1000; // upload window: 5 minutes
const PHOTO_TTL_MS = 12 * 60 * 60 * 1000; // photos auto-delete after 12 hours
const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB per photo
const MAX_INVALID_ATTEMPTS = 30;
const MAX_SESSIONS = 1000; // hard bound so purge/create scans stay O(1000)
const PURGE_THROTTLE_MS = 2000;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const TOKEN_RE = /^[A-Za-z0-9_-]{32,}$/;

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

/** Detect image type from magic bytes; returns mime or null. */
function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return "image/png";
  if (
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) return "image/webp";
  return null;
}

function extForMime(mime) {
  return mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || "photo")).replace(/[^\w.\- ]+/g, "_").slice(0, 80);
  return base || "photo";
}

class MyQrStore {
  constructor(storageDir, nowFn) {
    this.dir = path.join(storageDir, "myqr");
    this.filesDir = path.join(this.dir, "files");
    this.indexPath = path.join(this.dir, "sessions.json");
    this.now = typeof nowFn === "function" ? nowFn : () => Date.now();
    // Memory is authoritative; disk is best-effort async persistence.
    // NEVER do sync fs in the request path: on the AI Studio/Cloud Run
    // deployment a stalling (not throwing) sync write blocks the whole
    // event loop, so even the route watchdog timer cannot fire and the
    // session POST hangs until the client deadline (live bug 2026-12-21).
    this.memoryData = { sessions: [] };
    this.diskFailed = false;
    this.memoryPhotos = new Map();
    this.persistPromise = null;
    this.persistTimer = null;
    this.lastPurgeAt = 0;
    this._loadAsync();
  }

  async _loadAsync() {
    try {
      const raw = await fs.promises.readFile(this.indexPath, "utf8");
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.sessions)) {
        const known = new Set(this.memoryData.sessions.map((s) => s.id));
        for (const s of data.sessions) {
          if (s && s.id && !known.has(s.id)) this.memoryData.sessions.push(s);
        }
      }
    } catch {}
  }

  load() {
    return this.memoryData;
  }

  save(data) {
    this.memoryData = data;
    if (this.diskFailed || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistPromise = this._persist();
    }, 200);
    if (typeof this.persistTimer.unref === "function") this.persistTimer.unref();
  }

  async _persist() {
    try {
      await fs.promises.mkdir(this.filesDir, { recursive: true });
      const tmp = `${this.indexPath}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(this.memoryData, null, 2), "utf8");
      await fs.promises.rename(tmp, this.indexPath);
    } catch (err) {
      this.diskFailed = true;
      console.warn("myqr: disk persistence unavailable, using in-memory sessions:", err?.message || err);
    }
  }

  /** Test/shutdown helper: wait for any scheduled persistence. */
  async flush() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.persistPromise = this._persist();
    }
    if (this.persistPromise) await this.persistPromise;
  }

  /**
   * Delete expired photos (12h) and dead sessions. Returns counts.
   * Throttled: purge runs on the create/poll request path, and with
   * many accumulated sessions an unthrottled full scan on every
   * request is wasted event-loop work (watchdog cannot fire while
   * the loop is busy). Expiry itself is still enforced per-session
   * by expiresAt/deleteAt checks; cleanup lags at most the throttle.
   */
  purge() {
    const now = this.now();
    if (now - this.lastPurgeAt < PURGE_THROTTLE_MS) {
      return { removedPhotos: 0, removedSessions: 0, throttled: true };
    }
    this.lastPurgeAt = now;
    const data = this.load();
    let removedPhotos = 0;
    let removedSessions = 0;
    const kept = [];
    for (const session of data.sessions) {
      const before = session.photos.length;
      session.photos = session.photos.filter((photo) => {
        if (photo.deleteAt <= now) {
          fs.promises.unlink(path.join(this.filesDir, photo.file)).catch(() => {});
          this.memoryPhotos.delete(photo.file);
          removedPhotos += 1;
          return false;
        }
        return true;
      });
      const uploadWindowOver = session.closedAt || session.expiresAt <= now;
      // Keep an empty closed/expired session as a tombstone until the
      // 12h photo-retention horizon so late scans get a clear
      // "session closed/expired" message instead of "not found".
      if (uploadWindowOver && session.photos.length === 0 && session.createdAt + PHOTO_TTL_MS <= now) {
        removedSessions += 1;
        continue;
      }
      void before;
      kept.push(session);
    }
    if (removedPhotos || removedSessions) {
      data.sessions = kept;
      this.save(data);
    }
    return { removedPhotos, removedSessions };
  }

  createSession(ownerKey) {
    this.purge();
    const now = this.now();
    const token = crypto.randomBytes(32).toString("base64url");
    const session = {
      id: crypto.randomBytes(9).toString("hex"),
      tokenHash: hashToken(token),
      ownerKey: String(ownerKey),
      ownerHash: hashToken(String(ownerKey)),
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      closedAt: null,
      invalidAttempts: 0,
      photos: []
    };
    const data = this.load();
    // One active upload session per owner: close older open ones.
    for (const s of data.sessions) {
      if (this.matchesOwner(s, session.ownerKey) && !s.closedAt && s.expiresAt > now) {
        s.closedAt = now;
      }
    }
    data.sessions.push(session);
    // Bound the store: drop oldest closed/expired sessions first,
    // then oldest overall, so scans can never grow without limit.
    while (data.sessions.length > MAX_SESSIONS) {
      let idx = data.sessions.findIndex((x) => x.id !== session.id && (x.closedAt || x.expiresAt <= now));
      if (idx === -1) idx = data.sessions.findIndex((x) => x.id !== session.id);
      if (idx === -1) break;
      const [dropped] = data.sessions.splice(idx, 1);
      for (const photo of dropped.photos || []) {
        fs.promises.unlink(path.join(this.filesDir, photo.file)).catch(() => {});
        this.memoryPhotos.delete(photo.file);
      }
    }
    this.save(data);
    return { session, token };
  }

  findByToken(token) {
    if (!TOKEN_RE.test(String(token || ""))) return null;
    const hash = hashToken(token);
    const data = this.load();
    return data.sessions.find((s) => s.tokenHash === hash) || null;
  }

  matchesOwner(session, ownerKey) {
    return Boolean(session) && (session.ownerKey === String(ownerKey) ||
      (session.ownerHash && session.ownerHash === hashToken(String(ownerKey))));
  }

  findOwned(sessionId, ownerKey) {
    const data = this.load();
    return data.sessions.find((s) => s.id === sessionId && this.matchesOwner(s, ownerKey)) || null;
  }

  /** Insert/replace a session loaded from the shared store. */
  adoptSession(session) {
    if (!session || !session.id) return null;
    const data = this.load();
    const idx = data.sessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) data.sessions[idx] = session; else data.sessions.push(session);
    return session;
  }

  isUploadOpen(session) {
    return Boolean(session) && !session.closedAt && session.expiresAt > this.now();
  }

  publicStatus(token) {
    this.purge();
    const session = this.findByToken(token);
    if (!session) return null;
    return {
      open: this.isUploadOpen(session),
      expiresAt: session.expiresAt,
      received: session.photos.length,
      remaining: Math.max(0, MAX_PHOTOS - session.photos.length),
      maxPhotos: MAX_PHOTOS,
      maxBytes: MAX_PHOTO_BYTES
    };
  }

  /**
   * Validate + store one uploaded photo.
   * Returns { photo } or { error, status } with Bengali error text.
   */
  addPhoto(token, { filename, declaredMime, buffer }) {
    this.purge();
    const data = this.load();
    const hash = TOKEN_RE.test(String(token || "")) ? hashToken(token) : "";
    const session = data.sessions.find((s) => s.tokenHash === hash);
    if (!session) {
      return { status: 404, error: "এই আপলোড লিংকটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।" };
    }
    const reject = (status, error) => {
      session.invalidAttempts = (session.invalidAttempts || 0) + 1;
      if (session.invalidAttempts > MAX_INVALID_ATTEMPTS && !session.closedAt) {
        session.closedAt = this.now();
      }
      this.save(data);
      return { status, error };
    };
    if (session.closedAt) {
      return reject(410, "এই আপলোড সেশনটি বন্ধ করা হয়েছে। দোকান থেকে নতুন QR কোড নিন।");
    }
    if (session.expiresAt <= this.now()) {
      return reject(410, "আপলোডের সময় (৫ মিনিট) শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।");
    }
    if (session.photos.length >= MAX_PHOTOS) {
      return reject(409, `সর্বোচ্চ ${MAX_PHOTOS}টি ছবি পাঠানো যাবে। সীমা পূর্ণ হয়েছে।`);
    }
    if (!buffer || buffer.length === 0) {
      return reject(400, "ছবি পাওয়া যায়নি। আবার চেষ্টা করুন।");
    }
    if (buffer.length > MAX_PHOTO_BYTES) {
      return reject(413, "প্রতিটি ছবির সাইজ সর্বোচ্চ ২ এমবি হতে হবে। ছোট করে আবার পাঠান।");
    }
    const mime = detectImageMime(buffer);
    if (!mime || !ALLOWED_MIME.has(mime)) {
      return reject(415, "শুধুমাত্র JPG, PNG অথবা WebP ছবি পাঠানো যাবে।");
    }
    if (declaredMime && declaredMime !== mime && !(declaredMime === "image/jpg" && mime === "image/jpeg")) {
      return reject(415, "ছবির ধরন মিলছে না। আসল JPG, PNG অথবা WebP ছবি পাঠান।");
    }

    const now = this.now();
    const photoId = crypto.randomBytes(9).toString("hex");
    const file = `${session.id}_${photoId}.${extForMime(mime)}`;
    // Memory first (async disk write below): the photo must reach the
    // studio canvas even if deployment disk is read-only or stalling.
    this.memoryPhotos.set(file, buffer);
    fs.promises.mkdir(this.filesDir, { recursive: true })
      .then(() => fs.promises.writeFile(path.join(this.filesDir, file), buffer))
      .catch((err) => {
        console.warn("myqr: photo kept in memory (disk unavailable):", err?.message || err);
      });
    const photo = {
      id: photoId,
      filename: sanitizeFilename(filename),
      mime,
      size: buffer.length,
      createdAt: now,
      deleteAt: now + PHOTO_TTL_MS,
      file
    };
    session.photos.push(photo);
    this.save(data);
    return { photo, received: session.photos.length, remaining: MAX_PHOTOS - session.photos.length };
  }

  closeSession(sessionId, ownerKey) {
    const data = this.load();
    const session = data.sessions.find((s) => s.id === sessionId && this.matchesOwner(s, ownerKey));
    if (!session) return null;
    if (!session.closedAt) session.closedAt = this.now();
    this.save(data);
    return session;
  }

  deletePhoto(sessionId, ownerKey, photoId) {
    const data = this.load();
    const session = data.sessions.find((s) => s.id === sessionId && this.matchesOwner(s, ownerKey));
    if (!session) return null;
    const idx = session.photos.findIndex((p) => p.id === photoId);
    if (idx === -1) return null;
    const [removed] = session.photos.splice(idx, 1);
    fs.promises.unlink(path.join(this.filesDir, removed.file)).catch(() => {});
    this.memoryPhotos.delete(removed.file);
    this.save(data);
    return session;
  }

  photoBuffer(session, photo) {
    return this.memoryPhotos.get(photo.file) || null;
  }

  photoFilePath(session, photo) {
    const full = path.join(this.filesDir, photo.file);
    if (!full.startsWith(this.filesDir)) return null;
    return full;
  }

  /** Owner-facing view (no token hash, no filesystem paths). */
  ownerView(session) {
    return {
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      closedAt: session.closedAt,
      open: this.isUploadOpen(session),
      maxPhotos: MAX_PHOTOS,
      photos: session.photos.map((p) => ({
        id: p.id,
        filename: p.filename,
        mime: p.mime,
        size: p.size,
        createdAt: p.createdAt,
        deleteAt: p.deleteAt,
        url: `/api/hub/myqr/session/${session.id}/photos/${p.id}`
      }))
    };
  }
}

/** Mobile customer upload page (no login). Token is validated by caller. */
function renderUploadPage(token) {
  const safeToken = TOKEN_RE.test(String(token || "")) ? String(token) : "";
  return `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ছবি পাঠান — সেরা বিজনেস হাব</title>
<style>
  *{box-sizing:border-box} body{margin:0;background:#0b1117;color:#f8fafc;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px 16px 40px}
  .card{max-width:480px;margin:0 auto;background:#17212d;border:1px solid #263445;border-radius:18px;padding:22px}
  h1{font-size:20px;margin:0 0 6px} p{color:#94a3b8;font-size:14px;line-height:1.6;margin:6px 0}
  .timer{color:#10b981;font-weight:700;font-variant-numeric:tabular-nums}
  label.pick{display:block;margin:18px 0 12px;border:2px dashed #263445;border-radius:14px;padding:26px 16px;text-align:center;cursor:pointer;background:#111827}
  label.pick strong{color:#10b981}
  button{width:100%;border:0;border-radius:12px;padding:14px;font-size:16px;font-weight:700;background:#10b981;color:#06281c;cursor:pointer}
  button:disabled{opacity:.45;cursor:not-allowed}
  ul{list-style:none;padding:0;margin:14px 0 0} li{font-size:13px;padding:8px 10px;border:1px solid #263445;border-radius:10px;margin-top:8px;background:#111827;word-break:break-all}
  li.ok{border-color:#10b981;color:#6ee7b7} li.err{border-color:#ef4444;color:#fca5a5}
  .note{font-size:12px;color:#64748b}
</style>
</head>
<body>
<div class="card">
  <h1>📸 দোকানে ছবি পাঠান</h1>
  <p id="status">লিংক যাচাই করা হচ্ছে…</p>
  <p>সর্বোচ্চ <b>১০টি</b> ছবি পাঠাতে পারবেন, প্রতিটি সর্বোচ্চ <b>২ এমবি</b> (JPG, PNG বা WebP)।</p>
  <label class="pick" for="files"><strong>ছবি বেছে নিন</strong><br><span class="note">গ্যালারি থেকে একসাথে একাধিক ছবি বাছা যাবে</span></label>
  <input id="files" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
  <button id="send" disabled>ছবি পাঠান</button>
  <ul id="list"></ul>
  <p class="note">ছবিগুলো শুধু এই দোকানের স্টুডিওতেই যাবে এবং ১২ ঘণ্টা পর স্বয়ংক্রিয়ভাবে মুছে যাবে।</p>
</div>
<script>
(function(){
  var token = ${JSON.stringify(safeToken)};
  var statusEl = document.getElementById('status');
  var listEl = document.getElementById('list');
  var input = document.getElementById('files');
  var sendBtn = document.getElementById('send');
  var remaining = 0, expiresAt = 0, timer = null;
  function bn(n){ return String(n).replace(/\\d/g, function(d){ return '০১২৩৪৫৬৭৮৯'[d]; }); }
  function tick(){
    var left = Math.max(0, Math.round((expiresAt - Date.now())/1000));
    var m = Math.floor(left/60), s = left % 60;
    statusEl.innerHTML = left > 0
      ? 'আপলোড চালু আছে — বাকি সময় <span class="timer">' + bn(m) + ':' + bn(String(s).padStart(2,'0')) + '</span> • আরও ' + bn(remaining) + 'টি ছবি পাঠাতে পারবেন'
      : 'আপলোডের সময় শেষ হয়ে গেছে। দোকান থেকে নতুন QR কোড নিন।';
    if (left <= 0) { sendBtn.disabled = true; clearInterval(timer); }
  }
  function refresh(){
    return fetchTimeout('/api/hub/myqr/public/' + token, {}, 15000).then(function(r){ return r.json().then(function(d){ return {ok:r.ok, d:d}; }); })
      .then(function(x){
        if (!x.ok || !x.d.open) {
          statusEl.textContent = (x.d && x.d.error) || 'এই লিংকের মেয়াদ শেষ। দোকান থেকে নতুন QR কোড নিন।';
          sendBtn.disabled = true; return;
        }
        remaining = x.d.remaining; expiresAt = x.d.expiresAt;
        clearInterval(timer); tick(); timer = setInterval(tick, 1000);
        updateSend();
      }).catch(function(){ statusEl.textContent = 'সংযোগ করা যাচ্ছে না। ইন্টারনেট পরীক্ষা করুন।'; });
  }
  function updateSend(){ sendBtn.disabled = !(input.files && input.files.length && remaining > 0); }
  input.addEventListener('change', function(){
    listEl.innerHTML = '';
    Array.prototype.forEach.call(input.files, function(f){
      var li = document.createElement('li');
      li.textContent = f.name + ' (' + (f.size/1024).toFixed(0) + ' KB)' + (f.size > 2*1024*1024 ? ' — বড় ছবি, ছোট করে পাঠানো হবে' : '');
      listEl.appendChild(li);
    });
    updateSend();
  });
  function readAsDataUrl(file){
    return new Promise(function(resolve, reject){
      var r = new FileReader();
      r.onload = function(){ resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }
  // Phone photos are usually >2MB: shrink in the browser instead of
  // rejecting, so transfer actually works from a customer phone.
  function shrink(file){
    if (file.size <= 2*1024*1024) return readAsDataUrl(file);
    return new Promise(function(resolve, reject){
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function(){
        try {
          var scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          var q = 0.85, out = canvas.toDataURL('image/jpeg', q);
          while (out.length > 2.6*1024*1024 && q > 0.4) { q -= 0.15; out = canvas.toDataURL('image/jpeg', q); }
          resolve(out);
        } catch(e){ URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error('img')); };
      img.src = url;
    });
  }
  function fetchTimeout(url, opts, ms){
    return new Promise(function(resolve, reject){
      var done = false;
      var timer = setTimeout(function(){ if(!done){ done=true; reject(new Error('timeout')); } }, ms);
      fetch(url, opts).then(function(r){ if(!done){ done=true; clearTimeout(timer); resolve(r); } },
        function(e){ if(!done){ done=true; clearTimeout(timer); reject(e); } });
    });
  }
  sendBtn.addEventListener('click', function(){
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    sendBtn.disabled = true;
    var chain = Promise.resolve();
    files.forEach(function(file, i){
      chain = chain.then(function(){
        var li = listEl.children[i];
        return shrink(file).then(function(dataUrl){
          return fetchTimeout('/api/hub/myqr/upload/' + token, {
            method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ filename: file.name, dataUrl: dataUrl })
          }, 45000).then(function(r){ return r.json().then(function(d){ return {ok:r.ok, d:d}; }); })
          .then(function(x){
            if (li) {
              li.className = x.ok ? 'ok' : 'err';
              li.textContent = file.name + (x.ok ? ' — পাঠানো হয়েছে ✓' : ' — ' + ((x.d && x.d.error) || 'পাঠানো যায়নি'));
            }
            if (x.ok && typeof x.d.remaining === 'number') remaining = x.d.remaining;
          });
        }).catch(function(){ if (li) { li.className='err'; li.textContent = file.name + ' — সংযোগ সমস্যা'; } });
      });
    });
    chain.then(function(){ input.value=''; refresh(); });
  });
  refresh();
})();
</script>
</body>
</html>`;
}

module.exports = {
  MyQrStore,
  renderUploadPage,
  detectImageMime,
  hashToken,
  SESSION_TTL_MS,
  PHOTO_TTL_MS,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES
};
