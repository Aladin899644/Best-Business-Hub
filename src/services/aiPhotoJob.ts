// Async AI photo job client.
//
// Live 2026-12-22: premium bg-remove hung 6-7 minutes on
// "AI কাজ করছে" — the single long-held POST (large image up, Gemini
// wait, large image down) stalls in the AI Studio applet proxy, the
// same transport family as the earlier My QR fetch hangs, and the
// AbortController deadline never settled the UI.
//
// New flow: compress the upload, POST /api/hub/ai-photo/jobs (answers
// immediately with a job id), then poll a simple GET every ~2.5s with
// a JSONP script-tag fallback when fetch hangs/fails. An interval
// watchdog enforces a hard overall deadline so the spinner can never
// run forever, even if every promise hangs.

import type { CreditTransaction } from "@/types";

export interface AiJobResult {
  httpStatus?: number;
  ok?: boolean;
  jobId?: string;
  status?: "running" | "done" | "error";
  imageDataUrl?: string;
  model?: string;
  cost?: number;
  balance?: number;
  transactions?: CreditTransaction[];
  verificationCode?: string;
  error?: string;
  refunded?: boolean;
  pollAfterMs?: number;
  code?: string;
  received?: number;
  total?: number;
}

export const AI_JOB_DEADLINE_MS = 100_000;
const START_DEADLINE_MS = 20_000;
const POLL_DEADLINE_MS = 8_000;
const POLL_INTERVAL_MS = 2_500;

let jsonpCounter = 0;

export function jsonpRequest<T>(url: string, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    jsonpCounter += 1;
    const callbackName = `__sbhAiJobCb${Date.now().toString(36)}_${jsonpCounter}`;
    const win = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    let settled = false;
    const cleanup = () => {
      win[callbackName] = () => {};
      setTimeout(() => { delete win[callbackName]; }, 30_000);
      script.remove();
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("JSONP_TIMEOUT"));
    }, timeoutMs);
    win[callbackName] = (data: T) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error("JSONP_ERROR"));
    };
    script.async = true;
    script.src = `${url}${url.includes("?") ? "&" : "?"}callback=${callbackName}&t=${Date.now()}`;
    document.head.appendChild(script);
  });
}

// Race a promise against a hard deadline. Unlike AbortController
// alone, this settles the UI even if the underlying fetch never does.
export function withDeadline<T>(promise: Promise<T>, ms: number, code: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(code)), ms);
    promise.then(
      (v) => { window.clearTimeout(timer); resolve(v); },
      (e) => { window.clearTimeout(timer); reject(e); }
    );
  });
}

async function fetchJson(url: string, init: RequestInit, deadlineMs: number): Promise<{ status: number; data: AiJobResult }> {
  const controller = new AbortController();
  const res = await withDeadline(
    fetch(url, { ...init, credentials: "same-origin", signal: controller.signal }),
    deadlineMs,
    "FETCH_TIMEOUT"
  ).catch((err) => {
    try { controller.abort(); } catch { /* noop */ }
    throw err;
  });
  const text = await withDeadline(res.text().catch(() => ""), deadlineMs, "FETCH_TIMEOUT");
  let data: AiJobResult = {};
  try { data = JSON.parse(text) as AiJobResult; } catch { data = {}; }
  if (!data || typeof data !== "object") data = {};
  if (res.status >= 400 && !data.error) {
    data.error = `সার্ভার উত্তর দিয়েছে কিন্তু কাজ হয়নি (HTTP ${res.status})। আবার চেষ্টা করুন।`;
  }
  return { status: res.status, data };
}

/** Downscale to max 1536px JPEG so upload + Gemini are fast. */
export async function compressForAiUpload(dataUrl: string, maxEdge = 1536, quality = 0.85): Promise<string> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("IMAGE_LOAD_FAILED"));
      i.src = dataUrl;
    });
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale >= 1 && dataUrl.length < 1_500_000) return dataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return dataUrl;
  }
}


// ---- Chunked upload transport (live fix round 3, 2026-12-22) ----
// POST chunks still hit FETCH_TIMEOUT at chunk 1/6 through the AI
// Studio applet proxy; My QR script-tag GET (JSONP) is the only
// transport proven live. Primary: ~6000-char JSONP GET chunks
// (URL-encoded data-URL slices), 6 in flight, retries per chunk,
// POST chunk as fallback. Job start likewise JSONP GET with upload
// ids + scalar params; idempotency key makes fallback debit-safe.
export const CHUNK_CHARS = 6000;
const CHUNK_CONCURRENCY = 6;

export async function pingTransport(): Promise<boolean> {
  try {
    const data = await jsonpRequest<{ ok?: boolean }>("/api/hub/transport/ping", 6_000);
    return Boolean(data?.ok);
  } catch { return false; }
}

function randomUploadId(): string {
  // 32-byte random (64 hex chars): unguessable capability + owner scope.
  try {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  }
}

interface ChunkAck { ok?: boolean; code?: string; error?: string; httpStatus?: number; received?: number; total?: number }

