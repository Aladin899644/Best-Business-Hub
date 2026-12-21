// NID Card Straightener & Scanner — pure image math (no DOM, no network).
//
// Everything here is deterministic and unit-testable: perspective warp
// (homography), rotation/crop/resize dimensions, pixel enhancement
// (levels, grayscale, background whitening, unsharp mask) and the A4
// front+back layout. The React module only wires these to canvases.
// All processing is client-side; card photos never leave the browser.

export interface Point {
  x: number;
  y: number;
}

/** Four corners in order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

export interface Size {
  width: number;
  height: number;
}

/** CR80 card (standard ID/NID card) physical size. */
export const CR80_MM = { widthMm: 85.6, heightMm: 54 };
export const A4_MM = { widthMm: 210, heightMm: 297 };

export function mmToPxAt(mm: number, dpi: number): number {
  const safeMm = Math.max(0, Number.isFinite(mm) ? mm : 0);
  const safeDpi = Math.max(72, Math.min(600, Number.isFinite(dpi) ? dpi : 300));
  return Math.round((safeMm / 25.4) * safeDpi);
}

/** CR80 output pixel size at a given DPI (300dpi → 1011×638). */
export function cr80Px(dpi = 300): Size {
  return {
    width: mmToPxAt(CR80_MM.widthMm, dpi),
    height: mmToPxAt(CR80_MM.heightMm, dpi)
  };
}

/** Normalize any rotation input to 0/90/180/270. */
export function normalizeRotation(deg: number): 0 | 90 | 180 | 270 {
  const d = ((Math.round((Number.isFinite(deg) ? deg : 0) / 90) * 90) % 360 + 360) % 360;
  return d as 0 | 90 | 180 | 270;
}

/** Image dimensions after rotating by a multiple of 90°. */
export function rotatedDimensions(width: number, height: number, deg: number): Size {
  const r = normalizeRotation(deg);
  return r === 90 || r === 270 ? { width: height, height: width } : { width, height };
}

/**
 * Default card corners for a fresh upload: the full frame, so a card that
 * already fills the photo is never cropped before the user touches a
 * handle (an inset default silently clipped card edges — e.g. the left
 * edge of the card text — in the processed/A4 preview). The user drags
 * the handles inward when the photo has background around the card.
 * Coordinates are normalized 0..1 relative to the (rotated) image.
 */
export function defaultCorners(insetRatio = 0): Quad {
  const i = Math.max(0, Math.min(0.45, insetRatio));
  return [
    { x: i, y: i },
    { x: 1 - i, y: i },
    { x: 1 - i, y: 1 - i },
    { x: i, y: 1 - i }
  ];
}

export function clampPoint(p: Point): Point {
  return {
    x: Math.max(0, Math.min(1, Number.isFinite(p.x) ? p.x : 0)),
    y: Math.max(0, Math.min(1, Number.isFinite(p.y) ? p.y : 0))
  };
}

/** Signed area ×2 of a quad (shoelace); ~0 means degenerate/self-folding. */
export function quadArea2(quad: Quad): number {
  let a = 0;
  for (let i = 0; i < 4; i += 1) {
    const p = quad[i];
    const q = quad[(i + 1) % 4];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

export function isUsableQuad(quad: Quad): boolean {
  return quad.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) &&
    Math.abs(quadArea2(quad)) > 1e-6;
}

/**
 * Solve the 3×3 homography H (h33 = 1) mapping src[i] → dst[i] for four
 * point pairs, via Gaussian elimination with partial pivoting.
 * Returns 9 coefficients row-major, or null for a degenerate quad.
 */
export function solveHomography(src: Quad, dst: Quad): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const div = A[col][col];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = A[r][col] / div;
      if (factor === 0) continue;
      for (let c = col; c < n; c += 1) A[r][c] -= factor * A[col][c];
      b[r] -= factor * b[col];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [...h, 1];
}

