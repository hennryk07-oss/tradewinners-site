import { createTelegramDerivAuthorization, handleTelegramDerivCallback, telegramDerivAccountStatus, telegramDerivControlAccount } from "./deriv-link";
export interface TelegramEnv {
 TELEGRAM_BOT_TOKEN?: string;
 TELEGRAM_WEBHOOK_SECRET?: string;
 SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string;
 TRADING_DB: { prepare(sql: string): { bind(...values: unknown[]): any; first<T = Record<string, unknown>>(): Promise<T | null>; run(): Promise<unknown> } };
 BOT_CONTROLLERS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}
type TelegramUpdate = {
 message?: { chat?: { id?: number; type?: string }; text?: string };
 callback_query?: { id?: string; data?: string; message?: { chat?: { id?: number; type?: string } } };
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
  text: "Welcome to SEVEN 7 Official Trading Assistant. Choose a bot below.\n\nYour Deriv account can be linked securely. Bot selection does not start a trade.",
  reply_markup: keyboard,
 });
}
async function sendAccount(token: string, env: TelegramEnv, chatId: number, origin: string): Promise<void> {
 const status = await telegramDerivAccountStatus(env, chatId);
 let replyMarkup: Record<string, unknown> | undefined;
 if (status.startsWith("No Deriv account") || status.includes("authorization has expired")) {
  try {
   const connectUrl = await createTelegramDerivAuthorization(env, chatId, origin);
   replyMarkup = { inline_keyboard: [[{ text: "Connect Deriv securely", url: connectUrl }]] };
  } catch {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Secure Deriv linking is not configured yet. Please contact SEVEN 7 support. Never send your password or API token in Telegram." });
   return;
  }
 }
 await telegramCall(token, "sendMessage", { chat_id: chatId, text: status, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
}

async function controlBot(token: string, env: TelegramEnv, chatId: number, action: "start" | "stop" | "emergency-stop" | "status" | "configure" | "market", stake?: number, market?: string): Promise<void> {
 const account = await telegramDerivControlAccount(env, chatId);
 if (!account) { await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Your Deriv authorization is missing or expired. Send /account to reconnect." }); return; }
 if (account.account_type !== "demo" && action !== "stop" && action !== "emergency-stop" && action !== "status") { await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Telegram trading is restricted to DEMO accounts. No trade was placed." }); return; }
 const controller = env.BOT_CONTROLLERS.get(env.BOT_CONTROLLERS.idFromName(account.account_id));
 const response = await controller.fetch(new Request("https://bot-controller/" + action, { method: action === "status" ? "GET" : "POST", headers: { "content-type": "application/json" }, body: action === "status" ? undefined : JSON.stringify({ account_id: account.account_id, chat_id: chatId, ...(stake !== undefined ? { stake } : {}), ...(market !== undefined ? { market } : {}) }) }));
 const payload = await response.json().catch(() => null) as any;
 const state = payload?.state ?? (payload && typeof payload.mode === "string" ? payload : null);
 if (!response.ok) { await telegramCall(token, "sendMessage", { chat_id: chatId, text: payload?.error || "The controller rejected the request. No trade was placed." }); return; }
 if (action === "configure") { await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Fixed stake saved: " + Number(stake).toFixed(2) + " " + account.currency + ". Automatic stake increases are disabled." }); return; }
 if (action === "market") { await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Trading market saved: " + market + "." }); return; }
 if (!state) { await telegramCall(token, "sendMessage", { chat_id: chatId, text: "No bot has been selected. Send /bots and choose one first.\nAccount: " + account.account_id + " (DEMO, " + account.currency + ")" }); return; }
 const snapshot = payload?.snapshot;
 const label = state.mode === "scheduled" ? (snapshot?.active ? "STRATEGY RUNNING" : snapshot?.phase === "STOPPED" ? "STRATEGY PAUSED" : "CONNECTING / RECONCILING") : state.mode === "emergency_stopped" ? "EMERGENCY STOPPED" : "STOPPED";
 const actionText = action === "start" ? (payload?.message || "Strategy start request accepted.") : action === "status" ? "Current Telegram bot status:" : action === "emergency-stop" ? "Emergency stop applied." : "Strategy stopped."; 
 const text = actionText + "\nAccount: " + account.account_id + " (DEMO, " + account.currency + ")" + "\nBot: " + (state.selectedBot || "Not selected") + "\nStatus: " + label + "\nFixed stake: " + (state.stake ?? 0.35) + " " + account.currency + "\nTrades settled: " + (snapshot?.completedTrades ?? state.completedTrades ?? 0) + "\nSession P/L: " + Number(snapshot?.dailyNet ?? state.dailyNet ?? 0).toFixed(2) + " " + (snapshot?.currency || account.currency) + "\nDetails: " + (snapshot?.lastReason || state.note || "No strategy snapshot yet.");
 await telegramCall(token, "sendMessage", { chat_id: chatId, text });
}
export async function telegramWebhook(request: Request, env: TelegramEnv): Promise<Response | null> {
 const url = new URL(request.url);
 const derivCallback = await handleTelegramDerivCallback(request, env);
 if (derivCallback) return derivCallback;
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
 const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
 if (!token || !secret) return Response.json({ error: "Telegram webhook is not configured." }, { status: 503 });
 if (!safeEqual(supplied, secret)) return new Response("Unauthorized", { status: 401 });
 let update: TelegramUpdate;
 try {
  const raw = await request.text();
  if (raw.length > 64000) return new Response("Payload too large", { status: 413 });
  update = JSON.parse(raw) as TelegramUpdate;
 } catch { return new Response("Invalid JSON", { status: 400 }); }
 const chat = update.message?.chat ?? update.callback_query?.message?.chat;
 const chatId = chat?.id;
 if (!Number.isSafeInteger(chatId) || chat?.type !== "private") return new Response("OK");
 try {
  if (update.callback_query?.id) {
   await telegramCall(token, "answerCallbackQuery", { callback_query_id: update.callback_query.id });
   const data = update.callback_query.data || "";
   if (data.startsWith("bot:")) {
    const bot = bots.find((item) => item[1] === data.slice(4));
    if (bot) {
     const account = await telegramDerivControlAccount(env, chatId as number);
     if (!account || account.account_type !== "demo") {
      await telegramCall(token, "sendMessage", { chat_id: chatId, text: bot[0] + " selected. First link a DEMO Deriv account using /account. No trade was placed." });
     } else {
      const controller = env.BOT_CONTROLLERS.get(env.BOT_CONTROLLERS.idFromName(account.account_id));
      const selected = await controller.fetch(new Request("https://bot-controller/select", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account_id: account.account_id, chat_id: chatId, bot_id: bot[1], currency: account.currency }) }));
      const result = await selected.json().catch(() => null) as any;
      const message = selected.ok ? bot[0] + " selected. " + (result?.state?.note || "") + "\n\nSet a fixed stake with /stake 0.35, then use /startbot. Selection does not place a trade." : (result?.error || "Bot selection failed.");
      await telegramCall(token, "sendMessage", { chat_id: chatId, text: message });
     }
    }
   } else if (data === "help") {
    await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Commands: /bots, /account, /stake 0.35, /market R_50, /startbot, /stopbot, /status, /emergency. Telegram trading is DEMO-only; the selected strategy starts after account reconciliation." });
   } else if (data === "settings") {
    await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Fixed stake: /stake 0.35. Daily loss limit: 5.00. Consecutive-loss stop: 3. Automatic stake increases are disabled." });
   }
   return new Response("OK");
  }
  const command = (update.message?.text || "").trim().split(/\s+/, 1)[0].split("@")[0].toLowerCase();
  if (command === "/start" || command === "/bots") await sendMenu(token, chatId as number);
  else if (command === "/help") await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Commands: /bots, /account, /stake 0.35, /startbot, /stopbot, /status, /emergency. Telegram trading is DEMO-only. Never send your Deriv password or API token in chat." });
  else if (command === "/account") await sendAccount(token, env, chatId as number, url.origin);
  else if (command === "/startbot") await controlBot(token, env, chatId as number, "start");
  else if (command === "/stake") { const stake = Number((update.message?.text || "").trim().split(/\s+/)[1]); if (!Number.isFinite(stake) || stake < 0.35 || stake > 10000) await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Use /stake followed by an amount from 0.35 to 10000 in your account currency." }); else await controlBot(token, env, chatId as number, "configure", stake); }
  else if (command === "/market") { const market = (update.message?.text || "").trim().split(/\s+/)[1] || ""; const allowed = ["R_10","R_25","R_50","R_75","R_100","1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V"]; if (!allowed.includes(market)) await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Use /market followed by R_10, R_25, R_50, R_75, R_100, 1HZ10V, 1HZ15V, 1HZ25V, 1HZ30V, 1HZ50V, 1HZ75V, 1HZ90V or 1HZ100V." }); else await controlBot(token, env, chatId as number, "market", undefined, market); }
  else if (command === "/stopbot") await controlBot(token, env, chatId as number, "stop");
  else if (command === "/emergency") await controlBot(token, env, chatId as number, "emergency-stop");
  else if (command === "/status") await controlBot(token, env, chatId as number, "status");
  else if (command === "/settings") await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Fixed stake: /stake 0.35. Daily loss limit: 5.00. Consecutive-loss stop: 3. Martingale is disabled." });
  else await sendMenu(token, chatId as number);
  return new Response("OK");
 } catch {
  return new Response("Telegram delivery failed", { status: 502 });
 }
}
