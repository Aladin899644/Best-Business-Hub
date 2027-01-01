import assert from "node:assert";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const landing = read("landing.html");
ok(landing.includes("<title>সেরা বিজনেস হাব | অনলাইন বিজনেস ম্যানেজমেন্ট</title>"), "exact title");
ok(landing.includes("সেরা বিজনেস হাব একটি আধুনিক অনলাইন বিজনেস ম্যানেজমেন্ট প্ল্যাটফর্ম"), "exact description");
ok(landing.includes('<link rel="canonical" href="https://sera-business-hub.onrender.com/">'), "canonical render");
ok(landing.includes('property="og:title"') && landing.includes('name="twitter:card"'), "og + twitter");
for (const t of ["WebSite", "Organization", "WebApplication"]) ok(landing.includes(`"@type":"${t}"`), `schema ${t}`);
ok(!/aggregateRating|reviewCount|ratingValue/.test(landing), "no fake reviews/ratings");
for (const kw of ["সেরা বিজনেস হাব", "Sera Business Hub", "Photo Studio BD"]) ok(landing.includes(kw), `keyword ${kw}`);
for (const sec of ["বাকি খাতা", "ব্যাকগ্রাউন্ড রিমুভার", "পাসপোর্ট", "JARVIS", "সাধারণ জিজ্ঞাসা", "৳২০০"]) ok(landing.includes(sec), `section ${sec}`);
ok(landing.includes('href="/login"') && landing.includes('href="/customer"'), "login + customer links");
ok(!landing.includes("businesshisab.pages.dev"), "no old domain on landing");
ok(landing.length < 40000, "landing lightweight");

const robots = read("robots.txt");
ok(robots.includes("Sitemap: https://sera-business-hub.onrender.com/sitemap.xml"), "robots sitemap render");
for (const d of ["/studio", "/admin", "/account", "/api/"]) ok(robots.includes(`Disallow: ${d}`), `robots disallow ${d}`);

const sitemap = read("sitemap.xml");
ok(sitemap.includes("<loc>https://sera-business-hub.onrender.com/</loc>"), "sitemap home");
ok(!/studio|admin|account|login/.test(sitemap), "sitemap public only");

const manifest = JSON.parse(read("manifest.webmanifest"));
ok(manifest.start_url === "/login" && manifest.name === "সেরা বিজনেস হাব", "manifest app start login");
ok(manifest.icons.length >= 3, "manifest icons");

const index = read("index.html");
ok(index.includes('<meta name="robots" content="noindex, nofollow">'), "app shell noindex");
ok(!index.includes("businesshisab.pages.dev"), "index canonical updated");

const server = read("server.js");
ok(server.includes('sendCachedHtml(req, res, path.join(__dirname, "landing.html")'), "root serves landing");
ok(server.includes('"x-robots-tag", "noindex, nofollow"'), "private noindex header");
ok(server.includes('app.get("/manifest.json"'), "manifest.json alias");
ok(server.includes('app.get("/landing.html"'), "landing duplicate redirect");

const sw = read("service-worker.js");
ok(!sw.includes("./landing.html") && sw.includes("sera-business-hub-v154"), "sw no duplicate landing precache + version bump");

