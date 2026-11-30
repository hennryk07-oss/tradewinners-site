import type { DurationEvidence } from './analytics';

export type DerivProposal = {
  id?: string;
  ask_price?: number | string;
  payout?: number | string;
  valid_to?: number | string;
  spot_time?: number | string;
  streamed?: boolean;
  contract_type?: string;
  barrier?: string | number;
  underlying?: string;
  underlying_symbol?: string;
};


export function buildDerivBuyRequest(args: {
  proposal: DerivProposal;
  cost: number;
  reqId: number;
  stake: number;
  symbol: string;
  currency: string;
  duration: 1 | 2;
  digit: number;
  contractType?: 'DIGITOVER' | 'DIGITEVEN' | 'DIGITODD';
}): Record<string, unknown> {
  const contractType = args.contractType ?? 'DIGITOVER';
  if (contractType === 'DIGITOVER') {
    if (!Number.isInteger(args.digit) || args.digit < 3 || args.digit > 9) {
      throw new Error('Over 2 execution blocked: entry digit must be an integer from 3 through 9.');
    }
    if (args.proposal.contract_type !== 'DIGITOVER' || String(args.proposal.barrier) !== '2' || (args.proposal.underlying_symbol || args.proposal.underlying) !== args.symbol) {
      throw new Error('Over 2 execution blocked: proposal must confirm DIGITOVER, barrier 2, and the selected market.');
    }
  } else if (args.proposal.contract_type !== contractType || (args.proposal.underlying_symbol || args.proposal.underlying) !== args.symbol) {
    throw new Error('Parity execution blocked: proposal must match the selected contract and market.');
  }
  if (args.proposal.streamed) return { buy: args.proposal.id, price: args.cost, req_id: args.reqId };
  return {
    buy: '1',
    parameters: {
      amount: args.stake,
      basis: 'stake',
      contract_type: contractType,
      currency: args.currency,
      duration: args.duration,
      duration_unit: 't',
      underlying_symbol: args.symbol,
      ...(contractType === 'DIGITOVER' ? { barrier: '2' } : {}),
    },
    price: args.cost,
    req_id: args.reqId,
  };
}

export type ValidatedQuote = {
  duration: 1 | 2;
  proposal: DerivProposal;
  cost: number;
  grossPayout: number;
  netProfitIfWon: number;
  conservativeExpectedNet: number;
};

export function validateProposal(
  proposal: DerivProposal,
  expected: { symbol: string; stake: number; balance: number; contractType?: string; nowEpoch?: number }
): { valid: boolean; reason?: string; cost?: number; payout?: number } {
  if (!proposal?.id) return { valid: false, reason: 'Proposal ID is missing.' };
  const cost = Number(proposal.ask_price), payout = Number(proposal.payout);
  if (!Number.isFinite(cost) || cost <= 0) return { valid: false, reason: 'Proposal ask price is invalid.' };
  if (Math.abs(cost - expected.stake) > 0.000001) return { valid: false, reason: 'Proposal changed the configured fixed stake.' };
  if (!Number.isFinite(expected.balance) || cost > expected.balance) return { valid: false, reason: 'Insufficient available balance.' };
  if (!Number.isFinite(payout) || payout <= cost) return { valid: false, reason: 'Proposal payout does not exceed its cost.' };
  const expectedContractType = expected.contractType ?? 'DIGITOVER';
  if (proposal.contract_type && proposal.contract_type !== expectedContractType) return { valid: false, reason: 'Proposal contract type does not match the requested strategy.' };
  if (expectedContractType === 'DIGITOVER' && proposal.barrier !== undefined && String(proposal.barrier) !== '2') return { valid: false, reason: 'Proposal barrier is not 2.' };
  const proposalSymbol = proposal.underlying_symbol || proposal.underlying;
  if (proposalSymbol && proposalSymbol !== expected.symbol) return { valid: false, reason: 'Proposal market does not match the selected market.' };
  const now = expected.nowEpoch ?? Math.floor(Date.now() / 1000);
  if (proposal.valid_to !== undefined && Number(proposal.valid_to) <= now) return { valid: false, reason: 'Proposal has expired.' };
  const spotTime = Number(proposal.spot_time);
  if (!Number.isFinite(spotTime) || spotTime > now + 2 || now - spotTime > 5) return { valid: false, reason: 'Proposal quote is missing a fresh server timestamp or has expired.' };
  return { valid: true, cost, payout };
}

/** Rank only fresh, correctly configured proposals using conservative OOS bounds. */
export function selectPositiveExpectedValueQuote(
  quotes: Partial<Record<1 | 2, DerivProposal>>,
  evidence: Record<1 | 2, DurationEvidence>,
  expected: { symbol: string; stake: number; balance: number; minimumExpectedNet?: number; nowEpoch?: number }
): ValidatedQuote | null {
  const candidates: ValidatedQuote[] = [];
  // Each duration must stand on its own evidence. A weaker validated duration
  // must not veto a stronger one; unvalidated durations are never considered.
  ([1, 2] as const).forEach(duration => {
    const proposal = quotes[duration], estimate = evidence[duration];
    if (!proposal || !estimate?.validated) return;
    const validation = validateProposal(proposal, expected);
    if (!validation.valid || validation.cost === undefined || validation.payout === undefined) return;
    const netProfitIfWon = validation.payout - validation.cost;
    const conservativeExpectedNet = estimate.lowerBound * validation.payout - validation.cost;
    if (conservativeExpectedNet < (expected.minimumExpectedNet ?? 0)) return;
    candidates.push({ duration, proposal, cost: validation.cost, grossPayout: validation.payout, netProfitIfWon, conservativeExpectedNet });
  });
  candidates.sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet);
  return candidates[0] ?? null;
}

