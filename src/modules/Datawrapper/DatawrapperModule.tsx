import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Copy, Download, ExternalLink, Loader2 } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { CHART_COLORS, bnDigits, parseChartCsv, rowsToCsv, type ChartRow } from "@/services/chartData";

type ChartType = "bar" | "line" | "pie";
const W = 880;
const H = 520;

function ChartSvg({ rows, type, title }: { rows: ChartRow[]; type: ChartType; title: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  const padL = 70;
  const padR = 30;
  const padT = 70;
  const padB = 80;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const total = rows.reduce((a, r) => a + Math.max(0, r.value), 0) || 1;

  let body: React.ReactNode = null;
  if (type === "bar") {
    const slot = plotW / Math.max(1, rows.length);
    body = rows.map((r, i) => {
      const h = (Math.abs(r.value) / max) * plotH;
      const x = padL + i * slot + slot * 0.15;
      const y = padT + plotH - h;
      return (
        <g key={i}>
          <rect x={x} y={y} width={slot * 0.7} height={h} rx={6} fill={CHART_COLORS[i % CHART_COLORS.length]} />
          <text x={x + slot * 0.35} y={y - 8} textAnchor="middle" fontSize={20} fill="#f8fafc">{bnDigits(String(r.value))}</text>
          <text x={x + slot * 0.35} y={padT + plotH + 34} textAnchor="middle" fontSize={19} fill="#cbd5e1">{r.label}</text>
        </g>
      );
    });
  } else if (type === "line") {
    const step = rows.length > 1 ? plotW / (rows.length - 1) : plotW;
    const points = rows.map((r, i) => [padL + i * step, padT + plotH - (Math.abs(r.value) / max) * plotH] as const);
    body = (
      <g>
        <polyline points={points.map((p) => p.join(",")).join(" ")} fill="none" stroke="#10b981" strokeWidth={4} strokeLinejoin="round" />
        {points.map(([x, y], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r={7} fill={CHART_COLORS[i % CHART_COLORS.length]} />
            <text x={x} y={y - 16} textAnchor="middle" fontSize={20} fill="#f8fafc">{bnDigits(String(rows[i].value))}</text>
            <text x={x} y={padT + plotH + 34} textAnchor="middle" fontSize={19} fill="#cbd5e1">{rows[i].label}</text>
          </g>
        ))}
      </g>
    );
  } else {
    const cx = W / 2 - 120;
    const cy = H / 2 + 20;
    const radius = 165;
    let angle = -Math.PI / 2;
    body = (
      <g>
        {rows.map((r, i) => {
          const frac = Math.max(0, r.value) / total;
          const a0 = angle;
          const a1 = angle + frac * Math.PI * 2;
          angle = a1;
          const large = frac > 0.5 ? 1 : 0;
          const x0 = cx + radius * Math.cos(a0);
          const y0 = cy + radius * Math.sin(a0);
          const x1 = cx + radius * Math.cos(a1);
          const y1 = cy + radius * Math.sin(a1);
          const pct = bnDigits((frac * 100).toFixed(1));
          return (
            <g key={i}>
              {frac >= 0.999 ? (
                <circle cx={cx} cy={cy} r={radius} fill={CHART_COLORS[i % CHART_COLORS.length]} />
              ) : (
                <path d={`M ${cx} ${cy} L ${x0} ${y0} A ${radius} ${radius} 0 ${large} 1 ${x1} ${y1} Z`}
                  fill={CHART_COLORS[i % CHART_COLORS.length]} stroke="#0b1117" strokeWidth={2} />
              )}
              <rect x={cx + radius + 50} y={cy - radius + i * 38} width={22} height={22} rx={4} fill={CHART_COLORS[i % CHART_COLORS.length]} />
              <text x={cx + radius + 84} y={cy - radius + i * 38 + 19} fontSize={20} fill="#e2e8f0">
                {r.label}: {bnDigits(String(r.value))} ({pct}%)
              </text>
            </g>
          );
        })}
      </g>
    );
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg" role="img" aria-label={title}>
      <rect width={W} height={H} fill="#0b1117" />
      <text x={W / 2} y={42} textAnchor="middle" fontSize={30} fontWeight={700} fill="#f8fafc">{title}</text>
      {type !== "pie" && (
        <g stroke="#263445">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1={padL} x2={W - padR} y1={padT + plotH * (1 - f)} y2={padT + plotH * (1 - f)} />
          ))}
          <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} />
          <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} />
        </g>
      )}
      {body}
    </svg>
  );
}

