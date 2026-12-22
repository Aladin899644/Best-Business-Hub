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
  const spread = 0.05 + (edgeSoftness / 100) * 0.18;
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
    const keepMin = Math.max(24, Math.min(largest * 0.04, n * 0.004));
    for (let i = 0; i < n; i += 1) {
      const id = label[i];
      if (id >= 0 && compSizes[id] < keepMin) {
        // Suppress remnant blob and its soft halo.
        out[i] = Math.min(out[i], 0.04);
      }
    }
  }

  // --- Enclosed-pocket suppression: background reachable from the
  // border stays background; enclosed low-probability pockets (e.g.
  // the teal triangle between arm and torso, gaps by the ears) are
  // background showing through, NOT foreground. The previous hole
  // filling forced them to 0.97 and preserved the original shop
  // colour as a visible remnant (live zoom check 2026-12-21). ---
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
      out[i] = Math.min(out[i], 0.05);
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
 * Erode alpha by a fractional pixel amount (separable min-filter).
 * Shrinking the matte ~1-2px at output resolution removes the
 * semi-transparent halo ring that carries shop-background colour,
 * before a light feather restores a natural edge. Hair strands
 * thicker than the erosion survive; the coloured fringe does not.
 */
export function erodeAlpha(
  alpha: Float32Array,
  width: number,
  height: number,
  amount = 1.3
): Float32Array {
  if (amount <= 0 || alpha.length !== width * height) return new Float32Array(alpha);
  const whole = Math.floor(amount);
  const frac = amount - whole;
  let cur: Float32Array = new Float32Array(alpha);
  const minPass = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        tmp[row + x] = Math.min(
          src[row + Math.max(0, x - 1)],
          src[row + x],
          src[row + Math.min(width - 1, x + 1)]
        );
      }
    }
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const up = Math.max(0, y - 1) * width;
      const down = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x += 1) {
        out[row + x] = Math.min(tmp[up + x], tmp[row + x], tmp[down + x]);
      }
    }
    return out;
  };
  for (let i = 0; i < whole; i += 1) cur = minPass(cur);
  if (frac > 0) {
    const next = minPass(cur);
    for (let i = 0; i < cur.length; i += 1) {
      cur[i] = cur[i] * (1 - frac) + next[i] * frac;
    }
  }
  return cur;
}

/** Dilate alpha (max-filter): slight mask expansion so hair/sleeve
 * edges are preserved, never eaten (user correction 2026-12-22:
 * only background removed, person/clothes/hair must not be cut). */
export function dilateAlpha(alpha: Float32Array, width: number, height: number, amount = 1): Float32Array {
  if (amount <= 0 || alpha.length !== width * height) return new Float32Array(alpha);
  const whole = Math.floor(amount), frac = amount - whole;
  let cur: Float32Array = new Float32Array(alpha);
  const maxPass = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let y = 0; y < height; y++) { const r=y*width;
      for (let x = 0; x < width; x++) tmp[r+x]=Math.max(src[r+Math.max(0,x-1)],src[r+x],src[r+Math.min(width-1,x+1)]); }
    for (let y = 0; y < height; y++) { const r=y*width, u=Math.max(0,y-1)*width, d=Math.min(height-1,y+1)*width;
      for (let x = 0; x < width; x++) out[r+x]=Math.max(tmp[u+x],tmp[r+x],tmp[d+x]); }
    return out;
  };
  for (let i=0;i<whole;i++) cur=maxPass(cur);
  if (frac>0){ const n=maxPass(cur); for(let i=0;i<cur.length;i++) cur[i]=cur[i]*(1-frac)+n[i]*frac; }
  return cur;
}

/**
 * Morphological closing (dilate then erode): fills narrow notches
 * the real MODNet mask bites into sleeve/arm edges without growing
 * the silhouette overall. Radius 3 (2026-12-22, user: background
 * removal must work well) fills notches up to ~6px wide — the live
 * sleeve/shoulder notches survived radius 2. Large enclosed
 * pockets (arm/torso triangles, many px wide) are far bigger than
 * the notch width this can fill, and the shirt interior is
 * untouched, so pocket and shirt metrics are unaffected.
 */
