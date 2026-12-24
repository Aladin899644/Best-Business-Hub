import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { MyQrStore, detectImageMime, MAX_PHOTOS, MAX_PHOTO_BYTES } = require("../lib/myqr-sessions.js");
const { composeAiInstructions, sanitizeInstructions, composeBgRemoveInstructions, sanitizeBgColor } = require("../lib/ai-photo-prompt.js");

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
const { session, token } = store.createSession("user:owner@example.com", 5);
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

// Unlimited (all-time) timer is the default; selectable 5/15/60
{
  const unlim = store.createSession("user:unlimited@example.com");
  assert.equal(unlim.session.ttlMinutes, 0, "default ttl unlimited");
  assert.equal(unlim.session.expiresAt, null, "unlimited has no expiry");
  const ust = store.publicStatus(unlim.token);
  assert.equal(ust.open, true); assert.equal(ust.unlimited, true);
  now += 24 * 60 * 60 * 1000; // a full day later: still open
  assert.equal(store.publicStatus(unlim.token).open, true, "unlimited still open after 24h");
  const up = store.addPhoto(unlim.token, { filename: "late.jpg", declaredMime: "image/jpeg", buffer: jpeg });
  assert.ok(up.photo, "unlimited upload after 24h accepted");
  store.closeSession(unlim.session.id, "user:unlimited@example.com");
  assert.equal(store.publicStatus(unlim.token).open, false, "owner close stops unlimited");
  for (const mins of [5, 15, 60]) {
    const timed = store.createSession("user:timed@example.com", mins);
    assert.equal(timed.session.expiresAt - timed.session.createdAt, mins * 60 * 1000, `${mins}min ttl`);
    store.closeSession(timed.session.id, "user:timed@example.com");
  }
  const bogus = store.createSession("user:timed@example.com", 999);
  assert.equal(bogus.session.ttlMinutes, 0, "unknown ttl falls back to unlimited default");
  store.closeSession(bogus.session.id, "user:timed@example.com");
  // Download UI: any format, high quality, no shrink on download
  const modal = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
  assert.ok(modal.includes("সবসময় চালু") && modal.includes("ttl=${ttlRef.current}"), "timer selector default unlimited wired");
  assert.ok(modal.includes("downloadImageAsFormat") && modal.includes("PHOTO_FORMAT_OPTIONS"), "received photo any-format download");
  const dl = fs.readFileSync(new URL("../src/services/photoDownload.ts", import.meta.url), "utf8");
  assert.ok(dl.includes("HIGH_QUALITY = 0.98") && dl.includes("naturalWidth") && dl.includes("exact stored bytes"), "HQ download, natural size, original bytes");
  const ai = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/AIPhotoStudioModule.tsx", import.meta.url), "utf8");
  assert.ok(ai.includes("downloadCanvasAsFormat"), "canvas any-format HQ download");
  const bd = fs.readFileSync(new URL("../src/modules/PhotoStudioBD/PhotoStudioBDModule.tsx", import.meta.url), "utf8");
  assert.ok(bd.includes("একক WebP") && bd.includes("exportWebP"), "Photo Studio BD WebP download");
}

// 12-hour auto-delete
now += 12 * 60 * 60 * 1000;
const purged = store.purge();
assert.ok(purged.removedPhotos >= 0 && !store.findOwned(session.id, "user:owner@example.com"), "expired photos purged (may purge during later creates)");
assert.equal(store.findOwned(session.id, "user:owner@example.com"), null, "dead session removed");
const filesLeft = fs.existsSync(path.join(tmp, "myqr", "files"))
  ? fs.readdirSync(path.join(tmp, "myqr", "files"))
  : [];
assert.equal(filesLeft.length, 0, "photo files deleted from disk");


