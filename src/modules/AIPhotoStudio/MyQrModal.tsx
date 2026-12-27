import { useCallback, useEffect, useRef, useState } from "react";
import { CheckSquare, Copy, Download, FileDown, Loader2, Square, Trash2, X } from "lucide-react";
import QRCode from "qrcode";
import {
  PHOTO_FORMAT_OPTIONS, PHOTO_QUALITY_OPTIONS, HIGH_QUALITY,
  downloadImageAsFormat, type PhotoDownloadFormat
} from "@/services/photoDownload";

export interface MyQrPhoto {
  id: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: number;
  deleteAt: number;
  url: string;
}

interface SessionView {
  id: string;
  version?: string;
  token?: string;
  uploadPath?: string;
  createdAt: number;
  ttlMinutes?: number;
  unlimited?: boolean;
  expiresAt: number | null;
  closedAt: number | null;
  open: boolean;
  maxPhotos: number;
  photos: MyQrPhoto[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  onTakeToCanvas: (photo: MyQrPhoto) => Promise<void>;
  pushToast: (type: "success" | "error" | "warning" | "info", message: string) => void;
}

// Round 6 transport: in-app fetch from the embedded hub iframe hung
// past every deadline live, while direct GET navigation answered in
// ~1s. Script-tag (JSONP-style) loading behaves like navigation /
// static script loading, so it is now the FIRST transport for session
// create and polling; plain fetch GET and text/plain POST remain as
// fallbacks. The server strictly validates the callback name.
let jsonpCounter = 0;
function jsonpRequest<T>(url: string, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    jsonpCounter += 1;
    const callbackName = `__sbhMyQrCb${Date.now().toString(36)}_${jsonpCounter}`;
    const win = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    let settled = false;
    const cleanup = () => {
      // Leave a no-op behind briefly so a late script execution
      // cannot throw a ReferenceError into the page.
      win[callbackName] = () => {};
      setTimeout(() => { delete win[callbackName]; }, 30000);
      script.remove();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error("jsonp-timeout");
      err.name = "TimeoutError";
      reject(err);
    }, timeoutMs);
    win[callbackName] = (data: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      const err = new Error("jsonp-load-failed");
      err.name = "JsonpError";
      reject(err);
    };
    script.async = true;
    script.src = `${url}${url.includes("?") ? "&" : "?"}callback=${callbackName}&t=${Date.now()}`;
    document.head.appendChild(script);
  });
}

// Img-beacon fallback for close/delete when fetch hangs. The server
// checks owner cookie + session token + CSRF guard and answers a GIF.
function beaconRequest(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    img.onload = () => { clearTimeout(timer); done(true); };
    img.onerror = () => { clearTimeout(timer); done(false); };
    img.src = `${url}${url.includes("?") ? "&" : "?"}_=${Date.now()}`;
  });
}

// Copy-link fix (myqr-copyfix-20261224): navigator.clipboard alone
// fails inside the embedded AI Studio iframe (clipboard-write
// permission policy / non-secure context), so the button appeared
// dead. Robust path: (1) select the visible readonly link input and
// document.execCommand("copy") synchronously inside the click
// gesture, (2) navigator.clipboard.writeText with a deadline,
// (3) temporary textarea + execCommand. Returns true only when a
// path actually copied.
async function copyTextRobust(text: string, input?: HTMLInputElement | null): Promise<boolean> {
  if (!text) return false;
  try {
    if (input) {
      input.focus();
      input.select();
      input.setSelectionRange(0, text.length);
      if (document.execCommand("copy")) return true;
    }
  } catch { /* fall through */ }
  try {
    if (navigator.clipboard?.writeText) {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => setTimeout(() => reject(new Error("clipboard-timeout")), 2000))
      ]);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function bnNum(n: number): string {
  return String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
}

