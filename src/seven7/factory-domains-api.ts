import { getSeven7SessionMember } from './member-api';

type Statement = { bind(...values: unknown[]): Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> };
type Env = { TRADING_DB: { prepare(sql: string): Statement }; SEVEN7_SESSION_SECRET?: string; SEVEN7_BOOTSTRAP_SECRET?: string; SEVEN7_EMAIL_WEBHOOK_URL?: string; SEVEN7_EMAIL_WEBHOOK_SECRET?: string };
type Role = 'owner' | 'admin' | 'editor' | 'viewer';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const normalizeHostname = (value: unknown): string | null => {
 if (typeof value !== 'string') return null;
 const hostname = value.trim().toLowerCase().replace(/\.$/, '');
 if (hostname.length < 4 || hostname.length > 253 || hostname.includes('://') || hostname.includes('/') || hostname.includes(':') || hostname.includes('*') || hostname.includes('@') || hostname.includes(' ')) return null;
 if (!hostname.includes('.') || /^\d+(?:\.\d+){3}$/.test(hostname) || hostname === 'localhost') return null;
 const labels = hostname.split('.');
 if (labels.some(label => !label || label.length > 63 || --- TRUNCATED --- 9,510 chars