// Tool cards: every #tools card is a whole-card link to a real route
const toolsSection = landing.slice(landing.indexOf('<section id="tools">'), landing.indexOf("</section>", landing.indexOf('<section id="tools">')));
const cardHrefs = [...toolsSection.matchAll(/<a class="card" href="([^"]+)">/g)].map(m => m[1]);
ok(cardHrefs.length === 6, "all 6 tool cards are clickable links");
ok(JSON.stringify(cardHrefs) === JSON.stringify(["/photo-studio","/photo-studio","/ocr","/ai-studio","/tools","/login?next=%2Fstudio-hub%23application-portals"]), "tool cards use real existing routes");
ok(!toolsSection.includes("<article"), "no unlinked tool card articles");
ok(!/href="#"/.test(landing), "no placeholder href=# links");
for (const route of ["/photo-studio","/ocr","/ai-studio","/tools","/studio-hub"]) ok(server.includes(`"${route}"`), `server serves ${route}`);
// Upper service cards: premium whole-card links to real existing app routes
const servicesSection = landing.slice(landing.indexOf('<div class="services">'), landing.indexOf('<section id="about">'));
const serviceHrefs = [...servicesSection.matchAll(/<a class="scard" href="([^"]+)"/g)].map(m => m[1]);
ok(serviceHrefs.length === 6, "all 6 upper service cards are clickable links");
ok(JSON.stringify(serviceHrefs) === JSON.stringify(["/studio/due","/photo-studio","/studio/products","/studio/dashboard","/login?signup=1","/tools"]), "service cards use real existing routes, no in-page scroll links");
ok(!/href="#(?:features|tools|price)"/.test(servicesSection), "service cards do not scroll to landing sections");
ok((servicesSection.match(/class="open"/g) || []).length === 6, "every service card shows an open action");
ok(landing.includes(".scard:hover,.scard:focus-visible") && landing.includes("rgba(0,208,132,.78)"), "service cards premium navy/emerald hover + focus");
const appScript = read("script.js");
for (const page of ["due","products","dashboard"]) ok(appScript.includes(`"${page}"`) && index.includes(`id="page-${page}"`), `existing app page ${page} backs /studio/${page}`);
ok(server.includes('"/photo-studio"') && server.includes('"/tools"'), "server serves studio + tools service routes");
ok(server.includes("/(?:login|shop-select|customer|studio"), "server serves login + studio app routes");

// Cache: HTML revalidates, versioned assets immutable, SW network-first
ok(server.includes('app.get("/", (req, res) => {') && server.includes('"no-cache, must-revalidate"'), "landing HTML no-cache revalidate");
ok(server.includes('variant: "landing"') && server.includes('options.cacheControl || "no-cache, must-revalidate"'), "landing HTML revalidates, no stale landing cache");
ok(server.includes("max-age=31536000, immutable"), "versioned assets immutable");
ok(sw.includes("networkFirst") && !sw.includes("1200"), "SW navigation network-first, no 1.2s stale race");
ok(sw.includes('? "default" : "reload"'), "SW precache reloads HTML, reuses immutable versioned cache");
ok(sw.includes("skipWaiting") && sw.includes("clients.claim"), "SW safe update preserved");

console.log(`seo-landing: ${n} checks passed`);
// audit fixes: real nav routes, portal anchor, AI outfit tool, PDF fallback
ok(landing.includes('href="/ai-studio"') && landing.includes('href="/login?next=%2Fstudio-hub%23application-portals"'), "landing nav/portal real routes");
const scriptJs = read("script.js");
ok(scriptJs.includes("canvasPagesToPdfBlob") && scriptJs.includes("ensurePdfLibs") && !scriptJs.includes("jsPDF unavailable"), "PDF report fallback without CDN jsPDF");
const toolsTs = read("src/data/tools.ts");
ok(toolsTs.includes("AI স্মার্ট ফটো ও আউটফিট স্টুডিও") && toolsTs.includes('targetModule: "ai-studio"'), "AI outfit studio in tool list");
console.log("seo-landing audit checks passed");
// PDF fit-to-page: fixed table layout so right column never cropped
ok((scriptJs.match(/table-layout:fixed/g)||[]).length>=2, "due + monthly PDF tables fixed layout");
ok(scriptJs.includes("colWidths=acc?[5,18,16,14,16,16,15]:[4,14,12,26,8,12,12,12]"), "due PDF column widths sum to page");
ok(scriptJs.includes("addCanvasFitToPage") && !scriptJs.includes("Math.min(297"), "PDF image fit-to-page preserving aspect");
ok(scriptJs.includes("overflow-wrap:anywhere"), "PDF cells wrap inside page width");
console.log("seo-landing pdf-fit checks passed");
