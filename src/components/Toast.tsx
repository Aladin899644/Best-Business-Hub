import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function ToastStack() {
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);

  if (!toasts.length) return null;

  return (
    <div
      className="no-print fixed bottom-20 right-4 z-[90] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 md:bottom-5"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const icon =
          t.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10b981]" />
          ) : t.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#ef4444]" />
          ) : t.type === "warning" ? (
            <TriangleAlert className="h-4 w-4 shrink-0 text-[#f59e0b]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#94a3b8]" />
          );

        const borderClass =
          t.type === "success"
            ? "border-[#10b981]/40"
            : t.type === "error"
              ? "border-[#ef4444]/40"
              : t.type === "warning"
                ? "border-[#f59e0b]/40"
                : "border-[#263445]";

        return (
          <div
            key={t.id}
            className={`flex items-start gap-2.5 rounded-lg border ${borderClass} bg-[#17212d] px-3.5 py-2.5 text-sm text-[#f8fafc] shadow-lg`}
          >
            <div className="mt-0.5">{icon}</div>
            <p className="flex-1 leading-snug">{t.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="shrink-0 rounded p-0.5 text-[#94a3b8] transition hover:text-[#f8fafc]"
              aria-label="বন্ধ করুন"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
