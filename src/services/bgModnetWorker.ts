/**
 * MODNet portrait-matting worker (quality refinement pass).
 *
 * MediaPipe selfie_segmenter (256px) gives an instant cutout, but its
 * hair/ear edges are coarse and leave colour fringe (user feedback
 * 2026-12-21). MODNet (Apache-2.0, Xenova/modnet quantized ONNX,
 * 6.6 MB) produces a true soft alpha matte with flyaway hair detail.
 * It runs here in a worker via onnxruntime-web WASM (single-thread;
 * WebGPU deliberately avoided — measured hangs/wrong mattes), while
 * the main thread enforces a hard deadline and falls back to the
 * MediaPipe result on any failure. The instant result is never
 * blocked by this refinement.
 */

const ORT_CDN = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const MODEL_URL =
  "https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_quantized.onnx";
const MODEL_CACHE_NAME = "sera-business-hub-modnet-v1";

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
};

/* eslint-disable @typescript-eslint/no-explicit-any */
let sessionPromise: Promise<{ ort: any; session: any }> | null = null;

async function fetchModelBytes(): Promise<Uint8Array> {
  // HF redirects to a signed, expiring CDN URL with no-store, so the
  // 6.6 MB model would re-download every session. Cache the bytes in
  // Cache Storage keyed by the pinned revision URL.
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const hit = await cache.match(MODEL_URL);
    if (hit) {
      const buf = await hit.arrayBuffer();
      if (buf.byteLength > 1_000_000) return new Uint8Array(buf);
    }
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 1_000_000) throw new Error("মডেল ফাইল অসম্পূর্ণ।");
    try {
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
  } catch (err) {
    if (err instanceof Error && /HTTP|অসম্পূর্ণ/.test(err.message)) throw err;
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

function getSession(): Promise<{ ort: any; session: any }> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import(/* @vite-ignore */ `${ORT_CDN}ort.wasm.min.mjs`);
      ort.env.wasm.wasmPaths = ORT_CDN;
      ort.env.wasm.numThreads = 1;
      const modelBytes = await fetchModelBytes();
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all"
      });
      return { ort, session };
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

ctx.onmessage = (ev: MessageEvent<RefineMessage>) => {
  const msg = ev.data;
  void (async () => {
    try {
      const { ort, session } = await getSession();
      const { width, height } = msg;
      const px = new Uint8ClampedArray(msg.buffer);
      const n = width * height;
      const data = new Float32Array(3 * n);
      for (let i = 0; i < n; i += 1) {
        data[i] = px[i * 4] / 127.5 - 1;
        data[n + i] = px[i * 4 + 1] / 127.5 - 1;
        data[2 * n + i] = px[i * 4 + 2] / 127.5 - 1;
      }
      const tensor = new ort.Tensor("float32", data, [1, 3, height, width]);
      const results = await session.run({ input: tensor });
      const output = results.output;
      const alpha = new Float32Array(output.data.length);
      alpha.set(output.data as Float32Array);
      ctx.postMessage(
        { id: msg.id, type: "alpha", width, height, buffer: alpha.buffer },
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
