import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileDown,
  ImageDown,
  Printer,
  RotateCcw,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2
} from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import {
  exportJPEG,
  exportPNG,
  exportSheetAsPDF,
  loadImage,
  printCanvasExactSize,
  readFileAsDataUrl,
  rotateImage
} from "@/services/canvasService";
import {
  CARD_OUTPUT_PRESETS,
  CR80_MM,
  DEFAULT_ENHANCE,
  clampCrop,
  clampOutputSize,
  clampPoint,
  computeA4Layout,
  cropToPixels,
  defaultCorners,
  defaultCrop,
  enhancePixels,
  mmToPxAt,
  normalizeRotation,
  warpPerspectivePixels,
  type CropRect,
  type EnhanceOptions,
  type Quad
} from "@/services/nidScannerCore";

type SideId = "front" | "back";
type EditMode = "straighten" | "crop";

interface SideState {
  dataUrl: string | null;
  fileName: string;
  rotation: 0 | 90 | 180 | 270;
  mode: EditMode;
  corners: Quad;
  crop: CropRect;
  enhance: EnhanceOptions;
}

const freshSide = (): SideState => ({
  dataUrl: null,
  fileName: "",
  rotation: 0,
  mode: "straighten",
  corners: defaultCorners(),
  crop: defaultCrop(),
  enhance: { ...DEFAULT_ENHANCE }
});

const SIDE_LABEL: Record<SideId, string> = {
  front: "সামনের পাশ (Front)",
  back: "পেছনের পাশ (Back)"
};

const CORNER_LABELS = ["উপর-বাম", "উপর-ডান", "নিচ-ডান", "নিচ-বাম"];

/** Rotate the source photo to the chosen orientation (canvas, white fill). */
async function rotatedCanvas(dataUrl: string, rotation: number): Promise<HTMLCanvasElement> {
  const img = await loadImage(dataUrl);
  const base = document.createElement("canvas");
  base.width = img.naturalWidth || img.width;
  base.height = img.naturalHeight || img.height;
  const bctx = base.getContext("2d");
  if (!bctx) throw new Error("ছবি প্রস্তুত করা যায়নি।");
  bctx.fillStyle = "#ffffff";
  bctx.fillRect(0, 0, base.width, base.height);
  bctx.drawImage(img, 0, 0);
  const r = normalizeRotation(rotation);
  return r === 0 ? base : rotateImage(base, r);
}

/**
 * Full per-side pipeline: rotate → perspective-straighten (or manual crop)
 * → resize to output size → enhance. Pure client-side canvas work.
 */
async function processSide(
  side: SideState,
  outW: number,
  outH: number
): Promise<HTMLCanvasElement | null> {
  if (!side.dataUrl) return null;
  const rotated = await rotatedCanvas(side.dataUrl, side.rotation);
  const rctx = rotated.getContext("2d");
  if (!rctx) throw new Error("ছবি প্রস্তুত করা যায়নি।");

  let pixels: Uint8ClampedArray | null = null;
  if (side.mode === "straighten") {
    const src = rctx.getImageData(0, 0, rotated.width, rotated.height);
    const quadPx = side.corners.map((p) => ({
      x: p.x * (rotated.width - 1),
      y: p.y * (rotated.height - 1)
    })) as Quad;
    pixels = warpPerspectivePixels(src.data, rotated.width, rotated.height, quadPx, outW, outH);
    if (!pixels) {
      throw new Error("কার্ডের চার কোণ ঠিকমতো বসানো হয়নি। কোণগুলো কার্ডের চার মাথায় টেনে বসান।");
    }
  } else {
    const rect = cropToPixels(side.crop, rotated.width, rotated.height);
    const tmp = document.createElement("canvas");
    tmp.width = outW;
    tmp.height = outH;
    const tctx = tmp.getContext("2d");
    if (!tctx) throw new Error("ক্রপ করা যায়নি।");
    tctx.fillStyle = "#ffffff";
    tctx.fillRect(0, 0, outW, outH);
    tctx.drawImage(rotated, rect.x, rect.y, rect.width, rect.height, 0, 0, outW, outH);
    pixels = tctx.getImageData(0, 0, outW, outH).data;
  }

  const enhanced = enhancePixels(pixels, outW, outH, side.enhance);
  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const octx = out.getContext("2d");
  if (!octx) throw new Error("আউটপুট তৈরি করা যায়নি।");
  octx.putImageData(new ImageData(new Uint8ClampedArray(enhanced), outW, outH), 0, 0);
  return out;
}

