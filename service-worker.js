const CACHE_NAME = "sera-business-hub-v142";
const CDN_CACHE_NAME = "sera-business-hub-cdn-v4";
const MEDIAPIPE_CACHE_NAME = "sera-business-hub-mediapipe-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./boot-init.js",
  "./boot-loader.js?v=5",
  "./design-themes.css?v=5",
  "./design-themes.js?v=4",
  "./style.css?v=112",
  "./vendor/fontawesome/css/all.min.css?v=640",
  "./vendor/fontawesome/webfonts/fa-solid-900.woff2",
  "./vendor/fontawesome/webfonts/fa-regular-400.woff2",
  "./vendor/fontawesome/webfonts/fa-brands-400.woff2",
  "./vendor/fontawesome/webfonts/fa-v4compatibility.woff2",
  "./due-ledger-engine.js?v=108",
  "./customer-helpers.js?v=3",
  "./script.js?v=131",
  "./payment-gateway-ui.js?v=110",
  "./jarvis-assistant.js?v=108",
  "./mark58-face.json",
  "./pwa.js?v=111",
  "./manifest.webmanifest",
  "./app-icon.svg",
  "./app-icon-192.png",
  "./app-icon-512.png",
  "./app-icon-maskable-512.png"
];
const APP_SHELL_PATHS = new Set(APP_SHELL.map(path => new URL(path, self.location.origin).pathname));
const CACHEABLE_CDN_HOSTS = new Set([
  "cdnjs.cloudflare.com",
  "unpkg.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "www.gstatic.com"
]);

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // Bypass HTTP cache while precaching so a new worker never
      // re-caches the previous deploy's HTML shell.
      .then(cache => cache.addAll(APP_SHELL.map(path => new Request(path, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    Promise.all([
      caches.keys().then(names =>
        Promise.all(
          names
            .filter(name => name.startsWith("sera-business-hub-") && name !== CACHE_NAME && name !== CDN_CACHE_NAME && name !== MEDIAPIPE_CACHE_NAME)
            .map(name => caches.delete(name))
        )
      ),
      self.registration?.navigationPreload ? self.registration.navigationPreload.enable().catch(() => {}) : Promise.resolve()
    ]).then(() => self.clients.claim())
  );
});

async function staleWhileRevalidate(cacheName, request, fallbackRequest = null) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then(response => {
      if (response && (response.ok || response.type === "opaque")) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }
  const networkResp = await networkPromise;
  if (networkResp) return networkResp;
  if (fallbackRequest) {
    const fallback = await cache.match(fallbackRequest);
    if (fallback) return fallback;
  }
  return new Response("Offline", { status: 503, statusText: "Offline" });
}

async function networkFirst(event, request, fallbackUrl = null) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const preload = event.preloadResponse ? await Promise.race([event.preloadResponse,new Promise(r=>setTimeout(()=>r(null),15000))]) : null;
    // Render Free cold starts and Facebook in-app referrals can take longer
    // than 4s. Do not turn a slow-but-valid navigation into Offline/failed.
    const resp = preload || await Promise.race([fetch(request, { cache: "no-cache" }),new Promise((_,rej)=>setTimeout(()=>rej(new Error("nav timeout")),15000))]);
    if (resp && (resp.ok || (resp.status >= 300 && resp.status < 400))) {
      // Auth redirects (e.g. /tools -> /login?next=/tools) must reach
      // the browser; falling back to cached index would bypass login.
      if (resp.ok) {
        // Normalize the public home page so tracking queries (fbclid/utm_*)
        // do not create separate stale landing-page cache entries.
        const cacheRequest = new URL(request.url).pathname === "/" ? new Request(new URL("./", self.location.origin)) : request;
        cache.put(cacheRequest, resp.clone()).catch(() => {});
      }
      return resp;
    }
    throw new Error("Network response not ok");
  } catch {
    // Offline / network failure only: serve the last good copy.
    const cached = await cache.match(request, { ignoreSearch: true }) || (fallbackUrl ? await cache.match(fallbackUrl, { ignoreSearch: true }) : null);
    if (cached) return cached;
    // With no cached shell, let the browser keep waiting on the real network
    // instead of synthesizing a failure during a hosting cold start.
    return fetch(request);
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Cache static CDN libraries & fonts (Cache-First + background refresh)
  if (url.origin !== self.location.origin) {
    if (CACHEABLE_CDN_HOSTS.has(url.hostname)) {
      event.respondWith(staleWhileRevalidate(CDN_CACHE_NAME, request));
    }
    return;
  }

  // MediaPipe WASM runtime (~3.8MB gzip) + selfie model: cache-first so
  // background removal is instant on every visit after the first.
  if (url.pathname.startsWith("/mediapipe/")) {
    event.respondWith(staleWhileRevalidate(MEDIAPIPE_CACHE_NAME, request));
    return;
  }

  const isSpaRoute = request.mode === "navigate" && /^\/(index\.html$|login|shop-select|customer|tools|studio-hub|photo-studio|joint-photo|ai-studio|nid-scanner|ocr|gamma|datawrapper|cleanup|google-fonts|class-central|a4-print-copy|links|community|account|admin|doc-generator|studio|grocery)(\/|$)/i.test(url.pathname);
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(networkFirst(event, request, "./"));
    return;
  }
  if (isSpaRoute) {
    event.respondWith(networkFirst(event, request, "./index.html"));
    return;
  }

  if (!APP_SHELL_PATHS.has(url.pathname)) return;
  const versionedAsset = /[?&]v=/.test(url.search) && /\.(?:js|css|png|svg|webp|ico|jpg|jpeg|woff2?)$/i.test(url.pathname);
  if (versionedAsset) {
    // Immutable versioned asset: cache-first with background refresh.
    event.respondWith(staleWhileRevalidate(CACHE_NAME, request));
    return;
  }
  if (/\.(?:js|css|html|json|webmanifest)$/i.test(url.pathname) || url.pathname === "/") {
    event.respondWith(networkFirst(event, request));
    return;
  }
  event.respondWith(staleWhileRevalidate(CACHE_NAME, request, "./index.html"));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = "./studio/ai-agent";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.postMessage({ type: "OPEN_JARVIS_HUD" });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
