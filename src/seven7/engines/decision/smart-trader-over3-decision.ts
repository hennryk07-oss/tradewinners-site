import type { ContractQuote, EngineResult, PredictiveEvidence, Tick, TradeIntent } from '../contracts';
import { SniperTimingEngine } from '../analysis/sniper-engine';
import { StrictDemoRiskEngine, type RiskContext } from '../risk/strict-demo-risk-engine';

/**
 * Smart Trader no longer waits for a trigger digit. It evaluates a validated
 * Over 3 evidence package on each fresh tick. The contract barrier is fixed at 3;
 * no digit is treated as a guaranteed predictor of the next outcome.
 */
export class SmartTraderOver3DecisionEngine {
  private readonly sniper = new SniperTimingEngine();
  constructor(private readonly risk = new StrictDemoRiskEngine()) {}
  decide(input: { tick: Tick; evidence: PredictiveEvidence; quote: ContractQuote; risk: RiskContext; proposalId: string; now?: number }): EngineResult<TradeIntent> {
    const now = input.now ?? Date.now();
    if (input.tick.symbol !== input.quote.symbol || input.quote.proposalId !== input.proposalId) return { status: 'rejected', reason: 'Tick, proposal and market do not match.', evaluatedAt: now };
    if (input.quote.contractType !== 'DIGITOVER' || input.quote.barrier !== 3 || input.quote.durationTicks !== 1) return { status: 'rejected', reason: 'Smart Trader accepts only the configured one-tick Over 3 contract.', evaluatedAt: now };
    const timing = this.sniper.evaluate(input.tick, input.evidence, now);
    if (timing.halted) return { status: 'rejected', reason: timing.reason, evaluatedAt: now };\n    if (!timing.eligible) return { status: 'standby', reason: timing.reason, evaluatedAt: now };
    const risk = this.risk.authorize(input.risk, input.quote, input.evidence.expiresAt);
    if (!risk.approved) return { status: 'rejected', reason: risk.reason, evaluatedAt: now };
    const idempotencyKey = ['smart-trader-over3', input.risk.accountId, input.tick.symbol, input.tick.sequence].join(':');
    return { status: 'ready', reason: 'Fresh Over 3 decision authorized for demo proposal.', evaluatedAt: now, value: {
      idempotencyKey, strategyId: 'smart-trader-over3', accountMode: 'demo', accountId: input.risk.accountId, symbol: input.tick.symbol,
      contractType: 'DIGITOVER', barrier: 3, durationTicks: 1, stake: risk.stake!, proposalId: input.proposalId,
      createdAt: now, expiresAt: Math.min(timing.expiresAt, input.quote.validUntil, input.evidence.expiresAt), evidence: input.evidence,
    }};
  }
  reset(): void { this.sniper.reset(); }
}
