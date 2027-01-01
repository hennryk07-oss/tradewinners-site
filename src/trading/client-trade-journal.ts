export type SettledDerivTradeInput = {
  accessToken: string; accountId: string; accountType: 'demo' | 'real';
  strategyId: 'ai-digit-robot' | 'smart-trader-diamond' | 'speed-bot' | 'spin-bot' | 'ai-bot' | 'flash-ai' | 'hybrid-ai' | 'over1-under8-robot' | 'over5-under5-robot' | 'over3-trigger-robot' | 'sniper-rise-fall-auto-switcher' | 'sniper-digit-match';
  contractId: string; contractType: string; symbol: string; stake: number; payout: number;
  profit: number; status: 'won' | 'lost' | 'sold'; openedAt: string; settledAt: string;
};
/** Fire-and-forget reporting of a broker-confirmed settlement; never part of the BUY path. */
export async function recordSettledDerivTrade(input: SettledDerivTradeInput): Promise<void> {
  if (!input.accessToken || !input.accountId || !input.contractId) return;
  const headers = { 'content-type': 'application/json', Authorization: `Bearer ${input.accessToken}` };
  const body = { account_id: input.accountId, strategy_id: input.strategyId, contract_id: input.contractId, contract_type: input.contractType, symbol: input.symbol, stake: input.stake, payout: input.payout, profit: input.profit, status: input.status, opened_at: input.openedAt, settled_at: input.settledAt };
  try {
    await fetch('/api/trading/trades', { method: 'POST', headers, body: JSON.stringify(body), keepalive: true });
    await fetch('/api/trading/events', { method: 'POST', headers, keepalive: true, body: JSON.stringify({ account_id: input.accountId, event_id: `settled-${input.strategyId}-${input.contractId}`, event_type: 'contract_settled', details: { strategy_id: input.strategyId, contract_id: input.contractId, contract_type: input.contractType, symbol: input.symbol, profit: input.profit, status: input.status, settled_at: input.settledAt } }) });
  } catch { /* Persistence is best-effort and must never affect trading behavior. */ }
}
