export type XmlBuyStatementIntent = {
  symbol: string;
  contract_type: string;
  stake: number;
  ask_price: number | null;
  created_at: string;
};

export type XmlBuyStatementTransaction = {
  action_type?: unknown;
  amount?: unknown;
  transaction_time?: unknown;
  shortcode?: unknown;
  longcode?: unknown;
  description?: unknown;
  contract_id?: unknown;
};

const normalized = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

function transactionEpoch(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (value.trim() && Number.isFinite(numeric)) return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
}

/**
 * Match only a uniquely identifiable Deriv buy row. Ambiguous or incomplete
 * statement data must remain unresolved; it must never unlock another buy.
 */
export function findXmlBuyStatementMatch(
  intent: XmlBuyStatementIntent,
  transactions: XmlBuyStatementTransaction[],
  nowMs = Date.now(),
): XmlBuyStatementTransaction | null {
  const createdMs = Date.parse(intent.created_at);
  const expectedAmount = intent. --- TRUNCATED --- 2,646 chars