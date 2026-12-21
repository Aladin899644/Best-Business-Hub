import type { JointPhotoState, PhotoEditSettings } from "@/types";

export const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp"
]);

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB

export function validateImageFile(file: File): { ok: true } | { ok: false; error: string } {
  if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return { ok: false, error: "শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করুন।" };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "ছবির সাইজ ১২ এমবির কম হতে হবে।" };
  }
  return { ok: true };
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const check = validateImageFile(file);
    if (!check.ok) {
      reject(new Error(check.error));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("ছবি পড়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।"));
    };
    reader.onerror = () => reject(new Error("ছবি লোড করতে সমস্যা হয়েছে।"));
    reader.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("ছবিটি রেন্ডার করা যায়নি। অন্য একটি ছবি চেষ্টা করুন।"));
    img.src = src;
  });
}

export function mmToPx(mm: number, dpi = 300): number {
  return Math.max(10, Math.round((mm / 25.4) * dpi));
}

export function getPresetDimensionsMm(settings: PhotoEditSettings): { widthMm: number; heightMm: number } {
  switch (settings.preset) {
    case "passport-bd":
      return { widthMm: 35, heightMm: 45 };
    case "passport":
      return { widthMm: 38, heightMm: 48 };
    case "visa":
      return { widthMm: 50, heightMm: 50 };
    case "job":
      return { widthMm: 38, heightMm: 48 };
    case "student":
      return { widthMm: 30, heightMm: 35 };
    case "stamp":
      return { widthMm: 20, heightMm: 25 };
    case "stamp-small":
      return { widthMm: 18, heightMm: 22 };
    case "stamp-30":
      return { widthMm: 30, heightMm: 30 };
    case "stamp-50":
      return { widthMm: 50, heightMm: 50 };
    case "custom":
    default:
      return {
        widthMm: Math.max(10, Math.min(297, Number(settings.customWidthMm) || 35)),
        heightMm: Math.max(10, Math.min(420, Number(settings.customHeightMm) || 45))
      };
  }
}

export function getSheetDimensionsMm(sheet: PhotoEditSettings["printSheet"]): { widthMm: number; heightMm: number } {
  switch (sheet) {
    case "4x6":
      return { widthMm: 152.4, heightMm: 101.6 }; // 4R landscape
    case "5x7":
      return { widthMm: 177.8, heightMm: 127 }; // 5x7 landscape
    case "a5":
      return { widthMm: 148, heightMm: 210 };
    case "a3":
      return { widthMm: 297, heightMm: 420 };
    case "a4":
    default:
      return { widthMm: 210, heightMm: 297 };
  }
}

export function computeSheetCapacity(settings: PhotoEditSettings): { cols: number; rows: number; maxFit: number } {
  if (settings.printSheet === "single") return { cols: 1, rows: 1, maxFit: 1 };
  const s = getSheetDimensionsMm(settings.printSheet);
  const p = getPresetDimensionsMm(settings);
  const gap = Math.max(0, Math.min(20, settings.gapMm ?? 3));
  const pad = Math.max(0, Math.min(30, settings.marginMm ?? 6));
  const cols = Math.max(1, Math.floor((s.widthMm - pad * 2 + gap) / (p.widthMm + gap)));
  const rows = Math.max(1, Math.floor((s.heightMm - pad * 2 + gap) / (p.heightMm + gap)));
  return { cols, rows, maxFit: cols * rows };
}

export function drawImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  ctx.drawImage(img, dx, dy, dw, dh);
}

export function cropImage(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  outW: number,
  outH: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("ক্যানভাস তৈরি করা যায়নি।");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  return c;
}

export function rotateImage(canvasOrImg: HTMLCanvasElement | HTMLImageElement, degrees: number): HTMLCanvasElement {
  const rad = (degrees * Math.PI) / 180;
  const w = canvasOrImg.width;
  const h = canvasOrImg.height;
  const sin = Math.abs(Math.sin(rad));
  const cos = Math.abs(Math.cos(rad));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * cos + h * sin));
  c.height = Math.max(1, Math.round(w * sin + h * cos));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("ক্যানভাস রোটেশন ব্যর্থ হয়েছে।");
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(canvasOrImg, -w / 2, -h / 2);
  return c;
}

