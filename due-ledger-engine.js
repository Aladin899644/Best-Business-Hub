(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.SeraDueLedger = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

  function roundMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function normalizeDigits(raw) {
    return String(raw ?? "").replace(/[০-৯]/g, ch => String(BN_DIGITS.indexOf(ch)));
  }

  function cleanPhone(raw) {
    return normalizeDigits(raw).replace(/[^\d+]/g, "");
  }

  function normalizeBdMobile(raw) {
    let digits = normalizeDigits(raw).replace(/[^\d]/g, "");
    if (digits.startsWith("880") && digits.length >= 13) digits = digits.slice(2);
    if (digits.length === 10 && digits.startsWith("1")) digits = "0" + digits;
    return /^01[3-9]\d{8}$/.test(digits) ? digits : "";
  }

  function normalizeName(raw) {
    return String(raw ?? "").trim().replace(/\s+/g, " ");
  }

  function customerKeyFor(record) {
    const bdPhone = normalizeBdMobile(record?.phone || "");
    if (bdPhone) return "tel:" + bdPhone;
    const rawDigits = normalizeDigits(record?.phone || "").replace(/[^\d]/g, "");
    if (rawDigits.length >= 6) return "raw:" + rawDigits;
    const nm = normalizeName(record?.name || "").toLowerCase();
    return "name:" + (nm || "unknown");
  }

  function classifyEntry(record) {
    const amount = Math.max(0, roundMoney(record?.amount || 0));
    const entryType = String(record?.entryType || "").trim().toLowerCase();
    if (entryType === "payment") {
      return { kind: "payment", creditAmount: 0, paidAmount: amount, isLegacy: false };
    }
    if (entryType === "due") {
      return { kind: "due", creditAmount: amount, paidAmount: 0, isLegacy: false };
    }
    if (String(record?.status || "").toLowerCase() === "paid") {
      return { kind: "legacy_paid", creditAmount: amount, paidAmount: amount, isLegacy: true };
    }
    return { kind: "due", creditAmount: amount, paidAmount: 0, isLegacy: true };
  }

  function entryTimestampMs(record) {
    const raw = record?.paidAt || record?.createdAt || record?.updatedAt || "";
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    const parsed = Date.parse(String(raw));
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function entryDateIso(record) {
    const raw = record?.paidAt || record?.createdAt || "";
    if (raw) return String(raw);
    return "";
  }

  function generateReceiptNo(kind, nowInput) {
    const prefix = kind === "payment" ? "PAY" : "DUE";
    const dt = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    return `${prefix}-${y}${m}${d}-${suffix}`;
  }

  function buildCustomerAccounts(records) {
    const list = Array.isArray(records) ? records : [];
    const map = new Map();

    list.forEach((rec, idx) => {
      if (!rec) return;
      const key = customerKeyFor(rec);
      const cls = classifyEntry(rec);
      const ts = entryTimestampMs(rec);
      const cleanNm = normalizeName(rec.name || "");
      const cleanPh = normalizeBdMobile(rec.phone || "") || cleanPhone(rec.phone || "");

      let acc = map.get(key);
      if (!acc) {
        acc = {
          key,
          name: cleanNm || (cleanPh || "Unknown"),
          phone: cleanPh,
          totalDue: 0,
          totalPaid: 0,
          balance: 0,
          status: "paid",
          entryCount: 0,
          dueCount: 0,
          paymentCount: 0,
          lastTimestamp: 0,
          lastIso: "",
          lastEntry: null,
          entries: [],
          chronologicalEntries: []
        };
        map.set(key, acc);
      }

      if (cleanNm && (!acc.name || acc.name === "Unknown" || acc.name === acc.phone)) {
        acc.name = cleanNm;
      }
      if (cleanPh && !acc.phone) {
        acc.phone = cleanPh;
      }

      acc.totalDue = roundMoney(acc.totalDue + cls.creditAmount);
      acc.totalPaid = roundMoney(acc.totalPaid + cls.paidAmount);
      acc.entryCount += 1;
      if (cls.kind === "payment") acc.paymentCount += 1;
      else if (cls.kind === "legacy_paid") {
        acc.dueCount += 1;
        acc.paymentCount += 1;
      } else {
        acc.dueCount += 1;
      }

      const enriched = {
        ...rec,
        _customerKey: key,
        _kind: cls.kind,
        _creditAmount: cls.creditAmount,
        _paidAmount: cls.paidAmount,
        _isLegacy: cls.isLegacy,
        _ts: ts,
        _order: idx
      };

      acc.entries.push(enriched);
      if (ts >= acc.lastTimestamp) {
        acc.lastTimestamp = ts;
        acc.lastIso = entryDateIso(rec);
        acc.lastEntry = enriched;
      }
    });

    const kindRank = (k) => (k === "payment" ? 2 : k === "legacy_paid" ? 1 : 0);
    const sameCalendarDay = (tsA, tsB) => {
      if (!tsA || !tsB) return false;
      const dA = new Date(tsA);
      const dB = new Date(tsB);
      return dA.getFullYear() === dB.getFullYear() && dA.getMonth() === dB.getMonth() && dA.getDate() === dB.getDate();
    };
    const isMidnightUtc = (ts) => {
      if (!ts) return false;
      const d = new Date(ts);
      return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
    };

    const isZeroSeconds = (ts) => {
      if (!ts) return false;
      const d = new Date(ts);
      return d.getSeconds() === 0 && d.getMilliseconds() === 0;
    };

    const accounts = [];
    map.forEach(acc => {
      const chrono = [...acc.entries].sort((a, b) => {
        if (a._ts !== b._ts) {
          // If one entry was saved with a date-only midnight UTC timestamp on the same day,
          // or with a datetime-local value truncated to :00.000 within the same minute,
          // sort due before payment so remaining balance runs accurately.
          const sameDayMidnight = sameCalendarDay(a._ts, b._ts) && (isMidnightUtc(a._ts) !== isMidnightUtc(b._ts));
          const sameMinuteTruncated = Math.abs(a._ts - b._ts) < 60000
            && Math.floor(a._ts / 60000) === Math.floor(b._ts / 60000)
            && (isZeroSeconds(a._ts) !== isZeroSeconds(b._ts));
          if (sameDayMidnight || sameMinuteTruncated) {
            const kr = kindRank(a._kind) - kindRank(b._kind);
            if (kr !== 0) return kr;
          }
          return a._ts - b._ts;
        }
        const kr = kindRank(a._kind) - kindRank(b._kind);
        if (kr !== 0) return kr;
        return a._order - b._order;
      });
      let running = 0;
      chrono.forEach(item => {
        if (item._kind === "legacy_paid") {
          running = roundMoney(running);
        } else if (item._kind === "payment") {
          running = roundMoney(running - item._paidAmount);
        } else {
          running = roundMoney(running + item._creditAmount);
        }
        item._rawRunningBalance = running;
        item._advanceAmount = running < 0 ? Math.abs(running) : 0;
        item._runningBalance = Math.max(0, running);
      });

      acc.chronologicalEntries = chrono;
      acc.entries = [...chrono].reverse();
      acc.balance = Math.max(0, roundMoney(acc.totalDue - acc.totalPaid));
      acc.advance = acc.totalPaid > acc.totalDue ? roundMoney(acc.totalPaid - acc.totalDue) : 0;
      acc.status = acc.balance > 0 ? "due" : "paid";
      accounts.push(acc);
    });

    accounts.sort((a, b) => {
      if ((b.balance > 0) !== (a.balance > 0)) return b.balance > 0 ? 1 : -1;
      if (b.balance !== a.balance) return b.balance - a.balance;
      return b.lastTimestamp - a.lastTimestamp;
    });

    return accounts;
  }

  function computeSummary(records) {
    const accounts = buildCustomerAccounts(records);
    let totalOutstanding = 0;
    let totalDue = 0;
    let totalPaid = 0;
    let dueCustomers = 0;
    let paidCustomers = 0;
    let dueEntryCount = 0;
    let paymentCount = 0;

    accounts.forEach(acc => {
      totalOutstanding = roundMoney(totalOutstanding + acc.balance);
      totalDue = roundMoney(totalDue + acc.totalDue);
      totalPaid = roundMoney(totalPaid + acc.totalPaid);
      if (acc.balance > 0) dueCustomers += 1;
      else paidCustomers += 1;
    });

    (Array.isArray(records) ? records : []).forEach(rec => {
      const cls = classifyEntry(rec);
      if (cls.kind === "payment") paymentCount += 1;
      else if (cls.kind === "legacy_paid") {
        dueEntryCount += 1;
        paymentCount += 1;
      } else {
        dueEntryCount += 1;
      }
    });

    return {
      totalOutstanding,
      totalDue,
      totalPaid,
      totalCustomers: accounts.length,
      dueCustomers,
      paidCustomers,
      entryCount: Array.isArray(records) ? records.length : 0,
      dueEntryCount,
      paymentCount,
      accounts
    };
  }

  function isInPeriod(ts, period, nowInput) {
    if (!period || period === "all") return true;
    if (!ts) return false;
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return false;
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    if (period === "today") {
      return dt.getFullYear() === now.getFullYear()
        && dt.getMonth() === now.getMonth()
        && dt.getDate() === now.getDate();
    }
    if (period === "month") {
      return dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth();
    }
    if (period === "30d") {
      return (now.getTime() - dt.getTime()) <= 30 * 24 * 60 * 60 * 1000 && dt.getTime() <= now.getTime() + 86400000;
    }
    return true;
  }

  function filterRecords(records, opts = {}) {
    const search = normalizeDigits(opts.search || "").trim().toLowerCase();
    const status = String(opts.status || "all").toLowerCase();
    const period = String(opts.period || "all").toLowerCase();
    const now = opts.now || new Date();

    return (Array.isArray(records) ? records : []).filter(rec => {
      const cls = classifyEntry(rec);
      const ts = entryTimestampMs(rec);
      if (!isInPeriod(ts, period, now)) return false;
      if (status === "due" && cls.kind !== "due") return false;
      if (status === "paid" && cls.kind === "due") return false;
      if (search) {
        const hay = normalizeDigits([
          rec?.name || "",
          rec?.phone || "",
          rec?.note || "",
          rec?.receiptNo || "",
          rec?.paymentMethod || ""
        ].join(" ")).toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  function filterAccounts(accounts, opts = {}) {
    const search = normalizeDigits(opts.search || "").trim().toLowerCase();
    const status = String(opts.status || "all").toLowerCase();
    const period = String(opts.period || "all").toLowerCase();
    const now = opts.now || new Date();

    return (Array.isArray(accounts) ? accounts : []).filter(acc => {
      if (status === "due" && !(acc.balance > 0)) return false;
      if (status === "paid" && acc.balance > 0) return false;
      if (period !== "all") {
        const hasPeriodHit = (acc.entries || []).some(e => isInPeriod(e._ts, period, now));
        if (!hasPeriodHit) return false;
      }
      if (search) {
        const notes = (acc.entries || []).map(e => `${e.note || ""} ${e.receiptNo || ""}`).join(" ");
        const hay = normalizeDigits(`${acc.name || ""} ${acc.phone || ""} ${notes}`).toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  function buildReminderMessage({ customerName, balance, totalDue, totalPaid, shopName, shopPhone, lang }) {
    const nm = normalizeName(customerName || "") || (lang === "en" ? "Customer" : "গ্রাহক");
    const shop = normalizeName(shopName || "") || (lang === "en" ? "Sera Business Hub" : "সেরা বিজনেস হাব");
    const bal = roundMoney(balance || 0);
    const due = roundMoney(totalDue || 0);
    const paid = roundMoney(totalPaid || 0);
    const contact = cleanPhone(shopPhone || "");

    if (lang === "en") {
      if (bal <= 0) {
        return `Assalamu Alaikum ${nm}, thank you! Your due account at ${shop} is fully settled (Total Paid: Tk ${paid}, Current Due: Tk 0).${contact ? " Contact: " + contact : ""}`;
      }
      return `Assalamu Alaikum ${nm}, gentle reminder from ${shop}: Total Credit Tk ${due}, Paid Tk ${paid}, Current Due Tk ${bal}. Please clear at your convenience.${contact ? " Contact: " + contact : ""}`;
    }

    if (bal <= 0) {
      return `আসসালামু আলাইকুম ${nm}, ধন্যবাদ! ${shop}-এ আপনার সব বাকি পরিশোধিত হয়েছে (মোট জমা: ৳${paid}, বর্তমান বাকি: ৳0)।${contact ? " যোগাযোগ: " + contact : ""}`;
    }
    return `আসসালামু আলাইকুম ${nm}, ${shop} থেকে বিনীত রিমাইন্ডার: মোট বাকি ৳${due}, মোট জমা ৳${paid}, বর্তমান বকেয়া ৳${bal}। সুবিধামতো পরিশোধ করার অনুরোধ রইল।${contact ? " যোগাযোগ: " + contact : ""}`;
  }

  function buildSmsHref(phone, message) {
    const bd = normalizeBdMobile(phone || "");
    const target = bd ? `+88${bd}` : cleanPhone(phone || "");
    if (!target) return "";
    return `sms:${target}?body=${encodeURIComponent(String(message || ""))}`;
  }

  function buildWhatsAppHref(phone, message) {
    const bd = normalizeBdMobile(phone || "");
    let digits = "";
    if (bd) {
      digits = `88${bd}`;
    } else {
      const cleaned = normalizeDigits(phone || "").replace(/[^\d]/g, "");
      if (cleaned.length >= 10) digits = cleaned;
    }
    if (!digits) return "";
    return `https://wa.me/${digits}?text=${encodeURIComponent(String(message || ""))}`;
  }

  function escapeXml(value) {
    return String(value ?? "").replace(/[&<>"']/g, m => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[m]));
  }

  function csvCell(value) {
    let str = String(value ?? "").replace(/\r?\n/g, " ");
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  function buildCsv(accounts, transactions, lang) {
    const isEn = lang === "en";
    const lines = [];
    lines.push([
      isEn ? "Section" : "অংশ",
      isEn ? "Receipt / Key" : "রসিদ নং",
      isEn ? "Customer Name" : "কাস্টমারের নাম",
      isEn ? "Mobile" : "মোবাইল",
      isEn ? "Type / Status" : "ধরন / অবস্থা",
      isEn ? "Total Due / Debit" : "মোট বাকি",
      isEn ? "Total Paid / Credit" : "মোট জমা",
      isEn ? "Balance" : "অবশিষ্ট বাকি",
      isEn ? "Method" : "মাধ্যম",
      isEn ? "Date & Time" : "তারিখ ও সময়",
      isEn ? "Note" : "নোট"
    ].map(csvCell).join(","));

    (Array.isArray(accounts) ? accounts : []).forEach(acc => {
      lines.push([
        isEn ? "Customer Summary" : "কাস্টমার হিসাব",
        acc.key,
        acc.name,
        acc.phone,
        acc.balance > 0 ? (isEn ? "Due" : "বাকি") : (isEn ? "Paid" : "পরিশোধিত"),
        acc.totalDue,
        acc.totalPaid,
        acc.balance,
        "",
        acc.lastIso || "",
        ""
      ].map(csvCell).join(","));
    });

    (Array.isArray(transactions) ? transactions : []).forEach(tx => {
      const cls = classifyEntry(tx);
      const typeLabel = cls.kind === "payment"
        ? (isEn ? "Payment Received" : "টাকা জমা")
        : cls.kind === "legacy_paid"
          ? (isEn ? "Settled (Legacy)" : "পরিশোধিত")
          : (isEn ? "Credit Given" : "বাকি দেওয়া");
      lines.push([
        isEn ? "Transaction" : "লেনদেন",
        tx.receiptNo || tx.id || "",
        tx.name || "",
        tx.phone || "",
        typeLabel,
        cls.creditAmount,
        cls.paidAmount,
        tx._runningBalance ?? "",
        tx.paymentMethod || "",
        entryDateIso(tx),
        tx.note || ""
      ].map(csvCell).join(","));
    });

    return "\uFEFF" + lines.join("\r\n");
  }

  function buildExcelHtml(accounts, transactions, meta = {}) {
    const isEn = meta.lang === "en";
    const shopName = normalizeName(meta.shopName || "") || (isEn ? "Sera Business Hub" : "সেরা বিজনেস হাব");
    const generatedAt = meta.generatedAt || new Date().toISOString();
    const sum = computeSummary(transactions || []);
    const accList = Array.isArray(accounts) ? accounts : sum.accounts;
    const txList = Array.isArray(transactions) ? transactions : [];

    const accRows = accList.map((a, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeXml(a.name)}</td>
        <td style="mso-number-format:'\\@'">${escapeXml(a.phone)}</td>
        <td>${a.totalDue}</td>
        <td>${a.totalPaid}</td>
        <td>${a.balance}</td>
        <td>${escapeXml(a.balance > 0 ? (isEn ? "Due" : "বাকি") : (isEn ? "Paid" : "পরিশোধিত"))}</td>
        <td>${escapeXml(a.lastIso || "")}</td>
      </tr>`).join("");

    const txRows = txList.map((t, idx) => {
      const cls = classifyEntry(t);
      const label = cls.kind === "payment"
        ? (isEn ? "Payment" : "টাকা জমা")
        : cls.kind === "legacy_paid"
          ? (isEn ? "Paid (Legacy)" : "পরিশোধিত")
          : (isEn ? "Due Given" : "বাকি দেওয়া");
      return `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeXml(t.receiptNo || t.id || "")}</td>
        <td>${escapeXml(t.name || "")}</td>
        <td style="mso-number-format:'\\@'">${escapeXml(t.phone || "")}</td>
        <td>${escapeXml(label)}</td>
        <td>${cls.creditAmount}</td>
        <td>${cls.paidAmount}</td>
        <td>${escapeXml(t.paymentMethod || "")}</td>
        <td>${escapeXml(entryDateIso(t))}</td>
        <td>${escapeXml(t.note || "")}</td>
      </tr>`;
    }).join("");

    return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<style>
  body { font-family: "Noto Sans Bengali", Arial, sans-serif; font-size: 12px; }
  table { border-collapse: collapse; margin-bottom: 18px; width: 100%; }
  th { background: #1d4ed8; color: #ffffff; font-weight: bold; border: 1px solid #cbd5e1; padding: 6px; text-align: left; }
  td { border: 1px solid #cbd5e1; padding: 5px; }
  h2 { margin: 8px 0 4px; color: #0f172a; }
  .meta { color: #475569; margin-bottom: 12px; }
</style>
</head>
<body>
  <h2>${escapeXml(shopName)} — ${escapeXml(isEn ? "Due Ledger Report" : "বাকি খাতা রিপোর্ট")}</h2>
  <p class="meta">${escapeXml(isEn ? "Generated" : "তৈরির সময়")}: ${escapeXml(generatedAt)} | ${escapeXml(isEn ? "Outstanding Due" : "মোট বাকি")}: ${sum.totalOutstanding} | ${escapeXml(isEn ? "Total Credit" : "মোট বাকি দেওয়া")}: ${sum.totalDue} | ${escapeXml(isEn ? "Total Collected" : "মোট আদায়")}: ${sum.totalPaid}</p>
  <h3>${escapeXml(isEn ? "Customer Accounts" : "কাস্টমার ভিত্তিক হিসাব")}</h3>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>${escapeXml(isEn ? "Customer Name" : "কাস্টমারের নাম")}</th>
        <th>${escapeXml(isEn ? "Mobile" : "মোবাইল নম্বর")}</th>
        <th>${escapeXml(isEn ? "Total Due" : "মোট বাকি দেওয়া")}</th>
        <th>${escapeXml(isEn ? "Total Paid" : "মোট জমা")}</th>
        <th>${escapeXml(isEn ? "Current Balance" : "বর্তমান বাকি")}</th>
        <th>${escapeXml(isEn ? "Status" : "অবস্থা")}</th>
        <th>${escapeXml(isEn ? "Last Activity" : "সর্বশেষ লেনদেন")}</th>
      </tr>
    </thead>
    <tbody>${accRows}</tbody>
  </table>
  <h3>${escapeXml(isEn ? "All Transactions" : "সব লেনদেন")}</h3>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>${escapeXml(isEn ? "Receipt No" : "রসিদ নং")}</th>
        <th>${escapeXml(isEn ? "Customer Name" : "কাস্টমারের নাম")}</th>
        <th>${escapeXml(isEn ? "Mobile" : "মোবাইল নম্বর")}</th>
        <th>${escapeXml(isEn ? "Type" : "ধরন")}</th>
        <th>${escapeXml(isEn ? "Credit (+)" : "বাকি (+)")}</th>
        <th>${escapeXml(isEn ? "Paid (-)" : "জমা (-)")}</th>
        <th>${escapeXml(isEn ? "Method" : "মাধ্যম")}</th>
        <th>${escapeXml(isEn ? "Date & Time" : "তারিখ ও সময়")}</th>
        <th>${escapeXml(isEn ? "Note" : "নোট")}</th>
      </tr>
    </thead>
    <tbody>${txRows}</tbody>
  </table>
</body>
</html>`;
  }

  return {
    roundMoney,
    normalizeDigits,
    cleanPhone,
    normalizeBdMobile,
    normalizeName,
    customerKeyFor,
    classifyEntry,
    entryTimestampMs,
    entryDateIso,
    generateReceiptNo,
    buildCustomerAccounts,
    computeSummary,
    isInPeriod,
    filterRecords,
    filterAccounts,
    buildReminderMessage,
    buildSmsHref,
    buildWhatsAppHref,
    escapeXml,
    csvCell,
    buildCsv,
    buildExcelHtml
  };
});