interface A4Options {
  orientation: "portrait" | "landscape";
  sizeMode: "actual" | "fit";
  marginMm: number;
  gapMm: number;
  guides: boolean;
  labels: boolean;
  copies: 1 | 2;
  rotations: Record<SideId, { quarter: number; fine: number }>;
}

async function composeA4(
  sides: { id: SideId; canvas: HTMLCanvasElement }[],
  opts: A4Options
): Promise<{ canvas: HTMLCanvasElement; pageMm: { widthMm: number; heightMm: number }; scaled: boolean }> {
  const dpi = 300;
  const layout = computeA4Layout({
    orientation: opts.orientation,
    cardWidthMm: opts.sizeMode === "actual" ? CR80_MM.widthMm : 170,
    marginMm: opts.marginMm,
    gapMm: opts.gapMm,
    count: sides.length,
    copies: opts.copies,
    rotationsDeg: sides.map((side) => opts.rotations[side.id].quarter + opts.rotations[side.id].fine),
    labels: opts.labels
  });
  const pageW = mmToPxAt(layout.pageMm.widthMm, dpi);
  const pageH = mmToPxAt(layout.pageMm.heightMm, dpi);
  const canvas = document.createElement("canvas");
  canvas.width = pageW;
  canvas.height = pageH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("A4 পেজ তৈরি করা যায়নি।");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, pageW, pageH);
  const w = mmToPxAt(layout.cardMm.widthMm, dpi);
  const h = mmToPxAt(layout.cardMm.heightMm, dpi);

  for (const placement of layout.placements) {
    const side = sides[placement.sideIndex];
    const cx = mmToPxAt(placement.centerXMm, dpi);
    const cy = mmToPxAt(placement.centerYMm, dpi);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((placement.rotationDeg * Math.PI) / 180);
    ctx.drawImage(side.canvas, -w / 2, -h / 2, w, h);
    if (opts.guides) {
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 2;
      ctx.setLineDash([14, 10]);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.setLineDash([]);
      ctx.strokeStyle = "#475569";
      const tick = mmToPxAt(4, dpi);
      const gapPx = mmToPxAt(1.5, dpi);
      ctx.beginPath();
      for (const [gx, gy, sx, sy] of [
        [-w / 2, -h / 2, -1, -1],
        [w / 2, -h / 2, 1, -1],
        [w / 2, h / 2, 1, 1],
        [-w / 2, h / 2, -1, 1]
      ] as const) {
        ctx.moveTo(gx + sx * gapPx, gy);
        ctx.lineTo(gx + sx * (gapPx + tick), gy);
        ctx.moveTo(gx, gy + sy * gapPx);
        ctx.lineTo(gx, gy + sy * (gapPx + tick));
      }
      ctx.stroke();
    }
    ctx.restore();
    if (opts.labels && placement.labelYMm !== null) {
      ctx.save();
      ctx.fillStyle = "#334155";
      ctx.font = `600 ${Math.round(mmToPxAt(4, dpi))}px sans-serif`;
      ctx.textAlign = "center";
      const base = side.id === "front" ? "Front / সামনের পাশ" : "Back / পেছনের পাশ";
      const text = opts.copies > 1 ? `${base} (${placement.copyIndex + 1})` : base;
      ctx.fillText(text, cx, mmToPxAt(placement.labelYMm, dpi));
      ctx.restore();
    }
  }

  return { canvas, pageMm: layout.pageMm, scaled: layout.scaled };
}

function SliderRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  suffix?: string;
}) {
  return (
    <label className="block text-xs text-[#cbd5e1]">
      <span className="mb-1 flex items-center justify-between">
        <span>{props.label}</span>
        <span className="font-semibold text-[#f8fafc]">{props.value}{props.suffix || ""}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full accent-[#10b981]"
      />
    </label>
  );
}

export default function NidScannerModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [sides, setSides] = useState<Record<SideId, SideState>>({
    front: freshSide(),
    back: freshSide()
  });
  const [activeSide, setActiveSide] = useState<SideId>("front");
  const [preset, setPreset] = useState<string>("cr80-300");
  const [customSize, setCustomSize] = useState({ width: 1011, height: 638 });
  const [a4, setA4] = useState<A4Options>({
    orientation: "portrait",
    sizeMode: "actual",
    marginMm: 12,
    gapMm: 12,
    guides: true,
    labels: true,
    copies: 1,
    rotations: {
      front: { quarter: 0, fine: 0 },
      back: { quarter: 0, fine: 0 }
    }
  });
  const [busy, setBusy] = useState(false);
  const [previewVersion, setPreviewVersion] = useState(0);

  const editorRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ kind: "corner" | "crop"; index: number } | null>(null);
  const processedRef = useRef<Record<SideId, HTMLCanvasElement | null>>({ front: null, back: null });
  const sidePreviewRefs = useRef<Record<SideId, HTMLCanvasElement | null>>({ front: null, back: null });
  const a4PreviewRef = useRef<HTMLCanvasElement>(null);
  const rotatedPreviewUrl = useRef<Record<SideId, string>>({ front: "", back: "" });
  const [rotatedUrls, setRotatedUrls] = useState<Record<SideId, string>>({ front: "", back: "" });

  const outputSize = useMemo(() => {
    if (preset === "custom") return clampOutputSize(customSize);
    return CARD_OUTPUT_PRESETS[preset]?.size || CARD_OUTPUT_PRESETS["cr80-300"].size;
  }, [preset, customSize]);

  const patchSide = useCallback((id: SideId, patch: Partial<SideState>) => {
    setSides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }, []);

  const patchEnhance = useCallback((id: SideId, patch: Partial<EnhanceOptions>) => {
    setSides((prev) => ({
      ...prev,
      [id]: { ...prev[id], enhance: { ...prev[id].enhance, ...patch } }
    }));
  }, []);

  const handleUpload = async (id: SideId, file?: File) => {
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      patchSide(id, {
        dataUrl,
        fileName: file.name,
        rotation: 0,
        corners: defaultCorners(),
        crop: defaultCrop()
      });
      setActiveSide(id);
      pushToast("success", `${SIDE_LABEL[id]}-এর ছবি যুক্ত হয়েছে। এবার চার কোণ কার্ডের মাথায় বসান।`);
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  // Rotated editor image per side (what the corner overlay sits on).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const id of ["front", "back"] as SideId[]) {
        const side = sides[id];
        if (!side.dataUrl) {
          if (rotatedPreviewUrl.current[id]) {
            rotatedPreviewUrl.current[id] = "";
            if (!cancelled) setRotatedUrls((u) => ({ ...u, [id]: "" }));
          }
          continue;
        }
        try {
          const c = await rotatedCanvas(side.dataUrl, side.rotation);
          // Cap editor preview size; corners are normalized so this is safe.
          const maxSide = 1100;
          const scale = Math.min(1, maxSide / Math.max(c.width, c.height));
          let url: string;
          if (scale < 1) {
            const small = document.createElement("canvas");
            small.width = Math.round(c.width * scale);
            small.height = Math.round(c.height * scale);
            small.getContext("2d")?.drawImage(c, 0, 0, small.width, small.height);
            url = small.toDataURL("image/jpeg", 0.9);
          } else {
            url = c.toDataURL("image/jpeg", 0.92);
          }
          if (!cancelled && rotatedPreviewUrl.current[id] !== url) {
            rotatedPreviewUrl.current[id] = url;
            setRotatedUrls((u) => ({ ...u, [id]: url }));
          }
        } catch {
          // Preview failure surfaces in the processing effect below.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sides.front.dataUrl, sides.front.rotation, sides.back.dataUrl, sides.back.rotation]);

  // Process both sides + A4 preview whenever anything changes (debounced).
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const done: { id: SideId; canvas: HTMLCanvasElement }[] = [];
          for (const id of ["front", "back"] as SideId[]) {
            const canvas = await processSide(sides[id], outputSize.width, outputSize.height);
            if (cancelled) return;
            processedRef.current[id] = canvas;
            const preview = sidePreviewRefs.current[id];
            if (preview && canvas) {
              preview.width = canvas.width;
              preview.height = canvas.height;
              preview.getContext("2d")?.drawImage(canvas, 0, 0);
            } else if (preview) {
              preview.width = outputSize.width;
              preview.height = outputSize.height;
              const pctx = preview.getContext("2d");
              if (pctx) {
                pctx.fillStyle = "#17212d";
                pctx.fillRect(0, 0, preview.width, preview.height);
              }
            }
            if (canvas) done.push({ id, canvas });
          }
          const a4Preview = a4PreviewRef.current;
          if (a4Preview && done.length > 0) {
            const { canvas } = await composeA4(done, a4);
            if (cancelled) return;
            a4Preview.width = canvas.width;
            a4Preview.height = canvas.height;
            a4Preview.getContext("2d")?.drawImage(canvas, 0, 0);
          } else if (a4Preview) {
            a4Preview.width = 794;
            a4Preview.height = a4.orientation === "portrait" ? 1123 : 794;
            const pctx = a4Preview.getContext("2d");
            if (pctx) {
              pctx.fillStyle = "#ffffff";
              pctx.fillRect(0, 0, a4Preview.width, a4Preview.height);
            }
          }
          if (!cancelled) setPreviewVersion((v) => v + 1);
        } catch (err) {
          if (!cancelled) pushToast("error", (err as Error).message);
        }
      })();
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sides, outputSize, a4, pushToast]);

  const hasAny = Boolean(sides.front.dataUrl || sides.back.dataUrl);
  const a4SideIds = (["front", "back"] as SideId[]).filter((id) => sides[id].dataUrl);
  const a4LayoutPreview = computeA4Layout({
    orientation: a4.orientation,
    cardWidthMm: a4.sizeMode === "actual" ? CR80_MM.widthMm : 170,
    marginMm: a4.marginMm,
    gapMm: a4.gapMm,
    count: Math.max(1, a4SideIds.length),
    copies: a4.copies,
    rotationsDeg: a4SideIds.map((id) => a4.rotations[id].quarter + a4.rotations[id].fine),
    labels: a4.labels
  });
  const active = sides[activeSide];

  const pointerToNormalized = (e: React.PointerEvent): { x: number; y: number } | null => {
    const el = editorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return clampPoint({
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height
    });
  };

  const onHandleDown = (kind: "corner" | "crop", index: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { kind, index };
  };

  const onEditorPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const p = pointerToNormalized(e);
    if (!p) return;
    if (drag.kind === "corner") {
      const corners = [...active.corners] as Quad;
      corners[drag.index] = p;
      patchSide(activeSide, { corners });
    } else {
      const c = { ...active.crop };
      // Crop handles: 0=TL 1=TR 2=BR 3=BL — resize rect from that corner.
      if (drag.index === 0) {
        c.width = c.x + c.width - p.x;
        c.height = c.y + c.height - p.y;
        c.x = p.x;
        c.y = p.y;
      } else if (drag.index === 1) {
        c.width = p.x - c.x;
        c.height = c.y + c.height - p.y;
        c.y = p.y;
      } else if (drag.index === 2) {
        c.width = p.x - c.x;
        c.height = p.y - c.y;
      } else {
        c.width = c.x + c.width - p.x;
        c.x = p.x;
        c.height = p.y - c.y;
      }
      patchSide(activeSide, { crop: clampCrop(c) });
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const requireProcessed = async (): Promise<{ id: SideId; canvas: HTMLCanvasElement }[]> => {
    const done: { id: SideId; canvas: HTMLCanvasElement }[] = [];
    for (const id of ["front", "back"] as SideId[]) {
      const canvas = await processSide(sides[id], outputSize.width, outputSize.height);
      if (canvas) done.push({ id, canvas });
    }
    if (done.length === 0) {
      throw new Error("প্রথমে কার্ডের অন্তত এক পাশের ছবি আপলোড করুন।");
    }
    return done;
  };

  const runExport = async (fn: () => Promise<void>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      pushToast("success", successMsg);
    } catch (err) {
      pushToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportA4Pdf = () =>
    runExport(async () => {
      const done = await requireProcessed();
      const { canvas, pageMm } = await composeA4(done, a4);
      await exportSheetAsPDF(canvas, "a4", "nid-card-a4.pdf", pageMm);
    }, "A4 PDF তৈরি হয়েছে।");

  const exportA4Image = (kind: "jpg" | "png") =>
    runExport(async () => {
      const done = await requireProcessed();
      const { canvas } = await composeA4(done, a4);
      if (kind === "jpg") exportJPEG(canvas, "nid-card-a4.jpg", 0.95);
      else exportPNG(canvas, "nid-card-a4.png");
    }, `A4 ${kind.toUpperCase()} তৈরি হয়েছে।`);

  const exportSide = (id: SideId, kind: "jpg" | "png") =>
    runExport(async () => {
      const canvas = await processSide(sides[id], outputSize.width, outputSize.height);
      if (!canvas) throw new Error(`${SIDE_LABEL[id]}-এর ছবি আপলোড করা হয়নি।`);
      if (kind === "jpg") exportJPEG(canvas, `nid-card-${id}.jpg`, 0.95);
      else exportPNG(canvas, `nid-card-${id}.png`);
    }, `${SIDE_LABEL[id]} ${kind.toUpperCase()} তৈরি হয়েছে।`);

  const printA4 = () =>
    runExport(async () => {
      const done = await requireProcessed();
      const { canvas, pageMm } = await composeA4(done, a4);
      await printCanvasExactSize(canvas, pageMm, pageMm);
    }, "প্রিন্ট ডায়ালগ খোলা হয়েছে।");

  const applyEnhanceToBoth = () => {
    patchSide(activeSide === "front" ? "back" : "front", { enhance: { ...active.enhance } });
    pushToast("success", "একই এনহ্যান্স সেটিংস দুই পাশেই বসানো হয়েছে।");
  };

  const autoEnhance = () => {
    patchEnhance(activeSide, {
      autoLevels: true,
      cleanBackground: true,
      cleanStrength: Math.max(active.enhance.cleanStrength, 60),
      sharpness: Math.max(active.enhance.sharpness, 45),
      contrast: Math.max(active.enhance.contrast, 106)
    });
    pushToast("success", "অটো রঙ ঠিক, ব্যাকগ্রাউন্ড পরিষ্কার ও শার্পনেস চালু হয়েছে।");
  };

  const overlayPoints = active.mode === "straighten"
    ? active.corners
    : [
        { x: active.crop.x, y: active.crop.y },
        { x: active.crop.x + active.crop.width, y: active.crop.y },
        { x: active.crop.x + active.crop.width, y: active.crop.y + active.crop.height },
        { x: active.crop.x, y: active.crop.y + active.crop.height }
      ];

  const btn =
    "inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#10b981]/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
  const btnPrimary =
    "inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-2 text-xs font-bold text-[#0b1117] transition hover:bg-[#059669] hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
  const panel = "rounded-2xl border border-[#263445] bg-[#101922] p-4";
  const inputCls =
    "w-full rounded-lg border border-[#263445] bg-[#0b1117] px-2.5 py-2 text-xs text-[#f8fafc] outline-none focus:border-[#10b981]/70";

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc] sm:text-2xl">
          <ScanLine className="h-6 w-6 text-[#10b981]" />
          NID Card Straightener &amp; Scanner
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-[#94a3b8]">
          কার্ডের Front ও Back ছবি আলাদা আপলোড করুন, চার কোণ টেনে বাঁকা ছবি সোজা করুন,
          রঙ ঠিক করে দুই পাশ একসাথে A4-এ সাজিয়ে PDF/JPG/PNG এক্সপোর্ট বা প্রিন্ট করুন।
        </p>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10b981]/40 bg-[#10b981]/10 px-3 py-1 font-medium text-[#6ee7b7]">
            <ShieldCheck className="h-3.5 w-3.5" />
            ছবি ব্রাউজারেই থাকে, সার্ভারে যায় না
          </span>
          <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 font-medium text-amber-200">
            নিজের কার্ডের স্ক্যান/প্রিন্ট কপির জন্য — অফিশিয়াল NID তৈরি নয়
          </span>
        </div>
      </header>

      {/* Upload slots */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {(["front", "back"] as SideId[]).map((id) => (
          <div key={id} className={panel}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#f8fafc]">{SIDE_LABEL[id]}</h2>
              {sides[id].dataUrl && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-medium text-red-300 hover:text-red-200"
                  onClick={() => patchSide(id, freshSide())}
                >
                  <Trash2 className="h-3.5 w-3.5" /> মুছুন
                </button>
              )}
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#334155] bg-[#0b1117] px-4 py-6 text-center transition hover:border-[#10b981]/60">
              <Upload className="h-6 w-6 text-[#10b981]" />
              <span className="text-xs font-semibold text-[#e2e8f0]">
                {sides[id].dataUrl ? "অন্য ছবি বেছে নিন" : `${SIDE_LABEL[id]}-এর ছবি আপলোড করুন`}
              </span>
              <span className="text-[11px] text-[#64748b]">JPG, PNG বা WebP — সর্বোচ্চ ১২ এমবি</span>
              {sides[id].fileName && (
                <span className="max-w-full truncate text-[11px] text-[#94a3b8]">{sides[id].fileName}</span>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  void handleUpload(id, e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            <div className="mt-3 overflow-hidden rounded-xl border border-[#263445] bg-[#17212d]">
              <canvas
                ref={(el) => {
                  sidePreviewRefs.current[id] = el;
                }}
                className="block h-auto w-full"
                aria-label={`${SIDE_LABEL[id]} প্রিভিউ`}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={!sides[id].dataUrl || busy} onClick={() => void exportSide(id, "jpg")}>
                <ImageDown className="h-3.5 w-3.5" /> JPG
              </button>
              <button type="button" className={btn} disabled={!sides[id].dataUrl || busy} onClick={() => void exportSide(id, "png")}>
                <ImageDown className="h-3.5 w-3.5" /> PNG
              </button>
              <button
                type="button"
                className={btn}
                disabled={!sides[id].dataUrl}
                onClick={() => setActiveSide(id)}
              >
                এই পাশ এডিট করুন
              </button>
            </div>
          </div>
        ))}
      </section>

      {/* Editor */}
      <section className={panel}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#f8fafc]">
            এডিটর — {SIDE_LABEL[activeSide]}
          </h2>
          <div className="flex gap-2">
            {(["front", "back"] as SideId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveSide(id)}
                className={activeSide === id ? btnPrimary : btn}
              >
                {id === "front" ? "Front" : "Back"}
              </button>
            ))}
          </div>
        </div>

        {!active.dataUrl ? (
          <p className="rounded-xl border border-dashed border-[#334155] px-4 py-10 text-center text-sm text-[#94a3b8]">
            প্রথমে {SIDE_LABEL[activeSide]}-এর ছবি আপলোড করুন — তারপর কোণ টেনে সোজা করা,
            রোটেট, ক্রপ ও এনহ্যান্স করা যাবে।
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
            <div>
              <div
                ref={editorRef}
                className="relative touch-none select-none overflow-hidden rounded-xl border border-[#263445] bg-[#0b1117]"
                onPointerMove={onEditorPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {rotatedUrls[activeSide] && (
                  <img
                    src={rotatedUrls[activeSide]}
                    alt={`${SIDE_LABEL[activeSide]} মূল ছবি`}
                    className="block h-auto w-full"
                    draggable={false}
                  />
                )}
                <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <polygon
                    points={overlayPoints.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")}
                    fill="rgba(16,185,129,0.12)"
                    stroke="#10b981"
                    strokeWidth="0.6"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {overlayPoints.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`${CORNER_LABELS[i]} কোণ টানুন`}
                    onPointerDown={onHandleDown(active.mode === "straighten" ? "corner" : "crop", i)}
                    className="absolute z-10 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-[#10b981] text-[10px] font-bold text-[#0b1117] shadow-lg active:cursor-grabbing"
                    style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
                {active.mode === "straighten"
                  ? "১–৪ নম্বর হ্যান্ডল কার্ডের চার মাথায় টেনে বসান — বাঁকা/কাত ছবি সোজা আয়তক্ষেত্র হয়ে যাবে।"
                  : "হ্যান্ডল টেনে ক্রপের আয়তক্ষেত্র ঠিক করুন।"}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={active.mode === "straighten" ? btnPrimary : btn}
                  onClick={() => patchSide(activeSide, { mode: "straighten" })}
                >
                  <ScanLine className="h-3.5 w-3.5" /> সোজা করুন (Straighten)
                </button>
                <button
                  type="button"
                  className={active.mode === "crop" ? btnPrimary : btn}
                  onClick={() => patchSide(activeSide, { mode: "crop" })}
                >
                  ম্যানুয়াল ক্রপ
                </button>
                <button
                  type="button"
                  className={btn}
                  onClick={() =>
                    patchSide(activeSide, { corners: defaultCorners(), crop: defaultCrop() })
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" /> কোণ রিসেট
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#cbd5e1]">রোটেট:</span>
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    className={active.rotation === deg ? btnPrimary : btn}
                    onClick={() =>
                      patchSide(activeSide, {
                        rotation: deg as SideState["rotation"],
                        corners: defaultCorners(),
                        crop: defaultCrop()
                      })
                    }
                  >
                    <RotateCw className="h-3.5 w-3.5" /> {deg}°
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#94a3b8]">
                  আউটপুট সাইজ (রিসাইজ)
                </h3>
                <select
                  className={inputCls}
                  value={preset}
                  onChange={(e) => setPreset(e.target.value)}
                  aria-label="আউটপুট সাইজ প্রিসেট"
                >
                  {Object.entries(CARD_OUTPUT_PRESETS).map(([id, p]) => (
                    <option key={id} value={id}>{p.label}</option>
                  ))}
                  <option value="custom">কাস্টম (px)</option>
                </select>
                {preset === "custom" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="text-xs text-[#cbd5e1]">
                      প্রস্থ (px)
                      <input
                        type="number"
                        min={100}
                        max={4000}
                        className={`${inputCls} mt-1`}
                        value={customSize.width}
                        onChange={(e) => setCustomSize((s) => ({ ...s, width: Number(e.target.value) }))}
                      />
                    </label>
                    <label className="text-xs text-[#cbd5e1]">
                      উচ্চতা (px)
                      <input
                        type="number"
                        min={100}
                        max={4000}
                        className={`${inputCls} mt-1`}
                        value={customSize.height}
                        onChange={(e) => setCustomSize((s) => ({ ...s, height: Number(e.target.value) }))}
                      />
                    </label>
                  </div>
                )}
                <p className="mt-1.5 text-[11px] text-[#64748b]">
                  বর্তমান আউটপুট: {outputSize.width}×{outputSize.height}px
                </p>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#94a3b8]">
                    এনহ্যান্স ({activeSide === "front" ? "Front" : "Back"})
                  </h3>
                  <button type="button" className={btn} onClick={autoEnhance}>
                    <Wand2 className="h-3.5 w-3.5" /> অটো ঠিক করুন
                  </button>
                </div>
                <div className="space-y-3">
                  <SliderRow label="উজ্জ্বলতা (Brightness)" value={active.enhance.brightness} min={50} max={150}
                    onChange={(v) => patchEnhance(activeSide, { brightness: v })} />
                  <SliderRow label="কনট্রাস্ট (Contrast)" value={active.enhance.contrast} min={50} max={150}
                    onChange={(v) => patchEnhance(activeSide, { contrast: v })} />
                  <SliderRow label="রঙের গাঢ়ত্ব (Saturation)" value={active.enhance.saturation} min={0} max={200}
                    onChange={(v) => patchEnhance(activeSide, { saturation: v })} />
                  <SliderRow label="শার্পনেস / ব্লার কমানো" value={active.enhance.sharpness} min={0} max={100}
                    onChange={(v) => patchEnhance(activeSide, { sharpness: v })} />
                  <SliderRow label="ব্যাকগ্রাউন্ড পরিষ্কারের শক্তি" value={active.enhance.cleanStrength} min={0} max={100}
                    onChange={(v) => patchEnhance(activeSide, { cleanStrength: v })} />
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-[#e2e8f0] sm:grid-cols-3">
                  {(
                    [
                      ["grayscale", "গ্রেস্কেল (সাদা-কালো)"],
                      ["cleanBackground", "ব্যাকগ্রাউন্ড পরিষ্কার"],
                      ["autoLevels", "অটো লেভেল (রঙ ঠিক)"]
                    ] as [keyof EnhanceOptions, string][]
                  ).map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#263445] bg-[#0b1117] px-2.5 py-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[#10b981]"
                        checked={Boolean(active.enhance[key])}
                        onChange={(e) => patchEnhance(activeSide, { [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btn} onClick={applyEnhanceToBoth}>
                    <Sparkles className="h-3.5 w-3.5" /> দুই পাশে একই সেটিংস
                  </button>
                  <button
                    type="button"
                    className={btn}
                    onClick={() => patchEnhance(activeSide, { ...DEFAULT_ENHANCE })}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> এনহ্যান্স রিসেট
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* A4 layout + export */}
      <section className={panel}>
        <h2 className="mb-3 text-sm font-bold text-[#f8fafc]">A4-এ দুই পাশ একসাথে ও এক্সপোর্ট</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(0,1.4fr)]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-[#cbd5e1]">
                পেজের দিক
                <select
                  className={`${inputCls} mt-1`}
                  value={a4.orientation}
                  onChange={(e) => setA4((s) => ({ ...s, orientation: e.target.value as A4Options["orientation"] }))}
                >
                  <option value="portrait">লম্বা (Portrait)</option>
                  <option value="landscape">আড়াআড়ি (Landscape)</option>
                </select>
              </label>
              <label className="text-xs text-[#cbd5e1]">
                কার্ডের মাপ
                <select
                  className={`${inputCls} mt-1`}
                  value={a4.sizeMode}
                  onChange={(e) => setA4((s) => ({ ...s, sizeMode: e.target.value as A4Options["sizeMode"] }))}
                >
                  <option value="actual">আসল মাপ CR80 (85.6×54mm)</option>
                  <option value="fit">বড় করে ফিট (পেজজুড়ে)</option>
                </select>
              </label>
            </div>
            <SliderRow label="মার্জিন (mm)" value={a4.marginMm} min={0} max={40}
              onChange={(v) => setA4((s) => ({ ...s, marginMm: v }))} suffix="mm" />
            <SliderRow label="দুই কার্ডের ফাঁক (mm)" value={a4.gapMm} min={0} max={60}
              onChange={(v) => setA4((s) => ({ ...s, gapMm: v }))} suffix="mm" />
            <label className="block text-xs text-[#cbd5e1]">
              এক পেজে সেট সংখ্যা
              <select
                className={`${inputCls} mt-1`}
                value={a4.copies}
                onChange={(e) => setA4((st) => ({ ...st, copies: Number(e.target.value) as 1 | 2 }))}
                aria-label="এক পেজে সেট সংখ্যা"
              >
                <option value={1}>১ সেট (Front + Back)</option>
                <option value={2}>২ সেট (Front + Back × ২)</option>
              </select>
            </label>
            {(["front", "back"] as SideId[]).map((id) => (
              <div key={id} className="rounded-lg border border-[#263445] bg-[#0b1117] px-2.5 py-2">
                <div className="mb-2 flex items-center justify-between text-xs text-[#cbd5e1]">
                  <span>{id === "front" ? "সামনের পাশ (Front)" : "পেছনের পাশ (Back)"} — A4-এ ঘোরান</span>
                  <span className="font-semibold text-[#f8fafc]">
                    {a4.rotations[id].quarter + a4.rotations[id].fine}°
                  </span>
                </div>
                <div className="mb-2 grid grid-cols-4 gap-1.5">
                  {[0, 90, 180, 270].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      className={a4.rotations[id].quarter === deg ? btnPrimary : btn}
                      onClick={() =>
                        setA4((st) => ({
                          ...st,
                          rotations: { ...st.rotations, [id]: { ...st.rotations[id], quarter: deg } }
                        }))
                      }
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
                <SliderRow
                  label="মনমতো সূক্ষ্ম ঘূর্ণন"
                  value={a4.rotations[id].fine}
                  min={-15}
                  max={15}
                  suffix="°"
                  onChange={(v) =>
                    setA4((st) => ({
                      ...st,
                      rotations: { ...st.rotations, [id]: { ...st.rotations[id], fine: v } }
                    }))
                  }
                />
              </div>
            ))}
            {a4LayoutPreview.scaled && (
              <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200">
                এই সেটিংসে কার্ড আসল মাপে পেজে ধরছে না, তাই একটু ছোট করে সাজানো হয়েছে।
                আসল মাপ চাইলে মার্জিন/ফাঁক কমান বা ১ সেট নিন।
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 text-xs text-[#e2e8f0]">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#263445] bg-[#0b1117] px-2.5 py-2">
                <input type="checkbox" className="h-4 w-4 accent-[#10b981]" checked={a4.guides}
                  onChange={(e) => setA4((s) => ({ ...s, guides: e.target.checked }))} />
                কাটার গাইড লাইন
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#263445] bg-[#0b1117] px-2.5 py-2">
                <input type="checkbox" className="h-4 w-4 accent-[#10b981]" checked={a4.labels}
                  onChange={(e) => setA4((s) => ({ ...s, labels: e.target.checked }))} />
                Front/Back লেবেল
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={btnPrimary} disabled={!hasAny || busy} onClick={() => void exportA4Pdf()}>
                <FileDown className="h-4 w-4" /> A4 PDF
              </button>
              <button type="button" className={btn} disabled={!hasAny || busy} onClick={() => void printA4()}>
                <Printer className="h-4 w-4" /> প্রিন্ট করুন
              </button>
              <button type="button" className={btn} disabled={!hasAny || busy} onClick={() => void exportA4Image("jpg")}>
                <ImageDown className="h-4 w-4" /> A4 JPG
              </button>
              <button type="button" className={btn} disabled={!hasAny || busy} onClick={() => void exportA4Image("png")}>
                <Download className="h-4 w-4" /> A4 PNG
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-[#64748b]">
              প্রিন্টের সময় প্রিন্টার সেটিংসে “Actual size / 100%” রাখলে কার্ড আসল মাপে (CR80) ছাপা হবে।
              সব প্রসেসিং এই ব্রাউজারেই হয় — ছবি কোনো সার্ভারে পাঠানো হয় না।
            </p>
            <span className="hidden">{previewVersion}</span>
          </div>
          <div className="overflow-hidden rounded-xl border border-[#263445] bg-white">
            <canvas ref={a4PreviewRef} className="block h-auto w-full" aria-label="A4 লেআউট প্রিভিউ" />
          </div>
        </div>
      </section>
    </div>
  );
}
