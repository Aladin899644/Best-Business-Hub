import { loadImage } from "./canvasService";
import BgRemovalWorker from "./bgRemovalWorker?worker";

/**
 * Background removal runs MediaPipe inside a Web Worker
 * (bgRemovalWorker.ts). Live hang 2026-12-21: synchronous WASM
 * warm-up/inference on the main thread deadlocked in the user's
 * Chrome, so no timeout could fire and the UI hung forever at
 * "AI মডেল লোড হচ্ছে…". Now the main thread only posts messages and
 * enforces hard deadlines: on timeout the worker is terminated, a
 * Bengali error with retry guidance is shown, and the next attempt
 * respawns a fresh worker. UI can never hang silently.
 */

// Native input size of selfie_segmenter.tflite is 256x256.
const DETECT_MAX_SIDE = 256;
// 1024px output is still >2x full BD passport 300 DPI (413x531 px).
const OUTPUT_MAX_SIDE = 1024;

// Hard main-thread deadlines. Cold includes model+WASM download,
// engine creation and warm-up inside the worker; warm is one
// inference. Exceeding either terminates the worker.
const COLD_DEADLINE_MS = 20000;
const WARM_DEADLINE_MS = 10000;

const TIMEOUT_MESSAGE =
  "AI ব্যাকগ্রাউন্ড রিমুভে সময় বেশি লেগেছে, তাই বন্ধ করা হয়েছে। আবার চেষ্টা করুন, অথবা নিচের ‘কালার ফিল’ অপশন ব্যবহার করুন।";

// Cache last segmentation mask so re-applying edge softness is instant.
let lastMaskCache: {
  key: string;
  maskW: number;
  maskH: number;
  probs: Float32Array;
  srcCanvas: HTMLCanvasElement;
} | null = null;

