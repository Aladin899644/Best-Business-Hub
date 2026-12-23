// Pure-logic checks for Online Tools + Document Generator (no browser needed).
// Run: node tests/tools-online.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const toolsSrc = readFileSync(join(root, "src/data/tools.ts"), "utf8");
const onlineSrc = readFileSync(join(root, "src/modules/OnlineTools/OnlineToolsModule.tsx"), "utf8");
const docGenSrc = readFileSync(join(root, "src/modules/OnlineTools/DocumentGeneratorModule.tsx"), "utf8");

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

// ---- Parse TOOL_ITEMS out of tools.ts ----
const toolItemsBlock = toolsSrc.slice(
  toolsSrc.indexOf("export const TOOL_ITEMS"),
  toolsSrc.indexOf("export const DOCUMENT_TEMPLATES")
);
const toolIds = [...toolItemsBlock.matchAll(/^\s+id: "([^"]+)"/gm)].map((m) => m[1]);
const toolTitles = [...toolItemsBlock.matchAll(/^\s+title: "([^"]+)"/gm)].map((m) => m[1]);
const actionTypes = [...toolItemsBlock.matchAll(/actionType: "([^"]+)"/g)].map((m) => m[1]);
const docTemplateIds = [...toolItemsBlock.matchAll(/docTemplateId: "([^"]+)"/g)].map((m) => m[1]);

