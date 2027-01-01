import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1; };

const script = read("script.js");
const server = read("server.js");
const sw = read("service-worker.js");
const boot = read("boot-loader.js");
const portalsSvc = read("lib/application-portals-service.js");
const hubRoutes = read("lib/hub-routes.js");

// Backup restore: setDoc wrapper exists (was undefined -> restore failed)
ok(/async function setDoc\(docRef,data,options\)/.test(script), "setDoc wrapper defined");
ok(script.includes("fbSetDoc(docRef,data,options)"), "setDoc delegates to Firebase");
ok(server.includes("existingIdx") && server.includes("409"), "workspace POST rejects other-owner id");

// Due PDF: no silent truncation, paginated main + fallback
ok(!script.includes("rows.slice(0,26)"), "fallback PDF does not truncate at 26 rows");
ok(script.includes("drawTableReportCanvases") && script.includes("canvasPagesToPdfBlob(canvases)"), "fallback PDF multi-page");
ok(script.includes("addCanvasPaged(pdf,canvas,acc?210:297"), "main Due PDF paginated, not shrunk to one page");
// Receipt PDF never blank
ok(script.includes("PDF লাইব্রেরি লোড হয়নি"), "receipt PDF print fallback instead of blank file");

// Passkey friendly Bengali error + Google label restore
ok(script.includes("এই ঠিকানায় Passkey কাজ করবে না"), "passkey SecurityError Bengali message");
ok(!script.includes("!currentUser&&btn.dataset.prevLabel"), "Google button label always restored");

// 404 Bengali page + API JSON 404
ok(server.includes("পেজ পাওয়া যায়নি") && server.includes('req.path.startsWith("/api/")'), "Bengali 404 + API 404");

// Portals: no Google News redirect as official portal, https board results
ok(!portalsSvc.includes("news.google.com/rss") && portalsSvc.includes("OFFICIAL_SOURCES"), "portal discovery uses official sources only, never Google News");
ok(portalsSvc.includes("BLOCKED_HOSTS") && portalsSvc.includes("isOfficialHost"), "stored news/non-official auto portals quarantined");
ok(!read("src/data/applicationPortals.ts").includes("http://www.educationboardresults"), "education board https");
ok(!read("src/data/links.ts").includes("http://www.educationboardresults"), "links education board https");

// Portals deep link: /studio-hub#application-portals must land on the
// section after the lazy Home module renders, not at the page top.
const homeModule = read("src/modules/Home/HomeModule.tsx");
ok(homeModule.includes("useLayoutEffect"), "portals hash scroll runs after render");
ok(homeModule.includes('window.addEventListener("hashchange", schedule)'), "portals hash scroll handles route/hash change while Home mounted");
ok(homeModule.includes('scrollIntoView({ behavior: "auto", block: "start" })'), "portals hash scroll is instant, not cancellable smooth");
ok(homeModule.includes("[50, 150, 350, 800, 1500]"), "portals hash scroll retries through late layout shifts");
ok(homeModule.includes('window.addEventListener("wheel", cancel'), "portals hash scroll never fights user scrolling");
ok(!homeModule.includes('behavior: "smooth", block: "start" }), 350'), "old single delayed smooth portals scroll removed");
ok(homeModule.includes('id="application-portals"') && homeModule.includes("scroll-mt-24"), "portals section anchor + top offset present");
ok(server.includes('"/application-portals", "/application-portal", "/portals"'), "portal alias routes do not 404");
ok(server.includes('encodeURIComponent("/studio-hub#application-portals")'), "portal alias preserves hash through login");
ok(read("landing.html").includes('href="/login?next=%2Fstudio-hub%23application-portals"'), "landing portal card preserves hash through login");

// Background refinement race guards
ok(read("src/modules/PhotoStudioBD/PhotoStudioBDModule.tsx").includes("bgGenRef"), "photo studio refinement generation guard");
ok(read("src/modules/JointPhoto/JointPhotoModule.tsx").includes("bgGenRef"), "joint photo refinement generation guard");

