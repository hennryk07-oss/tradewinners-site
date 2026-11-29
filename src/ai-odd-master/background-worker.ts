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
type State = { storage: Storage };
type D1Statement = { bind(...values: unknown[]): D1Statement; run(): Promise<unknown> };
type D1Database = { prepare(sql: string): D1Statement };
type Env = { PYTHON_ENGINE: { fetch(request: Request): Promise<Response> }; TRADING_DB: D1Database };
type Socket = WebSocket;

const SYMBOLS = new Set(['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V']);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const MAX_TICKS = 600;
const RECONNECT_MS = 5_000;
const HEARTBEAT_MS = 60_0 --- TRUNCATED --- 13,746 chars