const templatesBlock = toolsSrc.slice(toolsSrc.indexOf("export const DOCUMENT_TEMPLATES"));
const templateIds = [...templatesBlock.matchAll(/^  "([a-z0-9-]+)": \{/gm)].map((m) => m[1]);

check("tool ids are unique", () => {
  assert.equal(new Set(toolIds).size, toolIds.length, `duplicate ids: ${toolIds}`);
  assert.ok(toolIds.length >= 25, `expected >=25 tools, got ${toolIds.length}`);
});

check("tool titles are unique", () => {
  assert.equal(new Set(toolTitles).size, toolTitles.length);
});

check("exactly one PDF merge and one PDF info entry (deduplicated)", () => {
  assert.equal(actionTypes.filter((a) => a === "utility-pdf-merge").length, 1);
  assert.equal(actionTypes.filter((a) => a === "utility-pdf-info").length, 1);
  assert.ok(!toolIds.includes("pdf-merge") || !toolIds.includes("pdf-editor-tool"));
  assert.ok(!toolIds.includes("pdf-to-image") || !toolIds.includes("pdf-to-word-info"));
});

check("merged keywords kept on the surviving merge/info entries", () => {
  const mergeEntry = toolItemsBlock.slice(toolItemsBlock.indexOf('"utility-pdf-merge"') - 600, toolItemsBlock.indexOf('"utility-pdf-merge"') + 200);
  assert.match(mergeEntry, /মার্জ|combine/);
  const infoEntry = toolItemsBlock.slice(toolItemsBlock.indexOf('"utility-pdf-info"') - 600, toolItemsBlock.indexOf('"utility-pdf-info"') + 200);
  assert.match(infoEntry, /মেটাডেটা|info/);
});

check("every docTemplateId in TOOL_ITEMS exists in DOCUMENT_TEMPLATES", () => {
  assert.ok(docTemplateIds.length >= 14); // a4-print-note became a module 2026-12-22
  for (const id of docTemplateIds) {
    assert.ok(templateIds.includes(id), `missing template: ${id}`);
  }
});

check("every template has fields, an unofficialNote and render functions", () => {
  for (const id of templateIds) {
    const start = templatesBlock.indexOf(`  "${id}": {`);
    const chunk = templatesBlock.slice(start, start + 4000);
    assert.match(chunk, /fields: \[/, `${id}: no fields`);
    assert.match(chunk, /unofficialNote: "/, `${id}: no unofficialNote`);
    assert.match(chunk, /renderHeading:/, `${id}: no renderHeading`);
  }
});

check("draft-helper templates carry an unofficial warning note", () => {
  for (const id of ["nid-info-draft", "birth-reg-draft", "citizen-cert-draft", "registration-draft"]) {
    const start = templatesBlock.indexOf(`  "${id}": {`);
    const chunk = templatesBlock.slice(start, start + 1200);
    assert.match(chunk, /অফিশিয়াল|অফিসিয়াল|সরকারি/, `${id}: note must warn it is unofficial`);
  }
});

check("every utility actionType is handled in OnlineToolsModule", () => {
  const utilityTypes = [...new Set(actionTypes.filter((a) => a.startsWith("utility-")))];
  assert.ok(utilityTypes.length >= 9, utilityTypes.join(","));
  for (const t of utilityTypes) {
    assert.ok(onlineSrc.includes(`"${t}"`), `unhandled actionType: ${t}`);
    // title map entry so the modal never shows a blank/generic heading
    assert.ok(onlineSrc.includes(`"${t}":`), `no modal title for: ${t}`);
  }
});

// ---- Extract and run the real pure helpers from the TSX source ----
function extractFn(src, name) {
  const start = src.indexOf(`export function ${name}`);
  assert.ok(start >= 0, `${name} not found`);
  const end = src.indexOf("\n}\n", start);
  const code = src
    .slice(start, end + 2)
    .replace("export function", "function")
    .replace(/: string/g, "")
    .replace(/: number\[\]/g, "")
    .replace(/: number/g, "");
  return new Function(`${code}; return ${name};`)();
}

const parsePageRange = extractFn(onlineSrc, "parsePageRange");
const normalizeQrPayload = extractFn(onlineSrc, "normalizeQrPayload");

check("parsePageRange: list, range, Bengali digits, dedupe, bounds", () => {
  assert.deepEqual(parsePageRange("1,3,5", 10), [0, 2, 4]);
  assert.deepEqual(parsePageRange("1,3,5-7", 10), [0, 2, 4, 5, 6]);
  assert.deepEqual(parsePageRange("১,৩,৫-৭", 10), [0, 2, 4, 5, 6]);
  assert.deepEqual(parsePageRange("2,2,1-3", 10), [1, 0, 2]);
  assert.deepEqual(parsePageRange("3-1", 10), [2, 1, 0]);
  assert.deepEqual(parsePageRange("0,99,abc,", 5), []);
  assert.deepEqual(parsePageRange("", 5), []);
  assert.deepEqual(parsePageRange("4-99", 5), [3, 4]);
});

check("normalizeQrPayload: phone -> tel:, domain -> https://, text untouched", () => {
  assert.equal(normalizeQrPayload("01712345678"), "tel:+8801712345678");
  assert.equal(normalizeQrPayload("+880 1712-345678"), "tel:+8801712345678");
  assert.equal(normalizeQrPayload("8801712345678"), "tel:+8801712345678");
  assert.equal(normalizeQrPayload("www.example.com"), "https://www.example.com");
  assert.equal(normalizeQrPayload("example.com/path"), "https://example.com/path");
  assert.equal(normalizeQrPayload("https://bangladesh.gov.bd"), "https://bangladesh.gov.bd");
  assert.equal(normalizeQrPayload("আমার দোকান"), "আমার দোকান");
  assert.equal(normalizeQrPayload("   "), "");
});

check("signature export is transparent (no white fill in exportSignature)", () => {
  const start = onlineSrc.indexOf("const exportSignature");
  const chunk = onlineSrc.slice(start, onlineSrc.indexOf("};", start));
  assert.ok(!chunk.includes('fillStyle = "#ffffff"'), "signature must not paint a white background");
  assert.match(chunk, /image\/png/);
  assert.match(chunk, /sigDrawn/, "empty signature must be blocked");
});

check("image-to-PDF fits A4 (no scale cap that leaves small images tiny)", () => {
  assert.ok(!onlineSrc.includes("maxH / embedded.height, 1)"), "old Math.min(...,1) cap still present");
  assert.match(onlineSrc, /595\.28/);
  assert.match(onlineSrc, /841\.89/);
});

check("compressor warns when output is not smaller; converter checks actual mime", () => {
  assert.match(onlineSrc, /নতুন ফাইল আগের চেয়ে ছোট হয়নি/);
  assert.match(onlineSrc, /actualMime/);
});

check("doc generator: draft disclaimer in print sheet + Bengali required validation", () => {
  assert.match(docGenSrc, /খসড়া — অফিশিয়াল নয়/);
  assert.match(docGenSrc, /missingRequired/);
  assert.match(docGenSrc, /আবশ্যক তথ্য বাকি আছে/);
  // disclaimer box must be inside the printable sheet, not only no-print UI
  const sheetStart = docGenSrc.indexOf("print-only-sheet");
  assert.ok(docGenSrc.indexOf("খসড়া — অফিশিয়াল নয়।", sheetStart) > sheetStart);
  assert.ok(!docGenSrc.includes("সিল") || docGenSrc.includes("নয়"), "no fake seal wording");
});

check("doc generator: schedule table, CV sections, date formatting (ID-card merged into NID scanner)", () => {
  assert.match(docGenSrc, /ScheduleSheet/);
  assert.match(docGenSrc, /শনিবার/);
  assert.match(docGenSrc, /CvSheet/);
  assert.ok(!docGenSrc.includes("IdCardSheet"), "old ID-card sheet removed");
  assert.match(docGenSrc, /formatIsoDates/);
  assert.match(docGenSrc, /bn-BD/);
});

check("required flags exist on key templates", () => {
  const requiredCount = (templatesBlock.match(/required: true/g) || []).length;
  assert.ok(requiredCount >= 20, `only ${requiredCount} required fields`);
});

// ---- Real pdf-lib merge/split page counts (same calls the UI makes) ----
try {
  const { PDFDocument } = await import("pdf-lib");
  const make = async (pages) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i += 1) doc.addPage([595.28, 841.89]);
    return doc.save();
  };
  const a = await make(3);
  const b = await make(2);
  const merged = await PDFDocument.create();
  for (const bytes of [a, b]) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = await merged.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => merged.addPage(pg));
  }
  assert.equal(merged.getPageCount(), 5);
  const infoDoc = await PDFDocument.load(a, { ignoreEncryption: true });
  assert.equal(infoDoc.getPageCount(), 3);
  const indices = parsePageRange("১,৩", infoDoc.getPageCount());
  const split = await PDFDocument.create();
  (await split.copyPages(infoDoc, indices)).forEach((pg) => split.addPage(pg));
  assert.equal(split.getPageCount(), 2);
  passed += 1;
  console.log("ok - pdf-lib merge (3+2=5), info count, split via Bengali range (2 pages)");
} catch (err) {
  if (err && err.code === "ERR_MODULE_NOT_FOUND") {
    console.log("skip - pdf-lib not installed");
  } else {
    throw err;
  }
}

