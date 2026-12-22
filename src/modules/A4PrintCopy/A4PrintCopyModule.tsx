import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileImage, Printer, RotateCcw, Upload } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { loadImage, printCanvasExactSize, readFileAsDataUrl, validateImageFile } from "@/services/canvasService";
import { clampCopies, computeA4Layout, imageRectInCell, type A4Orientation, type A4SizeMode } from "@/services/a4PrintCore";

const DPI = 300;
const mmPx = (mm: number) => Math.round((mm / 25.4) * DPI);
const bn = (n: number) => n.toLocaleString("bn-BD");

const SIZE_MODES: { id: A4SizeMode; label: string; help: string }[] = [
  { id: "fit", label: "পুরো ছবি দেখা যাবে", help: "ছবি কাটা পড়বে না, জায়গা অনুযায়ী ছোট-বড় হবে" },
  { id: "fill", label: "জায়গা ভরে যাবে", help: "ধার থেকে কিছুটা কাটা পড়তে পারে" },
  { id: "actual", label: "আসল মাপে", help: "নিচে দেওয়া প্রস্থ অনুযায়ী ছাপা হবে" }
];

export default function A4PrintCopyModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [copies, setCopies] = useState(1);
  const [orientation, setOrientation] = useState<A4Orientation>("portrait");
  const [mode, setMode] = useState<A4SizeMode>("fit");
  const [marginMm, setMarginMm] = useState(10);
  const [gapMm, setGapMm] = useState(5);
  const [actualWidthMm, setActualWidthMm] = useState(100);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const aspect = img ? img.naturalWidth / Math.max(1, img.naturalHeight) : 1;
  const layout = useMemo(
    () => computeA4Layout({ copies, orientation, marginMm, gapMm, imageAspect: aspect }),
    [copies, orientation, marginMm, gapMm, aspect]
  );

  const compose = useCallback((): HTMLCanvasElement | null => {
    if (!img) return null;
    const canvas = document.createElement("canvas");
    canvas.width = mmPx(layout.pageW);
    canvas.height = mmPx(layout.pageH);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const cell of layout.cells) {
      const r = imageRectInCell(cell, aspect, mode, actualWidthMm);
      if (mode === "fill") {
        // centre-crop source to cell aspect
        const cellAspect = cell.w / cell.h;
        let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
        if (aspect > cellAspect) { sw = sh * cellAspect; sx = (img.naturalWidth - sw) / 2; }
        else { sh = sw / cellAspect; sy = (img.naturalHeight - sh) / 2; }
        ctx.drawImage(img, sx, sy, sw, sh, mmPx(r.x), mmPx(r.y), mmPx(r.w), mmPx(r.h));
      } else {
        ctx.drawImage(img, mmPx(r.x), mmPx(r.y), mmPx(r.w), mmPx(r.h));
      }
    }
    return canvas;
  }, [img, layout, aspect, mode, actualWidthMm]);

  useEffect(() => {
    const canvas = compose();
    canvasRef.current = canvas;
    setPreviewUrl(canvas ? canvas.toDataURL("image/jpeg", 0.85) : "");
  }, [compose]);

  const onFile = async (file: File | undefined) => {
    setError("");
    if (!file) return;
    if (file.type === "application/pdf") {
      setError("PDF সরাসরি বসানো যায় না — PDF-এর পেজের ছবি (JPG/PNG) দিন, অথবা “ছবি থেকে PDF” টুল ব্যবহার করুন।");
      return;
    }
    const v = validateImageFile(file);
    if (!v.ok) { setError(v.error); return; }
    try {
      const url = await readFileAsDataUrl(file);
      const loaded = await loadImage(url);
      setImg(loaded);
      setFileName(file.name);
      setActualWidthMm(Math.min(190, Math.max(20, Math.round((loaded.naturalWidth / DPI) * 25.4))));
      // wide image -> landscape by default
      setOrientation(loaded.naturalWidth > loaded.naturalHeight ? "landscape" : "portrait");
      pushToast("success", "ছবি বসেছে — এখন কপি আর মাপ ঠিক করুন।");
    } catch {
      setError("ছবিটি পড়া যায়নি। অন্য JPG/PNG ছবি দিন।");
    }
  };

  const needImage = () => {
    if (img) return false;
    setError("আগে ধাপ ১-এ ছবি বা ডকুমেন্টের ছবি আপলোড করুন।");
    return true;
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const onPrint = async () => {
    if (needImage()) return;
    const canvas = canvasRef.current || compose();
    if (!canvas) return;
    setBusy(true);
    try {
      await printCanvasExactSize(canvas,
        { widthMm: layout.pageW, heightMm: layout.pageH },
        { widthMm: layout.pageW, heightMm: layout.pageH });
    } catch (e) {
      pushToast("error", e instanceof Error ? e.message : "প্রিন্ট করা যায়নি। PDF ডাউনলোড করে প্রিন্ট করুন।");
    } finally { setBusy(false); }
  };

  const onPdf = async () => {
    if (needImage()) return;
    const canvas = canvasRef.current || compose();
    if (!canvas) return;
    setBusy(true);
    try {
      const jpg = canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
      const bytes = Uint8Array.from(atob(jpg), (c) => c.charCodeAt(0));
      const doc = await PDFDocument.create();
      const embedded = await doc.embedJpg(bytes);
      const page = doc.addPage([(layout.pageW / 25.4) * 72, (layout.pageH / 25.4) * 72]);
      page.drawImage(embedded, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      const out = await doc.save();
      download(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "a4-print-copy.pdf");
      pushToast("success", "A4 PDF ডাউনলোড হয়েছে।");
    } catch {
      pushToast("error", "PDF তৈরি করা যায়নি। JPG ডাউনলোড করে দেখুন।");
    } finally { setBusy(false); }
  };

  const onJpg = () => {
    if (needImage()) return;
    const canvas = canvasRef.current || compose();
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) { download(blob, "a4-print-copy.jpg"); pushToast("success", "A4 JPG ডাউনলোড হয়েছে।"); }
    }, "image/jpeg", 0.92);
  };

  const reset = () => {
    setImg(null); setFileName(""); setError(""); setCopies(1);
    setOrientation("portrait"); setMode("fit"); setMarginMm(10); setGapMm(5);
    if (fileRef.current) fileRef.current.value = "";
  };

  const stepTitle = "text-sm font-semibold text-[#f8fafc]";
  const card = "rounded-2xl border border-[#263445] bg-[#17212d] p-4 sm:p-5 space-y-3";
  const chip = (active: boolean) =>
    `rounded-lg border px-3 py-2 text-xs font-medium transition ${active
      ? "border-[#10b981] bg-[#10b981]/15 text-[#f8fafc]"
      : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#10b981]/50"}`;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#f8fafc] sm:text-2xl">A4 প্রিন্ট কপি</h1>
        <p className="mt-1 text-xs text-[#94a3b8] sm:text-sm">
          কাজ: একটা ছবি বা ডকুমেন্টের স্ক্যান/ছবি A4 পেজে সাজিয়ে প্রিন্ট করা — এক পেজে ১ থেকে ১২ কপি পর্যন্ত।
          যেমন সনদ, আবেদনপত্রের ছবি, নোটিশ বা যেকোনো কাগজের ছবি। ছবি ব্রাউজারেই থাকে, সার্ভারে যায় না।
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-5">
          {/* Step 1 */}
          <section className={card}>
            <h2 className={stepTitle}>ধাপ ১ — ছবি / ডকুমেন্ট আপলোড করুন</h2>
            <button type="button" onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-[#334155] bg-[#111827] px-4 py-6 text-center hover:border-[#10b981]/60">
              <Upload className="h-6 w-6 text-[#10b981]" />
              <span className="text-sm font-medium text-[#f8fafc]">{img ? "অন্য ছবি বাছুন" : "ছবি বাছুন (JPG / PNG / WebP)"}</span>
              <span className="text-[11px] text-[#94a3b8]">সর্বোচ্চ ১২ এমবি · মোবাইলে ক্যামেরা দিয়েও তোলা যাবে</span>
            </button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => void onFile(e.target.files?.[0])} />
            {fileName && img && (
              <p className="flex items-center gap-2 break-all text-xs text-[#cbd5e1]">
                <FileImage className="h-4 w-4 shrink-0 text-[#10b981]" />
                {fileName} · {bn(img.naturalWidth)}×{bn(img.naturalHeight)} পিক্সেল
              </p>
            )}
            {error && <p role="alert" className="rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 text-xs text-[#fca5a5]">{error}</p>}
          </section>

          {/* Step 2 */}
          <section className={card}>
            <h2 className={stepTitle}>ধাপ ২ — কপি, মাপ ও পেজ ঠিক করুন</h2>
            <div>
              <label className="mb-1.5 block text-xs text-[#cbd5e1]">এক A4 পেজে কয় কপি? <strong className="text-[#f8fafc]">{bn(copies)} কপি</strong>
                <span className="text-[#94a3b8]"> ({bn(layout.cols)} কলাম × {bn(layout.rows)} সারি)</span></label>
              <div className="flex items-center gap-2">
                <button type="button" className={chip(false)} onClick={() => setCopies(clampCopies(copies - 1))} aria-label="কপি কমান">−</button>
                <input type="range" min={1} max={12} value={copies} className="min-w-0 flex-1 accent-[#10b981]"
                  onChange={(e) => setCopies(clampCopies(Number(e.target.value)))} aria-label="কপির সংখ্যা" />
                <button type="button" className={chip(false)} onClick={() => setCopies(clampCopies(copies + 1))} aria-label="কপি বাড়ান">+</button>
              </div>
            </div>
            <div>
              <span className="mb-1.5 block text-xs text-[#cbd5e1]">ছবির মাপ</span>
              <div className="flex flex-wrap gap-2">
                {SIZE_MODES.map((m) => (
                  <button key={m.id} type="button" className={chip(mode === m.id)} onClick={() => setMode(m.id)}>{m.label}</button>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-[#94a3b8]">{SIZE_MODES.find((m) => m.id === mode)?.help}</p>
              {mode === "actual" && (
                <label className="mt-2 flex items-center gap-2 text-xs text-[#cbd5e1]">প্রস্থ (মিলিমিটার)
                  <input type="number" min={20} max={280} value={actualWidthMm}
                    onChange={(e) => setActualWidthMm(Math.min(280, Math.max(20, Number(e.target.value) || 20)))}
                    className="h-9 w-24 rounded-lg border border-[#263445] bg-[#111827] px-2 text-sm text-[#f8fafc]" />
                </label>
              )}
            </div>
            <div>
              <span className="mb-1.5 block text-xs text-[#cbd5e1]">পেজের দিক</span>
              <div className="flex gap-2">
                <button type="button" className={chip(orientation === "portrait")} onClick={() => setOrientation("portrait")}>লম্বা (Portrait)</button>
                <button type="button" className={chip(orientation === "landscape")} onClick={() => setOrientation("landscape")}>আড়াআড়ি (Landscape)</button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs text-[#cbd5e1]">চারপাশের ফাঁক (মার্জিন): {bn(marginMm)} মিমি
                <input type="range" min={0} max={25} value={marginMm} className="mt-1 w-full accent-[#10b981]"
                  onChange={(e) => setMarginMm(Number(e.target.value))} />
              </label>
              <label className="block text-xs text-[#cbd5e1]">কপির মাঝের ফাঁক: {bn(gapMm)} মিমি
                <input type="range" min={0} max={15} value={gapMm} className="mt-1 w-full accent-[#10b981]"
                  onChange={(e) => setGapMm(Number(e.target.value))} />
              </label>
            </div>
          </section>

          {/* Step 3 */}
          <section className={card}>
            <h2 className={stepTitle}>ধাপ ৩ — প্রিন্ট বা ডাউনলোড করুন</h2>
            <p className="text-[11px] text-[#94a3b8]">ডান পাশের প্রিভিউটাই হুবহু ছাপা হবে। প্রিন্টের সময় কাগজের মাপ A4 রাখুন, “Actual size / ১০০%” বেছে নিন।</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void onPrint()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#10b981] px-4 text-sm font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white disabled:opacity-50">
                <Printer className="h-4 w-4" /> প্রিন্ট করুন
              </button>
              <button type="button" disabled={busy} onClick={() => void onPdf()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-4 text-sm font-medium text-[#f8fafc] hover:border-[#10b981]/50 disabled:opacity-50">
                <Download className="h-4 w-4 text-[#10b981]" /> PDF ডাউনলোড
              </button>
              <button type="button" disabled={busy} onClick={onJpg}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-4 text-sm font-medium text-[#f8fafc] hover:border-[#10b981]/50 disabled:opacity-50">
                <Download className="h-4 w-4 text-[#10b981]" /> JPG ডাউনলোড
              </button>
              <button type="button" onClick={reset}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#cbd5e1] hover:border-[#ef4444]/50">
                <RotateCcw className="h-4 w-4" /> রিসেট
              </button>
            </div>
          </section>
        </div>

        {/* Live A4 preview */}
        <div className="min-w-0 lg:col-span-7">
          <div className="rounded-2xl border border-[#263445] bg-[#111827] p-3 sm:p-4">
            <p className="mb-2 text-xs text-[#94a3b8]">
              A4 পেজ প্রিভিউ — {orientation === "portrait" ? "লম্বা" : "আড়াআড়ি"} · {bn(copies)} কপি · ঠিক এভাবেই ছাপা হবে
            </p>
            {previewUrl ? (
              <img src={previewUrl} alt="A4 পেজ প্রিভিউ" className="mx-auto w-full max-w-[640px] rounded bg-white shadow-2xl" />
            ) : (
              <div className="mx-auto flex w-full max-w-[640px] items-center justify-center rounded bg-white px-6 text-center text-sm text-[#64748b]"
                style={{ aspectRatio: orientation === "portrait" ? "210/297" : "297/210" }}>
                ধাপ ১-এ ছবি আপলোড করলেই এখানে A4 পেজের প্রিভিউ দেখা যাবে।
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
