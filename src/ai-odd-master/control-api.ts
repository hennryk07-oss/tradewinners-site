type D1Result<T = Record<string, unknown>> = { results?: T[]; meta?: { changes?: number } };
type D1Statement = { bind(...values: unknown[]): D1Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<D1Result<T>>; run(): Promise<unknown> };
type D1Database = { prepare(sql: string): D1Statement };
type DurableNamespace = { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
type Env = { TRADING_DB: D1Database; ODD_MASTER_WORKERS: DurableNamespace };
type VerifiedAccount = { account_id: string; account_type: 'demo' | 'real'; currency: string };
type SessionRow = { session_id: string; account_id: string; account_type: 'demo'|'real'; symbol: string; status: 'running'|'stopped'|'emergency_stopped'; config_json: string; analysis_enabled: number; auto_trading_enabled: number; execution_authority: 'none'; started_at: string; updated_at: string; stopped_at: string|null };
const SYMBOLS = new Set(['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V']);
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), { status, headers: { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' } });
const validAccountId = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]{3,32}$/.test(val --- TRUNCATED --- 12,281 chars