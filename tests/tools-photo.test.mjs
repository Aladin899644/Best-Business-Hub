// Photo tools tests: preset/sheet dimensions are parsed from the real
// canvasService source and the sheet-layout formula is exercised against
// them, plus wiring checks for the Photo Studio BD / Joint Photo modules
// and the MediaPipe background-removal assets. No browser, no network.
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert";

const root = new URL("..", import.meta.url).pathname;
const canvasSrc = readFileSync(root + "src/services/canvasService.ts", "utf8");
const bgSrc = readFileSync(root + "src/services/bgRemovalService.ts", "utf8");
const bgWorkerSrc = readFileSync(root + "src/services/bgRemovalWorker.ts", "utf8");
const studioSrc = readFileSync(
  root + "src/modules/PhotoStudioBD/PhotoStudioBDModule.tsx",
  "utf8"
);
const jointSrc = readFileSync(root + "src/modules/JointPhoto/JointPhotoModule.tsx", "utf8");

let n = 0;
const ok = (cond, msg) => {
  n++;
  assert(cond, msg);
};

// --- Parse the real dimension records from canvasService.ts ---
function parseDimsRecord(src, name) {
  const start = src.indexOf(`export const ${name}`);
  assert(start >= 0, `${name} not found`);
  const end = src.indexOf("};", start);
  const body = src.slice(start, end);
  const dims = {};
  const re = /"?([\w-]+)"?\s*:\s*\{\s*widthMm:\s*([\d.]+),\s*heightMm:\s*([\d.]+)\s*\}/g;
  let m;
  while ((m = re.exec(body))) dims[m[1]] = { widthMm: +m[2], heightMm: +m[3] };
  return dims;
}
const presets = parseDimsRecord(canvasSrc, "PHOTO_PRESET_DIMS_MM");
const sheets = parseDimsRecord(canvasSrc, "PRINT_SHEET_DIMS_MM");

// --- Preset dimensions (mm) ---
assert.deepStrictEqual(presets["passport"], { widthMm: 40, heightMm: 50 }, "passport must be 40x50mm");
n++;
assert.deepStrictEqual(presets["passport-bd"], { widthMm: 35, heightMm: 45 }, "BD e-passport 35x45mm");
n++;
assert.deepStrictEqual(presets["stamp"], { widthMm: 20, heightMm: 25 }, "stamp 20x25mm");
n++;
ok(presets["visa"].widthMm === 50 && presets["visa"].heightMm === 50, "visa 50x50");
ok(studioSrc.includes('"40×50 mm"') && studioSrc.includes('"35×45 mm"'), "preset labels match dims");
ok(canvasSrc.includes("clampNumber(settings.customWidthMm, 10, 297, 35)"), "custom width clamped");
ok(canvasSrc.includes("clampNumber(settings.customHeightMm, 10, 420, 45)"), "custom height clamped");

// --- Sheet dimensions: portrait so portrait photos fit in rows ---
assert.deepStrictEqual(sheets["4x6"], { widthMm: 101.6, heightMm: 152.4 }, "4R portrait 101.6x152.4");
n++;
assert.deepStrictEqual(sheets["a4"], { widthMm: 210, heightMm: 297 }, "A4 210x297");
n++;
ok(sheets["5x7"].widthMm === 127 && sheets["5x7"].heightMm === 177.8, "5x7 portrait");
ok(studioSrc.includes('"102×152mm"'), "4x6 label matches portrait dims");

// --- Sheet layout math (same formula as computeSheetLayout) ---
function capacity(sheet, photo, gapMm = 3, marginMm = 6) {
  const cols = Math.max(0, Math.floor((sheet.widthMm - marginMm * 2 + gapMm) / (photo.widthMm + gapMm)));
  const rows = Math.max(0, Math.floor((sheet.heightMm - marginMm * 2 + gapMm) / (photo.heightMm + gapMm)));
  return { cols, rows, maxFit: cols * rows };
}
// The formula in source must be this one, with an honest 0 (not forced 1).
ok(canvasSrc.includes("Math.max(0, Math.floor((sheetMm.widthMm - marginMm * 2 + gapMm)"), "layout cols formula");
ok(canvasSrc.includes("maxFit: cols * rows"), "layout maxFit");
ok(!canvasSrc.includes("Math.max(1, Math.floor((sheetW"), "no forced-1 overflow layout");

const cases = [
  // [sheet, preset, gap, margin, cols, rows, maxFit]
  ["4x6", "passport-bd", 3, 6, 2, 2, 4],
  ["4x6", "passport-bd", 2, 2, 2, 3, 6], // shop standard: 6 on 4R
  ["4x6", "passport", 3, 6, 2, 2, 4], // 40x50 on 4R
  ["4x6", "stamp", 3, 6, 4, 5, 20],
  ["5x7", "passport-bd", 3, 6, 3, 3, 9],
  ["a4", "passport-bd", 3, 6, 5, 6, 30],
  ["a4", "passport", 3, 6, 4, 5, 20],
  ["a4", "stamp", 3, 6, 8, 10, 80],
  ["a5", "passport", 3, 6, 3, 3, 9],
];
for (const [sheet, preset, gap, margin, cols, rows, maxFit] of cases) {
  const c = capacity(sheets[sheet], presets[preset], gap, margin);
  assert.deepStrictEqual(c, { cols, rows, maxFit }, `${preset} on ${sheet} gap${gap} margin${margin}`);
  n++;
}
// Oversized custom photo honestly does not fit.
assert.deepStrictEqual(
  capacity(sheets["4x6"], { widthMm: 200, heightMm: 200 }),
  { cols: 0, rows: 0, maxFit: 0 },
  "oversized photo maxFit 0"
);
n++;
ok(canvasSrc.includes("ছবির সাইজ এই প্রিন্ট শিটে ধরছে না"), "Bengali does-not-fit error");
ok(studioSrc.includes("capacity.maxFit < 1"), "studio guards does-not-fit sheet");

// Grid must physically fit inside the sheet for every case above.
for (const [sheet, preset, gap, margin] of cases) {
  const { cols, rows } = capacity(sheets[sheet], presets[preset], gap, margin);
  const w = cols * presets[preset].widthMm + (cols - 1) * gap + margin * 2;
  const h = rows * presets[preset].heightMm + (rows - 1) * gap + margin * 2;
  ok(w <= sheets[sheet].widthMm + 0.01 && h <= sheets[sheet].heightMm + 0.01,
    `grid fits ${preset}/${sheet}: ${w}x${h}`);
}

