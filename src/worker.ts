interface D1Result<T = Record<string, unknown>> { results?: T[]; success?: boolean; meta?: Record<string, unknown> }
interface D1Statement { bind(...values: unknown[]): D1Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<D1Result<T>>; run(): Promise<unknown> }
interface D1Database { prepare(sql: string): D1Statement }
interface Env { SMART_TRADER_OWNER_ACCESS_CODE?: string; SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string; PYTHON_RISK_ENGINE_URL?: string; TRADEWINNERS_ENGINE_API_KEY?: string; ASSETS: { fetch(request: Request): Promise<Response> }; TRADING_DB: D1Database; PYTHON_ENGINE: { fetch(request: Request): Promise<Response> }; EVEN_ODD_PYTHON: { fetch(request: Request): Promise<Response> }; BOT_CONTROLLERS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } } }
import { hasSmartTraderAccess, smartTraderCustomerAccessApi } from './smart-trader/customer-access';
import { checkInternalEngine, summarizePlatformHealth, type EngineHealthState } from './trading/platform-health';
import { vipBotAccessApi, guardVipWorkspace, hasVipBotAccess } from './smart-trader/vip-bot-access';
type VerifiedDerivAccount = { account_id: string; account_type: 'demo' | 'real'; currency: string; balance?: number | string };
const DERIV_API = 'https://api.derivws.com';
const FLASH_BOT_DERIV_APP_ID = '34ZkCrLF2vSsE35nuxJoy';
const TRADING_EVENT_TYPES = new Set(['session_started','session_stopped','emergency_stop','signal_generated','signal_rejected','proposal_requested','proposal_received','buy_submitted','buy_confirmed','buy_failed','contract_settled','target_profit_reached','reconciliation_started','reconciliation_completed','connection_lost','connection_restored','risk_limit_reached','engine_status']);
const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders } });
const validAccountId = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]{3,32}$/.test(value);
const validIsoDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)) && value.length <= 40;
const readJson = async (request: Request, maxBytes = 16000): Promise<Record<string, unknown> | null> => {
 try { const raw = await request.text(); if (raw.length > maxBytes) return null; const value = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null; } catch { return null; }
};
async function verifyDerivAccount(request: Request, accountId: string): Promise<VerifiedDerivAccount | null> {
 const authorization = request.headers.get('Authorization');
 if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) return null;
 const token = authorization.slice(7).trim();
 if (!token || /\s/.test(token)) return null;
 try {
  const upstream = await fetch('https://api.derivws.com/trading/v1/options/accounts', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  if (!upstream.ok) return null;
  const data = await upstream.json() as { data?: VerifiedDerivAccount[] };
  const accounts = Array.isArray(data.data) ? data.data : [];
  return accounts.find(item => item.account_id === accountId && (item.account_type === 'demo' || item.account_type === 'real')) || null;
 } catch { return null; }
}

const OWNER_COOKIE = 'diamond_owner_access';
const constantTimeEqual = (a: string, b: string) => { let diff = a.length ^ b.length; const size = Math.max(a.length, b.length); for (let i = 0; i < size; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0); return diff === 0; };

const bytesToBase64 = (bytes: Uint8Array) => {
 let binary = '';
 for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
 return btoa(binary);
};
const base64ToBytes = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));
async function flashBotEncryptionKey(secret: string): Promise<CryptoKey> {
 const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
 return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt','decrypt']);
}
async function encryptFlashBotDerivToken(token: string, secret: string): Promise<{ ciphertext: string; iv: string }> {
 const iv = crypto.getRandomValues(new Uint8Array(12));
 const key = await flashBotEncryptionKey(secret);
 const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
 return { ciphertext: bytesToBase64(new Uint8Array(encrypted)), iv: bytesToBase64(iv) };
}
async function decryptFlashBotDerivToken(ciphertext: string, iv: string, secret: string): Promise<string> {
 const key = await flashBotEncryptionKey(secret);
 const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(iv) }, key, base64ToBytes(ciphertext));
 return new TextDecoder().decode(decrypted);
}
async function hashFlashBotSessionSecret(value: string): Promise<string> {
 const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
 return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
const ownerCookieValue = (request: Request) => (request.headers.get('Cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${OWNER_COOKIE}=`))?.slice(OWNER_COOKIE.length + 1) || '';
const hasDiamondOwnerAccess = (request: Request, env: Env) => Boolean(env.SMART_TRADER_OWNER_ACCESS_CODE && env.SMART_TRADER_OWNER_ACCESS_CODE.length >= 32 && constantTimeEqual(ownerCookieValue(request), env.SMART_TRADER_OWNER_ACCESS_CODE));
async function smartTraderOwnerAccessApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/smart-trader/access') return null;
 const origin = request.headers.get('Origin');
 if ((origin && origin !== url.origin) || (request.method !== 'GET' && origin !== url.origin)) return json({ error: 'Invalid request origin.' }, 403);
 if (!env.SMART_TRADER_OWNER_ACCESS_CODE || env.SMART_TRADER_OWNER_ACCESS_CODE.length < 32) return json({ error: 'Owner access is not configured. Contact the site owner.' }, 503);
 if (request.method === 'GET') return json({ authorized: hasDiamondOwnerAccess(request, env) });
 if (request.method === 'DELETE') return json({ ok: true }, 200, { 'set-cookie': `${OWNER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 const body = await readJson(request, 2048);
 if (typeof body?.code !== 'string' || !constantTimeEqual(body.code, env.SMART_TRADER_OWNER_ACCESS_CODE)) return json({ error: 'Incorrect owner access code.' }, 401);
 return json({ ok: true, authorized: true }, 200, { 'set-cookie': `${OWNER_COOKIE}=${env.SMART_TRADER_OWNER_ACCESS_CODE}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800` });
}
async function aiBotPythonBackgroundApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/ai-bot/python-observe') return null;
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 const body = await readJson(request, 12000);
 if (!body || typeof body.symbol !== 'string' || !/^[A-Z0-9_]{2,30}$/.test(body.symbol) || !Array.isArray(body.ticks) || body.ticks.length < 1 || body.ticks.length > 30) {
  return json({ error: 'A market and 1–30 bounded live ticks are required.' }, 400);
 }
 for (const tick of body.ticks) {
  if (!tick || typeof tick !== 'object' || typeof tick.quote !== 'number' || !Number.isFinite(tick.quote) || tick.quote <= 0 ||
      !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
      !Number.isSafeInteger(tick.epoch) || tick.epoch <= 0) {
   return json({ error: 'Invalid live tick observation.' }, 400);
  }
 }
 try {
  const upstream = await env.PYTHON_ENGINE.fetch(new Request('https://python-engine.internal/v1/ai-bot/observe', {
   method: 'POST',
   headers: { 'content-type': 'application/json', accept: 'application/json' },
   body: JSON.stringify({ symbol: body.symbol, ticks: body.ticks }),
  }));
  const raw = await upstream.text();
  if (raw.length > 16000) return json({ error: 'Python AI BOT response exceeded the allowed size.' }, 502);
  return new Response(raw, { status: upstream.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'Python AI BOT background engine is unavailable.' }, 503); }
}

async function pythonConnectionHealthApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/smart-trader/python-connection') return null;
 if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
 const origin = request.headers.get('Origin');
 if (origin && origin !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required. Unlock SmartTrader first.' }, 401);
 const engineApiKey = env.TRADEWINNERS_ENGINE_API_KEY?.trim();
 if (!env.PYTHON_RISK_ENGINE_URL || !engineApiKey) return json({ connected: false, error: 'Python engine URL or API key is not configured.' }, 503);
 let healthUrl: URL;
 try {
  healthUrl = new URL(env.PYTHON_RISK_ENGINE_URL);
  if (healthUrl.protocol !== 'https:') return json({ connected: false, error: 'Python engine URL must use HTTPS.' }, 503);
  healthUrl.pathname = healthUrl.pathname.replace(/\/$/, '') + '/health';
  healthUrl.search = '';
  healthUrl.hash = '';
 } catch { return json({ connected: false, error: 'Python engine URL is invalid.' }, 503); }
 try {
  const upstream = await fetch(healthUrl.toString(), { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  const raw = await upstream.text();
  if (raw.length > 12000) return json({ connected: false, error: 'Python health response was unexpectedly large.' }, 502);
  if (!upstream.ok) return json({ connected: false, upstream_status: upstream.status, error: 'Python health endpoint returned an error.' }, 502);
  let health: Record<string, unknown>;
  try { health = JSON.parse(raw) as Record<string, unknown>; }
  catch { return json({ connected: false, error: 'Python health endpoint did not return valid JSON.' }, 502); }
  // /health is public, so verify the configured key against a protected route as well.
  const authProbe = await fetch(new URL('/v1/engines', healthUrl.origin).toString(), {
   method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${engineApiKey}` }, signal: AbortSignal.timeout(10000),
  });
  if (authProbe.status === 401) return json({ connected: false, error: 'Render is healthy, but its API key does not match Cloudflare. Set Cloudflare TRADEWINNERS_ENGINE_API_KEY to the exact Render value.' }, 503);
  if (!authProbe.ok) return json({ connected: false, upstream_status: authProbe.status, error: 'Python engine API authentication check failed.' }, 502);
  return json({
   connected: health.status === 'healthy',
   service: typeof health.service === 'string' ? health.service : 'unknown',
   status: typeof health.status === 'string' ? health.status : 'unknown',
   python_buy_endpoint: health.python_buy_endpoint === true,
   execution_unlocked: health.execution_unlocked === true,
   execution_mode: typeof health.execution_mode === 'string' ? health.execution_mode : 'unknown',
   checked_via: 'cloudflare-worker-to-render',
  }, health.status === 'healthy' ? 200 : 503);
 } catch { return json({ connected: false, error: 'Cloudflare could not reach the Python engine. It may be waking from sleep; retry shortly.' }, 502); }
}

