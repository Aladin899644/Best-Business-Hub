// A4 print-copy: layout math from real a4PrintCore.ts + UI wiring.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert";
const root = new URL("..", import.meta.url).pathname;
const read = (rel) => readFileSync(root + rel, "utf8");
const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
const core = await createJiti(import.meta.url).import("../src/services/a4PrintCore.ts");
let n = 0; const ok = (c, m) => { n++; assert(c, m); };

ok(core.clampCopies(0) === 1 && core.clampCopies(99) === 12 && core.clampCopies(4) === 4, "copies clamp 1..12");
for (const orientation of ["portrait", "landscape"]) {
  for (const copies of [1, 2, 4, 6, 12]) {
    for (const aspect of [0.7, 1, 1.6]) {
      const l = core.computeA4Layout({ copies, orientation, marginMm: 10, gapMm: 5, imageAspect: aspect });
      ok(l.cells.length === copies, `${orientation} ${copies} copies cells`);
      ok(l.pageW === (orientation === "portrait" ? 210 : 297), "page width");
      for (const c of l.cells) {
        ok(c.x >= 10 - 1e-9 && c.y >= 10 - 1e-9 && c.x + c.w <= l.pageW - 10 + 1e-9 && c.y + c.h <= l.pageH - 10 + 1e-9,
          `cell inside margins ${JSON.stringify(c)}`);
        const r = core.imageRectInCell(c, aspect, "fit", 100);
        ok(Math.abs(r.w / r.h - aspect) < 1e-6 && r.w <= c.w + 1e-9 && r.h <= c.h + 1e-9, "fit keeps aspect inside cell");
        const a = core.imageRectInCell(c, aspect, "actual", 50);
        ok(a.w <= Math.min(50, c.w) + 1e-9, "actual width capped");
        const f = core.imageRectInCell(c, aspect, "fill", 100);
        ok(f.w === c.w && f.h === c.h, "fill = cell");
      }
    }
  }
}
const one = core.computeA4Layout({ copies: 1, orientation: "portrait", marginMm: 10, gapMm: 5, imageAspect: 0.7 });
ok(one.cols === 1 && one.rows === 1, "1 copy single cell");

const ui = read("src/modules/A4PrintCopy/A4PrintCopyModule.tsx");
for (const s of ["ধাপ ১", "ধাপ ২", "ধাপ ৩", "পুরো ছবি দেখা যাবে", "জায়গা ভরে যাবে", "আসল মাপে",
  "লম্বা (Portrait)", "আড়াআড়ি (Landscape)", "মার্জিন", "প্রিন্ট করুন", "PDF ডাউনলোড", "JPG ডাউনলোড",
  "A4 পেজ প্রিভিউ", "আগে ধাপ ১-এ", "PDF সরাসরি বসানো যায় না"])
  ok(ui.includes(s), `UI has: ${s}`);
const tools = read("src/data/tools.ts");
ok(tools.includes('targetModule: "a4-print-copy"') && !tools.includes("a4-print-note"), "tool rewired, old note template gone (no duplicate)");
ok(read("src/store/workspaceStore.ts").includes('params.get("template") === "a4-print-note"'), "legacy template link redirects");
ok(read("server.js").includes('"/a4-print-copy"'), "server serves /a4-print-copy");
console.log(`a4-print: ${n} checks passed`);