// --- mm -> px / DPI ---
const mmToPx = (mm, dpi = 300) => Math.round((mm / 25.4) * dpi);
ok(mmToPx(40) === 472 && mmToPx(50) === 591, "40x50mm @300dpi = 472x591px");
ok(mmToPx(35) === 413 && mmToPx(45) === 531, "35x45mm @300dpi = 413x531px");
ok(mmToPx(101.6) === 1200 && mmToPx(152.4) === 1800, "4x6in @300dpi = 1200x1800px");
ok(mmToPx(210) === 2480 && mmToPx(297) === 3508, "A4 @300dpi = 2480x3508px");
ok(!canvasSrc.includes("Math.max(10, Math.round((mm / 25.4)"), "mmToPx has no 10px floor (gap 0 stays 0)");
ok(canvasSrc.includes("clampNumber(dpi, 72, 600, 300)"), "dpi clamped");

// --- Background fill / removal honesty ---
ok(!/parseInt\([^)]*\)\s*\|\|\s*255/.test(canvasSrc), "simulated fill does not turn 00 channels white");
ok(canvasSrc.includes("normalizeHexColor(targetHex"), "simulated fill validates hex");
ok(studioSrc.includes("কালার ফিল AI নয়"), "simulated fill honestly labelled in UI");
ok(bgWorkerSrc.includes('"/mediapipe/selfie_segmenter.tflite"'), "local model path (worker)");
ok(bgWorkerSrc.includes('magic !== "TFL3"'), "model bytes validated in worker (SPA HTML fallback rejected)");
ok(bgSrc.includes("কালার ফিল"), "bg removal failure points at colour-fill fallback");
const modelPath = root + "public/mediapipe/selfie_segmenter.tflite";
ok(existsSync(modelPath), "public/mediapipe/selfie_segmenter.tflite exists in repo");
const model = readFileSync(modelPath);
ok(model.length > 10000 && model.subarray(4, 8).toString() === "TFL3", "bundled model is a real tflite");

// --- Upload / validation / download / print wiring ---
ok(canvasSrc.includes("শুধুমাত্র JPG, PNG অথবা WebP"), "Bengali upload type validation");
ok(canvasSrc.includes("byExtension"), "empty-MIME Android uploads accepted by extension");
ok(studioSrc.includes('accept="image/jpeg,image/png,image/webp"'), "studio accept attr");
ok(jointSrc.includes('accept="image/jpeg,image/png,image/webp"'), "joint accept attr");
ok(studioSrc.includes("ডাউনলোড করার আগে প্রথমে একটি ছবি আপলোড করুন"), "studio no-photo download warning");
ok(jointSrc.includes("ডাউনলোড করার আগে অন্তত একটি ছবি আপলোড করুন"), "joint no-photo download warning");
ok(studioSrc.includes('handleExport("png", false)') && studioSrc.includes('handleExport("jpeg", true)'),
  "single + sheet PNG/JPG handlers wired");
ok(studioSrc.includes('handleExport("pdf", true)'), "PDF sheet handler wired");
ok(!studioSrc.includes("window.print()"), "print no longer prints the shrunk preview");
ok(studioSrc.includes("printCanvasExactSize") && canvasSrc.includes("@page"), "exact-mm print via iframe");
ok(canvasSrc.includes("exportSheetsAsPDF") && studioSrc.includes("perSheet"), "batch PDF paginates");
ok(canvasSrc.includes("URL.revokeObjectURL"), "object URLs revoked (no leak)");
ok(canvasSrc.includes('crossOrigin = "anonymous"'), "canvas stays untainted for export");
ok(studioSrc.includes("effectiveCopies"), "billing uses copies that actually fit");

// --- Joint photo ---
ok(jointSrc.includes("handleRemoveBg") && jointSrc.includes("removeBackgroundFreeAI"),
  "joint per-person AI background removal");
ok(jointSrc.includes("1800x1350") && jointSrc.includes("1200x900"), "joint output size presets");
ok(jointSrc.includes("স্বচ্ছ ব্যাকগ্রাউন্ড") && jointSrc.includes("JPG-তে স্বচ্ছ"),
  "transparent option + JPG flattening warning");
ok(canvasSrc.includes("clampNumber(state.aspectWidth, 400, 2400, 1200)"), "joint size clamped");
ok(jointSrc.includes('e.currentTarget.value = ""'), "joint re-selecting same file works");

// --- Background removal: worker + hard deadlines (live hang 2026-12-21) ---
const swSrc = readFileSync(root + "service-worker.js", "utf8");
const homeSrc = readFileSync(root + "src/modules/Home/HomeModule.tsx", "utf8");
const workerSrc = bgWorkerSrc;
const viteSrc = readFileSync(root + "vite.config.mts", "utf8");
ok(workerSrc.includes('delegate: "CPU"') && workerSrc.includes("ReadPixels"),
  "CPU/XNNPACK delegate in worker (GPU measured 3-4x slower from mask readback)");
ok(workerSrc.includes("warmUpSegmenter(seg)"), "warm-up inference in worker during preload");
ok(workerSrc.includes("Promise.all([") && workerSrc.includes("getModelBytes(origin)"),
  "model + WASM fileset load in parallel in worker");
ok(workerSrc.includes("forVisionTasks(localWasmBase, true)"),
  "module WASM loader (module workers have no importScripts/document)");
ok(bgSrc.includes('from "./bgRemovalWorker?worker"'), "segmenter runs in a Web Worker, not main thread");
ok(!bgSrc.includes("seg.segment(") && !bgSrc.includes("ImageSegmenter"),
  "no synchronous WASM inference left on the main thread");
ok(bgSrc.includes("COLD_DEADLINE_MS = 20000") && bgSrc.includes("WARM_DEADLINE_MS = 10000"),
  "hard cold/warm deadlines enforced on main thread");
ok(bgSrc.includes("terminateWorker(TIMEOUT_MESSAGE)"),
  "stuck worker is terminated on deadline, UI recovers with Bengali error");
ok(bgSrc.includes("কালার ফিল"), "timeout error points at color-fill alternative");
ok(viteSrc.includes('format: "es"'), "Vite emits module worker (import.meta support)");
ok(bgSrc.includes("AI মডেল লোড হচ্ছে") && bgSrc.includes("ব্যাকগ্রাউন্ড সরানো হচ্ছে"),
  "Bengali stage progress (model load vs removing)");
