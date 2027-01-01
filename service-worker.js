const CACHE_NAME = "sera-business-hub-v152";
const CDN_CACHE_NAME = "sera-business-hub-cdn-v4";
const MEDIAPIPE_CACHE_NAME = "sera-business-hub-mediapipe-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./boot-init.js?v=1",
  "./boot-loader.js?v=5",
  "./design-themes.css?v=10",
  "./design-themes.js?v=4",
  "./style.css?v=115",
  "./vendor/fontawesome/css/all.min.css?v=640",
  "./vendor/fontawesome/webfonts/fa-solid-900.woff2",
  "./customer-helpers.js?v=4",
  "./landing.js?v=2",
  "./script.js?v=138",
  "./pwa.js?v=111",
  "./manifest.webmanifest",
  "./app-icon.svg",
  "./app-icon-192.png"
];
const APP_SHELL_PATHS = new Set(APP_SHELL.map(path => new URL(path, self.location.origin).pathname));
// Heavy feature files are runtime-cached on first actual use instead of
// being downloaded by every landing/login/customer visitor at install.
const RUNTIME_CACHE_PATHS = new Set([
  "/due-ledger-engine.js", "/payment-gateway-ui.js", "/jarvis-assistant.js",
  "/mark58-face.json", "/app-icon-512.png", "/app-icon-maskable-512.png",
  "/vendor/fontawesome/webfonts/fa-regular-400.woff2",
  "/vendor/fontawesome/webfonts/fa-brands-400.woff2",
  "/vendor/fontawesome/webfonts/fa-v4compatibility.woff2"
]);
const CACHEABLE_CDN_HOSTS = new Set([
  "cdnjs.cloudflare.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "www.gstatic.com"
]);
const NAVIGATION_TIMEOUT_MS = 15000;

// ---------------------------------------------------------------------------
// Never-reject helpers.
//
// A rejected respondWith()/install/activate promise is what Chrome turns
// into the bare "This site can't be reached / ERR_FAILED" page. That was
// reachable here through several paths: addAll-style precaching rejecting the whole
// install when one precache asset failed (leaving a stale worker in charge
// forever), caches.open()/cache.match() rejecting inside the fetch handler,
// and a final fetch(request) rejecting after a slow cold start. Every path
// below therefore resolves: cache failures are treated as "no cache",
// network failures fall back to the last good copy, and with neither, the
// browser gets a branded retry page instead of a rejected navigation.
// ---------------------------------------------------------------------------
const settle = promise => Promise.resolve(promise).catch(() => null);

async function openCache(name) {
  try {
    return await caches.open(name);
  } catch {
    return null;
  }
}

async function matchCache(cache, request, options) {
  if (!cache) return null;
  try {
    return (await cache.match(request, options)) || null;
  } catch {
    return null;
  }
}

function putCache(cache, request, response) {
  if (!cache || !response) return Promise.resolve();
  try {
    return settle(cache.put(request, response.clone()));
  } catch {
    return Promise.resolve();
  }
}

