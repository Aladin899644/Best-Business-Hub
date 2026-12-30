import { useState, useRef, useEffect } from "react";
import {
  Bell,
  Briefcase,
  Coins,
  Command,
  Home,
  LayoutGrid,
  Search,
  User
} from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function Topbar() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const setCommandOpenerOpen = useWorkspaceStore((s) => s.setCommandOpenerOpen);
  const globalSearch = useWorkspaceStore((s) => s.globalSearch);
  const setGlobalSearch = useWorkspaceStore((s) => s.setGlobalSearch);
  const credits = useWorkspaceStore((s) => s.credits);
  const notifications = useWorkspaceStore((s) => s.notifications);
  const markAllNotificationsRead = useWorkspaceStore((s) => s.markAllNotificationsRead);
  const session = useWorkspaceStore((s) => s.session);

  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const moduleLabels: Record<string, string> = {
    home: "হোম",
    tools: "অনলাইন টুলস",
    "doc-generator": "ডকুমেন্ট জেনারেটর",
    "ai-studio": "AI ফটো স্টুডিও",
    "photo-studio": "Photo Studio BD",
    "joint-photo": "যৌথ ছবি",
    "nid-scanner": "NID Card Scanner",
    ocr: "OCR — ছবি থেকে লেখা",
    gamma: "Gamma — AI প্রেজেন্টেশন",
    datawrapper: "Datawrapper — চার্ট তৈরি",
    cleanup: "Cleanup — ছবি থেকে মুছুন",
    "google-fonts": "Google Fonts — ফন্ট বাছাই",
    "class-central": "Class Central — অনলাইন কোর্স",
    links: "গুরুত্বপূর্ণ লিংক",
    community: "কমিউনিটি",
    account: "অ্যাকাউন্ট",
    admin: "অ্যাডমিন"
  };

  return (
    <header className="no-print sticky top-0 z-40 h-16 w-full border-b border-[#263445] bg-[#0b1117]/95 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1480px] items-center justify-between gap-3 px-4">
        {/* LEFT: Logo + Name + Home Indicator */}
        <div className="flex min-w-0 shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveModule("home")}
            className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 pr-2 text-left transition hover:opacity-90"
          >
            <img
              src="/app-icon.svg"
              alt="সেরা বিজনেস হাব"
              className="h-8 w-8 rounded-lg border border-[#263445]"
            />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-bold tracking-tight text-[#f8fafc] sm:text-base">
                সেরা বিজনেস হাব
              </div>
              <div className="hidden items-center gap-1 text-[11px] text-[#94a3b8] sm:flex">
                <Home className="h-3 w-3 text-[#10b981]" />
                <span>{moduleLabels[activeModule] || "হোম"}</span>
              </div>
            </div>
          </button>
        </div>

        {/* CENTER: Global Search Trigger */}
        <div className="hidden max-w-md flex-1 md:block">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#94a3b8]" />
            <input
              type="text"
              value={globalSearch}
              onFocus={() => setCommandOpenerOpen(true)}
              onChange={(e) => {
                setGlobalSearch(e.target.value);
                setCommandOpenerOpen(true);
              }}
              placeholder="যেকোনো টুল, সেবা বা তথ্য খুঁজুন..."
              className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] pl-9 pr-16 text-sm text-[#f8fafc] placeholder-[#64748b] transition focus:border-[#10b981] focus:outline-none"
            />
            <kbd className="pointer-events-none absolute right-2.5 hidden items-center gap-0.5 rounded border border-[#263445] bg-[#17212d] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8] lg:inline-flex">
              <Command className="h-2.5 w-2.5" />K
            </kbd>
          </div>
        </div>

        {/* RIGHT: Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <div data-sera-theme-switcher />
          <a
            href="/"
            target="_top"
            className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#263445] bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 hover:text-[#f8fafc] xl:inline-flex"
            title="পণ্য, POS, বাকি খাতা ও Jarvis AI ওয়ার্কস্পেস খুলুন"
          >
            <Briefcase className="h-3.5 w-3.5 text-[#10b981]" />
            <span>ব্যবসা ও বাকি খাতা</span>
          </a>

          {session.authenticated && (<button
            type="button"
            onClick={() => setActiveModule("account")}
            className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#263445] bg-[#17212d] px-2.5 py-1.5 text-xs font-medium text-[#f8fafc] transition hover:border-[#10b981]/50 sm:inline-flex"
            title="ক্রেডিট ওয়ালেট দেখুন"
          >
            <Coins className="h-3.5 w-3.5 text-[#10b981]" />
            <span className="tabular-nums">{credits}</span>
            <span className="hidden text-[#94a3b8] lg:inline">ক্রেডিট</span>
          </button>)}

          {/* Notifications: signed-in only, no guest profile/bell */}
          {session.authenticated && (<div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                if (!notifOpen && unreadCount > 0) markAllNotificationsRead();
              }}
              className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#cbd5e1] transition hover:border-[#10b981]/50 hover:text-[#f8fafc]"
              aria-label="নোটিফিকেশন"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#10b981]" />
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-11 z-50 w-80 overflow-hidden rounded-xl border border-[#263445] bg-[#17212d] shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#263445] px-4 py-2.5">
                  <span className="text-sm font-semibold text-[#f8fafc]">বিজ্ঞপ্তি</span>
                  <span className="text-xs text-[#94a3b8] tabular-nums">{notifications.length}টি</span>
                </div>
                <div className="max-h-72 divide-y divide-[#263445]/70 overflow-y-auto">
                  {notifications.map((n) => (
                    <div key={n.id} className="px-4 py-3 text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#f8fafc]">{n.title}</span>
                        <span className="shrink-0 text-[10px] text-[#64748b]">{n.time}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#94a3b8]">{n.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>)}
          {session.authenticated ? (<button
            type="button"
            onClick={() => setActiveModule("account")}
            className="hidden h-9 w-9 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#cbd5e1] transition hover:border-[#10b981]/50 hover:text-[#f8fafc] sm:flex"
            aria-label={session.name}
            title={session.name}
          >
            <User className="h-4 w-4" />
          </button>) : (
            <a href="/login?next=%2Ftools" className="hidden h-9 items-center rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs font-semibold text-[#f8fafc] sm:inline-flex">লগইন</a>
          )}

          <button
            type="button"
            onClick={() => setCommandOpenerOpen(true)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#10b981] px-3 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white sm:px-3.5 sm:text-sm"
          >
            <LayoutGrid className="h-4 w-4" />
            <span>সব টুলস</span>
          </button>
        </div>
      </div>
    </header>
  );
}
