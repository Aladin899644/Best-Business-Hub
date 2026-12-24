import type { JointPhotoState, PhotoEditSettings } from "@/types";

export const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp"
]);

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB

/** Finite-number guard: settings restored from storage may contain NaN/garbage. */
export function finiteOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return Math.max(min, Math.min(max, finiteOr(value, fallback)));
}

/** Returns a valid #rrggbb color, or the fallback (invalid fillStyle is silently ignored by canvas). */
export function normalizeHexColor(value: unknown, fallback = "#ffffff"): string {
  if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim())) return value.trim();
  if (typeof value === "string" && /^#[0-9a-fA-F]{3}$/.test(value.trim())) {
    const h = value.trim();
    return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  }
  return fallback;
}

export function validateImageFile(file: File): { ok: true } | { ok: false; error: string } {
  // Some Android file pickers report an empty MIME type; fall back to the extension.
  const byExtension = /\.(jpe?g|png|webp)$/i.test(file.name || "");
  if (!ALLOWED_IMAGE_TYPES.has((file.type || "").toLowerCase()) && !byExtension) {
    return { ok: false, error: "শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করুন।" };
  }
  if (!file.size) {
    return { ok: false, error: "ছবির ফাইলটি খালি। অন্য একটি ছবি বেছে নিন।" };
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
    reader.onabort = () => reject(new Error("ছবি লোড বাতিল হয়েছে। আবার চেষ্টা করুন।"));
    reader.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error("কোনো ছবি নির্বাচন করা হয়নি। প্রথমে ছবি আপলোড করুন।"));
      return;
    }
    const img = new Image();
    // crossOrigin keeps the canvas untainted for data:/blob:/CORS images so
    // PNG/JPG export (toDataURL) cannot fail with a SecurityError later.
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(
      () => reject(new Error("ছবি লোড হতে সময় বেশি লেগেছে। আবার চেষ্টা করুন।")),
      20000
    );
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("ছবিটি রেন্ডার করা যায়নি। অন্য একটি ছবি চেষ্টা করুন।"));
    };
    img.src = src;
  });
}

export function mmToPx(mm: number, dpi = 300): number {
  // No artificial 10px floor: gapMm=0 must stay 0px, and 0.5mm must not grow.
  const safeMm = Math.max(0, finiteOr(mm, 0));
  const safeDpi = clampNumber(dpi, 72, 600, 300);
  return Math.round((safeMm / 25.4) * safeDpi);
}

/**
 * Photo size presets (mm). "passport" is the 40x50mm (4x5cm) size most BD
 * shops/forms ask for; "passport-bd" is the 35x45mm e-passport/ICAO size.
 */
export const PHOTO_PRESET_DIMS_MM: Record<string, { widthMm: number; heightMm: number }> = {
  "passport-bd": { widthMm: 35, heightMm: 45 },
  passport: { widthMm: 40, heightMm: 50 },
  visa: { widthMm: 50, heightMm: 50 },
  job: { widthMm: 38, heightMm: 48 },
  student: { widthMm: 30, heightMm: 35 },
  stamp: { widthMm: 20, heightMm: 25 },
  "stamp-small": { widthMm: 18, heightMm: 22 },
  "stamp-30": { widthMm: 30, heightMm: 30 },
  "stamp-50": { widthMm: 50, heightMm: 50 }
};

/**
 * Print sheets (mm), portrait: passport/stamp photos are portrait, so a
 * landscape 4x6 fits only one row (3 copies). Portrait 4R fits 6x 35x45mm
 * or 4x 40x50mm copies, which is the shop standard.
 */
export const PRINT_SHEET_DIMS_MM: Record<string, { widthMm: number; heightMm: number }> = {
  "4x6": { widthMm: 101.6, heightMm: 152.4 },
  "5x7": { widthMm: 127, heightMm: 177.8 },
  a5: { widthMm: 148, heightMm: 210 },
  a4: { widthMm: 210, heightMm: 297 },
  a3: { widthMm: 297, heightMm: 420 }
};

