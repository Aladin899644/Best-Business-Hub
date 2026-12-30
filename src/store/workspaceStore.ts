import { create } from "zustand";
import type {
  AIStudioState,
  CreditTransaction,
  JointPhotoState,
  ModuleId,
  PhotoEditSettings,
  ToastMessage,
  ToolItem,
  UserSessionInfo,
  WorkspaceNotification
} from "@/types";
import { DOCUMENT_TEMPLATES, TOOL_ITEMS } from "@/data/tools";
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
  exportQuality: 0.98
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

/**
 * Hub routing contract (keep in sync with server.js hub routes):
 *   /studio-hub                     -> home
 *   /tools                          -> tools list
 *   /tools?utility=utility-qr       -> tools list + that utility modal open
 *   /doc-generator?template=cv-builder -> document generator on that template
 *   /<module>                       -> ai-studio | photo-studio | joint-photo | nid-scanner |
 *                                      links | community | account | admin
 *   ?tool=<tool-id> on any hub path -> that TOOL_ITEMS entry's destination
 * Unknown paths fall back to home (never a blank screen); unknown
 * template/utility/tool params are ignored instead of opening an empty view.
 */
export const MODULE_PATHS: Record<ModuleId, string> = {
  home: "/studio-hub",
  tools: "/tools",
  "ai-studio": "/ai-studio",
  "photo-studio": "/photo-studio",
  "joint-photo": "/joint-photo",
  "nid-scanner": "/nid-scanner",
  "a4-print-copy": "/a4-print-copy",
  ocr: "/ocr",
  gamma: "/gamma",
  datawrapper: "/datawrapper",
  cleanup: "/cleanup",
  "google-fonts": "/google-fonts",
  "class-central": "/class-central",
  links: "/links",
  community: "/community",
  account: "/account",
  admin: "/admin",
  "doc-generator": "/doc-generator"
};

/** Every utility-* actionType a tool may carry; rendered by OnlineToolsModule. */
export const UTILITY_ACTION_TYPES = [
  "utility-compress",
  "utility-resize",
  "utility-convert",
  "utility-pdf-merge",
  "utility-pdf-split",
  "utility-pdf-info",
  "utility-img-to-pdf",
  "utility-qr",
  "utility-signature"
] as const;

export function isUtilityActionType(actionType: string | null | undefined): boolean {
  return !!actionType && (UTILITY_ACTION_TYPES as readonly string[]).includes(actionType);
}

export function isKnownDocTemplateId(templateId: string | null | undefined): boolean {
  return !!templateId && templateId in DOCUMENT_TEMPLATES;
}

const DEFAULT_DOC_TEMPLATE_ID = "written-application";

export interface HubRoute {
  module: ModuleId;
  docTemplateId: string;
  utilityTool: string | null;
}

export function pathToModule(pathname: string): ModuleId {
  const clean = (pathname.toLowerCase().replace(/\/+$/, "") || "/studio-hub").replace(/^\/online-tools$/, "/tools");
  const match = (Object.entries(MODULE_PATHS) as [ModuleId, string][]).find(
    ([, path]) => path === clean
  );
  return match ? match[0] : "home";
}

export function moduleToPath(mod: ModuleId): string {
  return MODULE_PATHS[mod] || "/studio-hub";
}

