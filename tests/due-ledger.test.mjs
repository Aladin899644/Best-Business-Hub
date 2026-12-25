import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const dueEngine = require("../due-ledger-engine.js");

test("Rahim scenario: 5000 credit -> 2000 partial -> 3000 full payment -> balance 0", () => {
  const entries = [
    {
      id: "d1",
      name: "রহিম",
      phone: "01712345678",
      amount: 5000,
      status: "due",
      entryType: "due",
      paymentMethod: "due",
      note: "চাল ও তেল",
      receiptNo: "DUE-20261219-1001",
      createdAt: "2026-12-19T08:00:00.000Z"
    }
  ];

  let summary = dueEngine.computeSummary(entries);
  assert.equal(summary.totalOutstanding, 5000);
  assert.equal(summary.dueCustomers, 1);
  assert.equal(summary.accounts[0].balance, 5000);

  // Rahim pays 2,000 partial
  entries.push({
    id: "p1",
    name: "রহিম",
    phone: "+8801712345678",
    amount: 2000,
    status: "paid",
    entryType: "payment",
    paymentMethod: "cash",
    note: "কিস্তি ১",
    receiptNo: "PAY-20261219-2001",
    paidAt: "2026-12-19T12:00:00.000Z",
    createdAt: "2026-12-19T12:00:00.000Z"
  });

  summary = dueEngine.computeSummary(entries);
  assert.equal(summary.totalCustomers, 1, "Same customer phone should merge into one account");
  assert.equal(summary.accounts[0].totalDue, 5000);
  assert.equal(summary.accounts[0].totalPaid, 2000);
  assert.equal(summary.accounts[0].balance, 3000);
  assert.equal(summary.accounts[0].status, "due");
  assert.equal(summary.accounts[0].chronologicalEntries[0]._runningBalance, 5000);
  assert.equal(summary.accounts[0].chronologicalEntries[1]._runningBalance, 3000);

  // Rahim pays remaining 3,000 via bKash
  entries.push({
    id: "p2",
    name: "রহিম ভাই",
    phone: "০১৭১২৩৪৫৬৭৮",
    amount: 3000,
    status: "paid",
    entryType: "payment",
    paymentMethod: "bkash",
    note: "সম্পূর্ণ পরিশোধ",
    receiptNo: "PAY-20261219-3001",
    paidAt: "2026-12-19T18:00:00.000Z",
    createdAt: "2026-12-19T18:00:00.000Z"
  });

  summary = dueEngine.computeSummary(entries);
  assert.equal(summary.totalCustomers, 1, "Bengali digits phone should match the same customer");
  assert.equal(summary.totalOutstanding, 0);
  assert.equal(summary.dueCustomers, 0);
  assert.equal(summary.paidCustomers, 1);
  assert.equal(summary.accounts[0].balance, 0);
  assert.equal(summary.accounts[0].status, "paid");
  assert.equal(summary.accounts[0].chronologicalEntries[2]._runningBalance, 0);
});

test("Legacy records without entryType reconcile with zero double counting", () => {
  const entries = [
    { id: "l1", name: "ফোফো", phone: "", amount: 100, status: "due", createdAt: "2026-12-17T10:00:00Z" },
    { id: "l2", name: "করিম", phone: "01811112222", amount: 450, status: "paid", paymentMethod: "cash", createdAt: "2026-12-10T10:00:00Z" }
  ];
  const summary = dueEngine.computeSummary(entries);
  assert.equal(summary.totalDue, 550);
  assert.equal(summary.totalPaid, 450);
  assert.equal(summary.totalOutstanding, 100);
  const fofo = summary.accounts.find(a => a.name === "ফোফো");
  const karim = summary.accounts.find(a => a.name === "করিম");
  assert.equal(fofo.balance, 100);
  assert.equal(karim.balance, 0);
});

test("Correcting (editing) or deleting a transaction recalculates balance cleanly", () => {
  const entries = [
    { id: "c1", name: "সালমা", phone: "01999888777", amount: 1500, status: "due", entryType: "due", createdAt: "2026-12-18T09:00:00Z" },
    { id: "c2", name: "সালমা", phone: "01999888777", amount: 1000, status: "paid", entryType: "payment", paymentMethod: "nagad", createdAt: "2026-12-18T15:00:00Z" }
  ];
  assert.equal(dueEngine.computeSummary(entries).totalOutstanding, 500);

  // Edit wrong credit amount from 1500 -> 1200
  entries[0].amount = 1200;
  entries[0].updatedAt = "2026-12-19T00:00:00Z";
  assert.equal(dueEngine.computeSummary(entries).totalOutstanding, 200);

  // Delete wrong payment
  entries.splice(1, 1);
  assert.equal(dueEngine.computeSummary(entries).totalOutstanding, 1200);
});

