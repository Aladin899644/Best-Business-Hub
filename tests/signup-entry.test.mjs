import assert from "node:assert";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const script = read("script.js");
const landing = read("landing.html");
const index = read("index.html");
const server = read("server.js");
const sw = read("service-worker.js");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// Behavioural: extract the real signup-intent helpers from script.js and
// run them against stub tab setters (no copied logic in the test).
const start = script.indexOf("function signupRequestedFromUrl");
const end = script.indexOf("\napplySignupEntryTab();", start);
assert.ok(start >= 0 && end > start, "signup helpers present");
const block = script.slice(start, end);
function run(search) {
  const calls = [];
  const fn = new Function(
    "location",
    "setEntryAuthTab",
    "setAuthTab",
    block + ";return { signupRequestedFromUrl, applySignupEntryTab };"
  );
  const api = fn(
    { search },
    (tab) => calls.push(["entry", tab]),
    (tab) => calls.push(["modal", tab])
  );
  return { api, calls };
}
for (const search of ["?signup=1", "?signup=true", "?signup=yes", "?signup=register", "?next=%2Ftools&signup=1"]) {
  const { api, calls } = run(search);
  assert.equal(api.signupRequestedFromUrl(search), true, search); n++;
  assert.equal(api.applySignupEntryTab(), true, search); n++;
  assert.deepEqual(calls, [["entry", "register"], ["modal", "register"]], search); n++;
}
for (const search of ["", "?signup=0", "?signup=false", "?signup=", "?next=%2Ftools"]) {
  const { api, calls } = run(search);
  assert.equal(api.signupRequestedFromUrl(search), false, search || "(empty)"); n++;
  assert.equal(api.applySignupEntryTab(), false, search || "(empty)"); n++;
  assert.deepEqual(calls, [], search || "(empty)"); n++;
}

// Wiring: applied on load and again when logged-out auth settles, so the
// register form is what a first-time visitor actually sees.
ok(script.includes("\napplySignupEntryTab();\nloginBtn.addEventListener"), "signup tab applied during script init");
ok(script.includes("applySignupEntryTab();\n     setEntryStage(\"login\");"), "signup tab re-applied when logged-out entry shows");
ok(script.includes('params.delete("signup")'), "signup intent consumed after sign-in, not left in app URL");
ok(script.includes('setAttribute("aria-selected",String(isReg))'), "register tab aria-selected follows active tab");
ok(index.includes('id="entry-auth-tab-register" class="auth-tab" role="tab" aria-selected="false"'), "entry register tab has tab semantics");
ok(index.includes('id="entry-register-form" class="auth-form" hidden'), "register form exists for signup intent to reveal");
ok(script.includes('authNewPasswordPlaceholder:"কমপক্ষে ৮ অক্ষর, অক্ষর + সংখ্যা"') && !script.includes('নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)'), "signup password placeholder matches 8-char rule");

// Landing acquisition CTAs carry signup intent; plain login stays plain.
for (const label of ["ফ্রি ট্রায়াল শুরু করুন", "মাসিক শুরু করুন", "বার্ষিক শুরু করুন", "লগইন / অ্যাকাউন্ট খুলুন"]) {
  ok(landing.includes(`href="/login?signup=1">`) && landing.includes(label), `landing CTA signup intent: ${label}`);
}
assert.equal((landing.match(/href="\/login\?signup=1"/g) || []).length, 5, "five acquisition CTAs use signup=1"); n++;
ok(landing.includes('href="/login">লগইন</a>'), "plain login link remains login, not signup");

// Cache bump so returning visitors receive the fix.
ok(index.includes("script.js?v=135") && sw.includes("script.js?v=135"), "script v135 in index + SW precache");
ok(sw.includes("sera-business-hub-v148"), "SW v148");
ok(server.includes('"script.js": "135"'), "server immutable-cache version knows script v135");

console.log(`signup-entry: ${n} checks passed`);