async function pythonRiskPreflightApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 const match = url.pathname.match(/^\/api\/smart-trader\/python-preflight\/(demo|real)$/);
 if (!match) return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600' } });
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 if (!env.PYTHON_RISK_ENGINE_URL || !env.TRADEWINNERS_ENGINE_API_KEY) return json({ error: 'Python risk engine connection is not configured yet.' }, 503);
 const authorization = request.headers.get('Authorization') || '';
 const accessToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
 if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) return json({ error: 'Reconnect the selected Deriv account before running preflight.' }, 401);
 const body = await readJson(request, 12000);
 const accountType = match[1];
 if (!body || !validAccountId(body.account_id) ||
     typeof body.symbol !== 'string' || !/^[A-Z0-9_]{2,30}$/.test(body.symbol) ||
     typeof body.contract_type !== 'string' || !/^(CALL|PUT|HIGHER|LOWER|DIGITEVEN|DIGITODD|DIGITOVER|DIGITUNDER|DIGITMATCH|DIGITDIFF)$/.test(body.contract_type) ||
     !Number.isFinite(Number(body.stake)) || Number(body.stake) <= 0 || Number(body.stake) > 1000 ||
     !Number.isInteger(body.duration) || Number(body.duration) < 1 || Number(body.duration) > 365 ||
     typeof body.duration_unit !== 'string' || !/^[smhdt]$/.test(body.duration_unit) ||
     (['DIGITOVER','DIGITUNDER','DIGITMATCH','DIGITDIFF'].includes(String(body.contract_type)) &&
      (!Number.isInteger(body.barrier) || Number(body.barrier) < 0 || Number(body.barrier) > 9))) {
  return json({ error: 'Invalid selected-account Python preflight request.' }, 400);
 }
 // Supplement the Python ledger with account-scoped D1 activity. These rows originate
 // from authenticated browser events, so losses are used conservatively and this
 // snapshot is explicitly not treated as a broker-authoritative statement.
 const now = new Date();
 const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
 const dayEnd = new Date(Date.parse(dayStart) + 24 * 60 * 60 * 1000).toISOString();
 let d1Risk: { trades_today: number; open_trades: number; realized_daily_loss: number };
 try {
  const journal = await env.TRADING_DB.prepare(
   `SELECT
      COALESCE(SUM(CASE WHEN t.opened_at >= ? AND t.opened_at < ? THEN 1 ELSE 0 END), 0) AS trades_today,
      COALESCE(SUM(CASE WHEN t.status IN ('open','unknown') THEN 1 ELSE 0 END), 0) AS open_trades,
      COALESCE(SUM(CASE WHEN t.settled_at >= ? AND t.settled_at < ? AND t.status IN ('won','lost','sold') AND t.profit < 0 THEN t.profit ELSE 0 END), 0) AS realized_daily_loss
    FROM trade_executions t
    INNER JOIN trading_accounts a ON a.account_id = t.account_id
    WHERE t.account_id = ? AND a.account_type = ?`
  ).bind(dayStart, dayEnd, dayStart, dayEnd, body.account_id, accountType)
   .first<{ trades_today: number; open_trades: number; realized_daily_loss: number }>();
  d1Risk = {
   trades_today: Math.max(0, Math.min(100000, Number(journal?.trades_today) || 0)),
   open_trades: Math.max(0, Math.min(100000, Number(journal?.open_trades) || 0)),
   realized_daily_loss: Math.min(0, Number(journal?.realized_daily_loss) || 0),
  };
 } catch {
  return json({ error: 'The account trading journal could not be checked for risk context.' }, 503);
 }
 let upstreamUrl: URL;
 try {
  upstreamUrl = new URL(env.PYTHON_RISK_ENGINE_URL);
  if (upstreamUrl.protocol !== 'https:') return json({ error: 'Python risk engine URL must use HTTPS.' }, 503);
  upstreamUrl.pathname = upstreamUrl.pathname.replace(/\/$/, '') + '/v1/deriv/preflight/' + accountType;
  upstreamUrl.search = '';
  upstreamUrl.hash = '';
 } catch { return json({ error: 'Python risk engine URL is invalid.' }, 503); }
 try {
  const upstream = await fetch(upstreamUrl.toString(), {
   method: 'POST',
   headers: { 'content-type': 'application/json', authorization: `Bearer ${env.TRADEWINNERS_ENGINE_API_KEY}` },
   body: JSON.stringify({ ...body, access_token: accessToken, d1_trades_today: d1Risk.trades_today, d1_open_trades: d1Risk.open_trades, d1_realized_daily_loss: d1Risk.realized_daily_loss }),
   signal: AbortSignal.timeout(20000),
  });
  const responseBody = await upstream.text();
  if (responseBody.length > 20000) return json({ error: 'Python risk engine returned an oversized response.' }, 502);
  return new Response(responseBody, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'Python risk engine is unavailable. The existing JavaScript executor has not been changed.' }, 503); }
}


async function pythonBrokerReconciliationApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 const match = url.pathname.match(/^\/api\/smart-trader\/python-reconciliation\/(demo|real)$/);
 if (!match) return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600' } });
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 if (!env.PYTHON_RISK_ENGINE_URL || !env.TRADEWINNERS_ENGINE_API_KEY) return json({ error: 'Python risk engine connection is not configured yet.' }, 503);
 const authorization = request.headers.get('Authorization') || '';
 const accessToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
 if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) return json({ error: 'Reconnect the selected Deriv account before reconciliation.' }, 401);
 const body = await readJson(request, 2048);
 const accountType = match[1];
 if (!body || !validAccountId(body.account_id)) return json({ error: 'A valid selected Deriv account is required.' }, 400);
 const verified = await verifyDerivAccount(request, body.account_id);
 if (!verified || verified.account_type !== accountType) return json({ error: 'Selected Deriv account does not match the requested Demo/Real mode.' }, 401);
 const now = Math.floor(Date.now() / 1000);
 const utcMidnight = Math.floor(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) / 1000);
 // Extend the requested upper bound slightly so the immediately following preflight
 // falls inside the captured UTC window despite network and Deriv round-trip latency.
 const reconciliationDateTo = now + 300;
 let upstreamUrl: URL;
 try {
  upstreamUrl = new URL(env.PYTHON_RISK_ENGINE_URL);
  if (upstreamUrl.protocol !== 'https:') return json({ error: 'Python risk engine URL must use HTTPS.' }, 503);
  upstreamUrl.pathname = upstreamUrl.pathname.replace(/\/$/, '') + '/v1/deriv/' + accountType + '/reconciliation/preview';
  upstreamUrl.search = '';
  upstreamUrl.hash = '';
 } catch { return json({ error: 'Python risk engine URL is invalid.' }, 503); }
 try {
  const upstream = await fetch(upstreamUrl.toString(), {
   method: 'POST',
   headers: { 'content-type': 'application/json', authorization: `Bearer ${env.TRADEWINNERS_ENGINE_API_KEY}` },
   body: JSON.stringify({ account_id: body.account_id, access_token: accessToken, date_from: utcMidnight, date_to: reconciliationDateTo }),
   signal: AbortSignal.timeout(25000),
  });
  const responseBody = await upstream.text();
  if (responseBody.length > 2500000) return json({ error: 'Python reconciliation response exceeded the allowed size.' }, 502);
  if (!upstream.ok) return new Response(responseBody.slice(0, 12000), { status: upstream.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  let result: Record<string, unknown>;
  try { result = JSON.parse(responseBody) as Record<string, unknown>; }
  catch { return json({ error: 'Python reconciliation returned invalid JSON.' }, 502); }
  const imported = result.ledger_import && typeof result.ledger_import === 'object' ? result.ledger_import as Record<string, unknown> : {};
  return json({
   account_id: body.account_id,
   account_type: accountType,
   snapshot_saved: imported.snapshot_saved === true,
   profit_table_complete: result.profit_table_complete === true,
   profit_table_truncated: result.profit_table_truncated === true,
   profit_table_records: Number(result.profit_table_records) || 0,
   broker_contracts_upserted: Number(imported.broker_contracts_upserted) || 0,
   external_broker_contracts: Number(imported.external_broker_contracts) || 0,
   fetched_at: Number(result.fetched_at) || now,
  }, 200);
 } catch { return json({ error: 'Python broker reconciliation is unavailable.' }, 503); }
}

async function evenOddPythonAnalysisApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname === '/api/even-odd/python-health') {
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
  try {
   const upstream = await env.EVEN_ODD_PYTHON.fetch(new Request('https://even-odd-python.internal/health', { method: 'GET' }));
   const raw = await upstream.text();
   if (raw.length > 8000) return json({ connected: false, error: 'Python health response was too large.' }, 502);
   let health: Record<string, unknown>;
   try { health = JSON.parse(raw) as Record<string, unknown>; } catch { return json({ connected: false, error: 'Invalid Python health response.' }, 502); }
   return json({ connected: upstream.ok && health.status === 'healthy', service: health.service, status: health.status, runtime: 'cloudflare-python-worker', execution_enabled: false }, upstream.ok && health.status === 'healthy' ? 200 : 503);
  } catch { return json({ connected: false, error: 'Cloudflare Python analysis Worker is unavailable.' }, 503); }
 }
 if (url.pathname === '/api/even-odd/python-self-test') {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
  if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required. Unlock SmartTrader first.' }, 401);
  const now = Math.floor(Date.now() / 1000);
  const ticks = Array.from({ length: 120 }, (_, index) => ({
   quote: 1000 + index * 0.01,
   digit: index % 10,
   epoch: now - 120 + index,
  }));
  const testPayload = {
   strategy: 'even',
   account_type: 'demo',
   account_id: 'SELFTEST001',
   symbol: 'SELFTEST',
   now_epoch: now,
   ticks,
  };
  try {
   const upstream = await env.EVEN_ODD_PYTHON.fetch(new Request('https://even-odd-python.internal/v1/parity/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json' },
    body: JSON.stringify(testPayload),
   }));
   const responseBody = await upstream.text();
   if (responseBody.length > 40000) return json({ passed: false, error: 'Python self-test response was too large.' }, 502);
   let report: Record<string, unknown>;
   try { report = JSON.parse(responseBody) as Record<string, unknown>; }
   catch { return json({ passed: false, error: 'Python self-test returned invalid JSON.' }, 502); }
   const layers = Array.isArray(report.layers) ? report.layers : [];
   const passed = upstream.ok && layers.length === 18 &&
    report.service === 'tradewinners-even-odd-python' &&
    report.analysis_only === true && report.trade_authorized === false &&
    report.execution_enabled === false && report.sample_count === 120;
   return json({
    passed,
    self_test: true,
    sample_source: 'synthetic_test_data',
    real_market_data_used: false,
    deriv_account_used: false,
    trade_placed: false,
    execution_enabled: false,
    expected_layers: 18,
    received_layers: layers.length,
    report,
   }, passed ? 200 : 502);
  } catch { return json({ passed: false, self_test: true, error: 'Cloudflare Python analysis Worker is unavailable.' }, 503); }
 }
 if (url.pathname !== '/api/even-odd/python-analysis') return null;
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 const authorization = request.headers.get('Authorization') || '';
 const accessToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
 if (accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) return json({ error: 'Reconnect the selected Deriv account before analysis.' }, 401);
 const body = await readJson(request, 100000);
 if (!body || !validAccountId(body.account_id) || !['demo','real'].includes(String(body.account_type)) ||
     !['even','odd'].includes(String(body.strategy)) || typeof body.symbol !== 'string' ||
     !/^[A-Z0-9_]{2,30}$/.test(body.symbol) || !Array.isArray(body.ticks) || body.ticks.length > 600 ||
     body.ticks.some((tick: any) => !tick || !Number.isFinite(Number(tick.quote)) || Number(tick.quote) <= 0 ||
       !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
       !Number.isInteger(tick.epoch) || tick.epoch < 0)) {
  return json({ error: 'Invalid Even/Odd Python analysis request.' }, 400);
 }
 const verified = await verifyDerivAccount(request, body.account_id);
 if (!verified || verified.account_type !== body.account_type) return json({ error: 'Selected Deriv account does not match the requested Demo/Real mode.' }, 401);
 try {
  const upstream = await env.EVEN_ODD_PYTHON.fetch(new Request('https://even-odd-python.internal/v1/parity/analyze', {
   method: 'POST',
   headers: { 'content-type': 'application/json', 'accept': 'application/json' },
   body: JSON.stringify(body),
  }));
  const responseBody = await upstream.text();
  if (responseBody.length > 40000) return json({ error: 'Python parity analysis response was too large.' }, 502);
  return new Response(responseBody, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'Cloudflare Python parity analysis is temporarily unavailable.' }, 503); }
}


