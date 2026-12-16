import { buildClassicBotTelegramPreflight } from '../trading/classic-bot-telegram-preflight';
import { createTelegramDerivAuthorization, handleTelegramDerivCallback, telegramDerivAccountStatus, telegramDerivControlAccount, telegramDerivExecutionCredentials, telegramDerivSelectAccount } from "./deriv-link";
interface TelegramD1Statement { bind(...values: unknown[]): TelegramD1Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean; meta?: Record<string, unknown> }>; run(): Promise<unknown> }
export interface TelegramEnv {
 TELEGRAM_BOT_TOKEN?: string;
 TELEGRAM_WEBHOOK_SECRET?: string;
 SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string;
 TRADEWINNERS_ENGINE_API_KEY?: string;
 PYTHON_RISK_ENGINE_URL?: string;
 PYTHON_ENGINE?: { fetch(request: Request): Promise<Response> };
 TRADING_DB: { prepare(sql: string): TelegramD1Statement };
 BOT_CONTROLLERS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}
type TelegramUpdate = {
 message?: { chat?: { id?: number; type?: string }; text?: string };
 callback_query?: { id?: string; data?: string; message?: { chat?: { id?: number; type?: string } } };
};
const bots = [
 ["Smart Trader","smart-trader","📈"],["Diamond","diamond","💎"],["Hybrid AI","hybrid-ai","🧠"],["Flash AI","flash-ai","⚡"],
 ["Classic Bot","classic-bot","🎯"],["Spin Bot","spin-bot","🎡"],["Speed Bot","speed-bot","🚀"],["AI Bot","ai-bot","🤖"],
] as const;
const telegramMarkets = ["R_10","R_25","R_50","R_75","R_100","1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V"] as const;
type TelegramPreferences = { stake?: number; market?: string; prediction?: "EVEN" | "ODD" | "OVER" | "UNDER" | "RISE" | "FALL"; digit?: number; entryDigit?: number };
async function readTelegramPreferences(env: TelegramEnv, chatId: number): Promise<{ strategyId: string | null; settings: TelegramPreferences }> {
 const row = await env.TRADING_DB.prepare("SELECT strategy_id, settings_json FROM telegram_bot_preferences WHERE chat_id = ?")
  .bind(String(chatId)).first() as { strategy_id: string; settings_json: string } | null;
 let settings: TelegramPreferences = {};
 try { settings = row?.settings_json ? JSON.parse(row.settings_json) as TelegramPreferences : {}; } catch { settings = {}; }
 return { strategyId: row?.strategy_id ?? null, settings };
}
async function updateTelegramPreference(env: TelegramEnv, chatId: number, key: "stake" | "market", value: number | string): Promise<boolean> {
 const current = await readTelegramPreferences(env, chatId);
 if (!current.strategyId) return false;
 const settings = { ...current.settings, [key]: value };
 await env.TRADING_DB.prepare("UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?")
  .bind(JSON.stringify(settings), String(chatId)).run();
 return true;
}
async function sendSettings(token: string, env: TelegramEnv, chatId: number): Promise<void> {
 const { strategyId, settings } = await readTelegramPreferences(env, chatId);
 const bot = bots.find((item) => item[1] === strategyId);
 const stake = typeof settings.stake === "number" && Number.isFinite(settings.stake) ? settings.stake : 0.35;
 const market = typeof settings.market === "string" && telegramMarkets.includes(settings.market as typeof telegramMarkets[number]) ? settings.market : "R_100";
 await telegramCall(token, "sendMessage", { chat_id: chatId, parse_mode: "HTML",
  text: `<b>💎 SEVEN 7 • MY SETTINGS</b>
━━━━━━━━━━━━━━━━
🤖 <b>Selected bot:</b> ${bot?.[0] ?? "Not selected"}
💰 <b>Stake:</b> $${stake.toFixed(2)} USD
📊 <b>Market:</b> ${market}

⚙️ <b>QUICK COMMANDS</b>
<code>/stake 1.00</code> — change stake
<code>/market R_100</code> — change market

🌐 <b>AVAILABLE MARKETS</b>
${telegramMarkets.join(", ")}

<i>Preferences are saved only. They do not start a bot or place trades. Minimum stake: $0.35 USD.</i>
━━━━━━━━━━━━━━━━
✨ seven7platform.site`
 });
}
const keyboard = { inline_keyboard: [
 ...bots.map((item) => [{ text: `${item[2]} ${item[0]}`, callback_data: `bot:${item[1]}` }]),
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
  chat_id: chatId, parse_mode: "HTML",
  text: "<b>💎 WELCOME TO SEVEN 7</b>\n<i>Official Trading Assistant</i>\n━━━━━━━━━━━━━━━━\n🤖 Choose your preferred bot below.\n🔐 Connect your Deriv account securely.\n\n<b>All eight bots:</b> Illustrative strategy evaluation — not a live signal.\n<i>Evaluations are educational only, not predictions, trade instructions, or authorization to place orders. Bot selection does not start a trade.</i>\n✨ seven7platform.site",
  reply_markup: keyboard,
 });
}
async function sendAccount(token: string, env: TelegramEnv, chatId: number, origin: string): Promise<void> {
 const status = await telegramDerivAccountStatus(env, chatId);
 let replyMarkup: Record<string, unknown>;
 try {
  // An explicit /account request always starts a fresh OAuth flow. This lets
  // users replace stale or undecryptable saved credentials without deleting
  // their existing record before a new account is successfully selected.
  const connectUrl = await createTelegramDerivAuthorization(env, chatId, origin);
  replyMarkup = { inline_keyboard: [[{ text: "Connect Deriv securely", url: connectUrl }]] };
 } catch {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Secure Deriv linking is not configured yet. Please contact SEVEN 7 support. Never send your password or API token in Telegram." });
  return;
 }
 await telegramCall(token, "sendMessage", {
  chat_id: chatId,
  text: `${status}\n\nTo refresh your authorization, tap Connect Deriv securely below and choose your DEMO account. This does not place a trade.`,
  reply_markup: replyMarkup,
 });
}

