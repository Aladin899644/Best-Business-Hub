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

(() => {
  const form = document.querySelector('form.search');
  const input = form?.querySelector('.landing-search-input');
  const box = document.getElementById('landing-search-suggestions');
  if (!form || !input || !box) return;
  const INDEX = [{"id":"due","title":"বাকি খাতা","category":"হিসাব","keywords":["due","ledger","বাকি","খাতা"],"next":"/studio/due"},{"id":"dashboard","title":"ড্যাশবোর্ড","category":"হিসাব","keywords":["dashboard","sales","বিক্রি","লাভ"],"next":"/studio/dashboard"},{"id":"products","title":"পণ্য ও স্টক","category":"হিসাব","keywords":["product","stock","পণ্য","স্টক"],"next":"/studio/products"},{"id":"bkash","title":"বিকাশ এজেন্ট হিসাব","category":"মোবাইল ব্যাংকিং","keywords":["bkash","বিকাশ","cash in","ক্যাশ ইন"],"next":"/studio/bkash"},{"id":"nagad","title":"নগদ এজেন্ট হিসাব","category":"মোবাইল ব্যাংকিং","keywords":["nagad","নগদ","cash out","ক্যাশ আউট"],"next":"/studio/nagad"},{"id":"photo-studio-bd","title":"Photo Studio BD","category":"ফটো ও প্রিন্ট","keywords":["photo","passport","stamp","studio","ফটো","পাসপোর্ট","স্ট্যাম্প"],"next":"/tools?q=Photo Studio BD"},{"id":"nid-card-scanner","title":"NID Card Straightener & Scanner","category":"ফটো ও প্রিন্ট","keywords":["nid","card","scanner","straightener","scan","id card","id card print","print","এনআইডি","আইডি","কার্ড","প্রিন্ট","স্ক্যান","সোজা"],"next":"/tools?q=NID Card Straightener & Scanner"},{"id":"joint-photo-maker","title":"যৌথ ছবি তৈরি","category":"ফটো ও প্রিন্ট","keywords":["joint","couple","two","যৌথ","দুইজন","ছবি"],"next":"/tools?q=যৌথ ছবি তৈরি"},{"id":"a4-print-copy","title":"A4 প্রিন্ট কপি","category":"ফটো ও প্রিন্ট","keywords":["a4","print","copy","photo print","document print","প্রিন্ট","কপি","ছবি প্রিন্ট"],"next":"/tools?q=A4 প্রিন্ট কপি"},{"id":"registration-copy","title":"রেজিস্ট্রেশন কপি সহায়ক","category":"ডকুমেন্ট ও ফরম","keywords":["registration","রেজিস্ট্রেশন","পরীক্ষা"],"next":"/tools?q=রেজিস্ট্রেশন কপি সহায়ক"},{"id":"birth-cert-copy","title":"জন্মনিবন্ধন কপি সহায়ক","category":"ডকুমেন্ট ও ফরম","keywords":["birth","certificate","জন্মনিবন্ধন"],"next":"/tools?q=জন্মনিবন্ধন কপি সহায়ক"},{"id":"visa-helper","title":"ভিসা আবেদন সহায়ক","category":"আবেদন সহায়ক","keywords":["visa","passport","ভিসা","পাসপোর্ট"],"next":"/tools?q=ভিসা আবেদন সহায়ক"},{"id":"land-registration","title":"জমি নিবন্ধন তথ্য","category":"আবেদন সহায়ক","keywords":["land","khatian","জমি","দলিল","খতিয়ান"],"next":"/tools?q=জমি নিবন্ধন তথ্য"},{"id":"health-helper","title":"স্বাস্থ্য নিবন্ধন সহায়ক","category":"আবেদন সহায়ক","keywords":["health","medical","স্বাস্থ্য","টিকা"],"next":"/tools?q=স্বাস্থ্য নিবন্ধন সহায়ক"},{"id":"namjari-info","title":"নামজারি তথ্য শীট","category":"আবেদন সহায়ক","keywords":["namjari","mutation","নামজারি"],"next":"/tools?q=নামজারি তথ্য শীট"},{"id":"admission-helper","title":"ভর্তি আবেদন সহায়ক","category":"আবেদন সহায়ক","keywords":["admission","college","university","ভর্তি","শিক্ষা"],"next":"/tools?q=ভর্তি আবেদন সহায়ক"},{"id":"cv-builder","title":"CV / জীবনবৃত্তান্ত তৈরি","category":"ডকুমেন্ট ও ফরম","keywords":["cv","resume","biodata","জীবনবৃত্তান্ত"],"next":"/tools?q=CV / জীবনবৃত্তান্ত তৈরি"},{"id":"routine-maker","title":"সময়সূচী তৈরি","category":"ডকুমেন্ট ও ফরম","keywords":["routine","schedule","সময়সূচী","রুটিন"],"next":"/tools?q=সময়সূচী তৈরি"},{"id":"citizen-cert","title":"নাগরিক সনদ ফরম খসড়া","category":"ডকুমেন্ট ও ফরম","keywords":["citizen","certificate","নাগরিক","সনদ"],"next":"/tools?q=নাগরিক সনদ ফরম খসড়া"},{"id":"gov-form-helper","title":"সরকারি ফরম সহায়ক","category":"ডকুমেন্ট ও ফরম","keywords":["government","form","সরকারি","ফরম"],"next":"/tools?q=সরকারি ফরম সহায়ক"},{"id":"pdf-to-word-info","title":"PDF তথ্য ও বিবরণ","category":"PDF ও ফাইল","keywords":["pdf","info","page","image","word","doc","কনভার্ট","তথ্য","মেটাডেটা"],"next":"/tools?q=PDF তথ্য ও বিবরণ"},{"id":"written-application","title":"লিখিত আবেদন তৈরি","category":"ডকুমেন্ট ও ফরম","keywords":["application","letter","আবেদন","দরখাস্ত"],"next":"/tools?q=লিখিত আবেদন তৈরি"},{"id":"pdf-editor-tool","title":"PDF Merge / সাজান","category":"PDF ও ফাইল","keywords":["pdf","editor","merge","combine","জোড়া","মার্জ","সাজান"],"next":"/tools?q=PDF Merge / সাজান"},{"id":"charter-certificate","title":"সার্টিফিকেট ও চার্টার কার্ড","category":"ফটো ও প্রিন্ট","keywords":["certificate","charter","সার্টিফিকেট","সনদ"],"next":"/tools?q=সার্টিফিকেট ও চার্টার কার্ড"},{"id":"image-compressor","title":"Image Compressor","category":"ইউটিলিটি","keywords":["compress","image","kb","সাইজ","ছবি"],"next":"/tools?q=Image Compressor"},{"id":"image-resizer","title":"Image Resizer","category":"ইউটিলিটি","keywords":["resize","dimension","px","রিসাইজ"],"next":"/tools?q=Image Resizer"},{"id":"image-converter","title":"Image Format Converter","category":"ইউটিলিটি","keywords":["convert","png","jpg","webp","ফরম্যাট"],"next":"/tools?q=Image Format Converter"},{"id":"pdf-split","title":"PDF Split","category":"PDF ও ফাইল","keywords":["pdf","split","extract","আলাদা"],"next":"/tools?q=PDF Split"},{"id":"qr-generator","title":"QR Code Generator","category":"ইউটিলিটি","keywords":["qr","code","barcode","কিউআর"],"next":"/tools?q=QR Code Generator"},{"id":"signature-maker","title":"Signature Maker","category":"ইউটিলিটি","keywords":["signature","sign","স্বাক্ষর","সাইন"],"next":"/tools?q=Signature Maker"},{"id":"photo-bg-editor","title":"AI স্মার্ট ফটো ও আউটফিট স্টুডিও","category":"ফটো ও প্রিন্ট","keywords":["ai","smart","outfit","background","remove bg","আউটফিট","স্মার্ট","ব্যাকগ্রাউন্ড","পোশাক","my qr"],"next":"/tools?q=AI স্মার্ট ফটো ও আউটফিট স্টুডিও"},{"id":"image-to-pdf","title":"ছবি থেকে PDF","category":"PDF ও ফাইল","keywords":["image to pdf","jpg to pdf","png to pdf","ছবি থেকে pdf"],"next":"/tools?q=ছবি থেকে PDF"},{"id":"ocr-text","title":"OCR — ছবি থেকে লেখা","category":"ডকুমেন্ট ও ফরম","keywords":["ocr","text","extract","লেখা","ছবি থেকে লেখা","স্ক্যান লেখা"],"next":"/tools?q=OCR — ছবি থেকে লেখা"},{"id":"gamma-presentation","title":"Gamma — AI প্রেজেন্টেশন","category":"ডকুমেন্ট ও ফরম","keywords":["gamma","presentation","slides","প্রেজেন্টেশন","স্লাইড"],"next":"/tools?q=Gamma — AI প্রেজেন্টেশন"},{"id":"datawrapper-chart","title":"Datawrapper — চার্ট তৈরি","category":"ইউটিলিটি","keywords":["datawrapper","chart","graph","চার্ট","গ্রাফ"],"next":"/tools?q=Datawrapper — চার্ট তৈরি"},{"id":"cleanup-remove","title":"Cleanup — ছবি থেকে মুছুন","category":"ফটো ও প্রিন্ট","keywords":["cleanup","remove object","erase","মুছুন","অবজেক্ট","ছবি থেকে মুছুন"],"next":"/tools?q=Cleanup — ছবি থেকে মুছুন"},{"id":"photopea-editor","title":"Photopea — অনলাইন ফটো এডিটর","category":"ফটো ও প্রিন্ট","keywords":["photopea","psd","photoshop","ফটো এডিটর","ফটোশপ"],"next":"/tools?q=Photopea — অনলাইন ফটো এডিটর"},{"id":"google-fonts","title":"Google Fonts — ফন্ট বাছাই","category":"ইউটিলিটি","keywords":["google fonts","fonts","font","ফন্ট","বাংলা ফন্ট"],"next":"/tools?q=Google Fonts — ফন্ট বাছাই"},{"id":"class-central","title":"Class Central — অনলাইন কোর্স","category":"ইউটিলিটি","keywords":["class central","course","online course","কোর্স","অনলাইন কোর্স","শেখা"],"next":"/tools?q=Class Central — অনলাইন কোর্স"}];
  let matches = [], active = -1;
  const norm = value => String(value || '').toLowerCase().normalize('NFKC').trim();
  const close = () => { box.hidden = true; box.replaceChildren(); matches = []; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const go = item => { location.href = '/login?next=' + encodeURIComponent(item.next); };
  const render = () => {
    const q = norm(input.value);
    if (!q) { close(); return; }
    const tokens = q.split(/\s+/).filter(Boolean);
    matches = INDEX.map(item => {
      const hay = norm([item.title, item.category, ...(item.keywords || [])].join(' '));
      const score = tokens.reduce((sum, token) => sum + (norm(item.title).startsWith(token) ? 4 : hay.includes(token) ? 2 : 0), 0);
      return { item, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6).map(x => x.item);
    box.replaceChildren();
    if (!matches.length) {
      const empty = document.createElement('div'); empty.className = 'search-suggestion'; empty.textContent = 'কোনো টুল মেলেনি — Enter চাপলে সব টুলে খুঁজবে'; box.appendChild(empty);
    } else {
      matches.forEach((item, index) => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'search-suggestion' + (index === active ? ' is-active' : '');
        btn.id = 'landing-search-option-' + index; btn.setAttribute('role', 'option'); btn.setAttribute('aria-selected', index === active ? 'true' : 'false');
        const title = document.createElement('span'); title.textContent = item.title;
        const cat = document.createElement('small'); cat.textContent = item.category;
        btn.append(title, cat); btn.addEventListener('mousedown', event => { event.preventDefault(); go(item); });
        box.appendChild(btn);
      });
    }
    box.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', 'landing-search-option-' + active); else input.removeAttribute('aria-activedescendant');
  };
  input.addEventListener('input', () => { active = -1; render(); });
  input.addEventListener('focus', render);
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); if (!matches.length) render();
      active = matches.length ? (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length : -1; render();
    } else if (event.key === 'Enter' && active >= 0 && matches[active]) { event.preventDefault(); go(matches[active]); }
    else if (event.key === 'Escape') close();
  });
  document.addEventListener('click', event => { if (!form.contains(event.target)) close(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const q = input.value.trim();
    location.href = '/login?next=' + encodeURIComponent(q ? '/tools?q=' + q : '/tools');
  });
})();
