interface BotState {
  accountId: string;
  accountType: 'demo' | 'real';
  strategyId: string;
  mode: 'stopped' | 'scheduled' | 'emergency_stopped';
  createdAt: string;
  updatedAt: string;
  lastHeartbeatAt: string | null;
  nextRunAt: string | null;
  heartbeatCount: number;
  note: string;
}

interface DurableStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  deleteAlarm(): Promise<void>;
  setAlarm(scheduledTime: number): Promise<void>;
}

interface DurableState {
  storage: DurableStorage;
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const HEARTBEAT_MS = 60_000;
const ALLOWED_STRATEGIES = new Set(['smart-trader', 'diamond', 'hybrid-ai', 'flash-ai', 'classic-bot', 'spin-bot', 'speed-bot', 'ai-bot']);

/**
 * Per-account durable controller. This first layer only maintains a safe,
 * bounded heartbeat and stop state. It deliberately does not request quotes,
 * submit proposals, or buy contracts.
 */
export class BotController {
  private readonly storage: DurableStorage;

  constructor(state: DurableState) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const action = new URL(request.url).pathname.replace(/^\//, '');
    if (request.method === 'GET' && action === 'status') return jsonResponse(await this.readState());
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

    const body = await request.json().catch(() => null) as { account_id?: unknown; account_type?: unknown; strategy_id?: unknown } | null;
    if (!body || typeof body.account_id !== 'string' || !/^[A-Z0-9]{3,32}$/.test(body.account_id)) {
      return jsonResponse({ error: 'Invalid account identifier.' }, 400);
    }

    const now = new Date().toISOString();
    const previous = await this.readState();
    if (action === 'start') {
      if ((body.account_type !== 'demo' && body.account_type !== 'real') || typeof body.strategy_id !== 'string' || !ALLOWED_STRATEGIES.has(body.strategy_id)) {
        return jsonResponse({ error: 'A valid selected account type and saved strategy are required before monitoring can start.' }, 400);
      }
      const state: BotState = {
        accountId: body.account_id,
        accountType: body.account_type,
        strategyId: body.strategy_id,
        mode: 'scheduled',
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
        lastHeartbeatAt: previous?.lastHeartbeatAt ?? null,
        nextRunAt: new Date(Date.now() + HEARTBEAT_MS).toISOString(),
        heartbeatCount: previous?.heartbeatCount ?? 0,
        note: 'Controller heartbeat only; automated trading is not enabled.',
      };
      await this.storage.put('bot-state', state);
      await this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
      return jsonResponse({ accepted: true, state });
    }

    if (action === 'stop' || action === 'emergency-stop') {
      const state: BotState = {
        accountId: body.account_id,
        accountType: previous?.accountType ?? 'demo',
        strategyId: previous?.strategyId ?? 'smart-trader',
        mode: action === 'emergency-stop' ? 'emergency_stopped' : 'stopped',
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
        lastHeartbeatAt: previous?.lastHeartbeatAt ?? null,
        nextRunAt: null,
        heartbeatCount: previous?.heartbeatCount ?? 0,
        note: action === 'emergency-stop'
          ? 'Emergency stop latched. No automated orders are submitted by this controller.'
          : 'Stopped by account owner.',
      };
      await this.storage.put('bot-state', state);
      await this.storage.deleteAlarm();
      return jsonResponse({ accepted: true, state });
    }

    return jsonResponse({ error: 'Unknown controller action.' }, 404);
  }

  async alarm(): Promise<void> {
    const current = await this.readState();
    if (!current || current.mode !== 'scheduled') return;
    const now = new Date().toISOString();
    const next: BotState = {
      ...current,
      updatedAt: now,
      lastHeartbeatAt: now,
      nextRunAt: new Date(Date.now() + HEARTBEAT_MS).toISOString(),
      heartbeatCount: current.heartbeatCount + 1,
    };
    await this.storage.put('bot-state', next);
    await this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
  }

  private async readState(): Promise<BotState | null> {
    return (await this.storage.get<BotState>('bot-state')) ?? null;
  }
}
