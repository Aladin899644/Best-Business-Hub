// Local Gamma outline generator: topic -> structured slide outline
// (title, per-slide heading + bullets + speaker note). Works without
// any API key; the outline can be pasted into Gamma or sent through
// the server Gamma API when GAMMA_API_KEY is configured.

export interface GammaSlide {
  heading: string;
  bullets: string[];
  note: string;
}

export interface GammaOutlineOptions {
  topic: string;
  audience: string;
  slideCount: number;
  language: "bn" | "en";
  tone: string;
}

const BN_SECTIONS = [
  "ভূমিকা ও প্রেক্ষাপট",
  "মূল ধারণা",
  "গুরুত্বপূর্ণ তথ্য ও উদাহরণ",
  "সুবিধা ও সুযোগ",
  "চ্যালেঞ্জ ও সমাধান",
  "বাস্তব প্রয়োগ",
  "পরবর্তী পদক্ষেপ",
  "সারসংক্ষেপ"
];
const EN_SECTIONS = [
  "Introduction & context",
  "Core concept",
  "Key facts & examples",
  "Benefits & opportunities",
  "Challenges & solutions",
  "Practical application",
  "Next steps",
  "Summary"
];

export function buildGammaOutline(opts: GammaOutlineOptions): GammaSlide[] {
  const topic = opts.topic.trim() || (opts.language === "bn" ? "আমার বিষয়" : "My Topic");
  const audience = opts.audience.trim();
  const count = Math.min(30, Math.max(3, Math.round(opts.slideCount) || 8));
  const bn = opts.language === "bn";
  const sections = bn ? BN_SECTIONS : EN_SECTIONS;
  const slides: GammaSlide[] = [];

  slides.push({
    heading: topic,
    bullets: [
      bn ? `শ্রোতা: ${audience || "সাধারণ শ্রোতা"}` : `Audience: ${audience || "General audience"}`,
      bn ? `ধরন: ${opts.tone}` : `Tone: ${opts.tone}`
    ],
    note: bn ? "নিজের পরিচয় দিয়ে বিষয়টি কেন গুরুত্বপূর্ণ তা এক লাইনে বলুন।" : "Introduce yourself and say in one line why this topic matters."
  });

  const middle = count - 2;
  for (let i = 0; i < middle; i += 1) {
    const section = sections[Math.min(i, sections.length - 1)];
    const heading = middle > sections.length && i >= sections.length
      ? `${section} (${i - sections.length + 2})`
      : section;
    slides.push({
      heading: `${heading}: ${topic}`,
      bullets: bn
        ? [`${topic} — এই অংশের মূল পয়েন্ট লিখুন`, "একটি উদাহরণ বা সংখ্যা যোগ করুন", "শ্রোতার জন্য কাজের টিপস দিন"]
        : [`${topic} — write the key point of this section`, "Add an example or a number", "Give the audience a practical tip"],
      note: bn ? "এই স্লাইডে ৩০–৬০ সেকেন্ড বলুন, উদাহরণ দিয়ে বোঝান।" : "Speak for 30-60 seconds on this slide, explain with an example."
    });
  }

  slides.push({
    heading: bn ? "ধন্যবাদ ও প্রশ্নোত্তর" : "Thank You & Q&A",
    bullets: bn
      ? ["মূল বার্তা আবার বলুন", "যোগাযোগের তথ্য দিন"]
      : ["Restate the main message", "Share contact details"],
    note: bn ? "প্রশ্ন নিন এবং পরবর্তী পদক্ষেপ জানান।" : "Take questions and share next steps."
  });

  return slides;
}

export function outlineToText(slides: GammaSlide[], language: "bn" | "en"): string {
  const bn = language === "bn";
  return slides
    .map((slide, i) => {
      const bullets = slide.bullets.map((b) => `- ${b}`).join("\n");
      return `${bn ? "স্লাইড" : "Slide"} ${i + 1}: ${slide.heading}\n${bullets}\n${bn ? "বক্তার নোট" : "Speaker note"}: ${slide.note}`;
    })
    .join("\n\n");
}
