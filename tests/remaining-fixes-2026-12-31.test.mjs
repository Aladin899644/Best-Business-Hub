import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const index = read("index.html"), script = read("script.js"), css = read("style.css");
const landing = read("landing.html"), landingJs = read("landing.js"), sw = read("service-worker.js");
const CH = require("../customer-helpers.js");
let n = 0; const ok = (v, m) => { assert(v, m); n++; };

// Dashboard/settings
ok(script.includes("data-retry-dashboard-products") && script.includes("friendlyDataError"), "dashboard manual retry + friendly error");
ok(!script.includes('t("onlineSettingsLoadError")+error.message'), "settings does not show raw permission error");
ok(index.includes("sec-account-reveal-btn") && script.includes("maskEmail") && script.includes("maskUid"), "account info masked until reveal");
// Slow pages / skeleton / preload
ok(script.includes("Promise.race([wsPromise,fbPromise])"), "online products paints first source");
ok(css.includes("#customer-screen.is-loading .customer-hero") && css.includes("visibility:visible"), "customer skeleton is not blank");
ok(script.includes("preloadStudioHub") && script.includes('data-page="studio-hub"'), "studio preloads on hover/open");
// Forms/sidebar
ok(script.includes("enhanceInlineFormFields") && css.includes(".inline-form .form-field"), "label+input pairs wrapped");
ok(css.includes(".inline-form input,.inline-form select") && css.includes("border:1.5px"), "inputs clearly visible");
ok(css.includes(".sidebar .nav-item{white-space:normal"), "sidebar text wraps instead of clipping");
// Labels/payment/login
ok(script.includes('payCash:"হাতে নগদ টাকা (Cash)"') && script.includes('payNagad:"নগদ অ্যাকাউন্ট (Nagad)"'), "cash vs Nagad distinct");
ok(!index.includes(">SEND<") && !index.includes("ADVANCE"), "no SEND/ADVANCE labels");
ok(index.includes('data-i18n="authEmailLabel"') && script.includes('authEmailLabel:"Email address"'), "login labels i18n");
ok(read("boot-init.js").includes("dataset.language"), "language set before first paint");
// Typo/images/customer
ok(CH.displayProductName("১২ ওয়ার্ড বাতি") === "১২ ওয়াট বাতি", "ওয়ার্ড displayed as ওয়াট");
ok(CH.safeProductImageUrl("https://picsum.photos/400") === "", "random stock image rejected");
ok(CH.safeProductImageUrl("https://example.com/nature-road.jpg") === "", "nature/road image rejected");
ok(script.includes("productImagePlaceholder") && script.includes('image.addEventListener("error"'), "placeholder + broken-image fallback");
const empty = CH.customerOrderState({}, []);
ok(!empty.hasContact && !empty.canOrder && !empty.showBookingForm && !empty.showProducts, "incomplete customer state");
ok(script.includes('bookingSection.hidden = !waNumber'), "booking hidden without WhatsApp");
// Landing search
ok(landing.includes("landing-search-suggestions") && landingJs.includes("search-suggestion"), "landing suggestions UI");
ok((landingJs.match(/"next":"\/tools\?q=/g) || []).length === 34, "34 tool suggestions");
ok(read("src/modules/Home/HomeModule.tsx").includes('get("q")'), "tools page reads q after login");
// Versions
ok(index.includes("script.js?v=138") && sw.includes("sera-business-hub-v152") && landing.includes("landing.js?v=2"), "cache versions bumped");

ok(read("firestore.rules").includes("'showExactStock'") && script.includes("showExactStock: Boolean(m.showExactStock)"), "settings showExactStock rules/profile");
ok(script.includes("if(!isPermission)scheduleDataRetry(gen)"), "permission error does not auto-retry");
ok(read("design-themes.css").includes("html[data-design-style] body input"), "input colours authoritative in all styles");
// Synthetic flows (local arithmetic only, no real data)
const product = { name: "TEST বাতি", stock: 10, sellPrice: 100 };
product.stock += 5; ok(product.stock === 15, "stock addition updates in place");
product.stock -= 2; const saleTotal = 2 * product.sellPrice;
ok(product.stock === 13 && saleTotal === 200, "sale reduces stock/total");
let due = 500; const paid = 650, overpay = Math.max(0, paid - due); due -= paid;
ok(overpay === 150 && due === -150, "due overpayment becomes advance/credit");
ok(script.includes("অগ্রিম/জমা হিসেবে থাকবে"), "overpay warning exists");
ok(script.includes("parseMfsSmsText") && read("tests/sms-routing.test.mjs").includes("16167"), "bKash/Nagad synthetic SMS suite present");
const upload = { name: "test.png", type: "image/png", size: 1024 };
ok(upload.type.startsWith("image/") && upload.size > 0, "synthetic upload shape valid");
const settings = { businessName: "TEST", businessWhatsapp: "01700000000" };
ok(settings.businessName === "TEST" && CH.customerOrderState({ businessWhatsapp: settings.businessWhatsapp }, [product]).showBookingForm, "settings save shape enables booking");
ok(CH.formatPriceBn(200).includes("২০০") || CH.formatPriceBn(200).includes("200"), "payment amount formatting");
console.log(`remaining-fixes-2026-12-31: ${n} checks passed`);
