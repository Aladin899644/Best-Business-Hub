(function () {
  try {
    var lang = localStorage.getItem("sera-language") === "en" ? "en" : "bn";
    document.documentElement.lang = lang;
    document.documentElement.dataset.language = lang;
    document.documentElement.dataset.languagePending = "1";
  } catch (e) {}
  var extRe = /(?:chrome-extension|moz-extension|safari-extension|safari-web-extension):\/\//i;
  window.addEventListener("error", function (ev) {
    var src = String((ev && ev.filename) || "");
    var msg = String((ev && ev.message) || "");
    var stack = String((ev && ev.error && ev.error.stack) || "");
    if (extRe.test(src) || extRe.test(stack) || extRe.test(msg)) {
      ev.preventDefault();
      if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("unhandledrejection", function (ev) {
    var reason = ev && ev.reason;
    var stack = String((reason && reason.stack) || reason || "");
    if (extRe.test(stack)) {
      ev.preventDefault();
      if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
    }
  }, true);
})();
