import { CLASSIC_BOT_BARRIER, CLASSIC_BOT_CONTRACT_TYPE, CLASSIC_BOT_RECOVERY_BARRIER, isClassicBotContractAllowed, isClassicBotMarket, type ClassicBotContractType } from './classic-bot-contract-policy';

type VerifiedClassicAccount = { account_id: string; account_type: 'demo' | 'real'; currency: string };
type GuardEnv = { TRADING_DB: { prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<unknown> } } } };

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

/** Server-side audit gate for the base Differs 9 strategy and post-loss Under/Over 5 recovery. */
export async function classicBotContractGuardApi(
  request: Request,
  env: GuardEnv,
  url: URL,
  verifyAccount: (request: Request, accountId: string) => Promise<VerifiedClassicAccount | null>,
): Promise<Response | null> {
  if (url.pathname !== '/api/classic-bot/guard') return null;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (request.headers.get('Origin') !== url.origin) return jsonResponse({ error: 'Invalid request origin.' }, 403);
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) return jsonResponse({ error: 'Deriv account authorization is required.' }, 401);
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return jsonResponse({ error: 'Request is too large.' }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return jsonResponse({ error: 'Invalid request body.' }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return jsonResponse({ error: 'Invalid JSON request body.' }, 400); }

  const action = body.action;
  const eventTypes: Record<string, string> = { prediction: 'signal_generated', proposal: 'proposal_requested', proposal_received: 'proposal_received', buy: 'buy_submitted', buy_confirmed: 'buy_confirmed', outcome: 'contract_settled' };
  const accountId = body.account_id;
  const symbol = body.symbol;
  const epoch = Number(body.signal_epoch);
  if (!Object.prototype.hasOwnProperty.call(eventTypes, String(action)) ||
      typeof accountId !== 'string' || !/^[A-Z0-9]{3,32}$/.test(accountId) ||
      !isClassicBotMarket(symbol) ||
      !isClassicBotContractAllowed(body.contract_type, body.barrier) ||
      !Number.isSafeInteger(epoch) || (action !== 'outcome' && Math.abs(Date.now() / 1000 - epoch) > 10) ||
      (action === 'buy' && (typeof body.proposal_id !== 'string' || body.proposal_id.length < 1 || body.proposal_id.length > 256 ||
        !Number.isFinite(Number(body.price)) || Number(body.price) <= 0)) ||
      (action === 'outcome' && (!['WON','LOST','SOLD'].includes(String(body.result)) || !Number.isFinite(Number(body.profit))))) {
    return jsonResponse({ accepted: false, error: 'Only fresh Differs 9 or Under/Over 5 recovery contracts are allowed.' }, 400);
  }

  const verified = await verifyAccount(request, accountId);
  if (!verified) return jsonResponse({ accepted: false, error: 'Deriv account authorization failed.' }, 401);
  const eventType = eventTypes[String(action)];
  const nonce = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
  const eventId = 'classic-bot-' + nonce;
  const contractType = body.contract_type as ClassicBotContractType;
  const barrier = Number(body.barrier);
  const details = {
    strategy_id: contractType === CLASSIC_BOT_CONTRACT_TYPE ? 'classic-bot-differs-9' : 'classic-bot-under-over-5-recovery', action, symbol,
    contract_type: contractType, barrier, signal_epoch: epoch,
    ...(action === 'buy' ? { proposal_id: body.proposal_id, price: Number(body.price) } : {}),
    ...(action === 'outcome' ? { result: body.result, profit: Number(body.profit) } : {}),
  };
  try {
    await env.TRADING_DB.prepare(
      "INSERT INTO trading_accounts (account_id, account_type, currency) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET account_type=excluded.account_type, currency=excluded.currency, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
    ).bind(verified.account_id, verified.account_type, verified.currency).run();
    await env.TRADING_DB.prepare(
      'INSERT OR IGNORE INTO trading_engine_events (event_id, account_id, event_type, details_json) VALUES (?, ?, ?, ?)'
    ).bind(eventId, verified.account_id, eventType, JSON.stringify(details)).run();
  } catch { return jsonResponse({ accepted: false, error: 'Audit journal unavailable; request blocked.' }, 503); }
  return jsonResponse({ accepted: true, contract_type: contractType, barrier, action, event_id: eventId });
}
