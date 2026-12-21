import { create } from "zustand";
import type {
  AIStudioState,
  CreditTransaction,
  JointPhotoState,
  ModuleId,
  PhotoEditSettings,
  ToastMessage,
  UserSessionInfo,
  WorkspaceNotification
} from "@/types";
import { idbGetImage, idbSetImage, lsGetJson, lsSetJson } from "@/services/storageService";

const DEFAULT_PHOTO_SETTINGS: PhotoEditSettings = {
  preset: "passport-bd",
  customWidthMm: 35,
  customHeightMm: 45,
  unit: "mm",
  lockAspect: true,
  dpi: 300,
  bgColor: "#bfe3ff",
  simulatedBgReplace: false,
  bgTolerance: 36,
  autoFit: true,
  rotate: 0,
  fineRotate: 0,
  flipHorizontal: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  warmth: 0,
  zoom: 100,
  offsetX: 0,
  offsetY: 0,
  showFaceGuide: false,
  border: false,
  borderColor: "#1e293b",
  printSheet: "4x6",
  copies: 8,
  gapMm: 3,
  marginMm: 6,
  cuttingMarks: true,
  autoArrange: true,
  exportQuality: 0.94
};

const DEFAULT_AI_STATE: AIStudioState = {
  sourceImageDataUrl: null,
  sourceFileName: "",
  resultImageDataUrl: null,
  bgColor: "#ffffff",
  outfitPreset: "formal-suit",
  faceEnhance: true,
  preserveSkinTone: true,
  lightingCorrection: true,
  sharpness: 15,
  brightness: 100,
  contrast: 100,
  rotate: 0,
  zoom: 100,
  customPrompt: "",
  instructions: [],
  outputSize: "40x50",
  lastError: null,
  lastModelUsed: null,
  verificationCode: null
};

const DEFAULT_JOINT_STATE: JointPhotoState = {
  person1: { imageId: null, dataUrl: null, name: "ব্যক্তি ১", scale: 100, offsetX: 0, offsetY: 0, brightness: 100, flipH: false },
  person2: { imageId: null, dataUrl: null, name: "ব্যক্তি ২", scale: 100, offsetX: 0, offsetY: 0, brightness: 100, flipH: false },
  bgColor: "#e0f2fe",
  transparentBg: false,
  spacing: 16,
  zoom: 100,
  aspectWidth: 1200,
  aspectHeight: 900
};

const DEFAULT_NOTIFICATIONS: WorkspaceNotification[] = [
  {
    id: "notif-welcome",
    title: "সেরা বিজনেস হাবে স্বাগতম",
    message: "যেকোনো টুল বা সেবা দ্রুত খুলতে Ctrl + K চাপুন অথবা 'সব টুলস' বাটনে ক্লিক করুন।",
    time: "এখনই",
    read: false
  },
  {
    id: "notif-free",
    title: "ফ্রি অ্যাক্সেস চালু রয়েছে",
    message: "লোকাল ফটো এডিটর, ডকুমেন্ট জেনারেটর, PDF টুলস এবং বাকি খাতা বিনামূল্যে ব্যবহার করুন।",
    time: "আজ",
    read: false
  }
];

function pathToModule(pathname: string): ModuleId {
  const clean = pathname.replace(/\/+$/, "") || "/studio-hub";
  if (clean === "/studio-hub") return "home";
  if (clean === "/tools") return "tools";
  if (clean === "/ai-studio") return "ai-studio";
  if (clean === "/photo-studio") return "photo-studio";
  if (clean === "/joint-photo") return "joint-photo";
  if (clean === "/links") return "links";
  if (clean === "/community") return "community";
  if (clean === "/account") return "account";
  if (clean === "/admin") return "admin";
  if (clean === "/doc-generator") return "doc-generator";
  return "home";
}

function moduleToPath(mod: ModuleId): string {
  return mod === "home" ? "/studio-hub" : `/${mod}`;
}

interface WorkspaceStore {
  activeModule: ModuleId;
  activeDocTemplateId: string;
  activeUtilityTool: string | null;
  commandOpenerOpen: boolean;
  globalSearch: string;
  favoriteToolIds: string[];
  recentToolIds: string[];
  bookmarkedCircularIds: string[];
  docDrafts: Record<string, Record<string, string>>;
  photoSourceDataUrl: string | null;
  photoSourceName: string;
  photoSettings: PhotoEditSettings;
  aiStudio: AIStudioState;
  jointPhoto: JointPhotoState;
  credits: number;
  creditTransactions: CreditTransaction[];
  notifications: WorkspaceNotification[];
  toasts: ToastMessage[];
  session: UserSessionInfo;
  hydrated: boolean;

