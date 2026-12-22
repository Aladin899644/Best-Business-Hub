import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, FileSearch, Loader2, RotateCcw, Upload } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";

const MAX_BYTES = 1024 * 1024; // OCR.space free limit

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("ফাইল পড়া যায়নি।"));
    reader.readAsDataURL(file);
  });
}

/** Compress images under the 1MB OCR limit; PDFs pass through. */
async function prepareUpload(file: File): Promise<string> {
  const dataUrl = await fileToDataUrl(file);
  if (file.type === "application/pdf" || file.size <= MAX_BYTES) return dataUrl;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("ছবি পড়া যায়নি।"));
    i.src = dataUrl;
  });
  for (const maxEdge of [2200, 1800, 1400, 1100]) {
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) break;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/jpeg", 0.85);
    if (out.length * 0.75 <= MAX_BYTES) return out;
  }
  throw new Error("ছবিটি অনেক বড়। ১ এমবির ছোট ছবি দিন।");
}

export default function OcrModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [fileName, setFileName] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [dataUrl, setDataUrl] = useState("");
  const [language, setLanguage] = useState<"ben" | "eng">("ben");
  const [engine, setEngine] = useState<1 | 2>(1);
  const [scale, setScale] = useState(true);
  const [isTable, setIsTable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [demo, setDemo] = useState<boolean | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/hub/ocr/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => { if (alive) setDemo(Boolean(d.demo)); })
      .catch(() => { if (alive) setDemo(null); });
    return () => { alive = false; };
  }, []);

  const counts = useMemo(() => ({
    chars: text.length,
    words: text.trim() ? text.trim().split(/\s+/).length : 0
  }), [text]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    const okType = /^(image\/(jpeg|png|webp|gif|bmp)|application\/pdf)$/.test(file.type);
    if (!okType) {
      setError("শুধু JPG, PNG, WebP ছবি অথবা PDF ফাইল দেওয়া যাবে।");
      return;
    }
    if (file.type === "application/pdf" && file.size > MAX_BYTES) {
      setError("PDFটি ১ এমবির বেশি। OCR.space ফ্রি সীমা ১ এমবি — ছোট PDF দিন।");
      return;
    }
    try {
      const prepared = await prepareUpload(file);
      setDataUrl(prepared);
      setFileName(file.name);
      setPreviewUrl(file.type.startsWith("image/") ? prepared : "");
      setText("");
    } catch (err) {
      setError((err as Error).message || "ফাইল পড়া যায়নি।");
    }
  };

  const runOcr = async () => {
    if (!dataUrl) {
      pushToast("warning", "প্রথমে ছবি বা PDF আপলোড করুন।");
      return;
    }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 75_000);
    try {
      const res = await fetch("/api/hub/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        signal: controller.signal,
        body: JSON.stringify({ fileDataUrl: dataUrl, language, engine, scale, isTable })
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data.demo === "boolean") setDemo(data.demo);
      if (!res.ok) throw new Error(data.error || "লেখা পড়া যায়নি। আবার চেষ্টা করুন।");
      setText(String(data.text || ""));
      if (data.warning) pushToast("warning", data.warning);
      else pushToast("success", "লেখা বের করা হয়েছে!");
    } catch (err) {
      const msg = (err as Error).name === "AbortError"
        ? "OCR-এ বেশি সময় লেগেছে। ছোট ফাইল দিয়ে আবার চেষ্টা করুন।"
        : (err as Error).message || "OCR সার্ভারের সাথে সংযোগ করা যায়নি।";
      setError(msg);
      pushToast("error", msg);
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast("success", "লেখা কপি হয়েছে!");
    } catch {
      pushToast("error", "কপি করা যায়নি। লেখা সিলেক্ট করে কপি করুন।");
    }
  };

  const downloadText = () => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ocr-text.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <FileSearch className="h-6 w-6 text-[#10b981]" /> OCR — ছবি থেকে লেখা
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          ছবি বা PDF থেকে বাংলা/ইংরেজি লেখা বের করে কপি বা ডাউনলোড করুন।
        </p>
        <p className="mt-1 text-xs text-[#f59e0b]">
          গোপনীয়তা: লেখা পড়ার জন্য ফাইলটি OCR.space সার্ভারে পাঠানো হয়। গোপন নথি দেবেন না।
        </p>
        {demo && (
          <p className="mt-1 text-xs text-[#94a3b8]">
            এখন ডেমো কী চলছে (সীমিত ব্যবহার)। নিজের ফ্রি OCR.space কী সার্ভার সেটিংসে
            OCR_SPACE_API_KEY হিসেবে বসালে সীমা বাড়বে।
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,application/pdf"
            className="hidden"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-[#334155] px-4 py-8 text-sm text-[#cbd5e1] transition hover:border-[#10b981]/60"
          >
            <Upload className="h-5 w-5 text-[#10b981]" />
            {fileName || "ছবি বা PDF আপলোড করুন (সর্বোচ্চ ১ এমবি)"}
          </button>
          {previewUrl && (
            <img src={previewUrl} alt="আপলোড করা ছবি" className="max-h-64 w-full rounded-lg object-contain" />
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-[#94a3b8]">
              ভাষা
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as "ben" | "eng")}
                className="mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-2 py-2 text-sm text-[#f8fafc]"
              >
                <option value="ben">বাংলা</option>
                <option value="eng">English</option>
              </select>
            </label>
            <label className="text-xs text-[#94a3b8]">
              ইঞ্জিন
              <select
                value={engine}
                onChange={(e) => setEngine(Number(e.target.value) as 1 | 2)}
                className="mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-2 py-2 text-sm text-[#f8fafc]"
              >
                <option value={1}>Engine 1 (বাংলার জন্য ভালো)</option>
                <option value={2}>Engine 2</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-[#cbd5e1]">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} />
              ছোট লেখা বড় করে পড়ুন (Scale)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isTable} onChange={(e) => setIsTable(e.target.checked)} />
              টেবিল আকারে সাজান
            </label>
          </div>
          {error && <p className="rounded-lg bg-[#7f1d1d]/40 px-3 py-2 text-sm text-[#fca5a5]">{error}</p>}
          <button
            type="button"
            disabled={!dataUrl || busy}
            onClick={() => void runOcr()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-sm font-semibold text-[#0b1117] transition hover:bg-[#059669] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSearch className="h-4 w-4" />}
            {busy ? "লেখা পড়া হচ্ছে..." : text ? "আবার লেখা বের করুন" : "লেখা বের করুন"}
          </button>
          {busy && <p className="text-center text-xs text-[#94a3b8]">একটু অপেক্ষা করুন, সাধারণত কয়েক সেকেন্ড লাগে।</p>}
        </div>

        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#f8fafc]">বের করা লেখা</h2>
            <span className="text-xs text-[#94a3b8]">{counts.words} শব্দ · {counts.chars} অক্ষর</span>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="লেখা এখানে আসবে। দরকার হলে ঠিক করে নিতে পারবেন।"
            className="h-72 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-sm leading-6 text-[#f8fafc]"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!text} onClick={() => void copyText()}
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 disabled:opacity-50">
              <Copy className="h-4 w-4" /> কপি করুন
            </button>
            <button type="button" disabled={!text} onClick={downloadText}
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 disabled:opacity-50">
              <Download className="h-4 w-4" /> .txt ডাউনলোড
            </button>
            <button type="button" disabled={!text && !dataUrl}
              onClick={() => { setText(""); setDataUrl(""); setFileName(""); setPreviewUrl(""); setError(""); }}
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 disabled:opacity-50">
              <RotateCcw className="h-4 w-4" /> নতুন করে শুরু
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