async function flashPythonShadowApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/flash-ai/python-shadow') return null;
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasVipBotAccess(request, env, 'flash-ai')) && !(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Flash AI VIP access required.' }, 401);
 const body = await readJson(request, 80000);
 if (!body || body.strategy_id !== 'flash-ai-under7' ||
     !['demo', 'real'].includes(String(body.account_type)) ||
     typeof body.symbol !== 'string' || !/^[A-Z0-9_]{2,30}$/.test(body.symbol) ||
     body.contract_type !== 'DIGITUNDER' ||
     typeof body.currency !== 'string' || !/^[A-Z_]{2,12}$/.test(body.currency) ||
     !Number.isFinite(Number(body.stake)) || Number(body.stake) <= 0 || Number(body.stake) > 1000 ||
     !Array.isArray(body.ticks) || body.ticks.length < 30 || body.ticks.length > 120 ||
     body.ticks.some((tick: any) => !tick || !Number.isFinite(Number(tick.quote)) || Number(tick.quote) <= 0 ||
       !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
       !Number.isInteger(tick.epoch) || tick.epoch < 0)) {
  return json({ error: 'Invalid Flash AI Python observation.' }, 400);
 }
 try {
  const upstream = await env.PYTHON_ENGINE.fetch(new Request('https://python-engine/v1/flash-ai/observe', {
   method: 'POST', headers: { 'content-type': 'application/json', 'accept': 'application/json' }, body: JSON.stringify(body),
  }));
  const responseBody = await upstream.text();
  if (responseBody.length > 30000) return json({ error: 'Python Flash AI observation response was too large.' }, 502);
  return new Response(responseBody, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'Flash AI Python background engine is temporarily unavailable.' }, 503); }
}

async function speedBotExecutionApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 const match = url.pathname.match(/^\/api\/speed-bot\/burst\/(demo|real)$/);
 if (!match) return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600' } });
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 if (!env.PYTHON_RISK_ENGINE_URL || !env.TRADEWINNERS_ENGINE_API_KEY) return json({ error: 'The private Python execution engine is not configured.' }, 503);
 const authorization = request.headers.get('Authorization') || '';
 const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
 if (token.length < 8 || token.length > 4096 || /\s/.test(token)) return json({ error: 'Deriv trade authorization is required.' }, 401);
 const body = await readJson(request, 8000);
 if (!body || !validAccountId(body.account_id) || typeof body.symbol !== 'string' ||
     !/^(R_(10|25|50|75|100)|1HZ(10|15|25|30|50|75|90|100)V)$/.test(body.symbol) ||
     !Number.isFinite(Number(body.stake)) || Number(body.stake) <= 0 || Number(body.stake) > 1000 ||
     body.quantity !== 3 ||
     typeof body.idempotency_prefix !== 'string' || !/^[A-Za-z0-9_-]{12,100}$/.test(body.idempotency_prefix) ||
     typeof body.signal_prefix !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(body.signal_prefix)) {
  return json({ error: 'Invalid Robot Bot burst request. Exactly three Under 8 purchases are required.' }, 400);
 }
 const verified = await verifyDerivAccount(request, body.account_id);
 if (!verified || verified.account_type !== match[1]) return json({ error: 'Selected Deriv account could not be verified for this account mode.' }, 401);
 const now = new Date();
 const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
 const dayEnd = new Date(Date.parse(dayStart) + 24 * 60 * 60 * 1000).toISOString();
 let d1Risk: { trades_today: number; open_trades: number; realized_daily_loss: number };
 try {
  const journal = await env.TRADING_DB.prepare(
   `SELECT
      COALESCE(SUM(CASE WHEN t.opened_at >= ? AND t.opened_at < ? THEN 1 ELSE 0 END), 0) AS trades_today,
      COALESCE(SUM(CASE WHEN t.status IN ('open','unknown') THEN 1 ELSE 0 END), 0) AS open_trades,
      COALESCE(SUM(CASE WHEN t.settled_at >= ? AND t.settled_at < ? AND t.status IN ('won','lost','sold') AND t.profit < 0 THEN t.profit ELSE 0 END), 0) AS realized_daily_loss
    FROM trade_executions t
    INNER JOIN trading_accounts a ON a.account_id = t.account_id
    WHERE t.account_id = ? AND a.account_type = ?`
  ).bind(dayStart, dayEnd, dayStart, dayEnd, body.account_id, match[1])
   .first<{ trades_today: number; open_trades: number; realized_daily_loss: number }>();
  d1Risk = {
   trades_today: Math.max(0, Math.min(100000, Number(journal?.trades_today) || 0)),
   open_trades: Math.max(0, Math.min(100000, Number(journal?.open_trades) || 0)),
   realized_daily_loss: Math.min(0, Number(journal?.realized_daily_loss) || 0),
  };
 } catch { return json({ error: 'The account trading journal could not be checked for risk context.' }, 503); }
 let upstreamUrl: URL;
 try {
  upstreamUrl = new URL(env.PYTHON_RISK_ENGINE_URL);
  if (upstreamUrl.protocol !== 'https:') return json({ error: 'Python execution engine URL must use HTTPS.' }, 503);
  upstreamUrl.pathname = upstreamUrl.pathname.replace(/\/$/, '') + '/v1/deriv/' + match[1] + '/speed-burst';
  upstreamUrl.search = '';
  upstreamUrl.hash = '';
 } catch { return json({ error: 'Python execution engine URL is invalid.' }, 503); }
 try {
  const upstream = await fetch(upstreamUrl.toString(), {
   method: 'POST',
   headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.TRADEWINNERS_ENGINE_API_KEY },
   body: JSON.stringify({
    access_token: token, account_id: verified.account_id, symbol: body.symbol,
    contract_type: 'DIGITUNDER', stake: Number(body.stake), duration: 1,
    duration_unit: 't', barrier: 8, quantity: 3,
    idempotency_prefix: body.idempotency_prefix, signal_prefix: body.signal_prefix,
    d1_trades_today: d1Risk.trades_today, d1_open_trades: d1Risk.open_trades,
    d1_realized_daily_loss: d1Risk.realized_daily_loss,
   }),
   signal: AbortSignal.timeout(45000),
  });
  const responseBody = await upstream.text();
  if (responseBody.length > 30000) return json({ error: 'Execution engine response was too large.' }, 502);
  return new Response(responseBody, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'The private Python execution engine is temporarily unavailable.' }, 503); }
}


