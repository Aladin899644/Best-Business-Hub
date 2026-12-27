import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Coins,
  Download,
  Eraser,
  FileDown,
  FlipHorizontal2,
  FolderOpen,
  History,
  Layers,
  Loader2,
  Plus,
  Printer,
  Receipt,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserCheck,
  X
} from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { compressForAiUpload, refreshAiBalance, runAiPhotoJob } from "@/services/aiPhotoJob";
import {
  computeSheetCapacity,
  createPrintSheet,
  exportJPEG,
  exportPNG,
  exportWebP,
  exportSheetAsPDF,
  exportSheetsAsPDF,
  getPresetDimensionsMm,
  getSheetDimensionsMm,
  printCanvasExactSize,
  mmToPx,
  normalizeHexColor,
  readFileAsDataUrl,
  renderPassportCanvas,
  triggerBlobDownload,
  triggerDownload
} from "@/services/canvasService";
import {
  idbDeleteProject,
  idbGetAllProjects,
  idbSaveProject,
  lsGetJson,
  lsSetJson
} from "@/services/storageService";
import type {
  PhotoEditSettings,
  PhotoPresetId,
  PhotoUnit,
  PrintHistoryEntry,
  PrintSheetFormat,
  StudioProjectRecord
} from "@/types";

const PASSPORT_PRESETS: { id: PhotoPresetId; label: string; sub: string }[] = [
  { id: "passport-bd", label: "বাংলাদেশ পাসপোর্ট", sub: "35×45 mm" },
  { id: "passport", label: "পাসপোর্ট ৪০×৫০", sub: "40×50 mm" },
  { id: "visa", label: "Visa Photo", sub: "50×50 mm" },
  { id: "job", label: "চাকরির আবেদন", sub: "38×48 mm" },
  { id: "student", label: "Student Photo", sub: "30×35 mm" }
];

const STAMP_PRESETS: { id: PhotoPresetId; label: string; sub: string }[] = [
  { id: "stamp", label: "স্ট্যাম্প সাইজ", sub: "20×25 mm" },
  { id: "stamp-small", label: "ছোট ছবি", sub: "18×22 mm" },
  { id: "stamp-30", label: "৩০×৩০", sub: "30×30 mm" },
  { id: "stamp-50", label: "৫০×৫০", sub: "50×50 mm" }
];

const ALL_PRESET_LABELS: Record<PhotoPresetId, string> = {
  "passport-bd": "বাংলাদেশ পাসপোর্ট (35×45mm)",
  passport: "পাসপোর্ট (40×50mm)",
  visa: "Visa Photo (50×50mm)",
  job: "চাকরির আবেদন (38×48mm)",
  student: "Student Photo (30×35mm)",
  stamp: "স্ট্যাম্প (20×25mm)",
  "stamp-small": "ছোট ছবি (18×22mm)",
  "stamp-30": "৩০×৩০ mm",
  "stamp-50": "৫০×৫০ mm",
  custom: "কাস্টম সাইজ"
};

const SHEET_OPTIONS: { id: PrintSheetFormat; label: string; sub: string }[] = [
  { id: "single", label: "একক ছবি", sub: "Single" },
  { id: "4x6", label: "4R / 4×6\"", sub: "102×152mm" },
  { id: "5x7", label: "5×7 ইঞ্চি", sub: "127×178mm" },
  { id: "a5", label: "A5 শিট", sub: "148×210mm" },
  { id: "a4", label: "A4 শিট", sub: "210×297mm" },
  { id: "a3", label: "A3 শিট", sub: "297×420mm" }
];

const BG_COLORS = [
  { label: "স্বচ্ছ (Transparent)", hex: "transparent" },
  { label: "সাদা (White)", hex: "#ffffff" },
  { label: "স্কাই ব্লু (Sky Blue)", hex: "#87ceeb" },
  { label: "হালকা নীল (Light Blue)", hex: "#dbeafe" },
  { label: "লাল (Red)", hex: "#dc2626" },
  { label: "সবুজ (Green)", hex: "#16a34a" },
  { label: "ধূসর (Gray)", hex: "#9ca3af" }
];

const PRINT_HISTORY_KEY = "sera-hub:photo-print-history:v1";

function mmToUnit(mm: number, unit: PhotoUnit): number {
  if (unit === "cm") return Number((mm / 10).toFixed(2));
  if (unit === "in") return Number((mm / 25.4).toFixed(2));
  return Number(mm.toFixed(1));
}

function unitToMm(val: number, unit: PhotoUnit): number {
  if (unit === "cm") return val * 10;
  if (unit === "in") return val * 25.4;
  return val;
}

