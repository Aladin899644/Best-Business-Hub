// Landing page behaviour. This must stay an external file: the server CSP
// is script-src 'self' with no 'unsafe-inline', so inline scripts on the
// landing page are blocked by Chrome and never run.
(() => {
  // Facebook/Google share links arrive with tracking queries (fbclid,
  // utm_*...). The server redirects those to the clean URL, but a cached
  // landing page can still be served under the tracking URL, so strip the
  // parameters here too, preserving any real parameters and the hash.
  try {
    const url = new URL(location.href);
    const tracking = /^(fbclid|gclid|dclid|gbraid|wbraid|msclkid|ttclid|twclid|igshid|mc_cid|mc_eid|_ga|_gl|yclid)$/i;
    let changed = false;
    [...url.searchParams.keys()].forEach(key => {
      if (tracking.test(key) || /^utm_/i.test(key)) { url.searchParams.delete(key); changed = true; }
    });
    if (changed) history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch {}
  // Register/update the service worker from the landing page itself.
  // Previously only the app shell registered it, so a visitor (or a stale,
  // broken worker) that only ever reached the landing page never picked up
  // a fixed worker. Registration is best-effort and never blocks or reloads
  // the page; a waiting worker is told to activate for the next navigation.
  try {
    if ("serviceWorker" in navigator && window.isSecureContext) {
      const activate = worker => { try { worker?.postMessage({ type: "SKIP_WAITING" }); } catch {} };
      navigator.serviceWorker.register("/service-worker.js", { scope: "/", updateViaCache: "none" })
        .then(registration => {
          activate(registration.waiting);
          registration.addEventListener?.("updatefound", () => {
            const worker = registration.installing;
            worker?.addEventListener?.("statechange", () => {
              if (worker.state === "installed" && navigator.serviceWorker.controller) activate(worker);
            });
          });
          registration.update?.().catch(() => {});
        })
        .catch(() => {});
    }
  } catch {}
})();

(() => {
  const aliases = { "online-tools": "tools" };
  let run = 0;
  let timers = [];
  let removeInterruptListeners = () => {};
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const stop = () => { run++; clearTimers(); removeInterruptListeners(); removeInterruptListeners = () => {}; };
  const targetForHash = () => {
    if (!location.hash) return null;
    let id = "";
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return null; }
    return document.getElementById(aliases[id] || id);
  };
  const scrollNow = expectedRun => {
    if (expectedRun !== run) return;
    const target = targetForHash();
    if (!target) return;
    const header = document.querySelector("header");
    const offset = Math.ceil((header?.getBoundingClientRect().height || 0) + 12);
    const top = Math.max(0, window.scrollY + target.getBoundingClientRect().top - offset);
    // behavior:"instant" is essential: CSS scroll-behavior:smooth otherwise
    // turns behavior:"auto" into a ~1s animation and repeated retries can
    // leave the first paint/viewport at the top.
    window.scrollTo({ top, left: 0, behavior: "instant" });
  };
  const schedule = () => {
    if (!targetForHash()) { stop(); return; }
    stop();
    const expectedRun = run;
    const interrupt = event => {
      if (event.type === "keydown" && !["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(event.key)) return;
      stop();
    };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"];
    events.forEach(type => addEventListener(type, interrupt, { passive: true }));
    removeInterruptListeners = () => events.forEach(type => removeEventListener(type, interrupt));
    requestAnimationFrame(() => scrollNow(expectedRun));
    timers = [0, 50, 150, 400, 900, 1600].map(delay => setTimeout(() => scrollNow(expectedRun), delay));
    if (document.fonts?.ready) document.fonts.ready.then(() => scrollNow(expectedRun)).catch(() => {});
    timers.push(setTimeout(() => { if (expectedRun === run) stop(); }, 2200));
  };
  addEventListener("hashchange", schedule);
  addEventListener("load", schedule);
  addEventListener("pageshow", schedule);
  schedule();
})();