// Shared-store transfer (2026-12-23): session adopted on another
// instance is owned via ownerHash, raw ownerKey not required.
{
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "myqr-test2-"));
  const store2 = new MyQrStore(tmp2, () => now);
  const s3 = store.createSession("user:owner@example.com");
  const sharedDoc = JSON.parse(JSON.stringify({ ...s3.session, ownerKey: undefined }));
  store2.adoptSession(sharedDoc);
  assert.ok(store2.findOwned(s3.session.id, "user:owner@example.com"), "adopted session owned via hash");
  assert.equal(store2.findOwned(s3.session.id, "user:other@example.com"), null);
  const up = store2.addPhoto(s3.token, { filename: "z.jpg", declaredMime: "image/jpeg", buffer: jpeg });
  assert.ok(up.photo, "upload works on adopting instance");
  const routes = fs.readFileSync(new URL("../lib/hub-routes.js", import.meta.url), "utf8");
  assert.ok(routes.includes("persistMyQrSession") && routes.includes("loadMyQrSessionByToken") && routes.includes("persistMyQrPhoto"), "shared session/photo persistence wired");
  assert.ok(routes.includes("myqr-copyfix-20261224"), "shared version marker");
  const modal = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
  assert.ok(modal.includes("sessionIdRef.current = null"), "stale session not polled");
  const upload = fs.readFileSync(new URL("../lib/myqr-sessions.js", import.meta.url), "utf8");
  assert.ok(upload.includes("function shrink(file)") && upload.includes("function jsonp(") && upload.includes("upload-finish") && upload.includes("chunk-jsonp"), "phone photo shrink + JSONP verify/chunk upload");
  assert.ok(upload.includes("JSONP_TIMEOUT") && upload.includes("viaPost") && upload.includes("fetchJson") && upload.includes("কোড:") && upload.includes("var size = 3500"), "connection fallback JSONP/fetch/POST + exact Bengali stage/code error");
}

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
assert.ok(modalSrc.indexOf("error && !session") < modalSrc.indexOf('qrState !== "ready"'),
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

// --- Regression round 4: custom-header / JSON POST hang (2026-12-21) ---
// Live evidence: plain GET navigation to the API answered in ~1s,
// while in-app requests with a custom requested-with header and/or
// JSON content type timed out through the applet proxy. The modal
// must send only simple requests: plain GET first, text/plain POST
// fallback, and ping for the live version marker on failure.
assert.ok(!modalSrc.includes("X-Requested-With"), "modal must not send custom headers");
assert.ok(!modalSrc.includes('"Content-Type": "application/json"'), "modal must not send JSON content type");
assert.match(modalSrc, /text\/plain/);
assert.match(modalSrc, /\/api\/hub\/myqr\/ping/);
assert.match(modalSrc, /সার্ভার সংস্করণ/);
assert.ok(modalSrc.indexOf('attempt("get")') < modalSrc.indexOf('attempt("post")'),
  "plain GET create must be attempted before POST fallback");
// Server: My QR API excluded from gzip; owner resolution wired to the
// real in-memory workspace session lookup (bounded, synchronous).
assert.match(serverSrc, /startsWith\("\/api\/hub\/"\)/);
assert.match(serverSrc, /resolveWorkspaceSession\(match\[1\]\)/);
assert.ok(!serverSrc.includes("getWorkspaceSession"), "dead getWorkspaceSession call removed");
// Gateway security-state save must be async: it runs on the /api
// request path when an Origin mismatch is recorded, and a stalling
// sync write blocks the event loop (watchdog included).
const saveSeg = serverSrc.slice(serverSrc.indexOf("function saveSecurityState()"), serverSrc.indexOf("loadSecurityState();", serverSrc.indexOf("function saveSecurityState()")));
assert.ok(!/fs\.\w+Sync/.test(saveSeg), "saveSecurityState must not use sync fs");
assert.match(saveSeg, /fs\.promises\.writeFile/);

// 3) Route mounting: ping, simple GET/POST create, CSRF guard, poll.
const express = require("express");
const { registerHubRoutes, MYQR_VERSION } = require("../lib/hub-routes.js");
assert.equal(MYQR_VERSION, "myqr-copyfix-20261224");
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
  // Ping: deployment identity by direct navigation.
  const ping5 = await fetch(`${base}/api/hub/myqr/ping`);
  assert.equal(ping5.status, 200, "ping");
  const pingData = await ping5.json();
  assert.equal(pingData.ok, true);
  assert.equal(pingData.version, MYQR_VERSION);
  assert.ok(pingData.time, "ping carries time");

  // Plain GET create, no custom header, same-origin Fetch Metadata.
  const getNew = await fetch(`${base}/api/hub/myqr/session/new`, {
    headers: { "Sec-Fetch-Site": "same-origin" }
  });
  assert.equal(getNew.status, 201, "plain GET session create");
  const getData = await getNew.json();
  assert.ok(getData.id && getData.uploadPath?.startsWith("/qr-upload/"));
  assert.equal(getData.version, MYQR_VERSION, "create response carries version marker");
  const cookie = getNew.headers.get("set-cookie") || "";
  assert.ok(cookie.includes("sbh_guest_id="), "guest cookie issued");

  // Direct-navigation style (Sec-Fetch-Site: none) also creates.
  const getNone = await fetch(`${base}/api/hub/myqr/session/new`, {
    headers: { cookie, "Sec-Fetch-Site": "none" }
  });
  assert.equal(getNone.status, 201, "GET create with Sec-Fetch-Site none");
  await getNone.json();

  // Cross-site triggers are blocked (Fetch Metadata and Origin).
  const getCross = await fetch(`${base}/api/hub/myqr/session/new`, {
    headers: { cookie, "Sec-Fetch-Site": "cross-site" }
  });
  assert.equal(getCross.status, 403, "cross-site GET create blocked");
  await getCross.json();
  const postCrossOrigin = await fetch(`${base}/api/hub/myqr/session`, {
    method: "POST",
    headers: { cookie, "Content-Type": "text/plain", Origin: "https://evil.example" },
    body: "{}"
  });
  assert.equal(postCrossOrigin.status, 403, "cross-origin simple POST blocked");
  await postCrossOrigin.json();

  // Simple POST fallback: text/plain body, no custom headers.
  const post = await fetch(`${base}/api/hub/myqr/session`, {
    method: "POST",
    headers: { cookie, "Content-Type": "text/plain", "Sec-Fetch-Site": "same-origin" },
    body: "{}"
  });
  assert.equal(post.status, 201, "simple text/plain POST session create");
  const postData = await post.json();
  assert.ok(postData.id && postData.uploadPath?.startsWith("/qr-upload/"));
  assert.equal(postData.version, MYQR_VERSION);

  // Legacy JSON POST still works for other clients.
  const postJson = await fetch(`${base}/api/hub/myqr/session`, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    body: "{}"
  });
  assert.equal(postJson.status, 201, "legacy JSON POST session create");
  const latestData = await postJson.json();

  const poll = await fetch(`${base}/api/hub/myqr/session/${postData.id}`, { headers: { cookie } });
  assert.equal(poll.status, 200, "poll created session");

  // Round 5: version marker + server-rendered QR PNG, owner-only.
  assert.equal(MYQR_VERSION, "myqr-copyfix-20261224");
  const pingRound6 = await (await fetch(`${base}/api/hub/myqr/ping`)).json();
  assert.equal(pingRound6.version, "myqr-copyfix-20261224");
  const qrRes = await fetch(
    `${base}/api/hub/myqr/session/${latestData.id}/qr?t=${encodeURIComponent(latestData.token)}`,
    { headers: { cookie } }
  );
  assert.equal(qrRes.status, 200, "owner QR fetch");
  assert.match(qrRes.headers.get("content-type") || "", /image\/png/);
  const qrBytes = Buffer.from(await qrRes.arrayBuffer());
  assert.deepEqual([...qrBytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "PNG magic bytes");
  const wrongOwner = await fetch(
    `${base}/api/hub/myqr/session/${latestData.id}/qr?t=${encodeURIComponent(latestData.token)}`,
    { headers: { cookie: "sbh_guest_id=someoneelse999" } }
  );
  assert.equal(wrongOwner.status, 404, "QR blocked for other owner");
  const wrongToken = await fetch(
    `${base}/api/hub/myqr/session/${latestData.id}/qr?t=${"A".repeat(43)}`,
    { headers: { cookie } }
  );
  assert.equal(wrongToken.status, 404, "QR blocked for wrong token");
  const noToken = await fetch(`${base}/api/hub/myqr/session/${latestData.id}/qr`, { headers: { cookie } });
  assert.equal(noToken.status, 404, "QR blocked without token");

  // Round 5 client contract: overall deadline, stage text, session set
  // before QR load, server img with onLoad/onError + fallback deadline.
  const modalSrc5 = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
  assert.match(modalSrc5, /overall-timeout/, "overall deadline present");
  assert.match(modalSrc5, /সার্ভারে সেশন তৈরি হচ্ছে/, "session stage text");
  assert.match(modalSrc5, /QR কোড তৈরি হচ্ছে/, "QR stage text");
  assert.match(modalSrc5, /ধাপ: সার্ভারে সেশন তৈরি/, "error names stage");
  assert.ok(
    modalSrc5.indexOf("setSession(data)") < modalSrc5.indexOf("setQrSrc(data.token"),
    "setSession happens before QR image load"
  );
  assert.match(modalSrc5, /onLoad=/, "QR img onLoad");
  assert.match(modalSrc5, /onError=/, "QR img onError fallback");
  assert.match(modalSrc5, /qr-timeout/, "fallback QR deadline");

  // --- Round 6: JSONP script transport (fetch hangs in-app) ---
  // JSONP create: 200 application/javascript, callback wrapper.
  const jsonpCreate = await fetch(`${base}/api/hub/myqr/session/new?callback=__sbhTestCb1`, {
    headers: { cookie, "Sec-Fetch-Site": "same-origin" }
  });
  assert.equal(jsonpCreate.status, 200, "JSONP create status");
  assert.match(jsonpCreate.headers.get("content-type") || "", /application\/javascript/);
  assert.equal(jsonpCreate.headers.get("cache-control"), "no-store");
  const jsonpBody = await jsonpCreate.text();
  assert.ok(jsonpBody.startsWith("__sbhTestCb1(") && jsonpBody.endsWith(");"), "JSONP wrapper");
  const jsonpData = JSON.parse(jsonpBody.slice("__sbhTestCb1(".length, -2));
  assert.ok(jsonpData.id && jsonpData.uploadPath?.startsWith("/qr-upload/"));
  assert.equal(jsonpData.version, "myqr-copyfix-20261224");

  // Invalid callback names are rejected before any session is created.
  for (const bad of ["alert(1)", "a.b", "1abc", "x".repeat(65), "cb-name"]) {
    const badRes = await fetch(`${base}/api/hub/myqr/session/new?callback=${encodeURIComponent(bad)}`, {
      headers: { cookie, "Sec-Fetch-Site": "same-origin" }
    });
    assert.equal(badRes.status, 400, `invalid callback rejected: ${bad.slice(0, 12)}`);
    await badRes.text();
  }

  // Cross-site JSONP create blocked by the same CSRF guard.
  const jsonpCross = await fetch(`${base}/api/hub/myqr/session/new?callback=__sbhTestCb2`, {
    headers: { cookie, "Sec-Fetch-Site": "cross-site" }
  });
  assert.equal(jsonpCross.status, 403, "cross-site JSONP create blocked");
  await jsonpCross.text();

  // JSONP ping + poll.
  const jsonpPing = await fetch(`${base}/api/hub/myqr/ping?callback=__sbhTestCb3`);
  assert.equal(jsonpPing.status, 200, "JSONP ping");
  const pingBody = await jsonpPing.text();
  assert.equal(JSON.parse(pingBody.slice("__sbhTestCb3(".length, -2)).version, "myqr-copyfix-20261224");
  const jsonpPoll = await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}?callback=__sbhTestCb4`, {
    headers: { cookie, "Sec-Fetch-Site": "same-origin" }
  });
  assert.equal(jsonpPoll.status, 200, "JSONP poll");
  const pollBody = await jsonpPoll.text();
  assert.equal(JSON.parse(pollBody.slice("__sbhTestCb4(".length, -2)).id, jsonpData.id);
  const jsonpPollCross = await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}?callback=__sbhTestCb5`, {
    headers: { cookie, "Sec-Fetch-Site": "cross-site" }
  });
  assert.equal(jsonpPollCross.status, 403, "cross-site JSONP poll blocked");
  await jsonpPollCross.text();
  const jsonpPollOther = await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}?callback=__sbhTestCb6`, {
    headers: { cookie: "sbh_guest_id=someoneelse999", "Sec-Fetch-Site": "same-origin" }
  });
  assert.equal(jsonpPollOther.status, 404, "JSONP poll blocked for other owner");
  await jsonpPollOther.text();

  // Public verify JSONP + chunked JSONP upload finish (live hang fix).
  const pubJsonp = await fetch(`${base}/api/hub/myqr/public/${jsonpData.token}?callback=__sbhTestPub`, { headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(pubJsonp.status, 200, "public verify JSONP");
  const pubData = JSON.parse((await pubJsonp.text()).slice("__sbhTestPub(".length, -2));
  assert.equal(pubData.open, true); assert.equal(pubData.remaining, 10);
  const pubCross = await fetch(`${base}/api/hub/myqr/public/${jsonpData.token}?callback=__sbhTestPub2`, { headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(pubCross.status, 403, "public verify JSONP cross-site blocked"); await pubCross.text();
  const dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  const upId = "A".repeat(40); const parts = [];
  for (let i = 0; i < dataUrl.length; i += 6000) parts.push(dataUrl.slice(i, i + 6000));
  for (let i = 0; i < parts.length; i += 1) {
    const cr = await fetch(`${base}/api/hub/upload/chunk-jsonp?callback=__sbhTestChunk&uploadId=${upId}&index=${i}&total=${parts.length}&data=${encodeURIComponent(parts[i])}`, { headers: { "Sec-Fetch-Site": "same-origin" } });
    assert.equal(cr.status, 200, "chunk jsonp"); await cr.text();
  }
  const fin = await fetch(`${base}/api/hub/myqr/upload-finish/${jsonpData.token}?callback=__sbhTestFin&uploadId=${upId}&filename=chunk.jpg`, { headers: { "Sec-Fetch-Site": "same-origin" } });
  const finData = JSON.parse((await fin.text()).slice("__sbhTestFin(".length, -2));
  assert.equal(finData.ok, true, "chunk upload finish"); assert.equal(finData.remaining, 9);
  // Guest cookie may rotate between script-tag requests through the
  // proxy: long uploadId is the capability, chunks/finish must still work.
  const upId2 = "B".repeat(40);
  for (let i = 0; i < parts.length; i += 1) {
    const cr = await fetch(`${base}/api/hub/upload/chunk-jsonp?callback=__sbhTestChunk2&uploadId=${upId2}&index=${i}&total=${parts.length}&data=${encodeURIComponent(parts[i])}`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: `sbh_guest_id=rotating${i}guest` } });
    assert.equal(cr.status, 200, "chunk jsonp rotating cookie"); await cr.text();
  }
  const fin2 = await fetch(`${base}/api/hub/myqr/upload-finish/${jsonpData.token}?callback=__sbhTestFin2&uploadId=${upId2}&filename=rot.jpg`,
    { headers: { "Sec-Fetch-Site": "same-origin", cookie: "sbh_guest_id=yetanotherguest" } });
  const fin2Data = JSON.parse((await fin2.text()).slice("__sbhTestFin2(".length, -2));
  assert.equal(fin2Data.ok, true, "finish rotating cookie capability"); assert.equal(fin2Data.remaining, 8);
  const pageRes = await fetch(`${base}/qr-upload/${jsonpData.token}?v=myqr-copyfix-20261224`);
  const page = await pageRes.text();
  // CSP regression: app CSP is script-src 'self' (no unsafe-inline), so
  // the upload page must have NO inline script — external same-origin
  // client only, version marker visible, cache-busted src.
  assert.ok(!/<script>(?!\s*<\/script>)/.test(page.replace(/<script src=[^>]*><\/script>/g, "")), "no inline script on upload page (CSP)");
  assert.ok(page.includes('/qr-upload-client.js?v=myqr-copyfix-20261224'), "external client script cache-busted");
  assert.ok(page.includes("myqr-copyfix-20261224") && page.includes("আবার যাচাই করুন"), "visible version marker + retry");
  assert.match(pageRes.headers.get("cache-control") || "", /no-store/, "upload page no-store");
  const clientRes = await fetch(`${base}/qr-upload-client.js?v=myqr-copyfix-20261224`);
  assert.equal(clientRes.status, 200, "client js served");
  assert.match(clientRes.headers.get("content-type") || "", /javascript/, "client js content-type");
  const clientJs = await clientRes.text();
  new Function(clientJs); // parses
  assert.ok(clientJs.includes("function jsonp(") && clientJs.includes("location.pathname"), "client JSONP + token from path");
  assert.ok(clientJs.includes("8000") && clientJs.includes("remaining !== 0"), "8s verify deadline + send enabled regardless");
  assert.ok(!clientJs.includes(jsonpData.token), "token not embedded in client js");

  // Img-beacon delete + close: owner cookie AND token AND CSRF guard.
  const up = await fetch(`${base}/api/hub/myqr/upload/${jsonpData.token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "beacon.jpg",
      dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`
    })
  });
  assert.equal(up.status, 201, "upload for beacon delete test");
  await up.json();
  const withPhoto = await (await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}`, { headers: { cookie } })).json();
  assert.equal(withPhoto.photos.length, 3);
  const beaconPhotoId = withPhoto.photos[0].id;
  const delWrongToken = await fetch(
    `${base}/api/hub/myqr/session/${jsonpData.id}/photos/${beaconPhotoId}/delete-beacon?t=${"A".repeat(43)}`,
    { headers: { cookie, "Sec-Fetch-Site": "same-origin" } }
  );
  assert.equal(delWrongToken.status, 404, "beacon delete blocked for wrong token");
  await delWrongToken.arrayBuffer();
  const delCross = await fetch(
    `${base}/api/hub/myqr/session/${jsonpData.id}/photos/${beaconPhotoId}/delete-beacon?t=${encodeURIComponent(jsonpData.token)}`,
    { headers: { cookie, "Sec-Fetch-Site": "cross-site" } }
  );
  assert.equal(delCross.status, 403, "beacon delete blocked cross-site");
  await delCross.arrayBuffer();
  const delBeacon = await fetch(
    `${base}/api/hub/myqr/session/${jsonpData.id}/photos/${beaconPhotoId}/delete-beacon?t=${encodeURIComponent(jsonpData.token)}`,
    { headers: { cookie, "Sec-Fetch-Site": "same-origin" } }
  );
  assert.equal(delBeacon.status, 200, "beacon delete");
  assert.match(delBeacon.headers.get("content-type") || "", /image\/gif/);
  await delBeacon.arrayBuffer();
  const afterBeaconDelete = await (await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}`, { headers: { cookie } })).json();
  assert.equal(afterBeaconDelete.photos.length, 2, "beacon delete removed photo");
  const closeBeacon = await fetch(
    `${base}/api/hub/myqr/session/${jsonpData.id}/close-beacon?t=${encodeURIComponent(jsonpData.token)}`,
    { headers: { cookie, "Sec-Fetch-Site": "same-origin" } }
  );
  assert.equal(closeBeacon.status, 200, "beacon close");
  await closeBeacon.arrayBuffer();
  const afterClose = await (await fetch(`${base}/api/hub/myqr/session/${jsonpData.id}`, { headers: { cookie } })).json();
  assert.equal(afterClose.open, false, "beacon close closed session");

  // Client transport contract: JSONP first, then fetch GET, then
  // text/plain POST; interval watchdog; JSONP poll; beacon fallbacks.
  const modalSrc6 = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
  assert.ok(modalSrc6.indexOf('attempt("jsonp")') < modalSrc6.indexOf('attempt("get")'),
    "JSONP create attempted before fetch GET");
  assert.ok(modalSrc6.indexOf('attempt("get")') < modalSrc6.indexOf('attempt("post")'),
    "fetch GET attempted before text/plain POST");
  assert.match(modalSrc6, /document\.createElement\("script"\)/, "script-tag transport");
  assert.match(modalSrc6, /callback=\$\{callbackName\}/, "callback param sent");
  assert.match(modalSrc6, /script\.onerror/, "script onerror handled");
  assert.match(modalSrc6, /setInterval\(\(\) => \{[\s\S]*?14500[\s\S]*?\}, 500\)/, "500ms interval watchdog");
  assert.match(modalSrc6, /jsonpRequest<SessionView>\(`\/api\/hub\/myqr\/session\//, "JSONP poll");
  assert.match(modalSrc6, /close-beacon/, "close beacon fallback");
  assert.match(modalSrc6, /delete-beacon/, "delete beacon fallback");
} finally {
  server.close();
  fs.rmSync(routeTmp, { recursive: true, force: true });
}