function offlineResponse(request) {
  const wantsHtml = request && (request.mode === "navigate" || request.destination === "document" ||
    String(request.headers?.get?.("accept") || "").includes("text/html"));
  if (wantsHtml) {
    return new Response(
      "<!doctype html><html lang=\"bn\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
      "<title>সেরা বিজনেস হাব</title><style>body{font-family:system-ui,sans-serif;" +
      "display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;" +
      "box-sizing:border-box;background:#04101f;color:#fff;text-align:center}" +
      "a{display:inline-block;margin-top:16px;padding:12px 22px;border-radius:999px;" +
      "background:#00d084;color:#04101f;font-weight:800;text-decoration:none}</style></head>" +
      "<body><main><h1>সেরা বিজনেস হাব</h1>" +
      "<p>সার্ভার জাগতে একটু সময় লাগছে অথবা ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না।</p>" +
      "<a href=\"/\">আবার চেষ্টা করুন</a></main></body></html>",
      { status: 503, statusText: "Offline", headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
    );
  }
  return new Response("Offline", {
    status: 503,
    statusText: "Offline",
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
  });
}

function safeRespond(event, promise, request) {
  try {
    event.respondWith(Promise.resolve(promise).catch(() => offlineResponse(request)));
  } catch {
    // respondWith itself must never surface as a failed navigation.
  }
}

function extendLifetime(event, promise) {
  try {
    event.waitUntil(settle(promise));
  } catch {
    // The response is already on its way; background refresh is optional.
  }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    try {
      const cache = await openCache(CACHE_NAME);
      if (cache) {
        // Precache each asset independently (bypassing HTTP cache so a new
        // worker never re-caches the previous deploy's shell). One failed
        // or slow asset must not reject the install and strand the old,
        // possibly broken worker in control of every navigation.
        await Promise.allSettled(APP_SHELL.map(async path => {
          const response = await fetch(new Request(new URL(path, self.location.origin), { cache: /[?&]v=/.test(path) ? "default" : "reload" }));
          if (response && (response.ok || response.type === "opaque")) {
            await putCache(cache, path, response);
          }
        }));
      }
    } catch {
      // Installation still succeeds; missing shell entries are fetched
      // network-first on demand.
    } finally {
      await settle(self.skipWaiting());
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await Promise.allSettled([
      (async () => {
        const names = await settle(caches.keys());
        if (!Array.isArray(names)) return;
        await Promise.allSettled(
          names
            .filter(name => name.startsWith("sera-business-hub-") && name !== CACHE_NAME && name !== CDN_CACHE_NAME && name !== MEDIAPIPE_CACHE_NAME)
            .map(name => caches.delete(name))
        );
      })(),
      self.registration?.navigationPreload
        ? settle(self.registration.navigationPreload.enable())
        : Promise.resolve()
    ]);
    await settle(self.clients.claim());
  })());
});

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    settle(self.skipWaiting());
  }
});

async function staleWhileRevalidate(event, cacheName, request, fallbackRequest = null) {
  const cache = await openCache(cacheName);
  const cached = await matchCache(cache, request);
  const networkPromise = settle(fetch(request)).then(response => {
    if (response && (response.ok || response.type === "opaque")) {
      extendLifetime(event, putCache(cache, request, response));
    }
    return response;
  });

  if (cached) {
    extendLifetime(event, networkPromise);
    return cached;
  }
  const networkResp = await networkPromise;
  if (networkResp) return networkResp;
  if (fallbackRequest) {
    const fallback = await matchCache(cache, fallbackRequest, { ignoreSearch: true });
    if (fallback) return fallback;
  }
  return offlineResponse(request);
}

async function networkFirst(event, request, fallbackUrl = null) {
  const cache = await openCache(CACHE_NAME);
  const cachedFallback = async () =>
    (await matchCache(cache, request, { ignoreSearch: true })) ||
    (fallbackUrl ? await matchCache(cache, fallbackUrl, { ignoreSearch: true }) : null);

  // One shared network attempt: after the slow-cold-start timeout we either
  // serve the cached copy or keep waiting on this same request, never a
  // second fetch of an already-used navigation request.
  let networkPromise = null;
  const startFetch = () => {
    if (!networkPromise) {
      networkPromise = settle(fetch(request, { cache: "no-cache" }));
    }
    return networkPromise;
  };
  const withTimeout = promise => {
    let timer = null;
    return Promise.race([
      Promise.resolve(promise),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), NAVIGATION_TIMEOUT_MS); })
    ]).finally(() => { if (timer) clearTimeout(timer); });
  };

  let response = null;
  if (event.preloadResponse) {
    response = await withTimeout(settle(event.preloadResponse));
  }
  if (!response) {
    response = await withTimeout(startFetch());
    if (!response) {
      // Render Free cold starts and Facebook referrals can exceed the
      // timeout. Prefer the last good copy; without one, keep waiting on
      // the real network instead of synthesizing a failure.
      const cached = await cachedFallback();
      if (cached) {
        extendLifetime(event, startFetch());
        return cached;
      }
      response = await startFetch();
    }
  }

  if (response && (response.ok || (response.status >= 300 && response.status < 400))) {
    // Auth redirects (e.g. /tools -> /login?next=/tools) must reach the
    // browser; falling back to cached index would bypass login.
    if (response.ok) {
      // Normalize the public home page so tracking queries (fbclid/utm_*)
      // do not create separate stale landing-page cache entries.
      let cacheRequest = request;
      try {
        if (new URL(request.url).pathname === "/") {
          cacheRequest = new Request(new URL("./", self.location.origin));
        }
      } catch {
        cacheRequest = request;
      }
      extendLifetime(event, putCache(cache, cacheRequest, response));
    }
    return response;
  }

  // Network error status or no response at all: last good copy wins,
  // then the real error response, then the branded retry page. Never reject.
  const cached = await cachedFallback();
  if (cached) return cached;
  if (response) return response;
  return offlineResponse(request);
}

