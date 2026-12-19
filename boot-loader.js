(function () {
  document.body.dataset.entryStage = "booting";
  try {
    var t = localStorage.getItem("sera-theme") || "glass";
    if (!localStorage.getItem("sera-glass-default-v1")) t = "glass";
    document.body.dataset.theme = t;
  } catch (e) {
    document.body.dataset.theme = "glass";
  }
  setTimeout(function () {
    var el = document.getElementById("app-boot-loader");
    if (el && !el.classList.contains("is-done")) {
      el.classList.add("is-done");
      setTimeout(function () { el.hidden = true; }, 220);
    }
    if (document.body.dataset.entryStage === "booting") {
      document.body.dataset.entryStage = "login";
    }
  }, 950);
})();