async function flashBotExecutionApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 const route = url.pathname.match(/^\/api\/flash-bot\/(session\/(start|stop|status|check)|execute|refresh)$/);
 if (!route) return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600' } });
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!env.PYTHON_RISK_ENGINE_URL || !env.TRADEWINNERS_ENGINE_API_KEY) return json({ error: 'The private Python execution engine is not configured.' }, 503);
 if (!env.TRADING_DB) return json({ error: 'The Flash Bot session database is not configured.' }, 503);
 const authorization = request.headers.get('Authorization') || '';
 const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
 if (bearer.length < 8 || bearer.length > 4096 || /\s/.test(bearer)) return json({ error: 'Deriv account or Flash Bot session authorization is required.' }, 401);
 const body = await readJson(request, 12000);
 const action = route[1] === 'execute' ? 'execute' : route[1] === 'refresh' ? 'refresh' : route[2];
 const accountType = body?.account_type;
 const sessionId = body?.session_id;
 if (!body || !validAccountId(body.account_id) || !['demo','real'].includes(String(accountType)) ||
     typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{12,128}$/.test(sessionId) ||
     typeof body.symbol !== 'string' || !/^(R_(10|25|50|75|100)|1HZ(10|15|25|30|50|75|90|100)V)$/.test(body.symbol) ||
     !Number.isFinite(Number(body.stake)) || Number(body.stake) < 0.35 || Number(body.stake) > 1000) {
  return json({ error: 'Invalid Flash Bot session or account request.' }, 400);
 }
 if (action === 'execute' &&
     (!Number.isInteger(body.trade_number) || body.trade_number < 1 || body.trade_number > 5 ||
      !Number.isInteger(body.barrier) || body.barrier < 0 || body.barrier > 9 ||
      !Number.isInteger(body.expected_spot_epoch) || body.expected_spot_epoch <= 0 ||
      !Number.isInteger(body.observations) || body.observations < 300 || body.observations > 500 ||
      !Number.isInteger(body.hits) || body.hits < 0 || body.hits > body.observations ||
      !Array.isArray(body.history_digits) || body.history_digits.length !== body.observations ||
      !body.history_digits.every((digit: unknown) => Number.isInteger(digit) && Number(digit) >= 0 && Number(digit) <= 9) ||
      !Array.isArray(body.history_epochs) || body.history_epochs.length !== body.observations ||
      !body.history_epochs.every((epoch: unknown) => Number.isInteger(epoch) && Number(epoch) > 0) ||
      body.history_epochs[body.history_epochs.length - 1] !== body.expected_spot_epoch ||
      body.history_epochs.some((epoch: number, index: number, all: number[]) => index > 0 && epoch <= all[index - 1]) ||
      typeof body.idempotency_key !== 'string' || !/^[A-Za-z0-9_-]{12,128}$/.test(body.idempotency_key) ||
      typeof body.signal_id !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(body.signal_id))) {
  return json({ error: 'Invalid Flash Bot signal or execution request.' }, 400);
 }
 if (action === 'refresh' && (typeof body.order_id !== 'string' || !/^[A-Fa-f0-9-]{20,64}$/.test(body.order_id))) {
  return json({ error: 'A valid server order ID is required for settlement refresh.' }, 400);
 }
 const sessionRow = await env.TRADING_DB.prepare(
  'SELECT * FROM flash_bot_auth_sessions WHERE session_id=?'
 ).bind(sessionId).first<any>();
 let derivToken = '';
 let sessionSecretToReturn: string | null = null;
 let isNewSession = false;
 let isReauth = false;
 if (sessionRow) {
  if (sessionRow.account_id !== body.account_id || sessionRow.account_type !== accountType ||
      sessionRow.symbol !== body.symbol || Math.abs(Number(sessionRow.stake) - Number(body.stake)) > 1e-9) {
   return json({ error: 'Flash Bot session does not match the selected account, market or fixed stake.' }, 403);
  }
  if (!env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY) return json({ error: 'Server-side Deriv token encryption is not configured.' }, 503);
  try {
   const suppliedHash = await hashFlashBotSessionSecret(bearer);
   if (constantTimeEqual(suppliedHash, String(sessionRow.session_secret_hash))) {
    derivToken = await decryptFlashBotDerivToken(String(sessionRow.encrypted_access_token), String(sessionRow.encryption_iv), env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY);
   } else {
    const reauthenticated = await verifyDerivAccount(request, body.account_id);
    if (!reauthenticated || reauthenticated.account_type !== accountType) return json({ error: 'Invalid Flash Bot session authorization.' }, 401);
    derivToken = bearer;
    sessionSecretToReturn = crypto.randomUUID() + crypto.randomUUID();
    isReauth = true;
   }
  } catch { return json({ error: 'Flash Bot session credentials could not be decrypted.' }, 503); }
 } else {
  if (action !== 'start' && action !== 'check') return json({ error: 'Flash Bot session was not found. Reconnect your Deriv account.' }, 404);
  derivToken = bearer;
  if (action === 'start') {
   if (!env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY) return json({ error: 'Server-side Deriv token encryption is not configured.' }, 503);
   sessionSecretToReturn = crypto.randomUUID() + crypto.randomUUID();
   isNewSession = true;
  }
 }
 const internalRequest = new Request(request, { headers: new Headers(request.headers) });
 internalRequest.headers.set('Authorization', 'Bearer ' + derivToken);
 const verified = await verifyDerivAccount(internalRequest, body.account_id);
 if (!verified || verified.account_type !== accountType) return json({ error: 'Selected Deriv account could not be verified for this account mode.' }, 401);
 let endpoint: string;
 if (action === 'start' || action === 'stop' || action === 'status' || action === 'check') endpoint = '/v1/flash-bot/session/' + accountType + '/' + action;
 else if (action === 'execute') endpoint = '/v1/flash-bot/execute/' + accountType;
 else endpoint = '/v1/flash-bot/contracts/' + accountType + '/' + body.order_id + '/refresh';
 let upstreamUrl: URL;
 try {
  upstreamUrl = new URL(env.PYTHON_RISK_ENGINE_URL);
  if (upstreamUrl.protocol !== 'https:') return json({ error: 'Python execution engine URL must use HTTPS.' }, 503);
  upstreamUrl.pathname = upstreamUrl.pathname.replace(/\/$/, '') + endpoint;
  upstreamUrl.search = '';
  upstreamUrl.hash = '';
 } catch { return json({ error: 'Python execution engine URL is invalid.' }, 503); }
 try {
  const { account_type: _accountType, ...payload } = body;
  if (action === 'refresh') { delete payload.symbol; delete payload.stake; }
  const upstream = await fetch(upstreamUrl.toString(), {
   method: 'POST',
   headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.TRADEWINNERS_ENGINE_API_KEY },
   body: JSON.stringify({ ...payload, access_token: derivToken, account_id: verified.account_id, app_id: FLASH_BOT_DERIV_APP_ID }),
   signal: AbortSignal.timeout(45000),
  });
  const responseBody = await upstream.text();
  if (responseBody.length > 30000) return json({ error: 'Flash Bot execution engine response was too large.' }, 502);
  let result: any = null;
  try { result = JSON.parse(responseBody); } catch { /* Preserve the upstream error body below. */ }
  if (!upstream.ok || !result) {
   if (isNewSession) {
    try { await env.TRADING_DB.prepare('DELETE FROM flash_bot_auth_sessions WHERE session_id=?').bind(sessionId).run(); } catch { /* No row should exist yet. */ }
   }
   return new Response(responseBody, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
  }
  if (isReauth && sessionRow && sessionSecretToReturn) {
   try {
    const encrypted = await encryptFlashBotDerivToken(derivToken, env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY!);
    const secretHash = await hashFlashBotSessionSecret(sessionSecretToReturn);
    await env.TRADING_DB.prepare(
     "UPDATE flash_bot_auth_sessions SET encrypted_access_token=?,encryption_iv=?,session_secret_hash=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE session_id=?"
    ).bind(encrypted.ciphertext, encrypted.iv, secretHash, sessionId).run();
    result.session_secret = sessionSecretToReturn;
   } catch { return json({ error: 'Flash Bot could not rotate its encrypted session credentials.' }, 503); }
  }
  if (isNewSession && action === 'start' && sessionSecretToReturn) {
   try {
    const encrypted = await encryptFlashBotDerivToken(derivToken, env.SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY!);
    const secretHash = await hashFlashBotSessionSecret(sessionSecretToReturn);
    await env.TRADING_DB.prepare(
     `INSERT INTO flash_bot_auth_sessions(session_id,account_id,account_type,currency,symbol,stake,encrypted_access_token,encryption_iv,session_secret_hash,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))`
    ).bind(sessionId, verified.account_id, verified.account_type, verified.currency, body.symbol, Number(body.stake),
           encrypted.ciphertext, encrypted.iv, secretHash, result.session?.status || 'RUNNING').run();
    result.session_secret = sessionSecretToReturn;
   } catch {
    try {
     const stopUrl = new URL(upstreamUrl.toString());
     stopUrl.pathname = stopUrl.pathname.replace(/\/start$/, '/stop');
     await fetch(stopUrl.toString(), { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.TRADEWINNERS_ENGINE_API_KEY }, body: JSON.stringify({ session_id: sessionId, account_id: verified.account_id, symbol: body.symbol, stake: Number(body.stake), access_token: derivToken, app_id: FLASH_BOT_DERIV_APP_ID }), signal: AbortSignal.timeout(10000) });
    } catch { /* Session remains locked in the Python ledger until reconciled. */ }
    return json({ error: 'Flash Bot could not safely save its encrypted server session. No trading session was released to the browser.' }, 503);
   }
  } else if (sessionRow && (action === 'start' || action === 'stop' || action === 'refresh')) {
   const nextStatus = action === 'stop' ? 'STOPPED' : (result.session?.status || sessionRow.status);
   await env.TRADING_DB.prepare("UPDATE flash_bot_auth_sessions SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE session_id=?")
    .bind(nextStatus, sessionId).run();
  }
  if (upstream.ok && env.TRADING_DB && action === 'execute' && result.order_submitted && result.contract_id) {
   try {
    await env.TRADING_DB.prepare('INSERT INTO trading_accounts (account_id,account_type,currency) VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET account_type=excluded.account_type,currency=excluded.currency,updated_at=strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')').bind(verified.account_id, verified.account_type, verified.currency).run();
    const order = result.order || {};
    await env.TRADING_DB.prepare(
     `INSERT INTO trade_executions (id,account_id,contract_id,contract_type,symbol,stake,payout,profit,currency,status,opened_at,settled_at,source,strategy_id)
      VALUES (?,?,?,?,?,?,?,?,?,'open',?,NULL,'flash-bot-python-engine','flash-bot-digit-match')
      ON CONFLICT(account_id,contract_id) DO UPDATE SET status='open',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`
    ).bind(crypto.randomUUID(), verified.account_id, String(result.contract_id), 'DIGITMATCH', body.symbol, Number(body.stake),
           Number(result.payout) || null, null, verified.currency, (Number(result.purchase_time) > 0 ? new Date(Number(result.purchase_time) * 1000).toISOString() : order.created_at) || new Date().toISOString()).run();
   } catch { /* The Python SQLite order ledger remains the execution source of truth. */ }
  }
  if (upstream.ok && result && env.TRADING_DB && action === 'refresh' && result.order_status === 'SETTLED') {
   try {
    const status = ['won','lost','sold'].includes(String(result.status)) ? String(result.status) : (Number(result.profit) >= 0 ? 'won' : 'lost');
    const sellEpoch = Number(result.sell_time || result.date_expiry);
    const settledAt = Number.isFinite(sellEpoch) && sellEpoch > 0 ? new Date(sellEpoch * 1000).toISOString() : new Date().toISOString();
    await env.TRADING_DB.prepare(
     `UPDATE trade_executions SET payout=?,profit=?,status=?,settled_at=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE account_id=? AND contract_id=? AND strategy_id='flash-bot-digit-match'`
    ).bind(Number(result.payout) || null, Number(result.profit), status, settledAt, verified.account_id, String(result.contract_id)).run();
   } catch { /* The Python SQLite order ledger remains the settlement source of truth. */ }
  }
  return json(result);
 } catch { return json({ error: 'The private Flash Bot execution engine is temporarily unavailable.' }, 503); }
}

