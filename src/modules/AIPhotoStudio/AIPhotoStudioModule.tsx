import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Coins,
  Crop,
  Download,
  History,
  Loader2,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Shirt,
  Sparkles,
  Trash2,
  Upload,
  Wand2
} from "lucide-react";
import QRCode from "qrcode";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { loadImage, readFileAsDataUrl, triggerDownload } from "@/services/canvasService";
import {
  PHOTO_FORMAT_OPTIONS, PHOTO_QUALITY_OPTIONS, HIGH_QUALITY,
  downloadCanvasAsFormat, type PhotoDownloadFormat
} from "@/services/photoDownload";
import { idbDeleteImage, idbGetImage, idbSetImage, lsGetJson, lsSetJson } from "@/services/storageService";
import MyQrModal, { type MyQrPhoto } from "./MyQrModal";
import { compressForAiUpload, refreshAiBalance, runAiPhotoJob } from "@/services/aiPhotoJob";

const BG_SWATCHES = [
  { label: "হালকা নীল", hex: "#e0f2fe" },
  { label: "সাদা", hex: "#ffffff" },
  { label: "নীল", hex: "#2563eb" },
  { label: "আকাশী", hex: "#38bdf8" },
  { label: "গাঢ় নীল", hex: "#1e3a8a" },
  { label: "সবুজ", hex: "#047857" }
];

const OUTFIT_PRESETS = [
  { id: "current", label: "বর্তমান পোশাক", icon: "🚫" },
  { id: "solid-shirt", label: "সলিড শার্ট", icon: "👔" },
  { id: "check-shirt", label: "চেক শার্ট", icon: "👕" },
  { id: "formal-blazer", label: "ফরমাল ব্লেজার", icon: "🧥" },
  { id: "tie-suit", label: "টাই ও স্যুট", icon: "🤵" },
  { id: "panjabi", label: "পাঞ্জাবি", icon: "🕌" },
  { id: "hijab", label: "হিজাব", icon: "🧕" },
  { id: "saree", label: "শাড়ি", icon: "🥻" }
];

const INSTRUCTION_CHIPS = [
  { id: "beauty", label: "সৌন্দর্য বৃদ্ধি", icon: "✨" },
  { id: "smooth-skin", label: "ত্বক মসৃণ", icon: "🌸" },
  { id: "studio-light", label: "স্টুডিও লাইট", icon: "💡" },
  { id: "straight-head", label: "মাথা সোজা", icon: "🧍" },
  { id: "full-neat", label: "ফুল পরিপাটি", icon: "🎩" },
  { id: "remove-glasses", label: "চশমা বাদ", icon: "👓" },
  { id: "remove-oily", label: "তেলতেলে ভাব দূর", icon: "🧴" },
  { id: "remove-cap", label: "টুপি/ক্যাপ বাদ", icon: "🧢" },
  { id: "button-shirt", label: "জামার বোতাম বন্ধ করো", icon: "🔘" }
];

const OUTPUT_SIZES = [
  { id: "40x50", label: "৪০×৫০ মিমি", wMm: 40, hMm: 50 },
  { id: "35x45", label: "৩৫×৪৫ মিমি (পাসপোর্ট)", wMm: 35, hMm: 45 },
  { id: "50x50", label: "৫০×৫০ মিমি (ভিসা)", wMm: 50, hMm: 50 },
  { id: "original", label: "আসল সাইজ", wMm: 0, hMm: 0 }
];

const HISTORY_KEY = "sbh_ai_studio_history";
const HISTORY_MAX = 15;
const CUSTOM_PROMPT_MAX = 50;

interface HistoryItem {
  id: string;
  filename: string;
  thumbDataUrl: string;
  createdAt: number;
}

function bnNum(n: number): string {
  return String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
}

async function makeThumbnail(dataUrl: string): Promise<string> {
  try {
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, 160 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } catch {
    return dataUrl;
  }
}

