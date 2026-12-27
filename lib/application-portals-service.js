"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const net = require("net");

// Keep in sync with PORTAL_CATEGORIES in src/data/applicationPortals.ts
// (the single extensible data file). Auto-discovered portals are appended
// to application-portals.json in the storage dir and merged in the UI.
const VALID_CATEGORIES = new Set([
  "সরকারি সেবা",
  "সরকারি চাকরি",
  "বেসরকারি চাকরি",
  "ভর্তি",
  "শিক্ষা",
  "স্কলারশিপ",
  "ভূমি ও আইন",
  "ব্যাংক ও কর",
  "স্বাস্থ্য ও সমাজসেবা",
  "যানবাহন ও ইউটিলিটি"
]);

const RSS_FEEDS = [
  {
    category: "সরকারি চাকরি",
    url: "https://news.google.com/rss/search?q=teletalk+job+circular+bangladesh&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "বেসরকারি চাকরি",
    url: "https://news.google.com/rss/search?q=bdjobs+OR+private+job+circular+bangladesh&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "ভর্তি",
    url: "https://news.google.com/rss/search?q=admission+online+apply+bangladesh+university+OR+college&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "শিক্ষা",
    url: "https://news.google.com/rss/search?q=bangladesh+education+board+result+OR+notice&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "সরকারি সেবা",
    url: "https://news.google.com/rss/search?q=bangladesh+gov.bd+online+application+portal+NID+passport+birth+registration&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "ভূমি ও আইন",
    url: "https://news.google.com/rss/search?q=bangladesh+land+mutation+namjari+khatian+online+apply&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "ব্যাংক ও কর",
    url: "https://news.google.com/rss/search?q=bangladesh+NBR+e-return+tax+trade+licence+online+apply&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "স্বাস্থ্য ও সমাজসেবা",
    url: "https://news.google.com/rss/search?q=bangladesh+social+allowance+bhata+online+application+DGHS&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "যানবাহন ও ইউটিলিটি",
    url: "https://news.google.com/rss/search?q=bangladesh+BRTA+driving+licence+utility+bill+online+apply&hl=bn&gl=BD&ceid=BD:bn"
  },
  {
    category: "স্কলারশিপ",
    url: "https://news.google.com/rss/search?q=scholarship+bangladesh+students+online+apply&hl=en&gl=BD&ceid=BD:en"
  }
];

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (ipType === 6) {
    if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) {
      return true;
    }
  }
  return false;
}

