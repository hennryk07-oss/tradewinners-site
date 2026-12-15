export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const response = await fetch(env.PUBLISH_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${env.CRON_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ source: "cloudflare-cron", scheduledTime: controller.scheduledTime }),
        signal: AbortSignal.timeout(25000)
      });
      if (!response.ok) throw new Error(`SEVEN 7 marketing publisher returned HTTP ${response.status}`);
      const result = await response.json();
      console.log("SEVEN 7 marketing cron:", JSON.stringify(result));
    })());
  },
  async fetch() {
    return new Response("SEVEN 7 marketing scheduler is active.", { status: 200 });
  }
};
