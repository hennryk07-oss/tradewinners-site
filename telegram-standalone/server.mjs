import http from "node:http";
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { runClassicBotSession } from "./classic-bot-runner.mjs";
import "./results-channel.mjs";
import { reconcileDemoSettlements } from "./deriv-settlement-reconciler.mjs";
import { handleMarketingCommand, handleMarketingPhotoUpdate, startMarketingScheduler } from "./marketing-content.mjs";

const PORT = Number(process.env.PORT || 10000);
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const PUBLIC_URL = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const WORKER_URL = (process.env.SEVEN7_WORKER_URL || "https://seven7platform.site").replace(/\/+$/, "");
const APP_ID = process.env.DERIV_APP_ID || "351cxvdGd2hNjSeFppaO4";
const DERIV_REDIRECT_URI = "https://seven7platform.site/callback";
const ENCRYPTION_SECRET = process.env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY || "";
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || "574a0904-25a1-48ee-bacc-47bca41b2964";
const CF_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const D1_URL = ACCOUNT_ID && DATABASE_ID
  ? `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`
  : "";
const bots = [
  ["Smart Trader", "smart-trader", "📈"], ["Diamond", "diamond", "💎"], ["Hybrid AI", "hybrid-ai", "🧠"], ["Flash AI", "flash-ai", "⚡"],
  ["Classic Bot", "classic-bot", "🎯"], ["Spin Bot", "spin-bot", "🎡"], ["Speed Bot", "speed-bot", "🚀"], ["AI Bot", "ai-bot", "🤖"]
];
const markets = ["R_10","R_25","R_50","R_75","R_100","1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V"];
const keyboard = {
  inline_keyboard: [
    ...bots.map(([name, id, icon]) => [{ text: `${icon} ${name}`, callback_data: `bot:${id}` }]),
    [{ text: "💎 Trading Panel", callback_data: "panel:open" }],
    [{ text: "Help", callback_data: "help" }, { text: "Settings", callback_data: "settings" }]
  ]
};

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}
function b64url(value) { return Buffer.from(value).toString("base64url"); }
function sha256(value) { return createHash("sha256").update(value).digest(); }
function encrypt(value) {
  if (ENCRYPTION_SECRET.length < 32) throw new Error("Token encryption is not configured");
  const key = sha256(ENCRYPTION_SECRET);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { ciphertext: b64url(encrypted), iv: b64url(iv) };
}
function decrypt(ciphertext, iv) {
  if (ENCRYPTION_SECRET.length < 32) throw new Error("Token encryption is not configured");
  const key = sha256(ENCRYPTION_SECRET);
  const raw = Buffer.from(ciphertext, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString("utf8");
}
async function d1(sql, params = []) {
  if (!D1_URL || !CF_API_TOKEN) throw new Error("Cloudflare D1 connection is not configured");
  let response;
  try {
    response = await fetch(D1_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${CF_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ sql, params: params.map(value => value == null ? "" : String(value)) }),
      signal: AbortSignal.timeout(12000)
    });
  } catch (error) {
    throw new Error("Cloudflare D1 network request failed: " + (error instanceof Error ? error.message : "unknown network error"));
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) throw new Error("Cloudflare D1 request failed");
  return payload.result?.[0] || { results: [] };
}
async function telegram(method, payload) {
  if (!TOKEN) throw new Error("Telegram bot token is not configured");
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    throw new Error("Telegram Bot API network request failed (" + method + "): " + (error instanceof Error ? error.message : "unknown network error"));
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new Error("Telegram API request failed");
  return result.result;
}
async function reply(chatId, text, reply_markup) {
  await telegram("sendMessage", { chat_id: chatId, text, ...(reply_markup ? { reply_markup } : {}) });
}
async function replyStyled(chatId, text, reply_markup) {
  await telegram("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) });
}
function tradingPanelKeyboard(saved, status) {
  const stake = Number(saved.settings.stake ?? 0.35);
  const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
  const active = ["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(status);
  const supportsRun = saved.strategyId === "smart-trader" || saved.strategyId === "classic-bot";
  const runLabel = saved.strategyId === "classic-bot" ? "▶ RUN CLASSIC BOT · DEMO" : "▶ RUN SMART TRADER · DEMO";
  const stakeButtons = [0.35,1,2,5,10,20].map(amount => ({
    text: (stake === amount ? "✓ " : "") + "$" + amount.toFixed(2),
    callback_data: "panel:stake:" + amount
  }));
  const stakeRows = [stakeButtons.slice(0,3), stakeButtons.slice(3,6)];
  return { inline_keyboard: [
    ...stakeRows,
    [{ text: "✏️ Custom stake", callback_data: "panel:custom" }],
    ...markets.reduce((rows, item, i) => {
      if (i % 3 === 0) rows.push([]);
      rows[rows.length - 1].push({ text: (market === item ? "✓ " : "") + item, callback_data: "panel:market:" + item });
      return rows;
    }, []),
    [{ text: active ? "▶ RUNNING" : supportsRun ? runLabel : "⏳ EXECUTION NOT ENABLED", callback_data: active ? "panel:refresh" : supportsRun ? "panel:run" : "panel:unsupported" }],
    [{ text: "■ STOP SESSION", callback_data: "panel:stop" }, { text: "↻ REFRESH", callback_data: "panel:refresh" }]
  ] };
}
function tradingPanelText(saved, status, pnl = 0, trades = 0, highlight = "") {
  const stake = Number(saved.settings.stake ?? 0.35);
  const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
  const bot = bots.find(item => item[1] === saved.strategyId);
  const botName = bot?.[0] || "No bot selected";
  const smartTrader = saved.strategyId === "smart-trader";
  const classicBot = saved.strategyId === "classic-bot";
  const sessionStatus = smartTrader || classicBot ? status.toUpperCase() : "CONFIGURATION ONLY";
  return "💎 SEVEN 7 · BOT CONTROL PANEL\n━━━━━━━━━━━━━━━━\n" +
    "Bot: " + botName + "\nAccount: linked Deriv account · check /account\nMarket: " + market + "\nStake: $" + stake.toFixed(2) +
    "\nSession: " + sessionStatus +
    ((smartTrader || classicBot) ? "\nTrades: " + trades + "/10\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD" : "\nExecution: not enabled for this bot yet") +
    (highlight ? "\n\n" + highlight : "") +
    (smartTrader ? "\n\nChoose stake and market, then press RUN. RUN starts the existing DEMO-only Smart Trader session." : classicBot ? "\n\nChoose stake and market, then press RUN. Classic Bot uses its own website-matched DEMO strategy." : "\n\nYou can configure stake and market here. Trading stays disabled until this bot's own strategy adapter is implemented and tested.");
}
async function refreshTradingPanel(chatId, highlight = "") {
  const saved = await readPrefs(chatId);
  const state = saved.strategyId === "classic-bot" ? await getClassicState(chatId) : await getContinuousState(chatId);
  const messageId = Number(saved.settings.panel_message_id);
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return;
  await telegram("editMessageText", {
    chat_id: chatId, message_id: messageId,
    text: tradingPanelText(saved, state.status, state.pnl, state.trades, highlight),
    reply_markup: tradingPanelKeyboard(saved, state.status)
  }).catch(() => {});
}
async function sendTradingPanel(chatId) {
  const saved = await readPrefs(chatId);
  if (!saved.strategyId) {
    await reply(chatId, "Choose a bot from /bots first. Opening the panel does not start trading.");
    return;
  }
  const state = saved.strategyId === "smart-trader"
    ? await getContinuousState(chatId)
    : saved.strategyId === "classic-bot"
      ? await getClassicState(chatId)
      : { status: "idle", pnl: 0, trades: 0 };
  const message = await telegram("sendMessage", {
    chat_id: chatId,
    text: tradingPanelText(saved, state.status, state.pnl, state.trades),
    reply_markup: tradingPanelKeyboard(saved, state.status)
  });
  await saveSetting(chatId, "panel_message_id", message.message_id);
}
async function showPanelTradeResult(chatId, profit, pnl, trades) {
  const label = profit >= 0 ? "🟢 WIN" : "🔴 LOSS";
  await refreshTradingPanel(chatId, label + " · " + (profit >= 0 ? "+" : "") + profit.toFixed(2) +
    " USD\nSession: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD · " + trades + "/10 trades");
  setTimeout(() => { void refreshTradingPanel(chatId); }, 2600);
}
async function forwardControlCommand(update) {
  if (!WEBHOOK_SECRET || WEBHOOK_SECRET.length < 32) return false;
  let target;
  try {
    target = new URL("/api/telegram/webhook", WORKER_URL);
    if (target.protocol !== "https:") return false;
  } catch { return false; }
  let response;
  try {
    response = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
      },
      body: JSON.stringify(update),
      signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    throw new Error("Main Cloudflare Telegram controller network request failed: " + (error instanceof Error ? error.message : "unknown network error"));
  }
  return response.ok;
}
async function readPrefs(chatId) {
  const result = await d1("SELECT strategy_id, settings_json, updated_at FROM telegram_bot_preferences WHERE chat_id = ?", [String(chatId)]);
  const row = result.results?.[0] || null;
  let settings = {};
  try { settings = row?.settings_json ? JSON.parse(row.settings_json) : {}; } catch {}
  return { row, strategyId: row?.strategy_id || null, settings };
}
async function saveBot(chatId, strategyId) {
  await d1(
    "INSERT INTO telegram_bot_preferences (chat_id, strategy_id, settings_json, updated_at) VALUES (?, ?, '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(chat_id) DO UPDATE SET strategy_id=excluded.strategy_id, updated_at=excluded.updated_at",
    [String(chatId), strategyId]
  );
}
async function saveSetting(chatId, key, value) {
  const saved = await readPrefs(chatId);
  if (!saved.strategyId) return false;
  const settings = { ...saved.settings, [key]: value };
  await d1("UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?", [JSON.stringify(settings), String(chatId)]);
  return true;
}
async function settings(chatId) {
  const saved = await readPrefs(chatId);
  const bot = bots.find((item) => item[1] === saved.strategyId);
  const stake = typeof saved.settings.stake === "number" && Number.isFinite(saved.settings.stake) ? saved.settings.stake : 0.35;
  const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
  const prediction = ["EVEN","ODD","OVER","UNDER","RISE","FALL"].includes(saved.settings.prediction) ? saved.settings.prediction : "not set";
  const digit = Number.isInteger(saved.settings.digit) && saved.settings.digit >= 0 && saved.settings.digit <= 9 ? saved.settings.digit : 5;
  const entryDigit = Number.isInteger(saved.settings.entryDigit) && saved.settings.entryDigit >= 0 && saved.settings.entryDigit <= 9 ? saved.settings.entryDigit : 5;
  await replyStyled(chatId,
    `<b>💎 SEVEN 7 • MY SETTINGS</b>
━━━━━━━━━━━━━━━━
🤖 <b>Selected bot:</b> ${bot?.[0] || "Not selected"}
💰 <b>Stake:</b> $${stake.toFixed(2)} USD
📊 <b>Market:</b> ${market}
🎯 <b>Spin prediction:</b> ${prediction}
🔢 <b>Barrier digit:</b> ${digit}
✨ <b>Entry digit preference:</b> ${entryDigit} (display only)

⚙️ <b>QUICK COMMANDS</b>
<code>/stake 1.00</code>
<code>/market R_100</code>
<code>/prediction UNDER</code>
<code>/digit 5</code>
<code>/entrydigit 5</code>

<i>Settings and preflight do not place trades. Spin Bot requires explicit manual confirmation on the website.</i>
━━━━━━━━━━━━━━━━
✨ seven7platform.site`
  );
}
async function ensureResultsConsentTable() {
  await d1(`CREATE TABLE IF NOT EXISTS telegram_results_channel_consents (
    chat_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    account_type TEXT NOT NULL CHECK (account_type IN ('demo','real')),
    consented_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    revoked_at TEXT,
    PRIMARY KEY (chat_id, account_id)
  )`);
}
async function enableResultsPublishing(chatId) {
  await ensureResultsConsentTable();
  const result = await d1("SELECT account_id,account_type,expires_at FROM telegram_deriv_links WHERE chat_id=?", [String(chatId)]);
  const account = result.results?.[0];
  if (!account || Date.parse(account.expires_at) <= Date.now()) {
    await reply(chatId, "Connect Deriv first with /account, then select your Demo Options account. No account ID needs to be entered manually.");
    return;
  }
  if (account.account_type !== "demo") {
    await reply(chatId, "Public results sharing is currently restricted to your authenticated DEMO Options account. Select Demo with /account first. No Real-account results will be shared.");
    return;
  }
  await d1(`INSERT INTO telegram_results_channel_consents (chat_id,account_id,account_type,consented_at,revoked_at)
    VALUES (?,?, 'demo', strftime('%Y-%m-%dT%H:%M:%fZ','now'), NULL)
    ON CONFLICT(chat_id,account_id) DO UPDATE SET account_type='demo',
      consented_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),revoked_at=NULL`,
    [String(chatId), account.account_id]);
  await reply(chatId, "✅ Demo results-sharing consent saved for the currently linked Deriv Options Demo account. You can revoke it anytime with /results_off. No account ID or personal details will be posted. Automatic publishing remains off until broker-verified settlement syncing is ready.");
}
async function disableResultsPublishing(chatId) {
  await ensureResultsConsentTable();
  await d1("UPDATE telegram_results_channel_consents SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id=? AND revoked_at IS NULL", [String(chatId)]);
  await reply(chatId, "🛑 Results-sharing consent revoked. Your Demo account will no longer be eligible for new SEVEN 7 channel posts.");
}
async function resultsPublishingStatus(chatId) {
  await ensureResultsConsentTable();
  const result = await d1(`SELECT c.account_type,c.consented_at,l.expires_at
    FROM telegram_results_channel_consents c
    INNER JOIN telegram_deriv_links l ON l.chat_id=c.chat_id AND l.account_id=c.account_id
    WHERE c.chat_id=? AND c.revoked_at IS NULL AND c.account_type='demo'
    ORDER BY c.consented_at DESC LIMIT 1`, [String(chatId)]);
  const row = result.results?.[0];
  if (!row || Date.parse(row.expires_at) <= Date.now()) {
    await reply(chatId, "Results sharing is not currently enabled for an active Demo Options link. Use /results_on after connecting and selecting Demo.");
    return;
  }
  await reply(chatId, "✅ Demo results-sharing consent is active. Only broker-verified settled Demo results are eligible. Automatic channel publishing is still waiting for the broker-to-ledger settlement sync.");
}
async function accountStatus(chatId) {
  const result = await d1("SELECT account_id, account_type, currency, balance, expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
  const row = result.results?.[0];
  if (!row) {
    const link = await createDerivLink(chatId);
    await reply(chatId, "No Deriv account is linked yet. Use the secure button below. Never send your password or API token in Telegram.", {
      inline_keyboard: [[{ text: "Connect Deriv securely", url: link }]]
    });
    return;
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    const link = await createDerivLink(chatId);
    await reply(chatId, `Deriv account ${row.account_id} (${String(row.account_type).toUpperCase()}) has expired. Reconnect securely below.`, {
      inline_keyboard: [[{ text: "Reconnect Deriv", url: link }]]
    });
    return;
  }
  await reply(chatId, `Deriv account linked: ${row.account_id}\nType: ${String(row.account_type).toUpperCase()}\nCurrency: ${row.currency}\nBalance at link time: ${row.balance ?? "not provided"}\nAuthorization expires: ${row.expires_at}\n\nAccount linking does not start trades.`);
}
async function createDerivLink(chatId) {
  if (!PUBLIC_URL || ENCRYPTION_SECRET.length < 32) throw new Error("Deriv account linking is not configured");
  const state = `tg_${b64url(randomBytes(32))}`;
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(sha256(verifier));
  const encrypted = encrypt(verifier);
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await d1("INSERT INTO telegram_deriv_link_pending (state_hash, chat_id, verifier_ciphertext, verifier_iv, expires_at) VALUES (?, ?, ?, ?, ?)",
    [sha256(state).toString("hex"), String(chatId), encrypted.ciphertext, encrypted.iv, expires]);
  const auth = new URL("https://auth.deriv.com/oauth2/auth");
  auth.search = new URLSearchParams({
    response_type: "code", client_id: APP_ID, redirect_uri: DERIV_REDIRECT_URI,
    state, code_challenge: challenge, code_challenge_method: "S256", scope: "trade account_manage"
  }).toString();
  return auth.toString();
}
async function finishDerivCallback(url) {
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const oauthError = url.searchParams.get("error") || "";
  if (!state.startsWith("tg_") || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) return { status: 400, text: "Invalid Telegram account-link request." };
  const stateHash = sha256(state).toString("hex");
  const pendingResult = await d1("SELECT state_hash, chat_id, verifier_ciphertext, verifier_iv, expires_at FROM telegram_deriv_link_pending WHERE state_hash = ?", [stateHash]);
  const pending = pendingResult.results?.[0];
  if (!pending || Date.parse(pending.expires_at) <= Date.now()) {
    if (pending) await d1("DELETE FROM telegram_deriv_link_pending WHERE state_hash = ?", [stateHash]);
    return { status: 410, text: "This account-link request expired. Return to Telegram and use /account again." };
  }
  await d1("DELETE FROM telegram_deriv_link_pending WHERE state_hash = ?", [stateHash]);
  if (oauthError) {
    await reply(pending.chat_id, "Deriv account linking was cancelled or rejected. Return to Telegram and use /account to try again.");
    return { status: 400, text: "Deriv authorization was not completed. Return to Telegram." };
  }
  if (code.length < 8 || code.length > 4096) return { status: 400, text: "Deriv did not return a valid authorization code." };
  try {
    const verifier = decrypt(pending.verifier_ciphertext, pending.verifier_iv);
    const tokenResponse = await fetch("https://auth.deriv.com/oauth2/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: APP_ID, code, code_verifier: verifier, redirect_uri: DERIV_REDIRECT_URI }).toString(),
      signal: AbortSignal.timeout(12000)
    });
    const tokenPayload = await tokenResponse.json();
    if (!tokenResponse.ok || typeof tokenPayload.access_token !== "string" || !Number.isFinite(tokenPayload.expires_in)) throw new Error("OAuth token exchange failed");
    const accountsResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
      headers: { authorization: `Bearer ${tokenPayload.access_token}`, accept: "application/json" }, signal: AbortSignal.timeout(12000)
    });
    const accountPayload = await accountsResponse.json();
    const accounts = Array.isArray(accountPayload.data) ? accountPayload.data.filter(a => a && /^[A-Z0-9]{3,32}$/.test(a.account_id) && ["demo","real"].includes(a.account_type) && typeof a.currency === "string") : [];
    if (!accountsResponse.ok || !accounts.length) throw new Error("No Deriv accounts returned");
    const encryptedToken = encrypt(tokenPayload.access_token);
    const expires = new Date(Date.now() + Math.max(60, tokenPayload.expires_in) * 1000).toISOString();
    await d1("DELETE FROM telegram_deriv_accounts WHERE chat_id = ?", [pending.chat_id]);
    for (const account of accounts) {
      await d1("INSERT INTO telegram_deriv_accounts (chat_id,account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at,updated_at) VALUES (?,?,?,?,NULLIF(?, ''),?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
        [pending.chat_id, account.account_id, account.account_type, account.currency, typeof account.balance === "number" ? account.balance : null, encryptedToken.ciphertext, encryptedToken.iv, expires]);
    }
    const rows = accounts.map(a => [{ text: `${a.account_type.toUpperCase()} · ${a.account_id} · ${a.currency}`, callback_data: `account:${a.account_id}` }]);
    await reply(pending.chat_id, "Deriv authorization successful. Choose which account SEVEN 7 should use. REAL accounts can lose actual funds; choose DEMO to test without risking real money. No trade has been placed.", { inline_keyboard: rows });
    return { status: 200, text: "Deriv account linked. Return to Telegram and choose your account." };
  } catch {
    await reply(pending.chat_id, "Deriv account linking could not be completed. Use /account to try again. No trade was placed.");
    return { status: 502, text: "Deriv account linking could not be completed." };
  }
}

