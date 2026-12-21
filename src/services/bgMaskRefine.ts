/**
 * Pure mask post-processing for background removal quality.
 *
 * MediaPipe selfie_segmenter works at 256px, so its raw mask upscaled
 * to a 1024px cutout leaves three visible defects (user feedback
 * 2026-12-21: reddish fringe at hair/ear, small background remnants):
 *  1. stray background blobs kept as foreground -> connected-component
 *     cleanup keeps the person region(s) and drops specks;
 *  2. holes inside the person (between arm/body, hair gaps) ->
 *     border flood-fill hole filling;
 *  3. background colour spill on semi-transparent edge pixels ->
 *     foreground decontamination (unmix the estimated background
 *     colour out of edge pixels);
 *  4. blocky 256px edges -> guided-filter alpha refinement using the
 *     photo itself as the guide, so alpha snaps to real hair/shoulder
 *     edges at higher resolution.
 *
 * Everything here is pure typed-array math (no DOM) so it is unit
 * tested directly in tests/tools-photo.test.mjs.
 */

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Map model probabilities to alpha with an edge-softness curve. */
export function alphaFromProbs(probs: Float32Array, edgeSoftness: number): Float32Array {
  const spread = 0.08 + (edgeSoftness / 100) * 0.28;
  const edge0 = Math.max(0.05, 0.5 - spread);
  const edge1 = Math.min(0.95, 0.5 + spread);
  const out = new Float32Array(probs.length);
  for (let i = 0; i < probs.length; i += 1) {
    out[i] = smoothstep(edge0, edge1, probs[i]);
  }
  return out;
}

/**
 * Drop stray foreground blobs (background remnants the model kept)
 * and fill holes inside the person. Keeps the largest component plus
 * any component at least 10% of its size (group photos), at least
 * 1% of the frame; smaller specks are suppressed.
 */
export function cleanupMaskProbs(
  probs: Float32Array,
  width: number,
  height: number,
  threshold = 0.5
): Float32Array {
  const out = new Float32Array(probs);
  const n = width * height;
  if (n === 0 || probs.length !== n) return out;

  // --- Connected components of foreground (4-connectivity BFS) ---
  const label = new Int32Array(n).fill(-1);
  const compSizes: number[] = [];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start += 1) {
    if (probs[start] < threshold || label[start] !== -1) continue;
    const id = compSizes.length;
    let size = 0;
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    while (sp > 0) {
      const idx = stack[--sp];
      size += 1;
      const x = idx % width;
      const y = (idx / width) | 0;
      if (x > 0 && label[idx - 1] === -1 && probs[idx - 1] >= threshold) {
        label[idx - 1] = id;
        stack[sp++] = idx - 1;
      }
      if (x < width - 1 && label[idx + 1] === -1 && probs[idx + 1] >= threshold) {
        label[idx + 1] = id;
        stack[sp++] = idx + 1;
      }
      if (y > 0 && label[idx - width] === -1 && probs[idx - width] >= threshold) {
        label[idx - width] = id;
        stack[sp++] = idx - width;
      }
      if (y < height - 1 && label[idx + width] === -1 && probs[idx + width] >= threshold) {
        label[idx + width] = id;
        stack[sp++] = idx + width;
      }
    }
    compSizes.push(size);
  }

  if (compSizes.length > 1) {
    const largest = Math.max(...compSizes);
    const keepMin = Math.max(24, Math.min(largest * 0.1, n * 0.01));
    for (let i = 0; i < n; i += 1) {
      const id = label[i];
      if (id >= 0 && compSizes[id] < keepMin) {
        // Suppress remnant blob and its soft halo.
        out[i] = Math.min(out[i], 0.04);
      }
    }
  }

  // --- Hole filling: background reachable from the border stays
  // background; enclosed background pockets become foreground. ---
  const reachable = new Uint8Array(n);
  let sp = 0;
  const pushIfBg = (idx: number) => {
    if (!reachable[idx] && out[idx] < threshold) {
      reachable[idx] = 1;
      stack[sp++] = idx;
    }
  };
  for (let x = 0; x < width; x += 1) {
    pushIfBg(x);
    pushIfBg((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    pushIfBg(y * width);
    pushIfBg(y * width + width - 1);
  }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0) pushIfBg(idx - 1);
    if (x < width - 1) pushIfBg(idx + 1);
    if (y > 0) pushIfBg(idx - width);
    if (y < height - 1) pushIfBg(idx + width);
  }
  for (let i = 0; i < n; i += 1) {
    if (out[i] < threshold && !reachable[i]) {
      out[i] = Math.max(out[i], 0.97);
    }
  }
  return out;
}

/** Separable sliding-window box blur, O(n) regardless of radius. */
export function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  // Horizontal
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let acc = 0;
    for (let x = -r; x <= r; x += 1) {
      acc += src[row + Math.max(0, Math.min(width - 1, x))];
    }
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = acc / (2 * r + 1);
      const xOut = Math.max(0, x - r);
      const xIn = Math.min(width - 1, x + r + 1);
      acc += src[row + xIn] - src[row + xOut];
    }
  }
  // Vertical
  for (let x = 0; x < width; x += 1) {
    let acc = 0;
    for (let y = -r; y <= r; y += 1) {
      acc += tmp[Math.max(0, Math.min(height - 1, y)) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = acc / (2 * r + 1);
      const yOut = Math.max(0, y - r);
      const yIn = Math.min(height - 1, y + r + 1);
      acc += tmp[yIn * width + x] - tmp[yOut * width + x];
    }
  }
  return out;
}

