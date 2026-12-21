import { Mail, MessageCircle, PlaySquare, Users, Briefcase } from "lucide-react";
import { TOOL_ITEMS } from "@/data/tools";
import { DIRECTORY_LINKS } from "@/data/links";
import { useWorkspaceStore } from "@/store/workspaceStore";

export default function CommunityModule() {
  const session = useWorkspaceStore((s) => s.session);
  const supportEmail = session.supportEmail || "mbaladin295@gmail.com";
  const whatsappNumber = (session.whatsappNumber || "").replace(/[^0-9]/g, "");

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#263445] bg-[#111827] p-6 sm:p-8">
        <h1 className="text-2xl font-bold text-[#f8fafc]">আইটি সব সদস্যসমূহ ও কমিউনিটি</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#94a3b8]">
          কম্পিউটার দোকান, অনলাইন আবেদন কেন্দ্র, শিক্ষার্থী ও ক্ষুদ্র উদ্যোক্তাদের জন্য তৈরি একটি নির্ভরযোগ্য ডিজিটাল ওয়ার্কস্পেস। যেকোনো পরামর্শ বা সহযোগিতার জন্য আমাদের ইমেইলে যোগাযোগ করুন।
        </p>

        {/* Honest real workspace counts (zero fabricated stats) */}
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-[#263445] bg-[#17212d] p-4">
            <div className="text-xs text-[#94a3b8]">একীভূত অনলাইন টুলস</div>
            <div className="mt-1 text-2xl font-bold text-[#10b981] tabular-nums">{TOOL_ITEMS.length}+</div>
          </div>
          <div className="rounded-xl border border-[#263445] bg-[#17212d] p-4">
            <div className="text-xs text-[#94a3b8]">যাচাইকৃত সরকারি লিংক</div>
            <div className="mt-1 text-2xl font-bold text-[#10b981] tabular-nums">{DIRECTORY_LINKS.length}</div>
          </div>
          <div className="rounded-xl border border-[#263445] bg-[#17212d] p-4">
            <div className="text-xs text-[#94a3b8]">অ্যাক্সেস মোড</div>
            <div className="mt-1 text-2xl font-bold text-[#f8fafc]">ফ্রি অ্যাক্সেস</div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Updates Banner */}
        <section className="rounded-2xl border border-[#263445] bg-[#17212d] p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#10b981]">
            <PlaySquare className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-[#f8fafc]">টিউটোরিয়াল ও নতুন আপডেট</h2>
          <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
            নতুন ডকুমেন্ট টেমপ্লেট, পাসপোর্ট ফটো শিট ও বিজনেস ম্যানেজমেন্ট আপডেটের তথ্য সরাসরি নোটিফিকেশন বারে এবং এই কমিউনিটি পাতায় জানানো হয়।
          </p>
          <a
            href="/"
            target="_top"
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[#263445] bg-[#111827] px-4 py-2 text-xs font-medium text-[#f8fafc] transition hover:border-[#10b981]/50"
          >
            <Briefcase className="h-3.5 w-3.5 text-[#10b981]" />
            ব্যবসা ও বাকি খাতা খুলুন
          </a>
        </section>

        {/* Contact & Support */}
        <section className="rounded-2xl border border-[#263445] bg-[#17212d] p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#263445] bg-[#111827] text-[#10b981]">
            <Users className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-[#f8fafc]">সহায়তা ও যোগাযোগ</h2>
          <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
            যেকোনো কারিগরি সমস্যা, ফিচার প্রস্তাবনা বা সহায়তার জন্য নিচের ইমেইলে বার্তা পাঠান:
          </p>

          <div className="mt-4 flex flex-wrap gap-3">
            <a
              href={`mailto:${supportEmail}`}
              className="inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2 text-xs font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
            >
              <Mail className="h-4 w-4" />
              {supportEmail}
            </a>

            {whatsappNumber ? (
              <a
                href={`https://wa.me/${whatsappNumber}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-[#10b981]/40 bg-[#10b981]/10 px-4 py-2 text-xs font-semibold text-[#10b981]"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp সাপোর্ট
              </a>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#263445] bg-[#111827] px-3 py-2 text-xs text-[#94a3b8]">
                <MessageCircle className="h-3.5 w-3.5" />
                ইমেইল সাপোর্ট সক্রিয় রয়েছে
              </span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
