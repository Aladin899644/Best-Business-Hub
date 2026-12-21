// NID Card Straightener & Scanner tests: pure math from the real
// nidScannerCore.ts (transpiled in-memory, no browser/network), plus
// wiring checks that the tool is listed, routed and served.
// Synthetic card-like pixels only — no real NID data.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert";

const root = new URL("..", import.meta.url).pathname;
const read = (rel) => readFileSync(root + rel, "utf8");

// Import the real TS core via jiti (already in the dependency tree).
const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url);
const core = await jiti.import("../src/services/nidScannerCore.ts");

let n = 0;
const ok = (cond, msg) => {
  n += 1;
  assert(cond, msg);
};
const near = (a, b, eps, msg) => ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

// --- CR80 / rotation / output size ---
const cr80 = core.cr80Px(300);
ok(cr80.width === 1011 && cr80.height === 638, `CR80 300dpi 1011x638, got ${cr80.width}x${cr80.height}`);
ok(core.normalizeRotation(90) === 90 && core.normalizeRotation(180) === 180, "rotation 90/180");
ok(core.normalizeRotation(270) === 270 && core.normalizeRotation(360) === 0, "rotation 270/360→0");
ok(core.normalizeRotation(-90) === 270, "rotation -90→270");
assert.deepStrictEqual(core.rotatedDimensions(800, 500, 90), { width: 500, height: 800 });
n += 1;
assert.deepStrictEqual(core.rotatedDimensions(800, 500, 180), { width: 800, height: 500 });
n += 1;
assert.deepStrictEqual(core.clampOutputSize({ width: 99999, height: 1 }), { width: 4000, height: 100 });
n += 1;

// --- Default corners / crop ---
// Regression (left-edge clipping): defaults must be the FULL frame. An
// inset default (was 6% corners / 4% crop) silently cropped card edges
// before the user touched a handle — "SAMPLE" rendered as "AMPLE" in
// the A4 preview for a card filling the uploaded photo.
const corners = core.defaultCorners();
assert.deepStrictEqual(corners, [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }
]);
n += 1;
assert.deepStrictEqual(core.defaultCrop(), { x: 0, y: 0, width: 1, height: 1 });
n += 1;
ok(core.isUsableQuad(corners), "default quad usable");
ok(!core.isUsableQuad([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]), "degenerate quad rejected");
const cropPx = core.cropToPixels({ x: 0.1, y: 0.2, width: 0.5, height: 0.5 }, 1000, 800);
assert.deepStrictEqual(cropPx, { x: 100, y: 160, width: 500, height: 400 });
n += 1;
const clamped = core.clampCrop({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 });
ok(clamped.x + clamped.width <= 1.0001 && clamped.y + clamped.height <= 1.0001, "crop clamped inside image");

// --- Homography: skewed quad maps exactly onto the rectangle ---
const srcQuad = [
  { x: 120, y: 80 },
  { x: 880, y: 40 },
  { x: 920, y: 560 },
  { x: 60, y: 620 }
];
const dstRect = [
  { x: 0, y: 0 },
  { x: 1010, y: 0 },
  { x: 1010, y: 637 },
  { x: 0, y: 637 }
];
const h = core.solveHomography(srcQuad, dstRect);
ok(Array.isArray(h) && h.length === 9, "homography solved");
srcQuad.forEach((p, i) => {
  const q = core.applyHomography(h, p);
  near(q.x, dstRect[i].x, 0.01, `corner ${i} x maps to rect`);
  near(q.y, dstRect[i].y, 0.01, `corner ${i} y maps to rect`);
});
ok(core.solveHomography(
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
  dstRect
) === null, "degenerate homography returns null");