export function flipImage(canvasOrImg: HTMLCanvasElement | HTMLImageElement, horizontal: boolean): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = canvasOrImg.width;
  c.height = canvasOrImg.height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("ছবি উল্টানো যায়নি।");
  if (horizontal) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  } else {
    ctx.translate(0, c.height);
    ctx.scale(1, -1);
  }
  ctx.drawImage(canvasOrImg, 0, 0);
  return c;
}

export function adjustBrightness(canvas: HTMLCanvasElement, brightnessPct: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = canvas.width;
  c.height = canvas.height;
  const ctx = c.getContext("2d");
  if (!ctx) return canvas;
  ctx.filter = `brightness(${Math.max(20, Math.min(200, brightnessPct))}%)`;
  ctx.drawImage(canvas, 0, 0);
  ctx.filter = "none";
  return c;
}

export function adjustContrast(canvas: HTMLCanvasElement, contrastPct: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = canvas.width;
  c.height = canvas.height;
  const ctx = c.getContext("2d");
  if (!ctx) return canvas;
  ctx.filter = `contrast(${Math.max(20, Math.min(200, contrastPct))}%)`;
  ctx.drawImage(canvas, 0, 0);
  ctx.filter = "none";
  return c;
}

/**
 * Simple local edge-seeded background color fill (clearly labeled "সিমুলেটেড ব্যাকগ্রাউন্ড পরিবর্তন" —
 * NOT claimed as true AI segmentation).
 */
export function applySimulatedBgFill(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  targetHex: string,
  tolerance = 36
): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const d = imageData.data;

  // Sample average edge pixels from top-left and top-right corners
  const samples = [
    0,
    (width - 1) * 4,
    (Math.floor(height * 0.05) * width + 2) * 4,
    (Math.floor(height * 0.05) * width + (width - 3)) * 4
  ];
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let count = 0;
  for (const idx of samples) {
    if (idx >= 0 && idx + 2 < d.length) {
      sr += d[idx];
      sg += d[idx + 1];
      sb += d[idx + 2];
      count += 1;
    }
  }
  if (!count) return;
  sr /= count;
  sg /= count;
  sb /= count;

  const tr = parseInt(targetHex.slice(1, 3), 16) || 255;
  const tg = parseInt(targetHex.slice(3, 5), 16) || 255;
  const tb = parseInt(targetHex.slice(5, 7), 16) || 255;
  const threshold = tolerance * 2.2;

  for (let i = 0; i < d.length; i += 4) {
    const dr = d[i] - sr;
    const dg = d[i + 1] - sg;
    const db = d[i + 2] - sb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist < threshold) {
      d[i] = tr;
      d[i + 1] = tg;
      d[i + 2] = tb;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(imageData, 0, 0);
}

export async function renderPassportCanvas(
  src: string,
  settings: PhotoEditSettings,
  overrideWidth?: number,
  overrideHeight?: number
): Promise<HTMLCanvasElement> {
  const img = await loadImage(src);
  const { widthMm, heightMm } = getPresetDimensionsMm(settings);
  const targetW = overrideWidth ?? mmToPx(widthMm, settings.dpi);
  const targetH = overrideHeight ?? mmToPx(heightMm, settings.dpi);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("ক্যানভাস রেন্ডারিং ব্যর্থ হয়েছে।");

  ctx.fillStyle = settings.bgColor || "#ffffff";
  ctx.fillRect(0, 0, targetW, targetH);

  ctx.save();
  const sat = settings.saturation ?? 100;
  const warmth = settings.warmth ?? 0;
  ctx.filter = `brightness(${settings.brightness}%) contrast(${settings.contrast}%) saturate(${sat}%)${warmth > 0 ? ` sepia(${Math.min(40, warmth)}%)` : ""}`;
  ctx.translate(targetW / 2 + (settings.offsetX / 100) * targetW, targetH / 2 + (settings.offsetY / 100) * targetH);
  const totalDeg = (settings.rotate || 0) + (settings.fineRotate || 0);
  ctx.rotate((totalDeg * Math.PI) / 180);
  if (settings.flipHorizontal) {
    ctx.scale(-1, 1);
  }

  const baseScale = settings.autoFit
    ? Math.max(targetW / img.width, targetH / img.height)
    : Math.min(targetW / img.width, targetH / img.height);
  const scale = baseScale * (settings.zoom / 100);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  ctx.filter = "none";

  if (settings.simulatedBgReplace) {
    applySimulatedBgFill(ctx, targetW, targetH, settings.bgColor || "#ffffff", settings.bgTolerance);
  }

  if (settings.border) {
    const strokeW = Math.max(2, Math.round(Math.min(targetW, targetH) * 0.012));
    ctx.strokeStyle = settings.borderColor || "#1e293b";
    ctx.lineWidth = strokeW;
    ctx.strokeRect(strokeW / 2, strokeW / 2, targetW - strokeW, targetH - strokeW);
  }

  return canvas;
}

