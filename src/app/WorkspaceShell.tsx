import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, Camera, Home, LayoutGrid, Link2, Wrench } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { CommandOpener } from "@/components/CommandOpener";
import { Topbar } from "@/components/Topbar";
import { Footer } from "@/components/Footer";
import { ToastStack } from "@/components/Toast";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { ModuleId } from "@/types";

const HomeModule = lazy(() => import("@/modules/Home/HomeModule"));
const OnlineToolsModule = lazy(() => import("@/modules/OnlineTools/OnlineToolsModule"));
const DocumentGeneratorModule = lazy(() => import("@/modules/OnlineTools/DocumentGeneratorModule"));
const AIPhotoStudioModule = lazy(() => import("@/modules/AIPhotoStudio/AIPhotoStudioModule"));
const PhotoStudioBDModule = lazy(() => import("@/modules/PhotoStudioBD/PhotoStudioBDModule"));
const JointPhotoModule = lazy(() => import("@/modules/JointPhoto/JointPhotoModule"));
const NidScannerModule = lazy(() => import("@/modules/NidScanner/NidScannerModule"));
const A4PrintCopyModule = lazy(() => import("@/modules/A4PrintCopy/A4PrintCopyModule"));
const OcrModule = lazy(() => import("@/modules/Ocr/OcrModule"));
const GammaModule = lazy(() => import("@/modules/Gamma/GammaModule"));
const DatawrapperModule = lazy(() => import("@/modules/Datawrapper/DatawrapperModule"));
const CleanupModule = lazy(() => import("@/modules/Cleanup/CleanupModule"));
const GoogleFontsModule = lazy(() => import("@/modules/GoogleFonts/GoogleFontsModule"));
const ClassCentralModule = lazy(() => import("@/modules/ClassCentral/ClassCentralModule"));
const LinkDirectoryModule = lazy(() => import("@/modules/LinkDirectory/LinkDirectoryModule"));
const CommunityModule = lazy(() => import("@/modules/Community/CommunityModule"));
const AccountModule = lazy(() => import("@/modules/Account/AccountModule"));
const AdminModule = lazy(() => import("@/modules/Admin/AdminModule"));

function ModuleSkeleton() {
  return (
    <div className="space-y-4 py-6">
      <div className="h-8 w-64 animate-pulse rounded-lg bg-[#17212d]" />
      <div className="h-32 w-full animate-pulse rounded-xl bg-[#17212d]" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="h-28 animate-pulse rounded-xl bg-[#17212d]" />
        <div className="h-28 animate-pulse rounded-xl bg-[#17212d]" />
        <div className="h-28 animate-pulse rounded-xl bg-[#17212d]" />
      </div>
    </div>
  );
}

