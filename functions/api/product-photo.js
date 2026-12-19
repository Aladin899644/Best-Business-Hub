function normalizeBarcodeParam(raw) {
  const bnDigits = "০১২৩৪৫৬৭৮৯";
  return String(raw || "")
    .replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)))
    .replace(/[\s-]+/g, "")
    .trim();
}

async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "SeraBusinessHub/1.0" }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function uint8ToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isDisallowedEdgeHost(rawHost) {
  const host = String(rawHost || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const p = host.split(".").map(Number);
    if (p.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = p;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || /^fe[89ab]/i.test(host) || host.startsWith("::ffff:")) {
      return true;
    }
  }
  return false;
}

function detectSafeEdgeImageMime(u8) {
  if (!u8 || u8.byteLength < 12) return "";
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return "image/png";
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return "image/jpeg";
  if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38) return "image/gif";
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return "image/webp";
  return "";
}

async function downloadImageAsDataUrl(imageUrl, timeoutMs = 4500) {
  if (typeof imageUrl !== "string" || !/^https?:\/\//i.test(imageUrl)) return null;
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return null;
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password || isDisallowedEdgeHost(parsed.hostname)) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.href, {
      signal: controller.signal,
      redirect: "manual",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        accept: "image/avif,image/webp,image/png,image/jpeg,*/*"
      }
    });
    if (!res.ok) return null;
    const ctype = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(ctype)) return null;
    const arrBuf = await res.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength < 256 || arrBuf.byteLength > 850000) return null;
    const u8 = new Uint8Array(arrBuf);
    const detectedMime = detectSafeEdgeImageMime(u8);
    if (!detectedMime) return null;
    const b64 = uint8ToBase64(u8);
    return `data:${detectedMime};base64,${b64}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchBingImageUrls(query, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&first=1`,
      {
        signal: controller.signal,
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36",
          "accept-language": "en-US,en;q=0.9,bn;q=0.8"
        }
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    for (const m of html.matchAll(/murl(?:&quot;|")?\s*:\s*(?:&quot;|")(https?:\/\/[^"&]+)/gi)) {
      const candidate = m[1].replace(/&amp;/g, "&");
      if (!out.includes(candidate)) out.push(candidate);
      if (out.length >= 4) break;
    }
    for (const m of html.matchAll(/https:\/\/tse\d+\.mm\.bing\.net\/th\/id\/OIP\.[a-zA-Z0-9_-]+(?:\?[^"&\s]*)?/gi)) {
      const thumb = m[0].replace(/&amp;/g, "&");
      if (!out.includes(thumb)) out.push(thumb);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequest({ request }) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ found: false, error: "Method not allowed" }), { status: 405, headers });
  }
  const urlObj = new URL(request.url);
  const rawQuery = (urlObj.searchParams.get("q") || "").trim().slice(0, 120);
  const code = normalizeBarcodeParam(urlObj.searchParams.get("barcode") || "");
  if (!rawQuery && !/^[A-Za-z0-9]{3,64}$/.test(code)) {
    return new Response(JSON.stringify({ found: false, error: "Query or barcode required." }), { status: 400, headers });
  }

  const candidates = [];
  if (/^[A-Za-z0-9]{3,64}$/.test(code)) {
    const encoded = encodeURIComponent(code);
    const [off, obf, opf, upc] = await Promise.all([
      fetchJsonWithTimeout(`https://world.openfoodfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://world.openbeautyfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://world.openproductsfacts.org/api/v2/product/${encoded}.json`, 3500),
      fetchJsonWithTimeout(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encoded}`, 3500)
    ]);
    const upcImg = upc?.code === "OK" && Array.isArray(upc.items) ? upc.items[0]?.images?.[0] : "";
    const ofProd = [off, obf, opf].find((x) => x && x.status === 1 && x.product)?.product;
    const ofImg = ofProd?.image_front_small_url || ofProd?.image_url || "";
    if (upcImg) candidates.push({ url: upcImg, source: "UPCitemdb" });
    if (ofImg) candidates.push({ url: ofImg, source: "OpenFoodFacts" });
  }

  const searchTerms = rawQuery || code;
  if (searchTerms) {
    const bingUrls = await searchBingImageUrls(searchTerms, 4500);
    for (const u of bingUrls) {
      candidates.push({ url: u, source: "Bing Images" });
    }
    if (!bingUrls.length) {
      const ov = await fetchJsonWithTimeout(
        `https://api.openverse.org/v1/images/?q=${encodeURIComponent(searchTerms)}&page_size=4`,
        4000
      );
      for (const item of ov?.results || []) {
        const u = item?.thumbnail || item?.url;
        if (u) candidates.push({ url: u, source: "Openverse" });
      }
    }
  }

  for (const c of candidates.slice(0, 6)) {
    const dataUrl = await downloadImageAsDataUrl(c.url, 4000);
    if (dataUrl) {
      return new Response(JSON.stringify({ found: true, url: c.url, dataUrl, source: c.source }), { status: 200, headers });
    }
  }
  if (candidates.length) {
    return new Response(
      JSON.stringify({ found: true, url: candidates[0].url, dataUrl: "", source: candidates[0].source }),
      { status: 200, headers }
    );
  }
  return new Response(JSON.stringify({ found: false, url: "", dataUrl: "" }), { status: 200, headers });
}
