import fs from 'node:fs';
const root=new URL('../',import.meta.url);
const read=n=>fs.readFileSync(new URL(n,root),'utf8');
let n=0; const ok=(c,m)=>{n++; if(!c) throw new Error(m)};
const index=read('index.html'),landing=read('landing.html'),script=read('script.js'),server=read('server.js'),sw=read('service-worker.js');
ok(!index.includes('cdnjs.cloudflare.com/ajax/libs/jspdf')&&!index.includes('html2canvas.min.js')&&!index.includes('@zxing/library'),'heavy PDF/ZXing CDN scripts are not loaded upfront');
ok(script.includes('ensurePdfLibs')&&script.includes('ensureZxing'),'PDF and ZXing load on demand');
ok(!index.includes('<script src="jarvis-assistant.js')&&!index.includes('<script src="payment-gateway-ui.js')&&!index.includes('<script src="due-ledger-engine.js'),'feature scripts are lazy, not entry-blocking');
ok(script.includes('LAZY_FEATURE_SCRIPTS')&&script.includes('scheduleIdleFeatureScripts')&&script.includes('ensureFeatureScript("due")')&&script.includes('ensureFeatureScript("payment")')&&script.includes('ensureFeatureScript("jarvis")'),'lazy feature loader has idle + on-use hooks');
ok(index.includes('customer-helpers.js?v=4" defer')&&index.includes('rel="preload" href="script.js?v=138"'),'customer helpers deferred and core script preloaded');
ok(landing.includes('/landing.js?v=2" defer'),'landing script deferred');
ok(!script.includes('import(`${FIREBASE_SDK_BASE}/firebase-storage.js`),\n        import')&&script.includes('ensureFirebaseStorage'),'Firebase Storage SDK loads only for upload/delete');
ok(server.includes('brotliCompress')&&server.includes('VERSIONED_TEXT_ASSETS')&&server.includes('sendCachedHtml'),'server precompresses HTML/versioned assets with Brotli/gzip');
ok(server.includes('public, max-age=31536000, immutable')&&server.includes('no-cache, must-revalidate'),'immutable versioned assets + HTML revalidation');
ok(server.includes('max-age=60, stale-while-revalidate=300')&&server.includes('max-age=300, stale-while-revalidate=3600'),'public config APIs are briefly cacheable');
ok(sw.includes('sera-business-hub-v152')&&sw.includes('RUNTIME_CACHE_PATHS')&&!sw.includes('"./jarvis-assistant.js?v=108",\n  "./mark58-face.json"'),'SW precache trimmed, heavy files runtime-cached');
ok(sw.includes('url.pathname.startsWith("/assets/")'),'hashed hub assets runtime-cached');
for(const f of ['portal_admission_1797771548571.jpg','portal_education_1797771548848.jpg','portal_govt_jobs_1797771548501.jpg','portal_private_jobs_1797771548563.jpg','portal_scholarship_1797771550543.jpg']){
 ok(fs.statSync(new URL('src/assets/images/'+f,root)).size<80000,`${f} resized/compressed`);
}
console.log(`performance-2026-12-31: ${n} checks passed`);
