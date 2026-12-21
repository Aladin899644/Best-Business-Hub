import { useEffect, useState } from "react";
import { Briefcase, Lock, ShieldCheck } from "lucide-react";

export default function AdminModule() {
  const [status, setStatus] = useState<{
    loading: boolean;
    authenticated: boolean;
    setupRequired: boolean;
    error: string | null;
  }>({ loading: true, authenticated: false, setupRequired: false, error: null });

  useEffect(() => {
    void fetch("/api/admin/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        setStatus({
          loading: false,
          authenticated: Boolean(d.authenticated),
          setupRequired: Boolean(d.setupRequired),
          error: null
        });
      })
      .catch(() => {
        setStatus({
          loading: false,
          authenticated: false,
          setupRequired: false,
          error: "অ্যাডমিন স্ট্যাটাস যাচাই করা যায়নি।"
        });
      });
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-6">
      <div className="rounded-2xl border border-[#263445] bg-[#17212d] p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#263445] bg-[#111827] text-[#10b981]">
          {status.authenticated ? <ShieldCheck className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
        </div>
        <h1 className="text-xl font-bold text-[#f8fafc]">অ্যাডমিন কন্ট্রোল ড্যাশবোর্ড</h1>
        <p className="mt-2 text-sm text-[#94a3b8]">
          নিরাপত্তার স্বার্থে সকল অ্যাডমিন কার্যক্রম ব্যাকএন্ড-যাচাইকৃত সেশনের মাধ্যমে পরিচালিত হয়। সম্পূর্ণ অ্যাডমিন প্যানেল, ব্যাকআপ, ক্লাউড স্টোরেজ, APK ও EXE এক্সপোর্টার মূল বিজনেস ওয়ার্কস্পেসে রয়েছে।
        </p>

        {!status.loading && status.error && (
          <p className="mt-3 text-xs text-[#ef4444]">{status.error}</p>
        )}

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <a
            href="/"
            target="_top"
            className="inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-5 py-2.5 text-sm font-semibold text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
          >
            <Briefcase className="h-4 w-4" />
            {status.authenticated ? "অ্যাডমিন ও বিজনেস প্যানেল খুলুন" : "অ্যাডমিন লগইনে যান"}
          </a>
        </div>
      </div>
    </div>
  );
}