export function getPresetDimensionsMm(settings: PhotoEditSettings): { widthMm: number; heightMm: number } {
  const preset = PHOTO_PRESET_DIMS_MM[settings.preset];
  if (preset) return { ...preset };
  return {
    widthMm: clampNumber(settings.customWidthMm, 10, 297, 35),
    heightMm: clampNumber(settings.customHeightMm, 10, 420, 45)
  };
}

export function getSheetDimensionsMm(sheet: PhotoEditSettings["printSheet"]): { widthMm: number; heightMm: number } {
  return { ...(PRINT_SHEET_DIMS_MM[sheet] ?? PRINT_SHEET_DIMS_MM.a4) };
}

export interface SheetLayout {
  cols: number;
  rows: number;
  /** 0 when the photo is larger than the usable sheet area (does not fit). */
  maxFit: number;
  gapMm: number;
  marginMm: number;
  photoMm: { widthMm: number; heightMm: number };
  sheetMm: { widthMm: number; heightMm: number };
}

export function computeSheetLayout(settings: PhotoEditSettings): SheetLayout {
  const photoMm = getPresetDimensionsMm(settings);
  const sheetMm = getSheetDimensionsMm(settings.printSheet);
  const gapMm = clampNumber(settings.gapMm, 0, 20, 3);
  const marginMm = clampNumber(settings.marginMm, 0, 30, 6);
  if (settings.printSheet === "single") {
    return { cols: 1, rows: 1, maxFit: 1, gapMm, marginMm, photoMm, sheetMm };
  }
  const cols = Math.max(0, Math.floor((sheetMm.widthMm - marginMm * 2 + gapMm) / (photoMm.widthMm + gapMm)));
  const rows = Math.max(0, Math.floor((sheetMm.heightMm - marginMm * 2 + gapMm) / (photoMm.heightMm + gapMm)));
  return { cols, rows, maxFit: cols * rows, gapMm, marginMm, photoMm, sheetMm };
}

export function computeSheetCapacity(settings: PhotoEditSettings): { cols: number; rows: number; maxFit: number } {
  const { cols, rows, maxFit } = computeSheetLayout(settings);
  return { cols, rows, maxFit };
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

  // Note: a truthiness fallback here would turn a 00 channel (e.g. pure
  // black #000000) into white; parse each channel properly instead.
  const hex = normalizeHexColor(targetHex, "#ffffff");
  const tr = parseInt(hex.slice(1, 3), 16);
  const tg = parseInt(hex.slice(3, 5), 16);
  const tb = parseInt(hex.slice(5, 7), 16);
  const threshold = clampNumber(tolerance, 0, 120, 36) * 2.2;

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

/**
 * Alpha bounding box (subject) from RGBA data; null if fully opaque/empty.
 * Robust to stray remnants (a chair corner / halo speck far from the
 * person): faint alpha is ignored and the outer 0.2% of opaque-pixel
 * mass on each axis is trimmed, so one leftover patch cannot inflate
 * the box and shrink the person in the passport frame (live defect
 * 2026-12-23). Trim is tiny, so hair/face are never cut by it.
 */
export function subjectBoxFromRgba(data: Uint8ClampedArray, width: number, height: number) {
  const colCount = new Float64Array(width);
  const rowCount = new Float64Array(height);
  let transparent = 0;
  let opaque = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = data[(y * width + x) * 4 + 3];
      if (a < 200) transparent += 1;
      if (a > 120) {
        colCount[x] += 1;
        rowCount[y] += 1;
        opaque += 1;
      }
    }
  }
  if (!opaque || transparent < width * height * 0.02) return null;
  const trim = opaque * 0.002;
  const edge = (counts: Float64Array, fromStart: boolean) => {
    let acc = 0;
    if (fromStart) {
      for (let i = 0; i < counts.length; i += 1) {
        acc += counts[i];
        if (acc > trim) return i;
      }
      return counts.length - 1;
    }
    for (let i = counts.length - 1; i >= 0; i -= 1) {
      acc += counts[i];
      if (acc > trim) return i;
    }
    return 0;
  };
  return {
    minX: edge(colCount, true),
    maxX: edge(colCount, false),
    minY: edge(rowCount, true),
    maxY: edge(rowCount, false)
  };
}