// --- Perspective warp on a synthetic card photo ---
// 200x140 "photo": dark table background, bright card quad with a red
// marker at its center-left and blue at center-right.
const W = 200;
const H = 140;
const photo = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i += 1) {
  photo[i * 4] = 40; photo[i * 4 + 1] = 40; photo[i * 4 + 2] = 40; photo[i * 4 + 3] = 255;
}
const quadPx = [
  { x: 30, y: 25 },
  { x: 175, y: 15 },
  { x: 185, y: 120 },
  { x: 20, y: 130 }
];
// Paint the card interior white via inverse check: sample grid inside bbox
// and keep pixels whose barycentric-ish test passes (point-in-quad).
function pointInQuad(px, py, quad) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i, i += 1) {
    const xi = quad[i].x, yi = quad[i].y, xj = quad[j].x, yj = quad[j].y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
for (let y = 0; y < H; y += 1) {
  for (let x = 0; x < W; x += 1) {
    if (!pointInQuad(x, y, quadPx)) continue;
    const idx = (y * W + x) * 4;
    photo[idx] = 245; photo[idx + 1] = 245; photo[idx + 2] = 245;
    if (Math.abs(x - 70) < 8 && Math.abs(y - 70) < 8) { photo[idx] = 230; photo[idx + 1] = 30; photo[idx + 2] = 30; }
    if (Math.abs(x - 140) < 8 && Math.abs(y - 65) < 8) { photo[idx] = 30; photo[idx + 1] = 30; photo[idx + 2] = 230; }
  }
}
const warped = core.warpPerspectivePixels(photo, W, H, quadPx, 160, 100);
ok(warped && warped.length === 160 * 100 * 4, "warp output size");
const pxAt = (buf, w, x, y) => {
  const i = (y * w + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2]];
};
// Corners of the warped card should be card-white, not table-dark.
for (const [cx, cy] of [[4, 4], [155, 4], [155, 95], [4, 95]]) {
  const [r, g, b] = pxAt(warped, 160, cx, cy);
  ok(r > 200 && g > 200 && b > 200, `warped corner ${cx},${cy} is card white, got ${r},${g},${b}`);
}
// Red marker stays left of blue marker after straightening.
let redX = -1;
let blueX = -1;
for (let y = 0; y < 100; y += 1) {
  for (let x = 0; x < 160; x += 1) {
    const [r, , b] = pxAt(warped, 160, x, y);
    if (r > 180 && b < 90 && redX < 0) redX = x;
    if (b > 180 && r < 90 && blueX < 0) blueX = x;
  }
}
ok(redX >= 0 && blueX > redX, `markers ordered after warp (red ${redX}, blue ${blueX})`);
ok(core.warpPerspectivePixels(photo, W, H, quadPx, 1, 100) === null, "tiny output rejected");

// --- Enhance: grayscale, background clean, sharpen, auto levels ---
const base = { ...core.DEFAULT_ENHANCE };
const img = new Uint8ClampedArray([
  200, 210, 205, 255, // light paper background
  120, 40, 40, 255, // saturated red artwork
  90, 90, 90, 255, // gray text
  250, 250, 250, 255
]);
const gray = core.enhancePixels(img, 4, 1, { ...base, grayscale: true });
ok(gray[4] === gray[5] && gray[5] === gray[6], "grayscale equalizes channels");
const cleaned = core.enhancePixels(img, 4, 1, { ...base, cleanBackground: true, cleanStrength: 100 });
ok(cleaned[0] > 235 && cleaned[1] > 235, `background whitened (${cleaned[0]},${cleaned[1]})`);
ok(Math.abs(cleaned[4] - 120) < 25 && cleaned[5] < 70, "saturated artwork preserved by clean");
const bright = core.enhancePixels(img, 4, 1, { ...base, brightness: 150 });
ok(bright[8] > 90, "brightness raises mid gray");
ok(img[0] === 200, "enhance does not mutate input");

