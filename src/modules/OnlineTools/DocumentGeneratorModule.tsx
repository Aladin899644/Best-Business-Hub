import { ArrowLeft, Printer, RotateCcw, Save, ShieldAlert } from "lucide-react";
import { DOCUMENT_TEMPLATES } from "@/data/tools";
import { useWorkspaceStore } from "@/store/workspaceStore";

export default function DocumentGeneratorModule() {
  const activeTemplateId = useWorkspaceStore((s) => s.activeDocTemplateId);
  const openDocTemplate = useWorkspaceStore((s) => s.openDocTemplate);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const docDrafts = useWorkspaceStore((s) => s.docDrafts);
  const saveDocDraft = useWorkspaceStore((s) => s.saveDocDraft);
  const resetDocDraft = useWorkspaceStore((s) => s.resetDocDraft);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const template = DOCUMENT_TEMPLATES[activeTemplateId] || DOCUMENT_TEMPLATES["written-application"];
  const formData = docDrafts[template.id] || {};

  const updateField = (key: string, value: string) => {
    saveDocDraft(template.id, { ...formData, [key]: value });
  };

  const handlePrint = () => {
    window.print();
  };

  const handleSave = () => {
    saveDocDraft(template.id, formData);
    pushToast("success", "খসড়াটি আপনার ব্রাউজারে সংরক্ষিত হয়েছে।");
  };

  const handleReset = () => {
    resetDocDraft(template.id);
    pushToast("info", "ফরমের সব তথ্য রিসেট করা হয়েছে।");
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => setActiveModule("tools")}
            className="mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#263445] bg-[#17212d] text-[#cbd5e1] hover:border-[#10b981]/50"
            aria-label="টুলসে ফিরুন"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-[#f8fafc] sm:text-2xl">{template.title}</h1>
            <p className="text-xs text-[#94a3b8] sm:text-sm">{template.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={template.id}
            onChange={(e) => openDocTemplate(e.target.value)}
            className="h-9 rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc]"
          >
            {Object.values(DOCUMENT_TEMPLATES).map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 text-xs font-medium text-[#f8fafc] hover:border-[#10b981]/50"
          >
            <Save className="h-3.5 w-3.5 text-[#10b981]" />
            খসড়া সেভ
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] px-3 text-xs font-medium text-[#cbd5e1] hover:border-[#ef4444]/50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            রিসেট
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#10b981] px-4 text-xs font-semibold text-[#0b1117] hover:bg-[#059669] hover:text-white"
          >
            <Printer className="h-3.5 w-3.5" />
            প্রিন্ট / PDF সেভ
          </button>
        </div>
      </div>

      {/* Unofficial Notice */}
      <div className="no-print flex items-start gap-2.5 rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-4 py-3 text-xs text-[#fcd34d]">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
        <span>{template.unofficialNote}</span>
      </div>

      {/* Side-by-side Editor & Live A4 Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form Inputs */}
        <div className="no-print space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-5 lg:col-span-5">
          <h2 className="border-b border-[#263445] pb-2.5 text-sm font-semibold text-[#f8fafc]">
            তথ্য পূরণ করুন
          </h2>
          {template.fields.map((field) => (
            <div key={field.key}>
              <label className="mb-1 block text-xs font-medium text-[#cbd5e1]">
                {field.label}
                {field.required && <span className="ml-1 text-[#ef4444]">*</span>}
              </label>
              {field.type === "textarea" ? (
                <textarea
                  rows={4}
                  value={formData[field.key] || ""}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full rounded-lg border border-[#263445] bg-[#111827] px-3 py-2 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
                />
              ) : (
                <input
                  type={field.type === "date" ? "date" : "text"}
                  value={formData[field.key] || ""}
                  onChange={(e) => updateField(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="h-9 w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-sm text-[#f8fafc] placeholder-[#64748b] focus:border-[#10b981] focus:outline-none"
                />
              )}
            </div>
          ))}
        </div>

        {/* Live A4 Bengali Preview (Unicode native print -> crystal-clear Bengali PDF!) */}
        <div className="lg:col-span-7">
          <div className="print-only-sheet mx-auto min-h-[760px] w-full max-w-[794px] rounded-xl border border-[#263445] bg-white p-8 text-[#0f172a] shadow-2xl sm:p-12">
            <header className="border-b-2 border-[#0f172a] pb-4 text-center">
              <h2 className="text-2xl font-bold tracking-tight text-[#0f172a]">
                {template.renderHeading(formData)}
              </h2>
              <p className="mt-1 text-sm text-[#334155]">
                {template.renderSubheading(formData)}
              </p>
            </header>

            <div className="mt-6 space-y-4 text-[15px] leading-relaxed">
              {template.fields.map((field) => {
                const value = formData[field.key];
                if (!value) return null;
                return (
                  <div key={field.key} className="border-b border-[#e2e8f0] pb-2.5">
                    <div className="text-xs font-semibold text-[#475569]">{field.label}</div>
                    <div className="mt-0.5 whitespace-pre-wrap text-[#0f172a]">{value}</div>
                  </div>
                );
              })}

              {Object.keys(formData).every((k) => !formData[k]) && (
                <div className="py-20 text-center text-sm text-[#64748b]">
                  বাম পাশের ফর্মে তথ্য লিখলেই এখানে পরিষ্কার বাংলা A4 প্রিভিউ দেখা যাবে।
                  <br />
                  প্রিন্ট বাটনে ক্লিক করে &ldquo;Save as PDF&rdquo; বেছে নিলে ইউনিকোড বাংলা ফন্টসহ নিখুঁত PDF তৈরি হবে।
                </div>
              )}
            </div>

            <footer className="mt-16 flex items-end justify-between border-t border-[#cbd5e1] pt-6 text-xs text-[#475569]">
              <span>প্রস্তুতকৃত: সেরা বিজনেস হাব (অফিশিয়াল সরকারি নথি নয়)</span>
              <div className="text-center">
                <div className="mb-1 h-8 w-36 border-b border-[#334155]" />
                <span>স্বাক্ষর ও তারিখ</span>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
