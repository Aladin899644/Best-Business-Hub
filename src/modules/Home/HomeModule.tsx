import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  ExternalLink,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X
} from "lucide-react";
import {
  INITIAL_APPLICATION_PORTALS,
  PORTAL_CATEGORY_IMAGES,
  getPortalFaviconUrl
} from "@/data/applicationPortals";
import { useWorkspaceStore } from "@/store/workspaceStore";
import type { ApplicationPortalItem, CircularCategory } from "@/types";

const PORTAL_CATEGORIES: CircularCategory[] = [
  "সকল",
  "সরকারি চাকরি",
  "বেসরকারি চাকরি",
  "ভর্তি",
  "শিক্ষা",
  "স্কলারশিপ"
];

interface PortalPreviewMap {
  [domain: string]: { imageUrl?: string; logoUrl?: string };
}

function PortalCardVisual({
  item,
  preview
}: {
  item: ApplicationPortalItem;
  preview?: { imageUrl?: string; logoUrl?: string };
}) {
  const [ogFailed, setOgFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const realPhoto = !ogFailed ? (item.imageUrl || preview?.imageUrl || "") : "";
  const logoSrc = item.logoUrl || preview?.logoUrl || getPortalFaviconUrl(item.domain);
  const fallbackBanner = PORTAL_CATEGORY_IMAGES[item.category];

  return (
    <div className="relative h-36 w-full overflow-hidden rounded-t-xl border-b border-[#263445] bg-[#0b1117]">
      {realPhoto ? (
        <img
          src={realPhoto}
          alt={item.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setOgFailed(true)}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <img
          src={fallbackBanner}
          alt={item.category}
          loading="lazy"
          className="h-full w-full object-cover opacity-80 transition duration-300 group-hover:scale-[1.03]"
        />
      )}

      {/* Subtle gradient overlay for readability */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b1117]/90 via-[#0b1117]/25 to-[#0b1117]/40" />

      {/* Top mini browser address bar showing real domain */}
      <div className="absolute left-2.5 right-2.5 top-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 rounded-md border border-white/10 bg-[#0b1117]/75 px-2 py-1 text-[10px] font-medium text-[#cbd5e1] backdrop-blur-sm">
          <Lock className="h-2.5 w-2.5 shrink-0 text-[#10b981]" />
          <span className="truncate">{item.domain}</span>
        </div>
        {(item.isAutoDiscovered || item.isUserAdded) && (
          <span className="shrink-0 rounded bg-[#10b981] px-1.5 py-0.5 text-[10px] font-bold text-[#0b1117]">
            {item.isUserAdded ? "যুক্ত করা" : "নতুন আপডেট"}
          </span>
        )}
      </div>

      {/* Bottom real website logo + category badge */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-end justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-white shadow-md">
            {!logoFailed ? (
              <img
                src={logoSrc}
                alt={item.organization}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="h-7 w-7 object-contain"
              />
            ) : (
              <Globe className="h-5 w-5 text-[#0f172a]" />
            )}
          </div>
          <span className="rounded bg-[#0b1117]/80 px-2 py-0.5 text-[10px] font-semibold text-[#10b981] backdrop-blur-sm">
            {item.category}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function HomeModule() {
  const bookmarkedIds = useWorkspaceStore((s) => s.bookmarkedCircularIds);
  const toggleBookmark = useWorkspaceStore((s) => s.toggleBookmarkCircular);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [category, setCategory] = useState<CircularCategory>("সকল");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(12);
  const [selectedPortal, setSelectedPortal] = useState<ApplicationPortalItem | null>(null);

  const [discoveredPortals, setDiscoveredPortals] = useState<ApplicationPortalItem[]>([]);
  const [previews, setPreviews] = useState<PortalPreviewMap>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Add new custom website modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newCategory, setNewCategory] = useState<Exclude<CircularCategory, "সকল">>("সরকারি চাকরি");
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);

  const runLiveSync = useCallback(
    async (silent = false) => {
      setSyncing(true);
      try {
        const res = await fetch("/api/hub/application-portals/sync", { method: "POST" });
        if (!res.ok) throw new Error("আপডেট করা যায়নি।");
        const data = await res.json();
        if (Array.isArray(data.discovered)) setDiscoveredPortals(data.discovered);
        if (data.previews && typeof data.previews === "object") setPreviews(data.previews);
        if (data.lastSyncedAt) setLastSyncedAt(data.lastSyncedAt);
        if (!silent) {
          if (data.addedCount > 0) {
            pushToast("success", `স্বয়ংক্রিয়ভাবে ${data.addedCount}টি নতুন আবেদন ওয়েবসাইট/বিজ্ঞপ্তি যুক্ত হয়েছে!`);
          } else {
            pushToast("info", "সব আবেদন পোর্টাল ও বিজ্ঞপ্তি ইতিমধ্যে সর্বশেষ অবস্থায় আছে।");
          }
        }
      } catch {
        if (!silent) {
          pushToast("error", "অটো আপডেট এই মুহূর্তে করা যায়নি। ইন্টারনেট সংযোগ যাচাই করুন।");
        }
      } finally {
        setSyncing(false);
      }
    },
    [pushToast]
  );

  // Load saved auto-discovered portals & trigger silent refresh if older than 6 hours
  useEffect(() => {
    let active = true;
    fetch("/api/hub/application-portals")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.discovered)) setDiscoveredPortals(data.discovered);
        if (data.previews && typeof data.previews === "object") setPreviews(data.previews);
        if (data.lastSyncedAt) setLastSyncedAt(data.lastSyncedAt);

        const lastMs = data.lastSyncedAt ? new Date(data.lastSyncedAt).getTime() : 0;
        const stale = !lastMs || Date.now() - lastMs > 6 * 60 * 60 * 1000;
        if (stale) {
          void runLiveSync(true);
        }
      })
      .catch(() => {
        // Initial 45 verified portals still render instantly offline
      });
    return () => {
      active = false;
    };
  }, [runLiveSync]);

  // Gently enrich live og:image photos for visible portals lacking cached preview
  const allPortals = useMemo(() => {
    const seenUrls = new Set<string>();
    const merged: ApplicationPortalItem[] = [];
    for (const item of [...discoveredPortals, ...INITIAL_APPLICATION_PORTALS]) {
      const key = item.url.replace(/\/+$/, "").toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      merged.push(item);
    }
    return merged;
  }, [discoveredPortals]);

  useEffect(() => {
    const missing = INITIAL_APPLICATION_PORTALS
      .filter((item) => !previews[item.domain] && !item.imageUrl)
      .slice(0, 6);
    if (!missing.length) return;

    let cancelled = false;
    (async () => {
      for (const portal of missing) {
        if (cancelled) break;
        try {
          const r = await fetch(`/api/hub/portal-preview?url=${encodeURIComponent(portal.url)}`);
          if (!r.ok) continue;
          const info = await r.json();
          if (cancelled) break;
          setPreviews((prev) => ({
            ...prev,
            [portal.domain]: {
              imageUrl: info.imageUrl || "",
              logoUrl: info.logoUrl || getPortalFaviconUrl(portal.domain)
            }
          }));
        } catch {
          // Skip quietly
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { "সকল": allPortals.length };
    for (const item of allPortals) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [allPortals]);

  const filteredPortals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allPortals.filter((c) => {
      if (category !== "সকল" && c.category !== category) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.domain.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [allPortals, category, search]);

  const handleAddPortal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;
    setAdding(true);
    try {
      const normalized = /^https?:\/\//i.test(newUrl.trim()) ? newUrl.trim() : `https://${newUrl.trim()}`;
      const res = await fetch("/api/hub/application-portals/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: normalized,
          category: newCategory,
          title: newTitle.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "যুক্ত করা যায়নি।");
      if (Array.isArray(data.discovered)) setDiscoveredPortals(data.discovered);
      if (data.previews && typeof data.previews === "object") setPreviews(data.previews);
      setNewUrl("");
      setNewTitle("");
      setShowAddModal(false);
      setCategory("সকল");
      pushToast("success", "নতুন ওয়েবসাইট ছবি ও লোগোসহ সফলভাবে যুক্ত হয়েছে!");
    } catch (err) {
      pushToast("error", (err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-[#f8fafc] sm:text-xl">
                সকল আবেদন পোর্টাল ও ওয়েবসাইট
              </h2>
              <span className="rounded border border-[#10b981]/40 bg-[#10b981]/10 px-2 py-0.5 text-[11px] font-semibold text-[#10b981] tabular-nums">
                {allPortals.length}টি পোর্টাল
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              সরকারি/বেসরকারি চাকরি, ভর্তি, শিক্ষা ও স্কলারশিপের সব ওয়েবসাইট — নতুন পোর্টাল ও বিজ্ঞপ্তি স্বয়ংক্রিয়ভাবে ছবি ও লোগোসহ যুক্ত হয়।
              {lastSyncedAt && (
                <span className="ml-1.5 text-[#64748b]">
                  (শেষ আপডেট: {new Date(lastSyncedAt).toLocaleDateString("bn-BD")})
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94a3b8]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleCount(12);
                }}
                placeholder="পোর্টাল বা চাকরি খুঁজুন..."
                className="h-8 w-44 rounded-lg border border-[#263445] bg-[#111827] pl-8 pr-3 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none sm:w-56"
              />
            </div>

            <button
              type="button"
              disabled={syncing}
              onClick={() => void runLiveSync(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#10b981]/40 bg-[#10b981]/10 px-3 text-xs font-medium text-[#10b981] transition hover:bg-[#10b981] hover:text-[#0b1117] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span>{syncing ? "আপডেট হচ্ছে..." : "অটো আপডেট"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#10b981] px-3 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>নতুন ওয়েবসাইট</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {PORTAL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setCategory(cat);
                setVisibleCount(12);
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                category === cat
                  ? "bg-[#10b981] text-[#0b1117]"
                  : "border border-[#263445] bg-[#17212d] text-[#94a3b8] hover:text-[#f8fafc]"
              }`}
            >
              <span>{cat}</span>
              <span
                className={`rounded px-1.5 py-0.2 text-[10px] tabular-nums ${
                  category === cat ? "bg-[#0b1117]/20 text-[#0b1117]" : "bg-[#111827] text-[#64748b]"
                }`}
              >
                {categoryCounts[cat] || 0}
              </span>
            </button>
          ))}
        </div>

        {filteredPortals.length === 0 ? (
          <div className="rounded-xl border border-[#263445] bg-[#17212d] px-4 py-12 text-center text-sm text-[#94a3b8]">
            এই ফিল্টারে কোনো আবেদন পোর্টাল পাওয়া যায়নি।
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredPortals.slice(0, visibleCount).map((item) => {
              const saved = bookmarkedIds.includes(item.id);
              return (
                <article
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-[#263445] bg-[#17212d] transition hover:border-[#10b981]/50"
                >
                  <PortalCardVisual item={item} preview={previews[item.domain]} />

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-[11px] font-medium text-[#94a3b8]">
                          {item.organization}
                        </p>
                        <button
                          type="button"
                          onClick={() => toggleBookmark(item.id)}
                          className="shrink-0 rounded p-0.5 text-[#94a3b8] transition hover:text-[#f59e0b]"
                          aria-label="বুকমার্ক করুন"
                        >
                          <Bookmark className={`h-3.5 w-3.5 ${saved ? "fill-[#f59e0b] text-[#f59e0b]" : ""}`} />
                        </button>
                      </div>

                      <h3 className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-[#f8fafc] group-hover:text-[#10b981]">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#94a3b8]">
                        {item.description}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#263445] pt-3">
                      <span className="truncate text-[10px] text-[#64748b]">
                        {item.publishedDate ? `প্রকাশ: ${item.publishedDate}` : item.domain}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedPortal(item)}
                          className="rounded-md border border-[#263445] bg-[#111827] px-2.5 py-1 text-xs text-[#f8fafc] transition hover:border-[#10b981]/50"
                        >
                          বিস্তারিত
                        </button>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-[#10b981] px-2.5 py-1 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
                        >
                          আবেদন
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {filteredPortals.length > visibleCount && (
          <div className="flex justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + 12)}
              className="rounded-lg border border-[#263445] bg-[#17212d] px-4 py-2 text-xs font-medium text-[#f8fafc] transition hover:border-[#10b981]/50"
            >
              আরও দেখুন ({filteredPortals.length - visibleCount}টি বাকি)
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(filteredPortals.length)}
              className="rounded-lg border border-[#10b981]/40 bg-[#10b981]/10 px-4 py-2 text-xs font-medium text-[#10b981] transition hover:bg-[#10b981] hover:text-[#0b1117]"
            >
              সবগুলো একসাথে দেখুন
            </button>
          </div>
        )}
      </section>

      {/* Portal Details Modal */}
      {selectedPortal && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0b1117]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedPortal(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#263445] bg-[#17212d] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <PortalCardVisual item={selectedPortal} preview={previews[selectedPortal.domain]} />

            <div className="p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[#f8fafc]">{selectedPortal.title}</h3>
                  <p className="mt-0.5 text-xs text-[#94a3b8]">
                    {selectedPortal.organization} · {selectedPortal.domain}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPortal(null)}
                  className="rounded-lg p-1 text-[#94a3b8] hover:text-[#f8fafc]"
                  aria-label="বন্ধ করুন"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-[#cbd5e1]">
                {selectedPortal.description}
              </p>

              <div className="mt-4 rounded-xl border border-[#263445] bg-[#111827] p-4">
                <h4 className="text-xs font-semibold text-[#f8fafc]">আবেদনের সাধারণ চেকলিস্ট</h4>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[#94a3b8]">
                  {selectedPortal.requirements.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPortal(null)}
                  className="rounded-lg border border-[#263445] px-4 py-2 text-xs font-medium text-[#cbd5e1] hover:text-[#f8fafc]"
                >
                  বন্ধ করুন
                </button>
                <a
                  href={selectedPortal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
                >
                  অফিশিয়াল ওয়েবসাইটে আবেদন করুন
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add New Website Modal (auto-fetches photo, title & logo) */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0b1117]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={(e) => void handleAddPortal(e)}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-base font-bold text-[#f8fafc]">
                  <Sparkles className="h-4 w-4 text-[#10b981]" />
                  নতুন আবেদন ওয়েবসাইট যুক্ত করুন
                </h3>
                <p className="mt-0.5 text-xs text-[#94a3b8]">
                  লিংক দিলে ওয়েবসাইটের ছবি, লোগো ও তথ্য স্বয়ংক্রিয়ভাবে যুক্ত হবে।
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-[#94a3b8] hover:text-[#f8fafc]"
                aria-label="বন্ধ করুন"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#cbd5e1]">
                  ওয়েবসাইটের লিংক (URL) *
                </label>
                <input
                  type="text"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://example.teletalk.com.bd/"
                  className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#cbd5e1]">
                  ক্যাটাগরি
                </label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as Exclude<CircularCategory, "সকল">)}
                  className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc] focus:border-[#10b981] focus:outline-none"
                >
                  <option value="সরকারি চাকরি">সরকারি চাকরি</option>
                  <option value="বেসরকারি চাকরি">বেসরকারি চাকরি</option>
                  <option value="ভর্তি">ভর্তি</option>
                  <option value="শিক্ষা">শিক্ষা</option>
                  <option value="স্কলারশিপ">স্কলারশিপ</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#cbd5e1]">
                  শিরোনাম (ঐচ্ছিক — খালি রাখলে অটো নেবে)
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="যেমন: নতুন নিয়োগ বা ভর্তি আবেদন"
                  className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg border border-[#263445] px-4 py-2 text-xs font-medium text-[#cbd5e1] hover:text-[#f8fafc]"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={adding || !newUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white disabled:opacity-50"
              >
                {adding ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ছবি ও তথ্য আনা হচ্ছে...
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    যুক্ত করুন
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
