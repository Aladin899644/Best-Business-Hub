import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AppLoginCodeStore,
  isValidChallenge,
  sha256Hex,
  validateAppReturnUrl,
  validateGoogleIdTokenClaims
} = require("../lib/app-login-code.js");

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const script = read("script.js");
const index = read("index.html");
const server = read("server.js");
const cloudApp = read("cloud/cloud-app.js");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// --- one-time code store: issue / exchange ---
const verifier = crypto.randomBytes(32).toString("base64url");
const challenge = sha256Hex(verifier);
ok(isValidChallenge(challenge), "sha256 hex challenge is valid");
ok(!isValidChallenge("xyz"), "short challenge rejected");
ok(!isValidChallenge(""), "empty challenge rejected");

{
  const store = new AppLoginCodeStore();
  const code = store.issue({ challenge, googleIdToken: "google-token-1" });
  ok(typeof code === "string" && code.length >= 32, "issued code is long random");
  ok(store.exchange({ code, verifier }) === "google-token-1", "exchange returns google token");
  ok(store.exchange({ code, verifier }) === null, "code is single-use");
}
{
  const store = new AppLoginCodeStore();
  const code = store.issue({ challenge, googleIdToken: "google-token-2" });
  const wrongVerifier = crypto.randomBytes(32).toString("base64url");
  ok(store.exchange({ code, verifier: wrongVerifier }) === null, "verifier mismatch rejected");
  ok(store.exchange({ code, verifier }) === null, "code burned after mismatch attempt");
}
{
  let now = 1_000_000;
  const store = new AppLoginCodeStore({ ttlMs: 180_000, now: () => now });
  const code = store.issue({ challenge, googleIdToken: "google-token-3" });
  now += 180_001;
  ok(store.exchange({ code, verifier }) === null, "expired code rejected");
}
{
  const store = new AppLoginCodeStore();
  ok(store.exchange({ code: "A".repeat(43), verifier }) === null, "unknown code rejected");
  const code = store.issue({ challenge, googleIdToken: "google-token-4" });
  ok(store.exchange({ code, verifier: "short" }) === null, "short verifier rejected");
}

// --- return URL validation (open-redirect guard) ---
ok(validateAppReturnUrl("http://localhost:54321/login"), "localhost return ok");
ok(validateAppReturnUrl("http://127.0.0.1:8080/login"), "127.0.0.1 return ok");
ok(!validateAppReturnUrl("https://localhost:54321/login"), "https return rejected");
ok(!validateAppReturnUrl("http://evil.example/login"), "foreign host rejected");
ok(!validateAppReturnUrl("http://localhost.evil.example/login"), "localhost subdomain trick rejected");
ok(!validateAppReturnUrl("http://user:pass@localhost:54321/login"), "credentials in return rejected");
ok(!validateAppReturnUrl("javascript:alert(1)"), "javascript scheme rejected");
ok(!validateAppReturnUrl(""), "empty return rejected");

// --- Google ID token claim validation ---
const aud = "123-test.apps.googleusercontent.com";
const baseClaims = {
  aud,
  email: "user@example.com",
  email_verified: "true",
  exp: 2_000_000_000
};
ok(validateGoogleIdTokenClaims(baseClaims, { expectedAud: aud, expectedEmail: "user@example.com", nowSec: 1_900_000_000 }), "valid claims accepted");
ok(!validateGoogleIdTokenClaims({ ...baseClaims, aud: "other" }, { expectedAud: aud, expectedEmail: "user@example.com", nowSec: 1_900_000_000 }), "aud mismatch rejected");
ok(!validateGoogleIdTokenClaims(baseClaims, { expectedAud: aud, expectedEmail: "someone@example.com", nowSec: 1_900_000_000 }), "email mismatch rejected");
ok(!validateGoogleIdTokenClaims({ ...baseClaims, email_verified: "false" }, { expectedAud: aud, expectedEmail: "user@example.com", nowSec: 1_900_000_000 }), "unverified email rejected");
ok(!validateGoogleIdTokenClaims(baseClaims, { expectedAud: aud, expectedEmail: "user@example.com", nowSec: 2_000_000_001 }), "expired token rejected");
ok(!validateGoogleIdTokenClaims(null, { expectedAud: aud, expectedEmail: "user@example.com" }), "missing claims rejected");

// --- no end-user Firebase Console instructions anywhere user-facing ---
for (const [name, src] of [["script.js", script], ["index.html", index], ["cloud/cloud-app.js", cloudApp]]) {
  ok(!src.includes("Firebase Console"), `${name}: no Firebase Console text`);
  ok(!src.includes("console.firebase.google.com"), `${name}: no console link`);
  ok(!src.includes("Authorized domains"), `${name}: no authorized-domains instructions`);
}
ok(script.includes('authErrDomain:"Gmail লগইনে সমস্যা হয়েছে। আবার চেষ্টা করুন, অথবা ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।"'), "friendly Bengali domain error");
ok(!index.includes("auth-help-domain-box"), "auth help modal has no domain box");
ok(!index.includes("auth-console-link"), "auth help modal has no console link");

