import assert from "node:assert/strict";
import fs from "node:fs";

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1; };

const data = fs.readFileSync("src/data/applicationPortals.ts", "utf8");
const home = fs.readFileSync("src/modules/Home/HomeModule.tsx", "utf8");
const types = fs.readFileSync("src/types/index.ts", "utf8");
const service = fs.readFileSync("lib/application-portals-service.js", "utf8");

const categories = [
  "সরকারি সেবা", "সরকারি চাকরি", "বেসরকারি চাকরি", "ভর্তি", "শিক্ষা",
  "স্কলারশিপ", "ভূমি ও আইন", "ব্যাংক ও কর", "স্বাস্থ্য ও সমাজসেবা", "যানবাহন ও ইউটিলিটি"
];
for (const cat of categories) {
  ok(data.includes(`"${cat}"`), `data category ${cat}`);
  ok(types.includes(`"${cat}"`), `type category ${cat}`);
  ok(service.includes(`"${cat}"`), `auto-updater category ${cat}`);
}
ok(data.includes("PORTAL_CATEGORIES"), "single category list exported");
ok(home.includes("PORTAL_CATEGORIES.map"), "UI renders all categories");
ok(home.includes("সকল আবেদন পোর্টাল ও ওয়েবসাইট"), "section heading");
ok(/খুলুন\s*\n\s*<ExternalLink/.test(home), "খুলুন opens website");
ok(/href=\{item\.url\}[\s\S]{0,200}target="_blank"/.test(home), "portal link new tab");
ok(home.includes("runLiveSync"), "auto update wired");
ok(service.includes("syncFromLiveFeeds"), "auto updater service");
ok(service.includes("application-portals.json"), "auto-discovered append store");
ok(data.includes("append new verified portals"), "extensible data file note");