/**
 * Head estimate from a cutout's alpha (live defect 2026-12-23, head
 * f5055b0): framing by the whole-subject box centred the TORSO, not
 * the head — leftover patches / a wide torso shifted the head left of
 * the face oval (oval cut the hair on one side, hung past the ear on
 * the other) and the head stayed too small. Estimate the head from
 * the top band of the subject: its alpha centroid is the head centre,
 * and for a bust (shoulders much wider than the head band) crown-to-
 * chin is ~52% of the subject height. Head-only cutouts (no wide
 * shoulders) use nearly the whole box.
 */
export function headBoxFromRgba(
  data: Uint8ClampedArray, width: number, height: number,
  box: { minX: number; minY: number; maxX: number; maxY: number }
) {
  const bh = Math.max(1, box.maxY - box.minY + 1);
  const bandEnd = Math.min(box.maxY, box.minY + Math.round(bh * 0.35));
  let sumX = 0, count = 0;
  const spans: number[] = [];
  let lowerMaxSpan = 0;
  for (let y = box.minY; y <= box.maxY; y += 1) {
    let minX = Infinity, maxX = -Infinity;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 120) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y <= bandEnd) { sumX += x; count += 1; }
      }
    }
    if (maxX >= minX) {
      const span = maxX - minX + 1;
      if (y <= bandEnd) spans.push(span);
      if (y > box.minY + bh * 0.5 && span > lowerMaxSpan) lowerMaxSpan = span;
    }
  }
  if (!count || !spans.length) return null;
  spans.sort((a, b) => a - b);
  const headSpan = spans[Math.floor(spans.length * 0.75)] || spans[spans.length - 1];
  const isBust = lowerMaxSpan > headSpan * 1.5;
  const headH = isBust ? bh * 0.52 : bh * 0.92;
  const headW = Math.max(headH * 0.65, Math.min(headH * 1.05, headSpan));
  return {
    centerX: sumX / count,
    crownY: box.minY,
    headW,
    headH
  };
}

/**
 * Head estimate from an OPAQUE original photo (live fail head
 * 7f00d71: portrait uploaded without background removal — no alpha,
 * so subject/head boxes were null, AutoFit fell back to plain cover,
 * zoom stayed 100, head was 45-47% with crown at 15%, and the oval
 * sat up-left cutting cheek/mouth). Find the face as the largest
 * plausible skin-tone cluster (YCbCr skin range) in the upper part
 * of the photo, rejecting wide/short clusters (wooden ceiling,
 * shelves) and low clusters (arms). Chin is where the cluster's row
 * width tapers below 45% of its widest face row (neck); crown sits
 * ~0.58 face-heights above the forehead skin line (hair), so
 * crown-to-chin ≈ 1.58x the forehead-to-chin skin height (slight
 * over-estimate keeps hair off the frame edge). Validated on the
 * user's shop portrait: forehead 35%, chin 73%, crown 11%,
 * head width from ear-to-ear span x1.18 (hair). Returns null when
 * no plausible face — caller keeps the cover fallback.
 */
