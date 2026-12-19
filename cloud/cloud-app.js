import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, setPersistence, browserLocalPersistence, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js";

const PUBLIC_CFG = {
  projectId: "gen-lang-client-0050429980",
  appId: "1:430392829983:web:55c08652b088f4f0d18d2a",
  apiKey: "AIzaSyCVj0rHsze4z6hFK6w-xdocbRbytUbKQP8",
  authDomain: "gen-lang-client-0050429980.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-business-d3116d84-5b83-4553-9b41-ce75173d8ffe",
  storageBucket: "gen-lang-client-0050429980.firebasestorage.app",
  messagingSenderId: "430392829983"
};

let cfg = await fetch("/api/firebase-config").then(r => r.ok ? r.json() : {}).catch(() => ({}));
if (!cfg || !cfg.apiKey) cfg = PUBLIC_CFG;
const fbApp = cfg.apiKey ? initializeApp(cfg) : null;
const auth = fbApp ? getAuth(fbApp) : null;
const provider = fbApp ? new GoogleAuthProvider() : null;
const storage = fbApp ? getStorage(fbApp) : null;

let user = null;
let wsToken = "";
let wsRegisterMode = false;
let parentId = "";
let names = [];
let fallbackActive = false;

if (provider) provider.setCustomParameters({ prompt: "select_account" });
if (auth) setPersistence(auth, browserLocalPersistence).catch(() => {});

const $ = id => document.getElementById(id);
const fmt = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(2) + " GB";
const QUOTA = 10 * 1024 * 1024 * 1024;
const MAX_FILE = 50 * 1024 * 1024;
const SAFE_PREVIEW_IMAGE_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;
const SAFE_PREVIEW_VIDEO_RE = /^video\/(?:mp4|webm)$/i;

function cleanFileName(name) {
  return String(name || "file").replace(/[\\/\0-\x1f\x7f]/g, "_").slice(0, 180) || "file";
}

function randomHex(byteCount = 16) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

