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
  ok(cleaned[18 * W + 20] > 0.9, "enclosed hole filled");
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
ok(bgSrc.includes("decontaminateEdges(srcData.data"), "edge decontamination wired in composite");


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

console.log(`tools-photo: ${n} checks passed`);
