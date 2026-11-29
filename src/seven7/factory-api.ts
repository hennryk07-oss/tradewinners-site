import { getSeven7SessionMember } from './member-api';

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
};
type FactoryEnv = { TRADING_DB: { prepare(sql: string): D1Statement }; SEVEN7_SESSION_SECRET?: string; SEVEN7_BOOTSTRAP_SECRET?: string; SEVEN7_EMAIL_WEBHOOK_URL?: string; SEVEN7_EMAIL_WEBHOOK_SECRET?: string };
type FactoryMember = { id: string; role: 'member' | 'admin'; membership_status: string };
type TenantRole = 'owner' | 'admin' | 'editor' | 'viewer';
type TenantMembership = { tenant_id: string; member_id: string; role: TenantRole; status: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const readBody = async (request: Request) => {
  try {
    const raw = await request.text();
    if (raw.length > 8000) return null;
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
};
const validId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const reservedSlugs = new Set(['www', 'api', 'admin', --- TRUNCATED --- 11,394 chars