export function applyHomography(h: number[], p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  if (Math.abs(w) < 1e-12) return { x: NaN, y: NaN };
  return {
    x: (h[0] * p.x + h[1] * p.y + h[2]) / w,
    y: (h[3] * p.x + h[4] * p.y + h[5]) / w
  };
}

function sampleBilinear(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  outIdx: number
): void {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(y)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  for (let c = 0; c < 4; c += 1) {
    const top = data[(y0 * w + x0) * 4 + c] * (1 - fx) + data[(y0 * w + x1) * 4 + c] * fx;
    const bot = data[(y1 * w + x0) * 4 + c] * (1 - fx) + data[(y1 * w + x1) * 4 + c] * fx;
    out[outIdx + c] = top * (1 - fy) + bot * fy;
  }
}

/**
 * Perspective-warp the card quad (pixel coords in the source) into a flat
 * outW×outH rectangle. Inverse mapping (output → source) so every output
 * pixel is filled exactly once; bilinear sampling; white outside source.
 */
export function warpPerspectivePixels(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quadPx: Quad,
  outW: number,
  outH: number
): Uint8ClampedArray | null {
  if (srcW < 2 || srcH < 2 || outW < 2 || outH < 2 || !isUsableQuad(quadPx)) return null;
  const dstRect: Quad = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ];
  const h = solveHomography(dstRect, quadPx);
  if (!h) return null;
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const p = applyHomography(h, { x, y });
      const idx = (y * outW + x) * 4;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < -1 || p.y < -1 || p.x > srcW || p.y > srcH) {
        out[idx] = 255; out[idx + 1] = 255; out[idx + 2] = 255; out[idx + 3] = 255;
      } else {
        sampleBilinear(src, srcW, srcH, p.x, p.y, out, idx);
      }
    }
  }
  return out;
}

export interface CropRect {
  /** Normalized 0..1 relative to the (rotated) image. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export function defaultCrop(): CropRect {
  // Full frame: an inset default would crop card edges (see defaultCorners).
  return { x: 0, y: 0, width: 1, height: 1 };
}

/** Clamp a normalized crop rect inside the image with a minimum size. */
export function clampCrop(crop: CropRect, minSize = 0.05): CropRect {
  const width = Math.max(minSize, Math.min(1, Number.isFinite(crop.width) ? crop.width : 1));
  const height = Math.max(minSize, Math.min(1, Number.isFinite(crop.height) ? crop.height : 1));
  return {
    x: Math.max(0, Math.min(1 - width, Number.isFinite(crop.x) ? crop.x : 0)),
    y: Math.max(0, Math.min(1 - height, Number.isFinite(crop.y) ? crop.y : 0)),
    width,
    height
  };
}

/** Pixel rect for a normalized crop on a w×h image (always ≥1px, inside). */
export function cropToPixels(crop: CropRect, w: number, h: number) {
  const c = clampCrop(crop);
  const x = Math.max(0, Math.min(w - 1, Math.round(c.x * w)));
  const y = Math.max(0, Math.min(h - 1, Math.round(c.y * h)));
  return {
    x,
    y,
    width: Math.max(1, Math.min(w - x, Math.round(c.width * w))),
    height: Math.max(1, Math.min(h - y, Math.round(c.height * h)))
  };
}

/** Output size presets for one card side. */
export const CARD_OUTPUT_PRESETS: Record<string, { label: string; size: Size }> = {
  "cr80-300": { label: "CR80 কার্ড ৩০০ DPI (1011×638)", size: cr80Px(300) },
  "cr80-200": { label: "CR80 কার্ড ২০০ DPI (674×425)", size: cr80Px(200) },
  "cr80-600": { label: "CR80 কার্ড ৬০০ DPI (2022×1276)", size: cr80Px(600) },
  "hd-1280": { label: "HD (1280×808)", size: { width: 1280, height: 808 } }
};

export function clampOutputSize(size: Size): Size {
  const clamp = (v: number, fallback: number) =>
    Math.max(100, Math.min(4000, Math.round(Number.isFinite(v) ? v : fallback)));
  return { width: clamp(size.width, 1011), height: clamp(size.height, 638) };
}

export interface EnhanceOptions {
  /** 50..150, 100 = unchanged */
  brightness: number;
  /** 50..150, 100 = unchanged */
  contrast: number;
  /** 0..200, 100 = unchanged */
  saturation: number;
  grayscale: boolean;
  /** Whiten near-white/light background pixels toward pure white. */
  cleanBackground: boolean;
  /** 0..100 background-clean strength. */
  cleanStrength: number;
  /** Auto levels: stretch histogram (shadow/highlight clip). */
  autoLevels: boolean;
  /** 0..100 unsharp-mask amount (blur reduction / sharpness). */
  sharpness: number;
}

export const DEFAULT_ENHANCE: EnhanceOptions = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  grayscale: false,
  cleanBackground: false,
  cleanStrength: 60,
  autoLevels: false,
  sharpness: 0
};

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/**
 * Enhance RGBA pixels in place-copy: auto levels → brightness/contrast →
 * saturation/grayscale → background whitening → unsharp mask.
 * Returns a new buffer; the input is not mutated.
 */
