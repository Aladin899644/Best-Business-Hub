export async function onRequestGet({ env }) {
  const configured = Boolean(String(env?.GEMINI_API_KEY || "").trim());
  return new Response(
    JSON.stringify({
      providers: [
        {
          id: "gemini",
          label: "Google AI Studio (Gemini)",
          secretName: "GEMINI_API_KEY",
          model: "gemini-4-hydrogen",
          configured
        }
      ]
    }),
    {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store"
      }
    }
  );
}
