import { telegramDerivExecutionCredentials } from '../telegram/deriv-link';
import { StrategyBotSession, type StrategyBotSnapshot } from '../flash-bot/intelligence/strategy-bot-session';
import { DigitComboBotSession } from '../flash-bot/intelligence/digit-combination-bot-session';

interface BotState {
  accountId: string;
  chatId: number;
  mode: 'stopped' | 'scheduled' | 'emergency_stopped';
  selectedBot: string | null;
  currency: string;
  market: string;
  stake: number;
  maxDailyLoss: number;
  maxConsecutiveLosses: number;
  dailyNet: number;
  consecutiveLosses: number;
  completedTrades: number;
  riskDate: string;
  riseFallDirection: 'CALL' | 'PUT' | null;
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
interface DurableState { storage: DurableStorage; }
interface ControllerEnv {
  TRADING_DB: { prepare(sql: string): { bind(...values: unknown[]): any; first<T = Record<string, unknown>>(): Promise<T | null> } };
  SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
}
type ExecutableSession = StrategyBotSession | DigitComboBotSession;
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const HEARTBEAT_MS = 60_000;
const DERIV_API = 'https://api.derivws.com';
const BOT_IDS = new Set(['smart-trader','diamond','hybrid-ai','flash-ai','classic-bot','spin-bot','speed-bot','ai-bot']);
const TELEGRAM_MARKETS = new Set(['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V']);
const supportedBot = (id: string | null): boolean => id === 'diamond' || id === 'hybrid-ai' || id === 'flash-ai' || id === 'speed-bot' || id === 'classic-bot';

export class BotController {
  private readonly storage: DurableStorage;
  private readonly env: ControllerEnv;
  private socket: WebSocket | null = null;
  private session: ExecutableSession | null = null;
  private pendingStart = false;
  private executionStarted = false;
  private reconciliationTimer: ReturnType<typeof setTimeout> | null = null;
  private buyResponseTimer: ReturnType<typeof setTimeout> | null = null;
  private lastNotified = '';
  private latestSnapshot: StrategyBotSnapshot | null = null;
  private riskCarryNet = 0;
  private riskCarryLosses = 0;
  private riskCarryTrades = 0;
  private riskLastLocalTrades = 0;