function waitForDerivMessage(ws, predicate, timeoutMs) {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); ws.removeEventListener("message", onMessage); ws.removeEventListener("error", onError); ws.removeEventListener("close", onClose); };
    const timer = setTimeout(() => { cleanup(); reject(new Error("Deriv request timed out.")); }, timeoutMs);
    const onMessage = event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message?.error) { cleanup(); reject(new Error(String(message.error.message || "Deriv rejected the request.").slice(0, 180))); return; }
      if (predicate(message)) { cleanup(); resolve(message); }
    };
    const onError = () => { cleanup(); reject(new Error("Deriv WebSocket connection failed.")); };
    const onClose = () => { cleanup(); reject(new Error("Deriv WebSocket connection closed.")); };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("error", onError, { once: true });
    ws.addEventListener("close", onClose, { once: true });
  });
}
async function openDerivSocket(accessToken, accountId) {
  const otpResponse = await fetch(
    `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(12000)
    }
  );
  const otpPayload = await otpResponse.json().catch(() => null);
  const socketUrl = otpPayload?.data?.url;
  if (!otpResponse.ok || typeof socketUrl !== "string" ||
      !socketUrl.startsWith("wss://api.derivws.com/trading/v1/options/ws/") ||
      !/[?&]otp=[^&]+/.test(socketUrl)) {
    const apiMessage = otpPayload?.errors?.[0]?.message;
    throw new Error(typeof apiMessage === "string" ? `Deriv WebSocket authorization failed: ${apiMessage.slice(0, 140)}` : `Deriv OTP request failed (HTTP ${otpResponse.status}).`);
  }
  const ws = new WebSocket(socketUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error("Deriv connection timed out.")); }, 10000);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Could not connect to the authenticated Deriv WebSocket.")); }, { once: true });
    ws.addEventListener("close", event => {
      clearTimeout(timer);
      reject(new Error(`Deriv WebSocket closed before connecting (code ${event.code}).`));
    }, { once: true });
  });
  return ws;
}
function lastDigitFromTick(tick) {
  const quote = Number(tick?.quote);
  const pipSize = Number(tick?.pip_size);
  if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const digits = quote.toFixed(pipSize).replace(".", "").replace(/[^0-9]/g, "");
  return digits ? Number(digits.slice(-1)) : null;
}
async function smartTraderMarketCheck(chatId) {
  let ws;
  try {
    const saved = await readPrefs(chatId);
    if (saved.strategyId !== "smart-trader") {
      await reply(chatId, "Select Smart Trader first with /bots. This DEMO market check does not place a trade.");
      return;
    }
    const stake = typeof saved.settings.stake === "number" ? saved.settings.stake : 0.35;
    const market = typeof saved.settings.market === "string" ? saved.settings.market : "R_100";
    if (!Number.isFinite(stake) || stake < 0.35 || stake > 1000 || !markets.includes(market)) {
      await reply(chatId, "Smart Trader settings are invalid. Set a stake from $0.35 to $1,000 and a supported market, then retry /marketcheck. No trade was placed.");
      return;
    }
    const linked = await d1("SELECT account_id,account_type,currency,token_ciphertext,token_iv,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
    const account = linked.results?.[0];
    if (!account || Date.parse(account.expires_at) <= Date.now()) {
      await reply(chatId, "Your Deriv authorization is missing or expired. Send /account to reconnect. No trade was placed.");
      return;
    }
    if (account.account_type !== "demo" || account.currency !== "USD") {
      await reply(chatId, "This market check is restricted to a USD DEMO account. Select your DEMO USD account with /account. No trade was placed.");
      return;
    }
    const accessToken = decrypt(account.token_ciphertext, account.token_iv);
    if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) throw new Error("Saved Deriv authorization is invalid.");
    ws = await openDerivSocket(accessToken, account.account_id);
    const tickReqId = 71002;
    const tickWait = waitForDerivMessage(ws, message => {
      if (message.msg_type !== "tick") return false;
      return lastDigitFromTick(message.tick) === 2;
    }, 35000);
    ws.send(JSON.stringify({ ticks: market, subscribe: 1, req_id: tickReqId }));
    const tickMessage = await tickWait;
    const tick = tickMessage.tick;
    const quote = Number(tick.quote);
    const tickDigit = lastDigitFromTick(tick);
    const proposalReqId = 71003;
    const proposalWait = waitForDerivMessage(ws, message => message.msg_type === "proposal" && Number(message.req_id) === proposalReqId, 12000);
    ws.send(JSON.stringify({
      proposal: 1, amount: Math.round(stake * 100) / 100, basis: "stake",
      contract_type: "DIGITOVER", barrier: "3", currency: "USD",
      duration: 2, duration_unit: "t", underlying_symbol: market, req_id: proposalReqId
    }));
    const proposalMessage = await proposalWait;
    const proposal = proposalMessage.proposal || {};
    const askPrice = Number(proposal.ask_price);
    const payout = Number(proposal.payout);
    const echoed = proposalMessage.echo_req || {};
    const returnedType = String(proposal.contract_type || echoed.contract_type || "");
    const returnedMarket = String(proposal.underlying_symbol || proposal.symbol || echoed.underlying_symbol || market);
    const returnedBarrier = String(proposal.barrier ?? echoed.barrier ?? "");
    const returnedDuration = Number(proposal.duration ?? echoed.duration);
    const returnedDurationUnit = String(proposal.duration_unit || echoed.duration_unit || "");
    if (!proposal.id || returnedType !== "DIGITOVER" || returnedMarket !== market ||
        returnedBarrier !== "3" || returnedDuration !== 2 || returnedDurationUnit !== "t" ||
        !Number.isFinite(askPrice) || askPrice <= 0 || !Number.isFinite(payout) || payout <= 0) {
      throw new Error("Deriv returned an incomplete or mismatched Digit Over 3 quote.");
    }
    await reply(chatId,
      "💎 SMART TRADER · DEMO MARKET CHECK PASSED\n━━━━━━━━━━━━━━━━\nAccount: " + account.account_id + " (DEMO, USD)\nMarket: " + market +
      "\nLive Deriv quote: " + quote.toFixed(Number(tick.pip_size)) + "\nEntry trigger: final digit " + tickDigit + " ✓\nContract: Digit Over 3 (DIGITOVER)\nDuration: 2 ticks\nStake: $" +
      stake.toFixed(2) + " USD\nProposal price: $" + askPrice.toFixed(2) + " USD\nPotential payout: $" + payout.toFixed(2) +
      " USD\n\nDeriv live ticks were received and a matching proposal was returned. The proposal was NOT purchased. No BUY request was sent, no contract was opened, and automated trading remains disabled.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The live Deriv check failed.";
    await reply(chatId, "⚠️ SMART TRADER DEMO MARKET CHECK NOT COMPLETED\n" + detail +
      "\n\nNo BUY request was sent and no contract was purchased. You can safely retry /marketcheck.");
  } finally {
    try { ws?.close(); } catch {}
  }
}



// One-shot, explicitly confirmed DEMO execution test. The confirmation nonce is
// stored in the existing preferences row and atomically consumed before any BUY.
async function requestSmartTraderDemoTrade(chatId) {
  const saved = await readPrefs(chatId);
  if (saved.strategyId !== "smart-trader") {
    await reply(chatId, "Select Smart Trader first with /bots. No trade was placed.");
    return;
  }
  const linked = await d1("SELECT account_id,account_type,currency,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
  const account = linked.results?.[0];
  if (!account || Date.parse(account.expires_at) <= Date.now()) {
    await reply(chatId, "Deriv authorization is missing or expired. Send /account to reconnect. No trade was placed.");
    return;
  }
  if (account.account_id !== "DOT93349209" || account.account_type !== "demo" || account.currency !== "USD") {
    await reply(chatId, "This one-time test is locked to DEMO USD account DOT93349209. Select that DEMO account with /account. No trade was placed.");
    return;
  }
  const nonce = randomBytes(18).toString("base64url");
  const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const result = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_nonce', ?, '$.pending_demo_trade_expires_at', ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'smart-trader' AND COALESCE(json_extract(settings_json,'$.demo_trade_test_used'),0) = 0 AND COALESCE(json_extract(settings_json,'$.pending_demo_trade_status'),'') != 'executing'",
    [nonce, expires, String(chatId)]
  );
  if (Number(result.meta?.changes || 0) !== 1) {
    await reply(chatId, "The one-time DEMO test has already been used or another test is pending. No trade was placed.");
    return;
  }
  await telegram("sendMessage", {
    chat_id: chatId,
    text: "⚠️ CONFIRM ONE DEMO TRADE\n━━━━━━━━━━━━━━━━\nAccount: DOT93349209 (DEMO, USD)\nMarket: R_100\nStrategy: Digit Over 3 (DIGITOVER)\nEntry trigger: wait for a live final digit 2\nDuration: 2 ticks\nStake: $1.00 USD\n\nPress Confirm only if you authorize this single DEMO purchase. This is not a live account. One confirmation only; no repeat or automated trading. The request expires in 5 minutes.",
    reply_markup: { inline_keyboard: [[{ text: "✅ CONFIRM ONE $1 DEMO TRADE", callback_data: "smartdemo:" + nonce }], [{ text: "Cancel", callback_data: "smartdemo-cancel:" + nonce }]] }
  });
}

async function finishSmartTraderDemoTrade(chatId, nonce) {
  let ws;
  let buyAttempted = false;
  let contractId = null;
  const now = new Date().toISOString();
  const consumed = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_nonce', '', '$.pending_demo_trade_status', 'executing', '$.pending_demo_trade_started_at', ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'smart-trader' AND json_extract(settings_json,'$.pending_demo_trade_nonce') = ? AND json_extract(settings_json,'$.pending_demo_trade_expires_at') > ? AND COALESCE(json_extract(settings_json,'$.demo_trade_test_used'),0) = 0",
    [now, String(chatId), nonce, now]
  );
  if (Number(consumed.meta?.changes || 0) !== 1) {
    await reply(chatId, "This confirmation is invalid, expired, already used, or cancelled. No trade was placed.");
    return;
  }
  try {
    const saved = await readPrefs(chatId);
    if (saved.strategyId !== "smart-trader") throw new Error("Smart Trader is no longer selected.");
    const linked = await d1("SELECT account_id,account_type,currency,token_ciphertext,token_iv,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
    const account = linked.results?.[0];
    if (!account || account.account_id !== "DOT93349209" || account.account_type !== "demo" || account.currency !== "USD" || Date.parse(account.expires_at) <= Date.now()) {
      throw new Error("The approved DEMO account is no longer linked. No BUY request was sent.");
    }
    const accessToken = decrypt(account.token_ciphertext, account.token_iv);
    if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) throw new Error("Saved Deriv authorization is invalid.");
    await reply(chatId, "Confirmation accepted. Waiting for the Smart Trader live entry trigger (final digit 2) on R_100. No purchase has been sent yet.");
    ws = await openDerivSocket(accessToken, account.account_id);
    const tickReqId = 72001;
    const tickWait = waitForDerivMessage(ws, message => message.msg_type === "tick" && lastDigitFromTick(message.tick) === 2, 35000);
    ws.send(JSON.stringify({ ticks: "R_100", subscribe: 1, req_id: tickReqId }));
    await tickWait;
    const proposalReqId = 72002;
    const proposalWait = waitForDerivMessage(ws, message => message.msg_type === "proposal" && Number(message.req_id) === proposalReqId, 12000);
    ws.send(JSON.stringify({
      proposal: 1, amount: 1.00, basis: "stake", contract_type: "DIGITOVER",
      barrier: "3", currency: "USD", duration: 2, duration_unit: "t",
      underlying_symbol: "R_100", req_id: proposalReqId
    }));
    const proposalMessage = await proposalWait;
    const proposal = proposalMessage.proposal || {};
    const askPrice = Number(proposal.ask_price);
    const payout = Number(proposal.payout);
    const echoed = proposalMessage.echo_req || {};
    const returnedType = String(proposal.contract_type || echoed.contract_type || "");
    const returnedMarket = String(proposal.underlying_symbol || proposal.symbol || echoed.underlying_symbol || "");
    const returnedBarrier = String(proposal.barrier ?? echoed.barrier ?? "");
    const returnedDuration = Number(proposal.duration ?? echoed.duration);
    const returnedUnit = String(proposal.duration_unit || echoed.duration_unit || "");
    if (!proposal.id || returnedType !== "DIGITOVER" || returnedMarket !== "R_100" ||
        returnedBarrier !== "3" || returnedDuration !== 2 || returnedUnit !== "t" ||
        !Number.isFinite(askPrice) || askPrice <= 0 || askPrice > 1.00 ||
        !Number.isFinite(payout) || payout <= 0) {
      throw new Error("Deriv did not return a matching proposal within the $1.00 stake cap. No BUY request was sent.");
    }
    const markUsed = await d1(
      "UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.demo_trade_test_used', 1, '$.pending_demo_trade_status', 'buy_sent'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'smart-trader' AND json_extract(settings_json,'$.pending_demo_trade_status') = 'executing'",
      [String(chatId)]
    );
    if (Number(markUsed.meta?.changes || 0) !== 1) throw new Error("The one-shot execution lock could not be secured. No BUY request was sent.");
    const buyReqId = 72003;
    const buyWait = waitForDerivMessage(ws, message => message.msg_type === "buy" && Number(message.req_id) === buyReqId, 12000);
    buyAttempted = true;
    ws.send(JSON.stringify({ buy: proposal.id, price: askPrice, req_id: buyReqId }));
    const buyMessage = await buyWait;
    contractId = String(buyMessage.buy?.contract_id || "");
    if (!/^\d{1,24}$/.test(contractId)) throw new Error("Deriv accepted a BUY response without a valid contract ID. Check the DEMO account before taking any further action.");
    await d1("UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_status', 'contract_open', '$.demo_trade_contract_id', ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?", [contractId, String(chatId)]);
    await reply(chatId, "✅ DEMO contract purchased.\nContract ID: " + contractId + "\nPurchase price: $" + Number(buyMessage.buy.buy_price ?? askPrice).toFixed(2) + " USD\nTracking the two-tick contract to settlement.");
    const settleReqId = 72004;
    const settleWait = waitForDerivMessage(ws, message =>
      message.msg_type === "proposal_open_contract" &&
      String(message.proposal_open_contract?.contract_id || "") === contractId &&
      Number(message.proposal_open_contract?.is_sold) === 1, 30000);
    ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: settleReqId }));
    const settledMessage = await settleWait;
    const settled = settledMessage.proposal_open_contract || {};
    const profit = Number(settled.profit);
    const status = String(settled.status || (profit > 0 ? "won" : profit < 0 ? "lost" : "settled"));
    await d1("UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_status', 'settled', '$.demo_trade_result', ?, '$.demo_trade_profit', ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?", [status, Number.isFinite(profit) ? profit : 0, String(chatId)]);
    await reply(chatId, "🏁 DEMO TRADE SETTLED\n━━━━━━━━━━━━━━━━\nContract: " + contractId + "\nResult: " + status.toUpperCase() + "\nProfit/Loss: " + (Number.isFinite(profit) ? (profit >= 0 ? "+" : "") + profit.toFixed(2) : "not returned") + " USD\n\nOne-time DEMO test complete. No further trades will be submitted by this test.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The DEMO test failed.";
    if (buyAttempted) {
      await d1("UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_status', 'buy_outcome_unknown'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?", [String(chatId)]).catch(() => {});
      await reply(chatId, "⚠️ BUY REQUEST OUTCOME NEEDS CHECKING\n" + detail + "\n" + (contractId ? "Contract ID: " + contractId + "\n" : "") + "Do not retry. Check Deriv DEMO account DOT93349209 and its open contracts/history.");
    } else {
      await d1("UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_nonce', '', '$.pending_demo_trade_status', 'prebuy_failed'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?", [String(chatId)]).catch(() => {});
      await reply(chatId, "⚠️ DEMO test stopped before purchase.\n" + detail + "\nNo BUY request was sent and no contract was purchased. You may request a fresh confirmation if needed.");
    }
  } finally {
    try { ws?.close(); } catch {}
  }
}



// Continuous Smart Trader is a separate, DEMO-only session. It never resumes
// after a process restart; an interrupted or ambiguous BUY requires manual review.
const continuousSessions = new Map();
const classicSessions = new Map();
const CONTINUOUS_MAX_LOSS = 30;
const CONTINUOUS_TARGET = 5;
const CONTINUOUS_MAX_TRADES = 10;
const CONTINUOUS_ACCOUNT = "DOT93349209";

async function getContinuousState(chatId) {
  const saved = await readPrefs(chatId);
  const s = saved.settings || {};
  return {
    saved,
    sessionId: typeof s.continuous_session_id === "string" ? s.continuous_session_id : "",
    status: typeof s.continuous_status === "string" ? s.continuous_status : "idle",
    stopRequested: Number(s.continuous_stop_requested) === 1,
    pnl: Number.isFinite(Number(s.continuous_pnl)) ? Number(s.continuous_pnl) : 0,
    trades: Number.isInteger(Number(s.continuous_trades)) ? Number(s.continuous_trades) : 0,
    reason: typeof s.continuous_reason === "string" ? s.continuous_reason : ""
  };
}
async function updateContinuous(chatId, sessionId, fields, allowedStatuses = null) {
  if (!sessionId || !fields || typeof fields !== "object" || !Object.keys(fields).length) return false;
  const statusClause = allowedStatuses?.length
    ? " AND json_extract(settings_json,'$.continuous_status') IN (" + allowedStatuses.map(() => "?").join(",") + ")"
    : "";
  const buyGuard = fields.continuous_status === "buy_sent"
    ? " AND COALESCE(json_extract(settings_json,'$.continuous_stop_requested'),0) = 0"
    : "";
  const result = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = json_patch(COALESCE(settings_json,'{}'), ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'smart-trader' AND json_extract(settings_json,'$.continuous_session_id') = ?" + statusClause + buyGuard,
    [JSON.stringify(fields), String(chatId), sessionId, ...(allowedStatuses || [])]
  );
  return Number(result.meta?.changes || 0) === 1;
}
async function waitForContinuousTrigger(ws, chatId, sessionId, market, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poll);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("error", onError);
      ws.removeEventListener("close", onClose);
    };
    const finish = value => { if (finished) return; finished = true; cleanup(); resolve(value); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const poll = setInterval(async () => {
      try {
        const state = await getContinuousState(chatId);
        if (state.sessionId !== sessionId || state.stopRequested || !["running","stopping"].includes(state.status)) finish(null);
      } catch { finish(null); }
    }, 1500);
    const onMessage = event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message?.error) { cleanup(); reject(new Error(String(message.error.message || "Deriv rejected the tick request.").slice(0, 160))); return; }
      if (message.msg_type === "tick" && message.tick?.symbol === market && lastDigitFromTick(message.tick) === 2) finish(message.tick);
    };
    const onError = () => { cleanup(); reject(new Error("Deriv WebSocket connection failed while monitoring ticks.")); };
    const onClose = () => { cleanup(); reject(new Error("Deriv WebSocket closed while monitoring ticks.")); };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("error", onError, { once: true });
    ws.addEventListener("close", onClose, { once: true });
    ws.send(JSON.stringify({ ticks: market, subscribe: 1, req_id: 73001 }));
  });
}
async function finishContinuousSession(chatId, sessionId, status, reason, pnl, trades) {
  await updateContinuous(chatId, sessionId, {
    continuous_status: status,
    continuous_reason: reason,
    continuous_pnl: Number(pnl.toFixed(2)),
    continuous_trades: trades,
    continuous_stop_requested: 1
  });
  const label = status === "completed" ? "SESSION COMPLETED" : status === "interrupted" ? "SESSION INTERRUPTED" : "SESSION STOPPED";
  await reply(chatId,
    "💎 SMART TRADER · " + label + "\n━━━━━━━━━━━━━━━━\nReason: " + reason +
    "\nSettled trades: " + trades + "/" + CONTINUOUS_MAX_TRADES +
    "\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD\n\nNo further purchases will be submitted.");
  await refreshTradingPanel(chatId);
}
async function runContinuousSmartTrader(chatId, sessionId) {
  let pnl = 0;
  let trades = 0;
  let outcomeUnknown = false;
  try {
    let state = await getContinuousState(chatId);
    if (state.sessionId !== sessionId || state.status !== "running") return;
    const saved = state.saved;
    const stake = Number(saved.settings.stake ?? 0.35);
    const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
    const linked = await d1("SELECT account_id,account_type,currency,token_ciphertext,token_iv,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
    const account = linked.results?.[0];
    if (!account || account.account_id !== CONTINUOUS_ACCOUNT || account.account_type !== "demo" || account.currency !== "USD" || Date.parse(account.expires_at) <= Date.now()) {
      throw new Error("Reconnect the approved USD DEMO account DOT93349209 with /account. No purchase was sent.");
    }
    const accessToken = decrypt(account.token_ciphertext, account.token_iv);
    if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) throw new Error("Saved Deriv authorization is invalid.");
    await reply(chatId, "🟢 SMART TRADER CONTINUOUS DEMO STARTED\n━━━━━━━━━━━━━━━━\nAccount: " + account.account_id + " (DEMO, USD)\nMarket: " + market + "\nStake: $" + stake.toFixed(2) + "\nEntry: live final digit 2\nContract: Digit Over 3 · 2 ticks\nSession target: +$5.00\nMaximum session loss: -$30.00\nMaximum purchases: 10\n\nOne open contract at a time. Use /stoptrading to stop new purchases. This session will NOT resume after a service restart.");
    while (trades < CONTINUOUS_MAX_TRADES) {
      state = await getContinuousState(chatId);
      if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
        await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested by user.", pnl, trades);
        return;
      }
      const remainingLoss = CONTINUOUS_MAX_LOSS + pnl;
      if (pnl >= CONTINUOUS_TARGET) {
        await finishContinuousSession(chatId, sessionId, "completed", "Profit target of +$5.00 reached.", pnl, trades);
        return;
      }
      if (remainingLoss <= 0) {
        await finishContinuousSession(chatId, sessionId, "completed", "Maximum session loss of -$30.00 reached.", pnl, trades);
        return;
      }
      if (stake > remainingLoss) {
        await finishContinuousSession(chatId, sessionId, "completed", "Selected stake exceeds the remaining $"+remainingLoss.toFixed(2)+" loss budget. Reduce /stake before starting another session.", pnl, trades);
        return;
      }
      let ws;
      let buyAttempted = false;
      let contractId = "";
      try {
        ws = await openDerivSocket(accessToken, account.account_id);
        const tick = await waitForContinuousTrigger(ws, chatId, sessionId, market);
        if (!tick) {
          const latest = await getContinuousState(chatId);
          if (latest.sessionId !== sessionId || latest.stopRequested || latest.status !== "running") {
            await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested while waiting for the entry trigger.", pnl, trades);
            return;
          }
          continue;
        }
        state = await getContinuousState(chatId);
        if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
          await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested before proposal validation.", pnl, trades);
          return;
        }
        const proposalReqId = 73002;
        const proposalWait = waitForDerivMessage(ws, m => m.msg_type === "proposal" && Number(m.req_id) === proposalReqId, 12000);
        ws.send(JSON.stringify({
          proposal: 1, amount: Math.round(stake * 100) / 100, basis: "stake",
          contract_type: "DIGITOVER", barrier: "3", currency: "USD",
          duration: 2, duration_unit: "t", underlying_symbol: market, req_id: proposalReqId
        }));
        const proposalMessage = await proposalWait;
        const proposal = proposalMessage.proposal || {};
        const askPrice = Number(proposal.ask_price);
        const echoed = proposalMessage.echo_req || {};
        const type = String(proposal.contract_type || echoed.contract_type || "");
        const symbol = String(proposal.underlying_symbol || proposal.symbol || echoed.underlying_symbol || "");
        const barrier = String(proposal.barrier ?? echoed.barrier ?? "");
        const duration = Number(proposal.duration ?? echoed.duration);
        const unit = String(proposal.duration_unit || echoed.duration_unit || "");
        if (!proposal.id || type !== "DIGITOVER" || symbol !== market || barrier !== "3" || duration !== 2 || unit !== "t" ||
            !Number.isFinite(askPrice) || askPrice <= 0 || askPrice > stake || askPrice > remainingLoss) {
          throw new Error("Deriv returned a mismatched quote or a price above the requested stake/remaining loss budget. No BUY was sent.");
        }
        const beforeBuy = await getContinuousState(chatId);
        if (beforeBuy.sessionId !== sessionId || beforeBuy.stopRequested || beforeBuy.status !== "running") {
          await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested before purchase.", pnl, trades);
          return;
        }
        const marked = await updateContinuous(chatId, sessionId, {
          continuous_status: "buy_sent",
          continuous_last_buy_at: new Date().toISOString(),
          continuous_last_proposal_price: askPrice
        }, ["running"]);
        if (!marked) throw new Error("Session lock changed before BUY. No purchase was sent.");
        const finalGate = await getContinuousState(chatId);
        if (finalGate.sessionId !== sessionId || finalGate.stopRequested || finalGate.status !== "buy_sent") {
          await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested immediately before purchase.", pnl, trades);
          return;
        }
        const buyReqId = 73003;
        const buyWait = waitForDerivMessage(ws, m => m.msg_type === "buy" && Number(m.req_id) === buyReqId, 12000);
        buyAttempted = true;
        ws.send(JSON.stringify({ buy: proposal.id, price: askPrice, req_id: buyReqId }));
        const buyMessage = await buyWait;
        contractId = String(buyMessage.buy?.contract_id || "");
        if (!/^\d{1,24}$/.test(contractId)) throw new Error("BUY response did not contain a valid contract ID. Check Deriv before retrying.");
        await updateContinuous(chatId, sessionId, {
          continuous_status: "contract_open",
          continuous_contract_id: contractId
        }, ["buy_sent"]);
        await reply(chatId, "✅ DEMO CONTRACT PURCHASED\nContract: " + contractId + "\nStake: $" + Number(buyMessage.buy.buy_price ?? askPrice).toFixed(2) + " USD\nTracking settlement before another purchase.");
        const settleReqId = 73004;
        const settleWait = waitForDerivMessage(ws, m =>
          m.msg_type === "proposal_open_contract" &&
          String(m.proposal_open_contract?.contract_id || "") === contractId &&
          Number(m.proposal_open_contract?.is_sold) === 1, 45000);
        ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: settleReqId }));
        const settlementMessage = await settleWait;
        const settled = settlementMessage.proposal_open_contract || {};
        const profit = Number(settled.profit);
        if (!Number.isFinite(profit)) throw new Error("Deriv settlement did not include a valid profit value.");
        pnl = Number((pnl + profit).toFixed(2));
        trades += 1;
        await updateContinuous(chatId, sessionId, {
          continuous_status: "running",
          continuous_contract_id: "",
          continuous_pnl: pnl,
          continuous_trades: trades,
          continuous_last_result: String(settled.status || "settled"),
          continuous_last_profit: profit
        }, ["contract_open"]);
        await showPanelTradeResult(chatId, profit, pnl, trades);
        await reply(chatId, (profit >= 0 ? "🏆 WIN" : "🔴 LOSS") + " · DEMO SETTLED\nContract: " + contractId +
          "\nTrade P/L: " + (profit >= 0 ? "+" : "") + profit.toFixed(2) + " USD\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) +
          " USD\nTrades: " + trades + "/" + CONTINUOUS_MAX_TRADES);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Continuous session error.";
        if (buyAttempted) {
          outcomeUnknown = true;
          await updateContinuous(chatId, sessionId, {
            continuous_status: "buy_outcome_unknown",
            continuous_reason: detail,
            continuous_stop_requested: 1
          }).catch(() => {});
          await reply(chatId, "⚠️ BUY OUTCOME NEEDS MANUAL CHECK\n" + detail +
            (contractId ? "\nContract: " + contractId : "") +
            "\nNo further purchases will be made. Check the DEMO account's open contracts and history before starting another session.");
          return;
        }
        throw error;
      } finally {
        try { ws?.close(); } catch {}
      }
      if (pnl >= CONTINUOUS_TARGET) {
        await finishContinuousSession(chatId, sessionId, "completed", "Profit target of +$5.00 reached.", pnl, trades);
        return;
      }
      if (pnl <= -CONTINUOUS_MAX_LOSS) {
        await finishContinuousSession(chatId, sessionId, "completed", "Maximum session loss of -$30.00 reached.", pnl, trades);
        return;
      }
      const latest = await getContinuousState(chatId);
      if (latest.stopRequested || latest.status !== "running") {
        await finishContinuousSession(chatId, sessionId, "stopped", "Stop requested. Current contract settled before stopping.", pnl, trades);
        return;
      }
    }
    await finishContinuousSession(chatId, sessionId, "completed", "Maximum of 10 settled trades reached.", pnl, trades);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Continuous session failed safely.";
    if (!outcomeUnknown) await finishContinuousSession(chatId, sessionId, "interrupted", detail + " No further purchases will be made.", pnl, trades).catch(() => {});
    await reply(chatId, "⚠️ SMART TRADER SESSION STOPPED SAFELY\n" + detail + "\nNo additional BUY requests will be sent.");
  } finally {
    continuousSessions.delete(String(chatId));
  }
}
async function startContinuousSmartTrader(chatId) {
  const saved = await readPrefs(chatId);
  if (saved.strategyId !== "smart-trader") {
    await reply(chatId, "Select Smart Trader first with /bots. No trade was placed.");
    return;
  }
  const classicState = await getClassicState(chatId);
  if (["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(classicState.rawStatus)) {
    await reply(chatId, "Classic Bot has an active or unresolved DEMO session. Stop it or complete manual review before starting Smart Trader.");
    return;
  }
  const existing = await getContinuousState(chatId);
  if (["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(existing.status)) {
    await reply(chatId, "A Smart Trader session is already active or needs manual review. Use /tradingstatus or /stoptrading. No new session was started.");
    return;
  }
  const stake = Number(saved.settings.stake ?? 0.35);
  const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
  if (!Number.isFinite(stake) || stake < 0.35 || stake > CONTINUOUS_MAX_LOSS || !markets.includes(market)) {
    await reply(chatId, "Invalid settings. For the $30 session-loss limit, continuous stake must be from $0.35 to $30.00. Set /stake and /market again. No trade was placed.");
    return;
  }
  const linked = await d1("SELECT account_id,account_type,currency,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
  const account = linked.results?.[0];
  if (!account || account.account_id !== CONTINUOUS_ACCOUNT || account.account_type !== "demo" || account.currency !== "USD" || Date.parse(account.expires_at) <= Date.now()) {
    await reply(chatId, "Continuous trading is restricted to your approved USD DEMO account DOT93349209. Use /account to reconnect and select that account. No trade was placed.");
    return;
  }
  const sessionId = randomBytes(18).toString("base64url");
  const settingsValue = {
    ...saved.settings,
    continuous_session_id: sessionId,
    continuous_status: "running",
    continuous_stop_requested: 0,
    continuous_started_at: new Date().toISOString(),
    continuous_pnl: 0,
    continuous_trades: 0,
    continuous_reason: ""
  };
  const result = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'smart-trader' AND COALESCE(json_extract(settings_json,'$.continuous_status'),'idle') NOT IN ('running','stopping','buy_sent','contract_open','buy_outcome_unknown')",
    [JSON.stringify(settingsValue), String(chatId)]
  );
  if (Number(result.meta?.changes || 0) !== 1) {
    await reply(chatId, "A session is already active or requires manual review. No new session was started.");
    return;
  }
  continuousSessions.set(String(chatId), sessionId);
  void runContinuousSmartTrader(chatId, sessionId);
}
async function stopContinuousSmartTrader(chatId) {
  const state = await getContinuousState(chatId);
  if (!state.sessionId || !["running","stopping","buy_sent","contract_open"].includes(state.status)) {
    await reply(chatId, state.status === "buy_outcome_unknown"
      ? "The last BUY outcome is unknown. Do not restart yet; check the Deriv DEMO account's open contracts and history."
      : "No active Smart Trader continuous session was found.");
    return;
  }
  await updateContinuous(chatId, state.sessionId, {
    continuous_stop_requested: 1,
    continuous_reason: "Stop requested by user."
  }, ["running","buy_sent","contract_open","stopping"]);
  await reply(chatId, "🛑 Stop requested. No new purchase will be started. If a contract is already open, it will be tracked to settlement first.");
}
async function continuousTradingStatus(chatId) {
  const state = await getContinuousState(chatId);
  await reply(chatId, "💎 SMART TRADER · SESSION STATUS\n━━━━━━━━━━━━━━━━\nStatus: " + state.status.toUpperCase() +
    "\nSettled trades: " + state.trades + "/" + CONTINUOUS_MAX_TRADES +
    "\nSession P/L: " + (state.pnl >= 0 ? "+" : "") + state.pnl.toFixed(2) + " USD" +
    "\nProfit target: +$5.00\nMaximum loss: -$30.00\n" +
    (state.reason ? "\nReason: " + state.reason : "") +
    (state.status === "buy_outcome_unknown" ? "\n\n⚠️ Check Deriv account history before restarting." : ""));
}
async function interruptContinuousSessionsOnStartup() {
  try {
    const active = await d1(
      "SELECT chat_id,settings_json FROM telegram_bot_preferences WHERE json_extract(settings_json,'$.continuous_status') IN ('running','stopping','buy_sent','contract_open')"
    );
    for (const row of active.results || []) {
      let s = {};
      try { s = JSON.parse(row.settings_json || "{}"); } catch {}
      const prior = s.continuous_status;
      s.continuous_status = prior === "buy_sent" || prior === "contract_open" ? "buy_outcome_unknown" : "interrupted";
      s.continuous_stop_requested = 1;
      s.continuous_reason = "Render restarted. Session was not resumed automatically.";
      await d1("UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ?",
        [JSON.stringify(s), String(row.chat_id)]);
      await reply(row.chat_id, prior === "buy_sent" || prior === "contract_open"
        ? "⚠️ SMART TRADER SESSION INTERRUPTED\nA service restart occurred during a purchase or open contract. No automatic restart is allowed. Check Deriv DEMO open contracts/history before starting again."
        : "ℹ️ SMART TRADER SESSION STOPPED\nRender restarted, so the session was not resumed. No automatic purchases will be made.");
    }
  } catch (error) {
    console.error("Continuous session recovery check failed", error instanceof Error ? error.message : "unknown error");
  }
}


async function getClassicState(chatId) {
  const saved = await readPrefs(chatId);
  const s = saved.settings || {};
  const rawStatus = typeof s.classic_status === "string" ? s.classic_status : "idle";
  const stopRequested = Number(s.classic_stop_requested) === 1;
  return {
    saved,
    sessionId: typeof s.classic_session_id === "string" ? s.classic_session_id : "",
    status: stopRequested && rawStatus === "running" ? "stopping" : rawStatus,
    rawStatus,
    stopRequested,
    pnl: Number.isFinite(Number(s.classic_pnl)) ? Number(s.classic_pnl) : 0,
    trades: Number.isInteger(Number(s.classic_trades)) ? Number(s.classic_trades) : 0,
    reason: typeof s.classic_reason === "string" ? s.classic_reason : "",
  };
}

async function updateClassic(chatId, sessionId, fields, allowedStatuses = null) {
  if (!sessionId || !fields || typeof fields !== "object" || !Object.keys(fields).length) return false;
  const statusClause = allowedStatuses?.length
    ? " AND json_extract(settings_json,'$.classic_status') IN (" + allowedStatuses.map(() => "?").join(",") + ")"
    : "";
  const buyGuard = fields.classic_status === "buy_sent"
    ? " AND COALESCE(json_extract(settings_json,'$.classic_stop_requested'),0) = 0"
    : "";
  const result = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = json_patch(COALESCE(settings_json,'{}'), ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'classic-bot' AND json_extract(settings_json,'$.classic_session_id') = ?" + statusClause + buyGuard,
    [JSON.stringify(fields), String(chatId), sessionId, ...(allowedStatuses || [])]
  );
  return Number(result.meta?.changes || 0) === 1;
}

async function startClassicBotSession(chatId) {
  const saved = await readPrefs(chatId);
  if (saved.strategyId !== "classic-bot") {
    await reply(chatId, "Choose Classic Bot from /bots first. No trade was placed.");
    return;
  }
  const existing = await getClassicState(chatId);
  if (["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(existing.rawStatus)) {
    await reply(chatId, existing.rawStatus === "buy_outcome_unknown"
      ? "⚠️ Classic Bot has an unresolved BUY or contract. Check Deriv DEMO open contracts and history before restarting. No new purchase was sent."
      : "Classic Bot is already active or finishing its current contract. Use STOP or /tradingstatus. No duplicate session was started.");
    return;
  }
  const smartState = await getContinuousState(chatId);
  if (["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(smartState.status)) {
    await reply(chatId, "Smart Trader has an active or unresolved DEMO session. Stop it or complete manual review before starting Classic Bot.");
    return;
  }
  const stake = Number(saved.settings.stake ?? 0.35);
  const market = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
  if (!Number.isFinite(stake) || stake < 0.35 || stake > 30 || !markets.includes(market)) {
    await reply(chatId, "Classic Bot settings are invalid. Set a stake from $0.35 to $30.00 and select a supported market. No trade was placed.");
    return;
  }
  const linked = await d1("SELECT account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at FROM telegram_deriv_links WHERE chat_id = ?", [String(chatId)]);
  const account = linked.results?.[0];
  if (!account || Date.parse(account.expires_at) <= Date.now()) {
    await reply(chatId, "Your Deriv authorization is missing or expired. Send /account to reconnect. No trade was placed.");
    return;
  }
  if (account.account_type !== "demo" || account.currency !== "USD") {
    await reply(chatId, "Classic Bot Telegram RUN is currently DEMO USD only. Select your USD DEMO account in /account. No trade was placed.");
    return;
  }
  const accessToken = decrypt(account.token_ciphertext, account.token_iv);
  if (accessToken.length < 8 || accessToken.length > 4096 || /\\s/.test(accessToken)) {
    await reply(chatId, "Saved Deriv authorization is invalid. Reconnect with /account. No trade was placed.");
    return;
  }
  const sessionId = randomBytes(18).toString("base64url");
  const settingsValue = {
    ...saved.settings,
    classic_session_id: sessionId,
    classic_status: "running",
    classic_stop_requested: 0,
    classic_started_at: new Date().toISOString(),
    classic_pnl: 0,
    classic_trades: 0,
    classic_reason: "",
    classic_contract_id: "",
  };
  const started = await d1(
    "UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'classic-bot' AND COALESCE(json_extract(settings_json,'$.classic_status'),'idle') NOT IN ('running','stopping','buy_sent','contract_open','buy_outcome_unknown')",
    [JSON.stringify(settingsValue), String(chatId)]
  );
  if (Number(started.meta?.changes || 0) !== 1) {
    await reply(chatId, "Classic Bot is already active or requires manual review. No new session was started.");
    return;
  }
  classicSessions.set(String(chatId), sessionId);
  await refreshTradingPanel(chatId, "Classic Bot DEMO session starting…");
  void runClassicBotSession({
    chatId,
    sessionId,
    stake,
    selectedMarket: market,
    account,
    accessToken,
    openDerivSocket,
    d1,
    reply: async (targetChatId, message) => {
      try { await reply(targetChatId, message); } finally { await refreshTradingPanel(targetChatId).catch(() => {}); }
    },
    loadState: async () => {
      const result = await d1("SELECT settings_json FROM telegram_bot_preferences WHERE chat_id = ? AND strategy_id = 'classic-bot'", [String(chatId)]);
      try { return JSON.parse(result.results?.[0]?.settings_json || "{}"); } catch { return null; }
    },
    updateState: (fields, allowedStatuses) => updateClassic(chatId, sessionId, fields, allowedStatuses),
  }).catch(error => {
    const detail = error instanceof Error ? error.message : "Classic Bot runner failed.";
    return reply(chatId, "⚠️ Classic Bot runner stopped safely. " + detail);
  }).finally(async () => {
    if (classicSessions.get(String(chatId)) === sessionId) classicSessions.delete(String(chatId));
    await refreshTradingPanel(chatId).catch(() => {});
  });
}

async function stopClassicBotSession(chatId) {
  const state = await getClassicState(chatId);
  if (!state.sessionId || !["running","stopping","buy_sent","contract_open"].includes(state.rawStatus)) {
    await reply(chatId, state.rawStatus === "buy_outcome_unknown"
      ? "⚠️ Classic Bot BUY outcome is unknown. Check the Deriv DEMO account's open contracts and history before restarting."
      : "No active Classic Bot session was found.");
    return;
  }
  await d1(
    "UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.classic_stop_requested', 1, '$.classic_reason', 'Stop requested by user.'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'classic-bot' AND json_extract(settings_json,'$.classic_session_id') = ?",
    [String(chatId), state.sessionId]
  );
  await reply(chatId, "🛑 Classic Bot STOP requested. No new purchase will be started. If a contract is already open, it will be tracked to settlement first.");
  await refreshTradingPanel(chatId);
}

async function classicTradingStatus(chatId) {
  const state = await getClassicState(chatId);
  await reply(chatId,
    "🎯 CLASSIC BOT · SESSION STATUS\n━━━━━━━━━━━━━━━━\nStatus: " + state.status.toUpperCase() +
    "\nSettled trades: " + state.trades + "/10" +
    "\nSession P/L: " + (state.pnl >= 0 ? "+" : "") + state.pnl.toFixed(2) + " USD" +
    (state.reason ? "\nReason: " + state.reason : "") +
    (state.rawStatus === "buy_outcome_unknown" ? "\n\n⚠️ Check Deriv DEMO account history before restarting." : ""));
}

async function interruptClassicSessionsOnStartup() {
  try {
    const active = await d1(
      "SELECT chat_id,settings_json FROM telegram_bot_preferences WHERE strategy_id = 'classic-bot' AND json_extract(settings_json,'$.classic_status') IN ('running','stopping','buy_sent','contract_open')"
    );
    for (const row of active.results || []) {
      let settings = {};
      try { settings = JSON.parse(row.settings_json || "{}"); } catch {}
      const prior = settings.classic_status;
      const ambiguous = prior === "buy_sent" || prior === "contract_open";
      settings.classic_status = ambiguous ? "buy_outcome_unknown" : "interrupted";
      settings.classic_stop_requested = 1;
      settings.classic_reason = "Render restarted. Classic Bot sessions never resume automatically.";
      await d1("UPDATE telegram_bot_preferences SET settings_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE chat_id = ? AND strategy_id = 'classic-bot'",
        [JSON.stringify(settings), String(row.chat_id)]);
      await reply(row.chat_id, ambiguous
        ? "⚠️ CLASSIC BOT SESSION INTERRUPTED\nRender restarted during a purchase or open contract. No automatic restart is allowed. Check your Deriv DEMO open contracts and history before using RUN again."
        : "ℹ️ CLASSIC BOT SESSION STOPPED\nRender restarted, so the session was not resumed. Press RUN when ready.");
    }
  } catch (error) {
    console.error("Classic Bot startup reconciliation failed", error instanceof Error ? error.message : "unknown error");
  }
}

async function reconcileDemoSettlementsForChat(chatId) {
  const linked = await d1(
    "SELECT account_id,account_type,currency,token_ciphertext,token_iv,expires_at FROM telegram_deriv_links WHERE chat_id = ?",
    [String(chatId)]
  );
  const account = linked.results?.[0];
  if (!account || Date.parse(account.expires_at) <= Date.now()) {
    await reply(chatId, "Your Deriv authorization is missing or expired. Send /account to reconnect. No trades will be placed.");
    return;
  }
  if (account.account_type !== "demo") {
    await reply(chatId, "Settlement synchronization is DEMO-only. Select your Demo Options account with /account. No Real-account history was read.");
    return;
  }
  let result;
  try {
    const accessToken = decrypt(account.token_ciphertext, account.token_iv);
    result = await reconcileDemoSettlements({
      accountId: account.account_id, accountType: account.account_type, currency: account.currency,
      accessToken, d1, openDerivSocket, waitForDerivMessage
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deriv settlement sync failed.";
    await reply(chatId, "⚠️ DEMO SETTLEMENT SYNC NOT COMPLETED\n" + message +
      "\nNo trade was placed. If a D1 write was interrupted, rerun safely; contract-key upserts prevent duplicate ledger rows. Channel publishing remains disabled. Retry /reconcile_demo after checking the Deriv connection.");
    return;
  }
  await reply(chatId,
    "✅ DEMO BROKER SETTLEMENT SYNC COMPLETE\n━━━━━━━━━━━━━━━━\nClosed contracts verified from Deriv: " + result.received +
    "\nLedger records inserted/updated: " + result.written +
    "\nSource: authenticated Deriv profit table\nAccount mode: DEMO\n\nNo trades were placed. Telegram channel publishing remains separately disabled until reconciliation tests and publisher checks pass.");
}

async function handleUpdate(update) {
  const chat = update.message?.chat || update.callback_query?.message?.chat;
  const chatId = chat?.id;
  if (!Number.isSafeInteger(chatId) || chat?.type !== "private") return;
  if (update.message?.photo?.length) { try { await handleMarketingPhotoUpdate(update.message, reply); } catch (error) { console.error("SEVEN 7 image intake failed", error instanceof Error ? error.message : "unknown error"); await reply(chatId, "Image processing failed safely. Nothing was published; try a clearer JPG or PNG."); } return; }
  const incomingText = (update.message?.text || "").trim();
  const incomingCommand = incomingText.split(/\s+/, 1)[0].split("@")[0].toLowerCase();
  if (incomingCommand === "/starttrading") { try { const selected = await readPrefs(chatId); if (selected.strategyId === "classic-bot") await startClassicBotSession(chatId); else await startContinuousSmartTrader(chatId); } catch { await reply(chatId, "Could not start the selected bot safely. No purchase was sent."); } return; }
  if (incomingCommand === "/stoptrading") { try { const classic = await getClassicState(chatId); const smart = await getContinuousState(chatId); if (["running","stopping","buy_sent","contract_open"].includes(classic.rawStatus)) await stopClassicBotSession(chatId); else if (["running","stopping","buy_sent","contract_open"].includes(smart.status)) await stopContinuousSmartTrader(chatId); else await reply(chatId, "No active Telegram trading session was found."); } catch { await reply(chatId, "Could not request stop. Check /tradingstatus; no new session was started."); } return; }
  if (incomingCommand === "/tradingstatus") { try { const selected = await readPrefs(chatId); if (selected.strategyId === "classic-bot") await classicTradingStatus(chatId); else await continuousTradingStatus(chatId); } catch { await reply(chatId, "Could not read the trading session status."); } return; }
  if (incomingCommand === "/demotrade") {
    try { await requestSmartTraderDemoTrade(chatId); }
    catch { await reply(chatId, "Could not prepare the one-time DEMO confirmation. No BUY request was sent."); }
    return;
  }
  if (incomingCommand === "/marketcheck") {
    try { await smartTraderMarketCheck(chatId); }
    catch { await reply(chatId, "Smart Trader DEMO market check failed safely. No BUY request was sent. Retry /marketcheck."); }
    return;
  }
  if (["/preflight", "/startbot", "/stopbot", "/emergency", "/status"].includes(incomingCommand)) {
    try {
      const forwarded = await forwardControlCommand(update);
      if (!forwarded) await reply(chatId, "SEVEN 7 could not reach the main trading controller. No trade was placed. Please retry shortly.");
    } catch {
      await reply(chatId, "SEVEN 7 could not reach the main trading controller. No trade was placed. Please retry shortly.");
    }
    return;
  }
  if (update.callback_query) {
    const query = update.callback_query;
    await telegram("answerCallbackQuery", { callback_query_id: query.id });
    const data = query.data || "";
    if (data.startsWith("bot:") || data.startsWith("panel:") || data.startsWith("smartdemo:") || data.startsWith("smartdemo-cancel:")) {
      await reply(chatId, "Telegram trading-bot controls have been retired. This assistant now supports SEVEN 7 Deriv promotions, education and verified results information. No trade was placed.");
      return;
    }
    if (data.startsWith("smartdemo:")) {
      await finishSmartTraderDemoTrade(chatId, data.slice("smartdemo:".length));
      return;
    }
    if (data === "panel:open") { await sendTradingPanel(chatId); return; }
    if (data === "panel:refresh") { await refreshTradingPanel(chatId); return; }
    if (data === "panel:unsupported") {
      const saved = await readPrefs(chatId);
      const bot = bots.find(item => item[1] === saved.strategyId);
      await reply(chatId, (bot?.[0] || "This bot") + " is not authorized for Telegram execution yet. Its strategy must be mapped to the website bot and tested before any BUY request is enabled. Your settings remain saved; no trade was placed.");
      return;
    }
    if (data === "panel:custom") {
      await saveSetting(chatId, "awaiting_custom_stake", 1);
      await reply(chatId, "Enter your custom DEMO stake in USD (minimum $0.35, maximum $30.00). This only saves the amount; it does not start trading.");
      return;
    }
    if (data.startsWith("panel:stake:")) {
      const amount = Number(data.slice("panel:stake:".length));
      if (!Number.isFinite(amount) || amount < 0.35 || amount > 30) {
        await reply(chatId, "Stake must be between $0.35 and $30.00.");
        return;
      }
      await saveSetting(chatId, "stake", Math.round(amount * 100) / 100);
      await refreshTradingPanel(chatId, "Stake saved: $" + amount.toFixed(2));
      return;
    }
    if (data.startsWith("panel:market:")) {
      const market = data.slice("panel:market:".length);
      if (!markets.includes(market)) return;
      await saveSetting(chatId, "market", market);
      await refreshTradingPanel(chatId, "Market saved: " + market);
      return;
    }
    if (data === "panel:run") {
      const selected = await readPrefs(chatId);
      if (!["smart-trader", "classic-bot"].includes(selected.strategyId)) {
        await reply(chatId, "This bot does not have an approved Telegram execution adapter yet. No BUY request was sent.");
        return;
      }
      await refreshTradingPanel(chatId, "Starting a new DEMO session…");
      try {
        if (selected.strategyId === "classic-bot") await startClassicBotSession(chatId);
        else await startContinuousSmartTrader(chatId);
        await refreshTradingPanel(chatId);
      } catch { await reply(chatId, "Could not start safely. No purchase was sent."); }
      return;
    }
    if (data === "panel:stop") {
      try {
        const classic = await getClassicState(chatId);
        const smart = await getContinuousState(chatId);
        if (["running","stopping","buy_sent","contract_open"].includes(classic.rawStatus)) await stopClassicBotSession(chatId);
        else if (["running","stopping","buy_sent","contract_open"].includes(smart.status)) await stopContinuousSmartTrader(chatId);
        else await reply(chatId, "No active Telegram trading session was found.");
      } catch { await reply(chatId, "Could not request stop. Check session status."); }
      await refreshTradingPanel(chatId, "Stop requested. Any open contract will settle first.");
      return;
    }
    if (data.startsWith("smartdemo-cancel:")) {
      const nonce = data.slice("smartdemo-cancel:".length);
      await d1("UPDATE telegram_bot_preferences SET settings_json = json_set(COALESCE(settings_json,'{}'), '$.pending_demo_trade_nonce', '', '$.pending_demo_trade_status', 'cancelled') WHERE chat_id = ? AND json_extract(settings_json, '$.pending_demo_trade_nonce') = ?", [String(chatId), nonce]);
      await reply(chatId, "DEMO test cancelled. No BUY request was sent.");
      return;
    }
    if (data.startsWith("bot:")) {
      const bot = bots.find(item => item[1] === data.slice(4));
      if (!bot) return;
      const current = await readPrefs(chatId);
      const classicState = await getClassicState(chatId);
      if (current.strategyId === "classic-bot" && ["running","stopping","buy_sent","contract_open","buy_outcome_unknown"].includes(classicState.rawStatus) && bot[1] !== "classic-bot") {
        await reply(chatId, "Stop or finish the active Classic Bot session before switching bots. This prevents two bots from purchasing on the same account.");
        return;
      }
      await saveBot(chatId, bot[1]);
      await replyStyled(chatId, `<b>${bot[0]} selected successfully</b> ✅\n━━━━━━━━━━━━━━━━\nYour preferred strategy has been saved.\n\nUse <code>/selected</code> to view your bot.\nUse <code>/account</code> to link Deriv securely.\n\n<i>Selection does not start trading.</i>`);
    } else if (data.startsWith("account:")) {
      const accountId = data.slice(8);
      const result = await d1("SELECT account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at FROM telegram_deriv_accounts WHERE chat_id = ? AND account_id = ?", [String(chatId), accountId]);
      const row = result.results?.[0];
      if (!row || Date.parse(row.expires_at) <= Date.now()) {
        await reply(chatId, "That account choice is invalid or expired. Send /account to reconnect.");
        return;
      }
      await d1("INSERT INTO telegram_deriv_links (chat_id,account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at,updated_at) VALUES (?,?,?,?,NULLIF(?, ''),?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(chat_id) DO UPDATE SET account_id=excluded.account_id,account_type=excluded.account_type,currency=excluded.currency,balance=excluded.balance,token_ciphertext=excluded.token_ciphertext,token_iv=excluded.token_iv,expires_at=excluded.expires_at,updated_at=excluded.updated_at",
        [String(chatId), row.account_id, row.account_type, row.currency, row.balance, row.token_ciphertext, row.token_iv, row.expires_at]);
      await reply(chatId, `Selected Deriv account: ${row.account_id} (${String(row.account_type).toUpperCase()}, ${row.currency}).\n\nThis selection does not start a bot or place trades.`);
    } else if (data === "settings") await settings(chatId);
    else if (data === "help") await reply(chatId, "Commands: /start, /bots, /panel, /account, /settings, /selected, /stake, /market, /starttrading, /stoptrading, /tradingstatus. /starttrading explicitly starts Smart Trader DEMO execution; /stoptrading requests a safe stop. Other preference commands do not place trades.");
    return;
  }
  const text = (update.message?.text || "").trim();
  const command = text.split(/\s+/, 1)[0].split("@")[0].toLowerCase();
  try { if (await handleMarketingCommand({ chatId, userId: update.message?.from?.id, command, reply })) return; } catch (error) { console.error("Telegram content command failed", error instanceof Error ? error.message : "unknown error"); await reply(chatId, "Content management action failed safely. Check channel permissions and Render logs."); return; }
  const prefsBeforeCommand = await readPrefs(chatId);
  if (Number(prefsBeforeCommand.settings.awaiting_custom_stake) === 1 && !command.startsWith("/")) {
    const amount = Number(text);
    await saveSetting(chatId, "awaiting_custom_stake", 0);
    if (!Number.isFinite(amount) || amount < 0.35 || amount > 30) {
      await reply(chatId, "Invalid custom stake. Enter an amount from $0.35 to $30.00. No trade was started.");
    } else {
      await saveSetting(chatId, "stake", Math.round(amount * 100) / 100);
      await reply(chatId, "Stake saved: $" + amount.toFixed(2) + " USD. No trade was started.");
      await refreshTradingPanel(chatId);
    }
    return;
  }
  const retiredTradingCommands = new Set(["/panel", "/selected", "/settings", "/stake", "/market", "/prediction", "/digit", "/entrydigit", "/starttrading", "/stoptrading", "/tradingstatus", "/demotrade", "/marketcheck", "/preflight", "/startbot", "/stopbot", "/emergency", "/status"]);
  if (retiredTradingCommands.has(command)) {
    await reply(chatId, "Telegram trading-bot controls have been retired. This assistant is now focused on Deriv promotions, education, signal announcements, platform updates and verified results. Visit https://seven7platform.site. No trade was placed.");
    return;
  }
  if (command === "/panel") {
    await sendTradingPanel(chatId);
  } else if (command === "/start" || command === "/bots") {
    await replyStyled(chatId, "<b>🚀 WELCOME TO SEVEN 7 DERIV TRADING HUB</b>\\n<i>Official Promotions & Education Channel Assistant</i>\\n━━━━━━━━━━━━━━━━\\n📚 Deriv digit-market education and trading tips\\n📊 Free signal announcements and strategy updates\\n🎨 SEVEN 7 platform news and promotional campaigns\\n🏆 Broker-verified trading results when available\\n\\n🌐 <a href=\"https://seven7platform.site\">seven7platform.site</a>\\n📢 <a href=\"https://t.me/Seven7_OfficialResults\">Official Telegram Channel</a>\\n\\n<i>Trading involves risk. Signals and automation do not guarantee profits.</i>\\n\\nUse /help for channel-assistant commands.");
  } else if (command === "/help") {
    await reply(chatId, "SEVEN 7 Deriv Trading Hub assistant. This bot now supports channel information and eligible Demo results administration only. Trading-bot selection and execution commands have been retired. Use /results_on, /results_status, /results_off for optional Demo results sharing, or /reconcile_demo to reconcile authenticated Demo settlements. Visit https://seven7platform.site.");
  } else if (command === "/reconcile_demo") await reconcileDemoSettlementsForChat(chatId);
  else if (command === "/results_on") await enableResultsPublishing(chatId);
  else if (command === "/results_off") await disableResultsPublishing(chatId);
  else if (command === "/results_status") await resultsPublishingStatus(chatId);
  else if (command === "/account") await accountStatus(chatId);
  else if (command === "/settings") await settings(chatId);
  else if (command === "/selected") {
    const saved = await readPrefs(chatId);
    const bot = bots.find(item => item[1] === saved.strategyId);
    const session = saved.strategyId === "classic-bot" ? await getClassicState(chatId) : await getContinuousState(chatId);
    await reply(chatId, bot ? `Saved strategy: ${bot[0]}\nUpdated: ${saved.row.updated_at}\nSession: ${session.status.toUpperCase()}\nSession P/L: ${(session.pnl >= 0 ? "+" : "") + session.pnl.toFixed(2)} USD\nUse /tradingstatus for details.` : "No strategy selected yet. Use /bots to choose one.");
  } else if (command === "/stake") {
    const amountText = text.split(/\s+/)[1] || "";
    const amount = Number(amountText);
    if (!amountText || !Number.isFinite(amount) || amount < 0.35 || amount > 1000000) await reply(chatId, "Invalid stake. Enter at least 0.35 USD, for example /stake 1.00. No trade was placed.");
    else if (!await saveSetting(chatId, "stake", Math.round(amount * 100) / 100)) await reply(chatId, "Choose a bot from /bots before saving preferences. No trade was placed.");
    else await reply(chatId, `Stake preference saved: $${(Math.round(amount * 100) / 100).toFixed(2)} USD. This does not start trading.`);
  } else if (command === "/market") {
    const market = (text.split(/\s+/)[1] || "").toUpperCase();
    if (!markets.includes(market)) await reply(chatId, `Invalid market. Choose one of: ${markets.join(", ")}. No trade was placed.`);
    else if (!await saveSetting(chatId, "market", market)) await reply(chatId, "Choose a bot from /bots before saving preferences. No trade was placed.");
    else await reply(chatId, `Market preference saved: ${market}. This does not start trading.`);
  } else if (command === "/prediction") {
    const prediction = (text.split(/\s+/)[1] || "").toUpperCase();
    if (!["EVEN","ODD","OVER","UNDER","RISE","FALL"].includes(prediction)) await reply(chatId, "Choose EVEN, ODD, OVER, UNDER, RISE, or FALL. Example: /prediction UNDER. No trade was placed.");
    else if (!await saveSetting(chatId, "prediction", prediction)) await reply(chatId, "Choose a bot from /bots before saving preferences. No trade was placed.");
    else await reply(chatId, `Spin prediction saved: ${prediction}. Set /digit 5 for OVER/UNDER if needed. This does not start trading.`);
  } else if (command === "/digit" || command === "/entrydigit") {
    const rawDigit = text.split(/\s+/)[1] || "";
    const digit = Number(rawDigit);
    if (!/^[0-9]$/.test(rawDigit)) await reply(chatId, "Enter one digit from 0 to 9, for example /digit 5. No trade was placed.");
    else if (!await saveSetting(chatId, command === "/digit" ? "digit" : "entryDigit", digit)) await reply(chatId, "Choose a bot from /bots before saving preferences. No trade was placed.");
    else await reply(chatId, `${command === "/digit" ? "Contract barrier" : "Optional entry trigger"} saved: ${digit}. This does not start trading.`);
  } else if (["/preflight","/startbot","/stopbot","/emergency","/status"].includes(command)) {
    await reply(chatId, "This command is not enabled in the standalone service yet. No trade was placed. Account linking and preference commands remain available.");
  } else {
    await reply(chatId, "Use /start to open the SEVEN 7 menu.");
  }
}
async function readBody(req, max = 65536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new Error("Payload too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", PUBLIC_URL || "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    const ready = Boolean(TOKEN && WEBHOOK_SECRET.length >= 32 && D1_URL && CF_API_TOKEN && ENCRYPTION_SECRET.length >= 32 && PUBLIC_URL);
    return json(res, ready ? 200 : 503, { ok: ready, service: "seven7-telegram-standalone", telegramConfigured: Boolean(TOKEN && WEBHOOK_SECRET), databaseConfigured: Boolean(D1_URL && CF_API_TOKEN), callbackConfigured: Boolean(PUBLIC_URL && ENCRYPTION_SECRET.length >= 32) });
  }
  if (req.method === "GET" && url.pathname === "/callback") {
    try {
      const result = await finishDerivCallback(url);
      res.writeHead(result.status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return res.end(result.text);
    } catch {
      res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return res.end("Account linking is temporarily unavailable. Return to Telegram and try /account again.");
    }
  }
  if (req.method === "POST" && url.pathname === "/telegram/webhook") {
    if (!TOKEN || !WEBHOOK_SECRET || req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) return json(res, 401, { error: "Unauthorized" });
    try {
      const update = JSON.parse(await readBody(req));
      await handleUpdate(update);
      return json(res, 200, { ok: true });
    } catch (error) {
      console.error("Telegram update processing failed", error instanceof Error ? error.stack || error.message : "unknown error");
      return json(res, 200, { ok: true });
    }
  }
  if (req.method === "GET" && url.pathname === "/") return json(res, 200, { service: "SEVEN 7 Telegram standalone", health: "/health" });
  return json(res, 404, { error: "Not found" });
});
server.listen(PORT, "0.0.0.0", async () => {
  console.log("SEVEN 7 standalone Telegram service listening");
  if (TOKEN && WEBHOOK_SECRET.length >= 32 && PUBLIC_URL && D1_URL && CF_API_TOKEN && ENCRYPTION_SECRET.length >= 32) {
    try {
      await telegram("setWebhook", {
        url: `${PUBLIC_URL}/telegram/webhook`,
        secret_token: WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false
      });
      await telegram("setMyCommands", { commands: [
        { command: "start", description: "Open the SEVEN 7 Deriv Trading Hub" },
        { command: "help", description: "View channel assistant information" },
        { command: "results_on", description: "Opt in to eligible Demo results sharing" },
        { command: "results_status", description: "Check results-sharing consent" },
        { command: "results_off", description: "Revoke results-sharing consent" },
        { command: "reconcile_demo", description: "Reconcile verified Demo settlements" },
        { command: "content_preview", description: "Preview today branded channel post" },
        { command: "content_publish", description: "Publish today channel post now" },
        { command: "content_status", description: "Check today content publishing status" }
      ] });
      console.log("Telegram webhook registered on standalone service");
      startMarketingScheduler();
      await interruptContinuousSessionsOnStartup();
      await interruptClassicSessionsOnStartup();
    } catch {
      console.error("Telegram webhook registration failed; check service environment configuration");
    }
  } else {
    console.log("Telegram webhook registration skipped; required environment variables are missing");
  }
});
