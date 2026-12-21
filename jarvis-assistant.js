(() => {
  const $ = (id) => document.getElementById(id);

  // ── Persistent State ────────────────────────────────────────────────────────
  let bridge = null;
  let hudState = "idle";
  let muted = true;
  let isSpeakingNow = false;
  let speechSeqId = 0;
  let currentAudio = null;
  let currentAudioUrl = null;
  let speechAbortController = null;
  let ttsAvailable = true;
  let recognition = null;
  let wakeRecognition = null;
  let micStream = null;
  let audioCtx = null;
  let analyserNode = null;
  let audioDataArray = null;
  let audioRafId = null;
  let speakingPulseTimer = null;
  let liveAudioLevel = 0;
  let smoothedAmp = 0;
  let activeVoiceTargetInput = null;
  let activeVoiceButton = null;

  let speechLang = (() => {
    try {
      return localStorage.getItem("sera-jarvis-speech-lang") || "bn-BD";
    } catch {
      return "bn-BD";
    }
  })();

  let ttsVoice = (() => {
    try {
      const migrated = localStorage.getItem("sera-jarvis-voice-v2") === "1";
      const saved = localStorage.getItem("sera-jarvis-tts-voice");
      if (!migrated) {
        const next = (!saved || saved === "bn-BD-PradeepNeural") ? "bn-IN-TanishaaNeural" : saved;
        localStorage.setItem("sera-jarvis-voice-v2", "1");
        localStorage.setItem("sera-jarvis-tts-voice", next);
        return next;
      }
      return saved || "bn-IN-TanishaaNeural";
    } catch {
      return "bn-IN-TanishaaNeural";
    }
  })();

  const ttsBlobCache = new Map();

  let alwaysOnEnabled = (() => {
    try {
      return localStorage.getItem("sera-jarvis-always-on") === "1";
    } catch {
      return false;
    }
  })();

  let bargeInEnabled = (() => {
    try {
      return localStorage.getItem("sera-jarvis-bargein") !== "0";
    } catch {
      return true;
    }
  })();

  let lookPrefs = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem("sera-m58-look") || "null");
      if (saved && typeof saved === "object") {
        return {
          centre: ["face", "reactor", "classic"].includes(saved.centre) ? saved.centre : "face",
          panels: saved.panels === "classic" ? "classic" : "hud",
          scanlines: saved.scanlines !== false,
          motion: ["full", "calm", "off"].includes(saved.motion) ? saved.motion : "full",
          accent: typeof saved.accent === "string" ? saved.accent : "#00d4ff"
        };
      }
    } catch {}
    return { centre: "face", panels: "hud", scanlines: true, motion: "full", accent: "#00d4ff" };
  })();

  let visionStream = null;
  let visionMode = null;
  let cameraFacingMode = "environment";
  let mediaKeepAliveAudio = null;
  let wakeLockSentinel = null;
  let securityTimerId = null;
  let securityTickId = null;
  let securityEndAt = 0;
  let securityMode = "logout";
  let screenLocked = false;
  let lockClockTimer = null;
  let pipWindow = null;
  const activeReminders = [];
  const jarvisChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("sera-jarvis-sync") : null;
  let remotePairing = null;
  let remoteWs = null;
  let remoteWsPingTimer = null;
  let remoteWsReconnectTimer = null;
  let remotePairingPromise = null;
  let lastRemoteDevices = [];

  // Telemetry & Canvas Data
  let faceMesh = null;
  let metricsTimer = null;
  const netSamples = new Array(60).fill(0);
  let lastMetrics = { cpuPct: 0, memPct: 0, diskPct: 0, loadAvg: 0, netKbs: 0, uptimeSec: 0, procCount: 0, platform: "LINUX", cores: 1 };
  let metricsLoaded = false;
  let reactorSpin = 0;
  let hudPhase = 0;
  let blinkPhase = 1;
  let nextBlinkAt = performance.now() + 2600;
  let lastFrameTs = performance.now();

  const motes3d = Array.from({ length: 22 }, (_, i) => ({
    r: 1.18 + ((i * 17) % 37) / 100,
    ph: (i * 1.91) % (Math.PI * 2),
    y: -0.5 + ((i * 23) % 100) / 100,
    sp: 0.28 + ((i * 13) % 60) / 100
  }));

  // ── Mark LVIII Color System (gui/theme.py) ──────────────────────────────────
  const palette = {
    bg: "#00060a",
    panel: "#010d14",
    panel2: "#010f18",
    border: "#0d3347",
    borderB: "#1a5c7a",
    pri: "#00d4ff",
    priDim: "#007a99",
    priGho: "#001f2e",
    text: "#8ffcff",
    textDim: "#3a8a9a",
    textMed: "#5ab8cc",
    white: "#d8f8ff",
    barBg: "#011520",
    acc: "#ff6b00",
    acc2: "#ffcc00",
    amb: "#ffb547",
    green: "#00ff88",
    red: "#ff3355",
    mutedC: "#ff3366"
  };

  function hexToRgb(hex) {
    const h = String(hex || "#00d4ff").replace("#", "");
    const v = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16) || 0;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    const s = max === 0 ? 0 : d / max;
    const v = max;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h, s, v];
  }

  function hsvToHex(h, s, v) {
    const i = Math.floor(h * 6);
    const f = h * 6 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    let r = 0, g = 0, b = 0;
    switch (i % 6) {
      case 0: r = v; g = t; b = p; break;
      case 1: r = q; g = v; b = p; break;
      case 2: r = p; g = v; b = t; break;
      case 3: r = p; g = q; b = v; break;
      case 4: r = t; g = p; b = v; break;
      case 5: r = v; g = p; b = q; break;
    }
    const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, "0");
    return "#" + toHex(r) + toHex(g) + toHex(b);
  }

  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`;
  }

  const BASE_HUE_DEFAULTS = {
    bg: "#00060a", panel: "#010d14", panel2: "#010f18", border: "#0d3347", borderB: "#1a5c7a",
    pri: "#00d4ff", priDim: "#007a99", priGho: "#001f2e", text: "#8ffcff", textDim: "#3a8a9a",
    textMed: "#5ab8cc", white: "#d8f8ff", barBg: "#011520"
  };

  function applyUiAccent(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(String(hex || "").trim())) return;
    lookPrefs.accent = hex.toLowerCase();
    const [ar, ag, ab] = hexToRgb(lookPrefs.accent);
    const [ah, as, av] = rgbToHsv(ar, ag, ab);
    for (const [k, defHex] of Object.entries(BASE_HUE_DEFAULTS)) {
      const [dr, dg, db] = hexToRgb(defHex);
      const [, ds, dv] = rgbToHsv(dr, dg, db);
      palette[k] = hsvToHex(ah, Math.min(1, ds * (as > 0.1 ? 1 : 0.35)), dv * (k === "pri" ? Math.max(0.75, av) : 1));
    }
    if (lookPrefs.accent === "#00d4ff") Object.assign(palette, BASE_HUE_DEFAULTS);
    const root = $("mark58-root");
    if (root) {
      root.style.setProperty("--m58-bg", palette.bg);
      root.style.setProperty("--m58-panel", palette.panel);
      root.style.setProperty("--m58-panel2", palette.panel2);
      root.style.setProperty("--m58-border", palette.border);
      root.style.setProperty("--m58-border-b", palette.borderB);
      root.style.setProperty("--m58-pri", palette.pri);
      root.style.setProperty("--m58-pri-dim", palette.priDim);
      root.style.setProperty("--m58-pri-gho", palette.priGho);
      root.style.setProperty("--m58-text", palette.text);
      root.style.setProperty("--m58-text-dim", palette.textDim);
      root.style.setProperty("--m58-text-med", palette.textMed);
      root.style.setProperty("--m58-white", palette.white);
      root.style.setProperty("--m58-bar-bg", palette.barBg);
    }
    const hueSlider = $("m58-hue-slider");
    if (hueSlider) hueSlider.value = String(Math.round(ah * 360));
    document.querySelectorAll(".m58-swatch").forEach((sw) => {
      sw.classList.toggle("is-on", sw.dataset.accent?.toLowerCase() === lookPrefs.accent);
    });
    saveLookPrefs();
    drawGroundAndConnectors();
    refreshAllGauges();
  }

  function saveLookPrefs() {
    try { localStorage.setItem("sera-m58-look", JSON.stringify(lookPrefs)); } catch {}
  }

  function applyLookPrefsToDom() {
    const root = $("mark58-root");
    if (root) {
      root.dataset.hud = lookPrefs.panels === "hud" ? "true" : "false";
      root.dataset.scanlines = lookPrefs.scanlines ? "true" : "false";
    }
    document.querySelectorAll("#m58-look-centre .m58-seg").forEach((b) => b.classList.toggle("is-on", b.dataset.centre === lookPrefs.centre));
    document.querySelectorAll("#m58-look-panels .m58-seg").forEach((b) => b.classList.toggle("is-on", b.dataset.panels === lookPrefs.panels));
    document.querySelectorAll("#m58-look-scan .m58-seg").forEach((b) => b.classList.toggle("is-on", (b.dataset.scan === "1") === lookPrefs.scanlines));
    document.querySelectorAll("#m58-look-motion .m58-seg").forEach((b) => b.classList.toggle("is-on", b.dataset.motion === lookPrefs.motion));
    drawGroundAndConnectors();
  }

  function getLang() {
    if (speechLang === "en-US" || speechLang === "bn-BD") return speechLang;
    return bridge?.getLanguage?.() === "en" ? "en-US" : "bn-BD";
  }

  function tr(key, bnFallback, enFallback) {
    if (bridge?.t) {
      const val = bridge.t(key);
      if (val && val !== key) return val;
    }
    return getLang() === "en-US" ? (enFallback || bnFallback) : bnFallback;
  }

  function getStateDisplayLabel(state) {
    if (muted) return "MUTED";
    const map = {
      idle: "READY",
      standby: "STANDBY",
      listening: "LISTENING",
      thinking: "THINKING",
      speaking: "SPEAKING",
      locked: "LOCKED"
    };
    return map[state] || "READY";
  }

  function setState(nextState) {
    const allowed = new Set(["idle", "standby", "listening", "thinking", "speaking", "locked"]);
    let normalized = allowed.has(nextState) ? nextState : "idle";
    if (normalized === "idle" && alwaysOnEnabled) normalized = "standby";
    hudState = normalized;

    const root = $("mark58-root");
    const chip = $("m58-state-chip");
    const chipText = $("m58-state-text");
    const visualState = muted && normalized === "idle" ? "muted" : normalized;

    if (root) root.dataset.state = visualState;
    if (chip) chip.dataset.state = visualState;
    if (chipText) chipText.textContent = getStateDisplayLabel(normalized);

    if (hudState !== "listening" && hudState !== "speaking") {
      liveAudioLevel = 0;
    }
  }

  // ── Ground & Connector Lines (gui/look.py) ──────────────────────────────────
  function drawGroundAndConnectors() {
    const root = $("mark58-root");
    const canvas = $("m58-ground-canvas");
    const hudCanvas = $("m58-hud-canvas");
    if (!root || !canvas) return;
    const rect = root.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, rect.width, rect.height);

    let cx = rect.width / 2;
    let cy = rect.height * 0.44;
    let coreR = Math.min(rect.width, rect.height) * 0.16;
    if (hudCanvas) {
      const hr = hudCanvas.getBoundingClientRect();
      if (hr.width > 20 && hr.height > 20) {
        cx = hr.left - rect.left + hr.width / 2;
        cy = hr.top - rect.top + hr.height * 0.43;
        coreR = Math.min(hr.width, hr.height) * 0.30;
      }
    }

    // Soft radial ambient glow behind the core
    const bgGlow = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rect.width, rect.height) * 0.58);
    bgGlow.addColorAt?.(0, rgba(palette.pri, 0.11));
    bgGlow.addColorStop(0, rgba(palette.pri, 0.11));
    bgGlow.addColorStop(0.45, rgba(palette.pri, 0.035));
    bgGlow.addColorStop(1, rgba(palette.pri, 0));
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Subtle dot matrix
    ctx.fillStyle = rgba(palette.pri, 0.12);
    const step = 28;
    for (let x = 14; x < rect.width; x += step) {
      for (let y = 14; y < rect.height; y += step) {
        ctx.fillRect(x, y, 1, 1);
      }
    }

    if (lookPrefs.panels !== "hud") return;

    // Guide circles around the center core
    ctx.strokeStyle = rgba(palette.pri, 0.08);
    ctx.lineWidth = 1;
    for (const mul of [1.14, 1.38]) {
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * mul, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Circuit trace connector lines from side panels to the center core
    const R = coreR * 1.14;
    root.querySelectorAll(".m58-panel[data-side]").forEach((panel) => {
      const side = panel.dataset.side;
      const pr = panel.getBoundingClientRect();
      if (pr.width < 20 || pr.height < 40) return;
      const px = side === "left" ? pr.right - rect.left : pr.left - rect.left;
      const py = pr.top - rect.top + 28;
      const dir = side === "left" ? 1 : -1;
      const dy = py - cy;
      if (Math.abs(dy) >= R) return;
      const dxTarget = Math.sqrt(Math.max(0, R * R - dy * dy));
      const tx = cx - dir * dxTarget;
      const elbowX = px + dir * Math.min(28, Math.abs(tx - px) * 0.45);

      const lg = ctx.createLinearGradient(px, py, tx, py);
      lg.addColorStop(0, rgba(palette.pri, 0.45));
      lg.addColorStop(1, rgba(palette.pri, 0.12));
      ctx.strokeStyle = lg;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(elbowX, py);
      ctx.lineTo(tx, py);
      ctx.stroke();

      ctx.fillStyle = palette.pri;
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // ── 27-Segment RingGauge (gui/widgets.py) ───────────────────────────────────
  function drawRingGauge(canvas, pct, label, valText) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const cx = W / 2;
    const cy = H / 2 - 2;
    const r = Math.min(W - 8, H - 8) / 2;
    const v = Math.max(0, Math.min(100, Number(pct) || 0));
    const na = !Number.isFinite(Number(pct));
    const col = na ? rgba(palette.pri, 0.45) : v >= 85 ? palette.amb : palette.pri;

    const n = 27;
    const startDeg = 135; // 225° Qt (lower-left) clockwise to 45° (lower-right)
    const sweepDeg = 270;
    const stepDeg = sweepDeg / n;
    const lit = na ? 0 : Math.round((n * v) / 100);
    const ringR = r * 0.82;
    const segW = Math.max(3.2, r * 0.14);

    for (let i = 0; i < n; i++) {
      const a0 = ((startDeg + i * stepDeg + 1.2) * Math.PI) / 180;
      const a1 = ((startDeg + (i + 1) * stepDeg - 1.2) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, a0, a1);
      ctx.strokeStyle = i < lit ? col : rgba(palette.pri, 0.15);
      ctx.lineWidth = segW;
      ctx.lineCap = "butt";
      ctx.stroke();
    }

    if (lit > 0) {
      const a0 = (startDeg * Math.PI) / 180;
      const a1 = ((startDeg + lit * stepDeg) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, a0, a1);
      ctx.strokeStyle = rgba(col, 0.16);
      ctx.lineWidth = segW * 2.1;
      ctx.stroke();
    }

    // Inner hairline + 4 quarter ticks
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.56, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(palette.pri, 0.30);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = rgba(palette.pri, 0.55);
    for (const deg of [135, 225, 315, 45]) {
      const rad = (deg * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * r * 0.96, cy + Math.sin(rad) * r * 0.96);
      ctx.lineTo(cx + Math.cos(rad) * r * 1.03, cy + Math.sin(rad) * r * 1.03);
      ctx.stroke();
    }

    // Center value & mouth label
    ctx.fillStyle = col;
    ctx.font = `700 ${Math.max(10, Math.round(r * 0.34))}px "JetBrains Mono", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(valText || (na ? "--" : `${Math.round(v)}%`), cx, cy - 1);

    ctx.fillStyle = palette.textDim;
    ctx.font = `700 8px "JetBrains Mono", sans-serif`;
    ctx.fillText(label, cx, cy + r * 0.72);
  }

  function setTelemetryVisibility(visible) {
    const sysPanel = document.querySelector('.m58-panel[data-panel="systems"]');
    const netPanel = document.querySelector('.m58-panel[data-panel="network"]');
    if (sysPanel) sysPanel.hidden = !visible;
    if (netPanel) netPanel.hidden = !visible;
    ["m58-row-uptime", "m58-row-temp", "m58-row-proc", "m58-row-net"].forEach((id) => {
      const row = $(id)?.closest(".m58-data-row");
      if (row) row.hidden = !visible;
    });
  }

  function refreshAllGauges() {
    if (!metricsLoaded) {
      setTelemetryVisibility(false);
      return;
    }
    setTelemetryVisibility(true);
    drawRingGauge($("m58-gauge-cpu"), lastMetrics.cpuPct, "CPU", `${Math.round(lastMetrics.cpuPct)}%`);
    drawRingGauge($("m58-gauge-mem"), lastMetrics.memPct, "MEM", `${Math.round(lastMetrics.memPct)}%`);
    const loadPct = Math.min(100, (lastMetrics.loadAvg / Math.max(1, lastMetrics.cores || 1)) * 100);
    drawRingGauge($("m58-gauge-gpu"), loadPct, "LOAD", `${lastMetrics.loadAvg.toFixed(1)}`);
    drawRingGauge($("m58-gauge-disk"), lastMetrics.diskPct, "DISK", `${Math.round(lastMetrics.diskPct)}%`);
  }

  // ── 60-Sample Sparkline (gui/widgets.py) ────────────────────────────────────
  function drawSparkline() {
    const canvas = $("m58-net-spark");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    ctx.strokeStyle = rgba(palette.pri, 0.10);
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const y = H * frac;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const maxVal = Math.max(20, ...netSamples);
    const n = netSamples.length;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * W;
      const y = H - 4 - (netSamples[i] / maxVal) * (H - 10);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = palette.pri;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, 0, 0, H);
    fill.addColorStop(0, rgba(palette.pri, 0.24));
    fill.addColorStop(1, rgba(palette.pri, 0.02));
    ctx.fillStyle = fill;
    ctx.fill();
  }

  async function pollSystemMetrics() {
    const page = $("page-ai-agent");
    if (!page || !page.classList.contains("active")) return;
    try {
      const headers = typeof bridge?.getAuthHeaders === "function" ? await bridge.getAuthHeaders() : {};
      const res = await fetch("/api/system/metrics", { cache: "no-store", headers });
      if (!res.ok) {
        if (!metricsLoaded) setTelemetryVisibility(false);
        return;
      }
      const m = await res.json();
      if (!m || typeof m !== "object" || typeof m.cpuPct !== "number") {
        if (!metricsLoaded) setTelemetryVisibility(false);
        return;
      }
      metricsLoaded = true;
      lastMetrics = m;
      netSamples.push(Number(m.netKbs) || 0);
      if (netSamples.length > 60) netSamples.shift();

      refreshAllGauges();
      drawSparkline();

      const netLabel = m.netKbs >= 1024 ? `${(m.netKbs / 1024).toFixed(1)} MB/S` : `${Math.round(m.netKbs)} KB/S`;
      if ($("m58-net-code")) $("m58-net-code").textContent = netLabel;
      if ($("m58-row-net")) $("m58-row-net").textContent = netLabel;
      if ($("m58-row-temp")) $("m58-row-temp").textContent = `${m.loadAvg} (${m.cores}C)`;
      if ($("m58-row-proc")) $("m58-row-proc").textContent = m.procCount ? String(m.procCount) : "";
      const procRow = $("m58-row-proc")?.closest(".m58-data-row");
      if (procRow) procRow.hidden = !m.procCount;
      if ($("m58-row-os")) $("m58-row-os").textContent = m.platform || "LINUX";

      const up = Number(m.uptimeSec) || 0;
      const hrs = Math.floor(up / 3600);
      const mins = Math.floor((up % 3600) / 60);
      if ($("m58-row-uptime")) $("m58-row-uptime").textContent = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
    } catch {
      if (!metricsLoaded) setTelemetryVisibility(false);
    }
  }

  // ── 3D Projection Math & Centerpiece Renderers (Reactor3D + HoloAvatar) ─────
  const PITCH = (17 * Math.PI) / 180;
  const CAM_D = 4.2;
  const FLOOR_Y = -1.02;
  const SPHERE_R = 0.46;
  const N_RING = 72;

  const unitRing = Array.from({ length: N_RING }, (_, i) => {
    const t = (i / N_RING) * Math.PI * 2;
    return [Math.cos(t), 0, Math.sin(t)];
  });

  function rotX(pt, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [pt[0], c * pt[1] - s * pt[2], s * pt[1] + c * pt[2]];
  }
  function rotY(pt, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [c * pt[0] + s * pt[2], pt[1], -s * pt[0] + c * pt[2]];
  }
  function rotZ(pt, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [c * pt[0] - s * pt[1], s * pt[0] + c * pt[1], pt[2]];
  }
  function project3D(pt, cx, cy, r) {
    const v = rotX(pt, PITCH);
    const sc = CAM_D / Math.max(0.4, CAM_D - v[2]);
    return [cx + v[0] * sc * r, cy - v[1] * sc * r, v[2], sc];
  }

  function drawReactor3D(ctx, cx, cy, r, amp, nowMs) {
    const motionScale = lookPrefs.motion === "off" ? 0 : lookPrefs.motion === "calm" ? 0.4 : 1;
    const live = hudState === "speaking" || hudState === "listening";
    const main = palette.pri;
    const acc = hudState === "thinking" ? palette.acc2 : palette.acc;
    const white = palette.white;
    const spin = reactorSpin;

    // 1. Platform rings
    ctx.strokeStyle = rgba(main, 0.25);
    ctx.lineWidth = 1.2;
    for (const pr of [1.22, 0.92, 0.56]) {
      ctx.beginPath();
      for (let i = 0; i <= N_RING; i++) {
        const [x, y] = project3D([unitRing[i % N_RING][0] * pr, FLOOR_Y, unitRing[i % N_RING][2] * pr], cx, cy, r);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // 2. 64 Platform Rim Spectrum Ticks
    const nTicks = 64;
    const tickCol = live ? acc : main;
    for (let i = 0; i < nTicks; i++) {
      const ang = (i / nTicks) * Math.PI * 2 + spin * 0.25;
      const wob = 0.5 + 0.5 * Math.sin(ang * 5 + spin * 6) * Math.cos(ang * 3 - spin * 2.3);
      const h = 0.04 + (live ? 0.22 * amp * wob : 0.03 * wob);
      const bPt = project3D([Math.cos(ang) * 1.2, FLOOR_Y, Math.sin(ang) * 1.2], cx, cy, r);
      const tPt = project3D([Math.cos(ang) * 1.2, FLOOR_Y + h, Math.sin(ang) * 1.2], cx, cy, r);
      ctx.strokeStyle = rgba(tickCol, (bPt[2] >= 0 ? 0.65 : 0.22) * (0.55 + amp * 0.5));
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(bPt[0], bPt[1]);
      ctx.lineTo(tPt[0], tPt[1]);
      ctx.stroke();
    }

    // 3. Light beam from platform into core
    const floorCenter = project3D([0, FLOOR_Y, 0], cx, cy, r);
    const bw = r * 0.32;
    const beamGrad = ctx.createLinearGradient(floorCenter[0] - bw, 0, floorCenter[0] + bw, 0);
    beamGrad.addColorStop(0, rgba(main, 0));
    beamGrad.addColorStop(0.5, rgba(main, 0.16 + 0.2 * amp));
    beamGrad.addColorStop(1, rgba(main, 0));
    ctx.fillStyle = beamGrad;
    ctx.fillRect(floorCenter[0] - bw, cy, bw * 2, floorCenter[1] - cy);

    // 4. Gyroscope Rings + Equatorial Orbit
    const rings = [
      { pts: unitRing.map((p) => rotY(rotZ([p[0] * 0.9, p[1] * 0.9, p[2] * 0.9], (64 * Math.PI) / 180), spin * 0.9)), col: acc, alpha: 0.78, w: 1.8 },
      { pts: unitRing.map((p) => rotY(rotX([p[0] * 0.78, p[1] * 0.78, p[2] * 0.78], (58 * Math.PI) / 180), -spin * 1.25)), col: main, alpha: 0.62, w: 1.4 },
      { pts: unitRing.map((p) => [p[0] * 1.08, 0, p[2] * 1.08]), col: main, alpha: 0.45, w: 1.1 }
    ];

    const drawRingHalf = (ring, wantFront) => {
      const proj = ring.pts.map((p) => project3D(p, cx, cy, r));
      ctx.lineWidth = ring.w;
      for (let i = 0; i < N_RING; i++) {
        const a = proj[i], b = proj[(i + 1) % N_RING];
        const isFront = (a[2] + b[2]) * 0.5 >= 0;
        if (isFront !== wantFront) continue;
        ctx.strokeStyle = rgba(ring.col, isFront ? ring.alpha : ring.alpha * 0.42);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      return proj;
    };

    rings.forEach((rg) => drawRingHalf(rg, false));

    // 5. Central Hologram Sphere
    const sr = r * SPHERE_R;
    const sphereGrad = ctx.createRadialGradient(cx - sr * 0.35, cy - sr * 0.4, sr * 0.08, cx, cy, sr);
    sphereGrad.addColorStop(0, rgba(white, 0.55 + 0.3 * amp));
    sphereGrad.addColorStop(0.22, rgba(main, 0.52 + 0.25 * amp));
    sphereGrad.addColorStop(0.72, rgba(main, 0.16));
    sphereGrad.addColorStop(1, rgba(main, 0.05));
    ctx.fillStyle = sphereGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, sr, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = rgba(main, 0.65);
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Inner glowing heart
    const hr = sr * (0.45 + 0.35 * amp);
    const heart = ctx.createRadialGradient(cx, cy, 0, cx, cy, hr);
    heart.addColorStop(0, rgba(white, 0.95));
    heart.addColorStop(0.3, rgba(live ? acc : main, 0.72));
    heart.addColorStop(1, rgba(main, 0));
    ctx.fillStyle = heart;
    ctx.beginPath();
    ctx.arc(cx, cy, hr, 0, Math.PI * 2);
    ctx.fill();

    // Latitude lines on sphere
    ctx.strokeStyle = rgba(main, 0.28);
    ctx.lineWidth = 0.9;
    for (const lat of [-45, 0, 45]) {
      const la = (lat * Math.PI) / 180;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const t = (i / 36) * Math.PI * 2 + spin * 0.4;
        const p = project3D([Math.cos(t) * Math.cos(la) * SPHERE_R, Math.sin(la) * SPHERE_R, Math.sin(t) * Math.cos(la) * SPHERE_R], cx, cy, r);
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }

    const orbitProj = drawRingHalf(rings[2], true);
    drawRingHalf(rings[1], true);
    drawRingHalf(rings[0], true);

    // 6. 3 Tracers on equatorial orbit
    for (let k = 0; k < 3; k++) {
      const idx = Math.floor(((k * N_RING) / 3 + spin * 7) % N_RING);
      const pt = orbitProj[idx];
      if (!pt) continue;
      const rad = (2.4 + 1.4 * Math.max(0, pt[2])) * 2.8;
      const tg = ctx.createRadialGradient(pt[0], pt[1], 0, pt[0], pt[1], rad);
      tg.addColorStop(0, rgba(white, pt[2] >= 0 ? 0.95 : 0.4));
      tg.addColorStop(0.4, rgba(acc, pt[2] >= 0 ? 0.6 : 0.25));
      tg.addColorStop(1, rgba(acc, 0));
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. 22 Drifting Motes
    if (motionScale > 0) {
      for (const m of motes3d) {
        const ang = m.ph + spin * m.sp + nowMs * 0.0001;
        const mp = project3D([Math.cos(ang) * m.r, m.y, Math.sin(ang) * m.r], cx, cy, r);
        ctx.fillStyle = rgba(main, 0.25 + 0.35 * Math.max(0, mp[2]));
        ctx.beginPath();
        ctx.arc(mp[0], mp[1], 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawHoloAvatar3D(ctx, cx, cy, r, amp, nowMs) {
    if (!faceMesh || !faceMesh.v || !faceMesh.e) {
      drawReactor3D(ctx, cx, cy, r, amp, nowMs);
      return;
    }
    const motionScale = lookPrefs.motion === "off" ? 0 : lookPrefs.motion === "calm" ? 0.4 : 1;
    const yaw = Math.sin(hudPhase * 0.55) * 0.24 * motionScale;
    const pitch = Math.sin(hudPhase * 0.38) * 0.09 * motionScale;
    const jawOpen = hudState === "speaking" ? Math.min(0.14, 0.02 + amp * 0.14) : 0;

    if (nowMs > nextBlinkAt) {
      blinkPhase = 0.08;
      nextBlinkAt = nowMs + 2800 + (nowMs % 1800);
    } else {
      blinkPhase = Math.min(1, blinkPhase + 0.12);
    }

    // Outer holographic collar ring
    const halo = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r * 1.15);
    halo.addColorStop(0, rgba(palette.pri, 0.16 + amp * 0.14));
    halo.addColorStop(0.65, rgba(palette.pri, 0.04));
    halo.addColorStop(1, rgba(palette.pri, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Project face vertices (flip Y because OBJ +Y is up)
    const camD = 4.6;
    const scale = r * 1.12;
    const proj = faceMesh.v.map(([vx, vy, vz]) => {
      let y = vy;
      // Gentle lower-jaw articulation while speaking
      if (jawOpen > 0 && y < -0.12 && vz > -0.15) {
        y -= jawOpen * Math.min(1, (-0.12 - y) * 2.2);
      }
      const p1 = rotY([vx, y, vz], yaw);
      const p2 = rotX(p1, pitch);
      const s = camD / Math.max(0.5, camD - p2[2]);
      return [cx + p2[0] * s * scale, cy - p2[1] * s * scale, p2[2]];
    });

    // Draw face wireframe lattice in depth-weighted cyan
    const mainCol = hudState === "speaking" ? palette.pri : hudState === "thinking" ? palette.acc2 : palette.pri;
    ctx.lineWidth = 0.85;
    for (let i = 0; i < faceMesh.e.length; i += 2) {
      const [u, v] = faceMesh.e[i];
      const a = proj[u], b = proj[v];
      if (!a || !b) continue;
      const z = (a[2] + b[2]) * 0.5;
      if (z < -0.55) continue;
      const alpha = Math.max(0.09, Math.min(0.75, 0.28 + z * 0.6));
      ctx.strokeStyle = rgba(mainCol, alpha);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // Illuminated visor/eye highlights (approximate left/right orbital landmarks)
    const eyeIndices = [33, 263];
    for (const idx of eyeIndices) {
      const ep = proj[idx];
      if (!ep) continue;
      const eyR = Math.max(4, r * 0.08 * blinkPhase);
      const eg = ctx.createRadialGradient(ep[0], ep[1], 0, ep[0], ep[1], eyR * 2.2);
      eg.addColorStop(0, rgba(palette.white, 0.95 * blinkPhase));
      eg.addColorStop(0.4, rgba(palette.pri, 0.55 * blinkPhase));
      eg.addColorStop(1, rgba(palette.pri, 0));
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ep[0], ep[1], eyR * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Equator ring frame around head
    ctx.strokeStyle = rgba(palette.pri, 0.25);
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawClassicCore(ctx, cx, cy, r, amp) {
    const col = hudState === "listening" ? palette.green : hudState === "speaking" ? palette.acc : hudState === "thinking" ? palette.acc2 : palette.pri;
    const rings = [
      { rad: r * 1.08, dash: [14, 10], speed: 0.4, alpha: 0.35, w: 1.2 },
      { rad: r * 0.86, dash: [28, 12], speed: -0.7, alpha: 0.65, w: 2 },
      { rad: r * 0.64, dash: [], speed: 1.0, alpha: 0.85, w: 1.6 }
    ];
    rings.forEach((rg) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(reactorSpin * rg.speed);
      ctx.strokeStyle = rgba(col, rg.alpha);
      ctx.lineWidth = rg.w;
      ctx.setLineDash(rg.dash);
      ctx.beginPath();
      ctx.arc(0, 0, rg.rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * (0.48 + amp * 0.16));
    core.addColorStop(0, rgba(palette.white, 0.95));
    core.addColorStop(0.35, rgba(col, 0.72));
    core.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.48 + amp * 0.16), 0, Math.PI * 2);
    ctx.fill();
  }

  function renderHudFrame(nowMs) {
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameTs) / 1000));
    lastFrameTs = nowMs;

    const motionRate = lookPrefs.motion === "off" ? 0 : lookPrefs.motion === "calm" ? 0.4 : 1;
    const rate = muted ? 0.12 : 0.38 + (hudState === "thinking" ? 1.5 : 0) + (hudState === "speaking" ? 0.85 : 0) + (hudState === "listening" ? 0.55 : 0);
    reactorSpin += dt * rate * motionRate;
    hudPhase += dt * (0.9 + (hudState === "speaking" ? 1.1 : 0)) * motionRate;
    smoothedAmp += (liveAudioLevel - smoothedAmp) * 0.24;

    const canvas = $("m58-hud-canvas");
    const page = $("page-ai-agent");
    if (canvas && page && page.classList.contains("active")) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 30 && rect.height > 30) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const tw = Math.round(rect.width * dpr);
        const th = Math.round(rect.height * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
          drawGroundAndConnectors();
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const W = rect.width, H = rect.height;
          ctx.clearRect(0, 0, W, H);

          const cx = W / 2;
          const cy = H * 0.41;
          const coreR = Math.min(W * 0.28, H * 0.28, 128);

          if (lookPrefs.centre === "reactor") {
            drawReactor3D(ctx, cx, cy, coreR, smoothedAmp, nowMs);
          } else if (lookPrefs.centre === "classic") {
            drawClassicCore(ctx, cx, cy, coreR, smoothedAmp);
          } else {
            drawHoloAvatar3D(ctx, cx, cy, coreR, smoothedAmp, nowMs);
          }

          // State label + flanking fading rules + 48-bar audio waveform (gui/hud.py)
          const sy = Math.min(H - 68, cy + coreR * 1.48);
          const stateTxt = getStateDisplayLabel(hudState);
          const stateCol = muted ? palette.mutedC : hudState === "listening" ? palette.green : hudState === "speaking" ? palette.acc : hudState === "thinking" ? palette.acc2 : palette.pri;

          ctx.font = `700 12px "JetBrains Mono", monospace`;
          ctx.fillStyle = stateCol;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(stateTxt, cx, sy);

          const twText = ctx.measureText(stateTxt).width;
          const ruleLen = Math.min(110, W * 0.16);
          for (const sgn of [-1, 1]) {
            const x0 = cx + sgn * (twText / 2 + 14);
            const g = ctx.createLinearGradient(x0, sy, x0 + sgn * ruleLen, sy);
            g.addColorStop(0, rgba(stateCol, 0.8));
            g.addColorStop(1, rgba(stateCol, 0));
            ctx.strokeStyle = g;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0, sy);
            ctx.lineTo(x0 + sgn * ruleLen, sy);
            ctx.stroke();
          }

          const wy = sy + 30;
          const N = 48;
          const span = Math.min(W * 0.64, 400);
          const bw = span / N;
          const mid = (N - 1) / 2;
          const wx0 = cx - span / 2;
          for (let i = 0; i < N; i++) {
            const env = Math.pow(1 - Math.abs(i - mid) / mid, 0.7);
            const shimmer = 0.55 + 0.45 * Math.sin(nowMs * 0.008 + i * 0.7);
            const idleH = 2 + 1.6 * Math.sin(nowMs * 0.004 + i * 0.6);
            const hgt = muted ? 1.5 : Math.max(1.5, Math.min(22, idleH + smoothedAmp * 20 * env * shimmer));
            const barCol = muted ? palette.mutedC : smoothedAmp > 0.04 ? stateCol : rgba(palette.pri, 0.35 + 0.25 * env);
            const x = wx0 + i * bw;
            const w = Math.max(1.5, bw - 2);
            ctx.fillStyle = barCol;
            ctx.fillRect(x, wy - hgt, w, hgt);
            ctx.fillStyle = rgba(muted ? palette.mutedC : stateCol, 0.26);
            ctx.fillRect(x, wy + 1.5, w, hgt * 0.42);
          }
        }
      }
    }
    window.requestAnimationFrame(renderHudFrame);
  }

  // ── Clock & Status Strip ────────────────────────────────────────────────────
  function tickClock() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    if ($("m58-clock")) $("m58-clock").textContent = `${hh}:${mm}:${ss}`;
    if ($("m58-date")) $("m58-date").textContent = d.toDateString().toUpperCase();
  }

  function syncStatusStripAndIdentity() {
    const brainSel = $("jarvis-brain-select");
    const engineMap = {
      auto: "GEMINI + OPENROUTER",
      gemini: "GEMINI LIVE",
      openrouter: "OPENROUTER AI"
    };
    const eng = engineMap[brainSel?.value || "auto"] || "GEMINI + OPENROUTER";
    if ($("m58-row-engine")) $("m58-row-engine").textContent = eng;
    if ($("m58-strip-engine")) $("m58-strip-engine").textContent = `ENGINE · ${eng}`;

    const voiceLabel = String(ttsVoice || "PRADEEP").split("-").pop().replace("Neural", "").toUpperCase();
    if ($("m58-row-voice")) $("m58-row-voice").textContent = voiceLabel;

    const isListening = Boolean(!muted && (recognition || wakeRecognition));
    const stripMic = $("m58-strip-mic");
    const muteBtn = $("m58-mute-btn");
    const muteLbl = $("m58-mute-label");
    if (stripMic) {
      stripMic.textContent = isListening ? "MIC · LIVE" : (muted ? "MIC · OFF" : "MIC · READY");
      stripMic.className = isListening ? "is-green" : "is-red";
    }
    if (muteBtn) {
      muteBtn.classList.toggle("is-live", isListening);
      muteBtn.classList.toggle("is-muted", !isListening);
      muteBtn.setAttribute("aria-pressed", isListening ? "true" : "false");
    }
    if (muteLbl) muteLbl.textContent = isListening ? "MIC LIVE" : (muted ? "MIC OFF" : "MIC READY");
  }

  // ── Audio Chime, TTS & Microphone Reactive Loop ─────────────────────────────
  function playReminderChime() {
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.52);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.55);
      osc.onended = () => ctx.close().catch(() => {});
    } catch {}
  }

  function primeSpeech() {
    try {
      if (window.speechSynthesis && window.speechSynthesis.paused) window.speechSynthesis.resume();
    } catch {}
  }

  function startSpeakingPulse() {
    stopSpeakingPulse();
    let phase = 0;
    speakingPulseTimer = window.setInterval(() => {
      if (!isSpeakingNow) return;
      phase += 0.42;
      liveAudioLevel = 0.28 + Math.abs(Math.sin(phase) * 0.42) + Math.abs(Math.cos(phase * 1.7) * 0.24);
    }, 65);
  }

  function stopSpeakingPulse() {
    if (speakingPulseTimer) {
      clearInterval(speakingPulseTimer);
      speakingPulseTimer = null;
    }
    if (hudState !== "listening") liveAudioLevel = 0;
  }

  async function startAudioReactiveMic() {
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return;
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      audioCtx = new AudioContextCtor();
      const source = audioCtx.createMediaStreamSource(micStream);
      analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 128;
      source.connect(analyserNode);
      audioDataArray = new Uint8Array(analyserNode.frequencyBinCount);

      const sampleFrame = () => {
        if (!analyserNode || hudState !== "listening") return;
        analyserNode.getByteFrequencyData(audioDataArray);
        let sum = 0;
        for (let i = 0; i < audioDataArray.length; i++) sum += audioDataArray[i];
        const avg = audioDataArray.length ? sum / audioDataArray.length : 0;
        liveAudioLevel = Math.min(1, Math.max(0.08, avg / 85));
        audioRafId = window.requestAnimationFrame(sampleFrame);
      };
      audioRafId = window.requestAnimationFrame(sampleFrame);
    } catch {}
  }

  function stopAudioReactiveMic() {
    if (audioRafId) { window.cancelAnimationFrame(audioRafId); audioRafId = null; }
    if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
    if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
    analyserNode = null;
    audioDataArray = null;
    if (hudState !== "speaking") liveAudioLevel = 0;
  }

  function cleanSpeechText(raw, maxLen = 1600) {
    const cleaned = String(raw || "")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/ℹ️\s*(?:নোট|Note)\s*:[\s\S]*/gi, "")
      .replace(/[·|;—–]/g, ", ")
      .replace(/[*_`#>~•]/g, " ")
      .replace(/\p{Extended_Pictographic}/gu, " ")
      .replace(/৳\s*([0-9০-৯.]+)/g, "$1 টাকা")
      .replace(/\s*,\s*(?:,\s*)+/g, ", ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length <= maxLen) return cleaned;
    const sliced = cleaned.slice(0, maxLen);
    const lastStop = Math.max(
      sliced.lastIndexOf("।"),
      sliced.lastIndexOf("."),
      sliced.lastIndexOf("!"),
      sliced.lastIndexOf("?")
    );
    return (lastStop >= Math.floor(maxLen * 0.45) ? sliced.slice(0, lastStop + 1) : sliced).trim();
  }

  function finishSpeakingState() {
    isSpeakingNow = false;
    stopSpeakingPulse();
    setState(alwaysOnEnabled ? "standby" : "idle");
    if (alwaysOnEnabled) window.setTimeout(() => ensureWakeListener(), 220);
  }

  function stopSpeaking(opts = {}) {
    speechSeqId++;
    isSpeakingNow = false;
    stopSpeakingPulse();
    if (speechAbortController) { try { speechAbortController.abort(); } catch {} speechAbortController = null; }
    if (currentAudio) {
      try { currentAudio.pause(); currentAudio.src = ""; } catch {}
      currentAudio = null;
    }
    if (currentAudioUrl) { try { URL.revokeObjectURL(currentAudioUrl); } catch {} currentAudioUrl = null; }
    try { window.speechSynthesis?.cancel(); } catch {}
    if (!opts.keepState) setState(alwaysOnEnabled ? "standby" : "idle");
  }

  function decodeBase64ToBlob(b64, mimeType) {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || "audio/mpeg" });
  }

  function playAudioBlob(blob, seqId) {
    return new Promise((resolve, reject) => {
      if (seqId !== speechSeqId) return resolve();
      const url = URL.createObjectURL(blob);
      currentAudioUrl = url;
      const audio = new Audio(url);
      audio.playbackRate = 1.05;
      currentAudio = audio;
      audio.onended = () => {
        if (currentAudioUrl === url) { URL.revokeObjectURL(url); currentAudioUrl = null; }
        if (currentAudio === audio) currentAudio = null;
        resolve();
      };
      audio.onerror = () => {
        if (currentAudioUrl === url) { URL.revokeObjectURL(url); currentAudioUrl = null; }
        if (currentAudio === audio) currentAudio = null;
        reject(new Error("audio_play_failed"));
      };
      audio.play().catch(reject);
    });
  }

  function pickSmoothBrowserVoice(targetLang) {
    try {
      const voices = window.speechSynthesis?.getVoices?.() || [];
      if (!voices.length) return null;
      const isBn = String(targetLang || "").startsWith("bn");
      const langMatched = voices.filter((v) =>
        isBn ? /^bn[-_]/i.test(v.lang || "") : /^en[-_]/i.test(v.lang || "")
      );
      const pool = langMatched.length ? langMatched : voices;
      return (
        pool.find((v) => /natural|neural|online|tanishaa|nabanita|bashkar|aria|google/i.test(v.name || "")) ||
        pool[0]
      );
    } catch {
      return null;
    }
  }

  function speakBrowserFallback(text, targetLang, seqId) {
    if (!window.speechSynthesis || seqId !== speechSeqId) {
      finishSpeakingState();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = targetLang;
      const bestVoice = pickSmoothBrowserVoice(targetLang);
      if (bestVoice) utt.voice = bestVoice;
      utt.rate = 0.96;
      utt.pitch = 1.02;
      utt.onend = () => { if (seqId === speechSeqId) finishSpeakingState(); };
      utt.onerror = () => { if (seqId === speechSeqId) finishSpeakingState(); };
      window.speechSynthesis.speak(utt);
    } catch {
      finishSpeakingState();
    }
  }

  async function speak(text, opts = {}) {
    if (!opts.force && bridge?.isVoiceEnabled && !bridge.isVoiceEnabled()) return;
    if (muted && !opts.force) return;
    const clean = cleanSpeechText(text, opts.force ? 1600 : 480);
    if (!clean) {
      setState(alwaysOnEnabled ? "standby" : "idle");
      return;
    }
    stopSpeaking({ keepState: true });
    const seqId = speechSeqId;
    const hasBengali = /[\u0980-\u09FF]/.test(clean);
    const targetLang = hasBengali ? "bn-BD" : getLang();
    isSpeakingNow = true;
    pauseWakeListener();
    setState("speaking");
    startSpeakingPulse();

    if (opts.fastLocal || !ttsAvailable) {
      speakBrowserFallback(clean, targetLang, seqId);
      return;
    }

    const chosenVoice = hasBengali
      ? (ttsVoice.startsWith("bn-") ? ttsVoice : "bn-IN-TanishaaNeural")
      : (ttsVoice.startsWith("en-") ? ttsVoice : "en-US-AriaNeural");
    const cacheKey = `${chosenVoice}:${clean}`;
    const cachedBlob = ttsBlobCache.get(cacheKey);
    if (cachedBlob) {
      try {
        await playAudioBlob(cachedBlob, seqId);
        if (seqId === speechSeqId) finishSpeakingState();
        return;
      } catch {}
    }

    const controller = new AbortController();
    speechAbortController = controller;
    try {
      const baseHeaders = { "content-type": "application/json", accept: "application/json" };
      const headers = bridge?.getAuthHeaders ? await bridge.getAuthHeaders(baseHeaders) : baseHeaders;
      const res = await fetch("/api/ai-agent/tts", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ text: clean, language: hasBengali ? "bn" : "en", voiceName: chosenVoice }),
        signal: controller.signal
      });
      if (seqId !== speechSeqId) return;
      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok || ctype.includes("text/html")) {
        if (res.status === 404 || res.status === 405 || ctype.includes("text/html")) ttsAvailable = false;
        throw new Error("tts_unavailable");
      }
      const data = await res.json();
      if (data?.fallback === "browser" || !data?.audioBase64) throw new Error("tts_fallback");
      const blob = decodeBase64ToBlob(data.audioBase64, data.mimeType || "audio/mpeg");
      if (ttsBlobCache.size >= 50) {
        const oldest = ttsBlobCache.keys().next().value;
        if (oldest) ttsBlobCache.delete(oldest);
      }
      ttsBlobCache.set(cacheKey, blob);
      await playAudioBlob(blob, seqId);
      if (seqId === speechSeqId) finishSpeakingState();
    } catch (err) {
      if (seqId !== speechSeqId || err?.name === "AbortError") return;
      speakBrowserFallback(clean, targetLang, seqId);
    }
  }

  // ── Voice Capture (STT) & Barge-In ──────────────────────────────────────────
  function toggleVoiceCapture(opts = {}) {
    const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      window.showAppToast?.(tr("jarvisVoiceUnsupported", "এই ব্রাউজারে ভয়েস ইনপুট সমর্থিত নয়।", "Voice input unavailable in this browser."), "error", 3500);
      return;
    }
    if (recognition) {
      try { recognition.stop(); } catch {}
      return;
    }
    if (isSpeakingNow && !bargeInEnabled) {
      stopSpeaking();
      return;
    }

    muted = false;
    syncStatusStripAndIdentity();
    activeVoiceTargetInput = opts.targetInput || $("jarvis-input");
    activeVoiceButton = opts.button || $("jarvis-mic-btn");

    stopSpeaking({ keepState: true });
    pauseWakeListener();

    const rec = new SpeechRecognitionCtor();
    rec.lang = getLang();
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    recognition = rec;

    let finalTranscript = "";
    setState("listening");
    $("jarvis-mic-btn")?.classList.add("is-recording");
    activeVoiceButton?.classList.add("is-recording");
    startAudioReactiveMic();

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = String(event.results[i]?.[0]?.transcript || "");
        if (event.results[i].isFinal) finalTranscript += chunk + " ";
        else interim += chunk;
      }
      const display = (finalTranscript + interim).trim();
      if (display && activeVoiceTargetInput) activeVoiceTargetInput.value = display;
    };

    rec.onend = () => {
      recognition = null;
      $("jarvis-mic-btn")?.classList.remove("is-recording");
      activeVoiceButton?.classList.remove("is-recording");
      stopAudioReactiveMic();
      muted = true;
      syncStatusStripAndIdentity();
      const spoken = finalTranscript.trim();
      if (spoken) {
        if (activeVoiceTargetInput) activeVoiceTargetInput.value = "";
        bridge?.sendMessage?.(spoken, { forceVoice: true });
      } else {
        setState(alwaysOnEnabled && !muted ? "standby" : "idle");
      }
    };

    rec.onerror = () => {
      recognition = null;
      $("jarvis-mic-btn")?.classList.remove("is-recording");
      activeVoiceButton?.classList.remove("is-recording");
      stopAudioReactiveMic();
      muted = true;
      syncStatusStripAndIdentity();
      setState("idle");
    };

    try { rec.start(); syncStatusStripAndIdentity(); } catch { recognition = null; muted = true; syncStatusStripAndIdentity(); }
  }

  // ── Wake Word / Always-On Standby ───────────────────────────────────────────
  function pauseWakeListener() {
    if (wakeRecognition) { try { wakeRecognition.stop(); } catch {} wakeRecognition = null; }
  }

  function ensureWakeListener() {
    if (!alwaysOnEnabled || recognition || isSpeakingNow || screenLocked || muted) return;
    const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor || wakeRecognition) return;
    const rec = new SpeechRecognitionCtor();
    rec.lang = getLang();
    rec.continuous = true;
    rec.interimResults = false;
    wakeRecognition = rec;
    rec.onresult = (e) => {
      const txt = String(e.results[e.results.length - 1]?.[0]?.transcript || "").trim();
      if (!txt) return;
      if (/jarvis|জার্ভিস|hey jarvis/i.test(txt)) {
        const stripped = txt.replace(/^.*?\b(jarvis|জার্ভিস)\b[,:\s]*/i, "").trim();
        if (stripped) bridge?.sendMessage?.(stripped, { forceVoice: true });
        else { playReminderChime(); toggleVoiceCapture(); }
      }
    };
    rec.onend = () => {
      wakeRecognition = null;
      if (alwaysOnEnabled && !recognition && !isSpeakingNow && !muted) {
        window.setTimeout(() => ensureWakeListener(), 800);
      }
    };
    try { rec.start(); } catch { wakeRecognition = null; }
  }

  async function enableAlwaysOnMode() {
    alwaysOnEnabled = true;
    try { localStorage.setItem("sera-jarvis-always-on", "1"); } catch {}
    if (navigator.wakeLock?.request) {
      try { wakeLockSentinel = await navigator.wakeLock.request("screen"); } catch {}
    }
    syncAlwaysOnUi();
    setState("standby");
    ensureWakeListener();
    return "Always-On Standby active.";
  }

  function disableAlwaysOnMode() {
    alwaysOnEnabled = false;
    try { localStorage.setItem("sera-jarvis-always-on", "0"); } catch {}
    pauseWakeListener();
    if (wakeLockSentinel) { try { wakeLockSentinel.release(); } catch {} wakeLockSentinel = null; }
    syncAlwaysOnUi();
    if (!isSpeakingNow && !recognition) setState("idle");
    return "Always-On Standby stopped.";
  }

  function toggleAlwaysOnMode() {
    return alwaysOnEnabled ? disableAlwaysOnMode() : enableAlwaysOnMode();
  }

  function syncAlwaysOnUi() {
    const btn = $("jarvis-always-on-btn");
    if (btn) {
      btn.classList.toggle("is-on", alwaysOnEnabled);
      btn.setAttribute("aria-pressed", alwaysOnEnabled ? "true" : "false");
      const sp = btn.querySelector("span");
      if (sp) sp.textContent = alwaysOnEnabled ? "WAKE WORD STANDBY: ON" : "WAKE WORD STANDBY";
    }
  }

  // ── Camera & Screen Vision ──────────────────────────────────────────────────
  async function startCamera(facing) {
    stopVision(true);
    cameraFacingMode = facing || cameraFacingMode || "environment";
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: cameraFacingMode }, audio: false });
    visionStream = stream;
    visionMode = "camera";
    const dock = $("jarvis-page-vision-dock");
    const vid = $("jarvis-page-vision-video");
    const flip = $("jarvis-page-cam-flip-btn");
    if (vid) { vid.srcObject = stream; await vid.play().catch(() => {}); }
    if (dock) dock.hidden = false;
    if (flip) flip.hidden = false;
    if ($("jarvis-page-vision-label")) $("jarvis-page-vision-label").textContent = "◈ CAMERA FEED";
    logAction({ ok: true, name: "camera", text: "Camera feed connected" });
    return "Camera feed opened.";
  }

  function flipCamera() {
    return startCamera(cameraFacingMode === "environment" ? "user" : "environment");
  }

  async function startScreenShare() {
    stopVision(true);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Screen sharing unavailable in this browser.");
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    visionStream = stream;
    visionMode = "screen";
    const dock = $("jarvis-page-vision-dock");
    const vid = $("jarvis-page-vision-video");
    const flip = $("jarvis-page-cam-flip-btn");
    if (vid) { vid.srcObject = stream; await vid.play().catch(() => {}); }
    if (dock) dock.hidden = false;
    if (flip) flip.hidden = true;
    if ($("jarvis-page-vision-label")) $("jarvis-page-vision-label").textContent = "◈ SCREEN CAPTURE";
    stream.getVideoTracks()[0]?.addEventListener("ended", () => stopVision(false));
    return "Screen share active.";
  }

  function stopVision(silent) {
    if (visionStream) {
      visionStream.getTracks().forEach((t) => t.stop());
      visionStream = null;
    }
    visionMode = null;
    const dock = $("jarvis-page-vision-dock");
    const vid = $("jarvis-page-vision-video");
    if (vid) vid.srcObject = null;
    if (dock) dock.hidden = true;
    if (!silent) logAction({ ok: true, name: "vision", text: "Vision feed stopped" });
  }

  function captureActiveFrame() {
    const vid = $("jarvis-page-vision-video");
    if (!vid || !visionStream || vid.readyState < 2) return null;
    const c = document.createElement("canvas");
    c.width = Math.min(1280, vid.videoWidth || 640);
    c.height = Math.round((vid.videoHeight || 480) * (c.width / (vid.videoWidth || 640)));
    c.getContext("2d").drawImage(vid, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL("image/jpeg", 0.84);
    return {
      name: `${visionMode || "vision"}-${Date.now()}.jpg`,
      mimeType: "image/jpeg",
      dataBase64: dataUrl.split(",")[1] || "",
      previewUrl: dataUrl
    };
  }

  async function captureAppScreenSnapshot() {
    if (typeof window.html2canvas === "function") {
      const c = await window.html2canvas(document.body, { scale: 0.7, useCORS: true });
      const dataUrl = c.toDataURL("image/jpeg", 0.78);
      return {
        name: `app-screen-${Date.now()}.jpg`,
        mimeType: "image/jpeg",
        dataBase64: dataUrl.split(",")[1] || "",
        previewUrl: dataUrl
      };
    }
    return captureActiveFrame();
  }

  async function captureAndAnalyze(promptText) {
    let att = captureActiveFrame();
    if (!att) att = await captureAppScreenSnapshot();
    if (!att) throw new Error("No video or screen frame available.");
    bridge?.setAttachment?.(att);
    await bridge?.sendMessage?.(promptText || "Analyze what is shown in this frame and report key details.", { attachment: att });
    return "Frame analyzed.";
  }

  // ── Floating Document PiP & Security Lock / Timers ──────────────────────────
  async function openFloatingWindow() {
    if (!window.documentPictureInPicture?.requestWindow) {
      window.showAppToast?.("Floating PiP requires desktop Chromium.", "info", 3200);
      return "PiP unavailable in this browser.";
    }
    const win = await window.documentPictureInPicture.requestWindow({ width: 320, height: 180 });
    pipWindow = win;
    const doc = win.document;
    const box = doc.createElement("div");
    box.style.cssText = "font-family:monospace;background:#00060a;color:#00d4ff;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;border:1px solid #0d3347";
    const titleEl = doc.createElement("strong");
    titleEl.style.letterSpacing = "3px";
    titleEl.textContent = "J.A.R.V.I.S · MARK LVIII";
    const statusEl = doc.createElement("span");
    statusEl.id = "jarvis-pip-status";
    statusEl.textContent = getStateDisplayLabel(hudState);
    const micBtn = doc.createElement("button");
    micBtn.id = "pip-mic";
    micBtn.style.cssText = "padding:8px 18px;background:#011520;color:#00d4ff;border:1px solid #00d4ff;cursor:pointer";
    micBtn.textContent = "SPEAK / INTERRUPT";
    micBtn.addEventListener("click", () => toggleVoiceCapture());
    box.append(titleEl, statusEl, micBtn);
    doc.body.replaceChildren(box);
    return "Floating PiP window opened.";
  }

  function closeFloatingWindow() {
    if (pipWindow && !pipWindow.closed) pipWindow.close();
    pipWindow = null;
    return "Floating window closed.";
  }

  function lockScreenNow() {
    screenLocked = true;
    setState("locked");
    const ov = $("jarvis-lock-overlay");
    if (ov) ov.hidden = false;
    if (lockClockTimer) clearInterval(lockClockTimer);
    const tick = () => {
      if ($("jarvis-lock-clock")) $("jarvis-lock-clock").textContent = new Date().toTimeString().slice(0, 8);
    };
    tick();
    lockClockTimer = setInterval(tick, 1000);
  }

  function unlockScreen() {
    screenLocked = false;
    if (lockClockTimer) { clearInterval(lockClockTimer); lockClockTimer = null; }
    const ov = $("jarvis-lock-overlay");
    if (ov) ov.hidden = true;
    setState(alwaysOnEnabled ? "standby" : "idle");
  }

  function cancelSecurityTimer() {
    if (securityTimerId) { clearTimeout(securityTimerId); securityTimerId = null; }
    if (securityTickId) { clearInterval(securityTickId); securityTickId = null; }
    securityEndAt = 0;
    const b = $("jarvis-timer-banner");
    if (b) b.hidden = true;
    return "Security timer cancelled.";
  }

  function handleSecurityCommand(args = {}) {
    const action = String(args.action || "lock_now").toLowerCase();
    if (action === "cancel") return cancelSecurityTimer();
    if (action === "lock_now" || action === "lock") {
      lockScreenNow();
      return "Workspace locked.";
    }
    if (action === "logout_now") {
      bridge?.triggerLogout?.();
      return "Signing out...";
    }
    const secs = Math.max(5, Math.min(7200, Math.round(Number(args.delaySeconds) || 60)));
    cancelSecurityTimer();
    securityMode = action.includes("lock") ? "lock" : "logout";
    securityEndAt = Date.now() + secs * 1000;
    const banner = $("jarvis-timer-banner");
    const txtEl = $("jarvis-timer-text");
    if (banner) banner.hidden = false;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((securityEndAt - Date.now()) / 1000));
      if (txtEl) txtEl.textContent = `MARK LVIII ${securityMode.toUpperCase()} IN ${rem}S`;
    };
    tick();
    securityTickId = setInterval(tick, 1000);
    securityTimerId = setTimeout(() => {
      cancelSecurityTimer();
      if (securityMode === "lock") lockScreenNow();
      else bridge?.triggerLogout?.();
    }, secs * 1000);
    return `Scheduled ${securityMode} in ${secs}s.`;
  }

  function scheduleReminder(text, delaySeconds = 60) {
    const ms = Math.max(5, Number(delaySeconds) || 60) * 1000;
    const id = setTimeout(() => {
      playReminderChime();
      logAction({ ok: true, name: "reminder", text });
      notifyIfBackground("JARVIS · REMINDER", text);
      speak(text, { force: true });
    }, ms);
    activeReminders.push(id);
    return `Reminder set for ${Math.round(ms / 1000)}s.`;
  }

  function cancelReminders() {
    while (activeReminders.length) clearTimeout(activeReminders.pop());
    return "All active reminders cleared.";
  }

  function notifyIfBackground(title, body) {
    if (document.visibilityState === "visible") return;
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification(title, { body: String(body || "").slice(0, 140) }); } catch {}
    }
  }

  function logAction(entry) {
    if (!entry || !entry.text) return;
    if (bridge?.addSystemLog) return; // Communications panel reflects history directly
  }

  // ── Real-Time WebSocket Remote Control Hub (Windows 11 PC & Android) ──────
  function setRemoteWsStatus(live, label) {
    const badge = $("m58-remote-ws-badge");
    if (badge) {
      badge.textContent = label || (live ? "WS LIVE" : "OFFLINE");
      badge.classList.toggle("is-live", Boolean(live));
    }
  }

  function renderRemoteDevices(state) {
    const devices = Array.isArray(state?.devices) ? state.devices : [];
    lastRemoteDevices = devices;
    const countEl = $("m58-remote-dev-count");
    const stripEl = $("m58-strip-remote");
    const listEl = $("m58-remote-devices");
    if (countEl) countEl.textContent = `${devices.length} ONLINE`;
    if (stripEl) {
      stripEl.textContent = `LINK · ${devices.length} ${devices.length === 1 ? "DEVICE" : "DEVICES"}`;
      stripEl.className = devices.length > 0 ? "is-green" : "is-pri";
    }
    if (!listEl) return;
    listEl.replaceChildren();
    if (!devices.length) {
      const empty = document.createElement("div");
      empty.className = "m58-task-row";
      const sp = document.createElement("span");
      sp.textContent = getLang() === "en-US"
        ? "No remote device connected yet. Scan QR or run WIN11 .PS1."
        : "কোনো রিমোট ডিভাইস এখনো সংযুক্ত নয়। QR স্ক্যান বা WIN11 .PS1 চালান।";
      empty.appendChild(sp);
      listEl.appendChild(empty);
      return;
    }
    devices.forEach((d) => {
      const row = document.createElement("div");
      row.className = "m58-task-row";
      const nameEl = document.createElement("strong");
      nameEl.textContent = String(d.deviceName || d.deviceType || "Device");
      const typeEl = document.createElement("span");
      typeEl.textContent = String(d.deviceType || "browser").toUpperCase();
      row.append(nameEl, typeEl);
      listEl.appendChild(row);
    });
  }

  function applyRemotePairingData(data) {
    if (!data || !data.roomCode) return;
    remotePairing = {
      roomCode: data.roomCode,
      token: data.token || "",
      companionUrl: data.companionUrl || "",
      pcAgentUrl: data.pcAgentUrl || "",
      qrDataUrl: data.qrDataUrl || ""
    };
    if ($("m58-remote-room")) $("m58-remote-room").textContent = remotePairing.roomCode;
    const qrImg = $("m58-remote-qr");
    if (qrImg) {
      if (remotePairing.qrDataUrl) {
        qrImg.src = remotePairing.qrDataUrl;
        qrImg.hidden = false;
      } else {
        qrImg.hidden = true;
      }
    }
    const openLink = $("m58-remote-open-link");
    if (openLink) {
      if (remotePairing.companionUrl) {
        openLink.href = remotePairing.companionUrl;
        openLink.hidden = false;
      } else {
        openLink.hidden = true;
      }
    }
    const winLink = $("m58-remote-win-link");
    if (winLink) {
      if (remotePairing.pcAgentUrl) {
        winLink.href = remotePairing.pcAgentUrl;
        winLink.hidden = false;
      } else {
        winLink.hidden = true;
      }
    }
    const hintEl = $("m58-remote-hint");
    if (hintEl) {
      hintEl.textContent = getLang() === "en-US"
        ? "Scan QR on Android or run WIN11 .PS1 on Windows 11 for real-time control."
        : "Android ফোনে QR স্ক্যান করুন অথবা Windows 11 PC এজেন্ট চালিয়ে রিয়েল-টাইম কানেক্ট করুন।";
    }
    if (data.state) renderRemoteDevices(data.state);
  }

  function handleIncomingRemoteCommand(cmd) {
    if (!cmd || cmd.senderName === "JARVIS-HUD") return;
    if (cmd.targetDevice && !["all", "hud"].includes(cmd.targetDevice)) return;
    if (cmd.type === "jarvis_prompt" && cmd.text) {
      bridge?.sendMessage?.(cmd.text, { forceVoice: true });
    } else if (cmd.type === "tts_speak" && cmd.text) {
      speak(cmd.text, { force: true });
    } else if (cmd.type === "clipboard_push" && cmd.text) {
      navigator.clipboard?.writeText(cmd.text).catch(() => {});
      window.showAppToast?.(`Remote Clipboard: ${String(cmd.text).slice(0, 60)}`, "info", 3200);
    } else if (cmd.type === "open_url" && /^https?:\/\//i.test(String(cmd.url || ""))) {
      bridge?.showStage?.({
        title: cmd.text || "Remote Link",
        content: `রিমোট ডিভাইস থেকে পাঠানো লিংক:\n${cmd.url}`,
        kind: "remote",
        url: cmd.url
      });
      window.showAppToast?.(`Remote URL ready: ${cmd.url}`, "info", 3500);
    } else if (cmd.type === "lock_workspace") {
      lockScreenNow();
    }
  }

  function connectRemoteWs() {
    if (!remotePairing?.roomCode || !remotePairing?.token) return;
    if (remoteWsReconnectTimer) {
      clearTimeout(remoteWsReconnectTimer);
      remoteWsReconnectTimer = null;
    }
    if (remoteWs) {
      try {
        remoteWs.onclose = null;
        remoteWs.close();
      } catch {}
      remoteWs = null;
    }
    if (remoteWsPingTimer) {
      clearInterval(remoteWsPingTimer);
      remoteWsPingTimer = null;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/ws/jarvis?room=${encodeURIComponent(remotePairing.roomCode)}&token=${encodeURIComponent(remotePairing.token)}&type=hud&name=${encodeURIComponent("JARVIS-HUD")}`;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      setRemoteWsStatus(false, "OFFLINE");
      return;
    }
    remoteWs = ws;
    ws.onopen = () => {
      if (remoteWs !== ws) return;
      setRemoteWsStatus(true, "WS LIVE");
      remoteWsPingTimer = window.setInterval(() => {
        if (remoteWs === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 25000);
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data || "{}"));
        if (msg.event === "connected" || msg.event === "room_state") {
          renderRemoteDevices(msg.state);
        } else if (msg.event === "command") {
          handleIncomingRemoteCommand(msg.command);
        }
      } catch {}
    };
    ws.onclose = (evt) => {
      if (remoteWs !== ws) return;
      remoteWs = null;
      if (remoteWsPingTimer) {
        clearInterval(remoteWsPingTimer);
        remoteWsPingTimer = null;
      }
      setRemoteWsStatus(false, "OFFLINE");
      if (evt?.code !== 4001 && evt?.code !== 4003 && remotePairing?.token) {
        remoteWsReconnectTimer = window.setTimeout(() => connectRemoteWs(), 4500);
      }
    };
    ws.onerror = () => {
      if (remoteWs === ws) setRemoteWsStatus(false, "ERROR");
    };
  }

  async function loadRemotePairing(regenerate = false) {
    if (!regenerate && remotePairingPromise) return remotePairingPromise;
    const task = (async () => {
      const baseHeaders = { "content-type": "application/json", accept: "application/json" };
      const headers = bridge?.getAuthHeaders ? await bridge.getAuthHeaders(baseHeaders) : baseHeaders;
      const res = await fetch("/api/jarvis/remote/pair", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ regenerate: Boolean(regenerate) })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const hintEl = $("m58-remote-hint");
        if (hintEl && res.status === 401) {
          hintEl.textContent = getLang() === "en-US"
            ? "Sign in first to generate QR pairing & connect PC/Android devices."
            : "QR পেয়ারিং এবং PC/Android কানেক্ট করতে আগে লগইন করুন।";
        }
        throw new Error(data?.error || "Remote pairing unavailable");
      }
      applyRemotePairingData(data);
      connectRemoteWs();
      return remotePairing;
    })();
    if (!regenerate) remotePairingPromise = task.finally(() => { remotePairingPromise = null; });
    return task;
  }

  async function dispatchRemoteCommand(opts = {}) {
    if (!remotePairing?.roomCode || !remotePairing?.token) {
      await loadRemotePairing(false);
    }
    if (!remotePairing?.roomCode || !remotePairing?.token) {
      throw new Error("Remote pairing unavailable");
    }
    const payload = {
      type: String(opts.type || "jarvis_prompt"),
      text: String(opts.text || ""),
      url: String(opts.url || ""),
      targetDevice: String(opts.targetDevice || "all"),
      senderName: "JARVIS-HUD"
    };
    if (remoteWs && remoteWs.readyState === WebSocket.OPEN) {
      remoteWs.send(JSON.stringify({ type: "command", command: payload }));
      return { ok: true, via: "ws", roomCode: remotePairing.roomCode, devices: lastRemoteDevices };
    }
    const baseHeaders = { "content-type": "application/json", accept: "application/json", "x-jarvis-remote-token": remotePairing.token };
    const headers = bridge?.getAuthHeaders ? await bridge.getAuthHeaders(baseHeaders) : baseHeaders;
    const res = await fetch("/api/jarvis/remote/command", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({ ...payload, roomCode: remotePairing.roomCode, token: remotePairing.token })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out?.error || "Remote dispatch failed");
    if (out.state) renderRemoteDevices(out.state);
    return { ok: true, via: "http", delivered: out.delivered || 0, roomCode: remotePairing.roomCode, devices: out.state?.devices || lastRemoteDevices };
  }

  async function openRemoteHub(opts = {}) {
    openHud();
    const drawer = $("m58-drawer-remote");
    if (drawer && drawer.hidden) {
      closeAllDrawers();
      drawer.hidden = false;
      document.querySelector('.m58-dock-btn[data-drawer="remote"]')?.classList.add("is-on");
    }
    return loadRemotePairing(Boolean(opts.regenerate));
  }

  // ── Drawers, Fullscreen, Sync Bridges & Event Binding ───────────────────────
  function closeAllDrawers() {
    document.querySelectorAll(".m58-drawer").forEach((d) => { d.hidden = true; });
    document.querySelectorAll(".m58-dock-btn[data-drawer]").forEach((b) => b.classList.remove("is-on"));
  }

  function toggleDrawer(name) {
    const target = $(`m58-drawer-${name}`);
    if (!target) return;
    const wasHidden = target.hidden;
    closeAllDrawers();
    if (wasHidden) {
      target.hidden = false;
      document.querySelector(`.m58-dock-btn[data-drawer="${name}"]`)?.classList.add("is-on");
      if (name === "routines") window.dispatchEvent(new CustomEvent("m58-open-routines"));
      if (name === "remote") loadRemotePairing(false).catch(() => {});
    }
  }

  function toggleFullscreenMode() {
    const root = $("mark58-root");
    if (!root) return;
    const on = !root.classList.contains("is-fullscreen");
    root.classList.toggle("is-fullscreen", on);
    $("m58-screen-fs-btn")?.classList.toggle("is-on", on);
    window.setTimeout(drawGroundAndConnectors, 40);
  }

  function openHud() {
    if (window.location.hash !== "#ai-agent") {
      window.location.hash = "#ai-agent";
    }
    window.setTimeout(drawGroundAndConnectors, 80);
  }

  function closeHud() {
    const root = $("mark58-root");
    if (root?.classList.contains("is-fullscreen")) {
      root.classList.remove("is-fullscreen");
      $("m58-screen-fs-btn")?.classList.remove("is-on");
    }
  }

  function toggleHud() {
    if (window.location.hash !== "#ai-agent") {
      openHud();
    } else {
      toggleFullscreenMode();
    }
  }

  function syncVoiceToggle(on) {
    const btn = $("jarvis-tts-toggle");
    if (btn) {
      btn.classList.toggle("is-on", Boolean(on));
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const sp = btn.querySelector("span");
      if (sp) sp.textContent = on ? "VOICE: ON" : "VOICE: OFF";
    }
  }

  function syncBargeInUi() {
    const btn = $("jarvis-bargein-toggle");
    if (btn) {
      btn.classList.toggle("is-on", bargeInEnabled);
      btn.setAttribute("aria-pressed", bargeInEnabled ? "true" : "false");
      const sp = btn.querySelector("span");
      if (sp) sp.textContent = bargeInEnabled ? "BARGE-IN INTERRUPT: ON" : "BARGE-IN INTERRUPT: OFF";
    }
  }

  function bindMark58Events() {
    // Dock drawer buttons
    document.querySelectorAll(".m58-dock-btn[data-drawer]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleDrawer(btn.dataset.drawer);
      });
    });
    document.querySelectorAll(".m58-drawer-close").forEach((btn) => {
      btn.addEventListener("click", closeAllDrawers);
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".m58-drawer") && !e.target.closest(".m58-dock-plate")) closeAllDrawers();
    });

    // Core canvas tap: start/stop voice capture or barge-in
    $("m58-hud-canvas")?.addEventListener("click", () => {
      primeSpeech();
      toggleVoiceCapture();
    });

    // Right Command Panel: FileDropZone, Mute [F4], Interrupt [ESC]
    const dz = $("m58-drop-zone");
    if (dz) {
      dz.addEventListener("click", () => bridge?.triggerAttach?.());
      dz.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bridge?.triggerAttach?.(); }
      });
      dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("is-drag"); });
      dz.addEventListener("dragleave", () => dz.classList.remove("is-drag"));
      dz.addEventListener("drop", (e) => {
        e.preventDefault();
        dz.classList.remove("is-drag");
        const f = e.dataTransfer?.files?.[0];
        if (f && $("jarvis-file-input")) {
          try {
            const dt = new DataTransfer();
            dt.items.add(f);
            $("jarvis-file-input").files = dt.files;
            $("jarvis-file-input").dispatchEvent(new Event("change"));
          } catch {}
        }
      });
    }

    $("m58-mute-btn")?.addEventListener("click", () => {
      muted = !muted;
      if (muted) {
        if (recognition) { try { recognition.stop(); } catch {} }
        pauseWakeListener();
      } else {
        toggleVoiceCapture();
      }
      syncStatusStripAndIdentity();
      setState(alwaysOnEnabled && !muted ? "standby" : "idle");
    });

    $("m58-interrupt-btn")?.addEventListener("click", () => {
      stopSpeaking();
      if (recognition) { try { recognition.stop(); } catch {} }
    });

    $("m58-screen-fs-btn")?.addEventListener("click", toggleFullscreenMode);
    $("m58-lock-now-btn")?.addEventListener("click", () => { closeAllDrawers(); lockScreenNow(); });

    // Setup / Controls bindings
    const langSel = $("m58-lang-select");
    if (langSel) {
      langSel.value = getLang();
      langSel.addEventListener("change", (e) => {
        speechLang = e.target.value === "en-US" ? "en-US" : "bn-BD";
        try { localStorage.setItem("sera-jarvis-speech-lang", speechLang); } catch {}
      });
    }
    const voiceSel = $("jarvis-tts-voice-select");
    if (voiceSel) {
      voiceSel.value = ttsVoice;
      voiceSel.addEventListener("change", (e) => {
        ttsVoice = e.target.value || "bn-IN-TanishaaNeural";
        try {
          localStorage.setItem("sera-jarvis-voice-v2", "1");
          localStorage.setItem("sera-jarvis-tts-voice", ttsVoice);
        } catch {}
        syncStatusStripAndIdentity();
        primeSpeech();
      });
    }
    $("jarvis-brain-select")?.addEventListener("change", () => syncStatusStripAndIdentity());

    $("jarvis-bargein-toggle")?.addEventListener("click", () => {
      bargeInEnabled = !bargeInEnabled;
      try { localStorage.setItem("sera-jarvis-bargein", bargeInEnabled ? "1" : "0"); } catch {}
      syncBargeInUi();
    });
    $("jarvis-always-on-btn")?.addEventListener("click", () => toggleAlwaysOnMode());
    $("jarvis-pip-btn")?.addEventListener("click", () => Promise.resolve(openFloatingWindow()).catch(() => {}));
    $("jarvis-camera-btn")?.addEventListener("click", () => {
      if (visionMode === "camera" && visionStream) stopVision(false);
      else startCamera().catch(() => {});
      closeAllDrawers();
    });
    $("jarvis-screen-btn")?.addEventListener("click", () => {
      if (visionMode === "screen" && visionStream) stopVision(false);
      else startScreenShare().catch(() => {});
      closeAllDrawers();
    });
    $("jarvis-page-cam-flip-btn")?.addEventListener("click", () => flipCamera().catch(() => {}));
    $("jarvis-page-vision-snap-btn")?.addEventListener("click", () => captureAndAnalyze().catch(() => {}));
    $("jarvis-page-vision-stop-btn")?.addEventListener("click", () => stopVision(false));

    // Appearance (LOOK) drawer
    document.querySelectorAll("#m58-look-centre .m58-seg").forEach((b) => {
      b.addEventListener("click", () => {
        lookPrefs.centre = b.dataset.centre;
        saveLookPrefs();
        applyLookPrefsToDom();
      });
    });
    document.querySelectorAll("#m58-look-panels .m58-seg").forEach((b) => {
      b.addEventListener("click", () => {
        lookPrefs.panels = b.dataset.panels;
        saveLookPrefs();
        applyLookPrefsToDom();
      });
    });
    document.querySelectorAll("#m58-look-scan .m58-seg").forEach((b) => {
      b.addEventListener("click", () => {
        lookPrefs.scanlines = b.dataset.scan === "1";
        saveLookPrefs();
        applyLookPrefsToDom();
      });
    });
    document.querySelectorAll("#m58-look-motion .m58-seg").forEach((b) => {
      b.addEventListener("click", () => {
        lookPrefs.motion = b.dataset.motion;
        saveLookPrefs();
        applyLookPrefsToDom();
      });
    });
    document.querySelectorAll(".m58-swatch").forEach((sw) => {
      sw.addEventListener("click", () => applyUiAccent(sw.dataset.accent));
    });
    $("m58-hue-slider")?.addEventListener("input", (e) => {
      const hue = (Number(e.target.value) || 190) / 360;
      applyUiAccent(hsvToHex(hue, 1, 1));
    });

    $("jarvis-timer-cancel-btn")?.addEventListener("click", cancelSecurityTimer);
    $("jarvis-unlock-btn")?.addEventListener("click", unlockScreen);
    $("jarvis-lock-logout-btn")?.addEventListener("click", () => { unlockScreen(); bridge?.triggerLogout?.(); });

    // Remote Hub Drawer Controls
    $("m58-remote-refresh-btn")?.addEventListener("click", () => {
      loadRemotePairing(true).then(() => {
        window.showAppToast?.(getLang() === "en-US" ? "Generated new QR & pairing room." : "নতুন QR কোড ও পেয়ারিং রুম তৈরি হয়েছে।", "success", 2800);
      }).catch((err) => {
        window.showAppToast?.(err?.message || "Pairing failed", "error", 3200);
      });
    });
    $("m58-remote-copy-btn")?.addEventListener("click", async () => {
      if (!remotePairing?.companionUrl) {
        try { await loadRemotePairing(false); } catch {}
      }
      if (!remotePairing?.companionUrl) {
        window.showAppToast?.(getLang() === "en-US" ? "Sign in first to copy pairing link." : "পেয়ারিং লিংক কপি করতে আগে লগইন করুন।", "error", 3000);
        return;
      }
      try {
        await navigator.clipboard.writeText(remotePairing.companionUrl);
        window.showAppToast?.(getLang() === "en-US" ? "Remote pairing link copied!" : "রিমোট পেয়ারিং লিংক কপি হয়েছে!", "success", 2600);
      } catch {}
    });
    $("m58-remote-send-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = $("m58-remote-send-input");
      const typeSel = $("m58-remote-send-type");
      const raw = String(input?.value || "").trim();
      const cmdType = String(typeSel?.value || "tts_speak");
      if (!raw) return;
      try {
        await dispatchRemoteCommand({
          type: cmdType,
          text: cmdType === "open_url" ? "" : raw,
          url: cmdType === "open_url" ? raw : "",
          targetDevice: "all"
        });
        if (input) input.value = "";
        window.showAppToast?.(getLang() === "en-US" ? "Command dispatched to paired devices." : "রিমোট ডিভাইসে নির্দেশ পাঠানো হয়েছে।", "success", 2600);
      } catch (err) {
        window.showAppToast?.(err?.message || "Dispatch failed", "error", 3200);
      }
    });

    window.addEventListener("resize", drawGroundAndConnectors);
    window.addEventListener("hashchange", () => {
      if (window.location.hash === "#ai-agent") {
        window.setTimeout(() => { drawGroundAndConnectors(); pollSystemMetrics(); }, 60);
      }
    });

    // Global Mark-LVIII Keyboard Shortcuts: Ctrl+J, F4 (Mute/Mic), F11 (Fullscreen), ESC (Interrupt/Close), Space (Barge-In)
    document.addEventListener("keydown", (e) => {
      const pageActive = $("page-ai-agent")?.classList.contains("active");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleHud();
      } else if (e.key === "F4" && pageActive) {
        e.preventDefault();
        $("m58-mute-btn")?.click();
      } else if (e.key === "F11" && pageActive) {
        e.preventDefault();
        toggleFullscreenMode();
      } else if (e.code === "Space" && isSpeakingNow && pageActive) {
        const tag = String(document.activeElement?.tagName || "").toUpperCase();
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
          e.preventDefault();
          if (bargeInEnabled) toggleVoiceCapture();
          else stopSpeaking();
        }
      } else if (e.key === "Escape") {
        if (isSpeakingNow) { stopSpeaking(); return; }
        closeAllDrawers();
        if ($("mark58-root")?.classList.contains("is-fullscreen")) closeHud();
      }
    });
  }

  async function loadFaceMesh() {
    try {
      const res = await fetch("./mark58-face.json");
      if (res.ok) faceMesh = await res.json();
    } catch {}
  }

  function init(workspaceBridge) {
    bridge = workspaceBridge || bridge || window.SeraJarvisBridge || null;
    applyLookPrefsToDom();
    applyUiAccent(lookPrefs.accent);
    bindMark58Events();
    syncBargeInUi();
    syncAlwaysOnUi();
    syncVoiceToggle(Boolean(bridge?.isVoiceEnabled?.()));
    syncStatusStripAndIdentity();
    tickClock();
    window.setInterval(tickClock, 1000);
    loadFaceMesh();
    refreshAllGauges();
    drawSparkline();
    window.setTimeout(() => { drawGroundAndConnectors(); pollSystemMetrics(); }, 120);
    if (!metricsTimer) metricsTimer = window.setInterval(pollSystemMetrics, 3500);
    window.requestAnimationFrame(renderHudFrame);

    setState("idle");
    syncStatusStripAndIdentity();

    if (bridge?.getUser?.()) {
      window.setTimeout(() => { loadRemotePairing(false).catch(() => {}); }, 1200);
    }
  }

  window.SeraJarvisHud = {
    init,
    openHud,
    closeHud,
    toggleHud,
    setState,
    speak,
    stopSpeaking,
    primeSpeech,
    playReminderChime,
    scheduleReminder,
    cancelReminders,
    toggleVoiceCapture,
    logAction,
    syncMessages: () => {},
    syncLiveMetrics: () => {},
    syncLanguage: () => { syncStatusStripAndIdentity(); },
    syncVoiceToggle,
    syncAttachment: () => {},
    startCamera,
    flipCamera,
    startScreenShare,
    captureAppScreenSnapshot,
    captureActiveFrame,
    captureAndAnalyze,
    stopVision,
    hasActiveVision: () => Boolean(visionStream && visionMode),
    getVisionMode: () => visionMode,
    enableAlwaysOnMode,
    disableAlwaysOnMode,
    toggleAlwaysOnMode,
    isAlwaysOnEnabled: () => alwaysOnEnabled,
    openFloatingWindow,
    closeFloatingWindow,
    toggleFloatingWindow: () => (pipWindow && !pipWindow.closed ? closeFloatingWindow() : openFloatingWindow()),
    notifyIfBackground,
    broadcastSync: () => jarvisChannel?.postMessage({ type: "SYNC_MESSAGES" }),
    handleSecurityCommand,
    cancelSecurityTimer,
    openRemoteHub,
    loadRemotePairing,
    dispatchRemoteCommand,
    getRemoteState: () => (remotePairing ? { ...remotePairing, devices: lastRemoteDevices, wsLive: Boolean(remoteWs && remoteWs.readyState === WebSocket.OPEN) } : null)
  };

  if (window.SeraJarvisBridge) init(window.SeraJarvisBridge);
  else window.addEventListener("sera-jarvis-bridge-ready", (e) => init(e.detail), { once: true });
})();