  hydrateWorkspace: () => Promise<void>;
  setActiveModule: (mod: ModuleId, pushHistory?: boolean) => void;
  openDocTemplate: (templateId: string) => void;
  openUtilityTool: (toolAction: string | null) => void;
  setCommandOpenerOpen: (open: boolean) => void;
  setGlobalSearch: (q: string) => void;
  toggleFavoriteTool: (toolId: string) => void;
  recordRecentTool: (toolId: string) => void;
  toggleBookmarkCircular: (id: string) => void;
  saveDocDraft: (templateId: string, data: Record<string, string>) => void;
  resetDocDraft: (templateId: string) => void;
  setPhotoSource: (dataUrl: string | null, name?: string) => void;
  updatePhotoSettings: (patch: Partial<PhotoEditSettings>) => void;
  resetPhotoSettings: () => void;
  updateAIStudio: (patch: Partial<AIStudioState>) => void;
  updateJointPhoto: (patch: Partial<JointPhotoState>) => void;
  updateJointPerson: (slot: "person1" | "person2", patch: Partial<JointPhotoState["person1"]>) => void;
  swapJointPersons: () => void;
  setCreditsAndTx: (credits: number, transactions: CreditTransaction[]) => void;
  setSession: (session: Partial<UserSessionInfo>) => void;
  markAllNotificationsRead: () => void;
  pushToast: (type: ToastMessage["type"], message: string) => void;
  dismissToast: (id: string) => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  activeModule: typeof window !== "undefined" ? pathToModule(window.location.pathname) : "home",
  activeDocTemplateId: "written-application",
  activeUtilityTool: null,
  commandOpenerOpen: false,
  globalSearch: "",
  favoriteToolIds: lsGetJson<string[]>("sbh_fav_tools", ["photo-studio-bd", "joint-photo-maker", "cv-builder", "written-application"]),
  recentToolIds: lsGetJson<string[]>("sbh_recent_tools", []),
  bookmarkedCircularIds: lsGetJson<string[]>("sbh_bookmarked_circulars", []),
  docDrafts: lsGetJson<Record<string, Record<string, string>>>("sbh_doc_drafts", {}),
  photoSourceDataUrl: null,
  photoSourceName: "",
  photoSettings: lsGetJson<PhotoEditSettings>("sbh_photo_settings", DEFAULT_PHOTO_SETTINGS),
  aiStudio: DEFAULT_AI_STATE,
  jointPhoto: DEFAULT_JOINT_STATE,
  credits: 25,
  creditTransactions: [],
  notifications: lsGetJson<WorkspaceNotification[]>("sbh_notifications", DEFAULT_NOTIFICATIONS),
  toasts: [],
  session: {
    authenticated: false,
    email: "",
    name: "অতিথি ব্যবহারকারী",
    role: "guest",
    isAdmin: false,
    planState: "free",
    planActive: true,
    supportEmail: "mbaladin295@gmail.com"
  },
  hydrated: false,

  hydrateWorkspace: async () => {
    const [photoUrl, aiSrc, p1Url, p2Url] = await Promise.all([
      idbGetImage("photo_studio_source"),
      idbGetImage("ai_studio_source"),
      idbGetImage("joint_person_1"),
      idbGetImage("joint_person_2")
    ]);

    set((state) => ({
      hydrated: true,
      photoSourceDataUrl: state.photoSourceDataUrl || photoUrl,
      aiStudio: {
        ...state.aiStudio,
        sourceImageDataUrl: state.aiStudio.sourceImageDataUrl || aiSrc
      },
      jointPhoto: {
        ...state.jointPhoto,
        person1: { ...state.jointPhoto.person1, dataUrl: state.jointPhoto.person1.dataUrl || p1Url },
        person2: { ...state.jointPhoto.person2, dataUrl: state.jointPhoto.person2.dataUrl || p2Url }
      }
    }));

    // Hydrate backend site-config, subscription/free status, auth, and credit ledger gracefully
    try {
      const [siteRes, meRes, creditRes] = await Promise.allSettled([
        fetch("/api/site-config", { credentials: "same-origin" }),
        fetch("/api/auth/me", { credentials: "same-origin" }),
        fetch("/api/hub/credits", { credentials: "same-origin" })
      ]);

      if (siteRes.status === "fulfilled" && siteRes.value.ok) {
        const cfg = await siteRes.value.json();
        const settings = cfg?.settings || cfg || {};
        set((s) => ({
          session: {
            ...s.session,
            supportEmail: settings.supportEmail || "mbaladin295@gmail.com",
            whatsappNumber: typeof settings.whatsappNumber === "string" ? settings.whatsappNumber : ""
          }
        }));
      }
      if (meRes.status === "fulfilled" && meRes.value.ok) {
        const me = await meRes.value.json();
        if (me?.user) {
          set((s) => ({
            session: {
              ...s.session,
              authenticated: true,
              email: me.user.email || "",
              name: me.user.name || me.user.email || "সদস্য",
              role: me.user.role || "user",
              isAdmin: Boolean(me.user.isAdmin || me.user.role === "admin")
            }
          }));
        }
      }
      if (creditRes.status === "fulfilled" && creditRes.value.ok) {
        const cr = await creditRes.value.json();
        if (typeof cr.balance === "number") {
          set({
            credits: cr.balance,
            creditTransactions: Array.isArray(cr.transactions) ? cr.transactions : []
          });
        }
      }
    } catch {
      // Offline / non-backend deployment stays cleanly usable
    }
  },

