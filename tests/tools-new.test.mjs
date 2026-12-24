// OCR / Gamma / Datawrapper / Cleanup / Photopea tests (mock APIs,
// no network). Server routes via registerHubRoutes with injected
// fetch fakes; client wiring via source contracts.
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { registerHubRoutes } = require("../lib/hub-routes.js");
const { composeCleanupInstructions } = require("../lib/ai-photo-prompt.js");

let checks = 0;
const ok = (cond, msg) => { checks += 1; assert(cond, msg); };
const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const img = "data:image/png;base64," + Buffer.from("x").toString("base64");

async function withServer(deps, fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tools-new-"));
  const app = express();
  registerHubRoutes(app, {
    storageDir: tmp,
    getGeminiClient: () => null,
    getConfiguredGeminiApiKey: () => "",
    getSessionUser: () => null,
    ...deps
  });
  const server = app.listen(0);
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}


// OCR is an async job: POST starts (202), poll GET until done/error.
async function ocrRun(base, init) {
  const res = await fetch(`${base}/api/hub/ocr`, init);
  const start = await res.json();
  const cookie = res.headers.get("set-cookie") || init?.headers?.cookie || "";
  if (!start.jobId) return { status: res.status, data: start, cookie };
  for (let i = 0; i < 50; i += 1) {
    const poll = await fetch(`${base}/api/hub/ocr/jobs/${start.jobId}`, { headers: { cookie } });
    const data = await poll.json();
    if (data.status === "done") return { status: 200, data, cookie, startStatus: res.status };
    if (data.status === "error") return { status: 502, data, cookie, startStatus: res.status };
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("OCR job never settled");
}

// OCR: demo key fallback, ben language, parsed text; error + size guard
{
  let seenBody = "";
  await withServer({
    ocrFetch: async (_url, init) => {
      seenBody = init.body;
      return {
        ok: true,
        json: async () => ({
          OCRExitCode: 1,
          IsErroredOnProcessing: false,
          ParsedResults: [{ ParsedText: "বাংলা লেখা\nHello" }]
        })
      };
    }
  }, async (base) => {
    const status = await (await fetch(`${base}/api/hub/ocr/status`)).json();
    ok(status.demo === true, "OCR demo mode without env key");
    const { status: ocrStatus, data, startStatus } = await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: img, language: "ben", engine: 1, scale: true })
    });
    ok(startStatus === 202, "OCR start answers 202 immediately (async job)");
    ok(ocrStatus === 200 && data.text.includes("বাংলা লেখা"), "OCR returns Bengali text");
    ok(data.demo === true, "OCR response flags demo");
    const form = new URLSearchParams(seenBody);
    ok(form.get("language") === "ben", "OCR sends ben language");
    ok(form.get("apikey") === "helloworld", "OCR demo key used when env absent");
    ok(form.get("scale") === "true", "OCR scale option sent");
    const bad = await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: "data:text/plain;base64,eA==" })
    });
    ok(bad.status === 502 && bad.data.error.includes("JPG"), "OCR rejects non-image/PDF with Bengali error");
    const big = "data:application/pdf;base64," + "A".repeat(1_500_000);
    const bigRes = await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: big })
    });
    ok(bigRes.status === 502, "OCR >1MB job errors instead of hanging");
    ok(bigRes.data.error.includes("১ এমবি"), "OCR size error in Bengali");
  });
  // Own key from env/deps is used and never echoed.
  let seenKey = "";
  await withServer({
    ocrApiKey: "owner-key-123",
    ocrFetch: async (_u, init) => {
      seenKey = new URLSearchParams(init.body).get("apikey");
      return { ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "x" }] }) };
    }
  }, async (base) => {
    const status = await (await fetch(`${base}/api/hub/ocr/status`)).json();
    ok(status.demo === false, "OCR not demo with owner key");
    ok(!JSON.stringify(status).includes("owner-key"), "OCR key never echoed");
    await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: img, language: "eng" })
    });
    ok(seenKey === "owner-key-123", "OCR owner key sent upstream only");
  });
}

// Gamma: not-configured note; configured create + poll
{
  await withServer({}, async (base) => {
    const status = await (await fetch(`${base}/api/hub/gamma/status`)).json();
    ok(status.configured === false, "Gamma not configured without key");
    const res = await fetch(`${base}/api/hub/gamma`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "x", outline: "y" })
    });
    const data = await res.json();
    ok(res.status === 503 && data.error.includes("GAMMA_API_KEY"), "Gamma Bengali setup note");
  });
  const calls = [];
  await withServer({
    gammaApiKey: "gamma-key-123",
    gammaFetch: async (url, init) => {
      calls.push({ url, init });
      if (init?.method === "POST") {
        return { ok: true, json: async () => ({ generationId: "gen1", status: "pending" }) };
      }
      return { ok: true, json: async () => ({ status: "completed", gammaUrl: "https://gamma.app/docs/abc" }) };
    }
  }, async (base) => {
    const res = await fetch(`${base}/api/hub/gamma`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "দোকান", outline: "স্লাইড ১", slideCount: 8 })
    });
    const data = await res.json();
    ok(res.status === 202 && data.generationId === "gen1", "Gamma generation started");
    ok(!JSON.stringify(data).includes("gamma-key"), "Gamma key never echoed");
    ok(calls[0].init.headers["x-api-key"] === "gamma-key-123", "Gamma key sent as header upstream");
    const poll = await (await fetch(`${base}/api/hub/gamma/gen1`)).json();
    ok(poll.status === "completed" && poll.gammaUrl.includes("gamma.app"), "Gamma poll returns link");
  });
}