function makeImageKey(dataUrl: string): string {
  const len = dataUrl.length;
  const step = Math.max(1, Math.floor(len / 4096));
  let hash = 0x811c9dc5;
  for (let i = 0; i < len; i += step) {
    hash ^= dataUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${len}:${(hash >>> 0).toString(36)}`;
}

interface WorkerReply {
  id: number;
  type: "ready" | "mask" | "error";
  warmMs?: number;
  width?: number;
  height?: number;
  buffer?: ArrayBuffer;
  message?: string;
}

let worker: Worker | null = null;
let workerReady = false;
let initPromise: Promise<void> | null = null;
let nextRequestId = 1;
const pending = new Map<
  number,
  { resolve: (r: WorkerReply) => void; reject: (e: Error) => void; timer: number }
>();

function terminateWorker(reason: string): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore
    }
    worker = null;
  }
  workerReady = false;
  initPromise = null;
  for (const [, entry] of pending) {
    window.clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new BgRemovalWorker();
  w.onmessage = (ev: MessageEvent<WorkerReply>) => {
    const reply = ev.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    window.clearTimeout(entry.timer);
    if (reply.type === "error") {
      const message = reply.message || "AI ব্যাকগ্রাউন্ড রিমুভ করা যায়নি।";
      entry.reject(new Error(message));
      // A failed init/inference can leave the WASM engine in a
      // poisoned half-initialized state ("ModuleFactory not set" on
      // retry). Terminate so the next attempt respawns cleanly.
      terminateWorker(message);
    } else {
      entry.resolve(reply);
    }
  };
  w.onerror = () => {
    terminateWorker(
      "AI ব্যাকগ্রাউন্ড রিমুভ ইঞ্জিনে সমস্যা হয়েছে। আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  };
  worker = w;
  return w;
}

function workerRequest(
  message: Record<string, unknown>,
  transfer: Transferable[],
  deadlineMs: number
): Promise<WorkerReply> {
  const w = getWorker();
  const id = nextRequestId++;
  return new Promise<WorkerReply>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      // Worker is stuck (e.g. WASM deadlock): kill it so the UI
      // recovers with an honest error instead of hanging forever.
      // terminateWorker rejects every pending request, including
      // this one, with TIMEOUT_MESSAGE.
      console.error(`[bg-removal] worker deadline ${deadlineMs}ms exceeded; terminating worker`);
      terminateWorker(TIMEOUT_MESSAGE);
    }, deadlineMs);
    pending.set(id, { resolve, reject, timer });
    try {
      w.postMessage({ ...message, id, origin: window.location.origin }, transfer);
    } catch (err) {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function ensureWorkerReady(): Promise<void> {
  if (workerReady) return;
  if (!initPromise) {
    initPromise = (async () => {
      const reply = await workerRequest({ type: "init" }, [], COLD_DEADLINE_MS);
      workerReady = true;
      console.info(
        `[bg-removal] worker ready warmSegment=${Math.round(reply.warmMs ?? 0)}ms`
      );
    })().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

/** True once the worker segmenter is loaded and warmed up. */
export function isBgRemoverReady(): boolean {
  return workerReady;
}

/**
 * Silently warms up the worker segmenter in the background when a
 * photo tool opens (or its card is hovered/focused).
 */
export function preloadFreeAiBgRemover(): void {
  if (workerReady || initPromise) return;
  void ensureWorkerReady().catch(() => {
    // Silent background preload; errors surface honestly on click.
    // A terminated/timed-out worker respawns on the next attempt.
  });
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function shouldInvertMask(maskData: Float32Array, width: number, height: number): boolean {
  if (width < 8 || height < 8) return false;
  const samplePatchAvg = (x0: number, y0: number, w: number, h: number): number => {
    let sum = 0;
    let count = 0;
    for (let y = y0; y < Math.min(height, y0 + h); y += 1) {
      for (let x = x0; x < Math.min(width, x0 + w); x += 1) {
        sum += maskData[y * width + x];
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  };

  const p = Math.max(2, Math.floor(Math.min(width, height) * 0.08));
  const corners =
    (samplePatchAvg(0, 0, p, p) +
      samplePatchAvg(width - p, 0, p, p) +
      samplePatchAvg(0, height - p, p, p) +
      samplePatchAvg(width - p, height - p, p, p)) /
    4;
  const center = samplePatchAvg(
    Math.floor(width * 0.35),
    Math.floor(height * 0.3),
    Math.floor(width * 0.3),
    Math.floor(height * 0.4)
  );

  return corners > center + 0.15;
}

function compositeCutout(
  srcCanvas: HTMLCanvasElement,
  maskW: number,
  maskH: number,
  probs: Float32Array,
  edgeSoftness: number
): string {
  const w = srcCanvas.width;
  const h = srcCanvas.height;

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const maskCtx = maskCanvas.getContext("2d");
  if (!maskCtx) throw new Error("মাস্ক ক্যানভাস তৈরি ব্যর্থ হয়েছে।");

  const maskImgData = maskCtx.createImageData(maskW, maskH);
  const md = maskImgData.data;

  const spread = 0.08 + (edgeSoftness / 100) * 0.28;
  const edge0 = Math.max(0.05, 0.5 - spread);
  const edge1 = Math.min(0.95, 0.5 + spread);

  for (let i = 0; i < probs.length; i += 1) {
    const alpha = Math.round(smoothstep(edge0, edge1, probs[i]) * 255);
    const px = i * 4;
    md[px] = 255;
    md[px + 1] = 255;
    md[px + 2] = 255;
    md[px + 3] = alpha;
  }
  maskCtx.putImageData(maskImgData, 0, 0);

  // Soft-blur on the tiny 256px mask canvas (<2 ms) instead of the huge full-res canvas (1-4 s!)
  const blurRadius = Math.max(0.4, (edgeSoftness / 100) * 1.3);
  const blurredMask = document.createElement("canvas");
  blurredMask.width = maskW;
  blurredMask.height = maskH;
  const bmCtx = blurredMask.getContext("2d");
  if (!bmCtx) throw new Error("মাস্ক ব্লার তৈরি ব্যর্থ হয়েছে।");
  bmCtx.filter = `blur(${blurRadius.toFixed(2)}px)`;
  bmCtx.drawImage(maskCanvas, 0, 0);
  bmCtx.filter = "none";

  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) throw new Error("আউটপুট ক্যানভাস তৈরি ব্যর্থ হয়েছে।");

  outCtx.drawImage(srcCanvas, 0, 0, w, h);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.globalCompositeOperation = "destination-in";
  outCtx.drawImage(blurredMask, 0, 0, w, h);
  outCtx.globalCompositeOperation = "source-over";

  return outCanvas.toDataURL("image/png");
}

/**
 * Fast, free client-side AI background removal (MediaPipe selfie
 * segmenter in a Web Worker). Zero API key, zero server cost.
 * Hard deadlines guarantee the UI never hangs silently: worst case
 * ~20s cold / ~10s warm, then a Bengali error and a fresh worker on
 * retry.
 */
export async function removeBackgroundFreeAI(
  imageDataUrl: string,
  options?: {
    edgeSoftness?: number; // 0..100 (default 45)
    onProgress?: (label: string) => void;
  }
): Promise<string> {
  const onProgress = options?.onProgress;
  const rawSoftness = Number(options?.edgeSoftness);
  const edgeSoftness = Math.max(10, Math.min(90, Number.isFinite(rawSoftness) ? rawSoftness : 45));
  if (!imageDataUrl) throw new Error("কোনো ছবি নির্বাচন করা হয়নি। প্রথমে ছবি আপলোড করুন।");
  const key = makeImageKey(imageDataUrl);

  if (lastMaskCache && lastMaskCache.key === key) {
    onProgress?.("ব্যাকগ্রাউন্ড রিমুভ হচ্ছে...");
    return compositeCutout(
      lastMaskCache.srcCanvas,
      lastMaskCache.maskW,
      lastMaskCache.maskH,
      lastMaskCache.probs,
      edgeSoftness
    );
  }

  onProgress?.(
    workerReady ? "ব্যাকগ্রাউন্ড সরানো হচ্ছে…" : "AI মডেল লোড হচ্ছে… (প্রথমবার একটু সময় লাগবে)"
  );

  const [, img] = await Promise.all([ensureWorkerReady(), loadImage(imageDataUrl)]);
  onProgress?.("ব্যাকগ্রাউন্ড সরানো হচ্ছে…");

  const scale = Math.min(1, OUTPUT_MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) throw new Error("ক্যানভাস তৈরি করা যায়নি।");
  srcCtx.drawImage(img, 0, 0, w, h);

  const dScale = Math.min(1, DETECT_MAX_SIDE / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * dScale));
  const dh = Math.max(1, Math.round(h * dScale));
  const detectCanvas = document.createElement("canvas");
  detectCanvas.width = dw;
  detectCanvas.height = dh;
  const detectCtx = detectCanvas.getContext("2d");
  if (!detectCtx) throw new Error("ডিটেকশন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  detectCtx.drawImage(srcCanvas, 0, 0, dw, dh);
  const pixels = detectCtx.getImageData(0, 0, dw, dh);

  let maskW = 0;
  let maskH = 0;
  let probs: Float32Array;
  try {
    const reply = await workerRequest(
      { type: "segment", width: dw, height: dh, buffer: pixels.data.buffer },
      [pixels.data.buffer],
      WARM_DEADLINE_MS
    );
    if (!reply.buffer || !reply.width || !reply.height) {
      throw new Error("AI মাস্ক তৈরি করতে পারেনি। অনুগ্রহ করে পরিষ্কার পোর্ট্রেট ছবি দিন।");
    }
    maskW = reply.width;
    maskH = reply.height;
    const rawMask = new Float32Array(reply.buffer);
    const invert = shouldInvertMask(rawMask, maskW, maskH);
    probs = new Float32Array(rawMask.length);
    for (let i = 0; i < rawMask.length; i += 1) {
      probs[i] = invert ? 1 - rawMask[i] : rawMask[i];
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/[\u0980-\u09FF]/.test(msg)) throw err;
    console.error("[bg-removal] segmentation failed:", err);
    throw new Error(
      "AI ব্যাকগ্রাউন্ড রিমুভ করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন, অথবা নিচের ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  }

  lastMaskCache = { key, maskW, maskH, probs, srcCanvas };
  return compositeCutout(srcCanvas, maskW, maskH, probs, edgeSoftness);
}