/** Resolve a tool entry to the route it must open; null when it cannot open. */
export function toolToRoute(tool: ToolItem): HubRoute | null {
  if (tool.actionType === "module" && tool.targetModule) {
    return { module: tool.targetModule, docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  if (tool.actionType === "doc-generator" && isKnownDocTemplateId(tool.docTemplateId)) {
    return { module: "doc-generator", docTemplateId: tool.docTemplateId!, utilityTool: null };
  }
  if (isUtilityActionType(tool.actionType)) {
    return { module: "tools", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: tool.actionType };
  }
  return null;
}

export function parseHubLocation(pathname: string, search: string, hash = ""): HubRoute {
  const cleanHash = String(hash || "").replace(/^#/, "").toLowerCase();
  if (cleanHash === "online-tools" || cleanHash === "tools") {
    return { module: "tools", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  if (cleanHash === "application-portals" || cleanHash === "portals") {
    return { module: "home", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  const params = new URLSearchParams(search || "");
  const toolId = params.get("tool");
  // Legacy redirect: আইডি কার্ড প্রিন্ট merged into NID scanner
  // (2026-12-21) — old ?tool=/ ?template= links land on the scanner.
  if (params.get("template") === "a4-print-note") {
    return { module: "a4-print-copy", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  if (toolId === "id-card-print" || params.get("template") === "id-card-sheet") {
    return { module: "nid-scanner", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  if (toolId) {
    const tool = TOOL_ITEMS.find((t) => t.id === toolId);
    const route = tool ? toolToRoute(tool) : null;
    if (route) return route;
  }
  const mod = pathToModule(pathname);
  const templateParam = params.get("template");
  const utilityParam = params.get("utility");
  return {
    module: mod,
    docTemplateId: isKnownDocTemplateId(templateParam) ? templateParam! : DEFAULT_DOC_TEMPLATE_ID,
    utilityTool: mod === "tools" && isUtilityActionType(utilityParam) ? utilityParam : null
  };
}

function routeToUrl(route: HubRoute): string {
  if (route.module === "doc-generator") {
    return `/doc-generator?template=${encodeURIComponent(route.docTemplateId)}`;
  }
  if (route.module === "tools" && route.utilityTool) {
    return `/tools?utility=${encodeURIComponent(route.utilityTool)}`;
  }
  return moduleToPath(route.module);
}

function pushHubUrl(url: string) {
  if (typeof window === "undefined") return;
  if (`${window.location.pathname}${window.location.search}` !== url) {
    window.history.pushState({}, "", url);
  }
}

function initialRoute(): HubRoute {
  if (typeof window === "undefined") {
    return { module: "home", docTemplateId: DEFAULT_DOC_TEMPLATE_ID, utilityTool: null };
  }
  return parseHubLocation(window.location.pathname, window.location.search, window.location.hash);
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
  /** Single entry point for opening any TOOL_ITEMS entry (home, tools, search). */
  openTool: (tool: ToolItem) => void;
  openDocTemplate: (templateId: string) => void;
  openUtilityTool: (toolAction: string | null) => void;
  /** Re-read module/template/utility from the URL (browser back/forward). */
  syncFromLocation: () => void;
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

const BOOT_ROUTE = initialRoute();

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  activeModule: BOOT_ROUTE.module,
  activeDocTemplateId: BOOT_ROUTE.docTemplateId,
  activeUtilityTool: BOOT_ROUTE.utilityTool,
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
    const moduleChanged = get().activeModule !== mod;
    // Navigating anywhere closes any open utility modal and clears the
    // command-opener search, so a stale modal/query never reappears later.
    set({ activeModule: mod, activeUtilityTool: null, commandOpenerOpen: false, globalSearch: "" });
    if (pushHistory) {
      pushHubUrl(
        routeToUrl({ module: mod, docTemplateId: get().activeDocTemplateId, utilityTool: null })
      );
    }
    if (moduleChanged && typeof window !== "undefined") window.scrollTo(0, 0);
  },

  openTool: (tool) => {
    get().recordRecentTool(tool.id);
    if (tool.actionType === "external" && tool.externalUrl) {
      if (typeof window !== "undefined") window.open(tool.externalUrl, "_blank", "noopener,noreferrer");
      return;
    }
    const route = toolToRoute(tool);
    if (!route) {
      // Misconfigured entry (missing target/template): land on the tools
      // list instead of a blank utility modal.
      get().setActiveModule("tools");
      return;
    }
    if (route.module === "doc-generator") {
      get().openDocTemplate(route.docTemplateId);
    } else if (route.utilityTool) {
      get().openUtilityTool(route.utilityTool);
    } else {
      get().setActiveModule(route.module);
    }
  },

  openDocTemplate: (templateId) => {
    if (templateId === "id-card-sheet") {
      get().setActiveModule("nid-scanner");
      return;
    }
    const safeId = isKnownDocTemplateId(templateId) ? templateId : DEFAULT_DOC_TEMPLATE_ID;
    const moduleChanged = get().activeModule !== "doc-generator";
    set({
      activeDocTemplateId: safeId,
      activeModule: "doc-generator",
      activeUtilityTool: null,
      commandOpenerOpen: false,
      globalSearch: ""
    });
    pushHubUrl(routeToUrl({ module: "doc-generator", docTemplateId: safeId, utilityTool: null }));
    if (moduleChanged && typeof window !== "undefined") window.scrollTo(0, 0);
  },

  openUtilityTool: (toolAction) => {
    if (!toolAction) {
      set({ activeUtilityTool: null });
      // Reflect the closed modal in the URL so refresh/back stay consistent.
      if (get().activeModule === "tools") pushHubUrl("/tools");
      return;
    }
    if (!isUtilityActionType(toolAction)) {
      // e.g. a "module"/"doc-generator" action leaking into the utility
      // branch would render an empty modal — go to the tools list instead.
      get().setActiveModule("tools");
      return;
    }
    const moduleChanged = get().activeModule !== "tools";
    set({
      activeUtilityTool: toolAction,
      activeModule: "tools",
      commandOpenerOpen: false,
      globalSearch: ""
    });
    pushHubUrl(
      routeToUrl({ module: "tools", docTemplateId: get().activeDocTemplateId, utilityTool: toolAction })
    );
    if (moduleChanged && typeof window !== "undefined") window.scrollTo(0, 0);
  },

  syncFromLocation: () => {
    if (typeof window === "undefined") return;
    const route = parseHubLocation(window.location.pathname, window.location.search, window.location.hash);
    set({
      activeModule: route.module,
      activeDocTemplateId: route.docTemplateId,
      activeUtilityTool: route.utilityTool,
      commandOpenerOpen: false
    });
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
