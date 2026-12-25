(function () {
  document.body.dataset.entryStage = "booting";
  try {
    var t = localStorage.getItem("sera-theme") || "glass";
    if (!localStorage.getItem("sera-glass-default-v1")) t = "glass";
    document.body.dataset.theme = t;
  } catch (e) { document.body.dataset.theme = "glass"; }
  // Watchdog: never an endless spinner. Auth/app code dismisses the
  // loader when ready; if that has not happened in 12s, show a clear
  // Bengali message with a retry button instead of hanging forever.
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
  setTimeout(function () {
    var el = document.getElementById("app-boot-loader");
    if (el && !el.classList.contains("is-done")) { el.classList.add("is-done"); setTimeout(function(){ el.hidden = true; }, 450); }
  }, 10000);
})();
