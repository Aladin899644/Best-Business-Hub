import { ExternalLink } from "lucide-react";
import type { ToolItem } from "@/types";

/**
 * Clearly labelled free/official website link for a tool's job
 * (user request 2026-12-23: each option gets the free website link
 * matching its work). Opens in a new tab; the internal tool keeps
 * working exactly as before.
 */
export function ToolFreeLink({
  tool,
  className = ""
}: {
  tool: Pick<ToolItem, "freeLink"> | null | undefined;
  className?: string;
}) {
  if (!tool?.freeLink) return null;
  const { label, url, official } = tool.freeLink;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={`${official ? "অফিসিয়াল ওয়েবসাইট" : "ফ্রি ওয়েবসাইট"} — নতুন ট্যাবে খুলবে`}
      className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-[#0ea5e9]/40 bg-[#0ea5e9]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#38bdf8] transition hover:border-[#0ea5e9] hover:bg-[#0ea5e9]/20 ${className}`}
    >
      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {official ? "অফিসিয়াল ওয়েবসাইট" : "ফ্রি ওয়েবসাইট"}: {label}
      </span>
    </a>
  );
}
