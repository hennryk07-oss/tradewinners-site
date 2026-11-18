export type PayoutQuote = { id: string; ask_price: number | string; payout: number | string; contract_type?: string; underlying_symbol?: string; duration?: number; duration_unit?: string; barrier?: string | number; date_expiry?: number };
export type PayoutCandidate = { quote: PayoutQuote; cost: number; payout: number; netProfit: number; netProfitMultiple: number; probability?: number; expectedNet?: number };
export function evaluatePayoutQuote(quote: PayoutQuote, stake: number, targetMultiple = 2): PayoutCandidate | null {
  const cost = Number(quote?.ask_price), payout = Number(quote?.payout);
  if (!quote?.id || !Number.isFinite(cost) || !Number.isFinite(payout) || cost <= 0 || cost > stake || payout <= cost) return null;
  if (quote.date_expiry && quote.date_expiry * 1000 <= Date.now()) return null;
  const netProfit = payout - cost;
  return { quote, cost, payout, netProfit, netProfitMultiple: netProfit / cost };
}
export function selectPayoutCandidate(quotes: PayoutQuote[], stake: number, targetMultiple = 2, probabilities?: Record<number,number>): PayoutCandidate | null {
  if (!Number.isFinite(targetMultiple) || targetMultiple < 0) throw new Error('Net-profit target must be zero or a positive multiple.');
  const candidates = quotes.map(q => evaluatePayoutQuote(q, stake, targetMultiple)).filter((x): x is PayoutCandidate => Boolean(x));
  const eligible = candidates.filter(x => x.netProfitMultiple >= targetMultiple).map(candidate => {
    const duration=Number(candidate.quote.duration);
    const probability=probabilities?.[duration];
    return Number.isFinite(probability) ? {...candidate,probability,expectedNet:(probability as number)*candidate.payout-candidate.cost} : candidate;
  });
  const hasProbability=Boolean(probabilities&&Object.values(probabilities).some(value=>Number.isFinite(value)));
  eligible.sort((a,b) => hasProbability ? (b.expectedNet??-Infinity)-(a.expectedNet??-Infinity) : b.netProfit-a.netProfit);
  return eligible[0] || null;
}
