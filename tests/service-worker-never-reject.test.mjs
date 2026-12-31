import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Behavioural test: run the real service worker with hostile cache/network
// mocks. A rejected respondWith/install/activate is what Chrome shows as
// "This site can't be reached / ERR_FAILED", so every path must resolve.
const source = fs.readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

function loadWorker({ cachesImpl, fetchImpl }) {
  const listeners = {};
  const state = { skipWaiting: 0, claim: 0 };
  const self = {
    location: { origin: 'https://sera-business-hub.onrender.com' },
    registration: { navigationPreload: { enable: async () => { throw new Error('preload boom'); } } },
    clients: {
      claim: async () => { state.claim++; },
      matchAll: async () => { throw new Error('clients boom'); },
      openWindow: async () => { throw new Error('open boom'); }
    },
    skipWaiting: async () => { state.skipWaiting++; },
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  const sandbox = {
    self, caches: cachesImpl, fetch: fetchImpl,
    URL, Request, Response, Headers, Set, Map, Promise, setTimeout, clearTimeout, console
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'service-worker.js' });
  return { listeners, state };
}

const brokenCaches = {
  open: async () => { throw new Error('cache open boom'); },
  keys: async () => { throw new Error('cache keys boom'); },
  delete: async () => { throw new Error('cache delete boom'); },
  match: async () => { throw new Error('cache match boom'); }
};
const deadNetwork = async () => { throw new Error('network down'); };

function navEvent(url) {
  const event = {
    request: new Request(url, { headers: { accept: 'text/html' } }),
    response: null,
    respondWith(promise) { event.response = Promise.resolve(promise); },
    waitUntil() {}
  };
  // Request.mode is read-only and "cors" in Node; the worker also treats
  // document/accept-html requests as navigations for the fallback page.
  Object.defineProperty(event.request, 'mode', { value: 'navigate' });
  return event;
}

// 1. Install resolves and activates even when precache + cache all fail.
{
  const { listeners, state } = loadWorker({ cachesImpl: brokenCaches, fetchImpl: deadNetwork });
  let waited;
  listeners.install({ waitUntil: p => { waited = p; } });
  await waited; // must not reject
  ok(state.skipWaiting === 1, 'install resolves + skipWaiting despite cache/network failure');
}

// 2. Install resolves when some precache assets 404/fail (no addAll strand).
{
  const store = new Map();
  const cache = {
    match: async req => store.get(typeof req === 'string' ? req : req.url),
    put: async (req, res) => { store.set(typeof req === 'string' ? req : req.url, res); }
  };
  const { listeners, state } = loadWorker({
    cachesImpl: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetchImpl: async req => {
      const url = typeof req === 'string' ? req : req.url;
      if (url.includes('script.js')) throw new Error('asset down');
      if (url.includes('style.css')) return new Response('nope', { status: 404 });
      return new Response('ok', { status: 200 });
    }
  });
  let waited;
  listeners.install({ waitUntil: p => { waited = p; } });
  await waited;
  ok(state.skipWaiting === 1 && store.size > 10, 'partial precache failure still installs + caches the rest');
}

// 3. Activate resolves + claims even when cache cleanup/preload fail.
{
  const { listeners, state } = loadWorker({ cachesImpl: brokenCaches, fetchImpl: deadNetwork });
  let waited;
  listeners.activate({ waitUntil: p => { waited = p; } });
  await waited;
  ok(state.claim === 1, 'activate resolves + clients.claim despite failures');
}

// 4. Facebook tracking navigation with dead network + broken cache resolves
//    to the branded retry page, never a rejected respondWith (ERR_FAILED).
{
  const { listeners } = loadWorker({ cachesImpl: brokenCaches, fetchImpl: deadNetwork });
  const event = navEvent('https://sera-business-hub.onrender.com/?fbclid=abc123#online-tools');
  listeners.fetch(event);
  const response = await event.response; // must not reject
  const body = await response.text();
  ok(response.status === 503 && body.includes('সেরা বিজনেস হাব') && body.includes('আবার চেষ্টা করুন'),
    'fbclid navigation offline -> branded retry page, not ERR_FAILED');
}

// 5. Tracking navigation online passes the server redirect through untouched.
{
  const { listeners } = loadWorker({
    cachesImpl: brokenCaches,
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: '/' } })
  });
  const event = navEvent('https://sera-business-hub.onrender.com/?fbclid=abc123&utm_source=facebook');
  listeners.fetch(event);
  const response = await event.response;
  ok(response.status === 302 && response.headers.get('location') === '/',
    'fbclid navigation online -> clean-URL redirect reaches browser');
}

// 6. SPA/auth navigation offline with a cached shell serves the shell.
{
  const shell = new Response('<html>app shell</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const cache = { match: async () => shell.clone(), put: async () => { throw new Error('put boom'); } };
  const { listeners } = loadWorker({
    cachesImpl: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetchImpl: deadNetwork
  });
  const event = navEvent('https://sera-business-hub.onrender.com/tools');
  listeners.fetch(event);
  const response = await event.response;
  ok(response.status === 200 && (await response.text()).includes('app shell'),
    'offline SPA navigation serves cached shell');
}

// 7. Versioned asset with broken cache + dead network resolves 503 text.
{
  const { listeners } = loadWorker({ cachesImpl: brokenCaches, fetchImpl: deadNetwork });
  const event = {
    request: new Request('https://sera-business-hub.onrender.com/script.js?v=131'),
    response: null,
    respondWith(promise) { event.response = Promise.resolve(promise); },
    waitUntil() {}
  };
  listeners.fetch(event);
  const response = await event.response;
  ok(response.status === 503, 'asset failure resolves 503, never rejects');
}

// 8. SKIP_WAITING message from the landing registration activates the worker.
{
  const { listeners, state } = loadWorker({ cachesImpl: brokenCaches, fetchImpl: deadNetwork });
  listeners.message({ data: { type: 'SKIP_WAITING' } });
  await new Promise(resolve => setTimeout(resolve, 0));
  ok(state.skipWaiting === 1, 'landing SKIP_WAITING message handled');
}

console.log(`service-worker-never-reject: ${n} checks passed`);