// Premium bg-remove prompt: pockets, preserve person, solid color, no beautify
{
  const bgPrompt = composeBgRemoveInstructions({ bgColor: "#BFE3FF" });
  assert.match(bgPrompt, /#bfe3ff/, "bg-remove uses selected solid color");
  assert.match(bgPrompt, /enclosed background pockets/i, "bg-remove prompt names arm/torso pockets");
  assert.match(bgPrompt, /between the arms and the torso/i);
  assert.match(bgPrompt, /same face/i, "bg-remove preserves identity");
  assert.match(bgPrompt, /Do not beautify/i, "bg-remove forbids beautify/change");
  assert.match(bgPrompt, /no ragged notches/i, "bg-remove demands clean sleeve edges");
  assert.equal(sanitizeBgColor("red;evil"), "#ffffff", "invalid bg color falls back to white");
  assert.equal(sanitizeBgColor(""), "#ffffff");
}

// Premium bg-remove route: 2-coin debit, prompt sent, refund on failure
{
  const routeTmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "bgremove-route-"));
  let seenPrompt = "";
  let failNext = false;
  const fakeAi = {
    interactions: {
      create: async (req) => {
        seenPrompt = req.input[1].text;
        if (failNext) throw new Error("boom");
        return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } };
      }
    }
  };
  const app2 = express();
  registerHubRoutes(app2, {
    storageDir: routeTmp2,
    getGeminiClient: () => fakeAi,
    getConfiguredGeminiApiKey: () => "test",
    getSessionUser: () => null
  });
  const server2 = app2.listen(0);
  try {
    const base2 = `http://127.0.0.1:${server2.address().port}`;
    const status = await (await fetch(`${base2}/api/hub/ai-photo/status`)).json();
    assert.equal(status.costs.bgRemove, 2, "status exposes bgRemove cost 2");
    assert.equal(status.briaConfigured, false, "BRIA RMBG3 off without token");
    assert.equal(status.briaModel, "RMBG3", "BRIA model RMBG3");
    const img = "data:image/png;base64," + Buffer.from("x").toString("base64");
    const okRes = await fetch(`${base2}/api/hub/ai-photo/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "bg1" })
    });
    const okData = await okRes.json();
    assert.equal(okRes.status, 200, "bg-remove success");
    assert.equal(okData.cost, 2, "bg-remove costs 2 coins");
    assert.equal(okData.balance, 23, "2 coins debited from 25 starter");
    assert.ok(okData.imageDataUrl.startsWith("data:image/png;base64,"));
    assert.match(seenPrompt, /enclosed background pockets/i, "route sends pocket prompt");
    const cookie2 = okRes.headers.get("set-cookie") || "";
    failNext = true;
    const failRes = await fetch(`${base2}/api/hub/ai-photo/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie2 },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "bg2" })
    });
    const failData = await failRes.json();
    assert.equal(failRes.status, 502, "bg-remove failure status");
    assert.equal(failData.refunded, true, "bg-remove failure refunds");
    assert.equal(failData.balance, 23, "balance restored after refund");
    assert.match(failData.error, /ফেরত/, "Bengali refund error");
  } finally {
    server2.close();
    fs.rmSync(routeTmp2, { recursive: true, force: true });
  }
  // Server timeout guard wired (90s race + Bengali timeout error).
  assert.match(hubSrc, /AI_PROCESS_TIMEOUT_MS = 170_000/);
  assert.match(hubSrc, /AI_DRIVE_WAIT_MS = 160_000/);
  assert.match(hubSrc, /AI_GEMINI_PER_MODEL_TIMEOUT_MS = 70_000/);
  assert.match(hubSrc, /Promise\.race/);
}