// My QR idempotent create
ok(hubRoutes.includes("myQrCreateDedupe") && hubRoutes.includes("clientRequestId"), "myqr dedupe server");
ok(read("src/modules/AIPhotoStudio/MyQrModal.tsx").includes("crid"), "myqr dedupe client");

// SW offline shell + SPA routes, boot dead-click feedback
ok(sw.includes("customer-helpers.js?v=4"), "SW shell includes customer-helpers");
ok(sw.includes("photo-studio|joint-photo|ai-studio|nid-scanner|ocr"), "SW SPA routes expanded");
ok(boot.includes("boot-loading-note") && script.includes("__seraAppReady"), "boot click feedback until ready");

// Demo circulars: no fabricated views/deadlines
const circ = read("src/data/circulars.ts");
ok(!/views: [1-9]/.test(circ) && !/deadline: "20/.test(circ), "demo circulars no fake views/deadline");

// Cache versions bumped together
const index = read("index.html");
ok(index.includes("script.js?v=140"), "index script v138");
ok(sw.includes('sera-business-hub-v154') && sw.includes("script.js?v=140"), "SW v152 + script v138");
ok(index.includes("boot-loader.js?v=5") && sw.includes("boot-loader.js?v=5"), "boot-loader v5");

console.log(`audit-fixes: ${n} checks passed`);

// second batch
assert.ok(server.includes('emailVerified === true'), 'strict emailVerified');
assert.ok(server.includes('fbUser.emailVerified !== true'), 'sync google gate');
assert.ok(server.includes('lastApprovedPaymentId'), 'approval idempotent');
assert.ok(server.includes('শুধু অনুমোদিত পেমেন্ট বাতিল'), 'revoke guard');
assert.ok(server.includes('customerSeoShell') || server.includes('/customer"'), 'customer seo');
assert.ok(server.includes('পেজ পাওয়া যায়নি'), 'bengali 404');
assert.ok(server.includes('KNOWN_VERSIONS'), 'narrow immutable cache');
const rules = read('firestore.rules');
assert.ok(rules.includes('months * 200'), 'rules amount tied to months');
const pg = read('payment-gateway-ui.js');
assert.ok(pg.includes('[1, 2, 3, 6]') && pg.includes('yearlyOpt.value = "yearly"'), 'gateway months + yearly match core');
assert.ok(!pg.includes('Week${'), 'no Week label');
assert.ok(script.includes('selectSubMethod("nagad")'), 'nagad tab wired');
assert.ok(script.includes('ম্যানুয়াল TrxID শুধু সাবস্ক্রিপশনের জন্য'), 'product manual guard');
const myqr = read('lib/myqr-sessions.js');
assert.ok(myqr.includes('Never close the owner'), 'invalid uploads do not close session');
assert.ok(myqr.includes('path.basename'), 'photo path basename');
assert.ok(hubRoutes.includes('GUEST_AI_LIMIT'), 'guest ai ip cap');
assert.ok(hubRoutes.includes('quotaCoolingDown'), 'status cooldown');
assert.ok(hubRoutes.includes('sbh_guest_id=${id}; Path=/; HttpOnly; SameSite=Lax'), 'guest cookie');
console.log('audit-fixes second batch passed');

// Members-only Online Tools + signed-in straight to dashboard
assert.ok(server.includes('hasValidWorkspacePageSession'), 'page session guard helper');
assert.ok(server.includes('/login-redirect.js?v=1') && read('login-redirect.js').includes('location.hash'), 'tools redirect login with return URL');
assert.ok(server.includes('res.redirect(302, "/studio/dashboard")'), 'signed-in landing goes dashboard');
assert.ok(server.includes('issueWorkspaceSession(req, res, {'), 'google sync issues page session cookie');
assert.ok(script.includes('HUB_RETURN_ROUTES') && script.includes('location.replace(hubRet)'), 'login returns to exact tool');
assert.ok(read('landing.html').includes('/auth-redirect.js?v=1'), 'landing signed-in redirect script');
assert.ok(read('auth-redirect.js').includes('/login?next=%2Fstudio%2Fdashboard'), 'firebase hint routes via verified login to dashboard');
assert.ok(sw.includes('response.status >= 300'), 'SW passes auth redirects through');
console.log('audit-fixes auth-guard batch passed');
