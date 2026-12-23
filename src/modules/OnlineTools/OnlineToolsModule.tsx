import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileUp, QrCode, RefreshCw, Scissors, Search, Star, Trash2, X } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import QRCode from "qrcode";
import { TOOL_ITEMS } from "@/data/tools";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ToolIcon } from "@/components/Icon";
import { ToolFreeLink } from "@/components/ToolFreeLink";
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

/**
 * Parse a page selection like "1,3,5-7" (Bengali digits ১-৯ also accepted)
 * into 0-based page indices, de-duplicated, order preserved.
 * Returns [] when nothing valid is inside 1..totalPages.
 */
export function parsePageRange(input: string, totalPages: number): number[] {
  const bn = "০১২৩৪৫৬৭৮৯";
  const normalized = String(input || "").replace(/[০-৯]/g, (ch) => String(bn.indexOf(ch)));
  const out = [];
  const seen = new Set();
  for (const part of normalized.split(",")) {
    const seg = part.trim();
    if (!seg) continue;
    const range = seg.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    const single = seg.match(/^(\d+)$/);
    let pages = [];
    if (range) {
      const a = parseInt(range[1], 10);
      const b = parseInt(range[2], 10);
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) pages.push(p);
    } else if (single) {
      pages = [parseInt(single[1], 10)];
    } else {
      continue;
    }
    for (const p of pages) {
      const idx = p - 1;
      if (idx >= 0 && idx < totalPages && !seen.has(idx)) {
        seen.add(idx);
        out.push(idx);
      }
    }
  }
  return out;
}

/**
 * Turn user input into a QR payload: BD mobile numbers become tel: links,
 * bare domains get https://, everything else stays as plain text.
 */