function normalizeSafeUrl(raw) {
  try {
    const parsed = new URL(String(raw || "").trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagValue(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xml.match(re);
  return m ? decodeHtmlEntities(m[1]) : "";
}

function extractMetaAttr(html, attrName, attrVal) {
  const patterns = [
    new RegExp(`<meta[^>]*${attrName}=["']${attrVal}["'][^>]*content=["']([^"']+)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]*content=["']([^"']+)["'][^>]*${attrName}=["']${attrVal}["'][^>]*>`, "i")
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return decodeHtmlEntities(m[1]);
  }
  return "";
}

function extractIconHref(html) {
  const re = /<link[^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>/i;
  const reAlt = /<link[^>]*href=["']([^"']+)["'][^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/i;
  const m = html.match(re) || html.match(reAlt);
  return m && m[1] ? decodeHtmlEntities(m[1]) : "";
}

function resolveAbsoluteImageUrl(candidate, baseUrl) {
  if (!candidate) return "";
  try {
    const resolved = new URL(candidate, baseUrl);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") return "";
    if (isPrivateOrLocalHost(resolved.hostname)) return "";
    return resolved.toString();
  } catch {
    return "";
  }
}

function inferCategory(text, fallback) {
  const s = String(text || "").toLowerCase();
  if (/(mutation|namjari|khatian|eporcha|ldtax|land\.gov|judiciary|legal aid|nlaso|নামজারি|খতিয়ান|ভূমি|আদালত|আইনি সহায়তা)/i.test(s)) {
    return "ভূমি ও আইন";
  }
  if (/(etax|incometax|nbr|vat|trade ?licen[cs]e|bkash|nagad|ekpay|bank|আয়কর|ট্রেড লাইসেন্স|বিকাশ|নগদ)/i.test(s)) {
    return "ব্যাংক ও কর";
  }
  if (/(bhata|allowance|dghs|surokkha|social|ভাতা|সমাজসেবা|টিকা|স্বাস্থ্য)/i.test(s)) {
    return "স্বাস্থ্য ও সমাজসেবা";
  }
  if (/(brta|driving licen[cs]e|railway|dpdc|desco|nesco|wasa|titas|ড্রাইভিং লাইসেন্স|বিদ্যুৎ বিল|গ্যাস বিল)/i.test(s)) {
    return "যানবাহন ও ইউটিলিটি";
  }
  if (/(nidw|bdris|epassport|visa\.gov|police clearance|prottoyon|mygov|bmet|জন্মনিবন্ধন|পাসপোর্ট|ভিসা|পুলিশ ক্লিয়ারেন্স|নাগরিক সনদ)/i.test(s)) {
    return "সরকারি সেবা";
  }
  if (/(scholarship|fellowship|stipend|বৃত্তি|উপবৃত্তি|স্কলারশিপ|chevening|erasmus|daad|mext|commonwealth)/i.test(s)) {
    return "স্কলারশিপ";
  }
  if (/(admission|ভর্তি|xiclass|bteb|dgme|gstadmission|acas\.edu|mbbs|bds|honours|অনার্স)/i.test(s)) {
    return "ভর্তি";
  }
  if (/(teletalk|bpsc|bcs|police|army|navy|airforce|ntrca|dpe|government|মন্ত্রণালয়|সরকারি|নিয়োগ|বিসিএস)/i.test(s)) {
    return "সরকারি চাকরি";
  }
  if (/(bdjobs|chakri|career|private|bank|ngo|brac|বেসরকারি|কোম্পানি)/i.test(s)) {
    return "বেসরকারি চাকরি";
  }
  if (/(result|exam|board|syllabus|nctb|education|ফলাফল|পরীক্ষা|শিক্ষা বোর্ড|পাঠ্যবই)/i.test(s)) {
    return "শিক্ষা";
  }
  return VALID_CATEGORIES.has(fallback) ? fallback : "সরকারি চাকরি";
}

function getFaviconUrl(domain) {
  const clean = String(domain || "").replace(/^www\./i, "").trim();
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(clean)}&sz=128`;
}

function createApplicationPortalsService(storageDir) {
  const portalsFile = path.join(storageDir, "application-portals.json");
  const previewsFile = path.join(storageDir, "portal-previews.json");

  let state = {
    discovered: [],
    lastSyncedAt: null
  };
  let previewCache = {};
  let syncInFlight = null;

  function loadJsonSafe(filePath, fallback) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
      }
    } catch {
      // Ignore corrupt cache
    }
    return fallback;
  }

  function saveJsonSafe(filePath, data) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
    } catch {
      // Ignore write failures in read-only env
    }
  }

  const loadedState = loadJsonSafe(portalsFile, null);
  if (loadedState && Array.isArray(loadedState.discovered)) {
    state = {
      // Repair older auto-discovered entries whose url is a Google News
      // redirect while the card shows the source domain: point them at
      // the source site itself; drop entries with no real domain.
      discovered: loadedState.discovered.flatMap((item) => {
        if (!item || typeof item.url !== "string") return [];
        if (!item.url.includes("news.google.com")) return [item];
        const domain = String(item.domain || "").replace(/^www\./i, "").trim();
        if (!domain || domain.includes("news.google.com") || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return [];
        return [{ ...item, url: `https://${domain}/` }];
      }),
      lastSyncedAt: loadedState.lastSyncedAt || null
    };
  }
  const loadedPreviews = loadJsonSafe(previewsFile, null);
  if (loadedPreviews && typeof loadedPreviews === "object") {
    previewCache = loadedPreviews;
  }

  async function fetchWebsitePreview(rawUrl, options = {}) {
    const parsed = normalizeSafeUrl(rawUrl);
    if (!parsed) {
      throw new Error("সঠিক HTTP/HTTPS ওয়েবসাইট লিংক দিন।");
    }
    const domain = parsed.hostname.replace(/^www\./i, "");
    const cacheKey = parsed.origin + parsed.pathname;
    const cached = previewCache[cacheKey];
    const maxAgeMs = 24 * 60 * 60 * 1000;
    if (!options.force && cached && cached.fetchedAt && Date.now() - cached.fetchedAt < maxAgeMs) {
      return cached;
    }

    const result = {
      url: parsed.toString(),
      domain,
      title: "",
      description: "",
      imageUrl: "",
      logoUrl: getFaviconUrl(domain),
      fetchedAt: Date.now()
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const resp = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "accept": "text/html,application/xhtml+xml"
        }
      });
      if (resp.ok) {
        const ctype = String(resp.headers.get("content-type") || "").toLowerCase();
        if (ctype.includes("text/html") || ctype.includes("application/xhtml")) {
          const text = await resp.text();
          const headSlice = text.slice(0, 65000);
          const ogImage =
            extractMetaAttr(headSlice, "property", "og:image") ||
            extractMetaAttr(headSlice, "name", "twitter:image") ||
            extractMetaAttr(headSlice, "property", "og:image:secure_url");
          const ogTitle =
            extractMetaAttr(headSlice, "property", "og:title") ||
            extractTagValue(headSlice, "title");
          const ogDesc =
            extractMetaAttr(headSlice, "property", "og:description") ||
            extractMetaAttr(headSlice, "name", "description");
          const iconHref = extractIconHref(headSlice);

          result.title = decodeHtmlEntities(ogTitle).slice(0, 140);
          result.description = decodeHtmlEntities(ogDesc).slice(0, 260);
          result.imageUrl = resolveAbsoluteImageUrl(ogImage, parsed.toString());
          const resolvedIcon = resolveAbsoluteImageUrl(iconHref, parsed.toString());
          if (resolvedIcon) {
            result.logoUrl = resolvedIcon;
          }
        }
      }
    } catch {
      // Keep clean favicon fallback if upstream refuses or times out
    } finally {
      clearTimeout(timer);
    }

    previewCache[cacheKey] = result;
    saveJsonSafe(previewsFile, previewCache);
    return result;
  }

  async function syncFromLiveFeeds() {
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
      const existingIds = new Set(state.discovered.map((i) => i.id));
      const existingUrls = new Set(state.discovered.map((i) => i.url));
      const addedItems = [];

      const feedPromises = RSS_FEEDS.map(async (feed) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const resp = await fetch(feed.url, {
            signal: controller.signal,
            headers: {
              "user-agent": "Mozilla/5.0 (compatible; SeraBusinessHub/1.0)",
              "accept": "application/rss+xml, application/xml, text/xml"
            }
          });
          if (!resp.ok) return [];
          const xml = await resp.text();
          const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
          const parsed = [];

          for (const block of items.slice(0, 6)) {
            const rawTitle = extractTagValue(block, "title");
            const rawLink = extractTagValue(block, "link");
            const pubDateRaw = extractTagValue(block, "pubDate");
            const sourceMatch = block.match(/<source(?:\s+url=["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/source>/i);
            const sourceUrl = sourceMatch && sourceMatch[1] ? decodeHtmlEntities(sourceMatch[1]) : "";
            const sourceName = sourceMatch && sourceMatch[2] ? decodeHtmlEntities(sourceMatch[2]) : "";

            // Prefer direct source website URL when link is just a Google News redirect.
            // A news redirect is not an application portal: without a real
            // source URL, skip the item instead of mislabelling it official.
            const candidateLink = rawLink && !rawLink.includes("news.google.com") ? rawLink : sourceUrl;
            const safeLink = normalizeSafeUrl(candidateLink);
            if (!safeLink || !rawTitle) continue;

            const safeSource = normalizeSafeUrl(sourceUrl);
            const domain = safeSource
              ? safeSource.hostname.replace(/^www\./i, "")
              : safeLink.hostname.replace(/^www\./i, "");

            const cleanTitle = rawTitle.replace(/\s+-\s+[^-]+$/, "").trim();
            if (cleanTitle.length < 8) continue;

            const idHash = crypto.createHash("sha1").update(cleanTitle.toLowerCase() + "|" + domain).digest("hex").slice(0, 12);
            const id = `auto-${idHash}`;
            if (existingIds.has(id) || existingUrls.has(safeLink.toString())) continue;

            const pubDate = (() => {
              const d = new Date(pubDateRaw);
              return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
            })();

            parsed.push({
              id,
              title: cleanTitle.slice(0, 120),
              organization: sourceName || domain,
              category: inferCategory(`${cleanTitle} ${domain}`, feed.category),
              url: safeLink.toString(),
              domain,
              description: `${sourceName || domain} থেকে স্বয়ংক্রিয়ভাবে যুক্ত সাম্প্রতিক আবেদন/বিজ্ঞপ্তি আপডেট।`,
              requirements: [
                "মূল পোর্টাল/বিজ্ঞপ্তিতে আবেদনের শেষ তারিখ ও যোগ্যতা যাচাই করুন",
                "পাসপোর্ট সাইজ ছবি ও প্রয়োজনীয় সনদ প্রস্তুত রাখুন"
              ],
              logoUrl: getFaviconUrl(domain),
              isAutoDiscovered: true,
              addedAt: new Date().toISOString().slice(0, 10),
              publishedDate: pubDate,
              source: sourceName || "অটো আপডেট"
            });
          }
          return parsed;
        } catch {
          return [];
        } finally {
          clearTimeout(timer);
        }
      });

      const results = await Promise.all(feedPromises);
      for (const batch of results) {
        for (const item of batch) {
          if (!existingIds.has(item.id) && !existingUrls.has(item.url)) {
            existingIds.add(item.id);
            existingUrls.add(item.url);
            addedItems.push(item);
          }
        }
      }

      if (addedItems.length > 0) {
        // Keep newest 80 auto-discovered/user-added items while preserving all user-added entries
        const userItems = state.discovered.filter((i) => i.isUserAdded);
        const autoItems = [...addedItems, ...state.discovered.filter((i) => !i.isUserAdded)].slice(0, 60);
        state.discovered = [...userItems, ...autoItems];
      }

      state.lastSyncedAt = new Date().toISOString();
      saveJsonSafe(portalsFile, state);

      return {
        addedCount: addedItems.length,
        totalDiscovered: state.discovered.length,
        lastSyncedAt: state.lastSyncedAt
      };
    })();

    try {
      return await syncInFlight;
    } finally {
      syncInFlight = null;
    }
  }

  async function addCustomPortal({ url, category, title, description }) {
    const parsed = normalizeSafeUrl(url);
    if (!parsed) {
      throw new Error("সঠিক ওয়েবসাইট লিংক (https://...) দিন।");
    }
    const domain = parsed.hostname.replace(/^www\./i, "");
    const preview = await fetchWebsitePreview(parsed.toString(), { force: true }).catch(() => ({
      imageUrl: "",
      logoUrl: getFaviconUrl(domain),
      title: "",
      description: ""
    }));

    const finalTitle = String(title || preview.title || domain).trim().slice(0, 120);
    const finalCategory = VALID_CATEGORIES.has(category)
      ? category
      : inferCategory(`${finalTitle} ${domain}`, "সরকারি চাকরি");
    const finalDesc = String(
      description || preview.description || `${domain} — অনলাইন আবেদন ও তথ্য পোর্টাল।`
    ).trim().slice(0, 260);

    const id = `usr-${crypto.createHash("sha1").update(parsed.toString()).digest("hex").slice(0, 12)}`;
    const entry = {
      id,
      title: finalTitle,
      organization: domain,
      category: finalCategory,
      url: parsed.toString(),
      domain,
      description: finalDesc,
      requirements: [
        "অফিশিয়াল ওয়েবসাইটে আবেদনের শর্তাবলি যাচাই করুন",
        "প্রয়োজনীয় ছবি, স্বাক্ষর ও সনদ প্রস্তুত রাখুন"
      ],
      imageUrl: preview.imageUrl || undefined,
      logoUrl: preview.logoUrl || getFaviconUrl(domain),
      isUserAdded: true,
      addedAt: new Date().toISOString().slice(0, 10),
      source: "ইউজার যুক্ত"
    };

    const filtered = state.discovered.filter((i) => i.id !== id && i.url !== entry.url);
    state.discovered = [entry, ...filtered];
    saveJsonSafe(portalsFile, state);
    return entry;
  }

  function getSnapshot() {
    // Merge any cached og:image / logo preview metadata onto returned entries
    const enriched = state.discovered.map((item) => {
      const parsed = normalizeSafeUrl(item.url);
      const cacheKey = parsed ? parsed.origin + parsed.pathname : "";
      const preview = cacheKey ? previewCache[cacheKey] : null;
      return {
        ...item,
        imageUrl: item.imageUrl || (preview && preview.imageUrl) || undefined,
        logoUrl: item.logoUrl || (preview && preview.logoUrl) || getFaviconUrl(item.domain)
      };
    });
    return {
      discovered: enriched,
      previews: Object.entries(previewCache).reduce((acc, [key, val]) => {
        if (val && val.domain && (val.imageUrl || val.logoUrl)) {
          acc[val.domain] = {
            imageUrl: val.imageUrl || "",
            logoUrl: val.logoUrl || ""
          };
        }
        return acc;
      }, {}),
      lastSyncedAt: state.lastSyncedAt,
      syncing: Boolean(syncInFlight)
    };
  }

  // Gentle auto-sync on server startup + every 6 hours automatically
  const startupTimer = setTimeout(() => {
    syncFromLiveFeeds().catch(() => {});
  }, 15000);
  if (typeof startupTimer.unref === "function") startupTimer.unref();

  const periodicTimer = setInterval(() => {
    syncFromLiveFeeds().catch(() => {});
  }, 6 * 60 * 60 * 1000);
  if (typeof periodicTimer.unref === "function") periodicTimer.unref();

  return {
    getSnapshot,
    syncFromLiveFeeds,
    fetchWebsitePreview,
    addCustomPortal
  };
}

module.exports = { createApplicationPortalsService };