test("SMS and WhatsApp reminders build safe links and messages", () => {
  const msg = dueEngine.buildReminderMessage({
    customerName: "রহিম",
    balance: 3000,
    totalDue: 5000,
    totalPaid: 2000,
    shopName: "সেরা স্টোর",
    shopPhone: "01700000000",
    lang: "bn"
  });
  assert.match(msg, /রহিম/);
  assert.match(msg, /3000/);
  assert.equal(dueEngine.buildSmsHref("01712345678", msg).startsWith("sms:+8801712345678?body="), true);
  assert.equal(dueEngine.buildWhatsAppHref("01712345678", msg).startsWith("https://wa.me/8801712345678?text="), true);
  assert.equal(dueEngine.buildWhatsAppHref("", msg), "");
});

test("Filters, CSV formula-injection neutralization, and Excel export work", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const entries = [
    { id: "e1", name: "=HYPERLINK(\"bad\")", phone: "01711223344", amount: 800, status: "due", entryType: "due", note: "today note", createdAt: "2026-12-19T08:00:00Z" },
    { id: "e2", name: "নাসির", phone: "01611223344", amount: 500, status: "paid", entryType: "payment", note: "old", createdAt: "2026-10-01T08:00:00Z" }
  ];
  const todayHits = dueEngine.filterRecords(entries, { period: "today", now });
  assert.equal(todayHits.length, 1);
  assert.equal(todayHits[0].id, "e1");

  const summary = dueEngine.computeSummary(entries);
  const csv = dueEngine.buildCsv(summary.accounts, entries, "bn");
  assert.equal(csv.startsWith("\uFEFF"), true, "CSV must start with UTF-8 BOM for Excel Bangla support");
  assert.match(csv, /'=HYPERLINK/, "CSV cells starting with = must be escaped against formula injection");

  const xls = dueEngine.buildExcelHtml(summary.accounts, entries, { shopName: "সেরা বিজনেস হাব", lang: "bn" });
  assert.match(xls, /urn:schemas-microsoft-com:office:excel/);
  assert.match(xls, /&quot;bad&quot;/, "Excel HTML must escape special characters");
});

test("firebase-blueprint.json and firestore.rules stay synced for dueLedger", () => {
  const blueprint = JSON.parse(fs.readFileSync("firebase-blueprint.json", "utf8"));
  const rules = fs.readFileSync("firestore.rules", "utf8");
  const props = Object.keys(blueprint.entities.DueRecord.properties);
  for (const field of ["entryType", "receiptNo", "sourceColl", "sourceId", "paidAt", "updatedAt"]) {
    assert.equal(props.includes(field), true, `Blueprint missing ${field}`);
    assert.equal(rules.includes(`'${field}'`), true, `firestore.rules missing ${field}`);
  }
  assert.match(rules, /existing\(\)\.uid == request\.auth\.uid/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
});

test("Every due/sales entry date is clear and Due Ledger has All + per-customer PDF", () => {
  const script = fs.readFileSync("script.js", "utf8");
  const index = fs.readFileSync("index.html", "utf8");
  const style = fs.readFileSync("style.css", "utf8");
  assert.match(index, /id="due-export-pdf"[^>]*>.*সব কাস্টমার PDF/s);
  assert.match(script, /dueCustomerPdf:"কাস্টমার PDF"/);
  assert.match(script, /class="small-btn due-customer-pdf-btn" data-key=/);
  assert.match(script, /due-customer-pdf-btn[\s\S]*exportDuePdf\(dueCustomerPdf\.dataset\.key\)/);
  assert.match(script, /dueEntryDates:"প্রতিটি এন্ট্রির তারিখ"/);
  assert.match(script, /acc\.chronologicalEntries\|\|\[\]\)\.map\(e=>`<span class="entry-date"/);
  assert.match(script, /class="entry-date"><i class="fa-regular fa-calendar-days"><\/i> \$\{escapeHtml\(formatDate\(s\.date/);
  assert.match(script, /t\("dueEntryDates"\),t\("status"\)/);
  assert.match(script, /formatPdfDate\(e\.paidAt\|\|e\.createdAt/);
  assert.match(style, /\.entry-date\{[^}]*font-weight:800/);
  assert.match(script, /orientation:acc\?"portrait":"landscape"/);
  assert.match(script, /\[4,14,12,26,8,12,12,12\]/);
});
