import { useEffect, useRef, useState } from "react";
import { Coins, Download, Eraser, Loader2, RotateCcw, Undo2, Upload } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { compressForAiUpload, refreshAiBalance, runAiPhotoJob } from "@/services/aiPhotoJob";
import { localInpaint } from "@/services/localInpaint";

export default function CleanupModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const credits = useWorkspaceStore((s) => s.credits);
  const setCreditsAndTx = useWorkspaceStore((s) => s.setCreditsAndTx);
  const [sourceUrl, setSourceUrl] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [brushSize, setBrushSize] = useState(48);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [cost, setCost] = useState(2);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const imgRef = useRef<HTMLImageElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const paintingRef = useRef(false);
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const keyRef = useRef("");

  useEffect(() => {
    let alive = true;
    fetch("/api/hub/ai-photo/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (typeof d.costs?.cleanup === "number") setCost(d.costs.cleanup);
        if (typeof d.configured === "boolean") setAiConfigured(d.configured);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setError("শুধু JPG, PNG অথবা WebP ছবি দেওয়া যাবে।");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError("ছবিটি ১২ এমবির বেশি। ছোট ছবি দিন।");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSourceUrl(String(reader.result || ""));
      setResultUrl("");
      setUndoStack([]);
      setError("");
      keyRef.current = "";
    };
    reader.readAsDataURL(file);
  };

  const syncMaskSize = () => {
    const img = imgRef.current;
    const canvas = maskRef.current;
    if (!img || !canvas) return;
    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
    }
  };

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = maskRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      scale: canvas.width / rect.width
    };
  };

  const paint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = maskRef.current;
    const p = pos(e);
    if (!canvas || !p) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = "rgba(239,68,68,0.65)";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brushSize * p.scale;
    ctx.beginPath();
    const last = lastRef.current ?? p;
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastRef.current = p;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    syncMaskSize();
    const canvas = maskRef.current;
    if (!canvas) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setUndoStack((prev) => [...prev.slice(-14), canvas.toDataURL("image/png")]);
    paintingRef.current = true;
    lastRef.current = null;
    paint(e);
  };

  const undo = () => {
    const prev = undoStack[undoStack.length - 1];
    const canvas = maskRef.current;
    if (!prev || !canvas) return;
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d")?.drawImage(img, 0, 0);
    };
    img.src = prev;
    setUndoStack((s) => s.slice(0, -1));
  };

  const clearMask = () => {
    const canvas = maskRef.current;
    if (!canvas) return;
    setUndoStack((prev) => [...prev.slice(-14), canvas.toDataURL("image/png")]);
    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  };

  /** Black/white mask data URL + whether anything was painted. */
  const buildMask = (): { maskUrl: string; painted: boolean } => {
    const canvas = maskRef.current;
    if (!canvas) return { maskUrl: "", painted: false };
    const ctx = canvas.getContext("2d");
    if (!ctx) return { maskUrl: "", painted: false };
    const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext("2d");
    if (!octx) return { maskUrl: "", painted: false };
    const img = octx.createImageData(canvas.width, canvas.height);
    let painted = false;
    for (let i = 0; i < canvas.width * canvas.height; i += 1) {
      const on = src.data[i * 4 + 3] > 10;
      if (on) painted = true;
      const v = on ? 255 : 0;
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    return { maskUrl: out.toDataURL("image/png"), painted };
  };

  const runAiCleanup = async () => {
    const { maskUrl, painted } = buildMask();
    if (!sourceUrl || !painted) {
      pushToast("warning", "প্রথমে ছবি আপলোড করে মুছার জায়গাটা ব্রাশ দিয়ে রঙ করুন।");
      return;
    }
    if (aiConfigured === false) {
      pushToast("warning", "Gemini API key বসানো হয়নি। AI Studio-র Secrets-এ GEMINI_API_KEY বসালে AI মোছা চালু হবে। কয়েন কাটা হয়নি।");
      return;
    }
    if (credits < cost) {
      pushToast("warning", `পর্যাপ্ত AI কয়েন নেই (প্রয়োজন: ${cost}, বর্তমান: ${credits})। ফ্রি লোকাল মোছা ব্যবহার করুন।`);
      return;
    }
    setBusy(true);
    setError("");
    setStatus("AI দিয়ে মুছা হচ্ছে... একটু অপেক্ষা করুন।");
    if (!keyRef.current) keyRef.current = `cleanup_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const [uploadImage, uploadMask] = await Promise.all([
        compressForAiUpload(sourceUrl),
        compressForAiUpload(maskUrl)
      ]);
      const data = await runAiPhotoJob({
        body: { mode: "cleanup", idempotencyKey: keyRef.current, imageDataUrl: uploadImage, maskDataUrl: uploadMask },
        onStatus: setStatus,
        onBalance: (balance, transactions) => setCreditsAndTx(balance, transactions)
      });
      if (!data.imageDataUrl) throw new Error(data.error || "মুছা সফল হয়নি।");
      keyRef.current = "";
      setResultUrl(data.imageDataUrl);
      setStatus("মুছা সম্পন্ন হয়েছে!");
      pushToast("success", "AI দিয়ে মুছা সম্পন্ন হয়েছে!");
    } catch (err) {
      const msg = (err as Error).message || "সার্ভারের সাথে সংযোগ করা যায়নি।";
      setStatus("");
      setError(msg);
      pushToast("error", msg);
    } finally {
      void refreshAiBalance((balance, transactions) => setCreditsAndTx(balance, transactions));
      setBusy(false);
    }
  };

  const runLocalCleanup = async () => {
    const { painted } = buildMask();
    const img = imgRef.current;
    const canvas = maskRef.current;
    if (!sourceUrl || !painted || !img || !canvas) {
      pushToast("warning", "প্রথমে ছবি আপলোড করে মুছার জায়গাটা ব্রাশ দিয়ে রঙ করুন।");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("ফ্রি লোকাল মোছা হচ্ছে...");
    try {
      await new Promise((r) => window.setTimeout(r, 30));
      const maxEdge = 1024;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const work = document.createElement("canvas");
      work.width = w;
      work.height = h;
      const wctx = work.getContext("2d");
      if (!wctx) throw new Error("ছবি প্রসেস করা যায়নি।");
      wctx.drawImage(img, 0, 0, w, h);
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = w;
      maskCanvas.height = h;
      maskCanvas.getContext("2d")?.drawImage(canvas, 0, 0, w, h);
      const maskData = maskCanvas.getContext("2d")?.getImageData(0, 0, w, h);
      if (!maskData) throw new Error("মাস্ক পড়া যায়নি।");
      const mask = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i += 1) mask[i] = maskData.data[i * 4 + 3] > 10 ? 1 : 0;
      const filled = localInpaint(wctx.getImageData(0, 0, w, h), mask);
      wctx.putImageData(filled, 0, 0);
      setResultUrl(work.toDataURL("image/png"));
      setStatus("ফ্রি লোকাল মোছা সম্পন্ন (আনুমানিক ফিল)। ভালো ফলের জন্য AI মোছা ব্যবহার করুন।");
      pushToast("success", "ফ্রি লোকাল মোছা সম্পন্ন!");
    } catch (err) {
      const msg = (err as Error).message || "মুছা যায়নি।";
      setError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const download = (format: "png" | "jpeg") => {
    if (!resultUrl) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      if (format === "jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0);
      const a = document.createElement("a");
      a.href = canvas.toDataURL(`image/${format}`, 0.92);
      a.download = `cleanup.${format === "jpeg" ? "jpg" : "png"}`;
      a.click();
    };
    img.src = resultUrl;
  };

  const btnCls = "flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50 disabled:opacity-50";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <Eraser className="h-6 w-6 text-[#10b981]" /> Cleanup — ছবি থেকে মুছুন
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          Cleanup-র কাজ: ছবি থেকে অপ্রয়োজনীয় জিনিস, মানুষ বা লেখা মুছে পেছনের অংশ স্বাভাবিকভাবে ভরে দেওয়া।
          মুছার জায়গাটা ব্রাশ দিয়ে লাল রঙ করুন, তারপর AI দিয়ে মুছুন।
        </p>
        <p className="mt-1 text-xs text-[#f59e0b]">
          গোপনীয়তা: AI মোছায় ছবি সার্ভারের AI-তে পাঠানো হয়। ফ্রি লোকাল মোছা ব্রাউজারেই হয়, ছবি কোথাও যায় না।
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#334155] px-4 py-4 text-sm text-[#cbd5e1] hover:border-[#10b981]/60">
            <Upload className="h-5 w-5 text-[#10b981]" /> ছবি আপলোড করুন
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          {sourceUrl ? (
            <div className="relative overflow-hidden rounded-lg">
              <img ref={imgRef} src={sourceUrl} alt="আসল ছবি" className="w-full" onLoad={syncMaskSize} />
              <canvas
                ref={maskRef}
                className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
                onPointerDown={onDown}
                onPointerMove={(e) => { if (paintingRef.current) paint(e); }}
                onPointerUp={() => { paintingRef.current = false; lastRef.current = null; }}
                onPointerCancel={() => { paintingRef.current = false; lastRef.current = null; }}
              />
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-[#94a3b8]">ছবি আপলোড করলে এখানে ব্রাশ দিয়ে মুছার জায়গা চিহ্নিত করতে পারবেন।</p>
          )}
          <label className="block text-xs text-[#94a3b8]">
            ব্রাশের মাপ: {brushSize}
            <input type="range" min={8} max={160} value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))} className="mt-1 w-full" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={undoStack.length === 0} onClick={undo} className={btnCls}>
              <Undo2 className="h-4 w-4" /> আনডু
            </button>
            <button type="button" disabled={!sourceUrl} onClick={clearMask} className={btnCls}>
              <RotateCcw className="h-4 w-4" /> মাস্ক মুছুন
            </button>
          </div>
          {error && <p className="rounded-lg bg-[#7f1d1d]/40 px-3 py-2 text-sm text-[#fca5a5]">{error}</p>}
          {status && <p className="text-sm text-[#6ee7b7]">{status}</p>}
          {aiConfigured === false && (
            <p className="rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs leading-relaxed text-[#fde68a]">
              Gemini API key বসানো হয়নি — তাই AI মোছা এখন বন্ধ, কয়েনও কাটবে না। চালু করতে Google AI Studio-তে এই অ্যাপের Secrets / Environment variables-এ <span className="font-mono font-semibold">GEMINI_API_KEY</span> নামে Gemini API key বসিয়ে অ্যাপ রিস্টার্ট করুন। ততক্ষণ ফ্রি লোকাল মোছা ব্যবহার করুন।
            </p>
          )}
          <button type="button" disabled={!sourceUrl || busy || aiConfigured === false} onClick={() => void runAiCleanup()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-sm font-semibold text-[#0b1117] hover:bg-[#059669] disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
            AI দিয়ে মুছুন ({cost} AI Coin) · ব্যাল্যান্স {credits}
          </button>
          <button type="button" disabled={!sourceUrl || busy} onClick={() => void runLocalCleanup()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#263445] px-4 py-2.5 text-sm font-medium text-[#cbd5e1] hover:border-[#10b981]/50 disabled:opacity-50">
            <Eraser className="h-4 w-4" /> ফ্রি লোকাল মোছা (আনুমানিক)
          </button>
          <p className="text-xs text-[#94a3b8]">AI মোছা ব্যর্থ হলে কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হবে।</p>
        </div>

        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <h2 className="text-sm font-semibold text-[#f8fafc]">আগে / পরে</h2>
          {resultUrl ? (
            <img src={resultUrl} alt="মুছার পরের ছবি" className="w-full rounded-lg" />
          ) : sourceUrl ? (
            <img src={sourceUrl} alt="আসল ছবি" className="w-full rounded-lg opacity-80" />
          ) : (
            <p className="py-16 text-center text-sm text-[#94a3b8]">মুছা ছবি এখানে দেখা যাবে।</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!resultUrl} onClick={() => download("png")} className={btnCls}>
              <Download className="h-4 w-4" /> PNG ডাউনলোড
            </button>
            <button type="button" disabled={!resultUrl} onClick={() => download("jpeg")} className={btnCls}>
              <Download className="h-4 w-4" /> JPG ডাউনলোড
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
