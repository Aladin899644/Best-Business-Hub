import { useCallback, useEffect, useRef, useState } from "react";
import { CheckSquare, Copy, Download, FileDown, Loader2, Square, Trash2, X } from "lucide-react";
import QRCode from "qrcode";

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
  expiresAt: number;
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
  const sessionIdRef = useRef<string | null>(null);

  const createSession = useCallback(async () => {
    setBusy(true);
    setError("");
    // Each attempt has a hard deadline via Promise.race, independent of
    // AbortController (some proxies ignore abort signals or stall the
    // response). Only SIMPLE requests are sent — no custom headers, no
    // JSON content type: on the AI Studio deployment, in-app requests
    // carrying a custom requested-with header / application/json timed
    // out through the applet proxy while plain GET navigation to the
    // same API answered in ~1s (live evidence 2026-12-21). So a plain
    // GET session-create is tried first (closest to the known-working
    // navigation request), then a simple POST with a text/plain body
    // as fallback. CSRF is guarded server-side via Sec-Fetch-Site /
    // Origin / Referer. Errors name the failure kind + HTTP status,
    // and on final failure the modal pings /api/hub/myqr/ping so the
    // error text shows the live server version marker when reachable.
    const attempt = async (kind: "get" | "post"): Promise<SessionView & { uploadPath: string }> => {
      const TIMEOUT_MS = 6000;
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
            ? await fetch(`/api/hub/myqr/session/new?t=${Date.now()}`, {
                credentials: "same-origin",
                signal: controller.signal
              })
            : await fetch("/api/hub/myqr/session", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "text/plain" },
                body: "{}",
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
          if (!data.id || !data.uploadPath) throw new Error("সার্ভার থেকে সেশনের তথ্য পাওয়া যায়নি। আবার চেষ্টা করুন।");
          return data;
        })();
        return await Promise.race([work, deadline]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const pingVersion = async (): Promise<string> => {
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
    try {
      let data: SessionView & { uploadPath: string };
      try {
        data = await attempt("get");
      } catch (firstErr) {
        const e = firstErr as Error & { status?: number };
        const retryable = e.name === "TimeoutError" || e.name === "AbortError" ||
          e.name === "TypeError" || (e.name === "HttpError" && (e.status || 0) >= 500);
        if (!retryable) throw firstErr;
        data = await attempt("post");
      }
      const url = `${window.location.origin}${data.uploadPath}`;
      const qr = await QRCode.toDataURL(url, { width: 640, margin: 2 });
      sessionIdRef.current = data.id;
      setSession(data);
      setSelected(new Set());
      setUploadUrl(url);
      setQrDataUrl(qr);
    } catch (err) {
      const e = err as Error & { status?: number; version?: string };
      let msg = e.name === "TimeoutError" || e.name === "AbortError"
        ? "সার্ভার সাড়া দিচ্ছে না (সময় শেষ)। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।"
        : e.name === "HttpError"
          ? `${e.message} (সার্ভার এরর ${bnNum(e.status || 0)})`
          : e.name === "TypeError"
            ? "নেটওয়ার্কে সমস্যা হচ্ছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।"
            : e.message || "সেশন তৈরি করা যায়নি।";
      // Distinguish "server unreachable" from "create path broken":
      // if ping answers, name the live deployment version marker.
      const version = e.version || (await pingVersion());
      if (version) msg = `${msg} (সার্ভার সংস্করণ: ${version})`;
      setError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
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

  // Poll for received photos while open.
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {
      const id = sessionIdRef.current;
      if (!id) return;
      void fetch(`/api/hub/myqr/session/${id}`, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setSession((prev) => (prev ? { ...data, token: prev.token, uploadPath: prev.uploadPath } : data));
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, [open]);

  if (!open) return null;

  const remainingSec = session ? Math.max(0, Math.round((session.expiresAt - now) / 1000)) : 0;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const ss = String(remainingSec % 60).padStart(2, "0");
  const photos = session?.photos || [];
  const sessionOpen = Boolean(session?.open) && remainingSec > 0;

  const closeSession = async () => {
    if (session) {
      try {
        await fetch(`/api/hub/myqr/session/${session.id}/close`, {
          method: "POST",
          credentials: "same-origin"
        });
      } catch {}
    }
    onClose();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(uploadUrl);
      pushToast("success", "আপলোড লিংক কপি হয়েছে।");
    } catch {
      pushToast("warning", "লিংক কপি করা যায়নি। QR কোডটি স্ক্যান করতে বলুন।");
    }
  };

  const downloadQrImage = () => {
    if (!qrDataUrl) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = "my-qr-upload.png";
    a.click();
  };

  const downloadQrPdf = async () => {
    if (!qrDataUrl) return;
    try {
      const { PDFDocument } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const page = pdf.addPage([420, 560]);
      const png = await pdf.embedPng(qrDataUrl);
      page.drawImage(png, { x: 60, y: 200, width: 300, height: 300 });
      page.drawText("Scan to send photos / ছবি পাঠাতে স্ক্যান করুন", { x: 70, y: 150, size: 13 });
      page.drawText(uploadUrl, { x: 40, y: 125, size: 9 });
      const bytes = await pdf.save();
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "my-qr-upload.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      pushToast("error", "QR PDF তৈরি করা যায়নি। QR Image ডাউনলোড করুন।");
    }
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
    if (!session) return;
    try {
      const res = await fetch(`/api/hub/myqr/session/${session.id}/photos/${photo.id}`, {
        method: "DELETE",
        credentials: "same-origin"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ছবি মোছা যায়নি।");
      setSession((prev) => (prev ? { ...data, token: prev.token, uploadPath: prev.uploadPath } : data));
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(photo.id);
        return next;
      });
      pushToast("success", "ছবিটি মুছে ফেলা হয়েছে।");
    } catch (err) {
      pushToast("error", (err as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="My QR">
      <div className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#263445] bg-[#111827] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#263445] px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-[#f8fafc]">My QR — মোবাইল থেকে সরাসরি ছবি নিন</h2>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              সেশন চালু থাকা অবস্থায় কাস্টমার ছবি পাঠাতে পারবেন (সর্বোচ্চ ৫ মিনিট)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`rounded-full border px-3 py-1 text-sm font-bold tabular-nums ${sessionOpen ? "border-[#10b981]/50 text-[#10b981]" : "border-[#ef4444]/50 text-[#fca5a5]"}`}>
              {session ? `${mm}:${ss}` : "--:--"}
            </span>
            <button type="button" onClick={() => void closeSession()} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#263445] text-[#cbd5e1] hover:border-[#ef4444]/60" title="সেশন বন্ধ করুন">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-5">
          <div className="md:col-span-2">
            <div className="flex min-h-[280px] items-center justify-center rounded-2xl border border-[#263445] bg-[#0b1117] p-4">
              {error && !qrDataUrl ? (
                <div className="px-4 text-center">
                  <p className="text-sm font-semibold text-[#fca5a5]">{error}</p>
                  <button type="button" onClick={() => void createSession()} className="mt-3 rounded-lg bg-[#10b981] px-4 py-2 text-sm font-semibold text-[#06281c]">
                    আবার চেষ্টা করুন
                  </button>
                </div>
              ) : busy || !qrDataUrl ? (
                <div className="px-4 text-center">
                  <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#10b981]" />
                  <p className="mt-3 text-xs text-[#94a3b8]">QR কোড তৈরি হচ্ছে…</p>
                </div>
              ) : (
                <img src={qrDataUrl} alt="আপলোড QR কোড" className="w-full max-w-[280px] rounded-xl bg-white p-2" />
              )}
            </div>
            <button type="button" disabled={!uploadUrl} onClick={() => void copyLink()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#10b981] py-2.5 text-sm font-semibold text-[#06281c] disabled:opacity-50">
              <Copy className="h-4 w-4" /> লিংক কপি করুন
            </button>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" disabled={!qrDataUrl} onClick={downloadQrImage} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50">
                <Download className="h-3.5 w-3.5" /> QR Image
              </button>
              <button type="button" disabled={!qrDataUrl} onClick={() => void downloadQrPdf()} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#263445] bg-[#17212d] py-2 text-xs font-medium text-[#f8fafc] disabled:opacity-50">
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
              <li>• সেশন বন্ধ করলে বা ৫ মিনিট শেষ হলে আপলোড অটো বন্ধ হয়ে যাবে।</li>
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
                      <button type="button" onClick={() => void deletePhoto(photo)} className="absolute right-2 top-2 rounded-md bg-black/60 p-1 text-white hover:text-[#fca5a5]" title="মুছে ফেলুন">
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">{timeAgo(photo.createdAt)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onTakeToCanvas(photo)}
                      className="w-full bg-[#10b981] py-2 text-xs font-semibold text-[#06281c] hover:bg-[#059669] hover:text-white"
                    >
                      ক্যানভাসে নিন
                    </button>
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