self.addEventListener("fetch", event => {
  const request = event.request;
  try {
    if (!request || request.method !== "GET") return;
    const url = new URL(request.url);

    // Cache static CDN libraries & fonts (Cache-First + background refresh)
    if (url.origin !== self.location.origin) {
      if (CACHEABLE_CDN_HOSTS.has(url.hostname)) {
        safeRespond(event, staleWhileRevalidate(event, CDN_CACHE_NAME, request), request);
      }
      return;
    }

    // MediaPipe WASM runtime (~3.8MB gzip) + selfie model: cache-first so
    // background removal is instant on every visit after the first.
    if (url.pathname.startsWith("/mediapipe/")) {
      safeRespond(event, staleWhileRevalidate(event, MEDIAPIPE_CACHE_NAME, request), request);
      return;
    }

    const isSpaRoute = request.mode === "navigate" && /^\/(index\.html$|login|shop-select|customer|tools|studio-hub|photo-studio|joint-photo|ai-studio|nid-scanner|ocr|gamma|datawrapper|cleanup|google-fonts|class-central|a4-print-copy|links|community|account|admin|doc-generator|studio|grocery)(\/|$)/i.test(url.pathname);
    if (request.mode === "navigate" && url.pathname === "/") {
      safeRespond(event, networkFirst(event, request, "./"), request);
      return;
    }
    if (isSpaRoute) {
      safeRespond(event, networkFirst(event, request, "./index.html"), request);
      return;
    }

    if (url.pathname.startsWith("/assets/") && /\.(?:js|css|png|svg|webp|ico|jpg|jpeg|woff2?)$/i.test(url.pathname)) {
      safeRespond(event, staleWhileRevalidate(event, CACHE_NAME, request), request);
      return;
    }
    if (!APP_SHELL_PATHS.has(url.pathname) && !RUNTIME_CACHE_PATHS.has(url.pathname)) return;
    const versionedAsset = /[?&]v=/.test(url.search) && /\.(?:js|css|png|svg|webp|ico|jpg|jpeg|woff2?)$/i.test(url.pathname);
    if (versionedAsset) {
      // Immutable versioned asset: cache-first with background refresh.
      safeRespond(event, staleWhileRevalidate(event, CACHE_NAME, request), request);
      return;
    }
    if (/\.(?:js|css|html|json|webmanifest)$/i.test(url.pathname) || url.pathname === "/") {
      safeRespond(event, networkFirst(event, request), request);
      return;
    }
    safeRespond(event, staleWhileRevalidate(event, CACHE_NAME, request, "./index.html"), request);
  } catch {
    safeRespond(event, Promise.resolve(offlineResponse(request)), request);
  }
});

self.addEventListener("notificationclick", event => {
  try { event.notification.close(); } catch { /* already closed */ }
  const targetUrl = "./studio/ai-agent";
  event.waitUntil((async () => {
    const clientList = await settle(self.clients.matchAll({ type: "window", includeUncontrolled: true }));
    if (Array.isArray(clientList)) {
      for (const client of clientList) {
        if ("focus" in client) {
          try { client.postMessage({ type: "OPEN_JARVIS_HUD" }); } catch { /* stale client */ }
          await settle(client.focus());
          return;
        }
      }
    }
    if (self.clients.openWindow) {
      await settle(self.clients.openWindow(targetUrl));
    }
  })());
});