async function preflightSelectedBot(token: string, env: TelegramEnv, chatId: number): Promise<void> {
 const saved = await readTelegramPreferences(env, chatId);
 const bot = bots.find((item) => item[1] === saved.strategyId);
 if (!bot) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Choose a bot first with /bots. No trade was placed." });
  return;
 }
 const credentials = await telegramDerivExecutionCredentials(env, chatId);
 if (!credentials) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Deriv authorization is missing or expired. Send /account to reconnect. No trade was placed." });
  return;
 }
 if (credentials.account_type !== "demo") {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "The first Telegram execution-connection test is DEMO-only. Select a DEMO account with /account before continuing. No trade was placed." });
  return;
 }
 if (bot[1] === "smart-trader") {
  const stake = typeof saved.settings.stake === "number" ? saved.settings.stake : 0.35;
  const market = typeof saved.settings.market === "string" ? saved.settings.market : "R_100";
  if (!Number.isFinite(stake) || stake < 0.35 || stake > 1000) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Smart Trader stake must be between 0.35 and 1000 USD. Set /stake 1.00, then run /preflight again. No trade was placed." });
   return;
  }
  if (!telegramMarkets.includes(market as typeof telegramMarkets[number])) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Smart Trader market is not supported. Set /market to one of the listed Deriv volatility markets, then run /preflight again. No trade was placed." });
   return;
  }
  if (credentials.currency !== "USD") {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Smart Trader Telegram stake preferences are currently denominated in USD. Link a USD DEMO account before running this preflight. No trade was placed." });
   return;
  }
  await telegramCall(token, "sendMessage", { chat_id: chatId, text:
   `DEMO Smart Trader configuration preflight passed.
Website contract: Digit Over 3 (DIGITOVER), 2 ticks
Live entry trigger: background decision engine selects and validates a candidate digit from 3–9; the candidate is separate from the Over 3 contract barrier.
Account: ${credentials.account_id} (DEMO, ${credentials.currency})
Market: ${market}
Stake: ${stake.toFixed(2)} USD

This preflight validates saved settings and strategy mapping only. It does not read live market ticks, select a current candidate, request a quote, buy a contract, or start automated trading. The website's Smart Trader engine performs its own candidate selection and live-entry validation. No trade was placed.`
  });
  return;
 }
 if (bot[1] === "classic-bot") {
   const stake = typeof saved.settings.stake === "number" ? saved.settings.stake : 0.35;
   const market = typeof saved.settings.market === "string" ? saved.settings.market : "R_100";
   const preflight = buildClassicBotTelegramPreflight({
    accountId: credentials.account_id,
    accountType: credentials.account_type,
    currency: credentials.currency,
    stake,
    market,
   });
   await telegramCall(token, "sendMessage", {
    chat_id: chatId,
    text: "text" in preflight ? preflight.text : preflight.message,
   });
   return;
  }
 if (bot[1] === "spin-bot") {
  const { prediction, digit } = saved.settings;
  const stake = typeof saved.settings.stake === "number" ? saved.settings.stake : 0.35;
  const market = typeof saved.settings.market === "string" ? saved.settings.market : "R_100";
  const validPredictions = ["EVEN", "ODD", "OVER", "UNDER", "RISE", "FALL"] as const;
  if (!prediction || !validPredictions.includes(prediction)) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Spin Bot strategy is not configured. Set /prediction EVEN, ODD, OVER, UNDER, RISE, or FALL, then run /preflight again. No trade was placed." });
   return;
  }
  if ((prediction === "OVER" || prediction === "UNDER") && (!Number.isInteger(digit) || digit! < 0 || digit! > 9)) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Spin Bot OVER/UNDER requires a barrier digit from 0 to 9. Set /digit 5, then run /preflight again. No trade was placed." });
   return;
  }
  if (!Number.isFinite(stake) || stake < 0.35 || stake > 1000 || !telegramMarkets.includes(market as typeof telegramMarkets[number])) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Spin Bot stake or market is outside the supported Telegram limits. Set a stake from 0.35 to 1000 USD and a supported market. No trade was placed." });
   return;
  }
  const contractMap: Record<typeof prediction, string> = {
   EVEN: "DIGITEVEN", ODD: "DIGITODD", OVER: "DIGITOVER", UNDER: "DIGITUNDER", RISE: "CALL", FALL: "PUT",
  };
  const contract = contractMap[prediction];
  const barrierText = prediction === "OVER" || prediction === "UNDER" ? ` (barrier ${digit})` : "";
  const triggerText = Number.isInteger(saved.settings.entryDigit) && saved.settings.entryDigit! >= 0 && saved.settings.entryDigit! <= 9
   ? `\nOptional entry trigger: final digit ${saved.settings.entryDigit}` : "";
  await telegramCall(token, "sendMessage", { chat_id: chatId, text:
   `DEMO Spin Bot configuration preflight passed.\nStrategy: ${prediction} → ${contract}${barrierText}\nAccount: ${credentials.account_id} (DEMO, ${credentials.currency})\nMarket: ${market}\nStake: ${stake.toFixed(2)} USD${triggerText}\n\nThis validates the website-to-Telegram strategy mapping and saved settings only. It does not request a live quote, buy a contract, or start automated trading. Use the website's explicit Spin action to trade. No trade was placed.`
  });
  return;
 }
 if (bot[1] !== "hybrid-ai") {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: `${bot[0]} is selected. Its website strategy still needs to be mapped and validated before preflight is enabled. No trade was placed.` });
  return;
 }
 const stake = typeof saved.settings.stake === "number" ? saved.settings.stake : 0.35;
 const market = typeof saved.settings.market === "string" ? saved.settings.market : "R_100";
 if (!Number.isFinite(stake) || stake < 0.35 || stake > 1000 || !telegramMarkets.includes(market as typeof telegramMarkets[number])) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Saved stake or market is outside the current Python engine preflight limits. Set a valid stake (0.35–1000 USD) and supported market. No trade was placed." });
  return;
 }
 if (!env.PYTHON_RISK_ENGINE_URL?.trim() || !env.TRADEWINNERS_ENGINE_API_KEY?.trim()) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "The private Python risk-engine URL or API key is not configured. No trade was placed." });
  return;
 }
 try {
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const dayEnd = new Date(Date.parse(dayStart) + 24 * 60 * 60 * 1000).toISOString();
  const journal = await env.TRADING_DB.prepare(
   `SELECT
      COALESCE(SUM(CASE WHEN t.opened_at >= ? AND t.opened_at < ? THEN 1 ELSE 0 END), 0) AS trades_today,
      COALESCE(SUM(CASE WHEN t.status IN ('open','unknown') THEN 1 ELSE 0 END), 0) AS open_trades,
      COALESCE(SUM(CASE WHEN t.settled_at >= ? AND t.settled_at < ? AND t.status IN ('won','lost','sold') AND t.profit < 0 THEN t.profit ELSE 0 END), 0) AS realized_daily_loss
    FROM trade_executions t
    INNER JOIN trading_accounts a ON a.account_id = t.account_id
    WHERE t.account_id = ? AND a.account_type = 'demo'`
  ).bind(dayStart, dayEnd, dayStart, dayEnd, credentials.account_id)
   .first<{ trades_today: number; open_trades: number; realized_daily_loss: number }>();
  const d1Risk = {
   trades_today: Math.max(0, Math.min(100000, Number(journal?.trades_today) || 0)),
   open_trades: Math.max(0, Math.min(100000, Number(journal?.open_trades) || 0)),
   realized_daily_loss: Math.min(0, Number(journal?.realized_daily_loss) || 0),
  };
  const engineBase = new URL(env.PYTHON_RISK_ENGINE_URL.trim());
  if (engineBase.protocol !== "https:") throw new Error("The Python risk engine URL must use HTTPS.");
  const callPreflight = async (path: string) => {
   const target = new URL(engineBase.toString());
   while (target.pathname.endsWith("/")) target.pathname = target.pathname.slice(0, -1);
   target.pathname += path;
   target.search = "";
   target.hash = "";
   return fetch(target.toString(), {
    method: "POST",
    headers: { "content-type": "application/json", "authorization": `Bearer ${env.TRADEWINNERS_ENGINE_API_KEY!.trim()}` },
    body: JSON.stringify({
     access_token: credentials.access_token, account_id: credentials.account_id,
     symbol: market, contract_type: "DIGITUNDER", stake,
     duration: 1, duration_unit: "t", barrier: 7,
     d1_trades_today: d1Risk.trades_today,
     d1_open_trades: d1Risk.open_trades,
     d1_realized_daily_loss: d1Risk.realized_daily_loss,
    }),
    signal: AbortSignal.timeout(22000),
   });
  };
  let response = await callPreflight("/v1/deriv/preflight/demo");
  // Older deployed FastAPI builds expose this compatibility route.
  if (response.status === 404) response = await callPreflight("/v1/deriv/demo/preflight");
  const raw = await response.text();
  if (raw.length > 20000) throw new Error("The Python engine returned an oversized response.");
  let result: Record<string, unknown>;
  try { result = JSON.parse(raw) as Record<string, unknown>; }
  catch { throw new Error("The Python engine returned an invalid response."); }
  if (!response.ok) {
   const detail = typeof result.detail === "string" ? result.detail : "The account or proposal check failed.";
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: `DEMO preflight failed: ${detail} No trade was placed.` });
   return;
  }
  const proposal = result.proposal && typeof result.proposal === "object" ? result.proposal as Record<string, unknown> : {};
  const risk = result.risk && typeof result.risk === "object" ? result.risk as Record<string, unknown> : {};
  await telegramCall(token, "sendMessage", { chat_id: chatId, text:
   `DEMO connection preflight passed.\nBot: Hybrid AI\nStrategy check: Over 2 (barrier 2), 2 ticks; prediction signal digit 1 or 0. Automated Telegram trading is not enabled by this preflight.\nAccount: ${credentials.account_id} (DEMO, ${credentials.currency})\nMarket: ${market}\nStake: ${stake.toFixed(2)} USD\nProposal price: ${typeof proposal.ask_price === "number" ? proposal.ask_price : "not returned"}\nRisk decision: ${typeof risk.decision === "string" ? risk.decision : "not returned"}\n\nThis is a connection and risk preflight only. It does NOT buy a contract or start automated trading.`
  });
 } catch {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "DEMO preflight could not reach the Python trading engine. No trade was placed; retry after the engine connection is restored." });
 }
}

