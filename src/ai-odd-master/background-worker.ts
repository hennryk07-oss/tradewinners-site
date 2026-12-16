import { CentralTickDataStore, extractFinalDigit } from '../trading/central-tick-intelligence';
type TickObservation = { quote: number; digit: number; epoch: number };
type EngineState = {
  sessionId: string;
  accountId: string;
  accountType: 'demo' | 'real';
  symbol: string;
  appId: string;
  status: 'running' | 'stopped' | 'reconnecting' | 'error';
  connection: 'connecting' | 'live' | 'disconnected';
  ticks: TickObservation[];
  latestReport: Record<string, unknown> | null;
  lastTickAt: number | null;
  receivedTicks: number;
  reconnectAttempts: number;
  updatedAt: string;
};
type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
};
type PublicTick = { quote: number; epoch: number; pip_size: number; digit: number; sequence: number };
type PublicTickSnapshot = { symbol: string; status: 'connecting'|'live'|'reconnecting'|'error'; ticks: PublicTick[]; updated_at: string; reconnect_attempts: number; sequence: number; error?: string };
type State = { storage: Storage; acceptWebSocket(socket: Socket, tags?: string[]): void; getWebSockets(tag?: string): Socket[] };
type D1Statement = { bind(...values: unknown[]): D1Statement; run(): Promise<unknown> };
type D1Database = { prepare(sql: string): D1Statement };
type Env = { PYTHON_ENGINE: { fetch(request: Request): Promise<Response> }; TRADING_DB: D1Database };
type Socket = WebSocket;
declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };

const SYMBOLS = new Set(['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V']);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const MAX_TICKS = 600;
const RECONNECT_MS = 5_000;
const HEARTBEAT_MS = 60_000;
const MAX_PUBLIC_RECONNECT_ATTEMPTS = 8;
const PUBLIC_TICK_HEARTBEAT_MS = 10_000;
const ENGINE_BATCH_SIZE = 25;

/**
 * One Durable Object per account/session. It owns the outbound Deriv market
 * stream and runs the intelligence pipeline without relying on an open browser.
 * This object has no proposal, buy, sell, or execution code.
 */
export class OddMasterBackgroundWorker {
  private readonly state: State;
  private readonly storage: Storage;
  private readonly env: Env;
  private socket: Socket | null = null;
  private publicTickSocket: Socket | null = null;
  private precision: number | null = null;
  private analysisInFlight = false;
  private readonly tickData = new CentralTickDataStore(MAX_TICKS);