export function faceHeadBoxFromRgba(data: Uint8ClampedArray, width: number, height: number) {
  const isSkin = (i: number) => {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r < 60 || !(r > g && g > b) || r - g < 12 || r - b < 25) return false;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
  };
  const mask = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p += 1) {
    if (isSkin(p * 4)) mask[p] = 1;
  }
  const seen = new Uint8Array(width * height);
  let best: number[] | null = null;
  let bestScore = 0;
  for (let start = 0; start < width * height; start += 1) {
    if (!mask[start] || seen[start]) continue;
    const pts: number[] = [];
    const stack = [start];
    seen[start] = 1;
    let minX = width, maxX = 0, minY = height, maxY = 0;
    while (stack.length) {
      const p = stack.pop() as number;
      pts.push(p);
      const x = p % width, y = (p / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < width - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - width] && !seen[p - width]) { seen[p - width] = 1; stack.push(p - width); }
      if (y < height - 1 && mask[p + width] && !seen[p + width]) { seen[p + width] = 1; stack.push(p + width); }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    // Plausible face+neck: starts in upper 65%, taller than wide-ish
    // (rejects ceiling/shelf bands), not a sliver, enough skin mass.
    if (minY > height * 0.65 || bh < bw * 0.8 || bw < width * 0.06 || bw > width * 0.75) continue;
    if (pts.length < width * height * 0.008) continue;
    const score = pts.length * (1 - (minY / height) * 0.4);
    if (score > bestScore) { bestScore = score; best = pts; }
  }
  if (!best) return null;
  const rowCount = new Float64Array(height);
  const rowMinX = new Float64Array(height).fill(Infinity);
  const rowMaxX = new Float64Array(height).fill(-Infinity);
  const rowSumX = new Float64Array(height);
  let topY = height;
  for (const p of best) {
    const x = p % width, y = (p / width) | 0;
    rowCount[y] += 1;
    rowSumX[y] += x;
    if (x < rowMinX[y]) rowMinX[y] = x;
    if (x > rowMaxX[y]) rowMaxX[y] = x;
    if (y < topY) topY = y;
  }
  // Forehead line: first row with real width (skip stray skin specks).
  let maxCount = 0;
  for (let y = topY; y < height; y += 1) if (rowCount[y] > maxCount) maxCount = rowCount[y];
  if (!maxCount) return null;
  let foreheadY = topY;
  while (foreheadY < height && rowCount[foreheadY] < maxCount * 0.15) foreheadY += 1;
  // Chin: below the widest rows, width tapers into the neck.
  let chinY = -1, taperRun = 0;
  for (let y = foreheadY; y < height; y += 1) {
    if (rowCount[y] >= maxCount * 0.85) { taperRun = 0; continue; }
    if (rowCount[y] < maxCount * 0.45) {
      taperRun += 1;
      if (taperRun >= 3) { chinY = y - 2; break; }
    } else taperRun = 0;
  }
  if (chinY <= foreheadY) return null;
  const faceH = chinY - foreheadY;
  if (faceH < height * 0.06) return null;
  let sumX = 0, count = 0, span = 0;
  for (let y = foreheadY; y <= chinY; y += 1) {
    sumX += rowSumX[y];
    count += rowCount[y];
    if (rowMaxX[y] >= rowMinX[y]) span = Math.max(span, rowMaxX[y] - rowMinX[y] + 1);
  }
  if (!count || !span) return null;
  return {
    centerX: sumX / count,
    crownY: Math.max(0, foreheadY - faceH * 0.58),
    headW: span * 1.18,
    headH: faceH * 1.58
  };
}

/**
 * Auto Fit = passport framing aligned to the HEAD (crown-to-chin),
 * not whole-subject contain and not torso-centred (live defects
 * 2026-12-23: letterboxed small head; oval cutting hair/mouth/chin).
 * Head height fills 62% of the frame (35x45mm passport), crown at 5%
 * headroom so chin lands at 67%, head centred horizontally; head
 * width capped at 74% of frame width. Shoulders/torso fill the rest
 * and crop at the frame edges, as in studio passport photos; head,
 * face and hair are never cropped. Zoom (head-size slider) multiplies
 * on top. Returns draw rect in target px for the full image.
 */
