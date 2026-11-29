import { getSeven7SessionMember } from './member-api';
import { decryptSeven7DerivToken } from './deriv-oauth-api';
import { findXmlBuyStatementMatch } from './xml-buy-reconciliation';

type DBStmt = { bind(...values: unknown[]): DBStmt; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> };
type Env = {
  TRADING_DB: { prepare(sql: string): DBStmt };
  SEVEN7_SESSION_SECRET?: string;
  SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY?: string;
};
type Member = { id: string; membership_status?: string };
type Connection = { access_token_ciphertext: string; access_token_iv: string; token_expires_at: string; accounts_json: string; scopes: string };
type Session = { tenant_id: string; account_id: string; account_type: 'demo'; status: 'stopped' | 'armed' | 'paused'; max_stake: number; daily_trade_limit: number; daily_loss_limit: number; max_open_contracts: number };
type Intent = { id: string; tenant_id: string; account_id: string; member_id: string; run_id?: string | null; idempotency_key: string; symbol: string; contract_type: string; stake: number; currency: string; duration: number; duration_unit: 's' | 't'; barrier: string | null; proposal_id: string | null; ask_price: number | null; payout: number | null; contract_id: string | null; contract_status: string | null; profit: number | null; status: string; failure_code --- TRUNCATED --- 44,762 chars