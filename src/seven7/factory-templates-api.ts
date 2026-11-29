import { getSeven7SessionMember } from './member-api';
import { createFactoryTemplateConfig, listFactoryTemplates } from './factory-templates';
import { validateSiteConfig } from './factory-sites-api';

type Statement = { bind(...values: unknown[]): Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> };
type Env = { TRADING_DB: { prepare(sql: string): Statement }; SEVEN7_SESSION_SECRET?: string; SEVEN7_BOOTSTRAP_SECRET?: string; SEVEN7_EMAIL_WEBHOOK_URL?: string; SEVEN7_EMAIL_WEBHOOK_SECRET?: string };
type Role = 'owner' | 'admin' | 'editor' | 'viewer';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validSlug = (value: unknown) => typeof value === 'string' && value.length >= 2 && value.length <= 48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw = await request.text();
    if (raw.length > 10000) return null;
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } --- TRUNCATED --- 5,620 chars