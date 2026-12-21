import { useEffect, useState } from "react";
import { ArrowLeft, Printer, RotateCcw, Save, ShieldAlert } from "lucide-react";
import { DOCUMENT_TEMPLATES } from "@/data/tools";
import { useWorkspaceStore } from "@/store/workspaceStore";
import type { DocumentTemplate } from "@/types";

/** Templates that are only preparatory drafts — never official documents. */
const DRAFT_TEMPLATE_IDS = new Set([
  "nid-info-draft",
  "registration-draft",
  "birth-reg-draft",
  "visa-cover",
  "land-info-sheet",
  "health-info-sheet",
  "namjari-draft",
  "admission-draft",
  "citizen-cert-draft",
  "general-application",
  "id-card-sheet",
  "certificate-card"
]);

const WEEK_DAYS: { key: string; label: string }[] = [
  { key: "sat", label: "শনিবার" },
  { key: "sun", label: "রবিবার" },
  { key: "mon", label: "সোমবার" },
  { key: "tue", label: "মঙ্গলবার" },
  { key: "wed", label: "বুধবার" },
  { key: "thu", label: "বৃহস্পতিবার" },
  { key: "fri", label: "শুক্রবার" }
];

/** 2026-12-21 -> ২১ ডিসেম্বর, ২০২৬ (other text passes through unchanged). */
function formatIsoDates(text: string): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (whole, y, m, d) => {
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    if (Number.isNaN(date.getTime())) return whole;
    return date.toLocaleDateString("bn-BD", { year: "numeric", month: "long", day: "numeric" });
  });
}

function fieldValue(
  template: DocumentTemplate,
  data: Record<string, string>,
  key: string
): string {
  const raw = (data[key] || "").trim();
  if (!raw) return "";
  const field = template.fields.find((f) => f.key === key);
  return field?.type === "date" ? formatIsoDates(raw) : raw;
}

function GenericSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  const filled = template.fields.filter((f) => (data[f.key] || "").trim());
  return (
    <table className="w-full border-collapse text-[15px]">
      <tbody>
        {filled.map((field) => (
          <tr key={field.key} className="border-b border-[#e2e8f0] align-top">
            <th className="w-2/5 break-words py-2.5 pr-3 text-left text-[13px] font-semibold text-[#475569] sm:w-1/3">
              {field.label}
            </th>
            <td className="whitespace-pre-wrap break-words py-2.5 text-[#0f172a]">
              {fieldValue(template, data, field.key)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CvSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  const contact = ["phone", "email", "address"]
    .map((k) => fieldValue(template, data, k))
    .filter(Boolean)
    .join("  •  ");
  const sections: { key: string; heading: string }[] = [
    { key: "summary", heading: "পেশাগত লক্ষ্য (Career Objective)" },
    { key: "education", heading: "শিক্ষাগত যোগ্যতা" },
    { key: "experience", heading: "অভিজ্ঞতা ও দক্ষতা" },
    { key: "reference", heading: "রেফারেন্স" }
  ];
  return (
    <div className="space-y-5 text-[15px] leading-relaxed">
      {contact && <p className="break-words text-center text-sm text-[#334155]">{contact}</p>}
      {sections.map(({ key, heading }) => {
        const value = fieldValue(template, data, key);
        if (!value) return null;
        return (
          <section key={key}>
            <h3 className="border-b border-[#cbd5e1] pb-1 text-[15px] font-bold text-[#0f172a]">
              {heading}
            </h3>
            <p className="mt-2 whitespace-pre-wrap break-words">{value}</p>
          </section>
        );
      })}
    </div>
  );
}

function ApplicationSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  const v = (k: string) => fieldValue(template, data, k);
  return (
    <div className="space-y-4 text-[15px] leading-relaxed">
      {v("date") && <p className="text-right">তারিখ: {v("date")}</p>}
      <div>
        <p>বরাবর,</p>
        {v("recipient") && <p className="break-words font-medium">{v("recipient")}</p>}
        {v("organization") && <p className="break-words">{v("organization")}</p>}
      </div>
      {v("subject") && (
        <p className="break-words">
          <span className="font-bold">বিষয়:</span> {v("subject")}
        </p>
      )}
      <p>{v("salutation") || "মহোদয়,"}</p>
      {v("body") && <p className="whitespace-pre-wrap break-words text-justify">{v("body")}</p>}
      <div className="pt-8">
        <p>বিনীত নিবেদক,</p>
        <div className="mt-10">
          {v("applicantName") && <p className="break-words font-semibold">{v("applicantName")}</p>}
          {v("applicantInfo") && <p className="break-words text-sm text-[#334155]">{v("applicantInfo")}</p>}
        </div>
      </div>
    </div>
  );
}

function ScheduleSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  return (
    <div className="space-y-4">
      <table className="w-full border-collapse text-[15px]">
        <thead>
          <tr className="bg-[#f1f5f9]">
            <th className="w-1/4 border border-[#cbd5e1] px-3 py-2 text-left font-bold">দিন</th>
            <th className="border border-[#cbd5e1] px-3 py-2 text-left font-bold">সময়সূচী</th>
          </tr>
        </thead>
        <tbody>
          {WEEK_DAYS.map((day) => (
            <tr key={day.key}>
              <td className="border border-[#cbd5e1] px-3 py-2 font-semibold">{day.label}</td>
              <td className="whitespace-pre-wrap break-words border border-[#cbd5e1] px-3 py-2">
                {fieldValue(template, data, day.key) || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {fieldValue(template, data, "notes") && (
        <p className="whitespace-pre-wrap break-words text-sm text-[#334155]">
          <span className="font-semibold">নোট:</span> {fieldValue(template, data, "notes")}
        </p>
      )}
    </div>
  );
}

function IdCardSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  const v = (k: string) => fieldValue(template, data, k);
  const rows: [string, string][] = [
    ["পদবি / শ্রেণি", v("role")],
    ["আইডি নম্বর", v("idNo")],
    ["রক্তের গ্রুপ", v("blood")],
    ["জরুরি যোগাযোগ", v("phone")],
    ["ঠিকানা", v("address")]
  ];
  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {[0, 1, 2, 3].map((copy) => (
          <div
            key={copy}
            className="break-inside-avoid rounded-lg border-2 border-[#0f172a] p-4"
          >
            <p className="break-words border-b border-[#cbd5e1] pb-2 text-center text-[15px] font-bold">
              {v("orgName") || "প্রতিষ্ঠানের নাম"}
            </p>
            <p className="mt-2 break-words text-center text-lg font-bold">
              {v("personName") || "ব্যক্তির নাম"}
            </p>
            <dl className="mt-2 space-y-1 text-[13px]">
              {rows
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#475569]">{label}</dt>
                    <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
                  </div>
                ))}
            </dl>
            <p className="mt-3 border-t border-[#e2e8f0] pt-1.5 text-center text-[11px] text-[#64748b]">
              নিজস্ব প্রতিষ্ঠানের কার্ড — সরকারি আইডি কার্ড নয়
            </p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-center text-xs text-[#64748b]">
        A4 পেজে ৪টি কপি — কেটে লেমিনেশন করে ব্যবহার করুন।
      </p>
    </div>
  );
}

function CertificateSheet({
  template,
  data
}: {
  template: DocumentTemplate;
  data: Record<string, string>;
}) {
  const v = (k: string) => fieldValue(template, data, k);
  return (
    <div className="break-inside-avoid rounded-sm border-4 border-double border-[#0f172a] px-5 py-8 text-center sm:px-10">
      {v("orgName") && <p className="break-words text-lg font-bold">{v("orgName")}</p>}
      <p className="mt-3 break-words text-2xl font-bold">{v("certTitle") || "সার্টিফিকেট / প্রশংসাপত্র"}</p>
      <p className="mt-6 text-[15px]">এই মর্মে প্রত্যয়ন করা যাচ্ছে যে,</p>
      <p className="mt-2 break-words text-xl font-bold underline decoration-[#94a3b8] underline-offset-4">
        {v("recipientName") || "প্রাপকের নাম"}
      </p>
      {v("course") && (
        <p className="mx-auto mt-4 max-w-md whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          {v("course")}
        </p>
      )}
      <div className="mt-12 flex flex-wrap items-end justify-between gap-6 text-sm">
        <span>{v("date") ? `তারিখ: ${v("date")}` : ""}</span>
        <span className="text-center">
          <span className="mb-1 block h-8 w-40 border-b border-[#334155]" />
          {v("signatory") || "স্বাক্ষরকারীর পদবি"}
        </span>
      </div>
    </div>
  );
}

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
  const isDraft = DRAFT_TEMPLATE_IDS.has(template.id);
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    setAttempted(false);
  }, [template.id]);

  const missingRequired = template.fields.filter(
    (f) => f.required && !(formData[f.key] || "").trim()
  );
  const hasAnyValue = template.fields.some((f) => (formData[f.key] || "").trim());

  const updateField = (key: string, value: string) => {
    saveDocDraft(template.id, { ...formData, [key]: value });
  };

  const handlePrint = () => {
    setAttempted(true);
    if (!hasAnyValue) {
      pushToast("warning", "প্রিন্ট করার আগে ফর্মে তথ্য লিখুন।");
      return;
    }
    if (missingRequired.length) {
      pushToast(
        "warning",
        `আবশ্যক তথ্য বাকি আছে: ${missingRequired.map((f) => f.label).join(", ")}`
      );
      return;
    }
    if (
      template.id === "schedule-maker" &&
      !WEEK_DAYS.some((d) => (formData[d.key] || "").trim())
    ) {
      pushToast("warning", "অন্তত একটি দিনের সময়সূচী লিখুন।");
      return;
    }
    if (
      template.id === "typing-sheet" &&
      !(formData.banglaBody || "").trim() &&
      !(formData.englishBody || "").trim()
    ) {
      pushToast("warning", "বাংলা বা ইংরেজি — অন্তত একটি লেখা দিন।");
      return;
    }
    window.print();
  };

  const handleSave = () => {
    saveDocDraft(template.id, formData);
    pushToast("success", "খসড়াটি আপনার ব্রাউজারে সংরক্ষিত হয়েছে।");
  };

  const handleReset = () => {
    resetDocDraft(template.id);
    setAttempted(false);
    pushToast("info", "ফরমের সব তথ্য রিসেট করা হয়েছে।");
  };

  const renderSheetBody = () => {
    if (!hasAnyValue) {
      return (
        <div className="py-16 text-center text-sm text-[#64748b] sm:py-20">
          বাম পাশের ফর্মে তথ্য লিখলেই এখানে পরিষ্কার বাংলা A4 প্রিভিউ দেখা যাবে।
          <br />
          প্রিন্ট বাটনে ক্লিক করে &ldquo;Save as PDF&rdquo; বেছে নিলে ইউনিকোড বাংলা ফন্টসহ নিখুঁত PDF তৈরি হবে।
        </div>
      );
    }
    switch (template.id) {
      case "cv-builder":
        return <CvSheet template={template} data={formData} />;
      case "written-application":
        return <ApplicationSheet template={template} data={formData} />;
      case "schedule-maker":
        return <ScheduleSheet template={template} data={formData} />;
      case "id-card-sheet":
        return <IdCardSheet template={template} data={formData} />;
      case "certificate-card":
        return <CertificateSheet template={template} data={formData} />;
      default:
        return <GenericSheet template={template} data={formData} />;
    }
  };

  const showSignatureFooter = !["cv-builder", "id-card-sheet", "certificate-card", "schedule-maker"].includes(
    template.id
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <button
            type="button"
            onClick={() => setActiveModule("tools")}
            className="mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#263445] bg-[#17212d] text-[#cbd5e1] hover:border-[#10b981]/50"
            aria-label="টুলসে ফিরুন"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="break-words text-xl font-bold text-[#f8fafc] sm:text-2xl">
              {template.title}
              {isDraft && (
                <span className="ml-2 align-middle rounded bg-[#f59e0b]/15 px-1.5 py-0.5 text-[11px] font-medium text-[#f59e0b]">
                  খসড়া — অফিশিয়াল নয়
                </span>
              )}
            </h1>
            <p className="text-xs text-[#94a3b8] sm:text-sm">{template.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={template.id}
            onChange={(e) => openDocTemplate(e.target.value)}
            className="h-9 min-w-0 max-w-full rounded-lg border border-[#263445] bg-[#111827] px-3 text-xs text-[#f8fafc]"
            aria-label="ডকুমেন্টের ধরন বাছুন"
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
        <span>
          {isDraft && <strong>খসড়া সহায়ক — অফিশিয়াল নথি নয়। </strong>}
          {template.unofficialNote}
        </span>
      </div>

      {/* Side-by-side Editor & Live A4 Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form Inputs */}
        <div className="no-print min-w-0 space-y-4 rounded-2xl border border-[#263445] bg-[#17212d] p-4 sm:p-5 lg:col-span-5">
          <h2 className="border-b border-[#263445] pb-2.5 text-sm font-semibold text-[#f8fafc]">
            তথ্য পূরণ করুন
          </h2>
          {template.fields.map((field) => {
            const missing = attempted && field.required && !(formData[field.key] || "").trim();
            const inputClass = `w-full min-w-0 rounded-lg border bg-[#111827] px-3 text-sm text-[#f8fafc] placeholder-[#64748b] focus:outline-none ${
              missing
                ? "border-[#ef4444] focus:border-[#ef4444]"
                : "border-[#263445] focus:border-[#10b981]"
            }`;
            return (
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
                    className={`${inputClass} py-2`}
                  />
                ) : (
                  <input
                    type={field.type === "date" ? "date" : "text"}
                    value={formData[field.key] || ""}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className={`${inputClass} h-9`}
                  />
                )}
                {missing && (
                  <p className="mt-1 text-[11px] text-[#fca5a5]">এই তথ্যটি আবশ্যক — প্রিন্টের আগে পূরণ করুন।</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Live A4 Bengali Preview (Unicode native print -> crystal-clear Bengali PDF!) */}
        <div className="min-w-0 lg:col-span-7">
          <div className="print-only-sheet mx-auto w-full max-w-[794px] rounded-xl border border-[#263445] bg-white p-5 text-[#0f172a] shadow-2xl sm:min-h-[760px] sm:p-12">
            {isDraft && (
              <div className="mb-4 rounded-md border border-[#b45309] bg-[#fffbeb] px-3 py-2 text-center text-xs font-semibold text-[#92400e]">
                খসড়া — অফিশিয়াল নয়। {template.unofficialNote}
              </div>
            )}
            <header className="border-b-2 border-[#0f172a] pb-4 text-center">
              <h2 className="break-words text-xl font-bold tracking-tight text-[#0f172a] sm:text-2xl">
                {formatIsoDates(template.renderHeading(formData))}
              </h2>
              <p className="mt-1 break-words text-sm text-[#334155]">
                {formatIsoDates(template.renderSubheading(formData))}
              </p>
            </header>

            <div className="mt-6">{renderSheetBody()}</div>

            <footer className="mt-14 flex flex-wrap items-end justify-between gap-4 border-t border-[#cbd5e1] pt-6 text-xs text-[#475569]">
              <span className="min-w-0 break-words">
                প্রস্তুতকৃত: সেরা বিজনেস হাব
                {isDraft ? " (খসড়া — অফিশিয়াল সরকারি নথি নয়)" : ""}
              </span>
              {showSignatureFooter && (
                <div className="text-center">
                  <div className="mb-1 h-8 w-36 max-w-full border-b border-[#334155]" />
                  <span>স্বাক্ষর ও তারিখ</span>
                </div>
              )}
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
