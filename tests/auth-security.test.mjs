import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { validateNewPassword, LoginGuard } = require("../lib/auth-security.js");
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const server = read("server.js");
const script = read("script.js");
const index = read("index.html");
const sw = read("service-worker.js");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// --- password policy ---
ok(!validateNewPassword("short1").ok, "short rejected");
ok(!validateNewPassword("onlyletters").ok, "no digit rejected");
ok(!validateNewPassword("12345678").ok, "no letter / common rejected");
ok(!validateNewPassword("password123").ok, "common password rejected");
ok(!validateNewPassword("bangladesh1").ok, "local common password rejected");
ok(!validateNewPassword("rahim12345", { email: "rahim@gmail.com" }).ok, "email name in password rejected");
ok(validateNewPassword("Dokan#2027x", { email: "rahim@gmail.com" }).ok, "strong password accepted");
ok(/বাংলা|পাসওয়ার্ড/.test(validateNewPassword("x").error), "Bengali guidance");

// --- progressive lockout ---
{
  let now = 1_000_000;
  const g = new LoginGuard({ now: () => now });
  const key = "1.2.3.4|user@gmail.com";
  for (let i = 0; i < 4; i++) g.fail(key);
  ok(!g.check(key).locked, "4 fails not locked");
  g.fail(key);
  ok(g.check(key).locked && g.check(key).retryAfterSec <= 60, "5 fails locks 1 minute");
  ok(!g.check("5.6.7.8|user@gmail.com").locked, "other network not locked (no victim lockout)");
  now += 61_000;
  ok(!g.check(key).locked, "lock expires");
  g.fail(key); g.fail(key); g.fail(key);
  ok(g.check(key).locked && g.check(key).retryAfterSec > 60, "8 fails locks longer");
  g.success(key);
  ok(!g.check(key).locked, "success clears");
}

// --- server wiring ---
ok(server.includes('require("./lib/auth-security")'), "server uses auth-security lib");
ok(server.includes("loginGuard.check(guardKey)"), "login checks lockout before verify");
ok(server.includes("sendLoginLocked(res"), "locked login returns 429 + Retry-After");
ok(server.includes('res.setHeader("retry-after"'), "Retry-After header set");
ok(!server.includes("existingProviders"), "register does not reveal providers");
ok(!server.includes("alreadyExists: true"), "register does not confirm existence");
ok(!server.includes("canonicalHint"), "register does not hint account");
ok(server.includes("validateNewPassword(password"), "register policy enforced");
ok(server.includes("validateNewPassword(newPassword"), "reset/set-password policy enforced");
ok(server.includes("other session(s) revoked"), "password change revokes other sessions");
ok(server.includes("MFA বন্ধ করতে Authenticator"), "MFA disable requires code");
ok(server.includes('app.use("/api/auth"'), "auth responses no-store");
ok(server.includes("crypto.randomBytes(5)"), "recovery code lengthened");
ok(server.includes("loginGuard.fail(resetGuardKey)"), "recovery guessing locked out");
ok(server.includes('"HttpOnly"') && server.includes('"SameSite=Lax"'), "cookie flags present");
ok(!index.includes("Firebase Console") && !script.includes("Firebase Console"), "no developer wording for users");

// --- simple login UI ---
ok(index.includes('data-toggle-password="entry-login-pass"'), "show/hide on login password");
ok(index.includes('data-toggle-password="entry-reg-pass"'), "show/hide on register password");
ok(index.includes('id="entry-reg-pass-strength"'), "strength hint present");
ok(index.includes("<h1 id=\"entry-login-title\" class=\"entry-title\" data-i18n=\"entryLoginTitle\">লগইন করুন</h1>"), "simple Bengali title");
ok(script.includes("bindPasswordTogglesAndStrength"), "toggle/strength wired");
ok(script.includes("sera-security-nudge-at"), "optional MFA/passkey nudge, throttled");
ok(script.includes('b.hidden=true') && script.includes("PublicKeyCredential"), "passkey button hidden when unsupported");
ok(!script.includes('t("loginFailed")+(err?.message'), "raw auth error not shown");
ok(index.includes("script.js?v=140") && sw.includes("sera-business-hub-v154"), "cache versions bumped");

console.log(`auth-security: ${n} checks passed`);
