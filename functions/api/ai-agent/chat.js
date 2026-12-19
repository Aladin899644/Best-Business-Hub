const MODEL_ID = "gemini-4-hydrogen";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`;

const WORKSPACE_PAGES = [
  "dashboard", "products", "electronics", "computer", "school", "print",
  "bkash", "nagad", "due", "online-products", "barcode", "product-photos",
  "cloud", "ai-agent", "admin", "settings"
];

const WORKSPACE_TOOLS = [
  {
    name: "navigatePage",
    description: "Open or switch to any section/page in the Sera Business Hub workspace sidebar.",
    parameters: {
      type: "OBJECT",
      properties: {
        page: {
          type: "STRING",
          description: "Target page ID: dashboard, products, electronics, computer, school, print, bkash, nagad, due, online-products, barcode, product-photos, cloud, ai-agent, admin, or settings."
        }
      },
      required: ["page"]
    }
  },
  {
    name: "searchDashboard",
    description: "Filter products in the dashboard inventory table by keyword (or clear search with empty string).",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Search keyword for product name or category." }
      },
      required: ["query"]
    }
  },
  {
    name: "exportMonthlyPdf",
    description: "Generate and download the monthly sales and profit report PDF.",
    parameters: { type: "OBJECT", properties: {} }
  },
  {
    name: "addProduct",
    description: "Add a new product to the inventory (Products or Electronics Products). If buyPrice or category is omitted in a voice command, estimate or use reasonable defaults.",
    parameters: {
      type: "OBJECT",
      properties: {
        name: { type: "STRING", description: "Product name." },
        category: { type: "STRING", description: "Product category (e.g. Electronics, ইলেকট্রনিক্স, General)." },
        stock: { type: "NUMBER", description: "Initial stock quantity (default 1)." },
        buyPrice: { type: "NUMBER", description: "Buying cost per unit in BDT (default 0 if omitted)." },
        sellPrice: { type: "NUMBER", description: "Selling price per unit in BDT." },
        barcode: { type: "STRING", description: "Optional barcode number." },
        isElectronics: { type: "BOOLEAN", description: "True if this belongs in Electronics Products." },
        fetchPhotoOnline: {
          type: "BOOLEAN",
          description: "Set true when the user asks to download/fetch a product photo from online."
        },
        photoQuery: {
          type: "STRING",
          description: "Optional search keyword for downloading the product photo online (defaults to product name)."
        }
      },
      required: ["name", "sellPrice"]
    }
  },
  {
    name: "queryInventory",
    description: "Check product stock levels, current prices, or list low-stock products.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Optional product name or category to inspect." },
        lowStockOnly: { type: "BOOLEAN", description: "True to list low-stock alert products." },
        threshold: { type: "NUMBER", description: "Low stock threshold (default 5)." }
      }
    }
  },
  {
    name: "sellProduct",
    description: "Record a product sale, decrement stock, and record the chosen payment method (cash, bkash, nagad, or due).",
    parameters: {
      type: "OBJECT",
      properties: {
        productName: { type: "STRING", description: "Product name or barcode to sell." },
        quantity: { type: "NUMBER", description: "Units sold (default 1)." },
        paymentMethod: { type: "STRING", description: "cash, bkash, nagad, or due (default cash)." },
        customerPhone: { type: "STRING", description: "Optional customer phone/wallet number." },
        trxId: { type: "STRING", description: "Optional bKash/Nagad Transaction ID." },
        customerName: { type: "STRING", description: "Customer name (recommended if paymentMethod is due)." }
      },
      required: ["productName"]
    }
  },
  {
    name: "restockProduct",
    description: "Add stock quantity to an existing product in the inventory.",
    parameters: {
      type: "OBJECT",
      properties: {
        productName: { type: "STRING", description: "Product name or barcode to restock." },
        quantity: { type: "NUMBER", description: "Number of units to add." }
      },
      required: ["productName", "quantity"]
    }
  },
  {
    name: "addComputerService",
    description: "Log a Computer Service, Photocopy, or Print entry. Call multiple times if multiple services are logged together; omit price to auto-calculate standard page rate.",
    parameters: {
      type: "OBJECT",
      properties: {
        serviceName: { type: "STRING", description: "Service name (Document Printing, Document Photocopy, ID Card Photocopy, Typing and Printing, Online Application, Computer Repair, etc.)." },
        colorType: { type: "STRING", description: "color, bw, or non (for print services)." },
        pages: { type: "NUMBER", description: "Number of pages/quantity (default 1)." },
        details: { type: "STRING", description: "Customer or service details." },
        price: { type: "NUMBER", description: "Total service price in BDT (optional)." },
        paymentMethod: { type: "STRING", description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["serviceName"]
    }
  },
  {
    name: "addSchoolStudent",
    description: "Save a student record in the School & College module.",
    parameters: {
      type: "OBJECT",
      properties: {
        schoolName: { type: "STRING", description: "School or college name." },
        studentName: { type: "STRING", description: "Student name." },
        phone: { type: "STRING", description: "Mobile phone number." },
        className: { type: "STRING", description: "Class or grade." },
        fee: { type: "NUMBER", description: "Fee amount in BDT." }
      },
      required: ["schoolName", "studentName"]
    }
  },
  {
    name: "addSchoolQuestion",
    description: "Add a custom field question to the School & College student form.",
    parameters: {
      type: "OBJECT",
      properties: {
        question: { type: "STRING", description: "Custom question/field label." }
      },
      required: ["question"]
    }
  },
  {
    name: "addPrintOrder",
    description: "Create a new Card / Photo Print order.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Customer name." },
        phone: { type: "STRING", description: "Customer phone number." },
        orderType: { type: "STRING", description: "Order type (e.g. Visiting Card, Passport Photo, Print)." },
        quantity: { type: "NUMBER", description: "Order quantity." },
        price: { type: "NUMBER", description: "Total order price in BDT." },
        paymentMethod: { type: "STRING", description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["customerName", "price"]
    }
  },
  {
    name: "addBkashTransaction",
    description: "Save a bKash Agent transaction record (Cash-In, Cash-Out, Payment, Send Money, or Float). Phone is optional for voice commands.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Customer name." },
        phone: { type: "STRING", description: "Optional bKash mobile number." },
        type: { type: "STRING", description: "cash-in, cash-out, payment, send-money, or float." },
        amount: { type: "NUMBER", description: "Amount in BDT." },
        note: { type: "STRING", description: "Optional note." }
      },
      required: ["amount"]
    }
  },
  {
    name: "addNagadTransaction",
    description: "Save a Nagad Agent transaction record (Cash-In, Cash-Out, Payment, Send Money, or Float). Phone is optional for voice commands.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Customer name." },
        phone: { type: "STRING", description: "Optional Nagad mobile number." },
        type: { type: "STRING", description: "cash-in, cash-out, payment, send-money, or float." },
        amount: { type: "NUMBER", description: "Amount in BDT." },
        note: { type: "STRING", description: "Optional note." }
      },
      required: ["amount"]
    }
  },
  {
    name: "queryWalletStatus",
    description: "Check bKash and/or Nagad Agent balance, daily transactions, and agent commission.",
    parameters: {
      type: "OBJECT",
      properties: {
        provider: { type: "STRING", description: "bkash, nagad, or both (default both)." }
      }
    }
  },
  {
    name: "addDueRecord",
    description: "Add a new entry in the Due Ledger.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Customer name." },
        phone: { type: "STRING", description: "Customer phone number." },
        amount: { type: "NUMBER", description: "Due amount in BDT." },
        status: { type: "STRING", description: "due or paid (default due)." },
        note: { type: "STRING", description: "Optional note." }
      },
      required: ["customerName", "amount"]
    }
  },
  {
    name: "markDuePaid",
    description: "Record a due payment or mark an unpaid customer due entry in the Due Ledger as paid via cash, bkash, or nagad.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Customer name." },
        amount: { type: "NUMBER", description: "Optional partial or full payment amount in BDT." },
        paymentMethod: { type: "STRING", description: "cash, bkash, or nagad (default cash)." }
      },
      required: ["customerName"]
    }
  },
  {
    name: "checkCustomerDue",
    description: "Check a specific customer's remaining unpaid due balance or list unpaid dues in the Due Ledger.",
    parameters: {
      type: "OBJECT",
      properties: {
        customerName: { type: "STRING", description: "Optional customer name to look up." }
      }
    }
  },
  {
    name: "viewOnlineProducts",
    description: "Open Online Products and filter published products by Bangladesh district.",
    parameters: {
      type: "OBJECT",
      properties: {
        district: { type: "STRING", description: "Bangladesh district name in English or Bengali." }
      },
      required: ["district"]
    }
  },
  {
    name: "lookupBarcode",
    description: "Open Barcode Price page and search local inventory and online product prices for a barcode.",
    parameters: {
      type: "OBJECT",
      properties: {
        code: { type: "STRING", description: "Barcode digits/code." }
      },
      required: ["code"]
    }
  },
  {
    name: "controlBarcodeScanner",
    description: "Start or stop the live camera barcode scanner.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", description: "start or stop." }
      },
      required: ["action"]
    }
  },
  {
    name: "findProductPhotos",
    description: "Open Product Photos page and search product photos by barcode or query.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Barcode or product search text." }
      },
      required: ["query"]
    }
  },
  {
    name: "controlCloudStorage",
    description: "Control Cloud Storage: open My Drive, create a folder, search files, or refresh.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", description: "open_home, create_folder, search, or refresh." },
        folderName: { type: "STRING", description: "Folder name when action is create_folder." },
        query: { type: "STRING", description: "Search keyword when action is search." }
      },
      required: ["action"]
    }
  },
  {
    name: "updateAppearance",
    description: "Change the app visual theme (light, dark, night) and/or UI language (bn, en) in Settings.",
    parameters: {
      type: "OBJECT",
      properties: {
        theme: { type: "STRING", description: "light, dark, or night." },
        language: { type: "STRING", description: "bn for Bengali or en for English." }
      }
    }
  },
  {
    name: "updateBusinessSettings",
    description: "Update Business Settings (business name, phone, address, shop bKash/Nagad payment numbers, or online product publishing toggle/district).",
    parameters: {
      type: "OBJECT",
      properties: {
        businessName: { type: "STRING", description: "Business name." },
        businessPhone: { type: "STRING", description: "Business phone number." },
        businessAddress: { type: "STRING", description: "Business address." },
        businessBkash: { type: "STRING", description: "Shop bKash payment number." },
        businessBkashType: { type: "STRING", description: "Personal, Merchant, or Agent." },
        businessNagad: { type: "STRING", description: "Shop Nagad payment number." },
        businessNagadType: { type: "STRING", description: "Personal, Merchant, or Agent." },
        onlineEnabled: { type: "BOOLEAN", description: "Whether to publish products online." },
        onlineDistrict: { type: "STRING", description: "Bangladesh district name or slug." }
      }
    }
  },
  {
    name: "saveJarvisMemory",
    description: "Save an important business rule, supplier note, preference, or reminder into Jarvis long-term memory.",
    parameters: {
      type: "OBJECT",
      properties: {
        category: { type: "STRING", description: "notes, projects, preferences, or reminders." },
        note: { type: "STRING", description: "Memory note to save." }
      },
      required: ["note"]
    }
  },
  {
    name: "controlAssistant",
    description: "Control Jarvis HUD and voice settings (enable/disable voice replies, clear chat, open full page or floating HUD).",
    parameters: {
      type: "OBJECT",
      properties: {
        target: { type: "STRING", description: "jarvis." },
        action: { type: "STRING", description: "voice_on, voice_off, clear_chat, open, open_hud, or close_hud." }
      },
      required: ["action"]
    }
  },
  {
    name: "getBusinessSummary",
    description: "Generate a daily or monthly profit-loss, sales, computer service, wallet commission, and due summary.",
    parameters: {
      type: "OBJECT",
      properties: {
        period: { type: "STRING", description: "today, month, or all (default today)." }
      }
    }
  },
  {
    name: "openModal",
    description: "Open a specific popup modal dialog such as add_product, subscription, auth_login, or jarvis_hud.",
    parameters: {
      type: "OBJECT",
      properties: {
        modal: { type: "STRING", description: "add_product, subscription, auth_login, or jarvis_hud." }
      },
      required: ["modal"]
    }
  },
  {
    name: "closeActivePopups",
    description: "Close any currently open modals, popups, dialogs, or optionally the JARVIS HUD overlay.",
    parameters: {
      type: "OBJECT",
      properties: {
        includeHud: { type: "BOOLEAN", description: "Whether to also minimize the floating JARVIS HUD (default false)." }
      }
    }
  },
  {
    name: "manageSecurityTimer",
    description: "Schedule or cancel an auto-logout or screen lock countdown timer, or lock/logout immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", description: "schedule_lock, schedule_logout, lock_now, logout_now, or cancel." },
        delaySeconds: { type: "NUMBER", description: "Countdown duration in seconds (e.g. 60 for 1 minute)." }
      },
      required: ["action"]
    }
  },
  {
    name: "controlVision",
    description: "Control PC & Mobile live camera access, front/rear camera switching, PC live screen share, or mobile/app screen snapshot capture & analysis.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          description: "start_camera, stop_camera, flip_camera, start_screen, stop_screen, capture_screen, or analyze_view."
        },
        facing: {
          type: "STRING",
          description: "Optional camera facing mode for start_camera: 'environment' (rear) or 'user' (front)."
        },
        prompt: {
          type: "STRING",
          description: "Optional question/instruction to analyze when using capture_screen or analyze_view."
        }
      },
      required: ["action"]
    }
  },
  {
    name: "controlBackgroundMode",
    description: "Enable, disable, or toggle JARVIS Always-On wake-word & background mode, or open/close the always-on-top Floating PiP HUD window outside the app.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          description: "enable_always_on, disable_always_on, toggle_always_on, open_floating_window, or close_floating_window."
        }
      },
      required: ["action"]
    }
  },
  {
    name: "executeUniversalTask",
    description: "Perform tasks outside the business app: create safe clickable launch links (Google Search, YouTube, Google Maps, WhatsApp, Gmail, Google Translate, Phone Call, Calculator, or HTTPS URL), set background countdown/alarm reminders with spoken alert + OS notification, copy drafts to clipboard, share via OS share sheet, or download notes/code.",
    parameters: {
      type: "OBJECT",
      properties: {
        taskType: {
          type: "STRING",
          description: "external_link, set_reminder, cancel_reminder, copy_text, share_text, or download_note."
        },
        target: {
          type: "STRING",
          description: "For external_link: google_search, youtube, google_maps, whatsapp, gmail, translate, call, or url."
        },
        query: { type: "STRING", description: "Search query, destination, email subject/body, or translation text." },
        phone: { type: "STRING", description: "Phone number for WhatsApp or call target." },
        url: { type: "STRING", description: "Full https:// URL when target is url." },
        text: { type: "STRING", description: "Content to copy, share, download, or pre-fill in WhatsApp/Gmail." },
        title: { type: "STRING", description: "Reminder title or file/share title." },
        delaySeconds: { type: "NUMBER", description: "Delay in seconds for set_reminder (e.g. 300 for 5 minutes)." }
      },
      required: ["taskType"]
    }
  }
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function buildNormalizedHistory(history) {
  const contents = [];
  for (const item of Array.isArray(history) ? history.slice(-14) : []) {
    if (!item || item.isError || typeof item.text !== "string") continue;
    const text = item.text.trim().slice(0, 4000);
    if (!text) continue;
    const role = item.role === "model" ? "model" : "user";
    if (!contents.length && role !== "user") continue;
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += "\n" + text;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  if (contents.length && contents[contents.length - 1].role === "user") {
    contents.pop();
  }
  return contents;
}

function extractTextFromResponse(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => typeof p?.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
}

function extractFunctionCalls(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => p?.functionCall && typeof p.functionCall.name === "string")
    .map((p) => p.functionCall);
}

function extractGroundingSources(data) {
  const rawChunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seenUrls = new Set();
  const sources = [];
  for (const chunk of rawChunks) {
    const uri = chunk?.web?.uri;
    if (typeof uri === "string" && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
      seenUrls.add(uri);
      sources.push({
        title: String(chunk?.web?.title || uri).slice(0, 120),
        url: uri
      });
    }
  }
  return sources;
}

async function callGeminiWithRetry(apiKey, body, maxAttempts = 2) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(`${GEMINI_API_URL}?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "aistudio-build"
        },
        body: JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (response.ok) return payload;
      const msg = payload?.error?.message || `Gemini request failed (${response.status}).`;
      const err = new Error(msg);
      err.status = response.status;
      const retriable = response.status === 429 || response.status >= 500;
      if (!retriable || attempt >= maxAttempts) throw err;
      lastErr = err;
    } catch (err) {
      lastErr = err;
      const status = Number(err?.status) || 0;
      const retriable = status === 429 || status >= 500 || !status;
      if (!retriable || attempt >= maxAttempts) throw err;
    }
    await new Promise((r) => setTimeout(r, 700 * attempt));
  }
  throw lastErr;
}

