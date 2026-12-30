import {
  Bookmark,
  Briefcase,
  Coins,
  FileText,
  LogIn,
  Shield,
  Star,
  User
} from "lucide-react";
import { TOOL_ITEMS, DOCUMENT_TEMPLATES } from "@/data/tools";
import { DEMO_CIRCULARS } from "@/data/circulars";
import { useWorkspaceStore } from "@/store/workspaceStore";

export default function AccountModule() {
  const session = useWorkspaceStore((s) => s.session);
  const credits = useWorkspaceStore((s) => s.credits);
  const transactions = useWorkspaceStore((s) => s.creditTransactions);
  const favIds = useWorkspaceStore((s) => s.favoriteToolIds);
  const bookmarkIds = useWorkspaceStore((s) => s.bookmarkedCircularIds);
  const docDrafts = useWorkspaceStore((s) => s.docDrafts);
  const openDocTemplate = useWorkspaceStore((s) => s.openDocTemplate);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const openTool = useWorkspaceStore((s) => s.openTool);

  const favTools = TOOL_ITEMS.filter((t) => favIds.includes(t.id));
  const savedCirculars = DEMO_CIRCULARS.filter((c) => bookmarkIds.includes(c.id));
  const savedDraftKeys = Object.keys(docDrafts);

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 rounded-2xl border border-[#263445] bg-[#17212d] p-6 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[#263445] bg-[#111827] text-[#10b981]">
            <User className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#f8fafc]">{session.name}</h1>
            <p className="text-xs text-[#94a3b8]">
              {session.authenticated ? session.email : "লগইন করা নেই — টুল ব্যবহারে লগইন লাগবে"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="rounded bg-[#10b981]/15 px-2 py-0.5 text-[11px] font-semibold text-[#10b981]">
                {session.authenticated ? "অ্যাকাউন্ট সক্রিয়" : "লগইন প্রয়োজন"}
              </span>
              {session.isAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveModule("admin")}
                  className="inline-flex items-center gap-1 rounded bg-[#263445] px-2 py-0.5 text-[11px] font-medium text-[#f8fafc]"
                >
                  <Shield className="h-3 w-3 text-[#10b981]" />
                  অ্যাডমিন প্যানেল
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href="/"
            target="_top"
            className="inline-flex items-center gap-2 rounded-lg border border-[#263445] bg-[#111827] px-4 py-2 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50"
          >
            <Briefcase className="h-3.5 w-3.5 text-[#10b981]" />
            ব্যবসা, লগইন ও বাকি খাতা
          </a>
          {!session.authenticated && (
            <a
              href="/"
              target="_top"
              className="inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
            >
              <LogIn className="h-3.5 w-3.5" />
              সাইন ইন করুন
            </a>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Credit Wallet */}
        <section className="rounded-2xl border border-[#263445] bg-[#17212d] p-5 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-[#263445] pb-3">
            <div className="flex items-center gap-2">
              <Coins className="h-5 w-5 text-[#10b981]" />
              <h2 className="text-base font-bold text-[#f8fafc]">ক্রেডিট ওয়ালেট ও লেনদেন ইতিহাস</h2>
            </div>
            <span className="text-lg font-bold text-[#10b981] tabular-nums">{credits} ক্রেডিট</span>
          </div>

          {transactions.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#94a3b8]">
              এখনো কোনো ক্রেডিট লেনদেন নেই। AI ফটো স্টুডিও ব্যবহার করলে এখানে সার্ভার-যাচাইকৃত ইতিহাস দেখা যাবে।
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#263445] text-[#94a3b8]">
                    <th className="py-2 pr-3 font-medium">বিবরণ</th>
                    <th className="py-2 pr-3 font-medium">অবস্থা</th>
                    <th className="py-2 text-right font-medium">পরিমাণ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#263445]/60">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 pr-3 text-[#f8fafc]">{tx.reason}</td>
                      <td className="py-2.5 pr-3 text-[#94a3b8]">
                        {tx.status === "refunded" ? "ফেরত হয়েছে" : "সম্পন্ন"}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold tabular-nums ${
                          tx.type === "debit" ? "text-[#ef4444]" : "text-[#10b981]"
                        }`}
                      >
                        {tx.type === "debit" ? "-" : "+"}
                        {tx.amount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Saved Items Summary */}
        <section className="space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-5">
          <div>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              <Star className="h-3.5 w-3.5 text-[#f59e0b]" />
              প্রিয় টুলস ({favTools.length})
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs text-[#cbd5e1]">
              {favTools.length === 0 ? (
                <li className="text-[#64748b]">কোনো প্রিয় টুল সংরক্ষিত নেই।</li>
              ) : (
                favTools.slice(0, 6).map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => openTool(t)}
                      className="text-left text-[#cbd5e1] underline-offset-2 transition hover:text-[#10b981] hover:underline"
                    >
                      • {t.title}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="border-t border-[#263445] pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              <Bookmark className="h-3.5 w-3.5 text-[#10b981]" />
              বুকমার্ক সার্কুলার ({savedCirculars.length})
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs text-[#cbd5e1]">
              {savedCirculars.length === 0 ? (
                <li className="text-[#64748b]">কোনো সার্কুলার বুকমার্ক করা হয়নি।</li>
              ) : (
                savedCirculars.map((c) => <li key={c.id} className="truncate">• {c.organization}</li>)
              )}
            </ul>
          </div>

          <div className="border-t border-[#263445] pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#94a3b8]">
              <FileText className="h-3.5 w-3.5 text-[#10b981]" />
              সংরক্ষিত খসড়া ({savedDraftKeys.length})
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs">
              {savedDraftKeys.length === 0 ? (
                <li className="text-[#64748b]">কোনো ফরম খসড়া সংরক্ষিত নেই।</li>
              ) : (
                savedDraftKeys.map((k) => (
                  <li key={k}>
                    <button
                      type="button"
                      onClick={() => openDocTemplate(k)}
                      className="text-[#10b981] hover:underline"
                    >
                      • {DOCUMENT_TEMPLATES[k]?.title || k}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