  constructor(state: DurableState, env: ControllerEnv) {
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const action = new URL(request.url).pathname.replace(/^\//, '');
    if (request.method === 'GET' && action === 'status') return jsonResponse(await this.status());
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
    const body = await request.json().catch(() => null) as { account_id?: unknown; chat_id?: unknown; bot_id?: unknown; stake?: unknown; currency?: unknown; market?: unknown } | null;
    if (!body || typeof body.account_id !== 'string' || !/^[A-Z0-9]{3,32}$/.test(body.account_id)) {
      return jsonResponse({ error: 'Invalid account identifier.' }, 400);
    }
    const previous = await this.readState();
    const now = new Date().toISOString();
    if (action === 'select') {
      if (previous?.mode === 'scheduled') return jsonResponse({ error: 'Stop the currently selected strategy before switching bots.' }, 409);
      if (typeof body.bot_id !== 'string' || !BOT_IDS.has(body.bot_id)) return jsonResponse({ error: 'Unknown bot selection.' }, 400);
      const state = this.makeState(previous, body.account_id, Number(body.chat_id), {
        selectedBot: body.bot_id,
        currency: typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : (previous?.currency ?? 'USD'), market: previous?.market ?? '1HZ10V', mode: previous?.mode === 'emergency_stopped' ? 'emergency_stopped' : 'stopped',
        updatedAt: now, note: supportedBot(body.bot_id)
          ? 'Selected. This bot uses a server-side DEMO Deriv strategy session.'
          : 'Selected, but its dedicated website execution engine has not yet been adapted for Telegram. It cannot start trades yet.',
      });
      await this.storage.put('bot-state', state);
      return jsonResponse({ accepted: true, state, executable: supportedBot(body.bot_id) });
    }
    if (action === 'market') {
      if (!previous) return jsonResponse({ error: 'Select a bot first.' }, 409);
      if (typeof body.market !== 'string' || !TELEGRAM_MARKETS.has(body.market)) return jsonResponse({ error: 'Choose a supported volatility market.' }, 400);
      const state = { ...previous, market: body.market, updatedAt: now, note: 'Trading market set to ' + body.market + '.' };
      await this.storage.put('bot-state', state);
      return jsonResponse({ accepted: true, state });
    }
    if (action === 'configure') {
      const stake = Number(body.stake);
      if (!Number.isFinite(stake) || stake < 0.35 || stake > 10000) return jsonResponse({ error: 'Stake must be between 0.35 and 10000 in the linked account currency.' }, 400);
      if (!previous) return jsonResponse({ error: 'Select a bot first.' }, 409);
      const state = { ...previous, stake, updatedAt: now, note: 'Fixed stake saved. Automatic stake increases are disabled.' };
      await this.storage.put('bot-state', state);
      return jsonResponse({ accepted: true, state });
    }
    if (action === 'start') {
      if (!previous?.selectedBot) return jsonResponse({ error: 'Select a bot first with /bots.' }, 409);
      if (previous.mode === 'emergency_stopped') return jsonResponse({ error: 'Emergency stop is latched. Contact support to clear it after reviewing the account.' }, 423);
      if (!supportedBot(previous.selectedBot)) return jsonResponse({ error: 'This bot’s dedicated website execution engine is not yet integrated into Telegram. It has not been started and no trade was placed.' }, 501);
      if (this.session && previous.mode === 'scheduled') return jsonResponse({ accepted: true, state: previous, snapshot: this.currentSnapshot(), message: 'Strategy session is already running.' });
      const chatId = Number(body.chat_id ?? previous.chatId);
      if (!Number.isSafeInteger(chatId)) return jsonResponse({ error: 'Missing Telegram chat binding.' }, 400);
      const credentials = await telegramDerivExecutionCredentials(this.env as any, chatId);
      if (!credentials || credentials.account_id !== body.account_id || credentials.account_type !== 'demo') {
        return jsonResponse({ error: 'A valid linked DEMO account is required. Reconnect with /account. No trade was placed.' }, 403);
      }
      const connected = await this.connectStrategy(previous, chatId, credentials.access_token);
      if (!connected.ok) return jsonResponse({ error: connected.error }, 502);
      const state = { ...previous, chatId, mode: 'scheduled' as const, updatedAt: now, nextRunAt: new Date(Date.now() + HEARTBEAT_MS).toISOString(), note: 'Connecting and reconciling the DEMO portfolio. Strategy starts only after Deriv confirms zero open contracts.' };
      await this.storage.put('bot-state', state);
      await this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
      return jsonResponse({ accepted: true, state, snapshot: this.currentSnapshot(), message: 'DEMO Deriv connection established. Waiting for balance and portfolio reconciliation before strategy start.' }, 202);
    }
    if (action === 'stop' || action === 'emergency-stop') {
      this.pendingStart = false;
      if (this.reconciliationTimer) clearTimeout(this.reconciliationTimer);
      this.reconciliationTimer = null;
      if (this.buyResponseTimer) clearTimeout(this.buyResponseTimer);
      this.buyResponseTimer = null;
      const hasUnsettledContract = Boolean(this.latestSnapshot?.openContractId) || this.latestSnapshot?.phase === 'OPEN_CONTRACT' || this.latestSnapshot?.phase === 'BUYING';
      this.session?.stop(action === 'emergency-stop' ? 'Telegram emergency stop latched. No new purchases will be submitted; any accepted contract remains monitored until settlement.' : 'Stopped from Telegram. Any accepted contract will continue to settle.');
      this.executionStarted = hasUnsettledContract;
      const state = this.makeState(previous, body.account_id, Number(body.chat_id ?? previous?.chatId), {
        mode: action === 'emergency-stop' ? 'emergency_stopped' : 'stopped', updatedAt: now, nextRunAt: null,
        note: action === 'emergency-stop' ? 'Emergency stop latched; new purchases blocked.' : 'Stopped by Telegram account owner.',
      });
      await this.storage.put('bot-state', state);
      await this.storage.deleteAlarm();
      if (action === 'emergency-stop' && !hasUnsettledContract) { this.socket?.close(1000, 'Emergency stop'); this.socket = null; this.session = null; }
      return jsonResponse({ accepted: true, state, snapshot: this.currentSnapshot() });
    }
    return jsonResponse({ error: 'Unknown controller action.' }, 404);
  }

  async alarm(): Promise<void> {
    const current = await this.readState();
    if (!current || current.mode !== 'scheduled') return;
    if (!this.socket || !this.session || this.socket.readyState !== 1) {
      await this.storage.put('bot-state', { ...current, mode: 'stopped', updatedAt: new Date().toISOString(), nextRunAt: null, note: 'Deriv session is no longer connected. Strategy stopped; restart only after checking account status.' });
      await this.storage.deleteAlarm();
      return;
    }
    const now = new Date().toISOString();
    await this.storage.put('bot-state', { ...current, updatedAt: now, lastHeartbeatAt: now, nextRunAt: new Date(Date.now() + HEARTBEAT_MS).toISOString(), heartbeatCount: current.heartbeatCount + 1 });
    await this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
  }

  private async connectStrategy(state: BotState, chatId: number, accessToken: string): Promise<{ok:boolean;error?:string}> {
    try {
      this.executionStarted = false;
      this.socket?.close();
      const otpResponse = await fetch(`${DERIV_API}/trading/v1/options/accounts/${encodeURIComponent(state.accountId)}/otp`, {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000),
      });
      if (!otpResponse.ok) return { ok:false, error:'Deriv rejected the secure WebSocket authorization request. Reconnect /account and try again.' };
      const otp = await otpResponse.json() as { data?: { url?: string } };
      if (!otp.data?.url || !otp.data.url.startsWith('wss://')) return { ok:false, error:'Deriv did not return a valid secure trading connection.' };
      const upstream = await fetch(otp.data.url, { headers: { Upgrade: 'websocket' } });
      const ws = (upstream as Response & { webSocket?: WebSocket }).webSocket;
      if (!ws) return { ok:false, error:'Deriv trading WebSocket could not be opened.' };
      (ws as unknown as { accept: () => void }).accept();
      this.socket = ws;
      const onUpdate = (snapshot: StrategyBotSnapshot) => { this.latestSnapshot = snapshot; void this.persistRiskSnapshot(snapshot); if (snapshot.phase === 'BUYING') this.armBuyResponseTimeout(chatId); else if (this.buyResponseTimer) { clearTimeout(this.buyResponseTimer); this.buyResponseTimer = null; } if (state.selectedBot === 'speed-bot' && snapshot.nextContractDirection) void this.persistRiseFallDirection(snapshot.nextContractDirection); void this.notifySnapshot(chatId, state.selectedBot!, snapshot); if (state.selectedBot === 'speed-bot' && snapshot.active && snapshot.completedTrades >= 20) { this.session?.stop('Speed Bot reached its 20-trade run limit. No further contracts will be opened.'); this.executionStarted = false; void this.markStrategyStopped('Speed Bot reached its configured 20-trade run limit.'); } };
      let attachedSession: ExecutableSession;
      if (state.selectedBot === 'hybrid-ai') {
        attachedSession = new DigitComboBotSession('over2-under7', ws, onUpdate, state.accountId, true);
      } else if (state.selectedBot === 'diamond') {
        attachedSession = new StrategyBotSession('parity', ws, onUpdate, state.accountId, 'demo', 'BOTH', false);
      } else if (state.selectedBot === 'speed-bot') {
        attachedSession = new StrategyBotSession('rise-fall', ws, onUpdate, state.accountId, 'demo', 'BOTH', false, { marketSymbols: [state.market], loadHistory: true, riskNamespace: 'speed-bot', initialRiseFallDirection: state.riseFallDirection ?? undefined });
      } else if (state.selectedBot === 'classic-bot') {
        attachedSession = new StrategyBotSession('over2', ws, onUpdate, state.accountId, 'demo', 'BOTH', false, { marketSymbols: [state.market], loadHistory: true, riskNamespace: 'classic-bot' });
      } else {
        attachedSession = new StrategyBotSession('over2', ws, onUpdate, state.accountId, 'demo');
      }
      this.session = attachedSession;
      ws.addEventListener('message', event => {
        if (this.socket !== ws || this.session !== attachedSession) return;
        try {
          const data = JSON.parse(String(event.data));
          attachedSession.handleMessage(data);
          if (data.msg_type === 'portfolio' && this.pendingStart) {
            this.pendingStart = false;
            if (this.reconciliationTimer) clearTimeout(this.reconciliationTimer);
            this.reconciliationTimer = null;
            const today = new Date().toISOString().slice(0, 10);
            const carryNet = state.riskDate === today ? state.dailyNet : 0;
            const carryLosses = state.riskDate === today ? state.consecutiveLosses : 0;
            this.riskCarryNet = carryNet;
            this.riskCarryLosses = carryLosses;
            this.riskCarryTrades = state.riskDate === today ? state.completedTrades : 0;
            this.riskLastLocalTrades = 0;
            const result = carryNet <= -Math.abs(state.maxDailyLoss)
              ? { started:false, reason:'Persisted daily loss limit has already been reached. No restart is allowed today.' }
              : carryLosses >= state.maxConsecutiveLosses
                ? { started:false, reason:'Persisted consecutive-loss limit has already been reached. No restart is allowed until the next risk day.' }
                : state.selectedBot === 'speed-bot' && carryNet >= 5
                  ? { started:false, reason:'Speed Bot daily profit target has already been reached. No restart is allowed until the next risk day.' }
                  : attachedSession.start('demo', { stake: state.stake, currency: state.currency, maxDailyLoss: Math.max(0.01, state.maxDailyLoss + carryNet), maxConsecutiveLosses: Math.max(1, state.maxConsecutiveLosses - carryLosses), martingale: false, ...(state.selectedBot === 'flash-ai' ? { flashMode: 'AUTO' as const } : state.selectedBot === 'speed-bot' ? { maxDailyProfit: Math.max(0.01, 5 - carryNet) } : state.selectedBot === 'classic-bot' ? { flashMode: 'MANUAL' as const, flashDirection: 'OVER' as const, flashBarrier: 2, entryTriggerDigits: [3,4,5,6,7,8,9] } : {}) });
            this.executionStarted = result.started;
            if (!result.started) void this.markStrategyStopped(result.reason);
            void this.sendTelegram(chatId, result.started ? `${state.selectedBot} strategy is running on DEMO. Fixed stake: ${state.stake.toFixed(2)}. Risk limits active.` : `Bot start blocked: ${result.reason}`);
          }
        } catch { /* Ignore malformed upstream messages; no order is inferred. */ }
      });
      ws.addEventListener('close', () => {
        if (this.socket !== ws) return;
        attachedSession.setConnected(false);
        this.session = null;
        this.socket = null;
        this.pendingStart = false;
        this.executionStarted = false;
        if (this.reconciliationTimer) clearTimeout(this.reconciliationTimer);
        this.reconciliationTimer = null;
        void this.markStrategyStopped('Deriv connection closed. Strategy stopped safely; reconnect and reconcile the account before restarting.');
        void this.sendTelegram(chatId, 'Deriv connection closed. Strategy stopped safely; no reconnect or duplicate buy was attempted.');
      });
      ws.addEventListener('error', () => {
        if (this.socket !== ws) return;
        attachedSession.setConnected(false);
        this.executionStarted = false;
        void this.markStrategyStopped('Deriv WebSocket error. Strategy stopped; reconnect and reconcile the account before restarting.');
        void this.sendTelegram(chatId, 'Deriv connection error. New purchases are blocked until you restart after checking /status.');
      });
      this.pendingStart = true;
      this.reconciliationTimer = setTimeout(() => {
        if (!this.pendingStart) return;
        this.pendingStart = false;
        attachedSession.stop('Deriv did not return a portfolio reconciliation within 15 seconds. Strategy paused safely; no purchase was submitted.');
        void this.markStrategyStopped('Portfolio reconciliation timed out after 15 seconds. Restart only after checking the Deriv account connection.');
        void this.sendTelegram(chatId, 'Portfolio reconciliation timed out after 15 seconds. The bot paused; no trade was placed. Check /status and reconnect before restarting.');
      }, 15000);
      attachedSession.setConnected(true);
      attachedSession.requestAccountSync();
      return { ok:true };
    } catch {
      this.session?.stop('Secure Deriv session setup failed.');
      this.session = null;
      this.socket?.close();
      this.socket = null;
      return { ok:false, error:'Could not establish a secure Deriv trading session. No purchase was submitted.' };
    }
  }

