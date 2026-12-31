import assert from "node:assert";
import fs from "node:fs";
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const index = read("index.html"), script = read("script.js"), css = read("style.css");
const landing = read("landing.html"), design = read("design-themes.css");
const server = read("server.js"), sw = read("service-worker.js"), rules = read("firestore.rules");
let n = 0; const ok = (v, m) => { assert(v, m); n++; };

// Conditional fields: label must never sit alone without its box.
ok(!script.includes("colorSelect.hidden=!pageBased"), "computer colour/pages not hidden");
ok(script.includes("colorSelect.disabled=!pageBased") && script.includes("quantityInput.required=pageBased"), "computer fields visible-disabled until print service");
ok(!script.includes("paySel.hidden=!isPayment"), "due payment method not hidden");
ok(script.includes("paySel.disabled=!isPayment"), "due payment visible-disabled until payment entry");
ok(css.includes("input:disabled") && css.includes("border-style:dashed"), "disabled fields still look like boxes");
// Select truncation + sidebar clipping/overlap.
ok(css.includes("minmax(min(215px,100%),1fr)"), "form columns wide enough for payment text");
ok(css.includes(".inline-form select") && css.includes("padding-right:36px"), "select text clears dropdown arrow");
ok(css.includes(".sidebar .u-name{white-space:normal"), "profile name wraps, no ellipsis clip");
ok(css.includes(".sidebar-shop-status strong{flex:1 1 120px"), "shop type wraps beside label");
ok(css.includes(".sidebar .auth-box{flex-shrink:0"), "profile block cannot be overlapped");
// Search suggestion contrast in every style.
ok(design.includes("body .search-suggestions .search-suggestion{background:transparent;color:var(--sera-ink)"), "suggestion ink beats .search button inherit");
ok(design.includes(".search-suggestion.is-active{background:var(--sera-accent);color:var(--sera-on-accent)"), "active suggestion accent pair");
ok(landing.includes(".search .search-suggestion{"), "landing suggestion base specificity raised");
// Customer FAQ copy follows contact completeness.
ok(index.includes('id="customer-faq-order"') && index.includes('id="customer-faq-service"'), "FAQ answers addressable");
ok(script.includes("যোগাযোগের নম্বর এখনো দেওয়া হয়নি, তাই এখন অনলাইনে অর্ডার করা যাবে না"), "incomplete FAQ does not promise WhatsApp order");
ok(script.includes("WhatsApp নম্বর এখনো দেওয়া হয়নি, তাই অনলাইন অর্ডার ফর্ম চালু নেই"), "call-only FAQ copy");
// LOGIN_SUCCESS / IP exposure.
ok(script.includes('LOGIN_SUCCESS:"সফল লগইন"'), "activity type in Bengali, not raw code");
ok(script.includes("ev.ipMasked||maskIp(ev.ip)"), "activity IP masked in UI");
ok(server.includes("ipMasked:") && server.includes("details: String(details || \"\").replace"), "security-events API returns no raw IP");
// Share link carries opaque public id, never account UID.
ok(script.includes("ensurePublicShopId") && script.includes("/customer?shop=${encodeURIComponent(ensurePublicShopId())}"), "share link uses opaque shop id");
ok(!script.includes("/customer?shop=${encodeURIComponent(targetUid)}"), "share link no longer embeds UID");
ok(script.includes("p.publicShopId === shopUid || p.ownerUid === shopUid"), "opaque link resolves, legacy link still works");
ok(server.includes("ownerUid: _o, id: _i") && server.includes("publicShopId: shopIdByOwner.get(_owner)"), "public API strips owner UID");
ok(rules.includes("'^shop_[a-f0-9]{16,32}$'"), "rules validate publicShopId");
// Customer online-products intro + FAQ copy follows contact state:
// no WhatsApp promise when the shop has no WhatsApp/contact number.
ok(index.includes('id="customer-products-intro"'), "products intro addressable");
ok(script.includes("পছন্দের পণ্যের নিচে কল বাটনে চাপ দিয়ে দোকানে কল করে অর্ডার করুন"), "call-only products intro");
ok(script.includes("দোকানের যোগাযোগের নম্বর এখনো দেওয়া হয়নি, তাই এই পেজ থেকে এখন অর্ডার করা যাবে না"), "no-contact products intro makes no WhatsApp promise");
ok(index.includes('id="customer-faq-banking"') && index.includes('id="customer-faq-price"'), "banking/price FAQ addressable");
ok(script.includes("চার্জ ও সীমা দোকানে এসে জেনে নিন") && script.includes("দোকানে এসে দাম জেনে নিন"), "no-contact FAQ copy");
ok(design.includes(".sidebar-shop-status strong,") && design.includes("color:var(--sera-sidebar-ink);opacity:1"), "sidebar shop type uses sidebar ink in all styles");
// Cache markers consistent everywhere.
for (const [name, s] of [["index", index], ["sw", sw], ["server", server]]) {
  ok(s.includes("script.js?v=136") || name === "server", `${name} script marker`);
}
ok(index.includes("style.css?v=115") && index.includes("design-themes.css?v=10"), "index css markers bumped");
ok(sw.includes("sera-business-hub-v150") && sw.includes("style.css?v=115") && sw.includes("design-themes.css?v=10"), "SW precache markers match");
ok(server.includes('"script.js": "136"') && server.includes('"style.css": "115"') && server.includes('"design-themes.css": "10"'), "server immutable versions match");
console.log(`live-remaining-2026-12-31: ${n} checks passed`);
