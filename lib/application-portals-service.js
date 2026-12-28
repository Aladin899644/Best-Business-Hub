"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const net = require("net");

const VALID_CATEGORIES = new Set([
  "সরকারি সেবা", "সরকারি চাকরি", "বেসরকারি চাকরি", "ভর্তি", "শিক্ষা",
  "স্কলারশিপ", "ভূমি ও আইন", "ব্যাংক ও কর", "স্বাস্থ্য ও সমাজসেবা",
  "যানবাহন ও ইউটিলিটি"
]);

// Only first-party official pages are discovery sources. News/search
// aggregators (including Google News) are never sources or portal URLs.
const OFFICIAL_SOURCES = [
  { name: "বাংলাদেশ জাতীয় তথ্য বাতায়ন", category: "সরকারি সেবা", url: "https://bangladesh.gov.bd/" },
  { name: "মাইগভ", category: "সরকারি সেবা", url: "https://www.mygov.bd/" },
  { name: "টেলিটক অল জবস", category: "সরকারি চাকরি", url: "https://alljobs.teletalk.com.bd/" },
  { name: "বাংলাদেশ সরকারি কর্ম কমিশন", category: "সরকারি চাকরি", url: "https://www.bpsc.gov.bd/" },
  { name: "মাধ্যমিক ও উচ্চ শিক্ষা অধিদপ্তর", category: "শিক্ষা", url: "https://dshe.gov.bd/" },
  { name: "প্রাথমিক শিক্ষা অধিদপ্তর", category: "সরকারি চাকরি", url: "https://dpe.gov.bd/" },
  { name: "মাধ্যমিক ও উচ্চ শিক্ষা বিভাগ", category: "ভর্তি", url: "https://shed.gov.bd/" },
  { name: "ভূমি মন্ত্রণালয়", category: "ভূমি ও আইন", url: "https://land.gov.bd/" },
  { name: "জাতীয় রাজস্ব বোর্ড", category: "ব্যাংক ও কর", url: "https://nbr.gov.bd/" },
  { name: "স্বাস্থ্য অধিদপ্তর", category: "স্বাস্থ্য ও সমাজসেবা", url: "https://dghs.gov.bd/" },
  { name: "সমাজসেবা অধিদপ্তর", category: "স্বাস্থ্য ও সমাজসেবা", url: "https://dss.gov.bd/" },
  { name: "বিআরটিএ", category: "যানবাহন ও ইউটিলিটি", url: "https://brta.gov.bd/" },
  { name: "বাংলাদেশ ব্যাংক", category: "ব্যাংক ও কর", url: "https://www.bb.org.bd/" },
  { name: "ইনভেস্ট বাংলাদেশ", category: "ব্যাংক ও কর", url: "https://investbangladesh.gov.bd/" }
];

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const MAX_AUTO_ITEMS = 80;
const MAX_ADDED_PER_SYNC = 20;
const MAX_CANDIDATES_TO_VERIFY = 32;
const BLOCKED_HOSTS = /(^|\.)(news\.google\.com|google\.com|facebook\.com|youtube\.com|twitter\.com|x\.com|linkedin\.com)$/i;
const APPLICATION_RE = /(apply|application|admission|recruit|circular|registration|register|result|exam|service|portal|e-?service|online|আবেদন|ভর্তি|নিয়োগ|বিজ্ঞপ্তি|নিবন্ধন|ফলাফল|পরীক্ষা|সেবা|পোর্টাল|অনলাইন)/i;
const REJECT_RE = /(logout|privacy|terms|contact|sitemap|tender|procurement|photo.?gallery|video|facebook|youtube|গোপনীয়তা|যোগাযোগ|দরপত্র)/i;
const STRONG_APPLICATION_RE = /(apply|application|admission|recruit|circular|registration|register|result|আবেদন|ভর্তি|নিয়োগ|বিজ্ঞপ্তি|নিবন্ধন|ফলাফল)/i;
const GENERIC_TITLE_RE = /^(services?|e-?services?|portal|web portal|online|directory|.*directory|registration|রেজিস্ট্রেশন|ই-?সেবাসমূহ|কেন্দ্রীয় ই-সেবাসমূহ|সেবাসমূহ|অনলাইন সেবা|সেবা সহজিকরণ.*|প্রয়োজনীয় তথ্য ও সেবা.*|জাতীয় পোর্টাল পরিষেবা.*)$/i;

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return true;
  const ipType = net.isIP(host);
  if (ipType === 4) {
    const p = host.split(".").map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168);
  }
  if (ipType === 6) return host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
  return false;
}

function isOfficialHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^www\./, "");
  if (!host || isPrivateOrLocalHost(host) || BLOCKED_HOSTS.test(host)) return false;
  return host.endsWith(".gov.bd") || host === "gov.bd" ||
    host.endsWith(".teletalk.com.bd") || host === "teletalk.com.bd" ||
    host.endsWith(".edu.bd") || host.endsWith(".ac.bd") ||
    host.endsWith(".mil.bd") || host === "bb.org.bd" || host.endsWith(".bb.org.bd") ||
    host === "mygov.bd" || host.endsWith(".mygov.bd");
}

function normalizeHttpsUrl(raw, base) {
  try {
    const parsed = new URL(String(raw || "").trim(), base);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (isPrivateOrLocalHost(parsed.hostname) || BLOCKED_HOSTS.test(parsed.hostname)) return null;
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_)/i.test(key)) parsed.searchParams.delete(key);
    }
    return parsed;
  } catch { return null; }
}

