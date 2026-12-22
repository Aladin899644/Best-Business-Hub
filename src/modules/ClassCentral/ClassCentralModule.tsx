import { useState } from "react";
import { ExternalLink, GraduationCap, Search } from "lucide-react";

const CATEGORIES: { label: string; desc: string; url: string }[] = [
  { label: "প্রোগ্রামিং", desc: "Python, JavaScript, ওয়েব ডেভেলপমেন্ট", url: "https://www.classcentral.com/subject/programming" },
  { label: "ডিজাইন", desc: "গ্রাফিক ডিজাইন, UI/UX", url: "https://www.classcentral.com/subject/design" },
  { label: "বিজনেস", desc: "মার্কেটিং, ম্যানেজমেন্ট, উদ্যোক্তা", url: "https://www.classcentral.com/subject/business" },
  { label: "ইংরেজি", desc: "স্পোকেন ইংলিশ, গ্রামার", url: "https://www.classcentral.com/search?q=english" },
  { label: "ডেটা সায়েন্স", desc: "Excel, ডেটা অ্যানালাইসিস, SQL", url: "https://www.classcentral.com/subject/data-science" },
  { label: "AI ও মেশিন লার্নিং", desc: "ChatGPT, AI টুলস, ML", url: "https://www.classcentral.com/subject/artificial-intelligence" },
  { label: "ফ্রি কোর্স", desc: "সম্পূর্ণ ফ্রি অনলাইন কোর্স", url: "https://www.classcentral.com/collection/free-online-courses" },
  { label: "সার্টিফিকেটসহ ফ্রি", desc: "ফ্রি সার্টিফিকেট পাওয়া যায় এমন কোর্স", url: "https://www.classcentral.com/search?q=free+certificate" }
];

export default function ClassCentralModule() {
  const [topic, setTopic] = useState("");

  const search = () => {
    const q = topic.trim();
    const url = q
      ? `https://www.classcentral.com/search?q=${encodeURIComponent(q)}`
      : "https://www.classcentral.com/";
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-[#f8fafc]">
          <GraduationCap className="h-6 w-6 text-[#10b981]" /> Class Central — অনলাইন কোর্স
        </h1>
        <p className="mt-1 text-sm text-[#94a3b8]">
          Class Central-এর কাজ: বিশ্ববিদ্যালয় ও বড় প্ল্যাটফর্মের (Coursera, edX, Udemy ইত্যাদি)
          ফ্রি ও পেইড অনলাইন কোর্স এক জায়গায় খুঁজে দেওয়া। বিষয় লিখে খুঁজুন, পছন্দের কোর্সে ক্লিক করলে
          আসল প্ল্যাটফর্মে গিয়ে ভর্তি হতে পারবেন।
        </p>
      </div>

      <div className="rounded-xl border border-[#263445] bg-[#17212d] p-4">
        <label className="block text-xs text-[#94a3b8]">
          কী শিখতে চান? (ইংরেজিতে লিখলে ভালো ফল পাবেন)
          <div className="mt-1 flex gap-2">
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") search(); }}
              placeholder="যেমন: python, graphic design, spoken english"
              className="w-full rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2.5 text-sm text-[#f8fafc]"
            />
            <button type="button" onClick={search}
              className="flex shrink-0 items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2.5 text-sm font-semibold text-[#0b1117] hover:bg-[#059669]">
              <Search className="h-4 w-4" /> কোর্স খুঁজুন
            </button>
          </div>
        </label>
        <p className="mt-2 text-xs text-[#94a3b8]">খোঁজার ফল নতুন ট্যাবে Class Central ওয়েবসাইটে খুলবে।</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {CATEGORIES.map((c) => (
          <a key={c.label} href={c.url} target="_blank" rel="noreferrer"
            className="rounded-xl border border-[#263445] bg-[#17212d] p-4 transition hover:border-[#10b981]/60">
            <span className="flex items-center justify-between text-sm font-semibold text-[#f8fafc]">
              {c.label} <ExternalLink className="h-4 w-4 text-[#10b981]" />
            </span>
            <span className="mt-1 block text-xs text-[#94a3b8]">{c.desc}</span>
          </a>
        ))}
      </div>

      <div className="rounded-xl border border-[#263445] bg-[#17212d] p-4 text-sm leading-6 text-[#cbd5e1]">
        <h2 className="mb-1 font-semibold text-[#f8fafc]">কীভাবে বাছাই করবেন</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>অনেক কোর্স সম্পূর্ণ ফ্রি; কিছু কোর্সে সার্টিফিকেটের জন্য টাকা লাগতে পারে — ভর্তির আগে কোর্সের পেজে “Free” লেখা আছে কিনা দেখুন।</li>
          <li>ফ্রি সার্টিফিকেট চাইলে ওপরের “সার্টিফিকেটসহ ফ্রি” থেকে শুরু করুন।</li>
          <li>রেটিং, কোর্সের সময় আর ভাষা দেখে বাছাই করুন; বেশিরভাগ কোর্স ইংরেজিতে, সাবটাইটেল থাকে।</li>
          <li>ভর্তি ও পেমেন্ট Class Central-এ নয়, আসল প্ল্যাটফর্মে (Coursera/edX ইত্যাদি) হয় — পেমেন্টের আগে ঠিকানা যাচাই করুন।</li>
        </ul>
      </div>
    </div>
  );
}
