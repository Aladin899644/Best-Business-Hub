// SMS routing tests: extract the real parser functions from script.js / server.js
// and exercise them in isolation (no Firebase, no network).
import { readFileSync } from "node:fs";
import assert from "node:assert";

const root = new URL("..", import.meta.url).pathname;
const clientSrc = readFileSync(root + "script.js", "utf8");
const serverSrc = readFileSync(root + "server.js", "utf8");

function sliceBetween(src, startMarker, endMarker) {
  const i = src.indexOf(startMarker);
  const j = src.indexOf(endMarker, i);
  assert(i >= 0 && j > i, `markers not found: ${startMarker}`);
  return src.slice(i, j);
}

// --- Client parser (SMS paste boxes) ---
const clientCode = sliceBetween(clientSrc, "function normalizeBdDigits", "async function walletApiHeaders");
const moduleData = { bkash: [], nagad: [], due: [], printOrders: [], schoolStudents: [] };
// User has bKash AND Nagad on the SAME number: routing must use
// sender/brand text, never the phone number.
const shopPaymentSettings = { bkash: "01711111111", nagad: "01711111111" };
const client = new Function(
  "moduleData",
  "shopPaymentSettings",
  clientCode + "\nreturn { parseMfsSmsText, parseMfsSmsBatch, walletExistingTrxSet };"
)(moduleData, shopPaymentSettings);

const types = [
  ["Cash In", "cash-in"],
  ["Cash Out", "cash-out"],
  ["Send Money", "send-money"],
  ["Bill Pay", "bill-pay"],
  ["Payment", "payment"],
];
let n = 0;
for (const [label, type] of types) {
  n++;
  // Nagad SMS pasted in Nagad box (says TrxID, the old misroute case)
  const ng = client.parseMfsSmsText(
    `Nagad ${label} Tk 100 from 01700000000. TrxID TESTNG${n}AAAA. Balance Tk 500.`,
    "nagad"
  );
  assert(ng && ng.provider === "nagad" && ng.type === type && ng.amount === 100, `nagad ${label}: ${JSON.stringify(ng)}`);
  // bKash SMS pasted in bKash box
  const bk = client.parseMfsSmsText(
    `bKash ${label} Tk 100 from 01700000000. TrxID TESTBK${n}AAAA. Balance Tk 500.`,
    "bkash"
  );
  assert(bk && bk.provider === "bkash" && bk.type === type, `bkash ${label}: ${JSON.stringify(bk)}`);
  // No brand word: trust the box it was pasted into
  const plainNg = client.parseMfsSmsText(`${label} Tk 50 from 01700000000. TrxID PLAINNG${n}AA.`, "nagad");
  assert(plainNg.provider === "nagad", `plain in nagad box ${label}`);
  const plainBk = client.parseMfsSmsText(`${label} Tk 50 from 01700000000. TxnId PLAINBK${n}AA.`, "bkash");
  assert(plainBk.provider === "bkash", `plain in bkash box ${label}`);
  // Explicit other brand auto-routes to the right wallet
  const cross = client.parseMfsSmsText(`Nagad ${label} Tk 70 from 01700000000. TxnId CROSSNG${n}AA.`, "bkash");
  assert(cross.provider === "nagad", `cross-brand ${label}`);
}

// Bill Pay name must not be "Bill: 017..."
const bill = client.parseMfsSmsText("bKash Bill Pay Tk 200 to 01700000000 TrxID BILLTEST01. Balance Tk 300.", "bkash");
assert(bill && !/^Bill: 01/.test(bill.name), `bill name: ${bill && bill.name}`);
const bill2 = client.parseMfsSmsText("Bill Pay Tk 200 to DESCO TrxID BILLTEST02.", "bkash");
assert(bill2 && bill2.name === "Bill: DESCO", `bill biller name: ${bill2 && bill2.name}`);

// Duplicate protection helpers: batch dedupe + existing TrxID set per wallet
const dupBatch = client.parseMfsSmsBatch(
  "Nagad Cash In Tk 100 from 01700000000. TrxID DUPTEST001.\n\nNagad Cash In Tk 100 from 01700000000. TrxID DUPTEST001.",
  "nagad"
);
assert(dupBatch.length === 1, `batch dedupe: ${dupBatch.length}`);
moduleData.nagad = [{ note: "TrxID: DUPTEST001 · SMS Auto" }];
moduleData.bkash = [];
assert(client.walletExistingTrxSet("nagad").has("DUPTEST001"));
assert(!client.walletExistingTrxSet("bkash").has("DUPTEST001"), "duplicate set is per-wallet");

// Invalid SMS -> no items (UI shows Bengali error)
assert(client.parseMfsSmsBatch("hello world, no transaction here", "nagad").length === 0);
assert(client.parseMfsSmsBatch("", "bkash").length === 0);

// --- Server parser (webhook) ---
const serverHelpers = sliceBetween(serverSrc, "function normalizeBdMobileServer", "function parseMfsSmsServer");
const serverParser = sliceBetween(serverSrc, "function parseMfsSmsServer", 'app.get("/api/wallet/agent-link"');
const server = new Function(serverHelpers + "\n" + serverParser + "\nreturn { parseMfsSmsServer, parseMfsSmsBatchServer };")();
const link = { bkashNumber: "01711111111", nagadNumber: "01711111111" }; // same number both wallets