export function enhancePixels(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  opts: EnhanceOptions
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  const px = width * height;
  if (px <= 0 || out.length < px * 4) return out;

  // Auto levels bounds from luminance histogram (0.5% / 99.5% clip).
  let lo = 0;
  let hi = 255;
  if (opts.autoLevels) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < px; i += 1) {
      const idx = i * 4;
      const lum = Math.round(0.299 * out[idx] + 0.587 * out[idx + 1] + 0.114 * out[idx + 2]);
      hist[lum] += 1;
    }
    const clip = Math.max(1, Math.floor(px * 0.005));
    let acc = 0;
    lo = 0;
    while (lo < 255 && acc + hist[lo] < clip) { acc += hist[lo]; lo += 1; }
    acc = 0;
    hi = 255;
    while (hi > lo + 1 && acc + hist[hi] < clip) { acc += hist[hi]; hi -= 1; }
    if (hi - lo < 16) { lo = 0; hi = 255; }
  }
  const levelScale = 255 / Math.max(1, hi - lo);
  const bright = Math.max(0.2, Math.min(2, (opts.brightness || 100) / 100));
  const contrastF = Math.max(0.2, Math.min(2, (opts.contrast || 100) / 100));
  const satF = opts.grayscale ? 0 : Math.max(0, Math.min(2, (opts.saturation ?? 100) / 100));
  const clean = opts.cleanBackground ? Math.max(0, Math.min(100, opts.cleanStrength || 0)) / 100 : 0;

  for (let i = 0; i < px; i += 1) {
    const idx = i * 4;
    let r = out[idx];
    let g = out[idx + 1];
    let b = out[idx + 2];
    if (opts.autoLevels) {
      r = (r - lo) * levelScale;
      g = (g - lo) * levelScale;
      b = (b - lo) * levelScale;
    }
    r = ((r * bright - 128) * contrastF) + 128;
    g = ((g * bright - 128) * contrastF) + 128;
    b = ((b * bright - 128) * contrastF) + 128;
    if (satF !== 1) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum + (r - lum) * satF;
      g = lum + (g - lum) * satF;
      b = lum + (b - lum) * satF;
    }
    if (clean > 0) {
      // Whiten light, low-saturation pixels (paper/table background) while
      // leaving saturated card artwork and text largely untouched.
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const lightness = mx / 255;
      const sat = mx <= 0 ? 0 : (mx - mn) / mx;
      if (lightness > 0.5 && sat < 0.4) {
        const t = Math.min(
          1,
          clean * 1.6 * Math.min(1, (lightness - 0.5) / 0.4) * (1 - sat / 0.55)
        );
        r += (255 - r) * t;
        g += (255 - g) * t;
        b += (255 - b) * t;
      }
    }
    out[idx] = clamp255(r);
    out[idx + 1] = clamp255(g);
    out[idx + 2] = clamp255(b);
    out[idx + 3] = 255;
  }

  const sharp = Math.max(0, Math.min(100, opts.sharpness || 0)) / 100;
  if (sharp > 0 && width > 2 && height > 2) {
    // Unsharp mask: out = in + amount × (in − 3×3 box blur).
    const base = new Uint8ClampedArray(out);
    const amount = sharp * 1.6;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const idx = (y * width + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          let sum = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              sum += base[((y + dy) * width + (x + dx)) * 4 + c];
            }
          }
          const blur = sum / 9;
          out[idx + c] = clamp255(base[idx + c] + (base[idx + c] - blur) * amount);
        }
      }
    }
  }
  return out;
}