function timeAgo(ts: number): string {
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 60) return `${bnNum(sec)} সে. আগে`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${bnNum(min)} মি. আগে`;
  return `${bnNum(Math.floor(min / 60))} ঘণ্টা আগে`;
}

export default function MyQrModal({ open, onClose, onTakeToCanvas, pushToast }: Props) {
  const [session, setSession] = useState<SessionView | null>(null);
  const [uploadUrl, setUploadUrl] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Round 5: stage text so any hang names where it stuck; QR image
  // loads independently from the session (server-rendered PNG).
  const [stage, setStage] = useState("");
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [qrState, setQrState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [qrError, setQrError] = useState("");
  const sessionIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const generationRef = useRef(0);
  const qrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qrFallbackRef = useRef<((url: string) => Promise<void>) | null>(null);
  const qrArmRef = useRef<((url: string) => void) | null>(null);
  const pollBusyRef = useRef(false);
  const deletedIdsRef = useRef<Set<string>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  // All-time by default (owner request): 0 = unlimited, else minutes.
  const [ttlMinutes, setTtlMinutes] = useState(0);
  const ttlRef = useRef(0);
  const [dlFormat, setDlFormat] = useState<PhotoDownloadFormat>("original");
  const [dlQuality, setDlQuality] = useState(HIGH_QUALITY);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const createSession = useCallback(async () => {
    if (busyRef.current) return; // effect re-entry guard
    const gen = ++generationRef.current;
    const stale = () => gen !== generationRef.current;
    busyRef.current = true;
    sessionIdRef.current = null; // never poll the previous session
    setBusy(true);
    setCopied(false);
    setError("");
    setQrError("");
    setQrState("idle");
    setQrSrc(null);
    setQrDataUrl(null);
    setStage("সার্ভারে সেশন তৈরি হচ্ছে…");
    if (qrTimerRef.current) clearTimeout(qrTimerRef.current);
    // Round 5 root-cause fix: previously the attempt deadlines covered
    // only fetch+res.json; afterwards `await QRCode.toDataURL(...)`
    // ran with NO deadline and setSession only happened after it, so
    // a stalled client-side QR render (or blocked main thread) left
    // an infinite "QR কোড তৈরি হচ্ছে…" spinner with no error (live
    // 2026-12-21). Now: (1) an overall deadline covers the whole
    // session flow, (2) setSession runs the moment session data
    // returns so countdown/copy-link work immediately, (3) the QR is
    // a server-rendered PNG loaded via <img> with its own deadline,
    // client QRCode.toDataURL only as a deadline-bounded fallback,
    // (4) stage text always shows where it is, errors name the stage.
    // Requests stay SIMPLE (plain GET, then text/plain POST): custom
    // headers / JSON content type hung through the AI Studio applet
    // proxy while plain GET answered (live evidence 2026-12-21).
    const validateSession = (data: SessionView & { uploadPath?: string; error?: string; version?: string }) => {
      if (data.error) {
        const err = new Error(data.error) as Error & { status?: number; version?: string };
        err.name = "HttpError";
        err.status = 403;
        err.version = typeof data.version === "string" ? data.version : undefined;
        throw err;
      }
      if (!data.id || !data.uploadPath) throw new Error("সার্ভার থেকে সেশনের তথ্য পাওয়া যায়নি। আবার চেষ্টা করুন।");
      return data as SessionView & { uploadPath: string };
    };
    // Same id across jsonp/get/post retries: server returns the first
    // session instead of orphaning it when a response times out.
    const crid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const attempt = async (kind: "jsonp" | "get" | "post"): Promise<SessionView & { uploadPath: string }> => {
      if (kind === "jsonp") {
        const data = await jsonpRequest<SessionView & { uploadPath?: string; error?: string; version?: string }>(
          `/api/hub/myqr/session/new?ttl=${ttlRef.current}&crid=${crid}`,
          5000
        );
        return validateSession(data);
      }
      const TIMEOUT_MS = 4000;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          try { controller.abort(); } catch {}
          const err = new Error("timeout");
          err.name = "TimeoutError";
          reject(err);
        }, TIMEOUT_MS);
      });
      try {
        const work = (async () => {
          const res = kind === "get"
            ? await fetch(`/api/hub/myqr/session/new?ttl=${ttlRef.current}&crid=${crid}&t=${Date.now()}`, {
                credentials: "same-origin",
                signal: controller.signal
              })
            : await fetch("/api/hub/myqr/session", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "text/plain" },
                body: JSON.stringify({ ttl: ttlRef.current, crid }),
                signal: controller.signal
              });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const err = new Error(data.error || "সেশন তৈরি করা যায়নি।") as Error & { status?: number; version?: string };
            err.name = "HttpError";
            err.status = res.status;
            err.version = typeof data.version === "string" ? data.version : undefined;
            throw err;
          }
          return validateSession(data);
        })();
        return await Promise.race([work, deadline]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const pingVersion = async (): Promise<string> => {
      try {
        const data = await jsonpRequest<{ ok?: boolean; version?: string }>("/api/hub/myqr/ping", 2500);
        if (data.ok && typeof data.version === "string") return data.version;
      } catch {}
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 3000);
        try {
          const res = await fetch(`/api/hub/myqr/ping?t=${Date.now()}`, {
            credentials: "same-origin",
            signal: controller.signal
          });
          const data = await res.json().catch(() => ({}));
          return res.ok && typeof data.version === "string" ? data.version : "";
        } finally {
          clearTimeout(timer);
        }
      } catch {
        return "";
      }
    };
    const fallbackClientQr = async (url: string) => {
      // Deadline-bounded client-side QR, only if the server PNG fails.
      try {
        const qr = await Promise.race([
          QRCode.toDataURL(url, { width: 640, margin: 2 }),
          new Promise<never>((_resolve, reject) =>
            setTimeout(() => reject(new Error("qr-timeout")), 4000))
        ]);
        if (stale()) return;
        setQrDataUrl(qr);
        setQrState("ready");
        setStage("");
      } catch {
        if (stale()) return;
        setQrState("error");
        setQrError("QR কোড তৈরি করা যায়নি (ধাপ: QR কোড তৈরি)। লিংক কপি করে পাঠাতে পারেন, অথবা আবার চেষ্টা করুন।");
      }
    };
    const armQrDeadline = (url: string) => {
      if (qrTimerRef.current) clearTimeout(qrTimerRef.current);
      qrTimerRef.current = setTimeout(() => { void fallbackClientQr(url); }, 8000);
    };
    qrFallbackRef.current = fallbackClientQr;
    qrArmRef.current = armQrDeadline;
    // Interval watchdog: even if individual setTimeout callbacks are
    // throttled or lost in the embedded iframe, an elapsed-time check
    // every 500ms forces the error state by ~15s worst case.
    let acquireSettled = false;
    const acquireStartedAt = Date.now();
    const watchdog = setInterval(() => {
      if (acquireSettled || stale()) return;
      if (Date.now() - acquireStartedAt < 14500) return;
      acquireSettled = true;
      clearInterval(watchdog);
      generationRef.current += 1; // late transport success is ignored
      busyRef.current = false;
      const msg = "সার্ভার সাড়া দিচ্ছে না (সময় শেষ)। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন। (ধাপ: সার্ভারে সেশন তৈরি)";
      setBusy(false);
      setError(msg);
      setStage("");
      pushToast("error", msg);
    }, 500);
    try {
      const acquire = (async () => {
        const retryable = (err: unknown) => {
          const e = err as Error & { status?: number };
          return e.name === "TimeoutError" || e.name === "AbortError" ||
            e.name === "TypeError" || e.name === "JsonpError" ||
            (e.name === "HttpError" && (e.status || 0) >= 500);
        };
        try {
          return await attempt("jsonp");
        } catch (firstErr) {
          if (!retryable(firstErr)) throw firstErr;
          if (!stale()) setStage("সার্ভারে সেশন তৈরি হচ্ছে… (দ্বিতীয় চেষ্টা)");
          try {
            return await attempt("get");
          } catch (secondErr) {
            if (!retryable(secondErr)) throw secondErr;
            if (!stale()) setStage("সার্ভারে সেশন তৈরি হচ্ছে… (তৃতীয় চেষ্টা)");
            return attempt("post");
          }
        }
      })();
      // Overall deadline for the whole session-acquire flow.
      const data = await Promise.race([
        acquire,
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => {
            const err = new Error("overall-timeout");
            err.name = "TimeoutError";
            reject(err);
          }, 14000))
      ]);
      acquireSettled = true;
      clearInterval(watchdog);
      if (stale()) return;
      const url = `${window.location.origin}${data.uploadPath}`;
      // Session is usable NOW — countdown and copy-link do not wait
      // for the QR image.
      sessionIdRef.current = data.id;
      deletedIdsRef.current = new Set();
      setSession(data);
      setSelected(new Set());
      setUploadUrl(url);
      setStage("QR কোড তৈরি হচ্ছে…");
      setQrState("loading");
      setQrSrc(data.token
        ? `/api/hub/myqr/session/${data.id}/qr?t=${encodeURIComponent(data.token)}`
        : null);
      if (data.token) armQrDeadline(url);
      else void fallbackClientQr(url);
    } catch (err) {
      acquireSettled = true;
      clearInterval(watchdog);
      if (stale()) return;
      const e = err as Error & { status?: number; version?: string };
      let msg = e.name === "TimeoutError" || e.name === "AbortError"
        ? "সার্ভার সাড়া দিচ্ছে না (সময় শেষ)। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।"
        : e.name === "HttpError"
          ? `${e.message} (সার্ভার এরর ${bnNum(e.status || 0)})`
          : e.name === "TypeError"
            ? "নেটওয়ার্কে সমস্যা হচ্ছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।"
            : e.message || "সেশন তৈরি করা যায়নি।";
      msg = `${msg} (ধাপ: সার্ভারে সেশন তৈরি)`;
      const version = e.version || (await pingVersion());
      if (stale()) return;
      if (version) msg = `${msg} (সার্ভার সংস্করণ: ${version})`;
      setError(msg);
      setStage("");
      pushToast("error", msg);
    } finally {
      if (!stale()) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [pushToast]);

  // Create a fresh session each time the modal opens.
  useEffect(() => {
    if (open) void createSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Countdown ticker.
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);

  // Poll for received photos while open: JSONP script transport
  // first (round 6), plain fetch as fallback.
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {
      const id = sessionIdRef.current;
      if (!id || pollBusyRef.current) return;
      pollBusyRef.current = true;
      const apply = (data: SessionView | null) => {
        if (data && data.id && data.id === sessionIdRef.current) {
          // An in-flight poll from before a delete must not resurrect it.
          const filtered = { ...data, photos: (data.photos || []).filter((ph) => !deletedIdsRef.current.has(ph.id)) };
          setSession((prev) => (prev ? { ...filtered, token: prev.token, uploadPath: prev.uploadPath } : filtered));
        }
      };
      void jsonpRequest<SessionView>(`/api/hub/myqr/session/${id}`, 2500)
        .then(apply)
        .catch(() => {
          // Deadline: a hung fetch must not wedge pollBusy forever.
          const controller = new AbortController();
          const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 4000);
          return fetch(`/api/hub/myqr/session/${id}`, { credentials: "same-origin", signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then(apply)
            .catch(() => {})
            .finally(() => clearTimeout(timer));
        })
        .finally(() => { pollBusyRef.current = false; });
    }, 3000);
    return () => clearInterval(t);
  }, [open]);

  if (!open) return null;

  const unlimited = Boolean(session && (session.unlimited || !session.expiresAt));
  const remainingSec = session?.expiresAt ? Math.max(0, Math.round((session.expiresAt - now) / 1000)) : 0;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const ss = String(remainingSec % 60).padStart(2, "0");
  const photos = session?.photos || [];
  const sessionOpen = Boolean(session?.open) && (unlimited || remainingSec > 0);

  const closeSession = async () => {
    generationRef.current += 1;
    busyRef.current = false;
    if (qrTimerRef.current) clearTimeout(qrTimerRef.current);
    if (session) {
      const closed = await Promise.race([
        fetch(`/api/hub/myqr/session/${session.id}/close`, {
          method: "POST",
          credentials: "same-origin"
        }).then((r) => r.ok).catch(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000))
      ]);
      if (!closed && session.token) {
        await beaconRequest(
          `/api/hub/myqr/session/${session.id}/close-beacon?t=${encodeURIComponent(session.token)}`,
          3000
        );
      }
    }
    onClose();
  };

  const copyLink = async () => {
    if (!uploadUrl) {
      pushToast("warning", "লিংক এখনো তৈরি হয়নি। একটু অপেক্ষা করে আবার চেষ্টা করুন।");
      return;
    }
    const ok = await copyTextRobust(uploadUrl, linkInputRef.current);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 3000);
      pushToast("success", "আপলোড লিংক কপি হয়েছে।");
    } else {
      // Leave the link selected so Ctrl+C / long-press copy works.
      try {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      } catch { /* noop */ }
      pushToast("error", "লিংক অটো-কপি করা যায়নি। লিংকটি সিলেক্ট করা আছে — Ctrl+C চাপুন অথবা QR কোডটি স্ক্যান করতে বলুন।");
    }
  };

  const fetchQrPngBlob = async (): Promise<Blob | null> => {
    if (qrDataUrl) {
      const res = await fetch(qrDataUrl);
      return res.blob();
    }
    if (!qrSrc) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => { try { controller.abort(); } catch {} }, 8000);
    try {
      const res = await fetch(qrSrc, { credentials: "same-origin", signal: controller.signal });
      if (!res.ok) return null;
      return await res.blob();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const downloadQrImage = async () => {
    const blob = await fetchQrPngBlob();
    if (!blob) {
      pushToast("error", "QR Image ডাউনলোড করা যায়নি। আবার চেষ্টা করুন।");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "my-qr-upload.png";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadQrPdf = async () => {
    try {
      const blob = await fetchQrPngBlob();
      if (!blob) throw new Error("no-qr");
      const pngDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("read-failed"));
        reader.readAsDataURL(blob);
      });
      const { PDFDocument } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const page = pdf.addPage([420, 560]);
      const png = await pdf.embedPng(pngDataUrl);
      page.drawImage(png, { x: 60, y: 200, width: 300, height: 300 });
      page.drawText("Scan to send photos / ছবি পাঠাতে স্ক্যান করুন", { x: 70, y: 150, size: 13 });
      page.drawText(uploadUrl, { x: 40, y: 125, size: 9 });
      const bytes = await pdf.save();
      const pdfBlob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "my-qr-upload.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      pushToast("error", "QR PDF তৈরি করা যায়নি। QR Image ডাউনলোড করুন।");
    }
  };

  const retryQr = () => {
    if (!session?.token) {
      void createSession();
      return;
    }
    setQrError("");
    setQrDataUrl(null);
    setStage("QR কোড তৈরি হচ্ছে…");
    setQrState("loading");
    setQrSrc(`/api/hub/myqr/session/${session.id}/qr?t=${encodeURIComponent(session.token)}&r=${Date.now()}`);
    qrArmRef.current?.(uploadUrl);
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const deletePhoto = async (photo: MyQrPhoto) => {
    if (!session || deletingIds.has(photo.id)) return;
    const sessionId = session.id;
    setDeletingIds((prev) => new Set(prev).add(photo.id));
    const confirmDeleted = (data?: SessionView) => {
      deletedIdsRef.current.add(photo.id);
      setSession((prev) => {
        if (!prev || prev.id !== sessionId) return prev;
        const base = data && data.id === sessionId ? { ...data, token: prev.token, uploadPath: prev.uploadPath } : prev;
        return { ...base, photos: (base.photos || []).filter((ph) => ph.id !== photo.id) };
      });
      setSelected((prev) => { const next = new Set(prev); next.delete(photo.id); return next; });
      pushToast("success", "ছবিটি মুছে ফেলা হয়েছে।");
    };
    const retryPersist = () => {
      if (!session.token) return;
      const token = session.token;
      [3000, 10000, 30000].forEach((delay) => {
        setTimeout(() => {
          void jsonpRequest(`/api/hub/myqr/session/${sessionId}/photos/${photo.id}/delete-jsonp?t=${encodeURIComponent(token)}`, 6000).catch(() =>
            beaconRequest(`/api/hub/myqr/session/${sessionId}/photos/${photo.id}/delete-beacon?t=${encodeURIComponent(token)}`, 4000));
        }, delay);
      });
    };
    try {
      // Primary: JSONP script-tag delete (proven transport). DELETE
      // fetch hung through the proxy and the grid silently stayed.
      if (session.token) {
        try {
          const data = await jsonpRequest<SessionView & { error?: string; httpStatus?: number; deletedPhotoId?: string; persistPending?: boolean; code?: string }>(
            `/api/hub/myqr/session/${sessionId}/photos/${photo.id}/delete-jsonp?t=${encodeURIComponent(session.token)}`,
            6000
          );
          if (data.persistPending || data.code === "MYQR_PERSIST_PENDING") {
            // Firestore quota / shared-store miss: owner-confirmed
            // local tombstone removes it now, persist retries behind.
            confirmDeleted(data.id ? data : undefined);
            retryPersist();
            return;
          }
          if (data.error || (data.httpStatus && data.httpStatus >= 400)) {
            // Session/photo not found under quota is not a real
            // failure for a photo the owner is looking at: tombstone
            // locally + retry. Exact error only for other failures.
            if (/সেশন পাওয়া যায়নি|ছবিটি পাওয়া যায়নি|সংরক্ষণ করা যায়নি|কোটা|quota/i.test(data.error || "")) {
              confirmDeleted();
              retryPersist();
              return;
            }
            throw new Error(data.error || "ছবি মোছা যায়নি। আবার চেষ্টা করুন।");
          }
          if ((data.photos || []).some((ph) => ph.id === photo.id)) {
            throw new Error("ছবি মোছা যায়নি। আবার চেষ্টা করুন।");
          }
          confirmDeleted(data);
          return;
        } catch (err) {
          const msg = (err as Error).message || "";
          if (/সেশন পাওয়া যায়নি|ছবিটি পাওয়া যায়নি|সংরক্ষণ করা যায়নি|কোটা|quota/i.test(msg)) {
            confirmDeleted();
            retryPersist();
            return;
          }
          // Exact server Bengali errors are final; transport errors fall through.
          if (/[\u0980-\u09FF]/.test(msg)) throw err;
        }
        const ok = await beaconRequest(
          `/api/hub/myqr/session/${sessionId}/photos/${photo.id}/delete-beacon?t=${encodeURIComponent(session.token)}`,
          4000
        );
        if (ok) { confirmDeleted(); return; }
        // Owner confirmed delete in local UI: tombstone + retry
        // instead of leaving the photo with a connection error.
        confirmDeleted();
        retryPersist();
        return;
      }
      throw new Error("ছবি মোছা যায়নি। সংযোগ সমস্যা, আবার চেষ্টা করুন।");
    } catch (err) {
      pushToast("error", (err as Error).message || "ছবি মোছা যায়নি। আবার চেষ্টা করুন।");
    } finally {
      setDeletingIds((prev) => { const next = new Set(prev); next.delete(photo.id); return next; });
    }
  };
  const downloadPhoto = async (photo: MyQrPhoto) => {
    if (downloadingId) return;
    setDownloadingId(photo.id);
    try {
      const result = await downloadImageAsFormat(photo.url, photo.filename, dlFormat, dlQuality);
      if (result.mode === "fallback") {
        pushToast("warning", "আসল ফাইল সরাসরি আসেনি, তাই ছবিটি আসল সাইজে সর্বোচ্চ কোয়ালিটিতে ডাউনলোড হয়েছে।");
      } else {
        pushToast("success", "ছবিটি হাই কোয়ালিটিতে ডাউনলোড হয়েছে।");
      }
    } catch (err) {
      pushToast("error", (err as Error).message || "ডাউনলোড করা যায়নি। আবার চেষ্টা করুন।");
    } finally {
      setDownloadingId(null);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="My QR">
      <div className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#263445] bg-[#111827] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#263445] px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-[#f8fafc]">My QR — মোবাইল থেকে সরাসরি ছবি নিন</h2>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              সেশন চালু থাকা অবস্থায় কাস্টমার ছবি পাঠাতে পারবেন — ডিফল্ট সবসময় চালু (সময়সীমা নেই)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`rounded-full border px-3 py-1 text-sm font-bold tabular-nums ${sessionOpen ? "border-[#10b981]/50 text-[#10b981]" : "border-[#ef4444]/50 text-[#fca5a5]"}`}>
              {session ? (unlimited ? "∞ সবসময় চালু" : `${mm}:${ss}`) : "--:--"}
            </span>
            <button type="button" onClick={() => void closeSession()} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#263445] text-[#cbd5e1] hover:border-[#ef4444]/60" title="সেশন বন্ধ করুন">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-5">
          <div className="md:col-span-2">
            <div className="relative flex min-h-[280px] items-center justify-center rounded-2xl border border-[#263445] bg-[#0b1117] p-4">
              {qrSrc && qrState !== "error" && (
                <img
                  src={qrDataUrl || qrSrc}
                  alt="আপলোড QR কোড"
                  className={qrState === "ready"
                    ? "w-full max-w-[280px] rounded-xl bg-white p-2"
                    : "pointer-events-none absolute h-px w-px opacity-0"}
                  onLoad={() => {
                    if (qrTimerRef.current) clearTimeout(qrTimerRef.current);
                    setQrState("ready");
                    setStage("");
                  }}
                  onError={() => { void qrFallbackRef.current?.(uploadUrl); }}
                />
              )}
              {!qrSrc && qrDataUrl && qrState === "ready" && (
                <img src={qrDataUrl} alt="আপলোড QR কোড" className="w-full max-w-[280px] rounded-xl bg-white p-2" />
              )}
              {error && !session ? (
                <div className="px-4 text-center">
                  <p className="text-sm font-semibold text-[#fca5a5]">{error}</p>
                  <button type="button" onClick={() => void createSession()} className="mt-3 rounded-lg bg-[#10b981] px-4 py-2 text-sm font-semibold text-[#06281c]">
                    আবার চেষ্টা করুন
                  </button>
                </div>
              ) : qrState === "error" ? (
                <div className="px-4 text-center">
                  <p className="text-sm font-semibold text-[#fca5a5]">{qrError}</p>
                  <button type="button" onClick={retryQr} className="mt-3 rounded-lg bg-[#10b981] px-4 py-2 text-sm font-semibold text-[#06281c]">
                    আবার চেষ্টা করুন
                  </button>
                </div>
              ) : qrState !== "ready" ? (
                <div className="px-4 text-center">
                  <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#10b981]" />
                  <p className="mt-3 text-xs text-[#94a3b8]">{stage || "QR কোড তৈরি হচ্ছে…"}</p>
                </div>
              ) : null}
            </div>
            <label className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2 text-xs text-[#cbd5e1]">
              <span>QR টাইমার</span>
              <select
                value={ttlMinutes}
                onChange={(e) => { const v = Number(e.target.value); setTtlMinutes(v); ttlRef.current = v; void createSession(); }}
                className="rounded border border-[#263445] bg-[#111827] px-2 py-1 text-xs text-[#f8fafc]"
              >
                <option value={0}>সবসময় চালু (সময়সীমা নেই)</option>
                <option value={5}>৫ মিনিট</option>
                <option value={15}>১৫ মিনিট</option>
                <option value={60}>৬০ মিনিট</option>
              </select>
            </label>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#f59e0b]">
              নিরাপত্তা: সবসময় চালু থাকলে লিংক যার কাছে থাকবে সে ছবি পাঠাতে পারবে — কাজ শেষে সেশন বন্ধ করুন।
            </p>
            <input
              ref={linkInputRef}
              type="text"
              readOnly
              dir="ltr"
              value={uploadUrl}
              placeholder="লিংক তৈরি হচ্ছে…"
              aria-label="আপলোড লিংক"
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
              className="mt-3 w-full truncate rounded-lg border border-[#263445] bg-[#0b1117] px-3 py-2 text-left text-xs text-[#cbd5e1] outline-none focus:border-[#10b981]/70"
            />
            <button type="button" disabled={!uploadUrl} onClick={() => void copyLink()} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#06281c] disabled:opacity-50">
              <Copy className="h-4 w-4" /> {copied ? "কপি হয়েছে ✓" : "লিংক কপি করুন"}
            </button>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" disabled={qrState !== "ready"} onClick={() => void downloadQrImage()} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50">
                <Download className="h-3.5 w-3.5" /> QR Image
              </button>
              <button type="button" disabled={qrState !== "ready"} onClick={() => void downloadQrPdf()} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50">
                <FileDown className="h-3.5 w-3.5" /> QR PDF
              </button>
            </div>
            {!sessionOpen && session && (
              <button type="button" onClick={() => void createSession()} className="mt-2 w-full rounded-lg border border-[#10b981]/50 bg-[#10b981]/15 py-2.5 text-sm font-semibold text-[#10b981]">
                নতুন সেশন শুরু করুন
              </button>
            )}
            <ul className="mt-3 space-y-1.5 rounded-xl border border-[#263445] bg-[#0b1117] p-3 text-[11px] leading-relaxed text-[#94a3b8]">
              <li>• কাস্টমার একবারে সর্বোচ্চ ১০টি ছবি পাঠাতে পারবেন (প্রতিটি ২ MB)।</li>
              <li>• সার্ভারে সর্বোচ্চ ১০টি ছবি থাকবে ও ১২ ঘণ্টা পর অটো ডিলিট হবে।</li>
              <li>• টাইমার শেষ হলে বা সেশন বন্ধ করলে আপলোড বন্ধ হয়ে যাবে; সবসময় চালু থাকলে নিজে বন্ধ করতে হবে।</li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#f8fafc]">
                প্রাপ্ত ছবি ({bnNum(photos.length)}/{bnNum(session?.maxPhotos || 10)})
              </h3>
              <button
                type="button"
                disabled={!photos.length}
                onClick={() => setSelected(selected.size === photos.length ? new Set() : new Set(photos.map((p) => p.id)))}
                className="rounded-lg border border-[#263445] bg-[#17212d] px-3 py-1.5 text-xs text-[#cbd5e1] disabled:opacity-50"
              >
                সব সিলেক্ট
              </button>
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#263445] bg-[#17212d] px-3 py-2 text-xs text-[#cbd5e1]">
              <span>ডাউনলোড ফরম্যাট</span>
              <select value={dlFormat} onChange={(e) => setDlFormat(e.target.value as PhotoDownloadFormat)} className="rounded border border-[#263445] bg-[#111827] px-2 py-1 text-xs text-[#f8fafc]">
                {PHOTO_FORMAT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <span>কোয়ালিটি</span>
              <select value={dlQuality} onChange={(e) => setDlQuality(Number(e.target.value))} className="rounded border border-[#263445] bg-[#111827] px-2 py-1 text-xs text-[#f8fafc]">
                {PHOTO_QUALITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <span className="text-[11px] text-[#64748b]">ডাউনলোডে ছবি ছোট করা হয় না</span>
            </div>
            {photos.length === 0 ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#263445] bg-[#0b1117] px-6 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-[#10b981]" />
                <p className="mt-3 text-sm text-[#94a3b8]">কাস্টমারের ছবির অপেক্ষা করা হচ্ছে…</p>
                <p className="mt-1 text-xs text-[#64748b]">QR স্ক্যান করে ছবি পাঠালেই এখানে দেখা যাবে।</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((photo) => (
                  <div key={photo.id} className={`overflow-hidden rounded-xl border bg-[#0b1117] ${selected.has(photo.id) ? "border-[#10b981]" : "border-[#263445]"}`}>
                    <div className="relative">
                      <img src={photo.url} alt={photo.filename} className="h-36 w-full object-cover" />
                      <button type="button" onClick={() => toggleSelect(photo.id)} className="absolute left-2 top-2 rounded-md bg-black/60 p-1 text-white" title="সিলেক্ট করুন">
                        {selected.has(photo.id) ? <CheckSquare className="h-4 w-4 text-[#10b981]" /> : <Square className="h-4 w-4" />}
                      </button>
                      <button type="button" disabled={deletingIds.has(photo.id)} onClick={() => void deletePhoto(photo)} className="absolute right-2 top-2 rounded-md bg-black/60 p-1 text-white hover:text-[#fca5a5] disabled:opacity-50" title="মুছে ফেলুন" aria-label="ছবি মুছে ফেলুন">
                        {deletingIds.has(photo.id) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      </button>
                      <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">{timeAgo(photo.createdAt)}</span>
                    </div>
                    <div className="flex">
                      <button
                        type="button"
                        onClick={() => void onTakeToCanvas(photo)}
                        className="flex-1 bg-[#10b981] py-2 text-xs font-semibold text-[#06281c] hover:bg-[#059669] hover:text-white"
                      >
                        ক্যানভাসে নিন
                      </button>
                      <button
                        type="button"
                        disabled={downloadingId === photo.id}
                        onClick={() => void downloadPhoto(photo)}
                        className="inline-flex items-center gap-1 bg-[#17212d] px-2.5 py-2 text-xs font-semibold text-[#f8fafc] disabled:opacity-50"
                        title="হাই কোয়ালিটিতে ডাউনলোড"
                      >
                        {downloadingId === photo.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                        ডাউনলোড
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