for (const [label, type] of types) {
  const ng = server.parseMfsSmsServer(`Nagad ${label} Tk 100 from 01700000000. TrxID SRVNG${type}.`, { link, providerHint: "nagad" });
  assert(ng && ng.provider === "nagad" && ng.type === type, `server nagad ${label}: ${JSON.stringify(ng)}`);
  const bk = server.parseMfsSmsServer(`bKash ${label} Tk 100 from 01700000000. TrxID SRVBK${type}.`, { link, providerHint: "bkash" });
  assert(bk && bk.provider === "bkash" && bk.type === type, `server bkash ${label}`);
  // No brand: webhook URL provider hint decides (Nagad forwarder URL)
  const hinted = server.parseMfsSmsServer(`${label} Tk 100 from 01700000000. TrxID SRVHINT${type}.`, { link, providerHint: "nagad" });
  assert(hinted.provider === "nagad", `server hint ${label}`);
  // Sender short-code decides
  const bySender = server.parseMfsSmsServer(`${label} Tk 100 from 01700000000. TxnId SRVSEND${type}.`, { link, sender: "16167" });
  assert(bySender.provider === "nagad", `server sender ${label}`);
}
const srvBill = server.parseMfsSmsServer("bKash Bill Pay Tk 200 to 01700000000 TrxID SRVBILL01.", { link, providerHint: "bkash" });
assert(srvBill && !/^Bill: 01/.test(srvBill.name), `server bill name: ${srvBill && srvBill.name}`);
assert(server.parseMfsSmsServer("random text without money", { link }) === null, "server invalid SMS");

// Same agent number + same customer number in both SMS: brand/sender decides.
const sameBk = client.parseMfsSmsText("bKash Cash In Tk 100 from 01700000000. TrxID SAMENUMB01.", "nagad");
assert(sameBk.provider === "bkash", "same-number bKash SMS routes to bKash");
const sameNg = client.parseMfsSmsText("Nagad Cash In Tk 100 from 01700000000. TrxID SAMENUMN01.", "bkash");
assert(sameNg.provider === "nagad", "same-number Nagad SMS routes to Nagad");
const sameSrvBk = server.parseMfsSmsServer("Cash In Tk 100 from 01700000000. TrxID SAMESRVB01.", { link, sender: "16247", receiver: "01711111111" });
assert(sameSrvBk.provider === "bkash", "server same-number, sender 16247 -> bKash");
const sameSrvNg = server.parseMfsSmsServer("Cash In Tk 100 from 01700000000. TrxID SAMESRVN01.", { link, sender: "16167", receiver: "01711111111" });
assert(sameSrvNg.provider === "nagad", "server same-number, sender 16167 -> Nagad");

// Merged batch split: brand-led SMS on consecutive lines (no blank line)
// must split into one bKash + one Nagad item, client and server.
const mixedClient = client.parseMfsSmsBatch(
  "bKash Cash In Tk 100 from 01700000000. TrxID MIXBK00001.\nNagad Cash Out Tk 200 from 01700000000. TrxID MIXNG00001.",
  "bkash"
);
assert(mixedClient.length === 2 && mixedClient[0].provider === "bkash" && mixedClient[1].provider === "nagad",
  `client mixed batch: ${JSON.stringify(mixedClient)}`);
const mixedServer = server.parseMfsSmsBatchServer(
  "Nagad Send Money Tk 300 from 01700000000. TrxID MIXNG00002.\nbKash Payment Tk 400 from 01700000000. TrxID MIXBK00002.",
  { link, providerHint: "nagad" }
);
assert(mixedServer.length === 2 && mixedServer[0].provider === "nagad" && mixedServer[1].provider === "bkash",
  `server mixed batch: ${JSON.stringify(mixedServer)}`);

// Duplicate set also reads sourceId, but only for smsPaste records
moduleData.nagad = [{ sourceColl: "smsPaste", sourceId: "SRCIDNG001", note: "" }];
moduleData.bkash = [{ sourceColl: "sales", sourceId: "SRCIDBK001", note: "" }];
assert(client.walletExistingTrxSet("nagad").has("SRCIDNG001"), "smsPaste sourceId counts as duplicate");
assert(!client.walletExistingTrxSet("bkash").has("SRCIDBK001"), "non-smsPaste sourceId must not false-duplicate");

// Webhook compatibility (SMS Forwarder app, com.frzinapps.smsforward):
// its built-in test text is not a transaction, so the parser returns
// null and the endpoint must acknowledge (200, ignored) instead of
// failing the app's delivery; plain-text bodies must be accepted too.
assert(server.parseMfsSmsServer("This is a test message.", { link, providerHint: "bkash" }) === null,
  "forwarder test message is not a transaction");
const synthBk = server.parseMfsSmsServer(
  "bKash Cash In Tk 500 from 01700000000. TrxID SYNTHBK001. Balance Tk 1500.",
  { link, sender: "16247", providerHint: "bkash" });
assert(synthBk && synthBk.provider === "bkash" && synthBk.type === "cash-in" && synthBk.amount === 500,
  `synthetic bKash SMS parses: ${JSON.stringify(synthBk)}`);
assert(serverSrc.includes('express.text({ type: ["text/plain", "text/*"]'),
  "webhook accepts plain-text SMS bodies");
assert(serverSrc.includes("ignored: true") && !serverSrc.includes("status(422)"),
  "unrecognized valid-token message is acknowledged, not failed");
assert(serverSrc.includes("b.formatted_message") && serverSrc.includes("b.sender_number"),
  "common forwarder field aliases accepted");

console.log("sms-routing.test.mjs: all assertions passed");