export function WorkspaceShell() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const activeDocTemplateId = useWorkspaceStore((s) => s.activeDocTemplateId);
  const activeUtilityTool = useWorkspaceStore((s) => s.activeUtilityTool);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const syncFromLocation = useWorkspaceStore((s) => s.syncFromLocation);
  const setCommandOpenerOpen = useWorkspaceStore((s) => s.setCommandOpenerOpen);
  const hydrateWorkspace = useWorkspaceStore((s) => s.hydrateWorkspace);
  // The hub also runs embedded in the business app (/studio-hub?embed=1),
  // which provides its own chrome; standalone visits need the Topbar
  // (global search + "সব টুলস"). Decided once at mount: in-app navigation
  // rewrites the URL without the embed flag.
  const [embedded] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("embed") === "1"
  );

  // Embedded in the business app: report content height so the
  // parent frame grows to fit — tools sit directly on the full
  // page with no boxed container and no inner scrolling.
  useEffect(() => {
    if (!embedded || typeof window === "undefined") return;
    document.documentElement.dataset.embedded = "1";
    let lastHeight = 0;
    const send = () => {
      const height = Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight || 0
      );
      if (Math.abs(height - lastHeight) <= 2) return;
      lastHeight = height;
      window.parent?.postMessage(
        { type: "sera-studio-hub-height", height },
        window.location.origin
      );
    };
    send();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(send) : null;
    if (ro && document.body) ro.observe(document.body);
    const t = window.setInterval(send, 1500);
    // Embedded sticky preview: position:sticky inside a full-height
    // iframe never sticks to the parent viewport, so the parent
    // reports its scroll position and we translate the preview
    // within its column bounds. One page scroll, preview visible.
    let frameTop = 0;
    const docTop = (el: HTMLElement) => {
      let y = 0;
      let node: HTMLElement | null = el;
      while (node) { y += node.offsetTop; node = node.offsetParent as HTMLElement | null; }
      return y;
    };
    const applySticky = () => {
      const els = document.querySelectorAll<HTMLElement>("[data-sticky-preview]");
      els.forEach((el) => {
        if (window.innerWidth < 1024) { el.style.transform = ""; return; }
        const bound = el.parentElement;
        if (!bound) return;
        const elTop = docTop(el);
        const boundTop = docTop(bound);
        const maxShift = Math.max(0, boundTop + bound.offsetHeight - elTop - el.offsetHeight);
        // Parent topbar ~76px + breathing room.
        const shift = Math.min(maxShift, Math.max(0, -frameTop + 88 - elTop));
        el.style.transform = shift > 0 ? `translateY(${shift}px)` : "";
      });
    };
    const onParentScroll = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const d = ev.data as { type?: string; frameTop?: number } | null;
      if (!d || d.type !== "sera-parent-scroll") return;
      frameTop = Number(d.frameTop) || 0;
      applySticky();
    };
    window.addEventListener("message", onParentScroll);
    window.addEventListener("resize", applySticky);
    const stickyTimer = window.setInterval(applySticky, 800);
    applySticky();
    return () => {
      ro?.disconnect();
      window.clearInterval(t);
      window.clearInterval(stickyTimer);
      window.removeEventListener("message", onParentScroll);
      window.removeEventListener("resize", applySticky);
      document.querySelectorAll<HTMLElement>("[data-sticky-preview]").forEach((el) => { el.style.transform = ""; });
    };
  }, [embedded, activeModule]);

  useEffect(() => {
    void hydrateWorkspace();

    // Browser back/forward: restore module + doc template + utility modal
    // from the URL (single routing table lives in workspaceStore).
    const onPopState = () => syncFromLocation();
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onPopState);
    };
  }, [hydrateWorkspace, syncFromLocation]);

  const renderModule = () => {
    switch (activeModule) {
      case "tools":
        return <OnlineToolsModule />;
      case "doc-generator":
        return <DocumentGeneratorModule />;
      case "ai-studio":
        return <AIPhotoStudioModule />;
      case "photo-studio":
        return <PhotoStudioBDModule />;
      case "joint-photo":
        return <JointPhotoModule />;
      case "nid-scanner":
        return <NidScannerModule />;
      case "a4-print-copy":
        return <A4PrintCopyModule />;
      case "ocr":
        return <OcrModule />;
      case "gamma":
        return <GammaModule />;
      case "datawrapper":
        return <DatawrapperModule />;
      case "cleanup":
        return <CleanupModule />;
      case "google-fonts":
        return <GoogleFontsModule />;
      case "class-central":
        return <ClassCentralModule />;
      case "links":
        return <LinkDirectoryModule />;
      case "community":
        return <CommunityModule />;
      case "account":
        return <AccountModule />;
      case "admin":
        return <AdminModule />;
      case "home":
      default:
        return <HomeModule />;
    }
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#0b1117] text-[#f8fafc]">
      {!embedded && <Topbar />}
      {/* Main Content Canvas */}
      <main
        className={
          activeModule === "photo-studio"
            ? "w-full min-w-0 px-3 py-3 pb-24 sm:px-4 md:pb-6"
            : "mx-auto w-full min-w-0 max-w-[1480px] px-3 py-5 pb-24 sm:px-4 md:pb-8"
        }
      >
        {(activeModule !== "home" || embedded) && (
          <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
            {activeModule !== "home" ? (
              <button
                type="button"
                onClick={() => setActiveModule("home")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#10b981]/50 hover:text-[#f8fafc]"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#10b981]" />
                <span>হোমে ফিরে যান</span>
              </button>
            ) : (
              <span />
            )}
            {embedded && (
              <button
                type="button"
                onClick={() => setCommandOpenerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>সব টুলস ও সার্চ</span>
              </button>
            )}
          </div>
        )}

        {/* Keyed by route so a crashed module never sticks as a blank/error
            screen after navigating to another tool. */}
        <ErrorBoundary key={`${activeModule}:${activeDocTemplateId}:${activeUtilityTool || ""}`}>
          <Suspense fallback={<ModuleSkeleton />}>{renderModule()}</Suspense>
        </ErrorBoundary>
      </main>

      <Footer />

      {/* Mobile Bottom Navigation Bar (standalone only; the parent
          app provides its own navigation when embedded) */}
      {!embedded && (
      <nav
        className="no-print fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-[#263445] bg-[#0b1117]/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
        aria-label="মোবাইল নেভিগেশন"
      >
        {[
          { id: "home" as ModuleId, label: "হোম", icon: Home },
          { id: "tools" as ModuleId, label: "টুলস", icon: Wrench },
          { id: "photo-studio" as ModuleId, label: "স্টুডিও", icon: Camera },
          { id: "links" as ModuleId, label: "লিংক", icon: Link2 }
        ].map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveModule(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition ${
                active ? "text-[#10b981]" : "text-[#94a3b8]"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setCommandOpenerOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium text-[#10b981]"
        >
          <LayoutGrid className="h-4 w-4" />
          <span>সব টুলস</span>
        </button>
      </nav>
      )}

      <CommandOpener />
      <ToastStack />
    </div>
  );
}
