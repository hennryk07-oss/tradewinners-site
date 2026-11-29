import { getSeven7SessionMember } from './member-api';

type Statement = { bind(...values: unknown[]): Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> };
type Env = { TRADING_DB: { prepare(sql: string): Statement }; SEVEN7_SESSION_SECRET?: string; SEVEN7_BOOTSTRAP_SECRET?: string; SEVEN7_EMAIL_WEBHOOK_URL?: string; SEVEN7_EMAIL_WEBHOOK_SECRET?: string };
type Role = 'owner' | 'admin' | 'editor' | 'viewer';
type Block = { id: string; type: 'hero' | 'feature-grid' | 'cta' | 'text' | 'image' | 'footer'; heading?: string; body?: string; buttonLabel?: string; buttonUrl?: string; items?: string[]; imageUrl?: string; imageAlt?: string };
type Page = { id: string; title: string; slug: string; blocks: Block[] };
type SiteConfig = { theme: { primaryColor: string; backgroundColor: string; fontFamily: 'system' | 'inter' | 'serif' }; pages: Page[] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const slug = (value: unknown) => typeof value === 'string' && value.length >= 2 && value.length <= 48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const bounded = --- TRUNCATED --- 10,502 chars