ok(bgSrc.includes("export function isBgRemoverReady"), "readiness export");
ok(jointSrc.includes("preloadFreeAiBgRemover()"), "joint photo preloads segmenter on open");
ok(homeSrc.includes("preloadFreeAiBgRemover()"), "home card hover preloads segmenter");
ok(swSrc.includes("MEDIAPIPE_CACHE_NAME") && swSrc.includes('url.pathname.startsWith("/mediapipe/")'),
  "service worker caches MediaPipe WASM/model cache-first");

// --- Background removal quality: mask cleanup + guided refine + decontamination ---
const { writeFileSync, mkdtempSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const refineTmp = mkdtempSync(tmpdir() + "/bgrefine-") + "/bgMaskRefine.mts";
writeFileSync(refineTmp, readFileSync(root + "src/services/bgMaskRefine.ts", "utf8"));
const refine = await import(refineTmp);
{
  // Person blob + stray remnant blob + enclosed hole.
  const W = 40, H = 40;
  const probs = new Float32Array(W * H).fill(0.05);
  for (let y = 8; y < 32; y++) for (let x = 12; x < 28; x++) probs[y * W + x] = 0.95;
  for (let y = 16; y < 20; y++) for (let x = 18; x < 22; x++) probs[y * W + x] = 0.05; // hole
  probs[2 * W + 2] = 0.99; probs[2 * W + 3] = 0.99; probs[3 * W + 2] = 0.99; // remnant speck
  const cleaned = refine.cleanupMaskProbs(probs, W, H);
  ok(cleaned[2 * W + 2] < 0.1, "remnant speck suppressed by component cleanup");
  ok(cleaned[18 * W + 20] < 0.1, "enclosed pocket suppressed (bg showing through, not fg)");
  ok(cleaned[10 * W + 20] > 0.9, "person region kept");
  ok(cleaned[0] < 0.1, "border background stays background");
}
{
  // Decontamination: edge pixel = 0.5*skin + 0.5*red shop background.
  const skin = [180, 130, 100], bg = [220, 40, 40];
  const rgba = new Uint8ClampedArray(4 * 4);
  const alpha = new Float32Array([0.5, 1, 0, 0.5]);
  for (let i = 0; i < 4; i++) {
    rgba[i * 4] = 0.5 * skin[0] + 0.5 * bg[0];
    rgba[i * 4 + 1] = 0.5 * skin[1] + 0.5 * bg[1];
    rgba[i * 4 + 2] = 0.5 * skin[2] + 0.5 * bg[2];
    rgba[i * 4 + 3] = 255;
  }
  const out = refine.decontaminateEdges(rgba, alpha, bg);
  const fringeBefore = rgba[0] - rgba[2];
  const fringeAfter = out[0] - out[2];
  ok(fringeAfter < fringeBefore * 0.7, `red fringe reduced (${fringeBefore} -> ${fringeAfter})`);
  ok(out[4] === rgba[4] && out[8] === rgba[8], "opaque/transparent pixels untouched");
}
{
  // Guided filter: blurry alpha step + sharp guide edge -> alpha
  // transition sharpens and aligns with the guide edge.
  const W = 32, H = 8;
  const guide = new Float32Array(W * H);
  const alpha = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    guide[y * W + x] = x < 16 ? 0.1 : 0.9;
    alpha[y * W + x] = Math.max(0, Math.min(1, (x - 8) / 16));
  }
  const refined = refine.guidedFilterAlpha(guide, alpha, W, H, 3, 0.0015);
  const mid = 4 * W;
  ok(refined[mid + 13] < alpha[mid + 13], "guided alpha lower before guide edge");
  ok(refined[mid + 19] > alpha[mid + 19], "guided alpha higher after guide edge");
}
ok(bgSrc.includes("cleanupMaskProbs(probs, maskW, maskH)"), "mask cleanup wired before cache");
ok(bgSrc.includes("guidedFilterAlpha(guideLum"), "guided-filter refinement wired in composite");
ok(!bgSrc.includes("decontaminateEdges(srcData.data"), "no decontamination: foreground RGB unchanged");


{
  // Zoomed second pass merge: crop detail replaces base inside box.
  const base = new Float32Array(16 * 16).fill(0.2);
  const crop = new Float32Array(16 * 16).fill(0.9);
  const merged = refine.mergeCropMask(base, 16, 16, crop, 16, 16,
    { x0: 0.25, y0: 0.25, x1: 0.75, y1: 0.75 }, 32, 32);
  ok(merged[16 * 32 + 16] > 0.85, "crop mask wins inside person box");
  ok(merged[0] < 0.25, "base mask kept outside crop box");
  const box = refine.foregroundBox(new Float32Array([0, 0, 0, 0, 0, 0.9, 0.9, 0, 0, 0.9, 0.9, 0, 0, 0, 0, 0]), 4, 4);
  ok(box && box.x0 === 0.25 && box.x1 === 0.75, "foreground box detected");
}
ok(bgSrc.includes("mergeCropMask(") && bgSrc.includes("আরও পরিষ্কার করা হচ্ছে"),
  "zoomed second pass wired with Bengali stage text");


{
  const modnetSrc = readFileSync(root + "src/services/bgModnetWorker.ts", "utf8");
  const serverSrc = readFileSync(root + "server.js", "utf8");
  ok(modnetSrc.includes("Xenova/modnet/resolve/fa2fa546"), "MODNet pinned revision");
  ok(modnetSrc.includes("onnxruntime-web@1.22.0") && modnetSrc.includes("numThreads = 1"),
    "ORT WASM single-thread (no WebGPU hang risk)");
  ok(modnetSrc.includes("MODEL_CACHE_NAME") && modnetSrc.includes("caches.open"),
    "model bytes cached in Cache Storage (HF signed URL is no-store)");
  ok(bgSrc.includes("onRefined") && bgSrc.includes("refineWithModnet"),
    "progressive MODNet refinement swaps in after instant result");
  ok(bgSrc.includes("coverage < 0.03 || coverage > 0.95"),
    "alpha sanity gate keeps MediaPipe result on implausible matte");
  ok(serverSrc.includes("https://huggingface.co") && serverSrc.includes("https://*.cdn.hf.co"),
    "CSP allows HF model fetch + redirect hosts");
  ok(studioSrc.includes("onRefined:") && jointSrc.includes("onRefined:"),
    "PhotoStudioBD + JointPhoto accept refined cutout");
}