// Unsharp mask increases edge contrast on a step edge.
const stepW = 16;
const stepH = 16;
const step = new Uint8ClampedArray(stepW * stepH * 4);
for (let y = 0; y < stepH; y += 1) {
  for (let x = 0; x < stepW; x += 1) {
    const v = x < stepW / 2 ? 90 : 170;
    const i = (y * stepW + x) * 4;
    step[i] = v; step[i + 1] = v; step[i + 2] = v; step[i + 3] = 255;
  }
}
const sharpened = core.enhancePixels(step, stepW, stepH, { ...base, sharpness: 100 });
const leftEdge = sharpened[(8 * stepW + 7) * 4];
const rightEdge = sharpened[(8 * stepW + 8) * 4];
ok(leftEdge < 90 && rightEdge > 170, `unsharp overshoot at edge (${leftEdge} < 90, ${rightEdge} > 170)`);

// --- A4 layout ---
const layout = core.computeA4Layout({
  orientation: "portrait", cardWidthMm: 85.6, marginMm: 12, gapMm: 12, count: 2
});
near(layout.pageMm.widthMm, 210, 0.001, "A4 portrait width");
near(layout.pageMm.heightMm, 297, 0.001, "A4 portrait height");
near(layout.cardMm.widthMm, 85.6, 0.001, "actual CR80 width kept");
near(layout.cardMm.heightMm, 54, 0.01, "actual CR80 height kept");
ok(layout.positions.length === 2, "two card positions");
near(layout.positions[0].xMm, (210 - 85.6) / 2, 0.01, "cards centered horizontally");
near(layout.positions[1].yMm - layout.positions[0].yMm, 54 + 12, 0.01, "gap between front/back");
ok(layout.positions[0].yMm >= 12 && layout.positions[1].yMm + 54 <= 297 - 12 + 0.01, "stack inside margins");
const land = core.computeA4Layout({
  orientation: "landscape", cardWidthMm: 170, marginMm: 12, gapMm: 10, count: 2
});
near(land.pageMm.widthMm, 297, 0.001, "A4 landscape width");
ok(land.cardMm.widthMm <= 297 - 24 + 0.01, "fit-width card clamped to page");
ok(land.positions[1].yMm + land.cardMm.heightMm <= 210 - 12 + 0.5, "landscape stack fits height");
const single = core.computeA4Layout({
  orientation: "portrait", cardWidthMm: 85.6, marginMm: 12, gapMm: 12, count: 1
});
ok(single.positions.length === 1, "front-only layout has one position");

// --- A4 rotation, 2 sets, labels ---
const bbox90 = core.rotatedBBoxMm(85.6, 54, 90);
near(bbox90.widthMm, 54, 0.01, "90deg bbox width swaps");
near(bbox90.heightMm, 85.6, 0.01, "90deg bbox height swaps");
const bbox15 = core.rotatedBBoxMm(85.6, 54, 15);
ok(bbox15.widthMm > 85.6 && bbox15.heightMm > 54, "fine angle grows bbox");
const twoSets = core.computeA4Layout({
  orientation: "portrait", cardWidthMm: 85.6, marginMm: 12, gapMm: 8, count: 2,
  copies: 2, rotationsDeg: [0, 90], labels: true
});
ok(twoSets.placements.length === 4, "2 sets = 4 placements");
ok(twoSets.placements.filter((p) => p.copyIndex === 1).length === 2, "second set present");
for (const p of twoSets.placements) {
  ok(p.xMm >= 12 - 0.01 && p.xMm + p.bboxMm.widthMm <= 210 - 12 + 0.01, "placement inside horizontal margins");
  ok(p.yMm >= 12 - 0.01 && p.yMm + p.bboxMm.heightMm <= 297 - 12 + 0.01, "placement inside vertical margins");
  ok(p.labelYMm !== null && p.labelYMm < p.yMm, "label baseline above card bbox");
  ok(p.labelYMm - 4 >= 12 - 0.01 || p.yMm - 7 >= 12 - 0.01, "label reserve inside margin");
}
for (let i = 0; i < twoSets.placements.length; i += 1) {
  for (let j = i + 1; j < twoSets.placements.length; j += 1) {
    const a = twoSets.placements[i]; const b = twoSets.placements[j];
    const overlap =
      a.xMm < b.xMm + b.bboxMm.widthMm - 0.01 && b.xMm < a.xMm + a.bboxMm.widthMm - 0.01 &&
      a.yMm - 7 < b.yMm + b.bboxMm.heightMm - 0.01 && b.yMm - 7 < a.yMm + a.bboxMm.heightMm - 0.01;
    ok(!overlap, `placements ${i}/${j} (incl label) do not overlap`);
  }
}
const twoLand = core.computeA4Layout({
  orientation: "landscape", cardWidthMm: 85.6, marginMm: 10, gapMm: 6, count: 2,
  copies: 2, rotationsDeg: [0, 0], labels: true
});
ok(twoLand.placements.length === 4 && !twoLand.scaled, "landscape 2 sets fit actual size");
const cramped = core.computeA4Layout({
  orientation: "portrait", cardWidthMm: 170, marginMm: 30, gapMm: 40, count: 2,
  copies: 2, rotationsDeg: [15, -15], labels: true
});
ok(cramped.scaled && cramped.scale < 1, "cramped layout reports scaled");
for (const p of cramped.placements) {
  ok(p.xMm >= 30 - 0.01 && p.xMm + p.bboxMm.widthMm <= 210 - 30 + 0.01, "scaled placement not clipped");
}

