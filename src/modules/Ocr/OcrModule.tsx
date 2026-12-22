import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, FileSearch, Loader2, RotateCcw, Sparkles, Upload } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { jsonpRequest, pingTransport, startJobJsonp, uploadDataUrlChunked, withDeadline } from "@/services/aiPhotoJob";
import { runTesseractOcr, tesseractAcceptable } from "@/services/tesseractOcr";
import {
  DEFAULT_OCR_ENHANCE,
  DOCUMENT_ENHANCE_OPTIONS,
  enhanceImageDataUrl,
  isEnhanceNeutral,
  type OcrEnhanceMode,
  type OcrEnhanceOptions
} from "@/services/ocrEnhance";

const MAX_BYTES = 1024 * 1024; // OCR.space free limit

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("ফাইল পড়া যায়নি।"));
    reader.readAsDataURL(file);
  });
}

/** Compress images safely under the 1MB OCR limit; PDFs pass through.
 * Live 2026-12-22 a 2.16MB photo spun >120s: always re-encode
 * images over ~700KB down to <=900KB binary before upload. */
const TARGET_BYTES = 900 * 1024;
async function prepareUpload(file: File): Promise<string> {
  const dataUrl = await fileToDataUrl(file);
  if (file.type === "application/pdf") {
    if (file.size > MAX_BYTES) throw new Error("PDFটি ১ এমবির বেশি। OCR.space ফ্রি সীমা ১ এমবি — ছোট PDF দিন।");
    return dataUrl;
  }
  if (file.size <= 700 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) return dataUrl;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("ছবি পড়া যায়নি।"));
    i.src = dataUrl;
  });
  for (const maxEdge of [2200, 1800, 1500, 1200, 1000, 850]) {
    for (const quality of [0.85, 0.75, 0.65]) {
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL("image/jpeg", quality);
      if (out.length * 0.75 <= TARGET_BYTES) return out;
    }
  }
  throw new Error("ছবিটি অনেক বড়। ১ এমবির ছোট ছবি দিন।");
}

interface OcrJobView {
  ok?: boolean; jobId?: string; status?: string; text?: string; httpStatus?: number;
  warning?: string; demo?: boolean; error?: string; code?: string; stage?: string;
}

/** Direct browser -> OCR.space with the public demo key only (never
 * an owner key). Bypasses the applet proxy entirely; CORS is allowed
 * by OCR.space. Returns null on any failure so the server job path
 * (chunk upload + drive) can take over. */