// --- app side: localhost Google tap hands off instead of popup ---
ok(script.includes('const APP_LOGIN_CLOUD_ORIGIN="https://sera-business-hub.onrender.com"'), "cloud origin constant");
ok(script.includes("function isLocalAppHost()"), "localhost detector");
const triggerStart = script.indexOf("async function triggerGoogleLogin");
const triggerBody = script.slice(triggerStart, triggerStart + 4000);
ok(triggerBody.indexOf("isLocalAppHost()") > -1, "trigger checks localhost");
ok(
  triggerBody.indexOf("startAppGoogleLoginHandoff()") < triggerBody.indexOf("signInWithPopup(auth,provider)"),
  "localhost handoff runs before any popup"
);
ok(script.includes("Gmail লগইনের জন্য নিরাপদ পেজে যাচ্ছি"), "friendly Bengali handoff notice");
ok(script.includes("sessionStorage.setItem(APP_LOGIN_VERIFIER_KEY,verifier)"), "verifier kept in sessionStorage");
ok(script.includes("appLogin=1&challenge="), "handoff URL carries challenge");
ok(script.includes("encodeURIComponent(returnUrl)"), "handoff URL carries encoded return");

// --- cloud side: notice + completion from every Google path ---
ok(index.includes('id="app-login-notice"'), "cloud app-login notice element");
ok(script.includes("function parseAppLoginHandoff()"), "appLogin param parser");
ok(script.includes('returnUrl.hostname!=="localhost"&&returnUrl.hostname!=="127.0.0.1"'), "strict return host check");
ok(script.includes("credentialFromResult(result)?.idToken"), "popup/redirect token extraction");
ok(script.includes("completeAppLoginHandoff(idToken)"), "google credential completes handoff");
ok(script.includes('fetch("/api/auth/app-code"'), "cloud posts to app-code endpoint");
ok(script.includes('back.searchParams.set("appCode",data.code)'), "returns to app with code");
ok(script.includes("appLoginHandoff"), "auth-state guard for handoff");

// --- app return: exchange + credential sign-in, URL cleaned ---
ok(script.includes('fetch("/api/auth/app-code/exchange"'), "app exchanges code via api proxy");
ok(script.includes("history.replaceState"), "appCode cleaned from URL");
ok(script.includes("fbGoogleAuthProvider.credential(data.googleIdToken)"), "credential sign-in on return");
ok(script.includes("handleAppCodeReturn().catch"), "appCode handled on load");

// --- server endpoints ---
ok(server.includes('app.post("/api/auth/app-code"'), "issue endpoint");
ok(server.includes('app.post("/api/auth/app-code/exchange"'), "exchange endpoint");
ok(server.includes("https://oauth2.googleapis.com/tokeninfo?id_token="), "google token verified via tokeninfo");
ok(server.includes("fbUser.workspaceAuth"), "workspace session rejected for app-code");
ok(server.includes("checkAuthRateLimit(req)"), "auth rate limit reused");

// --- app wrapper versions ---
const gradle = read("android-apk/app/build.gradle");
ok(gradle.includes("versionCode 5"), "android versionCode 5");
ok(gradle.includes('versionName "1.2.2"'), "android versionName 1.2.2");
const winPkg = JSON.parse(read("windows-exe/package.json"));
ok(winPkg.version === "1.2.2", "windows version 1.2.2");


// --- GIS / One Tap fully disabled (origin_mismatch fix) ---
ok(!script.includes("accounts.google.com/gsi/client"), "GIS client script never loaded");
ok(!script.includes("accounts.id.initialize"), "GIS never initialized");
ok(!script.includes("accounts.id.prompt"), "One Tap prompt never shown");
ok(!script.includes("accounts.id.renderButton"), "GIS button never rendered");
ok(script.includes("GIS / One Tap is disabled on every origin"), "GIS disabled note present");
ok(!script.includes("ensureGisInitialized().catch"), "no auto GIS init on firebase load");
// --- cloud handoff uses redirect, not popup, inside app windows ---
ok(script.includes("APP_LOGIN_HANDOFF_KEY"), "handoff kept in sessionStorage across redirect");
const trig2 = script.slice(script.indexOf("async function triggerGoogleLogin"), script.indexOf("async function triggerGoogleLogin") + 3000);
ok(trig2.includes("if(appLoginHandoff)"), "trigger branches on app handoff");
ok(trig2.indexOf("signInWithRedirect(auth,provider)") < trig2.indexOf("signInWithPopup(auth,provider)"), "handoff redirect runs before popup path");
const mainJs = read("windows-exe/main.js");
ok(mainJs.includes("setUserAgent(cleanUa)"), "electron clean user agent");
ok(mainJs.includes('app.setName("সেরা বিজনেস হাব")'), "electron app name");
const mainActivity = read("android-apk/app/src/main/java/com/serabusinesshub/app/MainActivity.java");
ok(mainActivity.includes('replace("; wv", "")'), "android webview clean user agent");
console.log(`app-login-handoff: ${n} checks passed`);
