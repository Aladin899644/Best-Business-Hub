// High-quality photo download in any format (PNG / JPG / WebP /
// original). Downloads NEVER shrink the image: canvas exports use the
// canvas's full pixel size, conversions draw at natural size, and
// "original" saves the stored bytes exactly as received (no re-encode).
import { loadImage, triggerBlobDownload, triggerDownload } from "@/services/canvasService";

export type PhotoDownloadFormat = "original" | "png" | "jpeg" | "webp";

export const PHOTO_FORMAT_OPTIONS: { id: PhotoDownloadFormat; label: string }[] = [
  { id: "original", label: "আসল ফরম্যাট (Original)" },
  { id: "png", label: "PNG (সর্বোচ্চ মান)" },
  { id: "jpeg", label: "JPG (হাই কোয়ালিটি)" },
  { id: "webp", label: "WebP (হাই কোয়ালিটি)" }
];

export const PHOTO_QUALITY_OPTIONS: { value: number; label: string }[] = [
  { value: 0.98, label: "সর্বোচ্চ (98%)" },
  { value: 0.92, label: "হাই (92%)" },
  { value: 0.85, label: "স্ট্যান্ডার্ড (85%)" }
];

export const HIGH_QUALITY = 0.98;

function baseName(filename: string): string {
  return (filename || "photo").replace(/\.[^.]+$/, "") || "photo";
}

function extFor(format: Exclude<PhotoDownloadFormat, "original">): string {
  return format === "jpeg" ? "jpg" : format;
}

/** Export a canvas at full size. PNG is lossless; JPG/WebP use the
 * chosen quality (default highest). JPG flattens transparency to white. */
export function downloadCanvasAsFormat(
  canvas: HTMLCanvasElement,
  filename: string,
  format: Exclude<PhotoDownloadFormat, "original">,
  quality: number = HIGH_QUALITY
): void {
  const q = Math.min(1, Math.max(0.1, quality || HIGH_QUALITY));
  let target = canvas;
  if (format === "jpeg") {
    const flat = document.createElement("canvas");
    flat.width = canvas.width;
    flat.height = canvas.height;
    const ctx = flat.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(canvas, 0, 0);
    }
    target = flat;
  }
  const mime = format === "png" ? "image/png" : format === "webp" ? "image/webp" : "image/jpeg";
  const dataUrl = format === "png" ? target.toDataURL(mime) : target.toDataURL(mime, q);
  triggerDownload(dataUrl, `${baseName(filename)}.${extFor(format)}`);
}

export interface PhotoDownloadResult {
  /** "exact" = stored bytes saved as-is; "fallback" = re-encoded at
   * natural size/high quality because the exact-byte fetch failed. */
  mode: "exact" | "converted" | "fallback";
}

/** Download an image URL/data-URL. "original" fetches and saves the
 * exact stored bytes; other formats convert at natural pixel size.
 * Original-download fix (myqr-copyfix-20261224): plain fetch through
 * the AI Studio applet proxy can hang forever (live >2.5 min, button
 * stuck disabled), while <img> loading works. So the exact-byte fetch
 * gets a hard 8s deadline (headers + body), and on timeout/failure we
 * fall back to img-load + canvas export in the original format at
 * natural size, highest quality — never an endless spinner. */
export async function downloadImageAsFormat(
  url: string,
  filename: string,
  format: PhotoDownloadFormat,
  quality: number = HIGH_QUALITY
): Promise<PhotoDownloadResult> {
  if (format === "original") {
    if (url.startsWith("data:")) {
      triggerDownload(url, filename || "photo.jpg");
      return { mode: "exact" };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => { try { controller.abort(); } catch { /* noop */ } }, 8000);
      try {
        const blob = await Promise.race([
          (async () => {
            const res = await fetch(url, { credentials: "same-origin", signal: controller.signal });
            if (!res.ok) throw new Error(`http-${res.status}`);
            return res.blob();
          })(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("original-download-timeout")), 9000))
        ]);
        triggerBlobDownload(blob, filename || "photo.jpg");
        return { mode: "exact" };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fallback: img transport (proven live) + natural-size export
      // in the original format. Exact Bengali error only if this too
      // fails.
      try {
        const img = await loadImage(url);
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no-ctx");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const ext = (filename || "").toLowerCase().split(".").pop() || "";
        const fallbackFormat: Exclude<PhotoDownloadFormat, "original"> =
          ext === "png" ? "png" : ext === "webp" ? "webp" : "jpeg";
        downloadCanvasAsFormat(canvas, filename, fallbackFormat, Math.max(quality, HIGH_QUALITY));
        return { mode: "fallback" };
      } catch {
        throw new Error("আসল ফরম্যাটে ডাউনলোড করা যায়নি (সংযোগ সমস্যা)। PNG বা JPG ফরম্যাট বেছে আবার চেষ্টা করুন।");
      }
    }
  }
  const img = await loadImage(url);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("ছবি তৈরি করা যায়নি। আবার চেষ্টা করুন।");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  downloadCanvasAsFormat(canvas, filename, format, quality);
  return { mode: "converted" };
}