  private currentSnapshot(): StrategyBotSnapshot | null { return this.latestSnapshot; }

  private armBuyResponseTimeout(chatId: number): void {
    if (this.buyResponseTimer) return;
    this.buyResponseTimer = setTimeout(() => {
      this.buyResponseTimer = null;
      if (this.latestSnapshot?.phase !== 'BUYING') return;
      const reason = 'Deriv did not confirm the buy request within 15 seconds. The session is paused without retry because the contract may have been accepted; reconnect and reconcile the portfolio before restarting.';
      this.pendingStart = false;
      this.executionStarted = false;
      this.session?.stop(reason);
      const socket = this.socket;
      this.session = null;
      this.socket = null;
      void this.markStrategyStopped(reason);
      socket?.close(1011, 'Buy confirmation timeout');
      void this.sendTelegram(chatId, reason + ' No duplicate purchase will be attempted.');
    }, 15000);
  }

  private async persistRiseFallDirection(direction: 'CALL' | 'PUT'): Promise<void> {
    const current = await this.readState();
    if (!current || current.selectedBot !== 'speed-bot' || current.riseFallDirection === direction) return;
    await this.storage.put('bot-state', { ...current, riseFallDirection: direction, updatedAt: new Date().toISOString() });
  }

  private async markStrategyStopped(reason: string): Promise<void> {
    const current = await this.readState();
    if (!current) return;
    await this.storage.put('bot-state', { ...current, mode: 'stopped', nextRunAt: null, updatedAt: new Date().toISOString(), note: reason });
    await this.storage.deleteAlarm();
  }