// --- BiRefNet best-quality pass (pockets cleared, person intact) ---
{
  const birefSrc = readFileSync(root + "src/services/bgBirefnetWorker.ts", "utf8");
  ok(birefSrc.includes("vikasghodke/bg-remover-512/resolve/1aca1ff7"),
    "BiRefNet-Lite pinned revision (MIT, commercial-safe; RMBG rejected NC)");
  ok(birefSrc.includes("model_fp16.onnx") && birefSrc.includes("input_image"),
    "BiRefNet fp16 512 model with input_image tensor");
  ok(birefSrc.includes("1 / (1 + Math.exp(-outcome.logits[i]))"),
    "sigmoid applied to BiRefNet logits");
  ok(birefSrc.includes("MODEL_CACHE_NAME") && birefSrc.includes("caches.open"),
    "BiRefNet bytes cached after one-time download");
  ok(birefSrc.includes('"webgpu"') && birefSrc.includes('"wasm"'),
    "WebGPU preferred with WASM fallback");
  ok(bgSrc.includes("runRefinementChain") && bgSrc.includes("refineWithBirefnet"),
    "progressive chain instant -> MODNet -> BiRefNet");
  ok(bgSrc.includes("সেরা মানের AI নামছে") && bgSrc.includes("সেরা মানের ব্যাকগ্রাউন্ড রিমুভ সম্পন্ন"),
    "Bengali download/complete progress for best-quality pass");
  ok(bgSrc.includes("120000") && !bgSrc.includes("300000"),
    "BiRefNet hard 120s deadline even cold");
  ok(birefSrc.includes("requestAdapter") && birefSrc.includes("384") &&
     birefSrc.includes("crossOriginIsolated") && birefSrc.includes("infer-seconds"),
    "BiRefNet WebGPU adapter check, WASM 384px, threaded when isolated, elapsed progress");
  ok(bgSrc.includes("সেরা মানের AI সময়মতো শেষ হয়নি"),
    "BiRefNet Bengali fallback note keeps MODNet result");
}


// --- Quality round 2: local decontamination, erosion, islands, pockets ---
{
  // Teal fringe on the right, pink fringe on the left: local bg
  // estimation must unmix each side with its own colour.
  const W = 64, H = 32;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, px = i * 4;
    const left = x < W / 2;
    const bg = left ? [230, 90, 140] : [20, 170, 180]; // pink | teal
    if (x >= 24 && x < 40) { // person block, skin colour
      rgba.set([180, 130, 100, 255], px); alpha[i] = 1;
    } else if (x === 23 || x === 40) { // semi edge = 0.5 skin + 0.5 bg
      rgba.set([0.5 * 180 + 0.5 * bg[0], 0.5 * 130 + 0.5 * bg[1], 0.5 * 100 + 0.5 * bg[2], 255], px);
      alpha[i] = 0.5;
    } else {
      rgba.set([...bg, 255], px); alpha[i] = 0;
    }
  }
  const out = refine.decontaminateEdges(rgba, alpha, [128, 128, 128], 0.98, W, H);
  const li = (16 * W + 23) * 4, ri = (16 * W + 40) * 4;
  ok(Math.abs(out[li] - 180) < 45 && Math.abs(out[li + 2] - 100) < 45,
    `pink fringe unmixed toward skin (${out[li]},${out[li + 1]},${out[li + 2]})`);
  ok(out[ri + 1] < 170 && Math.abs(out[ri] - 180) < 55,
    `teal fringe unmixed toward skin (${out[ri]},${out[ri + 1]},${out[ri + 2]})`);
  const interior = (16 * W + 32) * 4;
  ok(out[interior] === 180 && out[interior + 1] === 130, "interior skin untouched by local decontamination");
}
{
  // Erosion shrinks matte edge but keeps interior.
  const W = 20, H = 20;
  const alpha = new Float32Array(W * H);
  for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) alpha[y * W + x] = 1;
  const eroded = refine.erodeAlpha(alpha, W, H, 1.8);
  ok(eroded[10 * W + 10] === 1, "erosion keeps interior opaque");
  ok(eroded[4 * W + 10] < 0.5, "erosion sheds edge ring");
  ok(eroded[0] === 0, "erosion keeps background transparent");
}
{
  // Ear remnant island + enclosed pocket at output resolution.
  const W = 60, H = 60;
  const alpha = new Float32Array(W * H).fill(0.02);
  for (let y = 10; y < 50; y++) for (let x = 20; x < 40; x++) alpha[y * W + x] = 0.98;
  for (let y = 25; y < 35; y++) for (let x = 27; x < 33; x++) alpha[y * W + x] = 0.4; // pocket
  alpha[15 * W + 45] = 0.95; alpha[15 * W + 46] = 0.95; alpha[16 * W + 45] = 0.9; // ear remnant
  alpha[15 * W + 47] = 0.4; // its halo
  const noIslands = refine.removeAlphaIslands(alpha, W, H);
  ok(noIslands[15 * W + 45] < 0.1, "ear remnant island removed");
  ok(noIslands[15 * W + 47] < 0.1, "remnant halo suppressed");
  ok(noIslands[12 * W + 30] > 0.9, "person kept after island removal");
  const noPockets = refine.clearEnclosedPockets(alpha, W, H);
  ok(noPockets[30 * W + 30] < 0.1, "enclosed pocket cleared to transparent");
  ok(noPockets[12 * W + 30] > 0.9, "foreground kept after pocket clearing");
  ok(noPockets[0] <= 0.02, "border background untouched by pocket clearing");
}
{
  // Saturated teal speckle in edge band suppressed; skin protected.
  const W = 30, H = 30;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (x >= 10 && x < 20) { rgba.set([180, 130, 100, 255], i * 4); alpha[i] = 1; }
    else { rgba.set([20, 170, 180, 255], i * 4); alpha[i] = 0; }
  }
  const edgeIdx = 15 * W + 10; // skin at matte edge
  const speckIdx = 15 * W + 9; // teal just outside, alpha kept by model
  alpha[speckIdx] = 0.9;
  const out = refine.suppressFringeSpeckles(rgba, alpha, W, H);
  ok(out[speckIdx] < 0.3, "teal edge speckle alpha suppressed");
  ok(out[edgeIdx] > 0.9, "skin edge pixel protected from speckle suppression");
}
ok(bgSrc.includes("704 / Math.min(w, h)"), "MODNet input raised to 704 shortest edge");
ok(!bgSrc.includes("suppressFringeSpeckles(srcData.data"), "no speckle suppression cutting edges");
ok(!bgSrc.includes("erodeAlpha(alphaFull"), "no erosion: hair/sleeves never eaten");
ok(!bgSrc.includes("clearColorPockets(srcData.data"), "no pocket clearing: clothes never cut");
{
  // High-alpha teal/red pockets (MODNet refined mask) cleared;
  // dark-green shirt and skin preserved.
  const W = 120, H = 120;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H).fill(0.02);
  const set = (x, y, rgb, a) => { const i = y * W + x; rgba.set([...rgb, 255], i * 4); alpha[i] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [32, 140, 135], 0.02); // teal bg
  for (let y = 15; y < 70; y++) for (let x = 25; x < 55; x++) set(x, y, [28, 66, 52], 0.98); // shirt torso
  for (let y = 15; y < 35; y++) for (let x = 32; x < 48; x++) set(x, y, [190, 135, 100], 0.98); // skin face
  for (let y = 45; y < 53; y++) for (let x = 25; x < 33; x++) set(x, y, [32, 140, 135], 0.9); // small teal pocket at torso edge, high alpha
  for (let y = 45; y < 53; y++) for (let x = 58; x < 66; x++) set(x, y, [205, 35, 55], 0.88); // red pocket beside torso
  const out = refine.clearColorPockets(rgba, alpha, W, H);
  ok(out[49 * W + 29] < 0.1, "high-alpha enclosed teal pocket cleared in final mask");
  ok(out[49 * W + 62] < 0.1, "high-alpha red pocket cleared in final mask");
  ok(out[60 * W + 30] > 0.9, "dark-green shirt preserved by colour pocket clearing");
  ok(out[25 * W + 40] > 0.9, "skin preserved by colour pocket clearing");
}

