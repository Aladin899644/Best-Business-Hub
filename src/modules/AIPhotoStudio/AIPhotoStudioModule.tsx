import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Coins,
  Download,
  Loader2,
  QrCode,
  RotateCcw,
  RotateCw,
  Sparkles,
  Upload,
  Wand2
} from "lucide-react";
import QRCode from "qrcode";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { loadImage, readFileAsDataUrl, triggerDownload } from "@/services/canvasService";

const BG_SWATCHES = [
  { label: "সাদা", hex: "#ffffff" },
  { label: "আকাশী নীল", hex: "#bae6fd" },
  { label: "হালকা ধূসর", hex: "#e2e8f0" },
  { label: "গাঢ় নীল", hex: "#1e3a8a" },
  { label: "সবুজ", hex: "#047857" }
];

const OUTFIT_PRESETS = [
  { id: "formal-suit", label: "ফরমাল স্যুট" },
  { id: "shirt", label: "ফরমাল শার্ট" },
  { id: "blazer", label: "ব্লেজার" },
  { id: "kurta", label: "পাঞ্জাবি / কুর্তা" },
  { id: "hijab", label: "হিজাব / শালীন পোশাক" }
];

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
  const [costs, setCosts] = useState({ enhance: 2, generate: 4 });
  const [verifyQr, setVerifyQr] = useState<string | null>(null);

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

  const runAIProcess = async (mode: "enhance" | "generate") => {
    if (!aiStudio.sourceImageDataUrl) {
      pushToast("warning", "প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    const cost = mode === "generate" ? costs.generate : costs.enhance;
    if (credits < cost) {
      pushToast("warning", `পর্যাপ্ত ক্রেডিট নেই (প্রয়োজন: ${cost}, বর্তমান: ${credits})।`);
      return;
    }

    setProcessing(true);
    updateAIStudio({ lastError: null });
    const idempotencyKey = `${mode}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await fetch("/api/hub/ai-photo/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          mode,
          idempotencyKey,
          imageDataUrl: aiStudio.sourceImageDataUrl,
          bgColor: aiStudio.bgColor,
          outfitPreset: aiStudio.outfitPreset,
          faceEnhance: aiStudio.faceEnhance,
          preserveSkinTone: aiStudio.preserveSkinTone,
          lightingCorrection: aiStudio.lightingCorrection,
          customPrompt: aiStudio.customPrompt
        })
      });
      const data = await res.json();

      if (typeof data.balance === "number" && Array.isArray(data.transactions)) {
        setCreditsAndTx(data.balance, data.transactions);
      }

      if (!res.ok) {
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
      pushToast("success", "AI ফটো সফলভাবে তৈরি হয়েছে!");
    } catch {
      const msg = "সার্ভারের সাথে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।";
      updateAIStudio({ lastError: msg });
      pushToast("error", msg);
    } finally {
      setProcessing(false);
    }
  };

  const downloadLocalEdited = async () => {
    const src = aiStudio.resultImageDataUrl || aiStudio.sourceImageDataUrl;
    if (!src) return;
    try {
      const img = await loadImage(src);
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.filter = `brightness(${aiStudio.brightness}%) contrast(${aiStudio.contrast}%)`;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((aiStudio.rotate * Math.PI) / 180);
      const scale = aiStudio.zoom / 100;
      ctx.scale(scale, scale);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      ctx.restore();
      triggerDownload(
        canvas.toDataURL("image/png"),
        aiStudio.resultImageDataUrl ? "sera-ai-studio-result.png" : "sera-studio-local-edit.png"
      );
      pushToast("success", "ছবিটি ডাউনলোড হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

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
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT PANEL — CONTROLS */}
        <section className="space-y-5 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              ব্যাকগ্রাউন্ড রঙ
            </h2>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {BG_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  onClick={() => updateAIStudio({ bgColor: s.hex })}
                  title={s.label}
                  className={`h-8 w-8 rounded-lg border-2 transition ${
                    aiStudio.bgColor === s.hex ? "scale-105 border-[#10b981]" : "border-[#263445]"
                  }`}
                  style={{ backgroundColor: s.hex }}
                />
              ))}
              <label className="flex h-8 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[#263445] bg-[#111827] text-[10px] text-[#94a3b8]" title="কাস্টম রঙ">
                <input
                  type="color"
                  value={aiStudio.bgColor}
                  onChange={(e) => updateAIStudio({ bgColor: e.target.value })}
                  className="h-10 w-10 cursor-pointer border-0 bg-transparent p-0"
                />
              </label>
            </div>
          </div>

          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              পোশাক প্রিসেট (AI Generate)
            </h2>
            <div className="mt-2 grid grid-cols-1 gap-1.5">
              {OUTFIT_PRESETS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => updateAIStudio({ outfitPreset: o.id })}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                    aiStudio.outfitPreset === o.id
                      ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                      : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#33465c]"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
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
            <div>
              <div className="mb-1 flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                <span>ব্রাইটনেস</span>
                <span>{aiStudio.brightness}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={160}
                value={aiStudio.brightness}
                onChange={(e) => updateAIStudio({ brightness: Number(e.target.value) })}
                className="w-full accent-[#10b981]"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                <span>কন্ট্রাস্ট</span>
                <span>{aiStudio.contrast}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={160}
                value={aiStudio.contrast}
                onChange={(e) => updateAIStudio({ contrast: Number(e.target.value) })}
                className="w-full accent-[#10b981]"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                <span>জুম</span>
                <span>{aiStudio.zoom}%</span>
              </div>
              <input
                type="range"
                min={60}
                max={180}
                value={aiStudio.zoom}
                onChange={(e) => updateAIStudio({ zoom: Number(e.target.value) })}
                className="w-full accent-[#10b981]"
              />
            </div>
          </div>
        </section>

        {/* CENTER PANEL — IMAGE WORKSPACE */}
        <section className="flex flex-col rounded-2xl border border-[#263445] bg-[#111827] p-4 lg:col-span-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-1.5 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50">
                <Upload className="h-3.5 w-3.5 text-[#10b981]" />
                <span>ছবি আপলোড</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
              </label>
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
            {aiStudio.sourceFileName && (
              <span className="truncate text-[11px] text-[#64748b]">{aiStudio.sourceFileName}</span>
            )}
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
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
              </label>
            ) : aiStudio.resultImageDataUrl ? (
              <div className="relative h-full w-full min-h-[380px] flex items-center justify-center p-4">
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

            {processing && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b1117]/80 backdrop-blur-sm">
                <Loader2 className="h-8 w-8 animate-spin text-[#10b981]" />
                <p className="mt-3 text-sm font-medium text-[#f8fafc]">AI ছবি প্রক্রিয়াজাত করছে...</p>
                <p className="mt-1 text-xs text-[#94a3b8]">ব্যর্থ হলে ক্রেডিট স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হবে</p>
              </div>
            )}
          </div>

          {aiStudio.resultImageDataUrl && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2">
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

        {/* RIGHT PANEL — AI ACTIONS */}
        <section className="space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-3">
          <div className="flex items-center justify-between rounded-xl border border-[#263445] bg-[#111827] px-3.5 py-3">
            <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
              <Coins className="h-4 w-4 text-[#10b981]" />
              <span>বর্তমান ক্রেডিট</span>
            </div>
            <span className="text-lg font-bold text-[#f8fafc] tabular-nums">{credits}</span>
          </div>

          <div className="space-y-1 text-xs text-[#94a3b8]">
            <div className="flex justify-between">
              <span>নির্বাচিত পোশাক</span>
              <span className="font-medium text-[#f8fafc]">
                {OUTFIT_PRESETS.find((o) => o.id === aiStudio.outfitPreset)?.label || "ফরমাল স্যুট"}
              </span>
            </div>
            <div className="flex justify-between">
              <span>AI Enhance খরচ</span>
              <span className="font-medium text-[#10b981] tabular-nums">{costs.enhance} ক্রেডিট</span>
            </div>
            <div className="flex justify-between">
              <span>AI Generate খরচ</span>
              <span className="font-medium text-[#10b981] tabular-nums">{costs.generate} ক্রেডিট</span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94a3b8]">অতিরিক্ত নির্দেশনা (ঐচ্ছিক)</label>
            <textarea
              rows={2}
              value={aiStudio.customPrompt}
              onChange={(e) => updateAIStudio({ customPrompt: e.target.value })}
              placeholder="যেমন: হালকা স্টুডিও আলো ও পরিষ্কার ফিনিশ"
              className="w-full rounded-lg border border-[#263445] bg-[#111827] p-2.5 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={processing || !aiStudio.sourceImageDataUrl}
              onClick={() => void runAIProcess("enhance")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#10b981]/50 bg-[#10b981]/15 py-2.5 text-sm font-semibold text-[#10b981] transition hover:bg-[#10b981]/25 disabled:opacity-50"
            >
              <Wand2 className="h-4 w-4" />
              AI Enhance ({costs.enhance})
            </button>
            <button
              type="button"
              disabled={processing || !aiStudio.sourceImageDataUrl}
              onClick={() => void runAIProcess("generate")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              AI Generate ({costs.generate})
            </button>
            <button
              type="button"
              disabled={!aiStudio.sourceImageDataUrl}
              onClick={() => void downloadLocalEdited()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#263445] bg-[#111827] py-2.5 text-xs font-medium text-[#f8fafc] transition hover:border-[#10b981]/50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              ডাউনলোড করুন (PNG)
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
    </div>
  );
}