  setActiveModule: (mod, pushHistory = true) => {
    set({ activeModule: mod, commandOpenerOpen: false });
    if (pushHistory && typeof window !== "undefined") {
      const target = moduleToPath(mod);
      if (window.location.pathname !== target) {
        window.history.pushState({ module: mod }, "", target);
      }
    }
  },

  openDocTemplate: (templateId) => {
    set({ activeDocTemplateId: templateId, activeModule: "doc-generator", commandOpenerOpen: false });
    if (typeof window !== "undefined" && window.location.pathname !== "/doc-generator") {
      window.history.pushState({ module: "doc-generator" }, "", "/doc-generator");
    }
  },

  openUtilityTool: (toolAction) => {
    set({ activeUtilityTool: toolAction });
  },

  setCommandOpenerOpen: (open) => set({ commandOpenerOpen: open }),
  setGlobalSearch: (q) => set({ globalSearch: q }),

  toggleFavoriteTool: (toolId) => {
    const curr = get().favoriteToolIds;
    const next = curr.includes(toolId) ? curr.filter((x) => x !== toolId) : [toolId, ...curr];
    lsSetJson("sbh_fav_tools", next);
    set({ favoriteToolIds: next });
  },

  recordRecentTool: (toolId) => {
    const next = [toolId, ...get().recentToolIds.filter((x) => x !== toolId)].slice(0, 8);
    lsSetJson("sbh_recent_tools", next);
    set({ recentToolIds: next });
  },

  toggleBookmarkCircular: (id) => {
    const curr = get().bookmarkedCircularIds;
    const next = curr.includes(id) ? curr.filter((x) => x !== id) : [id, ...curr];
    lsSetJson("sbh_bookmarked_circulars", next);
    set({ bookmarkedCircularIds: next });
  },

  saveDocDraft: (templateId, data) => {
    const next = { ...get().docDrafts, [templateId]: data };
    lsSetJson("sbh_doc_drafts", next);
    set({ docDrafts: next });
  },

  resetDocDraft: (templateId) => {
    const next = { ...get().docDrafts };
    delete next[templateId];
    lsSetJson("sbh_doc_drafts", next);
    set({ docDrafts: next });
  },

  setPhotoSource: (dataUrl, name = "") => {
    set({ photoSourceDataUrl: dataUrl, photoSourceName: name });
    if (dataUrl) {
      void idbSetImage("photo_studio_source", dataUrl);
    }
  },

  updatePhotoSettings: (patch) => {
    const next = { ...get().photoSettings, ...patch };
    lsSetJson("sbh_photo_settings", next);
    set({ photoSettings: next });
  },

  resetPhotoSettings: () => {
    lsSetJson("sbh_photo_settings", DEFAULT_PHOTO_SETTINGS);
    set({ photoSettings: DEFAULT_PHOTO_SETTINGS });
  },

  updateAIStudio: (patch) => {
    set((s) => {
      const next = { ...s.aiStudio, ...patch };
      if (patch.sourceImageDataUrl) {
        void idbSetImage("ai_studio_source", patch.sourceImageDataUrl);
      }
      return { aiStudio: next };
    });
  },

  updateJointPhoto: (patch) => {
    set((s) => ({ jointPhoto: { ...s.jointPhoto, ...patch } }));
  },

  updateJointPerson: (slot, patch) => {
    set((s) => {
      const nextPerson = { ...s.jointPhoto[slot], ...patch };
      if (patch.dataUrl) {
        void idbSetImage(slot === "person1" ? "joint_person_1" : "joint_person_2", patch.dataUrl);
      }
      return { jointPhoto: { ...s.jointPhoto, [slot]: nextPerson } };
    });
  },

  swapJointPersons: () => {
    set((s) => ({
      jointPhoto: {
        ...s.jointPhoto,
        person1: s.jointPhoto.person2,
        person2: s.jointPhoto.person1
      }
    }));
  },

  setCreditsAndTx: (credits, creditTransactions) => set({ credits, creditTransactions }),

  setSession: (sessionPatch) => set((s) => ({ session: { ...s.session, ...sessionPatch } })),

  markAllNotificationsRead: () => {
    const next = get().notifications.map((n) => ({ ...n, read: true }));
    lsSetJson("sbh_notifications", next);
    set({ notifications: next });
  },

  pushToast: (type, message) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, type, message }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}));