  private async persistRiskSnapshot(snapshot: StrategyBotSnapshot): Promise<void> {
    if (!this.executionStarted) return;
    if (!snapshot.active && snapshot.phase !== 'STOPPED' && snapshot.completedTrades === 0 && snapshot.dailyNet === 0) return;
    const current = await this.readState();
    if (!current) return;
    const today = new Date().toISOString().slice(0, 10);
    if (snapshot.completedTrades > this.riskLastLocalTrades) {
      if (snapshot.consecutiveLosses === 0) this.riskCarryLosses = 0;
      this.riskLastLocalTrades = snapshot.completedTrades;
    }
    const totalConsecutiveLosses = snapshot.consecutiveLosses > 0
      ? this.riskCarryLosses + snapshot.consecutiveLosses
      : this.riskCarryLosses;
    await this.storage.put('bot-state', {
      ...current,
      riskDate: today,
      dailyNet: this.riskCarryNet + snapshot.dailyNet,
      consecutiveLosses: totalConsecutiveLosses,
      completedTrades: this.riskCarryTrades + snapshot.completedTrades,
      ...(snapshot.phase === 'STOPPED' && !snapshot.active ? { mode: current.mode === 'emergency_stopped' ? 'emergency_stopped' as const : 'stopped' as const, nextRunAt: null, note: snapshot.lastReason } : {}),
      updatedAt: new Date().toISOString(),
    });
  }