async function controlBot(token: string, env: TelegramEnv, chatId: number, action: "start" | "stop" | "emergency-stop" | "status"): Promise<void> {
 const account = await telegramDerivControlAccount(env, chatId);
 if (!account) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Your Deriv authorization is missing or expired. Send /account to reconnect." });
  return;
 }
 let selectedStrategy: string | null = null;
 if (action === "start") {
  const saved = await env.TRADING_DB.prepare("SELECT strategy_id FROM telegram_bot_preferences WHERE chat_id = ?")
   .bind(String(chatId)).first() as { strategy_id: string } | null;
  selectedStrategy = saved?.strategy_id ?? null;
  if (!selectedStrategy || !bots.some((item) => item[1] === selectedStrategy)) {
   await telegramCall(token, "sendMessage", { chat_id: chatId, text: "Choose a bot first with /bots, then use /startbot. No trade has been placed." });
   return;
  }
 }
 const controller = env.BOT_CONTROLLERS.get(env.BOT_CONTROLLERS.idFromName(account.account_id));
 const response = await controller.fetch(new Request(`https://bot-controller/${action}`, {
  method: action === "status" ? "GET" : "POST",
  headers: { "content-type": "application/json" },
  body: action === "status" ? undefined : JSON.stringify({ account_id: account.account_id, account_type: account.account_type, ...(selectedStrategy ? { strategy_id: selectedStrategy } : {}) }),
 }));
 const payload = await response.json().catch(() => null) as { state?: { mode?: string; heartbeatCount?: number; note?: string; strategyId?: string }; mode?: string; heartbeatCount?: number; strategyId?: string } | null;
 // The Durable Object returns a bare state for GET /status, but wraps POST
 // responses as { state }. Accept both shapes so /status works consistently.
 const state = payload?.state ?? (payload && typeof payload.mode === "string" ? payload : null);
 if (!response.ok || (!state && action !== "status")) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: "The bot controller could not complete that request. No trade was placed." });
  return;
 }
 if (!state) {
  await telegramCall(token, "sendMessage", { chat_id: chatId, text: `No controller has been started yet.\nAccount: ${account.account_id} (${account.account_type.toUpperCase()}, ${account.currency})\nStatus: STOPPED\nHeartbeat checks: 0\n\nUse /startbot to start status monitoring. This controller does NOT execute trades.` });
  return;
 }
 const mode = state.mode || "unknown";
 const label = mode === "scheduled" ? "MONITORING ACTIVE" : mode === "emergency_stopped" ? "EMERGENCY STOPPED" : "STOPPED";
 const actionText = action === "start"
  ? "The account monitoring controller is active."
  : action === "status" ? "Current controller status:" : action === "emergency-stop" ? "Emergency stop has been applied." : "The controller has been stopped.";
 await telegramCall(token, "sendMessage", { chat_id: chatId, text: `${actionText}\nAccount: ${account.account_id} (${account.account_type.toUpperCase()}, ${account.currency})\nStrategy: ${state.strategyId || selectedStrategy || 'not selected'}\nStatus: ${label}\nHeartbeat checks: ${state.heartbeatCount ?? 0}\n\nIMPORTANT: This controller currently monitors status only. It does NOT execute trades.` });
}

