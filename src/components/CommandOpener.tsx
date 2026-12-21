import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Clock,
  Home,
  Link2,
  Search,
  Sparkles,
  Star,
  User,
  Users,
  Camera,
  Wrench,
  X,
  Briefcase
} from "lucide-react";
import { COMMAND_CATEGORIES, TOOL_ITEMS } from "@/data/tools";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ToolIcon } from "@/components/Icon";
import type { CommandCategoryId, ModuleId } from "@/types";

interface OpenerEntry {
  id: string;
  title: string;
  subtitle: string;
  category: CommandCategoryId;
  iconName?: string;
  module?: ModuleId;
  toolId?: string;
  href?: string;
  badge?: string;
  onSelect: () => void;
}

export function CommandOpener() {
  const open = useWorkspaceStore((s) => s.commandOpenerOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandOpenerOpen);
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const openDocTemplate = useWorkspaceStore((s) => s.openDocTemplate);
  const openUtilityTool = useWorkspaceStore((s) => s.openUtilityTool);
  const globalSearch = useWorkspaceStore((s) => s.globalSearch);
  const setGlobalSearch = useWorkspaceStore((s) => s.setGlobalSearch);
  const favoriteToolIds = useWorkspaceStore((s) => s.favoriteToolIds);
  const recentToolIds = useWorkspaceStore((s) => s.recentToolIds);
  const recordRecentTool = useWorkspaceStore((s) => s.recordRecentTool);
  const toggleFavoriteTool = useWorkspaceStore((s) => s.toggleFavoriteTool);

  const [category, setCategory] = useState<CommandCategoryId>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useWorkspaceStore.getState().commandOpenerOpen);
      } else if (e.key === "Escape" && useWorkspaceStore.getState().commandOpenerOpen) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const moduleEntries: OpenerEntry[] = useMemo(
    () => [
      {
        id: "mod-home",
        title: "হোম ও লাইভ সার্কুলার",
        subtitle: "মূল ড্যাশবোর্ড, চাকরি ও ভর্তির তালিকা",
        category: "home",
        module: "home",
        onSelect: () => setActiveModule("home")
      },
      {
        id: "mod-tools",
        title: "অনলাইন টুলস (৩০+ টুল)",
        subtitle: "ডকুমেন্ট জেনারেটর, PDF টুলস, QR ও ইমেজ ইউটিলিটি",
        category: "tools",
        module: "tools",
        onSelect: () => setActiveModule("tools")
      },
      {
        id: "mod-ai-studio",
        title: "AI স্মার্ট ফটো ও আউটফিট স্টুডিও",
        subtitle: "ব্যাকগ্রাউন্ড পরিবর্তন, পোশাক প্রিসেট ও AI এনহ্যান্স",
        category: "ai-studio",
        module: "ai-studio",
        badge: "AI",
        onSelect: () => setActiveModule("ai-studio")
      },
      {
        id: "mod-photo-studio",
        title: "Photo Studio BD — পাসপোর্ট ও স্ট্যাম্প",
        subtitle: "ক্রপ, ব্রাইটনেস, A4 ও ৪×৬ প্রিন্ট শিট তৈরি",
        category: "photo-studio",
        module: "photo-studio",
        onSelect: () => setActiveModule("photo-studio")
      },
      {
        id: "mod-joint-photo",
        title: "যৌথ ছবি তৈরি (Joint Photo)",
        subtitle: "দুই জনের ছবি একসাথে উচ্চমানে সাজিয়ে ডাউনলোড",
        category: "joint-photo",
        module: "joint-photo",
        onSelect: () => setActiveModule("joint-photo")
      },
      {
        id: "mod-links",
        title: "গুরুত্বপূর্ণ সরকারি ও সেবা লিংক",
        subtitle: "যাচাইকৃত সরকারি পোর্টাল ডিরেক্টরি",
        category: "links",
        module: "links",
        onSelect: () => setActiveModule("links")
      },
      {
        id: "mod-community",
        title: "কমিউনিটি ও সহায়তা",
        subtitle: "আইটি সদস্যসমূহ, আপডেট ও যোগাযোগ",
        category: "account",
        module: "community",
        onSelect: () => setActiveModule("community")
      },
      {
        id: "mod-account",
        title: "সদস্য প্রোফাইল ও ক্রেডিট ওয়ালেট",
        subtitle: "ক্রেডিট ব্যালেন্স, লেনদেন ইতিহাস ও বুকমার্ক",
        category: "account",
        module: "account",
        onSelect: () => setActiveModule("account")
      },
      {
        id: "mod-admin",
        title: "অ্যাডমিন কন্ট্রোল ও ড্যাশবোর্ড",
        subtitle: "অ্যাকাউন্ট-যাচাইকৃত ব্যবস্থাপনা প্যানেল",
        category: "account",
        module: "admin",
        onSelect: () => setActiveModule("admin")
      },
      {
        id: "ext-business",
        title: "বিজনেস ম্যানেজমেন্ট, POS ও বাকি খাতা",
        subtitle: "পণ্য তালিকা, স্টক, বাকি খাতা, Cloud Storage ও Jarvis AI খুলুন",
        category: "account",
        href: "/",
        badge: "ব্যবসা",
        onSelect: () => {
          if (window.top) window.top.location.href = "/";
          else window.location.href = "/";
        }
      }
    ],
    [setActiveModule]
  );

  const toolEntries: OpenerEntry[] = useMemo(
    () =>
      TOOL_ITEMS.map((tool) => ({
        id: `tool-${tool.id}`,
        toolId: tool.id,
        title: tool.title,
        subtitle: tool.shortDesc,
        category: tool.commandCategory,
        iconName: tool.iconName,
        badge: tool.badge,
        onSelect: () => {
          recordRecentTool(tool.id);
          if (tool.actionType === "module" && tool.targetModule) {
            setActiveModule(tool.targetModule);
          } else if (tool.actionType === "doc-generator" && tool.docTemplateId) {
            openDocTemplate(tool.docTemplateId);
          } else {
            openUtilityTool(tool.actionType);
            setActiveModule("tools");
          }
        }
      })),
    [openDocTemplate, openUtilityTool, recordRecentTool, setActiveModule]
  );

  const filtered = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    const combined = [...moduleEntries, ...toolEntries];
    return combined.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        (item.toolId && TOOL_ITEMS.find((t) => t.id === item.toolId)?.keywords.some((k) => k.toLowerCase().includes(q)))
      );
    });
  }, [category, globalSearch, moduleEntries, toolEntries]);

  useEffect(() => {
    setActiveIndex(0);
  }, [category, globalSearch]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].onSelect();
      setOpen(false);
    }
  };

  if (!open) return null;

  const recentItems = recentToolIds
    .map((id) => toolEntries.find((t) => t.toolId === id))
    .filter(Boolean) as OpenerEntry[];

  const favItems = favoriteToolIds
    .map((id) => toolEntries.find((t) => t.toolId === id))
    .filter(Boolean) as OpenerEntry[];

  const renderModuleIcon = (item: OpenerEntry) => {
    if (item.iconName) return <ToolIcon name={item.iconName} className="h-4 w-4 text-[#10b981]" />;
    if (item.href === "/business") return <Briefcase className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "home") return <Home className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "tools") return <Wrench className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "ai-studio") return <Sparkles className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "photo-studio") return <Camera className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "joint-photo") return <Users className="h-4 w-4 text-[#10b981]" />;
    if (item.module === "links") return <Link2 className="h-4 w-4 text-[#10b981]" />;
    return <User className="h-4 w-4 text-[#10b981]" />;
  };

  return (
    <div
      className="no-print fixed inset-0 z-[80] flex items-start justify-center bg-[#0b1117]/80 px-3 pt-10 backdrop-blur-sm sm:pt-16"
      role="dialog"
      aria-modal="true"
      aria-label="মাস্টার কমান্ড ওপেনার"
      onClick={() => setOpen(false)}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#263445] bg-[#111827] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Header */}
        <div className="flex items-center gap-2.5 border-b border-[#263445] px-4 py-3">
          <Search className="h-5 w-5 shrink-0 text-[#10b981]" />
          <input
            ref={inputRef}
            type="text"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="টুল, সেবা, সার্কুলার বা সরকারি লিংক খুঁজুন..."
            className="w-full bg-transparent text-sm text-[#f8fafc] placeholder-[#64748b] focus:outline-none sm:text-base"
          />
          {globalSearch && (
            <button
              type="button"
              onClick={() => setGlobalSearch("")}
              className="rounded p-1 text-[#94a3b8] hover:text-[#f8fafc]"
              aria-label="সার্চ মুছুন"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="shrink-0 rounded-md border border-[#263445] bg-[#17212d] px-2 py-1 font-mono text-[11px] text-[#94a3b8] hover:text-[#f8fafc]"
          >
            Esc
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-[#263445] bg-[#0b1117]/60 px-3 py-2">
          {COMMAND_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                category === cat.id
                  ? "bg-[#10b981] text-[#0b1117]"
                  : "border border-[#263445] bg-[#17212d] text-[#94a3b8] hover:text-[#f8fafc]"
              }`}
            >
              {cat.shortLabel}
            </button>
          ))}
        </div>

        {/* Scrollable List */}
        <div className="flex-1 overflow-y-auto p-3">
          {!globalSearch && category === "all" && recentItems.length > 0 && (
            <div className="mb-3">
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wide text-[#94a3b8]">
                <Clock className="h-3.5 w-3.5" />
                <span>সাম্প্রতিক ব্যবহৃত</span>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {recentItems.slice(0, 4).map((item) => (
                  <button
                    key={`rec-${item.id}`}
                    type="button"
                    onClick={() => {
                      item.onSelect();
                      setOpen(false);
                    }}
                    className="flex items-center gap-2.5 rounded-lg border border-[#263445]/70 bg-[#17212d]/70 px-3 py-2 text-left transition hover:border-[#10b981]/50 hover:bg-[#1e293b]"
                  >
                    {renderModuleIcon(item)}
                    <span className="truncate text-xs font-medium text-[#f8fafc]">{item.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!globalSearch && category === "all" && favItems.length > 0 && (
            <div className="mb-3">
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wide text-[#94a3b8]">
                <Star className="h-3.5 w-3.5 text-[#f59e0b]" />
                <span>প্রিয় টুলস</span>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {favItems.slice(0, 4).map((item) => (
                  <button
                    key={`fav-${item.id}`}
                    type="button"
                    onClick={() => {
                      item.onSelect();
                      setOpen(false);
                    }}
                    className="flex items-center gap-2.5 rounded-lg border border-[#263445]/70 bg-[#17212d]/70 px-3 py-2 text-left transition hover:border-[#10b981]/50 hover:bg-[#1e293b]"
                  >
                    {renderModuleIcon(item)}
                    <span className="truncate text-xs font-medium text-[#f8fafc]">{item.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wide text-[#94a3b8]">
            {globalSearch ? `অনুসন্ধান ফলাফল (${filtered.length})` : "সকল মডিউল ও টুলস"}
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-xl border border-[#263445] bg-[#17212d] px-4 py-10 text-center text-sm text-[#94a3b8]">
              কোনো টুল বা মডিউল পাওয়া যায়নি। অন্য একটি শব্দ দিয়ে খুঁজুন।
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((item, index) => {
                const isActive = item.module === activeModule;
                const isSelected = index === activeIndex;
                const isFav = item.toolId ? favoriteToolIds.includes(item.toolId) : false;

                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => setActiveIndex(index)}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 transition ${
                      isSelected
                        ? "border-[#10b981]/60 bg-[#1e293b]"
                        : "border-transparent bg-transparent hover:bg-[#17212d]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        item.onSelect();
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#263445] bg-[#0b1117]">
                        {renderModuleIcon(item)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-[#f8fafc]">{item.title}</span>
                          {isActive && (
                            <span className="shrink-0 rounded bg-[#10b981]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#10b981]">
                              চালু আছে
                            </span>
                          )}
                          {item.badge && !isActive && (
                            <span className="shrink-0 rounded bg-[#263445] px-1.5 py-0.5 text-[10px] text-[#cbd5e1]">
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-[#94a3b8]">{item.subtitle}</p>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.toolId && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavoriteTool(item.toolId!);
                          }}
                          className="rounded p-1.5 text-[#94a3b8] transition hover:text-[#f59e0b]"
                          aria-label="প্রিয় তালিকায় রাখুন"
                        >
                          <Star className={`h-3.5 w-3.5 ${isFav ? "fill-[#f59e0b] text-[#f59e0b]" : ""}`} />
                        </button>
                      )}
                      <ArrowRight className="h-3.5 w-3.5 text-[#64748b]" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-[#263445] bg-[#0b1117] px-4 py-2 text-[11px] text-[#64748b]">
          <div className="flex items-center gap-3">
            <span>↑↓ নির্বাচন</span>
            <span>Enter চালু করুন</span>
            <span>Esc বন্ধ করুন</span>
          </div>
          <span className="hidden sm:inline">কাজের অবস্থা সুরক্ষিত থাকে</span>
        </div>
      </div>
    </div>
  );
}
