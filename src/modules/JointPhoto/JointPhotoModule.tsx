import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Download, FlipHorizontal2, Trash2, Upload } from "lucide-react";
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
      updatePerson(slot, { dataUrl: url, imageId: `${slot}_${Date.now()}` });
      pushToast("success", `${slot === "person1" ? "১ম" : "২য়"} ছবি যুক্ত হয়েছে।`);
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  const handleExport = async (format: "png" | "jpeg") => {
    if (!hasP1 && !hasP2) {
      pushToast("warning", "ডাউনলোড করার আগে অন্তত একটি ছবি আপলোড করুন।");
      return;
    }
    try {
      const out = await composeJointPhoto(joint);
      if (format === "png") exportPNG(out, "joint-photo-sera-hub");
      else exportJPEG(out, "joint-photo-sera-hub", 0.94);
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
            swapPersons();
            pushToast("info", "ছবি দুইটির অবস্থান অদলবদল হয়েছে।");
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-[#263445] bg-[#17212d] px-3.5 py-2 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50"
        >
          <ArrowLeftRight className="h-3.5 w-3.5 text-[#10b981]" />
          অবস্থান অদলবদল (Swap)
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Controls */}
        <section className="space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 lg:col-span-5">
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
                        onChange={(e) => void handleUpload(slot, e.target.files?.[0])}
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
                        onClick={() => updatePerson(slot, { dataUrl: null, imageId: null })}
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
              <div className="flex items-center gap-2">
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
        <section className="flex flex-col rounded-2xl border border-[#263445] bg-[#111827] p-5 lg:col-span-7">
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
              className="max-h-[420px] max-w-full rounded-lg shadow-xl"
            />
          </div>

          <div className="mt-4 flex flex-wrap justify-between gap-2">
            <span className="text-xs text-[#94a3b8] tabular-nums">
              রেজোলিউশন: {joint.aspectWidth}×{joint.aspectHeight} px
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={rendering}
                onClick={() => void handleExport("png")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                PNG ডাউনলোড
              </button>
              <button
                type="button"
                disabled={rendering}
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