async function makeThumbnail(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      const max = 140;
      const scale = Math.min(max / img.width, max / img.height, 1);
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

interface BatchItem {
  id: string;
  name: string;
  dataUrl: string;
}

export default function PhotoStudioBDModule() {
  const sourceUrl = useWorkspaceStore((s) => s.photoSourceDataUrl);
  const sourceName = useWorkspaceStore((s) => s.photoSourceName);
  const setPhotoSource = useWorkspaceStore((s) => s.setPhotoSource);
  const settings = useWorkspaceStore((s) => s.photoSettings);
  const updateSettingsRaw = useWorkspaceStore((s) => s.updatePhotoSettings);
  const resetSettingsRaw = useWorkspaceStore((s) => s.resetPhotoSettings);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const credits = useWorkspaceStore((s) => s.credits);
  const setCreditsAndTx = useWorkspaceStore((s) => s.setCreditsAndTx);

  const previewRef = useRef<HTMLCanvasElement>(null);
  const sheetPreviewRef = useRef<HTMLCanvasElement>(null);

  const [controlTab, setControlTab] = useState<"size" | "edit" | "sheet">("size");
  const [bottomTab, setBottomTab] = useState<"gallery" | "history">("gallery");
  const [rendering, setRendering] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  // Free browser-side AI background removal state
  const [aiBgBusy, setAiBgBusy] = useState(false);
  const [aiBgStatus, setAiBgStatus] = useState("");
  const [aiBgError, setAiBgError] = useState("");
  const [aiEdgeSoftness, setAiEdgeSoftness] = useState(45);
  const [originalBackupUrl, setOriginalBackupUrl] = useState<string | null>(null);
  const [aiCutoutPngUrl, setAiCutoutPngUrl] = useState<string | null>(null);
  // Manual pocket-cleanup erase brush (fallback when AI leaves a
  // background triangle between arm and torso).
  const [brushOn, setBrushOn] = useState(false);
  const [brushSize, setBrushSize] = useState(48);
  const [brushUndo, setBrushUndo] = useState<string[]>([]);
  const [brushRedo, setBrushRedo] = useState<string[]>([]);
  const [brushMode, setBrushMode] = useState<"erase" | "restore">("erase");
  const [featherPx, setFeatherPx] = useState(1);
  const [dragOver, setDragOver] = useState(false);
  const [batchBgBusy, setBatchBgBusy] = useState(false);
  const brushCanvasRef = useRef<HTMLCanvasElement>(null);
  const brushPaintingRef = useRef(false);
  const brushLastRef = useRef<{ x: number; y: number } | null>(null);
  // Generation guard: a late AI refinement for an old photo must never
  // overwrite a newer upload or a manual brush edit.
  const bgGenRef = useRef(0);
  // Premium server AI background removal (Gemini, 2 AI Coin): the
  // model re-renders the scene, so arm/torso pockets and ragged
  // sleeve edges come out clean where the free browser cutout cannot.
  const [premiumBusy, setPremiumBusy] = useState(false);
  const [premiumStatus, setPremiumStatus] = useState("");
  const [premiumError, setPremiumError] = useState("");
  const [premiumCost, setPremiumCost] = useState(2);
  const [premiumDone, setPremiumDone] = useState(false);
  // null = status not loaded yet; false = server has no Gemini key,
  // so the premium button must not attempt a coin job at all.
  const [premiumConfigured, setPremiumConfigured] = useState<boolean | null>(null);
  const [briaConfigured, setBriaConfigured] = useState<boolean | null>(null);

  // Undo / Redo stacks
  const [past, setPast] = useState<PhotoEditSettings[]>([]);
  const [future, setFuture] = useState<PhotoEditSettings[]>([]);

  // Batch queue
  const [batchQueue, setBatchQueue] = useState<BatchItem[]>([]);

  // Customer info & projects
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [projectNote, setProjectNote] = useState("");
  const [projects, setProjects] = useState<StudioProjectRecord[]>([]);
  const [gallerySearch, setGallerySearch] = useState("");

  // Print history / billing
  const [printHistory, setPrintHistory] = useState<PrintHistoryEntry[]>(() =>
    lsGetJson<PrintHistoryEntry[]>(PRINT_HISTORY_KEY, [])
  );
  const [unitPrice, setUnitPrice] = useState(20);
  // While typing a custom size, keep the raw text so clearing the field
  // does not instantly snap to the 10mm minimum.
  const [dimText, setDimText] = useState<{ w?: string; h?: string }>({});

  const unit: PhotoUnit = settings.unit ?? "mm";
  const dims = getPresetDimensionsMm(settings);
  const outW = mmToPx(dims.widthMm, settings.dpi);
  const outH = mmToPx(dims.heightMm, settings.dpi);
  const capacity = useMemo(() => computeSheetCapacity(settings), [settings]);
  // Copies that will actually print (never bill for copies the sheet cannot hold).
  const effectiveCopies =
    settings.printSheet === "single" ? 1 : Math.max(0, Math.min(settings.copies || 0, capacity.maxFit));
  const estimatedBill = Math.max(0, effectiveCopies * (Number(unitPrice) || 0));

  const updateSettings = useCallback(
    (patch: Partial<PhotoEditSettings>) => {
      setPast((prev) => [...prev.slice(-19), settings]);
      setFuture([]);
      const merged = { ...settings, ...patch };
      // Keep copies within what the chosen sheet/preset can actually hold.
      if (merged.printSheet !== "single") {
        const cap = computeSheetCapacity(merged).maxFit;
        if (cap > 0 && merged.copies > cap) patch = { ...patch, copies: cap };
      }
      updateSettingsRaw(patch);
    },
    [settings, updateSettingsRaw]
  );

  const handleUndo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [settings, ...f.slice(0, 19)]);
    updateSettingsRaw(prev);
  };

  const handleRedo = () => {
    if (!future.length) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-19), settings]);
    updateSettingsRaw(next);
  };

  const handleReset = () => {
    setPast((prev) => [...prev.slice(-19), settings]);
    setFuture([]);
    resetSettingsRaw();
  };

  // Load saved IndexedDB projects
  const refreshProjects = useCallback(async () => {
    const list = await idbGetAllProjects<StudioProjectRecord>();
    const valid = list
      .filter((item) => item && item.id && item.imageDataUrl)
      .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
    setProjects(valid);
  }, []);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  // Silently warm up free AI background remover immediately so clicking remove cuts out fast
  useEffect(() => {
    void import("@/services/bgRemovalService")
      .then((mod) => mod.preloadFreeAiBgRemover())
      .catch(() => {});
  }, []);

  useEffect(() => {
    void fetch("/api/hub/ai-photo/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.costs?.bgRemove === "number") setPremiumCost(d.costs.bgRemove);
        if (typeof d?.configured === "boolean") setPremiumConfigured(d.configured);
        if (typeof d?.briaConfigured === "boolean") setBriaConfigured(d.briaConfigured);
      })
      .catch(() => {});
  }, []);

  // Persist print history
  useEffect(() => {
    lsSetJson(PRINT_HISTORY_KEY, printHistory);
  }, [printHistory]);

  // Live preview render
  useEffect(() => {
    let active = true;
    if (!sourceUrl) return;
    setRendering(true);

    void renderPassportCanvas(sourceUrl, settings)
      .then(async (photoCanvas) => {
        if (!active) return;
        const p = previewRef.current;
        if (p) {
          p.width = photoCanvas.width;
          p.height = photoCanvas.height;
          p.getContext("2d")?.drawImage(photoCanvas, 0, 0);
        }
        if (settings.printSheet !== "single" && computeSheetCapacity(settings).maxFit < 1) {
          const sp = sheetPreviewRef.current;
          if (sp) {
            sp.width = 2;
            sp.height = 2;
            sp.getContext("2d")?.clearRect(0, 0, 2, 2);
          }
          return;
        }
        const sheet = await createPrintSheet(photoCanvas, settings);
        if (!active) return;
        const sp = sheetPreviewRef.current;
        if (sp) {
          sp.width = sheet.width;
          sp.height = sheet.height;
          sp.getContext("2d")?.drawImage(sheet, 0, 0);
        }
      })
      .catch((err) => {
        if (active) pushToast("error", (err as Error).message);
      })
      .finally(() => {
        if (active) setRendering(false);
      });

    return () => {
      active = false;
    };
  }, [sourceUrl, settings, pushToast]);

  // AI cutout/backup belong to one specific photo; clear them whenever the
  // source photo changes so "restore original" can never load the wrong photo.
  const clearAiState = useCallback(() => {
    bgGenRef.current += 1;
    setOriginalBackupUrl(null);
    setAiCutoutPngUrl(null);
    setBrushOn(false);
    setBrushUndo([]);
    setBrushRedo([]);
    setAiBgStatus("");
    setAiBgError("");
    setPremiumStatus("");
    setPremiumError("");
    setPremiumDone(false);
  }, []);

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files);
    try {
      const loaded: BatchItem[] = [];
      const failed: string[] = [];
      for (const file of picked) {
        try {
          const url = await readFileAsDataUrl(file);
          loaded.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            dataUrl: url
          });
        } catch {
          failed.push(file.name);
        }
      }
      if (loaded.length === 0) {
        pushToast("error", "কোনো ছবি লোড করা যায়নি। শুধুমাত্র JPG, PNG অথবা WebP ছবি (১২ এমবির কম) আপলোড করুন।");
        return;
      }
      if (failed.length > 0) {
        pushToast("warning", `${failed.length}টি ফাইল বাদ গেছে (${failed.join(", ")}) — শুধু JPG/PNG/WebP, ১২ এমবির কম হতে হবে।`);
      }
      setPhotoSource(loaded[0].dataUrl, loaded[0].name);
      clearAiState();
      setBatchQueue((prev) => {
        if (loaded.length === 1 && prev.length === 0) return loaded;
        return [...prev, ...loaded];
      });
      pushToast(
        "success",
        loaded.length > 1
          ? `${loaded.length}টি ছবি ব্যাচ কিউতে যোগ হয়েছে।`
          : "ছবিটি Photo Studio BD-তে লোড হয়েছে।"
      );
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handleFreeAiBgRemove = async () => {
    const targetInput = originalBackupUrl || sourceUrl;
    if (!targetInput) {
      pushToast("warning", "প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    const gen = ++bgGenRef.current;
    setAiBgBusy(true);
    setAiBgError("");
    setAiBgStatus("ব্যাকগ্রাউন্ড রিমুভ হচ্ছে...");
    try {
      const { removeBackgroundFreeAI } = await import("@/services/bgRemovalService");
      if (!originalBackupUrl) {
        setOriginalBackupUrl(sourceUrl);
      }
      const cutoutPng = await removeBackgroundFreeAI(targetInput, {
        edgeSoftness: aiEdgeSoftness,
        featherPx,
        onProgress: (label) => setAiBgStatus(label),
        onRefined: (refinedPng) => {
          if (bgGenRef.current !== gen) return;
          setAiCutoutPngUrl(refinedPng);
          setPhotoSource(refinedPng, sourceName || "cutout.png");
          setAiBgStatus("ব্যাকগ্রাউন্ড আরও পরিষ্কার করা হয়েছে!");
          pushToast("success", "উন্নত AI দিয়ে ব্যাকগ্রাউন্ড আরও পরিষ্কার করা হয়েছে!");
        }
      });
      setAiCutoutPngUrl(cutoutPng);
      setPhotoSource(cutoutPng, sourceName || "cutout.png");
      // Turn off simulated flood-fill so the crisp AI transparent cutout shines behind any chosen color
      updateSettingsRaw({ simulatedBgReplace: false });
      setAiBgStatus("ব্যাকগ্রাউন্ড সফলভাবে সরানো হয়েছে!");
      pushToast("success", "ফ্রি AI দিয়ে ব্যাকগ্রাউন্ড রিমুভ সম্পন্ন হয়েছে! এখন যেকোনো রঙ বাছাই করুন।");
    } catch (err) {
      const msg = (err as Error).message || "AI ব্যাকগ্রাউন্ড রিমুভ করা যায়নি।";
      setAiBgStatus("");
      setAiBgError(msg);
      pushToast("error", msg);
    } finally {
      setAiBgBusy(false);
    }
  };


  const premiumKeyRef = useRef<string>("");
  const handlePremiumAiBgRemove = async () => {
    const targetInput = originalBackupUrl || sourceUrl;
    if (!targetInput) {
      pushToast("warning", "প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    if (premiumConfigured === false) {
      // No Gemini key on the server: never start (or charge) a job.
      pushToast("warning", "Gemini API key বসানো হয়নি। AI Studio-র Secrets-এ GEMINI_API_KEY বসালে প্রিমিয়াম রিমুভ চালু হবে। কয়েন কাটা হয়নি।");
      return;
    }
    if (credits < premiumCost) {
      pushToast("warning", `পর্যাপ্ত AI কয়েন নেই (প্রয়োজন: ${premiumCost}, বর্তমান: ${credits})।`);
      return;
    }
    setPremiumBusy(true);
    setPremiumError("");
    setPremiumStatus("AI দিয়ে নিখুঁত ব্যাকগ্রাউন্ড রিমুভ হচ্ছে... একটু অপেক্ষা করুন।");
    if (!originalBackupUrl) setOriginalBackupUrl(sourceUrl);
    // Reuse the idempotency key on retry: if the start POST actually
    // reached the server but its answer hung, the retry returns the
    // same job instead of debiting twice.
    if (!premiumKeyRef.current) {
      premiumKeyRef.current = `bg-remove_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    try {
      const uploadImage = await compressForAiUpload(targetInput);
      const data = await runAiPhotoJob({
        body: {
          mode: "bg-remove",
          idempotencyKey: premiumKeyRef.current,
          imageDataUrl: uploadImage,
          bgColor: settings.bgColor || "#ffffff"
        },
        onStatus: (label) => setPremiumStatus(label),
        onBalance: (balance, transactions) => setCreditsAndTx(balance, transactions),
        deadlineMs: 180_000
      });
      if (!data.imageDataUrl) {
        throw new Error(data.error || "AI ব্যাকগ্রাউন্ড রিমুভ সফল হয়নি। কয়েন ফেরত দেওয়া হয়েছে কিনা ব্যাল্যান্স দেখুন।");
      }
      premiumKeyRef.current = "";
      // Solid-background result replaces the cutout for preview,
      // print sheet and downloads. Transparent PNG stays a free-mode
      // feature, so the free cutout/brush state is cleared.
      setPhotoSource(data.imageDataUrl, sourceName || "ai-bg-remove.png");
      setAiCutoutPngUrl(null);
      setBrushOn(false);
      setBrushUndo([]);
    setBrushRedo([]);
      updateSettingsRaw({ simulatedBgReplace: false });
      setPremiumDone(true);
      setPremiumStatus("নিখুঁত ব্যাকগ্রাউন্ড রিমুভ সম্পন্ন হয়েছে!");
      pushToast("success", "AI দিয়ে নিখুঁত ব্যাকগ্রাউন্ড রিমুভ সম্পন্ন হয়েছে!");
    } catch (err) {
      // No client-side Gemini key exists in this app (Jarvis and AI
      // photo both call Gemini server-side; exposing the server key
      // to the browser would let anyone spend it). When the server
      // path times out live, apply the enhanced free MODNet cutout
      // so the user still gets a result — honestly labeled, and no
      // coin is kept for a failed premium job (auto-refund).
      const msg = (err as Error).message || "সার্ভারের সাথে সংযোগ করা যায়নি।";
      premiumKeyRef.current = "";
      try {
        setPremiumStatus("প্রিমিয়াম AI সার্ভার সাড়া দেয়নি। ফ্রি উন্নত AI দিয়ে ব্যাকগ্রাউন্ড রিমুভ করা হচ্ছে...");
        const { removeBackgroundFreeAI } = await import("@/services/bgRemovalService");
        const gen = ++bgGenRef.current;
        const cutoutPng = await removeBackgroundFreeAI(targetInput, {
          edgeSoftness: aiEdgeSoftness,
        featherPx,
          onProgress: (label) => setPremiumStatus(label),
          onRefined: (refinedPng) => {
            if (bgGenRef.current !== gen) return;
            setAiCutoutPngUrl(refinedPng);
            setPhotoSource(refinedPng, sourceName || "cutout.png");
          }
        });
        setAiCutoutPngUrl(cutoutPng);
        setPhotoSource(cutoutPng, sourceName || "cutout.png");
        updateSettingsRaw({ simulatedBgReplace: false });
        setPremiumDone(false);
        setPremiumError("");
        setPremiumStatus(`প্রিমিয়াম AI ব্যর্থ: ${msg} কয়েন কাটা হয়নি/ফেরত যাবে। ফ্রি উন্নত AI-এর ফল বসানো হয়েছে — ফাঁক থাকলে ফাঁক পরিষ্কার ব্রাশ ব্যবহার করুন।`);
        pushToast("warning", `প্রিমিয়াম AI ব্যর্থ: ${msg}`);
      } catch {
        setPremiumStatus("");
        setPremiumError(msg);
        pushToast("error", msg);
      }
    } finally {
      // Hard deadline inside runAiPhotoJob guarantees we land here;
      // refresh balance so a refund is visible immediately.
      void refreshAiBalance((balance, transactions) => setCreditsAndTx(balance, transactions));
      setPremiumBusy(false);
    }
  };

  // --- ফাঁক পরিষ্কার ব্রাশ: paint over leftover background pocket ---
  useEffect(() => {
    if (!brushOn || !aiCutoutPngUrl) return;
    const img = new Image();
    img.onload = () => {
      const c = brushCanvasRef.current;
      if (!c) return;
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")?.drawImage(img, 0, 0);
    };
    img.src = aiCutoutPngUrl;
  }, [brushOn, aiCutoutPngUrl]);

  const brushPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = brushCanvasRef.current;
    if (!c) return null;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
      scale: c.width / rect.width
    };
  };

  const brushPaint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = brushCanvasRef.current;
    const pos = brushPos(e);
    if (!c || !pos) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (brushMode === "restore" && originalBackupUrl) {
      // Restore: paint original photo back inside brush circle only.
      const img = new Image();
      img.src = originalBackupUrl;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, (brushSize * pos.scale) / 2, 0, Math.PI * 2);
      ctx.clip();
      if (img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, c.width, c.height);
      ctx.restore();
      brushLastRef.current = pos;
      return;
    }
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brushSize * pos.scale;
    ctx.beginPath();
    const last = brushLastRef.current ?? pos;
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    brushLastRef.current = pos;
  };

  const handleBrushDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!aiCutoutPngUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setBrushUndo((prev) => [...prev.slice(-14), aiCutoutPngUrl]); setBrushRedo([]);
    brushPaintingRef.current = true;
    brushLastRef.current = null;
    brushPaint(e);
  };

  const handleBrushUp = () => {
    bgGenRef.current += 1;
    if (!brushPaintingRef.current) return;
    brushPaintingRef.current = false;
    brushLastRef.current = null;
    const c = brushCanvasRef.current;
    if (!c) return;
    const url = c.toDataURL("image/png");
    setAiCutoutPngUrl(url);
    setPhotoSource(url, sourceName || "cutout.png");
  };

  const handleBrushUndo = () => {
    bgGenRef.current += 1;
    const prev = brushUndo[brushUndo.length - 1];
    if (!prev || !aiCutoutPngUrl) return;
    setBrushUndo((stack) => stack.slice(0, -1));
    // Root-cause fix (live 2026-12-23): current state must go onto the
    // redo stack, otherwise Redo stayed disabled after every Undo.
    setBrushRedo((stack) => [...stack.slice(-14), aiCutoutPngUrl]);
    setAiCutoutPngUrl(prev);
    setPhotoSource(prev, sourceName || "cutout.png");
  };
  const handleBrushRedo = () => {
    bgGenRef.current += 1;
    const next = brushRedo[brushRedo.length - 1];
    if (!next || !aiCutoutPngUrl) return;
    setBrushRedo((stack) => stack.slice(0, -1));
    setBrushUndo((stack) => [...stack.slice(-14), aiCutoutPngUrl]);
    setAiCutoutPngUrl(next);
    setPhotoSource(next, sourceName || "cutout.png");
  };
  const handleBatchBgRemove = async () => {
    if (!batchQueue.length || batchBgBusy) return;
    setBatchBgBusy(true);
    try {
      const { removeBackgroundFreeAI } = await import("@/services/bgRemovalService");
      const out: BatchItem[] = [];
      for (let i = 0; i < batchQueue.length; i += 1) {
        setAiBgStatus(`ব্যাচ ব্যাকগ্রাউন্ড রিমুভ ${i + 1}/${batchQueue.length}...`);
        try {
          const cut = await removeBackgroundFreeAI(batchQueue[i].dataUrl, { edgeSoftness: aiEdgeSoftness, featherPx });
          out.push({ ...batchQueue[i], dataUrl: cut });
        } catch { out.push(batchQueue[i]); }
      }
      setBatchQueue(out);
      if (out[0]) { setOriginalBackupUrl(batchQueue[0].dataUrl); setAiCutoutPngUrl(out[0].dataUrl); setPhotoSource(out[0].dataUrl, out[0].name); }
      pushToast("success", `${out.length}টি ছবির ব্যাকগ্রাউন্ড রিমুভ সম্পন্ন।`);
    } finally { setBatchBgBusy(false); setAiBgStatus(""); }
  };

  const handleRestoreOriginal = () => {
    bgGenRef.current += 1;
    if (!originalBackupUrl) return;
    setPhotoSource(originalBackupUrl, sourceName);
    setAiCutoutPngUrl(null);
    setBrushOn(false);
    setBrushUndo([]);
    setBrushRedo([]);
    setOriginalBackupUrl(null);
    setAiBgStatus("");
    setAiBgError("");
    pushToast("info", "আসল ছবি পুনরায় লোড করা হয়েছে।");
  };

  const handleDimensionChange = (axis: "w" | "h", rawVal: number) => {
    const mmVal = Math.max(10, Math.min(axis === "w" ? 297 : 420, unitToMm(rawVal || 0, unit)));
    if (settings.lockAspect ?? true) {
      const ratio = dims.widthMm / Math.max(1, dims.heightMm);
      if (axis === "w") {
        updateSettings({
          preset: "custom",
          customWidthMm: Number(mmVal.toFixed(1)),
          customHeightMm: Number(Math.max(10, Math.min(420, mmVal / ratio)).toFixed(1))
        });
      } else {
        updateSettings({
          preset: "custom",
          customHeightMm: Number(mmVal.toFixed(1)),
          customWidthMm: Number(Math.max(10, Math.min(297, mmVal * ratio)).toFixed(1))
        });
      }
    } else {
      updateSettings({
        preset: "custom",
        ...(axis === "w"
          ? { customWidthMm: Number(mmVal.toFixed(1)) }
          : { customHeightMm: Number(mmVal.toFixed(1)) })
      });
    }
  };

  const handleExport = async (format: "png" | "jpeg" | "webp" | "pdf", asSheet: boolean) => {
    if (!sourceUrl) {
      pushToast("warning", "ডাউনলোড করার আগে প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    if (asSheet && settings.printSheet !== "single" && capacity.maxFit < 1) {
      pushToast("error", "ছবির সাইজ এই প্রিন্ট শিটে ধরছে না। ছবির সাইজ ছোট করুন, মার্জিন কমান অথবা বড় শিট বেছে নিন।");
      return;
    }
    try {
      const photo = await renderPassportCanvas(sourceUrl, settings);
      const target = asSheet ? await createPrintSheet(photo, settings) : photo;
      const baseName = asSheet
        ? `sheet-${settings.printSheet}-${settings.preset}`
        : `photo-${settings.preset}-${dims.widthMm}x${dims.heightMm}mm`;

      if (format === "pdf") {
        await exportSheetAsPDF(target, asSheet ? settings.printSheet : "single", baseName, dims);
        pushToast("success", "PDF প্রিন্ট শিট ডাউনলোড হয়েছে।");
      } else if (format === "png") {
        exportPNG(target, baseName);
        pushToast("success", `${asSheet ? "প্রিন্ট শিট" : "একক ছবি"} PNG ডাউনলোড হয়েছে।`);
      } else if (format === "webp") {
        exportWebP(target, baseName, settings.exportQuality ?? 0.98);
        pushToast("success", `${asSheet ? "প্রিন্ট শিট" : "একক ছবি"} WebP হাই কোয়ালিটিতে ডাউনলোড হয়েছে।`);
      } else {
        exportJPEG(target, baseName, settings.exportQuality ?? 0.98);
        pushToast("success", `${asSheet ? "প্রিন্ট শিট" : "একক ছবি"} JPG ডাউনলোড হয়েছে।`);
      }
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handlePrint = async () => {
    if (!sourceUrl) {
      pushToast("warning", "প্রিন্ট করার আগে প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    if (settings.printSheet !== "single" && capacity.maxFit < 1) {
      pushToast("error", "ছবির সাইজ এই প্রিন্ট শিটে ধরছে না। ছবির সাইজ ছোট করুন, মার্জিন কমান অথবা বড় শিট বেছে নিন।");
      return;
    }
    try {
      const photo = await renderPassportCanvas(sourceUrl, settings);
      if (settings.printSheet === "single") {
        // Single photo at its exact mm size, centred on A4.
        await printCanvasExactSize(photo, { widthMm: 210, heightMm: 297 }, dims);
      } else {
        const sheet = await createPrintSheet(photo, settings);
        const sheetMm = getSheetDimensionsMm(settings.printSheet);
        await printCanvasExactSize(sheet, sheetMm, sheetMm);
      }
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handleBatchExport = async (mode: "zip-free-jpg" | "combined-pdf") => {
    if (batchQueue.length === 0) {
      pushToast("warning", "ব্যাচ কিউ খালি। প্রথমে একাধিক ছবি আপলোড করুন।");
      return;
    }
    setBatchBusy(true);
    try {
      const canvases: HTMLCanvasElement[] = [];
      for (const item of batchQueue) {
        const c = await renderPassportCanvas(item.dataUrl, settings);
        canvases.push(c);
        if (mode === "zip-free-jpg") {
          const cleanName = item.name.replace(/\.[^.]+$/, "") || "photo";
          exportJPEG(c, `${cleanName}-${settings.preset}`, settings.exportQuality ?? 0.98);
          // Browsers block rapid-fire multiple downloads; space them out.
          await new Promise((r) => window.setTimeout(r, 400));
        }
      }
      if (mode === "combined-pdf") {
        const targetSheet = settings.printSheet === "single" ? "a4" : settings.printSheet;
        const sheetSettings = { ...settings, printSheet: targetSheet };
        const perSheet = computeSheetCapacity(sheetSettings).maxFit;
        if (perSheet < 1) {
          throw new Error("ছবির সাইজ এই প্রিন্ট শিটে ধরছে না। ছবির সাইজ ছোট করুন অথবা বড় শিট বেছে নিন।");
        }
        // Paginate instead of silently dropping photos beyond one sheet.
        const pages: HTMLCanvasElement[] = [];
        for (let i = 0; i < canvases.length; i += perSheet) {
          pages.push(await createPrintSheet(canvases[i], sheetSettings, canvases.slice(i, i + perSheet)));
        }
        await exportSheetsAsPDF(pages, targetSheet, `batch-${targetSheet}-${Date.now()}`);
      }
      pushToast(
        "success",
        mode === "combined-pdf"
          ? `${batchQueue.length}টি ছবির PDF প্রিন্ট শিট ডাউনলোড হয়েছে (শিটে না ধরলে একাধিক পেজে)।`
          : `${batchQueue.length}টি ছবি ব্যাচ প্রসেস করে ডাউনলোড শুরু হয়েছে।`
      );
    } catch (err) {
      pushToast("error", (err as Error).message);
    } finally {
      setBatchBusy(false);
    }
  };

  const handleSaveProject = async () => {
    if (!sourceUrl) {
      pushToast("warning", "প্রথমে একটি ছবি আপলোড করুন।");
      return;
    }
    const thumb = await makeThumbnail(sourceUrl);
    const rec: StudioProjectRecord = {
      id: `proj-${Date.now()}`,
      customerName: customerName.trim() || "সাধারণ কাস্টমার",
      customerPhone: customerPhone.trim(),
      note: projectNote.trim(),
      sourceName: sourceName || "photo.jpg",
      thumbnailDataUrl: thumb,
      imageDataUrl: sourceUrl,
      settings: { ...settings },
      savedAt: new Date().toISOString()
    };
    try {
      await idbSaveProject(rec.id, rec);
    } catch {
      pushToast("error", "প্রজেক্ট সেভ করা যায়নি। ব্রাউজারের স্টোরেজ পূর্ণ হতে পারে — পুরনো প্রজেক্ট মুছে আবার চেষ্টা করুন।");
      return;
    }
    await refreshProjects();
    pushToast("success", `"${rec.customerName}" এর প্রজেক্ট সংরক্ষিত হয়েছে।`);
  };

  const handleRestoreProject = (proj: StudioProjectRecord) => {
    clearAiState();
    setPhotoSource(proj.imageDataUrl, proj.sourceName);
    setPast((prev) => [...prev.slice(-19), settings]);
    updateSettingsRaw(proj.settings);
    setCustomerName(proj.customerName);
    setCustomerPhone(proj.customerPhone);
    setProjectNote(proj.note);
    pushToast("info", `"${proj.customerName}" এর কাজ পুনরায় লোড হয়েছে।`);
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await idbDeleteProject(id);
      await refreshProjects();
      pushToast("info", "প্রজেক্ট মুছে ফেলা হয়েছে।");
    } catch {
      pushToast("error", "প্রজেক্ট মুছে ফেলা যায়নি। আবার চেষ্টা করুন।");
    }
  };

  const handleRecordPrintBill = () => {
    if (effectiveCopies < 1) {
      pushToast("error", "ছবির সাইজ এই শিটে ধরছে না, তাই হিসাব যোগ করা যায়নি। সাইজ বা শিট বদলান।");
      return;
    }
    const qty = effectiveCopies;
    const entry: PrintHistoryEntry = {
      id: `bill-${Date.now()}`,
      customerName: customerName.trim() || "সাধারণ কাস্টমার",
      presetLabel: ALL_PRESET_LABELS[settings.preset] || settings.preset,
      sheetLabel: SHEET_OPTIONS.find((s) => s.id === settings.printSheet)?.label || settings.printSheet,
      copies: qty,
      unitPrice: Number(unitPrice) || 0,
      totalAmount: qty * (Number(unitPrice) || 0),
      createdAt: new Date().toISOString()
    };
    setPrintHistory((prev) => [entry, ...prev]);
    pushToast("success", `প্রিন্ট হিসাব যুক্ত হয়েছে: ${qty} কপি — ৳${entry.totalAmount}`);
  };

  const handleExportHistoryCsv = () => {
    if (printHistory.length === 0) {
      pushToast("warning", "প্রিন্ট হিসাব খালি — CSV এক্সপোর্টের মতো কিছু নেই।");
      return;
    }
    const header = "Date,Customer,Size,Sheet,Copies,Rate,Total\n";
    const rows = printHistory
      .map(
        (h) =>
          `"${new Date(h.createdAt).toLocaleString()}","${h.customerName.replace(/"/g, '""')}","${h.presetLabel}","${h.sheetLabel}",${h.copies},${h.unitPrice},${h.totalAmount}`
      )
      .join("\n");
    triggerBlobDownload(new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8;" }), "photo-studio-print-history.csv");
  };

  const filteredProjects = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.customerName.toLowerCase().includes(q) ||
        p.customerPhone.toLowerCase().includes(q) ||
        p.note.toLowerCase().includes(q) ||
        p.sourceName.toLowerCase().includes(q)
    );
  }, [projects, gallerySearch]);

  const totalBills = printHistory.length;
  const totalCopies = printHistory.reduce((acc, r) => acc + r.copies, 0);
  const totalIncome = printHistory.reduce((acc, r) => acc + r.totalAmount, 0);

  return (
    <div
      className={`w-full space-y-3 rounded-2xl ${dragOver ? "outline outline-2 outline-dashed outline-[#10b981] outline-offset-4" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleUploadFiles(e.dataTransfer.files); }}
    >
      {dragOver && <p className="rounded-lg bg-[#10b981]/15 px-3 py-2 text-center text-xs font-semibold text-[#10b981]">ছবি এখানে ছেড়ে দিন (Drop photos here)</p>}
      {/* Top Toolbar */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#f8fafc] sm:text-2xl">
            Photo Studio BD — পাসপোর্ট, স্ট্যাম্প ও প্রিন্ট শিট
          </h1>
          <p className="mt-0.5 text-xs text-[#94a3b8] sm:text-sm">
            ৩৫×৪৫ ও ৪০×৫০ মিমি পাসপোর্ট, ভিসা, স্ট্যাম্প, ব্যাচ প্রসেস, কাটিং মার্ক, PDF শিট, কাস্টমার গ্যালারি ও প্রিন্ট হিসাব।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#10b981] px-3.5 py-2 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white">
            <Upload className="h-3.5 w-3.5" />
            <span>ছবি আপলোড (একাধিক)</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              onChange={(e) => {
                void handleUploadFiles(e.target.files);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <button
            type="button"
            disabled={past.length === 0}
            onClick={handleUndo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#263445] bg-[#17212d] text-[#cbd5e1] disabled:opacity-40 hover:border-[#10b981]/50"
            title="Undo (আগের কাজ)"
            aria-label="Undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={handleRedo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#263445] bg-[#17212d] text-[#cbd5e1] disabled:opacity-40 hover:border-[#10b981]/50"
            title="Redo (পরের কাজ)"
            aria-label="Redo"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleSaveProject()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#10b981]/40 bg-[#10b981]/10 px-3 py-2 text-xs font-medium text-[#10b981] hover:bg-[#10b981]/20"
          >
            <Save className="h-3.5 w-3.5" />
            প্রজেক্ট সেভ
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2 text-xs text-[#cbd5e1] hover:border-[#10b981]/50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            রিসেট
          </button>
        </div>
      </div>

      {/* Always-visible labeled drag & drop area (live defect
          2026-12-23: previously only a banner while dragging, and the
          upload label disappeared once a photo was loaded). */}
      <label
        className={`no-print flex cursor-pointer flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-xl border-2 border-dashed px-4 py-2.5 text-center transition ${
          dragOver ? "border-[#10b981] bg-[#10b981]/15" : "border-[#263445] bg-[#111827] hover:border-[#10b981]/60"
        }`}
        aria-label="ছবি টেনে এনে এখানে ছাড়ুন অথবা ক্লিক করে আপলোড করুন"
      >
        <Upload className="h-5 w-5 text-[#10b981]" />
        <span className="text-xs font-semibold text-[#f8fafc]">
          ছবি টেনে এনে এখানে ছাড়ুন (Drag &amp; Drop)
        </span>
        <span className="text-[10px] text-[#94a3b8]">
          অথবা ক্লিক করে আপলোড করুন — একাধিক ছবি একসাথে, JPG/PNG/WebP, ১২ এমবির কম
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          onChange={(e) => {
            void handleUploadFiles(e.target.files);
            e.currentTarget.value = "";
          }}
        />
      </label>

      {/* Main Studio Grid */}
      <div className="grid w-full grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* LEFT: Tabbed Controls */}
        <section className="no-print space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-5 xl:col-span-4">
          {/* Control Tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#111827] p-1">
            {[
              { id: "size" as const, label: "সাইজ", icon: CheckSquare },
              { id: "edit" as const, label: "এডিট", icon: Sliders },
              { id: "sheet" as const, label: "প্রিন্ট শিট", icon: Layers }
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setControlTab(t.id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                    controlTab === t.id
                      ? "bg-[#10b981] text-[#0b1117]"
                      : "text-[#94a3b8] hover:text-[#f8fafc]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: SIZE & PRESETS */}
          {controlTab === "size" && (
            <div className="space-y-4">
              <div>
                <h2 className="mb-2 text-xs font-semibold text-[#10b981]">১. Passport Photo প্রিসেট</h2>
                <div className="grid grid-cols-2 gap-2">
                  {PASSPORT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateSettings({ preset: p.id })}
                      className={`rounded-lg border px-2.5 py-2 text-left transition ${
                        settings.preset === p.id
                          ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                          : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#3b4f67]"
                      }`}
                    >
                      <div className="text-xs font-semibold">{p.label}</div>
                      <div className="text-[10px] opacity-80">{p.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t border-[#263445] pt-3">
                <h2 className="mb-2 text-xs font-semibold text-[#10b981]">২. Stamp ও কাস্টম সাইজ</h2>
                <div className="grid grid-cols-2 gap-2">
                  {STAMP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateSettings({ preset: p.id })}
                      className={`rounded-lg border px-2.5 py-2 text-left transition ${
                        settings.preset === p.id
                          ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                          : "border-[#263445] bg-[#111827] text-[#cbd5e1] hover:border-[#3b4f67]"
                      }`}
                    >
                      <div className="text-xs font-semibold">{p.label}</div>
                      <div className="text-[10px] opacity-80">{p.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 border-t border-[#263445] pt-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#f8fafc]">কাস্টম প্রস্থ × উচ্চতা</h2>
                  <div className="flex items-center gap-1">
                    {(["mm", "cm", "in"] as PhotoUnit[]).map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => updateSettings({ unit: u })}
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          unit === u
                            ? "bg-[#10b981] text-[#0b1117]"
                            : "border border-[#263445] bg-[#111827] text-[#94a3b8]"
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-[#94a3b8]">
                    প্রস্থ ({unit})
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={unit === "mm" ? 1 : 0.1}
                      value={dimText.w ?? mmToUnit(dims.widthMm, unit)}
                      onChange={(e) => {
                        setDimText((t) => ({ ...t, w: e.target.value }));
                        const v = Number(e.target.value);
                        if (e.target.value !== "" && Number.isFinite(v) && v > 0) handleDimensionChange("w", v);
                      }}
                      onBlur={() => setDimText((t) => ({ ...t, w: undefined }))}
                      className="mt-1 h-8 w-full rounded-lg border border-[#263445] bg-[#111827] px-2.5 text-xs text-[#f8fafc] tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] text-[#94a3b8]">
                    উচ্চতা ({unit})
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={unit === "mm" ? 1 : 0.1}
                      value={dimText.h ?? mmToUnit(dims.heightMm, unit)}
                      onChange={(e) => {
                        setDimText((t) => ({ ...t, h: e.target.value }));
                        const v = Number(e.target.value);
                        if (e.target.value !== "" && Number.isFinite(v) && v > 0) handleDimensionChange("h", v);
                      }}
                      onBlur={() => setDimText((t) => ({ ...t, h: undefined }))}
                      className="mt-1 h-8 w-full rounded-lg border border-[#263445] bg-[#111827] px-2.5 text-xs text-[#f8fafc] tabular-nums"
                    />
                  </label>
                </div>

                <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
                  <span>অনুপাত বজায় রাখুন (Aspect Ratio)</span>
                  <input
                    type="checkbox"
                    checked={settings.lockAspect ?? true}
                    onChange={(e) => updateSettings({ lockAspect: e.target.checked })}
                    className="accent-[#10b981]"
                  />
                </label>

                <div className="flex items-center justify-between rounded-lg bg-[#111827] px-3 py-2 text-[11px] text-[#94a3b8] tabular-nums">
                  <span>{outW}×{outH} px ({dims.widthMm}×{dims.heightMm}mm)</span>
                  <select
                    value={settings.dpi}
                    onChange={(e) => updateSettings({ dpi: Number(e.target.value) })}
                    className="rounded border border-[#263445] bg-[#17212d] px-2 py-0.5 text-[11px] text-[#f8fafc]"
                  >
                    <option value={150}>150 DPI</option>
                    <option value={300}>300 DPI</option>
                    <option value={600}>600 DPI</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: EDITING & BACKGROUND */}
          {controlTab === "edit" && (
            <div className="space-y-4">
              {/* 100% Free AI Background Removal */}
              <div className="space-y-2.5 rounded-xl border border-[#10b981]/35 bg-[#10b981]/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#10b981]">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>ফ্রি AI ব্যাকগ্রাউন্ড রিমুভ</span>
                  </div>
                  <span className="rounded bg-[#10b981]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#10b981]">
                    ১০০% ফ্রি
                  </span>
                </div>
                <p className="text-[10px] leading-relaxed text-[#cbd5e1]">
                  সরাসরি আপনার ব্রাউজারেই AI দিয়ে মানুষের ব্যাকগ্রাউন্ড রিমুভ হয় — কোনো ক্রেডিট বা API কী লাগে না।
                </p>

                <div>
                  <div className="flex justify-between text-[10px] text-[#cbd5e1] tabular-nums">
                    <span>এজ স্মুথ / স্মুথ এজ (Smooth Edge)</span>
                    <span>{aiEdgeSoftness}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    value={aiEdgeSoftness}
                    onChange={(e) => setAiEdgeSoftness(Number(e.target.value))}
                    className="w-full accent-[#10b981]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[10px] text-[#cbd5e1] tabular-nums">
                    <span>ফেদার (Feather Edge)</span><span>{featherPx}px</span>
                  </div>
                  <input type="range" min={0} max={4} step={1} value={featherPx} onChange={(e) => setFeatherPx(Number(e.target.value))} className="w-full accent-[#10b981]" aria-label="ফেদার" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!sourceUrl || aiBgBusy || premiumBusy}
                    onClick={() => void handleFreeAiBgRemove()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-2 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white disabled:opacity-50"
                  >
                    {aiBgBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>কাজ চলছে...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{aiCutoutPngUrl ? "আবার রিমুভ করুন" : "AI ব্যাকগ্রাউন্ড রিমুভ"}</span>
                      </>
                    )}
                  </button>
                  {originalBackupUrl && (
                    <button
                      type="button"
                      disabled={aiBgBusy}
                      onClick={handleRestoreOriginal}
                      className="rounded-lg border border-[#263445] bg-[#111827] px-2.5 py-2 text-[11px] font-medium text-[#cbd5e1] hover:text-[#f8fafc]"
                    >
                      আসল ছবি
                    </button>
                  )}
                </div>

                {aiCutoutPngUrl && !aiBgBusy && (
                  <p className="text-[10px] text-[#94a3b8]">এজ স্মুথনেস বদলালে আবার “রিমুভ করুন” চাপুন।</p>
                )}
                {aiBgStatus && (
                  <p className="text-[10px] font-medium text-[#a7f3d0]">{aiBgStatus}</p>
                )}
                {aiBgError && (
                  <p className="text-[10px] font-medium text-rose-400">{aiBgError}</p>
                )}

                {aiCutoutPngUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        aiCutoutPngUrl,
                        `cutout-transparent-${(sourceName || "photo").replace(/\.[^.]+$/, "")}.png`
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] py-1.5 text-[11px] font-medium text-[#f8fafc] hover:border-[#10b981]/50"
                  >
                    <Download className="h-3 w-3 text-[#10b981]" />
                    স্বচ্ছ PNG (Transparent) ডাউনলোড
                  </button>
                )}

                {aiCutoutPngUrl && (
                  <div className="space-y-2 rounded-lg border border-[#263445] bg-[#111827] p-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBrushOn((v) => !v)}
                        className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                          brushOn
                            ? "bg-[#10b981] text-[#0b1117]"
                            : "border border-[#10b981]/50 text-[#10b981] hover:bg-[#10b981]/15"
                        }`}
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        ফাঁক পরিষ্কার ব্রাশ
                      </button>
                      <button
                        type="button"
                        disabled={brushUndo.length === 0}
                        onClick={handleBrushUndo}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#263445] px-2.5 py-2 text-[11px] font-medium text-[#cbd5e1] hover:text-[#f8fafc] disabled:opacity-40"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        আনডু
                      </button>
                      <button type="button" disabled={brushRedo.length === 0} onClick={handleBrushRedo} className="inline-flex items-center gap-1 rounded-lg border border-[#263445] px-2.5 py-2 text-[11px] font-medium text-[#cbd5e1] disabled:opacity-40"><Redo2 className="h-3.5 w-3.5" />রিডু</button>
                    </div>
                    {brushOn && (
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => setBrushMode("erase")} className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold ${brushMode === "erase" ? "bg-rose-500 text-white" : "border border-[#263445] text-[#cbd5e1]"}`}>মুছুন (Erase)</button>
                        <button type="button" onClick={() => setBrushMode("restore")} className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold ${brushMode === "restore" ? "bg-[#10b981] text-[#0b1117]" : "border border-[#263445] text-[#cbd5e1]"}`}>ফিরিয়ে আনুন (Restore)</button>
                      </div>
                    )}
                    {brushOn && (
                      <>
                        <p className="text-[10px] leading-relaxed text-[#94a3b8]">
                          বাহু ও শরীরের ফাঁকে রঙিন অংশ থেকে গেলে তার ওপর ব্রাশ ঘষুন — অংশটি স্বচ্ছ হয়ে যাবে।
                        </p>
                        <div>
                          <div className="flex justify-between text-[10px] text-[#cbd5e1] tabular-nums">
                            <span>ব্রাশের মাপ</span>
                            <span>{brushSize}</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={140}
                            value={brushSize}
                            onChange={(e) => setBrushSize(Number(e.target.value))}
                            className="w-full accent-[#10b981]"
                            aria-label="ব্রাশের মাপ"
                          />
                        </div>
                        <canvas
                          ref={brushCanvasRef}
                          onPointerDown={handleBrushDown}
                          onPointerMove={(e) => {
                            if (brushPaintingRef.current) brushPaint(e);
                          }}
                          onPointerUp={handleBrushUp}
                          onPointerCancel={handleBrushUp}
                          className="max-h-80 w-full cursor-crosshair touch-none rounded-lg border border-[#263445]"
                          style={{
                            backgroundImage:
                              "repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%)",
                            backgroundSize: "16px 16px"
                          }}
                          aria-label="ফাঁক পরিষ্কার ব্রাশ ক্যানভাস"
                        />
                      </>
                    )}
                  </div>
                )}
              </div>


              {/* Premium server AI background removal (Gemini, coins) */}
              <div className="space-y-2.5 rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#fbbf24]">
                    <Coins className="h-3.5 w-3.5" />
                    <span>AI দিয়ে নিখুঁত ব্যাকগ্রাউন্ড রিমুভ</span>
                  </div>
                  <span className="rounded bg-[#f59e0b]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#fbbf24]">
                    {premiumCost} AI Coin
                  </span>
                </div>
                <p className="text-[10px] leading-relaxed text-[#cbd5e1]">
                  সার্ভারের শক্তিশালী AI পুরো ব্যাকগ্রাউন্ড সরিয়ে বাছাই করা রঙ বসায় — বাহু ও শরীরের ফাঁকের অংশসহ। মানুষ, মুখ, চুল ও পোশাক হুবহু থাকে। ফলাফল সলিড রঙের ব্যাকগ্রাউন্ডে আসে; স্বচ্ছ (Transparent) PNG লাগলে উপরের ফ্রি মোড ব্যবহার করুন। ব্যর্থ হলে কয়েন স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হবে। ব্যাল্যান্স: {credits} কয়েন। {briaConfigured ? "BRIA RMBG-3.0 চালু আছে — সেরা মানের কাটআউট আসবে।" : "BRIA RMBG-3.0 চালাতে Secrets-এ BRIA_API_TOKEN বসান (মডেলটি সরাসরি ব্রাউজারে চলে না); ততক্ষণ Gemini চলবে।"}
                </p>
                {premiumConfigured === false && (
                  <p className="rounded-lg border border-[#f59e0b]/40 bg-[#0b1117]/40 px-2.5 py-2 text-[10px] leading-relaxed text-[#fde68a]">
                    Gemini API key বসানো হয়নি — তাই প্রিমিয়াম রিমুভ এখন বন্ধ, কয়েনও কাটবে না। চালু করতে Google AI Studio-তে এই অ্যাপের Secrets / Environment variables-এ <span className="font-mono font-semibold">GEMINI_API_KEY</span> নামে Gemini API key বসিয়ে অ্যাপ রিস্টার্ট করুন। ততক্ষণ উপরের ফ্রি AI রিমুভ ব্যবহার করুন।
                  </p>
                )}
                <button
                  type="button"
                  disabled={!sourceUrl || premiumBusy || aiBgBusy || premiumConfigured === false}
                  onClick={() => void handlePremiumAiBgRemove()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#f59e0b] px-3 py-2 text-xs font-semibold text-[#0b1117] transition hover:bg-[#d97706] hover:text-white disabled:opacity-50"
                >
                  {premiumBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>AI কাজ করছে...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{premiumDone ? "আবার নিখুঁত রিমুভ করুন" : `নিখুঁত রিমুভ করুন (${premiumCost} AI Coin)`}</span>
                    </>
                  )}
                </button>
                {premiumStatus && (
                  <p className="text-[10px] font-medium text-[#fde68a]">{premiumStatus}</p>
                )}
                {premiumError && (
                  <p className="text-[10px] font-medium text-rose-400">{premiumError}</p>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#f8fafc]">
                  <span>ব্যাকগ্রাউন্ড রঙ (White / Sky Blue / Red)</span>
                  <label className="inline-flex items-center gap-1.5 text-[10px] font-normal text-[#94a3b8]">
                    <span>কালার ফিল</span>
                    <input
                      type="checkbox"
                      checked={settings.simulatedBgReplace}
                      onChange={(e) => updateSettings({ simulatedBgReplace: e.target.checked })}
                      className="accent-[#10b981]"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {BG_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() =>
                        updateSettings({
                          bgColor: c.hex,
                          ...(aiCutoutPngUrl ? { simulatedBgReplace: false } : {})
                        })
                      }
                      title={c.label}
                      aria-label={c.label}
                      className={`h-7 w-7 rounded-md border-2 transition ${
                        settings.bgColor === c.hex ? "scale-105 border-[#10b981]" : "border-[#263445]"
                      }`}
                      style={c.hex === "transparent" ? { backgroundImage: "repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%)", backgroundSize: "10px 10px" } : { backgroundColor: c.hex }}
                    />
                  ))}
                  {/* Labeled custom-color picker (live defect 2026-12-23:
                      bare unlabeled swatch, picker not discoverable).
                      Value is normalized to #rrggbb — a color input with
                      an invalid value silently refuses to open/change. */}
                  <label
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border-2 px-2 py-1 text-[10px] font-semibold transition ${
                      !BG_COLORS.some((c) => c.hex === settings.bgColor)
                        ? "border-[#10b981] text-[#10b981]"
                        : "border-[#263445] text-[#cbd5e1] hover:border-[#10b981]/60"
                    }`}
                    title="কাস্টম রঙ বাছাই করুন (Custom Color)"
                  >
                    <input
                      type="color"
                      aria-label="কাস্টম রঙ (Custom Color)"
                      value={normalizeHexColor(settings.bgColor, "#ffffff")}
                      onChange={(e) =>
                        updateSettings({
                          bgColor: e.target.value,
                          ...(aiCutoutPngUrl ? { simulatedBgReplace: false } : {})
                        })
                      }
                      className="h-5 w-7 cursor-pointer rounded border border-[#263445] bg-transparent p-0"
                    />
                    <span>কাস্টম রঙ (Custom)</span>
                    <span className="font-mono uppercase">{normalizeHexColor(settings.bgColor, "#ffffff")}</span>
                  </label>
                </div>
                {settings.simulatedBgReplace && (
                  <div className="mt-2">
                    <p className="mb-1.5 text-[10px] leading-relaxed text-[#fcd34d]">
                      কালার ফিল AI নয় — এটি ধারের রঙের কাছাকাছি সব রঙ বদলে দেয়, তাই একই রঙের পোশাকেও লাগতে পারে। ভালো ফলাফলের জন্য উপরের ফ্রি AI ব্যাকগ্রাউন্ড রিমুভ ব্যবহার করুন।
                    </p>
                    <div className="flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                      <span>সহনশীলতা (Tolerance)</span>
                      <span>{settings.bgTolerance}</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={80}
                      value={settings.bgTolerance}
                      onChange={(e) => updateSettings({ bgTolerance: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-[#263445] pt-3">
                <div className="flex flex-wrap gap-2">
                  {/* Always APPLY Auto Fit (live defect 2026-12-23: a
                      second click toggled it OFF into whole-photo
                      contain — letterboxed, head too small). */}
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({ autoFit: true, offsetX: 0, offsetY: 0, zoom: 100 })
                    }
                    className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                      settings.autoFit
                        ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                        : "border-[#263445] bg-[#111827] text-[#cbd5e1]"
                    }`}
                  >
                    অটো ফিট (Auto Fit)
                  </button>
                  <button type="button" onClick={() => updateSettings({ offsetX: 0, offsetY: 0, zoom: 100, autoFit: true, showFaceGuide: true })} className="flex-1 rounded-lg border border-[#263445] bg-[#111827] py-1.5 text-xs font-medium text-[#cbd5e1]">ফেস সেন্টার (Face Center)</button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ rotate: (settings.rotate + 270) % 360 })}
                    className="inline-flex h-8 w-9 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#cbd5e1]"
                    title="৯০° বামে ঘোরান"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ rotate: (settings.rotate + 90) % 360 })}
                    className="inline-flex h-8 w-9 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#cbd5e1]"
                    title="৯০° ডানে ঘোরান"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ flipHorizontal: !settings.flipHorizontal })}
                    className={`inline-flex h-8 w-9 items-center justify-center rounded-lg border bg-[#111827] ${
                      settings.flipHorizontal ? "border-[#10b981] text-[#10b981]" : "border-[#263445] text-[#cbd5e1]"
                    }`}
                    title="উল্টান"
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {[
                  { key: "zoom" as const, label: "জুম / মাথার মাপ / ক্রপ (Zoom · Head Size · Crop)", min: 50, max: 240, val: settings.zoom, unit: "%" },
                  { key: "offsetX" as const, label: "ফেস অবস্থান (X)", min: -45, max: 45, val: settings.offsetX, unit: "%" },
                  { key: "offsetY" as const, label: "ফেস অবস্থান (Y)", min: -45, max: 45, val: settings.offsetY, unit: "%" },
                  { key: "fineRotate" as const, label: "সূক্ষ্ম সোজা করা", min: -15, max: 15, val: settings.fineRotate ?? 0, unit: "°" },
                  { key: "brightness" as const, label: "ব্রাইটনেস", min: 50, max: 160, val: settings.brightness, unit: "%" },
                  { key: "contrast" as const, label: "কন্ট্রাস্ট", min: 50, max: 160, val: settings.contrast, unit: "%" },
                  { key: "saturation" as const, label: "কালার কারেকশন (Saturation)", min: 0, max: 180, val: settings.saturation ?? 100, unit: "%" },
                  { key: "warmth" as const, label: "ফটো রিটাচ / ওয়ার্মথ", min: 0, max: 35, val: settings.warmth ?? 0, unit: "%" }
                ].map((sl) => (
                  <div key={sl.key}>
                    <div className="flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                      <span>{sl.label}</span>
                      <span>{sl.val}{sl.unit}</span>
                    </div>
                    <input
                      type="range"
                      min={sl.min}
                      max={sl.max}
                      value={sl.val}
                      onChange={(e) => updateSettings({ [sl.key]: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                ))}

                <div className="space-y-2 border-t border-[#263445] pt-2">
                  <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
                    <span>ফেস গাইডলাইন (ওভাল)</span>
                    <input
                      type="checkbox"
                      checked={settings.showFaceGuide ?? false}
                      onChange={(e) => updateSettings({ showFaceGuide: e.target.checked })}
                      className="accent-[#10b981]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
                    <span>ছবির বর্ডার</span>
                    <div className="flex items-center gap-2">
                      {settings.border && (
                        <input
                          type="color"
                          value={settings.borderColor}
                          onChange={(e) => updateSettings({ borderColor: e.target.value })}
                          className="h-5 w-6 cursor-pointer rounded border border-[#263445] bg-transparent"
                        />
                      )}
                      <input
                        type="checkbox"
                        checked={settings.border}
                        onChange={(e) => updateSettings({ border: e.target.checked })}
                        className="accent-[#10b981]"
                      />
                    </div>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: PRINT SHEET */}
          {controlTab === "sheet" && (
            <div className="space-y-4">
              <div>
                <h2 className="mb-2 text-xs font-semibold text-[#10b981]">প্রিন্ট পেপার সাইজ</h2>
                <div className="grid grid-cols-2 gap-2">
                  {SHEET_OPTIONS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => updateSettings({ printSheet: s.id })}
                      className={`rounded-lg border px-2.5 py-2 text-left transition ${
                        settings.printSheet === s.id
                          ? "border-[#10b981] bg-[#10b981]/15 text-[#10b981]"
                          : "border-[#263445] bg-[#111827] text-[#cbd5e1]"
                      }`}
                    >
                      <div className="text-xs font-semibold">{s.label}</div>
                      <div className="text-[10px] opacity-80">{s.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {settings.printSheet !== "single" && (
                <div className="space-y-3 border-t border-[#263445] pt-3">
                  {capacity.maxFit < 1 && (
                    <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-300">
                      ছবির সাইজ এই শিটে ধরছে না। ছবির সাইজ ছোট করুন, মার্জিন কমান অথবা বড় শিট বেছে নিন।
                    </p>
                  )}
                  <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
                    <span>মোট ধারণক্ষমতা: {capacity.cols}×{capacity.rows} = {capacity.maxFit} কপি</span>
                    <button
                      type="button"
                      onClick={() => updateSettings({ copies: capacity.maxFit })}
                      className="rounded bg-[#10b981]/15 px-2 py-0.5 text-[11px] font-medium text-[#10b981] hover:bg-[#10b981]/25"
                    >
                      সর্বোচ্চ পূর্ণ করুন
                    </button>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                      <span>ছবির সংখ্যা (Photo Quantity)</span>
                      <span>{effectiveCopies} কপি</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={Math.max(1, capacity.maxFit)}
                      value={Math.min(settings.copies, Math.max(1, capacity.maxFit))}
                      onChange={(e) => updateSettings({ copies: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>

                  {settings.printSheet === "4x6" && settings.preset === "passport-bd" && capacity.maxFit < 6 && (
                    <p className="text-[11px] leading-relaxed text-[#94a3b8]">
                      টিপস: 4R শিটে ৬ কপি পেতে মার্জিন ২mm ও গ্যাপ ২mm করুন।
                    </p>
                  )}
                  <div>
                    <div className="flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                      <span>ছবির মাঝখানের ফাঁকা (Gap)</span>
                      <span>{settings.gapMm ?? 3} mm</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      value={settings.gapMm ?? 3}
                      onChange={(e) => updateSettings({ gapMm: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] text-[#94a3b8] tabular-nums">
                      <span>পেজ মার্জিন (Margin)</span>
                      <span>{settings.marginMm ?? 6} mm</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={20}
                      step={1}
                      value={settings.marginMm ?? 6}
                      onChange={(e) => updateSettings({ marginMm: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>

                  <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
                    <span>Auto Photo Arrange (মাঝে সাজান)</span>
                    <input
                      type="checkbox"
                      checked={settings.autoArrange ?? true}
                      onChange={(e) => updateSettings({ autoArrange: e.target.checked })}
                      className="accent-[#10b981]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-[#cbd5e1]">
                    <span>কাটিং মার্ক (Cutting Marks)</span>
                    <input
                      type="checkbox"
                      checked={settings.cuttingMarks ?? true}
                      onChange={(e) => updateSettings({ cuttingMarks: e.target.checked })}
                      className="accent-[#10b981]"
                    />
                  </label>
                </div>
              )}

              <div className="border-t border-[#263445] pt-3">
                <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
                  <span>JPG/WebP এক্সপোর্ট কোয়ালিটি</span>
                  <select
                    value={settings.exportQuality ?? 0.98}
                    onChange={(e) => updateSettings({ exportQuality: Number(e.target.value) })}
                    className="rounded border border-[#263445] bg-[#111827] px-2 py-1 text-xs text-[#f8fafc]"
                  >
                    <option value={0.85}>স্ট্যান্ডার্ড (85%)</option>
                    <option value={0.92}>হাই কোয়ালিটি (92%)</option>
                    <option value={0.98}>সর্বোচ্চ হাই কোয়ালিটি (98%)</option>
                    <option value={1}>সর্বোচ্চ রেজুলেশন (100%)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Customer Metadata Strip */}
          <div className="space-y-2 border-t border-[#263445] pt-3">
            <h3 className="text-[11px] font-semibold text-[#94a3b8]">কাস্টমার ও হিসাব তথ্য</h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="কাস্টমারের নাম"
                className="h-8 rounded-lg border border-[#263445] bg-[#111827] px-2.5 text-xs text-[#f8fafc] placeholder-[#64748b]"
              />
              <input
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="মোবাইল নম্বর"
                className="h-8 rounded-lg border border-[#263445] bg-[#111827] px-2.5 text-xs text-[#f8fafc] placeholder-[#64748b]"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="flex flex-1 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-2.5 py-1 text-[11px] text-[#94a3b8]">
                <span>দর/কপি ৳</span>
                <input
                  type="number"
                  min={0}
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(Number(e.target.value))}
                  className="w-full bg-transparent text-xs font-semibold text-[#f8fafc] focus:outline-none tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={handleRecordPrintBill}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#10b981]/15 px-2.5 text-[11px] font-semibold text-[#10b981] hover:bg-[#10b981]/25"
              >
                <Plus className="h-3.5 w-3.5" />
                হিসাব (৳{estimatedBill})
              </button>
            </div>
          </div>
        </section>

        {/* RIGHT: Live Previews + Batch + Export */}
        <section className="min-w-0 space-y-4 lg:col-span-7 xl:col-span-8">
          <div data-sticky-preview className="studio-sticky-preview grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Single Crop Preview */}
            <div className="no-print flex flex-col items-center justify-center rounded-2xl border border-[#263445] bg-[#111827] p-5">
              <div className="mb-3 flex w-full items-center justify-between text-xs text-[#94a3b8]">
                <span>একক প্রিভিউ ({dims.widthMm}×{dims.heightMm}mm)</span>
                {sourceName && <span className="max-w-[140px] truncate">{sourceName}</span>}
              </div>

              {sourceUrl ? (
                <div className="relative inline-flex max-w-full items-center justify-center">
                  <canvas
                    ref={previewRef}
                    className="max-h-72 max-w-full rounded-lg border border-[#263445] bg-white shadow-lg"
                  />
                  {settings.showFaceGuide && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      aria-hidden="true"
                    >
                      {/* Head guide = Auto Fit passport framing target:
                          crown at 5%, crown-to-chin 62% of frame height
                          (chin at 67%), width from head aspect (~0.85)
                          for this photo size — aligned to the head, not
                          the torso (live defect 2026-12-23). */}
                      <div
                        className="absolute left-1/2 top-[5%] h-[62%] -translate-x-1/2 rounded-full border-2 border-dashed border-[#10b981]/80"
                        style={{ width: `${Math.min(88, 52.7 * (dims.heightMm / dims.widthMm))}%` }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <label className="flex h-64 w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#263445] bg-[#0b1117] text-center hover:border-[#10b981]/50">
                  <Upload className="h-7 w-7 text-[#10b981]" />
                  <span className="mt-2 text-xs font-medium text-[#f8fafc]">পাসপোর্ট বা স্ট্যাম্প ছবি আপলোড করুন</span>
                  <span className="mt-1 text-[10px] text-[#64748b]">একাধিক ছবিও একসাথে নির্বাচন করা যাবে</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      void handleUploadFiles(e.target.files);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              )}

              <div className="mt-4 flex w-full flex-col gap-2">
                <button
                  type="button"
                  disabled={!sourceUrl || aiBgBusy || premiumBusy}
                  onClick={() => void handleFreeAiBgRemove()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#10b981]/50 bg-[#10b981]/15 py-2 text-xs font-semibold text-[#10b981] transition hover:bg-[#10b981] hover:text-[#0b1117] disabled:opacity-50"
                >
                  {aiBgBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{aiBgStatus || "রিমুভ হচ্ছে..."}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>ফ্রি AI ব্যাকগ্রাউন্ড রিমুভ</span>
                    </>
                  )}
                </button>
                <div className="flex w-full gap-2">
                  <button
                    type="button"
                    disabled={!sourceUrl || rendering}
                    onClick={() => void handleExport("png", false)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#10b981] py-2 text-xs font-semibold text-[#0b1117] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    একক PNG
                  </button>
                  <button
                    type="button"
                    disabled={!sourceUrl || rendering}
                    onClick={() => void handleExport("jpeg", false)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    একক JPG
                  </button>
                  <button
                    type="button"
                    disabled={!sourceUrl || rendering}
                    onClick={() => void handleExport("webp", false)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    একক WebP
                  </button>
                </div>
              </div>
            </div>

            {/* Print Sheet Preview */}
            <div className="print-only-sheet flex flex-col items-center justify-center rounded-2xl border border-[#263445] bg-[#111827] p-5">
              <div className="no-print mb-3 flex w-full items-center justify-between text-xs text-[#94a3b8]">
                <span>
                  প্রিন্ট শিট ({SHEET_OPTIONS.find((s) => s.id === settings.printSheet)?.label})
                </span>
                <span className="tabular-nums">{settings.dpi} DPI</span>
              </div>

              {sourceUrl ? (
                <canvas
                  ref={sheetPreviewRef}
                  className="max-h-72 max-w-full rounded-lg border border-[#263445] bg-white shadow-lg"
                />
              ) : (
                <div className="flex h-64 w-full items-center justify-center rounded-xl border border-dashed border-[#263445] bg-[#0b1117] px-4 text-center text-xs text-[#64748b]">
                  ছবি আপলোড করলে এখানে কাটিং মার্কসহ প্রিন্ট শিট দেখা যাবে
                </div>
              )}

              <div className="no-print mt-4 grid w-full grid-cols-2 gap-2 sm:grid-cols-5">
                <button
                  type="button"
                  disabled={!sourceUrl || rendering}
                  onClick={() => void handleExport("png", true)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-[11px] font-medium text-[#f8fafc] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  PNG
                </button>
                <button
                  type="button"
                  disabled={!sourceUrl || rendering}
                  onClick={() => void handleExport("jpeg", true)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#10b981] py-2 text-[11px] font-semibold text-[#0b1117] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  JPG
                </button>
                <button
                  type="button"
                  disabled={!sourceUrl || rendering}
                  onClick={() => void handleExport("webp", true)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-[11px] font-medium text-[#f8fafc] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  WebP
                </button>
                <button
                  type="button"
                  disabled={!sourceUrl || rendering}
                  onClick={() => void handleExport("pdf", true)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#10b981]/50 bg-[#10b981]/10 py-2 text-[11px] font-semibold text-[#10b981] disabled:opacity-50"
                >
                  <FileDown className="h-3 w-3" />
                  PDF শিট
                </button>
                <button
                  type="button"
                  disabled={!sourceUrl}
                  onClick={() => void handlePrint()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-[11px] font-medium text-[#f8fafc] disabled:opacity-50"
                >
                  <Printer className="h-3 w-3" />
                  প্রিন্ট
                </button>
              </div>
            </div>
          </div>

        {originalBackupUrl && aiCutoutPngUrl && (
          <section className="no-print rounded-2xl border border-[#263445] bg-[#17212d] p-4 ">
            <h2 className="mb-2 text-xs font-semibold text-[#10b981]">আগে / পরে (Original / Result)</h2>
            <div className="grid grid-cols-2 gap-3">
              <figure><img src={originalBackupUrl} alt="আসল ছবি" className="max-h-64 w-full rounded-lg object-contain bg-[#111827]" /><figcaption className="mt-1 text-center text-[11px] text-[#94a3b8]">আসল (Original)</figcaption></figure>
              <figure><img src={aiCutoutPngUrl} alt="ব্যাকগ্রাউন্ড রিমুভ ফল" className="max-h-64 w-full rounded-lg object-contain" style={{ backgroundImage: "repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%)", backgroundSize: "16px 16px" }} /><figcaption className="mt-1 text-center text-[11px] text-[#94a3b8]">ফলাফল (Result)</figcaption></figure>
            </div>
          </section>
        )}

          {/* Batch Processing Queue */}
          {batchQueue.length > 0 && (
            <div className="no-print rounded-2xl border border-[#263445] bg-[#17212d] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#f8fafc]">
                  ব্যাচ প্রসেস কিউ ({batchQueue.length}টি ছবি)
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => void handleBatchExport("zip-free-jpg")}
                    className="rounded-lg border border-[#263445] bg-[#111827] px-3 py-1.5 text-[11px] font-medium text-[#f8fafc] hover:border-[#10b981]/50 disabled:opacity-50"
                  >
                    {batchBusy ? "প্রসেসিং..." : "সব JPG ডাউনলোড"}
                  </button>
                  <button type="button" disabled={batchBgBusy} onClick={() => void handleBatchBgRemove()} className="rounded-lg bg-[#10b981] px-2.5 py-1 text-[11px] font-semibold text-[#0b1117] disabled:opacity-50">{batchBgBusy ? "রিমুভ হচ্ছে..." : "সব ছবির ব্যাকগ্রাউন্ড রিমুভ"}</button>
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => void handleBatchExport("combined-pdf")}
                    className="rounded-lg bg-[#10b981] px-3 py-1.5 text-[11px] font-semibold text-[#0b1117] disabled:opacity-50"
                  >
                    সবগুলো ১টি PDF শিটে
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchQueue([])}
                    className="rounded-lg border border-[#263445] px-2.5 py-1.5 text-[11px] text-[#94a3b8] hover:text-[#ef4444]"
                  >
                    ক্লিয়ার
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pb-1">
                {batchQueue.map((item) => (
                  <div
                    key={item.id}
                    className={`relative shrink-0 overflow-hidden rounded-lg border ${
                      sourceUrl === item.dataUrl ? "border-[#10b981]" : "border-[#263445]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        clearAiState();
                        setPhotoSource(item.dataUrl, item.name);
                      }}
                      className="block"
                      title={item.name}
                    >
                      <img src={item.dataUrl} alt={item.name} className="h-14 w-12 object-cover" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchQueue((prev) => prev.filter((x) => x.id !== item.id))}
                      className="absolute right-0.5 top-0.5 rounded-full bg-[#0b1117]/80 p-0.5 text-[#f8fafc] hover:text-[#ef4444]"
                      aria-label="সরান"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Bottom Tabbed Manager: Recent Projects / Customer Gallery & Print History */}
          <div className="no-print rounded-2xl border border-[#263445] bg-[#17212d] p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#263445] pb-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setBottomTab("gallery")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    bottomTab === "gallery"
                      ? "bg-[#10b981]/15 text-[#10b981]"
                      : "text-[#94a3b8] hover:text-[#f8fafc]"
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  রিসেন্ট প্রজেক্ট ও কাস্টমার গ্যালারি ({projects.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBottomTab("history")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    bottomTab === "history"
                      ? "bg-[#10b981]/15 text-[#10b981]"
                      : "text-[#94a3b8] hover:text-[#f8fafc]"
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  প্রিন্ট হিসাব ({printHistory.length})
                </button>
              </div>

              {bottomTab === "gallery" ? (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94a3b8]" />
                  <input
                    type="text"
                    value={gallerySearch}
                    onChange={(e) => setGallerySearch(e.target.value)}
                    placeholder="কাস্টমার খুঁজুন..."
                    className="h-7 w-44 rounded-lg border border-[#263445] bg-[#111827] pl-8 pr-2 text-xs text-[#f8fafc]"
                  />
                </div>
              ) : (
                printHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportHistoryCsv}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#263445] bg-[#111827] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] hover:border-[#10b981]/50"
                  >
                    <Download className="h-3 w-3" />
                    CSV এক্সপোর্ট
                  </button>
                )
              )}
            </div>

            {bottomTab === "gallery" && (
              <div>
                <div className="mb-3 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={projectNote}
                    onChange={(e) => setProjectNote(e.target.value)}
                    placeholder="প্রজেক্ট নোট (ঐচ্ছিক, যেমন: পাসপোর্ট + ৪ কপি স্ট্যাম্প)"
                    className="h-8 flex-1 rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc] placeholder-[#64748b]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveProject()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#10b981] px-3 text-xs font-semibold text-[#0b1117]"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    কাস্টমার গ্যালারিতে সেভ
                  </button>
                </div>

                {filteredProjects.length === 0 ? (
                  <div className="rounded-xl bg-[#111827] py-8 text-center text-xs text-[#64748b]">
                    এখনও কোনো প্রজেক্ট সেভ করা হয়নি। ছবি এডিট করে &ldquo;প্রজেক্ট সেভ&rdquo; বাটনে ক্লিক করলে এখানে থাকবে।
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                    {filteredProjects.map((proj) => (
                      <div
                        key={proj.id}
                        className="flex gap-3 rounded-xl border border-[#263445] bg-[#111827] p-2.5"
                      >
                        <img
                          src={proj.thumbnailDataUrl}
                          alt={proj.customerName}
                          className="h-16 w-14 shrink-0 rounded-lg border border-[#263445] object-cover"
                        />
                        <div className="flex min-w-0 flex-1 flex-col justify-between">
                          <div>
                            <div className="truncate text-xs font-semibold text-[#f8fafc]">
                              {proj.customerName}
                            </div>
                            <div className="truncate text-[10px] text-[#94a3b8]">
                              {proj.customerPhone || ALL_PRESET_LABELS[proj.settings.preset]}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => handleRestoreProject(proj)}
                              className="rounded bg-[#10b981]/15 px-2 py-0.5 text-[10px] font-semibold text-[#10b981] hover:bg-[#10b981]/25"
                            >
                              খুলুন
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProject(proj.id)}
                              className="rounded p-1 text-[#64748b] hover:text-[#ef4444]"
                              aria-label="মুছে ফেলুন"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {bottomTab === "history" && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-[#111827] p-3">
                    <div className="text-[10px] text-[#94a3b8]">মোট কাজ</div>
                    <div className="text-base font-bold text-[#f8fafc] tabular-nums">{totalBills}</div>
                  </div>
                  <div className="rounded-xl bg-[#111827] p-3">
                    <div className="text-[10px] text-[#94a3b8]">মোট কপি</div>
                    <div className="text-base font-bold text-[#f8fafc] tabular-nums">{totalCopies}</div>
                  </div>
                  <div className="rounded-xl bg-[#111827] p-3">
                    <div className="text-[10px] text-[#94a3b8]">মোট আয়</div>
                    <div className="text-base font-bold text-[#10b981] tabular-nums">৳{totalIncome}</div>
                  </div>
                </div>

                {printHistory.length === 0 ? (
                  <div className="rounded-xl bg-[#111827] py-8 text-center text-xs text-[#64748b]">
                    এখনও কোনো প্রিন্ট হিসাব নেই। বাম পাশের &ldquo;হিসাব&rdquo; বাটনে ক্লিক করে কপি ও টাকার হিসাব রাখুন।
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-[#263445]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#111827] text-[11px] text-[#94a3b8]">
                        <tr>
                          <th className="px-3 py-2">কাস্টমার</th>
                          <th className="px-3 py-2">সাইজ / শিট</th>
                          <th className="px-3 py-2 text-right">কপি</th>
                          <th className="px-3 py-2 text-right">টাকা</th>
                          <th className="px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#263445]/60 bg-[#0b1117]/40 text-[#cbd5e1]">
                        {printHistory.map((row) => (
                          <tr key={row.id}>
                            <td className="px-3 py-2 font-medium text-[#f8fafc]">
                              <div className="flex items-center gap-1.5">
                                <Receipt className="h-3 w-3 shrink-0 text-[#10b981]" />
                                <span className="truncate">{row.customerName}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-[11px] text-[#94a3b8]">
                              {row.presetLabel} • {row.sheetLabel}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{row.copies}</td>
                            <td className="px-3 py-2 text-right font-semibold text-[#10b981] tabular-nums">
                              ৳{row.totalAmount}
                            </td>
                            <td className="px-2 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => setPrintHistory((prev) => prev.filter((x) => x.id !== row.id))}
                                className="text-[#64748b] hover:text-[#ef4444]"
                                aria-label="মুছে ফেলুন"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