async function pythonShadowApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/smart-trader/python-shadow') return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Content-Type', 'access-control-max-age': '600' } });
 if (!(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env)))) return json({ error: 'Customer or owner access required.' }, 401);
 if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 const body = await readJson(request, 80000);
 if (!body || typeof body.strategy_id !== 'string' || body.strategy_id !== 'smart-trader-diamond' ||
     !['demo', 'real'].includes(String(body.account_type)) ||
     typeof body.symbol !== 'string' || !/^[A-Z0-9_]{2,30}$/.test(body.symbol) ||
     typeof body.contract_type !== 'string' || !/^[A-Z_]{2,40}$/.test(body.contract_type) ||
     typeof body.currency !== 'string' || !/^[A-Z_]{2,12}$/.test(body.currency) ||
     !Number.isFinite(Number(body.stake)) || Number(body.stake) <= 0 ||
     !Array.isArray(body.ticks) || body.ticks.length > 600) {
  return json({ error: 'Invalid Python shadow-engine observation.' }, 400);
 }
 try {
  const upstream = await env.PYTHON_ENGINE.fetch(new Request('https://python-engine/v1/smart-trader/observe', {
   method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
 } catch { return json({ error: 'Python background engine is temporarily unavailable.' }, 503); }
}

async function tradingApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (!url.pathname.startsWith('/api/trading/')) return null;
 if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': url.origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600' } });
 const origin = request.headers.get('Origin');
 if (origin && origin !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 if (!env.TRADING_DB) return json({ error: 'Trading database is not configured.' }, 503);
 if (url.pathname !== '/api/trading/health' && !(await hasSmartTraderAccess(request, env, hasDiamondOwnerAccess(request, env))) && !(await hasVipBotAccess(request, env, 'flash-ai'))) return json({ error: 'Customer or owner access required.' }, 401);

  const botAction = url.pathname.match(/^\/api\/trading\/bot\/(start|stop|emergency-stop|status)$/);
  if (botAction) {
   if (!['GET','POST'].includes(request.method)) return json({ error: 'Method not allowed.' }, 405);
   const botBody = request.method === 'POST' ? await readJson(request) : null;
   const botAccountId = request.method === 'GET' ? url.searchParams.get('account_id') : botBody?.account_id;
   if (!validAccountId(botAccountId)) return json({ error: 'A valid Deriv account_id is required.' }, 400);
   if (request.method === 'POST' && !origin) return json({ error: 'Origin header is required.' }, 403);
   const verified = await verifyDerivAccount(request, botAccountId);
   if (!verified) return json({ error: 'Deriv account authorization failed.' }, 401);
   if (verified.account_type !== 'demo') return json({ error: 'The background bot controller is restricted to demo accounts.' }, 403);
   const id = env.BOT_CONTROLLERS.idFromName(verified.account_id);
   const controller = env.BOT_CONTROLLERS.get(id);
   return controller.fetch(new Request(`https://bot-controller/${botAction[1]}`, { method: request.method, headers: { 'content-type': 'application/json' }, body: request.method === 'POST' ? JSON.stringify({ account_id: verified.account_id }) : undefined }));
  }
 if (url.pathname === '/api/trading/health') {
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const [databaseState, pythonState, parityState] = await Promise.all([
   env.TRADING_DB.prepare('SELECT 1 AS ok').first().then((): EngineHealthState => 'online').catch((): EngineHealthState => 'offline'),
   checkInternalEngine(() => env.PYTHON_ENGINE.fetch(new Request('https://python-engine/health', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(2500) }))),
   checkInternalEngine(() => env.EVEN_ODD_PYTHON.fetch(new Request('https://even-odd-python/health', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(2500) }))),
  ]);
  const snapshot = summarizePlatformHealth({
   platform_worker: 'online',
   trading_database: databaseState,
   python_background_engine: pythonState,
   even_odd_engine: parityState,
  });
  if (databaseState === 'online') {
   const rows = Object.entries(snapshot.services);
   const writes = await Promise.allSettled(rows.map(([engineName, status]) =>
    env.TRADING_DB.prepare(`INSERT INTO engine_health (engine_name,status,version,details_json,last_seen_at)
     VALUES (?,?,'shared-health-v1',?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(engine_name) DO UPDATE SET status=excluded.status,version=excluded.version,
      details_json=excluded.details_json,last_seen_at=excluded.last_seen_at`)
     .bind(engineName, status, JSON.stringify({ check: 'bounded-health-request' })).run()
   ));
   if (writes.some((result) => result.status === 'rejected')) {
    return json({ ...snapshot, status: 'degraded', health_registry: 'write_unavailable', execution: 'not_authorized_by_health_check', timestamp: new Date().toISOString() }, 503);
   }
  }
  const statusCode = snapshot.status === 'operational' ? 200 : 503;
  return json({
   ...snapshot,
   persistence: databaseState === 'online' ? 'connected' : 'unavailable',
   health_registry: databaseState === 'online' ? 'updated' : 'unavailable',
   execution: 'not_authorized_by_health_check',
   timestamp: new Date().toISOString(),
  }, statusCode);
 }
 if (!['GET','POST'].includes(request.method)) return json({ error: 'Method not allowed.' }, 405);
 const accountId = request.method === 'GET' ? url.searchParams.get('account_id') : undefined;
 if (request.method === 'POST' && !origin) return json({ error: 'Origin header is required.' }, 403);
 const body = request.method === 'POST' ? await readJson(request) : null;
 const resolvedAccountId = request.method === 'GET' ? accountId : body?.account_id;
 if (!validAccountId(resolvedAccountId)) return json({ error: 'A valid Deriv account_id is required.' }, 400);
 const account = await verifyDerivAccount(request, resolvedAccountId);
 if (!account) return json({ error: 'Deriv account authorization failed. Reconnect the account and try again.' }, 401);
 try {
  await env.TRADING_DB.prepare(`INSERT INTO trading_accounts (account_id, account_type, currency) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET account_type=excluded.account_type, currency=excluded.currency, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(account.account_id, account.account_type, account.currency).run();
  if (url.pathname === '/api/trading/events' && request.method === 'POST') {
   const eventId = body?.event_id, eventType = body?.event_type, details = body?.details ?? {};
   if (typeof eventId !== 'string' || !/^[\w-]{8,128}$/.test(eventId) || typeof eventType !== 'string' || !TRADING_EVENT_TYPES.has(eventType) || !details || typeof details !== 'object' || Array.isArray(details)) return json({ error: 'Invalid or unsupported trading event.' }, 400);
   const serialized = JSON.stringify(details);
   if (serialized.length > 8000) return json({ error: 'Event details exceed the allowed size.' }, 413);
   await env.TRADING_DB.prepare('INSERT OR IGNORE INTO trading_engine_events (event_id, account_id, event_type, details_json) VALUES (?, ?, ?, ?)').bind(eventId, account.account_id, eventType, serialized).run();
   return json({ accepted: true, event_id: eventId });
  }
  if (url.pathname === '/api/trading/trades' && request.method === 'POST') {
   const contractId = body?.contract_id, contractType = body?.contract_type, symbol = body?.symbol, stake = Number(body?.stake), payout = body?.payout == null ? null : Number(body.payout), profit = body?.profit == null ? null : Number(body.profit), status = body?.status, openedAt = body?.opened_at, settledAt = body?.settled_at, allowedStrategyIds = new Set(['smart-trader-diamond','speed-bot','spin-bot','ai-bot','flash-ai','hybrid-ai','sniper-digit-match','over3-trigger-robot','flash-bot-digit-match']), strategyId = typeof body?.strategy_id === 'string' && allowedStrategyIds.has(body.strategy_id) ? body.strategy_id : 'unknown';
   if ((typeof contractId !== 'string' && typeof contractId !== 'number') || !/^[\w-]{1,64}$/.test(String(contractId)) || typeof contractType !== 'string' || contractType.length > 40 || typeof symbol !== 'string' || !/^[A-Z0-9_]{2,32}$/.test(symbol) || !Number.isFinite(stake) || stake <= 0 || (payout !== null && (!Number.isFinite(payout) || payout < 0)) || (profit !== null && !Number.isFinite(profit)) || !['open','won','lost','sold','unknown'].includes(String(status)) || !validIsoDate(openedAt) || (settledAt != null && !validIsoDate(settledAt))) return json({ error: 'Invalid trade execution record.' }, 400);
   const id = crypto.randomUUID();
   await env.TRADING_DB.prepare(`INSERT INTO trade_executions (id,account_id,contract_id,contract_type,symbol,stake,payout,profit,currency,status,opened_at,settled_at,source,strategy_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'deriv-client-event',?) ON CONFLICT(account_id,contract_id) DO UPDATE SET payout=COALESCE(excluded.payout,trade_executions.payout), profit=COALESCE(excluded.profit,trade_executions.profit), status=CASE WHEN excluded.status IN ('won','lost','sold') THEN excluded.status ELSE trade_executions.status END, settled_at=COALESCE(excluded.settled_at,trade_executions.settled_at), strategy_id=CASE WHEN excluded.strategy_id!='unknown' THEN excluded.strategy_id ELSE trade_executions.strategy_id END, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(id,account.account_id,String(contractId),contractType,symbol,stake,payout,profit,account.currency,status,openedAt,settledAt ?? null,strategyId).run();
   return json({ accepted: true, contract_id: String(contractId), source: 'deriv-client-event-awaiting-server-reconciliation' });
  }
  if (url.pathname === '/api/trading/trades' && request.method === 'GET') {
   const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50)));
   const strategyId = url.searchParams.get('strategy_id');
   if (strategyId && !/^[a-z0-9-]{1,64}$/.test(strategyId)) return json({ error: 'Invalid strategy filter.' }, 400);
   const result = strategyId
    ? await env.TRADING_DB.prepare('SELECT contract_id,contract_type,symbol,stake,payout,profit,currency,status,opened_at,settled_at,source,strategy_id FROM trade_executions WHERE account_id=? AND strategy_id=? ORDER BY opened_at DESC LIMIT ?').bind(account.account_id,strategyId,limit).all()
    : await env.TRADING_DB.prepare('SELECT contract_id,contract_type,symbol,stake,payout,profit,currency,status,opened_at,settled_at,source,strategy_id FROM trade_executions WHERE account_id=? ORDER BY opened_at DESC LIMIT ?').bind(account.account_id,limit).all();
   return json({ trades: result.results || [], source: 'deriv-client-event-awaiting-server-reconciliation' });
  }
  return json({ error: 'Unknown trading API endpoint.' }, 404);
 } catch { return json({ error: 'Trading persistence is temporarily unavailable.' }, 503); }
}