// Datawrapper: not-configured note; configured create+data+publish
{
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/api/hub/datawrapper`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "x", type: "bar", csv: "label,value\na,1" })
    });
    const data = await res.json();
    ok(res.status === 503 && data.error.includes("DATAWRAPPER_API_TOKEN"), "Datawrapper Bengali setup note");
  });
  const calls = [];
  await withServer({
    datawrapperToken: "dw-token-123",
    datawrapperFetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/v3/charts")) return { ok: true, json: async () => ({ id: "abc12" }) };
      if (url.endsWith("/data")) return { ok: true, json: async () => ({}) };
      return { ok: true, json: async () => ({ data: { publicUrl: "https://datawrapper.dwcdn.net/abc12/1/" } }) };
    }
  }, async (base) => {
    const res = await fetch(`${base}/api/hub/datawrapper`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "বিক্রি", type: "bar", csv: "label,value\nজানুয়ারি,120" })
    });
    const data = await res.json();
    ok(res.status === 200 && data.publicUrl.includes("datawrapper"), "Datawrapper publish returns link");
    ok(data.embed.includes("iframe"), "Datawrapper embed returned");
    ok(!JSON.stringify(data).includes("dw-token"), "Datawrapper token never echoed");
    ok(calls.length === 3, "Datawrapper create+data+publish calls");
    ok(JSON.parse(calls[0].init.body).type === "d3-bars", "Datawrapper bar type mapped");
  });
}

// Cleanup: prompt + job with mask debits 2, refund on failure
{
  const prompt = composeCleanupInstructions();
  ok(/mask/i.test(prompt) && /Remove everything inside/i.test(prompt), "cleanup prompt removes masked area");
  ok(/Preserve everything outside/i.test(prompt), "cleanup prompt preserves rest");
  let seenInputs = 0;
  let fail = false;
  const fakeAi = {
    interactions: {
      create: async (req) => {
        seenInputs = req.input.length;
        if (fail) throw new Error("boom");
        return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } };
      }
    }
  };
  await withServer({ getGeminiClient: () => fakeAi, getConfiguredGeminiApiKey: () => "test" }, async (base) => {
    const noMask = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "cleanup", imageDataUrl: img, idempotencyKey: "c0" })
    });
    ok(noMask.status === 400, "cleanup requires mask");
    const start = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "cleanup", imageDataUrl: img, maskDataUrl: img, idempotencyKey: "c1" })
    });
    const startData = await start.json();
    ok(start.status === 202 && startData.balance === 23, "cleanup debits 2 coins");
    const cookie = start.headers.get("set-cookie") || "";
    await new Promise((r) => setTimeout(r, 100));
    const poll = await (await fetch(`${base}/api/hub/ai-photo/jobs/${startData.jobId}`, { headers: { cookie } })).json();
    ok(poll.status === "done" && poll.imageDataUrl, "cleanup job done with image");
    ok(seenInputs === 3, "cleanup sends photo + mask + prompt");
    fail = true;
    const failStart = await (await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ mode: "cleanup", imageDataUrl: img, maskDataUrl: img, idempotencyKey: "c2" })
    })).json();
    await new Promise((r) => setTimeout(r, 100));
    const failPoll = await (await fetch(`${base}/api/hub/ai-photo/jobs/${failStart.jobId}`, { headers: { cookie } })).json();
    ok(failPoll.status === "error" && failPoll.refunded === true && failPoll.balance === 23, "cleanup failure refunds");
  });
}

// Client wiring contracts
{
  const ocrSrc = read("src/modules/Ocr/OcrModule.tsx");
  ok(ocrSrc.includes("ব্রাউজারেই পড়া হয়") && ocrSrc.includes("OCR.space"), "OCR privacy note browser-first");
  ok(ocrSrc.includes("OCR_SPACE_API_KEY"), "OCR key setup note");
  ok(ocrSrc.includes("ocr-text.txt"), "OCR txt download");
  const gammaSrc = read("src/modules/Gamma/GammaModule.tsx");
  ok(gammaSrc.includes("https://gamma.app"), "Gamma handoff link");
  ok(gammaSrc.includes("GAMMA_API_KEY"), "Gamma key setup note");
  const outlineSrc = read("src/services/gammaOutline.ts");
  ok(outlineSrc.includes("buildGammaOutline") && outlineSrc.includes("Speaker note"), "Gamma outline builder");
  const dwSrc = read("src/modules/Datawrapper/DatawrapperModule.tsx");
  ok(dwSrc.includes("DATAWRAPPER_API_TOKEN"), "Datawrapper token setup note");
  ok(dwSrc.includes("chart.png") && dwSrc.includes("chart.svg") && dwSrc.includes("chart-data.csv"), "Datawrapper downloads");
  const chartSrc = read("src/services/chartData.ts");
  ok(chartSrc.includes("০১২৩৪৫৬৭৮৯"), "chart Bengali digits");
  const cleanupSrc = read("src/modules/Cleanup/CleanupModule.tsx");
  ok(cleanupSrc.includes('mode: "cleanup"'), "cleanup AI mode");
  ok(cleanupSrc.includes("localInpaint"), "cleanup local fallback");
  ok(cleanupSrc.includes("ফ্রি লোকাল মোছা"), "cleanup fallback labeled");
  const toolsSrc = read("src/data/tools.ts");
  ok(toolsSrc.includes("https://www.photopea.com/"), "Photopea external URL");
  ok(toolsSrc.includes("PSD"), "Photopea PSD description");
}

{
  const fontsSrc = read("src/services/googleFonts.ts");
  for (const fam of ["Hind Siliguri", "Noto Sans Bengali", "Baloo Da 2", "Tiro Bangla", "Roboto", "Poppins"]) {
    ok(fontsSrc.includes(fam), `Google Fonts includes ${fam}`);
  }
  ok(fontsSrc.includes("fonts.googleapis.com/css2"), "Google Fonts CSS URL builder");
  ok(fontsSrc.includes("fonts.google.com/specimen"), "Google Fonts specimen link");
  const fontsModule = read("src/modules/GoogleFonts/GoogleFontsModule.tsx");
  ok(fontsModule.includes("CSS কপি করুন") && fontsModule.includes("লাইভ প্রিভিউ"), "Google Fonts preview + CSS copy UI");
}

{
  const ccSrc = read("src/modules/ClassCentral/ClassCentralModule.tsx");
  ok(ccSrc.includes("classcentral.com/search?q="), "Class Central search link");
  ok(ccSrc.includes("ফ্রি সার্টিফিকেট"), "Class Central free certificate guidance");
  ok(ccSrc.includes('target="_blank"'), "Class Central opens new tab");
}


// Transport fix 2026-12-22: multipart simple-request starts for AI
// jobs + OCR, text/plain fallback, OCR timeout, gzip exclusion.
{
  await withServer({
    getGeminiClient: () => ({
      interactions: { create: async () => ({ output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } }) }
    }),
    getConfiguredGeminiApiKey: () => "test",
    ocrFetch: async () => ({ ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "multipart লেখা" }] }) })
  }, async (base) => {
    const form = new FormData();
    form.append("mode", "bg-remove");
    form.append("bgColor", "#ffffff");
    form.append("idempotencyKey", "mp1");
    form.append("image", new Blob([Buffer.from("x")], { type: "image/png" }), "photo.png");
    const startRes = await fetch(`${base}/api/hub/ai-photo/jobs`, { method: "POST", body: form });
    const start = await startRes.json();
    ok(startRes.status === 202 && start.jobId, "AI job multipart start accepted");
    ok(start.balance === 23, "AI job multipart debits 2");
    const cookie = startRes.headers.get("set-cookie") || "";
    await new Promise((r) => setTimeout(r, 80));
    const poll = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}`, { headers: { cookie } })).json();
    ok(poll.status === "done" && poll.imageDataUrl, "AI job multipart poll done");
    // text/plain JSON fallback (also a simple request)
    const tpRes = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", cookie },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, bgColor: "#ffffff", idempotencyKey: "tp1" })
    });
    ok(tpRes.status === 202, "AI job text/plain start accepted");
    // OCR multipart
    const oform = new FormData();
    oform.append("file", new Blob([Buffer.from("x")], { type: "image/png" }), "scan.png");
    oform.append("language", "ben");
    oform.append("engine", "1");
    oform.append("scale", "true");
    oform.append("isTable", "false");
    const ocr = await ocrRun(base, { method: "POST", body: oform });
    ok(ocr.data.text.includes("multipart"), "OCR multipart returns text");
    // Oversize body: JSON Bengali 413, not HTML
    const huge = await fetch(`${base}/api/hub/ocr`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "A".repeat(3_500_000)
    });
    ok(huge.status === 413, "oversize OCR body 413");
    ok((await huge.json()).error.includes("বড়"), "oversize error Bengali JSON");
  });
  // OCR upstream hang -> 45s server timeout (injected short) Bengali error
  await withServer({
    ocrTimeoutMs: 200,
    ocrFetch: () => new Promise(() => {})
  }, async (base) => {
    const t0 = Date.now();
    const ocr = await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: img, language: "ben" })
    });
    ok(Date.now() - t0 < 5000, "OCR timeout settles quickly in test");
    ok(ocr.data.error.includes("বেশি সময়"), "OCR timeout Bengali error");
  });
  const serverSrc = read("server.js");
  ok(serverSrc.includes('req.path.startsWith("/api/hub/")'), "hub API excluded from gzip");
  const jobClient = read("src/services/aiPhotoJob.ts");
  ok(jobClient.includes("uploadDataUrlChunked") && jobClient.includes("CHUNK_CHARS = 6000"), "AI client JSONP chunked upload");
  ok(jobClient.includes("HTTP ${start.status}"), "AI client diagnostic HTTP error");
  const ocrClient = read("src/modules/Ocr/OcrModule.tsx");
  ok(ocrClient.includes("TARGET_BYTES") && ocrClient.includes("/api/hub/ocr/jobs/"), "OCR client compresses + polls job");
  ok(ocrClient.includes("DEADLINE_MS = 240_000") && ocrClient.includes("uploadDataUrlChunked") && ocrClient.includes("ocr-jsonp"), "OCR client JSONP chunked + hard deadline");
}


