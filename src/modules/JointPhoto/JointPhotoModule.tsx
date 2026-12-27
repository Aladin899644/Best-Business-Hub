import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Download, FlipHorizontal2, Loader2, Sparkles, Trash2, Upload } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import {
  composeJointPhoto,
  exportJPEG,
  exportPNG,
  readFileAsDataUrl
} from "@/services/canvasService";

const BG_SWATCHES = [
  { label: "আকাশী", hex: "#e0f2fe" },
  { label: "সাদা", hex: "#ffffff" },
  { label: "নীল", hex: "#bfdbfe" },
  { label: "ধূসর", hex: "#e2e8f0" },
  { label: "গাঢ় নীল", hex: "#1e3a8a" }
];

export default function JointPhotoModule() {
  const joint = useWorkspaceStore((s) => s.jointPhoto);
  const updateJoint = useWorkspaceStore((s) => s.updateJointPhoto);
  const updatePerson = useWorkspaceStore((s) => s.updateJointPerson);
  const swapPersons = useWorkspaceStore((s) => s.swapJointPersons);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(false);
  // Originals kept per slot so AI background removal can be undone.
  const [originals, setOriginals] = useState<{ person1: string | null; person2: string | null }>({
    person1: null,
    person2: null
  });
  const [bgBusySlot, setBgBusySlot] = useState<"person1" | "person2" | null>(null);
  const [bgStatus, setBgStatus] = useState("");
  const bgGenRef = useRef<{ person1: number; person2: number }>({ person1: 0, person2: 0 });

  // Warm up the AI segmenter as soon as the tool opens so the first
  // background-removal click is near-instant.
  useEffect(() => {
    void import("@/services/bgRemovalService")
      .then((mod) => mod.preloadFreeAiBgRemover())
      .catch(() => {});
  }, []);

  const hasP1 = Boolean(joint.person1.dataUrl);
  const hasP2 = Boolean(joint.person2.dataUrl);

  useEffect(() => {
    let active = true;
    setRendering(true);
    void composeJointPhoto(joint)
      .then((c) => {
        if (!active || !canvasRef.current) return;
        canvasRef.current.width = c.width;
        canvasRef.current.height = c.height;
        canvasRef.current.getContext("2d")?.drawImage(c, 0, 0);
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
  }, [joint, pushToast]);

  const handleUpload = async (slot: "person1" | "person2", file?: File) => {
    if (!file) return;
    try {
      const url = await readFileAsDataUrl(file);
      bgGenRef.current[slot] += 1;
      setOriginals((o) => ({ ...o, [slot]: null }));
      updatePerson(slot, { dataUrl: url, imageId: `${slot}_${Date.now()}` });
      pushToast("success", `${slot === "person1" ? "১ম" : "২য়"} ছবি যুক্ত হয়েছে।`);
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handleRemoveBg = async (slot: "person1" | "person2") => {
    const current = joint[slot].dataUrl;
    if (!current) {
      pushToast("warning", "প্রথমে এই ব্যক্তির ছবি আপলোড করুন।");
      return;
    }
    const gen = ++bgGenRef.current[slot];
    setBgBusySlot(slot);
    try {
      const { removeBackgroundFreeAI } = await import("@/services/bgRemovalService");
      const cutout = await removeBackgroundFreeAI(originals[slot] || current, {
        onProgress: (label) => setBgStatus(label),
        onRefined: (refined) => {
          if (bgGenRef.current[slot] !== gen) return;
          updatePerson(slot, { dataUrl: refined });
          pushToast("success", "উন্নত AI দিয়ে ব্যাকগ্রাউন্ড আরও পরিষ্কার করা হয়েছে!");
        }
      });
      if (!originals[slot]) setOriginals((o) => ({ ...o, [slot]: current }));
      updatePerson(slot, { dataUrl: cutout });
      pushToast("success", "ব্যাকগ্রাউন্ড সরানো হয়েছে — এখন পরিষ্কার ব্যাকগ্রাউন্ডে দুজনকে বসান।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    } finally {
      setBgBusySlot(null);
    }
  };

  const handleRestoreOriginal = (slot: "person1" | "person2") => {
    bgGenRef.current[slot] += 1;
    const original = originals[slot];
    if (!original) return;
    updatePerson(slot, { dataUrl: original });
    setOriginals((o) => ({ ...o, [slot]: null }));
    pushToast("info", "আসল ছবি পুনরায় লোড করা হয়েছে।");
  };

  const handleExport = async (format: "png" | "jpeg") => {
    if (!hasP1 && !hasP2) {
      pushToast("warning", "ডাউনলোড করার আগে অন্তত একটি ছবি আপলোড করুন।");
      return;
    }
    if (!hasP1 || !hasP2) {
      pushToast("warning", "কেবল একটি ছবি আছে — সম্পূর্ণ যৌথ ছবির জন্য দ্বিতীয় ছবিটিও আপলোড করুন।");
    }
    if (format === "jpeg" && joint.transparentBg) {
      pushToast("warning", "JPG-তে স্বচ্ছ ব্যাকগ্রাউন্ড থাকে না, সাদা হয়ে যাবে। স্বচ্ছ রাখতে PNG ডাউনলোড করুন।");
    }
    try {
      const out = await composeJointPhoto(joint);
      if (format === "png") exportPNG(out, "joint-photo-sera-hub");
      else exportJPEG(out, "joint-photo-sera-hub", 0.98);
      pushToast("success", "যৌথ ছবি ডাউনলোড হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#f8fafc]">যৌথ ছবি তৈরি (Joint Photo Maker)</h1>
          <p className="mt-0.5 text-sm text-[#94a3b8]">
            দুই জনের ছবি পাশাপাশি বসিয়ে দূরত্ব, আকার ও ব্যাকগ্রাউন্ড সাজিয়ে উচ্চমানে ডাউনলোড করুন।
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!hasP1 && !hasP2) {
              pushToast("warning", "অদলবদলের আগে অন্তত একটি ছবি আপলোড করুন।");
              return;
            }
            swapPersons();
            setOriginals((o) => ({ person1: o.person2, person2: o.person1 }));
            pushToast("info", "ছবি দুইটির অবস্থান অদলবদল হয়েছে।");
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-[#263445] bg-[#17212d] px-3.5 py-2 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50"
        >
          <ArrowLeftRight className="h-3.5 w-3.5 text-[#10b981]" />
          অবস্থান অদলবদল (Swap)
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Controls */}
        <section className="min-w-0 space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-5">
          {(["person1", "person2"] as const).map((slot, i) => {
            const p = joint[slot];
            return (
              <div key={slot} className="rounded-xl border border-[#263445] bg-[#111827] p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#f8fafc]">
                    {i === 0 ? "ব্যক্তি ১ (বাম পাশ)" : "ব্যক্তি ২ (ডান পাশ)"}
                  </span>
                  <div className="flex gap-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#263445] bg-[#17212d] px-2 py-1 text-[11px] text-[#10b981] hover:border-[#10b981]">
                      <Upload className="h-3 w-3" />
                      {p.dataUrl ? "পরিবর্তন" : "আপলোড"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          void handleUpload(slot, e.target.files?.[0]);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => updatePerson(slot, { flipH: !p.flipH })}
                      className={`rounded border p-1 ${p.flipH ? "border-[#10b981] text-[#10b981]" : "border-[#263445] text-[#94a3b8]"}`}
                      title="উল্টান"
                    >
                      <FlipHorizontal2 className="h-3.5 w-3.5" />
                    </button>
                    {p.dataUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setOriginals((o) => ({ ...o, [slot]: null }));
                          updatePerson(slot, { dataUrl: null, imageId: null });
                        }}
                        className="rounded border border-[#263445] p-1 text-[#ef4444]"
                        title="মুছে ফেলুন"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] text-[#94a3b8]">
                  <div>
                    <div className="flex justify-between tabular-nums">
                      <span>আকার (Scale)</span>
                      <span>{p.scale}%</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={160}
                      value={p.scale}
                      onChange={(e) => updatePerson(slot, { scale: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between tabular-nums">
                      <span>আলো (Brightness)</span>
                      <span>{p.brightness}%</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={150}
                      value={p.brightness}
                      onChange={(e) => updatePerson(slot, { brightness: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between tabular-nums">
                      <span>X অবস্থান</span>
                      <span>{p.offsetX}</span>
                    </div>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      value={p.offsetX}
                      onChange={(e) => updatePerson(slot, { offsetX: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between tabular-nums">
                      <span>Y অবস্থান</span>
                      <span>{p.offsetY}</span>
                    </div>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      value={p.offsetY}
                      onChange={(e) => updatePerson(slot, { offsetY: Number(e.target.value) })}
                      className="w-full accent-[#10b981]"
                    />
                  </div>
                </div>

                {p.dataUrl && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={bgBusySlot !== null}
                      onClick={() => void handleRemoveBg(slot)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#10b981]/50 bg-[#10b981]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#10b981] disabled:opacity-50"
                    >
                      {bgBusySlot === slot ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      {bgBusySlot === slot ? bgStatus || "রিমুভ হচ্ছে..." : "AI ব্যাকগ্রাউন্ড সরান"}
                    </button>
                    {originals[slot] && (
                      <button
                        type="button"
                        disabled={bgBusySlot !== null}
                        onClick={() => handleRestoreOriginal(slot)}
                        className="rounded-lg border border-[#263445] bg-[#17212d] px-2.5 py-1.5 text-[11px] text-[#cbd5e1] disabled:opacity-50"
                      >
                        আসল ছবি
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Canvas & Background */}
          <div className="space-y-3 border-t border-[#263445] pt-3">
            <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>স্বচ্ছ ব্যাকগ্রাউন্ড (Transparent PNG)</span>
              <input
                type="checkbox"
                checked={joint.transparentBg}
                onChange={(e) => updateJoint({ transparentBg: e.target.checked })}
                className="accent-[#10b981]"
              />
            </div>

            {!joint.transparentBg && (
              <div className="flex flex-wrap items-center gap-2">
                {BG_SWATCHES.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    onClick={() => updateJoint({ bgColor: s.hex })}
                    className={`h-7 w-7 rounded-md border-2 ${joint.bgColor === s.hex ? "border-[#10b981]" : "border-[#263445]"}`}
                    style={{ backgroundColor: s.hex }}
                    title={s.label}
                  />
                ))}
                <input
                  type="color"
                  value={joint.bgColor}
                  onChange={(e) => updateJoint({ bgColor: e.target.value })}
                  className="h-7 w-8 cursor-pointer rounded border border-[#263445] bg-transparent"
                />
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>আউটপুট সাইজ</span>
              <select
                value={`${joint.aspectWidth}x${joint.aspectHeight}`}
                onChange={(e) => {
                  const [w, h] = e.target.value.split("x").map(Number);
                  updateJoint({ aspectWidth: w, aspectHeight: h });
                }}
                className="rounded-lg border border-[#263445] bg-[#111827] px-2 py-1 text-xs text-[#f8fafc]"
              >
                <option value="1200x900">1200×900 (স্ট্যান্ডার্ড)</option>
                <option value="1600x1200">1600×1200 (বড়)</option>
                <option value="1800x1350">1800×1350 (প্রিন্ট)</option>
                <option value="1200x1200">1200×1200 (বর্গাকার)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3 text-[11px] text-[#94a3b8]">
              <div>
                <div className="flex justify-between tabular-nums">
                  <span>মাঝের ফাঁকা (Spacing)</span>
                  <span>{joint.spacing}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={140}
                  value={joint.spacing}
                  onChange={(e) => updateJoint({ spacing: Number(e.target.value) })}
                  className="w-full accent-[#10b981]"
                />
              </div>
              <div>
                <div className="flex justify-between tabular-nums">
                  <span>সামগ্রিক জুম</span>
                  <span>{joint.zoom}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={150}
                  value={joint.zoom}
                  onChange={(e) => updateJoint({ zoom: Number(e.target.value) })}
                  className="w-full accent-[#10b981]"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Live Canvas Preview */}
        <section data-sticky-preview className="studio-sticky-preview order-first flex min-w-0 flex-col rounded-2xl border border-[#263445] bg-[#111827] p-5 lg:order-none lg:col-span-7">
          {!hasP1 || !hasP2 ? (
            <div className="mb-3 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#fcd34d]">
              {!hasP1 && !hasP2
                ? "যৌথ ছবি তৈরি করতে বাম পাশে ব্যক্তি ১ ও ব্যক্তি ২-এর ছবি আপলোড করুন।"
                : "আপনি কেবল একটি ছবি আপলোড করেছেন — সম্পূর্ণ যৌথ ছবির জন্য দ্বিতীয় ছবিটিও যুক্ত করুন।"}
            </div>
          ) : null}

          <div className="canvas-checker flex min-h-[340px] flex-1 items-center justify-center overflow-hidden rounded-xl border border-[#263445] p-3">
            <canvas
              ref={canvasRef}
              width={joint.aspectWidth}
              height={joint.aspectHeight}
              className="max-h-[420px] max-w-full rounded-lg shadow-xl"
            />
          </div>

          <div className="mt-4 flex flex-wrap justify-between gap-2">
            <span className="text-xs text-[#94a3b8] tabular-nums">
              রেজোলিউশন: {joint.aspectWidth}×{joint.aspectHeight} px
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={rendering || bgBusySlot !== null}
                onClick={() => void handleExport("png")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                PNG ডাউনলোড
              </button>
              <button
                type="button"
                disabled={rendering || bgBusySlot !== null}
                onClick={() => void handleExport("jpeg")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-4 py-2 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50"
              >
                <Download className="h-3.5 w-3.5" />
                JPG ডাউনলোড
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
