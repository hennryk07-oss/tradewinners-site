import type { AccountMode, ContractQuote, TradeIntent } from '../contracts';

export type RiskConfig = { maxStake: number; maxSessionLoss: number; maxConcurrentContracts: number };
function evidenceLowerBound(_quote: ContractQuote, context: RiskContext): number { return (context as RiskContext & { evidenceLowerBound?: number }).evidenceLowerBound ?? 0; }\n\nexport type RiskContext = { accountMode: AccountMode; accountId: string; balance: number; sessionNet: number; openContracts: number; requestedStake: number; now: number };

/** Fail-closed demo-only risk authorization. Fixed stake; no martingale or recovery. */
export class StrictDemoRiskEngine {
  constructor(private readonly config: RiskConfig = { maxStake: 0.5, maxSessionLoss: 2, maxConcurrentContracts: 1 }) {}
  authorize(context: RiskContext, quote: ContractQuote, evidenceExpiresAt: number): { approved: boolean; reason: string; stake?: number } {
    if (context.accountMode !== 'demo') return { approved: false, reason: 'Real-account execution is disabled during rollout.' };
    if (!context.accountId || !Number.isFinite(context.balance) || context.balance <= 0) return { approved: false, reason: 'Demo account identity or balance is invalid.' };
    if (!Number.isFinite(context.requestedStake) || context.requestedStake !== this.config.maxStake) return { approved: false, reason: 'Stake must equal the configured fixed demo stake; variable staking is disabled.' };
    if (context.requestedStake > context.balance) return { approved: false, reason: 'Insufficient demo balance.' };
    if (context.sessionNet <= -Math.abs(this.config.maxSessionLoss)) return { approved: false, reason: 'Session loss limit reached.' };
    if (context.openContracts >= this.config.maxConcurrentContracts) return { approved: false, reason: 'An open contract must settle before another trade.' };
    if (quote.contractType !== 'DIGITOVER' || quote.barrier !== 3 || quote.askPrice !== context.requestedStake || quote.payout <= quote.askPrice || evidenceExpiresAt <= context.now || quote.validUntil <= context.now || evidenceLowerBound(quote, context) * quote.payout <= quote.askPrice) return { approved: false, reason: 'Proposal, payout or evidence is invalid or expired.' };
    return { approved: true, reason: 'Strict demo risk checks passed.', stake: context.requestedStake };
  }
}