// Chunked upload transport round 2: assembly, missing chunk,
// owner scope, idempotency/no double debit, OCR via chunks, ping.
{
  let geminiCalls = 0;
  await withServer({
    getGeminiClient: () => ({
      interactions: { create: async () => { geminiCalls += 1; return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } }; } }
    }),
    getConfiguredGeminiApiKey: () => "test",
    ocrFetch: async () => ({ ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "chunk লেখা" }] }) })
  }, async (base) => {
    const ping = await (await fetch(`${base}/api/hub/transport/ping?callback=cb9`)).text();
    ok(ping.startsWith("cb9(") && ping.includes("jsonp-chunk-v5-drive"), "transport ping JSONP version");
    const echo = await (await fetch(`${base}/api/hub/transport/echo`, {
      method: "POST", headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ data: "A".repeat(40000) })
    })).json();
    ok(echo.receivedChars === 40000, "transport echo small payload");
    const bigImg = "data:image/jpeg;base64," + "QUJD".repeat(30000); // ~120KB data-url
    const CH = 48 * 1024;
    const parts = [];
    for (let i = 0; i < bigImg.length; i += CH) parts.push(bigImg.slice(i, i + CH));
    const uploadId = "up_testchunk_123456";
    let cookie = "";
    // out-of-order chunks, text/plain + one urlencoded
    for (const idx of [2, 0, 1].filter((i) => i < parts.length)) {
      const init = idx === 1
        ? { method: "POST", headers: { cookie }, body: new URLSearchParams({ uploadId, index: String(idx), total: String(parts.length), data: parts[idx] }) }
        : { method: "POST", headers: { "Content-Type": "text/plain", cookie }, body: JSON.stringify({ uploadId, index: idx, total: parts.length, data: parts[idx] }) };
      const r = await fetch(`${base}/api/hub/upload/chunk`, init);
      if (!cookie) cookie = r.headers.get("set-cookie") || "";
      ok(r.status === 200, `chunk ${idx} accepted`);
    }
    const status = await (await fetch(`${base}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
    ok(status.complete === true && status.received === parts.length, "chunk assembly complete");
    const otherStatus = await fetch(`${base}/api/hub/upload/${uploadId}/status`);
    ok(otherStatus.status === 404, "chunk upload owner-scoped");
    // job start via upload id, twice same idempotency key = one debit
    const startInit = {
      method: "POST",
      headers: { "Content-Type": "text/plain", cookie },
      body: JSON.stringify({ mode: "bg-remove", bgColor: "#ffffff", imageUploadId: uploadId, idempotencyKey: "chunk1" })
    };
    const s1 = await fetch(`${base}/api/hub/ai-photo/jobs`, startInit);
    const d1 = await s1.json();
    ok(s1.status === 202 && d1.balance === 23, "chunked bg-remove debits 2");
    const s2 = await fetch(`${base}/api/hub/ai-photo/jobs`, startInit);
    const d2 = await s2.json();
    ok(d2.jobId === d1.jobId && d2.balance === 23, "idempotent retry no double debit");
    await new Promise((r) => setTimeout(r, 80));
    const poll = await (await fetch(`${base}/api/hub/ai-photo/jobs/${d1.jobId}`, { headers: { cookie } })).json();
    ok(poll.status === "done" && geminiCalls === 1, "chunked job done once");
    // missing chunk -> 409 UPLOAD_INCOMPLETE with counts, no debit
    const up2 = "up_testchunk_654321";
    await fetch(`${base}/api/hub/upload/chunk`, {
      method: "POST", headers: { "Content-Type": "text/plain", cookie },
      body: JSON.stringify({ uploadId: up2, index: 0, total: 3, data: parts[0] })
    });
    const inc = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST", headers: { "Content-Type": "text/plain", cookie },
      body: JSON.stringify({ mode: "bg-remove", imageUploadId: up2, idempotencyKey: "chunk2" })
    });
    const incData = await inc.json();
    ok(inc.status === 409 && incData.code === "UPLOAD_INCOMPLETE" && incData.received === 1 && incData.total === 3, "missing chunk 409 diagnostic");
    const credits = await (await fetch(`${base}/api/hub/credits`, { headers: { cookie } })).json();
    ok(credits.balance === 23, "incomplete upload no debit");
    // OCR via chunks
    const ocrUp = "up_testocr_1234567";
    const ocrParts = [];
    for (let i = 0; i < img.length; i += 10) ocrParts.push(img.slice(i, i + 10));
    for (let i = 0; i < ocrParts.length; i += 1) {
      await fetch(`${base}/api/hub/upload/chunk`, {
        method: "POST", headers: { "Content-Type": "text/plain", cookie },
        body: JSON.stringify({ uploadId: ocrUp, index: i, total: ocrParts.length, data: ocrParts[i] })
      });
    }
    const ocr = await ocrRun(base, {
      method: "POST",
      headers: { "Content-Type": "text/plain", cookie },
      body: JSON.stringify({ fileUploadId: ocrUp, language: "ben", engine: 1 })
    });
    ok(ocr.data.text.includes("chunk"), "OCR via chunked upload returns text");
  });
  const hubSrc = read("lib/hub-routes.js");
  ok(hubSrc.includes("/api/hub/upload/chunk") && hubSrc.includes("UPLOAD_INCOMPLETE"), "server chunk routes + diagnostic");
  const jobClient2 = read("src/services/aiPhotoJob.ts");
  ok(jobClient2.includes("pingTransport") && jobClient2.includes("/api/hub/upload/chunk-jsonp") && jobClient2.includes("jobs-jsonp"), "client ping + JSONP chunk/start primary");
}

// GET JSONP chunk transport round 3: assembly, idempotency,
// missing chunk, CSRF, weak id, OCR start — no double debit.
{
  let geminiCalls = 0;
  await withServer({
    getGeminiClient: () => ({
      interactions: { create: async () => { geminiCalls += 1; return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } }; } }
    }),
    getConfiguredGeminiApiKey: () => "test",
    ocrFetch: async () => ({ ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "jsonp লেখা" }] }) })
  }, async (base) => {
    const parseJsonp = (t) => JSON.parse(t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")));
    // ping plants guest cookie
    const pingRes = await fetch(`${base}/api/hub/transport/ping?callback=cbp`);
    const cookie = pingRes.headers.get("set-cookie") || "";
    ok(cookie.includes("sbh_guest_id"), "ping plants guest cookie");
    const bigImg = "data:image/jpeg;base64," + "QUJD".repeat(20000); // ~80KB data-url
    const CH = 6000;
    const parts = [];
    for (let i = 0; i < bigImg.length; i += CH) parts.push(bigImg.slice(i, i + CH));
    const uploadId = "a".repeat(64);
    // out-of-order GET JSONP chunks + duplicate resend
    const order = parts.map((_, i) => i).reverse();
    for (const idx of order) {
      const qs = new URLSearchParams({ uploadId, index: String(idx), total: String(parts.length), data: parts[idx], callback: "cbc" });
      const r = await fetch(`${base}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } });
      const ack = parseJsonp(await r.text());
      ok(r.status === 200 && !ack.code, `jsonp chunk ${idx} ack`);
    }
    const dupQs = new URLSearchParams({ uploadId, index: "0", total: String(parts.length), data: parts[0], callback: "cbc" });
    const dup = parseJsonp(await (await fetch(`${base}/api/hub/upload/chunk-jsonp?${dupQs}`, { headers: { cookie } })).text());
    ok(dup.ok === true && dup.stored === true, "jsonp chunk ack after store, duplicate idempotent");
    const dupStatus = await (await fetch(`${base}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
    ok(dupStatus.complete === true && dupStatus.received === parts.length, "derived status complete after duplicate");
    // cross-site blocked, weak upload id rejected
    const xsQs = new URLSearchParams({ uploadId: "b".repeat(64), index: "0", total: "1", data: parts[0], callback: "cbc" });
    const xs = parseJsonp(await (await fetch(`${base}/api/hub/upload/chunk-jsonp?${xsQs}`, { headers: { cookie, "sec-fetch-site": "cross-site" } })).text());
    ok(xs.code === "CSRF_BLOCKED" && xs.httpStatus === 403, "jsonp chunk cross-site blocked");
    const weakQs = new URLSearchParams({ uploadId: "short123", index: "0", total: "1", data: parts[0], callback: "cbc" });
    const weak = parseJsonp(await (await fetch(`${base}/api/hub/upload/chunk-jsonp?${weakQs}`, { headers: { cookie } })).text());
    ok(weak.code === "BAD_CHUNK", "jsonp chunk weak upload id rejected");
    // job start via JSONP twice, same idempotency = one debit
    const startQs = new URLSearchParams({ mode: "bg-remove", bgColor: "#ffffff", imageUploadId: uploadId, idempotencyKey: "jsonp1", callback: "cbs" });
    const j1 = parseJsonp(await (await fetch(`${base}/api/hub/ai-photo/jobs-jsonp?${startQs}`, { headers: { cookie } })).text());
    ok(j1.jobId && j1.balance === 23 && j1.httpStatus === 202, "jsonp job start debits 2");
    const j2 = parseJsonp(await (await fetch(`${base}/api/hub/ai-photo/jobs-jsonp?${startQs}`, { headers: { cookie } })).text());
    ok(j2.jobId === j1.jobId && j2.balance === 23, "jsonp job retry no double debit");
    await new Promise((r) => setTimeout(r, 80));
    const poll = await (await fetch(`${base}/api/hub/ai-photo/jobs/${j1.jobId}`, { headers: { cookie } })).json();
    ok(poll.status === "done" && geminiCalls === 1, "jsonp-started job done once");
    // missing chunk via JSONP start -> 409 payload, no debit
    const up2 = "c".repeat(64);
    const oneQs = new URLSearchParams({ uploadId: up2, index: "0", total: "3", data: parts[0], callback: "cbc" });
    await fetch(`${base}/api/hub/upload/chunk-jsonp?${oneQs}`, { headers: { cookie } });
    const incQs = new URLSearchParams({ mode: "bg-remove", imageUploadId: up2, idempotencyKey: "jsonp2", callback: "cbs" });
    const inc = parseJsonp(await (await fetch(`${base}/api/hub/ai-photo/jobs-jsonp?${incQs}`, { headers: { cookie } })).text());
    ok(inc.code === "UPLOAD_INCOMPLETE" && inc.httpStatus === 409 && inc.received === 1 && inc.total === 3, "jsonp missing chunk 409 diagnostic");
    const credits = await (await fetch(`${base}/api/hub/credits`, { headers: { cookie } })).json();
    ok(credits.balance === 23, "jsonp incomplete upload no debit");
    // OCR via JSONP chunks + JSONP start
    const ocrUp = "d".repeat(64);
    const ocrParts = [];
    for (let i = 0; i < img.length; i += 10) ocrParts.push(img.slice(i, i + 10));
    for (let i = 0; i < ocrParts.length; i += 1) {
      const qs = new URLSearchParams({ uploadId: ocrUp, index: String(i), total: String(ocrParts.length), data: ocrParts[i], callback: "cbc" });
      await fetch(`${base}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } });
    }
    const ocrQs = new URLSearchParams({ fileUploadId: ocrUp, language: "ben", engine: "1", callback: "cbo" });
    const ocrStart = parseJsonp(await (await fetch(`${base}/api/hub/ocr-jsonp?${ocrQs}`, { headers: { cookie } })).text());
    ok(ocrStart.jobId && ocrStart.httpStatus === 202, "ocr jsonp start 202");
    let ocrView = null;
    for (let i = 0; i < 50; i += 1) {
      ocrView = await (await fetch(`${base}/api/hub/ocr/jobs/${ocrStart.jobId}`, { headers: { cookie } })).json();
      if (ocrView.status === "done" || ocrView.status === "error") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    ok(ocrView.status === "done" && ocrView.text.includes("jsonp"), "OCR via JSONP chunks returns text");
  });
  const hubSrc2 = read("lib/hub-routes.js");
  ok(hubSrc2.includes("/api/hub/upload/chunk-jsonp") && hubSrc2.includes("jobs-jsonp") && hubSrc2.includes("ocr-jsonp"), "server JSONP chunk/start routes");
}

