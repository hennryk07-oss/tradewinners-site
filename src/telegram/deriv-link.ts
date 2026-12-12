const APP_ID = "351cxvdGd2hNjSeFppaO4";
const CALLBACK_ORIGIN = "https://seven7platform.site";
const CALLBACK_PATH = "/callback";
type D1Stmt = { bind(...values: unknown[]): D1Stmt; first<T = Record<string, unknown>>(): Promise<T | null>; run(): Promise<unknown> };
type Env = { TRADING_DB: { prepare(sql: string): D1Stmt }; SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string; TELEGRAM_BOT_TOKEN?: string };
type Account = { account_id: string; account_type: "demo" | "real"; currency: string; balance?: number };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const unb64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
const random = (length: number) => { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return b64(bytes); };
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
async function encryptionKey(secret: string) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encrypt(value: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(secret), new TextEncoder().encode(value));
  return { ciphertext: b64(new Uint8Array(cipher)), iv: b64(iv) };
}
async function decrypt(ciphertext: string, iv: string, secret: string) {
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await encryptionKey(secret), unb64(ciphertext));
  return new TextDecoder().decode(clear);
}
async function telegramSend(env: Env, chatId: string, text: string, replyMarkup?: Record<string, unknown>) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }),
    signal: AbortSignal.timeout(8000),
  });
}
export async function createTelegramDerivAuthorization(env: Env, chatId: number, _origin: string): Promise<string> {
  const secret = env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?.trim();
  if (!env.TRADING_DB || !secret || secret.length < 32) throw new Error("Deriv account linking is not configured.");
  const state = `tg_${random(32)}`;
  const verifier = random(48);
  const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const encryptedVerifier = await encrypt(verifier, secret);
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await env.TRADING_DB.prepare("INSERT INTO telegram_deriv_link_pending (state_hash, chat_id, verifier_ciphertext, verifier_iv, expires_at) VALUES (?,?,?,?,?)")
    .bind(await sha256(state), String(chatId), encryptedVerifier.ciphertext, encryptedVerifier.iv, expires).run();
  const redirectUri = `${CALLBACK_ORIGIN}${CALLBACK_PATH}`;
  const auth = new URL("https://auth.deriv.com/oauth2/auth");
  auth.search = new URLSearchParams({
    response_type: "code", client_id: APP_ID, redirect_uri: redirectUri,
    state, code_challenge: challenge, code_challenge_method: "S256",
    scope: "trade account_manage",
  }).toString();
  return auth.toString();
}
export async function telegramDerivAccountStatus(env: Env, chatId: number): Promise<string> {
  if (!env.TRADING_DB) return "Account linking is temporarily unavailable.";
  const row = await env.TRADING_DB.prepare("SELECT account_id, account_type, currency, balance, expires_at FROM telegram_deriv_links WHERE chat_id=?")
    .bind(String(chatId)).first<{account_id:string;account_type:string;currency:string;balance:number|null;expires_at:string}>();
  if (!row) return "No Deriv account is linked yet. Use the Connect Deriv button below. Never send your Deriv password or API token in Telegram.";
  const expired = Date.parse(row.expires_at) <= Date.now();
  return expired
    ? `Deriv account ${row.account_id} (${row.account_type.toUpperCase()}) was linked, but its authorization has expired. Reconnect Deriv to continue.`
    : `Deriv account linked: ${row.account_id}\nType: ${row.account_type.toUpperCase()}\nCurrency: ${row.currency}\nBalance at link time: ${row.balance ?? "not provided"}\nAuthorization expires: ${row.expires_at}\n\nAccount linking does not start trades.`;
}
export async function handleTelegramDerivCallback(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== CALLBACK_PATH || !url.searchParams.get("state")?.startsWith("tg_")) return null;
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const secret = env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?.trim();
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const oauthError = url.searchParams.get("error") || "";
  const errorDescription = url.searchParams.get("error_description") || "";
  if (!secret || secret.length < 32 || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) {
    return new Response("Invalid or expired Telegram account-link request. Return to Telegram and try again.", { status: 400, headers: { "cache-control": "no-store" } });
  }
  const stateHash = await sha256(state);
  const pending = await env.TRADING_DB.prepare("SELECT state_hash, chat_id, verifier_ciphertext, verifier_iv, expires_at FROM telegram_deriv_link_pending WHERE state_hash=?")
    .bind(stateHash).first<{state_hash:string;chat_id:string;verifier_ciphertext:string;verifier_iv:string;expires_at:string}>();
  if (oauthError) {
    if (!pending || Date.parse(pending.expires_at) < Date.now()) {
      if (pending) await env.TRADING_DB.prepare("DELETE FROM telegram_deriv_link_pending WHERE state_hash=?").bind(stateHash).run();
      return new Response("This Telegram account-link request has expired. Return to Telegram and use /account to try again.", { status: 410, headers: { "cache-control": "no-store" } });
    }
    await env.TRADING_DB.prepare("DELETE FROM telegram_deriv_link_pending WHERE state_hash=?").bind(stateHash).run();
    const messages: Record<string, string> = {
      access_denied: "You cancelled or denied the Deriv authorization. Return to Telegram and use /account to try again.",
      invalid_scope: "Deriv rejected the requested permissions. Check that trade and account_manage are enabled for this OAuth app.",
      invalid_client: "Deriv did not recognize this OAuth app. Check the App ID in the Deriv dashboard.",
      unauthorized_client: "This Deriv OAuth app is not authorized for this login flow. Check its app settings.",
      invalid_request: "Deriv rejected the login request. Check that the exact callback URL is registered for this app.",
    };
    const safeError = oauthError.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80) || "authorization_error";
    const safeDescription = errorDescription.replace(/[<>\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
    const message = messages[safeError] || `Deriv returned an authorization error (${safeError}). ${safeDescription}`.trim();
    await telegramSend(env, pending.chat_id, `Deriv account linking was not completed. ${message}`);
    return new Response(message, { status: 400, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
  if (code.length < 8 || code.length > 4096) {
    return new Response("Deriv returned no valid authorization code. Return to Telegram and use /account to start a fresh connection.", { status: 400, headers: { "cache-control": "no-store" } });
  }
  if (!pending || Date.parse(pending.expires_at) < Date.now()) {
    if (pending) await env.TRADING_DB.prepare("DELETE FROM telegram_deriv_link_pending WHERE state_hash=?").bind(stateHash).run();
    return new Response("This Telegram account-link request has expired. Return to Telegram and use /account to try again.", { status: 410, headers: { "cache-control": "no-store" } });
  }
  await env.TRADING_DB.prepare("DELETE FROM telegram_deriv_link_pending WHERE state_hash=?").bind(stateHash).run();
  try {
    const verifier = await decrypt(pending.verifier_ciphertext, pending.verifier_iv, secret);
    const redirectUri = `${url.origin}${CALLBACK_PATH}`;
    const tokenResponse = await fetch("https://auth.deriv.com/oauth2/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: APP_ID, code, code_verifier: verifier, redirect_uri: redirectUri }).toString(),
      signal: AbortSignal.timeout(12000),
    });
    const tokenPayload = await tokenResponse.json() as { access_token?: string; expires_in?: number; error?: string };
    if (!tokenResponse.ok || typeof tokenPayload.access_token !== "string" || typeof tokenPayload.expires_in !== "number" || !Number.isFinite(tokenPayload.expires_in)) throw new Error("Deriv authorization failed.");
    const accountResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
      headers: { authorization: `Bearer ${tokenPayload.access_token}`, accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    const accountPayload = await accountResponse.json() as { data?: Account[] };
    const accounts = Array.isArray(accountPayload.data) ? accountPayload.data.filter(a => a && /^[A-Z0-9]{3,32}$/.test(a.account_id) && (a.account_type === "demo" || a.account_type === "real") && typeof a.currency === "string") : [];
    if (!accountResponse.ok || accounts.length === 0) throw new Error("No Deriv trading account was returned for this authorization.");
    const token = await encrypt(tokenPayload.access_token, secret);
    const expires = new Date(Date.now() + Math.max(60, Math.min(tokenPayload.expires_in, 86400)) * 1000).toISOString();
    await env.TRADING_DB.prepare("DELETE FROM telegram_deriv_accounts WHERE chat_id=?").bind(pending.chat_id).run();
    for (const account of accounts) {
      await env.TRADING_DB.prepare(`INSERT INTO telegram_deriv_accounts (chat_id,account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
        .bind(pending.chat_id,account.account_id,account.account_type,account.currency,typeof account.balance === "number" ? account.balance : null,token.ciphertext,token.iv,expires).run();
    }
    const rows = accounts.map(account => [{ text: `${account.account_type.toUpperCase()} · ${account.account_id} · ${account.currency}`, callback_data: `account:${account.account_id}` }]);
    await telegramSend(env, pending.chat_id, "Deriv authorization successful. Choose which account SEVEN 7 should use. REAL accounts can lose actual funds; choose DEMO to test without risking real money. No trade has been placed.", { inline_keyboard: rows });
    return new Response("<!doctype html><html><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>SEVEN 7 account linked</title><body style=\"font:16px system-ui;max-width:520px;margin:48px auto;padding:20px\"><h2>Deriv account linked</h2><p>Return to Telegram and choose your DEMO or REAL account. SEVEN 7 has not placed a trade.</p></body></html>", { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  } catch {
    await telegramSend(env, pending.chat_id, "Deriv account linking could not be completed. Please return to Telegram and use /account to try again. No trade was placed.");
    return new Response("Deriv account linking could not be completed. Return to Telegram and try again.", { status: 502, headers: { "cache-control": "no-store" } });
  }
}


export async function telegramDerivSelectAccount(env: Env, chatId: number, accountId: string): Promise<{ account_id: string; account_type: string; currency: string } | null> {
  if (!/^[A-Z0-9]{3,32}$/.test(accountId)) return null;
  const row = await env.TRADING_DB.prepare("SELECT account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at FROM telegram_deriv_accounts WHERE chat_id=? AND account_id=?")
    .bind(String(chatId),accountId).first<{account_id:string;account_type:string;currency:string;balance:number|null;token_ciphertext:string;token_iv:string;expires_at:string}>();
  if (!row || Date.parse(row.expires_at) <= Date.now()) return null;
  await env.TRADING_DB.prepare(`INSERT INTO telegram_deriv_links (chat_id,account_id,account_type,currency,balance,token_ciphertext,token_iv,expires_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(chat_id) DO UPDATE SET account_id=excluded.account_id,account_type=excluded.account_type,currency=excluded.currency,balance=excluded.balance,token_ciphertext=excluded.token_ciphertext,token_iv=excluded.token_iv,expires_at=excluded.expires_at,updated_at=excluded.updated_at`)
    .bind(String(chatId),row.account_id,row.account_type,row.currency,row.balance,row.token_ciphertext,row.token_iv,row.expires_at).run();
  return { account_id: row.account_id, account_type: row.account_type, currency: row.currency };
}

export async function telegramDerivControlAccount(env: Env, chatId: number): Promise<{ account_id: string; account_type: string; currency: string } | null> {
  const secret = env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32 || !env.TRADING_DB) return null;
  const row = await env.TRADING_DB.prepare("SELECT account_id, account_type, currency, token_ciphertext, token_iv, expires_at FROM telegram_deriv_links WHERE chat_id=?")
    .bind(String(chatId)).first<{account_id:string;account_type:string;currency:string;token_ciphertext:string;token_iv:string;expires_at:string}>();
  if (!row || Date.parse(row.expires_at) <= Date.now()) return null;
  try {
    const accessToken = await decrypt(row.token_ciphertext, row.token_iv, secret);
    if (accessToken.length < 8) return null;
    return { account_id: row.account_id, account_type: row.account_type, currency: row.currency };
  } catch { return null; }
}


/** Return short-lived decrypted credentials only to the trusted server-side Telegram execution bridge. */
export async function telegramDerivExecutionCredentials(env: Env, chatId: number): Promise<{ account_id: string; account_type: "demo" | "real"; currency: string; access_token: string } | null> {
  const secret = env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32 || !env.TRADING_DB) return null;
  const row = await env.TRADING_DB.prepare("SELECT account_id, account_type, currency, token_ciphertext, token_iv, expires_at FROM telegram_deriv_links WHERE chat_id=?")
    .bind(String(chatId)).first<{account_id:string;account_type:"demo"|"real";currency:string;token_ciphertext:string;token_iv:string;expires_at:string}>();
  if (!row || Date.parse(row.expires_at) <= Date.now() || !["demo", "real"].includes(row.account_type)) return null;
  try {
    const accessToken = await decrypt(row.token_ciphertext, row.token_iv, secret);
    if (accessToken.length < 8 || accessToken.length > 4096 || /\\s/.test(accessToken)) return null;
    return { account_id: row.account_id, account_type: row.account_type, currency: row.currency, access_token: accessToken };
  } catch { return null; }
}