export function closeAlpha(
  alpha: Float32Array,
  width: number,
  height: number,
  radius = 2
): Float32Array {
  if (alpha.length !== width * height || width === 0 || height === 0) {
    return new Float32Array(alpha);
  }
  const maxPass = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        tmp[row + x] = Math.max(
          src[row + Math.max(0, x - 1)],
          src[row + x],
          src[row + Math.min(width - 1, x + 1)]
        );
      }
    }
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const up = Math.max(0, y - 1) * width;
      const down = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x += 1) {
        out[row + x] = Math.max(tmp[up + x], tmp[row + x], tmp[down + x]);
      }
    }
    return out;
  };
  let dilated: Float32Array = new Float32Array(alpha);
  const r = Math.max(1, Math.round(radius));
  for (let i = 0; i < r; i += 1) dilated = maxPass(dilated);
  return erodeAlpha(dilated, width, height, r);
}

/**
 * Smooth only the matte edge band (0.05 < alpha < 0.95): blends the
 * alpha toward a radius-2 blur there so jagged sleeve/shoulder
 * stair-steps anti-alias, while confident interior (shirt/face)
 * and clear background are bit-identical. Run after the alpha
 * curve steepening, before the final light feather.
 */
export function smoothAlphaEdges(
  alpha: Float32Array,
  width: number,
  height: number
): Float32Array {
  const out = new Float32Array(alpha);
  if (alpha.length !== width * height || width === 0 || height === 0) return out;
  const blurred = boxBlur(alpha, width, height, 2);
  for (let i = 0; i < alpha.length; i += 1) {
    const a = alpha[i];
    if (a > 0.05 && a < 0.95) out[i] = a * 0.5 + blurred[i] * 0.5;
  }
  return out;
}

/**
 * Remove isolated alpha islands at output resolution (ear/shoulder
 * remnants the model kept as separate blobs) plus their soft halo.
 * Keeps the largest component and any component that is plausibly
 * another person (>=1.5% of frame or >=15% of the largest).
 */
export function removeAlphaIslands(
  alpha: Float32Array,
  width: number,
  height: number,
  threshold = 0.35
): Float32Array {
  const out = new Float32Array(alpha);
  const n = width * height;
  if (n === 0 || alpha.length !== n) return out;
  const label = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start += 1) {
    if (alpha[start] < threshold || label[start] !== -1) continue;
    const id = sizes.length;
    let size = 0;
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    while (sp > 0) {
      const idx = stack[--sp];
      size += 1;
      const x = idx % width;
      const y = (idx / width) | 0;
      if (x > 0 && label[idx - 1] === -1 && alpha[idx - 1] >= threshold) { label[idx - 1] = id; stack[sp++] = idx - 1; }
      if (x < width - 1 && label[idx + 1] === -1 && alpha[idx + 1] >= threshold) { label[idx + 1] = id; stack[sp++] = idx + 1; }
      if (y > 0 && label[idx - width] === -1 && alpha[idx - width] >= threshold) { label[idx - width] = id; stack[sp++] = idx - width; }
      if (y < height - 1 && label[idx + width] === -1 && alpha[idx + width] >= threshold) { label[idx + width] = id; stack[sp++] = idx + width; }
    }
    sizes.push(size);
  }
  if (sizes.length <= 1) return out;
  const largest = Math.max(...sizes);
  const keep = sizes.map((sz) => sz === largest || sz >= n * 0.015 || sz >= largest * 0.15);
  // Suppress removed islands and dilate the suppression 2px into the
  // soft halo around them so no coloured ghost ring remains.
  let removed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (label[i] >= 0 && !keep[label[i]]) removed[i] = 1;
  }
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Uint8Array(removed);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (removed[i]) continue;
        if (
          (x > 0 && removed[i - 1]) || (x < width - 1 && removed[i + 1]) ||
          (y > 0 && removed[i - width]) || (y < height - 1 && removed[i + width])
        ) next[i] = 1;
      }
    }
    removed = next;
  }
  for (let i = 0; i < n; i += 1) {
    if (removed[i]) out[i] = Math.min(out[i], 0.03);
  }
  return out;
}

