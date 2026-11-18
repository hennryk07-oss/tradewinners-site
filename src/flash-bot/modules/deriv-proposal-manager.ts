import { evaluatePayoutQuote, type PayoutQuote, type PayoutCandidate } from './smart-payout-maximizer';
export type DerivRequester = (payload: Record<string, unknown>) => Promise<any>;
export type ProposalRequest = { amount: number; currency: string; symbol: string; contractType: string; duration: number; durationUnit: string; barrier?: string | number };
export class DerivProposalManager {
  constructor(private request: DerivRequester) {}
  async requestFresh(input: ProposalRequest): Promise<PayoutCandidate> {
    const response = await this.request({ proposal: 1, amount: input.amount, basis: 'stake', contract_type: input.contractType, currency: input.currency, duration: input.duration, duration_unit: input.durationUnit, underlying_symbol: input.symbol, ...(input.barrier === undefined ? {} : { barrier: String(input.barrier) }) });
    if (response?.error) throw new Error(response.error.message || 'Deriv proposal request failed.');
    const quote = response?.proposal as PayoutQuote;
    const candidate = quote && evaluatePayoutQuote(quote, input.amount);
    if (!candidate) throw new Error('Deriv returned an invalid, expired or unaffordable proposal.');
    return candidate;
  }
}