export function autoFitDrawRect(
  imgW: number, imgH: number, targetW: number, targetH: number,
  box: { minX: number; minY: number; maxX: number; maxY: number } | null,
  zoom = 100,
  head: { centerX: number; crownY: number; headW: number; headH: number } | null = null,
  fillFrame = false
) {
  const z = clampNumber(zoom, 10, 400, 100) / 100;
  // Head framing first: works for cutouts (alpha head) AND opaque
  // originals (skin-face head estimate) — no bg removal needed.
  if (head && head.headH > 0 && head.headW > 0) {
    let scale = Math.min((targetH * 0.62) / head.headH, (targetW * 0.74) / head.headW) * z;
    let x = targetW / 2 - head.centerX * scale;
    let y = targetH * 0.05 - head.crownY * scale;
    if (fillFrame && z >= 1) {
      // Opaque original (live defect head de3641e): landscape photo
      // framed by head height left a ~5% white strip at the bottom
      // (rect bottom 509/531), head read 57-60% and chin sat above
      // the oval bottom. Scale up just enough to fill the frame
      // bottom (capped +12% so framing stays passport-like; the
      // bigger scale also brings the real head to ~62% and chin
      // down to the oval bottom), then shift any remaining gap
      // away so no white strip survives on any side.
      const belowCrown = Math.max(1, imgH - head.crownY);
      const bottomFillScale = (targetH * 0.95) / belowCrown;
      if (bottomFillScale > scale) {
        scale = Math.min(bottomFillScale, scale * 1.12);
        x = targetW / 2 - head.centerX * scale;
        y = targetH * 0.05 - head.crownY * scale;
      }
      if (y + imgH * scale < targetH) y = targetH - imgH * scale;
      if (x > 0) x = 0;
      if (x + imgW * scale < targetW) x = targetW - imgW * scale;
    }
    return { x, y, w: imgW * scale, h: imgH * scale };
  }
  if (!box) {
    // Opaque photo, no face found: cover the frame, centred.
    const scale = Math.max(targetW / imgW, targetH / imgH) * z;
    return { x: (targetW - imgW * scale) / 2, y: (targetH - imgH * scale) / 2, w: imgW * scale, h: imgH * scale };
  }
  const bw = Math.max(1, box.maxX - box.minX + 1);
  const bh = Math.max(1, box.maxY - box.minY + 1);
  const containScale = Math.min((targetW * 0.96) / bw, (targetH * 0.96) / bh);
  const passportScale = Math.max(targetW / bw, (targetH * 1.35) / bh);
  const scale = Math.min(passportScale, containScale * 1.65) * z;
  const cx = (box.minX + box.maxX) / 2;
  const x = targetW / 2 - cx * scale;
  const y = targetH * 0.05 - box.minY * scale;
  return { x, y, w: imgW * scale, h: imgH * scale };
}

