(function () {
  document.body.dataset.entryStage = "booting";
  try {
    var t = localStorage.getItem("sera-theme") || "glass";
    if (!localStorage.getItem("sera-glass-default-v1")) t = "glass";
    document.body.dataset.theme = t;
  } catch (e) { document.body.dataset.theme = "glass"; }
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