  constructor(state: State, env: Env) {
    this.state = state;
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST' && request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
    const url = new URL(request.url);
    if (url.pathname === '/public-ticks') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      const symbol = url.searchParams.get('symbol') || '';
      if (!SYMBOLS.has(symbol)) return json({ error: 'Unsupported Deriv market.' }, 400);
      let snapshot = await this.storage.get<PublicTickSnapshot>('sarah-public-ticks');
      const isWebSocket = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
      if (isWebSocket) {
        snapshot = snapshot || { symbol, status: 'connecting', ticks: [], updated_at: new Date().toISOString(), reconnect_attempts: 0, sequence: 0 };
        const pair = new WebSocketPair();
        const client = pair[0];
        const server = pair[1];
        this.state.acceptWebSocket(server, ['public-ticks:' + symbol]);
        try { server.send(JSON.stringify({ type: 'snapshot', ...snapshot, execution_authority: 'none', orders_submitted: false })); } catch { /* The socket may close before the initial snapshot is sent. */ }
        if (snapshot.status !== 'live' || this.publicTickSocket?.readyState !== WebSocket.OPEN) {
          snapshot.status = 'connecting';
          await this.storage.put('sarah-public-ticks', snapshot);
          await this.connectPublicTicks(snapshot);
        }
        return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
      }
      if (url.searchParams.get('action') === 'start' && (!snapshot || snapshot.status === 'error' || this.publicTickSocket?.readyState !== WebSocket.OPEN)) {
        snapshot = snapshot || { symbol, status: 'connecting', ticks: [], updated_at: new Date().toISOString(), reconnect_attempts: 0, sequence: 0 };
        snapshot.status = 'connecting';
        snapshot.reconnect_attempts = 0;
        snapshot.error = undefined;
        await this.storage.put('sarah-public-ticks', snapshot);
        await this.connectPublicTicks(snapshot);
      }
      if (!snapshot) snapshot = { symbol, status: 'connecting', ticks: [], updated_at: new Date().toISOString(), reconnect_attempts: 0, sequence: 0 };
      return json({ ...snapshot, latest_tick: snapshot.ticks[snapshot.ticks.length - 1] || null, execution_authority: 'none', orders_submitted: false });
    }
    const action = url.pathname.replace(/^\//, '') || 'status';
    if (request.method === 'GET' || action === 'status') {
      const current = await this.readState();
      return json({ state: current ? this.publicState(current) : null, execution_authority: 'none', order_submitted: false });
    }
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body.session_id !== 'string' || !/^[\w-]{8,64}$/.test(body.session_id) ||
        typeof body.account_id !== 'string' || !/^[A-Z0-9]{3,32}$/.test(body.account_id) ||
        !['demo', 'real'].includes(String(body.account_type)) ||
        typeof body.symbol !== 'string' || !SYMBOLS.has(body.symbol)) {
      return json({ error: 'Invalid background analysis session configuration.' }, 400);
    }
    if (action === 'stop' || action === 'emergency-stop') {
      const current = await this.readState();
      if (current && current.sessionId !== body.session_id) return json({ error: 'Session identity mismatch.' }, 409);
      if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close(1000, 'Analysis stopped');
      this.socket = null;
      await this.storage.deleteAlarm();
      if (current) {
        current.status = action === 'emergency-stop' ? 'error' : 'stopped';
        current.connection = 'disconnected';
        current.updatedAt = new Date().toISOString();
        await this.storage.put('odd-master-engine-state', current);
      }
      return json({ accepted: true, status: 'stopped', execution_authority: 'none', order_submitted: false });
    }
    if (action !== 'start') return json({ error: 'Unknown background worker action.' }, 404);

    const current = await this.readState();
    if (current?.status === 'running' && current.sessionId === body.session_id && this.socket?.readyState === WebSocket.OPEN) {
      return json({ accepted: true, state: this.publicState(current), execution_authority: 'none', order_submitted: false });
    }
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close();
    this.precision = null;
    const next: EngineState = {
      sessionId: body.session_id,
      accountId: body.account_id,
      accountType: body.account_type as 'demo' | 'real',
      symbol: body.symbol,
      appId: typeof body.app_id === 'string' && /^[A-Za-z0-9]{4,64}$/.test(body.app_id) ? body.app_id : '351cxvdGd2hNjSeFppaO4',
      status: 'running',
      connection: 'connecting',
      ticks: current?.sessionId === body.session_id ? current.ticks.slice(-MAX_TICKS) : [],
      latestReport: current?.sessionId === body.session_id ? current.latestReport : null,
      lastTickAt: current?.sessionId === body.session_id ? current.lastTickAt : null,
      receivedTicks: current?.sessionId === body.session_id ? current.receivedTicks : 0,
      reconnectAttempts: 0,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.put('odd-master-engine-state', next);
    await this.connect(next);
    return json({ accepted: true, state: this.publicState(next), execution_authority: 'none', order_submitted: false });
  }

