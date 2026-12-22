import { loadImage } from "./canvasService";
import {
  alphaFromProbs,
  boxBlur,
  cleanupMaskProbs,
  clearColorPockets,
  closeAlpha,
  clearEnclosedPockets,
  decontaminateEdges,
  erodeAlpha,
  estimateBackgroundColor,
  foregroundBox,
  guidedFilterAlpha,
  mergeCropMask,
  removeAlphaIslands,
  smoothAlphaEdges,
  suppressFringeSpeckles,
  smoothstep
} from "./bgMaskRefine";
import BgRemovalWorker from "./bgRemovalWorker?worker";
import BgModnetWorker from "./bgModnetWorker?worker";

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
  return compositeAlpha(srcCanvas, maskW, maskH, alphaFromProbs(probs, edgeSoftness));
}

function compositeAlpha(
  srcCanvas: HTMLCanvasElement,
  maskW: number,
  maskH: number,
  maskAlpha: Float32Array
): string {
  const w = srcCanvas.width;
  const h = srcCanvas.height;

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const maskCtx = maskCanvas.getContext("2d");
  if (!maskCtx) throw new Error("মাস্ক ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  const maskImgData = maskCtx.createImageData(maskW, maskH);
  for (let i = 0; i < maskAlpha.length; i += 1) {
    const px = i * 4;
    maskImgData.data[px] = 255;
    maskImgData.data[px + 1] = 255;
    maskImgData.data[px + 2] = 255;
    maskImgData.data[px + 3] = Math.round(maskAlpha[i] * 255);
  }
  maskCtx.putImageData(maskImgData, 0, 0);

  // Guided-filter refinement at full output resolution (<=1024px):
  // alpha edges snap to the photo's own hair/shoulder edges instead
  // of the 256px mask grid. The old 640px cap re-blurred the fringe
  // ring when upscaled back to 1024 (live zoom check 2026-12-21).
  const refineScale = Math.min(1, 1024 / Math.max(w, h));
  const rw = Math.max(1, Math.round(w * refineScale));
  const rh = Math.max(1, Math.round(h * refineScale));
  const guideCanvas = document.createElement("canvas");
  guideCanvas.width = rw;
  guideCanvas.height = rh;
  const guideCtx = guideCanvas.getContext("2d", { willReadFrequently: true });
  if (!guideCtx) throw new Error("রিফাইন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  guideCtx.imageSmoothingEnabled = true;
  guideCtx.imageSmoothingQuality = "high";
  guideCtx.drawImage(srcCanvas, 0, 0, rw, rh);
  const guideData = guideCtx.getImageData(0, 0, rw, rh).data;
  const guideLum = new Float32Array(rw * rh);
  for (let i = 0; i < guideLum.length; i += 1) {
    const px = i * 4;
    guideLum[i] =
      (0.299 * guideData[px] + 0.587 * guideData[px + 1] + 0.114 * guideData[px + 2]) / 255;
  }
  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = rw;
  alphaCanvas.height = rh;
  const alphaCtx = alphaCanvas.getContext("2d", { willReadFrequently: true });
  if (!alphaCtx) throw new Error("আলফা ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  alphaCtx.imageSmoothingEnabled = true;
  alphaCtx.imageSmoothingQuality = "high";
  alphaCtx.drawImage(maskCanvas, 0, 0, rw, rh);
  const alphaData = alphaCtx.getImageData(0, 0, rw, rh).data;
  const alphaSmall = new Float32Array(rw * rh);
  for (let i = 0; i < alphaSmall.length; i += 1) {
    alphaSmall[i] = alphaData[i * 4 + 3] / 255;
  }
  const refined = guidedFilterAlpha(guideLum, alphaSmall, rw, rh, 3, 0.0015);
  const refinedData = alphaCtx.createImageData(rw, rh);
  for (let i = 0; i < refined.length; i += 1) {
    const px = i * 4;
    refinedData.data[px] = 255;
    refinedData.data[px + 1] = 255;
    refinedData.data[px + 2] = 255;
    refinedData.data[px + 3] = Math.round(refined[i] * 255);
  }
  alphaCtx.putImageData(refinedData, 0, 0);

  // Full-resolution alpha + foreground decontamination: unmix the
  // background colour out of semi-transparent edge pixels so no
  // reddish/green fringe from the shop background remains.
  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
  if (!outCtx) throw new Error("আউটপুট ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(srcCanvas, 0, 0, w, h);
  const srcData = outCtx.getImageData(0, 0, w, h);

  const fullAlphaCanvas = document.createElement("canvas");
  fullAlphaCanvas.width = w;
  fullAlphaCanvas.height = h;
  const fullAlphaCtx = fullAlphaCanvas.getContext("2d", { willReadFrequently: true });
  if (!fullAlphaCtx) throw new Error("আলফা ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  fullAlphaCtx.imageSmoothingEnabled = true;
  fullAlphaCtx.imageSmoothingQuality = "high";
  fullAlphaCtx.drawImage(alphaCanvas, 0, 0, w, h);
  const fullAlphaData = fullAlphaCtx.getImageData(0, 0, w, h).data;
  let alphaFull: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < alphaFull.length; i += 1) {
    alphaFull[i] = fullAlphaData[i * 4 + 3] / 255;
  }
  // Quality round 2: kill ear/shoulder remnant islands and enclosed
  // background pockets (arm/torso triangle), erode the matte ~1.3px
  // to shed the coloured halo ring, steepen the alpha curve, then a
  // light feather so the edge still looks natural.
  // Colour-aware pocket clearing runs here, on the FINAL alpha, so
  // it applies to every mask source (instant MediaPipe and MODNet
  // refined alike — compositeAlpha is the shared exit path). Round 2
  // live check: MODNet alpha inside arm/torso pockets is >0.65, so
  // the low-alpha pocket pass alone left teal/red triangles behind.
  alphaFull = removeAlphaIslands(
    clearColorPockets(srcData.data, clearEnclosedPockets(alphaFull, w, h), w, h),
    w,
    h
  );
  // Closing (radius 3) fills the sleeve/shoulder notches the real
  // MODNet mask bites in (live check 2026-12-22: radius 2 left
  // white notches) without growing the silhouette. Erosion eased
  // 1.8 -> 1.2 so it no longer re-opens those notches or eats the
  // sleeve edge; fringe halo is handled by speckle suppression +
  // decontamination. Edge-band smoothing anti-aliases the jagged
  // sleeve stair-steps.
  // Erode BEFORE closing: erosion after closing re-opened the
  // sleeve notches closing had just filled (live 2026-12-22).
  // Closing radius 4 fills wider sleeve bites; a second colour-
  // pocket pass then clears teal/red remnants closing may have
  // re-solidified at the lower arm/torso edge.
  alphaFull = erodeAlpha(alphaFull, w, h, 1.2);
  alphaFull = closeAlpha(alphaFull, w, h, 4);
  alphaFull = clearColorPockets(srcData.data, alphaFull, w, h);
  alphaFull = suppressFringeSpeckles(srcData.data, alphaFull, w, h);
  for (let i = 0; i < alphaFull.length; i += 1) {
    alphaFull[i] = smoothstep(0.32, 0.75, alphaFull[i]);
  }
  alphaFull = smoothAlphaEdges(alphaFull, w, h);
  const feathered = boxBlur(alphaFull, w, h, 1);
  for (let i = 0; i < alphaFull.length; i += 1) {
    alphaFull[i] = alphaFull[i] * 0.75 + feathered[i] * 0.25;
  }
  const bgColor = estimateBackgroundColor(srcData.data, alphaFull);
  const cleanRgba = decontaminateEdges(srcData.data, alphaFull, bgColor, 0.98, w, h);
  for (let i = 0; i < alphaFull.length; i += 1) {
    cleanRgba[i * 4 + 3] = Math.round(alphaFull[i] * 255);
  }
  srcData.data.set(cleanRgba);
  outCtx.putImageData(srcData, 0, 0);

  return outCanvas.toDataURL("image/png");
}


// --- MODNet quality refinement (progressive enhancement) ---
// Instant MediaPipe cutout is returned first; MODNet soft-alpha
// matte then swaps in via onRefined when ready. Any failure
// (offline, CDN, timeout, bad alpha) silently keeps the instant
// result — quality upgrade must never break or hang removal.
let modnetWorker: Worker | null = null;
let modnetReady = false;
let modnetNextId = 1;
const modnetPending = new Map<
  number,
  { resolve: (r: WorkerReply) => void; reject: (e: Error) => void; timer: number }
>();

function terminateModnet(reason: string): void {
  if (modnetWorker) {
    try { modnetWorker.terminate(); } catch { /* ignore */ }
    modnetWorker = null;
  }
  modnetReady = false;
  for (const [, entry] of modnetPending) {
    window.clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  modnetPending.clear();
}

function modnetRequest(
  message: Record<string, unknown>,
  transfer: Transferable[],
  deadlineMs: number
): Promise<WorkerReply> {
  if (!modnetWorker) {
    const w = new BgModnetWorker();
    w.onmessage = (ev: MessageEvent<WorkerReply>) => {
      const reply = ev.data;
      const entry = modnetPending.get(reply.id);
      if (!entry) return;
      modnetPending.delete(reply.id);
      window.clearTimeout(entry.timer);
      if (reply.type === "error") {
        entry.reject(new Error(reply.message || "MODNet refinement failed"));
        terminateModnet(reply.message || "MODNet refinement failed");
      } else {
        modnetReady = true;
        entry.resolve(reply);
      }
    };
    w.onerror = () => terminateModnet("MODNet worker error");
    modnetWorker = w;
  }
  const id = modnetNextId++;
  return new Promise<WorkerReply>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      console.error(`[bg-removal] MODNet deadline ${deadlineMs}ms exceeded; terminating worker`);
      terminateModnet("MODNet refinement timed out");
    }, deadlineMs);
    modnetPending.set(id, { resolve, reject, timer });
    try {
      modnetWorker!.postMessage({ ...message, id }, transfer);
    } catch (err) {
      modnetPending.delete(id);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function refineWithModnet(
  srcCanvas: HTMLCanvasElement,
  onProgress?: (label: string) => void
): Promise<string> {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  // MODNet operating point: shortest edge ~704 (raised from 512 in
  // quality round 2 for finer hair/ear matte), dims multiple of 32,
  // longest edge capped so timing stays bounded.
  const scale = Math.min(704 / Math.min(w, h), 1152 / Math.max(w, h));
  const round32 = (v: number) => Math.max(32, Math.round(v / 32) * 32);
  const rw = round32(w * scale);
  const rh = round32(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = rw;
  canvas.height = rh;
  const cctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!cctx) throw new Error("রিফাইন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = "high";
  cctx.drawImage(srcCanvas, 0, 0, rw, rh);
  const pixels = cctx.getImageData(0, 0, rw, rh);
  onProgress?.("আরও পরিষ্কার করা হচ্ছে… (উন্নত AI)");
  const reply = await modnetRequest(
    { type: "refine", width: rw, height: rh, buffer: pixels.data.buffer },
    [pixels.data.buffer],
    modnetReady ? 20000 : 60000
  );
  if (!reply.buffer || !reply.width || !reply.height) {
    throw new Error("MODNet alpha missing");
  }
  const alpha = new Float32Array(reply.buffer);
  // Sanity gate: MODNet is portrait-domain; reject implausible mattes
  // (empty/full coverage) and keep the MediaPipe result instead.
  let covered = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] > 0.5) covered += 1;
  }
  const coverage = covered / alpha.length;
  if (coverage < 0.03 || coverage > 0.95) {
    throw new Error(`MODNet alpha sanity failed (coverage ${coverage.toFixed(2)})`);
  }
  const cleaned = cleanupMaskProbs(alpha, reply.width, reply.height);
  return compositeAlpha(srcCanvas, reply.width, reply.height, cleaned);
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
    /** Called later with the MODNet-refined cutout when ready. */
    onRefined?: (dataUrl: string) => void;
  }
): Promise<string> {
  const onProgress = options?.onProgress;
  const rawSoftness = Number(options?.edgeSoftness);
  const edgeSoftness = Math.max(10, Math.min(90, Number.isFinite(rawSoftness) ? rawSoftness : 45));
  if (!imageDataUrl) throw new Error("কোনো ছবি নির্বাচন করা হয়নি। প্রথমে ছবি আপলোড করুন।");
  const key = makeImageKey(imageDataUrl);

  if (lastMaskCache && lastMaskCache.key === key) {
    onProgress?.("ব্যাকগ্রাউন্ড রিমুভ হচ্ছে...");
    if (options?.onRefined) {
      const cachedCanvas = lastMaskCache.srcCanvas;
      void refineWithModnet(cachedCanvas, onProgress)
        .then((refined) => options.onRefined?.(refined))
        .catch(() => { /* keep instant result */ });
    }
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

  const segmentCanvas = async (
    canvas: HTMLCanvasElement
  ): Promise<{ probs: Float32Array; width: number; height: number }> => {
    const cctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!cctx) throw new Error("ডিটেকশন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
    const pixels = cctx.getImageData(0, 0, canvas.width, canvas.height);
    const reply = await workerRequest(
      { type: "segment", width: canvas.width, height: canvas.height, buffer: pixels.data.buffer },
      [pixels.data.buffer],
      WARM_DEADLINE_MS
    );
    if (!reply.buffer || !reply.width || !reply.height) {
      throw new Error("AI মাস্ক তৈরি করতে পারেনি। অনুগ্রহ করে পরিষ্কার পোর্ট্রেট ছবি দিন।");
    }
    const rawMask = new Float32Array(reply.buffer);
    const invert = shouldInvertMask(rawMask, reply.width, reply.height);
    const out = new Float32Array(rawMask.length);
    for (let i = 0; i < rawMask.length; i += 1) {
      out[i] = invert ? 1 - rawMask[i] : rawMask[i];
    }
    return { probs: out, width: reply.width, height: reply.height };
  };

  const makeDetectCanvas = (
    sx: number,
    sy: number,
    sw: number,
    sh: number
  ): HTMLCanvasElement => {
    const dScale = Math.min(1, DETECT_MAX_SIDE / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * dScale));
    canvas.height = Math.max(1, Math.round(sh * dScale));
    const cctx = canvas.getContext("2d");
    if (!cctx) throw new Error("ডিটেকশন ক্যানভাস তৈরি ব্যর্থ হয়েছে।");
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = "high";
    cctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  let maskW = 0;
  let maskH = 0;
  let probs: Float32Array;
  try {
    const first = await segmentCanvas(makeDetectCanvas(0, 0, w, h));
    maskW = first.width;
    maskH = first.height;
    probs = cleanupMaskProbs(first.probs, maskW, maskH);

    // Second zoomed pass: re-run the 256px model on a tight crop
    // around the person, roughly doubling effective mask resolution
    // on hair/ears/shoulders, then merge at 512px. Best-effort: any
    // failure keeps the first-pass mask.
    const box = foregroundBox(probs, maskW, maskH);
    if (box) {
      const padX = (box.x1 - box.x0) * 0.12;
      const padY = (box.y1 - box.y0) * 0.12;
      const cropBox = {
        x0: Math.max(0, box.x0 - padX),
        y0: Math.max(0, box.y0 - padY),
        x1: Math.min(1, box.x1 + padX),
        y1: Math.min(1, box.y1 + padY)
      };
      const cropArea = (cropBox.x1 - cropBox.x0) * (cropBox.y1 - cropBox.y0);
      if (cropArea < 0.92) {
        try {
          onProgress?.("আরও পরিষ্কার করা হচ্ছে…");
          const crop = await segmentCanvas(
            makeDetectCanvas(
              cropBox.x0 * w,
              cropBox.y0 * h,
              (cropBox.x1 - cropBox.x0) * w,
              (cropBox.y1 - cropBox.y0) * h
            )
          );
          const outScale = Math.min(1, 512 / Math.max(w, h));
          const outW = Math.max(1, Math.round(w * outScale));
          const outH = Math.max(1, Math.round(h * outScale));
          probs = mergeCropMask(
            probs,
            maskW,
            maskH,
            cleanupMaskProbs(crop.probs, crop.width, crop.height),
            crop.width,
            crop.height,
            cropBox,
            outW,
            outH
          );
          maskW = outW;
          maskH = outH;
        } catch {
          // Keep first-pass mask; quality refinement is best-effort.
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/[\u0980-\u09FF]/.test(msg)) throw err;
    console.error("[bg-removal] segmentation failed:", err);
    throw new Error(
      "AI ব্যাকগ্রাউন্ড রিমুভ করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন, অথবা নিচের ‘কালার ফিল’ অপশন ব্যবহার করুন।"
    );
  }

  // Drop background-remnant blobs and fill holes before caching, so
  // every re-apply (edge softness slider) uses the cleaned mask.
  probs = cleanupMaskProbs(probs, maskW, maskH);
  lastMaskCache = { key, maskW, maskH, probs, srcCanvas };
  const instant = compositeCutout(srcCanvas, maskW, maskH, probs, edgeSoftness);
  if (options?.onRefined) {
    // Progressive quality: instant result now, MODNet matte swaps in
    // when ready (download is cached after first use).
    void refineWithModnet(srcCanvas, onProgress)
      .then((refined) => {
        onProgress?.("ব্যাকগ্রাউন্ড আরও পরিষ্কার করা হয়েছে!");
        options.onRefined?.(refined);
      })
      .catch((err) => {
        console.info("[bg-removal] MODNet refinement skipped:", err?.message || err);
      });
  }
  return instant;
}
