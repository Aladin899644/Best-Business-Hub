const installButton = document.getElementById("install-app-btn");
const mobileDrawerInstallBtn = document.getElementById("mobile-drawer-install-btn");
const settingsInstallBtn = document.getElementById("settings-install-apk-btn");
const settingsApkZipBtn = document.getElementById("settings-download-apk-zip-btn");
const adminApkZipBtn = document.getElementById("admin-export-apk-btn");
const settingsCopyUrlBtn = document.getElementById("settings-apk-copy-url-btn");
const settingsApkStatus = document.getElementById("settings-apk-status");
const settingsApkBadge = document.getElementById("settings-apk-readiness");
const installModal = document.getElementById("app-install-modal");
const installModalClose = document.getElementById("app-install-modal-close");
const installModalIframeNote = document.getElementById("install-modal-iframe-note");
const installModalOpenLink = document.getElementById("install-modal-open-link");
const installModalPromptBtn = document.getElementById("install-modal-prompt-btn");
const installModalCopyBtn = document.getElementById("install-modal-copy-btn");
const installModalApkBtn = document.getElementById("install-modal-apk-btn");
const installModalExeBtn = document.getElementById("install-modal-exe-btn");
const settingsExeZipBtn = document.getElementById("settings-download-exe-zip-btn");
const offlineBanner = document.getElementById("offline-banner");
const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone;
let installPrompt = null;

function openInstallGuideModal() {
  if (!installModal) return;
  const inIframe = window.self !== window.top;
  const liveUrl = location.protocol === "https:" ? `${location.origin}/` : "https://businesshisab.pages.dev/";
  if (installModalIframeNote) installModalIframeNote.hidden = !inIframe;
  if (installModalOpenLink) {
    installModalOpenLink.href = liveUrl;
    installModalOpenLink.hidden = !inIframe;
  }
  if (installModalPromptBtn) installModalPromptBtn.hidden = !installPrompt;
  const drawer = document.getElementById("mobile-app-drawer");
  const backdrop = document.getElementById("mobile-drawer-backdrop");
  if (drawer) drawer.hidden = true;
  if (backdrop) backdrop.hidden = true;
  installModal.style.display = "flex";
}

function closeInstallGuideModal() {
  if (installModal) installModal.style.display = "none";
}

function syncInstallButtonsVisibility() {
  if (installButton) {
    installButton.hidden = isStandalone;
    installButton.classList.toggle("is-ready", Boolean(installPrompt) && !isStandalone);
  }
  if (mobileDrawerInstallBtn) {
    mobileDrawerInstallBtn.hidden = isStandalone;
  }
  if (installModalPromptBtn) {
    installModalPromptBtn.hidden = !installPrompt || isStandalone;
  }
}

function notifyPwaUser(msg, tone = "info", durationMs = 5500) {
  if (settingsApkStatus) {
    settingsApkStatus.textContent = msg;
  }
  if (typeof window.showAppToast === "function") {
    window.showAppToast(msg, tone, durationMs);
  } else if (offlineBanner) {
    offlineBanner.textContent = msg;
    offlineBanner.hidden = false;
    setTimeout(updateConnectionStatus, durationMs);
  }
}

function updateConnectionStatus() {
  if (!offlineBanner) return;
  const language = document.documentElement.lang === "en" ? "en" : "bn";
  offlineBanner.textContent = navigator.onLine
    ? (language === "en" ? "Back online. Your records will sync when available." : "ইন্টারনেট সংযোগ ফিরে এসেছে। সংযোগ থাকলে আপনার হিসাব সিঙ্ক হবে।")
    : (language === "en" ? "You are offline. Saved app pages are available; live data needs internet." : "আপনি অফলাইনে আছেন। অ্যাপের সংরক্ষিত পৃষ্ঠা দেখা যাবে, লাইভ ডেটার জন্য ইন্টারনেট লাগবে।");
  offlineBanner.hidden = navigator.onLine;
}

function updateApkReadinessUi() {
  if (!settingsApkBadge) return;
  const hasSw = "serviceWorker" in navigator;
  const isHttps = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if (isStandalone) {
    settingsApkBadge.textContent = "Installed (App Mode)";
    settingsApkBadge.classList.add("is-ok");
  } else if (hasSw && isHttps) {
    settingsApkBadge.textContent = installPrompt ? "APK / WebAPK Ready" : "PWA + Fast Cache Ready";
    settingsApkBadge.classList.add("is-ok");
  } else {
    settingsApkBadge.textContent = "HTTPS Required for APK";
  }
}

