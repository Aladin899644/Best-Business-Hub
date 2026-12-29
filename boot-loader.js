(function () {
  document.body.dataset.entryStage = "booting";
  try {
    var design = window.SeraDesignTheme ? window.SeraDesignTheme.get() : "liquid-glass";
    var base = { glassmorphism: "glass", claymorphism: "light", neumorphism: "light", brutalism: "light", "bento-grid": "glass", skeuomorphism: "night", "liquid-glass": "glass", "spatial-ui": "glass" }[design] || "glass";
    document.body.dataset.designStyle = design;
    document.body.dataset.theme = base;
  } catch (e) { document.body.dataset.designStyle = "liquid-glass"; document.body.dataset.theme = "glass"; }
  // Watchdog: never an endless spinner. Auth/app code dismisses the
  // loader when ready; if that has not happened in 6s, reveal a usable
  // screen (cached app for a returning signed-in user, otherwise login)
  // instead of leaving stage=booting hiding every screen.
  setTimeout(function () {
    var el0 = document.getElementById("app-boot-loader");
    if (!el0 || el0.classList.contains("is-done") || el0.hidden) return;
    if (document.body.dataset.entryStage === "booting" && !/^\/customer(\/|$)/.test(location.pathname)) {
      var hint = "", shop = "";
      try { hint = localStorage.getItem("sera-auth-hint") || ""; shop = localStorage.getItem("sera-shop-type-last") || ""; } catch (e) {}
      document.body.dataset.entryStage = (hint === "1" && (shop === "studio" || shop === "grocery")) ? "app" : "login";
      document.body.dataset.bootFallback = "1";
    }
    el0.classList.add("is-done");
    setTimeout(function(){ el0.hidden = true; }, 450);
  }, 4000);
  // If the watchdog revealed login before script.js bound its handlers,
  // a click must not be silently dead: tell the user it is still loading.
  document.addEventListener("click", function (e) {
    if (window.__seraAppReady) return;
    var btn = e.target && e.target.closest ? e.target.closest("#entry-google-login-btn,#entry-passkey-login-btn,#login-btn,#entry-login-submit-btn,button[type=submit]") : null;
    if (!btn) return;
    var note = document.getElementById("boot-loading-note");
    if (!note) {
      note = document.createElement("div");
      note.id = "boot-loading-note";
      note.setAttribute("role", "status");
      note.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#0b3d91;color:#fff;padding:12px 18px;border-radius:12px;font-weight:700;box-shadow:0 8px 30px rgba(0,0,0,.35)";
      document.body.appendChild(note);
    }
    note.textContent = "অ্যাপ লোড হচ্ছে, একটু অপেক্ষা করে আবার চাপ দিন…";
    setTimeout(function () { if (note) note.remove(); }, 4000);
  }, true);
  setTimeout(function () {
    var el = document.getElementById("app-boot-loader");
    if (!el || el.classList.contains("is-done") || el.hidden) return;
    var card = el.querySelector(".boot-loader-card");
    if (!card || card.querySelector(".boot-loader-retry")) return;
    var msg = document.createElement("div");
    msg.className = "boot-loader-slow";
    msg.textContent = "লোড হতে দেরি হচ্ছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "boot-loader-retry";
    btn.textContent = "আবার চেষ্টা করুন";
    btn.addEventListener("click", function () { location.reload(); });
    card.appendChild(msg); card.appendChild(btn);
  }, 12000);
})();