async function sendChunk(uploadId: string, index: number, total: number, data: string): Promise<void> {
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // Primary: JSONP GET script-tag.
    try {
      const qs = new URLSearchParams({ uploadId, index: String(index), total: String(total), data });
      const ack = await jsonpRequest<ChunkAck>(`/api/hub/upload/chunk-jsonp?${qs.toString()}`, 10_000);
      if (!ack.code && (ack.httpStatus === undefined || ack.httpStatus < 400)) return;
      throw new Error(ack.error || ack.code || "BAD_CHUNK");
    } catch (err) {
      lastError = (err as Error).message || "JSONP_ERROR";
      // Server answered with a real rejection: retrying other
      // transports will not help (except transient timeouts).
      if (!/JSONP_TIMEOUT|JSONP_ERROR/.test(lastError)) break;
    }
    // Fallback: small POST chunk (same id/index/total/data).
    try {
      const { status, data: resp } = await fetchJson(
        "/api/hub/upload/chunk",
        { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ uploadId, index, total, data }) },
        10_000
      );
      if (status < 400) return;
      throw new Error(resp.error || `HTTP ${status}`);
    } catch (err) {
      lastError = (err as Error).message || "NETWORK";
    }
  }
  throw new Error(`ছবির অংশ (${index + 1}/${total}) পাঠানো যায়নি: ${lastError}। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।`);
}

export async function uploadDataUrlChunked(
  dataUrl: string,
  onProgress?: (sent: number, total: number) => void
): Promise<string> {
  const total = Math.max(1, Math.ceil(dataUrl.length / CHUNK_CHARS));
  const uploadId = randomUploadId();
  let sent = 0;
  let next = 0;
  let failure: Error | null = null;
  const worker = async () => {
    while (!failure) {
      const index = next;
      next += 1;
      if (index >= total) return;
      try {
        await sendChunk(uploadId, index, total, dataUrl.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS));
        sent += 1;
        onProgress?.(sent, total);
      } catch (err) {
        failure = err as Error;
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, total) }, () => worker()));
  if (failure) throw failure;
  return uploadId;
}

/**
 * Start a job via JSONP GET (primary). Resolves the server payload
 * (including error payloads with httpStatus); rejects only on
 * transport failure so callers can fall back to POST safely.
 */
export async function startJobJsonp<T extends { httpStatus?: number }>(
  path: string,
  params: Record<string, string | number | boolean | undefined>
): Promise<T> {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    qs.set(key, String(value));
  }
  return jsonpRequest<T>(`${path}?${qs.toString()}`, 15_000);
}

export interface RunAiJobOptions {
  body: Record<string, unknown>;
  onStatus?: (label: string) => void;
  onBalance?: (balance: number, transactions: CreditTransaction[]) => void;
  deadlineMs?: number;
}

/**
 * Start an AI job and poll until done/error/deadline.
 * Throws an Error with a Bengali message on failure; the message
 * notes that coins are auto-refunded on server failure.
 */