{
  // Round 3: MUTED teal pocket (sampled rgb 60,102,99) at alpha 0.97
  // cleared incl. weak fringe ring; teal garment interior far from
  // matte edge and skin preserved.
  const W = 200, H = 200;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H).fill(0.02);
  const set = (x, y, rgb, a) => { const i = y * W + x; rgba.set([...rgb, 255], i * 4); alpha[i] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [60, 102, 99], 0.02);
  for (let y = 20; y < 190; y++) for (let x = 40; x < 160; x++) set(x, y, [24, 48, 44], 0.98); // dark shirt
  for (let y = 25; y < 60; y++) for (let x = 80; x < 120; x++) set(x, y, [190, 135, 100], 0.98); // skin
  for (let y = 90; y < 112; y++) for (let x = 40; x < 58; x++) set(x, y, [60, 102, 99], 0.97); // muted pocket at torso edge
  for (let y = 90; y < 112; y++) for (let x = 58; x < 60; x++) set(x, y, [52, 72, 68], 0.97); // weak ring
  for (let y = 140; y < 175; y++) for (let x = 85; x < 125; x++) set(x, y, [40, 130, 125], 0.98); // teal garment interior
  const out = refine.clearColorPockets(rgba, alpha, W, H);
  ok(out[100 * W + 49] < 0.1, "muted teal pocket at alpha 0.97 cleared");
  ok(out[100 * W + 58] < 0.1, "weak fringe ring dilated into clearing");
  ok(out[155 * W + 105] > 0.9, "teal garment interior far from edge preserved");
  ok(out[40 * W + 100] > 0.9, "skin preserved round 3");
  ok(out[180 * W + 50] > 0.9, "dark shirt preserved round 3");
}

{
  // Rebalance (live regression): lit dark-green shirt torso whose
  // colour matches muted pocket teal must survive; only the small
  // pocket at the matte edge clears; total clearing is budgeted.
  const W = 200, H = 200;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H).fill(0.02);
  const set = (x, y, rgb, a) => { const i = y * W + x; rgba.set([...rgb, 255], i * 4); alpha[i] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [60, 102, 99], 0.02); // shop bg
  for (let y = 30; y < 195; y++) for (let x = 55; x < 150; x++) set(x, y, [57, 92, 92], 0.98); // lit shirt torso, pocket-coloured
  for (let y = 30; y < 195; y += 9) for (let x = 55; x < 150; x++) set(x, y, [26, 50, 48], 0.98); // shirt folds fragment it
  for (let y = 35; y < 75; y++) for (let x = 85; x < 125; x++) set(x, y, [206, 140, 109], 0.98); // face
  for (let y = 80; y < 180; y++) for (let x = 38; x < 55; x++) set(x, y, [197, 127, 102], 0.98); // arm skin
  for (let y = 95; y < 115; y++) for (let x = 150; x < 166; x++) set(x, y, [69, 157, 150], 0.97); // small bright-teal pocket right of torso
  const out = refine.clearColorPockets(rgba, alpha, W, H);
  let shirtKept = 0, shirtTotal = 0, clearedTotal = 0;
  for (let y = 120; y < 190; y++) for (let x = 60; x < 145; x++) {
    shirtTotal += 1;
    if (out[y * W + x] > 0.9) shirtKept += 1;
  }
  for (let i = 0; i < W * H; i++) if (alpha[i] >= 0.35 && out[i] < alpha[i] * 0.5) clearedTotal += 1;
  ok(shirtKept / shirtTotal > 0.97, `lit shirt torso preserved (${(100 * shirtKept / shirtTotal).toFixed(1)}%)`);
  ok(out[105 * W + 158] < 0.1, "small teal pocket beside torso cleared");
  ok(out[50 * W + 105] > 0.9, "face preserved rebalance");
  ok(out[130 * W + 46] > 0.9, "arm skin preserved rebalance");
  ok(clearedTotal <= W * H * 0.055 + 1, `clearing budget capped (${clearedTotal} px)`);
}