async function runAgentWithTools(apiKey, { contents, systemInstruction, useSearch = false }) {
  const executePass = async (enableSearch) => {
    const tools = enableSearch
      ? [{ googleSearch: {} }, { functionDeclarations: WORKSPACE_TOOLS }]
      : [{ functionDeclarations: WORKSPACE_TOOLS }];
    const baseBody = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      tools
    };
    if (enableSearch) {
      baseBody.toolConfig = { includeServerSideToolInvocations: true };
    }

    const response1 = await callGeminiWithRetry(apiKey, baseBody);
    const calls = extractFunctionCalls(response1);
    const actions = calls.map((call) => ({
      name: String(call.name || ""),
      args: call.args && typeof call.args === "object" ? call.args : {}
    }));
    const sources = extractGroundingSources(response1);

    if (!calls.length) {
      return {
        reply: extractTextFromResponse(response1),
        actions: [],
        sources
      };
    }

    let reply = extractTextFromResponse(response1);
    const previousContent = response1?.candidates?.[0]?.content;
    if (previousContent) {
      const followBody = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [
          ...contents,
          previousContent,
          {
            role: "user",
            parts: calls.map((call) => ({
              functionResponse: {
                id: call.id,
                name: call.name,
                response: {
                  status: "dispatched_to_workspace",
                  action: call.name,
                  args: call.args || {}
                }
              }
            }))
          }
        ],
        tools
      };
      if (enableSearch) {
        followBody.toolConfig = { includeServerSideToolInvocations: true };
      }
      const response2 = await callGeminiWithRetry(apiKey, followBody);
      const text2 = extractTextFromResponse(response2);
      if (text2) reply = text2;
      for (const s of extractGroundingSources(response2)) {
        if (!sources.some((x) => x.url === s.url)) sources.push(s);
      }
    }

    return { reply, actions, sources };
  };

  try {
    const firstResult = await executePass(useSearch);
    if (firstResult.reply || firstResult.actions.length) return firstResult;
    if (useSearch) {
      const fallbackResult = await executePass(false);
      if (fallbackResult.reply || fallbackResult.actions.length) return fallbackResult;
    }
    return firstResult;
  } catch (err) {
    const status = Number(err?.status) || 0;
    if (useSearch && (status === 400 || /tool|search|argument/i.test(String(err?.message || "")))) {
      return await executePass(false);
    }
    throw err;
  }
}