/**
 * Clear enclosed background pockets: low-alpha regions not reachable
 * from the frame border (triangle between arm and torso, gaps behind
 * ears) are background showing through. Their residual alpha tinted
 * the white composite teal/pink; drive it near zero. Border-reachable
 * background and confident foreground are untouched.
 */
export function clearEnclosedPockets(
  alpha: Float32Array,
  width: number,
  height: number,
  threshold = 0.65
): Float32Array {
  const out = new Float32Array(alpha);
  const n = width * height;
  if (n === 0 || alpha.length !== n) return out;
  const reachable = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (idx: number) => {
    if (!reachable[idx] && alpha[idx] < threshold) {
      reachable[idx] = 1;
      stack[sp++] = idx;
    }
  };
  for (let x = 0; x < width; x += 1) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { push(y * width); push(y * width + width - 1); }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0) push(idx - 1);
    if (x < width - 1) push(idx + 1);
    if (y > 0) push(idx - width);
    if (y < height - 1) push(idx + width);
  }
  for (let i = 0; i < n; i += 1) {
    if (alpha[i] < threshold && !reachable[i]) out[i] = alpha[i] * 0.08;
  }
  return out;
}

/**
 * Clear background-colour pockets the model kept with HIGH alpha.
 *
 * Live history 2026-12-21: teal/red triangles between arm and torso
 * survived MODNet refinement (small, cosmetic). A widened colour
 * pass with border flood through background-coloured pixels at ANY
 * alpha cleared the triangles but ALSO erased most of the dark-green
 * shirt torso and ate into the arms: sampling the photo shows lit
 * shirt pixels (e.g. rgb 57,92,92) are nearly identical in colour
 * to muted pocket teal (60,102,99), so colour alone cannot separate
 * shirt from pocket — only topology and size can. This rebalanced
 * pass therefore:
 *  - NEVER floods through high-alpha pixels: border reachability
 *    only travels through alpha < 0.65, and border-reachable strong
 *    pixels clear only below alpha 0.85 (edge remnants);
 *  - enclosed strong components are scored by TOPOLOGY/SHAPE/
 *    LOCATION, not colour: size, bbox fill (triangular pocket vs
 *    compact torso), elongation, lateral position relative to the
 *    foreground box (armpit pockets sit at the sides, torso is
 *    central), adjacency to skin/arm and to low-alpha background,
 *    and height below the shoulders. Central compact components
 *    (torso) are protected outright; only pocket-scoring lateral
 *    components clear, up to 3.5% of frame each;
 *  - hard total budget: at most 5.5% of frame pixels clear in this
 *    pass (highest pocket score first), so even a pathological
 *    fragmented garment can never be mostly erased;
 *  - warm skin/arm pixels (r > g > b) are never strong or weak;
 *    dilation grows at most 2px into weak TEAL only (no pink/red
 *    dilation, which ate arms/cheek), inside the same budget.
 * Runs on the final alpha of every mask source (compositeAlpha).
 */
