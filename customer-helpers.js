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
    var normalized = s.replace(/\s+/g, " ").toLowerCase();
    if (/^(দোকান )?খোলার সময়\s*\(?\s*(যেমন|উদাহরণ)\s*[:：]/.test(normalized)) return "";
    if (/^(যেমন|উদাহরণ|example|e\.g\.)\s*[:：]/.test(normalized)) return "";
    if (normalized.indexOf("placeholder") !== -1) return "";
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
    validateShopSettings: validateShopSettings
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (global) global.SeraCustomerHelpers = api;
})(typeof window !== "undefined" ? window : null);
