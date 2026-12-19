export async function onRequestGet({ env }) {
  const config = {
    projectId: env?.FIREBASE_PROJECT_ID || "gen-lang-client-0050429980",
    appId: env?.FIREBASE_APP_ID || "1:430392829983:web:55c08652b088f4f0d18d2a",
    apiKey: env?.FIREBASE_API_KEY || "AIzaSyCVj0rHsze4z6hFK6w-xdocbRbytUbKQP8",
    authDomain: env?.FIREBASE_AUTH_DOMAIN || "gen-lang-client-0050429980.firebaseapp.com",
    firestoreDatabaseId: env?.FIREBASE_DATABASE_ID || "ai-studio-business-d3116d84-5b83-4553-9b41-ce75173d8ffe",
    storageBucket: env?.FIREBASE_STORAGE_BUCKET || "gen-lang-client-0050429980.firebasestorage.app",
    messagingSenderId: env?.FIREBASE_MESSAGING_SENDER_ID || "430392829983",
    measurementId: env?.FIREBASE_MEASUREMENT_ID || ""
  };
  return new Response(JSON.stringify(config), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