if ("serviceWorker" in navigator) {
  // Never reload on controllerchange: skipWaiting+claim on a deploy
  // made the whole site visibly load twice. The network-first shell
  // already serves fresh code; a new worker simply takes over for
  // the next navigation.
  navigator.serviceWorker.register("/service-worker.js", { scope: "/", updateViaCache: "none" })
    .then(registration => {
      // Check for a new worker immediately and whenever the app
      // returns to the foreground; activation is skipWaiting+claim
      // and navigations are network-first, so no reload is needed.
      registration.update().catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
      updateApkReadinessUi();
    })
    .catch(error => console.error("Service worker registration failed:", error));
}

syncInstallButtonsVisibility();

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
  syncInstallButtonsVisibility();
  updateApkReadinessUi();
});

async function triggerAppInstall() {
  if (isStandalone) {
    notifyPwaUser("অ্যাপটি ইতিমধ্যে আপনার ডিভাইসে ইনস্টল করা অবস্থায় চলছে।", "info", 4500);
    return;
  }
  if (!installPrompt) {
    if (installModal) {
      openInstallGuideModal();
      return;
    }
    const language = document.documentElement.lang === "en" ? "en" : "bn";
    const inIframe = window.self !== window.top;
    let instructions = "";
    if (inIframe) {
      instructions = language === "en"
        ? "Direct install is blocked inside a preview frame. Open the app in Chrome/Edge or download the Android APK Project ZIP below."
        : "প্রিভিউ ফ্রেমের ভেতর থেকে সরাসরি WebAPK ইনস্টল হয় না। আলাদা Chrome ট্যাবে খুলুন অথবা নিচ থেকে Android APK প্রজেক্ট (.zip) ডাউনলোড করুন।";
    } else if (isIos) {
      instructions = language === "en"
        ? "To install on iPhone/iPad, tap Share in Safari, then choose Add to Home Screen."
        : "ইনস্টল করতে Safari-তে Share আইকন (□↑) চাপুন, তারপর Add to Home Screen নির্বাচন করুন।";
    } else {
      instructions = language === "en"
        ? "Click the browser menu (⋮) or address-bar install icon, then choose Install app or Add to Home Screen."
        : "ব্রাউজারের ডানদিকে মেনু (⋮) বা অ্যাড্রেস বারের ইনস্টল আইকনে ক্লিক করে 'Install app' অথবা 'Add to Home Screen' নির্বাচন করুন।";
    }
    notifyPwaUser(instructions, "info", 6500);
    return;
  }

  await installPrompt.prompt();
  const choice = await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  if (choice?.outcome === "accepted") {
    closeInstallGuideModal();
    if (installButton) {
      installButton.classList.remove("is-ready");
      installButton.hidden = true;
    }
    if (mobileDrawerInstallBtn) mobileDrawerInstallBtn.hidden = true;
    updateApkReadinessUi();
  }
  syncInstallButtonsVisibility();
}

