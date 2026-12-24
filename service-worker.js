const CACHE_NAME = "sera-business-hub-v117";
const CDN_CACHE_NAME = "sera-business-hub-cdn-v4";
const MEDIAPIPE_CACHE_NAME = "sera-business-hub-mediapipe-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./landing.html",
  "./boot-init.js",
  "./boot-loader.js",
  "./style.css?v=108",
  "./vendor/fontawesome/css/all.min.css?v=640",
  "./vendor/fontawesome/webfonts/fa-solid-900.woff2",
  "./vendor/fontawesome/webfonts/fa-regular-400.woff2",
  "./vendor/fontawesome/webfonts/fa-brands-400.woff2",
  "./vendor/fontawesome/webfonts/fa-v4compatibility.woff2",
  "./due-ledger-engine.js?v=108",
  "./script.js?v=114",
  "./payment-gateway-ui.js?v=108",
  "./jarvis-assistant.js?v=108",
  "./mark58-face.json",
  "./pwa.js?v=110",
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
      .then(cache => cache.addAll(APP_SHELL))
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

async function networkWithFastCacheFallback(event, request, fallbackUrl = null) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request) || (fallbackUrl ? await cache.match(fallbackUrl) : null);
  const preloadOrFetch = (async () => {
    try {
      const preload = event.preloadResponse ? await event.preloadResponse : null;
      const resp = preload || await fetch(request, { cache: "no-cache" });
      if (resp && resp.ok) {
        cache.put(request, resp.clone()).catch(() => {});
      }
      return resp;
    } catch {
      return null;
    }
  })();

  if (!cached) {
    const netResp = await preloadOrFetch;
    return netResp || new Response("Offline", { status: 503, statusText: "Offline" });
  }

  // Race fresh network against a 1200ms timeout so online reloads get latest code & 3G/offline falls back cleanly
  const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(null), 1200));
  const fastNet = await Promise.race([preloadOrFetch, timeoutPromise]);
  return fastNet || cached;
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

  const isSpaRoute = request.mode === "navigate" && /^\/(index\.html$|login|shop-select|studio|grocery)(\/|$)/i.test(url.pathname);
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(networkWithFastCacheFallback(event, request, "./landing.html"));
    return;
  }
  if (isSpaRoute) {
    event.respondWith(networkWithFastCacheFallback(event, request, "./index.html"));
    return;
  }

  if (!APP_SHELL_PATHS.has(url.pathname)) return;
  if (/\.(?:js|css|html|json|webmanifest)$/i.test(url.pathname) || url.pathname === "/") {
    event.respondWith(networkWithFastCacheFallback(event, request));
    return;
  }
  event.respondWith(staleWhileRevalidate(CACHE_NAME, request, "./index.html"));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = "./?jarvis=1#ai-agent";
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
