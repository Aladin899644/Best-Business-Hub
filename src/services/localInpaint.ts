// Local inpaint approximation: iterative diffusion fill of masked
// pixels from their unmasked neighbours. Free/offline fallback for
// the Cleanup tool; clearly weaker than the server AI engine.

export function localInpaint(
  imageData: ImageData,
  mask: Uint8Array,
  iterations = 400
): ImageData {
  const { width: w, height: h, data } = imageData;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const known = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) known[i] = mask[i] ? 0 : 1;
  // Seed masked pixels with nearest known colour via repeated passes,
  // then smooth with diffusion iterations.
  for (let pass = 0; pass < iterations; pass += 1) {
    let changed = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (known[i] && pass > 0) continue;
        let r = 0, g = 0, b = 0, n = 0;
        const neighbours = [
          x > 0 ? i - 1 : -1,
          x < w - 1 ? i + 1 : -1,
          y > 0 ? i - w : -1,
          y < h - 1 ? i + w : -1
        ];
        for (const j of neighbours) {
          if (j >= 0 && known[j]) {
            r += out.data[j * 4];
            g += out.data[j * 4 + 1];
            b += out.data[j * 4 + 2];
            n += 1;
          }
        }
        if (n > 0) {
          out.data[i * 4] = r / n;
          out.data[i * 4 + 1] = g / n;
          out.data[i * 4 + 2] = b / n;
          out.data[i * 4 + 3] = 255;
          if (!known[i]) { known[i] = 1; changed += 1; }
        }
      }
    }
    if (changed === 0 && pass > 8) break;
  }
  return out;
}
