import { useEffect, useMemo, useState } from "react";
import { Copy, Download, ExternalLink, Loader2, Presentation, Sparkles } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { buildGammaOutline, outlineToText } from "@/services/gammaOutline";

export default function GammaModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [topic, setTopic] = useState("");
  const [audience, setAudience] = useState("");
  const [slideCount, setSlideCount] = useState(8);
  const [language, setLanguage] = useState<"bn" | "en">("bn");
  const [tone, setTone] = useState("সহজ ও বন্ধুসুলভ");
  const [outline, setOutline] = useState("");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [gammaUrl, setGammaUrl] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/hub/gamma/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => { if (alive) setConfigured(Boolean(d.configured)); })
      .catch(() => { if (alive) setConfigured(null); });
    return () => { alive = false; };
  }, []);

  const slides = useMemo(
    () => (topic.trim() ? buildGammaOutline({ topic, audience, slideCount, language, tone }) : []),
    [topic, audience, slideCount, language, tone]
  );

  const generateOutline = () => {
    if (!topic.trim()) {
      pushToast("warning", "প্রথমে প্রেজেন্টেশনের বিষয় লিখুন।");
      return;
    }
    setOutline(outlineToText(slides, language));
    setGammaUrl("");
    setError("");
    pushToast("success", "আউটলাইন তৈরি হয়েছে! দরকার হলে ঠিক করে নিন।");
  };

  const copyOutline = async () => {
    try {
      await navigator.clipboard.writeText(outline);
      pushToast("success", "আউটলাইন কপি হয়েছে! Gamma-তে পেস্ট করুন।");
    } catch {
      pushToast("error", "কপি করা যায়নি। লেখা সিলেক্ট করে কপি করুন।");
    }
  };

  const downloadOutline = () => {
    const blob = new Blob([outline], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gamma-outline.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const createWithGammaApi = async () => {
    if (!outline.trim()) {
      pushToast("warning", "প্রথমে আউটলাইন তৈরি করুন।");
      return;
    }
    setBusy(true);
    setError("");
    setGammaUrl("");
    try {
      const res = await fetch("/api/hub/gamma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          topic,
          outline,
          slideCount,
          additionalInstructions: `Language: ${language === "bn" ? "Bengali" : "English"}. Audience: ${audience || "general"}. Tone: ${tone}.`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.generationId) {
        throw new Error(data.error || "Gamma প্রেজেন্টেশন শুরু করা যায়নি।");
      }
      pushToast("success", "Gamma প্রেজেন্টেশন তৈরি হচ্ছে...");
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, 4000));
        const poll = await fetch(`/api/hub/gamma/${encodeURIComponent(data.generationId)}`, {
          credentials: "same-origin"
        });
        const status = await poll.json().catch(() => ({}));
        if (status.gammaUrl) {
          setGammaUrl(status.gammaUrl);
          pushToast("success", "Gamma প্রেজেন্টেশন তৈরি হয়েছে!");
          return;
        }
        if (status.status === "failed" || status.status === "error") {
          throw new Error("Gamma প্রেজেন্টেশন তৈরি ব্যর্থ হয়েছে। আবার চেষ্টা করুন।");
        }
      }
      throw new Error("Gamma-তে বেশি সময় লেগেছে। কিছুক্ষণ পরে Gamma ওয়েবসাইটে দেখুন।");
    } catch (err) {
      const msg = (err as Error).message || "Gamma সার্ভারের সাথে সংযোগ করা যায়নি।";
      setError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-sm text-[#f8fafc]";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <Presentation className="h-6 w-6 text-[#10b981]" /> Gamma — AI প্রেজেন্টেশন
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          Gamma-র কাজ: বিষয় বা আউটলাইন দিলে AI দিয়ে সুন্দর স্লাইড প্রেজেন্টেশন ও ডকুমেন্ট তৈরি করা।
          এখানে বিষয় লিখলে স্লাইড অনুযায়ী আউটলাইন তৈরি হবে — কপি করে Gamma-তে বসালেই প্রেজেন্টেশন তৈরি।
        </p>
        {configured === false && (
          <p className="mt-1 text-xs text-[#f59e0b]">
            Gamma API কী এখনো বসানো হয়নি, তাই এখান থেকে সরাসরি তৈরি হবে না। সার্ভার সেটিংসে
            GAMMA_API_KEY বসালে এক ক্লিকেই তৈরি হবে। ততক্ষণ আউটলাইন কপি করে Gamma ওয়েবসাইটে বসান।
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <label className="block text-xs text-[#94a3b8]">
            প্রেজেন্টেশনের বিষয় *
            <input value={topic} onChange={(e) => setTopic(e.target.value)}
              placeholder="যেমন: আমাদের দোকানের নতুন সার্ভিস" className={inputCls} />
          </label>
          <label className="block text-xs text-[#94a3b8]">
            শ্রোতা কারা
            <input value={audience} onChange={(e) => setAudience(e.target.value)}
              placeholder="যেমন: স্কুলের ছাত্র, কাস্টমার, অফিসের টিম" className={inputCls} />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs text-[#94a3b8]">
              স্লাইড সংখ্যা
              <input type="number" min={3} max={30} value={slideCount}
                onChange={(e) => setSlideCount(Number(e.target.value))} className={inputCls} />
            </label>
            <label className="text-xs text-[#94a3b8]">
              ভাষা
              <select value={language} onChange={(e) => setLanguage(e.target.value as "bn" | "en")} className={inputCls}>
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="text-xs text-[#94a3b8]">
              ধরন (Tone)
              <select value={tone} onChange={(e) => setTone(e.target.value)} className={inputCls}>
                <option>সহজ ও বন্ধুসুলভ</option>
                <option>পেশাদার ও আনুষ্ঠানিক</option>
                <option>শিক্ষামূলক</option>
                <option>বিক্রয় ও প্রচারণা</option>
              </select>
            </label>
          </div>
          <button type="button" onClick={generateOutline}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-sm font-semibold text-[#0b1117] transition hover:bg-[#059669]">
            <Sparkles className="h-4 w-4" /> আউটলাইন তৈরি করুন
          </button>
          {slides.length > 0 && (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-[#cbd5e1]">
              {slides.map((s, i) => <li key={i}>{s.heading}</li>)}
            </ol>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-[#263445] bg-[#17212d] p-4">
          <h2 className="text-sm font-semibold text-[#f8fafc]">আউটলাইন (ঠিক করে নিতে পারবেন)</h2>
          <textarea value={outline} onChange={(e) => setOutline(e.target.value)}
            placeholder="আউটলাইন এখানে আসবে।"
            className="h-72 w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-sm leading-6 text-[#f8fafc]" />
          {error && <p className="rounded-lg bg-[#7f1d1d]/40 px-3 py-2 text-sm text-[#fca5a5]">{error}</p>}
          {gammaUrl && (
            <a href={gammaUrl} target="_blank" rel="noreferrer"
              className="flex items-center gap-2 rounded-lg bg-[#064e3b]/50 px-3 py-2 text-sm text-[#6ee7b7]">
              <ExternalLink className="h-4 w-4" /> তৈরি প্রেজেন্টেশন খুলুন
            </a>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!outline} onClick={() => void copyOutline()}
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50 disabled:opacity-50">
              <Copy className="h-4 w-4" /> আউটলাইন কপি
            </button>
            <button type="button" disabled={!outline} onClick={downloadOutline}
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50 disabled:opacity-50">
              <Download className="h-4 w-4" /> ডাউনলোড
            </button>
            <a href="https://gamma.app" target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 rounded-lg border border-[#263445] px-3 py-2 text-xs font-medium text-[#cbd5e1] hover:border-[#10b981]/50">
              <ExternalLink className="h-4 w-4" /> Gamma ওয়েবসাইট খুলুন
            </a>
            <button type="button" disabled={!outline || busy} onClick={() => void createWithGammaApi()}
              className="flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Presentation className="h-4 w-4" />}
              {busy ? "Gamma তৈরি করছে..." : "Gamma দিয়ে তৈরি করুন"}
            </button>
          </div>
          <p className="text-xs text-[#94a3b8]">
            Gamma ওয়েবসাইটে: Create new → Paste in text → আউটলাইন পেস্ট করুন → Generate।
          </p>
        </div>
      </div>
    </div>
  );
}