// Gemini fallback chain: lite model unavailable -> generateContent
// on gemini-2.5-flash-image still returns the edited image.
{
  const routeTmpF = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-fallback-"));
  const calls = [];
  const fakeAiF = {
    interactions: { create: async (req) => { calls.push(`interactions:${req.model}`); const e = new Error("model not found"); e.status = 404; throw e; } },
    models: { generateContent: async (req) => {
      calls.push(`generateContent:${req.model}`);
      if (req.model !== "gemini-2.5-flash-image") { const e = new Error("unsupported"); e.status = 404; throw e; }
      assert.equal(req.config.responseModalities[0], "IMAGE");
      assert.match(req.contents[0].parts.at(-1).text, /pure white/i);
      return { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from("png").toString("base64") } }] } }] };
    } }
  };
  const appF = express();
  registerHubRoutes(appF, { storageDir: routeTmpF, getGeminiClient: () => fakeAiF, getConfiguredGeminiApiKey: () => "test", getSessionUser: () => null });
  const serverF = appF.listen(0);
  try {
    const baseF = `http://127.0.0.1:${serverF.address().port}`;
    const img = "data:image/png;base64," + Buffer.from("x").toString("base64");
    const res = await fetch(`${baseF}/api/hub/ai-photo/process`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "fb1" })
    });
    const data = await res.json();
    assert.equal(res.status, 200, "Gemini fallback success");
    assert.equal(data.model, "gemini-2.5-flash-image", "fallback model reported");
    assert.equal(data.balance, 23, "fallback debits once");
    assert.ok(calls.includes("generateContent:gemini-2.5-flash-image"), "fallback chain reached 2.5 flash image");
  } finally { serverF.close(); fs.rmSync(routeTmpF, { recursive: true, force: true }); }
}