  private async notifySnapshot(chatId: number, botId: string, snapshot: StrategyBotSnapshot): Promise<void> {
    const signature = [botId, snapshot.phase, snapshot.completedTrades, snapshot.openContractId, snapshot.lastReason].join('|');
    if (signature === this.lastNotified) return;
    this.lastNotified = signature;
    if (snapshot.phase === 'OPEN_CONTRACT' || snapshot.phase === 'STOPPED' || snapshot.completedTrades > 0) {
      await this.sendTelegram(chatId, `${botId} · ${snapshot.phase}\nTrades settled: ${snapshot.completedTrades}\nSession P/L: ${snapshot.dailyNet.toFixed(2)} ${snapshot.currency}\n${snapshot.lastReason}`);
    }
  }

  private async sendTelegram(chatId: number, text: string): Promise<void> {
    if (!this.env.TELEGRAM_BOT_TOKEN) return;
    await fetch(`https://api.telegram.org/bot${this.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({chat_id:chatId,text}),
      signal:AbortSignal.timeout(8000),
    }).catch(() => undefined);
  }

  private makeState(previous: BotState | null, accountId: string, chatId: number, patch: Partial<BotState>): BotState {
    const now = new Date().toISOString();
    return {
      accountId, chatId: Number.isSafeInteger(chatId) ? chatId : (previous?.chatId ?? 0),
      mode: previous?.mode ?? 'stopped', selectedBot: previous?.selectedBot ?? null,
      currency: previous?.currency ?? 'USD', market: previous?.market ?? '1HZ10V',
      stake: previous?.stake ?? 0.35, maxDailyLoss: previous?.maxDailyLoss ?? 5,
      maxConsecutiveLosses: previous?.maxConsecutiveLosses ?? 3,
      dailyNet: previous?.dailyNet ?? 0, consecutiveLosses: previous?.consecutiveLosses ?? 0,
      completedTrades: previous?.completedTrades ?? 0, riskDate: previous?.riskDate ?? new Date().toISOString().slice(0, 10),
      riseFallDirection: previous?.riseFallDirection ?? null,
      createdAt: previous?.createdAt ?? now, updatedAt: now,
      lastHeartbeatAt: previous?.lastHeartbeatAt ?? null, nextRunAt: previous?.nextRunAt ?? null,
      heartbeatCount: previous?.heartbeatCount ?? 0, note: previous?.note ?? 'Not started.',
      ...patch,
    };
  }

  private async status(): Promise<unknown> {
    const state = await this.readState();
    return state ? { ...state, snapshot: this.currentSnapshot(), sessionConnected: Boolean(this.socket && this.socket.readyState === 1) } : null;
  }

  private async readState(): Promise<BotState | null> { return (await this.storage.get<BotState>('bot-state')) ?? null; }
}
