import type { CommandCategoryId, DocumentTemplate, ToolItem } from "@/types";

export const COMMAND_CATEGORIES: { id: CommandCategoryId; label: string; shortLabel: string }[] = [
  { id: "all", label: "সবগুলো", shortLabel: "সব" },
  { id: "home", label: "হোম ও সার্কুলার", shortLabel: "হোম" },
  { id: "tools", label: "অনলাইন টুলস ২০+", shortLabel: "টুলস" },
  { id: "ai-studio", label: "AI ফটো স্টুডিও", shortLabel: "AI স্টুডিও" },
  { id: "photo-studio", label: "পাসপোর্ট ও স্ট্যাম্প", shortLabel: "পাসপোর্ট" },
  { id: "joint-photo", label: "যৌথ ছবি", shortLabel: "যৌথ ছবি" },
  { id: "links", label: "গুরুত্বপূর্ণ লিংক", shortLabel: "লিংক" },
  { id: "account", label: "সদস্য ও প্রো", shortLabel: "অ্যাকাউন্ট" }
];

export const TOOL_ITEMS: ToolItem[] = [
  // Default 20 visible tools
  {
    id: "photo-studio-bd",
    title: "Photo Studio BD",
    shortDesc: "পাসপোর্ট, স্ট্যাম্প ও কাস্টম সাইজ ফটো এডিট ও প্রিন্ট শিট তৈরি করুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "photo-studio",
    iconName: "Camera",
    actionType: "module",
    targetModule: "photo-studio",
    keywords: ["photo", "passport", "stamp", "studio", "ফটো", "পাসপোর্ট", "স্ট্যাম্প"],
    badge: "জনপ্রিয়"
  },
  {
    id: "nid-card-scanner",
    title: "NID Card Straightener & Scanner",
    shortDesc: "কার্ডের Front/Back ছবি সোজা করে, পরিষ্কার করে A4-এ সাজিয়ে PDF/JPG/PNG এক্সপোর্ট করুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "tools",
    iconName: "ScanLine",
    actionType: "module",
    targetModule: "nid-scanner",
    isUnofficialHelper: true,
    keywords: ["nid", "card", "scanner", "straightener", "scan", "id card", "id card print", "print", "এনআইডি", "আইডি", "কার্ড", "প্রিন্ট", "স্ক্যান", "সোজা"],
    badge: "নতুন"
  },
  {
    id: "joint-photo-maker",
    title: "যৌথ ছবি তৈরি",
    shortDesc: "দুই জনের ছবি একসাথে পরিষ্কার ব্যাকগ্রাউন্ডে বসিয়ে ডাউনলোড করুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "joint-photo",
    iconName: "Users",
    actionType: "module",
    targetModule: "joint-photo",
    keywords: ["joint", "couple", "two", "যৌথ", "দুইজন", "ছবি"],
    badge: "জনপ্রিয়"
  },
  {
    id: "a4-print-copy",
    title: "A4 প্রিন্ট কপি",
    shortDesc: "ছবি বা ডকুমেন্টের ছবি A4 পেজে ১–১২ কপি সাজিয়ে প্রিন্ট/PDF করুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "tools",
    iconName: "Printer",
    actionType: "module",
    targetModule: "a4-print-copy",
    keywords: ["a4", "print", "copy", "photo print", "document print", "প্রিন্ট", "কপি", "ছবি প্রিন্ট"]
  },
  {
    id: "nid-print-helper",
    title: "NID প্রিন্ট কপি সহায়ক",
    shortDesc: "নিজের দেওয়া তথ্য দিয়ে রেফারেন্স খসড়া ও প্রিন্ট কপি সাজান (অফিশিয়াল নয়)।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "FileText",
    actionType: "doc-generator",
    docTemplateId: "nid-info-draft",
    isUnofficialHelper: true,
    keywords: ["nid", "national id", "এনআইডি", "ভোটার"],
    freeLink: { label: "অফিসিয়াল NID সার্ভিস (services.nidw.gov.bd)", url: "https://services.nidw.gov.bd/nid-pub/", official: true }
  },
  {
    id: "registration-copy",
    title: "রেজিস্ট্রেশন কপি সহায়ক",
    shortDesc: "পরীক্ষা বা কোর্স রেজিস্ট্রেশন তথ্যের খসড়া শীট তৈরি করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "ClipboardList",
    actionType: "doc-generator",
    docTemplateId: "registration-draft",
    isUnofficialHelper: true,
    keywords: ["registration", "রেজিস্ট্রেশন", "পরীক্ষা"],
    freeLink: { label: "অফিসিয়াল শিক্ষা বোর্ড ফলাফল (educationboardresults.gov.bd)", url: "https://educationboardresults.gov.bd/", official: true }
  },
  {
    id: "birth-cert-copy",
    title: "জন্মনিবন্ধন কপি সহায়ক",
    shortDesc: "জন্মনিবন্ধন আবেদনের আগে তথ্যের নির্ভুল খসড়া প্রস্তুত করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "Baby",
    actionType: "doc-generator",
    docTemplateId: "birth-reg-draft",
    isUnofficialHelper: true,
    keywords: ["birth", "certificate", "জন্মনিবন্ধন"],
    freeLink: { label: "অফিসিয়াল জন্মনিবন্ধন (bdris.gov.bd)", url: "https://bdris.gov.bd/", official: true }
  },
  {
    id: "visa-helper",
    title: "ভিসা আবেদন সহায়ক",
    shortDesc: "ভিসা ফরম পূরণের আগে পাসপোর্ট ও ভ্রমণ তথ্যের চেকলিস্ট ও কভার নোট তৈরি করুন।",
    category: "আবেদন সহায়ক",
    commandCategory: "tools",
    iconName: "Plane",
    actionType: "doc-generator",
    docTemplateId: "visa-cover",
    isUnofficialHelper: true,
    keywords: ["visa", "passport", "ভিসা", "পাসপোর্ট"],
    freeLink: { label: "অফিসিয়াল ভিসা আবেদন (visa.gov.bd)", url: "https://www.visa.gov.bd/", official: true }
  },
  {
    id: "land-registration",
    title: "জমি নিবন্ধন তথ্য",
    shortDesc: "খতিয়ান, দাগ নম্বর ও দলিলের তথ্য সংরক্ষণের জন্য পরিষ্কার শীট তৈরি করুন।",
    category: "আবেদন সহায়ক",
    commandCategory: "tools",
    iconName: "Landmark",
    actionType: "doc-generator",
    docTemplateId: "land-info-sheet",
    isUnofficialHelper: true,
    keywords: ["land", "khatian", "জমি", "দলিল", "খতিয়ান"],
    freeLink: { label: "অফিসিয়াল ভূমি সেবা (land.gov.bd)", url: "https://land.gov.bd/", official: true }
  },
  {
    id: "health-helper",
    title: "স্বাস্থ্য নিবন্ধন সহায়ক",
    shortDesc: "রোগীর প্রাথমিক তথ্য ও স্বাস্থ্যসেবা আবেদনের নোট তৈরি করুন।",
    category: "আবেদন সহায়ক",
    commandCategory: "tools",
    iconName: "HeartPulse",
    actionType: "doc-generator",
    docTemplateId: "health-info-sheet",
    isUnofficialHelper: true,
    keywords: ["health", "medical", "স্বাস্থ্য", "টিকা"],
    freeLink: { label: "অফিসিয়াল স্বাস্থ্য অধিদপ্তর (dghs.gov.bd)", url: "https://dghs.gov.bd/", official: true }
  },
  {
    id: "namjari-info",
    title: "নামজারি তথ্য শীট",
    shortDesc: "ই-নামজারি আবেদনের পূর্বে জমির হিসাব ও তথ্যের খসড়া গুছিয়ে রাখুন।",
    category: "আবেদন সহায়ক",
    commandCategory: "tools",
    iconName: "MapPinned",
    actionType: "doc-generator",
    docTemplateId: "namjari-draft",
    isUnofficialHelper: true,
    keywords: ["namjari", "mutation", "নামজারি"],
    freeLink: { label: "অফিসিয়াল ই-নামজারি (mutation.land.gov.bd)", url: "https://mutation.land.gov.bd/", official: true }
  },
  {
    id: "admission-helper",
    title: "ভর্তি আবেদন সহায়ক",
    shortDesc: "স্কুল, কলেজ বা বিশ্ববিদ্যালয় ভর্তির তথ্যের খসড়া ও চেকলিস্ট তৈরি করুন।",
    category: "আবেদন সহায়ক",
    commandCategory: "tools",
    iconName: "GraduationCap",
    actionType: "doc-generator",
    docTemplateId: "admission-draft",
    isUnofficialHelper: true,
    keywords: ["admission", "college", "university", "ভর্তি", "শিক্ষা"],
    freeLink: { label: "অফিসিয়াল একাদশ শ্রেণি ভর্তি (xiclassadmission.gov.bd)", url: "https://xiclassadmission.gov.bd/", official: true }
  },
  {
    id: "cv-builder",
    title: "CV / জীবনবৃত্তান্ত তৈরি",
    shortDesc: "বাংলা ও ইংরেজি মিশ্রিত পরিষ্কার A4 জীবনবৃত্তান্ত তৈরি ও প্রিন্ট করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "UserSquare2",
    actionType: "doc-generator",
    docTemplateId: "cv-builder",
    keywords: ["cv", "resume", "biodata", "জীবনবৃত্তান্ত"],
    badge: "জনপ্রিয়",
    freeLink: { label: "ফ্রি CV তৈরি — Canva", url: "https://www.canva.com/create/cv/" }
  },
  {
    id: "routine-maker",
    title: "সময়সূচী তৈরি",
    shortDesc: "পড়াশোনা, অফিস বা পরীক্ষার সাপ্তাহিক সময়সূচী সাজিয়ে প্রিন্ট করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "CalendarDays",
    actionType: "doc-generator",
    docTemplateId: "schedule-maker",
    keywords: ["routine", "schedule", "সময়সূচী", "রুটিন"],
    freeLink: { label: "ফ্রি সময়সূচী তৈরি — Canva", url: "https://www.canva.com/create/timetables/" }
  },
  {
    id: "citizen-cert",
    title: "নাগরিক সনদ ফরম খসড়া",
    shortDesc: "ইউনিয়ন বা পৌরসভা নাগরিক সনদের আবেদনের খসড়া ফরম তৈরি করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "ShieldCheck",
    actionType: "doc-generator",
    docTemplateId: "citizen-cert-draft",
    isUnofficialHelper: true,
    keywords: ["citizen", "certificate", "নাগরিক", "সনদ"],
    freeLink: { label: "অফিসিয়াল সনদ আবেদন — প্রত্যয়ন (prottoyon.gov.bd)", url: "https://prottoyon.gov.bd/", official: true }
  },
  {
    id: "gov-form-helper",
    title: "সরকারি ফরম সহায়ক",
    shortDesc: "বিভিন্ন দাপ্তরিক ফরম পূরণের জন্য পরিষ্কার বাংলা খসড়া কপি প্রস্তুত করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "FileSpreadsheet",
    actionType: "doc-generator",
    docTemplateId: "general-application",
    isUnofficialHelper: true,
    keywords: ["government", "form", "সরকারি", "ফরম"],
    freeLink: { label: "অফিসিয়াল সরকারি সেবা — myGov (mygov.bd)", url: "https://www.mygov.bd/", official: true }
  },
  {
    id: "pdf-to-word-info",
    title: "PDF তথ্য ও বিবরণ",
    shortDesc: "PDF ফাইলের পৃষ্ঠা সংখ্যা, পেজের মাপ, সাইজ ও মেটাডেটা দেখুন।",
    category: "PDF ও ফাইল",
    commandCategory: "tools",
    iconName: "FileType2",
    actionType: "utility-pdf-info",
    keywords: ["pdf", "info", "page", "image", "word", "doc", "কনভার্ট", "তথ্য", "মেটাডেটা"],
    freeLink: { label: "ফ্রি PDF তথ্য/মেটাডেটা — Sejda", url: "https://www.sejda.com/edit-pdf-metadata" }
  },
  {
    id: "written-application",
    title: "লিখিত আবেদন তৈরি",
    shortDesc: "ছুটি, ব্যাংক, স্কুল বা অফিসের জন্য আদর্শ বাংলা আবেদনপত্র তৈরি করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "PenTool",
    actionType: "doc-generator",
    docTemplateId: "written-application",
    keywords: ["application", "letter", "আবেদন", "দরখাস্ত"],
    badge: "জনপ্রিয়",
    freeLink: { label: "ফ্রি আবেদনপত্র টেমপ্লেট — Canva", url: "https://www.canva.com/letters/templates/application/" }
  },
  {
    id: "pdf-editor-tool",
    title: "PDF Merge / সাজান",
    shortDesc: "একাধিক PDF ফাইল একসাথে জোড়া লাগিয়ে নতুন PDF ডাউনলোড করুন।",
    category: "PDF ও ফাইল",
    commandCategory: "tools",
    iconName: "Layers",
    actionType: "utility-pdf-merge",
    keywords: ["pdf", "editor", "merge", "combine", "জোড়া", "মার্জ", "সাজান"],
    freeLink: { label: "ফ্রি PDF Merge — iLovePDF", url: "https://www.ilovepdf.com/merge_pdf" }
  },
  {
    id: "charter-certificate",
    title: "সার্টিফিকেট ও চার্টার কার্ড",
    shortDesc: "সম্মাননা, প্রশিক্ষণ বা কোর্স সমাপ্তির খসড়া কার্ড সাজিয়ে প্রিন্ট করুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "tools",
    iconName: "Award",
    actionType: "doc-generator",
    docTemplateId: "certificate-card",
    isUnofficialHelper: true,
    keywords: ["certificate", "charter", "সার্টিফিকেট", "সনদ"],
    freeLink: { label: "ফ্রি সার্টিফিকেট টেমপ্লেট — Canva", url: "https://www.canva.com/certificates/templates/" }
  },

  // Expandable 10 utility tools
  {
    id: "image-compressor",
    title: "Image Compressor",
    shortDesc: "মান ঠিক রেখে ছবির সাইজ (KB) কমান এবং সাথে সাথে ডাউনলোড করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "Minimize2",
    actionType: "utility-compress",
    isExpandable: true,
    keywords: ["compress", "image", "kb", "সাইজ", "ছবি"]
  },
  {
    id: "image-resizer",
    title: "Image Resizer",
    shortDesc: "যেকোনো ছবির প্রস্থ ও উচ্চতা (px) নির্ভুলভাবে পরিবর্তন করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "Scaling",
    actionType: "utility-resize",
    isExpandable: true,
    keywords: ["resize", "dimension", "px", "রিসাইজ"]
  },
  {
    id: "image-converter",
    title: "Image Format Converter",
    shortDesc: "PNG, JPEG এবং WebP ফরম্যাটে ছবি দ্রুত রূপান্তর করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "RefreshCw",
    actionType: "utility-convert",
    isExpandable: true,
    keywords: ["convert", "png", "jpg", "webp", "ফরম্যাট"]
  },
  {
    id: "pdf-split",
    title: "PDF Split",
    shortDesc: "একটি PDF থেকে নির্দিষ্ট পৃষ্ঠাগুলো আলাদা PDF হিসেবে ডাউনলোড করুন।",
    category: "PDF ও ফাইল",
    commandCategory: "tools",
    iconName: "Scissors",
    actionType: "utility-pdf-split",
    isExpandable: true,
    keywords: ["pdf", "split", "extract", "আলাদা"]
  },
  {
    id: "qr-generator",
    title: "QR Code Generator",
    shortDesc: "লিংক, ফোন নম্বর বা যেকোনো টেক্সট থেকে HD QR কোড তৈরি করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "QrCode",
    actionType: "utility-qr",
    isExpandable: true,
    keywords: ["qr", "code", "barcode", "কিউআর"]
  },
  {
    id: "signature-maker",
    title: "Signature Maker",
    shortDesc: "স্ক্রিনে স্বাক্ষর এঁকে স্বচ্ছ PNG হিসেবে ডাউনলোড করুন (৩০০×৮০ সাইজ সহ)।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "Signature",
    actionType: "utility-signature",
    isExpandable: true,
    keywords: ["signature", "sign", "স্বাক্ষর", "সাইন"]
  },
  {
    id: "photo-bg-editor",
    title: "AI স্মার্ট ফটো ও আউটফিট স্টুডিও",
    shortDesc: "AI দিয়ে ব্যাকগ্রাউন্ড, পোশাক/আউটফিট ও স্টুডিও লুক বদলান, My QR দিয়ে ছবি নিন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "ai-studio",
    iconName: "Sparkles",
    actionType: "module",
    targetModule: "ai-studio",
    isExpandable: true,
    keywords: ["ai", "smart", "outfit", "background", "remove bg", "আউটফিট", "স্মার্ট", "ব্যাকগ্রাউন্ড", "পোশাক", "my qr"]
  },
  {
    id: "passport-photo-maker",
    title: "Passport Photo Maker",
    shortDesc: "৪×৬ বা A4 শিটে একাধিক পাসপোর্ট ও স্ট্যাম্প ছবি একসাথে সাজান।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "photo-studio",
    iconName: "Contact",
    actionType: "module",
    targetModule: "photo-studio",
    isExpandable: true,
    keywords: ["passport", "4x6", "a4", "পাসপোর্ট"]
  },
  {
    id: "image-to-pdf",
    title: "ছবি থেকে PDF",
    shortDesc: "একাধিক JPG/PNG ছবি একসাথে সাজিয়ে পরিষ্কার A4 PDF তৈরি করুন।",
    category: "PDF ও ফাইল",
    commandCategory: "tools",
    iconName: "FileImage",
    actionType: "utility-img-to-pdf",
    isExpandable: true,
    keywords: ["image to pdf", "jpg to pdf", "png to pdf", "ছবি থেকে pdf"]
  },
  {
    id: "ocr-text",
    title: "OCR — ছবি থেকে লেখা",
    shortDesc: "ছবি বা PDF থেকে বাংলা/ইংরেজি লেখা বের করে কপি বা ডাউনলোড করুন।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "FileSearch",
    actionType: "module",
    targetModule: "ocr",
    keywords: ["ocr", "text", "extract", "লেখা", "ছবি থেকে লেখা", "স্ক্যান লেখা"],
    badge: "নতুন"
  },
  {
    id: "gamma-presentation",
    title: "Gamma — AI প্রেজেন্টেশন",
    shortDesc: "বিষয় দিলে AI স্লাইড প্রেজেন্টেশনের আউটলাইন তৈরি করুন, Gamma-তে পাঠান।",
    category: "ডকুমেন্ট ও ফরম",
    commandCategory: "tools",
    iconName: "Presentation",
    actionType: "module",
    targetModule: "gamma",
    keywords: ["gamma", "presentation", "slides", "প্রেজেন্টেশন", "স্লাইড"],
    badge: "নতুন"
  },
  {
    id: "datawrapper-chart",
    title: "Datawrapper — চার্ট তৈরি",
    shortDesc: "ডেটা থেকে বার/লাইন/পাই চার্ট বানিয়ে PNG, SVG ও CSV ডাউনলোড করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "BarChart3",
    actionType: "module",
    targetModule: "datawrapper",
    keywords: ["datawrapper", "chart", "graph", "চার্ট", "গ্রাফ"],
    badge: "নতুন"
  },
  {
    id: "cleanup-remove",
    title: "Cleanup — ছবি থেকে মুছুন",
    shortDesc: "ছবি থেকে অপ্রয়োজনীয় জিনিস, মানুষ বা লেখা ব্রাশ করে মুছে ফেলুন।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "tools",
    iconName: "Eraser",
    actionType: "module",
    targetModule: "cleanup",
    keywords: ["cleanup", "remove object", "erase", "মুছুন", "অবজেক্ট", "ছবি থেকে মুছুন"],
    badge: "নতুন"
  },
  {
    id: "photopea-editor",
    title: "Photopea — অনলাইন ফটো এডিটর",
    shortDesc: "Photoshop-এর মতো অনলাইন ফটো এডিটর, PSD ফাইলও খোলে — নতুন ট্যাবে খুলবে।",
    category: "ফটো ও প্রিন্ট",
    commandCategory: "tools",
    iconName: "Layers",
    actionType: "external",
    externalUrl: "https://www.photopea.com/",
    keywords: ["photopea", "psd", "photoshop", "ফটো এডিটর", "ফটোশপ"],
    badge: "নতুন"
  },
  {
    id: "google-fonts",
    title: "Google Fonts — ফন্ট বাছাই",
    shortDesc: "বাংলা ও জনপ্রিয় ফন্ট নিজের লেখা দিয়ে দেখে CSS কোড কপি করুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "Type",
    actionType: "module",
    targetModule: "google-fonts",
    keywords: ["google fonts", "fonts", "font", "ফন্ট", "বাংলা ফন্ট"],
    badge: "নতুন"
  },
  {
    id: "class-central",
    title: "Class Central — অনলাইন কোর্স",
    shortDesc: "বিশ্ববিদ্যালয় ও প্ল্যাটফর্মের ফ্রি/পেইড অনলাইন কোর্স খুঁজুন।",
    category: "ইউটিলিটি",
    commandCategory: "tools",
    iconName: "GraduationCap",
    actionType: "module",
    targetModule: "class-central",
    keywords: ["class central", "course", "online course", "কোর্স", "অনলাইন কোর্স", "শেখা"],
    badge: "নতুন"
  }
];