// Gemini 429 fallback: lite interactions rate-limited -> brief
// backoff -> gemini-2.5-flash-image via generateContent succeeds,
// one debit only; lite then cools down so the next job prefers
// 2.5-flash-image first. All-429 -> exact Bengali quota error,
// refund, balance restored.
{
  const routeTmpQ = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-429-"));
  const callsQ = [];
  let liteLimited = true;
  const fakeAiQ = {
    interactions: { create: async (req) => {
      callsQ.push(`interactions:${req.model}`);
      if (liteLimited && req.model === "gemini-3.1-flash-lite-image") {
        const e = new Error("RESOURCE_EXHAUSTED: rate limit"); e.status = 429; throw e;
      }
      return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } };
    } },
    models: { generateContent: async (req) => {
      callsQ.push(`generateContent:${req.model}`);
      return { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from("png").toString("base64") } }] } }] };
    } }
  };
  const appQ = express();
  registerHubRoutes(appQ, { storageDir: routeTmpQ, getGeminiClient: () => fakeAiQ, getConfiguredGeminiApiKey: () => "test", getSessionUser: () => null });
  const serverQ = appQ.listen(0);
  try {
    const baseQ = `http://127.0.0.1:${serverQ.address().port}`;
    const imgQ = "data:image/png;base64," + Buffer.from("x").toString("base64");
    const postQ = (key, cookie) => fetch(`${baseQ}/api/hub/ai-photo/process`, {
      method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: imgQ, bgColor: "#ffffff", idempotencyKey: key })
    });
    const tQ = Date.now();
    const resQ = await postQ("q1");
    const dataQ = await resQ.json();
    assert.equal(resQ.status, 200, "429 fallback success");
    assert.equal(dataQ.model, "gemini-2.5-flash-image", "429 falls to 2.5 flash image");
    assert.equal(dataQ.balance, 23, "429 fallback debits once (25 -> 23)");
    assert.deepEqual(dataQ.attempts?.map((a) => [a.model, a.method, a.status]), [
      ["gemini-3.1-flash-lite-image", "interactions", 429],
      ["gemini-2.5-flash-image", "generateContent", 200]
    ], "job view carries model attempts + status codes");
    assert.deepEqual(callsQ, [
      "interactions:gemini-3.1-flash-lite-image",
      "generateContent:gemini-2.5-flash-image"
    ], "429 skips lite generateContent, next is 2.5 generateContent");
    assert.ok(Date.now() - tQ >= 1000, "brief backoff before fallback model");
    const cookieQ = resQ.headers.get("set-cookie") || "";
    liteLimited = false;
    callsQ.length = 0;
    const resQ2 = await postQ("q2", cookieQ);
    const dataQ2 = await resQ2.json();
    assert.equal(resQ2.status, 200, "post-429 job success");
    assert.equal(dataQ2.balance, 21, "second job debits once more");
    assert.ok(callsQ[0].endsWith(":gemini-2.5-flash-image"), "lite cooling down: 2.5 preferred first");
  } finally { serverQ.close(); fs.rmSync(routeTmpQ, { recursive: true, force: true }); }

  const routeTmpQ2 = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-429-all-"));
  const limited = async () => { const e = new Error("RESOURCE_EXHAUSTED"); e.status = 429; throw e; };
  const appQ2 = express();
  registerHubRoutes(appQ2, {
    storageDir: routeTmpQ2,
    getGeminiClient: () => ({ interactions: { create: limited }, models: { generateContent: limited } }),
    getConfiguredGeminiApiKey: () => "test", getSessionUser: () => null
  });
  const serverQ2 = appQ2.listen(0);
  try {
    const baseQ2 = `http://127.0.0.1:${serverQ2.address().port}`;
    const resQ3 = await fetch(`${baseQ2}/api/hub/ai-photo/process`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: "data:image/png;base64," + Buffer.from("x").toString("base64"), bgColor: "#ffffff", idempotencyKey: "q3" })
    });
    const dataQ3 = await resQ3.json();
    assert.equal(resQ3.status, 502, "all-429 failure status");
    assert.equal(dataQ3.errorCode || dataQ3.code, "GEMINI_QUOTA", "all-429 quota code");
    assert.match(dataQ3.error, /সব ইমেজ মডেল এখন রেট-লিমিটে \(429\)/, "exact Bengali all-429 quota error");
    assert.equal(dataQ3.refunded, true, "all-429 refunds");
    assert.equal(dataQ3.balance, 25, "all-429 balance restored 23 -> 25");
    assert.match(dataQ3.error, /চেষ্টা: .*HTTP 429/, "all-429 error lists model attempts for diagnosis");
    assert.ok(Array.isArray(dataQ3.attempts) && dataQ3.attempts.every((a) => a.status === 429), "all-429 attempts all 429");
  } finally { serverQ2.close(); fs.rmSync(routeTmpQ2, { recursive: true, force: true }); }
}

