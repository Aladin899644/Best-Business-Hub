const path = require("path");
const { app, BrowserWindow, shell } = require("electron");

const APP_URL = process.env.SERA_APP_URL || "https://businesshisab.pages.dev/";
const APP_ORIGIN = (() => {
  try {
    return new URL(APP_URL).origin;
  } catch {
    return "https://businesshisab.pages.dev";
  }
})();

let mainWindow = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function isAllowedAuthPopup(targetUrl) {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return (
      host === "accounts.google.com" ||
      host.endsWith(".firebaseapp.com") ||
      host.endsWith(".web.app") ||
      host.endsWith(".googleapis.com")
    );
  } catch {
    return false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    title: "Sera Business Hub",
    backgroundColor: "#07194b",
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url) return { action: "deny" };
    try {
      const parsed = new URL(url);
      if (parsed.origin === APP_ORIGIN || isAllowedAuthPopup(url)) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }
      if (["https:", "http:", "mailto:", "tel:"].includes(parsed.protocol)) {
        shell.openExternal(url);
      }
    } catch {}
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (String(validatedURL || "").startsWith("data:")) return;
    const offlineHtml = `<!doctype html><html lang="bn"><head><meta charset="utf-8"><title>Sera Business Hub</title><style>
      body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#07194b;color:#fff;font-family:system-ui,sans-serif;text-align:center;padding:24px}
      .box{max-width:420px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:18px;padding:28px}
      button{margin-top:16px;padding:11px 22px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
    </style></head><body><div class="box"><h2>ইন্টারনেট সংযোগ নেই</h2><p>সেরা বিজনেস হাব চালু করতে ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।</p><button onclick="location.href='${APP_URL.replace(/'/g, "")}'">আবার চেষ্টা করুন</button></div></body></html>`;
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(offlineHtml)}`);
  });

  mainWindow.loadURL(APP_URL);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
