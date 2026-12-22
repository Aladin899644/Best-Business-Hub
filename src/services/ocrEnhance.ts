// "লেখা স্পষ্ট করুন" — image enhancement before OCR (user request
// 2026-12-22: "text clear mane aro lekha sposhto korar option deu").
//
// Pure pixel math (enhancePixels / otsuThreshold) is unit-tested in
// tests/tools-new.test.mjs; enhanceImageDataUrl is the thin canvas
// wrapper the OCR module uses for the before/after preview and for
// the image actually fed to Tesseract / OCR.space. Everything runs
// in the browser — the photo never leaves the device for this step.

export type OcrEnhanceMode = "color" | "grayscale" | "binarize";

export interface OcrEnhanceOptions {
  /** Auto histogram stretch + sensible defaults. */
  auto: boolean;
  /** 0..100 unsharp-mask strength. */
  sharpen: number;
  /** -50..100 contrast adjustment. */
  contrast: number;
  /** -50..50 brightness adjustment. */
  brightness: number;
  /** Upscale 2x (capped) so small Bengali glyphs read better. */
  upscale2x: boolean;
  mode: OcrEnhanceMode;
}

export const DEFAULT_OCR_ENHANCE: OcrEnhanceOptions = {
  auto: true,
  sharpen: 60,
  contrast: 25,
  brightness: 0,
  upscale2x: true,
  mode: "grayscale"
};

/**
 * "ডকুমেন্ট ব্যাকগ্রাউন্ড রিমুভ / লেখা স্পষ্ট" preset (user
 * 2026-12-22): coloured/shadowed page background -> pure white,
 * text -> solid black (Otsu binarize), sharpened and upscaled.
 * For certificates, forms and notices; result downloads as
 * JPG/PNG/PDF from the OCR module and also feeds OCR.
 */
export const DOCUMENT_ENHANCE_OPTIONS: OcrEnhanceOptions = {
  auto: true,
  sharpen: 70,
  contrast: 30,
  brightness: 5,
  upscale2x: true,
  mode: "binarize"
};

