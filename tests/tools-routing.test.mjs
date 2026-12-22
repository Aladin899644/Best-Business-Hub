// Hub tools routing contract tests (source-level, no browser/network).
//
// Every TOOL_ITEMS entry must open somewhere real: module tools need a
// rendered module + URL path, doc-generator tools need an existing
// DOCUMENT_TEMPLATES entry, utility-* tools need a handled actionType in
// the store and a rendered section in OnlineToolsModule. Also guards the
// deep-link contract (/tools?utility=..., /doc-generator?template=...,
// ?tool=<id>) and that Home + CommandOpener dispatch through openTool.
import { readFileSync } from "node:fs";
import assert from "node:assert";

const root = new URL("..", import.meta.url).pathname;
const read = (rel) => readFileSync(root + rel, "utf8");

const toolsSrc = read("src/data/tools.ts");
const storeSrc = read("src/store/workspaceStore.ts");
const shellSrc = read("src/app/WorkspaceShell.tsx");
const appSrc = read("src/app/App.tsx");
const homeSrc = read("src/modules/Home/HomeModule.tsx");
const openerSrc = read("src/components/CommandOpener.tsx");
const onlineToolsSrc = read("src/modules/OnlineTools/OnlineToolsModule.tsx");
const iconSrc = read("src/components/Icon.tsx");
const typesSrc = read("src/types/index.ts");
const serverSrc = read("server.js");

let checks = 0;
const ok = (cond, msg) => {
  checks += 1;
  assert(cond, msg);
};
const all = (src, re) => [...src.matchAll(re)].map((m) => m[1]);

// --- Parse TOOL_ITEMS (only that array, not categories/templates) ---
const itemsStart = toolsSrc.indexOf("export const TOOL_ITEMS");
const itemsEnd = toolsSrc.indexOf("export const DOCUMENT_TEMPLATES");
ok(itemsStart >= 0 && itemsEnd > itemsStart, "TOOL_ITEMS / DOCUMENT_TEMPLATES markers found");
const itemsSrc = toolsSrc.slice(itemsStart, itemsEnd);

// Split into per-tool object chunks on each `id: "..."` at tool level.
const toolChunks = itemsSrc.split(/\n  \{\n/).slice(1);
const tools = toolChunks.map((chunk) => ({
  id: (chunk.match(/id: "([^"]+)"/) || [])[1],
  actionType: (chunk.match(/actionType: "([^"]+)"/) || [])[1],
  targetModule: (chunk.match(/targetModule: "([^"]+)"/) || [])[1],
  docTemplateId: (chunk.match(/docTemplateId: "([^"]+)"/) || [])[1],
  iconName: (chunk.match(/iconName: "([^"]+)"/) || [])[1]
}));
ok(tools.length >= 20, `expected at least 20 tools, parsed ${tools.length}`);
for (const t of tools) ok(t.id && t.actionType, `tool entry missing id/actionType: ${JSON.stringify(t)}`);

// --- No duplicate route ids ---
const toolIds = tools.map((t) => t.id);
ok(new Set(toolIds).size === toolIds.length, `duplicate tool ids: ${toolIds.filter((v, i) => toolIds.indexOf(v) !== i)}`);
const categoryIds = all(toolsSrc.slice(0, itemsStart), /\{ id: "([^"]+)"/g);
ok(new Set(categoryIds).size === categoryIds.length, "duplicate command category ids");

// --- Every ModuleId renders in the shell, has a store path, and a server route ---
const moduleIdBlock = typesSrc.slice(typesSrc.indexOf("export type ModuleId"), typesSrc.indexOf("export type CommandCategoryId"));
const moduleIds = all(moduleIdBlock, /"([^"]+)"/g);
ok(moduleIds.length >= 10, `parsed ModuleIds: ${moduleIds.join(",")}`);
const modulePaths = {};
for (const m of storeSrc.matchAll(/"?([a-z0-9-]+)"?: "(\/[a-z0-9-]+)"/g)) modulePaths[m[1]] = m[2];
const pathValues = moduleIds.map((id) => modulePaths[id]);
ok(pathValues.every(Boolean), `every ModuleId has a MODULE_PATHS entry: ${JSON.stringify(modulePaths)}`);
ok(new Set(pathValues).size === pathValues.length, "duplicate module URL paths");
for (const id of moduleIds) {
  if (id !== "home") ok(shellSrc.includes(`case "${id}":`), `WorkspaceShell renders module "${id}"`);
  ok(serverSrc.includes(`"${modulePaths[id]}"`), `server.js serves hub route ${modulePaths[id]} (refresh/deep link)`);
}
ok(shellSrc.includes("default:") && shellSrc.includes("<HomeModule />"), "shell default case renders Home (no blank screen)");

// --- Every actionType is handled ---
const handledSrc = homeSrc + appSrc + storeSrc;
for (const actionType of new Set(tools.map((t) => t.actionType))) {
  ok(handledSrc.includes(`"${actionType}"`), `actionType "${actionType}" handled in Home/App/store source`);
  if (actionType.startsWith("utility-")) {
    ok(onlineToolsSrc.includes(`"${actionType}"`), `utility "${actionType}" rendered by OnlineToolsModule`);
  }
}