async function directOcr(
  dataUrl: string,
  opts: { language: string; engine: number; scale: boolean; isTable: boolean },
  timeoutMs: number
): Promise<{ text: string; warning?: string } | null> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const form = new FormData();
    form.set("apikey", "helloworld");
    form.set("file", blob, blob.type === "application/pdf" ? "file.pdf" : "image.jpg");
    form.set("language", opts.language);
    form.set("OCREngine", String(opts.engine));
    form.set("scale", opts.scale ? "true" : "false");
    form.set("isTable", opts.isTable ? "true" : "false");
    form.set("detectOrientation", "true");
    const controller = new AbortController();
    const res = await withDeadline(
      fetch("https://api.ocr.space/parse/image", { method: "POST", body: form, signal: controller.signal }),
      timeoutMs, "DIRECT_OCR_TIMEOUT"
    ).catch((err) => { try { controller.abort(); } catch { /* noop */ } throw err; });
    const data = await res.json().catch(() => null) as {
      ParsedResults?: Array<{ ParsedText?: string }>;
      IsErroredOnProcessing?: boolean; OCRExitCode?: number;
    } | null;
    if (!data) return null;
    const text = (data.ParsedResults || []).map((r) => String(r.ParsedText || "")).join("\n").trim();
    if (data.IsErroredOnProcessing || (!text && Number(data.OCRExitCode) !== 1)) return null;
    if (!text) return { text: "", warning: "ছবিতে কোনো লেখা পাওয়া যায়নি। পরিষ্কার ও বড় লেখার ছবি দিয়ে আবার চেষ্টা করুন।" };
    return { text };
  } catch {
    return null;
  }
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
  const [preparedKb, setPreparedKb] = useState(0);
  const [progress, setProgress] = useState("");
  // "লেখা স্পষ্ট করুন" (user 2026-12-22): enhance before OCR with
  // sensible auto defaults; preview updates live, OCR re-runs on the
  // enhanced image.
  const [enhance, setEnhance] = useState<OcrEnhanceOptions>(DEFAULT_OCR_ENHANCE);
  const [enhancedUrl, setEnhancedUrl] = useState("");
  const [enhancing, setEnhancing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const isImage = Boolean(dataUrl) && !dataUrl.startsWith("data:application/pdf");
  useEffect(() => {
    if (!isImage) {
      setEnhancedUrl("");
      return;
    }
    if (isEnhanceNeutral(enhance)) {
      setEnhancedUrl("");
      return;
    }
    let alive = true;
    setEnhancing(true);
    const timer = window.setTimeout(() => {
      enhanceImageDataUrl(dataUrl, enhance)
        .then((url) => { if (alive) setEnhancedUrl(url); })
        .catch(() => { if (alive) setEnhancedUrl(""); })
        .finally(() => { if (alive) setEnhancing(false); });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [dataUrl, enhance, isImage]);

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
      setError("শুধু JPG, PNG, WebP ছবি অথবা PDF ফাইল দেওয়া যাবে।");
      return;
    }
    if (file.type === "application/pdf" && file.size > MAX_BYTES) {
      setError("PDFটি ১ এমবির বেশি। OCR.space ফ্রি সীমা ১ এমবি — ছোট PDF দিন।");
      return;
    }
    try {
      const prepared = await prepareUpload(file);
      setDataUrl(prepared);
      setPreparedKb(Math.round(prepared.length * 0.75 / 1024));
      setFileName(file.name);
      setPreviewUrl(file.type.startsWith("image/") ? prepared : "");
      setText("");
    } catch (err) {
      setError((err as Error).message || "ফাইল পড়া যায়নি।");
    }
  };

  const runOcr = async () => {
    if (!dataUrl) {
      pushToast("warning", "প্রথমে ছবি বা PDF আপলোড করুন।");
      return;
    }
    setBusy(true);
    setError("");
    const startedAt = Date.now();
    const DEADLINE_MS = 240_000; // browser Tesseract (150s) + 20s fallback + server job
    try {
      // Chunked upload (48KB slices) + small job-start POST: even a
      // 215KB multipart POST timed out live in the applet proxy
      // (2026-12-22 round 2); tiny requests traverse it (My QR).
      if (dataUrl.length * 0.75 > MAX_BYTES && !dataUrl.startsWith("data:application/pdf")) {
        // prepared image already compressed; guard anyway
        if (dataUrl.length > 1_500_000) throw new Error("ফাইলটি ১ এমবির বেশি। ছোট ফাইল দিন।");
      }
      // Primary: Tesseract.js fully in the browser (ben+eng) — no
      // proxy, no upload. Live 2026-12-22 every server/direct
      // OCR.space path timed out. OCR.space is a 20s fallback only;
      // the server job remains for owner-key mode / PDFs.
      const isPdf = dataUrl.startsWith("data:application/pdf");
      // OCR runs on the "লেখা স্পষ্ট করুন" enhanced image when set.
      const ocrImage = !isPdf && enhancedUrl ? enhancedUrl : dataUrl;
      let localText = "";
      if (!isPdf) {
        try {
          const local = await runTesseractOcr(
            ocrImage,
            { language, isTable, preprocessed: Boolean(enhancedUrl) },
            setProgress
          );
          if (tesseractAcceptable(local)) {
            setText(local.text);
            pushToast("success", "লেখা বের করা হয়েছে! (ব্রাউজার OCR)");
            return;
          }
          if (local.text.trim()) {
            // Weak result: keep it if the fallback also fails.
            localText = local.text;
            setText(local.text);
          }
          setProgress("ব্রাউজার OCR-এ লেখা কম পাওয়া গেছে, OCR.space দিয়ে চেষ্টা হচ্ছে...");
        } catch {
          setProgress("ব্রাউজার OCR হয়নি, OCR.space দিয়ে চেষ্টা হচ্ছে...");
        }
      }
      if (demo !== false) {
        // Enhanced PNG can exceed the 1MB free limit; fall back to
        // the compressed original for the OCR.space path only.
        const directImage = ocrImage.length * 0.75 <= MAX_BYTES ? ocrImage : dataUrl;
        const direct = await directOcr(directImage, { language, engine, scale, isTable }, 20_000);
        if (direct && direct.text.trim()) {
          setDemo(true);
          setText(direct.text);
          pushToast("success", "লেখা বের করা হয়েছে!");
          return;
        }
        if (localText.trim()) {
          pushToast("warning", "ব্রাউজার OCR-এর ফল দেখানো হচ্ছে; আরও পরিষ্কার ছবি দিলে ভালো ফল পাবেন।");
          return;
        }
        setProgress("সরাসরি হয়নি, সার্ভার দিয়ে চেষ্টা হচ্ছে...");
      }
      await pingTransport();
      const serverImage = ocrImage.length * 0.75 <= MAX_BYTES ? ocrImage : dataUrl;
      const fileUploadId = await uploadDataUrlChunked(serverImage, (sent, total) => {
        if (total > 1) setProgress(`ফাইল পাঠানো হচ্ছে... (${sent}/${total})`);
      });
      setProgress("লেখা পড়া হচ্ছে...");
      let startData: OcrJobView;
      // Primary: JSONP GET start (POST transport is broken live);
      // POST fallback only on transport failure.
      try {
        startData = await startJobJsonp<OcrJobView>("/api/hub/ocr-jsonp", {
          fileUploadId, language, engine, scale, isTable
        });
        if ((startData.httpStatus ?? 202) >= 400) {
          throw new Error(startData.error || `সার্ভার উত্তর দিয়েছে কিন্তু কাজ হয়নি (কোড: ${startData.code || "START_FAILED"}, HTTP ${startData.httpStatus})। আবার চেষ্টা করুন।`);
        }
      } catch (err) {
        const msg = (err as Error).message || "";
        if (!/JSONP_TIMEOUT|JSONP_ERROR/.test(msg)) throw err;
        try {
          const res = await withDeadline(
            fetch("/api/hub/ocr", {
              method: "POST", credentials: "same-origin",
              headers: { "Content-Type": "text/plain;charset=UTF-8" },
              body: JSON.stringify({ fileUploadId, language, engine, scale, isTable })
            }),
            20_000, "FETCH_TIMEOUT"
          );
          const textBody = await res.text().catch(() => "");
          try { startData = JSON.parse(textBody) as OcrJobView; } catch { startData = {}; }
          if (res.status >= 400) {
            throw new Error(startData.error || `সার্ভার উত্তর দিয়েছে কিন্তু কাজ হয়নি (কোড: ${startData.code || "START_FAILED"}, HTTP ${res.status})। আবার চেষ্টা করুন।`);
          }
        } catch (err2) {
          if ((err2 as Error).message === "FETCH_TIMEOUT") {
            throw new Error("OCR সার্ভার সাড়া দিতে বেশি সময় নিচ্ছে (কোড: FETCH_TIMEOUT)। আবার চেষ্টা করুন।");
          }
          throw err2;
        }
      }
      if (!startData.jobId) throw new Error(startData.error || "OCR কাজ শুরু করা যায়নি। আবার চেষ্টা করুন।");
      const pollUrl = `/api/hub/ocr/jobs/${startData.jobId}`;
      let view: OcrJobView | null = null;
      // Drive execution inside a held request (background work froze
      // live); poll is the fallback and enforces the server deadline.
      while (Date.now() - startedAt < DEADLINE_MS) {
        view = null;
        try {
          view = await jsonpRequest<OcrJobView>(`${pollUrl}/drive`,
            Math.min(50_000, Math.max(10_000, DEADLINE_MS - (Date.now() - startedAt))));
        } catch {
          try {
            const res = await withDeadline(fetch(pollUrl, { credentials: "same-origin" }), 8_000, "FETCH_TIMEOUT");
            view = (await res.json().catch(() => null)) as OcrJobView | null;
          } catch {
            try { view = await jsonpRequest<OcrJobView>(pollUrl, 8_000); } catch { view = null; }
          }
        }
        if (!view) {
          await new Promise((r) => window.setTimeout(r, 2000));
          continue;
        }
        if (view.stage === "processing") setProgress("লেখা পড়া হচ্ছে... (OCR চলছে)");
        else if (view.stage === "uploaded") setProgress("ফাইল সার্ভারে পৌঁছেছে, OCR শুরু হচ্ছে...");
        if (view.status === "done") break;
        if (view.status === "error") throw new Error(view.error || "লেখা পড়া যায়নি। আবার চেষ্টা করুন।");
        await new Promise((r) => window.setTimeout(r, 800));
      }
      if (!view || view.status !== "done") {
        throw new Error("OCR-এ বেশি সময় লেগেছে, তাই অপেক্ষা বন্ধ করা হয়েছে। ছোট/পরিষ্কার ফাইল দিয়ে আবার চেষ্টা করুন।");
      }
      if (typeof view.demo === "boolean") setDemo(view.demo);
      setText(String(view.text || ""));
      if (view.warning) pushToast("warning", view.warning);
      else pushToast("success", "লেখা বের করা হয়েছে!");
    } catch (err) {
      const msg = (err as Error).message || "OCR সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।";
      setError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  // Document background removal downloads: white page, black text.
  const downloadEnhanced = async (format: "png" | "jpg" | "pdf") => {
    if (!enhancedUrl) return;
    try {
      const save = (blob: Blob, name: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoking immediately can cancel the download in Chrome
        // (live check: PDF click produced no file). Keep URL alive.
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      };
      if (format === "png") {
        save(await (await fetch(enhancedUrl)).blob(), "document-clear.png");
      } else if (format === "jpg") {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("ছবি পড়া যায়নি।"));
          i.src = enhancedUrl;
        });
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("ক্যানভাস তৈরি করা যায়নি।");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        if (!blob) throw new Error("JPG তৈরি করা যায়নি।");
        save(blob, "document-clear.jpg");
      } else {
        const { PDFDocument } = await import("pdf-lib");
        const doc = await PDFDocument.create();
        // Embed as JPEG (canvas re-encode, capped at A4@200dpi width):
        // embedding the full-size PNG was slow/fragile live and the
        // click produced no file. White page + black text JPEGs well.
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("ছবি পড়া যায়নি।"));
          i.src = enhancedUrl;
        });
        const cap = 1654;
        const ratio = Math.min(1, cap / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("ক্যানভাস তৈরি করা যায়নি।");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const jpegBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!jpegBlob) throw new Error("PDF তৈরি করা যায়নি।");
        const png = await doc.embedJpg(await jpegBlob.arrayBuffer());
        const pageW = 595.28; // A4 pt
        const pageH = 841.89;
        const margin = 28;
        const scale = Math.min((pageW - margin * 2) / png.width, (pageH - margin * 2) / png.height);
        const w = png.width * scale;
        const h = png.height * scale;
        const page = doc.addPage([pageW, pageH]);
        page.drawImage(png, { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h });
        save(new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" }), "document-clear.pdf");
      }
      pushToast("success", "ডকুমেন্ট ডাউনলোড হয়েছে!");
    } catch (err) {
      pushToast("error", (err as Error).message || "ডাউনলোড করা যায়নি। আবার চেষ্টা করুন।");
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast("success", "লেখা কপি হয়েছে!");
    } catch {
      pushToast("error", "কপি করা যায়নি। লেখা সিলেক্ট করে কপি করুন।");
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
          গোপনীয়তা: ছবির লেখা আপনার ব্রাউজারেই পড়া হয় (Tesseract), ফাইল কোথাও পাঠানো হয় না। ব্রাউজারে না হলে তবেই OCR.space-এ পাঠানো হয় — গোপন নথি দেবেন না।
        </p>
        {demo && (
          <p className="mt-1 text-xs text-[#94a3b8]">
            এখন ডেমো কী চলছে (সীমিত ব্যবহার)। নিজের ফ্রি OCR.space কী সার্ভার সেটিংসে
            OCR_SPACE_API_KEY হিসেবে বসালে সীমা বাড়বে।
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
            {fileName ? `${fileName} (${preparedKb} KB পাঠানো হবে)` : "ছবি বা PDF আপলোড করুন (ছবি নিজে থেকে ১ এমবির নিচে কমপ্রেস হবে)"}
          </button>
          {previewUrl && !enhancedUrl && (
            <img src={previewUrl} alt="আপলোড করা ছবি" className="max-h-64 w-full rounded-lg object-contain" />
          )}
          {isImage && (
            <div className="space-y-3 rounded-lg border border-[#263445] bg-[#0b1117] p-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#f8fafc]">
                <Sparkles className="h-4 w-4 text-[#10b981]" /> লেখা স্পষ্ট করুন
                {enhancing && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#94a3b8]" />}
              </h3>
              <p className="text-xs text-[#94a3b8]">
                ঝাপসা বা হালকা লেখা স্পষ্ট করে তারপর OCR হবে। সেটিং বদলালে প্রিভিউ বদলাবে,
                তারপর “আবার লেখা বের করুন” চাপুন।
              </p>
              <button type="button"
                onClick={() => setEnhance(DOCUMENT_ENHANCE_OPTIONS)}
                className="w-full rounded-lg border border-[#10b981]/60 bg-[#10b981]/10 px-3 py-2 text-sm font-semibold text-[#10b981] transition hover:bg-[#10b981]/20">
                ডকুমেন্ট ব্যাকগ্রাউন্ড রিমুভ / লেখা স্পষ্ট
              </button>
              <p className="text-xs text-[#94a3b8]">
                সনদ, ফর্ম, নোটিশের রঙিন/ছায়া পড়া ব্যাকগ্রাউন্ড সাদা করে লেখা কালো ও স্পষ্ট করে।
                নিচে JPG, PNG বা PDF ডাউনলোড করা যাবে।
              </p>
              {previewUrl && enhancedUrl && (
                <div className="grid grid-cols-2 gap-2">
                  <figure>
                    <img src={previewUrl} alt="আগের ছবি" className="max-h-48 w-full rounded-lg object-contain" />
                    <figcaption className="mt-1 text-center text-xs text-[#94a3b8]">আগে</figcaption>
                  </figure>
                  <figure>
                    <img src={enhancedUrl} alt="স্পষ্ট করা ছবি" className="max-h-48 w-full rounded-lg object-contain" />
                    <figcaption className="mt-1 text-center text-xs text-[#10b981]">স্পষ্ট করার পর</figcaption>
                  </figure>
                </div>
              )}
              <div className="flex flex-wrap gap-4 text-sm text-[#cbd5e1]">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={enhance.auto}
                    onChange={(e) => setEnhance({ ...enhance, auto: e.target.checked })} />
                  অটো স্পষ্ট (Auto)
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={enhance.upscale2x}
                    onChange={(e) => setEnhance({ ...enhance, upscale2x: e.target.checked })} />
                  ২ গুণ বড় করুন (2x)
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([
                  ["color", "রঙিন"],
                  ["grayscale", "সাদা-কালো ধূসর"],
                  ["binarize", "পুরো সাদা-কালো"]
                ] as Array<[OcrEnhanceMode, string]>).map(([mode, label]) => (
                  <button key={mode} type="button"
                    onClick={() => setEnhance({ ...enhance, mode })}
                    className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                      enhance.mode === mode
                        ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                        : "border-[#263445] text-[#cbd5e1] hover:border-[#10b981]/50"
                    }`}>
                    {label}
                  </button>
                ))}
              </div>
              {([
                ["sharpen", "শার্পনেস (ধার স্পষ্ট)", 0, 100],
                ["contrast", "কনট্রাস্ট", -50, 100],
                ["brightness", "উজ্জ্বলতা", -50, 50]
              ] as Array<[keyof OcrEnhanceOptions, string, number, number]>).map(([key, label, min, max]) => (
                <label key={key} className="block text-xs text-[#94a3b8]">
                  <span className="flex justify-between">
                    <span>{label}</span>
                    <span className="text-[#cbd5e1]">{String(enhance[key])}</span>
                  </span>
                  <input type="range" min={min} max={max} value={Number(enhance[key])}
                    onChange={(e) => setEnhance({ ...enhance, [key]: Number(e.target.value) })}
                    className="w-full accent-[#10b981]" />
                </label>
              ))}
              <div className="flex flex-wrap gap-2">
                {(["jpg", "png", "pdf"] as const).map((format) => (
                  <button key={format} type="button" disabled={!enhancedUrl || enhancing}
                    onClick={() => void downloadEnhanced(format)}
                    className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 disabled:opacity-50">
                    <Download className="h-4 w-4" /> {format.toUpperCase()} ডাউনলোড
                  </button>
                ))}
              </div>
              <button type="button"
                onClick={() => setEnhance(DEFAULT_OCR_ENHANCE)}
                className="text-xs font-medium text-[#94a3b8] underline-offset-2 transition hover:text-[#10b981] hover:underline">
                ডিফল্ট সেটিংয়ে ফিরুন
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-[#94a3b8]">
              ভাষা
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as "ben" | "eng")}
                className="mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-2 py-2 text-sm text-[#f8fafc]"
              >
                <option value="ben">বাংলা + English</option>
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
                <option value={1}>Engine 1 (OCR.space ফলব্যাক)</option>
                <option value={2}>Engine 2</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-[#cbd5e1]">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} />
              ছোট লেখা বড় করে পড়ুন (Scale)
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
            {busy ? "লেখা পড়া হচ্ছে..." : text ? "আবার লেখা বের করুন" : "লেখা বের করুন"}
          </button>
          {busy && <p className="text-center text-xs text-[#94a3b8]">{progress || "একটু অপেক্ষা করুন, সাধারণত কয়েক সেকেন্ড লাগে।"}</p>}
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