  async alarm(): Promise<void> {
    const publicTicks = await this.storage.get<PublicTickSnapshot>('sarah-public-ticks');
    if (publicTicks) {
      const latestPublicTick = publicTicks.ticks[publicTicks.ticks.length - 1];
      const tickAgeSeconds = latestPublicTick ? Math.floor(Date.now() / 1000) - latestPublicTick.epoch : Number.POSITIVE_INFINITY;
      if (this.publicTickSocket?.readyState === WebSocket.OPEN && publicTicks.status === 'live' && tickAgeSeconds >= 0 && tickAgeSeconds <= 10) {
        await this.storage.setAlarm(Date.now() + PUBLIC_TICK_HEARTBEAT_MS); return;
      }
      if (publicTicks.reconnect_attempts >= MAX_PUBLIC_RECONNECT_ATTEMPTS) {
        if (this.publicTickSocket) { try { this.publicTickSocket.close(1011, 'Reconnect budget exhausted'); } catch { /* Ignore a closed socket. */ } this.publicTickSocket = null; }
        publicTicks.status = 'error'; publicTicks.error = 'Public Deriv tick feed stopped after bounded reconnect attempts.'; publicTicks.updated_at = new Date().toISOString();
        await this.storage.put('sarah-public-ticks', publicTicks);
        this.broadcastPublicTicks(publicTicks.symbol, { type: 'status', symbol: publicTicks.symbol, status: 'error', reason: publicTicks.error });
        return;
      }
      publicTicks.status = 'reconnecting'; publicTicks.reconnect_attempts++; publicTicks.updated_at = new Date().toISOString();
      if (this.publicTickSocket) { try { this.publicTickSocket.close(1011, 'Reconnect attempt timed out'); } catch { /* Ignore a closed socket. */ } this.publicTickSocket = null; }
      await this.storage.put('sarah-public-ticks', publicTicks); await this.connectPublicTicks(publicTicks); return;
    }
    const current = await this.readState();
    if (!current || current.status === 'stopped' || current.status === 'error') return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      await this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
      return;
    }
    current.status = 'reconnecting';
    current.connection = 'connecting';
    current.reconnectAttempts += 1;
    current.updatedAt = new Date().toISOString();
    await this.storage.put('odd-master-engine-state', current);
    await this.connect(current);
  }

  private async connectPublicTicks(snapshot: PublicTickSnapshot): Promise<void> {
    try {
      const socket = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=351cxvdGd2hNjSeFppaO4');
      this.publicTickSocket = socket;
      void this.storage.setAlarm(Date.now() + 10_000);
      socket.addEventListener('open', () => {
        if (this.publicTickSocket !== socket) return;
        snapshot.status = 'connecting'; snapshot.error = undefined; snapshot.updated_at = new Date().toISOString();
        void this.storage.put('sarah-public-ticks', snapshot);
        this.broadcastPublicTicks(snapshot.symbol, { type: 'status', symbol: snapshot.symbol, status: 'connecting' });
        void this.storage.setAlarm(Date.now() + PUBLIC_TICK_HEARTBEAT_MS);
        socket.send(JSON.stringify({ ticks_history: snapshot.symbol, count: 1500, end: 'latest', style: 'ticks', subscribe: 1, req_id: 7401 }));
      });
      socket.addEventListener('message', event => {
        if (this.publicTickSocket !== socket || typeof event.data !== 'string') return;
        let data: Record<string, any>; try { data = JSON.parse(event.data) as Record<string, any>; } catch { return; }
        if (data.error) {
          snapshot.status = 'reconnecting'; snapshot.error = String(data.error.message || 'Deriv rejected the public tick subscription.');
          snapshot.updated_at = new Date().toISOString(); void this.storage.put('sarah-public-ticks', snapshot);
          this.broadcastPublicTicks(snapshot.symbol, { type: 'status', symbol: snapshot.symbol, status: 'reconnecting', reason: snapshot.error });
          try { socket.close(1011, 'Deriv public feed error'); } catch { /* Close handler schedules bounded reconnect. */ }
          return;
        }
        if (data.history && Array.isArray(data.history.prices)) {
          const precision = Number(data.pip_size); if (!Number.isInteger(precision) || precision < 0 || precision > 8) return;
          let sequence = 0;
          snapshot.ticks = data.history.prices.map((raw: unknown, index: number) => {
            const quote = Number(raw), epoch = Number(data.history.times?.[index]), digit = extractFinalDigit(quote, precision);
            if (digit === null || !Number.isSafeInteger(epoch) || epoch < 0) return null;
            sequence += 1;
            return { quote, epoch, pip_size: precision, digit, sequence };
          }).filter((tick: PublicTick|null): tick is PublicTick => tick !== null).slice(-1500);
          snapshot.sequence = snapshot.ticks[snapshot.ticks.length - 1]?.sequence ?? 0;
          snapshot.status = 'live'; snapshot.error = undefined; snapshot.updated_at = new Date().toISOString();
          void this.storage.put('sarah-public-ticks', snapshot);
          this.broadcastPublicTicks(snapshot.symbol, { type: 'history', symbol: snapshot.symbol, ticks: snapshot.ticks, status: snapshot.status, sequence: snapshot.sequence });
          return;
        }
        const tick = data.tick; if (!tick || tick.symbol !== snapshot.symbol) return;
        const quote = Number(tick.quote), epoch = Number(tick.epoch), lastKnownPrecision = snapshot.ticks[snapshot.ticks.length - 1]?.pip_size, precision = Number(tick.pip_size ?? data.pip_size ?? lastKnownPrecision), digit = extractFinalDigit(quote, precision);
        if (digit === null || !Number.isSafeInteger(epoch) || epoch < 0) return;
        const last = snapshot.ticks[snapshot.ticks.length - 1];
        if (last && (epoch < last.epoch || (epoch === last.epoch && quote === last.quote))) return;
        const sequence = (snapshot.sequence || 0) + 1;
        const accepted = { quote, epoch, pip_size: precision, digit, sequence };
        snapshot.ticks = [...snapshot.ticks, accepted].slice(-1500);
        snapshot.sequence = sequence; snapshot.status = 'live'; snapshot.error = undefined; snapshot.reconnect_attempts = 0; snapshot.updated_at = new Date().toISOString();
        void this.storage.put('sarah-public-ticks', snapshot);
        this.broadcastPublicTicks(snapshot.symbol, { type: 'tick', symbol: snapshot.symbol, tick: accepted, status: snapshot.status, sequence });
      });
      const reconnect = () => {
        if (this.publicTickSocket !== socket) return;
        this.publicTickSocket = null; snapshot.status = 'reconnecting'; snapshot.updated_at = new Date().toISOString();
        void this.storage.put('sarah-public-ticks', snapshot);
        this.broadcastPublicTicks(snapshot.symbol, { type: 'status', symbol: snapshot.symbol, status: 'reconnecting', reason: 'Deriv public tick stream disconnected; bounded reconnect is scheduled.' });
        void this.storage.setAlarm(Date.now() + RECONNECT_MS);
      };
      socket.addEventListener('close', reconnect); socket.addEventListener('error', reconnect);
    } catch {
      snapshot.status = 'reconnecting'; snapshot.updated_at = new Date().toISOString();
      await this.storage.put('sarah-public-ticks', snapshot);
      this.broadcastPublicTicks(snapshot.symbol, { type: 'status', symbol: snapshot.symbol, status: 'reconnecting', reason: 'Could not open the Deriv public tick stream.' });
      await this.storage.setAlarm(Date.now() + RECONNECT_MS);
    }
  }

  private broadcastPublicTicks(symbol: string, message: Record<string, unknown>): void {
    for (const socket of this.state.getWebSockets('public-ticks:' + symbol)) {
      try { socket.send(JSON.stringify(message)); } catch { try { socket.close(1011, 'Tick broadcast failed'); } catch { /* Ignore closed clients. */ } }
    }
  }

  webSocketMessage(socket: Socket, message: string | ArrayBuffer): void {
    if (message === 'ping') { try { socket.send('pong'); } catch { /* Ignore closed clients. */ } }
  }

  webSocketClose(socket: Socket, code: number, reason: string): void {
    try { socket.close(code, reason); } catch { /* Socket is already closed. */ }
  }

  webSocketError(socket: Socket): void {
    try { socket.close(1011, 'Market feed client error'); } catch { /* Socket is already closed. */ }
  }

  private async connect(state: EngineState): Promise<void> {
    try {
      const socket = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=' + encodeURIComponent(state.appId));
      this.socket = socket;
      socket.addEventListener('open', () => {
        if (this.socket !== socket) return;
        state.status = 'running';
        state.connection = 'live';
        state.updatedAt = new Date().toISOString();
        void this.storage.put('odd-master-engine-state', state);
        void this.storage.setAlarm(Date.now() + HEARTBEAT_MS);
        socket.send(JSON.stringify({ ticks_history: state.symbol, count: MAX_TICKS, end: 'latest', style: 'ticks', subscribe: 1, req_id: 9101 }));
      });
      socket.addEventListener('message', event => {
        if (this.socket !== socket || typeof event.data !== 'string') return;
        void this.handleMessage(state, socket, event.data);
      });
      socket.addEventListener('error', () => {
        if (this.socket !== socket) return;
        state.connection = 'disconnected';
        state.status = 'reconnecting';
        state.updatedAt = new Date().toISOString();
        void this.storage.put('odd-master-engine-state', state);
        void this.storage.setAlarm(Date.now() + RECONNECT_MS);
      });
      socket.addEventListener('close', () => {
        if (this.socket !== socket) return;
        this.socket = null;
        state.connection = 'disconnected';
        if (state.status !== 'stopped') state.status = 'reconnecting';
        state.updatedAt = new Date().toISOString();
        void this.storage.put('odd-master-engine-state', state);
        if (state.status !== 'stopped') void this.storage.setAlarm(Date.now() + RECONNECT_MS);
      });
    } catch {
      state.status = 'reconnecting';
      state.connection = 'disconnected';
      state.updatedAt = new Date().toISOString();
      await this.storage.put('odd-master-engine-state', state);
      await this.storage.setAlarm(Date.now() + RECONNECT_MS);
    }
  }

  private async handleMessage(state: EngineState, socket: Socket, raw: string): Promise<void> {
    let data: Record<string, any>;
    try { data = JSON.parse(raw) as Record<string, any>; } catch { return; }
    if (data.error) {
      state.connection = 'disconnected';
      state.status = 'reconnecting';
      state.updatedAt = new Date().toISOString();
      await this.storage.put('odd-master-engine-state', state);
      await this.storage.setAlarm(Date.now() + RECONNECT_MS);
      return;
    }
    if (data.history && Array.isArray(data.history.prices)) {
      const precision = Number(data.pip_size);
      if (!Number.isInteger(precision) || precision < 0 || precision > 8) return;
      this.precision = precision;
      const recovered: TickObservation[] = data.history.prices.map((quote: unknown, index: number) => {
        const value = Number(quote);
        const digit = extractFinalDigit(value, precision);
        return digit === null ? null : { quote: value, digit, epoch: Number(data.history.times?.[index]) };
      }).filter((item: TickObservation | null): item is TickObservation => !!item && Number.isSafeInteger(item.epoch) && item.epoch >= 0);
      this.tickData.clear(state.symbol);
      this.tickData.ingestHistory(state.symbol, recovered);
      state.ticks = this.tickData.history(state.symbol).filter((sample): sample is TickObservation => typeof sample.quote === 'number' && Number.isFinite(sample.quote));
      state.receivedTicks += recovered.length;
      state.lastTickAt = state.ticks.length ? state.ticks[state.ticks.length - 1].epoch : null;
      state.connection = 'live';
      state.status = 'running';
      state.updatedAt = new Date().toISOString();
      await this.storage.put('odd-master-engine-state', state);
      await this.runEngines(state);
      return;
    }
    const tick = data.tick;
    if (!tick || tick.symbol !== state.symbol) return;
    const precision = Number.isInteger(Number(tick.pip_size)) ? Number(tick.pip_size) : this.precision;
    if (precision === null || precision < 0 || precision > 8) return;
    this.precision = precision;
    const quote = Number(tick.quote);
    const digit = extractFinalDigit(quote, precision);
    const epoch = Number(tick.epoch);
    if (digit === null || !Number.isSafeInteger(epoch) || epoch < 0) return;
    const quality = this.tickData.ingestLive(state.symbol, { quote, digit, epoch });
    if (!quality.accepted) return;
    state.ticks = this.tickData.history(state.symbol).filter((sample): sample is TickObservation => typeof sample.quote === 'number' && Number.isFinite(sample.quote));
    state.receivedTicks += 1;
    state.lastTickAt = epoch;
    state.connection = 'live';
    state.status = 'running';
    state.updatedAt = new Date().toISOString();
    await this.storage.put('odd-master-engine-state', state);
    if (state.ticks.length >= 100 && state.receivedTicks % ENGINE_BATCH_SIZE === 0) await this.runEngines(state);
  }


  private async runEngines(state: EngineState): Promise<void> {
    if (this.analysisInFlight || state.ticks.length < 2) return;
    this.analysisInFlight = true;
    try {
      const response = await this.env.PYTHON_ENGINE.fetch(new Request('https://python-engine.internal/v1/ai-odd-master/engines', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          strategy_id: 'ai-odd-master',
          contract_type: 'DIGITODD',
          account_type: state.accountType,
          symbol: state.symbol,
          ticks: state.ticks.slice(-MAX_TICKS),
        }),
      }));
      const raw = await response.text();
      if (!response.ok || raw.length > 100000) throw new Error('Background intelligence service rejected the tick batch.');
      const report = JSON.parse(raw) as Record<string, unknown>;
      if (report.contract_type !== 'DIGITODD' || report.execution_authority !== 'none' ||
          report.order_submitted !== false || (report.screening as Record<string, unknown> | undefined)?.decision !== 'HOLD') {
        throw new Error('Background intelligence response violated the fail-closed contract.');
      }
      state.latestReport = report;
      state.updatedAt = new Date().toISOString();
      await this.storage.put('odd-master-engine-state', state);
      const sampleCount = Number(report.sample_count) || 0;
      await this.env.TRADING_DB.prepare('INSERT INTO ai_odd_master_engine_snapshots (snapshot_id,session_id,account_id,symbol,sample_count,report_json) VALUES (?,?,?,?,?,?)')
        .bind(crypto.randomUUID(),state.sessionId,state.accountId,state.symbol,sampleCount,JSON.stringify(report)).run();
      await this.env.TRADING_DB.prepare('DELETE FROM ai_odd_master_engine_snapshots WHERE session_id=? AND snapshot_id NOT IN (SELECT snapshot_id FROM ai_odd_master_engine_snapshots WHERE session_id=? ORDER BY created_at DESC LIMIT 500)')
        .bind(state.sessionId,state.sessionId).run();
    } catch {
      // Preserve the last valid report; feed collection continues in shadow mode.
    } finally {
      this.analysisInFlight = false;
    }
  }

  private async readState(): Promise<EngineState | null> {
    return (await this.storage.get<EngineState>('odd-master-engine-state')) ?? null;
  }

  private publicState(state: EngineState): Record<string, unknown> {
    return {
      session_id: state.sessionId,
      account_type: state.accountType,
      symbol: state.symbol,
      status: state.status,
      connection: state.connection,
      received_ticks: state.receivedTicks,
      sample_count: state.ticks.length,
      last_tick_at: state.lastTickAt,
      reconnect_attempts: state.reconnectAttempts,
      latest_report: state.latestReport,
      updated_at: state.updatedAt,
      execution_authority: 'none',
      order_submitted: false,
    };
  }
}