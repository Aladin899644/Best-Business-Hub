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
ok(server.includes('res.sendFile(path.join(__dirname, "landing.html"))'), "root serves landing");
ok(server.includes('"x-robots-tag", "noindex, nofollow"'), "private noindex header");
ok(server.includes('app.get("/manifest.json"'), "manifest.json alias");
ok(server.includes('app.get("/landing.html"'), "landing duplicate redirect");

const sw = read("service-worker.js");
ok(sw.includes('"./landing.html"') && sw.includes("sera-business-hub-v117"), "sw landing + version bump");

console.log(`seo-landing: ${n} checks passed`);