const ids = [...data.matchAll(/\bp\(\s*"([^"]+)"/g)].map((m) => m[1]);
const urls = [...data.matchAll(/"(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
ok(ids.length >= 90, `at least 90 portals, got ${ids.length}`);
ok(new Set(ids).size === ids.length, "portal ids unique");
ok(new Set(urls).size === urls.length, "portal urls unique");
for (const url of urls) ok(url.startsWith("https://") || url.includes("educationboardresults"), `https url ${url}`);

for (const must of [
  "services.nidw.gov.bd", "bdris.gov.bd", "epassport.gov.bd", "visa.gov.bd",
  "pcc.police.gov.bd", "mutation.land.gov.bd", "etaxnbr.gov.bd",
  "etradelicense.gov.bd", "bsp.brta.gov.bd", "dss.bhata.gov.bd",
  "surokkha.gov.bd", "bpsc.gov.bd", "xiclassadmission.gov.bd",
  "dhakaeducationboard.gov.bd", "bkash.com", "nagad.com.bd"
]) ok(data.includes(must), `portal present ${must}`);

console.log(`application-portals: ${checks} checks passed (${ids.length} portals)`);

// --- Truly automatic, official-source-only discovery (functional) ---
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const requireCjs = createRequire(import.meta.url);
const { createApplicationPortalsService, isOfficialHost, canonicalKey, cleanPortalTitle } = requireCjs("../lib/application-portals-service.js");
ok(isOfficialHost("newservice.gov.bd") && isOfficialHost("job.teletalk.com.bd"), "official hosts accepted");
ok(!isOfficialHost("news.google.com") && !isOfficialHost("example.com") && !isOfficialHost("fake-gov.bd.evil.com"), "news/private/lookalike hosts rejected");
ok(!service.includes("news.google.com/rss"), "Google News is not a discovery source");
ok(service.includes("daily-on-access") && service.includes("OFFICIAL_SOURCES"), "daily official discovery wired");

const htmlResp = (html, status = 200, headers = {}) => new Response(html, { status, headers: { "content-type": "text/html", ...headers } });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-portals-"));
fs.writeFileSync(path.join(tmp, "application-portals.json"), JSON.stringify({
  discovered: [
    { id: "old-news", title: "Old news", url: "https://news.google.com/rss/articles/x", domain: "news.google.com", isAutoDiscovered: true },
    { id: "old-good", title: "Existing official service", url: "https://existing.gov.bd/apply", domain: "existing.gov.bd", isAutoDiscovered: true }
  ],
  lastSyncedAt: null
}));
let clock = Date.parse("2026-12-28T00:00:00Z");
const pages = new Map([
  ["https://bangladesh.gov.bd/", `<a href="https://newgrant.gov.bd/apply">নতুন অনুদান আবেদন পোর্টাল</a>
    <a href="https://news.google.com/rss/articles/y">আবেদন খবর</a>
    <a href="https://private.example.com/apply">Private apply</a>
    <a href="http://insecure.gov.bd/apply">Insecure apply</a>
    <a href="https://existing.gov.bd/apply">Existing apply</a>
    <a href="https://known.gov.bd/apply">Known apply</a>
    <a href="https://notice.gov.bd/file.pdf">আবেদন নোটিশ PDF</a>
    <a href="https://random.gov.bd/about">About office</a>
    <a href="https://redirect.gov.bd/apply">Redirect apply portal</a>`],
  ["https://newgrant.gov.bd/apply", `<title>নতুন অনুদান আবেদন</title><meta name="description" content="অনলাইন আবেদন">`],
  ["https://random.gov.bd/about", `<title>About</title>`]
]);
const mockFetch = async (url) => {
  const u = String(url);
  if (u === "https://redirect.gov.bd/apply") return new Response("", { status: 302, headers: { location: "https://news.google.com/apply" } });
  if (pages.has(u)) return htmlResp(pages.get(u));
  return htmlResp("not found", 404);
};
const svc = createApplicationPortalsService(tmp, {
  fetchImpl: mockFetch, now: () => clock, autoStart: false,
  sources: [{ name: "বাংলাদেশ জাতীয় তথ্য বাতায়ন", category: "সরকারি সেবা", url: "https://bangladesh.gov.bd/" }],
  knownUrls: ["https://known.gov.bd/apply"]
});
ok(svc.getSnapshot().discovered.length === 1, "old Google News auto entry quarantined, good cache preserved");
const sync1 = await svc.syncFromLiveFeeds();
ok(sync1.addedCount === 1, `only verified new official portal added, got ${sync1.addedCount}`);
const snap = svc.getSnapshot();
ok(snap.discovered.some((i) => i.url === "https://newgrant.gov.bd/apply" && /অফিসিয়াল/.test(i.description)), "Bengali verified metadata present");
ok(!snap.discovered.some((i) => /news\.google|private\.example|insecure|known\.gov|redirect\.gov/.test(i.url)), "uncertain/news/private/http/duplicate rejected");
const sync2 = await svc.syncFromLiveFeeds();
ok(sync2.throttled === true && sync2.addedCount === 0, "daily throttle prevents repeat discovery");
clock += 25 * 60 * 60 * 1000;
const failing = createApplicationPortalsService(tmp, {
  fetchImpl: async () => { throw new Error("offline"); }, now: () => clock, autoStart: false,
  sources: [{ name: "Official", category: "সরকারি সেবা", url: "https://bangladesh.gov.bd/" }]
});
const beforeCount = failing.getSnapshot().discovered.length;
const syncFail = await failing.syncFromLiveFeeds();
ok(syncFail.failed === true && failing.getSnapshot().discovered.length === beforeCount, "source failure preserves cached portals");
ok(fs.existsSync(path.join(tmp, "application-portals-audit.jsonl")), "audit log written");
await assert.rejects(() => svc.fetchWebsitePreview("https://private.example.com/"), /preview/, "arbitrary preview fetch rejected");
await assert.rejects(() => svc.addCustomPortal({ url: "http://example.com" }), /HTTPS/, "custom portal requires HTTPS");

// Canonical variants + EPST duplicate + scraped-headline titles.
for (const variant of [
  "https://www.epst.gov.bd/", "https://epst.gov.bd/index.php",
  "https://EPST.gov.bd/home/?utm_source=notice&fbclid=x",
  "https://epst.gov.bd/default.aspx?PHPSESSID=abc"
]) ok(canonicalKey(variant) === "epst.gov.bd/", `canonical variant ${variant}`);
ok(canonicalKey("https://epst.gov.bd/Apply/?b=2&a=1") === canonicalKey("https://www.epst.gov.bd/apply?a=1&b=2&utm_medium=x"), "path/query canonical variants dedupe");
ok(cleanPortalTitle("১২. EPST প্রাথমিক শিক্ষক নিয়োগ বিজ্ঞপ্তি প্রকাশিত — আবেদন শুরু, শেষ তারিখ ৩০/১২/২০২৬ | বাংলাদেশ সরকার", "epst.gov.bd") === "EPST প্রাথমিক শিক্ষক", "scraped Bengali headline cleaned");
ok(cleanPortalTitle("New Grant Application Portal - Apply Online Now | Official Website", "newgrant.gov.bd") === "New Grant Application Portal", "scraped English headline cleaned");
ok(cleanPortalTitle("Home Page", "epst.gov.bd") === "EPST পোর্টাল", "generic scraped title falls back to acronym");
ok(home.includes("INITIAL_APPLICATION_PORTALS,") && home.includes("host-acronym"), "UI curated-first canonical/acronym dedupe");

const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-portals-epst-"));
fs.writeFileSync(path.join(tmp2, "application-portals.json"), JSON.stringify({ discovered: [
  { id: "epst-1", title: "EPST প্রাথমিক শিক্ষক নিয়োগ বিজ্ঞপ্তি প্রকাশিত — আবেদন শুরু | সরকার", url: "https://www.epst.gov.bd/", domain: "epst.gov.bd", isAutoDiscovered: true },
  { id: "epst-2", title: "EPST Apply Online", url: "https://epst.gov.bd/index.php?utm_source=x", domain: "www.epst.gov.bd", isAutoDiscovered: true },
  { id: "epst-3", title: "EPST পোর্টাল", url: "https://epst.gov.bd/home", domain: "epst.gov.bd", isAutoDiscovered: true }
], lastSyncedAt: null }));
const epstSvc = createApplicationPortalsService(tmp2, { fetchImpl: async () => htmlResp(""), autoStart: false, sources: [] });
const epstItems = epstSvc.getSnapshot().discovered;
ok(epstItems.length === 1 && epstItems[0].title === "EPST প্রাথমিক শিক্ষক", `cached EPST duplicates collapsed + title cleaned, got ${JSON.stringify(epstItems.map(i=>[i.url,i.title]))}`);
// Cached scraped headlines/truncated titles clean on load, without sync.
ok(cleanPortalTitle("#9 GLOBALLY IN TOTAL MOBILE CONNECTIONS $2.1B IT SERVICES MARKET BY", "investbangladesh.gov.bd", "https://investbangladesh.gov.bd/investment-sector/it-it-enabled-services") === "Invest Bangladesh: IT & IT Enabled Services", "cached stat headline becomes portal name");
ok(cleanPortalTitle("Enhancing Professional Skills of Teachers (EPST) Scheme, SEDP, NAEM এর", "dshe.gov.bd") === "Enhancing Professional Skills of Teachers (EPST) Scheme, SEDP, NAEM", "cached truncated dangling title cleaned");
ok(cleanPortalTitle("EFT Application/Bill Submit for February", "dshe.gov.bd") === "EFT Application/Bill Submit", "cached month-truncated title cleaned");
const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-portals-headline-"));
fs.writeFileSync(path.join(tmp3, "application-portals.json"), JSON.stringify({ discovered: [
  { id: "h1", title: "#9 GLOBALLY IN TOTAL MOBILE CONNECTIONS $2.1B IT SERVICES MARKET BY", url: "https://investbangladesh.gov.bd/investment-sector/it-it-enabled-services", domain: "investbangladesh.gov.bd", isAutoDiscovered: true }
], lastSyncedAt: "2026-12-28T14:00:47.317Z" }));
const headlineSvc = createApplicationPortalsService(tmp3, { fetchImpl: async () => htmlResp(""), autoStart: false, sources: [] });
ok(headlineSvc.getSnapshot().discovered[0].title === "Invest Bangladesh: IT & IT Enabled Services", "snapshot cleans cached headline title");
ok(JSON.parse(fs.readFileSync(path.join(tmp3, "application-portals.json"), "utf8")).discovered[0].title === "Invest Bangladesh: IT & IT Enabled Services", "cleaned cached title written back on load");

// Synced portals survive a restart (empty local disk) via shared store.
const sharedData = new Map();
const fakeShared = {
  async get(coll, id) { return sharedData.get(`${coll}/${id}`) || null; },
  async set(coll, id, obj) { sharedData.set(`${coll}/${id}`, JSON.parse(JSON.stringify(obj))); return true; }
};
const tmp4 = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-portals-shared-a-"));
const sharedSvcA = createApplicationPortalsService(tmp4, {
  fetchImpl: mockFetch, now: () => clock, autoStart: false, sharedStore: fakeShared,
  sources: [{ name: "বাংলাদেশ জাতীয় তথ্য বাতায়ন", category: "সরকারি সেবা", url: "https://bangladesh.gov.bd/" }],
  knownUrls: ["https://known.gov.bd/apply"]
});
const sharedSync = await sharedSvcA.syncFromLiveFeeds({ force: true });
ok(sharedSync.addedCount >= 1 && sharedData.size === 1, "sync persists portals to shared store");
const tmp5 = fs.mkdtempSync(path.join(os.tmpdir(), "sbh-portals-shared-b-")); // fresh disk = Render restart
const sharedSvcB = createApplicationPortalsService(tmp5, {
  fetchImpl: async () => { throw new Error("offline"); }, now: () => clock, autoStart: false, sharedStore: fakeShared, sources: []
});
await sharedSvcB.ensureLoaded();
ok(sharedSvcB.getSnapshot().discovered.length === sharedSvcA.getSnapshot().discovered.length, "synced count restored after restart without manual sync");
ok(sharedSvcB.getSnapshot().lastSyncedAt === sharedSvcA.getSnapshot().lastSyncedAt, "lastSyncedAt restored after restart");
ok(home.includes("sera-application-portals-cache-v1") && home.includes("mergePortalSnapshot"), "browser cache prevents reload count drop");
ok(fs.readFileSync("firestore.rules", "utf8").includes("'hubPortals'"), "Firestore rules allow hubPortals shared cache");
ok(fs.readFileSync("server.js", "utf8").includes("createPortalSharedStore"), "server wires shared portal persistence");
console.log(`application-portals-auto: ${checks} total checks passed`);