export function isEnhanceNeutral(opts: OcrEnhanceOptions): boolean {
  return (
    !opts.auto &&
    opts.sharpen <= 0 &&
    opts.contrast === 0 &&
    opts.brightness === 0 &&
    !opts.upscale2x &&
    opts.mode === "color"
  );
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Otsu threshold (0..255) for a grayscale histogram. */
export function otsuThreshold(gray: Uint8Array | number[]): number {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < gray.length; i += 1) hist[gray[i]] += 1;
  const total = gray.length;
  if (total === 0) return 128;
  let sum = 0;
  for (let t = 0; t < 256; t += 1) sum += t * hist[t];
  let sumB = 0;
  let weightB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t += 1) {
    weightB += hist[t];
    if (weightB === 0) continue;
    const weightF = total - weightB;
    if (weightF === 0) break;
    sumB += t * hist[t];
    const meanB = sumB / weightB;
    const meanF = (sum - sumB) / weightF;
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Enhance RGBA pixels in place-copy: auto level stretch (1st–99th
 * percentile), brightness/contrast, grayscale or Otsu binarize,
 * then unsharp-mask sharpening. Returns a new buffer.
 */
export function enhancePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: OcrEnhanceOptions
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const n = width * height;
  if (n === 0 || rgba.length < n * 4) return out;

  // Auto levels from luminance percentiles.
  let lo = 0;
  let hi = 255;
  if (opts.auto) {
    const hist = new Array<number>(256).fill(0);
    for (let i = 0; i < n; i += 1) {
      const px = i * 4;
      hist[Math.round(luminance(rgba[px], rgba[px + 1], rgba[px + 2]))] += 1;
    }
    const lowTarget = n * 0.01;
    const highTarget = n * 0.99;
    let acc = 0;
    for (let t = 0; t < 256; t += 1) {
      acc += hist[t];
      if (acc >= lowTarget) { lo = t; break; }
    }
    acc = 0;
    for (let t = 0; t < 256; t += 1) {
      acc += hist[t];
      if (acc >= highTarget) { hi = t; break; }
    }
    if (hi - lo < 32) { lo = 0; hi = 255; }
  }
  const levelScale = 255 / Math.max(1, hi - lo);
  const contrastFactor = (259 * (opts.contrast * 2.55 + 255)) / (255 * (259 - opts.contrast * 2.55));
  const bright = opts.brightness * 2.55;

  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const px = i * 4;
    for (let c = 0; c < 3; c += 1) {
      let v = (rgba[px + c] - lo) * levelScale;
      v = contrastFactor * (v - 128) + 128 + bright;
      out[px + c] = clamp255(v);
    }
    gray[i] = Math.round(luminance(out[px], out[px + 1], out[px + 2]));
    if (opts.mode === "grayscale") {
      out[px] = gray[i];
      out[px + 1] = gray[i];
      out[px + 2] = gray[i];
    }
  }
  if (opts.mode === "binarize") {
    // Adaptive (local-mean) threshold, not global Otsu: a shadowed
    // half of a certificate is darker than the lit half, so a
    // global split turns the whole shadow black (local check
    // 2026-12-22: 30% black). Local mean keeps page white under
    // shadow/colour gradients and only real text goes black.
    const win = Math.max(15, Math.round(Math.min(width, height) / 12) | 1);
    const half = (win - 1) / 2;
    const integral = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y += 1) {
      let rowSum = 0;
      for (let x = 0; x < width; x += 1) {
        rowSum += gray[y * width + x];
        integral[(y + 1) * (width + 1) + x + 1] =
          integral[y * (width + 1) + x + 1] + rowSum;
      }
    }
    const rectSum = (x0: number, y0: number, x1: number, y1: number) =>
      integral[y1 * (width + 1) + x1] - integral[y0 * (width + 1) + x1] -
      integral[y1 * (width + 1) + x0] + integral[y0 * (width + 1) + x0];
    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - half);
      const y1 = Math.min(height, y + half + 1);
      for (let x = 0; x < width; x += 1) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(width, x + half + 1);
        const mean = rectSum(x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
        const i = y * width + x;
        const v = gray[i] < mean - 14 ? 0 : 255;
        const px = i * 4;
        out[px] = v;
        out[px + 1] = v;
        out[px + 2] = v;
        gray[i] = v;
      }
    }
  }

  // Unsharp mask: out += k * (out - boxBlur3x3(out)) per channel.
  const k = Math.max(0, Math.min(100, opts.sharpen)) / 100 * 1.6;
  if (k > 0 && width > 2 && height > 2) {
    const src = new Uint8ClampedArray(out);
    for (let y = 0; y < height; y += 1) {
      const yUp = Math.max(0, y - 1) * width;
      const yMid = y * width;
      const yDown = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x += 1) {
        const xL = Math.max(0, x - 1);
        const xR = Math.min(width - 1, x + 1);
        const idx = [yUp + xL, yUp + x, yUp + xR, yMid + xL, yMid + xR, yDown + xL, yDown + x, yDown + xR];
        const px = (yMid + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          let blur = src[px + c];
          for (const j of idx) blur += src[j * 4 + c];
          blur /= 9;
          out[px + c] = clamp255(src[px + c] + k * (src[px + c] - blur));
        }
      }
    }
    if (opts.mode === "binarize") {
      // Sharpening greys the edges; re-threshold to keep pure B/W.
      for (let i = 0; i < n; i += 1) {
        const px = i * 4;
        const v = luminance(out[px], out[px + 1], out[px + 2]) > 128 ? 255 : 0;
        out[px] = v;
        out[px + 1] = v;
        out[px + 2] = v;
      }
    }
  }
  return out;
}

/** Canvas wrapper: optional 2x upscale + enhancePixels -> PNG URL. */
export async function enhanceImageDataUrl(
  dataUrl: string,
  opts: OcrEnhanceOptions
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("ছবি পড়া যায়নি।"));
    i.src = dataUrl;
  });
  const maxEdge = 3600;
  let scale = 1;
  if (opts.upscale2x) {
    scale = Math.min(2, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    // Small screenshots benefit most: aim for at least ~1800px wide.
    if (img.naturalWidth * scale < 1800) {
      scale = Math.min(3, 1800 / Math.max(1, img.naturalWidth), maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const enhanced = enhancePixels(imageData.data, canvas.width, canvas.height, opts);
  imageData.data.set(enhanced);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}