async function seven7PromotionApi(request: Request, env: Env, url: URL): Promise<Response | null> {
 if (url.pathname !== '/api/seven7/promotion') return null;
 if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
 if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
 try {
  const startedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString();
  await env.TRADING_DB.prepare('INSERT OR IGNORE INTO seven7_promotion_campaign (id, started_at, expires_at) VALUES (1, ?, ?)').bind(startedAt, expiresAt).run();
  const campaign = await env.TRADING_DB.prepare('SELECT started_at, expires_at FROM seven7_promotion_campaign WHERE id=1').first<{started_at:string;expires_at:string}>();
  if (!campaign) return json({ active: false, remaining_ms: 0 }, 503);
  const remaining = Math.max(0, Date.parse(campaign.expires_at) - Date.now());
  return json({ active: remaining > 0, remaining_ms: remaining, expires_at: campaign.expires_at });
 } catch { return json({ active: false, remaining_ms: 0, error: 'Promotion timer is temporarily unavailable.' }, 503); }
}

export default {
 async fetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/deriv/oauth/token') {
   if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
   if (request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid request origin.' }, 403);
   let payload: { code?: unknown; clientId?: unknown; redirectUri?: unknown; codeVerifier?: unknown };
   try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON request body.' }, 400); }
   const expectedRedirect = `${url.origin}/en/logged_inws.html`;
   if (payload.clientId !== '351cxvdGd2hNjSeFppaO4' || payload.redirectUri !== expectedRedirect ||
       typeof payload.code !== 'string' || payload.code.length < 8 || payload.code.length > 4096 ||
       typeof payload.codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(payload.codeVerifier)) {
    return json({ error: 'Invalid SmartTrader authorization exchange request.' }, 400);
   }
   const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: '351cxvdGd2hNjSeFppaO4',
    code: payload.code,
    code_verifier: payload.codeVerifier,
    redirect_uri: expectedRedirect,
   });
   try {
    const upstream = await fetch('https://auth.deriv.com/oauth2/token', {
     method: 'POST',
     headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
     body: form.toString(),
    });
    return new Response(await upstream.text(), {
     status: upstream.status,
     headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
    });
   } catch { return json({ error: 'Deriv authentication is temporarily unavailable. Please try again.' }, 502); }
  }
  const vipAccessResponse = await vipBotAccessApi(request, env, url);
  if (vipAccessResponse) return vipAccessResponse;
  const vipWorkspaceGuard = await guardVipWorkspace(request, env, url);
  if (vipWorkspaceGuard) return vipWorkspaceGuard;
  const promotionResponse = await seven7PromotionApi(request, env, url);
  if (promotionResponse) return promotionResponse;
  const customerAccessResponse = await smartTraderCustomerAccessApi(request, env, url, hasDiamondOwnerAccess(request, env));
   if (customerAccessResponse) return customerAccessResponse;
   const ownerAccessResponse = await smartTraderOwnerAccessApi(request, env, url);
  if (ownerAccessResponse) return ownerAccessResponse;
  const speedBotResponse = await speedBotExecutionApi(request, env, url);
  if (speedBotResponse) return speedBotResponse;
  const flashBotExecutionResponse = await flashBotExecutionApi(request, env, url);
  if (flashBotExecutionResponse) return flashBotExecutionResponse;
  const aiBotPythonResponse = await aiBotPythonBackgroundApi(request, env, url);
  if (aiBotPythonResponse) return aiBotPythonResponse;
  const pythonConnectionHealthResponse = await pythonConnectionHealthApi(request, env, url);
  if (pythonConnectionHealthResponse) return pythonConnectionHealthResponse;
  const pythonPreflightResponse = await pythonRiskPreflightApi(request, env, url);
  if (pythonPreflightResponse) return pythonPreflightResponse;
  const pythonReconciliationResponse = await pythonBrokerReconciliationApi(request, env, url);
  if (pythonReconciliationResponse) return pythonReconciliationResponse;
  const evenOddPythonAnalysisResponse = await evenOddPythonAnalysisApi(request, env, url);
  if (evenOddPythonAnalysisResponse) return evenOddPythonAnalysisResponse;
  const flashPythonResponse = await flashPythonShadowApi(request, env, url);
  if (flashPythonResponse) return flashPythonResponse;
  const pythonResponse = await pythonShadowApi(request, env, url);
  if (pythonResponse) return pythonResponse;
  if (url.pathname.startsWith('/api/seven7/')) return json({ error: 'SEVEN 7 account login and email services have been retired.' }, 410);
  const tradingResponse = await tradingApi(request, env, url);
  if (tradingResponse) return tradingResponse;
  const isPaymentApi = url.pathname.startsWith('/api/payment-agent') || url.pathname.startsWith('/api/payment-agents') || url.pathname.startsWith('/api/wallet');
  if (!isPaymentApi) {
   const response = await env.ASSETS.fetch(request), headers = new Headers(response.headers);
   if (url.pathname === '/' || url.pathname.endsWith('.html') || /\.(?:js|mjs|css)$/.test(url.pathname)) { headers.set('cache-control','no-store, no-cache, must-revalidate'); headers.set('cdn-cache-control','no-store'); }
   return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
  const origin = request.headers.get('Origin');
  if ((origin && origin !== url.origin) || (request.method !== 'GET' && origin !== url.origin)) return json({ error: 'Invalid request origin.' }, 403);
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) return json({ error: 'Connect your Deriv account with payment permission to continue.' }, 401);
  const paymentToken = authorization.slice(7).trim();
  if (!paymentToken || /\s/.test(paymentToken)) return json({ error: 'Invalid Deriv payment authorization. Reconnect your account.' }, 401);
  let endpoint: string, method: 'GET'|'POST' = 'GET', body: unknown;
  if (request.method === 'GET') {
   if (url.pathname === '/api/payment-agent-statistics') endpoint = '/payment-agents/v1/agent-statistics';
   else if (url.pathname === '/api/payment-agent-me') endpoint = '/payment-agents/v1/agents/me';
   else if (url.pathname.startsWith('/api/payment-agent-transfers/')) { const transferId=url.pathname.slice('/api/payment-agent-transfers/'.length); if(!/^[\w-]{1,128}$/.test(transferId))return json({error:'Unknown payment transfer.'},404); endpoint='/payment-agents/v1/transfer/' + transferId; }
   else if (url.pathname === '/api/payment-agents') {
    const currency = (url.searchParams.get('currency') || 'USD').toUpperCase(), country = (url.searchParams.get('country') || 'ke').toLowerCase();
    const page = Math.max(1,Math.min(100,Number(url.searchParams.get('page')||1))), perPage = Math.max(1,Math.min(50,Number(url.searchParams.get('per_page')||50)));
    if (!/^[A-Z_]{1,18}$/.test(currency)||!/^[a-z]{2}$/.test(country)) return json({error:'Invalid currency or country filter.'},400);
    endpoint = `/payment-agents/v1/agents?currency=${encodeURIComponent(currency)}&country=${encodeURIComponent(country)}&page=${page}&per_page=${perPage}`;
   } else if (url.pathname === '/api/wallets') endpoint = '/wallet/v1/wallets?conversion_currency=USD';
   else if (url.pathname === '/api/wallet-transactions') {
    const type=url.searchParams.get('wallet_type')||'main'; if(!/^[a-z_]{1,30}$/.test(type)) return json({error:'Invalid wallet type.'},400);
    endpoint=`/wallet/v1/transactions/${encodeURIComponent(type)}?per_page=100`;
   } else {
    const withdrawal=url.pathname.match(/^\/api\/payment-agent-withdrawals\/([\w-]{1,128})$/);
    if(withdrawal) endpoint=`/payment-agents/v1/withdraw/${withdrawal[1]}`;
    else { const agent=url.pathname.match(/^\/api\/payment-agents\/([0-9]+)$/); if(!agent)return json({error:'Unknown payment endpoint.'},404); endpoint=`/payment-agents/v1/agents/${agent[1]}`; }
   }
  } else if(request.method==='POST') {
   method='POST'; if(url.pathname!=='/api/payment-agent-withdrawal-code'&&url.pathname!=='/api/payment-agent-withdraw'&&url.pathname!=='/api/payment-agent-transfer')return json({error:'Method not allowed for this payment endpoint.'},405);
   try{body=await request.json();}catch{return json({error:'Invalid JSON request body.'},400);}
   const data=(body as {data?:Record<string,unknown>})?.data;
   if(!data||typeof data!=='object'||typeof data.amount!=='string'||!/^(?:0|[1-9]\d{0,13})(?:\.\d{1,18})?$/.test(data.amount)||typeof data.currency!=='string'||!/^[A-Z_]{1,18}$/.test(data.currency))return json({error:'Invalid amount or currency.'},400);
   if(url.pathname==='/api/payment-agent-transfer') {
    if(typeof data.to_nickname!=='string'||!/^[A-Za-z0-9_-]{2,50}$/.test(data.to_nickname)||typeof data.dry_run!=='boolean'||(!data.dry_run&&(typeof data.request_id!=='string'||!/^[\w-]{1,128}$/.test(data.request_id))))return json({error:'A valid customer Deriv nickname, explicit dry-run setting and unique live-transfer request ID are required.'},400);
    endpoint='/payment-agents/v1/transfer';
   } else {
    if(!Number.isInteger(Number(data.agent_id))||Number(data.agent_id)<1)return json({error:'A valid payment-agent ID is required.'},400);
    if(url.pathname==='/api/payment-agent-withdrawal-code')endpoint='/payment-agents/v1/withdraw/verification_code';
    else {if(typeof data.verification_code!=='string'||!/^[0-9]{6}$/.test(data.verification_code))return json({error:'Enter the 6-digit Deriv verification code.'},400);if(typeof data.request_id!=='string'||!/^[\w-]{1,128}$/.test(data.request_id))return json({error:'A valid unique request ID is required.'},400);endpoint='/payment-agents/v1/withdraw';}
   }
  } else return json({error:'Method not allowed.'},405);
  try {
   const upstream=await fetch(`${DERIV_API}${endpoint}`,{method,headers:{Authorization:authorization,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(body)}:{})});
   return new Response(await upstream.text(),{status:upstream.status,headers:{'content-type':upstream.headers.get('content-type')||'application/json','cache-control':'no-store'}});
  } catch{return json({error:'Deriv services are temporarily unavailable. Please try again.'},502);}
 }
};


export { BotController } from './trading/bot-controller';
export { OddMasterBackgroundWorker } from './ai-odd-master/background-worker';
