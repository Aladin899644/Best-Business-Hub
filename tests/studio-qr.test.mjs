import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { MyQrStore, detectImageMime, MAX_PHOTOS, MAX_PHOTO_BYTES } = require("../lib/myqr-sessions.js");
const { composeAiInstructions, sanitizeInstructions } = require("../lib/ai-photo-prompt.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myqr-test-"));
let now = 1_700_000_000_000;
const store = new MyQrStore(tmp, () => now);

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 2)
]);
const webp = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x40, 0, 0, 0]),
  Buffer.from("WEBP", "ascii"),
  Buffer.alloc(32, 3)
]);

// Magic-byte detection
assert.equal(detectImageMime(jpeg), "image/jpeg");
assert.equal(detectImageMime(png), "image/png");
assert.equal(detectImageMime(webp), "image/webp");
assert.equal(detectImageMime(Buffer.from("not an image at all")), null);

// Session creation: unguessable token, raw token never persisted
const { session, token } = store.createSession("user:owner@example.com");
assert.ok(token.length >= 32);
assert.equal(session.expiresAt - session.createdAt, 5 * 60 * 1000);
await store.flush();
const indexRaw = fs.readFileSync(path.join(tmp, "myqr", "sessions.json"), "utf8");
assert.ok(!indexRaw.includes(token), "raw token must not be stored");

// Public status + valid uploads (same-number shops are irrelevant here:
// routing is by token, ownership by account key)
let st = store.publicStatus(token);
assert.equal(st.open, true);
assert.equal(st.remaining, MAX_PHOTOS);

let r = store.addPhoto(token, { filename: "a.jpg", declaredMime: "image/jpeg", buffer: jpeg });
assert.ok(r.photo, "jpeg accepted");
r = store.addPhoto(token, { filename: "b.png", declaredMime: "image/png", buffer: png });
assert.ok(r.photo, "png accepted");
r = store.addPhoto(token, { filename: "c.webp", declaredMime: "image/webp", buffer: webp });
assert.ok(r.photo, "webp accepted");
assert.equal(r.received, 3);

// Validation failures
r = store.addPhoto(token, { filename: "big.jpg", declaredMime: "image/jpeg", buffer: Buffer.concat([jpeg, Buffer.alloc(MAX_PHOTO_BYTES, 1)]) });
assert.equal(r.status, 413, "oversize rejected");
r = store.addPhoto(token, { filename: "fake.jpg", declaredMime: "image/jpeg", buffer: Buffer.from("plain text pretending to be a photo......") });
assert.equal(r.status, 415, "bad magic rejected");
r = store.addPhoto(token, { filename: "mismatch.png", declaredMime: "image/png", buffer: jpeg });
assert.equal(r.status, 415, "declared/actual mime mismatch rejected");
r = store.addPhoto("invalid-token-value-that-is-long-enough", { filename: "x.jpg", declaredMime: "image/jpeg", buffer: jpeg });
assert.equal(r.status, 404, "unknown token rejected");

// Owner isolation
assert.ok(store.findOwned(session.id, "user:owner@example.com"));
assert.equal(store.findOwned(session.id, "user:other@example.com"), null);
const firstPhotoId = store.findOwned(session.id, "user:owner@example.com").photos[0].id;
assert.equal(store.deletePhoto(session.id, "user:other@example.com", firstPhotoId), null);

// Fill to the 10-photo cap
for (let i = store.findOwned(session.id, "user:owner@example.com").photos.length; i < MAX_PHOTOS; i += 1) {
  r = store.addPhoto(token, { filename: `p${i}.jpg`, declaredMime: "image/jpeg", buffer: jpeg });
  assert.ok(r.photo, `photo ${i + 1} accepted`);
}
r = store.addPhoto(token, { filename: "extra.jpg", declaredMime: "image/jpeg", buffer: jpeg });
assert.equal(r.status, 409, "11th photo rejected");

// Delete frees a slot
const owned = store.findOwned(session.id, "user:owner@example.com");
const afterDelete = store.deletePhoto(session.id, "user:owner@example.com", owned.photos[0].id);
assert.equal(afterDelete.photos.length, MAX_PHOTOS - 1);

// Upload window expiry (5 minutes)
now += 5 * 60 * 1000 + 1000;
st = store.publicStatus(token);
assert.equal(st.open, false);
r = store.addPhoto(token, { filename: "late.jpg", declaredMime: "image/jpeg", buffer: jpeg });
assert.equal(r.status, 410, "upload after 5 minutes rejected");
// Photos still visible to owner after upload window closes
assert.equal(store.findOwned(session.id, "user:owner@example.com").photos.length, MAX_PHOTOS - 1);

// Closed session rejects uploads
const second = store.createSession("user:owner@example.com");
store.closeSession(second.session.id, "user:owner@example.com");
r = store.addPhoto(second.token, { filename: "x.jpg", declaredMime: "image/jpeg", buffer: jpeg });
assert.equal(r.status, 410, "closed session rejected");

// 12-hour auto-delete
now += 12 * 60 * 60 * 1000;
const purged = store.purge();
assert.ok(purged.removedPhotos >= MAX_PHOTOS - 1, "expired photos purged");
assert.equal(store.findOwned(session.id, "user:owner@example.com"), null, "dead session removed");
const filesLeft = fs.existsSync(path.join(tmp, "myqr", "files"))
  ? fs.readdirSync(path.join(tmp, "myqr", "files"))
  : [];