export default function DatawrapperModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [title, setTitle] = useState("মাসিক বিক্রি");
  const [type, setType] = useState<ChartType>("bar");
  const [csv, setCsv] = useState("জানুয়ারি, ১২০\nফেব্রুয়ারি, ১৮০\nমার্চ, ১৫০\nএপ্রিল, ২২০");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [publicUrl, setPublicUrl] = useState("");
  const [embed, setEmbed] = useState("");
  const svgWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/hub/datawrapper/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => { if (alive) setConfigured(Boolean(d.configured)); })
      .catch(() => { if (alive) setConfigured(null); });
    return () => { alive = false; };
  }, []);

  const parsed = useMemo(() => parseChartCsv(csv), [csv]);
  const rows = parsed.rows;

  const download = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const svgString = () => svgWrapRef.current?.querySelector("svg")?.outerHTML || "";

  const downloadSvg = () => download(new Blob([svgString()], { type: "image/svg+xml" }), "chart.svg");
  const downloadCsv = () => download(new Blob([rowsToCsv(rows, title)], { type: "text/csv;charset=utf-8" }), "chart-data.csv");
  const downloadPng = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = W * 2;
      canvas.height = H * 2;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => { if (blob) download(blob, "chart.png"); }, "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString());
  };

  const copyData = async () => {
    try {
      await navigator.clipboard.writeText(rowsToCsv(rows, title));
      pushToast("success", "ডেটা কপি হয়েছে!");
    } catch {
      pushToast("error", "কপি করা যায়নি।");
    }
  };

  const publishDatawrapper = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/hub/datawrapper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ title, type, csv: rowsToCsv(rows, title) })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.publicUrl) throw new Error(data.error || "Datawrapper চার্ট তৈরি করা যায়নি।");
      setPublicUrl(data.publicUrl);
      setEmbed(data.embed || "");
      pushToast("success", "Datawrapper চার্ট তৈরি হয়েছে!");
    } catch (err) {
      const msg = (err as Error).message || "Datawrapper সার্ভারের সাথে সংযোগ করা যায়নি।";
      setError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-sm text-[#f8fafc]";
  const btnCls = "flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50 disabled:opacity-50";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <BarChart3 className="h-6 w-6 text-[#10b981]" /> Datawrapper — চার্ট তৈরি
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          Datawrapper-র কাজ: ডেটা থেকে সুন্দর চার্ট, ম্যাপ ও টেবিল বানানো। এখানে ডেটা বসালেই
          বার/লাইন/পাই চার্ট তৈরি হবে — PNG, SVG ও CSV ডাউনলোড করা যাবে।
        </p>
        {configured === false && (
          <p className="mt-1 text-xs text-[#f59e0b]">
            Datawrapper টোকেন এখনো বসানো হয়নি, তাই অনলাইন প্রকাশ হবে না — লোকাল চার্ট পুরোপুরি কাজ করবে।
            সার্ভার সেটিংসে DATAWRAPPER_API_TOKEN বসালে এখান থেকে Datawrapper-এ প্রকাশ করা যাবে।
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <label className="block text-xs text-[#94a3b8]">
            চার্টের শিরোনাম
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
          </label>
          <label className="block text-xs text-[#94a3b8]">
            চার্টের ধরন
            <select value={type} onChange={(e) => setType(e.target.value as ChartType)} className={inputCls}>
              <option value="bar">বার চার্ট</option>
              <option value="line">লাইন চার্ট</option>
              <option value="pie">পাই চার্ট</option>
            </select>
          </label>
          <label className="block text-xs text-[#94a3b8]">
            ডেটা (প্রতি লাইনে: নাম, মান — CSV পেস্টও চলবে)
            <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={9}
              className={`${inputCls} leading-6`} placeholder={"জানুয়ারি, ১২০\nফেব্রুয়ারি, ১৮০"} />
          </label>
          {parsed.error && <p className="text-xs text-[#f59e0b]">{parsed.error}</p>}
          {error && <p className="rounded-lg bg-[#7f1d1d]/40 px-3 py-2 text-sm text-[#fca5a5]">{error}</p>}
          {publicUrl && (
            <div className="space-y-2 rounded-lg bg-[#064e3b]/50 px-3 py-2 text-sm text-[#6ee7b7]">
              <a href={publicUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2">
                <ExternalLink className="h-4 w-4" /> Datawrapper চার্ট খুলুন
              </a>
              {embed && <p className="break-all text-xs text-[#a7f3d0]">{embed}</p>}
            </div>
          )}
          <button type="button" disabled={busy || rows.length === 0} onClick={() => void publishDatawrapper()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-sm font-semibold text-[#0b1117] hover:bg-[#059669] disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BarChart3 className="h-4 w-4" />}
            {busy ? "প্রকাশ হচ্ছে..." : "Datawrapper-এ প্রকাশ করুন"}
          </button>
        </div>

        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <div ref={svgWrapRef}>
            {rows.length > 0
              ? <ChartSvg rows={rows} type={type} title={title || "চার্ট"} />
              : <p className="py-16 text-center text-sm text-[#94a3b8]">ডেটা দিলে চার্ট এখানে দেখা যাবে।</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={rows.length === 0} onClick={downloadPng} className={btnCls}>
              <Download className="h-4 w-4" /> PNG ডাউনলোড
            </button>
            <button type="button" disabled={rows.length === 0} onClick={downloadSvg} className={btnCls}>
              <Download className="h-4 w-4" /> SVG ডাউনলোড
            </button>
            <button type="button" disabled={rows.length === 0} onClick={downloadCsv} className={btnCls}>
              <Download className="h-4 w-4" /> CSV ডাউনলোড
            </button>
            <button type="button" disabled={rows.length === 0} onClick={() => void copyData()} className={btnCls}>
              <Copy className="h-4 w-4" /> ডেটা কপি
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