export async function renderPassportCanvas(
  src: string,
  settings: PhotoEditSettings,
  overrideWidth?: number,
  overrideHeight?: number
): Promise<HTMLCanvasElement> {
  const img = await loadImage(src);
  const { widthMm, heightMm } = getPresetDimensionsMm(settings);
  const targetW = Math.max(10, Math.round(finiteOr(overrideWidth, mmToPx(widthMm, settings.dpi))));
  const targetH = Math.max(10, Math.round(finiteOr(overrideHeight, mmToPx(heightMm, settings.dpi))));
  const bgColor = normalizeHexColor(settings.bgColor, "#ffffff");

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("ক্যানভাস রেন্ডারিং ব্যর্থ হয়েছে।");

  // Transparent preset: leave canvas alpha empty (checkerboard in UI).
  if (settings.bgColor !== "transparent") {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, targetW, targetH);
  }

  ctx.save();
  const sat = clampNumber(settings.saturation, 0, 300, 100);
  const warmth = clampNumber(settings.warmth, 0, 40, 0);
  const brightness = clampNumber(settings.brightness, 20, 250, 100);
  const contrast = clampNumber(settings.contrast, 20, 250, 100);
  ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${sat}%)${warmth > 0 ? ` sepia(${warmth}%)` : ""}`;
  ctx.translate(
    targetW / 2 + (clampNumber(settings.offsetX, -100, 100, 0) / 100) * targetW,
    targetH / 2 + (clampNumber(settings.offsetY, -100, 100, 0) / 100) * targetH
  );
  const totalDeg = finiteOr(settings.rotate, 0) + finiteOr(settings.fineRotate, 0);
  ctx.rotate((totalDeg * Math.PI) / 180);
  if (settings.flipHorizontal) {
    ctx.scale(-1, 1);
  }

  if (settings.autoFit) {
    // Subject-aware framing for cutouts; plain cover for opaque photos.
    let box = null;
    let head = null;
    let opaqueOriginal = false;
    try {
      const sw = Math.min(220, img.width);
      const sh = Math.max(1, Math.round((img.height / img.width) * sw));
      const scan = document.createElement("canvas");
      scan.width = sw; scan.height = sh;
      const sctx = scan.getContext("2d", { willReadFrequently: true });
      if (sctx) {
        sctx.drawImage(img, 0, 0, sw, sh);
        const rgba = sctx.getImageData(0, 0, sw, sh).data;
        const raw = subjectBoxFromRgba(rgba, sw, sh);
        const fx = img.width / sw, fy = img.height / sh;
        if (raw) {
          box = { minX: raw.minX * fx, minY: raw.minY * fy, maxX: raw.maxX * fx, maxY: raw.maxY * fy };
          const rawHead = headBoxFromRgba(rgba, sw, sh, raw);
          if (rawHead) {
            head = {
              centerX: rawHead.centerX * fx,
              crownY: rawHead.crownY * fy,
              headW: rawHead.headW * fx,
              headH: rawHead.headH * fy
            };
          }
        } else {
          // Opaque original (no bg removal yet): estimate the head
          // from the skin-tone face cluster so Auto Fit / Face
          // Center frame the passport head immediately on upload.
          const faceHead = faceHeadBoxFromRgba(rgba, sw, sh);
          if (faceHead) {
            opaqueOriginal = true;
            head = {
              centerX: faceHead.centerX * fx,
              crownY: faceHead.crownY * fy,
              headW: faceHead.headW * fx,
              headH: faceHead.headH * fy
            };
          }
        }
      }
    } catch { box = null; head = null; }
    const rect = autoFitDrawRect(img.width, img.height, targetW, targetH, box, settings.zoom, head, opaqueOriginal);
    // Undo the centre translate: draw in absolute target coords,
    // keeping user offsets.
    ctx.translate(-targetW / 2, -targetH / 2);
    ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
  } else {
    const scale = Math.min(targetW / img.width, targetH / img.height) * (clampNumber(settings.zoom, 10, 400, 100) / 100);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  }
  ctx.restore();
  ctx.filter = "none";

  if (settings.simulatedBgReplace) {
    if (settings.bgColor !== "transparent") applySimulatedBgFill(ctx, targetW, targetH, bgColor, settings.bgTolerance);
  }

  if (settings.border) {
    const strokeW = Math.max(2, Math.round(Math.min(targetW, targetH) * 0.012));
    ctx.strokeStyle = normalizeHexColor(settings.borderColor, "#1e293b");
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
  const effective: PhotoEditSettings = { ...settings, printSheet: targetSheet };
  // Single source of truth for layout (mm), shared with the UI capacity label.
  const layout = computeSheetLayout(effective);
  if (layout.maxFit < 1) {
    throw new Error(
      "ছবির সাইজ এই প্রিন্ট শিটে ধরছে না। ছবির সাইজ ছোট করুন, মার্জিন কমান অথবা বড় শিট বেছে নিন।"
    );
  }
  const dpi = clampNumber(settings.dpi, 150, 300, 300);
  const sheetMm = layout.sheetMm;
  // Keep A3 canvas memory safe by capping preview/export render DPI at 200 if A3.
  // Note: the PDF page size is set in mm, so physical print size stays exact.
  const renderDpi = targetSheet === "a3" ? Math.min(dpi, 200) : dpi;
  const sheetW = mmToPx(sheetMm.widthMm, renderDpi);
  const sheetH = mmToPx(sheetMm.heightMm, renderDpi);
  const cellW = mmToPx(layout.photoMm.widthMm, renderDpi);
  const cellH = mmToPx(layout.photoMm.heightMm, renderDpi);
  const gap = mmToPx(layout.gapMm, renderDpi);
  const pad = mmToPx(layout.marginMm, renderDpi);

  const sheet = document.createElement("canvas");
  sheet.width = sheetW;
  sheet.height = sheetH;
  const ctx = sheet.getContext("2d");
  if (!ctx) throw new Error("প্রিন্ট শিট তৈরি করা যায়নি।");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheetW, sheetH);

  const { cols, rows, maxFit } = layout;
  const list = extraPhotos && extraPhotos.length > 0 ? extraPhotos : [photoCanvas];
  const wanted = extraPhotos && extraPhotos.length > 0
    ? list.length
    : Math.max(1, Math.floor(finiteOr(settings.copies, maxFit)));
  const targetCount = Math.min(maxFit, wanted);

  const autoArrange = settings.autoArrange ?? true;
  const usedCols = Math.min(cols, targetCount);
  const usedRows = Math.ceil(targetCount / cols);
  const totalGridW = usedCols * cellW + Math.max(0, usedCols - 1) * gap;
  const totalGridH = usedRows * cellH + Math.max(0, usedRows - 1) * gap;
  // Clamp inside the sheet so px rounding can never push the last column/row off-page.
  const startX = Math.max(0, Math.min(sheetW - totalGridW, autoArrange ? Math.round((sheetW - totalGridW) / 2) : pad));
  const startY = Math.max(0, Math.min(sheetH - totalGridH, autoArrange ? Math.round((sheetH - totalGridH) / 2) : pad));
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

async function addCanvasPageToPdf(
  pdfDoc: Awaited<ReturnType<typeof import("pdf-lib").PDFDocument.create>>,
  canvas: HTMLCanvasElement,
  dims: { widthMm: number; heightMm: number }
): Promise<void> {
  const mmToPt = (mm: number) => (mm / 25.4) * 72;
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
}

export async function exportSheetAsPDF(
  canvas: HTMLCanvasElement,
  sheetFormat: PhotoEditSettings["printSheet"],
  filename: string,
  singlePhotoMm?: { widthMm: number; heightMm: number }
): Promise<void> {
  const { PDFDocument } = await import("pdf-lib");
  // A single photo must NOT be stretched over an A4 page: size the PDF page
  // to the photo itself (exact mm when the caller knows it, else 300-DPI px).
  const dims =
    sheetFormat === "single"
      ? singlePhotoMm ?? {
          widthMm: (canvas.width / 300) * 25.4,
          heightMm: (canvas.height / 300) * 25.4
        }
      : getSheetDimensionsMm(sheetFormat);
  const pdfDoc = await PDFDocument.create();
  await addCanvasPageToPdf(pdfDoc, canvas, dims);
  const out = await pdfDoc.save();
  triggerBlobDownload(
    new Blob([out as unknown as BlobPart], { type: "application/pdf" }),
    filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`
  );
}

