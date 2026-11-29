import { getSeven7SessionMember } from './member-api';

type Statement = { bind(...values: unknown[]): Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> };
type Env = {
  TRADING_DB: { prepare(sql: string): Statement };
  SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string;
};
type Member = { id: string };
type Pending = { state_hash: string; tenant_id: string; member_id: string; verifier_ciphertext: string; verifier_iv: string; expires_at: string };
type DerivAccount = { account_id: string; account_type: 'demo' | 'real'; currency: string; balance?: number };
const APP_ID = '351cxvdGd2hNjSeFppaO4';
const CALLBACK_PATH = '/en/logged_inws.html';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const fromB64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
const random = (length: number) => { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return b64(bytes); };
const sha256 = async (value: string) => new Uint8 --- TRUNCATED --- 11,684 chars