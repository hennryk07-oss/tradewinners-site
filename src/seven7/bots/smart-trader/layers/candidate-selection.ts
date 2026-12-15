/**
 * SEVEN 7 Smart Trader — candidate-selection layer.
 *
 * This layer ranks descriptive, out-of-sample contract evaluations. It does
 * not predict the next digit and cannot authorize or submit a trade.
 * Candidate barriers are restricted to 3–9; contract semantics are evaluated
 * separately by the strategy adapter.
 */

export const ELIGIBLE_CANDIDATE_DIGITS = [3, 4, 5, 6, 7, 8, 9] as const;
export type EligibleCandidateDigit = typeof ELIGIBLE_CANDIDATE_DIGITS[number];

export type CandidateEvaluation = {
  candidateDigit: number;
  contractType: 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITOVER' | 'DIGITUNDER';
  samples: number;
  estimatedProbability: number;
  lowerConfidenceBound: number;
  breakEvenProbability: number;
  expectedNet: number;
  stability: number;
  fresh: boolean;
  regimeStable: boolean;
};

export type CandidateSelectionPolicy = {
  minimumSamples: number;
  minimumStability: number;
  minimumEdge: number;
};

export type CandidateSelection = {
  status: 'QUALIFIED' | 'NO_QUALIFYING_SETUP';
  selected: CandidateEvaluation | null;
  rejected: Array<{ candidateDigit: number; reason: string }>;
};

/**
 * Selects the strongest supported candidate from independently evaluated
 * candidates. The lower confidence bound, not raw frequency, is compared
 * with the proposal break-even probability. No selection is forced.
 */
export function selectDigitCandidate(
  evaluations: CandidateEvaluation[],
  policy: CandidateSelectionPolicy,
): CandidateSelection {
  const rejected: CandidateSelection['rejected'] = [];
  const eligible: CandidateEvaluation[] = [];

  for (const item of evaluations) {
    const digit = item.candidateDigit;
    let reason = '';
    if (!Number.isInteger(digit) || !ELIGIBLE_CANDIDATE_DIGITS.includes(digit as EligibleCandidateDigit)) {
      reason = 'Candidate digit must be an integer from 3 through 9.';
    } else if (!Number.isInteger(item.samples) || item.samples < policy.minimumSamples) {
      reason = 'Insufficient out-of-sample observations.';
    } else if (!item.fresh) {
      reason = 'Candidate evaluation or market data is stale.';
    } else if (!item.regimeStable) {
      reason = 'Market regime is unstable.';
    } else if (!Number.isFinite(item.stability) || item.stability < policy.minimumStability) {
      reason = 'Distribution stability is below the configured threshold.';
    } else if (!Number.isFinite(item.lowerConfidenceBound) ||
      !Number.isFinite(item.breakEvenProbability) ||
      item.lowerConfidenceBound <= item.breakEvenProbability + policy.minimumEdge) {
      reason = 'Conservative probability estimate does not clear break-even plus the required edge.';
    } else if (!Number.isFinite(item.expectedNet) || item.expectedNet <= 0) {
      reason = 'Estimated net value is not positive.';
    }

    if (reason) rejected.push({ candidateDigit: digit, reason });
    else eligible.push(item);
  }

  eligible.sort((a, b) =>
    (b.lowerConfidenceBound - b.breakEvenProbability) -
      (a.lowerConfidenceBound - a.breakEvenProbability) ||
    b.stability - a.stability ||
    b.samples - a.samples
  );

  return eligible.length
    ? { status: 'QUALIFIED', selected: eligible[0], rejected }
    : { status: 'NO_QUALIFYING_SETUP', selected: null, rejected };
}