export default function AIPhotoStudioModule() {
  const aiStudio = useWorkspaceStore((s) => s.aiStudio);
  const updateAIStudio = useWorkspaceStore((s) => s.updateAIStudio);
  const credits = useWorkspaceStore((s) => s.credits);
  const setCreditsAndTx = useWorkspaceStore((s) => s.setCreditsAndTx);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [comparePct, setComparePct] = useState(50);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [costs, setCosts] = useState({ enhance: 2, generate: 2 });
  const [verifyQr, setVerifyQr] = useState<string | null>(null);
  const [myQrOpen, setMyQrOpen] = useState(false);
  const [dlFormat, setDlFormat] = useState<Exclude<PhotoDownloadFormat, "original">>("png");
  const [dlQuality, setDlQuality] = useState(HIGH_QUALITY);
  const [myQrEnabled, setMyQrEnabled] = useState(true);
  const [history, setHistory] = useState<HistoryItem[]>(() =>
    lsGetJson<HistoryItem[]>(HISTORY_KEY, [])
  );

  useEffect(() => {
    void fetch("/api/hub/ai-photo/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        setAiConfigured(Boolean(d.configured));
        if (d.costs) setCosts(d.costs);
      })
      .catch(() => setAiConfigured(false));
  }, []);

  useEffect(() => {
    if (aiStudio.verificationCode) {
      void QRCode.toDataURL(`SBH-VERIFY:${aiStudio.verificationCode}`, { width: 160, margin: 1 })
        .then(setVerifyQr)
        .catch(() => setVerifyQr(null));
    } else {
      setVerifyQr(null);
    }
  }, [aiStudio.verificationCode]);

  const saveHistory = (items: HistoryItem[]) => {
    const capped = items.slice(0, HISTORY_MAX);
    setHistory(capped);
    lsSetJson(HISTORY_KEY, capped);
  };

  const addToHistory = async (resultDataUrl: string) => {
    const id = `work_${Date.now()}`;
    const filename = `PANO_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}_${String(history.length + 1).padStart(2, "0")}`;
    const thumb = await makeThumbnail(resultDataUrl);
    await idbSetImage(`ai_history_${id}`, resultDataUrl);
    const next = [{ id, filename, thumbDataUrl: thumb, createdAt: Date.now() }, ...history];
    // Drop full-size copies of items pushed beyond the cap.
    for (const dropped of next.slice(HISTORY_MAX)) {
      void idbDeleteImage(`ai_history_${dropped.id}`);
    }
    saveHistory(next);
  };

  const openHistoryItem = async (item: HistoryItem) => {
    const full = await idbGetImage(`ai_history_${item.id}`);
    updateAIStudio({
      resultImageDataUrl: full || item.thumbDataUrl,
      lastError: null
    });
    pushToast("success", "কাজটি ক্যানভাসে লোড হয়েছে।");
  };

  const deleteHistoryItem = (item: HistoryItem) => {
    void idbDeleteImage(`ai_history_${item.id}`);
    saveHistory(history.filter((h) => h.id !== item.id));
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    try {
      const url = await readFileAsDataUrl(file);
      updateAIStudio({
        sourceImageDataUrl: url,
        sourceFileName: file.name,
        resultImageDataUrl: null,
        lastError: null,
        verificationCode: null
      });
      pushToast("success", "ছবিটি ওয়ার্কস্পেসে লোড হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const takePhotoToCanvas = async (photo: MyQrPhoto) => {
    try {
      // Deadline + <img> fallback: in-app fetch can hang through the
      // applet proxy while image loading works (My QR round 6).
      const fetchDataUrl = async (): Promise<string> => {
        const controller = new AbortController();
        const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 8000);
        try {
          const res = await fetch(photo.url, { credentials: "same-origin", signal: controller.signal });
          if (!res.ok) throw new Error("ছবি আনা যায়নি।");
          const blob = await res.blob();
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        } finally {
          clearTimeout(timer);
        }
      };
      const imgDataUrl = () => new Promise<string>((resolve, reject) => {
        const img = new Image();
        const timer = setTimeout(() => reject(new Error("ছবি আনা যায়নি। আবার চেষ্টা করুন।")), 10000);
        img.onload = () => {
          clearTimeout(timer);
          try {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("ছবি আনা যায়নি।");
            ctx.drawImage(img, 0, 0);
            resolve(canvas.toDataURL(photo.mime === "image/png" ? "image/png" : "image/jpeg", 0.95));
          } catch (e) { reject(e); }
        };
        img.onerror = () => { clearTimeout(timer); reject(new Error("ছবি আনা যায়নি। আবার চেষ্টা করুন।")); };
        img.src = `${photo.url}?t=${Date.now()}`;
      });
      const dataUrl = await fetchDataUrl().catch(() => imgDataUrl());
      updateAIStudio({
        sourceImageDataUrl: dataUrl,
        sourceFileName: photo.filename,
        resultImageDataUrl: null,
        lastError: null,
        verificationCode: null
      });
      setMyQrOpen(false);
      pushToast("success", "ছবিটি ক্যানভাসে নেওয়া হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message || "ছবি ক্যানভাসে নেওয়া যায়নি।");
    }
  };

  const toggleInstruction = (id: string) => {
    const current = aiStudio.instructions || [];
    updateAIStudio({
      instructions: current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
    });
  };

  const runAIProcess = async (mode: "enhance" | "generate") => {
    if (!aiStudio.sourceImageDataUrl) {
      pushToast("warning", "প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    const cost = mode === "generate" ? costs.generate : costs.enhance;
    if (credits < cost) {
      pushToast("warning", `পর্যাপ্ত AI কয়েন নেই (প্রয়োজন: ${cost}, বর্তমান: ${credits})।`);
      return;
    }
    setProcessing(true);
    updateAIStudio({ lastError: null });
    const idempotencyKey = `${mode}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const uploadImage = await compressForAiUpload(aiStudio.sourceImageDataUrl);
      const data = await runAiPhotoJob({
        body: {
          mode,
          idempotencyKey,
          imageDataUrl: uploadImage,
          bgColor: aiStudio.bgColor,
          outfitPreset: aiStudio.outfitPreset,
          faceEnhance: aiStudio.faceEnhance,
          preserveSkinTone: aiStudio.preserveSkinTone,
          lightingCorrection: aiStudio.lightingCorrection,
          instructions: aiStudio.instructions || [],
          customPrompt: aiStudio.customPrompt
        },
        onBalance: (balance, transactions) => setCreditsAndTx(balance, transactions)
      });
      if (!data.imageDataUrl) {
        updateAIStudio({ lastError: data.error || "AI প্রসেসিং সফল হয়নি।" });
        pushToast("error", data.error || "AI প্রসেসিং সফল হয়নি।");
        return;
      }
      updateAIStudio({
        resultImageDataUrl: data.imageDataUrl,
        lastModelUsed: data.model || "Gemini",
        verificationCode: data.verificationCode || null,
        lastError: null
      });
      void addToHistory(data.imageDataUrl);
      pushToast("success", "AI ফটো সফলভাবে তৈরি হয়েছে!");
    } catch (err) {
      const msg = (err as Error).message || "সার্ভারের সাথে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।";
      updateAIStudio({ lastError: msg });
      pushToast("error", msg);
    } finally {
      void refreshAiBalance((balance, transactions) => setCreditsAndTx(balance, transactions));
      setProcessing(false);
    }
  };

  /** Render current image (result or source) to a canvas honoring rotate/zoom/filters + output crop. */
  const renderCanvas = async (): Promise<HTMLCanvasElement | null> => {
    const src = aiStudio.resultImageDataUrl || aiStudio.sourceImageDataUrl;
    if (!src) return null;
    const img = await loadImage(src);
    const size = OUTPUT_SIZES.find((s) => s.id === aiStudio.outputSize) || OUTPUT_SIZES[0];
    const rotated = aiStudio.rotate % 180 !== 0;
    const srcW = rotated ? img.height : img.width;
    const srcH = rotated ? img.width : img.height;

    let outW = srcW;
    let outH = srcH;
    if (size.wMm > 0) {
      // Center-crop to the output aspect, export at 300 DPI pixel size.
      const targetAspect = size.wMm / size.hMm;
      outW = Math.round((size.wMm / 25.4) * 300);
      outH = Math.round((size.hMm / 25.4) * 300);
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = aiStudio.bgColor || "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      const srcAspect = srcW / srcH;
      let cropW = srcW;
      let cropH = srcH;
      if (srcAspect > targetAspect) cropW = Math.round(srcH * targetAspect);
      else cropH = Math.round(srcW / targetAspect);
      const zoomScale = aiStudio.zoom / 100;
      cropW = Math.max(10, Math.round(cropW / zoomScale));
      cropH = Math.max(10, Math.round(cropH / zoomScale));
      const sx = Math.round((srcW - cropW) / 2);
      const sy = Math.max(0, Math.round((srcH - cropH) / 3)); // bias crop toward the face (upper third)
      ctx.save();
      ctx.filter = `brightness(${aiStudio.brightness}%) contrast(${aiStudio.contrast}%)`;
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((aiStudio.rotate * Math.PI) / 180);
      const scale = Math.max(outW / cropW, outH / cropH);
      ctx.scale(scale, scale);
      ctx.drawImage(img, sx - srcW / 2 + (rotated ? (img.width - srcW) / 2 : 0), sy - srcH / 2 + (rotated ? (img.height - srcH) / 2 : 0), cropW, cropH, -cropW / 2, -cropH / 2, cropW, cropH);
      ctx.restore();
      return canvas;
    }

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.save();
    ctx.filter = `brightness(${aiStudio.brightness}%) contrast(${aiStudio.contrast}%)`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((aiStudio.rotate * Math.PI) / 180);
    const scale = aiStudio.zoom / 100;
    ctx.scale(scale, scale);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();
    return canvas;
  };

  const downloadLocalEdited = async () => {
    try {
      const canvas = await renderCanvas();
      if (!canvas) return;
      downloadCanvasAsFormat(
        canvas,
        aiStudio.resultImageDataUrl ? "sera-ai-studio-result" : "sera-studio-local-edit",
        dlFormat,
        dlQuality
      );
      pushToast("success", "ছবিটি হাই কোয়ালিটিতে ডাউনলোড হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const printResult = async () => {
    try {
      const canvas = await renderCanvas();
      if (!canvas) return;
      const dataUrl = canvas.toDataURL("image/png");
      const win = window.open("", "_blank", "width=600,height=700");
      if (!win) {
        pushToast("warning", "প্রিন্ট উইন্ডো খোলা যায়নি। পপআপ অনুমতি দিন।");
        return;
      }
      win.document.write(
        `<!doctype html><html lang="bn"><head><meta charset="utf-8"><title>প্রিন্ট — সেরা বিজনেস হাব</title>` +
          `<style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh}img{max-width:100%;max-height:100vh}</style></head>` +
          `<body><img src="${dataUrl}" onload="setTimeout(function(){window.print()},150)"></body></html>`
      );
      win.document.close();
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const selectedSize = OUTPUT_SIZES.find((s) => s.id === aiStudio.outputSize) || OUTPUT_SIZES[0];
  const instructions = aiStudio.instructions || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#f8fafc]">AI স্মার্ট ফটো ও আউটফিট স্টুডিও</h1>
          <p className="mt-0.5 text-sm text-[#94a3b8]">
            লোকাল এডিটিং সবসময় চালু থাকে। AI ব্যাকগ্রাউন্ড ও পোশাক পরিবর্তন সার্ভার-সাইড Gemini মডেলের মাধ্যমে সম্পন্ন হয়।
          </p>
        </div>
        {aiConfigured === false && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-1.5 text-xs text-[#fcd34d]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
            <span>সার্ভারে GEMINI_API_KEY যুক্ত হলে AI জেনারেট সক্রিয় হবে</span>
          </div>
        )}
      </div>

      {/* 3-Column Studio Workspace */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* LEFT PANEL — CONTROLS */}
        <section className="min-w-0 space-y-5 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              ব্যাকগ্রাউন্ড কালার
            </h2>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {BG_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  onClick={() => updateAIStudio({ bgColor: s.hex })}
                  title={s.label}
                  className={`h-10 w-10 rounded-xl border-2 transition ${
                    aiStudio.bgColor === s.hex ? "scale-105 border-[#10b981]" : "border-[#263445]"
                  }`}
                  style={{ backgroundColor: s.hex }}
                />
              ))}
              <label className="flex h-10 w-10 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-[#33465c] bg-[#111827]" title="কাস্টম রঙ">
                <input
                  type="color"
                  value={aiStudio.bgColor}
                  onChange={(e) => updateAIStudio({ bgColor: e.target.value })}
                  className="h-12 w-12 cursor-pointer border-0 bg-transparent p-0"
                />
              </label>
            </div>
          </div>

          <div>
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              <Shirt className="h-3.5 w-3.5 text-[#10b981]" />
              পোশাকের ধরন
              <span className="rounded-full bg-[#10b981]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#10b981] tabular-nums">
                {bnNum(OUTFIT_PRESETS.length)}
              </span>
            </h2>
            <div className="mt-2 grid grid-cols-4 gap-1.5 lg:grid-cols-4">
              {OUTFIT_PRESETS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => updateAIStudio({ outfitPreset: o.id })}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-[11px] font-medium leading-tight transition ${
                    aiStudio.outfitPreset === o.id
                      ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                      : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#33465c]"
                  }`}
                >
                  <span className="text-base" aria-hidden>{o.icon}</span>
                  <span>{o.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              <Sparkles className="h-3.5 w-3.5 text-[#f59e0b]" />
              অন্যান্য নির্দেশনা (যদি থাকে)
              <span className="rounded-full bg-[#10b981]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#10b981] tabular-nums">
                {bnNum(INSTRUCTION_CHIPS.length)}
              </span>
            </h2>
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              {INSTRUCTION_CHIPS.map((chip) => {
                const active = instructions.includes(chip.id);
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleInstruction(chip.id)}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-[11px] font-medium leading-tight transition ${
                      active
                        ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                        : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#33465c]"
                    }`}
                  >
                    <span className="text-base" aria-hidden>{chip.icon}</span>
                    <span>{chip.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs text-[#94a3b8]">কাস্টম নির্দেশনা</label>
              <span className="text-[11px] text-[#64748b] tabular-nums">
                {bnNum(aiStudio.customPrompt.length)}/{bnNum(CUSTOM_PROMPT_MAX)}
              </span>
            </div>
            <input
              type="text"
              maxLength={CUSTOM_PROMPT_MAX}
              value={aiStudio.customPrompt}
              onChange={(e) => updateAIStudio({ customPrompt: e.target.value.slice(0, CUSTOM_PROMPT_MAX) })}
              placeholder="যেমন: হালকা স্টুডিও আলো"
              className="w-full rounded-lg border border-[#263445] bg-[#111827] p-2.5 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
            />
          </div>

          <div className="space-y-2 border-t border-[#263445] pt-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              AI মুখ ও আলো নিয়ন্ত্রণ
            </h2>
            <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>ফেস এনহ্যান্সমেন্ট</span>
              <input
                type="checkbox"
                checked={aiStudio.faceEnhance}
                onChange={(e) => updateAIStudio({ faceEnhance: e.target.checked })}
                className="accent-[#10b981]"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>স্বাভাবিক ত্বকের রঙ রক্ষা</span>
              <input
                type="checkbox"
                checked={aiStudio.preserveSkinTone}
                onChange={(e) => updateAIStudio({ preserveSkinTone: e.target.checked })}
                className="accent-[#10b981]"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>আলো ভারসাম্য (Lighting)</span>
              <input
                type="checkbox"
                checked={aiStudio.lightingCorrection}
                onChange={(e) => updateAIStudio({ lightingCorrection: e.target.checked })}
                className="accent-[#10b981]"
              />
            </label>
          </div>

          <div className="space-y-3 border-t border-[#263445] pt-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              লোকাল ক্যানভাস সমন্বয়
            </h2>
            {(
              [
                ["brightness", "ব্রাইটনেস", 50, 160],
                ["contrast", "কন্ট্রাস্ট", 50, 160],
                ["zoom", "জুম", 60, 180]
              ] as const
            ).map(([key, label, min, max]) => (
              <div key={key}>
                <div className="mb-1 flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                  <span>{label}</span>
                  <span>{aiStudio[key]}%</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  value={aiStudio[key]}
                  onChange={(e) => updateAIStudio({ [key]: Number(e.target.value) })}
                  className="w-full accent-[#10b981]"
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={processing || !aiStudio.sourceImageDataUrl}
            onClick={() => void runAIProcess("generate")}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#10b981] py-3.5 text-sm font-bold text-[#06281c] transition hover:bg-[#059669] hover:text-white disabled:opacity-50"
          >
            {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            ছবি তৈরি করুন ({bnNum(costs.generate)} AI Coin)
          </button>
        </section>

        {/* CENTER PANEL — IMAGE WORKSPACE */}
        <section data-sticky-preview className="studio-sticky-preview order-first flex min-w-0 flex-col rounded-2xl border border-[#263445] bg-[#111827] p-4 lg:order-none lg:col-span-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10b981]/40 bg-[#10b981]/10 px-3 py-1 text-xs font-medium text-[#10b981]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
              প্রিভিউ ক্যানভাস
            </span>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-1.5 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50">
                <Upload className="h-3.5 w-3.5 text-[#10b981]" />
                <span>আপলোড</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
              </label>
              <select
                value={aiStudio.outputSize}
                onChange={(e) => updateAIStudio({ outputSize: e.target.value })}
                className="h-8 max-w-[150px] rounded-lg border border-[#263445] bg-[#17212d] px-2 text-xs text-[#f8fafc]"
                title="আউটপুট সাইজ / ক্রপ"
                aria-label="আউটপুট সাইজ"
              >
                {OUTPUT_SIZES.map((s) => (
                  <option key={s.id} value={s.id}>
                    ক্রপ: {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => updateAIStudio({ rotate: (aiStudio.rotate + 90) % 360 })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#263445] bg-[#17212d] text-[#cbd5e1] hover:border-[#10b981]/50"
                title="৯০° ঘোরান"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  updateAIStudio({
                    brightness: 100,
                    contrast: 100,
                    rotate: 0,
                    zoom: 100,
                    lastError: null
                  })
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#263445] bg-[#17212d] px-2.5 text-xs text-[#cbd5e1] hover:border-[#10b981]/50"
              >
                <RotateCcw className="h-3 w-3" />
                রিসেট
              </button>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`relative flex min-h-[380px] flex-1 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition ${
              dragging ? "border-[#10b981] bg-[#10b981]/10" : "border-[#263445] bg-[#0b1117]"
            }`}
          >
            {!aiStudio.sourceImageDataUrl ? (
              <label className="flex cursor-pointer flex-col items-center px-6 py-12 text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-[#263445] bg-[#17212d] text-[#10b981]">
                  <Upload className="h-6 w-6" />
                </div>
                <span className="text-sm font-semibold text-[#f8fafc]">
                  ছবি এখানে ড্র্যাগ করুন অথবা ক্লিক করে নির্বাচন করুন
                </span>
                <span className="mt-1 text-xs text-[#94a3b8]">JPG, PNG অথবা WebP • সর্বোচ্চ ১২ এমবি</span>
                <span className="mt-2 text-xs text-[#10b981]">অথবা ডান পাশের My QR দিয়ে কাস্টমারের মোবাইল থেকে ছবি নিন</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
              </label>
            ) : aiStudio.resultImageDataUrl ? (
              <div className="relative flex h-full min-h-[380px] w-full items-center justify-center p-4">
                <div className="relative max-h-[440px] w-full max-w-md overflow-hidden rounded-lg border border-[#263445]">
                  <img
                    src={aiStudio.resultImageDataUrl}
                    alt="AI ফলাফল"
                    className="block max-h-[440px] w-full object-contain"
                  />
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 ${100 - comparePct}% 0 0)` }}
                  >
                    <img
                      src={aiStudio.sourceImageDataUrl}
                      alt="মূল ছবি"
                      className="block max-h-[440px] w-full object-contain"
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-[#10b981]"
                    style={{ left: `${comparePct}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center overflow-hidden p-4">
                <img
                  src={aiStudio.sourceImageDataUrl}
                  alt="আপলোডকৃত ছবি"
                  className="max-h-[440px] rounded-lg object-contain transition-transform"
                  style={{
                    transform: `rotate(${aiStudio.rotate}deg) scale(${aiStudio.zoom / 100})`,
                    filter: `brightness(${aiStudio.brightness}%) contrast(${aiStudio.contrast}%)`
                  }}
                />
              </div>
            )}

            {aiStudio.sourceImageDataUrl && (
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateAIStudio({ zoom: aiStudio.zoom === 100 ? 130 : 100 })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur hover:bg-black/85"
                >
                  <Crop className="h-3.5 w-3.5" /> রিসাইজ / ক্রপ
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur hover:bg-black/85">
                  <RefreshCw className="h-3.5 w-3.5" /> পরিবর্তন
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleFile(e.target.files?.[0])}
                  />
                </label>
              </div>
            )}

            {processing && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b1117]/80 backdrop-blur-sm">
                <Loader2 className="h-8 w-8 animate-spin text-[#10b981]" />
                <p className="mt-3 text-sm font-medium text-[#f8fafc]">AI ছবি প্রক্রিয়াজাত করছে...</p>
                <p className="mt-1 text-xs text-[#94a3b8]">ব্যর্থ হলে কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হবে</p>
              </div>
            )}
          </div>

          <p className="mt-2 text-center text-[11px] text-[#64748b]">
            পরিমাপ: {selectedSize.label}
            {aiStudio.sourceFileName ? ` • ${aiStudio.sourceFileName}` : ""}
          </p>

          {aiStudio.resultImageDataUrl && (
            <div className="mt-2 flex items-center gap-3 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2">
              <span className="text-[11px] text-[#94a3b8]">আগে</span>
              <input
                type="range"
                min={0}
                max={100}
                value={comparePct}
                onChange={(e) => setComparePct(Number(e.target.value))}
                className="flex-1 accent-[#10b981]"
                aria-label="আগে ও পরে তুলনা"
              />
              <span className="text-[11px] text-[#10b981]">পরে (AI)</span>
            </div>
          )}

          {aiStudio.lastError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 p-3 text-xs leading-relaxed text-[#fca5a5]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ef4444]" />
              <span>{aiStudio.lastError}</span>
            </div>
          )}
        </section>

        {/* RIGHT PANEL — COINS, MY QR, HISTORY */}
        <section className="min-w-0 space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-3">
          <div className="flex items-center justify-between rounded-xl border border-[#263445] bg-[#111827] px-3.5 py-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#f8fafc]">
                <Coins className="h-4 w-4 text-[#f59e0b]" />
                <span>AI কয়েন ব্যাল্যান্স</span>
              </div>
              <p className="mt-0.5 text-[11px] text-[#94a3b8]">প্রতি ছবিতে {bnNum(costs.generate)} কয়েন</p>
            </div>
            <span className="rounded-lg border border-[#f59e0b]/50 px-2.5 py-1 text-base font-bold text-[#f59e0b] tabular-nums">
              {bnNum(credits)} কয়েন
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#263445] bg-[#111827] px-3.5 py-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#f8fafc]">
                <QrCode className="h-4 w-4 text-[#10b981]" />
                <span>My QR</span>
              </div>
              <p className="mt-0.5 text-[11px] text-[#10b981]">{myQrEnabled ? "চালু (৫ মিনিট)" : "বন্ধ"}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={myQrEnabled}
                aria-label="My QR চালু/বন্ধ"
                onClick={() => setMyQrEnabled((v) => !v)}
                className={`relative h-6 w-11 rounded-full transition ${myQrEnabled ? "bg-[#10b981]" : "bg-[#33465c]"}`}
              >
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${myQrEnabled ? "left-[22px]" : "left-0.5"}`} />
              </button>
              <button
                type="button"
                disabled={!myQrEnabled}
                onClick={() => setMyQrOpen(true)}
                className="rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#06281c] disabled:opacity-50"
              >
                QR কোড
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#263445] bg-[#111827] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
                <History className="h-3.5 w-3.5 text-[#10b981]" />
                কাজের হিস্টোরি ({bnNum(history.length)}/{bnNum(HISTORY_MAX)})
              </h3>
              {history.length > 0 && (
                <button
                  type="button"
                  title="সব হিস্টোরি মুছুন"
                  onClick={() => {
                    history.forEach((h) => void idbDeleteImage(`ai_history_${h.id}`));
                    saveHistory([]);
                  }}
                  className="text-[#94a3b8] hover:text-[#fca5a5]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <p className="text-[11px] leading-relaxed text-[#64748b]">
                AI দিয়ে ছবি তৈরি করলে সাম্প্রতিক কাজ এখানে থাকবে (সর্বোচ্চ {bnNum(HISTORY_MAX)}টি)।
              </p>
            ) : (
              <ul className="space-y-1.5">
                {history.map((item) => (
                  <li key={item.id} className="flex items-center gap-2.5 rounded-lg border border-[#263445] bg-[#0b1117] p-1.5">
                    <button type="button" onClick={() => void openHistoryItem(item)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                      <img src={item.thumbDataUrl} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
                      <span className="truncate text-xs font-medium text-[#f8fafc]">{item.filename}</span>
                    </button>
                    <button
                      type="button"
                      title="মুছে ফেলুন"
                      onClick={() => deleteHistoryItem(item)}
                      className="shrink-0 rounded-md p-1.5 text-[#94a3b8] hover:text-[#fca5a5]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={processing || !aiStudio.sourceImageDataUrl}
              onClick={() => void runAIProcess("enhance")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#10b981]/50 bg-[#10b981]/15 py-2.5 text-sm font-semibold text-[#10b981] transition hover:bg-[#10b981]/25 disabled:opacity-50"
            >
              <Wand2 className="h-4 w-4" />
              AI Enhance ({bnNum(costs.enhance)} কয়েন)
            </button>
            <div className="flex items-center gap-2 text-xs text-[#cbd5e1]">
              <select value={dlFormat} onChange={(e) => setDlFormat(e.target.value as Exclude<PhotoDownloadFormat, "original">)} className="flex-1 rounded-lg border border-[#263445] bg-[#111827] px-2 py-2 text-xs text-[#f8fafc]" aria-label="ডাউনলোড ফরম্যাট">
                {PHOTO_FORMAT_OPTIONS.filter((o) => o.id !== "original").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <select value={dlQuality} onChange={(e) => setDlQuality(Number(e.target.value))} className="rounded-lg border border-[#263445] bg-[#111827] px-2 py-2 text-xs text-[#f8fafc]" aria-label="ডাউনলোড কোয়ালিটি">
                {PHOTO_QUALITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <button
              type="button"
              disabled={!aiStudio.sourceImageDataUrl}
              onClick={() => void downloadLocalEdited()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#06281c] transition hover:bg-[#059669] hover:text-white disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              ডাউনলোড করুন
            </button>
            <button
              type="button"
              disabled={!aiStudio.sourceImageDataUrl}
              onClick={() => void printResult()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#263445] bg-[#111827] py-2.5 text-sm font-medium text-[#f8fafc] transition hover:border-[#10b981]/50 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" />
              প্রিন্ট করুন
            </button>
          </div>

          {verifyQr && aiStudio.verificationCode && (
            <div className="rounded-xl border border-[#263445] bg-[#111827] p-3 text-center">
              <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#10b981]">
                <QrCode className="h-3.5 w-3.5" />
                <span>QR যাচাইকরণ কোড</span>
              </div>
              <img src={verifyQr} alt="যাচাই QR" className="mx-auto h-24 w-24 rounded bg-white p-1" />
              <div className="mt-1.5 font-mono text-[10px] text-[#94a3b8]">{aiStudio.verificationCode}</div>
            </div>
          )}
        </section>
      </div>

      <MyQrModal
        open={myQrOpen}
        onClose={() => setMyQrOpen(false)}
        onTakeToCanvas={takePhotoToCanvas}
        pushToast={pushToast}
      />
    </div>
  );
}
