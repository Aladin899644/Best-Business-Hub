import { useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Type } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { GOOGLE_FONTS, fontCssSnippet, fontSpecimenUrl, googleFontsCssUrl } from "@/services/googleFonts";

export default function GoogleFontsModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [family, setFamily] = useState("Hind Siliguri");
  const [text, setText] = useState("সেরা বিজনেস হাব — স্মার্ট হিসাব, স্মার্ট ব্যবসা");
  const [size, setSize] = useState(40);
  const [weight, setWeight] = useState(600);
  const [filter, setFilter] = useState<"all" | "bn" | "en">("all");

  const font = useMemo(
    () => GOOGLE_FONTS.find((f) => f.family === family) || GOOGLE_FONTS[0],
    [family]
  );
  const visible = GOOGLE_FONTS.filter((f) => filter === "all" || (filter === "bn" ? f.bengali : !f.bengali));

  // Load the selected font (and preload list fonts for previews).
  useEffect(() => {
    const id = "sbh-google-fonts";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    const families = GOOGLE_FONTS.map(
      (f) => `family=${f.family.replace(/ /g, "+")}:wght@${f.weights.join(";")}`
    ).join("&");
    link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
  }, []);

  useEffect(() => {
    if (!font.weights.includes(weight)) setWeight(font.weights[Math.min(1, font.weights.length - 1)]);
  }, [font, weight]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast("success", `${label} কপি হয়েছে!`);
    } catch {
      pushToast("error", "কপি করা যায়নি। সিলেক্ট করে কপি করুন।");
    }
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-sm text-[#f8fafc]";
  const btnCls = "flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <Type className="h-6 w-6 text-[#10b981]" /> Google Fonts — ফন্ট বাছাই
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          Google Fonts-এর কাজ: ওয়েবসাইট ও ডিজাইনের জন্য ফ্রি ফন্ট দেওয়া। এখানে বাংলা ও জনপ্রিয়
          ফন্ট নিজের লেখা দিয়ে দেখে বাছাই করুন, তারপর CSS কোড কপি করে ওয়েবসাইটে বসান।
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <label className="block text-xs text-[#94a3b8]">
            আপনার লেখা
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-[#94a3b8]">
              মাপ: {size}px
              <input type="range" min={16} max={96} value={size}
                onChange={(e) => setSize(Number(e.target.value))} className="mt-2 w-full" />
            </label>
            <label className="text-xs text-[#94a3b8]">
              ওজন (Weight)
              <select value={weight} onChange={(e) => setWeight(Number(e.target.value))} className={inputCls}>
                {font.weights.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
          </div>
          <div className="flex gap-2">
            {([["all", "সব ফন্ট"], ["bn", "বাংলা"], ["en", "English"]] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setFilter(id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${filter === id ? "bg-[#10b981] text-[#0b1117]" : "border border-[#263445] text-[#cbd5e1]"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
            {visible.map((f) => (
              <button key={f.family} type="button" onClick={() => setFamily(f.family)}
                className={`w-full rounded-lg px-3 py-2 text-left transition ${family === f.family ? "bg-[#064e3b]/60 ring-1 ring-[#10b981]" : "hover:bg-[#1e293b]"}`}>
                <span className="block text-xs text-[#94a3b8]">{f.label}</span>
                <span className="block truncate text-lg text-[#f8fafc]"
                  style={{ fontFamily: `'${f.family}', sans-serif` }}>
                  {f.bengali ? "সেরা বিজনেস হাব ১২৩" : "Sera Business Hub 123"}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <h2 className="text-sm font-semibold text-[#f8fafc]">লাইভ প্রিভিউ — {font.label}</h2>
          <div className="flex min-h-48 items-center justify-center rounded-lg bg-[#0b1117] px-6 py-10 text-center">
            <p style={{ fontFamily: `'${font.family}', sans-serif`, fontSize: size, fontWeight: weight, lineHeight: 1.4 }}
              className="break-words text-[#f8fafc]">
              {text || "আপনার লেখা এখানে দেখা যাবে"}
            </p>
          </div>
          <div>
            <h3 className="mb-1 text-xs font-semibold text-[#94a3b8]">CSS কোড (ওয়েবসাইটে বসান)</h3>
            <pre className="overflow-x-auto rounded-lg bg-[#0b1117] px-3 py-2 text-xs leading-5 text-[#a7f3d0]">
              {fontCssSnippet(font, weight)}
            </pre>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copy(fontCssSnippet(font, weight), "CSS কোড")} className={btnCls}>
              <Copy className="h-4 w-4" /> CSS কপি করুন
            </button>
            <button type="button" onClick={() => void copy(`font-family: '${font.family}', sans-serif;`, "font-family")} className={btnCls}>
              <Copy className="h-4 w-4" /> font-family কপি
            </button>
            <button type="button" onClick={() => void copy(googleFontsCssUrl(font), "CSS লিংক")} className={btnCls}>
              <Copy className="h-4 w-4" /> CSS লিংক কপি
            </button>
            <a href={fontSpecimenUrl(font)} target="_blank" rel="noreferrer" className={btnCls}>
              <ExternalLink className="h-4 w-4" /> Google Fonts-এ দেখুন / ডাউনলোড
            </a>
          </div>
          <p className="text-xs text-[#94a3b8]">
            ফন্ট ফাইল ডাউনলোড করতে Google Fonts পেজে গিয়ে “Download family” চাপুন। সব ফন্ট ফ্রি ও ওপেন লাইসেন্সের।
          </p>
        </div>
      </div>
    </div>
  );
}
