// Client-side OCR with Tesseract.js (ben+eng), fully in the browser.
//
// Live 2026-12-22: every server/proxy OCR path timed out (chunk
// upload, drive job, even direct OCR.space hung 90s). Tesseract runs
// in a Web Worker on the user's device — no applet proxy, no upload,
// traineddata cached in IndexedDB after first download. OCR.space
// remains an optional short-deadline fallback in the OCR module.

export interface TesseractResult {
  text: string;
  confidence: number;
}

interface TesseractWorker {
  recognize: (image: string) => Promise<{ data: { text?: string; confidence?: number } }>;
  setParameters?: (params: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<unknown>;
}

interface TesseractGlobal {
  createWorker: (
    langs: string,
    oem?: number,
    options?: Record<string, unknown>
  ) => Promise<TesseractWorker>;
}

const CDN = "https://cdn.jsdelivr.net/npm";
const SCRIPT_URL = `${CDN}/tesseract.js@5.1.1/dist/tesseract.min.js`;
export const TESSERACT_DEADLINE_MS = 150_000;

export function tesseractLangs(language: string): string {
  return language === "eng" ? "eng" : "ben+eng";
}

export function tesseractStageLabel(status: string, progress: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, progress || 0)) * 100);
  if (/loading tesseract core|initializing tesseract/i.test(status)) return `OCR ইঞ্জিন চালু হচ্ছে... (${pct}%)`;
  if (/loading language traineddata/i.test(status)) return `বাংলা ভাষার ডেটা নামানো হচ্ছে... (${pct}%) প্রথমবার একটু সময় লাগবে`;
  if (/initializing api/i.test(status)) return `OCR প্রস্তুত হচ্ছে... (${pct}%)`;
  if (/recognizing text/i.test(status)) return `লেখা পড়া হচ্ছে... (${pct}%)`;
  return `লেখা পড়া হচ্ছে... (${pct}%)`;
}

/** Accept browser OCR when it found real text; otherwise fall back. */
export function tesseractAcceptable(result: TesseractResult | null): boolean {
  if (!result) return false;
  const text = result.text.trim();
  return text.length >= 8 && result.confidence >= 35;
}

let scriptPromise: Promise<TesseractGlobal> | null = null;

function loadTesseract(): Promise<TesseractGlobal> {
  const win = window as unknown as { Tesseract?: TesseractGlobal; __SBH_TESSERACT__?: TesseractGlobal };
  if (win.__SBH_TESSERACT__) return Promise.resolve(win.__SBH_TESSERACT__);
  if (win.Tesseract) return Promise.resolve(win.Tesseract);
  if (!scriptPromise) {
    scriptPromise = new Promise<TesseractGlobal>((resolve, reject) => {
      const script = document.createElement("script");
      const timer = window.setTimeout(() => reject(new Error("TESSERACT_LOAD_TIMEOUT")), 30_000);
      script.src = SCRIPT_URL;
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timer);
        const t = (window as unknown as { Tesseract?: TesseractGlobal }).Tesseract;
        if (t) resolve(t);
        else reject(new Error("TESSERACT_LOAD_FAILED"));
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        scriptPromise = null;
        reject(new Error("TESSERACT_LOAD_FAILED"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

/** Upscale small images + grayscale/contrast so Tesseract reads better. */
async function preprocess(dataUrl: string): Promise<string> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("IMAGE_LOAD_FAILED"));
      i.src = dataUrl;
    });
    const targetWidth = Math.min(3000, Math.max(img.naturalWidth, 1800));
    const scale = targetWidth / Math.max(1, img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.filter = "grayscale(1) contrast(1.15)";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return dataUrl;
  }
}

export async function runTesseractOcr(
  dataUrl: string,
  opts: { language: string; isTable?: boolean; preprocessed?: boolean },
  onProgress?: (label: string) => void,
  deadlineMs: number = TESSERACT_DEADLINE_MS
): Promise<TesseractResult> {
  const Tesseract = await loadTesseract();
  onProgress?.("OCR ইঞ্জিন চালু হচ্ছে...");
  let worker: TesseractWorker | null = null;
  const work = (async (): Promise<TesseractResult> => {
    worker = await Tesseract.createWorker(tesseractLangs(opts.language), 1, {
      workerPath: `${CDN}/tesseract.js@5.1.1/dist/worker.min.js`,
      corePath: `${CDN}/tesseract.js-core@5.1.0`,
      langPath: "https://tessdata.projectnaptha.com/4.0.0",
      cacheMethod: "write",
      logger: (m: { status?: string; progress?: number }) => {
        onProgress?.(tesseractStageLabel(String(m.status || ""), Number(m.progress || 0)));
      }
    });
    if (worker.setParameters) {
      await worker.setParameters({
        tessedit_pageseg_mode: opts.isTable ? "6" : "3",
        preserve_interword_spaces: "1"
      }).catch(() => undefined);
    }
    // "লেখা স্পষ্ট করুন" already enhanced/upscaled the image in the
    // OCR module; don't grayscale/contrast it a second time.
    const image = opts.preprocessed ? dataUrl : await preprocess(dataUrl);
    const { data } = await worker.recognize(image);
    return {
      text: String(data.text || "").trim(),
      confidence: Number(data.confidence || 0)
    };
  })();
  let timer = 0;
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("TESSERACT_TIMEOUT")), deadlineMs);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    window.clearTimeout(timer);
    if (worker) void (worker as TesseractWorker).terminate().catch(() => undefined);
  }
}