// Cross-instance shared store: chunks/job/credits/OCR written via
// instance A must be visible to instance B (separate registerHubRoutes
// + separate memory cache, one shared backing Map = mock Firestore).
{
  const { createSharedStore } = require("../lib/shared-store.js");
  const backing = new Map();
  let geminiCalls = 0;
  const depsFor = () => ({
    sharedStore: createSharedStore({ memory: backing, memoryOnly: true }),
    getGeminiClient: () => ({
      interactions: { create: async () => { geminiCalls += 1; return { output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } }; } }
    }),
    getConfiguredGeminiApiKey: () => "test",
    ocrFetch: async () => ({ ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "cross লেখা" }] }) })
  });
  const parseJsonp = (t) => JSON.parse(t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")));
  await withServer(depsFor(), async (baseA) => {
    await withServer(depsFor(), async (baseB) => {
      const pingRes = await fetch(`${baseA}/api/hub/transport/ping?callback=cbp`);
      const cookie = pingRes.headers.get("set-cookie") || "";
      const bigImg = "data:image/jpeg;base64," + "QUJD".repeat(20000);
      const parts = [];
      for (let i = 0; i < bigImg.length; i += 6000) parts.push(bigImg.slice(i, i + 6000));
      const uploadId = "e".repeat(64);
      // first half of chunks to A, rest to B, out of order
      const half = Math.floor(parts.length / 2);
      for (const idx of [...parts.keys()].reverse()) {
        const base = idx < half ? baseA : baseB;
        const qs = new URLSearchParams({ uploadId, index: String(idx), total: String(parts.length), data: parts[idx], callback: "cbc" });
        const ack = parseJsonp(await (await fetch(`${base}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } })).text());
        ok(!ack.code, `cross-instance chunk ${idx} ack`);
      }
      const statusB = await (await fetch(`${baseB}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
      ok(statusB.complete === true, "cross-instance upload complete on B");
      // cookie change must not break capability-id upload
      const statusNoCookie = await fetch(`${baseB}/api/hub/upload/${uploadId}/status`);
      ok(statusNoCookie.status === 200, "capability upload id survives cookie change");
      // job start on B, poll on A, idempotent retry on A = one debit
      const startQs = new URLSearchParams({ mode: "bg-remove", bgColor: "#ffffff", imageUploadId: uploadId, idempotencyKey: "cross1", callback: "cbs" });
      const j1 = parseJsonp(await (await fetch(`${baseB}/api/hub/ai-photo/jobs-jsonp?${startQs}`, { headers: { cookie } })).text());
      ok(j1.jobId && j1.balance === 23, "cross-instance job start debits 2");
      const j2 = parseJsonp(await (await fetch(`${baseA}/api/hub/ai-photo/jobs-jsonp?${startQs}`, { headers: { cookie } })).text());
      ok(j2.jobId === j1.jobId && j2.balance === 23, "cross-instance idempotent retry no double debit");
      await new Promise((r) => setTimeout(r, 120));
      const pollA = await (await fetch(`${baseA}/api/hub/ai-photo/jobs/${j1.jobId}`, { headers: { cookie } })).json();
      ok(pollA.status === "done" && pollA.balance === 23 && geminiCalls === 1, "cross-instance job poll done once");
      const creditsB = await (await fetch(`${baseB}/api/hub/credits`, { headers: { cookie } })).json();
      ok(creditsB.balance === 23, "cross-instance credits shared");
      // OCR job started on A, polled on B
      const ocrUp = "f".repeat(64);
      const ocrParts = [];
      for (let i = 0; i < img.length; i += 10) ocrParts.push(img.slice(i, i + 10));
      for (let i = 0; i < ocrParts.length; i += 1) {
        const qs = new URLSearchParams({ uploadId: ocrUp, index: String(i), total: String(ocrParts.length), data: ocrParts[i], callback: "cbc" });
        await fetch(`${baseA}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } });
      }
      const ocrQs = new URLSearchParams({ fileUploadId: ocrUp, language: "ben", engine: "1", callback: "cbo" });
      const ocrStart = parseJsonp(await (await fetch(`${baseA}/api/hub/ocr-jsonp?${ocrQs}`, { headers: { cookie } })).text());
      let ocrView = null;
      for (let i = 0; i < 50; i += 1) {
        ocrView = await (await fetch(`${baseB}/api/hub/ocr/jobs/${ocrStart.jobId}`, { headers: { cookie } })).json();
        if (ocrView.status === "done" || ocrView.status === "error") break;
        await new Promise((r) => setTimeout(r, 20));
      }
      ok(ocrView.status === "done" && ocrView.text.includes("cross"), "cross-instance OCR job poll");
    });
  });
  const rules = read("firestore.rules");
  ok(rules.includes("hubUploadChunks") && rules.includes("hubCredits") && rules.includes("isValidHubDoc"), "firestore rules hub shared collections");
  const sharedSrc = read("lib/shared-store.js");
  ok(sharedSrc.includes("firestore.googleapis.com") && sharedSrc.includes("createSharedStore"), "shared store Firestore REST");
}


// Round 4 race: parallel chunk writers across two instances with a
// delayed fake-Firestore backing. Meta received-list RMW lost
// chunks 41-45/50 live; received must derive from chunk docs.
{
  const { createSharedStore } = require("../lib/shared-store.js");
  const docs = new Map(); // "coll/id" -> payload string
  let failNextChunkPatch = 0;
  const fakeFirestore = async (url, init = {}) => {
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 12)));
    const m = /\/documents\/([^/]+)\/([^?]+)/.exec(url);
    const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
    const method = init.method || "GET";
    if (method === "PATCH") {
      if (key.startsWith("hubUploadChunks/") && failNextChunkPatch > 0) {
        failNextChunkPatch -= 1;
        return { ok: false, status: 503, json: async () => ({}) };
      }
      docs.set(key, JSON.parse(init.body).fields.payload.stringValue);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (method === "DELETE") { docs.delete(key); return { ok: true, status: 200, json: async () => ({}) }; }
    if (!docs.has(key)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ fields: { payload: { stringValue: docs.get(key) } } }) };
  };
  const cfg = { projectId: "p", apiKey: "k", firestoreDatabaseId: "db" };
  const depsFor = () => ({
    sharedStore: createSharedStore({ firebaseConfig: cfg, fetchImpl: fakeFirestore }),
    getGeminiClient: () => ({ interactions: { create: async () => ({ output_image: { data: Buffer.from("png").toString("base64"), mime_type: "image/png" } }) } }),
    getConfiguredGeminiApiKey: () => "test"
  });
  const parseJsonp = (t) => JSON.parse(t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")));
  await withServer(depsFor(), async (baseA) => {
    await withServer(depsFor(), async (baseB) => {
      const cookie = (await fetch(`${baseA}/api/hub/transport/ping?callback=cbp`)).headers.get("set-cookie") || "";
      const bigImg = "data:image/jpeg;base64," + "QUJD".repeat(72500); // ~290KB, 50 chunks
      const parts = [];
      for (let i = 0; i < bigImg.length; i += 6000) parts.push(bigImg.slice(i, i + 6000));
      ok(parts.length >= 49, "race test ~50 chunks");
      const uploadId = "9".repeat(64);
      failNextChunkPatch = 2; // transient store failures must retry server-side
      // Old client behaviour: 6 parallel writers, alternating instances.
      let cursor = 0;
      const worker = async () => {
        for (;;) {
          const idx = cursor; cursor += 1;
          if (idx >= parts.length) return;
          const base = idx % 2 ? baseA : baseB;
          const qs = new URLSearchParams({ uploadId, index: String(idx), total: String(parts.length), data: parts[idx], callback: "cbc" });
          const ack = parseJsonp(await (await fetch(`${base}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } })).text());
          ok(!ack.code && ack.stored === true, `race chunk ${idx} stored ack`);
        }
      };
      await Promise.all(Array.from({ length: 6 }, () => worker()));
      const status = await (await fetch(`${baseB}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
      ok(status.complete === true && status.received === parts.length && status.missingCount === 0, "parallel race: derived status complete, no lost chunks");
      // Corrupt/erase any meta received list: status must not care.
      const metaKey = `hubUploads/${uploadId}`;
      const meta = JSON.parse(docs.get(metaKey));
      meta.received = [0, 1, 2];
      docs.set(metaKey, JSON.stringify(meta));
      const status2 = await (await fetch(`${baseA}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
      ok(status2.complete === true, "status ignores stale meta received list");
      // Missing-chunk resend round: delete 41-45, status lists them,
      // re-send only those, complete again, then job assembles.
      for (let i = 41; i <= 45 && i < parts.length; i += 1) docs.delete(`hubUploadChunks/${uploadId}_${i}`);
      const status3 = await (await fetch(`${baseA}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
      ok(status3.complete === false && status3.missingCount === 5 && status3.missing.join(",") === "41,42,43,44,45", "status lists exactly missing 41-45");
      for (const idx of status3.missing) {
        const qs = new URLSearchParams({ uploadId, index: String(idx), total: String(parts.length), data: parts[idx], callback: "cbc" });
        const ack = parseJsonp(await (await fetch(`${baseB}/api/hub/upload/chunk-jsonp?${qs}`, { headers: { cookie } })).text());
        ok(!ack.code, `resend missing chunk ${idx} ack`);
      }
      const status4 = await (await fetch(`${baseB}/api/hub/upload/${uploadId}/status`, { headers: { cookie } })).json();
      ok(status4.complete === true && status4.received === parts.length, "complete after missing resend round");
      const startQs = new URLSearchParams({ mode: "bg-remove", bgColor: "#ffffff", imageUploadId: uploadId, idempotencyKey: "race1", callback: "cbs" });
      const job = parseJsonp(await (await fetch(`${baseB}/api/hub/ai-photo/jobs-jsonp?${startQs}`, { headers: { cookie } })).text());
      ok(job.jobId && job.balance === 23, "assembled upload starts job, one debit");
    });
  });
  const client = read("src/services/aiPhotoJob.ts");
  ok(client.includes("CHUNK_CONCURRENCY = 2") && client.includes("CHUNK_RESEND_ROUNDS") && client.includes("uploadStatus"), "client low parallelism + missing resend rounds");
  const hub = read("lib/hub-routes.js");
  ok(hub.includes("probeChunks") && !hub.includes("meta.received ="), "server derived received, no meta RMW");
}


// Round 5: jobs hang live after upload (background freeze). Drive
// execution inside requests, poll-enforced deadlines, refund once,
// missing-key immediate, OCR Engine 2 fallback, result chunks.
{
  // Missing Gemini key: immediate Bengali error, no debit, no hang.
  await withServer({}, async (base) => {
    const t0 = Date.now();
    const res = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, idempotencyKey: "nokey1" })
    });
    const data = await res.json();
    const cookie = res.headers.get("set-cookie") || "";
    ok(res.status === 503 && data.code === "MISSING_API_KEY", "missing Gemini key immediate 503");
    ok(data.error.includes("GEMINI_API_KEY") && data.error.includes("API_KEY"), "missing key error names env aliases");
    ok(Date.now() - t0 < 3000, "missing key does not hang");
    const credits = await (await fetch(`${base}/api/hub/credits`, { headers: { cookie } })).json();
    ok(credits.balance === 25, "missing key no debit");
  });

  // Deadline on poll: Gemini hangs, background driver claimed with a
  // fresh heartbeat; after deadlineAt the poll itself fails the job
  // and refunds exactly once across repeated polls.
  await withServer({
    aiProcessTimeoutMs: 400,
    aiGeminiTimeoutMs: 60_000, // Gemini abort later than job deadline
    getGeminiClient: () => ({ interactions: { create: () => new Promise(() => {}) } }),
    getConfiguredGeminiApiKey: () => "test"
  }, async (base) => {
    const startRes = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, idempotencyKey: "dl1" })
    });
    const start = await startRes.json();
    const cookie = startRes.headers.get("set-cookie") || "";
    ok(start.status === "running" && start.balance === 23, "deadline job debited 2");
    ok(start.stage && start.deadlineAt > start.startedAt, "job stage + deadline exposed");
    await new Promise((r) => setTimeout(r, 600));
    const poll1 = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}?meta=1`, { headers: { cookie } })).json();
    ok(poll1.status === "error" && poll1.code === "AI_TIMEOUT", "poll enforces deadline -> AI_TIMEOUT");
    ok(poll1.stage === "failed" && poll1.refunded === true, "deadline job failed + refunded");
    ok(poll1.balance === 25, "deadline refund restores balance");
    ok(poll1.error.includes("ফেরত"), "deadline Bengali refund error");
    const poll2 = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}?meta=1`, { headers: { cookie } })).json();
    const poll3 = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}/drive?callback=cbd`, { headers: { cookie } })).text();
    ok(poll2.balance === 25, "repeated poll does not refund twice");
    ok(poll3.includes('"balance":25'), "drive after deadline does not refund twice");
    const refunds = poll2.transactions.filter((t) => t.type === "refund");
    ok(refunds.length === 1, "exactly one refund transaction");
  });

  // Drive executes inside the request and result chunks assemble.
  let geminiCalls2 = 0;
  await withServer({
    getGeminiClient: () => ({
      interactions: {
        create: async () => {
          geminiCalls2 += 1;
          return { output_image: { data: Buffer.from("result-bytes").toString("base64"), mime_type: "image/png" } };
        }
      }
    }),
    getConfiguredGeminiApiKey: () => "test"
  }, async (base) => {
    const startRes = await fetch(`${base}/api/hub/ai-photo/jobs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "bg-remove", imageDataUrl: img, idempotencyKey: "drv1" })
    });
    const start = await startRes.json();
    const cookie = startRes.headers.get("set-cookie") || "";
    const driveText = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}/drive?callback=cbd`, { headers: { cookie } })).text();
    const drive = JSON.parse(driveText.slice(driveText.indexOf("(") + 1, driveText.lastIndexOf(")")));
    ok(drive.status === "done" && drive.stage === "done", "drive completes job in-request");
    ok(drive.resultChunks >= 1 && !drive.imageDataUrl, "drive returns meta + result chunks, no large body");
    let assembled = "";
    for (let i = 0; i < drive.resultChunks; i += 1) {
      const chunk = await (await fetch(`${base}/api/hub/ai-photo/jobs/${start.jobId}/result-chunk?index=${i}`, { headers: { cookie } })).json();
      ok(chunk.ok && chunk.index === i, `result chunk ${i} ok`);
      assembled += chunk.data;
    }
    ok(assembled.startsWith("data:image/png;base64,"), "result chunks assemble to image data URL");
    ok(geminiCalls2 === 1, "drive + background claim runs Gemini once");
  });

  // OCR Engine 1 failure -> Engine 2 fallback inside deadline.
  const enginesSeen = [];
  await withServer({
    ocrFetch: async (_url, init) => {
      const engine = new URLSearchParams(init.body).get("OCREngine");
      enginesSeen.push(engine);
      if (engine === "1") {
        return { ok: true, json: async () => ({ OCRExitCode: 3, IsErroredOnProcessing: true, ErrorMessage: "engine fail" }) };
      }
      return { ok: true, json: async () => ({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "fallback লেখা" }] }) };
    }
  }, async (base) => {
    const { data } = await ocrRun(base, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: img, language: "ben", engine: 1 })
    });
    ok(data.text.includes("fallback"), "OCR Engine2 fallback returns text");
    ok(enginesSeen.join(",") === "1,2", "OCR tried Engine1 then Engine2");
    ok(data.engine === 2, "OCR fallback reports engine 2");
  });

  // OCR poll deadline: upstream hangs past job deadline, poll fails it.
  await withServer({
    ocrTimeoutMs: 300,
    ocrUpstreamTimeoutMs: 60_000,
    ocrFetch: () => new Promise(() => {})
  }, async (base) => {
    const startRes = await fetch(`${base}/api/hub/ocr`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileDataUrl: img, language: "ben" })
    });
    const start = await startRes.json();
    const cookie = startRes.headers.get("set-cookie") || "";
    ok(start.jobId && start.stage, "OCR job stage exposed");
    await new Promise((r) => setTimeout(r, 500));
    const poll = await (await fetch(`${base}/api/hub/ocr/jobs/${start.jobId}`, { headers: { cookie } })).json();
    ok(poll.status === "error" && poll.code === "OCR_TIMEOUT", "OCR poll enforces 45s-class deadline");
    ok(poll.error.includes("বেশি সময়"), "OCR deadline Bengali error");
  });

  const hubSrc3 = read("lib/hub-routes.js");
  ok(hubSrc3.includes("/drive") && hubSrc3.includes("enforceAiDeadline") && hubSrc3.includes("enforceOcrDeadline"), "server drive + poll deadlines");
  const ocrClient2 = read("src/modules/Ocr/OcrModule.tsx");
  ok(ocrClient2.includes("api.ocr.space/parse/image") && ocrClient2.includes("helloworld"), "OCR.space kept as fallback");
  ok(ocrClient2.includes("runTesseractOcr") && ocrClient2.includes("20_000"), "OCR Tesseract primary, OCR.space 20s fallback");
  const tessSrc = read("src/services/tesseractOcr.ts");
  ok(tessSrc.includes("ben+eng") && tessSrc.includes("createWorker") && tessSrc.includes("cacheMethod"), "Tesseract ben+eng worker + cache");
  ok(tessSrc.includes("TESSERACT_TIMEOUT") && tessSrc.includes("terminate"), "Tesseract hard deadline + terminate");
  ok(tessSrc.includes("__SBH_TESSERACT__"), "Tesseract mock injection point for tests");
  const photoSrc = read("src/modules/PhotoStudioBD/PhotoStudioBDModule.tsx");
  ok(photoSrc.includes("removeBackgroundFreeAI") && photoSrc.includes("কয়েন কাটা হয়নি/ফেরত যাবে"), "premium failure applies free MODNet, honest no-coin label");
  ok(photoSrc.includes("deadlineMs: 180_000"), "premium client deadline 180s aligned over job 170s");
  ok(read("src/services/aiPhotoJob.ts").includes("AI_JOB_DEADLINE_MS = 180_000") && read("src/services/aiPhotoJob.ts").includes("AI_DRIVE_DEADLINE_MS = 160_000"), "client 180s / drive 160s deadlines");
  ok(read("src/services/aiPhotoJob.ts").includes("সেকেন্ড") && read("src/services/aiPhotoJob.ts").includes("progressTimer"), "progress stage text with elapsed seconds");
  ok(ocrClient2.includes("/drive"), "OCR client drives server job");
  const jobClient2 = read("src/services/aiPhotoJob.ts");
  ok(jobClient2.includes("/drive") && jobClient2.includes("result-chunk"), "AI client drive + result chunks");
  const serverSrc2 = read("server.js");
  ok(serverSrc2.includes("https://api.ocr.space"), "CSP allows direct OCR.space");
  ok(serverSrc2.includes("tessdata.projectnaptha.com") && serverSrc2.includes("worker-src"), "CSP allows Tesseract data + worker");
}


