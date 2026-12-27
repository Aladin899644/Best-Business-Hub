// Returning signed-in users go straight to the dashboard. The hint is
// only a routing hint: /login verifies the real Firebase/workspace
// session and shows the login form if it has expired. Crawlers and
// logged-out visitors keep the public SEO landing page.
(function () {
  try {
    if (localStorage.getItem("sera-auth-hint") === "1") {
      location.replace("/login?next=%2Fstudio%2Fdashboard");
    }
  } catch (e) {}
})();
