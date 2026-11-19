import type { TickSample } from '../engine';
import { validateProposal, type DerivProposal } from './execution-controller';

export type ParityContract = 'DIGITEVEN' | 'DIGITODD';
export type ParityEvidence = {
  observations: number; evenCount: number; oddCount: number;
  evenProbability: number; oddProbability: number;
  evenLowerBound: number; oddLowerBound: number;
};

function wilsonLowerBound(wins: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96, p = wins / observations, z2 = z * z;
  const denominator = 1 + z2 / observations;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / denominator);
}

/** Descriptive parity statistics only; past digits do not predict the next tick. */
export function analyzeParity(samples: TickSample[], windowSize = 300): ParityEvidence {
  const recent = samples.slice(-windowSize).filter(sample => Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9);
  const evenCount = recent.filter(sample => sample.digit % 2 === 0).length;
  const oddCount = recent.length - evenCount;
  return {
    observations: recent.length, evenCount, oddCount,
    evenProbability: recent.length ? evenCount / recent.length : 0,
    oddProbability: recent.length ? oddCount / recent.length : 0,
    evenLowerBound: wilsonLowerBound(evenCount, recent.length),
    oddLowerBound: wilsonLowerBound(oddCount, recent.length),
  };
}

export type ParityRecoveryQuote = {
  contractType: ParityContract; proposal: DerivProposal;
  cost: number; payout: number; conservativeExpectedNet: number;
};

/** Only a fresh, exact fixed-stake proposal with positive conservative EV can recover. */
export function selectParityRecoveryQuote(
  quotes: Partial<Record<ParityContract, DerivProposal>>,
  evidence: ParityEvidence,
  expected: { symbol: string; stake: number; balance: number; minimumSamples?: number; nowEpoch?: number }
): ParityRecoveryQuote | null {
  if (evidence.observations < (expected.minimumSamples ?? 200)) return null;
  const candidates: ParityRecoveryQuote[] = [];
  (['DIGITEVEN', 'DIGITODD'] as const).forEach(contractType => {
    const proposal = quotes[contractType];
    if (!proposal || proposal.contract_type !== contractType) return;
    const proposalSymbol = proposal.underlying_symbol || proposal.underlying;
    if (proposalSymbol !== expected.symbol) return;
    const validation = validateProposal(proposal, { ...expected, contractType });
    if (!validation.valid || validation.cost === undefined || validation.payout === undefined) return;
    const lowerBound = contractType === 'DIGITEVEN' ? evidence.evenLowerBound : evidence.oddLowerBound;
    const conservativeExpectedNet = lowerBound * validation.payout - validation.cost;
    if (!Number.isFinite(conservativeExpectedNet) || conservativeExpectedNet <= 0) return;
    candidates.push({ contractType, proposal, cost: validation.cost, payout: validation.payout, conservativeExpectedNet });
  });
  candidates.sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet);
  return candidates[0] ?? null;
}
