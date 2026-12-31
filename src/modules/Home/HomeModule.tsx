import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ExternalLink,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Wrench,
  X
} from "lucide-react";
import {
  INITIAL_APPLICATION_PORTALS,
  PORTAL_CATEGORIES,
  PORTAL_CATEGORY_IMAGES,
  getPortalFaviconUrl
} from "@/data/applicationPortals";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { TOOL_ITEMS } from "@/data/tools";
import { ToolIcon } from "@/components/Icon";
import { ToolFreeLink } from "@/components/ToolFreeLink";
import type { ApplicationPortalItem, CircularCategory, ToolCategory } from "@/types";

interface PortalPreviewMap {
  [domain: string]: { imageUrl?: string; logoUrl?: string };
}

// Browser-side copy of the last synced portal list. Render restarts can
// briefly serve an empty auto-discovered list; without this the count
// dropped on reload and only came back after a manual "অটো আপডেট".
const PORTAL_CACHE_KEY = "sera-application-portals-cache-v1";
interface PortalCache {
  discovered: ApplicationPortalItem[];
  previews: PortalPreviewMap;
  lastSyncedAt: string | null;
}
function readPortalCache(): PortalCache {
  try {
    const raw = window.localStorage.getItem(PORTAL_CACHE_KEY);
    if (!raw) return { discovered: [], previews: {}, lastSyncedAt: null };
    const parsed = JSON.parse(raw);
    return {
      discovered: Array.isArray(parsed.discovered) ? parsed.discovered : [],
      previews: parsed.previews && typeof parsed.previews === "object" ? parsed.previews : {},
      lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null
    };
  } catch {
    return { discovered: [], previews: {}, lastSyncedAt: null };
  }
}
function writePortalCache(cache: PortalCache) {
  try { window.localStorage.setItem(PORTAL_CACHE_KEY, JSON.stringify(cache)); } catch { /* quota/private mode */ }
}
function mergePortalSnapshot(
  current: PortalCache,
  incoming: { discovered?: unknown; previews?: unknown; lastSyncedAt?: unknown }
): PortalCache {
  const incomingDiscovered = Array.isArray(incoming.discovered) ? incoming.discovered as ApplicationPortalItem[] : null;
  const incomingSynced = typeof incoming.lastSyncedAt === "string" ? incoming.lastSyncedAt : null;
  const currentMs = current.lastSyncedAt ? new Date(current.lastSyncedAt).getTime() : 0;
  const incomingMs = incomingSynced ? new Date(incomingSynced).getTime() : 0;
  // An empty/shorter list from a just-restarted server must not erase a
  // newer-or-equal synced list already shown to this browser.
  const keepCurrent = Boolean(
    incomingDiscovered && current.discovered.length > incomingDiscovered.length && incomingMs <= currentMs
  );
  const next: PortalCache = {
    discovered: keepCurrent ? current.discovered : (incomingDiscovered ?? current.discovered),
    previews: incoming.previews && typeof incoming.previews === "object"
      ? { ...current.previews, ...(incoming.previews as PortalPreviewMap) }
      : current.previews,
    lastSyncedAt: incomingMs >= currentMs ? (incomingSynced || current.lastSyncedAt) : current.lastSyncedAt
  };
  writePortalCache(next);
  return next;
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
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setOgFailed(true)}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <img
          src={fallbackBanner}
          alt={item.category}
          loading="lazy"
          decoding="async"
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
                decoding="async"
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
  const openTool = useWorkspaceStore((s) => s.openTool);
  const favoriteToolIds = useWorkspaceStore((s) => s.favoriteToolIds);
  const toggleFavoriteTool = useWorkspaceStore((s) => s.toggleFavoriteTool);

  const [toolQuery, setToolQuery] = useState(() => { try { return new URLSearchParams(window.location.search).get("q") || ""; } catch { return ""; } });
  const [toolCategory, setToolCategory] = useState<"সকল" | ToolCategory>("সকল");
  const [showAllTools, setShowAllTools] = useState(false);

  const [category, setCategory] = useState<CircularCategory>("সকল");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(12);
  const [selectedPortal, setSelectedPortal] = useState<ApplicationPortalItem | null>(null);

  const [initialPortalCache] = useState<PortalCache>(() => readPortalCache());
  const [discoveredPortals, setDiscoveredPortals] = useState<ApplicationPortalItem[]>(initialPortalCache.discovered);
  const [previews, setPreviews] = useState<PortalPreviewMap>(initialPortalCache.previews);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(initialPortalCache.lastSyncedAt);
  const [syncing, setSyncing] = useState(false);

  const applyPortalSnapshot = useCallback((data: { discovered?: unknown; previews?: unknown; lastSyncedAt?: unknown }) => {
    const merged = mergePortalSnapshot(readPortalCache(), data);
    setDiscoveredPortals(merged.discovered);
    setPreviews(merged.previews);
    setLastSyncedAt(merged.lastSyncedAt);
    return merged;
  }, []);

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
        applyPortalSnapshot(data);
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
    [applyPortalSnapshot, pushToast]
  );

  // Deep link /studio-hub#application-portals: the section only exists
  // after this lazy module renders, so the browser's native anchor jump
  // has already missed it and the page lands at the top. Scroll as soon
  // as the section is in the DOM (layout effect, instant — a smooth
  // scroll from the top takes ~1s and any route/layout change in that
  // window cancels it), then re-check through late layout shifts
  // (fonts, portal fetch, preview images). Also handle the hash
  // changing while Home is already mounted (back/forward, same-page
  // link), where a mount-only effect would never run again. Any real
  // user scroll input cancels the retries so we never fight the user.
  useLayoutEffect(() => {
    let cancelled = false;
    let timers: number[] = [];
    const clearTimers = () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers = [];
    };
    const scrollToPortals = () => {
      if (cancelled || window.location.hash !== "#application-portals") return;
      const el = document.getElementById("application-portals");
      if (!el) return;
      // scroll-mt-24 on the section leaves a 96px top offset.
      if (Math.abs(el.getBoundingClientRect().top - 96) > 8) {
        el.scrollIntoView({ behavior: "auto", block: "start" });
      }
    };
    const schedule = () => {
      if (window.location.hash !== "#application-portals") return;
      cancelled = false;
      clearTimers();
      window.requestAnimationFrame(scrollToPortals);
      timers = [50, 150, 350, 800, 1500].map((ms) =>
        window.setTimeout(scrollToPortals, ms)
      );
    };
    const cancel = () => {
      cancelled = true;
      clearTimers();
    };
    schedule();
    window.addEventListener("hashchange", schedule);
    window.addEventListener("wheel", cancel, { passive: true });
    window.addEventListener("touchmove", cancel, { passive: true });
    window.addEventListener("keydown", cancel);
    window.addEventListener("pointerdown", cancel);
    return () => {
      clearTimers();
      window.removeEventListener("hashchange", schedule);
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("touchmove", cancel);
      window.removeEventListener("keydown", cancel);
      window.removeEventListener("pointerdown", cancel);
    };
  }, []);

  // Load saved auto-discovered portals & trigger silent daily refresh if older than 24 hours

  useEffect(() => {
    let active = true;
    fetch("/api/hub/application-portals")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const merged = applyPortalSnapshot(data);
        const lastMs = merged.lastSyncedAt ? new Date(merged.lastSyncedAt).getTime() : 0;
        const stale = !lastMs || Date.now() - lastMs > 24 * 60 * 60 * 1000;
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
  }, [applyPortalSnapshot, runLiveSync]);

  // Gently enrich live og:image photos for visible portals lacking cached preview
  const allPortals = useMemo(() => {
    const canonical = (raw: string) => {
      try {
        const u = new URL(raw);
        const path = u.pathname.replace(/\/{2,}/g, "/")
          .replace(/\/(?:index|default|home)(?:\.(?:php|html?|aspx?|jsp))?\/?$/i, "")
          .replace(/\/+$/, "") || "/";
        const params = [...u.searchParams.entries()]
          .filter(([k]) => !/^(utm_|fbclid|gclid|mc_|phpsessid|sessionid|jsessionid|sid|ref|source)$/i.test(k))
          .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
        return `${u.hostname.replace(/^www\./i, "").toLowerCase()}${path.toLowerCase()}${params.length ? `?${new URLSearchParams(params)}` : ""}`;
      } catch { return raw.replace(/\/+$/, "").toLowerCase(); }
    };
    const identities = (item: ApplicationPortalItem) => {
      const host = item.domain.replace(/^www\./i, "").toLowerCase();
      const title = item.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const acronym = title.match(/\b[a-z]{3,8}\b/)?.[0];
      return [`url:${canonical(item.url)}`, `host-title:${host}|${title}`,
        ...(acronym ? [`host-acronym:${host}|${acronym}`] : [])];
    };
    const seen = new Set<string>();
    const merged: ApplicationPortalItem[] = [];
    // Curated/user entries win over auto-discovered variants (e.g. EPST
    // www/index/query duplicates) instead of being shadowed by them.
    const ordered = [
      ...discoveredPortals.filter((i) => i.isUserAdded),
      ...INITIAL_APPLICATION_PORTALS,
      ...discoveredPortals.filter((i) => !i.isUserAdded)
    ];
    for (const item of ordered) {
      const ids = identities(item);
      if (ids.some((id) => seen.has(id))) continue;
      ids.forEach((id) => seen.add(id));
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
        c.description.toLowerCase().includes(q) ||
        c.requirements.join(" ").toLowerCase().includes(q)
      );
    });
  }, [allPortals, category, search]);


  const toolCategories = useMemo(
    () => ["সকল", ...Array.from(new Set(TOOL_ITEMS.map((t) => t.category)))] as ("সকল" | ToolCategory)[],
    []
  );
  const primaryToolCount = useMemo(() => TOOL_ITEMS.filter((t) => !t.isExpandable).length, []);
  const filteredTools = useMemo(() => {
    const tokens = toolQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Searching or filtering always scans every tool, even while the
    // expandable group is collapsed, so no tool is unfindable.
    const scanningAll = tokens.length > 0 || toolCategory !== "সকল";
    return TOOL_ITEMS.filter((t) => {
      if (!showAllTools && !scanningAll && t.isExpandable) return false;
      if (toolCategory !== "সকল" && t.category !== toolCategory) return false;
      if (!tokens.length) return true;
      const haystack = [t.id, t.title, t.shortDesc, t.category, ...t.keywords]
        .join(" ")
        .toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }, [toolQuery, toolCategory, showAllTools]);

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
      applyPortalSnapshot(data);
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
    <div className="space-y-8">
      {/* Tools grid: every TOOL_ITEMS entry opens from here via openTool */}
      <section className="space-y-4" aria-label="অনলাইন টুলস">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Wrench className="h-5 w-5 shrink-0 text-[#10b981]" />
              <h2 className="text-lg font-bold text-[#f8fafc] sm:text-xl">অনলাইন টুলস</h2>
              <span className="rounded border border-[#10b981]/40 bg-[#10b981]/10 px-2 py-0.5 text-[11px] font-semibold text-[#10b981] tabular-nums">
                {TOOL_ITEMS.length}টি টুল
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              ফটো স্টুডিও, ডকুমেন্ট খসড়া, CV, PDF ও ইমেজ ইউটিলিটি, QR ও স্বাক্ষর — যেকোনো টুলে ক্লিক করলেই খুলবে।
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#94a3b8]" />
            <input
              type="text"
              value={toolQuery}
              onChange={(e) => setToolQuery(e.target.value)}
              placeholder="টুল খুঁজুন (যেমন: QR, CV, পাসপোর্ট)..."
              aria-label="টুল খুঁজুন"
              className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] pl-9 pr-8 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
            />
            {toolQuery && (
              <button
                type="button"
                onClick={() => setToolQuery("")}
                className="absolute right-1.5 top-1.5 rounded p-1 text-[#94a3b8] hover:text-[#f8fafc]"
                aria-label="টুল সার্চ মুছুন"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {toolCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setToolCategory(cat)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                toolCategory === cat
                  ? "bg-[#10b981] text-[#0b1117]"
                  : "border border-[#263445] bg-[#17212d] text-[#94a3b8] hover:text-[#f8fafc]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {filteredTools.length === 0 ? (
          <div className="rounded-xl border border-[#263445] bg-[#17212d] px-4 py-10 text-center text-sm text-[#94a3b8]">
            <p>এই সার্চে কোনো টুল পাওয়া যায়নি।</p>
            <button
              type="button"
              onClick={() => {
                setToolQuery("");
                setToolCategory("সকল");
              }}
              className="mt-3 rounded-lg border border-[#10b981]/40 bg-[#10b981]/10 px-3 py-1.5 text-xs font-medium text-[#10b981] hover:bg-[#10b981] hover:text-[#0b1117]"
            >
              সার্চ ও ফিল্টার মুছুন
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredTools.map((tool) => {
              const isFav = favoriteToolIds.includes(tool.id);
              return (
                <article
                  key={tool.id}
                  onMouseEnter={() => {
                    // Warm the AI background remover before the click so
                    // removal feels instant inside the photo tools.
                    if (["photo-studio-bd", "joint-photo-maker", "photo-bg-editor"].includes(tool.id)) {
                      void import("@/services/bgRemovalService")
                        .then((mod) => mod.preloadFreeAiBgRemover())
                        .catch(() => {});
                    }
                  }}
                  className="flex min-w-0 flex-col justify-between rounded-xl border border-[#263445] bg-[#17212d] p-4 transition hover:border-[#10b981]/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#10b981]">
                        <ToolIcon name={tool.iconName} className="h-5 w-5" />
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleFavoriteTool(tool.id)}
                        className="shrink-0 rounded p-1 text-[#94a3b8] transition hover:text-[#f59e0b]"
                        aria-label="প্রিয় তালিকায় রাখুন"
                      >
                        <Star className={`h-4 w-4 ${isFav ? "fill-[#f59e0b] text-[#f59e0b]" : ""}`} />
                      </button>
                    </div>
                    <h3 className="mt-3 break-words text-sm font-semibold text-[#f8fafc]">
                      {tool.title}
                      {tool.badge && (
                        <span className="ml-1.5 rounded bg-[#10b981]/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-[#10b981]">
                          {tool.badge}
                        </span>
                      )}
                      {tool.isUnofficialHelper && (
                        <span className="ml-1.5 rounded bg-[#f59e0b]/15 px-1.5 py-0.5 align-middle text-[10px] font-medium text-[#f59e0b]">
                          খসড়া সহায়ক
                        </span>
                      )}
                    </h3>
                    <p className="mt-1.5 line-clamp-2 break-words text-xs leading-relaxed text-[#94a3b8]">
                      {tool.shortDesc}
                    </p>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#263445] pt-3">
                    <span className="min-w-0 truncate text-[11px] text-[#64748b]">{tool.category}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {tool.freeLink && (
                        <button
                          type="button"
                          onClick={() => openTool(tool)}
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
                          onClick={() => openTool(tool)}
                          className="rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
                        >
                          খুলুন
                        </button>
                      )}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {TOOL_ITEMS.length > primaryToolCount && !toolQuery && toolCategory === "সকল" && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              aria-expanded={showAllTools}
              onClick={() => setShowAllTools((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-4 py-2 text-xs font-medium text-[#f8fafc] transition hover:border-[#10b981]/50"
            >
              <ChevronDown className={`h-3.5 w-3.5 text-[#10b981] transition ${showAllTools ? "rotate-180" : ""}`} />
              {showAllTools
                ? `মূল ${primaryToolCount}টি টুল দেখান`
                : `আরও ${TOOL_ITEMS.length - primaryToolCount}টি টুলসহ সব ${TOOL_ITEMS.length}টি দেখুন`}
            </button>
          </div>
        )}
      </section>

      <section id="application-portals" className="space-y-4 scroll-mt-24">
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
              NID, পাসপোর্ট, ভূমি, ব্যাংক-কর, স্বাস্থ্য, চাকরি, ভর্তি, শিক্ষা বোর্ডসহ সব আবেদন ওয়েবসাইট — প্রতিদিন অফিসিয়াল উৎস যাচাই করে নতুন পোর্টাল স্বয়ংক্রিয়ভাবে যুক্ত হয়, খুলুন চাপলেই ওয়েবসাইট আসবে।
              {lastSyncedAt && (
                <span className="ml-1.5 text-[#64748b]">
                  (শেষ আপডেট: {new Date(lastSyncedAt).toLocaleDateString("bn-BD")})
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[160px] flex-1 sm:flex-none">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94a3b8]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleCount(12);
                }}
                placeholder="পোর্টাল বা চাকরি খুঁজুন..."
                className="h-8 w-full min-w-0 rounded-lg border border-[#263445] bg-[#111827] pl-8 pr-3 text-xs text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none sm:w-56"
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
                          খুলুন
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
                  খুলুন — অফিশিয়াল ওয়েবসাইট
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
                  {PORTAL_CATEGORIES.filter((cat) => cat !== "সকল").map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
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