// Async AI job lifecycle: start answers immediately, poll to done,
// idempotent retry = same job/no double debit, failure + timeout refund.
{
  const routeTmp3 = fs.mkdtempSync(path.join(os.tmpdir(), "aijob-route-"));
  let releaseGemini;
  let geminiMode = "pending";
  const fakeAi3 = {
    interactions: {
      create: async () => {
        if (geminiMode === "pending") {
          await new Promise((r) => { releaseGemini = r; });
          return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } };
        }
        if (geminiMode === "fail") throw new Error("boom");
        return new Promise(() => {}); // hang forever -> server timeout
      }
    }
  };
  const app3 = express();
  registerHubRoutes(app3, {
    storageDir: routeTmp3,
    getGeminiClient: () => fakeAi3,
    getConfiguredGeminiApiKey: () => "test",
    getSessionUser: () => null,
    aiProcessTimeoutMs: 300
  });
  const server3 = app3.listen(0);
  try {
    const base3 = `http://127.0.0.1:${server3.address().port}`;
    const img = "data:image/png;base64," + Buffer.from("x").toString("base64");
    const t0 = Date.now();
    const startRes = await fetch(`${base3}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "job1" })
    });
    const startData = await startRes.json();
    assert.equal(startRes.status, 202, "job start accepted");
    assert.ok(Date.now() - t0 < 2000, "job start answers immediately, not held by Gemini");
    assert.equal(startData.status, "running", "job running");
    assert.equal(startData.balance, 23, "2 coins debited at start");
    assert.ok(startData.jobId, "job id returned");
    const cookie3 = startRes.headers.get("set-cookie") || "";
    // Idempotent retry returns same job, no second debit.
    const retryRes = await fetch(`${base3}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "job1" })
    });
    const retryData = await retryRes.json();
    assert.equal(retryData.jobId, startData.jobId, "retry returns same job");
    assert.equal(retryData.balance, 23, "retry does not debit again");
    // Poll while running, then release Gemini and poll to done.
    const poll1 = await (await fetch(`${base3}/api/hub/ai-photo/jobs/${startData.jobId}`, { headers: { cookie: cookie3 } })).json();
    assert.equal(poll1.status, "running", "poll shows running");
    releaseGemini();
    await new Promise((r) => setTimeout(r, 100));
    const poll2 = await (await fetch(`${base3}/api/hub/ai-photo/jobs/${startData.jobId}`, { headers: { cookie: cookie3 } })).json();
    assert.equal(poll2.status, "done", "poll shows done");
    assert.ok(poll2.imageDataUrl.startsWith("data:image/png;base64,"), "result image in poll");
    assert.equal(poll2.balance, 23, "balance stays debited on success");
    // JSONP poll fallback shape.
    const jsonpText = await (await fetch(`${base3}/api/hub/ai-photo/jobs/${startData.jobId}?callback=cb1`, { headers: { cookie: cookie3 } })).text();
    assert.match(jsonpText, /^cb1\(\{.*"status":"done"/, "JSONP poll callback");
    // Other owner cannot read the job.
    const otherRes = await fetch(`${base3}/api/hub/ai-photo/jobs/${startData.jobId}`);
    assert.equal(otherRes.status, 404, "job owner-scoped");
    // Failure job refunds.
    geminiMode = "fail";
    const failStart = await (await fetch(`${base3}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "job2" })
    })).json();
    await new Promise((r) => setTimeout(r, 100));
    const failPoll = await (await fetch(`${base3}/api/hub/ai-photo/jobs/${failStart.jobId}`, { headers: { cookie: cookie3 } })).json();
    assert.equal(failPoll.status, "error", "failure job error status");
    assert.equal(failPoll.refunded, true, "failure job refunded");
    assert.equal(failPoll.balance, 23, "failure refund restores balance");
    assert.match(failPoll.error, /ফেরত/, "Bengali refund error in poll");
    // Hanging Gemini: server timeout ends job + refunds.
    geminiMode = "hang";
    const hangStart = await (await fetch(`${base3}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "job3" })
    })).json();
    assert.equal(hangStart.balance, 21, "hang job debited");
    await new Promise((r) => setTimeout(r, 700));
    const hangPoll = await (await fetch(`${base3}/api/hub/ai-photo/jobs/${hangStart.jobId}`, { headers: { cookie: cookie3 } })).json();
    assert.equal(hangPoll.status, "error", "timeout job error status");
    assert.equal(hangPoll.refunded, true, "timeout job refunded");
    assert.equal(hangPoll.balance, 23, "timeout refund restores balance");
    assert.match(hangPoll.error, /বেশি সময়/, "Bengali timeout error");
  } finally {
    server3.close();
    fs.rmSync(routeTmp3, { recursive: true, force: true });
  }
}


