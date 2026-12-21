import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { loadImage } from "./canvasService";

const LOCAL_BUNDLED_MODEL_URL = "/mediapipe/selfie_segmenter.tflite";
const LOCAL_MODEL_PROXY_URL = "/api/hub/bg-model";
const REMOTE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

const GSTATIC_WASM_BASE = "https://www.gstatic.com/mediapipe/tasks-vision/1.5.0";

// Native input size of selfie_segmenter.tflite is 256x256 -> avoids wasted CPU downscaling in WASM
const DETECT_MAX_SIDE = 256;
// 1024px output is still >2x full BD passport 300 DPI (413x531 px) while cutting PNG encode time by ~60%
const OUTPUT_MAX_SIDE = 1024;

let cachedSegmenter: ImageSegmenter | null = null;
let cachedModelBytes: Uint8Array | null = null;
let loadingPromise: Promise<ImageSegmenter> | null = null;

// Cache last segmentation mask so re-applying edge softness takes <15 ms without re-running AI
let lastMaskCache: {
  key: string;
  maskW: number;
  maskH: number;
  probs: Float32Array;
  srcCanvas: HTMLCanvasElement;
} | null = null;

function makeImageKey(dataUrl: string): string {
  // Sampled FNV-1a hash over the whole string: length+head+tail alone can
  // collide for two different photos and reuse the wrong person's mask.
  const len = dataUrl.length;
  const step = Math.max(1, Math.floor(len / 4096));
  let hash = 0x811c9dc5;
  for (let i = 0; i < len; i += step) {
    hash ^= dataUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${len}:${(hash >>> 0).toString(36)}`;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  onLateResolve?: (val: T) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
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
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchBytesWithTimeout(url: string, timeoutMs: number): Promise<Uint8Array> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 10000) throw new Error("মডেল ফাইল অসম্পূর্ণ।");
    const bytes = new Uint8Array(buf);
    // A static host without the model file often answers 200 with index.html
    // (SPA fallback). Reject anything that is not a real .tflite (flatbuffer
    // identifier "TFL3" at offset 4) so the next source is actually tried.
    const magic = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (magic !== "TFL3") throw new Error("মডেল ফাইল সঠিক নয়।");
    return bytes;
  } finally {
    window.clearTimeout(timer);
  }
}

async function getModelBytes(): Promise<Uint8Array> {
  if (cachedModelBytes) return cachedModelBytes;

  for (const url of [LOCAL_BUNDLED_MODEL_URL, LOCAL_MODEL_PROXY_URL, REMOTE_MODEL_URL]) {
    try {
      const bytes = await fetchBytesWithTimeout(url, url.startsWith("/") ? 6000 : 10000);
      cachedModelBytes = bytes;
      return bytes;
    } catch {
      // Try next source
    }
  }
  throw new Error("AI মডেল প্রস্তুত করা যায়নি। ইন্টারনেট সংযোগ দেখে পেজ রিলোড করে আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।");
}

type Delegate = "GPU" | "CPU";
let cachedDelegate: Delegate | null = null;

async function createSegmenter(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  modelBytes: Uint8Array,
  delegate: Delegate,
  timeoutMs: number
): Promise<ImageSegmenter> {
  const createPromise = ImageSegmenter.createFromOptions(vision, {
    baseOptions: {
      modelAssetBuffer: modelBytes.slice(),
      delegate
    },
    runningMode: "IMAGE",
    outputCategoryMask: false,
    outputConfidenceMasks: true
  });

  return withTimeout(
    createPromise,
    timeoutMs,
    "AI ইঞ্জিন চালু হতে সময় বেশি লেগেছে।",
    (lateSeg) => {
      try {
        lateSeg.close();
      } catch {
        // Ignore cleanup errors for late instances
      }
    }
  );
}

/**
 * Run one tiny inference right after creation so shader/kernel compile
 * happens during preload (tool open), not on the user's first click.
 * Throws if the delegate cannot actually segment (some GPUs create OK
 * but fail on first run) so the caller can fall back to CPU.
 */
function warmUpSegmenter(seg: ImageSegmenter): number {
  const c = document.createElement("canvas");
  c.width = DETECT_MAX_SIDE;
  c.height = DETECT_MAX_SIDE;
  const ctx = c.getContext("2d");
  if (!ctx) return Number.POSITIVE_INFINITY;
  ctx.fillStyle = "#888";
  ctx.fillRect(0, 0, c.width, c.height);
  const t0 = performance.now();
  const result = seg.segment(c);
  result.close();
  return performance.now() - t0;
}

async function buildSegmenter(forceCpu = false): Promise<ImageSegmenter> {
  const localWasmBase = `${window.location.origin}/mediapipe/wasm`;
  // Model bytes and the WASM fileset download in parallel — sequentially
  // they were the bulk of the cold-start wait on mobile networks.
  const [modelBytes, localVision] = await Promise.all([
    getModelBytes(),
    withTimeout(
      FilesetResolver.forVisionTasks(localWasmBase),
      8000,
      "AI রানটাইম প্রস্তুত করতে সময় বেশি লেগেছে।"
    ).catch(() => null)
  ]);
  const vision =
    localVision ??
    (await withTimeout(
      FilesetResolver.forVisionTasks(GSTATIC_WASM_BASE),
      8000,
      "AI রানটাইম প্রস্তুত করতে সময় বেশি লেগেছে।"
    ).catch(() => null));
  if (!vision) {
    throw new Error(
      "ব্যাকগ্রাউন্ড রিমুভ ইঞ্জিন চালু করা যায়নি। ইন্টারনেট সংযোগ দেখে পেজ রিলোড করে আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  }

  // CPU/XNNPACK only, deliberately: measured 2026-12-21, the GPU
  // delegate was 3-4x SLOWER end-to-end (confidence-mask ReadPixels
  // sync stall) than CPU for this 256px model — warm removal 326-405ms
  // GPU vs 71-126ms CPU in headless Chromium. forceCpu is kept for the
  // segment-failure retry path.
  void forceCpu;
  const delegates: Delegate[] = ["CPU"];
  const attempts = await Promise.allSettled(
    delegates.map(async (delegate) => {
      const seg = await createSegmenter(vision, modelBytes, delegate, 12000);
      try {
        const warmMs = warmUpSegmenter(seg);
        return { delegate, seg, warmMs };
      } catch (warmErr) {
        try { seg.close(); } catch { /* ignore */ }
        throw warmErr;
      }
    })
  );
  const ready = attempts
    .filter(
      (a): a is PromiseFulfilledResult<{ delegate: Delegate; seg: ImageSegmenter; warmMs: number }> =>
        a.status === "fulfilled"
    )
    .map((a) => a.value)
    .sort((a, b) => a.warmMs - b.warmMs);
  if (ready.length > 0) {
    for (const loser of ready.slice(1)) {
      try { loser.seg.close(); } catch { /* ignore */ }
    }
    cachedDelegate = ready[0].delegate;
    console.info(
      `[bg-removal] delegate=${ready[0].delegate} warmSegment=${Math.round(ready[0].warmMs)}ms`
    );
    return ready[0].seg;
  }
  const lastErr = attempts.find((a) => a.status === "rejected") as
    | PromiseRejectedResult
    | undefined;
  console.error("[bg-removal] All delegates failed:", lastErr?.reason);
  throw new Error(
    "ব্যাকগ্রাউন্ড রিমুভ ইঞ্জিন চালু করা যায়নি। ইন্টারনেট সংযোগ দেখে পেজ রিলোড করে আবার চেষ্টা করুন, অথবা ‘কালার ফিল’ অপশন ব্যবহার করুন।"
  );
}

async function getSegmenter(): Promise<ImageSegmenter> {
  if (cachedSegmenter) return cachedSegmenter;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      const seg = await buildSegmenter();
      cachedSegmenter = seg;
      return seg;
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}

/** True once the segmenter is loaded and warmed up (clicks are instant). */
export function isBgRemoverReady(): boolean {
  return cachedSegmenter !== null;
}

/**
 * Silently warms up the free browser-side AI segmenter in the background
 * when a photo tool opens (or its card is hovered/focused).
 */
export function preloadFreeAiBgRemover(): void {
  if (cachedSegmenter || loadingPromise) return;
  void getSegmenter().catch(() => {
    // Silent background preload; errors surface honestly only on click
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
 * Fast, 100% Free Client-Side AI Background Removal using Google MediaPipe Selfie Segmenter.
 * Zero API key, zero server cost, zero credits.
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

  // Instant re-composite when adjusting edge softness on the same photo (<15 ms!)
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
    cachedSegmenter ? "ব্যাকগ্রাউন্ড সরানো হচ্ছে…" : "AI মডেল লোড হচ্ছে… (প্রথমবার একটু সময় লাগবে)"
  );

  // Load segmenter and image in parallel for maximum speed
  const [segmenter, img] = await Promise.all([getSegmenter(), loadImage(imageDataUrl)]);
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

  // Feed compact 256px canvas matching selfie_segmenter's native input resolution
  const dScale = Math.min(1, DETECT_MAX_SIDE / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * dScale));
  const dh = Math.max(1, Math.round(h * dScale));
  const detectCanvas = document.createElement("canvas");
  detectCanvas.width = dw;
  detectCanvas.height = dh;
  const detectCtx = detectCanvas.getContext("2d");
  if (!detectCtx) throw new Error("ডিটেকশন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  detectCtx.drawImage(srcCanvas, 0, 0, dw, dh);

  let maskW = 0;
  let maskH = 0;
  let probs: Float32Array;
  const runSegment = (seg: ImageSegmenter) => seg.segment(detectCanvas);
  try {
    let result;
    try {
      result = runSegment(segmenter);
    } catch (segErr) {
      // GPU delegate created and warmed up but failed on a real photo:
      // rebuild once on CPU and retry instead of failing the user.
      if (cachedDelegate !== "GPU") throw segErr;
      console.warn("[bg-removal] GPU segment failed, retrying on CPU:", segErr);
      try { segmenter.close(); } catch { /* ignore */ }
      cachedSegmenter = null;
      const cpuSeg = await buildSegmenter(true);
      cachedSegmenter = cpuSeg;
      result = runSegment(cpuSeg);
    }
    try {
      const masks = result.confidenceMasks;
      if (!masks || masks.length === 0) {
        throw new Error("AI মাস্ক তৈরি করতে পারেনি। অনুগ্রহ করে পরিষ্কার পোর্ট্রেট ছবি দিন।");
      }
      const personMask = masks.length >= 2 ? masks[1] : masks[0];
      maskW = personMask.width;
      maskH = personMask.height;
      const rawMask = personMask.getAsFloat32Array();
      const invert = shouldInvertMask(rawMask, maskW, maskH);
      // Copy into own Float32Array before closing the WASM result
      probs = new Float32Array(rawMask.length);
      for (let i = 0; i < rawMask.length; i += 1) {
        probs[i] = invert ? 1 - rawMask[i] : rawMask[i];
      }
    } finally {
      result.close();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    // Keep our own Bengali messages; translate raw WASM/engine errors honestly
    // and point at the working fallback instead of pretending it succeeded.
    if (/[\u0980-\u09FF]/.test(msg)) throw err;
    console.error("[bg-removal] segmentation failed:", err);
    throw new Error(
      "AI ব্যাকগ্রাউন্ড রিমুভ করা যায়নি। ইন্টারনেট সংযোগ দেখে পেজ রিলোড করে আবার চেষ্টা করুন, অথবা নিচের ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  }

  lastMaskCache = { key, maskW, maskH, probs, srcCanvas };

  return compositeCutout(srcCanvas, maskW, maskH, probs, edgeSoftness);
}
