import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Search, ShieldCheck } from "lucide-react";
import { DIRECTORY_LINKS } from "@/data/links";
import { useWorkspaceStore } from "@/store/workspaceStore";
import type { LinkCategory } from "@/types";

const LINK_CATEGORIES: LinkCategory[] = [
  "সকল",
  "চাকরি",
  "শিক্ষা",
  "ব্যাংক",
  "স্বাস্থ্য",
  "ভূমি",
  "পাসপোর্ট",
  "সরকারি সেবা"
];

export default function LinkDirectoryModule() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [category, setCategory] = useState<LinkCategory>("সকল");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DIRECTORY_LINKS.filter((l) => {
      if (category !== "সকল" && l.category !== category) return false;
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.domain.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const copyUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      pushToast("success", "লিংকটি কপি করা হয়েছে।");
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      pushToast("error", "লিংক কপি করা যায়নি।");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#f8fafc]">গুরুত্বপূর্ণ সরকারি ও সেবা লিংক</h1>
          <p className="mt-1 text-sm text-[#94a3b8]">
            যাচাইকৃত বাংলাদেশ সরকারি পোর্টাল ও নির্ভরযোগ্য তথ্য লিংকের একীভূত ডিরেক্টরি।
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="পোর্টাল বা সেবা খুঁজুন..."
            className="h-9 w-64 rounded-lg border border-[#263445] bg-[#111827] pl-9 pr-3 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
          />
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {LINK_CATEGORIES.map((cat) => (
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

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((item) => (
          <article
            key={item.id}
            className="flex flex-col justify-between rounded-xl border border-[#263445] bg-[#17212d] p-5 transition hover:border-[#10b981]/40"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-[#111827] px-2 py-0.5 text-[11px] font-medium text-[#cbd5e1]">
                  {item.category}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
                    item.type === "official"
                      ? "bg-[#10b981]/15 text-[#10b981]"
                      : "bg-[#263445] text-[#cbd5e1]"
                  }`}
                >
                  {item.type === "official" && <ShieldCheck className="h-3 w-3" />}
                  {item.type === "official" ? "অফিশিয়াল পোর্টাল" : "তথ্য পোর্টাল"}
                </span>
              </div>
              <h3 className="mt-3 text-sm font-semibold text-[#f8fafc]">{item.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#94a3b8]">{item.description}</p>
              <div className="mt-2.5 truncate font-mono text-[11px] text-[#64748b]">{item.domain}</div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#263445] pt-3">
              <button
                type="button"
                onClick={() => void copyUrl(item.id, item.url)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#263445] bg-[#111827] px-2.5 py-1.5 text-xs text-[#cbd5e1] hover:border-[#10b981]/50 hover:text-[#f8fafc]"
              >
                {copiedId === item.id ? <Check className="h-3.5 w-3.5 text-[#10b981]" /> : <Copy className="h-3.5 w-3.5" />}
                কপি
              </button>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
              >
                ভিজিট করুন
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