{
  // "লেখা স্পষ্ট করুন" + document background removal (2026-12-22):
  // pure enhance math + Bengali UI wiring + JPG/PNG/PDF downloads.
  const enhanceTmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ocr-enhance-")), "ocrEnhance.mts");
  fs.writeFileSync(enhanceTmp, read("src/services/ocrEnhance.ts"));
  const enh = await import(enhanceTmp);
  ok(enh.DEFAULT_OCR_ENHANCE.auto === true && enh.DEFAULT_OCR_ENHANCE.upscale2x === true,
    "enhance auto + 2x defaults on");
  ok(enh.DOCUMENT_ENHANCE_OPTIONS.mode === "binarize",
    "document preset binarizes (white page, black text)");
  ok(enh.isEnhanceNeutral({ auto: false, sharpen: 0, contrast: 0, brightness: 0, upscale2x: false, mode: "color" }),
    "neutral enhance detected");
  // Coloured/shadowed document: grey-blue page, dark text strokes.
  const W = 60, H = 40;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const text = x >= 10 && x < 14 && y >= 8 && y < 32; // vertical stroke
    rgba.set(text ? [70, 60, 55, 255] : [168, 178, 196, 255], i);
  }
  const doc = enh.enhancePixels(rgba, W, H, enh.DOCUMENT_ENHANCE_OPTIONS);
  ok(doc[0] === 255 && doc[1] === 255 && doc[2] === 255,
    "document background removed to pure white");
  const stroke = (20 * W + 11) * 4;
  ok(doc[stroke] === 0 && doc[stroke + 1] === 0 && doc[stroke + 2] === 0,
    "document text solid black");
  // Shadowed half must stay white (adaptive threshold, not global).
  const shadow = new Uint8ClampedArray(rgba);
  for (let y = 0; y < H; y++) for (let x = 30; x < W; x++) {
    const i = (y * W + x) * 4;
    shadow.set([120, 128, 142, 255], i); // shadowed page, no text
  }
  const docShadow = enh.enhancePixels(shadow, W, H, enh.DOCUMENT_ENHANCE_OPTIONS);
  const shadowPx = (20 * W + 50) * 4;
  ok(docShadow[shadowPx] === 255, "shadowed document background stays white");
  ok(docShadow[stroke] === 0, "text stays black beside shadow");
  const gray = enh.enhancePixels(rgba, W, H, { ...enh.DEFAULT_OCR_ENHANCE, sharpen: 0 });
  ok(gray[0] === gray[1] && gray[1] === gray[2] && gray[0] > 168,
    "grayscale + auto levels whiten the page");
  ok(gray[stroke] < gray[0] - 60, "text/background contrast increased");
  const bright = enh.enhancePixels(rgba, W, H,
    { auto: false, sharpen: 0, contrast: 0, brightness: 40, upscale2x: false, mode: "color" });
  ok(bright[0] > 168, "brightness slider brightens");
  const t = enh.otsuThreshold(new Uint8Array([10, 12, 11, 240, 245, 250]));
  ok(t >= 12 && t < 240, "Otsu threshold separates text from page");
  const ocrUi = read("src/modules/Ocr/OcrModule.tsx");
  ok(ocrUi.includes("লেখা স্পষ্ট করুন") && ocrUi.includes("ডকুমেন্ট ব্যাকগ্রাউন্ড রিমুভ / লেখা স্পষ্ট"),
    "Bengali enhance + document mode labels");
  ok(ocrUi.includes("শার্পনেস") && ocrUi.includes("কনট্রাস্ট") && ocrUi.includes("উজ্জ্বলতা") &&
     ocrUi.includes("২ গুণ বড় করুন") && ocrUi.includes("পুরো সাদা-কালো"),
    "sharpen/contrast/brightness/2x/binarize controls labelled");
  ok(ocrUi.includes("স্পষ্ট করার পর") && ocrUi.includes("আগে"),
    "before/after preview labels");
  ok(ocrUi.includes("document-clear.png") && ocrUi.includes("document-clear.jpg") &&
     ocrUi.includes("document-clear.pdf"),
    "document JPG/PNG/PDF downloads wired");
  ok(ocrUi.includes("preprocessed: Boolean(enhancedUrl)"),
    "OCR re-runs on enhanced image");
}

