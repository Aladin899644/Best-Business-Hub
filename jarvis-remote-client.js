(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const roomCode = String(params.get("room") || "").trim().toUpperCase();
  const token = String(params.get("token") || "").trim();

  const ua = navigator.userAgent || "";
  const deviceType = /Android/i.test(ua) ? "android" : /Windows/i.test(ua) ? "windows" : "browser";
  const deviceName = deviceType === "android"
    ? "Android-Remote"
    : deviceType === "windows"
      ? "Windows-11-Browser"
      : "Companion-Browser";

  if ($("remote-room-label")) $("remote-room-label").textContent = roomCode || "MISSING";
  if ($("remote-device-label")) $("remote-device-label").textContent = deviceName;

  let ws = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let recognition = null;

  function appendLog(title, detail) {
    const list = $("remote-log-list");
    if (!list) return;
    const item = document.createElement("div");
    item.className = "log-item";
    const strong = document.createElement("strong");
    strong.textContent = `[${new Date().toTimeString().slice(0, 8)}] ${title}: `;
    const span = document.createElement("span");
    span.textContent = detail;
    item.append(strong, span);
    list.prepend(item);
    while (list.children.length > 30) list.removeChild(list.lastChild);
  }

  function renderDevices(state) {
    const list = $("remote-devices-list");
    const countEl = $("remote-dev-count");
    const devices = Array.isArray(state?.devices) ? state.devices : [];
    if (countEl) countEl.textContent = `${devices.length} ONLINE`;
    if (!list) return;
    list.replaceChildren();
    if (!devices.length) {
      const empty = document.createElement("div");
      empty.className = "dim";
      empty.textContent = "কোনো ডিভাইস এখনো সংযুক্ত নয়।";
      list.appendChild(empty);
      return;
    }
    devices.forEach((d) => {
      const row = document.createElement("div");
      row.className = "dev-item";
      const left = document.createElement("strong");
      left.textContent = d.deviceName || d.deviceType || "Device";
      const right = document.createElement("span");
      right.className = "dim";
      right.textContent = String(d.deviceType || "browser").toUpperCase();
      row.append(left, right);
      list.appendChild(row);
    });
  }

  function setConnBadge(live, label) {
    const badge = $("remote-conn-badge");
    if (!badge) return;
    badge.textContent = label;
    badge.className = live ? "badge is-live" : "badge is-off";
  }

  async function sendRemoteCommand(cmd) {
    if (!roomCode || !token) {
      appendLog("ERROR", "পেয়ারিং রুম বা টোকেন পাওয়া যায়নি। নতুন QR স্ক্যান করুন।");
      return;
    }
    const targetDevice = $("remote-target-select")?.value || "all";
    const payload = {
      type: cmd.type || "jarvis_prompt",
      text: String(cmd.text || ""),
      url: String(cmd.url || ""),
      targetDevice: cmd.targetDevice || targetDevice,
      senderName: deviceName
    };
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "command", command: payload }));
      appendLog("SENT", `${payload.type} → ${payload.targetDevice}: ${payload.text || payload.url}`);
      return;
    }
    try {
      const res = await fetch("/api/jarvis/remote/command", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-jarvis-remote-token": token
        },
        body: JSON.stringify({ ...payload, roomCode, token })
      });
      if (!res.ok) throw new Error("Command failed");
      appendLog("SENT (HTTP)", `${payload.type}: ${payload.text || payload.url}`);
    } catch (err) {
      appendLog("ERROR", err?.message || "Could not send command");
    }
  }

  function handleIncomingCommand(cmd) {
    if (!cmd) return;
    if (cmd.targetDevice && cmd.targetDevice !== "all" && cmd.targetDevice !== deviceType) return;
    appendLog(`FROM ${cmd.senderName || "HUD"}`, `${cmd.type}: ${cmd.text || cmd.url || ""}`);
    if (cmd.type === "tts_speak" && cmd.text && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(cmd.text);
        u.lang = /[\u0980-\u09FF]/.test(cmd.text) ? "bn-BD" : "en-US";
        window.speechSynthesis.speak(u);
      } catch {}
    } else if (cmd.type === "clipboard_push" && cmd.text) {
      navigator.clipboard?.writeText(cmd.text).catch(() => {});
    }
  }

  function connectWs() {
    if (!roomCode || !token) {
      setConnBadge(false, "NO TOKEN");
      appendLog("INFO", "সঠিক QR কোড বা পেয়ারিং লিংক দিয়ে খুলুন।");
      return;
    }
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${wsProto}//${window.location.host}/ws/jarvis?room=${encodeURIComponent(roomCode)}&token=${encodeURIComponent(token)}&type=${encodeURIComponent(deviceType)}&name=${encodeURIComponent(deviceName)}`;
    try {
      ws = new WebSocket(url);
    } catch {
      setConnBadge(false, "OFFLINE");
      return;
    }
    ws.onopen = () => {
      setConnBadge(true, "LIVE LINK");
      appendLog("SYSTEM", "WebSocket সংযোগ স্থাপিত হয়েছে।");
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
      }, 25000);
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data || "{}"));
        if (msg.event === "connected" || msg.event === "room_state") {
          renderDevices(msg.state);
        } else if (msg.event === "command") {
          handleIncomingCommand(msg.command);
        }
      } catch {}
    };
    ws.onclose = () => {
      setConnBadge(false, "RECONNECTING");
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connectWs, 3500);
    };
    ws.onerror = () => {
      setConnBadge(false, "ERROR");
    };
  }

  $("remote-cmd-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("remote-cmd-input");
    const txt = String(input?.value || "").trim();
    if (!txt) return;
    input.value = "";
    sendRemoteCommand({ type: "jarvis_prompt", text: txt });
  });

  document.querySelectorAll("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.quick;
      const typed = String($("remote-cmd-input")?.value || "").trim();
      if (kind === "summary") {
        await sendRemoteCommand({ type: "jarvis_prompt", text: "আজকের ব্যবসার বিক্রি, লাভ, বাকি ও বিকাশ-নগদ হিসাব বলো", targetDevice: "hud" });
      } else if (kind === "speak") {
        const msg = typed || "আপনার রিমোট ডিভাইস থেকে জার্ভিস সংযুক্ত রয়েছে।";
        await sendRemoteCommand({ type: "tts_speak", text: msg });
      } else if (kind === "clipboard") {
        let clipText = typed;
        if (!clipText && navigator.clipboard?.readText) {
          try { clipText = await navigator.clipboard.readText(); } catch {}
        }
        await sendRemoteCommand({ type: "clipboard_push", text: clipText || "JARVIS Clipboard Sync Ready" });
      } else if (kind === "youtube") {
        await sendRemoteCommand({ type: "open_url", url: "https://www.youtube.com/", text: "YouTube" });
      } else if (kind === "camera") {
        await sendRemoteCommand({ type: "jarvis_prompt", text: "ক্যামেরা চালু করো", targetDevice: "hud" });
      } else if (kind === "lock") {
        await sendRemoteCommand({ type: "lock_workspace" });
      }
    });
  });

  $("remote-mic-btn")?.addEventListener("click", () => {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      appendLog("VOICE", "এই ব্রাউজারে ভয়েস ইনপুট সাপোর্ট করে না।");
      return;
    }
    if (recognition) {
      try { recognition.stop(); } catch {}
      return;
    }
    const rec = new Ctor();
    rec.lang = $("remote-lang-select")?.value || "bn-BD";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognition = rec;
    $("remote-mic-btn")?.classList.add("is-rec");
    rec.onresult = (evt) => {
      const spoken = String(evt.results?.[0]?.[0]?.transcript || "").trim();
      if (spoken) {
        if ($("remote-cmd-input")) $("remote-cmd-input").value = spoken;
        sendRemoteCommand({ type: "jarvis_prompt", text: spoken });
      }
    };
    rec.onend = () => {
      recognition = null;
      $("remote-mic-btn")?.classList.remove("is-rec");
    };
    rec.onerror = () => {
      recognition = null;
      $("remote-mic-btn")?.classList.remove("is-rec");
    };
    try { rec.start(); } catch { recognition = null; }
  });

  connectWs();
})();
