const HEALTH_URL = "https://seven7-telegram-standalone.onrender.com/health";

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const response = await fetch(HEALTH_URL, {
        method: "GET",
        headers: { "cache-control": "no-cache" },
        signal: AbortSignal.timeout(45000)
      });
      if (!response.ok) throw new Error(`SEVEN 7 Telegram service wake-up returned HTTP ${response.status}`);
      const result = await response.json();
      console.log("SEVEN 7 daily publisher wake-up:", JSON.stringify({
        ok: result.ok,
        telegramConfigured: result.telegramConfigured,
        databaseConfigured: result.databaseConfigured,
        scheduledTime: controller.scheduledTime
      }));
    })());
  },
  async fetch() {
    return new Response("SEVEN 7 marketing wake-up scheduler is active.", { status: 200 });
  }
};
