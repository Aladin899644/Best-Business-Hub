const TTS_MODEL_ID = "gemini-3.8-flash-lite-tts";
const GEMINI_TTS_URL = `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL_ID}:generateContent`;

const EDGE_TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const EDGE_WSS_ORIGIN = "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
const EDGE_GEC_VERSION = "2-143.0.3650.96";
const EDGE_WIN_EPOCH = 11644473600;
const EDGE_S_TO_NS = 1e9;
const EDGE_COPYRIGHT = "Copyright (C) Microsoft Corporation. All rights reserved.";
const SWAP_FIRST_WORD = { swappedWord: 0xEF0569FB, swappedSum: 0x76F50F34, swappedProduct: 0xC3EFEA97 };
const SWAP_SECOND_WORD = { swappedWord: 0xC31713DB, swappedSum: 0x1881CE3C, swappedProduct: 0x35BD1EC9 };
const MIX_FIRST_WORD = [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83];
const MIX_SECOND_WORD = [0xA27416F5, 0xD38396FF, 0x7C932B89, 0xBFA49F69];

const ALLOWED_EDGE_VOICES = new Set([
  "bn-BD-PradeepNeural",
  "bn-BD-NabanitaNeural",
  "bn-IN-BashkarNeural",
  "bn-IN-TanishaaNeural",
  "en-US-GuyNeural",
  "en-US-AriaNeural"
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function escapeSsmlText(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function prepareEdgeTtsText(raw, lang = "bn") {
  const isEn = lang === "en";
  const txt = String(raw || "")
    .replace(/```[\s\S]*?```/g, isEn ? " code snippet " : " কোড অংশ ")
    .replace(/https?:\/\/\S+/g, isEn ? " link " : " লিংক ")
    .replace(/[*_`#>~|•—–]/g, " ")
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202F\uFEFF\u00AD]/g, " ")
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/([0-9০-৯]),(?=[0-9০-৯]{2,3}\b)/g, "$1")
    .replace(/৳\s*([0-9০-৯.]+)/g, isEn ? "$1 taka" : "$1 টাকা")
    .replace(/৳/g, isEn ? " taka " : " টাকা ")
    .replace(/&/g, isEn ? " and " : " এবং ")
    .replace(/%/g, isEn ? " percent " : " শতাংশ ")
    .replace(/(?:^|\s)-(?=\s)/g, ", ")
    .replace(/([0-9০-৯])([\u0980-\u09FFa-zA-Z])/g, "$1 $2")
    .replace(/([\u0980-\u09FFa-zA-Z])([0-9০-৯])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2200);
  return /[\p{L}\p{N}]/u.test(txt) ? txt : "";
}

function swapHalves(v) {
  return ((v << 16) | (v >>> 16)) >>> 0;
}

function swapTerm(word, key, m) {
  const sum = Math.imul(word, key) + Math.imul(swapHalves(word), m.swappedWord);
  const product = Math.imul(swapHalves(sum), m.swappedSum) >>> 0;
  return (Math.imul(swapHalves(product), m.swappedProduct) + product) >>> 0;
}

function swapAndMultiply(v, list) {
  for (const m of list) v = Math.imul(swapHalves(v), m) >>> 0;
  return v;
}

function cs64(message, digest) {
  const dv = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const k1 = (dv.getUint32(0, true) | 1) >>> 0;
  const k2 = (dv.getUint32(4, true) | 1) >>> 0;
  const padded = new Uint8Array(Math.ceil(message.length / 8) * 8);
  padded.set(message);
  const words = new DataView(padded.buffer);
  let swapSum = 0;
  let lastSwap = 0;
  let mix = 0;
  let mixSum = 0;
  for (let offset = 0; offset < padded.length; offset += 8) {
    const w1 = words.getUint32(offset, true);
    const w2 = words.getUint32(offset + 4, true);
    const s1 = swapTerm(w1, k1, SWAP_FIRST_WORD);
    lastSwap = swapTerm(w2, k2, SWAP_SECOND_WORD);
    swapSum = (swapSum + s1 + lastSwap) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + w1, k1), MIX_FIRST_WORD);
    mixSum = (mixSum + mix) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + w2, k2), MIX_SECOND_WORD);
    mixSum = (mixSum + mix) >>> 0;
  }
  const out = new Uint8Array(8);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, lastSwap ^ mix, true);
  outView.setUint32(4, swapSum ^ mixSum, true);
  return out;
}

function toUpperHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function generateEdgeSecMsGec() {
  let ticks = Math.floor(Date.now() / 1000) + EDGE_WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= EDGE_S_TO_NS / 100;
  const strToHash = `${Math.floor(ticks)}${EDGE_TRUSTED_CLIENT_TOKEN}`;
  const msg = new TextEncoder().encode(EDGE_COPYRIGHT + strToHash);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", msg));
  return `${toUpperHex(cs64(msg, digest))}-${toUpperHex(digest)}`;
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function findSequence(haystack, needle) {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function synthesizeEdgeTtsWorkers(text, voiceName) {
  const secMsGec = await generateEdgeSecMsGec();
  const connId = crypto.randomUUID().replace(/-/g, "");
  const reqId = crypto.randomUUID().replace(/-/g, "");
  const url = `${EDGE_WSS_ORIGIN}?TrustedClientToken=${EDGE_TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}&ConnectionId=${connId}`;

  const upgradeRes = await fetch(url, {
    headers: {
      Upgrade: "websocket",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
      Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold"
    }
  });

  const ws = upgradeRes.webSocket;
  if (!ws) {
    throw new Error(`Edge WebSocket upgrade failed (HTTP ${upgradeRes.status})`);
  }
  ws.accept();

  const voiceLocale = voiceName.slice(0, 5);
  const timestamp = new Date().toISOString();
  const configMsg =
    `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" },
            outputFormat: "audio-24khz-48kbitrate-mono-mp3"
          }
        }
      }
    });

  const ssmlBody =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${voiceLocale}">` +
    `<voice name="${voiceName}"><prosody pitch="+0Hz" rate="+0%" volume="+0%">${escapeSsmlText(text)}</prosody></voice>` +
    `</speak>`;
  const ssmlMsg = `X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}\r\nPath:ssml\r\n\r\n${ssmlBody}`;

  const audioDelim = new TextEncoder().encode("Path:audio\r\n");

  const mp3Bytes = await new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(data);
    };
    const timer = setTimeout(() => finish(new Error("Edge-TTS timeout")), 14000);

    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        if (event.data.includes("Path:turn.end")) {
          const totalLen = chunks.reduce((s, a) => s + a.length, 0);
          const merged = new Uint8Array(totalLen);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.length;
          }
          finish(null, merged);
        }
      } else if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data);
        const idx = findSequence(bytes, audioDelim);
        if (idx >= 0) {
          chunks.push(bytes.subarray(idx + audioDelim.length));
        }
      }
    });
    ws.addEventListener("error", () => finish(new Error("Edge WebSocket error")));
    ws.addEventListener("close", () => {
      if (!settled) {
        const totalLen = chunks.reduce((s, a) => s + a.length, 0);
        if (totalLen > 0) {
          const merged = new Uint8Array(totalLen);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.length;
          }
          finish(null, merged);
        } else {
          finish(new Error("Edge WebSocket closed without audio"));
        }
      }
    });

    ws.send(configMsg);
    ws.send(ssmlMsg);
  });

  if (!mp3Bytes || !mp3Bytes.length) {
    throw new Error("Edge-TTS returned empty audio");
  }
  return {
    audioBase64: bytesToBase64(mp3Bytes),
    mimeType: "audio/mpeg",
    voice: voiceName,
    provider: "edge-tts",
    model: voiceName
  };
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON request body." }, 400);
  }

  const lang = body?.language === "en" ? "en" : "bn";
  const rawText = typeof body?.text === "string" ? body.text.trim().slice(0, 2400) : "";
  if (!rawText) {
    return json({ error: "Text is required." }, 400);
  }
  const text = prepareEdgeTtsText(rawText, lang);
  if (!text) {
    return json({ audioBase64: "", fallback: "browser", reason: "no_speakable_text" });
  }

  const hasBengali = /[\u0980-\u09FF]/.test(text);
  const requestedVoice = typeof body?.voiceName === "string" ? body.voiceName : "";
  const primaryVoice = ALLOWED_EDGE_VOICES.has(requestedVoice)
    ? requestedVoice
    : hasBengali || lang !== "en"
      ? "bn-BD-PradeepNeural"
      : "en-US-GuyNeural";
  const voiceChain = [primaryVoice];
  if (primaryVoice.startsWith("en-") && !hasBengali) {
    for (const v of ["en-US-AriaNeural", "en-US-GuyNeural"]) {
      if (!voiceChain.includes(v)) voiceChain.push(v);
    }
  } else {
    for (const v of ["bn-BD-NabanitaNeural", "bn-BD-PradeepNeural", "bn-IN-BashkarNeural", "bn-IN-TanishaaNeural"]) {
      if (!voiceChain.includes(v)) voiceChain.push(v);
    }
  }

  // 1. Primary: Free Microsoft Edge-TTS with multi-voice retry fallback
  for (const edgeVoice of voiceChain) {
    try {
      const edgeOut = await synthesizeEdgeTtsWorkers(text, edgeVoice);
      if (edgeOut?.audioBase64) return json(edgeOut);
    } catch {}
  }

  // 2. Fallback: Gemini TTS (if GEMINI_API_KEY is configured on Cloudflare)
  const apiKey = String(env?.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return json({ audioBase64: "", fallback: "browser", reason: "tts_unavailable" });
  }

  const allowedGeminiVoices = new Set(["Puck", "Charon", "Kore", "Fenrir", "Zephyr"]);
  const voiceName = allowedGeminiVoices.has(body?.voiceName) ? body.voiceName : "Kore";
  const style =
    hasBengali || lang !== "en"
      ? "Natural, warm, fluent Bangladeshi Bengali (bn-BD) assistant voice reading the exact written text verbatim without adding or skipping words."
      : "Clear, natural, warm personal assistant voice reading the exact written text verbatim.";

  try {
    const res = await fetch(`${GEMINI_TTS_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "aistudio-build"
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text, speechMetadata: { style } }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
        }
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return json({ audioBase64: "", fallback: "browser", reason: "gemini_tts_http_error" });
    }

    const inlinePart = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
    const audioBase64 = inlinePart?.inlineData?.data || "";
    const mimeType = inlinePart?.inlineData?.mimeType || "audio/wav";
    if (!audioBase64) {
      return json({ audioBase64: "", fallback: "browser", reason: "tts_empty_audio" });
    }

    return json({ audioBase64, mimeType, voice: voiceName, provider: "gemini-tts", model: TTS_MODEL_ID });
  } catch {
    return json({ audioBase64: "", fallback: "browser", reason: "tts_fallback" });
  }
}