export const DOCUMENT_TEMPLATES: Record<string, DocumentTemplate> = {
  "cv-builder": {
    id: "cv-builder",
    title: "CV / জীবনবৃত্তান্ত তৈরি",
    subtitle: "পরিষ্কার A4 জীবনবৃত্তান্ত — বাংলা বা ইংরেজিতে লিখুন ও সরাসরি প্রিন্ট করুন",
    unofficialNote: "এটি আপনার নিজস্ব ডিজিটাল জীবনবৃত্তান্ত প্রস্তুত করার টুল।",
    fields: [
      { key: "fullName", label: "পূর্ণ নাম", type: "text", placeholder: "যেমন: মো. তানভীর আহমেদ", required: true },
      { key: "title", label: "পদবি / লক্ষ্য", type: "text", placeholder: "যেমন: কম্পিউটার অপারেটর / অফিস সহকারী" },
      { key: "phone", label: "মোবাইল নম্বর", type: "text", placeholder: "01XXXXXXXXX" },
      { key: "email", label: "ইমেইল", type: "text", placeholder: "name@example.com" },
      { key: "address", label: "বর্তমান ঠিকানা", type: "text", placeholder: "থানা, জেলা, বিভাগ" },
      { key: "summary", label: "পেশাগত লক্ষ্য (Career Objective)", type: "textarea", placeholder: "নিজের দক্ষতা ও লক্ষ্য সংক্ষেপে লিখুন..." },
      { key: "education", label: "শিক্ষাগত যোগ্যতা", type: "textarea", placeholder: "এসএসসি / এইচএসসি / স্নাতক — প্রতিষ্ঠান, সাল, ফলাফল" },
      { key: "experience", label: "অভিজ্ঞতা ও দক্ষতা", type: "textarea", placeholder: "কাজের অভিজ্ঞতা, MS Office, বাংলা/ইংরেজি টাইপিং ইত্যাদি" },
      { key: "reference", label: "রেফারেন্স (ঐচ্ছিক)", type: "textarea", placeholder: "নাম, পদবি ও যোগাযোগ" }
    ],
    renderHeading: (d) => d.fullName || "জীবনবৃত্তান্ত (Curriculum Vitae)",
    renderSubheading: (d) => d.title || "পেশাগত জীবনবৃত্তান্ত"
  },
  "written-application": {
    id: "written-application",
    title: "লিখিত আবেদন তৈরি",
    subtitle: "ছুটি, ব্যাংক, স্কুল, কলেজ বা দাপ্তরিক বাংলা আবেদনপত্র",
    unofficialNote: "আবেদন জমা দেওয়ার আগে তারিখ ও প্রাপকের তথ্য যাচাই করুন।",
    fields: [
      { key: "date", label: "তারিখ", type: "date" },
      { key: "recipient", label: "বরাবর (প্রাপকের পদবি)", type: "text", placeholder: "প্রধান শিক্ষক / ব্যবস্থাপক / শাখা প্রধান" },
      { key: "organization", label: "প্রতিষ্ঠান ও ঠিকানা", type: "text", placeholder: "প্রতিষ্ঠানের নাম, জেলা" },
      { key: "subject", label: "বিষয়", type: "text", placeholder: "যেমন: ৩ দিনের ছুটির জন্য আবেদন", required: true },
      { key: "salutation", label: "সম্বোধন", type: "text", placeholder: "মহোদয়," },
      { key: "body", label: "আবেদনের মূল বিবরণ", type: "textarea", placeholder: "বিনীত নিবেদন এই যে...", required: true },
      { key: "applicantName", label: "আবেদনকারীর নাম", type: "text", placeholder: "আপনার নাম", required: true },
      { key: "applicantInfo", label: "পদবি / শ্রেণি / যোগাযোগ", type: "text", placeholder: "পদবি বা মোবাইল নম্বর" }
    ],
    renderHeading: (d) => d.subject || "দাপ্তরিক আবেদনপত্র",
    renderSubheading: (d) => d.organization || "তারিখ ও প্রাপকসহ A4 আবেদন ফরম্যাট"
  },
  "general-application": {
    id: "general-application",
    title: "সরকারি ফরম সহায়ক খসড়া",
    subtitle: "যেকোনো ফরম পূরণের পূর্বে তথ্যের পরিষ্কার খসড়া তৈরি করুন",
    unofficialNote: "সতর্কতা: এটি কোনো সরকারি পোর্টাল নয় — কেবল ব্যক্তিগত খসড়া ও প্রিন্ট সহায়ক টুল।",
    fields: [
      { key: "formName", label: "ফরমের শিরোনাম", type: "text", placeholder: "যেমন: প্রত্যয়নপত্র / সাধারণ আবেদন খসড়া" },
      { key: "date", label: "তারিখ", type: "date" },
      { key: "applicantName", label: "আবেদনকারীর নাম", type: "text", placeholder: "বাংলায় / ইংরেজিতে", required: true },
      { key: "guardian", label: "পিতা / মাতা / স্বামীর নাম", type: "text", placeholder: "পূর্ণ নাম" },
      { key: "address", label: "ঠিকানা", type: "text", placeholder: "গ্রাম, ডাকঘর, উপজেলা, জেলা" },
      { key: "mobile", label: "মোবাইল", type: "text", placeholder: "01XXXXXXXXX" },
      { key: "details", label: "প্রয়োজনীয় তথ্য ও বিবরণ", type: "textarea", placeholder: "সব প্রয়োজনীয় তথ্য এখানে লিখুন...", required: true }
    ],
    renderHeading: (d) => d.formName || "আবেদন ও তথ্যের খসড়া শীট",
    renderSubheading: () => "বেসরকারি খসড়া ও প্রিন্ট সহায়ক ফরম্যাট"
  },
  "citizen-cert-draft": {
    id: "citizen-cert-draft",
    title: "নাগরিক সনদ ফরম খসড়া",
    subtitle: "ইউনিয়ন পরিষদ / পৌরসভা / সিটি কর্পোরেশনের জন্য আবেদনের খসড়া",
    unofficialNote: "সতর্কতা: এটি অফিসিয়াল নাগরিক সনদ নয়। কেবল আবেদনের প্রস্তুতিমূলক খসড়া।",
    fields: [
      { key: "date", label: "তারিখ", type: "date" },
      { key: "authority", label: "চেয়ারম্যান / মেয়র বরাবর", type: "text", placeholder: "ইউনিয়ন পরিষদ / পৌরসভার নাম", required: true },
      { key: "fullName", label: "নাম", type: "text", placeholder: "আবেদনকারীর পূর্ণ নাম", required: true },
      { key: "father", label: "পিতার নাম", type: "text" },
      { key: "mother", label: "মাতার নাম", type: "text" },
      { key: "ward", label: "ওয়ার্ড নং ও গ্রাম", type: "text" },
      { key: "holding", label: "হোল্ডিং নম্বর", type: "text" },
      { key: "purpose", label: "প্রয়োজনের কারণ", type: "textarea", placeholder: "চাকরি / পাসপোর্ট / শিক্ষার কাজে..." }
    ],
    renderHeading: () => "নাগরিক সনদের আবেদনের খসড়া",
    renderSubheading: (d) => d.authority || "স্থানীয় সরকার অফিসের জন্য প্রস্তুতিমূলক খসড়া"
  },
  "schedule-maker": {
    id: "schedule-maker",
    title: "সময়সূচী তৈরি",
    subtitle: "সাপ্তাহিক পড়াশোনা বা কাজের রুটিন তৈরি ও প্রিন্ট করুন",
    unofficialNote: "আপনার ডিভাইসেই খসড়া সংরক্ষিত থাকবে।",
    fields: [
      { key: "title", label: "সময়সূচীর শিরোনাম", type: "text", placeholder: "যেমন: এসএসসি পরীক্ষার প্রস্তুতি রুটিন", required: true },
      { key: "sat", label: "শনিবার", type: "text", placeholder: "সকাল, দুপুর ও সন্ধ্যার কাজ" },
      { key: "sun", label: "রবিবার", type: "text" },
      { key: "mon", label: "সোমবার", type: "text" },
      { key: "tue", label: "মঙ্গলবার", type: "text" },
      { key: "wed", label: "বুধবার", type: "text" },
      { key: "thu", label: "বৃহস্পতিবার", type: "text" },
      { key: "fri", label: "শুক্রবার", type: "text" },
      { key: "notes", label: "অতিরিক্ত নোট", type: "textarea" }
    ],
    renderHeading: (d) => d.title || "সাপ্তাহিক সময়সূচী",
    renderSubheading: () => "ব্যক্তিগত ও প্রাতিষ্ঠানিক রুটিন প্রিন্ট কপি"
  },
  "certificate-card": {
    id: "certificate-card",
    title: "সার্টিফিকেট ও চার্টার কার্ড",
    subtitle: "প্রশিক্ষণ, কৃতিত্ব বা অভ্যন্তরীণ স্বীকৃতির খসড়া কার্ড",
    unofficialNote: "অফিশিয়াল ব্যবহারের জন্য প্রতিষ্ঠানের নিজস্ব অনুমোদন ও স্বাক্ষর নিশ্চিত করুন।",
    fields: [
      { key: "orgName", label: "প্রতিষ্ঠানের নাম", type: "text", placeholder: "সেরা কম্পিউটার ট্রেনিং সেন্টার" },
      { key: "certTitle", label: "সনদের শিরোনাম", type: "text", placeholder: "প্রশিক্ষণ সমাপ্তির সনদপত্র", required: true },
      { key: "recipientName", label: "প্রাপকের নাম", type: "text", placeholder: "শিক্ষার্থী / সদস্যের নাম", required: true },
      { key: "course", label: "কোর্স / অর্জনের বিবরণ", type: "textarea", placeholder: "কোর্সের নাম, মেয়াদ ও ফলাফল" },
      { key: "date", label: "ইস্যুর তারিখ", type: "date" },
      { key: "signatory", label: "স্বাক্ষরকারীর পদবি", type: "text", placeholder: "পরিচালক / প্রশিক্ষক" }
    ],
    renderHeading: (d) => d.certTitle || "সার্টিফিকেট / প্রশংসাপত্র",
    renderSubheading: (d) => d.orgName || "প্রতিষ্ঠানের নাম"
  },
  "nid-info-draft": {
    id: "nid-info-draft",
    title: "NID প্রিন্ট তথ্য খসড়া",
    subtitle: "আবেদন বা রেকর্ড সংরক্ষণের জন্য নিজস্ব তথ্য নোট প্রস্তুত করুন",
    unofficialNote: "সতর্কতা: এটি বাংলাদেশ নির্বাচন কমিশনের অফিশিয়াল সেবা বা NID কার্ড নয়। অফিশিয়াল কাজের জন্য services.nidw.gov.bd ব্যবহার করুন।",
    fields: [
      { key: "fullName", label: "নাম (বাংলা)", type: "text", required: true },
      { key: "fullNameEn", label: "নাম (ইংরেজি)", type: "text" },
      { key: "father", label: "পিতার নাম", type: "text" },
      { key: "mother", label: "মাতার নাম", type: "text" },
      { key: "dob", label: "জন্ম তারিখ", type: "date" },
      { key: "nidNo", label: "রেফারেন্স / NID নম্বর (ঐচ্ছিক)", type: "text" },
      { key: "address", label: "ঠিকানা", type: "textarea" }
    ],
    renderHeading: () => "ব্যক্তিগত পরিচয় তথ্যের খসড়া শীট",
    renderSubheading: () => "অফিশিয়াল নয় — কেবল ব্যক্তিগত রেকর্ড ও চেকলিস্ট"
  },
  "registration-draft": {
    id: "registration-draft",
    title: "রেজিস্ট্রেশন কপি তথ্য খসড়া",
    subtitle: "শিক্ষা বা পরীক্ষার রেজিস্ট্রেশন তথ্য গুছিয়ে রাখার শীট",
    unofficialNote: "সতর্কতা: এটি কোনো শিক্ষা বোর্ডের অফিশিয়াল রেজিস্ট্রেশন কার্ড নয়।",
    fields: [
      { key: "exam", label: "পরীক্ষা / কোর্সের নাম", type: "text", placeholder: "যেমন: এসএসসি / এইচএসসি / কারিগরি", required: true },
      { key: "studentName", label: "শিক্ষার্থীর নাম", type: "text", required: true },
      { key: "regNo", label: "রেজিস্ট্রেশন নম্বর", type: "text" },
      { key: "session", label: "সেশন / শিক্ষাবর্ষ", type: "text" },
      { key: "institute", label: "প্রতিষ্ঠানের নাম", type: "text" },
      { key: "subjects", label: "বিষয়সমূহ", type: "textarea" }
    ],
    renderHeading: () => "রেজিস্ট্রেশন তথ্যের খসড়া কপি",
    renderSubheading: (d) => d.exam || "শিক্ষাগত তথ্য নোট"
  },
  "birth-reg-draft": {
    id: "birth-reg-draft",
    title: "জন্মনিবন্ধন তথ্য খসড়া",
    subtitle: "জন্মনিবন্ধন আবেদনের আগে তথ্য যাচাই ও খসড়া নোট",
    unofficialNote: "সতর্কতা: এটি অফিশিয়াল জন্ম সনদ নয়। অফিশিয়াল আবেদনের জন্য bdris.gov.bd ব্যবহার করুন।",
    fields: [
      { key: "childName", label: "নাম (বাংলা)", type: "text", required: true },
      { key: "childNameEn", label: "নাম (ইংরেজি)", type: "text" },
      { key: "dob", label: "জন্ম তারিখ", type: "date", required: true },
      { key: "father", label: "পিতার নাম", type: "text" },
      { key: "mother", label: "মাতার নাম", type: "text" },
      { key: "placeOfBirth", label: "জন্মস্থান", type: "text" },
      { key: "address", label: "স্থায়ী ঠিকানা", type: "textarea" }
    ],
    renderHeading: () => "জন্মনিবন্ধন আবেদনের খসড়া তথ্য",
    renderSubheading: () => "আবেদনের পূর্বে বানান ও তারিখ যাচাই করার জন্য"
  },
  "visa-cover": {
    id: "visa-cover",
    title: "ভিসা আবেদন সহায়ক নোট",
    subtitle: "ভিসা আবেদনের চেকলিস্ট ও কভার লেটার খসড়া",
    unofficialNote: "দূতাবাসের অফিশিয়াল নির্দেশিকা সবসময় চূড়ান্ত হিসেবে অনুসরণ করুন।",
    fields: [
      { key: "country", label: "গন্তব্য দেশ", type: "text", placeholder: "যেমন: ভারত / মালয়েশিয়া / সৌদি আরব", required: true },
      { key: "fullName", label: "আবেদনকারীর নাম (পাসপোর্ট অনুযায়ী)", type: "text", required: true },
      { key: "passportNo", label: "পাসপোর্ট নম্বর", type: "text" },
      { key: "purpose", label: "ভ্রমণের উদ্দেশ্য", type: "text", placeholder: "চিকিৎসা / ভ্রমণ / ব্যবসা / শিক্ষা" },
      { key: "travelDates", label: "সম্ভাব্য ভ্রমণের তারিখ", type: "text" },
      { key: "notes", label: "কভার লেটার / কাগজপত্রের তালিকা", type: "textarea" }
    ],
    renderHeading: (d) => `${d.country || "ভিসা"} আবেদনের প্রস্তুতিমূলক নোট`,
    renderSubheading: (d) => d.fullName || "চেকলিস্ট ও কভার নোট"
  },
  "land-info-sheet": {
    id: "land-info-sheet",
    title: "জমি নিবন্ধন তথ্য শীট",
    subtitle: "মৌজা, খতিয়ান, দাগ নম্বর ও দলিলের হিসাব সংরক্ষণ করুন",
    unofficialNote: "সতর্কতা: এটি ভূমি মন্ত্রণালয়ের অফিশিয়াল সেবা নয়। অফিশিয়াল কাজের জন্য land.gov.bd দেখুন।",
    fields: [
      { key: "owner", label: "মালিকের নাম", type: "text", required: true },
      { key: "mouza", label: "মৌজা ও জেএল নং", type: "text" },
      { key: "khatian", label: "খতিয়ান নম্বর (CS/SA/RS/BS)", type: "text" },
      { key: "dag", label: "দাগ নম্বর", type: "text" },
      { key: "area", label: "জমির পরিমাণ (শতক/কাঠা)", type: "text" },
      { key: "notes", label: "দলিল নম্বর ও অতিরিক্ত তথ্য", type: "textarea" }
    ],
    renderHeading: () => "জমি ও দলিল তথ্যের খসড়া শীট",
    renderSubheading: (d) => d.mouza || "ব্যক্তিগত ভূমি রেকর্ড নোট"
  },
  "health-info-sheet": {
    id: "health-info-sheet",
    title: "স্বাস্থ্য নিবন্ধন সহায়ক নোট",
    subtitle: "রোগীর জরুরি তথ্য ও স্বাস্থ্যসেবা আবেদনের চেকলিস্ট",
    unofficialNote: "জরুরি চিকিৎসার ক্ষেত্রে নিকটস্থ হাসপাতাল বা ডাক্তারের পরামর্শ নিন।",
    fields: [
      { key: "patientName", label: "নাম", type: "text", required: true },
      { key: "age", label: "বয়স ও লিঙ্গ", type: "text" },
      { key: "bloodGroup", label: "রক্তের গ্রুপ", type: "text" },
      { key: "phone", label: "জরুরি মোবাইল নম্বর", type: "text" },
      { key: "hospital", label: "হাসপাতাল / কেন্দ্রের নাম", type: "text" },
      { key: "notes", label: "উপসর্গ / পূর্বের চিকিৎসা তথ্য", type: "textarea" }
    ],
    renderHeading: () => "স্বাস্থ্য ও রোগীর তথ্যের খসড়া নোট",
    renderSubheading: (d) => d.patientName || "প্রাথমিক তথ্য শীট"
  },
  "namjari-draft": {
    id: "namjari-draft",
    title: "নামজারি তথ্য শীট",
    subtitle: "ই-নামজারি আবেদনের পূর্বে সব প্রয়োজনীয় কাগজপত্রের তথ্য সাজান",
    unofficialNote: "অফিশিয়াল নামজারি আবেদনের জন্য mutation.land.gov.bd ভিজিট করুন।",
    fields: [
      { key: "applicant", label: "আবেদনকারীর নাম", type: "text", required: true },
      { key: "upazila", label: "উপজেলা ও ভূমি অফিস", type: "text" },
      { key: "mouza", label: "মৌজা ও খতিয়ান নং", type: "text" },
      { key: "dag", label: "দাগ নং ও জমির পরিমাণ", type: "text" },
      { key: "deedNo", label: "দলিল নম্বর ও তারিখ", type: "text" },
      { key: "checklist", label: "কাগজপত্রের চেকলিস্ট", type: "textarea", placeholder: "দলিলের কপি, খতিয়ান, খাজনার রশিদ, NID, ছবি..." }
    ],
    renderHeading: () => "নামজারি আবেদনের প্রস্তুতিমূলক তথ্য শীট",
    renderSubheading: (d) => d.upazila || "অফিশিয়াল নয় — ব্যক্তিগত চেকলিস্ট"
  },
  "admission-draft": {
    id: "admission-draft",
    title: "ভর্তি আবেদন সহায়ক শীট",
    subtitle: "ভর্তি পরীক্ষার রোল, বিভাগ, ফি ও কাগজপত্র গুছিয়ে রাখুন",
    unofficialNote: "সংশ্লিষ্ট শিক্ষা প্রতিষ্ঠানের অফিশিয়াল নোটিশ অনুসরণ করুন।",
    fields: [
      { key: "institute", label: "শিক্ষা প্রতিষ্ঠানের নাম", type: "text", required: true },
      { key: "program", label: "শ্রেণি / বিভাগ / বিষয়", type: "text" },
      { key: "studentName", label: "শিক্ষার্থীর নাম", type: "text", required: true },
      { key: "sscHsc", label: "পূর্বের পরীক্ষার রোল ও GPA", type: "text" },
      { key: "deadline", label: "আবেদনের শেষ তারিখ", type: "date" },
      { key: "notes", label: "প্রয়োজনীয় কাগজপত্র ও নোট", type: "textarea" }
    ],
    renderHeading: (d) => d.institute || "ভর্তি আবেদনের তথ্য শীট",
    renderSubheading: (d) => d.program || "প্রস্তুতিমূলক খসড়া"
  },
  "typing-sheet": {
    id: "typing-sheet",
    title: "বাংলা ও ইংরেজি টাইপিং",
    subtitle: "বাংলা ও ইংরেজি টাইপিং করে সরাসরি A4 প্রিন্ট বা PDF সেভ করুন",
    unofficialNote: "আপনার লেখা ব্রাউজারেই খসড়া হিসেবে সংরক্ষিত থাকে।",
    fields: [
      { key: "title", label: "শিরোনাম", type: "text", placeholder: "ডকুমেন্ট বা চিঠির শিরোনাম" },
      { key: "date", label: "তারিখ", type: "date" },
      { key: "banglaBody", label: "বাংলা লেখা", type: "textarea", placeholder: "বাংলায় প্রয়োজনীয় লেখা এখানে টাইপ করুন..." },
      { key: "englishBody", label: "English Text", type: "textarea", placeholder: "Type English content here..." },
      { key: "footer", label: "ফুটার / নাম ও মোবাইল", type: "text" }
    ],
    renderHeading: (d) => d.title || "বাংলা ও ইংরেজি টাইপিং শিট",
    renderSubheading: (d) => d.date || "প্রিন্ট উপযোগী A4 ডকুমেন্ট"
  },
  "question-paper": {
    id: "question-paper",
    title: "প্রশ্নপত্র ও নোট",
    subtitle: "স্কুল, কলেজ ও কোচিংয়ের প্রশ্নপত্র বা ক্লাস নোট তৈরি করুন",
    unofficialNote: "প্রিন্ট করার আগে মোট নম্বর ও সময় যাচাই করে নিন।",
    fields: [
      { key: "institute", label: "প্রতিষ্ঠানের নাম", type: "text", placeholder: "স্কুল / কলেজ / কোচিং সেন্টারের নাম" },
      { key: "examName", label: "পরীক্ষা / নোটের শিরোনাম", type: "text", placeholder: "যেমন: অর্ধ-বার্ষিক পরীক্ষা ২০২৬" },
      { key: "subject", label: "বিষয় ও শ্রেণি", type: "text", placeholder: "যেমন: বাংলা ১ম পত্র — দশম শ্রেণি" },
      { key: "timeAndMarks", label: "সময় ও পূর্ণমান", type: "text", placeholder: "সময়: ২ ঘণ্টা ৩০ মিনিট | পূর্ণমান: ১০০" },
      { key: "instructions", label: "নির্দেশনা", type: "text", placeholder: "সকল প্রশ্নের উত্তর দাও।" },
      { key: "questions", label: "প্রশ্ন / নোটের বিবরণ", type: "textarea", required: true, placeholder: "১। ...\n২। ...\n৩। ..." }
    ],
    renderHeading: (d) => d.institute || "প্রশ্নপত্র / ক্লাস নোট",
    renderSubheading: (d) => [d.examName, d.subject, d.timeAndMarks].filter(Boolean).join(" • ") || "শিক্ষা প্রতিষ্ঠানের প্রিন্ট কপি"
  },
  "banner-poster": {
    id: "banner-poster",
    title: "ব্যানার ও পোস্টার",
    subtitle: "ইভেন্ট, ঘোষণা বা প্রচারণার ব্যানার ও পোস্টার লেআউট খসড়া",
    unofficialNote: "বড় প্রিন্টের আগে বানান ও যোগাযোগের নম্বর যাচাই করুন।",
    fields: [
      { key: "headline", label: "মূল শিরোনাম", type: "text", placeholder: "বড় শিরোনাম লিখুন", required: true },
      { key: "subline", label: "উপ-শিরোনাম / স্লোগান", type: "text" },
      { key: "eventDate", label: "তারিখ ও সময়", type: "text" },
      { key: "venue", label: "স্থান / ঠিকানা", type: "text" },
      { key: "details", label: "মূল বিবরণ", type: "textarea" },
      { key: "contact", label: "যোগাযোগ ও আয়োজক", type: "text" }
    ],
    renderHeading: (d) => d.headline || "ব্যানার ও পোস্টার খসড়া",
    renderSubheading: (d) => d.subline || "প্রিন্ট ও ডিজাইন প্রস্তুতির নোট"
  },
  "photocopy-order": {
    id: "photocopy-order",
    title: "ফটোকপি ও লেমিনেশন",
    subtitle: "ফটোকপি, স্ক্যান, প্রিন্ট ও লেমিনেশন কাজের অর্ডার স্লিপ",
    unofficialNote: "কাস্টমারকে দেওয়ার আগে কপি সংখ্যা ও মোট টাকা মিলিয়ে নিন।",
    fields: [
      { key: "shopName", label: "দোকান / স্টুডিওর নাম", type: "text", placeholder: "সেরা ডিজিটাল স্টুডিও" },
      { key: "date", label: "তারিখ", type: "date" },
      { key: "customerName", label: "গ্রাহকের নাম ও মোবাইল", type: "text", required: true },
      { key: "workList", label: "কাজের বিবরণ (ফটোকপি / প্রিন্ট / লেমিনেশন)", type: "textarea", placeholder: "যেমন:\n- A4 ফটোকপি (২০ কপি)\n- রঙিন প্রিন্ট (৫ কপি)\n- NID লেমিনেশন (১টি)" },
      { key: "totalAmount", label: "মোট বিল (টাকা)", type: "text" },
      { key: "advance", label: "জমা / বাকি", type: "text" }
    ],
    renderHeading: (d) => d.shopName || "ফটোকপি ও লেমিনেশন স্লিপ",
    renderSubheading: (d) => d.customerName || "গ্রাহক অর্ডার মেমো"
  },
  "logo-brief": {
    id: "logo-brief",
    title: "লোগো ডিজাইন",
    subtitle: "ব্যবসা বা প্রতিষ্ঠানের লোগো ডিজাইন ব্রিফ ও আইডিয়া নোট",
    unofficialNote: "ডিজাইনারের সাথে শেয়ার করতে সরাসরি প্রিন্ট বা PDF সেভ করুন।",
    fields: [
      { key: "brandName", label: "ব্র্যান্ড / দোকানের নাম", type: "text", required: true },
      { key: "tagline", label: "ট্যাগলাইন (ঐচ্ছিক)", type: "text" },
      { key: "businessType", label: "ব্যবসার ধরন", type: "text", placeholder: "যেমন: ফটো স্টুডিও / রেস্টুরেন্ট / অনলাইন শপ" },
      { key: "colors", label: "পছন্দের রঙ", type: "text", placeholder: "যেমন: সবুজ ও গাঢ় নীল" },
      { key: "style", label: "লোগো স্টাইল", type: "text", placeholder: "মডার্ন / মিনিমাল / ক্লাসিক / আইকনসহ" },
      { key: "notes", label: "অতিরিক্ত নির্দেশনা", type: "textarea" }
    ],
    renderHeading: (d) => d.brandName || "লোগো ডিজাইন ব্রিফ",
    renderSubheading: (d) => d.tagline || "ব্র্যান্ড আইডেন্টিটি খসড়া"
  },
  "visiting-card": {
    id: "visiting-card",
    title: "ভিজিটিং কার্ড",
    subtitle: "ব্যক্তিগত বা দোকানের ভিজিটিং কার্ডের তথ্য ও প্রিন্ট কপি",
    unofficialNote: "প্রিন্ট প্রেসে দেওয়ার আগে ফোন নম্বর ও বানান যাচাই করুন।",
    fields: [
      { key: "businessName", label: "দোকান / প্রতিষ্ঠানের নাম", type: "text", required: true },
      { key: "personName", label: "মালিক / ব্যক্তির নাম", type: "text" },
      { key: "designation", label: "পদবি", type: "text" },
      { key: "phone", label: "মোবাইল নম্বর", type: "text" },
      { key: "email", label: "ইমেইল / ওয়েবসাইট", type: "text" },
      { key: "address", label: "ঠিকানা", type: "text" },
      { key: "services", label: "প্রধান সেবাসমূহ", type: "textarea" }
    ],
    renderHeading: (d) => d.businessName || "ভিজিটিং কার্ড লেআউট",
    renderSubheading: (d) => [d.personName, d.designation].filter(Boolean).join(" — ") || "বিজনেস কার্ড তথ্য"
  },
  "shop-banner": {
    id: "shop-banner",
    title: "দোকানের ব্যানার",
    subtitle: "সাইনবোর্ড ও দোকানের ব্যানারের লেখা ও মাপ প্রস্তুত করুন",
    unofficialNote: "ডিজাইন প্রিন্টের আগে প্রস্থ × উচ্চতা (ফুট) নিশ্চিত করুন।",
    fields: [
      { key: "shopName", label: "দোকানের নাম", type: "text", required: true },
      { key: "tagline", label: "বিশেষ ঘোষণা / স্লোগান", type: "text" },
      { key: "size", label: "ব্যানারের মাপ (ফুট)", type: "text", placeholder: "যেমন: ১০ ফুট × ৩ ফুট" },
      { key: "services", label: "যেসব সেবা পাওয়া যায়", type: "textarea" },
      { key: "phone", label: "মোবাইল নম্বর", type: "text" },
      { key: "address", label: "ঠিকানা", type: "text" }
    ],
    renderHeading: (d) => d.shopName || "দোকানের ব্যানার খসড়া",
    renderSubheading: (d) => d.size ? `মাপ: ${d.size}` : "সাইনবোর্ড ও ব্যানার বিবরণ"
  },
  "leaflet-flyer": {
    id: "leaflet-flyer",
    title: "লিফলেট ও ফ্লায়ার",
    subtitle: "দোকানের অফার, ভর্তি বিজ্ঞপ্তি বা প্রচারণার লিফলেট তৈরি করুন",
    unofficialNote: "সরাসরি A4 বা A5 সাইজে প্রিন্ট ও PDF সেভ করা যাবে।",
    fields: [
      { key: "title", label: "লিফলেটের শিরোনাম", type: "text", placeholder: "যেমন: বিশেষ ছাড় / নতুন সেবা সমূহ", required: true },
      { key: "orgName", label: "প্রতিষ্ঠানের নাম", type: "text" },
      { key: "offer", label: "মূল অফার / হাইলাইট", type: "text" },
      { key: "details", label: "বিস্তারিত বিবরণ ও তালিকা", type: "textarea" },
      { key: "validity", label: "সময়সীমা / শর্ত", type: "text" },
      { key: "contact", label: "ঠিকানা ও যোগাযোগ", type: "text" }
    ],
    renderHeading: (d) => d.title || "লিফলেট ও ফ্লায়ার",
    renderSubheading: (d) => d.orgName || "প্রচারমূলক লিফলেট কপি"
  }
};