// --- Per-tool destination validity ---
const templateIds = new Set(all(toolsSrc.slice(itemsEnd), /\n  "([^"]+)": \{/g));
ok(templateIds.size > 0, "DOCUMENT_TEMPLATES parsed");
for (const t of tools) {
  if (t.actionType === "module") {
    ok(t.targetModule && moduleIds.includes(t.targetModule), `${t.id}: targetModule "${t.targetModule}" is a real module`);
  } else if (t.actionType === "doc-generator") {
    ok(t.docTemplateId && templateIds.has(t.docTemplateId), `${t.id}: docTemplateId "${t.docTemplateId}" exists in DOCUMENT_TEMPLATES`);
  } else if (t.actionType === "external") {
    ok(storeSrc.includes('window.open(tool.externalUrl, "_blank"'), `${t.id}: external opens new tab`);
    ok(toolsSrc.includes("https://www.photopea.com/"), "Photopea URL present");
  } else {
    ok(t.actionType.startsWith("utility-"), `${t.id}: unknown actionType "${t.actionType}" would be a dead link`);
  }
  ok(!t.iconName || iconSrc.includes(t.iconName), `${t.id}: icon "${t.iconName}" exists in Icon.tsx`);
}

// --- Dispatch + deep-link contract ---
ok(storeSrc.includes("openTool") && storeSrc.includes("toolToRoute"), "store exposes openTool/toolToRoute");
ok(homeSrc.includes("TOOL_ITEMS") && homeSrc.includes("openTool(tool)"), "Home tool grid opens tools via openTool");
ok(homeSrc.includes("aria-expanded={showAllTools}"), "Home expandable-tools toggle present");
ok(openerSrc.includes("openTool(tool)"), "CommandOpener opens tools via openTool");
ok(storeSrc.includes('params.get("template")'), "doc template deep link (?template=) parsed");
ok(storeSrc.includes('params.get("utility")'), "utility deep link (?utility=) parsed");
ok(storeSrc.includes('params.get("tool")'), "tool deep link (?tool=<id>) parsed");
ok(storeSrc.includes("syncFromLocation") && shellSrc.includes("syncFromLocation"), "popstate syncs route from URL");
ok(shellSrc.includes("popstate"), "shell listens for browser back/forward");
ok(shellSrc.includes("<Topbar />") || shellSrc.includes("Topbar"), "shell renders Topbar (search / সব টুলস)");
ok(
  storeSrc.includes("activeUtilityTool: null") && storeSrc.includes("globalSearch: \"\""),
  "navigation resets utility modal + stale search"
);

// --- NID scanner discoverability in Home grid (live bug 2026-12-21:
// grid showed 29 tools, "Scanner" search empty — stale bundle) ---
// + OCR/Gamma/Datawrapper/Cleanup/Photopea added 2026-12-22 (34 tools)
ok(tools.length === 36, `grid tool count is 36, parsed ${tools.length}`);
ok(!toolIds.includes("id-card-print"), "আইডি কার্ড প্রিন্ট removed (merged into NID scanner)");
ok(storeSrc.includes('toolId === "id-card-print"') && storeSrc.includes('params.get("template") === "id-card-sheet"'),
  "legacy id-card links redirect to NID scanner");
ok(toolIds.includes("nid-card-scanner"), "NID scanner present in TOOL_ITEMS (grid source)");
{
  const nidChunk = toolChunks.find((c) => c.includes('id: "nid-card-scanner"')) || "";
  for (const term of ["nid", "scanner", "straightener", "স্ক্যান"]) {
    ok(nidChunk.toLowerCase().includes(term), `NID scanner searchable by "${term}"`);
  }
  ok(!nidChunk.includes("isExpandable"), "NID scanner is a primary (non-expandable) grid tool");
}
for (const [id, terms] of [["ocr-text",["ocr","লেখা"]],["gamma-presentation",["gamma","প্রেজেন্টেশন"]],["datawrapper-chart",["datawrapper","চার্ট"]],["cleanup-remove",["cleanup","মুছুন"]],["photopea-editor",["photopea","psd","ফটো এডিটর"]],["google-fonts",["google fonts","ফন্ট"]],["class-central",["class central","কোর্স"]]]) {
  const chunk = toolChunks.find((c) => c.includes(`id: "${id}"`)) || "";
  ok(chunk.length > 0, `${id} present in TOOL_ITEMS`);
  for (const term of terms) ok(chunk.toLowerCase().includes(term), `${id} searchable by "${term}"`);
}
ok(homeSrc.includes("{TOOL_ITEMS.length}টি টুল"), "grid count label derives from TOOL_ITEMS (no hardcoded count)");
ok(serverSrc.includes(".hub-source-hash") && serverSrc.includes("hubSourceHash"),
  "hub bundle stale check is content-hash based (sync mtimes cannot hide new tools)");

const byAction = {};
for (const t of tools) byAction[t.actionType] = (byAction[t.actionType] || 0) + 1;
console.log(
  `tools-routing: ${checks} checks passed — ${tools.length} tools ` +
    `(${Object.entries(byAction).map(([k, v]) => `${k}=${v}`).join(", ")}), ` +
    `${moduleIds.length} modules, ${templateIds.size} doc templates`
);
