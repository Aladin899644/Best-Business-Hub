export async function onRequestGet() {
  return new Response(
    JSON.stringify({
      settings: {
        noticeEnabled: false,
        noticeText: "",
        noticeTone: "info",
        maintenanceEnabled: false,
        maintenanceMessage: "",
        enableCloudUploads: true,
        enableAiAgents: true,
        enableOnlineCatalog: true,
        supportPhone: "",
        supportEmail: "",
        subscriptionEnabled: true,
        subscriptionTrialDays: 7,
        subscriptionWeeklyPrice: 200,
        subscriptionBkashNumber: "",
        subscriptionBkashType: "Personal",
        subscriptionNagadNumber: "",
        subscriptionNagadType: "Personal"
      }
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