function openIdb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("sera-cloud-idb", 1);
    r.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains("folders")) d.createObjectStore("folders", { keyPath: "id" });
      if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
      if (!d.objectStoreNames.contains("blobs")) d.createObjectStore("blobs", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function idbAll(s) {
  const d = await openIdb();
  return new Promise((res, rej) => {
    const r = d.transaction(s, "readonly").objectStore(s).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}

async function idbGet(s, k) {
  const d = await openIdb();
  return new Promise((res, rej) => {
    const r = d.transaction(s, "readonly").objectStore(s).get(k);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
}

async function idbPut(s, v) {
  const d = await openIdb();
  return new Promise((res, rej) => {
    const tx = d.transaction(s, "readwrite");
    tx.objectStore(s).put(v);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function idbDel(s, k) {
  const d = await openIdb();
  return new Promise((res, rej) => {
    const tx = d.transaction(s, "readwrite");
    tx.objectStore(s).delete(k);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

function ownerUid() {
  return user?.uid || "local-workspace";
}

async function tryFbUpload(id, f) {
  if (!storage || !user || typeof user.getIdToken !== "function") return null;
  const p = `cloudDrive/${user.uid}/${id}_${f.name.replace(/[^\w.-]/g, "_")}`;
  try {
    const t = uploadBytesResumable(ref(storage, p), f, { contentType: f.type || "application/octet-stream" });
    await new Promise((res, rej) => {
      const tm = setTimeout(() => {
        try { t.cancel(); } catch {}
        rej(Error("timeout"));
      }, 12000);
      t.on("state_changed", null, e => { clearTimeout(tm); rej(e); }, () => { clearTimeout(tm); res(); });
    });
    return { storagePath: p, fileUrl: await getDownloadURL(t.snapshot.ref) };
  } catch {
    return null;
  }
}

async function fallbackReq(path, opts = {}) {
  const m = (opts.method || "GET").toUpperCase();
  const uid = ownerUid();
  if (path === "me" && m === "GET") {
    const fs = (await idbAll("files")).filter(x => x.owner_uid === uid);
    return {
      user: {
        email: user?.email || "",
        name: user?.displayName || user?.email || "Browser / Firebase Drive",
        admin: false,
        localMode: typeof user?.getIdToken !== "function"
      },
      usedBytes: fs.reduce((s, x) => s + (+x.size || 0), 0),
      quotaBytes: QUOTA
    };
  }
  if (path.startsWith("files") && m === "GET") {
    const p = new URLSearchParams(path.includes("?") ? path.slice(path.indexOf("?")) : "").get("parent") || "";
    return {
      files: (await idbAll("files")).filter(x => x.owner_uid === uid && (x.parent_id || "") === p).sort((a, b) => (b.created_at || 0) - (a.created_at || 0)),
      folders: (await idbAll("folders")).filter(x => x.owner_uid === uid && (x.parent_id || "") === p).sort((a, b) => a.name.localeCompare(b.name))
    };
  }
  if (path === "folders" && m === "POST") {
    const b = typeof opts.body === "string" ? JSON.parse(opts.body) : (opts.body || {});
    const name = String(b.name || "").replace(/[\\/\0-\x1f\x7f]/g, "_").trim();
    if (!name) throw Error("Folder name required.");
    const id = crypto.randomUUID();
    await idbPut("folders", { id, owner_uid: uid, name, parent_id: b.parentId || null, created_at: Date.now() });
    return { id, name };
  }
  if (path.startsWith("folders/") && m === "DELETE") {
    const root = path.slice(8);
    const allF = (await idbAll("folders")).filter(x => x.owner_uid === uid);
    const del = new Set([root]);
    let ch = true;
    while (ch) {
      ch = false;
      for (const f of allF) {
        if (f.parent_id && del.has(f.parent_id) && !del.has(f.id)) {
          del.add(f.id);
          ch = true;
        }
      }
    }
    for (const fl of (await idbAll("files")).filter(x => x.owner_uid === uid)) {
      if (fl.parent_id && del.has(fl.parent_id)) {
        if (fl.storagePath && storage) try { await deleteObject(ref(storage, fl.storagePath)); } catch {}
        await idbDel("blobs", fl.id).catch(() => {});
        await idbDel("files", fl.id);
      }
    }
    for (const fid of del) await idbDel("folders", fid);
    return { ok: true };
  }
  if (path.startsWith("upload") && m === "POST") {
    const sp = new URLSearchParams(path.includes("?") ? path.slice(path.indexOf("?")) : "");
    const f = opts.body;
    const sz = Number(f?.size) || 0;
    if (!sz || sz > MAX_FILE) throw Error("File must be 1 byte to 50 MB.");
    const id = crypto.randomUUID();
    const fb = await tryFbUpload(id, f);
    await idbPut("blobs", { id, blob: f });
    await idbPut("files", {
      id,
      owner_uid: uid,
      name: cleanFileName(sp.get("name") || f.name || "file"),
      mime_type: f.type || "application/octet-stream",
      size: sz,
      parent_id: sp.get("parent") || null,
      created_at: Date.now(),
      storageKind: fb ? "firebase" : "idb",
      storagePath: fb?.storagePath || "",
      fileUrl: fb?.fileUrl || ""
    });
    return { id, size: sz };
  }
  if (path.startsWith("delete/") && m === "DELETE") {
    const id = path.slice(7);
    const rec = await idbGet("files", id);
    if (rec && rec.owner_uid === uid) {
      if (rec.storagePath && storage) try { await deleteObject(ref(storage, rec.storagePath)); } catch {}
      await idbDel("blobs", id).catch(() => {});
      await idbDel("files", id);
    }
    return { ok: true };
  }
  if (path.startsWith("share/") && m === "POST") {
    const rec = await idbGet("files", path.slice(6));
    if (rec?.fileUrl) return { url: rec.fileUrl };
    throw Error("Share link সার্ভার স্টোরেজ ছাড়া তৈরি হবে না; Preview বা Download ব্যবহার করুন।");
  }
  throw Error("Unsupported operation");
}

async function authHeaders(extra = {}) {
  const headers = { "x-requested-with": "fetch", ...extra };
  if (user && typeof user.getIdToken === "function") headers.authorization = "Bearer " + await user.getIdToken();
  else if (wsToken) headers.authorization = "Bearer " + wsToken;
  return headers;
}

async function api(path, opts = {}) {
  if (fallbackActive || user?.staticLocal) return fallbackReq(path, opts);
  try {
    const res = await fetch("/api/cloud/" + path, { ...opts, headers: await authHeaders(opts.headers || {}) });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json().catch(() => ({})) : {};
    if (res.ok && ct.includes("application/json")) return data;
    if ([404, 405, 501, 503].includes(res.status) || data?.storageFallback || !ct.includes("application/json") || (res.status === 401 && typeof user?.getIdToken !== "function")) {
      fallbackActive = true;
      return fallbackReq(path, opts);
    }
    throw Error(data.error || "Request failed");
  } catch (e) {
    if (e?.message === "Failed to fetch" || e?.name === "TypeError") {
      fallbackActive = true;
      return fallbackReq(path, opts);
    }
    throw e;
  }
}

function status(s) {
  $("status").textContent = s;
}

function btn(label, fn, kind = "alt") {
  const b = document.createElement("button");
  b.className = "btn " + kind;
  b.textContent = label;
  b.onclick = fn;
  return b;
}

function card(icon, name, meta) {
  const el = document.createElement("article");
  el.className = "item";
  const i = document.createElement("div");
  i.className = "icon";
  i.textContent = icon;
  const n = document.createElement("div");
  n.className = "name";
  n.textContent = name;
  const m = document.createElement("div");
  m.className = "small";
  m.textContent = meta;
  const a = document.createElement("div");
  a.className = "toolbar";
  el.append(i, n, m, a);
  return { el, actions: a };
}

async function load() {
  const me = await api("me");
  $("who").textContent = me.user.localMode ? "Browser Drive (Cloud Storage)" : (me.user.name || me.user.email);
  $("usage").textContent = fmt(me.usedBytes) + " / 10 GB";
  $("usedbar").style.width = Math.min(100, me.usedBytes / me.quotaBytes * 100) + "%";
  $("adminbox").classList.toggle("hidden", !me.user.admin);
  if (me.user.admin) loadAdmin();
  const d = await api("files?parent=" + encodeURIComponent(parentId));
  $("crumb").textContent = "My Drive" + (names.length ? " / " + names.join(" / ") : "");
  $("items").replaceChildren();
  for (const f of d.folders) {
    const c = card("📁", f.name, "Folder");
    c.el.onclick = () => { parentId = f.id; names.push(f.name); load(); };
    c.actions.append(
      btn("Open", () => { parentId = f.id; names.push(f.name); load(); }),
      btn("Delete", async e => { e.stopPropagation(); await api("folders/" + f.id, { method: "DELETE" }); await load(); }, "danger")
    );
    $("items").append(c.el);
  }
  for (const f of d.files) {
    const c = card(f.mime_type.startsWith("image/") ? "🖼️" : f.mime_type.startsWith("video/") ? "🎬" : "📄", f.name, fmt(f.size));
    c.actions.append(
      btn("Preview", () => preview(f)),
      btn("Download", () => download(f)),
      btn("Share", () => share(f)),
      btn("Delete", () => remove(f), "danger")
    );
    $("items").append(c.el);
  }
  if (!d.files.length && !d.folders.length) $("items").textContent = "এই ফোল্ডার খালি।";
}

async function upload() {
  const fs = [...$("pick").files];
  if (!fs.length) return status("আগে ফাইল নির্বাচন করুন।");
  for (const f of fs) {
    if (f.size > MAX_FILE) { status(f.name + ": সর্বোচ্চ 50 MB"); continue; }
    status("Uploading: " + f.name);
    await api("upload?name=" + encodeURIComponent(f.name) + "&parent=" + encodeURIComponent(parentId) + "&size=" + f.size, {
      method: "POST",
      headers: { "content-type": f.type || "application/octet-stream" },
      body: f
    });
  }
  $("pick").value = "";
  status("Upload সম্পন্ন।");
  await load();
}

async function readBlob(f, mode) {
  if (fallbackActive || f.storageKind === "idb" || f.storageKind === "firebase") {
    const rec = await idbGet("blobs", f.id).catch(() => null);
    if (rec?.blob) return rec.blob;
    if (f.fileUrl) {
      const r = await fetch(f.fileUrl);
      if (r.ok) return r.blob();
    }
  }
  const r = await fetch(`/api/cloud/${mode}/${f.id}`, { headers: await authHeaders() });
  if (!r.ok) throw Error("File error");
  return r.blob();
}

async function preview(f) {
  try {
    const b = await readBlob(f, "preview");
    const u = URL.createObjectURL(b);
    $("previewname").textContent = f.name;
    $("previewbody").replaceChildren();
    let el;
    const mime = String(f.mime_type || b.type || "").split(";")[0].trim().toLowerCase();
    if (SAFE_PREVIEW_IMAGE_RE.test(mime)) {
      el = document.createElement("img");
      el.src = u;
      el.alt = f.name;
    } else if (SAFE_PREVIEW_VIDEO_RE.test(mime)) {
      el = document.createElement("video");
      el.src = u;
      el.controls = true;
    } else if (mime === "application/pdf") {
      el = document.createElement("iframe");
      el.src = u;
    } else {
      el = document.createElement("p");
      el.textContent = "এই ফাইলের preview নেই; Download ব্যবহার করুন।";
    }
    $("previewbody").append(el);
    $("preview").showModal();
    $("closepreview").onclick = () => { $("preview").close(); URL.revokeObjectURL(u); };
  } catch (e) {
    status(e.message);
  }
}

async function download(f) {
  try {
    const b = await readBlob(f, "download");
    const u = URL.createObjectURL(b);
    const a = document.createElement("a");
    a.href = u;
    a.download = cleanFileName(f.name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 1500);
  } catch (e) {
    status(e.message);
  }
}

async function share(f) {
  try {
    const d = await api("share/" + f.id, { method: "POST" });
    await navigator.clipboard?.writeText(d.url).catch(() => {});
    status("Share link তৈরি হয়েছে: " + d.url);
  } catch (e) {
    status(e.message);
  }
}

async function remove(f) {
  await api("delete/" + f.id, { method: "DELETE" });
  await load();
}

async function loadAdmin() {
  try {
    const d = await api("admin");
    $("adminstats").textContent = "Files: " + d.totals.files + " · Used: " + fmt(d.totals.bytes);
    $("adminusers").textContent = "Users (UID): " + d.users.length;
  } catch (e) {
    $("adminstats").textContent = e.message;
  }
}

function showLoginStatus(msg) {
  if ($("signedout-status")) $("signedout-status").textContent = msg || "";
  status(msg || "");
}

function formatAuthError(e) {
  const code = e?.code || "";
  if (code === "auth/unauthorized-domain") return `Google লগইন করতে ${location.hostname} Firebase Authorized domains-এ যোগ করতে হবে, অথবা উপরের ইমেইল ও পাসওয়ার্ড ফর্ম দিয়ে সরাসরি লগইন করুন।`;
  if (code === "auth/popup-blocked") return "ব্রাউজার পপআপ ব্লক করেছে। উপরের ইমেইল/পাসওয়ার্ড দিয়ে লগইন করুন বা পপআপ অনুমতি দিন।";
  if (code === "auth/popup-closed-by-user") return "লগইন পপআপ বন্ধ করা হয়েছে।";
  return e?.message || "লগইন করা যায়নি।";
}

function applyCloudUser(u) {
  user = u;
  $("login").classList.toggle("hidden", !!u);
  $("logout").classList.toggle("hidden", !u);
  $("signedout").classList.toggle("hidden", !!u);
  $("app").classList.toggle("hidden", !u);
  if (u) {
    showLoginStatus("");
    load().catch(e => status(e.message));
  }
}

async function legacySha256Hex(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

async function hashStr(pass, salt) {
  const cleanSalt = String(salt || "");
  if (crypto.subtle && typeof crypto.subtle.importKey === "function" && typeof crypto.subtle.deriveBits === "function") {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: new TextEncoder().encode(cleanSalt), iterations: 100000, hash: "SHA-256" },
      key,
      256
    );
    return "pbkdf2$100000$" + [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
  }
  return legacySha256Hex(`${cleanSalt}:${pass}`);
}

async function verifyPasswordHash(pass, salt, storedHash) {
  const target = String(storedHash || "");
  if (target.startsWith("pbkdf2$")) {
    return (await hashStr(pass, salt)) === target;
  }
  return (await legacySha256Hex(`${salt}:${pass}`)) === target;
}

$("ws-toggle").onclick = () => {
  wsRegisterMode = !wsRegisterMode;
  $("ws-name").style.display = wsRegisterMode ? "block" : "none";
  $("ws-name").required = wsRegisterMode;
  $("ws-submit").textContent = wsRegisterMode ? "অ্যাকাউন্ট তৈরি ও লগইন" : "লগইন করুন";
  $("ws-toggle").textContent = wsRegisterMode ? "আগের অ্যাকাউন্টে লগইন" : "নতুন অ্যাকাউন্ট";
  showLoginStatus("");
};

$("ws-cloud-form").onsubmit = async e => {
  e.preventDefault();
  showLoginStatus("");
  try {
    const id = $("ws-id").value.trim().toLowerCase();
    const pass = $("ws-pass").value;
    const name = $("ws-name").value.trim();
    const path = wsRegisterMode ? "/api/auth/register" : "/api/auth/login";
    let res = null;
    let data = null;
    try {
      res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-requested-with": "fetch" },
        body: JSON.stringify({ name, identifier: id, password: pass })
      });
      if ((res.headers.get("content-type") || "").includes("application/json")) {
        data = await res.json().catch(() => null);
      }
    } catch {}
    if (res && res.ok && data?.user) {
      wsToken = data.token || "";
      e.target.reset();
      applyCloudUser(data.user);
      return;
    }
    if (res && data?.error && ![404, 405, 501].includes(res.status)) {
      throw Error(data.error);
    }
    const accs = JSON.parse(localStorage.getItem("sera-static-ws-users") || "{}");
    if (wsRegisterMode) {
      if (accs[id]) throw Error("অ্যাকাউন্ট আগে থেকেই আছে।");
      const salt = randomHex(16);
      const uid = "ws_loc_" + Date.now().toString(36) + "_" + randomHex(4);
      accs[id] = {
        uid,
        identifier: id,
        displayName: name || id.split("@")[0] || "User",
        salt,
        hash: await hashStr(pass, salt)
      };
      localStorage.setItem("sera-static-ws-users", JSON.stringify(accs));
    }
    const rec = accs[id];
    if (!rec || !(await verifyPasswordHash(pass, rec.salt, rec.hash))) {
      throw Error("ইমেইল/মোবাইল বা পাসওয়ার্ড সঠিক নয়।");
    }
    const u = { uid: rec.uid, email: id, displayName: rec.displayName, workspaceAuth: true, staticLocal: true };
    localStorage.setItem("sera-static-ws-session", JSON.stringify(u));
    e.target.reset();
    applyCloudUser(u);
  } catch (err) {
    showLoginStatus(err.message);
  }
};

$("login").onclick = async () => {
  if (!auth || !provider) {
    showLoginStatus("ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।");
    return;
  }
  showLoginStatus("");
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e?.code === "auth/popup-blocked" && window.self === window.top) {
      signInWithRedirect(auth, provider).catch(err => showLoginStatus(formatAuthError(err)));
      return;
    }
    showLoginStatus(formatAuthError(e));
  }
};

$("logout").onclick = async () => {
  wsToken = "";
  localStorage.removeItem("sera-static-ws-session");
  await fetch("/api/auth/logout", { method: "POST", headers: { "x-requested-with": "fetch" } }).catch(() => {});
  if (auth) await signOut(auth).catch(() => {});
  applyCloudUser(null);
};

$("upload").onclick = () => upload().catch(e => status(e.message));
$("newfolder").onclick = async () => {
  const name = $("pick")?.dataset?.pendingFolder || window.document.getElementById("newfolder-input")?.value;
  const fname = name || prompt("Folder name");
  if (!fname) return;
  await api("folders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: fname, parentId }) });
  load();
};
$("home").onclick = () => { parentId = ""; names = []; load(); };
$("refresh").onclick = () => load().catch(e => status(e.message));

if (auth) {
  getRedirectResult(auth).catch(e => showLoginStatus(formatAuthError(e)));
  onAuthStateChanged(auth, async u => {
    if (u) { applyCloudUser(u); return; }
    const r = await fetch("/api/auth/me").catch(() => null);
    const ct = r?.headers?.get("content-type") || "";
    const ws = r && r.ok && ct.includes("application/json") ? await r.json().catch(() => null) : null;
    if (ws && ws.authenticated) { applyCloudUser(ws.user); return; }
    const saved = JSON.parse(localStorage.getItem("sera-static-ws-session") || "null");
    applyCloudUser(saved && saved.uid ? saved : null);
  });
} else {
  $("login").classList.add("hidden");
  $("signedout").classList.add("hidden");
  $("app").classList.remove("hidden");
  load().catch(e => status(e.message));
}
