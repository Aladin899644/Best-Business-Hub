import assert from "node:assert/strict";
import fs from "node:fs";

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1; };

const data = fs.readFileSync("src/data/applicationPortals.ts", "utf8");
const home = fs.readFileSync("src/modules/Home/HomeModule.tsx", "utf8");
const types = fs.readFileSync("src/types/index.ts", "utf8");
const service = fs.readFileSync("lib/application-portals-service.js", "utf8");

const categories = [
  "সরকারি সেবা", "সরকারি চাকরি", "বেসরকারি চাকরি", "ভর্তি", "শিক্ষা",
  "স্কলারশিপ", "ভূমি ও আইন", "ব্যাংক ও কর", "স্বাস্থ্য ও সমাজসেবা", "যানবাহন ও ইউটিলিটি"
];
for (const cat of categories) {
  ok(data.includes(`"${cat}"`), `data category ${cat}`);
  ok(types.includes(`"${cat}"`), `type category ${cat}`);
  ok(service.includes(`"${cat}"`), `auto-updater category ${cat}`);
}
ok(data.includes("PORTAL_CATEGORIES"), "single category list exported");
ok(home.includes("PORTAL_CATEGORIES.map"), "UI renders all categories");
ok(home.includes("সকল আবেদন পোর্টাল ও ওয়েবসাইট"), "section heading");
ok(/খুলুন\s*\n\s*<ExternalLink/.test(home), "খুলুন opens website");
ok(/href=\{item\.url\}[\s\S]{0,200}target="_blank"/.test(home), "portal link new tab");
ok(home.includes("runLiveSync"), "auto update wired");
ok(service.includes("syncFromLiveFeeds"), "auto updater service");
ok(service.includes("application-portals.json"), "auto-discovered append store");
ok(data.includes("append new verified portals"), "extensible data file note");

const ids = [...data.matchAll(/\bp\(\s*"([^"]+)"/g)].map((m) => m[1]);
const urls = [...data.matchAll(/"(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
ok(ids.length >= 90, `at least 90 portals, got ${ids.length}`);
ok(new Set(ids).size === ids.length, "portal ids unique");
ok(new Set(urls).size === urls.length, "portal urls unique");
for (const url of urls) ok(url.startsWith("https://") || url.includes("educationboardresults"), `https url ${url}`);

for (const must of [
  "services.nidw.gov.bd", "bdris.gov.bd", "epassport.gov.bd", "visa.gov.bd",
  "pcc.police.gov.bd", "mutation.land.gov.bd", "etaxnbr.gov.bd",
  "etradelicense.gov.bd", "bsp.brta.gov.bd", "dss.bhata.gov.bd",
  "surokkha.gov.bd", "bpsc.gov.bd", "xiclassadmission.gov.bd",
  "dhakaeducationboard.gov.bd", "bkash.com", "nagad.com.bd"
]) ok(data.includes(must), `portal present ${must}`);

console.log(`application-portals: ${checks} checks passed (${ids.length} portals)`);