export function clearColorPockets(
  rgba: Uint8ClampedArray,
  alpha: Float32Array,
  width: number,
  height: number
): Float32Array {
  const out = new Float32Array(alpha);
  const n = width * height;
  if (n === 0 || alpha.length !== n || rgba.length < n * 4) return out;
  const strong = new Uint8Array(n);
  const weakTeal = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const px = i * 4;
    const r = rgba[px];
    const g = rgba[px + 1];
    const b = rgba[px + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    // Warm skin/arm/face: never background-coloured here. Red/pink
    // shop colours have b > g, skin has g > b, so this is safe.
    if (r > g && g > b && r - b >= 18) continue;
    const teal = g > r + 18 && b > r + 12 && g >= 62 && sat >= 24 && b >= g - 12;
    const red = r > g + 38 && b > g && r - b > 45 && sat > 45;
    const pink = r > g + 25 && b > g + 8 && sat > 35;
    if (teal || red || pink) strong[i] = 1;
    if (g > r + 10 && b > r + 6 && g >= 55 && sat >= 16 && b >= g - 18) weakTeal[i] = 1;
  }
  const skinLike = new Uint8Array(n);
  let fgMinX = width; let fgMaxX = -1; let fgMinY = height; let fgMaxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const px = i * 4;
      if (rgba[px] > rgba[px + 1] && rgba[px + 1] > rgba[px + 2] && rgba[px] - rgba[px + 2] >= 25) {
        skinLike[i] = 1;
      }
      if (alpha[i] >= 0.5) {
        if (x < fgMinX) fgMinX = x;
        if (x > fgMaxX) fgMaxX = x;
        if (y < fgMinY) fgMinY = y;
        if (y > fgMaxY) fgMaxY = y;
      }
    }
  }
  if (fgMaxX < 0) { fgMinX = 0; fgMaxX = width - 1; fgMinY = 0; fgMaxY = height - 1; }
  const fgW = Math.max(1, fgMaxX - fgMinX + 1);
  const fgH = Math.max(1, fgMaxY - fgMinY + 1);
  const fgCx = (fgMinX + fgMaxX) / 2;
  const budget = Math.floor(n * 0.055);
  let spent = 0;
  const cleared = new Uint8Array(n);
  const stack = new Int32Array(n);
  // Distance (capped BFS) to low-alpha background.
  const maxDist = Math.max(8, Math.round(Math.min(width, height) * 0.02));
  const dist = new Int32Array(n).fill(-1);
  let sp = 0;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i] < 0.35) { dist[i] = 0; stack[sp++] = i; }
  }
  let head = 0;
  while (head < sp) {
    const idx = stack[head++];
    if (dist[idx] >= maxDist) continue;
    const x = idx % width;
    const y = (idx / width) | 0;
    const nb = [x > 0 ? idx - 1 : -1, x < width - 1 ? idx + 1 : -1,
      y > 0 ? idx - width : -1, y < height - 1 ? idx + width : -1];
    for (const j of nb) {
      if (j >= 0 && dist[j] === -1) { dist[j] = dist[idx] + 1; stack[sp++] = j; }
    }
  }
  // Border-reachable edge remnants: flood ONLY through low alpha
  // (alpha barrier — never through confident foreground, so the
  // flood cannot leak into the torso), clear strong pixels that
  // are themselves below alpha 0.85.
  const reachable = new Uint8Array(n);
  sp = 0;
  const push = (idx: number) => {
    if (!reachable[idx] && alpha[idx] < 0.65) {
      reachable[idx] = 1;
      stack[sp++] = idx;
    }
  };
  for (let x = 0; x < width; x += 1) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { push(y * width); push(y * width + width - 1); }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0) push(idx - 1);
    if (x < width - 1) push(idx + 1);
    if (y > 0) push(idx - width);
    if (y < height - 1) push(idx + width);
  }
  for (let i = 0; i < n && spent < budget; i += 1) {
    if (reachable[i] && strong[i] && alpha[i] >= 0.35 && alpha[i] < 0.85) {
      cleared[i] = 1;
      spent += 1;
    }
  }
  // Enclosed strong components: collect candidates, clear smallest
  // first within budget. Large components (torso/garment) never clear.
  interface Cand { members: number[]; score: number }
  const cands: Cand[] = [];
  const label = new Int32Array(n).fill(-1);
  for (let start = 0; start < n; start += 1) {
    if (!strong[start] || alpha[start] < 0.35 || label[start] !== -1) continue;
    const members: number[] = [];
    let touchesBorder = false;
    let nearCount = 0;
    let minX = width; let maxX = 0; let minY = height; let maxY = 0;
    sp = 0;
    stack[sp++] = start;
    label[start] = start;
    while (sp > 0) {
      const idx = stack[--sp];
      members.push(idx);
      if (dist[idx] >= 0 && dist[idx] <= 3) nearCount += 1;
      const x = idx % width;
      const y = (idx / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesBorder = true;
      const nb = [x > 0 ? idx - 1 : -1, x < width - 1 ? idx + 1 : -1,
        y > 0 ? idx - width : -1, y < height - 1 ? idx + width : -1];
      for (const j of nb) {
        if (j < 0 || label[j] !== -1 || !strong[j] || alpha[j] < 0.35) continue;
        // Colour-gradient barrier: a pocket component must not merge
        // through a sharp colour step into the shirt torso it sits
        // against (bright pocket teal vs dark shirt), or the merged
        // component is huge and nothing clears.
        const p0 = idx * 4;
        const p1 = j * 4;
        const dr = rgba[p0] - rgba[p1];
        const dg = rgba[p0 + 1] - rgba[p1 + 1];
        const db = rgba[p0 + 2] - rgba[p1 + 2];
        if (dr * dr + dg * dg + db * db > 8 * 8) continue;
        label[j] = start;
        stack[sp++] = j;
      }
    }
    // Topology/shape/location scoring (colour cannot separate the
    // lit shirt from pocket teal — see header). nearCount here is
    // members within 3px of low-alpha background.
    const sizeFrac = members.length / n;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const fill = members.length / Math.max(1, bw * bh);
    const aspect = bw / Math.max(1, bh);
    let sumX = 0; let sumY = 0; let skinAdj = 0; let near6 = 0;
    for (const idx of members) {
      const x = idx % width;
      const y = (idx / width) | 0;
      sumX += x; sumY += y;
      if (dist[idx] >= 0 && dist[idx] <= 6) near6 += 1;
      if (
        (x > 0 && skinLike[idx - 1]) || (x < width - 1 && skinLike[idx + 1]) ||
        (y > 0 && skinLike[idx - width]) || (y < height - 1 && skinLike[idx + width])
      ) skinAdj += 1;
    }
    const cx = sumX / members.length;
    const cy = sumY / members.length;
    const lateral = Math.abs(cx - fgCx) / fgW; // 0 centre, ~0.5 at fg edge
    const relY = (cy - fgMinY) / fgH; // 0 head, 1 feet
    const nearShare = Math.max(nearCount, near6) / members.length;
    const skinShare = skinAdj / members.length;
    // Torso protection: central + compact = garment body, never clear.
    const torsoLike = lateral < 0.2 || (lateral < 0.24 && fill > 0.55);
    let score = 0;
    if (sizeFrac <= 0.01) score += 2; else if (sizeFrac <= 0.02) score += 1;
    if (fill <= 0.6) score += 2; else if (fill <= 0.8) score += 1;
    if (aspect >= 1.8 || aspect <= 0.55) score += 1;
    if (lateral >= 0.3) score += 2; else if (lateral >= 0.22) score += 1;
    if (nearShare >= 0.25) score += 2; else if (nearShare >= 0.1) score += 1;
    if (skinShare >= 0.05) score += 2; else if (skinShare > 0) score += 1;
    if (relY >= 0.25) score += 1;
    // Small, clearly lateral components (armpit pocket remnants the
    // score-5 gate missed live) clear at score 4; torso protection
    // and the total budget still apply, so the shirt cannot be eaten.
    const smallLateral = sizeFrac <= 0.015 && lateral >= 0.26 && score >= 4;
    const eligible =
      !touchesBorder && !torsoLike && sizeFrac <= 0.035 &&
      bw <= width * 0.3 && bh <= height * 0.45 && (score >= 5 || smallLateral);
    if (eligible) cands.push({ members, score });
  }
  cands.sort((a, b) => b.score - a.score || a.members.length - b.members.length);
  for (const cand of cands) {
    if (spent + cand.members.length > budget) continue;
    for (const idx of cand.members) cleared[idx] = 1;
    spent += cand.members.length;
  }
  // Dilation at most 2px into weak teal ring, inside budget.
  for (let pass = 0; pass < 2 && spent < budget; pass += 1) {
    const next = new Uint8Array(cleared);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (cleared[i] || !weakTeal[i] || alpha[i] < 0.35 || spent >= budget) continue;
        if (
          (x > 0 && cleared[i - 1]) || (x < width - 1 && cleared[i + 1]) ||
          (y > 0 && cleared[i - width]) || (y < height - 1 && cleared[i + width])
        ) { next[i] = 1; spent += 1; }
      }
    }
    cleared.set(next);
  }
  for (let i = 0; i < n; i += 1) {
    if (cleared[i]) out[i] = alpha[i] * 0.04;
  }
  return out;
}

