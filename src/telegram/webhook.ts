export interface TelegramEnv {
 TELEGRAM_BOT_TOKEN?: string;
 TELEGRAM_WEBHOOK_SECRET?: string;
}
type TelegramUpdate = {
 message?: { chat?: { id?: number }; text?: string };
 callback_query?: { id?: string; data?: string; message?: { chat?: { id?: number } } };
};
const bots = [
 ["Smart Trader","smart-trader"],["Diamond","diamond"],["Hybrid AI","hybrid-ai"],["Flash AI","flash-ai"],
 ["Classic Bot","classic-bot"],["Spin Bot","spin-bot"],["Speed Bot","speed-bot"],["AI Bot","ai-bot"],
] as const;
const keyboard = { inline_keyboard: [
 ...bots.map((item) => [{ text: item[0], callback_data: `bot:${item[1]}` }]),
 [{ text: "Help", callback_data: "help" }, { text: "Settings", callback_data: "settings" }],
] };
function safeEqual(a: string, b: string): boolean {
 if (!a || !b || a.length !== b.length) return false;
 let mismatch = 0;
 for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
 return mismatch === 0;
}
async function telegramCall(token: string, method: string, payload: Record<string, unknown>): Promise<void> {
 const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  signal: AbortSignal.timeout(8000),
 });
 if (!response.ok) throw new Error("Telegram API request failed");
}
async function sendMenu(token: string, chatId: number): Promise<void> {
 await telegramCall(token, "sendMessage", {
  chat_id: chatId,
  text: "Welcome to SEVEN 7 Official Trading Assistant. Choose a bot below.\n\nThis Telegram menu is being connected to the platform. Trading is not started or controlled from these buttons yet.",
  reply_markup: keyboard,
 });
}
export async function telegramWebhook(request: Request, env: TelegramEnv): Promise<Response | null> {
 const url = new URL(request.url);
 const token = env.TELEGRAM_BOT_TOKEN?.trim();
 const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim();

 // Owner-only setup page. Credentials are submitted in the POST body, never a URL.
 if (url.pathname === "/telegram-setup") {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  return new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>SEVEN 7 Telegram Setup</title><body style="font:16px system-ui;max-width:520px;margin:48px auto;padding:0 20px"><h2>Connect SEVEN 7 Telegram bot</h2><p>Enter the <b>TELEGRAM_WEBHOOK_SECRET</b> saved in Cloudflare Production. It is sent only in the request body.</p><form method="post" action="/api/telegram/setup"><label for="secret">Webhook secret</label><br><input id="secret" name="secret" type="password" minlength="32" required autocomplete="off" style="box-sizing:border-box;width:100%;padding:12px;margin:10px 0"><button style="padding:12px 18px">Register Telegram webhook</button></form><p>Do not enter your Telegram bot token here.</p></body></html>`, {
   headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" },
  });
 }
 if (url.pathname === "/api/telegram/setup") {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!token || !secret) return Response.json({ error: "Telegram webhook is not configured." }, { status: 503, headers: { "cache-control": "no-store" } });
  let supplied = "";
  try {
   const raw = await request.text();
   if (raw.length > 2048) return new Response("Payload too large", { status: 413 });
   supplied = new URLSearchParams(raw).get("secret") || "";
  } catch { return new Response("Invalid form submission", { status: 400 }); }
  if (!safeEqual(supplied, secret)) return new Response("Unauthorized", { status: 401, headers: { "cache-control": "no-store" } });
  try {
   await telegramCall(token, "setWebhook", {
    url: `${url.origin}/api/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
   });
   return Response.json({ ok: true, message: "Telegram webhook registered. Open @SEVEN7_OfficialBot and send /start." }, { headers: { "cache-control": "no-store" } });
  } catch {
   return Response.json({ ok: false, error: "Telegram rejected webhook registration. Check the Worker deployment and try again." }, { status: 502, headers: { "cache-control": "no-store" } });
  }
 }
 if (url.pathname !== "/api/telegram/webhook") return null;
 if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
 const token = env.TELEGRAM_BOT_TOKEN?.trim();
 const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim();
 if (!token || !secret) return Response.json({ error: "Telegram webhook is not configured." }, { status: 503 });
 const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
 if (!safeEqual(supplied, secret)) return new Response("Unauthorized", { status: 401 });
 let update: TelegramUpdate;
 try {
  const raw = await request.text();
  if (raw.length > 64000) return new Response("Payload too large", { status: 413 });
  update = JSON.parse(raw) as TelegramUpdate;
 } catch { return new Response("Invalid JSON", { status: 400 }); }
 const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
 if (!Number.isSafeInteger(chatId)) return new Response("OK");
 try {
  if (update.callback_query?.id) {
   await telegramCall(token, "answerCallbackQuery", { callback_query_id: update.callback_query.id });
   const data = update.callback_query.data || "";
   if (data.startsWith("bot:")) {
    const bot = bots.find((item) => item[1] === data.slice(4));
    if (bot) await telegramCall(token, "sendMessage", {
     chat_id: chatId,
     text: `${bot[0]} selected. Account linking and verified trading controls are not available in Telegram yet. No trade has been placed.`,
    });
   } else if (data === "help") {
    await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Use /start or /bots to view the SEVEN 7 bot menu. Use /account for account-linking information." });
   } else if (data === "settings") {
    await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Telegram preferences will be available after secure account linking is implemented." });
   }
   return new Response("OK");
  }
  const command = (update.message?.text || "").trim().split(/\s+/, 1)[0].split("@")[0].toLowerCase();
  if (command === "/start" || command === "/bots") await sendMenu(token, chatId as number);
  else if (command === "/help") await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Use /start to open the bot menu, /bots to list bots, /account for account linking, and /settings for preferences." });
  else if (command === "/account") await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Secure Deriv account linking is not enabled in Telegram yet. Do not send your Deriv password or API token in chat." });
  else if (command === "/settings") await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Settings will be available after secure account linking is implemented. Trading is not enabled from Telegram yet." });
  else await sendMenu(token, chatId as number);
  return new Response("OK");
 } catch {
  return new Response("Telegram delivery failed", { status: 502 });
 }
}