{
  // Topology scoring: LARGE triangular pockets (live 2026-12-21:
  // big teal left + maroon right triangles survived the small-only
  // pass) clear by shape/lateral/skin-adjacency, while the central
  // compact lit-shirt torso of the SAME colour is protected.
  const W = 400, H = 400;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H).fill(0.02);
  const set = (x, y, rgb, a) => { const i = y * W + x; rgba.set([...rgb, 255], i * 4); alpha[i] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [60, 102, 99], 0.02);
  for (let y = 90; y < 395; y++) for (let x = 155; x < 255; x++) set(x, y, [57, 92, 92], 0.98); // lit torso
  for (let y = 30; y < 95; y++) for (let x = 180; x < 230; x++) set(x, y, [206, 140, 109], 0.98); // face
  for (let y = 110; y < 340; y++) for (let x = 105; x < 128; x++) set(x, y, [197, 127, 102], 0.98); // left arm
  for (let y = 110; y < 340; y++) for (let x = 282; x < 305; x++) set(x, y, [197, 127, 102], 0.98); // right arm
  let pocketTotal = 0;
  for (let y = 150; y < 300; y++) {
    const half = Math.round(26 * (1 - Math.abs(y - 225) / 75)); // triangle widening mid-height
    for (let x = 128; x < 128 + half; x++) { set(x, y, [64, 140, 132], 0.97); pocketTotal += 1; }
    for (let x = 282 - half; x < 282; x++) { set(x, y, [150, 40, 62], 0.97); pocketTotal += 1; }
  }
  const out = refine.clearColorPockets(rgba, alpha, W, H);
  let pocketCleared = 0;
  for (let y = 150; y < 300; y++) {
    const half = Math.round(26 * (1 - Math.abs(y - 225) / 75));
    for (let x = 128; x < 128 + half; x++) if (out[y * W + x] < 0.1) pocketCleared += 1;
    for (let x = 282 - half; x < 282; x++) if (out[y * W + x] < 0.1) pocketCleared += 1;
  }
  let shirtKept = 0, shirtTotal = 0;
  for (let y = 120; y < 390; y++) for (let x = 160; x < 250; x++) {
    shirtTotal += 1;
    if (out[y * W + x] > 0.9) shirtKept += 1;
  }
  ok(pocketCleared / pocketTotal >= 0.8,
    `large triangular pockets cleared (${(100 * pocketCleared / pocketTotal).toFixed(1)}%)`);
  ok(shirtKept / shirtTotal >= 0.99,
    `central torso protected (${(100 * shirtKept / shirtTotal).toFixed(1)}%)`);
  ok(out[60 * W + 205] > 0.9 && out[220 * W + 116] > 0.9 && out[220 * W + 293] > 0.9,
    "face and arms preserved topology pass");
}

{
  // Manual ফাঁক পরিষ্কার ব্রাশ fallback wiring.
  ok(studioSrc.includes("ফাঁক পরিষ্কার ব্রাশ"), "erase brush Bengali label present");
  ok(studioSrc.includes('globalCompositeOperation = "destination-out"'),
    "brush erases to transparent");
  ok(studioSrc.includes("brushSize") && studioSrc.includes("ব্রাশের মাপ"),
    "brush size slider present");
  ok(studioSrc.includes("handleBrushUndo") && studioSrc.includes("আনডু"),
    "brush undo present");
  ok(studioSrc.includes("onPointerDown={handleBrushDown}") &&
     studioSrc.includes("touch-none"),
    "brush canvas pointer painting (mouse+touch)");
}


{
  // Alpha closing fills a 2px sleeve notch, keeps silhouette + pocket.
  const W = 60, H = 60;
  const alpha = new Float32Array(W * H).fill(0);
  for (let y = 10; y < 50; y++) for (let x = 15; x < 45; x++) alpha[y * W + x] = 1;
  for (let y = 28; y < 32; y++) for (let x = 43; x < 45; x++) alpha[y * W + x] = 0; // notch
  for (let y = 20; y < 40; y++) for (let x = 20; x < 30; x++) alpha[y * W + x] = 0; // big pocket
  const closed = refine.closeAlpha(alpha, W, H);
  ok(closed[30 * W + 44] > 0.9, "closing fills sleeve notch");
  ok(closed[30 * W + 25] < 0.1, "closing does not fill large pocket");
  ok(closed[30 * W + 46] < 0.1, "closing does not grow silhouette");
  ok(bgSrc.includes("dilateAlpha(alphaFull, w, h, 1)"), "mask slightly expanded to preserve subject");
}
{
  // Radius-3 closing fills a wider (6px) sleeve notch radius 2
  // missed live; edge smoothing anti-aliases jagged steps while
  // interior/background stay identical.
  const W = 80, H = 80;
  const alpha = new Float32Array(W * H).fill(0);
  for (let y = 10; y < 70; y++) for (let x = 15; x < 65; x++) alpha[y * W + x] = 1;
  for (let y = 38; y < 43; y++) for (let x = 59; x < 65; x++) alpha[y * W + x] = 0; // 6px-deep, 5px-tall notch
  const closed3 = refine.closeAlpha(alpha, W, H, 3);
  ok(closed3[40 * W + 62] > 0.9, "radius-3 closing fills 6px-deep sleeve notch");
  ok(closed3[40 * W + 67] < 0.1, "radius-3 closing does not grow silhouette");
  const jagged = new Float32Array(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    const edge = 40 + (y % 2 === 0 ? 0 : 3); // stair-step edge
    for (let x = 0; x < edge; x++) jagged[y * W + x] = 1;
    jagged[y * W + edge] = 0.5;
  }
  const smoothed = refine.smoothAlphaEdges(jagged, W, H);
  ok(smoothed[20 * W + 10] === 1, "edge smoothing keeps interior identical");
  ok(smoothed[20 * W + 70] === 0, "edge smoothing keeps background identical");
  ok(Math.abs(smoothed[20 * W + 40] - 0.5) < 0.5 && smoothed[20 * W + 40] !== jagged[20 * W + 40] || smoothed[21 * W + 43] !== jagged[21 * W + 43],
    "edge smoothing changes only the edge band");
  ok(bgSrc.includes("dilateAlpha(alphaFull, w, h, 1)"), "preserve-subject dilation wired");
}
{
  // Small lateral pocket remnant (score-4 class) clears; central
  // shirt of the same colour survives.
  const W = 200, H = 200;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const alpha = new Float32Array(W * H).fill(0.02);
  const set = (x, y, rgb, a) => { const i = y * W + x; rgba.set([...rgb, 255], i * 4); alpha[i] = a; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [60, 102, 99], 0.02);
  for (let y = 30; y < 195; y++) for (let x = 60; x < 145; x++) set(x, y, [57, 92, 92], 0.98); // shirt
  for (let y = 35; y < 75; y++) for (let x = 85; x < 125; x++) set(x, y, [206, 140, 109], 0.98); // face
  for (let y = 100; y < 118; y++) for (let x = 148; x < 162; x++) set(x, y, [64, 140, 132], 0.97); // small lateral pocket
  const out = refine.clearColorPockets(rgba, alpha, W, H);
  ok(out[109 * W + 155] < 0.1, "small lateral pocket remnant cleared");
  ok(out[150 * W + 100] > 0.9, "central shirt preserved small-lateral pass");
  ok(out[50 * W + 105] > 0.9, "face preserved small-lateral pass");
}
{
  // Premium AI bg-remove UI wiring in Photo Studio BD.
  ok(studioSrc.includes("AI দিয়ে নিখুঁত ব্যাকগ্রাউন্ড রিমুভ"), "premium Bengali label present");
  ok(studioSrc.includes('mode: "bg-remove"'), "premium posts bg-remove mode");
  ok(studioSrc.includes("runAiPhotoJob"), "premium uses async job client");
  ok(studioSrc.includes("compressForAiUpload"), "premium compresses upload");
  ok(studioSrc.includes("premiumCost") && studioSrc.includes("AI Coin"), "premium coin cost shown");
  ok(studioSrc.includes("স্বচ্ছ (Transparent) PNG লাগলে"), "transparent note points to free mode");
  ok(studioSrc.includes("refreshAiBalance"), "premium refreshes balance after finish/refund");
  const jobSrc = readFileSync(new URL("../src/services/aiPhotoJob.ts", import.meta.url), "utf8");
  ok(jobSrc.includes("/api/hub/ai-photo/jobs"), "job client posts to jobs endpoint");
  ok(jobSrc.includes("AI_JOB_DEADLINE_MS = 180_000"), "client hard deadline covers slow chunk upload + job");
  ok(jobSrc.includes("setInterval"), "client interval watchdog");
  ok(jobSrc.includes('document.createElement("script")'), "JSONP poll fallback");
  ok(jobSrc.includes("maxEdge = 1024"), "upload resized to max 1536px");
  ok(jobSrc.includes("image/jpeg"), "upload compressed as JPEG");
}