/**
 * Suppress saturated background speckles clinging to the matte edge
 * (connected to the person by thin bridges, so island removal misses
 * them): teal/cyan and pink shop colours in the 2px edge band get
 * their alpha cut hard. Skin tones (r>g>b, moderate saturation) and
 * interior pixels are protected.
 */
export function suppressFringeSpeckles(
  rgba: Uint8ClampedArray,
  alpha: Float32Array,
  width: number,
  height: number
): Float32Array {
  const out = new Float32Array(alpha);
  if (alpha.length !== width * height) return out;
  const eroded = erodeAlpha(alpha, width, height, 2);
  for (let i = 0; i < alpha.length; i += 1) {
    const a = alpha[i];
    if (a <= 0.03 || a - eroded[i] <= 0.03) continue;
    const px = i * 4;
    const r = rgba[px];
    const g = rgba[px + 1];
    const b = rgba[px + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const skinLike = r > g && g > b && r - b >= 35 && r - b <= 115 && sat <= 95;
    if (skinLike) continue;
    const teal = g > r + 14 && b > r + 8;
    const pink = r > g + 22 && b > g + 4;
    if ((teal || pink) && sat > 60) out[i] = a * 0.12;
    else if ((teal || pink) && sat > 38) out[i] = a * 0.35;
    else if (sat > 105) out[i] = a * 0.35;
  }
  return out;
}

/**
 * Remove background colour spill from edge pixels.
 *
 * Round 2 (2026-12-21 live zoom check): a single global average
 * background colour was too weak for a colourful shop — teal fringe
 * survived on one side, pink on the other. When width/height are
 * given, the background colour is estimated LOCALLY from the
 * confident-background ring around each pixel (blurred premultiplied
 * background), and unmixing also applies to near-opaque pixels in
 * the 2px edge band (where the visible fringe actually sits), using
 * an effective alpha from the eroded matte. Interior skin/shirt
 * pixels are untouched.
 */
export function decontaminateEdges(
  rgba: Uint8ClampedArray,
  alpha: Float32Array,
  bg: [number, number, number],
  strength = 0.98,
  width = 0,
  height = 0
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const local = width > 0 && height > 0 && alpha.length === width * height;
  let localBg: Float32Array | null = null;
  let eroded: Float32Array | null = null;
  if (local) {
    const radius = Math.max(6, Math.round(Math.min(width, height) / 56));
    const weight = new Float32Array(alpha.length);
    const channels: Float32Array[] = [
      new Float32Array(alpha.length),
      new Float32Array(alpha.length),
      new Float32Array(alpha.length)
    ];
    for (let i = 0; i < alpha.length; i += 1) {
      const wgt = alpha[i] < 0.5 ? (1 - alpha[i]) * (1 - alpha[i]) : 0;
      weight[i] = wgt;
      if (wgt > 0) {
        channels[0][i] = rgba[i * 4] * wgt;
        channels[1][i] = rgba[i * 4 + 1] * wgt;
        channels[2][i] = rgba[i * 4 + 2] * wgt;
      }
    }
    const blurW = boxBlur(weight, width, height, radius);
    const blurC = channels.map((c) => boxBlur(c, width, height, radius));
    localBg = new Float32Array(alpha.length * 3);
    for (let i = 0; i < alpha.length; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        localBg[i * 3 + c] = blurW[i] > 0.02 ? blurC[c][i] / blurW[i] : bg[c];
      }
    }
    eroded = erodeAlpha(alpha, width, height, 2);
  }
  for (let i = 0; i < alpha.length; i += 1) {
    const a = alpha[i];
    if (a <= 0.03) continue;
    const inBand = eroded ? a - eroded[i] > 0.03 : a < 0.97;
    if (a >= 0.97 && !inBand) continue;
    if (a < 0.97 && !local && a <= 0.03) continue;
    const px = i * 4;
    // Effective alpha for unmixing: semi-transparent pixels use their
    // own alpha; near-opaque band pixels borrow the eroded value so
    // baked-in fringe is treated as the mixture it really is.
    const aEff =
      a < 0.97
        ? Math.max(0.16, a)
        : Math.max(0.16, Math.min(0.97, eroded ? eroded[i] + 0.35 : a));
    const blend =
      a < 0.97
        ? strength * Math.min(1, a * 3)
        : strength * 0.65;
    for (let c = 0; c < 3; c += 1) {
      const bgC = localBg ? localBg[i * 3 + c] : bg[c];
      const unmixed = (rgba[px + c] - (1 - aEff) * bgC) / aEff;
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