// --- Regression: full-frame card edges survive default straighten ---
// Synthetic card filling the whole photo, with distinct edge columns
// (left red, right blue, top green, bottom yellow). Warping with the
// default corners must keep all four edges — no left/right/top/bottom clip.
{
  const fw = 120;
  const fh = 76;
  const full = new Uint8ClampedArray(fw * fh * 4);
  for (let y = 0; y < fh; y += 1) {
    for (let x = 0; x < fw; x += 1) {
      const i = (y * fw + x) * 4;
      full[i] = 240; full[i + 1] = 240; full[i + 2] = 240; full[i + 3] = 255;
      if (x < 3) { full[i] = 230; full[i + 1] = 30; full[i + 2] = 30; }
      if (x >= fw - 3) { full[i] = 30; full[i + 1] = 30; full[i + 2] = 230; }
      if (y < 3) { full[i] = 30; full[i + 1] = 200; full[i + 2] = 30; }
      if (y >= fh - 3) { full[i] = 230; full[i + 1] = 200; full[i + 2] = 30; }
    }
  }
  const quad = core.defaultCorners().map((p) => ({ x: p.x * (fw - 1), y: p.y * (fh - 1) }));
  const out = core.warpPerspectivePixels(full, fw, fh, quad, fw, fh);
  ok(out !== null, "full-frame default warp succeeds");
  const mid = (x, y) => pxAt(out, fw, x, y);
  ok(mid(0, fh >> 1)[0] > 180 && mid(0, fh >> 1)[2] < 90, "left edge column preserved (no left clip)");
  ok(mid(fw - 1, fh >> 1)[2] > 180 && mid(fw - 1, fh >> 1)[0] < 90, "right edge column preserved");
  ok(mid(fw >> 1, 0)[1] > 150 && mid(fw >> 1, 0)[0] < 90, "top edge row preserved");
  ok(mid(fw >> 1, fh - 1)[0] > 180 && mid(fw >> 1, fh - 1)[1] > 150, "bottom edge row preserved");
}

