/**
 * BiRefNet-Lite background-removal worker (best-quality pass).
 *
 * MODNet (portrait matting) keeps the coloured pockets between the
 * arms and torso as foreground (live user feedback 2026-12-22:
 * teal/red patches under the arms). BiRefNet-Lite is a dichotomous
 * segmentation model that separates the whole person — hair, ears,
 * sleeves, shirt — from everything else, including those enclosed
 * pockets. Validated locally on the user's portrait: pockets fully
 * cleared, hair/ears/sleeves/shirt intact, foreground RGB untouched
 * (only alpha comes from the model).
 *
 * Model: ZhengPeng7/BiRefNet_lite (MIT) 512x512 ONNX fp16 export
 * (vikasghodke/bg-remover-512, MIT, ~94 MB), pinned revision,
 * cached in Cache Storage after first download. RMBG-1.4 was
 * rejected: BRIA's licence is non-commercial only, and this is a
 * commercial shop app.
 *
 * Runs in a worker via onnxruntime-web (WebGPU when available,
 * WASM otherwise). The main thread enforces a hard deadline and
 * keeps the MODNet/MediaPipe result on any failure — this pass is
 * progressive enhancement and must never break or hang removal.
 */

const ORT_CDN = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const MODEL_URL =
  "https://huggingface.co/vikasghodke/bg-remover-512/resolve/1aca1ff7e79f6210f09e9d142d60f59e5050e66d/onnx/model_fp16.onnx";
const MODEL_CACHE_NAME = "sera-business-hub-birefnet-v1";
export const BIREFNET_INPUT_SIZE = 512;

interface RefineMessage {
  id: number;
  type: "refine";
  width: number;
  height: number;
  buffer: ArrayBuffer;
}

const ctx = self as unknown as {
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<RefineMessage>) => void) | null;
  navigator: { gpu?: { requestAdapter?: () => Promise<unknown> }; hardwareConcurrency?: number };
  crossOriginIsolated?: boolean;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
let sessionPromise: Promise<{ ort: any; session: any; provider: string }> | null = null;
let activeRequestId = 0;

function postProgress(percent: number | null, stage: string): void {
  ctx.postMessage({ id: activeRequestId, type: "progress", percent, stage });
}

async function fetchModelBytes(): Promise<Uint8Array> {
  // HF redirects to a signed, expiring CDN URL with no-store, so the
  // ~94 MB model would re-download every session. Cache the bytes in
  // Cache Storage keyed by the pinned revision URL.
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const hit = await cache.match(MODEL_URL);
    if (hit) {
      const buf = await hit.arrayBuffer();
      if (buf.byteLength > 50_000_000) return new Uint8Array(buf);
    }
  } catch {
    // Cache is best-effort (quota/private mode); fall through.
  }
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length")) || 0;
  let buf: ArrayBuffer;
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastPercent = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (total > 0) {
          const percent = Math.floor((received / total) * 100);
          if (percent !== lastPercent) {
            lastPercent = percent;
            postProgress(percent, "download");
          }
        }
      }
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buf = merged.buffer;
  } else {
    buf = await res.arrayBuffer();
  }
  if (buf.byteLength < 50_000_000) throw new Error("মডেল ফাইল অসম্পূর্ণ।");
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    await cache.put(
      MODEL_URL,
      new Response(buf.slice(0), {
        headers: { "content-type": "application/octet-stream" }
      })
    );
  } catch {
    // Cache is best-effort (quota/private mode).
  }
  return new Uint8Array(buf);
}

function getSession(): Promise<{ ort: any; session: any; provider: string }> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import(/* @vite-ignore */ `${ORT_CDN}ort.all.min.mjs`);
      ort.env.wasm.wasmPaths = ORT_CDN;
      // Multi-thread WASM needs cross-origin isolation (COOP/COEP);
      // use it only when the page already provides it, so embeds
      // (AI Studio iframe, Firebase) never break for this pass.
      const cores = ctx.navigator?.hardwareConcurrency || 1;
      ort.env.wasm.numThreads = ctx.crossOriginIsolated ? Math.min(4, Math.max(1, cores)) : 1;
      const modelBytes = await fetchModelBytes();
      postProgress(null, "engine");
      // WebGPU is much faster for this model; WASM is the fallback.
      // Any failure here rejects and the main thread keeps the
      // MODNet result — removal itself never breaks.
      const providers: string[] = [];
      // navigator.gpu existing is not enough: many Chrome installs
      // expose it but return no adapter, and fp16 on WASM CPU then
      // crawls (>300s live). Verify a real adapter first.
      let hasAdapter = false;
      try {
        hasAdapter = Boolean(await ctx.navigator?.gpu?.requestAdapter?.());
      } catch { hasAdapter = false; }
      if (hasAdapter) providers.push("webgpu");
      providers.push("wasm");
      postProgress(null, hasAdapter ? "gpu" : "wasm");
      let lastError: unknown = null;
      for (const provider of providers) {
        try {
          const session = await ort.InferenceSession.create(modelBytes, {
            executionProviders: [provider],
            graphOptimizationLevel: "all"
          });
          return { ort, session, provider };
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError instanceof Error ? lastError : new Error("BiRefNet session failed");
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

function resample(
  src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh));
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw));
      const si = (sy * sw + sx) * 4, di = (y * dw + x) * 4;
      out[di] = src[si]; out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
    }
  }
  return out;
}

ctx.onmessage = (ev: MessageEvent<RefineMessage>) => {
  const msg = ev.data;
  activeRequestId = msg.id;
  void (async () => {
    try {
      const { ort, session, provider } = await getSession();
      postProgress(null, "infer");
      const srcW = msg.width, srcH = msg.height;
      const srcPx = new Uint8ClampedArray(msg.buffer);
      // WASM fp16 at 512px exceeded 300s live; 384px cuts compute
      // ~44%. WebGPU keeps full 512. If the export is fixed-shape,
      // the shape error triggers one retry at 512.
      const target = provider === "wasm" ? 384 : srcW;
      const runAt = async (size: number) => {
        const px = size === srcW ? srcPx : resample(srcPx, srcW, srcH, size, size);
        const n = size * size;
        const data = new Float32Array(3 * n);
        for (let i = 0; i < n; i += 1) {
          data[i] = (px[i * 4] / 255 - MEAN[0]) / STD[0];
          data[n + i] = (px[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
          data[2 * n + i] = (px[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
        }
        const tensor = new ort.Tensor("float32", data, [1, 3, size, size]);
        const started = Date.now();
        const ticker = setInterval(() => {
          postProgress(Math.floor((Date.now() - started) / 1000), "infer-seconds");
        }, 5000);
        try {
          const results = await session.run({ input_image: tensor });
          return { logits: results.output_image.data as Float32Array, size };
        } finally {
          clearInterval(ticker);
        }
      };
      let outcome: { logits: Float32Array; size: number };
      try {
        outcome = await runAt(target);
      } catch (err) {
        if (target === srcW || !/shape|dimension|size|expected/i.test(String((err as Error)?.message || err))) throw err;
        outcome = await runAt(srcW);
      }
      const alpha = new Float32Array(outcome.logits.length);
      for (let i = 0; i < outcome.logits.length; i += 1) {
        alpha[i] = 1 / (1 + Math.exp(-outcome.logits[i]));
      }
      ctx.postMessage(
        { id: msg.id, type: "alpha", width: outcome.size, height: outcome.size, buffer: alpha.buffer },
        [alpha.buffer]
      );
    } catch (err) {
      ctx.postMessage({
        id: msg.id,
        type: "error",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  })();
};
