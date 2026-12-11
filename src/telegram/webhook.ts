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
 ...bots.reduce<string[][][]>((rows, item, index) => {
  const rowIndex = Math.floor(index / 2);
  rows[rowIndex] ||= [];
  rows[rowIndex].push([{ text: item[0], callback_data: `bot:${item[1]}` }]);
  return rows;
 }, []),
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
