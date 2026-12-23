export type ModuleId =
  | "home"
  | "tools"
  | "ai-studio"
  | "photo-studio"
  | "joint-photo"
  | "nid-scanner"
  | "a4-print-copy"
  | "ocr"
  | "gamma"
  | "datawrapper"
  | "cleanup"
  | "google-fonts"
  | "class-central"
  | "links"
  | "community"
  | "account"
  | "admin"
  | "doc-generator";

export type CommandCategoryId =
  | "all"
  | "home"
  | "tools"
  | "ai-studio"
  | "photo-studio"
  | "joint-photo"
  | "links"
  | "account";

export type ToolCategory =
  | "ফটো ও প্রিন্ট"
  | "ডকুমেন্ট ও ফরম"
  | "আবেদন সহায়ক"
  | "PDF ও ফাইল"
  | "ইউটিলিটি";

export type ToolActionType =
  | "module"
  | "doc-generator"
  | "utility-compress"
  | "utility-resize"
  | "utility-convert"
  | "utility-pdf-merge"
  | "utility-pdf-split"
  | "utility-pdf-info"
  | "utility-img-to-pdf"
  | "utility-qr"
  | "utility-signature"
  | "external";

export interface ToolItem {
  id: string;
  title: string;
  shortDesc: string;
  category: ToolCategory;
  commandCategory: CommandCategoryId;
  iconName: string;
  actionType: ToolActionType;
  targetModule?: ModuleId;
  docTemplateId?: string;
  externalUrl?: string;
  /** Free/official website for this tool's job (new-tab link button). */
  freeLink?: { label: string; url: string; official?: boolean };
  isExpandable?: boolean;
  isUnofficialHelper?: boolean;
  keywords: string[];
  badge?: string;
}

export type CircularCategory =
  | "সকল"
  | "সরকারি সেবা"
  | "সরকারি চাকরি"
  | "বেসরকারি চাকরি"
  | "ভর্তি"
  | "শিক্ষা"
  | "স্কলারশিপ"
  | "ভূমি ও আইন"
  | "ব্যাংক ও কর"
  | "স্বাস্থ্য ও সমাজসেবা"
  | "যানবাহন ও ইউটিলিটি";

export interface CircularItem {
  id: string;
  organization: string;
  title: string;
  category: Exclude<CircularCategory, "সকল">;
  publishedDate: string;
  deadline: string;
  views: number;
  officialUrl: string;
  summary: string;
  requirements: string[];
  isDemoData: boolean;
}

export interface ApplicationPortalItem {
  id: string;
  title: string;
  organization: string;
  category: Exclude<CircularCategory, "সকল">;
  url: string;
  domain: string;
  description: string;
  requirements: string[];
  imageUrl?: string;
  logoUrl?: string;
  isAutoDiscovered?: boolean;
  isUserAdded?: boolean;
  addedAt: string;
  publishedDate?: string;
  source?: string;
}

export type LinkCategory =
  | "সকল"
  | "চাকরি"
  | "শিক্ষা"
  | "ব্যাংক"
  | "স্বাস্থ্য"
  | "ভূমি"
  | "পাসপোর্ট"
  | "সরকারি সেবা";

export interface DirectoryLink {
  id: string;
  title: string;
  description: string;
  url: string;
  category: Exclude<LinkCategory, "সকল">;
  type: "official" | "info";
  domain: string;
}

export interface DocumentField {
  key: string;
  label: string;
  type: "text" | "textarea" | "date" | "select";
  placeholder?: string;
  options?: string[];
  required?: boolean;
}

export interface DocumentTemplate {
  id: string;
  title: string;
  subtitle: string;
  unofficialNote: string;
  fields: DocumentField[];
  renderHeading: (data: Record<string, string>) => string;
  renderSubheading: (data: Record<string, string>) => string;
}

export type PhotoPresetId =
  | "passport-bd"
  | "passport"
  | "visa"
  | "job"
  | "student"
  | "stamp"
  | "stamp-small"
  | "stamp-30"
  | "stamp-50"
  | "custom";

export type PrintSheetFormat = "single" | "4x6" | "5x7" | "a5" | "a4" | "a3";
export type PhotoUnit = "mm" | "cm" | "in";

export interface PhotoEditSettings {
  preset: PhotoPresetId;
  customWidthMm: number;
  customHeightMm: number;
  unit?: PhotoUnit;
  lockAspect?: boolean;
  dpi: number;
  bgColor: string;
  simulatedBgReplace: boolean;
  bgTolerance: number;
  autoFit: boolean;
  rotate: number;
  fineRotate?: number;
  flipHorizontal: boolean;
  brightness: number;
  contrast: number;
  saturation?: number;
  warmth?: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
  showFaceGuide?: boolean;
  border: boolean;
  borderColor: string;
  printSheet: PrintSheetFormat;
  copies: number;
  gapMm?: number;
  marginMm?: number;
  cuttingMarks?: boolean;
  autoArrange?: boolean;
  exportQuality?: number;
}

export interface StudioProjectRecord {
  id: string;
  customerName: string;
  customerPhone: string;
  note: string;
  sourceName: string;
  thumbnailDataUrl: string;
  imageDataUrl: string;
  settings: PhotoEditSettings;
  savedAt: string;
}

export interface PrintHistoryEntry {
  id: string;
  customerName: string;
  presetLabel: string;
  sheetLabel: string;
  copies: number;
  unitPrice: number;
  totalAmount: number;
  createdAt: string;
}

export interface JointPhotoPersonState {
  imageId: string | null;
  dataUrl: string | null;
  name: string;
  scale: number;
  offsetX: number;
  offsetY: number;
  brightness: number;
  flipH: boolean;
}

export interface JointPhotoState {
  person1: JointPhotoPersonState;
  person2: JointPhotoPersonState;
  bgColor: string;
  transparentBg: boolean;
  spacing: number;
  zoom: number;
  aspectWidth: number;
  aspectHeight: number;
}

export interface AIStudioState {
  sourceImageDataUrl: string | null;
  sourceFileName: string;
  resultImageDataUrl: string | null;
  bgColor: string;
  outfitPreset: string;
  faceEnhance: boolean;
  preserveSkinTone: boolean;
  lightingCorrection: boolean;
  sharpness: number;
  brightness: number;
  contrast: number;
  rotate: number;
  zoom: number;
  customPrompt: string;
  instructions: string[];
  outputSize: string;
  lastError: string | null;
  lastModelUsed: string | null;
  verificationCode: string | null;
}

export interface CreditTransaction {
  id: string;
  type: "credit" | "debit" | "refund";
  amount: number;
  reason: string;
  createdAt: string;
  status: "completed" | "refunded" | "failed";
}

export interface UserSessionInfo {
  authenticated: boolean;
  email: string;
  name: string;
  role: string;
  isAdmin: boolean;
  planState: string;
  planActive: boolean;
  supportEmail: string;
  whatsappNumber?: string;
}

export interface WorkspaceNotification {
  id: string;
  title: string;
  message: string;
  time: string;
  read: boolean;
}

export interface ToastMessage {
  id: string;
  type: "success" | "error" | "warning" | "info";
  message: string;
}