export async function telegramWebhook(request: Request, env: TelegramEnv): Promise<Response | null> {
 const url = new URL(request.url);
 // Keep unrelated requests out of the Telegram/OAuth handler. The main Worker
 // dispatches every request here, so only enter OAuth handling for its callback.
 if (url.pathname === "/callback") {
  const derivCallback = await handleTelegramDerivCallback(request, env);
  if (derivCallback) return derivCallback;
 }
 if (url.pathname !== "/api/telegram/webhook" && url.pathname !== "/telegram-setup" && url.pathname !== "/api/telegram/setup") return null;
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
    url: "https://seven7-telegram-standalone.onrender.com/telegram/webhook",
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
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
 // Forward legacy Cloudflare webhook traffic to the Render standalone handler.
 // This keeps old Telegram webhook URLs working while ensuring every update
 // uses the current command set and shared D1-backed consent implementation.
 let raw: string;
 try {
  raw = await request.text();
  if (raw.length > 64000) return new Response("Payload too large", { status: 413 });
 } catch {
  return new Response("Invalid request body", { status: 400 });
 }
 try {
  const upstream = await fetch("https://seven7-telegram-standalone.onrender.com/telegram/webhook", {
   method: "POST",
   headers: {
    "content-type": "application/json",
    "X-Telegram-Bot-Api-Secret-Token": secret,
   },
   body: raw,
   signal: AbortSignal.timeout(25000),
  });
  const body = await upstream.text();
  return new Response(body, {
   status: upstream.status,
   headers: {
    "content-type": upstream.headers.get("content-type") || "application/json",
    "cache-control": "no-store",
   },
  });
 } catch {
  return new Response("SEVEN 7 Telegram standalone service unavailable", { status: 502 });
 }
}
