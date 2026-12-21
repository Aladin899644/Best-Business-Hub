import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";

/**
 * Background-removal Web Worker.
 *
 * Why a worker (live hang 2026-12-21): MediaPipe creation + the
 * synchronous warm-up/inference seg.segment() used to run on the main
 * thread. In the user's Chrome that WASM call deadlocked, so no
 * setTimeout deadline could ever fire and the UI hung forever at
 * "AI মডেল লোড হচ্ছে…" with no error. Inside a worker the main thread
 * stays alive, enforces a hard deadline, terminates a stuck worker,
 * shows a Bengali error with retry, and respawns a fresh worker.
 */

const LOCAL_BUNDLED_MODEL_PATH = "/mediapipe/selfie_segmenter.tflite";
const LOCAL_MODEL_PROXY_PATH = "/api/hub/bg-model";
const REMOTE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";
const GSTATIC_WASM_BASE = "https://www.gstatic.com/mediapipe/tasks-vision/1.5.0";

// Native input size of selfie_segmenter.tflite is 256x256.
const DETECT_MAX_SIDE = 256;

interface InitMessage {
  id: number;
  type: "init";
  origin: string;
}
interface SegmentMessage {
  id: number;
  type: "segment";
  origin: string;
  width: number;
  height: number;
  buffer: ArrayBuffer;
}
type InMessage = InitMessage | SegmentMessage;

const ctx = self as unknown as {
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<InMessage>) => void) | null;
};

let segmenter: ImageSegmenter | null = null;
let initPromise: Promise<number> | null = null;
let cachedModelBytes: Uint8Array | null = null;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  onLateResolve?: (val: T) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, ms);
    promise.then(
      (val) => {
        if (settled) {
          onLateResolve?.(val);
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchBytesWithTimeout(url: string, timeoutMs: number): Promise<Uint8Array> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 10000) throw new Error("মডেল ফাইল অসম্পূর্ণ।");
    const bytes = new Uint8Array(buf);
    // A static host without the model file often answers 200 with
    // index.html (SPA fallback). Reject anything that is not a real
    // .tflite (flatbuffer identifier "TFL3" at offset 4).
    const magic = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (magic !== "TFL3") throw new Error("মডেল ফাইল সঠিক নয়।");
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

async function getModelBytes(origin: string): Promise<Uint8Array> {
  if (cachedModelBytes) return cachedModelBytes;
  for (const url of [
    `${origin}${LOCAL_BUNDLED_MODEL_PATH}`,
    `${origin}${LOCAL_MODEL_PROXY_PATH}`,
    REMOTE_MODEL_URL
  ]) {
    try {
      const bytes = await fetchBytesWithTimeout(url, url.startsWith(origin) ? 6000 : 10000);
      cachedModelBytes = bytes;
      return bytes;
    } catch {
      // Try next source
    }
  }
  throw new Error(
    "AI মডেল প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।"
  );
}

function warmUpSegmenter(seg: ImageSegmenter): number {
  // Synchronous inference — safe here: if it deadlocks, only this
  // worker thread blocks and the main thread terminates us.
  const data = new Uint8ClampedArray(DETECT_MAX_SIDE * DETECT_MAX_SIDE * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 136;
    data[i + 1] = 136;
    data[i + 2] = 136;
    data[i + 3] = 255;
  }
  const img = new ImageData(data, DETECT_MAX_SIDE, DETECT_MAX_SIDE);
  const t0 = performance.now();
  const result = seg.segment(img);
  result.close();
  return performance.now() - t0;
}

async function buildSegmenter(origin: string): Promise<number> {
  const localWasmBase = `${origin}/mediapipe/wasm`;
  // Model bytes and the WASM fileset download in parallel.
  // useModule=true: module workers have no importScripts/document, so
  // the ES-module WASM loader (vision_wasm_module_internal.js, served
  // by server.js from node_modules) must be used.
  const [modelBytes, localVision] = await Promise.all([
    getModelBytes(origin),
    withTimeout(
      FilesetResolver.forVisionTasks(localWasmBase, true),
      8000,
      "AI রানটাইম প্রস্তুত করতে সময় বেশি লেগেছে।"
    ).catch(() => null)
  ]);
  const vision =
    localVision ??
    (await withTimeout(
      FilesetResolver.forVisionTasks(GSTATIC_WASM_BASE, true),
      8000,
      "AI রানটাইম প্রস্তুত করতে সময় বেশি লেগেছে।"
    ).catch(() => null));
  if (!vision) {
    throw new Error(
      "ব্যাকগ্রাউন্ড রিমুভ ইঞ্জিন চালু করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  }

  // CPU/XNNPACK only, deliberately: measured 2026-12-21, the GPU
  // delegate was 3-4x SLOWER end-to-end (confidence-mask ReadPixels
  // sync stall) than CPU for this 256px model.
  const seg = await withTimeout(
    ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetBuffer: modelBytes.slice(),
        delegate: "CPU"
      },
      runningMode: "IMAGE",
      outputCategoryMask: false,
      outputConfidenceMasks: true
    }),
    12000,
    "AI ইঞ্জিন চালু হতে সময় বেশি লেগেছে।",
    (lateSeg) => {
      try {
        lateSeg.close();
      } catch {
        // Ignore cleanup errors for late instances
      }
    }
  );
  try {
    const warmMs = warmUpSegmenter(seg);
    segmenter = seg;
    return warmMs;
  } catch (err) {
    try {
      seg.close();
    } catch {
      // ignore
    }
    throw err;
  }
}

function ensureInit(origin: string): Promise<number> {
  if (segmenter) return Promise.resolve(0);
  if (!initPromise) {
    initPromise = buildSegmenter(origin).finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

ctx.onmessage = (ev: MessageEvent<InMessage>) => {
  const msg = ev.data;
  void (async () => {
    try {
      if (msg.type === "init") {
        const warmMs = await ensureInit(msg.origin);
        ctx.postMessage({ id: msg.id, type: "ready", warmMs });
        return;
      }
      // segment
      await ensureInit(msg.origin);
      if (!segmenter) throw new Error("AI ইঞ্জিন প্রস্তুত নয়।");
      const rgba = new Uint8ClampedArray(msg.buffer);
      const img = new ImageData(rgba, msg.width, msg.height);
      // Synchronous WASM inference on the worker thread only.
      const result = segmenter.segment(img);
      try {
        const masks = result.confidenceMasks;
        if (!masks || masks.length === 0) {
          throw new Error("AI মাস্ক তৈরি করতে পারেনি। অনুগ্রহ করে পরিষ্কার পোর্ট্রেট ছবি দিন।");
        }
        const personMask = masks.length >= 2 ? masks[1] : masks[0];
        const raw = personMask.getAsFloat32Array();
        const probs = new Float32Array(raw.length);
        probs.set(raw);
        ctx.postMessage(
          {
            id: msg.id,
            type: "mask",
            width: personMask.width,
            height: personMask.height,
            buffer: probs.buffer
          },
          [probs.buffer]
        );
      } finally {
        result.close();
      }
    } catch (err) {
      ctx.postMessage({
        id: msg.id,
        type: "error",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  })();
};