export function normalizeQrPayload(input: string): string {
  const text = String(input || "").trim();
  if (!text) return "";
  const compact = text.replace(/[\s()-]/g, "");
  if (/^\+8801[3-9]\d{8}$/.test(compact)) return "tel:" + compact;
  if (/^8801[3-9]\d{8}$/.test(compact)) return "tel:+" + compact;
  if (/^01[3-9]\d{8}$/.test(compact)) return "tel:+880" + compact.slice(1);
  if (/^\+?\d{7,15}$/.test(compact)) return "tel:" + compact;
  if (/^www\./i.test(text)) return "https://" + text;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text) && !text.includes(" ")) {
    return "https://" + text;
  }
  return text;
}

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type PdfFileInfo = {
  name: string;
  pages: number;
  sizeKb: number;
  title?: string;
  author?: string;
  creator?: string;
  producer?: string;
  created?: string;
  modified?: string;
  pageSizeMm?: string;
};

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
  const [processedExt, setProcessedExt] = useState("jpg");
  const [processedDims, setProcessedDims] = useState<{ w: number; h: number } | null>(null);

  // QR Code
  const [qrText, setQrText] = useState("https://bangladesh.gov.bd");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  // Signature Maker
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [sigColor, setSigColor] = useState("#0f172a");
  const [sigDrawn, setSigDrawn] = useState(false);

  // PDF Tools
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [imgPdfFiles, setImgPdfFiles] = useState<File[]>([]);
  const [pdfInfos, setPdfInfos] = useState<PdfFileInfo[]>([]);
  const pdfInfo = pdfInfos[0] || null;
  const [splitRange, setSplitRange] = useState("1");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (actionType !== "utility-qr") return;
    const payload = normalizeQrPayload(qrText);
    if (!payload) {
      setQrDataUrl(null);
      setQrError(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(payload, { width: 1024, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrError("লেখাটি অনেক বড় — QR কোডে এত তথ্য ধরে না। ছোট করে আবার চেষ্টা করুন।");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [actionType, qrText]);

  const handleImagePick = async (file?: File) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      pushToast("error", "শুধু JPG, PNG বা WebP ছবি দেওয়া যাবে।");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      pushToast("error", "ছবিটি ২৫ MB-এর বেশি বড় — ছোট ছবি দিন।");
      return;
    }
    try {
      const url = await readFileAsDataUrl(file);
      const img = await loadImage(url);
      setImgSrc(url);
      setImgMeta({ w: img.width, h: img.height, size: file.size, name: file.name });
      setTargetW(img.width);
      setTargetH(img.height);
      setProcessedUrl(null);
      setProcessedBytes(0);
      setProcessedDims(null);
    } catch {
      pushToast("error", "ছবিটি পড়া যায়নি — অন্য একটি JPG/PNG/WebP ছবি চেষ্টা করুন।");
    }
  };

  const runImageProcess = async () => {
    if (!imgSrc || !imgMeta) return;
    if (actionType === "utility-resize") {
      if (!Number.isFinite(targetW) || !Number.isFinite(targetH) || targetW < 1 || targetH < 1 || targetW > 8000 || targetH > 8000) {
        pushToast("warning", "প্রস্থ ও উচ্চতা ১ থেকে ৮০০০ px-এর মধ্যে দিন।");
        return;
      }
    }
    try {
      const img = await loadImage(imgSrc);
      const w = actionType === "utility-resize" ? Math.round(targetW) : img.width;
      const h = actionType === "utility-resize" ? Math.round(targetH) : img.height;
      const mime = actionType === "utility-compress" ? "image/jpeg" : outFormat;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) {
        pushToast("error", "ছবি প্রক্রিয়া করা যায়নি — আবার চেষ্টা করুন।");
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (mime === "image/jpeg") {
        // JPEG has no transparency — flatten onto white instead of black.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = c.toDataURL(mime, quality / 100);
      const actualMime = dataUrl.slice(5, dataUrl.indexOf(";")) || mime;
      if (actualMime !== mime) {
        pushToast("warning", "এই ব্রাউজারে ওই ফরম্যাট তৈরি করা যায় না — PNG হিসেবে দেওয়া হলো।");
      }
      const b64 = dataUrl.split(",")[1] || "";
      const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
      const bytes = Math.floor((b64.length * 3) / 4) - padding;
      setProcessedUrl(dataUrl);
      setProcessedBytes(bytes);
      setProcessedDims({ w, h });
      setProcessedExt(actualMime === "image/jpeg" ? "jpg" : actualMime.split("/")[1] || "png");
      if (actionType === "utility-compress" && bytes >= imgMeta.size) {
        pushToast("warning", "নতুন ফাইল আগের চেয়ে ছোট হয়নি — Quality আরও কমিয়ে আবার চেষ্টা করুন।");
      } else {
        pushToast("success", "ছবিটি সফলভাবে প্রক্রিয়াজাত হয়েছে।");
      }
    } catch {
      pushToast("error", "ছবি প্রক্রিয়া করা যায়নি — আবার চেষ্টা করুন।");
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
      setSigDrawn(true);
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
    setSigDrawn(false);
  };

  const exportSignature = (width: number, height: number) => {
    const src = sigCanvasRef.current;
    if (!src) return;
    if (!sigDrawn) {
      pushToast("warning", "আগে সাদা বক্সে স্বাক্ষর আঁকুন, তারপর ডাউনলোড করুন।");
      return;
    }
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    // Transparent PNG: deliberately no background fill, only the ink strokes.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, width, height);
    triggerDownload(out.toDataURL("image/png"), `signature-${width}x${height}.png`);
    pushToast("success", `স্বচ্ছ ব্যাকগ্রাউন্ডসহ স্বাক্ষর (${width}×${height} PNG) ডাউনলোড হয়েছে।`);
  };

  const readPdfInfo = async (file: File): Promise<PdfFileInfo> => {
    const bytes = await file.arrayBuffer();
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const first = doc.getPageCount() > 0 ? doc.getPage(0).getSize() : null;
    const fmtDate = (d?: Date) =>
      d ? d.toLocaleDateString("bn-BD", { year: "numeric", month: "long", day: "numeric" }) : undefined;
    return {
      name: file.name,
      pages: doc.getPageCount(),
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
      title: doc.getTitle() || undefined,
      author: doc.getAuthor() || undefined,
      creator: doc.getCreator() || undefined,
      producer: doc.getProducer() || undefined,
      created: fmtDate(doc.getCreationDate()),
      modified: fmtDate(doc.getModificationDate()),
      pageSizeMm: first
        ? `${Math.round((first.width * 25.4) / 72)}×${Math.round((first.height * 25.4) / 72)} মিমি`
        : undefined
    };
  };

  const handlePdfFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!list.length) {
      pushToast("error", "অনুগ্রহ করে শুধুমাত্র PDF ফাইল নির্বাচন করুন।");
      return;
    }
    // Merge keeps previously added files so users can add in batches and reorder.
    const combined = actionType === "utility-pdf-merge" ? [...pdfFiles, ...list] : list.slice(0, 1);
    const infos: PdfFileInfo[] = [];
    const valid: File[] = [];
    for (const file of combined) {
      try {
        infos.push(await readPdfInfo(file));
        valid.push(file);
      } catch {
        pushToast("error", `"${file.name}" পড়া যায়নি (পাসওয়ার্ড দেওয়া বা ক্ষতিগ্রস্ত হতে পারে)।`);
      }
    }
    setPdfFiles(valid);
    setPdfInfos(infos);
  };

  const movePdfFile = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= pdfFiles.length) return;
    const files = [...pdfFiles];
    const infos = [...pdfInfos];
    [files[index], files[target]] = [files[target], files[index]];
    [infos[index], infos[target]] = [infos[target], infos[index]];
    setPdfFiles(files);
    setPdfInfos(infos);
  };

  const removePdfFile = (index: number) => {
    setPdfFiles(pdfFiles.filter((_, i) => i !== index));
    setPdfInfos(pdfInfos.filter((_, i) => i !== index));
  };

  const moveImgPdfFile = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= imgPdfFiles.length) return;
    const files = [...imgPdfFiles];
    [files[index], files[target]] = [files[target], files[index]];
    setImgPdfFiles(files);
  };

  const runPdfMerge = async () => {
    if (pdfFiles.length < 2) {
      pushToast("warning", "জোড়া লাগাতে অন্তত ২টি PDF ফাইল দিন।");
      return;
    }
    setBusy(true);
    try {
      const merged = await PDFDocument.create();
      let totalPages = 0;
      for (const file of pdfFiles) {
        const buf = await file.arrayBuffer();
        const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
        const pages = await merged.copyPages(doc, doc.getPageIndices());
        pages.forEach((pg) => merged.addPage(pg));
        totalPages += pages.length;
      }
      const out = await merged.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "merged-sera-hub.pdf");
      pushToast("success", `${pdfFiles.length}টি PDF (মোট ${totalPages} পৃষ্ঠা) সফলভাবে মার্জ হয়েছে।`);
    } catch {
      pushToast("error", "PDF মার্জ করতে সমস্যা হয়েছে — কোনো ফাইল পাসওয়ার্ড-সুরক্ষিত কিনা দেখুন।");
    } finally {
      setBusy(false);
    }
  };

  const runPdfSplit = async () => {
    if (!pdfFiles[0] || !pdfInfo) {
      pushToast("warning", "আগে একটি PDF ফাইল নির্বাচন করুন।");
      return;
    }
    const indices = parsePageRange(splitRange, pdfInfo.pages);
    if (!indices.length) {
      pushToast("warning", `সঠিক পৃষ্ঠা নম্বর দিন (১ থেকে ${pdfInfo.pages}) — যেমন: 1,3,5-7`);
      return;
    }
    setBusy(true);
    try {
      const buf = await pdfFiles[0].arrayBuffer();
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      const outDoc = await PDFDocument.create();
      const pages = await outDoc.copyPages(src, indices);
      pages.forEach((pg) => outDoc.addPage(pg));
      const out = await outDoc.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "split-sera-hub.pdf");
      pushToast("success", `${indices.length}টি পৃষ্ঠা আলাদা PDF হিসেবে ডাউনলোড হয়েছে।`);
    } catch {
      pushToast("error", "PDF আলাদা করতে সমস্যা হয়েছে — ফাইলটি পাসওয়ার্ড-সুরক্ষিত কিনা দেখুন।");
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
      let added = 0;
      const failed: string[] = [];

      for (const file of imgPdfFiles) {
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const imgEl = await loadImage(dataUrl);
          // Cap raster size (~300dpi A4) so huge photos do not exhaust memory.
          const capScale = Math.min(1, 2480 / Math.max(imgEl.width, imgEl.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(imgEl.width * capScale));
          canvas.height = Math.max(1, Math.round(imgEl.height * capScale));
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("canvas");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
          const jpegUrl = canvas.toDataURL("image/jpeg", 0.92);
          const base64 = jpegUrl.split(",")[1];
          if (!base64) throw new Error("encode");
          const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
          const embedded = await pdfDoc.embedJpg(bytes);

          const landscape = embedded.width > embedded.height;
          const pageW = landscape ? A4_H : A4_W;
          const pageH = landscape ? A4_W : A4_H;
          const maxW = pageW - MARGIN * 2;
          const maxH = pageH - MARGIN * 2;
          // Fit the whole A4 printable area (scale up small images too).
          const scale = Math.min(maxW / embedded.width, maxH / embedded.height);
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;

          const page = pdfDoc.addPage([pageW, pageH]);
          page.drawImage(embedded, {
            x: (pageW - drawW) / 2,
            y: (pageH - drawH) / 2,
            width: drawW,
            height: drawH
          });
          added += 1;
        } catch {
          failed.push(file.name);
        }
      }

      if (!added) {
        pushToast("error", "কোনো ছবিই PDF-এ যোগ করা যায়নি — JPG/PNG/WebP ছবি দিন।");
        return;
      }
      const out = await pdfDoc.save();
      triggerBlobDownload(new Blob([out as unknown as BlobPart], { type: "application/pdf" }), "images-sera-hub.pdf");
      pushToast(
        failed.length ? "warning" : "success",
        failed.length
          ? `${added}টি ছবি দিয়ে PDF হয়েছে; ${failed.length}টি ছবি পড়া যায়নি (${failed.join(", ")})।`
          : `${added}টি ছবি দিয়ে A4 PDF তৈরি ও ডাউনলোড হয়েছে।`
      );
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
      className="fixed inset-0 z-[75] flex items-center justify-center bg-[#0b1117]/80 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full min-w-0 max-w-xl overflow-y-auto rounded-2xl border border-[#263445] bg-[#17212d] p-4 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#263445] pb-3">
          <h3 className="text-base font-bold text-[#f8fafc]">{titles[actionType] || "অনলাইন ইউটিলিটি"}</h3>
          <ToolFreeLink tool={TOOL_ITEMS.find((t) => t.actionType === actionType)} />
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
                  {imgMeta.w}×{imgMeta.h}px • {formatKb(imgMeta.size)}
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
                        onChange={(e) => {
                          const h = Number(e.target.value) || 0;
                          setTargetH(h);
                          if (keepRatio && imgMeta.h) {
                            setTargetW(Math.round((h / imgMeta.h) * imgMeta.w));
                          }
                        }}
                        className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#f8fafc] tabular-nums"
                      />
                    </div>
                    <label className="col-span-2 inline-flex items-center gap-2 text-xs text-[#cbd5e1]">
                      <input type="checkbox" checked={keepRatio} onChange={(e) => setKeepRatio(e.target.checked)} />
                      অনুপাত ঠিক রাখুন (নির্দিষ্ট মাপ যেমন 300×80 চাইলে এটি বন্ধ করুন)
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

                {(actionType === "utility-convert" || actionType === "utility-resize") && (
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

                {actionType === "utility-compress" && (
                  <p className="text-xs text-[#94a3b8]">আউটপুট: JPG — Quality কমালে ফাইলের সাইজ (KB) কমবে।</p>
                )}
                {(actionType === "utility-compress" || outFormat !== "image/png") && (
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
                )}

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
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#94a3b8] tabular-nums">
                  <span>
                    {processedDims ? `${processedDims.w}×${processedDims.h}px • ` : ""}
                    {imgMeta ? `${formatKb(imgMeta.size)} → ` : ""}
                    {formatKb(processedBytes)}
                    {imgMeta && processedBytes < imgMeta.size
                      ? ` (${Math.round((1 - processedBytes / imgMeta.size) * 100)}% কমেছে)`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerDownload(processedUrl, `sera-hub-image.${processedExt}`)}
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
            <p className="text-[11px] text-[#64748b]">
              মোবাইল নম্বর দিলে স্ক্যান করলে কল করার অপশন আসবে; ওয়েবসাইটের ঠিকানা দিলে সরাসরি খুলবে।
            </p>
            {qrError ? (
              <p className="rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 text-xs text-[#fca5a5]">{qrError}</p>
            ) : qrDataUrl ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-[#263445] bg-[#111827] p-5">
                <img src={qrDataUrl} alt="QR কোড" className="h-48 w-48 rounded-lg bg-white p-2" />
                <button
                  type="button"
                  onClick={() => triggerDownload(qrDataUrl, "sera-hub-qrcode.png")}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117]"
                >
                  <QrCode className="h-4 w-4" />
                  HD PNG ডাউনলোড করুন (1024×1024)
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
              <span>নিচের সাদা বক্সে আঙুল বা মাউস দিয়ে স্বাক্ষর করুন — ডাউনলোড হবে স্বচ্ছ (transparent) PNG</span>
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
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const picked = e.target.files ? Array.from(e.target.files) : [];
                  const valid = picked.filter((f) => ["image/jpeg", "image/png", "image/webp"].includes(f.type));
                  if (valid.length < picked.length) {
                    pushToast("warning", "শুধু JPG, PNG বা WebP ছবি যোগ করা হয়েছে।");
                  }
                  setImgPdfFiles((prev) => [...prev, ...valid]);
                  e.target.value = "";
                }}
              />
            </label>

            {imgPdfFiles.length > 0 && (
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-[#263445] bg-[#111827] p-3 text-xs text-[#cbd5e1]">
                {imgPdfFiles.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 py-0.5">
                    <span className="min-w-0 truncate">{i + 1}. {f.name}</span>
                    <span className="flex shrink-0 items-center gap-1 text-[#94a3b8] tabular-nums">
                      {formatKb(f.size)}
                      <button type="button" aria-label="উপরে নিন" onClick={() => moveImgPdfFile(i, -1)} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px]">↑</button>
                      <button type="button" aria-label="নিচে নিন" onClick={() => moveImgPdfFile(i, 1)} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px]">↓</button>
                      <button type="button" aria-label="বাদ দিন" onClick={() => setImgPdfFiles(imgPdfFiles.filter((_, j) => j !== i))} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px] text-[#fca5a5]">✕</button>
                    </span>
                  </div>
                ))}
                <p className="pt-1 text-[11px] text-[#64748b]">প্রতিটি ছবি আলাদা A4 পৃষ্ঠায় বসবে; ↑↓ দিয়ে ক্রম সাজান।</p>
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
                  <div key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 py-1">
                    <span className="min-w-0 truncate">{actionType === "utility-pdf-merge" ? `${i + 1}. ` : ""}{f.name}</span>
                    <span className="flex shrink-0 items-center gap-1 text-[#94a3b8] tabular-nums">
                      {pdfInfos[i] ? `${pdfInfos[i].pages} পৃষ্ঠা • ` : ""}{formatKb(f.size)}
                      {actionType === "utility-pdf-merge" && (
                        <>
                          <button type="button" aria-label="উপরে নিন" onClick={() => movePdfFile(i, -1)} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px]">↑</button>
                          <button type="button" aria-label="নিচে নিন" onClick={() => movePdfFile(i, 1)} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px]">↓</button>
                          <button type="button" aria-label="বাদ দিন" onClick={() => removePdfFile(i)} className="rounded border border-[#263445] px-1.5 py-0.5 text-[10px] text-[#fca5a5]">✕</button>
                        </>
                      )}
                    </span>
                  </div>
                ))}
                {pdfInfos.length > 0 && (
                  <div className="mt-2 border-t border-[#263445] pt-2 text-[#10b981] tabular-nums">
                    মোট পৃষ্ঠা: {pdfInfos.reduce((sum, x) => sum + x.pages, 0)} টি
                    {actionType === "utility-pdf-merge" ? " — ↑↓ দিয়ে ফাইলের ক্রম সাজান, আরও ফাইল যোগ করতে আবার নির্বাচন করুন" : ""}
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
                    কোন পৃষ্ঠাগুলো আলাদা করবেন? (যেমন: 1,3,5-7 — বাংলা সংখ্যাও চলবে)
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

            {actionType === "utility-pdf-info" && pdfInfo && (
              <dl className="space-y-1.5 rounded-xl border border-[#263445] bg-[#111827] p-4 text-xs">
                {(
                  [
                    ["ফাইলের নাম", pdfInfo.name],
                    ["মোট পৃষ্ঠা", `${pdfInfo.pages} টি`],
                    ["ফাইলের সাইজ", `${pdfInfo.sizeKb} KB`],
                    ["প্রথম পৃষ্ঠার মাপ", pdfInfo.pageSizeMm],
                    ["শিরোনাম (Title)", pdfInfo.title],
                    ["লেখক (Author)", pdfInfo.author],
                    ["তৈরির সফটওয়্যার", pdfInfo.creator || pdfInfo.producer],
                    ["তৈরির তারিখ", pdfInfo.created],
                    ["সর্বশেষ পরিবর্তন", pdfInfo.modified]
                  ] as [string, string | undefined][]
                )
                  .filter(([, v]) => v)
                  .map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="shrink-0 text-[#94a3b8]">{label}</dt>
                      <dd className="min-w-0 break-words text-right text-[#f8fafc]">{value}</dd>
                    </div>
                  ))}
              </dl>
            )}
            {actionType === "utility-pdf-info" && (
              <p className="text-xs leading-relaxed text-[#94a3b8]">
                দ্রষ্টব্য: এটি শুধু PDF-এর তথ্য দেখায় — PDF থেকে Word-এ রূপান্তর করে না। আপনার ফাইল ব্রাউজারেই
                প্রসেস হয়, কোনো সার্ভারে আপলোড করা হয় না।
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
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const coreToolCount = TOOL_ITEMS.filter((t) => !t.isExpandable).length;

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
    } else if (tool.actionType.startsWith("utility-")) {
      openUtilityTool(tool.actionType);
    } else {
      pushToast("error", "এই টুলটি এখনো তৈরি নয় — অন্য একটি টুল চেষ্টা করুন।");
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
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="টুল খুঁজুন..."
              className="h-9 w-full min-w-0 rounded-lg sm:w-56 border border-[#263445] bg-[#111827] pl-9 pr-3 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowExpanded((v) => !v)}
            className="h-9 rounded-lg border border-[#263445] bg-[#17212d] px-3 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50"
          >
            {showExpanded ? `মূল ${coreToolCount}টি দেখান` : `সব ${TOOL_ITEMS.length}টি টুলস দেখান`}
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

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#263445] pt-3">
                <span className="min-w-0 truncate text-[11px] text-[#64748b]">{tool.category}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {tool.freeLink && (
                    <button
                      type="button"
                      onClick={() => handleOpenTool(tool)}
                      title="অ্যাপের ভেতরের টুল খুলুন"
                      className="rounded-lg border border-[#263445] px-2.5 py-1.5 text-xs font-semibold text-[#cbd5e1] transition hover:border-[#10b981]/60 hover:text-white"
                    >
                      ভেতরের টুল
                    </button>
                  )}
                  {tool.freeLink ? (
                    <a
                      href={tool.freeLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${tool.freeLink.official ? "অফিসিয়াল ওয়েবসাইট" : "ফ্রি ওয়েবসাইট"}: ${tool.freeLink.label} — নতুন ট্যাবে খুলবে`}
                      className="rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
                    >
                      খুলুন
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenTool(tool)}
                      className="rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
                    >
                      খুলুন
                    </button>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {filteredTools.length === 0 && (
        <div className="rounded-xl border border-[#263445] bg-[#17212d] px-4 py-10 text-center text-sm text-[#94a3b8]">
          এই নামে কোনো টুল পাওয়া যায়নি — অন্য শব্দ দিয়ে খুঁজুন বা ক্যাটাগরি বদলান।
        </div>
      )}

      {activeUtilityTool && (
        <UtilityModal actionType={activeUtilityTool} onClose={() => openUtilityTool(null)} />
      )}
    </div>
  );
}