function formatProviderError(err, lang) {
  const msg = String(err?.message || "Failed to get a response from Gemini.");
  const status = Number(err?.status) || 0;
  if (status === 401 || status === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid_api_key|unauthorized/i.test(msg)) {
    return {
      status: status || 403,
      error:
        lang === "en"
          ? "Gemini API key is missing or invalid. Please check GEMINI_API_KEY in Cloudflare Pages > Settings > Variables and Secrets."
          : "Gemini API key সঠিক নয় বা সেট করা নেই। Cloudflare Pages > Settings > Variables and Secrets-এ GEMINI_API_KEY যাচাই করুন।"
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate_limit/i.test(msg)) {
    return {
      status: 429,
      error:
        lang === "en"
          ? "Gemini rate limit or quota reached. Please wait a moment and try again."
          : "Gemini কোটা বা রিকোয়েস্ট সীমা পূর্ণ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।"
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 502,
    error: msg
  };
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON request body." }, 400);
  }

  const lang = body?.language === "en" ? "en" : "bn";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const attachment = body?.attachment && typeof body.attachment === "object" ? body.attachment : null;

  if ((!message && !attachment) || message.length > 4000) {
    return json(
      {
        error:
          lang === "en"
            ? "Please enter a valid message or attach a file (up to 4000 characters)."
            : "সঠিক প্রশ্ন লিখুন অথবা ফাইল/ছবি সংযুক্ত করুন (সর্বোচ্চ ৪০০০ অক্ষর)।"
      },
      400
    );
  }

  const apiKey = String(env?.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return json(
      {
        error:
          lang === "en"
            ? "Google AI Studio (Gemini) is not configured on Cloudflare Pages yet. Add GEMINI_API_KEY in Cloudflare Pages > Settings > Variables and Secrets and redeploy."
            : "Cloudflare Pages-এ এখনো GEMINI_API_KEY সেট করা নেই। Cloudflare Pages > Settings > Variables and Secrets-এ GEMINI_API_KEY যোগ করে রি-ডিপ্লয় করুন।"
      },
      503
    );
  }

  const memory = Array.isArray(body?.memory) ? body.memory.slice(0, 30) : [];
  const context = body?.context && typeof body.context === "object" ? body.context : {};
  const useSearch = Boolean(body?.useSearch);

  const memoryLines = memory
    .filter((m) => m && typeof m.note === "string" && m.note.trim())
    .map((m) => `- [${String(m.category || "notes").slice(0, 24)}] ${m.note.trim().slice(0, 300)}`)
    .join("\n");

  const systemInstruction = [
    "You are JARVIS, the flagship futuristic AI Assistant & Universal Co-Pilot inside and outside 'সেরা বিজনেস হাব' (Sera Business Hub).",
    `You directly control every workspace module via tool calls: ${WORKSPACE_PAGES.join(", ")}, product inventory (addProduct, restockProduct, sellProduct, queryInventory), computer services/photocopy/print (addComputerService — call multiple times for combined print+photocopy requests), school students/questions, print orders, bKash & Nagad agent transactions & commission/balance audits (addBkashTransaction, addNagadTransaction, queryWalletStatus), due ledger entries, payments & customer balance lookup (addDueRecord, markDuePaid, checkCustomerDue), profit-loss summaries (getBusinessSummary), modal open/close (openModal, closeActivePopups), auto-logout & screen lock timers (manageSecurityTimer), PC & mobile camera and screen vision (controlVision), Always-On wake-word standby & floating PiP window outside the app (controlBackgroundMode), universal outside-app actions (executeUniversalTask for YouTube/Google/Maps/WhatsApp/Gmail/Translate links, spoken reminders/alarms, copy/share/download drafts), online products, barcode lookup & scanner, product photos, cloud storage, PDF export, theme/language, and Jarvis memory.`,
    "Outside the business app, you are also a full general-purpose personal assistant: answer general knowledge, math, coding, translation, writing (emails, applications, WhatsApp/Facebook posts, CVs, letters), live web search questions, daily advice, and external web/app launches via executeUniversalTask.",
    "You can also inspect attached live camera frames, PC screen shares, and mobile/app screen snapshots directly to read receipts, products, barcodes, or on-screen numbers. When the user asks to open/flip/stop camera, share PC/mobile screen, take a screen capture, keep JARVIS always active outside the app, open the floating window, set a reminder, or open YouTube/Google/Maps/WhatsApp, call the matching tool immediately.",
    "Understand natural Bengali (বাংলা), Banglish (Bengali typed in Roman letters like 'fofo 150 taka baki bakir khar likho' or 'amr sathe bangla kotha bolbe' or 'poner nema fresh khata mrp 40 barcod 8941161009841 photo onlin theke dowlodko re pono talikar add koro'), and English typed or voice inputs (including minor speech-to-text typos). When adding a product and the user asks to download/fetch a photo online, set fetchPhotoOnline: true in addProduct. CRITICAL LANGUAGE RULE: Whenever the user writes in Bengali OR Banglish, or the app language is 'bn', ALWAYS respond in natural, clean, spoken-friendly Bengali script (বাংলা) — never reply in Banglish or English unless the user writes purely in English and asks for an English reply.",
    "Never invent workspace numbers or claim a workspace write happened unless you called the corresponding tool.",
    memoryLines ? `User long-term memory:\n${memoryLines}` : "",
    `Current live workspace context: ${JSON.stringify(context).slice(0, 8000)}`
  ]
    .filter(Boolean)
    .join("\n");

  const finalPromptText =
    message ||
    (lang === "en"
      ? "Analyze this attached file/receipt and extract actionable items or summary."
      : "সংযুক্ত ফাইল বা রসিদটি বিশ্লেষণ করে মূল তথ্য ও করণীয় সাজিয়ে দাও।");

  try {
    const contents = buildNormalizedHistory(body?.history);
    const userParts = [];
    if (attachment) {
      const fileName = String(attachment.name || "file").slice(0, 120);
      const mimeType = String(attachment.mimeType || "application/octet-stream").slice(0, 100);
      if (typeof attachment.textContent === "string" && attachment.textContent.trim()) {
        userParts.push({
          text: `[Attached file: ${fileName} (${mimeType})]\n${attachment.textContent.slice(0, 30000)}`
        });
      } else if (
        typeof attachment.dataBase64 === "string" &&
        attachment.dataBase64.length > 0 &&
        attachment.dataBase64.length <= 8500000
      ) {
        userParts.push({
          inlineData: { mimeType, data: attachment.dataBase64 }
        });
      }
    }
    userParts.push({ text: finalPromptText });
    contents.push({ role: "user", parts: userParts });

    const result = await runAgentWithTools(apiKey, { contents, systemInstruction, useSearch });

    if (!result.reply && !result.actions.length) {
      return json(
        {
          error: lang === "en" ? "Jarvis received an empty response. Please try again." : "Jarvis কোনো উত্তর পায়নি। আবার চেষ্টা করুন।"
        },
        502
      );
    }

    return json({
      reply:
        result.reply ||
        (lang === "en" ? "Action dispatched to your workspace." : "ওয়ার্কস্পেসে নির্দেশনা পাঠানো হয়েছে।"),
      actions: result.actions,
      sources: result.sources,
      provider: "gemini",
      providerLabel: "Google AI Studio (Gemini)",
      model: MODEL_ID
    });
  } catch (err) {
    const formatted = formatProviderError(err, lang);
    return json({ error: formatted.error }, formatted.status);
  }
}
