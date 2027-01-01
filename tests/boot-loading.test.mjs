import assert from "node:assert";
import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const boot=read("boot-loader.js"),script=read("script.js"),pwa=read("pwa.js"),sw=read("service-worker.js"),index=read("index.html"),shell=read("src/app/WorkspaceShell.tsx");
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;};
ok(!boot.includes('entryStage = "login"'),"boot must not flip to login before auth settles (double load)");
ok(boot.includes("4000")&&boot.includes("bootFallback")&&boot.includes("আবার চেষ্টা করুন"),"boot watchdog reveals usable screen, no endless spinner");
ok(script.includes("fetchWithTimeout")&&script.includes('fetchWithTimeout("/api/auth/sync-google"'),"sync-google fetch timeout");
ok(script.includes('fetchWithTimeout("/api/auth/me"'),"auth/me timeout");
ok(script.includes("Promise.allSettled([googleAliasSyncReady,onlineSettingsReady,initialDataReady])"),"entry waits parallel capped");
ok(!script.includes("raceTimeout(onlineSettingsReady,5000)"),"no sequential settings wait");
ok((script.match(/sera-studio-hub-height/g)||[]).length===1,"height listener registered once");
ok(script.includes("Math.abs(h-lastHubHeight)>2"),"height dedupe");
ok(shell.includes("Math.abs(height - lastHeight) <= 2"),"hub sends height only on change");
ok(!pwa.includes("location.reload"),"SW update must never reload page (double load)");
ok(script.includes("lastAuthKey")&&script.includes("restoreWorkspacePromise"),"auth/restore deduped");
ok(script.includes("initialDataReady"),"initial data tracked");
ok(!script.includes("testConnection();"),"no quota test-connection read");
ok(sw.includes("sera-business-hub-v154")&&index.includes("script.js?v=140")&&sw.includes("script.js?v=140"),"cache/version bump so fix loads");
ok(script.includes("handleDataSubscriptionError")&&script.includes("fetchMirrorDocs")&&script.includes("scheduleDataRetry"),"quota/subscription error fallback + retry, no persistent zero");
ok(script.includes('noteInitialSnapshot("products")')&&script.includes('noteInitialSnapshot("sales")'),"initial data waits products and sales separately");
ok(script.includes("dataLoadRetry")&&script.includes("beginDataLoad"),"logged-in dashboard shows loading/retry, not please-login");
ok(script.includes("if(unsubscribeComputer)unsubscribeComputer()"),"module listeners deduped on retry");
ok(script.includes("setTimeout(()=>dismissBootLoader(),4000)"),"hard splash watchdog");
ok(boot.includes("sera-auth-hint"),"boot fallback uses auth hint");
console.log(`boot-loading: ${n} checks passed`);
// Login regression (2026-12-25): slow Firebase SDK must not kill login.
const server=read("server.js");
ok(script.includes("ensureFirebaseAuthReady")&&script.includes("firebaseInitInFlight"),"firebase init retryable, login not dead after SDK timeout");
ok(script.includes("12000"),"firebase SDK timeout raised for slow networks");
ok(script.includes("browserLocalPersistence"),"session persistence local");
ok(script.includes('res.status===401&&mode==="login"'),"email login falls back to durable Firebase auth");
ok(server.includes('attrs.push("SameSite=Lax")')&&!server.includes('"Partitioned"'),"session cookie Lax+Secure persists top-level");
ok(script.includes("Passkey লগইন বাতিল"),"passkey cancel/no-passkey Bengali error, not silent");
console.log(`login-regression: 6 checks passed`);

// Google popup silent-failure regression (2026-12-25)
{const tb=script.slice(script.indexOf("async function triggerGoogleLogin"));ok(tb.includes("signInWithPopup(auth,provider),30000")&&tb.indexOf("if(!useRedirect&&!isStandalonePwa&&auth&&provider&&signInWithPopup)")<tb.indexOf("if(!auth||!provider||!signInWithPopup)"),"popup fires inside click gesture before auth-ready await");}
ok(script.includes("startGoogleRedirectFallback")&&script.includes("পপআপ খোলেনি। এখন রিডাইরেক্ট লগইনে যাচ্ছি"),"popup blocked/timeout auto redirect fallback with Bengali message");
ok(script.includes("Google লগইনের আগের চেষ্টা চলছে"),"second click while busy shows Bengali status, not silent");
ok(script.includes("Google লগইন প্রস্তুত হচ্ছে"),"auth not ready shows visible Bengali preparing status");
ok(script.includes("pointerdown")&&script.includes("ensureFirebaseAuthReady().catch"),"google button prewarms auth on pointerdown/focus");
console.log(`google-popup-regression: 5 checks passed`);
ok(!script.includes('colspan="${headers.length}"'),"applyLanguage no undefined headers crash killing google handler");

// Deep-link/reload return-route regression (2026-12-27): signed-in
// /studio/due reload must not bounce login -> dashboard.
ok(script.includes("captureReturnRoute();")&&script.indexOf("captureReturnRoute();")<script.indexOf("restoreWorkspaceSession().then"),"return route captured before auth restore can rewrite URL");
ok(script.includes('params.set("next",ret)'),"login URL preserves protected route as ?next=");
ok(script.includes("const returnLoc=parseReturnRoute();"),"authenticated entry prefers return route over /login");
ok(script.includes("__seraDeepLinkWaited"),"watchdog waits for auth restore on hinted signed-in deep link");
ok(script.includes('sessionStorage.setItem("sera-return-route",pendingReturnRoute)'),"return route survives Google redirect login");
{
 const start=script.indexOf("let pendingReturnRoute=");
 const end=script.indexOf("\ncaptureReturnRoute();",start);
 const block=script.slice(start,end);
 const run=(loc,store={})=>{
  const sessionStorage={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v},removeItem:k=>{delete store[k]}};
  const fn=new Function("location","sessionStorage",block+";return{captureReturnRoute,getReturnRoute,clearReturnRoute,parseReturnRoute};");
  return fn(loc,sessionStorage);
 };
 let r=run({pathname:"/studio/due",search:"",hash:""});
 assert.equal(r.captureReturnRoute(),"/studio/due");n++;
 assert.deepEqual(r.parseReturnRoute(),{branch:"studio",page:"due"});n++;
 r=run({pathname:"/login",search:"?next="+encodeURIComponent("/grocery/bkash"),hash:""});
 assert.equal(r.captureReturnRoute(),"/grocery/bkash");n++;
 r=run({pathname:"/login",search:"?next="+encodeURIComponent("https://evil.example/studio/due"),hash:""});
 assert.equal(r.captureReturnRoute(),"");n++;
 r=run({pathname:"/login",search:"",hash:""},{ "sera-return-route":"/studio/products"});
 assert.equal(r.captureReturnRoute(),"/studio/products");n++;
 r.clearReturnRoute();assert.equal(r.getReturnRoute(),"");n++;
}
console.log(`deep-link-return-route: checks passed`);
