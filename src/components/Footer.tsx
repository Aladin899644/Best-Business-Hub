import { Mail, ShieldAlert, ExternalLink } from "lucide-react";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function Footer() {
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const session = useWorkspaceStore((s) => s.session);
  const supportEmail = session.supportEmail || "";

  return (
    <footer className="no-print mt-12 border-t border-[#263445] bg-[#0b1117] pb-20 md:pb-6">
      <div className="mx-auto max-w-[1480px] px-4 py-10">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2.5">
              <img src="/app-icon.svg" alt="সেরা বিজনেস হাব" className="h-8 w-8 rounded-lg border border-[#263445]" />
              <div>
                <h3 className="text-base font-bold text-[#f8fafc]">সেরা বিজনেস হাব</h3>
                <p className="text-xs text-[#94a3b8]">আপনার ডিজিটাল কাজের বিশ্বস্ত ঠিকানা</p>
              </div>
            </div>
            <p className="mt-3 max-w-md text-xs leading-relaxed text-[#94a3b8]">
              চাকরি, শিক্ষা, ফটো এডিটিং, বাংলা ডকুমেন্ট জেনারেটর এবং প্রয়োজনীয় সরকারি সেবা লিংক—সবকিছু এক নিরাপদ বাংলা ওয়ার্কস্পেসে। এটি কোনো সরকারি প্রতিষ্ঠান নয়; আবেদন সহায়ক টুলগুলো ব্যক্তিগত প্রস্তুতিমূলক ব্যবহারের জন্য।
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#cbd5e1]">
              {supportEmail && <a
                href={`mailto:${supportEmail}`}
                className="inline-flex items-center gap-1.5 transition hover:text-[#10b981]"
              >
                <Mail className="h-3.5 w-3.5 text-[#10b981]" />
                <span>{supportEmail}</span>
              </a>}
              <a
                href="/"
                target="_top"
                className="inline-flex items-center gap-1.5 text-[#94a3b8] transition hover:text-[#f8fafc]"
              >
                <span>ব্যবসা ও বাকি খাতা</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-[#f8fafc]">মডিউলসমূহ</h4>
            <ul className="mt-3 space-y-2 text-xs text-[#94a3b8]">
              <li>
                <button type="button" onClick={() => setActiveModule("home")} className="transition hover:text-[#10b981]">
                  হোম ও সার্কুলার
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("tools")} className="transition hover:text-[#10b981]">
                  অনলাইন টুলস (৩৪টি)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("ai-studio")} className="transition hover:text-[#10b981]">
                  AI ফটো স্টুডিও
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("photo-studio")} className="transition hover:text-[#10b981]">
                  Photo Studio BD
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("joint-photo")} className="transition hover:text-[#10b981]">
                  যৌথ ছবি তৈরি
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-[#f8fafc]">তথ্য ও নীতিমালা</h4>
            <ul className="mt-3 space-y-2 text-xs text-[#94a3b8]">
              <li>
                <button type="button" onClick={() => setActiveModule("links")} className="transition hover:text-[#10b981]">
                  গুরুত্বপূর্ণ লিংক
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("community")} className="transition hover:text-[#10b981]">
                  আমাদের সম্পর্কে ও কমিউনিটি
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setActiveModule("account")} className="transition hover:text-[#10b981]">
                  অ্যাকাউন্ট ও নীতিমালা
                </button>
              </li>
              <li><a href="/privacy" target="_top" className="transition hover:text-[#10b981]">প্রাইভেসি পলিসি</a></li>
              <li><a href="/terms" target="_top" className="transition hover:text-[#10b981]">শর্তাবলি</a></li>
              <li><a href="/support" target="_top" className="transition hover:text-[#10b981]">সাপোর্ট</a></li>
              <li>
                <button type="button" onClick={() => setActiveModule("admin")} className="transition hover:text-[#10b981]">
                  অ্যাডমিন প্যানেল
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-start justify-between gap-3 border-t border-[#263445] pt-5 text-xs text-[#64748b] sm:flex-row sm:items-center">
          <div className="flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
            <span>বেসরকারি ডিজিটাল সেবা সহায়ক ওয়ার্কস্পেস — অফিশিয়াল তথ্য সর্বদা মূল পোর্টালে যাচাই করুন।</span>
          </div>
          <div className="tabular-nums">© ২০২৬ সেরা বিজনেস হাব</div>
        </div>
      </div>
    </footer>
  );
}