/**
 * Guided-filter alpha refinement: alpha edges snap to luminance
 * edges of the guide photo, so hair strands and shoulder lines stay
 * sharp instead of following the blocky 256px mask grid.
 * guide and alpha are same-size single-channel float arrays (0..1).
 */
export function guidedFilterAlpha(
  guide: Float32Array,
  alpha: Float32Array,
  width: number,
  height: number,
  radius = 4,
  eps = 0.002
): Float32Array {
  const n = width * height;
  if (guide.length !== n || alpha.length !== n || n === 0) return new Float32Array(alpha);
  const meanI = boxBlur(guide, width, height, radius);
  const meanP = boxBlur(alpha, width, height, radius);
  const corrI = new Float32Array(n);
  const corrIp = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    corrI[i] = guide[i] * guide[i];
    corrIp[i] = guide[i] * alpha[i];
  }
  const meanCorrI = boxBlur(corrI, width, height, radius);
  const meanCorrIp = boxBlur(corrIp, width, height, radius);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const varI = meanCorrI[i] - meanI[i] * meanI[i];
    const covIp = meanCorrIp[i] - meanI[i] * meanP[i];
    a[i] = covIp / (varI + eps);
    b[i] = meanP[i] - a[i] * meanI[i];
  }
  const meanA = boxBlur(a, width, height, radius);
  const meanB = boxBlur(b, width, height, radius);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = Math.max(0, Math.min(1, meanA[i] * guide[i] + meanB[i]));
  }
  return out;
}

/** Average colour of confident-background pixels (alpha < 0.1). */
export function estimateBackgroundColor(
  rgba: Uint8ClampedArray,
  alpha: Float32Array
): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] < 0.1) {
      const px = i * 4;
      r += rgba[px];
      g += rgba[px + 1];
      b += rgba[px + 2];
      count += 1;
    }
  }
  if (count === 0) return [255, 255, 255];
  return [r / count, g / count, b / count];
}

/**
 * Remove background colour spill from semi-transparent edge pixels.
 * Observed colour C = a*F + (1-a)*B, so foreground F is recovered by
 * unmixing the estimated background B. This kills the reddish/green
 * fringe shop backgrounds leave around hair and ears. Fully opaque
 * and fully transparent pixels are untouched.
 */
export function decontaminateEdges(
  rgba: Uint8ClampedArray,
  alpha: Float32Array,
  bg: [number, number, number],
  strength = 0.95
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < alpha.length; i += 1) {
    const a = alpha[i];
    if (a <= 0.03 || a >= 0.97) continue;
    const px = i * 4;
    // Unmix, but cap the division for very low alpha (noise) and
    // blend by confidence so skin tones are not shifted.
    const denom = Math.max(a, 0.3);
    const blend = strength * Math.min(1, a * 2.2);
    for (let c = 0; c < 3; c += 1) {
      const unmixed = (rgba[px + c] - (1 - a) * bg[c]) / denom;
      const clamped = Math.max(0, Math.min(255, unmixed));
      out[px + c] = Math.round(rgba[px + c] * (1 - blend) + clamped * blend);
    }
  }
  return out;
}

/** Bilinear sample of a single-channel float image at (u,v) in 0..1. */
export function sampleBilinear(
  data: Float32Array,
  width: number,
  height: number,
  u: number,
  v: number
): number {
  const x = Math.max(0, Math.min(width - 1, u * (width - 1)));
  const y = Math.max(0, Math.min(height - 1, v * (height - 1)));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const top = data[y0 * width + x0] * (1 - fx) + data[y0 * width + x1] * fx;
  const bottom = data[y1 * width + x0] * (1 - fx) + data[y1 * width + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Merge a second, zoomed-in segmentation pass into the full-frame
 * mask at higher resolution. The selfie model is fixed at 256px, so
 * re-running it on a tight crop around the person roughly doubles
 * the effective mask resolution on hair/ears/shoulders. `box` is the
 * crop rectangle in normalized full-frame coordinates.
 */
export function mergeCropMask(
  base: Float32Array,
  baseW: number,
  baseH: number,
  crop: Float32Array,
  cropW: number,
  cropH: number,
  box: { x0: number; y0: number; x1: number; y1: number },
  outW: number,
  outH: number
): Float32Array {
  const out = new Float32Array(outW * outH);
  const boxW = Math.max(0.01, box.x1 - box.x0);
  const boxH = Math.max(0.01, box.y1 - box.y0);
  // Feather the crop border so the seam does not show.
  const feather = 0.04;
  for (let y = 0; y < outH; y += 1) {
    const v = outH === 1 ? 0 : y / (outH - 1);
    for (let x = 0; x < outW; x += 1) {
      const u = outW === 1 ? 0 : x / (outW - 1);
      let value = sampleBilinear(base, baseW, baseH, u, v);
      if (u >= box.x0 && u <= box.x1 && v >= box.y0 && v <= box.y1) {
        const cu = (u - box.x0) / boxW;
        const cv = (v - box.y0) / boxH;
        const cropValue = sampleBilinear(crop, cropW, cropH, cu, cv);
        const edgeDist = Math.min(cu, 1 - cu, cv, 1 - cv);
        const blend = Math.max(0, Math.min(1, edgeDist / feather));
        value = value * (1 - blend) + cropValue * blend;
      }
      out[y * outW + x] = value;
    }
  }
  return out;
}

/** Bounding box (normalized) of confident foreground, or null. */
export function foregroundBox(
  probs: Float32Array,
  width: number,
  height: number,
  threshold = 0.5
): { x0: number; y0: number; x1: number; y1: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (probs[y * width + x] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return {
    x0: minX / width,
    y0: minY / height,
    x1: (maxX + 1) / width,
    y1: (maxY + 1) / height
  };
}