async function downloadAndroidApkProjectZip(btn) {
  const prevHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;
  try {
    const headers = typeof window.SeraPaymentHost?.getAdminHeaders === "function"
      ? await window.SeraPaymentHost.getAdminHeaders()
      : typeof window.SeraPaymentHost?.getAuthHeaders === "function"
        ? await window.SeraPaymentHost.getAuthHeaders()
        : {};
    const appOrigin = location.protocol === "https:" ? location.origin + "/" : "https://businesshisab.pages.dev/";
    const res = await fetch(`/api/android/export-apk-project?appUrl=${encodeURIComponent(appOrigin)}`, {
      headers,
      credentials: "same-origin"
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "APK প্রজেক্ট ডাউনলোড করতে আগে লগইন করুন।");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sera-business-hub-android-apk-project.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    notifyPwaUser(
      "Android APK প্রজেক্ট (.zip) ডাউনলোড হয়েছে! ZIP আনজিপ করে GitHub Actions বা Android Studio-তে 'gradle assembleDebug' চালালেই .apk তৈরি হবে।",
      "success",
      7000
    );
  } catch (err) {
    notifyPwaUser(err?.message || "APK প্রজেক্ট ডাউনলোড ব্যর্থ হয়েছে।", "error", 5500);
  } finally {
    if (btn) {
      btn.disabled = false;
      if (prevHtml) btn.innerHTML = prevHtml;
    }
  }
}

async function downloadWindowsExeProjectZip(btn) {
  const prevHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;
  try {
    const headers = typeof window.SeraPaymentHost?.getAdminHeaders === "function"
      ? await window.SeraPaymentHost.getAdminHeaders()
      : typeof window.SeraPaymentHost?.getAuthHeaders === "function"
        ? await window.SeraPaymentHost.getAuthHeaders()
        : {};
    const appOrigin = location.protocol === "https:" ? location.origin + "/" : "https://businesshisab.pages.dev/";
    const res = await fetch(`/api/desktop/export-exe-project?appUrl=${encodeURIComponent(appOrigin)}`, {
      headers,
      credentials: "same-origin"
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Windows .exe প্রজেক্ট ডাউনলোড করতে আগে লগইন করুন।");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sera-business-hub-windows-exe-project.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    notifyPwaUser(
      "Windows .exe প্রজেক্ট (.zip) ডাউনলোড হয়েছে! GitHub Actions-এ 'Build Windows EXE' চালালে অথবা PC-তে 'npm install && npm run build:exe' দিলেই আসল .exe তৈরি হবে।",
      "success",
      7500
    );
  } catch (err) {
    notifyPwaUser(err?.message || "Windows .exe প্রজেক্ট ডাউনলোড ব্যর্থ হয়েছে।", "error", 5500);
  } finally {
    if (btn) {
      btn.disabled = false;
      if (prevHtml) btn.innerHTML = prevHtml;
    }
  }
}

if (installButton) installButton.addEventListener("click", triggerAppInstall);
if (mobileDrawerInstallBtn) mobileDrawerInstallBtn.addEventListener("click", triggerAppInstall);
if (settingsInstallBtn) settingsInstallBtn.addEventListener("click", triggerAppInstall);
if (settingsApkZipBtn) settingsApkZipBtn.addEventListener("click", () => downloadAndroidApkProjectZip(settingsApkZipBtn));
if (settingsExeZipBtn) settingsExeZipBtn.addEventListener("click", () => downloadWindowsExeProjectZip(settingsExeZipBtn));
if (adminApkZipBtn) adminApkZipBtn.addEventListener("click", () => downloadAndroidApkProjectZip(adminApkZipBtn));
if (installModalApkBtn) installModalApkBtn.addEventListener("click", () => downloadAndroidApkProjectZip(installModalApkBtn));
if (installModalExeBtn) installModalExeBtn.addEventListener("click", () => downloadWindowsExeProjectZip(installModalExeBtn));
if (installModalPromptBtn) installModalPromptBtn.addEventListener("click", triggerAppInstall);
if (installModalClose) installModalClose.addEventListener("click", closeInstallGuideModal);
if (installModal) {
  installModal.addEventListener("click", e => {
    if (e.target === installModal) closeInstallGuideModal();
  });
}
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && installModal && installModal.style.display === "flex") {
    closeInstallGuideModal();
  }
});

async function copyLiveAppUrl() {
  const liveUrl = location.protocol === "https:" ? `${location.origin}/` : "https://businesshisab.pages.dev/";
  try {
    await navigator.clipboard.writeText(liveUrl);
    notifyPwaUser(`অ্যাপ লিংক কপি হয়েছে: ${liveUrl} — Chrome বা Safari-তে খুলে ইনস্টল করুন।`, "success", 6000);
  } catch {
    notifyPwaUser(`লাইভ URL: ${liveUrl}`, "info", 6000);
  }
}
if (settingsCopyUrlBtn) settingsCopyUrlBtn.addEventListener("click", copyLiveAppUrl);
if (installModalCopyBtn) installModalCopyBtn.addEventListener("click", copyLiveAppUrl);

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  closeInstallGuideModal();
  if (installButton) {
    installButton.classList.remove("is-ready");
    installButton.hidden = true;
  }
  if (mobileDrawerInstallBtn) mobileDrawerInstallBtn.hidden = true;
  updateApkReadinessUi();
});

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
updateConnectionStatus();
updateApkReadinessUi();