export async function createPrintSheet(
  photoCanvas: HTMLCanvasElement,
  settings: PhotoEditSettings,
  extraPhotos?: HTMLCanvasElement[]
): Promise<HTMLCanvasElement> {
  if (settings.printSheet === "single" && (!extraPhotos || extraPhotos.length === 0)) {
    return photoCanvas;
  }

  const targetSheet = settings.printSheet === "single" ? "a4" : settings.printSheet;
  const dpi = Math.min(300, Math.max(150, settings.dpi || 300));
  const sheetMm = getSheetDimensionsMm(targetSheet);
  // Keep A3 canvas memory safe by capping preview/export render DPI at 200 if A3
  const renderDpi = targetSheet === "a3" ? Math.min(dpi, 200) : dpi;
  const sheetW = mmToPx(sheetMm.widthMm, renderDpi);
  const sheetH = mmToPx(sheetMm.heightMm, renderDpi);
  const { widthMm, heightMm } = getPresetDimensionsMm(settings);
  const cellW = mmToPx(widthMm, renderDpi);
  const cellH = mmToPx(heightMm, renderDpi);
  const gap = mmToPx(Math.max(0, Math.min(20, settings.gapMm ?? 3)), renderDpi);
  const pad = mmToPx(Math.max(0, Math.min(30, settings.marginMm ?? 6)), renderDpi);

  const sheet = document.createElement("canvas");
  sheet.width = sheetW;
  sheet.height = sheetH;
  const ctx = sheet.getContext("2d");
  if (!ctx) throw new Error("প্রিন্ট শিট তৈরি করা যায়নি।");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheetW, sheetH);

  const cols = Math.max(1, Math.floor((sheetW - pad * 2 + gap) / (cellW + gap)));
  const rows = Math.max(1, Math.floor((sheetH - pad * 2 + gap) / (cellH + gap)));
  const maxFit = cols * rows;
  const list = extraPhotos && extraPhotos.length > 0 ? extraPhotos : [photoCanvas];
  const targetCount = extraPhotos && extraPhotos.length > 0
    ? Math.min(maxFit, list.length)
    : Math.min(maxFit, Math.max(1, settings.copies || maxFit));

  const autoArrange = settings.autoArrange ?? true;
  const usedCols = Math.min(cols, targetCount);
  const usedRows = Math.ceil(targetCount / cols);
  const totalGridW = usedCols * cellW + Math.max(0, usedCols - 1) * gap;
  const totalGridH = usedRows * cellH + Math.max(0, usedRows - 1) * gap;
  const startX = autoArrange ? Math.max(pad, Math.round((sheetW - totalGridW) / 2)) : pad;
  const startY = autoArrange ? Math.max(pad, Math.round((sheetH - totalGridH) / 2)) : pad;
  const drawMarks = settings.cuttingMarks ?? true;
  const markLen = Math.max(6, Math.round(mmToPx(2.2, renderDpi)));

  let placed = 0;
  for (let r = 0; r < rows && placed < targetCount; r += 1) {
    for (let c = 0; c < cols && placed < targetCount; c += 1) {
      const x = startX + c * (cellW + gap);
      const y = startY + r * (cellH + gap);
      const srcCanvas = list[placed % list.length];
      ctx.drawImage(srcCanvas, x, y, cellW, cellH);

      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, cellW, cellH);

      if (drawMarks) {
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = Math.max(1, Math.round(renderDpi / 220));
        ctx.beginPath();
        // Top-left
        ctx.moveTo(x - markLen, y); ctx.lineTo(x - 2, y);
        ctx.moveTo(x, y - markLen); ctx.lineTo(x, y - 2);
        // Top-right
        ctx.moveTo(x + cellW + 2, y); ctx.lineTo(x + cellW + markLen, y);
        ctx.moveTo(x + cellW, y - markLen); ctx.lineTo(x + cellW, y - 2);
        // Bottom-left
        ctx.moveTo(x - markLen, y + cellH); ctx.lineTo(x - 2, y + cellH);
        ctx.moveTo(x, y + cellH + 2); ctx.lineTo(x, y + cellH + markLen);
        // Bottom-right
        ctx.moveTo(x + cellW + 2, y + cellH); ctx.lineTo(x + cellW + markLen, y + cellH);
        ctx.moveTo(x + cellW, y + cellH + 2); ctx.lineTo(x + cellW, y + cellH + markLen);
        ctx.stroke();
      }
      placed += 1;
    }
  }

  return sheet;
}