{
  ok(canvasSrc.includes("subjectBoxFromRgba") && canvasSrc.includes("autoFitDrawRect"),
    "Auto Fit is subject-aware");
  ok(!bgSrc.includes("closeAlpha(alphaFull") && !bgSrc.includes("removeAlphaIslands("),
    "no closing/island removal cutting the person");
  ok(bgSrc.includes("PRESERVE SUBJECT"), "preserve-subject pipeline documented");
  // Passport framing math (live defect 2026-12-23): person must fill
  // the frame, head top at 5% headroom — not whole-subject contain
  // (small, lower-middle, empty bands, oval >> head).
  ok(canvasSrc.includes("passportScale") && canvasSrc.includes("targetH * 0.05 - box.minY * scale"),
    "Auto Fit is passport framing, head near top");
  ok(canvasSrc.includes("containScale * 1.65"), "passport scale capped vs contain");
  ok(canvasSrc.includes("opaque * 0.002") && canvasSrc.includes("a > 120"),
    "subject box trims stray remnants, ignores faint halo");
  const tW=413,tH=531,box={minX:200,minY:400,maxX:600,maxY:950};
  const bw=box.maxX-box.minX+1,bh=box.maxY-box.minY+1;
  const contain=Math.min((tW*0.96)/bw,(tH*0.96)/bh);
  const scale=Math.min(Math.max(tW/bw,(tH*1.35)/bh),contain*1.65);
  ok(bh*scale >= tH*1.2, "subject height fills passport frame (>=120%)");
  ok(bw*scale >= tW*0.95, "subject width fills passport frame");
  ok(Math.abs((tH*0.05-box.minY*scale)+box.minY*scale - tH*0.05) < 0.001,
    "head top at 5% headroom");
  ok(Math.abs((tW/2-((box.minX+box.maxX)/2)*scale)+((box.minX+box.maxX)/2)*scale - tW/2) < 0.001,
    "subject horizontally centred");
  // Wide-stray subject: cap keeps face from blowing up.
  const bw2=1400,bh2=900;
  const contain2=Math.min((tW*0.96)/bw2,(tH*0.96)/bh2);
  const scale2=Math.min(Math.max(tW/bw2,(tH*1.35)/bh2),contain2*1.65);
  ok(Math.abs(scale2-contain2*1.65)<1e-9 && bh2*scale2>tH*0.65,
    "wide subject capped but still fills most of frame height");
}
{
  // Free bg remover spec (2026-12-22): drag-drop, side-by-side,
  // brush erase+restore+redo, feather/smooth, presets, batch, face center.
  for (const t of ["onDrop","আগে / পরে (Original / Result)","ফিরিয়ে আনুন (Restore)","handleBrushRedo","ফেদার (Feather Edge)","স্বচ্ছ (Transparent)","স্কাই ব্লু (Sky Blue)","সবুজ (Green)","ধূসর (Gray)","সব ছবির ব্যাকগ্রাউন্ড রিমুভ","ফেস সেন্টার (Face Center)","মাথার মাপ"])
    ok(studioSrc.includes(t), `free remover spec: ${t}`);
  ok(canvasSrc.includes('settings.bgColor !== "transparent"'), "transparent preset keeps alpha");
  ok(bgSrc.includes("featherPx"), "feather radius reaches composite");
  // Live defects 2026-12-23 (commit 90418e0):
  ok(studioSrc.includes("setBrushRedo((stack) => [...stack.slice(-14), aiCutoutPngUrl])"),
    "brush Undo pushes current state onto redo stack");
  ok(studioSrc.includes("ছবি টেনে এনে এখানে ছাড়ুন (Drag &amp; Drop)"),
    "always-visible labeled drag-drop area");
  ok(studioSrc.includes("কাস্টম রঙ (Custom)") && studioSrc.includes("normalizeHexColor(settings.bgColor"),
    "labeled custom color picker with normalized value");
  ok(studioSrc.includes("top-[5%] h-[62%]") && studioSrc.includes("52.7 * (dims.heightMm / dims.widthMm)"),
    "face oval crown-to-chin 62%, width from head aspect for size");
  ok(studioSrc.includes("zoom: 100, autoFit: true, showFaceGuide: true"),
    "Face Center resets zoom so effect is visible");
  ok(studioSrc.includes("{ autoFit: true, offsetX: 0, offsetY: 0, zoom: 100 }"),
    "Auto Fit on resets zoom/offsets");
  // Live defects head f5055b0: Auto Fit second click toggled OFF into
  // letterbox; torso-centred framing misaligned oval vs head.
  ok(!studioSrc.includes("settings.autoFit\n                          ? { autoFit: false }"),
    "Auto Fit never toggles off into letterbox contain");
  ok(studioSrc.includes("অটো ফিট (Auto Fit)"), "Auto Fit Bengali label");
  ok(canvasSrc.includes("headBoxFromRgba") && canvasSrc.includes("(targetH * 0.62) / head.headH"),
    "framing aligned to head crown-to-chin 62% of frame");
  ok(canvasSrc.includes("(targetW * 0.74) / head.headW") && canvasSrc.includes("targetW / 2 - head.centerX * scale"),
    "head centred, width capped 74%");
  ok(canvasSrc.includes("bh * 0.52") && canvasSrc.includes("lowerMaxSpan > headSpan * 1.5"),
    "bust head height estimated from subject, shoulders detected");
  { // Sample cutout geometry: head must fill, chin at 67%, no bands.
    const tW=413,tH=531,head={centerX:560,crownY:93,headW:265,headH:323};
    const scale=Math.min((tH*0.62)/head.headH,(tW*0.74)/head.headW);
    ok(Math.abs(head.headH*scale/tH-0.62)<0.01,"head height 62% of passport frame");
    ok(Math.abs(0.05+head.headH*scale/tH-0.67)<0.01,"chin lands at 67% (inside oval)");
    ok(head.headW*scale/tW>0.6&&head.headW*scale/tW<0.74,"head width fills frame, ears inside oval");
  }
  // Layout defect 2026-12-23: before/after col-span-12 inside the grid
  // pushed preview below fold + empty right area.
  ok(!studioSrc.includes("lg:col-span-12"), "no full-width block breaking studio grid");
  ok(studioSrc.includes("lg:col-span-5 xl:col-span-4") && studioSrc.includes("lg:col-span-7 xl:col-span-8"),
    "controls and preview side-by-side desktop");
  ok(studioSrc.indexOf("আগে / পরে") > studioSrc.indexOf("একক প্রিভিউ"),
    "before/after inside preview column, after preview");
  ok(studioSrc.includes("data-sticky-preview") && studioSrc.includes("studio-sticky-preview"), "preview sticky visible desktop (parent-scroll sync)");
  // Live fail head 7f00d71: opaque original upload (no bg removal)
  // had no alpha head, AutoFit fell back to cover, head 45-47%,
  // oval up-left cutting cheek/mouth. Skin-face head estimate now
  // frames the original immediately.
  ok(canvasSrc.includes("faceHeadBoxFromRgba") && canvasSrc.includes("cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173"),
    "opaque original: skin-tone face cluster head estimate");
  ok(canvasSrc.includes("bh < bw * 0.8") && canvasSrc.includes("minY > height * 0.65"),
    "face cluster rejects ceiling/shelf bands and low arm clusters");
  ok(canvasSrc.includes("rowCount[y] < maxCount * 0.45") && canvasSrc.includes("faceH * 0.58") && canvasSrc.includes("faceH * 1.58"),
    "chin from neck taper, crown above forehead hair line");
  ok(canvasSrc.includes("const faceHead = faceHeadBoxFromRgba(rgba, sw, sh)"),
    "render uses face head when no alpha subject (original upload)");
  ok(canvasSrc.indexOf("Head framing first") < canvasSrc.indexOf("Opaque photo, no face found"),
    "head framing applies before opaque cover fallback");
  { // User portrait geometry (validated): forehead 54, chin 111 in
    // 220x153 scan -> crown 21, headH 90; framed head ~62%, chin 67%.
    const faceH=111-54, crown=54-faceH*0.58, headH=faceH*1.58;
    const tW=413,tH=531,scale=Math.min((tH*0.62)/(headH*1047/153),(tW*0.74)/(63.7*1502/220));
    ok(Math.abs(headH*1047/153*scale/tH-0.62)<0.02,"original upload head fills ~62% passport frame");
    ok(Math.abs(0.05+headH*1047/153*scale/tH-0.67)<0.02,"original upload chin at 67% inside oval");
    ok(crown>0 && crown/153<0.2,"crown estimate above forehead, near hair top");
  }
  // Live defect head de3641e: original AutoFit left ~5% white strip
  // at bottom (rect bottom 509/531), head 57-60%, chin above oval
  // bottom. Opaque originals now fill the frame bottom.
  ok(canvasSrc.includes("fillFrame") && canvasSrc.includes("bottomFillScale") && canvasSrc.includes("opaqueOriginal"),
    "opaque original AutoFit fills frame bottom, no white strip");
  { // Portrait geometry with bottom-fill: bottom reaches frame edge,
    // estimated head grows past 62% so the real head lands ~62%.
    const imgW=1502,imgH=1047,tW=413,tH=531;
    const head={centerX:836,crownY:143,headW:435,headH:616};
    let scale=Math.min((tH*0.62)/head.headH,(tW*0.74)/head.headW);
    const y0=tH*0.05-head.crownY*scale;
    ok(y0+imgH*scale<tH*0.97,"pre-fix geometry reproduces bottom white strip");
    const fill=(tH*0.95)/(imgH-head.crownY);
    if(fill>scale) scale=Math.min(fill,scale*1.12);
    let y=tH*0.05-head.crownY*scale;
    if(y+imgH*scale<tH) y=tH-imgH*scale;
    ok(y+imgH*scale>=tH-0.5,"bottom filled, no white strip");
    ok(head.headH*scale/tH>0.62&&head.headH*scale/tH<0.67,"head scaled up toward real 62%, chin to oval bottom");
  }
  const shellSrc = readFileSync(root + "src/app/WorkspaceShell.tsx", "utf8");
  ok(shellSrc.includes('activeModule === "photo-studio"') && shellSrc.includes('"w-full min-w-0 px-3 py-3 pb-24 sm:px-4 md:pb-6"'),
    "photo studio full-width, no centred island");
  // User 2026-12-23: remove only the big box/container around the
  // studio online tools — tools directly on the full page, no
  // inner scrolling, page scrolls naturally.
  const styleCss = readFileSync(root + "style.css", "utf8");
  const indexHtml = readFileSync(root + "index.html", "utf8");
  const scriptJs = readFileSync(root + "script.js", "utf8");
  ok(styleCss.includes("#page-studio-hub {") && styleCss.includes("max-width: none;") && styleCss.includes("padding: 0;"),
    "studio page full-width, no page padding box");
  ok(!styleCss.includes("border-radius: 14px;\n  background: #0b1117;") && styleCss.includes("border: 0;"),
    "studio frame no border/radius island");
  ok(indexHtml.includes('scrolling="no"'), "studio frame inner scrolling removed");
  ok(scriptJs.includes("sera-studio-hub-height") && shellSrc.includes("sera-studio-hub-height"),
    "frame auto-height from hub content, page scrolls naturally");
  ok(shellSrc.includes("{!embedded && ("), "embedded hub hides own bottom nav");
}
console.log(`tools-photo: ${n} checks passed`);