/** Multi-page PDF: one print sheet per page (batch jobs bigger than one sheet). */
export async function exportSheetsAsPDF(
  canvases: HTMLCanvasElement[],
  sheetFormat: PhotoEditSettings["printSheet"],
  filename: string
): Promise<void> {
  if (!canvases.length) throw new Error("PDF তৈরির জন্য কোনো ছবি নেই। প্রথমে ছবি আপলোড করুন।");
  const { PDFDocument } = await import("pdf-lib");
  const dims = getSheetDimensionsMm(sheetFormat === "single" ? "a4" : sheetFormat);
  const pdfDoc = await PDFDocument.create();
  for (const canvas of canvases) {
    await addCanvasPageToPdf(pdfDoc, canvas, dims);
  }
  const out = await pdfDoc.save();
  triggerBlobDownload(
    new Blob([out as unknown as BlobPart], { type: "application/pdf" }),
    filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`
  );
}

/**
 * Print a canvas at an exact physical size via a hidden iframe, so the
 * browser does not shrink it to the on-screen preview size (max-h-72 etc.).
 * The image is centred on a page of pageMm; for a print sheet pass the sheet
 * size for both, for a single photo pass A4 page + the photo's mm size.
 */
export function printCanvasExactSize(
  canvas: HTMLCanvasElement,
  pageMm: { widthMm: number; heightMm: number },
  imageMm: { widthMm: number; heightMm: number }
): Promise<void> {
  return new Promise((resolve, reject) => {
    let dataUrl: string;
    try {
      dataUrl = canvas.toDataURL("image/png");
    } catch {
      reject(new Error("প্রিন্টের জন্য ছবি তৈরি করা যায়নি। PDF শিট ডাউনলোড করে প্রিন্ট করুন।"));
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const cleanup = () => window.setTimeout(() => iframe.remove(), 1000);
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      iframe.remove();
      reject(new Error("প্রিন্ট উইন্ডো খোলা যায়নি। PDF শিট ডাউনলোড করে প্রিন্ট করুন।"));
      return;
    }
    doc.open();
    doc.write(
      `<!doctype html><html><head><title>Print</title><style>` +
        `@page { size: ${pageMm.widthMm}mm ${pageMm.heightMm}mm; margin: 0; }` +
        `html,body { margin:0; padding:0; }` +
        `body { display:flex; align-items:center; justify-content:center; height:${pageMm.heightMm}mm; }` +
        `img { width:${imageMm.widthMm}mm; height:${imageMm.heightMm}mm; display:block; }` +
        `</style></head><body><img src="${dataUrl}" alt="" /></body></html>`
    );
    doc.close();
    const img = doc.querySelector("img");
    const doPrint = () => {
      try {
        win.focus();
        win.print();
        resolve();
      } catch {
        reject(new Error("প্রিন্ট করা যায়নি। PDF শিট ডাউনলোড করে প্রিন্ট করুন।"));
      } finally {
        cleanup();
      }
    };
    if (img && !img.complete) {
      img.onload = doPrint;
      img.onerror = () => {
        cleanup();
        reject(new Error("প্রিন্টের ছবি লোড হয়নি। PDF শিট ডাউনলোড করে প্রিন্ট করুন।"));
      };
    } else {
      window.setTimeout(doPrint, 60);
    }
  });
}

export async function composeJointPhoto(state: JointPhotoState): Promise<HTMLCanvasElement> {
  const outW = Math.round(clampNumber(state.aspectWidth, 400, 2400, 1200));
  const outH = Math.round(clampNumber(state.aspectHeight, 400, 2400, 900));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("যৌথ ছবির ক্যানভাস তৈরি করা যায়নি।");

  if (!state.transparentBg) {
    ctx.fillStyle = normalizeHexColor(state.bgColor, "#e0f2fe");
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }

  const spacing = clampNumber(state.spacing, 0, outW / 2, 16);
  const zoom = clampNumber(state.zoom, 20, 300, 100);
  const slotW = (outW - spacing) / 2;
  const drawPerson = async (person: JointPhotoState["person1"], centerX: number) => {
    if (!person.dataUrl) return;
    const img = await loadImage(person.dataUrl);
    const fitScale = Math.min((slotW * 0.96) / img.width, (outH * 0.92) / img.height);
    const scale = fitScale * (clampNumber(person.scale, 10, 400, 100) / 100) * (zoom / 100);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    ctx.save();
    ctx.filter = `brightness(${clampNumber(person.brightness, 20, 250, 100)}%)`;
    ctx.translate(
      centerX + (clampNumber(person.offsetX, -100, 100, 0) / 100) * (outW * 0.4),
      outH / 2 + (clampNumber(person.offsetY, -100, 100, 0) / 100) * (outH * 0.4)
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

function withExtension(filename: string, ext: string): string {
  return filename.toLowerCase().endsWith(`.${ext}`) ? filename : `${filename}.${ext}`;
}

export function exportPNG(canvas: HTMLCanvasElement, filename: string): void {
  const dataUrl = canvas.toDataURL("image/png");
  triggerDownload(dataUrl, withExtension(filename, "png"));
}

export function exportJPEG(canvas: HTMLCanvasElement, filename: string, quality = 0.98): void {
  // Flatten transparency to white for JPEG (JPEG has no alpha channel).
  const flat = document.createElement("canvas");
  flat.width = canvas.width;
  flat.height = canvas.height;
  const ctx = flat.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
  }
  const dataUrl = flat.toDataURL("image/jpeg", clampNumber(quality, 0.1, 1, 0.98));
  const name = /\.jpe?g$/i.test(filename) ? filename : `${filename}.jpg`;
  triggerDownload(dataUrl, name);
}

export function exportWebP(canvas: HTMLCanvasElement, filename: string, quality = 0.98): void {
  const dataUrl = canvas.toDataURL("image/webp", clampNumber(quality, 0.1, 1, 0.98));
  triggerDownload(dataUrl, withExtension(filename, "webp"));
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
  // Revoke after the browser has had time to start the download (no leak).
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