export async function exportSheetAsPDF(
  canvas: HTMLCanvasElement,
  sheetFormat: PhotoEditSettings["printSheet"],
  filename: string
): Promise<void> {
  const { PDFDocument } = await import("pdf-lib");
  const mmToPt = (mm: number) => (mm / 25.4) * 72;
  const dims = sheetFormat === "single" ? { widthMm: 210, heightMm: 297 } : getSheetDimensionsMm(sheetFormat);
  const pdfDoc = await PDFDocument.create();
  const flat = document.createElement("canvas");
  flat.width = canvas.width;
  flat.height = canvas.height;
  const fctx = flat.getContext("2d");
  if (fctx) {
    fctx.fillStyle = "#ffffff";
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(canvas, 0, 0);
  }
  const jpgUrl = flat.toDataURL("image/jpeg", 0.95);
  const b64 = jpgUrl.split(",")[1] || "";
  const jpgBytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const embedded = await pdfDoc.embedJpg(jpgBytes);

  const pageW = mmToPt(dims.widthMm);
  const pageH = mmToPt(dims.heightMm);
  const page = pdfDoc.addPage([pageW, pageH]);
  page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });

  const out = await pdfDoc.save();
  triggerBlobDownload(
    new Blob([out as unknown as BlobPart], { type: "application/pdf" }),
    filename.endsWith(".pdf") ? filename : `${filename}.pdf`
  );
}

export async function composeJointPhoto(state: JointPhotoState): Promise<HTMLCanvasElement> {
  const outW = Math.max(400, state.aspectWidth || 1200);
  const outH = Math.max(400, state.aspectHeight || 900);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("যৌথ ছবির ক্যানভাস তৈরি করা যায়নি।");

  if (!state.transparentBg) {
    ctx.fillStyle = state.bgColor || "#e0f2fe";
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }

  const slotW = (outW - state.spacing) / 2;
  const drawPerson = async (person: JointPhotoState["person1"], centerX: number) => {
    if (!person.dataUrl) return;
    const img = await loadImage(person.dataUrl);
    const fitScale = Math.min((slotW * 0.96) / img.width, (outH * 0.92) / img.height);
    const scale = fitScale * (person.scale / 100) * (state.zoom / 100);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    ctx.save();
    ctx.filter = `brightness(${person.brightness}%)`;
    ctx.translate(
      centerX + (person.offsetX / 100) * (outW * 0.4),
      outH / 2 + (person.offsetY / 100) * (outH * 0.4)
    );
    if (person.flipH) ctx.scale(-1, 1);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    ctx.filter = "none";
  };

  await drawPerson(state.person1, slotW / 2);
  await drawPerson(state.person2, outW - slotW / 2);
  return canvas;
}

export function exportPNG(canvas: HTMLCanvasElement, filename: string): void {
  const dataUrl = canvas.toDataURL("image/png");
  triggerDownload(dataUrl, filename.endsWith(".png") ? filename : `${filename}.png`);
}

export function exportJPEG(canvas: HTMLCanvasElement, filename: string, quality = 0.92): void {
  // Flatten transparency to white for JPEG
  const flat = document.createElement("canvas");
  flat.width = canvas.width;
  flat.height = canvas.height;
  const ctx = flat.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
  }
  const dataUrl = flat.toDataURL("image/jpeg", Math.max(0.1, Math.min(1, quality)));
  triggerDownload(dataUrl, filename.endsWith(".jpg") ? filename : `${filename}.jpg`);
}

export function exportWebP(canvas: HTMLCanvasElement, filename: string, quality = 0.9): void {
  const dataUrl = canvas.toDataURL("image/webp", Math.max(0.1, Math.min(1, quality)));
  triggerDownload(dataUrl, filename.endsWith(".webp") ? filename : `${filename}.webp`);
}

export function triggerDownload(url: string, filename: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