export interface A4LayoutOptions {
  orientation: "portrait" | "landscape";
  /** Card width on paper (mm). Height follows CR80 aspect unless given. */
  cardWidthMm: number;
  cardHeightMm?: number;
  marginMm: number;
  gapMm: number;
  /** Number of card sides to place (1 = front only, 2 = front+back). */
  count: number;
  /** Sets per page: 1 or 2 (front+back twice). */
  copies?: number;
  /** Per-side total rotation in degrees (quarter turn + fine angle). */
  rotationsDeg?: number[];
  /** Reserve space above each card for its Front/Back label. */
  labels?: boolean;
}

export interface A4Placement {
  sideIndex: number;
  copyIndex: number;
  /** Top-left of the rotated card bounding box (mm). */
  xMm: number;
  yMm: number;
  centerXMm: number;
  centerYMm: number;
  rotationDeg: number;
  bboxMm: { widthMm: number; heightMm: number };
  /** Label baseline Y (mm), above the card bbox; null when labels off. */
  labelYMm: number | null;
}

export interface A4Layout {
  pageMm: { widthMm: number; heightMm: number };
  cardMm: { widthMm: number; heightMm: number };
  /** Top-left position (mm) of each placement bbox. */
  positions: { xMm: number; yMm: number }[];
  placements: A4Placement[];
  cols: number;
  rows: number;
  /** 1 = requested size kept; <1 = shrunk to fit (show a note). */
  scale: number;
  scaled: boolean;
  labelHeightMm: number;
}

export const A4_LABEL_HEIGHT_MM = 7;