assert.equal(filesLeft.length, 0, "photo files deleted from disk");

// Prompt composition: outfit + chips + custom, unknown chips dropped
assert.deepEqual(sanitizeInstructions(["beauty", "bogus", "beauty", "remove-cap"]), ["beauty", "remove-cap"]);
const prompt = composeAiInstructions({
  mode: "generate",
  bgColor: "#2563eb",
  outfitPreset: "panjabi",
  faceEnhance: true,
  preserveSkinTone: true,
  lightingCorrection: false,
  instructions: ["studio-light", "button-shirt", "unknown-chip"],
  customPrompt: "হালকা হাসি"
});
assert.match(prompt, /panjabi/i);
assert.match(prompt, /#2563eb/);
assert.match(prompt, /studio lighting/i);
assert.match(prompt, /buttons closed/i);
assert.match(prompt, /হালকা হাসি/);
assert.ok(!prompt.includes("unknown-chip"));
const enhancePrompt = composeAiInstructions({ mode: "enhance", outfitPreset: "saree", instructions: [] });
assert.match(enhancePrompt, /original clothing/i, "enhance keeps original outfit");


// --- Regression: My QR live hang (2026-12-21) ---
// 1) Unwritable storage (parent is a file): session creation still succeeds from memory.
fs.writeFileSync(path.join(tmp, "not-a-dir"), "x");
const roStore = new MyQrStore(path.join(tmp, "not-a-dir", "storage"), () => now);
const ro = roStore.createSession("guest:readonly");
assert.ok(ro.token.length >= 32, "session must be created even when disk is read-only");
assert.equal(roStore.findOwned(ro.session.id, "guest:readonly")?.id, ro.session.id);

// 2) Modal: error state renders before the busy spinner, and session
// creation has a hard Promise.race deadline independent of abort.
const modalSrc = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
assert.ok(modalSrc.indexOf("error && !qrDataUrl") < modalSrc.indexOf("busy || !qrDataUrl"),
  "error branch must precede spinner branch");
assert.match(modalSrc, /Promise\.race\(\[work, deadline\]\)/);
assert.match(modalSrc, /TimeoutError/);

// 3) Server rebuilds a stale hub bundle (dist/ persists across syncs).
const serverSrc = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
assert.match(serverSrc, /hubBundleStale/);
assert.match(serverSrc, /hubSourceNewestMtime/);

// --- Regression round 3: live POST hang (2026-12-21) ---
// 1) No sync fs in the My QR store request path (a stalling sync write
// blocks the event loop so even the watchdog cannot answer).
const storeSrc = fs.readFileSync(new URL("../lib/myqr-sessions.js", import.meta.url), "utf8");
assert.ok(!/fs\.\w+Sync/.test(storeSrc), "myqr store must not use sync fs");
const hubSrc = fs.readFileSync(new URL("../lib/hub-routes.js", import.meta.url), "utf8");
// hub-routes: only the one-time startup ledger read may be sync.
assert.equal((hubSrc.match(/fs\.\w+Sync/g) || []).length, 2, "hub routes sync fs only at startup");
assert.match(hubSrc, /ledgerCache/);
assert.match(hubSrc, /fs\.promises\.writeFile\(tmp, snapshot/);

// 2) Modal falls back to GET session-create and names HTTP status.
assert.match(modalSrc, /\/api\/hub\/myqr\/session\/new/);
assert.match(modalSrc, /সার্ভার এরর/);
assert.match(modalSrc, /সময় শেষ/);

// 3) Route mounting: POST create, GET fallback (header-guarded), poll.
const express = require("express");
const { registerHubRoutes } = require("../lib/hub-routes.js");
const routeTmp = fs.mkdtempSync(path.join(os.tmpdir(), "myqr-route-"));
const app = express();
registerHubRoutes(app, {
  storageDir: routeTmp,
  getGeminiClient: () => null,
  getConfiguredGeminiApiKey: () => "",
  getSessionUser: () => null
});
const server = app.listen(0);
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = await fetch(`${base}/api/hub/myqr/session`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
  });
  assert.equal(post.status, 201, "POST session create");
  const postData = await post.json();
  assert.ok(postData.id && postData.uploadPath?.startsWith("/qr-upload/"));
  const cookie = post.headers.get("set-cookie") || "";

  const getNoHeader = await fetch(`${base}/api/hub/myqr/session/new`, { headers: { cookie } });
  assert.equal(getNoHeader.status, 403, "GET fallback requires custom header");

  const getNew = await fetch(`${base}/api/hub/myqr/session/new`, {
    headers: { cookie, "X-Requested-With": "fetch" }
  });
  assert.equal(getNew.status, 201, "GET fallback session create");
  const getData = await getNew.json();
  assert.ok(getData.id && getData.uploadPath?.startsWith("/qr-upload/"));

  const poll = await fetch(`${base}/api/hub/myqr/session/${getData.id}`, { headers: { cookie } });
  assert.equal(poll.status, 200, "poll created session");
} finally {
  server.close();
  fs.rmSync(routeTmp, { recursive: true, force: true });
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("studio-qr.test.mjs: all assertions passed");
