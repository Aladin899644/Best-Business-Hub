/* Sera Business Hub — shared 8-style design theme switcher.
   Loaded in <head> on landing, dashboard app and studio hub so the
   saved style applies before first paint (no flash, no route change).
   Persistence is per browser/device: one localStorage key shared by
   every surface on this origin, synced across tabs and the embedded
   studio-hub iframe through the storage event. */
(function () {
  "use strict";
  var STORAGE_KEY = "sera-design-style-v1";
  var LEGACY_KEY = "sera-theme";
  var DEFAULT_STYLE = "liquid-glass";

  var STYLES = [
    { id: "glassmorphism", name: "ঝাপসা কাচ", bn: "Glassmorphism", desc: "স্বচ্ছ কাচের মতো নরম ব্লার", base: "glass", swatch: "linear-gradient(135deg,#38bdf8,#2563eb 55%,#7c3aed)" },
    { id: "claymorphism", name: "নরম মাটির 3D", bn: "Claymorphism", desc: "ফোলা, গোলগাল ও বন্ধুসুলভ", base: "light", swatch: "linear-gradient(135deg,#ffb199,#ff7a59 55%,#f43f5e)" },
    { id: "neumorphism", name: "নরম উঁচু বাটন", bn: "Neumorphism", desc: "হালকা ছায়ায় উঁচু-নিচু পৃষ্ঠ", base: "light", swatch: "linear-gradient(135deg,#ffffff,#dbe4ef 60%,#b9c7d8)" },
    { id: "brutalism", name: "বড় স্পষ্ট লেখা", bn: "Brutalism", desc: "মোটা বর্ডার, শক্ত ছায়া, স্পষ্ট", base: "light", swatch: "linear-gradient(135deg,#fde047 0 55%,#111111 55% 72%,#ef4444 72%)" },
    { id: "bento-grid", name: "বক্স লেআউট", bn: "Bento Grid", desc: "খোপে খোপে সাজানো কার্ড", base: "glass", swatch: "linear-gradient(135deg,#052e22,#065f46 55%,#10b981)" },
    { id: "skeuomorphism", name: "আসল জিনিসের মতো", bn: "Skeuomorphism", desc: "চামড়া-কাঠের উষ্ণ বাস্তব ভাব", base: "night", swatch: "linear-gradient(135deg,#92400e,#78350f 55%,#451a03)" },
    { id: "liquid-glass", name: "প্রিমিয়াম কাচ + বক্স", bn: "Liquid Glass + Bento", desc: "ডিফল্ট লুক — তরল কাচ ও বেন্টো কার্ড", base: "glass", swatch: "linear-gradient(135deg,#04101f,#0a2a4a 55%,#00d084)" },
    { id: "spatial-ui", name: "ভাসমান প্যানেল", bn: "Spatial UI", desc: "গভীর ছায়ায় ভেসে থাকা স্তর", base: "glass", swatch: "linear-gradient(135deg,#020617,#1e1b4b 55%,#6d28d9)" }
  ];
  var BY_ID = {};
  STYLES.forEach(function (s) { BY_ID[s.id] = s; });

  // Old 4-theme choices map to the closest new style so an existing
  // user's look is preserved instead of silently reset.
  var LEGACY_MAP = {
    glass: "liquid-glass",
    light: "neumorphism",
    dark: "spatial-ui",
    night: "skeuomorphism",
    "liquid-bento": "liquid-glass",
    bento: "bento-grid",
    glassmorphism: "glassmorphism",
    claymorphism: "claymorphism",
    neumorphism: "neumorphism",
    brutalism: "brutalism",
    "bento-grid": "bento-grid",
    skeuomorphism: "skeuomorphism",
    "liquid-glass": "liquid-glass",
    "spatial-ui": "spatial-ui"
  };

  function normalize(value) {
    if (!value) return null;
    var v = String(value).trim().toLowerCase();
    if (BY_ID[v]) return v;
    return LEGACY_MAP[v] || null;
  }

  function readStored() {
    try {
      return normalize(localStorage.getItem(STORAGE_KEY)) ||
        normalize(localStorage.getItem(LEGACY_KEY)) ||
        DEFAULT_STYLE;
    } catch (e) {
      return DEFAULT_STYLE;
    }
  }

  var current = readStored();

  function apply(styleId, opts) {
    var next = normalize(styleId) || DEFAULT_STYLE;
    current = next;
    var root = document.documentElement;
    root.dataset.designStyle = next;
    root.dataset.designBase = BY_ID[next].base;
    root.style.colorScheme = BY_ID[next].base === "light" ? "light" : "dark";
    if (document.body) {
      document.body.dataset.designStyle = next;
      // Legacy dashboard CSS keys off body[data-theme]; keep it on the
      // closest base so every existing component rule still applies.
      document.body.dataset.theme = BY_ID[next].base;
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", BY_ID[next].base === "light" ? "#eef3f8" : "#04101f");
    if (!opts || opts.persist !== false) {
      try {
        localStorage.setItem(STORAGE_KEY, next);
        localStorage.setItem(LEGACY_KEY, BY_ID[next].base);
      } catch (e) { /* private mode: style still applies for this page */ }
    }
    syncUi();
    try {
      window.dispatchEvent(new CustomEvent("sera-design-style", { detail: { style: next } }));
    } catch (e) { /* older engines */ }
    return next;
  }

  function setStyle(styleId, opts) {
    var next = apply(styleId);
    if (!opts || !opts.silent) announce(BY_ID[next].name + " স্টাইল চালু হয়েছে");
    return next;
  }

  function cycle() {
    var idx = STYLES.findIndex(function (s) { return s.id === current; });
    return setStyle(STYLES[(idx + 1) % STYLES.length].id);
  }

  var liveRegion = null;
  function announce(message) {
    if (!document.body) return;
    if (!liveRegion) {
      liveRegion = document.createElement("span");
      liveRegion.className = "sera-theme-live";
      liveRegion.setAttribute("role", "status");
      liveRegion.setAttribute("aria-live", "polite");
      document.body.appendChild(liveRegion);
    }
    liveRegion.textContent = "";
    window.setTimeout(function () { liveRegion.textContent = message; }, 30);
  }

  function buildSwitcher(host) {
    if (host.dataset.seraThemeReady === "1") return;
    host.dataset.seraThemeReady = "1";
    host.classList.add("sera-theme-switcher");

    var button = document.createElement("button");
    button.type = "button";
    button.className = "sera-theme-button";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "ওয়েবসাইটের ডিজাইন স্টাইল বেছে নিন");
    button.title = "ডিজাইন স্টাইল";
    button.innerHTML =
      '<span class="sera-theme-button-swatch" aria-hidden="true"></span>' +
      '<span class="sera-theme-button-label">স্টাইল</span>' +
      '<span class="sera-theme-button-caret" aria-hidden="true">▾</span>';

    var menu = document.createElement("div");
    menu.className = "sera-theme-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "ডিজাইন স্টাইল");
    menu.hidden = true;

    var heading = document.createElement("p");
    heading.className = "sera-theme-menu-heading";
    heading.textContent = "আপনার পছন্দের স্টাইল বেছে নিন";
    menu.appendChild(heading);

    var items = STYLES.map(function (style) {
      var item = document.createElement("button");
      item.type = "button";
      item.className = "sera-theme-option";
      item.setAttribute("role", "menuitemradio");
      item.dataset.styleId = style.id;
      item.innerHTML =
        '<span class="sera-theme-swatch" aria-hidden="true" style="background:' + style.swatch + '"></span>' +
        '<span class="sera-theme-option-copy"><strong>' + style.name + '</strong>' +
        '<small>' + style.bn + " · " + style.desc + "</small></span>" +
        '<span class="sera-theme-check" aria-hidden="true">✓</span>';
      item.addEventListener("click", function () {
        setStyle(style.id);
        closeMenu(true);
      });
      menu.appendChild(item);
      return item;
    });

    var note = document.createElement("p");
    note.className = "sera-theme-menu-note";
    note.textContent = "পছন্দ এই ব্রাউজারেই সেভ থাকবে — ল্যান্ডিং, ড্যাশবোর্ড ও টুলসে একই স্টাইল দেখাবে।";
    menu.appendChild(note);

    host.appendChild(button);
    host.appendChild(menu);

    function openMenu(focusSelected) {
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      host.classList.add("is-open");
      if (focusSelected) {
        var selected = items.find(function (i) { return i.dataset.styleId === current; }) || items[0];
        selected.focus();
      }
    }
    function closeMenu(refocus) {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      host.classList.remove("is-open");
      if (refocus) button.focus();
    }

    button.addEventListener("click", function () {
      if (menu.hidden) openMenu(false); else closeMenu(false);
    });
    button.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        openMenu(true);
      } else if (e.key === "Escape") {
        closeMenu(false);
      }
    });
    menu.addEventListener("keydown", function (e) {
      var idx = items.indexOf(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); closeMenu(true); }
      else if (e.key === "ArrowDown") { e.preventDefault(); items[(idx + 1) % items.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(idx - 1 + items.length) % items.length].focus(); }
      else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === "Tab") { closeMenu(false); }
    });
    document.addEventListener("click", function (e) {
      if (!host.contains(e.target)) closeMenu(false);
    });
    host._seraThemeSync = function () {
      button.querySelector(".sera-theme-button-swatch").style.background = BY_ID[current].swatch;
      button.setAttribute("aria-label", "ডিজাইন স্টাইল: " + BY_ID[current].name + "। বদলাতে চাপ দিন");
      items.forEach(function (item) {
        var selected = item.dataset.styleId === current;
        item.setAttribute("aria-checked", selected ? "true" : "false");
        item.classList.toggle("is-selected", selected);
      });
    };
    host._seraThemeSync();
  }

  function syncUi() {
    document.querySelectorAll(".sera-theme-switcher").forEach(function (host) {
      if (host._seraThemeSync) host._seraThemeSync();
    });
    var select = document.getElementById("theme-select");
    if (select && select.value !== current) select.value = current;
  }

  function mount() {
    if (!document.body) return;
    document.body.dataset.designStyle = current;
    document.body.dataset.theme = BY_ID[current].base;
    var hosts = document.querySelectorAll("[data-sera-theme-switcher]");
    // A fallback floating button may mount before React renders the real
    // header slot; once a real slot exists, remove the duplicate.
    if (hosts.length > 1) {
      hosts.forEach(function (host) {
        if (host.classList.contains("sera-theme-floating")) host.remove();
      });
      hosts = document.querySelectorAll("[data-sera-theme-switcher]");
    }
    hosts.forEach(buildSwitcher);
    if (!hosts.length) {
      // Fallback only where no header slot exists (e.g. a bare tool
      // page). Embedded hub iframes skip it: the parent dashboard
      // switcher already controls the shared saved style.
      var embedded = false;
      try { embedded = new URLSearchParams(location.search).get("embed") === "1" || window.self !== window.top; } catch (e) { embedded = true; }
      if (!embedded) {
        var host = document.createElement("div");
        host.className = "sera-theme-floating";
        host.setAttribute("data-sera-theme-switcher", "");
        document.body.appendChild(host);
        buildSwitcher(host);
      }
    }
    syncUi();
  }

  // Apply before paint; body may not exist yet in <head>.
  apply(current, { persist: false });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
  // React hub renders its header after this script: watch briefly for
  // the placeholder instead of polling forever.
  if (typeof MutationObserver !== "undefined") {
    var observer = new MutationObserver(function () {
      if (document.querySelector("[data-sera-theme-switcher]:not([data-sera-theme-ready])")) mount();
    });
    var startObserver = function () {
      if (document.body) observer.observe(document.body, { childList: true, subtree: true });
      window.setTimeout(function () { observer.disconnect(); }, 15000);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startObserver);
    else startObserver();
  }

  // Another tab / the parent dashboard changed the style: follow it.
  window.addEventListener("storage", function (e) {
    if (e.key === STORAGE_KEY && e.newValue) apply(e.newValue, { persist: false });
  });

  window.SeraDesignTheme = {
    styles: STYLES.map(function (s) { return { id: s.id, name: s.name, bn: s.bn, desc: s.desc, base: s.base }; }),
    get: function () { return current; },
    set: setStyle,
    cycle: cycle,
    normalize: normalize,
    defaultStyle: DEFAULT_STYLE,
    storageKey: STORAGE_KEY
  };
})();