export async function runAiPhotoJob(options: RunAiJobOptions): Promise<AiJobResult> {
  const deadlineMs = options.deadlineMs ?? AI_JOB_DEADLINE_MS;
  const startedAt = Date.now();
  const remaining = () => deadlineMs - (Date.now() - startedAt);

  // Interval watchdog: even if timers/promises misbehave, the caller
  // is released at the hard deadline.
  let watchdogReject: ((err: Error) => void) | null = null;
  const watchdog = new Promise<never>((_, reject) => { watchdogReject = reject; });
  const watchdogTimer = window.setInterval(() => {
    if (remaining() <= 0 && watchdogReject) {
      window.clearInterval(watchdogTimer);
      watchdogReject(new Error("AI_JOB_DEADLINE"));
    }
  }, 500);

  const work = (async (): Promise<AiJobResult> => {
    options.onStatus?.("AI সার্ভারে ছবি পাঠানো হচ্ছে...");
    const body: Record<string, unknown> = { ...options.body };
    if (!body.idempotencyKey) {
      body.idempotencyKey = `job_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    // Chunked upload first (48KB slices), then a small job-start POST.
    await pingTransport();
    for (const [dataField, idField] of [["imageDataUrl", "imageUploadId"], ["maskDataUrl", "maskUploadId"]] as const) {
      const value = body[dataField];
      if (typeof value === "string" && value.startsWith("data:")) {
        body[idField] = await uploadDataUrlChunked(value, (sent, total) => {
          if (total > 1) options.onStatus?.(`ছবি পাঠানো হচ্ছে... (${sent}/${total})`);
        });
        delete body[dataField];
      }
    }
    const startDeadline = () => Math.min(START_DEADLINE_MS, Math.max(5_000, remaining()));
    let start: { status: number; data: AiJobResult } | null = null;
    let startNetworkError = "";
    // Primary: JSONP GET job start (upload ids + scalar params).
    // Long free-text instructions stay on the POST path.
    const longText = String(body.instructions || "").length > 1500 || String(body.customPrompt || "").length > 1500;
    if (!longText) {
      try {
        const data = await startJobJsonp<AiJobResult>("/api/hub/ai-photo/jobs-jsonp", {
          mode: String(body.mode || "enhance"),
          bgColor: String(body.bgColor || ""),
          outfitPreset: String(body.outfitPreset || ""),
          faceEnhance: body.faceEnhance as boolean | undefined,
          preserveSkinTone: body.preserveSkinTone as boolean | undefined,
          lightingCorrection: body.lightingCorrection as boolean | undefined,
          instructions: String(body.instructions || ""),
          customPrompt: String(body.customPrompt || ""),
          imageUploadId: String(body.imageUploadId || ""),
          maskUploadId: String(body.maskUploadId || ""),
          idempotencyKey: String(body.idempotencyKey || "")
        });
        start = { status: data.httpStatus ?? 202, data };
      } catch (err) {
        startNetworkError = (err as Error).message || "JSONP_ERROR";
        start = null;
      }
    }
    // Fallback: POST start (same idempotency key, no double debit).
    for (let attempt = 0; attempt < 2 && !start; attempt += 1) {
      try {
        start = await fetchJson(
          "/api/hub/ai-photo/jobs",
          { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) },
          startDeadline()
        );
      } catch (err) {
        startNetworkError = (err as Error).message || "NETWORK";
        start = null;
      }
    }
    if (!start) {
      const why = /TIMEOUT/.test(startNetworkError)
        ? "সার্ভার সাড়া দিতে বেশি সময় নিচ্ছে"
        : "সার্ভারের সাথে সংযোগ করা যায়নি";
      throw new Error(`সার্ভারে কাজ শুরু করা যায়নি (${why}, কোড: ${startNetworkError || "NETWORK"})। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন — কয়েন কাটা হলে ব্যর্থতায় স্বয়ংক্রিয়ভাবে ফেরত যাবে, ব্যাল্যান্স দেখুন।`);
    }
    if (start.status >= 400) {
      throw new Error(start.data.error || `সার্ভার কাজ শুরু করতে পারেনি (কোড: ${start.data.code || "START_FAILED"}, HTTP ${start.status})। আবার চেষ্টা করুন।`);
    }
    const job = start.data;
    if (typeof job.balance === "number" && Array.isArray(job.transactions)) {
      options.onBalance?.(job.balance, job.transactions);
    }
    if (job.status === "done" && job.imageDataUrl) return job;
    if (!job.jobId) {
      throw new Error(job.error || "AI কাজ শুরু করা যায়নি। আবার চেষ্টা করুন।");
    }
    options.onStatus?.("AI কাজ করছে... একটু অপেক্ষা করুন।");
    const pollUrl = `/api/hub/ai-photo/jobs/${job.jobId}`;
    while (remaining() > 0) {
      await new Promise((r) => window.setTimeout(r, POLL_INTERVAL_MS));
      let view: AiJobResult | null = null;
      try {
        const polled = await fetchJson(pollUrl, { method: "GET" }, Math.min(POLL_DEADLINE_MS, Math.max(3_000, remaining())));
        view = polled.data;
      } catch {
        // Fetch transport hung/failed: script-tag JSONP behaves like
        // navigation in this deployment (My QR round 6 evidence).
        try {
          view = await jsonpRequest<AiJobResult>(pollUrl, Math.min(POLL_DEADLINE_MS, Math.max(3_000, remaining())));
        } catch {
          view = null; // keep polling until the hard deadline
        }
      }
      if (!view) continue;
      if (typeof view.balance === "number" && Array.isArray(view.transactions)) {
        options.onBalance?.(view.balance, view.transactions);
      }
      if (view.status === "done" && view.imageDataUrl) return view;
      if (view.status === "error") {
        throw new Error(view.error || "AI প্রসেসিং ব্যর্থ হয়েছে। কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে।");
      }
    }
    throw new Error("AI_JOB_DEADLINE");
  })();

  try {
    return await Promise.race([work, watchdog]);
  } catch (err) {
    if ((err as Error).message === "AI_JOB_DEADLINE") {
      throw new Error("AI প্রসেসিংয়ে বেশি সময় লেগেছে, তাই অপেক্ষা বন্ধ করা হয়েছে। সার্ভারে ব্যর্থ হলে কয়েন স্বয়ংক্রিয়ভাবে ফেরত যাবে — ব্যাল্যান্স দেখে আবার চেষ্টা করুন।");
    }
    throw err;
  } finally {
    window.clearInterval(watchdogTimer);
  }
}

/** Best-effort balance refresh after success/failure/refund. */
export async function refreshAiBalance(
  onBalance: (balance: number, transactions: CreditTransaction[]) => void
): Promise<void> {
  try {
    const { data } = await fetchJson("/api/hub/credits", { method: "GET" }, POLL_DEADLINE_MS);
    if (typeof data.balance === "number" && Array.isArray(data.transactions)) {
      onBalance(data.balance, data.transactions);
    }
  } catch {
    try {
      const data = await jsonpRequest<AiJobResult>("/api/hub/credits", POLL_DEADLINE_MS);
      if (typeof data.balance === "number" && Array.isArray(data.transactions)) {
        onBalance(data.balance, data.transactions);
      }
    } catch { /* balance refresh is best-effort */ }
  }
}