// Cross-instance My QR chunk finish (live UPLOAD_NOT_FOUND 2026-12-23):
// session on A, chunks alternating A/B with rotating guest cookies,
// meta doc then deleted + transient Firestore GET 503s, finish on B
// must reconstruct from chunk docs and land photo in owner grid on A.
{
  const { createSharedStore } = require("../lib/shared-store.js");
  const docs = new Map(); let failGets = 0;
  const fakeFs = async (url, init = {}) => {
    const m = /\/documents\/([^/]+)\/([^?]+)/.exec(url);
    const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
    const method = init.method || "GET";
    if (method === "PATCH") { docs.set(key, JSON.parse(init.body).fields.payload.stringValue); return { ok: true, status: 200, json: async () => ({}) }; }
    if (method === "DELETE") { docs.delete(key); return { ok: true, status: 200, json: async () => ({}) }; }
    if (failGets > 0) { failGets -= 1; return { ok: false, status: 503, json: async () => ({}) }; }
    if (!docs.has(key)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ fields: { payload: { stringValue: docs.get(key) } } }) };
  };
  const cfg = { projectId: "p", apiKey: "k", firestoreDatabaseId: "db" };
  const mk = () => { const a = express(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myqr-x-"));
    registerHubRoutes(a, { storageDir: dir, sharedStore: createSharedStore({ firebaseConfig: cfg, fetchImpl: fakeFs }),
      getGeminiClient: () => null, getConfiguredGeminiApiKey: () => "", getSessionUser: () => null });
    return { srv: a.listen(0), dir }; };
  const A = mk(), B = mk();
  try {
    const baseA = `http://127.0.0.1:${A.srv.address().port}`, baseB = `http://127.0.0.1:${B.srv.address().port}`;
    const create = await fetch(`${baseA}/api/hub/myqr/session/new`, { headers: { "Sec-Fetch-Site": "same-origin" } });
    const sess = await create.json(); const ownerCookie = create.headers.get("set-cookie") || "";
    const bigJpeg = Buffer.concat([jpeg, Buffer.alloc(40000, 7)]);
    const dataUrl = `data:image/jpeg;base64,${bigJpeg.toString("base64")}`;
    const parts = []; for (let i = 0; i < dataUrl.length; i += 6000) parts.push(dataUrl.slice(i, i + 6000));
    const upId = "C".repeat(40);
    for (let i = 0; i < parts.length; i += 1) {
      const base = i % 2 ? baseA : baseB;
      const cr = await fetch(`${base}/api/hub/upload/chunk-jsonp?callback=cbx&uploadId=${upId}&index=${i}&total=${parts.length}&data=${encodeURIComponent(parts[i])}`,
        { headers: { "Sec-Fetch-Site": "same-origin", cookie: `sbh_guest_id=rotating${i}guestx` } });
      const ack = JSON.parse((await cr.text()).slice(4, -2));
      assert.equal(ack.ok, true, `cross-instance chunk ${i} ack`);
    }
    docs.delete(`hubUploads/${upId}`); // meta read miss on finish instance
    failGets = 2; // transient store GET failures during finish
    const fin = await fetch(`${baseB}/api/hub/myqr/upload-finish/${sess.token}?callback=cbf&uploadId=${upId}&total=${parts.length}&filename=x.jpg`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: "sbh_guest_id=anotherguest99" } });
    const finData = JSON.parse((await fin.text()).slice(4, -2));
    assert.equal(finData.ok, true, "finish reconstructs from chunks cross-instance");
    assert.equal(finData.received, 1);
    const grid = await (await fetch(`${baseA}/api/hub/myqr/session/${sess.id}`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(grid.photos.length, 1, "photo in owner grid on other instance");
    // Delete via JSONP on B; grid on A must go 1 -> 0 and a stale
    // shared session copy must not resurrect the photo (tombstone).
    const photoId = grid.photos[0].id;
    let staleKey = "", staleVal = "";
    for (const [k, v] of docs) { try { const o = JSON.parse(v); if (o.kind === "myqr-session") { staleKey = k; staleVal = v; } } catch {} }
    const delWrong = await fetch(`${baseB}/api/hub/myqr/session/${sess.id}/photos/${photoId}/delete-jsonp?callback=cbd&t=${"A".repeat(43)}`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: ownerCookie } });
    const delWrongData = JSON.parse((await delWrong.text()).slice(4, -2));
    assert.equal(delWrongData.httpStatus, 404, "delete-jsonp wrong token status");
    assert.match(delWrongData.error, /ছবি মোছা যায়নি/, "delete-jsonp exact Bengali error");
    const del = await fetch(`${baseB}/api/hub/myqr/session/${sess.id}/photos/${photoId}/delete-jsonp?callback=cbd&t=${encodeURIComponent(sess.token)}`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: ownerCookie } });
    const delData = JSON.parse((await del.text()).slice(4, -2));
    assert.equal(delData.photos.length, 0, "delete-jsonp returns empty grid");
    assert.equal(delData.deletedPhotoId, photoId, "delete-jsonp confirms photo id");
    assert.equal(delData.version, "myqr-copyfix-20261224", "quotafix marker");
    const gridAfter = await (await fetch(`${baseA}/api/hub/myqr/session/${sess.id}`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(gridAfter.photos.length, 0, "grid 0/10 on other instance after delete");
    if (staleKey) docs.set(staleKey, staleVal); // stale shared copy lands late
    const gridStale = await (await fetch(`${baseA}/api/hub/myqr/session/${sess.id}`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(gridStale.photos.length, 0, "stale shared copy cannot resurrect deleted photo");
    const modalSrc = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
    assert.ok(modalSrc.includes("delete-jsonp") && modalSrc.includes("deletedIdsRef") && modalSrc.includes("ছবিটি মুছে ফেলা হয়েছে।"), "modal JSONP delete + poll tombstone + success toast");
    assert.ok(modalSrc.indexOf("delete-jsonp") < modalSrc.indexOf("delete-beacon"), "JSONP delete before beacon fallback");
    const client = fs.readFileSync(new URL("../lib/myqr-sessions.js", import.meta.url), "utf8");
    assert.ok(client.includes("UPLOAD_INCOMPLETE") && client.includes("&total=' + total"), "client resend rounds + total in finish");
  } finally { A.srv.close(); B.srv.close(); fs.rmSync(A.dir, { recursive: true, force: true }); fs.rmSync(B.dir, { recursive: true, force: true }); }
}


// Quota simulation (live 2026-12-24): Firestore quota exceeded ->
// shared get/patch 429. Local session authoritative: delete must
// succeed locally (persistPending), grid 0, no "session not found";
// session lookup on a fresh instance under quota returns 202
// persist-pending, not exact session-not-found error.
{
  const { createSharedStore } = require("../lib/shared-store.js");
  const docs = new Map(); let quota = false;
  const fakeFs = async (url, init = {}) => {
    if (quota) return { ok: false, status: 429, json: async () => ({ error: { status: "RESOURCE_EXHAUSTED" } }) };
    const m = /\/documents\/([^/]+)\/([^?]+)/.exec(url);
    const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
    const method = init.method || "GET";
    if (method === "PATCH") { docs.set(key, JSON.parse(init.body).fields.payload.stringValue); return { ok: true, status: 200, json: async () => ({}) }; }
    if (method === "DELETE") { docs.delete(key); return { ok: true, status: 200, json: async () => ({}) }; }
    if (!docs.has(key)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ fields: { payload: { stringValue: docs.get(key) } } }) };
  };
  const cfg = { projectId: "p", apiKey: "k", firestoreDatabaseId: "db" };
  const mk = () => { const a = express(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myqr-q-"));
    registerHubRoutes(a, { storageDir: dir, sharedStore: createSharedStore({ firebaseConfig: cfg, fetchImpl: fakeFs }),
      getGeminiClient: () => null, getConfiguredGeminiApiKey: () => "", getSessionUser: () => null });
    return { srv: a.listen(0), dir }; };
  const A = mk(), B = mk();
  try {
    const baseA = `http://127.0.0.1:${A.srv.address().port}`, baseB = `http://127.0.0.1:${B.srv.address().port}`;
    const create = await fetch(`${baseA}/api/hub/myqr/session/new`, { headers: { "Sec-Fetch-Site": "same-origin" } });
    const sess = await create.json(); const ownerCookie = create.headers.get("set-cookie") || "";
    const dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    const upId = "D".repeat(40);
    await fetch(`${baseA}/api/hub/upload/chunk-jsonp?callback=cbq&uploadId=${upId}&index=0&total=1&data=${encodeURIComponent(dataUrl)}`,
      { headers: { "Sec-Fetch-Site": "same-origin" } });
    const fin = await fetch(`${baseA}/api/hub/myqr/upload-finish/${sess.token}?callback=cbq&uploadId=${upId}&total=1&filename=q.jpg`,
      { headers: { "Sec-Fetch-Site": "same-origin" } });
    assert.equal(JSON.parse((await fin.text()).slice(4, -2)).received, 1, "quota-test photo received");
    const grid = await (await fetch(`${baseA}/api/hub/myqr/session/${sess.id}`, { headers: { cookie: ownerCookie } })).json();
    const photoId = grid.photos[0].id;
    quota = true; // Firestore quota exceeded from here
    const del = await fetch(`${baseA}/api/hub/myqr/session/${sess.id}/photos/${photoId}/delete-jsonp?callback=cbd&t=${encodeURIComponent(sess.token)}`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: ownerCookie } });
    const delData = JSON.parse((await del.text()).slice(4, -2));
    assert.equal(delData.error, undefined, "quota delete: no session-not-found error");
    assert.equal(delData.photos.length, 0, "quota delete: local grid empty");
    assert.equal(delData.persistPending, true, "quota delete: persist pending + retry");
    assert.equal(delData.version, "myqr-copyfix-20261224", "quotafix marker");
    const gridAfter = await (await fetch(`${baseA}/api/hub/myqr/session/${sess.id}`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(gridAfter.photos.length, 0, "quota delete: local authoritative, no resurrection");
    // Fresh instance, no local session, quota lookup miss -> 202 pending.
    const delB = await fetch(`${baseB}/api/hub/myqr/session/${sess.id}/photos/${photoId}/delete-jsonp?callback=cbd&t=${encodeURIComponent(sess.token)}`,
      { headers: { "Sec-Fetch-Site": "same-origin", cookie: ownerCookie } });
    const delBData = JSON.parse((await delB.text()).slice(4, -2));
    assert.equal(delBData.httpStatus, 202, "quota session miss: 202 not 404");
    assert.equal(delBData.persistPending, true, "quota session miss: persist pending");
    assert.equal(delBData.error, undefined, "quota session miss: no exact error");
    const modalSrc = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
    assert.ok(modalSrc.includes("MYQR_PERSIST_PENDING") && modalSrc.includes("retryPersist") && modalSrc.includes("সেশন পাওয়া যায়নি"), "modal quota tombstone + retry persist");
  } finally { A.srv.close(); B.srv.close(); fs.rmSync(A.dir, { recursive: true, force: true }); fs.rmSync(B.dir, { recursive: true, force: true }); }
}

// Copy-link fix: robust clipboard fallback + selectable readonly link.
{
  const modalSrc = fs.readFileSync(new URL("../src/modules/AIPhotoStudio/MyQrModal.tsx", import.meta.url), "utf8");
  assert.ok(modalSrc.includes("copyTextRobust"), "robust copy helper present");
  assert.ok(modalSrc.includes('document.execCommand("copy")'), "execCommand fallback present");
  assert.ok(modalSrc.includes("navigator.clipboard?.writeText"), "clipboard API path present");
  assert.ok(modalSrc.includes('document.createElement("textarea")'), "textarea fallback present");
  assert.ok(modalSrc.includes("linkInputRef") && modalSrc.includes("readOnly") && modalSrc.includes('aria-label="আপলোড লিংক"'), "selectable readonly link input");
  assert.ok(modalSrc.includes("কপি হয়েছে ✓") && modalSrc.includes("আপলোড লিংক কপি হয়েছে।"), "copied feedback + success toast");
  assert.ok(modalSrc.includes("Ctrl+C"), "exact Bengali error with manual copy instruction");
  assert.ok(modalSrc.includes("myqr-copyfix-20261224"), "copyfix marker in modal");
  const dlSrc = fs.readFileSync(new URL("../src/services/photoDownload.ts", import.meta.url), "utf8");
  assert.ok(dlSrc.includes("original-download-timeout") && dlSrc.includes("AbortController"), "original download hard deadline");
  assert.ok(dlSrc.includes('mode: "fallback"') && dlSrc.includes("loadImage(url)"), "original download img fallback");
  assert.ok(dlSrc.includes("আসল ফরম্যাটে ডাউনলোড করা যায়নি (সংযোগ সমস্যা)"), "exact Bengali original-download error");
  assert.ok(modalSrc.includes('result.mode === "fallback"'), "modal fallback toast");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("studio-qr.test.mjs: all assertions passed");
