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

/** Download an image URL/data-URL. "original" fetches and saves the
 * exact stored bytes; other formats convert at natural pixel size. */
export async function downloadImageAsFormat(
  url: string,
  filename: string,
  format: PhotoDownloadFormat,
  quality: number = HIGH_QUALITY
): Promise<void> {
  if (format === "original") {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error("ছবি ডাউনলোড করা যায়নি। আবার চেষ্টা করুন।");
    const blob = await res.blob();
    triggerBlobDownload(blob, filename || "photo.jpg");
    return;
  }
  const img = await loadImage(url);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("ছবি তৈরি করা যায়নি। আবার চেষ্টা করুন।");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  downloadCanvasAsFormat(canvas, filename, format, quality);
}
