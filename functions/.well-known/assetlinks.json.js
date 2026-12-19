export async function onRequestGet({ env }) {
  const pkg = String(env?.ANDROID_PACKAGE_NAME || "com.serabusinesshub.app").trim();
  const fp = String(env?.ANDROID_SHA256_FINGERPRINT || "").trim();
  const fingerprints = fp ? fp.split(",").map((s) => s.trim()).filter(Boolean) : ["REPLACE_WITH_YOUR_ANDROID_SIGNING_KEY_SHA256"];
  return new Response(
    JSON.stringify([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: pkg,
          sha256_cert_fingerprints: fingerprints
        }
      }
    ], null, 2),
    {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=300"
      }
    }
  );
}