// ---- Free/official website link per listed tool (2026-12-23) ----
check("16 listed tools carry a labelled free/official website link", () => {
  const toolsSrc2 = readFileSync(join(root, "src/data/tools.ts"), "utf8");
  const expected = {
    "nid-print-helper": "https://services.nidw.gov.bd/nid-pub/",
    "registration-copy": "https://educationboardresults.gov.bd/",
    "birth-cert-copy": "https://bdris.gov.bd/",
    "visa-helper": "https://www.visa.gov.bd/",
    "land-registration": "https://land.gov.bd/",
    "health-helper": "https://dghs.gov.bd/",
    "namjari-info": "https://mutation.land.gov.bd/",
    "admission-helper": "https://xiclassadmission.gov.bd/",
    "cv-builder": "https://www.canva.com/create/cv/",
    "routine-maker": "https://www.canva.com/create/timetables/",
    "citizen-cert": "https://prottoyon.gov.bd/",
    "gov-form-helper": "https://www.mygov.bd/",
    "pdf-to-word-info": "https://www.sejda.com/edit-pdf-metadata",
    "written-application": "https://www.canva.com/letters/templates/application/",
    "pdf-editor-tool": "https://www.ilovepdf.com/merge_pdf",
    "charter-certificate": "https://www.canva.com/certificates/templates/"
  };
  for (const [id, url] of Object.entries(expected)) {
    const at = toolsSrc2.indexOf(`id: "${id}"`);
    assert.ok(at >= 0, id + " exists");
    const block = toolsSrc2.slice(at, toolsSrc2.indexOf("\n  },", at));
    assert.ok(block.includes("freeLink:") && block.includes(url), id + " freeLink " + url);
    assert.ok(/freeLink: \{ label: "[^"]+"/.test(block), id + " labelled");
  }
  const linkSrc = readFileSync(join(root, "src/components/ToolFreeLink.tsx"), "utf8");
  assert.ok(linkSrc.includes('target="_blank"') && linkSrc.includes("noopener noreferrer"), "new tab, safe rel");
  assert.ok(linkSrc.includes("ফ্রি ওয়েবসাইট") && linkSrc.includes("অফিসিয়াল ওয়েবসাইট"), "clear Bengali label");
  for (const f of ["src/modules/OnlineTools/OnlineToolsModule.tsx", "src/modules/OnlineTools/DocumentGeneratorModule.tsx"]) {
    assert.ok(readFileSync(join(root, f), "utf8").includes("ToolFreeLink"), f + " renders link button inside tool");
  }
  // খুলুন on a freeLink card opens the website (new tab); ভেতরের টুল opens internal tool
  for (const f of ["src/modules/Home/HomeModule.tsx", "src/modules/OnlineTools/OnlineToolsModule.tsx"]) {
    const src = readFileSync(join(root, f), "utf8");
    assert.ok(src.includes("href={tool.freeLink.url}"), f + " খুলুন href is freeLink url");
    assert.ok(/href=\{tool\.freeLink\.url\}[\s\S]{0,300}target="_blank"/.test(src), f + " খুলুন new tab");
    assert.ok(src.includes("ভেতরের টুল"), f + " internal tool secondary button");
  }
});

console.log(`\n${passed} checks passed`);
