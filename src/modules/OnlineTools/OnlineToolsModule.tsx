import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileUp, QrCode, RefreshCw, Scissors, Search, Star, Trash2, X } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import QRCode from "qrcode";
import { TOOL_ITEMS } from "@/data/tools";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ToolIcon } from "@/components/Icon";
import {
  loadImage,
  readFileAsDataUrl,
  triggerBlobDownload,
  triggerDownload
} from "@/services/canvasService";
import type { ToolCategory, ToolItem } from "@/types";

const CATEGORIES: ("সকল" | ToolCategory)[] = [
  "সকল",
  "ফটো ও প্রিন্ট",
  "ডকুমেন্ট ও ফরম",
  "আবেদন সহায়ক",
  "PDF ও ফাইল",
  "ইউটিলিটি"
];

function UtilityModal({
  actionType,
  onClose
}: {
  actionType: string;
  onClose: () => void;
}) {
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  // Image Compressor / Resizer / Converter
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [imgMeta, setImgMeta] = useState<{ w: number; h: number; size: number; name: string } | null>(null);
  const [quality, setQuality] = useState(72);
  const [outFormat, setOutFormat] = useState<"image/jpeg" | "image/png" | "image/webp">("image/jpeg");
  const [targetW, setTargetW] = useState(300);
  const [targetH, setTargetH] = useState(300);
  const [keepRatio, setKeepRatio] = useState(true);
  const [processedUrl, setProcessedUrl] = useState<string | null>(null);
  const [processedBytes, setProcessedBytes] = useState<number>(0);

  // QR Code
  const [qrText, setQrText] = useState("https://bangladesh.gov.bd");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Signature Maker
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [sigColor, setSigColor] = useState("#0f172a");

  // PDF Tools
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [imgPdfFiles, setImgPdfFiles] = useState<File[]>([]);
  const [pdfInfo, setPdfInfo] = useState<{ name: string; pages: number; sizeKb: number } | null>(null);
  const [splitRange, setSplitRange] = useState("1");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (actionType === "utility-qr" && qrText.trim()) {
      void QRCode.toDataURL(qrText.trim(), { width: 512, margin: 2 })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(null));
    }
  }, [actionType, qrText]);

  const handleImagePick = async (file?: File) => {
    if (!file) return;
    try {
      const url = await readFileAsDataUrl(file);
      const img = await loadImage(url);
      setImgSrc(url);
      setImgMeta({ w: img.width, h: img.height, size: file.size, name: file.name });
      setTargetW(img.width);
      setTargetH(img.height);
      setProcessedUrl(null);
      setProcessedBytes(0);
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const runImageProcess = async () => {
    if (!imgSrc || !imgMeta) return;
    try {
      const img = await loadImage(imgSrc);
      const w = actionType === "utility-resize" ? Math.max(16, Math.min(4000, targetW)) : img.width;
      const h = actionType === "utility-resize" ? Math.max(16, Math.min(4000, targetH)) : img.height;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      if (outFormat === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      const mime = actionType === "utility-compress" ? "image/jpeg" : outFormat;
      const dataUrl = c.toDataURL(mime, quality / 100);
      const approxBytes = Math.round(((dataUrl.split(",")[1]?.length || 0) * 3) / 4);
      setProcessedUrl(dataUrl);
      setProcessedBytes(approxBytes);
      pushToast("success", "ছবিটি সফলভাবে প্রক্রিয়াজাত হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handleSigPointer = (e: React.PointerEvent<HTMLCanvasElement>, phase: "down" | "move" | "up") => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    if (phase === "down") {
      drawingRef.current = true;
      ctx.strokeStyle = sigColor;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (phase === "move" && drawingRef.current) {
      ctx.lineTo(x, y);
      ctx.stroke();
    } else {
      drawingRef.current = false;
    }
  };

  const clearSignature = () => {
    const c = sigCanvasRef.current;
    if (!c) return;
    c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
  };

  const exportSignature = (width: number, height: number) => {
    const src = sigCanvasRef.current;
    if (!src) return;
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(src, 0, 0, width, height);
    triggerDownload(out.toDataURL("image/png"), `signature-${width}x${height}.png`);
    pushToast("success", `স্বাক্ষর (${width}×${height}) ডাউনলোড হয়েছে।`);
  };

  const handlePdfFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!list.length) {
      pushToast("error", "অনুগ্রহ করে শুধুমাত্র PDF ফাইল নির্বাচন করুন।");
      return;
    }
    setPdfFiles(list);
    if (list.length >= 1) {
      try {
        const bytes = await list[0].arrayBuffer();
        const doc = await PDFDocument.load(bytes);
        setPdfInfo({
          name: list[0].name,
          pages: doc.getPageCount(),
          sizeKb: Math.round(list[0].size / 1024)
        });
      } catch {
        pushToast("error", "PDF ফাইলটি পড়া যায়নি (পাসওয়ার্ড দেওয়া বা ক্ষতিগ্রস্ত হতে পারে)।");
      }
    }
  };

  const runPdfMerge = async () => {
    if (pdfFiles.length < 2) {
      pushToast("warning", "জোড়া লাগাতে অন্তত ২টি PDF ফাইল দিন।");
      return;
    }
    setBusy(true);
    try {
      const merged = await PDFDocument.create();
      for (const file of pdfFiles) {
        const buf = await file.arrayBuffer();
        const doc = await PDFDocument.load(buf);
        const pages = await merged.copyPages(doc, doc.getPageIndices());
        pages.forEach((p) => merged.addPage(p));
      }
      const out = await merged.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "merged-sera-hub.pdf");
      pushToast("success", `${pdfFiles.length}টি PDF সফলভাবে মার্জ হয়েছে।`);
    } catch {
      pushToast("error", "PDF মার্জ করতে সমস্যা হয়েছে।");
    } finally {
      setBusy(false);
    }
  };

  const runPdfSplit = async () => {
    if (!pdfFiles[0] || !pdfInfo) return;
    const indices = splitRange
      .split(",")
      .map((s) => parseInt(s.trim(), 10) - 1)
      .filter((n) => !Number.isNaN(n) && n >= 0 && n < pdfInfo.pages);
    if (!indices.length) {
      pushToast("warning", `সঠিক পৃষ্ঠা নম্বর দিন (১ থেকে ${pdfInfo.pages})।`);
      return;
    }
    setBusy(true);
    try {
      const buf = await pdfFiles[0].arrayBuffer();
      const src = await PDFDocument.load(buf);
      const outDoc = await PDFDocument.create();
      const pages = await outDoc.copyPages(src, indices);
      pages.forEach((p) => outDoc.addPage(p));
      const out = await outDoc.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "split-sera-hub.pdf");
      pushToast("success", `${indices.length}টি পৃষ্ঠা আলাদা PDF হিসেবে ডাউনলোড হয়েছে।`);
    } catch {
      pushToast("error", "PDF আলাদা করতে সমস্যা হয়েছে।");
    } finally {
      setBusy(false);
    }
  };

  const runImageToPdf = async () => {
    if (!imgPdfFiles.length) return;
    setBusy(true);
    try {
      const pdfDoc = await PDFDocument.create();
      const A4_W = 595.28;
      const A4_H = 841.89;
      const MARGIN = 24;

      for (const file of imgPdfFiles) {
        const dataUrl = await readFileAsDataUrl(file);
        const imgEl = await loadImage(dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = imgEl.width;
        canvas.height = imgEl.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(imgEl, 0, 0);
        const jpegUrl = canvas.toDataURL("image/jpeg", 0.92);
        const base64 = jpegUrl.split(",")[1];
        if (!base64) continue;
        const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
        const embedded = await pdfDoc.embedJpg(bytes);

        const landscape = embedded.width > embedded.height;
        const pageW = landscape ? A4_H : A4_W;
        const pageH = landscape ? A4_W : A4_H;
        const maxW = pageW - MARGIN * 2;
        const maxH = pageH - MARGIN * 2;
        const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1);
        const drawW = embedded.width * scale;
        const drawH = embedded.height * scale;

        const page = pdfDoc.addPage([pageW, pageH]);
        page.drawImage(embedded, {
          x: (pageW - drawW) / 2,
          y: (pageH - drawH) / 2,
          width: drawW,
          height: drawH
        });
      }

      const out = await pdfDoc.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "images-sera-hub.pdf");
      pushToast("success", `${imgPdfFiles.length}টি ছবি দিয়ে PDF তৈরি ও ডাউনলোড হয়েছে।`);
    } catch {
      pushToast("error", "ছবি থেকে PDF তৈরি করতে সমস্যা হয়েছে।");
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<string, string> = {
    "utility-compress": "Image Compressor",
    "utility-resize": "Image Resizer",
    "utility-convert": "Image Format Converter",
    "utility-qr": "QR Code Generator",
    "utility-signature": "Signature Maker (৩০০×৮০)",
    "utility-pdf-merge": "PDF Merge (একাধিক ফাইল জোড়া)",
    "utility-pdf-split": "PDF Split (পৃষ্ঠা আলাদা)",
    "utility-pdf-info": "PDF তথ্য ও বিবরণ",
    "utility-img-to-pdf": "ছবি থেকে PDF তৈরি"
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-[#0b1117]/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#263445] bg-[#17212d] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#263445] pb-3">
          <h3 className="text-base font-bold text-[#f8fafc]">{titles[actionType] || "অনলাইন ইউটিলিটি"}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#94a3b8] hover:text-[#f8fafc]"
            aria-label="বন্ধ করুন"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Image Tools */}
        {(actionType === "utility-compress" || actionType === "utility-resize" || actionType === "utility-convert") && (
          <div className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#263445] bg-[#111827] px-4 py-6 text-center transition hover:border-[#10b981]/50">
              <FileUp className="h-6 w-6 text-[#10b981]" />
              <span className="mt-2 text-sm font-medium text-[#f8fafc]">
                {imgMeta ? imgMeta.name : "ছবি আপলোড করুন (JPG, PNG, WebP)"}
              </span>
              {imgMeta && (
                <span className="mt-1 text-xs text-[#94a3b8] tabular-nums">
                  {imgMeta.w}×{imgMeta.h}px • {Math.round(imgMeta.size / 1024)} KB
                </span>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => void handleImagePick(e.target.files?.[0])}
              />
            </label>

            {imgMeta && (
              <>
                {actionType === "utility-resize" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-[#94a3b8]">প্রস্থ (px)</label>
                      <input
                        type="number"
                        value={targetW}
                        onChange={(e) => {
                          const w = Number(e.target.value) || 0;
                          setTargetW(w);
                          if (keepRatio && imgMeta.w) {
                            setTargetH(Math.round((w / imgMeta.w) * imgMeta.h));
                          }
                        }}
                        className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#f8fafc] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#94a3b8]">উচ্চতা (px)</label>
                      <input
                        type="number"
                        value={targetH}
                        onChange={(e) => setTargetH(Number(e.target.value) || 0)}
                        className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#f8fafc] tabular-nums"
                      />
                    </div>
                    <label className="col-span-2 inline-flex items-center gap-2 text-xs text-[#cbd5e1]">
                      <input type="checkbox" checked={keepRatio} onChange={(e) => setKeepRatio(e.target.checked)} />
                      অনুপাত ঠিক রাখুন (Aspect Ratio)
                    </label>
                    <div className="col-span-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setKeepRatio(false);
                          setTargetW(300);
                          setTargetH(300);
                        }}
                        className="rounded border border-[#263445] bg-[#111827] px-2.5 py-1 text-xs text-[#cbd5e1] hover:border-[#10b981]"
                      >
                        টেলিটক ছবি (300×300)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setKeepRatio(false);
                          setTargetW(300);
                          setTargetH(80);
                        }}
                        className="rounded border border-[#263445] bg-[#111827] px-2.5 py-1 text-xs text-[#cbd5e1] hover:border-[#10b981]"
                      >
                        টেলিটক স্বাক্ষর (300×80)
                      </button>
                    </div>
                  </div>
                )}

                {actionType === "utility-convert" && (
                  <div>
                    <label className="mb-1 block text-xs text-[#94a3b8]">আউটপুট ফরম্যাট</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(["image/jpeg", "image/png", "image/webp"] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setOutFormat(fmt)}
                          className={`rounded-lg border py-2 text-xs font-medium uppercase ${
                            outFormat === fmt
                              ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                              : "border-[#263445] bg-[#111827] text-[#94a3b8]"
                          }`}
                        >
                          {fmt.split("/")[1]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div className="mb-1 flex justify-between text-xs text-[#94a3b8]">
                    <span>মান (Quality)</span>
                    <span className="tabular-nums">{quality}%</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full accent-[#10b981]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void runImageProcess()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
                >
                  <RefreshCw className="h-4 w-4" />
                  প্রক্রিয়াজাত করুন
                </button>
              </>
            )}

            {processedUrl && (
              <div className="space-y-3 rounded-xl border border-[#263445] bg-[#111827] p-4">
                <img src={processedUrl} alt="ফলাফল" className="mx-auto max-h-48 rounded-lg border border-[#263445]" />
                <div className="flex items-center justify-between text-xs text-[#94a3b8] tabular-nums">
                  <span>নতুন সাইজ: {Math.round(processedBytes / 1024)} KB</span>
                  <button
                    type="button"
                    onClick={() => {
                      const ext = actionType === "utility-compress" ? "jpg" : outFormat.split("/")[1];
                      triggerDownload(processedUrl, `sera-hub-image.${ext === "jpeg" ? "jpg" : ext}`);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 font-semibold text-[#0b1117]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    ডাউনলোড
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* QR Code */}
        {actionType === "utility-qr" && (
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-xs text-[#94a3b8]">লিংক, ফোন নম্বর বা টেক্সট লিখুন</label>
              <textarea
                rows={3}
                value={qrText}
                onChange={(e) => setQrText(e.target.value)}
                className="w-full rounded-lg border border-[#263445] bg-[#111827] p-3 text-sm text-[#f8fafc] focus:border-[#10b981] focus:outline-none"
              />
            </div>
            {qrDataUrl ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-[#263445] bg-[#111827] p-5">
                <img src={qrDataUrl} alt="QR কোড" className="h-48 w-48 rounded-lg bg-white p-2" />
                <button
                  type="button"
                  onClick={() => triggerDownload(qrDataUrl, "sera-hub-qrcode.png")}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117]"
                >
                  <QrCode className="h-4 w-4" />
                  HD PNG ডাউনলোড করুন
                </button>
              </div>
            ) : (
              <p className="text-center text-xs text-[#94a3b8]">QR তৈরি করতে উপরে যেকোনো লেখা দিন।</p>
            )}
          </div>
        )}

        {/* Signature Maker */}
        {actionType === "utility-signature" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-[#94a3b8]">
              <span>নিচের সাদা বক্সে আঙুল বা মাউস দিয়ে স্বাক্ষর করুন</span>
              <div className="flex items-center gap-2">
                {["#0f172a", "#1d4ed8", "#047857"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSigColor(c)}
                    className={`h-5 w-5 rounded-full border-2 ${sigColor === c ? "border-[#10b981]" : "border-[#263445]"}`}
                    style={{ backgroundColor: c }}
                    aria-label="কালির রঙ"
                  />
                ))}
              </div>
            </div>
            <canvas
              ref={sigCanvasRef}
              width={600}
              height={160}
              onPointerDown={(e) => handleSigPointer(e, "down")}
              onPointerMove={(e) => handleSigPointer(e, "move")}
              onPointerUp={(e) => handleSigPointer(e, "up")}
              onPointerLeave={(e) => handleSigPointer(e, "up")}
              className="w-full touch-none rounded-xl border border-[#263445] bg-white"
            />
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                onClick={clearSignature}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-3 py-2 text-xs text-[#cbd5e1]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                মুছে ফেলুন
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => exportSignature(300, 80)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-2 text-xs font-semibold text-[#0b1117]"
                >
                  <Download className="h-3.5 w-3.5" />
                  300×80 PNG
                </button>
                <button
                  type="button"
                  onClick={() => exportSignature(600, 160)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#1e293b] px-3 py-2 text-xs font-medium text-[#f8fafc]"
                >
                  HD PNG
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Image to PDF */}
        {actionType === "utility-img-to-pdf" && (
          <div className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#263445] bg-[#111827] px-4 py-6 text-center hover:border-[#10b981]/50">
              <FileUp className="h-6 w-6 text-[#10b981]" />
              <span className="mt-2 text-sm font-medium text-[#f8fafc]">
                এক বা একাধিক ছবি (JPG / PNG / WebP) নির্বাচন করুন
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => setImgPdfFiles(e.target.files ? Array.from(e.target.files) : [])}
              />
            </label>

            {imgPdfFiles.length > 0 && (
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-[#263445] bg-[#111827] p-3 text-xs text-[#cbd5e1]">
                {imgPdfFiles.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="flex justify-between py-0.5">
                    <span className="truncate">{i + 1}. {f.name}</span>
                    <span className="shrink-0 text-[#94a3b8] tabular-nums">{Math.round(f.size / 1024)} KB</span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={busy || imgPdfFiles.length === 0}
              onClick={() => void runImageToPdf()}
              className="w-full rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#0b1117] disabled:opacity-50"
            >
              {busy ? "PDF তৈরি হচ্ছে..." : "ছবি থেকে PDF ডাউনলোড করুন"}
            </button>
          </div>
        )}

        {/* PDF Tools */}
        {(actionType === "utility-pdf-merge" || actionType === "utility-pdf-split" || actionType === "utility-pdf-info") && (
          <div className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#263445] bg-[#111827] px-4 py-6 text-center hover:border-[#10b981]/50">
              <FileUp className="h-6 w-6 text-[#10b981]" />
              <span className="mt-2 text-sm font-medium text-[#f8fafc]">
                {actionType === "utility-pdf-merge" ? "একাধিক PDF নির্বাচন করুন" : "একটি PDF নির্বাচন করুন"}
              </span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple={actionType === "utility-pdf-merge"}
                className="sr-only"
                onChange={(e) => void handlePdfFiles(e.target.files)}
              />
            </label>

            {pdfFiles.length > 0 && (
              <div className="rounded-xl border border-[#263445] bg-[#111827] p-3 text-xs text-[#cbd5e1]">
                {pdfFiles.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="flex justify-between py-1">
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-[#94a3b8] tabular-nums">{Math.round(f.size / 1024)} KB</span>
                  </div>
                ))}
                {pdfInfo && (
                  <div className="mt-2 border-t border-[#263445] pt-2 text-[#10b981] tabular-nums">
                    মোট পৃষ্ঠা: {pdfInfo.pages} টি
                  </div>
                )}
              </div>
            )}

            {actionType === "utility-pdf-merge" && (
              <button
                type="button"
                disabled={busy || pdfFiles.length < 2}
                onClick={() => void runPdfMerge()}
                className="w-full rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#0b1117] disabled:opacity-50"
              >
                {busy ? "প্রসেসিং..." : "PDF মার্জ ও ডাউনলোড করুন"}
              </button>
            )}

            {actionType === "utility-pdf-split" && pdfInfo && (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs text-[#94a3b8]">
                    কোন পৃষ্ঠাগুলো আলাদা করবেন? (যেমন: 1,3,5)
                  </label>
                  <input
                    type="text"
                    value={splitRange}
                    onChange={(e) => setSplitRange(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#f8fafc] font-mono"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runPdfSplit()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#0b1117] disabled:opacity-50"
                >
                  <Scissors className="h-4 w-4" />
                  {busy ? "প্রসেসিং..." : "আলাদা PDF ডাউনলোড করুন"}
                </button>
              </div>
            )}

            {actionType === "utility-pdf-info" && (
              <p className="text-xs leading-relaxed text-[#94a3b8]">
                দ্রষ্টব্য: আপনার ফাইল ব্রাউজারেই নিরাপদে প্রসেস হয়, কোনো সার্ভারে আপলোড করা হয় না।
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function OnlineToolsModule() {
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const openDocTemplate = useWorkspaceStore((s) => s.openDocTemplate);
  const activeUtilityTool = useWorkspaceStore((s) => s.activeUtilityTool);
  const openUtilityTool = useWorkspaceStore((s) => s.openUtilityTool);
  const favoriteToolIds = useWorkspaceStore((s) => s.favoriteToolIds);
  const toggleFavoriteTool = useWorkspaceStore((s) => s.toggleFavoriteTool);
  const recordRecentTool = useWorkspaceStore((s) => s.recordRecentTool);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"সকল" | ToolCategory>("সকল");
  const [showExpanded, setShowExpanded] = useState(true);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOOL_ITEMS.filter((t) => {
      if (!showExpanded && t.isExpandable) return false;
      if (category !== "সকল" && t.category !== category) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.shortDesc.toLowerCase().includes(q) ||
        t.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [category, query, showExpanded]);

  const handleOpenTool = (tool: ToolItem) => {
    recordRecentTool(tool.id);
    if (tool.actionType === "module" && tool.targetModule) {
      setActiveModule(tool.targetModule);
    } else if (tool.actionType === "doc-generator" && tool.docTemplateId) {
      openDocTemplate(tool.docTemplateId);
    } else {
      openUtilityTool(tool.actionType);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#f8fafc]">অনলাইন টুলস ({TOOL_ITEMS.length}টি)</h1>
          <p className="mt-1 text-sm text-[#94a3b8]">
            ডকুমেন্ট জেনারেটর, PDF Merge/Split, ইমেজ রিসাইজ/কমপ্রেস, QR কোড ও স্বাক্ষর তৈরি—সব একই ওয়ার্কস্পেসে।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="টুল খুঁজুন..."
              className="h-9 w-56 rounded-lg border border-[#263445] bg-[#111827] pl-9 pr-3 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowExpanded((v) => !v)}
            className="h-9 rounded-lg border border-[#263445] bg-[#17212d] px-3 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50"
          >
            {showExpanded ? "মূল ২০টি দেখান" : "সব ৩০টি টুলস দেখান"}
          </button>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              category === cat
                ? "bg-[#10b981] text-[#0b1117]"
                : "border border-[#263445] bg-[#17212d] text-[#94a3b8] hover:text-[#f8fafc]"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {filteredTools.map((tool) => {
          const isFav = favoriteToolIds.includes(tool.id);
          return (
            <div
              key={tool.id}
              className="flex flex-col justify-between rounded-xl border border-[#263445] bg-[#17212d] p-4 transition hover:border-[#10b981]/40"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#10b981]">
                    <ToolIcon name={tool.iconName} className="h-5 w-5" />
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleFavoriteTool(tool.id)}
                    className="rounded p-1 text-[#94a3b8] transition hover:text-[#f59e0b]"
                    aria-label="প্রিয় তালিকায় রাখুন"
                  >
                    <Star className={`h-4 w-4 ${isFav ? "fill-[#f59e0b] text-[#f59e0b]" : ""}`} />
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <h3 className="text-sm font-semibold text-[#f8fafc]">{tool.title}</h3>
                  {tool.isUnofficialHelper && (
                    <span className="rounded bg-[#f59e0b]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#f59e0b]">
                      খসড়া সহায়ক
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#94a3b8]">{tool.shortDesc}</p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#263445] pt-3">
                <span className="text-[11px] text-[#64748b]">{tool.category}</span>
                <button
                  type="button"
                  onClick={() => handleOpenTool(tool)}
                  className="rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
                >
                  খুলুন
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {activeUtilityTool && (
        <UtilityModal actionType={activeUtilityTool} onClose={() => openUtilityTool(null)} />
      )}
    </div>
  );
}
