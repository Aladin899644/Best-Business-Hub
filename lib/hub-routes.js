const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_STARTING_CREDITS = 25;
const AI_ENHANCE_COST = 2;
const AI_GENERATE_COST = 4;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.warn("hub-credits write warning:", err?.message || err);
  }
}

function sanitizeImageDataUrl(raw) {
  const s = String(raw || "").trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(s);
  if (!match) return null;
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) return null;
  const b64 = match[2];
  // Cap ~10MB binary (~13.5MB base64)
  if (b64.length > 14_000_000) return null;
  return { mime, data: b64 };
}

function registerHubRoutes(app, deps) {
  const { storageDir, getGeminiClient, getConfiguredGeminiApiKey, getSessionUser } = deps;
  const creditsPath = path.join(storageDir, "hub-credits.json");

  function resolveAccountKey(req) {
    try {
      const user = typeof getSessionUser === "function" ? getSessionUser(req) : null;
      if (user && user.email) {
        return `user:${String(user.email).trim().toLowerCase()}`;
      }
    } catch {}
    // Fallback to a consistent client key via cookie or loopback-scoped guest bucket
    const cookies = String(req.headers.cookie || "");
    const match = /(?:^|;\s*)sbh_guest_id=([a-zA-Z0-9_-]{8,64})/.exec(cookies);
    if (match) return `guest:${match[1]}`;
    return "guest:default";
  }

  function ensureGuestCookie(req, res) {
    const cookies = String(req.headers.cookie || "");
    if (!/(?:^|;\s*)sbh_guest_id=/.test(cookies)) {
      const id = crypto.randomBytes(12).toString("hex");
      res.setHeader("Set-Cookie", `sbh_guest_id=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 86400}`);
      return `guest:${id}`;
    }
    return resolveAccountKey(req);
  }

  function getLedger() {
    const data = readJsonSafe(creditsPath, { accounts: {}, idempotency: {} });
    if (!data.accounts || typeof data.accounts !== "object") data.accounts = {};
    if (!data.idempotency || typeof data.idempotency !== "object") data.idempotency = {};
    return data;
  }

  function getOrCreateAccount(ledger, accountKey) {
    if (!ledger.accounts[accountKey]) {
      ledger.accounts[accountKey] = {
        balance: DEFAULT_STARTING_CREDITS,
        transactions: [
          {
            id: `tx_welcome_${Date.now()}`,
            type: "credit",
            amount: DEFAULT_STARTING_CREDITS,
            reason: "স্বাগতম ফ্রি স্টার্টার ক্রেডিট",
            createdAt: new Date().toISOString(),
            status: "completed"
          }
        ]
      };
    }
    return ledger.accounts[accountKey];
  }

  app.get("/api/hub/credits", (req, res) => {
    const accountKey = ensureGuestCookie(req, res);
    const ledger = getLedger();
    const acct = getOrCreateAccount(ledger, accountKey);
    writeJsonAtomic(creditsPath, ledger);
    res.setHeader("cache-control", "no-store");
    return res.json({
      balance: acct.balance,
      transactions: acct.transactions.slice(0, 40),
      costs: {
        enhance: AI_ENHANCE_COST,
        generate: AI_GENERATE_COST
      },
      aiConfigured: Boolean(getConfiguredGeminiApiKey())
    });
  });

  app.get("/api/hub/ai-photo/status", (_req, res) => {
    res.setHeader("cache-control", "no-store");
    return res.json({
      configured: Boolean(getConfiguredGeminiApiKey()),
      provider: "Gemini Image Studio",
      model: "gemini-3.1-flash-lite-image",
      costs: {
        enhance: AI_ENHANCE_COST,
        generate: AI_GENERATE_COST
      }
    });
  });

  app.post("/api/hub/ai-photo/process", express.json({ limit: "16mb" }), async (req, res) => {
    const body = req.body || {};
    const mode = body.mode === "generate" ? "generate" : "enhance";
    const cost = mode === "generate" ? AI_GENERATE_COST : AI_ENHANCE_COST;
    const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 96);

    const parsed = sanitizeImageDataUrl(body.imageDataUrl);
    if (!parsed) {
      return res.status(400).json({
        error: "সঠিক JPG, PNG অথবা WebP ছবি আপলোড করুন (সর্বোচ্চ ১০ এমবি)।"
      });
    }

    const ai = typeof getGeminiClient === "function" ? getGeminiClient() : null;
    if (!ai) {
      return res.status(503).json({
        code: "MISSING_API_KEY",
        error:
          "AI ফটো এডিটিং সেবাটি এখনো সক্রিয় করা হয়নি। সার্ভার সেটিংসে GEMINI_API_KEY যুক্ত করলে AI ইমেজ জেনারেট ও এনহ্যান্স চালু হবে। তবে লোকাল ক্যানভাস এডিটিং (ক্রপ, রোটেট, ব্রাইটনেস, ব্যাকগ্রাউন্ড ফিল ও প্রিন্ট শিট) এখনই সম্পূর্ণ চালু রয়েছে।"
      });
    }

    const accountKey = ensureGuestCookie(req, res);
    const ledger = getLedger();

    // Prevent duplicate charges for retried identical requests
    if (idempotencyKey && ledger.idempotency[`${accountKey}:${idempotencyKey}`]) {
      const cached = ledger.idempotency[`${accountKey}:${idempotencyKey}`];
      return res.status(cached.status || 200).json(cached.payload);
    }

    const acct = getOrCreateAccount(ledger, accountKey);
    if (acct.balance < cost) {
      return res.status(402).json({
        code: "INSUFFICIENT_CREDITS",
        error: `আপনার অ্যাকাউন্টে পর্যাপ্ত ক্রেডিট নেই (প্রয়োজন: ${cost}, বর্তমান: ${acct.balance})।`,
        balance: acct.balance
      });
    }

    const bgColor = String(body.bgColor || "#ffffff").slice(0, 20);
    const outfit = String(body.outfitPreset || "original").slice(0, 40);
    const faceEnhance = Boolean(body.faceEnhance);
    const preserveSkinTone = Boolean(body.preserveSkinTone);
    const lightingCorrection = Boolean(body.lightingCorrection);
    const customPrompt = String(body.customPrompt || "").trim().slice(0, 400);

    const outfitMap = {
      "original": "Keep the person's original outfit neatly pressed and clean.",
      "formal-suit": "Dress the person neatly in a dark charcoal formal business suit with crisp white shirt and subtle tie.",
      "shirt": "Dress the person in a crisp formal light-colored collared dress shirt.",
      "blazer": "Dress the person in a neat navy blue formal blazer over a clean shirt.",
      "kurta": "Dress the person in a clean, dignified traditional formal kurta/panjabi.",
      "hijab": "Ensure respectful, modest professional attire with neatly arranged hijab matching the formal studio look."
    };

    const instructions = [
      mode === "generate"
        ? "Transform this portrait into a crisp, studio-grade passport/official photograph."
        : "Subtly enhance this portrait photo with professional studio clarity while strictly keeping the exact same person's facial identity.",
      `Replace the background seamlessly with a clean, uniform solid studio color: ${bgColor}.`,
      mode === "generate" ? (outfitMap[outfit] || outfitMap.original) : "Keep the person's original clothing intact.",
      faceEnhance ? "Gently improve facial sharpness and focus without distorting facial features." : "",
      preserveSkinTone ? "Preserve natural, authentic skin tone without over-smoothing." : "",
      lightingCorrection ? "Balance studio lighting evenly across face and shoulders." : "",
      customPrompt ? `Additional user preference: ${customPrompt}` : "",
      "Return ONLY the clean edited portrait photograph with no text, no watermarks, no borders."
    ]
      .filter(Boolean)
      .join(" ");

    // Hold / deduct credit atomically prior to external call, then refund on any failure
    const debitTxId = `tx_debit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    acct.balance -= cost;
    acct.transactions.unshift({
      id: debitTxId,
      type: "debit",
      amount: cost,
      reason: mode === "generate" ? "AI স্টুডিও ফটো জেনারেট" : "AI ফটো এনহ্যান্সমেন্ট",
      createdAt: new Date().toISOString(),
      status: "completed"
    });
    acct.transactions = acct.transactions.slice(0, 60);
    writeJsonAtomic(creditsPath, ledger);

    try {
      const modelId = "gemini-3.1-flash-lite-image";
      const interaction = await ai.interactions.create({
        model: modelId,
        input: [
          { type: "image", mime_type: parsed.mime, data: parsed.data },
          { type: "text", text: instructions }
        ],
        response_format: { type: "image" },
        store: false
      });

      const outImg = interaction?.output_image;
      if (!outImg?.data) {
        throw new Error("NO_IMAGE_OUTPUT");
      }

      const mimeOut = outImg.mime_type || "image/png";
      const resultDataUrl = `data:${mimeOut};base64,${outImg.data}`;
      const verificationCode = `SBH-${crypto.createHash("sha256").update(outImg.data.slice(0, 2048)).digest("hex").slice(0, 10).toUpperCase()}`;

      const payload = {
        ok: true,
        imageDataUrl: resultDataUrl,
        model: modelId,
        cost,
        balance: acct.balance,
        transactions: acct.transactions.slice(0, 40),
        verificationCode
      };

      if (idempotencyKey) {
        const freshLedger = getLedger();
        freshLedger.idempotency[`${accountKey}:${idempotencyKey}`] = { status: 200, payload };
        writeJsonAtomic(creditsPath, freshLedger);
      }

      return res.json(payload);
    } catch (err) {
      // Automatic refund on failure
      const refundLedger = getLedger();
      const refundAcct = getOrCreateAccount(refundLedger, accountKey);
      refundAcct.balance += cost;
      const origTx = refundAcct.transactions.find((t) => t.id === debitTxId);
      if (origTx) origTx.status = "refunded";
      refundAcct.transactions.unshift({
        id: `tx_refund_${Date.now()}`,
        type: "refund",
        amount: cost,
        reason: "AI প্রসেসিং ব্যর্থ হওয়ায় ক্রেডিট ফেরত দেওয়া হয়েছে",
        createdAt: new Date().toISOString(),
        status: "completed"
      });
      refundAcct.transactions = refundAcct.transactions.slice(0, 60);
      writeJsonAtomic(creditsPath, refundLedger);

      const rawMsg = String(err?.message || "");
      const status = Number(err?.status || err?.statusCode || 0);
      let userError = "AI ফটো প্রসেসিংয়ে সমস্যা হয়েছে। আপনার ক্রেডিট স্বয়ংক্রিয়ভাবে ফেরত দেওয়া হয়েছে।";
      if (status === 403 || status === 400 || /API_KEY|PERMISSION_DENIED/i.test(rawMsg)) {
        userError =
          "GEMINI_API_KEY সঠিক নয় অথবা অনুমতি নেই। Settings > Secrets প্যানেলে কী যাচাই করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      } else if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
        userError =
          "AI ইমেজ মডেলের ফ্রি কোটা শেষ হয়েছে বা বিলিং প্রয়োজন। Settings > Secrets প্যানেলে পেইড API কী যুক্ত করুন। আপনার ক্রেডিট ফেরত দেওয়া হয়েছে।";
      }

      return res.status(502).json({
        error: userError,
        refunded: true,
        cost,
        balance: refundAcct.balance,
        transactions: refundAcct.transactions.slice(0, 40)
      });
    }
  });
}

module.exports = { registerHubRoutes };