{
  const ocrUi = read("src/modules/Ocr/OcrModule.tsx");
  ok(ocrUi.includes("embedJpg") && ocrUi.includes("1654"), "document PDF embeds capped JPEG");
  ok(ocrUi.includes("appendChild(a)") && ocrUi.includes("setTimeout(() => URL.revokeObjectURL(url), 4000)"),
    "download anchor attached, revoke delayed (no cancelled PDF)");
  // Browser-like PDF generation: same pdf-lib calls the UI makes.
  const { PDFDocument } = await import("pdf-lib");
  const { readFileSync: rf } = await import("node:fs");
  const jpg = rf(new URL("../app-icon-192.png", import.meta.url)); // png bytes only for size check below
  ok(jpg.length > 0, "fixture readable");
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(jpg);
  const page = doc.addPage([595.28, 841.89]);
  page.drawImage(img, { x: 28, y: 28, width: 539.28, height: 539.28 });
  const bytes = await doc.save();
  ok(bytes.length > 1000 && Buffer.from(bytes.slice(0, 4)).toString() === "%PDF", "A4 PDF blob generated");
}
{
  // Hub rules must work for the server's unauthenticated REST calls:
  // no auth/owner helper in the hub section (an undefined isOwner()
  // in the console-published rules 403'd every GET/PATCH live),
  // unguessable ids, bounded payload/expiry, list never allowed.
  const rules = read("firestore.rules");
  const hubSection = rules.slice(rules.indexOf("function isValidHubId"), rules.indexOf("match /publicShopProfiles"));
  ok(hubSection.length > 500, "hub rules section present");
  ok(!/isOwner\(\)|request\.auth/.test(hubSection.replace(/\/\/[^\n]*/g, "")),
    "hub rules have no auth/owner check (server REST is unauthenticated)");
  for (const coll of ["hubUploads", "hubUploadChunks", "hubJobs", "hubJobChunks", "hubOcrJobs", "hubCredits", "hubIdempotency"]) {
    ok(hubSection.includes(`'${coll}'`), `hub rules cover exact server name ${coll}`);
  }
  ok((hubSection.match(/allow list: if false;/g) || []).length >= 1,
    "hub collections never allow list/query");
  ok(hubSection.includes("docId.size() >= 32") && hubSection.includes("payload.size() <= 300000") &&
     hubSection.includes("request.time.toMillis()"),
    "hub ids unguessable, payload + expiry bounded");
  // Every function called in the hub section is defined in the file.
  const defined = new Set([...rules.matchAll(/function\s+(\w+)\s*\(/g)].map((m) => m[1]));
  const called = new Set([...hubSection.replace(/\/\/[^\n]*/g, "").matchAll(/\b(is\w+|incoming|existing)\s*\(/g)].map((m) => m[1]));
  ok([...called].every((fn) => defined.has(fn)), "hub rules call only defined functions");

  // Premium buttons: configured:false shows Bengali key instructions
  // and never attempts a coin job.
  const studioUi = read("src/modules/PhotoStudioBD/PhotoStudioBDModule.tsx");
  ok(studioUi.includes("Gemini API key বসানো হয়নি") && studioUi.includes("GEMINI_API_KEY") &&
     studioUi.includes("premiumConfigured === false"),
    "premium bg-remove shows Bengali Gemini key instructions when unconfigured");
  ok(/disabled=\{!sourceUrl \|\| premiumBusy \|\| aiBgBusy \|\| premiumConfigured === false\}/.test(studioUi),
    "premium button disabled when Gemini key missing (no coin attempt)");
  ok(Buffer.byteLength(rules) < 200000 && !/^\s/m.test(rules), "rules compact <200KB, no indent bloat on publish");
  ok(studioUi.includes("প্রিমিয়াম AI ব্যর্থ: ${msg}"), "premium UI shows exact server error+code, not generic");
  ok(read("src/services/aiPhotoJob.ts").includes("view.code || view.errorCode"), "job client appends error code");
  ok(read("lib/shared-store.js").includes("memory.get(memKey(coll, id)) ?? null"), "degraded store fresh-get falls back to memory");
  ok(read("lib/hub-routes.js").includes('shared.lastErrorStatus === 403'), "degraded store accepts memory so job completes via drive");
  const cleanupUi = read("src/modules/Cleanup/CleanupModule.tsx");
  ok(cleanupUi.includes("Gemini API key বসানো হয়নি") && cleanupUi.includes("aiConfigured === false"),
    "cleanup AI button shows Bengali Gemini key instructions when unconfigured");
}
console.log(`tools-new: ${checks} checks passed`);