// --- Regression: A4 card+label bounds never clip, any settings ---
// Sweep orientation × size mode × margin × gap × copies × rotations ×
// labels. Every placement bbox (and its label reserve) must sit inside
// the page margins, and placements incl. labels must not overlap. This
// catches the scaled-label-reserve bug (label reserve shrank in the fit
// math but not in placements, pushing scaled layouts past margins).
for (const orientation of ["portrait", "landscape"]) {
  for (const cardWidthMm of [85.6, 170]) {
    for (const marginMm of [0, 5, 12, 21, 30, 40]) {
      for (const gapMm of [0, 3, 12, 40, 60]) {
        for (const copies of [1, 2]) {
          for (const rotationsDeg of [[0, 0], [0, 90], [90, 270], [15, -15], [105, 285]]) {
            for (const labels of [true, false]) {
              const L = core.computeA4Layout({
                orientation, cardWidthMm, marginMm, gapMm, count: 2, copies, rotationsDeg, labels
              });
              const eps = 0.01;
              for (const p of L.placements) {
                const top = labels ? p.yMm - L.labelHeightMm : p.yMm;
                assert(
                  p.xMm >= marginMm - eps &&
                  p.xMm + p.bboxMm.widthMm <= L.pageMm.widthMm - marginMm + eps &&
                  top >= marginMm - eps &&
                  p.yMm + p.bboxMm.heightMm <= L.pageMm.heightMm - marginMm + eps,
                  `A4 clip: ${orientation} w=${cardWidthMm} m=${marginMm} g=${gapMm} copies=${copies} rot=${rotationsDeg} labels=${labels} placement=${JSON.stringify(p)}`
                );
              }
              for (let i = 0; i < L.placements.length; i += 1) {
                for (let j = i + 1; j < L.placements.length; j += 1) {
                  const a = L.placements[i];
                  const b = L.placements[j];
                  const aTop = labels ? a.yMm - L.labelHeightMm : a.yMm;
                  const bTop = labels ? b.yMm - L.labelHeightMm : b.yMm;
                  const overlap =
                    a.xMm < b.xMm + b.bboxMm.widthMm - eps && b.xMm < a.xMm + a.bboxMm.widthMm - eps &&
                    aTop < b.yMm + b.bboxMm.heightMm - eps && bTop < a.yMm + a.bboxMm.heightMm - eps;
                  assert(!overlap, `A4 overlap: ${orientation} copies=${copies} rot=${rotationsDeg} ${i}/${j}`);
                }
              }
              n += 1;
            }
          }
        }
      }
    }
  }
}

// --- Wiring: tool listed, module routed + served, privacy copy present ---
const toolsSrc = read("src/data/tools.ts");
const storeSrc = read("src/store/workspaceStore.ts");
const shellSrc = read("src/app/WorkspaceShell.tsx");
const typesSrc = read("src/types/index.ts");
const serverSrc = read("server.js");
const moduleSrc = read("src/modules/NidScanner/NidScannerModule.tsx");
ok(toolsSrc.includes('id: "nid-card-scanner"'), "tool entry exists");
ok(toolsSrc.includes("NID Card Straightener & Scanner"), "tool title present");
ok(toolsSrc.includes('targetModule: "nid-scanner"'), "tool targets nid-scanner module");
ok(/keywords: \[[^\]]*"scanner"[^\]]*"straightener"/.test(toolsSrc), "search keywords scanner/straightener");
ok(typesSrc.includes('"nid-scanner"'), "ModuleId includes nid-scanner");
ok(storeSrc.includes('"nid-scanner": "/nid-scanner"'), "store path /nid-scanner");
ok(shellSrc.includes('case "nid-scanner":'), "shell renders nid-scanner");
ok(serverSrc.includes('"/nid-scanner"'), "server serves /nid-scanner deep link");
ok(moduleSrc.includes("ছবি ব্রাউজারেই থাকে, সার্ভারে যায় না"), "privacy note in UI");
ok(moduleSrc.includes("অফিশিয়াল NID তৈরি নয়"), "not-official disclaimer in UI");
ok(moduleSrc.includes("warpPerspectivePixels"), "module uses perspective warp");
ok(moduleSrc.includes("exportSheetAsPDF"), "module exports A4 PDF");
ok(moduleSrc.includes("এক পেজে সেট সংখ্যা"), "copies-per-page control in UI");
ok(moduleSrc.includes("মনমতো সূক্ষ্ম ঘূর্ণন"), "fine rotation slider in UI");
ok(moduleSrc.includes("A4-এ ঘোরান"), "per-side A4 rotation controls in UI");
ok(!moduleSrc.includes("fetch("), "module makes no network calls (client-side only)");

console.log(`nid-scanner: ${n} checks passed`);
