import type { CircularItem } from "@/types";

/**
 * Sample / demonstration circular entries using ONLY verified top-level official
 * Bangladesh portals. Always clearly badged as "নমুনা তথ্য (ডেমো)" in the UI so users
 * know to confirm live deadlines on the official portal.
 */
export const DEMO_CIRCULARS: CircularItem[] = [
  {
    id: "circ-bpsc-demo",
    organization: "বাংলাদেশ সরকারি কর্ম কমিশন (BPSC)",
    title: "নমুনা: নন-ক্যাডার ও বিসিএস সংক্রান্ত চলমান বিজ্ঞপ্তি যাচাই করুন",
    category: "সরকারি চাকরি",
    publishedDate: "2026-12-01",
    deadline: "2026-12-30",
    views: 1240,
    officialUrl: "https://www.bpsc.gov.bd/",
    summary: "এটি একটি নমুনা সার্কুলার এন্ট্রি। সর্বশেষ আসল বিজ্ঞপ্তি, পদসংখ্যা এবং আবেদন ফি সরাসরি BPSC-এর অফিশিয়াল ওয়েবসাইট থেকে যাচাই করুন।",
    requirements: [
      "অফিশিয়াল পোর্টালে মূল বিজ্ঞপ্তি ডাউনলোড করে পড়ুন",
      "পাসপোর্ট সাইজ ছবি ও ৩০০×৮০ স্বাক্ষর প্রস্তুত রাখুন",
      "নির্ধারিত সময়ের আগে আবেদন ফি জমা দিন"
    ],
    isDemoData: true
  },
  {
    id: "circ-teletalk-demo",
    organization: "টেলিটক সরকারি চাকরি পোর্টাল",
    title: "নমুনা: মন্ত্রণালয় ও অধিদপ্তরের অনলাইন আবেদন তালিকা",
    category: "সরকারি চাকরি",
    publishedDate: "2026-12-03",
    deadline: "2027-01-05",
    views: 980,
    officialUrl: "https://alljobs.teletalk.com.bd/",
    summary: "এটি একটি নমুনা তালিকা। বিভিন্ন সরকারি প্রতিষ্ঠানের চলমান নিয়োগ বিজ্ঞপ্তি ও অনলাইন আবেদন লিংক alljobs.teletalk.com.bd পোর্টালে পাওয়া যায়।",
    requirements: [
      "শিক্ষাগত যোগ্যতার মূল সনদ ও রোল নম্বর",
      "ডিজিটাল ছবি (৩০০×৩০০) এবং স্বাক্ষর (৩০০×৮০)",
      "টেলিটক প্রিপেইড সিমের মাধ্যমে ফি পরিশোধ"
    ],
    isDemoData: true
  },
  {
    id: "circ-nu-admission-demo",
    organization: "জাতীয় বিশ্ববিদ্যালয় (National University)",
    title: "নমুনা: অনার্স ও ডিগ্রি ভর্তি বিজ্ঞপ্তি ও ফলাফল তথ্য",
    category: "ভর্তি",
    publishedDate: "2026-11-28",
    deadline: "2026-12-28",
    views: 1620,
    officialUrl: "https://www.nu.ac.bd/",
    summary: "নমুনা এন্ট্রি: জাতীয় বিশ্ববিদ্যালয়ের যেকোনো ভর্তি, রিলিজ স্লিপ ও পরীক্ষার সময়সূচী অফিশিয়াল ওয়েবসাইটে প্রকাশ করা হয়।",
    requirements: [
      "এসএসসি ও এইচএসসি রেজিস্ট্রেশন নম্বর ও রোল",
      "পছন্দের কলেজ ও বিষয়ের তালিকা",
      "সদ্য তোলা পাসপোর্ট সাইজ ছবি"
    ],
    isDemoData: true
  },
  {
    id: "circ-dghs-demo",
    organization: "স্বাস্থ্য অধিদপ্তর (DGHS)",
    title: "নমুনা: স্বাস্থ্যসেবা ও শিক্ষা সংক্রান্ত বিজ্ঞপ্তি",
    category: "শিক্ষা",
    publishedDate: "2026-12-04",
    deadline: "2027-01-10",
    views: 745,
    officialUrl: "https://dghs.gov.bd/",
    summary: "নমুনা এন্ট্রি: স্বাস্থ্য অধিদপ্তরের নিয়োগ, ভর্তি ও জনস্বাস্থ্য নির্দেশিকা জানতে সরাসরি অফিশিয়াল পোর্টাল দেখুন।",
    requirements: [
      "অফিশিয়াল নোটিশ ও তারিখ মিলিয়ে নিন",
      "বৈধ মোবাইল নম্বর ও ইমেইল ঠিকানা"
    ],
    isDemoData: true
  },
  {
    id: "circ-bdjobs-demo",
    organization: "বেসরকারি প্রতিষ্ঠান ও কর্পোরেট ক্যারিয়ার",
    title: "নমুনা: বেসরকারি ব্যাংক, আইটি ও অফিস এক্সিকিউটিভ চাকরি",
    category: "বেসরকারি চাকরি",
    publishedDate: "2026-12-05",
    deadline: "2027-01-15",
    views: 1120,
    officialUrl: "https://www.bdjobs.com/",
    summary: "নমুনা এন্ট্রি: যাচাইকৃত বেসরকারি চাকরির বিজ্ঞপ্তি খুঁজতে Bdjobs বা সংশ্লিষ্ট প্রতিষ্ঠানের অফিশিয়াল ক্যারিয়ার পাতা ব্যবহার করুন।",
    requirements: [
      "আপডেট করা পরিষ্কার CV (আমাদের CV টুল ব্যবহার করতে পারেন)",
      "বাংলা ও ইংরেজি যোগাযোগ দক্ষতা"
    ],
    isDemoData: true
  },
  {
    id: "circ-shed-scholarship-demo",
    organization: "শিক্ষা মন্ত্রণালয় ও বৃত্তি পোর্টাল",
    title: "নমুনা: শিক্ষা বৃত্তি ও উপবৃত্তি সংক্রান্ত নির্দেশিকা",
    category: "স্কলারশিপ",
    publishedDate: "2026-12-02",
    deadline: "2027-01-20",
    views: 830,
    officialUrl: "https://www.shed.gov.bd/",
    summary: "নমুনা এন্ট্রি: মাধ্যমিক ও উচ্চশিক্ষা বিভাগের বৃত্তি ও স্কলারশিপ বিজ্ঞপ্তি যাচাই করতে অফিশিয়াল ওয়েবসাইটে ভিজিট করুন।",
    requirements: [
      "শিক্ষা প্রতিষ্ঠানের প্রত্যয়নপত্র ও মার্কশিট",
      "ব্যাংক বা মোবাইল ব্যাংকিং অ্যাকাউন্ট তথ্য"
    ],
    isDemoData: true
  }
];