/** Selects the best fresh, streamed fixed-stake quote without requiring a
 * historical win-rate model to approve the signal. This is not a profitability guarantee. */
export function selectBestValidQuote(
  quotes: Partial<Record<1 | 2, DerivProposal>>,
  expected: { symbol: string; stake: number; balance: number; digit: number; nowEpoch?: number }
): ValidatedQuote | null {
  if (!Number.isInteger(expected.digit) || expected.digit < 3 || expected.digit > 9) return null;
  const candidates: ValidatedQuote[] = [];
  ([1, 2] as const).forEach(duration => {
    const proposal = quotes[duration];
    if (!proposal || proposal.streamed !== true || proposal.contract_type !== 'DIGITOVER' || String(proposal.barrier) !== '2' || (proposal.underlying_symbol || proposal.underlying) !== expected.symbol) return;
    const validation = validateProposal(proposal, { ...expected, contractType: 'DIGITOVER' });
    if (!validation.valid || validation.cost === undefined || validation.payout === undefined) return;
    candidates.push({
      duration, proposal, cost: validation.cost, grossPayout: validation.payout,
      netProfitIfWon: validation.payout - validation.cost,
      conservativeExpectedNet: validation.payout - validation.cost,
    });
  });
  candidates.sort((a, b) => b.netProfitIfWon - a.netProfitIfWon);
  return candidates[0] ?? null;
}

export class SingleTradeGate {
  private consumed = new Set<string>();
  private inFlight: string | null = null;

  begin(signalKey: string): boolean {
    if (!signalKey || this.inFlight || this.consumed.has(signalKey)) return false;
    this.inFlight = signalKey;
    this.consumed.add(signalKey);
    if (this.consumed.size > 5000) this.consumed.delete(this.consumed.values().next().value as string);
    return true;
  }

  finish(signalKey: string): void {
    if (this.inFlight === signalKey) this.inFlight = null;
  }

  get hasInFlightTrade(): boolean { return this.inFlight !== null; }
}

export type RiskLimits = {
  /** Omit to let the user run without an automatic daily-loss threshold. */
  maxDailyLoss?: number;
  /** Omit to disable the automatic consecutive-loss stop. */
  maxConsecutiveLosses?: number;
  maxSimultaneousExposure: number;
  minimumBalance: number;
};

export class CapitalEfficiencyGuardian {
  private dailyNet = 0;
  private consecutiveLosses = 0;
  private openExposure = 0;

  constructor(private readonly limits: RiskLimits = {
    maxDailyLoss: 5,
    maxConsecutiveLosses: 3,
    maxSimultaneousExposure: 1,
    minimumBalance: 0.01,
  }) {}

  canOpen(stake: number, balance: number): { allowed: boolean; reason?: string } {
    if (!Number.isFinite(stake) || stake < this.limits.minimumBalance) return { allowed: false, reason: 'Configured stake is below the minimum.' };
    if (!Number.isFinite(balance) || balance < stake) return { allowed: false, reason: 'Available balance is insufficient.' };
    if (this.limits.maxDailyLoss !== undefined) {
      if (this.dailyNet <= -Math.abs(this.limits.maxDailyLoss)) return { allowed: false, reason: 'Maximum daily loss reached.' };
      const remainingLossBudget = Math.max(0, Math.abs(this.limits.maxDailyLoss) + this.dailyNet);
      if (stake > remainingLossBudget + 0.000001) return { allowed: false, reason: 'This stake could exceed the remaining daily-loss limit if the contract loses.' };
    }
    if (this.limits.maxConsecutiveLosses !== undefined && this.consecutiveLosses >= this.limits.maxConsecutiveLosses) return { allowed: false, reason: 'Maximum consecutive losses reached.' };
    if (this.openExposure >= this.limits.maxSimultaneousExposure) return { allowed: false, reason: 'Maximum simultaneous exposure reached.' };
    return { allowed: true };
  }

  opened(): void { this.openExposure++; }
  settled(netPnl: number): void {
    this.openExposure = Math.max(0, this.openExposure - 1);
    this.dailyNet += Number.isFinite(netPnl) ? netPnl : 0;
    this.consecutiveLosses = netPnl < 0 ? this.consecutiveLosses + 1 : 0;
  }
  /** Restore an explicitly acknowledged streak count without changing daily PnL or exposure. */
  restoreConsecutiveLosses(count: number): void {
    this.consecutiveLosses = Number.isInteger(count) ? Math.max(0, Math.min(1000, count)) : this.consecutiveLosses;
  }
  get dailyNetPnl(): number { return this.dailyNet; }
  get lossesInARow(): number { return this.consecutiveLosses; }
  get exposure(): number { return this.openExposure; }
}
