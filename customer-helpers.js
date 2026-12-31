/* Customer page helpers: pure functions shared by script.js and tests.
   Loaded as a classic script in the browser (window.SeraCustomerHelpers)
   and require()-able from Node tests. No DOM, no network. */
(function (global) {
  "use strict";

  var BN_DIGITS = "০১২৩৪৫৬৭৮৯";

  function toEnglishDigits(value) {
    return String(value == null ? "" : value).replace(/[০-৯]/g, function (d) {
      return String(BN_DIGITS.indexOf(d));
    });
  }

  /* Normalize a Bangladeshi mobile number to 01XXXXXXXXX, or "" if invalid.
     Accepts 01..., +8801..., 8801..., spaces/dashes and Bengali digits. */
  function normalizeBdMobile(raw) {
    var digits = toEnglishDigits(raw).replace(/[^\d]/g, "");
    if (digits.indexOf("880") === 0) digits = digits.slice(2);
    if (/^01[3-9]\d{8}$/.test(digits)) return digits;
    return "";
  }

  /* wa.me needs international format without "+": 8801XXXXXXXXX. */
  function whatsAppNumber(raw) {
    var local = normalizeBdMobile(raw);
    return local ? "88" + local : "";
  }

  function buildWhatsAppLink(rawNumber, message) {
    var intl = whatsAppNumber(rawNumber);
    if (!intl) return "";
    var text = String(message == null ? "" : message).trim();
    return "https://wa.me/" + intl + (text ? "?text=" + encodeURIComponent(text) : "");
  }

  function telLink(rawNumber) {
    var local = normalizeBdMobile(rawNumber);
    if (local) return "tel:+88" + local;
    var cleaned = toEnglishDigits(rawNumber).replace(/[^\d+]/g, "");
    return cleaned ? "tel:" + cleaned : "";
  }

  function formatPriceBn(price) {
    var n = Number(price);
    if (!Number.isFinite(n)) return "";
    return "৳" + n.toLocaleString("bn-BD");
  }

  function productOrderMessage(shopName, product) {
    var p = product || {};
    var lines = ["আসসালামু আলাইকুম" + (shopName ? " " + shopName : "") + ","];
    lines.push("আমি এই পণ্যটি অর্ডার করতে চাই:");
    lines.push("পণ্য: " + String(p.name || "").trim());
    var price = formatPriceBn(p.sellPrice);
    if (price) lines.push("দাম: " + price);
    if (p.category) lines.push("ক্যাটাগরি: " + String(p.category).trim());
    lines.push("অনুগ্রহ করে জানাবেন পণ্যটি পাওয়া যাবে কিনা।");
    return lines.join("\n");
  }

  function serviceOrderMessage(shopName, serviceTitle) {
    var lines = ["আসসালামু আলাইকুম" + (shopName ? " " + shopName : "") + ","];
    lines.push("আমি এই সার্ভিসটি নিতে চাই: " + String(serviceTitle || "").trim());
    lines.push("অনুগ্রহ করে দাম ও সময় জানাবেন।");
    return lines.join("\n");
  }

  function bookingMessage(shopName, booking) {
    var b = booking || {};
    var lines = ["আসসালামু আলাইকুম" + (shopName ? " " + shopName : "") + ","];
    lines.push("আমি একটি অর্ডার/বুকিং করতে চাই।");
    lines.push("নাম: " + String(b.name || "").trim());
    lines.push("মোবাইল: " + String(b.phone || "").trim());
    lines.push("সার্ভিস: " + String(b.service || "").trim());
    if (String(b.details || "").trim()) lines.push("বিবরণ: " + String(b.details).trim());
    return lines.join("\n");
  }

  /* Returns { ok, errors: {name, phone, service} } with Bengali messages. */
  function validateBooking(booking) {
    var b = booking || {};
    var errors = {};
    if (!String(b.name || "").trim()) errors.name = "আপনার নাম লিখুন।";
    if (!normalizeBdMobile(b.phone)) errors.phone = "সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (01XXXXXXXXX)।";
    if (!String(b.service || "").trim()) errors.service = "একটি সার্ভিস বেছে নিন।";
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  /* Only allow facebook.com / fb.com / fb.watch https URLs. Returns "" otherwise. */
  function sanitizeFacebookUrl(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    try {
      var u = new URL(s);
      var host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
      if (host === "facebook.com" || host === "fb.com" || host === "fb.watch" || host.endsWith(".facebook.com")) {
        u.protocol = "https:";
        u.hostname = host;
        return u.href;
      }
    } catch (e) { /* invalid URL */ }
    return "";
  }

  function mapSearchLink(address, shopName) {
    var q = [shopName, address].map(function (x) { return String(x || "").trim(); }).filter(Boolean).join(", ");
    if (!q) return "";
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
  }

  /* Opening hours are optional. Never publish the settings placeholder /
     example text as if the shop had actually set those hours. */
  function sanitizeBusinessHours(raw) {
    var s = String(raw == null ? "" : raw).trim().slice(0, 200);
    if (!s) return "";
    var normalized = s.replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\s+/g, " ").trim().toLowerCase();
    var bare = normalized.replace(/^[\s🕐⏰⌚:：\-–—()\[\]]+|[\s:：\-–—()\[\].।]+$/g, "");
    // Stored copies of the settings placeholder/example, in either
    // language and with or without its label/parentheses/colon.
    if (/(^|[\s(\[:：\-–—])(যেমন|উদাহরণ|নমুনা|example|e\.g\.?|for example|sample|demo|placeholder)([\s)\]:：\-–—]|$)/.test(normalized)) return "";
    // Instruction text that was saved instead of actual hours.
    if (/(সেটিংস|settings).*(সময়|hours?)|(?:সময়|hours?).*(সেটিংস|settings)/.test(normalized) &&
        /(দিন|বসান|লিখুন|সেট|যোগ|add|enter|set|provide)/.test(normalized)) return "";
    if (/^(খোলার\s*)?সময়\s*(দিন|বসান|লিখুন|সেট করুন|যোগ করুন)(\s|$)/.test(bare)) return "";
    if (/^(এখানে|please|enter|add|set|provide)\b.*(সময়|hours?)/.test(bare)) return "";
    if (/(সময়|hours?).*(সেট করা হয়নি|দেওয়া হয়নি|not set|not provided)/.test(normalized)) return "";
    // A label or unset marker by itself is not opening-hours data.
    if (/^(দোকান(ের)?\s*)?(খোলার\s*)?সময়(সূচি)?$/.test(bare)) return "";
    if (/^(shop\s+|business\s+)?(opening\s+)?hours?$/.test(bare)) return "";
    if (/^(n\/?a|none|not set|not provided|দেওয়া হয়নি|সেট করা হয়নি)$/.test(bare)) return "";
    return s;
  }

  /* Validate the new settings fields. Returns { ok, errors, values }
     where values are cleaned strings ready to save ("" means not set). */
  function validateShopSettings(input) {
    var v = input || {};
    var errors = {};
    var values = {
      businessWhatsapp: "",
      businessHours: sanitizeBusinessHours(v.businessHours),
      facebookUrl: ""
    };
    var rawWhatsApp = String(v.businessWhatsapp || "").trim();
    if (rawWhatsApp) {
      values.businessWhatsapp = normalizeBdMobile(rawWhatsApp);
      if (!values.businessWhatsapp) errors.businessWhatsapp = "সঠিক WhatsApp নম্বর দিন (01XXXXXXXXX)।";
    }
    var rawFacebook = String(v.facebookUrl || "").trim();
    if (rawFacebook) {
      values.facebookUrl = sanitizeFacebookUrl(rawFacebook);
      if (!values.facebookUrl) errors.facebookUrl = "সঠিক Facebook পেজের লিংক দিন (facebook.com/...)।";
    }
    return { ok: Object.keys(errors).length === 0, errors: errors, values: values };
  }

  /* Display-only typo correction for stored product names. Never mutate
     the owner's saved data: "১২ ওয়ার্ড বাতি" is a 12-watt bulb. */
  function displayProductName(raw) {
    return String(raw == null ? "" : raw)
      .replace(/(\d+)\s*ওয়ার্ড\s*(বাতি|বাল্ব|লাইট)/g, "$1 ওয়াট $2")
      .replace(/ওয়ার্ড\s*(বাতি|বাল্ব|লাইট)/g, "ওয়াট $1");
  }

  /* Reject obviously generic/random stock imagery for shop products.
     Uploaded/owned images (data:, blob:, same-site paths, Firebase or
     workspace storage) pass through; random-photo services and files
     whose names say nature/road/scenery do not, so the UI can show a
     neutral category placeholder instead of a misleading photo. */
  function safeProductImageUrl(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    if (/^(data:image\/|blob:|\/)/i.test(s)) return s;
    var lower = s.toLowerCase();
    if (/(picsum\.photos|source\.unsplash|images\.unsplash\.com\/photo-|loremflickr|placehold\.co|via\.placeholder|dummyimage)/.test(lower)) return "";
    var filePart = lower.split(/[?#]/)[0];
    if (/(nature|landscape|scenery|mountain|forest|river|road|street|beach|sunset|travel)/.test(filePart)) return "";
    return s;
  }

  function customerOrderState(profile, products) {
    var p = profile || {};
    var wa = whatsAppNumber(p.businessWhatsapp || p.businessPhone || "");
    var phone = normalizeBdMobile(p.businessPhone || p.businessWhatsapp || "");
    var count = Array.isArray(products) ? products.length : 0;
    return {
      hasWhatsApp: Boolean(wa),
      hasPhone: Boolean(phone),
      hasContact: Boolean(wa || phone),
      productCount: count,
      canOrder: Boolean(wa),
      showBookingForm: Boolean(wa),
      showProducts: count > 0
    };
  }

  var api = {
    toEnglishDigits: toEnglishDigits,
    normalizeBdMobile: normalizeBdMobile,
    whatsAppNumber: whatsAppNumber,
    buildWhatsAppLink: buildWhatsAppLink,
    telLink: telLink,
    formatPriceBn: formatPriceBn,
    productOrderMessage: productOrderMessage,
    serviceOrderMessage: serviceOrderMessage,
    bookingMessage: bookingMessage,
    validateBooking: validateBooking,
    sanitizeFacebookUrl: sanitizeFacebookUrl,
    mapSearchLink: mapSearchLink,
    sanitizeBusinessHours: sanitizeBusinessHours,
    validateShopSettings: validateShopSettings,
    displayProductName: displayProductName,
    safeProductImageUrl: safeProductImageUrl,
    customerOrderState: customerOrderState
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (global) global.SeraCustomerHelpers = api;
})(typeof window !== "undefined" ? window : null);