/** Bounding box of a w×h card rotated by deg (any angle). */
export function rotatedBBoxMm(widthMm: number, heightMm: number, deg: number): { widthMm: number; heightMm: number } {
  const rad = ((Number.isFinite(deg) ? deg : 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return {
    widthMm: widthMm * c + heightMm * s,
    heightMm: widthMm * s + heightMm * c
  };
}

/**
 * Front+back A4 layout with per-card rotation and 1–2 sets per page.
 * Cards are arranged in the grid (cols×rows) that keeps them largest;
 * rotated bounding boxes + label reserve guarantee no clipping/overlap.
 * Card size is clamped so everything fits inside the margins.
 */
export function computeA4Layout(opts: A4LayoutOptions): A4Layout {
  const pageMm = opts.orientation === "landscape"
    ? { widthMm: A4_MM.heightMm, heightMm: A4_MM.widthMm }
    : { ...A4_MM };
  const margin = Math.max(0, Math.min(40, Number.isFinite(opts.marginMm) ? opts.marginMm : 12));
  const gap = Math.max(0, Math.min(60, Number.isFinite(opts.gapMm) ? opts.gapMm : 10));
  const count = Math.max(1, Math.min(2, Math.floor(opts.count) || 1));
  const copies = Math.max(1, Math.min(2, Math.floor(opts.copies ?? 1) || 1));
  const total = count * copies;
  const labelH = opts.labels ? A4_LABEL_HEIGHT_MM : 0;
  const rotations = Array.from({ length: count }, (_, i) => {
    const v = opts.rotationsDeg?.[i];
    return Number.isFinite(v) ? (v as number) : 0;
  });
  const aspect = CR80_MM.heightMm / CR80_MM.widthMm;
  const reqW = Math.max(30, Number.isFinite(opts.cardWidthMm) ? opts.cardWidthMm : CR80_MM.widthMm);
  const reqH = opts.cardHeightMm && Number.isFinite(opts.cardHeightMm)
    ? Math.max(20, opts.cardHeightMm)
    : reqW * aspect;
  const availW = Math.max(10, pageMm.widthMm - margin * 2);
  const availH = Math.max(10, pageMm.heightMm - margin * 2);

  // Cell size at requested card size (max rotated bbox across sides).
  // The label reserve is a fixed mm height and must NOT shrink with the
  // card scale: scaling it in the fit math while reserving the full
  // labelH in placements pushed scaled layouts past the top/bottom
  // margins (label/card clipping when cards shrink to fit).
  const bboxes = rotations.map((deg) => rotatedBBoxMm(reqW, reqH, deg));
  const bboxW0 = Math.max(...bboxes.map((b) => b.widthMm));
  const bboxH0 = Math.max(...bboxes.map((b) => b.heightMm));

  let best: { cols: number; rows: number; scale: number } | null = null;
  for (let cols = 1; cols <= total; cols += 1) {
    const rows = Math.ceil(total / cols);
    const rowAvailH = (availH - gap * (rows - 1)) / rows;
    const scale = Math.min(
      1,
      (availW - gap * (cols - 1)) / (bboxW0 * cols),
      Math.max(0, rowAvailH - labelH) / bboxH0
    );
    if (
      !best ||
      scale > best.scale + 1e-9 ||
      (Math.abs(scale - best.scale) <= 1e-9 &&
        (opts.orientation === "portrait" ? cols < best.cols : cols > best.cols))
    ) {
      best = { cols, rows, scale };
    }
  }
  const { cols, rows } = best as { cols: number; rows: number; scale: number };
  const scale = Math.max(0.05, (best as { scale: number }).scale);
  const cardW = reqW * scale;
  const cardH = reqH * scale;
  const cellW = bboxW0 * scale;
  const cellH = bboxH0 * scale + labelH;
  const gridW = cellW * cols + gap * (cols - 1);
  const gridH = cellH * rows + gap * (rows - 1);
  const startX = (pageMm.widthMm - gridW) / 2;
  const startY = (pageMm.heightMm - gridH) / 2;

  const placements: A4Placement[] = [];
  for (let copy = 0; copy < copies; copy += 1) {
    for (let side = 0; side < count; side += 1) {
      const idx = copy * count + side;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = startX + col * (cellW + gap);
      const cellY = startY + row * (cellH + gap);
      const bbox = rotatedBBoxMm(cardW, cardH, rotations[side]);
      const xMm = cellX + (cellW - bbox.widthMm) / 2;
      const yMm = cellY + labelH + (cellH - labelH - bbox.heightMm) / 2;
      placements.push({
        sideIndex: side,
        copyIndex: copy,
        xMm,
        yMm,
        centerXMm: xMm + bbox.widthMm / 2,
        centerYMm: yMm + bbox.heightMm / 2,
        rotationDeg: rotations[side],
        bboxMm: bbox,
        labelYMm: opts.labels ? yMm - 2 : null
      });
    }
  }
  return {
    pageMm,
    cardMm: { widthMm: cardW, heightMm: cardH },
    positions: placements.map((p) => ({ xMm: p.xMm, yMm: p.yMm })),
    placements,
    cols,
    rows,
    scale,
    scaled: scale < 0.999,
    labelHeightMm: labelH
  };
}
