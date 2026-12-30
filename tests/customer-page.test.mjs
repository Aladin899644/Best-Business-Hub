// Customer page helper tests: WhatsApp links/messages, booking + settings
// validation. Pure functions only — no DOM, no Firebase, no network.
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const H = require("../customer-helpers.js");

// --- Phone normalization (incl. Bengali digits and +880) ---
assert.equal(H.normalizeBdMobile("01712345678"), "01712345678");
assert.equal(H.normalizeBdMobile("+8801712345678"), "01712345678");
assert.equal(H.normalizeBdMobile("8801712345678"), "01712345678");
assert.equal(H.normalizeBdMobile("01712-345 678"), "01712345678");
assert.equal(H.normalizeBdMobile("০১৭১২৩৪৫৬৭৮"), "01712345678");
assert.equal(H.normalizeBdMobile(""), "");
assert.equal(H.normalizeBdMobile("12345"), "");
assert.equal(H.normalizeBdMobile("02712345678"), "");
assert.equal(H.normalizeBdMobile(null), "");

// --- WhatsApp links ---
assert.equal(H.whatsAppNumber("01712345678"), "8801712345678");
assert.equal(H.buildWhatsAppLink("", "hello"), "", "no number -> no link (never invented)");
assert.equal(H.buildWhatsAppLink("bad", "hello"), "");
const link = H.buildWhatsAppLink("01712345678", "আসসালামু আলাইকুম, অর্ডার করতে চাই।");
assert(link.startsWith("https://wa.me/8801712345678?text="), link);
assert.equal(decodeURIComponent(link.split("?text=")[1]), "আসসালামু আলাইকুম, অর্ডার করতে চাই।");
assert.equal(H.buildWhatsAppLink("01712345678", ""), "https://wa.me/8801712345678");

// --- tel links ---
assert.equal(H.telLink("01712345678"), "tel:+8801712345678");
assert.equal(H.telLink(""), "");

// --- Product / service / booking messages ---
const productMsg = H.productOrderMessage("নমুনা স্টুডিও", { name: "LED বাল্ব", sellPrice: 120, category: "ইলেকট্রনিক্স" });
assert(productMsg.includes("LED বাল্ব"), productMsg);
assert(productMsg.includes("৳১২০"), productMsg);
assert(productMsg.includes("নমুনা স্টুডিও"), productMsg);
const noPriceMsg = H.productOrderMessage("", { name: "মাউস" });
assert(!noPriceMsg.includes("দাম:"), "no fake price when missing");

const serviceMsg = H.serviceOrderMessage("নমুনা স্টুডিও", "কম্পিউটার সার্ভিস");
assert(serviceMsg.includes("কম্পিউটার সার্ভিস"), serviceMsg);

const bookingMsg = H.bookingMessage("নমুনা স্টুডিও", {
  name: "রহিম", phone: "01712345678", service: "স্টুডিও / ছবি প্রিন্ট", details: "পাসপোর্ট ছবি ৮ কপি"
});
assert(bookingMsg.includes("নাম: রহিম"), bookingMsg);
assert(bookingMsg.includes("মোবাইল: 01712345678"), bookingMsg);
assert(bookingMsg.includes("পাসপোর্ট ছবি ৮ কপি"), bookingMsg);

// --- Booking validation (Bengali errors) ---
assert.equal(H.validateBooking({ name: "রহিম", phone: "01712345678", service: "কম্পিউটার সার্ভিস" }).ok, true);
const bad = H.validateBooking({ name: "", phone: "123", service: "" });
assert.equal(bad.ok, false);
assert(bad.errors.name && bad.errors.phone && bad.errors.service, JSON.stringify(bad.errors));

// --- Facebook URL sanitizing ---
assert.equal(H.sanitizeFacebookUrl("facebook.com/myshop"), "https://facebook.com/myshop");
assert.equal(H.sanitizeFacebookUrl("https://www.facebook.com/myshop"), "https://facebook.com/myshop");
assert.equal(H.sanitizeFacebookUrl("https://evil.example.com/myshop"), "");
assert.equal(H.sanitizeFacebookUrl("javascript:alert(1)"), "");
assert.equal(H.sanitizeFacebookUrl(""), "");

// --- Map link ---
assert(H.mapSearchLink("ঢাকা, বাংলাদেশ", "নমুনা স্টুডিও").startsWith("https://www.google.com/maps/search/?api=1&query="));
assert.equal(H.mapSearchLink("", ""), "");

// --- Settings validation ---
const okSettings = H.validateShopSettings({
  businessWhatsapp: "+8801712345678",
  businessHours: "সকাল ৯টা – রাত ১০টা",
  facebookUrl: "facebook.com/myshop"
});
assert.equal(okSettings.ok, true, JSON.stringify(okSettings));
assert.equal(okSettings.values.businessWhatsapp, "01712345678");
assert.equal(okSettings.values.facebookUrl, "https://facebook.com/myshop");
const emptySettings = H.validateShopSettings({ businessWhatsapp: "", businessHours: "", facebookUrl: "" });
assert.equal(emptySettings.ok, true, "blank fields are allowed (not set yet)");
const badSettings = H.validateShopSettings({ businessWhatsapp: "123", facebookUrl: "https://evil.example.com/x" });
assert.equal(badSettings.ok, false);
assert(badSettings.errors.businessWhatsapp && badSettings.errors.facebookUrl);

assert.equal(H.sanitizeBusinessHours("দোকান খোলার সময় (যেমন: সকাল ৯টা – রাত ১০টা)"), "", "placeholder hours hidden");
assert.equal(H.sanitizeBusinessHours("যেমন: সকাল ৯টা – রাত ১০টা"), "", "example hours hidden");
assert.equal(H.sanitizeBusinessHours("সকাল ৯টা – রাত ১০টা"), "সকাল ৯টা – রাত ১০টা", "real set hours kept");
assert.equal(H.validateShopSettings({businessHours:"দোকান খোলার সময় (যেমন: সকাল ৯টা – রাত ১০টা)"}).values.businessHours, "");
for (const storedPlaceholder of [
  "দোকানের সেটিংস থেকে সময় দিন",
  "খোলার সময়: দোকানের সেটিংস থেকে সময় দিন",
  "দোকান খোলার সময় (যেমন সকাল ৯টা – রাত ১০টা)",
  "(উদাহরণ: সকাল ৯টা – রাত ১০টা)",
  "নমুনা: সকাল ৯টা – রাত ১০টা",
  "Opening hours (e.g. 9 AM - 10 PM)",
  "Example: 9 AM - 10 PM",
  "Please enter opening hours in settings",
  "সময় এখনো সেট করা হয়নি",
  "দোকান খোলার সময়",
  "Opening hours",
  "N/A"
]) assert.equal(H.sanitizeBusinessHours(storedPlaceholder), "", `stored placeholder hidden: ${storedPlaceholder}`);
assert.equal(H.sanitizeBusinessHours("প্রতিদিন সকাল ৯টা – রাত ১০টা"), "প্রতিদিন সকাল ৯টা – রাত ১০টা", "real daily hours kept");
assert.equal(H.sanitizeBusinessHours("শনিবার–বৃহস্পতিবার সকাল ১০টা – রাত ৯টা"), "শনিবার–বৃহস্পতিবার সকাল ১০টা – রাত ৯টা", "real weekly hours kept");
console.log("customer-page.test.mjs: all assertions passed");