function canonicalKey(raw) {
  const parsed = normalizeHttpsUrl(raw);
  if (!parsed) return "";
  let pathname = parsed.pathname.replace(/\/{2,}/g, "/");
  try { pathname = decodeURIComponent(pathname); } catch {}
  pathname = pathname
    .replace(/\/(?:index|default|home)(?:\.(?:php|html?|aspx?|jsp))?\/?$/i, "")
    .replace(/\/+$/, "") || "/";
  const params = [...parsed.searchParams.entries()]
    .filter(([key]) => !/^(utm_|fbclid|gclid|mc_|phpsessid|sessionid|jsessionid|sid|ref|source)$/i.test(key))
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  const host = parsed.hostname.replace(/^www\./i, "").replace(/\.$/, "").toLowerCase();
  return `${host}${pathname.toLowerCase()}${query}`;
}

const HEADLINE_NOISE_RE = /(?:আবেদন\s*(?:শুরু|শেষ|করুন|চলছে)|শেষ\s*তারিখ|বিজ্ঞপ্তি\s*প্রকাশ(?:িত)?|প্রকাশিত|নিয়োগ\s*বিজ্ঞপ্তি|ভর্তি\s*বিজ্ঞপ্তি|apply\s*(?:online|now)|application\s*(?:started|deadline|last\s*date)|last\s*date|deadline|circular\s*(?:published)?|official\s*(?:website|portal)|homepage|home\s*page)/gi;
const DANGLING_TITLE_RE = /(?:\s+(?:এর|এবং|ও|জন্য|থেকে|and|or|of|for|by|to|the|a|an|in|on|with))+\s*$/i;
function titleFromUrl(rawUrl, domain = "") {
  try {
    const parsed = new URL(String(rawUrl || ""));
    const parts = parsed.pathname.split("/").map((x) => {
      try { return decodeURIComponent(x); } catch { return x; }
    }).filter((x) => x && !/^(?:pages?|news|forms?|files?|static-pages|views|en|bn|index|home)$/i.test(x) && !/^[a-f0-9]{16,}$/i.test(x));
    let slug = parts[parts.length - 1] || "";
    // Long notice slugs are not portal names; the parent section is.
    if (slug.length > 48 && parts.length > 1) slug = parts[parts.length - 2];
    slug = slug.replace(/\.(?:php|html?|aspx?|jsp)$/i, "").replace(/[-_]+/g, " ").trim();
    if (!slug || slug.length < 3) return "";
    const acronyms = new Set(["it", "ict", "fdi", "nid", "voa", "epst", "eft", "dshe", "dpe", "bpsc", "brta", "nbr"]);
    let label = slug.split(/\s+/).map((word) => acronyms.has(word.toLowerCase()) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
    label = label.replace(/\bIT IT\b/g, "IT & IT");
    const hostLabel = String(domain || parsed.hostname).replace(/^www\./i, "").split(".")[0];
    if (/investbangladesh/i.test(hostLabel) && !/invest/i.test(label)) label = `Invest Bangladesh: ${label}`;
    return label;
  } catch { return ""; }
}
function cleanPortalTitle(raw, domain = "", rawUrl = "") {
  let title = decodeHtmlEntities(String(raw || "").replace(/<[^>]+>/g, " "))
    .replace(/\[[^\]]*(?:\d{1,2}[-/ ]\d{1,2}[-/ ]\d{2,4}|তারিখ)[^\]]*\]/gi, " ")
    .replace(/^\s*(?:#\s*)?[\d০-৯]{1,3}(?:st|nd|rd|th)?\s*(?:[.)\-]\s*|\s+)/i, "")
    .replace(/^\s*[-–—•]\s*/, "")
    .replace(/[\d০-৯]{1,2}[-/][\d০-৯]{1,2}[-/][\d০-৯]{2,4}/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/২০[০-৯]{2}/g, " ")
    .replace(/(?:\.{3}|…)+\s*$/g, "");
  const segments = title.split(/\s*(?:\||–|—|::| - )\s*/).map((x) => x.trim()).filter(Boolean);
  if (segments.length > 1) {
    const meaningful = segments.filter((x) => !GENERIC_TITLE_RE.test(x) && !/^(?:bangladesh|government|govt\.?|official|বাংলাদেশ সরকার|গণপ্রজাতন্ত্রী বাংলাদেশ সরকার)$/i.test(x));
    title = (meaningful[0] || segments[0]); // first segment is the name; later ones are source/headline suffixes (idempotent on re-clean)
  }
  title = title
    .replace(HEADLINE_NOISE_RE, " ")
    .replace(/\b(?:সরকারি|বেসরকারি)?\s*(?:চাকরির|নিয়োগের)?\s*খবর\b/gi, " ")
    .replace(/[\s:;,।\-–—|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(DANGLING_TITLE_RE, "")
    .replace(/\s+for\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)$/i, "")
    .trim();
  const letters = title.replace(/[^A-Za-z]/g, "");
  const shoutyHeadline = letters.length >= 18 && letters === letters.toUpperCase();
  const statHeadline = /(?:globally|market\s+by|\$\s*[\d.]+\s*[bmk]\b|ranking|ranked|connections)/i.test(title);
  if ((shoutyHeadline || statHeadline) && rawUrl) {
    const derived = titleFromUrl(rawUrl, domain);
    if (derived) title = derived;
  }
  // Scraped headlines are sentences; keep the identifying head, not the
  // whole notice, and never leave a dangling conjunction behind.
  if (title.length > 72) title = title.slice(0, 72).replace(/\s+\S*$/, "").replace(DANGLING_TITLE_RE, "").trim();
  if (!title || title.length < 3 || GENERIC_TITLE_RE.test(title)) {
    const derived = titleFromUrl(rawUrl, domain);
    if (derived) return derived;
    const label = String(domain || "").replace(/^www\./i, "").split(".")[0].replace(/[-_]+/g, " ").trim();
    title = label ? `${label.length <= 6 ? label.toUpperCase() : label} পোর্টাল` : "অফিসিয়াল পোর্টাল";
  }
  if (/^edirectory\b/i.test(title)) title = title.replace(/^edirectory\b/i, "E-Directory");
  return title;
}
function portalIdentityKeys(item) {
  const keys = [];
  const urlKey = canonicalKey(item?.url);
  if (urlKey) keys.push(`url:${urlKey}`);
  const host = String(item?.domain || "").replace(/^www\./i, "").toLowerCase() ||
    (urlKey ? urlKey.split("/")[0] : "");
  const title = cleanPortalTitle(item?.title || "", host, item?.url || "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (host && title) keys.push(`host-title:${host}|${title}`);
  const acronym = title.match(/\b[a-z]{3,8}\b/)?.[0];
  if (host && acronym) keys.push(`host-acronym:${host}|${acronym}`);
  return keys;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ").trim();
}
function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));
}
function extractTagValue(html, tag) {
  const m = String(html || "").match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? stripTags(m[1]) : "";
}
function extractMetaAttr(html, attrName, attrVal) {
  const patterns = [
    new RegExp(`<meta[^>]*${attrName}=["']${attrVal}["'][^>]*content=["']([^"']+)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]*content=["']([^"']+)["'][^>]*${attrName}=["']${attrVal}["'][^>]*>`, "i")
  ];
  for (const re of patterns) { const m = String(html || "").match(re); if (m?.[1]) return decodeHtmlEntities(m[1]); }
  return "";
}
function extractIconHref(html) {
  const m = String(html || "").match(/<link[^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>/i) ||
    String(html || "").match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/i);
  return m?.[1] ? decodeHtmlEntities(m[1]) : "";
}
function resolveAbsoluteImageUrl(candidate, baseUrl) {
  const parsed = candidate ? normalizeHttpsUrl(candidate, baseUrl) : null;
  return parsed ? parsed.toString() : "";
}
function getFaviconUrl(domain) {
  const clean = String(domain || "").replace(/^www\./i, "").trim();
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(clean)}&sz=128`;
}
function inferCategory(text, fallback) {
  const s = String(text || "").toLowerCase();
  if (/(mutation|namjari|khatian|eporcha|ldtax|land\.gov|judiciary|নামজারি|খতিয়ান|ভূমি|আদালত)/i.test(s)) return "ভূমি ও আইন";
  if (/(etax|incometax|nbr|vat|trade ?licen|ekpay|bank|invest|আয়কর|ট্রেড লাইসেন্স|বিনিয়োগ|প্রণোদনা)/i.test(s)) return "ব্যাংক ও কর";
  if (/(bhata|allowance|dghs|surokkha|social|ভাতা|সমাজসেবা|টিকা|স্বাস্থ্য)/i.test(s)) return "স্বাস্থ্য ও সমাজসেবা";
  if (/(brta|driving|railway|dpdc|desco|nesco|wasa|titas|ড্রাইভিং|বিদ্যুৎ|গ্যাস)/i.test(s)) return "যানবাহন ও ইউটিলিটি";
  if (/(scholarship|fellowship|stipend|বৃত্তি|উপবৃত্তি|স্কলারশিপ)/i.test(s)) return "স্কলারশিপ";
  if (/(admission|ভর্তি|xiclass|bteb|dgme|mbbs|honours|অনার্স)/i.test(s)) return "ভর্তি";
  if (/(nidw|bdris|epassport|visa\.gov|police clearance|prottoyon|mygov|জন্মনিবন্ধন|পাসপোর্ট|ভিসা|নাগরিক)/i.test(s)) return "সরকারি সেবা";
  if (/(teletalk|bpsc|bcs|ntrca|dpe|recruit|circular|নিয়োগ|বিসিএস|চাকরি)/i.test(s)) return "সরকারি চাকরি";
  if (/(result|exam|board|education|ফলাফল|পরীক্ষা|শিক্ষা)/i.test(s)) return "শিক্ষা";
  return VALID_CATEGORIES.has(fallback) ? fallback : "সরকারি সেবা";
}
function extractAnchors(html, baseUrl) {
  const out = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ""))) && out.length < 800) {
    const parsed = normalizeHttpsUrl(decodeHtmlEntities(m[1]), baseUrl);
    if (!parsed) continue;
    out.push({ url: parsed.toString(), text: stripTags(m[2]).slice(0, 180) });
  }
  return out;
}
function loadKnownUrls(explicit) {
  const urls = new Set((explicit || []).map(canonicalKey).filter(Boolean));
  try {
    const dataFile = path.join(__dirname, "..", "src", "data", "applicationPortals.ts");
    const text = fs.readFileSync(dataFile, "utf8");
    for (const m of text.matchAll(/https:\/\/[^"'\s)]+/g)) {
      const key = canonicalKey(m[0]);
      if (key) urls.add(key);
    }
  } catch { /* UI still dedupes if source data is unavailable. */ }
  return urls;
}

function createApplicationPortalsService(storageDir, options = {}) {
  const portalsFile = path.join(storageDir, "application-portals.json");
  const backupFile = `${portalsFile}.bak`;
  const auditFile = path.join(storageDir, "application-portals-audit.jsonl");
  const previewsFile = path.join(storageDir, "portal-previews.json");
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || (() => Date.now());
  const sources = options.sources || OFFICIAL_SOURCES;
  const knownKeys = loadKnownUrls(options.knownUrls);
  const knownPreviewHosts = new Set([...knownKeys].map((k) => k.split("/")[0]));
  let state = { discovered: [], lastSyncedAt: null, lastAttemptAt: null, lastSyncSummary: null };
  let previewCache = {};
  let syncInFlight = null;
  // Render's local disk is ephemeral: a restart used to drop every
  // auto-synced portal until the next manual sync. Mirror the public
  // portal cache into the shared Firestore store (same mechanism as
  // hub credits/jobs) and merge it back on load, so reloads and new
  // instances keep the synced count.
  const sharedStore = options.sharedStore || null;
  const sharedCollection = options.sharedCollection || "hubPortals";
  const sharedId = options.sharedId || crypto.createHash("sha256").update("sera-business-hub:application-portals:v1").digest("hex");
  let sharedLoadPromise = null;
  let sharedLoaded = false;
  let persistQueue = Promise.resolve();

  function loadJsonSafe(filePath, fallback) {
    try { if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch {}
    return fallback;
  }
  function atomicSave(filePath, data) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      if (filePath === portalsFile && fs.existsSync(filePath)) fs.copyFileSync(filePath, backupFile);
      const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(tmp, filePath);
      return true;
    } catch { return false; }
  }
  function audit(event) {
    try {
      fs.mkdirSync(path.dirname(auditFile), { recursive: true });
      fs.appendFileSync(auditFile, `${JSON.stringify({ at: new Date(now()).toISOString(), ...event })}\n`, "utf8");
      const lines = fs.readFileSync(auditFile, "utf8").trim().split("\n");
      if (lines.length > 200) fs.writeFileSync(auditFile, `${lines.slice(-200).join("\n")}\n`, "utf8");
    } catch {}
  }
  function sanitizeItem(item) {
    if (!item || typeof item !== "object") return null;
    const parsed = normalizeHttpsUrl(item.url);
    if (!parsed) return null;
    const domain = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (item.isAutoDiscovered && !isOfficialHost(domain)) return null;
    if (!item.isUserAdded && !item.isAutoDiscovered && !isOfficialHost(domain)) return null;
    return {
      ...item,
      url: parsed.toString(), domain,
      title: cleanPortalTitle(item.title || domain, domain, item.url),
      organization: String(item.organization || domain).slice(0, 120),
      category: VALID_CATEGORIES.has(item.category) ? item.category : inferCategory(`${item.title} ${domain}`, "সরকারি সেবা"),
      description: String(item.description || `${domain} — অফিসিয়াল অনলাইন আবেদন ও তথ্য পোর্টাল।`).slice(0, 280),
      requirements: Array.isArray(item.requirements) ? item.requirements.slice(0, 4).map(String) : []
    };
  }
  function normalizeState(raw, { fromShared = false } = {}) {
    if (!raw || !Array.isArray(raw.discovered)) {
      return { discovered: [], lastSyncedAt: null, lastAttemptAt: null, lastSyncSummary: null };
    }
    const seen = new Set();
    const discovered = raw.discovered.map(sanitizeItem).filter((item) => {
      if (!item) return false;
      // Shared cache is public data: never let a shared write inject a
      // non-official "user added" portal into every visitor's list.
      if (fromShared && !isOfficialHost(item.domain)) return false;
      const key = canonicalKey(item.url);
      const identities = portalIdentityKeys(item);
      if (!key || knownKeys.has(key) || identities.some((id) => seen.has(id))) return false;
      identities.forEach((id) => seen.add(id));
      return true;
    });
    return {
      discovered,
      lastSyncedAt: raw.lastSyncedAt || null,
      lastAttemptAt: raw.lastAttemptAt || null,
      lastSyncSummary: raw.lastSyncSummary || null
    };
  }
  function mergeStates(primary, secondary) {
    const seen = new Set();
    const discovered = [];
    for (const item of [...(primary.discovered || []), ...(secondary.discovered || [])]) {
      const identities = portalIdentityKeys(item);
      if (identities.some((id) => seen.has(id))) continue;
      identities.forEach((id) => seen.add(id));
      discovered.push(item);
    }
    const time = (v) => (v ? new Date(v).getTime() || 0 : 0);
    const newer = time(primary.lastSyncedAt) >= time(secondary.lastSyncedAt) ? primary : secondary;
    return {
      discovered,
      lastSyncedAt: newer.lastSyncedAt || primary.lastSyncedAt || secondary.lastSyncedAt || null,
      lastAttemptAt: time(primary.lastAttemptAt) >= time(secondary.lastAttemptAt) ? primary.lastAttemptAt : secondary.lastAttemptAt,
      lastSyncSummary: newer.lastSyncSummary || primary.lastSyncSummary || secondary.lastSyncSummary || null
    };
  }
  function persistState(opts = {}) {
    const run = () => persistStateNow(opts);
    const result = persistQueue.then(run, run);
    persistQueue = result.catch(() => {});
    return result;
  }
  async function persistStateNow({ mergeShared = true } = {}) {
    const localSaved = atomicSave(portalsFile, state);
    let sharedSaved = false;
    if (sharedStore) {
      try {
        if (mergeShared) {
          const remoteRaw = await sharedStore.get(sharedCollection, sharedId, { fresh: true }).catch(() => null);
          if (remoteRaw) {
            state = mergeStates(state, normalizeState(remoteRaw, { fromShared: true }));
            atomicSave(portalsFile, state);
          }
        }
        sharedSaved = await sharedStore.set(sharedCollection, sharedId, {
          ...state,
          expiresAt: now() + 365 * DAY_MS
        }).catch(() => false);
      } catch { sharedSaved = false; }
    }
    return { localSaved, sharedSaved };
  }
  function persistInBackground() {
    persistState().catch(() => {});
  }
  async function ensureLoaded({ force = false } = {}) {
    if (!sharedStore || (sharedLoaded && !force)) return state;
    if (sharedLoadPromise) return sharedLoadPromise;
    sharedLoadPromise = (async () => {
      try {
        const remoteRaw = await Promise.race([
          sharedStore.get(sharedCollection, sharedId, { fresh: true }).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000))
        ]);
        if (remoteRaw) {
          const before = JSON.stringify(state);
          state = mergeStates(state, normalizeState(remoteRaw, { fromShared: true }));
          if (JSON.stringify(state) !== before) await persistState({ mergeShared: false });
        } else if (state.discovered.length || state.lastSyncedAt) {
          // First run with the shared store: seed it from local cache.
          await persistState({ mergeShared: false });
        }
      } catch { /* local/static portals remain available */ }
      sharedLoaded = true;
      return state;
    })();
    try { return await sharedLoadPromise; } finally { sharedLoadPromise = null; }
  }

  const loaded = loadJsonSafe(portalsFile, null) || loadJsonSafe(backupFile, null);
  if (loaded && Array.isArray(loaded.discovered)) {
    state = normalizeState(loaded);
    // Cached scraped-headline/truncated titles are cleaned on load and
    // written back immediately, so they do not wait for the next sync.
    if (JSON.stringify(state) !== JSON.stringify(loaded)) atomicSave(portalsFile, state);
  }
  const loadedPreviews = loadJsonSafe(previewsFile, null);
  if (loadedPreviews && typeof loadedPreviews === "object") previewCache = loadedPreviews;

  async function readLimited(resp, limit = 350000) {
    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const chunks = []; let total = 0;
      while (total < limit) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); total += value.length;
      }
      try { await reader.cancel(); } catch {}
      return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8").slice(0, limit);
    }
    return String(await resp.text()).slice(0, limit);
  }

  // Manual redirect handling: every hop is revalidated, so an official
  // page cannot bounce discovery/preview into a private or news host.
  async function fetchValidated(rawUrl, { officialOnly = false, timeoutMs = 8000, method = "GET" } = {}) {
    let current = normalizeHttpsUrl(rawUrl);
    if (!current || (officialOnly && !isOfficialHost(current.hostname))) throw new Error("অফিসিয়াল HTTPS লিংক নয়।");
    for (let hop = 0; hop <= 3; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let resp;
      try {
        resp = await fetchImpl(current.toString(), {
          signal: controller.signal, redirect: "manual", method,
          headers: { "user-agent": "Mozilla/5.0 (compatible; SeraBusinessHub-PortalDiscovery/2.0)", accept: "text/html,application/xhtml+xml" }
        });
      } finally { clearTimeout(timer); }
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const location = resp.headers.get("location");
        const next = location ? normalizeHttpsUrl(location, current.toString()) : null;
        if (!next || (officialOnly && !isOfficialHost(next.hostname))) throw new Error("অনিরাপদ redirect বাতিল হয়েছে।");
        current = next; continue;
      }
      return { resp, finalUrl: current };
    }
    throw new Error("অতিরিক্ত redirect বাতিল হয়েছে।");
  }

  async function fetchWebsitePreview(rawUrl, opts = {}) {
    const parsed = normalizeHttpsUrl(rawUrl);
    if (!parsed) throw new Error("সঠিক HTTPS ওয়েবসাইট লিংক দিন।");
    const domain = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const discoveredHosts = new Set(state.discovered.map((i) => i.domain));
    if (!opts.allowAnyHttps && !isOfficialHost(domain) && !knownPreviewHosts.has(domain) && !discoveredHosts.has(domain)) {
      throw new Error("শুধু তালিকাভুক্ত/অফিসিয়াল ওয়েবসাইটের preview নেওয়া যাবে।");
    }
    const cacheKey = parsed.origin + parsed.pathname;
    const cached = previewCache[cacheKey];
    if (!opts.force && cached?.fetchedAt && now() - cached.fetchedAt < DAY_MS) return cached;
    const result = { url: parsed.toString(), domain, title: "", description: "", imageUrl: "", logoUrl: getFaviconUrl(domain), fetchedAt: now() };
    try {
      const { resp, finalUrl } = await fetchValidated(parsed.toString(), { timeoutMs: 5500 });
      const ctype = String(resp.headers.get("content-type") || "").toLowerCase();
      if (resp.ok && (ctype.includes("text/html") || ctype.includes("application/xhtml"))) {
        const head = (await readLimited(resp, 90000)).slice(0, 90000);
        result.title = cleanPortalTitle(extractMetaAttr(head, "property", "og:title") || extractTagValue(head, "title"), domain, finalUrl.toString());
        result.description = (extractMetaAttr(head, "property", "og:description") || extractMetaAttr(head, "name", "description")).slice(0, 260);
        result.imageUrl = resolveAbsoluteImageUrl(extractMetaAttr(head, "property", "og:image") || extractMetaAttr(head, "name", "twitter:image"), finalUrl.toString());
        const icon = resolveAbsoluteImageUrl(extractIconHref(head), finalUrl.toString());
        if (icon) result.logoUrl = icon;
      }
    } catch { /* favicon fallback; preview failure never breaks portals */ }
    previewCache[cacheKey] = result;
    atomicSave(previewsFile, previewCache);
    return result;
  }

  function candidateFromAnchor(anchor, source) {
    const parsed = normalizeHttpsUrl(anchor.url);
    if (!parsed || !isOfficialHost(parsed.hostname)) return null;
    if (/\.(pdf|docx?|xlsx?|zip|jpe?g|png|gif|mp4)$/i.test(parsed.pathname)) return null;
    const text = `${anchor.text} ${parsed.hostname} ${parsed.pathname}`;
    if (REJECT_RE.test(text) || parsed.search || /(^|\.)idp(-|\.)|\/(login|signin|auth)(\/|$)|static-pages|all-eservices/i.test(`${parsed.hostname}${parsed.pathname}`)) return null; // filter/query pages are not portals
    if (GENERIC_TITLE_RE.test(anchor.text.trim())) return null;
    const sourceHost = new URL(source.url).hostname.replace(/^www\./i, "");
    const host = parsed.hostname.replace(/^www\./i, "");
    const teletalkJob = host.endsWith(".teletalk.com.bd") && host !== "alljobs.teletalk.com.bd";
    // A new portal is normally a distinct official host. Same-host pages
    // only qualify with a strong application-specific path/title, which
    // prevents generic ministry service/index pages flooding the list.
    if (host === sourceHost && !STRONG_APPLICATION_RE.test(`${anchor.text} ${parsed.pathname}`)) return null;
    if (host !== sourceHost && !teletalkJob && !APPLICATION_RE.test(text)) return null;
    const score = (teletalkJob ? 50 : 0) + (host !== sourceHost ? 30 : 0) +
      (parsed.pathname === "/" ? 15 : 0) + (STRONG_APPLICATION_RE.test(text) ? 20 : 0);
    const key = canonicalKey(parsed.toString());
    if (!key || knownKeys.has(key)) return null;
    return { url: parsed.toString(), key, anchorText: anchor.text, source, score };
  }

  async function verifyCandidate(candidate) {
    // Fast path: official source anchor already supplies application
    // evidence; HEAD proves the official HTTPS target is reachable.
    // Servers refusing HEAD fall through to a bounded GET.
    let head = null;
    try { head = await fetchValidated(candidate.url, { officialOnly: true, timeoutMs: 5000, method: "HEAD" }); } catch {}
    if (head?.resp?.ok && candidate.anchorText.length >= 8 && APPLICATION_RE.test(`${candidate.anchorText} ${head.finalUrl.pathname}`)) {
      const domain = head.finalUrl.hostname.replace(/^www\./i, "").toLowerCase();
      const category = inferCategory(`${candidate.anchorText} ${domain}`, candidate.source.category);
      return {
        id: `auto-${crypto.createHash("sha1").update(canonicalKey(head.finalUrl.toString())).digest("hex").slice(0, 16)}`,
        title: cleanPortalTitle(candidate.anchorText, domain, head.finalUrl.toString()), organization: candidate.source.name, category,
        url: head.finalUrl.toString(), domain,
        description: `${candidate.source.name}-এর অফিসিয়াল পেজ থেকে যাচাই করে স্বয়ংক্রিয়ভাবে যুক্ত ${category} পোর্টাল। আবেদনের শর্ত ও শেষ তারিখ মূল ওয়েবসাইটে দেখুন।`,
        requirements: ["মূল অফিসিয়াল পোর্টালে আবেদনের শেষ তারিখ ও যোগ্যতা যাচাই করুন", "প্রয়োজনীয় ছবি, স্বাক্ষর ও সনদ প্রস্তুত রাখুন"],
        logoUrl: getFaviconUrl(domain), isAutoDiscovered: true,
        addedAt: new Date(now()).toISOString().slice(0, 10),
        source: candidate.source.name, sourceUrl: candidate.source.url, verifiedAt: new Date(now()).toISOString()
      };
    }
    const { resp, finalUrl } = await fetchValidated(candidate.url, { officialOnly: true, timeoutMs: 6000 });
    if (!resp.ok) return null;
    const ctype = String(resp.headers.get("content-type") || "").toLowerCase();
    if (ctype && !ctype.includes("text/html") && !ctype.includes("application/xhtml")) return null;
    const html = await readLimited(resp, 180000);
    const pageTitle = (extractMetaAttr(html, "property", "og:title") || extractTagValue(html, "title")).trim();
    const description = (extractMetaAttr(html, "property", "og:description") || extractMetaAttr(html, "name", "description")).trim();
    const evidence = `${candidate.anchorText} ${pageTitle} ${description} ${finalUrl.hostname} ${finalUrl.pathname}`;
    if (REJECT_RE.test(evidence) || !APPLICATION_RE.test(evidence)) return null;
    const domain = finalUrl.hostname.replace(/^www\./i, "").toLowerCase();
    const rawTitle = candidate.anchorText.length >= 8 && candidate.anchorText.length <= 90 ? candidate.anchorText : pageTitle || candidate.anchorText || domain;
    const title = cleanPortalTitle(rawTitle, domain, finalUrl.toString());
    const category = inferCategory(evidence, candidate.source.category);
    const id = `auto-${crypto.createHash("sha1").update(canonicalKey(finalUrl.toString())).digest("hex").slice(0, 16)}`;
    return {
      id, title, organization: candidate.source.name, category,
      url: finalUrl.toString(), domain,
      description: `${candidate.source.name}-এর অফিসিয়াল পেজ থেকে যাচাই করে স্বয়ংক্রিয়ভাবে যুক্ত ${category} পোর্টাল। আবেদনের শর্ত ও শেষ তারিখ মূল ওয়েবসাইটে দেখুন।`,
      requirements: ["মূল অফিসিয়াল পোর্টালে আবেদনের শেষ তারিখ ও যোগ্যতা যাচাই করুন", "প্রয়োজনীয় ছবি, স্বাক্ষর ও সনদ প্রস্তুত রাখুন"],
      logoUrl: getFaviconUrl(domain), isAutoDiscovered: true,
      addedAt: new Date(now()).toISOString().slice(0, 10),
      source: candidate.source.name, sourceUrl: candidate.source.url, verifiedAt: new Date(now()).toISOString()
    };
  }

  function isStale() {
    const last = state.lastSyncedAt ? new Date(state.lastSyncedAt).getTime() : 0;
    return !last || now() - last >= DAY_MS;
  }
  function retryDue() {
    const lastAttempt = state.lastAttemptAt ? new Date(state.lastAttemptAt).getTime() : 0;
    return !lastAttempt || now() - lastAttempt >= RETRY_MS;
  }

  async function syncFromLiveFeeds(opts = {}) {
    if (syncInFlight) return syncInFlight;
    // Claim the sync lock synchronously, before any await: a snapshot
    // background sync and a manual sync must join one run, not race
    // and report addedCount 0 / overwrite each other's cache.
    syncInFlight = (async () => {
      await ensureLoaded({ force: Boolean(opts.force) });
      if (!opts.force && !isStale()) {
        return { addedCount: 0, totalDiscovered: state.discovered.length, lastSyncedAt: state.lastSyncedAt, throttled: true, nextSyncAt: new Date(new Date(state.lastSyncedAt).getTime() + DAY_MS).toISOString() };
      }
      if (!opts.force && !retryDue()) {
        return { addedCount: 0, totalDiscovered: state.discovered.length, lastSyncedAt: state.lastSyncedAt, throttled: true, retryAfterMs: RETRY_MS - (now() - new Date(state.lastAttemptAt).getTime()) };
      }
      return await (async () => {
      const previous = JSON.parse(JSON.stringify(state));
      state.lastAttemptAt = new Date(now()).toISOString();
      const existingKeys = new Set(state.discovered.map((i) => canonicalKey(i.url)));
      const existingIdentities = new Set(state.discovered.flatMap((i) => portalIdentityKeys(i)));
      const candidates = new Map();
      let sourcesOk = 0; let sourcesFailed = 0;
      await Promise.all(sources.map(async (source) => {
        try {
          const { resp, finalUrl } = await fetchValidated(source.url, { officialOnly: true, timeoutMs: 7000 });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const html = await readLimited(resp, 500000);
          sourcesOk += 1;
          for (const anchor of extractAnchors(html, finalUrl.toString())) {
            const candidate = candidateFromAnchor(anchor, source);
            if (candidate && !existingKeys.has(candidate.key) && !candidates.has(candidate.key)) candidates.set(candidate.key, candidate);
          }
        } catch { sourcesFailed += 1; }
      }));

      const verified = [];
      let reserved = 0;
      const queue = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES_TO_VERIFY);
      let cursor = 0;
      async function worker() {
        while (cursor < queue.length && reserved < MAX_ADDED_PER_SYNC) {
          reserved += 1;
          const candidate = queue[cursor++]; // eslint-disable-line no-plusplus
          try {
            const item = await verifyCandidate(candidate);
            const identities = portalIdentityKeys(item || {});
            if (item && !existingKeys.has(canonicalKey(item.url)) && !knownKeys.has(canonicalKey(item.url)) && !identities.some((id) => existingIdentities.has(id))) {
              existingKeys.add(canonicalKey(item.url));
              identities.forEach((id) => existingIdentities.add(id));
              verified.push(item);
            }
          } catch { /* uncertain candidate is rejected, never added */ }
        }
      }
      await Promise.all(Array.from({ length: 8 }, () => worker()));

      if (sourcesOk === 0) {
        // Fail open: keep every cached/static portal, retry in an hour.
        state.lastSyncSummary = { sourcesOk, sourcesFailed, candidates: candidates.size, addedCount: 0, failed: true };
        await persistState();
        audit({ type: "sync-failed-preserved-cache", sourcesOk, sourcesFailed });
        return { addedCount: 0, totalDiscovered: state.discovered.length, lastSyncedAt: state.lastSyncedAt, failed: true, sourcesOk, sourcesFailed };
      }
      if (verified.length) {
        const userItems = state.discovered.filter((i) => i.isUserAdded);
        const autoItems = [...verified, ...state.discovered.filter((i) => !i.isUserAdded)].slice(0, MAX_AUTO_ITEMS);
        state.discovered = [...userItems, ...autoItems];
      }
      state.lastSyncedAt = new Date(now()).toISOString();
      state.lastSyncSummary = { sourcesOk, sourcesFailed, candidates: candidates.size, addedCount: verified.length };
      const persisted = await persistState();
      if (!persisted.localSaved && !persisted.sharedSaved) {
        state = previous; // rollback in memory if persistence failed
        audit({ type: "sync-rollback-save-failed", addedCount: verified.length });
        return { addedCount: 0, totalDiscovered: state.discovered.length, lastSyncedAt: state.lastSyncedAt, failed: true };
      }
      audit({ type: "sync", sourcesOk, sourcesFailed, candidates: candidates.size, added: verified.map((i) => i.url) });
      return { addedCount: verified.length, totalDiscovered: state.discovered.length, lastSyncedAt: state.lastSyncedAt, sourcesOk, sourcesFailed, candidates: candidates.size, persisted };
      })();
    })();
    try { return await syncInFlight; } finally { syncInFlight = null; }
  }

  function maybeSyncInBackground() {
    if (isStale() && retryDue() && !syncInFlight) syncFromLiveFeeds().catch(() => {});
  }
  function rollbackToBackup() {
    const backup = loadJsonSafe(backupFile, null);
    if (!backup || !Array.isArray(backup.discovered)) return false;
    state = normalizeState({ ...backup, lastSyncedAt: backup.lastSyncedAt || state.lastSyncedAt });
    persistInBackground();
    audit({ type: "manual-rollback" });
    return true;
  }

  async function addCustomPortal({ url, category, title, description }) {
    await ensureLoaded();
    const parsed = normalizeHttpsUrl(url);
    if (!parsed) throw new Error("সঠিক HTTPS ওয়েবসাইট লিংক দিন।");
    const domain = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const preview = await fetchWebsitePreview(parsed.toString(), { force: true, allowAnyHttps: true }).catch(() => ({ imageUrl: "", logoUrl: getFaviconUrl(domain), title: "", description: "" }));
    const finalTitle = cleanPortalTitle(title || preview.title || domain, domain, parsed.toString());
    const entry = {
      id: `usr-${crypto.createHash("sha1").update(canonicalKey(parsed.toString())).digest("hex").slice(0, 16)}`,
      title: finalTitle, organization: domain,
      category: VALID_CATEGORIES.has(category) ? category : inferCategory(`${finalTitle} ${domain}`, "সরকারি সেবা"),
      url: parsed.toString(), domain,
      description: String(description || preview.description || `${domain} — অনলাইন আবেদন ও তথ্য পোর্টাল।`).trim().slice(0, 280),
      requirements: ["অফিশিয়াল ওয়েবসাইটে আবেদনের শর্তাবলি যাচাই করুন", "প্রয়োজনীয় ছবি, স্বাক্ষর ও সনদ প্রস্তুত রাখুন"],
      imageUrl: preview.imageUrl || undefined, logoUrl: preview.logoUrl || getFaviconUrl(domain),
      isUserAdded: true, addedAt: new Date(now()).toISOString().slice(0, 10), source: "ইউজার যুক্ত"
    };
    const entryIdentities = new Set(portalIdentityKeys(entry));
    state.discovered = [entry, ...state.discovered.filter((i) => !portalIdentityKeys(i).some((id) => entryIdentities.has(id)))];
    await persistState();
    audit({ type: "user-added", url: entry.url });
    return entry;
  }

  function getSnapshot() {
    // Clean cached titles on every read too: a cache written by an
    // older build must not keep showing scraped headlines until sync.
    const cleaned = normalizeState(state);
    if (JSON.stringify(cleaned.discovered) !== JSON.stringify(state.discovered)) {
      state = cleaned;
      persistInBackground();
    }
    maybeSyncInBackground(); // on-access daily check; cached data returns immediately
    const enriched = state.discovered.map((item) => {
      const parsed = normalizeHttpsUrl(item.url);
      const preview = parsed ? previewCache[parsed.origin + parsed.pathname] : null;
      return { ...item, imageUrl: item.imageUrl || preview?.imageUrl || undefined, logoUrl: item.logoUrl || preview?.logoUrl || getFaviconUrl(item.domain) };
    });
    return {
      discovered: enriched,
      previews: Object.values(previewCache).reduce((acc, val) => {
        if (val?.domain && (val.imageUrl || val.logoUrl)) acc[val.domain] = { imageUrl: val.imageUrl || "", logoUrl: val.logoUrl || "" };
        return acc;
      }, {}),
      lastSyncedAt: state.lastSyncedAt,
      nextSyncAt: state.lastSyncedAt ? new Date(new Date(state.lastSyncedAt).getTime() + DAY_MS).toISOString() : null,
      syncing: Boolean(syncInFlight),
      autoDiscovery: { cadence: "daily-on-access", officialSources: sources.length, summary: state.lastSyncSummary, sharedPersistence: Boolean(sharedStore), sharedLoaded }
    };
  }

  if (options.autoStart !== false) {
    const startupTimer = setTimeout(() => { ensureLoaded().then(maybeSyncInBackground).catch(() => {}); }, 15000);
    startupTimer.unref?.();
    const periodicTimer = setInterval(maybeSyncInBackground, 6 * 60 * 60 * 1000);
    periodicTimer.unref?.();
  }
  return { getSnapshot, ensureLoaded, syncFromLiveFeeds, fetchWebsitePreview, addCustomPortal, rollbackToBackup };
}

module.exports = { createApplicationPortalsService, OFFICIAL_SOURCES, isOfficialHost, canonicalKey, cleanPortalTitle, portalIdentityKeys, extractAnchors };
